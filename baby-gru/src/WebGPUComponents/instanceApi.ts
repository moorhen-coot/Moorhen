/**
 * `moorhenInstance.webGPU`: who draws the main view, and the WebGPU renderer from tests and the
 * console.
 *
 * - mainView() says who draws the main view; setMainView() asks for WebGPU or WebGL (the
 *   preference); simulateDeviceLoss() loses the shared device, as a GPU reset would.
 * - report() and reportFacts(): how this machine draws Moorhen, for a tester to paste back. They
 *   draw frames, and with maps shown move the origin round a small square and put it back.
 * - snapshot() draws the scene the main view shows with a WebGPU renderer of its own, offscreen,
 *   from the store's DisplayBuffers and the WebGL renderer's camera, with what it cannot draw
 *   reported in `skipped` (describeSkipped); webGLSnapshot() reads the WebGL view's pixels, to
 *   compare the two.
 */
import type { DisplayBuffer } from "../WebGLgComponents/displayBuffer";
import { WebGPUPreviewRenderer } from "./previewRenderer";
import { getGpuContext, webGPUAdapterSummary, webGPUUnavailableReason } from "./gpu";
import type { PreviewCameraSource } from "./previewScene";
import { describeSkipped, effectSettings, planPreview } from "./previewScene";
import { setUseWebGPU } from "../store/sceneSettingsSlice";
import type { WebGPUMainViewRenderer } from "../components/webMG/MoorhenWebGPUMainView";
import { gpuMapContourSetting } from "./mapContour/setting";
import { formatRendererReport, median, slowFrames, type RendererReportFacts } from "./rendererReport";
import { version as moorhenVersion } from "../version";

/** An image: RGBA, 8 bits a channel, top row first (as ImageData has it). */
export interface RendererImage {
    width: number;
    height: number;
    data: Uint8ClampedArray;
}

/** A WebGPU image of the scene, and what went into it. */
export interface WebGPUSceneSnapshot extends RendererImage {
    /** Tiles it was drawn in: more than one for an image bigger than the largest tile. */
    tiles: number;
    /** Meshes (sub-buffers) and triangles drawn, instances included, and perfect spheres. */
    meshes: number;
    triangles: number;
    spheres: number;
    /** Line segments (LINES, NORMALLINES) drawn. */
    segments: number;
    /** Text labels drawn. */
    labels: number;
    /**
     * The scene effects drawn, as the main view's settings ask for them - the same flags the WebGL
     * view draws with, so this says what both pictures should show.
     */
    effects: { ssao: boolean; edges: boolean; shadow: boolean; depthBlur: boolean };
    /** Transparent layers depth-peeled (depthPeel.ts); 0 if nothing called for peeling. */
    peelLayers: number;
    /** What is in the scene but not drawn by the WebGPU renderer yet, with sub-buffer counts. */
    skipped: Record<string, number>;
    /** The same, as a sentence; empty if nothing was left out. */
    skippedText: string;
}

/** One sub-buffer the WebGPU renderer leaves out (or draws only in part), described for a person. */
export interface SkippedSubBufferInfo {
    why: string;
    /** Whose it is: "molecule style", "map key", or the buffer's statsLabel, as far as can be told. */
    owner: string;
    bufferType: string;
    /** Array lengths, in numbers (not vertices). */
    vertices: number;
    normals: number;
    colours: number;
    indices: number;
    instanceOrigins: number;
    customColour: number[] | null;
    transparent: boolean;
    symmetryCopies: number;
    hasTransform: boolean;
    isHoverBuffer: boolean;
}

export interface WebGPUSnapshotOptions {
    /** Size in pixels. Defaults to the main view's drawing buffer, so the two can be compared. */
    width?: number;
    height?: number;
    /** Largest tile to draw in (default 2048); bigger images are drawn in tiles. */
    maxTile?: number;
}

/** The parts of the WebGL renderer (MGWebGL) this uses. */
interface WebGLView extends PreviewCameraSource {
    canvas: HTMLCanvasElement;
    drawScene(): void;
    save_pixel_data: boolean;
    pixel_data: Uint8Array;
    useOffScreenBuffers: boolean;
}

/**
 * The parts of MoorhenInstance this uses. The store is typed by the one thing read from it: typing
 * it as Store<RootState> would make MoorhenInstance's type depend on the store's, which depends on
 * MoorhenInstance's again, and TypeScript gives up on the circle.
 */
export interface WebGPUApiHost {
    store: {
        getState(): { glRef: { displayBuffers?: DisplayBuffer[] }; molecules?: { moleculeList?: unknown[] }; maps?: unknown[]; sceneSettings?: { useWebGPU?: boolean } };
        dispatch(action: ReturnType<typeof setUseWebGPU>): unknown;
    };
    getVideoRecorderRef(): { readonly current: { glRef: { readonly current: unknown } } | null };
    /** Draws the maps from their representation records (MapDisplayDriver); null before the instance starts */
    readonly mapDisplay?: {
        getRepresentations(mapUid: string): { readonly displayBuffers: DisplayBuffer[]; readonly data?: { visible: boolean; style: string } }[];
    } | null;
}

export interface TimeFramesOptions {
    /** Frames drawn one an animation frame (default 60). */
    frames?: number;
    /** Frames each drawn and waited for until the GPU is idle (default 20). */
    idleFrames?: number;
    /** Stop either loop once it has run this long, ms (default: no limit); at least one frame is timed. */
    maxMs?: number;
}

/** What timeFrames() measured. */
export interface FrameTiming {
    /** Frames timed one an animation frame. */
    count: number;
    /** Between animation frames while drawing: the frame rate the user sees (the display's rate at best). */
    medianMs: number;
    worstMs: number;
    /** The draw call itself, on the CPU. */
    cpuMs: number;
    /** The GPU's time per frame, where it can be timed (WebGPU with timestamp queries); else null. */
    gpuMs: number | null;
    /** Frames that took more than half as long again as the median: stalls. */
    slow: number;
    /** Frames timed from the draw until the GPU was done with it, and their median; null if none or not WebGPU. */
    idleCount: number;
    idleMs: number | null;
}

async function timeFrames(
    view: { drawScene(): void },
    external: WebGPUMainViewRenderer | null,
    options: TimeFramesOptions,
): Promise<FrameTiming> {
    const nextFrame = () => new Promise<number>(resolve => requestAnimationFrame(resolve));
    const wanted = Math.max(1, Math.round(options.frames ?? 60));
    const wantedIdle = external ? Math.max(0, Math.round(options.idleFrames ?? 20)) : 0;
    const maxMs = options.maxMs ?? Infinity;
    // A few untimed: anything left over from before (uploads, pipelines made the first time).
    for (let i = 0; i < 5; i++) {
        view.drawScene();
        await external?.gpuIdle();
        await nextFrame();
    }
    external?.takeGpuTime();
    const intervals: number[] = [];
    const cpu: number[] = [];
    let last = await nextFrame();
    const began = performance.now();
    for (let i = 0; i < wanted && (i === 0 || performance.now() - began < maxMs); i++) {
        const started = performance.now();
        view.drawScene();
        cpu.push(performance.now() - started);
        const now = await nextFrame();
        intervals.push(now - last);
        last = now;
    }
    // The GPU timings are read back a frame or two behind.
    await nextFrame();
    await nextFrame();
    const gpu = external?.takeGpuTime() ?? null;
    const idle: number[] = [];
    const idleBegan = performance.now();
    for (let i = 0; i < wantedIdle && (i === 0 || performance.now() - idleBegan < maxMs); i++) {
        const started = performance.now();
        view.drawScene();
        await external!.gpuIdle();
        idle.push(performance.now() - started);
    }
    return {
        count: intervals.length,
        medianMs: median(intervals),
        worstMs: Math.max(...intervals),
        cpuMs: median(cpu),
        gpuMs: gpu && gpu.count > 0 ? gpu.meanMs : null,
        slow: slowFrames(intervals),
        idleCount: idle.length,
        idleMs: idle.length ? median(idle) : null,
    };
}

function webGLView(host: WebGPUApiHost): WebGLView {
    const view = host.getVideoRecorderRef()?.current?.glRef?.current as WebGLView | null | undefined;
    if (!view?.canvas) throw new Error("The main view is not ready yet.");
    return view;
}

/** `moorhenInstance.webGPU`. Experimental; likely to change while the WebGPU renderer is built. */
export interface WebGPUApi {
    /** Why WebGPU cannot be used in this browser, or null if it can. Does not start a device. */
    unavailableReason(): string | null;
    /** Whether this browser offers WebGPU at all (a device may still fail to start). */
    available(): boolean;
    /**
     * Start the shared WebGPU device (or reuse it): null if WebGPU can draw here, otherwise why
     * not. Unlike unavailableReason() this finds browsers that offer WebGPU but no adapter, as
     * headless browsers and blocklisted GPUs do.
     */
    deviceUnavailableReason(): Promise<string | null>;
    /**
     * Draw what the main view shows with the WebGPU renderer, offscreen, with the main view's
     * camera. Rejects if WebGPU is unavailable or reports an error while drawing.
     */
    snapshot(options?: WebGPUSnapshotOptions): Promise<WebGPUSceneSnapshot>;
    /** What the main (WebGL) view shows, the size of its drawing buffer. */
    webGLSnapshot(): RendererImage;
    /** Each sub-buffer in the scene that WebGPU leaves out, or draws in part, and why. */
    describeSkipped(): SkippedSubBufferInfo[];
    /**
     * Who draws the main view: whether WebGPU is asked for (sceneSettings.useWebGPU), whether it
     * has taken the view (`active`), whether it drew the last frame (`drawing`) and, if WebGL did,
     * why (`webGLReason`), how many frames WebGPU has drawn, and whether maps are contoured on the
     * GPU (`mapsOnGpu`: while WebGPU draws, mapContour/setting.ts).
     */
    mainView(): {
        requested: boolean; active: boolean; drawing: boolean; webGLReason: string | null; framesDrawn: number;
        lastFrame: WebGPUMainViewRenderer["lastFrame"];
        mapsOnGpu: boolean;
    };
    /**
     * How this machine draws Moorhen, on one line for a tester to paste back (rendererReport.ts):
     * browser and platform, secure context, the WebGPU adapter or why there is none, who draws the
     * main view and why, where maps are contoured, the time of `frames` frames of the current
     * scene (60 by default; 0 for none), drawn one an animation frame after a few untimed, and -
     * with maps showing - a walk of `mapWalk` small moves of the origin (20 by default; 0 for
     * none), each timed until its new contours are drawn. The origin is put back after.
     */
    report(options?: { frames?: number; mapWalk?: number }): Promise<string>;
    /**
     * Times frames of the scene as it is, as a moving view draws them: one an animation frame (the
     * frame rate the user sees, at most the display's), then each drawn and waited for until the
     * GPU is done (how long a frame takes, whatever the display's rate). Draws untimed frames first.
     */
    timeFrames(options?: TimeFramesOptions): Promise<FrameTiming>;
    /** What report() says, as it gathered it. */
    reportFacts(options?: { frames?: number; mapWalk?: number }): Promise<RendererReportFacts>;
    /** Ask for the main view to be drawn with WebGPU, or not (the preference, so it is remembered). */
    setMainView(useWebGPU: boolean): void;
    /**
     * Lose the shared WebGPU device, as a GPU reset would (device.destroy()): for testing that the
     * main view makes a new one. Resolves false if there was no device to lose.
     */
    simulateDeviceLoss(): Promise<boolean>;
}

/** Who owns a DisplayBuffer: a molecule's representation, a map's representation (its contour) or a map's slice. */
export function displayBufferOwner(host: Pick<WebGPUApiHost, "store" | "mapDisplay">, buffer: DisplayBuffer): string {
    return ownerOf(host, buffer);
}

function ownerOf(host: Pick<WebGPUApiHost, "store" | "mapDisplay">, buffer: DisplayBuffer): string {
    type Named = { name?: string };
    const state = host.store.getState();
    for (const molecule of (state.molecules?.moleculeList ?? []) as (Named & { representations?: { style?: string; buffers?: unknown[] }[] })[]) {
        for (const representation of molecule.representations ?? []) {
            if (representation.buffers?.includes(buffer)) return `${molecule.name ?? "molecule"} ${representation.style ?? "?"}`;
        }
    }
    for (const map of (state.maps ?? []) as (Named & { uniqueId?: string; displayObjects?: { Slice?: unknown[] } })[]) {
        const contours = map.uniqueId ? host.mapDisplay?.getRepresentations(map.uniqueId) ?? [] : [];
        if (contours.some(representation => representation.displayBuffers.includes(buffer))) return `${map.name ?? "map"} contour`;
        if (map.displayObjects?.Slice?.includes(buffer)) return `${map.name ?? "map"} slice`;
    }
    return buffer.statsLabel ?? "unknown";
}

/** Build the `webGPU` API object for one instance. */
export function makeWebGPUApi(host: WebGPUApiHost): WebGPUApi {
    return {
        /** Why WebGPU cannot be used in this browser, or null if it can. Does not start a device. */
        unavailableReason(): string | null {
            return webGPUUnavailableReason();
        },

        /** Whether this browser offers WebGPU at all (a device may still fail to start). */
        available(): boolean {
            return webGPUUnavailableReason() === null;
        },

        async deviceUnavailableReason(): Promise<string | null> {
            try {
                await getGpuContext();
                return null;
            } catch (err) {
                return err instanceof Error ? err.message : String(err);
            }
        },

        /**
         * Draw what the main view shows with the WebGPU renderer, offscreen, with the main view's
         * camera. Rejects if WebGPU is unavailable or reports an error while drawing.
         */
        async snapshot(options: WebGPUSnapshotOptions = {}): Promise<WebGPUSceneSnapshot> {
            const unavailable = webGPUUnavailableReason();
            if (unavailable) throw new Error(unavailable);
            const view = webGLView(host);
            const width = Math.round(options.width ?? view.canvas.width);
            const height = Math.round(options.height ?? view.canvas.height);

            // A canvas of its own, never shown: the renderer needs one to configure, and the
            // snapshot is drawn into textures of its own size, not the canvas's.
            const canvas = document.createElement("canvas");
            canvas.width = 1;
            canvas.height = 1;
            const errors: string[] = [];
            const renderer = await WebGPUPreviewRenderer.create(canvas, message => errors.push(message));
            try {
                const displayBuffers = host.store.getState().glRef.displayBuffers ?? [];
                const shot = await renderer.snapshot(displayBuffers, view, [], width, height, { maxTile: options.maxTile });
                if (errors.length) throw new Error(errors.join("\n"));
                const { plan } = shot.report;
                const effects = effectSettings(view, width, height);
                return {
                    width: shot.width, height: shot.height, data: shot.data, tiles: shot.tiles,
                    meshes: plan.draws.length, triangles: plan.triangles, spheres: plan.spheres, segments: plan.segments, labels: shot.report.labels,
                    effects: { ssao: !!effects.ssao, edges: !!effects.edges, shadow: !!effects.shadow, depthBlur: !!effects.depthBlur },
                    peelLayers: shot.report.peelLayers,
                    skipped: plan.skipped, skippedText: describeSkipped(plan.skipped),
                };
            } finally {
                renderer.destroy();
            }
        },

        mainView() {
            const requested = !!host.store.getState().sceneSettings?.useWebGPU;
            const external = (host.getVideoRecorderRef()?.current?.glRef?.current as { externalRenderer?: WebGPUMainViewRenderer | null } | null)?.externalRenderer;
            const active = external?.name === "WebGPU";
            return {
                requested, active,
                drawing: active && external.webGLReason === null,
                webGLReason: active ? external.webGLReason : null,
                framesDrawn: active ? external.framesDrawn : 0,
                lastFrame: active ? external.lastFrame : null,
                mapsOnGpu: gpuMapContourSetting.enabled,
            };
        },

        setMainView(useWebGPU: boolean): void {
            host.store.dispatch(setUseWebGPU(useWebGPU));
        },

        async report(options: { frames?: number; mapWalk?: number } = {}): Promise<string> {
            return formatRendererReport(await this.reportFacts(options));
        },

        async reportFacts(options: { frames?: number; mapWalk?: number } = {}): Promise<RendererReportFacts> {
            const webGPU = await webGPUAdapterSummary();
            const view = webGLView(host) as WebGLView & {
                externalRenderer?: WebGPUMainViewRenderer | null;
                origin: number[]; setOrigin(origin: [number, number, number], doDrawScene?: boolean, dispatchEvent?: boolean): void;
            };
            const external = view.externalRenderer?.name === "WebGPU" ? view.externalRenderer : null;
            const nextFrame = () => new Promise<number>(resolve => requestAnimationFrame(resolve));
            let build: string | undefined;
            try {
                // Loaded only now: see buildMode.ts.
                ({ buildMode: build } = await import("./buildMode"));
            } catch {
                build = undefined;
            }

            const wanted = Math.max(0, Math.round(options.frames ?? 60));
            let frames: RendererReportFacts["frames"] = null;
            if (wanted > 0) {
                const { count, medianMs, worstMs, cpuMs, gpuMs, slow } = await timeFrames(view, external, { frames: wanted, idleFrames: 0 });
                frames = { count, medianMs, worstMs, cpuMs, gpuMs, slow };
            }

            // The map representations shown as 3D contours (map-display.md): a slice is not contoured.
            const walkState = host.store.getState() as unknown as {
                maps?: { uniqueId: string }[];
                mapContourSettings?: { reContourMapOnlyOnMouseUp?: boolean };
            };
            const shownContours = (walkState.maps ?? [])
                .flatMap(map => host.mapDisplay?.getRepresentations(map.uniqueId) ?? [])
                .filter(representation => representation.data?.visible && representation.data.style !== "slice");

            // How much the maps shown draw: their contours' triangles and, in the line styles, lines.
            let mapCounts: RendererReportFacts["mapCounts"] = null;
            if (shownContours.length > 0) {
                const lineStyle = shownContours.some(representation => representation.data?.style !== "solid");
                if (external && gpuMapContourSetting.enabled) {
                    const last = external.lastFrame;
                    mapCounts = { triangles: last?.mapTriangles ?? 0, lines: lineStyle ? last?.mapLines ?? 0 : null };
                } else {
                    let triangles = 0, lines = 0;
                    for (const representation of shownContours) {
                        for (const buffer of representation.displayBuffers) {
                            (buffer.bufferTypes ?? []).forEach((type, j) => {
                                const indices = buffer.triangleIndexs?.[j]?.length ?? 0;
                                if (type === "TRIANGLES") triangles += indices / 3;
                                else if (type === "LINES" || type === "NORMALLINES") lines += indices / 2;
                            });
                        }
                    }
                    // Coot's lines are each of its triangles' three edges (getLineIndicesFromSimpleMesh2).
                    mapCounts = { triangles: Math.round(triangles + lines / 3), lines: lines > 0 ? lines : null };
                }
            }

            // The map walk: small moves of the origin round a square, each timed from the move to
            // its new contours drawn, as a pan does it (setOrigin, then a frame). On the GPU the
            // contours are made in the frame that sees the new origin; Coot's arrive later, through
            // the map manager's queue, as new buffers. A step that gets none in a few seconds is
            // counted as timed out (a map with its origin locked, say).
            const walkSteps = Math.max(0, Math.round(options.mapWalk ?? 20));
            let mapWalk: RendererReportFacts["mapWalk"] = null;
            if (walkSteps > 0 && shownContours.length > 0) {
                const onGpu = !!external && gpuMapContourSetting.enabled;
                const start = [view.origin[0], view.origin[1], view.origin[2]] as [number, number, number];
                const steps: [number, number, number][] = [[1, 0, 0], [0, 1, 0], [-1, 0, 0], [0, -1, 0]];
                const times: number[] = [];
                let timedOut = 0;
                const position = [...start] as [number, number, number];
                for (let i = 0; i < walkSteps; i++) {
                    const step = steps[i % steps.length];
                    for (let k = 0; k < 3; k++) position[k] += step[k];
                    const madeBefore = external?.mapContoursMade() ?? 0;
                    const cootBefore = shownContours.map(representation => representation.displayBuffers[0] ?? null);
                    const started = performance.now();
                    view.setOrigin([...position] as [number, number, number], false, true);
                    // Contouring only on mouse up (a preference): as a pan ends.
                    if (walkState.mapContourSettings?.reContourMapOnlyOnMouseUp) document.dispatchEvent(new MouseEvent("mouseup"));
                    view.drawScene();
                    let done = false;
                    while (!done && performance.now() - started < 5000) {
                        if (onGpu) {
                            await external.gpuIdle();
                            done = external.mapContoursMade() > madeBefore;
                        } else {
                            done = shownContours.every((representation, k) => (representation.displayBuffers[0] ?? null) !== cootBefore[k]);
                        }
                        if (!done) {
                            await nextFrame();
                            view.drawScene();
                        }
                    }
                    if (!done) {
                        timedOut++;
                        continue;
                    }
                    // Drawn: the frame with the new contours, on the screen.
                    if (!onGpu) view.drawScene();
                    await nextFrame();
                    times.push(performance.now() - started);
                }
                view.setOrigin(start, true, true);
                mapWalk = {
                    steps: walkSteps, by: onGpu ? "GPU" : "Coot",
                    medianMs: median(times), worstMs: times.length ? Math.max(...times) : 0, timedOut,
                };
            }
            const main = this.mainView();
            const canvas = view.canvas as { width: number; height: number };
            const box = view.canvas.getBoundingClientRect?.();
            const visual = window.visualViewport;
            return {
                moorhenVersion: String(moorhenVersion),
                build,
                userAgent: navigator.userAgent,
                secureContext: typeof window !== "undefined" && window.isSecureContext,
                webGPU,
                mainView: { requested: main.requested, active: main.active, drawing: main.drawing, webGLReason: main.webGLReason, mapsOnGpu: main.mapsOnGpu },
                canvas: { width: canvas.width, height: canvas.height },
                layout: box ? {
                    canvasCss: [box.width, box.height],
                    pixelRatio: window.devicePixelRatio || 1,
                    window: [window.innerWidth, window.innerHeight],
                    visual: visual ? [visual.width, visual.height, visual.scale] : null,
                    screen: [window.screen.width, window.screen.height],
                } : null,
                scene: {
                    triangles: planPreview(host.store.getState().glRef.displayBuffers ?? []).triangles,
                    peelLayers: main.drawing ? main.lastFrame?.peelLayers ?? null : null,
                },
                frames,
                mapCounts,
                mapWalk,
            };
        },

        async timeFrames(options: TimeFramesOptions = {}): Promise<FrameTiming> {
            const view = webGLView(host) as WebGLView & { externalRenderer?: WebGPUMainViewRenderer | null };
            const external = view.externalRenderer?.name === "WebGPU" ? view.externalRenderer : null;
            return await timeFrames(view, external, options);
        },

        async simulateDeviceLoss(): Promise<boolean> {
            try {
                const { device } = await getGpuContext();
                device.destroy();
                return true;
            } catch {
                return false;
            }
        },

        describeSkipped(): SkippedSubBufferInfo[] {
            const displayBuffers = host.store.getState().glRef.displayBuffers ?? [];
            const length = (data: ArrayLike<number> | undefined | null) => data?.length ?? 0;
            return planPreview(displayBuffers).skippedSubBuffers.map(({ buffer: b, index: j, why }) => ({
                why,
                owner: ownerOf(host, b),
                bufferType: b.bufferTypes?.[j] ?? "unknown",
                vertices: length(b.triangleVertices?.[j]),
                normals: length(b.triangleNormals?.[j]),
                colours: length(b.triangleColours?.[j]),
                indices: length(b.triangleIndexs?.[j]),
                instanceOrigins: length(b.triangleInstanceOrigins?.[j]),
                customColour: b.customColour ? Array.from(b.customColour) : null,
                transparent: !!b.transparent,
                symmetryCopies: b.symmetryMatrices?.length ?? 0,
                hasTransform: !!(b.transformMatrix || b.transformMatrixInteractive),
                isHoverBuffer: !!b.isHoverBuffer,
            }));
        },

        /**
         * What the main (WebGL) view shows, as an image the size of its drawing buffer: the
         * scene is drawn again and read back before anything else can draw over it. With depth
         * blur on (offscreen buffers) the picture is copied from the canvas, as it shows it,
         * because save_pixel_data is read before the blur.
         */
        webGLSnapshot(): RendererImage {
            const view = webGLView(host);
            const { width, height } = view.canvas;
            if (view.useOffScreenBuffers) {
                // WebGL reads save_pixel_data back before its depth blur, so the picture is taken
                // from the canvas instead, as it shows it: in the same task as the draw, while the
                // drawing buffer still holds the frame. save_pixel_data still makes WebGL draw it.
                const copy = document.createElement("canvas");
                copy.width = width;
                copy.height = height;
                const context = copy.getContext("2d");
                if (!context) throw new Error("No 2D canvas to copy the main view into.");
                view.save_pixel_data = true;
                try {
                    view.drawScene();
                    context.drawImage(view.canvas, 0, 0);
                } finally {
                    view.save_pixel_data = false;
                }
                return { width, height, data: context.getImageData(0, 0, width, height).data };
            }
            view.save_pixel_data = true;
            try {
                view.drawScene();
            } finally {
                view.save_pixel_data = false;
            }
            const pixels = view.pixel_data;
            if (!pixels || pixels.length !== width * height * 4) throw new Error("The main view did not return its pixels.");
            // WebGL reads bottom row first.
            const data = new Uint8ClampedArray(width * height * 4);
            const row = width * 4;
            for (let y = 0; y < height; y++) data.set(pixels.subarray((height - 1 - y) * row, (height - y) * row), y * row);
            return { width, height, data };
        },
    };
}
