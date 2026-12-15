/**
 * The density under the pointer, worked out here from the map's own grid.
 *
 * Moorhen holds each map over its whole unit cell (MoorhenMap.getUnitCellGrid: the grid the GPU
 * contours and the 2D slice use). Two things are read from it:
 *
 *  - where a line through the scene first goes inside a contour (firstContourCrossing): the
 *    pointer's line, at the level the map is drawn at, so the answer is the contour that is seen;
 *  - the blob that point is in (floodBlob): the grid points above the level joined to it, with
 *    their centre and volume - enough to tell a water from a ligand from the protein's density;
 *  - the peak that point is on (localMaximum), and the part of the density that no atom
 *    accounts for (unbuiltBlob): density shared out among its peaks, so that a ligand's is cut
 *    from the protein's it is joined to;
 *  - the blob a peak has to itself once the level is raised enough to part it from the rest
 *    (isolateBlob), for density that goes on with nothing to say which part is which.
 *
 * Nothing is asked of the Coot worker, so the answer does not wait behind a refinement, and any
 * displayed map can be asked, each at its own level.
 */
import type { MapUnitCellGrid } from "../WebGPUComponents/mapContour/mapContourBox";
import { emRangeOf, inverse3 } from "../WebGPUComponents/mapContour/mapContourBox";
import type { MapGridSampler } from "./mapSlice/mapGridSampler";

export type Vec3 = [number, number, number];

export type ContourCrossing = {
    /** How far along the line, from 0 at its start to 1 at its end. */
    t: number;
    /** Where the line goes inside the contour. */
    point: Vec3;
    /** 1 for density above the level; -1 for a difference map's density below minus the level. */
    sign: 1 | -1;
    /**
     * The top of the first rise of density on the line (the bottom of the first dip, for sign -1):
     * the highest point before the density falls away again or the line leaves the contour. Where
     * a blob runs on into other density behind it, this is the blob's, not the other's however
     * much higher that is.
     */
    peak: Vec3;
    peakValue: number;
};

/**
 * How far the density on the line must fall from its highest point so far for that point to be
 * the top of a rise, as a share of its height above the contour level: enough not to be the
 * interpolation's ripple, little enough to part two atoms' density that the contour joins.
 */
const RISE_ENDS_AT = 0.15;

/** No line is sampled at more points than this: a longer one is sampled more coarsely. */
const MAX_LINE_SAMPLES = 4000;

/**
 * Where the line from `start` to `end` first goes inside the map's contour at `level`.
 *
 * @param signed - A difference map: the contour at minus the level counts too.
 * @returns null if the line stays outside the contour.
 */
export const firstContourCrossing = (
    sampler: MapGridSampler,
    start: Vec3,
    end: Vec3,
    level: number,
    signed: boolean = false
): ContourCrossing | null => {
    const direction: Vec3 = [end[0] - start[0], end[1] - start[1], end[2] - start[2]];
    const length = Math.hypot(...direction);
    if (!(length > 0) || !(level > 0)) return null;
    // Finer than the grid: the field between grid points is the interpolation's, which cannot
    // hold anything much thinner than a grid cell
    const samples = Math.min(MAX_LINE_SAMPLES, Math.max(2, Math.ceil(length / (sampler.spacing * 0.4))));
    const valueAt = (t: number): number =>
        sampler.value(start[0] + t * direction[0], start[1] + t * direction[1], start[2] + t * direction[2]);
    const at = (t: number): Vec3 => [start[0] + t * direction[0], start[1] + t * direction[1], start[2] + t * direction[2]];
    const signOf = (value: number): 1 | -1 | 0 => (value >= level ? 1 : signed && value <= -level ? -1 : 0);

    let previousT = 0;
    for (let index = 0; index <= samples; index++) {
        const t = index / samples;
        const sign = signOf(valueAt(t));
        if (sign === 0) {
            previousT = t;
            continue;
        }
        // Inside from this sample: the way in lies between it and the one before
        let outside = previousT;
        let inside = t;
        for (let step = 0; step < 12 && inside > outside; step++) {
            const middle = (outside + inside) / 2;
            if (signOf(valueAt(middle)) === sign) inside = middle;
            else outside = middle;
        }
        // On up the first rise of the density, to where it falls away again or the line leaves it
        let peakT = t;
        let peakValue = valueAt(t);
        for (let onward = index + 1; onward <= samples; onward++) {
            const onwardT = onward / samples;
            const value = valueAt(onwardT);
            if (signOf(value) !== sign) break;
            if (value * sign > peakValue * sign) {
                peakValue = value;
                peakT = onwardT;
            } else if ((peakValue - value) * sign > RISE_ENDS_AT * (peakValue * sign - level)) {
                break;
            }
        }
        return { t: inside, point: at(inside), sign, peak: at(peakT), peakValue };
    }
    return null;
};

export type MapBlob = {
    /** The centre of the blob, each grid point weighing by how far it is above the level. */
    centre: Vec3;
    /** Its highest grid point (lowest, for sign -1). */
    peak: Vec3;
    peakValue: number;
    /** The level it was followed at. */
    level: number;
    /** Å³. For a blob that was not followed to its end, of the part that was. */
    volume: number;
    /** The furthest of its grid points from the centre, Å. */
    radius: number;
    /**
     * Followed to its end. False when it ran past `maxVolume`: density that goes on - a
     * protein's, at an ordinary level - whose centre and volume say nothing about it.
     */
    complete: boolean;
    /** Whether a point is in the blob: whether the grid point nearest it is. */
    contains(x: number, y: number, z: number): boolean;
    /** Each of its grid points, in world coordinates. */
    forEachPoint(callback: (x: number, y: number, z: number) => void): void;
};

/** Grid points either side of the seed a blob can reach: it is followed inside this box only. */
const REACH = 512;
const SPAN = 2 * REACH + 1;

/** The grid as a field of values at whole-number points, which may be outside the cell. */
const gridFrame = (grid: MapUnitCellGrid) => {
    const { nu, nv, nw, orth, data } = grid;
    const toFrac = inverse3(orth);
    const periodic = !grid.isEM;
    const range = emRangeOf(grid);
    const wrap = (index: number, n: number): number => ((index % n) + n) % n;
    const cellVolume = Math.abs(
        orth[0] * (orth[4] * orth[8] - orth[5] * orth[7]) -
            orth[1] * (orth[3] * orth[8] - orth[5] * orth[6]) +
            orth[2] * (orth[3] * orth[7] - orth[4] * orth[6])
    );
    return {
        pointVolume: cellVolume / (nu * nv * nw),
        /** The value at a grid point; nothing (NaN) beyond an EM map's data. */
        valueAt(u: number, v: number, w: number): number {
            if (
                !periodic &&
                (u < range.min[0] || u >= range.max[0] || v < range.min[1] || v >= range.max[1] || w < range.min[2] || w >= range.max[2])
            ) {
                return NaN;
            }
            return data[(wrap(w, nw) * nv + wrap(v, nv)) * nu + wrap(u, nu)];
        },
        toGrid(x: number, y: number, z: number): Vec3 {
            return [
                (toFrac[0] * x + toFrac[1] * y + toFrac[2] * z) * nu,
                (toFrac[3] * x + toFrac[4] * y + toFrac[5] * z) * nv,
                (toFrac[6] * x + toFrac[7] * y + toFrac[8] * z) * nw,
            ];
        },
        toWorld(u: number, v: number, w: number): Vec3 {
            const fu = u / nu;
            const fv = v / nv;
            const fw = w / nw;
            return [
                orth[0] * fu + orth[1] * fv + orth[2] * fw,
                orth[3] * fu + orth[4] * fv + orth[5] * fw,
                orth[6] * fu + orth[7] * fv + orth[8] * fw,
            ];
        },
    };
};

/** The grid point inside the contour nearest a point, among those around it; null if none is. */
const gridPointInside = (frame: ReturnType<typeof gridFrame>, seed: Vec3, level: number, sign: 1 | -1): Vec3 | null => {
    const seedGrid = frame.toGrid(seed[0], seed[1], seed[2]);
    const base = seedGrid.map(Math.floor);
    let first: Vec3 | null = null;
    let firstDistance = Infinity;
    for (let dw = -1; dw <= 2; dw++) {
        for (let dv = -1; dv <= 2; dv++) {
            for (let du = -1; du <= 2; du++) {
                const u = base[0] + du;
                const v = base[1] + dv;
                const w = base[2] + dw;
                if (!(frame.valueAt(u, v, w) * sign >= level)) continue;
                const distance = (u - seedGrid[0]) ** 2 + (v - seedGrid[1]) ** 2 + (w - seedGrid[2]) ** 2;
                if (distance < firstDistance) {
                    first = [u, v, w];
                    firstDistance = distance;
                }
            }
        }
    }
    return first;
};

/** Grid points as one number each, relative to a first one: they are kept as they are, not wrapped into the cell. */
const keying = (origin: Vec3) => ({
    keyOf: (u: number, v: number, w: number): number =>
        ((w - origin[2] + REACH) * SPAN + (v - origin[1] + REACH)) * SPAN + (u - origin[0] + REACH),
    inReach: (u: number, v: number, w: number): boolean =>
        Math.abs(u - origin[0]) <= REACH && Math.abs(v - origin[1]) <= REACH && Math.abs(w - origin[2]) <= REACH,
});

/**
 * The grid points inside the contour joined face to face to `first`, nearest first, up to
 * `maxPoints` of them - of those `keep` allows, when given.
 */
const joinedPoints = (
    frame: ReturnType<typeof gridFrame>,
    first: Vec3,
    level: number,
    sign: 1 | -1,
    maxPoints: number,
    keep?: (key: number) => boolean
): { points: number[]; found: Set<number>; complete: boolean } => {
    const { keyOf, inReach } = keying(first);
    const found = new Set<number>([keyOf(first[0], first[1], first[2])]);
    const points: number[] = [first[0], first[1], first[2]];
    let complete = true;
    for (let next = 0; next < points.length; next += 3) {
        if (found.size >= maxPoints) {
            complete = false;
            break;
        }
        const u = points[next];
        const v = points[next + 1];
        const w = points[next + 2];
        for (let face = 0; face < 6; face++) {
            const step = face < 3 ? 1 : -1;
            const nu2 = u + (face % 3 === 0 ? step : 0);
            const nv2 = v + (face % 3 === 1 ? step : 0);
            const nw2 = w + (face % 3 === 2 ? step : 0);
            if (!inReach(nu2, nv2, nw2)) {
                complete = false;
                continue;
            }
            const key = keyOf(nu2, nv2, nw2);
            if (found.has(key) || !(frame.valueAt(nu2, nv2, nw2) * sign >= level) || (keep && !keep(key))) continue;
            found.add(key);
            points.push(nu2, nv2, nw2);
        }
    }
    return { points, found, complete };
};

/** A blob from its grid points (`points`: u, v, w of each; `found`: their keys relative to the first). */
const blobOf = (
    frame: ReturnType<typeof gridFrame>,
    points: number[],
    found: Set<number>,
    level: number,
    sign: 1 | -1,
    complete: boolean
): MapBlob => {
    const { keyOf, inReach } = keying([points[0], points[1], points[2]]);
    let weightSum = 0;
    const centreGrid = [0, 0, 0];
    let peakIndex = 0;
    let peakValue = -Infinity;
    for (let index = 0; index < points.length; index += 3) {
        const value = frame.valueAt(points[index], points[index + 1], points[index + 2]) * sign;
        // A grid point exactly at the level still counts for something
        const weight = value - level + 1e-6 * level;
        weightSum += weight;
        centreGrid[0] += weight * points[index];
        centreGrid[1] += weight * points[index + 1];
        centreGrid[2] += weight * points[index + 2];
        if (value > peakValue) {
            peakValue = value;
            peakIndex = index;
        }
    }
    const centre = frame.toWorld(centreGrid[0] / weightSum, centreGrid[1] / weightSum, centreGrid[2] / weightSum);
    let radius = 0;
    for (let index = 0; index < points.length; index += 3) {
        const point = frame.toWorld(points[index], points[index + 1], points[index + 2]);
        radius = Math.max(radius, Math.hypot(point[0] - centre[0], point[1] - centre[1], point[2] - centre[2]));
    }

    return {
        centre,
        peak: frame.toWorld(points[peakIndex], points[peakIndex + 1], points[peakIndex + 2]),
        peakValue: peakValue * sign,
        level,
        volume: (points.length / 3) * frame.pointVolume,
        radius,
        complete,
        contains(x: number, y: number, z: number): boolean {
            const [gu, gv, gw] = frame.toGrid(x, y, z);
            const u = Math.round(gu);
            const v = Math.round(gv);
            const w = Math.round(gw);
            return inReach(u, v, w) && found.has(keyOf(u, v, w));
        },
        forEachPoint(callback: (x: number, y: number, z: number) => void): void {
            for (let index = 0; index < points.length; index += 3) {
                const point = frame.toWorld(points[index], points[index + 1], points[index + 2]);
                callback(point[0], point[1], point[2]);
            }
        },
    };
};

/**
 * The blob of density a point is in: the grid points at or above `level` (at or below minus the
 * level for `sign` -1) joined to it face to face.
 *
 * A blob across a cell face is one blob, with its centre where it is seen.
 *
 * @param seed - A point inside the contour, as firstContourCrossing gives (its `peak`).
 * @param maxVolume - Å³ at which to stop following: the blob is then not `complete`.
 * @returns null if no grid point around the seed is inside the contour (a sliver between grid
 * points, which the interpolation makes and the grid does not hold).
 */
export const floodBlob = (grid: MapUnitCellGrid, seed: Vec3, level: number, sign: 1 | -1, maxVolume: number): MapBlob | null => {
    const frame = gridFrame(grid);
    const first = gridPointInside(frame, seed, level, sign);
    if (!first) return null;
    const maxPoints = Math.max(1, Math.ceil(maxVolume / frame.pointVolume));
    const { points, found, complete } = joinedPoints(frame, first, level, sign, maxPoints);
    return blobOf(frame, points, found, level, sign, complete);
};

/**
 * The part of the density a point is in that no atom accounts for.
 *
 * At the level a map is looked at, the density of something not built - a ligand, a water - is
 * usually joined to the density of what is built around it. Density is shared out here among its
 * peaks instead: each grid point belongs to the peak uphill from it. A peak is built or not
 * (`isBuilt`: is there an atom there), and the blob is the points of the peaks that are not,
 * joined to the one clicked. So a ligand's density is cut from the protein's where the two meet,
 * along the valley between their peaks, and all of the ligand's own peaks stay together.
 *
 * Not all density has a peak of its own: an atom not built 1.4 Å from one that is (a ligand
 * bound covalently, the next atom of a side chain) is a shoulder on that atom's peak. So density
 * with no atom anywhere near it (`unexplained`) is not built either, whatever peak it runs up
 * to. On its own - a blob with no peak of its own in it - it must reach well clear of the model
 * somewhere: the density of a heavy or a mobile atom reaches a little further out than most, and
 * the shell of it beyond the usual is that atom's.
 *
 * @param seed - A point inside the contour. Density not built within a grid step of it counts
 * as pointed at: a pointer aims no finer.
 * @param maxVolume - Å³ of density looked at round the seed, built or not. The blob is not
 * `complete` when it runs to the edge of that.
 * @param isBuilt - Whether a peak at this place (world coordinates) is an atom's.
 * @param unexplained - `isFar`: whether a place has no atom near it; `isClear`: whether it is
 * further from every atom than an atom's own density reaches. A blob that is only far density
 * and nowhere clear is left to the model.
 * @returns The blob, and whether it is `joined` to built density at this level; null if the
 * density clicked is built, or there is none at the seed.
 */
export const unbuiltBlob = (
    grid: MapUnitCellGrid,
    seed: Vec3,
    level: number,
    sign: 1 | -1,
    maxVolume: number,
    isBuilt: (x: number, y: number, z: number) => boolean,
    unexplained?: { isFar: (x: number, y: number, z: number) => boolean; isClear: (x: number, y: number, z: number) => boolean }
): { blob: MapBlob; joined: boolean } | null => {
    const frame = gridFrame(grid);
    const first = gridPointInside(frame, seed, level, sign);
    if (!first) return null;
    const maxPoints = Math.max(1, Math.ceil(maxVolume / frame.pointVolume));
    const all = joinedPoints(frame, first, level, sign, maxPoints);
    const { keyOf, inReach } = keying(first);

    // The peak each grid point belongs to: uphill by the steepest of its 26 neighbours until none is higher
    const peakOf = new Map<number, number>();
    const builtPeaks = new Map<number, boolean>();
    const path: number[] = [];
    const peakAbove = (u: number, v: number, w: number): number => {
        path.length = 0;
        let peak: number;
        for (;;) {
            const key = keyOf(u, v, w);
            const known = peakOf.get(key);
            if (known !== undefined) {
                peak = known;
                break;
            }
            path.push(key);
            let bestValue = frame.valueAt(u, v, w) * sign;
            let bu = u;
            let bv = v;
            let bw = w;
            for (let dw = -1; dw <= 1; dw++) {
                for (let dv = -1; dv <= 1; dv++) {
                    for (let du = -1; du <= 1; du++) {
                        const value = frame.valueAt(u + du, v + dv, w + dw) * sign;
                        if (value > bestValue && inReach(u + du, v + dv, w + dw)) {
                            bestValue = value;
                            bu = u + du;
                            bv = v + dv;
                            bw = w + dw;
                        }
                    }
                }
            }
            if (bu === u && bv === v && bw === w) {
                peak = key;
                const at = frame.toWorld(u, v, w);
                builtPeaks.set(key, isBuilt(at[0], at[1], at[2]));
                break;
            }
            u = bu;
            v = bv;
            w = bw;
        }
        for (const key of path) peakOf.set(key, peak);
        return peak;
    };

    const unbuilt = new Set<number>();
    /** Those of them that belong to a peak with no atom on it */
    const ofOwnPeak = new Set<number>();
    for (let index = 0; index < all.points.length; index += 3) {
        const u = all.points[index];
        const v = all.points[index + 1];
        const w = all.points[index + 2];
        const key = keyOf(u, v, w);
        if (!builtPeaks.get(peakAbove(u, v, w))) {
            unbuilt.add(key);
            ofOwnPeak.add(key);
        } else if (unexplained) {
            const at = frame.toWorld(u, v, w);
            if (unexplained.isFar(at[0], at[1], at[2])) unbuilt.add(key);
        }
    }

    // From the grid point clicked, or the nearest one beside it that is not built
    const seedGrid = frame.toGrid(seed[0], seed[1], seed[2]);
    let start: Vec3 | null = null;
    let startDistance = Infinity;
    for (let dw = -1; dw <= 1; dw++) {
        for (let dv = -1; dv <= 1; dv++) {
            for (let du = -1; du <= 1; du++) {
                const u = first[0] + du;
                const v = first[1] + dv;
                const w = first[2] + dw;
                if (!unbuilt.has(keyOf(u, v, w))) continue;
                // The one clicked itself before any other
                const distance =
                    du === 0 && dv === 0 && dw === 0 ? -1 : (u - seedGrid[0]) ** 2 + (v - seedGrid[1]) ** 2 + (w - seedGrid[2]) ** 2;
                if (distance < startDistance) {
                    start = [u, v, w];
                    startDistance = distance;
                }
            }
        }
    }
    if (!start) return null;

    // joinedPoints numbers the points from where it starts: `unbuilt` is numbered from `first`
    const shift = ((start[2] - first[2]) * SPAN + (start[1] - first[1])) * SPAN + (start[0] - first[0]);
    const own = joinedPoints(frame, start, level, sign, maxPoints, key => unbuilt.has(key + shift));
    if (unexplained) {
        let isBlob = false;
        for (const key of own.found) {
            if (ofOwnPeak.has(key + shift)) {
                isBlob = true;
                break;
            }
        }
        for (let index = 0; index < own.points.length && !isBlob; index += 3) {
            const at = frame.toWorld(own.points[index], own.points[index + 1], own.points[index + 2]);
            isBlob = unexplained.isClear(at[0], at[1], at[2]);
        }
        if (!isBlob) return null;
    }
    // Not followed to its end if what was looked at stopped short and the blob is most of it
    const complete = all.complete || own.points.length < 0.5 * all.points.length;
    return {
        blob: blobOf(frame, own.points, own.found, level, sign, complete),
        joined: own.points.length < all.points.length || !all.complete,
    };
};

export type MapPeak = {
    /** Where the density is highest (lowest, for sign -1), to a fraction of a grid step. */
    point: Vec3;
    value: number;
};

/**
 * The peak a point is on: uphill from it, grid point to grid point, to one with no higher
 * neighbour, then between the grid points by the interpolated field.
 *
 * @param seed - A point inside the contour.
 * @returns null if no grid point around the seed is inside the contour.
 */
export const localMaximum = (grid: MapUnitCellGrid, sampler: MapGridSampler, seed: Vec3, level: number, sign: 1 | -1): MapPeak | null => {
    const frame = gridFrame(grid);
    const at = gridPointInside(frame, seed, level, sign);
    if (!at) return null;
    let value = frame.valueAt(at[0], at[1], at[2]) * sign;
    // Uphill by the steepest of the 26 neighbours; every step is higher, so it ends
    for (;;) {
        let best: Vec3 | null = null;
        let bestValue = value;
        for (let dw = -1; dw <= 1; dw++) {
            for (let dv = -1; dv <= 1; dv++) {
                for (let du = -1; du <= 1; du++) {
                    const neighbour = frame.valueAt(at[0] + du, at[1] + dv, at[2] + dw) * sign;
                    if (neighbour > bestValue) {
                        bestValue = neighbour;
                        best = [at[0] + du, at[1] + dv, at[2] + dw];
                    }
                }
            }
        }
        if (!best) break;
        at[0] = best[0];
        at[1] = best[1];
        at[2] = best[2];
        value = bestValue;
    }

    // Between the grid points: step along each axis while it goes up, halving the step when it does not
    const point = frame.toWorld(at[0], at[1], at[2]);
    let best = sampler.value(point[0], point[1], point[2]) * sign;
    for (let step = sampler.spacing / 2; step > 0.01;) {
        let moved = false;
        for (let axis = 0; axis < 3; axis++) {
            for (const direction of [1, -1]) {
                const trial: Vec3 = [point[0], point[1], point[2]];
                trial[axis] += direction * step;
                const trialValue = sampler.value(trial[0], trial[1], trial[2]) * sign;
                if (trialValue > best) {
                    best = trialValue;
                    point[axis] = trial[axis];
                    moved = true;
                }
            }
        }
        if (!moved) step /= 2;
    }
    return { point, value: best * sign };
};

/**
 * The blob a peak has to itself: the blob around it at the lowest level, from `level` up, at
 * which it is followed to its end and `clear` says yes.
 *
 * Density joined to more at the level it is drawn at - a water's that touches the protein's, two
 * waters' that touch - comes apart as the level rises, each peak keeping its own part. `clear`
 * is what "apart" means to the caller: no atom in it, say.
 *
 * @param clear - Must stay true as the blob shrinks: the level is found by halving.
 * @returns null if not even the peak's own grid point is clear.
 */
export const isolateBlob = (
    grid: MapUnitCellGrid,
    peak: MapPeak,
    level: number,
    sign: 1 | -1,
    maxVolume: number,
    clear: (blob: MapBlob) => boolean = () => true
): MapBlob | null => {
    const good = (at: number): MapBlob | null => {
        const blob = floodBlob(grid, peak.point, at, sign, maxVolume);
        return blob && blob.complete && clear(blob) ? blob : null;
    };
    const whole = good(level);
    if (whole) return whole;
    // The peak is between grid points, and higher than any of them: start from the highest of them
    const top = floodBlob(grid, peak.point, level, sign, 0);
    if (!top) return null;
    let high = top.peakValue * sign;
    let best = good(high);
    if (!best) return null;
    let low = level;
    for (let step = 0; step < 10; step++) {
        const middle = (low + high) / 2;
        const blob = good(middle);
        if (blob) {
            best = blob;
            high = middle;
        } else {
            low = middle;
        }
    }
    return best;
};

/**
 * The part of the segment from `start` to `end` that lies inside a sphere, in the same direction; null if the
 * segment misses it.
 */
export const segmentInsideSphere = (start: Vec3, end: Vec3, centre: Vec3, radius: number): [Vec3, Vec3] | null => {
    const d = [end[0] - start[0], end[1] - start[1], end[2] - start[2]];
    const lengthSquared = d[0] * d[0] + d[1] * d[1] + d[2] * d[2];
    if (!(lengthSquared > 0) || !(radius > 0)) return null;
    // The point of the line nearest the centre, as a fraction of the way from start to end
    const toCentre = [centre[0] - start[0], centre[1] - start[1], centre[2] - start[2]];
    const foot = (toCentre[0] * d[0] + toCentre[1] * d[1] + toCentre[2] * d[2]) / lengthSquared;
    const offFoot = [toCentre[0] - foot * d[0], toCentre[1] - foot * d[1], toCentre[2] - foot * d[2]];
    const missSquared = offFoot[0] * offFoot[0] + offFoot[1] * offFoot[1] + offFoot[2] * offFoot[2];
    if (missSquared > radius * radius) return null;
    const half = Math.sqrt((radius * radius - missSquared) / lengthSquared);
    const from = Math.max(0, foot - half);
    const to = Math.min(1, foot + half);
    if (from >= to) return null;
    const at = (t: number): Vec3 => [start[0] + t * d[0], start[1] + t * d[1], start[2] + t * d[2]];
    return [at(from), at(to)];
};
