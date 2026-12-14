import { type Page, expect, test } from "@playwright/test";
import { startAndGetInstance } from "./helpers";

/**
 * "Keyframes from snapshots" in the movie panel: open it, tick the snapshot of that name, and add. Called as the
 * select it used to be.
 */
const snapshotKeyframes = (page: Page) => ({
    selectOption: async ({ label }: { label: string }) => {
        await page.getByRole("button", { name: "Keyframes from snapshots" }).click();
        // Its label: the box itself is drawn by the label, and is not there to click
        await page.locator(".moorhen__check-list label").filter({ hasText: label }).click();
        await page.getByRole("button", { name: "Add keyframe", exact: true }).click();
    },
});

/**
 * A movie fading a map's representations between keyframes, with the main view drawn by WebGPU and the map
 * contoured on the GPU (src/.roadmaps/movie-snapshots.md, GpuMapLayer).
 *
 * The same movie as the WebGL test (movie-snapshots.spec.ts): three snapshots of one map - a mesh, a surface at
 * twice the level, no map - made into three keyframes, each shown alone when clicked. Here nothing of the map is
 * among the display buffers: the GPU map layer draws it from the records, and is asked each frame how faded each
 * one is. So what is checked is the picture on screen: a part-faded map is fainter than a solid one, and while
 * the movie plays - on its stage, where the map has both representations - the surface is seen fading out, not
 * staying solid until the last keyframe and going all at once.
 *
 * Runs in the chromium-webgpu and firefox-webgpu projects, and skips where there is no WebGPU.
 */

const SELECTOR = "[data-testid=webgpu-main-view]";

type MapState = {
    /** The map's representations, in the store's order */
    representations: { id: string; style: string; visible: boolean; recordFade: number; fade: number; buffers: number }[];
    thumbnails: boolean[];
    playing: boolean;
    drawing: boolean;
    mapsOnGpu: boolean;
    framesDrawn: number;
    mapTriangles: number;
    mapLines: number;
};

const mapState = (page: Page, elementId: string): Promise<MapState> =>
    page.evaluate(async targetId => {
        const host = document.getElementById(targetId) as any;
        const instance = await host.getMoorhenInstance();
        const state = instance.store.getState();
        const map = state.maps.find((item: any) => item.name === "map-1 ");
        const records = Object.values(state.mapRepresentations.representations).filter((record: any) => record.mapUid === map?.uniqueId);
        const view = instance.webGPU.mainView();
        return {
            representations: records.map((record: any) => {
                const drawn = instance.mapDisplay.getRepresentation(record.id);
                return {
                    id: record.id,
                    style: record.style,
                    visible: record.visible,
                    recordFade: record.fade ?? 1,
                    fade: drawn?.fade ?? -1,
                    buffers: drawn?.displayBuffers.length ?? 0,
                };
            }),
            thumbnails: state.movie.document.path.keyframes.map((keyframe: any) => !!keyframe.thumbnail),
            playing: state.movie.isPlaying,
            drawing: view.drawing,
            mapsOnGpu: view.mapsOnGpu,
            framesDrawn: view.framesDrawn,
            mapTriangles: view.lastFrame?.mapTriangles ?? 0,
            mapLines: view.lastFrame?.mapLines ?? 0,
        };
    }, elementId);

/** How much of a picture of the view is lit: the mean of its pixels' red + green + blue */
const litIn = (page: Page, png: Buffer): Promise<number> =>
    page.evaluate(async base64 => {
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

test("a movie fades a map contoured on the GPU between keyframes", async ({ page }) => {
    test.setTimeout(420_000);

    const moorhen = await startAndGetInstance(page);
    const id = moorhen.elementId;
    const pageErrors: string[] = [];
    page.on("pageerror", error => pageErrors.push(String(error)));

    const unavailable = await page.evaluate(async targetId => {
        const host = document.getElementById(targetId) as any;
        return (await host.getMoorhenInstance()).webGPU.deviceUnavailableReason();
    }, id);
    test.skip(unavailable !== null, `No WebGPU: ${unavailable}`);

    await moorhen.loadFiles([{ url: "/tests/test_data/session/map-display.pb", filename: "map-display.pb" }]);
    const state = () => mapState(page, id);
    await expect.poll(async () => (await state()).representations.length, { timeout: 120_000 }).toBe(1);

    // One map as a mesh, nothing else drawn, on black: how much of the picture is lit says how much of it is seen
    const level = await page.evaluate(async targetId => {
        const host = document.getElementById(targetId) as any;
        const instance = await host.getMoorhenInstance();
        const { setMapRepresentation } = await import("/src/store/mapRepresentationsSlice.ts");
        const state = instance.store.getState();
        const map = state.maps.find((item: any) => item.name === "map-1 ");
        let mine: any = null;
        for (const record of Object.values(state.mapRepresentations.representations) as any[]) {
            if (record.mapUid === map.uniqueId && !mine) mine = record;
            else instance.dispatch(setMapRepresentation({ id: record.id, changes: { visible: false } }));
        }
        for (const molecule of instance.getMoleculeList()) {
            for (const representation of instance.representation.getList(molecule.uniqueId)) representation.hide();
        }
        instance.sceneSettings.setDrawCrosshairs(false);
        instance.dispatch({ type: "sceneSettings/setBackgroundColor", payload: [0, 0, 0, 1] });
        (window as any).__mapRecord = mine.id;
        instance.dispatch(setMapRepresentation({ id: mine.id, changes: { visible: true, style: "lines", alpha: { lines: 1, solid: 1 } } }));
        return mine.contourLevel as number;
    }, id);

    // WebGPU draws the view, and the map is its own: contoured on the GPU, no buffer of Coot's
    await expect.poll(async () => (await state()).drawing, { timeout: 60_000 }).toBe(true);
    await expect.poll(async () => (await state()).mapLines, { timeout: 60_000 }).toBeGreaterThan(0);
    let now = await state();
    expect(now.mapsOnGpu).toBe(true);
    expect(now.representations[0].buffers).toBe(0);

    const snapshotAs = (name: string, changes: Record<string, unknown> | null) =>
        page.evaluate(
            async ([targetId, name, changes]) => {
                const host = document.getElementById(targetId as string) as any;
                const instance = await host.getMoorhenInstance();
                const { setMapRepresentation } = await import("/src/store/mapRepresentationsSlice.ts");
                if (changes) instance.dispatch(setMapRepresentation({ id: (window as any).__mapRecord, changes }));
                instance.userScene.takeSnapshot(name);
            },
            [id, name, changes] as const
        );
    await snapshotAs("Mesh", null);
    await snapshotAs("Surface", { style: "solid", contourLevel: level * 2 });
    await snapshotAs("No map", { visible: false });
    await page.evaluate(async targetId => {
        const host = document.getElementById(targetId) as any;
        const instance = await host.getMoorhenInstance();
        instance.dispatch({ type: "globalUI/setShownSidePanel", payload: "movie" });
        instance.dispatch({ type: "movie/updateMovieOutput", payload: { width: 320, height: 240, fps: 10 } });
    }, id);

    const fromSnapshot = snapshotKeyframes(page);
    for (const [count, label] of [
        [1, "Mesh"],
        [2, "Surface"],
        [3, "No map"],
    ] as const) {
        await fromSnapshot.selectOption({ label });
        await expect.poll(async () => (await state()).thumbnails, { timeout: 60_000 }).toEqual(Array(count).fill(true));
    }

    // The last keyframe is shown, alone: the map's one representation, as that snapshot has it - hidden
    await expect
        .poll(async () => (await state()).representations.map(representation => [representation.style, representation.visible]), {
            timeout: 60_000,
        })
        .toEqual([["solid", false]]);

    // The middle of the view as it is on screen, where the map is: the menus, messages and labels laid over the
    // rest of it are not the scene's
    const box = (await page.locator(SELECTOR).boundingBox())!;
    const clip = { x: Math.round(box.x + box.width / 2) - 120, y: Math.round(box.y + box.height / 2) - 120, width: 240, height: 240 };
    const picture = () => page.screenshot({ clip });

    /** The view as it is on screen once the frames asked for are drawn and the map's contours have stopped changing */
    const shot = async () => {
        let last = "";
        await expect
            .poll(
                async () => {
                    await page.evaluate(async targetId => {
                        const host = document.getElementById(targetId) as any;
                        const instance = await host.getMoorhenInstance();
                        instance.getVideoRecorderRef().current.glRef.current.drawScene();
                        await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
                    }, id);
                    const { mapTriangles, mapLines } = await state();
                    const steady = `${mapTriangles}/${mapLines}` === last;
                    last = `${mapTriangles}/${mapLines}`;
                    return steady;
                },
                { timeout: 60_000 }
            )
            .toBe(true);
        return picture();
    };
    const lit = async () => litIn(page, await shot());
    /** Fade the one representation shown, as a movie does */
    const setFade = (fade: number) =>
        page.evaluate(
            async ([targetId, fade]) => {
                const host = document.getElementById(targetId as string) as any;
                const instance = await host.getMoorhenInstance();
                const state = instance.store.getState();
                const map = state.maps.find((item: any) => item.name === "map-1 ");
                const record: any = Object.values(state.mapRepresentations.representations).find(
                    (item: any) => item.mapUid === map.uniqueId
                );
                instance.mapDisplay.getRepresentation(record.id).setFade(fade);
            },
            [id, fade] as const
        );

    // Each keyframe shown alone has the one representation it shows, and nothing of the others. Its fade is seen,
    // for the mesh as for the surface: the more faded, the less is lit. Not in proportion - what is see-through
    // shows what is behind it - but each step by a clear margin.
    const nothing = await lit();
    const solidOf: Record<string, number> = {};
    for (const [keyframe, style, name] of [
        [2, "solid", "surface"],
        [1, "lines", "mesh"],
    ] as const) {
        await page.getByText(`Keyframe ${keyframe}`, { exact: true }).click();
        await expect
            .poll(async () =>
                (await state()).representations.map(representation => [representation.style, representation.visible, representation.fade])
            )
            .toEqual([[style, true, 1]]);
        await expect.poll(async () => (await lit()) - nothing, { timeout: 60_000 }).toBeGreaterThan(0.5);
        const seenAt: number[] = [];
        for (const fade of [1, 0.5, 0.2]) {
            await setFade(fade);
            seenAt.push((await lit()) - nothing);
        }
        const [solid, half, faint] = seenAt;
        console.log(
            `GPU map ${name}: lit ${seenAt.map(value => value.toFixed(2)).join(", ")} at fades 1, 0.5, 0.2 (over ${nothing.toFixed(2)})`
        );
        expect(solid, `the ${name} is seen`).toBeGreaterThan(0.5);
        expect(half, `the ${name} half faded is fainter`).toBeLessThan(solid * 0.95);
        expect(faint, `the ${name} at a fifth is fainter still`).toBeLessThan(half * 0.9);
        expect(faint, `and still seen`).toBeGreaterThan(solid * 0.05);
        solidOf[name] = solid;
    }

    // Showing the keyframe again puts it back as it is: the mesh, solid
    await page.getByText("Keyframe 1", { exact: true }).click();
    await expect.poll(async () => (await state()).representations.map(representation => representation.fade)).toEqual([1]);

    // Play, slowly enough to take pictures on the way: the mesh fades into the surface, then the surface out
    await page.evaluate(async targetId => {
        const host = document.getElementById(targetId) as any;
        const instance = await host.getMoorhenInstance();
        instance.dispatch({ type: "movie/updateSegment", payload: { index: 0, change: { seconds: 4 } } });
        instance.dispatch({ type: "movie/updateSegment", payload: { index: 1, change: { seconds: 4 } } });
    }, id);
    // The stage is built first: the map with both representations, contoured all along
    await page.getByRole("button", { name: "Play", exact: true }).click();
    await expect.poll(async () => (await state()).playing, { timeout: 30_000 }).toBe(true);
    const taken: { before: MapState; png: Buffer; after: MapState }[] = [];
    for (let i = 0; i < 200; i++) {
        const before = await state();
        if (!before.playing) break;
        const png = await picture();
        taken.push({ before, png, after: await state() });
    }
    await expect(page.getByText("Played", { exact: true })).toBeVisible({ timeout: 30_000 });

    expect(
        taken.every(({ before }) => before.representations.map(representation => representation.style).join() === "lines,solid"),
        "the stage has the mesh and the surface all along"
    ).toBe(true);
    const fadesOf = (sample: MapState) => sample.representations.map(representation => representation.fade);
    const partFaded = (fade: number) => fade > 0.1 && fade < 0.9;
    expect(
        taken.some(({ before }) => fadesOf(before).every(partFaded)),
        "the mesh and the surface were both part faded at once"
    ).toBe(true);
    // Pictures taken while the surface alone was fading out: the mesh gone, the surface part faded before and after
    const fadingOut = taken.filter(({ before, after }) =>
        [before, after].every(sample => fadesOf(sample)[0] === 0 && partFaded(fadesOf(sample)[1]))
    );
    expect(fadingOut.length, "pictures were taken while the surface faded out").toBeGreaterThan(0);
    for (const { before, png, after } of fadingOut) {
        const seen = (await litIn(page, png)) - nothing;
        const fades = `${fadesOf(before)[1].toFixed(2)} to ${fadesOf(after)[1].toFixed(2)}`;
        console.log(`GPU map surface fading out: lit ${seen.toFixed(2)} at fade ${fades} (solid ${solidOf.surface.toFixed(2)})`);
        expect(seen, `the surface at fade ${fades} is fainter than solid`).toBeLessThan(solidOf.surface * 0.95);
        expect(seen, `the surface at fade ${fades} is still seen`).toBeGreaterThan(solidOf.surface * 0.02);
    }

    // The movie ended on its last keyframe, which is shown alone again: the map's one representation, hidden
    now = await state();
    expect(now.representations.map(representation => [representation.style, representation.visible])).toEqual([["solid", false]]);
    expect((await lit()) - nothing).toBeLessThan(solidOf.surface * 0.02);
    expect(pageErrors).toEqual([]);
});
