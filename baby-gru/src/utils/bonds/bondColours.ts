/**
 * Coot's bond and atom colours, for the atoms of Moorhen's own bonds that no colour rule colours.
 *
 * As Coot gives them in its colour-by-chain-and-dictionary bonds (Bond_lines_container::atom_colour with
 * COLOUR_BY_CHAIN_C_ONLY, then molecule_t::get_bond_colour_by_mol_no): a colour index by element, a colour for
 * the index from one of two tables (dark or light background), and that colour's hue turned by 1 - 21/360 of
 * a turn. Carbon is turned again by the molecule's colour-map rotation, (imol + 1) * 0.24 degrees. Atoms of a
 * residue type with no dictionary are magenta. Other carbons take their chain's colour from a colour wheel.
 *
 * Checked against the colours of Coot's own instanced bonds (tests/__tests__/bondColours.test.js).
 *
 * In Moorhen, colour rules colour the carbons (and every atom, with applyColourToNonCarbonAtoms) and those
 * colours are used as they are, so most of this is for non-carbon atoms.
 */

import type { moorhen } from "../../types/moorhen"
import { type AtomColourRule, matchAtomsByRules } from "../colourRuleAtoms"
import { ATOM_NO_DICTIONARY, type BondsTopology, chainIndices } from "./bondsTopology"

export type RGB = [number, number, number]

/** Coot's bond colour indices (coords/mmdb-extras.hh, bond_colours) */
export const BondColour = {
    CARBON: 0,
    YELLOW: 1,
    RED: 2,
    BLUE: 3,
    GREEN: 4,
    MAGENTA: 5,
    GREY: 6,
    ORANGE: 7,
    CYAN: 8,
    HYDROGEN_GREY: 9,
    DARK_BROWN: 10,
    DARK_GREEN: 11,
    DARK_ORANGE: 12,
    DEUTERIUM_PINK: 13,
    DARK_VIOLET: 14,
    VIOLET: 15,
    GREEN_BUT_SLIGHTLY_BLUE: 16,
    BORON_PINK: 1002,
} as const

/** Coot's colour index of an element (trimmed, any case), as for a non-carbon in colour-by-chain-carbons-only */
export const elementColourIndex = (element: string): number => {
    switch (element.trim().toUpperCase()) {
        case "C":
            return BondColour.CARBON
        case "N":
            return BondColour.BLUE
        case "O":
            return BondColour.RED
        case "S":
            return BondColour.YELLOW
        case "P":
            return BondColour.ORANGE
        case "H":
            return BondColour.HYDROGEN_GREY
        case "D":
            return BondColour.DEUTERIUM_PINK
        case "F":
            return BondColour.GREEN_BUT_SLIGHTLY_BLUE
        case "CL":
            return BondColour.GREEN
        case "BR":
            return BondColour.DARK_BROWN
        case "I":
            return BondColour.DARK_VIOLET
        case "B":
            return BondColour.BORON_PINK
        case "MG":
        case "BE":
        case "CA":
        case "SR":
        case "BA":
            return BondColour.DARK_GREEN
        case "FE":
            return BondColour.DARK_ORANGE
        case "LI":
        case "NA":
        case "K":
        case "RB":
        case "CS":
        case "FR":
            return BondColour.VIOLET
        default:
            return BondColour.GREY
    }
}

const darkTable: Record<number, RGB> = {
    [BondColour.CARBON]: [0.7, 0.7, 0.0],
    [BondColour.YELLOW]: [0.6, 0.98, 0.2],
    [BondColour.BLUE]: [0.25, 0.25, 1.0],
    [BondColour.RED]: [0.9, 0.0, 0.0],
    [BondColour.GREEN]: [0.1, 0.8, 0.1],
    [BondColour.GREY]: [0.6, 0.6, 0.6],
    [BondColour.HYDROGEN_GREY]: [0.75, 0.75, 0.75],
    [BondColour.DEUTERIUM_PINK]: [0.8, 0.6, 0.64],
    [BondColour.MAGENTA]: [0.99, 0.2, 0.99],
    [BondColour.ORANGE]: [0.89, 0.89, 0.1],
    [BondColour.CYAN]: [0.1, 0.89, 0.89],
    [BondColour.DARK_GREEN]: [0.05, 0.39, 0.05],
    [BondColour.DARK_ORANGE]: [0.7, 0.7, 0.05],
    [BondColour.DARK_BROWN]: [0.5, 0.5, 0.1],
    [BondColour.VIOLET]: [0.93, 0.51, 0.93],
    [BondColour.DARK_VIOLET]: [0.58, 0.0, 0.83],
    [BondColour.BORON_PINK]: [0.98, 0.72, 0.63],
}

const lightTable: Record<number, RGB> = {
    ...darkTable,
    [BondColour.CARBON]: [0.2, 0.2, 0.0],
    [BondColour.YELLOW]: [0.7, 0.7, 0.0],
    [BondColour.BLUE]: [0.1, 0.1, 0.6],
    [BondColour.RED]: [0.6, 0.1, 0.075],
    [BondColour.GREEN]: [0.05, 0.6, 0.05],
    [BondColour.GREY]: [0.5, 0.5, 0.5],
    [BondColour.HYDROGEN_GREY]: [0.6, 0.6, 0.6],
    [BondColour.MAGENTA]: [0.5, 0.1, 0.5],
    [BondColour.ORANGE]: [0.5, 0.5, 0.1],
    [BondColour.CYAN]: [0.1, 0.5, 0.5],
}

/** RGB to HSV, each 0 to 1, as Coot's colour_t::convert_to_hsv */
const toHsv = (rgb: RGB): RGB => {
    const [r, g, b] = rgb
    const max = Math.max(r, g, b)
    const min = Math.min(r, g, b)
    const s = max > 0 ? (max - min) / max : 0
    if (s === 0) return [0, 0, max]
    const range = max - min
    const rc = (max - r) / range
    const gc = (max - g) / range
    const bc = (max - b) / range
    let h = r === max ? bc - gc : g === max ? 2 + rc - bc : 4 + gc - rc
    h = h / 6 - Math.floor(h / 6)
    return [h, s, max]
}

/** HSV to RGB, as Coot's colour_t::convert_from_hsv */
const fromHsv = ([h, s, v]: RGB): RGB => {
    if (s === 0) return [v, v, v]
    const fi = Math.floor(h * 6)
    const f = h * 6 - fi
    const p = v * (1 - s)
    const q = v * (1 - s * f)
    const t = v * (1 - s * (1 - f))
    switch (fi) {
        case 0:
        case 6:
            return [v, t, p]
        case 1:
            return [q, v, p]
        case 2:
            return [p, v, t]
        case 3:
            return [p, q, v]
        case 4:
            return [t, p, v]
        default:
            return [v, p, q]
    }
}

/** The hue turned by `amount` of a turn, as Coot's colour_t::rotate (which wraps once) */
export const rotateHue = (rgb: RGB, amount: number): RGB => {
    const hsv = toHsv(rgb)
    hsv[0] += amount
    if (hsv[0] > 1) hsv[0] -= 1
    return fromHsv(hsv)
}

/** Coot's colour-map rotation of molecule `imol`, a fraction of a turn */
const moleculeRotation = (imol: number) => ((imol + 1) * 0.24) / 360

/** The colour of a colour index below 50 (an element's), as get_bond_colour_by_mol_no */
export const bondIndexColour = (index: number, imol: number, darkBackground: boolean): RGB => {
    let rgb: RGB = (darkBackground ? darkTable : lightTable)[index]
    if (!rgb) {
        rgb = darkBackground ? [0.8, 0.2, 0.2] : [0.5, 0.1, 0.1]
        rgb = rotateHue(rgb, (index * 26) / 360)
    }
    // "correct" for the +1 added in the calculation of the rotation size; 21 is the default colour-map rotation
    rgb = rotateHue(rgb, 1 - 21 / 360)
    if (index === BondColour.CARBON) rgb = rotateHue(rgb, moleculeRotation(imol))
    return rgb
}

/** The colour of a polymer carbon of chain `chainIndex` (the order of the first model's chains with residues) */
export const chainCarbonColour = (chainIndex: number, imol: number, darkBackground: boolean): RGB => {
    const base: RGB = [0.43, 0.33, 0.2]
    let rgb: RGB = darkBackground ? [base[0] + 0.2, base[1] + 0.2, base[2] + 0.2] : [base[0] * 0.92, base[1] * 0.92, base[2] * 0.92]
    let ra = ((chainIndex + 1.2 * imol) * 79) / 360 + moleculeRotation(imol)
    while (ra > 1) ra -= 1
    if (ra > 0) rgb = rotateHue(rgb, ra)
    return rgb
}

export type BondAtomColourInput = {
    element: string
    /** Its residue type has no dictionary */
    noDictionary: boolean
    /** Index of its chain, as chainCarbonColour */
    chainIndex: number
}

/**
 * Coot's colour of an atom that no colour rule colours, for its ball or its half of a bond.
 *
 * Coot bonds a residue with no dictionary by distance and colours those bonds by atom type, so its carbons have
 * Coot's carbon colour rather than their chain's, and its balls are magenta (and fat). The bonds between residues
 * (peptide, phosphodiester, glycosidic) keep the chain's carbon colour even then; that half of such a bond is
 * the one case this does not give.
 */
export const cootAtomColour = (atom: BondAtomColourInput, imol: number, darkBackground: boolean, part: "ball" | "bond"): RGB => {
    if (atom.noDictionary && part === "ball") return bondIndexColour(BondColour.MAGENTA, imol, darkBackground)
    const index = elementColourIndex(atom.element)
    if (index === BondColour.CARBON && !atom.noDictionary) return chainCarbonColour(atom.chainIndex, imol, darkBackground)
    return bondIndexColour(index, imol, darkBackground)
}

/** An atom as the colour rules' matcher reads it, from the topology */
const atomRecords = (topology: BondsTopology): moorhen.AtomInfo[] =>
    Array.from({ length: topology.atomCount }, (_, i) => ({
        x: topology.atomPositions[3 * i],
        y: topology.atomPositions[3 * i + 1],
        z: topology.atomPositions[3 * i + 2],
        charge: 0,
        element: topology.element[i],
        tempFactor: 0,
        serial: i,
        occupancy: 1,
        name: topology.atomName[i],
        has_altloc: topology.altLoc[i] !== "",
        alt_loc: topology.altLoc[i],
        mol_name: String(topology.model[i]),
        chain_id: topology.chain[i],
        res_no: `${topology.resNo[i]}${topology.insCode[i]}`,
        res_name: topology.resName[i],
    }))

/** An atom as named in both gemmi's records and the topology's */
const atomKey = (atom: moorhen.AtomInfo) =>
    `${atom.mol_name}/${atom.chain_id}/${String(atom.res_no).trim()}/${atom.name.trim()}/${atom.has_altloc ? (atom.alt_loc ?? "").trim() : ""}`

/**
 * Each atom's colours for its bonds and its ball (RGBA, 4 an atom), as Coot colours bonds under Moorhen's colour
 * rules (set_bond_colours): the last rule that selects an atom colours it, but only its carbons unless
 * `applyColourToNonCarbonAtoms`; atoms no rule colours take Coot's colours (cootAtomColour). The balls of
 * residues with no dictionary are magenta whatever the rules, as Coot draws them.
 */
export const bondsAtomColours = async (
    topology: BondsTopology,
    rules: readonly AtomColourRule[],
    applyColourToNonCarbonAtoms: boolean,
    imol: number,
    darkBackground: boolean,
    resolveCid: (cid: string) => Promise<readonly moorhen.AtomInfo[]>
): Promise<{ bond: Float32Array; ball: Float32Array }> => {
    const { colours: ruleColours, rule } = await matchAtomsByRules(atomRecords(topology), rules, resolveCid, atomKey)
    const chains = chainIndices(topology)
    const bond = new Float32Array(4 * topology.atomCount)
    const ball = new Float32Array(4 * topology.atomCount)
    const magenta = bondIndexColour(BondColour.MAGENTA, imol, darkBackground)
    for (let i = 0; i < topology.atomCount; i++) {
        const noDictionary = (topology.atomFlags[i] & ATOM_NO_DICTIONARY) !== 0
        const ruled = rule[i] >= 0 && (applyColourToNonCarbonAtoms || elementColourIndex(topology.element[i]) === BondColour.CARBON)
        if (ruled) {
            bond.set(ruleColours.subarray(4 * i, 4 * i + 4), 4 * i)
        } else {
            bond.set(cootAtomColour({ element: topology.element[i], noDictionary, chainIndex: chains[i] }, imol, darkBackground, "bond"), 4 * i)
            bond[4 * i + 3] = 1
        }
        if (noDictionary) {
            ball.set(magenta, 4 * i)
            ball[4 * i + 3] = 1
        } else {
            ball.set(bond.subarray(4 * i, 4 * i + 4), 4 * i)
        }
    }
    return { bond, ball }
}
