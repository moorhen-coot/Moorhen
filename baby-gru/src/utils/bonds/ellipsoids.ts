/**
 * Thermal ellipsoids for Moorhen's own bonds, as Coot draws them (api/coot-molecule-bonds-instanced.cc,
 * make_instanced_graphical_bonds_spherical_atoms):
 *  - an anisotropic atom's ball is the unit sphere through a frame whose columns are its U tensor's principal axes, each
 *    scaled by the square root of its eigenvalue (smallest first: GL_matrix::eigensystem), at the radius of its
 *    probability surface (a chi-squared with three degrees of freedom: gphl::prob_to_radius; Coot's 50%, 1.5382);
 *  - round it, three thin dark bands in its principal planes;
 *  - in ORTEP style, the same ellipsoid with one octant cut away (tessellate_sphere_sans_octant), the three quarter-discs
 *    that close it flat;
 *  - drawn "empty", no ellipsoid: ten bands through its poles and eleven round them, in the atom's colour, round a ball
 *    of the ordinary atom radius.
 * Everything here is a frame, a size or a template: the instancing is bondsBuilder's.
 */

/** A 4x4, column major, as the renderer reads instance orientations */
export type Frame = number[]

/** The probability a chi-squared variable with three degrees of freedom is at most x */
const chi3Cdf = (x: number): number => {
    if (x <= 0) return 0
    const s = Math.sqrt(x / 2)
    return erf(s) - Math.sqrt((2 * x) / Math.PI) * Math.exp(-x / 2)
}

/** erf, to better than 1e-7 (Numerical Recipes' erfc, Chebyshev) */
const erf = (x: number): number => {
    const z = Math.abs(x)
    const t = 1 / (1 + 0.5 * z)
    const r = t * Math.exp(-z * z - 1.26551223 + t * (1.00002368 + t * (0.37409196 + t * (0.09678418 + t * (-0.18628806 +
        t * (0.27886807 + t * (-1.13520398 + t * (1.48851587 + t * (-0.82215223 + t * 0.17087277)))))))))
    return x >= 0 ? 1 - r : r - 1
}

/**
 * The radius, in units of the atom's own displacement, within which it is with probability `probability` (0 to 1):
 * Coot's, which takes the nearest whole percent, 1 to 99.
 */
export const probabilityRadius = (probability: number): number => {
    const percent = Math.min(99, Math.max(1, Math.round(probability * 100)))
    const p = percent / 100
    let lo = 0
    let hi = 5
    for (let i = 0; i < 60; i++) {
        const mid = (lo + hi) / 2
        if (chi3Cdf(mid * mid) < p) lo = mid
        else hi = mid
    }
    return (lo + hi) / 2
}

/** The eigenvalues and (unit, column) eigenvectors of a symmetric 3x3, by Jacobi rotations; values ascending by size */
export const symmetricEigen = (m: number[][]): { values: number[]; vectors: number[][] } => {
    const a = m.map(row => row.slice())
    const v = [[1, 0, 0], [0, 1, 0], [0, 0, 1]]
    for (let sweep = 0; sweep < 50; sweep++) {
        const off = Math.abs(a[0][1]) + Math.abs(a[0][2]) + Math.abs(a[1][2])
        if (off < 1e-14) break
        for (const [p, q] of [[0, 1], [0, 2], [1, 2]]) {
            if (Math.abs(a[p][q]) < 1e-18) continue
            const theta = (a[q][q] - a[p][p]) / (2 * a[p][q])
            const t = Math.sign(theta || 1) / (Math.abs(theta) + Math.sqrt(theta * theta + 1))
            const c = 1 / Math.sqrt(t * t + 1)
            const s = t * c
            for (let k = 0; k < 3; k++) {
                const akp = a[k][p]
                const akq = a[k][q]
                a[k][p] = c * akp - s * akq
                a[k][q] = s * akp + c * akq
            }
            for (let k = 0; k < 3; k++) {
                const apk = a[p][k]
                const aqk = a[q][k]
                a[p][k] = c * apk - s * aqk
                a[q][k] = s * apk + c * aqk
            }
            for (let k = 0; k < 3; k++) {
                const vkp = v[k][p]
                const vkq = v[k][q]
                v[k][p] = c * vkp - s * vkq
                v[k][q] = s * vkp + c * vkq
            }
        }
    }
    const order = [0, 1, 2].sort((i, j) => Math.abs(a[i][i]) - Math.abs(a[j][j]))
    return { values: order.map(i => a[i][i]), vectors: order.map(i => [v[0][i], v[1][i], v[2][i]]) }
}

/**
 * An anisotropic atom's frame from its U (u11 u22 u33 u12 u13 u23): its principal axes, each scaled by the square root of
 * its eigenvalue. Null where U is not positive definite - where Coot (testing the principal minors) draws no ellipsoid.
 */
export const anisoFrame = (u: ArrayLike<number>): Frame | null => {
    const [u11, u22, u33, u12, u13, u23] = [u[0], u[1], u[2], u[3], u[4], u[5]]
    if (u22 * u33 - u23 * u23 < 0 || u11 * u22 - u12 * u12 < 0 || u11 * u33 - u13 * u13 < 0) return null
    const { values, vectors } = symmetricEigen([[u11, u12, u13], [u12, u22, u23], [u13, u23, u33]])
    if (values.some(l => !(l > 0))) return null
    // Right-handed: an eigenvector's sign is anyone's (Coot's, GSL's, as here), and a frame that mirrors turns every
    // triangle of the ball inside out - its back faces drawn and lit as its front, matt and dark, where the scene culls
    // the others. The ellipsoid is the same either way.
    const [a, b, c] = vectors
    const det = a[0] * (b[1] * c[2] - b[2] * c[1]) - a[1] * (b[0] * c[2] - b[2] * c[0]) + a[2] * (b[0] * c[1] - b[1] * c[0])
    if (det < 0) vectors[2] = [-c[0], -c[1], -c[2]]
    const frame: Frame = []
    for (let i = 0; i < 3; i++) {
        const l = Math.sqrt(values[i])
        frame.push(vectors[i][0] * l, vectors[i][1] * l, vectors[i][2] * l, 0)
    }
    frame.push(0, 0, 0, 1)
    return frame
}

/** a x b, 4x4 column major */
export const multiply = (a: Frame, b: Frame): Frame => {
    const out = new Array(16).fill(0)
    for (let c = 0; c < 4; c++)
        for (let r = 0; r < 4; r++)
            for (let k = 0; k < 4; k++) out[4 * c + r] += a[4 * k + r] * b[4 * c + k]
    return out
}

/** A quarter turn about x, or y (glm::rotate's sense) */
export const QUARTER_X: Frame = [1, 0, 0, 0, 0, 0, 1, 0, 0, -1, 0, 0, 0, 0, 0, 1]
export const QUARTER_Y: Frame = [0, 0, -1, 0, 0, 1, 0, 0, 1, 0, 0, 0, 0, 0, 0, 1]
/** A turn of `angle` about z */
export const aboutZ = (angle: number): Frame => {
    const c = Math.cos(angle)
    const s = Math.sin(angle)
    return [c, s, 0, 0, -s, c, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1]
}

/** The frame's third axis (z), times `length` */
export const frameZ = (frame: Frame, length: number): number[] => [frame[8] * length, frame[9] * length, frame[10] * length]

export type EllipsoidTemplate = { positions: Float32Array; normals: Float32Array; indices: Uint32Array }

/**
 * How far out of the ball its bands are, as a part of its radius. Coot's are on the sphere itself (radius 1), where a
 * band's straight pieces, a little inside the sphere between its vertices, are crossed by the ball's own vertices and its
 * faces show through it: out by enough that even the middle of a piece (cos(pi / 32) of the way out) clears the sphere.
 */
export const BAND_RADIUS = 1.012

/**
 * A band round the z axis, a circle (BAND_RADIUS) 2 x `halfThickness` deep, open at both ends (Coot's cylinder for its
 * ellipsoid bands): its normals out from the axis, or (the latitude bands, which Coot lights flat) all along +z
 */
export const bandTemplate = (halfThickness: number, zNormals: boolean, slices = 32): EllipsoidTemplate => {
    const positions: number[] = []
    const normals: number[] = []
    const indices: number[] = []
    for (const z of [halfThickness, -halfThickness])
        for (let k = 0; k < slices; k++) {
            const a = (2 * Math.PI * k) / slices
            positions.push(BAND_RADIUS * Math.cos(a), BAND_RADIUS * Math.sin(a), z)
            if (zNormals) normals.push(0, 0, 1)
            else normals.push(Math.cos(a), Math.sin(a), 0)
        }
    for (let k = 0; k < slices; k++) {
        const k1 = (k + 1) % slices
        indices.push(k, slices + k, slices + k1, k, slices + k1, k1)
    }
    return { positions: Float32Array.from(positions), normals: Float32Array.from(normals), indices: Uint32Array.from(indices) }
}

/**
 * The ORTEP ball: a unit sphere (the octasphere's faces, `sphere`) without its octant of x > 0, y > 0, z < 0 (where
 * Coot cuts its), closed by three flat quarter-discs facing into the gap, out of the sphere's own edge vertices so that
 * they meet it without cracks
 */
export const ortepTemplate = (sphere: EllipsoidTemplate): EllipsoidTemplate => {
    const P = sphere.positions
    const positions = Array.from(P)
    const normals = Array.from(sphere.normals)
    const indices: number[] = []
    const eps = 1e-6
    const inGap = (i: number) => P[3 * i] > -eps && P[3 * i + 1] > -eps && P[3 * i + 2] < eps
    for (let t = 0; t < sphere.indices.length; t += 3) {
        const [a, b, c] = [sphere.indices[t], sphere.indices[t + 1], sphere.indices[t + 2]]
        if (inGap(a) && inGap(b) && inGap(c)) continue
        indices.push(a, b, c)
    }
    // Each quarter-disc: the sphere's vertices on its arc, in order round it, fanned from the centre
    const fan = (onPlane: (i: number) => boolean, angle: (i: number) => number, normal: [number, number, number]) => {
        const arc: number[] = []
        for (let i = 0; i < P.length / 3; i++) if (inGap(i) && onPlane(i)) arc.push(i)
        arc.sort((i, j) => angle(i) - angle(j))
        const centre = positions.length / 3
        positions.push(0, 0, 0)
        normals.push(...normal)
        const first = positions.length / 3
        for (const i of arc) {
            positions.push(P[3 * i], P[3 * i + 1], P[3 * i + 2])
            normals.push(...normal)
        }
        // Wound to face along `normal`
        for (let k = 0; k + 1 < arc.length; k++) {
            const p = first + k
            const q = first + k + 1
            const [ax, ay, az] = [positions[3 * p], positions[3 * p + 1], positions[3 * p + 2]]
            const [bx, by, bz] = [positions[3 * q], positions[3 * q + 1], positions[3 * q + 2]]
            const n = [ay * bz - az * by, az * bx - ax * bz, ax * by - ay * bx]
            if (n[0] * normal[0] + n[1] * normal[1] + n[2] * normal[2] >= 0) indices.push(centre, p, q)
            else indices.push(centre, q, p)
        }
    }
    const x = (i: number) => P[3 * i]
    const y = (i: number) => P[3 * i + 1]
    const z = (i: number) => P[3 * i + 2]
    fan(i => Math.abs(y(i)) < eps, i => Math.atan2(-z(i), x(i)), [0, 1, 0])
    fan(i => Math.abs(x(i)) < eps, i => Math.atan2(-z(i), y(i)), [1, 0, 0])
    fan(i => Math.abs(z(i)) < eps, i => Math.atan2(y(i), x(i)), [0, 0, -1])
    return { positions: Float32Array.from(positions), normals: Float32Array.from(normals), indices: Uint32Array.from(indices) }
}
