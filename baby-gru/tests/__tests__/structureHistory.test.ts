/**
 * Undo and redo from Moorhen's own history (.roadmaps/undo-snapshots.md; InstanceManager/StructureHistory.ts).
 *
 * A step of the history is the diff that puts a molecule's record back as it was before one change: the residues
 * the change took out, made where the record is replaced (replace_structure_record, wasm_src/
 * gemmi-wrappers-helpers.h). Undoing applies it to the gemmi structure, which is then sent to the worker like any
 * edit of the structure. The worker's own undo is not used.
 */
import { describeStep } from "@/InstanceManager/StructureHistory";
import { MoorhenMolecule } from "@/utils/MoorhenMolecule";
import { readGemmiStructure } from "@/utils/utils";
import { categoriesOf, moorhenRows, normalised } from "./cifText";
import { type CloudInstance, createCloudInstance, flush, jobUrl, loadCootModules, readTestData } from "./cloudHost/cloudHostHarness";

jest.setTimeout(180_000);

beforeAll(loadCootModules);

const atomLines = (text: string) => text.split("\n").filter(line => line.startsWith("ATOM") || line.startsWith("HETATM"));
/** Where the atoms are and what they are: a PDB atom line without its serial number */
const withoutSerial = (lines: string[]) => lines.map(line => line.slice(0, 6) + line.slice(11));

describe("the diff of a structure's record", () => {
    const gemmiModule = () => window.gemmiModule;
    /** Everything gemmi writes of a structure: atoms, entities, subchains, links, cis peptides */
    const written = (structure: any) => gemmiModule().get_mmcif_string_from_gemmi_struct(structure);
    /** A structure as a molecule holds it: read by gemmi, with its entities set up (MoorhenMolecule.updateGemmiStructure) */
    const read = (fileName: string, text = readTestData(fileName) as string) => {
        const structure = readGemmiStructure(text, fileName.replace(/\..*$/, ""));
        gemmiModule().gemmi_setup_entities(structure);
        gemmiModule().gemmi_add_entity_types(structure, /\.(mm)?cif$/.test(fileName));
        return structure;
    };
    const counts = (structure: any) => {
        const record = gemmiModule().structure_record(structure);
        const lines = atomLines(gemmiModule().get_pdb_string_from_gemmi_struct(record));
        record.delete();
        return lines.length;
    };

    test.each(["5a3h.pdb", "5a3h.mmcif", "7avk.cif", "5a3h-nitrobenzene.pdb"])(
        "puts the record back as it was, and the diff it gives back puts the change back (%s)",
        fileName => {
            const kept = read(fileName);
            const full = read(fileName);
            const record = gemmiModule().structure_record(kept);
            const handles: { delete: () => void }[] = [kept, full, record];
            try {
                const original = written(kept);
                const atoms = counts(kept);

                // Residues taken out
                gemmiModule().remove_ligands_and_waters_structure(record);
                const removal = gemmiModule().replace_structure_record(kept, record);
                handles.push(removal);
                const removed = written(kept);
                expect(removal.changed).toBe(true);
                expect(removed).not.toBe(original);
                // The diff holds what was taken out, not the structure
                expect(removal.atom_count()).toBe(atoms - counts(kept));
                expect(removal.atom_count()).toBeLessThan(atoms / 2);

                const redoRemoval = gemmiModule().apply_structure_record_diff(kept, removal);
                handles.push(redoRemoval);
                expect(written(kept)).toBe(original);
                // What puts the removal back holds no residue: there is nothing to put in
                expect(redoRemoval.atom_count()).toBe(0);
                const undoRemoval = gemmiModule().apply_structure_record_diff(kept, redoRemoval);
                handles.push(undoRemoval);
                expect(written(kept)).toBe(removed);
                expect(undoRemoval.atom_count()).toBe(atoms - counts(kept));

                // Residues put in: they are given subchains and entities, which go with them
                const addition = gemmiModule().replace_structure_record(kept, full);
                handles.push(addition);
                const added = written(kept);
                expect(addition.changed).toBe(true);
                expect(addition.atom_count()).toBe(0);
                const redoAddition = gemmiModule().apply_structure_record_diff(kept, addition);
                handles.push(redoAddition);
                expect(written(kept)).toBe(removed);
                const undoAddition = gemmiModule().apply_structure_record_diff(kept, redoAddition);
                handles.push(undoAddition);
                expect(written(kept)).toBe(added);

                // The same record again: nothing to put back
                const nothing = gemmiModule().replace_structure_record(kept, full);
                handles.push(nothing);
                expect([nothing.changed, nothing.atom_count(), nothing.residue_count()]).toEqual([false, 0, 0]);
            } finally {
                handles.forEach(handle => handle.delete());
            }
        }
    );

    test("holds the residues that changed and no other, wherever they are in the structure", () => {
        const text = readTestData("5a3h.pdb") as string;
        const kept = read("5a3h.pdb");
        // Two residues moved, far apart in the chain, and one deleted between them
        const lines = text.split("\n").filter(line => !(line.startsWith("ATOM") && line.slice(21, 26) === "A 150"));
        const moved = lines.map(line => {
            if (!line.startsWith("ATOM") || !["A  20", "A 280"].includes(line.slice(21, 26))) return line;
            const x = (Number(line.slice(30, 38)) + 1).toFixed(3).padStart(8, " ");
            return line.slice(0, 30) + x + line.slice(38);
        });
        const incoming = read("5a3h.pdb", moved.join("\n"));
        const original = written(kept);
        const diff = gemmiModule().replace_structure_record(kept, incoming);
        try {
            expect(diff.changed).toBe(true);
            expect(diff.residue_count()).toBe(3);
            expect(written(kept)).not.toBe(original);
            const back = gemmiModule().apply_structure_record_diff(kept, diff);
            // The two that moved, as they are after the move; the one deleted is not there to be kept
            expect(back.residue_count()).toBe(2);
            back.delete();
            expect(written(kept)).toBe(original);
        } finally {
            [diff, incoming, kept].forEach(handle => handle.delete());
        }
    });

    test("is refused by a structure it was not made from, which is left as it was", () => {
        const kept = read("5a3h.pdb");
        const other = read("5a3h_no_ligand.pdb");
        const record = gemmiModule().structure_record(kept);
        gemmiModule().remove_ligands_and_waters_structure(record);
        const diff = gemmiModule().replace_structure_record(kept, record);
        const before = written(other);
        try {
            expect(() => gemmiModule().apply_structure_record_diff(other, diff)).toThrow();
            expect(written(other)).toBe(before);
            expect(diff.changed).toBe(true);
        } finally {
            [diff, record, other, kept].forEach(handle => handle.delete());
        }
    });
});

describe("undo and redo", () => {
    let cloud: CloudInstance;
    let changed: string[];

    beforeEach(async () => {
        cloud = await createCloudInstance();
        changed = [];
        cloud.instance.newMoleculeChangedCallback(uid => changed.push(uid));
    });
    afterEach(() => {
        jest.restoreAllMocks();
        return cloud.cleanup();
    });

    const load = async (fileName = "5a3h.pdb"): Promise<MoorhenMolecule> => {
        const [entry] = await cloud.instance.files.loadFiles({ url: jobUrl(fileName), filename: fileName }, "cloud");
        await flush(50);
        return cloud.instance.getMolecule(entry.uniqueID);
    };
    const history = () => cloud.instance.structureHistory;
    const workerAtoms = async (molecule: MoorhenMolecule) =>
        withoutSerial(atomLines(await cloud.instance.workerCommand.molecule_to_PDB_string(molecule.molNo)));
    /** In the worker's order (each chain whole), where the structure has the residues in the order of its file */
    const sorted = (lines: string[]) => [...lines].sort();
    const gemmiAtoms = (molecule: MoorhenMolecule) =>
        sorted(withoutSerial(atomLines(window.gemmiModule.get_pdb_string_from_gemmi_struct(molecule.gemmiStructure))));
    const residueAtoms = (lines: string[], chain: string, number: number) =>
        lines.filter(line => line.slice(16, 21) === `${chain}${String(number).padStart(4, " ")}`).length;

    test("a worker command is undone and redone, in the gemmi structure and in the worker, and listeners are told", async () => {
        const molecule = await load();
        const before = await workerAtoms(molecule);
        expect(gemmiAtoms(molecule)).toEqual(sorted(before));
        expect([history().canUndo(), history().canRedo()]).toEqual([false, false]);

        await molecule.deleteCid("//A/10", true);
        const after = await workerAtoms(molecule);
        expect(after.length).toBeLessThan(before.length);
        expect(changed).toEqual([molecule.uniqueId]);
        // One step, which holds the residue deleted and nothing else
        expect(history().size).toEqual({ undo: 1, redo: 0, atoms: before.length - after.length });

        await molecule.undo();
        expect(gemmiAtoms(molecule)).toEqual(sorted(before));
        expect(await workerAtoms(molecule)).toEqual(before);
        expect(changed).toEqual([molecule.uniqueId, molecule.uniqueId]);
        expect([molecule.gemmiStructureStale, molecule.workerCopyStale]).toEqual([false, false]);
        // What redoes a deletion has no residue to keep
        expect(history().size).toEqual({ undo: 0, redo: 1, atoms: 0 });

        await molecule.redo();
        expect(gemmiAtoms(molecule)).toEqual(sorted(after));
        expect(await workerAtoms(molecule)).toEqual(after);
        expect(changed).toHaveLength(3);
        expect(history().size).toEqual({ undo: 1, redo: 0, atoms: before.length - after.length });

        // Nothing more to redo: nothing happens
        await molecule.redo();
        expect(changed).toHaveLength(3);
        expect(await workerAtoms(molecule)).toEqual(after);
    });

    test("undone back to its file, a molecule is written as the file was read; redone, as an edited one", async () => {
        const molecule = await load("5a3h.mmcif");
        const file = normalised(readTestData("5a3h.mmcif") as string);
        await molecule.deleteCid("//A/10", true);
        await cloud.instance.workerCommand.flipPeptide_cid(molecule.molNo, "//A/100/C", "");
        await molecule.redraw();
        expect(history().size.undo).toBe(2);
        const edited = await molecule.writeStructure();
        expect(moorhenRows(categoriesOf(edited))).toHaveLength(1);

        await molecule.undo();
        expect(moorhenRows(categoriesOf(await molecule.writeStructure()))).toHaveLength(1);
        await molecule.undo();
        expect(normalised(await molecule.writeStructure())).toBe(file);

        await molecule.redo();
        await molecule.redo();
        expect(await molecule.writeStructure()).toBe(edited);
    });

    test("the changes of several molecules are undone in the order they were made, last first", async () => {
        const first = await load();
        const second = await load("5a3h_no_ligand.pdb");
        const loaded = [await workerAtoms(first), await workerAtoms(second)];

        await first.deleteCid("//A/10", true);
        await second.deleteCid("//A/20", true);
        await first.deleteCid("//A/30", true);
        const edited = [await workerAtoms(first), await workerAtoms(second)];
        expect(history().size.undo).toBe(3);

        const undone = [await history().undo(), await history().undo(), await history().undo(), await history().undo()];
        expect(undone).toEqual([first, second, first, null]);
        expect([await workerAtoms(first), await workerAtoms(second)]).toEqual(loaded);

        const redone = [await history().redo(), await history().redo(), await history().redo(), await history().redo()];
        expect(redone).toEqual([first, second, first, null]);
        expect([await workerAtoms(first), await workerAtoms(second)]).toEqual(edited);

        // One molecule's own last change, whatever was done to the others since
        await history().undo(second.uniqueId);
        expect([await workerAtoms(first), await workerAtoms(second)]).toEqual([edited[0], loaded[1]]);
    });

    test("an edit of the structure on the main thread is a step like a worker command", async () => {
        const molecule = await load();
        await molecule.deleteCid("//A/10", true);
        const before = await workerAtoms(molecule);
        const hetAtoms = before.filter(line => line.startsWith("HETATM")).length;
        expect(hetAtoms).toBeGreaterThan(0);

        await molecule.editStructureRecord(record => window.gemmiModule.remove_ligands_and_waters_structure(record));
        await cloud.instance.whenMoleculesResolved();
        expect((await workerAtoms(molecule)).length).toBe(before.length - hetAtoms);
        expect(history().size).toMatchObject({ undo: 2, redo: 0 });

        // The edit, and not the deletion before it
        await molecule.undo();
        expect(await workerAtoms(molecule)).toEqual(before);
        expect(gemmiAtoms(molecule)).toEqual(sorted(before));
        expect(residueAtoms(before, "A", 10)).toBe(0);
    });

    test("commands before the atoms are read are one step; a command that changes nothing is none", async () => {
        const molecule = await load();
        const before = await workerAtoms(molecule);
        const { workerCommand } = cloud.instance;
        await workerCommand.delete_using_cid(molecule.molNo, "//A/10", "LITERAL");
        await workerCommand.delete_using_cid(molecule.molNo, "//A/200", "LITERAL");
        await cloud.instance.whenMoleculesResolved();
        expect(history().size).toEqual({ undo: 1, redo: 0, atoms: residueAtoms(before, "A", 10) + residueAtoms(before, "A", 200) });

        await workerCommand.delete_using_cid(molecule.molNo, "//zz/99999", "LITERAL");
        await cloud.instance.whenMoleculesResolved();
        expect(history().size.undo).toBe(1);

        await history().undo();
        expect(await workerAtoms(molecule)).toEqual(before);
    });

    test("a change the worker has made and the structure has not read yet is undone, not the one before it", async () => {
        const molecule = await load();
        await molecule.deleteCid("//A/10", true);
        const before = await workerAtoms(molecule);
        // Not read back, and not awaited either
        const deletion = cloud.instance.workerCommand.delete_using_cid(molecule.molNo, "//A/200", "LITERAL");
        const undone = await history().undo();
        await deletion;
        expect(undone).toBe(molecule);
        expect(await workerAtoms(molecule)).toEqual(before);
        expect(history().size).toMatchObject({ undo: 1, redo: 1 });
    });

    test("a new change drops what was undone for its molecule, and for no other", async () => {
        const first = await load();
        const second = await load("5a3h_no_ligand.pdb");
        await first.deleteCid("//A/10", true);
        await second.deleteCid("//A/20", true);
        await history().undo();
        await history().undo();
        expect(history().size).toMatchObject({ undo: 0, redo: 2 });

        await first.deleteCid("//A/30", true);
        expect([history().canRedo(first.uniqueId), history().canRedo(second.uniqueId)]).toEqual([false, true]);
        expect(history().size).toMatchObject({ undo: 1, redo: 1 });
    });

    test("a move of the whole molecule costs the whole molecule, once", async () => {
        const molecule = await load();
        const atoms = (await workerAtoms(molecule)).length;
        await cloud.instance.workerCommand.multiply_residue_temperature_factors(molecule.molNo, "/", 1.5);
        await cloud.instance.whenMoleculesResolved();
        expect(history().size).toEqual({ undo: 1, redo: 0, atoms });
        await history().undo();
        // The other way, the same residues as they were after the change: not both
        expect(history().size).toEqual({ undo: 0, redo: 1, atoms });
    });

    test("the oldest steps are dropped beyond the number of steps or of atoms to keep", async () => {
        const molecule = await load();
        history().maxEntries = 2;
        for (const residue of [10, 20, 30]) await molecule.deleteCid(`//A/${residue}`, true);
        expect(history().size.undo).toBe(2);
        const before = await workerAtoms(molecule);
        await history().undo();
        await history().undo();
        expect(await history().undo()).toBeNull();
        // Back to before the last two deletions; the first is not undone any more
        const now = await workerAtoms(molecule);
        expect(now.length).toBeGreaterThan(before.length);
        expect([residueAtoms(now, "A", 10), residueAtoms(now, "A", 20) > 0, residueAtoms(now, "A", 30) > 0]).toEqual([0, true, true]);

        // By atoms: the latest step is kept whatever it holds
        history().clear();
        history().maxEntries = 200;
        history().maxAtoms = 10;
        for (const residue of [40, 50]) await molecule.deleteCid(`//A/${residue}`, true);
        expect(history().size.undo).toBe(1);
        expect(history().size.atoms).toBeGreaterThan(0);
    });

    test("a step just undone is kept to be redone, however many atoms it holds", async () => {
        const molecule = await load();
        await molecule.deleteCid("//A/10", true);
        await cloud.instance.workerCommand.multiply_residue_temperature_factors(molecule.molNo, "/", 1.5);
        await cloud.instance.whenMoleculesResolved();
        const edited = await workerAtoms(molecule);
        // Less than the whole molecule, which the last step holds
        history().maxAtoms = 100;
        await history().undo();
        // The deletion before it went, to make room; not what was just undone
        expect(history().steps.map(step => [step.commands, step.undone])).toEqual([[["multiply_residue_temperature_factors"], true]]);
        expect(await history().redo()).toBe(molecule);
        expect(await workerAtoms(molecule)).toEqual(edited);
    });

    test("an undo says so when the structure cannot be brought up to date, and does not wait for ever", async () => {
        const molecule = await load();
        await molecule.deleteCid("//A/10", true);
        await cloud.instance.workerCommand.delete_using_cid(molecule.molNo, "//A/20", "LITERAL");
        // The atoms are read and the structure is left behind all the same
        jest.spyOn(molecule, "updateAtoms").mockResolvedValue(undefined);
        await expect(history().undo()).rejects.toThrow(/could not be brought up to date/);
    });

    test("a file read in place of a molecule's, and closing a molecule, empty its history", async () => {
        const first = await load();
        const second = await load("5a3h_no_ligand.pdb");
        await first.deleteCid("//A/10", true);
        await second.deleteCid("//A/20", true);
        expect(history().size.undo).toBe(2);

        await cloud.instance.files.replace(first.uniqueId, readTestData("5a3h_no_ligand.pdb") as string);
        expect([history().canUndo(first.uniqueId), history().canUndo(second.uniqueId)]).toEqual([false, true]);

        await second.delete();
        expect(history().size).toEqual({ undo: 0, redo: 0, atoms: 0 });
    });

    test("a program's atoms given with files.update are a step named by its tag, after the ones before", async () => {
        const molecule = await load();
        const loaded = await workerAtoms(molecule);
        await molecule.deleteCid("//A/10", true);
        // What the program gives back, as Coot has it when read as a molecule of its own
        const program = await load("5a3h_no_ligand.pdb");
        const programAtoms = await workerAtoms(program);
        await program.delete();

        const details = "Rwork 0.1982, Rfree 0.2415";
        await cloud.instance.files.update(molecule.uniqueId, readTestData("5a3h_no_ligand.pdb") as string, { tag: "servalcat refine", details });
        await cloud.instance.whenMoleculesResolved();
        expect(await workerAtoms(molecule)).toEqual(programAtoms);
        expect(molecule.isModified).toBe(true);
        const steps = history().steps.filter(step => step.moleculeUid === molecule.uniqueId);
        expect(steps).toHaveLength(2);
        expect(describeStep(steps[1]).title).toBe("servalcat refine");
        expect(steps[1].details).toBe(details);
        expect(steps[0].details).toBeNull();

        // Undone, the step keeps what the program said of it, to be redone
        await molecule.undo();
        expect(history().steps.find(step => step.id === steps[1].id)).toMatchObject({ undone: true, details });
        await molecule.undo();
        expect(await workerAtoms(molecule)).toEqual(loaded);
        expect(molecule.isModified).toBe(false);
        await molecule.redo();
        await molecule.redo();
        expect(await workerAtoms(molecule)).toEqual(programAtoms);
    });

    test("files.update without a tag is named as an update from a file", async () => {
        const molecule = await load();
        await cloud.instance.files.update(molecule.uniqueId, new TextEncoder().encode(readTestData("5a3h_no_ligand.pdb") as string));
        const [step] = history().steps;
        expect(describeStep(step).title).toBe("update from file");
        expect(step.details).toBeNull();
    });

    test("files.update refuses text with no residue and an unknown uid, and the history is as it was", async () => {
        const molecule = await load();
        await molecule.deleteCid("//A/10", true);
        const atoms = await workerAtoms(molecule);
        const steps = history().steps;
        await expect(cloud.instance.files.update(molecule.uniqueId, "not a structure", { tag: "garbage" })).rejects.toThrow(/no residue/);
        await expect(cloud.instance.files.update("no-such-uid", readTestData("5a3h.pdb") as string)).rejects.toThrow(/No molecule/);
        expect(history().steps).toBe(steps);
        expect(await workerAtoms(molecule)).toEqual(atoms);
    });

    test("listeners of the history are told of each step added, undone and dropped", async () => {
        const molecule = await load();
        let calls = 0;
        const stop = history().subscribe(() => calls++);
        await molecule.deleteCid("//A/10", true);
        expect(calls).toBe(1);
        await molecule.undo();
        expect(calls).toBe(2);
        history().clear();
        expect(calls).toBe(3);
        stop();
        await molecule.deleteCid("//A/20", true);
        expect(calls).toBe(3);
    });

    test("a step says which commands made it and which residues it concerned", async () => {
        const first = await load();
        const { workerCommand } = cloud.instance;
        await first.deleteCid("//A/10", true);
        await workerCommand.flipPeptide_cid(first.molNo, "//A/100/C", "");
        await workerCommand.delete_using_cid(first.molNo, "//A/200", "LITERAL");
        await cloud.instance.whenMoleculesResolved();
        await first.editStructureRecord(record => window.gemmiModule.remove_ligands_and_waters_structure(record));
        // A command that changed nothing names no step: not this one, not the next
        await workerCommand.delete_using_cid(first.molNo, "//zz/99999", "LITERAL");
        await cloud.instance.whenMoleculesResolved();
        await workerCommand.multiply_residue_temperature_factors(first.molNo, "//A/50", 1.5);
        await cloud.instance.whenMoleculesResolved();

        const steps = history().steps;
        expect(steps.map(step => [step.moleculeUid, step.undone])).toEqual(steps.map(() => [first.uniqueId, false]));
        expect(steps.map(step => step.commands)).toEqual([
            ["delete_using_cid"],
            ["flipPeptide_cid", "delete_using_cid"],
            ["structure edit"],
            ["multiply_residue_temperature_factors"],
        ]);
        expect(steps[0].residues).toEqual({ changed: 0, added: 0, removed: 1, first: "A/10", last: "A/10" });
        expect(steps[1].residues).toEqual({ changed: 2, added: 0, removed: 1, first: "A/100", last: "A/200" });
        expect(steps[3].residues).toEqual({ changed: 1, added: 0, removed: 0, first: "A/50", last: "A/50" });
        expect(steps.map(describeStep)).toEqual([
            { title: "delete using cid", detail: "A/10 removed" },
            { title: "flipPeptide cid, delete using cid", detail: "2 changed, 1 removed (A/100 to A/200)" },
            { title: "structure edit", detail: expect.stringMatching(/^\d+ residues removed \(/) },
            { title: "multiply residue temperature factors", detail: "A/50 changed" },
        ]);
        // The same list until the history changes
        expect(history().steps).toBe(steps);

        // Undone, a step is the same step, said to be undone; what it did is not turned round
        await history().undo();
        const after = history().steps;
        expect(after).not.toBe(steps);
        expect(after.map(step => [step.id, step.undone])).toEqual(steps.map((step, index) => [step.id, index === 3]));
        expect(describeStep(after[3])).toEqual({ title: "multiply residue temperature factors", detail: "A/50 changed" });
    });

    test("going to a step undoes those made after it, or redoes up to it, whichever molecules they are of", async () => {
        const first = await load();
        const second = await load("5a3h_no_ligand.pdb");
        const loaded = [await workerAtoms(first), await workerAtoms(second)];
        await first.deleteCid("//A/10", true);
        const afterOne = await workerAtoms(first);
        await second.deleteCid("//A/20", true);
        await first.deleteCid("//A/30", true);
        const edited = [await workerAtoms(first), await workerAtoms(second)];
        const [one, two, three] = history().steps.map(step => step.id);

        expect(await history().goTo(one)).toEqual([first, second]);
        expect([await workerAtoms(first), await workerAtoms(second)]).toEqual([afterOne, loaded[1]]);
        expect(history().steps.map(step => step.undone)).toEqual([false, true, true]);
        // Where it is already
        expect(await history().goTo(one)).toEqual([]);

        expect(await history().goTo(three)).toEqual([second, first]);
        expect([await workerAtoms(first), await workerAtoms(second)]).toEqual(edited);

        expect(await history().goTo(null)).toEqual([first, second]);
        expect([await workerAtoms(first), await workerAtoms(second)]).toEqual(loaded);
        expect(history().steps.map(step => [step.id, step.undone])).toEqual([
            [one, true],
            [two, true],
            [three, true],
        ]);
        expect(await history().goTo(two)).toEqual([first, second]);
        expect([await workerAtoms(first), await workerAtoms(second)]).toEqual([afterOne, edited[1]]);
        // A step that is no longer in the history
        expect(await history().goTo(12345)).toEqual([]);
    });

    test("the worker's own undo is off: Coot keeps no backup of a molecule", async () => {
        const molecule = await load();
        const before = await workerAtoms(molecule);
        await molecule.deleteCid("//A/10", true);
        const after = await workerAtoms(molecule);
        // Asked for by name, since no method of the worker commands does: it has nothing to go back to
        await cloud.instance.workerCommand.command({ command: "undo", commandArgs: [molecule.molNo], returnType: "status" });
        expect(await workerAtoms(molecule)).toEqual(after);
        expect(after.length).toBeLessThan(before.length);
    });
});
