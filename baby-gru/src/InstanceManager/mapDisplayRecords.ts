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
 * An EM map read from an MTZ, drawn whole (a representation with an origin lock): when the view leaves the unit cell
 * drawn, the cell the view is in is drawn instead.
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
    // In the scene origin's terms (negated world coordinates), as the map's originShift is
    const drawOrigin = record.originLock.centre.map(coord => -coord);
    const sides = [cell.a, cell.b, cell.c];
    const inCell = sides.every((side, i) => sceneOrigin[i] >= drawOrigin[i] - side / 2 && sceneOrigin[i] <= drawOrigin[i] + side / 2);
    if (inCell) {
        return null;
    }
    const centre = sides.map((side, i) => -(Math.trunc(sceneOrigin[i] / side) * side + map.originShift[i])) as Vec3;
    // The cell picked can be the one drawn (the view outside it, a whole number of cells not): nothing to move, and a
    // record written at every view move would contour the whole map each time
    return centre.some((coord, i) => coord !== record.originLock.centre[i]) ? centre : null;
};
