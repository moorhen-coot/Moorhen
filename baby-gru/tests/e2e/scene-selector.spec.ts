import { expect, test } from "@playwright/test";
import { startAndGetInstance } from "./helpers";

/**
 * The scene selector's snapshot rows: the target button goes to a snapshot's view (its camera alone) and
 * leaves the scene shown as it is.
 */
test.describe("the scene selector", () => {
    test.beforeEach(({ browserName }) => {
        test.skip(browserName !== "chromium", "The scene selector is browser independent; run once");
    });

    test("goes to a snapshot's view without changing scene", async ({ page }) => {
        test.setTimeout(120_000);
        const moorhen = await startAndGetInstance(page);
        await moorhen.loadFiles([{ url: "/tests/test_data/5a3h.pdb", filename: "5a3h.pdb" }]);

        const state = () =>
            page.evaluate(async targetId => {
                const instance = await (document.getElementById(targetId) as any).getMoorhenInstance();
                const { sceneSettings, glRef, userScenes, molecules } = instance.store.getState();
                return {
                    origin: sceneSettings.origin.map((value: number) => Math.round(value * 1000) / 1000),
                    zoom: Math.round(sceneSettings.zoom * 1000) / 1000,
                    quat: Array.from(glRef.quat as ArrayLike<number>).map(value => Math.round(value * 1000) / 1000),
                    scene: userScenes.selectedScene,
                    representations: molecules.customRepresentations.map((rep: { style: string }) => rep.style).sort(),
                };
            }, moorhen.elementId);

        // A snapshot of a view; then another scene, with spheres the snapshot does not have, seen from elsewhere
        await page.evaluate(async targetId => {
            const instance = await (document.getElementById(targetId) as any).getMoorhenInstance();
            const view = (origin: number[], zoom: number, quat: number[]) => {
                instance.dispatch({ type: "sceneSettings/setOrigin", payload: origin });
                instance.dispatch({ type: "sceneSettings/setZoom", payload: zoom });
                instance.dispatch({ type: "glRef/setQuat", payload: quat });
            };
            view([-10, -20, -30], 0.4, [0, 1, 0, 0]);
            instance.userScene.takeSnapshot("There");
            await instance.userScene.select("Model Building");
            const molecule = instance.getMoleculeList()[0];
            await instance.representation.create(molecule.uniqueId, { representationStyle: "VdwSpheres", cid: "//A/10-20" });
            view([5, 5, 5], 2, [0, 0, 0, 1]);
        }, moorhen.elementId);
        const elsewhere = await state();
        expect([elsewhere.scene, elsewhere.zoom]).toEqual(["Model Building", 2]);
        expect(elsewhere.representations).toContain("VdwSpheres");

        await page.getByRole("button", { name: /^Scene selector, showing/ }).click();
        await page.getByRole("button", { name: 'Go to the view of snapshot "There", without changing scene' }).click();

        // The camera goes there (it eases to it); the scene and what it shows stay
        await expect.poll(async () => (await state()).zoom).toBe(0.4);
        await expect
            .poll(async () => {
                const { origin, quat } = await state();
                return [origin, quat.map(Math.abs)];
            })
            .toEqual([
                [-10, -20, -30],
                [0, 1, 0, 0],
            ]);
        const after = await state();
        expect([after.scene, after.representations]).toEqual(["Model Building", elsewhere.representations]);
        // The selector stays open, to go from view to view
        await expect(page.getByRole("dialog", { name: "Scenes" })).toBeVisible();
    });
});
