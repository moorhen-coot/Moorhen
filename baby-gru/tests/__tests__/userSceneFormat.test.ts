/**
 * Reading a scene from a session file, and telling whether two saved representations draw the same
 * (src/store/userSceneFormat.ts, .roadmaps/map-display.md, .roadmaps/sessions-to-scenes.md): records that cannot
 * be drawn are dropped, and fields a record was saved without - added to the format since - get their defaults.
 */
import { drawnKey, drawnShapeKey, fromFileEntry } from "../../src/store/userSceneFormat";
import type { RepresentationBackup } from "../../src/utils/Representation/RepresentationBuilder";
import { ADDED_BACKUP_FIELD_DEFAULTS, completeRepresentationBackup } from "../../src/utils/Representation/representationBackupDefaults";
import { defaultWormOptions } from "../../src/utils/Representation/wormRadii";

const record = {
    id: "rep-1",
    mapUid: "map-1",
    visible: true,
    contourLevel: 0.4,
    radius: { local: 15, full: 60 },
    style: "lines",
    alpha: { lines: 1, "lit-lines": 1, solid: 0.5, slice: 1 },
    colour: { r: 1, g: 0, b: 0 },
    positiveColour: null,
    negativeColour: null,
    colourByMap: null,
    colourShift: null,
    originLock: null,
    slice: null,
    viewDependentTransparency: false,
};

describe("a scene's maps section, read from a file", () => {
    test("keeps the records as saved, and the maps the scene knew", () => {
        const scene = fromFileEntry({
            id: "custom-1",
            name: "Figure",
            objects: { molecules: {}, maps: { "map-1": "map.mtz", "map-2": 42 as unknown as string } },
            sections: { maps: [record] },
        });
        expect(scene.content.sections.maps).toEqual([record]);
        expect(scene.content.objects.maps).toEqual({ "map-1": "map.mtz" });
    });

    test("keeps the centre an unlocked record remembers, if it is a point and the record is unlocked", () => {
        const read = (maps: unknown[]) =>
            fromFileEntry({ id: "custom-1", name: "Figure", objects: { molecules: {}, maps: {} }, sections: { maps } as never }).content
                .sections.maps;
        expect(read([{ ...record, unlockedCentre: [1, 2, 3] }])).toStrictEqual([{ ...record, unlockedCentre: [1, 2, 3] }]);
        expect(read([{ ...record, unlockedCentre: "here" }])).toStrictEqual([record]);
        const locked = { ...record, originLock: { centre: [4, 5, 6] } };
        expect(read([{ ...locked, unlockedCentre: [1, 2, 3] }])).toStrictEqual([locked]);
    });

    test("drops records that cannot be drawn, and gives the others the fields they were saved without", () => {
        const { colourByMap, originLock, slice, positiveColour, negativeColour, ...older } = record;
        const scene = fromFileEntry({
            id: "custom-1",
            name: "Figure",
            objects: { molecules: {}, maps: { "map-1": "map.mtz" } },
            sections: {
                maps: [
                    older,
                    { ...record, id: 7 },
                    { ...record, id: "no-level", contourLevel: "high" },
                    { ...record, id: "bad-slice", slice: { origin: [0, 0], orientation: [] }, colourByMap: { mapUid: "map-2" } },
                ] as never,
            },
        });
        expect(scene.content.sections.maps).toEqual([
            { ...older, colourByMap, originLock, slice, positiveColour, negativeColour },
            { ...record, id: "bad-slice" },
        ]);
    });

    test("keeps a colour shift as saved, and reads a malformed one as none", () => {
        const scene = fromFileEntry({
            id: "custom-1",
            name: "Figure",
            objects: { molecules: {}, maps: { "map-1": "map.mtz" } },
            sections: {
                maps: [
                    { ...record, id: "shifted", colourShift: { lighter: 10, hue: 20 } },
                    { ...record, id: "bad-shift", colourShift: { lighter: "lots" } },
                ] as never,
            },
        });
        expect(scene.content.sections.maps.map(item => item.colourShift)).toEqual([{ lighter: 10, hue: 20 }, null]);
    });

    test("drops records that cannot be contoured: empty or partial radii, an unknown style; fills opacities in", () => {
        const scene = fromFileEntry({
            id: "custom-1",
            name: "Figure",
            objects: { molecules: {}, maps: { "map-1": "map.mtz" } },
            sections: {
                maps: [
                    { ...record, id: "no-radius", radius: {} },
                    { ...record, id: "half-radius", radius: { local: 15 } },
                    { ...record, id: "bad-style", style: "sparkles" },
                    { ...record, id: "some-alpha", alpha: { solid: 0.5 } },
                    { ...record, id: "bad-colouring", colourByMap: { mapUid: "map-2", gradient: [] } },
                ] as never,
            },
        });
        expect(scene.content.sections.maps.map(item => item.id)).toEqual(["some-alpha", "bad-colouring"]);
        expect(scene.content.sections.maps[0].alpha).toEqual({ lines: 1, "lit-lines": 1, solid: 0.5, slice: 1 });
        // A colouring map without its range: not coloured by it
        expect(scene.content.sections.maps[1].colourByMap).toBeNull();
    });

    test("is absent in a scene saved before maps were in scenes: the shown maps are kept", () => {
        const scene = fromFileEntry({ id: "custom-1", name: "Figure", objects: { molecules: {} }, sections: { representations: [] } });
        expect(scene.content.sections.maps).toBeUndefined();
        expect(scene.content.objects.maps).toBeUndefined();
    });
});

/** A representation as it is saved now: every field */
const saved: RepresentationBackup = {
    representationStyle: "MolecularSurface",
    ruleType: "molecule",
    cid: "/*/*/*/*:*",
    chainName: null,
    sequenceResidueRange: null,
    notHOH: false,
    notH: false,
    sideChainOnly: false,
    restrictToNeighbours: false,
    excludeNeighbours: false,
    neighboursCid: "",
    neighboursDistance: 6,
    neighboursMoleculeUid: "",
    hbondedTo: false,
    useDefaultColours: true,
    colourMode: "custom",
    colour: "",
    applyColourToNonCarbonAtoms: false,
    ncsColourRule: null,
    colourRules: null,
    bondOptions: null,
    m2tParams: null,
    residueEnvironmentOptions: null,
    gaussianSurfaceSettings: null,
    wormOptions: null,
    nonCustomOpacity: 1,
    viewDependentTransparency: false,
    uniqueId: "rep-1",
    isCustom: true,
    visible: true,
    interfaceVisible: true,
    propertyFilter: false,
    propertyRange: [0, 100],
    propertyName: "tempFactor",
    propertyRangeMode: "within",
    surfaceChainsSeparate: false,
    surfaceExcludeBondedLigands: false,
    surfaceExcludeFreeLigands: true,
    tag: null,
};

/** The same, as a Moorhen older than `fields` wrote it */
const without = (params: RepresentationBackup, fields: string[]): RepresentationBackup =>
    Object.fromEntries(Object.entries(params).filter(([field]) => !fields.includes(field))) as unknown as RepresentationBackup;

const ADDED_FIELDS = Object.keys(ADDED_BACKUP_FIELD_DEFAULTS);

describe("a representation saved before some of its fields existed", () => {
    const older = without(saved, ADDED_FIELDS);

    test("draws the same as one saved now with those fields at their defaults, at any opacity too", () => {
        expect(ADDED_FIELDS.length).toBeGreaterThan(0);
        expect(Object.keys(older).length).toBe(Object.keys(saved).length - ADDED_FIELDS.length);
        expect(drawnKey("mol-1", older, null)).toBe(drawnKey("mol-1", saved, null));
        expect(drawnShapeKey("mol-1", older, null)).toBe(drawnShapeKey("mol-1", saved, null));
        expect(drawnShapeKey("mol-1", { ...older, nonCustomOpacity: 0.4 }, null)).toBe(drawnShapeKey("mol-1", saved, null));
    });

    test.each(ADDED_FIELDS)("draws the same without %s alone", field => {
        expect(drawnKey("mol-1", without(saved, [field]), null)).toBe(drawnKey("mol-1", saved, null));
    });

    test("does not draw the same as one with such a field off its default", () => {
        const edgeDense = { ...saved, nonCustomOpacity: 0.4, viewDependentTransparency: true };
        expect(drawnKey("mol-1", { ...older, nonCustomOpacity: 0.4 }, null)).not.toBe(drawnKey("mol-1", edgeDense, null));
        const filtered: RepresentationBackup = { ...saved, propertyFilter: true, propertyRange: [0, 40] };
        expect(drawnKey("mol-1", older, null)).not.toBe(drawnKey("mol-1", filtered, null));
        expect(drawnShapeKey("mol-1", older, null)).not.toBe(drawnShapeKey("mol-1", filtered, null));
    });

    test("gets them when read from a file, and is left as saved otherwise", () => {
        const scene = fromFileEntry({
            id: "snapshot-1",
            name: "Snapshot 1",
            objects: { molecules: { "mol-1": "molecule.pdb" } },
            sections: { representations: [{ moleculeUniqueId: "mol-1", params: older }] },
        });
        expect(scene.content.sections.representations).toEqual([{ moleculeUniqueId: "mol-1", params: saved }]);
        expect(older).not.toHaveProperty("viewDependentTransparency");
    });

    test("keeps the values it has for them", () => {
        const set: RepresentationBackup = {
            ...saved,
            viewDependentTransparency: true,
            propertyRange: [5, 20],
            propertyRangeMode: "outside",
        };
        expect(completeRepresentationBackup(set)).toEqual(set);
    });
});

describe("two saved representations", () => {
    test("draw the same whatever order their fields were written in, at any depth", () => {
        const bondOptions = { width: 0.1, atomRadiusBondRatio: 1, showAniso: false, showOrtep: false, showHs: true, smoothness: 1 };
        const reversed = <T extends object>(item: T) => Object.fromEntries(Object.entries(item).reverse()) as T;
        const one = { ...saved, bondOptions } as RepresentationBackup;
        const other = { ...reversed(saved), bondOptions: reversed(bondOptions) } as RepresentationBackup;
        expect(Object.keys(other)).not.toEqual(Object.keys(one));
        expect(drawnKey("mol-1", other, [])).toBe(drawnKey("mol-1", one, []));
        expect(drawnShapeKey("mol-1", other, [])).toBe(drawnShapeKey("mol-1", one, []));
    });

    test("still differ by what they draw, and not by their ids, visibility or fade", () => {
        expect(drawnKey("mol-1", { ...saved, uniqueId: "rep-2", visible: false, interfaceVisible: false, fade: 0.3 }, null)).toBe(
            drawnKey("mol-1", saved, null)
        );
        expect(drawnKey("mol-1", { ...saved, cid: "//A" }, null)).not.toBe(drawnKey("mol-1", saved, null));
        expect(drawnKey("mol-2", saved, null)).not.toBe(drawnKey("mol-1", saved, null));
        expect(drawnKey("mol-1", { ...saved, nonCustomOpacity: 0.4 }, null)).not.toBe(drawnKey("mol-1", saved, null));
        expect(drawnShapeKey("mol-1", { ...saved, nonCustomOpacity: 0.4 }, null)).toBe(drawnShapeKey("mol-1", saved, null));
    });
});

describe("a worm saved with its own options, before some of them existed", () => {
    test("has the others at their defaults, as the representation built from it does", () => {
        const worm = { ...saved, representationStyle: "Worm", wormOptions: defaultWormOptions() } as RepresentationBackup;
        const older = { ...worm, wormOptions: { radiusSource: "b-factor", bFactorScale: 0.05 } } as unknown as RepresentationBackup;
        expect(completeRepresentationBackup(older)).toEqual(worm);
        expect(drawnKey("mol-1", older, null)).toBe(drawnKey("mol-1", worm, null));
        // With the general options: not given any of its own
        expect(completeRepresentationBackup({ ...worm, wormOptions: null }).wormOptions).toBeNull();
    });
});
