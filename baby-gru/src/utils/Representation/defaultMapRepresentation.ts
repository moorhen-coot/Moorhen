/**
 * How a scene draws a map it has not seen: each scene has a default for crystallographic maps and one for EM maps
 * (`sceneSettings.defaultCrystalMapRepresentation` / `defaultEMMapRepresentation`, per-scene preferences), and says
 * whether EM maps are drawn whole or around the view (`defaultEMMapDrawMode`). Used when a map is loaded and when a
 * scene is shown with a map loaded since it was last shown - as molecules get the scene's default style
 * (defaultRepresentation.ts). See .roadmaps/map-display.md.
 */
import {
    DEFAULT_MAP_REPRESENTATIONS,
    type DefaultEMMapDrawMode,
    type DefaultMapRepresentation,
    type SceneSettingsSnapshot,
} from "../../store/sceneSettingsSlice";
import type { MoorhenMap } from "../MoorhenMap";
import {
    type MapDrawMode,
    type MapRepresentationData,
    type MapStyle,
    currentAlpha,
    currentRadius,
    defaultContourLevel,
    originLockFor,
} from "./mapRepresentationData";
import { MAP_REPRESENTATION_PRESETS, presetRecords } from "./mapRepresentationPresets";

/** The styles a default can be, with the names the map card gives them */
const STYLE_NAMES: Partial<Record<MapStyle, string>> = { lines: "Mesh", "lit-lines": "Lit lines", solid: "Surface" };

const presetOf = (choice: DefaultMapRepresentation) => MAP_REPRESENTATION_PRESETS.find(preset => preset.id === choice);

/** The choices, as a menu lists them: the styles under the map card's names, then the map wizard's sets under theirs */
export const DEFAULT_MAP_REPRESENTATION_OPTIONS: { value: DefaultMapRepresentation; label: string; description: string }[] =
    DEFAULT_MAP_REPRESENTATIONS.map(value => {
        const preset = presetOf(value);
        if (preset) {
            return { value, label: preset.name, description: preset.description };
        }
        const name = STYLE_NAMES[value as MapStyle];
        if (!name) {
            // A default added to the list and to neither the styles nor the presets
            throw new Error(`default map representation "${value}" is neither a map style nor a map wizard preset`);
        }
        return { value, label: name, description: `One representation at the default level: ${name.toLowerCase()}` };
    });

type MapKind = Pick<MoorhenMap, "isEM">;
type MapDefaults = Pick<SceneSettingsSnapshot, "defaultCrystalMapRepresentation" | "defaultEMMapRepresentation">;

/**
 * The default of the scene shown for a map: the EM one for an EM map, the crystallographic one for any other (a map
 * from an MTZ, a CCP4 map not flagged as EM, a cube file)
 * @param sceneSettings - The scene settings in the store (the shown scene's)
 */
export const sceneDefaultMapRepresentation = (map: MapKind, sceneSettings: Required<MapDefaults>): DefaultMapRepresentation =>
    map.isEM ? sceneSettings.defaultEMMapRepresentation : sceneSettings.defaultCrystalMapRepresentation;

/**
 * The draw mode the shown scene gives a new map: an EM map whole or around the view, as the scene says; any other
 * map around the view
 */
export const sceneDefaultMapDrawMode = (map: MapKind, sceneSettings: { defaultEMMapDrawMode: DefaultEMMapDrawMode }): MapDrawMode =>
    map.isEM ? sceneSettings.defaultEMMapDrawMode : "local";

/**
 * A record in a draw mode: as it is when it is in that mode already. Around the view ("local"): unlocked, the centre
 * kept for locking again, as the store does. Whole ("full"): locked where it was last, else at the map's own centre,
 * else at the view (`originLockFor`).
 * @param sceneOrigin - The view as the store holds it (`sceneSettings.origin`: negated world coordinates)
 */
export const inDrawMode = (
    record: MapRepresentationData,
    map: Parameters<typeof originLockFor>[1],
    mode: MapDrawMode,
    sceneOrigin: readonly number[]
): MapRepresentationData => {
    if (mode === "local") {
        return record.originLock ? { ...record, originLock: null, unlockedCentre: [...record.originLock.centre] } : record;
    }
    if (record.originLock) {
        return record;
    }
    const { unlockedCentre: _unlockedCentre, ...rest } = record;
    return { ...rest, originLock: originLockFor(record, map, sceneOrigin) };
};

/** The style of a default's first representation: what a single record of the map is drawn in */
export const defaultMapStyle = (choice: DefaultMapRepresentation): MapStyle => presetOf(choice)?.layers[0].style ?? (choice as MapStyle);

/**
 * Whether the shown scene shows a map it has not seen: its setting for EM maps or for the others. A map it does
 * not show still gets its representations, hidden (`defaultMapRecords` from a hidden base).
 */
export const sceneDefaultMapVisible = (
    map: MapKind,
    sceneSettings: { defaultCrystalMapVisible: boolean; defaultEMMapVisible: boolean }
): boolean => (map.isEM ? sceneSettings.defaultEMMapVisible : sceneSettings.defaultCrystalMapVisible);

/**
 * The records a default makes for a map, from one record of it (`base`: its first record at load, the one it is shown
 * with when a scene meets it), which gives the radius, the draw mode, the colours and whether the map is shown.
 *
 * - A style: the base in that style, at the base's level - the base itself (same id) when it is in that style already.
 * - A map wizard's set: its representations, as the wizard makes them (at multiples of the map's load level), the
 *   first with the base's id. A map that is hidden stays hidden, and its eye brings them all back.
 * - A difference map takes only a set's first representation, at its own load level: the others are at multiples
 *   meant for density (a surface at 3 times the level of a difference map shows nothing), and it is drawn in two
 *   colours already.
 */
export const defaultMapRecords = (
    map: Pick<MoorhenMap, "isCube" | "isEM" | "isDifference" | "mapRmsd" | "suggestedContourLevel">,
    base: MapRepresentationData,
    choice: DefaultMapRepresentation
): MapRepresentationData[] => {
    const preset = presetOf(choice);
    if (!preset) {
        return base.style === choice ? [base] : [{ ...base, style: choice as MapStyle }];
    }
    const layers = map.isDifference ? [{ ...preset.layers[0], times: 1 }] : preset.layers;
    // The load level, or the base's for a map that has none (as the wizard does)
    const unit = defaultContourLevel(map) || base.contourLevel;
    return presetRecords({ ...preset, layers }, base, map, unit).map((record, index) => ({
        ...record,
        ...(index === 0 && { id: base.id }),
        ...(!base.visible && { visible: false, hiddenWithMap: true }),
    }));
};

/**
 * The records the shown scene's defaults make for a map it has not seen, from one record of the map as it is shown:
 * an EM map in the scene's draw mode (whole or around the view), hidden if the scene does not show maps of its kind,
 * then `defaultMapRecords` with the scene's choice for the map's kind.
 * @param base - One record of the map, `visible` saying whether the map is to be shown where the scene shows maps
 * @param sceneSettings - The scene settings in the store (the shown scene's)
 */
export const sceneDefaultMapRecords = (
    map: Parameters<typeof defaultMapRecords>[0] & Parameters<typeof originLockFor>[1],
    base: MapRepresentationData,
    sceneSettings: Required<MapDefaults> & {
        defaultEMMapDrawMode: DefaultEMMapDrawMode;
        defaultCrystalMapVisible: boolean;
        defaultEMMapVisible: boolean;
        origin: readonly number[];
    }
): MapRepresentationData[] => {
    const placed = map.isEM ? inDrawMode(base, map, sceneSettings.defaultEMMapDrawMode, sceneSettings.origin) : base;
    const shown = placed.visible && !sceneDefaultMapVisible(map, sceneSettings) ? { ...placed, visible: false } : placed;
    return defaultMapRecords(map, shown, sceneDefaultMapRepresentation(map, sceneSettings));
};

/**
 * What a record draws, as a string: two records with the same one draw the same thing, whatever their ids and
 * whether they are shown. Only the radius and opacity in use count, not those kept for the other draw mode and
 * styles.
 */
const drawnKey = (data: MapRepresentationData): string =>
    JSON.stringify([
        data.mapUid,
        data.style,
        data.contourLevel,
        currentRadius(data),
        currentAlpha(data),
        data.colour,
        data.positiveColour,
        data.negativeColour,
        data.colourShift ?? null,
        data.colourByMap ?? null,
        data.originLock ?? null,
        data.style === "slice" ? data.slice : null,
        data.viewDependentTransparency ?? false,
    ]);

/** Whether two lists of records draw the same things, shown or hidden alike, whatever their ids */
export const drawSameMaps = (shown: MapRepresentationData[], wanted: MapRepresentationData[]): boolean =>
    shown.length === wanted.length &&
    shown.every((record, index) => drawnKey(record) === drawnKey(wanted[index]) && record.visible === wanted[index].visible);
