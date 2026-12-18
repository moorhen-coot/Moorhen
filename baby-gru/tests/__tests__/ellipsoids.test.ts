/**
 * Thermal ellipsoids as Coot draws them (ellipsoids.ts, and bondsBuilder's use of it).
 */
import { expect, test } from "@jest/globals"
import { anisoFrame, ortepTemplate, probabilityRadius, symmetricEigen } from "../../src/utils/bonds/ellipsoids"
import { bondsTemplates, buildBonds } from "../../src/utils/bonds/bondsBuilder"
import { BALL_ANISO, LineClass, type BondsTopology } from "../../src/utils/bonds/bondsTopology"

test("Coot's probability radii (gphl::prob_to_radius's table): 50% 1.5382, 25% 1.1012, 99% 3.3682, 1% 0.3389", () => {
    expect(probabilityRadius(0.5)).toBeCloseTo(1.5382, 3)
    expect(probabilityRadius(0.25)).toBeCloseTo(1.1012, 3)
    expect(probabilityRadius(0.99)).toBeCloseTo(3.3682, 3)
    expect(probabilityRadius(0.01)).toBeCloseTo(0.3389, 3)
})

test("A U's frame: its principal axes, smallest first, each times the root of its eigenvalue, so that F F^T = U", () => {
    const u = [0.30, 0.20, 0.10, 0.05, -0.02, 0.03]
    const f = anisoFrame(u)!
    const q = (a: number, b: number) => [0, 1, 2].reduce((sum, c) => sum + f[4 * c + a] * f[4 * c + b], 0)
    ;[q(0, 0), q(1, 1), q(2, 2), q(0, 1), q(0, 2), q(1, 2)].forEach((v, k) => expect(v).toBeCloseTo(u[k], 10))
    const lengths = [0, 1, 2].map(c => Math.hypot(f[4 * c], f[4 * c + 1], f[4 * c + 2]))
    expect(lengths[0]).toBeLessThan(lengths[1])
    expect(lengths[1]).toBeLessThan(lengths[2])
    const { values } = symmetricEigen([[2, 0, 0], [0, 3, 0], [0, 0, 1]])
    expect(values).toEqual([1, 2, 3])
    // Not positive definite: Coot draws no ellipsoid
    expect(anisoFrame([0.1, 0.1, 0.1, 0.2, 0, 0])).toBeNull()
})

test("The ORTEP ball: the sphere less the octant x > 0, y > 0, z < 0, closed by three quarter-discs facing into it", () => {
    const sphere = bondsTemplates(2).ball
    const ortep = ortepTemplate(sphere)
    const P = ortep.positions
    const centroids: number[][] = []
    for (let t = 0; t < ortep.indices.length; t += 3) {
        const c = [0, 1, 2].map(k => (P[3 * ortep.indices[t] + k] + P[3 * ortep.indices[t + 1] + k] + P[3 * ortep.indices[t + 2] + k]) / 3)
        centroids.push(c)
    }
    // No piece of sphere in the gap: anything there is flat on one of its faces
    const inGap = centroids.filter(c => c[0] > 1e-6 && c[1] > 1e-6 && c[2] < -1e-6)
    expect(inGap.length).toBe(0)
    // Seven octants of the sphere's triangles, and three fans
    expect(ortep.indices.length / 3).toBeGreaterThan((7 / 8) * (sphere.indices.length / 3))
    const flat = centroids.filter(c => Math.hypot(c[0], c[1], c[2]) < 0.7)
    expect(flat.length).toBeGreaterThan(3)
})

const topology = (anisoU: number[] | null): BondsTopology => ({
    atomCount: 1, atomPositions: Float32Array.from([1, 2, 3]), model: Int32Array.from([1]), chain: ["A"], resNo: Int32Array.from([1]),
    insCode: [""], resName: ["ALA"], atomName: ["CA"], altLoc: [""], element: ["C"], atomFlags: new Uint8Array(1),
    lineCount: 0, lineStarts: new Float32Array(0), lineEnds: new Float32Array(0), lineAtoms: new Int32Array(0), lineFlags: new Uint8Array(0),
    ballCount: 1, ballAtoms: Int32Array.from([0]), ballPositions: Float32Array.from([1, 2, 3]), ballRadiusScale: Float32Array.from([1]),
    ballFlags: Uint8Array.from([anisoU ? BALL_ANISO : 0]), ballAniso: Float32Array.from(anisoU ?? [0, 0, 0, 0, 0, 0]),
    cisPeptideCount: 0, cisPeptideQuads: new Float32Array(0), cisPeptideTypes: new Uint8Array(0), cisPeptideAtoms: new Int32Array(0),
})
const colours = { bond: Float32Array.from([0.5, 0.5, 0.5, 1]), ball: Float32Array.from([0.5, 0.5, 0.5, 1]) }
const options = { bondWidth: 0.1, atomRadiusToBondWidthRatio: 1.5, smoothness: 2 }
const count = (mesh: ReturnType<typeof buildBonds>, name: string) => {
    const g = mesh.geometry_names.indexOf(name)
    return g < 0 ? 0 : mesh.instance_origins[0][g].length / 3
}
const u = [0.3, 0.2, 0.1, 0.05, -0.02, 0.03]

test("Drawn as Coot draws them: an ellipsoid and three dark bands; ORTEP's cut ball; empty: 10 + 11 bands round a small ball", () => {
    const owners = Int32Array.from([0])
    const solid = buildBonds(topology(u), colours, owners, { ...options, aniso: { probability: 0.5, ortep: false, empty: false } })
    expect([count(solid, "atoms"), count(solid, "ellipsoid band longitude"), count(solid, "ellipsoid band latitude")]).toEqual([1, 3, 0])
    const bandColour = Array.from(solid.col_tri[0][solid.geometry_names.indexOf("ellipsoid band longitude")].slice(0, 4))
    expect(bandColour.map(v => +v.toFixed(2))).toEqual([0.1, 0.1, 0.1, 1])
    const ortep = buildBonds(topology(u), colours, owners, { ...options, aniso: { probability: 0.5, ortep: true, empty: false } })
    expect([count(ortep, "atoms"), count(ortep, "anisotropic-ortep-atoms"), count(ortep, "ellipsoid band longitude")]).toEqual([0, 1, 3])
    const empty = buildBonds(topology(u), colours, owners, { ...options, aniso: { probability: 0.5, ortep: false, empty: true } })
    expect([count(empty, "atoms"), count(empty, "ellipsoid band longitude"), count(empty, "ellipsoid band latitude")]).toEqual([1, 10, 11])
    // The small ball is the ordinary atom's, unturned
    expect(Array.from(empty.instance_sizes[0][empty.geometry_names.indexOf("atoms")]).map(v => +v.toFixed(3))).toEqual([0.15, 0.15, 0.15])
    // Not asked for, or no U: a plain ball
    expect(count(buildBonds(topology(u), colours, owners, options), "ellipsoid band longitude")).toBe(0)
    expect(count(buildBonds(topology(null), colours, owners, { ...options, aniso: { probability: 0.5, ortep: false, empty: false } }), "ellipsoid band longitude")).toBe(0)
    expect(LineClass.SINGLE).toBe(1)
})

test("Bands clear the ball: even the middle of each straight piece is outside the unit sphere its vertices are on", async () => {
    const { bandTemplate, BAND_RADIUS } = await import("../../src/utils/bonds/ellipsoids")
    const band = bandTemplate(0.02, false)
    expect(Math.hypot(band.positions[0], band.positions[1])).toBeCloseTo(BAND_RADIUS)
    expect(BAND_RADIUS * Math.cos(Math.PI / 32)).toBeGreaterThan(1)
})

test("Every ellipsoid's frame is right-handed (a mirrored one draws its ball inside out)", () => {
    let seed = 7
    const random = () => ((seed = (seed * 16807) % 2147483647) / 2147483647) - 0.5
    for (let n = 0; n < 200; n++) {
        // A random positive definite U: A A^T plus a little
        const a = [0, 1, 2].map(() => [random(), random(), random()])
        const m = (i: number, j: number) => a[i][0] * a[j][0] + a[i][1] * a[j][1] + a[i][2] * a[j][2] + (i === j ? 0.01 : 0)
        const f = anisoFrame([m(0, 0), m(1, 1), m(2, 2), m(0, 1), m(0, 2), m(1, 2)])!
        const det = f[0] * (f[5] * f[10] - f[6] * f[9]) - f[1] * (f[4] * f[10] - f[6] * f[8]) + f[2] * (f[4] * f[9] - f[5] * f[8])
        expect(det).toBeGreaterThan(0)
    }
})
