/*
 * Per-file options in files.loadFiles ({ url | file | data, visible, isDifference, name, uniqueId }), files whose
 * name does not say what they are (recognised from their contents), unique IDs given by the caller (also
 * per map in files.loadMtz), and files.replace(uniqueID, data): a host says what to call a file and which
 * unique ID to give it instead of making up a file name for Moorhen to guess from, and updates a molecule
 * or map in place from contents it already holds.
 */
import pako from "pako";
import { selectIsMapVisible, selectMapRepresentationsOfMap } from "../../../src/store/mapRepresentationsSlice";
import { addMap } from "../../../src/store/mapsSlice";
import { loadCubeFile } from "../../../src/utils/loadCubeFile";
import { createCloudInstance, jobUrl, loadCootModules, readTestData, resetFetch, type CloudInstance } from "./cloudHostHarness";

jest.setTimeout(120_000);

let cloud: CloudInstance;
beforeAll(loadCootModules);
beforeEach(async () => {
    resetFetch();
    cloud = await createCloudInstance();
});
afterEach(() => cloud.cleanup());

const bytesOf = (fileName: string) => new Uint8Array(readTestData(fileName, null) as Buffer);

/** A map's display records (map-display.md), by map unique ID. They are what is drawn: `showOnLoad` only says what
 * was asked for at load */
const recordsOf = (mapUid: string) => selectMapRepresentationsOfMap(cloud.store.getState(), mapUid);
const isMapShown = (mapUid: string) => selectIsMapVisible(cloud.store.getState(), mapUid);
const allRecords = () => Object.values(cloud.store.getState().mapRepresentations.representations);

/** The console warnings of `run`, joined. Messages are checked here rather than in the snackbar list,
 * where an untagged message replaces the one before it. */
const warningsOf = async (run: () => Promise<unknown>): Promise<string> => {
    const spy = jest.spyOn(console, "warn").mockImplementation(() => {});
    try {
        await run();
        return spy.mock.calls.map(call => call.map(String).join(" ")).join("\n");
    } finally {
        spy.mockRestore();
    }
};

describe("loadFiles options", () => {
    test("a structure whose file name says nothing is recognised from its contents, and named", async () => {
        const result = await cloud.instance.files.loadFiles({ url: jobUrl("5a3h.pdb"), filename: "xyzout", name: "refined" });
        expect(result).toHaveLength(1);
        expect(result[0].type).toBe("molecule");
        const molecule = cloud.instance.getMolecule(result[0].uniqueID);
        expect(molecule.name).toBe("refined");
        expect(molecule.atomCount).toBeGreaterThan(0);
    });

    test("a plain File with no extension is recognised from its contents too", async () => {
        const result = await cloud.instance.files.loadFiles(new File([readTestData("5a3h.pdb") as string], "xyzout"));
        expect(result.map(item => item.type)).toEqual(["molecule"]);
    });

    test("a plain File with an unknown extension is left alone; given as a source, it is read", async () => {
        const text = readTestData("5a3h.pdb") as string;
        expect(await cloud.instance.files.loadFiles(new File([text], "notes.txt"))).toHaveLength(0);
        expect(await cloud.instance.files.loadFiles({ file: new File([text], "notes.txt") })).toHaveLength(1);
    });

    test("text in memory loads as a structure", async () => {
        const result = await cloud.instance.files.loadFiles({ data: readTestData("5a3h.pdb") as string, name: "from-text" });
        expect(result).toHaveLength(1);
        expect(cloud.instance.getMolecule(result[0].uniqueID).name).toBe("from-text");
    });

    test("map bytes in memory load as a map, with isDifference and name", async () => {
        const result = await cloud.instance.files.loadFiles([{ data: bytesOf("low-res-emd-32143.map"), isDifference: true, name: "Fo-Fc" }]);
        expect(result).toHaveLength(1);
        const map = cloud.instance.getMap(result[0].uniqueID);
        expect(map.name).toBe("Fo-Fc");
        expect(map.isDifference).toBe(true);
        // A difference map is never made active
        expect(cloud.store.getState().generalStates.activeMap?.uniqueId).not.toBe(map.uniqueId);
    });

    test("a gzipped map with no extension is recognised and decompressed", async () => {
        const result = await cloud.instance.files.loadFiles({ data: pako.gzip(bytesOf("low-res-emd-32143.map")) });
        expect(result.map(item => item.type)).toEqual(["map"]);
        expect(cloud.instance.getMap(result[0].uniqueID).molNo).toBeGreaterThanOrEqual(0);
    });

    test("an MTZ with no extension is recognised and its maps read", async () => {
        const result = await cloud.instance.files.loadFiles({ data: bytesOf("5a3h_sigmaa.mtz") });
        expect(result.length).toBeGreaterThan(0);
        expect(result.every(item => item.type === "map")).toBe(true);
    });

    test("isDifference: false wins over a file name that looks like a difference map", async () => {
        const result = await cloud.instance.files.loadFiles({ file: new File([bytesOf("low-res-emd-32143.map")], "x_diff.map"), isDifference: false });
        expect(cloud.instance.getMap(result[0].uniqueID).isDifference).toBe(false);
        expect(cloud.instance.getMap(result[0].uniqueID).name).toBe("x_diff");
    });

    test("an array may mix plain URLs and sources", async () => {
        const result = await cloud.instance.files.loadFiles([jobUrl("5a3h.pdb"), { url: jobUrl("4dfr.pdb"), name: "second" }]);
        expect(result.map(item => cloud.instance.getMolecule(item.uniqueID).name)).toEqual(["5a3h", "second"]);
    });
});

describe("maps drawn whole", () => {
    // The origin lock is a representation's (map-display.md): the map has no isOriginLocked / drawOrigin of its own,
    // and a session never held either. A map that is drawn whole gets its lock from what it is, in its first record.
    const lockOf = (mapUid: string) => recordsOf(mapUid)[0].originLock;
    const negated = (point: number[]) => point.map(coord => -coord);

    test("an EM map is locked at its centre", async () => {
        const [loaded] = await cloud.instance.files.loadFiles({ data: bytesOf("low-res-emd-32143.map") });
        const map = cloud.instance.getMap(loaded.uniqueID);
        expect(map.isEM).toBe(true);
        expect(lockOf(loaded.uniqueID)).not.toBeNull();
        lockOf(loaded.uniqueID).centre.forEach((coord, i) => expect(coord).toBeCloseTo(negated(map.mapCentre)[i], 5));
    });

    test("a crystallographic map follows the view", async () => {
        const result = await cloud.instance.files.loadFiles(jobUrl("5a3h_sigmaa.mtz"));
        expect(result.length).toBeGreaterThan(0);
        expect(result.map(item => lockOf(item.uniqueID))).toEqual(result.map(() => null));
    });

    test("a Gaussian cube is locked at the centre of its grid, though Coot does not call it an EM map", async () => {
        const n = 12;
        const step = 0.5;
        const values = Array.from({ length: n * n * n }, (_, i) => Math.sin(i / 7) * Math.exp(-i / 900));
        const cube = [
            "orbital",
            "Isocontour range for 85% of the density: (0.3,-0.3)",
            "    1   -3.0  -3.0  -3.0",
            `   -${n}   ${step}  0.0  0.0`,
            `   -${n}   0.0  ${step}  0.0`,
            `   -${n}   0.0  0.0  ${step}`,
            "    8   0.0   0.0  0.0  0.0",
            ...values.map(value => ` ${value.toExponential(6)}`),
            "",
        ].join("\n");
        // As files.loadFiles does for a cube, whose branch ends with a document click (no document here)
        const [map] = await loadCubeFile(new File([cube], "orbital.cube"), cloud.instance);
        cloud.instance.dispatch(addMap(map));
        expect(map.isCube).toBe(true);
        expect(map.isEM).toBe(false);
        expect(lockOf(map.uniqueId)).not.toBeNull();
        lockOf(map.uniqueId).centre.forEach((coord, i) => expect(coord).toBeCloseTo(negated(map.mapCentre)[i], 5));
        // And that is where "centre on map" goes
        await map.centreOnMap();
        cloud.store.getState().sceneSettings.origin.forEach((coord, i) => expect(coord).toBeCloseTo(map.mapCentre[i], 5));
    });
});

describe("visible", () => {
    test("a molecule loaded with visible: false is listed but hidden, and does not move the view", async () => {
        const origin = [...cloud.store.getState().sceneSettings.origin];
        const [loaded] = await cloud.instance.files.loadFiles({ url: jobUrl("5a3h.pdb"), visible: false });
        const molecule = cloud.instance.getMolecule(loaded.uniqueID);
        expect(cloud.instance.getMoleculeList()).toContain(molecule);
        expect(cloud.store.getState().molecules.visibleMolecules).not.toContain(molecule.molNo);
        expect(cloud.store.getState().sceneSettings.origin).toEqual(origin);
    });

    test("molecules are shown by default", async () => {
        const [loaded] = await cloud.instance.files.loadFiles(jobUrl("5a3h.pdb"));
        expect(cloud.store.getState().molecules.visibleMolecules).toContain(loaded.molNo);
    });

    test("a map file loaded with visible: false is not shown on load", async () => {
        const [hidden, shown] = await cloud.instance.files.loadFiles([
            { data: bytesOf("low-res-emd-32143.map"), visible: false },
            { data: bytesOf("low-res-emd-32143.map") },
        ]);
        expect(cloud.instance.getMap(hidden.uniqueID).showOnLoad).toBe(false);
        expect(cloud.instance.getMap(shown.uniqueID).showOnLoad).toBe(true);
        expect(isMapShown(hidden.uniqueID)).toBe(false);
        expect(isMapShown(shown.uniqueID)).toBe(true);
    });

    test("a map loaded hidden has its display record, ready for when it is shown", async () => {
        const [hidden] = await cloud.instance.files.loadFiles({ data: bytesOf("low-res-emd-32143.map"), visible: false });
        const records = recordsOf(hidden.uniqueID);
        expect(records).toHaveLength(1);
        expect(records[0].visible).toBe(false);
        expect(records[0].contourLevel).toBeGreaterThan(0);
        expect(records[0].radius.local).toBeGreaterThan(0);
        expect(records[0].radius.full).toBeGreaterThan(0);
    });

    test("a local-resolution map is hidden by default, and shown if asked for", async () => {
        const map = bytesOf("low-res-emd-32143.map");
        const [byDefault, asked] = await cloud.instance.files.loadFiles([
            new File([map], "run_locres.mrc"),
            { file: new File([map], "other_locres.mrc"), visible: true },
        ]);
        expect(cloud.instance.getMap(byDefault.uniqueID).showOnLoad).toBe(false);
        expect(cloud.instance.getMap(asked.uniqueID).showOnLoad).toBe(true);
        expect(isMapShown(byDefault.uniqueID)).toBe(false);
        expect(isMapShown(asked.uniqueID)).toBe(true);
    });

    test("the maps of an MTZ in loadFiles follow visible", async () => {
        const result = await cloud.instance.files.loadFiles({ url: jobUrl("5a3h_sigmaa.mtz"), visible: false });
        expect(result.length).toBeGreaterThan(0);
        expect(result.map(item => cloud.instance.getMap(item.uniqueID).showOnLoad)).toEqual(result.map(() => false));
        expect(result.map(item => recordsOf(item.uniqueID).length)).toEqual(result.map(() => 1));
        expect(result.map(item => isMapShown(item.uniqueID))).toEqual(result.map(() => false));
    });

    test("loadMtz takes visible per map", async () => {
        const result = await cloud.instance.files.loadMtz(jobUrl("5a3h_sigmaa.mtz"), [
            { columns: { F: "FWT", PHI: "PHWT" } },
            { columns: { F: "DELFWT", PHI: "PHDELWT" }, isDifference: true, visible: false },
        ]);
        expect(result.map(item => cloud.instance.getMap(item.uniqueID).showOnLoad)).toEqual([true, false]);
        expect(result.map(item => isMapShown(item.uniqueID))).toEqual([true, false]);
    });
});

describe("unique IDs given by the caller", () => {
    test("a structure and a map take the unique IDs asked for", async () => {
        const result = await cloud.instance.files.loadFiles([
            { url: jobUrl("5a3h.pdb"), uniqueId: "molecule-1" },
            { data: bytesOf("low-res-emd-32143.map"), uniqueId: "map-1" },
        ]);
        expect(result.map(item => item.uniqueID)).toEqual(["molecule-1", "map-1"]);
        expect(cloud.instance.getMolecule("molecule-1").molNo).toBe(result[0].molNo);
        expect(cloud.instance.getMap("map-1").molNo).toBe(result[1].molNo);
        // The map's display record is under the unique ID asked for
        expect(recordsOf("map-1")).toHaveLength(1);
        expect(allRecords()).toHaveLength(1);
    });

    test("a monomer from a dictionary takes it, and its dictionary is recorded against it", async () => {
        const [loaded] = await cloud.instance.files.loadFiles({ url: jobUrl("BGC.cif"), uniqueId: "monomer-1" });
        expect(loaded.uniqueID).toBe("monomer-1");
        const recordedFor = Object.values(cloud.store.getState().dictionaries.loaded).map(dictionary => dictionary.moleculeUid);
        expect(recordedFor).toContain("monomer-1");
    });

    test("a unique ID already in use loads nothing and leaves the other object alone", async () => {
        const [first] = await cloud.instance.files.loadFiles({ url: jobUrl("5a3h.pdb"), uniqueId: "taken" });
        const result = await cloud.instance.files.loadFiles({ url: jobUrl("4dfr.pdb"), uniqueId: "taken" });
        expect(result).toHaveLength(0);
        expect(cloud.instance.getMoleculeList()).toHaveLength(1);
        expect(cloud.instance.getMolecule("taken").molNo).toBe(first.molNo);
        expect(cloud.store.getState().snackBars.map(snack => snack.message).join("\n")).toMatch(/taken already in use/);
    });

    test("an MTZ in loadFiles makes several maps: they get new unique IDs", async () => {
        const result = await cloud.instance.files.loadFiles({ url: jobUrl("5a3h_sigmaa.mtz"), uniqueId: "mtz-1" });
        expect(result.length).toBeGreaterThan(1);
        expect(result.map(item => item.uniqueID)).not.toContain("mtz-1");
    });

    test("loadMtz gives each map the unique ID of its request", async () => {
        const result = await cloud.instance.files.loadMtz(jobUrl("5a3h_sigmaa.mtz"), [
            { name: "map", columns: { F: "FWT", PHI: "PHWT", Fobs: "FP", SigFobs: "SIGFP", FreeR: "FREE" }, uniqueId: "2fofc" },
            { name: "diff", columns: { F: "DELFWT", PHI: "PHDELWT" }, isDifference: true, uniqueId: "fofc" },
        ]);
        expect(result.map(item => item.uniqueID)).toEqual(["2fofc", "fofc"]);
        // The reflection data is stored under the map's own unique ID
        expect(cloud.instance.getMap("2fofc").hasReflectionData).toBe(true);
        expect(cloud.instance.getMap("2fofc").associatedReflectionFileName).toContain("2fofc");
        // So is each map's display record
        expect(allRecords().map(record => record.mapUid)).toEqual(["2fofc", "fofc"]);
    });

    test("loadMtz with a unique ID in use, or twice, loads nothing", async () => {
        await cloud.instance.files.loadFiles({ url: jobUrl("5a3h.pdb"), uniqueId: "taken" });
        const columns = { F: "FWT", PHI: "PHWT" };
        await expect(cloud.instance.files.loadMtz(jobUrl("5a3h_sigmaa.mtz"), [{ columns, uniqueId: "taken" }])).rejects.toThrow(/taken/);
        await expect(
            cloud.instance.files.loadMtz(jobUrl("5a3h_sigmaa.mtz"), [
                { columns, uniqueId: "twice" },
                { columns, uniqueId: "twice" },
            ])
        ).rejects.toThrow(/twice/);
        expect(cloud.instance.getMapList()).toHaveLength(0);
        expect(allRecords()).toHaveLength(0);
    });
});

describe("MTZ maps requested in loadFiles", () => {
    const reflection = { Fobs: "FP", SigFobs: "SIGFP", FreeR: "FREE" };
    const pair = [
        { columns: { F: "FWT", PHI: "PHWT", ...reflection }, uniqueId: "2fofc", name: "2Fo-Fc" },
        { columns: { F: "DELFWT", PHI: "PHDELWT" }, isDifference: true, visible: false, uniqueId: "fofc" },
    ];

    test("a model and its maps load in one call, the maps as requested, with one files-loaded notification", async () => {
        const notified: number[] = [];
        cloud.instance.files.newFilesLoadedCallback(loaded => notified.push(loaded.length));
        const result = await cloud.instance.files.loadFiles([
            { url: jobUrl("5a3h.pdb"), uniqueId: "model" },
            { url: jobUrl("5a3h_sigmaa.mtz"), maps: pair },
        ]);
        expect(result.map(item => item.uniqueID)).toEqual(["model", "2fofc", "fofc"]);
        const [map, diff] = [cloud.instance.getMap("2fofc"), cloud.instance.getMap("fofc")];
        expect(map.name).toBe("2Fo-Fc");
        expect(map.hasReflectionData).toBe(true);
        expect(map.showOnLoad).toBe(true);
        expect(diff.isDifference).toBe(true);
        expect(diff.showOnLoad).toBe(false);
        expect([isMapShown("2fofc"), isMapShown("fofc")]).toEqual([true, false]);
        expect(diff.selectedColumns).toMatchObject({ F: "DELFWT", PHI: "PHDELWT" });
        expect(notified).toEqual([3]);
    });

    test("MTZ bytes in memory, with no file name, take requested maps", async () => {
        const result = await cloud.instance.files.loadFiles({ data: bytesOf("5a3h_sigmaa.mtz"), maps: pair });
        expect(result.map(item => item.uniqueID)).toEqual(["2fofc", "fofc"]);
    });

    test("an MTZ that cannot give its maps loads nothing, and the other files still load", async () => {
        let result: Awaited<ReturnType<typeof cloud.instance.files.loadFiles>>;
        const warnings = await warningsOf(async () => {
            result = await cloud.instance.files.loadFiles([
                { url: jobUrl("5a3h_sigmaa.mtz"), maps: [{ columns: { F: "NOPE", PHI: "PHWT" }, uniqueId: "bad" }] },
                { url: jobUrl("5a3h.pdb"), uniqueId: "model" },
            ]);
        });
        expect(result.map(item => item.uniqueID)).toEqual(["model"]);
        expect(cloud.instance.getMapList()).toHaveLength(0);
        expect(allRecords()).toHaveLength(0);
        expect(warnings).toMatch(/Missing columns/);
    });

    test("maps requested for a file that is not an MTZ are ignored, with a warning", async () => {
        let result: Awaited<ReturnType<typeof cloud.instance.files.loadFiles>>;
        const warnings = await warningsOf(async () => {
            result = await cloud.instance.files.loadFiles({ url: jobUrl("5a3h.pdb"), maps: pair });
        });
        expect(result.map(item => item.type)).toEqual(["molecule"]);
        expect(warnings).toMatch(/not an MTZ/);
    });

    test("maps and the file-level options cannot be given together", () => {
        // Compile-time only: each map has its own name, unique ID, visibility
        // @ts-expect-error name does not apply to a file given with maps
        const source: Parameters<typeof cloud.instance.files.loadFiles>[0] = { url: "x.mtz", maps: pair, name: "x" };
        expect(source).toBeDefined();
    });
});

describe("replace", () => {
    test("a molecule takes new coordinates and keeps its unique ID and name", async () => {
        const [loaded] = await cloud.instance.files.loadFiles({ url: jobUrl("5a3h.pdb"), name: "model" });
        const molecule = cloud.instance.getMolecule(loaded.uniqueID);
        const changed: [string, string][] = [];
        cloud.instance.newMoleculeChangedCallback((uid, action) => changed.push([uid, action]));

        const noLigand = readTestData("5a3h_no_ligand.pdb") as string;
        await cloud.instance.files.replace(loaded.uniqueID, noLigand);

        expect(cloud.instance.getMolecule(loaded.uniqueID)).toBe(molecule);
        expect(molecule.name).toBe("model");
        expect(changed).toContainEqual([loaded.uniqueID, "modify"]);
        await molecule.updateAtoms();
        expect(molecule.ligands.map(ligand => ligand.resName)).not.toContain("BGC");
    });

    test("a molecule takes new coordinates given as bytes", async () => {
        const [loaded] = await cloud.instance.files.loadFiles(jobUrl("5a3h.pdb"));
        await cloud.instance.files.replace(loaded.uniqueID, bytesOf("5a3h_no_ligand.pdb"));
        const molecule = cloud.instance.getMolecule(loaded.uniqueID);
        await molecule.updateAtoms();
        expect(molecule.ligands.map(ligand => ligand.resName)).not.toContain("BGC");
    });

    test("an MTZ map takes new MTZ bytes, from the same columns, keeping its reflection data", async () => {
        const [loaded] = await cloud.instance.files.loadMtz(jobUrl("5a3h_sigmaa.mtz"), [
            { name: "map", columns: { F: "FWT", PHI: "PHWT", Fobs: "FP", SigFobs: "SIGFP", FreeR: "FREE" }, calcStructFact: true },
        ]);
        const map = cloud.instance.getMap(loaded.uniqueID);
        const columns = { ...map.selectedColumns };
        // The reflection data file is replaced too, though one of that name is there already
        const warnings = await warningsOf(() => cloud.instance.files.replace(loaded.uniqueID, bytesOf("5a3h_sigmaa.mtz")));
        expect(warnings).not.toMatch(/Unable to associate/);
        expect(cloud.instance.getMap(loaded.uniqueID)).toBe(map);
        expect(map.selectedColumns).toEqual(columns);
        expect(map.hasReflectionData).toBe(true);
    });

    test("a replaced MTZ map keeps its display: colour, level and visibility are the user's", async () => {
        const colour = { r: 0.3, g: 0.4, b: 0.9 };
        const [shown, hidden] = await cloud.instance.files.loadMtz(jobUrl("5a3h_sigmaa.mtz"), [
            { name: "map", columns: { F: "FWT", PHI: "PHWT" }, style: { colour } },
            { name: "diff", columns: { F: "DELFWT", PHI: "PHDELWT" }, isDifference: true, visible: false },
        ]);
        const before = [recordsOf(shown.uniqueID), recordsOf(hidden.uniqueID)];
        expect(before[0][0].colour).toEqual(colour);
        await cloud.instance.files.replace(shown.uniqueID, bytesOf("5a3h_sigmaa.mtz"));
        await cloud.instance.files.replace(hidden.uniqueID, bytesOf("5a3h_sigmaa.mtz"));
        expect([recordsOf(shown.uniqueID), recordsOf(hidden.uniqueID)]).toEqual(before);
        expect([isMapShown(shown.uniqueID), isMapShown(hidden.uniqueID)]).toEqual([true, false]);
    });

    test("an MTZ map refuses text", async () => {
        const [loaded] = await cloud.instance.files.loadMtz(jobUrl("5a3h_sigmaa.mtz"), [{ name: "map", columns: { F: "FWT", PHI: "PHWT" } }]);
        await expect(cloud.instance.files.replace(loaded.uniqueID, "not mtz")).rejects.toThrow(/bytes/);
    });

    test("a map read from a map file cannot be replaced", async () => {
        const [loaded] = await cloud.instance.files.loadFiles({ data: bytesOf("low-res-emd-32143.map") });
        await expect(cloud.instance.files.replace(loaded.uniqueID, bytesOf("low-res-emd-32143.map"))).rejects.toThrow(/MTZ/);
    });

    test("an unknown unique ID is refused", async () => {
        await expect(cloud.instance.files.replace("no-such-id", "")).rejects.toThrow(/No molecule or map/);
    });
});
