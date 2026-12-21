/**
 * A shift-click in the 3D view selects what the hover shows (eventHandlers doClick), and Shift is read from
 * the click itself rather than from key events that are only listened to over the canvas.
 *
 * The atom pick is the atom nearest the ray at any depth, often behind what is lit: in another chain, even,
 * which cleared the selection. Where the hover settled on a drawn residue (own bonds, a ribbon, a surface),
 * the click reports that residue too.
 */
import { afterEach, beforeEach, describe, expect, jest, test } from "@jest/globals";
import { doClick } from "../../src/WebGLgComponents/mgWebGLParts/eventHandlers";
import { MOORHEN_MESH_RESIDUE_TAG_KIND } from "../../src/utils/enums";

// The renderer itself is not wanted, only getOffsetRect, which a click never reaches here
jest.mock("../../src/WebGLgComponents/mgWebGL", () => ({ getOffsetRect: jest.fn() }));

const atom = { x: 0, y: 0, z: 0, mol_name: "1", chain_id: "B", res_no: "40", res_name: "GLY", name: "CA", has_altloc: false, alt_loc: "" };
const atomBuffer = { id: "atoms", atoms: [atom], visible: true };
const bondsBuffer = {
    id: "bonds",
    atoms: [],
    visible: true,
    pick_info: { pick_points: [[1, 1, 1]], pick_point_tags: ["/1/A/12(ALA)"], pick_tag_kind: MOORHEN_MESH_RESIDUE_TAG_KIND },
};
const displayBuffers = [atomBuffer, bondsBuffer];

const accelerators = { residue_selection: { modifiers: ["shiftKey"], keyPress: "shift" } };

/** Just enough of MGWebGL for doClick: the pick answers atom 0 of buffer 0 and pick point 0 of buffer 1 */
const makeSelf = (hoveredCid: string | null, keysDown: Record<string, boolean> = {}) => ({
    store: { getState: () => ({ glRef: { displayBuffers }, hoveringStates: { hoveredAtom: { cid: hoveredCid } } }) },
    activeMolecule: {},
    mouseMoved: false,
    keysDown,
    props: { keyboardAccelerators: accelerators },
    draggableMolecule: null,
    getAtomFomMouseXY: () => [0, 0, 0.1, -1, 0, 0, 0, 1, 0, 0, -1, 0, 0, 0, 1],
    updateLabels: () => {},
    drawScene: () => {},
});

const click = (mods: Partial<Record<"shiftKey" | "ctrlKey" | "altKey" | "metaKey", boolean>>, isTrusted = true) =>
    ({ isTrusted, shiftKey: false, ctrlKey: false, altKey: false, metaKey: false, pageX: 0, pageY: 0, ...mods });

let clicked: any[];
const realDocument = (globalThis as any).document;
beforeEach(() => {
    clicked = [];
    (globalThis as any).document = { dispatchEvent: (event: any) => clicked.push(event.detail), body: { click: () => {} } };
});
afterEach(() => {
    (globalThis as any).document = realDocument;
});

describe("shift-click picks what the hover shows", () => {
    test("the hovered residue is reported with the atom when the hover settled on it", () => {
        doClick(makeSelf("/1/A/12(ALA)") as any, click({ shiftKey: true }));
        expect(clicked).toHaveLength(1);
        expect(clicked[0].atom).toBe(atom);
        expect(clicked[0].residue).toEqual({ cid: "/1/A/12(ALA)", buffer: bondsBuffer });
        expect(clicked[0].isResidueSelection).toBe(true);
    });

    test("no residue when the hover went to the atom (another molecule's, say)", () => {
        doClick(makeSelf("/1/B/40(GLY)/CA") as any, click({ shiftKey: true }));
        expect(clicked[0].residue).toBeNull();
    });
});

describe("Shift read from the click", () => {
    test("held at the click, though no key event was seen", () => {
        doClick(makeSelf(null) as any, click({ shiftKey: true }));
        expect(clicked[0].isResidueSelection).toBe(true);
    });

    test("not held at the click, though key events thought it still down", () => {
        doClick(makeSelf(null, { residue_selection: true }) as any, click({}));
        expect(clicked[0].isResidueSelection).toBe(false);
    });

    test("exactly: Shift with another modifier is not the shortcut", () => {
        doClick(makeSelf(null) as any, click({ shiftKey: true, altKey: true }));
        expect(clicked[0].isResidueSelection).toBe(false);
    });

    test("a synthetic click (touch) carries no modifiers: key events decide", () => {
        doClick(makeSelf(null, { residue_selection: true }) as any, click({}, false));
        expect(clicked[0].isResidueSelection).toBe(true);
        doClick(makeSelf(null) as any, click({}, false));
        expect(clicked[1].isResidueSelection).toBe(false);
    });
});
