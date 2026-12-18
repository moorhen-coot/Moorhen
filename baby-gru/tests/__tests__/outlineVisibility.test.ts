/**
 * What of the lit surfaces and bonds is outlined and filled (outlineVisibility.ts): an opaque surface round its atoms
 * hides the bonds inside; a see-through one gives way to them; a ribbon encloses nothing; per molecule.
 */
import { describe, expect, test } from "@jest/globals";
import { enclosesAtoms, selectionRunBuffers, whatShows } from "../../src/WebGLgComponents/outlineVisibility";

const bonds = (molNo: number) => ({ statsLabel: "CBs", multiViewGroup: molNo });
const mesh = (style: string, molNo: number, transparent = false) => ({ statsLabel: style, multiViewGroup: molNo, transparent });

describe("what shows", () => {
    test("an opaque MetaBalls: its patch outlined, not the bonds inside", () => {
        const balls = mesh("MetaBalls", 1);
        const shows = whatShows([balls], [bonds(1)]);
        expect(shows.mesh(balls)).toBe(true);
        expect(shows.runs(bonds(1))).toBe(false);
    });

    test("a see-through surface round lit bonds: the bonds, not the surface", () => {
        const surface = mesh("MolecularSurface", 1, true);
        const shows = whatShows([surface], [bonds(1)]);
        expect(shows.mesh(surface)).toBe(false);
        expect(shows.runs(bonds(1))).toBe(true);
    });

    test("a see-through surface with no bonds lit: the surface", () => {
        const surface = mesh("MetaBalls", 1, true);
        expect(whatShows([surface], []).mesh(surface)).toBe(true);
    });

    test("a ribbon encloses nothing: both", () => {
        const ribbon = mesh("CRs", 1);
        const shows = whatShows([ribbon], [bonds(1)]);
        expect(enclosesAtoms(ribbon)).toBe(false);
        expect(shows.mesh(ribbon)).toBe(true);
        expect(shows.runs(bonds(1))).toBe(true);
    });

    test("per molecule: another molecule's surface hides nothing here", () => {
        const balls = mesh("MetaBalls", 2);
        const shows = whatShows([balls], [bonds(1)]);
        expect(shows.runs(bonds(1))).toBe(true);
        expect(shows.mesh(mesh("MetaBalls", 2, true))).toBe(true);
    });
});

test("the buffers whose bonds show the selection: visible ones with selected sections", () => {
    const shown = { visible: true, pick_info: { instance_level_ranges: [[]], selected_sections: [1] } };
    const hidden = { visible: false, pick_info: { instance_level_ranges: [[]], selected_sections: [1] } };
    const none = { visible: true, pick_info: { instance_level_ranges: [[]], selected_sections: null } };
    expect(selectionRunBuffers([shown, hidden, none])).toEqual([shown]);
});
