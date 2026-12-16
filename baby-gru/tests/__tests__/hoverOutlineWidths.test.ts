/**
 * How wide the hover's and the selection's outlines are (hoverOutline.ts outlineWidths): the selection thinner,
 * and both thinner zoomed out, in proportion to an ångström's size on screen, to no less than `thinnest`.
 */
import { describe, expect, test } from "@jest/globals";
import { hoverOutlineSettings, outlineWidths, selectionOutlineColour } from "../../src/WebGLgComponents/hoverOutline";
import { visibleHeight } from "../../src/utils/pickLevel";
import { screenRect, sectionsBox } from "../../src/WebGLgComponents/instanceRuns";

describe("outline widths", () => {
    const s = hoverOutlineSettings;
    // A view this many CSS pixels high shows visibleHeight(zoom) Å: at zoom 0.25, 12 Å
    const close = 12 * s.fullWidthAt * 2;

    test("close up, as set; the selection thinner than the hover", () => {
        expect(outlineWidths("hover", 0.25, close)).toEqual({ width: s.width, softness: s.softness, rim: 0 });
        expect(outlineWidths("selection", 0.25, close)).toEqual({ width: s.selectionWidth, softness: s.selectionSoftness, rim: s.selectionRim });
        expect(s.selectionWidth + s.selectionSoftness).toBeLessThan(s.width + s.softness);
    });

    test("zoomed out, thinner in proportion, but no thinner than the least", () => {
        const height = 1000;
        const half = (height / (s.fullWidthAt / 2)) / visibleHeight(1);  // the zoom at which an ångström is half fullWidthAt
        const { width, softness } = outlineWidths("hover", half, height);
        expect(width).toBeCloseTo(s.width / 2, 6);
        expect(softness).toBeCloseTo(s.softness / 2, 6);
        expect(outlineWidths("hover", 1000, height).width).toBeCloseTo(s.width * s.thinnest, 6);
    });

    test("the selection's dark rim thins too, but keeps most of a pixel, and is never more than half the line", () => {
        const far = outlineWidths("selection", 1000, 1000);
        expect(far.width).toBeCloseTo(s.selectionWidth * s.thinnest, 6);
        expect(far.rim).toBeCloseTo(Math.min(far.width / 2, Math.max(s.selectionRim * s.thinnest, Math.min(s.selectionRim, 0.75))), 6);
        const rim = s.selectionRim;
        s.selectionRim = 10;
        try {
            expect(outlineWidths("selection", 0.25, close).rim).toBeCloseTo(s.selectionWidth / 2, 6);
        } finally {
            s.selectionRim = rim;
        }
    });

    test("the selection's green is lightened on a dark background, not on a light one", () => {
        expect(selectionOutlineColour([1, 1, 1, 1])).toEqual(s.selectionColour);
        const onBlack = selectionOutlineColour([0, 0, 0, 1]);
        for (let k = 0; k < 3; k++) expect(onBlack[k]).toBeGreaterThan(s.selectionColour[k]);
    });

    test("not thinned when that is off", () => {
        s.zoomThinning = false;
        try {
            expect(outlineWidths("hover", 1000, 1000)).toEqual({ width: s.width, softness: s.softness, rim: 0 });
        } finally {
            s.zoomThinning = true;
        }
    });

    test("an outline's area: its box projected, padded, kept to the view; rows up or down", () => {
        const identity = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1];
        // Orthographic, x and y from -10 to 10 across a 200 x 100 view
        const projection = [0.1, 0, 0, 0, 0, 0.1, 0, 0, 0, 0, -0.1, 0, 0, 0, 0, 1];
        const box = sectionsBox({ pick_info: { section_bounds: Float32Array.from([0, 0, 0, 1, 1, 1, 5, 2, 0, 6, 3, 0]) } }, [0, 1])!;
        expect(box).toEqual([0, 0, 0, 6, 3, 1]);
        // x 0..6 -> 100..160, y 0..3 -> 50..65; padded 2 px
        expect(screenRect(box, projection, identity, 200, 100, 2, 0)).toEqual({ x: 98, y: 48, width: 64, height: 19 });
        expect(screenRect(box, projection, identity, 200, 100, 2, 0, true)).toEqual({ x: 98, y: 33, width: 64, height: 19 });
        // Kept to the view
        expect(screenRect([-20, -20, 0, 20, 20, 0], projection, identity, 200, 100, 0, 0)).toEqual({ x: 0, y: 0, width: 200, height: 100 });
        // A section with nothing drawn, and a buffer without bounds
        expect(sectionsBox({ pick_info: { section_bounds: Float32Array.from([Infinity, Infinity, Infinity, -Infinity, -Infinity, -Infinity]) } }, [0])).toBeUndefined();
        expect(sectionsBox({ pick_info: {} }, [0])).toBeNull();
    });
});
