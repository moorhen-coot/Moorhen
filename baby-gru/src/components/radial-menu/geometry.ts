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
 * From the centre outwards: the hub (what was clicked; a dead zone under the pointer), open
 * space, the ring of items (everything, by group; "outer", from when there was an inner ring of
 * quick slots) and the fan (the variants of the item the pointer is on).
 */
export const WHEEL = {
    hub: 36,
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
    /** A wheel with this many items or fewer is a small one: the items in a ring right round the hub. */
    compactMax: 9,
    /** On a small wheel: the inner edge of the ring at its nearest, the hub growing to meet it. */
    compactIn: 42,
    /** On a small wheel: the widest a wedge gets, and the narrowest along its arc, in pixels. */
    compactMaxItemAngle: 64,
    compactItemArc: 66,
    /** Width of a fan wedge along its arc: for a label, for a short code (ALA) and for a swatch. */
    fanItemArc: 66,
    fanCodeArc: 44,
    fanSwatchArc: 36,
    /** Diameter of a round button in the open centre: Select, a warning's sign (centreButtonRadius). */
    centreButton: 40,
    /** Room each side of one, to the hub and to the ring. */
    centreGap: 7,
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

const toRadians = (degrees: number): number => (degrees * Math.PI) / 180;

/**
 * The radii of one wheel. A wheel with many items is the full one (WHEEL as it stands), open
 * between the hub and the ring. A small one has its ring right round the hub, pushed out only as
 * far as it takes for each item to be wide enough, and the hub grows to meet it - unless it has
 * buttons in its centre (a residue's Select): then the ring keeps just the room for them.
 */
export type Rings = {
    hub: number;
    outerIn: number;
    outerOut: number;
    fanIn: number;
    fanOut: number;
    maxItemAngle: number;
};

export const FULL_RINGS: Rings = {
    hub: WHEEL.hub,
    outerIn: WHEEL.outerIn,
    outerOut: WHEEL.outerOut,
    fanIn: WHEEL.fanIn,
    fanOut: WHEEL.fanOut,
    maxItemAngle: WHEEL.maxItemAngle,
};

/** The radii for a wheel of these groups; `openCentre` for one with buttons in its centre. */
export const ringsFor = (groups: RadialGroup[], openCentre = false): Rings => {
    const present = groups.filter(group => group.items.length > 0);
    const count = present.reduce((total, group) => total + group.items.length, 0);
    if (count > WHEEL.compactMax) return FULL_RINGS;
    const depth = WHEEL.outerOut - WHEEL.outerIn;
    const itemAngle = Math.min(WHEEL.compactMaxItemAngle, (360 - present.length * WHEEL.groupGap) / Math.max(1, count));
    // The ring as near the hub as it goes - past the centre's buttons, if any - further out when
    // its wedges would be too narrow there
    const nearest = openCentre ? WHEEL.hub + WHEEL.centreButton + 2 * WHEEL.centreGap : WHEEL.compactIn;
    const middle = Math.max(nearest + depth / 2, WHEEL.compactItemArc / toRadians(itemAngle));
    const outerIn = middle - depth / 2;
    const outerOut = middle + depth / 2;
    return {
        hub: openCentre ? WHEEL.hub : outerIn - (WHEEL.compactIn - WHEEL.hub),
        outerIn,
        outerOut,
        fanIn: outerOut + (WHEEL.fanIn - WHEEL.outerOut),
        fanOut: outerOut + (WHEEL.fanOut - WHEEL.outerOut),
        maxItemAngle: WHEEL.compactMaxItemAngle,
    };
};

/**
 * How far from the centre the buttons in the open centre go (Select straight down, the warnings'
 * signs straight up): halfway between the hub and the ring, near where the pointer starts. Null
 * on a wheel with no room there (a small one without them).
 */
export const centreButtonRadius = (rings: Rings): number | null =>
    rings.outerIn - rings.hub >= WHEEL.centreButton + 2 * WHEEL.centreGap ? (rings.hub + rings.outerIn) / 2 : null;

export type Ring = "outer" | "fan";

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

/** An angle brought into 0-360. */
export const normaliseAngle = (degrees: number): number => ((degrees % 360) + 360) % 360;

/** The point at an angle and a distance from the centre. */
export const polar = (angle: number, radius: number): { x: number; y: number } => ({
    x: radius * Math.sin(toRadians(angle)),
    y: -radius * Math.cos(toRadians(angle)),
});

/**
 * Where a row of the centre's round buttons goes: on the circle of `radius` (centreButtonRadius),
 * each a button and a gap round from the next, so that a row clears the hub and the ring as one
 * button does. `axis` is the row's direction, degrees clockwise from straight up. From the
 * "middle", the row is centred on it (the warnings' signs); from the "axis", the first is on it and
 * the others go either side of it in turn, anticlockwise first - the right, below the hub - so a
 * button keeps its place whether those after it are there or not (Select, Colour, then Add).
 */
export const centreRow = (count: number, radius: number, axis: number, from: "middle" | "axis"): { x: number; y: number }[] => {
    const step = (2 * Math.asin(Math.min(1, (WHEEL.centreButton + WHEEL.gap) / (2 * radius))) * 180) / Math.PI;
    return Array.from({ length: count }, (_, index) =>
        polar(
            from === "middle" ? axis + (index - (count - 1) / 2) * step : axis - Math.ceil(index / 2) * step * (index % 2 === 1 ? 1 : -1),
            radius
        )
    );
};

/** The middle of a wedge, where its icon and label go. */
export const wedgeCentre = (wedge: Pick<Wedge, "start" | "end" | "r0" | "r1">): { x: number; y: number } =>
    polar((wedge.start + wedge.end) / 2, (wedge.r0 + wedge.r1) / 2);

/**
 * The outer ring: each group centred on its direction, all wedges the same width.
 *
 * When the groups are small they sit exactly at top, right, bottom and left with space between
 * them. When one is big enough to run into its neighbour the two are pushed apart, sharing the
 * overlap, until none touch - so a direction drifts a little rather than a group being squeezed.
 * The top group is the exception: it stays put and its neighbours do all the moving.
 */
export const layoutOuter = (groups: RadialGroup[], rings: Rings = FULL_RINGS): Wedge[] => {
    const present = DIRECTION_ORDER.map(direction => groups.find(group => group.direction === direction)).filter(
        (group): group is RadialGroup => Boolean(group) && group.items.length > 0
    );
    const count = present.reduce((total, group) => total + group.items.length, 0);
    if (count === 0) return [];

    const itemAngle = Math.min(rings.maxItemAngle, (360 - present.length * WHEEL.groupGap) / count);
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
            r0: rings.outerIn,
            r1: rings.outerOut,
            direction: group.direction,
        }))
    );
};

/**
 * The fan: the variants of an outer wedge, beyond it and centred on it. Each wedge is as wide
 * along the arc as its label needs. A fan spreads no wider than `fanMaxSpan`, so every variant
 * stays a short way out from its parent; variants that do not fit in one row go in a second
 * beyond the first.
 */
export const layoutFan = (parent: Wedge, rings: Rings = FULL_RINGS): Wedge[] => {
    const children = parent.item.children ?? [];
    if (children.length === 0) return [];
    const depth = rings.fanOut - rings.fanIn;
    const arcOf = (item: RadialItem): number =>
        "swatch" in item.icon ? WHEEL.fanSwatchArc : "text" in item.icon ? WHEEL.fanCodeArc : WHEEL.fanItemArc;
    const degreesAt = (item: RadialItem, radius: number): number => (arcOf(item) / radius) * (180 / Math.PI);

    const firstRowRadius = (rings.fanIn + rings.fanOut) / 2;
    const inOneRow = children.reduce((sum, item) => sum + degreesAt(item, firstRowRadius), 0);
    const rows = Math.max(1, Math.ceil(inOneRow / WHEEL.fanMaxSpan));
    const perRow = Math.ceil(children.length / rows);
    const centre = (parent.start + parent.end) / 2;

    const wedges: Wedge[] = [];
    for (let row = 0; row < rows; row++) {
        const items = children.slice(row * perRow, (row + 1) * perRow);
        const r0 = rings.fanIn + row * (depth + WHEEL.fanRowGap);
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
export const fanReach = (wedge: Wedge, rings: Rings = FULL_RINGS): number =>
    layoutFan(wedge, rings).reduce((reach, child) => Math.max(reach, child.r1), rings.outerOut);

/**
 * How far out the wheel reaches in one direction (degrees, 0 at the top), with whatever fan
 * opens there: the edge of the outer ring, or the far edge of a fan wedge that comes within
 * `halfAngle` of the direction. What is put beyond it there is never under a fan.
 */
export const reachToward = (outer: Wedge[], direction: number, halfAngle: number, rings: Rings = FULL_RINGS): number => {
    let reach = rings.outerOut;
    for (const wedge of outer) {
        for (const child of layoutFan(wedge, rings)) {
            const apart = Math.abs(normaliseAngle((child.start + child.end) / 2 - direction + 180) - 180);
            if (apart <= (child.end - child.start) / 2 + halfAngle) reach = Math.max(reach, child.r1);
        }
    }
    return reach;
};

/** Whether an angle falls in a wedge's span. */
const spans = (wedge: Wedge, angle: number): boolean => normaliseAngle(angle - wedge.start) < wedge.end - wedge.start;

export type PointerPlace =
    /** On the hub: the dead zone the pointer starts in. */
    | { where: "hub" }
    /** On a wedge. */
    | { where: "wedge"; wedge: Wedge }
    /** Among the rings but on no wedge: the open space inside the ring, a gap. */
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
export const placeOf = (
    dx: number,
    dy: number,
    outer: Wedge[],
    fan: Wedge[],
    fanParent: Wedge | null,
    rings: Rings = FULL_RINGS
): PointerPlace => {
    const radius = Math.hypot(dx, dy);
    if (radius < rings.hub) return { where: "hub" };
    const angle = normaliseAngle((Math.atan2(dx, -dy) * 180) / Math.PI);
    const find = (wedges: Wedge[]) => wedges.find(wedge => spans(wedge, angle));

    // Inside the ring, short of its edge: open (the full wheel), or the hub's edge (a small one)
    if (radius < rings.outerIn - WHEEL.gap / 2) return { where: "between" };
    const hasFan = fan.length > 0;
    const outerEdge = hasFan ? (rings.outerOut + rings.fanIn) / 2 : rings.outerOut + WHEEL.overshoot;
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
                const from = candidate.r0 === rings.fanIn ? outerEdge : candidate.r0 - WHEEL.fanRowGap / 2;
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
export const wedgePath = (wedge: Pick<Wedge, "start" | "end" | "r0" | "r1">, inset: number = WHEEL.gap / 2): string => {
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
