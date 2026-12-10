import type { ResidueSelection } from "../store/generalStatesSlice";
import { moorhen } from "../types/moorhen";
import { cidToSpec } from "./utils";

/**
 * Refine the residues in a selection made with the selection tools.
 *
 * Whenever the selection carries a CID, that CID is refined as it stands. The `first` and `second` atoms of a
 * selection only mark its ends, so a range rebuilt from them would cover just the first atom's chain: a selection
 * such as `//` (everything) spans several chains (issue #622).
 * @param {ResidueSelection} residueSelection - The selection to refine
 * @param {boolean} animateRefine - Whether to show the refinement as an animation
 * @param {moorhen.Map} activeMap - The map to refine against, used for animated refinement
 * @param {number} [ncyc=5000] - Number of refinement cycles when not animated
 * @param {boolean} [redraw=true] - Indicates if the molecule should be redrawn
 */
export const refineResidueSelection = async (
    residueSelection: ResidueSelection,
    animateRefine: boolean,
    activeMap: moorhen.Map,
    ncyc: number = 5000,
    redraw: boolean = true
): Promise<void> => {
    const molecule = residueSelection.molecule;
    if (!molecule) {
        return;
    }

    let cid: string;
    if (Array.isArray(residueSelection.cid)) {
        cid = residueSelection.cid.join("||");
    } else if (residueSelection.cid) {
        cid = residueSelection.cid;
    } else if (residueSelection.first) {
        // A single clicked residue
        const resSpec = cidToSpec(residueSelection.first);
        cid = `//${resSpec.chain_id}/${resSpec.res_no}`;
    } else {
        return;
    }

    if (animateRefine) {
        await molecule.refineResiduesUsingAtomCidAnimated(cid, activeMap, -1, redraw);
    } else {
        await molecule.refineResiduesUsingAtomCid(cid, "LITERAL", ncyc, redraw);
    }
};
