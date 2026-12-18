/**
 * Moorhen's own bonds in a representation: Coot's topology (get_bonds_topology), coloured by the representation's
 * colour rules and Coot's colours (bondColours.ts), drawn by bondsBuilder.ts.
 *
 * Off until switched on (bondsSettings.enabled), as Moorhen's ribbons were. Anisotropic atoms (thermal
 * ellipsoids, ORTEP) and VdW balls are still Coot's.
 */
import type { moorhen } from "../../types/moorhen"
import type { AtomColourRule } from "../colourRuleAtoms"
import { BondColour, bondIndexColour, bondsAtomColours } from "./bondColours"
import { type InstancedBondsMesh, buildBonds } from "./bondsBuilder"
import { readBondsTopology, residueOwners } from "./bondsTopology"
import { type LinkBond, type LinkBondOptions, withLinkBonds } from "./linkBonds"
import { type CisPeptideMesh, cisPeptideMesh } from "./cisPeptides"
import type { libcootApi } from "../../types/libcoot"
import { MOORHEN_MESH_RESIDUE_TAG_KIND } from "../enums"
import { type MatchAtom, cidMatchesResidue, parseMultiCid } from "../ribbons/cidMatcher"

export const bondsSettings = { enabled: true }

/** An atom's CID from its residue's (as the owners name them) */
export const atomCid = (residue: string, atomName: string, altLoc: string): string => `${residue}/${atomName}${altLoc ? `:${altLoc}` : ""}`

/** Å: about half a bond's length, so that a pointer on a stick is on one of its atoms (OwnBondsPickInfo.pick_radius) */
const BOND_PICK_RADIUS = 0.8

/** The styles drawn as Moorhen's own bonds when they are switched on */
export const OWN_BONDS_STYLES = ["CBs", "ligands", "CAs"]

/** Coot's bond arguments, as MoorhenMoleculeRepresentation.getBondArgs gives them */
export type BondArgs = [string, boolean, number, number, boolean, boolean, boolean, boolean, number]

/** Whether these bond arguments are drawn as Moorhen's own bonds: thermal ellipsoids too (ellipsoids.ts) */
export const ownBondsDraw = (style: string, _bondArgs: BondArgs): boolean => bondsSettings.enabled && OWN_BONDS_STYLES.includes(style)

/** The probability surface Coot draws thermal ellipsoids at (molecules_container_t: "pass this in the api") */
export const ANISO_PROBABILITY = 0.5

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
    /** The molecule's links (its gemmi structure's connections), drawn as `linkOptions` say (linkBonds.ts) */
    links?: readonly LinkBond[]
    /** How the links are drawn: as Coot draws them where not given */
    linkOptions?: LinkBondOptions
    /** Mark the cis peptides, as Coot does (cisPeptides.ts): yes where not given */
    cisPeptides?: boolean
}

export type OwnBondsPickInfo = {
    /** One per atom drawn */
    pick_points: number[][]
    /** Each pick point's residue: the section of instance_level_ranges that lights with it */
    pick_point_sections: number[]
    /** Each pick point's atom CID, "/1/A/23(ALA)/CA" (":B" for an alt conf): its residue's (section_tags), and its atom */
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
    /** Each section's (residue's) bounds, 6 a section: its drawn atoms' least x, y, z and greatest; for the outline's area */
    section_bounds: Float32Array
    /** The residues (sections) of the molecule's residue selection, outlined in its colour (hoverOutline.ts) */
    selected_sections?: Int32Array | null
    /** As InstancedBondsMesh.instance_level_ranges: [level][geometry], 2 a residue */
    instance_level_ranges: Int32Array[][]
    /** The geometries (sub-buffers) whose instances are balls, and sticks: capped where the front clip plane cuts them (clipCaps.ts) */
    sphere_geometries: number[]
    cylinder_geometries: number[]
    /** The geometries whose instances are ORTEP balls (an octant cut away): capped too, but not across the gap */
    ortep_geometries: number[]
}

export type OwnBonds = InstancedBondsMesh & {
    /** One per residue drawn, in the ribbons' CID form: what instance_owners index */
    owners: string[]
    /** The cis peptides' marks, a mesh of their own (Coot's bonds mesh's "markup"), or null for none or not asked for */
    cis_peptides: CisPeptideMesh | null
    /**
     * What the renderer picks and lights by: a point at each atom drawn, belonging to its residue, whose
     * instances light together (drawCore.ts, uHighlightInstanceFrom)
     */
    pick_info: OwnBondsPickInfo
}

/** A representation's bonds, drawn by Moorhen */
export const drawOwnBonds = async (request: OwnBondsRequest): Promise<OwnBonds> => {
    const [mode, isDark, bondWidth, atomRadiusBondRatio, showAniso, showOrtep, showAnisoAsEmpty, drawHydrogens, smoothness] = request.bondArgs
    const raw = await request.getTopology(request.imol, request.cid, mode, drawHydrogens, request.drawMissingLoops)
    const topology = withLinkBonds(readBondsTopology(raw), request.links, request.linkOptions)
    // As Coot is told (set_bond_colours): the first rule says whether rules colour atoms other than carbon
    const applyColourToNonCarbonAtoms = !!request.rules[0]?.applyColourToNonCarbonAtoms
    const atomColours = await bondsAtomColours(topology, request.rules, applyColourToNonCarbonAtoms, request.imol, isDark, request.resolveCid)
    // A missing loop's dashes stand for no atom: Coot draws them in its grey
    const colours = { ...atomColours, noAtom: [...bondIndexColour(BondColour.GREY, request.imol, isDark), 1] }
    const { owners, atomOwners, ownerChains } = residueOwners(topology)
    const mesh = buildBonds(topology, colours, atomOwners, {
        bondWidth,
        atomRadiusToBondWidthRatio: atomRadiusBondRatio,
        smoothness,
        // Coot draws CAs and ligands as sticks alone
        noBalls: mode === "CA+LIGANDS",
        // ORTEP and "empty" only for atoms drawn as ellipsoids at all, as Coot's
        aniso: showAniso ? { probability: ANISO_PROBABILITY, ortep: !!showOrtep, empty: !!showAnisoAsEmpty } : undefined,
    }, ownerChains)
    const drawn = new Uint8Array(topology.atomCount)
    for (const atoms of mesh.instance_atoms[0]) for (const atom of atoms) if (atom >= 0) drawn[atom] = 1
    const pick_points: number[][] = []
    const pick_point_sections: number[] = []
    const pick_point_tags: string[] = []
    const section_bounds = new Float32Array(6 * owners.length)
    for (let s = 0; s < owners.length; s++) section_bounds.set([Infinity, Infinity, Infinity, -Infinity, -Infinity, -Infinity], 6 * s)
    const P = topology.atomPositions
    for (let atom = 0; atom < topology.atomCount; atom++) {
        if (!drawn[atom]) continue
        pick_points.push([P[3 * atom], P[3 * atom + 1], P[3 * atom + 2]])
        const section = atomOwners[atom]
        pick_point_sections.push(section)
        // The atom, in its residue: what the hover's label names (ActivityIndicator); its residue (section_tags) is what
        // lights, and anything that wants the residue reads it from this CID's residue part (cidToSpec)
        pick_point_tags.push(atomCid(owners[section], topology.atomName[atom], topology.altLoc[atom]))
        for (let k = 0; k < 3; k++) {
            section_bounds[6 * section + k] = Math.min(section_bounds[6 * section + k], P[3 * atom + k])
            section_bounds[6 * section + 3 + k] = Math.max(section_bounds[6 * section + 3 + k], P[3 * atom + k])
        }
    }
    return {
        ...mesh,
        owners,
        cis_peptides: request.cisPeptides === false ? null : cisPeptideMesh(topology),
        pick_info: {
            pick_points,
            pick_point_sections,
            pick_point_tags,
            pick_tag_kind: MOORHEN_MESH_RESIDUE_TAG_KIND,
            pick_radius: Math.max(BOND_PICK_RADIUS, bondWidth * Math.max(1, atomRadiusBondRatio)),
            section_tags: owners,
            section_bounds,
            instance_level_ranges: mesh.instance_level_ranges,
            sphere_geometries: mesh.geometry_names.flatMap((name, j) => (name === "atoms" ? [j] : [])),
            cylinder_geometries: mesh.geometry_names.flatMap((name, j) => (name.startsWith("cylinder") ? [j] : [])),
            ortep_geometries: mesh.geometry_names.flatMap((name, j) => (name === "anisotropic-ortep-atoms" ? [j] : [])),
        },
    }
}

/** A residue CID as the owners name them, "/1/A/23(ALA)" (".B" after it for an insertion code), read for the matcher */
const ownerResidue = (cid: string): MatchAtom | null => {
    const m = /^\/([^/]*)\/([^/]*)\/(-?\d+)\(([^)]*)\)(?:\.(.*))?$/.exec(cid)
    return m ? { model: m[1], chain: m[2], seqNum: parseInt(m[3], 10), insCode: m[5] ?? "", resName: m[4], atomName: "", element: "", altLoc: "" } : null
}

/**
 * Which of `owners` (residue CIDs, OwnBonds.owners) a residue selection's CID selects, by its residue part: the
 * sections to outline as selected. Null for none, or for a CID the matcher cannot read.
 */
export const selectedSections = (owners: readonly string[], cid: string | null | undefined): Int32Array | null => {
    if (!cid) return null
    const parsed = parseMultiCid(cid)
    if (!parsed) return null
    const selected: number[] = []
    owners.forEach((owner, section) => {
        const residue = ownerResidue(owner)
        if (residue && parsed.some(part => cidMatchesResidue(part, residue))) selected.push(section)
    })
    return selected.length ? Int32Array.from(selected) : null
}
