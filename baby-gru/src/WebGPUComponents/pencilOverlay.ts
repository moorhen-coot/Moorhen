/**
 * The pencil look (the scene settings doPencil, pencilStrength and pencilStrokeSize): a 2D pattern
 * fixed to the screen, drawn over the finished scene before the overlays and text. Meant for a
 * flat-lit, outlined scene (the Goodsell look). The WebGL renderer does not draw it.
 *
 * Two full-screen draws into the frame's last pass:
 *   1. everywhere, the paper's tooth: the picture darkened a little by fine noise;
 *   2. where something was drawn (the depth is nearer than the cleared 1): hatching strokes. The
 *      paper - the background's colour - shows through the gaps between strokes, and the colour is
 *      a little darker along their cores, as coloured pencil lies on paper.
 *
 * The pattern is worked out in the shader from noise, so there is no image to ship and it never
 * repeats. It is in CSS pixels of the canvas, times the stroke size: a snapshot bigger than the
 * canvas has the same strokes, bigger, and its tiles join (the pattern is addressed by position in
 * the whole image).
 *
 * Fixed to the screen: the scene slides under it as it moves.
 *
 * Not done: nothing blended without writing depth (a transparent surface alone) gets strokes; a
 * transparent snapshot has no paper to show through, so there the strokes only darken.
 */
import { BufferUsage, ShaderStage } from "./gpu";

export const PENCIL_WGSL = /* wgsl */ `
struct Pencil {
    area: vec4f,     // where the target's first pixel is in the whole image (x, y); pattern pixels an image pixel; strength
    paper: vec4f,    // the paper's colour; w: 1 where there is paper to show through the strokes
};

@group(1) @binding(0) var<uniform> pencil: Pencil;

struct PencilOut {
    @builtin(position) position: vec4f,
};

// One triangle over the whole target, at the far plane: where nothing was drawn the depth is the
// cleared 1, which this is not nearer or farther than.
@vertex
fn vs_pencil(@builtin(vertex_index) vertex: u32) -> PencilOut {
    let xy = vec2f(f32((vertex << 1u) & 2u), f32(vertex & 2u));
    var out: PencilOut;
    out.position = vec4f(xy * 2.0 - 1.0, 1.0, 1.0);
    return out;
}

fn hash21(p: vec2f) -> f32 {
    var p3 = fract(vec3f(p.x, p.y, p.x) * 0.1031);
    p3 += dot(p3, p3.yzx + 33.33);
    return fract((p3.x + p3.y) * p3.z);
}

fn valueNoise(p: vec2f) -> f32 {
    let i = floor(p);
    let f = p - i;
    let u = f * f * (3.0 - 2.0 * f);
    let a = hash21(i);
    let b = hash21(i + vec2f(1.0, 0.0));
    let c = hash21(i + vec2f(0.0, 1.0));
    let d = hash21(i + vec2f(1.0, 1.0));
    return mix(mix(a, b, u.x), mix(c, d, u.x), u.y);
}

// Strokes at an angle: noise stretched along them, 'len' pixels long and 'width' across, wavering
// a little so they are not ruled.
fn strokes(p: vec2f, angle: f32, len: f32, width: f32) -> f32 {
    let c = cos(angle);
    let s = sin(angle);
    let q = vec2f(c * p.x + s * p.y, -s * p.x + c * p.y);
    let waver = (valueNoise(q / 70.0) - 0.5) * 10.0;
    return valueNoise(vec2f(q.x / len, (q.y + waver) / width));
}

// The paper's tooth at a point of the pattern, 0 to 1.
fn toothAt(p: vec2f) -> f32 {
    return 0.6 * valueNoise(p / 1.3) + 0.4 * valueNoise(p / 3.1 + vec2f(17.0, 5.0));
}

fn patternPoint(fragCoord: vec4f) -> vec2f {
    return (fragCoord.xy + pencil.area.xy) * pencil.area.z;
}

// Multiplied into the picture.
@fragment
fn fs_pencil_paper(in: PencilOut) -> @location(0) vec4f {
    let tooth = toothAt(patternPoint(in.position));
    return vec4f(vec3f(1.0 - 0.07 * pencil.area.w * tooth), 1.0);
}

// Blended as colour + picture x alpha: the paper showing through by 'gap', the rest of the picture
// darkened along the strokes' cores.
@fragment
fn fs_pencil_strokes(in: PencilOut) -> @location(0) vec4f {
    let p = patternPoint(in.position);
    let tooth = toothAt(p);
    // Two lots of strokes nearly the same way, and a fainter lot across them.
    let hatch = 0.5 * strokes(p, 0.62, 55.0, 1.7)
        + 0.3 * strokes(p + vec2f(131.0, 57.0), 0.78, 38.0, 2.6)
        + 0.2 * strokes(p + vec2f(41.0, 211.0), -0.85, 45.0, 2.2);
    // Pigment lies where a stroke passes and the tooth takes it.
    let pigment = smoothstep(0.30, 0.62, 0.65 * hatch + 0.35 * tooth);
    let core = smoothstep(0.50, 0.75, hatch) * (0.5 + 0.5 * tooth);
    let strength = pencil.area.w;
    let gap = clamp(strength * 0.55 * (1.0 - pigment), 0.0, 1.0) * pencil.paper.w;
    let darken = clamp(1.0 - strength * 0.22 * core, 0.0, 1.0);
    return vec4f(pencil.paper.rgb * gap, (1.0 - gap) * darken);
}
`;

/** What a frame's pencil overlay needs to know of it. */
export interface PencilFrame {
    /** How much paper shows between the strokes and how dark they are: 0 none, 2 the most. */
    strength: number;
    /** The size of the strokes, as a multiple of the pattern's own. */
    strokeSize: number;
    /** Where the target's first pixel is in the whole image: a snapshot tile's corner. */
    origin: [number, number];
    /** Image pixels a pixel of the canvas: 1 on the canvas, more in a bigger snapshot. */
    imageScale: number;
    /** The background's colour: the paper. */
    paper: ArrayLike<number>;
    /** No background is drawn (a transparent snapshot): no paper to show through. */
    transparentBackground: boolean;
}

export class PencilOverlay {
    private readonly paperPipeline: GPURenderPipeline;
    private readonly strokesPipeline: GPURenderPipeline;
    private readonly uniform: GPUBuffer;
    private readonly bindGroup: GPUBindGroup;

    /** `frameLayout`: the frame's bind group stays at group 0 for what is drawn after. */
    constructor(
        private readonly device: GPUDevice,
        format: GPUTextureFormat,
        frameLayout: GPUBindGroupLayout,
        sampleCount: number,
        depthFormat: GPUTextureFormat
    ) {
        const module = device.createShaderModule({ label: "pencil overlay", code: PENCIL_WGSL });
        const layout = device.createBindGroupLayout({
            label: "pencil overlay",
            entries: [{ binding: 0, visibility: ShaderStage.FRAGMENT, buffer: { type: "uniform" } }],
        });
        const keepAlpha: GPUBlendComponent = { srcFactor: "zero", dstFactor: "one", operation: "add" };
        const pipeline = (label: string, entryPoint: string, color: GPUBlendComponent, depthCompare: GPUCompareFunction) =>
            device.createRenderPipeline({
                label,
                layout: device.createPipelineLayout({ bindGroupLayouts: [frameLayout, layout] }),
                vertex: { module, entryPoint: "vs_pencil", buffers: [] },
                fragment: { module, entryPoint, targets: [{ format, blend: { color, alpha: keepAlpha } }] },
                primitive: { topology: "triangle-list", cullMode: "none" },
                depthStencil: { format: depthFormat, depthWriteEnabled: false, depthCompare },
                multisample: { count: sampleCount },
            });
        this.paperPipeline = pipeline(
            "pencil paper",
            "fs_pencil_paper",
            { srcFactor: "zero", dstFactor: "src", operation: "add" },
            "always"
        );
        // Farther than what is there: only where something was drawn (see vs_pencil).
        this.strokesPipeline = pipeline(
            "pencil strokes",
            "fs_pencil_strokes",
            { srcFactor: "one", dstFactor: "src-alpha", operation: "add" },
            "greater"
        );
        this.uniform = device.createBuffer({ label: "pencil overlay", size: 32, usage: BufferUsage.UNIFORM | BufferUsage.COPY_DST });
        this.bindGroup = device.createBindGroup({
            label: "pencil overlay",
            layout,
            entries: [{ binding: 0, resource: { buffer: this.uniform } }],
        });
    }

    /** Draw it into `pass`, which has the frame's bind group at 0 and the scene's depth. */
    draw(pass: GPURenderPassEncoder, frame: PencilFrame): void {
        const pixelRatio = typeof window !== "undefined" ? window.devicePixelRatio || 1 : 1;
        const patternPixels = 1 / (frame.imageScale * pixelRatio * Math.max(0.05, frame.strokeSize));
        this.device.queue.writeBuffer(
            this.uniform,
            0,
            new Float32Array([
                frame.origin[0],
                frame.origin[1],
                patternPixels,
                frame.strength,
                frame.paper[0],
                frame.paper[1],
                frame.paper[2],
                frame.transparentBackground ? 0 : 1,
            ])
        );
        pass.setBindGroup(1, this.bindGroup);
        pass.setPipeline(this.paperPipeline);
        pass.draw(3);
        pass.setPipeline(this.strokesPipeline);
        pass.draw(3);
    }

    destroy(): void {
        this.uniform.destroy();
    }
}
