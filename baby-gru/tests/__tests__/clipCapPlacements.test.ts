/**
 * Clip caps on dragged molecules and symmetry copies (clipCaps.ts): where each is drawn, and whether the front clip plane
 * can reach it at all.
 */
import { expect, test } from "@jest/globals";
import * as mat4 from "gl-matrix/mat4";
import { capPlacements, draggedModelView, instanceBall, planeMayCut } from "../../src/WebGLgComponents/clipCaps";
import { interactiveModel } from "../../src/WebGPUComponents/previewScene";

const IDENTITY = Array.from(mat4.create());
// The front clip plane, 10 in front of the eye's origin, facing back: z < -10 is kept
const PLANE = [0, 0, -1, -10];

test("a ball round the instances: their centre, and the farthest one's distance plus its reach", () => {
    const buffer = { triangleInstanceOrigins: [[0, 0, 0, 4, 0, 0]], triangleInstanceSizes: [[1, 1, 1, 0.5, 0.5, 2]] };
    const ball = Array.from(instanceBall(buffer, 0)!);
    expect(ball.slice(0, 3)).toEqual([2, 0, 0]);
    expect(ball[3]).toBeCloseTo(2 + Math.hypot(0.5, 0.5, 2));
    // Kept while the instances are the same array
    expect(instanceBall(buffer, 0)).toBe(instanceBall(buffer, 0));
    expect(instanceBall({ triangleInstanceOrigins: [[]], triangleInstanceSizes: [[]] }, 0)).toBeNull();
});

test("the plane may cut a ball it passes within its radius of, and not one wholly to one side", () => {
    const ball = [0, 0, 0, 2];
    const at = (z: number) => Array.from(mat4.fromTranslation(mat4.create(), [0, 0, z]));
    expect(planeMayCut(at(-11), ball, PLANE)).toBe(true);
    expect(planeMayCut(at(-9), ball, PLANE)).toBe(true);
    expect(planeMayCut(at(-13), ball, PLANE)).toBe(false);
    expect(planeMayCut(at(-5), ball, PLANE)).toBe(false);
    // Nothing known of its instances: drawn
    expect(planeMayCut(at(-50), null, PLANE)).toBe(true);
});

test("a drag's model-view is the view's times the WebGPU renderer's drag model", () => {
    const mv = Array.from(mat4.fromRotationTranslation(mat4.create(), [0, 0.6, 0, 0.8], [1, 2, -30]));
    const drag = Array.from(mat4.fromRotationTranslation(mat4.create(), [0.6, 0, 0, 0.8], [3, -1, 2]));
    const transformOrigin = [5, 6, 7];
    const origin = [-1, -2, -3];
    const expected = mat4.multiply(mat4.create(), mv as mat4.mat4, interactiveModel(drag, transformOrigin, origin) as unknown as mat4.mat4);
    const got = draggedModelView(mv, drag, transformOrigin, origin);
    Array.from(got).forEach((x, i) => expect(x).toBeCloseTo(expected[i], 5));
});

test("placements: the original, where a drag has it, then each copy in its grey (none if it keeps its colours)", () => {
    const copy = Array.from(mat4.fromTranslation(mat4.create(), [20, 0, 0]));
    const buffer = { symmetryMatrices: [copy, null], changeColourWithSymmetry: true };
    const placed = capPlacements(buffer as never, IDENTITY, [0, 0, 0], [1, 1, 1]);
    expect(placed).toHaveLength(2);
    expect(placed[0].grey).toBeNull();
    expect(Array.from(placed[0].modelView)).toEqual(IDENTITY);
    expect(placed[1].grey).toEqual([0.3, 0.3, 0.3, 1]);
    expect(Array.from(placed[1].modelView)).toEqual(copy);
    expect(capPlacements({ ...buffer, changeColourWithSymmetry: false } as never, IDENTITY, [0, 0, 0], [0, 0, 0])[1].grey).toBeNull();
    const dragged = capPlacements({ transformMatrixInteractive: copy, transformOriginInteractive: [0, 0, 0] } as never, IDENTITY, [0, 0, 0], [0, 0, 0]);
    expect(dragged).toHaveLength(1);
    expect(Array.from(dragged[0].modelView)).toEqual(copy);
});
