/**
 * What a saved session brings back of the worker's state (.roadmaps/worker-state.md, phase 0).
 *
 * A model and its maps are loaded, edited and given settings; the session is saved and restored into a fresh
 * instance (its own Coot); then the same questions are asked of both workers. A question whose answers differ is
 * something the worker held that Moorhen had no record of.
 *
 * KNOWN_LOST lists those. The test fails when the list is wrong either way: something newly lost is a regression,
 * and something no longer lost comes off the list (and off the roadmap's table).
 *
 * The settings are given to the worker directly. The two "use restraints" switches also have a store field
 * (refinementSettings), but a session does not keep it either.
 *
 * Not asked yet: updating maps and their R-factor history, the rotamer a residue was left on, the LSQ matches,
 * M2T parameters.
 */
import { moorhensession } from "@/protobuf/MoorhenSession";
import { MoorhenTimeCapsule } from "@/utils/MoorhenTimeCapsule";
import type { MoorhenInstance } from "@/InstanceManager";
import { createCloudInstance, flush, jobUrl, loadCootModules, readTestData, type CloudInstance } from "./cloudHost/cloudHostHarness";

jest.setTimeout(300_000);

/** What a session does not restore today: names of the questions below, with the roadmap phase that should */
const KNOWN_LOST: Record<string, string> = {
    "rama restraints weight": "phase 2",
    "torsion restraints weight": "phase 2",
    "use rama restraints": "phase 2",
    "use torsion restraints": "phase 2",
    "Geman-McClure alpha": "phase 2",
    "map weight": "phase 2",
    "extra restraints": "phase 6",
};

let first: CloudInstance;
let second: CloudInstance;

beforeAll(loadCootModules);
afterEach(async () => {
    await first?.cleanup();
    await second?.cleanup();
});

const atomLines = (pdb: string) => pdb.split("\n").filter(line => line.startsWith("ATOM") || line.startsWith("HETATM"));
const rounded = (value: number, digits = 3) => Number(value.toFixed(digits));

/**
 * The questions, in order: those that change the worker (a refinement) come last. Each answer is plain
 * data, compared with toEqual.
 */
const questions: [name: string, ask: (instance: MoorhenInstance) => Promise<unknown>][] = [
    ["molecules", async instance => instance.getMoleculeList().map(molecule => molecule.name)],
    ["maps", async instance => instance.store.getState().maps.map(map => [map.name, map.isDifference, map.hasReflectionData])],
    ["active map", async instance => instance.store.getState().generalStates.activeMap?.name ?? null],
    // Which atoms, where, in which order. Not their serial numbers, which number the lines of a file and are not
    // kept: a PDB file counts its TER lines, and a session holds the molecule as mmCIF (structure-record.md, phase 6)
    [
        "coordinates",
        async instance =>
            atomLines(await instance.workerCommand.molecule_to_PDB_string(instance.getMoleculeList()[0].molNo)).map(
                line => line.slice(0, 6) + line.slice(11)
            ),
    ],
    [
        "map statistics",
        async instance =>
            Promise.all(
                instance.store.getState().maps.map(async map => [
                    rounded(await instance.workerCommand.get_map_rmsd_approx(map.molNo)),
                    rounded(await instance.workerCommand.get_map_mean(map.molNo)),
                ])
            ),
    ],
    [
        "reflection data",
        async instance => {
            const map = instance.store.getState().maps.find(item => item.hasReflectionData);
            return map ? (await instance.workerCommand.get_mtz_data(map.molNo, map.associatedReflectionFileName)).length : null;
        },
    ],
    ["missing dictionaries", async instance => instance.workerCommand.get_residue_names_with_no_dictionary(instance.getMoleculeList()[0].molNo)],
    // Moorhen's: what it colours by, which it gives Coot only when Coot draws (applyColourRules). Coot's own rules
    // at rest are its defaults for the molecule's number, which a restored molecule need not share.
    [
        "colour rules",
        async instance =>
            instance
                .getMoleculeList()[0]
                .representations.filter(representation => representation.colourRules?.length)
                .map(representation => [
                    representation.style,
                    representation.cid,
                    representation.colourRules.flatMap(rule =>
                        rule.getUserDefinedColours().map(colour => [colour.cid, Array.from(colour.rgba, x => rounded(x, 3)), colour.applyColourToNonCarbonAtoms])
                    ),
                ]),
    ],
    ["rama restraints weight", async instance => instance.workerCommand.get_rama_plot_restraints_weight()],
    ["torsion restraints weight", async instance => instance.workerCommand.get_torsion_restraints_weight()],
    ["use rama restraints", async instance => instance.workerCommand.command({ command: "get_use_rama_plot_restraints", commandArgs: [], returnType: "status" })],
    ["use torsion restraints", async instance => instance.workerCommand.command({ command: "get_use_torsion_restraints", commandArgs: [], returnType: "status" })],
    ["Geman-McClure alpha", async instance => rounded(await instance.workerCommand.command<number>({ command: "get_geman_mcclure_alpha", commandArgs: [], returnType: "status" }), 4)],
    ["map weight", async instance => instance.workerCommand.get_map_weight()],
    [
        "extra restraints",
        async instance => JSON.stringify(await instance.workerCommand.get_extra_restraints_mesh(instance.getMoleculeList()[0].molNo, 0)).length,
    ],
    // 1 when the worker has a map to refine against, 0 when it has none (which map it has cannot be asked)
    [
        "refinement map",
        async instance => instance.workerCommand.refine_residues_using_atom_cid(instance.getMoleculeList()[0].molNo, "//A/130", "TRIPLE", 4000, { journal: false }),
    ],
];

/**
 * What MainContainer does when the active map changes. The worker is told which map to refine against, and its
 * weight, from that React effect only, so an instance without the component has to be told here.
 */
const tellWorkerTheActiveMap = async (instance: MoorhenInstance) => {
    const { maps, generalStates } = instance.store.getState();
    for (const map of maps) await map.setActive(false);
    await generalStates.activeMap?.setActive(true);
};

const askAll = async (instance: MoorhenInstance) => {
    const answers: Record<string, unknown> = {};
    for (const [name, ask] of questions) {
        answers[name] = await ask(instance);
        await flush(20);
    }
    return answers;
};

test("a restored session answers as the session it was saved from, except for what is known to be lost", async () => {
    first = await createCloudInstance();
    const { instance } = first;
    const { workerCommand } = instance;

    // ---- A model, its maps with their observed data, a dictionary ----
    const [entry] = await instance.files.loadFiles({ url: jobUrl("5a3h.pdb"), filename: "5a3h.pdb" }, "cloud");
    const model = instance.getMolecule(entry.uniqueID);
    const reflection = { Fobs: "FP", SigFobs: "SIGFP", FreeR: "FREE" };
    await instance.files.loadMtz(
        jobUrl("5a3h_sigmaa.mtz"),
        [
            { name: "map", columns: { F: "FWT", PHI: "PHWT", ...reflection }, calcStructFact: true, active: true },
            { name: "diff-map", columns: { F: "DELFWT", PHI: "PHDELWT" }, isDifference: true },
        ],
        "cloud"
    );
    await model.addDict(readTestData("BGC.cif") as string);
    await flush(100);
    await tellWorkerTheActiveMap(instance);
    const loaded = atomLines(await workerCommand.molecule_to_PDB_string(model.molNo)).length;

    // ---- Edits ----
    await workerCommand.flipPeptide_cid(model.molNo, "//A/20/C", "");
    await workerCommand.delete_using_cid(model.molNo, "//A/50", "LITERAL");
    await model.redraw();

    // ---- Settings and restraints ----
    await workerCommand.set_rama_plot_restraints_weight(2.5);
    await workerCommand.set_torsion_restraints_weight(3.5);
    await workerCommand.set_use_rama_plot_restraints(true);
    await workerCommand.set_use_torsion_restraints(true);
    await workerCommand.set_refinement_geman_mcclure_alpha(0.05);
    await workerCommand.set_map_weight(42);
    await model.generateSelfRestraints("//A/10-20", 4.2);
    await flush(100);

    // ---- Save as a session file is (protobuf, with the maps in it) ----
    const session = await instance.getTimeCapsuleRef().current.fetchSession(true);
    const bytes = moorhensession.Session.encode(moorhensession.Session.fromObject(session)).finish();
    const buffer = bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer;
    const saved = await askAll(instance);

    // The two instances here share one worker module, so one file system, where a map's reflection data is a file
    // named from the map's uid, which a session keeps: the saved map's file has to go before the restored one's
    for (const map of first.store.getState().maps) {
        if (map.hasReflectionData) await workerCommand.delete_file_name(map.associatedReflectionFileName);
    }

    // ---- Restore into a fresh instance ----
    second = await createCloudInstance();
    expect(await MoorhenTimeCapsule.loadSessionFromArrayBuffer(buffer, second.instance)).toBe(0);
    await flush(200);
    await tellWorkerTheActiveMap(second.instance);
    const restored = await askAll(second.instance);

    // The saved instance holds what was set, so that a default coming back cannot pass for a restore
    expect((saved.coordinates as string[]).length).toBeLessThan(loaded);
    expect(saved).toMatchObject({
        "rama restraints weight": 2.5,
        "torsion restraints weight": 3.5,
        "use rama restraints": true,
        "use torsion restraints": true,
        "Geman-McClure alpha": 0.05,
        "map weight": 42,
        "active map": "map",
        "refinement map": 1,
    });
    expect(saved["missing dictionaries"]).not.toContain("BGC");
    expect(saved["extra restraints"]).toBeGreaterThan(restored["extra restraints"] as number);

    const lost = questions.map(([name]) => name).filter(name => JSON.stringify(saved[name]) !== JSON.stringify(restored[name]));
    expect(lost.sort()).toEqual(Object.keys(KNOWN_LOST).sort());
});
