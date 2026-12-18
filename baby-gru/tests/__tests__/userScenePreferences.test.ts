/*
 * The settings of the built-in scenes as user preferences (src/.roadmaps/scene-preferences.md):
 * saved explicitly, one key per scene per setting, and never changed by editing what is shown.
 */
import { PREFERENCES_MAP } from "@/InstanceManager/Preferences/PreferencesList";
import { createMoorhenStore } from "@/store/MoorhenReduxStore";
import {
    PER_SCENE_PREFERENCE_KEYS,
    autoClipFogByZoom,
    initialState as sceneSettingsInitialState,
    setAutoClip,
    setAutoFog,
    setBackgroundColor,
    setClipStart,
    setDoClip,
    setDoFog,
    setDoSSAO,
    setDrawMissingLoops,
    setFogStart,
    setZoom,
} from "@/store/sceneSettingsSlice";
import { builtInSceneDefaults } from "@/store/userScenesSlice";
import { type CloudInstance, createCloudInstance, flush, loadCootModules } from "./cloudHost/cloudHostHarness";

jest.setTimeout(60000);

let cloud: CloudInstance | null = null;

beforeAll(loadCootModules);

afterEach(async () => {
    if (!cloud) return;
    // Saving a scene stores preferences, which the next instance would restore
    await cloud.instance.getPreferences().localStorageInstance.clear();
    await cloud.cleanup();
    cloud = null;
});

const start = async () => {
    cloud = await createCloudInstance();
    return cloud;
};

const sceneSettings = () => cloud.store.getState().sceneSettings;
const saved = (sceneId: "General" | "Model Building") => cloud.store.getState().userScenes.savedSceneSettings[sceneId];
const storedKeys = async () => (await cloud.instance.getPreferences().localStorageInstance.keys()).sort();

describe("saving a built-in scene", () => {
    test("stores its settings without changing what is shown", async () => {
        const { instance } = await start();
        cloud.store.dispatch(setDoSSAO(!builtInSceneDefaults("General").doSSAO));
        expect(instance.userScene.hasUnsavedChanges("General")).toBe(true);
        const shownBefore = { ...sceneSettings() };

        expect(instance.userScene.saveScene("General")).toBe(true);
        expect(saved("General").doSSAO).toBe(!builtInSceneDefaults("General").doSSAO);
        expect(instance.userScene.hasUnsavedChanges("General")).toBe(false);
        expect(sceneSettings()).toEqual(shownBefore);
        await flush(100);
        expect(await storedKeys()).toEqual(["General.doSSAO"]);
    });

    test("is not possible for custom scenes and snapshots", async () => {
        const { instance } = await start();
        const customId = await instance.userScene.create("Figure");
        const snapshotId = instance.userScene.takeSnapshot();
        expect(instance.userScene.saveScene(customId)).toBe(false);
        expect(instance.userScene.saveScene(snapshotId)).toBe(false);
        expect(instance.userScene.hasUnsavedChanges(customId)).toBe(false);
    });
});

describe("restoring a built-in scene", () => {
    test("to its saved or default settings leaves the saved preferences alone", async () => {
        const { instance } = await start();
        cloud.store.dispatch(setDoSSAO(true));
        instance.userScene.saveScene("General");
        await flush(100);
        const savedBefore = saved("General");
        const storedBefore = await storedKeys();

        expect(await instance.userScene.reset("General", "default")).toBe(true);
        expect(sceneSettings().doSSAO).toBe(builtInSceneDefaults("General").doSSAO);
        expect(instance.userScene.hasUnsavedChanges("General")).toBe(true);

        expect(await instance.userScene.reset("General", "saved")).toBe(true);
        expect(sceneSettings().doSSAO).toBe(true);
        expect(instance.userScene.hasUnsavedChanges("General")).toBe(false);

        await flush(100);
        expect(saved("General")).toBe(savedBefore);
        expect(await storedKeys()).toEqual(storedBefore);
    });

    test("that is not shown updates its unsaved-changes indicator at once", async () => {
        const { instance } = await start();
        cloud.store.dispatch(setDoSSAO(!builtInSceneDefaults("General").doSSAO));
        await instance.userScene.select("Model Building");
        expect(instance.userScene.hasUnsavedChanges("General")).toBe(true);

        await instance.userScene.reset("General", "saved");
        expect(instance.userScene.hasUnsavedChanges("General")).toBe(false);
    });
});

describe("unsaved changes", () => {
    test("survive a switch to another scene and back", async () => {
        const { instance } = await start();
        const changed = !builtInSceneDefaults("General").doSSAO;
        cloud.store.dispatch(setDoSSAO(changed));
        await instance.userScene.select("Model Building");
        expect(sceneSettings().doSSAO).toBe(builtInSceneDefaults("Model Building").doSSAO);
        await instance.userScene.select("General");
        expect(sceneSettings().doSSAO).toBe(changed);
        expect(instance.userScene.hasUnsavedChanges("General")).toBe(true);
        expect(saved("General").doSSAO).toBe(builtInSceneDefaults("General").doSSAO);
    });
});

describe("fog and clipping", () => {
    test("following the zoom do not make a scene unsaved, and are saved as the scene's defaults", async () => {
        const { instance } = await start();
        await instance.userScene.select("Model Building");
        expect(sceneSettings().autoClip).toBe(true);
        const fogBefore = sceneSettings().fogStart;
        // As the view does when zooming
        cloud.store.dispatch(setZoom(sceneSettings().zoom * 2));
        cloud.store.dispatch(autoClipFogByZoom());
        expect(sceneSettings().fogStart).not.toBe(fogBefore);
        expect(instance.userScene.hasUnsavedChanges("Model Building")).toBe(false);

        // Saving for another reason stores no zoom-driven plane
        cloud.store.dispatch(setDoSSAO(!builtInSceneDefaults("Model Building").doSSAO));
        instance.userScene.saveScene("Model Building");
        const defaults = builtInSceneDefaults("Model Building");
        for (const key of ["fogStart", "fogEnd", "clipStart", "clipEnd"] as const) {
            expect(saved("Model Building")[key]).toBe(defaults[key]);
        }
    });

    test("Auto clip with the fog set by hand: only the fog planes are part of the scene", async () => {
        const { instance } = await start();
        await instance.userScene.select("Model Building");
        cloud.store.dispatch(setAutoFog(false));
        cloud.store.dispatch(setFogStart(200));
        instance.userScene.saveScene("Model Building");
        const clipBefore = sceneSettings().clipStart;
        const defaults = builtInSceneDefaults("Model Building");

        // Zooming moves the clip planes only, and does not make the scene unsaved
        cloud.store.dispatch(setZoom(sceneSettings().zoom * 2));
        cloud.store.dispatch(autoClipFogByZoom());
        cloud.store.dispatch(setFogStart(200));
        expect(sceneSettings().clipStart).not.toBe(clipBefore);
        expect(instance.userScene.hasUnsavedChanges("Model Building")).toBe(false);
        expect(saved("Model Building").fogStart).toBe(200);
        expect(saved("Model Building").clipStart).toBe(defaults.clipStart);
    });

    test("set by hand are part of the scene, and saved", async () => {
        const { instance } = await start();
        expect(sceneSettings().autoClip).toBe(false);
        cloud.store.dispatch(setClipStart(12));
        expect(instance.userScene.hasUnsavedChanges("General")).toBe(true);
        instance.userScene.saveScene("General");
        expect(saved("General").clipStart).toBe(12);
    });
});

// Start-up and preferences.import() run the same restore, then the same scene update
describe("restoring preferences (start-up, import)", () => {
    test("each built-in scene starts from its own saved settings", async () => {
        const { instance } = await start();
        const modelBuildingSSAO = !builtInSceneDefaults("Model Building").doSSAO;
        await instance.preferences.import({
            format: "moorhen-1.0",
            entries: { "Model Building.doSSAO": { version: 1, value: modelBuildingSSAO } },
        });

        expect(instance.userScene.selected).toBe("General");
        expect(sceneSettings().doSSAO).toBe(builtInSceneDefaults("General").doSSAO);
        await instance.userScene.select("Model Building");
        expect(sceneSettings().doSSAO).toBe(modelBuildingSSAO);
        expect(instance.userScene.hasUnsavedChanges("Model Building")).toBe(false);
    });

    test("an outdated version resets that scene's key only", async () => {
        const { instance } = await start();
        await instance.preferences.import({
            format: "moorhen-1.0",
            entries: { "General.doSSAO": { version: 0, value: true }, "Model Building.doSSAO": { version: 1, value: true } },
        });

        expect(saved("General").doSSAO).toBe(builtInSceneDefaults("General").doSSAO);
        expect(saved("Model Building").doSSAO).toBe(true);
    });
});

describe("the preference registry", () => {
    test("no global preference reads a per-scene setting (it would be stored twice)", () => {
        const base = createMoorhenStore().getState();
        for (const key of PER_SCENE_PREFERENCE_KEYS) {
            const initial = sceneSettingsInitialState[key];
            const changed = Array.isArray(initial) ? initial.map(() => 0.123) : typeof initial === "number" ? initial + 1 : !initial;
            const state = { ...base, sceneSettings: { ...base.sceneSettings, [key]: changed } };
            for (const pref of Object.values(PREFERENCES_MAP)) {
                expect([key, pref.label, pref.selector(state)]).toEqual([key, pref.label, pref.selector(base)]);
            }
        }
    });
});

// "Show missing loops" is a switch of the Preferences menu: it was a per-scene setting, so it came
// back on with the other scene and the next time Moorhen was opened, unless the scene was saved
describe("a setting that is not a scene's (show missing loops)", () => {
    test("is stored when it is changed, and is the same in every scene", async () => {
        const { instance } = await start();
        expect(sceneSettings().drawMissingLoops).toBe(true);
        cloud.store.dispatch(setDrawMissingLoops(false));
        await flush(100);
        expect(await storedKeys()).toEqual(["drawMissingLoops"]);
        // Not something a scene has to be saved for
        expect(instance.userScene.hasUnsavedChanges("General")).toBe(false);

        await instance.userScene.select("Model Building");
        expect(sceneSettings().drawMissingLoops).toBe(false);
        await instance.userScene.select("General");
        expect(sceneSettings().drawMissingLoops).toBe(false);
    });

    test("is left alone when a scene is reset", async () => {
        const { instance } = await start();
        cloud.store.dispatch(setDrawMissingLoops(false));
        await instance.userScene.reset("General", "default", false);
        expect(sceneSettings().drawMissingLoops).toBe(false);
    });

    test("comes back with the preferences", async () => {
        const { instance } = await start();
        await instance.preferences.import({ format: "moorhen-1.0", entries: { drawMissingLoops: { version: 1, value: false } } });
        expect(sceneSettings().drawMissingLoops).toBe(false);
    });
});

describe("the start-up scene", () => {
    test("opens on General unless told otherwise", async () => {
        const { instance } = await start();
        await instance.userScene.showStartupScene();
        expect(instance.userScene.selected).toBe("General");
    });

    test("set before start-up (web component attribute, container prop), it is the scene Moorhen opens on", async () => {
        const { instance } = await start();
        await instance.preferences.import({
            format: "moorhen-1.0",
            entries: { "Model Building.doSSAO": { version: 1, value: !builtInSceneDefaults("Model Building").doSSAO } },
        });
        await instance.userScene.showStartupScene("Model Building");
        expect(instance.userScene.selected).toBe("Model Building");
        // With its saved settings
        expect(sceneSettings().doSSAO).toBe(!builtInSceneDefaults("Model Building").doSSAO);
        expect(instance.userScene.startupScene).toBe("Model Building");
    });

    test("set by API after start-up, it is shown now", async () => {
        const { instance } = await start();
        await instance.userScene.showStartupScene();
        expect(await instance.userScene.setStartupScene("Model Building")).toBe(true);
        expect(instance.userScene.selected).toBe("Model Building");
    });

    test("set by API before start-up, it is used at start-up", async () => {
        const { instance } = await start();
        expect(await instance.userScene.setStartupScene("Model Building")).toBe(true);
        expect(instance.userScene.selected).toBe("General");
        await instance.userScene.showStartupScene();
        expect(instance.userScene.selected).toBe("Model Building");
    });

    test("only a built-in scene can be the start-up scene", async () => {
        const { instance } = await start();
        const customId = await instance.userScene.create("Figure");
        expect(await instance.userScene.setStartupScene(customId as never)).toBe(false);
        expect(await instance.userScene.setStartupScene("no-such-scene" as never)).toBe(false);
        expect(instance.userScene.startupScene).toBe("General");
    });
});

describe("the background colour on a built-in scene's first visit", () => {
    const dark: [number, number, number, number] = [0.1, 0.1, 0.1, 1];
    const background = () => sceneSettings().backgroundColor;

    test("is carried over from the scene shown, without changing the saved preferences", async () => {
        const { instance } = await start();
        cloud.store.dispatch(setBackgroundColor(dark));
        await instance.userScene.select("Model Building");
        expect(background()).toEqual(dark);
        expect(saved("Model Building").backgroundColor).toEqual(builtInSceneDefaults("Model Building").backgroundColor);
        expect(instance.userScene.hasUnsavedChanges("Model Building")).toBe(true);
    });

    test("only on the first visit: after that each scene keeps its own", async () => {
        const { instance } = await start();
        await instance.userScene.select("Model Building");
        await instance.userScene.select("General");
        cloud.store.dispatch(setBackgroundColor(dark));
        await instance.userScene.select("Model Building");
        expect(background()).toEqual(builtInSceneDefaults("Model Building").backgroundColor);
    });

    test("not for the scene Moorhen started in: it has been shown", async () => {
        const { instance } = await start();
        await instance.userScene.select("Model Building");
        cloud.store.dispatch(setBackgroundColor(dark));
        await instance.userScene.select("General");
        expect(background()).toEqual(builtInSceneDefaults("General").backgroundColor);
        expect(instance.userScene.hasUnsavedChanges("General")).toBe(false);
        await instance.userScene.select("Model Building");
        expect(background()).toEqual(dark);
    });

    test("not for the scene left for the start-up scene", async () => {
        const { instance } = await start();
        await instance.userScene.showStartupScene("Model Building");
        cloud.store.dispatch(setBackgroundColor(dark));
        await instance.userScene.select("General");
        expect(background()).toEqual(builtInSceneDefaults("General").backgroundColor);
    });

    test("not for the scene shown when preferences are imported", async () => {
        const { instance } = await start();
        await instance.userScene.select("Model Building");
        await instance.preferences.import({ format: "moorhen-1.0", entries: {} });
        cloud.store.dispatch(setBackgroundColor(dark));
        await instance.userScene.select("General");
        expect(background()).toEqual(dark);
        await instance.userScene.select("Model Building");
        cloud.store.dispatch(setBackgroundColor([1, 0, 0, 1]));
        await instance.userScene.select("General");
        expect(background()).toEqual(dark);
    });

    test("not when the user saved a background for that scene", async () => {
        const { instance } = await start();
        const red: [number, number, number, number] = [1, 0, 0, 1];
        await instance.preferences.import({
            format: "moorhen-1.0",
            entries: { "Model Building.backgroundColor": { version: 1, value: red } },
        });
        cloud.store.dispatch(setBackgroundColor(dark));
        await instance.userScene.select("Model Building");
        expect(background()).toEqual(red);
    });

    test("not after the scene was reset or copied into on purpose", async () => {
        const { instance } = await start();
        cloud.store.dispatch(setBackgroundColor(dark));
        expect(await instance.userScene.reset("Model Building", "default")).toBe(true);
        await instance.userScene.select("Model Building");
        expect(background()).toEqual(builtInSceneDefaults("Model Building").backgroundColor);
    });
});

describe("fog and clipping switched off", () => {
    test("is part of the scene: kept across switches, saved and restored, with the planes kept", async () => {
        const { instance } = await start();
        // Model Building has both on and its clip planes following the zoom: fix them to set one by hand
        await instance.userScene.select("Model Building");
        cloud.store.dispatch(setAutoClip(false));
        cloud.store.dispatch(setClipStart(12));
        cloud.store.dispatch(setDoFog(false));
        cloud.store.dispatch(setDoClip(false));
        expect(instance.userScene.hasUnsavedChanges("Model Building")).toBe(true);
        instance.userScene.saveScene("Model Building");
        await flush(100);
        expect(await storedKeys()).toEqual([
            "Model Building.autoClip",
            "Model Building.clipEnd",
            "Model Building.clipStart",
            "Model Building.doClip",
            "Model Building.doFog",
        ]);

        // General has fog on; Model Building has both off again on return, planes unchanged
        await instance.userScene.select("General");
        expect(sceneSettings().doFog).toBe(true);
        await instance.userScene.select("Model Building");
        expect(sceneSettings().doFog).toBe(false);
        expect(sceneSettings().doClip).toBe(false);
        expect(sceneSettings().clipStart).toBe(12);

        // As at start-up: the saved values come back
        const stored = await instance.preferences.export();
        await instance.preferences.import(stored);
        expect(sceneSettings().doFog).toBe(false);
        expect(sceneSettings().doClip).toBe(false);
    });
});
