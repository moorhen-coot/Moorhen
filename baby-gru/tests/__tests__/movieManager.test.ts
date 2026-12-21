/*
 * The movie manager (`moorhenInstance.movie`, src/InstanceManager/MovieManager.ts), as far as it goes without a
 * 3D view: a movie whose keyframes are views only is given the scene it plays in as the look of its first
 * keyframe, so there is one kind of movie. Playing and showing keyframes need a renderer: tests/e2e/movie-snapshots.spec.ts.
 */
import { MOVIE_SCENE_ID } from "@/store/userScenesSlice";
import { appendKeyframe, newMovie, updateKeyframe } from "@/store/movieSlice";
import { SNAPSHOT_KEYFRAME_PAUSE, movieDuration } from "@/utils/cameraPath";
import type { Keyframe } from "@/utils/cameraPath";
import { compileMovie, keyframeFromSnapshot, movieNeedsLook } from "@/utils/movieCompile";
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

const view = (zoom: number): Keyframe => ({
    quat: [0, 0, 0, 1] as unknown as Keyframe["quat"],
    origin: [0, 0, 0],
    zoom,
    clipFront: 8,
    clipBack: 21,
    fogFront: 8,
    fogBack: 21,
});

const keyframes = () => cloud.store.getState().movie.document.path.keyframes;

/** A movie as one made before keyframes held looks: views only */
const viewsOnly = (count: number) => {
    cloud.store.dispatch(newMovie());
    for (let index = 0; index < count; index++) cloud.store.dispatch(appendKeyframe(view(index + 1)));
};

describe("a movie whose keyframes are views only", () => {
    test("takes the movie scene as the look of its first keyframe, which the others keep", async () => {
        const { userScene, movie, representation } = cloud.instance;
        await userScene.createMovieScene("Movie: test");
        const inMovieScene = representation.getList(moleculeUid).length;
        // Something else is on screen when the movie is taken up again
        await userScene.select("General");
        await representation.create(moleculeUid, { representationStyle: "VdwSpheres", cid: "//A/10" });
        viewsOnly(3);
        expect(movieNeedsLook(movie.document)).toBe(true);

        expect(movie.adoptSceneAsLook()).toBe(true);

        expect(keyframes().map(keyframe => !!keyframe.look)).toEqual([true, false, false]);
        const look = keyframes()[0].look;
        expect(look.sections.representations).toHaveLength(inMovieScene);
        expect(look.sections.representations.some(({ params }) => params.representationStyle === "VdwSpheres")).toBe(false);
        expect(look).not.toHaveProperty("camera");
        // Not from a snapshot, so it does not say it is
        expect(keyframes()[0].lookName).toBeUndefined();
        // Its view is kept
        expect(keyframes()[0].zoom).toBe(1);
        // And it now plays on a stage, like any movie
        expect(compileMovie(movie.document).stage.sections.representations).toHaveLength(inMovieScene);
        expect(compileMovie(movie.document).looks.every(Boolean)).toBe(true);
    });

    test("takes what is shown when the session has no movie scene", async () => {
        const { userScene, movie, representation } = cloud.instance;
        await representation.create(moleculeUid, { representationStyle: "VdwSpheres", cid: "//A/10" });
        viewsOnly(2);
        expect(userScene.list.some(scene => scene.id === MOVIE_SCENE_ID)).toBe(false);

        expect(movie.adoptSceneAsLook()).toBe(true);

        const look = keyframes()[0].look;
        expect(look.sections.representations).toHaveLength(representation.getList(moleculeUid).length);
        expect(look.sections.representations.some(({ params }) => params.representationStyle === "VdwSpheres")).toBe(true);
        // Nothing was switched to do it
        expect(userScene.selected).toBe("General");
    });

    test("is given a look once: the second time there is nothing to do", () => {
        viewsOnly(2);
        expect(cloud.instance.movie.adoptSceneAsLook()).toBe(true);
        const adopted = keyframes()[0];
        expect(cloud.instance.movie.adoptSceneAsLook()).toBe(false);
        expect(keyframes()[0]).toBe(adopted);
    });

    test("keeps the fades set by hand on its keyframes, which say how solid the look's representations are there", async () => {
        const { movie, representation } = cloud.instance;
        const faded = representation.getList(moleculeUid)[0].uniqueId;
        viewsOnly(2);
        cloud.store.dispatch(updateKeyframe({ index: 1, keyframe: { ...keyframes()[1], opacity: { [faded]: 0.25 } } }));

        movie.adoptSceneAsLook();

        expect(keyframes()[1].opacity).toEqual({ [faded]: 0.25 });
        const compiled = compileMovie(movie.document);
        const fades = compiled.fades.map(ofKeyframe => Object.values(ofKeyframe).sort());
        expect(fades[0].every(fade => fade === 1)).toBe(true);
        expect(fades[1][0]).toBe(0.25);
        expect(fades[1].slice(1).every(fade => fade === 1)).toBe(true);
    });
});

describe("a movie that needs no look", () => {
    test("is left alone when it has no keyframe", () => {
        cloud.store.dispatch(newMovie());
        expect(cloud.instance.movie.adoptSceneAsLook()).toBe(false);
        expect(keyframes()).toEqual([]);
    });

    test("is left alone when a keyframe has a look, wherever it is", () => {
        const { userScene, movie } = cloud.instance;
        const id = userScene.takeSnapshot("Plain");
        const snapshot = userScene.snapshots.find(scene => scene.id === id);
        cloud.store.dispatch(newMovie());
        cloud.store.dispatch(appendKeyframe(view(1)));
        cloud.store.dispatch(appendKeyframe(keyframeFromSnapshot(snapshot.content, snapshot.name)));
        const before = keyframes();

        expect(movie.adoptSceneAsLook()).toBe(false);
        expect(keyframes()).toBe(before);
    });
});

describe("without a 3D view", () => {
    test("nothing is captured, shown or played, and the status says why", async () => {
        const { movie } = cloud.instance;
        viewsOnly(2);

        expect(movie.addKeyframe()).toBeNull();
        expect(cloud.store.getState().movie.status).toBe("No 3D view yet");
        expect(keyframes()).toHaveLength(2);
        expect(movie.updateKeyframe(0)).toBe(false);
        expect(await movie.showKeyframe(0)).toBe(false);
        expect(await movie.play()).toBe(false);
        expect(await movie.exportMp4()).toBeNull();
        expect(cloud.store.getState().movie.isPlaying).toBe(false);
        expect(cloud.store.getState().movie.busy).toBe(false);
        expect(movie.isPreviewing).toBe(false);
    });

    test("a snapshot is still made into a keyframe: it is data", async () => {
        const { userScene, movie } = cloud.instance;
        const id = userScene.takeSnapshot("Plain");
        cloud.store.dispatch(newMovie());

        expect(await movie.addKeyframeFromSnapshot(id)).toBe(0);
        expect(keyframes()).toHaveLength(1);
        expect(keyframes()[0].lookName).toBe("Plain");
        // A snapshot is a picture to be looked at: the movie stops on it, until told otherwise
        expect(keyframes()[0].pause).toBe(SNAPSHOT_KEYFRAME_PAUSE);
        expect(SNAPSHOT_KEYFRAME_PAUSE).toBe(2);
        expect(movieDuration(movie.document.path)).toBe(2);
        expect(await movie.addKeyframeFromSnapshot("snapshot-999")).toBeNull();
        expect(cloud.store.getState().movie.status).toBe("That snapshot has no view to make a keyframe from");
    });
});

describe("the movie stage", () => {
    test("shows only what its keyframe holds: a molecule loaded since the snapshot is hidden", async () => {
        const { userScene } = cloud.instance;
        const id = userScene.takeSnapshot("One molecule");
        await cloud.instance.files.loadFiles({ url: jobUrl("5a3h.pdb"), filename: "second.pdb" }, "cloud");
        const second = cloud.instance.getMoleculeList().find(molecule => molecule.uniqueId !== moleculeUid);
        const drawnOf = (uniqueId: string) =>
            cloud.store.getState().molecules.customRepresentations.filter(rep => rep.parentMolecule.uniqueId === uniqueId);
        expect(drawnOf(second.uniqueId).length).toBeGreaterThan(0);

        const look = userScene.snapshots.find(snapshot => snapshot.id === id).content;
        expect(await userScene.showMovieStage(look, "Movie")).toBe(true);
        expect(userScene.selected).toBe(MOVIE_SCENE_ID);
        expect(drawnOf(moleculeUid).length).toBeGreaterThan(0);
        expect(drawnOf(second.uniqueId)).toEqual([]);
    });
});
