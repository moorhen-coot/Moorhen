/**
 * Moorhen's analytic molecular surface: the solvent-excluded surface (Richards, Connolly) triangulated patch by
 * patch, every vertex on the surface itself and every normal the surface's own. Nothing is sampled on a grid and
 * nothing is smoothed: the surface is the piecewise quartic one - spheres and tori - that rolling a probe sphere
 * over the atoms defines, and the triangles are no more than how finely each patch is drawn.
 *
 * The patches, with the probe's centre confined to the solvent-accessible surface (SAS: every atom's sphere grown
 * by the probe radius):
 *
 *  - convex: where the probe touches one atom. The part of the atom's own sphere under the exposed part of its
 *    grown sphere, which is that sphere cut by one plane per neighbour (the plane of the circle where the two grown
 *    spheres meet): a sphere within a convex polyhedron.
 *  - saddle: where it touches two, rolling round the circle where their grown spheres meet. One patch of a torus
 *    per exposed arc of that circle. Where the circle is smaller than the probe the torus crosses itself along the
 *    atoms' axis, and the patch stops there, at a cusp.
 *  - concave: where it touches three and can roll no further. A spherical triangle on the probe, between its three
 *    contacts - less whatever of it lies inside another such probe, cut away along the circle where the two probe
 *    spheres meet (a cusp along a curve).
 *
 * How they are made:
 *
 *  1. Neighbours, from a grid. An atom whose grown sphere is inside another's is dropped.
 *  2. For each pair of neighbours, the circle where their grown spheres meet and its arcs outside every other grown
 *     sphere (exactly: an interval of the circle per sphere). The arcs' ends are the probe positions touching three
 *     atoms; each is found from its three circles and kept once.
 *  3. Convex patches. The arcs on an atom are the boundary of its patch, sampled first; points of a geodesic sphere
 *     fill the inside; all are triangulated at once as a Delaunay triangulation of the sphere (in a stereographic
 *     projection, by delaunator), which keeps the boundary's segments because the cap each arc bounds has no point
 *     in it. So a patch is found however small it is, and its boundary vertices are the saddle's.
 *  4. Saddles: a grid, along the arc and across from one atom to the other.
 *  5. Concave patches, likewise from their boundary: three great-circle arcs, and the arcs of any circle another
 *     probe cuts.
 *  6. Each vertex's nearest atoms, as Moorhen's smooth surface gives them (smoothSurface.ts, VertexAtoms), so that
 *     what colours and hovers that surface does this one.
 *
 * Patches share no vertices: where two meet, both put vertices at the same points of the same arc (the same rule
 * says how many), and the surface normal is continuous across every boundary but a cusp, so nothing shows.
 *
 * With no probe (a van der Waals surface, or an accessible surface of atoms already grown) there are only the
 * convex patches, meeting in creases.
 *
 * Coordinates are moved by up to 1e-4 Å (the same every time) before anything else, so that four atoms exactly
 * equidistant from a probe position - ideal rings, symmetric ligands - are not.
 *
 * Nothing here knows of molecules, Coot or the page: atoms (centre, radius) in, a mesh out. Runs in a worker
 * (analyticSurfaceWorker.ts) or on the main thread alike.
 */
import Delaunator from "delaunator";

/** How many of its nearest atoms a vertex keeps (as smoothSurface.ts's COLOUR_ATOMS). */
export const ANALYTIC_COLOUR_ATOMS = 4;

export interface AnalyticSurfaceOptions {
    /** The length of a triangle's edge, Å, about. */
    edge?: number;
    /** The most a triangle's edge may turn through on its sphere or circle, radians: what small spheres and circles are drawn by. */
    maxAngle?: number;
    /** How far from its sphere a point can be and still be shared with an atom of another residue, Å (ownershipBand). */
    band?: number;
}

export const analyticSurfaceDefaults = { edge: 0.5, maxAngle: 0.3 };

/** Which patch a vertex is on. */
export const PATCH_CONVEX = 0,
    PATCH_SADDLE = 1,
    PATCH_CONCAVE = 2;

export interface AnalyticSurfaceStats {
    atoms: number;
    /** Atoms with a convex patch. */
    exposedAtoms: number;
    /** Exposed arcs: saddle patches. */
    arcs: number;
    /** Of them, whole circles. */
    freeCircles: number;
    /** Saddles that cross themselves (drawn up to their cusps). */
    spindles: number;
    /** Probe positions: concave patches. */
    probes: number;
    /** Of them, cut by another probe. */
    cutProbes: number;
    /** Probe positions not found from all three of their circles (a near-degenerate arrangement): 0 expected. */
    looseProbes: number;
    /** Boundary segments the triangulation of a patch did not keep (a hairline gap each): 0 expected. */
    lostBoundaryEdges: number;
    vertices: number;
    triangles: number;
    /** ms */
    msNeighbours: number;
    msArcs: number;
    msConvex: number;
    msSaddles: number;
    msConcave: number;
    msVertexAtoms: number;
    msTotal: number;
}

/** The surface: a mesh, and each vertex's atoms (smoothSurface.ts's AtomSurface, which this is used as). */
export interface AnalyticSurface {
    positions: Float32Array;
    /** Unit, pointing out of the surface (into the solvent). */
    normals: Float32Array;
    /** Counter-clockwise seen from outside. */
    indices: Uint32Array;
    atom: Int32Array;
    other: Int32Array;
    weight: Float32Array;
    near: Int32Array;
    nearGap: Float32Array;
    /** PATCH_CONVEX, PATCH_SADDLE or PATCH_CONCAVE per vertex. */
    patch: Uint8Array;
    stats: AnalyticSurfaceStats;
}

const TWO_PI = 2 * Math.PI;
const ARC_EPS = 1e-10;

const now = (): number => (typeof performance !== "undefined" ? performance.now() : Date.now());

// ---------------------------------------------------------------------------------------------------------------
// The mesh as it grows

class MeshBuilder {
    positions = new Float32Array(3 * 4096);
    normals = new Float32Array(3 * 4096);
    patch = new Uint8Array(4096);
    indices = new Uint32Array(3 * 8192);
    vertexCount = 0;
    indexCount = 0;

    vertex(x: number, y: number, z: number, nx: number, ny: number, nz: number, patch: number): number {
        const v = this.vertexCount;
        if (3 * v + 3 > this.positions.length) {
            const positions = new Float32Array(2 * this.positions.length);
            positions.set(this.positions);
            this.positions = positions;
            const normals = new Float32Array(2 * this.normals.length);
            normals.set(this.normals);
            this.normals = normals;
            const kinds = new Uint8Array(2 * this.patch.length);
            kinds.set(this.patch);
            this.patch = kinds;
        }
        this.positions[3 * v] = x;
        this.positions[3 * v + 1] = y;
        this.positions[3 * v + 2] = z;
        this.normals[3 * v] = nx;
        this.normals[3 * v + 1] = ny;
        this.normals[3 * v + 2] = nz;
        this.patch[v] = patch;
        this.vertexCount = v + 1;
        return v;
    }

    /**
     * A triangle, wound so that it faces the way its vertices' normals do; nothing if it has no area. `wound`: as
     * given (1) or the other way (-1) instead, for one whose normals cannot say (a fin: see SpherePatch.uncross).
     * Returns which it was: 1 as given, -1 the other way, 0 not made.
     */
    triangle(a: number, b: number, c: number, wound = 0): number {
        if (a === b || b === c || a === c) return 0;
        const p = this.positions,
            n = this.normals;
        const ax = p[3 * a],
            ay = p[3 * a + 1],
            az = p[3 * a + 2];
        const ux = p[3 * b] - ax,
            uy = p[3 * b + 1] - ay,
            uz = p[3 * b + 2] - az;
        const vx = p[3 * c] - ax,
            vy = p[3 * c + 1] - ay,
            vz = p[3 * c + 2] - az;
        const cx = uy * vz - uz * vy,
            cy = uz * vx - ux * vz,
            cz = ux * vy - uy * vx;
        if (cx * cx + cy * cy + cz * cz < 1e-18) return 0;
        const facing =
            wound ||
            cx * (n[3 * a] + n[3 * b] + n[3 * c]) +
                cy * (n[3 * a + 1] + n[3 * b + 1] + n[3 * c + 1]) +
                cz * (n[3 * a + 2] + n[3 * b + 2] + n[3 * c + 2]);
        if (this.indexCount + 3 > this.indices.length) {
            const indices = new Uint32Array(2 * this.indices.length);
            indices.set(this.indices);
            this.indices = indices;
        }
        this.indices[this.indexCount++] = a;
        if (facing >= 0) {
            this.indices[this.indexCount++] = b;
            this.indices[this.indexCount++] = c;
        } else {
            this.indices[this.indexCount++] = c;
            this.indices[this.indexCount++] = b;
        }
        return facing >= 0 ? 1 : -1;
    }

    /**
     * A sphere patch's triangles. They are all wound the same way in its projection, so they all face the same way
     * as given or all the other way: the fins among them (the last, from `fins` on), which lie across the sphere and
     * whose normals cannot say, are wound as the rest are.
     */
    patchTriangles(made: number[], fins: number, global: Int32Array): void {
        let votes = 0;
        for (let q = 0; q < fins; q += 3) votes += this.triangle(global[made[q]], global[made[q + 1]], global[made[q + 2]]);
        for (let q = fins; q < made.length; q += 3)
            this.triangle(global[made[q]], global[made[q + 1]], global[made[q + 2]], votes < 0 ? -1 : 1);
    }
}

// ---------------------------------------------------------------------------------------------------------------
// Small geometry

/** Two unit vectors at right angles to the unit vector (ax, ay, az) and to each other, into out[0..5]: the same for the same axis. */
function basis(ax: number, ay: number, az: number, out: Float64Array): void {
    const fx = Math.abs(ax),
        fy = Math.abs(ay),
        fz = Math.abs(az);
    // axis x the coordinate axis it is least along
    let x: number, y: number, z: number;
    if (fx <= fy && fx <= fz) {
        x = 0;
        y = az;
        z = -ay;
    } else if (fy <= fz) {
        x = -az;
        y = 0;
        z = ax;
    } else {
        x = ay;
        y = -ax;
        z = 0;
    }
    const l = 1 / Math.hypot(x, y, z);
    x *= l;
    y *= l;
    z *= l;
    out[0] = x;
    out[1] = y;
    out[2] = z;
    out[3] = ay * z - az * y;
    out[4] = az * x - ax * z;
    out[5] = ax * y - ay * x;
}

/** How many segments an arc turning through `delta` on a circle of `radius` Å is drawn with. */
function segments(delta: number, radius: number, edge: number, maxAngle: number): number {
    const step = Math.min(edge / Math.max(radius, 1e-6), maxAngle);
    return Math.max(1, Math.ceil(delta / step - 1e-9));
}

/**
 * The arcs of a circle left by the intervals covered (start in [0, 2π), length under 2π, and what covers each),
 * pushed to `out` four numbers an arc: where it starts and ends (the end may pass 2π), and what covers the circle
 * before its start and after its end. `order` is scratch. At least one interval.
 */
function uncoveredArcs(
    count: number,
    start: Float64Array,
    length: Float64Array,
    cover: Int32Array,
    order: Int32Array,
    out: number[]
): void {
    for (let i = 0; i < count; i++) order[i] = i;
    // insertion sort by start: a few tens at most
    for (let i = 1; i < count; i++) {
        const o = order[i];
        let j = i - 1;
        while (j >= 0 && start[order[j]] > start[o]) {
            order[j + 1] = order[j];
            j--;
        }
        order[j + 1] = o;
    }
    let end = -Infinity,
        endCover = -1;
    for (let i = 0; i < count; i++) {
        const e = start[i] + length[i] - TWO_PI;
        if (e > 0 && e > end) {
            end = e;
            endCover = cover[i];
        }
    }
    const wraps = end > -Infinity;
    for (let q = 0; q < count; q++) {
        const i = order[q];
        if (end === -Infinity) {
            end = start[i] + length[i];
            endCover = cover[i];
            continue;
        }
        if (start[i] > end + ARC_EPS) out.push(end, start[i], endCover, cover[i]);
        if (start[i] + length[i] > end) {
            end = start[i] + length[i];
            endCover = cover[i];
        }
    }
    if (!wraps) {
        const first = order[0];
        if (start[first] + TWO_PI > end + ARC_EPS) out.push(end, start[first] + TWO_PI, endCover, cover[first]);
    }
}

// ---------------------------------------------------------------------------------------------------------------
// A geodesic sphere: what fills the inside of a patch, and an atom on its own

interface GeodesicSphere {
    /** Unit vectors, 3 each. */
    points: Float64Array;
    triangles: Uint32Array;
}

const geodesicSpheres = new Map<number, GeodesicSphere>();

/** An icosahedron with each edge in `frequency` parts, on the unit sphere: 10 f² + 2 points. */
export function geodesicSphere(frequency: number): GeodesicSphere {
    const kept = geodesicSpheres.get(frequency);
    if (kept) return kept;
    const t = (1 + Math.sqrt(5)) / 2;
    const corners = [
        [-1, t, 0],
        [1, t, 0],
        [-1, -t, 0],
        [1, -t, 0],
        [0, -1, t],
        [0, 1, t],
        [0, -1, -t],
        [0, 1, -t],
        [t, 0, -1],
        [t, 0, 1],
        [-t, 0, -1],
        [-t, 0, 1],
    ];
    const faces = [
        [0, 11, 5],
        [0, 5, 1],
        [0, 1, 7],
        [0, 7, 10],
        [0, 10, 11],
        [1, 5, 9],
        [5, 11, 4],
        [11, 10, 2],
        [10, 7, 6],
        [7, 1, 8],
        [3, 9, 4],
        [3, 4, 2],
        [3, 2, 6],
        [3, 6, 8],
        [3, 8, 9],
        [4, 9, 5],
        [2, 4, 11],
        [6, 2, 10],
        [8, 6, 7],
        [9, 8, 1],
    ];
    const f = frequency;
    const points: number[] = [];
    const index = new Map<string, number>();
    const pointAt = (x: number, y: number, z: number): number => {
        const l = 1 / Math.hypot(x, y, z);
        x *= l;
        y *= l;
        z *= l;
        const key = `${Math.round(x * 1e6)},${Math.round(y * 1e6)},${Math.round(z * 1e6)}`;
        let i = index.get(key);
        if (i === undefined) {
            i = points.length / 3;
            points.push(x, y, z);
            index.set(key, i);
        }
        return i;
    };
    const triangles: number[] = [];
    for (const [a, b, c] of faces) {
        const A = corners[a],
            B = corners[b],
            C = corners[c];
        const at = (i: number, j: number): number => {
            const k = f - i - j;
            return pointAt(
                (i * A[0] + j * B[0] + k * C[0]) / f,
                (i * A[1] + j * B[1] + k * C[1]) / f,
                (i * A[2] + j * B[2] + k * C[2]) / f
            );
        };
        for (let i = 0; i < f; i++) {
            for (let j = 0; j < f - i; j++) {
                triangles.push(at(i, j), at(i + 1, j), at(i, j + 1));
                if (i + j < f - 1) triangles.push(at(i + 1, j), at(i + 1, j + 1), at(i, j + 1));
            }
        }
    }
    const sphere = { points: Float64Array.from(points), triangles: Uint32Array.from(triangles) };
    geodesicSpheres.set(frequency, sphere);
    return sphere;
}

/** The geodesic sphere whose edges turn through about `angle`. */
function geodesicFrequency(angle: number): number {
    // an icosahedron's edge turns through 63.4°
    return Math.min(24, Math.max(1, Math.ceil(1.1071 / angle)));
}

// ---------------------------------------------------------------------------------------------------------------
// A patch of a sphere - the unit sphere, within some half spaces - from its boundary

/**
 * The points of a patch (unit vectors: its boundary's first, then those inside it), the boundary's segments and the
 * planes that bound it, and their triangulation.
 */
class SpherePatch {
    count = 0;
    x = new Float64Array(1024);
    y = new Float64Array(1024);
    z = new Float64Array(1024);
    /** The planes (up to three) whose circle a boundary point is on; -1 for none. */
    tagA = new Int32Array(1024);
    tagB = new Int32Array(1024);
    tagC = new Int32Array(1024);
    /** A boundary segment (the lower point * 65536 + the higher) and the plane whose circle it is on. */
    readonly segments = new Map<number, number>();
    /** The patch is where normal . u <= offset, for every plane. */
    planeCount = 0;
    planeNormal = new Float64Array(3 * 128);
    planeOffset = new Float64Array(128);
    /** The triangles made: three points each. */
    triangles: number[] = [];
    /** Where in `triangles` the fins start: those between a boundary segment and the two it was split into (uncross). */
    fins = 0;
    private slivers: number[] = [];
    lostSegments = 0;
    private flat = new Float64Array(2048);
    private found = new Set<number>();

    reset(): void {
        this.count = 0;
        this.planeCount = 0;
        this.segments.clear();
        this.triangles.length = 0;
    }

    plane(nx: number, ny: number, nz: number, offset: number): number {
        const m = this.planeCount++;
        if (m >= this.planeOffset.length) {
            const normal = new Float64Array(2 * this.planeNormal.length);
            normal.set(this.planeNormal);
            this.planeNormal = normal;
            const offsets = new Float64Array(2 * this.planeOffset.length);
            offsets.set(this.planeOffset);
            this.planeOffset = offsets;
        }
        this.planeNormal[3 * m] = nx;
        this.planeNormal[3 * m + 1] = ny;
        this.planeNormal[3 * m + 2] = nz;
        this.planeOffset[m] = offset;
        return m;
    }

    point(x: number, y: number, z: number, tag: number): number {
        const i = this.count++;
        if (i >= this.x.length) {
            const grow = (a: Float64Array) => {
                const b = new Float64Array(2 * a.length);
                b.set(a);
                return b;
            };
            const growTags = (a: Int32Array) => {
                const b = new Int32Array(2 * a.length);
                b.set(a);
                return b;
            };
            this.x = grow(this.x);
            this.y = grow(this.y);
            this.z = grow(this.z);
            this.tagA = growTags(this.tagA);
            this.tagB = growTags(this.tagB);
            this.tagC = growTags(this.tagC);
        }
        this.x[i] = x;
        this.y[i] = y;
        this.z[i] = z;
        this.tagA[i] = tag;
        this.tagB[i] = -1;
        this.tagC[i] = -1;
        return i;
    }

    /** Point i is on plane `tag`'s circle too. */
    alsoOn(i: number, tag: number): void {
        if (this.tagA[i] === tag || this.tagB[i] === tag || this.tagC[i] === tag) return;
        if (this.tagA[i] < 0) this.tagA[i] = tag;
        else if (this.tagB[i] < 0) this.tagB[i] = tag;
        else this.tagC[i] = tag;
    }

    segment(i: number, j: number, plane: number): void {
        if (i === j) return;
        this.segments.set(i < j ? i * 65536 + j : j * 65536 + i, plane);
    }

    private on(i: number, plane: number): boolean {
        return this.tagA[i] === plane || this.tagB[i] === plane || this.tagC[i] === plane;
    }

    /**
     * Triangulate: a Delaunay triangulation of the points on the sphere, less the triangles outside the patch. The
     * pole (a unit vector) is what the sphere is projected from, and must not be in the patch: the middle of what
     * a plane cuts off.
     */
    triangulate(px: number, py: number, pz: number): void {
        this.triangles.length = 0;
        this.slivers.length = 0;
        this.fins = 0;
        if (this.count < 3) return;
        const e = SpherePatch.frame;
        basis(px, py, pz, e);
        for (let round = 0; ; round++) {
            const n = this.count;
            if (n > 65535) throw new Error("a surface patch of more than 65535 points");
            if (2 * n > this.flat.length) this.flat = new Float64Array(4 * n);
            const flat = this.flat;
            const { x, y, z } = this;
            for (let i = 0; i < n; i++) {
                const scale = 1 / Math.max(1e-12, 1 - (x[i] * px + y[i] * py + z[i] * pz));
                flat[2 * i] = (x[i] * e[0] + y[i] * e[1] + z[i] * e[2]) * scale;
                flat[2 * i + 1] = (x[i] * e[3] + y[i] * e[4] + z[i] * e[5]) * scale;
            }
            // A corner of the patch thinner than a chord is out: left alone, the chord would cut it off, and the patch
            // there would be the triangle on the wrong side of the chord
            if (round < 6 && this.uncross(px, py, pz, e, true)) continue;
            const delaunay = new Delaunator(flat.subarray(0, 2 * n));
            const made = delaunay.triangles;
            this.classify(made, delaunay.halfedges, px, py, pz, e);
            if (this.found.size < this.segments.size) {
                // A boundary segment is not an edge of the triangulation: where two arcs meet at a narrow angle, a
                // point of one can lie between the other's chord and its arc. Put it in (flipping the edges that
                // cross it) and look again.
                for (const key of this.segments.keys()) {
                    if (!this.found.has(key)) this.insert(made, delaunay.halfedges, Math.floor(key / 65536), key % 65536);
                }
                this.classify(made, delaunay.halfedges, px, py, pz, e);
            }
            // Still not: two boundary segments cross each other, where two arcs come nearer than their chords
            // cut their corners. More points on the arc whose chord is crossed, and again.
            if (this.found.size === this.segments.size || round >= 6 || !this.uncross(px, py, pz, e)) break;
        }
        this.lostSegments += this.segments.size - this.found.size;
        // The fins. Each goes on from the patch's triangle at the segment a - f (or f - b), so it has that edge the
        // other way round: then one winding faces all of the patch's triangles, fins and all, the same way.
        this.fins = this.triangles.length;
        const t = this.triangles;
        for (let q = 0; q < this.slivers.length; q += 3) {
            const a = this.slivers[q],
                f = this.slivers[q + 1],
                b = this.slivers[q + 2];
            // 1: the patch has a -> f or f -> b, -1: the reverse of one, 0: neither found
            let along = 0;
            for (let i = 0; i < this.fins && along === 0; i += 3) {
                for (let k = 0; k < 3; k++) {
                    const p = t[i + k],
                        r = t[i + ((k + 1) % 3)];
                    if ((p === a && r === f) || (p === f && r === b)) along = 1;
                    else if ((p === f && r === a) || (p === b && r === f)) along = -1;
                }
            }
            if (along > 0) t.push(a, b, f);
            else t.push(a, f, b);
        }
    }

    /**
     * Where a boundary segment that could not be made crosses another: the arcs do not cross, but one's chord cuts
     * off a corner that an end of the other is in. A point more on that arc, beside that end (the nearest point of
     * the arc to it), so that the two no longer cross. The neighbouring patch has no point there: the fin between
     * its chord and the two new ones is made a triangle too, which leaves no gap. True if anything was added.
     */
    private uncross(px: number, py: number, pz: number, e: Float64Array, corners = false): boolean {
        const flat = this.flat;
        const orient = (a: number, b: number, c: number) =>
            (flat[2 * b] - flat[2 * a]) * (flat[2 * c + 1] - flat[2 * a + 1]) -
            (flat[2 * b + 1] - flat[2 * a + 1]) * (flat[2 * c] - flat[2 * a]);
        const normal = this.planeNormal,
            offset = this.planeOffset;
        // Whether the point (vx, vy) of the projection is on the side of the chord from (ax, ay) to (bx, by), of
        // this plane's circle, that the patch is not on: as classify has it
        const beyond = (plane: number, ax: number, ay: number, bx: number, by: number, vx: number, vy: number) => {
            const n1 = normal[3 * plane] * e[0] + normal[3 * plane + 1] * e[1] + normal[3 * plane + 2] * e[2];
            const n2 = normal[3 * plane] * e[3] + normal[3 * plane + 1] * e[4] + normal[3 * plane + 2] * e[5];
            const w = normal[3 * plane] * px + normal[3 * plane + 1] * py + normal[3 * plane + 2] * pz - offset[plane];
            const qx = bx - ax,
                qy = by - ay;
            return (qx * (-n2 - w * ay) - qy * (-n1 - w * ax)) * (qx * (vy - ay) - qy * (vx - ax)) < 0;
        };
        const at = SpherePatch.split;
        // The point to split the segment a - b of this plane's circle at, to clear point v: into `at`, with whether
        // v is then on the patch's side of both halves. False if there is no such point between a and b.
        const splitFor = (a: number, b: number, plane: number, v: number): boolean => {
            const nx = normal[3 * plane],
                ny = normal[3 * plane + 1],
                nz = normal[3 * plane + 2];
            const c = offset[plane];
            // The nearest point of the plane's circle to v
            const along = nx * this.x[v] + ny * this.y[v] + nz * this.z[v];
            let fx = this.x[v] - along * nx,
                fy = this.y[v] - along * ny,
                fz = this.z[v] - along * nz;
            const l = Math.hypot(fx, fy, fz);
            if (l < 1e-9) return false;
            const sine = Math.sqrt(Math.max(0, 1 - c * c)) / l;
            fx = c * nx + sine * fx;
            fy = c * ny + sine * fy;
            fz = c * nz + sine * fz;
            // Between the segment's ends, and not at one of them
            const ux = this.x[b] - this.x[a],
                uy = this.y[b] - this.y[a],
                uz = this.z[b] - this.z[a];
            const t = ((fx - this.x[a]) * ux + (fy - this.y[a]) * uy + (fz - this.z[a]) * uz) / (ux * ux + uy * uy + uz * uz);
            if (!(t > 1e-3 && t < 1 - 1e-3)) return false;
            const scale = 1 / Math.max(1e-12, 1 - (fx * px + fy * py + fz * pz));
            const gx = (fx * e[0] + fy * e[1] + fz * e[2]) * scale,
                gy = (fx * e[3] + fy * e[4] + fz * e[5]) * scale;
            at[0] = fx;
            at[1] = fy;
            at[2] = fz;
            at[3] =
                beyond(plane, flat[2 * a], flat[2 * a + 1], gx, gy, flat[2 * v], flat[2 * v + 1]) ||
                beyond(plane, gx, gy, flat[2 * b], flat[2 * b + 1], flat[2 * v], flat[2 * v + 1])
                    ? 0
                    : 1;
            return true;
        };
        // Segment (two points), plane and where, for each split; one for a segment
        const splits: number[] = [];
        const split = (a: number, b: number, plane: number, v: number, sure: boolean): boolean => {
            for (let i = 0; i < splits.length; i += 6) if (splits[i] === a && splits[i + 1] === b) return true;
            if (!splitFor(a, b, plane, v) || (sure && at[3] === 0)) return false;
            splits.push(a, b, plane, at[0], at[1], at[2]);
            return true;
        };
        if (corners) {
            // Before there is a triangulation: a boundary point in the corner that a chord cuts off. Only a circle
            // the patch is inside of, in the projection, has such corners: one the pole is in the cap of.
            for (const [key, plane] of this.segments) {
                if (normal[3 * plane] * px + normal[3 * plane + 1] * py + normal[3 * plane + 2] * pz - offset[plane] <= 0) continue;
                const a = Math.floor(key / 65536),
                    b = key % 65536;
                const ax = flat[2 * a],
                    ay = flat[2 * a + 1],
                    bx = flat[2 * b],
                    by = flat[2 * b + 1];
                for (let v = 0; v < this.count; v++) {
                    if (v === a || v === b || this.tagA[v] < 0) continue;
                    if (beyond(plane, ax, ay, bx, by, flat[2 * v], flat[2 * v + 1]) && split(a, b, plane, v, false)) break;
                }
            }
        }
        for (const [key, lostPlane] of this.segments) {
            if (corners || this.found.has(key)) continue;
            const p = Math.floor(key / 65536),
                q = key % 65536;
            for (const [other, plane] of this.segments) {
                const a = Math.floor(other / 65536),
                    b = other % 65536;
                if (a === p || a === q || b === p || b === q) continue;
                if (orient(p, q, a) * orient(p, q, b) >= 0 || orient(a, b, p) * orient(a, b, q) >= 0) continue;
                // One end of each is on the side of the other's chord that the patch is not: in the corner that
                // chord cuts off, if it is the cause. The split that clears its end, if either does; if neither
                // (the arcs are closer still), any that can be made, for the next round to add to.
                const v = beyond(plane, flat[2 * a], flat[2 * a + 1], flat[2 * b], flat[2 * b + 1], flat[2 * p], flat[2 * p + 1]) ? p : q;
                const u = beyond(lostPlane, flat[2 * p], flat[2 * p + 1], flat[2 * q], flat[2 * q + 1], flat[2 * a], flat[2 * a + 1])
                    ? a
                    : b;
                if (split(a, b, plane, v, true) || split(p, q, lostPlane, u, true)) continue;
                if (!split(a, b, plane, v, false)) split(p, q, lostPlane, u, false);
            }
        }
        for (let i = 0; i < splits.length; i += 6) {
            const a = splits[i],
                b = splits[i + 1],
                plane = splits[i + 2];
            const f = this.point(splits[i + 3], splits[i + 4], splits[i + 5], plane);
            this.segments.delete(a * 65536 + b);
            this.segment(a, f, plane);
            this.segment(f, b, plane);
            this.slivers.push(a, f, b);
        }
        return splits.length > 0;
    }

    private static readonly split = new Float64Array(4);

    /** Make the segment from point p to point q an edge of the triangulation, by flipping the edges that cross it. */
    private insert(triangles: Uint32Array, halfedges: Int32Array, p: number, q: number): void {
        const flat = this.flat;
        const orient = (a: number, b: number, c: number) =>
            (flat[2 * b] - flat[2 * a]) * (flat[2 * c + 1] - flat[2 * a + 1]) -
            (flat[2 * b + 1] - flat[2 * a + 1]) * (flat[2 * c] - flat[2 * a]);
        const crosses = (a: number, b: number) =>
            a !== p && a !== q && b !== p && b !== q && orient(p, q, a) * orient(p, q, b) < 0 && orient(a, b, p) * orient(a, b, q) < 0;
        const link = (a: number, b: number) => {
            halfedges[a] = b;
            if (b >= 0) halfedges[b] = a;
        };
        // A flip that leaves an edge still crossing is taken only when there is no other to make.
        let allowCrossing = false;
        for (let pass = 0; pass < 64; pass++) {
            let crossing = false,
                flipped = false;
            for (let a = 0; a < triangles.length; a++) {
                const b = halfedges[a];
                if (b < a) continue;
                const a0 = a - (a % 3),
                    al = a0 + ((a + 1) % 3),
                    ar = a0 + ((a + 2) % 3);
                const b0 = b - (b % 3),
                    bl = b0 + ((b + 2) % 3);
                const from = triangles[a],
                    to = triangles[al];
                if (!crosses(from, to)) continue;
                crossing = true;
                const p0 = triangles[ar],
                    p1 = triangles[bl];
                // Only a convex pair of triangles can swap its diagonal
                if (orient(p0, p1, from) * orient(p0, p1, to) >= 0) continue;
                if (crosses(p0, p1) && !allowCrossing) continue;
                triangles[a] = p1;
                triangles[b] = p0;
                const beyond = halfedges[bl],
                    before = halfedges[ar];
                link(a, beyond);
                link(b, before);
                link(ar, bl);
                flipped = true;
            }
            if (!crossing) return;
            if (flipped) allowCrossing = false;
            else if (allowCrossing) return;
            else allowCrossing = true;
        }
    }

    /**
     * Which of the triangles are the patch's (to this.triangles), and which boundary segments they have (this.found).
     *
     * A triangle with a boundary segment is the patch's or not by which side of the segment it is on. The others are
     * what their neighbours are: the boundary segments are the only edges between the patch and the rest, so the
     * answer spreads from the triangles that have one across every edge that is not one. Asking instead where the
     * middle of such a triangle is fails where the triangulation is coarse: the middle of a thin triangle between
     * two boundary points can lie between a segment's chord and its arc, outside the patch that the triangle is in.
     * That is only asked of triangles the boundary's cannot be reached from (a patch with no boundary).
     */
    private classify(made: Uint32Array, halfedges: Int32Array, px: number, py: number, pz: number, e: Float64Array): void {
        const { x, y, z, flat } = this;
        const normal = this.planeNormal,
            offset = this.planeOffset,
            planes = this.planeCount;
        const segments = this.segments;
        const found = this.found;
        found.clear();
        this.triangles.length = 0;
        const count = Math.floor(made.length / 3);
        if (count > this.state.length) {
            this.state = new Uint8Array(2 * count);
            this.stack = new Int32Array(2 * count);
        }
        // 0 not known, 1 the patch's, 2 not
        const state = this.state,
            stack = this.stack;
        let top = 0;
        for (let i = 0; i < count; i++) {
            const t = 3 * i;
            const a = made[t],
                b = made[t + 1],
                c = made[t + 2];
            let inside = true,
                bounded = false;
            for (let k = 0; k < 3 && inside; k++) {
                const p = k === 0 ? a : k === 1 ? b : c,
                    q = k === 0 ? b : k === 1 ? c : a,
                    s = k === 0 ? c : k === 1 ? a : b;
                const key = p < q ? p * 65536 + q : q * 65536 + p;
                const plane = segments.get(key);
                if (plane === undefined) continue;
                bounded = true;
                found.add(key);
                // The triangle on the far side of a boundary segment is not the patch's. It is the flat one across
                // the circle if the circle has another point there; if it has none (an arc of one segment), it
                // goes to some far point of the patch, across what the plane cuts off. In the projection the
                // circle is a circle, the patch outside it - or inside it, if the pole is in what the plane cuts
                // off - and the patch's triangle is the one on the arc's side of the segment: away from the
                // circle's centre, or towards it. The centre is -(n1, n2) / w, which this does not divide by.
                if (this.on(s, plane)) {
                    inside = false;
                    break;
                }
                const n1 = normal[3 * plane] * e[0] + normal[3 * plane + 1] * e[1] + normal[3 * plane + 2] * e[2];
                const n2 = normal[3 * plane] * e[3] + normal[3 * plane + 1] * e[4] + normal[3 * plane + 2] * e[5];
                const w = normal[3 * plane] * px + normal[3 * plane + 1] * py + normal[3 * plane + 2] * pz - offset[plane];
                const qx = flat[2 * q] - flat[2 * p],
                    qy = flat[2 * q + 1] - flat[2 * p + 1];
                const towardsCentre = qx * (-n2 - w * flat[2 * p + 1]) - qy * (-n1 - w * flat[2 * p]);
                const towardsThird = qx * (flat[2 * s + 1] - flat[2 * p + 1]) - qy * (flat[2 * s] - flat[2 * p]);
                if (towardsCentre * towardsThird <= 0) inside = false;
            }
            state[i] = 0;
            if (bounded) {
                // The break above can leave a segment of this triangle's unseen
                if (!inside) {
                    for (let k = 0; k < 3; k++) {
                        const p = made[t + k],
                            q = made[t + ((k + 1) % 3)];
                        const key = p < q ? p * 65536 + q : q * 65536 + p;
                        if (segments.has(key)) found.add(key);
                    }
                }
                state[i] = inside ? 1 : 2;
                stack[top++] = i;
            } else {
                // All three on one circle, none of its segments: the flat triangle across it
                const shared = (tag: number) => tag >= 0 && this.on(b, tag) && this.on(c, tag);
                if (shared(this.tagA[a]) || shared(this.tagB[a]) || shared(this.tagC[a])) state[i] = 2;
            }
        }
        while (top > 0) {
            const i = stack[--top];
            for (let k = 0; k < 3; k++) {
                const h = 3 * i + k;
                const o = halfedges[h];
                if (o < 0) continue;
                const n = Math.floor(o / 3);
                if (state[n] !== 0) continue;
                const p = made[h],
                    q = made[3 * i + ((k + 1) % 3)];
                if (segments.has(p < q ? p * 65536 + q : q * 65536 + p)) continue;
                state[n] = state[i];
                stack[top++] = n;
            }
        }
        for (let i = 0; i < count; i++) {
            const t = 3 * i;
            const a = made[t],
                b = made[t + 1],
                c = made[t + 2];
            if (state[i] === 0) {
                // The middle of the triangle as the projection has it, back on the sphere
                const fx = (flat[2 * a] + flat[2 * b] + flat[2 * c]) / 3,
                    fy = (flat[2 * a + 1] + flat[2 * b + 1] + flat[2 * c + 1]) / 3;
                const f2 = fx * fx + fy * fy;
                const gx = (2 * fx * e[0] + 2 * fy * e[3] + (f2 - 1) * px) / (f2 + 1),
                    gy = (2 * fx * e[1] + 2 * fy * e[4] + (f2 - 1) * py) / (f2 + 1),
                    gz = (2 * fx * e[2] + 2 * fy * e[5] + (f2 - 1) * pz) / (f2 + 1);
                state[i] = 1;
                for (let m = 0; m < planes; m++) {
                    if (normal[3 * m] * gx + normal[3 * m + 1] * gy + normal[3 * m + 2] * gz - offset[m] > 1e-9) {
                        state[i] = 2;
                        break;
                    }
                }
            }
            if (state[i] === 1) this.triangles.push(a, b, c);
        }
    }

    private state = new Uint8Array(1024);
    private stack = new Int32Array(1024);
    private static readonly frame = new Float64Array(6);
}
// ---------------------------------------------------------------------------------------------------------------
// Each vertex's atoms

/**
 * For each vertex, the atom whose sphere it is nearest, the nearest atom of another residue within `band` of it and
 * the share, and its nearest ANALYTIC_COLOUR_ATOMS atoms: as the smooth surface's vertex_atoms (smooth-surface.cc).
 */
export function vertexAtoms(
    positions: Float32Array,
    vertexCount: number,
    atoms: Float32Array,
    residueOf: Int32Array,
    band: number
): { atom: Int32Array; other: Int32Array; weight: Float32Array; near: Int32Array; nearGap: Float32Array } {
    const K = ANALYTIC_COLOUR_ATOMS;
    const atom = new Int32Array(vertexCount).fill(-1),
        other = new Int32Array(vertexCount).fill(-1);
    const weight = new Float32Array(vertexCount).fill(1);
    const near = new Int32Array(K * vertexCount).fill(-1),
        nearGap = new Float32Array(K * vertexCount);
    const count = atoms.length >> 2;
    if (count === 0) return { atom, other, weight, near, nearGap };
    let rMax = 0;
    const low = [Infinity, Infinity, Infinity],
        high = [-Infinity, -Infinity, -Infinity];
    for (let a = 0; a < count; a++) {
        rMax = Math.max(rMax, atoms[4 * a + 3]);
        for (let k = 0; k < 3; k++) {
            low[k] = Math.min(low[k], atoms[4 * a + k]);
            high[k] = Math.max(high[k], atoms[4 * a + k]);
        }
    }
    const cell = rMax + band + 1e-3;
    const nx = Math.max(1, Math.floor((high[0] - low[0]) / cell) + 1),
        ny = Math.max(1, Math.floor((high[1] - low[1]) / cell) + 1),
        nz = Math.max(1, Math.floor((high[2] - low[2]) / cell) + 1);
    const cellOf = (v: number, k: number, n: number) => Math.min(n - 1, Math.max(0, Math.floor((v - low[k]) / cell)));
    const starts = new Uint32Array(nx * ny * nz + 1);
    const cells = new Uint32Array(count);
    for (let a = 0; a < count; a++) {
        const c = (cellOf(atoms[4 * a + 2], 2, nz) * ny + cellOf(atoms[4 * a + 1], 1, ny)) * nx + cellOf(atoms[4 * a], 0, nx);
        cells[a] = c;
        starts[c + 1]++;
    }
    for (let c = 0; c < nx * ny * nz; c++) starts[c + 1] += starts[c];
    const fill = starts.slice(0, nx * ny * nz);
    const sorted = new Uint32Array(count);
    for (let a = 0; a < count; a++) sorted[fill[cells[a]]++] = a;

    for (let v = 0; v < vertexCount; v++) {
        const x = positions[3 * v],
            y = positions[3 * v + 1],
            z = positions[3 * v + 2];
        const ci = cellOf(x, 0, nx),
            cj = cellOf(y, 1, ny),
            ck = cellOf(z, 2, nz);
        const base = K * v;
        let kept = 0;
        let best = -1,
            g1 = Infinity;
        for (let k = Math.max(0, ck - 1); k <= Math.min(nz - 1, ck + 1); k++)
            for (let j = Math.max(0, cj - 1); j <= Math.min(ny - 1, cj + 1); j++)
                for (let i = Math.max(0, ci - 1); i <= Math.min(nx - 1, ci + 1); i++) {
                    const c = (k * ny + j) * nx + i;
                    for (let s = starts[c]; s < starts[c + 1]; s++) {
                        const a = sorted[s];
                        const dx = x - atoms[4 * a],
                            dy = y - atoms[4 * a + 1],
                            dz = z - atoms[4 * a + 2];
                        const d2 = dx * dx + dy * dy + dz * dz,
                            reach = atoms[4 * a + 3] + band;
                        if (d2 > reach * reach) continue;
                        const g = Math.sqrt(d2) - atoms[4 * a + 3];
                        if (g < g1) {
                            g1 = g;
                            best = a;
                        }
                        if (kept === K && g >= nearGap[base + K - 1]) continue;
                        let slot = Math.min(kept, K - 1);
                        while (slot > 0 && nearGap[base + slot - 1] > g) {
                            near[base + slot] = near[base + slot - 1];
                            nearGap[base + slot] = nearGap[base + slot - 1];
                            slot--;
                        }
                        near[base + slot] = a;
                        nearGap[base + slot] = g;
                        if (kept < K) kept++;
                    }
                }
        if (best < 0) continue;
        atom[v] = best;
        // The nearest atom of another residue: among those kept if one is, which it nearly always is
        const residue = residueOf[best];
        let second = -1,
            g2 = Infinity;
        for (let k = 1; k < kept; k++) {
            if (residueOf[near[base + k]] !== residue) {
                second = near[base + k];
                g2 = nearGap[base + k];
                break;
            }
        }
        if (second < 0 && kept === K) {
            for (let k = Math.max(0, ck - 1); k <= Math.min(nz - 1, ck + 1); k++)
                for (let j = Math.max(0, cj - 1); j <= Math.min(ny - 1, cj + 1); j++)
                    for (let i = Math.max(0, ci - 1); i <= Math.min(nx - 1, ci + 1); i++) {
                        const c = (k * ny + j) * nx + i;
                        for (let s = starts[c]; s < starts[c + 1]; s++) {
                            const a = sorted[s];
                            if (residueOf[a] === residue) continue;
                            const dx = x - atoms[4 * a],
                                dy = y - atoms[4 * a + 1],
                                dz = z - atoms[4 * a + 2];
                            const g = Math.sqrt(dx * dx + dy * dy + dz * dz) - atoms[4 * a + 3];
                            if (g < g2) {
                                g2 = g;
                                second = a;
                            }
                        }
                    }
        }
        if (second < 0 || g2 > band) continue;
        const d1 = Math.max(0, g1),
            d2 = Math.max(0, g2);
        other[v] = second;
        weight[v] = d1 + d2 > 0 ? d2 / (d1 + d2) : 0.5;
    }
    return { atom, other, weight, near, nearGap };
}

// ---------------------------------------------------------------------------------------------------------------
// The surface

/**
 * The solvent-excluded surface of `atoms` (x, y, z and radius per atom, Å) for a probe of radius `probe` Å - or,
 * with no probe, the surface of the atoms' spheres themselves. `residueOf`: a residue number per atom, for
 * each vertex's share between residues.
 */
export function buildAnalyticSurface(
    atoms: Float32Array,
    residueOf: Int32Array,
    probe: number,
    options: AnalyticSurfaceOptions = {}
): AnalyticSurface {
    const started = now();
    const edge = Math.max(0.05, options.edge ?? analyticSurfaceDefaults.edge);
    const maxAngle = Math.min(1, Math.max(0.05, options.maxAngle ?? analyticSurfaceDefaults.maxAngle));
    const rp = Math.max(0, probe);
    const rolled = rp > 1e-6;
    const band = options.band ?? Math.max(rp, 1.4);
    const n = atoms.length >> 2;
    const mesh = new MeshBuilder();
    const stats: AnalyticSurfaceStats = {
        atoms: n,
        exposedAtoms: 0,
        arcs: 0,
        freeCircles: 0,
        spindles: 0,
        probes: 0,
        cutProbes: 0,
        looseProbes: 0,
        lostBoundaryEdges: 0,
        vertices: 0,
        triangles: 0,
        msNeighbours: 0,
        msArcs: 0,
        msConvex: 0,
        msSaddles: 0,
        msConcave: 0,
        msVertexAtoms: 0,
        msTotal: 0,
    };

    // The atoms, nudged; and their spheres grown by the probe.
    const X = new Float64Array(n),
        Y = new Float64Array(n),
        Z = new Float64Array(n),
        radius = new Float64Array(n),
        R = new Float64Array(n);
    let rMax = 0;
    for (let i = 0; i < n; i++) {
        const nudge = (salt: number) => ((Math.imul(i + 1, salt) >>> 0) / 4294967296 - 0.5) * 2e-4;
        X[i] = atoms[4 * i] + nudge(2654435761);
        Y[i] = atoms[4 * i + 1] + nudge(2246822519);
        Z[i] = atoms[4 * i + 2] + nudge(3266489917);
        radius[i] = atoms[4 * i + 3];
        R[i] = radius[i] + rp;
        if (radius[i] > 0) rMax = Math.max(rMax, R[i]);
    }

    // 1. Neighbours ------------------------------------------------------------------------------------------
    let mark = now();
    const dropped = new Uint8Array(n);
    for (let i = 0; i < n; i++) if (!(radius[i] > 0) || !isFinite(X[i] + Y[i] + Z[i])) dropped[i] = 1;
    const cell = Math.max(1e-3, 2 * rMax);
    let lx = Infinity,
        ly = Infinity,
        lz = Infinity,
        hx = -Infinity,
        hy = -Infinity,
        hz = -Infinity;
    for (let i = 0; i < n; i++) {
        if (dropped[i]) continue;
        lx = Math.min(lx, X[i]);
        ly = Math.min(ly, Y[i]);
        lz = Math.min(lz, Z[i]);
        hx = Math.max(hx, X[i]);
        hy = Math.max(hy, Y[i]);
        hz = Math.max(hz, Z[i]);
    }
    const gx = Math.max(1, Math.floor((hx - lx) / cell) + 1),
        gy = Math.max(1, Math.floor((hy - ly) / cell) + 1),
        gz = Math.max(1, Math.floor((hz - lz) / cell) + 1);
    const cellCount = isFinite(lx) ? gx * gy * gz : 0;
    const cellStart = new Uint32Array(cellCount + 1);
    const atomCell = new Int32Array(n).fill(-1);
    for (let i = 0; i < n; i++) {
        if (dropped[i]) continue;
        const c = (Math.floor((Z[i] - lz) / cell) * gy + Math.floor((Y[i] - ly) / cell)) * gx + Math.floor((X[i] - lx) / cell);
        atomCell[i] = c;
        cellStart[c + 1]++;
    }
    for (let c = 0; c < cellCount; c++) cellStart[c + 1] += cellStart[c];
    const cellFill = cellStart.slice(0, cellCount);
    const cellAtoms = new Int32Array(n);
    for (let i = 0; i < n; i++) if (atomCell[i] >= 0) cellAtoms[cellFill[atomCell[i]]++] = i;

    const forNear = (i: number, visit: (j: number, d: number) => void): void => {
        const ci = Math.floor((X[i] - lx) / cell),
            cj = Math.floor((Y[i] - ly) / cell),
            ck = Math.floor((Z[i] - lz) / cell);
        for (let k = Math.max(0, ck - 1); k <= Math.min(gz - 1, ck + 1); k++)
            for (let j = Math.max(0, cj - 1); j <= Math.min(gy - 1, cj + 1); j++)
                for (let l = Math.max(0, ci - 1); l <= Math.min(gx - 1, ci + 1); l++) {
                    const c = (k * gy + j) * gx + l;
                    for (let s = cellStart[c]; s < cellStart[c + 1]; s++) {
                        const o = cellAtoms[s];
                        if (o === i) continue;
                        const dx = X[o] - X[i],
                            dy = Y[o] - Y[i],
                            dz = Z[o] - Z[i];
                        const d2 = dx * dx + dy * dy + dz * dz,
                            reach = R[i] + R[o];
                        if (d2 < reach * reach) visit(o, Math.sqrt(d2));
                    }
                }
    };
    // An atom whose grown sphere is inside another's has no part in the surface (of two the same, the later).
    for (let i = 0; i < n; i++) {
        if (dropped[i]) continue;
        forNear(i, (j, d) => {
            if (d + R[i] <= R[j] && !(d + R[j] <= R[i] && j > i)) dropped[i] = 1;
        });
    }
    // Each atom's neighbours, nearest first: the nearest cover most, so a buried circle is known buried soonest.
    const neighbourStart = new Uint32Array(n + 1);
    let neighbours = new Int32Array(Math.max(1024, 32 * n));
    {
        const found: number[] = [],
            distance: number[] = [];
        let total = 0;
        for (let i = 0; i < n; i++) {
            neighbourStart[i] = total;
            if (dropped[i]) continue;
            found.length = 0;
            distance.length = 0;
            forNear(i, (j, d) => {
                if (!dropped[j]) {
                    found.push(j);
                    distance.push(d);
                }
            });
            const order = found.map((_, k) => k).sort((a, b) => distance[a] - distance[b]);
            if (total + order.length > neighbours.length) {
                const grown = new Int32Array(Math.max(2 * neighbours.length, total + order.length));
                grown.set(neighbours);
                neighbours = grown;
            }
            for (const k of order) neighbours[total++] = found[k];
        }
        neighbourStart[n] = total;
    }
    stats.msNeighbours = now() - mark;

    // 2. Circles, their exposed arcs, and the probe positions at the arcs' ends ---------------------------------
    mark = now();
    // A circle: its two atoms (i < j), centre, axis (from i to j), two vectors across it, radius, and how far along
    // the axis its plane is from i and from j.
    const circleI: number[] = [],
        circleJ: number[] = [],
        circleGeometry: number[] = [];
    const CIRCLE = 15;
    // An arc: its circle, from and to (angles), how many segments, and the probe position at each end (-1: a whole circle).
    const arcCircle: number[] = [],
        arcFrom: number[] = [],
        arcTo: number[] = [],
        arcSegments: number[] = [],
        arcProbeFrom: number[] = [],
        arcProbeTo: number[] = [];
    const atomArcs: (number[] | undefined)[] = new Array(n);
    // A probe position: its three atoms (a < b < c) and where it is.
    const probeA: number[] = [],
        probeB: number[] = [],
        probeC: number[] = [],
        probeX: number[] = [],
        probeY: number[] = [],
        probeZ: number[] = [];
    const probeFound: number[] = [];
    const probeIndex = new Map<number, number[]>();
    const probeAt = (i: number, j: number, k: number, x: number, y: number, z: number): number => {
        let a = i,
            b = j,
            c = k;
        if (a > b) {
            const t = a;
            a = b;
            b = t;
        }
        if (b > c) {
            const t = b;
            b = c;
            c = t;
        }
        if (a > b) {
            const t = a;
            a = b;
            b = t;
        }
        // Which side of its three atoms' plane it is on: there is one each side.
        const ux = X[b] - X[a],
            uy = Y[b] - Y[a],
            uz = Z[b] - Z[a],
            vx = X[c] - X[a],
            vy = Y[c] - Y[a],
            vz = Z[c] - Z[a];
        const side = (uy * vz - uz * vy) * (x - X[a]) + (uz * vx - ux * vz) * (y - Y[a]) + (ux * vy - uy * vx) * (z - Z[a]) >= 0 ? 1 : 0;
        const key = a * n + b,
            code = 2 * c + side;
        let list = probeIndex.get(key);
        if (!list) {
            list = [];
            probeIndex.set(key, list);
        }
        for (let q = 0; q < list.length; q += 2) {
            if (list[q] === code) {
                probeFound[list[q + 1]]++;
                return list[q + 1];
            }
        }
        const p = probeA.length;
        probeA.push(a);
        probeB.push(b);
        probeC.push(c);
        probeX.push(x);
        probeY.push(y);
        probeZ.push(z);
        probeFound.push(1);
        list.push(code, p);
        return p;
    };
    {
        const e = new Float64Array(6);
        let capacity = 256;
        let coverStart = new Float64Array(capacity),
            coverLength = new Float64Array(capacity),
            coverBy = new Int32Array(capacity),
            order = new Int32Array(capacity);
        const arcs: number[] = [];
        const BIN = TWO_PI / 64;
        for (let i = 0; i < n; i++) {
            if (dropped[i]) continue;
            const begin = neighbourStart[i],
                end = neighbourStart[i + 1];
            if (end - begin > capacity) {
                capacity = 2 * (end - begin);
                coverStart = new Float64Array(capacity);
                coverLength = new Float64Array(capacity);
                coverBy = new Int32Array(capacity);
                order = new Int32Array(capacity);
            }
            for (let s = begin; s < end; s++) {
                const j = neighbours[s];
                if (j < i) continue;
                let ax = X[j] - X[i],
                    ay = Y[j] - Y[i],
                    az = Z[j] - Z[i];
                const d = Math.hypot(ax, ay, az);
                if (d < 1e-9) continue;
                ax /= d;
                ay /= d;
                az /= d;
                const ti = (d * d + R[i] * R[i] - R[j] * R[j]) / (2 * d);
                const rho2 = R[i] * R[i] - ti * ti;
                if (rho2 < 1e-12) continue;
                const rho = Math.sqrt(rho2);
                const mx = X[i] + ti * ax,
                    my = Y[i] + ti * ay,
                    mz = Z[i] + ti * az;
                basis(ax, ay, az, e);
                // What of the circle each other neighbour's grown sphere covers. 64 bins say when it is all
                // covered without working out the arcs: most circles are, after a few neighbours.
                let covered = 0,
                    low = 0,
                    high = 0,
                    buried = false;
                for (let q = begin; q < end; q++) {
                    const k = neighbours[q];
                    if (k === j) continue;
                    const vx = mx - X[k],
                        vy = my - Y[k],
                        vz = mz - Z[k];
                    const c = R[k] * R[k] - (vx * vx + vy * vy + vz * vz) - rho2;
                    const a = 2 * rho * (vx * e[0] + vy * e[1] + vz * e[2]),
                        b = 2 * rho * (vx * e[3] + vy * e[4] + vz * e[5]);
                    const h = Math.sqrt(a * a + b * b);
                    if (c <= -h) continue;
                    if (c >= h) {
                        buried = true;
                        break;
                    }
                    // inside sphere k where a cos θ + b sin θ < c
                    const half = Math.acos(c / h);
                    let from = Math.atan2(b, a) + half;
                    if (from < 0) from += TWO_PI;
                    else if (from >= TWO_PI) from -= TWO_PI;
                    const length = TWO_PI - 2 * half;
                    if (length < ARC_EPS) continue;
                    coverStart[covered] = from;
                    coverLength[covered] = length;
                    coverBy[covered] = k;
                    covered++;
                    const last = Math.floor((from + length) / BIN) - 1;
                    for (let bin = Math.ceil(from / BIN); bin <= last; bin++) {
                        const bit = bin & 63;
                        if (bit < 32) low |= 1 << bit;
                        else high |= 1 << (bit - 32);
                    }
                    if (low === -1 && high === -1) {
                        buried = true;
                        break;
                    }
                }
                if (buried) continue;
                arcs.length = 0;
                if (covered > 0) {
                    uncoveredArcs(covered, coverStart, coverLength, coverBy, order, arcs);
                    if (arcs.length === 0) continue;
                }
                const circle = circleI.length;
                circleI.push(i);
                circleJ.push(j);
                circleGeometry.push(mx, my, mz, ax, ay, az, e[0], e[1], e[2], e[3], e[4], e[5], rho, ti, d - ti);
                // The saddle is widest where it meets the atoms: what its arc is drawn by.
                const drawn = rho * Math.max(radius[i] / R[i], radius[j] / R[j]);
                const add = (from: number, to: number, probeFrom: number, probeTo: number) => {
                    const arc = arcCircle.length;
                    arcCircle.push(circle);
                    arcFrom.push(from);
                    arcTo.push(to);
                    arcSegments.push(Math.max(probeFrom < 0 ? 3 : 1, segments(to - from, drawn, edge, maxAngle)));
                    arcProbeFrom.push(probeFrom);
                    arcProbeTo.push(probeTo);
                    (atomArcs[i] ??= []).push(arc);
                    (atomArcs[j] ??= []).push(arc);
                };
                if (covered === 0) {
                    add(0, TWO_PI, -1, -1);
                    stats.freeCircles++;
                    continue;
                }
                for (let q = 0; q < arcs.length; q += 4) {
                    const from = arcs[q],
                        to = arcs[q + 1];
                    const at = (angle: number, k: number) => {
                        const c = Math.cos(angle),
                            sn = Math.sin(angle);
                        return probeAt(
                            i,
                            j,
                            k,
                            mx + rho * (e[0] * c + e[3] * sn),
                            my + rho * (e[1] * c + e[4] * sn),
                            mz + rho * (e[2] * c + e[5] * sn)
                        );
                    };
                    add(from, to, at(from, arcs[q + 2]), at(to, arcs[q + 3]));
                }
            }
        }
    }
    stats.arcs = arcCircle.length;
    stats.probes = probeA.length;
    for (const found of probeFound) if (found !== 3) stats.looseProbes++;
    stats.msArcs = now() - mark;

    const patch = new SpherePatch();
    const local = new Int32Array(1024);
    const globalOf = (count: number): Int32Array => (count <= local.length ? local : new Int32Array(count));

    // 3. Convex patches ------------------------------------------------------------------------------------------
    mark = now();
    {
        const planeOf = new Int32Array(n).fill(-1);
        const corner = new Map<number, number>();
        let inner = new Float64Array(128);
        for (let i = 0; i < n; i++) {
            if (dropped[i]) continue;
            const begin = neighbourStart[i],
                end = neighbourStart[i + 1];
            const r = radius[i];
            const turn = Math.min(edge / r, maxAngle);
            const sphere = geodesicSphere(geodesicFrequency(turn));
            if (begin === end) {
                // An atom on its own: all of its sphere.
                const first = mesh.vertexCount;
                const p = sphere.points;
                for (let v = 0; v < p.length; v += 3)
                    mesh.vertex(X[i] + r * p[v], Y[i] + r * p[v + 1], Z[i] + r * p[v + 2], p[v], p[v + 1], p[v + 2], PATCH_CONVEX);
                const t = sphere.triangles;
                for (let q = 0; q < t.length; q += 3) mesh.triangle(first + t[q], first + t[q + 1], first + t[q + 2]);
                stats.exposedAtoms++;
                continue;
            }
            const arcs = atomArcs[i];
            if (!arcs) continue;
            stats.exposedAtoms++;
            patch.reset();
            corner.clear();
            // The planes: one per neighbour, the patch on the side away from it. The widest cap is projected from.
            if (end - begin > inner.length) inner = new Float64Array(2 * (end - begin));
            const margin = 0.4 * turn,
                cosMargin = Math.cos(margin),
                sinMargin = Math.sin(margin);
            let poleX = 0,
                poleY = 0,
                poleZ = 1,
                poleOffset = Infinity;
            for (let s = begin; s < end; s++) {
                const j = neighbours[s];
                const dx = X[j] - X[i],
                    dy = Y[j] - Y[i],
                    dz = Z[j] - Z[i];
                const d = Math.hypot(dx, dy, dz);
                const offset = (d * d + R[i] * R[i] - R[j] * R[j]) / (2 * d * R[i]);
                planeOf[j] = patch.plane(dx / d, dy / d, dz / d, offset);
                if (offset < poleOffset) {
                    poleOffset = offset;
                    poleX = dx / d;
                    poleY = dy / d;
                    poleZ = dz / d;
                }
                // A point inside the patch keeps this far from the cap's edge: cos(cap + margin), or nothing passes
                const clamped = Math.min(1, Math.max(-1, offset));
                const sine = Math.sqrt(1 - clamped * clamped);
                inner[s - begin] = Math.acos(clamped) + margin >= Math.PI ? -2 : clamped * cosMargin - sine * sinMargin;
            }
            // The boundary: each arc's points, the ends shared with the next arc's.
            let wholeCircles = 0;
            for (const arc of arcs) {
                const circle = arcCircle[arc];
                const g = CIRCLE * circle;
                const other = circleI[circle] === i ? circleJ[circle] : circleI[circle];
                const plane = planeOf[other];
                const rho = circleGeometry[g + 12];
                const count = arcSegments[arc];
                const from = arcFrom[arc],
                    step = (arcTo[arc] - from) / count;
                const whole = arcProbeFrom[arc] < 0;
                if (whole) wholeCircles++;
                const at = (q: number): number => {
                    if (!whole && (q === 0 || q === count)) {
                        const probeHere = q === 0 ? arcProbeFrom[arc] : arcProbeTo[arc];
                        let v = corner.get(probeHere);
                        if (v === undefined) {
                            const ux = probeX[probeHere] - X[i],
                                uy = probeY[probeHere] - Y[i],
                                uz = probeZ[probeHere] - Z[i];
                            const l = 1 / Math.hypot(ux, uy, uz);
                            v = patch.point(ux * l, uy * l, uz * l, plane);
                            corner.set(probeHere, v);
                        } else {
                            patch.alsoOn(v, plane);
                        }
                        return v;
                    }
                    const angle = from + q * step,
                        c = Math.cos(angle),
                        sn = Math.sin(angle);
                    const ux = circleGeometry[g] + rho * (circleGeometry[g + 6] * c + circleGeometry[g + 9] * sn) - X[i];
                    const uy = circleGeometry[g + 1] + rho * (circleGeometry[g + 7] * c + circleGeometry[g + 10] * sn) - Y[i];
                    const uz = circleGeometry[g + 2] + rho * (circleGeometry[g + 8] * c + circleGeometry[g + 11] * sn) - Z[i];
                    const l = 1 / Math.hypot(ux, uy, uz);
                    return patch.point(ux * l, uy * l, uz * l, plane);
                };
                const first = at(0);
                let before = first;
                for (let q = 1; q <= (whole ? count - 1 : count); q++) {
                    const here = at(q);
                    patch.segment(before, here, plane);
                    before = here;
                }
                if (whole) patch.segment(before, first, plane);
            }
            const boundary = patch.count;
            // The inside: the geodesic sphere's points clear of every cap.
            const p = sphere.points;
            const normal = patch.planeNormal;
            const planes = patch.planeCount;
            for (let v = 0; v < p.length; v += 3) {
                const x = p[v],
                    y = p[v + 1],
                    z = p[v + 2];
                let clear = true;
                for (let m = 0; m < planes; m++) {
                    if (normal[3 * m] * x + normal[3 * m + 1] * y + normal[3 * m + 2] * z > inner[m]) {
                        clear = false;
                        break;
                    }
                }
                if (clear) patch.point(x, y, z, -1);
            }
            if (patch.count === boundary && wholeCircles > 0) {
                // A small patch bounded by a whole circle may have nothing inside it to make triangles with: its middle.
                for (const arc of arcs) {
                    if (arcProbeFrom[arc] >= 0) continue;
                    const circle = arcCircle[arc];
                    const m = planeOf[circleI[circle] === i ? circleJ[circle] : circleI[circle]];
                    const x = -normal[3 * m],
                        y = -normal[3 * m + 1],
                        z = -normal[3 * m + 2];
                    let clear = true;
                    for (let q = 0; q < planes; q++) {
                        if (normal[3 * q] * x + normal[3 * q + 1] * y + normal[3 * q + 2] * z > patch.planeOffset[q] - 1e-6) {
                            clear = false;
                            break;
                        }
                    }
                    if (clear) patch.point(x, y, z, -1);
                }
            }
            patch.triangulate(poleX, poleY, poleZ);
            const global = globalOf(patch.count);
            global.fill(-1, 0, patch.count);
            const made = patch.triangles;
            for (let q = 0; q < made.length; q++) {
                const v = made[q];
                if (global[v] < 0)
                    global[v] = mesh.vertex(
                        X[i] + r * patch.x[v],
                        Y[i] + r * patch.y[v],
                        Z[i] + r * patch.z[v],
                        patch.x[v],
                        patch.y[v],
                        patch.z[v],
                        PATCH_CONVEX
                    );
            }
            mesh.patchTriangles(made, patch.fins, global);
            for (let s = begin; s < end; s++) planeOf[neighbours[s]] = -1;
        }
    }
    stats.msConvex = now() - mark;

    // 4. Saddles ---------------------------------------------------------------------------------------------
    mark = now();
    const probeTurn = rolled ? Math.min(edge / rp, maxAngle) : maxAngle;
    if (rolled) {
        const rows: number[] = [];
        for (let arc = 0; arc < arcCircle.length; arc++) {
            const circle = arcCircle[arc];
            const g = CIRCLE * circle;
            const rho = circleGeometry[g + 12],
                ti = circleGeometry[g + 13],
                tj = circleGeometry[g + 14];
            const ax = circleGeometry[g + 3],
                ay = circleGeometry[g + 4],
                az = circleGeometry[g + 5];
            // Across the saddle: the angle from the direction of the axis, from atom i's contact to atom j's. A
            // circle smaller than the probe: the probe passes the axis, and what is past it is not surface.
            const psiI = Math.atan2(-ti, rho),
                psiJ = Math.atan2(tj, rho);
            rows.length = 0;
            const span = (from: number, to: number) => {
                const count = segments(to - from, rp, edge, maxAngle);
                if (rows.length > 0) rows.push(NaN);
                for (let q = 0; q <= count; q++) rows.push(from + ((to - from) * q) / count);
            };
            const cusp = rho < rp * (1 - 1e-9) ? Math.acos(rho / rp) : 0;
            if (cusp > 0 && psiI < 0 && psiJ > 0) {
                stats.spindles++;
                span(psiI, -cusp);
                span(cusp, psiJ);
            } else {
                span(psiI, psiJ);
            }
            const count = arcSegments[arc];
            const whole = arcProbeFrom[arc] < 0;
            const columns = whole ? count : count + 1;
            const from = arcFrom[arc],
                step = (arcTo[arc] - from) / count;
            const first = mesh.vertexCount;
            for (const psi of rows) {
                if (isNaN(psi)) continue;
                const cp = Math.cos(psi),
                    sp = Math.sin(psi);
                for (let q = 0; q < columns; q++) {
                    const angle = from + q * step,
                        c = Math.cos(angle),
                        sn = Math.sin(angle);
                    const ex = circleGeometry[g + 6] * c + circleGeometry[g + 9] * sn,
                        ey = circleGeometry[g + 7] * c + circleGeometry[g + 10] * sn,
                        ez = circleGeometry[g + 8] * c + circleGeometry[g + 11] * sn;
                    // from the probe's centre to the surface
                    const dx = -cp * ex + sp * ax,
                        dy = -cp * ey + sp * ay,
                        dz = -cp * ez + sp * az;
                    mesh.vertex(
                        circleGeometry[g] + rho * ex + rp * dx,
                        circleGeometry[g + 1] + rho * ey + rp * dy,
                        circleGeometry[g + 2] + rho * ez + rp * dz,
                        -dx,
                        -dy,
                        -dz,
                        PATCH_SADDLE
                    );
                }
            }
            let row = 0;
            for (let q = 0; q + 1 < rows.length; q++) {
                if (isNaN(rows[q])) continue;
                if (isNaN(rows[q + 1])) {
                    row++;
                    continue;
                }
                const a = first + row * columns,
                    b = a + columns;
                for (let c = 0; c < (whole ? columns : columns - 1); c++) {
                    const next = (c + 1) % columns;
                    mesh.triangle(a + c, a + next, b + c);
                    mesh.triangle(a + next, b + next, b + c);
                }
                row++;
            }
        }
    }
    stats.msSaddles = now() - mark;

    // 5. Concave patches -------------------------------------------------------------------------------------
    mark = now();
    if (rolled && probeA.length > 0) {
        const count = probeA.length;
        // Probe positions within a probe's diameter of each other cut each other's patches: a grid of them.
        const size = 2 * rp;
        let px0 = Infinity,
            py0 = Infinity,
            pz0 = Infinity,
            px1 = -Infinity,
            py1 = -Infinity,
            pz1 = -Infinity;
        for (let p = 0; p < count; p++) {
            px0 = Math.min(px0, probeX[p]);
            py0 = Math.min(py0, probeY[p]);
            pz0 = Math.min(pz0, probeZ[p]);
            px1 = Math.max(px1, probeX[p]);
            py1 = Math.max(py1, probeY[p]);
            pz1 = Math.max(pz1, probeZ[p]);
        }
        const bx = Math.floor((px1 - px0) / size) + 1,
            by = Math.floor((py1 - py0) / size) + 1,
            bz = Math.floor((pz1 - pz0) / size) + 1;
        const binOf = (p: number) =>
            (Math.floor((probeZ[p] - pz0) / size) * by + Math.floor((probeY[p] - py0) / size)) * bx + Math.floor((probeX[p] - px0) / size);
        const binStart = new Uint32Array(bx * by * bz + 1);
        for (let p = 0; p < count; p++) binStart[binOf(p) + 1]++;
        for (let c = 0; c < bx * by * bz; c++) binStart[c + 1] += binStart[c];
        const binFill = binStart.slice(0, bx * by * bz);
        const binned = new Int32Array(count);
        for (let p = 0; p < count; p++) binned[binFill[binOf(p)]++] = p;

        const w = new Float64Array(9),
            edgeNormal = new Float64Array(9);
        const e = new Float64Array(6);
        const cuts: number[] = [];
        const corners: number[] = [];
        let coverStart = new Float64Array(64),
            coverLength = new Float64Array(64),
            coverBy = new Int32Array(64),
            order = new Int32Array(64);
        const arcs: number[] = [];
        const margin = 0.4 * probeTurn;
        for (let p = 0; p < count; p++) {
            const Px = probeX[p],
                Py = probeY[p],
                Pz = probeZ[p];
            const trio = [probeA[p], probeB[p], probeC[p]];
            // Unit vectors from the probe's centre to its three contacts.
            for (let k = 0; k < 3; k++) {
                const a = trio[k];
                const dx = X[a] - Px,
                    dy = Y[a] - Py,
                    dz = Z[a] - Pz;
                const l = 1 / Math.hypot(dx, dy, dz);
                w[3 * k] = dx * l;
                w[3 * k + 1] = dy * l;
                w[3 * k + 2] = dz * l;
            }
            // The three great circles between them, each plane's normal towards the third contact.
            let flat = false;
            for (let k = 0; k < 3; k++) {
                const a = 3 * k,
                    b = 3 * ((k + 1) % 3),
                    c = 3 * ((k + 2) % 3);
                let nx = w[a + 1] * w[b + 2] - w[a + 2] * w[b + 1],
                    ny = w[a + 2] * w[b] - w[a] * w[b + 2],
                    nz = w[a] * w[b + 1] - w[a + 1] * w[b];
                const l = Math.hypot(nx, ny, nz);
                if (l < 1e-9) {
                    flat = true;
                    break;
                }
                nx /= l;
                ny /= l;
                nz /= l;
                const side = nx * w[c] + ny * w[c + 1] + nz * w[c + 2];
                if (Math.abs(side) < 1e-9) {
                    flat = true;
                    break;
                }
                const sign = side > 0 ? 1 : -1;
                edgeNormal[3 * k] = sign * nx;
                edgeNormal[3 * k + 1] = sign * ny;
                edgeNormal[3 * k + 2] = sign * nz;
            }
            if (flat) continue;
            // The middle of the triangle, for what to project from: the normal of the plane through the contacts.
            let mx = (w[4] - w[1]) * (w[8] - w[2]) - (w[5] - w[2]) * (w[7] - w[1]);
            let my = (w[5] - w[2]) * (w[6] - w[0]) - (w[3] - w[0]) * (w[8] - w[2]);
            let mz = (w[3] - w[0]) * (w[7] - w[1]) - (w[4] - w[1]) * (w[6] - w[0]);
            {
                const l = Math.hypot(mx, my, mz);
                if (l < 1e-12) continue;
                const sign = mx * (w[0] + w[3] + w[6]) + my * (w[1] + w[4] + w[7]) + mz * (w[2] + w[5] + w[8]) >= 0 ? 1 : -1;
                mx *= sign / l;
                my *= sign / l;
                mz *= sign / l;
            }

            // Which other probes cut it: those whose cap (the part of this probe's sphere nearer to them) reaches the triangle.
            cuts.length = 0;
            const ci = Math.floor((Px - px0) / size),
                cj = Math.floor((Py - py0) / size),
                ck = Math.floor((Pz - pz0) / size);
            for (let k = Math.max(0, ck - 1); k <= Math.min(bz - 1, ck + 1); k++)
                for (let j = Math.max(0, cj - 1); j <= Math.min(by - 1, cj + 1); j++)
                    for (let i = Math.max(0, ci - 1); i <= Math.min(bx - 1, ci + 1); i++) {
                        const c = (k * by + j) * bx + i;
                        for (let s = binStart[c]; s < binStart[c + 1]; s++) {
                            const o = binned[s];
                            if (o === p) continue;
                            let dx = probeX[o] - Px,
                                dy = probeY[o] - Py,
                                dz = probeZ[o] - Pz;
                            const d = Math.hypot(dx, dy, dz);
                            if (d >= size * (1 - 1e-9) || d < 1e-9) continue;
                            dx /= d;
                            dy /= d;
                            dz /= d;
                            const offset = d / size;
                            // How near the cap's middle is to the triangle (0 inside it), against the cap's size
                            let inside = true;
                            for (let q = 0; q < 3; q++)
                                if (edgeNormal[3 * q] * dx + edgeNormal[3 * q + 1] * dy + edgeNormal[3 * q + 2] * dz < 0) {
                                    inside = false;
                                    break;
                                }
                            let reach = 1;
                            if (!inside) {
                                reach = -1;
                                for (let q = 0; q < 3; q++) {
                                    const a = 3 * q,
                                        b = 3 * ((q + 1) % 3);
                                    // the nearest point of the great arc from contact q to the next: the foot on its plane if that is between them
                                    const out = edgeNormal[a] * dx + edgeNormal[a + 1] * dy + edgeNormal[a + 2] * dz;
                                    let fx = dx - out * edgeNormal[a],
                                        fy = dy - out * edgeNormal[a + 1],
                                        fz = dz - out * edgeNormal[a + 2];
                                    const fl = Math.hypot(fx, fy, fz);
                                    let cosine = -1;
                                    if (fl > 1e-12) {
                                        fx /= fl;
                                        fy /= fl;
                                        fz /= fl;
                                        // between: on the same side of each end as the other end is
                                        const ab = w[a] * w[b] + w[a + 1] * w[b + 1] + w[a + 2] * w[b + 2];
                                        const fa = fx * w[a] + fy * w[a + 1] + fz * w[a + 2],
                                            fb = fx * w[b] + fy * w[b + 1] + fz * w[b + 2];
                                        if (fa >= ab && fb >= ab) cosine = fx * dx + fy * dy + fz * dz;
                                    }
                                    cosine = Math.max(
                                        cosine,
                                        w[a] * dx + w[a + 1] * dy + w[a + 2] * dz,
                                        w[b] * dx + w[b + 1] * dy + w[b + 2] * dz
                                    );
                                    reach = Math.max(reach, cosine);
                                }
                            }
                            // The cap is within acos(offset) of its middle
                            if (inside || reach > offset + 1e-7) cuts.push(o, dx, dy, dz, offset);
                        }
                    }

            const edgeSegments = (k: number): number => {
                const a = 3 * k,
                    b = 3 * ((k + 1) % 3);
                const cosine = Math.min(1, Math.max(-1, w[a] * w[b] + w[a + 1] * w[b + 1] + w[a + 2] * w[b + 2]));
                return segments(Math.acos(cosine), rp, edge, maxAngle);
            };

            patch.reset();
            if (cuts.length === 0) {
                // The whole triangle: its corners, its edges' points, and a lattice inside.
                const counts = [edgeSegments(0), edgeSegments(1), edgeSegments(2)];
                if (counts[0] === 1 && counts[1] === 1 && counts[2] === 1) {
                    const first = mesh.vertexCount;
                    for (let k = 0; k < 3; k++)
                        mesh.vertex(
                            Px + rp * w[3 * k],
                            Py + rp * w[3 * k + 1],
                            Pz + rp * w[3 * k + 2],
                            -w[3 * k],
                            -w[3 * k + 1],
                            -w[3 * k + 2],
                            PATCH_CONCAVE
                        );
                    mesh.triangle(first, first + 1, first + 2);
                    continue;
                }
                for (let k = 0; k < 3; k++) patch.plane(-edgeNormal[3 * k], -edgeNormal[3 * k + 1], -edgeNormal[3 * k + 2], 0);
                const corners = [0, 0, 0];
                for (let k = 0; k < 3; k++) corners[k] = patch.point(w[3 * k], w[3 * k + 1], w[3 * k + 2], k);
                for (let k = 0; k < 3; k++) patch.alsoOn(corners[k], (k + 2) % 3);
                for (let k = 0; k < 3; k++) {
                    const a = 3 * k,
                        b = 3 * ((k + 1) % 3);
                    const cosine = Math.min(1, Math.max(-1, w[a] * w[b] + w[a + 1] * w[b + 1] + w[a + 2] * w[b + 2]));
                    const omega = Math.acos(cosine),
                        sine = Math.sin(omega);
                    let before = corners[k];
                    for (let q = 1; q < counts[k]; q++) {
                        const t = q / counts[k];
                        const sa = Math.sin((1 - t) * omega) / sine,
                            sb = Math.sin(t * omega) / sine;
                        const here = patch.point(sa * w[a] + sb * w[b], sa * w[a + 1] + sb * w[b + 1], sa * w[a + 2] + sb * w[b + 2], k);
                        patch.segment(before, here, k);
                        before = here;
                    }
                    patch.segment(before, corners[(k + 1) % 3], k);
                }
                const lattice = Math.max(counts[0], counts[1], counts[2]);
                for (let i = 1; i < lattice; i++) {
                    for (let j = 1; i + j < lattice; j++) {
                        const k = lattice - i - j;
                        const x = i * w[0] + j * w[3] + k * w[6],
                            y = i * w[1] + j * w[4] + k * w[7],
                            z = i * w[2] + j * w[5] + k * w[8];
                        const l = 1 / Math.hypot(x, y, z);
                        patch.point(x * l, y * l, z * l, -1);
                    }
                }
            } else {
                // Cut: the triangle's planes and the cutting planes; the arcs of each one's circle within the others.
                stats.cutProbes++;
                for (let k = 0; k < 3; k++) patch.plane(-edgeNormal[3 * k], -edgeNormal[3 * k + 1], -edgeNormal[3 * k + 2], 0);
                for (let q = 0; q < cuts.length; q += 5) patch.plane(cuts[q + 1], cuts[q + 2], cuts[q + 3], cuts[q + 4]);
                const planes = patch.planeCount;
                if (planes > coverStart.length) {
                    coverStart = new Float64Array(2 * planes);
                    coverLength = new Float64Array(2 * planes);
                    coverBy = new Int32Array(2 * planes);
                    order = new Int32Array(2 * planes);
                }
                const normal = patch.planeNormal,
                    offsets = patch.planeOffset;
                corners.length = 0;
                let gone = false;
                for (let m = 0; m < planes && !gone; m++) {
                    const c = offsets[m];
                    if (c >= 1 - 1e-12) continue;
                    if (c <= -1 + 1e-12) {
                        gone = true;
                        break;
                    }
                    const nx = normal[3 * m],
                        ny = normal[3 * m + 1],
                        nz = normal[3 * m + 2];
                    const sine = Math.sqrt(1 - c * c);
                    // A circle two probes share is drawn from the same start by both: its frame from the lower probe to the higher.
                    const flip = m >= 3 && cuts[5 * (m - 3)] < p ? -1 : 1;
                    basis(flip * nx, flip * ny, flip * nz, e);
                    let covered = 0,
                        none = false;
                    for (let l = 0; l < planes; l++) {
                        if (l === m) continue;
                        const lx2 = normal[3 * l],
                            ly2 = normal[3 * l + 1],
                            lz2 = normal[3 * l + 2];
                        const a = sine * (lx2 * e[0] + ly2 * e[1] + lz2 * e[2]),
                            b = sine * (lx2 * e[3] + ly2 * e[4] + lz2 * e[5]);
                        const limit = offsets[l] - c * (lx2 * nx + ly2 * ny + lz2 * nz);
                        const h = Math.hypot(a, b);
                        // outside plane l where a cos θ + b sin θ > limit
                        if (limit <= -h + 1e-12) {
                            none = true;
                            break;
                        }
                        if (limit >= h - 1e-12) continue;
                        const half = Math.acos(limit / h);
                        let from = Math.atan2(b, a) - half;
                        if (from < 0) from += TWO_PI;
                        coverStart[covered] = from;
                        coverLength[covered] = 2 * half;
                        coverBy[covered] = l;
                        covered++;
                    }
                    if (none) continue;
                    arcs.length = 0;
                    if (covered > 0) uncoveredArcs(covered, coverStart, coverLength, coverBy, order, arcs);
                    else arcs.push(0, TWO_PI, -1, -1);
                    for (let q = 0; q < arcs.length; q += 4) {
                        const from = arcs[q],
                            to = arcs[q + 1];
                        const whole = arcs[q + 2] < 0;
                        const parts = Math.max(whole ? 3 : 1, segments(to - from, sine * rp, edge, maxAngle));
                        const at = (step: number): number => {
                            const angle = from + ((to - from) * step) / parts,
                                ca = Math.cos(angle),
                                sa = Math.sin(angle);
                            const x = c * nx + sine * (e[0] * ca + e[3] * sa),
                                y = c * ny + sine * (e[1] * ca + e[4] * sa),
                                z = c * nz + sine * (e[2] * ca + e[5] * sa);
                            if (whole || (step !== 0 && step !== parts)) return patch.point(x, y, z, m);
                            // An end: where this circle meets another, which finds the same point from its side. More
                            // than two can meet there: every circle cut by a probe on the same circle of positions
                            // passes through that circle's axis, at the cusp. So by place.
                            const l = step === 0 ? arcs[q + 2] : arcs[q + 3];
                            let v = -1;
                            for (const c2 of corners) {
                                const dx = patch.x[c2] - x,
                                    dy = patch.y[c2] - y,
                                    dz = patch.z[c2] - z;
                                if (dx * dx + dy * dy + dz * dz < 1e-14) {
                                    v = c2;
                                    break;
                                }
                            }
                            if (v < 0) {
                                v = patch.point(x, y, z, m);
                                corners.push(v);
                            }
                            patch.alsoOn(v, m);
                            patch.alsoOn(v, l);
                            return v;
                        };
                        const first = at(0);
                        let before = first;
                        for (let step = 1; step <= (whole ? parts - 1 : parts); step++) {
                            const here = at(step);
                            patch.segment(before, here, m);
                            before = here;
                        }
                        if (whole) patch.segment(before, first, m);
                    }
                }
                if (gone || patch.count < 3) continue;
                // Inside: the lattice, clear of the cuts.
                const lattice = Math.max(edgeSegments(0), edgeSegments(1), edgeSegments(2));
                const cosMargin = Math.cos(margin),
                    sinMargin = Math.sin(margin);
                for (let i = 1; i < lattice; i++) {
                    for (let j = 1; i + j < lattice; j++) {
                        const k = lattice - i - j;
                        let x = i * w[0] + j * w[3] + k * w[6],
                            y = i * w[1] + j * w[4] + k * w[7],
                            z = i * w[2] + j * w[5] + k * w[8];
                        const l = 1 / Math.hypot(x, y, z);
                        x *= l;
                        y *= l;
                        z *= l;
                        let clear = true;
                        for (let q = 0; q < cuts.length; q += 5) {
                            const c = cuts[q + 4];
                            const keep = Math.acos(c) + margin >= Math.PI ? -2 : c * cosMargin - Math.sqrt(1 - c * c) * sinMargin;
                            if (cuts[q + 1] * x + cuts[q + 2] * y + cuts[q + 3] * z > keep) {
                                clear = false;
                                break;
                            }
                        }
                        if (clear) patch.point(x, y, z, -1);
                    }
                }
            }
            patch.triangulate(-mx, -my, -mz);
            const global = globalOf(patch.count);
            global.fill(-1, 0, patch.count);
            const made = patch.triangles;
            for (let q = 0; q < made.length; q++) {
                const v = made[q];
                if (global[v] < 0)
                    global[v] = mesh.vertex(
                        Px + rp * patch.x[v],
                        Py + rp * patch.y[v],
                        Pz + rp * patch.z[v],
                        -patch.x[v],
                        -patch.y[v],
                        -patch.z[v],
                        PATCH_CONCAVE
                    );
            }
            mesh.patchTriangles(made, patch.fins, global);
        }
    }
    stats.msConcave = now() - mark;
    stats.lostBoundaryEdges = patch.lostSegments;

    // 6. Each vertex's atoms ---------------------------------------------------------------------------------
    mark = now();
    const vertexCount = mesh.vertexCount;
    const positions = mesh.positions.slice(0, 3 * vertexCount);
    const owners = vertexAtoms(positions, vertexCount, atoms, residueOf, band);
    stats.msVertexAtoms = now() - mark;
    stats.vertices = vertexCount;
    stats.triangles = mesh.indexCount / 3;
    stats.msTotal = now() - started;
    return {
        positions,
        normals: mesh.normals.slice(0, 3 * vertexCount),
        indices: mesh.indices.slice(0, mesh.indexCount),
        patch: mesh.patch.slice(0, vertexCount),
        ...owners,
        stats,
    };
}
