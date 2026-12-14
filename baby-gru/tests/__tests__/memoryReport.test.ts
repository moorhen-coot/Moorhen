/**
 * The Dev menu's Memory section: the text (src/utils/memoryReport.ts, formatMemoryReport), and the
 * GPU meter's entries with their owners (src/WebGPUComponents/gpu/gpuMemory.ts, withGpuOwner).
 */
import { describe, expect, it } from "@jest/globals";
import { formatMemoryReport, mb, type MemoryReport } from "../../src/utils/memoryReport";
import { meterGpuMemory, withGpuOwner } from "../../src/WebGPUComponents/gpu/gpuMemory";

const MB = 1024 ** 2;

const report = (over: Partial<MemoryReport> = {}): MemoryReport => ({
    deviceMemoryGB: 8,
    gpu: {
        adapter: "intel gen-12lp", maxBufferSize: 2048 * MB, maxStorageBufferBindingSize: 2048 * MB,
        live: 412 * MB, peak: 950 * MB, highest: 1100 * MB,
        buffers: { count: 120, bytes: 380 * MB }, textures: { count: 14, bytes: 32 * MB },
        byCategory: [{ name: "Meshes in the view", bytes: 300 * MB, count: 90 }, { name: "Maps contoured on the GPU", bytes: 80 * MB, count: 4 }],
        byOwner: [{ name: "3j2w MolecularSurface", bytes: 250 * MB, count: 12 }],
        largest: [{ label: "vertex positions", owner: "3j2w MolecularSurface", kind: "buffer", bytes: 64 * MB }],
        budget: { bytes: 819 * MB, learned: true, allowed: true },
    },
    js: { used: 600 * MB, total: 700 * MB, limit: 4096 * MB },
    worker: {
        heap: { wasm_memory_bytes: 1500 * MB, arena_bytes: 1400 * MB, in_use_bytes: 900 * MB, free_bytes: 500 * MB, mmap_bytes: 0 },
        memfsBytes: 120 * MB, memfsFiles: 33, memfsByDir: { "/backups": 100 * MB, "/tmp": 20 * MB },
    },
    mainWasm: null,
    ...over,
});

describe("formatMemoryReport", () => {
    it("says each kind of memory, the GPU's by kind, by molecule or map, and its largest", () => {
        const text = formatMemoryReport(report()).join("\n");
        expect(text).toContain("Computer: at least 8 GB");
        expect(text).toContain("In use: 412 MB (120 buffers 380 MB, 14 textures 32 MB)");
        expect(text).toContain("Peak: 950 MB since the last surface began; 1100 MB this session");
        expect(text).toContain("within 819 MB (learned from a surface that failed)");
        expect(text).toMatch(/300 MB {2}Meshes in the view \(90\)/);
        expect(text).toMatch(/250 MB {2}3j2w MolecularSurface \(12\)/);
        expect(text).toMatch(/64 MB {2}vertex positions - 3j2w MolecularSurface \(buffer\)/);
        expect(text).toContain("Heap: 600 MB used of 700 MB reserved; limit 4096 MB");
        expect(text).toContain("Coot worker: 900 MB in use, 500 MB free in the heap; wasm memory grown to 1500 MB");
        expect(text).toContain("Coot worker files: 120 MB in 33 files");
        expect(text).toMatch(/100 MB {2}\/backups/);
        expect(text).toContain("Main thread: no Coot module loaded here");
    });

    it("says why where it knows nothing", () => {
        const text = formatMemoryReport(report({
            deviceMemoryGB: null, gpu: null, gpuReason: "no WebGPU device in use", js: null, worker: null,
            workerReason: "asking (it answers between Coot commands)...",
        })).join("\n");
        expect(text).toContain("memory not reported by this browser");
        expect(text).toContain("  no WebGPU device in use");
        expect(text).toContain("Not reported by this browser (Chrome only)");
        expect(text).toContain("Coot worker: asking (it answers between Coot commands)...");
        const old = formatMemoryReport(report({ worker: { heap: null, memfsBytes: 0, memfsFiles: 0, memfsByDir: {} } })).join("\n");
        expect(old).toContain("heap not reported (wasm built before get_heap_stats_json)");
    });
});

describe("mb", () => {
    it("gives KB under a MB, a tenth under 10 MB, whole MB above", () => {
        expect(mb(0)).toBe("0 MB");
        expect(mb(300)).toBe("1 KB");
        expect(mb(200 * 1024)).toBe("200 KB");
        expect(mb(6.6 * MB)).toBe("6.6 MB");
        expect(mb(412 * MB)).toBe("412 MB");
    });
});

describe("the GPU meter's entries", () => {
    it("are what is held, with the owner they were made for, and none once destroyed", () => {
        const made = () => ({ destroy: () => {} });
        const device = { createBuffer: made, createTexture: made, lost: new Promise(() => {}) } as unknown as GPUDevice;
        const meter = meterGpuMemory(device);
        const mesh = { name: "a display buffer" };
        const positions = withGpuOwner(mesh, () => device.createBuffer({ label: "positions", size: 300, usage: 0 }));
        device.createBuffer({ label: "frame uniforms", size: 64, usage: 0 });
        expect(meter.entries()).toEqual([
            { kind: "buffer", label: "positions", bytes: 300, owner: mesh },
            { kind: "buffer", label: "frame uniforms", bytes: 64, owner: null },
        ]);
        positions.destroy();
        expect(meter.entries().map(e => e.label)).toEqual(["frame uniforms"]);
        expect(meter.highest).toBe(364);
    });
});
