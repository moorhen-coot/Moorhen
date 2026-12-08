/**
 * Depth peeling in the WebGPU renderer: order-independent transparency as drawPeel does it in
 * WebGL, without the white rim.
 *
 * WebGL, with peelOpaqueSeparately (its default), draws the opaque scene into one layer -
 * multisampled, then resolved - and peels the transparent geometry into the others: the nearest
 * transparent fragment in front of the opaque depth, then the next nearest behind that, and so on,
 * one layer a pass, with blending off. It then blends the layers over the opaque one, back to
 * front. depthPeelLayers counts the opaque layer, so its default 4 peels 3 transparent ones; a
 * fragment further back than the last is not drawn.
 *
 * The rim: at an opaque silhouette WebGL has resolved the
 * opaque depth to one value a pixel, and a transparent fragment behind it is dropped from the
 * whole pixel - so the uncovered part of the pixel shows the background. Here the opaque depth
 * stays multisampled, as it was drawn:
 *   1. the opaque scene is drawn 4x multisampled into the frame's colour target and a depth
 *      texture that can be read (`opaqueDepth`), and kept;
 *   2. the transparent geometry is peeled into single-sampled layers through the *_peel entry
 *      points (previewShaders.ts): a fragment is dropped only if it is behind the opaque depth at
 *      every sample, so a fragment at a silhouette is kept;
 *   3. the layers are blended over the opaque picture in one full-screen pass that runs once a
 *      sample (fs_composite), each layer counting only at the samples whose opaque depth it is
 *      in front of. So the samples the opaque geometry does not cover show what is behind it.
 * Then the frame's overlays and text, and the resolve.
 *
 * Unlike WebGL's composite, the layers are not passed through FXAA: a layer holding only
 * transparent geometry is mostly empty, and FXAA averaged its cleared colour into every edge.
 *
 * Refraction (screen-space): each layer also keeps an offset (refractionOffset in
 * previewShaders.ts): how far its bend moves what is behind it. The opaque pass resolves its
 * picture - the sky drawn under it - into a texture that can be read (\`opaqueColour\`), and the
 * composite (fs_composite_refract) blends the layers in front of this sample's opaque scene exactly
 * as fs_composite does, so their colour is what it is without refraction, and lays them over the
 * opaque picture seen from this pixel moved by the nearest layer's offset (filtered). As smooth as
 * the surface is: the bend does not depend on depth. Ray marching against the depth buffer, so
 * that deeper things move more, was tried and dropped (2026-12-08): at high zoom it streaked
 * (every atom extruded backwards), terraced, or broke up at silhouettes. Only what is on screen can
 * be seen through, and the transparent layers themselves are not bent.
 */
import { BufferUsage, ShaderStage, TextureUsage } from './gpu';

/** A peel layer's colour: straight colour and alpha, as WebGL's layers hold them. */
export const PEEL_COLOUR_FORMAT: GPUTextureFormat = "rgba8unorm";
export const PEEL_DEPTH_FORMAT: GPUTextureFormat = "depth32float";
/** A peel layer's refraction offset, in normalised device coordinates (0 for none). */
export const PEEL_OFFSET_FORMAT: GPUTextureFormat = "rg16float";

/**
 * How many transparent layers to peel: depthPeelLayers less the opaque layer, as WebGL counts
 * them, at least one. 0 when nothing calls for peeling - order-independent transparency off, or
 * nothing transparent in view but hover highlights, which never switch it on in WebGL either.
 */
export function transparentLayers(source: { doOrderIndependentTransparency?: boolean; store?: { getState(): { sceneSettings?: { depthPeelLayers?: number } } } },
                                  anyTransparent: boolean): number {
    if (!anyTransparent || source.doOrderIndependentTransparency === false) return 0;
    const layers = source.store?.getState().sceneSettings?.depthPeelLayers ?? 4;
    return Math.max(1, Math.round(layers) - 1);
}

export const PEEL_COMPOSITE_WGSL = /* wgsl */ `
@group(0) @binding(0) var opaqueDepth: texture_depth_multisampled_2d;
@group(0) @binding(1) var layerColour: texture_2d_array<f32>;
// One more layer than the colour: the first is the cleared one the first peel compares against.
@group(0) @binding(2) var layerDepth: texture_depth_2d_array;

@vertex
fn vs_full(@builtin(vertex_index) vertex: u32) -> @builtin(position) vec4f {
    let xy = vec2f(f32((vertex << 1u) & 2u), f32(vertex & 2u));
    return vec4f(xy * 2.0 - 1.0, 0.0, 1.0);
}

// Once a sample: the layers in front of this sample's opaque depth, furthest first, each over the
// ones behind it - the blend drawPeel's composite does layer by layer - as one premultiplied colour
// for the pipeline to blend over the opaque picture.
@fragment
fn fs_composite(@builtin(position) position: vec4f, @builtin(sample_index) sample: u32) -> @location(0) vec4f {
    return composited(vec2i(position.xy), sample);
}

fn composited(p: vec2i, sample: u32) -> vec4f {
    let opaque = textureLoad(opaqueDepth, p, sample);
    var colour = vec4f(0.0);
    for (var k = i32(textureNumLayers(layerColour)) - 1; k >= 0; k--) {
        let depth = textureLoad(layerDepth, p, k + 1, 0);
        // Nothing drawn in this layer here (cleared to 1), or behind the opaque scene at this sample.
        if (depth >= 1.0 || depth >= opaque) { continue; }
        let c = textureLoad(layerColour, p, k, 0);
        colour = vec4f(c.rgb * c.a + colour.rgb * (1.0 - c.a), c.a + colour.a * (1.0 - c.a));
    }
    return colour;
}

// The opaque picture, resolved (premultiplied, as the frame draws it), a sampler for it, and each
// layer's refraction offset. Only fs_composite_refract reads them.
@group(0) @binding(3) var opaqueColour: texture_2d<f32>;
@group(0) @binding(4) var layerOffset: texture_2d_array<f32>;
@group(0) @binding(5) var opaqueSampler: sampler;

struct Refraction {
    params: vec4f,       // x: the strength the layers' offsets were made for, A (0: none)
};
@group(0) @binding(6) var<uniform> refraction: Refraction;

// The layers here in front of depth \`limit\`, blended as composited blends them.
fn compositedBefore(p: vec2i, limit: f32) -> vec4f {
    var colour = vec4f(0.0);
    for (var k = i32(textureNumLayers(layerColour)) - 1; k >= 0; k--) {
        let depth = textureLoad(layerDepth, p, k + 1, 0);
        if (depth >= 1.0 || depth >= limit) { continue; }
        let c = textureLoad(layerColour, p, k, 0);
        colour = vec4f(c.rgb * c.a + colour.rgb * (1.0 - c.a), c.a + colour.a * (1.0 - c.a));
    }
    return colour;
}

// The layers here laid over the opaque picture seen through the nearest layer's bend (see the top
// of this file); fs_composite's own picture where nothing in front of this sample bends. Which
// layers tint it goes by what is seen - the opaque depth where the bend lands - not by what is
// straight behind: otherwise an object's own outline, cutting off the layers behind it here, shows
// as a second, lighter copy of it beside the bent one. (So, with refraction, peeling keeps the
// layers behind the opaque scene: peelKeep in previewShaders.ts.) The nearest layer always counts.
@fragment
fn fs_composite_refract(@builtin(position) position: vec4f, @builtin(sample_index) sample: u32) -> @location(0) vec4f {
    let p = vec2i(position.xy);
    if (refraction.params.x <= 0.0) { return composited(p, sample); }
    let front = textureLoad(layerDepth, p, 1, 0);
    if (front >= 1.0 || front >= textureLoad(opaqueDepth, p, sample)) { return composited(p, sample); }
    let offset = textureLoad(layerOffset, p, 0, 0).xy;
    if (dot(offset, offset) == 0.0) { return composited(p, sample); }
    // Normalised device coordinates run up; rows run down.
    let size = vec2f(textureDimensions(opaqueColour));
    let at = position.xy + offset * vec2f(0.5, -0.5) * size;
    let seen = textureLoad(opaqueDepth, clamp(vec2i(at), vec2i(0), vec2i(size) - 1), 0);
    let colour = compositedBefore(p, max(seen, front + 1e-6));
    let behind = textureSampleLevel(opaqueColour, opaqueSampler, clamp(at / size, 0.5 / size, 1.0 - 0.5 / size), 0.0);
    return vec4f(colour.rgb + behind.rgb * (1.0 - colour.a), colour.a + behind.a * (1.0 - colour.a));
}
`;

/** One frame's (or tile's) peeling targets: the readable opaque depth and the layers. */
export interface PeelTargets {
    width: number;
    height: number;
    layers: number;
    opaqueDepth: GPUTexture;
    opaqueDepthView: GPUTextureView;
    colour: GPUTexture;
    depth: GPUTexture;
    /** Each layer's refraction offset (PEEL_OFFSET_FORMAT). */
    offsets: GPUTexture;
    /** The opaque picture resolved, for refraction to read: the opaque pass's resolve target. */
    opaqueColour: GPUTexture;
    opaqueColourView: GPUTextureView;
    /** Each transparent layer's attachments, and the depth of the layer before it to read. */
    colourViews: GPUTextureView[];
    offsetViews: GPUTextureView[];
    depthViews: GPUTextureView[];
    previousViews: GPUTextureView[];
    /** The cleared layer the first peel compares against. */
    zeroView: GPUTextureView;
    composite: GPUBindGroup;
}

export class DepthPeel {
    private readonly module: GPUShaderModule;
    private readonly layout: GPUBindGroupLayout;
    private readonly compositePipeline: GPURenderPipeline;
    private readonly refractPipeline: GPURenderPipeline;
    private readonly opaqueSampler: GPUSampler;
    private readonly refractionBuffer: GPUBuffer;
    private targets: PeelTargets | null = null;

    /**
     * `format` and `sampleCount`: the frame's multisampled colour target, which the composite
     * blends into. `depthFormat`: the opaque depth's, which the frame's other passes draw with.
     */
    constructor(private readonly device: GPUDevice, private readonly format: GPUTextureFormat, private readonly sampleCount: number,
                private readonly depthFormat: GPUTextureFormat) {
        this.module = device.createShaderModule({ label: "depth peel composite", code: PEEL_COMPOSITE_WGSL });
        this.layout = device.createBindGroupLayout({
            label: "depth peel composite",
            entries: [
                { binding: 0, visibility: ShaderStage.FRAGMENT, texture: { sampleType: "depth", multisampled: true } },
                { binding: 1, visibility: ShaderStage.FRAGMENT, texture: { sampleType: "unfilterable-float", viewDimension: "2d-array" } },
                { binding: 2, visibility: ShaderStage.FRAGMENT, texture: { sampleType: "depth", viewDimension: "2d-array" } },
                { binding: 3, visibility: ShaderStage.FRAGMENT, texture: { sampleType: "float" } },
                { binding: 4, visibility: ShaderStage.FRAGMENT, texture: { sampleType: "unfilterable-float", viewDimension: "2d-array" } },
                { binding: 5, visibility: ShaderStage.FRAGMENT, sampler: { type: "filtering" } },
                { binding: 6, visibility: ShaderStage.FRAGMENT, buffer: { type: "uniform" } },
            ],
        });
        const pipeline = (entryPoint: string) => device.createRenderPipeline({
            label: `depth peel composite (${entryPoint})`,
            layout: device.createPipelineLayout({ bindGroupLayouts: [this.layout] }),
            vertex: { module: this.module, entryPoint: "vs_full" },
            fragment: {
                module: this.module, entryPoint,
                // Premultiplied over: the straight-alpha blends of drawPeel's composite, folded.
                targets: [{
                    format,
                    blend: {
                        color: { srcFactor: "one", dstFactor: "one-minus-src-alpha", operation: "add" },
                        alpha: { srcFactor: "one", dstFactor: "one-minus-src-alpha", operation: "add" },
                    },
                }],
            },
            primitive: { topology: "triangle-list" },
            multisample: { count: sampleCount },
        });
        this.compositePipeline = pipeline("fs_composite");
        this.refractPipeline = pipeline("fs_composite_refract");
        this.opaqueSampler = device.createSampler({
            label: "opaque picture", magFilter: "linear", minFilter: "linear",
            addressModeU: "clamp-to-edge", addressModeV: "clamp-to-edge",
        });
        this.refractionBuffer = device.createBuffer({
            label: "peel refraction", size: 16, usage: BufferUsage.UNIFORM | BufferUsage.COPY_DST,
        });
    }

    /** The strength (A) the layers' refraction offsets were made for, which fs_composite_refract reads (0: none). */
    writeRefraction(strength: number): void {
        this.device.queue.writeBuffer(this.refractionBuffer, 0, new Float32Array([strength, 0, 0, 0]));
    }

    /** The targets for an image of this size and `layers` transparent layers, made if need be. */
    ensure(width: number, height: number, layers: number): PeelTargets {
        const held = this.targets;
        if (held && held.width === width && held.height === height && held.layers === layers) return held;
        this.release();
        const opaqueDepth = this.device.createTexture({
            label: "opaque depth (multisampled, readable)", size: [width, height], format: this.depthFormat,
            sampleCount: this.sampleCount, usage: TextureUsage.RENDER_ATTACHMENT | TextureUsage.TEXTURE_BINDING,
        });
        const usage = TextureUsage.RENDER_ATTACHMENT | TextureUsage.TEXTURE_BINDING;
        const colour = this.device.createTexture({
            label: "peel layers' colour", size: [width, height, layers], format: PEEL_COLOUR_FORMAT, usage,
        });
        const depth = this.device.createTexture({
            label: "peel layers' depth", size: [width, height, layers + 1], format: PEEL_DEPTH_FORMAT, usage,
        });
        const offsets = this.device.createTexture({
            label: "peel layers' refraction offsets", size: [width, height, layers], format: PEEL_OFFSET_FORMAT, usage,
        });
        const opaqueColour = this.device.createTexture({
            label: "opaque picture (resolved)", size: [width, height], format: this.format, usage,
        });
        const opaqueColourView = opaqueColour.createView();
        const layer = (texture: GPUTexture, index: number) =>
            texture.createView({ dimension: "2d", baseArrayLayer: index, arrayLayerCount: 1 });
        const colourViews = Array.from({ length: layers }, (_, k) => layer(colour, k));
        const offsetViews = Array.from({ length: layers }, (_, k) => layer(offsets, k));
        const depthViews = Array.from({ length: layers }, (_, k) => layer(depth, k + 1));
        const previousViews = Array.from({ length: layers }, (_, k) => layer(depth, k));
        const opaqueDepthView = opaqueDepth.createView();
        const composite = this.device.createBindGroup({
            label: "depth peel composite",
            layout: this.layout,
            entries: [
                { binding: 0, resource: opaqueDepthView },
                { binding: 1, resource: colour.createView({ dimension: "2d-array" }) },
                { binding: 2, resource: depth.createView({ dimension: "2d-array" }) },
                { binding: 3, resource: opaqueColourView },
                { binding: 4, resource: offsets.createView({ dimension: "2d-array" }) },
                { binding: 5, resource: this.opaqueSampler },
                { binding: 6, resource: { buffer: this.refractionBuffer } },
            ],
        });
        this.targets = {
            width, height, layers, opaqueDepth, opaqueDepthView, colour, depth, offsets, opaqueColour, opaqueColourView,
            colourViews, offsetViews, depthViews, previousViews, zeroView: previousViews[0], composite,
        };
        return this.targets;
    }

    /** Clear the layer the first peel compares against to 0, so that it keeps everything. */
    clearZeroLayer(encoder: GPUCommandEncoder, t: PeelTargets): void {
        encoder.beginRenderPass({
            label: "peel: cleared first layer",
            colorAttachments: [],
            depthStencilAttachment: { view: t.zeroView, depthClearValue: 0, depthLoadOp: "clear", depthStoreOp: "store" },
        }).end();
    }

    /**
     * Transparent layer `k`'s pass (0 nearest): its colour cleared to nothing, its depth to 1 - or,
     * for the second and later views of a divided canvas (`clear` false), kept, as each view peels
     * only its own part of the layer and the views' parts are blurred and composited together.
     */
    layerPass(t: PeelTargets, k: number, clear = true): GPURenderPassDescriptor {
        const loadOp: GPULoadOp = clear ? "clear" : "load";
        return {
            label: `peel layer ${k + 1}`,
            colorAttachments: [
                { view: t.colourViews[k], clearValue: { r: 0, g: 0, b: 0, a: 0 }, loadOp, storeOp: "store" },
                { view: t.offsetViews[k], clearValue: { r: 0, g: 0, b: 0, a: 0 }, loadOp, storeOp: "store" },
            ],
            depthStencilAttachment: { view: t.depthViews[k], depthClearValue: 1, depthLoadOp: loadOp, depthStoreOp: "store" },
        };
    }

    /**
     * Blend the layers over the opaque picture, in a pass on the frame's colour target. `refract`:
     * through their refraction offsets, from the resolved opaque picture, which the opaque pass
     * must have resolved into t.opaqueColourView.
     */
    composite(pass: GPURenderPassEncoder, t: PeelTargets, refract = false): void {
        pass.setPipeline(refract ? this.refractPipeline : this.compositePipeline);
        pass.setBindGroup(0, t.composite);
        pass.draw(3);
    }

    destroy(): void {
        this.release();
        this.refractionBuffer.destroy();
    }

    private release(): void {
        const t = this.targets;
        if (!t) return;
        t.opaqueDepth.destroy();
        t.colour.destroy();
        t.depth.destroy();
        t.offsets.destroy();
        t.opaqueColour.destroy();
        this.targets = null;
    }
}
