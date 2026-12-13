import { angleArc, angleBetweenVectors } from "../../src/utils/vectorAngles";

type Segment = Parameters<typeof angleArc>[0];

describe("the arc of a dihedral", () => {
    test("is drawn round the middle of the inner ends, in a frame of unit vectors", () => {
        const a: Segment = [
            [0, 1, 0],
            [0, 0, 0],
        ];
        const b: Segment = [
            [1, 0, 0],
            [1, 0, 1],
        ];
        expect(angleBetweenVectors(a, b)?.kind).toBe("dihedral");
        const arc = angleArc(a, b);
        expect(arc.kind).toBe("dihedral");
        expect(arc.origin).toEqual([0.5, 0, 0]);
        expect(arc.sweepDegrees).toBeCloseTo(90, 9);
        expect(arc.orientation.every(Number.isFinite)).toBe(true);
        for (const column of [0, 4, 8]) expect(Math.hypot(...arc.orientation.slice(column, column + 3))).toBeCloseTo(1, 9);
    });

    test("is none when a vector lies along the axis: it has no part across it to start the arc on", () => {
        // The first vector points at the second's near end. Its part across the axis is of no length, which
        // made a frame that was not a number.
        const along: Segment = [
            [0, 0, 0],
            [1, 0, 0],
        ];
        const other: Segment = [
            [2, 0, 0],
            [2, 1, 0],
        ];
        expect(angleArc(along, other)).toBeNull();
        expect(angleArc(other, along)).toBeNull();
        // Nearly along it: rounding noise is not a direction either
        const nearly: Segment = [
            [0, 1e-9, 0],
            [1, 0, 0],
        ];
        expect(angleArc(nearly, other)).toBeNull();
    });
});

describe("the arc of an angle", () => {
    test("is none for two vectors in line, which have no plane", () => {
        const a: Segment = [
            [0, 0, 0],
            [1, 0, 0],
        ];
        const b: Segment = [
            [1, 0, 0],
            [2, 0, 0],
        ];
        expect(angleBetweenVectors(a, b)).toEqual({ kind: "angle", degrees: 180 });
        expect(angleArc(a, b)).toBeNull();
    });
});
