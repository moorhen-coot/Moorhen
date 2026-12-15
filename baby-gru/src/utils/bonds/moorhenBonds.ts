/**
 * Moorhen's own bonds in a representation: Coot's topology (get_bonds_topology), coloured by the representation's
 * colour rules and Coot's colours (bondColours.ts), drawn by bondsBuilder.ts.
 *
 * Off until switched on (bondsSettings.enabled), as Moorhen's ribbons were. Anisotropic atoms (thermal
 * ellipsoids, ORTEP) and VdW balls are still Coot's.
 */
import type { moorhen } from "../../types/moorhen"
import type { AtomColourRule } from "../colourRuleAtoms"
import { bondsAtomColours } from "./bondColours"
import { type InstancedBondsMesh, buildBonds } from "./bondsBuilder"
import { readBondsTopology, residueOwners } from "./bondsTopology"
import type { libcootApi } from "../../types/libcoot"
import { MOORHEN_MESH_RESIDUE_TAG_KIND } from "../enums"

export const bondsSettings = { enabled: true }

/** Å: about half a bond's length, so that a pointer on a stick is on one of its atoms (OwnBondsPickInfo.pick_radius) */
const BOND_PICK_RADIUS = 0.8

/** The styles drawn as Moorhen's own bonds when they are switched on */
export const OWN_BONDS_STYLES = ["CBs", "ligands", "CAs"]

/** Coot's bond arguments, as MoorhenMoleculeRepresentation.getBondArgs gives them */
export type BondArgs = [string, boolean, number, number, boolean, boolean, boolean, boolean, number]

/** Whether these bond arguments can be drawn as Moorhen's own bonds: not as thermal ellipsoids */
export const ownBondsDraw = (style: string, bondArgs: BondArgs): boolean => {
    const [, , , , showAniso, showOrtep] = bondArgs
    return bondsSettings.enabled && OWN_BONDS_STYLES.includes(style) && !showAniso && !showOrtep
}

export type OwnBondsRequest = {
    imol: number
    /** The selection, "/*" + "/*" + "/*" + "/*" (or "") for the whole molecule */
    cid: string
    bondArgs: BondArgs
    drawMissingLoops: boolean
    /** The representation's colour rules, as getUserDefinedColours gives them */
    rules: readonly (AtomColourRule & { applyColourToNonCarbonAtoms?: boolean })[]
    getTopology: (imol: number, cid: string, mode: string, drawHydrogens: boolean, drawMissingLoops: boolean) => Promise<libcootApi.BondsTopologyJS>
    resolveCid: (cid: string) => Promise<readonly moorhen.AtomInfo[]>
}

export type OwnBondsPickInfo = {
    /** One per atom drawn */
    pick_points: number[][]
    /** Each pick point's residue: the section of instance_level_ranges that lights with it */
    pick_point_sections: number[]
    /** Each pick point's residue CID */
    pick_point_tags: string[]
    pick_tag_kind: string
    /**
     * How near the pointer's ray a pick point is for the ray to be on it: then it is a hit, at its depth, and the
     * nearer of it and a mesh the ray also hits (a ribbon behind) wins (getAtomFomMouseXY). Enough to take in the
     * sticks: every point of a bond is within half its length of an atom.
     */
    pick_radius: number
    /** Each section's (residue's) CID: what the sequence viewer finds a residue by (HoverSection.tsx) */
    section_tags: string[]
    /** As InstancedBondsMesh.instance_level_ranges: [level][geometry], 2 a residue */
    instance_level_ranges: Int32Array[][]
}

export type OwnBonds = InstancedBondsMesh & {
    /** One per residue drawn, in the ribbons' CID form: what instance_owners index */
    owners: string[]
    /**
     * What the renderer picks and lights by: a point at each atom drawn, belonging to its residue, whose
     * instances light together (drawCore.ts, uHighlightInstanceFrom)
     */
    pick_info: OwnBondsPickInfo
}

/** A representation's bonds, drawn by Moorhen */
export const drawOwnBonds = async (request: OwnBondsRequest): Promise<OwnBonds> => {
    const [mode, isDark, bondWidth, atomRadiusBondRatio, , , , drawHydrogens, smoothness] = request.bondArgs
    const raw = await request.getTopology(request.imol, request.cid, mode, drawHydrogens, request.drawMissingLoops)
    const topology = readBondsTopology(raw)
    // As Coot is told (set_bond_colours): the first rule says whether rules colour atoms other than carbon
    const applyColourToNonCarbonAtoms = !!request.rules[0]?.applyColourToNonCarbonAtoms
    const colours = await bondsAtomColours(topology, request.rules, applyColourToNonCarbonAtoms, request.imol, isDark, request.resolveCid)
    const { owners, atomOwners, ownerChains } = residueOwners(topology)
    const mesh = buildBonds(topology, colours, atomOwners, {
        bondWidth,
        atomRadiusToBondWidthRatio: atomRadiusBondRatio,
        smoothness,
        // Coot draws CAs and ligands as sticks alone
        noBalls: mode === "CA+LIGANDS",
    }, ownerChains)
    const drawn = new Uint8Array(topology.atomCount)
    for (const atoms of mesh.instance_atoms[0]) for (const atom of atoms) if (atom >= 0) drawn[atom] = 1
    const pick_points: number[][] = []
    const pick_point_sections: number[] = []
    const pick_point_tags: string[] = []
    const P = topology.atomPositions
    for (let atom = 0; atom < topology.atomCount; atom++) {
        if (!drawn[atom]) continue
        pick_points.push([P[3 * atom], P[3 * atom + 1], P[3 * atom + 2]])
        pick_point_sections.push(atomOwners[atom])
        pick_point_tags.push(owners[atomOwners[atom]])
    }
    return {
        ...mesh,
        owners,
        pick_info: {
            pick_points,
            pick_point_sections,
            pick_point_tags,
            pick_tag_kind: MOORHEN_MESH_RESIDUE_TAG_KIND,
            pick_radius: Math.max(BOND_PICK_RADIUS, bondWidth * Math.max(1, atomRadiusBondRatio)),
            section_tags: owners,
            instance_level_ranges: mesh.instance_level_ranges,
        },
    }
}
