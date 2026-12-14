import { type Page, expect, test } from "@playwright/test";
import { startAndGetInstance } from "./helpers";
import { surfaceOpacityMovie } from "./movieOpacityCase";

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
 * A movie whose keyframes are snapshots (src/.roadmaps/movie-snapshots.md).
 *
 * Two snapshots of one scene: as loaded on a black background, then with spheres on a residue on a
 * white one. Made into two keyframes from the movie panel. A keyframe is shown alone: the first
 * without the spheres, which are not in the scene then. Played, the movie builds its stage - the
 * spheres, not seen - fades them in, takes the background from one colour to the other, and ends
 * as the second keyframe, alone again.
 */

type MovieState = {
    selectedScene: string;
    keyframes: number;
    hasLooks: boolean[];
    thumbnails: boolean[];
    spheresFade: number | null;
    spheresCount: number;
    storeBackground: number[];
    rendererBackground: number[];
    shadows: boolean;
    /** The representations of the first molecule in the scene shown */
    stageSize: number;
    playing: boolean;
    selectedKeyframe: number | null;
    /** The representations each keyframe's look has, null for a keyframe without one */
    lookSizes: (number | null)[];
    scenes: string[];
    snapshots: number;
};

const movieState = (page: Page, elementId: string): Promise<MovieState> =>
    page.evaluate(async targetId => {
        const host = document.getElementById(targetId) as any;
        const instance = await host.getMoorhenInstance();
        const state = instance.store.getState();
        const molecule = instance.getMoleculeList()[0];
        const spheres = instance.representation.getList(molecule.uniqueId).filter((rep: any) => rep.style === "VdwSpheres");
        const gl = instance.getVideoRecorderRef().current.glRef.current;
        return {
            selectedScene: state.userScenes.selectedScene,
            keyframes: state.movie.document.path.keyframes.length,
            hasLooks: state.movie.document.path.keyframes.map((keyframe: any) => !!keyframe.look),
            thumbnails: state.movie.document.path.keyframes.map((keyframe: any) => !!keyframe.thumbnail),
            spheresFade: spheres[0]?.fade ?? null,
            spheresCount: spheres.length,
            storeBackground: [...state.sceneSettings.backgroundColor],
            rendererBackground: Array.from(gl.background_colour as ArrayLike<number>),
            shadows: state.sceneSettings.doShadow,
            stageSize: instance.representation.getList(molecule.uniqueId).length,
            playing: state.movie.isPlaying,
            selectedKeyframe: state.movie.selected,
            lookSizes: state.movie.document.path.keyframes.map((keyframe: any) => keyframe.look?.sections.representations.length ?? null),
            scenes: state.userScenes.scenes.map((scene: any) => scene.id),
            snapshots: state.userScenes.snapshots.length,
        };
    }, elementId);

/**
 * Take away the pause a keyframe made from a snapshot is given (SNAPSHOT_KEYFRAME_PAUSE), for a test that counts
 * the frames or the seconds of what happens between keyframes.
 */
const clearPauses = (page: Page, elementId: string): Promise<void> =>
    page.evaluate(async targetId => {
        const instance = await (document.getElementById(targetId) as any).getMoorhenInstance();
        instance.store.getState().movie.document.path.keyframes.forEach((keyframe: any, index: number) => {
            if (keyframe.pause === undefined) return;
            const { pause: _pause, ...rest } = keyframe;
            instance.dispatch({ type: "movie/updateKeyframe", payload: { index, keyframe: rest } });
        });
    }, elementId);

test.describe("a movie with keyframes from snapshots", () => {
    test("shows a keyframe alone, builds its stage to play, fades in what the second adds, and ends as the second alone", async ({
        page,
    }) => {
        test.setTimeout(240_000);

        const moorhen = await startAndGetInstance(page);
        await moorhen.loadFiles([{ url: "/tests/test_data/5a3h.pdb", filename: "5a3h.pdb" }]);

        // Two snapshots, and the movie panel
        await page.evaluate(async targetId => {
            const host = document.getElementById(targetId) as any;
            const instance = await host.getMoorhenInstance();
            const molecule = instance.getMoleculeList()[0];
            instance.dispatch({ type: "sceneSettings/setBackgroundColor", payload: [0, 0, 0, 1] });
            instance.userScene.takeSnapshot("Plain");
            await instance.representation.create(molecule.uniqueId, { representationStyle: "VdwSpheres", cid: "//A/10-20" });
            instance.dispatch({ type: "sceneSettings/setBackgroundColor", payload: [1, 1, 1, 1] });
            // A mode: nothing lies between off and on, so it changes on arriving at the keyframe
            instance.dispatch({ type: "sceneSettings/setDoShadow", payload: true });
            instance.userScene.takeSnapshot("Spheres");
            instance.dispatch({ type: "globalUI/setShownSidePanel", payload: "movie" });
        }, moorhen.elementId);

        const fromSnapshot = snapshotKeyframes(page);
        await expect(page.getByRole("button", { name: "Keyframes from snapshots" })).toBeVisible();

        // The first keyframe: the movie scene shows it, as the first snapshot
        await fromSnapshot.selectOption({ label: "Plain" });
        await expect.poll(async () => (await movieState(page, moorhen.elementId)).selectedScene).toBe("movie");
        await expect.poll(async () => (await movieState(page, moorhen.elementId)).thumbnails).toEqual([true]);
        let state = await movieState(page, moorhen.elementId);
        expect(state.hasLooks).toEqual([true]);
        expect(state.spheresCount, "the first snapshot has no spheres").toBe(0);
        expect(state.storeBackground.slice(0, 3)).toEqual([0, 0, 0]);
        const plainSize = state.stageSize;

        // The second: the screen is the second snapshot
        await fromSnapshot.selectOption({ label: "Spheres" });
        await expect.poll(async () => (await movieState(page, moorhen.elementId)).thumbnails).toEqual([true, true]);
        state = await movieState(page, moorhen.elementId);
        expect(state.spheresCount).toBe(1);
        expect(state.spheresFade).toBe(1);
        expect(state.stageSize).toBe(plainSize + 1);
        expect(state.storeBackground.slice(0, 3)).toEqual([1, 1, 1]);

        // Back to the first keyframe: it is shown alone, the spheres are not there
        await page.getByText("Keyframe 1", { exact: true }).click();
        await expect.poll(async () => (await movieState(page, moorhen.elementId)).spheresCount).toBe(0);
        state = await movieState(page, moorhen.elementId);
        expect(state.stageSize, "only what the first keyframe shows is in the scene").toBe(plainSize);
        expect(state.storeBackground.slice(0, 3)).toEqual([0, 0, 0]);
        expect(state.shadows, "the first keyframe's look has no shadows").toBe(false);
        expect(state.selectedScene).toBe("movie");

        // Play: three seconds from the first to the second. The stage is built first: the spheres, not seen.
        await page.getByRole("button", { name: "Play", exact: true }).click();
        await expect.poll(async () => (await movieState(page, moorhen.elementId)).playing, { timeout: 30_000 }).toBe(true);

        // On the way: the spheres part faded in, the renderer's background between the two, and the
        // store's still the first keyframe's - it is told on arriving
        const onTheWay: MovieState[] = [];
        for (let i = 0; i < 40; i++) {
            const sample = await movieState(page, moorhen.elementId);
            if (!sample.playing) break;
            onTheWay.push(sample);
            await page.waitForTimeout(100);
        }
        const partWay = onTheWay.filter(sample => sample.spheresFade > 0.05 && sample.spheresFade < 0.95);
        expect(partWay.length, "the spheres were seen part faded while the movie played").toBeGreaterThan(0);
        expect(
            partWay.every(sample => sample.rendererBackground[0] > 0 && sample.rendererBackground[0] < 1),
            "the background is between the two colours while the spheres are"
        ).toBe(true);
        expect(
            partWay.every(sample => sample.storeBackground[0] === 0),
            "the store keeps the first keyframe's background on the way"
        ).toBe(true);
        expect(
            partWay.every(sample => !sample.shadows),
            "shadows stay off on the way: they are cut to on arriving"
        ).toBe(true);
        expect(
            onTheWay.every(sample => sample.spheresCount === 1 && sample.stageSize === plainSize + 1),
            "nothing is built while the movie plays"
        ).toBe(true);

        // At the end: the second keyframe, alone and selected, store and renderer agreeing
        await expect(page.getByText("Played", { exact: true })).toBeVisible({ timeout: 20_000 });
        state = await movieState(page, moorhen.elementId);
        expect(state.playing).toBe(false);
        expect(state.spheresFade).toBe(1);
        expect(state.storeBackground.slice(0, 3)).toEqual([1, 1, 1]);
        expect(state.rendererBackground.slice(0, 3)).toEqual([1, 1, 1]);
        expect(state.shadows, "the second keyframe's shadows are on once it is reached").toBe(true);
        expect(state.selectedScene).toBe("movie");
        expect(state.selectedKeyframe).toBe(1);
        expect(state.stageSize).toBe(plainSize + 1);

        // A change made on screen is the screen's: showing the keyframe again puts the keyframe back
        const removeSpheres = () =>
            page.evaluate(async targetId => {
                const host = document.getElementById(targetId) as any;
                const instance = await host.getMoorhenInstance();
                const molecule = instance.getMoleculeList()[0];
                const spheres = instance.representation.getList(molecule.uniqueId).find((rep: any) => rep.style === "VdwSpheres");
                await instance.representation.delete(spheres.uniqueId);
            }, moorhen.elementId);
        await removeSpheres();
        expect((await movieState(page, moorhen.elementId)).spheresCount).toBe(0);
        await page.getByText("Keyframe 2", { exact: true }).click();
        await expect.poll(async () => (await movieState(page, moorhen.elementId)).spheresCount).toBe(1);

        // "Update" puts what is shown in the keyframe: the second loses its spheres, and is no longer the snapshot
        await expect(page.getByText("From snapshot: Spheres")).toBeVisible();
        await removeSpheres();
        await page.getByRole("button", { name: "Update", exact: true }).nth(1).click();
        await expect.poll(async () => (await movieState(page, moorhen.elementId)).lookSizes).toEqual([plainSize, plainSize]);
        await expect(page.getByText("From snapshot: Spheres")).toHaveCount(0);
        await expect(page.getByText("From snapshot: Plain")).toBeVisible();
        await page.getByText("Keyframe 1", { exact: true }).click();
        await page.getByText("Keyframe 2", { exact: true }).click();
        await expect.poll(async () => (await movieState(page, moorhen.elementId)).selectedKeyframe).toBe(1);
        state = await movieState(page, moorhen.elementId);
        expect(state.spheresCount, "the updated keyframe has no spheres").toBe(0);
        expect(state.shadows, "and still its shadows").toBe(true);
    });

    test("keyframes added from the screen hold all that is shown, from any scene, and are shown alone", async ({ page }) => {
        test.setTimeout(240_000);

        const moorhen = await startAndGetInstance(page);
        await moorhen.loadFiles([{ url: "/tests/test_data/5a3h.pdb", filename: "5a3h.pdb" }]);
        await page.evaluate(async targetId => {
            const host = document.getElementById(targetId) as any;
            const instance = await host.getMoorhenInstance();
            instance.dispatch({ type: "globalUI/setShownSidePanel", payload: "movie" });
        }, moorhen.elementId);
        const addSpheres = () =>
            page.evaluate(async targetId => {
                const host = document.getElementById(targetId) as any;
                const instance = await host.getMoorhenInstance();
                const molecule = instance.getMoleculeList()[0];
                await instance.representation.create(molecule.uniqueId, { representationStyle: "VdwSpheres", cid: "//A/10-20" });
            }, moorhen.elementId);

        // Two keyframes taken where the user is: nothing is switched to, each holds what was shown
        let state = await movieState(page, moorhen.elementId);
        const scene = state.selectedScene;
        const plainSize = state.stageSize;
        expect(scene).not.toBe("movie");
        const addKeyframe = page.getByRole("button", { name: "Keyframe from current view", exact: true });
        await addKeyframe.click();
        await expect.poll(async () => (await movieState(page, moorhen.elementId)).keyframes).toBe(1);
        await addSpheres();
        await addKeyframe.click();
        await expect.poll(async () => (await movieState(page, moorhen.elementId)).keyframes).toBe(2);
        state = await movieState(page, moorhen.elementId);
        expect(state.selectedScene, "adding a keyframe does not change scene").toBe(scene);
        expect(state.lookSizes).toEqual([plainSize, plainSize + 1]);
        expect(state.thumbnails).toEqual([true, true]);
        expect(state.scenes, "there is no movie scene until a keyframe is shown").not.toContain("movie");

        // Showing the first: the movie scene, with that keyframe and nothing of the second
        await page.getByText("Keyframe 1", { exact: true }).click();
        await expect.poll(async () => (await movieState(page, moorhen.elementId)).selectedScene).toBe("movie");
        await expect.poll(async () => (await movieState(page, moorhen.elementId)).spheresCount).toBe(0);
        expect((await movieState(page, moorhen.elementId)).stageSize).toBe(plainSize);
        expect((await movieState(page, moorhen.elementId)).snapshots, "a keyframe is not in the snapshot list").toBe(0);

        // Play: the spheres fade in, and the movie ends as the second keyframe, alone
        await page.getByRole("button", { name: "Play", exact: true }).click();
        await expect.poll(async () => (await movieState(page, moorhen.elementId)).playing, { timeout: 30_000 }).toBe(true);
        const fades: number[] = [];
        for (let i = 0; i < 40; i++) {
            const sample = await movieState(page, moorhen.elementId);
            if (!sample.playing) break;
            fades.push(sample.spheresFade ?? -1);
            await page.waitForTimeout(100);
        }
        expect(
            fades.some(fade => fade > 0.05 && fade < 0.95),
            "the spheres were seen part faded"
        ).toBe(true);
        await expect(page.getByText("Played", { exact: true })).toBeVisible({ timeout: 20_000 });
        state = await movieState(page, moorhen.elementId);
        expect([state.spheresCount, state.spheresFade, state.selectedKeyframe, state.stageSize]).toEqual([1, 1, 1, plainSize + 1]);

        // The second keyframe's look given to all (no button for it: `movie.giveLookToAll`): the first shows what
        // the second does, from its own view; its picture is taken again
        await page.evaluate(async targetId => {
            const instance = await (document.getElementById(targetId) as any).getMoorhenInstance();
            instance.movie.giveLookToAll(1);
        }, moorhen.elementId);
        await expect.poll(async () => (await movieState(page, moorhen.elementId)).lookSizes).toEqual([plainSize + 1, plainSize + 1]);
        expect((await movieState(page, moorhen.elementId)).thumbnails).toEqual([false, true]);
        await page.getByText("Keyframe 1", { exact: true }).click();
        await expect.poll(async () => (await movieState(page, moorhen.elementId)).thumbnails).toEqual([true, true]);
        state = await movieState(page, moorhen.elementId);
        expect([state.spheresCount, state.spheresFade, state.selectedKeyframe]).toEqual([1, 1, 0]);

        // The scene the keyframes were taken in is as it was left
        await page.evaluate(
            async ([targetId, scene]) => {
                const host = document.getElementById(targetId) as any;
                await (await host.getMoorhenInstance()).userScene.select(scene);
            },
            [moorhen.elementId, scene] as const
        );
        state = await movieState(page, moorhen.elementId);
        expect([state.selectedScene, state.spheresCount, state.stageSize]).toEqual([scene, 1, plainSize + 1]);
    });

    test("takes a surface from solid to 80% opacity as one surface, never through nothing", async ({ page }) => {
        test.setTimeout(300_000);
        await surfaceOpacityMovie(page);
    });

    test("takes a surface from solid to 80% opacity and denser at the edge, as that surface", async ({ page }) => {
        test.setTimeout(300_000);
        await surfaceOpacityMovie(page, true);
    });

    test("exports with the cut to the second keyframe's modes inside the movie", async ({ page }) => {
        test.setTimeout(240_000);

        const moorhen = await startAndGetInstance(page);
        await moorhen.loadFiles([{ url: "/tests/test_data/5a3h.pdb", filename: "5a3h.pdb" }]);

        const canEncode = await page.evaluate(async targetId => {
            const host = document.getElementById(targetId) as any;
            const instance = await host.getMoorhenInstance();
            const molecule = instance.getMoleculeList()[0];
            instance.userScene.takeSnapshot("Plain");
            await instance.representation.create(molecule.uniqueId, { representationStyle: "VdwSpheres", cid: "//A/10-20" });
            instance.dispatch({ type: "sceneSettings/setDoShadow", payload: true });
            instance.userScene.takeSnapshot("Spheres");
            instance.dispatch({ type: "globalUI/setShownSidePanel", payload: "movie" });
            // Small and short: what is under test is what happens between the frames
            instance.dispatch({ type: "movie/updateMovieOutput", payload: { width: 320, height: 240, fps: 10 } });
            const encoder = (window as any).VideoEncoder;
            if (!encoder) return false;
            try {
                return (
                    (await encoder.isConfigSupported({ codec: "avc1.640028", width: 320, height: 240, bitrate: 1e6, framerate: 10 }))
                        .supported === true
                );
            } catch {
                return false;
            }
        }, moorhen.elementId);
        test.skip(!canEncode, "this browser has no H.264 encoder (WebCodecs)");

        const fromSnapshot = snapshotKeyframes(page);
        await fromSnapshot.selectOption({ label: "Plain" });
        await expect.poll(async () => (await movieState(page, moorhen.elementId)).thumbnails).toEqual([true]);
        await fromSnapshot.selectOption({ label: "Spheres" });
        await expect.poll(async () => (await movieState(page, moorhen.elementId)).thumbnails).toEqual([true, true]);
        await clearPauses(page, moorhen.elementId);

        // One second to the second keyframe, then a second held on it: the keyframe is reached
        // inside the movie, so its cut is in the file. Then record every change of shadows.
        await page.evaluate(async targetId => {
            const host = document.getElementById(targetId) as any;
            const instance = await host.getMoorhenInstance();
            instance.dispatch({ type: "movie/updateSegment", payload: { index: 0, change: { seconds: 1 } } });
            instance.dispatch({ type: "movie/updateMotion", payload: { index: 1, motion: { kind: "hold" } } });
            instance.dispatch({ type: "movie/updateSegment", payload: { index: 1, change: { seconds: 1 } } });
            const log: { shadows: boolean; playing: boolean }[] = [];
            (window as any).__shadowLog = log;
            let last = instance.store.getState().sceneSettings.doShadow;
            instance.store.subscribe(() => {
                const state = instance.store.getState();
                if (state.sceneSettings.doShadow === last) return;
                last = state.sceneSettings.doShadow;
                log.push({ shadows: last, playing: state.movie.isPlaying });
            });
        }, moorhen.elementId);

        await page.getByRole("button", { name: "Export MP4…" }).click();
        await expect(page.getByText(/20 frames, 320x240.*rendered in/)).toBeVisible({ timeout: 120_000 });

        // Off for the first keyframe before the export starts, on while it runs - once
        const log = await page.evaluate(() => (window as any).__shadowLog);
        expect(log).toEqual([
            { shadows: false, playing: false },
            { shadows: true, playing: true },
        ]);

        // Afterwards the look is the selected keyframe's: the second, added last
        const state = await movieState(page, moorhen.elementId);
        expect(state.playing).toBe(false);
        expect(state.shadows).toBe(true);
        expect(state.spheresFade).toBe(1);
    });

    test("cuts to a keyframe's vectors, annotations and 3D objects on arriving, and leaves a draft alone", async ({ page }) => {
        test.setTimeout(240_000);

        const moorhen = await startAndGetInstance(page);
        await moorhen.loadFiles([{ url: "/tests/test_data/5a3h.pdb", filename: "5a3h.pdb" }]);

        type Objects = {
            vectors: number;
            hiddenVectors: number;
            annotations: number;
            objects: number;
            drafts: number;
            drawnObjects: number;
            drawnVectors: number;
            playing: boolean;
        };
        const objectsNow = (): Promise<Objects> =>
            page.evaluate(async targetId => {
                const host = document.getElementById(targetId) as any;
                const instance = await host.getMoorhenInstance();
                const state = instance.store.getState();
                const isDraft = (item: any) => item.tags?.source === "draft";
                const drawn = (window as any).__drawnOf(state);
                return {
                    vectors: state.vectors.vectorsList.length,
                    hiddenVectors: state.vectors.vectorsList.filter((vector: any) => vector.visible === false).length,
                    annotations: state.annotations.annotationsList.length,
                    objects: state.threeDObjects.objects.filter((object: any) => !isDraft(object)).length,
                    drafts: state.threeDObjects.objects.filter(isDraft).length,
                    drawnObjects: drawn("3D objects"),
                    drawnVectors: drawn("vectors"),
                    playing: state.movie.isPlaying,
                };
            }, moorhen.elementId);

        // Three snapshots: nothing; a vector, an annotation and a sphere; the same with the vector hidden
        await page.evaluate(async targetId => {
            const host = document.getElementById(targetId) as any;
            const instance = await host.getMoorhenInstance();
            // How many shapes the renderer has to draw of what a panel made ("vectors", "3D objects"):
            // the vectors keep their buffers when there is none, empty
            (window as any).__drawnOf = (state: any) => (label: string) =>
                (state.glRef.displayBuffers as any[])
                    .filter(buffer => buffer.statsLabel === label && buffer.visible !== false)
                    .reduce((count, buffer) => {
                        const instances = buffer.triangleInstanceOrigins ?? [];
                        const sizes = (instances.length > 0 ? instances : (buffer.triangleVertices ?? [])).map(
                            (data: any) => data?.length ?? 0
                        );
                        return count + sizes.reduce((sum: number, size: number) => sum + size, 0);
                    }, 0);
            instance.userScene.takeSnapshot("Plain");
            const vector = instance.vectors.create({
                coordsMode: "points",
                xTo: 10,
                yTo: 5,
                zTo: 0,
                labelText: "here",
                labelMode: "middle",
            });
            instance.annotations.create({ text: "Active site", x: 5, y: 5, z: 5 });
            instance.object.create({ type: "sphere", origin: [10, 0, 0], radius: 3 });
            instance.userScene.takeSnapshot("Objects");
            instance.dispatch({ type: "vectors/setVectorVisible", payload: { uniqueId: vector, visible: false } });
            instance.userScene.takeSnapshot("Vector hidden");
            instance.dispatch({ type: "globalUI/setShownSidePanel", payload: "movie" });
        }, moorhen.elementId);

        const fromSnapshot = snapshotKeyframes(page);
        await fromSnapshot.selectOption({ label: "Plain" });
        await expect.poll(async () => (await movieState(page, moorhen.elementId)).thumbnails).toEqual([true]);
        let objects = await objectsNow();
        expect([objects.vectors, objects.annotations, objects.objects], "the first keyframe has no objects").toEqual([0, 0, 0]);
        expect([objects.drawnObjects, objects.drawnVectors], "and the renderer draws none").toEqual([0, 0]);

        await fromSnapshot.selectOption({ label: "Objects" });
        await expect.poll(async () => (await movieState(page, moorhen.elementId)).thumbnails).toEqual([true, true]);
        objects = await objectsNow();
        expect([objects.vectors, objects.annotations, objects.objects]).toEqual([1, 1, 1]);
        expect(objects.hiddenVectors).toBe(0);
        await expect.poll(async () => (await objectsNow()).drawnObjects, "the sphere is drawn").toBeGreaterThan(0);
        await expect.poll(async () => (await objectsNow()).drawnVectors, "the vector is drawn").toBeGreaterThan(0);

        await fromSnapshot.selectOption({ label: "Vector hidden" });
        await expect.poll(async () => (await movieState(page, moorhen.elementId)).thumbnails).toEqual([true, true, true]);
        objects = await objectsNow();
        expect([objects.vectors, objects.hiddenVectors], "the third keyframe keeps the vector, hidden").toEqual([1, 1]);
        await expect.poll(async () => (await objectsNow()).drawnVectors, "a hidden vector is not drawn").toBe(0);

        await clearPauses(page, moorhen.elementId);
        // A draft, as an editor makes while a new object is being set up: no keyframe has it, none takes it away
        await page.evaluate(async targetId => {
            const host = document.getElementById(targetId) as any;
            const instance = await host.getMoorhenInstance();
            instance.object.create({ type: "sphere", origin: [0, 10, 0], radius: 1, tags: { source: "draft" } });
            instance.dispatch({ type: "movie/updateSegment", payload: { index: 0, change: { seconds: 2 } } });
            instance.dispatch({ type: "movie/updateSegment", payload: { index: 1, change: { seconds: 2 } } });
        }, moorhen.elementId);

        // Back to the first keyframe: its objects go, the draft stays
        await page.getByText("Keyframe 1", { exact: true }).click();
        await expect.poll(async () => (await objectsNow()).vectors).toBe(0);
        objects = await objectsNow();
        expect([objects.annotations, objects.objects, objects.drafts]).toEqual([0, 0, 1]);

        // Play: nothing until the second keyframe is reached, then its objects, then the vector hidden
        await page.getByRole("button", { name: "Play", exact: true }).click();
        await expect.poll(async () => (await objectsNow()).playing).toBe(true);
        const seen: Objects[] = [];
        for (let i = 0; i < 80; i++) {
            const sample = await objectsNow();
            if (!sample.playing) break;
            seen.push(sample);
            await page.waitForTimeout(50);
        }
        const stages = seen.map(sample => `${sample.vectors}${sample.annotations}${sample.objects}${sample.hiddenVectors}`);
        const order = stages.filter((stage, index) => index === 0 || stage !== stages[index - 1]);
        expect(order[0], "the movie starts with no objects").toBe("0000");
        expect(order, "the second keyframe's objects were seen while the movie played").toContain("1110");
        expect(
            order.every(stage => ["0000", "1110", "1111"].includes(stage)),
            `the objects of a keyframe arrive together (${order.join(" ")})`
        ).toBe(true);
        expect(
            seen.every(sample => sample.drafts === 1),
            "the draft is left alone"
        ).toBe(true);

        await expect(page.getByText("Played", { exact: true })).toBeVisible({ timeout: 20_000 });
        objects = await objectsNow();
        expect([objects.vectors, objects.annotations, objects.objects, objects.hiddenVectors, objects.drafts]).toEqual([1, 1, 1, 1, 1]);
        await expect.poll(async () => (await objectsNow()).drawnVectors, "the movie ends with the vector hidden").toBe(0);
        expect((await objectsNow()).drawnObjects, "and the sphere drawn").toBeGreaterThan(0);

        // Export: every frame is drawn with the objects of the keyframe in force, none a frame late
        const canEncode = await page.evaluate(async () => {
            const encoder = (window as any).VideoEncoder;
            if (!encoder) return false;
            try {
                return (
                    (await encoder.isConfigSupported({ codec: "avc1.640028", width: 320, height: 240, bitrate: 1e6, framerate: 10 }))
                        .supported === true
                );
            } catch {
                return false;
            }
        });
        if (canEncode) {
            await page.evaluate(async targetId => {
                const host = document.getElementById(targetId) as any;
                const instance = await host.getMoorhenInstance();
                instance.dispatch({ type: "movie/updateMovieOutput", payload: { width: 320, height: 240, fps: 10 } });
                // The third keyframe held for a second, so that it is reached inside the movie
                instance.dispatch({ type: "movie/updateMotion", payload: { index: 2, motion: { kind: "hold" } } });
                instance.dispatch({ type: "movie/updateSegment", payload: { index: 2, change: { seconds: 1 } } });
                // What is drawn when each frame of the file is taken off the canvas
                const frames: { vectors: number; hidden: number; objects: number; drawnVectors: boolean; drawnObjects: number }[] = [];
                (window as any).__frames = frames;
                const VideoFrameClass = (window as any).VideoFrame;
                (window as any).VideoFrame = new Proxy(VideoFrameClass, {
                    construct(target, args) {
                        const state = instance.store.getState();
                        const drawn = (window as any).__drawnOf(state);
                        frames.push({
                            vectors: state.vectors.vectorsList.length,
                            hidden: state.vectors.vectorsList.filter((vector: any) => vector.visible === false).length,
                            objects: state.threeDObjects.objects.length,
                            drawnVectors: drawn("vectors") > 0,
                            drawnObjects: drawn("3D objects"),
                        });
                        return new target(...args);
                    },
                });
            }, moorhen.elementId);

            await page.getByRole("button", { name: "Export MP4…" }).click();
            await expect(page.getByText(/50 frames, 320x240.*rendered in/)).toBeVisible({ timeout: 120_000 });

            const frames: { vectors: number; hidden: number; objects: number; drawnVectors: boolean; drawnObjects: number }[] =
                await page.evaluate(() => (window as any).__frames);
            // The encoder may make more than one VideoFrame of a picture: a whole number of them per frame
            expect(frames.length).toBeGreaterThanOrEqual(50);
            expect(frames.length % 50, "the same number of pictures taken for every frame of the file").toBe(0);
            const late = frames.filter(frame => frame.drawnVectors !== frame.vectors - frame.hidden > 0);
            expect(late, "no frame is drawn with the vector of another keyframe").toEqual([]);
            // The draft alone, then the draft and the keyframe's sphere: more to draw, and at the same frame as the store
            const draftOnly = frames.filter(frame => frame.objects === 1).map(frame => frame.drawnObjects);
            const withSphere = frames.filter(frame => frame.objects === 2).map(frame => frame.drawnObjects);
            expect(draftOnly.length, "the first keyframe's frames").toBeGreaterThan(0);
            expect(withSphere.length, "the later keyframes' frames").toBeGreaterThan(0);
            expect(new Set(draftOnly).size, "the same shapes on every frame of the first keyframe").toBe(1);
            expect(new Set(withSphere).size, "the same shapes on every frame after it").toBe(1);
            expect(withSphere[0]).toBeGreaterThan(draftOnly[0]);
            const cuts = frames
                .map(frame => `${frame.vectors}${frame.hidden}`)
                .filter((stage, index, all) => index === 0 || stage !== all[index - 1]);
            expect(cuts, "the file has both cuts: the vector arriving, then hidden").toEqual(["00", "10", "11"]);
        }

        // The keyframes kept no draft
        const draftsInLooks = await page.evaluate(async targetId => {
            const host = document.getElementById(targetId) as any;
            const instance = await host.getMoorhenInstance();
            return instance.store
                .getState()
                .movie.document.path.keyframes.flatMap((keyframe: any) => keyframe.look?.sections?.threeDObjects ?? [])
                .filter((object: any) => object.tags?.source === "draft").length;
        }, moorhen.elementId);
        expect(draftsInLooks).toBe(0);
    });

    test("stops two seconds on a keyframe from a snapshot, whose own objects come on arriving and go on leaving", async ({ page }) => {
        test.setTimeout(240_000);

        const moorhen = await startAndGetInstance(page);
        await moorhen.loadFiles([{ url: "/tests/test_data/5a3h.pdb", filename: "5a3h.pdb" }]);

        // Two snapshots: as loaded, then with a vector, a label and a sphere
        await page.evaluate(async targetId => {
            const instance = await (document.getElementById(targetId) as any).getMoorhenInstance();
            instance.userScene.takeSnapshot("Plain");
            instance.vectors.create({ coordsMode: "points", xTo: 10, yTo: 5, zTo: 0, labelText: "here", labelMode: "middle" });
            instance.annotations.create({ text: "Active site", x: 5, y: 5, z: 5 });
            instance.object.create({ type: "sphere", origin: [10, 0, 0], radius: 3 });
            instance.userScene.takeSnapshot("Objects");
            instance.dispatch({ type: "globalUI/setShownSidePanel", payload: "movie" });
        }, moorhen.elementId);

        // Plain, Objects, Plain
        const fromSnapshot = snapshotKeyframes(page);
        for (const [count, label] of [
            [1, "Plain"],
            [2, "Objects"],
            [3, "Plain"],
        ] as const) {
            await fromSnapshot.selectOption({ label });
            await expect.poll(async () => (await movieState(page, moorhen.elementId)).thumbnails).toEqual(Array(count).fill(true));
        }
        const pauses = () =>
            page.evaluate(async targetId => {
                const instance = await (document.getElementById(targetId) as any).getMoorhenInstance();
                return instance.store.getState().movie.document.path.keyframes.map((keyframe: any) => keyframe.pause ?? 0);
            }, moorhen.elementId);
        expect(await pauses(), "a keyframe from a snapshot is stopped on for two seconds").toEqual([2, 2, 2]);

        // One taken from the screen is not stopped on: it is as likely a point on the way
        await page.getByRole("button", { name: "Keyframe from current view", exact: true }).click();
        await expect.poll(async () => (await movieState(page, moorhen.elementId)).keyframes).toBe(4);
        expect(await pauses()).toEqual([2, 2, 2, 0]);

        // The three snapshots, a second each way, stopping on the middle one only: 1s, 2s, 1s. And every change
        // of the objects shown from now on, with when.
        await page.evaluate(async targetId => {
            const instance = await (document.getElementById(targetId) as any).getMoorhenInstance();
            instance.dispatch({ type: "movie/removeKeyframe", payload: 3 });
            const { keyframes } = instance.store.getState().movie.document.path;
            for (const index of [0, 2]) {
                const { pause: _pause, ...rest } = keyframes[index];
                instance.dispatch({ type: "movie/updateKeyframe", payload: { index, keyframe: rest } });
            }
            instance.dispatch({ type: "movie/updateSegment", payload: { index: 0, change: { seconds: 1 } } });
            instance.dispatch({ type: "movie/updateSegment", payload: { index: 1, change: { seconds: 1 } } });
            const log: { stage: string; at: number; playing: boolean }[] = [];
            (window as any).__objectLog = log;
            const stageOf = (state: any) =>
                `${state.vectors.vectorsList.length}${state.annotations.annotationsList.length}${state.threeDObjects.objects.length}`;
            let last = "";
            instance.store.subscribe(() => {
                const state = instance.store.getState();
                const stage = stageOf(state);
                if (stage === last) return;
                last = stage;
                log.push({ stage, at: performance.now(), playing: state.movie.isPlaying });
            });
        }, moorhen.elementId);
        await expect(page.getByText(/3 keyframes · 4\.0s/)).toBeVisible();

        // From the first keyframe, which has none of them
        await page.getByText("Keyframe 1", { exact: true }).click();
        await expect
            .poll(() => page.evaluate(() => (window as any).__objectLog.at(-1)?.stage ?? "000"), { message: "the first keyframe has no objects" })
            .toBe("000");
        await page.evaluate(() => ((window as any).__objectLog.length = 0));

        await page.getByRole("button", { name: "Play", exact: true }).click();
        await expect.poll(async () => (await movieState(page, moorhen.elementId)).playing).toBe(true);
        await expect.poll(async () => (await movieState(page, moorhen.elementId)).playing, { timeout: 30_000 }).toBe(false);

        const log: { stage: string; at: number; playing: boolean }[] = await page.evaluate(() => (window as any).__objectLog);
        // The three lists are set one after the other, in one step of the movie: the changes come in two bursts,
        // all three there after the first and none after the second
        const whilePlaying = log.filter(entry => entry.playing);
        const stages = whilePlaying.map(entry => entry.stage);
        expect(stages.filter(stage => stage === "111"), `all three are shown, once (${stages.join(" ")})`).toHaveLength(1);
        expect(stages.at(-1), "and none when the movie ends").toBe("000");
        const all = stages.indexOf("111");
        const burst = (entries: typeof whilePlaying) => (entries.at(-1).at - entries[0].at) / 1000;
        expect(burst(whilePlaying.slice(0, all + 1)), "they come together, on arriving at their keyframe").toBeLessThan(0.2);
        expect(burst(whilePlaying.slice(all + 1)), "and go together, on leaving it").toBeLessThan(0.2);
        // There for the two seconds the movie is stopped on their keyframe - not for the second it then takes
        // to reach the next one, through which they would have stayed had they gone on arriving there
        const shownFor = (whilePlaying[all + 1].at - whilePlaying[all].at) / 1000;
        expect(shownFor, `shown for the pause (${shownFor.toFixed(2)}s)`).toBeGreaterThan(1.7);
        expect(shownFor, `and gone on leaving (${shownFor.toFixed(2)}s)`).toBeLessThan(2.6);
    });

    test("slides the clip planes and the fog in from a keyframe that has them off, and has them follow the zoom where they are on auto", async ({
        page,
    }) => {
        test.setTimeout(240_000);

        const moorhen = await startAndGetInstance(page);
        await moorhen.loadFiles([{ url: "/tests/test_data/5a3h.pdb", filename: "5a3h.pdb" }]);

        // Three snapshots: neither clipping nor fog; closer in, clipping where it was set by hand and fog on auto;
        // farther out, both on auto
        const set = (actions: [string, unknown][], name: string) =>
            page.evaluate(
                async ([targetId, actions, name]) => {
                    const instance = await (document.getElementById(targetId) as any).getMoorhenInstance();
                    for (const [type, payload] of actions) instance.dispatch({ type: `sceneSettings/${type}`, payload });
                    // What follows the store has reached the camera
                    await new Promise(resolve => setTimeout(resolve, 500));
                    instance.userScene.takeSnapshot(name);
                    return instance.store.getState().sceneSettings.zoom as number;
                },
                [moorhen.elementId, actions, name] as const
            );
        const zoom = await set(
            [
                ["setDoClip", false],
                ["setDoFog", false],
            ],
            "Open"
        );
        await set(
            [
                ["setDoClip", true],
                ["setDoFog", true],
                ["setAutoClip", false],
                ["setClipStart", 6],
                ["setClipEnd", 9],
                ["setZoom", zoom * 0.5],
            ],
            "Slab"
        );
        await set(
            [
                ["setAutoClip", true],
                ["setZoom", zoom * 1.5],
            ],
            "Auto"
        );
        await page.evaluate(async targetId => {
            const instance = await (document.getElementById(targetId) as any).getMoorhenInstance();
            instance.dispatch({ type: "globalUI/setShownSidePanel", payload: "movie" });
        }, moorhen.elementId);

        const fromSnapshot = snapshotKeyframes(page);
        for (const [count, label] of [
            [1, "Open"],
            [2, "Slab"],
            [3, "Auto"],
        ] as const) {
            await fromSnapshot.selectOption({ label });
            await expect.poll(async () => (await movieState(page, moorhen.elementId)).thumbnails).toEqual(Array(count).fill(true));
        }
        await clearPauses(page, moorhen.elementId);

        // Two seconds each way, and every frame from now on: where the camera has the planes, and what the
        // renderer was given to draw with
        await page.evaluate(async targetId => {
            const instance = await (document.getElementById(targetId) as any).getMoorhenInstance();
            instance.dispatch({ type: "movie/updateSegment", payload: { index: 0, change: { seconds: 2 } } });
            instance.dispatch({ type: "movie/updateSegment", payload: { index: 1, change: { seconds: 2 } } });
            const gl = instance.getVideoRecorderRef().current.glRef.current;
            const log: Record<string, number | boolean>[] = [];
            (window as any).__slabLog = log;
            const frame = () => {
                const camera = gl.cameraController.liveState;
                log.push({
                    at: performance.now(),
                    playing: instance.store.getState().movie.isPlaying,
                    zoom: camera.zoom,
                    clipFront: camera.clipFront,
                    clipBack: camera.clipBack,
                    fogFront: camera.fogFront,
                    fogBack: camera.fogBack,
                    clipPlane: gl.gl_clipPlane0[3],
                    fogStart: gl.gl_fog_start,
                });
                requestAnimationFrame(frame);
            };
            requestAnimationFrame(frame);
        }, moorhen.elementId);
        await expect(page.getByText(/3 keyframes · 4\.0s/)).toBeVisible();

        // On the first keyframe neither is at work
        await page.getByText("Keyframe 1", { exact: true }).click();
        await expect
            .poll(() => page.evaluate(() => (window as any).__slabLog.at(-1)), { message: "neither clipping nor fog on the first keyframe" })
            .toMatchObject({ clipPlane: 1e4, fogStart: 1e4 });

        await page.getByRole("button", { name: "Play", exact: true }).click();
        await expect.poll(async () => (await movieState(page, moorhen.elementId)).playing).toBe(true);
        await expect.poll(async () => (await movieState(page, moorhen.elementId)).playing, { timeout: 30_000 }).toBe(false);

        type Frame = { at: number; playing: boolean; zoom: number; clipFront: number; clipBack: number; fogFront: number; fogBack: number; clipPlane: number; fogStart: number };
        const log: Frame[] = await page.evaluate(() => (window as any).__slabLog);
        const playing = log.filter(frame => frame.playing);
        const started = playing[0].at;
        const between = (from: number, to: number) => playing.filter(frame => frame.at - started > from * 1000 && frame.at - started < to * 1000);

        // To the second keyframe: both at work from the start of the move, coming in from clear of the molecule
        const first = between(0.3, 1.7);
        expect(first.length, "frames of the first move").toBeGreaterThan(10);
        for (const frame of first) {
            expect(frame.clipPlane, "clipping is at work through the move").toBeLessThan(1e4);
            expect(frame.fogStart, "and the fog").toBeLessThan(1e4);
            expect(frame.clipFront).toBeGreaterThan(6);
            expect(frame.clipBack).toBeGreaterThan(9);
        }
        // 5a3h reaches some 35 A from its middle: the planes start beyond that, and come in a little each frame
        expect(first[0].clipFront, "the front plane starts clear of the molecule").toBeGreaterThan(25);
        expect(-first[0].fogFront, "the fog starts behind it").toBeGreaterThan(10);
        const steps = (frames: Frame[], field: "clipFront" | "clipBack" | "fogFront" | "fogBack") =>
            frames.slice(1).map((frame, index) => frame[field] - frames[index][field]);
        const range = first[0].clipFront - 6;
        for (const step of steps(first, "clipFront")) {
            expect(step, "the front plane comes in all along").toBeLessThan(0);
            expect(-step, "and never in one go").toBeLessThan(range * 0.2);
        }
        for (const step of steps(first, "fogFront")) expect(step, "the fog comes forward all along").toBeGreaterThan(0);

        // To the third: the fog, on auto at both, is where the zoom of each frame puts it; the clip planes go from
        // where they were set to where the zoom puts them
        const second = between(2.3, 3.7);
        expect(second.length, "frames of the second move").toBeGreaterThan(10);
        for (const frame of second) {
            expect(frame.fogFront, "the fog follows the zoom").toBeCloseTo(frame.zoom * 8, 6);
            expect(frame.fogBack).toBeCloseTo(frame.zoom * 21, 6);
            // Between where it was set and where this frame's zoom would put it, whichever is the nearer in
            expect(frame.clipFront).toBeGreaterThan(Math.min(6, frame.zoom * 8) - 1e-6);
            expect(frame.clipFront).toBeLessThan(Math.max(6, frame.zoom * 8) + 1e-6);
        }
        const out = zoom * 1.5 * 8 - 6;
        for (const step of steps(second, "clipFront")) expect(Math.abs(step), "the front plane never goes in one go").toBeLessThan(Math.abs(out) * 0.2);

        // And there on the last keyframe, as its snapshot has them
        const last = log.at(-1);
        // The zoom its snapshot was taken at: the view may not have quite eased to the one asked for
        const lastZoom: number = await page.evaluate(async targetId => {
            const instance = await (document.getElementById(targetId) as any).getMoorhenInstance();
            return instance.store.getState().movie.document.path.keyframes[2].zoom;
        }, moorhen.elementId);
        expect(lastZoom).toBeCloseTo(zoom * 1.5, 3);
        expect(last.zoom).toBeCloseTo(lastZoom, 6);
        expect(last.clipFront).toBeCloseTo(lastZoom * 8, 6);
        expect(last.clipBack).toBeCloseTo(lastZoom * 21, 6);
        expect(last.clipPlane).toBeLessThan(1e4);
    });

    test("pauses on a keyframe: arrives, stays with the keyframe's look, and goes on", async ({ page }) => {
        test.setTimeout(240_000);

        const moorhen = await startAndGetInstance(page);
        await moorhen.loadFiles([{ url: "/tests/test_data/5a3h.pdb", filename: "5a3h.pdb" }]);

        const canEncode = await page.evaluate(async targetId => {
            const host = document.getElementById(targetId) as any;
            const instance = await host.getMoorhenInstance();
            const molecule = instance.getMoleculeList()[0];
            instance.userScene.takeSnapshot("Plain");
            await instance.representation.create(molecule.uniqueId, { representationStyle: "VdwSpheres", cid: "//A/10-20" });
            instance.dispatch({ type: "sceneSettings/setDoShadow", payload: true });
            instance.dispatch({ type: "sceneSettings/setZoom", payload: instance.store.getState().sceneSettings.zoom * 0.5 });
            instance.userScene.takeSnapshot("Spheres");
            instance.dispatch({ type: "globalUI/setShownSidePanel", payload: "movie" });
            instance.dispatch({ type: "movie/updateMovieOutput", payload: { width: 320, height: 240, fps: 10 } });
            const encoder = (window as any).VideoEncoder;
            if (!encoder) return false;
            try {
                return (
                    (await encoder.isConfigSupported({ codec: "avc1.640028", width: 320, height: 240, bitrate: 1e6, framerate: 10 }))
                        .supported === true
                );
            } catch {
                return false;
            }
        }, moorhen.elementId);

        // Plain, Spheres (closer), Plain: one second each way
        const fromSnapshot = snapshotKeyframes(page);
        for (const [count, label] of [
            [1, "Plain"],
            [2, "Spheres"],
            [3, "Plain"],
        ] as const) {
            await fromSnapshot.selectOption({ label });
            await expect.poll(async () => (await movieState(page, moorhen.elementId)).thumbnails).toEqual(Array(count).fill(true));
        }
        await clearPauses(page, moorhen.elementId);
        await page.evaluate(async targetId => {
            const host = document.getElementById(targetId) as any;
            const instance = await host.getMoorhenInstance();
            instance.dispatch({ type: "movie/updateSegment", payload: { index: 0, change: { seconds: 1 } } });
            instance.dispatch({ type: "movie/updateSegment", payload: { index: 1, change: { seconds: 1 } } });
        }, moorhen.elementId);
        await expect(page.getByText(/3 keyframes · 2\.0s · 20 frames/)).toBeVisible();

        // A second on the middle keyframe, from its row: the movie is that much longer
        const pauses = page.getByLabel("Pause", { exact: true });
        await expect(pauses).toHaveCount(3);
        await pauses.nth(1).fill("1");
        await pauses.nth(1).press("Enter");
        await expect(page.getByText(/3 keyframes · 3\.0s · 30 frames/)).toBeVisible();
        const document = await page.evaluate(async targetId => {
            const host = document.getElementById(targetId) as any;
            const instance = await host.getMoorhenInstance();
            const path = instance.store.getState().movie.document.path;
            return { pauses: path.keyframes.map((keyframe: any) => keyframe.pause ?? 0), keyframes: path.keyframes.length };
        }, moorhen.elementId);
        expect(document, "no keyframe was added to pause").toEqual({ pauses: [0, 1, 0], keyframes: 3 });
        if (process.env.MOORHEN_E2E_SHOT) await page.screenshot({ path: process.env.MOORHEN_E2E_SHOT });

        // No button to put it on every keyframe: each pause is its own keyframe's
        await expect(page.getByRole("button", { name: "to all", exact: true })).toHaveCount(0);
        await expect(page.getByText(/3 keyframes · 3\.0s · 30 frames/)).toBeVisible();

        test.skip(!canEncode, "this browser has no H.264 encoder (WebCodecs)");

        // Export, and what each frame of the file is taken with
        await page.evaluate(async targetId => {
            const host = document.getElementById(targetId) as any;
            const instance = await host.getMoorhenInstance();
            const molecule = instance.getMoleculeList()[0];
            const gl = instance.getVideoRecorderRef().current.glRef.current;
            const frames: { zoom: number; shadows: boolean; fade: number }[] = [];
            (window as any).__frames = frames;
            const VideoFrameClass = (window as any).VideoFrame;
            let last = "";
            (window as any).VideoFrame = new Proxy(VideoFrameClass, {
                construct(target, args) {
                    const spheres = instance.representation.getList(molecule.uniqueId).find((rep: any) => rep.style === "VdwSpheres");
                    const frame = {
                        zoom: gl.cameraController.state.zoom,
                        shadows: instance.store.getState().sceneSettings.doShadow,
                        fade: spheres?.fade ?? -1,
                    };
                    // The encoder may make more than one VideoFrame of a picture
                    const timestamp = String(args[1]?.timestamp);
                    if (timestamp !== last) frames.push(frame);
                    last = timestamp;
                    return new target(...args);
                },
            });
        }, moorhen.elementId);

        await page.getByRole("button", { name: "Export MP4…" }).click();
        await expect(page.getByText(/30 frames, 320x240.*rendered in/)).toBeVisible({ timeout: 120_000 });

        const frames: { zoom: number; shadows: boolean; fade: number }[] = await page.evaluate(() => (window as any).__frames);
        expect(frames.length).toBe(30);
        const [going, paused, leaving] = [frames.slice(0, 10), frames.slice(10, 20), frames.slice(20, 30)];
        // On the way: zooming in, the spheres fading in, the shadows not yet cut to
        expect(going.every(frame => !frame.shadows)).toBe(true);
        expect(going[9].fade).toBeGreaterThan(going[1].fade);
        expect(going[9].fade).toBeLessThan(1);
        // Paused: ten frames that are the keyframe - still, the spheres solid, its shadows on
        expect(new Set(paused.map(frame => frame.zoom)).size, "the camera does not move during the pause").toBe(1);
        expect(paused.every(frame => frame.shadows && frame.fade === 1)).toBe(true);
        expect(paused[0].zoom).toBeLessThan(going[0].zoom);
        // And on: leaving from the first frame after the pause
        expect(leaving[1].zoom).toBeGreaterThan(paused[9].zoom);
        expect(leaving[9].fade).toBeLessThan(1);
        expect(leaving[9].zoom).toBeGreaterThan(leaving[1].zoom);
    });

    test("fades a map's representations between keyframes: a mesh into a surface, then out", async ({ page }) => {
        test.setTimeout(300_000);

        const moorhen = await startAndGetInstance(page);
        await moorhen.loadFiles([{ url: "/tests/test_data/session/map-display.pb", filename: "map-display.pb" }]);

        type MapState = {
            /** The representations of the map, in the store's order: style, shown, its record's fade, the fade drawn, buffers */
            representations: {
                id: string;
                style: string;
                visible: boolean;
                recordFade: number;
                fade: number;
                buffers: number;
                bufferFades: number[];
            }[];
            playing: boolean;
        };
        const mapState = (): Promise<MapState> =>
            page.evaluate(async targetId => {
                const host = document.getElementById(targetId) as any;
                const instance = await host.getMoorhenInstance();
                const state = instance.store.getState();
                const map = state.maps.find((item: any) => item.name === "map-1 ");
                const records = Object.values(state.mapRepresentations.representations).filter(
                    (record: any) => record.mapUid === map?.uniqueId
                );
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
                            bufferFades: (drawn?.displayBuffers ?? []).map((buffer: any) => buffer.alphaMultiplier ?? 1),
                        };
                    }),
                    playing: state.movie.isPlaying,
                };
            }, moorhen.elementId);
        const byStyle = (state: MapState, style: string) => state.representations.find(representation => representation.style === style);

        await expect.poll(async () => (await mapState()).representations.length, { timeout: 120_000 }).toBe(1);

        // Three snapshots of one map: a mesh, a surface at twice the level, and no map. Nothing else drawn, on black,
        // so that how much of the picture is lit says how much of the map is seen.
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
            instance.dispatch({ type: "sceneSettings/setBackgroundColor", payload: [0, 0, 0, 1] });
            (window as any).__mapRecord = mine.id;
            instance.dispatch(
                setMapRepresentation({ id: mine.id, changes: { visible: true, style: "lines", alpha: { lines: 1, solid: 1 } } })
            );
            return mine.contourLevel as number;
        }, moorhen.elementId);
        await expect.poll(async () => (await mapState()).representations[0].buffers, { timeout: 60_000 }).toBeGreaterThan(0);
        const snapshotAs = (name: string, changes: Record<string, unknown> | null) =>
            page.evaluate(
                async ([targetId, name, changes]) => {
                    const host = document.getElementById(targetId as string) as any;
                    const instance = await host.getMoorhenInstance();
                    const { setMapRepresentation } = await import("/src/store/mapRepresentationsSlice.ts");
                    if (changes) instance.dispatch(setMapRepresentation({ id: (window as any).__mapRecord, changes }));
                    instance.userScene.takeSnapshot(name);
                },
                [moorhen.elementId, name, changes] as const
            );
        await snapshotAs("Mesh", null);
        await snapshotAs("Surface", { style: "solid", contourLevel: level * 2 });
        await snapshotAs("No map", { visible: false });
        await page.evaluate(async targetId => {
            const host = document.getElementById(targetId) as any;
            const instance = await host.getMoorhenInstance();
            instance.dispatch({ type: "globalUI/setShownSidePanel", payload: "movie" });
            instance.dispatch({ type: "movie/updateMovieOutput", payload: { width: 320, height: 240, fps: 10 } });
        }, moorhen.elementId);

        const fromSnapshot = snapshotKeyframes(page);
        for (const [count, label] of [
            [1, "Mesh"],
            [2, "Surface"],
            [3, "No map"],
        ] as const) {
            await fromSnapshot.selectOption({ label });
            await expect
                .poll(async () => (await movieState(page, moorhen.elementId)).thumbnails, { timeout: 60_000 })
                .toEqual(Array(count).fill(true));
        }

        // The last keyframe is shown, alone: the map's one representation, as that snapshot has it - hidden
        await expect
            .poll(async () => (await mapState()).representations.map(representation => [representation.style, representation.visible]), {
                timeout: 60_000,
            })
            .toEqual([["solid", false]]);

        // How much of the picture is lit, drawn now
        const lit = () =>
            page.evaluate(async targetId => {
                const host = document.getElementById(targetId) as any;
                const instance = await host.getMoorhenInstance();
                const gl = instance.getVideoRecorderRef().current.glRef.current;
                gl.drawScene();
                const source = gl.gl.canvas as HTMLCanvasElement;
                const copy = document.createElement("canvas");
                copy.width = source.width;
                copy.height = source.height;
                const context = copy.getContext("2d")!;
                context.drawImage(source, 0, 0);
                const pixels = context.getImageData(0, 0, copy.width, copy.height).data;
                let sum = 0;
                for (let i = 0; i < pixels.length; i += 4) sum += pixels[i] + pixels[i + 1] + pixels[i + 2];
                return sum / (copy.width * copy.height);
            }, moorhen.elementId);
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
                [moorhen.elementId, fade] as const
            );
        const nothing = await lit();

        // Each keyframe shown alone has the one representation it shows, and nothing of the others. Its fade is
        // seen, for the mesh (drawn as lines) as for the surface: the more faded, the less is lit. Not in
        // proportion - what is see-through shows what is behind it - but each step by a clear margin.
        for (const [keyframe, style, name] of [
            [2, "solid", "surface"],
            [1, "lines", "mesh"],
        ] as const) {
            await page.getByText(`Keyframe ${keyframe}`, { exact: true }).click();
            await expect
                .poll(async () =>
                    (await mapState()).representations.map(representation => [
                        representation.style,
                        representation.visible,
                        representation.fade,
                        representation.buffers > 0,
                    ])
                )
                .toEqual([[style, true, 1, true]]);
            // Once the keyframe's contour is the one drawn: the picture has stopped changing
            let last = -1;
            await expect
                .poll(
                    async () => {
                        const now = await lit();
                        const steady = now === last && now - nothing > 0.5;
                        last = now;
                        return steady;
                    },
                    { timeout: 60_000 }
                )
                .toBe(true);
            const seenAt: number[] = [];
            for (const fade of [1, 0.5, 0.2]) {
                await setFade(fade);
                seenAt.push((await lit()) - nothing);
            }
            const [solid, half, faint] = seenAt;
            expect(solid, `the ${name} is seen`).toBeGreaterThan(0.5);
            expect(half, `the ${name} half faded is fainter`).toBeLessThan(solid * 0.95);
            expect(faint, `the ${name} at a fifth is fainter still`).toBeLessThan(half * 0.9);
            expect(faint, `and still seen`).toBeGreaterThan(solid * 0.05);
        }

        // A fade left on the screen is the scene's, as any change made there: kept over leaving the movie scene
        // and coming back. Showing the keyframe again puts the keyframe back, solid.
        const kept = await page.evaluate(async targetId => {
            const host = document.getElementById(targetId) as any;
            const instance = await host.getMoorhenInstance();
            const other =
                instance.store.getState().userScenes.scenes.find((scene: any) => scene.id !== "movie" && !scene.snapshot)?.id ?? "default";
            const left = await instance.userScene.select(other);
            const back = await instance.userScene.select("movie");
            return { left, back };
        }, moorhen.elementId);
        expect(kept).toEqual({ left: true, back: true });
        await expect
            .poll(async () => (await mapState()).representations.map(representation => [representation.style, representation.fade]))
            .toEqual([["lines", 0.2]]);
        await page.getByText("Keyframe 1", { exact: true }).click();
        await expect.poll(async () => (await mapState()).representations.map(representation => representation.fade)).toEqual([1]);
        let state = await mapState();
        expect(state.representations.map(representation => representation.recordFade)).toEqual([1]);

        // Play, a second and a half each way: the mesh fades into the surface, the surface out. On the stage,
        // built for it, the map has both representations, contoured all along.
        await page.evaluate(async targetId => {
            const host = document.getElementById(targetId) as any;
            const instance = await host.getMoorhenInstance();
            instance.dispatch({ type: "movie/updateSegment", payload: { index: 0, change: { seconds: 1.5 } } });
            instance.dispatch({ type: "movie/updateSegment", payload: { index: 1, change: { seconds: 1.5 } } });
        }, moorhen.elementId);
        await page.getByRole("button", { name: "Play", exact: true }).click();
        await expect.poll(async () => (await mapState()).playing, { timeout: 30_000 }).toBe(true);
        const seen: MapState[] = [];
        for (let i = 0; i < 80; i++) {
            const sample = await mapState();
            if (!sample.playing) break;
            seen.push(sample);
            await page.waitForTimeout(50);
        }
        expect(
            seen.every(sample => sample.representations.map(representation => representation.style).join() === "lines,solid"),
            "the stage has the mesh and the surface all along"
        ).toBe(true);
        expect(
            seen.every(sample => sample.representations.every(representation => representation.id.startsWith("movie-stage-map-"))),
            "as its own representations"
        ).toBe(true);
        expect(new Set(seen.map(sample => sample.representations.map(representation => representation.id).join())).size).toBe(1);
        const fadesSeen = seen.map(sample => sample.representations.map(representation => representation.fade));
        const crossFading = fadesSeen.filter(([mesh, surface]) => mesh > 0.05 && mesh < 0.95 && surface > 0.05 && surface < 0.95);
        expect(crossFading.length, "the mesh and the surface were both part faded at once").toBeGreaterThan(0);
        expect(
            fadesSeen.some(([mesh, surface]) => mesh === 0 && surface > 0.05 && surface < 0.95),
            "then the surface faded out alone"
        ).toBe(true);
        expect(
            seen.every(sample =>
                sample.representations.every(representation => representation.bufferFades.every(fade => fade === representation.fade))
            ),
            "the buffers drawn are as faded as their representation"
        ).toBe(true);

        // The movie ended on its last keyframe, which is shown alone again: the map's one representation, hidden
        await expect(page.getByText("Played", { exact: true })).toBeVisible({ timeout: 20_000 });
        state = await mapState();
        expect(state.representations.map(representation => [representation.style, representation.visible])).toEqual([["solid", false]]);
        expect(state.representations[0].id.startsWith("movie-stage-map-")).toBe(false);
        expect((await lit()) - nothing).toBeLessThan(0.01);
    });

    test("a movie made before keyframes held looks takes its scene as the look of its first keyframe, and is then a movie like any other", async ({
        page,
    }) => {
        test.setTimeout(240_000);

        const moorhen = await startAndGetInstance(page);
        await moorhen.loadFiles([{ url: "/tests/test_data/5a3h.pdb", filename: "5a3h.pdb" }]);

        // As an older session has it: a movie scene, and two keyframes that are views only
        await page.evaluate(async targetId => {
            const host = document.getElementById(targetId) as any;
            const instance = await host.getMoorhenInstance();
            instance.dispatch({ type: "globalUI/setShownSidePanel", payload: "movie" });
            await instance.userScene.createMovieScene("Movie: test");
            const camera = instance.getVideoRecorderRef().current.glRef.current.cameraController.state;
            const view = (zoom: number) => ({
                quat: [...camera.quat],
                origin: [...camera.origin],
                zoom,
                clipFront: camera.clipFront,
                clipBack: camera.clipBack,
                fogFront: camera.fogFront,
                fogBack: camera.fogBack,
            });
            instance.dispatch({ type: "movie/appendKeyframe", payload: view(camera.zoom) });
            instance.dispatch({ type: "movie/appendKeyframe", payload: view(camera.zoom * 0.8) });
            instance.dispatch({ type: "movie/updateSegment", payload: { index: 0, change: { seconds: 1 } } });
        }, moorhen.elementId);
        await expect.poll(async () => (await movieState(page, moorhen.elementId)).keyframes).toBe(2);
        let state = await movieState(page, moorhen.elementId);
        expect(state.selectedScene).toBe("movie");
        expect(state.hasLooks).toEqual([false, false]);
        const sceneSize = state.stageSize;

        // The first thing done with it gives it the movie scene as the look of its first keyframe, which the
        // second keeps. The keyframe added holds what is shown, as in any movie.
        await page.getByRole("button", { name: "Keyframe from current view", exact: true }).click();
        await expect.poll(async () => (await movieState(page, moorhen.elementId)).keyframes).toBe(3);
        state = await movieState(page, moorhen.elementId);
        expect(state.hasLooks).toEqual([true, false, true]);
        expect(state.lookSizes).toEqual([sceneSize, null, sceneSize]);
        await expect(page.getByText("Shows what the keyframe before shows")).toHaveCount(1);

        await page.getByRole("button", { name: "Play", exact: true }).click();
        await expect(page.getByText("Played", { exact: true })).toBeVisible({ timeout: 30_000 });
        state = await movieState(page, moorhen.elementId);
        expect(state.playing).toBe(false);
        expect(state.stageSize, "its keyframes all show the scene it was made in: its stage is that scene").toBe(sceneSize);
        expect(state.selectedScene).toBe("movie");

        // A snapshot with spheres, from another scene, added as a fourth keyframe
        await page.evaluate(async targetId => {
            const host = document.getElementById(targetId) as any;
            const instance = await host.getMoorhenInstance();
            const molecule = instance.getMoleculeList()[0];
            await instance.userScene.select("General");
            await instance.representation.create(molecule.uniqueId, { representationStyle: "VdwSpheres", cid: "//A/10-20" });
            instance.userScene.takeSnapshot("Spheres");
        }, moorhen.elementId);
        await snapshotKeyframes(page).selectOption({ label: "Spheres" });
        await expect.poll(async () => (await movieState(page, moorhen.elementId)).keyframes).toBe(4);
        await expect.poll(async () => (await movieState(page, moorhen.elementId)).spheresFade).toBe(1);

        // The keyframes made in the movie scene still show it, without the spheres
        state = await movieState(page, moorhen.elementId);
        expect(state.hasLooks).toEqual([true, false, true, true]);
        await expect(page.getByText("Shows what the keyframe before shows")).toHaveCount(1);
        await page.getByText("Keyframe 2", { exact: true }).click();
        await expect.poll(async () => (await movieState(page, moorhen.elementId)).spheresCount).toBe(0);
        state = await movieState(page, moorhen.elementId);
        expect(state.stageSize, "the keyframe shows the movie scene as it was, alone").toBe(sceneSize);
    });

    test("the scene selector always has the movie stage, under that name; going to it from another scene opens the movie panel", async ({
        page,
    }) => {
        test.setTimeout(240_000);

        const moorhen = await startAndGetInstance(page);
        await moorhen.loadFiles([{ url: "/tests/test_data/5a3h.pdb", filename: "5a3h.pdb" }]);
        const scenes = () =>
            page.evaluate(async targetId => {
                const instance = await (document.getElementById(targetId) as any).getMoorhenInstance();
                const state = instance.store.getState();
                return {
                    selected: state.userScenes.selectedScene,
                    movieScene: state.userScenes.scenes.find((scene: any) => scene.id === "movie")?.name ?? null,
                    panel: state.globalUI.shownSidePanel,
                    keyframe: state.movie.selected,
                };
            }, moorhen.elementId);
        const stage = page.getByRole("dialog", { name: "Scenes" }).getByText("Movie stage", { exact: true });
        const openSelector = () => page.getByRole("button", { name: /^Scene selector/ }).click();

        // There before anything of a movie exists
        expect(await scenes()).toMatchObject({ selected: "General", movieScene: null });
        await openSelector();
        await expect(stage).toBeVisible();
        await stage.click();
        // The stage starts as a copy of the scene shown, and the movie panel is open on an empty movie
        await expect.poll(scenes).toMatchObject({ selected: "movie", movieScene: "Movie stage", panel: "movie" });
        await expect(page.getByText("No keyframes yet. Set up a view and add one.")).toBeVisible();

        // With keyframes, from another scene and the panel closed: the selected keyframe is shown, the panel opens
        const addKeyframe = page.getByRole("button", { name: "Keyframe from current view", exact: true });
        await addKeyframe.click();
        await addKeyframe.click();
        await expect.poll(async () => (await movieState(page, moorhen.elementId)).thumbnails).toEqual([true, true]);
        await page.getByRole("textbox", { name: "Name" }).fill("Tour");
        await page.getByText("Keyframe 1", { exact: true }).click();
        await expect.poll(async () => (await scenes()).keyframe).toBe(0);
        await page.evaluate(async targetId => {
            const instance = await (document.getElementById(targetId) as any).getMoorhenInstance();
            await instance.userScene.select("General");
            instance.dispatch({ type: "globalUI/setShownSidePanel", payload: null });
        }, moorhen.elementId);
        await expect.poll(scenes).toMatchObject({ selected: "General", panel: null });
        await openSelector();
        // Not named after the movie, and neither deleted nor renamed from here
        await expect(stage).toBeVisible();
        await expect(page.getByRole("dialog", { name: "Scenes" }).getByText(/Tour/)).toHaveCount(0);
        await expect(page.getByRole("button", { name: /(Delete|Rename) scene "Movie stage"/ })).toHaveCount(0);
        await stage.click();
        await expect.poll(scenes).toMatchObject({ selected: "movie", movieScene: "Movie stage", panel: "movie", keyframe: 0 });
    });

    test("a spin can be followed by a move to the next keyframe, with no keyframe added for it; the last keyframe's row says end", async ({
        page,
    }) => {
        test.setTimeout(240_000);

        const moorhen = await startAndGetInstance(page);
        await moorhen.loadFiles([{ url: "/tests/test_data/5a3h.pdb", filename: "5a3h.pdb" }]);
        await page.evaluate(async targetId => {
            const instance = await (document.getElementById(targetId) as any).getMoorhenInstance();
            instance.dispatch({ type: "globalUI/setShownSidePanel", payload: "movie" });
        }, moorhen.elementId);
        const addKeyframe = page.getByRole("button", { name: "Keyframe from current view", exact: true });
        await addKeyframe.click();
        await page.evaluate(async targetId => {
            const instance = await (document.getElementById(targetId) as any).getMoorhenInstance();
            const { origin } = instance.store.getState().sceneSettings;
            instance.dispatch({ type: "sceneSettings/setOrigin", payload: [origin[0] + 10, origin[1], origin[2]] });
            await new Promise(resolve => setTimeout(resolve, 500));
        }, moorhen.elementId);
        await addKeyframe.click();
        await expect.poll(async () => (await movieState(page, moorhen.elementId)).keyframes).toBe(2);
        await expect(page.getByText(/2 keyframes · 3\.0s/)).toBeVisible();

        // A move: nothing to follow it with. A spin: cut to the next keyframe, or move to it
        const motions = page.locator("select").filter({ has: page.locator('option[value="rock"]') });
        await expect(motions).toHaveCount(2);
        // What a spin or a rock goes on to: the select after it
        const and = page.locator("select").filter({ has: page.locator('option:text-is("cut")') });
        await expect(and).toHaveCount(0);
        // Chosen, a spin goes on to the next keyframe: that is what is expected of it, and cutting is the choice
        await motions.first().selectOption("spin");
        await expect(and).toHaveValue("move");
        await expect(page.getByText(/2 keyframes · 6\.0s/), "the spin, and the move after it").toBeVisible();
        await and.selectOption("");
        await expect(page.getByText(/2 keyframes · 3\.0s/)).toBeVisible();
        // A rock in its place keeps the cut that was chosen
        await motions.first().selectOption("rock");
        await expect(and).toHaveValue("");
        await motions.first().selectOption("spin");
        await and.selectOption("move");
        await expect(page.getByText(/2 keyframes · 6\.0s/)).toBeVisible();
        const segment = () =>
            page.evaluate(async targetId => {
                const instance = await (document.getElementById(targetId) as any).getMoorhenInstance();
                const { path } = instance.store.getState().movie.document;
                return { keyframes: path.keyframes.length, segments: path.segments };
            }, moorhen.elementId);
        expect(await segment()).toEqual({ keyframes: 2, segments: [{ seconds: 3, motion: { kind: "spin" }, thenMove: 3 }] });

        // The last keyframe: "end", and after a motion of its own, "and end" - never a move
        await expect(motions.last().locator("option").first()).toHaveText("end");
        await motions.last().selectOption("rock");
        await expect(page.locator(".moorhen__movie-keyframes span").filter({ hasText: /^end$/ })).toBeVisible();
        await expect(and, "only the spin that has somewhere to go").toHaveCount(1);
        await motions.last().selectOption("");
        if (process.env.MOORHEN_E2E_SHOT) {
            await page.locator(".moorhen__movie-keyframes").evaluate(element => (element.scrollTop = 200));
            await page.screenshot({ path: process.env.MOORHEN_E2E_SHOT });
        }

        // Played: it turns where it is, and only then goes
        await page.evaluate(async targetId => {
            const instance = await (document.getElementById(targetId) as any).getMoorhenInstance();
            instance.dispatch({ type: "movie/updateSegment", payload: { index: 0, change: { seconds: 1, thenMove: 1 } } });
            const gl = instance.getVideoRecorderRef().current.glRef.current;
            const log: { at: number; x: number; playing: boolean }[] = [];
            (window as any).__spinLog = log;
            const frame = () => {
                log.push({ at: performance.now(), x: gl.cameraController.liveState.origin[0], playing: instance.store.getState().movie.isPlaying });
                requestAnimationFrame(frame);
            };
            requestAnimationFrame(frame);
        }, moorhen.elementId);
        await page.getByRole("button", { name: "Play", exact: true }).click();
        await expect.poll(async () => (await movieState(page, moorhen.elementId)).playing).toBe(true);
        await expect.poll(async () => (await movieState(page, moorhen.elementId)).playing, { timeout: 30_000 }).toBe(false);
        const log: { at: number; x: number; playing: boolean }[] = await page.evaluate(() => (window as any).__spinLog);
        const playing = log.filter(frame => frame.playing);
        const at = (from: number, to: number) => playing.filter(frame => frame.at - playing[0].at > from * 1000 && frame.at - playing[0].at < to * 1000);
        // Where the first keyframe looks: the view was on the second when Play was pressed
        const start: number = await page.evaluate(async targetId => {
            const instance = await (document.getElementById(targetId) as any).getMoorhenInstance();
            return instance.store.getState().movie.document.path.keyframes[0].origin[0];
        }, moorhen.elementId);
        for (const frame of at(0.1, 0.8)) expect(Math.abs(frame.x - start), "it does not leave while it spins").toBeLessThan(1e-6);
        const moving = at(1.3, 1.7);
        expect(moving.length).toBeGreaterThan(3);
        for (const frame of moving) {
            expect(Math.abs(frame.x - start), "then it is on its way").toBeGreaterThan(0.5);
            expect(Math.abs(frame.x - start)).toBeLessThan(9.5);
        }
        expect(Math.abs(log.at(-1).x - start), "and arrives").toBeCloseTo(10, 3);
    });

    test("several movies in a session: chosen at the top of the panel, keyframes from ticked snapshots, a list that scrolls, and a clone that halves nothing", async ({
        page,
    }) => {
        test.setTimeout(240_000);

        let moorhen = await startAndGetInstance(page);
        await moorhen.loadFiles([{ url: "/tests/test_data/5a3h.pdb", filename: "5a3h.pdb" }]);
        await page.evaluate(async targetId => {
            const instance = await (document.getElementById(targetId) as any).getMoorhenInstance();
            for (const name of ["First", "Second", "Third"]) instance.userScene.takeSnapshot(name);
            instance.dispatch({ type: "globalUI/setShownSidePanel", payload: "movie" });
        }, moorhen.elementId);
        const movies = () =>
            page.evaluate(async targetId => {
                const instance = await (document.getElementById(targetId) as any).getMoorhenInstance();
                const { movie } = instance.store.getState();
                return {
                    list: instance.movie.list.map((listed: any) => `${listed.name}:${listed.keyframes}${listed.isCurrent ? "*" : ""}`),
                    names: movie.document.path.keyframes.map((keyframe: any) => keyframe.lookName ?? "screen"),
                    seconds: movie.document.path.segments.map((segment: any) => `${segment.motion.kind} ${segment.seconds}`),
                };
            }, moorhen.elementId);

        // Two of the three snapshots ticked, added with one button, in the order they are listed
        await page.getByRole("button", { name: "Keyframes from snapshots" }).click();
        const add = page.getByRole("button", { name: /^Add (keyframe|\d+ keyframes)$/ });
        await expect(add, "nothing ticked, nothing to add").toBeDisabled();
        await page.locator(".moorhen__check-list label").filter({ hasText: "Third" }).click();
        await page.locator(".moorhen__check-list label").filter({ hasText: "First" }).click();
        await expect(add).toHaveText("Add 2 keyframes");
        await add.click();
        await expect(page.getByRole("checkbox", { name: "First", exact: true }), "the list closes").toHaveCount(0);
        await expect.poll(async () => (await movieState(page, moorhen.elementId)).thumbnails, { timeout: 30_000 }).toEqual([true, true]);
        expect((await movies()).names).toEqual(["First", "Third"]);

        // A clone: the move that led away from the first keyframe leads away from its copy, as long as it was
        await page.evaluate(async targetId => {
            const instance = await (document.getElementById(targetId) as any).getMoorhenInstance();
            instance.dispatch({ type: "movie/updateSegment", payload: { index: 0, change: { seconds: 5 } } });
        }, moorhen.elementId);
        await page.getByText("Keyframe 1", { exact: true }).click();
        await page.getByRole("button", { name: "Clone", exact: true }).first().click();
        await expect.poll(async () => (await movies()).seconds).toEqual(["hold 3", "move 5"]);

        // The keyframes are in a container of their own, which scrolls; what is above it stays where it is
        for (let count = 0; count < 4; count++) await page.getByRole("button", { name: "Keyframe from current view", exact: true }).click();
        await expect.poll(async () => (await movieState(page, moorhen.elementId)).keyframes).toBe(7);
        const list = page.locator(".moorhen__movie-keyframes");
        const scroll = await list.evaluate(element => {
            element.scrollTop = element.scrollHeight;
            return { scrolled: element.scrollTop, taller: element.scrollHeight > element.clientHeight, overflow: getComputedStyle(element).overflowY };
        });
        expect(scroll.overflow).toBe("auto");
        expect(scroll.taller, "seven keyframes do not fit").toBe(true);
        expect(scroll.scrolled, "and the list scrolls").toBeGreaterThan(0);
        await expect(page.getByLabel("Movie", { exact: true }), "the selector is still in view").toBeInViewport();
        await expect(page.getByRole("button", { name: "Play", exact: true })).toBeInViewport();

        // Another movie, started empty; the first is kept, and is put back as it was when chosen again
        await page.getByRole("textbox", { name: "Name" }).fill("Tour");
        await page.getByRole("textbox", { name: "Name" }).press("Enter");
        await page.getByRole("button", { name: "New movie" }).click();
        await expect.poll(async () => (await movies()).list).toEqual(["Tour:7", "Untitled movie:0*"]);
        await expect(page.getByText("No keyframes yet. Set up a view and add one.")).toBeVisible();
        await page.getByRole("button", { name: "Keyframe from current view", exact: true }).click();
        await expect.poll(async () => (await movies()).list).toEqual(["Tour:7", "Untitled movie:1*"]);
        await page.getByLabel("Movie", { exact: true }).selectOption({ label: "Tour" });
        await expect.poll(async () => (await movies()).list).toEqual(["Tour:7*", "Untitled movie:1"]);
        await expect(page.getByText("Keyframe 7", { exact: true })).toBeVisible();

        // Both are in the session, with which was being worked on
        const saved = await page.evaluate(async targetId => {
            const instance = await (document.getElementById(targetId) as any).getMoorhenInstance();
            const { moorhensession } = await import("/src/protobuf/MoorhenSession.js");
            const session = await instance.getTimeCapsuleRef().current.fetchSession(true);
            const bytes = moorhensession.Session.encode(moorhensession.Session.fromObject(session)).finish();
            let binary = "";
            for (let i = 0; i < bytes.length; i += 0x8000) binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
            return btoa(binary);
        }, moorhen.elementId);
        moorhen = await startAndGetInstance(page);
        const status = await page.evaluate(
            async ([targetId, base64]) => {
                const instance = await (document.getElementById(targetId) as any).getMoorhenInstance();
                const { MoorhenTimeCapsule } = await import("/src/utils/MoorhenTimeCapsule.ts");
                const bytes = Uint8Array.from(atob(base64), character => character.charCodeAt(0));
                return MoorhenTimeCapsule.loadSessionFromArrayBuffer(bytes.buffer, instance);
            },
            [moorhen.elementId, saved]
        );
        expect(status).toBe(0);
        expect((await movies()).list).toEqual(["Tour:7*", "Untitled movie:1"]);

        // Deleting the one worked on leaves the other
        await page.evaluate(async targetId => {
            const instance = await (document.getElementById(targetId) as any).getMoorhenInstance();
            instance.dispatch({ type: "globalUI/setShownSidePanel", payload: "movie" });
        }, moorhen.elementId);
        // Asked first: cancelled, both are still there
        const deleteMovie = page.getByRole("button", { name: "Delete movie" });
        await deleteMovie.first().click();
        await expect(page.getByText('Delete "Tour" and its 7 keyframes?')).toBeVisible();
        await page.getByRole("button", { name: "Cancel", exact: true }).click();
        expect((await movies()).list).toEqual(["Tour:7*", "Untitled movie:1"]);
        await deleteMovie.first().click();
        await deleteMovie.last().click();
        await expect.poll(async () => (await movies()).list).toEqual(["Untitled movie:1*"]);
    });

    test("a session holds the movie: loaded into a new page its keyframes are shown alone and it plays", async ({
        page,
    }) => {
        test.setTimeout(300_000);

        let moorhen = await startAndGetInstance(page);
        await moorhen.loadFiles([{ url: "/tests/test_data/5a3h.pdb", filename: "5a3h.pdb" }]);
        const showPanel = (targetId: string) =>
            page.evaluate(async id => {
                const instance = await (document.getElementById(id) as any).getMoorhenInstance();
                instance.dispatch({ type: "globalUI/setShownSidePanel", payload: "movie" });
            }, targetId);
        await showPanel(moorhen.elementId);

        // Two keyframes from the screen, the second with spheres; the first is then shown, alone
        const addKeyframe = page.getByRole("button", { name: "Keyframe from current view", exact: true });
        await addKeyframe.click();
        await expect.poll(async () => (await movieState(page, moorhen.elementId)).keyframes).toBe(1);
        await page.evaluate(async targetId => {
            const instance = await (document.getElementById(targetId) as any).getMoorhenInstance();
            const molecule = instance.getMoleculeList()[0];
            await instance.representation.create(molecule.uniqueId, { representationStyle: "VdwSpheres", cid: "//A/10-20" });
        }, moorhen.elementId);
        await addKeyframe.click();
        await expect.poll(async () => (await movieState(page, moorhen.elementId)).keyframes).toBe(2);
        await page.getByText("Keyframe 1", { exact: true }).click();
        await expect.poll(async () => (await movieState(page, moorhen.elementId)).spheresCount).toBe(0);
        const before = await movieState(page, moorhen.elementId);
        expect([before.selectedScene, before.selectedKeyframe, before.thumbnails]).toEqual(["movie", 0, [true, true]]);

        // The session as a file (protobuf), and the movie as the store has it
        const saved = await page.evaluate(async targetId => {
            const instance = await (document.getElementById(targetId) as any).getMoorhenInstance();
            const { moorhensession } = await import("/src/protobuf/MoorhenSession.js");
            const session = await instance.getTimeCapsuleRef().current.fetchSession(true);
            const bytes = moorhensession.Session.encode(moorhensession.Session.fromObject(session)).finish();
            let binary = "";
            for (let i = 0; i < bytes.length; i += 0x8000) binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
            return { session: btoa(binary), movie: JSON.stringify(instance.store.getState().movie.document) };
        }, moorhen.elementId);
        expect(Buffer.from(saved.session, "base64").includes('"movies":['), "the session file holds the movie").toBe(true);

        // A new page, with nothing: the session brings the molecule, the scenes and the movie
        moorhen = await startAndGetInstance(page);
        expect((await movieState(page, moorhen.elementId).catch(() => null))?.keyframes ?? 0).toBe(0);
        const status = await page.evaluate(
            async ([targetId, base64]) => {
                const instance = await (document.getElementById(targetId) as any).getMoorhenInstance();
                const { MoorhenTimeCapsule } = await import("/src/utils/MoorhenTimeCapsule.ts");
                const bytes = Uint8Array.from(atob(base64), character => character.charCodeAt(0));
                return MoorhenTimeCapsule.loadSessionFromArrayBuffer(bytes.buffer, instance);
            },
            [moorhen.elementId, saved.session]
        );
        expect(status).toBe(0);
        await showPanel(moorhen.elementId);
        const loaded = await page.evaluate(async targetId => {
            const instance = await (document.getElementById(targetId) as any).getMoorhenInstance();
            return JSON.stringify(instance.store.getState().movie.document);
        }, moorhen.elementId);
        expect(loaded, "the movie as it was saved, pictures and all").toBe(saved.movie);
        let state = await movieState(page, moorhen.elementId);
        expect([state.selectedScene, state.selectedKeyframe, state.spheresCount, state.thumbnails]).toEqual(["movie", 0, 0, [true, true]]);
        await expect(page.getByText("Keyframe 1", { exact: true })).toBeVisible();
        await expect(page.getByText("Keyframe 2", { exact: true })).toBeVisible();

        // Its keyframes are shown alone, over the molecule the session restored
        await page.getByText("Keyframe 2", { exact: true }).click();
        await expect.poll(async () => (await movieState(page, moorhen.elementId)).spheresCount).toBe(1);
        await page.getByText("Keyframe 1", { exact: true }).click();
        await expect.poll(async () => (await movieState(page, moorhen.elementId)).spheresCount).toBe(0);

        // And it plays, ending as the second
        await page.getByRole("button", { name: "Play", exact: true }).click();
        await expect(page.getByText("Played", { exact: true })).toBeVisible({ timeout: 60_000 });
        state = await movieState(page, moorhen.elementId);
        expect([state.spheresCount, state.spheresFade, state.selectedKeyframe, state.stageSize]).toEqual([1, 1, 1, before.stageSize + 1]);
    });
});
