/**
 * The residue selection (generalStates.residueSelection) as cids, and whether a residue is in it.
 *
 * A selection is held one of three ways: `cid` an array (its pieces: expanded to neighbours,
 * inverted, typed with "||"), `cid` a string (a range, or a cid typed), or `first` alone (one
 * residue clicked).
 */
import type { ResidueSelection } from "../store/generalStatesSlice";
import type { MoorhenMolecule } from "./MoorhenMolecule";
import { cidToSpec } from "./utils";

/** The selection's pieces, each a cid; none for no selection. */
export const selectionCids = (selection: ResidueSelection): string[] => {
    if (Array.isArray(selection.cid)) return selection.cid;
    if (selection.cid) return [selection.cid];
    if (selection.first) {
        const spec = cidToSpec(selection.first);
        return [`//${spec.chain_id}/${spec.res_no}`];
    }
    return [];
};

/** The whole selection as one cid, its pieces joined with "||" as Coot takes them; null for none. */
export const selectionCid = (selection: ResidueSelection): string | null => {
    const cids = selectionCids(selection);
    return cids.length > 0 ? cids.join("||") : null;
};

/**
 * A cid that is one run of residues of one chain, all their atoms - "//A/10-20", "/*\/A/10-20/*",
 * "//A/32-44/*:*" (Expand's), "/1/A/34" - as numbers; null for any other kind (several chains,
 * insertion codes, atoms named...), which only gemmi reads right.
 */
export const residueRangeOfCid = (cid: string): { chain: string; from: number; to: number } | null => {
    const match = /^\/[^/]*\/([^/*,|()]+)\/(\d+)(?:-(\d+))?(?:\/\*(?::\*)?)?$/.exec(cid.trim());
    if (!match) return null;
    const start = parseInt(match[2]);
    const end = match[3] === undefined ? start : parseInt(match[3]);
    return { chain: match[1], from: Math.min(start, end), to: Math.max(start, end) };
};

/**
 * Whether a residue of a molecule, by chain and number, is in the selection. A run of residues is
 * read here; any other cid is asked of gemmi.
 */
export const selectionIncludes = async (
    selection: ResidueSelection,
    molecule: MoorhenMolecule,
    chain: string,
    resNo: number
): Promise<boolean> => {
    if (!selection.molecule || selection.molecule.molNo !== molecule.molNo) return false;
    for (const cid of selectionCids(selection)) {
        const range = residueRangeOfCid(cid);
        if (range) {
            if (range.chain === chain && resNo >= range.from && resNo <= range.to) return true;
            continue;
        }
        const atoms = await molecule.gemmiAtomsForCid(cid);
        if (atoms.some(atom => atom.chain_id === chain && Number(atom.res_no) === resNo)) return true;
    }
    return false;
};
