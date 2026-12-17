import { type Page, expect } from "@playwright/test";
import { startAndGetInstance } from "./helpers";

/**
 * A movie of one surface, solid in its first keyframe and at 80% opacity in its second (as reported: "surface 1
 * disappears in an instant, and then surface 2 fades in"). It is one surface all along, whose opacity goes from
 * one to the other: the picture is never fainter than the second keyframe, nothing is built to play it, and
 * nothing is built to show either keyframe after.
 *
 * With `edgeDense`, the second keyframe's surface is also denser at the edge (it thickens where it is seen
 * edge-on): the one surface the movie plays is then solid, faded and denser at the edge - the picture of a
 * surface at that opacity, not a flat 80%.
 *
 * The same in WebGL (movie-snapshots.spec.ts) and WebGPU (webgpu-movie-opacity.spec.ts): the picture is taken
 * off the screen.
 */
export async function surfaceOpacityMovie(page: Page, edgeDense = false) {
    const moorhen = await startAndGetInstance(page);
    const id = moorhen.elementId;
    await moorhen.loadFiles([{ url: "/tests/test_data/5a3h.pdb", filename: "5a3h.pdb" }]);

    type State = {
        surfaces: { opacity: number; fade: number; same: boolean; edgeDense: boolean }[];
        keyframes: number;
        playing: boolean;
        selected: number | null;
    };
    const state = (): Promise<State> =>
        page.evaluate(async targetId => {
            const host = document.getElementById(targetId) as any;
            const instance = await host.getMoorhenInstance();
            const store = instance.store.getState();
            const molecule = instance.getMoleculeList()[0];
            return {
                surfaces: instance.representation
                    .getList(molecule.uniqueId)
                    .filter((rep: any) => rep.style === "MolecularSurface")
                    .map((rep: any) => ({
                        opacity: rep.nonCustomOpacity,
                        fade: rep.fade ?? 1,
                        same: rep === (window as any).__surface,
                        // As it is drawn
                        edgeDense: rep.buffers.every((buffer: any) => buffer.viewDependentTransparency === rep.viewDependentTransparency)
                            ? rep.viewDependentTransparency
                            : null,
                    })),
                keyframes: store.movie.document.path.keyframes.length,
                playing: store.movie.isPlaying,
                selected: store.movie.selected,
            };
        }, id);

    // A surface alone on black, taken as a keyframe; the same at 80% opacity (what the opacity slider does), taken
    // as a second
    await page.evaluate(async targetId => {
        const host = document.getElementById(targetId) as any;
        const instance = await host.getMoorhenInstance();
        const molecule = instance.getMoleculeList()[0];
        for (const representation of instance.representation.getList(molecule.uniqueId)) {
            await instance.representation.delete(representation.uniqueId);
        }
        instance.sceneSettings.setDrawCrosshairs(false);
        instance.dispatch({ type: "sceneSettings/setBackgroundColor", payload: [0, 0, 0, 1] });
        const uid = await instance.representation.create(molecule.uniqueId, { representationStyle: "MolecularSurface", cid: "//A/10-100" });
        (window as any).__surface = instance.representation.getList(molecule.uniqueId).find((rep: any) => rep.uniqueId === uid);
        instance.dispatch({ type: "globalUI/setShownSidePanel", payload: "movie" });
    }, id);
    const addKeyframe = page.getByRole("button", { name: "Keyframe from current view", exact: true });
    await addKeyframe.click();
    await expect.poll(async () => (await state()).keyframes).toBe(1);
    await page.evaluate(dense => {
        (window as any).__surface.setNonCustomOpacity(0.8);
        if (dense) (window as any).__surface.setViewDependentTransparency(true);
    }, edgeDense);
    await addKeyframe.click();
    await expect.poll(async () => (await state()).keyframes).toBe(2);

    // How much of the middle of the view is lit, as it is on screen (the menus and messages are laid over the rest)
    const box = (await page.locator("canvas").first().boundingBox())!;
    const clip = { x: Math.round(box.x + box.width / 2) - 100, y: Math.round(box.y + box.height / 2) - 100, width: 200, height: 200 };
    const lit = async () => {
        const png = await page.screenshot({ clip });
        return page.evaluate(async base64 => {
            const image = new Image();
            image.src = `data:image/png;base64,${base64}`;
            await image.decode();
            const canvas = document.createElement("canvas");
            canvas.width = image.width;
            canvas.height = image.height;
            const context = canvas.getContext("2d")!;
            context.drawImage(image, 0, 0);
            const pixels = context.getImageData(0, 0, image.width, image.height).data;
            let sum = 0;
            for (let i = 0; i < pixels.length; i += 4) sum += pixels[i] + pixels[i + 1] + pixels[i + 2];
            return sum / (image.width * image.height);
        }, png.toString("base64"));
    };
    /**
     * Once the picture has stopped changing. Each one is of a frame drawn for it: a headless browser asked for a
     * picture of a canvas that has not been drawn since may show the frame before the last (the canvas's other
     * buffer), every second time.
     */
    const litSettled = async () => {
        let last = -1;
        await expect
            .poll(
                async () => {
                    await page.evaluate(async targetId => {
                        const host = document.getElementById(targetId) as any;
                        const instance = await host.getMoorhenInstance();
                        instance.getVideoRecorderRef().current.glRef.current.drawScene();
                        await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
                    }, id);
                    const now = await lit();
                    const steady = now === last && now > 1;
                    last = now;
                    return steady;
                },
                { timeout: 60_000 }
            )
            .toBe(true);
        return last;
    };

    // Each keyframe alone: the one surface, as that keyframe has it - the very one that was on screen
    await page.getByText("Keyframe 2", { exact: true }).click();
    await expect.poll(async () => (await state()).surfaces).toEqual([{ opacity: 0.8, fade: 1, same: true, edgeDense }]);
    const seeThrough = await litSettled();
    await page.getByText("Keyframe 1", { exact: true }).click();
    await expect.poll(async () => (await state()).surfaces).toEqual([{ opacity: 1, fade: 1, same: true, edgeDense: false }]);
    const solid = await litSettled();
    expect(seeThrough, "the surface at 80% is fainter than solid").toBeLessThan(solid * 0.95);
    expect(seeThrough).toBeGreaterThan(solid * 0.2);

    // What the movie plays is the solid surface faded: the same picture as the surface at that opacity, denser
    // at the edge when that one is - and then not the flat 80% a fade alone gives
    const fadedTo80 = async (dense: boolean) => {
        await page.evaluate(dense => {
            (window as any).__surface.setViewDependentTransparency(dense);
            (window as any).__surface.setFade(0.8);
        }, dense);
        const picture = await litSettled();
        await page.evaluate(() => {
            (window as any).__surface.setViewDependentTransparency(false);
            (window as any).__surface.setFade(1);
        });
        return picture;
    };
    const flat = await fadedTo80(false);
    const faded = edgeDense ? await fadedTo80(true) : flat;
    expect(Math.abs(faded - seeThrough), "solid and faded to 80% is the surface at 80%").toBeLessThan(seeThrough * 0.02);
    if (edgeDense) expect(seeThrough, "denser at the edge is not a flat 80%").toBeLessThan(flat * 0.9);
    expect(await litSettled()).toBe(solid);

    // Play, ten seconds from one to the other: a picture off the screen takes a while where the GPU is software
    await page.evaluate(async targetId => {
        const host = document.getElementById(targetId) as any;
        const instance = await host.getMoorhenInstance();
        instance.dispatch({ type: "movie/updateSegment", payload: { index: 0, change: { seconds: 10 } } });
    }, id);
    await page.getByRole("button", { name: "Play", exact: true }).click();
    await expect.poll(async () => (await state()).playing, { timeout: 30_000 }).toBe(true);
    const seen: { before: State; lit: number; after: State }[] = [];
    for (let i = 0; i < 200; i++) {
        const before = await state();
        if (!before.playing) break;
        const now = await lit();
        seen.push({ before, lit: now, after: await state() });
    }
    await expect(page.getByText("Played", { exact: true })).toBeVisible({ timeout: 30_000 });
    const whilePlaying = seen.filter(sample => sample.after.playing);
    console.log(
        `surface solid ${solid.toFixed(1)}, at 80% ${seeThrough.toFixed(1)}${edgeDense ? ` (denser at the edge; flat ${flat.toFixed(1)})` : ""}; while playing: ` +
            whilePlaying.map(sample => `${sample.lit.toFixed(1)} at fade ${sample.before.surfaces[0]?.fade.toFixed(2)}`).join(", ")
    );
    expect(whilePlaying.length).toBeGreaterThan(1);
    expect(
        whilePlaying.every(sample => [sample.before, sample.after].every(at => at.surfaces.length === 1 && at.surfaces[0].same)),
        "one surface all along, the one that was on screen: nothing is built to play"
    ).toBe(true);
    expect(
        whilePlaying.every(sample => [sample.before, sample.after].every(at => at.surfaces[0].fade >= 0.8 && at.surfaces[0].opacity === 1)),
        "it goes from solid to 80%, never below"
    ).toBe(true);
    expect(
        whilePlaying.every(sample => [sample.before, sample.after].every(at => at.surfaces[0].edgeDense === edgeDense)),
        "denser at the edge all along, if the see-through keyframe is"
    ).toBe(true);
    expect(
        whilePlaying.some(sample => sample.before.surfaces[0].fade > 0.82 && sample.before.surfaces[0].fade < 0.98),
        "and was seen on the way"
    ).toBe(true);
    for (const sample of whilePlaying) {
        expect(sample.lit, "the picture is never fainter than the second keyframe").toBeGreaterThan(seeThrough * 0.98);
        expect(sample.lit, "nor brighter than the first").toBeLessThan(solid * 1.02);
    }
    if (edgeDense) {
        // Solid at 90% and denser at the edge is already fainter than a flat 80%: half of the movie is
        const thinned = whilePlaying.filter(sample => sample.before.surfaces[0].fade < 0.9);
        expect(thinned.length, "seen on the way, denser at the edge").toBeGreaterThan(0);
        for (const sample of thinned) expect(sample.lit, "denser at the edge while it plays").toBeLessThan(flat * 0.97);
    }
    const fades = whilePlaying.map(sample => sample.before.surfaces[0].fade);
    expect(fades, "the opacity only goes down").toEqual([...fades].sort((a, b) => b - a));

    // Ended as the second keyframe, alone: the same surface, at 80% of its own and no longer faded
    await expect.poll(async () => (await state()).surfaces).toEqual([{ opacity: 0.8, fade: 1, same: true, edgeDense }]);
    expect((await state()).selected).toBe(1);
    const after = await litSettled();
    expect(Math.abs(after - seeThrough)).toBeLessThan(seeThrough * 0.02);
}
