/**
 * The density under the pointer, worked out here from the map's own grid.
 *
 * Moorhen holds each map over its whole unit cell (MoorhenMap.getUnitCellGrid: the grid the GPU
 * contours and the 2D slice use). Two things are read from it:
 *
 *  - where a line through the scene first goes inside a contour (firstContourCrossing): the
 *    pointer's line, at the level the map is drawn at, so the answer is the contour that is seen;
 *  - the blob that point is in (floodBlob): the grid points above the level joined to it, with
 *    their centre and volume - enough to tell a water from a ligand from the protein's density.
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
    /** The highest point (lowest, for sign -1) on the line before it leaves the contour again. */
    peak: Vec3;
    peakValue: number;
};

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
    const valueAt = (t: number): number => sampler.value(start[0] + t * direction[0], start[1] + t * direction[1], start[2] + t * direction[2]);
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
        // On through the density to where the line leaves it, keeping the highest point
        let peakT = t;
        let peakValue = valueAt(t);
        for (let onward = index + 1; onward <= samples; onward++) {
            const onwardT = onward / samples;
            const value = valueAt(onwardT);
            if (signOf(value) !== sign) break;
            if (value * sign > peakValue * sign) {
                peakValue = value;
                peakT = onwardT;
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
};

/** Grid points either side of the seed a blob can reach: it is followed inside this box only. */
const REACH = 512;
const SPAN = 2 * REACH + 1;

/**
 * The blob of density a point is in: the grid points at or above `level` (at or below minus the
 * level for `sign` -1) joined to it face to face.
 *
 * @param seed - A point inside the contour, as firstContourCrossing gives (its `peak`).
 * @param maxVolume - Å³ at which to stop following: the blob is then not `complete`.
 * @returns null if no grid point around the seed is inside the contour (a sliver between grid
 * points, which the interpolation makes and the grid does not hold).
 */
export const floodBlob = (grid: MapUnitCellGrid, seed: Vec3, level: number, sign: 1 | -1, maxVolume: number): MapBlob | null => {
    const { nu, nv, nw, orth, data } = grid;
    const toFrac = inverse3(orth);
    const periodic = !grid.isEM;
    const range = emRangeOf(grid);
    const wrap = (index: number, n: number): number => ((index % n) + n) % n;

    /** The value at a grid point, which may be outside the cell; nothing beyond an EM map's data. */
    const valueAt = (u: number, v: number, w: number): number => {
        if (!periodic && (u < range.min[0] || u >= range.max[0] || v < range.min[1] || v >= range.max[1] || w < range.min[2] || w >= range.max[2])) {
            return NaN;
        }
        return data[(wrap(w, nw) * nv + wrap(v, nv)) * nu + wrap(u, nu)];
    };
    const inside = (u: number, v: number, w: number): boolean => valueAt(u, v, w) * sign >= level;
    const toGrid = (x: number, y: number, z: number): Vec3 => [
        (toFrac[0] * x + toFrac[1] * y + toFrac[2] * z) * nu,
        (toFrac[3] * x + toFrac[4] * y + toFrac[5] * z) * nv,
        (toFrac[6] * x + toFrac[7] * y + toFrac[8] * z) * nw,
    ];
    const toWorld = (u: number, v: number, w: number): Vec3 => {
        const fu = u / nu;
        const fv = v / nv;
        const fw = w / nw;
        return [orth[0] * fu + orth[1] * fv + orth[2] * fw, orth[3] * fu + orth[4] * fv + orth[5] * fw, orth[6] * fu + orth[7] * fv + orth[8] * fw];
    };

    // Start from the grid point inside the contour nearest the seed, among those around it
    const seedGrid = toGrid(seed[0], seed[1], seed[2]);
    const base = seedGrid.map(Math.floor);
    let first: Vec3 | null = null;
    let firstDistance = Infinity;
    for (let dw = -1; dw <= 2; dw++) {
        for (let dv = -1; dv <= 2; dv++) {
            for (let du = -1; du <= 2; du++) {
                const u = base[0] + du;
                const v = base[1] + dv;
                const w = base[2] + dw;
                if (!inside(u, v, w)) continue;
                const distance = (u - seedGrid[0]) ** 2 + (v - seedGrid[1]) ** 2 + (w - seedGrid[2]) ** 2;
                if (distance < firstDistance) {
                    first = [u, v, w];
                    firstDistance = distance;
                }
            }
        }
    }
    if (!first) return null;

    const cellVolume = Math.abs(
        orth[0] * (orth[4] * orth[8] - orth[5] * orth[7]) - orth[1] * (orth[3] * orth[8] - orth[5] * orth[6]) + orth[2] * (orth[3] * orth[7] - orth[4] * orth[6])
    );
    const pointVolume = cellVolume / (nu * nv * nw);
    const maxPoints = Math.max(1, Math.ceil(maxVolume / pointVolume));

    // Grid points are kept as they are, not wrapped into the cell: a blob across a cell face is
    // one blob, with its centre where it is seen. One number each, relative to the first.
    const origin = first;
    const keyOf = (u: number, v: number, w: number): number =>
        ((w - origin[2] + REACH) * SPAN + (v - origin[1] + REACH)) * SPAN + (u - origin[0] + REACH);
    const inReach = (u: number, v: number, w: number): boolean =>
        Math.abs(u - origin[0]) <= REACH && Math.abs(v - origin[1]) <= REACH && Math.abs(w - origin[2]) <= REACH;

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
            if (found.has(key) || !inside(nu2, nv2, nw2)) continue;
            found.add(key);
            points.push(nu2, nv2, nw2);
        }
    }

    let weightSum = 0;
    const centreGrid = [0, 0, 0];
    let peakIndex = 0;
    let peakValue = -Infinity;
    for (let index = 0; index < points.length; index += 3) {
        const value = valueAt(points[index], points[index + 1], points[index + 2]) * sign;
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
    const centre = toWorld(centreGrid[0] / weightSum, centreGrid[1] / weightSum, centreGrid[2] / weightSum);
    let radius = 0;
    for (let index = 0; index < points.length; index += 3) {
        const point = toWorld(points[index], points[index + 1], points[index + 2]);
        radius = Math.max(radius, Math.hypot(point[0] - centre[0], point[1] - centre[1], point[2] - centre[2]));
    }

    return {
        centre,
        peak: toWorld(points[peakIndex], points[peakIndex + 1], points[peakIndex + 2]),
        peakValue: peakValue * sign,
        volume: (points.length / 3) * pointVolume,
        radius,
        complete,
        contains(x: number, y: number, z: number): boolean {
            const [gu, gv, gw] = toGrid(x, y, z);
            const u = Math.round(gu);
            const v = Math.round(gv);
            const w = Math.round(gw);
            return inReach(u, v, w) && found.has(keyOf(u, v, w));
        },
    };
};
