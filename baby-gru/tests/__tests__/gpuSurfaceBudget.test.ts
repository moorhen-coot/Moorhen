/**
 * Whether a smooth surface is made on the GPU (src/WebGPUComponents/smoothSurface/gpuBudget.ts), and
 * Moorhen's GPU memory counted (src/WebGPUComponents/gpu/gpuMemory.ts), which it is weighed with.
 */
import { afterEach, describe, expect, it } from "@jest/globals";
import {
    DEFAULT_BUDGET, LEARNED_SHARE, MAX_SESSION_LOSSES, MIN_BUDGET, checkGpuSurface, estimateGpuSurfaceBytes, gpuSurfaceBudget,
    gpuSurfacesAllowed, isIntegratedAdapter, oneGpuSurfaceAtATime, recordGpuSurfaceFailure, resetGpuSurfaceBudget,
} from "../../src/WebGPUComponents/smoothSurface/gpuBudget";
import { meterGpuMemory } from "../../src/WebGPUComponents/gpu/gpuMemory";

const MB = 1024 ** 2;
const DISCRETE = "amd rdna-4 AMD Radeon RX 9070";
const INTEGRATED = "intel gen-12lp Intel(R) UHD Graphics 620";

afterEach(() => resetGpuSurfaceBudget());

describe("estimateGpuSurfaceBytes", () => {
    // Peaks measured over what was held (webgpu-smooth-surface.spec.ts logs them): atoms, grid, spacing, split.
    const measured = [
        { name: "1hck unsplit", atoms: 2370, grid: { nx: 108, ny: 154, nz: 130, spacing: 0.5 }, split: false, peak: 72.9e6 },
        { name: "1hck split", atoms: 2370, grid: { nx: 108, ny: 154, nz: 130, spacing: 0.5 }, split: true, peak: 96.7e6 },
        { name: "3j2w unsplit", atoms: 30928, grid: { nx: 252, ny: 252, nz: 270, spacing: 0.76 }, split: false, peak: 560.1e6 },
        { name: "3j2w split", atoms: 30928, grid: { nx: 252, ny: 252, nz: 270, spacing: 0.76 }, split: true, peak: 631.3e6 },
    ];
    it.each(measured)("covers what $name took, by no more than half again", ({ atoms, grid, split, peak }) => {
        const estimate = estimateGpuSurfaceBytes(grid, atoms, split);
        expect(estimate).toBeGreaterThanOrEqual(peak);
        expect(estimate).toBeLessThan(1.5 * peak);
    });
});

describe("the budget", () => {
    it("starts from a guess by kind of GPU", () => {
        expect(isIntegratedAdapter(INTEGRATED)).toBe(true);
        expect(isIntegratedAdapter("intel xe-hpg Intel(R) Arc(TM) A770 Graphics")).toBe(false);
        expect(isIntegratedAdapter("apple metal-3 Apple M2")).toBe(false);
        expect(isIntegratedAdapter(DISCRETE)).toBe(false);
        expect(gpuSurfaceBudget(DISCRETE)).toEqual({ bytes: DEFAULT_BUDGET.discrete, learned: false });
        expect(gpuSurfaceBudget(INTEGRATED)).toEqual({ bytes: DEFAULT_BUDGET.integrated, learned: false });
    });

    it("comes down to a share of what a failed surface needed, never up, never below the least, per GPU", () => {
        recordGpuSurfaceFailure(INTEGRATED, 800 * MB, "out of memory");
        expect(gpuSurfaceBudget(INTEGRATED)).toEqual({ bytes: Math.floor(LEARNED_SHARE * 800 * MB), learned: true });
        // A larger failure does not raise it.
        recordGpuSurfaceFailure(INTEGRATED, 3000 * MB, "out of memory");
        expect(gpuSurfaceBudget(INTEGRATED).bytes).toBe(Math.floor(LEARNED_SHARE * 800 * MB));
        recordGpuSurfaceFailure(INTEGRATED, 10 * MB, "out of memory");
        expect(gpuSurfaceBudget(INTEGRATED).bytes).toBe(MIN_BUDGET);
        // Another GPU keeps its own.
        expect(gpuSurfaceBudget(DISCRETE).learned).toBe(false);
        resetGpuSurfaceBudget(INTEGRATED);
        expect(gpuSurfaceBudget(INTEGRATED).learned).toBe(false);
    });

    it("weighs what is held with the estimate", () => {
        expect(checkGpuSurface(DISCRETE, 500 * MB, 1000 * MB).fits).toBe(true);
        const over = checkGpuSurface(DISCRETE, 1500 * MB, 1000 * MB);
        expect(over.fits).toBe(false);
        expect(over.reason).toMatch(/1000 MB with 1500 MB held, over this GPU's budget of 2048 MB/);
    });

    it("stops surfaces on the GPU for the session after devices are lost while making them", () => {
        for (let i = 0; i < MAX_SESSION_LOSSES; i++) {
            expect(gpuSurfacesAllowed()).toBe(true);
            recordGpuSurfaceFailure(DISCRETE, 1500 * MB, "device lost");
        }
        expect(gpuSurfacesAllowed()).toBe(false);
        expect(checkGpuSurface(DISCRETE, 0, 1).reason).toMatch(/lost 2 times/);
        resetGpuSurfaceBudget();
        expect(gpuSurfacesAllowed()).toBe(true);
    });
});

describe("oneGpuSurfaceAtATime", () => {
    it("runs one after another, a failure not stopping the next", async () => {
        const order: string[] = [];
        const job = (name: string, ms: number, fail = false) => oneGpuSurfaceAtATime(async () => {
            order.push(`${name} start`);
            await new Promise(resolve => setTimeout(resolve, ms));
            order.push(`${name} end`);
            if (fail) throw new Error(name);
            return name;
        });
        const results = await Promise.allSettled([job("a", 20, true), job("b", 5), job("c", 1)]);
        expect(order).toEqual(["a start", "a end", "b start", "b end", "c start", "c end"]);
        expect(results.map(r => r.status)).toEqual(["rejected", "fulfilled", "fulfilled"]);
    });
});

describe("meterGpuMemory", () => {
    it("counts buffers and textures from creation to destroy, and the peak", () => {
        let loseDevice: (info: unknown) => void = () => {};
        const made = () => ({ destroy: () => {} });
        const device = {
            createBuffer: made, createTexture: made,
            lost: new Promise(resolve => { loseDevice = resolve; }),
        } as unknown as GPUDevice;
        const meter = meterGpuMemory(device);
        expect(meterGpuMemory(device)).toBe(meter);
        const a = device.createBuffer({ size: 1000, usage: 0 });
        const t = device.createTexture({ size: [10, 10], format: "rgba16float", sampleCount: 4, usage: 0 });
        expect(meter.live).toBe(1000 + 10 * 10 * 8 * 4);
        a.destroy();
        a.destroy();
        expect(meter.live).toBe(3200);
        expect(meter.peak).toBe(4200);
        meter.resetPeak();
        expect(meter.peak).toBe(3200);
        t.destroy();
        expect(meter.live).toBe(0);
        device.createBuffer({ size: 64, usage: 0 });
        loseDevice({ reason: "unknown" });
        return Promise.resolve().then(() => expect(meter.live).toBe(0));
    });
});
