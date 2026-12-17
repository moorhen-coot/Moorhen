import { describe, expect, it } from "@jest/globals";
import { mapLevelRange } from "../../src/utils/mapLevelRange";

/** A histogram of a map whose values run from `lowest` to `highest`, in 400 bins. */
const histogram = (lowest: number, highest: number) => ({
    base: lowest,
    bin_width: (highest - lowest) / 400,
    counts: new Array(400).fill(1),
});

describe("mapLevelRange", () => {
    it("goes up to the map's highest value, not past it", () => {
        // 5a3h's 2Fo-Fc map: the range used to end at 5.90
        const [, top] = mapLevelRange(histogram(-1.0249, 3.8457), false);
        expect(top).toBeCloseTo(3.8457, 6);
    });

    it("for a difference map, goes up to its largest value either way", () => {
        expect(mapLevelRange(histogram(-0.5661, 0.9706), true)[1]).toBeCloseTo(0.9706, 6);
        expect(mapLevelRange(histogram(-1.4, 0.9), true)[1]).toBeCloseTo(1.4, 6);
    });

    it("gives a precision of a power of ten about a two-hundredth of the top", () => {
        expect(mapLevelRange(histogram(-1, 3.85), false)[0]).toBeCloseTo(0.01, 12);
        expect(mapLevelRange(histogram(-0.02, 0.15), false)[0]).toBeCloseTo(0.0001, 12);
        expect(mapLevelRange(histogram(0, 30), false)[0]).toBeCloseTo(0.1, 12);
    });

    it("does not depend on how negative an ordinary map goes", () => {
        expect(mapLevelRange(histogram(-3, 2), false)).toEqual(mapLevelRange(histogram(-0.1, 2), false));
    });
});
