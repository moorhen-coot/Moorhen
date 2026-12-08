/**
 * Labels in the same font must come out the same height, whatever they say.
 *
 * Every label is a quad sized from the pixels its string occupies in the glyph atlas. Two things
 * used to break the promise that a font size means a size on screen:
 *
 * - The box was cut to the string's own ink, so a string without descenders ("11.09 1.00") got a
 *   shorter box, and stood on its anchor at a different baseline, from one with them ("(GLN)").
 *   The environment B/occupancy labels padded themselves with 400 spaces and a ")" to get the
 *   bracket's descent.
 * - A string wider than the atlas was rasterised at a smaller font to fit - and then drawn at that
 *   smaller size, because the quad follows the pixels. The 400 spaces made every B/occupancy label
 *   such a string, so they all appeared at about a third of the size they asked for.
 *
 * Now the box comes from the font's ascent and descent, and a string squeezed into the atlas has
 * its quad magnified back up.
 */
import { afterEach, beforeEach, describe, expect, it, jest } from "@jest/globals";

/**
 * Metrics shaped like a real font's: the ink depends on the characters, the font box does not,
 * and everything scales with the size in the font string.
 */
class FakeContext2D {
    fillStyle = "";
    font = "20px helvetica";
    textBaseline = "";
    withFontMetrics = true;

    measureText(t: string) {
        const px = parseInt(this.font);
        const hasBrackets = /[()]/.test(t);
        const m: Record<string, number> = {
            width: t.length * px * 0.5,
            actualBoundingBoxRight: t.length * px * 0.5,
            actualBoundingBoxAscent: hasBrackets ? px * 0.75 : px * 0.7,
            actualBoundingBoxDescent: hasBrackets ? px * 0.2 : 0,
        };
        if (this.withFontMetrics) {
            m.fontBoundingBoxAscent = px * 0.8;
            m.fontBoundingBoxDescent = px * 0.2;
        }
        return m;
    }
    fillText() { /* nothing to record */ }
    getImageData(x: number, y: number, w: number, h: number) {
        return { width: w, height: h, data: new Uint8ClampedArray(Math.max(0, w * h * 4)) };
    }
    clearRect() { /* */ }
    fillRect() { /* */ }
    putImageData() { /* */ }
}

class FakeOffscreenCanvas {
    width: number;
    height: number;
    ctx = new FakeContext2D();
    constructor(width: number, height: number) { this.width = width; this.height = height; }
    getContext() { return this.ctx; }
}

const makeGl = () => ({
    TEXTURE_2D: 1, RGBA: 2, UNSIGNED_BYTE: 3, ARRAY_BUFFER: 4, ELEMENT_ARRAY_BUFFER: 5,
    STATIC_DRAW: 6, TEXTURE_WRAP_S: 7, TEXTURE_WRAP_T: 8, TEXTURE_MIN_FILTER: 9,
    CLAMP_TO_EDGE: 10, LINEAR: 11, MAX_TEXTURE_SIZE: 12,
    getParameter: jest.fn(() => 4096),
    createTexture: jest.fn(() => ({})),
    bindTexture: jest.fn(),
    texParameteri: jest.fn(),
    texImage2D: jest.fn(),
    texSubImage2D: jest.fn(),
    createBuffer: jest.fn(() => ({})),
    bindBuffer: jest.fn(),
    bufferData: jest.fn(),
});

const store = { getState: () => ({ sceneSettings: { backgroundColor: [1, 1, 1, 1] } }) };

// eslint-disable-next-line @typescript-eslint/no-explicit-any
let TextCanvasTexture: any;

beforeEach(async () => {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    (global as any).OffscreenCanvas = FakeOffscreenCanvas;
    ({ TextCanvasTexture } = await import("../../src/WebGLgComponents/textCanvasTexture"));
});

/** The on-screen height of each label, in the units the shader is given. */
const heightsOf = (atlas, labels: { text: string, font: string }[]) => {
    labels.forEach((l, i) => atlas.addBigTextureTextImage({ ...l, x: i, y: 0, z: 0 }));
    return atlas.bigTextureScalings.map(s => s[1]);
};

/** On-screen height per character width: unchanged by magnification only if both axes scale. */
const aspectsOf = (atlas) => atlas.bigTextureScalings.map(s => s[0] / s[1]);

describe("label height", () => {
    let atlas;
    // Silence the expected "too wide" warning, but keep it countable.
    let warn;

    beforeEach(() => {
        atlas = new TextCanvasTexture(makeGl(), true, true, {}, 1024, 4096, store);
        warn = jest.spyOn(console, "warn").mockImplementation(() => { /* */ });
    });

    afterEach(() => {
        warn.mockRestore();
    });

    it("is the same with and without descenders", () => {
        const [digits, brackets] = heightsOf(atlas, [
            { text: "11.09 1.00", font: "20px helvetica" },
            { text: "/1/A/128(GLN)/O", font: "20px helvetica" },
        ]);
        expect(digits).toBeCloseTo(brackets, 10);
    });

    it("follows the font size", () => {
        const [small, big] = heightsOf(atlas, [
            { text: "2.96", font: "20px helvetica" },
            { text: "2.96", font: "40px helvetica" },
        ]);
        // +2 px of padding per box, so not exactly double.
        expect(big / small).toBeGreaterThan(1.9);
        expect(big / small).toBeLessThan(2.0);
    });

    it("is kept for a string too wide for the atlas", () => {
        // 200 characters at 10 px each is 2000 px, about twice the atlas width.
        const wide = "x".repeat(200);
        const [normal, squeezed] = heightsOf(atlas, [
            { text: "11.09 1.00", font: "20px helvetica" },
            { text: wide, font: "20px helvetica" },
        ]);
        expect(warn).toHaveBeenCalledTimes(1);
        // Within the rounding of the shrunk font to whole pixels and the fixed 2 px padding.
        expect(squeezed / normal).toBeGreaterThan(0.85);
        expect(squeezed / normal).toBeLessThan(1.15);
        // And not stretched: the width grows with it.
        const [aNormal, aSqueezed] = aspectsOf(atlas);
        expect(aSqueezed / aNormal).toBeGreaterThan(15);
    });

    it("remembers the magnification for a cached string", () => {
        const wide = "x".repeat(200);
        const [first, again] = heightsOf(atlas, [
            { text: wide, font: "20px helvetica" },
            { text: wide, font: "20px helvetica" },
        ]);
        expect(again).toBe(first);
        expect(warn).toHaveBeenCalledTimes(1);
    });

    it("leaves a string that fits unmagnified", () => {
        atlas.addBigTextureTextImage({ text: "2.96", font: "20px helvetica", x: 0, y: 0, z: 0 });
        const t = atlas.addTextToBigTexture("2.96", "black", "20px helvetica");
        expect(t.length).toBe(4);
    });

    it("falls back to the ink when the browser gives no font metrics", () => {
        atlas.contextBig.withFontMetrics = false;
        const [h] = heightsOf(atlas, [{ text: "11.09 1.00", font: "20px helvetica" }]);
        expect(Number.isFinite(h)).toBe(true);
        expect(h).toBeGreaterThan(0);
    });
});
