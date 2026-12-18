/**
 * How a scene draws a map it has not seen (.roadmaps/map-display.md): its default for crystallographic maps and its
 * default for EM maps (sceneSettingsSlice.ts), the records they make (defaultMapRepresentation.ts), and a map
 * reaching the store (MapDisplayDriver.ts, mapDisplayRecords.ts). Scene switches are in userSceneMapDefaults.test.ts.
 * Contours are faked (empty), GL buffer building mocked out.
 */
import { describe, expect, it, jest } from "@jest/globals";
import { MapDisplayDriver } from "../../src/InstanceManager/MapDisplayDriver";
import { PREFERENCES_MAP } from "../../src/InstanceManager/Preferences/PreferencesList";
import { mapCardStartsOpen } from "../../src/components/card/MapCard/mapCardStartsOpen";
import { createMoorhenStore } from "../../src/store/MoorhenReduxStore";
import { setDefaultMapLitLines, setDefaultMapSurface } from "../../src/store/mapContourSettingsSlice";
import { removeMapRepresentation, selectMapRepresentationsOfMap, setMapVisible } from "../../src/store/mapRepresentationsSlice";
import { addMap } from "../../src/store/mapsSlice";
import {
    DEFAULT_MAP_REPRESENTATIONS,
    PER_SCENE_PREFERENCE_KEYS,
    applySceneSettingsSnapshot,
    getSceneSettingsSnapshot,
    isValidSceneSettingValue,
    setDefaultCrystalMapRepresentation,
    setDefaultCrystalMapVisible,
    setDefaultEMMapDrawMode,
    setDefaultEMMapRepresentation,
    setDefaultEMMapVisible,
} from "../../src/store/sceneSettingsSlice";
import { emptyContent } from "../../src/store/userSceneFormat";
import { BUILT_IN_SCENE_IDS, builtInSceneDefaults } from "../../src/store/userScenesSlice";
import {
    DEFAULT_MAP_REPRESENTATION_OPTIONS,
    defaultMapRecords,
    defaultMapStyle,
    drawSameMaps,
    inDrawMode,
    sceneDefaultMapDrawMode,
    sceneDefaultMapRecords,
    sceneDefaultMapRepresentation,
    sceneDefaultMapVisible,
} from "../../src/utils/Representation/defaultMapRepresentation";
import {
    EM_LOCAL_RADIUS,
    type MapInitialDisplay,
    type MapRepresentationData,
    currentRadius,
    displayToCopy,
} from "../../src/utils/Representation/mapRepresentationData";
import { MAP_REPRESENTATION_PRESETS } from "../../src/utils/Representation/mapRepresentationPresets";

jest.mock("../../src/WebGLgComponents/buildBuffers", () => ({ appendOtherData: () => [], buildBuffers: () => {} }));

const STYLES = ["lines", "lit-lines", "solid"];

const record = (changes: Partial<MapRepresentationData> = {}): MapRepresentationData => ({
    id: "base",
    mapUid: "map-1",
    visible: true,
    contourLevel: 0.31,
    radius: { local: 13, full: 80 },
    style: "lines",
    alpha: { lines: 1, "lit-lines": 1, solid: 1, slice: 1 },
    colour: { r: 0.3, g: 0.3, b: 0.7 },
    positiveColour: { r: 0.4, g: 0.8, b: 0.4 },
    negativeColour: { r: 0.8, g: 0.4, b: 0.4 },
    colourShift: null,
    colourByMap: null,
    originLock: null,
    slice: null,
    viewDependentTransparency: false,
    ...changes,
});

/** A crystallographic map, 1 rms = 0.2 */
const crystal = { isCube: false, isEM: false, isDifference: false, mapRmsd: 0.2, suggestedContourLevel: null as number | null };

describe("the choices", () => {
    it("are the three styles, then every set the map wizard has", () => {
        const presetIds = MAP_REPRESENTATION_PRESETS.map(preset => preset.id);
        expect([...DEFAULT_MAP_REPRESENTATIONS]).toEqual([...STYLES, ...presetIds]);
    });

    it("are listed under the map card's names for the styles and the wizard's for its sets", () => {
        expect(DEFAULT_MAP_REPRESENTATION_OPTIONS.map(option => option.label)).toEqual([
            "Mesh",
            "Lit lines",
            "Surface",
            ...MAP_REPRESENTATION_PRESETS.map(preset => preset.name),
        ]);
        expect(DEFAULT_MAP_REPRESENTATION_OPTIONS.every(option => option.description.length > 0)).toBe(true);
    });

    it("have the style of their first representation", () => {
        expect(defaultMapStyle("lit-lines")).toBe("lit-lines");
        expect(defaultMapStyle("mesh-and-surface")).toBe("lines");
        expect(defaultMapStyle("envelope")).toBe("solid");
    });
});

describe("a scene's two defaults", () => {
    it("start as maps were drawn before in General: a mesh, an EM map whole as a surface", () => {
        const { sceneSettings } = createMoorhenStore().getState();
        expect(sceneSettings.defaultCrystalMapRepresentation).toBe("lines");
        expect(sceneSettings.defaultEMMapRepresentation).toBe("solid");
        expect(sceneSettings.defaultEMMapDrawMode).toBe("full");
        expect(builtInSceneDefaults("General")).toMatchObject({
            defaultCrystalMapRepresentation: "lines",
            defaultEMMapRepresentation: "solid",
            defaultEMMapDrawMode: "full",
        });
    });

    it("Model Building: a mesh too, an EM map around the view as a mesh and a surface", () => {
        expect(builtInSceneDefaults("Model Building")).toMatchObject({
            defaultCrystalMapRepresentation: "lines",
            defaultEMMapRepresentation: "mesh-and-surface",
            defaultEMMapDrawMode: "local",
        });
        expect([...BUILT_IN_SCENE_IDS].sort()).toEqual(["General", "Model Building"]);
    });

    it("are the scene's: in its settings, so saved with it, and not global preferences any more", () => {
        expect(PER_SCENE_PREFERENCE_KEYS).toEqual(
            expect.arrayContaining(["defaultCrystalMapRepresentation", "defaultEMMapRepresentation", "defaultEMMapDrawMode"])
        );
        const store = createMoorhenStore();
        store.dispatch(setDefaultCrystalMapRepresentation("filled-mesh"));
        store.dispatch(setDefaultEMMapRepresentation("envelope"));
        store.dispatch(setDefaultEMMapDrawMode("local"));
        expect(getSceneSettingsSnapshot(store.getState().sceneSettings)).toMatchObject({
            defaultCrystalMapRepresentation: "filled-mesh",
            defaultEMMapRepresentation: "envelope",
            defaultEMMapDrawMode: "local",
        });
        const labels = Object.values(PREFERENCES_MAP).map(preference => preference.label);
        expect(labels).not.toContain("defaultMapLitLines");
        expect(labels).not.toContain("defaultMapSurface");
    });

    it("a scene shows new maps, unless told not to for crystallographic maps or for EM maps", () => {
        const { sceneSettings } = createMoorhenStore().getState();
        expect(sceneSettings).toMatchObject({ defaultCrystalMapVisible: true, defaultEMMapVisible: true });
        for (const sceneId of BUILT_IN_SCENE_IDS) {
            expect(builtInSceneDefaults(sceneId)).toMatchObject({ defaultCrystalMapVisible: true, defaultEMMapVisible: true });
        }
        expect(PER_SCENE_PREFERENCE_KEYS).toEqual(expect.arrayContaining(["defaultCrystalMapVisible", "defaultEMMapVisible"]));
        const settings = { defaultCrystalMapVisible: false, defaultEMMapVisible: true };
        expect(sceneDefaultMapVisible({ isEM: false }, settings)).toBe(false);
        expect(sceneDefaultMapVisible({ isEM: true }, settings)).toBe(true);
        // Not a style: a map that is not shown is still drawn some way when its eye shows it
        expect(isValidSceneSettingValue("defaultCrystalMapRepresentation", "hidden")).toBe(false);
    });

    it("only EM maps are drawn whole or around the view as the scene says: the others are around the view", () => {
        expect(sceneDefaultMapDrawMode({ isEM: true }, { defaultEMMapDrawMode: "full" })).toBe("full");
        expect(sceneDefaultMapDrawMode({ isEM: true }, { defaultEMMapDrawMode: "local" })).toBe("local");
        expect(sceneDefaultMapDrawMode({ isEM: false }, { defaultEMMapDrawMode: "full" })).toBe("local");
    });

    it("the EM one is for EM maps, the other for every other map", () => {
        const settings = { defaultCrystalMapRepresentation: "lit-lines", defaultEMMapRepresentation: "envelope" } as const;
        expect(sceneDefaultMapRepresentation({ isEM: true }, settings)).toBe("envelope");
        expect(sceneDefaultMapRepresentation({ isEM: false }, settings)).toBe("lit-lines");
    });

    it("a value that is not one of the choices (a set that no longer exists, a 2D slice) is not taken from a scene", () => {
        expect(isValidSceneSettingValue("defaultCrystalMapRepresentation", "density-layers")).toBe(true);
        expect(isValidSceneSettingValue("defaultCrystalMapRepresentation", "a-set-long-gone")).toBe(false);
        expect(isValidSceneSettingValue("defaultEMMapRepresentation", "slice")).toBe(false);
        expect(isValidSceneSettingValue("defaultEMMapRepresentation", 3)).toBe(false);
        expect(isValidSceneSettingValue("defaultEMMapDrawMode", "local")).toBe(true);
        expect(isValidSceneSettingValue("defaultEMMapDrawMode", "somewhere")).toBe(false);
        const store = createMoorhenStore();
        store.dispatch(setDefaultEMMapRepresentation("envelope"));
        store.dispatch(applySceneSettingsSnapshot({ defaultEMMapRepresentation: "a-set-long-gone" } as never));
        expect(store.getState().sceneSettings.defaultEMMapRepresentation).toBe("solid");
    });

    it("the old switches set the shown scene's default for crystallographic maps", () => {
        const store = createMoorhenStore();
        const crystalDefault = () => store.getState().sceneSettings.defaultCrystalMapRepresentation;
        store.dispatch(setDefaultMapLitLines(true));
        expect(crystalDefault()).toBe("lit-lines");
        // Turning the other one off changes nothing
        store.dispatch(setDefaultMapSurface(false));
        expect(crystalDefault()).toBe("lit-lines");
        store.dispatch(setDefaultMapLitLines(false));
        expect(crystalDefault()).toBe("lines");
        store.dispatch(setDefaultMapSurface(true));
        expect(crystalDefault()).toBe("solid");
        store.dispatch(setDefaultMapSurface(false));
        expect(crystalDefault()).toBe("lines");
        // A set chosen for the scene is not undone by a switch turned off
        store.dispatch(setDefaultCrystalMapRepresentation("filled-mesh"));
        store.dispatch(setDefaultMapLitLines(false));
        expect(crystalDefault()).toBe("filled-mesh");
        expect(store.getState().sceneSettings.defaultEMMapRepresentation).toBe("solid");
    });

    it("a scene with nothing saved has seen no map (so each gets its default), where one without the section says nothing of maps", () => {
        const content = emptyContent({});
        expect(content.objects.maps).toEqual({});
        expect(content.sections.maps).toEqual([]);
    });
});

describe("the records a default makes", () => {
    it("a style the map is already in: the record itself", () => {
        const base = record();
        expect(defaultMapRecords(crystal, base, "lines")).toEqual([base]);
        expect(defaultMapRecords(crystal, base, "lines")[0]).toBe(base);
    });

    it("another style: the same record in that style, its level, radius and colours kept", () => {
        const base = record({ originLock: { centre: [1, 2, 3] } });
        expect(defaultMapRecords(crystal, base, "solid")).toEqual([{ ...base, style: "solid" }]);
    });

    it("a wizard's set: its representations at multiples of the map's load level, whatever level the map is at", () => {
        const base = record({ originLock: { centre: [1, 2, 3] } });
        const records = defaultMapRecords(crystal, base, "mesh-and-surface");
        expect(records.map(item => [item.style, item.contourLevel])).toEqual([
            ["lines", 0.2],
            ["solid", 0.2 * 3],
        ]);
        // The first takes the place of the base; all drawn where and as large as it was, in its colours
        expect(records[0].id).toBe("base");
        expect(records[1].id).not.toBe("base");
        expect(records.every(item => item.visible && item.radius.local === 13 && item.originLock?.centre[2] === 3)).toBe(true);
        expect(records.every(item => item.colour === base.colour)).toBe(true);
        expect(records[1].alpha.solid).toBe(0.75);
    });

    it("an EM map's load level is the one its histogram suggests", () => {
        const em = { ...crystal, isEM: true, suggestedContourLevel: 0.05 };
        expect(defaultMapRecords(em, record({ style: "solid" }), "envelope").map(item => [item.style, item.contourLevel])).toEqual([
            ["solid", 0.05 * 0.5],
            ["lit-lines", 0.05 * 1.5],
        ]);
    });

    it("a difference map takes only a set's first representation, at its own load level", () => {
        const difference = { ...crystal, isDifference: true };
        for (const [choice, style] of [
            ["mesh-and-surface", "lines"],
            ["filled-mesh", "lines"],
            ["density-layers", "solid"],
            ["envelope", "solid"],
        ] as const) {
            const records = defaultMapRecords(difference, record(), choice);
            expect(records).toHaveLength(1);
            expect(records[0]).toMatchObject({ id: "base", style, contourLevel: 0.2 * 3 });
            // In its two colours, not a density layer's
            expect(records[0].positiveColour).toEqual({ r: 0.4, g: 0.8, b: 0.4 });
        }
    });

    it("a hidden map stays hidden, and its eye brings the whole set back", () => {
        const store = createMoorhenStore();
        const records = defaultMapRecords(crystal, record({ visible: false }), "density-layers");
        expect(records).toHaveLength(3);
        expect(records.every(item => !item.visible && item.hiddenWithMap)).toBe(true);
        expect(defaultMapRecords(crystal, record({ visible: false }), "solid")).toMatchObject([{ visible: false, style: "solid" }]);
        records.forEach(item => store.dispatch({ type: "mapRepresentations/addMapRepresentation", payload: item }));
        store.dispatch(setMapVisible({ mapUid: "map-1", visible: true }));
        expect(selectMapRepresentationsOfMap(store.getState(), "map-1").map(item => item.visible)).toEqual([true, true, true]);
    });

    it("a record put in a draw mode: unlocked with its centre kept, locked again where it was, else at the map's centre", () => {
        const em = { isEM: true, isCube: false, mapCentre: [-10, -20, -30] as [number, number, number], cellCentre: null as never };
        const view = [-1, -2, -3];
        const locked = record({ originLock: { centre: [4, 5, 6] } });
        expect(inDrawMode(locked, em, "full", view)).toBe(locked);
        const local = inDrawMode(locked, em, "local", view);
        expect(local).toEqual({ ...locked, originLock: null, unlockedCentre: [4, 5, 6] });
        expect(inDrawMode(local, em, "local", view)).toBe(local);
        // Whole again: where it was, and as a record that was never unlocked
        expect(inDrawMode(local, em, "full", view)).toEqual(locked);
        // Never locked: the map's own centre (world coordinates), the view for a map without one
        expect(inDrawMode(record(), em, "full", view).originLock).toEqual({ centre: [10, 20, 30] });
        expect(inDrawMode(record(), { ...em, mapCentre: null }, "full", view).originLock).toEqual({ centre: [1, 2, 3] });
    });

    it("a scene's records for an EM map: its EM choice, in its draw mode; a crystallographic map is not moved", () => {
        const em = {
            ...crystal,
            isEM: true,
            suggestedContourLevel: 0.05,
            mapCentre: [-10, -20, -30] as [number, number, number],
            cellCentre: null as never,
        };
        const settings = {
            defaultCrystalMapRepresentation: "lines",
            defaultEMMapRepresentation: "mesh-and-surface",
            defaultEMMapDrawMode: "local",
            defaultCrystalMapVisible: true,
            defaultEMMapVisible: true,
            origin: [0, 0, 0],
        } as const;
        const whole = record({ style: "solid", originLock: { centre: [10, 20, 30] } });
        const records = sceneDefaultMapRecords(em, whole, settings);
        expect(records.map(item => [item.style, item.contourLevel, item.originLock])).toEqual([
            ["lines", 0.05, null],
            ["solid", 0.05 * 3, null],
        ]);
        // Back to a scene that draws EM maps whole as a surface: one surface, locked where it was
        const back = sceneDefaultMapRecords(em, records[0], {
            ...settings,
            defaultEMMapRepresentation: "solid",
            defaultEMMapDrawMode: "full",
        });
        expect(back).toMatchObject([{ style: "solid", originLock: { centre: [10, 20, 30] } }]);
        expect(back[0].unlockedCentre).toBeUndefined();
        // A crystallographic map locked by hand stays so, whatever the scene says of EM maps
        const mtz = { ...em, isEM: false };
        expect(sceneDefaultMapRecords(mtz, whole, settings)).toMatchObject([{ style: "lines", originLock: { centre: [10, 20, 30] } }]);
    });

    it("a scene that does not show a kind of map: the same records, hidden; the other kind is shown", () => {
        const settings = {
            defaultCrystalMapRepresentation: "filled-mesh",
            defaultEMMapRepresentation: "solid",
            defaultEMMapDrawMode: "full",
            defaultCrystalMapVisible: false,
            defaultEMMapVisible: true,
            origin: [0, 0, 0],
        } as const;
        const mtz = { ...crystal, isCube: false, mapCentre: null as never, cellCentre: null as never };
        const hidden = sceneDefaultMapRecords(mtz, record(), settings);
        expect(hidden.map(item => [item.style, item.visible, item.hiddenWithMap])).toEqual([
            ["lines", false, true],
            ["solid", false, true],
        ]);
        // One style: the record in it, hidden
        expect(sceneDefaultMapRecords(mtz, record(), { ...settings, defaultCrystalMapRepresentation: "lit-lines" })).toMatchObject([
            { style: "lit-lines", visible: false },
        ]);
        const em = { ...mtz, isEM: true, suggestedContourLevel: 0.05 };
        expect(sceneDefaultMapRecords(em, record({ style: "solid", originLock: { centre: [1, 2, 3] } }), settings)).toMatchObject([
            { style: "solid", visible: true },
        ]);
    });

    it("draw the same as others: by what is drawn and shown, not by id", () => {
        const set = defaultMapRecords(crystal, record(), "filled-mesh");
        const again = defaultMapRecords(crystal, record({ id: "other" }), "filled-mesh");
        expect(drawSameMaps(set, again)).toBe(true);
        expect(drawSameMaps(set, [again[0]])).toBe(false);
        expect(drawSameMaps(set, [again[0], { ...again[1], visible: false }])).toBe(false);
        expect(drawSameMaps(set, [again[0], { ...again[1], contourLevel: 0.5 }])).toBe(false);
    });
});

describe("a map reaching the store", () => {
    type FakeMap = ReturnType<typeof fakeMap>;
    const fakeMap = (molNo: number, fields: Record<string, unknown> = {}) => ({
        molNo,
        uniqueId: `map-${molNo}`,
        name: `map ${molNo}`,
        showOnLoad: true,
        isEM: false,
        isCube: false,
        isDifference: false,
        mapRmsd: 0.2,
        suggestedContourLevel: null as number | null,
        suggestedRadius: 15,
        mapCentre: [-10, -20, -30],
        initialDisplay: undefined as MapInitialDisplay | undefined,
        defaultMapColour: { r: 0.3, g: 0.3, b: 0.7 },
        defaultPositiveMapColour: { r: 0.4, g: 0.8, b: 0.4 },
        defaultNegativeMapColour: { r: 0.8, g: 0.4, b: 0.4 },
        drawMapSlice: async () => {},
        hideMapSlice: () => {},
        ...fields,
    });
    const emMap = (molNo: number, fields: Record<string, unknown> = {}) =>
        fakeMap(molNo, { isEM: true, suggestedContourLevel: 0.05, suggestedRadius: 90, ...fields });

    const setUp = () => {
        const store = createMoorhenStore();
        const instance = {
            store,
            dispatch: store.dispatch,
            getMapList: () => store.getState().maps,
            workerCommand: {
                get_map_contours_mesh: async (): Promise<null> => null,
                get_map_contours_mesh_coloured_by_other_map: async (): Promise<null> => null,
            },
        };
        const driver = new MapDisplayDriver(instance as never);
        driver.start();
        const load = (map: FakeMap) => {
            Object.defineProperty(map, "sliceRepresentation", { get: (): undefined => undefined });
            store.dispatch(addMap(map as never));
            return selectMapRepresentationsOfMap(store.getState(), map.uniqueId);
        };
        const records = (mapUid: string) => selectMapRepresentationsOfMap(store.getState(), mapUid);
        return { store, driver, load, records };
    };
    const drawn = (records: MapRepresentationData[]) => records.map(item => [item.style, item.contourLevel]);

    it("is drawn as before when the scene's defaults are untouched: a mesh at 1 rms, an EM map a surface drawn whole", () => {
        const { load, driver } = setUp();
        expect(drawn(load(fakeMap(1)))).toEqual([["lines", 0.2]]);
        const em = load(emMap(2));
        expect(drawn(em)).toEqual([["solid", 0.05]]);
        expect(em[0].originLock).toEqual({ centre: [10, 20, 30] });
        driver.stop();
    });

    it("takes the shown scene's default for its kind: one for crystallographic maps, one for EM maps", () => {
        const { store, load, driver } = setUp();
        store.dispatch(setDefaultCrystalMapRepresentation("filled-mesh"));
        store.dispatch(setDefaultEMMapRepresentation("lit-lines"));
        expect(drawn(load(fakeMap(1)))).toEqual([
            ["lines", 0.2],
            ["solid", 0.2],
        ]);
        const em = load(emMap(2));
        expect(drawn(em)).toEqual([["lit-lines", 0.05]]);
        expect(em[0].originLock).toEqual({ centre: [10, 20, 30] });

        store.dispatch(setDefaultCrystalMapRepresentation("solid"));
        store.dispatch(setDefaultEMMapRepresentation("envelope"));
        expect(drawn(load(fakeMap(3)))).toEqual([["solid", 0.2]]);
        const envelope = load(emMap(4));
        expect(drawn(envelope)).toEqual([
            ["solid", 0.025],
            ["lit-lines", 0.05 * 1.5],
        ]);
        // Both drawn whole, around the map's centre
        expect(envelope.map(item => item.originLock)).toEqual([{ centre: [10, 20, 30] }, { centre: [10, 20, 30] }]);
        // Maps already there are not changed by the choice
        expect(drawn(selectMapRepresentationsOfMap(store.getState(), "map-1"))).toHaveLength(2);
        expect(drawn(selectMapRepresentationsOfMap(store.getState(), "map-2"))).toEqual([["lit-lines", 0.05]]);
        driver.stop();
    });

    it("an EM map in a scene that draws them around the view: not locked, at the local radius", () => {
        const { store, load, driver } = setUp();
        store.dispatch(setDefaultEMMapRepresentation("mesh-and-surface"));
        store.dispatch(setDefaultEMMapDrawMode("local"));
        const em = load(emMap(1));
        expect(drawn(em)).toEqual([
            ["lines", 0.05],
            ["solid", 0.05 * 3],
        ]);
        expect(em.map(item => item.originLock)).toEqual([null, null]);
        expect(em.map(item => currentRadius(item))).toEqual([EM_LOCAL_RADIUS, EM_LOCAL_RADIUS]);
        // A crystallographic map is around the view whatever the scene says
        store.dispatch(setDefaultEMMapDrawMode("full"));
        expect(load(fakeMap(2))[0].originLock).toBeNull();
        driver.stop();
    });

    it("an EM map given a style or a level is drawn whole, unless it is given where: a map made from one drawn locally", () => {
        const { store, load, driver } = setUp();
        store.dispatch(setDefaultEMMapDrawMode("local"));
        // A session's map: saved when EM maps were loaded whole
        const fromSession = load(emMap(1, { initialDisplay: { style: "solid", contourLevel: 0.07 } }));
        expect(fromSession).toMatchObject([{ style: "solid", contourLevel: 0.07, originLock: { centre: [10, 20, 30] } }]);
        // A map made from another takes its draw mode (displayToCopy)
        const local = record({ style: "lit-lines", originLock: null });
        expect(displayToCopy(local)).toMatchObject({ style: "lit-lines", originLock: null });
        expect(load(emMap(2, { initialDisplay: displayToCopy(local) }))).toMatchObject([{ style: "lit-lines", originLock: null }]);
        const whole = record({ style: "solid", originLock: { centre: [4, 5, 6] } });
        expect(load(emMap(3, { initialDisplay: displayToCopy(whole) }))).toMatchObject([
            { style: "solid", originLock: { centre: [4, 5, 6] } },
        ]);
        driver.stop();
    });

    it("in a scene that does not show new crystallographic maps: loaded with its representations, hidden, shown by its eye", () => {
        const { store, load, records, driver } = setUp();
        store.dispatch(setDefaultCrystalMapVisible(false));
        expect(load(fakeMap(1))).toMatchObject([{ style: "lines", contourLevel: 0.2, visible: false }]);
        store.dispatch(setDefaultCrystalMapRepresentation("mesh-and-surface"));
        expect(load(fakeMap(2)).map(item => [item.style, item.visible])).toEqual([
            ["lines", false],
            ["solid", false],
        ]);
        store.dispatch(setMapVisible({ mapUid: "map-2", visible: true }));
        expect(records("map-2").map(item => item.visible)).toEqual([true, true]);
        // EM maps are another setting
        expect(load(emMap(3))).toMatchObject([{ style: "solid", visible: true }]);
        store.dispatch(setDefaultEMMapVisible(false));
        expect(load(emMap(4))).toMatchObject([{ style: "solid", visible: false }]);
        // A map made from another, a session's map: shown as given
        expect(load(fakeMap(5, { initialDisplay: { style: "solid", contourLevel: 0.5 } }))).toMatchObject([{ visible: true }]);
        driver.stop();
    });

    it("the user is told why a map loaded to be shown is not: the scene hides maps of its kind", () => {
        const { store, load, driver } = setUp();
        const messages = () => store.getState().snackBars.map(snackbar => snackbar.message);
        load(fakeMap(1));
        expect(messages()).toEqual([]);

        store.dispatch(setDefaultCrystalMapVisible(false));
        // Two maps of one MTZ: said once, and not again for a map loaded later
        load(fakeMap(2));
        load(fakeMap(3, { isDifference: true }));
        load(fakeMap(6));
        expect(messages()).toEqual([
            'Crystal maps are hidden by default in the "General" scene. Toggle visibility in the maps panel, or change this in the scene settings.',
        ]);
        expect(store.getState().snackBars[0]).toMatchObject({ variant: "warning" });

        // EM maps are shown: nothing said; hidden too: their own message, beside the other
        load(emMap(4));
        expect(messages()).toHaveLength(1);
        store.dispatch(setDefaultEMMapVisible(false));
        load(emMap(5));
        expect(messages()).toEqual([
            expect.stringMatching(/^Crystal maps are hidden/),
            expect.stringMatching(/^EM maps are hidden by default in the "General" scene/),
        ]);
        driver.stop();
    });

    it("nothing is said of a map that is hidden for another reason, or shown as given", () => {
        const { store, load, driver } = setUp();
        store.dispatch(setDefaultCrystalMapVisible(false));
        // Loaded hidden on purpose (a local resolution map, a host's `visible: false`)
        load(fakeMap(1, { showOnLoad: false }));
        // A session's map, a map made from another
        load(fakeMap(2, { initialDisplay: { style: "solid", contourLevel: 0.5 } }));
        load(fakeMap(3, { initialDisplay: { style: "solid", contourLevel: 0.5, visible: false } }));
        expect(store.getState().snackBars).toEqual([]);
        driver.stop();
    });

    it("a difference map loaded with a set as default: one representation, at 3 rms", () => {
        const { store, load, driver } = setUp();
        store.dispatch(setDefaultCrystalMapRepresentation("mesh-and-surface"));
        expect(drawn(load(fakeMap(1, { isDifference: true })))).toEqual([["lines", 0.2 * 3]]);
        driver.stop();
    });

    it("given a style or a level (a session's map, a map made from another): drawn as given, in one record", () => {
        const { store, load, driver } = setUp();
        store.dispatch(setDefaultCrystalMapRepresentation("density-layers"));
        expect(drawn(load(fakeMap(1, { initialDisplay: { style: "lit-lines", contourLevel: 0.7 } })))).toEqual([["lit-lines", 0.7]]);
        // The level alone: the style is the default's first
        expect(drawn(load(fakeMap(2, { initialDisplay: { contourLevel: 0.7 } })))).toEqual([["solid", 0.7]]);
        driver.stop();
    });

    it("given only colours (an MTZ load) or a lock (a cube file): the scene's default, with them", () => {
        const { store, load, driver } = setUp();
        store.dispatch(setDefaultCrystalMapRepresentation("mesh-and-surface"));
        const colour = { r: 1, g: 0.5, b: 0 };
        const coloured = load(fakeMap(1, { initialDisplay: { colour } }));
        expect(drawn(coloured)).toHaveLength(2);
        expect(coloured.map(item => item.colour)).toEqual([colour, colour]);
        const locked = load(fakeMap(2, { initialDisplay: { originLock: { centre: [4, 5, 6] } } }));
        expect(locked.map(item => item.originLock)).toEqual([{ centre: [4, 5, 6] }, { centre: [4, 5, 6] }]);
        driver.stop();
    });

    it("loaded hidden: its set is there, hidden, and shown whole by its eye", () => {
        const { store, load, records, driver } = setUp();
        store.dispatch(setDefaultCrystalMapRepresentation("filled-mesh"));
        expect(load(fakeMap(1, { showOnLoad: false })).map(item => item.visible)).toEqual([false, false]);
        store.dispatch(setMapVisible({ mapUid: "map-1", visible: true }));
        expect(records("map-1").map(item => item.visible)).toEqual([true, true]);
        driver.stop();
    });

    it("left without a representation: the scene's default again, not what it was loaded with", () => {
        const { store, load, records, driver } = setUp();
        const [first] = load(fakeMap(1, { initialDisplay: { style: "lit-lines", contourLevel: 0.7 } }));
        store.dispatch(setDefaultCrystalMapRepresentation("filled-mesh"));
        store.dispatch(removeMapRepresentation(first.id));
        expect(drawn(records("map-1"))).toEqual([
            ["lines", 0.2],
            ["solid", 0.2],
        ]);
        driver.stop();
    });
});

describe("the card of a map loaded hidden", () => {
    const visibility = (visible: boolean) => {
        const store = createMoorhenStore();
        store.dispatch({ type: "mapRepresentations/addMapRepresentation", payload: record({ visible }) });
        return store.getState();
    };

    it("starts collapsed, until the map is shown; a map loaded shown keeps its card open when it is hidden", () => {
        const hiddenAtLoad = { uniqueId: "map-1", showOnLoad: false };
        const shownAtLoad = { uniqueId: "map-1", showOnLoad: true };
        expect(mapCardStartsOpen(hiddenAtLoad, visibility(false))).toBe(false);
        expect(mapCardStartsOpen(hiddenAtLoad, visibility(true))).toBe(true);
        expect(mapCardStartsOpen(shownAtLoad, visibility(true))).toBe(true);
        expect(mapCardStartsOpen(shownAtLoad, visibility(false))).toBe(true);
        // Not in the store yet (its card drawn first): by how it is loaded
        expect(mapCardStartsOpen(hiddenAtLoad, createMoorhenStore().getState())).toBe(false);
    });
});
