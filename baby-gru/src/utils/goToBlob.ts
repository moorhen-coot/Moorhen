import type { MoorhenInstance } from "@/InstanceManager";
import { selectPrimaryMapRepresentation } from "@/store/mapRepresentationsSlice";
import { setOrigin } from "@/store/sceneSettingsSlice";
import { currentRadius } from "@/utils/Representation/mapRepresentationData";

type Vec3 = [number, number, number];

/**
 * The part of the segment from `start` to `end` that lies inside a sphere, in the same direction; null if the
 * segment misses it.
 */
export const segmentInsideSphere = (start: Vec3, end: Vec3, centre: Vec3, radius: number): [Vec3, Vec3] | null => {
    const d = [end[0] - start[0], end[1] - start[1], end[2] - start[2]];
    const lengthSquared = d[0] * d[0] + d[1] * d[1] + d[2] * d[2];
    if (!(lengthSquared > 0) || !(radius > 0)) return null;
    // The point of the line nearest the centre, as a fraction of the way from start to end
    const toCentre = [centre[0] - start[0], centre[1] - start[1], centre[2] - start[2]];
    const foot = (toCentre[0] * d[0] + toCentre[1] * d[1] + toCentre[2] * d[2]) / lengthSquared;
    const offFoot = [toCentre[0] - foot * d[0], toCentre[1] - foot * d[1], toCentre[2] - foot * d[2]];
    const missSquared = offFoot[0] * offFoot[0] + offFoot[1] * offFoot[1] + offFoot[2] * offFoot[2];
    if (missSquared > radius * radius) return null;
    const half = Math.sqrt((radius * radius - missSquared) / lengthSquared);
    const from = Math.max(0, foot - half);
    const to = Math.min(1, foot + half);
    if (from >= to) return null;
    const at = (t: number): Vec3 => [start[0] + t * d[0], start[1] + t * d[1], start[2] + t * d[2]];
    return [at(from), at(to)];
};

/**
 * Centre the view on the density blob under the pointer (double click, and the "go to blob" shortcut).
 *
 * Coot takes the first peak above the level along the ray, from its first end, in the refinement map (the active
 * map), which is periodic for a crystal map: there is density at any distance. The ray is therefore cut down to
 * where the active map is drawn (its radius around the view centre, or around the locked centre of a whole map),
 * where the blob the user points at is. Taking the clip planes alone is not enough: with clipping off (the General
 * scene) they are 10,000 Å either side (MGWebGL.applySlabToRenderer), and the view jumped to a blob in a far cell.
 *
 * @param first - The end of the ray Coot starts from (world coordinates)
 * @param second - The other end
 */
export const goToBlob = async (instance: MoorhenInstance, first: Vec3, second: Vec3): Promise<void> => {
    const state = instance.store.getState();
    const activeMap = state.generalStates.activeMap;
    if (!activeMap) return;
    const representation = selectPrimaryMapRepresentation(state, activeMap.uniqueId);
    if (!representation) return;
    // The scene origin is the view centre negated; a lock centre is in world coordinates
    const origin = state.sceneSettings.origin;
    const centre: Vec3 = representation.originLock ? [...representation.originLock.centre] : [-origin[0], -origin[1], -origin[2]];
    const ray = segmentInsideSphere(first, second, centre, currentRadius(representation));
    if (!ray) return;
    const newOrigin = await instance.workerCommand.go_to_blob_array(ray[0], ray[1], 0.5);
    if (newOrigin.length === 3) {
        instance.store.dispatch(setOrigin([-newOrigin[0], -newOrigin[1], -newOrigin[2]]));
    }
};
