/*
 * The stage a movie with looks plays on: built from the looks of its keyframes (snapshots), shown
 * through the scene manager. Everything a look shows is on it, drawn once; what a keyframe's look
 * does not show is there and not seen.
 */
import type { SceneContent } from "@/store/userSceneFormat";
import { MOVIE_SCENE_ID } from "@/store/userScenesSlice";
import type { MoleculeRepresentation } from "@/utils/Representation/MoorhenMoleculeRepresentation";
import { compileMovie, keyframeFromScreen, keyframeFromSnapshot, lookAt, lookFades, stageAt } from "@/utils/movieCompile";
import { emptyMovie } from "@/utils/movieDocument";
import { addKeyframe } from "@/utils/movieEditing";
import { type CloudInstance, createCloudInstance, jobUrl, loadCootModules } from "./cloudHost/cloudHostHarness";

jest.setTimeout(120000);

let cloud: CloudInstance;
let moleculeUid: string;

beforeAll(loadCootModules);

beforeEach(async () => {
    cloud = await createCloudInstance();
    await cloud.instance.files.loadFiles({ url: jobUrl("5a3h.pdb"), filename: "molecule.pdb" }, "cloud");
    moleculeUid = cloud.instance.getMoleculeList()[0].uniqueId;
});

afterEach(async () => {
    await cloud.cleanup();
});

const snapshotContent = (id: string): SceneContent => cloud.store.getState().userScenes.snapshots.find(scene => scene.id === id).content;

const shown = (): MoleculeRepresentation[] => cloud.instance.representation.getList(moleculeUid);

/** Two snapshots of the General scene: as loaded, then with spheres on one residue added */
const twoLooks = async () => {
    const userScene = cloud.instance.userScene;
    const plain = userScene.takeSnapshot("Plain");
    await cloud.instance.representation.create(moleculeUid, { representationStyle: "VdwSpheres", cid: "//A/10" });
    const spheres = userScene.takeSnapshot("Spheres");
    const document = [plain, spheres].reduce(
        (movie, id) => addKeyframe(movie, keyframeFromSnapshot(snapshotContent(id), id)),
        emptyMovie("Test")
    );
    return compileMovie(document);
};

describe("showing the stage", () => {
    test("builds what a look shows that the screen does not, and keeps what is drawn", async () => {
        const userScene = cloud.instance.userScene;
        const compiled = await twoLooks();
        const before = shown();
        // The second look is the first plus the spheres: nothing is on the stage twice
        expect(compiled.stage.sections.representations).toHaveLength(before.length);

        expect(await userScene.showMovieStage(stageAt(compiled, 0), "Movie: test")).toBe(true);
        expect(userScene.selected).toBe(MOVIE_SCENE_ID);
        expect(userScene.isMovieStageShown(compiled.stage)).toBe(true);

        // The very representations that were drawn, under the stage's ids: none was rebuilt
        const after = shown();
        expect(new Set(after)).toEqual(new Set(before));
        expect(after.map(representation => representation.uniqueId).sort()).toEqual(
            compiled.stage.sections.representations.map(({ params }) => params.uniqueId).sort()
        );
    });

    test("shows the keyframe it is asked for: what its look lacks is drawn and not seen", async () => {
        const userScene = cloud.instance.userScene;
        const compiled = await twoLooks();
        await userScene.showMovieStage(stageAt(compiled, 0), "Movie: test");

        const spheres = shown().find(representation => representation.style === "VdwSpheres");
        const others = shown().filter(representation => representation !== spheres);
        expect(spheres.fade).toBe(0);
        expect(spheres.buffers.length).toBeGreaterThan(0);
        expect(spheres.buffers.every(buffer => buffer.alphaMultiplier === 0)).toBe(true);
        expect(others.every(representation => representation.fade === 1)).toBe(true);

        // On reaching the second keyframe they are seen, with nothing built
        const buffers = spheres.buffers;
        userScene.applyMovieLook(compiled.looks[1], compiled.fades[1]);
        expect(spheres.fade).toBe(1);
        expect(spheres.buffers).toBe(buffers);
        expect(spheres.buffers.every(buffer => buffer.alphaMultiplier === 1)).toBe(true);
    });

    test("builds a representation the screen lacks already faded out", async () => {
        const userScene = cloud.instance.userScene;
        const compiled = await twoLooks();
        // From a scene without the spheres: the stage has to build them
        await userScene.select("Model Building");
        expect(shown().some(representation => representation.style === "VdwSpheres")).toBe(false);

        await userScene.showMovieStage(stageAt(compiled, 0), "Movie: test");
        const spheres = shown().find(representation => representation.style === "VdwSpheres");
        expect(spheres).toBeDefined();
        expect(spheres.buffers.length).toBeGreaterThan(0);
        expect(spheres.buffers.every(buffer => buffer.alphaMultiplier === 0)).toBe(true);
    });

    test("is not the stage any more once a representation was removed, and is again when shown again", async () => {
        const userScene = cloud.instance.userScene;
        const compiled = await twoLooks();
        await userScene.showMovieStage(stageAt(compiled, 0), "Movie: test");

        const spheres = shown().find(representation => representation.style === "VdwSpheres");
        await cloud.instance.representation.delete(spheres.uniqueId);
        expect(userScene.isMovieStageShown(compiled.stage)).toBe(false);

        await userScene.showMovieStage(stageAt(compiled, 1), "Movie: test");
        expect(userScene.isMovieStageShown(compiled.stage)).toBe(true);
        expect(shown().find(representation => representation.style === "VdwSpheres").fade).toBe(1);
    });

    test("is refused while a movie plays, but a look can still be put on it", async () => {
        const { setMoviePlaying } = await import("@/store/movieSlice");
        const userScene = cloud.instance.userScene;
        const compiled = await twoLooks();
        await userScene.showMovieStage(stageAt(compiled, 0), "Movie: test");

        cloud.store.dispatch(setMoviePlaying(true));
        expect(await userScene.showMovieStage(stageAt(compiled, 1), "Movie: test")).toBe(false);
        userScene.applyMovieLook(compiled.looks[1], compiled.fades[1]);
        expect(shown().find(representation => representation.style === "VdwSpheres").fade).toBe(1);
        cloud.store.dispatch(setMoviePlaying(false));
    });
});

describe("a keyframe shown alone", () => {
    /** The same two looks, as a movie document */
    const twoKeyframes = () => {
        const userScene = cloud.instance.userScene;
        const plain = userScene.takeSnapshot("Plain");
        return cloud.instance.representation.create(moleculeUid, { representationStyle: "VdwSpheres", cid: "//A/10" }).then(() => {
            const spheres = userScene.takeSnapshot("Spheres");
            return [plain, spheres].reduce(
                (movie, id) => addKeyframe(movie, keyframeFromSnapshot(snapshotContent(id), id)),
                emptyMovie("Test")
            );
        });
    };

    test("shows only what the keyframe shows, keeping what is drawn, and the stage is built from it and taken down", async () => {
        const userScene = cloud.instance.userScene;
        const document = await twoKeyframes();
        const { keyframes } = document.path;
        const compiled = compileMovie(document);
        const withSpheres = shown();
        const spheres = withSpheres.find(representation => representation.style === "VdwSpheres");

        // The first keyframe: the screen without the spheres, the rest untouched
        const first = lookAt(keyframes, 0);
        expect(userScene.isMovieStageShown(first, true)).toBe(false);
        expect(await userScene.showMovieStage(first, "Movie: test")).toBe(true);
        expect(userScene.isMovieStageShown(first, true)).toBe(true);
        expect(shown().some(representation => representation.style === "VdwSpheres")).toBe(false);
        expect(new Set(shown())).toEqual(new Set(withSpheres.filter(representation => representation !== spheres)));
        const kept = shown();

        // Not the second one, which has more; and not the stage
        expect(userScene.isMovieStageShown(lookAt(keyframes, 1), true)).toBe(false);
        expect(userScene.isMovieStageShown(compiled.stage)).toBe(false);

        // The stage, to play: what the keyframe has is kept, the spheres are built, not seen
        await userScene.showMovieStage(stageAt(compiled, 0), "Movie: test");
        expect(userScene.isMovieStageShown(compiled.stage)).toBe(true);
        expect(shown().filter(representation => representation.style !== "VdwSpheres")).toEqual(expect.arrayContaining(kept));
        expect(shown().find(representation => representation.style === "VdwSpheres").fade).toBe(0);
        // With the stage shown the first keyframe is not shown alone: the spheres are there
        expect(userScene.isMovieStageShown(first, true)).toBe(false);

        // The movie ended on the second keyframe: the stage's representations are that keyframe's
        const second = lookAt(keyframes, 1);
        const onStage = shown();
        await userScene.showMovieStage(second, "Movie: test");
        expect(userScene.isMovieStageShown(second, true)).toBe(true);
        expect(new Set(shown())).toEqual(new Set(onStage));
        expect(shown().every(representation => representation.fade === 1)).toBe(true);
    });

    test("is not shown any more once the screen was changed, and showing it again puts it back", async () => {
        const userScene = cloud.instance.userScene;
        const { keyframes } = (await twoKeyframes()).path;
        const second = lookAt(keyframes, 1);
        await userScene.showMovieStage(second, "Movie: test");

        // Something added, something hidden: either way the screen is no longer the keyframe
        const added = await cloud.instance.representation.create(moleculeUid, { representationStyle: "CBs", cid: "//A/20" });
        expect(userScene.isMovieStageShown(second, true)).toBe(false);
        await cloud.instance.representation.delete(added);
        expect(userScene.isMovieStageShown(second, true)).toBe(true);
        shown()
            .find(representation => representation.style === "VdwSpheres")
            .hide();
        expect(userScene.isMovieStageShown(second, true)).toBe(false);

        await userScene.showMovieStage(second, "Movie: test");
        expect(userScene.isMovieStageShown(second, true)).toBe(true);
        expect(shown().find(representation => representation.style === "VdwSpheres").visible).toBe(true);
    });

    test("a keyframe taken from the screen is what is shown, and shows it again from another scene", async () => {
        const userScene = cloud.instance.userScene;
        await cloud.instance.representation.create(moleculeUid, { representationStyle: "VdwSpheres", cid: "//A/10" });
        const styles = () =>
            shown()
                .map(representation => representation.style)
                .sort();
        const taken = styles();
        const camera = { quat: [0, 0, 0, 1], origin: [0, 0, 0], zoom: 1, clipFront: 10, clipBack: 20, fogFront: 8, fogBack: 21 };
        const keyframe = keyframeFromScreen(camera as Parameters<typeof keyframeFromScreen>[0], userScene.shownContent());
        expect(keyframe.look.sections.representations).toHaveLength(taken.length);
        expect(Object.values(lookFades(keyframe.look)).every(fade => fade === 1)).toBe(true);
        // Nothing was switched to take it
        expect(userScene.selected).not.toBe(MOVIE_SCENE_ID);

        await userScene.select("Model Building");
        expect(await userScene.showMovieStage(keyframe.look, "Movie: test")).toBe(true);
        expect(userScene.selected).toBe(MOVIE_SCENE_ID);
        expect(styles()).toEqual(taken);
        expect(userScene.isMovieStageShown(keyframe.look, true)).toBe(true);
    });
});

describe("the same representation at another opacity", () => {
    test("is one representation on the stage, and is kept - its opacity set - from keyframe to stage to keyframe", async () => {
        const userScene = cloud.instance.userScene;
        const camera = { quat: [0, 0, 0, 1], origin: [0, 0, 0], zoom: 1, clipFront: 10, clipBack: 20, fogFront: 8, fogBack: 21 };
        const keyframeNow = () => keyframeFromScreen(camera as Parameters<typeof keyframeFromScreen>[0], userScene.shownContent());
        const uid = await cloud.instance.representation.create(moleculeUid, { representationStyle: "VdwSpheres", cid: "//A/10" });
        const spheres = shown().find(representation => representation.uniqueId === uid);
        const solid = keyframeNow();
        spheres.setNonCustomOpacity(0.8);
        const seeThrough = keyframeNow();
        const document = [solid, seeThrough].reduce((movie, keyframe) => addKeyframe(movie, keyframe), emptyMovie("Test"));
        const compiled = compileMovie(document);
        const all = shown();

        // One of them on the stage, solid, at 80% at the second keyframe
        const onStage = compiled.stage.sections.representations.filter(({ params }) => params.representationStyle === "VdwSpheres");
        expect(onStage).toHaveLength(1);
        expect(onStage[0].params.nonCustomOpacity).toBe(1);
        expect(compiled.fades.map(fades => fades[onStage[0].params.uniqueId])).toEqual([1, 0.8]);

        // The first keyframe alone: the spheres on screen are kept, solid again - nothing is built
        await userScene.showMovieStage(lookAt(document.path.keyframes, 0), "Movie: test");
        expect(new Set(shown())).toEqual(new Set(all));
        expect([spheres.nonCustomOpacity, spheres.fade]).toEqual([1, 1]);
        expect(spheres.buffers.every(buffer => !buffer.transparent)).toBe(true);

        // The stage, as it is when the movie ends: the same spheres, solid and faded to 80%
        await userScene.showMovieStage(stageAt(compiled, 1), "Movie: test");
        expect(userScene.isMovieStageShown(compiled.stage)).toBe(true);
        expect(new Set(shown())).toEqual(new Set(all));
        expect([spheres.nonCustomOpacity, spheres.fade]).toEqual([1, 0.8]);
        expect(spheres.buffers.every(buffer => buffer.transparent && buffer.alphaMultiplier === 0.8)).toBe(true);

        // The second keyframe alone: still the same spheres, at 80% of their own and not faded
        const second = lookAt(document.path.keyframes, 1);
        await userScene.showMovieStage(second, "Movie: test");
        expect(userScene.isMovieStageShown(second, true)).toBe(true);
        expect(new Set(shown())).toEqual(new Set(all));
        expect([spheres.nonCustomOpacity, spheres.fade]).toEqual([0.8, 1]);
        expect(spheres.buffers.every(buffer => buffer.transparent && (buffer.alphaMultiplier ?? 1) === 1)).toBe(true);
    });
});

describe("a fade", () => {
    test("stays through a redraw, and is saved with the representation only when it is not 1", async () => {
        const representation = shown()[0];
        expect(representation.backup().fade).toBeUndefined();

        representation.setFade(0.25);
        expect(representation.backup().fade).toBe(0.25);
        await representation.redraw();
        expect(representation.buffers.length).toBeGreaterThan(0);
        expect(representation.buffers.every(buffer => buffer.alphaMultiplier === 0.25)).toBe(true);

        representation.resetFade();
        expect(representation.backup().fade).toBeUndefined();
        expect(representation.buffers.every(buffer => buffer.alphaMultiplier === 1)).toBe(true);
    });

    test("keeps a representation see-through when its own opacity becomes solid, until the fade ends", async () => {
        // Its fade unchanged is not given to the buffers again: the opacity must not mark them solid, or WebGL
        // draws a half-faded object in the opaque pass, hiding what is behind it
        const representation = shown()[0];
        representation.setNonCustomOpacity(0.5);
        representation.setFade(0.5);
        representation.setNonCustomOpacity(1);
        representation.setFade(0.5);
        expect(representation.buffers.length).toBeGreaterThan(0);
        expect(representation.buffers.every(buffer => buffer.transparent && buffer.alphaMultiplier === 0.5)).toBe(true);

        representation.resetFade();
        expect(representation.buffers.every(buffer => !buffer.transparent)).toBe(true);
    });

    test("is part of a scene: leaving and coming back shows it as it was left", async () => {
        const userScene = cloud.instance.userScene;
        const uniqueId = shown()[0].uniqueId;
        shown()[0].setFade(0.5);

        await userScene.select("Model Building");
        await userScene.select("General");
        expect(shown().find(representation => representation.uniqueId === uniqueId).fade).toBe(0.5);
    });
});
