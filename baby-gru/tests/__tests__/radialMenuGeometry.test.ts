import { describe, expect, test } from "@jest/globals";
import { WHEEL, layoutFan, layoutInner, layoutOuter, normaliseAngle, placeOf } from "../../src/components/radial-menu/geometry";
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

    test("the pointer is matched to hub, slots, outer ring and outside", () => {
        const inner = layoutInner([leaf("slot0"), null, leaf("slot2"), null]);
        const outer = layoutOuter([group("top", 1), group("bottom", 1)]);
        const place = (angle: number, radius: number) => placeOf(...at(angle, radius), inner, outer, [], null);

        expect(place(0, WHEEL.hub - 5).where).toBe("hub");
        const slot = place(0, (WHEEL.innerIn + WHEEL.innerOut) / 2);
        expect(slot.where === "wedge" && slot.wedge.item.id).toBe("slot0");
        // An empty slot is nothing to choose
        expect(place(90, (WHEEL.innerIn + WHEEL.innerOut) / 2).where).toBe("between");
        const top = place(0, (WHEEL.outerIn + WHEEL.outerOut) / 2);
        expect(top.where === "wedge" && top.wedge.item.id).toBe("top0");
        // A flick that overruns the ring a little still lands on it
        const overrun = place(180, WHEEL.outerOut + WHEEL.overshoot - 2);
        expect(overrun.where === "wedge" && overrun.wedge.item.id).toBe("bottom0");
        expect(place(180, WHEEL.outerOut + WHEEL.overshoot + 5).where).toBe("outside");
    });

    test("a fan is centred on its parent and each of its wedges can be reached", () => {
        const outer = layoutOuter([{ direction: "top", label: "top", items: [parent("refine", 8)] }]);
        const fan = layoutFan(outer[0]);
        expect(fan).toHaveLength(8);
        expect((fan[0].start + fan[fan.length - 1].end) / 2).toBeCloseTo(0, 5);
        for (const wedge of fan) {
            const found = placeOf(...at((wedge.start + wedge.end) / 2, (wedge.r0 + wedge.r1) / 2), [], outer, fan, outer[0]);
            expect(found.where === "wedge" && found.wedge.item.id).toBe(wedge.item.id);
        }
        // Between the outer ring and the fan, over the parent, is still the parent: the fan stays open
        const gap = placeOf(...at(0, WHEEL.outerOut + 1), [], outer, fan, outer[0]);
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
            const found = placeOf(...at((wedge.start + wedge.end) / 2, (wedge.r0 + wedge.r1) / 2), [], outer, fan, outer[0]);
            expect(found.where === "wedge" && found.wedge.item.id).toBe(wedge.item.id);
        }
    });
});
