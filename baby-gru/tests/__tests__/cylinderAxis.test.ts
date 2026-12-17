/**
 * Cylinders and cones, stored by their two ends, shown and turned as the oriented shapes are:
 * orientationAlong, withAxis, and the rotation canvas's round trip through a quaternion.
 */
import { describe, expect, it } from "@jest/globals";
import * as quat4 from "gl-matrix/quat";
import { axisOfObject, orientationAlong, withAxis } from "../../src/store/threeDObjectsSlice";
import { newConeObject, newCylinderObject } from "../../src/utils/threeDObjectFactories";
import { quatToMat4 } from "../../src/WebGLgComponents/quatToMat4";
import { rotatedPointAbout } from "../../src/utils/handleDrag";

const close = (a: ArrayLike<number>, b: ArrayLike<number>) => Array.from(a).forEach((c, i) => expect(c).toBeCloseTo(b[i]));

describe("cylinder and cone axes", () => {
    it("orientationAlong points its z axis from one end to the other, in a right-handed frame", () => {
        for (const to of [[0, 0, 3], [2, 0, 0], [1, -2, 0.5]]) {
            const m = orientationAlong([0, 0, 0], to as [number, number, number]);
            const length = Math.hypot(...to);
            close(m.slice(8, 11), to.map(c => c / length));
            const [x, y, z] = [m.slice(0, 3), m.slice(4, 7), m.slice(8, 11)];
            close([x[1] * y[2] - x[2] * y[1], x[2] * y[0] - x[0] * y[2], x[0] * y[1] - x[1] * y[0]], z);
        }
    });

    it("withAxis puts the far end along the orientation at the length asked, end or top", () => {
        const cylinder = { ...newCylinderObject(), origin: [1, 1, 1] as [number, number, number], end: [1, 1, 3] as [number, number, number] };
        const turned = withAxis(cylinder, orientationAlong([0, 0, 0], [1, 0, 0]), 5);
        close(turned.end, [6, 1, 1]);
        const cone = { ...newConeObject(), origin: [0, 0, 0] as [number, number, number] };
        close(axisOfObject(withAxis(cone, orientationAlong([0, 0, 0], [0, 1, 0]), 2)).to, [0, 2, 0]);
    });

    it("comes back the same way through the rotation canvas's quaternion, so the first drag does not jump", () => {
        const m4 = orientationAlong([0, 0, 0], [1, -2, 0.5]);
        // As seedRotationFromObject does it.
        const q = quat4.create();
        quat4.fromMat3(q, [m4[0], m4[1], m4[2], m4[4], m4[5], m4[6], m4[8], m4[9], m4[10]]);
        q[0] = -q[0];
        q[1] = -q[1];
        q[2] = -q[2];
        close(Array.from(quatToMat4(q)).slice(8, 11), m4.slice(8, 11));
    });

    it("a handle turns both ends about the centre: a quarter turn about z takes x to y", () => {
        close(rotatedPointAbout([2, 0, 0], [1, 0, 0], [0, 0, 1], Math.PI / 2), [1, 1, 0]);
    });
});
