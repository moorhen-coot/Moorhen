/*
 * The stage a movie with looks plays on: built from the looks of its keyframes (snapshots), shown
 * through the scene manager. Everything a look shows is on it, drawn once; what a keyframe's look
 * does not show is there and not seen.
 */
import type { SceneContent } from "@/store/userSceneFormat";
import { MOVIE_SCENE_ID } from "@/store/userScenesSlice";
import type { MoleculeRepresentation } from "@/utils/Representation/MoorhenMoleculeRepresentation";
import { compileMovie, keyframeFromSnapshot, stageAt } from "@/utils/movieCompile";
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

    test("is part of a scene: leaving and coming back shows it as it was left", async () => {
        const userScene = cloud.instance.userScene;
        const uniqueId = shown()[0].uniqueId;
        shown()[0].setFade(0.5);

        await userScene.select("Model Building");
        await userScene.select("General");
        expect(shown().find(representation => representation.uniqueId === uniqueId).fade).toBe(0.5);
    });
});
