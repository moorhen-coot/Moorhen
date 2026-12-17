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
 *  - a STAGE: one scene holding every representation any look shows, of a molecule or of a map,
 *    each built once. A representation two looks draw identically is one representation on the
 *    stage;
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
import { drawnJson, drawnShapeKey, edgeOnThickening, ownOpacity } from "../store/userSceneFormat";
import type { MoleculeDefaults, SceneContent, SceneSections } from "../store/userSceneFormat";
import type { ColourRuleData } from "./MoorhenColourRule";
import type { RepresentationBackup } from "./Representation/RepresentationBuilder";
import { type MapRepresentationData, mapDrawnKey } from "./Representation/mapRepresentationData";
import type { Keyframe, Movie, SceneKeyframe, SlabMode, Vec3, Vec4 } from "./cameraPath";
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
    /**
     * The look in force at each keyframe: its own, or the one of the keyframe before, with the stage's map
     * representations as that keyframe has them in place of the look's own. All null without a stage.
     */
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
 * Whether the movie has keyframes and none of them a look: one made before keyframes held looks, or
 * written by hand, or generated (a tour). It is given the scene it plays in as the look of its first
 * keyframe (MovieManager.adoptSceneAsLook, with `withLook`), so that every movie with keyframes plays
 * on a stage built from its looks and there is one kind of movie.
 */
export const movieNeedsLook = (document: MovieDocument): boolean => document.path.keyframes.length > 0 && !movieHasLooks(document);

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

type Slab = Pick<CameraState, "clipFront" | "clipBack" | "fogFront" | "fogBack">;
const clipOf = ({ clipFront, clipBack }: Slab) => ({ clipFront, clipBack });
const fogOf = ({ fogFront, fogBack }: Slab) => ({ fogFront, fogBack });

/**
 * How a keyframe holds its clip planes and its fog (cameraPath, SlabMode).
 *
 * Off is the look's in force at the keyframe, its own or the one it keeps from a keyframe before:
 * that is the look whose modes are applied when the movie reaches it. Auto is its own look's only.
 * A keyframe that is a view alone was captured with a slab and nothing says how it was held: it is
 * the one the keyframe has.
 * @param keyframe - The keyframe, as the document has it.
 * @param inForce - The look shown at the keyframe (`looksInForce`).
 */
export const slabModeOf = (keyframe: Keyframe, inForce: SceneContent | null): { clip: SlabMode; fog: SlabMode } => {
    const mode = (doing: "doClip" | "doFog", following: "autoClip" | "autoFog"): SlabMode => {
        if (inForce && !setting(inForce.sections.sceneSettings ?? {}, doing)) return "off";
        return keyframe.look && setting(keyframe.look.sections.sceneSettings ?? {}, following) ? "auto" : "set";
    };
    return { clip: mode("doClip", "autoClip"), fog: mode("doFog", "autoFog") };
};

/** Clear of everything by this much, in angstroms: an atom's position is its centre, and it is drawn with a radius */
const OPEN_SLAB_MARGIN = 5;

/**
 * The movie with the planes of each keyframe that does not clip, or does not fog, where they do
 * nothing: the clip planes just in front of and just behind everything drawn, the fog starting
 * just behind it.
 *
 * That is where they slide in from when the next keyframe clips or fogs, and out to when the one
 * before did - at an even pace across the move, as nothing would be seen of planes coming in from
 * a fixed "far away" until the last moments of it. Not `compileMovie`'s to do: it takes knowing
 * what is drawn, and how far it reaches from where the keyframe looks.
 * @param movie - The compiled movie (`CompiledMovie.movie`).
 * @param reachFrom - How far anything drawn reaches from a view centre, in angstroms. Given the
 * keyframe's origin, which is the view centre negated.
 */
export function withOpenSlab(movie: Movie, reachFrom: (origin: Vec3) => number): Movie {
    if (!movie.keyframes.some(({ slabMode }) => slabMode?.clip === "off" || slabMode?.fog === "off")) return movie;
    const keyframes = movie.keyframes.map(keyframe => {
        const { slabMode } = keyframe;
        if (slabMode?.clip !== "off" && slabMode?.fog !== "off") return keyframe;
        const reach = reachFrom(keyframe.origin) + OPEN_SLAB_MARGIN;
        return {
            ...keyframe,
            ...(slabMode.clip === "off" && { clipFront: reach, clipBack: reach }),
            // From just behind everything, and as deep again: nothing drawn is in it
            ...(slabMode.fog === "off" && { fogFront: -reach, fogBack: 2 * reach }),
        };
    });
    return { ...movie, keyframes };
}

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

/** The ids the stage gives its representations, of molecules and of maps (the latter start with the former) */
const STAGE_ID = "movie-stage-";
const STAGE_MAP_ID = "movie-stage-map-";

/**
 * What is on screen as a keyframe's look: a copy, without its camera.
 *
 * Taken while the stage is shown (a movie that could not be put back on a keyframe after playing), the screen
 * also has what the other keyframes show, faded right out. That is the stage's, not this look's: those
 * representations are left out, and those map representations kept hidden - a map with none at all would be
 * given a default one.
 * @param content - What is shown (`UserSceneManager.shownContent`), or a snapshot's content.
 */
export function lookOfScreen(content: SceneContent): SceneContent {
    const { camera: _camera, ...shown } = content;
    const look = structuredClone(shown) as SceneContent;
    look.sections.representations = look.sections.representations.filter(
        ({ params }) => !(params.uniqueId.startsWith(STAGE_ID) && (params.visible ?? true) && clampFade(params.fade ?? 1) < INVISIBLE_BELOW)
    );
    if (look.sections.maps) {
        look.sections.maps = look.sections.maps.map(record => {
            if (!record.id.startsWith(STAGE_MAP_ID) || !record.visible || clampFade(record.fade ?? 1) >= INVISIBLE_BELOW) return record;
            const { fade: _fade, ...hidden } = record;
            return { ...hidden, visible: false };
        });
    }
    return look;
}

/**
 * What a keyframe shows, to show it alone: the look in force there (`looksInForce`), with the fades set by hand
 * on that keyframe (the sliders of a movie that had no looks) on the representations they name. Null in a movie
 * without looks, which shows the movie scene as it stands.
 */
export function lookAt(keyframes: Keyframe[], index: number): SceneContent | null {
    const at = Math.max(0, Math.min(index, keyframes.length - 1));
    const look = looksInForce(keyframes)[at] ?? null;
    const byHand = keyframes[at]?.opacity;
    if (!look || !byHand || Object.keys(byHand).length === 0) return look;
    return {
        ...look,
        sections: {
            ...look.sections,
            representations: look.sections.representations.map(representation => {
                const fade = byHand[representation.params.uniqueId];
                return fade === undefined
                    ? representation
                    : { ...representation, params: { ...representation.params, fade: clampFade(fade) } };
            }),
            ...(look.sections.maps && {
                maps: look.sections.maps.map(record =>
                    byHand[record.id] === undefined ? record : { ...record, fade: clampFade(byHand[record.id]) }
                ),
            }),
        },
    };
}

/** How solid a look has each of its molecule representations, by the id the look knows it under */
export const lookFades = (look: SceneContent): Record<string, number> =>
    Object.fromEntries(look.sections.representations.map(({ params }) => [params.uniqueId, clampFade(params.fade ?? 1)]));

/**
 * A keyframe that is what is on screen: the camera of `camera` (as captured from the view), and a copy of all
 * that is shown as its look. Neither fades nor quantities of its own: both are read from the look.
 */
export function keyframeFromScreen(camera: Keyframe, content: SceneContent): Keyframe {
    const { opacity: _opacity, scene: _scene, look: _look, lookName: _lookName, ...view } = camera;
    return { ...view, look: lookOfScreen(content) };
}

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
 * Representations are matched between looks by what they draw (drawnShapeKey), not by id: two
 * snapshots of one scene do not reliably share ids, and a representation changed between two
 * snapshots keeps its id while drawing something else. Its opacity is not part of what it draws: the
 * same thing more see-through in the next look is the same representation, fading to that opacity. A look that draws the same thing twice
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
    // Where each look's representations went, by the id the look knows them under, and how solid the look's is
    // against the stage's (its own opacity over the stage one's): what a fade set on it by hand is multiplied by
    const stageIdsOfLook = new Map<SceneContent, Map<string, { id: string; ratio: number }>>();
    // The fades authored by hand, keyframe by keyframe (the sliders of a movie that had no looks)
    const authored = new Set(keyframes.flatMap(keyframe => Object.keys(keyframe.opacity ?? {})));

    // What each look shows, as the stage is to draw it. The same thing at another opacity is the same
    // representation of the stage, more or less faded: two see-through copies in the same place do not
    // cross-fade (the renderer draws one of them), and one representation whose opacity changes is what is meant.
    type Shown = { representation: StageRepresentation; params: RepresentationBackup; opacity: number; key: string };
    const shownIn = new Map<SceneContent, Shown[]>();
    // Of the see-through ones of a shape, whether they thicken edge-on: a solid one, on which that does nothing,
    // goes with them
    const thickeningOfShape = new Map<string, boolean>();
    const shaped: {
        look: SceneContent;
        representation: StageRepresentation;
        params: RepresentationBackup;
        opacity: number;
        shape: string;
    }[] = [];
    for (const look of distinct) {
        for (const representation of look.sections.representations) {
            const opacity = shownOpacity(representation.params);
            // Not seen in this look: it asks nothing of the stage - unless a keyframe fades it by
            // hand, which may well be from nothing
            const fadedByHand = authored.has(representation.params.uniqueId) && (representation.params.visible ?? true);
            if (opacity < INVISIBLE_BELOW && !fadedByHand) continue;
            const params = staged(look, representation, stageRules);
            const shape = drawnShapeKey(representation.moleculeUniqueId, params, stageRules.get(representation.moleculeUniqueId) ?? null);
            const thickening = edgeOnThickening(params);
            if (thickening !== null && !thickeningOfShape.has(shape)) thickeningOfShape.set(shape, thickening);
            shaped.push({ look, representation, params, opacity, shape });
        }
    }
    // How the stage draws each: as solid as the most solid any look has it - the others are that one faded - and
    // thickening edge-on as its see-through ones do. `said` is what the looks say about its opacity, as they say
    // it: where they all say the same the stage says so too, and a representation on screen that draws it is kept.
    const onStage = new Map<string, { opacity: number; thickening: boolean; said: Set<string> }>();
    for (const { look, representation, params, opacity, shape } of shaped) {
        const thickening = edgeOnThickening(params) ?? thickeningOfShape.get(shape) ?? false;
        const key = `${shape} ${thickening}`;
        const drawn = onStage.get(key) ?? { opacity: 0, thickening, said: new Set<string>() };
        drawn.opacity = Math.max(drawn.opacity, ownOpacity(params));
        drawn.said.add(JSON.stringify([params.nonCustomOpacity, params.viewDependentTransparency]));
        onStage.set(key, drawn);
        shownIn.set(look, [...(shownIn.get(look) ?? []), { representation, params, opacity, key }]);
    }

    for (const look of distinct) {
        const fades: Record<string, number> = {};
        const stageIds = new Map<string, { id: string; ratio: number }>();
        const seen = new Map<string, number>();
        for (const { representation, params, opacity, key } of shownIn.get(look) ?? []) {
            const { moleculeUniqueId } = representation;
            const nth = seen.get(key) ?? 0;
            seen.set(key, nth + 1);
            const same = byKey.get(key) ?? [];
            const stageDraws = onStage.get(key);
            const solid = stageDraws.opacity;
            if (!same[nth]) {
                const { fade: _fade, ...drawn } = params;
                same[nth] = {
                    moleculeUniqueId,
                    params: {
                        ...drawn,
                        ...(stageDraws.said.size > 1 && { nonCustomOpacity: solid, viewDependentTransparency: stageDraws.thickening }),
                        uniqueId: `movie-stage-${representations.length + 1}`,
                        visible: true,
                        interfaceVisible: true,
                    },
                };
                byKey.set(key, same);
                representations.push(same[nth]);
            }
            // As solid as the look has it: its own opacity, as a share of the stage one's
            const ratio = solid > 0 ? ownOpacity(params) / solid : 1;
            fades[same[nth].params.uniqueId] = opacity * ratio;
            stageIds.set(representation.params.uniqueId, { id: same[nth].params.uniqueId, ratio });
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
    const mapStage = stageMaps(looks as SceneContent[], keyframes);
    const stage: SceneContent = {
        objects: {
            // Every molecule any look knows: one the stage did not know would be drawn in the default style on top
            molecules: Object.assign({}, ...distinct.map(look => look.objects.molecules)),
            ...(maps && { maps }),
        },
        sections: { ...first.sections, representations, moleculeDefaults, ...(mapStage && { maps: mapStage.records }) },
    };

    // A fade authored by hand on one of the look's representations says how solid it is at that
    // keyframe, whatever the look had it at. One on anything else (a mesh object, a representation
    // the look does not have) is left in the keyframe's own opacities below, as it was.
    const fades = looks.map((look, index) => {
        const stageIds = stageIdsOfLook.get(look);
        const ofKeyframe = { ...fadesOfLook.get(look) };
        for (const [id, value] of Object.entries(keyframes[index].opacity ?? {})) {
            const onStage = stageIds.get(id);
            if (onStage !== undefined) ofKeyframe[onStage.id] = clampFade(value) * onStage.ratio;
        }
        // And the map representations, which fade like the molecules' (stageMaps)
        return { ...ofKeyframe, ...mapStage?.fades[index] };
    });
    // The looks as the stage plays them: the stage's map representations in place of their own
    const played = !mapStage
        ? looks
        : (looks as SceneContent[]).map((look, index) => ({
              ...look,
              objects: { ...look.objects, ...(maps && { maps }) },
              sections: { ...look.sections, maps: mapStage.at[index] },
          }));
    const compiled: Keyframe[] = keyframes.map((keyframe, index) => {
        // Neither the look nor the picture: the sampler reads neither, and they are the bulk of a keyframe
        const { look: _look, lookName: _lookName, thumbnail: _thumbnail, ...camera } = keyframe;
        const slabMode = slabModeOf(keyframe, looks[index]);
        return {
            ...camera,
            // Where the zoom puts them, whatever the keyframe was captured with: what the move to
            // it ends on, and the move from it starts on
            ...(slabMode.clip === "auto" && clipOf(slabForZoom(keyframe.zoom))),
            ...(slabMode.fog === "auto" && fogOf(slabForZoom(keyframe.zoom))),
            slabMode,
            opacity: { ...(keyframe.opacity ?? {}), ...fades[index] },
            scene: quantitiesOfLook(looks[index]),
        };
    });

    return { stage, movie: { keyframes: compiled, segments }, looks: played, fades };
}

/**
 * The map representations of the stage: every one any look has, each once, and how each is at every keyframe.
 *
 * Matched between looks by what they draw (mapDrawnKey), as the molecules' are: the same map at another level,
 * in another style or colour, is another representation of the stage, and the two cross-fade. One shown in a
 * look is solid there (as faded as the look saved it) and at 0 in the looks that do not show it - contoured
 * all along, so that it can fade in. One no look shows stays on the stage hidden, as the looks have it: a map
 * left with no representation at all would be given a default one.
 *
 * A map's 2D slice cannot fade - the map draws it, with one set of buffers - so a slice is shown or hidden on
 * arriving at a keyframe, as a mode is.
 *
 * A look saved before maps were in scenes says nothing about them: its keyframe keeps the maps of the nearest
 * keyframe before it that does (or after it, at the start). Null when no look says anything.
 */
const stageMaps = (
    looks: SceneContent[],
    keyframes: Keyframe[]
): { records: MapRepresentationData[]; fades: Record<string, number>[]; at: MapRepresentationData[][] } | null => {
    if (!looks.some(look => look.sections.maps)) return null;
    const records: MapRepresentationData[] = [];
    const byKey = new Map<string, MapRepresentationData[]>();
    type OfLook = { fades: Record<string, number>; slices: Set<string>; stageIds: Map<string, string> };
    const ofLook = new Map<SceneContent, OfLook>();
    for (const look of new Set(looks)) {
        if (!look.sections.maps) continue;
        const state: OfLook = { fades: {}, slices: new Set(), stageIds: new Map() };
        const seen = new Map<string, number>();
        for (const record of look.sections.maps) {
            const key = mapDrawnKey(record);
            const nth = seen.get(key) ?? 0;
            seen.set(key, nth + 1);
            const same = byKey.get(key) ?? [];
            if (!same[nth]) {
                const { fade: _fade, ...drawn } = record;
                same[nth] = { ...structuredClone(drawn), id: `movie-stage-map-${records.length + 1}`, visible: false };
                byKey.set(key, same);
                records.push(same[nth]);
            }
            const onStage = same[nth];
            state.stageIds.set(record.id, onStage.id);
            if (!record.visible) continue;
            if (record.style === "slice") {
                state.slices.add(onStage.id);
            } else {
                // Contoured throughout the movie: what a keyframe does not show is faded out, not hidden
                onStage.visible = true;
                delete onStage.hiddenWithMap;
                state.fades[onStage.id] = clampFade(record.fade ?? 1);
            }
        }
        ofLook.set(look, state);
    }
    const fading = records.filter(record => record.visible);
    // The look whose maps a keyframe has: its own, else the nearest before, else the first there is
    const firstWithMaps = looks.find(look => ofLook.has(look));
    let current = ofLook.get(firstWithMaps);
    const states = looks.map(look => (current = ofLook.get(look) ?? current));
    const fades = states.map((state, index) => {
        const ofKeyframe: Record<string, number> = Object.fromEntries(fading.map(record => [record.id, state.fades[record.id] ?? 0]));
        // A fade set by hand on a keyframe (the sliders of a movie that had no looks), by the id the look knows
        for (const [id, value] of Object.entries(keyframes[index].opacity ?? {})) {
            const stageId = state.stageIds.get(id);
            if (stageId !== undefined && stageId in ofKeyframe) ofKeyframe[stageId] = clampFade(value);
        }
        return ofKeyframe;
    });
    const at = states.map((state, index) =>
        records.map(record => {
            if (record.style === "slice")
                return state.slices.has(record.id) === record.visible ? record : { ...record, visible: state.slices.has(record.id) };
            const fade = fades[index][record.id];
            return fade === undefined || fade === 1 ? record : { ...record, fade };
        })
    );
    return { records, fades, at };
};

/** The lists of a look that are shown or not, with nothing in between: what a movie cuts to */
const CUT_LISTS = ["vectors", "annotations", "threeDObjects"] as const;

/**
 * A look as it is once a move has left its keyframe for the next: without the vectors, the
 * annotations and the 3D objects the next keyframe does not have.
 *
 * What only one keyframe shows comes on arriving at it and goes on leaving it. Staying until the
 * next keyframe is reached, a label would sit through the whole move over representations that are
 * fading out from under it. What both keyframes have stays, as this look has it - one the next
 * keyframe has changed (moved, hidden, reworded) changes on arriving there, with what is new.
 * Matched by id, which a vector or an object keeps from one snapshot of a scene to the next.
 *
 * The modes and the maps are this look's until the next keyframe is reached - but for clipping and
 * fog, which are on for the whole move when the next keyframe has them on: its planes slide in
 * from where they do nothing (`withOpenSlab`), and have to be at work to be seen doing it. One
 * that turns them off needs nothing here: they slide out, and are off on arriving.
 *
 * A list the next look says nothing about (saved before the list was in scenes) is kept whole, as
 * showing that look would.
 */
export function lookLeaving(look: SceneContent, next: SceneContent): SceneContent {
    const sections: SceneSections = { ...look.sections };
    for (const list of CUT_LISTS) {
        const shown = look.sections[list] as { uniqueId: string }[] | undefined;
        const kept = next.sections[list] as { uniqueId: string }[] | undefined;
        if (!shown || !kept) continue;
        const ids = new Set(kept.map(item => item.uniqueId));
        const staying = shown.filter(item => ids.has(item.uniqueId));
        // The list itself where nothing goes: what shows it sees no change, and rebuilds nothing
        if (staying.length !== shown.length) (sections as Record<string, unknown>)[list] = staying;
    }
    const settings = look.sections.sceneSettings ?? {};
    const coming = next.sections.sceneSettings ?? {};
    const turnedOn = (["doClip", "doFog"] as const).filter(mode => !setting(settings, mode) && setting(coming, mode));
    if (turnedOn.length > 0) sections.sceneSettings = { ...settings, ...Object.fromEntries(turnedOn.map(mode => [mode, true])) };
    return { ...look, sections };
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
