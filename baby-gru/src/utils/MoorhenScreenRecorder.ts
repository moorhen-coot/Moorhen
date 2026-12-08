import { webGL } from "../types/mgWebGL";
import { drawOn2DContext, latexOverlayImages } from "../components/webMG/Moorhen2DOverlay"
import { RootState } from "../store/MoorhenReduxStore";
import { anyOverlayBehindScene } from "../store/overlaysSlice";
import { straightenAlpha } from "./straightenAlpha";
import { Store } from "redux";
import { doDownload, downloadUrl } from "./utils";
import { DEFAULT_QUALITY, bitrateFor } from "./videoBitrate";
import type { VideoQuality } from "./videoBitrate";
import { SCREENSHOT_SIDE, screenshotSize } from "./screenshotSize";

export interface ImageFrac2D {
    uniqueId?: string
    x: number
    y: number
    width: number
    height: number
    img: HTMLImageElement
    zIndex?: number;
    /** Pixels from the top of the image to its baseline, which is what sits at y. 0 puts the top at y. */
    ascent?: number;
}

/** Frames per second requested from the canvas. */
const CAPTURE_FPS = 30;

/**
 * Re-exported so `import type { VideoQuality } from ".../MoorhenScreenRecorder"` keeps working.
 * The presets and the arithmetic now live in videoBitrate, shared with the movie export - see
 * there for why a bitrate has to scale with the frame.
 */
export type { VideoQuality } from "./videoBitrate";

/**
 * Container and codec, in order of preference, filtered by what the browser admits to.
 *
 * The recorder used to be constructed with no mimeType at all, so it encoded with whatever the
 * browser defaults to - VP8 or VP9 - while the resulting Blob was labelled h264. Nothing checked
 * that any of it was supported.
 */
const PREFERRED_MIME_TYPES = [
    "video/webm;codecs=vp9",
    "video/webm;codecs=vp8",
    "video/webm",
    "video/mp4",
];

export class ScreenRecorder  {

    rec: MediaRecorder | null = null;
    chunks: Blob[];
    canvasRef: React.RefObject<HTMLCanvasElement>;
    glRef: React.RefObject<webGL.MGWebGL>;
    store: Store<RootState>;
    _isRecording: boolean;
    /**
     * The canvas the recording in progress is taken from: WebGL's, or the WebGPU main view's if
     * that was drawing when it started. The WebGPU main view hands frames back to WebGL only while
     * WebGL's canvas is the one being recorded.
     */
    recordingCanvas: HTMLCanvasElement | null = null;
    videoName = "moorhen_video";
    videoQuality: VideoQuality = DEFAULT_QUALITY;
    private recordedMimeType = "";

    constructor(glRef: React.RefObject<webGL.MGWebGL>, canvasRef:React.RefObject<HTMLCanvasElement>, store: Store<RootState>){
        this.glRef = glRef; // BUG FIX: assign glRef
        this.chunks = [];
        this.store = store;
        this.canvasRef = canvasRef
        this._isRecording = false;
    }

    /** The first preferred type this browser will actually record, or "" to let it choose. */
    private pickMimeType = (): string => {
        if (typeof MediaRecorder === "undefined" || !MediaRecorder.isTypeSupported) return "";
        return PREFERRED_MIME_TYPES.find(type => MediaRecorder.isTypeSupported(type)) ?? "";
    }

    /** The file extension matching whatever was actually recorded. */
    private extensionForMimeType = (mimeType: string): string =>
        mimeType.startsWith("video/mp4") ? "mp4" : "webm";

    /**
     * Build a recorder around the canvas as it is now.
     *
     * Done per recording rather than once at construction. captureStream binds to the canvas at
     * the size it has when called, and the canvas is resized whenever the window is - so a
     * recorder built on mount was working from a stale track for every recording after the first
     * resize, which browsers handle anywhere between gracefully and a truncated file.
     *
     * Resizing *during* a recording is still not survivable: the track changes size underneath an
     * encoder that has already written a header. Only a resize between recordings is fixed here.
     */
    private createRecorder = (): MediaRecorder | null => {
        // The canvas showing the view now (MGWebGL.getCanvasRef): WebGPU's while it draws.
        const canvas = this.glRef?.current?.getCanvasRef()?.current ?? this.canvasRef?.current;
        this.recordingCanvas = canvas ?? null;
        if (!canvas) {
            console.warn("Attempted to record the screen before the canvas existed...");
            return null;
        }

        const stream = canvas.captureStream(CAPTURE_FPS);
        const bitrate = bitrateFor(this.videoQuality, canvas.width, canvas.height, CAPTURE_FPS);

        // isTypeSupported saying yes does not guarantee the constructor will accept it at this
        // resolution and bitrate, so a refusal falls back to letting the browser choose rather
        // than failing the recording. Not doing that would be a regression: before any of this
        // negotiation existed, a recorder was always constructed.
        const mimeType = this.pickMimeType();
        const attempts: MediaRecorderOptions[] = mimeType
            ? [{ mimeType, videoBitsPerSecond: bitrate }, { videoBitsPerSecond: bitrate }, {}]
            : [{ videoBitsPerSecond: bitrate }, {}];

        for (const options of attempts) {
            try {
                const recorder = new MediaRecorder(stream, options);
                // What the browser settled on, which is not always what was asked for.
                this.recordedMimeType = recorder.mimeType || options.mimeType || "";
                return recorder;
            } catch (err) {
                console.warn("Video recorder rejected", options, err);
            }
        }

        console.warn("Could not start a video recorder for this canvas");
        return null;
    }

    stopRecording = () => {
        if (this._isRecording && this.rec) {
            this.rec.stop();
            this._isRecording = false;
        } else {
            console.warn('Attempted to stop screen recorder that was not recording...')
        }
    }

    loadImage = (url) => new Promise((resolve, reject) => {
        const img = new Image();
        img.addEventListener('load', () => resolve(img));
        img.addEventListener('error', (err) => reject(err));
        img.src = url;
    })

    isRecording = () => {
        return this._isRecording;
    }

    startRecording = () => {
        if (this._isRecording) {
            console.warn('Screen recording already taking place!')
            return
        }

        const recorder = this.createRecorder();
        if (!recorder) return;
        this.rec = recorder;

        this.chunks = [];
        this.rec.ondataavailable = (e) => {
            this.chunks.push(e.data);
        }
        // only when the recorder stops, we construct a complete Blob from all the chunks
        this.rec.onstop = () =>
            this.downloadVideo(new Blob(this.chunks, { type: this.recordedMimeType || undefined }));
        this._isRecording = true;
        this.rec.start();
    }

    setVideoName = (name: string) => {
        this.videoName = name;
    }

    /** So the popup can show the name the file will actually be given. */
    getVideoName = () => this.videoName;

    /** Takes effect from the next recording: the bitrate is fixed when a recording starts. */
    setVideoQuality = (quality: VideoQuality) => {
        this.videoQuality = quality;
    }

    getVideoQuality = () => this.videoQuality;

    downloadVideo = async (blob: Blob) => {
        doDownload([blob], `${this.videoName}.${this.extensionForMimeType(this.recordedMimeType)}`);
    }

    takeScreenShot = async(filename: string, doTransparentBackground: boolean = false) => {

        let target_w: number;
        let target_h: number;
        let target_xoff: number;
        let target_yoff: number;

        const saveCanvas = document.createElement("canvas");

        let imgData: ImageData;
        let pixels: Uint8Array;
        let ctx: CanvasRenderingContext2D;

        ctx = saveCanvas.getContext("2d");

        const isWebGL2 = this.store.getState().glRef.isWebGL2
        const canvasSize = this.store.getState().glRef.canvasSize
        const quat = this.store.getState().glRef.quat

        const canvasWidth = canvasSize[0]
        const canvasHeight = canvasSize[1]

        // With 2D objects behind the scene, the scene is rendered see-through and drawn over them.
        const sceneTransparent = doTransparentBackground || anyOverlayBehindScene(this.store.getState().overlays)

        // Nothing the pointer happens to be over belongs in the picture. Around the draw
        // rather than by clearing the hover first: the hover lives in three places at once,
        // and clearing them raced with the redraw that put it back. See MGWebGL.withoutHover.
        // Outside the capture, as the straightening after it needs it too.
        const external = this.glRef.current?.externalRenderer;
        await this.glRef.current?.withoutHover(async () => {
            // Drawn by WebGPU when that is what shows the view (externalRenderer.ts): offscreen, at the size
            // WebGL's screenshot would be, with its soft shadows, and transparent if asked.
            if (external?.isShowing()) {
                const { width, height } = screenshotSize(canvasWidth, canvasHeight, SCREENSHOT_SIDE);
                const rgba = await external.snapshot(width, height, { transparentBackground: sceneTransparent });
                saveCanvas.width = width;
                saveCanvas.height = height;
                imgData = ctx.createImageData(width, height);
                imgData.data.set(rgba);
            } else if(!isWebGL2){
                //Transparent backgound currently only works with WebGL2
                pixels = this.glRef.current.getPixelData(sceneTransparent)

                saveCanvas.width = canvasWidth
                saveCanvas.height = canvasHeight

                imgData = ctx.createImageData(canvasWidth,canvasHeight);

                const data = imgData.data;
                for (let pixi = 0; pixi < canvasHeight; pixi++) {
                    for (let pixj = 0; pixj < canvasWidth * 4; pixj++) {
                        data[(canvasHeight - pixi - 1) * canvasWidth * 4 + pixj] = pixels[pixi * canvasWidth * 4 + pixj];
                    }
                }
            } else {

                pixels = this.glRef.current.getPixelData(sceneTransparent)
                const fbSize = this.store.getState().glRef.rttFramebufferSize
                const w = fbSize[0]
                const h = fbSize[1]

                const ratio = 1.0 * canvasWidth / canvasHeight;

                if(canvasWidth>canvasHeight){
                    target_w = w;
                    target_h = Math.floor(h / ratio);
                    target_xoff = 0;
                    target_yoff = Math.floor(0.5*h - 0.5 / ratio * h);
                } else {
                    target_w = Math.floor(w * ratio);
                    target_h = h;
                    target_xoff = Math.floor(0.5*w - 0.5 * ratio * w);
                    target_yoff = 0;
                }
                saveCanvas.width = target_w;
                saveCanvas.height = target_h;

                imgData = ctx.createImageData(saveCanvas.width,saveCanvas.height);

                const data = imgData.data;
                for (let pixi = 0; pixi < saveCanvas.height; pixi++) {
                    for (let pixj = 0; pixj < saveCanvas.width * 4; pixj++) {
                        data[(saveCanvas.height - pixi - 1) * saveCanvas.width * 4 + pixj] = pixels[(pixi+target_yoff) * w * 4 + pixj+target_xoff*4];
                    }
                }
            }
        });

        // WebGL's see-through frames are premultiplied (cleared to nothing, then blended: see
        // backgroundClearColour in drawCore.ts), and ImageData is straight, so straightened here.
        // WebGPU's snapshot comes back straight already.
        if (sceneTransparent && !external?.isShowing()) straightenAlpha(imgData.data)

        ctx.putImageData(imgData, 0,0);
        const imageOverlays = this.store.getState().overlays.imageOverlayList

        const promises = []
        const imgFracs = []

        imageOverlays.forEach(img => {
            const p = this.loadImage(img.src)
            promises.push(p)
        })

        // Typeset at the saved image's resolution, so that LaTeX is as sharp as the text.
        const latexScale = saveCanvas.width/window.visualViewport.width
        imgFracs.push(...await latexOverlayImages(this.store.getState().overlays.textOverlayList, this.store.getState().sceneSettings.backgroundColor, latexScale))

        Promise.all(promises).then(images => {
            for(let i_img=0;i_img<images.length;i_img++){
                const img_frac = {uniqueId:imageOverlays[i_img].uniqueId,x:imageOverlays[i_img].x,y:imageOverlays[i_img].y,img:images[i_img],width:imageOverlays[i_img].width,height:imageOverlays[i_img].height,zIndex:imageOverlays[i_img].zIndex,rotation:imageOverlays[i_img].rotation}
                imgFracs.push(img_frac)
            }

            const scale = saveCanvas.width/window.visualViewport.width
            // Objects behind the scene go under the rendered picture: drawn on a canvas of their
            // own, which the picture (see-through where there is nothing of the scene) is drawn
            // over. With a transparent background they are still drawn, but not the colour.
            if (anyOverlayBehindScene(this.store.getState().overlays)) {
                const scene = document.createElement("canvas")
                scene.width = saveCanvas.width
                scene.height = saveCanvas.height
                scene.getContext("2d").drawImage(saveCanvas, 0, 0)
                ctx.clearRect(0, 0, saveCanvas.width, saveCanvas.height)
                drawOn2DContext(ctx,saveCanvas.width,saveCanvas.height,scale,[],imgFracs,quat,"behind", this.store, { background: !doTransparentBackground })
                ctx.drawImage(scene, 0, 0)
            }
            drawOn2DContext(ctx,saveCanvas.width,saveCanvas.height,scale,[],imgFracs,quat,"front", this.store)

            downloadUrl(saveCanvas.toDataURL("image/png").replace("image/png", "image/octet-stream"), filename);
        })
    }
}
