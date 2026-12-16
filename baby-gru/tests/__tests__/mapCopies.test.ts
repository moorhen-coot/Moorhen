/**
 * A map made from another (a copy, sharpened or blurred, flipped, de-dusted, masked: copyMapParametersTo) has no
 * reflection data. The original's is a file in the worker that the original deletes along with itself, and Coot
 * knows it for the original only: a copy naming it lost it when either map was deleted, and the session then
 * failed to save.
 */
import { addMap, removeMap } from "@/store/mapsSlice";
import type { MoorhenMap } from "@/utils/MoorhenMap";
import { type CloudInstance, createCloudInstance, flush, jobUrl, loadCootModules } from "./cloudHost/cloudHostHarness";

jest.setTimeout(300_000);

let cloud: CloudInstance;

beforeAll(loadCootModules);
afterEach(async () => {
    await cloud?.cleanup();
    cloud = undefined;
});

/** The 2Fo-Fc map of 5a3h's MTZ, with its reflection data */
const loadMapWithReflectionData = async () => {
    await cloud.instance.files.loadMtz(
        jobUrl("5a3h_sigmaa.mtz"),
        [{ name: "map", columns: { F: "FWT", PHI: "PHWT", Fobs: "FP", SigFobs: "SIGFP", FreeR: "FREE" }, calcStructFact: true }],
        "cloud"
    );
    await flush(100);
    return cloud.store.getState().maps[0] as MoorhenMap;
};

const copyOf = async (map: MoorhenMap) => {
    const copy = (await map.copyMap()) as MoorhenMap;
    cloud.store.dispatch(addMap(copy));
    return copy;
};

const deleteMap = async (map: MoorhenMap) => {
    await map.delete();
    cloud.store.dispatch(removeMap(map));
};

test("a copy of a map with reflection data has none", async () => {
    cloud = await createCloudInstance();
    const map = await loadMapWithReflectionData();
    const copy = await copyOf(map);

    expect(map.hasReflectionData).toBe(true);
    expect(copy).toMatchObject({ hasReflectionData: false, associatedReflectionFileName: null });
    // Still a map of the same kind, read from the same file
    expect(copy).toMatchObject({ isDifference: map.isDifference, dataOrigin: map.dataOrigin, selectedColumns: map.selectedColumns });
});

test.each(["original", "copy"])("deleting the %s leaves the other map saved whole", async deleted => {
    cloud = await createCloudInstance();
    const map = await loadMapWithReflectionData();
    const copy = await copyOf(map);
    await deleteMap(deleted === "original" ? map : copy);

    const session = await cloud.instance.getTimeCapsuleRef().current.fetchSession(true);

    expect(cloud.store.getState().globalUI.errorReports).toEqual([]);
    expect(
        session.mapData.map(item => [item.name, item.mapData.length > 0, item.hasReflectionData, item.reflectionData?.length > 0])
    ).toEqual(deleted === "original" ? [["Copy of map", true, false, false]] : [["map", true, true, true]]);
});
