import type { RootState } from "@/store";
import type { MenuTarget, RadialMenuModel } from "../types";
import { blobModel } from "./blobActions";
import { residueModel } from "./residueActions";
import { sceneModel, threeDObjectModel, vectorModel } from "./sceneActions";
import { selectionModel } from "./selectionActions";

/**
 * The wheel for a target. A viewer that cannot edit (`viewOnly`) gets the scene's wheel whatever
 * was clicked: everything else here changes the model or the scene's contents.
 */
export const modelFor = (target: MenuTarget, state: RootState, viewOnly: boolean): RadialMenuModel => {
    if (viewOnly) return sceneModel(state);
    switch (target.kind) {
        case "residue":
            return residueModel(target, state);
        case "selection":
            return selectionModel(target, state);
        case "blob":
            return blobModel(target);
        case "vector":
            return vectorModel(target.vector);
        case "threeDObject":
            return threeDObjectModel(target.object);
        default:
            return sceneModel(state);
    }
};
