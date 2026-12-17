import { expect, test } from "@playwright/test";
import { startAndGetInstance } from "./helpers";

/**
 * The "Use exact (analytic) molecular surfaces" preference (generalStates.useAnalyticSurface, off by
 * default): changing it redraws the surfaces on screen (StoreSync "surface kind") as Moorhen's analytic
 * surface (utils/analyticSurface) when on, and as whatever the smooth surface preference says when off.
 * It is made from the atoms, as the smooth one is, so it keeps smoothColouring to be recoloured from.
 */
test("the analytic surface preference switches the surfaces on screen", async ({ page }) => {
    test.setTimeout(180_000);
    const moorhen = await startAndGetInstance(page);
    await moorhen.loadFiles([{ url: "/tests/test_data/5a3h.pdb", filename: "5a3h.pdb" }]);

    const result = await page.evaluate(async targetId => {
        const host = document.getElementById(targetId) as any;
        const instance = await host.getMoorhenInstance();
        const molecule = instance.getMoleculeList()[0];
        await molecule.show("MolecularSurface");
        const representation = molecule.representations.find((r: any) => r.style === "MolecularSurface");
        // Waits for the store sync's redraw: the surface's kind changes when it is done.
        const until = async (wanted: string) => {
            for (let i = 0; i < 600 && representation.surfaceKind !== wanted; i++) await new Promise(resolve => setTimeout(resolve, 100));
            return representation.surfaceKind;
        };
        const byDefault = representation.surfaceKind;
        instance.store.dispatch({ type: "generalStates/setUseAnalyticSurface", payload: true });
        const on = await until("analytic");
        const recolourable = representation.smoothColouring !== null;
        const triangles = representation.smoothColouring ? representation.smoothColouring.indices.length / 3 : 0;
        return { byDefault, on, recolourable, triangles };
    }, moorhen.elementId);

    console.log(`analytic surface: ${JSON.stringify(result)}`);
    expect(result.byDefault).toBe("smooth");
    expect(result.on).toBe("analytic");
    expect(result.recolourable).toBe(true);
    expect(result.triangles).toBeGreaterThan(50_000);

    const back = await page.evaluate(async targetId => {
        const host = document.getElementById(targetId) as any;
        const instance = await host.getMoorhenInstance();
        const representation = instance.getMoleculeList()[0].representations.find((r: any) => r.style === "MolecularSurface");
        instance.store.dispatch({ type: "generalStates/setUseAnalyticSurface", payload: false });
        for (let i = 0; i < 600 && representation.surfaceKind !== "smooth"; i++) await new Promise(resolve => setTimeout(resolve, 100));
        return representation.surfaceKind;
    }, moorhen.elementId);
    expect(back).toBe("smooth");
});
