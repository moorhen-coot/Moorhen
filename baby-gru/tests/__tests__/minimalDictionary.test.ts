/*
 * A minimal dictionary: a compound's atoms and bonds, with none of the angles (nor torsions, planes,
 * chiral centres) a refinement holds it with. What Moorhen derives from a small-molecule CIF or a
 * SMILES string is one. It is enough to draw the ligand, and the ligand list warns that it is not
 * enough to refine it (LigandListCard), from the `minimal` flag of its record in the list of loaded
 * dictionaries. The dictionaries Moorhen makes also say so themselves, for other programs:
 * `_chem_comp.desc_level` M.
 *
 * In tests/test_data: nitrobenzene.cif and benzene.cif are bonds only (made from SMILES; nitrobenzene.cif
 * from before they were labelled, so still "." for a full description);
 * full-nitrobenzene.cif (the same compound, LIG), BGC.cif and MOI.restraints.cif are full.
 */
import { isMinimalDictionary, readDictionary, splitDictionary } from "@/utils/dictionaries";
import { type CloudInstance, createCloudInstance, flush, loadCootModules, readTestData } from "./cloudHost/cloudHostHarness";

jest.setTimeout(120_000);

let cloud: CloudInstance;

beforeAll(loadCootModules);
beforeEach(async () => {
    cloud = await createCloudInstance();
});
afterEach(() => cloud.cleanup());

/** The compounds of a dictionary text that are minimal descriptions: [comp_id, minimal] */
const minimalCompounds = (text: string) => splitDictionary(text).map(([compId, content]) => [compId, isMinimalDictionary(content)]);

/** The description level each compound is listed with: [comp_id, level], "." for a full description, "M" for a minimal one */
const descriptionLevels = (text: string) =>
    text
        .split("\n")
        .filter(line => /\bnon-polymer\b/.test(line))
        .map(line => line.trim().split(/\s+/))
        .map(fields => [fields[0], fields[fields.length - 1]]);

const record = (compId: string) =>
    Object.values(cloud.store.getState().dictionaries.loaded).find(dictionary => dictionary.compId === compId);

test("a dictionary with bonds and no angles is minimal; one with angles is not", () => {
    expect(minimalCompounds(readTestData("nitrobenzene.cif") as string)).toEqual([["LIG", true]]);
    expect(minimalCompounds(readTestData("benzene.cif") as string)).toEqual([["LIG", true]]);
    expect(minimalCompounds(readTestData("full-nitrobenzene.cif") as string)).toEqual([["LIG", false]]);
    expect(minimalCompounds(readTestData("BGC.cif") as string)).toEqual([["BGC", false]]);
    // A Grade2 dictionary: one compound, though a tag of it has "data_" in its name
    expect(minimalCompounds(readTestData("MOI.restraints.cif") as string)).toEqual([["MOI", false]]);
});

test("a compound of one or two atoms has no angle to give, and is not minimal", () => {
    const atoms = (compId: string, names: string[]) =>
        [
            `data_comp_${compId}`,
            "loop_",
            "_chem_comp_atom.comp_id",
            "_chem_comp_atom.atom_id",
            "_chem_comp_atom.type_symbol",
            ...names.map(name => `${compId} ${name} ${name.replace(/\d/g, "")}`),
            "",
        ].join("\n");
    const bond = (compId: string) =>
        ["loop_", "_chem_comp_bond.comp_id", "_chem_comp_bond.atom_id_1", "_chem_comp_bond.atom_id_2", `${compId} O1 O2`, ""].join("\n");
    expect(isMinimalDictionary(atoms("ZN", ["ZN"]))).toBe(false);
    expect(isMinimalDictionary(atoms("OXY", ["O1", "O2"]) + bond("OXY"))).toBe(false);
    // Three atoms and no angle: minimal, with or without a table of bonds (a PDB chemical component file has no target values either)
    expect(isMinimalDictionary(atoms("O3", ["O1", "O2", "O3"]) + bond("O3"))).toBe(true);
    expect(isMinimalDictionary(atoms("O3", ["O1", "O2", "O3"]))).toBe(true);
    // One atom given as tag and value pairs, not as a table
    expect(isMinimalDictionary("data_comp_NA\n_chem_comp_atom.comp_id NA\n_chem_comp_atom.atom_id NA\n")).toBe(false);
});

test("the dictionaries of a small-molecule CIF are minimal, each compound, and say so", async () => {
    const text = readTestData("cod_1505182_caffeine_cocrystal.cif") as string;
    const converted = await cloud.instance.workerCommand.SmallMoleculeCifToMMCif(text);
    const dictionary = converted.second;
    // The second compound's block does not have the list of compounds (the first one's keeps it)
    expect(minimalCompounds(dictionary)).toEqual([
        ["1505182A", true],
        ["1505182B", true],
    ]);
    expect(descriptionLevels(dictionary)).toEqual([
        ["1505182A", "M"],
        ["1505182B", "M"],
    ]);
});

test("the dictionary made from a SMILES string is minimal, and says so", async () => {
    const dictionary = await cloud.instance.workerCommand.get_pdb_from_smiles("c1ccccc1", "LIG", 10, 100);
    expect(minimalCompounds(dictionary)).toEqual([["LIG", true]]);
    expect(descriptionLevels(dictionary)).toEqual([["LIG", "M"]]);
});

test("a dictionary is recorded as minimal when it is read, whatever read it", async () => {
    const text = readTestData("cod_1505182_caffeine_cocrystal.cif") as string;
    await cloud.instance.files.loadFiles(new File([text], "cod_1505182.cif"));
    await flush();
    expect(record("1505182A").minimal).toBe(true);
    expect(record("1505182B").minimal).toBe(true);

    await readDictionary(cloud.instance, readTestData("BGC.cif") as string);
    await flush();
    expect(record("BGC")).toBeDefined();
    expect(record("BGC").minimal).toBeUndefined();
});

test("a full dictionary read for the same compound replaces the minimal one, and the warning goes", async () => {
    await readDictionary(cloud.instance, readTestData("nitrobenzene.cif") as string);
    await flush();
    expect(record("LIG").minimal).toBe(true);
    await readDictionary(cloud.instance, readTestData("full-nitrobenzene.cif") as string);
    await flush();
    expect(record("LIG").minimal).toBeUndefined();
});
