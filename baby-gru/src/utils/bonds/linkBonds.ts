/**
 * The file's links (struct_conn / LINK records) in Moorhen's own bonds: drawn as Coot draws them, or not, as the bond
 * settings say (moorhen.cootBondOptions: showBasePairHBonds, dashedCovalentLinks).
 *
 * Coot draws every link of the file as a dashed bond (Bond_lines_container::add_link_bond_templ), whatever its kind:
 * a glycosidic bond, an N-glycosylation, a disulphide, a metal's coordination, a base pair's hydrogen bond. It finds the
 * two atoms by their names as the old fixed-width PDB format pads them; but when it reads a file it copies the links
 * from gemmi and pads the names itself, a three-character name on the wrong side ("ND2 ", not " ND2": coot-utils'
 * atom-selection-container.cc, transfer_links), so such a link matches no atom and is dropped without a word - every
 * N-glycosylation (ASN ND2 - NAG C1), O-glycosylation through THR OG1, metal sites at HIS NE2, ASP OD1 or GLU OE1. Here
 * the links come from the molecule's gemmi structure, as Coot's do, with gemmi's kind for each, and:
 *  - a link Coot dropped is added, dashed as Coot dashes one (add_dashed_bond);
 *  - hydrogen-bond links (gemmi's "hydrog": a nucleic acid's base pairs) are left out unless showBasePairHBonds;
 *  - covalent links ("covale", "disulf") are drawn as a solid bond, coloured and owned half by half as any other,
 *    unless dashedCovalentLinks - where Coot has a solid bond of its own between the two atoms already (a sugar chain's
 *    next residue: add_carbohydrate_bonds), only its dashes go;
 *  - metal coordination and links of no known kind stay dashed.
 * As Coot reading a PDB file through mmdb, a link to a symmetry copy (gemmi's asu "different") is left out: drawn in the
 * asymmetric unit it would join the wrong atoms. Atoms are matched by alt conf exactly, as Coot matches them.
 */
import type { BondsTopology } from "./bondsTopology"
import { LINE_BEGIN_CAP, LINE_CLASS_MASK, LINE_END_CAP, LineClass } from "./bondsTopology"

/** One end of a link, as crossRepresentationLinks' readConnections reads it from gemmi */
export type LinkBondEnd = { chain: string; seqNum: number; insCode: string; atomName: string; altLoc: string }
/** `type`: gemmi's kind ("covale", "disulf", "hydrog", "metalc", "unknown"); `asu`: "same", "different" or "any" */
export type LinkBond = { end1: LinkBondEnd; end2: LinkBondEnd; type?: string; asu?: string }

export type LinkBondOptions = {
    /** The file's hydrogen-bond links (base pairs), dashed. Coot: yes */
    basePairHBonds: boolean
    /** Covalent links dashed rather than solid. Coot: yes */
    dashedCovalentLinks: boolean
}

export const COOT_LINK_OPTIONS: LinkBondOptions = { basePairHBonds: true, dashedCovalentLinks: true }

/** As Coot's add_dashed_bond draws a dash: its class, with both ends capped */
const DASH_FLAGS = LineClass.DOUBLE | LINE_BEGIN_CAP | LINE_END_CAP
/** A dash is a nineteenth of its bond, or of a half: no link is long enough to have one longer than this */
const MAX_DASH = 0.4

const isCovalent = (type: string | undefined) => type === "covale" || type === "disulf"

/**
 * The topology with its links drawn as `options` say, or the topology itself where that changes nothing.
 */
export const withLinkBonds = (topology: BondsTopology, links: readonly LinkBond[] | null | undefined,
                              options: LinkBondOptions = COOT_LINK_OPTIONS): BondsTopology => {
    if (!links?.length || topology.atomCount === 0) return topology

    // The atoms by name, each model's own
    const key = (model: number, chain: string, seqNum: number, insCode: string, atomName: string, altLoc: string) =>
        `${model}/${chain}/${seqNum}/${insCode}/${atomName}/${altLoc}`
    const atoms = new Map<string, number>()
    const models = new Set<number>()
    for (let a = 0; a < topology.atomCount; a++) {
        models.add(topology.model[a])
        atoms.set(key(topology.model[a], topology.chain[a], topology.resNo[a], topology.insCode[a] ?? "", topology.atomName[a], topology.altLoc[a] ?? ""), a)
    }
    // Coot's lines by the pair of atoms they join: its dashes, and the rest
    const pair = (a: number, b: number) => (a < b ? `${a}-${b}` : `${b}-${a}`)
    const dashesOf = new Map<string, number[]>()
    const solid = new Set<string>()
    const S = topology.lineStarts
    const E = topology.lineEnds
    for (let j = 0; j < topology.lineCount; j++) {
        const a = topology.lineAtoms[2 * j]
        const b = topology.lineAtoms[2 * j + 1]
        if (a < 0 || b < 0 || a === b) continue
        const length = Math.hypot(E[3 * j] - S[3 * j], E[3 * j + 1] - S[3 * j + 1], E[3 * j + 2] - S[3 * j + 2])
        const flags = topology.lineFlags[j]
        const isDash = (flags & (LINE_CLASS_MASK | LINE_BEGIN_CAP | LINE_END_CAP)) === DASH_FLAGS && length < MAX_DASH
        if (isDash) {
            const p = pair(a, b)
            const list = dashesOf.get(p)
            if (list) list.push(j)
            else dashesOf.set(p, [j])
        } else {
            solid.add(pair(a, b))
        }
    }

    const dropped = new Set<number>()
    const starts: number[] = []
    const ends: number[] = []
    const lineAtoms: number[] = []
    const lineFlags: number[] = []
    const P = topology.atomPositions
    const line = (a: number, b: number, from: number[], to: number[], f1: number, f2: number, flags: number) => {
        for (let k = 0; k < 3; k++) {
            starts.push(from[k] + (to[k] - from[k]) * f1)
            ends.push(from[k] + (to[k] - from[k]) * f2)
        }
        lineAtoms.push(a, b)
        lineFlags.push(flags)
    }
    const done = new Set<string>()
    for (const model of models) {
        for (const { end1, end2, type, asu } of links) {
            if (asu === "different") continue
            const a = atoms.get(key(model, end1.chain, end1.seqNum, end1.insCode ?? "", end1.atomName, end1.altLoc ?? ""))
            const b = atoms.get(key(model, end2.chain, end2.seqNum, end2.insCode ?? "", end2.atomName, end2.altLoc ?? ""))
            if (a === undefined || b === undefined || a === b) continue
            const p = pair(a, b)
            if (done.has(p)) continue
            done.add(p)
            const cootDashes = dashesOf.get(p) ?? []
            const pa = [P[3 * a], P[3 * a + 1], P[3 * a + 2]]
            const pb = [P[3 * b], P[3 * b + 1], P[3 * b + 2]]
            if (type === "hydrog" && !options.basePairHBonds) {
                cootDashes.forEach(j => dropped.add(j))
            } else if (isCovalent(type) && !options.dashedCovalentLinks) {
                cootDashes.forEach(j => dropped.add(j))
                // A bond, as any other: split at its middle by the builder, each half its atom's
                if (!solid.has(p)) line(a, b, pa, pb, 0, 1, LineClass.SINGLE)
            } else if (cootDashes.length === 0 && !solid.has(p)) {
                if (topology.element[a] === topology.element[b]) {
                    // One element: dashes the whole way, nineteen parts, every other one
                    for (let d = 0; d <= 19; d += 2) line(a, b, pa, pb, d / 19, (d + 1) / 19, DASH_FLAGS)
                } else {
                    // Each half from its own atom to the middle, nine and a half parts, every other one
                    const mid = [0, 1, 2].map(k => (pa[k] + pb[k]) / 2)
                    for (let d = 0; d <= 9.5; d += 2) line(a, b, pa, mid, d / 9.5, (d + 1) / 9.5, DASH_FLAGS)
                    for (let d = 0; d <= 9.5; d += 2) line(a, b, pb, mid, d / 9.5, (d + 1) / 9.5, DASH_FLAGS)
                }
            }
        }
    }
    if (lineAtoms.length === 0 && dropped.size === 0) return topology

    // Coot's lines, less those dropped, then those added
    const kept: number[] = []
    for (let j = 0; j < topology.lineCount; j++) if (!dropped.has(j)) kept.push(j)
    const count = kept.length + lineFlags.length
    const outStarts = new Float32Array(3 * count)
    const outEnds = new Float32Array(3 * count)
    const outAtoms = new Int32Array(2 * count)
    const outFlags = new Uint8Array(count)
    kept.forEach((j, i) => {
        outStarts.set(S.subarray(3 * j, 3 * j + 3), 3 * i)
        outEnds.set(E.subarray(3 * j, 3 * j + 3), 3 * i)
        outAtoms.set(topology.lineAtoms.subarray(2 * j, 2 * j + 2), 2 * i)
        outFlags[i] = topology.lineFlags[j]
    })
    outStarts.set(starts, 3 * kept.length)
    outEnds.set(ends, 3 * kept.length)
    outAtoms.set(lineAtoms, 2 * kept.length)
    outFlags.set(lineFlags, kept.length)
    return { ...topology, lineCount: count, lineStarts: outStarts, lineEnds: outEnds, lineAtoms: outAtoms, lineFlags: outFlags }
}
