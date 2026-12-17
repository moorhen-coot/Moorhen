/**
 * Picking an instanced shape exactly: is the pointer on this sphere, box or cylinder, rather than
 * near one of the handful of points sampled from its surface?
 *
 * A 3D object offers seventeen pick points - its centre and sixteen samples of its surface - each
 * measured against the ray with a tolerance of a few ångströms. For a small shape that covers it.
 * For a big one it does not: on a sphere drawn round a molecule the samples are tens of ångströms
 * apart, so most of its surface is near none of them and hovering it is a hunt.
 *
 * So the ray is intersected with the shape's own triangles, as a cavity's or a molecular
 * surface's are (rayMesh.ts). An instance is the one mesh placed by an origin, a size and an
 * orientation (meshInstancing.ts placeLocalPoint), so rather than placing every vertex in the
 * world the two ends of the ray are taken into the instance's own space, where the mesh is as it
 * was built. The map is affine, so a straight line stays a straight line and `t` along it is
 * unchanged; the crossings found there are placed back in the world for the caller to judge by
 * depth.
 */
import { Bounds, MeshHit, rayMeshHit } from "./rayMesh";

/** What an instanced buffer keeps for the exact test (pick_info.exact_instances). */
export type ExactInstances = {
    /** The shared mesh, in its own space. */
    vertices: ArrayLike<number>;
    indices: ArrayLike<number>;
    bounds: Bounds;
    /** Per instance, as the buffer draws them: 3, 3 and 16 numbers each. */
    origins: number[];
    sizes: number[];
    orientations: number[];
    /**
     * Per instance, 9 numbers, column-major: the inverse of orientation * diag(size), which takes
     * a world offset from the origin into the mesh's space. Null for an instance that cannot be
     * inverted (a size of zero), which can then never be hit.
     */
    inverses: (number[] | null)[];
    /** Pick points per instance: instance i is reported as pick point i * stride, its centre. */
    stride: number;
    /**
     * Whether each instance can be seen through (alpha below 1). Something genuinely under the
     * pointer inside a see-through shape then outranks the shape: see getAtomFomMouseXY.
     */
    seeThrough: boolean[];
};

/** The columns of orientation * diag(size), as placeLocalPoint applies them. */
const linearPart = (size: ArrayLike<number>, orientation: ArrayLike<number>): number[] => [
    orientation[0] * size[0], orientation[1] * size[0], orientation[2] * size[0],
    orientation[4] * size[1], orientation[5] * size[1], orientation[6] * size[1],
    orientation[8] * size[2], orientation[9] * size[2], orientation[10] * size[2],
];

/** The inverse of a 3x3 column-major matrix, or null if it has none. */
const invert3 = (m: number[]): number[] | null => {
    const [a00, a01, a02, a10, a11, a12, a20, a21, a22] = m;
    const b01 = a22 * a11 - a12 * a21;
    const b11 = -a22 * a10 + a12 * a20;
    const b21 = a21 * a10 - a11 * a20;
    const det = a00 * b01 + a01 * b11 + a02 * b21;
    if (!Number.isFinite(det) || Math.abs(det) < 1e-12) return null;
    const id = 1 / det;
    return [
        b01 * id, (-a22 * a01 + a02 * a21) * id, (a12 * a01 - a02 * a11) * id,
        b11 * id, (a22 * a00 - a02 * a20) * id, (-a12 * a00 + a02 * a10) * id,
        b21 * id, (-a21 * a00 + a01 * a20) * id, (a11 * a00 - a01 * a10) * id,
    ];
};

/** m * v for a 3x3 column-major m. */
const apply3 = (m: number[], x: number, y: number, z: number): [number, number, number] => [
    m[0] * x + m[3] * y + m[6] * z,
    m[1] * x + m[4] * y + m[7] * z,
    m[2] * x + m[5] * y + m[8] * z,
];

/**
 * What the exact test needs for a group of instances. `colours` are 4 per instance; an alpha
 * below 1 makes the instance see-through.
 */
export const exactInstancesOf = (
    vertices: ArrayLike<number>,
    indices: ArrayLike<number>,
    origins: number[],
    sizes: number[],
    orientations: number[],
    colours: number[],
    stride: number
): ExactInstances => {
    const low: [number, number, number] = [Infinity, Infinity, Infinity];
    const high: [number, number, number] = [-Infinity, -Infinity, -Infinity];
    for (let i = 0; i + 2 < vertices.length; i += 3) {
        for (let k = 0; k < 3; k++) {
            low[k] = Math.min(low[k], vertices[i + k]);
            high[k] = Math.max(high[k], vertices[i + k]);
        }
    }
    const count = Math.floor(origins.length / 3);
    const inverses: (number[] | null)[] = [];
    const seeThrough: boolean[] = [];
    for (let i = 0; i < count; i++) {
        inverses.push(invert3(linearPart(sizes.slice(3 * i, 3 * i + 3), orientations.slice(16 * i, 16 * i + 16))));
        seeThrough.push((colours[4 * i + 3] ?? 1) < 1);
    }
    return { vertices, indices, bounds: { low, high }, origins, sizes, orientations, inverses, stride, seeThrough };
};

/** One instance the line crosses, with the crossings placed in the world. */
export type InstanceHit = { instance: number; hit: MeshHit };

/**
 * Every instance the line through `from` and `to` crosses, with where it enters and leaves in
 * world coordinates. A line, not a segment, as rayMeshHit's is.
 */
export const instanceHits = (info: ExactInstances, from: readonly number[], to: readonly number[]): InstanceHit[] => {
    const hits: InstanceHit[] = [];
    if (!info.indices || info.indices.length < 3) return hits;
    for (let i = 0; i < info.inverses.length; i++) {
        const inverse = info.inverses[i];
        if (!inverse) continue;
        const ox = info.origins[3 * i], oy = info.origins[3 * i + 1], oz = info.origins[3 * i + 2];
        const localFrom = apply3(inverse, from[0] - ox, from[1] - oy, from[2] - oz);
        const localTo = apply3(inverse, to[0] - ox, to[1] - oy, to[2] - oz);
        const hit = rayMeshHit(info.vertices, info.indices, localFrom, localTo, info.bounds);
        if (!hit) continue;
        const forward = linearPart(info.sizes.slice(3 * i, 3 * i + 3), info.orientations.slice(16 * i, 16 * i + 16));
        const place = (p: readonly number[]): [number, number, number] => {
            const [x, y, z] = apply3(forward, p[0], p[1], p[2]);
            return [x + ox, y + oy, z + oz];
        };
        hits.push({
            instance: i,
            hit: {
                entry: { ...hit.entry, point: place(hit.entry.point) },
                exit: { ...hit.exit, point: place(hit.exit.point) },
            },
        });
    }
    return hits;
};
