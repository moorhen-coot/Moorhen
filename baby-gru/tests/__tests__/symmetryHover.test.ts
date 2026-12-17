/**
 * The hover on symmetry copies (symmetryHover.ts): which copy is lit, where a copy is picked, and WebGL's uniforms gated
 * so that the hover lights on that copy alone.
 */
import { expect, test } from "@jest/globals";
import * as mat4 from "gl-matrix/mat4";
import { gateHoverLit, hoveredCopyOf, pickPlacements, samePlacement } from "../../src/WebGLgComponents/symmetryHover";

const IDENTITY = Array.from(mat4.create());
const shifted = (x: number) => Array.from(mat4.fromTranslation(mat4.create(), [x, 0, 0]));

test("a copy is named by its placement, the same in any buffer however it numbers its copies", () => {
    expect(samePlacement(shifted(20), shifted(20 + 1e-6))).toBe(true);
    expect(samePlacement(shifted(20), shifted(21))).toBe(false);
    expect(samePlacement(null, undefined)).toBe(true);
    expect(samePlacement(null, IDENTITY)).toBe(false);
    // Not on a copy: the original lights
    expect(hoveredCopyOf([shifted(20), shifted(40)], null)).toBe(-1);
    expect(hoveredCopyOf([null, shifted(20), shifted(40)], shifted(40))).toBe(2);
    expect(hoveredCopyOf([shifted(40)], shifted(40))).toBe(0);
    // On a copy this buffer does not have: nothing of it lights
    expect(hoveredCopyOf([shifted(20)], shifted(40))).toBeNull();
    expect(hoveredCopyOf(undefined, shifted(40))).toBeNull();
});

test("a copy is picked with the ray carried into its own frame; copies the ray passes nowhere near are not tested", () => {
    const buffer = { symmetryMatrices: [shifted(20), shifted(-50), null], pick_info: { pick_points: [[0, 0, 0], [2, 0, 0]] } };
    // A ray straight down z through x = 21: over the first copy's second point (at 22 in the world), nowhere near the other
    const placements = pickPlacements(buffer, [21, 0, 10], [21, 0, -10], IDENTITY, 3);
    expect(placements.map(p => p.copy)).toEqual([-1, 0]);
    expect(placements[0].front).toEqual([21, 0, 10]);
    placements[1].front.forEach((x, i) => expect(x).toBeCloseTo([1, 0, 10][i]));
    placements[1].back.forEach((x, i) => expect(x).toBeCloseTo([1, 0, -10][i]));
    // Placed by the view times the copy
    Array.from(placements[1].modelView).forEach((x, i) => expect(x).toBeCloseTo(shifted(20)[i]));
    // No symmetry: the original alone
    expect(pickPlacements({ pick_info: buffer.pick_info }, [0, 0, 1], [0, 0, -1], IDENTITY, 3)).toHaveLength(1);
});

test("WebGL: the hover's uniforms on the copy it is on, off on the others and on other sub-buffers' draws", () => {
    const set: Record<string, number> = {};
    const gl = { uniform1i: (location: { name: string }, value: number) => { set[location.name] = value; } } as never;
    const at = (name: string) => ({ name }) as never;
    const buffer = {};
    const shader = {
        uHoveredInstance: at("instance"), uHighlightFrom: at("from"), uHighlightTo: at("to"),
        uHighlightInstanceFrom: at("runFrom"), uHighlightInstanceTo: at("runTo"),
        hoverLit: { buffer, j: 1, copy: 2, hoveredInstance: -1, highlightFrom: -1, highlightTo: -1, instanceFrom: 10, instanceTo: 14 },
    };
    gateHoverLit(gl, shader, buffer, 1, -1);
    expect(set).toEqual({ instance: -1, from: -1, to: -1, runFrom: -1, runTo: -1 });
    gateHoverLit(gl, shader, buffer, 1, 2);
    expect(set.runFrom).toBe(10);
    expect(set.runTo).toBe(14);
    // Another sub-buffer, or another buffer, it did not set them for: left alone
    gateHoverLit(gl, shader, buffer, 0, -1);
    gateHoverLit(gl, shader, {}, 1, -1);
    expect(set.runFrom).toBe(10);
});

test("a grey symmetry copy is as see-through as its original: its custom colour's alpha, else its colours'", async () => {
    const { symmetryCopyAlpha } = await import("../../src/WebGLgComponents/mgWebGLParts/bufferDraw");
    expect(symmetryCopyAlpha({ triangleColours: [[1, 0, 0, 0.4, 1, 0, 0, 0.4]] }, 0)).toBeCloseTo(0.4);
    expect(symmetryCopyAlpha({ customColour: [0, 1, 0, 0.25], triangleColours: [[1, 0, 0, 0.4]] }, 0)).toBeCloseTo(0.25);
    expect(symmetryCopyAlpha({ triangleColours: [] }, 0)).toBe(1);
});
