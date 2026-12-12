import { type Page, expect, test } from "@playwright/test";
import { startAndGetInstance } from "./helpers";

/**
 * A movie whose keyframes are snapshots (src/.roadmaps/movie-snapshots.md).
 *
 * Two snapshots of one scene: as loaded on a black background, then with spheres on a residue on a
 * white one. Made into two keyframes from the movie panel, the movie is played: the spheres, which
 * the first snapshot does not have, are on the movie's stage from the start and fade in, the
 * background goes from one colour to the other, and the movie ends as the second snapshot.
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
    stageSize: number;
    playing: boolean;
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
        };
    }, elementId);

test.describe("a movie with keyframes from snapshots", () => {
    test("builds its stage, fades in what the second snapshot adds, and ends as the second snapshot", async ({ page }) => {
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

        const fromSnapshot = page.getByLabel("Add keyframe from snapshot");
        await expect(fromSnapshot).toBeVisible();

        // The first keyframe: the stage is built and shown as the first snapshot
        await fromSnapshot.selectOption({ label: "Plain" });
        await expect.poll(async () => (await movieState(page, moorhen.elementId)).selectedScene).toBe("movie");
        await expect.poll(async () => (await movieState(page, moorhen.elementId)).thumbnails).toEqual([true]);
        let state = await movieState(page, moorhen.elementId);
        expect(state.hasLooks).toEqual([true]);
        expect(state.spheresCount, "the first snapshot has no spheres, and nothing else is on the stage yet").toBe(0);
        expect(state.storeBackground.slice(0, 3)).toEqual([0, 0, 0]);

        // The second: the spheres join the stage, and the screen is the second snapshot
        await fromSnapshot.selectOption({ label: "Spheres" });
        await expect.poll(async () => (await movieState(page, moorhen.elementId)).thumbnails).toEqual([true, true]);
        state = await movieState(page, moorhen.elementId);
        expect(state.spheresCount).toBe(1);
        expect(state.spheresFade).toBe(1);
        expect(state.storeBackground.slice(0, 3)).toEqual([1, 1, 1]);

        // Back to the first keyframe: the spheres stay on the stage, unseen
        await page.getByText("Keyframe 1", { exact: true }).click();
        await expect.poll(async () => (await movieState(page, moorhen.elementId)).spheresFade).toBe(0);
        state = await movieState(page, moorhen.elementId);
        expect(state.spheresCount).toBe(1);
        expect(state.storeBackground.slice(0, 3)).toEqual([0, 0, 0]);
        expect(state.shadows, "the first keyframe's look has no shadows").toBe(false);

        // Play: three seconds from the first to the second
        await page.getByRole("button", { name: "Play", exact: true }).click();
        await expect.poll(async () => (await movieState(page, moorhen.elementId)).playing).toBe(true);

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
            onTheWay.every(sample => sample.spheresCount === 1),
            "nothing is built while the movie plays"
        ).toBe(true);

        // At the end: the second snapshot, store and renderer agreeing
        await expect(page.getByText("Played", { exact: true })).toBeVisible({ timeout: 20_000 });
        state = await movieState(page, moorhen.elementId);
        expect(state.playing).toBe(false);
        expect(state.spheresFade).toBe(1);
        expect(state.storeBackground.slice(0, 3)).toEqual([1, 1, 1]);
        expect(state.rendererBackground.slice(0, 3)).toEqual([1, 1, 1]);
        expect(state.shadows, "the second keyframe's shadows are on once it is reached").toBe(true);
        expect(state.selectedScene).toBe("movie");

        // A keyframe that only moves the camera keeps the look of the keyframe before it
        await page.getByRole("button", { name: "Add keyframe", exact: true }).click();
        await expect.poll(async () => (await movieState(page, moorhen.elementId)).keyframes).toBe(3);
        await expect.poll(async () => (await movieState(page, moorhen.elementId)).thumbnails).toEqual([true, true, true]);
        state = await movieState(page, moorhen.elementId);
        expect(state.hasLooks).toEqual([true, true, false]);
        expect(state.spheresFade).toBe(1);
        await expect(page.getByText("Look: Spheres (kept, camera only)")).toBeVisible();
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

        const fromSnapshot = page.getByLabel("Add keyframe from snapshot");
        await fromSnapshot.selectOption({ label: "Plain" });
        await expect.poll(async () => (await movieState(page, moorhen.elementId)).thumbnails).toEqual([true]);
        await fromSnapshot.selectOption({ label: "Spheres" });
        await expect.poll(async () => (await movieState(page, moorhen.elementId)).thumbnails).toEqual([true, true]);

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

    test("a movie made in the movie scene plays as before, and keeps that scene when it gets a snapshot keyframe", async ({ page }) => {
        test.setTimeout(240_000);

        const moorhen = await startAndGetInstance(page);
        await moorhen.loadFiles([{ url: "/tests/test_data/5a3h.pdb", filename: "5a3h.pdb" }]);
        await page.evaluate(async targetId => {
            const host = document.getElementById(targetId) as any;
            const instance = await host.getMoorhenInstance();
            instance.dispatch({ type: "globalUI/setShownSidePanel", payload: "movie" });
        }, moorhen.elementId);

        // Two keyframes captured from the view: the movie scene is a copy of the scene shown
        const addKeyframe = page.getByRole("button", { name: "Add keyframe", exact: true });
        await addKeyframe.click();
        await expect.poll(async () => (await movieState(page, moorhen.elementId)).keyframes).toBe(1);
        await addKeyframe.click();
        await expect.poll(async () => (await movieState(page, moorhen.elementId)).keyframes).toBe(2);
        let state = await movieState(page, moorhen.elementId);
        expect(state.selectedScene).toBe("movie");
        expect(state.hasLooks).toEqual([false, false]);
        const sceneSize = state.stageSize;

        await page.getByRole("button", { name: "Play", exact: true }).click();
        await expect(page.getByText("Played", { exact: true })).toBeVisible({ timeout: 20_000 });
        state = await movieState(page, moorhen.elementId);
        expect(state.playing).toBe(false);
        expect(state.stageSize, "playing a movie without looks builds nothing").toBe(sceneSize);

        // A snapshot with spheres, from another scene, added as a third keyframe
        await page.evaluate(async targetId => {
            const host = document.getElementById(targetId) as any;
            const instance = await host.getMoorhenInstance();
            const molecule = instance.getMoleculeList()[0];
            await instance.userScene.select("General");
            await instance.representation.create(molecule.uniqueId, { representationStyle: "VdwSpheres", cid: "//A/10-20" });
            instance.userScene.takeSnapshot("Spheres");
        }, moorhen.elementId);
        await page.getByLabel("Add keyframe from snapshot").selectOption({ label: "Spheres" });
        await expect.poll(async () => (await movieState(page, moorhen.elementId)).keyframes).toBe(3);
        await expect.poll(async () => (await movieState(page, moorhen.elementId)).spheresFade).toBe(1);

        // The movie scene became the look of the first keyframe: the first two keyframes still
        // show it, without the spheres
        state = await movieState(page, moorhen.elementId);
        expect(state.hasLooks).toEqual([true, false, true]);
        await page.getByText("Keyframe 2", { exact: true }).click();
        await expect.poll(async () => (await movieState(page, moorhen.elementId)).spheresFade).toBe(0);
        state = await movieState(page, moorhen.elementId);
        expect(state.stageSize, "the stage is the movie scene plus the spheres").toBe(sceneSize + 1);
    });
});
