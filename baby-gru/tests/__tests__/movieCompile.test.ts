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
import type { MapRepresentationData } from "../../src/utils/Representation/mapRepresentationData";
import { sampleMovie } from "../../src/utils/cameraPath";
import type { Keyframe } from "../../src/utils/cameraPath";
import {
    compileMovie,
    keyframeFromScreen,
    keyframeFromSnapshot,
    lookAt,
    lookFades,
    lookNamesInForce,
    lookOfScreen,
    looksInForce,
    movieHasLooks,
    quantitiesOfLook,
    slabOfLook,
    stageAt,
    withLook,
    lookLeaving,
    slabModeOf,
    withOpenSlab,
} from "../../src/utils/movieCompile";
import { slabForZoom } from "../../src/WebGLgComponents/slab";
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
        // The fog starts a third of the way through the slab, not at its front
        expect(slab).toEqual({ clipFront: 16, clipBack: 42, fogFront: expect.closeTo(16 - 58 / 3, 9), fogBack: 42 });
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

describe("map representations in looks", () => {
    const mapRecord = (id: string, changes: Partial<MapRepresentationData> = {}): MapRepresentationData => ({
        id,
        mapUid: "map-1",
        visible: true,
        contourLevel: 1,
        radius: { local: 15, full: 60 },
        style: "lines",
        alpha: { lines: 1, "lit-lines": 1, solid: 1, slice: 1 },
        colour: { r: 0.3, g: 0.3, b: 0.7 },
        positiveColour: null,
        negativeColour: null,
        colourShift: null,
        colourByMap: null,
        originLock: null,
        slice: null,
        viewDependentTransparency: false,
        ...changes,
    });
    const withMaps = (...maps: MapRepresentationData[]): SceneContent => {
        const content = snapshot(look([representation("ribbons", "CRs")], { maps }));
        return { ...content, objects: { ...content.objects, maps: { "map-1": "density.mtz" } } };
    };
    const compileOf = (...contents: SceneContent[]) => compileMovie(movieOf(...contents.map(content => keyframeFromSnapshot(content))));
    /** The stage's map representations at a keyframe, as level: [visible, fade] */
    const mapsAt = (compiled: ReturnType<typeof compileMovie>, index: number) =>
        Object.fromEntries(stageAt(compiled, index).sections.maps.map(record => [record.contourLevel, [record.visible, record.fade ?? 1]]));

    it("puts a map shown in one look only on the stage throughout, faded out where it is not shown", () => {
        const compiled = compileOf(withMaps(mapRecord("a", { visible: false })), withMaps(mapRecord("a")));
        expect(compiled.stage.sections.maps.length).toBe(1);
        const [staged] = compiled.stage.sections.maps;
        expect(staged.visible).toBe(true);
        expect(staged.id).not.toBe("a");
        expect(compiled.fades.map(fades => fades[staged.id])).toEqual([0, 1]);
        expect(mapsAt(compiled, 0)).toEqual({ 1: [true, 0] });
        expect(mapsAt(compiled, 1)).toEqual({ 1: [true, 1] });
        // And the player interpolates it like any other opacity
        expect(sampleMovie(compiled.movie, 1.5).opacity[staged.id]).toBeCloseTo(0.5);
    });

    it("gives a map at another level a second representation: the two cross-fade", () => {
        const compiled = compileOf(withMaps(mapRecord("a")), withMaps(mapRecord("a", { contourLevel: 2 })));
        expect(compiled.stage.sections.maps.map(record => record.contourLevel)).toEqual([1, 2]);
        expect(mapsAt(compiled, 0)).toEqual({ 1: [true, 1], 2: [true, 0] });
        expect(mapsAt(compiled, 1)).toEqual({ 1: [true, 0], 2: [true, 1] });
    });

    it("keeps one representation for what two looks draw the same, whatever their ids and unused settings", () => {
        const compiled = compileOf(
            withMaps(mapRecord("a")),
            // Another id, and another opacity for a style it is not drawn in
            withMaps(mapRecord("b", { alpha: { lines: 1, "lit-lines": 1, solid: 0.4, slice: 1 } }))
        );
        expect(compiled.stage.sections.maps.length).toBe(1);
        expect(mapsAt(compiled, 0)).toEqual(mapsAt(compiled, 1));
    });

    it("leaves a map no look shows hidden, and not animated", () => {
        const compiled = compileOf(
            withMaps(mapRecord("a", { visible: false, hiddenWithMap: true })),
            withMaps(mapRecord("a", { visible: false }))
        );
        const [staged] = compiled.stage.sections.maps;
        expect(staged.visible).toBe(false);
        expect(staged.hiddenWithMap).toBe(true);
        expect(compiled.fades.every(fades => !(staged.id in fades))).toBe(true);
    });

    it("cuts a 2D slice on arriving: the map draws it, so it cannot fade", () => {
        const slice = { nodalLines: false, contourSpacing: "linear" } as MapRepresentationData["slice"];
        const compiled = compileOf(withMaps(mapRecord("a")), withMaps(mapRecord("a", { style: "slice", slice })));
        const sliceRecord = compiled.stage.sections.maps.find(record => record.style === "slice");
        const at = (index: number) => stageAt(compiled, index).sections.maps.find(record => record.id === sliceRecord.id);
        expect(at(0).visible).toBe(false);
        expect(at(1).visible).toBe(true);
        expect(compiled.fades.every(fades => !(sliceRecord.id in fades))).toBe(true);
        // The mesh it replaces fades out
        const mesh = compiled.stage.sections.maps.find(record => record.style === "lines");
        expect(compiled.fades.map(fades => fades[mesh.id])).toEqual([1, 0]);
    });

    it("gives the player each keyframe's look with the stage's maps, so arriving changes no representation", () => {
        const compiled = compileOf(withMaps(mapRecord("a")), withMaps(mapRecord("a", { contourLevel: 2 })));
        const ids = (index: number) => compiled.looks[index].sections.maps.map(record => record.id);
        expect(ids(0)).toEqual(compiled.stage.sections.maps.map(record => record.id));
        expect(ids(1)).toEqual(ids(0));
        expect(compiled.looks[1].sections.maps.map(record => record.fade ?? 1)).toEqual([0, 1]);
        expect(compiled.looks[0].objects.maps).toEqual({ "map-1": "density.mtz" });
    });

    it("keeps the maps of the keyframe before in a look that says nothing about maps", () => {
        const silent = snapshot(look([representation("ribbons", "CRs")]));
        const compiled = compileOf(withMaps(mapRecord("a")), silent);
        expect(mapsAt(compiled, 1)).toEqual({ 1: [true, 1] });
    });

    it("leaves the looks alone when none has maps", () => {
        const plain = snapshot(look([representation("ribbons", "CRs")]));
        const keyframe = keyframeFromSnapshot(plain);
        const compiled = compileMovie(movieOf(keyframe));
        expect(compiled.looks[0]).toBe(keyframe.look);
        expect(compiled.stage.sections.maps).toBeUndefined();
    });

    it("keeps the fade a look was saved with", () => {
        const compiled = compileOf(withMaps(mapRecord("a", { fade: 0.5 })), withMaps(mapRecord("a")));
        expect(compiled.stage.sections.maps.length).toBe(1);
        expect(compiled.stage.sections.maps[0].fade).toBeUndefined();
        expect(mapsAt(compiled, 0)).toEqual({ 1: [true, 0.5] });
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

describe("a keyframe made from the screen", () => {
    const shown = snapshot(look([representation("ribbons", "CRs"), representation("surface", "MolecularSurface", { fade: 0.5 })]));

    it("is the view it was captured with and a copy of all that is shown, without the camera", () => {
        const keyframe = keyframeFromScreen(
            { ...cameraOnly(2), opacity: { ribbons: 0.3 }, scene: { backgroundColor: [1, 1, 1, 1] } as Keyframe["scene"] },
            shown
        );
        expect(keyframe.zoom).toBe(2);
        expect(keyframe.look.sections.representations.map(({ params }) => params.uniqueId)).toEqual(["ribbons", "surface"]);
        expect(keyframe.look).not.toHaveProperty("camera");
        expect(keyframe.look.sections.representations[0]).not.toBe(shown.sections.representations[0]);
        // Neither fades nor quantities of its own: the compile reads both from the look
        expect(keyframe).not.toHaveProperty("opacity");
        expect(keyframe).not.toHaveProperty("scene");
        expect(keyframe).not.toHaveProperty("lookName");
    });

    it("compiles like a keyframe from a snapshot of the same thing", () => {
        const fromScreen = compileMovie(movieOf(keyframeFromScreen(cameraOnly(1), shown)));
        expect(fromScreen.stage.sections.representations).toHaveLength(2);
        expect(Object.values(fromScreen.fades[0]).sort()).toEqual([0.5, 1]);
    });

    it("leaves out what the stage has for the other keyframes, when taken with the stage shown", () => {
        const onStage = look(
            [
                representation("movie-stage-1", "CRs"),
                representation("movie-stage-2", "MolecularSurface", { fade: 0 }),
                // Not the stage's: the user's own, whatever it is faded to
                representation("mine", "VdwSpheres", { fade: 0 }),
                // Hidden by the look, not faded out by the stage
                representation("movie-stage-3", "CBs", { visible: false }),
            ],
            {
                maps: [
                    { id: "movie-stage-map-1", mapUid: "map-1", visible: true, style: "lines" },
                    { id: "movie-stage-map-2", mapUid: "map-1", visible: true, style: "solid", fade: 0 },
                ] as unknown as MapRepresentationData[],
            }
        );
        const taken = lookOfScreen(onStage);
        expect(taken.sections.representations.map(({ params }) => params.uniqueId)).toEqual(["movie-stage-1", "mine", "movie-stage-3"]);
        // A map keeps its representation, hidden: one left with none would be given a default one
        expect(taken.sections.maps.map(record => [record.id, record.visible, record.fade])).toEqual([
            ["movie-stage-map-1", true, undefined],
            ["movie-stage-map-2", false, undefined],
        ]);
    });
});

describe("what a keyframe shows, alone", () => {
    const ribbons = keyframeFromSnapshot(snapshot(look([representation("ribbons", "CRs")])));
    const surface = keyframeFromSnapshot(snapshot(look([representation("surface", "MolecularSurface", { fade: 0.5 })])));

    it("is its own look, and nothing of the other keyframes'", () => {
        const { keyframes } = movieOf(ribbons, surface).path;
        expect(lookAt(keyframes, 0)).toBe(keyframes[0].look);
        expect(lookAt(keyframes, 1)).toBe(keyframes[1].look);
        expect(lookAt(keyframes, 1).sections.representations.map(({ params }) => params.uniqueId)).toEqual(["surface"]);
    });

    it("is the look of the keyframe before for one that only moves the camera (an older movie)", () => {
        const { keyframes } = movieOf(ribbons, cameraOnly(2), surface).path;
        expect(lookAt(keyframes, 1)).toBe(keyframes[0].look);
    });

    it("is nothing in a movie without looks: the movie scene is shown as it stands", () => {
        expect(lookAt(movieOf(cameraOnly(1), cameraOnly(2)).path.keyframes, 1)).toBeNull();
    });

    it("has the fades set by hand on that keyframe", () => {
        const { keyframes } = movieOf(ribbons, { ...cameraOnly(2), opacity: { ribbons: 0.25, other: 0.5 } }).path;
        expect(lookFades(lookAt(keyframes, 0))).toEqual({ ribbons: 1 });
        expect(lookFades(lookAt(keyframes, 1))).toEqual({ ribbons: 0.25 });
        // The look itself is not changed
        expect(keyframes[0].look.sections.representations[0].params.fade).toBeUndefined();
    });

    it("gives how solid each of its representations is", () => {
        expect(lookFades(surface.look)).toEqual({ surface: 0.5 });
    });
});

describe("the same thing at another opacity", () => {
    const surface = (id: string, overrides: Partial<RepresentationBackup> = {}) => representation(id, "MolecularSurface", overrides);
    const compiledOf = (...looks: SceneContent[]) =>
        compileMovie(movieOf(...looks.map(content => keyframeFromSnapshot(snapshot(content)))));
    const fadesOf = (compiled: ReturnType<typeof compileMovie>) => compiled.fades.map(fades => Object.values(fades));

    it("is one representation of the stage, as solid as the most solid look has it, fading to the other's opacity", () => {
        const compiled = compiledOf(look([surface("a", { nonCustomOpacity: 1 })]), look([surface("b", { nonCustomOpacity: 0.8 })]));
        expect(compiled.stage.sections.representations).toHaveLength(1);
        expect(compiled.stage.sections.representations[0].params.nonCustomOpacity).toBe(1);
        expect(fadesOf(compiled)).toEqual([[1], [0.8]]);
        // The player goes from one to the other: never through nothing
        expect(compiled.movie.keyframes.map(keyframe => Object.values(keyframe.opacity))).toEqual([[1], [0.8]]);
    });

    it("whichever look comes first, and whatever the most solid is", () => {
        const compiled = compiledOf(
            look([surface("a", { nonCustomOpacity: 0.4 })]),
            look([surface("b", { nonCustomOpacity: 0.8 })]),
            look([surface("c", { nonCustomOpacity: 0.2, fade: 0.5 })])
        );
        expect(compiled.stage.sections.representations).toHaveLength(1);
        expect(compiled.stage.sections.representations[0].params.nonCustomOpacity).toBe(0.8);
        const [[first], [second], [third]] = fadesOf(compiled);
        expect([first, second]).toEqual([0.5, 1]);
        // Its own opacity as a share of the stage's, times the fade the look saved it with
        expect(third).toBeCloseTo(0.125);
    });

    it("leaves a representation the looks agree on as they have it: what is on screen is kept", () => {
        const compiled = compiledOf(look([surface("a", { nonCustomOpacity: 0.8 })]), look([surface("b", { nonCustomOpacity: 0.8 })]));
        const [{ params }] = compiled.stage.sections.representations;
        expect(params.nonCustomOpacity).toBe(0.8);
        expect(fadesOf(compiled)).toEqual([[1], [1]]);
        // Nothing said about opacity stays unsaid
        const unsaid = compiledOf(look([surface("a")]), look([surface("b")]));
        expect(unsaid.stage.sections.representations[0].params).not.toHaveProperty("nonCustomOpacity");
    });

    it("takes the edge-on thickening of the see-through one: it does nothing to the solid one", () => {
        const compiled = compiledOf(
            look([surface("a", { nonCustomOpacity: 1, viewDependentTransparency: false })]),
            look([surface("b", { nonCustomOpacity: 0.5, viewDependentTransparency: true })])
        );
        expect(compiled.stage.sections.representations).toHaveLength(1);
        expect(compiled.stage.sections.representations[0].params).toMatchObject({ nonCustomOpacity: 1, viewDependentTransparency: true });
        expect(fadesOf(compiled)).toEqual([[1], [0.5]]);
    });

    it("keeps apart two see-through ones that differ in edge-on thickening: they do not look the same", () => {
        const compiled = compiledOf(
            look([surface("a", { nonCustomOpacity: 0.5, viewDependentTransparency: false })]),
            look([surface("b", { nonCustomOpacity: 0.5, viewDependentTransparency: true })])
        );
        expect(compiled.stage.sections.representations).toHaveLength(2);
    });

    it("keeps apart what differs in anything else: another colour is another representation", () => {
        const compiled = compiledOf(
            look([surface("a", { nonCustomOpacity: 1 })]),
            look([
                surface("b", {
                    nonCustomOpacity: 0.8,
                    useDefaultColours: false,
                    colourRules: [rule("#ff0000")] as RepresentationBackup["colourRules"],
                }),
            ])
        );
        expect(compiled.stage.sections.representations).toHaveLength(2);
        expect(fadesOf(compiled).map(fades => [...fades].sort())).toEqual([
            [0, 1],
            [0, 1],
        ]);
    });

    it("scales a fade set by hand on a keyframe the same way", () => {
        const solid = keyframeFromSnapshot(snapshot(look([surface("a", { nonCustomOpacity: 1 })])));
        const seeThrough = keyframeFromSnapshot(snapshot(look([surface("b", { nonCustomOpacity: 0.5 })])));
        const compiled = compileMovie(movieOf(solid, { ...seeThrough, opacity: { b: 0.5 } }));
        expect(fadesOf(compiled)).toEqual([[1], [0.25]]);
    });
});

describe("a look once a move has left its keyframe for the next", () => {
    const item = (uniqueId: string, more: Record<string, unknown> = {}) => ({ uniqueId, ...more });
    const withLists = (vectors: unknown[], annotations: unknown[], threeDObjects: unknown[], settings = {}) =>
        look([representation("a", "CRs")], {
            vectors,
            annotations,
            threeDObjects,
            sceneSettings: settings,
        } as unknown as Partial<SceneContent["sections"]>);

    it("has lost the vectors, annotations and 3D objects the next keyframe does not have", () => {
        const here = withLists([item("arrow"), item("distance")], [item("label")], [item("sphere"), item("cube")]);
        const next = withLists([item("distance")], [], [item("cube"), item("cone")]);
        const leaving = lookLeaving(here, next);
        expect(leaving.sections.vectors).toEqual([item("distance")]);
        expect(leaving.sections.annotations).toEqual([]);
        // What the next keyframe adds is not here yet: it comes on arriving
        expect(leaving.sections.threeDObjects).toEqual([item("cube")]);
    });

    it("keeps what both have as this keyframe has it: one the next has changed changes on arriving", () => {
        const here = withLists([item("arrow", { visible: true, labelText: "here" })], [], []);
        const next = withLists([item("arrow", { visible: false, labelText: "there" })], [], []);
        expect(lookLeaving(here, next).sections.vectors).toEqual([item("arrow", { visible: true, labelText: "here" })]);
    });

    it("keeps its modes, its representations and its maps: they are the next keyframe's on arriving", () => {
        const here = withLists([item("arrow")], [], [], { doShadow: false });
        const next = withLists([], [], [], { doShadow: true });
        const leaving = lookLeaving(here, next);
        expect(leaving.sections.sceneSettings).toBe(here.sections.sceneSettings);
        expect(leaving.sections.representations).toBe(here.sections.representations);
        expect(leaving.objects).toBe(here.objects);
    });

    it("keeps the very lists where nothing goes, so that showing it again rebuilds nothing", () => {
        const here = withLists([item("arrow")], [item("label")], [item("sphere")]);
        const next = withLists([item("arrow"), item("other")], [item("label")], [item("sphere")]);
        const leaving = lookLeaving(here, next);
        expect(leaving.sections.vectors).toBe(here.sections.vectors);
        expect(leaving.sections.annotations).toBe(here.sections.annotations);
        expect(leaving.sections.threeDObjects).toBe(here.sections.threeDObjects);
    });

    it("keeps a list whole when the next look says nothing about it, as showing that look would", () => {
        const here = withLists([item("arrow")], [item("label")], [item("sphere")]);
        // Saved before vectors, annotations and 3D objects were in scenes
        const older = look([representation("a", "CRs")]);
        expect(lookLeaving(here, older).sections).toEqual(here.sections);
        expect(lookLeaving(older, here).sections.vectors).toBeUndefined();
    });

    it("has clipping and fog on when the next keyframe has: its planes are to be seen sliding in", () => {
        const here = withLists([], [], [], { doClip: false, doFog: false, doShadow: true });
        const clipping = withLists([], [], [], { doFog: false });
        expect(lookLeaving(here, clipping).sections.sceneSettings).toEqual({ doClip: true, doFog: false, doShadow: true });
        // Both are on unless a look says otherwise
        expect(lookLeaving(here, withLists([], [], [])).sections.sceneSettings).toEqual({ doClip: true, doFog: true, doShadow: true });
        // Towards a keyframe that turns them off they stay on: they slide out, and are off on arriving
        expect(lookLeaving(clipping, here).sections.sceneSettings).toBe(clipping.sections.sceneSettings);
    });

    it("changes neither look", () => {
        const here = withLists([item("arrow")], [], []);
        const next = withLists([], [], []);
        const before = JSON.stringify([here, next]);
        lookLeaving(here, next);
        expect(JSON.stringify([here, next])).toBe(before);
    });
});

describe("how a keyframe holds its clip planes and its fog", () => {
    const settings = (sceneSettings: Record<string, unknown>) =>
        look([representation("a", "CRs")], { sceneSettings } as unknown as Partial<SceneContent["sections"]>);
    const manual = { autoClip: false, clipStart: 5, clipEnd: 30, autoFog: false, fogStart: 240, fogEnd: 300 };

    it("is on auto where its look is, and then where its zoom puts them whatever it was captured with", () => {
        const captured = { ...cameraOnly(2), look: settings({ autoFog: false, fogStart: 240, fogEnd: 300 }) };
        const [compiled] = compileMovie(movieOf(captured)).movie.keyframes;
        expect(compiled.slabMode).toEqual({ clip: "auto", fog: "set" });
        expect([compiled.clipFront, compiled.clipBack]).toEqual([slabForZoom(2).clipFront, slabForZoom(2).clipBack]);
        // Set by hand: as the keyframe has it
        expect([compiled.fogFront, compiled.fogBack]).toEqual([captured.fogFront, captured.fogBack]);
    });

    it("is as it was set where the look sets them", () => {
        const keyframe = keyframeFromSnapshot(snapshot(settings(manual), 2));
        const [compiled] = compileMovie(movieOf(keyframe)).movie.keyframes;
        expect(compiled.slabMode).toEqual({ clip: "set", fog: "set" });
        expect([compiled.clipFront, compiled.clipBack]).toEqual([5, 30]);
    });

    it("is off where the look in force turns them off, its own or the one it keeps", () => {
        const off = keyframeFromSnapshot(snapshot(settings({ doClip: false }), 1));
        const compiled = compileMovie(movieOf(off, cameraOnly(1))).movie.keyframes;
        expect(compiled.map(keyframe => keyframe.slabMode)).toEqual([
            { clip: "off", fog: "auto" },
            // A view alone: off as the look it keeps is, and its fog the one it was captured with
            { clip: "off", fog: "set" },
        ]);
        expect(compiled[1].fogFront).toBe(cameraOnly(1).fogFront);
        expect(slabModeOf(cameraOnly(1), null)).toEqual({ clip: "set", fog: "set" });
    });

    it("puts the planes that are off just clear of everything drawn, from where the keyframe looks", () => {
        const off = keyframeFromSnapshot(snapshot(settings({ doClip: false, doFog: false }), 1));
        const on = keyframeFromSnapshot(snapshot(settings(manual), 1));
        const { movie } = compileMovie(movieOf(off, on));
        const origins: number[][] = [];
        const open = withOpenSlab(movie, origin => (origins.push(origin), 100));
        const [waiting, clipping] = open.keyframes;
        // Asked of the keyframes that need it only
        expect(origins).toEqual([[1, 2, 3]]);
        expect(waiting.clipFront).toBeGreaterThan(100);
        expect(waiting.clipBack).toBe(waiting.clipFront);
        // The fog starts behind all of it: nothing is in it
        expect(-waiting.fogFront).toBeGreaterThan(100);
        expect(waiting.fogBack).toBeGreaterThan(-waiting.fogFront);
        expect(clipping).toBe(movie.keyframes[1]);
        expect(movie.keyframes[0].clipFront).not.toBe(waiting.clipFront);
    });

    it("is the movie itself where no keyframe is off", () => {
        const { movie } = compileMovie(movieOf(keyframeFromSnapshot(snapshot(settings(manual), 1))));
        expect(withOpenSlab(movie, () => 100)).toBe(movie);
    });
});
