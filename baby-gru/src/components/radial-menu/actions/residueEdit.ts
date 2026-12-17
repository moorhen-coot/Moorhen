/**
 * What every model-changing action on a residue does around its own edit: clear the hover, run
 * the edit, then tidy up after it - refine the neighbourhood if the user has that switched on
 * and there is a map to refine against, otherwise just redraw - and tell the rest of the app the
 * molecule changed.
 */
import { setHoveredAtom, triggerUpdate } from "@/store";
import { residueCidForRefinement } from "@/utils/utils";
import type { RadialEnv, ResidueTarget } from "../types";

export type ResidueEditOptions<T> = {
    /** Refine round the residue afterwards, when the refinement settings ask for it. Default true. */
    refineAfter?: boolean;
    /** Run once the edit has returned, before the refine or redraw. */
    afterEdit?: (result: T) => void | Promise<void>;
    /** Run last, once everything is redrawn. */
    onDone?: (result: T) => void | Promise<void>;
};

export const runResidueEdit = async <T>(
    target: ResidueTarget,
    env: RadialEnv,
    edit: () => Promise<T>,
    options: ResidueEditOptions<T> = {}
): Promise<void> => {
    const { molecule, spec } = target;
    const { refineAfter = true } = options;

    env.dispatch(setHoveredAtom({ molecule: null, cid: null, atomInfo: null }));

    const result = await edit();
    await options.afterEdit?.(result);

    const state = env.store.getState();
    const { enableRefineAfterMod, animateRefine } = state.refinementSettings;
    const activeMap = state.generalStates.activeMap;

    if (refineAfter && enableRefineAfterMod && activeMap) {
        try {
            const cid = residueCidForRefinement(spec);
            if (animateRefine) {
                await molecule.refineResiduesUsingAtomCidAnimated(cid, activeMap, 2, true, false);
            } else {
                await molecule.refineResiduesUsingAtomCid(cid, "TRIPLE", 4000, true);
            }
        } catch (err) {
            console.warn(`Refinement after the edit failed [${err}]`);
        }
    } else {
        molecule.markAtomsChanged();
        await molecule.redraw();
    }

    env.dispatch(triggerUpdate(molecule.molNo));
    molecule.clearBuffersOfStyle("hover");

    await options.onDone?.(result);
};
