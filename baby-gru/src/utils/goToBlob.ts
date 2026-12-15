import type { MoorhenInstance } from "@/InstanceManager";
import { setOrigin } from "@/store/sceneSettingsSlice";
import { densityUnderPointer } from "@/utils/densityUnderPointer";

type Vec3 = [number, number, number];

/**
 * Centre the view on the density under the pointer (double click, and the "go to blob" shortcut).
 *
 * The density is found as the right-click menu finds it (utils/densityUnderPointer.ts): the
 * first contour the pointer's line goes into, among the maps that are displayed, each at the
 * level and inside the sphere it is drawn at - what is seen is what is gone to, in whichever map.
 * Where exactly:
 *
 *  - density with no model in it (a water or a ligand not built yet, a blob of the difference
 *    map inside the density pointed at): the centre of that blob;
 *  - density that is the model's: the highest point of it on the pointer's line, so the view
 *    moves in depth only and what was pointed at stays under the pointer.
 *
 * Nothing is asked of the Coot worker. (Before, Coot's go_to_blob_array looked along the line in
 * the active map only, at a fixed level, and was given the far end of the line first: with
 * several blobs under the pointer the view went to the rearmost.)
 *
 * @param front - The viewer's end of the pointer's line (world coordinates): getFrontAndBackPos()[0]
 * @param back - The far end: getFrontAndBackPos()[1]
 * @returns Whether there was density to go to.
 */
export const goToBlob = async (instance: MoorhenInstance, front: Vec3, back: Vec3): Promise<boolean> => {
    const density = await densityUnderPointer({ front, back }, instance.store.getState());
    if (!density) return false;
    const [x, y, z] = density.unbuilt?.position ?? density.crossing.peak;
    instance.store.dispatch(setOrigin([-x, -y, -z]));
    return true;
};
