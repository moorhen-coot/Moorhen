import { segmentInsideSphere } from "../../src/utils/goToBlob";

describe("segmentInsideSphere", () => {
    test("cuts a ray 10,000 Å long down to the sphere, keeping its direction", () => {
        const ray = segmentInsideSphere([0, 0, -10000], [0, 0, 10000], [1, 2, 3], 15);
        expect(ray).not.toBeNull();
        const [start, end] = ray;
        expect(start[2]).toBeLessThan(end[2]);
        for (const point of [start, end]) {
            expect(Math.hypot(point[0] - 1, point[1] - 2, point[2] - 3)).toBeCloseTo(15, 6);
        }
    });

    test("keeps the ends of a segment inside the sphere", () => {
        expect(segmentInsideSphere([0, 0, -5], [0, 0, 5], [0, 0, 0], 15)).toEqual([
            [0, 0, -5],
            [0, 0, 5],
        ]);
    });

    test("is null when the ray misses the sphere", () => {
        expect(segmentInsideSphere([20, 0, -100], [20, 0, 100], [0, 0, 0], 15)).toBeNull();
    });

    test("is null when the segment ends before the sphere", () => {
        expect(segmentInsideSphere([0, 0, -100], [0, 0, -50], [0, 0, 0], 15)).toBeNull();
    });
});
