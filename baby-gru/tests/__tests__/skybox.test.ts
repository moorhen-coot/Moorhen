/**
 * Cube-map skyboxes (src/WebGLgComponents/skybox.ts): which layout an image holds, where each
 * direction lands in the cross, and that the faces join up across their shared edges. The shaders
 * (skyboxShaders.ts) repeat crossTexCoord in WGSL and GLSL.
 */
import { crossFace, crossLayout, crossTexCoord, skyboxUniforms, type SkyboxLayout } from '../../src/WebGLgComponents/skybox';

const FACE = 512;

describe('crossLayout', () => {
    test('4:3 is a horizontal cross, 3:4 a vertical one', () => {
        expect(crossLayout(2048, 1536)).toBe('horizontal-cross');
        expect(crossLayout(1536, 2048)).toBe('vertical-cross');
    });
    test('anything else is not a cross', () => {
        expect(crossLayout(1024, 1024)).toBeNull();
        expect(crossLayout(2048, 1024)).toBeNull();
        expect(crossLayout(0, 0)).toBeNull();
    });
});

describe('crossFace', () => {
    const cases: [number[], [number, number], [number, number]][] = [
        // direction, horizontal cell, vertical cell
        [[0, 0, -1], [1, 1], [1, 1]],
        [[1, 0, 0], [2, 1], [2, 1]],
        [[-1, 0, 0], [0, 1], [0, 1]],
        [[0, 0, 1], [3, 1], [1, 3]],
        [[0, 1, 0], [1, 0], [1, 0]],
        [[0, -1, 0], [1, 2], [1, 2]],
    ];
    test.each(cases)('%j lands in the middle of its face', (d, horizontal, vertical) => {
        const { cell, st } = crossFace(d, 'horizontal-cross');
        expect(cell).toEqual(horizontal);
        expect(Math.abs(st[0]) + Math.abs(st[1])).toBe(0);
        expect(crossFace(d, 'vertical-cross').cell).toEqual(vertical);
    });
    test('the front face has +x to the right and +y up', () => {
        const { st: right } = crossFace([0.5, 0, -1], 'horizontal-cross');
        const { st: up } = crossFace([0, 0.5, -1], 'horizontal-cross');
        expect(right[0]).toBeGreaterThan(0);
        expect(up[1]).toBeLessThan(0); // t runs down the image
    });
});

/** Pixel position in the cross of direction d. */
function pixel(d: number[], layout: SkyboxLayout): [number, number] {
    const [s, t] = crossTexCoord(d, layout, FACE);
    const [columns, rows] = layout === 'horizontal-cross' ? [4, 3] : [3, 4];
    return [s * columns * FACE, t * rows * FACE];
}

describe('neighbouring faces meet', () => {
    // Pairs of directions either side of an edge shared in the cross image: they should land
    // within a couple of pixels of each other.
    const e = 1e-4;
    const horizontal: [string, number[], number[]][] = [
        ['front | right', [1 - e, 0.3, -1], [1, 0.3, -1 + e]],
        ['left | front', [-1, 0.3, -1 + e], [-1 + e, 0.3, -1]],
        ['right | back', [1, -0.4, 1 - e], [1 - e, -0.4, 1]],
        ['top / front', [0.2, 1 - e, -1], [0.2, 1, -1 + e]],
        ['front / bottom', [0.2, -1 + e, -1], [0.2, -1, -1 + e]],
    ];
    test.each(horizontal)('horizontal cross: %s', (_name, a, b) => {
        const pa = pixel(a, 'horizontal-cross');
        const pb = pixel(b, 'horizontal-cross');
        expect(Math.hypot(pa[0] - pb[0], pa[1] - pb[1])).toBeLessThan(2);
    });
    const vertical: [string, number[], number[]][] = [
        ['front | right', [1 - e, 0.3, -1], [1, 0.3, -1 + e]],
        ['bottom / back', [-0.3, -1, 1 - e], [-0.3, -1 + e, 1]],
    ];
    test.each(vertical)('vertical cross: %s', (_name, a, b) => {
        const pa = pixel(a, 'vertical-cross');
        const pb = pixel(b, 'vertical-cross');
        expect(Math.hypot(pa[0] - pb[0], pa[1] - pb[1])).toBeLessThan(2);
    });
    test('samples stay half a texel inside their face', () => {
        const [s] = crossTexCoord([1, 0, -1], 'horizontal-cross', FACE);
        const cellEdge = 2 / 4;
        expect(Math.abs(s - cellEdge)).toBeGreaterThanOrEqual(0.5 / FACE / 4 - 1e-9);
    });
});

describe('skyboxUniforms', () => {
    test('an unrotated view looks down -z, with the lens from the field of view and aspect', () => {
        const u = skyboxUniforms([0, 0, 0, 1], 90, 'vertical-cross', 200, 100, { x: 3, y: 4 });
        expect(Array.from(u.subarray(0, 16))).toEqual([1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1]);
        expect(u[16]).toBeCloseTo(2);
        expect(u[17]).toBeCloseTo(1);
        expect(Array.from(u.subarray(18, 24))).toEqual([200, 100, 3, 4, 1, 0]);
    });
});
