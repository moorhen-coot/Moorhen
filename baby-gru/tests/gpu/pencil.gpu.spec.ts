import { expect, test } from "@playwright/test";
import type { PencilReport } from "./cases/pencil.case";
import { resultOrSkip, runGpuCase } from "./helpers/gpuPage";

test("the pencil look: tooth on the paper, strokes on what is drawn, the same in snapshots of any size", async ({ page }) => {
    const r = resultOrSkip(await runGpuCase<PencilReport>(page, "pencil.case.ts"));
    // Off, nothing is drawn of it.
    expect(r.offVsNone.differ).toBe(0);
    // The scene is in the middle of the paper.
    expect(r.paper.pixels).toBeGreaterThan(r.pixels * 0.2);
    expect(r.drawn.pixels).toBeGreaterThan(r.pixels * 0.2);
    // The paper's tooth: nearly all of the background a little darker, by 7% at the most (18 levels).
    expect(r.paper.darkened).toBeGreaterThan(r.paper.pixels * 0.9);
    expect(r.paper.darkest).toBeGreaterThanOrEqual(255 - 19);
    // Strokes: the paper shows through a good part of what is drawn, which the tooth alone only darkens.
    expect(r.drawn.lightened).toBeGreaterThan(r.drawn.pixels * 0.1);
    // The same pixels on the canvas as in a snapshot, and tiles join (a few pixels on antialiased
    // edges may differ: see snapshot.gpu.spec.ts).
    expect(r.canvasVsSnapshot.differ).toBe(0);
    expect(r.tiledVsWhole.tiles).toBe(12);
    expect(r.tiledVsWhole.differ).toBeLessThanOrEqual(r.pixels * 0.001);
    // A snapshot twice the canvas has the same pattern, twice the size: averaged down it is the
    // canvas-sized one, where a pattern left at the canvas's size would differ by about the spread.
    expect(r.twice.pixels).toBeGreaterThan(r.pixels * 0.2);
    expect(r.twice.toothSpread).toBeGreaterThan(3);
    expect(r.twice.meanDifference).toBeLessThan(r.twice.toothSpread / 4);
    // A transparent snapshot keeps its alpha.
    expect(r.alphaChanged).toBe(0);
});
