/*
 * Ready-made looks for a scene (src/store/sceneLooks.ts): a look changes the lighting and effects,
 * and nothing else.
 */
import { createMoorhenStore } from "@/store/MoorhenReduxStore";
import { SCENE_LOOKS, currentLook, withLook } from "@/store/sceneLooks";
import { applySceneSettingsSnapshot, setBackgroundColor, setClipStart, setAutoClip, setDoSSAO, setPencilStrength } from "@/store/sceneSettingsSlice";

const look = (id: string) => SCENE_LOOKS.find(item => item.id === id);

describe("scene looks", () => {
    test("a new scene has the Classic look", () => {
        const store = createMoorhenStore();
        expect(currentLook(store.getState().sceneSettings)?.id).toBe("classic");
    });

    test("applying one changes the lighting and effects only, and is recognised", () => {
        const store = createMoorhenStore();
        store.dispatch(setBackgroundColor([0.1, 0.2, 0.3, 1]));
        store.dispatch(setAutoClip(false));
        store.dispatch(setClipStart(12));

        for (const item of SCENE_LOOKS) {
            store.dispatch(applySceneSettingsSnapshot(withLook(store.getState().sceneSettings, item)));
            const settings = store.getState().sceneSettings;
            expect(currentLook(settings)?.id).toBe(item.id);
            // Left alone
            expect(settings.backgroundColor).toEqual([0.1, 0.2, 0.3, 1]);
            expect(settings.autoClip).toBe(false);
            expect(settings.clipStart).toBe(12);
        }
    });

    test("each look sets everything a look decides, so one undoes the last", () => {
        const store = createMoorhenStore();
        store.dispatch(applySceneSettingsSnapshot(withLook(store.getState().sceneSettings, look("studio"))));
        expect(store.getState().sceneSettings.doSSAO).toBe(true);
        store.dispatch(applySceneSettingsSnapshot(withLook(store.getState().sceneSettings, look("goodsell"))));
        expect(store.getState().sceneSettings.doSSAO).toBe(false);
        expect(store.getState().sceneSettings.doShadow).toBe(false);
        expect(store.getState().sceneSettings.doEdgeDetect).toBe(true);
    });

    test("pencil: the Cartoon look with ambient occlusion and the pencil on, with its own strokes on the model", () => {
        const store = createMoorhenStore();
        store.dispatch(setPencilStrength(1.5));
        store.dispatch(applySceneSettingsSnapshot(withLook(store.getState().sceneSettings, look("pencil"))));
        const settings = store.getState().sceneSettings;
        expect(settings).toMatchObject({
            ...look("cartoon").settings,
            doSSAO: true,
            doPencil: true,
            pencilStrength: 0.6,
            pencilStrokeSize: 0.25,
            pencilShading: 0.6,
            pencilOnModel: true,
        });
        // And any other look takes the pencil away
        store.dispatch(applySceneSettingsSnapshot(withLook(store.getState().sceneSettings, look("cartoon"))));
        expect(store.getState().sceneSettings.doPencil).toBe(false);
        expect(store.getState().sceneSettings.doSSAO).toBe(false);
    });

    test("a setting changed by hand afterwards means no look is shown as current", () => {
        const store = createMoorhenStore();
        store.dispatch(applySceneSettingsSnapshot(withLook(store.getState().sceneSettings, look("cartoon"))));
        store.dispatch(setDoSSAO(true));
        expect(currentLook(store.getState().sceneSettings)).toBeUndefined();
    });

    test("soft: more ambient light than Classic, gentler light, almost no highlight, no shadows, a broad ambient occlusion", () => {
        const { settings } = look("soft");
        const classic = SCENE_LOOKS[0].settings;
        expect(settings.ambient[0]).toBeGreaterThan(classic.ambient[0]);
        expect(settings.diffuse[0]).toBeLessThan(classic.diffuse[0]);
        expect(settings.specular[0]).toBeLessThan(0.1);
        expect(settings).toMatchObject({ doSSAO: true, doShadow: false, doEdgeDetect: false });
        expect(settings.ssaoRadius).toBeGreaterThan(SCENE_LOOKS[0].settings.ssaoRadius);
    });

    test("the looks are all different", () => {
        const settings = SCENE_LOOKS.map(item => JSON.stringify(item.settings));
        expect(new Set(settings).size).toBe(SCENE_LOOKS.length);
    });
});
