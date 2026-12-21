/*
 * A scene's default map representations when scenes are switched (src/.roadmaps/map-display.md): a map the scene has
 * not seen gets the scene's default for its kind (crystallographic or EM), as a molecule it has not seen gets its
 * default style. What the defaults are and a map reaching the store: sceneDefaultMaps.test.ts.
 */
import { selectMapRepresentationsOfMap, setMapVisible, setPrimaryMapRepresentation } from "@/store/mapRepresentationsSlice";
import {
    setDefaultCrystalMapRepresentation,
    setDefaultCrystalMapVisible,
    setDefaultEMMapDrawMode,
    setDefaultEMMapRepresentation,
    setDefaultRepresentationStyle,
} from "@/store/sceneSettingsSlice";
import { clearSnackbar } from "@/store/snackbarSlice";
import { MoorhenTimeCapsule } from "@/utils/MoorhenTimeCapsule";
import { type CloudInstance, createCloudInstance, jobUrl, loadCootModules } from "./cloudHost/cloudHostHarness";

jest.setTimeout(120000);

let cloud: CloudInstance;

beforeAll(loadCootModules);

beforeEach(async () => {
    cloud = await createCloudInstance();
    await cloud.instance.files.loadFiles({ url: jobUrl("5a3h.pdb"), filename: "molecule.pdb" }, "cloud");
});

afterEach(async () => {
    await cloud.instance.getPreferences().localStorageInstance.clear();
    await cloud.cleanup();
});

const state = () => cloud.store.getState();
const loadMaps = async () =>
    (
        await cloud.instance.files.loadMtz(jobUrl("5a3h_sigmaa.mtz"), [
            { name: "map", columns: { F: "FWT", PHI: "PHWT" } },
            { name: "diff-map", columns: { F: "DELFWT", PHI: "PHDELWT" }, isDifference: true },
        ])
    ).map(result => result.uniqueID);
const records = (mapUid: string) => selectMapRepresentationsOfMap(state(), mapUid);
const styles = (mapUid: string) => records(mapUid).map(record => record.style);
const hiddenMessages = () =>
    state()
        .snackBars.map(snackbar => snackbar.message)
        .filter(message => message.includes("hidden by default"));
const rms = (mapUid: string) => cloud.instance.getMapList().find(map => map.uniqueId === mapUid).mapRmsd;

describe("a scene's default map representations", () => {
    test("a map is loaded as the shown scene draws new maps", async () => {
        cloud.store.dispatch(setDefaultCrystalMapRepresentation("mesh-and-surface"));
        const [mapUid, diffUid] = await loadMaps();
        expect(styles(mapUid)).toEqual(["lines", "solid"]);
        expect(records(mapUid)[0].contourLevel).toBeCloseTo(rms(mapUid));
        expect(records(mapUid)[1].contourLevel).toBeCloseTo(3 * rms(mapUid));
        // The colours an MTZ load gives its maps, on both
        expect(records(mapUid)[1].colour).toEqual(records(mapUid)[0].colour);
        // The difference map: the set's first representation, at its own level
        expect(styles(diffUid)).toEqual(["lines"]);
        expect(records(diffUid)[0].contourLevel).toBeCloseTo(3 * rms(diffUid));
    });

    test("a scene shown for the first time draws the maps its own way, and each scene keeps its own", async () => {
        const { userScene } = cloud.instance;
        const [mapUid, diffUid] = await loadMaps();
        const inGeneral = records(mapUid);
        const diffInGeneral = records(diffUid);
        expect(styles(mapUid)).toEqual(["lines"]);

        // Model Building's defaults are a mesh too: nothing to change, nothing redrawn
        const shown = state().mapRepresentations.representations;
        await userScene.select("Model Building");
        expect(state().mapRepresentations.representations).toBe(shown);

        // Its default changed: the maps it has are left as they are...
        cloud.store.dispatch(setDefaultCrystalMapRepresentation("filled-mesh"));
        expect(styles(mapUid)).toEqual(["lines"]);
        // ...and a custom scene starts as a copy of what is shown, default included
        await userScene.create("Figure");
        expect(styles(mapUid)).toEqual(["lines"]);
        expect(state().sceneSettings.defaultCrystalMapRepresentation).toBe("filled-mesh");

        await userScene.select("General");
        expect(records(mapUid)).toEqual(inGeneral);
        expect(records(diffUid)).toEqual(diffInGeneral);
    });

    test("a map loaded while another scene is shown gets a scene's default when that scene is next shown", async () => {
        const { userScene } = cloud.instance;
        // General draws new crystallographic maps as a surface; Model Building (shown once, so it has content) a mesh
        cloud.store.dispatch(setDefaultCrystalMapRepresentation("solid"));
        await userScene.select("Model Building");
        const [mapUid, diffUid] = await loadMaps();
        expect(styles(mapUid)).toEqual(["lines"]);
        // Its level moved, its colour picked, in Model Building
        const colour = { r: 1, g: 0.5, b: 0 };
        cloud.store.dispatch(setPrimaryMapRepresentation({ mapUid, changes: { contourLevel: 0.777, colour } }));

        await userScene.select("General");
        // General has not seen them: its default style, the map otherwise as it was shown
        expect(styles(mapUid)).toEqual(["solid"]);
        expect(records(mapUid)[0]).toMatchObject({ contourLevel: 0.777, colour, visible: true });
        expect(styles(diffUid)).toEqual(["solid"]);

        // Each scene then keeps its own
        await userScene.select("Model Building");
        expect(styles(mapUid)).toEqual(["lines"]);
        expect(records(mapUid)[0]).toMatchObject({ contourLevel: 0.777, colour });
        await userScene.select("General");
        expect(styles(mapUid)).toEqual(["solid"]);
    });

    test("a set as default: the map's representations are replaced by the set; a map loaded hidden stays hidden", async () => {
        const { userScene } = cloud.instance;
        await userScene.select("Model Building");
        cloud.store.dispatch(setDefaultCrystalMapRepresentation("density-layers"));
        await userScene.select("General");
        const [mapUid, diffUid] = (
            await cloud.instance.files.loadMtz(jobUrl("5a3h_sigmaa.mtz"), [
                { name: "map", columns: { F: "FWT", PHI: "PHWT" } },
                { name: "diff-map", columns: { F: "DELFWT", PHI: "PHDELWT" }, isDifference: true, visible: false },
            ])
        ).map(result => result.uniqueID);
        expect(records(diffUid)).toMatchObject([{ visible: false }]);

        await userScene.select("Model Building");
        expect(styles(mapUid)).toEqual(["solid", "solid", "solid"]);
        expect(records(mapUid).map(record => record.contourLevel / rms(mapUid))).toEqual([
            expect.closeTo(1),
            expect.closeTo(2),
            expect.closeTo(4),
        ]);
        expect(records(mapUid).every(record => record.visible)).toBe(true);
        // The difference map: one surface, hidden as it was loaded
        expect(records(diffUid)).toMatchObject([{ style: "solid", visible: false }]);
        expect(records(diffUid)[0].contourLevel).toBeCloseTo(3 * rms(diffUid));

        // Shown again as it is: nothing replaced
        await userScene.select("General");
        const shown = state().mapRepresentations.representations;
        await userScene.select("Model Building");
        await userScene.select("General");
        expect(state().mapRepresentations.representations).toEqual(shown);
    });

    test("a map hidden by hand in one scene is shown by a scene that has not seen it", async () => {
        const { userScene } = cloud.instance;
        await userScene.select("Model Building");
        await userScene.select("General");
        const [mapUid] = await loadMaps();
        cloud.store.dispatch(setMapVisible({ mapUid, visible: false }));
        await userScene.select("Model Building");
        expect(records(mapUid)).toMatchObject([{ style: "lines", visible: true }]);
        await userScene.select("General");
        expect(records(mapUid)).toMatchObject([{ style: "lines", visible: false }]);
    });

    test("a scene that meets a map and hides it says so", async () => {
        const { userScene } = cloud.instance;
        await userScene.select("Model Building");
        cloud.store.dispatch(setDefaultCrystalMapVisible(false));
        await userScene.select("General");
        const [mapUid] = await loadMaps();
        expect(hiddenMessages()).toEqual([]);
        await userScene.select("Model Building");
        expect(records(mapUid)).toMatchObject([{ visible: false }]);
        expect(hiddenMessages()).toEqual([
            'Crystal maps are hidden by default in the "Model Building" scene. Toggle visibility in the maps panel, or change this in the scene settings.',
        ]);
        // Shown again with the maps it has: nothing more to say
        cloud.store.dispatch(clearSnackbar());
        await userScene.select("General");
        await userScene.select("Model Building");
        expect(hiddenMessages()).toEqual([]);
    });

    test("a scene that does not show crystallographic maps: hidden there with their representations, shown in the other", async () => {
        const { userScene } = cloud.instance;
        // General: for figures, maps hidden, a mesh and a surface when their eye shows them. Model Building as it comes.
        cloud.store.dispatch(setDefaultCrystalMapVisible(false));
        cloud.store.dispatch(setDefaultCrystalMapRepresentation("mesh-and-surface"));
        const [mapUid, diffUid] = await loadMaps();
        expect(records(mapUid).map(record => [record.style, record.visible])).toEqual([
            ["lines", false],
            ["solid", false],
        ]);
        expect(records(diffUid)).toMatchObject([{ style: "lines", visible: false }]);
        // Said, once for the two maps
        expect(hiddenMessages()).toEqual([
            'Crystal maps are hidden by default in the "General" scene. Toggle visibility in the maps panel, or change this in the scene settings.',
        ]);
        cloud.store.dispatch(clearSnackbar());

        // Model Building, first visit: its own way, shown
        await userScene.select("Model Building");
        expect(hiddenMessages()).toEqual([]);
        expect(records(mapUid)).toMatchObject([{ style: "lines", visible: true }]);
        expect(records(diffUid)).toMatchObject([{ style: "lines", visible: true }]);
        // A second pair loaded there is shown...
        const [secondUid] = await loadMaps();
        expect(records(secondUid)).toMatchObject([{ style: "lines", visible: true }]);

        // ...and hidden in General, which has not seen it; the first pair is as General left it
        await userScene.select("General");
        expect(records(secondUid).map(record => [record.style, record.visible])).toEqual([
            ["lines", false],
            ["solid", false],
        ]);
        expect(records(mapUid).every(record => !record.visible)).toBe(true);
        // Not said again for the pair General meets and hides: it is said once
        expect(hiddenMessages()).toEqual([]);
        // Its eye shows the set
        cloud.store.dispatch(setMapVisible({ mapUid: secondUid, visible: true }));
        expect(records(secondUid).map(record => record.visible)).toEqual([true, true]);

        await userScene.select("Model Building");
        expect(records(mapUid)).toMatchObject([{ visible: true }]);
        expect(records(secondUid)).toMatchObject([{ style: "lines", visible: true }]);
    });

    test("an EM map takes the scene's EM default, a crystallographic one the other", async () => {
        const { userScene } = cloud.instance;
        await userScene.select("Model Building");
        cloud.store.dispatch(setDefaultEMMapRepresentation("lit-lines"));
        cloud.store.dispatch(setDefaultEMMapDrawMode("full"));
        cloud.store.dispatch(setDefaultCrystalMapRepresentation("solid"));
        await userScene.select("General");
        const [mapUid, diffUid] = await loadMaps();
        // Flagged as an EM map once drawn (the test data has none): what a scene switch goes by
        cloud.instance.getMapList().find(map => map.uniqueId === mapUid).isEM = true;
        expect(records(mapUid)[0].originLock).toBeNull();

        await userScene.select("Model Building");
        expect(styles(mapUid)).toEqual(["lit-lines"]);
        // Drawn whole there, as that scene draws EM maps; the other map stays around the view
        expect(records(mapUid)[0].originLock).not.toBeNull();
        expect(styles(diffUid)).toEqual(["solid"]);
        expect(records(diffUid)[0].originLock).toBeNull();
    });

    test("Model Building as it comes: an EM map shown whole as a surface becomes a mesh and a surface around the view", async () => {
        const { userScene } = cloud.instance;
        const [mapUid, diffUid] = await loadMaps();
        const map = cloud.instance.getMapList().find(item => item.uniqueId === mapUid);
        map.isEM = true;
        // As General loads an EM map: whole, a surface
        cloud.store.dispatch(setPrimaryMapRepresentation({ mapUid, changes: { style: "solid", originLock: { centre: [1, 2, 3] } } }));
        const inGeneral = records(mapUid);

        await userScene.select("Model Building");
        expect(styles(mapUid)).toEqual(["lines", "solid"]);
        expect(records(mapUid).map(record => record.originLock)).toEqual([null, null]);
        // The crystallographic one: a mesh in both scenes, untouched
        expect(styles(diffUid)).toEqual(["lines"]);

        await userScene.select("General");
        expect(records(mapUid)).toEqual(inGeneral);
    });

    test("a snapshot taken before a map was loaded hides it, as it is drawn; the next scene shows it again", async () => {
        const { userScene } = cloud.instance;
        cloud.store.dispatch(setDefaultCrystalMapRepresentation("filled-mesh"));
        const before = userScene.takeSnapshot("Before the maps");
        cloud.store.dispatch(setDefaultCrystalMapRepresentation("lines"));
        const [mapUid] = await loadMaps();
        expect(styles(mapUid)).toEqual(["lines"]);
        await userScene.select(before);
        expect(styles(mapUid)).toEqual(["lines"]);
        expect(records(mapUid).map(record => record.visible)).toEqual([false]);
        await userScene.select("Model Building");
        expect(records(mapUid).some(record => record.visible)).toBe(true);
    });

    test("resetting a scene's representations gives every map the scene's default again", async () => {
        const { userScene } = cloud.instance;
        const [mapUid, diffUid] = await loadMaps();
        const colour = { r: 1, g: 0.5, b: 0 };
        cloud.store.dispatch(setPrimaryMapRepresentation({ mapUid, changes: { style: "solid", colour } }));
        await cloud.instance.mapRepresentation.wizard(diffUid, "mesh-and-surface");
        expect(styles(diffUid)).toEqual(["lines", "solid"]);

        // Settings only: the maps are left as they are
        await userScene.reset("General", "default", false);
        expect(styles(mapUid)).toEqual(["solid"]);
        expect(styles(diffUid)).toEqual(["lines", "solid"]);

        await userScene.reset("General", "default", true);
        expect(styles(mapUid)).toEqual(["lines"]);
        expect(records(mapUid)[0].colour).toEqual(colour);
        expect(styles(diffUid)).toEqual(["lines"]);
    });

    test("a session's maps come back as saved, whatever the defaults are when it is loaded", async () => {
        const { userScene } = cloud.instance;
        const [mapUid] = await loadMaps();
        cloud.store.dispatch(setPrimaryMapRepresentation({ mapUid, changes: { style: "lit-lines", contourLevel: 0.555 } }));
        const session = JSON.stringify(await cloud.instance.getTimeCapsuleRef().current.fetchSession(false));

        cloud.store.dispatch(setDefaultCrystalMapRepresentation("density-layers"));
        cloud.store.dispatch(setDefaultRepresentationStyle("CBs"));
        await userScene.select("Model Building");
        await MoorhenTimeCapsule.loadSessionFromJsonString(session, cloud.instance);

        const loaded = cloud.instance.getMapList().find(map => map.name === "map").uniqueId;
        expect(state().userScenes.selectedScene).toBe("General");
        expect(records(loaded)).toMatchObject([{ style: "lit-lines", contourLevel: 0.555 }]);
    });
});
