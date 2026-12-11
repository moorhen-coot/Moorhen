/**
 * Edits of a molecule's gemmi structure (.roadmaps/worker-state.md): the change is recorded as the molecule's new
 * revision, held by the gemmi structure, and the worker is sent the structure ahead of its next command.
 *
 * The first part needs no worker. The second uses the real Coot module, and its last tests are about what the
 * transfer keeps (the atoms through the text round trip, extra restraints), does not keep (the worker's undo) and
 * costs.
 */
import { CootCommandError } from "@/InstanceManager/CommandCentre/CootCommandError";
import { MoleculeRevisions } from "@/InstanceManager/MoleculeRevisions";
import { MoorhenMolecule } from "@/utils/MoorhenMolecule";
import { createCloudInstance, flush, jobUrl, loadCootModules, type CloudInstance } from "./cloudHost/cloudHostHarness";

jest.setTimeout(180_000);

describe("MoleculeRevisions: which copy is at the molecule's revision", () => {
    test("a change in one copy leaves the other stale, until it is brought up to date", () => {
        const revisions = new MoleculeRevisions();
        const molecule = {};
        // Not in the worker yet, gemmi structure never read
        expect([revisions.isStale(molecule, "gemmi"), revisions.isStale(molecule, "worker")]).toEqual([true, false]);
        revisions.markCurrent(molecule, "gemmi");
        revisions.bind(2, molecule);
        expect([revisions.isStale(molecule, "gemmi"), revisions.isStale(molecule, "worker")]).toEqual([false, false]);

        expect(revisions.recordChange(molecule, "gemmi")).toBe(1);
        expect([revisions.isStale(molecule, "gemmi"), revisions.isStale(molecule, "worker")]).toEqual([false, true]);
        expect(revisions.workerStale()).toEqual([molecule]);
        revisions.markCurrent(molecule, "worker");
        expect(revisions.workerStale()).toEqual([]);

        revisions.changedInWorker([2]);
        expect(revisions.get(molecule)).toBe(2);
        expect([revisions.isStale(molecule, "gemmi"), revisions.isStale(molecule, "worker")]).toEqual([true, false]);
        // Read at revision 2
        revisions.markCurrent(molecule, "gemmi", 2);
        expect(revisions.isStale(molecule, "gemmi")).toBe(false);
    });

    test("a copy brought up to an older revision stays stale", () => {
        const revisions = new MoleculeRevisions();
        const molecule = {};
        revisions.bind(2, molecule);
        revisions.changedInWorker([2]);
        // The atoms were read at revision 1, and the worker changed them again meanwhile
        revisions.changedInWorker([2]);
        revisions.markCurrent(molecule, "gemmi", 1);
        expect(revisions.isStale(molecule, "gemmi")).toBe(true);
    });

    test("a molecule out of the worker is not waiting to be sent", () => {
        const revisions = new MoleculeRevisions();
        const molecule = {};
        revisions.markCurrent(molecule, "gemmi");
        revisions.bind(2, molecule);
        revisions.recordChange(molecule, "gemmi");
        revisions.unbind(molecule);
        expect(revisions.workerStale()).toEqual([]);
        expect(revisions.isStale(molecule, "worker")).toBe(false);
    });

    test("a change to a stale copy is reported: the other copy's change is lost", () => {
        const warn = jest.spyOn(console, "warn").mockImplementation(() => {});
        try {
            const revisions = new MoleculeRevisions();
            const molecule = {};
            revisions.markCurrent(molecule, "gemmi");
            revisions.bind(2, molecule);
            revisions.recordChange(molecule, "gemmi");
            expect(warn).not.toHaveBeenCalled();
            // The worker changed the atoms it had, which were not the edited ones
            revisions.changedInWorker([2]);
            expect(warn).toHaveBeenCalledTimes(1);
        } finally {
            warn.mockRestore();
        }
    });
});

describe("editing the gemmi structure, with the real Coot", () => {
    let cloud: CloudInstance;

    beforeAll(loadCootModules);
    beforeEach(async () => {
        cloud = await createCloudInstance();
    });
    afterEach(() => cloud.cleanup());

    const REPLACE = "replace_molecule_by_model_from_string";

    const loadModel = async (fileName = "5a3h.pdb") => {
        const [entry] = await cloud.instance.files.loadFiles({ url: jobUrl(fileName), filename: fileName }, "cloud");
        const molecule = cloud.instance.getMolecule(entry.uniqueID);
        if (molecule.gemmiStructureStale) await molecule.updateAtoms();
        await flush(50);
        return molecule;
    };

    const atomLines = (text: string) => text.split("\n").filter(line => line.startsWith("ATOM") || line.startsWith("HETATM"));
    const hetLines = (text: string) => text.split("\n").filter(line => line.startsWith("HETATM"));
    /** The atoms the worker has */
    const workerAtoms = async (molecule: MoorhenMolecule) => atomLines(await cloud.instance.workerCommand.molecule_to_PDB_string(molecule.molNo));
    /** The atoms the gemmi structure has, as it is (not read again) */
    const gemmiAtoms = (molecule: MoorhenMolecule) => atomLines(window.gemmiModule.get_pdb_string_from_gemmi_struct(molecule.gemmiStructure));

    /** An edit in place: no more ligands or waters */
    const removeLigandsAndWaters = (structure: any) => window.gemmiModule.remove_ligands_and_waters_structure(structure);
    /** An edit that makes another structure: only what the selection has */
    const keepOnly = (cid: string) => (structure: any) => {
        const selection = new window.gemmiModule.Selection(cid);
        const kept = window.gemmiModule.remove_non_selected_atoms(structure, selection);
        selection.delete();
        return kept;
    };

    test("an edit is the molecule's new revision, and the worker has it ahead of its next command", async () => {
        const molecule = await loadModel();
        const before = await workerAtoms(molecule);
        expect(hetLines(before.join("\n")).length).toBeGreaterThan(0);
        const mark = cloud.commandCentre.commands.length;

        await molecule.editStructureRecord(removeLigandsAndWaters);
        expect(molecule.revision).toBe(1);
        expect([molecule.gemmiStructureStale, molecule.workerCopyStale]).toEqual([false, true]);
        // Nothing sent for the edit itself
        expect(cloud.commandCentre.commandsSince(mark)).toEqual([]);

        // Any command: the structure goes first
        const after = await workerAtoms(molecule);
        expect(cloud.commandCentre.commandsSince(mark).slice(0, 2)).toEqual([REPLACE, "molecule_to_PDB_string"]);
        expect(hetLines(after.join("\n"))).toEqual([]);
        expect(after.length).toBe(before.length - hetLines(before.join("\n")).length);
        // The worker caught up: no new revision, and the gemmi structure is not read again
        expect(molecule.revision).toBe(1);
        expect([molecule.gemmiStructureStale, molecule.workerCopyStale]).toEqual([false, false]);
    });

    test("several edits in a row are one transfer", async () => {
        const molecule = await loadModel();
        const mark = cloud.commandCentre.commands.length;
        await molecule.editStructureRecord(removeLigandsAndWaters);
        await molecule.editStructureRecord(keepOnly("//A/1-100"));
        expect(molecule.revision).toBe(2);
        expect(cloud.commandCentre.commandsSince(mark)).toEqual([]);

        const after = await workerAtoms(molecule);
        expect(cloud.commandCentre.commandsSince(mark).filter(command => command === REPLACE)).toHaveLength(1);
        expect(after).toEqual(gemmiAtoms(molecule));
        expect(after.length).toBeGreaterThan(0);
        // The molecule's own lists follow the edit
        expect(molecule.ligands).toEqual([]);
    });

    test("an edit of the structure and then one in the worker are both there", async () => {
        const molecule = await loadModel();
        const residue = (await molecule.gemmiAtomsForCid("//A/10")).length;
        expect(residue).toBeGreaterThan(0);
        await molecule.editStructureRecord(removeLigandsAndWaters);
        await cloud.instance.workerCommand.delete_using_cid(molecule.molNo, "//A/10", "LITERAL");
        expect(molecule.revision).toBe(2);
        expect([molecule.gemmiStructureStale, molecule.workerCopyStale]).toEqual([true, false]);

        const worker = await workerAtoms(molecule);
        expect(hetLines(worker.join("\n"))).toEqual([]);
        expect(await molecule.gemmiAtomsForCid("//A/10")).toHaveLength(0);
        expect(gemmiAtoms(molecule)).toHaveLength(worker.length);
    });

    test("an edit in the worker and then one of the structure are both there: the structure is read first", async () => {
        const molecule = await loadModel();
        await cloud.instance.workerCommand.delete_using_cid(molecule.molNo, "//A/10", "LITERAL");
        expect(molecule.gemmiStructureStale).toBe(true);
        await molecule.editStructureRecord(removeLigandsAndWaters);
        expect(molecule.revision).toBe(2);

        const worker = await workerAtoms(molecule);
        expect(hetLines(worker.join("\n"))).toEqual([]);
        expect(worker.some(line => line.slice(21, 26) === "A  10")).toBe(false);
    });

    test("an edit waits for a worker command already queued, so neither change is lost", async () => {
        const molecule = await loadModel();
        const warn = jest.spyOn(console, "warn").mockImplementation(() => {});
        try {
            // Not awaited: still queued when the edit is asked for
            const deleted = cloud.instance.workerCommand.delete_using_cid(molecule.molNo, "//A/10", "LITERAL");
            await molecule.editStructureRecord(removeLigandsAndWaters);
            await deleted;
            const worker = await workerAtoms(molecule);
            expect(hetLines(worker.join("\n"))).toEqual([]);
            expect(worker.some(line => line.slice(21, 26) === "A  10")).toBe(false);
            expect(warn.mock.calls.filter(([message]) => String(message).includes("stale"))).toEqual([]);
        } finally {
            warn.mockRestore();
        }
    });

    test("reading the atoms again when the structure is the newer copy sends it first", async () => {
        const molecule = await loadModel();
        await molecule.editStructureRecord(removeLigandsAndWaters);
        const edited = gemmiAtoms(molecule).length;
        await molecule.updateAtoms();
        expect(gemmiAtoms(molecule)).toHaveLength(edited);
        expect([molecule.gemmiStructureStale, molecule.workerCopyStale]).toEqual([false, false]);
    });

    test("a redraw after an edit draws the edited atoms", async () => {
        const molecule = await loadModel();
        await molecule.editStructureRecord(keepOnly("//A/1-20"));
        const mark = cloud.commandCentre.commands.length;
        await molecule.redraw();
        const sent = cloud.commandCentre.commandsSince(mark);
        expect(sent[0]).toBe(REPLACE);
        expect(molecule.workerCopyStale).toBe(false);
        expect((await workerAtoms(molecule)).length).toBe(gemmiAtoms(molecule).length);
    });

    // ---- What the transfer keeps and costs ----

    test.each(["5a3h.pdb", "5a3h.mmcif"])("the transfer of an unchanged structure leaves the worker's atoms as they were (%s)", async fileName => {
        const molecule = await loadModel(fileName);
        const before = await workerAtoms(molecule);
        // Said to be edited: an edit that leaves the record as it was is not recorded (unchangedAtoms.test.ts)
        cloud.instance.moleculeRevisions.recordChange(molecule, "gemmi");
        expect(molecule.workerCopyStale).toBe(true);
        const after = await workerAtoms(molecule);
        expect(after).toEqual(before);
    });

    test("the transfer keeps the worker's extra restraints, and is not a step of the worker's undo", async () => {
        const molecule = await loadModel();
        const { workerCommand } = cloud.instance;
        await workerCommand.set_make_backups(true);
        const loaded = (await workerAtoms(molecule)).length;
        await workerCommand.delete_using_cid(molecule.molNo, "//A/10", "LITERAL");
        await molecule.generateSelfRestraints("//A/20-40", 4.2);
        const restraints = async () => JSON.stringify(await workerCommand.get_extra_restraints_mesh(molecule.molNo, 0)).length;
        const restraintsBefore = await restraints();
        expect(restraintsBefore).toBeGreaterThan(1000);

        await molecule.editStructureRecord(removeLigandsAndWaters);
        expect((await workerAtoms(molecule)).length).toBeLessThan(loaded);
        expect(await restraints()).toBe(restraintsBefore);

        // The worker's undo knows its own edits only: one undo goes back to before the deletion, over the edit of
        // the structure. Undoing an edit of the structure needs Moorhen's own history (undo-snapshots.md).
        await workerCommand.undo(molecule.molNo, { journal: false });
        expect((await workerAtoms(molecule)).length).toBe(loaded);
        // The undo is a change in the worker like another: the gemmi structure is read again
        expect([molecule.revision, molecule.gemmiStructureStale, molecule.workerCopyStale]).toEqual([3, true, false]);
    });

    // Not a check: prints what sending a structure costs here, for .roadmaps/worker-state.md decision 2
    test.each(["5a3h.pdb", "3j2w.pdb", "6owe.cif"])("what the transfer costs (%s)", async fileName => {
        const molecule = await loadModel(fileName);
        const atoms = (await workerAtoms(molecule)).length;
        // Said to be edited: an edit that leaves the record as it was is not recorded
        cloud.instance.moleculeRevisions.recordChange(molecule, "gemmi");
        const writeStart = performance.now();
        const text =
            molecule.coordsFormat === "mmcif"
                ? window.gemmiModule.get_mmcif_string_from_gemmi_struct(molecule.gemmiStructure)
                : window.gemmiModule.get_pdb_string_from_gemmi_struct(molecule.gemmiStructure);
        const write = performance.now() - writeStart;
        const sendStart = performance.now();
        await cloud.instance.workerCommand.get_number_of_atoms(molecule.molNo);
        const send = performance.now() - sendStart;
        console.info(`Structure transfer ${fileName}: ${atoms} atoms, ${(text.length / 1e6).toFixed(1)} MB as ${molecule.coordsFormat}, write ${write.toFixed(0)} ms, write + worker read ${send.toFixed(0)} ms`);
        expect(molecule.workerCopyStale).toBe(false);
    });
});

describe("when a copy cannot be given the other's atoms, or is given them late", () => {
    let cloud: CloudInstance;

    beforeAll(loadCootModules);
    beforeEach(async () => {
        cloud = await createCloudInstance();
    });
    afterEach(() => {
        jest.restoreAllMocks();
        return cloud.cleanup();
    });

    const loadModel = async (fileName = "5a3h.pdb") => {
        const [entry] = await cloud.instance.files.loadFiles({ url: jobUrl(fileName), filename: fileName }, "cloud");
        const molecule = cloud.instance.getMolecule(entry.uniqueID);
        if (molecule.gemmiStructureStale) await molecule.updateAtoms();
        await flush(50);
        return molecule;
    };
    const atomLines = (text: string) => text.split("\n").filter(line => line.startsWith("ATOM") || line.startsWith("HETATM"));
    const workerAtoms = async (molecule: MoorhenMolecule) => atomLines(await cloud.instance.workerCommand.molecule_to_PDB_string(molecule.molNo));
    const gemmiAtoms = (molecule: MoorhenMolecule) => atomLines(window.gemmiModule.get_pdb_string_from_gemmi_struct(molecule.gemmiStructure));
    const removeLigandsAndWaters = (structure: any) => window.gemmiModule.remove_ligands_and_waters_structure(structure);

    test("the worker refuses an edited structure: it is not said to have it, and is not sent it again until it changes", async () => {
        const molecule = await loadModel();
        const loaded = (await workerAtoms(molecule)).length;
        const error = jest.spyOn(console, "error").mockImplementation(() => {});
        const command = jest.spyOn(cloud.instance.workerCommand, "command");
        command.mockRejectedValueOnce(new CootCommandError("replace_molecule_by_model_from_string", "refused"));

        await molecule.editStructureRecord(removeLigandsAndWaters);
        // Any command: the structure is sent first, and refused
        expect((await workerAtoms(molecule)).length).toBe(loaded);
        await flush(50);
        expect(error.mock.calls.map(call => String(call[0])).join("\n")).toContain("could not read the edited structure");
        expect([molecule.gemmiStructureStale, molecule.workerCopyStale]).toEqual([false, true]);
        const sent = command.mock.calls.length;
        await workerAtoms(molecule);
        expect(command.mock.calls.length).toBe(sent);

        // The structure changes again: sent again, and taken
        await molecule.editStructureRecord(structure => {
            const selection = new window.gemmiModule.Selection("//A/1-100");
            const kept = window.gemmiModule.remove_non_selected_atoms(structure, selection);
            selection.delete();
            return kept;
        });
        expect(await workerAtoms(molecule)).toHaveLength(gemmiAtoms(molecule).length);
        expect(command.mock.calls.length).toBe(sent + 1);
        expect([molecule.gemmiStructureStale, molecule.workerCopyStale]).toEqual([false, false]);
    });

    test("an edit made while the worker's atoms are being read is not undone by them", async () => {
        const molecule = await loadModel();
        const before = gemmiAtoms(molecule).length;
        const fromBefore = await molecule.getAtoms();
        let release: (text: string) => void;
        jest.spyOn(molecule, "getAtoms").mockImplementationOnce(() => new Promise<string>(resolve => (release = resolve)));

        const reading = molecule.updateAtoms();
        await molecule.editStructureRecord(removeLigandsAndWaters);
        const edited = gemmiAtoms(molecule).length;
        expect(edited).toBeLessThan(before);
        // The atoms that were on their way arrive: they are from before the edit
        release(fromBefore);
        await reading;
        expect(gemmiAtoms(molecule)).toHaveLength(edited);
        expect([molecule.revision, molecule.gemmiStructureStale, molecule.workerCopyStale]).toEqual([1, false, true]);
        expect(await workerAtoms(molecule)).toHaveLength(edited);
    });

    test("gemmi cannot take the worker's atoms: the structure goes, and no file is written from the atoms of before", async () => {
        const molecule = await loadModel("5a3h.mmcif");
        const warn = jest.spyOn(console, "warn").mockImplementation(() => {});
        await cloud.instance.workerCommand.delete_using_cid(molecule.molNo, "//A/10", "LITERAL");
        jest.spyOn(window.gemmiModule, "replace_structure_record").mockImplementationOnce(() => {
            throw new Error("cannot");
        });
        await molecule.updateAtoms();
        expect(warn.mock.calls.map(call => String(call[0])).join("\n")).toContain("Issue parsing coordinates into Gemmi structure");
        expect(molecule.gemmiStructure).toBeNull();
        await expect(molecule.writeStructure()).rejects.toThrow(/no structure to write/);
        // A session or a backup has the worker's text, with the edit
        const forSession = await molecule.writeStructureForSession();
        expect(forSession.written).toBe(false);
        expect(forSession.text).toBe(await molecule.getAtoms());

        // The next change: read again, from the worker's text
        await cloud.instance.workerCommand.delete_using_cid(molecule.molNo, "//A/11", "LITERAL");
        await molecule.updateAtoms();
        expect(gemmiAtoms(molecule)).toHaveLength((await workerAtoms(molecule)).length);
        expect(await molecule.writeStructure()).toContain("_atom_site.");
    });

    test("a dictionary in a file that cannot be read does not stop its coordinates from being read", async () => {
        const warn = jest.spyOn(console, "warn").mockImplementation(() => {});
        jest.spyOn(MoorhenMolecule.prototype, "readDictionariesOfFile").mockRejectedValueOnce(new Error("not a dictionary"));
        const molecule = await loadModel("5a3h.mmcif");
        expect(molecule.molNo).toBeGreaterThanOrEqual(0);
        expect((await workerAtoms(molecule)).length).toBeGreaterThan(2000);
        expect(warn.mock.calls.map(call => String(call[0])).join("\n")).toContain("its coordinates are read without them");
    });

    test("a deleted molecule frees its structure and the document of its file", async () => {
        const molecule = await loadModel("5a3h.mmcif");
        const { gemmiStructure, gemmiDocument } = molecule;
        expect(gemmiDocument.isDeleted()).toBe(false);
        await molecule.delete();
        expect([gemmiStructure.isDeleted(), gemmiDocument.isDeleted()]).toEqual([true, true]);
        expect([molecule.gemmiStructure, molecule.gemmiDocument]).toEqual([null, null]);
    });
});
