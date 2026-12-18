import { useEffect, useRef } from "react";
import { useStore } from "react-redux";
import { useMoorhenInstance } from "../../InstanceManager";
import type { RootState } from "../../store/MoorhenReduxStore";
import { anyOverlayBehindScene } from "../../store/overlaysSlice";
import type { MGWebGL } from "../../WebGLgComponents/mgWebGL";
import { deferWebGLUploads } from "../../WebGLgComponents/webGLUploads";
import { type ExternalRenderer, webGLOnlyReason } from "../../WebGLgComponents/externalRenderer";
import { type PreviewFrameReport, WebGPUPreviewRenderer } from "../../WebGPUComponents/previewRenderer";
import { GpuMapLayer } from "../../WebGPUComponents/mapContour/gpuMapLayer";
import { applyGpuMapContours, gpuMapContourSetting } from "../../WebGPUComponents/mapContour/setting";
import { formatCount } from "../../WebGPUComponents/rendererReport";
import type { PreviewCameraSource } from "../../WebGPUComponents/previewScene";

/** Devices lost within a minute before WebGL takes the view for good. */
const MAX_LOSSES = 3;

/**
 * A second view (drawSecondView) is drawn at most this often, in ms: while the main view turns
 * it follows at 20 frames a second, and its last frame comes when the turning stops.
 */
const SECOND_VIEW_INTERVAL = 50;

/** What the main view's WebGPU renderer says about itself, for the instance API and tests. */
export interface WebGPUMainViewRenderer extends ExternalRenderer {
    /** Why WebGL drew the last frame offered, or null if WebGPU drew it. */
    readonly webGLReason: string | null;
    /** Frames WebGPU has drawn. */
    readonly framesDrawn: number;
    /**
     * What the last frame WebGPU drew had in it; mapTriangles, the maps contoured on the GPU, and
     * mapLines, the lines of their edges (each once), which the line styles draw.
     */
    readonly lastFrame: {
        meshes: number; triangles: number; spheres: number; segments: number; mapTriangles: number; mapLines: number; peelLayers: number;
    } | null;
    /** The GPU time of the frames drawn since the last call (and of the FPS meter's), or null if not timed. */
    takeGpuTime(): { meanMs: number; maxMs: number; count: number } | null;
    /** Map contours made on the GPU so far (the report's map walk). */
    mapContoursMade(): number;
    /** Resolves when the GPU has finished what has been submitted so far. */
    gpuIdle(): Promise<void>;
}

/**
 * The main view drawn by WebGPU (sceneSettings.useWebGPU, on by default where the browser offers
 * WebGPU), on a canvas laid over the WebGL one.
 *
 * MGWebGL keeps everything but the drawing - camera, mouse and keys, picking, labels, the frame
 * loop - and offers it each frame (externalRenderer.ts). This canvas takes no input: events go
 * through to the WebGL canvas underneath, as before. It is hidden whenever WebGL draws a frame
 * itself (webGLOnlyReason: the shadow map debug view, a recording of the WebGL canvas), so the
 * WebGL picture shows.
 *
 * While WebGPU draws, maps are contoured on the GPU and drawn from there (GpuMapLayer); whenever
 * WebGL draws, Coot contours them as before (mapContour/setting.ts).
 *
 * While it shows the view, MGWebGL.getCanvasRef gives this canvas, so movie export, recordings
 * and keyframe thumbnails take their pictures from it; screenshots are drawn offscreen by the same
 * renderer (snapshot), at the size WebGL's would be.
 *
 * While it is in use, WebGL's uploads - buffers and label atlases - wait until WebGL draws
 * (deferWebGLUploads).
 *
 * A lost device (a GPU or driver reset, the browser's GPU process restarting, a switch of GPU) is
 * replaced: a new device and renderer are made, and everything is uploaded again from the scene
 * (DisplayBuffers) and the maps; WebGL draws in the meantime. Only if no new device can be made,
 * or devices keep being lost (more than MAX_LOSSES in a minute), does WebGL take the view for
 * good - as it does on any other WebGPU error. Where WebGPU will not start at all (no adapter),
 * WebGL draws, and the console says so quietly.
 */
export const MoorhenWebGPUMainView = (props: { glRef: React.RefObject<MGWebGL> }) => {
    const store = useStore<RootState>();
    const moorhenInstance = useMoorhenInstance();
    const canvasRef = useRef<HTMLCanvasElement>(null);

    useEffect(() => {
        const canvas = canvasRef.current;
        const view = props.glRef.current;
        if (!canvas || !view) return;

        let renderer: WebGPUPreviewRenderer | null = null;
        let maps: GpuMapLayer | null = null;
        // Some map could not be contoured on the GPU: Coot contours them while this layer lasts.
        let mapsFailed = false;
        let cancelled = false;
        // WebGL has the view for good.
        let gaveUp = false;
        // When devices were lost, within the last minute.
        const losses: number[] = [];
        let lastReport: PreviewFrameReport | null = null;
        let lastReason: string | null | undefined = undefined;
        let redrawRequest = 0;
        let unsubscribe: () => void = () => {};
        // Other canvases this renderer draws the scene into (drawSecondView): the camera each was
        // last asked for, the GPU maps' contour count when it was drawn (to draw it again when the
        // maps are contoured again), and when it was drawn.
        const secondViews = new Map<HTMLCanvasElement, { camera: PreviewCameraSource; contours: number; drawn: number; timer: number }>();
        const drawSecondNow = (target: HTMLCanvasElement) => {
            const entry = secondViews.get(target);
            if (!entry || !renderer) return;
            entry.timer = 0;
            try {
                const state = store.getState();
                // The scene's origin, not this view's camera: the maps are contoured once for the
                // whole scene, and a second view that re-contoured them about its own viewpoint
                // would be undoing the main view's work every frame.
                renderer.renderTo(
                    target, state.glRef.displayBuffers ?? [], entry.camera,
                    maps?.frame(state, view.cameraController.state.origin) ?? []);
                entry.contours = maps?.contoursMade ?? 0;
                entry.drawn = performance.now();
            } catch (err) {
                fail(err instanceof Error ? err.message : String(err));
            }
        };
        const drawSecond = (target: HTMLCanvasElement) => {
            const entry = secondViews.get(target);
            if (!entry || entry.timer) return;
            const wait = entry.drawn + SECOND_VIEW_INTERVAL - performance.now();
            if (wait <= 0) drawSecondNow(target);
            else entry.timer = window.setTimeout(() => drawSecondNow(target), wait);
        };
        const releaseSecondViews = () => {
            secondViews.forEach((entry, target) => {
                if (entry.timer) clearTimeout(entry.timer);
                renderer?.releaseCanvas(target);
            });
            secondViews.clear();
        };

        const show = (visible: boolean) => {
            const visibility = visible ? "visible" : "hidden";
            if (canvas.style.visibility !== visibility) canvas.style.visibility = visibility;
            if (!visible) hideWebGLCanvas(false);
        };
        /**
         * The WebGL canvas, under this one, keeps the last frame WebGL drew. Normally this canvas
         * covers it; while it is see-through (2D objects behind the scene) that frame would show,
         * so the WebGL canvas is made fully transparent then.
         *
         * Transparent, not hidden: the WebGL canvas is what takes the mouse for the whole view
         * (this canvas passes it through), and a hidden element gets no pointer events, so hiding
         * it stopped the view turning and moving.
         */
        const hideWebGLCanvas = (hide: boolean) => {
            const glCanvas = props.glRef.current?.canvas as HTMLCanvasElement | undefined;
            if (!glCanvas) return;
            const opacity = hide ? "0" : "";
            if (glCanvas.style.opacity !== opacity) glCanvas.style.opacity = opacity;
        };
        // Maps on the GPU exactly while WebGPU draws with a working map layer; Coot's otherwise.
        const setGpuMaps = (active: boolean) => {
            if (gpuMapContourSetting.active === active) return;
            gpuMapContourSetting.active = active;
            applyGpuMapContours();
        };
        const dropRenderer = () => {
            releaseSecondViews();
            maps?.destroy();
            maps = null;
            mapsFailed = false;
            renderer?.destroy();
            renderer = null;
            setGpuMaps(false);
        };
        // From now on WebGL draws everything, as without this.
        const release = () => {
            unsubscribe();
            unsubscribe = () => {};
            if (redrawRequest) cancelAnimationFrame(redrawRequest);
            redrawRequest = 0;
            if (view.externalRenderer === external) view.externalRenderer = null;
            deferWebGLUploads(store, false);
            show(false);
            setGpuMaps(false);
        };
        const fail = (message: string, starting = false) => {
            if (cancelled || gaveUp) return;
            gaveUp = true;
            if (starting) console.info(`WebGPU main view: WebGPU could not start (${message}). WebGL draws the main view.`);
            else console.error(`WebGPU main view: ${message}. WebGL draws the main view from now on.`);
            release();
            dropRenderer();
            view.drawScene();
        };
        const lost = (message: string) => {
            if (cancelled || gaveUp) return;
            const now = performance.now();
            losses.push(now);
            while (losses.length > 0 && now - losses[0] > 60_000) losses.shift();
            dropRenderer();
            if (losses.length > MAX_LOSSES) {
                fail(`${message} (${losses.length} devices lost in a minute)`);
                return;
            }
            console.warn(`WebGPU main view: ${message}. Making a new device; WebGL draws meanwhile.`);
            // WebGL draws until the new renderer is ready (willDraw: "WebGPU is not ready").
            view.drawScene();
            start(true);
        };

        const external: WebGPUMainViewRenderer = {
            name: "WebGPU",
            canvas,
            webGLReason: null,
            framesDrawn: 0,
            isShowing() {
                return !!renderer && external.webGLReason === null && external.framesDrawn > 0;
            },
            async snapshot(width: number, height: number, options: { transparentBackground?: boolean } = {}) {
                if (!renderer) throw new Error("WebGPU is not drawing the main view");
                const state = store.getState();
                const shot = await renderer.snapshot(state.glRef.displayBuffers ?? [], view, maps?.frame(state, view.cameraController.state.origin) ?? [], width, height, {
                    softShadows: true, transparentBackground: !!options.transparentBackground,
                    // Smooth surfaces at their best, per pixel, whatever the view's settings.
                    bestSurfaces: true,
                });
                return shot.data;
            },
            get lastFrame() {
                if (!lastReport) return null;
                const { plan } = lastReport;
                return {
                    meshes: plan.draws.length, triangles: plan.triangles, spheres: plan.spheres, segments: plan.segments,
                    mapTriangles: maps?.triangles ?? 0, mapLines: maps?.lines ?? 0, peelLayers: lastReport.peelLayers,
                };
            },
            takeGpuTime() {
                return renderer?.takeFrameGpuTime() ?? null;
            },
            mapContoursMade() {
                return maps?.contoursMade ?? 0;
            },
            async gpuIdle() {
                await renderer?.gpuDevice.queue.onSubmittedWorkDone();
            },
            willDraw() {
                // A recording started while WebGL drew records WebGL's canvas, so WebGL keeps
                // drawing until it ends; one started while WebGPU drew records this one.
                const recorder = moorhenInstance.getVideoRecorderRef()?.current;
                const recordingWebGLCanvas = !!recorder?.isRecording?.() && recorder.recordingCanvas !== canvas;
                const reason = renderer ? webGLOnlyReason(view, recordingWebGLCanvas) : "WebGPU is not ready";
                if (reason !== lastReason) {
                    if (reason && lastReason !== undefined) console.info(`WebGPU main view: WebGL draws while there is ${reason}.`);
                    lastReason = reason;
                }
                (external as { webGLReason: string | null }).webGLReason = reason;
                if (maps?.failed) mapsFailed = true;
                setGpuMaps(!reason && !!maps && !mapsFailed);
                show(!reason);
                return !reason;
            },
            draw() {
                if (!renderer) return;
                // The WebGL canvas's drawing buffer and box, which MGWebGL keeps the size of the view.
                const glCanvas = view.canvas as HTMLCanvasElement;
                if (canvas.width !== glCanvas.width) canvas.width = glCanvas.width;
                if (canvas.height !== glCanvas.height) canvas.height = glCanvas.height;
                if (canvas.style.width !== glCanvas.style.width) canvas.style.width = glCanvas.style.width;
                if (canvas.style.height !== glCanvas.style.height) canvas.style.height = glCanvas.style.height;
                try {
                    const state = store.getState();
                    // The camera rather than the store's copy of it: during a movie the store is
                    // told where the camera settles, not where it is passing through, and a map
                    // contoured to that stays where the movie started.
                    const gpuDraws = maps?.frame(state, view.cameraController.state.origin) ?? [];
                    // See-through while 2D objects are drawn behind the scene (Moorhen2DOverlay).
                    const transparentBackground = anyOverlayBehindScene(state.overlays);
                    lastReport = renderer.render(state.glRef.displayBuffers ?? [], view, gpuDraws, { transparentBackground });
                    hideWebGLCanvas(transparentBackground);
                    (external as { framesDrawn: number }).framesDrawn++;
                } catch (err) {
                    fail(err instanceof Error ? err.message : String(err));
                    return;
                }
                // A map contoured again (the origin moved) is drawn again in the other views too.
                const contours = maps?.contoursMade ?? 0;
                secondViews.forEach((entry, target) => { if (entry.contours !== contours) drawSecond(target); });
            },
            drawSecondView(target: HTMLCanvasElement, camera: PreviewCameraSource) {
                if (!external.isShowing()) return false;
                const entry = secondViews.get(target);
                if (entry) entry.camera = camera;
                else secondViews.set(target, { camera, contours: -1, drawn: -Infinity, timer: 0 });
                drawSecond(target);
                return true;
            },
            releaseSecondView(target: HTMLCanvasElement) {
                const entry = secondViews.get(target);
                if (!entry) return;
                if (entry.timer) clearTimeout(entry.timer);
                secondViews.delete(target);
                renderer?.releaseCanvas(target);
            },
            statsText() {
                if (!renderer || !lastReport) return "WebGPU";
                const gpu = renderer.takeFrameGpuTime();
                const parts = [
                    "WebGPU",
                    `${formatCount(lastReport.plan.triangles)} tris`,
                    ...(lastReport.peelLayers ? [`${lastReport.peelLayers} layers peeled`] : []),
                    ...(gpu && gpu.count > 0 ? [`gpu ${gpu.meanMs.toFixed(2)} ms`] : []),
                ];
                return parts.join(" | ");
            },
        };

        // Take the view (the first time) or take it back (after a lost device) with a new renderer.
        const start = (again: boolean) => {
            WebGPUPreviewRenderer.create(canvas, message => fail(message), { onDeviceLost: lost })
                .then(created => {
                    if (cancelled || gaveUp) {
                        created.destroy();
                        return;
                    }
                    renderer = created;
                    if (!again) {
                        view.externalRenderer = external;
                        deferWebGLUploads(store, true);
                        // Changes that ask for no frame of their own, redrawn for here, once a frame
                        // at most:
                        //   - a new set of buffers in the store: a map contoured again by Coot;
                        //   - the map representation records and the maps: maps contoured on the GPU
                        //     read their level, radius, style and colours when a frame is drawn, and
                        //     a level or radius change asks for none - opacity worked only because
                        //     it does (map-display.md);
                        //   - the map contour settings: the line width;
                        //   - the pencil look's settings, which only this renderer reads.
                        const watched = (state: RootState) => [
                            state.glRef.displayBuffers, state.mapRepresentations, state.mapContourSettings, state.maps,
                            state.sceneSettings.doPencil, state.sceneSettings.pencilStrength, state.sceneSettings.pencilStrokeSize,
                            state.sceneSettings.pencilShading, state.sceneSettings.pencilOnModel,
                        ];
                        let last = watched(store.getState());
                        unsubscribe = store.subscribe(() => {
                            const now = watched(store.getState());
                            if (now.every((value, i) => value === last[i])) return;
                            last = now;
                            if (!redrawRequest) {
                                redrawRequest = requestAnimationFrame(() => {
                                    redrawRequest = 0;
                                    if (view.externalRenderer === external) view.drawScene();
                                });
                            }
                        });
                    } else {
                        console.info("WebGPU main view: a new device is drawing.");
                    }
                    view.drawScene();
                    // Maps contoured on the GPU, on this renderer's device.
                    // As faded as the representations are now: a movie fades them without writing their records.
                    GpuMapLayer.create(created.gpuDevice, () => view.drawScene(), id => moorhenInstance.mapDisplay?.getRepresentation(id)?.fade)
                        .then(layer => {
                            if (cancelled || renderer !== created) layer.destroy();
                            else { maps = layer; view.drawScene(); }
                        })
                        .catch(err => console.warn("WebGPU main view: no GPU map contours (Coot contours the maps):", err));
                })
                .catch(err => {
                    const message = err instanceof Error ? err.message : String(err);
                    if (again) fail(`no new device could be made after one was lost: ${message}`);
                    else fail(message, true);
                });
        };

        show(false);
        start(false);

        return () => {
            cancelled = true;
            release();
            dropRenderer();
            // WebGL draws the view again, building what waited.
            view.drawScene();
        };
    }, [props.glRef, store, moorhenInstance]);

    // Over the WebGL canvas and under the 2D overlay's canvases (which come after it, at the same
    // z-index), passing the mouse through to the WebGL canvas.
    return <canvas
        ref={canvasRef}
        data-testid="webgpu-main-view"
        style={{ position: "absolute", top: 0, left: 0, zIndex: 0, pointerEvents: "none", visibility: "hidden" }}
    />;
};
