/**
 * Turning atom hovering off clears what was lit.
 *
 * The renderer's own hover (the lit ribbon section, instance or surface overlay) is only ever
 * written by doHover, and doHover does nothing once hovering is off - so whatever was lit when
 * the switch was flipped stayed lit until hovering came back. The hovered atom in the store (the
 * gold balls, the section it lights, the label) stayed too.
 */
import { afterEach, beforeEach, describe, expect, it, jest } from "@jest/globals";
import { readFileSync } from "fs";
import { join } from "path";
import { type HoverHolder, clearRendererHover } from "../../src/WebGLgComponents/hoverReset";

const source = (path: string) => readFileSync(join(__dirname, "../../src", path), "utf8");

/** Just enough of MGWebGL: its hover state, a setState that lands later, and a draw counter. */
const renderer = (state: HoverHolder["state"]) => {
    const landed: (() => void)[] = [];
    const drawnWith: HoverHolder["state"][] = [];
    const gl: HoverHolder = {
        state,
        hoverDebounceTimeout: null,
        hoveredAt: null,
        // As React does outside its own event handlers: the state lands later, then the callback.
        setState(next, callback) {
            landed.push(() => {
                gl.state = { ...next };
                callback?.();
            });
        },
        drawScene() {
            drawnWith.push({ ...gl.state });
        },
    };
    const settle = () => landed.splice(0).forEach(land => land());
    return { gl, drawnWith, settle };
};

describe("clearing the renderer's hover", () => {
    beforeEach(() => {
        jest.useFakeTimers();
    });
    afterEach(() => {
        jest.useRealTimers();
    });

    it.each([
        ["a lit section or instance", { hoveridx: 2, hover_point: 7, hoverIndices: [] }],
        ["a lit surface overlay", { hoveridx: 2, hover_point: -1, hoverIndices: [0, 1, 2] }],
        // The copy the hover was on, which would otherwise keep a residue lit from elsewhere (the sequence viewer) on it
        ["the symmetry copy it was on", { hoveridx: -1, hover_point: -1, hoverIndices: [], hover_symmetry: [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 20, 0, 0, 1] }],
    ])("clears %s, and redraws from the cleared state", (_what, lit) => {
        const { gl, drawnWith, settle } = renderer(lit);
        expect(clearRendererHover(gl)).toBe(true);
        settle();
        expect(gl.state).toEqual({ hoveridx: -1, hover_point: -1, hoverIndices: [], hover_symmetry: null });
        // One frame, and drawn after the state landed rather than from the old one.
        expect(drawnWith).toEqual([{ hoveridx: -1, hover_point: -1, hoverIndices: [], hover_symmetry: null }]);
    });

    it("does not redraw when nothing was lit", () => {
        const { gl, drawnWith, settle } = renderer({ hoveridx: -1, hover_point: -1, hoverIndices: [] });
        expect(clearRendererHover(gl)).toBe(false);
        settle();
        expect(drawnWith).toEqual([]);
    });

    it("cancels a hover still waiting on its debounce, so it cannot light anything afterwards", () => {
        const { gl } = renderer({ hoveridx: -1, hover_point: -1, hoverIndices: [] });
        const pending = jest.fn();
        gl.hoverDebounceTimeout = setTimeout(pending, 15);
        clearRendererHover(gl);
        jest.advanceTimersByTime(100);
        expect(pending).not.toHaveBeenCalled();
        expect(gl.hoverDebounceTimeout).toBeNull();
    });

    it("forgets where the hover last reported, so a right click there no longer goes by the store", () => {
        const { gl } = renderer({ hoveridx: -1, hover_point: -1, hoverIndices: [] });
        gl.hoveredAt = [120, 80];
        clearRendererHover(gl);
        expect(gl.hoveredAt).toBeNull();
    });
});

describe("where the hover is cleared", () => {
    it("when atom hovering is turned off: the renderer's hover and the hovered atom", () => {
        const webMG = source("components/webMG/MoorhenWebMG.tsx");
        const effect = webMG.slice(webMG.indexOf("if (enableAtomHovering) return"));
        const body = effect.slice(0, effect.indexOf("}, [enableAtomHovering])"));
        expect(body.length).toBeGreaterThan(0);
        expect(body).toContain("glRef.current.clearHover()");
        expect(body).toContain("dispatch(setHoveredAtom({ molecule: null, cid: null, atomInfo: null }))");
    });

    it("when the pointer leaves the canvas, through the same reset", () => {
        const lifecycle = source("WebGLgComponents/mgWebGLParts/lifecycle.ts");
        const leave = lifecycle.slice(lifecycle.indexOf('"mouseleave"'));
        expect(leave.slice(0, leave.indexOf("false);"))).toContain("self.clearHover();");
        // No second copy of the reset left behind to drift from this one.
        expect(lifecycle).not.toContain("hoveridx: -1");
    });

    it("MGWebGL's clearHover is that reset", () => {
        expect(source("WebGLgComponents/mgWebGL.tsx")).toContain("return clearRendererHover(this);");
    });
});
