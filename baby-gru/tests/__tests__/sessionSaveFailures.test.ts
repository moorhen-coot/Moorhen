/**
 * A session saved when a molecule or a map cannot be: it is saved without it (a map whose reflection data cannot be
 * had, without that data), the user is shown which (an error report, ErrorReportOverlay), and the session loads.
 */
import { moorhensession } from "@/protobuf/MoorhenSession";
import { setActiveMap } from "@/store/generalStatesSlice";
import { addMap, removeMap } from "@/store/mapsSlice";
import type { MoorhenMap } from "@/utils/MoorhenMap";
import { MoorhenTimeCapsule, type backupSession } from "@/utils/MoorhenTimeCapsule";
import { type CloudInstance, createCloudInstance, flush, jobUrl, loadCootModules } from "./cloudHost/cloudHostHarness";

jest.setTimeout(300_000);

let first: CloudInstance;
let second: CloudInstance;

beforeAll(loadCootModules);
afterEach(async () => {
    jest.restoreAllMocks();
    await first?.cleanup();
    await second?.cleanup();
    first = undefined;
    second = undefined;
});

const loadModel = async (cloud: CloudInstance, fileName: string) => {
    const [entry] = await cloud.instance.files.loadFiles({ url: jobUrl(fileName), filename: fileName }, "cloud");
    return cloud.instance.getMolecule(entry.uniqueID);
};

/** The two maps of 5a3h's MTZ, the first with its reflection data */
const loadMaps = async (cloud: CloudInstance) => {
    await cloud.instance.files.loadMtz(
        jobUrl("5a3h_sigmaa.mtz"),
        [
            { name: "map", columns: { F: "FWT", PHI: "PHWT", Fobs: "FP", SigFobs: "SIGFP", FreeR: "FREE" }, calcStructFact: true },
            { name: "diff-map", columns: { F: "DELFWT", PHI: "PHDELWT" }, isDifference: true },
        ],
        "cloud"
    );
    await flush(100);
    const maps = cloud.store.getState().maps as MoorhenMap[];
    return { map: maps.find(item => item.name === "map"), diffMap: maps.find(item => item.name === "diff-map") };
};

const timeCapsuleOf = (cloud: CloudInstance) => cloud.instance.getTimeCapsuleRef().current;
const reportsOf = (cloud: CloudInstance) => cloud.store.getState().globalUI.errorReports;

/** The session saved as a file (protobuf), loaded into a second instance */
const restoreAsFile = async (session: backupSession) => {
    const bytes = moorhensession.Session.encode(moorhensession.Session.fromObject(session)).finish();
    const buffer = bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer;
    second = await createCloudInstance();
    expect(await MoorhenTimeCapsule.loadSessionFromArrayBuffer(buffer, second.instance)).toBe(0);
    await flush(100);
    return second;
};

test("a copy of a map whose original was deleted is saved without the original's reflection data", async () => {
    // The user's case: a derived map names its original's MTZ file in the worker, which deleting the original deletes
    first = await createCloudInstance();
    await loadModel(first, "5a3h.pdb");
    const { map } = await loadMaps(first);
    const copy = await map.copyMap();
    first.store.dispatch(addMap(copy));
    await map.delete();
    first.store.dispatch(removeMap(map));
    expect(copy.hasReflectionData).toBe(true);

    const session = await timeCapsuleOf(first).fetchSession(true);

    expect(session.mapData.map(item => item.name)).toEqual(["diff-map", "Copy of map"]);
    const savedCopy = session.mapData[1];
    expect(savedCopy.mapData.length).toBeGreaterThan(0);
    expect(savedCopy).toMatchObject({ hasReflectionData: false, reflectionData: null, associatedReflectionFileName: null });
    const [report] = reportsOf(first);
    expect(reportsOf(first)).toHaveLength(1);
    expect(report.title).toBe("Error while saving the session file");
    expect(report.messages).toEqual([
        "An error occurred when saving the reflection data of Copy of map, the session file will have this map without it: " +
            "no live map updates or R-factors once loaded.",
    ]);
    expect(report.details).toHaveLength(1);
    // The user's error: the file is not there (in the app with the worker's words around it)
    expect(report.details[0]).toMatch(/^Copy of map: .*no such file or directory/i);
    expect(timeCapsuleOf(first).busy).toBe(false);

    const restored = await restoreAsFile(session);
    expect(restored.store.getState().maps.map(item => [item.name, item.hasReflectionData])).toEqual([
        ["diff-map", false],
        ["Copy of map", false],
    ]);
});

test("a molecule or a map that cannot be saved is left out, and what refers to it follows", async () => {
    first = await createCloudInstance();
    const model = await loadModel(first, "5a3h.pdb");
    const other = await loadModel(first, "5a3h_no_ligand.pdb");
    const { map, diffMap } = await loadMaps(first);
    model.connectedToMaps = [map.molNo, map.molNo, diffMap.molNo];
    first.store.dispatch(setActiveMap(diffMap));
    jest.spyOn(other, "writeStructureForSession").mockRejectedValue(new Error("no structure"));
    jest.spyOn(map, "getMap").mockRejectedValue(new Error("no grid"));

    const session = await timeCapsuleOf(first).fetchSession(true);

    expect(session.moleculeData.map(item => item.name)).toEqual([model.name]);
    // Updating maps cannot be restored without the map they update from
    expect(session.moleculeData[0].connectedToMaps).toEqual([]);
    expect(session.mapData.map(item => item.name)).toEqual(["diff-map"]);
    // Among the maps saved, not the maps loaded
    expect(session.activeMapIndex).toBe(0);
    expect(reportsOf(first).map(report => report.messages)).toEqual([
        [
            `An error occurred when saving ${other.name}, the session file will be missing this molecule.`,
            "An error occurred when saving map, the session file will be missing this map.",
        ],
    ]);
    expect(reportsOf(first)[0].details).toEqual([`${other.name}: no structure`, "map: no grid"]);

    const restored = await restoreAsFile(session);
    expect(restored.instance.getMoleculeList().map(molecule => molecule.name)).toEqual([model.name]);
    expect(restored.store.getState().maps.map(item => item.name)).toEqual(["diff-map"]);
    expect(restored.store.getState().generalStates.activeMap?.name).toBe("diff-map");
});

test("automatic backups leave a failing map out, show it once, and never fail the edit", async () => {
    first = await createCloudInstance();
    const model = await loadModel(first, "5a3h.pdb");
    const { diffMap } = await loadMaps(first);
    const timeCapsule = timeCapsuleOf(first);
    // Whatever a backup made while loading stored of the maps, so that the next one fetches it again
    for (const keyString of (await timeCapsule.storageInstance.keys()) as string[]) {
        if (JSON.parse(keyString).type === "mapData") await timeCapsule.storageInstance.removeItem(keyString);
    }
    jest.spyOn(diffMap, "getMap").mockRejectedValue(new Error("no grid"));
    timeCapsule.modificationCount = 0;
    timeCapsule.modificationCountBackupThreshold = 1;

    // Edits, each journalled with an automatic backup after the worker made it
    await expect(first.instance.workerCommand.flipPeptide_cid(model.molNo, "//A/20/C", "")).resolves.not.toBeUndefined();
    await expect(first.instance.workerCommand.flipPeptide_cid(model.molNo, "//A/30/C", "")).resolves.not.toBeUndefined();

    expect(reportsOf(first).map(report => [report.title, report.messages])).toEqual([
        ["Error while saving the backup", ["An error occurred when saving diff-map, the backup will be missing this map."]],
    ]);
    const backup: backupSession = JSON.parse((await timeCapsule.retrieveLastBackup()) as string);
    expect(backup.mapData.map(item => item.name)).toEqual(["map"]);
    expect(timeCapsule.busy).toBe(false);
});
