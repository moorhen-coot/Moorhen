/*
 * A movie plays in a scene of its own, and scenes must not change while a movie plays or is
 * rendered: switching scene deletes the representations the movie fades, and a snapshot moves the
 * camera it holds.
 */
import * as quat4 from "gl-matrix/quat";
import { setQuat } from "@/store/glRefSlice";
import { appendKeyframe, setMovieDocument, setMoviePlaying } from "@/store/movieSlice";
import { setDrawCrosshairs, setOrigin, setZoom } from "@/store/sceneSettingsSlice";
import { MOVIE_SCENE_ID } from "@/store/userScenesSlice";
import type { Keyframe } from "@/utils/cameraPath";
import { emptyMovie } from "@/utils/movieDocument";
import { type CloudInstance, createCloudInstance, loadCootModules } from "./cloudHost/cloudHostHarness";

jest.setTimeout(60000);

let cloud: CloudInstance;

const keyframe: Keyframe = {
    quat: quat4.fromValues(0, 0, 0, -1),
    origin: [0, 0, 0],
    zoom: 1,
    clipFront: 8,
    clipBack: 21,
    fogFront: 8,
    fogBack: 21,
};

beforeAll(loadCootModules);

beforeEach(async () => {
    cloud = await createCloudInstance();
});

afterEach(async () => {
    await cloud.cleanup();
});

describe("scene changes while a movie plays", () => {
    test("select and reset are refused, and allowed again once the movie stops", async () => {
        const userScene = cloud.instance.userScene;
        cloud.store.dispatch(setMoviePlaying(true));

        expect(await userScene.select("Model Building")).toBe(false);
        expect(userScene.selected).toBe("General");
        expect(await userScene.reset("General", "default", true)).toBe(false);

        cloud.store.dispatch(setMoviePlaying(false));
        expect(await userScene.select("Model Building")).toBe(true);
        expect(userScene.selected).toBe("Model Building");
    });
});

describe("a snapshot's view alone", () => {
    const view = () => {
        const { sceneSettings, glRef } = cloud.store.getState();
        return { origin: [...sceneSettings.origin], zoom: sceneSettings.zoom, quat: [...glRef.quat] };
    };
    const moveTo = (origin: [number, number, number], zoom: number, quat: number[]) => {
        cloud.store.dispatch(setOrigin(origin));
        cloud.store.dispatch(setZoom(zoom));
        cloud.store.dispatch(setQuat(quat));
    };

    test("moves the camera there and leaves the scene shown as it is", async () => {
        const userScene = cloud.instance.userScene;
        moveTo([1, 2, 3], 0.4, [0, 1, 0, 0]);
        const there = view();
        const snapshotId = userScene.takeSnapshot("There");

        // Elsewhere, in another scene, with a setting the snapshot does not have
        await userScene.select("Model Building");
        cloud.store.dispatch(setDrawCrosshairs(!cloud.store.getState().sceneSettings.drawCrosshairs));
        moveTo([9, 9, 9], 2, [0, 0, 0, 1]);
        const settings = { ...cloud.store.getState().sceneSettings };
        const snapshot = cloud.store.getState().userScenes.snapshots[0];

        expect(userScene.recallView(snapshotId)).toBe(true);
        expect(view()).toEqual(there);
        expect(userScene.selected).toBe("Model Building");
        expect(cloud.store.getState().sceneSettings).toEqual({ ...settings, origin: there.origin, zoom: there.zoom });
        expect(cloud.store.getState().userScenes.snapshots[0]).toBe(snapshot);
    });

    test("is refused for a scene, for no snapshot, and while a movie plays", async () => {
        const userScene = cloud.instance.userScene;
        const snapshotId = userScene.takeSnapshot("There");
        moveTo([9, 9, 9], 2, [0, 0, 0, 1]);
        const elsewhere = view();

        expect(userScene.recallView("General")).toBe(false);
        expect(userScene.recallView("snapshot-99")).toBe(false);
        cloud.store.dispatch(setMoviePlaying(true));
        expect(userScene.recallView(snapshotId)).toBe(false);
        expect(view()).toEqual(elsewhere);

        cloud.store.dispatch(setMoviePlaying(false));
        expect(userScene.recallView(snapshotId)).toBe(true);
    });
});

describe("the movie's scene", () => {
    test("is a copy of the current scene, shown, and cannot be deleted while the movie has keyframes", async () => {
        const userScene = cloud.instance.userScene;
        const sceneId = await userScene.createMovieScene("Movie: test");

        expect(sceneId).toBe(MOVIE_SCENE_ID);
        expect(userScene.selected).toBe(sceneId);
        expect(userScene.list.map(scene => scene.name)).toContain("Movie: test");
        expect(sceneId).toBe(MOVIE_SCENE_ID);

        cloud.store.dispatch(appendKeyframe(keyframe));
        expect(await userScene.delete(sceneId)).toBe(false);

        // A new movie, with no keyframes yet, no longer needs it
        cloud.store.dispatch(setMovieDocument(emptyMovie()));
        expect(await userScene.delete(sceneId)).toBe(true);
        expect(userScene.list.some(scene => scene.id === sceneId)).toBe(false);
    });

    test("there is only one: a later movie plays in the same scene", async () => {
        const userScene = cloud.instance.userScene;
        expect(await userScene.createMovieScene("Movie: first")).toBe(MOVIE_SCENE_ID);
        await userScene.select("General");

        expect(await userScene.createMovieScene("Movie: second")).toBe(MOVIE_SCENE_ID);
        expect(userScene.selected).toBe(MOVIE_SCENE_ID);
        expect(userScene.list.filter(scene => scene.id === MOVIE_SCENE_ID)).toHaveLength(1);
    });
});

describe("scene changes during a session load", () => {
    test("are refused while the load runs, and allowed again after, even if it fails", async () => {
        const userScene = cloud.instance.userScene;
        let selectedDuringLoad: boolean | null = null;
        await userScene.whileLocked(async () => {
            selectedDuringLoad = await userScene.select("Model Building");
        });
        expect(selectedDuringLoad).toBe(false);
        expect(userScene.selected).toBe("General");

        await expect(
            userScene.whileLocked(async () => {
                throw new Error("load failed");
            })
        ).rejects.toThrow("load failed");
        expect(userScene.isBusy).toBe(false);
        expect(await userScene.select("Model Building")).toBe(true);
    });
});
