/**
 * Drawing a molecule representation, latest wins (LatestRun): a redraw started while an older one still waits for
 * its mesh replaces that mesh request in the worker queue, the worker computes the mesh once, and both callers
 * resume once it is built. A combined representation (a residue environment) reads two different meshes in one draw,
 * one after the other: they share the representation's key but never squash each other.
 *
 * `send` is a fake worker whose replies the test gives by hand (as in workerWrapper.test.ts).
 */
import { afterAll, beforeAll, describe, expect, test } from "@jest/globals";
import { WorkerWrapper } from "../../src/InstanceManager/CommandCentre/WorkerWrapper";
import type { WorkerResponse, cootCommandKwargs } from "../../src/InstanceManager/CommandCentre/MoorhenCommandCentre";
import { MoleculeRepresentation } from "../../src/utils/Representation/MoorhenMoleculeRepresentation";
import { bondsSettings } from "../../src/utils/bonds/moorhenBonds";

type SentCommand = { kwargs: cootCommandKwargs; reply: (result: unknown) => void };

const flush = () => new Promise(resolve => setTimeout(resolve, 0));

/** A representation over a fake worker, with what touches WebGL and the store stubbed out; records what it builds */
const setUp = (style: "CBs" | "residue_environment", cid: string) => {
    const sent: SentCommand[] = [];
    const send = (kwargs: cootCommandKwargs): Promise<WorkerResponse> =>
        new Promise(resolve => {
            sent.push({ kwargs, reply: result => resolve({ data: { result: { status: "Completed", result } } } as WorkerResponse) });
        });
    const workerCommand = new WorkerWrapper(send);
    const representation = new MoleculeRepresentation(style, cid, null as never);
    const built: unknown[][] = [];
    representation.parentMolecule = {
        molNo: 0,
        moorhenInstance: { workerCommand },
        store: { getState: () => ({ sceneSettings: { drawMissingLoops: false } }) },
        isDarkBackground: false,
        excludedSelections: [],
        defaultResidueEnvironmentOptions: { adaptiveDist: 8 },
        gemmiAtomsForCid: async () => [],
        getNeighborResiduesCids: async () => ["//A/10"],
        isValidSelection: async () => true,
    } as never;
    representation.useDefaultBondOptions = false;
    representation.applyColourRules = async () => {};
    representation.deleteBuffers = () => {};
    representation.setAtomBuffers = () => {};
    representation.buildBuffers = (objects => {
        built.push(objects.map(object => (object as { mesh?: string }).mesh));
        representation.buffers = [];
    }) as typeof representation.buildBuffers;
    return { representation, workerCommand, sent, built };
};

describe("a molecule representation drawn again before its last draw is done", () => {
    // Coot's bonds: these script the worker's replies to its mesh commands (Moorhen's own bonds ask for a topology,
    // and are run against the worker in sliderDrag.test.js)
    const ownBonds = bondsSettings.enabled;
    beforeAll(() => { bondsSettings.enabled = false; });
    afterAll(() => { bondsSettings.enabled = ownBonds; });

    test("the worker computes the mesh once, for the latest draw, and both callers resume after it is built", async () => {
        const { representation, workerCommand, sent, built } = setUp("CBs", "//A/1");
        // Something else is running, so the meshes wait in the queue
        const blocker = workerCommand.get_number_of_atoms(0);
        await flush();

        const order: string[] = [];
        const first = representation.redraw().then(() => order.push(`first resumed, ${built.length} built`));
        await flush();
        representation.cid = "//A/2";
        const second = representation.redraw().then(() => order.push(`second resumed, ${built.length} built`));
        await flush();

        sent[0].reply(100);
        await blocker;
        await flush();
        // The first draw's mesh was replaced by the second's
        expect(sent.map(command => command.kwargs.command)).toEqual(["get_number_of_atoms", "get_bonds_mesh_for_selection_instanced"]);
        expect(sent[1].kwargs.commandArgs[1]).toBe("//A/2");
        sent[1].reply({ mesh: "A/2" });

        await Promise.all([first, second]);
        expect(built).toEqual([["A/2"]]);
        expect(order).toEqual(["second resumed, 1 built", "first resumed, 1 built"]);
    });

    test("a residue environment reads its focus and background meshes one after the other, neither squashing the other", async () => {
        const { representation, sent, built } = setUp("residue_environment", "//A/10");
        // Its environment distances are not what this is about
        representation.getEnvironmentBuffers = async () => [];
        representation.residueEnvironmentOptions.focusRepresentation = "CBs";
        representation.residueEnvironmentOptions.backgroundRepresentation = "CAs";
        const drawn = representation.redraw();

        const replyToNext = async (result: unknown) => {
            await flush();
            sent[sent.length - 1].reply(result);
        };
        await replyToNext({ mesh: "focus" }); // the focus bonds
        await replyToNext(null); // add_to_non_drawn_bonds for the focus residue
        await replyToNext({ mesh: "background" }); // the background
        await replyToNext(null); // clear_non_drawn_bonds
        await drawn;

        expect(sent.map(command => command.kwargs.command)).toEqual([
            "get_bonds_mesh_for_selection_instanced", "add_to_non_drawn_bonds", "get_bonds_mesh_instanced", "clear_non_drawn_bonds",
        ]);
        expect(built).toEqual([["focus", "background"]]);
    });
});
