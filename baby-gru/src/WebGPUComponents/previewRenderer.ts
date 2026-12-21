/**
 * The WebGPU renderer for the scene's DisplayBuffers, drawing into its own canvas: the main view
 * (MoorhenWebGPUMainView), and snapshots, screenshots and movies.
 *
 * Nothing is shared with the WebGL context. It reads the same DisplayBuffers (their CPU-side
 * typed arrays) and the same camera, uploads what it needs into its own GPU buffers, and keeps
 * those until the DisplayBuffer's data changes or the buffer leaves the scene.
 *
 * What it cannot draw is listed by planPreview. What it draws: triangles lit and fogged as the
 * WebGL triangle shader has them (textured too: base colour, normal and metallic-roughness maps,
 * see surfaceTextures.ts), perfect spheres as impostors, LINES and NORMALLINES as thick lines,
 * GPU-resident meshes (map contours) as surfaces or thick lines, labels, overlays and textured
 * shapes, with 4x multisampling; shadows, ambient occlusion and edges (effectPasses.ts), depth
 * blur, divided views, stereo and anaglyph; and transparent geometry depth-peeled as WebGL peels
 * it (depthPeel.ts), or blended over the opaque scene unsorted when order-independent
 * transparency is off.
 */
import type { DisplayBuffer } from '../WebGLgComponents/displayBuffer';
import * as mat4 from 'gl-matrix/mat4';
import { viewProjection } from '../WebGLgComponents/mgWebGLParts/projection';
import { type CapShape, capShapeOf, instanceBall, planeMayCut } from '../WebGLgComponents/clipCaps';
import { hoveredCopyOf } from '../WebGLgComponents/symmetryHover';
import * as quat from 'gl-matrix/quat';
import { BufferUsage, GpuSpanTimer, MapMode, ShaderStage, TextureUsage, getGpuContext, withGpuOwner } from './gpu';
import { SnapshotTile, expandTile, narrowToTile, planTiles } from './snapshotTiles';
import { type CasterBounds, type ShadowSoftness, casterBounds, setShadowPlaneUniforms, shadowCamera, shadowFrameUniforms } from './shadowMap';
import { SCREENSHOT_HARD_SHADOW_RADIUS_TEXELS, SCREENSHOT_SOFT_SHADOW_TARGET_TEXELS, SOFT_SHADOW_TARGET_TEXELS } from '../WebGLgComponents/shadowFrustum';

/**
 * How soft the shadow is, for shadowCamera: the scene's softness in a map of `texels`, with WebGL's
 * filters. A snapshot (softShadows) is drawn better than the canvas, as WebGL's screenshots are:
 * more texels for a soft shadow, and a hard one's edge smoothed rather than one compare.
 */
const shadowSoftness = (shadow: { softness: number }, texels: number, target: { softShadows?: boolean }): ShadowSoftness => ({
    softness: shadow.softness,
    mapSize: texels,
    targetTexels: target.softShadows ? SCREENSHOT_SOFT_SHADOW_TARGET_TEXELS : SOFT_SHADOW_TARGET_TEXELS,
    hardRadiusTexels: target.softShadows ? SCREENSHOT_HARD_SHADOW_RADIUS_TEXELS : 0,
});
import { PREVIEW_WGSL } from './previewShaders';
import { TextLayer, textBatchesOf } from './textLayer';
import { OverlayLines, overlayLineBatchesOf } from './overlayLines';
import { PencilOverlay } from './pencilOverlay';
import { TexturedShapeLayer } from './texturedShapes';
import { FieldShading } from './fieldShading';
import type { SurfaceField } from './smoothSurface/surfaceField';
import { smoothSurfaceSetting } from '../utils/smoothSurface';
import { SurfaceTextures } from './surfaceTextures';
import { EffectMaps, EffectPasses, GBUFFER_DEPTH_FORMAT, GBUFFER_NORMAL_FORMAT, effectMargin, gbufferScale } from './effectPasses';
import { DepthPeel, PEEL_COLOUR_FORMAT, PEEL_DEPTH_FORMAT, type PeelTargets, transparentLayers } from './depthPeel';
import { DepthBlur, depthBlurMargin } from './depthBlur';
import { AnaglyphCombine, anaglyphUniforms } from './anaglyphCombine';
import { type HoverHighlight, type HoverOverlay, NO_HIGHLIGHT, NO_HOVER, type SubBufferHighlight, hoverHighlight } from './hoverHighlight';
import { HOVER_ORANGE, HoverOverlayLayer } from './hoverOverlay';
import { HoverOutlineLayer, type OutlineGroup, type OutlineMesh, type OutlineRun, outlineColour } from './hoverOutline';
import { type WorldBox, sectionsBox, selectedInstanceRuns, unionBox } from '../WebGLgComponents/instanceRuns';
import { hoverOutlineSettings, meshPartBox, selectionFillColour, selectionOutlineColour } from '../WebGLgComponents/hoverOutline';
import { SELECTED_MASK, SELECTED_POINT, selectionBox, selectionInfluence } from '../WebGLgComponents/meshSelection';
import { type Shows, hoverRunBuffers, selectionRunBuffers, whatShows } from '../WebGLgComponents/outlineVisibility';
import {
    ColourSource, FRAME_FLOATS, MeshChunk, PreviewCameraSource, PreviewDraw, PreviewPlan, PreviewView, effectSettings, frameUniforms, hoverSphereRadius, interactiveGlow, interactiveModel, planMeshChunks, previewCameraFrame, planFrame, previewViews, shadingDebug, symmetryCopyGrey, viewShows,
} from './previewScene';


/**
 * WebGL's thick lines are 2 × pixelZoom × size² Å wide, pixelZoom being 0.04 × zoom when the
 * buffer has no primitive sizes (map contours have none) and size the map line width:
 * drawCore.ts sets pixelZoom; linesToThickLinesWithIndices makes the "normals" size long, and
 * thick-lines-vertex-shader.js offsets by pixelZoom times their length squared, each way.
 */
export const thickLineHalfWidth = (lineWidth: number, zoom: number): number => 0.04 * zoom * lineWidth * lineWidth;

/**
 * Pixels per angstrom at the view centre, from the whole image's frame uniforms (projection, then
 * view) and its width: how big the effects' reach in angstroms is on screen.
 */
function pixelsPerAngstrom(frame: Float32Array, camera: PreviewCameraSource, width: number): number {
    const centre = [-camera.origin[0], -camera.origin[1], -camera.origin[2], 1];
    const eye = [0, 1, 2, 3].map(r => frame[16 + r] * centre[0] + frame[20 + r] * centre[1] + frame[24 + r] * centre[2] + frame[28 + r]);
    const clip = (p: number[]) => [0, 3].map(r => frame[r] * p[0] + frame[4 + r] * p[1] + frame[8 + r] * p[2] + frame[12 + r] * p[3]);
    const a = clip(eye), b = clip([eye[0] + 1, eye[1], eye[2], eye[3]]);
    return Math.abs(b[0] / b[1] - a[0] / a[1]) * width / 2;
}

const SAMPLE_COUNT = 4;
/** Floats in a Draw uniform block (previewShaders.ts): colour, params, copyColour, model, ambient, output, highlight. */
const DRAW_FLOATS = 44;
/** Bytes between one copy's Draw block and the next: the uniform offset alignment WebGPU guarantees. */
const DRAW_STRIDE = 256;
const IDENTITY = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1];

/**
 * The Draw block for one copy of a draw. `copyColour` is set for symmetry copies drawn in one
 * grey; `model` places the copy (identity for the original). `opaque`: drawn by a pipeline that
 * writes its colour as it is, not blended (what a transparent snapshot's fading needs to know).
 * `highlight`: what the hover lights in an instanced mesh, and `firstVertex` the mesh vertex the
 * chunk drawn with this block starts at (null: its vertices were gathered, so no section can be
 * found in it).
 */
function drawBlock(colour: ArrayLike<number>, alpha: number, halfWidth: number, copyColour: number[] | null,
                   model: ArrayLike<number>, out: Float32Array, offset = 0, segmentColours = 0, ambient: number | null = null,
                   opaque = true, highlight: SubBufferHighlight = NO_HIGHLIGHT, firstVertex: number | null = 0,
                   viewDependentTransparency = false): void {
    out.set([colour[0], colour[1], colour[2], colour[3], alpha, halfWidth, copyColour ? 1 : 0, segmentColours], offset);
    out.set(copyColour ?? [0, 0, 0, 0], offset + 8);
    out.set(Array.from(model).slice(0, 16), offset + 12);
    out.set(ambient === null ? [0, 0, 0, 0] : [ambient, ambient, ambient, 1], offset + 28);
    out.set([opaque ? 1 : 0, viewDependentTransparency ? 1 : 0, 0, 0], offset + 32);
    const ints = new Int32Array(out.buffer, out.byteOffset, out.length);
    const sectionKnown = firstVertex !== null && highlight.from >= 0;
    ints.set([highlight.instance, sectionKnown ? highlight.from : -1, sectionKnown ? highlight.to : -1, firstVertex ?? 0], offset + 36);
    ints.set([highlight.runFrom, highlight.runTo, Math.round(hoverOutlineSettings.lighten * 1000), 0], offset + 40);
}

const DEPTH_FORMAT: GPUTextureFormat = "depth24plus";
/** The light's depth map: sampled with comparison, so a depth format that filters. */
const SHADOW_MAP_FORMAT: GPUTextureFormat = "depth32float";
/**
 * The largest tile a snapshot is drawn in. Multisampled colour and depth take 32 bytes a pixel,
 * so a 2048 x 2048 tile needs 128 MB on top of the image; bigger images are drawn in tiles.
 */
const MAX_SNAPSHOT_TILE = 2048;
/**
 * The largest tile with edges on, whose g-buffer is twice the tile and its margin: small enough
 * that every tile gets the full scale (gbufferScale), so that tiles join.
 */
const MAX_SNAPSHOT_TILE_WITH_EDGES = 1024;

/** An image rendered offscreen: RGBA, 8 bits a channel, top row first. */
export interface PreviewSnapshot {
    width: number;
    height: number;
    data: Uint8ClampedArray;
    /** What was drawn (the last tile's report: every tile draws the same things). */
    report: PreviewFrameReport;
    tiles: number;
}

/** Where one frame goes: the multisampled targets it is drawn into, and what they resolve to. */
interface FrameTarget {
    /** The whole image's size, which the camera frames. */
    width: number;
    height: number;
    /** The part of it this frame draws, or null for all of it. */
    tile: SnapshotTile | null;
    colour: GPUTexture;
    depth: GPUTexture;
    resolve: GPUTextureView;
    /** Whether to time the frame (canvas frames only, for the status line). */
    timed: boolean;
    /**
     * Shadows drawn as WebGL's screenshots draw them, better than the canvas: a hard edge smoothed,
     * and a soft shadow in more texels. The canvas leaves it out.
     */
    softShadows?: boolean;
    /** The background cleared to nothing (alpha 0), for a screenshot with a transparent background. */
    transparentBackground?: boolean;
    /**
     * Smooth surfaces shaded and coloured per pixel from their fields wherever they have one, whatever
     * the settings (smoothSurfaceSetting.fieldShading, pixelColours) say for the canvas: screenshots.
     */
    bestSurfaces?: boolean;
}

/**
 * A triangle mesh drawn straight from GPU buffers made on this renderer's device, with the draw's
 * size in a buffer too: map contours made on the GPU (../mapContour).
 *
 * As a surface ("triangles": drawIndexedIndirect, lit as the other meshes are) or as the edges of
 * its triangles, each once (`lines`), `lineWidth` wide in the units of the map line width setting
 * ("lines", unlit, and "lit-lines": WebGL's LINES and NORMALLINES). The lines are quads built in
 * the vertex shader, from the position, normal and line buffers bound as storage, so those need
 * STORAGE usage too, and their drawIndirect arguments have 6 vertices per line.
 */
export interface PreviewGpuDraw {
    /** The same from frame to frame for the same thing, so its uniforms can be kept. */
    key: string;
    position: GPUBuffer;
    normal: GPUBuffer;
    /** uint32 triangle indices. */
    index: GPUBuffer;
    /** For the line styles: the triangles' edges, each once, as pairs of uint32 vertex indices. */
    lines: GPUBuffer;
    /** drawIndexedIndirect's arguments for "triangles", drawIndirect's for the line styles. */
    drawArgs: GPUBuffer;
    drawArgsOffset: number;
    style: "triangles" | "lines" | "lit-lines";
    /** For the line styles: as mapContourSettings.mapLineWidth. */
    lineWidth: number;
    colour: [number, number, number, number];
    transparent: boolean;
    /** Whether the surface thickens where it is seen edge-on (viewDependentTransparency.ts). */
    viewDependentTransparency?: boolean;
}

export interface PreviewFrameReport {
    plan: PreviewPlan;
    /** GPU buffers created this frame because a DisplayBuffer was new or had changed. */
    uploads: number;
    /** CPU time spent building and submitting the frame, ms. */
    cpuMs: number;
    /** Text labels drawn (all atlases). */
    labels: number;
    /** Segments of the line overlays (FPS meter, measuring lines) drawn. */
    overlaySegments: number;
    /** Textured shapes drawn. */
    shapes: number;
    /** Transparent layers peeled (depthPeel.ts); 0 when the frame blended its transparency unsorted. */
    peelLayers: number;
}

/** One drawable piece of a sub-buffer: the whole of it, unless it is too big for one GPU buffer. */
interface ChunkResources {
    position: GPUBuffer;
    normal: GPUBuffer;
    /** Per-vertex colours; null when colours are per instance or uniform. */
    colour: GPUBuffer | null;
    /** Texture coordinates, for a sub-buffer with a material; null otherwise. */
    uv: GPUBuffer | null;
    index: GPUBuffer;
    indexCount: number;
    /** Added to each index: minus the first vertex of a window onto the mesh (see MeshChunk). */
    baseVertex: number;
    /**
     * The mesh vertex this chunk's vertex 0 is (vertex_index counts from there), for the hover
     * highlight's vertex numbers; null for a chunk whose vertices were gathered (MeshChunk.remap).
     */
    firstVertex: number | null;
}

/** Some of a PERFECT_SPHERES sub-buffer's spheres: all of them, unless too many for one buffer. */
interface SphereChunk {
    origin: GPUBuffer;
    size: GPUBuffer;
    colour: GPUBuffer;
    count: number;
}

/** The GPU side of one sub-buffer. */
interface SubBufferResources {
    dataVersion: number;
    /** The arrays these were uploaded from, so that a replaced array is noticed too. */
    sources: unknown[];
    buffers: GPUBuffer[];
    chunks: ChunkResources[];
    /** Per-instance colours (colour source "instance"), shared by every chunk. */
    instanceColour: GPUBuffer | null;
    instanceOrigin: GPUBuffer | null;
    instanceSize: GPUBuffer | null;
    instanceOrientation: GPUBuffer | null;
    /** For PERFECT_SPHERES, in place of chunks and the instance buffers. */
    spheres: SphereChunk[];
    /** For LINES and NORMALLINES: their arrays bound as storage, and how many segments. */
    segments: { bindGroup: GPUBindGroup; count: number } | null;
    /**
     * A Draw block per copy, original first, DRAW_STRIDE apart; remade when the copies grow. A mesh
     * in more than one chunk has a set of them per chunk, chunk after chunk (block c x copies + k),
     * as the hover highlight needs each chunk's first vertex.
     */
    drawUniforms: GPUBuffer;
    /** One per block. */
    bindGroups: GPUBindGroup[];
}

/**
 * Which pass a pipeline draws in: the picture, the effects' g-buffer, the light's shadow map, or a
 * layer of transparent geometry peeled (depthPeel.ts).
 */
type PassKind = "main" | "gbuffer" | "shadow" | "peel";

/**
 * The depth pre-pass, for what is shaded per pixel from a field (fs_field: 64 loads for the normal
 * and a search of the atoms for the colour, each fragment): "depth" draws its depth alone, colour
 * writes off; "after-depth" then shades it where its depth is the nearest, so each pixel is shaded
 * once however many layers of the surface lie behind it. "none": as everything else is drawn.
 */
type Prepass = "none" | "depth" | "after-depth";

/** A pass's outputs for a pre-pass stage: colour writes off and depth written; then equal depth passes. */
function withPrepass(out: { targets: GPUColorTargetState[]; depthStencil: GPUDepthStencilState; multisample: GPUMultisampleState }, prepass: Prepass) {
    if (prepass === "depth") {
        return {
            ...out,
            targets: out.targets.map(target => ({ format: target.format, writeMask: 0 })),
            depthStencil: { ...out.depthStencil, depthWriteEnabled: true, depthCompare: "less" as GPUCompareFunction },
        };
    }
    if (prepass === "after-depth") {
        // The same positions (FieldOut's is invariant), so the same depths: less-equal lets exactly
        // the nearest through.
        return { ...out, depthStencil: { ...out.depthStencil, depthWriteEnabled: false, depthCompare: "less-equal" as GPUCompareFunction } };
    }
    return out;
}

type PipelineKind = "mesh-vertex" | "mesh-uniform" | "instanced-vertex" | "instanced-instance" | "instanced-uniform" | "spheres";

const pipelineKind = (instanced: boolean, colour: ColourSource): PipelineKind =>
    instanced
        ? (colour === "vertex" ? "instanced-vertex" : colour === "instance" ? "instanced-instance" : "instanced-uniform")
        : (colour === "uniform" ? "mesh-uniform" : "mesh-vertex");

/** The fragment entry point a line pipeline draws with in a pass. */
const lineFragment = (pass: PassKind, lit: boolean): string =>
    pass === "gbuffer" ? "fs_gbuffer" : pass === "peel" ? (lit ? "fs_lit_line_peel" : "fs_line_peel") : lit ? "fs_lit_line" : "fs_line";

const asFloat32 = (data: ArrayLike<number>): Float32Array =>
    data instanceof Float32Array ? data : Float32Array.from(data);

const asUint32 = (data: ArrayLike<number>): Uint32Array =>
    data instanceof Uint32Array ? data : Uint32Array.from(data);

/**
 * Which renderer configured each canvas context last. A canvas has one WebGPU context however
 * often getContext is called, so two renderers on one canvas share it - as when React's
 * StrictMode mounts the main view twice in development, and the first renderer is destroyed after
 * the second has configured the context. Only the last to configure may unconfigure.
 */
const canvasOwners = new WeakMap<GPUCanvasContext, WebGPUPreviewRenderer>();

export class WebGPUPreviewRenderer {
    private readonly device: GPUDevice;
    private readonly context: GPUCanvasContext;
    private readonly format: GPUTextureFormat;
    private readonly module: GPUShaderModule;
    private readonly frameBuffer: GPUBuffer;
    /** The frame's uniforms with white stand-ins for the effects maps, for frames without effects. */
    private readonly frameBindGroup: GPUBindGroup;
    /**
     * The g-buffer pass's: the same camera, narrowed for a tile to the tile and its margin (see
     * expandTile) where the frame's is narrowed to the tile.
     */
    private readonly gbufferFrameBuffer: GPUBuffer;
    private readonly gbufferFrameBindGroup: GPUBindGroup;
    /** And with this frame's maps, remade when the maps are. */
    private effectsFrameBindGroup: { maps: EffectMaps | null; shadowMap: GPUTextureView | null; bindGroup: GPUBindGroup } | null = null;
    /** Ambient occlusion and edges: the g-buffer and the passes that read it. */
    private readonly effects: EffectPasses;
    /** The light's depth, drawn each frame with shadows on; remade when the size wanted changes. */
    private shadowMapTexture: GPUTexture | null = null;
    private shadowMapView: GPUTextureView | null = null;
    /** Its stand-in where a frame has none, and the pass that draws into it reads. */
    private readonly noShadowMap: GPUTexture;
    private readonly shadowSampler: GPUSampler;
    /** Depth peeling's stand-ins where a frame does not peel (bindings 6 and 7), and its passes. */
    private readonly noOpaqueDepth: GPUTexture;
    private readonly noPreviousLayer: GPUTexture;
    private readonly depthPeel: DepthPeel;
    /** Depth blur (depthBlur.ts): its pictures and passes. */
    private readonly depthBlur: DepthBlur;
    private readonly anaglyph: AnaglyphCombine;
    /** The shadow pass's frame: the light's camera (shadowMap.ts). */
    private readonly shadowFrameBuffer: GPUBuffer;
    private readonly shadowFrameBindGroup: GPUBindGroup;
    private casters: { sources: unknown[]; bounds: CasterBounds | null } | null = null;
    private readonly frameLayout: GPUBindGroupLayout;
    private readonly drawLayout: GPUBindGroupLayout;
    private readonly pipelineLayout: GPUPipelineLayout;
    /** Thick lines: the mesh's buffers as storage, at group 2. */
    private readonly lineLayout: GPUBindGroupLayout;
    private readonly linePipelineLayout: GPUPipelineLayout;
    /** LINES and NORMALLINES from DisplayBuffers: positions, normals, colours, segments, at group 2. */
    private readonly segmentLayout: GPUBindGroupLayout;
    private readonly segmentPipelineLayout: GPUPipelineLayout;
    private readonly pipelines = new Map<string, GPURenderPipeline>();
    private readonly resources = new Map<DisplayBuffer, (SubBufferResources | undefined)[]>();
    private readonly frameData = new Float32Array(FRAME_FLOATS);
    private colourTarget: GPUTexture | null = null;
    private depthTarget: GPUTexture | null = null;
    /** Other canvases drawn with renderTo: each one's context and multisampled targets. */
    private readonly otherCanvases = new Map<HTMLCanvasElement, { context: GPUCanvasContext; colour: GPUTexture | null; depth: GPUTexture | null }>();
    /** Whether depthTarget can be read as a texture, as the depth blur reads it. */
    private depthTargetReadable = false;
    private destroyed = false;
    private readonly gpuDrawUniforms = new Map<string, {
        buffer: GPUBuffer;
        bindGroup: GPUBindGroup;
        /** The thick lines' storage bindings, and the buffers they were made for. */
        lines?: { sources: GPUBuffer[]; bindGroup: GPUBindGroup };
    }>();
    /** The largest GPU buffer this renderer makes; bigger meshes are drawn in chunks. */
    private readonly maxBufferBytes: number;
    /** GPU time of each frame's render pass, where the device can time. */
    private readonly frameTimer: GpuSpanTimer | null;
    /** Labels, from the WebGL renderer's glyph atlases; drawn last. */
    private readonly textLayer: TextLayer;
    /** The FPS meter and the measuring lines; drawn over the scene, before the text. */
    private readonly overlayLines: OverlayLines;
    /** The pencil look (pencilOverlay.ts): over the scene, before the overlays. */
    private readonly pencil: PencilOverlay;
    /** Planes of values coloured through a ramp (glRef.texturedShapes); after the meshes. */
    private readonly texturedShapes: TexturedShapeLayer;
    /** Meshes' textures (DisplayBuffer.materials), uploaded from the texture registry. */
    private readonly surfaceTextures: SurfaceTextures;
    /** Textured meshes: the frame, the draw, and the material at group 2. */
    private readonly texturedPipelineLayout: GPUPipelineLayout;
    /** Smooth surfaces shaded per pixel from their field (fieldShading.ts): the field at group 2. */
    private readonly fieldShading: FieldShading;
    private readonly fieldPipelineLayout: GPUPipelineLayout;
    /** The smooth mesh hover overlay (MetaBalls, surfaces): drawn after the scene. */
    private readonly hoverOverlay: HoverOverlayLayer;
    /** The residue selection on ribbons and surfaces (meshSelection.ts): a pale fill, drawn as the hover overlay is, under it */
    private readonly selectionOverlay: HoverOverlayLayer;
    /** Whether the frame being drawn shows the residue selection: not in a picture; set by drawFrame. */
    private selectionShown = true;
    /** What of the hover's and the selection's lit meshes and bonds is outlined and filled (outlineVisibility.ts); set by drawFrame. */
    private hoverShows: Shows = whatShows([], []);
    private selectionShows: Shows = whatShows([], []);
    /** The outline round a hovered residue of instances lit by residue (Moorhen's own bonds) */
    private readonly hoverOutline: HoverOutlineLayer;
    /** What the hover lights in the frame being drawn (hoverHighlight.ts); set by drawFrame. */
    private hover: HoverHighlight = NO_HOVER;
    /** The symmetry copy the hover is on, by its placement; null for the original (symmetryHover.ts) */
    private hoverSymmetry: ArrayLike<number> | null = null;
    /** Whether the frame being drawn shades smooth surfaces per pixel from their fields, and colours them; set by drawFrame. */
    private perPixel = { normals: true, colours: true };
    /** On the shared device: removed again by destroy(), which must not destroy the device. */
    private readonly errorListener: (event: GPUUncapturedErrorEvent) => void;

    /**
     * Configure the canvas on the shared device (../gpu: the adapter's largest buffers and
     * storage bindings, and timestamps where offered). Rejects with a readable message if any
     * step fails, so the caller can show it as it stands.
     *
     * A lost device is reported to `onDeviceLost` when given (the renderer is then unusable, and
     * a new one, on a new device, can be made), otherwise to `onError` like any other error.
     */
    static async create(canvas: HTMLCanvasElement, onError: (message: string) => void,
                        options: { maxBufferBytes?: number; onDeviceLost?: (message: string) => void } = {}): Promise<WebGPUPreviewRenderer> {
        const { device } = await getGpuContext();
        // The DOM library's getContext overloads do not include "webgpu" yet.
        const context = canvas.getContext("webgpu") as unknown as GPUCanvasContext | null;
        if (!context) throw new Error("The canvas would not give a WebGPU context.");
        // Meshes bigger than the largest buffer are drawn in chunks. For tests: a smaller limit
        // than the device's, to exercise the chunking.
        const maxBufferBytes = Math.min(device.limits.maxBufferSize, options.maxBufferBytes ?? Infinity);
        return new WebGPUPreviewRenderer(device, context, onError, maxBufferBytes, options.onDeviceLost ?? onError);
    }

    private constructor(device: GPUDevice, context: GPUCanvasContext, onError: (message: string) => void,
                        maxBufferBytes: number, onDeviceLost: (message: string) => void) {
        this.device = device;
        this.maxBufferBytes = maxBufferBytes;
        this.context = context;
        this.format = navigator.gpu.getPreferredCanvasFormat();
        context.configure({ device, format: this.format, alphaMode: "opaque" });
        canvasOwners.set(context, this);

        // Any error outside an error scope on the shared device, whoever caused it: the device
        // logs them too (../gpu/context.ts).
        this.errorListener = (event: GPUUncapturedErrorEvent) => onError(event.error.message);
        device.addEventListener("uncapturederror", this.errorListener);
        device.lost.then(info => {
            if (!this.destroyed) onDeviceLost(`WebGPU device lost: ${info.message || info.reason}`);
        });

        this.module = device.createShaderModule({ label: "preview", code: PREVIEW_WGSL });
        // The frame's uniforms, and the effects maps every lit pipeline reads (previewShaders.ts).
        this.frameLayout = device.createBindGroupLayout({
            label: "preview frame",
            entries: [
                { binding: 0, visibility: ShaderStage.VERTEX | ShaderStage.FRAGMENT, buffer: { type: "uniform" } },
                { binding: 1, visibility: ShaderStage.FRAGMENT, texture: { sampleType: "float" } },
                { binding: 2, visibility: ShaderStage.FRAGMENT, texture: { sampleType: "float" } },
                { binding: 3, visibility: ShaderStage.FRAGMENT, sampler: { type: "filtering" } },
                { binding: 4, visibility: ShaderStage.FRAGMENT, texture: { sampleType: "depth" } },
                { binding: 5, visibility: ShaderStage.FRAGMENT, sampler: { type: "comparison" } },
                { binding: 6, visibility: ShaderStage.FRAGMENT, texture: { sampleType: "depth", multisampled: true } },
                { binding: 7, visibility: ShaderStage.FRAGMENT, texture: { sampleType: "depth" } },
            ],
        });
        this.drawLayout = device.createBindGroupLayout({
            label: "preview draw",
            entries: [{ binding: 0, visibility: ShaderStage.VERTEX | ShaderStage.FRAGMENT, buffer: { type: "uniform" } }],
        });
        this.pipelineLayout = device.createPipelineLayout({ bindGroupLayouts: [this.frameLayout, this.drawLayout] });
        this.lineLayout = device.createBindGroupLayout({
            label: "preview thick lines",
            entries: [0, 1, 2].map(binding => ({ binding, visibility: ShaderStage.VERTEX, buffer: { type: "read-only-storage" as const } })),
        });
        this.linePipelineLayout = device.createPipelineLayout({ bindGroupLayouts: [this.frameLayout, this.drawLayout, this.lineLayout] });
        this.segmentLayout = device.createBindGroupLayout({
            label: "preview segments",
            entries: [3, 4, 5, 6].map(binding => ({ binding, visibility: ShaderStage.VERTEX, buffer: { type: "read-only-storage" as const } })),
        });
        this.segmentPipelineLayout = device.createPipelineLayout({ bindGroupLayouts: [this.frameLayout, this.drawLayout, this.segmentLayout] });
        this.frameBuffer = device.createBuffer({
            label: "preview frame uniforms",
            size: FRAME_FLOATS * 4,
            usage: BufferUsage.UNIFORM | BufferUsage.COPY_DST,
        });
        this.effects = new EffectPasses(device);
        this.noShadowMap = device.createTexture({
            label: "no shadow map", size: [1, 1], format: SHADOW_MAP_FORMAT,
            usage: TextureUsage.TEXTURE_BINDING | TextureUsage.RENDER_ATTACHMENT,
        });
        // As WebGL's comparison sampler: linear, so one lookup blends the 2 x 2 around it; lit
        // where the point is no further from the light than what the light saw; clamped.
        this.shadowSampler = device.createSampler({
            label: "shadow map", compare: "less-equal", magFilter: "linear", minFilter: "linear",
            addressModeU: "clamp-to-edge", addressModeV: "clamp-to-edge",
        });
        this.noOpaqueDepth = device.createTexture({
            label: "no opaque depth", size: [1, 1], format: DEPTH_FORMAT, sampleCount: SAMPLE_COUNT,
            usage: TextureUsage.TEXTURE_BINDING | TextureUsage.RENDER_ATTACHMENT,
        });
        this.noPreviousLayer = device.createTexture({
            label: "no previous peel layer", size: [1, 1], format: PEEL_DEPTH_FORMAT,
            usage: TextureUsage.TEXTURE_BINDING | TextureUsage.RENDER_ATTACHMENT,
        });
        this.depthPeel = new DepthPeel(device, this.format, SAMPLE_COUNT, DEPTH_FORMAT);
        this.depthBlur = new DepthBlur(device, this.format, SAMPLE_COUNT, this.effects.sampler);
        this.anaglyph = new AnaglyphCombine(device, this.format);
        this.frameBindGroup = this.frameBindGroupWith(null);
        this.shadowFrameBuffer = device.createBuffer({
            label: "shadow frame uniforms", size: FRAME_FLOATS * 4, usage: BufferUsage.UNIFORM | BufferUsage.COPY_DST,
        });
        this.shadowFrameBindGroup = this.frameBindGroupWith(null, this.shadowFrameBuffer);
        this.gbufferFrameBuffer = device.createBuffer({
            label: "g-buffer frame uniforms",
            size: FRAME_FLOATS * 4,
            usage: BufferUsage.UNIFORM | BufferUsage.COPY_DST,
        });
        this.gbufferFrameBindGroup = this.frameBindGroupWith(null, this.gbufferFrameBuffer);
        this.frameTimer = GpuSpanTimer.create(device, "preview frame");
        this.textLayer = new TextLayer(device, this.format, this.frameLayout, SAMPLE_COUNT, DEPTH_FORMAT);
        this.overlayLines = new OverlayLines(device, this.format, this.frameLayout, SAMPLE_COUNT, DEPTH_FORMAT);
        this.pencil = new PencilOverlay(device, this.format, this.frameLayout, SAMPLE_COUNT, DEPTH_FORMAT);
        this.texturedShapes = new TexturedShapeLayer(device, this.format, this.frameLayout, SAMPLE_COUNT, DEPTH_FORMAT);
        this.surfaceTextures = new SurfaceTextures(device);
        this.texturedPipelineLayout = device.createPipelineLayout({
            bindGroupLayouts: [this.frameLayout, this.drawLayout, this.surfaceTextures.layout],
        });
        this.fieldShading = new FieldShading(device);
        this.fieldPipelineLayout = device.createPipelineLayout({
            bindGroupLayouts: [this.frameLayout, this.drawLayout, this.fieldShading.layout],
        });
        this.hoverOverlay = new HoverOverlayLayer(device, this.module, this.frameLayout, this.drawLayout,
            this.colourTargetState(true), DEPTH_FORMAT, SAMPLE_COUNT, maxBufferBytes);
        this.selectionOverlay = new HoverOverlayLayer(device, this.module, this.frameLayout, this.drawLayout,
            this.colourTargetState(true), DEPTH_FORMAT, SAMPLE_COUNT, maxBufferBytes,
            { layout: this.hoverOverlay.layout, fieldLayout: this.hoverOverlay.fieldLayout });
        this.hoverOutline = new HoverOutlineLayer(device, this.format, this.frameLayout, SAMPLE_COUNT, DEPTH_FORMAT,
            { module: this.module, drawLayout: this.drawLayout, overlayLayout: this.hoverOverlay.layout });
    }

    /**
     * The render passes' GPU time since the last call (mean and largest, ms, of the frames that
     * were timed), or null if the device cannot time.
     */
    takeFrameGpuTime(): { meanMs: number; maxMs: number; count: number } | null {
        return this.frameTimer?.take() ?? null;
    }

    /** The device everything is drawn with: GPU buffers for gpuDraws must be made on it. */
    get gpuDevice(): GPUDevice {
        return this.device;
    }

    /**
     * Draw one frame of `displayBuffers` as seen by `camera`, at the canvas's current size.
     *
     * The canvas's width and height are the caller's business (device pixels); this only follows
     * them.
     */
    render(displayBuffers: readonly DisplayBuffer[], camera: PreviewCameraSource, gpuDraws: readonly PreviewGpuDraw[] = [],
           options: { transparentBackground?: boolean } = {}): PreviewFrameReport {
        const canvas = this.context.canvas as HTMLCanvasElement;
        const width = Math.max(1, canvas.width);
        const height = Math.max(1, canvas.height);
        this.ensureTargets(width, height, !!camera.useOffScreenBuffers);
        // See-through while 2D objects are drawn behind the scene: the frame is cleared to nothing
        // and comes out premultiplied (as a transparent snapshot's does), and the canvas has to be
        // composited as premultiplied rather than opaque. Reconfigured only when that changes.
        const transparent = !!options.transparentBackground;
        if (transparent !== this.canvasTransparent) {
            this.canvasTransparent = transparent;
            this.context.configure({ device: this.device, format: this.format, alphaMode: transparent ? "premultiplied" : "opaque" });
        }
        return this.drawFrame(displayBuffers, camera, gpuDraws, {
            width, height, tile: null, colour: this.colourTarget, depth: this.depthTarget,
            resolve: this.context.getCurrentTexture().createView(), timed: true, transparentBackground: transparent,
        });
    }

    /** Whether the canvas is configured premultiplied, for a see-through background (render). */
    private canvasTransparent = false;

    /**
     * Draw one frame of `displayBuffers` as seen by `camera` into another canvas than the
     * renderer's, at that canvas's current size: a second view of the same scene (the clip, fog
     * and blur widget's side-on view). The buffers already on the GPU for the renderer's own frames
     * are drawn from where they are, and `gpuDraws` (the GPU map contours) too: nothing is uploaded
     * again. The canvas is configured on the renderer's device the first time; releaseCanvas, or
     * destroy, lets it go. Not timed: the GPU timer is the main view's.
     */
    renderTo(canvas: HTMLCanvasElement, displayBuffers: readonly DisplayBuffer[], camera: PreviewCameraSource,
             gpuDraws: readonly PreviewGpuDraw[] = []): PreviewFrameReport {
        let other = this.otherCanvases.get(canvas);
        if (!other) {
            const context = canvas.getContext("webgpu") as unknown as GPUCanvasContext | null;
            if (!context) throw new Error("The canvas would not give a WebGPU context.");
            context.configure({ device: this.device, format: this.format, alphaMode: "opaque" });
            other = { context, colour: null, depth: null };
            this.otherCanvases.set(canvas, other);
        }
        const width = Math.max(1, canvas.width);
        const height = Math.max(1, canvas.height);
        if (!other.colour || other.colour.width !== width || other.colour.height !== height) {
            other.colour?.destroy();
            other.depth?.destroy();
            ({ colour: other.colour, depth: other.depth } = this.multisampledTargets(width, height, "other view"));
        }
        return this.drawFrame(displayBuffers, camera, gpuDraws, {
            width, height, tile: null, colour: other.colour, depth: other.depth,
            resolve: other.context.getCurrentTexture().createView(), timed: false,
        });
    }

    /** Stop drawing into a canvas renderTo drew into, and free what it kept for it. */
    releaseCanvas(canvas: HTMLCanvasElement): void {
        const other = this.otherCanvases.get(canvas);
        if (!other) return;
        other.colour?.destroy();
        other.depth?.destroy();
        other.context.unconfigure();
        this.otherCanvases.delete(canvas);
    }

    /**
     * Render `width` x `height` pixels of the scene offscreen, as `render` would draw it on a
     * canvas of that size, and read them back. Any size: images bigger than a tile (2048, or
     * `maxTile`, or the device's largest texture) are drawn in tiles, each with the whole image's
     * camera narrowed to the tile, so they join without seams.
     *
     * This waits for the GPU (it has to, to read the image), so it is for screenshots and tests,
     * not for every frame.
     */
    async snapshot(displayBuffers: readonly DisplayBuffer[], camera: PreviewCameraSource, gpuDraws: readonly PreviewGpuDraw[],
                   width: number, height: number, options: { maxTile?: number; softShadows?: boolean; transparentBackground?: boolean; bestSurfaces?: boolean } = {}): Promise<PreviewSnapshot> {
        width = Math.round(width);
        height = Math.round(height);
        const settings = effectSettings(camera, width, height);
        const edgeCap = settings.edges ? MAX_SNAPSHOT_TILE_WITH_EDGES : Infinity;
        // With depth blur, a tile is drawn with a margin as wide as the blur reaches, and only the
        // tile kept, so that what it blurs in from past its edge is the scene there.
        const blurMargin = depthBlurMargin(settings.depthBlur, width / (camera.canvas?.width || width));
        const maxTile = Math.min(options.maxTile ?? MAX_SNAPSHOT_TILE, edgeCap, this.device.limits.maxTextureDimension2D - 2 * blurMargin);
        const tiles = planTiles(width, height, maxTile);
        const data = new Uint8ClampedArray(width * height * 4);
        // The canvas format, so that the pipelines are shared; on some systems it is BGRA.
        const bgra = this.format === "bgra8unorm";
        let report: PreviewFrameReport;
        let targets: { colour: GPUTexture; depth: GPUTexture } | null = null;
        try {
            for (const tile of tiles) {
                const drawn = blurMargin > 0 && tiles.length > 1 ? expandTile(tile, blurMargin, width, height) : tile;
                if (!targets || targets.colour.width !== drawn.width || targets.colour.height !== drawn.height) {
                    targets?.colour.destroy();
                    targets?.depth.destroy();
                    targets = this.multisampledTargets(drawn.width, drawn.height, "snapshot", !!settings.depthBlur);
                }
                const image = this.device.createTexture({
                    label: "snapshot tile", size: [drawn.width, drawn.height], format: this.format,
                    usage: TextureUsage.RENDER_ATTACHMENT | TextureUsage.COPY_SRC,
                });
                // Rows of a texture copy are padded to 256 bytes.
                const bytesPerRow = Math.ceil(tile.width * 4 / 256) * 256;
                const readback = this.device.createBuffer({
                    label: "snapshot tile read back", size: bytesPerRow * tile.height,
                    usage: BufferUsage.MAP_READ | BufferUsage.COPY_DST,
                });
                try {
                    report = this.drawFrame(displayBuffers, camera, gpuDraws, {
                        width, height, tile: drawn, colour: targets.colour, depth: targets.depth, resolve: image.createView(), timed: false,
                        softShadows: options.softShadows,
                        transparentBackground: options.transparentBackground,
                        bestSurfaces: options.bestSurfaces,
                    });
                    const encoder = this.device.createCommandEncoder({ label: "snapshot copy" });
                    encoder.copyTextureToBuffer({ texture: image, origin: [tile.x - drawn.x, tile.y - drawn.y] },
                        { buffer: readback, bytesPerRow }, [tile.width, tile.height]);
                    this.submit([encoder.finish()]);
                    await readback.mapAsync(MapMode.READ);
                    const rows = new Uint8Array(readback.getMappedRange());
                    for (let row = 0; row < tile.height; row++) {
                        const from = row * bytesPerRow;
                        const to = ((tile.y + row) * width + tile.x) * 4;
                        if (bgra) {
                            for (let i = 0; i < tile.width * 4; i += 4) {
                                data[to + i] = rows[from + i + 2];
                                data[to + i + 1] = rows[from + i + 1];
                                data[to + i + 2] = rows[from + i];
                                data[to + i + 3] = rows[from + i + 3];
                            }
                        } else {
                            data.set(rows.subarray(from, from + tile.width * 4), to);
                        }
                        // Opaque, as the canvas shows it (alphaMode "opaque"), whatever alpha the
                        // passes left: the picture on screen ignores it.
                        if (!options.transparentBackground) {
                            for (let i = 3; i < tile.width * 4; i += 4) data[to + i] = 255;
                        } else {
                            // Drawn premultiplied, on nothing (drawFrame): straightened, as an image wants it.
                            for (let i = 0; i < tile.width * 4; i += 4) {
                                const a = data[to + i + 3];
                                if (a === 0 || a === 255) continue;
                                for (let c = 0; c < 3; c++) data[to + i + c] = Math.min(255, Math.round(data[to + i + c] * 255 / a));
                            }
                        }
                    }
                } finally {
                    image.destroy();
                    readback.destroy();
                }
            }
        } finally {
            targets?.colour.destroy();
            targets?.depth.destroy();
        }
        return { width, height, data, report, tiles: tiles.length };
    }

    private drawFrame(displayBuffers: readonly DisplayBuffer[], camera: PreviewCameraSource, gpuDraws: readonly PreviewGpuDraw[],
                      target: FrameTarget): PreviewFrameReport {
        const started = performance.now();
        // The whole scene goes to syncResources, so leaving the hover balls out of a picture's
        // plan does not throw their GPU copies away.
        const plan = planFrame(displayBuffers, camera.hoverSuppressed);
        const uploads = this.syncResources(displayBuffers, plan.draws);
        // What the hover lights: read by writeDrawBlocks and drawHoverOverlay, in every view.
        this.hover = hoverHighlight(camera, displayBuffers);
        this.hoverSymmetry = camera.hoverSuppressed ? null : camera.state?.hover_symmetry ?? null;
        this.selectionShown = !camera.hoverSuppressed;
        // What can be seen of what is lit (outlineVisibility.ts): bonds in an opaque surface, or a see-through surface round bonds, not
        this.hoverShows = whatShows(this.hover.overlays.map(overlay => overlay.buffer),
            hoverRunBuffers(displayBuffers, camera.pickLevel ?? 0, camera.state?.hoveridx ?? -1, camera.state?.hover_point ?? -1,
                camera.store?.getState().hoveringStates?.hoveredSection ?? null));
        this.selectionShows = whatShows(displayBuffers.filter(buffer => buffer?.visible && buffer.pick_info?.selected_owners),
            selectionRunBuffers(displayBuffers));
        // Whether smooth surfaces with a field are shaded and coloured from it in this frame: read at
        // draw time, so switching either costs a frame, not a new surface.
        this.perPixel = {
            normals: !!target.bestSurfaces || smoothSurfaceSetting.fieldShading,
            colours: !!target.bestSurfaces || smoothSurfaceSetting.pixelColours,
        };
        // A divided canvas - three ways, stereo side by side or crossed, multiple views - is drawn
        // view by view (drawViews); the ordinary view keeps the frame below, its passes unchanged.
        const views = previewViews(camera, displayBuffers, target.width, target.height);
        if (views) return this.drawViews(views, plan, uploads, started, displayBuffers, camera, gpuDraws, target);
        if (camera.doAnaglyphStereo && camera.stereoQuats && camera.stereoQuats.length >= 2) {
            return this.drawAnaglyph(displayBuffers, camera, gpuDraws, target, started);
        }

        const uniforms = frameUniforms(camera, target.width, target.height, this.frameData);
        const whole = uniforms.slice();
        // Before `whole` is narrowed to a tile
        const perAngstrom = pixelsPerAngstrom(whole, camera, target.width);
        // The projection is the frame's first 16 floats (Frame in previewShaders.ts).
        if (target.tile) narrowToTile(uniforms, target.tile, target.width, target.height);

        const background = camera.background_colour;
        const encoder = this.device.createCommandEncoder({ label: "preview frame" });
        const timing = target.timed ? this.frameTimer?.writes() ?? null : null;

        const settings = effectSettings(camera, target.width, target.height);
        // Depth blur: the scene resolves into its sharp picture, and the blur and the mix follow
        // before the overlays (depthBlur.ts).
        const blurSettings = settings.depthBlur;
        const blur = blurSettings ? this.depthBlur.ensure(target.colour.width, target.colour.height) : null;
        // The first pass of the frame starts the GPU timer; the main pass ends it.
        let timingStarted = false;
        const startTiming = () => {
            if (!timing || timingStarted) return undefined;
            timingStarted = true;
            return timing(0);
        };

        // Shadows: the casters into the light's depth map, with the light's camera (shadowMap.ts).
        // The same for every tile of a snapshot, since it is the whole view's.
        let shadowMap: GPUTextureView | null = null;
        if (settings.shadow) {
            const texels = Math.max(1, Math.min(settings.shadow.texels, this.device.limits.maxTextureDimension2D));
            shadowMap = this.ensureShadowMap(texels);
            this.casters = casterBounds(displayBuffers, this.casters);
            const light = shadowCamera(camera, this.casters.bounds, target.width / target.height, shadowSoftness(settings.shadow, texels, target));
            this.device.queue.writeBuffer(this.shadowFrameBuffer, 0, shadowFrameUniforms(light));
            const shadowPass = encoder.beginRenderPass({
                label: "shadow map",
                colorAttachments: [],
                depthStencilAttachment: { view: shadowMap, depthClearValue: 1, depthLoadOp: "clear", depthStoreOp: "store" },
                timestampWrites: startTiming(),
            });
            // Into the corner a soft shadow needs (the whole map for a hard one). The clear covers
            // all of it, so the rest reads as lit.
            shadowPass.setViewport(0, 0, light.region.width, light.region.height, 0, 1);
            shadowPass.setBindGroup(0, this.shadowFrameBindGroup);
            for (const item of plan.draws) this.drawOne(shadowPass, item, camera, "shadow");
            for (const item of gpuDraws) this.drawGpu(shadowPass, item, camera.zoom, "shadow");
            shadowPass.end();
            uniforms.set(light.textureMatrix, 84);
            uniforms.set([1 / texels, 1 / texels, light.bias, light.region.radiusTexels], 100);
            setShadowPlaneUniforms(uniforms, light.textureMatrix, light.bias);
        }

        // Ambient occlusion and edges, if asked for: the scene into the g-buffer, then the maps.
        // Over the image, or for a tile over the tile and enough round it to join its neighbours.
        let maps: EffectMaps | null = null;
        const tile = target.tile ?? { x: 0, y: 0, width: target.width, height: target.height };
        let area = tile;
        if (EffectPasses.wanted(settings)) {
            if (target.tile) {
                area = expandTile(target.tile, effectMargin(settings, perAngstrom), target.width, target.height);
                narrowToTile(whole, area, target.width, target.height);
            }
            this.device.queue.writeBuffer(this.gbufferFrameBuffer, 0, whole);
            const gbuffer = encoder.beginRenderPass({
                ...this.effects.gbufferPass(area.width, area.height, gbufferScale(settings, area.width, area.height)),
                timestampWrites: startTiming(),
            });
            gbuffer.setBindGroup(0, this.gbufferFrameBindGroup);
            this.depthPrepass(gbuffer, plan.draws, camera, "gbuffer");
            for (const item of plan.draws) this.drawOne(gbuffer, item, camera, "gbuffer", "after-depth");
            for (const item of gpuDraws) this.drawGpu(gbuffer, item, camera.zoom, "gbuffer");
            gbuffer.end();
            maps = this.effects.encode(encoder, settings, whole.subarray(0, 16), [area.x, area.y]);
        }
        uniforms.set([maps?.flags[0] ?? 0, maps?.flags[1] ?? 0, shadowMap ? 1 : 0, maps?.edgeScale ?? 1], 76);
        uniforms.set([tile.x - area.x, tile.y - area.y, 1 / area.width, 1 / area.height], 80);
        // A transparent snapshot fades with distance rather than fogging into the background's
        // colour (fogged in previewShaders.ts): over that colour, the same picture.
        uniforms.set([target.transparentBackground ? 1 : 0, shadingDebug.stripes ? 1 : 0, 0, 0], 104);
        this.device.queue.writeBuffer(this.frameBuffer, 0, uniforms);

        let shapes = 0;
        const frameGroup = maps || shadowMap ? this.effectsBindGroup(maps, shadowMap) : this.frameBindGroup;
        // For a transparent screenshot, nothing: alpha 0, and no colour either, so that everything
        // drawn - antialiased edges, blended surfaces, the depth blur - comes out premultiplied, with
        // nothing of a background that is not there in it. snapshot straightens the colours as it
        // reads them back. (WebGL clears to the background's colour with alpha 0, so its edges
        // carry a fringe of it.)
        const clearColour = target.transparentBackground
            ? { r: 0, g: 0, b: 0, a: 0 }
            : { r: background[0], g: background[1], b: background[2], a: 1 };
        // The last pass ends the GPU timer (and starts it, if nothing has).
        const endTiming = () => (timing ? (timingStarted ? timing(undefined, 1) : timing(0, 1)) : undefined);

        // Transparency: peeled and composited exactly when the scene asks for it as WebGL's does
        // (depthPeel.ts), otherwise blended over the opaque scene in the order it comes.
        const anyTransparent = plan.draws.some(item => item.transparent && !item.buffer.isHoverBuffer)
            || gpuDraws.some(item => item.transparent);
        const peelLayers = transparentLayers(camera, anyTransparent);
        // The hovered residue's outline (hoverOutline.ts): drawn against the scene's depth once the scene is
        // drawn, so the scene's pass ends there, keeping its colour and depth, and the overlays follow in a pass
        // of their own, as with depth blur.
        const outlineGroups = this.outlineGroups(plan.draws, background, camera, displayBuffers);
        const outline = outlineGroups.length > 0;
        let pass: GPURenderPassEncoder | null = null;
        let peel: PeelTargets | null = null;
        if (peelLayers > 0) {
            peel = this.depthPeel.ensure(target.colour.width, target.colour.height, peelLayers);
            // The opaque scene, multisampled, its depth kept to peel and composite against.
            const opaque = encoder.beginRenderPass({
                label: "opaque",
                timestampWrites: startTiming(),
                colorAttachments: [{ view: target.colour.createView(), clearValue: clearColour, loadOp: "clear", storeOp: "store" }],
                depthStencilAttachment: { view: peel.opaqueDepthView, depthClearValue: 1.0, depthLoadOp: "clear", depthStoreOp: "store" },
            });
            opaque.setBindGroup(0, frameGroup);
            this.depthPrepass(opaque, plan.draws, camera, "main");
            for (const item of plan.draws) if (!item.transparent) this.drawOne(opaque, item, camera, "main", "after-depth");
            for (const item of gpuDraws) if (!item.transparent) this.drawGpu(opaque, item, camera.zoom);
            // Textured shapes after the meshes, as GLrender draws them after drawTriangles; they are
            // opaque, so they hide what is behind them.
            const shapeCount = this.texturedShapes.draw(opaque, camera.store?.getState().glRef?.texturedShapes ?? []);
            opaque.end();

            this.depthPeel.clearZeroLayer(encoder, peel);
            for (let k = 0; k < peelLayers; k++) {
                const layer = encoder.beginRenderPass(this.depthPeel.layerPass(peel, k));
                layer.setBindGroup(0, this.frameBindGroupWith(maps, this.frameBuffer, shadowMap,
                    { opaque: peel.opaqueDepthView, previous: peel.previousViews[k] }));
                for (const item of plan.draws) if (item.transparent) this.drawOne(layer, item, camera, "peel");
                for (const item of gpuDraws) if (item.transparent) this.drawGpu(layer, item, camera.zoom, "peel");
                layer.end();
            }

            // With depth blur, resolved into the sharp picture; the blur's mix replaces this colour.
            const composite = encoder.beginRenderPass({
                label: "peel composite",
                colorAttachments: [{
                    view: target.colour.createView(), resolveTarget: blur?.sharpView, loadOp: "load", storeOp: blur ? "discard" : "store",
                }],
            });
            this.depthPeel.composite(composite, peel);
            composite.end();

            if (!blur && !outline) {
                // Overlays and text over the composite, against the opaque depth, and the resolve.
                pass = encoder.beginRenderPass({
                    label: "overlays",
                    timestampWrites: endTiming(),
                    colorAttachments: [{ view: target.colour.createView(), resolveTarget: target.resolve, loadOp: "load", storeOp: "discard" }],
                    depthStencilAttachment: { view: peel.opaqueDepthView, depthLoadOp: "load", depthStoreOp: "discard" },
                });
                pass.setBindGroup(0, frameGroup);
            }
            shapes = shapeCount;
        } else {
            // With depth blur, resolved into the sharp picture, its depth kept for the blur; without,
            // the overlays follow in this pass and it resolves into the image.
            const scene = encoder.beginRenderPass({
                label: blur || outline ? "scene" : undefined,
                timestampWrites: blur || outline ? startTiming() : endTiming(),
                colorAttachments: [{
                    view: target.colour.createView(),
                    // With an outline and no blur, kept multisampled for the overlays' pass to resolve
                    resolveTarget: blur?.sharpView ?? (outline ? undefined : target.resolve),
                    clearValue: clearColour,
                    loadOp: "clear",
                    storeOp: outline && !blur ? "store" : "discard",
                }],
                depthStencilAttachment: {
                    view: target.depth.createView(),
                    depthClearValue: 1.0,
                    depthLoadOp: "clear",
                    depthStoreOp: blur || outline ? "store" : "discard",
                },
            });
            scene.setBindGroup(0, frameGroup);

            // Opaque first, then transparent over it, as the WebGL renderer orders them.
            this.depthPrepass(scene, plan.draws, camera, "main");
            for (const transparent of [false, true]) {
                for (const item of plan.draws) {
                    if (item.transparent !== transparent) continue;
                    this.drawOne(scene, item, camera, "main", "after-depth");
                }
                for (const item of gpuDraws) {
                    if (item.transparent === transparent) this.drawGpu(scene, item, camera.zoom);
                }
            }
            // Where the front clip plane cuts the balls of Moorhen's own bonds, their caps, after the meshes (drawClipCaps)
            this.drawClipCaps(scene, plan.draws, camera);
            // Textured shapes after the meshes, as GLrender draws them after drawTriangles.
            shapes = this.texturedShapes.draw(scene, camera.store?.getState().glRef?.texturedShapes ?? []);
            // The hover overlay last, as drawCore draws it after the scene (and so under the blur).
            this.drawHoverOverlay(scene, plan.draws);
            if (blur || outline) scene.end();
            else pass = scene;
        }
        if (outline) {
            const depth = peel ? peel.opaqueDepthView : target.depth.createView();
            this.hoverOutline.encodeMask(encoder, frameGroup, depth, target.colour.width, target.colour.height, outlineGroups, camera.zoom,
                { projection: uniforms.subarray(0, 16), view: uniforms.subarray(16, 32) });
        }
        if (blur && blurSettings) {
            // The blur and the mix into the multisampled colour, then the overlays over that, sharp,
            // against the scene's depth, and the resolve.
            const depth = peel ? peel.opaqueDepthView : target.depth.createView();
            const scale = target.width / (camera.canvas?.width || target.width);
            this.depthBlur.encode(encoder, blur, blurSettings, scale, depth, peel ? peel.depthViews[0] : null,
                this.noPreviousLayer.createView(), target.colour.createView());
            pass = encoder.beginRenderPass({
                label: "overlays",
                timestampWrites: endTiming(),
                colorAttachments: [{ view: target.colour.createView(), resolveTarget: target.resolve, loadOp: "load", storeOp: "discard" }],
                depthStencilAttachment: { view: depth, depthLoadOp: "load", depthStoreOp: "discard" },
            });
            pass.setBindGroup(0, frameGroup);
        }
        if (!pass && outline) {
            pass = encoder.beginRenderPass({
                label: "overlays",
                timestampWrites: endTiming(),
                colorAttachments: [{ view: target.colour.createView(), resolveTarget: target.resolve, loadOp: "load", storeOp: "discard" }],
                depthStencilAttachment: { view: peel ? peel.opaqueDepthView : target.depth.createView(), depthLoadOp: "load", depthStoreOp: "discard" },
            });
            pass.setBindGroup(0, frameGroup);
        }
        if (!pass) throw new Error("No pass for the overlays");
        // Peeled, the hover overlay goes over the composite, against the opaque depth: drawn with
        // the peel layers it would be composited under the transparent ones, or out of them.
        if (peel) this.drawHoverOverlay(pass, plan.draws);
        // The pencil look over the scene, under the outline, the overlays and the text
        if (settings.pencil) {
            this.pencil.draw(pass, {
                ...settings.pencil,
                gbuffer: EffectPasses.wanted(settings) ? this.effects.gbuffer : null,
                camera: uniforms.subarray(0, 32),
                viewport: { x: 0, y: 0, width: target.colour.width, height: target.colour.height },
                pixelsPerAngstrom: perAngstrom,
                origin: [tile.x, tile.y],
                imageScale: target.width / (camera.canvas?.width || target.width),
                paper: background,
                transparentBackground: !!target.transparentBackground,
            });
        }
        // The outline round the hovered residue, over it all but the overlays and text
        if (outline) this.hoverOutline.composite(pass, undefined, frameGroup);
        // Then the overlays, as drawCore ends its frame: the FPS meter and measuring lines, over
        // everything, then text - over everything, or (atomLabelDepthMode) depth-tested.
        const view = uniforms.slice(16, 32) as unknown as mat4.mat4;
        const overlaySegments = this.overlayLines.draw(pass, overlayLineBatchesOf(camera, view, target.width, target.height, target.tile));
        const labels = this.textLayer.draw(pass, textBatchesOf(camera), camera.zoom, target.height);
        pass.end();
        this.dropGpuDrawUniforms(gpuDraws);
        if (timing) this.frameTimer.resolve(encoder);
        this.submit([encoder.finish()]);
        if (timing) this.frameTimer.collect();
        this.surfaceTextures.prune();
        this.fieldShading.prune();

        return { plan, uploads, cpuMs: performance.now() - started, labels, overlaySegments, shapes, peelLayers };
    }

    /**
     * Anaglyph stereo (anaglyphCombine.ts): each eye's frame - the camera turned by its stereo
     * quaternion, the left the first, as drawScene turns it - drawn whole on nothing, fog fading
     * it, into a picture of its own, and the two put together into the target, each eye in its
     * colour channels on the background. Each eye is an ordinary frame, so has everything one has:
     * effects, transparency, depth blur, labels.
     */
    private drawAnaglyph(displayBuffers: readonly DisplayBuffer[], camera: PreviewCameraSource, gpuDraws: readonly PreviewGpuDraw[],
                         target: FrameTarget, started: number): PreviewFrameReport {
        const quats = camera.stereoQuats ?? [];
        const eyes = this.anaglyph.eyeViews(target.colour.width, target.colour.height);
        let report: PreviewFrameReport | null = null;
        for (let i = 0; i < 2; i++) {
            const turned = quat.multiply(quat.create(), Array.from(camera.myQuat) as quat.quat, Array.from(quats[i]) as quat.quat);
            const eye = Object.create(camera, {
                myQuat: { value: Array.from(turned) }, doAnaglyphStereo: { value: false },
            }) as PreviewCameraSource;
            const drawn = this.drawFrame(displayBuffers, eye, gpuDraws, {
                ...target, resolve: eyes[i], timed: false, transparentBackground: true,
            });
            report = report ?? drawn;
        }
        this.anaglyph.combine(target.resolve, anaglyphUniforms(camera.anaglyphColours, camera.background_colour, !!target.transparentBackground));
        return { ...report!, cpuMs: performance.now() - started };
    }

    /** Let go of the uniforms of GPU draws that are gone. */
    private dropGpuDrawUniforms(gpuDraws: readonly PreviewGpuDraw[]): void {
        for (const [key, uniforms] of this.gpuDrawUniforms) {
            if (!gpuDraws.some(item => item.key === key)) {
                uniforms.buffer.destroy();
                this.gpuDrawUniforms.delete(key);
            }
        }
    }

    /**
     * A divided canvas, as drawScene draws one: each view a frame of its own size - its own turn,
     * and for multiple views its own origin and group of buffers - drawn into its part of the
     * image (or of a tile of it). Each view has its own shadow map and effects maps, worked out for
     * it alone. Then, over all of them, the depth blur; labels in every view (depth-tested ones,
     * atomLabelDepthMode, with the scene, as GLrender draws them); and in the first view the
     * overlay text and FPS meter, as WebGL draws them there.
     *
     * The views share the frame's uniform buffers, so each is encoded and submitted on its own,
     * with its uniforms written just before: the queue keeps the writes and the submissions in
     * order. The multisampled colour and depth are kept from one view to the next, cleared only by
     * the first, and resolved once at the end.
     */
    private drawViews(views: PreviewView[], plan: PreviewPlan, uploads: number, started: number, displayBuffers: readonly DisplayBuffer[],
                      camera: PreviewCameraSource, gpuDraws: readonly PreviewGpuDraw[], target: FrameTarget): PreviewFrameReport {
        const settings = effectSettings(camera, target.width, target.height);
        const blurSettings = settings.depthBlur;
        const blur = blurSettings ? this.depthBlur.ensure(target.colour.width, target.colour.height) : null;
        const timing = target.timed ? this.frameTimer?.writes() ?? null : null;
        let timingStarted = false;
        const startTiming = () => {
            if (!timing || timingStarted) return undefined;
            timingStarted = true;
            return timing(0);
        };
        const endTiming = () => (timing ? (timingStarted ? timing(undefined, 1) : timing(0, 1)) : undefined);
        const background = camera.background_colour;
        const clearColour = target.transparentBackground
            ? { r: 0, g: 0, b: 0, a: 0 }
            : { r: background[0], g: background[1], b: background[2], a: 1 };
        const anyTransparent = plan.draws.some(item => item.transparent && !item.buffer.isHoverBuffer)
            || gpuDraws.some(item => item.transparent);
        const peelLayers = transparentLayers(camera, anyTransparent);
        const peel = peelLayers > 0 ? this.depthPeel.ensure(target.colour.width, target.colour.height, peelLayers) : null;
        const depthView = peel ? peel.opaqueDepthView : target.depth.createView();
        const tile = target.tile ?? { x: 0, y: 0, width: target.width, height: target.height };
        const allText = textBatchesOf(camera);
        const labelsInScene = allText.filter(batch => !batch.onTop);
        const shapesSource = camera.store?.getState().glRef?.texturedShapes ?? [];
        let shadowMap: GPUTextureView | null = null;
        let shadowTexels = 0;
        if (settings.shadow) {
            shadowTexels = Math.max(1, Math.min(settings.shadow.texels, this.device.limits.maxTextureDimension2D));
            shadowMap = this.ensureShadowMap(shadowTexels);
            this.casters = casterBounds(displayBuffers, this.casters);
        }

        let first = true;
        let shapes = 0;
        let labels = 0;
        // The views drawn in this target, for their labels and the first's overlays at the end.
        const drawn: { uniforms: Float32Array; rect: SnapshotTile; view: PreviewView; part: SnapshotTile; camera: PreviewCameraSource }[] = [];
        for (const view of views) {
            // The part of the view in this target: all of it, or what of it falls in the tile.
            const x0 = Math.max(view.x, tile.x), y0 = Math.max(view.y, tile.y);
            const x1 = Math.min(view.x + view.width, tile.x + tile.width), y1 = Math.min(view.y + view.height, tile.y + tile.height);
            if (x1 <= x0 || y1 <= y0) continue;
            const part = { x: x0 - view.x, y: y0 - view.y, width: x1 - x0, height: y1 - y0 };
            const rect = { x: x0 - tile.x, y: y0 - tile.y, width: x1 - x0, height: y1 - y0 };
            const viewCamera = Object.create(camera, {
                myQuat: { value: view.quat }, origin: { value: view.origin },
            }) as PreviewCameraSource;
            const items = plan.draws.filter(item => viewShows(view, item.buffer));

            const uniforms = frameUniforms(viewCamera, view.width, view.height);
            const whole = uniforms.slice();
            const perAngstrom = pixelsPerAngstrom(whole, viewCamera, view.width);
            narrowToTile(uniforms, part, view.width, view.height);
            const encoder = this.device.createCommandEncoder({ label: "preview view" });

            if (shadowMap) {
                const light = shadowCamera(viewCamera, this.casters?.bounds ?? null, view.width / view.height,
                    shadowSoftness(settings.shadow, shadowTexels, target));
                this.device.queue.writeBuffer(this.shadowFrameBuffer, 0, shadowFrameUniforms(light));
                const shadowPass = encoder.beginRenderPass({
                    label: "shadow map",
                    colorAttachments: [],
                    depthStencilAttachment: { view: shadowMap, depthClearValue: 1, depthLoadOp: "clear", depthStoreOp: "store" },
                    timestampWrites: startTiming(),
                });
                shadowPass.setViewport(0, 0, light.region.width, light.region.height, 0, 1);
                shadowPass.setBindGroup(0, this.shadowFrameBindGroup);
                for (const item of items) this.drawOne(shadowPass, item, viewCamera, "shadow");
                for (const item of gpuDraws) this.drawGpu(shadowPass, item, camera.zoom, "shadow");
                shadowPass.end();
                uniforms.set(light.textureMatrix, 84);
                uniforms.set([1 / shadowTexels, 1 / shadowTexels, light.bias, light.region.radiusTexels], 100);
                setShadowPlaneUniforms(uniforms, light.textureMatrix, light.bias);
            }

            let maps: EffectMaps | null = null;
            let area = part;
            if (EffectPasses.wanted(settings)) {
                area = expandTile(part, effectMargin(settings, perAngstrom), view.width, view.height);
                narrowToTile(whole, area, view.width, view.height);
                this.device.queue.writeBuffer(this.gbufferFrameBuffer, 0, whole);
                const gbuffer = encoder.beginRenderPass({
                    ...this.effects.gbufferPass(area.width, area.height, gbufferScale(settings, area.width, area.height)),
                    timestampWrites: startTiming(),
                });
                gbuffer.setBindGroup(0, this.gbufferFrameBindGroup);
                for (const item of items) this.drawOne(gbuffer, item, viewCamera, "gbuffer");
                for (const item of gpuDraws) this.drawGpu(gbuffer, item, camera.zoom, "gbuffer");
                gbuffer.end();
                maps = this.effects.encode(encoder, settings, whole.subarray(0, 16), [area.x, area.y]);
            }
            uniforms.set([maps?.flags[0] ?? 0, maps?.flags[1] ?? 0, shadowMap ? 1 : 0, maps?.edgeScale ?? 1], 76);
            // The effects maps cover `area` of the view; a pixel of the target is the view's pixel
            // (it - rect + part), and so the map's (that - area).
            uniforms.set([part.x - area.x - rect.x, part.y - area.y - rect.y, 1 / area.width, 1 / area.height], 80);
            uniforms.set([target.transparentBackground ? 1 : 0, shadingDebug.stripes ? 1 : 0, 0, 0], 104);
            this.device.queue.writeBuffer(this.frameBuffer, 0, uniforms);
            const frameGroup = maps || shadowMap ? this.effectsBindGroup(maps, shadowMap) : this.frameBindGroup;
            const loadOp: GPULoadOp = first ? "clear" : "load";
            const inView = (pass: GPURenderPassEncoder) => pass.setViewport(rect.x, rect.y, rect.width, rect.height, 0, 1);

            if (peel) {
                const opaque = encoder.beginRenderPass({
                    label: "opaque (view)",
                    timestampWrites: startTiming(),
                    colorAttachments: [{ view: target.colour.createView(), clearValue: clearColour, loadOp, storeOp: "store" }],
                    depthStencilAttachment: { view: peel.opaqueDepthView, depthClearValue: 1.0, depthLoadOp: loadOp, depthStoreOp: "store" },
                });
                inView(opaque);
                opaque.setBindGroup(0, frameGroup);
                for (const item of items) if (!item.transparent) this.drawOne(opaque, item, viewCamera);
                for (const item of gpuDraws) if (!item.transparent) this.drawGpu(opaque, item, camera.zoom);
                shapes = this.texturedShapes.draw(opaque, shapesSource);
                if (labelsInScene.length) labels += this.textLayer.draw(opaque, labelsInScene, camera.zoom, view.height, allText);
                opaque.end();
                if (first) this.depthPeel.clearZeroLayer(encoder, peel);
                for (let k = 0; k < peelLayers; k++) {
                    const layer = encoder.beginRenderPass(this.depthPeel.layerPass(peel, k, first));
                    inView(layer);
                    layer.setBindGroup(0, this.frameBindGroupWith(maps, this.frameBuffer, shadowMap,
                        { opaque: peel.opaqueDepthView, previous: peel.previousViews[k] }));
                    for (const item of items) if (item.transparent) this.drawOne(layer, item, viewCamera, "peel");
                    for (const item of gpuDraws) if (item.transparent) this.drawGpu(layer, item, camera.zoom, "peel");
                    layer.end();
                }
                const composite = encoder.beginRenderPass({
                    label: "peel composite (view)",
                    colorAttachments: [{ view: target.colour.createView(), loadOp: "load", storeOp: "store" }],
                });
                inView(composite);
                this.depthPeel.composite(composite, peel);
                composite.end();
                if (this.anyOverlay(items)) {
                    const over = encoder.beginRenderPass({
                        label: "hover overlay (view)",
                        colorAttachments: [{ view: target.colour.createView(), loadOp: "load", storeOp: "store" }],
                        depthStencilAttachment: { view: peel.opaqueDepthView, depthLoadOp: "load", depthStoreOp: "store" },
                    });
                    inView(over);
                    over.setBindGroup(0, frameGroup);
                    this.drawHoverOverlay(over, items);
                    over.end();
                }
            } else {
                const scene = encoder.beginRenderPass({
                    label: "scene (view)",
                    timestampWrites: startTiming(),
                    colorAttachments: [{ view: target.colour.createView(), clearValue: clearColour, loadOp, storeOp: "store" }],
                    depthStencilAttachment: { view: depthView, depthClearValue: 1.0, depthLoadOp: loadOp, depthStoreOp: "store" },
                });
                inView(scene);
                scene.setBindGroup(0, frameGroup);
                for (const transparent of [false, true]) {
                    for (const item of items) if (item.transparent === transparent) this.drawOne(scene, item, viewCamera);
                    for (const item of gpuDraws) if (item.transparent === transparent) this.drawGpu(scene, item, camera.zoom);
                }
                this.drawClipCaps(scene, items, viewCamera);
                shapes = this.texturedShapes.draw(scene, shapesSource);
                this.drawHoverOverlay(scene, items);
                if (labelsInScene.length) labels += this.textLayer.draw(scene, labelsInScene, camera.zoom, view.height, allText);
                scene.end();
            }
            // The hovered residue's outline (hoverOutline.ts) in this view: against the view's depth, and kept to it
            const outlineGroups = this.outlineGroups(items, background, camera, displayBuffers);
            if (outlineGroups.length > 0) {
                this.hoverOutline.encodeMask(encoder, frameGroup, depthView, target.colour.width, target.colour.height, outlineGroups, camera.zoom,
                    { projection: uniforms.subarray(0, 16), view: uniforms.subarray(16, 32) }, rect);
                const outlined = encoder.beginRenderPass({
                    label: "hover outline (view)",
                    colorAttachments: [{ view: target.colour.createView(), loadOp: "load", storeOp: "store" }],
                    depthStencilAttachment: { view: depthView, depthLoadOp: "load", depthStoreOp: "store" },
                });
                this.hoverOutline.composite(outlined, rect);
                outlined.end();
            }
            // The pencil look over this view, with the view's own g-buffer for its shading: so before
            // the depth blur and over the labels drawn with the scene, unlike in the ordinary view
            if (settings.pencil) {
                const pencilled = encoder.beginRenderPass({
                    label: "pencil (view)",
                    colorAttachments: [{ view: target.colour.createView(), loadOp: "load", storeOp: "store" }],
                    depthStencilAttachment: { view: depthView, depthLoadOp: "load", depthStoreOp: "store" },
                });
                inView(pencilled);
                pencilled.setBindGroup(0, frameGroup);
                this.pencil.draw(pencilled, {
                    ...settings.pencil,
                    gbuffer: EffectPasses.wanted(settings) ? this.effects.gbuffer : null,
                    camera: uniforms.subarray(0, 32),
                    viewport: rect,
                    pixelsPerAngstrom: perAngstrom,
                    origin: [target.tile?.x ?? 0, target.tile?.y ?? 0],
                    imageScale: target.width / (camera.canvas?.width || target.width),
                    paper: background,
                    transparentBackground: !!target.transparentBackground,
                });
                pencilled.end();
            }
            this.submit([encoder.finish()]);
            drawn.push({ uniforms, rect, view, part, camera: viewCamera });
            first = false;
        }

        let encoder = this.device.createCommandEncoder({ label: "preview views: blur and overlays" });
        if (first) {
            // No view in this tile: the background.
            encoder.beginRenderPass({
                label: "background",
                colorAttachments: [{ view: target.colour.createView(), clearValue: clearColour, loadOp: "clear", storeOp: "store" }],
                depthStencilAttachment: { view: depthView, depthClearValue: 1.0, depthLoadOp: "clear", depthStoreOp: "store" },
            }).end();
        }
        if (blur && blurSettings) {
            // The views' picture, resolved, is the blur's sharp one; the blur spans them, as WebGL's
            // does over the whole canvas.
            encoder.beginRenderPass({
                label: "resolve for the depth blur",
                colorAttachments: [{ view: target.colour.createView(), resolveTarget: blur.sharpView, loadOp: "load", storeOp: "discard" }],
            }).end();
            const scale = target.width / (camera.canvas?.width || target.width);
            this.depthBlur.encode(encoder, blur, blurSettings, scale, depthView, peel ? peel.depthViews[0] : null,
                this.noPreviousLayer.createView(), target.colour.createView());
        }
        // Then, over the blur and sharp, each view's labels, and in the first view the FPS meter and
        // the overlay text, as WebGL draws them there; each view with its own uniforms, so each its
        // own submit, the last resolving the picture.
        const onTopLabels = allText.filter(batch => batch.onTop && batch.atlas !== camera.measureText2DCanvasTexture);
        const overlayText = allText.filter(batch => batch.atlas === camera.measureText2DCanvasTexture);
        let overlaySegments = 0;
        const passes = drawn.length > 0 ? drawn : [null];
        passes.forEach((v, k) => {
            const last = k === passes.length - 1;
            if (k > 0) encoder = this.device.createCommandEncoder({ label: "preview views: labels" });
            if (v) this.device.queue.writeBuffer(this.frameBuffer, 0, v.uniforms);
            const pass = encoder.beginRenderPass({
                label: k === 0 ? "overlays (first view)" : "labels (view)",
                timestampWrites: last ? endTiming() : undefined,
                colorAttachments: [{
                    view: target.colour.createView(), resolveTarget: last ? target.resolve : undefined, loadOp: "load", storeOp: last ? "discard" : "store",
                }],
                depthStencilAttachment: { view: depthView, depthLoadOp: "load", depthStoreOp: last ? "discard" : "store" },
            });
            if (v) {
                pass.setViewport(v.rect.x, v.rect.y, v.rect.width, v.rect.height, 0, 1);
                pass.setBindGroup(0, this.frameBindGroup);
                if (onTopLabels.length) labels += this.textLayer.draw(pass, onTopLabels, camera.zoom, v.view.height, allText);
                if (k === 0) {
                    const viewMatrix = v.uniforms.slice(16, 32) as unknown as mat4.mat4;
                    overlaySegments = this.overlayLines.draw(pass, overlayLineBatchesOf(v.camera, viewMatrix, v.view.width, v.view.height, v.part)
                        .filter(batch => batch.label === "FPS meter"));
                    labels += this.textLayer.draw(pass, overlayText, camera.zoom, v.view.height, allText);
                }
            }
            pass.end();
            if (last) {
                this.dropGpuDrawUniforms(gpuDraws);
                if (timing) this.frameTimer.resolve(encoder);
            }
            this.submit([encoder.finish()]);
        });
        if (timing) this.frameTimer.collect();
        this.surfaceTextures.prune();
        this.fieldShading.prune();
        return { plan, uploads, cpuMs: performance.now() - started, labels, overlaySegments, shapes, peelLayers };
    }

    /** Release every GPU resource it made (not the shared device). It cannot be used afterwards. */
    destroy(): void {
        this.destroyed = true;
        for (const subs of this.resources.values()) subs.forEach(sub => sub?.buffers.forEach(b => b.destroy()));
        for (const buffer of this.retiredBuffers.splice(0)) buffer.destroy();
        this.resources.clear();
        this.colourTarget?.destroy();
        this.depthTarget?.destroy();
        [...this.otherCanvases.keys()].forEach(canvas => this.releaseCanvas(canvas));
        this.frameBuffer.destroy();
        this.gbufferFrameBuffer.destroy();
        this.shadowFrameBuffer.destroy();
        this.shadowMapTexture?.destroy();
        this.noShadowMap.destroy();
        this.noOpaqueDepth.destroy();
        this.noPreviousLayer.destroy();
        this.depthPeel.destroy();
        this.depthBlur.destroy();
        this.anaglyph.destroy();
        this.gpuDrawUniforms.forEach(u => u.buffer.destroy());
        this.gpuDrawUniforms.clear();
        this.frameTimer?.destroy();
        this.textLayer.destroy();
        this.overlayLines.destroy();
        this.pencil.destroy();
        this.texturedShapes.destroy();
        this.surfaceTextures.destroy();
        this.fieldShading.destroy();
        this.hoverOverlay.destroy();
        this.selectionOverlay.destroy();
        this.hoverOutline.destroy();
        this.effects.destroy();
        if (canvasOwners.get(this.context) === this) {
            this.context.unconfigure();
            canvasOwners.delete(this.context);
        }
        // The device is shared (../gpu), so it stays.
        this.device.removeEventListener("uncapturederror", this.errorListener);
    }

    /**
     * The frame's bind group: its uniforms, and these effects maps or white stand-ins; for a peel
     * layer, the opaque depth and the layer before's.
     */
    private frameBindGroupWith(maps: EffectMaps | null, buffer = this.frameBuffer, shadowMap: GPUTextureView | null = null,
                               peel: { opaque: GPUTextureView; previous: GPUTextureView } | null = null): GPUBindGroup {
        return this.device.createBindGroup({
            label: peel ? "preview frame (peel layer)" : maps || shadowMap ? "preview frame (effects)" : "preview frame",
            layout: this.frameLayout,
            entries: [
                { binding: 0, resource: { buffer } },
                { binding: 1, resource: maps?.ao ?? this.effects.whiteView },
                { binding: 2, resource: maps?.edge ?? this.effects.whiteView },
                { binding: 3, resource: this.effects.sampler },
                { binding: 4, resource: shadowMap ?? this.noShadowMap.createView() },
                { binding: 5, resource: this.shadowSampler },
                { binding: 6, resource: peel?.opaque ?? this.noOpaqueDepth.createView() },
                { binding: 7, resource: peel?.previous ?? this.noPreviousLayer.createView() },
            ],
        });
    }

    private effectsBindGroup(maps: EffectMaps | null, shadowMap: GPUTextureView | null): GPUBindGroup {
        const held = this.effectsFrameBindGroup;
        if (held && held.maps?.ao === maps?.ao && held.maps?.edge === maps?.edge && held.shadowMap === shadowMap) return held.bindGroup;
        const bindGroup = this.frameBindGroupWith(maps, this.frameBuffer, shadowMap);
        this.effectsFrameBindGroup = { maps, shadowMap, bindGroup };
        return bindGroup;
    }

    /** The shadow map, at `texels` square. */
    private ensureShadowMap(texels: number): GPUTextureView {
        if (!this.shadowMapTexture || this.shadowMapTexture.width !== texels) {
            this.shadowMapTexture?.destroy();
            this.shadowMapTexture = this.device.createTexture({
                label: "shadow map", size: [texels, texels], format: SHADOW_MAP_FORMAT,
                usage: TextureUsage.RENDER_ATTACHMENT | TextureUsage.TEXTURE_BINDING,
            });
            this.shadowMapView = this.shadowMapTexture.createView();
        }
        return this.shadowMapView;
    }

    /**
     * The canvas's multisampled targets, remade when the canvas changes size. `readableDepth`:
     * whether the depth must be readable as a texture (depth blur).
     */
    private ensureTargets(width: number, height: number, readableDepth: boolean): void {
        if (this.colourTarget && this.colourTarget.width === width && this.colourTarget.height === height
            && this.depthTargetReadable === readableDepth) return;
        this.colourTarget?.destroy();
        this.depthTarget?.destroy();
        const targets = this.multisampledTargets(width, height, "preview", readableDepth);
        this.colourTarget = targets.colour;
        this.depthTarget = targets.depth;
        this.depthTargetReadable = readableDepth;
    }

    /**
     * The frame's multisampled colour and depth. The depth is readable as a texture only when asked
     * (depth blur reads it): otherwise it is only ever an attachment, which some GPUs keep cheaper.
     */
    private multisampledTargets(width: number, height: number, label: string, readableDepth = false): { colour: GPUTexture; depth: GPUTexture } {
        return {
            colour: this.device.createTexture({
                label: `${label} colour (multisampled)`, size: [width, height], format: this.format,
                sampleCount: SAMPLE_COUNT, usage: TextureUsage.RENDER_ATTACHMENT,
            }),
            depth: this.device.createTexture({
                label: `${label} depth`, size: [width, height], format: DEPTH_FORMAT,
                sampleCount: SAMPLE_COUNT, usage: TextureUsage.RENDER_ATTACHMENT | (readableDepth ? TextureUsage.TEXTURE_BINDING : 0),
            }),
        };
    }

    /**
     * The sub-buffer's Draw blocks for this frame: the original's, then one per symmetry copy, with
     * room made for more copies than last time.
     */
    /** Buffers replaced while a frame was being encoded, destroyed once it is submitted (submit) */
    private retiredBuffers: GPUBuffer[] = [];

    /** Submit `commands`, then destroy what was replaced while they were encoded */
    private submit(commands: GPUCommandBuffer[]): void {
        try {
            this.device.queue.submit(commands);
        } finally {
            for (const buffer of this.retiredBuffers.splice(0)) buffer.destroy();
        }
    }

    private writeDrawBlocks(sub: SubBufferResources, item: PreviewDraw, camera: PreviewCameraSource,
                            halfWidth = 0, segmentColours = 0): void {
        const background = camera.background_colour;
        const copies = 1 + item.copies.length;
        const chunks: (ChunkResources | null)[] = sub.chunks.length > 0 ? sub.chunks : [null];
        const count = copies * chunks.length;
        if (sub.bindGroups.length < count) {
            const old = sub.drawUniforms;
            sub.drawUniforms = this.device.createBuffer({
                label: "draw uniforms", size: count * DRAW_STRIDE, usage: BufferUsage.UNIFORM | BufferUsage.COPY_DST,
            });
            sub.buffers[sub.buffers.indexOf(old)] = sub.drawUniforms;
            // Not destroyed until this frame is submitted: a pass already encoded this frame (the shadow map, or an
            // outline's or overlay's draw groups, taken before the copies made room) may still bind it
            this.retiredBuffers.push(old);
            sub.bindGroups = Array.from({ length: count }, (_, n) => this.device.createBindGroup({
                layout: this.drawLayout,
                entries: [{ binding: 0, resource: { buffer: sub.drawUniforms, offset: n * DRAW_STRIDE, size: DRAW_FLOATS * 4 } }],
            }));
        }
        const custom = item.buffer.customColour ?? [1, 1, 1, 1];
        const alpha = item.buffer.alphaMultiplier ?? 1;
        const grey = item.greyCopies ? symmetryCopyGrey(background) : null;
        const data = new Float32Array(count * DRAW_STRIDE / 4);
        // The original: where it is, or - being dragged - where the drag has it, pulsing.
        const b = item.buffer;
        const model = item.moving ? interactiveModel(b.transformMatrixInteractive, b.transformOriginInteractive, camera.origin) : IDENTITY;
        const glow = item.glow ? interactiveGlow(Date.now()) : null;
        // The hover lights instanced meshes in their draw (hoverHighlight.ts); the copies too, as
        // WebGL's uniforms stay set across them.
        const highlight = item.instanced && item.primitive === "triangles" ? this.hover.forBuffer(item.buffer, item.index) : NO_HIGHLIGHT;
        // Lit on the copy the hover is on alone (symmetryHover.ts): -1 the original, n copy n, null none
        const litCopy = hoveredCopyOf(item.copies, this.hoverSymmetry);
        chunks.forEach((chunk, c) => {
            const firstVertex = chunk ? chunk.firstVertex : 0;
            const at = (k: number) => (c * copies + k) * DRAW_STRIDE / 4;
            const edgeDense = !!b.viewDependentTransparency;
            drawBlock(custom, alpha, halfWidth, null, model, data, at(0), segmentColours, glow, !item.transparent,
                litCopy === -1 ? highlight : NO_HIGHLIGHT, firstVertex, edgeDense);
            item.copies.forEach((model, n) => drawBlock(custom, alpha, halfWidth, grey, model, data, at(n + 1), segmentColours, null,
                !item.transparent, litCopy === n ? highlight : NO_HIGHLIGHT, firstVertex, edgeDense));
        });
        this.device.queue.writeBuffer(sub.drawUniforms, 0, data);
    }

    /** The depth pre-pass (Prepass) of `items` into `pass`, before they are drawn "after-depth". */
    private depthPrepass(pass: GPURenderPassEncoder, items: readonly PreviewDraw[], camera: PreviewCameraSource, mode: "main" | "gbuffer"): void {
        for (const item of items) if (!item.transparent) this.drawOne(pass, item, camera, mode, "depth");
    }

    /**
     * `mode` "gbuffer": into the g-buffer, for the effects passes: everything WebGL's g-buffer pass
     * draws - meshes (untextured), spheres and lit lines, not unlit lines - with fs_gbuffer.
     * "shadow": into the shadow map, what WebGL's shadow pass draws - the same, less anything
     * transparent or faded (shouldCastShadow).
     */
    private drawOne(pass: GPURenderPassEncoder, item: PreviewDraw, camera: PreviewCameraSource, mode: PassKind = "main", prepass: Prepass = "none"): void {
        const sub = this.resources.get(item.buffer)?.[item.index];
        if (!sub) return;
        // Only what is shaded per pixel from a field takes the depth pre-pass: the rest, not even its uniforms.
        if (prepass === "depth" && (item.transparent || item.primitive !== "triangles" || sub.segments || !this.fieldOf(item))) return;
        if ((mode === "gbuffer" || mode === "shadow") && item.primitive === "lines") return;
        if (mode === "shadow" && item.transparent) return;

        if (sub.segments) {
            // drawCore's pixelZoom (0.04 x zoom, times the buffer's primitive size if it has one)
            // and buildBuffers' line size (the map line width) together give the half width.
            const primitiveSize = item.buffer.primitiveSizes?.[item.index]?.[0] ?? 1;
            const halfWidth = primitiveSize * thickLineHalfWidth(camera.mapLineWidth ?? 1, camera.zoom);
            const colours = item.colourSource === "uniform" ? 2 : item.indexCount > 0 ? 0 : 1;
            this.writeDrawBlocks(sub, item, camera, halfWidth, colours);
            pass.setPipeline(this.segmentPipeline(item.primitive === "lit-lines", item.transparent, mode));
            pass.setBindGroup(1, sub.bindGroups[0]);
            pass.setBindGroup(2, sub.segments.bindGroup);
            pass.draw(6 * sub.segments.count);
            return;
        }

        // A hover highlight's spheres all take the hover size (drawCore), through the half-width slot.
        const hoverRadius = item.primitive === "spheres" && item.buffer.isHoverBuffer ? hoverSphereRadius(camera) ?? 0 : 0;
        this.writeDrawBlocks(sub, item, camera, hoverRadius);
        const copies = 1 + item.copies.length;

        if (item.primitive === "spheres") {
            pass.setPipeline(this.pipeline("spheres", item.transparent, false, mode));
            for (let copy = 0; copy < copies; copy++) {
                pass.setBindGroup(1, sub.bindGroups[copy]);
                for (const chunk of sub.spheres) {
                    pass.setVertexBuffer(0, chunk.origin);
                    pass.setVertexBuffer(1, chunk.size);
                    pass.setVertexBuffer(2, chunk.colour);
                    pass.draw(6, chunk.count);
                }
            }
            return;
        }

        // Textured only if its material has a texture that is registered; otherwise drawn as if it
        // had no material, as drawCore does.
        const material = item.material && (mode === "main" || mode === "peel") ? this.surfaceTextures.bindGroupFor(item.material) : null;
        // Shaded per pixel from its field, in every pass that shades (the shadow map only wants depth).
        const fieldOf = !material && mode !== "shadow" ? this.fieldOf(item) : null;
        const field = fieldOf ? this.fieldShading.bindGroupFor(fieldOf, item.colourSource === "vertex" && this.perPixel.colours) : null;
        // The depth pre-pass draws only what is shaded per pixel from a field, and only opaque; what
        // it drew is then shaded where its depth equals the nearest.
        const prepassed = !!field && !item.transparent;
        if (prepass === "depth" && !prepassed) return;
        const stage = prepassed ? prepass : "none";
        const kind = pipelineKind(item.instanced, item.colourSource);
        pass.setPipeline(this.pipeline(kind, item.transparent, !!material, mode, !!field, stage));
        const colourSlot = item.colourSource !== "uniform";
        if (item.colourSource === "instance") pass.setVertexBuffer(2, sub.instanceColour);
        let slot = colourSlot ? 3 : 2;
        if (item.instanced) {
            pass.setVertexBuffer(slot++, sub.instanceOrigin);
            pass.setVertexBuffer(slot++, sub.instanceSize);
            pass.setVertexBuffer(slot++, sub.instanceOrientation);
        }
        // The texture coordinates come after everything else (see pipeline()).
        const uvSlot = slot;
        if (material) pass.setBindGroup(2, material);
        if (field) pass.setBindGroup(2, field);
        for (let copy = 0; copy < copies; copy++) {
            for (let c = 0; c < sub.chunks.length; c++) {
                const chunk = sub.chunks[c];
                pass.setBindGroup(1, sub.bindGroups[c * copies + copy]);
                pass.setVertexBuffer(0, chunk.position);
                pass.setVertexBuffer(1, chunk.normal);
                if (chunk.colour) pass.setVertexBuffer(2, chunk.colour);
                if (material) pass.setVertexBuffer(uvSlot, chunk.uv);
                pass.setIndexBuffer(chunk.index, "uint32");
                pass.drawIndexed(chunk.indexCount, item.instanceCount, 0, chunk.baseVertex);
            }
        }
    }

    /**
     * The draws the hover overlays light, those the frame (or view) draws: each lit smooth mesh's
     * first sub-buffer, a mesh not instanced, as drawCore requires.
     */
    private hoverOverlayItems(items: readonly PreviewDraw[]): { overlay: HoverOverlay; item: PreviewDraw; block: number }[] {
        return this.hover.overlays.flatMap(overlay => {
            if (!this.hoverShows.mesh(overlay.buffer)) return [];
            const item = items.find(d => d.buffer === overlay.buffer && d.index === 0 && d.primitive === "triangles" && !d.instanced);
            const block = item ? this.hoverBlock(item) : null;
            return item && block !== null ? [{ overlay, item, block }] : [];
        });
    }

    /**
     * Which of each chunk's Draw blocks the hover's part of `item` is drawn with: 0 the original's, n + 1 its copy n's
     * where the hover is on that symmetry copy; null where the hover is on a copy it does not have (symmetryHover.ts)
     */
    private hoverBlock(item: PreviewDraw): number | null {
        const copy = hoveredCopyOf(item.copies, this.hoverSymmetry);
        return copy === null ? null : copy + 1;
    }

    /**
     * The draws the residue selection lights (meshSelection.ts): each ribbon's or surface's first sub-buffer with any of
     * its residues selected, lit by the selection's lists as the hover's overlay is by the hovered point.
     */
    private selectionOverlayItems(items: readonly PreviewDraw[]): { overlay: HoverOverlay; item: PreviewDraw }[] {
        if (!this.selectionShown) return [];
        return items.flatMap(item => {
            if (item.index !== 0 || item.primitive !== "triangles" || item.instanced || !item.buffer.pick_info?.selected_owners) return [];
            if (!this.selectionShows.mesh(item.buffer)) return [];
            const influence = selectionInfluence(item.buffer.pick_info);
            return influence
                ? [{ overlay: { buffer: item.buffer, point: SELECTED_POINT, mask: SELECTED_MASK, whole: false, influence }, item }]
                : [];
        });
    }

    /** Whether there is any overlay to draw over `items`: the selection's or the hover's */
    private anyOverlay(items: readonly PreviewDraw[]): boolean {
        return this.selectionOverlayItems(items).length > 0 || this.hoverOverlayItems(items).length > 0;
    }

    /**
     * The smooth mesh hover overlays (hoverOverlay.ts), over what `pass` has drawn, each with its
     * mesh's own Draw blocks (written by its draw this frame): the original, each chunk. All of a
     * frame's overlays share the hovered point and mask, so one uniform does for them all.
     */
    private drawHoverOverlay(pass: GPURenderPassEncoder, items: readonly PreviewDraw[]): void {
        // The selection's pale fill first, under the hover's orange (as drawCore draws them)
        const selectionColour = selectionFillColour();
        for (const { overlay, item } of this.selectionOverlayItems(items)) {
            const sub = this.resources.get(item.buffer)?.[0];
            if (!sub || sub.chunks.length === 0) continue;
            const copies = 1 + item.copies.length;
            this.selectionOverlay.draw(pass, overlay, sub.chunks, sub.chunks.map((_, c) => sub.bindGroups[c * copies]),
                { transparent: item.transparent, field: !item.material ? this.fieldOf(item) : null, colour: selectionColour, pixelShare: false });
        }
        // Fainter where an outline marks the hovered part too (hoverOutline.ts), as in WebGL
        const fill = hoverOutlineSettings.enabled && hoverOutlineSettings.meshes ? hoverOutlineSettings.meshFill : 1.0;
        const hoverColour = [HOVER_ORANGE[0], HOVER_ORANGE[1], HOVER_ORANGE[2], fill];
        for (const { overlay, item, block } of this.hoverOverlayItems(items)) {
            const sub = this.resources.get(item.buffer)?.[0];
            if (!sub || sub.chunks.length === 0) continue;
            const copies = 1 + item.copies.length;
            // Lit as the mesh under it is: per pixel from its field, if it is drawn that way. On the copy the hover is on.
            this.hoverOverlay.draw(pass, overlay, sub.chunks, sub.chunks.map((_, c) => sub.bindGroups[c * copies + block]),
                { transparent: item.transparent, field: !item.material ? this.fieldOf(item) : null, colour: hoverColour });
        }
    }

    /** The lit part of each overlay's mesh, for the outline's mask: drawn as `layer` draws its overlay */
    private outlineMeshes(layer: HoverOverlayLayer, lit: readonly { overlay: HoverOverlay; item: PreviewDraw; block?: number }[],
                          colour: readonly number[]): OutlineMesh[] {
        return lit.flatMap(({ overlay, item, block = 0 }) => {
            const sub = this.resources.get(item.buffer)?.[0];
            if (!sub || sub.chunks.length === 0) return [];
            const group = layer.groupFor(overlay, colour);
            if (!group) return [];
            const copies = 1 + item.copies.length;
            return [{ chunks: sub.chunks, drawGroups: sub.chunks.map((_, c) => sub.bindGroups[c * copies + block]), group }];
        });
    }

    /**
     * The outlines (hoverOutline.ts) of `items`: round the residue selection's runs of instances, in its colour, and
     * round those the hover lights a residue at a time (Moorhen's own bonds), over it. Only outlines with runs; none
     * in a picture (`suppressed`), which has no hover, nor the selection, whose balls are hover buffers too.
     */
    private outlineGroups(items: readonly PreviewDraw[], background: ArrayLike<number>, camera: PreviewCameraSource,
                          displayBuffers: readonly DisplayBuffer[]): OutlineGroup[] {
        if (!hoverOutlineSettings.enabled || camera.hoverSuppressed) return [];
        const selected: OutlineRun[] = [];
        const hovered: OutlineRun[] = [];
        // Round each, for the area its passes need: null where not known (the whole view)
        type Box = WorldBox | undefined | null;
        const add = (box: Box, more: Box): Box => (box === null || more === null ? null : unionBox(box, more));
        let selectedBox: Box = undefined;
        let hoveredBox: Box = undefined;
        const residueLevel = Math.round(camera.pickLevel ?? 0) === 0;
        const hoveridx = camera.state?.hoveridx ?? -1;
        const hoverPoint = camera.state?.hover_point ?? -1;
        const asked = camera.store?.getState().hoveringStates?.hoveredSection ?? null;
        const boxed = new Set<DisplayBuffer>();
        for (const item of items) {
            if (!item.instanced || item.primitive !== "triangles" || !item.buffer.pick_info?.instance_level_ranges) continue;
            const sub = this.resources.get(item.buffer)?.[item.index];
            if (!sub?.instanceOrigin || !sub.instanceSize || !sub.instanceOrientation) continue;
            // A ball's cap goes into the mask with it, drawn with each chunk's Draw block for the original (drawClipCaps)
            // Each chunk's Draw block for a copy (0 the original): where it is drawn, and (a ball's cap goes into the mask with
            // it) what the clip caps are drawn with (drawClipCaps). The selection on the original; the hover on the copy it is on.
            const copies = 1 + item.copies.length;
            const blocks = (k: number) => sub.chunks.map((_, c) => sub.bindGroups[c * copies + k]);
            const shape = capShapeOf(item.buffer as never, item.index);
            const drawnFrom = (k: number) => ({
                chunks: sub.chunks, origin: sub.instanceOrigin!, size: sub.instanceSize!, orientation: sub.instanceOrientation!, drawGroups: blocks(k),
                cap: sub.instanceColour && shape ? { colour: sub.instanceColour, drawGroups: blocks(k), shape } : undefined,
            });
            if (this.selectionShows.runs(item.buffer)) {
                for (const [from, to] of selectedInstanceRuns(item.buffer, item.index)) selected.push({ ...drawnFrom(0), from, to });
            }
            const { runFrom, runTo } = this.hover.forBuffer(item.buffer, item.index);
            const block = this.hoverBlock(item);
            if (runFrom >= 0 && runTo > runFrom && block !== null && this.hoverShows.runs(item.buffer)) hovered.push({ ...drawnFrom(block), from: runFrom, to: runTo });
            // Each buffer's bounds once, for all its sub-buffers
            if (boxed.has(item.buffer)) continue;
            boxed.add(item.buffer);
            const sections = item.buffer.pick_info.selected_sections;
            if (sections?.length) selectedBox = add(selectedBox, sectionsBox(item.buffer, sections));
            if (runFrom >= 0) {
                const section = hoveridx > -1 && displayBuffers[hoveridx] === item.buffer && hoverPoint > -1
                    ? item.buffer.pick_info.pick_point_sections?.[hoverPoint] ?? -1
                    : asked && item.buffer.id === asked.bufferId ? asked.section : -1;
                hoveredBox = add(hoveredBox, residueLevel && section > -1 ? sectionsBox(item.buffer, [section]) : null);
            }
        }
        // Ribbons and surfaces: the selection's part and the hover's, as their overlays light them
        const selectedLit = this.selectionOverlayItems(items);
        const selectedMeshes = this.outlineMeshes(this.selectionOverlay, selectedLit, selectionFillColour());
        for (const { item } of selectedLit) selectedBox = add(selectedBox, selectionBox(item.buffer.pick_info));
        let hoveredMeshes: OutlineMesh[] = [];
        if (hoverOutlineSettings.meshes) {
            const lit = this.hoverOverlayItems(items);
            const fill = hoverOutlineSettings.meshFill;
            hoveredMeshes = this.outlineMeshes(this.hoverOverlay, lit, [HOVER_ORANGE[0], HOVER_ORANGE[1], HOVER_ORANGE[2], fill]);
            if (hoveredMeshes.length) {
                const first = this.hover.overlays[0];
                const point = first && displayBuffers[hoveridx] === first.buffer && hoverPoint > -1 ? hoverPoint
                    : first && asked && first.buffer.id === asked.bufferId ? asked.section : -1;
                hoveredBox = add(hoveredBox, first && !first.whole && point > -1
                    ? meshPartBox(first.buffer.pick_info, point, camera.pickLevel ?? 0, this.hover.overlays.length > 1) : null);
            }
        }
        // The box is the original's: for a hover on a symmetry copy, the whole view
        if (this.hoverSymmetry) hoveredBox = null;
        return [
            { kind: "selection" as const, runs: selected, meshes: selectedMeshes, colour: selectionOutlineColour(background), box: selectedBox ?? null },
            { kind: "hover" as const, runs: hovered, meshes: hoveredMeshes, colour: outlineColour(background), box: hoveredBox ?? null },
        ].filter(group => group.runs.length > 0 || group.meshes.length > 0);
    }

    /** Balls' caps, sticks' and ORTEP balls' (the pipeline constants capCylinder, capOctant) */
    private clipCapPipelines: Record<CapShape, GPURenderPipeline> | null = null;

    /**
     * Clip caps for the balls and sticks of Moorhen's own bonds, as WebGL's clipCaps.ts: their instances drawn again by vs_clip_cap and
     * fs_clip_cap (previewShaders.ts), after the scene's meshes, into the scene's pass. The vertex stage throws away every
     * ball the front clip plane does not cut, so only the cut ones are shaded, and the scene's own pipelines are untouched.
     * Each draw with its chunks' Draw blocks (written by its draw this frame): the original's and each symmetry copy's model
     * matrix, a copy's grey, and the lit run. A copy (or a dragged molecule) whose instances the plane does not reach at all
     * is not drawn. Not in a peeled frame.
     */
    private drawClipCaps(pass: GPURenderPassEncoder, items: readonly PreviewDraw[], camera: PreviewCameraSource): void {
        if (!camera.clipCapPerfectSpheres) return;
        const capped = (item: PreviewDraw, shape: CapShape) => item.instanced
            && item.primitive === "triangles" && !item.transparent && item.colourSource === "instance"
            && capShapeOf(item.buffer as never, item.index) === shape;
        // Sticks first, so that where a stick's cap and its ball's meet at the plane, the ball's colour is the one seen
        const sticks = items.filter(item => capped(item, "cylinder"));
        const balls = items.filter(item => capped(item, "sphere"));
        const orteps = items.filter(item => capped(item, "ortep"));
        if (!sticks.length && !balls.length && !orteps.length) return;
        const pipeline = (shape: CapShape) => this.device.createRenderPipeline({
            label: `clip caps (${shape})`,
            layout: this.device.createPipelineLayout({ bindGroupLayouts: [this.frameLayout, this.drawLayout] }),
            vertex: {
                module: this.module, entryPoint: "vs_clip_cap", constants: { capCylinder: shape === "cylinder" ? 1 : 0 },
                buffers: [
                    { arrayStride: 12, stepMode: "vertex", attributes: [{ shaderLocation: 0, offset: 0, format: "float32x3" }] },
                    { arrayStride: 16, stepMode: "instance", attributes: [{ shaderLocation: 2, offset: 0, format: "float32x4" }] },
                    { arrayStride: 12, stepMode: "instance", attributes: [{ shaderLocation: 3, offset: 0, format: "float32x3" }] },
                    { arrayStride: 12, stepMode: "instance", attributes: [{ shaderLocation: 4, offset: 0, format: "float32x3" }] },
                    { arrayStride: 64, stepMode: "instance",
                      attributes: [0, 1, 2, 3].map(i => ({ shaderLocation: 5 + i, offset: 16 * i, format: "float32x4" as GPUVertexFormat })) },
                ],
            },
            fragment: { module: this.module, entryPoint: "fs_clip_cap", targets: [this.colourTargetState(false)],
                        constants: { capCylinder: shape === "cylinder" ? 1 : 0, capOctant: shape === "ortep" ? 1 : 0 } },
            primitive: { topology: "triangle-list", cullMode: "none" },
            // Always: inside its region a cap is nearest (vs_clip_cap). Depth is still written, for what is drawn after.
            depthStencil: { format: DEPTH_FORMAT, depthWriteEnabled: true, depthCompare: "always" },
            multisample: { count: SAMPLE_COUNT },
        });
        this.clipCapPipelines ??= { sphere: pipeline("sphere"), cylinder: pipeline("cylinder"), ortep: pipeline("ortep") };
        // The view (its aspect does not matter to it), to find which copies the plane may cut
        const { view } = viewProjection(previewCameraFrame(camera, 1, 1), "zeroToOne");
        const placed = new Float32Array(16) as unknown as mat4.mat4;
        for (const [kind, drawn] of [["cylinder", sticks], ["sphere", balls], ["ortep", orteps]] as const) {
            if (!drawn.length) continue;
            pass.setPipeline(this.clipCapPipelines[kind]);
            for (const item of drawn) {
                const sub = this.resources.get(item.buffer)?.[item.index];
                if (!sub?.instanceColour || !sub.instanceOrigin || !sub.instanceSize || !sub.instanceOrientation) continue;
                const copies = 1 + item.copies.length;
                // The original (where a drag has it) and each symmetry copy, but only those the plane may cut
                const ball = instanceBall(item.buffer, item.index);
                const b = item.buffer;
                const models = [item.moving ? interactiveModel(b.transformMatrixInteractive, b.transformOriginInteractive, camera.origin) : IDENTITY, ...item.copies];
                const cut = models.map((model, copy) => ({ copy, cut: planeMayCut(mat4.multiply(placed, view, model as mat4.mat4), ball, camera.gl_clipPlane0) }))
                    .filter(({ cut }) => cut).map(({ copy }) => copy);
                if (!cut.length) continue;
                pass.setVertexBuffer(1, sub.instanceColour);
                pass.setVertexBuffer(2, sub.instanceOrigin);
                pass.setVertexBuffer(3, sub.instanceSize);
                pass.setVertexBuffer(4, sub.instanceOrientation);
                sub.chunks.forEach((chunk, c) => {
                    pass.setVertexBuffer(0, chunk.position);
                    pass.setIndexBuffer(chunk.index, "uint32");
                    for (const copy of cut) {
                        const drawGroup = sub.bindGroups[c * copies + copy];
                        if (!drawGroup) continue;
                        pass.setBindGroup(1, drawGroup);
                        pass.drawIndexed(chunk.indexCount, item.instanceCount, 0, chunk.baseVertex);
                    }
                });
            }
        }
    }

    /** The field `item` is shaded per pixel from in this frame (perPixel), or null: drawn per vertex. */
    private fieldOf(item: PreviewDraw): SurfaceField | null {
        return this.perPixel.normals && this.fieldShading.usable(item.fieldShading) ? item.fieldShading : null;
    }

    private drawGpu(pass: GPURenderPassEncoder, item: PreviewGpuDraw, zoom: number, mode: PassKind = "main"): void {
        if ((mode === "gbuffer" || mode === "shadow") && item.style === "lines") return;
        if (mode === "shadow" && item.transparent) return;
        let uniforms = this.gpuDrawUniforms.get(item.key);
        if (!uniforms) {
            const buffer = this.device.createBuffer({ label: `draw uniforms ${item.key}`, size: DRAW_FLOATS * 4, usage: BufferUsage.UNIFORM | BufferUsage.COPY_DST });
            const bindGroup = this.device.createBindGroup({ layout: this.drawLayout, entries: [{ binding: 0, resource: { buffer } }] });
            uniforms = { buffer, bindGroup };
            this.gpuDrawUniforms.set(item.key, uniforms);
        }
        const halfWidth = item.style === "triangles" ? 0 : thickLineHalfWidth(item.lineWidth, zoom);
        const block = new Float32Array(DRAW_FLOATS);
        drawBlock(item.colour, 1, halfWidth, null, IDENTITY, block, 0, 0, null, !item.transparent,
                  NO_HIGHLIGHT, 0, !!item.viewDependentTransparency);
        this.device.queue.writeBuffer(uniforms.buffer, 0, block);
        pass.setBindGroup(1, uniforms.bindGroup);
        if (item.style === "triangles") {
            pass.setPipeline(this.pipeline("mesh-uniform", item.transparent, false, mode));
            pass.setVertexBuffer(0, item.position);
            pass.setVertexBuffer(1, item.normal);
            pass.setIndexBuffer(item.index, "uint32");
            pass.drawIndexedIndirect(item.drawArgs, item.drawArgsOffset);
            return;
        }
        // The contour's buffers are remade when they grow, so the bindings follow them.
        const sources = [item.position, item.normal, item.lines];
        if (!uniforms.lines || uniforms.lines.sources.some((b, i) => b !== sources[i])) {
            uniforms.lines = {
                sources,
                bindGroup: this.device.createBindGroup({
                    label: `thick lines ${item.key}`,
                    layout: this.lineLayout,
                    entries: sources.map((buffer, binding) => ({ binding, resource: { buffer } })),
                }),
            };
        }
        pass.setPipeline(this.linePipeline(item.style === "lit-lines", item.transparent, mode));
        pass.setBindGroup(2, uniforms.lines.bindGroup);
        pass.drawIndirect(item.drawArgs, item.drawArgsOffset);
    }

    /**
     * Make the GPU copies match the scene: upload what is new or changed, free what has gone.
     * Returns the number of sub-buffers uploaded.
     */
    private syncResources(displayBuffers: readonly DisplayBuffer[], draws: PreviewDraw[]): number {
        const present = new Set(displayBuffers);
        for (const [buffer, subs] of this.resources) {
            if (!present.has(buffer)) {
                subs.forEach(sub => sub?.buffers.forEach(b => b.destroy()));
                this.resources.delete(buffer);
            }
        }
        this.hoverOverlay.forget(present);
        this.selectionOverlay.forget(present);

        let uploads = 0;
        for (const item of draws) {
            let subs = this.resources.get(item.buffer);
            if (!subs) {
                subs = [];
                this.resources.set(item.buffer, subs);
            }
            const existing = subs[item.index];
            const sources = this.sourcesOf(item);
            if (existing && existing.dataVersion === item.buffer.dataVersion
                && existing.sources.every((s, i) => s === sources[i])) continue;
            existing?.buffers.forEach(b => b.destroy());
            // Counted as the display buffer's (gpu/gpuMemory.ts): the memory report names its molecule or map.
            subs[item.index] = withGpuOwner(item.buffer, () => this.upload(item, sources));
            uploads++;
        }
        return uploads;
    }

    private sourcesOf(item: PreviewDraw): unknown[] {
        const b = item.buffer, j = item.index;
        if (item.primitive === "spheres") {
            return [b.triangleInstanceOrigins[j], b.triangleInstanceSizes[j], b.triangleColours[j], item.primitive];
        }
        if (item.primitive === "lines" || item.primitive === "lit-lines") {
            return [b.triangleVertices[j], b.triangleNormals?.[j], b.triangleColours?.[j], b.triangleIndexs?.[j], item.primitive, item.colourSource, item.indexCount];
        }
        return [
            b.triangleVertices[j], b.triangleNormals[j], b.triangleColours?.[j], b.triangleIndexs[j],
            b.triangleInstanceOrigins?.[j], b.triangleInstanceSizes?.[j], b.triangleInstanceOrientations?.[j],
            item.colourSource, item.material ? b.triangleTextureCoords[j] : null,
        ];
    }

    /**
     * The sub-buffer's vertex and index buffers, in as many pieces as the buffer size limit
     * needs: usually one. A colour has the widest vertex (16 bytes), so it sets the vertex limit.
     * Only per-vertex colours are split with the vertices; per-instance ones are not vertex data.
     */
    private meshChunks(item: PreviewDraw, created: GPUBuffer[]): ChunkResources[] {
        const b = item.buffer, j = item.index;
        const positions = asFloat32(b.triangleVertices[j]);
        const normals = asFloat32(b.triangleNormals[j]);
        const colours = item.colourSource === "vertex" ? asFloat32(b.triangleColours[j]) : null;
        const uvs = item.material ? asFloat32(b.triangleTextureCoords[j]) : null;
        const indices = asUint32(b.triangleIndexs[j]);
        const VERTEX = BufferUsage.VERTEX;
        const plan: MeshChunk[] = planMeshChunks(indices, positions.length / 3,
            Math.floor(this.maxBufferBytes / 4), Math.floor(this.maxBufferBytes / 16));
        return plan.map((chunk, n) => {
            const label = plan.length > 1 ? ` ${n + 1}/${plan.length}` : "";
            if (chunk.remap) {
                const { vertices, indices: local } = chunk.remap;
                const gather = (source: Float32Array, size: number): Float32Array => {
                    const out = new Float32Array(vertices.length * size);
                    vertices.forEach((v, i) => out.set(source.subarray(v * size, v * size + size), i * size));
                    return out;
                };
                return {
                    position: this.vertexBuffer(`position${label}`, gather(positions, 3), VERTEX, created),
                    normal: this.vertexBuffer(`normal${label}`, gather(normals, 3), VERTEX, created),
                    colour: colours ? this.vertexBuffer(`colour${label}`, gather(colours, 4), VERTEX, created) : null,
                    uv: uvs ? this.vertexBuffer(`uv${label}`, gather(uvs, 2), VERTEX, created) : null,
                    index: this.vertexBuffer(`index${label}`, local, BufferUsage.INDEX, created),
                    indexCount: chunk.indexCount,
                    baseVertex: 0,
                    firstVertex: null,
                };
            }
            const v0 = chunk.firstVertex, v1 = chunk.firstVertex + chunk.vertexCount;
            return {
                position: this.vertexBuffer(`position${label}`, positions.subarray(3 * v0, 3 * v1), VERTEX, created),
                normal: this.vertexBuffer(`normal${label}`, normals.subarray(3 * v0, 3 * v1), VERTEX, created),
                colour: colours ? this.vertexBuffer(`colour${label}`, colours.subarray(4 * v0, 4 * v1), VERTEX, created) : null,
                uv: uvs ? this.vertexBuffer(`uv${label}`, uvs.subarray(2 * v0, 2 * v1), VERTEX, created) : null,
                index: this.vertexBuffer(`index${label}`, indices.subarray(chunk.firstIndex, chunk.firstIndex + chunk.indexCount),
                    BufferUsage.INDEX, created),
                indexCount: chunk.indexCount,
                baseVertex: -v0,
                firstVertex: v0,
            };
        });
    }

    /**
     * A LINES or NORMALLINES sub-buffer's arrays as storage, for vs_segment: positions, normals
     * (lit only), colours (per vertex only), and segment index pairs - made up, 0 1 2 3 ..., when
     * the buffer pairs its vertices in order. Unused bindings get the positions as a stand-in.
     */
    private segmentBindings(item: PreviewDraw, created: GPUBuffer[]): { bindGroup: GPUBindGroup; count: number } {
        const b = item.buffer, j = item.index;
        const STORAGE = BufferUsage.STORAGE;
        const positions = this.vertexBuffer("segment positions", asFloat32(b.triangleVertices[j]), STORAGE, created);
        const normals = item.primitive === "lit-lines" ? this.vertexBuffer("segment normals", asFloat32(b.triangleNormals[j]), STORAGE, created) : positions;
        const colours = item.colourSource === "vertex" ? this.vertexBuffer("segment colours", asFloat32(b.triangleColours[j]), STORAGE, created) : positions;
        const pairs = item.indexCount > 0
            ? asUint32(b.triangleIndexs[j]).subarray(0, item.indexCount)
            : Uint32Array.from({ length: item.vertexCount }, (_, i) => i);
        const segments = this.vertexBuffer("segments", pairs, STORAGE, created);
        const bindGroup = this.device.createBindGroup({
            label: "segments",
            layout: this.segmentLayout,
            entries: [positions, normals, colours, segments].map((buffer, n) => ({ binding: 3 + n, resource: { buffer } })),
        });
        return { bindGroup, count: pairs.length / 2 };
    }

    /** The spheres' origins, sizes and colours, in as many pieces as the buffer size limit needs. */
    private sphereChunks(item: PreviewDraw, created: GPUBuffer[]): SphereChunk[] {
        const b = item.buffer, j = item.index;
        const n = item.instanceCount;
        const origins = asFloat32(b.triangleInstanceOrigins[j]);
        const sizes = asFloat32(b.triangleInstanceSizes[j]);
        const colours = asFloat32(b.triangleColours[j]);
        // A colour, 16 bytes a sphere, is the widest.
        const perChunk = Math.max(1, Math.floor(this.maxBufferBytes / 16));
        const chunks: SphereChunk[] = [];
        for (let first = 0; first < n; first += perChunk) {
            const count = Math.min(perChunk, n - first);
            const label = n > perChunk ? ` ${first / perChunk + 1}/${Math.ceil(n / perChunk)}` : "";
            chunks.push({
                origin: this.vertexBuffer(`sphere origin${label}`, origins.subarray(3 * first, 3 * (first + count)), BufferUsage.VERTEX, created),
                size: this.vertexBuffer(`sphere size${label}`, sizes.subarray(3 * first, 3 * (first + count)), BufferUsage.VERTEX, created),
                colour: this.vertexBuffer(`sphere colour${label}`, colours.subarray(4 * first, 4 * (first + count)), BufferUsage.VERTEX, created),
                count,
            });
        }
        return chunks;
    }

    private vertexBuffer(label: string, data: Float32Array | Uint32Array, usage: number, created: GPUBuffer[]): GPUBuffer {
        const buffer = this.device.createBuffer({
            label,
            size: Math.max(4, data.byteLength),
            usage: usage | BufferUsage.COPY_DST,
        });
        this.device.queue.writeBuffer(buffer, 0, data.buffer, data.byteOffset, data.byteLength);
        created.push(buffer);
        return buffer;
    }

    private upload(item: PreviewDraw, sources: unknown[]): SubBufferResources {
        const b = item.buffer, j = item.index;
        const created: GPUBuffer[] = [];
        const VERTEX = BufferUsage.VERTEX;

        const isLines = item.primitive === "lines" || item.primitive === "lit-lines";
        const segments = isLines ? this.segmentBindings(item, created) : null;
        const spheres = item.primitive === "spheres" ? this.sphereChunks(item, created) : [];
        const chunks = item.primitive === "spheres" || isLines ? [] : this.meshChunks(item, created);
        const instanceColour = item.colourSource === "instance" && item.primitive !== "spheres"
            ? this.vertexBuffer("instance colour", asFloat32(b.triangleColours[j]), VERTEX, created)
            : null;

        let instanceOrigin: GPUBuffer | null = null;
        let instanceSize: GPUBuffer | null = null;
        let instanceOrientation: GPUBuffer | null = null;
        if (item.instanced && item.primitive !== "spheres") {
            const n = item.instanceCount;
            instanceOrigin = this.vertexBuffer("instance origin", asFloat32(b.triangleInstanceOrigins[j]), VERTEX, created);
            // WebGL leaves a missing size or orientation to the attribute's default value, which
            // collapses the instance to a point. Unit size and identity are what was meant.
            const sizes = b.triangleInstanceSizes?.[j];
            instanceSize = this.vertexBuffer("instance size",
                sizes && sizes.length >= n * 3 ? asFloat32(sizes) : new Float32Array(n * 3).fill(1), VERTEX, created);
            const orientations = b.triangleInstanceOrientations?.[j];
            let orientationData: Float32Array;
            if (orientations && orientations.length >= n * 16) {
                orientationData = asFloat32(orientations);
            } else {
                orientationData = new Float32Array(n * 16);
                for (let i = 0; i < n; i++) orientationData.set([1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1], i * 16);
            }
            instanceOrientation = this.vertexBuffer("instance orientation", orientationData, VERTEX, created);
        }

        // The original's block; writeDrawBlocks makes room for symmetry copies when there are any.
        const drawUniforms = this.device.createBuffer({
            label: "draw uniforms",
            size: DRAW_STRIDE,
            usage: BufferUsage.UNIFORM | BufferUsage.COPY_DST,
        });
        created.push(drawUniforms);
        const bindGroup = this.device.createBindGroup({
            layout: this.drawLayout,
            entries: [{ binding: 0, resource: { buffer: drawUniforms, offset: 0, size: DRAW_FLOATS * 4 } }],
        });

        return {
            dataVersion: b.dataVersion, sources, buffers: created,
            chunks, instanceColour, instanceOrigin, instanceSize, instanceOrientation, spheres, segments,
            drawUniforms, bindGroups: [bindGroup],
        };
    }

    /**
     * What a pipeline draws into: the main pass's 4x targets, blended when transparent; the
     * g-buffer's (single-sampled, normals and depth, depth always written); or the shadow map
     * (depth alone).
     */
    private outputs(transparent: boolean, pass: PassKind): {
        targets: GPUColorTargetState[]; depthStencil: GPUDepthStencilState; multisample: GPUMultisampleState;
    } {
        if (pass === "shadow") {
            return {
                targets: [],
                depthStencil: { format: SHADOW_MAP_FORMAT, depthWriteEnabled: true, depthCompare: "less" },
                multisample: { count: 1 },
            };
        }
        if (pass === "peel") {
            // Straight colour and alpha, blending off, as WebGL's peel layers are drawn.
            return {
                targets: [{ format: PEEL_COLOUR_FORMAT }],
                depthStencil: { format: PEEL_DEPTH_FORMAT, depthWriteEnabled: true, depthCompare: "less" },
                multisample: { count: 1 },
            };
        }
        if (pass === "gbuffer") {
            return {
                targets: [{ format: GBUFFER_NORMAL_FORMAT }],
                depthStencil: { format: GBUFFER_DEPTH_FORMAT, depthWriteEnabled: true, depthCompare: "less" },
                multisample: { count: 1 },
            };
        }
        return {
            targets: [this.colourTargetState(transparent)],
            depthStencil: { format: DEPTH_FORMAT, depthWriteEnabled: !transparent, depthCompare: "less" },
            multisample: { count: SAMPLE_COUNT },
        };
    }

    /**
     * `textured`: with texture coordinates in the last vertex buffer slot and a material at group
     * 2, through the *_textured entry points and fs_textured. `field`: a mesh (not instanced) shaded
     * per pixel from its field at group 2, through the *_field entry points. `pass`: which pass it
     * draws in.
     */
    private pipeline(kind: PipelineKind, transparent: boolean, textured = false, pass: PassKind = "main", field = false, prepass: Prepass = "none"): GPURenderPipeline {
        const key = `${kind}|${transparent}${textured ? "|textured" : ""}${field ? "|field" : ""}|${pass}${prepass === "none" ? "" : `|${prepass}`}`;
        const cached = this.pipelines.get(key);
        if (cached) return cached;

        const vec3 = (location: number, stepMode: GPUVertexStepMode = "vertex"): GPUVertexBufferLayout =>
            ({ arrayStride: 12, stepMode, attributes: [{ shaderLocation: location, offset: 0, format: "float32x3" }] });
        const vec4 = (location: number, stepMode: GPUVertexStepMode): GPUVertexBufferLayout =>
            ({ arrayStride: 16, stepMode, attributes: [{ shaderLocation: location, offset: 0, format: "float32x4" }] });
        const orientation: GPUVertexBufferLayout = {
            arrayStride: 64, stepMode: "instance",
            attributes: [0, 1, 2, 3].map(i => ({ shaderLocation: 5 + i, offset: 16 * i, format: "float32x4" as GPUVertexFormat })),
        };

        const out = withPrepass(this.outputs(transparent, pass), prepass);
        if (kind === "spheres") {
            const pipeline = this.device.createRenderPipeline({
                label: `preview ${key}`,
                layout: this.pipelineLayout,
                vertex: {
                    module: this.module, entryPoint: "vs_sphere",
                    buffers: [vec3(0, "instance"), vec3(1, "instance"), vec4(2, "instance")],
                },
                fragment: {
                    module: this.module, targets: out.targets,
                    entryPoint: pass === "gbuffer" ? "fs_sphere_gbuffer" : pass === "shadow" ? "fs_sphere_shadow"
                        : pass === "peel" ? "fs_sphere_peel" : "fs_sphere",
                },
                primitive: { topology: "triangle-list", cullMode: "none" },
                depthStencil: out.depthStencil,
                multisample: out.multisample,
            });
            this.pipelines.set(key, pipeline);
            return pipeline;
        }

        const buffers: GPUVertexBufferLayout[] = [vec3(0), vec3(1)];
        let entryPoint: string;
        switch (kind) {
            case "mesh-vertex": buffers.push(vec4(2, "vertex")); entryPoint = "vs_mesh_vertex_colour"; break;
            case "mesh-uniform": entryPoint = "vs_mesh_uniform_colour"; break;
            case "instanced-vertex": buffers.push(vec4(2, "vertex")); entryPoint = "vs_instanced_attribute_colour"; break;
            case "instanced-instance": buffers.push(vec4(2, "instance")); entryPoint = "vs_instanced_attribute_colour"; break;
            case "instanced-uniform": entryPoint = "vs_instanced_uniform_colour"; break;
        }
        if (kind.startsWith("instanced")) buffers.push(vec3(3, "instance"), vec3(4, "instance"), orientation);
        if (textured) {
            buffers.push({ arrayStride: 8, stepMode: "vertex", attributes: [{ shaderLocation: 9, offset: 0, format: "float32x2" }] });
            entryPoint += "_textured";
        }
        if (field) entryPoint += "_field";

        const pipeline = this.device.createRenderPipeline({
            label: `preview ${key}`,
            layout: textured ? this.texturedPipelineLayout : field ? this.fieldPipelineLayout : this.pipelineLayout,
            vertex: { module: this.module, entryPoint, buffers },
            // The shadow map needs only depth: no fragment stage at all.
            fragment: pass === "shadow" ? undefined : {
                module: this.module,
                entryPoint: prepass === "depth" ? "fs_depth_only"
                    : field ? (pass === "gbuffer" ? "fs_field_gbuffer" : pass === "peel" ? "fs_field_peel" : "fs_field")
                    : pass === "gbuffer" ? "fs_gbuffer" : textured ? (pass === "peel" ? "fs_textured_peel" : "fs_textured")
                    : pass === "peel" ? "fs_main_peel" : "fs_main",
                targets: out.targets,
            },
            // The WebGL view draws with face culling off, back faces flat-shaded.
            primitive: { topology: "triangle-list", cullMode: "none", frontFace: "ccw" },
            depthStencil: out.depthStencil,
            multisample: out.multisample,
        });
        this.pipelines.set(key, pipeline);
        return pipeline;
    }

    /** Thick lines, unlit or lit; no vertex buffers, as the vertex shader reads storage. */
    private linePipeline(lit: boolean, transparent: boolean, pass: PassKind = "main"): GPURenderPipeline {
        const key = `thick-line|${lit}|${transparent}|${pass}`;
        const cached = this.pipelines.get(key);
        if (cached) return cached;
        const out = this.outputs(transparent, pass);
        const pipeline = this.device.createRenderPipeline({
            label: `preview ${key}`,
            layout: this.linePipelineLayout,
            vertex: { module: this.module, entryPoint: "vs_thick_line", buffers: [] },
            fragment: pass === "shadow" ? undefined
                : { module: this.module, entryPoint: lineFragment(pass, lit), targets: out.targets },
            primitive: { topology: "triangle-list", cullMode: "none" },
            depthStencil: out.depthStencil,
            multisample: out.multisample,
        });
        this.pipelines.set(key, pipeline);
        return pipeline;
    }

    /** LINES (unlit) and NORMALLINES (lit) from DisplayBuffers; storage, no vertex buffers. */
    private segmentPipeline(lit: boolean, transparent: boolean, pass: PassKind = "main"): GPURenderPipeline {
        const key = `segments|${lit}|${transparent}|${pass}`;
        const cached = this.pipelines.get(key);
        if (cached) return cached;
        const out = this.outputs(transparent, pass);
        const pipeline = this.device.createRenderPipeline({
            label: `preview ${key}`,
            layout: this.segmentPipelineLayout,
            vertex: { module: this.module, entryPoint: lit ? "vs_lit_segment" : "vs_segment", buffers: [] },
            fragment: pass === "shadow" ? undefined
                : { module: this.module, entryPoint: lineFragment(pass, lit), targets: out.targets },
            primitive: { topology: "triangle-list", cullMode: "none" },
            depthStencil: out.depthStencil,
            multisample: out.multisample,
        });
        this.pipelines.set(key, pipeline);
        return pipeline;
    }

    private colourTargetState(transparent: boolean): GPUColorTargetState {
        return {
            format: this.format,
            blend: transparent ? {
                color: { srcFactor: "src-alpha", dstFactor: "one-minus-src-alpha", operation: "add" },
                alpha: { srcFactor: "one", dstFactor: "one-minus-src-alpha", operation: "add" },
            } : undefined,
        };
    }
}
