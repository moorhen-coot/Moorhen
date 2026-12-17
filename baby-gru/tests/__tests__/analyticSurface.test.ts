/**
 * Moorhen's analytic molecular surface (src/utils/analyticSurface): the solvent-excluded surface triangulated patch
 * by patch. What is checked is that the mesh is the surface it claims to be -
 *  - on the surface: no vertex inside an atom, and the probe touching the surface at each vertex (its centre one
 *    probe radius out along the normal) inside no atom's sphere grown by the probe;
 *  - closed: with vertices at the same place joined, every edge has two triangles;
 *  - the right size, where that is known -
 * and that the worker builds what the main thread builds.
 *
 * The atoms are nudged by up to 1e-4 Å before the surface is made (see analyticSurface.ts): the tolerances allow it.
 */
import { afterEach, describe, expect, it } from "@jest/globals";
import * as fs from "fs";
import * as path from "path";
import {
    AnalyticSurface,
    PATCH_CONCAVE,
    PATCH_CONVEX,
    PATCH_SADDLE,
    buildAnalyticSurface,
    geodesicSphere,
} from "../../src/utils/analyticSurface/analyticSurface";
import {
    AnalyticSurfaceSuperseded,
    AnalyticSurfaceWorkerLike,
    analyticSurfaceSetting,
    analyticSurfaceWorkerBuilt,
    analyticSurfaceWorkerSuperseded,
    buildAnalyticSurfaceInBackground,
    setAnalyticSurfaceWorkerFactory,
} from "../../src/utils/analyticSurface/analyticSurfaceClient";
import {
    AnalyticSurfaceRequest,
    AnalyticSurfaceResponse,
    analyticSurfaceTransferables,
    handleAnalyticSurfaceRequest,
} from "../../src/utils/analyticSurface/analyticSurfaceWorkerCore";

const RADII: Record<string, number> = { C: 1.7, N: 1.55, O: 1.52, S: 1.8 };

/** The atoms of a PDB file (no hydrogens, no waters): x, y, z and radius each, and a residue number each. */
const readPdb = (file: string): { atoms: Float32Array; residueOf: Int32Array } => {
    const atoms: number[] = [],
        residues: number[] = [];
    const seen = new Map<string, number>();
    for (const line of fs.readFileSync(path.join(__dirname, "..", "test_data", file), "utf8").split("\n")) {
        if (!line.startsWith("ATOM  ") && !line.startsWith("HETATM")) continue;
        if (line.slice(17, 20) === "HOH" || (line[16] !== " " && line[16] !== "A")) continue;
        const element = line.slice(76, 78).trim().toUpperCase();
        if (element === "H") continue;
        const key = line.slice(21, 27);
        if (!seen.has(key)) seen.set(key, seen.size);
        atoms.push(parseFloat(line.slice(30, 38)), parseFloat(line.slice(38, 46)), parseFloat(line.slice(46, 54)), RADII[element] ?? 1.8);
        residues.push(seen.get(key)!);
    }
    return { atoms: Float32Array.from(atoms), residueOf: Int32Array.from(residues) };
};

const packed = (...atoms: [number, number, number, number][]): Float32Array => Float32Array.from(atoms.flat());

/** How far inside an atom the deepest vertex is, and how far inside a grown sphere the deepest touching probe's centre. */
const depths = (surface: AnalyticSurface, atoms: Float32Array, probe: number): { vertex: number; probe: number } => {
    // The atoms in cells as wide as an atom can reach
    const cell = 1.8 + probe + 0.5;
    const cells = new Map<string, number[]>();
    const cellOf = (v: number) => Math.floor(v / cell);
    for (let a = 0; a < atoms.length / 4; a++) {
        const key = `${cellOf(atoms[4 * a])},${cellOf(atoms[4 * a + 1])},${cellOf(atoms[4 * a + 2])}`;
        if (!cells.has(key)) cells.set(key, []);
        cells.get(key)!.push(a);
    }
    let vertex = 0,
        deepestProbe = 0;
    for (let v = 0; v < surface.positions.length / 3; v++) {
        const x = surface.positions[3 * v],
            y = surface.positions[3 * v + 1],
            z = surface.positions[3 * v + 2];
        const qx = x + probe * surface.normals[3 * v],
            qy = y + probe * surface.normals[3 * v + 1],
            qz = z + probe * surface.normals[3 * v + 2];
        const ci = cellOf(x),
            cj = cellOf(y),
            ck = cellOf(z);
        for (let i = ci - 1; i <= ci + 1; i++)
            for (let j = cj - 1; j <= cj + 1; j++)
                for (let k = ck - 1; k <= ck + 1; k++) {
                    for (const a of cells.get(`${i},${j},${k}`) ?? []) {
                        const r = atoms[4 * a + 3];
                        const dx = x - atoms[4 * a],
                            dy = y - atoms[4 * a + 1],
                            dz = z - atoms[4 * a + 2];
                        const inside = r - Math.sqrt(dx * dx + dy * dy + dz * dz);
                        if (inside > vertex) vertex = inside;
                        const ex = qx - atoms[4 * a],
                            ey = qy - atoms[4 * a + 1],
                            ez = qz - atoms[4 * a + 2];
                        const probeInside = r + probe - Math.sqrt(ex * ex + ey * ey + ez * ez);
                        if (probeInside > deepestProbe) deepestProbe = probeInside;
                    }
                }
    }
    return { vertex, probe: deepestProbe };
};

/** With vertices at the same place joined: edges with one triangle, edges with more than two, the area and the volume enclosed. */
const closure = (surface: AnalyticSurface): { open: number; crowded: number; area: number; volume: number; euler: number } => {
    const { positions, indices } = surface;
    const joined = new Int32Array(positions.length / 3);
    const places = new Map<string, number>();
    for (let v = 0; v < joined.length; v++) {
        const key = `${Math.round(positions[3 * v] * 2000)},${Math.round(positions[3 * v + 1] * 2000)},${Math.round(positions[3 * v + 2] * 2000)}`;
        let j = places.get(key);
        if (j === undefined) {
            j = places.size;
            places.set(key, j);
        }
        joined[v] = j;
    }
    const span = places.size;
    const edges = new Map<number, number>();
    let area = 0,
        volume = 0,
        triangles = 0;
    for (let t = 0; t < indices.length; t += 3) {
        const [a, b, c] = [indices[t], indices[t + 1], indices[t + 2]];
        const p = (v: number, k: number) => positions[3 * v + k];
        const u = [p(b, 0) - p(a, 0), p(b, 1) - p(a, 1), p(b, 2) - p(a, 2)],
            w = [p(c, 0) - p(a, 0), p(c, 1) - p(a, 1), p(c, 2) - p(a, 2)];
        const n = [u[1] * w[2] - u[2] * w[1], u[2] * w[0] - u[0] * w[2], u[0] * w[1] - u[1] * w[0]];
        area += 0.5 * Math.hypot(n[0], n[1], n[2]);
        volume += (p(a, 0) * n[0] + p(a, 1) * n[1] + p(a, 2) * n[2]) / 6;
        const j = [joined[a], joined[b], joined[c]];
        if (j[0] === j[1] || j[1] === j[2] || j[0] === j[2]) continue;
        triangles++;
        for (let k = 0; k < 3; k++) {
            const from = j[k],
                to = j[(k + 1) % 3];
            const key = from < to ? from * span + to : to * span + from;
            edges.set(key, (edges.get(key) ?? 0) + 1);
        }
    }
    let open = 0,
        crowded = 0;
    for (const uses of edges.values()) {
        if (uses === 1) open++;
        else if (uses > 2) crowded++;
    }
    return { open, crowded, area, volume, euler: span - edges.size + triangles };
};

describe("the geodesic sphere", () => {
    it("has 10 f² + 2 points on the unit sphere and 20 f² triangles", () => {
        for (const f of [1, 2, 5]) {
            const sphere = geodesicSphere(f);
            expect(sphere.points.length / 3).toBe(10 * f * f + 2);
            expect(sphere.triangles.length / 3).toBe(20 * f * f);
            for (let v = 0; v < sphere.points.length; v += 3) {
                expect(Math.hypot(sphere.points[v], sphere.points[v + 1], sphere.points[v + 2])).toBeCloseTo(1, 12);
            }
        }
    });
});

describe("the analytic surface of a few atoms", () => {
    it("of one atom is its sphere", () => {
        const atoms = packed([1, 2, 3, 1.7]);
        const surface = buildAnalyticSurface(atoms, Int32Array.of(0), 1.4, { edge: 0.25 });
        for (let v = 0; v < surface.positions.length / 3; v++) {
            const d = Math.hypot(surface.positions[3 * v] - 1, surface.positions[3 * v + 1] - 2, surface.positions[3 * v + 2] - 3);
            expect(Math.abs(d - 1.7)).toBeLessThan(5e-4);
            expect(surface.patch[v]).toBe(PATCH_CONVEX);
            expect(surface.atom[v]).toBe(0);
        }
        const { open, crowded, area, volume, euler } = closure(surface);
        expect([open, crowded, euler]).toEqual([0, 0, 2]);
        expect(area / (4 * Math.PI * 1.7 * 1.7)).toBeGreaterThan(0.99);
        expect(area / (4 * Math.PI * 1.7 * 1.7)).toBeLessThan(1);
        expect(volume / ((4 / 3) * Math.PI * 1.7 ** 3)).toBeGreaterThan(0.98);
    });

    it("of two bonded atoms is two caps and a saddle, closed", () => {
        const atoms = packed([0, 0, 0, 1.7], [1.5, 0, 0, 1.7]);
        const surface = buildAnalyticSurface(atoms, Int32Array.of(0, 1), 1.4);
        expect(surface.stats).toMatchObject({ exposedAtoms: 2, arcs: 1, freeCircles: 1, spindles: 0, probes: 0 });
        expect(new Set(surface.patch)).toEqual(new Set([PATCH_CONVEX, PATCH_SADDLE]));
        const { open, crowded, euler } = closure(surface);
        expect([open, crowded, euler]).toEqual([0, 0, 2]);
        const deepest = depths(surface, atoms, 1.4);
        expect(deepest.vertex).toBeLessThan(5e-4);
        expect(deepest.probe).toBeLessThan(5e-4);
    });

    it("of two atoms a probe cannot pass between has a saddle that stops at its cusps", () => {
        // Their grown spheres (3.1 Å) meet in a circle of radius 1.09 Å: smaller than the probe.
        const atoms = packed([0, 0, 0, 1.7], [5.8, 0, 0, 1.7]);
        const surface = buildAnalyticSurface(atoms, Int32Array.of(0, 1), 1.4);
        expect(surface.stats).toMatchObject({ arcs: 1, spindles: 1 });
        const { open, crowded } = closure(surface);
        expect([open, crowded]).toEqual([0, 0]);
        // Nothing of it is past the axis: no vertex is inside the probe sphere touching at another
        const deepest = depths(surface, atoms, 1.4);
        expect(deepest.vertex).toBeLessThan(5e-4);
        expect(deepest.probe).toBeLessThan(5e-4);
        // The cusps: on the axis, sqrt(1.4² - 1.09²) either side of the middle
        const cusp = Math.sqrt(1.4 * 1.4 - (3.1 * 3.1 - 2.9 * 2.9));
        let nearestToAxis = Infinity,
            cuspAt = 0;
        for (let v = 0; v < surface.positions.length / 3; v++) {
            if (surface.patch[v] !== PATCH_SADDLE) continue;
            const off = Math.hypot(surface.positions[3 * v + 1], surface.positions[3 * v + 2]);
            if (off < nearestToAxis) {
                nearestToAxis = off;
                cuspAt = Math.abs(surface.positions[3 * v] - 2.9);
            }
        }
        expect(nearestToAxis).toBeLessThan(1e-3);
        expect(cuspAt).toBeCloseTo(cusp, 2);
    });

    it("of three atoms has a concave patch each side, and of four the same closed", () => {
        const three = packed([0, 0, 0, 1.7], [1.5, 0, 0, 1.7], [0.7, 1.3, 0, 1.7]);
        const surface = buildAnalyticSurface(three, Int32Array.of(0, 1, 2), 1.4);
        expect(surface.stats).toMatchObject({ exposedAtoms: 3, arcs: 3, probes: 2, looseProbes: 0, lostBoundaryEdges: 0 });
        expect(new Set(surface.patch)).toEqual(new Set([PATCH_CONVEX, PATCH_SADDLE, PATCH_CONCAVE]));
        expect(closure(surface)).toMatchObject({ open: 0, crowded: 0, euler: 2 });

        const four = packed([0, 0, 0, 1.7], [1.5, 0, 0, 1.55], [0.7, 1.3, 0, 1.52], [0.8, 0.4, 1.3, 1.8]);
        const tetrahedron = buildAnalyticSurface(four, Int32Array.of(0, 0, 1, 1), 1.4);
        expect(tetrahedron.stats).toMatchObject({ exposedAtoms: 4, arcs: 6, probes: 4, looseProbes: 0 });
        expect(closure(tetrahedron)).toMatchObject({ open: 0, crowded: 0, euler: 2 });
        const deepest = depths(tetrahedron, four, 1.4);
        expect(deepest.vertex).toBeLessThan(5e-4);
        expect(deepest.probe).toBeLessThan(5e-4);
        // Each vertex's atoms: its own first, and near the other residue, that one's
        expect(Math.min(...tetrahedron.atom)).toBeGreaterThanOrEqual(0);
        expect([...tetrahedron.other].some(a => a >= 0)).toBe(true);
        for (let v = 0; v < tetrahedron.atom.length; v++) {
            expect(tetrahedron.near[4 * v]).toBe(tetrahedron.atom[v]);
            expect(tetrahedron.weight[v]).toBeGreaterThanOrEqual(0.5);
        }
    });

    it("with no probe is the atoms' spheres, meeting in creases", () => {
        const atoms = packed([0, 0, 0, 1.7], [1.5, 0, 0, 1.55], [0.7, 1.3, 0, 1.52]);
        const surface = buildAnalyticSurface(atoms, Int32Array.of(0, 1, 2), 0);
        expect(new Set(surface.patch)).toEqual(new Set([PATCH_CONVEX]));
        expect(closure(surface)).toMatchObject({ open: 0, crowded: 0, euler: 2 });
        for (let v = 0; v < surface.positions.length / 3; v++) {
            let nearest = Infinity;
            for (let a = 0; a < 3; a++) {
                nearest = Math.min(
                    nearest,
                    Math.hypot(
                        surface.positions[3 * v] - atoms[4 * a],
                        surface.positions[3 * v + 1] - atoms[4 * a + 1],
                        surface.positions[3 * v + 2] - atoms[4 * a + 2]
                    ) - atoms[4 * a + 3]
                );
            }
            expect(Math.abs(nearest)).toBeLessThan(5e-4);
        }
    });

    it("drops an atom inside another, and makes nothing of none", () => {
        const surface = buildAnalyticSurface(packed([0, 0, 0, 2.0], [0.1, 0, 0, 1.0]), Int32Array.of(0, 1), 1.4);
        expect(surface.stats).toMatchObject({ exposedAtoms: 1, arcs: 0 });
        expect(closure(surface)).toMatchObject({ open: 0, euler: 2 });
        expect(buildAnalyticSurface(new Float32Array(0), new Int32Array(0), 1.4).indices.length).toBe(0);
    });

    it("is the same surface however finely it is drawn", () => {
        const atoms = packed([0, 0, 0, 1.7], [1.5, 0, 0, 1.55], [0.7, 1.3, 0, 1.52], [0.8, 0.4, 1.3, 1.8]);
        const coarse = closure(buildAnalyticSurface(atoms, Int32Array.of(0, 1, 2, 3), 1.4, { edge: 0.5 }));
        const fine = closure(buildAnalyticSurface(atoms, Int32Array.of(0, 1, 2, 3), 1.4, { edge: 0.15, maxAngle: 0.1 }));
        expect(fine.open).toBe(0);
        // The triangles are inside the convex parts and outside the concave: the area converges from below
        expect(coarse.area / fine.area).toBeGreaterThan(0.98);
        expect(coarse.area / fine.area).toBeLessThan(1.001);
        expect(Math.abs(coarse.volume / fine.volume - 1)).toBeLessThan(0.02);
    });
});

describe("the analytic surface of a protein (5a3h)", () => {
    const { atoms, residueOf } = readPdb("5a3h.pdb");
    const surface = buildAnalyticSurface(atoms, residueOf, 1.4);

    it("is on the solvent-excluded surface", () => {
        const deepest = depths(surface, atoms, 1.4);
        expect(deepest.vertex).toBeLessThan(5e-4);
        expect(deepest.probe).toBeLessThan(5e-4);
        let offUnit = 0;
        for (let v = 0; v < surface.normals.length; v += 3) {
            offUnit = Math.max(offUnit, Math.abs(Math.hypot(surface.normals[v], surface.normals[v + 1], surface.normals[v + 2]) - 1));
        }
        expect(offUnit).toBeLessThan(1e-5);
    });

    it("is closed, with every probe position found from all three of its circles", () => {
        expect(surface.stats.looseProbes).toBe(0);
        expect(surface.stats.lostBoundaryEdges).toBe(0);
        const { open, crowded, euler } = closure(surface);
        expect([open, crowded]).toEqual([0, 0]);
        // The outside and each cavity are closed surfaces
        expect(euler % 2).toBe(0);
        expect(euler).toBeGreaterThanOrEqual(2);
    });

    it("has the patches expected and gives every vertex an atom", () => {
        expect(surface.stats.exposedAtoms).toBeGreaterThan(1000);
        expect(surface.stats.arcs).toBeGreaterThan(3000);
        expect(surface.stats.probes).toBeGreaterThan(2000);
        expect(surface.stats.spindles).toBeGreaterThan(0);
        expect(surface.stats.cutProbes).toBeGreaterThan(0);
        expect(Math.min(...surface.atom.subarray(0, 50000))).toBeGreaterThanOrEqual(0);
        expect(surface.indices.length / 3).toBe(surface.stats.triangles);
    });
});

describe("the surface worker", () => {
    const atoms = packed([0, 0, 0, 1.7], [1.5, 0, 0, 1.55], [0.7, 1.3, 0, 1.52], [0.8, 0.4, 1.3, 1.8]);
    const residueOf = Int32Array.of(0, 0, 1, 1);
    const direct = buildAnalyticSurface(atoms, residueOf, 1.4, {
        edge: analyticSurfaceSetting.edge,
        maxAngle: analyticSurfaceSetting.maxAngle,
    });
    const minAtoms = analyticSurfaceSetting.minAtoms;

    /** A Worker as the client sees one: answers a task later, on structured clones, as a real one would. */
    const fakeWorker = (posted: AnalyticSurfaceRequest[], broken = false): AnalyticSurfaceWorkerLike => {
        const worker: AnalyticSurfaceWorkerLike = {
            onmessage: null,
            onerror: null,
            terminate: () => undefined,
            postMessage: message => {
                posted.push(message);
                setTimeout(() => {
                    if (broken) worker.onerror?.(new Error("no such file"));
                    else worker.onmessage?.({ data: structuredClone(handleAnalyticSurfaceRequest(structuredClone(message))) });
                }, 0);
            },
        };
        return worker;
    };

    afterEach(() => {
        analyticSurfaceSetting.minAtoms = minAtoms;
        setAnalyticSurfaceWorkerFactory(undefined);
    });

    it("builds what the main thread builds, and hands back its buffers", () => {
        const response = handleAnalyticSurfaceRequest({
            id: 7,
            atoms,
            residueOf,
            probe: 1.4,
            options: { edge: analyticSurfaceSetting.edge, maxAngle: analyticSurfaceSetting.maxAngle },
        }) as Extract<AnalyticSurfaceResponse, { kind: "built" }>;
        expect(response.kind).toBe("built");
        expect(response.id).toBe(7);
        expect(Array.from(response.surface.positions)).toEqual(Array.from(direct.positions));
        expect(Array.from(response.surface.indices)).toEqual(Array.from(direct.indices));
        expect(analyticSurfaceTransferables(response).length).toBe(9);
    });

    it("is used for enough atoms, and the main thread for few", async () => {
        const posted: AnalyticSurfaceRequest[] = [];
        setAnalyticSurfaceWorkerFactory(() => fakeWorker(posted));
        const few = await buildAnalyticSurfaceInBackground(atoms, residueOf, 1.4);
        expect(posted.length).toBe(0);
        expect(Array.from(few.indices)).toEqual(Array.from(direct.indices));
        analyticSurfaceSetting.minAtoms = 2;
        const inWorker = await buildAnalyticSurfaceInBackground(atoms, residueOf, 1.4);
        expect(posted.length).toBe(1);
        expect(analyticSurfaceWorkerBuilt()).toBe(1);
        expect(Array.from(inWorker.positions)).toEqual(Array.from(direct.positions));
        // The caller's atoms are still the caller's
        expect(atoms.length).toBe(16);
    });

    it("that fails leaves the main thread to make the surface", async () => {
        const posted: AnalyticSurfaceRequest[] = [];
        setAnalyticSurfaceWorkerFactory(() => fakeWorker(posted, true));
        analyticSurfaceSetting.minAtoms = 2;
        const warn = console.warn;
        const warnings: unknown[] = [];
        console.warn = (...args: unknown[]) => void warnings.push(args[0]);
        try {
            const surface = await buildAnalyticSurfaceInBackground(atoms, residueOf, 1.4);
            expect(Array.from(surface.indices)).toEqual(Array.from(direct.indices));
            await buildAnalyticSurfaceInBackground(atoms, residueOf, 1.4);
            expect(posted.length).toBe(1);
            expect(warnings.length).toBe(1);
        } finally {
            console.warn = warn;
        }
    });
    it("drops what a newer draw of the same thing has replaced", async () => {
        const posted: AnalyticSurfaceRequest[] = [];
        let made = 0,
            stopped = 0;
        setAnalyticSurfaceWorkerFactory(() => {
            made++;
            const worker = fakeWorker(posted);
            worker.terminate = () => void stopped++;
            return worker;
        });
        analyticSurfaceSetting.minAtoms = 2;
        const ask = (key: string | undefined, generation: number) =>
            buildAnalyticSurfaceInBackground(atoms, residueOf, 1.4, {}, { key, generation }).then(
                () => "built",
                err => (err instanceof AnalyticSurfaceSuperseded ? "superseded" : "failed")
            );
        // Each of the first two is being built when the next draw asks, and is stopped; a late request of the first
        // draw's is turned away unsent; another representation's, and one with no key, are left alone
        const results = await Promise.all([ask("a", 1), ask("a", 2), ask("b", 1), ask(undefined, 0), ask("a", 3), ask("a", 1)]);
        expect(results).toEqual(["superseded", "superseded", "built", "built", "built", "superseded"]);
        expect(analyticSurfaceWorkerSuperseded()).toBe(3);
        expect(stopped).toBe(2);
        expect(made).toBe(3);
        expect(posted.length).toBe(5);
    });

    it("does not make again on the main thread a surface the worker could not", async () => {
        const posted: AnalyticSurfaceRequest[] = [];
        setAnalyticSurfaceWorkerFactory(() => {
            const worker: AnalyticSurfaceWorkerLike = {
                onmessage: null,
                onerror: null,
                terminate: () => undefined,
                postMessage: message => {
                    posted.push(message);
                    setTimeout(() => worker.onmessage?.({ data: { id: message.id, kind: "error", message: "no" } }), 0);
                },
            };
            return worker;
        });
        analyticSurfaceSetting.minAtoms = 2;
        await expect(buildAnalyticSurfaceInBackground(atoms, residueOf, 1.4)).rejects.toThrow("could not be built: no");
        // The worker is still the way
        await expect(buildAnalyticSurfaceInBackground(atoms, residueOf, 1.4)).rejects.toThrow();
        expect(posted.length).toBe(2);
    });
});
