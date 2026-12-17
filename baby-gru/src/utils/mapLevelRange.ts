/**
 * The range a map's contour level can usefully be set in: what its level slider covers, and (for
 * an EM map) the step the mouse wheel changes it by.
 */

/** A histogram of a map's values: `base` is the lowest, each of `counts` is `bin_width` wide. */
type MapHistogram = { base: number; bin_width: number; counts: ArrayLike<number> };

/**
 * @param isDifference - A difference map is contoured at plus and minus the level, so its most
 * negative value counts as much as its highest.
 * @returns `[precision, top]`: the top is the largest value in the map (in size, for a difference
 * map) - above it there is nothing to contour - and the precision a power of ten about a
 * two-hundredth of that.
 */
export const mapLevelRange = (histogram: MapHistogram, isDifference: boolean): [number, number] => {
    const lowest = histogram.base;
    const highest = histogram.base + histogram.bin_width * histogram.counts.length;
    const top = isDifference ? Math.max(highest, -lowest) : highest;
    const precision = Math.pow(10, -Math.abs(Math.floor(Math.log10(top / 200))));
    return [precision, top];
};
