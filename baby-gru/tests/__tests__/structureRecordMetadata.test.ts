/**
 * What a molecule keeps of the file it was read from (.roadmaps/structure-record.md).
 *
 * The gemmi structure is read once from the file and kept. Changes to the atoms, from the worker or from the main
 * thread, replace its record (models, links, cis peptides) and nothing else: the metadata stays, and residues that
 * are still there keep their entity, subchain and label_seq_id.
 *
 * The last test is about the saved file, which still comes from the worker's copy and has lost nearly all of it:
 * SAVED_TODAY is what it holds, checked both ways until the writer changes (phase 2).
 */
import type { MoorhenMolecule } from "@/utils/MoorhenMolecule";
import { createCloudInstance, flush, jobUrl, loadCootModules, readTestData, type CloudInstance } from "./cloudHost/cloudHostHarness";

jest.setTimeout(180_000);

/** The mmCIF categories a structure saved today holds (5a3h, after one edit), of the 75 the file has */
const SAVED_TODAY = ["atom_site", "atom_type", "cell", "chem_comp", "entry", "struct_conn", "struct_mon_prot_cis", "symmetry"];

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

/** The names of the categories of an mmCIF text */
const categories = (text: string) => [...new Set((text.match(/^_[A-Za-z_0-9-]+\./gm) ?? []).map(item => item.slice(1, -1)))].sort();

/** The rows of one category of an mmCIF text written by gemmi (a loop or a list of items), as objects by item name */
const rows = (text: string, category: string): Record<string, string>[] => {
    const lines = text.split("\n");
    const prefix = `_${category}.`;
    const first = lines.findIndex(line => line.startsWith(prefix));
    if (first === -1) return [];
    const values = (line: string) => line.match(/"[^"]*"|'[^']*'|\S+/g) ?? [];
    if (lines[first - 1]?.trim() !== "loop_") {
        const row: Record<string, string> = {};
        for (let i = first; lines[i]?.startsWith(prefix); i++) {
            const [name, ...rest] = values(lines[i]);
            row[name.slice(prefix.length)] = rest.join(" ");
        }
        return [row];
    }
    const names: string[] = [];
    let i = first;
    for (; lines[i]?.startsWith(prefix); i++) names.push(lines[i].trim().slice(prefix.length));
    const result: Record<string, string>[] = [];
    for (; i < lines.length && lines[i] !== "" && !/^(#|_|loop_|data_)/.test(lines[i]); i++) {
        const cells = values(lines[i]);
        if (cells.length === names.length) result.push(Object.fromEntries(names.map((name, index) => [name, cells[index]])));
    }
    return result;
};

/** What gemmi writes from the molecule's structure as it is (not read again from the worker) */
const written = (molecule: MoorhenMolecule) => window.gemmiModule.get_mmcif_string_from_gemmi_struct(molecule.gemmiStructure);

/** The label ids of each residue, by where it is: `chain/number/name` → `asym entity seq` */
const labels = (text: string) => {
    const byResidue = new Map<string, string>();
    for (const atom of rows(text, "atom_site")) {
        byResidue.set(`${atom.auth_asym_id}/${atom.auth_seq_id}${atom.pdbx_PDB_ins_code === "?" ? "" : atom.pdbx_PDB_ins_code}/${atom.label_comp_id}`, `${atom.label_asym_id} ${atom.label_entity_id} ${atom.label_seq_id}`);
    }
    return byResidue;
};

describe("a deposited mmCIF (5a3h)", () => {
    test("the structure is kept across an edit in the worker, with its metadata", async () => {
        const molecule = await loadModel("5a3h.mmcif");
        const structure = molecule.gemmiStructure;
        const asLoaded = written(molecule);
        const title = structure.get_info("_struct.title");
        expect(title).toContain("ENDOGLUCANASE");

        await cloud.instance.workerCommand.delete_using_cid(molecule.molNo, "//A/10", "LITERAL");
        expect(molecule.gemmiStructureStale).toBe(true);
        await molecule.updateAtoms();

        // The same object: nothing holding it is left with a freed one
        expect(molecule.gemmiStructure).toBe(structure);
        expect(structure.isDeleted()).toBe(false);
        const afterEdit = written(molecule);
        expect(categories(afterEdit)).toEqual(categories(asLoaded));
        expect(structure.get_info("_struct.title")).toBe(title);
        // Everything but the atoms is as it was
        for (const category of ["struct", "entity", "entity_poly", "entity_poly_seq", "refine", "reflns", "exptl", "struct_conf", "struct_sheet", "pdbx_struct_assembly", "audit_author", "software", "cell", "symmetry"]) {
            expect([category, rows(afterEdit, category)]).toEqual([category, rows(asLoaded, category)]);
        }
        expect(rows(afterEdit, "atom_site").length).toBeLessThan(rows(asLoaded, "atom_site").length);
        expect(await molecule.gemmiAtomsForCid("//A/10")).toHaveLength(0);
    });

    test("residues that are still there keep their entity, subchain and label_seq_id", async () => {
        const molecule = await loadModel("5a3h.mmcif");
        const before = labels(written(molecule));
        // As the file has them: three entities, numbered residues
        expect(new Set([...before.values()].map(value => value.split(" ")[1])).size).toBe(3);
        expect(new Set([...before.values()].map(value => value.split(" ")[2])).size).toBeGreaterThan(250);

        await cloud.instance.workerCommand.delete_using_cid(molecule.molNo, "//A/10", "LITERAL");
        await cloud.instance.workerCommand.flipPeptide_cid(molecule.molNo, "//A/100/C", "");
        await molecule.updateAtoms();
        const after = labels(written(molecule));

        expect(after.size).toBe(before.size - 1);
        after.forEach((value, residue) => expect([residue, value]).toEqual([residue, before.get(residue)]));
    });

    test("a mutated residue keeps its place in the polymer", async () => {
        const molecule = await loadModel("5a3h.mmcif");
        const before = labels(written(molecule));
        const [place, oldLabels] = [...before.entries()].find(([residue]) => residue.startsWith("A/50/"));
        await cloud.instance.workerCommand.mutate(molecule.molNo, "//A/50", "ALA");
        await molecule.updateAtoms();
        const after = labels(written(molecule));
        expect(after.has(place)).toBe(place.endsWith("/ALA"));
        expect(after.get("A/50/ALA")).toBe(oldLabels);
    });

    test("new residues are given a subchain and an entity, without disturbing the others", async () => {
        const molecule = await loadModel("5a3h.mmcif");
        const before = labels(written(molecule));
        const entitiesBefore = rows(written(molecule), "entity").length;
        // A copy of a ligand, moved: a new residue of a type the structure knows
        const fragment = await molecule.copyFragmentUsingCid("//B/1", false);
        await cloud.instance.workerCommand.move_molecule_to_new_centre(fragment.molNo, 0, 0, 0);
        await cloud.instance.workerCommand.merge_molecules(molecule.molNo, `${fragment.molNo}`);
        await fragment.delete(true);
        await molecule.updateAtoms();

        const text = written(molecule);
        const after = labels(text);
        const added = [...after.entries()].filter(([residue]) => !before.has(residue));
        expect(added.length).toBeGreaterThan(0);
        before.forEach((value, residue) => expect([residue, after.get(residue)]).toEqual([residue, value]));
        const subchainsBefore = new Set([...before.values()].map(value => value.split(" ")[0]));
        for (const [, value] of added) {
            const [subchain, entity] = value.split(" ");
            expect(subchain).not.toBe(".");
            expect(subchainsBefore.has(subchain)).toBe(false);
            expect(rows(text, "entity").map(row => row.id)).toContain(entity);
        }
        // A ligand on its own is another entity than the sugar chain it was copied from, numbered as the file's are
        expect(rows(text, "entity").map(row => row.id)).toEqual(["1", "2", "3", "4"]);
        expect(rows(text, "entity").length).toBe(entitiesBefore + 1);
        // Still readable as a structure
        const reread = window.gemmiModule.read_structure_from_string(text, "reread");
        reread.delete();
    });

    test("a residue added to a chain joins its polymer, the others keep their numbers", async () => {
        const molecule = await loadModel("5a3h.mmcif");
        await cloud.instance.files.loadMtz(jobUrl("5a3h_sigmaa.mtz"), [{ name: "map", columns: { F: "FWT", PHI: "PHWT" }, active: true }], "cloud");
        const map = cloud.store.getState().maps[0];
        await cloud.instance.workerCommand.set_imol_refinement_map(map.molNo);
        const before = labels(written(molecule));
        // The polymer in the model is residues 4 to 303 of a sequence of 303
        const polymer = [...before.entries()].filter(([, value]) => value.split(" ")[1] === "1");
        expect([polymer[0], polymer[polymer.length - 1]]).toEqual([["A/4/SER", "A 1 4"], ["A/303/SER", "A 1 303"]]);
        expect(await cloud.instance.workerCommand.add_terminal_residue_directly_using_cid(molecule.molNo, "//A/4")).toBe(1);
        expect(await cloud.instance.workerCommand.add_terminal_residue_directly_using_cid(molecule.molNo, "//A/303")).toBe(1);
        await molecule.updateAtoms();

        const after = labels(written(molecule));
        const added = [...after.entries()].filter(([residue]) => !before.has(residue));
        // Before the first: the place the sequence has for it. After the last: the sequence has none
        expect(added).toEqual([["A/3/ALA", "A 1 3"], ["A/304/ALA", "A 1 ."]]);
        before.forEach((value, residue) => expect([residue, after.get(residue)]).toEqual([residue, value]));
        // In the file in the order of the chain
        expect([...after.keys()].slice(0, 2)).toEqual(["A/3/ALA", "A/4/SER"]);
    });

    test("an edit of the record on the main thread leaves the metadata as it was", async () => {
        const molecule = await loadModel("5a3h.mmcif");
        const asLoaded = written(molecule);
        let seen: string[] = [];
        await molecule.editStructureRecord(record => {
            // What the edit is given has the atoms and no metadata
            seen = categories(window.gemmiModule.get_mmcif_string_from_gemmi_struct(record));
            window.gemmiModule.remove_ligands_and_waters_structure(record);
        });
        expect(seen).toContain("atom_site");
        for (const category of ["struct", "refine", "reflns", "exptl", "audit_author", "citation", "software"]) expect(seen).not.toContain(category);

        const afterEdit = written(molecule);
        for (const category of ["struct", "entity_poly", "entity_poly_seq", "refine", "reflns", "exptl", "struct_conf", "struct_sheet", "audit_author", "software"]) {
            expect([category, rows(afterEdit, category)]).toEqual([category, rows(asLoaded, category)]);
        }
        expect(rows(afterEdit, "atom_site").every(atom => atom.group_PDB === "ATOM")).toBe(true);
        // And the worker has the edited atoms
        const worker = await cloud.instance.workerCommand.molecule_to_PDB_string(molecule.molNo);
        expect(worker.split("\n").filter(line => line.startsWith("HETATM"))).toEqual([]);
    });

    test("an edit that throws leaves the molecule as it was", async () => {
        const molecule = await loadModel("5a3h.mmcif");
        const asLoaded = written(molecule);
        await expect(
            molecule.editStructureRecord(record => {
                window.gemmiModule.remove_ligands_and_waters_structure(record);
                throw new Error("no");
            })
        ).rejects.toThrow("no");
        expect(molecule.revision).toBe(0);
        expect(molecule.workerCopyStale).toBe(false);
        expect(written(molecule)).toBe(asLoaded);
    });

    test("a molecule emptied in the worker has no atoms and still its metadata", async () => {
        const molecule = await loadModel("5a3h.mmcif");
        const title = molecule.gemmiStructure.get_info("_struct.title");
        const warn = jest.spyOn(console, "warn").mockImplementation(() => {});
        try {
            for (const chain of molecule.getChainNames()) await cloud.instance.workerCommand.delete_using_cid(molecule.molNo, `//${chain}`, "CHAIN");
            expect(await cloud.instance.workerCommand.get_number_of_atoms(molecule.molNo)).toBe(0);
            await molecule.updateAtoms();
        } finally {
            warn.mockRestore();
        }
        expect(rows(written(molecule), "atom_site")).toEqual([]);
        expect(molecule.gemmiStructure.get_info("_struct.title")).toBe(title);
    });

    test("the saved file still comes from the worker's copy", async () => {
        const molecule = await loadModel("5a3h.mmcif");
        expect(categories(readTestData("5a3h.mmcif") as string)).toHaveLength(75);
        await cloud.instance.workerCommand.delete_using_cid(molecule.molNo, "//A/10", "LITERAL");
        expect(categories(await molecule.getAtoms("mmcif"))).toEqual(SAVED_TODAY);
    });
});

describe("a PDB file (5a3h)", () => {
    test("the header gemmi read stays across an edit in the worker", async () => {
        const molecule = await loadModel("5a3h.pdb");
        const header = (text: string) => text.split("\n").filter(line => /^(HEADER|TITLE|KEYWDS|EXPDTA|REMARK|SEQRES|HELIX|SHEET|CRYST1)/.test(line));
        const asLoaded = header(window.gemmiModule.get_pdb_string_from_gemmi_struct(molecule.gemmiStructure));
        expect(asLoaded.filter(line => line.startsWith("REMARK")).length).toBe(289);
        expect(asLoaded.filter(line => line.startsWith("SEQRES")).length).toBeGreaterThan(0);

        await cloud.instance.workerCommand.delete_using_cid(molecule.molNo, "//A/10", "LITERAL");
        await molecule.updateAtoms();
        expect(header(window.gemmiModule.get_pdb_string_from_gemmi_struct(molecule.gemmiStructure))).toEqual(asLoaded);
        expect(await molecule.gemmiAtomsForCid("//A/10")).toHaveLength(0);
    });
});

test("what replacing the record costs", async () => {
    // Not a check: prints the time of one refresh from the worker, for .roadmaps/structure-record.md
    const molecule = await loadModel("3j2w.pdb");
    await cloud.instance.workerCommand.delete_using_cid(molecule.molNo, "//A/10", "LITERAL");
    const text = await molecule.getAtoms();
    const parseStart = performance.now();
    const incoming = window.gemmiModule.read_structure_from_string(text, "incoming");
    const parse = performance.now() - parseStart;
    const replaceStart = performance.now();
    window.gemmiModule.replace_structure_record(molecule.gemmiStructure, incoming);
    const replace = performance.now() - replaceStart;
    incoming.delete();
    console.info(`Record replacement 3j2w.pdb: ${text.split("\n").length} lines, parse ${parse.toFixed(0)} ms, replace ${replace.toFixed(0)} ms`);
    expect(replace).toBeGreaterThanOrEqual(0);
});
