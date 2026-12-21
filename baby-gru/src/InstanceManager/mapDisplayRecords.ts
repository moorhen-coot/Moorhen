/**
 * A map's display records outside the store slice (.roadmaps/map-display.md): the records a map gets when it
 * reaches the store, and the locked centre of EM maps.
 */
import type { RootState } from "../store/MoorhenReduxStore";
import type { SnackbarPayload } from "../store/snackbarSlice";
import type { MoorhenMap } from "../utils/MoorhenMap";
import {
    type MapInitialDisplay,
    type MapRepresentationData,
    type Vec3,
    createDefaultMapRepresentationData,
    originLockFor,
    withChanges,
} from "../utils/Representation/mapRepresentationData";
import {
    defaultMapRecords,
    defaultMapStyle,
    sceneDefaultMapDrawMode,
    sceneDefaultMapRepresentation,
    sceneDefaultMapVisible,
} from "../utils/Representation/defaultMapRepresentation";

/**
 * The records of a map that just reached the store, the first with the id given: the map's defaults and the display
 * it was given (`map.initialDisplay`), as the scene shown draws new maps (defaultMapRepresentation.ts): its default
 * for crystallographic or EM maps (a style, or several representations), an EM map whole (locked at its centre) or
 * around the view as it says.
 *
 * A map given a style or a level is drawn as given, in one record: a session's map, a map made from another
 * (sharpened, masked, flipped...), which looks as its source does. An EM map among them is drawn whole unless it
 * was given otherwise (a session says nothing of it, and was saved when EM maps were loaded whole). What else a map
 * is given (an MTZ load's colours, a cube file's lock) goes with the scene's default. A scene that does not show
 * new maps of the map's kind gives it the same records, hidden (a map drawn as given is shown as given).
 * @param given - The display the map was given; `null` for a map that lost its records and gets the defaults again
 */
export const initialMapRepresentationRecords = (
    map: MoorhenMap,
    state: RootState,
    id: string,
    given: MapInitialDisplay | null = map.initialDisplay ?? null
): MapRepresentationData[] => {
    const choice = sceneDefaultMapRepresentation(map, state.sceneSettings);
    const asGiven = given?.style !== undefined || given?.contourLevel !== undefined;
    const drawMode = asGiven ? "full" : sceneDefaultMapDrawMode(map, state.sceneSettings);
    const base: MapRepresentationData = { ...createDefaultMapRepresentationData(map, defaultMapStyle(choice), drawMode), id };
    // An EM map whose centre is not known is still drawn whole: around the view as it is now
    if (map.isEM && drawMode === "full" && !base.originLock) {
        base.originLock = originLockFor(undefined, map, state.sceneSettings.origin);
    }
    if (asGiven) {
        return [withChanges(base, given)];
    }
    // A scene that does not show new maps of this kind: its representations are made all the same, hidden
    if (!sceneDefaultMapVisible(map, state.sceneSettings)) {
        base.visible = false;
    }
    return defaultMapRecords(map, given ? withChanges(base, given) : base, choice);
};

/**
 * Whether a map that just reached the store is hidden only because the scene shown does not show new maps of its
 * kind: it was loaded to be shown, and not drawn as given (`initialMapRepresentationRecords`).
 */
export const isHiddenBySceneDefault = (map: MoorhenMap, state: RootState, given: MapInitialDisplay | null = map.initialDisplay ?? null): boolean => {
    const asGiven = given?.style !== undefined || given?.contourLevel !== undefined;
    return map.showOnLoad && given?.visible !== false && !asGiven && !sceneDefaultMapVisible(map, state.sceneSettings);
};

/**
 * What tells the user why a map is not drawn, when it is the shown scene that hides new maps of its kind: the
 * setting is easy to leave on and forget, and a map that does not appear looks like a failed load. One message per
 * kind of map and scene, shown once only (`once`): several maps loaded together say it once, and it is not said
 * again each time a map is loaded - by then the user knows, or chose it.
 */
export const hiddenBySceneSnackbar = (
    map: Pick<MoorhenMap, "isEM">,
    state: RootState,
    /** The scene that hides the map: the selected one, unless it is being shown (a switch selects it afterwards) */
    sceneId: string = state.userScenes.selectedScene
): SnackbarPayload => {
    const { scenes, snapshots } = state.userScenes;
    const sceneName = [...scenes, ...snapshots].find(scene => scene.id === sceneId)?.name ?? sceneId;
    return {
        message: `${map.isEM ? "EM" : "Crystal"} maps are hidden by default in the "${sceneName}" scene. Toggle visibility in the maps panel, or change this in the scene settings.`,
        variant: "warning",
        autoHideDuration: 12000,
        tag: `maps-hidden-by-scene-${sceneId}-${map.isEM ? "em" : "crystal"}`,
        once: true,
    };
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
