/** A range of residues in one chain, as the viewer reports the selection the user makes. */
export type ResiduesSelection = {
    molNo: number;
    chain: string;
    /** The residue numbers of the two ends */
    range: [number, number];
    /**
     * The insertion codes of the two ends; none: both ends have no insertion code. As in a CID, an end with no
     * insertion code does not take in the residues of that number that have one: 10-20 is not 20A.
     */
    insCodes?: [string, string];
};

/**
 * Residues given as CIDs: one, several joined by "||", or a list. Any residue of the molecule they select is
 * shown selected, in whatever chains.
 */
export type ResiduesCidSelection = {
    molNo: number;
    cid: string | string[];
};

/** What the viewer can show as selected. */
export type SeqViewerSelection = ResiduesSelection | ResiduesCidSelection | (ResiduesSelection | ResiduesCidSelection)[];

export type Residue = {
    resNum: number;
    /** Insertion code; none: "" */
    insCode?: string;
    resCode: string;
    /** The residue's name (e.g. "MSE"), when known */
    resName?: string;
    resCID: string;
    colour?: string;
    validationData?: {
        [key: string]: {
            value: number | [number, number];
            reverseGradient?: boolean;
            category?: string;
        };
    };
};

export type SeqElement = {
    molName: string;
    chain: string;
    molNo: number;
    hideResCode?: boolean;
    displayName?: string;
    residuesDisplayOffset?: number;
    colour?: string;
    missingAs?: string;
    key?: string;
    blockAlternateColour?: boolean;
    residues: Residue[];
    validationTracks?: { categorie: string; name: string }[];
};

export type HoveredResidue = {
    molNo: number;
    chain: string;
    resNum: number;
    /** Insertion code; none: "" */
    insCode?: string;
};

/**
 * Subscribes to the hovered residue: calls the callback with the current one at once and on each
 * change, and returns the unsubscribe function.
 */
export type HoveredResidueSubscription = (callback: (residue: HoveredResidue | null) => void) => () => void;

/** A CSS colour for each coloured residue, by residueKey (residues.ts). */
export type ResidueColours = Map<string, string>;

/**
 * Subscribes to the residues' colours: calls the callback with the current ones (null: none) at once or as soon
 * as they are known, and on each change, and returns the unsubscribe function. The viewer applies them outside
 * React, so a change of colours re-renders nothing.
 */
export type ResidueColoursSubscription = (callback: (colours: ResidueColours | null) => void) => () => void;
