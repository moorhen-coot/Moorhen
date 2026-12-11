/*
 * A scene as a host keeps it (userScene.getScene) and gives it back (userScene.setScene): the session file's scene
 * entry, with the camera for the shown scene. Sections given replace the scene's, the others are kept; the camera is
 * applied to the shown scene and not kept with it.
 */
import { setOrigin, setQuat, setSsaoRadius, setZoom } from "@/store";
import { type CloudInstance, createCloudInstance, flush, jobUrl, loadCootModules } from "./cloudHost/cloudHostHarness";

jest.setTimeout(120_000);

let cloud: CloudInstance;

beforeAll(loadCootModules);
beforeEach(async () => {
    cloud = await createCloudInstance();
});
afterEach(async () => {
    await cloud.instance.getPreferences().localStorageInstance.clear();
    await cloud.cleanup();
});

const sceneSettings = () => cloud.store.getState().sceneSettings;
const camera = () => ({ origin: [...sceneSettings().origin], zoom: sceneSettings().zoom, quat: [...cloud.store.getState().glRef.quat] });

const loadMolecule = async () => {
    const [entry] = await cloud.instance.files.loadFiles({ url: jobUrl("5a3h.pdb"), filename: "5a3h.pdb" }, "cloud");
    await flush(50);
    return entry.uniqueID;
};
const representationCount = (uniqueID: string) => cloud.instance.representation.getList(uniqueID).length;

describe("getScene", () => {
    test("the shown scene is what is on screen, with the camera", () => {
        cloud.store.dispatch(setSsaoRadius(7));
        cloud.store.dispatch(setOrigin([1, 2, 3]));
        const scene = cloud.instance.userScene.getScene();
        expect(scene.id).toBe(cloud.instance.userScene.selected);
        expect(scene.sections.sceneSettings.ssaoRadius).toBe(7);
        expect(scene.camera).toEqual(camera());
        // A copy: changing it changes nothing
        scene.sections.sceneSettings.ssaoRadius = 1;
        expect(sceneSettings().ssaoRadius).toBe(7);
    });

    test("another scene has no camera, and an unknown one is null", () => {
        const scene = cloud.instance.userScene.getScene("Model Building");
        expect(scene.id).toBe("Model Building");
        expect(scene.camera).toBeUndefined();
        expect(cloud.instance.userScene.getScene("no-such-scene")).toBeNull();
    });
});

describe("setScene", () => {
    test("gives back the view a host kept, and keeps the representations", async () => {
        const uniqueID = await loadMolecule();
        const representations = representationCount(uniqueID);
        cloud.store.dispatch(setSsaoRadius(7));
        cloud.store.dispatch(setOrigin([1, 2, 3]));
        cloud.store.dispatch(setZoom(2));
        const kept = cloud.instance.userScene.getScene();
        const view = { camera: kept.camera, sections: { sceneSettings: kept.sections.sceneSettings } };

        cloud.store.dispatch(setSsaoRadius(3));
        cloud.store.dispatch(setOrigin([10, 20, 30]));
        cloud.store.dispatch(setZoom(5));
        cloud.store.dispatch(setQuat([0, 0, 0.7071068, 0.7071068]));

        expect(await cloud.instance.userScene.setScene(JSON.parse(JSON.stringify(view)))).toBe(true);
        expect(camera()).toEqual(kept.camera);
        expect(sceneSettings().ssaoRadius).toBe(7);
        expect(representationCount(uniqueID)).toBe(representations);
    });

    test("a section given replaces the scene's: no representations", async () => {
        const uniqueID = await loadMolecule();
        expect(representationCount(uniqueID)).toBeGreaterThan(0);
        expect(await cloud.instance.userScene.setScene({ sections: { representations: [], sceneSettings: {} } })).toBe(true);
        // A molecule the scene knows, with no representations: drawn with none
        expect(representationCount(uniqueID)).toBe(0);
    });

    test("another scene gets the settings on its next visit, and not the camera", async () => {
        const userScene = cloud.instance.userScene;
        const before = camera();
        expect(
            await userScene.setScene(
                { camera: { origin: [5, 5, 5], zoom: 3, quat: [0, 0, 0, 1] }, sections: { sceneSettings: { ssaoRadius: 9 } } },
                "Model Building"
            )
        ).toBe(true);
        expect(camera()).toEqual(before);
        await userScene.select("Model Building");
        expect(sceneSettings().ssaoRadius).toBe(9);
        expect(camera()).toEqual(before);
    });

    test("is refused for a snapshot or an unknown scene", async () => {
        const userScene = cloud.instance.userScene;
        const snapshotId = userScene.takeSnapshot("Shot");
        expect(await userScene.setScene({ sections: { sceneSettings: {} } }, snapshotId)).toBe(false);
        expect(await userScene.setScene({ sections: { sceneSettings: {} } }, "no-such-scene")).toBe(false);
    });
});
