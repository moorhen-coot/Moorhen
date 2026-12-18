/**
 * The cis peptides of Moorhen's own bonds, marked as Coot marks them (api/coot-molecule-bonds.cc, make_cis_peptide_geom):
 * a thin slab filling the peptide's CA - C - N - CA' quadrilateral, cut back from its edges, red for a cis peptide,
 * green for one before a proline, yellow for a twisted trans. Coot puts these in its bonds mesh as a "markup" part
 * (CootWorker's instancedMeshToMeshData makes it a second buffer); here they come from get_bonds_topology and are made
 * the same way, a mesh of plain triangles of their own.
 */
import type { BondsTopology } from "./bondsTopology"
import { PRE_PRO_CIS_PEPTIDE, TWISTED_TRANS_PEPTIDE } from "./bondsTopology"

type V = [number, number, number]
const add = (a: V, b: V): V => [a[0] + b[0], a[1] + b[1], a[2] + b[2]]
const sub = (a: V, b: V): V => [a[0] - b[0], a[1] - b[1], a[2] - b[2]]
const scale = (a: V, s: number): V => [a[0] * s, a[1] * s, a[2] * s]
const cross = (a: V, b: V): V => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]]
const unit = (a: V): V => {
    const l = Math.hypot(a[0], a[1], a[2])
    return l > 0 ? scale(a, 1 / l) : [0, 0, 0]
}
const neg = (a: V): V => [-a[0], -a[1], -a[2]]

/** Coot's colours: cis, cis before a proline, twisted trans */
export const cisPeptideColour = (type: number): [number, number, number, number] =>
    type === PRE_PRO_CIS_PEPTIDE ? [0.1, 0.6, 0.1, 1] : type === TWISTED_TRANS_PEPTIDE ? [0.6, 0.6, 0.2, 1] : [0.7, 0.3, 0.3, 1]

export type CisPeptideMesh = {
    prim_types: string[][]
    idx_tri: Uint32Array[][]
    vert_tri: Float32Array[][]
    norm_tri: Float32Array[][]
    col_tri: Float32Array[][]
}

/** One cis peptide's slab, as make_cis_peptide_geom: its vertices (position, normal) and triangles */
const cisPeptideGeometry = (quad: [V, V, V, V]): { vertices: [V, V][]; triangles: [number, number, number][] } => {
    const [caThis, cThis, nNext, caNext] = quad
    const normal = unit(cross(sub(cThis, caThis), sub(nNext, caNext)))
    const caMid = scale(add(caThis, caNext), 0.5)
    const cnMid = scale(add(cThis, nNext), 0.5)
    const cnToCa = unit(sub(caMid, cnMid))
    const caThisUv = unit(sub(caThis, caMid))
    const caNextUv = unit(sub(caNext, caMid))
    const cToCa = unit(sub(caMid, cThis))
    const nToCa = unit(sub(caMid, nNext))
    const cutBack = 0.2
    const cnMidCut = add(cnMid, scale(cnToCa, cutBack))
    const caThisCut = sub(caThis, scale(caThisUv, cutBack))
    const caNextCut = sub(caNext, scale(caNextUv, cutBack))
    const cThisCut = add(cThis, scale(cToCa, cutBack))
    const nNextCut = add(nNext, scale(nToCa, cutBack))
    const d = scale(normal, 3 * 0.02)
    const normal1A = unit(cross(sub(caThis, cThis), sub(caThis, caMid)))
    const normal1B = unit(cross(sub(caNext, nNext), sub(caNext, caMid)))

    const vertices: [V, V][] = []
    const triangles: [number, number, number][] = []
    // The two faces, either side
    for (const [side, n, nA, nB] of [[d, normal, neg(normal1A), normal1B], [neg(d), neg(normal), normal1A, neg(normal1B)]] as [V, V, V, V][]) {
        vertices.push([add(caMid, side), n], [add(cnMidCut, side), n], [add(caThisCut, side), nA], [add(caNextCut, side), nB],
            [add(cThisCut, side), nA], [add(nNextCut, side), nB])
    }
    triangles.push([2, 0, 4], [4, 0, 5], [0, 3, 5], [8, 10, 6], [10, 11, 6], [6, 11, 9])
    // The edges of the slab, each its own four vertices for its own normal
    const edge = (p: V, q: V, n: V) => {
        const base = vertices.length
        vertices.push([add(p, d), n], [sub(p, d), n], [add(q, d), n], [sub(q, d), n])
        triangles.push([base, base + 1, base + 2], [base + 1, base + 3, base + 2])
    }
    edge(caThisCut, caNextCut, unit(sub(caMid, cnMid)))
    edge(caThisCut, cThisCut, unit(sub(scale(add(caThisCut, cThisCut), 0.5), caNextCut)))
    edge(cThisCut, nNextCut, unit(sub(cnMid, caMid)))
    edge(nNextCut, caNextCut, unit(sub(scale(add(caNextCut, nNextCut), 0.5), caThisCut)))
    return { vertices, triangles }
}

/** The topology's cis peptides as one mesh, or null where it has none */
export const cisPeptideMesh = (topology: BondsTopology): CisPeptideMesh | null => {
    const count = topology.cisPeptideCount
    if (!count || topology.cisPeptideQuads.length < 12 * count) return null
    const positions: number[] = []
    const normals: number[] = []
    const colours: number[] = []
    const indices: number[] = []
    const Q = topology.cisPeptideQuads
    for (let i = 0; i < count; i++) {
        const corner = (k: number): V => [Q[12 * i + 3 * k], Q[12 * i + 3 * k + 1], Q[12 * i + 3 * k + 2]]
        const { vertices, triangles } = cisPeptideGeometry([corner(0), corner(1), corner(2), corner(3)])
        const base = positions.length / 3
        const colour = cisPeptideColour(topology.cisPeptideTypes[i])
        for (const [p, n] of vertices) {
            positions.push(...p)
            normals.push(...n)
            colours.push(...colour)
        }
        for (const t of triangles) indices.push(base + t[0], base + t[1], base + t[2])
    }
    return {
        prim_types: [["TRIANGLES"]],
        idx_tri: [[Uint32Array.from(indices)]],
        vert_tri: [[Float32Array.from(positions)]],
        norm_tri: [[Float32Array.from(normals)]],
        col_tri: [[Float32Array.from(colours)]],
    }
}
