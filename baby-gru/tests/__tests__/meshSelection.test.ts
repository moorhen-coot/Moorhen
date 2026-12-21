/**
 * The residue selection on a ribbon or surface (meshSelection.ts): lists of the mesh's own shape naming one point,
 * each vertex weighted by its selected owners' shares summed, so the hover's overlay and outline can light it.
 */
import { describe, expect, test } from "@jest/globals";
import { SELECTED_POINT, selectionBox, selectionInfluence, selectionLists } from "../../src/WebGLgComponents/meshSelection";

// Four vertices: v0 owner 0 alone; v1 shared 0/1; v2 owner 1 alone; v3 owner 2 alone. Codes: chain 0, residues 0-2.
const codes = Uint32Array.from([0x00000, 0x00001, 0x10000]);
const influence = {
    index_offsets: Uint32Array.from([1, 3, 4, 5]),
    point_indexes: Uint32Array.from([codes[0], codes[0], codes[1], codes[1], codes[2]]),
    weights: Float32Array.from([1, 0.25, 0.75, 1, 1]),
};

describe("selection lists", () => {
    test("each vertex its selected owners' shares, one entry where it has any", () => {
        const lists = selectionLists(influence, [1], codes)!;
        expect(Array.from(lists.index_offsets)).toEqual([0, 1, 2, 2]);
        expect(Array.from(lists.point_indexes)).toEqual([SELECTED_POINT, SELECTED_POINT]);
        expect(Array.from(lists.weights)).toEqual([0.75, 1]);
    });

    test("shares of several selected owners summed, to no more than all of it", () => {
        const lists = selectionLists(influence, [0, 1], codes)!;
        expect(Array.from(lists.index_offsets)).toEqual([1, 2, 3, 3]);
        expect(Array.from(lists.weights)).toEqual([1, 1, 1]);
    });

    test("by code, so another chain's residue is told apart", () => {
        const lists = selectionLists(influence, [2], codes)!;
        expect(Array.from(lists.index_offsets)).toEqual([0, 0, 0, 1]);
    });

    test("none selected that the mesh draws: nothing", () => {
        expect(selectionLists({ ...influence, point_indexes: Uint32Array.from([9, 9, 9, 9, 9]) }, [0], codes)).toBeNull();
    });

    test("kept while the selection and lists are the same; made again when the selection changes", () => {
        const pickInfo: Record<string, unknown> = { influence, owner_codes: codes, selected_owners: Int32Array.from([1]) };
        const first = selectionInfluence(pickInfo);
        expect(selectionInfluence(pickInfo)).toBe(first);
        pickInfo.selected_owners = Int32Array.from([0]);
        expect(selectionInfluence(pickInfo)).not.toBe(first);
        pickInfo.selected_owners = null;
        expect(selectionInfluence(pickInfo)).toBeNull();
    });
});

test("the box round the selected owners' pick points, 8 Å out", () => {
    const box = selectionBox({ selected_owners: [0, 2], pick_points: [[0, 0, 0], [50, 50, 50], [10, -2, 4]] });
    expect(box).toEqual([-8, -10, -8, 18, 8, 12]);
});
