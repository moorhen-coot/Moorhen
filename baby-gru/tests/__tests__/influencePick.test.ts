/**
 * MetaBalls picked exactly (influencePick.ts): bounds round the vertices, and each vertex names its weightiest point.
 */
import { expect, test } from "@jest/globals";
import { influencePick } from "../../src/WebGLgComponents/influencePick";

test("bounds, and each vertex's weightiest point; none for a vertex with no list", () => {
    const positions = [0, 0, 0, 2, -1, 3, 1, 4, -2];
    const ends = [2, 2, 3];
    const points = [5, 7, 9];
    const weights = [0.3, 0.7, 1];
    const pick = influencePick(positions, ends, points, weights)!;
    expect(pick.pick_exact).toBe(true);
    expect(pick.pick_bounds).toEqual({ low: [0, -1, -2], high: [2, 4, 3] });
    expect(Array.from(pick.vertex_pick_points)).toEqual([7, 0xFFFFFFFF, 9]);
});

test("an empty mesh: nothing", () => {
    expect(influencePick([], [], [], [])).toBeNull();
});
