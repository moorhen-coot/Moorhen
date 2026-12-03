import { expect, test } from "@playwright/test";
import { startAndGetInstance } from "./helpers";

/**
 * The Dev menu's Memory section (src/utils/memoryReport.ts) on a real scene: the WebGPU view's meshes
 * counted as their molecule's, the Coot worker answering with its in-memory files (and its heap, where
 * the wasm has get_heap_stats_json), and the text putting it all together.
 */
test("the memory report gives the view's meshes to their molecule, and the Coot worker's memory", async ({ page }) => {
    test.setTimeout(240_000);
    const moorhen = await startAndGetInstance(page);
    await moorhen.loadFiles([{ url: "https://files.rcsb.org/download/1hck.pdb", filename: "1hck.pdb" }]);
    const result = await page.evaluate(async targetId => {
        const host = document.getElementById(targetId) as any;
        const instance = await host.getMoorhenInstance();
        const molecule = instance.getMoleculeList()[0];
        await molecule.show("MolecularSurface");
        // A few frames, for the view to upload the surface.
        for (let i = 0; i < 10; i++) await new Promise(resolve => requestAnimationFrame(resolve));
        const memory = await import("/src/utils/memoryReport.ts");
        const local = memory.localMemoryReport(instance);
        const worker = await memory.workerMemoryReport(instance);
        const text = memory.formatMemoryReport({ ...local, worker: worker.report, workerReason: worker.reason }).join("\n");
        return { gpu: local.gpu, gpuReason: local.gpuReason, worker: worker.report, workerReason: worker.reason, text, name: molecule.name };
    }, moorhen.elementId);
    console.log(result.text);
    expect(result.gpu, result.gpuReason).not.toBeNull();
    const gpu = result.gpu!;
    expect(gpu.live).toBeGreaterThan(1024 ** 2);
    expect(gpu.buffers.bytes + gpu.textures.bytes).toBe(gpu.live);
    const surface = gpu.byOwner.find(row => row.name === `${result.name} MolecularSurface`);
    expect(surface?.bytes, JSON.stringify(gpu.byOwner)).toBeGreaterThan(1024 ** 2);
    expect(gpu.byCategory.find(row => row.name === "Meshes in the view")?.bytes).toBe(gpu.byOwner.reduce((sum, row) => sum + row.bytes, 0));
    expect(result.worker, result.workerReason).not.toBeNull();
    expect(result.worker!.memfsFiles).toBeGreaterThan(0);
    expect(result.text).toContain("GPU\n  ");
    expect(result.text).toContain("Coot worker files:");
});
