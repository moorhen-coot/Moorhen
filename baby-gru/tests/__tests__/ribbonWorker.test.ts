/**
 * The ribbon worker (src/utils/ribbons/ribbonWorker*.ts): what it builds is what the main thread
 * builds; a molecule's trace crosses once; a burst of requests for one representation builds the
 * first and the last (latest wins); CIDs the worker cannot read are resolved on the main thread;
 * small molecules and a missing or broken worker are drawn on the main thread.
 *
 * Jest has no Worker: a fake one runs RibbonWorkerCore a task later, on structured clones of the
 * messages, as a real one would.
 */
import { afterEach, beforeEach, describe, expect, it, jest } from "@jest/globals";
import * as fs from "fs";
import * as path from "path";
import { ownedMeshPickInfo } from "../../src/WebGLgComponents/ownedMeshPick";
import { RibbonBuildOptions, RibbonBuildResult, buildRibbonMesh } from "../../src/utils/ribbons/ribbonBuilder";
import { defaultRibbonStyle } from "../../src/utils/ribbons/ribbonGeometry";
import { RibbonTrace, TraceAtomInfo, buildRibbonTrace } from "../../src/utils/ribbons/ribbonTrace";
import {
    RibbonWorkerLike,
    RibbonWorkerSuperseded,
    buildRibbonMeshInBackground,
    ribbonWorkerSettings,
    ribbonWorkerStats,
    setRibbonWorkerFactory,
} from "../../src/utils/ribbons/ribbonWorkerClient";
import {
    RIBBON_WORKER_TRACES,
    RibbonWorkerCore,
    RibbonWorkerRequest,
    RibbonWorkerResponse,
    ribbonTransferables,
} from "../../src/utils/ribbons/ribbonWorkerCore";

/** The atoms of a PDB file, as Moorhen's gemmi AtomInfo would give them (enough of them for a trace). */
const readPdb = (file: string): TraceAtomInfo[] =>
    fs
        .readFileSync(path.join(__dirname, "..", "test_data", file), "utf8")
        .split("\n")
        .filter(line => line.startsWith("ATOM  ") || line.startsWith("HETATM"))
        .map(line => ({
            x: parseFloat(line.slice(30, 38)),
            y: parseFloat(line.slice(38, 46)),
            z: parseFloat(line.slice(46, 54)),
            name: line.slice(12, 16).trim(),
            element: line.slice(76, 78).trim(),
            occupancy: parseFloat(line.slice(54, 60)),
            alt_loc: line.slice(16, 17).trim(),
            mol_name: "1",
            chain_id: line.slice(21, 22).trim(),
            res_no: line.slice(22, 27).trim(),
            res_name: line.slice(17, 20).trim(),
        }));

const proteinAndDna = buildRibbonTrace(readPdb("3L1P.pdb"));
const protein = buildRibbonTrace(readPdb("5a3h.pdb"));

const optionsFor = (overrides: Partial<RibbonBuildOptions> = {}): RibbonBuildOptions => ({
    style: { ...defaultRibbonStyle(), samplesPerResidue: 6, profileVertices: 12 },
    secondaryStructure: { kind: "none" },
    secondaryStructureKey: "none",
    selection: "/*/*/*/*",
    colourRules: [
        { cid: "//A", rgba: [1, 0, 0, 1] },
        { cid: "//B", rgba: [0, 0, 1, 1] },
    ],
    bases: { kind: "StickBases", sides: 12 },
    ...overrides,
});

const sameMesh = (a: RibbonBuildResult, b: RibbonBuildResult) => {
    expect(a.owners).toEqual(b.owners);
    expect(a.hasNucleic).toBe(b.hasNucleic);
    for (const k of ["positions", "normals", "colours", "indices", "vertexOwners"] as const) {
        expect(a.mesh[k].length).toBe(b.mesh[k].length);
        expect(Array.from(a.mesh[k])).toEqual(Array.from(b.mesh[k]));
    }
    // What a recolour needs
    expect(Array.from(a.ownerResidues)).toEqual(Array.from(b.ownerResidues));
    expect(Array.from(a.ownerColours)).toEqual(Array.from(b.ownerColours));
    expect(a.mesh.regionMix === undefined).toBe(b.mesh.regionMix === undefined);
    if (a.mesh.regionMix) expect(Array.from(a.mesh.regionMix)).toEqual(Array.from(b.mesh.regionMix!));
};

/** A Worker, as far as the client can tell: a core run a task later, on clones of what it is sent. */
const fakeWorker = (core = new RibbonWorkerCore()) => {
    const sent: RibbonWorkerRequest[] = [];
    const worker: RibbonWorkerLike & { sent: RibbonWorkerRequest[]; terminated: boolean } = {
        sent,
        terminated: false,
        onmessage: null,
        onerror: null,
        postMessage(message: RibbonWorkerRequest) {
            const copy = structuredClone(message);
            sent.push(copy);
            setTimeout(async () => {
                if (worker.terminated) return;
                const response: RibbonWorkerResponse = await core.handle(copy);
                worker.onmessage?.({ data: response });
            }, 0);
        },
        terminate() {
            worker.terminated = true;
        },
    };
    return worker;
};

describe("the ribbon worker's core", () => {
    it("builds exactly what the main thread builds", async () => {
        const options = optionsFor();
        const core = new RibbonWorkerCore();
        const { resolveCid: _unused, ...plain } = options;
        const response = await core.handle(structuredClone({ id: 1, traceId: 1, trace: proteinAndDna, options: plain }));
        expect(response.kind).toBe("built");
        if (response.kind !== "built") return;
        sameMesh(response.result, await buildRibbonMesh(proteinAndDna, options));
        expect(response.result.hasNucleic).toBe(true);
        // Its buffers go back transferred, each once.
        const buffers = ribbonTransferables(response);
        expect(new Set(buffers).size).toBe(buffers.length);
        expect(buffers.length).toBeGreaterThan(0);
    });

    it("brings back what a recolour needs, region mix included, transferred", async () => {
        const options = optionsFor({
            style: { ...defaultRibbonStyle(), samplesPerResidue: 6, profileVertices: 12, helixInsideColour: [1, 0.5, 0, 1] },
            secondaryStructure: { kind: "header", helices: [{ chain: "A", from: 10, to: 30 }], strands: [] },
            secondaryStructureKey: "header",
        });
        const core = new RibbonWorkerCore();
        const { resolveCid: _unused, ...plain } = options;
        const response = await core.handle(structuredClone({ id: 1, traceId: 1, trace: protein, options: plain }));
        expect(response.kind).toBe("built");
        if (response.kind !== "built") return;
        sameMesh(response.result, await buildRibbonMesh(protein, options));
        expect(response.result.mesh.regionMix!.some(w => w > 0)).toBe(true);
        const buffers = ribbonTransferables(response);
        expect(new Set(buffers).size).toBe(buffers.length);
        for (const array of [response.result.mesh.regionMix!, response.result.ownerResidues, response.result.ownerColours])
            expect(buffers).toContain(array.buffer);
    });

    it("keeps traces it was sent, and asks again for one it has let go", async () => {
        const core = new RibbonWorkerCore();
        const options = optionsFor({ bases: null });
        expect((await core.handle({ id: 1, traceId: 1, trace: protein, options })).kind).toBe("built");
        expect((await core.handle({ id: 2, traceId: 1, options })).kind).toBe("built");
        for (let t = 2; t <= RIBBON_WORKER_TRACES + 1; t++) await core.handle({ id: 10 + t, traceId: t, trace: protein, options });
        expect(core.traceIds).not.toContain(1);
        expect(await core.handle({ id: 99, traceId: 1, options })).toEqual({ id: 99, kind: "needTrace" });
    });

    it("uses the CIDs resolved for it", async () => {
        const core = new RibbonWorkerCore();
        const response = await core.handle({
            id: 1,
            traceId: 1,
            trace: protein,
            options: {
                ...optionsFor({ selection: "{//A & //A/10-12}" }),
                resolvedCids: { "{//A & //A/10-12}": ["1/A/10/CA", "1/A/11/CA", "1/A/12/CA"] },
            },
        });
        expect(response.kind === "built" && response.result.owners.length).toBe(3);
    });
});

describe("pick information made in the worker", () => {
    it("is what the main thread makes, and goes back transferred", async () => {
        const options = optionsFor();
        const { resolveCid: _unused, ...plain } = options;
        const core = new RibbonWorkerCore();
        const response = await core.handle(structuredClone({ id: 1, traceId: 1, trace: proteinAndDna, options: plain, pickInfo: true }));
        expect(response.kind).toBe("built");
        if (response.kind !== "built") return;
        const here = await buildRibbonMesh(proteinAndDna, options);
        const expected = ownedMeshPickInfo(here.mesh.positions, here.mesh.vertexOwners, here.owners);
        expect(response.pickInfo).toEqual(expected);
        const buffers = ribbonTransferables(response);
        expect(new Set(buffers).size).toBe(buffers.length);
        expect(buffers).toContain(response.pickInfo!.vertex_pick_points.buffer);
        expect(buffers).toContain(response.pickInfo!.influence_weights.buffer);
        // Not asked for, not made
        const plainResponse = await core.handle({ id: 2, traceId: 1, options: plain });
        expect(plainResponse.kind === "built" && plainResponse.pickInfo).toBeUndefined();
    });
});

describe("building ribbons in the worker", () => {
    const saved = { ...ribbonWorkerSettings };
    let made: ReturnType<typeof fakeWorker>[];
    let warn: ReturnType<typeof jest.spyOn>;

    beforeEach(() => {
        made = [];
        setRibbonWorkerFactory(() => {
            const w = fakeWorker();
            made.push(w);
            return w;
        });
        ribbonWorkerSettings.enabled = true;
        ribbonWorkerSettings.minResidues = 0;
        warn = jest.spyOn(console, "warn").mockImplementation(() => {});
    });
    afterEach(() => {
        Object.assign(ribbonWorkerSettings, saved);
        setRibbonWorkerFactory(undefined);
        warn.mockRestore();
    });

    it("builds small molecules here, without a worker", async () => {
        ribbonWorkerSettings.minResidues = 1500;
        const options = optionsFor();
        sameMesh(await buildRibbonMeshInBackground(protein, options), await buildRibbonMesh(protein, options));
        expect(made.length).toBe(0);
    });

    it("builds big ones there, the same, sending the trace once", async () => {
        const options = optionsFor();
        sameMesh(await buildRibbonMeshInBackground(proteinAndDna, options, { key: "a" }), await buildRibbonMesh(proteinAndDna, options));
        await buildRibbonMeshInBackground(proteinAndDna, optionsFor({ colourRules: [] }), { key: "a" });
        expect(made.length).toBe(1);
        expect(made[0].sent.map(m => !!m.trace)).toEqual([true, false]);
        expect(ribbonWorkerStats()).toMatchObject({ posted: 2, built: 2, tracesSent: 1, fallbacks: 0 });
    });

    it("brings the pick information back when asked, and leaves it to the caller when built here", async () => {
        const options = optionsFor();
        const there = await buildRibbonMeshInBackground(proteinAndDna, options, { pickInfo: true });
        const expected = ownedMeshPickInfo(there.mesh.positions, there.mesh.vertexOwners, there.owners);
        expect(there.pickInfo).toEqual(expected);
        expect(made[0].sent[0].pickInfo).toBe(true);
        expect((await buildRibbonMeshInBackground(proteinAndDna, options)).pickInfo).toBeUndefined();
        ribbonWorkerSettings.minResidues = 1500;
        expect((await buildRibbonMeshInBackground(protein, options, { pickInfo: true })).pickInfo).toBeUndefined();
    });

    it("builds the first and the last of a burst for one representation", async () => {
        const widths = [1.0, 1.1, 1.2, 1.3, 1.4];
        const settled = await Promise.allSettled(
            widths.map(w =>
                buildRibbonMeshInBackground(protein, optionsFor({ style: { ...optionsFor().style, helixHalfWidth: w } }), { key: "rep" })
            )
        );
        expect(settled.map(s => s.status)).toEqual(["fulfilled", "rejected", "rejected", "rejected", "fulfilled"]);
        for (const s of settled.slice(1, 4)) expect((s as PromiseRejectedResult).reason).toBeInstanceOf(RibbonWorkerSuperseded);
        expect(made[0].sent.map(m => m.options.style.helixHalfWidth)).toEqual([1.0, 1.4]);
        expect(ribbonWorkerStats()).toMatchObject({ built: 2, superseded: 3 });
    });

    it("never replaces requests for other representations, or ones without a key", async () => {
        const settled = await Promise.allSettled([
            buildRibbonMeshInBackground(protein, optionsFor(), { key: "one" }),
            buildRibbonMeshInBackground(protein, optionsFor(), { key: "two" }),
            buildRibbonMeshInBackground(protein, optionsFor()),
            buildRibbonMeshInBackground(protein, optionsFor()),
        ]);
        expect(settled.every(s => s.status === "fulfilled")).toBe(true);
        expect(made[0].sent.length).toBe(4);
    });

    it("resolves CIDs it cannot read here, and sends the worker the atoms", async () => {
        const asked: string[] = [];
        const options = optionsFor({
            selection: "{//A & //A/10-12}",
            resolveCid: async cid => {
                asked.push(cid);
                return new Set(["1/A/10/CA", "1/A/11/CA", "1/A/12/CA"]);
            },
        });
        const result = await buildRibbonMeshInBackground(protein, options);
        expect(asked).toEqual(["{//A & //A/10-12}"]);
        expect(result.owners.length).toBe(3);
        expect(made[0].sent[0].options.resolvedCids).toEqual({ "{//A & //A/10-12}": ["1/A/10/CA", "1/A/11/CA", "1/A/12/CA"] });
    });

    it("sends a trace again when the worker has let it go", async () => {
        await buildRibbonMeshInBackground(protein, optionsFor());
        // A new worker core, as if the trace had been let go
        const worker = made[0];
        const fresh = fakeWorker();
        worker.postMessage = fresh.postMessage;
        fresh.onmessage = event => worker.onmessage?.(event);
        const result = await buildRibbonMeshInBackground(protein, optionsFor());
        expect(result.owners.length).toBe(protein.residueCount);
        expect(fresh.sent.map(m => !!m.trace)).toEqual([false, true]);
    });

    it("draws here, with one warning, when the worker cannot be made or breaks", async () => {
        setRibbonWorkerFactory(() => {
            throw new Error("no such file");
        });
        const options = optionsFor();
        sameMesh(await buildRibbonMeshInBackground(protein, options), await buildRibbonMesh(protein, options));
        await buildRibbonMeshInBackground(protein, options);
        expect(warn).toHaveBeenCalledTimes(1);

        // One that fails after it is made (its script not found): the requests waiting are drawn here
        let broken: ReturnType<typeof fakeWorker> | null = null;
        setRibbonWorkerFactory(() => {
            broken = fakeWorker();
            broken.postMessage = () => {};
            setTimeout(() => broken!.onerror?.(new Error("404")), 0);
            return broken;
        });
        const result = await buildRibbonMeshInBackground(protein, options, { key: "x" });
        sameMesh(result, await buildRibbonMesh(protein, options));
        expect(broken!.terminated).toBe(true);
        expect(ribbonWorkerStats()).toMatchObject({ fallbacks: 1 });
    });
});
