/**
 * The maps in the scene, contoured on the GPU for the WebGPU main view.
 *
 * Each frame it reads the map representation records Moorhen draws from (map-display.md: visible,
 * radius, level, style, opacity, colours, locked origin) from the store, one contour set per
 * record, remakes a contour on the GPU only when its centre, radius or level has changed, and
 * returns what to draw. How faded each one is (objectFade.ts) is not read from its record but asked
 * for (`MapFade`): a movie fades a representation every frame without writing the store. Records coloured by another map are left to Coot (MapRepresentation), and
 * 2D slices to the map (MoorhenMap.drawMapSlice): both are among the ordinary display buffers. Each map's
 * unit-cell grid is fetched from the Coot worker and kept on the GPU while the layer lasts, and
 * fetched again when the map's dataRevision goes up (MoorhenMap.markDataChanged); the old
 * grid is drawn until the new one is in.
 *
 * A map too big to contour here at its radius (a large radius, a large EM map: see GpuIsosurface)
 * is contoured at the largest radius that fits, and the console says so once. Coot is no help
 * there: at the same radius it is slower still, by minutes for a large EM map.
 */
import type { RootState } from "../../store/MoorhenReduxStore";
import type { MoorhenMap } from "../../utils/MoorhenMap";
import type { PreviewGpuDraw } from "../previewRenderer";
import { formatCount } from "../rendererReport";
import { GpuIsosurface, GpuMapGrid, MapContourKernels } from "./gpuMapContour";
import { withEmRange } from "./mapContourBox";
import type { MapUnitCellGrid } from "./mapContourBox";
import { gpuMapContourSetting, onMapDataChanged } from "./setting";
import { type MapRepresentationData, currentAlpha, currentRadius } from "../../utils/Representation/mapRepresentationData";
import { drawnColours } from "../../utils/Representation/colourShift";
import { clampFade, isInvisible, OPAQUE_ABOVE } from "../../WebGLgComponents/objectFade";

/**
 * How faded a map representation is now, 0-1, by its record's id (`MapRepresentation.fade`: the record's `fade`,
 * or what a movie playing has it at); undefined when nothing draws that record, and the record's own is used.
 */
export type MapFade = (recordId: string) => number | undefined;

/**
 * The opacity a record's contours are drawn with: its own, times how faded it is now. Null when faded right out,
 * and nothing is drawn (a see-through draw would still be peeled, and a lit one written to the G-buffer).
 */
export const gpuMapOpacity = (record: MapRepresentationData, liveFade?: MapFade): number | null => {
    const fade = clampFade(liveFade?.(record.id) ?? record.fade ?? 1);
    return isInvisible(fade) ? null : currentAlpha(record) * fade;
};

interface MapEntry {
    grid: GpuMapGrid | null;
    /** The map's dataRevision when `grid` was asked for. */
    revision: number;
    loading: boolean;
    /** Grids fetched, for the status line. */
    fetches: number;
    failed: string | null;
    surfaces: Map<string, GpuIsosurface>;
}

export class GpuMapLayer {
    private readonly maps = new Map<MoorhenMap, MapEntry>();
    /** What was last said about a map contoured at less than its radius, so it is said once. */
    private readonly limitsSaid = new Map<MoorhenMap, string>();
    private destroyed = false;
    private readonly stopListening: () => void;
    /** What is being contoured, or what went wrong, on one line (for the GPU tests and debugging). */
    status = "";

    private constructor(
        private readonly kernels: MapContourKernels,
        private readonly requestDraw: () => void,
        private readonly liveFade?: MapFade
    ) {
        // A map can change with nothing else in the scene changing (updating maps after a
        // refinement): the next frame is when its grid is fetched again.
        this.stopListening = onMapDataChanged(requestDraw);
    }

    /** @param liveFade how faded each representation is now (see `MapFade`); without it, as its record says */
    static async create(device: GPUDevice, requestDraw: () => void, liveFade?: MapFade): Promise<GpuMapLayer> {
        return new GpuMapLayer(await MapContourKernels.create(device), requestDraw, liveFade);
    }

    /**
     * Bring the contours up to date and return what to draw.
     *
     * @param liveOrigin where the camera is *now*, overriding the store's copy of it. The store is
     *     told where the camera ended up rather than where it is passing through, so during a
     *     movie its copy is stale and contouring to it leaves the map behind. This layer runs once
     *     per frame with the camera already to hand, so it can simply be told.
     */
    frame(state: RootState, liveOrigin?: readonly [number, number, number]): PreviewGpuDraw[] {
        const maps = state.maps as unknown as MoorhenMap[];
        const settings = state.mapContourSettings;
        const records = Object.values(state.mapRepresentations?.representations ?? {});
        if (!gpuMapContourSetting.enabled) {
            this.clear();
            this.status = "";
            return [];
        }
        for (const [map, entry] of this.maps) {
            if (!maps.includes(map)) {
                this.release(entry);
                this.maps.delete(map);
                this.limitsSaid.delete(map);
            }
        }
        const origin = liveOrigin ?? state.sceneSettings.origin;
        const draws: PreviewGpuDraw[] = [];
        const notes: string[] = [];
        // Surfaces of records gone or no longer drawn here are let go at the end
        const surfacesUsed = new Set<string>();
        for (const map of maps) {
            const drawn = records.filter(record =>
                record.mapUid === map.uniqueId && record.visible
                // Drawn as a 2D slice (MoorhenMap.drawMapSlice), among the ordinary display buffers.
                && record.style !== "slice"
                // Coloured by another map: Coot contours it (MapRepresentation), drawn among the display buffers.
                && record.colourByMap === null);
            if (drawn.length === 0) continue;
            let entry = this.maps.get(map);
            if (!entry) {
                entry = { grid: null, revision: -1, loading: false, fetches: 0, failed: null, surfaces: new Map() };
                this.maps.set(map, entry);
            }
            if (entry.failed) {
                notes.push(`map ${map.molNo}: ${entry.failed}`);
                continue;
            }
            if (!entry.loading && entry.revision !== map.dataRevision) this.load(map, entry);
            if (!entry.grid) {
                notes.push(`map ${map.molNo}: fetching its unit cell…`);
                continue;
            }

            let radius = 0;
            for (const record of drawn) {
                radius = Math.max(radius, currentRadius(record));
                const level = record.contourLevel;
                const style = record.style;
                // As faded as it is this frame; null when faded out: still contoured below, ready to fade in
                const alpha = gpuMapOpacity(record, this.liveFade);
                // Record centres are world coordinates; the view origin is the negated view centre.
                const centre = record.originLock
                    ? ([...record.originLock.centre] as [number, number, number])
                    : ([-origin[0], -origin[1], -origin[2]] as [number, number, number]);
                const colours = drawnColours(record, map);
                const levels = map.isDifference
                    ? [{ sign: 1, colour: colours.positiveColour }, { sign: -1, colour: colours.negativeColour }]
                    : [{ sign: 1, colour: colours.colour }];
                for (const { sign, colour } of levels) {
                    const key = `${record.id}:${sign}`;
                    surfacesUsed.add(key);
                    let surface = entry.surfaces.get(key);
                    if (!surface) {
                        surface = new GpuIsosurface(this.kernels, entry.grid, this.requestDraw);
                        entry.surfaces.set(key, surface);
                    }
                    surface.update({ centre, radius: currentRadius(record), level: sign * level });
                    if (surface.tooBig) {
                        // Not even a small contour fits: Coot contours the maps (MoorhenWebGPUMainView).
                        entry.failed = `too big for this GPU: ${surface.tooBig}`;
                        console.warn(`GPU map contours: map ${map.molNo} is too big for this GPU: ${surface.tooBig}. Coot contours the maps from now on.`);
                        continue;
                    }
                    this.sayLimit(map, currentRadius(record), surface);
                    const buffers = surface.buffers;
                    if (!buffers || alpha === null) continue;
                    const solid = style === "solid";
                    draws.push({
                        key,
                        position: buffers.position,
                        normal: buffers.normal,
                        index: buffers.triangles,
                        lines: buffers.lines,
                        drawArgs: buffers.drawArgs,
                        drawArgsOffset: solid ? 0 : 32,
                        style: solid ? "triangles" : style === "lit-lines" ? "lit-lines" : "lines",
                        // Null until the preferences are read; MGWebGL takes 1 then too.
                        lineWidth: settings.mapLineWidth ?? 1,
                        colour: [colour.r, colour.g, colour.b, alpha],
                        transparent: alpha < OPAQUE_ABOVE,
                        // From the record: a GPU-contoured map has no Coot buffers to carry it
                        viewDependentTransparency: record.viewDependentTransparency ?? false,
                    });
                }
            }
            const first = entry.surfaces.get(`${drawn[0].id}:1`);
            const box = first?.lastBox;
            const made = [...entry.surfaces.values()].reduce((sum, s) => sum + s.made, 0);
            const triangles = [...entry.surfaces.values()].reduce((sum, s) => sum + s.lastTriangles, 0);
            const lines = [...entry.surfaces.values()].reduce((sum, s) => sum + s.lastLines, 0);
            const { nu, nv, nw } = entry.grid.grid;
            const limited = first?.limitedRadius;
            notes.push(`map ${map.molNo}: r ${limited != null ? `${+limited.toFixed(1)} Å (of ${radius} Å: too big for the GPU)` : `${radius} Å`}, cell grid ${nu}×${nv}×${nw}` + (box ? `, box ${box.size.join("×")}` : "")
                + `, ${formatCount(triangles)} triangles, ${formatCount(lines)} lines, contoured ${made}×`
                + (entry.fetches > 1 ? `, fetched ${entry.fetches}×` : "") + (entry.loading ? ", fetching again…" : ""));
        }
        for (const entry of this.maps.values()) {
            entry.surfaces.forEach((surface, key) => {
                if (!surfacesUsed.has(key)) {
                    surface.destroy();
                    entry.surfaces.delete(key);
                }
            });
        }
        this.status = notes.length > 0 ? `GPU maps: ${notes.join("; ")}` : "GPU maps: none visible";
        return draws;
    }

    /** Say once, in the console, that `map` is contoured at less than its radius, and why. */
    private sayLimit(map: MoorhenMap, radius: number, surface: GpuIsosurface): void {
        if (surface.limitedRadius == null) {
            this.limitsSaid.delete(map);
            return;
        }
        const said = `${radius}|${surface.limitedRadius.toFixed(1)}`;
        if (this.limitsSaid.get(map) === said) return;
        this.limitsSaid.set(map, said);
        console.warn(`GPU map contours: map ${map.molNo} is contoured to a radius of ${+surface.limitedRadius.toFixed(1)} Å, ` +
            `not ${radius} Å: ${surface.limitReason ?? "too big for this GPU"}.`);
    }

    /** Contours made so far, all maps together: for timing how soon a move is contoured (report). */
    get contoursMade(): number {
        let made = 0;
        for (const entry of this.maps.values()) entry.surfaces.forEach(surface => { made += surface.made; });
        return made;
    }

    /** Triangles in the maps' contours as last made, all maps together. */
    get triangles(): number {
        let triangles = 0;
        for (const entry of this.maps.values()) entry.surfaces.forEach(surface => { triangles += surface.lastTriangles; });
        return triangles;
    }

    /** Lines of those contours' edges (each edge once), all maps together, drawn in the line styles. */
    get lines(): number {
        let lines = 0;
        for (const entry of this.maps.values()) entry.surfaces.forEach(surface => { lines += surface.lastLines; });
        return lines;
    }

    /**
     * Whether some map could not be contoured here at all (its unit cell could not be fetched or
     * put on the GPU, or not even a small contour fits): then Coot contours the maps instead
     * (MoorhenWebGPUMainView).
     */
    get failed(): boolean {
        for (const entry of this.maps.values()) if (entry.failed) return true;
        return false;
    }

    destroy(): void {
        this.destroyed = true;
        this.stopListening();
        this.clear();
        this.kernels.destroy();
    }

    private clear(): void {
        this.maps.forEach(entry => this.release(entry));
        this.maps.clear();
    }

    private release(entry: MapEntry): void {
        entry.surfaces.forEach(surface => surface.destroy());
        entry.surfaces.clear();
        entry.grid?.destroy();
        entry.grid = null;
    }

    /**
     * Fetch the map's unit cell, and swap it in when it arrives. Until then the current grid, if
     * there is one, is still drawn. The revision asked for is recorded first, so that a change
     * while this is in flight is fetched again afterwards.
     */
    private load(map: MoorhenMap, entry: MapEntry): void {
        entry.loading = true;
        entry.revision = map.dataRevision;
        const started = performance.now();
        // A failed export throws (CootCommandError): the catch below
        map.moorhenInstance.workerCommand.get_map_unit_cell_grid(map.molNo).then((grid: MapUnitCellGrid | undefined) => {
            entry.loading = false;
            if (this.destroyed || this.maps.get(map) !== entry) return;
            if (!grid) {
                this.fetchFailed(map, entry, "the Coot worker could not export its grid (is the WASM rebuilt with get_map_unit_cell_grid?)");
            } else {
                // Where an EM map's data starts, which the grid (periodic) does not say: from the
                // map file's header. Maps made in Coot have none, and get the whole cell.
                withEmRange(grid, map.fileHeader);
                // Too big for the GPU, or out of its memory: rejects, and Coot contours the maps.
                return GpuMapGrid.create(this.kernels, grid).then(made => {
                    if (this.destroyed || this.maps.get(map) !== entry) {
                        made.destroy();
                        return;
                    }
                    // The surfaces were made from the old grid (whose size may differ): start again.
                    entry.surfaces.forEach(surface => surface.destroy());
                    entry.surfaces.clear();
                    entry.grid?.destroy();
                    entry.grid = made;
                    entry.fetches++;
                    console.debug(`GPU map contours: map ${map.molNo} unit cell ${grid.nu}×${grid.nv}×${grid.nw} ` +
                        (grid.emRange ? `(EM data from ${grid.emRange.min.join(",")} to ${grid.emRange.max.join(",")}) ` : "") +
                        `(${(grid.data.byteLength / 1e6).toFixed(0)} MB) in ${(performance.now() - started).toFixed(0)} ms` +
                        (entry.fetches > 1 ? ` (fetch ${entry.fetches}: the map changed)` : ""));
                    this.requestDraw();
                });
            }
            this.requestDraw();
        }).catch(err => {
            entry.loading = false;
            if (this.destroyed || this.maps.get(map) !== entry) return;
            this.fetchFailed(map, entry, String(err));
            this.requestDraw();
        });
    }

    /** A first fetch failing stops the map being drawn; a later one leaves the old grid drawn. */
    private fetchFailed(map: MoorhenMap, entry: MapEntry, why: string): void {
        if (entry.grid) {
            console.warn(`GPU map contours: map ${map.molNo} changed but could not be fetched again: ${why}`);
        } else {
            entry.failed = why;
            // MoorhenWebGPUMainView gives every map back to Coot for good (`failed`).
            console.warn(`GPU map contours: map ${map.molNo} could not be fetched: ${why}. Coot contours the maps from now on.`);
        }
    }
}
