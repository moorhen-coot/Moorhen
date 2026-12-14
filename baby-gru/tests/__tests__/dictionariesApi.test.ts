/**
 * instance.dictionaries: add a ligand dictionary for every molecule (old and new) or for one, without making a
 * molecule of it, and list what is loaded (.roadmaps/ligand-dictionaries.md, phase 2; ccp4cloud-host.md, phase 1).
 */
import { blocks } from "./cifText";
import { type CloudInstance, createCloudInstance, flush, jobUrl, loadCootModules, readTestData } from "./cloudHost/cloudHostHarness";

jest.setTimeout(180_000);

let cloud: CloudInstance;

beforeAll(loadCootModules);
beforeEach(async () => {
    cloud = await createCloudInstance();
});
afterEach(() => {
    jest.restoreAllMocks();
    return cloud.cleanup();
});

const load = async (fileName = "5a3h.mmcif") => {
    const [entry] = await cloud.instance.files.loadFiles({ url: jobUrl(fileName), filename: fileName }, "cloud");
    await flush(50);
    return entry.uniqueID;
};
const savedBlocks = async (uniqueID: string) =>
    blocks(await cloud.instance.files.save(uniqueID, { format: "mmcif" })).map(([name]) => name);

test("a dictionary is registered for every molecule, and makes no molecule", async () => {
    expect(await cloud.instance.dictionaries.add(jobUrl("BGC.cif"))).toEqual(["BGC"]);
    expect(cloud.instance.getMoleculeList()).toHaveLength(0);
    const [dictionary] = cloud.instance.dictionaries.list();
    expect(dictionary).toMatchObject({ compId: "BGC", moleculeUid: null, source: "BGC.cif" });
    expect(dictionary.content).toMatch(/^data_comp_BGC/m);
});

test("a molecule loaded later is saved with it", async () => {
    await cloud.instance.dictionaries.add(jobUrl("BGC.cif"));
    await cloud.instance.dictionaries.add({ data: readTestData("G2F.cif") as string, filename: "G2F.cif" });
    const uniqueID = await load();
    expect(await savedBlocks(uniqueID)).toEqual(["5A3H", "comp_list", "comp_BGC", "comp_G2F"]);
});

test("a molecule loaded before that has the residue type keeps it, and is saved with it", async () => {
    const uniqueID = await load();
    await cloud.instance.dictionaries.add(jobUrl("BGC.cif"));
    expect(cloud.instance.getMolecule(uniqueID).ligandDicts.BGC).toMatch(/^data_comp_BGC/m);
    expect(await savedBlocks(uniqueID)).toContain("comp_BGC");
});

test("for one molecule only", async () => {
    const first = await load();
    const second = await load();
    await cloud.instance.dictionaries.add(jobUrl("BGC.cif"), { molecule: first });
    expect(cloud.instance.dictionaries.list()).toEqual([expect.objectContaining({ compId: "BGC", moleculeUid: first })]);
    expect(await savedBlocks(first)).toContain("comp_BGC");
    expect(await savedBlocks(second)).not.toContain("comp_BGC");
});

test("the list is a copy", async () => {
    await cloud.instance.dictionaries.add(jobUrl("BGC.cif"));
    cloud.instance.dictionaries.list()[0].compId = "XXX";
    expect(cloud.instance.dictionaries.list()[0].compId).toBe("BGC");
});

test("what is not a dictionary, and an unknown molecule, are refused", async () => {
    await expect(cloud.instance.dictionaries.add({ data: "not a dictionary", filename: "x.cif" })).rejects.toThrow(
        "holds no ligand dictionary"
    );
    await expect(cloud.instance.dictionaries.add(jobUrl("BGC.cif"), { molecule: "no-such-molecule" })).rejects.toThrow(
        "No molecule with uniqueID no-such-molecule"
    );
    expect(cloud.instance.dictionaries.list()).toEqual([]);
});
