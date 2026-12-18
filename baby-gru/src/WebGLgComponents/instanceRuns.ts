/**
 * Which run of an instanced sub-buffer's instances lights with the hovered residue, for meshes whose instances
 * are kept in order of residue (Moorhen's own bonds, utils/bonds): pick_info.instance_level_ranges gives, for each
 * pick level and sub-buffer, each section's run [from, to) of instances.
 *
 * Shared by the WebGL draw (drawCore.ts) and the WebGPU hover (hoverHighlight.ts), so the two light the same.
 */

type RunsPickInfo = {
    instance_level_ranges?: ArrayLike<number>[][]
    pick_point_sections?: ArrayLike<number>
}

/**
 * The run [from, to) of sub-buffer `j`'s instances to light, or [-1, -1].
 *
 * @param hoverPoint the pick point under the pointer, if it is on this buffer, or -1
 * @param hoveredSection a section asked for by something other than the pointer (the sequence viewer)
 */
export const instanceRunToLight = (
    buffer: { id?: string; pick_info?: RunsPickInfo | null },
    j: number,
    pickLevel: number,
    hoverPoint: number,
    hoveredSection: { bufferId: string; section: number } | null | undefined
): [number, number] => {
    const levels = buffer.pick_info?.instance_level_ranges
    if (!levels) return [-1, -1]
    let section = -1
    if (hoverPoint > -1) section = buffer.pick_info?.pick_point_sections?.[hoverPoint] ?? -1
    else if (hoveredSection && buffer.id === hoveredSection.bufferId) section = hoveredSection.section
    if (section < 0) return [-1, -1]
    const level = Math.min(Math.max(Math.round(pickLevel) || 0, 0), levels.length - 1)
    const runs = levels[level]?.[j]
    if (!runs || 2 * section + 1 >= runs.length) return [-1, -1]
    const from = runs[2 * section]
    const to = runs[2 * section + 1]
    return to > from ? [from, to] : [-1, -1]
}

/**
 * The runs [from, to) of sub-buffer `j`'s instances that a residue selection covers (pick_info.selected_sections:
 * Moorhen's own bonds), each residue's run at the finest level, joined where they meet: a range of residues in
 * order is one run.
 */
export const selectedInstanceRuns = (
    buffer: { pick_info?: (RunsPickInfo & { selected_sections?: ArrayLike<number> | null }) | null },
    j: number
): [number, number][] => {
    const sections = buffer.pick_info?.selected_sections;
    const runs = buffer.pick_info?.instance_level_ranges?.[0]?.[j];
    if (!sections || !runs) return [];
    const found: [number, number][] = [];
    for (let k = 0; k < sections.length; k++) {
        const s = sections[k];
        if (2 * s + 1 >= runs.length) continue;
        const from = runs[2 * s], to = runs[2 * s + 1];
        if (to > from) found.push([from, to]);
    }
    found.sort((a, b) => a[0] - b[0]);
    const joined: [number, number][] = [];
    for (const run of found) {
        const last = joined[joined.length - 1];
        if (last && run[0] <= last[1]) last[1] = Math.max(last[1], run[1]);
        else joined.push([run[0], run[1]]);
    }
    return joined;
};

/** A box in the world: least x, y, z, then greatest */
export type WorldBox = [number, number, number, number, number, number];

/** The union of two boxes (either may be undefined) */
export const unionBox = (a: WorldBox | undefined, b: WorldBox | undefined): WorldBox | undefined =>
    !a ? b : !b ? a : [Math.min(a[0], b[0]), Math.min(a[1], b[1]), Math.min(a[2], b[2]), Math.max(a[3], b[3]), Math.max(a[4], b[4]), Math.max(a[5], b[5])];

/**
 * The box round some sections of a buffer (pick_info.section_bounds: Moorhen's own bonds), or null where it has no
 * bounds; undefined for sections with nothing drawn.
 */
export const sectionsBox = (buffer: { pick_info?: { section_bounds?: ArrayLike<number> } | null }, sections: ArrayLike<number>): WorldBox | undefined | null => {
    const bounds = buffer.pick_info?.section_bounds;
    if (!bounds) return null;
    let box: WorldBox | undefined;
    for (let k = 0; k < sections.length; k++) {
        const s = sections[k];
        if (6 * s + 5 >= bounds.length || !(bounds[6 * s] <= bounds[6 * s + 3])) continue;
        box = unionBox(box, [bounds[6 * s], bounds[6 * s + 1], bounds[6 * s + 2], bounds[6 * s + 3], bounds[6 * s + 4], bounds[6 * s + 5]]);
    }
    return box;
};

/** A part of a view, in pixels */
export type PixelRect = { x: number; y: number; width: number; height: number };

/**
 * Where a box is drawn in a view `width` by `height` pixels, with the projection and view matrices (column-major) it
 * is drawn with: grown by `worldPad` (Å) before it is projected and by `pixelPad` after, and kept to the view. Rows
 * counted up from the bottom (GL's viewport), or down from the top with `topDown` (WebGPU's scissor). Null when it
 * cannot be said (a corner behind the eye): then the whole view.
 */
export const screenRect = (box: WorldBox, projection: ArrayLike<number>, view: ArrayLike<number>, width: number, height: number,
                           pixelPad: number, worldPad: number, topDown = false): PixelRect | null => {
    let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
    for (let c = 0; c < 8; c++) {
        const p = [c & 1 ? box[3] + worldPad : box[0] - worldPad, c & 2 ? box[4] + worldPad : box[1] - worldPad, c & 4 ? box[5] + worldPad : box[2] - worldPad, 1];
        const e = [0, 1, 2, 3].map(r => view[r] * p[0] + view[4 + r] * p[1] + view[8 + r] * p[2] + view[12 + r]);
        const q = [0, 1, 3].map(r => projection[r] * e[0] + projection[4 + r] * e[1] + projection[8 + r] * e[2] + projection[12 + r] * e[3]);
        if (!(q[2] > 1e-6)) return null;
        const x = ((q[0] / q[2]) * 0.5 + 0.5) * width;
        const y = ((q[1] / q[2]) * 0.5 + 0.5) * height;
        x0 = Math.min(x0, x); x1 = Math.max(x1, x); y0 = Math.min(y0, y); y1 = Math.max(y1, y);
    }
    const left = Math.max(0, Math.floor(x0 - pixelPad)), right = Math.min(width, Math.ceil(x1 + pixelPad));
    const bottom = Math.max(0, Math.floor(y0 - pixelPad)), top = Math.min(height, Math.ceil(y1 + pixelPad));
    if (right <= left || top <= bottom) return { x: 0, y: 0, width: 0, height: 0 };
    return { x: left, y: topDown ? height - top : bottom, width: right - left, height: top - bottom };
};
