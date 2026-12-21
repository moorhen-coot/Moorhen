/**
 * Reflection data kept on the main thread (InstanceManager/ReflectionData.ts): one record per MTZ file read, shared
 * by its maps, and kept for itself when Coot makes no map of the file (observations and free flags only:
 * 5a3h_fobs.mtz is 5a3h_sigmaa.mtz with FREE, FP and SIGFP alone).
 */
import { removeMap } from "@/store/mapsSlice";
import type { MoorhenMap } from "@/utils/MoorhenMap";
import { type CloudInstance, createCloudInstance, flush, jobUrl, loadCootModules, readTestData } from "./cloudHost/cloudHostHarness";

jest.setTimeout(300_000);

let cloud: CloudInstance;

beforeAll(loadCootModules);
afterEach(async () => {
    await cloud?.cleanup();
    cloud = undefined;
});

const bytesOf = (fileName: string) => new Uint8Array(readTestData(fileName, null) as Buffer);
const labels = (record: { header: { records: { columns: { label: string }[] } } }) => record.header.records.columns.map(c => c.label);

test("an MTZ with observations and no map coefficients is kept as reflection data", async () => {
    cloud = await createCloudInstance();
    const result = await cloud.instance.files.loadFiles({ url: jobUrl("5a3h_fobs.mtz"), filename: "5a3h_fobs.mtz" }, "cloud");
    await flush(50);

    expect(result).toEqual([{ type: "reflections", uniqueID: expect.any(String), molNo: -1, fileName: "5a3h_fobs.mtz" }]);
    expect(cloud.instance.getMapList()).toHaveLength(0);
    const record = cloud.instance.reflections.get(result[0].uniqueID);
    expect(record).toMatchObject({ name: "5a3h_fobs", fileName: "5a3h_fobs.mtz" });
    expect(labels(record)).toEqual(["H", "K", "L", "FREE", "FP", "SIGFP"]);
    expect(record.data).toEqual(bytesOf("5a3h_fobs.mtz"));

    // Saved as it was read; the record's own bytes are not handed out
    const saved = await cloud.instance.files.save(result[0].uniqueID, { format: "mtz" });
    expect(saved).toEqual(record.data);
    expect(saved).not.toBe(record.data);
    await expect(cloud.instance.files.save(result[0].uniqueID, { format: "map" })).rejects.toThrow(/saved as "mtz"/);

    // Kept until removed
    cloud.instance.reflections.remove(result[0].uniqueID);
    expect(cloud.instance.reflections.list()).toEqual([]);
});

test("the maps of an MTZ share one record, read from the main thread, dropped with the last of them", async () => {
    cloud = await createCloudInstance();
    await cloud.instance.files.loadFiles({ url: jobUrl("5a3h_sigmaa.mtz"), filename: "5a3h_sigmaa.mtz" }, "cloud");
    await flush(100);
    const maps = cloud.instance.getMapList() as MoorhenMap[];
    expect(maps.length).toBeGreaterThanOrEqual(2);
    expect(maps.every(map => map.hasReflectionData)).toBe(true);

    const [record] = cloud.instance.reflections.list();
    expect(cloud.instance.reflections.list()).toHaveLength(1);
    expect(maps.map(map => map.reflectionDataUid)).toEqual(maps.map(() => record.uniqueId));
    expect(cloud.instance.reflections.mapsOf(record.uniqueId).sort()).toEqual(maps.map(map => map.uniqueId).sort());

    // What a program is handed: the file, from the main thread, as a copy
    const fetched = (await maps[0].fetchReflectionData()).data.result.mtzData;
    expect(fetched).toEqual(bytesOf("5a3h_sigmaa.mtz"));
    expect(fetched).not.toBe(record.data);
    const getMtzData = jest.spyOn(cloud.instance.workerCommand, "get_mtz_data");
    await maps[1].fetchReflectionData();
    expect(getMtzData).not.toHaveBeenCalled();

    for (const map of maps.slice(0, -1)) {
        await map.delete();
        cloud.store.dispatch(removeMap(map));
    }
    expect(cloud.instance.reflections.get(record.uniqueId)).toBe(record);
    const last = maps[maps.length - 1];
    await last.delete();
    cloud.store.dispatch(removeMap(last));
    expect(cloud.instance.reflections.list()).toEqual([]);
});

test("maps requested from an MTZ hold its record when they read observations from it, and only then", async () => {
    cloud = await createCloudInstance();
    await cloud.instance.files.loadMtz(
        jobUrl("5a3h_sigmaa.mtz"),
        [
            { name: "2fofc", columns: { F: "FWT", PHI: "PHWT", Fobs: "FP", SigFobs: "SIGFP", FreeR: "FREE" } },
            { name: "fofc", columns: { F: "DELFWT", PHI: "PHDELWT" }, isDifference: true },
        ],
        "cloud"
    );
    await flush(100);
    const [withData, without] = cloud.instance.getMapList() as MoorhenMap[];
    const [record] = cloud.instance.reflections.list();
    expect(withData.reflectionDataUid).toBe(record.uniqueId);
    expect(without.reflectionDataUid).toBeNull();
    expect(cloud.instance.reflections.mapsOf(record.uniqueId)).toEqual([withData.uniqueId]);

    // Map coefficients alone: no map holds the file, which is not kept
    await withData.delete();
    cloud.store.dispatch(removeMap(withData));
    await cloud.instance.files.loadMtz(jobUrl("5a3h_sigmaa.mtz"), [{ name: "again", columns: { F: "FWT", PHI: "PHWT" } }], "cloud");
    expect(cloud.instance.reflections.list()).toEqual([]);
});

test("the unique ID and name given for an MTZ are its reflection data's, and an ID in use is refused", async () => {
    cloud = await createCloudInstance();
    const source = { url: jobUrl("5a3h_fobs.mtz"), filename: "5a3h_fobs.mtz", uniqueId: "native-data", name: "native" };
    const result = await cloud.instance.files.loadFiles(source, "cloud");
    expect(result).toEqual([{ type: "reflections", uniqueID: "native-data", molNo: -1, fileName: "5a3h_fobs.mtz" }]);
    expect(cloud.instance.reflections.get("native-data")).toMatchObject({ name: "native", fileName: "5a3h_fobs.mtz" });
    expect(await cloud.instance.files.save("native-data")).toEqual(bytesOf("5a3h_fobs.mtz"));

    // Taken by reflection data: the file is not loaded, as for a molecule or map
    expect(await cloud.instance.files.loadFiles({ ...source, name: "again" }, "cloud")).toEqual([]);
    expect(cloud.instance.reflections.list().map(record => record.name)).toEqual(["native"]);
    const molecule = await cloud.instance.files.loadFiles(
        { url: jobUrl("5a3h.pdb"), filename: "5a3h.pdb", uniqueId: "native-data" },
        "cloud"
    );
    expect(molecule).toEqual([]);
});

test("an MTZ with maps: the unique ID given is the reflection data its maps share, and the maps have their own", async () => {
    cloud = await createCloudInstance();
    const result = await cloud.instance.files.loadFiles(
        { url: jobUrl("5a3h_sigmaa.mtz"), filename: "5a3h_sigmaa.mtz", uniqueId: "sigmaa-data" },
        "cloud"
    );
    await flush(100);
    expect(result.every(entry => entry.type === "map" && entry.uniqueID !== "sigmaa-data")).toBe(true);
    const maps = cloud.instance.getMapList() as MoorhenMap[];
    expect(maps.map(map => map.reflectionDataUid)).toEqual(maps.map(() => "sigmaa-data"));
    expect(cloud.instance.reflections.list().map(record => record.uniqueId)).toEqual(["sigmaa-data"]);
});
