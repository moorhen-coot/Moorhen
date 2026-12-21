/**
 * instance.files.save(uniqueID): a loaded molecule or map as a file, for a host to store. A molecule is the mmCIF
 * file the one writer gives (molecule.writeStructure(), .roadmaps/structure-record.md), with the dictionaries of
 * its ligands, or a PDB file of the atoms when asked for; a map is a CCP4 map file.
 *
 * And instance.files.replace(uniqueID, data) before it: the file is exchanged whole, so what is saved is the new
 * file, not the new atoms in the old one.
 */
import { version } from "@/version";
import { CootCommandError } from "@/InstanceManager/CommandCentre/CootCommandError";
import { readDictionary } from "@/utils/dictionaries";
import { blocks, categoriesOf, moorhenRows, normalised } from "./cifText";
import { createCloudInstance, flush, jobUrl, loadCootModules, readTestData, type CloudInstance } from "./cloudHost/cloudHostHarness";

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

const load = async (fileName: string) => {
    const [entry] = await cloud.instance.files.loadFiles({ url: jobUrl(fileName), filename: fileName }, "cloud");
    await flush(50);
    return entry.uniqueID;
};

/** A molecule as mmCIF text: the format is named, so the text is what TypeScript expects back */
const saved = (uniqueID: string) => cloud.instance.files.save(uniqueID, { format: "mmcif" });

test("a molecule nothing changed is saved as the file it was read from", async () => {
    const uniqueID = await load("5a3h.mmcif");
    expect(normalised(await saved(uniqueID))).toBe(normalised(readTestData("5a3h.mmcif") as string));
});

test("the dictionaries of its ligands follow the structure", async () => {
    const uniqueID = await load("5a3h.mmcif");
    for (const name of ["BGC.cif", "G2F.cif"]) await readDictionary(cloud.instance, readTestData(name) as string, null, name);
    expect(blocks(await saved(uniqueID)).map(([name]) => name)).toEqual(["5A3H", "comp_list", "comp_BGC", "comp_G2F"]);
    // The format need not be named: a molecule is mmCIF
    expect(await cloud.instance.files.save(uniqueID)).toBe(await saved(uniqueID));
});

test("an edited molecule is saved with the edit, and named as edited by Moorhen", async () => {
    const uniqueID = await load("5a3h.mmcif");
    const molecule = cloud.instance.getMolecule(uniqueID);
    await cloud.instance.workerCommand.delete_using_cid(molecule.molNo, "//A/10", "LITERAL");
    const categories = categoriesOf(await saved(uniqueID));
    expect(categories.get("atom_site")).not.toMatch(/ A 1 10 /);
    expect(moorhenRows(categories)).toEqual([`Moorhen 'model building' ${version} ? 6`]);
    expect(categories.get("struct")).toContain("ENDOGLUCANASE");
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
    const categories = categoriesOf(await saved(uniqueID));
    expect(categories.has("atom_site")).toBe(true);
    expect(categories.has("database_PDB_remark")).toBe(true);
    expect(await cloud.instance.files.save(uniqueID, { format: "pdb" })).toMatch(/^ATOM  /m);
});

test("a map is saved as a CCP4 map file, which is read back as the same map", async () => {
    const [loaded] = await cloud.instance.files.loadMtz(jobUrl("5a3h_sigmaa.mtz"), [{ name: "map", columns: { F: "FWT", PHI: "PHWT" } }]);
    const bytes = await cloud.instance.files.save(loaded.uniqueID, { format: "map" });
    expect(bytes).toBeInstanceOf(Uint8Array);
    expect(bytes.length).toBeGreaterThan(100_000);
    // The header of a CCP4/MRC file: "MAP " at byte 208
    expect(String.fromCharCode(...bytes.slice(208, 212))).toBe("MAP ");
    // The format need not be named: a map is a map file
    expect(await cloud.instance.files.save(loaded.uniqueID)).toEqual(bytes);

    const [reread] = await cloud.instance.files.loadFiles({ data: bytes, filename: "saved.map" }, "cloud");
    expect(reread.type).toBe("map");
    const [before, after] = [loaded, reread].map(entry => cloud.instance.getMap(entry.uniqueID));
    expect(await after.fetchMapRmsd()).toBeCloseTo(await before.fetchMapRmsd(), 4);
});

test("what cannot be saved is refused by name", async () => {
    const uniqueID = await load("5a3h.mmcif");
    await expect(cloud.instance.files.save("no-such-id")).rejects.toThrow(/No molecule, map or reflection data with uniqueID no-such-id/);
    await expect(cloud.instance.files.save(uniqueID, { format: "map" })).rejects.toThrow(/saved as "mmcif" or "pdb", not as "map"/);
    const [map] = await cloud.instance.files.loadMtz(jobUrl("5a3h_sigmaa.mtz"), [{ name: "map", columns: { F: "FWT", PHI: "PHWT" } }]);
    await expect(cloud.instance.files.save(map.uniqueID, { format: "pdb" })).rejects.toThrow(/saved as "map", not as "pdb"/);
});

describe("after files.replace", () => {
    test("the file saved is the new one: its cell, its title, its tables, and no word of an edit", async () => {
        const uniqueID = await load("5a3h.mmcif");
        const molecule = cloud.instance.getMolecule(uniqueID);
        const cell = molecule.getUnitCellParams();
        const replacement = readTestData("7avk.cif") as string;
        await cloud.instance.files.replace(uniqueID, replacement);

        expect(cloud.instance.getMolecule(uniqueID)).toBe(molecule);
        expect(molecule.getUnitCellParams()).not.toEqual(cell);
        const text = await saved(uniqueID);
        expect(normalised(text)).toBe(normalised(replacement));
        expect(text).not.toContain("Moorhen");
        // Edited after that: the new file's metadata, and Moorhen named
        await cloud.instance.workerCommand.delete_using_cid(molecule.molNo, "//A/1274", "LITERAL");
        const edited = categoriesOf(await saved(uniqueID));
        expect(edited.get("entry")).toContain("7AVK");
        expect(moorhenRows(edited)).toHaveLength(1);
    });

    test("a PDB file in place of an mmCIF one: the molecule is a PDB molecule, saved with the remarks of that file", async () => {
        const uniqueID = await load("5a3h.mmcif");
        const molecule = cloud.instance.getMolecule(uniqueID);
        expect(molecule.coordsFormat).toBe("mmcif");
        await cloud.instance.files.replace(uniqueID, readTestData("5a3h_no_ligand.pdb") as string);
        expect(molecule.coordsFormat).toBe("pdb");
        const categories = categoriesOf(await saved(uniqueID));
        // What gemmi writes of a PDB file, not the 75 categories of the mmCIF that was there
        expect(categories.has("pdbx_poly_seq_scheme")).toBe(false);
        expect(categories.has("citation")).toBe(false);
        expect(moorhenRows(categories)).toEqual([]);
        expect(categories.get("atom_site")).not.toMatch(/\bBGC\b/);
    });

    test("with a command that changes the old atoms still on its way: the file saved is the new one, not an edited one", async () => {
        const uniqueID = await load("5a3h.mmcif");
        const molecule = cloud.instance.getMolecule(uniqueID);
        const replacement = readTestData("7avk.cif") as string;
        // A command the worker takes its time over: not answered when the file is exchanged
        const cootCommand = cloud.commandCentre.cootCommand.bind(cloud.commandCentre);
        let answer: () => void;
        const held = new Promise<void>(resolve => (answer = resolve));
        jest.spyOn(cloud.commandCentre, "cootCommand").mockImplementationOnce(async (...args: Parameters<typeof cootCommand>) => {
            await held;
            return cootCommand(...args);
        });
        const pending = cloud.instance.workerCommand.delete_using_cid(molecule.molNo, "//A/10", "LITERAL");
        const replacing = cloud.instance.files.replace(uniqueID, replacement);
        await flush(20);
        answer();
        await Promise.all([pending, replacing]);
        const text = await saved(uniqueID);
        expect(text).not.toContain("Moorhen");
        expect(normalised(text)).toBe(normalised(replacement));
    });

    test("when the worker refuses the data, the molecule and its file are as they were", async () => {
        const uniqueID = await load("5a3h.mmcif");
        const molecule = cloud.instance.getMolecule(uniqueID);
        const document = molecule.gemmiDocument;
        jest.spyOn(cloud.instance.workerCommand, "replace_molecule_by_model_from_string").mockRejectedValueOnce(new CootCommandError("replace_molecule_by_model_from_string", "refused"));
        await expect(cloud.instance.files.replace(uniqueID, readTestData("7avk.cif") as string)).rejects.toThrow(/refused/);

        expect(molecule.gemmiDocument).toBe(document);
        expect(molecule.coordsFormat).toBe("mmcif");
        expect(molecule.sequences.length).toBeGreaterThan(0);
        const text = await saved(uniqueID);
        expect(normalised(text)).toBe(normalised(readTestData("5a3h.mmcif") as string));
    });
});
