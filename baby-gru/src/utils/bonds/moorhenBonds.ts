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

export const bondsSettings = { enabled: false }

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

export type OwnBonds = InstancedBondsMesh & {
    /** One per residue drawn, in the ribbons' CID form: what instance_owners index */
    owners: string[]
}

/** A representation's bonds, drawn by Moorhen */
export const drawOwnBonds = async (request: OwnBondsRequest): Promise<OwnBonds> => {
    const [mode, isDark, bondWidth, atomRadiusBondRatio, , , , drawHydrogens, smoothness] = request.bondArgs
    const raw = await request.getTopology(request.imol, request.cid, mode, drawHydrogens, request.drawMissingLoops)
    const topology = readBondsTopology(raw)
    // As Coot is told (set_bond_colours): the first rule says whether rules colour atoms other than carbon
    const applyColourToNonCarbonAtoms = !!request.rules[0]?.applyColourToNonCarbonAtoms
    const colours = await bondsAtomColours(topology, request.rules, applyColourToNonCarbonAtoms, request.imol, isDark, request.resolveCid)
    const { owners, atomOwners } = residueOwners(topology)
    const mesh = buildBonds(topology, colours, atomOwners, {
        bondWidth,
        atomRadiusToBondWidthRatio: atomRadiusBondRatio,
        smoothness,
        // Coot draws CAs and ligands as sticks alone
        noBalls: mode === "CA+LIGANDS",
    })
    return { ...mesh, owners }
}
