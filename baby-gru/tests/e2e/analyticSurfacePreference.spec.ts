import { expect, test } from "@playwright/test";
import { startAndGetInstance } from "./helpers";

/**
 * The "Molecular surfaces" preference (generalStates.useAnalyticSurface, off by default, with
 * useSmoothSurface): changing it redraws the surfaces on screen (StoreSync "surface kind") as Moorhen's
 * analytic surface (utils/analyticSurface) when on, and as whatever the smooth surface preference says
 * when off - the smooth surface, or Coot's.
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
        const until = async (wanted: string) => {
            for (let i = 0; i < 600 && representation.surfaceKind !== wanted; i++) await new Promise(resolve => setTimeout(resolve, 100));
            return representation.surfaceKind;
        };
        instance.store.dispatch({ type: "generalStates/setUseAnalyticSurface", payload: false });
        const smooth = await until("smooth");
        // The third choice of the "Molecular surfaces" select: neither, which is Coot's (MoleculesToTriangles)
        instance.store.dispatch({ type: "generalStates/setUseSmoothSurface", payload: false });
        const coot = await until("m2t");
        // and from Coot's straight to the analytic one, the smooth preference still off
        instance.store.dispatch({ type: "generalStates/setUseAnalyticSurface", payload: true });
        const again = await until("analytic");
        return { smooth, coot, again };
    }, moorhen.elementId);
    expect(back).toEqual({ smooth: "smooth", coot: "m2t", again: "analytic" });
});

/**
 * The preference as the user has it: Preferences' "Molecular surfaces" select (SurfaceKindPreference), one choice of
 * three. Each choice redraws the surface on screen as that kind.
 */
test("the molecular surfaces select in Preferences switches the surfaces on screen", async ({ page }) => {
    test.setTimeout(240_000);
    const moorhen = await startAndGetInstance(page);
    await moorhen.loadFiles([{ url: "/tests/test_data/5a3h.pdb", filename: "5a3h.pdb" }]);
    const drawn = () =>
        page.evaluate(async targetId => {
            const host = document.getElementById(targetId) as any;
            const instance = await host.getMoorhenInstance();
            const molecule = instance.getMoleculeList()[0];
            if (!molecule.representations.some((r: any) => r.style === "MolecularSurface")) await molecule.show("MolecularSurface");
            return molecule.representations.find((r: any) => r.style === "MolecularSurface").surfaceKind;
        }, moorhen.elementId);
    expect(await drawn()).toBe("smooth");

    await page.getByText("Preferences", { exact: true }).first().click();
    const select = page.getByLabel("Molecular surfaces");
    await select.scrollIntoViewIfNeeded();
    await expect(select).toBeVisible();
    expect(await select.locator("option").allTextContents()).toEqual(["Exact (analytic)", "Smooth", "Coot (MoleculesToTriangles)"]);
    expect(await select.inputValue()).toBe("smooth");

    for (const kind of ["analytic", "m2t", "smooth", "analytic"]) {
        await select.selectOption(kind);
        await expect.poll(drawn, { timeout: 60_000 }).toBe(kind);
        expect(await select.inputValue()).toBe(kind);
    }
});
