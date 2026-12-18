/**
 * `moorhenInstance.mapRepresentation`: get, create, edit and delete the representations of a map, and run the map
 * wizard, as `moorhenInstance.representation` does for molecules. A map representation is a plain record in the store
 * (`mapRepresentations` slice, mapRepresentationData.ts); the map display driver draws what the records say.
 */
import type { GradientColourTable } from "../components/inputs/MoorhenGradientPicker/gradientPresets";
import {
    addMapRepresentation,
    removeMapRepresentation,
    replaceMapRepresentationsOfMaps,
    selectMapRepresentation,
    selectMapRepresentationsOfMap,
    setMapRepresentation,
} from "../store/mapRepresentationsSlice";
import {
    type MapDrawMode,
    type MapRepresentationChanges,
    type MapRepresentationData,
    type MapStyle,
    createDefaultMapRepresentationData,
    defaultColourByMapGradient,
    defaultContourLevel,
    drawModeOf,
    withChanges,
} from "../utils/Representation/mapRepresentationData";
import { MAP_REPRESENTATION_PRESETS, presetRecords } from "../utils/Representation/mapRepresentationPresets";
import { defaultMapStyle, sceneDefaultMapDrawMode, sceneDefaultMapRepresentation } from "../utils/Representation/defaultMapRepresentation";
import { guid } from "../utils/utils";
import type { MoorhenInstance } from "./MoorhenInstance";

/**
 * What a map representation shows, to create or edit one: any of the record's fields
 * ({@link MapRepresentationData}), all optional. `radius` and `alpha` can be plain numbers.
 */
export type MapRepresentationParams = Omit<MapRepresentationChanges, "radius" | "alpha" | "colourByMap" | "hiddenWithMap" | "unlockedCentre"> & {
    /**
     * Å. A number: the radius of the draw mode the representation is in (around the view, or the full map when
     * `originLock` is set). Or one per draw mode: `{ local, full }`.
     */
    radius?: number | Partial<Record<MapDrawMode, number>>;
    /** Opacity, 0-1. A number: the opacity of the style the representation is in. Or one per style. */
    alpha?: number | Partial<Record<MapStyle, number>>;
    /** Colour by the values of another map, from `min` to `max` along `gradient` (a default one if not given) */
    colourByMap?: { mapUid: string; min: number; max: number; gradient?: GradientColourTable } | null;
};

/** The names of the map wizard's presets */
export type MapRepresentationPresetId = "mesh-and-surface" | "filled-mesh" | "density-layers" | "envelope";

export interface MapRepresentationApi {
    /**
     * Get a map representation's record by its ID, searching across all maps.
     * @param representationUid - The ID of the representation.
     * @returns The record (read-only: change it with `edit`), or null if not found.
     * @example
     * const record = instance.mapRepresentation.get(repUid);
     * console.log(record.style, record.contourLevel);
     */
    get(representationUid: string): MapRepresentationData | null;

    /**
     * The representations of a map, in the order they were added. The first is the map's primary one: what the map
     * card shows when it is not in "Multiple representations" mode.
     * @param mapUid - Unique ID of the map.
     */
    getList(mapUid: string): MapRepresentationData[];

    /**
     * Add a representation to a map. It starts as a copy of the map's first representation (so with its radius,
     * draw mode and colours), shown, with `params` applied.
     *
     * @param mapUid - Unique ID of the map.
     * @param params - What differs from the map's first representation. All fields are optional.
     * @param params.style - "lines" (mesh), "lit-lines", "solid" (surface) or "slice" (a contoured 2D slice; one per
     * map).
     * @param params.contourLevel - Contour level, in map units (multiply by `map.mapRmsd` for σ). Difference maps are
     * drawn at ±level.
     * @param params.radius - Radius in Å: a number for the draw mode in use, or `{ local, full }`.
     * @param params.alpha - Opacity, 0-1: a number for the style in use, or one per style.
     * @param params.visible - Whether it is shown (default true).
     * @param params.colour - `{ r, g, b }`, each 0-1, or null for the map's default colour. Difference maps use
     * `positiveColour` and `negativeColour` instead.
     * @param params.colourShift - Draw in the colour made lighter and turned in hue: `{ lighter, hue }`, or null.
     * @param params.colourByMap - Colour by the values of another map: `{ mapUid, min, max, gradient? }`, or null.
     * @param params.originLock - `{ centre: [x, y, z] }` to draw around a fixed centre (world coordinates) instead
     * of following the view, or null.
     * @param params.slice - Where the 2D slice is and how it is contoured (the "slice" style).
     * @param params.viewDependentTransparency - Thicken a transparent surface where it is seen edge-on.
     * @returns The ID of the new representation, or null if the map was not found or `params` rejected (with a
     * console warning saying why). Resolves once the record is in the store; the contour is drawn just after.
     * @example
     * // A faint surface at 3σ over the map's mesh
     * const map = instance.getMap(mapUid);
     * const repUid = await instance.mapRepresentation.create(mapUid, {
     *     style: "solid",
     *     contourLevel: 3 * map.mapRmsd,
     *     alpha: 0.4,
     * });
     */
    create(mapUid: string, params?: MapRepresentationParams): Promise<string | null>;

    /**
     * Edit a representation in place. Fields that are not given keep their value.
     *
     * @param representationUid - The ID of the representation.
     * @param params - The fields to change: as for `create`.
     * @returns The ID of the representation, or null if it was not found or `params` rejected (with a console
     * warning saying why).
     * @example
     * await instance.mapRepresentation.edit(repUid, { contourLevel: 0.8, colour: { r: 1, g: 0.5, b: 0 } });
     * await instance.mapRepresentation.edit(repUid, { visible: false });
     */
    edit(representationUid: string, params: MapRepresentationParams): Promise<string | null>;

    /**
     * Delete a representation. A map always has one: its last representation is not deleted (hide it instead, with
     * `edit(id, { visible: false })`).
     *
     * @param representationUid - The ID of the representation.
     * @returns True if it was found and deleted, otherwise false.
     * @example
     * const deleted = await instance.mapRepresentation.delete(repUid);
     */
    delete(representationUid: string): Promise<boolean>;

    /**
     * Run the map wizard: replace a map's representations by a preset's, at multiples of the level the map was
     * loaded at, with the radius, draw mode and colours of its first representation.
     *
     * @param mapUid - Unique ID of the map.
     * @param preset - "mesh-and-surface" (a mesh and a transparent surface at 3 times its level), "filled-mesh" (a
     * mesh filled with a faint surface), "density-layers" (three transparent surfaces at 1, 2 and 4 times the level)
     * or "envelope" (a transparent surface at half the level, lit lines at 1.5 times it).
     * @returns The IDs of the representations created; empty if the map or the preset was not found.
     * @example
     * const repUids = await instance.mapRepresentation.wizard(mapUid, "mesh-and-surface");
     */
    wizard(mapUid: string, preset: MapRepresentationPresetId): Promise<string[]>;
}

const MAP_STYLES = ["lines", "lit-lines", "solid", "slice"] as const satisfies readonly MapStyle[];
const DRAW_MODES = ["local", "full"] as const satisfies readonly MapDrawMode[];
/** The fields taken from `params`; anything else a host passes (`id`, `mapUid`...) is ignored */
const PARAM_KEYS = [
    "visible",
    "contourLevel",
    "radius",
    "style",
    "alpha",
    "colour",
    "positiveColour",
    "negativeColour",
    "colourShift",
    "colourByMap",
    "originLock",
    "slice",
    "viewDependentTransparency",
] as const satisfies readonly (keyof MapRepresentationParams)[];

const isFiniteNumber = (value: unknown): value is number => typeof value === "number" && Number.isFinite(value);
const isObject = (value: unknown): value is Record<string, unknown> => typeof value === "object" && value !== null && !Array.isArray(value);
const isColour = (value: unknown) => value === null || (isObject(value) && ["r", "g", "b"].every(key => isFiniteNumber(value[key])));

/** A number, or a number for some of `keys`, each passing `valid` */
const isNumberOrPerKey = (value: unknown, keys: readonly string[], valid: (item: number) => boolean) =>
    isFiniteNumber(value)
        ? valid(value)
        : isObject(value) && Object.entries(value).every(([key, item]) => keys.includes(key) && isFiniteNumber(item) && valid(item));

/** The fields of `params` that are given, among those that can be */
const givenParams = (params: MapRepresentationParams): MapRepresentationParams =>
    isObject(params) ? Object.fromEntries(PARAM_KEYS.filter(key => params[key] !== undefined).map(key => [key, params[key]])) : {};

/** Why `params` (as `givenParams` returns them) cannot be applied, null if they can. Hosts are often plain JavaScript. */
const rejection = (params: MapRepresentationParams, hasMap: (mapUid: string) => boolean): string | null => {
    if ("visible" in params && typeof params.visible !== "boolean") return "visible must be a boolean";
    if ("viewDependentTransparency" in params && typeof params.viewDependentTransparency !== "boolean")
        return "viewDependentTransparency must be a boolean";
    if ("contourLevel" in params && !isFiniteNumber(params.contourLevel)) return "contourLevel must be a number";
    if ("style" in params && !(MAP_STYLES as readonly unknown[]).includes(params.style)) return `style must be one of ${MAP_STYLES.join(", ")}`;
    if ("radius" in params && !isNumberOrPerKey(params.radius, DRAW_MODES, radius => radius > 0))
        return "radius must be a positive number, or { local, full }";
    if ("alpha" in params && !isNumberOrPerKey(params.alpha, MAP_STYLES, alpha => alpha >= 0 && alpha <= 1))
        return "alpha must be a number from 0 to 1, or one per style";
    const badColour = (["colour", "positiveColour", "negativeColour"] as const).find(key => key in params && !isColour(params[key]));
    if (badColour) return `${badColour} must be { r, g, b } (0-1) or null`;
    const { colourShift, colourByMap, originLock, slice } = params;
    if (colourShift != null && !(isObject(colourShift) && isFiniteNumber(colourShift.lighter) && isFiniteNumber(colourShift.hue)))
        return "colourShift must be { lighter, hue } or null";
    if (colourByMap != null) {
        if (!(isObject(colourByMap) && typeof colourByMap.mapUid === "string" && isFiniteNumber(colourByMap.min) && isFiniteNumber(colourByMap.max)))
            return "colourByMap must be { mapUid, min, max, gradient? } or null";
        if (colourByMap.gradient !== undefined && !Array.isArray(colourByMap.gradient)) return "colourByMap.gradient must be a gradient table";
        if (!hasMap(colourByMap.mapUid)) return `colourByMap: no map with unique ID ${colourByMap.mapUid}`;
    }
    if (originLock != null && !(isObject(originLock) && Array.isArray(originLock.centre) && originLock.centre.length === 3 && originLock.centre.every(isFiniteNumber)))
        return "originLock must be { centre: [x, y, z] } or null";
    if (
        slice != null &&
        !(
            isObject(slice) &&
            Array.isArray(slice.origin) &&
            slice.origin.length === 3 &&
            slice.origin.every(isFiniteNumber) &&
            Array.isArray(slice.orientation) &&
            slice.orientation.length === 16 &&
            slice.orientation.every(isFiniteNumber) &&
            typeof slice.nodalLines === "boolean" &&
            ["linear", "geometric"].includes(slice.contourSpacing)
        )
    )
        return "slice must be { origin, orientation, nodalLines, contourSpacing } or null";
    return null;
};

/**
 * `params` as changes to `current`: a `radius` / `alpha` given as a number goes to the draw mode / style the
 * representation ends up in, and a colouring map without a gradient gets the default one.
 */
const toChanges = (params: MapRepresentationParams, current: MapRepresentationData): MapRepresentationChanges => {
    const { radius, alpha, colourByMap, ...rest } = params;
    const changes: MapRepresentationChanges = { ...rest };
    if (radius !== undefined) {
        const mode = drawModeOf({ ...current, ...rest });
        changes.radius = typeof radius === "number" ? { [mode]: radius } : { ...radius };
    }
    if (alpha !== undefined) {
        changes.alpha = typeof alpha === "number" ? { [rest.style ?? current.style]: alpha } : { ...alpha };
    }
    if (colourByMap !== undefined) {
        changes.colourByMap = colourByMap && { ...colourByMap, gradient: colourByMap.gradient ?? defaultColourByMapGradient() };
    }
    return changes;
};

export const makeMapRepresentationApi = (instance: MoorhenInstance): MapRepresentationApi => {
    const getState = () => instance.store.getState();
    const hasMap = (mapUid: string) => getState().maps.some(map => map.uniqueId === mapUid);
    const reject = (reason: string): null => {
        console.warn(`Map representation: ${reason}`);
        return null;
    };
    /** One 2D slice per map for now (its buffers are the map's): whether another of the map's representations is one */
    const otherIsSlice = (mapUid: string, representationUid?: string) =>
        selectMapRepresentationsOfMap(getState(), mapUid).some(other => other.id !== representationUid && other.style === "slice");

    return {
        get(representationUid) {
            return selectMapRepresentation(getState(), representationUid) ?? null;
        },

        getList(mapUid) {
            return selectMapRepresentationsOfMap(getState(), mapUid);
        },

        async create(mapUid, params = {}) {
            const state = getState();
            const map = state.maps.find(item => item.uniqueId === mapUid);
            if (!map) return reject(`no map with unique ID ${mapUid}`);
            const given = givenParams(params);
            const reason = rejection(given, hasMap);
            if (reason) return reject(reason);
            if (given.style === "slice" && otherIsSlice(mapUid)) return reject("another representation of this map is a 2D slice already");

            // A copy of the map's first representation, as the card's "+" makes one of its last; a copy of a 2D slice
            // is a mesh. The defaults for a map that has none yet (before the display driver has seen it).
            const { hiddenWithMap: _hiddenWithMap, ...first } =
                selectMapRepresentationsOfMap(state, mapUid)[0] ??
                createDefaultMapRepresentationData(
                    map,
                    defaultMapStyle(sceneDefaultMapRepresentation(map, state.sceneSettings)),
                    sceneDefaultMapDrawMode(map, state.sceneSettings)
                );
            const base: MapRepresentationData = { ...first, id: guid(), visible: true, style: first.style === "slice" ? "lines" : first.style };
            const record = withChanges(base, toChanges(given, base));
            instance.dispatch(addMapRepresentation(record));
            return record.id;
        },

        async edit(representationUid, params) {
            const current = selectMapRepresentation(getState(), representationUid);
            if (!current) return reject(`no representation with ID ${representationUid}`);
            const given = givenParams(params);
            const reason = rejection(given, hasMap);
            if (reason) return reject(reason);
            if (given.style === "slice" && otherIsSlice(current.mapUid, representationUid))
                return reject("another representation of this map is a 2D slice already");
            instance.dispatch(setMapRepresentation({ id: representationUid, changes: toChanges(given, current) }));
            return representationUid;
        },

        async delete(representationUid) {
            const current = selectMapRepresentation(getState(), representationUid);
            if (!current) return false;
            if (selectMapRepresentationsOfMap(getState(), current.mapUid).length < 2) {
                reject("a map's last representation is not deleted; hide it with edit(id, { visible: false })");
                return false;
            }
            instance.dispatch(removeMapRepresentation(representationUid));
            return true;
        },

        async wizard(mapUid, preset) {
            const state = getState();
            const map = state.maps.find(item => item.uniqueId === mapUid);
            const first = selectMapRepresentationsOfMap(state, mapUid)[0];
            const chosen = MAP_REPRESENTATION_PRESETS.find(item => item.id === preset);
            if (!map || !first || !chosen) {
                reject(!chosen ? `no preset named ${preset}` : `no map with unique ID ${mapUid}`);
                return [];
            }
            // As the card's wizard: the map's load level, or its first representation's for a map that has none
            const records = presetRecords(chosen, first, map, defaultContourLevel(map) || first.contourLevel);
            instance.dispatch(replaceMapRepresentationsOfMaps({ mapUids: [mapUid], records }));
            return records.map(record => record.id);
        },
    };
};
