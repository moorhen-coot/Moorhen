/**
 * How much GPU memory Moorhen holds on a device, counted as it is created and destroyed.
 *
 * WebGPU never says how much memory the GPU has, or how much is free (a fingerprinting risk), so
 * the only figure there is is our own: every buffer's size, and every texture's (from its format,
 * size, samples and mip levels - an estimate, as drivers pad and compress), from creation until
 * destroy() or until the object is garbage collected. What the smooth surface's budget weighs a new
 * surface against (smoothSurface/gpuBudget.ts), and what its estimates are checked against in tests:
 * `peak` since `resetPeak()`.
 *
 * The canvas's own textures are not counted (the browser makes them), nor the driver's overheads.
 */

/** One buffer or texture held. */
export interface GpuMemoryEntry {
    kind: "buffer" | "texture";
    label: string;
    bytes: number;
    /** What it was made for, where the maker said (withGpuOwner): a DisplayBuffer, for the renderer's meshes. */
    owner: object | null;
}

export interface GpuMemoryMeter {
    /** Bytes held now. */
    readonly live: number;
    /** Most bytes held at once since the last resetPeak(), or since the meter was installed. */
    readonly peak: number;
    /** Most bytes held at once since the meter was installed. */
    readonly highest: number;
    /** Starts a new peak from what is held now. */
    resetPeak(): void;
    /** Every buffer and texture held now. */
    entries(): GpuMemoryEntry[];
}

interface Held {
    kind: "buffer" | "texture";
    label: string;
    bytes: number;
    owner: WeakRef<object> | null;
}

class Meter implements GpuMemoryMeter {
    live = 0;
    peak = 0;
    highest = 0;
    readonly held = new Set<Held>();
    resetPeak(): void {
        this.peak = this.live;
    }
    add(bytes: number): void {
        this.live += bytes;
        if (this.live > this.peak) this.peak = this.live;
        if (this.live > this.highest) this.highest = this.live;
    }
    entries(): GpuMemoryEntry[] {
        return [...this.held].map(h => ({ kind: h.kind, label: h.label, bytes: h.bytes, owner: h.owner?.deref() ?? null }));
    }
}

/** The owner given to what is made inside withGpuOwner, if any. */
let currentOwner: object | null = null;

/**
 * Runs `work` (synchronous) with every buffer and texture it makes counted as `owner`'s: for the
 * GPU memory report to say which molecule or map a mesh's buffers are. Held weakly.
 */
export function withGpuOwner<T>(owner: object | null, work: () => T): T {
    const before = currentOwner;
    currentOwner = owner;
    try {
        return work();
    } finally {
        currentOwner = before;
    }
}

const meters = new WeakMap<GPUDevice, Meter>();

/** Bytes per texel of the formats Moorhen uses; 4 for anything else. */
const TEXEL_BYTES: Record<string, number> = {
    r8unorm: 1, r8uint: 1, rg8unorm: 2, rgba8unorm: 4, "rgba8unorm-srgb": 4, bgra8unorm: 4, "bgra8unorm-srgb": 4,
    r16float: 2, rg16float: 4, rgba16float: 8, r32float: 4, r32uint: 4, rg32float: 8, rgba32float: 16,
    depth16unorm: 2, depth24plus: 4, "depth24plus-stencil8": 4, depth32float: 4, "depth32float-stencil8": 5,
};

function textureBytes(descriptor: GPUTextureDescriptor): number {
    const size = descriptor.size as GPUExtent3DDict | number[];
    const [w, h, d] = Array.isArray(size)
        ? [size[0] ?? 1, size[1] ?? 1, size[2] ?? 1]
        : [size.width, size.height ?? 1, size.depthOrArrayLayers ?? 1];
    const mips = descriptor.mipLevelCount ?? 1;
    // A full mip chain adds a third.
    const mipFactor = mips > 1 ? 4 / 3 : 1;
    return w * h * d * (TEXEL_BYTES[descriptor.format] ?? 4) * (descriptor.sampleCount ?? 1) * mipFactor;
}

/**
 * Counts `device`'s buffers and textures from now on (once: a second call returns the same meter).
 * Their create calls are wrapped; nothing else changes.
 */
export function meterGpuMemory(device: GPUDevice): GpuMemoryMeter {
    const existing = meters.get(device);
    if (existing) return existing;
    const meter = new Meter();
    meters.set(device, meter);
    // Objects dropped without destroy(): counted off when collected.
    const release = (held: Held, counted: { done: boolean }) => {
        if (counted.done) return;
        counted.done = true;
        meter.held.delete(held);
        meter.add(-held.bytes);
    };
    const collected = new FinalizationRegistry<{ held: Held; counted: { done: boolean } }>(({ held, counted }) => release(held, counted));
    const track = <T extends GPUBuffer | GPUTexture>(object: T, kind: Held["kind"], label: string | undefined, bytes: number): T => {
        const counted = { done: false };
        const held: Held = { kind, label: label ?? "", bytes, owner: currentOwner ? new WeakRef(currentOwner) : null };
        meter.held.add(held);
        meter.add(bytes);
        collected.register(object, { held, counted });
        const destroy = object.destroy.bind(object);
        object.destroy = () => {
            release(held, counted);
            destroy();
        };
        return object;
    };
    const createBuffer = device.createBuffer.bind(device);
    device.createBuffer = (descriptor: GPUBufferDescriptor) => track(createBuffer(descriptor), "buffer", descriptor.label, descriptor.size);
    const createTexture = device.createTexture.bind(device);
    device.createTexture = (descriptor: GPUTextureDescriptor) =>
        track(createTexture(descriptor), "texture", descriptor.label, textureBytes(descriptor));
    // A lost device holds nothing.
    device.lost.then(() => {
        meter.live = 0;
        meter.held.clear();
    });
    return meter;
}

/** The device's meter, if meterGpuMemory installed one. */
export function gpuMemoryOf(device: GPUDevice): GpuMemoryMeter | null {
    return meters.get(device) ?? null;
}
