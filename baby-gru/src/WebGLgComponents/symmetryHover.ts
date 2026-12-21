/**
 * The hover on symmetry copies. A copy is the same atoms drawn somewhere else, so the pick finds which copy the pointer
 * is on (pickPlacements: the ray carried into each copy's own frame), the renderer keeps that copy's placement
 * (state.hover_symmetry: its 4x4, or null for the original), and every way the hover lights something - a residue of
 * Moorhen's own bonds, a ribbon's section, a surface's part, the outline round them - lights it on that copy alone
 * (hoveredCopyOf). What is done with the residue (a click, a selection) is the same whichever copy it was hovered on.
 *
 * The copy is named by its placement rather than its index: a molecule's buffers all carry the same operators, but a
 * renderer may number them differently (WebGPU leaves out missing ones), and the placement says the same thing in each.
 */
import * as mat4 from 'gl-matrix/mat4';
import * as vec3 from 'gl-matrix/vec3';

/** Whether two placements (4x4, column major) are the same */
export const samePlacement = (a: ArrayLike<number> | null | undefined, b: ArrayLike<number> | null | undefined): boolean => {
    if (!a || !b) return !a && !b;
    if (a.length < 16 || b.length < 16) return false;
    for (let i = 0; i < 16; i++) if (Math.abs(a[i] - b[i]) > 1e-4) return false;
    return true;
};

/**
 * Which of a buffer's copies the hover is on, as an index into `copies`: -1 for the original (the hover is not on a copy),
 * or null where the hover is on a copy this buffer does not have, when nothing of it lights.
 */
export const hoveredCopyOf = (copies: readonly (ArrayLike<number> | null | undefined)[] | null | undefined,
                              hovered: ArrayLike<number> | null | undefined): number | null => {
    if (!hovered) return -1;
    const at = (copies ?? []).findIndex(copy => samePlacement(copy, hovered));
    return at > -1 ? at : null;
};

/** A buffer's symmetry copies, as it keeps them (displayBuffer.symmetryMatrices: a list of 4x4s, typed otherwise) */
export const symmetryCopies = (buffer: { symmetryMatrices?: unknown } | null | undefined): (ArrayLike<number> | null)[] =>
    Array.isArray(buffer?.symmetryMatrices) ? buffer.symmetryMatrices as (ArrayLike<number> | null)[] : [];

/** Where a buffer is to be picked: the ray in its own frame, and the model-view placing it; `copy` -1 for the original */
export type PickPlacement = { front: number[]; back: number[]; modelView: ArrayLike<number>; copy: number };

/** A ball round a buffer's pickable points, [x, y, z, r]: kept while the points are the same array */
const pickBalls = new WeakMap<object, Float32Array>();
const pickBall = (pickInfo: { pick_points?: ArrayLike<ArrayLike<number>>; pick_bounds?: { low: ArrayLike<number>; high: ArrayLike<number> } } | null | undefined): Float32Array | null => {
    const bounds = pickInfo?.pick_bounds;
    if (bounds) {
        const centre = [0, 1, 2].map(k => (bounds.low[k] + bounds.high[k]) / 2);
        const r = Math.hypot(...[0, 1, 2].map(k => (bounds.high[k] - bounds.low[k]) / 2));
        return new Float32Array([centre[0], centre[1], centre[2], r]);
    }
    const points = pickInfo?.pick_points;
    if (!points || !points.length) return null;
    const known = pickBalls.get(points);
    if (known) return known;
    const low = [Infinity, Infinity, Infinity];
    const high = [-Infinity, -Infinity, -Infinity];
    for (let i = 0; i < points.length; i++) {
        for (let k = 0; k < 3; k++) {
            low[k] = Math.min(low[k], points[i][k]);
            high[k] = Math.max(high[k], points[i][k]);
        }
    }
    const centre = [0, 1, 2].map(k => (low[k] + high[k]) / 2);
    let r = 0;
    for (let i = 0; i < points.length; i++) r = Math.max(r, Math.hypot(points[i][0] - centre[0], points[i][1] - centre[1], points[i][2] - centre[2]));
    const ball = new Float32Array([centre[0], centre[1], centre[2], r]);
    pickBalls.set(points, ball);
    return ball;
};

/** The distance from `p` to the line through `a` and `b` */
const distanceToLine = (p: ArrayLike<number>, a: ArrayLike<number>, b: ArrayLike<number>): number => {
    const d = [b[0] - a[0], b[1] - a[1], b[2] - a[2]];
    const w = [p[0] - a[0], p[1] - a[1], p[2] - a[2]];
    const dd = d[0] * d[0] + d[1] * d[1] + d[2] * d[2];
    if (!(dd > 0)) return Math.hypot(w[0], w[1], w[2]);
    const t = (w[0] * d[0] + w[1] * d[1] + w[2] * d[2]) / dd;
    return Math.hypot(w[0] - t * d[0], w[1] - t * d[1], w[2] - t * d[2]);
};

/**
 * Where a buffer is to be picked: its original, then each symmetry copy the ray passes within `reach` of (beyond its
 * pickable points' extent), with the ray carried into the copy's own frame - the copy is the original's atoms placed by
 * its operator, so the original's pick points, meshes and instances are tested against that ray as they are. Copies the
 * ray passes nowhere near are not tested at all.
 */
export const pickPlacements = (buffer: { symmetryMatrices?: unknown; pick_info?: unknown } | null | undefined,
                               front: ArrayLike<number>, back: ArrayLike<number>, modelView: ArrayLike<number>, reach: number): PickPlacement[] => {
    const placements: PickPlacement[] = [{ front: Array.from(front), back: Array.from(back), modelView, copy: -1 }];
    const copies = symmetryCopies(buffer);
    if (!copies.length) return placements;
    const ball = pickBall(buffer?.pick_info as never);
    const inverse = mat4.create();
    copies.forEach((copy, n) => {
        if (!copy || copy.length < 16) return;
        const placement = Array.from(copy).slice(0, 16) as unknown as mat4.mat4;
        if (!mat4.invert(inverse, placement)) return;
        const f = vec3.transformMat4(vec3.create(), [front[0], front[1], front[2]], inverse);
        const b = vec3.transformMat4(vec3.create(), [back[0], back[1], back[2]], inverse);
        if (ball && distanceToLine(ball, f, b) > ball[3] + reach) return;
        placements.push({
            front: [f[0], f[1], f[2]], back: [b[0], b[1], b[2]],
            modelView: mat4.multiply(mat4.create(), Array.from(modelView).slice(0, 16) as unknown as mat4.mat4, placement),
            copy: n,
        });
    });
    return placements;
};

/**
 * WebGL: the hover's uniforms as drawCore set them for a sub-buffer (theShader.hoverLit), so that drawBuffer can light
 * the copy the hover is on and no other (gateHoverLit).
 */
export type HoverLit = {
    buffer: unknown;
    j: number;
    /** The copy lit: -1 the original, an index into symmetryMatrices, or null for none */
    copy: number | null;
    hoveredInstance: number;
    highlightFrom: number;
    highlightTo: number;
    instanceFrom: number;
    instanceTo: number;
};

type LitShader = {
    hoverLit?: HoverLit | null;
    uHoveredInstance?: WebGLUniformLocation | null;
    uHighlightFrom?: WebGLUniformLocation | null;
    uHighlightTo?: WebGLUniformLocation | null;
    uHighlightInstanceFrom?: WebGLUniformLocation | null;
    uHighlightInstanceTo?: WebGLUniformLocation | null;
};

/**
 * Set the hover's uniforms for drawing `copy` (-1 the original) of the sub-buffer drawCore last set them for: as it set
 * them where the hover is on that copy, off where it is not. Nothing for a shader or buffer it did not set them for.
 */
export const gateHoverLit = (gl: WebGLRenderingContext | WebGL2RenderingContext, program: object, buffer: unknown, j: number, copy: number): void => {
    const shader = program as LitShader;
    const lit = shader.hoverLit;
    if (!lit || lit.buffer !== buffer || lit.j !== j) return;
    const on = lit.copy === copy;
    if (shader.uHoveredInstance) gl.uniform1i(shader.uHoveredInstance, on ? lit.hoveredInstance : -1);
    if (shader.uHighlightFrom && shader.uHighlightTo) {
        gl.uniform1i(shader.uHighlightFrom, on ? lit.highlightFrom : -1);
        gl.uniform1i(shader.uHighlightTo, on ? lit.highlightTo : -1);
    }
    if (shader.uHighlightInstanceFrom && shader.uHighlightInstanceTo) {
        gl.uniform1i(shader.uHighlightInstanceFrom, on ? lit.instanceFrom : -1);
        gl.uniform1i(shader.uHighlightInstanceTo, on ? lit.instanceTo : -1);
    }
};
