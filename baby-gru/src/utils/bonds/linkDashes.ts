/**
 * The file's links (struct_conn / LINK records) that Coot leaves out of the bonds topology, added as Coot draws a link:
 * dashes, in each atom's colour.
 *
 * Coot draws every link of the file as a dashed bond (Bond_lines_container::add_link_bond_templ), finding its two atoms
 * by their names as the old fixed-width PDB format pads them. When it reads a file it copies the links from gemmi and
 * pads the names itself, and pads a three-character name on the wrong side ("ND2 ", not " ND2": coot-utils'
 * atom-selection-container.cc, transfer_links). Such a name matches no atom, and the link is dropped without a word:
 * every N-glycosylation (ASN ND2 - NAG C1), O-glycosylation through THR OG1, metal sites at HIS NE2, ASP OD1 or GLU OE1,
 * links to a nucleotide's OP1 or O3'. Here the links come from the molecule's gemmi structure, as Coot's do, and each
 * whose two atoms the topology holds and joins by no line of its own is added.
 *
 * As Coot reading a PDB file through mmdb, a link to a symmetry copy (gemmi's asu "different") is left out: drawn in
 * the asymmetric unit it would join the wrong atoms. Atoms are matched by alt conf exactly, as Coot matches them.
 */
import type { BondsTopology } from "./bondsTopology"
import { LINE_BEGIN_CAP, LINE_END_CAP, LineClass } from "./bondsTopology"

/** One end of a link, as crossRepresentationLinks' readConnections reads it from gemmi */
export type LinkDashEnd = { chain: string; seqNum: number; insCode: string; atomName: string; altLoc: string }
export type LinkDashLink = { end1: LinkDashEnd; end2: LinkDashEnd; asu?: string }

/** As Coot's add_dashed_bond: a dash in each odd nineteenth of the bond (or of each half, nine and a half to a half) */
const DASH_FLAGS = LineClass.DOUBLE | LINE_BEGIN_CAP | LINE_END_CAP

/**
 * The topology with the dashes of `links` Coot left out of it, or the topology itself where there are none.
 */
export const withLinkDashes = (topology: BondsTopology, links: readonly LinkDashLink[] | null | undefined): BondsTopology => {
    if (!links?.length || topology.atomCount === 0) return topology

    // The atoms by name, each model's own
    const key = (model: number | string, chain: string, seqNum: number, insCode: string, atomName: string, altLoc: string) =>
        `${model}/${chain}/${seqNum}/${insCode}/${atomName}/${altLoc}`
    const atoms = new Map<string, number>()
    const models = new Set<number>()
    for (let a = 0; a < topology.atomCount; a++) {
        models.add(topology.model[a])
        atoms.set(key(topology.model[a], topology.chain[a], topology.resNo[a], topology.insCode[a] ?? "", topology.atomName[a], topology.altLoc[a] ?? ""), a)
    }
    // The pairs of atoms Coot already joins (a bond, or the link's own dashes)
    const joined = new Set<string>()
    const pair = (a: number, b: number) => (a < b ? `${a}-${b}` : `${b}-${a}`)
    for (let j = 0; j < topology.lineCount; j++) {
        const a = topology.lineAtoms[2 * j]
        const b = topology.lineAtoms[2 * j + 1]
        if (a >= 0 && b >= 0 && a !== b) joined.add(pair(a, b))
    }

    const starts: number[] = []
    const ends: number[] = []
    const lineAtoms: number[] = []
    const P = topology.atomPositions
    const dash = (a: number, b: number, from: number[], to: number[], f1: number, f2: number) => {
        for (let k = 0; k < 3; k++) {
            starts.push(from[k] + (to[k] - from[k]) * f1)
            ends.push(from[k] + (to[k] - from[k]) * f2)
        }
        lineAtoms.push(a, b)
    }
    for (const model of models) {
        for (const { end1, end2, asu } of links) {
            if (asu === "different") continue
            const a = atoms.get(key(model, end1.chain, end1.seqNum, end1.insCode ?? "", end1.atomName, end1.altLoc ?? ""))
            const b = atoms.get(key(model, end2.chain, end2.seqNum, end2.insCode ?? "", end2.atomName, end2.altLoc ?? ""))
            if (a === undefined || b === undefined || a === b || joined.has(pair(a, b))) continue
            const pa = [P[3 * a], P[3 * a + 1], P[3 * a + 2]]
            const pb = [P[3 * b], P[3 * b + 1], P[3 * b + 2]]
            joined.add(pair(a, b))
            if (topology.element[a] === topology.element[b]) {
                // One element: dashes the whole way, nineteen parts, every other one
                for (let d = 0; d <= 19; d += 2) dash(a, b, pa, pb, d / 19, (d + 1) / 19)
            } else {
                // Each half from its own atom to the middle, nine and a half parts, every other one
                const mid = [0, 1, 2].map(k => (pa[k] + pb[k]) / 2)
                for (let d = 0; d <= 9.5; d += 2) dash(a, b, pa, mid, d / 9.5, (d + 1) / 9.5)
                for (let d = 0; d <= 9.5; d += 2) dash(a, b, pb, mid, d / 9.5, (d + 1) / 9.5)
            }
        }
    }
    if (lineAtoms.length === 0) return topology

    const added = lineAtoms.length / 2
    const join = <T extends Float32Array | Int32Array | Uint8Array>(make: new (n: number) => T, old: T, more: ArrayLike<number>): T => {
        const out = new make(old.length + more.length)
        out.set(old)
        out.set(more, old.length)
        return out
    }
    return {
        ...topology,
        lineCount: topology.lineCount + added,
        lineStarts: join(Float32Array, topology.lineStarts, starts),
        lineEnds: join(Float32Array, topology.lineEnds, ends),
        lineAtoms: join(Int32Array, topology.lineAtoms, lineAtoms),
        lineFlags: join(Uint8Array, topology.lineFlags, new Array(added).fill(DASH_FLAGS)),
    }
}
