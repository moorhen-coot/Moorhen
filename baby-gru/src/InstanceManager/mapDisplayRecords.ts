/**
 * A map's display records outside the store slice (.roadmaps/map-display.md): the first record a map gets when it
 * reaches the store, and the locked centre of EM maps.
 */
import type { RootState } from "../store/MoorhenReduxStore";
import type { MoorhenMap } from "../utils/MoorhenMap";
import {
    type MapRepresentationData,
    type Vec3,
    createDefaultMapRepresentationData,
    originLockFor,
    withChanges,
} from "../utils/Representation/mapRepresentationData";

/**
 * The first record of a map that just reached the store: the defaults (from the map and the map preferences; EM maps
 * are drawn whole, locked at their centre), then the display it was given (`map.initialDisplay`: a session, an MTZ
 * load asking for colours, a cube file's lock, a map made from another).
 */
export const initialMapRepresentationData = (map: MoorhenMap, state: RootState, id: string): MapRepresentationData => {
    const settings = state.mapContourSettings;
    const base: MapRepresentationData = {
        ...createDefaultMapRepresentationData(map, { defaultMapLitLines: settings.defaultMapLitLines, defaultMapSurface: settings.defaultMapSurface }),
        id,
    };
    // An EM map whose centre is not known is still drawn whole: around the view as it is now
    if (map.isEM && !base.originLock) {
        base.originLock = originLockFor(undefined, map, state.sceneSettings.origin);
    }
    return map.initialDisplay ? withChanges(base, map.initialDisplay) : base;
};

/**
 * An EM map read from an MTZ, drawn whole (a representation with an origin lock): its unit cell repeats, so when the
 * view leaves the cell drawn, the cell the view is in is drawn instead. The centre moves by whole cells from where it
 * is, whatever it was locked at.
 * @param sceneOrigin - The view as the store holds it (negated world coordinates)
 * @returns the centre to lock the representation at (world coordinates), null if it stays where it is
 */
export const lockedCentreFollowingView = (map: MoorhenMap, record: MapRepresentationData, sceneOrigin: readonly number[]): Vec3 | null => {
    if (!(map.isEM && map.dataOrigin === "mtz" && record.originLock)) {
        return null;
    }
    let cell: MoorhenMap["headerInfo"]["cell"] | undefined;
    try {
        cell = (map.headerInfo ?? map.getSimpleHeaderInfo())?.cell;
    } catch {
        cell = undefined;
    }
    if (!cell) {
        return null;
    }
    // Whole cells between the centre drawn and the view, along each side (EM cells are orthogonal). Rounded, so the
    // cell picked is the one the view is in, on either side of the origin: truncating towards zero picked the cell
    // already drawn for a view at negative coordinates, and the map stayed behind.
    const { centre } = record.originLock;
    const cells = [cell.a, cell.b, cell.c].map((side, i) => (side > 0 ? Math.round((-sceneOrigin[i] - centre[i]) / side) * side : 0));
    if (cells.every(shift => shift === 0)) {
        return null;
    }
    return centre.map((coord, i) => coord + cells[i]) as Vec3;
};
