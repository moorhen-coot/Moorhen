import type { MapUnitCellGrid } from "../../src/WebGPUComponents/mapContour/mapContourBox";
import { firstContourCrossing, floodBlob } from "../../src/utils/mapBlob";
import { makeMapGridSampler } from "../../src/utils/mapSlice/mapGridSampler";

type Vec3 = [number, number, number];

/**
 * A 20 Å cubic cell at 0.5 Å, with a round blob of density at each of `blobs` (height 1 at its
 * centre, `width` its Gaussian sigma), periodic unless `isEM`.
 */
const gridWith = (blobs: { centre: Vec3; width: number; height?: number }[], isEM = false): MapUnitCellGrid => {
    const n = 40;
    const cell = 20;
    const data = new Float32Array(n * n * n);
    for (let w = 0; w < n; w++) {
        for (let v = 0; v < n; v++) {
            for (let u = 0; u < n; u++) {
                let value = 0;
                for (const blob of blobs) {
                    // The nearest periodic copy of the blob
                    const d = [u, v, w].map((index, axis) => {
                        let delta = (index * cell) / n - blob.centre[axis];
                        if (!isEM) delta -= cell * Math.round(delta / cell);
                        return delta;
                    });
                    value += (blob.height ?? 1) * Math.exp(-(d[0] * d[0] + d[1] * d[1] + d[2] * d[2]) / (2 * blob.width * blob.width));
                }
                data[(w * n + v) * n + u] = value;
            }
        }
    }
    return { nu: n, nv: n, nw: n, orth: [cell, 0, 0, 0, cell, 0, 0, 0, cell], isEM, data };
};

const LEVEL = 0.5;
/** The radius at which a blob of sigma `width` and height 1 is at LEVEL. */
const radiusAtLevel = (width: number): number => width * Math.sqrt(2 * Math.log(1 / LEVEL));

describe("firstContourCrossing", () => {
    const grid = gridWith([
        { centre: [10, 10, 6], width: 1 },
        { centre: [10, 10, 14], width: 1 },
    ]);
    const sampler = makeMapGridSampler(grid);

    test("finds the surface of the first blob the line meets, and its highest point on the line", () => {
        const crossing = firstContourCrossing(sampler, [10, 10, 1], [10, 10, 19], LEVEL);
        expect(crossing).not.toBeNull();
        expect(crossing.sign).toBe(1);
        expect(crossing.point[2]).toBeCloseTo(6 - radiusAtLevel(1), 1);
        expect(crossing.peak[2]).toBeCloseTo(6, 0);
        expect(crossing.peakValue).toBeGreaterThan(0.95);
    });

    test("from the other end, finds the other blob", () => {
        const crossing = firstContourCrossing(sampler, [10, 10, 19], [10, 10, 1], LEVEL);
        expect(crossing.point[2]).toBeCloseTo(14 + radiusAtLevel(1), 1);
    });

    test("a line that passes beside the blobs finds nothing", () => {
        expect(firstContourCrossing(sampler, [14, 10, 1], [14, 10, 19], LEVEL)).toBeNull();
    });

    test("a line that stops short of the blob finds nothing", () => {
        expect(firstContourCrossing(sampler, [10, 10, 1], [10, 10, 4], LEVEL)).toBeNull();
    });

    test("negative density counts only for a difference map", () => {
        const negative = makeMapGridSampler(gridWith([{ centre: [10, 10, 10], width: 1, height: -1 }]));
        expect(firstContourCrossing(negative, [10, 10, 1], [10, 10, 19], LEVEL)).toBeNull();
        const crossing = firstContourCrossing(negative, [10, 10, 1], [10, 10, 19], LEVEL, true);
        expect(crossing.sign).toBe(-1);
        expect(crossing.peakValue).toBeLessThan(-0.95);
    });
});

describe("floodBlob", () => {
    test("gives the centre and volume of a blob, and leaves its neighbour out", () => {
        const grid = gridWith([
            { centre: [10.2, 9.9, 6.1], width: 1 },
            { centre: [10, 10, 14], width: 1 },
        ]);
        const blob = floodBlob(grid, [10, 10, 6], LEVEL, 1, 3000);
        expect(blob.complete).toBe(true);
        expect(blob.centre[0]).toBeCloseTo(10.2, 1);
        expect(blob.centre[1]).toBeCloseTo(9.9, 1);
        expect(blob.centre[2]).toBeCloseTo(6.1, 1);
        const radius = radiusAtLevel(1);
        const sphere = (4 / 3) * Math.PI * radius ** 3;
        expect(blob.volume).toBeGreaterThan(0.75 * sphere);
        expect(blob.volume).toBeLessThan(1.25 * sphere);
        expect(blob.contains(10.2, 9.9, 6.1)).toBe(true);
        expect(blob.contains(10, 10, 14)).toBe(false);
        expect(blob.contains(10, 10, 10)).toBe(false);
    });

    test("a blob across a cell face is one blob, centred where it is", () => {
        const grid = gridWith([{ centre: [0.1, 10, 10], width: 1 }]);
        const blob = floodBlob(grid, [-0.3, 10, 10], LEVEL, 1, 3000);
        expect(blob.complete).toBe(true);
        expect(blob.centre[0]).toBeCloseTo(0.1, 1);
        // And the same blob one cell along
        const next = floodBlob(grid, [20.4, 10, 10], LEVEL, 1, 3000);
        expect(next.centre[0]).toBeCloseTo(20.1, 1);
        expect(next.volume).toBeCloseTo(blob.volume, 6);
    });

    test("an EM map's density stops at the edge of its data", () => {
        const grid = gridWith([{ centre: [0.1, 10, 10], width: 1 }], true);
        const blob = floodBlob(grid, [0.3, 10, 10], LEVEL, 1, 3000);
        const whole = floodBlob(gridWith([{ centre: [0.1, 10, 10], width: 1 }]), [0.3, 10, 10], LEVEL, 1, 3000);
        expect(blob.complete).toBe(true);
        // The half past the edge (and the plane of grid points on it stays): well short of the whole
        expect(blob.volume).toBeLessThan(0.85 * whole.volume);
        expect(blob.volume).toBeGreaterThan(0.4 * whole.volume);
        expect(blob.contains(-0.5, 10, 10)).toBe(false);
        expect(whole.contains(-0.5, 10, 10)).toBe(true);
    });

    test("density that goes on is given up on at the volume asked", () => {
        // A level everything is above: the whole cell, and every copy of it
        const grid = gridWith([{ centre: [10, 10, 10], width: 30 }]);
        const blob = floodBlob(grid, [10, 10, 10], LEVEL, 1, 200);
        expect(blob.complete).toBe(false);
        expect(blob.volume).toBeLessThan(400);
    });

    test("follows negative density for sign -1", () => {
        const grid = gridWith([{ centre: [10, 10, 10], width: 1, height: -1 }]);
        expect(floodBlob(grid, [10, 10, 10], LEVEL, 1, 3000)).toBeNull();
        const blob = floodBlob(grid, [10, 10, 10], LEVEL, -1, 3000);
        expect(blob.peakValue).toBeLessThan(-0.95);
        expect(blob.centre[2]).toBeCloseTo(10, 1);
    });

    test("no blob where no grid point around the seed is above the level", () => {
        const grid = gridWith([{ centre: [10, 10, 10], width: 1 }]);
        expect(floodBlob(grid, [15, 15, 15], LEVEL, 1, 3000)).toBeNull();
    });
});
