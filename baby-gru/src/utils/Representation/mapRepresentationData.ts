/**
 * Map representation records: the plain, serialisable part of a map's display, kept in the store
 * (`mapRepresentations` slice), saved in scenes and sessions. Drawn by `MapRepresentation` (MapRepresentation.ts).
 * See .roadmaps/map-display.md.
 */
import type { MapStyle } from "../../store/mapContourSettingsSlice";
import { type GradientColourTable, gradientPresets } from "../../components/inputs/MoorhenGradientPicker/gradientPresets";
import type { MapSlicePlacement, SliceContourSpacing } from "../mapSlice/mapSlice";
import type { MoorhenMap } from "../MoorhenMap";
import { guid } from "../utils";
import type { ColourShift } from "./colourShift";

/**
 * Where a map's 2D slice is and how it is contoured (the "slice" style, MoorhenMap.drawMapSlice). Kept when the map is
 * drawn another way, so that going back to the slice finds it where it was.
 */
export type MapSliceSettings = MapSlicePlacement & {
    /** Show the zero contour between a difference map's positive and negative ones */
    nodalLines: boolean;
    /** Equal steps ("linear") or each double the last ("geometric") */
    contourSpacing: SliceContourSpacing;
};

/** Some of a slice's settings, to change them (`setMapRepresentationSlice`) */
export type MapSliceChanges = Partial<MapSliceSettings>;

/** "slice" draws a contoured 2D slice (MoorhenMap.drawMapSlice), the others a 3D contour */
export type { MapStyle };
/** "full": draw the whole map around a fixed centre (origin lock, offered for EM maps); "local": follow the view */
export type MapDrawMode = "local" | "full";
/** 0-1 */
export type MapColour = { r: number; g: number; b: number };
export type Vec3 = [number, number, number];

export type MapRepresentationData = {
    id: string;
    mapUid: string;
    visible: boolean;
    /** Difference maps are drawn at ±level */
    contourLevel: number;
    /** One radius per draw mode, the one used is `radius[drawModeOf(data)]` */
    radius: Record<MapDrawMode, number>;
    style: MapStyle;
    /** One opacity per style, the one used is `alpha[data.style]` */
    alpha: Record<MapStyle, number>;
    /** null: the map's default colour. `colour` for maps, `positiveColour` / `negativeColour` for difference maps */
    colour: MapColour | null;
    positiveColour: MapColour | null;
    negativeColour: MapColour | null;
    /**
     * Drawn in the colours above made lighter and turned in hue (colourShift.ts, `drawnColours`), null: as they are.
     * Set by the map wizard's presets (a surface lighter than its mesh); the card's colour changes the colours above and
     * keeps it, a colour picked on the representation's own chip replaces it.
     */
    colourShift: ColourShift | null;
    /**
     * Colour the contour by the values of another map, from `min` to `max` along `gradient` (as the gradient picker
     * gives it: stops 0-1, colours 0-255). `colour` is then unused.
     */
    colourByMap: { mapUid: string; min: number; max: number; gradient: GradientColourTable } | null;
    /** Draw around a fixed centre (world coordinates, as given to Coot) instead of the view origin */
    originLock: { centre: Vec3 } | null;
    /**
     * While unlocked: the centre it was locked at before (kept by the store slice), where locking again draws
     * (`originLockFor`). Absent while locked, and if it was never locked.
     */
    unlockedCentre?: Vec3;
    /** The 2D slice, null until the map is first drawn as one (then through the centre of the view) */
    slice: MapSliceSettings | null;
    /**
     * Thicken the surface where it is seen edge-on, as looking along a shell would (viewDependentTransparency.ts).
     * Only shows while it is transparent; kept whatever the opacity, so lowering it again finds it as left.
     */
    viewDependentTransparency: boolean;
    /**
     * Shown when its map was hidden as a whole (`setMapVisible`): shown again when the map is. Absent otherwise.
     */
    hiddenWithMap?: boolean;
    /**
     * How solid a movie has it, 0-1, on top of its opacity; absent: as solid as its opacity makes it. What a movie
     * keyframe fades (movieCompile.ts): a uniform on the buffers, so nothing is contoured or painted again. A
     * representation at 0 is contoured and not seen, ready to fade in. The record holds what a scene was left with;
     * while a movie plays the fade is on the `MapRepresentation` only (`setFade`), the store is not written per frame.
     */
    fade?: number;
};

/** Fields that can be changed; `radius` and `alpha` can be given for some draw modes / styles only */
export type MapRepresentationChanges = Partial<Omit<MapRepresentationData, "id" | "mapUid" | "radius" | "alpha">> & {
    radius?: Partial<Record<MapDrawMode, number>>;
    alpha?: Partial<Record<MapStyle, number>>;
};

/**
 * A new map's display, set on the map before it is added (`MoorhenMap.initialDisplay`) and applied over the defaults
 * when its first record is made: by session loading, MTZ loading, the menu items that make a map from another.
 * `currentRadius` / `currentAlpha`: the radius of the draw mode / the opacity of the style the map ends up in.
 */
export type MapInitialDisplay = MapRepresentationChanges & { currentRadius?: number; currentAlpha?: number };

export const drawModeOf = (data: MapRepresentationData): MapDrawMode => (data.originLock ? "full" : "local");

/**
 * Whether the view has left what a representation draws. Only one drawn around a fixed centre (origin lock) can be
 * left: one that follows the view is always drawn where the view is.
 * @param sceneOrigin - The view as the store holds it (`sceneSettings.origin`: negated world coordinates)
 * @param margin - Å inside the radius that already count as outside
 */
export const isViewOutside = (record: MapRepresentationData, sceneOrigin: readonly number[], margin: number = 0): boolean => {
    if (!record.originLock) {
        return false;
    }
    const distance = Math.hypot(...record.originLock.centre.map((coord, i) => coord + sceneOrigin[i]));
    return distance > currentRadius(record) - margin;
};

/**
 * The origin lock to give a representation when it is locked ("Draw full map"): around the centre it had when it was
 * last unlocked, else the map's own centre for the maps drawn whole (EM maps, cubes), else the view.
 * @param sceneOrigin - The view as the store holds it (`sceneSettings.origin`: negated world coordinates)
 */
export const originLockFor = (
    record: Pick<MapRepresentationData, "unlockedCentre"> | undefined,
    map: Pick<MoorhenMap, "isEM" | "isCube" | "mapCentre" | "cellCentre">,
    sceneOrigin: readonly number[]
): { centre: Vec3 } => {
    if (record?.unlockedCentre) {
        return { centre: [...record.unlockedCentre] };
    }
    // mapCentre / cellCentre are scene origins too (negated world coordinates)
    const ownCentre = map.isEM || map.isCube ? (map.mapCentre ?? map.cellCentre) : null;
    const [x, y, z] = ownCentre ?? sceneOrigin;
    return { centre: [-x, -y, -z] };
};
/**
 * What a record draws, as a string: two records with the same one draw the same thing, whatever their ids, whether
 * they are shown and how faded. Only the radius and opacity in use count, not those kept for the other draw mode and
 * styles. How a movie finds that two keyframes show the same map representation (movieCompile.ts).
 */
export const mapDrawnKey = (data: MapRepresentationData): string =>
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

export const currentRadius = (data: MapRepresentationData): number => data.radius[drawModeOf(data)];
export const currentAlpha = (data: MapRepresentationData): number => data.alpha[data.style] ?? 1;

/** The gradient a map coloured by another map gets unless told otherwise (a copy: the store freezes its state) */
export const defaultColourByMapGradient = (): GradientColourTable => JSON.parse(JSON.stringify(gradientPresets["Pool Party"]));

/** The radius an EM map is drawn at around the view ("Draw Local Map"), until changed */
export const EM_LOCAL_RADIUS = 30;

/**
 * The level a map is contoured at when it is loaded: 1 rms for an X-ray map (3 for a difference map), the suggested
 * level for an EM map (from its histogram; 5 rms for a difference map), the level a cube file gives. Worked out again
 * at every load, sessions included (the level a session saved goes into the record, not into the map), so it stays the
 * same for a map: the map wizard's unit.
 */
export const defaultContourLevel = (
    map: Pick<MoorhenMap, "isCube" | "isEM" | "isDifference" | "mapRmsd" | "suggestedContourLevel">
): number => {
    if (map.isCube) {
        // A cube says what level to contour at, in the field's own units (Psi4 writes the range covering 85% of the
        // density). Signed cube fields are flagged as difference maps, hence before the isDifference tests.
        return map.suggestedContourLevel;
    }
    if (map.isEM) {
        return map.isDifference ? 5 * map.mapRmsd : map.suggestedContourLevel;
    }
    return map.isDifference ? 3 * map.mapRmsd : map.mapRmsd;
};

/**
 * One record at a map's defaults: its load level, radius and colours, in the style given.
 * What a new map is drawn as comes from the scene shown, and can be several of these (defaultMapRepresentation.ts).
 * @param emDrawMode - An EM map is drawn whole around its centre ("full": an origin lock, when the centre is known)
 *     or around the view ("local"). Other maps are drawn around the view.
 */
export const createDefaultMapRepresentationData = (
    map: MoorhenMap,
    style: MapStyle,
    emDrawMode: MapDrawMode = "full"
): MapRepresentationData => {
    // The 1.2 is headroom so a map does not stop just past the edge of the view. A cube's suggested radius is a
    // hard limit instead (the cell repeats beyond it), so it is taken as given.
    const suggested = map.isCube ? map.suggestedRadius || 5 : map.suggestedRadius ? map.suggestedRadius * 1.2 : 15;
    // An EM map's suggested radius covers the whole map (its bounding sphere), drawn around its centre ("full");
    // around the view ("local") it is drawn small. Without a suggested radius, enough to cover the whole cell from
    // its centre (same as the map card's slider maximum)
    let localRadius = suggested;
    let fullRadius = suggested;
    if (map.isEM) {
        localRadius = EM_LOCAL_RADIUS;
        if (!map.suggestedRadius && map.headerInfo?.cell.a) {
            fullRadius = Math.ceil((map.headerInfo.cell.a * 1.732) / 2);
        }
    }
    const contourLevel = defaultContourLevel(map);
    const centre = map.mapCentre ?? map.cellCentre;
    return {
        id: guid(),
        mapUid: map.uniqueId,
        visible: map.showOnLoad,
        contourLevel,
        radius: { local: localRadius, full: fullRadius },
        style,
        alpha: { lines: 1, "lit-lines": 1, solid: 1, slice: 1 },
        // The map's own default colours, kept in the record: a map's default depends on the maps loaded before it
        // (MoorhenMap.setDefaultColour), so it would change over a save and reload, or between scenes
        colour: map.defaultMapColour ? { ...map.defaultMapColour } : null,
        positiveColour: map.defaultPositiveMapColour ? { ...map.defaultPositiveMapColour } : null,
        negativeColour: map.defaultNegativeMapColour ? { ...map.defaultNegativeMapColour } : null,
        colourShift: null,
        colourByMap: null,
        // mapCentre / cellCentre are scene origins (negated world coordinates)
        originLock: map.isEM && emDrawMode === "full" && centre ? { centre: centre.map(coord => -coord) as Vec3 } : null,
        slice: null,
        viewDependentTransparency: false,
    };
};

/** A record with changes applied (a new object; `radius` and `alpha` merged per draw mode / style) */
export const withChanges = (data: MapRepresentationData, changes: MapInitialDisplay): MapRepresentationData => {
    const { radius, alpha, currentRadius: radiusNow, currentAlpha: alphaNow, ...rest } = changes;
    const next: MapRepresentationData = { ...data, ...rest, radius: { ...data.radius, ...radius }, alpha: { ...data.alpha, ...alpha } };
    if (radiusNow) {
        next.radius[drawModeOf(next)] = radiusNow;
    }
    if (alphaNow !== undefined) {
        next.alpha[next.style] = alphaNow;
    }
    return next;
};

/**
 * What a map made from another (sharpened, masked, flipped...) takes of its display: level, radius, style, opacity,
 * and whether it is drawn whole or around the view (where it is locked: both are on the same grid)
 */
export const displayToCopy = (data: MapRepresentationData | undefined): MapInitialDisplay =>
    data
        ? {
              contourLevel: data.contourLevel,
              radius: { ...data.radius },
              style: data.style,
              alpha: { ...data.alpha },
              originLock: data.originLock ? { centre: [...data.originLock.centre] } : null,
          }
        : {};
