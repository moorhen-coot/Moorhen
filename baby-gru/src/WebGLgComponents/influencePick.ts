/**
 * Exact picking for a mesh lit through its points' weights that has no owners of its own (MetaBalls): the ray is
 * intersected with its triangles (rayMesh.ts), as a surface's is (ownedMeshPick.ts), and the triangle crossed names the
 * point that has most of its first corner.
 *
 * Picked by sample points alone - its atoms, with no radius - a MetaBalls surface lost the pointer to anything that
 * counts as genuinely under it, Moorhen's own bonds inside included: the hover went to bonds that could not be seen, and
 * the surface never lit. Picked exactly, the surface's face has a depth: in front of the bonds it wins; see-through, the
 * bonds inside do (mgWebGL's getAtomFomMouseXY: a see-through hit gives way).
 */
import type { Bounds } from "./rayMesh";

/** A vertex with no point: rayMesh's callers read it as none */
const NO_POINT = 0xFFFFFFFF;

export type InfluencePick = { pick_exact: true; pick_bounds: Bounds; vertex_pick_points: Uint32Array };

/**
 * The exact pick of a mesh from its vertices (flat x,y,z) and influence lists (CSR: vertex v's points and weights end at
 * ends[v]); null for an empty mesh.
 */
export function influencePick(positions: ArrayLike<number>, ends: ArrayLike<number>, points: ArrayLike<number>,
                              weights: ArrayLike<number>): InfluencePick | null {
    const count = Math.floor(positions.length / 3);
    if (count === 0) return null;
    const low: [number, number, number] = [Infinity, Infinity, Infinity];
    const high: [number, number, number] = [-Infinity, -Infinity, -Infinity];
    for (let v = 0; v < count; v++) {
        for (let k = 0; k < 3; k++) {
            const x = positions[3 * v + k];
            if (x < low[k]) low[k] = x;
            if (x > high[k]) high[k] = x;
        }
    }
    const vertex_pick_points = new Uint32Array(count).fill(NO_POINT);
    let begin = 0;
    for (let v = 0; v < count && v < ends.length; v++) {
        const end = ends[v];
        let best = -1;
        for (let i = begin; i < end; i++) {
            if (best < 0 || weights[i] > weights[best]) best = i;
        }
        if (best >= 0) vertex_pick_points[v] = points[best] >>> 0;
        begin = end;
    }
    return { pick_exact: true, pick_bounds: { low, high }, vertex_pick_points };
}
