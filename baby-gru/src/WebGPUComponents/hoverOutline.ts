/**
 * The hover's outline round a residue (WebGLgComponents/hoverOutline.ts), for the WebGPU renderer.
 *
 * The same picture, by the same steps: the residue's instances drawn alone into a multisampled mask, depth-tested
 * against the scene's own depth so that only what can be seen of them counts, and resolved into how much of each
 * pixel the residue covers; each pixel's distance to the residue's edge along its row; and, over the frame, that
 * distance down the column, made into an outline in a colour that stands out against the background, solid out to
 * its width and fading over its softness. The settings are WebGL's (hoverOutlineSettings), so the two match.
 *
 * Here the scene's depth needs no copying: the mask pass is given the frame's own multisampled depth buffer (the
 * opaque depth, when the frame is peeled), so the outline honours depth under transparency too.
 */
import { BufferUsage, TextureUsage } from './gpu';
import { FRAME_WGSL } from './previewShaders';
import { hoverOutlineSettings } from '../WebGLgComponents/hoverOutline';

/** The most pixels the outline reaches out, as in WebGL */
const MAX_REACH = 32;
const DISTANCE_RANGE = 64;

/** Part of the target: one of a divided canvas's views */
export interface OutlineRect { x: number; y: number; width: number; height: number }

/** A run of one instanced sub-buffer's instances, and what it is drawn from (previewRenderer's resources) */
export interface OutlineRun {
    chunks: readonly { position: GPUBuffer; index: GPUBuffer; indexCount: number; baseVertex: number }[];
    origin: GPUBuffer;
    size: GPUBuffer;
    orientation: GPUBuffer;
    from: number;
    to: number;
}

const MASK_WGSL = FRAME_WGSL + /* wgsl */ `
struct MaskOut {
    @builtin(position) position: vec4f,
    @location(0) eye: vec4f,
};

@vertex
fn vs_mask(@location(0) position: vec3f, @location(1) origin: vec3f, @location(2) size: vec3f,
           @location(3) o0: vec4f, @location(4) o1: vec4f, @location(5) o2: vec4f, @location(6) o3: vec4f) -> MaskOut {
    // As previewShaders' instanceWorld places a vertex
    var world = vec4f(origin, 1.0) + mat4x4f(o0, o1, o2, o3) * vec4f(size * position, 1.0);
    world.w = 1.0;
    var out: MaskOut;
    out.eye = frame.view * world;
    out.position = frame.projection * out.eye;
    return out;
}

@fragment
fn fs_mask(in: MaskOut) -> @location(0) vec4f {
    // What the slab cuts away is not outlined either
    if (dot(in.eye, frame.clipPlane0) < 0.0 || dot(in.eye, frame.clipPlane1) < 0.0) { discard; }
    return vec4f(1.0);
}
`;

const FULL_SCREEN_WGSL = /* wgsl */ `
@vertex
fn vs_full(@builtin(vertex_index) i: u32) -> @builtin(position) vec4f {
    // One triangle covering the target
    let corner = vec2f(f32((i << 1u) & 2u), f32(i & 2u));
    return vec4f(corner * 2.0 - 1.0, 0.0, 1.0);
}
`;

// Each pixel's distance along its row to the residue's edge, and how much of the pixel the residue covers
const HORIZONTAL_WGSL = FULL_SCREEN_WGSL + /* wgsl */ `
struct Params { reach: i32, pad0: i32, pad1: i32, pad2: i32 };
@group(0) @binding(0) var coverage: texture_2d<f32>;
@group(0) @binding(1) var<uniform> params: Params;

@fragment
fn fs_rows(@builtin(position) at: vec4f) -> @location(0) vec4f {
    let p = vec2i(at.xy);
    let width = i32(textureDimensions(coverage).x);
    var nearest = ${DISTANCE_RANGE}.0;
    for (var dx = -params.reach; dx <= params.reach; dx++) {
        let x = p.x + dx;
        if (x < 0 || x >= width) { continue; }
        let m = textureLoad(coverage, vec2i(x, p.y), 0).r;
        // A pixel the residue covers a fraction m of has its edge about 0.5 - m from its middle
        if (m > 0.0) { nearest = min(nearest, max(0.0, f32(abs(dx)) + 0.5 - m)); }
    }
    return vec4f(nearest, textureLoad(coverage, p, 0).r, 0.0, 1.0);
}
`;

// The distance to the residue's edge down the column, and the outline it makes
const COMPOSITE_WGSL = FULL_SCREEN_WGSL + /* wgsl */ `
struct Params { colour: vec4f, width: f32, softness: f32, pad0: f32, pad1: f32 };
@group(0) @binding(0) var rows: texture_2d<f32>;
@group(0) @binding(1) var<uniform> params: Params;

@fragment
fn fs_outline(@builtin(position) at: vec4f) -> @location(0) vec4f {
    let size = vec2i(textureDimensions(rows));
    let p = vec2i(at.xy);
    let own = textureLoad(rows, p, 0).g;
    // Wholly the residue: lit by the main draw, not outlined
    if (own > 0.99) { discard; }
    let reach = params.width + params.softness + 0.5;
    let r = min(i32(ceil(reach)), ${MAX_REACH});
    var nearest = 1e9;
    for (var dy = -r; dy <= r; dy++) {
        let y = p.y + dy;
        if (y < 0 || y >= size.y) { continue; }
        let across = textureLoad(rows, vec2i(p.x, y), 0).r;
        if (across < ${DISTANCE_RANGE}.0) { nearest = min(nearest, length(vec2f(across, f32(dy)))); }
    }
    // Solid out to the width, its edge antialiased over a pixel - or fading from it over the softness
    var alpha: f32;
    if (params.softness < 1.0) {
        alpha = 1.0 - smoothstep(params.width - 0.5, params.width + 0.5, nearest);
    } else {
        let t = clamp((nearest - params.width) / params.softness, 0.0, 1.0);
        alpha = select((1.0 - t) * (1.0 - t), 1.0, nearest <= params.width);
    }
    // Where the residue's own (antialiased) edge covers part of the pixel, under it
    alpha *= 1.0 - own;
    if (alpha <= 0.0) { discard; }
    return vec4f(params.colour.rgb, params.colour.a * alpha);
}
`;

const BLEND: GPUBlendState = {
    color: { srcFactor: "src-alpha", dstFactor: "one-minus-src-alpha", operation: "add" },
    alpha: { srcFactor: "one", dstFactor: "one-minus-src-alpha", operation: "add" },
};

/** The outline's colour: the setting's, or black on a light background and white on a dark one */
export const outlineColour = (background: ArrayLike<number> | undefined): [number, number, number, number] => {
    if (hoverOutlineSettings.colour) return hoverOutlineSettings.colour;
    const [r, g, b] = background ? [background[0], background[1], background[2]] : [1, 1, 1];
    return 0.2126 * r + 0.7152 * g + 0.0722 * b > 0.5 ? [0, 0, 0, 1] : [1, 1, 1, 1];
};

export class HoverOutlineLayer {
    private readonly maskPipelines: { depth: GPURenderPipeline; through: GPURenderPipeline };
    private readonly rowsPipeline: GPURenderPipeline;
    private readonly outlinePipeline: GPURenderPipeline;
    private readonly rowsParams: GPUBuffer;
    private readonly outlineParams: GPUBuffer;
    private targets: { width: number; height: number; mask: GPUTexture; coverage: GPUTexture; rows: GPUTexture;
                       rowsGroup: GPUBindGroup; outlineGroup: GPUBindGroup } | null = null;
    /** Whether the frame being drawn has an outline: set by encodeMask, read by composite */
    private pending = false;

    constructor(private readonly device: GPUDevice, colourFormat: GPUTextureFormat, frameLayout: GPUBindGroupLayout,
                private readonly sampleCount: number, depthFormat: GPUTextureFormat) {
        const maskModule = device.createShaderModule({ label: "hover outline mask", code: MASK_WGSL });
        const float3 = (location: number, stepMode: GPUVertexStepMode): GPUVertexBufferLayout =>
            ({ arrayStride: 12, stepMode, attributes: [{ shaderLocation: location, offset: 0, format: "float32x3" }] });
        const mask = (honourDepth: boolean) => device.createRenderPipeline({
            label: `hover outline mask${honourDepth ? "" : " (through)"}`,
            layout: device.createPipelineLayout({ bindGroupLayouts: [frameLayout] }),
            vertex: {
                module: maskModule, entryPoint: "vs_mask",
                buffers: [
                    float3(0, "vertex"), float3(1, "instance"), float3(2, "instance"),
                    { arrayStride: 64, stepMode: "instance",
                      attributes: [0, 1, 2, 3].map(i => ({ shaderLocation: 3 + i, offset: 16 * i, format: "float32x4" as GPUVertexFormat })) },
                ],
            },
            fragment: { module: maskModule, entryPoint: "fs_mask", targets: [{ format: "r8unorm" }] },
            primitive: { topology: "triangle-list" },
            // The residue is in the scene's depth too: drawn a touch nearer, so that it is not hidden by itself
            depthStencil: { format: depthFormat, depthWriteEnabled: false, depthCompare: honourDepth ? "less-equal" : "always",
                            depthBias: honourDepth ? -4 : 0, depthBiasSlopeScale: honourDepth ? -1 : 0 },
            multisample: { count: sampleCount },
        });
        this.maskPipelines = { depth: mask(true), through: mask(false) };

        const rowsModule = device.createShaderModule({ label: "hover outline rows", code: HORIZONTAL_WGSL });
        this.rowsPipeline = device.createRenderPipeline({
            label: "hover outline rows",
            layout: "auto",
            vertex: { module: rowsModule, entryPoint: "vs_full" },
            fragment: { module: rowsModule, entryPoint: "fs_rows", targets: [{ format: "rgba16float" }] },
            primitive: { topology: "triangle-list" },
        });
        const outlineModule = device.createShaderModule({ label: "hover outline", code: COMPOSITE_WGSL });
        this.outlinePipeline = device.createRenderPipeline({
            label: "hover outline",
            layout: "auto",
            vertex: { module: outlineModule, entryPoint: "vs_full" },
            fragment: { module: outlineModule, entryPoint: "fs_outline", targets: [{ format: colourFormat, blend: BLEND }] },
            primitive: { topology: "triangle-list" },
            // Drawn in the overlays pass, which has the frame's depth; over everything there, not tested
            depthStencil: { format: depthFormat, depthWriteEnabled: false, depthCompare: "always" },
            multisample: { count: sampleCount },
        });
        this.rowsParams = device.createBuffer({ label: "hover outline rows", size: 16, usage: BufferUsage.UNIFORM | BufferUsage.COPY_DST });
        this.outlineParams = device.createBuffer({ label: "hover outline", size: 32, usage: BufferUsage.UNIFORM | BufferUsage.COPY_DST });
    }

    private ensure(width: number, height: number) {
        if (this.targets && this.targets.width === width && this.targets.height === height) return this.targets;
        this.destroyTargets();
        const texture = (label: string, format: GPUTextureFormat, sampleCount: number, sampled: boolean) => this.device.createTexture({
            label, size: [width, height], format, sampleCount,
            usage: TextureUsage.RENDER_ATTACHMENT | (sampled ? TextureUsage.TEXTURE_BINDING : 0),
        });
        const mask = texture("hover outline mask", "r8unorm", this.sampleCount, false);
        const coverage = texture("hover outline coverage", "r8unorm", 1, true);
        const rows = texture("hover outline rows", "rgba16float", 1, true);
        const rowsGroup = this.device.createBindGroup({
            layout: this.rowsPipeline.getBindGroupLayout(0),
            entries: [{ binding: 0, resource: coverage.createView() }, { binding: 1, resource: { buffer: this.rowsParams } }],
        });
        const outlineGroup = this.device.createBindGroup({
            layout: this.outlinePipeline.getBindGroupLayout(0),
            entries: [{ binding: 0, resource: rows.createView() }, { binding: 1, resource: { buffer: this.outlineParams } }],
        });
        this.targets = { width, height, mask, coverage, rows, rowsGroup, outlineGroup };
        return this.targets;
    }

    /**
     * Draw the runs into the mask, against `depth` (the frame's multisampled depth, as drawn), and find each
     * pixel's distance to them along its row. Before composite, in the same frame; nothing for no runs. `view`:
     * the part of the target a divided canvas's view is drawn in, for which `frameGroup`'s camera is.
     */
    encodeMask(encoder: GPUCommandEncoder, frameGroup: GPUBindGroup, depth: GPUTextureView, width: number, height: number,
               runs: readonly OutlineRun[], background: ArrayLike<number> | undefined, view?: OutlineRect): void {
        this.pending = runs.length > 0 && hoverOutlineSettings.enabled;
        if (!this.pending) return;
        const t = this.ensure(width, height);
        const scale = typeof window !== "undefined" ? window.devicePixelRatio || 1 : 1;
        const lineWidth = Math.max(0, hoverOutlineSettings.width) * scale;
        const softness = Math.max(0, hoverOutlineSettings.softness) * scale;
        const reach = Math.min(Math.ceil(lineWidth + softness + 0.5), MAX_REACH);
        this.device.queue.writeBuffer(this.rowsParams, 0, new Int32Array([reach, 0, 0, 0]));
        this.device.queue.writeBuffer(this.outlineParams, 0, new Float32Array([...outlineColour(background), lineWidth, softness, 0, 0]));

        const mask = encoder.beginRenderPass({
            label: "hover outline mask",
            colorAttachments: [{ view: t.mask.createView(), resolveTarget: t.coverage.createView(),
                                 clearValue: { r: 0, g: 0, b: 0, a: 0 }, loadOp: "clear", storeOp: "discard" }],
            depthStencilAttachment: { view: depth, depthLoadOp: "load", depthStoreOp: "store" },
        });
        if (view) {
            mask.setViewport(view.x, view.y, view.width, view.height, 0, 1);
            mask.setScissorRect(view.x, view.y, view.width, view.height);
        }
        mask.setPipeline(hoverOutlineSettings.honourDepth ? this.maskPipelines.depth : this.maskPipelines.through);
        mask.setBindGroup(0, frameGroup);
        for (const run of runs) {
            mask.setVertexBuffer(1, run.origin);
            mask.setVertexBuffer(2, run.size);
            mask.setVertexBuffer(3, run.orientation);
            for (const chunk of run.chunks) {
                mask.setVertexBuffer(0, chunk.position);
                mask.setIndexBuffer(chunk.index, "uint32");
                mask.drawIndexed(chunk.indexCount, run.to - run.from, 0, chunk.baseVertex, run.from);
            }
        }
        mask.end();

        const rows = encoder.beginRenderPass({
            label: "hover outline rows",
            colorAttachments: [{ view: t.rows.createView(), clearValue: { r: DISTANCE_RANGE, g: 0, b: 0, a: 1 }, loadOp: "clear", storeOp: "store" }],
        });
        rows.setPipeline(this.rowsPipeline);
        rows.setBindGroup(0, t.rowsGroup);
        rows.draw(3);
        rows.end();
    }

    /**
     * The outline over what `pass` (the frame's overlays: its colour and depth) has, if encodeMask found any. `view`:
     * kept to a divided canvas's view, so that a glow does not reach into the next (the scissor stays set in `pass`).
     */
    composite(pass: GPURenderPassEncoder, view?: OutlineRect): void {
        if (!this.pending || !this.targets) return;
        this.pending = false;
        if (view) pass.setScissorRect(view.x, view.y, view.width, view.height);
        pass.setPipeline(this.outlinePipeline);
        pass.setBindGroup(0, this.targets.outlineGroup);
        pass.draw(3);
    }

    private destroyTargets() {
        if (!this.targets) return;
        this.targets.mask.destroy();
        this.targets.coverage.destroy();
        this.targets.rows.destroy();
        this.targets = null;
    }

    destroy(): void {
        this.destroyTargets();
        this.rowsParams.destroy();
        this.outlineParams.destroy();
    }
}
