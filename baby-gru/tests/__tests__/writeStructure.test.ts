/**
 * The one writer of structure files, molecule.writeStructure() (.roadmaps/structure-record.md, phase 2).
 *
 * The file is written from the gemmi structure and the document the molecule was read from: a molecule nothing
 * changed is written as it was read; one whose atoms changed has the categories that follow from the atoms brought
 * up to date, keeps the categories known to stay true whatever the atoms and no other, and says Moorhen changed
 * it (_software); a PDB file is written by gemmi with its remarks. The dictionaries of its residue types follow, from the instance's list.
 */
import { version } from "@/version";
import { readDictionary } from "@/utils/dictionaries";
import { MoorhenMolecule } from "@/utils/MoorhenMolecule";
import { blocks, categoriesOf, keptOnceEdited, LEFT_OUT_ONCE_EDITED, moorhenRows, normalised } from "./cifText";
import { createCloudInstance, flush, jobUrl, loadCootModules, readTestData, type CloudInstance } from "./cloudHost/cloudHostHarness";

jest.setTimeout(180_000);

let cloud: CloudInstance;

beforeAll(loadCootModules);
beforeEach(async () => {
    cloud = await createCloudInstance();
});
afterEach(() => cloud.cleanup());

const loadModel = async (fileName: string) => {
    const [entry] = await cloud.instance.files.loadFiles({ url: jobUrl(fileName), filename: fileName }, "cloud");
    const molecule = cloud.instance.getMolecule(entry.uniqueID);
    if (molecule.gemmiStructureStale) await molecule.updateAtoms();
    await flush(50);
    return molecule;
};

describe("a deposited mmCIF (5a3h)", () => {
    test("a molecule nothing changed is written as it was read", async () => {
        const molecule = await loadModel("5a3h.mmcif");
        const file = readTestData("5a3h.mmcif") as string;
        expect(molecule.revision).toBe(0);
        const written = await molecule.writeStructure();
        expect(normalised(written)).toBe(normalised(file));
        expect(categoriesOf(written).size).toBe(75);
    });

    test("values are in columns, as in a deposited file, which gemmi and mmdb both read", async () => {
        const molecule = await loadModel("5a3h.mmcif");
        for (const name of ["BGC.cif", "G2F.cif"]) await readDictionary(cloud.instance, readTestData(name) as string, null, name);
        const written = await molecule.writeStructure();
        const lines = written.split("\n");
        expect(written).not.toContain("\t");
        // Single items: the values at the 35th column
        expect(lines).toContain(`${"_cell.length_a".padEnd(34)}54.710`);
        expect(lines).toContain(`${"_cell.entry_id".padEnd(34)}5A3H`);
        // A loop: each value starts where the one above it does
        const starts = (line: string) => [...line.matchAll(/\S+/g)].map(match => match.index);
        const atomLines = lines.filter(line => /^(ATOM|HETATM) /.test(line));
        expect(atomLines.length).toBeGreaterThan(2000);
        expect(new Set(atomLines.map(line => starts(line).join(","))).size).toBe(1);
        // Which is how the file it was read from is laid out
        const fileAtomLines = (readTestData("5a3h.mmcif") as string).split("\n").filter(line => /^(ATOM|HETATM) /.test(line));
        expect(atomLines).toEqual(fileAtomLines.map(line => line.trimEnd()));

        const atoms = await cloud.instance.workerCommand.get_number_of_atoms(molecule.molNo);
        const { workerCommand } = cloud.instance;
        for (const useGemmi of [true, false]) {
            await workerCommand.set_use_gemmi(useGemmi);
            const read = await workerCommand.read_coords_string(written, `tabbed-${useGemmi}`);
            expect([useGemmi, await workerCommand.get_number_of_atoms(read.first)]).toEqual([useGemmi, atoms]);
            await workerCommand.close_molecule(read.first);
        }
        await workerCommand.set_use_gemmi(true);
    });

    test("after an edit: the atoms are the new ones, what described the old ones is gone, the rest is as it was, and Moorhen is named", async () => {
        const molecule = await loadModel("5a3h.mmcif");
        const before = categoriesOf(readTestData("5a3h.mmcif") as string);
        await cloud.instance.workerCommand.delete_using_cid(molecule.molNo, "//A/10", "LITERAL");
        // Not read back from the worker yet: the writer does it
        expect(molecule.gemmiStructureStale).toBe(true);
        const written = await molecule.writeStructure();
        const after = categoriesOf(written);

        // Gone: which residues were seen, the geometry and the refinement of the model as it was, the sites of
        // its ligands, which subchain is which known molecule. They are in the file, and are not among what
        // the writer knows to stay true of other atoms
        expect(LEFT_OUT_ONCE_EDITED["5a3h"].filter(category => !before.has(category))).toEqual([]);
        expect([...after.keys()].sort()).toEqual(keptOnceEdited(before, "5a3h"));
        expect(after.size).toBe(75 - 12);
        const changed = [...after.keys()].filter(category => after.get(category) !== before.get(category));
        // What a deleted residue changes beside: its atoms, who edited the file, and what the file says of the
        // refinement. Entities, subchains, residue types, links, sequences, the statistics of the data,
        // citations... are as the file had them
        expect(changed.sort()).toEqual(["atom_site", "refine", "software"]);
        expect(after.has("reflns")).toBe(true);
        // Of the refinement: the data it used, the resolution first; not what it gave
        expect(before.get("refine")).toMatch(/^_refine\.ls_R_factor_R_work\s/m);
        const refineItems = after.get("refine").split("\n").map(line => line.split(/\s+/)[0]);
        expect(refineItems).toContain("_refine.ls_d_res_high");
        expect(refineItems.filter(item => /R_factor|B_iso|aniso_B|correlation|SU_|ESU|solvent/.test(item))).toEqual([]);
        expect(after.get("refine")).toContain(before.get("refine").split("\n").find(line => line.startsWith("_refine.ls_d_res_high")));
        expect(after.get("atom_site")).not.toMatch(/ A 1 10 /);
        expect(after.get("atom_site").split("\n").length).toBeLessThan(before.get("atom_site").split("\n").length);
        expect(moorhenRows(after)).toEqual([`Moorhen 'model building' ${version} ? 6`]);
        // The rows the file had are still there
        before.get("software").split("\n").forEach(line => expect(after.get("software")).toContain(line));

        // gemmi reads it as a structure, with its metadata
        const reread = window.gemmiModule.read_structure_from_string(written, "reread");
        expect(reread.get_info("_struct.title")).toContain("ENDOGLUCANASE");
        reread.delete();
    });

    test("a category the writer does not know is kept in an unchanged file, and not passed on once the atoms change", async () => {
        const text = `${readTestData("5a3h.mmcif") as string}\n_some_program.note 'of the model as it was'\n_em_3d_reconstruction.resolution 3.2\n_em_3d_fitting.method 'rigid body'\n`;
        const molecule = new MoorhenMolecule(cloud.instance);
        await molecule.loadToCootFromString(text, "with-more");
        const added = ["em_3d_fitting", "em_3d_reconstruction", "some_program"];
        const unchanged = categoriesOf(await molecule.writeStructure());
        expect(added.filter(category => unchanged.has(category))).toEqual(added);

        await cloud.instance.workerCommand.delete_using_cid(molecule.molNo, "//A/10", "LITERAL");
        const edited = categoriesOf(await molecule.writeStructure());
        // The experiment stays true; the fit of the model to the map and what nobody has looked at do not
        expect(added.filter(category => edited.has(category))).toEqual(["em_3d_reconstruction"]);
        await molecule.delete(true);
    });

    test("the operators of a symmetric assembly are kept through an edit, as they are, with the resolution", async () => {
        // As Servalcat writes an EM model refined with a point group: the copy the file has (given) and the
        // operators that make the others (generate). Its resolution is in _refine and nowhere else
        const operators = [
            "loop_",
            "_struct_ncs_oper.id",
            "_struct_ncs_oper.code",
            ...["matrix[1][1]", "matrix[1][2]", "matrix[1][3]", "vector[1]", "matrix[2][1]", "matrix[2][2]", "matrix[2][3]", "vector[2]", "matrix[3][1]", "matrix[3][2]", "matrix[3][3]", "vector[3]"].map(item => `_struct_ncs_oper.${item}`),
            "1 given    1  0  0 0         0  1  0 0         0 0 1  0",
            "2 generate 0  -1 0 324.44742 1  0  0 0         0 0 1  0",
            "3 generate -1 0  0 324.44742 0  -1 0 324.44742 0 0 1  0",
            "4 generate 0  1  0 0         -1 0  0 324.44742 0 0 1  0",
        ].join("\n");
        const file = (readTestData("5a3h.mmcif") as string)
            .split("\n")
            .filter(line => !/^_reflns\.d_resolution_high\s/.test(line))
            .join("\n");
        const molecule = new MoorhenMolecule(cloud.instance);
        await molecule.loadToCootFromString(`${file}\n${operators}\n`, "symmetric");
        const before = categoriesOf(await molecule.writeStructure());
        expect(before.get("struct_ncs_oper").split("\n").filter(line => /^\d /.test(line))).toHaveLength(4);

        await cloud.instance.workerCommand.delete_using_cid(molecule.molNo, "//A/10", "LITERAL");
        const written = await molecule.writeStructure();
        const after = categoriesOf(written);
        expect(after.get("struct_ncs_oper")).toBe(before.get("struct_ncs_oper"));
        expect(moorhenRows(after)).toHaveLength(1);

        // Read again: the same operators, the ones to apply still to apply, and the resolution
        const reread = window.gemmiModule.read_structure_from_string(written, "reread");
        try {
            expect(reread.resolution).toBeCloseTo(molecule.gemmiStructure.resolution, 3);
            expect(reread.resolution).toBeGreaterThan(0);
            // gemmi does not count the identity
            const ncs = reread.ncs;
            expect(ncs.size()).toBe(3);
            expect([0, 1, 2].map(n => ncs.get(n).given)).toEqual([false, false, false]);
            ncs.delete();
        } finally {
            reread.delete();
        }
        await molecule.delete(true);
    });

    test("written twice, or saved and edited again by the same Moorhen: named once", async () => {
        const molecule = await loadModel("5a3h.mmcif");
        await cloud.instance.workerCommand.delete_using_cid(molecule.molNo, "//A/10", "LITERAL");
        const first = await molecule.writeStructure();
        expect(await molecule.writeStructure()).toBe(first);

        // The saved file, read as a new molecule: as it was saved while nothing changes, and after another edit
        // still one row for this Moorhen
        const saved = new MoorhenMolecule(cloud.instance);
        await saved.loadToCootFromString(first, "saved");
        expect(normalised(await saved.writeStructure())).toBe(normalised(first));
        await cloud.instance.workerCommand.delete_using_cid(saved.molNo, "//A/11", "LITERAL");
        const second = categoriesOf(await saved.writeStructure());
        expect(moorhenRows(second)).toHaveLength(1);
        expect(second.get("atom_site")).not.toMatch(/ A 1 1[01] /);
        await saved.delete(true);
    });

    test("a new ligand: a row for its entity and subchain, the others untouched", async () => {
        const molecule = await loadModel("5a3h.mmcif");
        const before = categoriesOf(readTestData("5a3h.mmcif") as string);
        const fragment = await molecule.copyFragmentUsingCid("//B/1", false);
        await molecule.mergeMolecules([fragment], true);
        await fragment.delete();
        const after = categoriesOf(await molecule.writeStructure({ dictionaries: false }));

        const added = (category: string) => after.get(category).split("\n").filter(line => !before.get(category).split("\n").includes(line));
        const removed = (category: string) => before.get(category).split("\n").filter(line => !after.get(category).split("\n").includes(line));
        expect(removed("entity")).toEqual([]);
        expect(added("entity")).toHaveLength(1);
        // Its type from gemmi, what gemmi does not know as unknown
        expect(added("entity")[0]).toMatch(/^4 non-polymer( \?)+$/);
        expect(removed("struct_asym")).toEqual([]);
        expect(added("struct_asym")).toHaveLength(1);
        // Its subchain: the chain it was put in, "x" and a number
        expect(added("struct_asym")[0]).toMatch(/^[A-Z]x1 \? \? 4 \?$/);
        expect(removed("chem_comp")).toEqual([]);
        expect(added("chem_comp")).toEqual([]);
    });

    test("a molecule emptied in the worker is still a file, with its metadata and no atoms", async () => {
        const molecule = await loadModel("5a3h.mmcif");
        const warn = jest.spyOn(console, "warn").mockImplementation(() => {});
        let written: string;
        try {
            for (const chain of molecule.getChainNames()) await cloud.instance.workerCommand.delete_using_cid(molecule.molNo, `//${chain}`, "CHAIN");
            expect(await cloud.instance.workerCommand.get_number_of_atoms(molecule.molNo)).toBe(0);
            written = await molecule.writeStructure();
        } finally {
            warn.mockRestore();
        }
        const after = categoriesOf(written);
        expect(after.get("struct")).toContain("ENDOGLUCANASE");
        expect(after.has("citation")).toBe(true);
        for (const category of ["atom_site", "struct_asym", "struct_conn", "struct_mon_prot_cis"]) expect([category, after.has(category)]).toEqual([category, false]);
    });
});

/** The rows of a loop of a normalised category text, as objects by item name */
const tableOf = (category: string | undefined): Record<string, string>[] => {
    const lines = (category ?? "").split("\n").filter(line => line !== "loop_" && line !== "");
    const tags = lines.filter(line => line.startsWith("_")).map(line => line.split(/\s/)[0].split(".")[1]);
    const rows = lines.filter(line => !line.startsWith("_")).map(line => line.match(/'[^']*'|"[^"]*"|\S+/g) ?? []);
    return rows.filter(row => row.length === tags.length).map(row => Object.fromEntries(tags.map((tag, index) => [tag, row[index]])));
};

/** An atom of _atom_site, whatever its number in the file */
const atomKey = (atom: Record<string, string>) =>
    `${atom.pdbx_PDB_model_num}/${atom.auth_asym_id}/${atom.auth_seq_id}${atom.pdbx_PDB_ins_code}/${atom.label_comp_id}/${atom.label_atom_id}/${atom.label_alt_id}`;

/** The rows of the categories, atoms apart, that match: where a residue is still named */
const naming = (categories: Map<string, string>, residue: RegExp): Record<string, string[]> => {
    const result: Record<string, string[]> = {};
    for (const [category, text] of categories) {
        if (category === "atom_site" || category === "atom_site_anisotrop") continue;
        const rows = text.split("\n").filter(line => !line.startsWith("_") && residue.test(line));
        if (rows.length) result[category] = rows;
    }
    return result;
};

// 7avk: anisotropic atoms, hydrogens, ligands in subchains of their own, sites, sheets, validation tables
describe("a deposited mmCIF with anisotropic atoms (7avk), after a residue is deleted", () => {
    const file = () => categoriesOf(readTestData("7avk.cif") as string);

    const check = (before: Map<string, string>, after: Map<string, string>, gone: string) => {
        const atomsBefore = tableOf(before.get("atom_site"));
        const atomsAfter = tableOf(after.get("atom_site"));
        const fileAtoms = new Map(atomsBefore.map(atom => [atomKey(atom), atom]));
        const keysAfter = new Set(atomsAfter.map(atomKey));
        // The atoms that went are those of the residue, all of them
        expect([...new Set(atomsBefore.filter(atom => !keysAfter.has(atomKey(atom))).map(atom => `${atom.auth_asym_id}/${atom.auth_seq_id}/${atom.label_comp_id}`))]).toEqual([gone]);
        // Every other atom is as in the file, its number apart: position, occupancy, B, charge, entity,
        // subchain, label_seq_id. The numbers as numbers: gemmi writes them as short as it can (1.00 as 1)
        const numbers = ["Cartn_x", "Cartn_y", "Cartn_z", "occupancy", "B_iso_or_equiv"];
        const comparable = (atom: Record<string, string>) =>
            Object.fromEntries(Object.entries(atom).filter(([item]) => item !== "id").map(([item, value]) => [item, numbers.includes(item) ? Number(value) : value]));
        for (const atom of atomsAfter) expect(comparable(atom)).toEqual(comparable(fileAtoms.get(atomKey(atom))));
        // In the order the file has them
        expect(atomsAfter.map(atomKey)).toEqual(atomsBefore.map(atomKey).filter(key => keysAfter.has(key)));
        // The anisotropic records: one for each atom that had one and is still there, on that atom, with the
        // file's values; none for an atom that went
        const u = (row: Record<string, string>) => ["U[1][1]", "U[2][2]", "U[3][3]", "U[1][2]", "U[1][3]", "U[2][3]"].map(item => Number(row[item])).join(" ");
        const byIdBefore = new Map(atomsBefore.map(atom => [atom.id, atom]));
        const byIdAfter = new Map(atomsAfter.map(atom => [atom.id, atom]));
        const fileU = new Map(tableOf(before.get("atom_site_anisotrop")).map(row => [atomKey(byIdBefore.get(row.id)), `${row.type_symbol} ${u(row)}`]));
        const writtenU = new Map(tableOf(after.get("atom_site_anisotrop")).map(row => [atomKey(byIdAfter.get(row.id)), `${row.type_symbol} ${u(row)}`]));
        expect(writtenU.size).toBeGreaterThan(1600);
        expect([...writtenU]).toEqual([...fileU].filter(([key]) => keysAfter.has(key)));
    };

    test("a residue of the polymer: its atoms and their anisotropic records go, nothing else moves", async () => {
        const molecule = await loadModel("7avk.cif");
        const before = file();
        expect(before.size).toBe(71);
        expect(normalised(await molecule.writeStructure())).toBe(normalised(readTestData("7avk.cif") as string));

        await cloud.instance.workerCommand.delete_using_cid(molecule.molNo, "//A/1274", "LITERAL");
        const after = categoriesOf(await molecule.writeStructure());
        expect(LEFT_OUT_ONCE_EDITED["7avk"].filter(category => !before.has(category))).toEqual([]);
        expect([...after.keys()].sort()).toEqual(keptOnceEdited(before, "7avk"));
        expect([...after.keys()].filter(category => after.get(category) !== before.get(category)).sort()).toEqual(["atom_site", "atom_site_anisotrop", "refine", "software"]);
        check(before, after, "A/1274/TYR");
        expect(tableOf(before.get("atom_site_anisotrop")).length - tableOf(after.get("atom_site_anisotrop")).length).toBe(12);

        // What still names the residue. Its place in the sequence, rightly: the protein has it, the model no
        // longer does. And the strand it ended: the sheets of the file are kept as they are, to be settled with
        // the helices (.roadmaps/structure-record.md, decision 1). Listed here so that the list changes
        // knowingly. No longer: the residues seen and the site of the ligand, left out with their tables.
        expect(naming(after, /\bTYR A 61\b|\bA 1 61 TYR\b|^1 61 TYR\b/)).toEqual({
            entity_poly_seq: ["1 61 TYR n"],
            struct_sheet_range: ["AA1 4 THR A 55 ? TYR A 61 ? THR A 1268 TYR A 1274"],
        });
    });

    test("a ligand: its subchain goes from the list of them too", async () => {
        const molecule = await loadModel("7avk.cif");
        const before = file();
        await cloud.instance.workerCommand.delete_using_cid(molecule.molNo, "//A/1401", "LITERAL");
        const after = categoriesOf(await molecule.writeStructure());
        expect([...after.keys()].sort()).toEqual(keptOnceEdited(before, "7avk"));
        expect([...after.keys()].filter(category => after.get(category) !== before.get(category)).sort()).toEqual(["atom_site", "atom_site_anisotrop", "refine", "software", "struct_asym"]);
        check(before, after, "A/1401/IS8");
        expect(before.get("struct_asym").split("\n").filter(line => !after.get("struct_asym").split("\n").includes(line))).toEqual(["C N N 2 ?"]);

        // What still counts it, or names its subchain: the number of molecules of its entity, and the assembly
        // (decision 2: tables that are kept, with a value that is no longer so)
        expect(naming(after, /^C 2 IS8\b|\bA,C,D\b|\bIS8 A 1401\b|^2 non-polymer/)).toEqual({
            entity: ["2 non-polymer syn isothiocyanate 59.090 5 ? ? ? ?"],
            pdbx_struct_assembly_gen: ["1 1 A,C,D,H"],
        });
    });
});

describe("dictionaries", () => {
    test("those of the residue types of the structure are written after it, from the instance's list", async () => {
        const molecule = await loadModel("5a3h.mmcif");
        for (const name of ["BGC.cif", "G2F.cif", "LZA.cif"]) {
            await readDictionary(cloud.instance, readTestData(name) as string, null, name);
        }
        await flush();
        expect(Object.values(cloud.store.getState().dictionaries.loaded).map(dictionary => dictionary.compId).sort()).toEqual(["BGC", "G2F", "LZA"]);

        const written = await molecule.writeStructure();
        const names = blocks(written).map(([name]) => name);
        // The structure first; one list of the compounds; a block for each type the structure has, and no other
        expect(names).toEqual(["5A3H", "comp_list", "comp_BGC", "comp_G2F"]);
        const list = blocks(written)[1][1].join("\n");
        expect(list).toMatch(/^BGC /m);
        expect(list).toMatch(/^G2F /m);
        expect(list).not.toMatch(/^LZA /m);
        // The blocks are the dictionaries'
        const bgc = blocks(readTestData("BGC.cif") as string).find(([name]) => name === "comp_BGC");
        expect(blocks(written)[2][1]).toEqual(bgc[1]);

        // Still one structure to gemmi, and the structure block is the file's
        const reread = window.gemmiModule.read_structure_from_string(written, "reread");
        expect(reread.get_info("_struct.title")).toContain("ENDOGLUCANASE");
        reread.delete();
        expect(blocks(written)[0]).toEqual(blocks(readTestData("5a3h.mmcif") as string)[0]);

        // Without them when asked
        expect(blocks(await molecule.writeStructure({ dictionaries: false })).map(([name]) => name)).toEqual(["5A3H"]);
    });

    test("a saved file read by another Moorhen: its dictionaries are read with it, and saved again", async () => {
        const molecule = await loadModel("5a3h.mmcif");
        for (const name of ["BGC.cif", "G2F.cif"]) await readDictionary(cloud.instance, readTestData(name) as string, null, name);
        const written = await molecule.writeStructure();

        // Its own Coot, which has read no dictionary
        const other = await createCloudInstance();
        try {
            const missing = (molNo: number) => other.instance.cootCommand.get_residue_names_with_no_dictionary(molNo);
            const [plain] = await other.instance.files.loadFiles({ url: jobUrl("5a3h.mmcif"), filename: "5a3h.mmcif" }, "cloud");
            expect(await missing(other.instance.getMolecule(plain.uniqueID).molNo)).toEqual(expect.arrayContaining(["BGC", "G2F"]));
            expect(other.store.getState().dictionaries.loaded).toEqual({});

            const saved = new MoorhenMolecule(other.instance);
            await saved.loadToCootFromString(written, "saved.cif");
            await flush();
            expect(await missing(saved.molNo)).toEqual([]);
            expect(Object.values(other.store.getState().dictionaries.loaded)).toEqual([
                expect.objectContaining({ compId: "BGC", moleculeUid: null, source: "saved" }),
                expect.objectContaining({ compId: "G2F", moleculeUid: null, source: "saved" }),
            ]);
            expect(normalised(await saved.writeStructure())).toBe(normalised(written));
            await saved.delete(true);
        } finally {
            await other.cleanup();
        }
    });

    test("a ligand deleted from the structure takes its dictionary out of the file", async () => {
        const molecule = await loadModel("5a3h.mmcif");
        for (const name of ["BGC.cif", "G2F.cif"]) await readDictionary(cloud.instance, readTestData(name) as string, null, name);
        await cloud.instance.workerCommand.delete_using_cid(molecule.molNo, "//B/2", "LITERAL");
        expect(blocks(await molecule.writeStructure()).map(([name]) => name)).toEqual(["5A3H", "comp_list", "comp_G2F"]);
    });
});

describe("a PDB file (5a3h)", () => {
    test("written as mmCIF by gemmi, with its remarks", async () => {
        const molecule = await loadModel("5a3h.pdb");
        const written = await molecule.writeStructure();
        const categories = categoriesOf(written);
        expect(categories.get("struct")).toContain("ENDOGLUCANASE");
        for (const category of ["atom_site", "cell", "symmetry", "entity", "entity_poly_seq", "struct_conf", "struct_sheet", "struct_conn", "refine", "database_PDB_remark"]) {
            expect([category, categories.has(category)]).toEqual([category, true]);
        }
        // Every REMARK line of the file, under its number
        const remarkLines = (readTestData("5a3h.pdb") as string).split("\n").filter(line => line.startsWith("REMARK"));
        expect(remarkLines).toHaveLength(289);
        const document = window.gemmiModule.read_string(written);
        const block = document.sole_block();
        const ids = block.find_loop("_database_PDB_remark.id");
        const texts = block.find_loop("_database_PDB_remark.text");
        const rebuilt: string[] = [];
        for (let i = 0; i < ids.length(); i++) {
            for (const line of texts.str(i).split("\n")) rebuilt.push(`REMARK ${ids.str(i).padStart(3)} ${line}`.trimEnd());
        }
        ids.delete();
        texts.delete();
        block.delete();
        document.delete();
        expect(rebuilt).toEqual(remarkLines.map(line => line.trimEnd()));
        // Not edited: Moorhen is not named
        expect(written).not.toContain("Moorhen");
    });

    test("after an edit Moorhen is named, and the remarks that did not describe the atoms are still there", async () => {
        const molecule = await loadModel("5a3h.pdb");
        const remarksOf = (categories: Map<string, string>) =>
            (categories.get("database_PDB_remark") ?? "").split("\n").filter(line => /^\d+$/.test(line));
        const before = categoriesOf(await molecule.writeStructure());
        await cloud.instance.workerCommand.delete_using_cid(molecule.molNo, "//A/10", "LITERAL");
        const categories = categoriesOf(await molecule.writeStructure());
        // gemmi writes _software's date, description and contact columns only when a program has them (0.7.1 on)
        expect(moorhenRows(categories)).toEqual([`5 'model building' Moorhen ${version}`]);
        expect(categories.get("atom_site")).not.toMatch(/ A 1 10 /);
        // The remarks that stay true whatever the atoms are kept: references, resolution, experiment, crystal,
        // symmetry, assemblies, compound. Those of the refinement (3), of what is missing (465), of the geometry
        // (500) and of the sites (800) go, as the tables that say the same things do in an mmCIF file; so does
        // what gemmi read of the results of the refinement, its resolution apart
        expect(remarksOf(before)).toEqual(["1", "2", "3", "4", "100", "200", "280", "290", "300", "350", "400", "465", "500", "800"]);
        expect(remarksOf(categories)).toEqual(["1", "2", "4", "100", "200", "280", "290", "300", "350", "400"]);
        expect([...categories.keys()].filter(category => /^refine/.test(category))).toEqual(["refine"]);
        expect(categories.get("refine")).toMatch(/_refine\.ls_d_res_high/);
        expect(categories.get("refine")).not.toMatch(/R_factor|B_iso_mean/);
        expect(before.get("refine")).toMatch(/R_factor/);
    });
});

test("what writing costs", async () => {
    // Not a check: prints the time of a write on the main thread, for .roadmaps/structure-record.md
    const molecule = await loadModel("3j2w.pdb");
    const atoms = (await molecule.gemmiAtomsForCid("/*/*/*/*")).length;
    let start = performance.now();
    const unchanged = await molecule.writeStructure();
    const unchangedMs = performance.now() - start;
    await cloud.instance.workerCommand.delete_using_cid(molecule.molNo, "//A/10", "LITERAL");
    await molecule.updateAtoms();
    start = performance.now();
    const edited = await molecule.writeStructure();
    console.info(`WRITE ${atoms} atoms: unchanged ${unchangedMs.toFixed(0)} ms (${unchanged.length} chars), edited ${(performance.now() - start).toFixed(0)} ms (${edited.length} chars)`);
});
