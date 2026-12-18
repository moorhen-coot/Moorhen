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
 * Shading (pencilShading): the strokes follow the light, after Praun, Hoppe, Webb and Finkelstein,
 * "Real-Time Hatching" (SIGGRAPH 2001): more of them, and darker, where the surface is turned from
 * the light or occluded, fewer where it is lit, and strokes across the others only in the darkest
 * parts. Their nesting - a stroke of a lighter tone is in every darker one - comes here from
 * thresholding one noise field at a level that only falls as the tone darkens, so strokes are added
 * and taken away as the light moves and never jump. The tone is worked out from the g-buffer's
 * normal (effectPasses.ts) and the light, times the ambient occlusion when that is on: the scene's
 * own shading is not read, so flat colours (the Goodsell look) still get their shape drawn in.
 * Without shading, or where the g-buffer has nothing (a surface that writes none), the tone is the
 * middle one everywhere.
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
import { BufferUsage, ShaderStage, TextureUsage } from "./gpu";
import { FRAME_WGSL } from "./previewShaders";

export const PENCIL_WGSL =
    FRAME_WGSL +
    /* wgsl */ `
struct Pencil {
    area: vec4f,     // where the target's first pixel is in the whole image (x, y); pattern pixels an image pixel; strength
    paper: vec4f,    // the paper's colour; w: 1 where there is paper to show through the strokes
    shade: vec4f,    // how far the strokes follow the light, 0 to 1; g-buffer texels a pixel (0: no g-buffer); unused x2
};

@group(1) @binding(0) var<uniform> pencil: Pencil;
// The g-buffer's eye-space normals, w = 1 where drawn (effectPasses.ts); a 1 x 1 stand-in without one.
@group(1) @binding(1) var gNormal: texture_2d<f32>;
// The frame's ambient occlusion map and its sampler, as previewShaders.ts reads them (occlusionAt).
@group(0) @binding(1) var aoMap: texture_2d<f32>;
@group(0) @binding(3) var effectSampler: sampler;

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

// How dark the surface under this pixel is to draw, 0 in full light to 1 in none: the middle
// without shading, and moved from it by the shading's amount towards what the light gives - the
// normal's share of it, times the ambient occlusion.
fn darknessAt(fragCoord: vec4f) -> f32 {
    let shading = pencil.shade.x;
    if (shading <= 0.0 || pencil.shade.y <= 0.0) { return 0.5; }
    // The pixel in the effects area (frame.effectsArea, as edgeAt has it), then the g-buffer texel at it.
    let at = fragCoord.xy + frame.effectsArea.xy;
    let size = vec2i(textureDimensions(gNormal));
    let n = textureLoad(gNormal, clamp(vec2i(at * pencil.shade.y), vec2i(0), size - 1), 0);
    if (n.a < 0.5) { return 0.5; }
    let light = normalize((frame.view * vec4f(frame.lightDir.xyz, 0.0)).xyz);
    var tone = max(dot(normalize(n.xyz), light), 0.0);
    if (frame.effects.x > 0.5) {
        tone *= textureSampleLevel(aoMap, effectSampler, at * 0.5 / vec2f(textureDimensions(aoMap)), 0.0).r;
    }
    return 0.5 + shading * (0.5 - tone);
}

// Multiplied into the picture.
@fragment
fn fs_pencil_paper(in: PencilOut) -> @location(0) vec4f {
    let tooth = toothAt(patternPoint(in.position));
    return vec4f(vec3f(1.0 - 0.07 * pencil.area.w * tooth), 1.0);
}

// Blended as colour + picture x alpha: the paper showing through by 'gap', the rest of the picture
// darkened along the strokes' cores.
//
// Every threshold below only falls as the surface darkens, so the strokes of a lighter tone are all
// in a darker one (see the top of the file). At the middle tone they are the pattern without
// shading: pigment from 0.30, cores from 0.50, no strokes across.
@fragment
fn fs_pencil_strokes(in: PencilOut) -> @location(0) vec4f {
    let p = patternPoint(in.position);
    let tooth = toothAt(p);
    // Two lots of strokes nearly the same way, and a fainter lot across them.
    let across = strokes(p + vec2f(41.0, 211.0), -0.85, 45.0, 2.2);
    let hatch = 0.5 * strokes(p, 0.62, 55.0, 1.7)
        + 0.3 * strokes(p + vec2f(131.0, 57.0), 0.78, 38.0, 2.6)
        + 0.2 * across;
    let dark = darknessAt(in.position);
    // Pigment lies where a stroke passes and the tooth takes it: over more of the paper in the dark.
    let pigmentFrom = 0.42 - 0.24 * dark;
    let pigment = smoothstep(pigmentFrom, pigmentFrom + 0.32, 0.65 * hatch + 0.35 * tooth);
    // The strokes' cores: more of them in the dark, and past the middle tone the ones across too
    // (the noise never reaches 1, so above it there are none).
    let coreFrom = 0.75 - 0.50 * dark;
    let acrossFrom = 1.65 - 1.30 * dark;
    let core = max(smoothstep(coreFrom, coreFrom + 0.25, hatch), smoothstep(acrossFrom, acrossFrom + 0.25, across))
        * (0.5 + 0.5 * tooth);
    let strength = pencil.area.w;
    let gap = clamp(strength * 0.55 * (1.0 - pigment), 0.0, 1.0) * pencil.paper.w;
    // With shading the cores darken with the tone, whatever the strength: the shape has to read.
    let depth = clamp(strength * 0.22 + pencil.shade.x * 0.55 * dark, 0.0, 0.9);
    return vec4f(pencil.paper.rgb * gap, (1.0 - gap) * (1.0 - depth * core));
}
`;

/** What a frame's pencil overlay needs to know of it. */
export interface PencilFrame {
    /** How much paper shows between the strokes and how dark they are: 0 none, 2 the most. */
    strength: number;
    /** The size of the strokes, as a multiple of the pattern's own. */
    strokeSize: number;
    /** How far the strokes follow the light: 0 the same everywhere, 1 all the way. */
    shading: number;
    /**
     * This frame's g-buffer normals and its texels a pixel (EffectPasses.gbuffer), for the shading:
     * frame.effectsArea in the frame's bind group says where the target's pixels are in it. Null
     * without one: no shading.
     */
    gbuffer: { normal: GPUTextureView; scale: number } | null;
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
