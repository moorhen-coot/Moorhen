import { createSlice, PayloadAction } from "@reduxjs/toolkit";
import type { ShadowMapQuality } from "../WebGLgComponents/mgWebGLParts/framebuffers";
import { type AnaglyphColours, DEFAULT_ANAGLYPH_COLOURS } from "../WebGLgComponents/anaglyph";
import { slabForZoom } from "../WebGLgComponents/slab";
import { setDefaultMapLitLines, setDefaultMapSurface } from "./mapContourSettingsSlice";

/** Set the fog and / or clip planes from the zoom, as Auto fog and Auto clip do (slabForZoom) */
const execAutoClipFogByZoom = (state: typeof initialState, fog: boolean = true, clip: boolean = true) => {
    const slab = slabForZoom(state.zoom);
    if (fog) {
        state.fogStart = state.fogClipOffset - slab.fogFront;
        state.fogEnd = state.fogClipOffset + slab.fogBack;
    }
    if (clip) {
        state.clipStart = slab.clipFront;
        state.clipEnd = slab.clipBack;
    }
};

/** How a scene draws a molecule it has not seen (loaded while it is shown, or since it was last shown) */
export const DEFAULT_REPRESENTATION_STYLES = [
    "ribbons-and-ligands",
    "ribbons-and-side-chains",
    "site-and-ribbons",
    "CBs",
    "CAs",
    "CRs",
] as const;

export type DefaultRepresentationStyle = (typeof DEFAULT_REPRESENTATION_STYLES)[number];

/**
 * How a scene draws a map it has not seen (loaded while it is shown, or since it was last shown): in one style
 * ("lines" is a mesh), or as one of the map wizard's sets of representations, by its id
 * (utils/Representation/mapRepresentationPresets.ts). A scene has one for crystallographic maps and one for EM
 * maps (utils/Representation/defaultMapRepresentation.ts makes the records). Whether the scene shows such a map at
 * all is another setting (`defaultCrystalMapVisible` / `defaultEMMapVisible`): a map it does not show still has
 * its representations, hidden.
 */
export const DEFAULT_MAP_REPRESENTATIONS = [
    "lines",
    "lit-lines",
    "solid",
    "mesh-and-surface",
    "filled-mesh",
    "density-layers",
    "envelope",
] as const;

export type DefaultMapRepresentation = (typeof DEFAULT_MAP_REPRESENTATIONS)[number];

/**
 * Where a scene draws an EM map it has not seen: "full", the whole map around its centre (an origin lock), or
 * "local", around the view as a crystallographic map is (the map card's "Draw Local Map"). The draw modes of a map
 * representation record (`MapDrawMode`, mapRepresentationData.ts).
 */
export const DEFAULT_EM_MAP_DRAW_MODES = ["full", "local"] as const;

export type DefaultEMMapDrawMode = (typeof DEFAULT_EM_MAP_DRAW_MODES)[number];

export const initialState: {
    origin: [number, number, number];
    zoom: number;
    drawScaleBar: boolean;
    drawCrosshairs: boolean;
    drawAxes: boolean;
    drawEnvBOcc: boolean;
    drawFPS: boolean;
    drawMissingLoops: boolean;
    fogClipOffset: number;
    fogStart: number;
    fogEnd: number;
    clipStart: number;
    clipEnd: number;
    doPerspectiveProjection: boolean;
    useOffScreenBuffers: boolean;
    depthBlurRadius: number;
    /**
     * How many depth-peel layers to resolve transparency with.
     *
     * One per depth of transparent surface that needs separating. A single closed surface wants
     * two - its front and its back - while several contour levels of the same field drawn at
     * once want one per level. Each layer is a further pass over the transparent geometry, so
     * this is a direct trade of cost against how deep the transparency stays correct.
     */
    depthPeelLayers: number;
    /**
     * Whether the opaque scene is drawn once while depth peeling, rather than into every layer.
     *
     * ON BY DEFAULT, AND IT IS THE ANTIALIASING THAT DECIDES IT, NOT THE SPEED
     *
     * The speed is the obvious reason and it is the smaller one. Drawing the opaque scene once
     * rather than into every layer submits 2.6x less geometry - 52 draws and 1290k triangles
     * against 96 and 3337k, on a model with a map contoured around it - and that buys 0.89 ms of
     * a 12.86 ms frame, about 7%. Four full-screen peel layers with blending and depth are
     * fill-bound, so the triangles are nearly free beside them. (If that cost ever needs
     * attacking, the layer *count* is where the time is, not what goes in each layer.)
     *
     * The real reason is that giving the opaque scene a layer of its own is what lets it be drawn
     * multisampled and resolved - see ensureDepthPeelResolveBuffer and msaaOpaque. Without that
     * there is no MSAA anywhere in a peeled frame, and lines fall back on FXAA, which is a poor
     * substitute for coverage on something thin and high-contrast. Switching this off does not
     * merely forfeit 7%, it reverts the fix for lines losing their antialiasing whenever anything
     * in the scene is transparent.
     *
     * WHAT IT COSTS, KNOWINGLY
     *
     * A rim of the background colour wherever opaque geometry sits in *front* of transparent
     * geometry. The multisampled layer is resolved against a background-coloured clear, so a
     * half-covered silhouette pixel blends with the background - and the single resolved depth at
     * that same pixel rejects the transparent surface behind it, so there is nothing else for it
     * to blend with. The information needed to draw that edge correctly is not in the layer, and
     * no change to the clear colour or the blend recovers it: the loss is in the depth rejection.
     * Fixing it properly means coverage-aware compositing, which is a rewrite of the accumulation
     * pass and of how transparency is rejected behind opaque geometry.
     *
     * In practice the arrangement that produces it is uncommon - the everyday case is a model
     * inside a transparent surface or a contoured map, where the transparency is in front and
     * there is no rim.
     *
     * Deliberately not in the persisted preferences: it exists so the two paths can be compared
     * on screen, and a reload should return to the default rather than leaving someone stuck on
     * whichever they last tried.
     */
    peelOpaqueSeparately: boolean;
    /**
     * Draw the main view with WebGPU (components/webMG/MoorhenWebGPUMainView.tsx) where the browser
     * offers it; WebGL still draws what WebGPU does not (the shadow map debug view), and
     * everything where there is no WebGPU. On by default.
     */
    useWebGPU: boolean;
    /** Anaglyph stereo's colours, left eye first (WebGLgComponents/anaglyph.ts): red and green by default. */
    anaglyphColours: AnaglyphColours;
    depthBlurDepth: number;
    lightPosition: [number, number, number, number];
    ambient: [number, number, number, number];
    specular: [number, number, number, number];
    diffuse: [number, number, number, number];
    specularPower: number;
    ssaoBias: number;
    ssaoRadius: number;
    doShadowDepthDebug: boolean;
    doShadow: boolean;
    /**
     * How finely shadows are resolved: "coarse", "nice" or "smooth".
     *
     * Named to match the mesh quality settings rather than quoting a texture size, which is a
     * number nobody outside the renderer should have to reason about. See SHADOW_MAP_TEXELS for
     * what each one costs.
     */
    shadowMapQuality: ShadowMapQuality;
    /** Penumbra radius of soft shadows, in angstrom. 0 is a hard edge. */
    shadowSoftness: number;
    doSSAO: boolean;
    doEdgeDetect: boolean;
    edgeDetectDepthThreshold: number;
    edgeDetectNormalThreshold: number;
    edgeDetectDepthScale: number;
    edgeDetectNormalScale: number;
    /**
     * The pencil look: hatching strokes over the scene, with the background
     * as the paper (WebGPUComponents/pencilStrokes.ts). Drawn by the WebGPU renderer only.
     */
    doPencil: boolean;
    /** How much paper shows between the pencil's strokes and how dark they are: 0 none, 2 the most. */
    pencilStrength: number;
    /** The size of the pencil's strokes, as a multiple of the pattern's own (strokes about 2 pixels wide). */
    pencilStrokeSize: number;
    /**
     * How far the pencil's strokes follow the light: 0 the same everywhere, 1 all the way - few
     * strokes where the surface is lit, more and darker ones where it is not.
     */
    pencilShading: number;
    /**
     * The pencil's strokes laid on the model, so that they turn, move and zoom with it. Off, they
     * are fixed to the screen and the model slides under them.
     */
    pencilOnModel: boolean;
    doSpin: boolean;
    doThreeWayView: boolean;
    multiViewRows: number;
    multiViewColumns: number;
    threeWayViewOrder: string;
    specifyMultiViewRowsColumns: boolean;
    doSideBySideStereo: boolean;
    doMultiView: boolean;
    doCrossEyedStereo: boolean;
    doAnaglyphStereo: boolean;
    defaultBondSmoothness: number;
    /** Auto fog: the fog planes follow the zoom (fogStart, fogEnd are then not part of the scene) */
    autoFog: boolean;
    /** Auto clip: the clip planes follow the zoom (clipStart, clipEnd are then not part of the scene) */
    autoClip: boolean;
    /** Draw fog. Off: no fog; the fog planes (fogStart, fogEnd) are kept for when it is on again */
    doFog: boolean;
    /** Clip the view. Off: nothing clipped; the clip planes (clipStart, clipEnd) are kept for when it is on again */
    doClip: boolean;
    /** How molecules this scene has not seen are drawn (see DEFAULT_REPRESENTATION_STYLES) */
    defaultRepresentationStyle: DefaultRepresentationStyle;
    /** How crystallographic maps this scene has not seen are drawn (see DEFAULT_MAP_REPRESENTATIONS) */
    defaultCrystalMapRepresentation: DefaultMapRepresentation;
    /** How EM maps this scene has not seen are drawn (see DEFAULT_MAP_REPRESENTATIONS) */
    defaultEMMapRepresentation: DefaultMapRepresentation;
    /** Whether EM maps this scene has not seen are drawn whole or around the view (see DEFAULT_EM_MAP_DRAW_MODES) */
    defaultEMMapDrawMode: DefaultEMMapDrawMode;
    /**
     * Whether the scene shows crystallographic maps it has not seen. False: they get their representations as the
     * scene draws them, hidden (a scene for figures, where maps are for model building); the map's eye shows them.
     */
    defaultCrystalMapVisible: boolean;
    /** Whether the scene shows EM maps it has not seen (see defaultCrystalMapVisible) */
    defaultEMMapVisible: boolean;
    clipCap: boolean;
    backgroundColor: [number, number, number, number];
    height: number;
    width: number;
    GlViewportHeight: number;
    GlViewportWidth: number;
    isDark: boolean;
} = {
    origin: [0, 0, 0],
    zoom: 1.0,
    lightPosition: [25.0, 25.0, 50.0, 1.0],
    ambient: [0.2, 0.2, 0.2, 1.0],
    specular: [0.6, 0.6, 0.6, 1.0],
    diffuse: [1.0, 1.0, 1.0, 1.0],
    fogClipOffset: 250,
    fogStart: 250,
    fogEnd: 1250,
    clipStart: 0,
    clipEnd: 1000,
    specularPower: 64.0,
    drawScaleBar: false,
    drawCrosshairs: true,
    drawFPS: false,
    drawMissingLoops: true,
    defaultBondSmoothness: 2,
    drawAxes: false,
    drawEnvBOcc: false,
    doSSAO: false,
    doEdgeDetect: false,
    edgeDetectDepthThreshold: 1.3,
    edgeDetectNormalThreshold: 0.5,
    edgeDetectDepthScale: 2.0,
    edgeDetectNormalScale: 0.0,
    doPencil: false,
    // Judged by eye on the Goodsell look: light, fine strokes that leave the colours their strength
    pencilStrength: 0.6,
    pencilStrokeSize: 0.25,
    pencilShading: 0.6,
    pencilOnModel: true,
    // Judged by eye on a molecular surface, then checked against a ribosome gaussian surface.
    // The radius is in angstroms now that the occlusion test works in eye space, so it means
    // something physical: how far away a neighbouring surface still shades this one. At 2.0 it
    // only caught the gaps between adjacent atoms, which reads as texture rather than depth.
    //
    // Large structures want more than this - the ribosome looks best nearer 10 angstroms and
    // strength 3, because its cavities are correspondingly bigger. A single default cannot suit
    // both, and these are the values that look right on the common case.
    ssaoRadius: 5.0,
    ssaoBias: 1.3,
    autoFog: true,
    autoClip: true,
    doFog: true,
    doClip: true,
    defaultRepresentationStyle: "ribbons-and-ligands",
    // As maps were drawn before a scene could say: a mesh, an EM map whole as a surface. "Model Building" draws
    // EM maps around the view as a mesh and a surface (BUILT_IN_SCENE_PRESETS, userScenesSlice.ts)
    defaultCrystalMapRepresentation: "lines",
    defaultEMMapRepresentation: "solid",
    defaultEMMapDrawMode: "full",
    defaultCrystalMapVisible: true,
    defaultEMMapVisible: true,
    clipCap: true,
    doPerspectiveProjection: false,
    useOffScreenBuffers: false,
    doShadowDepthDebug: false,
    doShadow: false,
    // Shadows as they are switched on: "nice" costs little over "coarse" (SHADOW_MAP_TEXELS), and a
    // slightly soft edge hides what is left of the map's steps
    shadowMapQuality: "nice",
    shadowSoftness: 0.2,
    doSpin: false,
    doThreeWayView: false,
    doSideBySideStereo: false,
    doMultiView: false,
    doCrossEyedStereo: false,
    doAnaglyphStereo: false,
    depthBlurRadius: 3.0,
    depthPeelLayers: 4,
    peelOpaqueSeparately: true,
    useWebGPU: true,
    anaglyphColours: DEFAULT_ANAGLYPH_COLOURS,
    // Where the depth blur starts, in angstroms from the view centre; negative is towards the
    // viewer. Zero puts it on the rotation centre, which is what you are usually looking at.
    // This was a 0 to 1 fraction, so a saved value lands a fraction of an angstrom from centre -
    // near enough to the old "middle" that nothing jumps.
    depthBlurDepth: 0.0,
    height: 0,
    width: 0,
    GlViewportHeight: 0,
    GlViewportWidth: 0,
    isDark: false,
    backgroundColor: [1, 1, 1, 1],
    multiViewRows: 1,
    multiViewColumns: 1,
    threeWayViewOrder: "",
    specifyMultiViewRowsColumns: false,
};

export type SceneSettingsState = typeof initialState;

/**
 * The scene settings that make up the look of a scene: switching scene saves and restores them,
 * and they are the user preferences of each built-in scene ("General.doSSAO",
 * "Model Building.doSSAO"), saved explicitly with the scene's save button. Every other field is
 * not part of scenes, and switching scene leaves it alone: the viewport, camera and app theme, the
 * machine or debug settings kept as global preferences (depthPeelLayers, shadowMapQuality, drawFPS,
 * defaultBondSmoothness...), how the model is drawn everywhere (drawMissingLoops, a global
 * preference too), and the view modes and interaction aids (spin, stereo, multi-view,
 * drawEnvBOcc). Add or remove a setting here to make it part of scenes or not.
 * See src/.roadmaps/scene-preferences.md.
 */
export const PER_SCENE_PREFERENCE_KEYS = [
    "drawCrosshairs",
    "autoFog",
    "autoClip",
    "doFog",
    "doClip",
    "defaultRepresentationStyle",
    "defaultCrystalMapRepresentation",
    "defaultEMMapRepresentation",
    "defaultEMMapDrawMode",
    "defaultCrystalMapVisible",
    "defaultEMMapVisible",
    "clipCap",
    "doPerspectiveProjection",
    "drawAxes",
    "doShadow",
    "useOffScreenBuffers",
    "depthBlurRadius",
    "depthBlurDepth",
    "doSSAO",
    "ssaoRadius",
    "ssaoBias",
    "drawScaleBar",
    "doEdgeDetect",
    "edgeDetectDepthThreshold",
    "edgeDetectNormalThreshold",
    "edgeDetectDepthScale",
    "edgeDetectNormalScale",
    "doPencil",
    "pencilStrength",
    "pencilStrokeSize",
    "pencilShading",
    "pencilOnModel",
    "fogClipOffset",
    "lightPosition",
    "ambient",
    "specular",
    "diffuse",
    "specularPower",
    "backgroundColor",
    "fogStart",
    "fogEnd",
    "clipStart",
    "clipEnd",
] as const satisfies readonly (keyof SceneSettingsState)[];

/** Fog and clip planes: only saved when they are set by hand (Auto fog / Auto clip off), else they follow the zoom */
const FOG_KEYS: readonly string[] = ["fogStart", "fogEnd"];
const CLIP_KEYS: readonly string[] = ["clipStart", "clipEnd"];

/** Whether `key` is a fog or clip plane that follows the zoom in these settings */
const followsZoom = (key: string, autoFog: boolean, autoClip: boolean): boolean =>
    (autoFog && FOG_KEYS.includes(key)) || (autoClip && CLIP_KEYS.includes(key));

export type PerSceneKey = (typeof PER_SCENE_PREFERENCE_KEYS)[number];

/** The value of every per-scene preference of one scene */
export type PerSceneSettings = Pick<SceneSettingsState, PerSceneKey>;

/** The scene settings saved in a scene backup: only the values that differ from the defaults */
export type SceneSettingsSnapshot = Partial<PerSceneSettings>;

/** Whether two values of a scene setting are the same (arrays compared item by item) */
export const isSameSceneSettingValue = (a: unknown, b: unknown): boolean => {
    if (Array.isArray(a) && Array.isArray(b)) {
        return a.length === b.length && a.every((value, i) => value === b[i]);
    }
    return a === b;
};

const copyValue = <T>(value: T): T => (Array.isArray(value) ? ([...value] as T) : value);

/**
 * The per-scene preference values of some scene settings (settings missing from a snapshot take
 * their default). While fog and clipping follow the zoom their planes are not part of the scene, so
 * they take `sceneDefaults`' values: zooming does not make a scene differ from its saved version.
 * @param sceneSettings - The `sceneSettings` state, or a scene snapshot.
 * @param sceneDefaults - The scene's default per-scene values.
 */
export const getPerSceneSettings = (sceneSettings: SceneSettingsSnapshot, sceneDefaults: PerSceneSettings): PerSceneSettings => {
    const autoFog = sceneSettings.autoFog ?? initialState.autoFog;
    const autoClip = sceneSettings.autoClip ?? initialState.autoClip;
    const settings: Record<string, unknown> = {};
    for (const key of PER_SCENE_PREFERENCE_KEYS) {
        if (followsZoom(key, autoFog, autoClip)) {
            settings[key] = copyValue(sceneDefaults[key]);
        } else {
            settings[key] = copyValue(Object.hasOwn(sceneSettings, key) ? sceneSettings[key] : initialState[key]);
        }
    }
    return settings as PerSceneSettings;
};

/** Whether two sets of per-scene preference values are the same */
export const isSamePerSceneSettings = (a: PerSceneSettings, b: PerSceneSettings): boolean =>
    PER_SCENE_PREFERENCE_KEYS.every(key => isSameSceneSettingValue(a[key], b[key]));

/** Whether a value can be stored in `key` (same type as its default), to reject malformed injected scenes or stored preferences */
export const isValidSceneSettingValue = (key: PerSceneKey, value: unknown): boolean => {
    // One of a list: a set of representations that no longer exists must not reach what draws a new map
    if (key === "defaultCrystalMapRepresentation" || key === "defaultEMMapRepresentation") {
        return (DEFAULT_MAP_REPRESENTATIONS as readonly unknown[]).includes(value);
    }
    if (key === "defaultEMMapDrawMode") {
        return (DEFAULT_EM_MAP_DRAW_MODES as readonly unknown[]).includes(value);
    }
    const defaultValue = initialState[key];
    if (Array.isArray(defaultValue)) {
        return Array.isArray(value) && value.length === defaultValue.length && value.every(item => typeof item === typeof defaultValue[0]);
    }
    return typeof value === typeof defaultValue;
};

/**
 * Snapshot the scene settings for a scene preset. Only values that differ from the defaults are
 * kept, so a snapshot stays valid when settings are added to or removed from the store.
 * @param sceneSettings - The current `sceneSettings` state.
 */
export const getSceneSettingsSnapshot = (sceneSettings: SceneSettingsState): SceneSettingsSnapshot => {
    const snapshot: Record<string, unknown> = {};
    for (const key of PER_SCENE_PREFERENCE_KEYS) {
        if (followsZoom(key, sceneSettings.autoFog, sceneSettings.autoClip)) continue;
        const value = sceneSettings[key];
        if (!isSameSceneSettingValue(value, initialState[key])) {
            snapshot[key] = Array.isArray(value) ? [...value] : value;
        }
    }
    return snapshot as SceneSettingsSnapshot;
};

const sceneSettingsSlice = createSlice({
    name: "sceneSettings",
    initialState: initialState,
    reducers: {
        // API
        resetSceneSettings: (state) => {
            // Reset all scene settings, then restore the values that should survive.
            const height = state.height;
            const width = state.width;
            const glViewportHeight = state.GlViewportHeight;
            const glViewportWidth = state.GlViewportWidth;
            const zoom = state.zoom;
            const origin = state.origin;

            Object.assign(state, initialState);

            state.height = height;
            state.width = width;
            state.GlViewportHeight = glViewportHeight;
            state.GlViewportWidth = glViewportWidth;
            state.zoom = zoom;
            state.origin = origin;

            execAutoClipFogByZoom(state);
        },
        // API
        setDrawScaleBar: (state, action: PayloadAction<boolean>) => {
            state.drawScaleBar = action.payload;
        },
        // API
        setDrawEnvBOcc: (state, action: PayloadAction<boolean>) => {
            state.drawEnvBOcc = action.payload;
        },
        // API
        setDrawCrosshairs: (state, action: PayloadAction<boolean>) => {
            state.drawCrosshairs = action.payload;
        },
        // API
        setDrawFPS: (state, action: PayloadAction<boolean>) => {
            state.drawFPS = action.payload;
        },
        // API
        setDrawMissingLoops: (state, action: PayloadAction<boolean>) => {
            state.drawMissingLoops = action.payload;
        },
        // API
        setDefaultBondSmoothness: (state, action: PayloadAction<number>) => {
            // Smoothness is an enum (1 = Coarse, 2 = Nice, 3 = Smooth). Coerce any invalid
            // value (e.g. a stale slider-space value like 50 restored from preferences)
            // to the default 'Nice' so a corrupt stored value can never break rendering.
            state.defaultBondSmoothness = [1, 2, 3].includes(action.payload) ? action.payload : 2;
        },
        // API
        setDrawAxes: (state, action: PayloadAction<boolean>) => {
            state.drawAxes = action.payload;
        },
        // API
        setDoSSAO: (state, action: PayloadAction<boolean>) => {
            state.doSSAO = action.payload;
        },
        // API
        setDoEdgeDetect: (state, action: PayloadAction<boolean>) => {
            state.doEdgeDetect = action.payload;
        },
        // API
        setEdgeDetectDepthThreshold: (state, action: PayloadAction<number>) => {
            state.edgeDetectDepthThreshold = action.payload;
        },
        // API
        setEdgeDetectNormalThreshold: (state, action: PayloadAction<number>) => {
            state.edgeDetectNormalThreshold = action.payload;
        },
        // API
        setEdgeDetectDepthScale: (state, action: PayloadAction<number>) => {
            state.edgeDetectDepthScale = action.payload;
        },
        // API
        setEdgeDetectNormalScale: (state, action: PayloadAction<number>) => {
            state.edgeDetectNormalScale = action.payload;
        },
        // API
        setDoPencil: (state, action: PayloadAction<boolean>) => {
            state.doPencil = action.payload;
        },
        // API
        setPencilStrength: (state, action: PayloadAction<number>) => {
            state.pencilStrength = action.payload;
        },
        // API
        setPencilStrokeSize: (state, action: PayloadAction<number>) => {
            state.pencilStrokeSize = action.payload;
        },
        // API
        setPencilShading: (state, action: PayloadAction<number>) => {
            state.pencilShading = action.payload;
        },
        // API
        setPencilOnModel: (state, action: PayloadAction<boolean>) => {
            state.pencilOnModel = action.payload;
        },
        // API
        setSsaoRadius: (state, action: PayloadAction<number>) => {
            state.ssaoRadius = action.payload;
        },
        // API
        setSsaoBias: (state, action: PayloadAction<number>) => {
            state.ssaoBias = action.payload;
        },
        // API
        /* How molecules the shown scene has not seen are drawn: "ribbons-and-ligands", "CBs"... */
        setDefaultRepresentationStyle: (state, action: PayloadAction<DefaultRepresentationStyle>) => {
            state.defaultRepresentationStyle = action.payload;
        },
        // API
        /* How crystallographic maps the shown scene has not seen are drawn: "lines", "solid", "mesh-and-surface"... */
        setDefaultCrystalMapRepresentation: (state, action: PayloadAction<DefaultMapRepresentation>) => {
            state.defaultCrystalMapRepresentation = action.payload;
        },
        // API
        /* How EM maps the shown scene has not seen are drawn: "lines", "solid", "envelope"... */
        setDefaultEMMapRepresentation: (state, action: PayloadAction<DefaultMapRepresentation>) => {
            state.defaultEMMapRepresentation = action.payload;
        },
        // API
        /* Where EM maps the shown scene has not seen are drawn: "full" (the whole map, around its centre) or
        "local" (around the view) */
        setDefaultEMMapDrawMode: (state, action: PayloadAction<DefaultEMMapDrawMode>) => {
            state.defaultEMMapDrawMode = action.payload;
        },
        // API
        /* Whether the shown scene shows crystallographic maps it has not seen. False: they are loaded hidden, with
        the representations the scene gives them */
        setDefaultCrystalMapVisible: (state, action: PayloadAction<boolean>) => {
            state.defaultCrystalMapVisible = action.payload;
        },
        // API
        /* Whether the shown scene shows EM maps it has not seen. False: they are loaded hidden, with the
        representations the scene gives them */
        setDefaultEMMapVisible: (state, action: PayloadAction<boolean>) => {
            state.defaultEMMapVisible = action.payload;
        },
        // API
        /* Turn fog on or off, keeping its planes */
        setDoFog: (state, action: PayloadAction<boolean>) => {
            state.doFog = action.payload;
        },
        // API
        /* Turn clipping on or off, keeping its planes */
        setDoClip: (state, action: PayloadAction<boolean>) => {
            state.doClip = action.payload;
        },
        // API
        /* Auto fog: the fog planes follow the zoom */
        setAutoFog: (state, action: PayloadAction<boolean>) => {
            state.autoFog = action.payload;
        },
        // API
        /* Auto clip: the clip planes follow the zoom */
        setAutoClip: (state, action: PayloadAction<boolean>) => {
            state.autoClip = action.payload;
        },
        // API
        setClipCap: (state, action: PayloadAction<boolean>) => {
            state.clipCap = action.payload;
        },
        // API
        setDoPerspectiveProjection: (state, action: PayloadAction<boolean>) => {
            state.doPerspectiveProjection = action.payload;
        },
        // API
        /* Move the eye towards or away from the view centre, in angstroms. This is what sets how
           strongly a perspective view converges: close in, the far side of a molecule shrinks
           markedly; far off, the view approaches orthographic. The framing stays put, because the
           projection's scale is derived from the same distance, so this is a dolly zoom rather
           than a zoom. Fog moves with the eye so that it stays where it was on the molecule.
           Clip needs no adjustment, being measured from the centre already. No effect under
           orthographic projection. */
        setPerspectiveEyeDistance: (state, action: PayloadAction<number>) => {
            const delta = action.payload - state.fogClipOffset;
            state.fogClipOffset = action.payload;
            state.fogStart += delta;
            state.fogEnd += delta;
        },
        // API
        setUseOffScreenBuffers: (state, action: PayloadAction<boolean>) => {
            state.useOffScreenBuffers = action.payload;
        },
        // API
        setDoShadowDepthDebug: (state, action: PayloadAction<boolean>) => {
            state.doShadowDepthDebug = action.payload;
        },
        // API
        setDoShadow: (state, action: PayloadAction<boolean>) => {
            state.doShadow = action.payload;
        },
        // API
        setShadowMapQuality: (state, action: PayloadAction<ShadowMapQuality>) => {
            state.shadowMapQuality = action.payload;
        },
        // API
        setShadowSoftness: (state, action: PayloadAction<number>) => {
            state.shadowSoftness = action.payload;
        },
        // API
        setDoSpin: (state, action: PayloadAction<boolean>) => {
            state.doSpin = action.payload;
        },
        // API
        setDoAnaglyphStereo: (state, action: PayloadAction<boolean>) => {
            state.doAnaglyphStereo = action.payload;
        },
        // API
        setDoCrossEyedStereo: (state, action: PayloadAction<boolean>) => {
            state.doCrossEyedStereo = action.payload;
        },
        // API
        setDoSideBySideStereo: (state, action: PayloadAction<boolean>) => {
            state.doSideBySideStereo = action.payload;
        },
        // API
        setDoMultiView: (state, action: PayloadAction<boolean>) => {
            state.doMultiView = action.payload;
        },
        // API
        setDoThreeWayView: (state, action: PayloadAction<boolean>) => {
            state.doThreeWayView = action.payload;
        },
        // API
        setSpecifyMultiViewRowsColumns: (state, action: PayloadAction<boolean>) => {
            state.specifyMultiViewRowsColumns = action.payload;
        },
        // API
        setMultiViewRows: (state, action: PayloadAction<number>) => {
            state.multiViewRows = action.payload;
        },
        // API
        setMultiViewColumns: (state, action: PayloadAction<number>) => {
            state.multiViewColumns = action.payload;
        },
        // API
        setThreeWayViewOrder: (state, action: PayloadAction<string>) => {
            state.threeWayViewOrder = action.payload;
        },
        // API
        setDepthBlurRadius: (state, action: PayloadAction<number>) => {
            state.depthBlurRadius = action.payload;
        },
        // API
        setDepthPeelLayers: (state, action: PayloadAction<number>) => {
            state.depthPeelLayers = action.payload;
        },
        // API
        setPeelOpaqueSeparately: (state, action: PayloadAction<boolean>) => {
            state.peelOpaqueSeparately = action.payload;
        },
        // API
        setUseWebGPU: (state, action: PayloadAction<boolean>) => {
            state.useWebGPU = action.payload;
        },
        // API
        setAnaglyphColours: (state, action: PayloadAction<AnaglyphColours>) => {
            state.anaglyphColours = action.payload;
        },
        // API
        setDepthBlurDepth: (state, action: PayloadAction<number>) => {
            state.depthBlurDepth = action.payload;
        },
        // API
        setBackgroundColor: (state, action: PayloadAction<[number, number, number, number]>) => {
            state.backgroundColor = action.payload;
        },
        // API
        setHeight: (state, action: PayloadAction<number>) => {
            state.height = action.payload;
        },
        // API
        setWidth: (state, action: PayloadAction<number>) => {
            state.width = action.payload;
        },
        // API
        setGlViewportHeight: (state, action: PayloadAction<number>) => {
            state.GlViewportHeight = action.payload;
        },
        // API
        setGlViewportWidth: (state, action: PayloadAction<number>) => {
            state.GlViewportWidth = action.payload;
        },
        // API
        setIsDark: (state, action: PayloadAction<boolean>) => {
            state.isDark = action.payload;
        },
        // API 
        setLightPosition: (state, action: PayloadAction<[number, number, number, number]>) => {
            state.lightPosition = action.payload;
        },
        // API 
        setAmbient: (state, action: PayloadAction<[number, number, number, number]>) => {
            state.ambient = action.payload;
        },
        // API 
        setSpecular: (state, action: PayloadAction<[number, number, number, number]>) => {
            state.specular = action.payload;
        },
        // API 
        setDiffuse: (state, action: PayloadAction<[number, number, number, number]>) => {
            state.diffuse = action.payload;
        },
        // API 
        setSpecularPower: (state, action: PayloadAction<number>) => {
            state.specularPower = action.payload;
        },
        // API 
        setFogClipOffset: (state, action: PayloadAction<number>) => {
            state.fogClipOffset = action.payload;
        },
        // API 
        setFogStart: (state, action: PayloadAction<number>) => {
            state.fogStart = action.payload;
        },
        // API 
        setFogEnd: (state, action: PayloadAction<number>) => {
            state.fogEnd = action.payload;
        },
        // API
        setClipStart: (state, action: PayloadAction<number>) => {
            state.clipStart = action.payload;
        },
        // API
        setClipEnd: (state, action: PayloadAction<number>) => {
            state.clipEnd = action.payload;
        },
        /**
         * Clip and fog together, in one update: the camera's slab echoed back (mgWebGL.echoSlabToStore). One at a
         * time, each update re-renders and MoorhenWebMG's slab effects write the half-updated slab back to the camera,
         * which echoes again, nested: a scene switch, which changes all four, looped until React gave up.
         */
        setClipAndFog: (state, action: PayloadAction<SlabChanges>) => {
            Object.assign(state, action.payload);
        },
        // API
        /* Set the origin of the scene to the provided coordinates.
        @param value [number, number, number] X, Y, Z coordinates */
        setOrigin: (state, action: PayloadAction<[number, number, number]>) => {
            state.origin = action.payload;
        },
        // API
        /*@param zoom level 1 = 22A
         or A/22 */
        setZoom: (state, action: PayloadAction<number>) => {
            state.zoom = action.payload;
        },
        /* Set the planes that follow the zoom (Auto fog, Auto clip) from the current zoom */
        autoClipFogByZoom: (state) => {
            execAutoClipFogByZoom(state, state.autoFog, state.autoClip);
        },
        /* Apply a scene preset snapshot (see getSceneSettingsSnapshot). Settings missing from the
        snapshot go back to their default, unknown or malformed entries are ignored, and the
        viewport, camera and theme are left untouched. Fog and clipping are recomputed from the
        zoom where the snapshot has Auto fog / Auto clip on. */
        applySceneSettingsSnapshot: (state, action: PayloadAction<SceneSettingsSnapshot>) => {
            const snapshot = action.payload ?? {};
            const target = state as Record<PerSceneKey, unknown>;
            for (const key of PER_SCENE_PREFERENCE_KEYS) {
                const value = snapshot[key];
                const useSaved = Object.hasOwn(snapshot, key) && isValidSceneSettingValue(key, value);
                const newValue = useSaved ? value : initialState[key];
                // Leave unchanged values alone: a new array reference would re-trigger renderer effects
                if (isSameSceneSettingValue(target[key], newValue)) continue;
                target[key] = Array.isArray(newValue) ? [...newValue] : newValue;
            }
            if (state.autoFog || state.autoClip) execAutoClipFogByZoom(state, state.autoFog, state.autoClip);
        },

    },
    extraReducers: builder => {
        // The two switches maps had before a scene had a default for them ("lit lines by default", "surface by
        // default"; EM maps were surfaces whatever they said): they set the shown scene's default for
        // crystallographic maps, and turning one off goes back to a mesh if its style is the default
        builder.addCase(setDefaultMapLitLines, (state, action) => {
            if (action.payload) state.defaultCrystalMapRepresentation = "lit-lines";
            else if (state.defaultCrystalMapRepresentation === "lit-lines") state.defaultCrystalMapRepresentation = "lines";
        });
        builder.addCase(setDefaultMapSurface, (state, action) => {
            if (action.payload) state.defaultCrystalMapRepresentation = "solid";
            else if (state.defaultCrystalMapRepresentation === "solid") state.defaultCrystalMapRepresentation = "lines";
        });
    },
});

/** Some of the slab's four values, as the store keeps them (setClipAndFog) */
export type SlabChanges = { clipStart?: number; clipEnd?: number; fogStart?: number; fogEnd?: number };

export const {
    setOrigin,
    setDrawCrosshairs,
    setDrawScaleBar,
    setDrawFPS,
    setDrawMissingLoops,
    setDefaultBondSmoothness,
    setDoSSAO,
    setSsaoRadius,
    setSsaoBias,
    setAutoFog,
    setAutoClip,
    setDoFog,
    setDoClip,
    setDefaultRepresentationStyle,
    setDefaultCrystalMapRepresentation,
    setDefaultEMMapRepresentation,
    setDefaultEMMapDrawMode,
    setDefaultCrystalMapVisible,
    setDefaultEMMapVisible,
    setClipCap,
    resetSceneSettings,
    setEdgeDetectNormalScale,
    setDoPencil,
    setPencilStrength,
    setPencilStrokeSize,
    setPencilShading,
    setPencilOnModel,
    setUseOffScreenBuffers,
    setDoShadowDepthDebug,
    setDoShadow,
    setShadowMapQuality,
    setShadowSoftness,
    setDoSpin,
    setDepthBlurRadius,
    setDepthPeelLayers,
    setPeelOpaqueSeparately,
    setUseWebGPU,
    setAnaglyphColours,
    setBackgroundColor,
    setDepthBlurDepth,
    setDrawAxes,
    setDoPerspectiveProjection,
    setPerspectiveEyeDistance,
    setHeight,
    setWidth,
    setGlViewportHeight,
    setGlViewportWidth,
    setIsDark,
    setEdgeDetectDepthScale,
    setDoEdgeDetect,
    setEdgeDetectDepthThreshold,
    setEdgeDetectNormalThreshold,
    setDrawEnvBOcc,
    setDoAnaglyphStereo,
    setDoCrossEyedStereo,
    setDoSideBySideStereo,
    setDoThreeWayView,
    setDoMultiView,
    setMultiViewRows,
    setMultiViewColumns,
    setSpecifyMultiViewRowsColumns,
    setThreeWayViewOrder,
    setLightPosition,
    setAmbient,
    setSpecular,
    setDiffuse,
    setSpecularPower,
    setFogClipOffset,
    setFogStart,
    setFogEnd,
    setClipStart,
    setClipEnd,
    setClipAndFog,
    setZoom,
    autoClipFogByZoom,
    applySceneSettingsSnapshot,
} = sceneSettingsSlice.actions;

export default sceneSettingsSlice.reducer;
