/**
 * What a ribbon draws of a secondary structure record (secondaryStructure.ts): helix, strand or coil per
 * residue. The record says everything it can; a ribbon has three looks, and should not change look for a
 * residue or two.
 *
 * - Alpha helices are helix; 3-10 and pi helices too, unless the policy says only alpha helices are. Then they are
 *   coil, and the record is to be made with alpha helices over pi helices (ribbonSecondaryStructureOptions): a pi
 *   bulge inside an alpha helix is then alpha helix, as in the 1983 DSSP, and does not cut the helix in two.
 * - Strands (E) are strand. A lone bridge (B: one pair of residues bonded as in a sheet, with no pair beside it
 *   to make a ladder) is coil, unless asked for as a strand.
 * - Polyproline II is coil, unless asked for as a helix ribbon.
 * - Turns, bends and loops are coil.
 * - A helix or strand shorter than the policy's shortest is coil. Lengths are counted after the above, so an
 *   alpha helix running into a 3-10 helix is one helix.
 */
import { backboneResidueKey } from "./backbone";
import {
    SS_310_HELIX,
    SS_ALPHA_HELIX,
    SS_BRIDGE,
    SS_PI_HELIX,
    SS_PPII_HELIX,
    SS_STRAND,
    SecondaryStructure,
    SecondaryStructureOptions,
} from "./secondaryStructure";

/** MMDB's secondary structure codes, which the ribbons read (ribbonBuilder.ts: "codes"). */
export const RIBBON_SSE_COIL = 0;
export const RIBBON_SSE_STRAND = 1;
export const RIBBON_SSE_HELIX = 6;

export type RibbonSecondaryStructurePolicy = {
    /** Draw 3-10 and pi helices as helix. */
    helix310AndPiAsHelix: boolean;
    /** Draw polyproline II as a helix ribbon. */
    polyprolineAsHelix: boolean;
    /** Draw a lone bridge as a strand (of one residue, if shortestStrand allows). */
    loneBridgeAsStrand: boolean;
    /** Helices and strands with fewer residues than this are coil. */
    shortestHelix: number;
    shortestStrand: number;
};

export const defaultRibbonSecondaryStructurePolicy: RibbonSecondaryStructurePolicy = {
    helix310AndPiAsHelix: true,
    polyprolineAsHelix: false,
    loneBridgeAsStrand: false,
    shortestHelix: 3,
    shortestStrand: 2,
};

/** Names a policy, for caching what was made with it. */
export const ribbonPolicyKey = (p: RibbonSecondaryStructurePolicy): string =>
    `${p.helix310AndPiAsHelix ? "G" : "g"}${p.polyprolineAsHelix ? "P" : "p"}${p.loneBridgeAsStrand ? "B" : "b"}${p.shortestHelix}.${p.shortestStrand}`;

/**
 * How the record is to be made for a policy (secondaryStructureFromAtoms' options). All of it is the policy's own
 * reduction of one record, except: with only alpha helices drawn, alpha takes a residue before pi does.
 */
export const ribbonSecondaryStructureOptions = (policy: RibbonSecondaryStructurePolicy): SecondaryStructureOptions => ({
    piOverAlpha: policy.helix310AndPiAsHelix,
});

/** Per residue of the record's backbone: RIBBON_SSE_HELIX, RIBBON_SSE_STRAND or RIBBON_SSE_COIL. */
export const ribbonSecondaryStructureClasses = (
    ss: SecondaryStructure,
    policy: RibbonSecondaryStructurePolicy = defaultRibbonSecondaryStructurePolicy
): Uint8Array => {
    const count = ss.codes.length;
    const classes = new Uint8Array(count);
    for (let i = 0; i < count; i++) {
        const code = ss.codes[i];
        if (code === SS_ALPHA_HELIX) classes[i] = RIBBON_SSE_HELIX;
        else if ((code === SS_310_HELIX || code === SS_PI_HELIX) && policy.helix310AndPiAsHelix) classes[i] = RIBBON_SSE_HELIX;
        else if (code === SS_PPII_HELIX && policy.polyprolineAsHelix) classes[i] = RIBBON_SSE_HELIX;
        else if (code === SS_STRAND || (code === SS_BRIDGE && policy.loneBridgeAsStrand)) classes[i] = RIBBON_SSE_STRAND;
    }
    // Too short: coil. A run ends at a chain break.
    const linked = ss.backbone.linked;
    for (let i = 0; i < count;) {
        let j = i;
        while (j + 1 < count && linked[j] && classes[j + 1] === classes[i]) j++;
        const shortest =
            classes[i] === RIBBON_SSE_HELIX ? policy.shortestHelix : classes[i] === RIBBON_SSE_STRAND ? policy.shortestStrand : 0;
        if (j - i + 1 < shortest) classes.fill(RIBBON_SSE_COIL, i, j + 1);
        i = j + 1;
    }
    return classes;
};

/** The same by the key the ribbons know a residue by (ribbonBuilder.ts residueKey): what a "codes" source holds. */
export const ribbonSecondaryStructureCodes = (
    ss: SecondaryStructure,
    policy: RibbonSecondaryStructurePolicy = defaultRibbonSecondaryStructurePolicy
): Map<string, number> => {
    const classes = ribbonSecondaryStructureClasses(ss, policy);
    const codes = new Map<string, number>();
    ss.backbone.residues.forEach((r, i) => codes.set(backboneResidueKey(r), classes[i]));
    return codes;
};
