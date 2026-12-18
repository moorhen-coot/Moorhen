/**
 * The pencil look (the scene settings doPencil, pencilStrength and pencilStrokeSize): hatching
 * strokes drawn over the finished scene before the overlays and text. Meant for an outlined scene
 * (the Pencil look, sceneLooks.ts). The WebGL renderer does not draw it.
 *
 * One full-screen draw into the frame's last pass, where something was drawn (the depth is nearer
 * than the cleared 1). The paper - the background's colour - shows through the gaps between
 * strokes, and the colour is a little darker along their cores, as coloured pencil lies on paper.
 * The background itself is left as it is.
 *
 * Shading (pencilShading): the strokes follow the light, after Praun, Hoppe, Webb and Finkelstein,
 * "Real-Time Hatching" (SIGGRAPH 2001): more of them, and darker, where the surface is turned from
 * the light or occluded, fewer where it is lit, and strokes across the others only in the darkest
 * parts. Their nesting - a stroke of a lighter tone is in every darker one - comes here from
 * thresholding one noise field at a level that only falls as the tone darkens, so strokes are added
 * and taken away as the light moves and never jump. The tone is worked out from the g-buffer's
 * normal (effectPasses.ts) and the light, times the ambient occlusion when that is on: the scene's
 * own shading is not read, so flat colours (the Goodsell look) get their shape drawn in too.
 * Without shading, or where the g-buffer has nothing (a surface that writes none), the tone is the
 * middle one everywhere.
 *
 * The pattern is worked out in the shader from noise, so there is no image to ship and it never
 * repeats. It is in CSS pixels of the canvas, times the stroke size: a snapshot bigger than the
 * canvas has the same strokes, bigger, and its tiles join (the pattern is addressed by position in
 * the whole image).
 *
 * On the model (pencilOnModel): the strokes are laid in the model's own space, on the planes of
 * its three axes, at the point of the surface under each pixel (worked out from the g-buffer's depth),
 * so they turn, move and zoom with the model (modelStrokeFields). Things moved against the model - a
 * dragged molecule, atoms in refinement - move through them. What the g-buffer has nothing of gets
 * no strokes then: there is no place on the model to lay them at, and strokes left on the screen
 * would slide over it. Without it the strokes are fixed to the screen, on everything that wrote depth,
 * and the scene slides under them as it moves.
 *
 * Textured meshes (surfaceTextures.ts) are drawn as they are and the pencil goes over them like
 * anything else. Their normal maps are not in the g-buffer (it takes every mesh's own normals), so
 * the shading follows the mesh, as ambient occlusion and edges do.
 *
 * Not done: nothing blended without writing depth (a transparent surface alone) gets strokes; a
 * transparent snapshot has no paper to show through, so there the strokes only darken.
 */
import * as mat4 from "gl-matrix/mat4";
import { BufferUsage, ShaderStage, TextureUsage } from "./gpu";
import { FRAME_WGSL } from "./previewShaders";

export const PENCIL_WGSL =
    FRAME_WGSL +
    /* wgsl */ `
struct Pencil {
    area: vec4f,     // where the target's first pixel is in the whole image (x, y); pattern pixels an image pixel; strength
    paper: vec4f,    // the paper's colour; w: 1 where there is paper to show through the strokes
    shade: vec4f,    // how far the strokes follow the light, 0 to 1; g-buffer texels a pixel (0: no g-buffer);
                     // 1 where the strokes are laid on the model; angstroms a pattern pixel
    viewport: vec4f, // the frame's part of the target: its corner (x, y), 1 / its size
    toModel: mat4x4f, // from the frame's clip space to model space
};

@group(1) @binding(0) var<uniform> pencil: Pencil;
// The g-buffer's eye-space normals, w = 1 where drawn (effectPasses.ts); a 1 x 1 stand-in without one.
@group(1) @binding(1) var gNormal: texture_2d<f32>;
// And its depth, for where on the model a pixel's surface is.
@group(1) @binding(2) var gDepth: texture_depth_2d;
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

fn patternPoint(fragCoord: vec4f) -> vec2f {
    return (fragCoord.xy + pencil.area.xy) * pencil.area.z;
}

// What the g-buffer has under a pixel: the surface's point and normal, in model space.
struct Surface {
    drawn: bool,
    position: vec3f,
    normal: vec3f,
    eyeNormal: vec3f,
    // The pixel in the effects area (frame.effectsArea, as edgeAt has it).
    at: vec2f,
};

fn surfaceAt(fragCoord: vec4f) -> Surface {
    var surface: Surface;
    surface.drawn = false;
    surface.at = fragCoord.xy + frame.effectsArea.xy;
    if (pencil.shade.y <= 0.0) { return surface; }
    let size = vec2i(textureDimensions(gNormal));
    let texel = clamp(vec2i(surface.at * pencil.shade.y), vec2i(0), size - 1);
    let n = textureLoad(gNormal, texel, 0);
    if (n.a < 0.5) { return surface; }
    surface.drawn = true;
    surface.eyeNormal = normalize(n.xyz);
    // The view's rotation undone: a row vector times the matrix is its transpose times the vector.
    surface.normal = normalize((vec4f(surface.eyeNormal, 0.0) * frame.view).xyz);
    // The pixel in the frame's clip space, at the g-buffer's depth, and from there to the model.
    let inView = (fragCoord.xy - pencil.viewport.xy) * pencil.viewport.zw;
    let point = pencil.toModel * vec4f(inView.x * 2.0 - 1.0, 1.0 - inView.y * 2.0, textureLoad(gDepth, texel, 0), 1.0);
    surface.position = point.xyz / point.w;
    return surface;
}

// How dark the surface under this pixel is to draw, 0 in full light to 1 in none: the middle
// without shading, and moved from it by the shading's amount towards what the light gives - the
// normal's share of it, times the ambient occlusion.
fn darknessOf(surface: Surface) -> f32 {
    let shading = pencil.shade.x;
    if (shading <= 0.0 || !surface.drawn) { return 0.5; }
    let light = normalize((frame.view * vec4f(frame.lightDir.xyz, 0.0)).xyz);
    var tone = max(dot(surface.eyeNormal, light), 0.0);
    if (frame.effects.x > 0.5) {
        tone *= textureSampleLevel(aoMap, effectSampler, surface.at * 0.5 / vec2f(textureDimensions(aoMap)), 0.0).r;
    }
    return 0.5 + shading * (0.5 - tone);
}

// The strokes at a point of the pattern: two lots nearly the same way with a fainter lot across
// them (x), and the lot across alone (y).
fn strokeFields(p: vec2f) -> vec2f {
    let across = strokes(p + vec2f(41.0, 211.0), -0.85, 45.0, 2.2);
    let hatch = 0.5 * strokes(p, 0.62, 55.0, 1.7)
        + 0.3 * strokes(p + vec2f(131.0, 57.0), 0.78, 38.0, 2.6)
        + 0.2 * across;
    return vec2f(hatch, across);
}

// The strokes laid on the model, so that they turn, move and zoom with it: the pattern on the three
// planes of the model's axes, each counting by how squarely the surface faces it, and at two sizes a
// factor of two apart, mixed by where the zoom is between them - a stroke keeps its place on the
// model and about its width on the screen, fading into the next size as the zoom passes.
//
// Mixed about the fields' middle and divided by the root of the weights' squares, which keeps the
// spread a single field has: plainly averaged, two fields are flatter than one, and fewer strokes
// would pass the thresholds wherever two planes or two sizes meet.
fn modelStrokeFields(surface: Surface) -> vec2f {
    let level = log2(pencil.shade.w);
    let lower = floor(level);
    let between = level - lower;
    var weights = pow(abs(surface.normal), vec3f(4.0));
    weights /= max(weights.x + weights.y + weights.z, 1e-6);
    var sum = vec2f(0.0);
    var squares = 0.0;
    for (var plane = 0u; plane < 3u; plane++) {
        if (weights[plane] < 0.01) { continue; }
        let q = surface.position;
        let onPlane = select(select(q.xy, q.zx, plane == 1u), q.yz, plane == 0u);
        for (var octave = 0u; octave < 2u; octave++) {
            let weight = weights[plane] * select(1.0 - between, between, octave == 1u);
            if (weight < 0.005) { continue; }
            let size = exp2(lower + f32(octave));
            // Apart in the pattern, so that no two of the six show the same strokes.
            let p = onPlane / size + vec2f(300.0 * f32(plane), 170.0 * f32(octave));
            sum += weight * (strokeFields(p) - 0.5);
            squares += weight * weight;
        }
    }
    return 0.5 + sum / sqrt(max(squares, 1e-6));
}

// Blended as colour + picture x alpha: the paper showing through by 'gap', the rest of the picture
// darkened along the strokes' cores.
//
// Every threshold below only falls as the surface darkens, so the strokes of a lighter tone are all
// in a darker one (see the top of the file). At the middle tone they are the pattern without
// shading: pigment from 0.19, cores from 0.50, no strokes across.
@fragment
fn fs_pencil_strokes(in: PencilOut) -> @location(0) vec4f {
    let surface = surfaceAt(in.position);
    var fields: vec2f;
    if (pencil.shade.z > 0.5) {
        // Nowhere on the model to lay a stroke at: the picture as it is.
        if (!surface.drawn) { return vec4f(0.0, 0.0, 0.0, 1.0); }
        fields = modelStrokeFields(surface);
    } else {
        fields = strokeFields(patternPoint(in.position));
    }
    let hatch = fields.x;
    let across = fields.y;
    let dark = darknessOf(surface);
    // Pigment lies where a stroke passes: over more of the paper in the dark.
    let pigmentFrom = 0.377 - 0.369 * dark;
    let pigment = smoothstep(pigmentFrom, pigmentFrom + 0.492, hatch);
    // The strokes' cores: more of them in the dark, and past the middle tone the ones across too
    // (the noise never reaches 1, so above it there are none).
    let coreFrom = 0.75 - 0.50 * dark;
    let acrossFrom = 1.65 - 1.30 * dark;
    let core = max(smoothstep(coreFrom, coreFrom + 0.25, hatch), smoothstep(acrossFrom, acrossFrom + 0.25, across));
    let strength = pencil.area.w;
    let gap = clamp(strength * 0.55 * (1.0 - pigment), 0.0, 1.0) * pencil.paper.w;
    // With shading the cores darken with the tone, whatever the strength: the shape has to read.
    let depth = clamp(strength * 0.165 + pencil.shade.x * 0.4125 * dark, 0.0, 0.675);
    return vec4f(pencil.paper.rgb * gap, (1.0 - gap) * (1.0 - depth * core));
}
`;

/** Floats in the Pencil uniform block: area, paper, shade, viewport, toModel. */
const UNIFORM_FLOATS = 32;

/** What a frame's pencil overlay needs to know of it. */
export interface PencilFrame {
    /** How much paper shows between the strokes and how dark they are: 0 none, 2 the most. */
    strength: number;
    /** The size of the strokes, as a multiple of the pattern's own. */
    strokeSize: number;
    /** How far the strokes follow the light: 0 the same everywhere, 1 all the way. */
    shading: number;
    /**
     * This frame's g-buffer and its texels a pixel (EffectPasses.gbuffer), for the shading and for
     * strokes on the model: frame.effectsArea in the frame's bind group says where the target's
     * pixels are in it. Null without one: neither.
     */
    gbuffer: { normal: GPUTextureView; depth: GPUTextureView; scale: number } | null;
    /** The strokes laid on the model, not fixed to the screen. */
    onModel: boolean;
    /** The frame's projection then its view (the first 32 floats of its uniforms), as the pass draws with. */
    camera: ArrayLike<number>;
    /** The part of the target the frame is drawn in: all of it, or a view's rectangle. */
    viewport: { x: number; y: number; width: number; height: number };
    /** Image pixels an angstrom at the view centre. */
    pixelsPerAngstrom: number;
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
    private readonly pipeline: GPURenderPipeline;
    private readonly layout: GPUBindGroupLayout;
    private readonly uniform: GPUBuffer;
    /** Read where there is no g-buffer: nothing drawn in it. */
    private readonly noNormals: GPUTexture;
    private readonly noDepth: GPUTexture;
    private readonly noGbuffer: { normal: GPUTextureView; depth: GPUTextureView };
    /** A bind group for each g-buffer it has read (one, until the picture changes size). */
    private bindGroups = new WeakMap<GPUTextureView, GPUBindGroup>();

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
            entries: [
                { binding: 0, visibility: ShaderStage.FRAGMENT, buffer: { type: "uniform" } },
                { binding: 1, visibility: ShaderStage.FRAGMENT, texture: { sampleType: "unfilterable-float" } },
                { binding: 2, visibility: ShaderStage.FRAGMENT, texture: { sampleType: "depth" } },
            ],
        });
        this.layout = layout;
        // Blended as colour + picture x alpha, the picture's own alpha kept. Farther than what is
        // there: only where something was drawn (see vs_pencil).
        this.pipeline = device.createRenderPipeline({
            label: "pencil strokes",
            layout: device.createPipelineLayout({ bindGroupLayouts: [frameLayout, layout] }),
            vertex: { module, entryPoint: "vs_pencil", buffers: [] },
            fragment: {
                module,
                entryPoint: "fs_pencil_strokes",
                targets: [
                    {
                        format,
                        blend: {
                            color: { srcFactor: "one", dstFactor: "src-alpha", operation: "add" },
                            alpha: { srcFactor: "zero", dstFactor: "one", operation: "add" },
                        },
                    },
                ],
            },
            primitive: { topology: "triangle-list", cullMode: "none" },
            depthStencil: { format: depthFormat, depthWriteEnabled: false, depthCompare: "greater" },
            multisample: { count: sampleCount },
        });
        this.uniform = device.createBuffer({
            label: "pencil overlay",
            size: UNIFORM_FLOATS * 4,
            usage: BufferUsage.UNIFORM | BufferUsage.COPY_DST,
        });
        // Never written: all zero, which says nothing is drawn there.
        this.noNormals = device.createTexture({
            label: "pencil overlay: no g-buffer",
            size: [1, 1],
            format: "rgba16float",
            usage: TextureUsage.TEXTURE_BINDING,
        });
        this.noDepth = device.createTexture({
            label: "pencil overlay: no g-buffer depth",
            size: [1, 1],
            format: "depth32float",
            usage: TextureUsage.TEXTURE_BINDING | TextureUsage.RENDER_ATTACHMENT,
        });
        this.noGbuffer = { normal: this.noNormals.createView(), depth: this.noDepth.createView() };
    }

    /** Draw it into `pass`, which has the frame's bind group at 0 and the scene's depth. */
    draw(pass: GPURenderPassEncoder, frame: PencilFrame): void {
        const pixelRatio = typeof window !== "undefined" ? window.devicePixelRatio || 1 : 1;
        const patternPixels = 1 / (frame.imageScale * pixelRatio * Math.max(0.05, frame.strokeSize));
        const data = new Float32Array(UNIFORM_FLOATS);
        data.set([frame.origin[0], frame.origin[1], patternPixels, frame.strength], 0);
        data.set([frame.paper[0], frame.paper[1], frame.paper[2], frame.transparentBackground ? 0 : 1], 4);
        data.set(
            [
                frame.gbuffer ? Math.min(1, Math.max(0, frame.shading)) : 0,
                frame.gbuffer?.scale ?? 0,
                frame.gbuffer && frame.onModel ? 1 : 0,
                // A pattern pixel on the model, at the view centre: an image pixel's angstroms over the
                // pattern pixels in it.
                1 / (Math.max(frame.pixelsPerAngstrom, 1e-6) * patternPixels),
            ],
            8
        );
        data.set([frame.viewport.x, frame.viewport.y, 1 / frame.viewport.width, 1 / frame.viewport.height], 12);
        // In doubles (plain arrays), then rounded once: the pattern is fine against the model's size.
        const projection = Array.from(frame.camera).slice(0, 16) as unknown as mat4.mat4;
        const view = Array.from(frame.camera).slice(16, 32) as unknown as mat4.mat4;
        const toClip = mat4.multiply(new Array(16).fill(0) as unknown as mat4.mat4, projection, view);
        const toModel = mat4.invert(new Array(16).fill(0) as unknown as mat4.mat4, toClip);
        data.set((toModel ?? mat4.create()) as unknown as number[], 16);
        this.device.queue.writeBuffer(this.uniform, 0, data);
        pass.setBindGroup(1, this.bindGroupFor(frame.gbuffer ?? this.noGbuffer));
        pass.setPipeline(this.pipeline);
        pass.draw(3);
    }

    destroy(): void {
        this.uniform.destroy();
        this.noNormals.destroy();
        this.noDepth.destroy();
    }

    /** By the g-buffer's normals: its depth is made and replaced with them. */
    private bindGroupFor({ normal, depth }: { normal: GPUTextureView; depth: GPUTextureView }): GPUBindGroup {
        let bindGroup = this.bindGroups.get(normal);
        if (!bindGroup) {
            bindGroup = this.device.createBindGroup({
                label: "pencil overlay",
                layout: this.layout,
                entries: [
                    { binding: 0, resource: { buffer: this.uniform } },
                    { binding: 1, resource: normal },
                    { binding: 2, resource: depth },
                ],
            });
            this.bindGroups.set(normal, bindGroup);
        }
        return bindGroup;
    }
}
