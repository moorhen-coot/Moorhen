/**
 * Forget what the pointer is over, in the renderer.
 *
 * The renderer keeps its own hover (hoveridx, hover_point, hoverIndices: the lit ribbon section,
 * the lit instance, the overlay on a surface; hover_symmetry: the symmetry copy it is on), and only doHover ever writes it. doHover does
 * nothing once the hover callbacks are taken away, which is what turning atom hovering off does,
 * so without this whatever was lit at that moment stays lit until hovering is turned back on.
 * The same goes for the pointer leaving the canvas.
 *
 * The pending hover goes too. doHover is debounced, so a move made just before would otherwise
 * fire after this and put the highlight straight back.
 */
export interface HoverHolder {
    state: { hoveridx: number; hover_point: number; hoverIndices?: number[]; hover_symmetry?: ArrayLike<number> | null };
    setState(state: { hoveridx: number; hover_point: number; hoverIndices: number[]; hover_symmetry: null }, callback?: () => void): void;
    drawScene(): void;
    hoverDebounceTimeout: ReturnType<typeof setTimeout> | null;
    hoveredAt: [number, number] | null;
}

/**
 * @returns whether anything was lit, and so whether a redraw was asked for
 */
export function clearRendererHover(gl: HoverHolder): boolean {
    if (gl.hoverDebounceTimeout) {
        clearTimeout(gl.hoverDebounceTimeout);
        gl.hoverDebounceTimeout = null;
    }
    // Nothing is being reported any more, so the store's hovered atom is no longer the hover's
    // verdict anywhere.
    gl.hoveredAt = null;
    const wasHovering = gl.state.hoveridx > -1
        || gl.state.hover_point > -1
        || (gl.state.hoverIndices?.length ?? 0) > 0
        || !!gl.state.hover_symmetry;
    if (wasHovering) {
        // Drawn from the callback, once the cleared state has landed: drawn straight after
        // setState, the frame could still come from the old state (see doHover's setHover).
        gl.setState({ hoveridx: -1, hover_point: -1, hoverIndices: [], hover_symmetry: null }, () => gl.drawScene());
    }
    return wasHovering;
}
