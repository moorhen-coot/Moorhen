import * as mat3 from 'gl-matrix/mat3';
import * as mat4 from 'gl-matrix/mat4';
import { SMOOTH_SHADOW_BIAS, shadowPlaneMatrix, smoothShadowBias } from '../../src/WebGLgComponents/shadowPlane';

describe('shadowPlane', () => {
    // An orthographic light's map matrix: a rotation, an anisotropic scale into 0..1 and a shift.
    const textureMatrix = mat4.create();
    mat4.translate(textureMatrix, textureMatrix, [0.5, 0.5, 0.5]);
    mat4.scale(textureMatrix, textureMatrix, [0.01, 0.012, 0.004]);
    mat4.rotate(textureMatrix, textureMatrix, 0.7, [0.3, -0.5, 0.8]);

    test('is the inverse transpose of the map\'s 3 x 3, up to scale', () => {
        const expected = mat3.create();
        mat3.normalFromMat4(expected, textureMatrix);
        const plane = shadowPlaneMatrix(textureMatrix);
        // Both in float32: compared as shares of their largest entry.
        const scale = (m: ArrayLike<number>) => Math.max(...Array.from(m, Math.abs));
        const sign = Math.sign(plane[0] * expected[0]);
        for (let i = 0; i < 9; i++) expect(plane[i] / scale(plane)).toBeCloseTo(sign * expected[i] / scale(expected), 5);
    });

    test('gives the plane the surface\'s tangents land in', () => {
        const n = [0.36, -0.48, 0.8];
        const plane = shadowPlaneMatrix(textureMatrix);
        const m = [0, 1, 2].map(r => plane[r] * n[0] + plane[3 + r] * n[1] + plane[6 + r] * n[2]);
        // A tangent, taken into the map, lies in the plane m . (du, dv, depth) = 0.
        const tangent = [0.8, 0.6, 0];
        const mapped = [0, 1, 2].map(r => textureMatrix[r] * tangent[0] + textureMatrix[4 + r] * tangent[1] + textureMatrix[8 + r] * tangent[2]);
        const dot = m[0] * mapped[0] + m[1] * mapped[1] + m[2] * mapped[2];
        const size = Math.hypot(...m) * Math.hypot(...mapped);
        expect(Math.abs(dot) / size).toBeLessThan(1e-5);
    });

    test('biases by 0.1 A of map depth, never more than the scene', () => {
        expect(smoothShadowBias(textureMatrix, 1)).toBeCloseTo(SMOOTH_SHADOW_BIAS * 0.004, 9);
        expect(smoothShadowBias(textureMatrix, 1e-5)).toBe(1e-5);
    });
});
