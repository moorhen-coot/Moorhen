import { moorhen } from "@/types/moorhen";
import { ColourRule, ColourRuleType } from "../MoorhenColourRule";
import type { MoorhenMolecule } from "../MoorhenMolecule";
import { SecondaryStructureColours, secondaryStructureColoursFrom } from "../secondaryStructure/secondaryStructureColours";
import { getMultiColourRuleArgs } from "../utils";
import { NUCLEOTIDE_NAMES } from "../residueKinds";
import { MoleculeRepresentation, RepresentationStyles, gaussianSurfSettings, m2tParameters, residueEnvironmentOptions } from "./MoorhenMoleculeRepresentation";
import type { wormOptions } from "./wormRadii";
import { clampFade } from "../../WebGLgComponents/objectFade";

/** The atom properties a selection can be filtered on (see buildPropertyRangeCid). */
export type AtomProperty = "tempFactor" | "occupancy";

/** Decimal places the property filter's range is shown and set to, per property. */
export const ATOM_PROPERTY_DECIMAL_PLACES: Record<AtomProperty, number> = { tempFactor: 1, occupancy: 2 };

/** The supported ways a representation selection can be built. */
export type RepresentationRuleType = "ligands" | "cid" | "molecule" | "chain" | "residue-range" | "neighbourhood";

export interface BuildCidSelectionParams {
    ruleType: RepresentationRuleType;
    representationStyle: RepresentationStyles;
    molecule: MoorhenMolecule;
    chainName: string | null;
    notHOH: boolean;
    notH: boolean;
    sideChainOnly: boolean;
    restrictToNeighbours: boolean;
    excludeNeighbours: boolean;
    neighboursCid: string;
    neighboursDistance: number;
    sequenceResidueRange: [number, number] | null;
    cid: string;
    /** The molecule the neighbours (neighboursCid) are in, by uniqueId; this molecule if empty */
    neighboursMoleculeUid?: string;
}

/**
 * The residues of `selection` in the molecule with an atom within `distance` of the atoms of
 * `neighboursCid` (or, with `exclude`, those without), as "A/12||A/45".
 *
 * The neighbours are in `neighboursMoleculeUid`'s structure when it is given, else in the molecule's own:
 * a pocket on a protein around a ligand that is a molecule of its own (a docked pose). When it is given,
 * the neighbours' own residues are left out even if they are in the same molecule: a pocket around a
 * ligand of the model is the residues around it, not the ligand itself.
 */
export const neighbourResidues = (
    molecule: MoorhenMolecule,
    selection: string,
    neighboursCid: string,
    distance: number,
    exclude: boolean,
    neighboursMoleculeUid?: string
): string => {
    if (!neighboursMoleculeUid) {
        return window.gemmiModule.cidToNeighboursCid(molecule.gemmiStructure, selection, neighboursCid, distance, exclude);
    }
    const other = molecule.store.getState().molecules.moleculeList.find(item => item.uniqueId === neighboursMoleculeUid);
    if (!other?.gemmiStructure || other.gemmiStructure.isDeleted()) return "";
    const residues = window.gemmiModule
        .cidToNeighboursCidAcross(molecule.gemmiStructure, selection, other.gemmiStructure, neighboursCid, distance, exclude)
        .split("||")
        .filter(Boolean);
    if (other !== molecule) return residues.join("||");
    // The neighbours' own residues ("/1/A/301(ATP)" -> "A/301"), as cidToNeighboursCid writes residues
    const own = new Set(
        neighboursCid
            .split("||")
            .map(part => /^\/[^/]*\/([^/]+)\/(-?\d+)/.exec(part.trim()))
            .filter(Boolean)
            .map(match => `${match[1]}/${match[2]}`)
    );
    return residues.filter(residue => !own.has(residue)).join("||");
};


// The atoms "side chains only" leaves out of a residue: the main chain (O, C, N, H - CA stays, to hold the side
// chain). A saved representation is known to be side chains only by "!O,C,N" in its selection (cidBuildParams).
export const SIDE_CHAIN_EXCLUDED_ATOMS = "!O,C,N,H";

// ... and of a nucleotide (NUCLEOTIDE_NAMES, by name: ATP, NAD or a phosphoserine keep their sugars and phosphates):
// the phosphate and the sugar but for C1' (which holds the base), with the sugar's hydrogens, so that a nucleotide's
// side chain is its base. It starts with the protein's list, for cidBuildParams.
// Line comments, not a block comment: the names have primes, and the selections built with this contain "*" and "/".
export const NUCLEOTIDE_SIDE_CHAIN_EXCLUDED_ATOMS =
    "!O,C,N,H,P,OP1,OP2,OP3,O5',C5',C4',O4',C3',O3',C2',O2',H1',H2',H2'',H3',H4',H5',H5'',HO2',HO3',HO5'";

/** A residue as a CID's residue part: "129A" -> "129.A". */
const residueNumberCid = (resNo: string): string => {
    const match = /^(-?\d+)([A-Za-z])$/.exec(resNo.trim());
    return match ? `${match[1]}.${match[2]}` : resNo.trim();
};

/** A residue's key, "chain/number" with any insertion code straight after the number ("A/129A"). */
const residueKey = (chain: string, resNo: string): string => `${chain}/${resNo.trim().replace(".", "")}`;

/**
 * The residues of `cid` in the molecule, by key (residueKey), each with whether it is a nucleotide (by name,
 * NUCLEOTIDE_NAMES), in order. Null if gemmi cannot say (no structure, or a CID it cannot read).
 */
const residuesWithKind = (molecule: MoorhenMolecule, cid: string): Map<string, { resNo: string; chain: string; nucleotide: boolean }> | null => {
    const structure = molecule?.gemmiStructure;
    if (!structure || structure.isDeleted?.() || !window.gemmiModule) return null;
    let atoms: { size(): number; get(i: number): moorhen.AtomInfo; delete(): void };
    try {
        atoms = window.gemmiModule.get_atom_info_for_selection(structure, cid, "");
    } catch {
        return null;
    }
    const nucleotideNames = new Set(NUCLEOTIDE_NAMES);
    const residues = new Map<string, { resNo: string; chain: string; nucleotide: boolean }>();
    try {
        for (let i = 0; i < atoms.size(); i++) {
            const atom = atoms.get(i);
            const key = residueKey(atom.chain_id, atom.res_no);
            if (!residues.has(key)) residues.set(key, { resNo: atom.res_no, chain: atom.chain_id, nucleotide: nucleotideNames.has(atom.res_name.trim()) });
        }
    } finally {
        atoms.delete();
    }
    return residues;
};

/**
 * "Side chains only" for a molecule that has nucleotides: their own list (NUCLEOTIDE_SIDE_CHAIN_EXCLUDED_ATOMS) for
 * the nucleotides, the main chain's for everything else. Null if the molecule has no nucleotides in the selection,
 * for the plain selection as it always was.
 *
 * `residues`: the whole molecule, a chain, a residue range, or a list of residues
 * ("A/12", as neighbourResidues gives them). gemmi will not read a residue range with a list of residue names, so a
 * range or list holding both kinds is written residue by residue. `atomSuffix`: "[!H]" or "", then ":*".
 */
export const nucleotideAwareSideChains = (
    molecule: MoorhenMolecule,
    residues: { all: true } | { chain: string } | { range: string } | { list: string[] },
    atomSuffix: string
): string | null => {
    const names = NUCLEOTIDE_NAMES.join(",");
    const protein = (part: string) => `${part}/${SIDE_CHAIN_EXCLUDED_ATOMS}${atomSuffix}:*`;
    const nucleotide = (part: string) => `${part}/${NUCLEOTIDE_SIDE_CHAIN_EXCLUDED_ATOMS}${atomSuffix}:*`;
    if ("all" in residues || "chain" in residues) {
        const prefix = "all" in residues ? "/*/*" : `//${residues.chain}`;
        const found = residuesWithKind(molecule, `${prefix}/(${names})`);
        if (!found || found.size === 0) return null;
        return `${protein(`${prefix}/(!${names})`)}||${nucleotide(`${prefix}/(${names})`)}`;
    }
    if ("range" in residues) {
        const found = residuesWithKind(molecule, residues.range);
        if (!found) return null;
        const kinds = [...found.values()];
        if (!kinds.some(r => r.nucleotide)) return null;
        if (kinds.every(r => r.nucleotide)) return nucleotide(residues.range);
        return kinds.map(r => (r.nucleotide ? nucleotide : protein)(`//${r.chain}/${residueNumberCid(r.resNo)}`)).join("||");
    }
    const found = residuesWithKind(molecule, `/*/*/(${names})`);
    if (!found || found.size === 0) return null;
    return residues.list.map(r => (found.has(r.replace(/^\/+/, "").replace(".", "")) ? nucleotide : protein)(r)).join("||");
};

/**
 * The model a CID selects, from its first component ("/2/A/..." -> 2), or null for all models (a
 * first component that is a star, empty or 0). This is where a representation keeps the model
 * shown for a multi-model molecule (see MoleculeRepresentation.setShownMultimodel).
 */
export function cidModel(cid: string | null | undefined): number | null {
    const model = cid?.startsWith("/") ? cid.split("/")[1] : "";
    return /^\d+$/.test(model) && model !== "0" ? parseInt(model) : null;
}

/** A CID with its model replaced (null or 0: all models), as the multi-model selector does it */
export function withCidModel(cid: string, model: number | null): string {
    const parts = cid.split("/");
    if (!cid.startsWith("/") || parts.length < 3) return cid;
    parts[1] = model ? String(model) : "*";
    return parts.join("/");
}

/**
 * Build a CID selection string based on the rule type and other parameters.
 * Returns null if the selection is invalid.
 */
export function buildCidSelection(params: BuildCidSelectionParams): string | null {
    const {
        ruleType,
        representationStyle,
        molecule: theMolecule,
        chainName,
        notH,
        sideChainOnly,
        restrictToNeighbours,
        excludeNeighbours,
        neighboursCid,
        neighboursDistance,
        sequenceResidueRange,
        cid,
        neighboursMoleculeUid,
    } = params;

    let cidSelection: string;
    let unRestrictedCidSelection: string;
    // A residue range cannot have its waters left out by name: gemmi will not read a range with a list of residue
    // names ("//A/10-20(!HOH)" throws), so "Hide Waters" is not offered for one (FilterToggles), and a value left over
    // from another selection type is not used. Its waters (if it reaches them - they are usually numbered after the
    // chain) are drawn as its residues, and, having no side chain, not for "side chains only".
    const notHOH = params.notHOH && ruleType !== "residue-range";

    switch (ruleType) {
        case "molecule":
        case "neighbourhood":
        case "chain":
        case "residue-range": {
            if (ruleType === "chain") {
                cidSelection = `//${chainName}/`;
            } else if (ruleType === "residue-range") {
                cidSelection =
                    sequenceResidueRange && sequenceResidueRange.length === 2
                        ? `//${chainName}/${sequenceResidueRange[0]}-${sequenceResidueRange[1]}`
                        : null;
            } else {
                cidSelection = "/*/*/";
            }

            if (
                (representationStyle === "MetaBalls" ||
                    representationStyle === "VdwSpheres" ||
                    representationStyle === "CBs") &&
                notHOH
            ) {
                cidSelection += "(!HOH)";
            } else {
                cidSelection += "*";
            }

            cidSelection += "/";
            unRestrictedCidSelection = cidSelection;

            if (
                (representationStyle === "MetaBalls" ||
                    representationStyle === "VdwSpheres" ||
                    representationStyle === "CBs") &&
                sideChainOnly
            ) {
                cidSelection += SIDE_CHAIN_EXCLUDED_ATOMS;
            }
            // Nucleotides have side chains of their own (their bases): for a molecule that has them, written apart.
            const nucleotideSideChains =
                (representationStyle === "MetaBalls" || representationStyle === "VdwSpheres" || representationStyle === "CBs") &&
                sideChainOnly &&
                !restrictToNeighbours
                    ? nucleotideAwareSideChains(
                          theMolecule,
                          ruleType === "chain"
                              ? { chain: chainName }
                              : ruleType === "residue-range" && sequenceResidueRange?.length === 2
                                ? { range: `//${chainName}/${sequenceResidueRange[0]}-${sequenceResidueRange[1]}` }
                                : { all: true },
                          notH ? "[!H]" : ""
                      )
                    : null;

            if (
                (representationStyle === "MetaBalls" ||
                    representationStyle === "VdwSpheres" ||
                    representationStyle === "CBs") &&
                notH
            ) {
                cidSelection += "[!H]";
            }

            if (
                (representationStyle === "MetaBalls" ||
                    representationStyle === "VdwSpheres" ||
                    representationStyle === "CBs") &&
                restrictToNeighbours
            ) {
                const restrictedCid = neighbourResidues(
                    theMolecule,
                    unRestrictedCidSelection,
                    neighboursCid,
                    neighboursDistance,
                    excludeNeighbours,
                    neighboursMoleculeUid
                );

                let extraRestrict = "";
                if (sideChainOnly) extraRestrict += "/" + SIDE_CHAIN_EXCLUDED_ATOMS;
                if (notH && !sideChainOnly) extraRestrict += "/*[!H]";
                if (notH && sideChainOnly) extraRestrict += "[!H]";
                if (!notH && !sideChainOnly) extraRestrict += "/";
                extraRestrict += ":*";

                const residues = restrictedCid.split("||").filter(Boolean);
                cidSelection =
                    (sideChainOnly && nucleotideAwareSideChains(theMolecule, { list: residues }, notH ? "[!H]" : "")) ||
                    residues.map(r => r + extraRestrict).join("||");
            } else if (representationStyle === "CAs" && restrictToNeighbours) {
                cidSelection = neighbourResidues(
                    theMolecule,
                    unRestrictedCidSelection,
                    neighboursCid,
                    neighboursDistance,
                    excludeNeighbours,
                    neighboursMoleculeUid
                );
            } else if (nucleotideSideChains) {
                cidSelection = nucleotideSideChains;
            } else {
                cidSelection += ":*";
            }

            if (
                (representationStyle === "MetaBalls" ||
                    representationStyle === "VdwSpheres" ||
                    representationStyle === "CBs") &&
                !notHOH &&
                sideChainOnly &&
                ruleType !== "residue-range"
            ) {
                if (
                    (representationStyle === "MetaBalls" ||
                        representationStyle === "VdwSpheres" ||
                        representationStyle === "CBs") &&
                    restrictToNeighbours
                ) {
                    const waterSelection = "/*/*/(HOH)";
                    const restrictedWaterCid = neighbourResidues(
                        theMolecule,
                        waterSelection,
                        neighboursCid,
                        neighboursDistance,
                        excludeNeighbours,
                        neighboursMoleculeUid
                    );
                    if (restrictedWaterCid.length > 2) cidSelection += "||" + restrictedWaterCid;
                } else {
                    cidSelection += "||(HOH)";
                }
            }
            break;
        }

        case "cid":
        case "ligands":
            cidSelection = cid;
            break;

        default:
            console.warn("Unrecognised residue selection for the custom representation");
            return null;
    }

    return cidSelection;
}

/**
 * Narrow a selection to the atoms whose atomInfo property is within (or outside) a range,
 * as an atom-level CID selection. Both endpoints are inclusive.
 */
async function buildPropertyRangeCid(
    molecule: MoorhenMolecule,
    selectionCid: string,
    propertyName: AtomProperty,
    propertyRange: [number, number],
    propertyRangeMode: "within" | "outside"
): Promise<string> {
    const [min, max] = propertyRange;

    if (!Number.isFinite(min) || !Number.isFinite(max) || min > max) {
        console.warn("Invalid property range");
        return "/*/*/-999999999";
    }

    // Excluded selections left out, as for the range limits the card shows
    const atoms = await molecule.gemmiAtomsForCid(selectionCid, true);

    const matchingAtoms = atoms.filter(atom => {
        const value = atom[propertyName];

        if (typeof value !== "number" || !Number.isFinite(value)) {
            return false;
        }

        return propertyRangeMode === "within"
            ? value >= min && value <= max
            : value < min || value > max;
    });

    return matchingAtoms.map(atom => {
        const altLoc = atom.alt_loc ? `:${atom.alt_loc}` : "";
        const residueName = atom.res_name ? `(${atom.res_name})` : "";

        return `/${atom.mol_name}/${atom.chain_id}/${atom.res_no}${residueName}/${atom.name.trim()}${altLoc}`;
    }).join("||") || "/*/*/-999999999";
}
export interface BuildColourRuleParams {
    useDefaultColours: boolean;
    colourMode: string;
    ruleType: string;
    cidSelection: string;
    colour: string;
    molecule: MoorhenMolecule;
    applyColourToNonCarbonAtoms: boolean;
    ncsColourRule: ColourRule | null;
    styleSelectValue: string;
    /** For colourMode "secondary-structure": the colour of each class of residue; null or absent for the default colours */
    secondaryStructureColours?: SecondaryStructureColours | null;
}

/** The colours of the "secondary-structure" rule among these (as saved: ColourRule.objectify), null if none has its own. */
export const secondaryStructureColoursOfRules = (rules: moorhen.ColourRuleObject[] | null | undefined): SecondaryStructureColours | null => {
    const colours = rules?.find(rule => rule.ruleType === "secondary-structure")?.secondaryStructureColours;
    return colours ? secondaryStructureColoursFrom(colours) : null;
};

/**
 * Build a ColourRule based on the colour mode and other parameters.
 * Returns undefined if default colours should be used.
 */
export async function buildColourRule(params: BuildColourRuleParams): Promise<ColourRule | undefined> {
    const {
        useDefaultColours,
        colourMode,
        ruleType,
        cidSelection,
        colour,
        molecule,
        applyColourToNonCarbonAtoms,
        ncsColourRule,
        styleSelectValue,
        secondaryStructureColours = null,
    } = params;

    if (useDefaultColours) {
        return undefined;
    }

    let colourRule: ColourRule;
    const colourRuleCid = styleSelectValue === "residue_environment" ? "//*" : cidSelection;

    switch (colourMode) {
        case "custom":
            colourRule = new ColourRule(
                (ruleType !== "neighbourhood" ? ruleType : "molecule") as ColourRuleType,
                colourRuleCid,
                colour,
                molecule.commandCentre,
                false,
                applyColourToNonCarbonAtoms
            );
            colourRule.setParentMolecule(molecule);
            break;
        case "mol-symm":
            if (ncsColourRule) {
                colourRule = ncsColourRule;
                colourRule.setApplyColourToNonCarbonAtoms(applyColourToNonCarbonAtoms);
                break;
            }
        // falls through to the multi-colour rules if no NCS rule cached
        case "secondary-structure":
        case "jones-rainbow":
        case "b-factor":
        case "b-factor-norm":
        case "electrostatics":
        case "RMSF":
        case "af2-plddt": {
            colourRule = new ColourRule(colourMode, "/*/*/*/*:*", "#ffffff", molecule.commandCentre, true, applyColourToNonCarbonAtoms);
            colourRule.setLabel(getColourModeLabel(colourMode));
            colourRule.setParentMolecule(molecule);
            if (colourRule.isSecondaryStructureRule) {
                // Worked out by the rule itself, now and again whenever the molecule has changed (ColourRule.update)
                colourRule.setSecondaryStructureColours(secondaryStructureColours);
                await colourRule.update();
            } else {
                colourRule.multiColourData = await getMultiColourRuleArgs(molecule, colourMode);
            }
            break;
        }
        default:
            console.log("Unrecognised colour mode");
            return undefined;
    }

    return colourRule;
}

function getColourModeLabel(colourMode: string): string {
    switch (colourMode) {
        case "secondary-structure":
            return "Secondary struct.";
        case "jones-rainbow":
            return "Jones-Rainbow";
        case "mol-symm":
            return "Mol. Symm.";
        case "b-factor":
            return "B-factor";
        case "b-factor-norm":
            return "B-factor norm.";
        case "af2-plddt":
            return "PLDDT";
        case "electrostatics":
            return "Electrostatics";
        case "RMSF":
            return "RMSF";
        default:
            return "";
    }
}

export interface CreateRepresentationParams {
    representationStyle: RepresentationStyles;
    ruleType?: RepresentationRuleType;
    molecule: MoorhenMolecule;
    /**
     * When provided, the existing representation is updated in place (edit mode)
     * instead of creating a brand-new one and committing it to the molecule.
     */
    existingRepresentation?: MoleculeRepresentation;
    /** CID-selection options (all optional, with sensible defaults) */
    chainName?: string | null;
    notHOH?: boolean;
    notH?: boolean;
    sideChainOnly?: boolean;
    restrictToNeighbours?: boolean;
    excludeNeighbours?: boolean;
    neighboursCid?: string;
    neighboursDistance?: number;
    /** The molecule neighboursCid is in (uniqueId), if not this one: a pocket around a docked ligand */
    neighboursMoleculeUid?: string;
    sequenceResidueRange?: [number, number] | null ;
    cid?: string;
    /** Colour-related options (default to default colours) */
    useDefaultColours?: boolean;
    colourMode?: string;
    colour?: string;
    applyColourToNonCarbonAtoms?: boolean;
    /** A ColourRule, or its serialised form (ColourRule.objectify()) */
    ncsColourRule?: ColourRule | moorhen.ColourRuleObject | null;
    /**
     * For colourMode "secondary-structure": the colour of each class of residue (see SecondaryStructureColours and
     * SECONDARY_STRUCTURE_COLOUR_PRESETS). Absent: the colours the representation has if it is being edited, the
     * default ones otherwise. null: the default ones.
     */
    secondaryStructureColours?: SecondaryStructureColours | null;
    /**
     * Exact colour rules to apply, in serialised form (e.g. from MoleculeRepresentation.backup()). When
     * provided, these are used instead of building a rule from colourMode/colour; null means default colours.
     */
    colourRules?: moorhen.ColourRuleObject[] | null;
    /** Representation-related options */
    isCustom?: boolean;
    bondOptions?: moorhen.cootBondOptions | null;
    m2tParams?: m2tParameters | null;
    residueEnvironmentOptions?: residueEnvironmentOptions | null;
    gaussianSurfaceSettings?: gaussianSurfSettings | null;
    /**
     * A "Worm"'s own options (any not given keep their defaults; null: the general ones). Where its
     * radii come from: each residue's B-factor (the default), one radius, or a radius per residue in
     * angstroms, e.g.
     * `{ radiusSource: "custom", residueRadii: [{ chainId: "A", resNo: 34, radius: 2.5 }] }`
     * (`radiusAniso: [x, y, z]` in place of `radius` for different radii along x, y and z).
     */
    wormOptions?: Partial<wormOptions> | null;
    /**
     * Opacity of the whole representation, 0 to 1, whatever its colours are (the name is from when
     * it applied to the multi-colour modes only). null or left out: unchanged on an edit, solid on
     * a new one.
     */
    nonCustomOpacity?: number | null;
    /**
     * Whether the surface thickens where it is seen edge-on. The companion to nonCustomOpacity
     * and carried beside it for the same reason: a scene rebuilds its representations from
     * these params, so anything missing here is dropped when a scene is shown.
     */
    viewDependentTransparency?: boolean;
    hbondedTo?: boolean;
    /** Surfaces: build each chain's smooth surface from its own atoms (MoleculeRepresentation.surfaceChainsSeparate). */
    surfaceChainsSeparate?: boolean;
    /** Surfaces: leave out the ligands covalently bound to the polymer (MoleculeRepresentation.surfaceExcludeBondedLigands). */
    surfaceExcludeBondedLigands?: boolean;
    /** Surfaces: leave out the other ligands (MoleculeRepresentation.surfaceExcludeFreeLigands). Default true. */
    surfaceExcludeFreeLigands?: boolean;
    /**
     * Unique ID for the new representation (e.g. to restore one from MoleculeRepresentation.backup()).
     * Ignored in edit mode; a new ID is generated if omitted or already used on the molecule.
     */
    uniqueId?: string;
    /** What made it (MoleculeRepresentation.tag): null or absent for none. Edit mode keeps the current one when absent. */
    tag?: string | null;
    /** Whether the representation is drawn on screen (default true). Hidden reps are still drawn, then hidden. */
    visible?: boolean;
    /** The visibility toggle shown in the UI, which can differ from `visible` when the whole molecule is hidden (default true). */
    interfaceVisible?: boolean;
    /**
     * How solid the whole representation is drawn, 0 to 1, on top of its own opacity (default 1;
     * in edit mode, unchanged when omitted). A movie's fade: see MoleculeRepresentation.setFade.
     */
    fade?: number;

    /**
     * Narrow the selection to the atoms whose `propertyName` (from atomInfo) is within, or
     * outside (`propertyRangeMode`), `propertyRange`. Off by default.
     */
    propertyFilter?: boolean;
    propertyRange?: [number, number];
    propertyName?: AtomProperty;
    propertyRangeMode?: "within" | "outside";    
}

/**
 * A plain-data (JSON-serialisable) snapshot of everything needed to rebuild a representation
 * (see extractRepresentationParams / MoleculeRepresentation.backup()). Holds no object references:
 * pass it with a molecule (or a molecule uid via the instance API) to create(), or use it to
 * pre-populate the edit dialog.
 */
export interface RepresentationBackup {
    representationStyle: RepresentationStyles;
    ruleType: RepresentationRuleType;
    cid: string;
    chainName: string | null;
    sequenceResidueRange: [number, number] | null;
    notHOH: boolean;
    notH: boolean;
    sideChainOnly: boolean;
    restrictToNeighbours: boolean;
    excludeNeighbours: boolean;
    neighboursCid: string;
    neighboursDistance: number;
    /** Absent in backups written before it existed */
    neighboursMoleculeUid?: string;
    hbondedTo: boolean;
    useDefaultColours: boolean;
    colourMode: string;
    colour: string;
    applyColourToNonCarbonAtoms: boolean;
    ncsColourRule: moorhen.ColourRuleObject | null;
    colourRules: moorhen.ColourRuleObject[] | null;
    bondOptions: moorhen.cootBondOptions | null;
    m2tParams: m2tParameters | null;
    residueEnvironmentOptions: residueEnvironmentOptions | null;
    gaussianSurfaceSettings: gaussianSurfSettings | null;
    /** A "Worm"'s own; null for a worm with the general ones, and for other styles */
    wormOptions: wormOptions | null;
    nonCustomOpacity: number | null;
    surfaceChainsSeparate: boolean;
    surfaceExcludeBondedLigands: boolean;
    surfaceExcludeFreeLigands: boolean;
    /** Whether the surface thickens where it is seen edge-on. */
    viewDependentTransparency: boolean;
    uniqueId: string;
    /** What made it (MoleculeRepresentation.tag). Absent in backups written before it existed. */
    tag?: string | null;
    isCustom: boolean;
    visible: boolean;
    interfaceVisible: boolean;
    /** Only when the representation is faded (not 1): absent means solid, as in every backup written before it existed */
    fade?: number;
    propertyFilter: boolean;
    propertyRange: [number, number];
    propertyName: AtomProperty;
    propertyRangeMode: "within" | "outside";
}

/**
 * The subset of creation parameters that cannot be reconstructed exactly from a
 * representation's live state (they are encoded lossily in the built CID string
 * and colour rules). Snapshot onto the representation at build time so that
 * edit mode reuses the exact original values instead of re-deriving them.
 */
export interface BuildRepresentationParams {
    ruleType: RepresentationRuleType;
    colourMode: string;
    ncsColourRule: ColourRule | null;
    notHOH: boolean;
    notH: boolean;
    sideChainOnly: boolean;
    chainName: string | null;
    sequenceResidueRange: [number, number] | null;
    propertyFilter: boolean;
    /** The selection before the property filter narrowed it to a list of atoms; null when not filtered. */
    unfilteredCid: string | null;
    propertyRange: [number, number];
    propertyName: AtomProperty;
    propertyRangeMode: "within" | "outside";
}

/**
 * Build-time snapshot for a representation created directly from a CID selection
 * (e.g. MoorhenMolecule.addRepresentation), derived from its current state.
 */
export function cidBuildParams(representation: MoleculeRepresentation): BuildRepresentationParams {
    const colourRule = representation.useDefaultColourRules ? null : (representation.colourRules?.[0] ?? null);
    const colourMode = colourRule?.isMultiColourRule ? colourRule.ruleType : "custom";
    return {
        // A whole-molecule CID is the default selection, so keep it as a "molecule" rule
        ruleType: representation.cid === "/*/*/*/*:*" ? "molecule" : "cid",
        colourMode,
        ncsColourRule: colourMode === "mol-symm" ? colourRule : null,
        notHOH: representation.cid?.includes("(!HOH)") ?? false,
        notH: representation.cid?.includes("[!H]") ?? false,
        sideChainOnly: representation.cid?.includes("!O,C,N") ?? false,
        chainName: null,
        sequenceResidueRange: null,
        propertyFilter: false,
        unfilteredCid: null,
        propertyRange: [0, 100],
        propertyName: "tempFactor",
        propertyRangeMode: "within",
    };
}

/**
 * Snapshot everything needed to rebuild a representation, as plain JSON-serialisable data
 * (option objects are deep-copied and colour rules serialised). Used to pre-populate the edit
 * dialog, as fallback defaults in edit mode, and as a backup that can be passed back to create().
 * Values stored in `representation.buildParams` (the snapshot taken at build time) are used for
 * fields that would otherwise be lossy to reconstruct; all other fields are read from live state.
 */
export function extractRepresentationParams(representation: MoleculeRepresentation): RepresentationBackup {
    const colourRule = representation.useDefaultColourRules ? null : (representation.colourRules?.[0] ?? null);
    // Reps built via createRepresentation/addRepresentation always have buildParams; anything
    // else (e.g. drawn straight from meshes) is treated as built from its exact CID selection.
    const snapshot = representation.buildParams ?? cidBuildParams(representation);
    const copy = <T>(obj: T): T => (obj ? structuredClone(obj) : obj);

    return {
        representationStyle: representation.style,
        ruleType: snapshot.ruleType,
        // A filtered rep's cid is the atom list the filter produced: edit and rebuild from the
        // selection it was filtered from
        cid: (snapshot.propertyFilter && snapshot.unfilteredCid) || representation.cid,
        chainName: snapshot.chainName,
        sequenceResidueRange: copy(snapshot.sequenceResidueRange),
        notHOH: snapshot.notHOH,
        notH: snapshot.notH,
        sideChainOnly: snapshot.sideChainOnly,
        restrictToNeighbours: representation.restrictToNeighbours,
        excludeNeighbours: representation.excludeNeighbours,
        neighboursCid: representation.neighboursCid,
        neighboursDistance: representation.neighboursDistance,
        neighboursMoleculeUid: representation.neighboursMoleculeUid ?? "",
        hbondedTo: representation.hbondedTo,
        useDefaultColours: representation.useDefaultColourRules,
        colourMode: snapshot.colourMode,
        colour: colourRule && !colourRule.isMultiColourRule ? colourRule.color : "",
        applyColourToNonCarbonAtoms: colourRule ? colourRule.applyColourToNonCarbonAtoms : false,
        ncsColourRule: snapshot.colourMode === "mol-symm" ? ((snapshot.ncsColourRule ?? colourRule)?.objectify() ?? null) : null,
        colourRules: representation.useDefaultColourRules ? null : representation.colourRules.map(rule => rule.objectify()),
        bondOptions: representation.useDefaultBondOptions ? null : copy(representation.bondOptions),
        m2tParams: representation.useDefaultM2tParams ? null : copy(representation.m2tParams),
        residueEnvironmentOptions: representation.useDefaultResidueEnvironmentOptions ? null : copy(representation.residueEnvironmentOptions),
        gaussianSurfaceSettings: representation.useDefaultGaussianSurfaceSettings ? null : copy(representation.gaussianSurfaceSettings),
        wormOptions: representation.style === "Worm" && !representation.useDefaultWormOptions ? copy(representation.wormOptions) : null,
        nonCustomOpacity: representation.nonCustomOpacity,
        surfaceChainsSeparate: representation.surfaceChainsSeparate,
        surfaceExcludeBondedLigands: representation.surfaceExcludeBondedLigands,
        surfaceExcludeFreeLigands: representation.surfaceExcludeFreeLigands,
        viewDependentTransparency: representation.viewDependentTransparency,
        uniqueId: representation.uniqueId,
        tag: representation.tag ?? null,
        isCustom: representation.isCustom,
        visible: representation.visible,
        interfaceVisible: representation.interfaceOption.visible ?? representation.visible,
        ...(representation.fade !== undefined && representation.fade !== 1 && { fade: representation.fade }),
        propertyFilter: snapshot.propertyFilter ?? false,
        propertyRange: copy(snapshot.propertyRange ?? [0, 100]),
        propertyName: representation.buildParams?.propertyName ?? "tempFactor",
        propertyRangeMode: representation.buildParams?.propertyRangeMode ?? "within",
    };
}

/** Representation styles that are internal-only and not exposed on the public API surface. */
export const INTERNAL_REPRESENTATION_STYLES = [
    "hover",
    "environment",
    "residueSelection",
    "transformation",
    "rama",
    "rotamer",
    "chemical_features",
    "ligand_validation",
    "glycoBlocks",
] as const;

/**
 * The representation styles accepted on the public API surface
 * (e.g. MoorhenInstance.newMoleculeRepresentation). Excludes internal-only
 * styles (hover highlights, validation/analysis tools, etc.) that don't make
 * sense as a user-facing creation request.
 */
export type PublicRepresentationStyles = Exclude<RepresentationStyles, (typeof INTERNAL_REPRESENTATION_STYLES)[number]>;

export async function createRepresentation(params: CreateRepresentationParams): Promise<MoleculeRepresentation | null> {
    // In edit mode, any parameter that is not explicitly provided falls back to
    // the existing representation's current value instead of a hard-coded default.
    const existingParams = params.existingRepresentation ? extractRepresentationParams(params.existingRepresentation) : undefined;

    const {
        representationStyle,
        molecule,
        notHOH = existingParams?.notHOH ?? false,
        notH = existingParams?.notH ?? false,
        sideChainOnly = existingParams?.sideChainOnly ?? false,
        restrictToNeighbours = existingParams?.restrictToNeighbours ?? false,
        excludeNeighbours = existingParams?.excludeNeighbours ?? false,
        neighboursCid = existingParams?.neighboursCid ?? "",
        neighboursDistance = existingParams?.neighboursDistance ?? 6.0,
        neighboursMoleculeUid = existingParams?.neighboursMoleculeUid ?? "",
        sequenceResidueRange = existingParams?.sequenceResidueRange ?? null,
        cid = existingParams?.cid ?? "/*/*/*/*:*",
        colourMode = existingParams?.colourMode ?? "custom",
        colour = existingParams?.colour ?? "",
        useDefaultColours = colour === "" ? (existingParams?.useDefaultColours ?? true) : false,
        applyColourToNonCarbonAtoms = existingParams?.applyColourToNonCarbonAtoms ?? false,
        ncsColourRule: ncsColourRuleInput = existingParams?.ncsColourRule ?? null,
        secondaryStructureColours = secondaryStructureColoursOfRules(existingParams?.colourRules),
        isCustom = true,
        bondOptions = existingParams?.bondOptions ?? undefined,
        m2tParams = existingParams?.m2tParams ?? undefined,
        residueEnvironmentOptions = existingParams?.residueEnvironmentOptions ?? undefined,
        wormOptions = existingParams?.wormOptions ?? undefined,
        nonCustomOpacity = existingParams?.nonCustomOpacity ?? undefined,
        viewDependentTransparency = existingParams?.viewDependentTransparency ?? false,
        hbondedTo = existingParams?.hbondedTo ?? false,
        surfaceChainsSeparate = existingParams?.surfaceChainsSeparate ?? false,
        surfaceExcludeBondedLigands = existingParams?.surfaceExcludeBondedLigands ?? false,
        surfaceExcludeFreeLigands = existingParams?.surfaceExcludeFreeLigands ?? true,
        existingRepresentation,
        propertyFilter: propertyFilterInput = existingParams?.propertyFilter ?? false,
        propertyRange = existingParams?.propertyRange ?? [0, 100],
        propertyName = existingParams?.propertyName ?? "tempFactor",
        propertyRangeMode = existingParams?.propertyRangeMode ?? "within",
    } = params;
    // ncsColourRule may come in serialised form (e.g. from a backup)
    let ncsColourRule: ColourRule | null = null;
    if (ncsColourRuleInput instanceof ColourRule) {
        ncsColourRule = ncsColourRuleInput;
    } else if (ncsColourRuleInput) {
        ncsColourRule = ColourRule.initFromDataObject(ncsColourRuleInput, molecule.commandCentre, molecule);
    }

    // Explicitly-provided CID-related params take precedence; otherwise fall back
    // to the existing selection type in edit mode (or "molecule" for new reps).
    let ruleType: RepresentationRuleType = existingParams?.ruleType ?? "molecule";
    if (params.ruleType) {
        ruleType = params.ruleType;
    } else if (params.cid) {
        ruleType = "cid";
    } else if (params.sequenceResidueRange) {
        ruleType = "residue-range";
    } else if (params.chainName) {
        ruleType = "chain";
    }

    let chainName = params.chainName ?? existingParams?.chainName ?? null;
    if (!chainName && (ruleType === "chain" || ruleType === "residue-range")) {
        console.log(`Impossible to create new representation: ${ruleType} requires chainName`);
        return null;
    }

    let cidSelection = buildCidSelection({
        ruleType,
        representationStyle,
        molecule,
        chainName,
        notHOH,
        notH,
        sideChainOnly,
        restrictToNeighbours,
        excludeNeighbours,
        neighboursCid,
        neighboursDistance,
        sequenceResidueRange,
        cid,
        neighboursMoleculeUid,
    });

    if (!cidSelection) {
        console.warn("Invalid CID selection to create a custom representation");
        return null;
    }

    // Rebuilt selections should retain the model selected by the original representation.
    const model = cidModel(cid);
    if (model !== null && ruleType !== "cid" && ruleType !== "ligands") {
        cidSelection = withCidModel(cidSelection, model);
    }

    // Narrow the selection to the atoms passing the property filter before drawing. Only an
    // atom selection can be filtered: the flag is ignored with any other rule.
    const propertyFilter = propertyFilterInput && ruleType === "cid";
    const unfilteredCid = propertyFilter ? cidSelection : null;
    if (propertyFilter) {
        cidSelection = await buildPropertyRangeCid(
            molecule,
            cidSelection,
            propertyName,
            propertyRange,
            propertyRangeMode
        );
    }

    const colourRule = params.colourRules !== undefined ? undefined : await buildColourRule({
        useDefaultColours,
        colourMode,
        ruleType: ruleType !== "neighbourhood" ? ruleType : "molecule",
        cidSelection,
        colour,
        molecule,
        applyColourToNonCarbonAtoms,
        ncsColourRule,
        styleSelectValue: representationStyle,
        secondaryStructureColours,
    });

    const isEdit = existingRepresentation != null;

    // Editing an existing representation updates it in place (and redraws it);
    // otherwise a brand-new representation is created and committed to the molecule.
    const representation = existingRepresentation ?? new MoleculeRepresentation(representationStyle, cidSelection, molecule.commandCentre);

    if (!isEdit) {
        if (params.uniqueId) {
            if (molecule.representations.some(rep => rep.uniqueId === params.uniqueId)) {
                console.warn(`Representation uniqueId ${params.uniqueId} is already in use, a new one will be generated`);
            } else {
                representation.uniqueId = params.uniqueId;
            }
        }
        representation.setParentMolecule(molecule);
        representation.isCustom = isCustom;
        representation.tag = params.tag ?? null;
    } else {
        // Edit mode: keep the representation's identity (uniqueId/isCustom) and
        // re-apply the (possibly changed) style in place.
        representation.setStyle(representationStyle);
        if (params.tag !== undefined) representation.tag = params.tag;
    }
    representation.cid = cidSelection;
    representation.restrictToNeighbours = restrictToNeighbours;
    representation.neighboursDistance = neighboursDistance;
    representation.excludeNeighbours = excludeNeighbours;
    representation.neighboursCid = neighboursCid;
    representation.neighboursMoleculeUid = neighboursMoleculeUid;
    representation.hbondedTo = hbondedTo;
    representation.hbondedToCid = neighboursCid;
    representation.colourRules =
        params.colourRules !== undefined
            ? params.colourRules?.map(data => ColourRule.initFromDataObject(data, molecule.commandCentre, molecule))
            : colourRule
              ? [colourRule]
              : null;
    if (params.gaussianSurfaceSettings !== undefined) {
        representation.setGaussianSurfaceSettings(params.gaussianSurfaceSettings);
    }
    representation.setBondOptions(bondOptions);
    representation.setM2tParams(m2tParams);
    representation.setResidueEnvOptions(residueEnvironmentOptions);
    representation.setWormOptions(wormOptions);
    representation.setNonCustomOpacity(nonCustomOpacity);
    representation.surfaceChainsSeparate = surfaceChainsSeparate;
    representation.surfaceExcludeBondedLigands = surfaceExcludeBondedLigands;
    representation.surfaceExcludeFreeLigands = surfaceExcludeFreeLigands;
    representation.setViewDependentTransparency(!!viewDependentTransparency);
    representation.interfaceOption.selectionType = ruleType !== "neighbourhood" ? ruleType : "molecule";
    representation.interfaceOption.visible = params.interfaceVisible ?? true;
    // Before it is drawn: its buffers are then built faded, and a faded-out one never shows
    if (params.fade !== undefined || !isEdit) representation.fade = clampFade(params.fade ?? 1);
    // Snapshot the params that would be lossy to reconstruct later, so edit mode
    // can reuse the exact original values (see extractRepresentationParams).
    representation.buildParams = {
        ruleType,
        colourMode,
        ncsColourRule,
        notHOH,
        notH,
        sideChainOnly,
        chainName,
        sequenceResidueRange,
        propertyFilter,
        unfilteredCid,
        propertyRange,
        propertyName,
        propertyRangeMode,
    };

    const visible = params.visible ?? true;
    if (isEdit) {
        await representation.redraw();
        if (!visible) representation.hide();
    } else {
        // Commit the representation to the molecule (previously done by the instance
        // path of MoorhenMolecule.addRepresentation, which is now deprecated).
        // The rules a molecule starts with are for its chains: its structure is needed for them
        if (!molecule.defaultColourRules && molecule.gemmiStructureStale) {
            await molecule.updateAtoms();
        }
        // Always draw so the buffers exist (molecule-level code such as drawBiomolecule and
        // toggleSymmetry assumes every representation has them), then hide if requested.
        await representation.draw();
        if (!visible) representation.hide();
        molecule.representations.push(representation);
        await molecule.drawSymmetry(false);
        molecule.drawBiomolecule(false);
    }

    return representation;
}
