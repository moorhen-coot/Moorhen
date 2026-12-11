/**
 * Molecule-changed callbacks (instance.newMoleculeChangedCallback): fired by the instance itself once a change to
 * the atoms of one of its molecules is resolved, which is when its gemmi structure and the worker both hold the new
 * atoms (MoleculeRevisions.onChangeResolved, .roadmaps/worker-state.md), whatever changed them. What listens draws
 * the molecule again from both. Nothing that changes a molecule calls instance.triggerMoleculeChanged for it, and
 * nothing has to read or draw the molecule for the change to be resolved: the instance brings the copy that is
 * behind up to date (MoorhenInstance.catchUp).
 */
import { CootCommandError } from "@/InstanceManager/CommandCentre/CootCommandError";
import { MoleculeRevisions } from "@/InstanceManager/MoleculeRevisions";
import type { MoorhenMolecule } from "@/utils/MoorhenMolecule";
import { createCloudInstance, createFakeHost, flush, jobUrl, loadCootModules, readTestData, type CloudInstance } from "./cloudHost/cloudHostHarness";

jest.setTimeout(180_000);

describe("MoleculeRevisions.onChangeResolved", () => {
    /** A molecule the worker has, with its gemmi structure read: as loaded */
    const watched = (inWorker = true) => {
        const revisions = new MoleculeRevisions();
        const told: [object, number][] = [];
        revisions.onChangeResolved = (molecule, revision) => told.push([molecule, revision]);
        const molecule = {};
        if (inWorker) revisions.bind(3, molecule);
        revisions.markCurrent(molecule, "gemmi");
        return { revisions, told, molecule };
    };

    test("not for the atoms a molecule is made with", () => {
        expect(watched().told).toEqual([]);
    });

    test("a change in the worker: once the gemmi structure has been read again, and once only", () => {
        const { revisions, told, molecule } = watched();
        revisions.changedInWorker([3]);
        revisions.changedInWorker([3]);
        expect(told).toEqual([]);
        // Read while the second change was on its way: still behind
        revisions.markCurrent(molecule, "gemmi", 1);
        expect(told).toEqual([]);
        revisions.markCurrent(molecule, "gemmi", 2);
        expect(told).toEqual([[molecule, 2]]);
        revisions.markCurrent(molecule, "gemmi", 2);
        revisions.markCurrent(molecule, "worker");
        expect(told).toHaveLength(1);
    });

    test("an edit of the gemmi structure: not until the worker was sent it and has answered", () => {
        const { revisions, told, molecule } = watched();
        revisions.recordChange(molecule, "gemmi");
        expect(told).toEqual([]);
        revisions.sentToWorker(molecule, 1);
        // Its copy counts as current for what is queued behind, and the change is not resolved
        expect(revisions.isStale(molecule, "worker")).toBe(false);
        expect(told).toEqual([]);
        revisions.workerAnswered(molecule, 1);
        expect(told).toEqual([[molecule, 1]]);
        revisions.workerAnswered(molecule, 1);
        expect(told).toHaveLength(1);
    });

    test("an edit the worker refused is not resolved; the next one it takes is", () => {
        const { revisions, told, molecule } = watched();
        revisions.recordChange(molecule, "gemmi");
        revisions.sentToWorker(molecule, 1);
        revisions.markCurrent(molecule, "worker", 0);
        revisions.workerAnswered(molecule, 1);
        expect(told).toEqual([]);
        revisions.recordChange(molecule, "gemmi");
        revisions.sentToWorker(molecule, 2);
        revisions.workerAnswered(molecule, 2);
        expect(told).toEqual([[molecule, 2]]);
    });

    test("an edit of a structure the worker does not have: at once", () => {
        const { revisions, told, molecule } = watched(false);
        revisions.recordChange(molecule, "gemmi");
        expect(told).toEqual([[molecule, 1]]);
    });

    test("a structure sent while the worker changes the atoms again: told of the last change, once read", () => {
        const { revisions, told, molecule } = watched();
        revisions.recordChange(molecule, "gemmi");
        revisions.sentToWorker(molecule, 1);
        // A command queued behind it changed the atoms before the answer was handled
        revisions.changedInWorker([3]);
        revisions.workerAnswered(molecule, 1);
        expect(told).toEqual([]);
        revisions.markCurrent(molecule, "gemmi", 2);
        expect(told).toEqual([[molecule, 2]]);
    });

    test("a change that leaves a copy behind is announced, for the instance to see to it", () => {
        const { revisions, molecule } = watched();
        const behind: number[] = [];
        revisions.onChangeUnresolved = (_changed, revision) => behind.push(revision);
        revisions.changedInWorker([3]);
        revisions.markCurrent(molecule, "gemmi");
        revisions.recordChange(molecule, "gemmi");
        expect(behind).toEqual([1, 2]);
        // Not a structure the worker does not have: nothing is behind
        const alone = watched(false);
        alone.revisions.onChangeUnresolved = (_changed, revision) => behind.push(revision);
        alone.revisions.recordChange(alone.molecule, "gemmi");
        expect(behind).toEqual([1, 2]);
    });

    test("what is told may read the molecule: neither copy is stale", () => {
        const { revisions, molecule } = watched();
        const stale: boolean[][] = [];
        revisions.onChangeResolved = changed => stale.push([revisions.isStale(changed, "gemmi"), revisions.isStale(changed, "worker")]);
        revisions.changedInWorker([3]);
        revisions.markCurrent(molecule, "gemmi");
        revisions.recordChange(molecule, "gemmi");
        revisions.sentToWorker(molecule);
        revisions.workerAnswered(molecule, 2);
        expect(stale).toEqual([
            [false, false],
            [false, false],
        ]);
    });
});

describe("the instance tells its listeners", () => {
    let cloud: CloudInstance;
    let changed: string[];

    beforeAll(loadCootModules);
    beforeEach(async () => {
        cloud = await createCloudInstance();
        changed = [];
        cloud.instance.newMoleculeChangedCallback(uid => changed.push(uid));
    });
    afterEach(() => {
        jest.restoreAllMocks();
        return cloud.cleanup();
    });

    const load = async (fileName = "5a3h.mmcif"): Promise<MoorhenMolecule> => {
        const [entry] = await cloud.instance.files.loadFiles({ url: jobUrl(fileName), filename: fileName }, "cloud");
        await flush(50);
        const molecule = cloud.instance.getMolecule(entry.uniqueID);
        if (molecule.gemmiStructureStale) await molecule.updateAtoms();
        return molecule;
    };

    const residuesOfChainA = (molecule: MoorhenMolecule) => molecule.sequences.find(sequence => sequence.chain === "A").sequence.length;

    test("not of a molecule being loaded", async () => {
        const molecule = await load();
        await molecule.redraw();
        expect(changed).toEqual([]);
    });

    test("of a worker command that changed atoms, with nothing reading or drawing the molecule after it", async () => {
        const molecule = await load();
        const before = residuesOfChainA(molecule);
        await cloud.instance.workerCommand.delete_using_cid(molecule.molNo, "//A/10", "LITERAL");
        // Not yet: the gemmi structure does not have the atoms
        expect(changed).toEqual([]);
        await cloud.instance.whenMoleculesResolved();
        expect(changed).toEqual([molecule.uniqueId]);
        expect([molecule.gemmiStructureStale, molecule.workerCopyStale]).toEqual([false, false]);
        expect(residuesOfChainA(molecule)).toBe(before - 1);
        // Nothing left to resolve
        await cloud.instance.whenMoleculesResolved();
        await flush(50);
        expect(changed).toHaveLength(1);
    });

    test("commands awaited one after the other are caught up with once, after the last", async () => {
        const molecule = await load();
        const updateAtoms = jest.spyOn(molecule, "updateAtoms");
        await cloud.instance.workerCommand.delete_using_cid(molecule.molNo, "//A/10", "LITERAL");
        await cloud.instance.workerCommand.flipPeptide_cid(molecule.molNo, "//A/100/C", "");
        await cloud.instance.workerCommand.delete_using_cid(molecule.molNo, "//A/11", "LITERAL");
        expect(updateAtoms).not.toHaveBeenCalled();
        await cloud.instance.whenMoleculesResolved();
        expect(updateAtoms).toHaveBeenCalledTimes(1);
        expect(changed).toEqual([molecule.uniqueId]);
    });

    test("a caller that draws the molecule itself has done the work: the atoms are read once", async () => {
        const molecule = await load();
        const getAtoms = jest.spyOn(molecule, "getAtoms");
        await molecule.deleteCid("//A/10", true);
        await cloud.instance.whenMoleculesResolved();
        await flush(50);
        expect(getAtoms).toHaveBeenCalledTimes(1);
        expect(changed).toEqual([molecule.uniqueId]);
    });

    test("of a worker command that changed atoms: once the molecule is read again, with what it then holds", async () => {
        const molecule = await load();
        const before = residuesOfChainA(molecule);
        const seen: number[] = [];
        cloud.instance.newMoleculeChangedCallback(() => seen.push(molecule.gemmiStructureStale ? -1 : residuesOfChainA(molecule)), molecule.uniqueId);

        // No call site says anything: the command alone
        await cloud.instance.workerCommand.delete_using_cid(molecule.molNo, "//A/10", "LITERAL");
        // The main thread has nothing new to show yet
        expect(changed).toEqual([]);
        await molecule.redraw();
        expect(changed).toEqual([molecule.uniqueId]);
        expect(seen).toEqual([before - 1]);

        // Read or drawn again with no change in between: nothing to tell
        await molecule.redraw();
        await molecule.updateAtoms();
        expect(changed).toHaveLength(1);
    });

    test("of several commands before the molecule is read again: once", async () => {
        const molecule = await load();
        await cloud.instance.workerCommand.delete_using_cid(molecule.molNo, "//A/10", "LITERAL");
        await cloud.instance.workerCommand.flipPeptide_cid(molecule.molNo, "//A/100/C", "");
        await molecule.redraw();
        expect(changed).toEqual([molecule.uniqueId]);
    });

    test("of the molecule's own editing methods, undo included", async () => {
        const molecule = await load();
        await molecule.deleteCid("//A/10", true);
        expect(changed).toHaveLength(1);
        await molecule.undo();
        expect(changed).toEqual([molecule.uniqueId, molecule.uniqueId]);
    });

    const removeLigandsAndWaters = (record: any) => window.gemmiModule.remove_ligands_and_waters_structure(record);

    test("of an edit of the structure record: once the worker has it too, which the instance sees to", async () => {
        const molecule = await load();
        const order: string[] = [];
        const { workerCommand } = cloud.instance;
        const command = workerCommand.command.bind(workerCommand);
        jest.spyOn(workerCommand, "command").mockImplementation(async (kwargs: any) => {
            const reply = await command(kwargs);
            if (kwargs.command === "replace_molecule_by_model_from_string") order.push("the worker answered");
            return reply;
        });
        cloud.instance.newMoleculeChangedCallback(() => order.push(`told, worker copy stale: ${molecule.workerCopyStale}`));

        await molecule.editStructureRecord(removeLigandsAndWaters);
        // The worker has not been given the structure
        expect(molecule.workerCopyStale).toBe(true);
        expect(changed).toEqual([]);
        // No command, no redraw
        await cloud.instance.whenMoleculesResolved();
        expect(changed).toEqual([molecule.uniqueId]);
        expect(order).toEqual(["the worker answered", "told, worker copy stale: false"]);
        expect(molecule.ligands).toEqual([]);
    });

    test("several edits of the structure record in a row cost one transfer, and are told as one", async () => {
        const molecule = await load();
        const command = jest.spyOn(cloud.instance.workerCommand, "command");
        const keepOnly = (cid: string) => (record: any) => {
            const selection = new window.gemmiModule.Selection(cid);
            const kept = window.gemmiModule.remove_non_selected_atoms(record, selection);
            selection.delete();
            return kept;
        };
        await molecule.editStructureRecord(removeLigandsAndWaters);
        await molecule.editStructureRecord(keepOnly("//A/1-200"));
        await molecule.editStructureRecord(keepOnly("//A/1-100"));
        expect(molecule.revision).toBe(3);
        await cloud.instance.whenMoleculesResolved();
        expect(command.mock.calls.filter(([kwargs]) => (kwargs as any).command === "replace_molecule_by_model_from_string")).toHaveLength(1);
        expect(changed).toEqual([molecule.uniqueId]);
    });

    test("of an edit of the structure record followed by a worker command", async () => {
        const molecule = await load();
        const atoms = await cloud.instance.workerCommand.get_number_of_atoms(molecule.molNo);
        await molecule.editStructureRecord(removeLigandsAndWaters);
        expect(changed).toEqual([]);
        // Any command: the structure is sent ahead of it
        expect(await cloud.instance.workerCommand.get_number_of_atoms(molecule.molNo)).toBeLessThan(atoms);
        await flush();
        expect(changed).toEqual([molecule.uniqueId]);
    });

    test("not of an edit the worker refused: the two copies differ", async () => {
        const molecule = await load();
        const error = jest.spyOn(console, "error").mockImplementation(() => {});
        jest.spyOn(cloud.instance.workerCommand, "command").mockRejectedValueOnce(
            new CootCommandError("replace_molecule_by_model_from_string", "refused")
        );
        await molecule.editStructureRecord(removeLigandsAndWaters);
        await cloud.instance.whenMoleculesResolved();
        await flush(50);
        expect(error.mock.calls.map(call => String(call[0])).join("\n")).toContain("could not read the edited structure");
        expect(molecule.workerCopyStale).toBe(true);
        expect(changed).toEqual([]);
    });

    test("of files.replace: once", async () => {
        const molecule = await load();
        await cloud.instance.files.replace(molecule.uniqueId, readTestData("5a3h_no_ligand.pdb") as string);
        expect(changed).toEqual([molecule.uniqueId]);
    });

    test("of files.replace when journalling it makes a backup, which reads the molecule before the replace is over", async () => {
        const host = createFakeHost();
        const backedUp = await createCloudInstance({ backupStorage: host.backupStorage, modificationCountBackupThreshold: 1 });
        try {
            const [entry] = await backedUp.instance.files.loadFiles({ url: jobUrl("5a3h_no_ligand.pdb"), filename: "5a3h_no_ligand.pdb" }, "cloud");
            await flush(50);
            const molecule = backedUp.instance.getMolecule(entry.uniqueID);
            const told: string[] = [];
            backedUp.instance.newMoleculeChangedCallback(uid => told.push(uid));
            const updateAtoms = jest.spyOn(molecule, "updateAtoms");
            const saved = host.backups.size;

            // A file whose atoms the worker gives back exactly as gemmi read them (unchangedAtoms.test.ts): the
            // backup's read finds the new structure and the worker's atoms the same, which is no reason not to tell
            await backedUp.instance.files.replace(molecule.uniqueId, readTestData("5a3h.pdb") as string);
            // The case this is about: a backup was written, and it read the atoms back from the worker
            expect(host.backups.size).toBeGreaterThan(saved);
            expect(updateAtoms).toHaveBeenCalled();
            expect(told).toEqual([molecule.uniqueId]);
            expect(molecule.ligands.map(ligand => ligand.resName)).toContain("BGC");
        } finally {
            await backedUp.cleanup();
        }
    });

    test("files.replace while the atoms of the old file are being read: they are not put into the new one", async () => {
        const molecule = await load();
        const oldAtoms = await molecule.getAtoms();
        let release: (text: string) => void;
        jest.spyOn(molecule, "getAtoms").mockImplementationOnce(() => new Promise<string>(resolve => (release = resolve)));
        // A read of the atoms that is on its way when the file is exchanged
        await cloud.instance.workerCommand.delete_using_cid(molecule.molNo, "//A/10", "LITERAL");
        const reading = molecule.updateAtoms();
        await flush();

        // The old atoms arrive while the worker is being given the new file: the structure is the new one
        // already, and the molecule's revision still the old one
        const { workerCommand } = cloud.instance;
        const replace = workerCommand.replace_molecule_by_model_from_string.bind(workerCommand);
        jest.spyOn(workerCommand, "replace_molecule_by_model_from_string").mockImplementationOnce(async (...args: Parameters<typeof replace>) => {
            release(oldAtoms);
            await reading;
            return replace(...args);
        });
        await cloud.instance.files.replace(molecule.uniqueId, readTestData("5a3h_no_ligand.pdb") as string);
        await cloud.instance.whenMoleculesResolved();
        expect(molecule.gemmiStructureStale).toBe(false);
        expect(molecule.ligands.map(ligand => ligand.resName)).not.toContain("BGC");
        expect(await molecule.gemmiAtomsForCid("//B")).toHaveLength(0);
        // And the file is the new one, not an edited one
        expect(await molecule.writeStructure()).not.toContain("Moorhen");
    });

    test("after files.replace, what the worker says of the atoms is asked again: glycans, missing dictionaries", async () => {
        const fresh = await load("5a3h.pdb");
        const freshRecord = () => cloud.instance.store.getState().molecules.moleculeRecords[fresh.uniqueId];
        await flush(100);
        const molecule = await load("5a3h_no_ligand.pdb");
        const record = () => cloud.instance.store.getState().molecules.moleculeRecords[molecule.uniqueId];
        await flush(100);
        // The two files differ in what is asked of the worker
        expect([molecule.hasGlycans, record().missingDictionaries]).not.toEqual([fresh.hasGlycans, freshRecord().missingDictionaries]);

        await cloud.instance.files.replace(molecule.uniqueId, readTestData("5a3h.pdb") as string);
        await flush(100);
        expect(molecule.hasGlycans).toBe(fresh.hasGlycans);
        expect(record().missingDictionaries).toEqual(freshRecord().missingDictionaries);
    });

    test("not of files.replace the worker refused, the molecule being put back as it was", async () => {
        const molecule = await load();
        jest.spyOn(cloud.instance.workerCommand, "replace_molecule_by_model_from_string").mockRejectedValueOnce(
            new CootCommandError("replace_molecule_by_model_from_string", "refused")
        );
        await expect(cloud.instance.files.replace(molecule.uniqueId, readTestData("7avk.cif") as string)).rejects.toThrow(/refused/);
        expect(changed).toEqual([]);
    });

    test("only those who listen to that molecule", async () => {
        const [first, second] = [await load(), await load("5a3h.pdb")];
        const told: string[] = [];
        cloud.instance.newMoleculeChangedCallback(uid => told.push(`first: ${uid}`), first.uniqueId);
        cloud.instance.newMoleculeChangedCallback(uid => told.push(`second: ${uid}`), second.uniqueId);
        await second.deleteCid("//A/10", true);
        expect(told).toEqual([`second: ${second.uniqueId}`]);
    });

    test("not of a molecule made on the side, which is not one of the instance's", async () => {
        const molecule = await load();
        const fragment = (await molecule.copyFragmentUsingCid("//A/10-14", false)) as MoorhenMolecule;
        await fragment.updateAtoms();
        await cloud.instance.workerCommand.delete_using_cid(fragment.molNo, "//A/12", "LITERAL");
        expect(fragment.gemmiStructureStale).toBe(true);
        await fragment.updateAtoms();
        expect(fragment.gemmiStructureStale).toBe(false);
        expect(changed).toEqual([]);
        await fragment.delete(true);
    });

    test("a listener that throws stops neither the update of the molecule nor the other listeners", async () => {
        const molecule = await load();
        const error = jest.spyOn(console, "error").mockImplementation(() => {});
        try {
            // Registered after the one of beforeEach, and before a third
            cloud.instance.newMoleculeChangedCallback(() => {
                throw new Error("listener broke");
            });
            const later: string[] = [];
            cloud.instance.newMoleculeChangedCallback(uid => later.push(uid));
            await molecule.deleteCid("//A/10", true);
            expect(molecule.gemmiStructureStale).toBe(false);
            expect(later).toEqual([molecule.uniqueId]);
            expect(error).toHaveBeenCalledWith(expect.stringContaining("molecule-changed callback failed"), expect.any(Error));
        } finally {
            error.mockRestore();
        }
    });
});
