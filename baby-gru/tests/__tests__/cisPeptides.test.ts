/**
 * Cis peptides marked as Coot marks them (cisPeptides.ts, after make_cis_peptide_geom).
 */
import { expect, test } from "@jest/globals"
import { cisPeptideColour, cisPeptideMesh } from "../../src/utils/bonds/cisPeptides"
import { CIS_PEPTIDE, PRE_PRO_CIS_PEPTIDE, TWISTED_TRANS_PEPTIDE } from "../../src/utils/bonds/bondsTopology"

// A cis peptide's CA, C, N and next CA, flat in z = 0
const quad = [0, 0, 0, 1.5, 0, 0, 2, 1.2, 0, 0.5, 2.2, 0]
const topology = (types: number[]) => ({
    cisPeptideCount: types.length,
    cisPeptideQuads: Float32Array.from(types.flatMap(() => quad)),
    cisPeptideTypes: Uint8Array.from(types),
    cisPeptideAtoms: new Int32Array(4 * types.length).fill(-1),
}) as never

test("Each cis peptide a slab: two faces of four triangles and four edges, 28 vertices, 14 triangles; in Coot's colours", () => {
    const mesh = cisPeptideMesh(topology([CIS_PEPTIDE, PRE_PRO_CIS_PEPTIDE]))!
    expect(mesh.prim_types).toEqual([["TRIANGLES"]])
    expect(mesh.vert_tri[0][0].length).toBe(2 * 28 * 3)
    expect(mesh.idx_tri[0][0].length).toBe(2 * 14 * 3)
    expect(Math.max(...mesh.idx_tri[0][0])).toBe(2 * 28 - 1)
    // Either side of the peptide's plane by 0.06 Å, as Coot's
    const z = mesh.vert_tri[0][0].filter((_, i) => i % 3 === 2)
    expect(Math.max(...z)).toBeCloseTo(0.06)
    expect(Math.min(...z)).toBeCloseTo(-0.06)
    expect(Array.from(mesh.col_tri[0][0].slice(0, 4))).toEqual(cisPeptideColour(CIS_PEPTIDE).map((v) => Math.fround(v)))
    expect(Array.from(mesh.col_tri[0][0].slice(4 * 28, 4 * 28 + 4))).toEqual(cisPeptideColour(PRE_PRO_CIS_PEPTIDE).map((v) => Math.fround(v)))
    expect(cisPeptideColour(TWISTED_TRANS_PEPTIDE)).toEqual([0.6, 0.6, 0.2, 1])
})

test("None: no mesh (a wasm built before the topology carried them)", () => {
    expect(cisPeptideMesh(topology([]))).toBeNull()
})
