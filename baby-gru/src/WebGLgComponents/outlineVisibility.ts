/**
 * Which of the things the hover (or the residue selection) lights are to be outlined and filled: what can be seen.
 *
 * A surface that encloses its atoms - MetaBalls, the molecular, van der Waals and accessible surfaces - and Moorhen's
 * own bonds can both light the same residue. Opaque, the surface hides the bonds: only the surface's patch is outlined,
 * the bonds inside are lit but not outlined (their outline found only the odd tip poking through, as specks). See-through,
 * the bonds are what is looked at: they are outlined, and the surface gets neither its fill nor its outline. A ribbon
 * encloses nothing - bonds stick out of it - so both keep theirs. Decided per molecule (multiViewGroup: its molNo).
 *
 * Shared by both renderers, for the outline (hoverOutline.ts) and the fill (drawCore, previewRenderer).
 */
import { M2T_SURFACE_REPRESENTATIONS } from "../utils/enums";
import { instanceRunToLight } from "./instanceRuns";

/** The styles whose meshes enclose their atoms */
const ENCLOSING = new Set<string>(["MetaBalls", ...M2T_SURFACE_REPRESENTATIONS]);

export type VisibilityBuffer = { statsLabel?: string; transparent?: boolean; multiViewGroup?: number };

/** Whether a buffer is a surface its atoms are inside (by the style that drew it) */
export const enclosesAtoms = (buffer: VisibilityBuffer | null | undefined): boolean => !!buffer?.statsLabel && ENCLOSING.has(buffer.statsLabel);

export type Shows = {
    /** Whether a lit mesh is outlined and filled */
    mesh(buffer: VisibilityBuffer): boolean;
    /** Whether a buffer's lit instances (bonds) are outlined */
    runs(buffer: VisibilityBuffer): boolean;
};

/** What shows of `meshes` (lit through their owners' weights) and of the instances lit in `runBuffers` */
export function whatShows(meshes: readonly VisibilityBuffer[], runBuffers: readonly VisibilityBuffer[]): Shows {
    const withRuns = new Set(runBuffers.map(buffer => buffer.multiViewGroup));
    const hidingRuns = new Set(meshes.filter(mesh => enclosesAtoms(mesh) && !mesh.transparent).map(mesh => mesh.multiViewGroup));
    return {
        mesh: buffer => !(enclosesAtoms(buffer) && buffer.transparent && withRuns.has(buffer.multiViewGroup)),
        runs: buffer => !hidingRuns.has(buffer.multiViewGroup),
    };
}

type RunsBuffer = VisibilityBuffer & {
    id?: string;
    visible?: boolean;
    pick_info?: { instance_level_ranges?: ArrayLike<number>[][]; selected_sections?: ArrayLike<number> | null } | null;
};

/** The visible buffers with instances the hover lights (as drawCore and hoverHighlight light them) */
export function hoverRunBuffers<B extends RunsBuffer>(displayBuffers: readonly B[], pickLevel: number, hoveridx: number, hoverPoint: number,
                                                     hoveredSection: { bufferId: string; section: number } | null | undefined): B[] {
    if (hoveridx < 0 && !hoveredSection) return [];
    return displayBuffers.filter((buffer, idx) => {
        const levels = buffer?.visible ? buffer.pick_info?.instance_level_ranges : undefined;
        if (!levels) return false;
        const point = idx === hoveridx ? hoverPoint : -1;
        if (point < 0 && !hoveredSection) return false;
        const geometries = levels[0]?.length ?? 0;
        for (let j = 0; j < geometries; j++) if (instanceRunToLight(buffer as never, j, pickLevel, point, hoveredSection)[0] >= 0) return true;
        return false;
    });
}

/** The visible buffers with instances the residue selection outlines (Moorhen's own bonds) */
export function selectionRunBuffers<B extends RunsBuffer>(displayBuffers: readonly B[]): B[] {
    return displayBuffers.filter(buffer => buffer?.visible && buffer.pick_info?.instance_level_ranges && buffer.pick_info.selected_sections?.length);
}
