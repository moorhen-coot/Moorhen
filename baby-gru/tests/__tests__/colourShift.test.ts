/**
 * A map representation's colour shift (src/utils/Representation/colourShift.ts): drawn in its record's colour made
 * lighter and turned in hue in CIELAB, so a preset's surface follows the colour picked for the whole map.
 */
import { drawnColours, shiftColour } from "../../src/utils/Representation/colourShift";
import { MAP_REPRESENTATION_PRESETS, presetRecords } from "../../src/utils/Representation/mapRepresentationPresets";
import { type MapRepresentationData, withChanges } from "../../src/utils/Representation/mapRepresentationData";

const blue = { r: 0.3, g: 0.3, b: 0.7 };
const map = {
    defaultMapColour: blue,
    defaultPositiveMapColour: { r: 0.4, g: 0.8, b: 0.4 },
    defaultNegativeMapColour: { r: 0.8, g: 0.4, b: 0.4 },
};
/** Relative luminance, to tell lighter from darker */
const luminance = (c: { r: number; g: number; b: number }) => 0.2126 * c.r + 0.7152 * c.g + 0.0722 * c.b;

const base = {
    colour: blue,
    positiveColour: null,
    negativeColour: null,
    colourShift: null,
} as const;

describe("colour shift", () => {
    test("no shift leaves a colour as it is", () => {
        const out = shiftColour(blue, { lighter: 0, hue: 0 });
        expect(out.r).toBeCloseTo(blue.r, 5);
        expect(out.g).toBeCloseTo(blue.g, 5);
        expect(out.b).toBeCloseTo(blue.b, 5);
    });

    test("lighter makes it lighter, a hue turn changes it without making it lighter", () => {
        expect(luminance(shiftColour(blue, { lighter: 10, hue: 0 }))).toBeGreaterThan(luminance(blue));
        const turned = shiftColour(blue, { lighter: 0, hue: 20 });
        expect(Math.abs(turned.r - blue.r) + Math.abs(turned.g - blue.g)).toBeGreaterThan(0.05);
    });

    test("stays within 0-1", () => {
        const out = shiftColour({ r: 1, g: 1, b: 0 }, { lighter: 50, hue: 90 });
        [out.r, out.g, out.b].forEach(channel => {
            expect(channel).toBeGreaterThanOrEqual(0);
            expect(channel).toBeLessThanOrEqual(1);
        });
    });

    test("drawn colours: the record's (or the map's defaults), shifted when it has a shift", () => {
        expect(drawnColours(base, map)).toEqual({ colour: blue, ...{ positiveColour: map.defaultPositiveMapColour, negativeColour: map.defaultNegativeMapColour } });
        const shift = { lighter: 10, hue: 20 };
        expect(drawnColours({ ...base, colourShift: shift }, map)).toEqual({
            colour: shiftColour(blue, shift),
            positiveColour: shiftColour(map.defaultPositiveMapColour, shift),
            negativeColour: shiftColour(map.defaultNegativeMapColour, shift),
        });
    });

    test("a preset's surface keeps the map's colour with a shift, so a new colour for the map carries over", () => {
        const record = { colour: blue, positiveColour: null, negativeColour: null, colourShift: null } as unknown as MapRepresentationData;
        const records = presetRecords(MAP_REPRESENTATION_PRESETS.find(item => item.id === "mesh-and-surface"), { ...record, alpha: {}, radius: {} } as MapRepresentationData, { isDifference: false }, 1);
        const [mesh, surface] = records;
        expect(mesh.colourShift).toBeNull();
        expect(surface.colourShift).not.toBeNull();
        expect(surface.colour).toEqual(blue);

        // The card's colour: set on every record, the shifts kept
        const red = { r: 0.8, g: 0.1, b: 0.1 };
        const after = records.map(item => withChanges(item, { colour: red }));
        expect(drawnColours(after[0], map).colour).toEqual(red);
        expect(drawnColours(after[1], map).colour).toEqual(shiftColour(red, surface.colourShift));
    });
});
