/**
 * Where things go on the wheel, and what the pointer is on.
 *
 * Pure numbers: nothing here knows what an item does or how a wedge is drawn. Angles are in
 * degrees, 0 pointing up and growing clockwise, so "top, right, bottom, left" are 0, 90, 180
 * and 270. Positions are relative to the centre of the wheel, y growing downwards as on screen.
 *
 * The pointer is matched to a wedge by angle and distance, not by which element it is over.
 * That is what lets a press-drag-release pick an item without the pointer ever stopping on it,
 * and it means the drawn shape and the picked shape cannot drift apart: both come from the
 * same four numbers.
 */
import type { Direction, RadialGroup, RadialItem } from "./types";

/**
 * The size of everything, in pixels. Change a number and the wheel follows.
 *
 * From the centre outwards: the hub (what was clicked; a dead zone under the pointer), the
 * inner ring (the four quick slots), the outer ring (everything, by group) and the fan (the
 * variants of the item the pointer is on).
 */
export const WHEEL = {
    hub: 36,
    innerIn: 42,
    innerOut: 102,
    outerIn: 108,
    outerOut: 186,
    /** The first row of a fan. Further rows are the same depth, `fanRowGap` apart. */
    fanIn: 192,
    fanOut: 238,
    fanRowGap: 4,
    /** The widest a fan spreads, in degrees; with more variants than fit it grows a second row. */
    fanMaxSpan: 150,
    /** Space between two wedges of one ring. */
    gap: 4,
    /** Degrees between two groups of the outer ring, at least. */
    groupGap: 7,
    /** The widest an outer wedge gets, however few there are. */
    maxItemAngle: 32,
    /** Width of a fan wedge along its arc: for a label, for a short code (ALA) and for a swatch. */
    fanItemArc: 66,
    fanCodeArc: 44,
    fanSwatchArc: 36,
    /** How far past the outermost ring still counts as on it, so a flick need not be exact. */
    overshoot: 26,
    /** How far the pointer must travel from the press for a release to choose something. */
    gestureTravel: 14,
    /**
     * How long the pointer must rest on another item before an open fan gives way to it, in
     * milliseconds: the way to a fan's far end often crosses a neighbour.
     */
    fanDwell: 160,
};

export type Ring = "inner" | "outer" | "fan";

export type Wedge = {
    ring: Ring;
    item: RadialItem;
    /** Start and end angle, end > start. Either may lie outside 0-360. */
    start: number;
    end: number;
    r0: number;
    r1: number;
    /** For an outer wedge, the direction of its group. */
    direction?: Direction;
};

const DIRECTION_ANGLE: Record<Direction, number> = { top: 0, right: 90, bottom: 180, left: 270 };
const DIRECTION_ORDER: Direction[] = ["top", "right", "bottom", "left"];

const toRadians = (degrees: number): number => (degrees * Math.PI) / 180;

/** An angle brought into 0-360. */
export const normaliseAngle = (degrees: number): number => ((degrees % 360) + 360) % 360;

/** The point at an angle and a distance from the centre. */
export const polar = (angle: number, radius: number): { x: number; y: number } => ({
    x: radius * Math.sin(toRadians(angle)),
    y: -radius * Math.cos(toRadians(angle)),
});

/** The middle of a wedge, where its icon and label go. */
export const wedgeCentre = (wedge: Wedge): { x: number; y: number } => polar((wedge.start + wedge.end) / 2, (wedge.r0 + wedge.r1) / 2);

/**
 * The outer ring: each group centred on its direction, all wedges the same width.
 *
 * When the groups are small they sit exactly at top, right, bottom and left with space between
 * them. When one is big enough to run into its neighbour the two are pushed apart, sharing the
 * overlap, until none touch - so a direction drifts a little rather than a group being squeezed.
 * The top group is the exception: it stays put and its neighbours do all the moving.
 */
export const layoutOuter = (groups: RadialGroup[]): Wedge[] => {
    const present = DIRECTION_ORDER.map(direction => groups.find(group => group.direction === direction)).filter(
        (group): group is RadialGroup => Boolean(group) && group.items.length > 0
    );
    const count = present.reduce((total, group) => total + group.items.length, 0);
    if (count === 0) return [];

    const itemAngle = Math.min(WHEEL.maxItemAngle, (360 - present.length * WHEEL.groupGap) / count);
    const spans = present.map(group => group.items.length * itemAngle);
    const starts = present.map((group, index) => DIRECTION_ANGLE[group.direction] - spans[index] / 2);

    // The top group does not move: whatever else drifts, up keeps its meaning exactly
    const pinned = present.findIndex(group => group.direction === "top");
    if (present.length > 1) {
        for (let pass = 0; pass < 80; pass++) {
            let moved = false;
            for (let index = 0; index < present.length; index++) {
                const next = (index + 1) % present.length;
                // The neighbour clockwise, a turn further round when it is the first group again
                const nextStart = starts[next] + (next <= index ? 360 : 0);
                const overlap = starts[index] + spans[index] + WHEEL.groupGap - nextStart;
                if (overlap > 0.01) {
                    if (index === pinned) {
                        starts[next] += overlap;
                    } else if (next === pinned) {
                        starts[index] -= overlap;
                    } else {
                        starts[index] -= overlap / 2;
                        starts[next] += overlap / 2;
                    }
                    moved = true;
                }
            }
            if (!moved) break;
        }
    }

    return present.flatMap((group, groupIndex) =>
        group.items.map((item, itemIndex): Wedge => ({
            ring: "outer",
            item,
            start: starts[groupIndex] + itemIndex * itemAngle,
            end: starts[groupIndex] + (itemIndex + 1) * itemAngle,
            r0: WHEEL.outerIn,
            r1: WHEEL.outerOut,
            direction: group.direction,
        }))
    );
};

/** The inner ring: four quarter-turn slots, top, right, bottom, left. An empty slot has no wedge. */
export const layoutInner = (slots: (RadialItem | null)[]): Wedge[] =>
    slots.flatMap((item, index): Wedge[] =>
        item ? [{ ring: "inner", item, start: index * 90 - 45, end: index * 90 + 45, r0: WHEEL.innerIn, r1: WHEEL.innerOut }] : []
    );

/**
 * The fan: the variants of an outer wedge, beyond it and centred on it. Each wedge is as wide
 * along the arc as its label needs. A fan spreads no wider than `fanMaxSpan`, so every variant
 * stays a short way out from its parent; variants that do not fit in one row go in a second
 * beyond the first.
 */
export const layoutFan = (parent: Wedge): Wedge[] => {
    const children = parent.item.children ?? [];
    if (children.length === 0) return [];
    const depth = WHEEL.fanOut - WHEEL.fanIn;
    const arcOf = (item: RadialItem): number =>
        "swatch" in item.icon ? WHEEL.fanSwatchArc : "text" in item.icon ? WHEEL.fanCodeArc : WHEEL.fanItemArc;
    const degreesAt = (item: RadialItem, radius: number): number => (arcOf(item) / radius) * (180 / Math.PI);

    const firstRowRadius = (WHEEL.fanIn + WHEEL.fanOut) / 2;
    const inOneRow = children.reduce((sum, item) => sum + degreesAt(item, firstRowRadius), 0);
    const rows = Math.max(1, Math.ceil(inOneRow / WHEEL.fanMaxSpan));
    const perRow = Math.ceil(children.length / rows);
    const centre = (parent.start + parent.end) / 2;

    const wedges: Wedge[] = [];
    for (let row = 0; row < rows; row++) {
        const items = children.slice(row * perRow, (row + 1) * perRow);
        const r0 = WHEEL.fanIn + row * (depth + WHEEL.fanRowGap);
        const r1 = r0 + depth;
        const angles = items.map(item => degreesAt(item, (r0 + r1) / 2));
        let angle = centre - angles.reduce((sum, each) => sum + each, 0) / 2;
        items.forEach((item, index) => {
            wedges.push({ ring: "fan", item, start: angle, end: angle + angles[index], r0, r1 });
            angle += angles[index];
        });
    }
    return wedges;
};

/** How far out the fan of an item would reach; the outer ring's edge for an item with none. */
export const fanReach = (wedge: Wedge): number => layoutFan(wedge).reduce((reach, child) => Math.max(reach, child.r1), WHEEL.outerOut);

/** Whether an angle falls in a wedge's span. */
const spans = (wedge: Wedge, angle: number): boolean => normaliseAngle(angle - wedge.start) < wedge.end - wedge.start;

export type PointerPlace =
    /** On the hub: the dead zone the pointer starts in. */
    | { where: "hub" }
    /** On a wedge. */
    | { where: "wedge"; wedge: Wedge }
    /** Among the rings but on no wedge: a gap, an empty slot. */
    | { where: "between" }
    /** Beyond the wheel altogether. */
    | { where: "outside" };

/**
 * What is at a position.
 *
 * The outermost ring showing reaches a little past its drawn edge (`overshoot`), so a flick
 * that overruns still lands. While a fan is open the band between the outer ring and the fan
 * belongs to the fan's parent, so that crossing it does not close the fan.
 */
export const placeOf = (dx: number, dy: number, inner: Wedge[], outer: Wedge[], fan: Wedge[], fanParent: Wedge | null): PointerPlace => {
    const radius = Math.hypot(dx, dy);
    if (radius < WHEEL.hub) return { where: "hub" };
    const angle = normaliseAngle((Math.atan2(dx, -dy) * 180) / Math.PI);
    const find = (wedges: Wedge[]) => wedges.find(wedge => spans(wedge, angle));

    if (radius < (WHEEL.innerOut + WHEEL.outerIn) / 2) {
        const wedge = find(inner);
        return wedge ? { where: "wedge", wedge } : { where: "between" };
    }
    const hasFan = fan.length > 0;
    const outerEdge = hasFan ? (WHEEL.outerOut + WHEEL.fanIn) / 2 : WHEEL.outerOut + WHEEL.overshoot;
    if (radius < outerEdge) {
        const wedge = find(outer);
        return wedge ? { where: "wedge", wedge } : { where: "between" };
    }
    if (hasFan) {
        const fanEdge = fan.reduce((reach, wedge) => Math.max(reach, wedge.r1), 0);
        if (radius < fanEdge + WHEEL.overshoot) {
            // Each row of the fan owns the band from halfway to the row inside it to halfway to
            // the row outside; the first and last reach to the edges
            const wedge = fan.find(candidate => {
                const from = candidate.r0 === WHEEL.fanIn ? outerEdge : candidate.r0 - WHEEL.fanRowGap / 2;
                const to = candidate.r1 === fanEdge ? fanEdge + WHEEL.overshoot : candidate.r1 + WHEEL.fanRowGap / 2;
                return radius >= from && radius < to && spans(candidate, angle);
            });
            if (wedge) return { where: "wedge", wedge };
            // Beside the fan but still over its parent: the parent, so the fan stays open
            return fanParent && spans(fanParent, angle) ? { where: "wedge", wedge: fanParent } : { where: "between" };
        }
    }
    return { where: "outside" };
};

/**
 * The outline of a wedge as an SVG path: a piece of a ring, pulled in on its two straight sides
 * by half the gap, measured along the arc at each radius so the gap between two wedges has
 * parallel sides instead of widening outwards.
 */
export const wedgePath = (wedge: Wedge, inset: number = WHEEL.gap / 2): string => {
    const padAt = (radius: number): number => (Math.asin(Math.min(1, inset / radius)) * 180) / Math.PI;
    const full = wedge.end - wedge.start >= 359.9;
    const r0 = wedge.r0;
    const r1 = wedge.r1;
    const pad0 = full ? 0 : padAt(r0);
    const pad1 = full ? 0 : padAt(r1);
    const a = polar(wedge.start + pad1, r1);
    const b = polar(wedge.end - pad1, r1);
    const c = polar(wedge.end - pad0, r0);
    const d = polar(wedge.start + pad0, r0);
    const large = wedge.end - wedge.start > 180 ? 1 : 0;
    const point = (p: { x: number; y: number }) => `${p.x.toFixed(2)} ${p.y.toFixed(2)}`;
    return `M ${point(a)} A ${r1} ${r1} 0 ${large} 1 ${point(b)} L ${point(c)} A ${r0} ${r0} 0 ${large} 0 ${point(d)} Z`;
};

/** How wide a wedge is along its arc at mid-height, in pixels: what a label has to fit in. */
export const wedgeWidth = (wedge: Wedge): number => toRadians(wedge.end - wedge.start) * ((wedge.r0 + wedge.r1) / 2) - WHEEL.gap;
