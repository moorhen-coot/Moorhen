import type { ColourRuleData } from "../utils/MoorhenColourRule";
import type { RepresentationBackup } from "../utils/Representation/RepresentationBuilder";
import type { MapRepresentationData } from "../utils/Representation/mapRepresentationData";
import { completeRepresentationBackup } from "../utils/Representation/representationBackupDefaults";
import type { MoorhenAnnotation } from "./annotationsSlice";
import type { SceneSettingsSnapshot } from "./sceneSettingsSlice";
import type { ThreeDObject } from "./threeDObjectsSlice";
import type { UserScene } from "./userScenesSlice";
import type { MoorhenVector } from "./vectorsSlice";

/** Version of the scene data format saved in session files ({@link UserSceneState}) */
export const USER_SCENE_FORMAT_VERSION = 1;

export type SceneCamera = { origin: [number, number, number]; zoom: number; quat: number[] };

/**
 * What a scene sets on each molecule (by uid) for all its representations that use the molecule's
 * defaults. `colourRules` null: Coot's default colours. A molecule missing from the section (loaded
 * after the scene was saved, or an older file) keeps its current defaults.
 */
export type MoleculeDefaults = { [moleculeUniqueId: string]: { colourRules: ColourRuleData[] | null } };

export type SceneSections = {
    representations: { moleculeUniqueId: string; params: RepresentationBackup }[];
    /** Scene settings that differ from the defaults (lighting, background, effects...) */
    sceneSettings: SceneSettingsSnapshot;
    /** Absent in scenes saved before it existed */
    moleculeDefaults?: MoleculeDefaults;
    /** The vectors (arrows, distances...) the scene shows. Absent (older scene): the shown ones are kept */
    vectors?: MoorhenVector[];
    /** The 3D shapes the scene shows. Absent (older scene): the shown ones are kept */
    threeDObjects?: ThreeDObject[];
    /** The 3D text annotations the scene shows. Absent (older scene): the shown ones are kept */
    annotations?: MoorhenAnnotation[];
    /**
     * How the scene shows each map: the map representation records (map-display.md) of the maps in `objects.maps`.
     * Absent (older scene): the shown ones are kept. A map loaded after the scene was saved keeps its own.
     */
    maps?: MapRepresentationData[];
    /** Sections this version does not know (read from a newer file): saved back unchanged */
    [section: string]: unknown;
};

/**
 * What a scene or snapshot shows, laid out as in session files. The content lives in named
 * sections so new kinds of data (maps, colour rules, vectors...) can be added without changing the
 * format: a section that is missing (older file) falls back to its default, and an unknown one
 * (newer file) is kept as is.
 */
export type SceneContent = {
    /** Snapshots only: the camera when the snapshot was taken */
    camera?: SceneCamera;
    /**
     * The molecules present when the scene was saved (uid: name), so molecules loaded later can be
     * told apart, and missing ones can be reported by name
     */
    objects: {
        molecules: { [uniqueId: string]: string };
        /** The maps present when the scene was saved (uid: name). Absent in scenes saved before maps were in scenes */
        maps?: { [uniqueId: string]: string };
    };
    sections: SceneSections;
};

/** A scene or snapshot as saved in a session file */
export type UserSceneFileEntry = {
    id: string;
    name: string;
    camera?: SceneCamera;
    objects?: { molecules?: { [uniqueId: string]: string }; maps?: { [uniqueId: string]: string } };
    /** Absent for a scene that was never shown, which starts as a copy of the current scene */
    sections?: Partial<SceneSections>;
};

/** All the scenes and snapshots, as saved in session files (`sceneData`) */
export type UserSceneState = {
    formatVersion: number;
    selectedScene: string;
    scenes: UserSceneFileEntry[];
    snapshots: UserSceneFileEntry[];
};

const isObject = (value: unknown): value is Record<string, unknown> => typeof value === "object" && value !== null && !Array.isArray(value);

/**
 * Fields of a representation backup or colour rule that identify it or say how much of it is seen
 * (shown or hidden, faded by a movie), rather than what it draws
 */
const NOT_DRAWN_FIELDS = ["uniqueId", "parentRepresentationUniqueId", "parentMoleculeMolNo", "visible", "interfaceVisible", "fade"];

/** `value` without the fields in `without`, at any depth, and with the fields of every object in one fixed order */
const inFixedOrder = (value: unknown, without: string[]): unknown => {
    if (Array.isArray(value)) return value.map(item => inFixedOrder(item, without));
    if (!isObject(value)) return value;
    return Object.fromEntries(
        Object.keys(value)
            .filter(key => !without.includes(key))
            .sort()
            .map(key => [key, inFixedOrder(value[key], without)])
    );
};

/**
 * `value` as JSON without the fields that do not change what is drawn: equal strings draw the same. The order
 * its fields were written in does not count (a field added to a format since a file was written lands elsewhere
 * in what is read from that file than in what is made now).
 * @param alsoWithout - More fields to leave out
 */
export const drawnJson = (value: unknown, alsoWithout: string[] = []) =>
    JSON.stringify(inFixedOrder(value, [...NOT_DRAWN_FIELDS, ...alsoWithout]));

/**
 * What a representation draws: two representations with the same key are identical except for
 * their ids, visibility and fade, so one can stand in for the other without being rebuilt. A field
 * `params` was written without (by a Moorhen older than the field) counts as its default, which is what
 * a representation built from `params` has.
 * @param defaultColourRules - The molecule's default colour rules, which a representation using
 * them is drawn with.
 */
export const drawnKey = (moleculeUniqueId: string, params: RepresentationBackup, defaultColourRules: ColourRuleData[] | null): string =>
    `${moleculeUniqueId} ${drawnJson(completeRepresentationBackup(params))} ${params.useDefaultColours ? drawnJson(defaultColourRules) : ""}`;

/**
 * How see-through a representation is, apart from a movie's fade: its own opacity and whether it thickens edge-on.
 * Neither needs anything built to change (`setNonCustomOpacity`, `setViewDependentTransparency`).
 */
const OPACITY_FIELDS = ["nonCustomOpacity", "viewDependentTransparency"];

/**
 * What a representation draws, whatever its opacity: two representations with the same key are the same geometry
 * in the same colours, and one becomes the other by setting its opacity - nothing is rebuilt. `drawnKey` without
 * the opacity.
 */
export const drawnShapeKey = (
    moleculeUniqueId: string,
    params: RepresentationBackup,
    defaultColourRules: ColourRuleData[] | null
): string => {
    const shape = drawnJson(completeRepresentationBackup(params), OPACITY_FIELDS);
    return `${moleculeUniqueId} ${shape} ${params.useDefaultColours ? drawnJson(defaultColourRules) : ""}`;
};

/** Below this a representation is see-through (as MoleculeRepresentation.setNonCustomOpacity has it) */
const SEE_THROUGH_BELOW = 0.99;

/** A representation's own opacity, 0-1: solid when it says nothing */
export const ownOpacity = (params: Pick<RepresentationBackup, "nonCustomOpacity">): number =>
    typeof params.nonCustomOpacity === "number" ? Math.max(0, Math.min(1, params.nonCustomOpacity)) : 1;

/**
 * Whether a representation thickens edge-on, where that shows: null for a solid one, on which the setting does
 * nothing.
 */
export const edgeOnThickening = (params: Pick<RepresentationBackup, "nonCustomOpacity" | "viewDependentTransparency">): boolean | null =>
    ownOpacity(params) < SEE_THROUGH_BELOW ? !!params.viewDependentTransparency : null;

const isNumberArray = (value: unknown, length: number): value is number[] =>
    Array.isArray(value) && value.length === length && value.every(item => typeof item === "number");

/**
 * No saved representations: every molecule gets the scene's default style when it is shown, and every map its
 * default representation (a maps section with no map in it; without the section the scene would say nothing of maps
 * and keep the shown ones, as one saved before maps were in scenes)
 */
export const emptyContent = (sceneSettings: SceneSettingsSnapshot): SceneContent => ({
    objects: { molecules: {}, maps: {} },
    sections: { representations: [], maps: [], sceneSettings },
});

export const toFileEntry = ({ id, name, content }: UserScene): UserSceneFileEntry => ({ id, name, ...content });

/** Keep the objects of a list that have a unique id (vectors, 3D shapes) */
const readIdentified = (value: unknown): Record<string, unknown>[] =>
    Array.isArray(value) ? value.filter(item => isObject(item) && typeof item.uniqueId === "string") : [];

/** Whether a value has what ColourRule.initFromDataObject reads, so applying it cannot fail mid-switch */
const isColourRuleData = (rule: unknown): boolean =>
    isObject(rule) &&
    typeof rule.ruleType === "string" &&
    typeof rule.cid === "string" &&
    typeof rule.color === "string" &&
    (rule.isMultiColourRule !== true || (Array.isArray(rule.args) && typeof rule.args[0] === "string"));

/** Keep the molecules whose colour rules are a list of valid rules, or null */
const readMoleculeDefaults = (value: unknown): MoleculeDefaults =>
    isObject(value)
        ? (Object.fromEntries(
              Object.entries(value).filter(
                  ([, defaults]) =>
                      isObject(defaults) &&
                      (defaults.colourRules === null ||
                          (Array.isArray(defaults.colourRules) && defaults.colourRules.every(isColourRuleData)))
              )
          ) as MoleculeDefaults)
        : {};

const isNumberRecord = (value: unknown): value is Record<string, number> =>
    isObject(value) && Object.values(value).every(item => typeof item === "number");

const isColour = (value: unknown) => value === null || (isObject(value) && ["r", "g", "b"].every(key => typeof value[key] === "number"));

const MAP_STYLES: readonly string[] = ["lines", "lit-lines", "solid", "slice"] satisfies MapRepresentationData["style"][];

/**
 * Keep the map records that can be drawn: an id, a map uid, a level, a known style, both radii (local and full) as
 * numbers, opacities as numbers. Fields added after the file was written (or missing, or malformed) get their
 * defaults: opaque styles where none is given, no colours of their own, no colouring map, unlocked, no slice.
 */
const readMapRecords = (value: unknown): MapRepresentationData[] =>
    Array.isArray(value)
        ? value
              .filter(
                  item =>
                      isObject(item) &&
                      typeof item.id === "string" &&
                      typeof item.mapUid === "string" &&
                      typeof item.contourLevel === "number" &&
                      typeof item.style === "string" &&
                      MAP_STYLES.includes(item.style) &&
                      isNumberRecord(item.radius) &&
                      typeof item.radius.local === "number" &&
                      typeof item.radius.full === "number" &&
                      isNumberRecord(item.alpha)
              )
              .map(({ unlockedCentre, ...item }) => ({
                  ...(item as unknown as MapRepresentationData),
                  // Only while unlocked, and only a point
                  ...(!isObject(item.originLock) &&
                      isNumberArray(unlockedCentre, 3) && { unlockedCentre: unlockedCentre as [number, number, number] }),
                  visible: item.visible !== false,
                  alpha: { lines: 1, "lit-lines": 1, solid: 1, slice: 1, ...(item.alpha as Record<string, number>) },
                  colour: isColour(item.colour) ? (item.colour as MapRepresentationData["colour"]) : null,
                  positiveColour: isColour(item.positiveColour) ? (item.positiveColour as MapRepresentationData["colour"]) : null,
                  negativeColour: isColour(item.negativeColour) ? (item.negativeColour as MapRepresentationData["colour"]) : null,
                  colourShift:
                      isObject(item.colourShift) && typeof item.colourShift.lighter === "number" && typeof item.colourShift.hue === "number"
                          ? { lighter: item.colourShift.lighter, hue: item.colourShift.hue }
                          : null,
                  colourByMap:
                      isObject(item.colourByMap) &&
                      typeof item.colourByMap.mapUid === "string" &&
                      typeof item.colourByMap.min === "number" &&
                      typeof item.colourByMap.max === "number" &&
                      Array.isArray(item.colourByMap.gradient)
                          ? (item.colourByMap as MapRepresentationData["colourByMap"])
                          : null,
                  originLock:
                      isObject(item.originLock) && isNumberArray(item.originLock.centre, 3)
                          ? (item.originLock as MapRepresentationData["originLock"])
                          : null,
                  viewDependentTransparency: item.viewDependentTransparency === true,
                  slice:
                      isObject(item.slice) && isNumberArray(item.slice.origin, 3) && isNumberArray(item.slice.orientation, 16)
                          ? (item.slice as MapRepresentationData["slice"])
                          : null,
              }))
        : [];

const readNames = (value: unknown): { [uniqueId: string]: string } =>
    isObject(value)
        ? (Object.fromEntries(Object.entries(value).filter(([, name]) => typeof name === "string")) as { [uniqueId: string]: string })
        : {};

/** Read a saved entry, dropping anything malformed. Its content is undefined when it has none saved */
export const fromFileEntry = (entry: UserSceneFileEntry): UserScene => {
    const scene: UserScene = { id: entry.id, name: entry.name };
    if (!isObject(entry.sections)) return scene;
    const { representations, sceneSettings, moleculeDefaults, vectors, threeDObjects, annotations, maps } = entry.sections;
    const molecules = isObject(entry.objects?.molecules) ? entry.objects.molecules : {};
    const content: SceneContent = {
        objects: {
            molecules: Object.fromEntries(Object.entries(molecules).filter(([, name]) => typeof name === "string")),
        },
        sections: {
            ...entry.sections,
            // Fields added to a representation since the file was written get their defaults
            representations: Array.isArray(representations)
                ? representations
                      .filter(item => isObject(item) && typeof item.moleculeUniqueId === "string" && isObject(item.params))
                      .map(item => ({ ...item, params: completeRepresentationBackup(item.params) }))
                : [],
            sceneSettings: isObject(sceneSettings) ? sceneSettings : {},
        },
    };
    if (moleculeDefaults !== undefined) content.sections.moleculeDefaults = readMoleculeDefaults(moleculeDefaults);
    if (maps !== undefined) {
        content.sections.maps = readMapRecords(maps);
        content.objects.maps = readNames(entry.objects?.maps);
    }
    if (vectors !== undefined) content.sections.vectors = readIdentified(vectors) as unknown as MoorhenVector[];
    if (threeDObjects !== undefined)
        content.sections.threeDObjects = readIdentified(threeDObjects).filter(
            item => typeof item.type === "string"
        ) as unknown as ThreeDObject[];
    if (annotations !== undefined) content.sections.annotations = readIdentified(annotations) as unknown as MoorhenAnnotation[];
    const camera = entry.camera;
    if (isObject(camera) && isNumberArray(camera.origin, 3) && typeof camera.zoom === "number" && isNumberArray(camera.quat, 4)) {
        content.camera = { origin: [...camera.origin] as [number, number, number], zoom: camera.zoom, quat: [...camera.quat] };
    }
    return { ...scene, content };
};

/** Read the entries with a usable id and name */
export const readSceneList = (entries: unknown, keep: (id: string) => boolean): UserScene[] =>
    Array.isArray(entries)
        ? entries
              .filter(
                  (entry): entry is UserSceneFileEntry =>
                      isObject(entry) && typeof entry.id === "string" && typeof entry.name === "string" && keep(entry.id)
              )
              .map(fromFileEntry)
        : [];
