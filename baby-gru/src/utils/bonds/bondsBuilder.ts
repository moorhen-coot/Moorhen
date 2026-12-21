/**
 * Moorhen's own bonds and ball-and-stick: instanced balls and cylinders from Coot's bonds topology
 * (bondsTopology.ts), sized as Coot sizes them (api/coot-molecule-bonds-instanced.cc), each instance knowing its
 * atom (for picking) and its residue (for hover).
 *
 * The result is the instanced mesh the worker makes of Coot's own (CootWorker.instancedMeshToMeshData), so it is
 * drawn as Coot's is, with two more fields: instance_owners and instance_atoms, one per instance of each geometry.
 */
import type { libcootApi } from "../../types/libcoot"
import { QUARTER_X, QUARTER_Y, aboutZ, anisoFrame, bandTemplate, frameZ, multiply, ortepTemplate, probabilityRadius } from "./ellipsoids"
import {
    type BondsTopology,
    BALL_ANISO,
    BALL_WATER,
    LINE_BEGIN_CAP,
    LINE_CLASS_MASK,
    LINE_END_CAP,
    LINE_THIN,
    LineClass,
} from "./bondsTopology"

export type BondsBuildOptions = {
    /** Coot's bond width: the bonds' radius */
    bondWidth: number
    /** Coot's atom radius to bond width ratio: balls are bondWidth * ratio when the ratio is over 1 */
    atomRadiusToBondWidthRatio: number
    /** Coot's smoothness, 1 to 4 */
    smoothness: number
    /** Cylinders longer than this are left out, as the worker leaves out Coot's (5 for bonds) */
    maxBondLength?: number
    /** Leave out the balls (sticks only) */
    noBalls?: boolean
    /**
     * Anisotropic atoms as thermal ellipsoids (ellipsoids.ts): at `probability` (Coot's 0.5), in ORTEP style (an octant
     * cut away), or "empty" (bands alone, round a small ball). Plain balls where not given, as before.
     */
    aniso?: { probability: number; ortep: boolean; empty: boolean }
}

export type BondsColours = {
    /** RGBA, 4 an atom: its half of its bonds */
    bond: Float32Array
    /** RGBA, 4 an atom: its ball */
    ball: Float32Array
    /** RGBA: a line that stands for no atom (a missing loop's dashes), as Coot colours them; grey if not given */
    noAtom?: ArrayLike<number>
}

export type InstancedBondsMesh = libcootApi.InstancedMeshJS & {
    /** By geometry: each instance's residue, an index into the build's owners, -1 for none */
    instance_owners: Int32Array[][]
    /** By geometry: each instance's atom, Coot's atom index, -1 for none */
    instance_atoms: Int32Array[][]
    /** By geometry: its name, as Coot names its own ("atoms", "cylinder-00" ...) */
    geometry_names: string[]
    /**
     * By pick level (residue, chain, everything) and geometry: for each residue, the range of instances
     * [from, to) that light with it, 2 a residue; [0, 0) for none. Instances are in order of chain and residue
     * (ResidueOwners.ownerChains), so each of these is one contiguous run.
     */
    instance_level_ranges: Int32Array[][]
}

export const PICK_LEVELS = 3

type Template = { positions: Float32Array; normals: Float32Array; indices: Uint32Array }

/** Coot's tessellation for a smoothness: octasphere subdivisions and cylinder slices */
const tessellation = (smoothness: number) => {
    const s = Math.min(4, Math.max(1, Math.round(smoothness)))
    return { subdivisions: s, slices: 8 << (s - 1) }
}

/** A unit sphere: an octahedron with each edge in 2^subdivisions, pushed out to the sphere */
const octasphere = (subdivisions: number): Template => {
    const n = 1 << subdivisions
    const positions: number[] = []
    const indices: number[] = []
    const index = new Map<string, number>()
    const vertex = (x: number, y: number, z: number) => {
        const length = Math.hypot(x, y, z)
        x /= length
        y /= length
        z /= length
        const key = `${x.toFixed(6)},${y.toFixed(6)},${z.toFixed(6)}`
        let i = index.get(key)
        if (i === undefined) {
            i = positions.length / 3
            positions.push(x, y, z)
            index.set(key, i)
        }
        return i
    }
    for (const sx of [1, -1])
        for (const sy of [1, -1])
            for (const sz of [1, -1]) {
                // The face with corners (sx,0,0), (0,sy,0), (0,0,sz); wound outwards
                const outward = sx * sy * sz > 0
                const row = (i: number, j: number) => {
                    const a = (n - i - j) / n
                    const b = i / n
                    const c = j / n
                    return vertex(sx * a, sy * b, sz * c)
                }
                for (let j = 0; j < n; j++)
                    for (let i = 0; i < n - j; i++) {
                        const tri = (p: number, q: number, r: number) => (outward ? indices.push(p, q, r) : indices.push(p, r, q))
                        tri(row(i, j), row(i + 1, j), row(i, j + 1))
                        if (i + j < n - 1) tri(row(i + 1, j), row(i + 1, j + 1), row(i, j + 1))
                    }
            }
    const p = Float32Array.from(positions)
    return { positions: p, normals: p.slice(), indices: Uint32Array.from(indices) }
}

/** A unit cylinder along +z from 0 to 1, with flat caps at its start and/or end */
const cylinder = (slices: number, startCap: boolean, endCap: boolean): Template => {
    const positions: number[] = []
    const normals: number[] = []
    const indices: number[] = []
    for (const z of [0, 1])
        for (let k = 0; k < slices; k++) {
            const a = (2 * Math.PI * k) / slices
            positions.push(Math.cos(a), Math.sin(a), z)
            normals.push(Math.cos(a), Math.sin(a), 0)
        }
    for (let k = 0; k < slices; k++) {
        const k1 = (k + 1) % slices
        indices.push(k, k1, slices + k1, k, slices + k1, slices + k)
    }
    const cap = (z: number) => {
        const centre = positions.length / 3
        positions.push(0, 0, z)
        normals.push(0, 0, z > 0 ? 1 : -1)
        const first = positions.length / 3
        for (let k = 0; k < slices; k++) {
            const a = (2 * Math.PI * k) / slices
            positions.push(Math.cos(a), Math.sin(a), z)
            normals.push(0, 0, z > 0 ? 1 : -1)
        }
        for (let k = 0; k < slices; k++) {
            const k1 = (k + 1) % slices
            if (z > 0) indices.push(centre, first + k, first + k1)
            else indices.push(centre, first + k1, first + k)
        }
    }
    if (startCap) cap(0)
    if (endCap) cap(1)
    return { positions: Float32Array.from(positions), normals: Float32Array.from(normals), indices: Uint32Array.from(indices) }
}

const templates = new Map<number, { ball: Template; cylinders: Template[]; ortep?: Template }>()

/** The ORTEP ball for a smoothness: the octasphere less an octant, closed flat (ellipsoids.ts) */
const ortepBall = (smoothness: number): Template => {
    const t = bondsTemplates(smoothness)
    t.ortep ??= ortepTemplate(t.ball)
    return t.ortep
}

/** Coot's ellipsoid bands: half as deep again where they are all there is ("empty") */
const BAND_HALF_THICKNESS = 0.02
const EMPTY_BAND_HALF_THICKNESS = 0.04
const bandTemplates = new Map<string, Template>()
const band = (halfThickness: number, zNormals: boolean): Template => {
    const key = `${halfThickness}/${zNormals}`
    let t = bandTemplates.get(key)
    if (!t) {
        t = bandTemplate(halfThickness, zNormals)
        bandTemplates.set(key, t)
    }
    return t
}
/** Coot's dark bands round an ellipsoid drawn solid */
const BAND_COLOUR = [0.1, 0.1, 0.1, 1]

/** The ball and cylinder templates for a smoothness; cylinders by caps: none, start, end, both */
export const bondsTemplates = (smoothness: number) => {
    const { subdivisions, slices } = tessellation(smoothness)
    let t = templates.get(subdivisions)
    if (!t) {
        t = {
            ball: octasphere(subdivisions),
            cylinders: [cylinder(slices, false, false), cylinder(slices, true, false), cylinder(slices, false, true), cylinder(slices, true, true)],
        }
        templates.set(subdivisions, t)
    }
    return t
}

/** Instances of one geometry, grown as they come */
class Instances {
    origins: number[] = []
    sizes: number[] = []
    orientations: number[] = []
    colours: number[] = []
    owners: number[] = []
    atoms: number[] = []
    get count() {
        return this.owners.length
    }
    add(origin: ArrayLike<number>, size: [number, number, number], orientation: ArrayLike<number>, colour: ArrayLike<number>, owner: number, atom: number) {
        this.origins.push(origin[0], origin[1], origin[2])
        this.sizes.push(size[0], size[1], size[2])
        for (let i = 0; i < 16; i++) this.orientations.push(orientation[i])
        this.colours.push(colour[0], colour[1], colour[2], colour[3])
        this.owners.push(owner)
        this.atoms.push(atom)
    }
}

const IDENTITY = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1]

/** A right-handed frame whose third axis is `axis` (unit), column-major as the renderer reads it */
const frameAlong = (ax: number, ay: number, az: number): number[] => {
    // u: perpendicular to the axis, x cross a unless the axis is nearly along x, then y cross a
    let ux: number, uy: number, uz: number
    if (Math.abs(ax) < 0.9) {
        // (1,0,0) x a = (0, -az, ay)
        ux = 0
        uy = -az
        uz = ay
    } else {
        // (0,1,0) x a = (az, 0, -ax)
        ux = az
        uy = 0
        uz = -ax
    }
    const ul = Math.hypot(ux, uy, uz)
    ux /= ul
    uy /= ul
    uz /= ul
    // v = a x u, so that u x v = a
    const vx = ay * uz - az * uy
    const vy = az * ux - ax * uz
    const vz = ax * uy - ay * ux
    return [ux, uy, uz, 0, vx, vy, vz, 0, ax, ay, az, 0, 0, 0, 0, 1]
}

const GREY = [0.5, 0.5, 0.5, 1]

const sameColour = (colours: Float32Array, a: number, b: number) =>
    colours[4 * a] === colours[4 * b] && colours[4 * a + 1] === colours[4 * b + 1] && colours[4 * a + 2] === colours[4 * b + 2] && colours[4 * a + 3] === colours[4 * b + 3]

/**
 * The atom a line Coot left without one starts or ends on (exactly: within a thousandth of an Å), or -1.
 *
 * Coot leaves the atoms off some lines (atom index -1): the halves of a nucleic acid base's ring bonds that start at its
 * nitrogens, which it draws in the nitrogen's colour from its colour lists, not from an atom. Found by where the line
 * starts or ends, such a half is coloured and owned as any other: drawn grey and belonging to no residue, it neither
 * looked like Coot's nor lit with its residue. Lines Coot marks as standing for no atom at all (a missing loop's dashes,
 * -1111) are left as they are.
 */
const UNNAMED_ATOM = -1
const atomAtEnds = (P: Float32Array, atomCount: number) => {
    const CELL = 1
    const key = (x: number, y: number, z: number) => `${Math.floor(x / CELL)},${Math.floor(y / CELL)},${Math.floor(z / CELL)}`
    let cells: Map<string, number[]> | null = null
    return (x: number, y: number, z: number): number => {
        if (!cells) {
            cells = new Map()
            for (let a = 0; a < atomCount; a++) {
                const k = key(P[3 * a], P[3 * a + 1], P[3 * a + 2])
                const cell = cells.get(k)
                if (cell) cell.push(a)
                else cells.set(k, [a])
            }
        }
        // An atom within the tolerance of a point lies in the point's cell, or one beside it
        let best = -1
        let nearest = 1e-3
        for (let dx = -1; dx <= 1; dx++) for (let dy = -1; dy <= 1; dy++) for (let dz = -1; dz <= 1; dz++) {
            for (const a of cells.get(key(x + dx * CELL, y + dy * CELL, z + dz * CELL)) ?? []) {
                const d = Math.hypot(P[3 * a] - x, P[3 * a + 1] - y, P[3 * a + 2] - z)
                if (d < nearest) {
                    nearest = d
                    best = a
                }
            }
        }
        return best
    }
}

/**
 * The bonds of a topology as instanced balls and cylinders.
 *
 * Each of Coot's lines is drawn in its atom's colour and belongs to its atom's residue: for a half-bond, the
 * atom nearer the line's middle. A line that runs from one of its atoms to the other is split at its middle
 * when the two differ in colour or residue, so that half lights with each.
 */
export const buildBonds = (
    topology: BondsTopology,
    colours: BondsColours,
    atomOwners: Int32Array,
    options: BondsBuildOptions,
    /** Each residue's chain (ResidueOwners.ownerChains); without it each residue is a chain of its own */
    ownerChains?: Int32Array
): InstancedBondsMesh => {
    const { ball, cylinders } = bondsTemplates(options.smoothness)
    const bondRadius = options.bondWidth
    const ratio = options.atomRadiusToBondWidthRatio
    const atomRadius = ratio > 1 ? bondRadius * ratio : bondRadius
    const maxLength = options.maxBondLength ?? 5
    const { atomCount, atomPositions: P, lineStarts: S, lineEnds: E, lineAtoms, lineFlags } = topology
    const valid = (a: number) => a >= 0 && a < atomCount

    const balls = new Instances()
    const sticks = [new Instances(), new Instances(), new Instances(), new Instances()]
    const atomAt = atomAtEnds(P, atomCount)
    // Thermal ellipsoids (ellipsoids.ts): the ORTEP balls, and the bands, through its poles and round it
    const orteps = new Instances()
    const longitudes = new Instances()
    const latitudes = new Instances()
    const aniso = options.aniso
    const anisoRadius = aniso ? probabilityRadius(aniso.probability) : 0

    if (!options.noBalls) {
        for (let i = 0; i < topology.ballCount; i++) {
            const atom = topology.ballAtoms[i]
            const scale = topology.ballRadiusScale[i]
            // Coot: waters, no-dictionary atoms and metals (scale over 1) scale from the bond radius, others from the atom radius
            let r = scale * (scale > 1 ? bondRadius : atomRadius)
            if (r > 2.2) r = 2.2
            if (topology.ballFlags[i] & BALL_WATER && r > 0.65) r = 0.65
            const colour = valid(atom) ? colours.ball.subarray(4 * atom, 4 * atom + 4) : colours.noAtom ?? GREY
            const at = topology.ballPositions.subarray(3 * i, 3 * i + 3)
            const owner = valid(atom) ? atomOwners[atom] : -1
            const id = valid(atom) ? atom : -1
            // As Coot: an anisotropic atom with a U it can make an ellipsoid of (a plain ball where it cannot - Coot draws
            // nothing there)
            const frame = aniso && topology.ballFlags[i] & BALL_ANISO ? anisoFrame(topology.ballAniso.subarray(6 * i, 6 * i + 6)) : null
            if (!aniso || !frame) {
                balls.add(at, [r, r, r], IDENTITY, colour, owner, id)
                continue
            }
            const size: [number, number, number] = [anisoRadius, anisoRadius, anisoRadius]
            if (aniso.ortep) orteps.add(at, size, frame, colour, owner, id)
            else if (!aniso.empty) balls.add(at, size, frame, colour, owner, id)
            if (aniso.empty) {
                // Ten bands through its poles, eleven round it at the equator and five latitudes each side, in its colour,
                // round a ball of the ordinary atom radius
                for (let k = 0; k < 10; k++) longitudes.add(at, size, multiply(frame, multiply(aboutZ((Math.PI * k) / 10), QUARTER_X)), colour, owner, id)
                latitudes.add(at, size, frame, colour, owner, id)
                for (let k = 1; k <= 5; k++) {
                    const lat = (0.5 * Math.PI * k) / 6
                    const ring: [number, number, number] = [anisoRadius * Math.cos(lat), anisoRadius * Math.cos(lat), anisoRadius]
                    const up = frameZ(frame, anisoRadius * Math.sin(lat))
                    latitudes.add([at[0] + up[0], at[1] + up[1], at[2] + up[2]], ring, frame, colour, owner, id)
                    latitudes.add([at[0] - up[0], at[1] - up[1], at[2] - up[2]], ring, frame, colour, owner, id)
                }
                balls.add(at, [atomRadius, atomRadius, atomRadius], IDENTITY, colour, owner, id)
            } else {
                // Three dark bands in its principal planes
                for (const turn of [null, QUARTER_X, QUARTER_Y]) longitudes.add(at, size, turn ? multiply(frame, turn) : frame, BAND_COLOUR, owner, id)
            }
        }
    }

    const add = (sx: number, sy: number, sz: number, ex: number, ey: number, ez: number, r: number, caps: number, atom: number) => {
        const dx = ex - sx
        const dy = ey - sy
        const dz = ez - sz
        const length = Math.hypot(dx, dy, dz)
        if (length < 1e-6) return
        const colour = valid(atom) ? colours.bond.subarray(4 * atom, 4 * atom + 4) : colours.noAtom ?? GREY
        sticks[caps].add([sx, sy, sz], [r, r, length], frameAlong(dx / length, dy / length, dz / length), colour, valid(atom) ? atomOwners[atom] : -1, valid(atom) ? atom : -1)
    }

    for (let j = 0; j < topology.lineCount; j++) {
        const sx = S[3 * j], sy = S[3 * j + 1], sz = S[3 * j + 2]
        const ex = E[3 * j], ey = E[3 * j + 1], ez = E[3 * j + 2]
        const dx = ex - sx, dy = ey - sy, dz = ez - sz
        const length2 = dx * dx + dy * dy + dz * dz
        if (length2 > maxLength * maxLength || length2 < 1e-12) continue
        const flags = lineFlags[j]
        let r = bondRadius
        if (flags & LINE_THIN) r *= 0.5
        if ((flags & LINE_CLASS_MASK) === LineClass.KEK_DOUBLE_BOND_INNER_BOND) r *= 0.7
        const caps = (flags & LINE_BEGIN_CAP ? 1 : 0) + (flags & LINE_END_CAP ? 2 : 0)
        let a1 = lineAtoms[2 * j]
        let a2 = lineAtoms[2 * j + 1]
        // A line Coot left without its atoms: the atom it starts or ends on (atomAtEnds)
        if (a1 === UNNAMED_ATOM && a2 === UNNAMED_ATOM) {
            a1 = atomAt(sx, sy, sz)
            a2 = atomAt(ex, ey, ez)
        }
        if (!valid(a1) && !valid(a2)) {
            add(sx, sy, sz, ex, ey, ez, r, caps, -1)
            continue
        }
        if (!valid(a1) || !valid(a2)) {
            add(sx, sy, sz, ex, ey, ez, r, caps, valid(a1) ? a1 : a2)
            continue
        }
        // Where each atom lies along the line, 0 at its start and 1 at its end
        const along = (a: number) => ((P[3 * a] - sx) * dx + (P[3 * a + 1] - sy) * dy + (P[3 * a + 2] - sz) * dz) / length2
        const t1 = along(a1)
        const t2 = along(a2)
        const near = (t: number, end: number) => Math.abs(t - end) < 0.25
        const spans = (near(t1, 0) && near(t2, 1)) || (near(t2, 0) && near(t1, 1))
        if (spans) {
            const first = near(t1, 0) ? a1 : a2
            const second = first === a1 ? a2 : a1
            if (atomOwners[first] === atomOwners[second] && sameColour(colours.bond, first, second)) {
                add(sx, sy, sz, ex, ey, ez, r, caps, first)
            } else {
                const mx = 0.5 * (sx + ex), my = 0.5 * (sy + ey), mz = 0.5 * (sz + ez)
                add(sx, sy, sz, mx, my, mz, r, caps & 1, first)
                add(mx, my, mz, ex, ey, ez, r, caps & 2, second)
            }
        } else {
            // A half-bond (or one line of a multiple bond): the atom nearer its middle
            add(sx, sy, sz, ex, ey, ez, r, caps, Math.abs(t1 - 0.5) <= Math.abs(t2 - 0.5) ? a1 : a2)
        }
    }

    const geometries: { name: string; template: Template; instances: Instances }[] = []
    if (balls.count) geometries.push({ name: "atoms", template: ball, instances: balls })
    if (orteps.count) geometries.push({ name: "anisotropic-ortep-atoms", template: ortepBall(options.smoothness), instances: orteps })
    const bandHalf = aniso?.empty ? EMPTY_BAND_HALF_THICKNESS : BAND_HALF_THICKNESS
    if (longitudes.count) geometries.push({ name: "ellipsoid band longitude", template: band(bandHalf, false), instances: longitudes })
    if (latitudes.count) geometries.push({ name: "ellipsoid band latitude", template: band(bandHalf, true), instances: latitudes })
    ;["cylinder-00", "cylinder-01", "cylinder-10", "cylinder-11"].forEach((name, caps) => {
        if (sticks[caps].count) geometries.push({ name, template: cylinders[caps], instances: sticks[caps] })
    })

    let ownerCount = 0
    for (let a = 0; a < atomCount; a++) ownerCount = Math.max(ownerCount, atomOwners[a] + 1)
    if (ownerChains) ownerCount = Math.max(ownerCount, ownerChains.length)
    const chainOf = (owner: number) => (ownerChains && owner < ownerChains.length ? ownerChains[owner] : owner)
    const sorted = geometries.map((g) => sortByOwner(g.instances, ownerCount, chainOf))

    return {
        prim_types: [geometries.map(() => "TRIANGLES")],
        idx_tri: [geometries.map((g) => g.template.indices)],
        vert_tri: [geometries.map((g) => g.template.positions)],
        norm_tri: [geometries.map((g) => g.template.normals)],
        col_tri: [sorted.map((g) => g.colours)],
        instance_use_colors: [geometries.map(() => true)],
        instance_sizes: [sorted.map((g) => g.sizes)],
        instance_origins: [sorted.map((g) => g.origins)],
        instance_orientations: [sorted.map((g) => g.orientations)],
        instance_owners: [sorted.map((g) => g.owners)],
        instance_atoms: [sorted.map((g) => g.atoms)],
        geometry_names: geometries.map((g) => g.name),
        instance_level_ranges: Array.from({ length: PICK_LEVELS }, (_, level) => sorted.map((g) => g.levelRanges[level])),
    }
}

/**
 * A geometry's instances in order of chain and residue (those with none last), as typed arrays, with each
 * residue's run of them at each pick level: its own, its chain's, and all of them.
 */
const sortByOwner = (instances: Instances, ownerCount: number, chainOf: (owner: number) => number) => {
    const n = instances.count
    const key = new Float64Array(n)
    for (let i = 0; i < n; i++) {
        const owner = instances.owners[i]
        key[i] = owner < 0 ? Number.MAX_VALUE : chainOf(owner) * ownerCount + owner
    }
    const order = Array.from({ length: n }, (_, i) => i).sort((a, b) => key[a] - key[b] || a - b)
    const pick = (values: number[], stride: number, Kind: Float32ArrayConstructor | Int32ArrayConstructor) => {
        const out = new Kind(n * stride)
        order.forEach((from, to) => {
            for (let k = 0; k < stride; k++) out[to * stride + k] = values[from * stride + k]
        })
        return out
    }
    const owners = pick(instances.owners, 1, Int32Array) as Int32Array
    const residue = new Int32Array(2 * ownerCount)
    const chainRuns = new Map<number, [number, number]>()
    for (let p = 0; p < n; p++) {
        const owner = owners[p]
        if (owner < 0) continue
        if (residue[2 * owner + 1] === 0) residue[2 * owner] = p
        residue[2 * owner + 1] = p + 1
        const run = chainRuns.get(chainOf(owner))
        if (run) run[1] = p + 1
        else chainRuns.set(chainOf(owner), [p, p + 1])
    }
    const chain = new Int32Array(2 * ownerCount)
    const everything = new Int32Array(2 * ownerCount)
    for (let owner = 0; owner < ownerCount; owner++) {
        const run = chainRuns.get(chainOf(owner))
        if (run) {
            chain[2 * owner] = run[0]
            chain[2 * owner + 1] = run[1]
        }
        everything[2 * owner + 1] = n
    }
    return {
        origins: pick(instances.origins, 3, Float32Array) as Float32Array,
        sizes: pick(instances.sizes, 3, Float32Array) as Float32Array,
        orientations: pick(instances.orientations, 16, Float32Array) as Float32Array,
        colours: pick(instances.colours, 4, Float32Array) as Float32Array,
        owners,
        atoms: pick(instances.atoms, 1, Int32Array) as Int32Array,
        levelRanges: [residue, chain, everything],
    }
}
