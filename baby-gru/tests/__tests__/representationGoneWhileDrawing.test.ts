/**
 * A representation told to go away while its mesh is still being made - a surface takes seconds - must not come
 * back when the mesh arrives:
 *
 *  - hidden meanwhile (its button, its molecule's eye, a scene): its new buffers are hidden;
 *  - taken out of its molecule meanwhile (deleted, a scene without it, its molecule deleted): nothing is built,
 *    and what the mesh held on the GPU is given back. Before, the mesh went on screen with nothing owning it;
 *  - taken out of its molecule, it is never drawn again, whoever still holds it and asks;
 *  - and the draw settles quietly either way.
 *
 * And the analytic surface's worker, which drops what an older draw of a representation asked for, does not take a
 * representation rebuilt under the id of another (a scene does that) for an old draw of that other.
 *
 * The mesh is a promise the test settles by hand; what touches WebGL is stubbed out.
 */
import { afterEach, describe, expect, test } from "@jest/globals";
import { MoleculeRepresentation } from "../../src/utils/Representation/MoorhenMoleculeRepresentation";
import {
    type AnalyticSurfaceWorkerLike,
    analyticSurfaceSetting,
    setAnalyticSurfaceWorkerFactory,
} from "../../src/utils/analyticSurface/analyticSurfaceClient";
import { type AnalyticSurfaceRequest, handleAnalyticSurfaceRequest } from "../../src/utils/analyticSurface/analyticSurfaceWorkerCore";

const flush = () => new Promise(resolve => setTimeout(resolve, 0));

type FakeBuffer = { visible: boolean };

/** A surface representation whose mesh the test hands over when it chooses; records what it builds and deletes */
const setUp = (useAnalyticSurface = false) => {
    const representation = new MoleculeRepresentation("MolecularSurface", "/*/*/*/*", null as never);
    const state = {
        sceneSettings: { drawMissingLoops: false },
        glRef: { labelBuffers: [], displayBuffers: [] },
        generalStates: { useAnalyticSurface, useSmoothSurface: !useAnalyticSurface },
    };
    representation.parentMolecule = {
        molNo: 0,
        moorhenInstance: { workerCommand: {}, paths: { urlPrefix: "" } },
        store: { getState: () => state, dispatch: () => undefined },
        excludedSelections: [],
        gemmiAtomsForCid: async () => [],
    } as never;
    representation.applyColourRules = async () => {};
    representation.setAtomBuffers = () => {};
    const meshes: { resolve: (mesh: unknown[]) => void }[] = [];
    representation.getBufferObjects = (() => new Promise(resolve => meshes.push({ resolve }))) as typeof representation.getBufferObjects;
    const built: unknown[][] = [];
    let deleted = 0;
    representation.buildBuffers = (objects => {
        built.push(objects);
        representation.buffers = [{ visible: true } as never];
    }) as typeof representation.buildBuffers;
    representation.deleteBuffers = () => {
        deleted++;
        representation.buffers = [];
    };
    const shown = () => (representation.buffers as unknown as FakeBuffer[]).map(buffer => buffer.visible);
    return { representation, meshes, built, shown, deletions: () => deleted };
};

/** Start a draw and wait until it is waiting for its mesh. `drawn` is the draw (in an object: returned bare, it would be awaited) */
const startDrawing = async (representation: MoleculeRepresentation, meshes: unknown[], how: "draw" | "redraw" = "redraw") => {
    const before = meshes.length;
    const drawn = representation[how]();
    for (let i = 0; i < 20 && meshes.length === before; i++) await flush();
    expect(meshes.length).toBe(before + 1);
    return { drawn };
};

describe.each(["draw", "redraw"] as const)("a representation told to go away during a %s", how => {
    test("hidden meanwhile: its new buffers are hidden, and it stays hidden", async () => {
        const { representation, meshes, built, shown } = setUp();
        const { drawn } = await startDrawing(representation, meshes, how);
        representation.hide();
        meshes[0].resolve([{ mesh: "surface" }]);
        await drawn;
        expect(built).toHaveLength(1);
        expect(representation.visible).toBe(false);
        expect(shown()).toEqual([false]);
        // Shown again, it is: the buffers are there, nothing is drawn again
        await representation.show();
        expect(shown()).toEqual([true]);
        expect(meshes).toHaveLength(1);
    });

    test("left alone: its new buffers are shown", async () => {
        const { representation, meshes, shown } = setUp();
        const { drawn } = await startDrawing(representation, meshes, how);
        meshes[0].resolve([{ mesh: "surface" }]);
        await drawn;
        expect(representation.visible).toBe(true);
        expect(shown()).toEqual([true]);
    });

    test("discarded meanwhile: nothing is built, the mesh's field is given back, and the draw settles", async () => {
        const { representation, meshes, built } = setUp();
        const { drawn } = await startDrawing(representation, meshes, how);
        representation.discard();
        const field = { released: false, buffer: { destroy: () => undefined } };
        meshes[0].resolve([{ mesh: "surface", field_shading: [[field]] }]);
        await expect(drawn).resolves.toBeUndefined();
        expect(built).toEqual([]);
        expect(representation.buffers).toEqual([]);
        expect(field.released).toBe(true);
    });

    test("drawn again meanwhile, not discarded: the older mesh is still built (a dragged slider shows them as they come)", async () => {
        const { representation, meshes, built } = setUp();
        const { drawn: first } = await startDrawing(representation, meshes, how);
        const { drawn: second } = await startDrawing(representation, meshes, how);
        meshes[0].resolve([{ mesh: "older" }]);
        await first;
        meshes[1].resolve([{ mesh: "newer" }]);
        await second;
        expect(built).toEqual([[{ mesh: "older" }], [{ mesh: "newer" }]]);
    });

    test("discarded, then drawn again by something that still holds it: nothing is asked for, nothing is built", async () => {
        const { representation, meshes, built } = setUp();
        const { drawn: first } = await startDrawing(representation, meshes, how);
        representation.discard();
        // Before, this drew it again: a mesh on screen for a representation its molecule no longer listed
        await expect(representation[how]()).resolves.toBeUndefined();
        expect(meshes).toHaveLength(1);
        meshes[0].resolve([{ mesh: "old" }]);
        await first;
        expect(built).toEqual([]);
        expect(representation.buffers).toEqual([]);
    });
});

describe("the analytic surface of a representation rebuilt under another's id", () => {
    const minAtoms = analyticSurfaceSetting.minAtoms;
    afterEach(() => {
        analyticSurfaceSetting.minAtoms = minAtoms;
        setAnalyticSurfaceWorkerFactory(undefined);
    });

    const fakeWorker = (): AnalyticSurfaceWorkerLike => {
        const worker: AnalyticSurfaceWorkerLike = {
            onmessage: null,
            onerror: null,
            terminate: () => undefined,
            postMessage: (message: AnalyticSurfaceRequest) => {
                setTimeout(() => worker.onmessage?.({ data: structuredClone(handleAnalyticSurfaceRequest(structuredClone(message))) }), 0);
            },
        };
        return worker;
    };
    const atoms = [
        { x: 0, y: 0, z: 0, r: 1.7 },
        { x: 1.5, y: 0, z: 0, r: 1.55 },
        { x: 0.7, y: 1.3, z: 0, r: 1.52 },
        { x: 0.8, y: 0.4, z: 1.3, r: 1.8 },
    ];
    const residueOf = Int32Array.of(0, 0, 1, 1);
    /** The surface as the draw of that generation asks for it (a draw passes its LatestRun's key and its count) */
    const surfaceOf = (representation: MoleculeRepresentation, drawGeneration: number) =>
        representation.atomSurfaceFor(atoms, residueOf, 1.4, {}, false, { squashKey: "draw", drawGeneration } as never);

    test("is built: the worker does not take its first draw for an old one of the other's", async () => {
        setAnalyticSurfaceWorkerFactory(fakeWorker);
        analyticSurfaceSetting.minAtoms = 2;
        const scene = "the-id-a-scene-saved";

        const before = setUp(true).representation;
        before.uniqueId = scene;
        // Drawn three times (shown, recoloured, a preference changed)
        for (const generation of [1, 2, 3]) {
            Object.assign(before, { drawGeneration: generation });
            expect((await surfaceOf(before, generation))?.indices.length).toBeGreaterThan(0);
        }

        // The scene is shown again: a new representation with the saved id, on its first draw
        const rebuilt = setUp(true).representation;
        rebuilt.uniqueId = scene;
        Object.assign(rebuilt, { drawGeneration: 1 });
        const surface = await surfaceOf(rebuilt, 1);
        expect(surface?.indices.length).toBeGreaterThan(0);
        expect(rebuilt.surfaceKind).toBe("analytic");
    });

    test("is dropped in the worker when its representation is discarded", async () => {
        setAnalyticSurfaceWorkerFactory(fakeWorker);
        analyticSurfaceSetting.minAtoms = 2;
        const { representation } = setUp(true);
        Object.assign(representation, { drawGeneration: 1 });
        const asked = surfaceOf(representation, 1).then(
            () => "built",
            err => (err as Error).name
        );
        representation.discard();
        // Stopped as an old draw is: the representation's draw number has moved on
        expect(await asked).toBe("CommandSquashedError");
    });
});
