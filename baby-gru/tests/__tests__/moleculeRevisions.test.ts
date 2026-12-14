/**
 * Molecule revisions (.roadmaps/worker-state.md, phase 1): a counter per molecule, kept by the instance and raised
 * each time the molecule's atoms change, which the molecule compares its gemmi structure against (`gemmiStructureStale`).
 * Worker commands raise it through the worker queue, which reports the molecules each command changes.
 *
 * The first two parts need no worker (the second uses a fake one the test replies for by hand); the third uses
 * the real Coot module.
 */
import { WorkerWrapper } from "@/InstanceManager/CommandCentre/WorkerWrapper";
import { CommandSquashedError } from "@/InstanceManager/CommandCentre/CootCommandError";
import type { WorkerResponse, cootCommandKwargs } from "@/InstanceManager/CommandCentre/MoorhenCommandCentre";
import { MoleculeRevisions } from "@/InstanceManager/MoleculeRevisions";
import { MoorhenMolecule } from "@/utils/MoorhenMolecule";
import { createCloudInstance, jobUrl, loadCootModules, readTestData, type CloudInstance } from "./cloudHost/cloudHostHarness";

jest.setTimeout(120_000);

describe("MoleculeRevisions", () => {
    test("counts the changes of each molecule on its own", () => {
        const revisions = new MoleculeRevisions();
        const [first, second] = [{}, {}];
        expect(revisions.get(first)).toBe(0);
        expect(revisions.recordChange(first, "worker")).toBe(1);
        expect(revisions.recordChange(first, "worker")).toBe(2);
        expect(revisions.recordChange(second, "worker")).toBe(1);
        expect([revisions.get(first), revisions.get(second)]).toEqual([2, 1]);
    });

    test("raises the molecule the worker's number belongs to", () => {
        const revisions = new MoleculeRevisions();
        const [first, second] = [{}, {}];
        revisions.bind(3, first);
        revisions.bind(4, second);
        // Once per molecule, however many commands of a list named it; a number no molecule has is ignored
        revisions.changedInWorker([3, 3, 7]);
        expect([revisions.get(first), revisions.get(second)]).toEqual([1, 0]);
    });

    test("a number the worker gives again belongs to the new molecule", () => {
        const revisions = new MoleculeRevisions();
        const [closed, reusing] = [{}, {}];
        revisions.bind(3, closed);
        revisions.changedInWorker([3]);
        revisions.bind(3, reusing);
        revisions.changedInWorker([3]);
        // The new molecule starts from 0, whatever happened to the one that had its number
        expect([revisions.get(closed), revisions.get(reusing)]).toEqual([1, 1]);
        // Unbinding the old one (its delete arriving late) leaves the number with the new one
        revisions.unbind(closed);
        revisions.changedInWorker([3]);
        expect(revisions.get(reusing)).toBe(2);
        revisions.unbind(reusing);
        revisions.changedInWorker([3]);
        expect(revisions.get(reusing)).toBe(2);
    });

    test("a molecule given another number is no longer raised under the old one", () => {
        const revisions = new MoleculeRevisions();
        const molecule = {};
        revisions.bind(3, molecule);
        revisions.bind(5, molecule);
        revisions.changedInWorker([3]);
        expect(revisions.get(molecule)).toBe(0);
        revisions.changedInWorker([5]);
        expect(revisions.get(molecule)).toBe(1);
    });
});

type SentCommand = { kwargs: cootCommandKwargs; reply: (result: unknown, status?: string) => void; finishJournal: () => void };

/**
 * A worker and command centre in one: `reply` is the worker's answer (the queue is told at once, as the command
 * centre does), `finishJournal` lets the command's promise resolve (the command centre journals in between).
 */
const makeWorker = (journals = false) => {
    const sent: SentCommand[] = [];
    const cootCommand = (kwargs: cootCommandKwargs, _doJournal?: boolean, onReplied?: () => void): Promise<WorkerResponse> =>
        new Promise(resolve => {
            let response: WorkerResponse;
            const finishJournal = () => resolve(response);
            sent.push({
                kwargs,
                reply: (result, status = "Completed") => {
                    response = { data: { result: { status, result } } } as WorkerResponse;
                    onReplied?.();
                    if (!journals) finishJournal();
                },
                finishJournal,
            });
        });
    const cootCommandList = (commandList: cootCommandKwargs[], _doJournal?: boolean, _asOneJob?: boolean, onReplied?: () => void) =>
        cootCommand({ command: "coot_command_list", commandList }, false, onReplied);
    return { wrapper: new WorkerWrapper({ cootCommand, cootCommandList }), sent };
};

/** Let the queue react to settled promises */
const flush = () => new Promise(resolve => setTimeout(resolve, 0));

/** The worker queue with what it reported: one entry per report, the numbers sorted */
const makeQueue = (journals = false) => {
    const { wrapper, sent } = makeWorker(journals);
    const reported: number[][] = [];
    wrapper.onMoleculesChanged = molNos => reported.push([...molNos].sort((a, b) => a - b));
    return { wrapper, sent, reported };
};

describe("the queue reports the molecules a command changes", () => {
    test("once the worker has replied", async () => {
        const { wrapper, sent, reported } = makeQueue();
        const flip = wrapper.flipPeptide_cid(3, "//A/10/C", "");
        await flush();
        // Sent, not replied to yet
        expect(reported).toEqual([]);
        sent[0].reply(1);
        await flip;
        expect(reported).toEqual([[3]]);

        // A command that only reads reports nothing
        const read = wrapper.molecule_to_PDB_string(3);
        await flush();
        sent[1].reply("ATOM");
        await read;
        expect(reported).toEqual([[3]]);
    });

    test("on the reply: before the command's journal entry is made and before the next command is sent", async () => {
        const { wrapper, sent, reported } = makeQueue(true);
        let settled = false;
        const flip = wrapper.flipPeptide_cid(3, "//A/10/C", "").then(() => (settled = true));
        const read = wrapper.molecule_to_PDB_string(3);
        await flush();
        expect(sent).toHaveLength(1);
        sent[0].reply(1);
        await flush();
        // Still journaling (a backup would be reading the molecule now): the change is already reported, and the
        // next command has gone to the worker
        expect(settled).toBe(false);
        expect(reported).toEqual([[3]]);
        expect(sent).toHaveLength(2);

        sent[0].finishJournal();
        await flip;
        // Once only, not again when the command's promise resolves
        expect(reported).toEqual([[3]]);
        sent[1].reply("ATOM");
        sent[1].finishJournal();
        await read;
    });

    test("of a command that failed too, but not of one that was squashed", async () => {
        const { wrapper, sent, reported } = makeQueue();
        const failing = wrapper.flipPeptide_cid(3, "//A/10/C", "");
        await flush();
        const squashed = wrapper.side_chain_180(5, "//A/10/CA", { squashKey: "test" });
        const latest = wrapper.side_chain_180(6, "//A/10/CA", { squashKey: "test" });
        await expect(squashed).rejects.toBeInstanceOf(CommandSquashedError);

        sent[0].reply({ message: "it threw" }, "Exception");
        await expect(failing).rejects.toThrow();
        // It may have changed atoms before it threw
        expect(reported).toEqual([[3]]);

        await flush();
        sent[1].reply(1);
        await latest;
        expect(reported).toEqual([[3], [6]]);
    });

    test("for a command list, the molecules of all its commands in one report", async () => {
        const { wrapper, sent, reported } = makeQueue();
        const list = wrapper.commandList([
            { command: "delete_using_cid", commandArgs: [1, "//A/10", "LITERAL"], returnType: "status", changesMolecules: [1] },
            { command: "get_number_of_atoms", commandArgs: [2], returnType: "int" },
            { command: "merge_molecules", commandArgs: [3, "1"], returnType: "status", changesMolecules: [3] },
            { command: "delete_using_cid", commandArgs: [1, "//A/11", "LITERAL"], returnType: "status", changesMolecules: [1] },
        ]);
        await flush();
        sent[0].reply(null);
        await list;
        expect(reported).toEqual([[1, 3]]);
    });

    test("for a command run through the generic `command` that names what it changes", async () => {
        const { wrapper, sent, reported } = makeQueue();
        const edit = wrapper.command({ command: "some_edit", commandArgs: [7], returnType: "status", changesMolecules: [7] });
        await flush();
        sent[0].reply(1);
        await edit;
        expect(reported).toEqual([[7]]);
    });
});

describe("a molecule and its revision", () => {
    let cloud: CloudInstance;

    beforeAll(loadCootModules);
    beforeEach(async () => {
        cloud = await createCloudInstance();
    });
    afterEach(() => cloud.cleanup());

    const loadModel = async () => {
        const [entry] = await cloud.instance.files.loadFiles({ url: jobUrl("5a3h.pdb"), filename: "5a3h.pdb" }, "cloud");
        const molecule = cloud.instance.getMolecule(entry.uniqueID);
        if (molecule.gemmiStructureStale) await molecule.updateAtoms();
        return molecule;
    };

    /** Where the gemmi structure has an atom */
    const position = async (molecule: MoorhenMolecule, cid: string) => {
        const [atom] = await molecule.gemmiAtomsForCid(cid);
        return [atom.x, atom.y, atom.z];
    };

    test("a command that changes its atoms makes its gemmi structure out of date; reading the atoms brings it back", async () => {
        const molecule = await loadModel();
        const { workerCommand } = cloud.instance;
        expect(molecule.gemmiStructureStale).toBe(false);
        // As loaded
        expect(molecule.revision).toBe(0);
        const oxygen = await position(molecule, "//A/100/O");

        // Only reads
        await workerCommand.get_number_of_atoms(molecule.molNo);
        expect(molecule.revision).toBe(0);
        expect(molecule.gemmiStructureStale).toBe(false);

        // Nothing but the command: no markAtomsChanged
        await workerCommand.flipPeptide_cid(molecule.molNo, "//A/100/C", "");
        expect(molecule.revision).toBe(1);
        expect(molecule.gemmiStructureStale).toBe(true);

        // gemmiAtomsForCid reads the atoms again when the structure is out of date
        const flipped = await position(molecule, "//A/100/O");
        expect(molecule.gemmiStructureStale).toBe(false);
        expect(Math.hypot(...flipped.map((value, i) => value - oxygen[i]))).toBeGreaterThan(1);
    });

    test("the molecule's own editing methods need no markAtomsChanged", async () => {
        const molecule = await loadModel();
        const count = (await molecule.gemmiAtomsForCid("//A/10")).length;
        expect(count).toBeGreaterThan(0);
        await molecule.deleteCid("//A/10", false);
        expect(molecule.gemmiStructureStale).toBe(true);
        expect(await molecule.gemmiAtomsForCid("//A/10")).toHaveLength(0);
    });

    test("markAtomsChanged raises the revision, for atoms changed without the queue knowing", async () => {
        const molecule = await loadModel();
        expect(molecule.markAtomsChanged()).toBe(1);
        expect(molecule.revision).toBe(1);
        expect(molecule.gemmiStructureStale).toBe(true);
        molecule.markGemmiStructureCurrent();
        expect(molecule.gemmiStructureStale).toBe(false);
        expect(molecule.revision).toBe(1);
    });

    test("a change that comes while the atoms are being read leaves the molecule out of date", async () => {
        const molecule = await loadModel();
        const { workerCommand } = cloud.instance;
        const nitrogen = await position(molecule, "//A/100/N");
        molecule.markAtomsChanged();

        // The read is queued first, so it gets the atoms as they are before the move
        const read = molecule.updateAtoms();
        const move = workerCommand.move_molecule_to_new_centre(molecule.molNo, 100, 100, 100);
        await Promise.all([read, move]);
        expect(molecule.gemmiStructureStale).toBe(true);

        const moved = await position(molecule, "//A/100/N");
        expect(Math.hypot(...moved.map((value, i) => value - nitrogen[i]))).toBeGreaterThan(10);
        expect(molecule.gemmiStructureStale).toBe(false);
    });

    test("each molecule has its own count", async () => {
        const first = await loadModel();
        const second = await loadModel();
        const { workerCommand } = cloud.instance;
        await workerCommand.side_chain_180(first.molNo, "//A/100/CA");
        await workerCommand.side_chain_180(first.molNo, "//A/100/CA");
        await workerCommand.side_chain_180(second.molNo, "//A/100/CA");
        expect([first.revision, second.revision]).toEqual([2, 1]);
        expect([first.gemmiStructureStale, second.gemmiStructureStale]).toEqual([true, true]);
    });

    test("temporary molecules are counted too, and a deleted molecule's number passes to the next one", async () => {
        const model = await loadModel();
        const { workerCommand } = cloud.instance;
        // A fragment is not in the molecule list
        const fragment = await model.copyFragmentUsingCid("//A/100", false);
        await fragment.updateAtoms();
        await workerCommand.side_chain_180(fragment.molNo, "//A/100/CA");
        expect([fragment.revision, fragment.gemmiStructureStale]).toEqual([1, true]);
        expect(model.revision).toBe(0);
        const molNo = fragment.molNo;
        await fragment.delete(true);

        // The worker gives its number to the next molecule, which starts from 0
        const next = await model.copyFragmentUsingCid("//A/100", false);
        expect(next.molNo).toBe(molNo);
        expect(next.revision).toBe(0);
        await workerCommand.side_chain_180(next.molNo, "//A/100/CA");
        expect([next.revision, fragment.revision]).toEqual([1, 1]);
        await next.delete(true);
    });

    test("a structure parsed before the worker numbers the molecule stays up to date when it does", async () => {
        const model = await loadModel();
        const parsed = new MoorhenMolecule(cloud.instance);
        expect(parsed.gemmiStructureStale).toBe(true);
        await parsed.updateGemmiStructure(readTestData("5a3h.pdb") as string);
        parsed.markGemmiStructureCurrent();
        const copy = await model.copyFragmentUsingCid("//A", false);
        const molNo = copy.molNo;
        await copy.delete(true);
        parsed.molNo = (await cloud.instance.workerCommand.read_coords_string(readTestData("5a3h.pdb") as string, "parsed")).first;
        expect(parsed.molNo).toBe(molNo);
        expect([parsed.revision, parsed.gemmiStructureStale]).toEqual([0, false]);
        await cloud.instance.workerCommand.side_chain_180(parsed.molNo, "//A/100/CA");
        expect([parsed.revision, parsed.gemmiStructureStale]).toEqual([1, true]);
        await parsed.delete();
    });
});
