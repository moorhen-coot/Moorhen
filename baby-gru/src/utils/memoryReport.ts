/**
 * Where Moorhen's memory is, for the Dev menu's Memory section: the GPU (what Moorhen holds on the
 * shared WebGPU device, by kind and by molecule or map), JavaScript (the page's heap, where the
 * browser says), and WebAssembly (the Coot worker's heap and in-memory files, and the main thread's
 * module when a feature has loaded one).
 *
 * Gathering is here; the text in formatMemoryReport, without the browser, so that it can be tested.
 */
import { currentGpuContext, gpuMemoryOf } from "../WebGPUComponents/gpu";
import type { GpuMemoryEntry } from "../WebGPUComponents/gpu";
import { displayBufferOwner } from "../WebGPUComponents/instanceApi";
import { gpuSurfaceBudget, gpuSurfacesAllowed } from "../WebGPUComponents/smoothSurface";
import type { DisplayBuffer } from "../WebGLgComponents/displayBuffer";
import type { MoorhenInstance } from "../InstanceManager/MoorhenInstance";

/** mallinfo and wasm memory (wasm_src/moorhen-wrappers-helpers.h, get_heap_stats_json). */
export interface WasmHeapStats {
    wasm_memory_bytes: number;
    arena_bytes: number;
    in_use_bytes: number;
    free_bytes: number;
    mmap_bytes: number;
}

export interface MemoryRow {
    name: string;
    bytes: number;
    count: number;
}

export interface GpuMemoryReport {
    adapter: string;
    maxBufferSize: number;
    maxStorageBufferBindingSize: number;
    live: number;
    /** Most at once since the last smooth surface began (or the meter started). */
    peak: number;
    /** Most at once since the device was made. */
    highest: number;
    buffers: { count: number; bytes: number };
    textures: { count: number; bytes: number };
    byCategory: MemoryRow[];
    /** The view's meshes, by the molecule representation or map they draw. */
    byOwner: MemoryRow[];
    largest: { label: string; owner: string | null; kind: string; bytes: number }[];
    budget: { bytes: number; learned: boolean; allowed: boolean };
}

export interface WorkerMemoryReport {
    heap: WasmHeapStats | null;
    memfsBytes: number;
    memfsFiles: number;
    memfsByDir: Record<string, number>;
}

export interface MemoryReport {
    /** The computer's memory, rounded and capped by the browser (navigator.deviceMemory: Chrome), GB. */
    deviceMemoryGB: number | null;
    gpu: GpuMemoryReport | null;
    /** Why there is no GPU part: no WebGPU device made yet, or no meter. */
    gpuReason?: string;
    /** The page's JS heap (performance.memory: Chrome only). */
    js: { used: number; total: number; limit: number } | null;
    /** The Coot worker; null while not asked, or if it could not answer (worker), with why. */
    worker: WorkerMemoryReport | null;
    workerReason?: string;
    /** The main thread's own Coot module, where a feature has loaded one. */
    mainWasm: WasmHeapStats | null;
}

/** What each buffer or texture is for, by its label; the first match wins. Meshes go by owner instead. */
const CATEGORIES: [RegExp, string][] = [
    [/^smooth surface|^surface colouring/, "Smooth surfaces (fields, atoms; and while being made)"],
    [/^map (contour|grid)/, "Maps contoured on the GPU"],
    [/^metaballs|^contour |^edge mask|^vertex (count|offset)|^triangle (count|offset)/, "MetaBalls and contouring (while being made)"],
    [/^preview (colour|depth|view)|peel|opaque|shadow|blur|effect|anaglyph|resolve|snapshot|g-buffer|scene|mipmap|occlusion|edge/i,
        "View: render targets and effects"],
    [/^text|^textured shape|^surface textures|^material/, "Text, labels and textures"],
    [/uniforms|params|draw args|counts/, "Uniforms and small buffers"],
    [/^scan|^reduce|^read back|read$/, "Compute scratch and read-backs"],
];

function category(entry: GpuMemoryEntry): string {
    for (const [pattern, name] of CATEGORIES) if (pattern.test(entry.label)) return name;
    return entry.label ? "Other" : "Other (unlabelled)";
}

function rows(groups: Map<string, { bytes: number; count: number }>): MemoryRow[] {
    return [...groups].map(([name, g]) => ({ name, ...g })).sort((a, b) => b.bytes - a.bytes);
}

function add(groups: Map<string, { bytes: number; count: number }>, name: string, bytes: number): void {
    const g = groups.get(name) ?? { bytes: 0, count: 0 };
    g.bytes += bytes;
    g.count++;
    groups.set(name, g);
}

/** The GPU part, from the meter's entries: no device is made to report it. */
export function gpuMemoryReport(instance: Pick<MoorhenInstance, "store" | "mapDisplay">): { report: GpuMemoryReport | null; reason?: string } {
    const context = currentGpuContext();
    if (!context) return { report: null, reason: "no WebGPU device in use" };
    const meter = gpuMemoryOf(context.device);
    if (!meter) return { report: null, reason: "the WebGPU device is not metered" };
    const entries = meter.entries();
    const byCategory = new Map<string, { bytes: number; count: number }>();
    const byOwner = new Map<string, { bytes: number; count: number }>();
    const owners = new Map<object, string>();
    const ownerName = (owner: object) => {
        let name = owners.get(owner);
        if (name === undefined) {
            name = displayBufferOwner(instance as unknown as Parameters<typeof displayBufferOwner>[0], owner as DisplayBuffer);
            owners.set(owner, name);
        }
        return name;
    };
    const buffers = { count: 0, bytes: 0 }, textures = { count: 0, bytes: 0 };
    for (const entry of entries) {
        const totals = entry.kind === "buffer" ? buffers : textures;
        totals.count++;
        totals.bytes += entry.bytes;
        if (entry.owner) {
            add(byCategory, "Meshes in the view", entry.bytes);
            add(byOwner, ownerName(entry.owner), entry.bytes);
        } else {
            add(byCategory, category(entry), entry.bytes);
        }
    }
    const largest = [...entries].sort((a, b) => b.bytes - a.bytes).slice(0, 10)
        .map(e => ({ label: e.label || "(unlabelled)", owner: e.owner ? ownerName(e.owner) : null, kind: e.kind, bytes: e.bytes }));
    const budget = gpuSurfaceBudget(context.adapterDescription);
    return {
        report: {
            adapter: context.adapterDescription,
            maxBufferSize: context.device.limits.maxBufferSize,
            maxStorageBufferBindingSize: context.device.limits.maxStorageBufferBindingSize,
            live: meter.live, peak: meter.peak, highest: meter.highest, buffers, textures,
            byCategory: rows(byCategory), byOwner: rows(byOwner), largest,
            budget: { bytes: budget.bytes, learned: budget.learned, allowed: gpuSurfacesAllowed() },
        },
    };
}

/** The page's JS heap, where the browser says (Chrome's performance.memory). */
export function jsMemoryReport(): MemoryReport["js"] {
    const memory = (performance as unknown as { memory?: { usedJSHeapSize: number; totalJSHeapSize: number; jsHeapSizeLimit: number } }).memory;
    return memory ? { used: memory.usedJSHeapSize, total: memory.totalJSHeapSize, limit: memory.jsHeapSizeLimit } : null;
}

/** The main thread's Coot module's heap, where a feature has loaded one. */
export function mainWasmReport(): WasmHeapStats | null {
    const module = (globalThis as { CCP4Module?: { get_heap_stats_json?: () => string } }).CCP4Module;
    if (typeof module?.get_heap_stats_json !== "function") return null;
    try {
        return JSON.parse(module.get_heap_stats_json()) as WasmHeapStats;
    } catch {
        return null;
    }
}

/** The Coot worker's heap and in-memory files (CootWorker.ts, shim_get_memory_stats). Waits its turn behind other commands. */
export async function workerMemoryReport(instance: Pick<MoorhenInstance, "commandCentre">): Promise<{ report: WorkerMemoryReport | null; reason?: string }> {
    try {
        const response = await instance.commandCentre.cootCommand({ returnType: "status", command: "shim_get_memory_stats", commandArgs: [] }, false) as
            { data: { result: { status: string; result: WorkerMemoryReport } } };
        if (response.data.result.status !== "Completed" || !response.data.result.result) {
            return { report: null, reason: "the worker did not answer (built before shim_get_memory_stats?)" };
        }
        return { report: response.data.result.result };
    } catch (err) {
        return { report: null, reason: err instanceof Error ? err.message : String(err) };
    }
}

/** Everything but the worker, at once: cheap, for a refresh every second. */
export function localMemoryReport(instance: Pick<MoorhenInstance, "store" | "mapDisplay">): Omit<MemoryReport, "worker" | "workerReason"> {
    const gpu = gpuMemoryReport(instance);
    const deviceMemory = (navigator as unknown as { deviceMemory?: number }).deviceMemory;
    return {
        deviceMemoryGB: typeof deviceMemory === "number" ? deviceMemory : null,
        gpu: gpu.report, gpuReason: gpu.reason, js: jsMemoryReport(), mainWasm: mainWasmReport(),
    };
}

/** Bytes as MB (to the MB from 10 MB, to a tenth below), or KB under 1 MB. */
export const mb = (bytes: number): string => {
    if (bytes === 0) return "0 MB";
    if (bytes < 1024 ** 2) return `${Math.max(1, Math.round(bytes / 1024))} KB`;
    return bytes >= 10 * 1024 ** 2 ? `${Math.round(bytes / 1024 ** 2)} MB` : `${(bytes / 1024 ** 2).toFixed(1)} MB`;
};

/** The report as lines of plain text, sections separated by blank lines: shown in the Dev menu, and copied to paste back. */
export function formatMemoryReport(r: MemoryReport): string[] {
    const lines: string[] = [];
    lines.push(`Computer: ${r.deviceMemoryGB === null ? "memory not reported by this browser" : `at least ${r.deviceMemoryGB} GB (as the browser rounds it)`}`);
    lines.push("");
    lines.push("GPU");
    if (!r.gpu) {
        lines.push(`  ${r.gpuReason ?? "not known"}`);
    } else {
        const g = r.gpu;
        lines.push(`  ${g.adapter}; largest buffer ${mb(g.maxBufferSize)}, storage binding ${mb(g.maxStorageBufferBindingSize)}`);
        lines.push(`  In use: ${mb(g.live)} (${g.buffers.count} buffers ${mb(g.buffers.bytes)}, ${g.textures.count} textures ${mb(g.textures.bytes)})`);
        lines.push(`  Peak: ${mb(g.peak)} since the last surface began; ${mb(g.highest)} this session`);
        lines.push(`  Smooth surfaces made on the GPU within ${mb(g.budget.bytes)} (${g.budget.learned ? "learned from a surface that failed" : "the default guess"})`
            + (g.budget.allowed ? "" : "; none until the page is loaded again (the GPU was lost)"));
        lines.push("  By kind:");
        for (const row of g.byCategory) lines.push(`    ${mb(row.bytes).padStart(8)}  ${row.name} (${row.count})`);
        if (g.byOwner.length) {
            lines.push("  Meshes by molecule and map:");
            for (const row of g.byOwner) lines.push(`    ${mb(row.bytes).padStart(8)}  ${row.name} (${row.count})`);
        }
        lines.push("  Largest:");
        for (const e of g.largest) lines.push(`    ${mb(e.bytes).padStart(8)}  ${e.label}${e.owner ? ` - ${e.owner}` : ""} (${e.kind})`);
    }
    lines.push("");
    lines.push("JavaScript (this page)");
    lines.push(r.js ? `  Heap: ${mb(r.js.used)} used of ${mb(r.js.total)} reserved; limit ${mb(r.js.limit)}` : "  Not reported by this browser (Chrome only)");
    lines.push("");
    lines.push("WebAssembly");
    const heap = (h: WasmHeapStats) => `${mb(h.in_use_bytes)} in use, ${mb(h.free_bytes)} free in the heap; wasm memory grown to ${mb(h.wasm_memory_bytes)} (it never shrinks)`;
    if (r.worker) {
        lines.push(`  Coot worker: ${r.worker.heap ? heap(r.worker.heap) : "heap not reported (wasm built before get_heap_stats_json)"}`);
        lines.push(`  Coot worker files: ${mb(r.worker.memfsBytes)} in ${r.worker.memfsFiles} files (in its JS heap, not the wasm heap)`);
        const dirs = Object.entries(r.worker.memfsByDir).sort((a, b) => b[1] - a[1]).slice(0, 5);
        for (const [dir, bytes] of dirs) lines.push(`    ${mb(bytes).padStart(8)}  ${dir}`);
    } else {
        lines.push(`  Coot worker: ${r.workerReason ?? "asking..."}`);
    }
    lines.push(`  Main thread: ${r.mainWasm ? heap(r.mainWasm) : "no Coot module loaded here"}`);
    return lines;
}
