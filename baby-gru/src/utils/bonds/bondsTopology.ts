/**
 * The bonds topology Coot gives (get_bonds_topology, wasm_src/moorhen-wrappers-helpers.h), read into arrays, and
 * the residues its atoms belong to.
 *
 * Coot decides what is bonded to what (dictionaries, links, metals, waters, missing loops); Moorhen draws it
 * (bondsBuilder.ts).
 */
import type { libcootApi } from "../../types/libcoot"

export type BondsTopology = {
    atomCount: number
    /** 3 an atom */
    atomPositions: Float32Array
    model: Int32Array
    chain: string[]
    resNo: Int32Array
    insCode: string[]
    resName: string[]
    atomName: string[]
    altLoc: string[]
    element: string[]
    /** 1 an atom: ATOM_NO_DICTIONARY, ATOM_HETATM */
    atomFlags: Uint8Array
    lineCount: number
    /** 3 a line */
    lineStarts: Float32Array
    lineEnds: Float32Array
    /** 2 a line: Coot's atom indices of its ends' atoms, -1 for none */
    lineAtoms: Int32Array
    /** 1 a line: LINE_CLASS_MASK, LINE_BEGIN_CAP, LINE_END_CAP, LINE_THIN */
    lineFlags: Uint8Array
    ballCount: number
    ballAtoms: Int32Array
    /** 3 a ball */
    ballPositions: Float32Array
    ballRadiusScale: Float32Array
    /** 1 a ball: BALL_WATER, BALL_HYDROGEN, BALL_ANISO */
    ballFlags: Uint8Array
    /** 6 a ball: u11 u22 u33 u12 u13 u23 (zeros when not anisotropic) */
    ballAniso: Float32Array
    /** The cis peptides Coot marks (none from a wasm built before they were added) */
    cisPeptideCount: number
    /** 12 a cis peptide: CA, C, N and the next residue's CA */
    cisPeptideQuads: Float32Array
    /** 1 a cis peptide: CIS_PEPTIDE, PRE_PRO_CIS_PEPTIDE, TWISTED_TRANS_PEPTIDE */
    cisPeptideTypes: Uint8Array
    /** 4 a cis peptide: its atoms' indices, -1 where unknown */
    cisPeptideAtoms: Int32Array
}

export const CIS_PEPTIDE = 1
export const PRE_PRO_CIS_PEPTIDE = 2
export const TWISTED_TRANS_PEPTIDE = 3

export const ATOM_NO_DICTIONARY = 1
export const ATOM_HETATM = 2

/** Coot's graphics_line_t::cylinder_class_t */
export const LINE_CLASS_MASK = 7
export const LineClass = { UNK: 0, SINGLE: 1, DOUBLE: 2, TRIPLE: 3, KEK_DOUBLE_BOND_INNER_BOND: 4 } as const
export const LINE_BEGIN_CAP = 8
export const LINE_END_CAP = 16
export const LINE_THIN = 32

export const BALL_WATER = 1
export const BALL_HYDROGEN = 2
export const BALL_ANISO = 4

const empty = { f: new Float32Array(0), i: new Int32Array(0), u: new Uint8Array(0) }

/** Coot's topology read into arrays */
export const readBondsTopology = (raw: libcootApi.BondsTopologyJS): BondsTopology => {
    const atomCount = raw.atomCount ?? 0
    const model = new Int32Array(atomCount)
    const resNo = new Int32Array(atomCount)
    const chain: string[] = new Array(atomCount)
    const insCode: string[] = new Array(atomCount)
    const resName: string[] = new Array(atomCount)
    const atomName: string[] = new Array(atomCount)
    const altLoc: string[] = new Array(atomCount)
    const element: string[] = new Array(atomCount)
    const lines = atomCount > 0 ? raw.atomIds.split("\n") : []
    for (let i = 0; i < atomCount; i++) {
        const fields = (lines[i] ?? "").split("\t")
        model[i] = parseInt(fields[0]) || 0
        chain[i] = fields[1] ?? ""
        resNo[i] = parseInt(fields[2]) || 0
        insCode[i] = fields[3] ?? ""
        resName[i] = fields[4] ?? ""
        atomName[i] = fields[5] ?? ""
        altLoc[i] = fields[6] ?? ""
        element[i] = fields[7] ?? ""
    }
    return {
        atomCount,
        atomPositions: raw.atomPositions ?? empty.f,
        model,
        chain,
        resNo,
        insCode,
        resName,
        atomName,
        altLoc,
        element,
        atomFlags: raw.atomFlags ?? new Uint8Array(atomCount),
        lineCount: raw.lineCount ?? 0,
        lineStarts: raw.lineStarts ?? empty.f,
        lineEnds: raw.lineEnds ?? empty.f,
        lineAtoms: raw.lineAtoms ?? empty.i,
        lineFlags: raw.lineFlags ?? empty.u,
        ballCount: raw.ballCount ?? 0,
        ballAtoms: raw.ballAtoms ?? empty.i,
        ballPositions: raw.ballPositions ?? empty.f,
        ballRadiusScale: raw.ballRadiusScale ?? empty.f,
        ballFlags: raw.ballFlags ?? empty.u,
        ballAniso: raw.ballAniso ?? empty.f,
        cisPeptideCount: raw.cisPeptideCount ?? 0,
        cisPeptideQuads: raw.cisPeptideQuads ?? empty.f,
        cisPeptideTypes: raw.cisPeptideTypes ?? empty.u,
        cisPeptideAtoms: raw.cisPeptideAtoms ?? empty.i,
    }
}

/** A residue's CID as the ribbons name their owners, "/1/A/23(ALA)" (".B" after it for an insertion code) */
export const residueCid = (model: number, chain: string, resNo: number, resName: string, insCode: string) =>
    `/${model}/${chain}/${resNo}(${resName})${insCode ? "." + insCode : ""}`

export type ResidueOwners = {
    /** One per residue, in the order first met: its CID, as the ribbons name their owners */
    owners: string[]
    /** Each atom's residue, an index into owners */
    atomOwners: Int32Array
    /** Each residue's chain (of its model), numbered in the order first met: what lights together a level up */
    ownerChains: Int32Array
}

/** The residues of the topology's atoms, in the order first met, and each atom's place among them */
export const residueOwners = (topology: BondsTopology): ResidueOwners => {
    const owners: string[] = []
    const chainOf: number[] = []
    const byCid = new Map<string, number>()
    const chains = new Map<string, number>()
    const atomOwners = new Int32Array(topology.atomCount)
    for (let i = 0; i < topology.atomCount; i++) {
        const cid = residueCid(topology.model[i], topology.chain[i], topology.resNo[i], topology.resName[i], topology.insCode[i])
        let owner = byCid.get(cid)
        if (owner === undefined) {
            owner = owners.length
            owners.push(cid)
            byCid.set(cid, owner)
            const chainKey = `${topology.model[i]}/${topology.chain[i]}`
            let chain = chains.get(chainKey)
            if (chain === undefined) {
                chain = chains.size
                chains.set(chainKey, chain)
            }
            chainOf.push(chain)
        }
        atomOwners[i] = owner
    }
    return { owners, atomOwners, ownerChains: Int32Array.from(chainOf) }
}

/** Each atom's chain index as Coot numbers chains for its colour wheel: the first model's chains, in order */
export const chainIndices = (topology: BondsTopology): Int32Array => {
    const firstModel = topology.atomCount > 0 ? Math.min(...new Set(topology.model)) : 0
    const order = new Map<string, number>()
    for (let i = 0; i < topology.atomCount; i++)
        if (topology.model[i] === firstModel && !order.has(topology.chain[i])) order.set(topology.chain[i], order.size)
    const indices = new Int32Array(topology.atomCount)
    for (let i = 0; i < topology.atomCount; i++) {
        let index = order.get(topology.chain[i])
        if (index === undefined) {
            index = order.size
            order.set(topology.chain[i], index)
        }
        indices[i] = index
    }
    return indices
}
