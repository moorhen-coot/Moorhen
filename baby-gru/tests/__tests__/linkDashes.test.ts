/**
 * The file's links Coot leaves out of the bonds topology, added as Coot draws a link (linkDashes.ts).
 */
import { expect, test } from "@jest/globals"
import { withLinkDashes } from "../../src/utils/bonds/linkDashes"
import { type BondsTopology, LineClass } from "../../src/utils/bonds/bondsTopology"

type Atom = { x: number; chain: string; resNo: number; name: string; element: string; altLoc?: string }

const topology = (atoms: Atom[], lines: [number, number][] = []): BondsTopology => ({
    atomCount: atoms.length,
    atomPositions: Float32Array.from(atoms.flatMap((a) => [a.x, 0, 0])),
    model: Int32Array.from(atoms.map(() => 1)),
    chain: atoms.map((a) => a.chain),
    resNo: Int32Array.from(atoms.map((a) => a.resNo)),
    insCode: atoms.map(() => ""),
    resName: atoms.map(() => "UNK"),
    atomName: atoms.map((a) => a.name),
    altLoc: atoms.map((a) => a.altLoc ?? ""),
    element: atoms.map((a) => a.element),
    atomFlags: new Uint8Array(atoms.length),
    lineCount: lines.length,
    lineStarts: Float32Array.from(lines.flatMap(([a]) => [atoms[a].x, 0, 0])),
    lineEnds: Float32Array.from(lines.flatMap(([, b]) => [atoms[b].x, 0, 0])),
    lineAtoms: Int32Array.from(lines.flat()),
    lineFlags: Uint8Array.from(lines.map(() => LineClass.SINGLE)),
    ballCount: 0, ballAtoms: new Int32Array(0), ballPositions: new Float32Array(0), ballRadiusScale: new Float32Array(0),
    ballFlags: new Uint8Array(0), ballAniso: new Float32Array(0),
})

const end = (chain: string, seqNum: number, atomName: string, altLoc = "") => ({ chain, seqNum, insCode: "", atomName, altLoc })

const atoms: Atom[] = [
    { x: 0, chain: "C", resNo: 565, name: "ND2", element: "N" },
    { x: 1.44, chain: "a", resNo: 1, name: "C1", element: "C" },
    { x: 3, chain: "A", resNo: 74, name: "SG", element: "S" },
    { x: 5, chain: "A", resNo: 90, name: "SG", element: "S" },
]

test("A link between two elements: five dashes in each half, from each atom towards the middle, Coot's dashed class", () => {
    const out = withLinkDashes(topology(atoms), [{ end1: end("C", 565, "ND2"), end2: end("a", 1, "C1") }])
    expect(out.lineCount).toBe(10)
    expect(Array.from(out.lineAtoms)).toEqual(new Array(10).fill([0, 1]).flat())
    // The first from the nitrogen, the first from the carbon: each starting on its atom, a 9.5th of the half long
    expect(out.lineStarts[0]).toBeCloseTo(0)
    expect(out.lineEnds[0]).toBeCloseTo(0.72 / 9.5)
    expect(out.lineStarts[15]).toBeCloseTo(1.44)
    expect(out.lineEnds[15]).toBeCloseTo(1.44 - 0.72 / 9.5)
    expect(out.lineFlags[0] & 7).toBe(LineClass.DOUBLE)
})

test("A link within one element: ten dashes the whole way", () => {
    const out = withLinkDashes(topology(atoms), [{ end1: end("A", 74, "SG"), end2: end("A", 90, "SG") }])
    expect(out.lineCount).toBe(10)
    expect(out.lineEnds[3 * 9]).toBeCloseTo(3 + 2 * 19 / 19)
})

test("Left out: links Coot draws itself, to a symmetry copy, to atoms not drawn, and alt confs that do not match", () => {
    const drawn = topology(atoms, [[0, 1]])
    expect(withLinkDashes(drawn, [{ end1: end("C", 565, "ND2"), end2: end("a", 1, "C1") }])).toBe(drawn)
    const t = topology(atoms)
    expect(withLinkDashes(t, [{ end1: end("C", 565, "ND2"), end2: end("a", 1, "C1"), asu: "different" }])).toBe(t)
    expect(withLinkDashes(t, [{ end1: end("C", 565, "ND2"), end2: end("b", 1, "C1") }])).toBe(t)
    expect(withLinkDashes(t, [{ end1: end("C", 565, "ND2", "A"), end2: end("a", 1, "C1") }])).toBe(t)
    expect(withLinkDashes(t, [])).toBe(t)
})
