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
import type { CapShape } from '../WebGLgComponents/clipCaps';
import { hoverOutlineSettings, outlineWidths } from '../WebGLgComponents/hoverOutline';
import { type WorldBox, screenRect } from '../WebGLgComponents/instanceRuns';

/** The most pixels the outline reaches out, as in WebGL */
const MAX_REACH = 32;
const DISTANCE_RANGE = 64;

/** Part of the target: one of a divided canvas's views */
export interface OutlineRect { x: number; y: number; width: number; height: number }

/** The most outlines in a frame: the residue selection's and the hover's */
const MAX_GROUPS = 2;

/** An outline: the runs of instances and the parts of meshes it goes round, and its colour */
export interface OutlineGroup {
    kind: "hover" | "selection";
    /** Round what it goes round, for the area its passes need; null where not known (the whole view) */
    box: WorldBox | null;
    runs: readonly OutlineRun[];
    meshes: readonly OutlineMesh[];
    colour: [number, number, number, number];
}

/**
 * The lit part of a mesh lit through its owners' weights (a ribbon's or surface's hovered or selected residues): drawn
 * as its overlay draws it (hoverOverlay.ts), with its chunks, their Draw blocks and the overlay's group 2
 */
export interface OutlineMesh {
    chunks: readonly { position: GPUBuffer; normal: GPUBuffer; index: GPUBuffer; indexCount: number; baseVertex: number; firstVertex: number | null }[];
    drawGroups: readonly GPUBindGroup[];
    group: GPUBindGroup;
}

/** What the mesh mask is drawn with: the preview shaders (vs_hover_overlay, fs_outline_mesh_mask) and their layouts */
export interface MeshMaskSource {
    module: GPUShaderModule;
    drawLayout: GPUBindGroupLayout;
    overlayLayout: GPUBindGroupLayout;
}

/** A run of one instanced sub-buffer's instances, and what it is drawn from (previewRenderer's resources) */
export interface OutlineRun {
    chunks: readonly { position: GPUBuffer; index: GPUBuffer; indexCount: number; baseVertex: number }[];
    origin: GPUBuffer;
    size: GPUBuffer;
    orientation: GPUBuffer;
    from: number;
    to: number;
    /** Each chunk's Draw block: where the run is drawn (its model matrix: the original, a drag, or a symmetry copy) */
    drawGroups: readonly GPUBindGroup[];
    /**
     * For balls: their colours and each chunk's Draw block, to draw the caps the front clip plane cuts into the mask too
     * (fs_clip_cap_mask): a cut ball is solid in the outline as it is in the picture
     */
    cap?: { colour: GPUBuffer; drawGroups: readonly GPUBindGroup[]; shape: CapShape };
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
// What the distances are measured from (the coverage, or it shrunk to drop specks), and the coverage itself
@group(0) @binding(0) var coverage: texture_2d<f32>;
@group(0) @binding(1) var<uniform> params: Params;
@group(0) @binding(2) var own: texture_2d<f32>;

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
    return vec4f(nearest, textureLoad(own, p, 0).r, 0.0, 1.0);
}
`;

// The coverage shrunk by a radius (the least within it), so that bits narrower than twice that are gone
const ERODE_WGSL = FULL_SCREEN_WGSL + /* wgsl */ `
struct Params { radius: i32, pad0: i32, pad1: i32, pad2: i32 };
@group(0) @binding(0) var coverage: texture_2d<f32>;
@group(0) @binding(1) var<uniform> params: Params;

@fragment
fn fs_erode(@builtin(position) at: vec4f) -> @location(0) vec4f {
    let p = vec2i(at.xy);
    let size = vec2i(textureDimensions(coverage));
    let r = params.radius;
    var least = 1.0;
    for (var dy = -r; dy <= r; dy++) {
        for (var dx = -r; dx <= r; dx++) {
            if (dx * dx + dy * dy > r * r) { continue; }
            let q = clamp(p + vec2i(dx, dy), vec2i(0), size - 1);
            least = min(least, textureLoad(coverage, q, 0).r);
        }
    }
    return vec4f(least);
}
`;

// The distance to the residue's edge down the column, and the outline it makes
const COMPOSITE_WGSL = FULL_SCREEN_WGSL + /* wgsl */ `
struct Params { colour: vec4f, rimColour: vec4f, width: f32, softness: f32, rim: f32, erosion: f32 };
@group(0) @binding(0) var rows: texture_2d<f32>;
@group(0) @binding(1) var<uniform> params: Params;

@fragment
fn fs_outline(@builtin(position) at: vec4f) -> @location(0) vec4f {
    let size = vec2i(textureDimensions(rows));
    let p = vec2i(at.xy);
    let own = textureLoad(rows, p, 0).g;
    // Wholly the residue: lit by the main draw, not outlined
    if (own > 0.99) { discard; }
    let reach = params.width + params.softness + 0.5 + params.erosion;
    let r = min(i32(ceil(reach)), ${MAX_REACH});
    var nearest = 1e9;
    for (var dy = -r; dy <= r; dy++) {
        let y = p.y + dy;
        if (y < 0 || y >= size.y) { continue; }
        let across = textureLoad(rows, vec2i(p.x, y), 0).r;
        if (across < ${DISTANCE_RANGE}.0) { nearest = min(nearest, length(vec2f(across, f32(dy)))); }
    }
    // Measured from the coverage shrunk to drop specks: as far again from its own edge
    nearest = max(0.0, nearest - params.erosion);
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
    // Two-tone: next to what it goes round, the rim's colour, then the outline's, the change antialiased over a pixel
    let colour = select(params.colour, mix(params.rimColour, params.colour, smoothstep(params.rim - 0.5, params.rim + 0.5, nearest)), params.rim > 0.0);
    return vec4f(colour.rgb, colour.a * alpha);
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
    return 0.2126 * r + 0.7152 * g + 0.0722 * b > 0.5 ? hoverOutlineSettings.darkColour : hoverOutlineSettings.lightColour;
};

export class HoverOutlineLayer {
    private readonly maskPipelines: { depth: GPURenderPipeline; through: GPURenderPipeline };
    private readonly meshMaskPipelines: { depth: GPURenderPipeline; through: GPURenderPipeline } | null;
    /** By honouring depth or not, and by shape (the pipeline constants capCylinder, capOctant) */
    private readonly capMaskPipelines: { depth: Record<CapShape, GPURenderPipeline>; through: Record<CapShape, GPURenderPipeline> } | null;
    private readonly rowsPipeline: GPURenderPipeline;
    private readonly erodePipeline: GPURenderPipeline;
    /** One an outline */
    private readonly erodeParams: GPUBuffer[];
    private readonly outlinePipeline: GPURenderPipeline;
    /** One an outline, as each reaches as far as it is wide */
    private readonly rowsParams: GPUBuffer[];
    /** One an outline */
    private readonly outlineParams: GPUBuffer[];
    private targets: { width: number; height: number; mask: GPUTexture; coverage: GPUTexture; eroded: GPUTexture; rows: GPUTexture[];
                       rowsGroups: GPUBindGroup[]; erodedRowsGroups: GPUBindGroup[]; erodeGroups: GPUBindGroup[];
                       outlineGroups: GPUBindGroup[] } | null = null;
    /** How many outlines the frame being drawn has: set by encodeMask, read by composite */
    private pending = 0;
    /** Where each is drawn: set by encodeMask, read by composite */
    private areas: OutlineRect[] = [];

    constructor(private readonly device: GPUDevice, colourFormat: GPUTextureFormat, frameLayout: GPUBindGroupLayout,
                private readonly sampleCount: number, depthFormat: GPUTextureFormat, meshes?: MeshMaskSource) {
        const maskModule = device.createShaderModule({ label: "hover outline mask", code: MASK_WGSL });
        const float3 = (location: number, stepMode: GPUVertexStepMode): GPUVertexBufferLayout =>
            ({ arrayStride: 12, stepMode, attributes: [{ shaderLocation: location, offset: 0, format: "float32x3" }] });
        // Placed by each chunk's Draw block (vs_outline_run_mask), where the preview's shaders are to hand: the original, a
        // drag, or the symmetry copy the hover is on
        const mask = (honourDepth: boolean) => device.createRenderPipeline({
            label: `hover outline mask${honourDepth ? "" : " (through)"}`,
            layout: device.createPipelineLayout({ bindGroupLayouts: meshes ? [frameLayout, meshes.drawLayout] : [frameLayout] }),
            vertex: {
                module: meshes ? meshes.module : maskModule, entryPoint: meshes ? "vs_outline_run_mask" : "vs_mask",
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
        // A mesh's part, by the same vertex shader as its overlay and so as the mesh itself: level with its own depth
        const meshMask = (honourDepth: boolean) => device.createRenderPipeline({
            label: `hover outline mesh mask${honourDepth ? "" : " (through)"}`,
            layout: device.createPipelineLayout({ bindGroupLayouts: [frameLayout, meshes!.drawLayout, meshes!.overlayLayout] }),
            vertex: { module: meshes!.module, entryPoint: "vs_hover_overlay", buffers: [float3(0, "vertex"), float3(1, "vertex")] },
            fragment: { module: meshes!.module, entryPoint: "fs_outline_mesh_mask", targets: [{ format: "r8unorm" }] },
            primitive: { topology: "triangle-list", cullMode: "none" },
            depthStencil: { format: depthFormat, depthWriteEnabled: false, depthCompare: honourDepth ? "less-equal" : "always" },
            multisample: { count: sampleCount },
        });
        this.meshMaskPipelines = meshes ? { depth: meshMask(true), through: meshMask(false) } : null;
        // A ball's cap, by the clip caps' own vertex stage (vs_clip_cap)
        const capMask = (honourDepth: boolean, shape: CapShape) => device.createRenderPipeline({
            label: `hover outline cap mask (${shape})${honourDepth ? "" : " (through)"}`,
            layout: device.createPipelineLayout({ bindGroupLayouts: [frameLayout, meshes!.drawLayout] }),
            vertex: {
                module: meshes!.module, entryPoint: "vs_clip_cap", constants: { capCylinder: shape === "cylinder" ? 1 : 0 },
                buffers: [
                    float3(0, "vertex"),
                    { arrayStride: 16, stepMode: "instance", attributes: [{ shaderLocation: 2, offset: 0, format: "float32x4" }] },
                    float3(3, "instance"), float3(4, "instance"),
                    { arrayStride: 64, stepMode: "instance",
                      attributes: [0, 1, 2, 3].map(i => ({ shaderLocation: 5 + i, offset: 16 * i, format: "float32x4" as GPUVertexFormat })) },
                ],
            },
            fragment: { module: meshes!.module, entryPoint: "fs_clip_cap_mask", targets: [{ format: "r8unorm" }],
                        constants: { capCylinder: shape === "cylinder" ? 1 : 0, capOctant: shape === "ortep" ? 1 : 0 } },
            primitive: { topology: "triangle-list", cullMode: "none" },
            depthStencil: { format: depthFormat, depthWriteEnabled: false, depthCompare: honourDepth ? "less-equal" : "always" },
            multisample: { count: sampleCount },
        });
        this.capMaskPipelines = meshes ? {
            depth: { sphere: capMask(true, "sphere"), cylinder: capMask(true, "cylinder"), ortep: capMask(true, "ortep") },
            through: { sphere: capMask(false, "sphere"), cylinder: capMask(false, "cylinder"), ortep: capMask(false, "ortep") },
        } : null;

        const rowsModule = device.createShaderModule({ label: "hover outline rows", code: HORIZONTAL_WGSL });
        this.rowsPipeline = device.createRenderPipeline({
            label: "hover outline rows",
            layout: "auto",
            vertex: { module: rowsModule, entryPoint: "vs_full" },
            fragment: { module: rowsModule, entryPoint: "fs_rows", targets: [{ format: "rgba16float" }] },
            primitive: { topology: "triangle-list" },
        });
        const erodeModule = device.createShaderModule({ label: "hover outline erode", code: ERODE_WGSL });
        this.erodePipeline = device.createRenderPipeline({
            label: "hover outline erode",
            layout: "auto",
            vertex: { module: erodeModule, entryPoint: "vs_full" },
            fragment: { module: erodeModule, entryPoint: "fs_erode", targets: [{ format: "r8unorm" }] },
            primitive: { topology: "triangle-list" },
        });
        this.erodeParams = Array.from({ length: MAX_GROUPS }, (_, i) =>
            device.createBuffer({ label: `hover outline erode ${i}`, size: 16, usage: BufferUsage.UNIFORM | BufferUsage.COPY_DST }));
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
        this.rowsParams = Array.from({ length: MAX_GROUPS }, (_, i) =>
            device.createBuffer({ label: `hover outline rows ${i}`, size: 16, usage: BufferUsage.UNIFORM | BufferUsage.COPY_DST }));
        this.outlineParams = Array.from({ length: MAX_GROUPS }, (_, i) =>
            device.createBuffer({ label: `hover outline ${i}`, size: 48, usage: BufferUsage.UNIFORM | BufferUsage.COPY_DST }));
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
        const eroded = texture("hover outline eroded", "r8unorm", 1, true);
        const rows = Array.from({ length: MAX_GROUPS }, (_, i) => texture(`hover outline rows ${i}`, "rgba16float", 1, true));
        const rowsGroup = (from: GPUTexture, params: GPUBuffer) => this.device.createBindGroup({
            layout: this.rowsPipeline.getBindGroupLayout(0),
            entries: [{ binding: 0, resource: from.createView() }, { binding: 1, resource: { buffer: params } }, { binding: 2, resource: coverage.createView() }],
        });
        const rowsGroups = this.rowsParams.map(params => rowsGroup(coverage, params));
        const erodedRowsGroups = this.rowsParams.map(params => rowsGroup(eroded, params));
        const erodeGroups = this.erodeParams.map(params => this.device.createBindGroup({
            layout: this.erodePipeline.getBindGroupLayout(0),
            entries: [{ binding: 0, resource: coverage.createView() }, { binding: 1, resource: { buffer: params } }],
        }));
        const outlineGroups = rows.map((texture, i) => this.device.createBindGroup({
            layout: this.outlinePipeline.getBindGroupLayout(0),
            entries: [{ binding: 0, resource: texture.createView() }, { binding: 1, resource: { buffer: this.outlineParams[i] } }],
        }));
        this.targets = { width, height, mask, coverage, eroded, rows, rowsGroups, erodedRowsGroups, erodeGroups, outlineGroups };
        return this.targets;
    }

    /**
     * Draw the runs into the mask, against `depth` (the frame's multisampled depth, as drawn), and find each
     * pixel's distance to them along its row. Before composite, in the same frame; nothing for no runs. `view`:
     * the part of the target a divided canvas's view is drawn in, for which `frameGroup`'s camera is.
     */
    encodeMask(encoder: GPUCommandEncoder, frameGroup: GPUBindGroup, depth: GPUTextureView, width: number, height: number,
               groups: readonly OutlineGroup[], zoom: number, camera: { projection: ArrayLike<number>; view: ArrayLike<number> },
               view?: OutlineRect): void {
        const hasMeshes = (group: OutlineGroup) => group.meshes.length > 0 && !!this.meshMaskPipelines;
        const drawn = hoverOutlineSettings.enabled ? groups.filter(group => group.runs.length > 0 || hasMeshes(group)).slice(0, MAX_GROUPS) : [];
        this.pending = drawn.length;
        if (!this.pending) return;
        const t = this.ensure(width, height);
        const scale = typeof window !== "undefined" ? window.devicePixelRatio || 1 : 1;
        const viewHeight = (view ? view.height : height) / scale;
        const whole: OutlineRect = view ?? { x: 0, y: 0, width, height };
        this.areas = [];
        drawn.forEach((group, i) => {
            const meshesAlone = group.runs.length === 0;
            const widths = outlineWidths(group.kind, zoom, viewHeight, meshesAlone);
            const lineWidth = widths.width * scale;
            const softness = widths.softness * scale;
            // Round a mesh's part alone, specks dropped (speckSize): bonds are thin enough zoomed out to be dropped too
            const erosion = meshesAlone ? Math.round(Math.max(0, hoverOutlineSettings.speckSize) * scale / 2) : 0;
            const reach = Math.min(Math.ceil(lineWidth + softness + 0.5 + erosion), MAX_REACH);
            // The part its passes need: round what it goes round, as far as it reaches (or all of the view)
            const part = group.box ? screenRect(group.box, camera.projection, camera.view, whole.width, whole.height, reach + 2, 1, true) : null;
            const area = part ? { x: whole.x + part.x, y: whole.y + part.y, width: part.width, height: part.height } : whole;
            this.areas.push(area);
            if (area.width <= 0 || area.height <= 0) return;
            this.device.queue.writeBuffer(this.rowsParams[i], 0, new Int32Array([reach, 0, 0, 0]));
            this.device.queue.writeBuffer(this.outlineParams[i], 0,
                new Float32Array([...group.colour, ...hoverOutlineSettings.selectionRimColour, lineWidth, softness, widths.rim * scale, erosion]));
            this.device.queue.writeBuffer(this.erodeParams[i], 0, new Int32Array([erosion, 0, 0, 0]));

            const mask = encoder.beginRenderPass({
                label: "hover outline mask",
                colorAttachments: [{ view: t.mask.createView(), resolveTarget: t.coverage.createView(),
                                     clearValue: { r: 0, g: 0, b: 0, a: 0 }, loadOp: "clear", storeOp: "discard" }],
                depthStencilAttachment: { view: depth, depthLoadOp: "load", depthStoreOp: "store" },
            });
            if (view) mask.setViewport(view.x, view.y, view.width, view.height, 0, 1);
            mask.setScissorRect(area.x, area.y, area.width, area.height);
            mask.setPipeline(hoverOutlineSettings.honourDepth ? this.maskPipelines.depth : this.maskPipelines.through);
            mask.setBindGroup(0, frameGroup);
            if (hasMeshes(group)) {
                const pipelines = this.meshMaskPipelines!;
                mask.setPipeline(hoverOutlineSettings.honourDepth ? pipelines.depth : pipelines.through);
                for (const mesh of group.meshes) {
                    mask.setBindGroup(2, mesh.group);
                    mesh.chunks.forEach((chunk, c) => {
                        // A gathered chunk's vertex numbers are not the mesh's, so its lists cannot be found (as its overlay)
                        if (chunk.firstVertex === null || !mesh.drawGroups[c]) return;
                        mask.setBindGroup(1, mesh.drawGroups[c]);
                        mask.setVertexBuffer(0, chunk.position);
                        mask.setVertexBuffer(1, chunk.normal);
                        mask.setIndexBuffer(chunk.index, "uint32");
                        mask.drawIndexed(chunk.indexCount, 1, 0, chunk.baseVertex);
                    });
                }
                mask.setPipeline(hoverOutlineSettings.honourDepth ? this.maskPipelines.depth : this.maskPipelines.through);
            }
            for (const run of group.runs) {
                mask.setVertexBuffer(1, run.origin);
                mask.setVertexBuffer(2, run.size);
                mask.setVertexBuffer(3, run.orientation);
                for (const [c, chunk] of run.chunks.entries()) {
                    if (this.meshMaskPipelines) {
                        if (!run.drawGroups[c]) continue;
                        mask.setBindGroup(1, run.drawGroups[c]);
                    }
                    mask.setVertexBuffer(0, chunk.position);
                    mask.setIndexBuffer(chunk.index, "uint32");
                    mask.drawIndexed(chunk.indexCount, run.to - run.from, 0, chunk.baseVertex, run.from);
                }
            }
            // The caps of the balls and sticks among them (the vertex stage drops any the plane does not cut)
            const capPipelines = hoverOutlineSettings.honourDepth ? this.capMaskPipelines?.depth : this.capMaskPipelines?.through;
            for (const run of capPipelines ? group.runs : []) {
                if (!run.cap) continue;
                mask.setPipeline(capPipelines![run.cap.shape]);
                mask.setVertexBuffer(1, run.cap.colour);
                mask.setVertexBuffer(2, run.origin);
                mask.setVertexBuffer(3, run.size);
                mask.setVertexBuffer(4, run.orientation);
                run.chunks.forEach((chunk, c) => {
                    const drawGroup = run.cap!.drawGroups[c];
                    if (!drawGroup) return;
                    mask.setBindGroup(1, drawGroup);
                    mask.setVertexBuffer(0, chunk.position);
                    mask.setIndexBuffer(chunk.index, "uint32");
                    mask.drawIndexed(chunk.indexCount, run.to - run.from, 0, chunk.baseVertex, run.from);
                });
            }
            mask.end();

            if (erosion > 0) {
                const erode = encoder.beginRenderPass({
                    label: "hover outline erode",
                    colorAttachments: [{ view: t.eroded.createView(), clearValue: { r: 0, g: 0, b: 0, a: 0 }, loadOp: "clear", storeOp: "store" }],
                });
                erode.setScissorRect(area.x, area.y, area.width, area.height);
                erode.setPipeline(this.erodePipeline);
                erode.setBindGroup(0, t.erodeGroups[i]);
                erode.draw(3);
                erode.end();
            }

            const rows = encoder.beginRenderPass({
                label: "hover outline rows",
                colorAttachments: [{ view: t.rows[i].createView(), clearValue: { r: DISTANCE_RANGE, g: 0, b: 0, a: 1 }, loadOp: "clear", storeOp: "store" }],
            });
            rows.setScissorRect(area.x, area.y, area.width, area.height);
            rows.setPipeline(this.rowsPipeline);
            rows.setBindGroup(0, erosion > 0 ? t.erodedRowsGroups[i] : t.rowsGroups[i]);
            rows.draw(3);
            rows.end();
        });
    }

    /**
     * The outline over what `pass` (the frame's overlays: its colour and depth) has, if encodeMask found any. `view`:
     * kept to a divided canvas's view, so that a glow does not reach into the next (the scissor stays set in `pass`).
     * `frameGroup`: the bind group `pass` had at 0, put back for what follows in it.
     */
    composite(pass: GPURenderPassEncoder, view?: OutlineRect, frameGroup?: GPUBindGroup): void {
        if (!this.pending || !this.targets) return;
        const count = this.pending;
        this.pending = 0;
        pass.setPipeline(this.outlinePipeline);
        for (let i = 0; i < count; i++) {
            const area = this.areas[i];
            if (!area || area.width <= 0 || area.height <= 0) continue;
            pass.setScissorRect(area.x, area.y, area.width, area.height);
            pass.setBindGroup(0, this.targets.outlineGroups[i]);
            pass.draw(3);
        }
        // The pass goes on to the overlays and text, which are not to be cut to the outline's area, and which draw
        // with the frame's bind group at 0 as the pass was given it (the FPS meter's lines set no other)
        if (view) pass.setScissorRect(view.x, view.y, view.width, view.height);
        else pass.setScissorRect(0, 0, this.targets.width, this.targets.height);
        if (frameGroup) pass.setBindGroup(0, frameGroup);
    }

    private destroyTargets() {
        if (!this.targets) return;
        this.targets.mask.destroy();
        this.targets.coverage.destroy();
        this.targets.eroded.destroy();
        this.targets.rows.forEach(texture => texture.destroy());
        this.targets = null;
    }

    destroy(): void {
        this.destroyTargets();
        this.rowsParams.forEach(buffer => buffer.destroy());
        this.erodeParams.forEach(buffer => buffer.destroy());
        this.outlineParams.forEach(buffer => buffer.destroy());
    }
}
