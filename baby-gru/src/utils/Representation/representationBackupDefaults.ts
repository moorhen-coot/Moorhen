/*
 * Backups written before a field existed. A saved representation (RepresentationBackup, in a scene, a snapshot or
 * a movie keyframe) lacks the fields added to it since it was written, and a representation rebuilt from it has
 * them at their defaults. Filling them in here is what lets the two be told equal, so that showing an older scene
 * again keeps what is drawn instead of rebuilding it.
 *
 * Only types of the representation code are imported: this is read by the scene format, which must not load it.
 */
import type { RepresentationBackup } from "./RepresentationBuilder";
import { defaultWormOptions } from "./wormRadii";

/** The fields every Moorhen that saved a backup wrote: never absent from a saved one */
type AlwaysSavedFields =
    | "representationStyle"
    | "ruleType"
    | "cid"
    | "chainName"
    | "sequenceResidueRange"
    | "notHOH"
    | "notH"
    | "sideChainOnly"
    | "restrictToNeighbours"
    | "excludeNeighbours"
    | "neighboursCid"
    | "neighboursDistance"
    | "hbondedTo"
    | "useDefaultColours"
    | "colourMode"
    | "colour"
    | "applyColourToNonCarbonAtoms"
    | "ncsColourRule"
    | "colourRules"
    | "bondOptions"
    | "m2tParams"
    | "residueEnvironmentOptions"
    | "gaussianSurfaceSettings"
    | "nonCustomOpacity"
    | "uniqueId"
    | "isCustom"
    | "visible"
    | "interfaceVisible";

/**
 * What each field added since stands at in a backup written without it: the value
 * MoleculeRepresentation.backup() gives for a representation rebuilt from that backup (as createRepresentation
 * defaults it; held to it by userSceneSessions.test.ts).
 *
 * A field added to RepresentationBackup must be given its value here - this does not compile until it is.
 * `fade` is the exception: it is written only when it is not 1, and is never compared.
 */
export const ADDED_BACKUP_FIELD_DEFAULTS: Required<Omit<RepresentationBackup, AlwaysSavedFields | "fade">> = {
    neighboursMoleculeUid: "",
    wormOptions: null,
    viewDependentTransparency: false,
    propertyFilter: false,
    propertyRange: [0, 100],
    propertyName: "tempFactor",
    propertyRangeMode: "within",
    surfaceChainsSeparate: false,
    surfaceExcludeBondedLigands: false,
    surfaceExcludeFreeLigands: true,
    tag: null,
};

/**
 * A saved representation with every field: the ones it was written without at their defaults, and a "Worm"'s own
 * options with the ones added since (MoleculeRepresentation.setWormOptions fills them in the same way). A copy:
 * `saved` is left as it is.
 */
export const completeRepresentationBackup = (saved: RepresentationBackup): RepresentationBackup => {
    const given = saved as unknown as Record<string, unknown>;
    const added = Object.fromEntries(
        Object.entries(ADDED_BACKUP_FIELD_DEFAULTS).map(([field, value]) => [field, given[field] ?? structuredClone(value)])
    );
    return {
        ...saved,
        ...added,
        wormOptions: saved.wormOptions ? { ...defaultWormOptions(), ...saved.wormOptions } : null,
    };
};
