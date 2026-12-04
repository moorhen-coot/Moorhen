/**
 * The skybox in the WebGPU renderer (../WebGLgComponents/skybox.ts).
 *
 * Drawn last, *under* what is there: the frame is drawn as a transparent snapshot is - cleared to
 * nothing, premultiplied, the fog fading things out rather than into the background's colour -
 * and the sky then fills in wherever the picture is not yet opaque (blend: the sky times one minus
 * what is there, plus what is there). So distant atoms fade into the sky behind them, antialiased
 * edges and transparent surfaces show the sky through them, and nothing has to be drawn twice.
 */
import { BufferUsage, ShaderStage, TextureUsage } from './gpu';
import type { Skybox } from '../WebGLgComponents/skybox';
import { SKYBOX_FLOATS } from '../WebGLgComponents/skybox';
import { SKYBOX_WGSL } from '../WebGLgComponents/skyboxShaders';

export class SkyboxLayer {
    private readonly layout: GPUBindGroupLayout;
    private readonly pipeline: GPURenderPipeline;
    private readonly uniform: GPUBuffer;
    private readonly sampler: GPUSampler;
    private texture: GPUTexture | null = null;
    private textureView: GPUTextureView | null = null;
    private bindGroup: GPUBindGroup | null = null;
    private revision = 0;
    /** Bumped whenever the texture is made or let go: bind groups holding `view` must be remade. */
    generation = 0;
    /** What reflections sample when there is no sky: one mid-grey texel. */
    readonly standInView: GPUTextureView;
    private readonly standIn: GPUTexture;

    constructor(private readonly device: GPUDevice, format: GPUTextureFormat, frameLayout: GPUBindGroupLayout,
                sampleCount: number, depthFormat: GPUTextureFormat) {
        const module = device.createShaderModule({ label: "skybox", code: SKYBOX_WGSL });
        this.layout = device.createBindGroupLayout({
            label: "skybox",
            entries: [
                { binding: 0, visibility: ShaderStage.FRAGMENT, buffer: { type: "uniform" } },
                { binding: 1, visibility: ShaderStage.FRAGMENT, texture: { sampleType: "float" } },
                { binding: 2, visibility: ShaderStage.FRAGMENT, sampler: { type: "filtering" } },
            ],
        });
        // Group 0 is the frame's, left as it is so the overlays after the sky need not set it again.
        this.pipeline = device.createRenderPipeline({
            label: "skybox",
            layout: device.createPipelineLayout({ bindGroupLayouts: [frameLayout, this.layout] }),
            vertex: { module, entryPoint: "vs_sky", buffers: [] },
            fragment: {
                module, entryPoint: "fs_sky",
                targets: [{
                    format,
                    blend: {
                        color: { srcFactor: "one-minus-dst-alpha", dstFactor: "one", operation: "add" },
                        alpha: { srcFactor: "one-minus-dst-alpha", dstFactor: "one", operation: "add" },
                    },
                }],
            },
            primitive: { topology: "triangle-list", cullMode: "none" },
            depthStencil: { format: depthFormat, depthWriteEnabled: false, depthCompare: "always" },
            multisample: { count: sampleCount },
        });
        this.uniform = device.createBuffer({
            label: "skybox", size: SKYBOX_FLOATS * 4, usage: BufferUsage.UNIFORM | BufferUsage.COPY_DST,
        });
        this.sampler = device.createSampler({
            label: "skybox", magFilter: "linear", minFilter: "linear",
            addressModeU: "clamp-to-edge", addressModeV: "clamp-to-edge",
        });
        this.standIn = device.createTexture({
            label: "no skybox", size: [1, 1], format: "rgba8unorm", usage: TextureUsage.TEXTURE_BINDING | TextureUsage.COPY_DST,
        });
        device.queue.writeTexture({ texture: this.standIn }, new Uint8Array([128, 128, 128, 255]), { bytesPerRow: 4 }, [1, 1]);
        this.standInView = this.standIn.createView();
    }

    /** The sky's texture, for reflections (group 0 of the frame), or null when there is none. */
    get view(): GPUTextureView | null {
        return this.textureView;
    }

    get filteringSampler(): GPUSampler {
        return this.sampler;
    }

    /**
     * Whether `skybox` can be drawn, its image uploaded first if it is new. null lets the last one
     * go; undefined (a camera that has no sky, such as the side-on widget's) leaves it as it is.
     */
    prepare(skybox: Skybox | null | undefined): boolean {
        if (skybox === undefined) return false;
        if (!skybox) {
            this.release();
            return false;
        }
        if (this.texture && this.revision === skybox.revision) return true;
        this.release();
        try {
            const texture = this.device.createTexture({
                label: `skybox ${skybox.name}`,
                size: [skybox.width, skybox.height],
                format: "rgba8unorm",
                usage: TextureUsage.TEXTURE_BINDING | TextureUsage.COPY_DST | TextureUsage.RENDER_ATTACHMENT,
            });
            this.device.queue.copyExternalImageToTexture({ source: skybox.image }, { texture }, [skybox.width, skybox.height]);
            this.texture = texture;
            this.textureView = texture.createView();
            this.generation++;
            this.bindGroup = this.device.createBindGroup({
                label: "skybox",
                layout: this.layout,
                entries: [
                    { binding: 0, resource: { buffer: this.uniform } },
                    { binding: 1, resource: this.textureView },
                    { binding: 2, resource: this.sampler },
                ],
            });
            this.revision = skybox.revision;
            return true;
        } catch (err) {
            console.warn("The skybox could not be uploaded", err);
            this.release();
            return false;
        }
    }

    /** The sky under what `pass` has drawn so far; `uniforms` from skyboxUniforms. */
    draw(pass: GPURenderPassEncoder, uniforms: Float32Array): void {
        if (!this.bindGroup) return;
        this.device.queue.writeBuffer(this.uniform, 0, uniforms);
        pass.setPipeline(this.pipeline);
        pass.setBindGroup(1, this.bindGroup);
        pass.draw(3);
    }

    destroy(): void {
        this.release();
        this.uniform.destroy();
        this.standIn.destroy();
    }

    private release(): void {
        if (this.texture) this.generation++;
        this.texture?.destroy();
        this.texture = null;
        this.textureView = null;
        this.bindGroup = null;
        this.revision = 0;
    }
}
