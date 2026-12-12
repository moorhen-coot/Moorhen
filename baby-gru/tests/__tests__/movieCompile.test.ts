/**
 * Compiling a movie whose keyframes hold looks.
 *
 * What is under test is the promise the stage makes: everything any look shows is on it exactly
 * once, and at each keyframe exactly what that keyframe's look shows is seen. A mistake in either
 * does not throw - it is an object that never appears, or one that is built twice and fades into
 * itself.
 */
import { describe, expect, it } from "@jest/globals";
import type { SceneContent } from "../../src/store/userSceneFormat";
import type { ColourRuleData } from "../../src/utils/MoorhenColourRule";
import type { RepresentationBackup } from "../../src/utils/Representation/RepresentationBuilder";
import { sampleMovie } from "../../src/utils/cameraPath";
import type { Keyframe } from "../../src/utils/cameraPath";
import {
    compileMovie,
    keyframeFromSnapshot,
    lookNamesInForce,
    looksInForce,
    movieHasLooks,
    quantitiesOfLook,
    slabOfLook,
    stageAt,
    withLook,
} from "../../src/utils/movieCompile";
import { emptyMovie } from "../../src/utils/movieDocument";
import type { MovieDocument } from "../../src/utils/movieDocument";
import { addKeyframe } from "../../src/utils/movieEditing";

const MOLECULE = "mol-1";

/** A representation backup, as far as what it draws goes: a style, a selection, and whatever is overridden. */
const representation = (uniqueId: string, style: string, overrides: Partial<RepresentationBackup> = {}): RepresentationBackup =>
    ({
        representationStyle: style,
        cid: "/*/*/*/*",
        useDefaultColours: true,
        colourRules: null,
        uniqueId,
        visible: true,
        interfaceVisible: true,
        isCustom: true,
        ...overrides,
    }) as unknown as RepresentationBackup;

const look = (representations: RepresentationBackup[], sections: Partial<SceneContent["sections"]> = {}): SceneContent => ({
    objects: { molecules: { [MOLECULE]: "model.pdb" } },
    sections: {
        representations: representations.map(params => ({ moleculeUniqueId: MOLECULE, params })),
        sceneSettings: {},
        ...sections,
    },
});

const snapshot = (content: SceneContent, zoom = 1): SceneContent => ({
    ...content,
    camera: { origin: [1, 2, 3], zoom, quat: [0, 0, 0, 1] },
});

const cameraOnly = (zoom: number): Keyframe => ({
    quat: [0, 0, 0, 1],
    origin: [0, 0, 0],
    zoom,
    clipFront: 10,
    clipBack: 20,
    fogFront: 8,
    fogBack: 21,
});

const movieOf = (...keyframes: Keyframe[]): MovieDocument =>
    keyframes.reduce((document, keyframe) => addKeyframe(document, keyframe), emptyMovie("Test"));

const rule = (color: string): ColourRuleData => ({ ruleType: "molecule", cid: "/*/*/*/*", color }) as unknown as ColourRuleData;

/** The stage's representations, as style: id */
const stageIds = (stage: SceneContent) =>
    Object.fromEntries(stage.sections.representations.map(({ params }) => [params.representationStyle, params.uniqueId]));

describe("a movie without looks", () => {
    it("compiles to itself, with no stage", () => {
        const document = movieOf(cameraOnly(1), cameraOnly(2));
        const compiled = compileMovie(document);
        expect(movieHasLooks(document)).toBe(false);
        expect(compiled.stage).toBeNull();
        // The very path, so a movie made in the movie scene plays exactly as it did
        expect(compiled.movie).toBe(document.path);
        expect(stageAt(compiled, 0)).toBeNull();
    });
});

describe("a keyframe from a snapshot", () => {
    it("takes the snapshot's camera and a copy of what it shows", () => {
        const content = snapshot(look([representation("a", "CRs")]), 0.5);
        const keyframe = keyframeFromSnapshot(content, "Close-up");
        expect(keyframe.origin).toEqual([1, 2, 3]);
        expect(keyframe.zoom).toBe(0.5);
        expect(keyframe.lookName).toBe("Close-up");
        // The camera is the keyframe's, not the look's
        expect(keyframe.look.camera).toBeUndefined();
        expect(keyframe.look.sections.representations).toEqual(content.sections.representations);
        // A copy: the snapshot can be deleted, and nothing written to the keyframe reaches it
        expect(keyframe.look.sections.representations).not.toBe(content.sections.representations);
    });

    it("is not made from a scene without a camera", () => {
        expect(keyframeFromSnapshot(look([representation("a", "CRs")]))).toBeNull();
    });

    it("takes the slab that follows the zoom where the look has auto fog and clip", () => {
        // The defaults: both automatic
        const slab = slabOfLook(look([]), 2);
        expect(slab).toEqual({ clipFront: 16, clipBack: 42, fogFront: 16, fogBack: 42 });
    });

    it("takes the look's own planes where they were set by hand", () => {
        const manual = look([], {
            sceneSettings: { autoFog: false, autoClip: false, clipStart: 5, clipEnd: 30, fogStart: 240, fogEnd: 300 },
        });
        // Clip is kept as offsets; fog is measured from the eye, 250 away by default
        expect(slabOfLook(manual, 2)).toEqual({ clipFront: 5, clipBack: 30, fogFront: 10, fogBack: 50 });
    });
});

describe("which look is in force", () => {
    const first = look([representation("a", "CRs")]);
    const second = look([representation("b", "CBs")]);

    it("is the keyframe's own, or the one of the keyframe before", () => {
        const keyframes = [
            { ...cameraOnly(1), look: first, lookName: "One" },
            cameraOnly(2),
            { ...cameraOnly(3), look: second, lookName: "Two" },
            cameraOnly(4),
        ];
        expect(looksInForce(keyframes)).toEqual([first, first, second, second]);
        expect(lookNamesInForce(keyframes)).toEqual(["One", "One", "Two", "Two"]);
    });

    it("is the first look for the keyframes before it", () => {
        expect(looksInForce([cameraOnly(1), { ...cameraOnly(2), look: first }])).toEqual([first, first]);
    });

    it("keeps everything else about a keyframe that is given a look", () => {
        const keyframe = withLook({ ...cameraOnly(7), opacity: { a: 0.5 } }, snapshot(first), "Movie");
        expect(keyframe.zoom).toBe(7);
        expect(keyframe.opacity).toEqual({ a: 0.5 });
        expect(keyframe.lookName).toBe("Movie");
        expect(keyframe.look.camera).toBeUndefined();
    });
});

describe("the stage", () => {
    it("holds what two looks draw identically once, whatever their ids", () => {
        // Two snapshots of the same ribbons, which a scene switch in between gave another id
        const document = movieOf(
            keyframeFromSnapshot(snapshot(look([representation("ribbons-1", "CRs")]))),
            keyframeFromSnapshot(snapshot(look([representation("ribbons-2", "CRs"), representation("surface", "MolecularSurface")])))
        );
        const { stage, fades } = compileMovie(document);
        expect(stage.sections.representations.map(({ params }) => params.representationStyle)).toEqual(["CRs", "MolecularSurface"]);
        const ids = stageIds(stage);
        // The ribbons never fade; the surface is not there at the first keyframe and is at the second
        expect(fades[0]).toEqual({ [ids.CRs]: 1, [ids.MolecularSurface]: 0 });
        expect(fades[1]).toEqual({ [ids.CRs]: 1, [ids.MolecularSurface]: 1 });
    });

    it("holds both when one id draws something else in the second look", () => {
        // The same representation, edited between two snapshots: same id, other colour
        const document = movieOf(
            keyframeFromSnapshot(snapshot(look([representation("bonds", "CBs", { useDefaultColours: false, colour: "#ff0000" })]))),
            keyframeFromSnapshot(snapshot(look([representation("bonds", "CBs", { useDefaultColours: false, colour: "#0000ff" })])))
        );
        const { stage, fades } = compileMovie(document);
        expect(stage.sections.representations).toHaveLength(2);
        const [red, blue] = stage.sections.representations.map(({ params }) => params.uniqueId);
        expect(red).not.toBe(blue);
        expect(fades).toEqual([
            { [red]: 1, [blue]: 0 },
            { [red]: 0, [blue]: 1 },
        ]);
    });

    it("gives a look that draws the same thing twice two representations", () => {
        const document = movieOf(keyframeFromSnapshot(snapshot(look([representation("a", "CBs"), representation("b", "CBs")]))));
        expect(compileMovie(document).stage.sections.representations).toHaveLength(2);
    });

    it("leaves out what no look shows, and takes a hidden representation as not there", () => {
        const document = movieOf(
            keyframeFromSnapshot(
                snapshot(look([representation("ribbons", "CRs"), representation("never", "VdwSpheres", { visible: false })]))
            ),
            keyframeFromSnapshot(snapshot(look([representation("ribbons", "CRs", { visible: false })])))
        );
        const { stage, fades } = compileMovie(document);
        expect(stage.sections.representations.map(({ params }) => params.representationStyle)).toEqual(["CRs"]);
        const ids = stageIds(stage);
        expect(fades.map(fade => fade[ids.CRs])).toEqual([1, 0]);
        // On the stage it is drawn: how much of it is seen is the fade's business
        expect(stage.sections.representations[0].params.visible).toBe(true);
    });

    it("keeps how faded a look saved a representation", () => {
        const document = movieOf(
            keyframeFromSnapshot(snapshot(look([representation("surface", "MolecularSurface", { fade: 0.3 })]))),
            keyframeFromSnapshot(snapshot(look([representation("surface", "MolecularSurface")])))
        );
        const { stage, fades } = compileMovie(document);
        // One representation, growing more solid: the fade is not part of what is drawn
        expect(stage.sections.representations).toHaveLength(1);
        const id = stage.sections.representations[0].params.uniqueId;
        expect(fades.map(fade => fade[id])).toEqual([0.3, 1]);
        expect(stage.sections.representations[0].params.fade).toBeUndefined();
    });

    it("knows every molecule any look knows", () => {
        const other: SceneContent = { ...look([]), objects: { molecules: { "mol-2": "ligand.cif" } } };
        const document = movieOf(keyframeFromSnapshot(snapshot(look([representation("a", "CRs")]))), keyframeFromSnapshot(snapshot(other)));
        expect(compileMovie(document).stage.objects.molecules).toEqual({ [MOLECULE]: "model.pdb", "mol-2": "ligand.cif" });
    });
});

describe("default colours that differ between looks", () => {
    const red = [rule("#ff0000")];
    const blue = [rule("#0000ff")];
    const coloured = (rules: ColourRuleData[] | null) =>
        look([representation("ribbons", "CRs")], { moleculeDefaults: { [MOLECULE]: { colourRules: rules } } });

    it("share one representation when the looks agree", () => {
        const document = movieOf(keyframeFromSnapshot(snapshot(coloured(red))), keyframeFromSnapshot(snapshot(coloured(red))));
        const { stage } = compileMovie(document);
        expect(stage.sections.representations).toHaveLength(1);
        expect(stage.sections.representations[0].params.useDefaultColours).toBe(true);
        expect(stage.sections.moleculeDefaults[MOLECULE].colourRules).toEqual(red);
    });

    it("give the look that disagrees with the stage a representation carrying its own rules", () => {
        const document = movieOf(keyframeFromSnapshot(snapshot(coloured(red))), keyframeFromSnapshot(snapshot(coloured(blue))));
        const { stage, fades } = compileMovie(document);
        expect(stage.sections.moleculeDefaults[MOLECULE].colourRules).toEqual(red);
        const [first, second] = stage.sections.representations.map(({ params }) => params);
        expect(first.useDefaultColours).toBe(true);
        // Drawn in blue whatever the molecule's rules are, now or at a later redraw
        expect(second.useDefaultColours).toBe(false);
        expect(second.colourRules).toEqual(blue);
        expect(fades).toEqual([
            { [first.uniqueId]: 1, [second.uniqueId]: 0 },
            { [first.uniqueId]: 0, [second.uniqueId]: 1 },
        ]);
    });

    it("let Coot's own colours be the stage's, since they cannot be written into a representation", () => {
        const document = movieOf(keyframeFromSnapshot(snapshot(coloured(red))), keyframeFromSnapshot(snapshot(coloured(null))));
        const { stage } = compileMovie(document);
        expect(stage.sections.moleculeDefaults[MOLECULE].colourRules).toBeNull();
        const [first, second] = stage.sections.representations.map(({ params }) => params);
        expect(first.colourRules).toEqual(red);
        expect(second.useDefaultColours).toBe(true);
    });
});

describe("the compiled movie", () => {
    const ribbons = snapshot(look([representation("ribbons", "CRs")], { sceneSettings: { backgroundColor: [0, 0, 0, 1] } }));
    const surface = snapshot(
        look([representation("ribbons", "CRs"), representation("surface", "MolecularSurface")], {
            sceneSettings: { backgroundColor: [1, 1, 1, 1], doShadow: true },
        })
    );

    it("fades what appears, halfway between the two keyframes", () => {
        const { movie, stage } = compileMovie(movieOf(keyframeFromSnapshot(ribbons), keyframeFromSnapshot(surface)));
        const ids = stageIds(stage);
        const halfway = sampleMovie(movie, 1.5);
        expect(halfway.opacity[ids.CRs]).toBe(1);
        expect(halfway.opacity[ids.MolecularSurface]).toBeCloseTo(0.5);
        // And the background, a quantity, goes with it
        expect(halfway.scene.backgroundColor[0]).toBeCloseTo(0.5);
    });

    it("takes the quantities a look does not mention at their defaults", () => {
        const quantities = quantitiesOfLook(look([]));
        expect(quantities.specularPower).toBe(64);
        expect(quantities.blurDepth).toBe(0);
        expect(quantities.backgroundColor).toHaveLength(4);
    });

    it("gives a camera-only keyframe the look of the keyframe before", () => {
        const { looks, fades, movie } = compileMovie(movieOf(keyframeFromSnapshot(surface), cameraOnly(3)));
        expect(looks[1]).toBe(looks[0]);
        expect(fades[1]).toEqual(fades[0]);
        // Nothing fades on the way, and nothing is cut on arriving
        expect(sampleMovie(movie, 1.5).opacity).toEqual(fades[0]);
    });

    it("carries neither the looks nor the pictures", () => {
        const { movie } = compileMovie(movieOf({ ...keyframeFromSnapshot(ribbons), thumbnail: "data:image/jpeg;base64,AAAA" }));
        expect(movie.keyframes[0].look).toBeUndefined();
        expect(movie.keyframes[0].thumbnail).toBeUndefined();
    });

    it("says a keyframe is reached only once the move to it has arrived", () => {
        // What cannot be interpolated - here, shadows - changes on arriving, not on the way
        const { movie } = compileMovie(movieOf(keyframeFromSnapshot(ribbons), keyframeFromSnapshot(surface)));
        expect(sampleMovie(movie, 0).keyframe).toBe(0);
        expect(sampleMovie(movie, 2.99).keyframe).toBe(0);
        expect(sampleMovie(movie, 3).keyframe).toBe(1);
    });

    it("lets a fade authored by hand say how solid a look's representation is", () => {
        // A movie made in the movie scene, whose scene became the look of its first keyframe:
        // its sliders named the scene's representations by the ids the look knows them under
        const movieScene = look([representation("ribbons", "CRs"), representation("surface", "MolecularSurface", { fade: 0 })]);
        const document = movieOf(withLook({ ...cameraOnly(1), opacity: { surface: 0 } }, movieScene), {
            ...cameraOnly(2),
            opacity: { surface: 1 },
        });
        const { stage, fades } = compileMovie(document);
        // On the stage although its look saved it faded out: a keyframe fades it in
        const ids = stageIds(stage);
        expect(fades.map(fade => fade[ids.MolecularSurface])).toEqual([0, 1]);
        expect(fades.map(fade => fade[ids.CRs])).toEqual([1, 1]);
    });
});

describe("the stage at a keyframe", () => {
    const ribbons = snapshot(look([representation("ribbons", "CRs")], { sceneSettings: { doShadow: false } }));
    const surface = snapshot(look([representation("surface", "MolecularSurface")], { sceneSettings: { doShadow: true } }));
    const compiled = compileMovie(movieOf(keyframeFromSnapshot(ribbons), keyframeFromSnapshot(surface)));

    it("has each representation as faded as the keyframe has it", () => {
        const fadeOf = (index: number) =>
            Object.fromEntries(
                stageAt(compiled, index).sections.representations.map(({ params }) => [params.representationStyle, params.fade ?? 1])
            );
        expect(fadeOf(0)).toEqual({ CRs: 1, MolecularSurface: 0 });
        expect(fadeOf(1)).toEqual({ CRs: 0, MolecularSurface: 1 });
    });

    it("has the settings of the keyframe's look", () => {
        expect(stageAt(compiled, 0).sections.sceneSettings.doShadow).toBe(false);
        expect(stageAt(compiled, 1).sections.sceneSettings.doShadow).toBe(true);
    });

    it("draws the same thing at every keyframe", () => {
        const drawn = (index: number) => stageAt(compiled, index).sections.representations.map(({ params }) => params.uniqueId);
        expect(drawn(1)).toEqual(drawn(0));
    });
});
