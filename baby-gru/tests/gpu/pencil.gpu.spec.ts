import { expect, test } from "@playwright/test";
import type { PencilReport } from "./cases/pencil.case";
import { resultOrSkip, runGpuCase } from "./helpers/gpuPage";

test("the pencil look: strokes on every surface following the light and the model, transparent ones too, the same in snapshots of any size", async ({
    page,
}) => {
    const r = resultOrSkip(await runGpuCase<PencilReport>(page, "pencil.case.ts"));
    // Off, nothing is drawn of it.
    expect(r.offVsNone.differ).toBe(0);
    // The scene is in the middle of the paper.
    expect(r.paper.pixels).toBeGreaterThan(r.pixels * 0.2);
    expect(r.drawn.pixels).toBeGreaterThan(r.pixels * 0.2);
    // The background is left as it is, and the paper shows through a good part of what is drawn.
    expect(r.paper.changed).toBe(0);
    expect(r.drawn.lightened).toBeGreaterThan(r.drawn.pixels * 0.1);
    // The same pixels on the canvas as in a snapshot, and tiles join (a few pixels on antialiased
    // edges may differ: see snapshot.gpu.spec.ts).
    expect(r.canvasVsSnapshot.differ).toBe(0);
    expect(r.tiledVsWhole.tiles).toBe(12);
    expect(r.tiledVsWhole.differ).toBeLessThanOrEqual(r.pixels * 0.001);
    // A transparent snapshot keeps its alpha: exactly with the strokes on the screen; on the model,
    // but for a silhouette pixel or two (a sample given to the back face at the same depth).
    expect(r.alphaChanged.onScreen.pixels).toBe(0);
    expect(r.alphaChanged.onModel.pixels).toBeLessThanOrEqual(r.pixels * 0.0005);
    // Shading: the strokes darken the side of a ball that is turned from the light - the same side
    // the scene's own diffuse light leaves dark, whichever side that is - with or without anything
    // else asking for a g-buffer; without shading the picture is the same wherever the light is, and
    // its sides differ only as far as the strokes on them happen to.
    expect(r.sides.drawn).toBeGreaterThan(r.pixels * 0.05);
    expect(Math.sign(r.sides.lit.left)).toBe(-Math.sign(r.sides.lit.right));
    for (const shaded of [r.sides.shaded, r.sides.shadedAlone]) {
        expect(Math.sign(shaded.left)).toBe(Math.sign(r.sides.lit.left));
        expect(Math.sign(shaded.right)).toBe(Math.sign(r.sides.lit.right));
        expect(Math.abs(shaded.left)).toBeGreaterThan(30);
        expect(Math.abs(shaded.right)).toBeGreaterThan(30);
    }
    expect(Math.abs(r.sides.unshaded.left - r.sides.unshaded.right)).toBeLessThan(0.5);
    expect(Math.abs(r.sides.unshaded.left)).toBeLessThan(8);
    // A textured mesh under the pencil is the picture the same colours make untextured, as near as
    // it is without the pencil (surfaceTextures.gpu.spec.ts), and the pencil is drawn over it.
    expect(r.textured.compared).toBe(16);
    expect(r.textured.plain).toBeLessThanOrEqual(2);
    expect(r.textured.worst).toBeLessThanOrEqual(2);
    expect(r.textured.pencilChanged).toBeGreaterThan(20);
    // Strokes on the model go with it: moved sideways, the picture is the one before moved as far,
    // and turned until half as wide, the one before squeezed to half - which takes the right depth
    // under every pixel. Strokes on the screen stay where they are whatever the model does. Either
    // way a snapshot twice the canvas has the same strokes, twice the size.
    expect(r.anchored.onModel.moved.follows).toBeGreaterThan(0.97);
    expect(r.anchored.onModel.moved.stays).toBeLessThan(0.4);
    expect(r.anchored.onModel.turned).toBeGreaterThan(0.9);
    expect(r.anchored.onScreen.moved.stays).toBeGreaterThan(0.99);
    expect(r.anchored.onScreen.moved.follows).toBeLessThan(0.3);
    expect(r.anchored.onScreen.turned).toBeLessThan(0.4);
    expect(r.anchored.onModel.twice).toBeGreaterThan(0.95);
    expect(r.anchored.onScreen.twice).toBeGreaterThan(0.95);
    // A transparent surface, peeled or blended: over the background alone it has strokes of its own,
    // and over an opaque surface the picture is its own with the other's - strokes included - showing
    // through, to the rounding of the pictures compared.
    for (const t of [r.transparency.peeled, r.transparency.blended]) {
        expect(t.overlap).toBeGreaterThan(2000);
        expect(t.alone).toBeGreaterThan(2000);
        expect(t.own).toBeGreaterThan(20);
        expect(t.through).toBeGreaterThan(5);
        expect(t.worstError).toBeLessThanOrEqual(4);
    }
    // Sphere impostors are pencilled too; a line only when the strokes are on the screen.
    expect(r.spheres.drawn).toBeGreaterThan(5000);
    expect(r.spheres.lightened).toBeGreaterThan(r.spheres.drawn * 0.1);
    expect(r.line.drawn).toBeGreaterThan(500);
    expect(r.line.onScreen).toBeGreaterThan(r.line.drawn * 0.2);
    expect(r.line.onModel).toBe(0);
});
