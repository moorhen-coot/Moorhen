import { describe, expect, test } from "@jest/globals";
import {
    FULL_RINGS,
    WHEEL,
    centreSignRadius,
    layoutFan,
    layoutOuter,
    normaliseAngle,
    placeOf,
    reachToward,
    ringsFor,
    wedgeWidth,
} from "../../src/components/radial-menu/geometry";
import { variantToRun } from "../../src/components/radial-menu/lastVariants";
import type { Direction, RadialGroup, RadialItem } from "../../src/components/radial-menu/types";

const leaf = (id: string): RadialItem => ({ id, label: id, icon: { text: id }, run: () => {} });
const parent = (id: string, children: number): RadialItem => ({
    id,
    label: id,
    icon: { pixmap: `${id}.svg` },
    children: Array.from({ length: children }, (_, index) => leaf(`${id}.${index}`)),
});
const group = (direction: Direction, count: number): RadialGroup => ({
    direction,
    label: direction,
    items: Array.from({ length: count }, (_, index) => leaf(`${direction}${index}`)),
});

/** A point at an angle (0 up, clockwise) and radius, as the pointer would give it. */
const at = (angle: number, radius: number): [number, number] => [
    radius * Math.sin((angle * Math.PI) / 180),
    -radius * Math.cos((angle * Math.PI) / 180),
];

describe("radial menu geometry", () => {
    test("small groups sit exactly on their directions", () => {
        const wedges = layoutOuter([group("top", 1), group("right", 1), group("bottom", 1), group("left", 1)]);
        const middles = wedges.map(wedge => normaliseAngle((wedge.start + wedge.end) / 2));
        expect(middles).toEqual([0, 90, 180, 270]);
    });

    test("a crowded wheel keeps the top group centred and nothing overlapping", () => {
        const wedges = layoutOuter([group("top", 3), group("right", 5), group("bottom", 3), group("left", 4)]);
        const top = wedges.filter(wedge => wedge.direction === "top");
        expect((top[0].start + top[top.length - 1].end) / 2).toBeCloseTo(0, 5);
        // Each wedge is somewhere of its own: sampling the ring finds at most one wedge per angle
        for (let angle = 0; angle < 360; angle += 0.5) {
            const here = wedges.filter(wedge => normaliseAngle(angle - wedge.start) < wedge.end - wedge.start);
            expect(here.length).toBeLessThanOrEqual(1);
        }
        const total = wedges.reduce((sum, wedge) => sum + (wedge.end - wedge.start), 0);
        expect(total).toBeLessThanOrEqual(360 - 4 * WHEEL.groupGap + 1e-6);
    });

    test("a group that is not there takes no room", () => {
        const wedges = layoutOuter([group("top", 2), { direction: "left", label: "left", items: [] }]);
        expect(wedges).toHaveLength(2);
    });

    test("the pointer is matched to hub, the open centre, the ring and outside", () => {
        const outer = layoutOuter([group("top", 1), group("bottom", 1)]);
        const place = (angle: number, radius: number) => placeOf(...at(angle, radius), outer, [], null);

        expect(place(0, WHEEL.hub - 5).where).toBe("hub");
        // Between the hub and the ring, even in line with an item, is open: nothing to choose
        expect(place(0, (WHEEL.hub + WHEEL.outerIn) / 2).where).toBe("between");
        const top = place(0, (WHEEL.outerIn + WHEEL.outerOut) / 2);
        expect(top.where === "wedge" && top.wedge.item.id).toBe("top0");
        // A flick that overruns the ring a little still lands on it
        const overrun = place(180, WHEEL.outerOut + WHEEL.overshoot - 2);
        expect(overrun.where === "wedge" && overrun.wedge.item.id).toBe("bottom0");
        expect(place(180, WHEEL.outerOut + WHEEL.overshoot + 5).where).toBe("outside");
    });

    test("warning signs sit in the open centre, clear of hub and ring, and only where there is one", () => {
        const radius = centreSignRadius(FULL_RINGS);
        expect(radius).not.toBeNull();
        expect(radius - WHEEL.warningSign / 2).toBeGreaterThanOrEqual(FULL_RINGS.hub + WHEEL.gap);
        expect(radius + WHEEL.warningSign / 2).toBeLessThanOrEqual(FULL_RINGS.outerIn - WHEEL.gap);
        // A small wheel has its ring right round the hub: no room
        expect(centreSignRadius(ringsFor([group("top", 2), group("bottom", 3)]))).toBeNull();
    });

    test("a fan is centred on its parent and each of its wedges can be reached", () => {
        const outer = layoutOuter([{ direction: "top", label: "top", items: [parent("refine", 8)] }]);
        const fan = layoutFan(outer[0]);
        expect(fan).toHaveLength(8);
        expect((fan[0].start + fan[fan.length - 1].end) / 2).toBeCloseTo(0, 5);
        for (const wedge of fan) {
            const found = placeOf(...at((wedge.start + wedge.end) / 2, (wedge.r0 + wedge.r1) / 2), outer, fan, outer[0]);
            expect(found.where === "wedge" && found.wedge.item.id).toBe(wedge.item.id);
        }
        // Between the outer ring and the fan, over the parent, is still the parent: the fan stays open
        const gap = placeOf(...at(0, WHEEL.outerOut + 1), outer, fan, outer[0]);
        expect(gap.where === "wedge" && gap.wedge.item.id).toBe("refine");
    });

    test("a fan too wide for one row takes a second, and stays within its span", () => {
        const outer = layoutOuter([{ direction: "bottom", label: "bottom", items: [parent("mutate", 21)] }]);
        const fan = layoutFan(outer[0]);
        expect(fan).toHaveLength(21);
        const rows = new Set(fan.map(wedge => wedge.r0));
        expect(rows.size).toBe(2);
        for (const r0 of rows) {
            const row = fan.filter(wedge => wedge.r0 === r0);
            expect(row[row.length - 1].end - row[0].start).toBeLessThanOrEqual(WHEEL.fanMaxSpan + 1e-6);
        }
        for (const wedge of fan) {
            const found = placeOf(...at((wedge.start + wedge.end) / 2, (wedge.r0 + wedge.r1) / 2), outer, fan, outer[0]);
            expect(found.where === "wedge" && found.wedge.item.id).toBe(wedge.item.id);
        }
    });

    test("a wheel with many items is the full one", () => {
        const groups = [group("top", 3), group("right", 4), group("bottom", 3)];
        expect(ringsFor(groups)).toEqual(FULL_RINGS);
    });

    test("a wheel with few items is small: the items round the hub", () => {
        const groups = [group("top", 1), group("right", 2), group("left", 1)];
        const rings = ringsFor(groups);
        expect(rings.outerIn).toBe(WHEEL.compactIn);
        expect(rings.outerOut).toBeLessThan(WHEEL.outerOut - 50);
        expect(rings.hub).toBe(WHEEL.hub);

        const outer = layoutOuter(groups, rings);
        expect(outer.map(wedge => [wedge.r0, wedge.r1])).toEqual(outer.map(() => [rings.outerIn, rings.outerOut]));
        const place = (angle: number, radius: number) => placeOf(...at(angle, radius), outer, [], null, rings);
        expect(place(0, rings.hub - 5).where).toBe("hub");
        const top = place(0, (rings.outerIn + rings.outerOut) / 2);
        expect(top.where === "wedge" && top.wedge.item.id).toBe("top0");
        // Where the full wheel's outer ring would be is outside this one
        expect(place(0, WHEEL.outerOut).where).toBe("outside");
    });

    test("a small wheel grows only as far as its items need to be wide enough", () => {
        for (let count = 1; count <= WHEEL.compactMax; count++) {
            const groups = [group("top", Math.ceil(count / 2)), group("bottom", Math.floor(count / 2))];
            const rings = ringsFor(groups);
            const outer = layoutOuter(groups, rings);
            expect(outer).toHaveLength(count);
            for (const wedge of outer) {
                expect(wedgeWidth(wedge)).toBeGreaterThanOrEqual(WHEEL.compactItemArc - WHEEL.gap - 1e-6);
            }
            expect(rings.outerOut).toBeLessThan(WHEEL.outerOut);
            // The hub meets the ring
            expect(rings.outerIn - rings.hub).toBe(WHEEL.compactIn - WHEEL.hub);
        }
    });

    test("a fan of a small wheel is beyond its ring and can be reached", () => {
        const groups: RadialGroup[] = [{ direction: "top", label: "top", items: [parent("add", 6)] }, group("left", 1)];
        const rings = ringsFor(groups);
        const outer = layoutOuter(groups, rings);
        const fan = layoutFan(outer[0], rings);
        expect(fan).toHaveLength(6);
        for (const wedge of fan) {
            expect(wedge.r0).toBeGreaterThan(rings.outerOut);
            const found = placeOf(...at((wedge.start + wedge.end) / 2, (wedge.r0 + wedge.r1) / 2), outer, fan, outer[0], rings);
            expect(found.where === "wedge" && found.wedge.item.id).toBe(wedge.item.id);
        }
    });

    test("an item that can be clicked itself runs the variant used last, else its default", () => {
        const refine: RadialItem = { ...parent("refine", 4), defaultVariant: "refine.1" };
        expect(variantToRun(refine, null)?.id).toBe("refine.1");
        expect(variantToRun(refine, "refine.3")?.id).toBe("refine.3");
        // A variant this target does not have: the default
        expect(variantToRun(refine, "refine.7")?.id).toBe("refine.1");
        // A default it does not have either: the first
        expect(variantToRun({ ...refine, defaultVariant: "refine.9" }, null)?.id).toBe("refine.0");
        // An item that only opens its fan, and one with no variants
        expect(variantToRun(parent("delete", 3), "delete.1")).toBeNull();
        expect(variantToRun(leaf("flip"), null)).toBeNull();
    });

    test("what goes above the wheel is beyond any fan that opens upwards, and only those", () => {
        // A fan at the top, another on the left: the top is pushed out, the bottom is not
        const outer = layoutOuter([
            { direction: "top", label: "top", items: [parent("refine", 4)] },
            { direction: "left", label: "left", items: [parent("mutate", 4)] },
            group("right", 5),
            group("bottom", 5),
        ]);
        expect(reachToward(outer, 0, 30)).toBe(FULL_RINGS.fanOut);
        expect(reachToward(outer, 180, 30)).toBe(FULL_RINGS.outerOut);
        // No fan anywhere: the edge of the ring
        expect(reachToward(layoutOuter([group("top", 6), group("bottom", 6)]), 0, 30)).toBe(FULL_RINGS.outerOut);
    });
});
