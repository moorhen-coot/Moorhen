/**
 * instance.files.save(uniqueID): a loaded molecule as a file, for a host to store. The mmCIF file the one writer
 * gives (molecule.writeStructure(), .roadmaps/structure-record.md), with the dictionaries of its ligands; or a PDB
 * file of the atoms when asked for.
 */
import { version } from "@/version";
import { readDictionary } from "@/utils/dictionaries";
import { blocks, categoriesOf, moorhenRows, normalised } from "./cifText";
import { createCloudInstance, flush, jobUrl, loadCootModules, readTestData, type CloudInstance } from "./cloudHost/cloudHostHarness";

jest.setTimeout(180_000);

let cloud: CloudInstance;

beforeAll(loadCootModules);
beforeEach(async () => {
    cloud = await createCloudInstance();
});
afterEach(() => cloud.cleanup());

const load = async (fileName: string) => {
    const [entry] = await cloud.instance.files.loadFiles({ url: jobUrl(fileName), filename: fileName }, "cloud");
    await flush(50);
    return entry.uniqueID;
};

test("a molecule nothing changed is saved as the file it was read from", async () => {
    const uniqueID = await load("5a3h.mmcif");
    expect(normalised(await cloud.instance.files.save(uniqueID))).toBe(normalised(readTestData("5a3h.mmcif") as string));
});

test("the dictionaries of its ligands follow the structure", async () => {
    const uniqueID = await load("5a3h.mmcif");
    for (const name of ["BGC.cif", "G2F.cif"]) await readDictionary(cloud.instance, readTestData(name) as string, null, name);
    expect(blocks(await cloud.instance.files.save(uniqueID)).map(([name]) => name)).toEqual(["5A3H", "comp_list", "comp_BGC", "comp_G2F"]);
    expect(blocks(await cloud.instance.files.save(uniqueID, { format: "mmcif" })).map(([name]) => name)).toHaveLength(4);
});

test("an edited molecule is saved with the edit, and named as edited by Moorhen", async () => {
    const uniqueID = await load("5a3h.mmcif");
    const molecule = cloud.instance.getMolecule(uniqueID);
    await cloud.instance.workerCommand.delete_using_cid(molecule.molNo, "//A/10", "LITERAL");
    const saved = categoriesOf(await cloud.instance.files.save(uniqueID));
    expect(saved.get("atom_site")).not.toMatch(/ A 1 10 /);
    expect(moorhenRows(saved)).toEqual([`Moorhen 'model building' ${version} ? 6`]);
    expect(saved.get("struct")).toContain("ENDOGLUCANASE");
});

test("as PDB when asked for: the atoms, as the worker writes them", async () => {
    const uniqueID = await load("5a3h.mmcif");
    const molecule = cloud.instance.getMolecule(uniqueID);
    await cloud.instance.workerCommand.delete_using_cid(molecule.molNo, "//A/10", "LITERAL");
    const pdb = await cloud.instance.files.save(uniqueID, { format: "pdb" });
    expect(pdb).toBe(await molecule.getAtoms("pdb"));
    const atoms = pdb.split("\n").filter(line => /^(ATOM  |HETATM)/.test(line));
    expect(atoms.length).toBeGreaterThan(2000);
    expect(atoms.some(line => line.slice(21, 26) === "A  10")).toBe(false);
    expect(pdb).not.toContain("_atom_site.");
});

test("a molecule read from a PDB file is saved as mmCIF unless PDB is asked for", async () => {
    const uniqueID = await load("5a3h.pdb");
    const saved = categoriesOf(await cloud.instance.files.save(uniqueID));
    expect(saved.has("atom_site")).toBe(true);
    expect(saved.has("database_PDB_remark")).toBe(true);
    expect(await cloud.instance.files.save(uniqueID, { format: "pdb" })).toMatch(/^ATOM  /m);
});

test("what cannot be saved is refused by name", async () => {
    const uniqueID = await load("5a3h.mmcif");
    await expect(cloud.instance.files.save("no-such-id")).rejects.toThrow(/No molecule with uniqueID no-such-id/);
    await expect(cloud.instance.files.save(uniqueID, { format: "mol2" as "pdb" })).rejects.toThrow(/"mmcif" or "pdb"/);
    const [map] = await cloud.instance.files.loadMtz(jobUrl("5a3h_sigmaa.mtz"), [{ name: "map", columns: { F: "FWT", PHI: "PHWT" } }]);
    await expect(cloud.instance.files.save(map.uniqueID)).rejects.toThrow(/maps cannot be saved yet/);
});
