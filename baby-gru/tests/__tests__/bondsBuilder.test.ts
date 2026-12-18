/**
 * Moorhen's own bonds (src/utils/bonds/bondsBuilder.ts) on made-up topologies: which atom and residue each piece
 * belongs to, Coot's sizes, and templates that face outwards and land where they should.
 */
import { buildBonds, bondsTemplates } from "../../src/utils/bonds/bondsBuilder"
import { instanceRunToLight, selectedInstanceRuns } from "../../src/WebGLgComponents/instanceRuns"
import { selectedSections } from "../../src/utils/bonds/moorhenBonds"
import { BondColour, bondIndexColour, bondsAtomColours, cootAtomColour } from "../../src/utils/bonds/bondColours"
import { type BondsTopology, ATOM_NO_DICTIONARY, BALL_HYDROGEN, BALL_WATER, LINE_THIN, LineClass, chainIndices, residueOwners } from "../../src/utils/bonds/bondsTopology"

type Atom = { x: number; y: number; z: number; chain?: string; resNo?: number; resName?: string; name?: string; element?: string }

const topology = (atoms: Atom[], lines: { s: number[]; e: number[]; atoms: [number, number]; flags?: number }[],
    balls: { atom: number; scale?: number; flags?: number }[] = []): BondsTopology => ({
    atomCount: atoms.length,
    atomPositions: Float32Array.from(atoms.flatMap((a) => [a.x, a.y, a.z])),
    model: Int32Array.from(atoms.map(() => 1)),
    chain: atoms.map((a) => a.chain ?? "A"),
    resNo: Int32Array.from(atoms.map((a) => a.resNo ?? 1)),
    insCode: atoms.map(() => ""),
    resName: atoms.map((a) => a.resName ?? "ALA"),
    atomName: atoms.map((a) => a.name ?? "CA"),
    altLoc: atoms.map(() => ""),
    element: atoms.map((a) => a.element ?? "C"),
    atomFlags: new Uint8Array(atoms.length),
    lineCount: lines.length,
    lineStarts: Float32Array.from(lines.flatMap((l) => l.s)),
    lineEnds: Float32Array.from(lines.flatMap((l) => l.e)),
    lineAtoms: Int32Array.from(lines.flatMap((l) => l.atoms)),
    lineFlags: Uint8Array.from(lines.map((l) => l.flags ?? LineClass.SINGLE)),
    ballCount: balls.length,
    ballAtoms: Int32Array.from(balls.map((b) => b.atom)),
    ballPositions: Float32Array.from(balls.flatMap((b) => [atoms[b.atom].x, atoms[b.atom].y, atoms[b.atom].z])),
    ballRadiusScale: Float32Array.from(balls.map((b) => b.scale ?? 1)),
    ballFlags: Uint8Array.from(balls.map((b) => b.flags ?? 0)),
    ballAniso: new Float32Array(6 * balls.length),
})

const colours = (rgbas: number[][]) => {
    const c = Float32Array.from(rgbas.flat())
    return { bond: c, ball: c }
}

const options = { bondWidth: 0.1, atomRadiusToBondWidthRatio: 1.5, smoothness: 2 }

/** The cylinders of a build, each with its start, end, radius, colour, owner and atom */
const cylindersOf = (mesh: ReturnType<typeof buildBonds>) =>
    mesh.geometry_names.flatMap((name, g) => {
        if (!name.startsWith("cylinder")) return []
        const o = mesh.instance_origins[0][g], s = mesh.instance_sizes[0][g], m = mesh.instance_orientations[0][g]
        return Array.from(mesh.instance_owners[0][g], (owner, i) => ({
            name,
            start: [o[3 * i], o[3 * i + 1], o[3 * i + 2]],
            end: [0, 1, 2].map((k) => o[3 * i + k] + m[16 * i + 8 + k] * s[3 * i + 2]),
            radius: s[3 * i],
            colour: Array.from(mesh.col_tri[0][g].slice(4 * i, 4 * i + 4)),
            owner,
            atom: mesh.instance_atoms[0][g][i],
        }))
    })

const expectClose = (a: number[], b: number[]) => a.forEach((v, k) => expect(v).toBeCloseTo(b[k], 5))

describe("Moorhen's bonds", () => {
    const twoResidues = [
        { x: 0, y: 0, z: 0, resNo: 1 },
        { x: 1.5, y: 0, z: 0, resNo: 2 },
    ]

    test("A whole bond between two residues is split at its middle, each half its atom's", () => {
        const t = topology(twoResidues, [{ s: [0, 0, 0], e: [1.5, 0, 0], atoms: [0, 1] }])
        const { owners, atomOwners } = residueOwners(t)
        expect(owners).toEqual(["/1/A/1(ALA)", "/1/A/2(ALA)"])
        const sticks = cylindersOf(buildBonds(t, colours([[1, 0, 0, 1], [1, 0, 0, 1]]), atomOwners, options))
        expect(sticks.length).toBe(2)
        expectClose(sticks[0].end, [0.75, 0, 0])
        expect(sticks.map((c) => [c.owner, c.atom])).toEqual([[0, 0], [1, 1]])
    })

    test("A whole bond within a residue in one colour stays whole; in two colours it is split", () => {
        const atoms = twoResidues.map((a) => ({ ...a, resNo: 1 }))
        const t = topology(atoms, [{ s: [1.5, 0, 0], e: [0, 0, 0], atoms: [0, 1] }])
        const { atomOwners } = residueOwners(t)
        expect(cylindersOf(buildBonds(t, colours([[1, 0, 0, 1], [1, 0, 0, 1]]), atomOwners, options)).length).toBe(1)
        const split = cylindersOf(buildBonds(t, colours([[1, 0, 0, 1], [0, 0, 1, 1]]), atomOwners, options))
        expect(split.length).toBe(2)
        // The line starts at atom 1, so its first half is atom 1's
        expect(split.map((c) => c.atom)).toEqual([1, 0])
        expect(split[0].colour).toEqual([0, 0, 1, 1])
    })

    test("Half-bonds belong to the atom nearer their middle", () => {
        const t = topology(twoResidues, [
            { s: [0, 0, 0], e: [0.75, 0, 0], atoms: [0, 1] },
            { s: [0.75, 0, 0], e: [1.5, 0, 0], atoms: [0, 1] },
        ])
        const { atomOwners } = residueOwners(t)
        const sticks = cylindersOf(buildBonds(t, colours([[1, 0, 0, 1], [0, 0, 1, 1]]), atomOwners, options))
        expect(sticks.map((c) => c.atom)).toEqual([0, 1])
        expect(sticks.map((c) => c.colour[0])).toEqual([1, 0])
    })

    test("A line Coot left without atoms (a base's ring half-bond from a nitrogen) is its end atom's; a missing loop's dash is no atom's", () => {
        const t = topology(twoResidues, [
            // From atom 1 to the bond's middle, and from the middle back to atom 0: Coot's -1 for both atoms
            { s: [1.5, 0, 0], e: [0.75, 0, 0], atoms: [-1, -1] },
            { s: [0.75, 0, 0], e: [0, 0, 0], atoms: [-1, -1] },
            // Ends on no atom
            { s: [0.2, 0.5, 0], e: [0.9, 0.5, 0], atoms: [-1, -1] },
            // A missing loop's dash, starting on an atom: still no atom's
            { s: [0, 0, 0], e: [0, 0.6, 0], atoms: [-1111, -1111] },
        ])
        const { atomOwners } = residueOwners(t)
        const built = colours([[1, 0, 0, 1], [0, 0, 1, 1]])
        const sticks = cylindersOf(buildBonds(t, { ...built, noAtom: [0.6, 0.6, 0.6, 1] }, atomOwners, options))
        // (In residue order, not Coot's)
        expect(sticks.map((c) => c.atom).sort()).toEqual([-1, -1, 0, 1])
        const of = (atom: number) => sticks.filter((c) => c.atom === atom)
        expect(of(1)[0].owner).toBe(atomOwners[1])
        expect(of(1)[0].colour).toEqual([0, 0, 1, 1])
        expect(of(0)[0].owner).toBe(atomOwners[0])
        expect(of(0)[0].colour).toEqual([1, 0, 0, 1])
        for (const none of of(-1)) {
            expect(none.owner).toBe(-1)
            expect(none.colour.map((v) => +v.toFixed(3))).toEqual([0.6, 0.6, 0.6, 1])
        }
    })

    test("Coot's sizes: thin and Kekule inner bonds, balls by scale, waters capped, long bonds left out", () => {
        const atoms = [...twoResidues, { x: 5, y: 5, z: 5, resNo: 3, resName: "HOH" }, { x: 9, y: 9, z: 9, resNo: 4 }]
        const t = topology(atoms, [
            { s: [0, 0, 0], e: [0.75, 0, 0], atoms: [0, 1], flags: LineClass.SINGLE | LINE_THIN },
            { s: [0.75, 0, 0], e: [1.5, 0, 0], atoms: [0, 1], flags: LineClass.KEK_DOUBLE_BOND_INNER_BOND },
            { s: [0, 0, 0], e: [9, 9, 9], atoms: [0, 3] },
        ], [
            { atom: 0 },
            { atom: 1, scale: 0.5, flags: BALL_HYDROGEN },
            { atom: 2, scale: 8, flags: BALL_WATER },
            { atom: 3, scale: 4 },
        ])
        const { atomOwners } = residueOwners(t)
        const mesh = buildBonds(t, colours(atoms.map(() => [1, 1, 1, 1])), atomOwners, options)
        expect(cylindersOf(mesh).map((c) => +c.radius.toFixed(4))).toEqual([0.05, 0.07])
        const g = mesh.geometry_names.indexOf("atoms")
        const radii = Array.from(mesh.instance_sizes[0][g]).filter((_, k) => k % 3 === 0).map((r) => +r.toFixed(4))
        // atom radius 0.1 * 1.5; hydrogen half that; water 8 * 0.1 capped at 0.65; a metal 4 * 0.1 (from the bond radius)
        expect(radii).toEqual([0.15, 0.075, 0.65, 0.4])
    })

    test("No balls: sticks only", () => {
        const t = topology(twoResidues, [{ s: [0, 0, 0], e: [1.5, 0, 0], atoms: [0, 1] }], [{ atom: 0 }, { atom: 1 }])
        const mesh = buildBonds(t, colours([[1, 1, 1, 1], [1, 1, 1, 1]]), residueOwners(t).atomOwners, { ...options, noBalls: true })
        expect(mesh.geometry_names).toEqual(["cylinder-00"])
    })

    test("Templates face outwards, and a cylinder's frame is right-handed along its bond", () => {
        for (const smoothness of [1, 2, 3, 4]) {
            const { ball, cylinders } = bondsTemplates(smoothness)
            for (const t of [ball, ...cylinders]) {
                // Signed volume, positive when every triangle faces outwards
                let volume = 0
                for (let i = 0; i < t.indices.length; i += 3) {
                    const [a, b, c] = [t.indices[i], t.indices[i + 1], t.indices[i + 2]].map((k) => [t.positions[3 * k], t.positions[3 * k + 1], t.positions[3 * k + 2]])
                    volume += (a[0] * (b[1] * c[2] - b[2] * c[1]) - a[1] * (b[0] * c[2] - b[2] * c[0]) + a[2] * (b[0] * c[1] - b[1] * c[0])) / 6
                }
                expect(volume).toBeGreaterThan(0)
            }
            for (let i = 0; i < ball.positions.length; i += 3) expect(Math.hypot(ball.positions[i], ball.positions[i + 1], ball.positions[i + 2])).toBeCloseTo(1, 5)
        }
        for (const e of [[1, 2, 3], [4.5, 0.1, 0], [0, 0, -2], [-3, 0, 0]]) {
            const t = topology(twoResidues, [{ s: [0, 0, 0], e, atoms: [0, -1] }])
            const mesh = buildBonds(t, colours([[1, 1, 1, 1], [1, 1, 1, 1]]), residueOwners(t).atomOwners, options)
            const m = mesh.instance_orientations[0][0]
            const u = [m[0], m[1], m[2]], v = [m[4], m[5], m[6]], a = [m[8], m[9], m[10]]
            const cross = [u[1] * v[2] - u[2] * v[1], u[2] * v[0] - u[0] * v[2], u[0] * v[1] - u[1] * v[0]]
            expectClose(cross, a)
            expectClose(cylindersOf(mesh)[0].end, e)
        }
    })

    test("Chains numbered as Coot numbers them for its colour wheel", () => {
        const t = topology([{ x: 0, y: 0, z: 0, chain: "B" }, { x: 1, y: 0, z: 0, chain: "A" }, { x: 2, y: 0, z: 0, chain: "B" }], [])
        expect(Array.from(chainIndices(t))).toEqual([0, 1, 0])
    })

    test("Colours: rules on carbons (or every atom), Coot's for the rest, magenta balls without a dictionary", async () => {
        const atoms = [
            { x: 0, y: 0, z: 0, chain: "A", resNo: 1, name: "CA", element: "C" },
            { x: 1, y: 0, z: 0, chain: "A", resNo: 1, name: "N", element: "N" },
            { x: 2, y: 0, z: 0, chain: "B", resNo: 5, resName: "LIG", name: "C1", element: "C" },
            { x: 3, y: 0, z: 0, chain: "B", resNo: 5, resName: "LIG", name: "O1", element: "O" },
        ]
        const t = topology(atoms, [])
        t.atomFlags[2] = t.atomFlags[3] = ATOM_NO_DICTIONARY
        const rules = [{ cid: "//A", rgba: [1, 0, 0, 1] }, { cid: "//B", rgba: [0, 1, 0, 1] }]
        const none = async () => []
        const carbons = await bondsAtomColours(t, rules, false, 0, true, none)
        const rgb = (c: Float32Array, i: number) => Array.from(c.slice(4 * i, 4 * i + 3))
        expect(rgb(carbons.bond, 0)).toEqual([1, 0, 0])
        expectClose(rgb(carbons.bond, 1), cootAtomColour({ element: "N", noDictionary: false, chainIndex: 0 }, 0, true, "bond"))
        expect(rgb(carbons.bond, 2)).toEqual([0, 1, 0])
        expectClose(rgb(carbons.bond, 3), cootAtomColour({ element: "O", noDictionary: true, chainIndex: 1 }, 0, true, "bond"))
        expectClose(rgb(carbons.ball, 2), bondIndexColour(BondColour.MAGENTA, 0, true))
        expect(rgb(carbons.ball, 0)).toEqual([1, 0, 0])
        const every = await bondsAtomColours(t, rules, true, 0, true, none)
        expect(rgb(every.bond, 1)).toEqual([1, 0, 0])
        expect(rgb(every.bond, 3)).toEqual([0, 1, 0])
        // Atoms no rule selects: Coot's own
        const unruled = await bondsAtomColours(t, [], true, 0, false, none)
        expectClose(rgb(unruled.bond, 0), cootAtomColour({ element: "C", noDictionary: false, chainIndex: 0 }, 0, false, "bond"))
    })

    test("Instances in order of chain and residue, each residue's run lighting it, its chain's, or all", () => {
        // Atoms met in an order that interleaves chains: residues B1, A1, B2, A2
        const atoms = [
            { x: 0, y: 0, z: 0, chain: "B", resNo: 1 },
            { x: 3, y: 0, z: 0, chain: "A", resNo: 1 },
            { x: 6, y: 0, z: 0, chain: "B", resNo: 2 },
            { x: 9, y: 0, z: 0, chain: "A", resNo: 2 },
        ]
        const t = topology(atoms, [], atoms.map((_, atom) => ({ atom })))
        const { owners, atomOwners, ownerChains } = residueOwners(t)
        expect(owners).toEqual(["/1/B/1(ALA)", "/1/A/1(ALA)", "/1/B/2(ALA)", "/1/A/2(ALA)"])
        expect(Array.from(ownerChains)).toEqual([0, 1, 0, 1])
        const mesh = buildBonds(t, colours(atoms.map(() => [1, 1, 1, 1])), atomOwners, options, ownerChains)
        // Chain B's residues, then chain A's
        expect(Array.from(mesh.instance_atoms[0][0])).toEqual([0, 2, 1, 3])
        const [residue, chain, everything] = mesh.instance_level_ranges.map((level) => Array.from(level[0]))
        expect(residue).toEqual([0, 1, 2, 3, 1, 2, 3, 4])
        expect(chain).toEqual([0, 2, 2, 4, 0, 2, 2, 4])
        expect(everything).toEqual([0, 4, 0, 4, 0, 4, 0, 4])
        // The renderer's reading: the pointer's pick point (an atom) by its residue, or a section asked for
        const buffer = { id: "bonds", pick_info: { instance_level_ranges: mesh.instance_level_ranges, pick_point_sections: [0, 1, 2, 3] } }
        expect(instanceRunToLight(buffer, 0, 0, 3, null)).toEqual([3, 4])
        expect(instanceRunToLight(buffer, 0, 1, 3, null)).toEqual([2, 4])
        expect(instanceRunToLight(buffer, 0, 2, 3, null)).toEqual([0, 4])
        expect(instanceRunToLight(buffer, 0, 0, -1, { bufferId: "bonds", section: 2 })).toEqual([1, 2])
        expect(instanceRunToLight(buffer, 0, 0, -1, { bufferId: "other", section: 2 })).toEqual([-1, -1])
        // A sub-buffer with no instances of the residue lights none
        expect(instanceRunToLight(buffer, 5, 0, 3, null)).toEqual([-1, -1])
    })

    test("A residue selection's residues, and the runs of instances it covers, joined where they meet", () => {
        const owners = ["/1/A/1(ALA)", "/1/A/2(GLY)", "/1/A/3(SER)", "/1/A/3(SER).B", "/1/B/1(ALA)", "/1/A/901(HOH)"]
        // As the colour rules' matcher reads a range (checked against gemmi): 3.B comes after 3
        expect(Array.from(selectedSections(owners, "/*/A/2-3/*") ?? [])).toEqual([1, 2])
        expect(Array.from(selectedSections(owners, "/*/A/2-3.B/*") ?? [])).toEqual([1, 2, 3])
        expect(Array.from(selectedSections(owners, "//A/1||//B/1") ?? [])).toEqual([0, 4])
        expect(selectedSections(owners, "//C")).toBeNull()
        expect(selectedSections(owners, null)).toBeNull()
        // Runs of residues 0..3 in one sub-buffer: 0 [0,2), 1 [2,5), 2 [5,6), 3 none
        const buffer = { pick_info: { instance_level_ranges: [[[0, 2, 2, 5, 5, 6, 0, 0]]], selected_sections: Int32Array.from([0, 2, 3]) } }
        expect(selectedInstanceRuns(buffer, 0)).toEqual([[0, 2], [5, 6]])
        buffer.pick_info.selected_sections = Int32Array.from([0, 1, 2])
        expect(selectedInstanceRuns(buffer, 0)).toEqual([[0, 6]])
        expect(selectedInstanceRuns(buffer, 1)).toEqual([])
    })
})
