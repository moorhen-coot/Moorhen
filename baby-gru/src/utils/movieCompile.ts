/**
 * Turning keyframes that hold whole looks into a movie the player can play.
 *
 * A keyframe can carry a look: a copy of what a snapshot shows. Two looks can differ in anything -
 * a surface here and not there, another background, shadows on, a different set of labels - and a
 * look cannot be put on screen while a movie plays: showing one builds geometry, which takes as
 * long as it takes, and a frame is drawn now.
 *
 * So the looks are compiled, before the movie plays, into the three things a player can deal with:
 *
 *  - a STAGE: one scene holding every representation any look shows, each built once. A
 *    representation two looks draw identically is one representation on the stage;
 *  - FADES: for each keyframe, how solid each of the stage's representations is - as its look has
 *    it, or not at all if its look does not have it. Between two keyframes these are interpolated
 *    like any opacity, which is what makes an object appear instead of pop;
 *  - what cannot be interpolated - modes, lists - stays in the look, and whoever plays the movie
 *    switches it when the keyframe is reached (MovieSample.keyframe says when).
 *
 * The scene quantities (background, lighting, focal plane) are read out of each look into its
 * keyframe, so the sampler blends them as it always could.
 *
 * Pure: looks in, plain data out. Building the stage is the scene manager's business
 * (showMovieStage), which already knows how to keep what is drawn and build only what is missing.
 */
import type { CameraState } from "../WebGLgComponents/cameraController";
import { INVISIBLE_BELOW, clampFade } from "../WebGLgComponents/objectFade";
import { slabForZoom } from "../WebGLgComponents/slab";
import { initialState as defaultSceneSettings } from "../store/sceneSettingsSlice";
import type { SceneSettingsSnapshot } from "../store/sceneSettingsSlice";
import { drawnJson, drawnKey } from "../store/userSceneFormat";
import type { MoleculeDefaults, SceneContent, SceneSections } from "../store/userSceneFormat";
import type { ColourRuleData } from "./MoorhenColourRule";
import type { RepresentationBackup } from "./Representation/RepresentationBuilder";
import type { Keyframe, Movie, SceneKeyframe, Vec3, Vec4 } from "./cameraPath";
import type { MovieDocument } from "./movieDocument";

type StageRepresentation = SceneSections["representations"][number];

export interface CompiledMovie {
    /**
     * The scene the movie plays on, or null when no keyframe has a look: the movie then plays over
     * the scene shown, as movies always did, and `movie` is the document's own.
     *
     * Its representations are all solid and its other sections are the first look's: `stageAt`
     * gives it as it is at one keyframe.
     */
    stage: SceneContent | null;
    /** What the player samples: the document's path, with each keyframe's fades and quantities filled in from its look. */
    movie: Movie;
    /** The look in force at each keyframe: its own, or the one of the keyframe before. All null without a stage. */
    looks: (SceneContent | null)[];
    /** How solid each of the stage's representations is at each keyframe, by its id on the stage. */
    fades: Record<string, number>[];
}

/**
 * Give a keyframe a look, keeping everything else about it: how a movie made in the movie scene
 * keeps that scene when it gets its first snapshot keyframe - the scene becomes the look of its
 * first keyframe, and the stage is then built from it like from any other.
 */
export const withLook = (keyframe: Keyframe, look: SceneContent, name?: string): Keyframe => {
    const { camera: _camera, ...shown } = look;
    return { ...keyframe, look: structuredClone(shown) as SceneContent, ...(name !== undefined && { lookName: name }) };
};

/** The name of the look in force at each keyframe (its own or the kept one), where the look has one */
export const lookNamesInForce = (keyframes: Keyframe[]): (string | undefined)[] => {
    let current = keyframes.find(keyframe => keyframe.look)?.lookName;
    return keyframes.map(keyframe => (current = keyframe.look ? keyframe.lookName : current));
};

/** Whether any keyframe of the movie has a look, so the movie needs a stage */
export const movieHasLooks = (document: MovieDocument): boolean => document.path.keyframes.some(keyframe => keyframe.look);

/**
 * The look in force at each keyframe: its own, otherwise the look of the nearest keyframe before
 * that has one. Keyframes before the first look take that first look - there is nothing before
 * them to keep, and a movie that starts on one stage and jumps to another at its first look
 * would be two movies.
 */
export const looksInForce = (keyframes: Keyframe[]): (SceneContent | null)[] => {
    let current = keyframes.find(keyframe => keyframe.look)?.look ?? null;
    return keyframes.map(keyframe => (current = keyframe.look ?? current));
};

const setting = <K extends keyof SceneSettingsSnapshot>(settings: SceneSettingsSnapshot, key: K): NonNullable<SceneSettingsSnapshot[K]> =>
    (Object.hasOwn(settings, key) ? settings[key] : defaultSceneSettings[key]) as NonNullable<SceneSettingsSnapshot[K]>;

/** The quantities a movie interpolates, as a look has them. Settings a look does not mention are at their defaults. */
export const quantitiesOfLook = (look: SceneContent): SceneKeyframe => {
    const settings = look.sections.sceneSettings ?? {};
    return {
        backgroundColor: [...setting(settings, "backgroundColor")] as Vec4,
        lightPosition: [...setting(settings, "lightPosition")] as Vec4,
        ambient: [...setting(settings, "ambient")] as Vec4,
        diffuse: [...setting(settings, "diffuse")] as Vec4,
        specular: [...setting(settings, "specular")] as Vec4,
        specularPower: setting(settings, "specularPower"),
        blurDepth: setting(settings, "depthBlurDepth"),
    };
};

/**
 * The slab a look has at a zoom, as the camera's offsets from the view centre.
 *
 * A scene saves its fog and clip planes only where they were set by hand; where they follow the
 * zoom (Auto fog, Auto clip) it saves nothing and they are the ones that zoom gives. The store
 * keeps clip as offsets already and fog as distances from the eye (slab.ts, StoreSlab).
 */
export const slabOfLook = (look: SceneContent, zoom: number): Pick<CameraState, "clipFront" | "clipBack" | "fogFront" | "fogBack"> => {
    const settings = look.sections.sceneSettings ?? {};
    const auto = slabForZoom(zoom);
    const eyeDistance = setting(settings, "fogClipOffset");
    const clip = setting(settings, "autoClip")
        ? { clipFront: auto.clipFront, clipBack: auto.clipBack }
        : { clipFront: setting(settings, "clipStart"), clipBack: setting(settings, "clipEnd") };
    const fog = setting(settings, "autoFog")
        ? { fogFront: auto.fogFront, fogBack: auto.fogBack }
        : { fogFront: eyeDistance - setting(settings, "fogStart"), fogBack: setting(settings, "fogEnd") - eyeDistance };
    return { ...clip, ...fog };
};

/**
 * A keyframe that is a snapshot: its camera, and a copy of everything it shows as the keyframe's
 * look.
 *
 * A copy, so the keyframe does not depend on the snapshot staying in the list. The camera goes
 * into the keyframe's own fields, where the sampler reads it, and is left out of the look.
 * @param content - What the snapshot shows. Null is returned if it has no camera (a scene, not a snapshot).
 * @param name - The snapshot's name, for the panel.
 */
export function keyframeFromSnapshot(content: SceneContent, name?: string): Keyframe | null {
    const { camera, ...shown } = content;
    if (!camera) return null;
    const look = structuredClone(shown) as SceneContent;
    return {
        quat: [camera.quat[0], camera.quat[1], camera.quat[2], camera.quat[3]],
        origin: [camera.origin[0], camera.origin[1], camera.origin[2]] as Vec3,
        zoom: camera.zoom,
        ...slabOfLook(look, camera.zoom),
        look,
        ...(name !== undefined && { lookName: name }),
    };
}

/** How solid a look draws one of its representations: not at all when hidden, else as faded as it was saved */
const shownOpacity = (params: RepresentationBackup): number => ((params.visible ?? true) ? clampFade(params.fade ?? 1) : 0);

/**
 * The default colour rules the stage gives each molecule: the looks' own where they agree.
 *
 * Where they do not, the stage can only have one set, and the representations of the looks that
 * disagree with it carry their rules themselves (see `staged`). Coot's own colours (null) win a
 * disagreement, because they are the one set that cannot be written into a representation.
 */
const stageColourRules = (looks: SceneContent[]): Map<string, ColourRuleData[] | null> => {
    const rules = new Map<string, ColourRuleData[] | null>();
    for (const look of looks) {
        for (const [moleculeUniqueId, defaults] of Object.entries(look.sections.moleculeDefaults ?? {})) {
            if (!rules.has(moleculeUniqueId) || defaults.colourRules === null) rules.set(moleculeUniqueId, defaults.colourRules);
        }
    }
    return rules;
};

/**
 * A look's representation as the stage draws it: unchanged, unless it uses its molecule's default
 * colours and its look's are not the stage's - then it is given its look's rules as its own, so
 * it is drawn in them whatever the molecule's are, now and at any later redraw.
 */
const staged = (
    look: SceneContent,
    { moleculeUniqueId, params }: StageRepresentation,
    stageRules: Map<string, ColourRuleData[] | null>
): RepresentationBackup => {
    const lookRules = look.sections.moleculeDefaults?.[moleculeUniqueId]?.colourRules;
    // A look that says nothing about the molecule draws it in whatever rules it has: the stage's
    if (!params.useDefaultColours || !lookRules || drawnJson(lookRules) === drawnJson(stageRules.get(moleculeUniqueId) ?? null))
        return params;
    return { ...params, useDefaultColours: false, colourRules: lookRules as RepresentationBackup["colourRules"] };
};

/**
 * Compile a movie: its stage, its fades, and the path the player samples.
 *
 * Representations are matched between looks by what they draw (drawnKey), not by id: two
 * snapshots of one scene do not reliably share ids, and a representation changed between two
 * snapshots keeps its id while drawing something else. A look that draws the same thing twice
 * gets two representations on the stage.
 */
export function compileMovie(document: MovieDocument): CompiledMovie {
    const { keyframes, segments } = document.path;
    const looks = looksInForce(keyframes);
    if (!looks.some(Boolean)) {
        return { stage: null, movie: document.path, looks, fades: keyframes.map(() => ({})) };
    }

    const distinct = [...new Set(looks)] as SceneContent[];
    const stageRules = stageColourRules(distinct);
    const representations: StageRepresentation[] = [];
    const byKey = new Map<string, StageRepresentation[]>();
    const fadesOfLook = new Map<SceneContent, Record<string, number>>();
    // Where each look's representations went, by the id the look knows them under
    const stageIdsOfLook = new Map<SceneContent, Map<string, string>>();
    // The fades authored by hand, keyframe by keyframe (the sliders of a movie that had no looks)
    const authored = new Set(keyframes.flatMap(keyframe => Object.keys(keyframe.opacity ?? {})));

    for (const look of distinct) {
        const fades: Record<string, number> = {};
        const stageIds = new Map<string, string>();
        const seen = new Map<string, number>();
        for (const representation of look.sections.representations) {
            const opacity = shownOpacity(representation.params);
            // Not seen in this look: it asks nothing of the stage - unless a keyframe fades it by
            // hand, which may well be from nothing
            const fadedByHand = authored.has(representation.params.uniqueId) && (representation.params.visible ?? true);
            if (opacity < INVISIBLE_BELOW && !fadedByHand) continue;
            const params = staged(look, representation, stageRules);
            const { moleculeUniqueId } = representation;
            const key = drawnKey(moleculeUniqueId, params, stageRules.get(moleculeUniqueId) ?? null);
            const nth = seen.get(key) ?? 0;
            seen.set(key, nth + 1);
            const same = byKey.get(key) ?? [];
            if (!same[nth]) {
                const { fade: _fade, ...drawn } = params;
                same[nth] = {
                    moleculeUniqueId,
                    params: { ...drawn, uniqueId: `movie-stage-${representations.length + 1}`, visible: true, interfaceVisible: true },
                };
                byKey.set(key, same);
                representations.push(same[nth]);
            }
            fades[same[nth].params.uniqueId] = opacity;
            stageIds.set(representation.params.uniqueId, same[nth].params.uniqueId);
        }
        fadesOfLook.set(look, fades);
        stageIdsOfLook.set(look, stageIds);
    }
    // Every representation has an answer at every keyframe: absent would mean "not animated", and
    // one that a look does not have is exactly what must not be seen there
    for (const fades of fadesOfLook.values()) {
        for (const { params } of representations) fades[params.uniqueId] ??= 0;
    }

    const first = looks[0];
    const moleculeDefaults: MoleculeDefaults = Object.fromEntries(
        [...stageRules].map(([uniqueId, colourRules]) => [uniqueId, { colourRules }])
    );
    const maps = distinct.some(look => look.objects.maps) ? Object.assign({}, ...distinct.map(look => look.objects.maps ?? {})) : undefined;
    const stage: SceneContent = {
        objects: {
            // Every molecule any look knows: one the stage did not know would be drawn in the default style on top
            molecules: Object.assign({}, ...distinct.map(look => look.objects.molecules)),
            ...(maps && { maps }),
        },
        sections: { ...first.sections, representations, moleculeDefaults },
    };

    // A fade authored by hand on one of the look's representations says how solid it is at that
    // keyframe, whatever the look had it at. One on anything else (a mesh object, a representation
    // the look does not have) is left in the keyframe's own opacities below, as it was.
    const fades = looks.map((look, index) => {
        const stageIds = stageIdsOfLook.get(look);
        const ofKeyframe = { ...fadesOfLook.get(look) };
        for (const [id, value] of Object.entries(keyframes[index].opacity ?? {})) {
            const stageId = stageIds.get(id);
            if (stageId !== undefined) ofKeyframe[stageId] = clampFade(value);
        }
        return ofKeyframe;
    });
    const compiled: Keyframe[] = keyframes.map((keyframe, index) => {
        // Neither the look nor the picture: the sampler reads neither, and they are the bulk of a keyframe
        const { look: _look, lookName: _lookName, thumbnail: _thumbnail, ...camera } = keyframe;
        return { ...camera, opacity: { ...(keyframe.opacity ?? {}), ...fades[index] }, scene: quantitiesOfLook(looks[index]) };
    });

    return { stage, movie: { keyframes: compiled, segments }, looks, fades };
}

/**
 * The stage as it is at one keyframe: each representation as faded as the keyframe has it, and
 * the other sections (settings, maps, vectors, annotations, 3D objects) those of its look. Shown
 * like this, the stage is that keyframe from its first frame - nothing is built visible and then
 * hidden.
 */
export function stageAt(compiled: CompiledMovie, index: number): SceneContent | null {
    const { stage } = compiled;
    if (!stage) return null;
    const at = Math.max(0, Math.min(index, compiled.looks.length - 1));
    const look = compiled.looks[at];
    const fades = compiled.fades[at] ?? {};
    return {
        ...stage,
        sections: {
            ...look.sections,
            moleculeDefaults: stage.sections.moleculeDefaults,
            representations: stage.sections.representations.map(({ moleculeUniqueId, params }) => {
                const fade = fades[params.uniqueId] ?? 1;
                return { moleculeUniqueId, params: fade === 1 ? params : { ...params, fade } };
            }),
        },
    };
}
