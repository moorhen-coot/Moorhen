import React from 'react';
import * as vec3 from 'gl-matrix/vec3';
import * as quat4 from 'gl-matrix/quat';
import * as mat4 from 'gl-matrix/mat4';
import { moorhen } from "../types/moorhen";
import { webGL } from "../types/mgWebGL";
import { setDisplayBuffers, setCanvasSize } from "../store/glRefSlice"
import { type SlabChanges, setClipAndFog } from "../store/sceneSettingsSlice"

/**
 * Where clip planes and fog go when they are turned off: far beyond anything drawn, in angstroms.
 * Not larger: the clip planes are also the projection's near and far, so the depth buffer spreads
 * its precision over twice this distance.
 */
const SLAB_OFF_DISTANCE = 1e4
import { setOrigin as setStoreOrigin, setZoom as setStoreZoom } from "../store/sceneSettingsSlice"
import { setQuat as setStoreQuat } from "../store/glRefSlice"
import { isSilent, viewDifference } from "./viewEcho"
import { parseAtomInfoLabel, guid, gemmiAtomPairsToCylindersInfo } from '../utils/utils';
import  { unProject } from './GLU.js';

//WebGL2 shaders
import { depth_peel_accum_vertex_shader_source as depth_peel_accum_vertex_shader_source_webgl2 } from './webgl-2/depth-peel-accum-vertex-shader.js';
import { depth_peel_accum_fragment_shader_source as depth_peel_accum_fragment_shader_source_webgl2 } from './webgl-2/depth-peel-accum-fragment-shader.js';
import { blur_x_simple_fragment_shader_source as blur_x_simple_fragment_shader_source_webgl2 } from './webgl-2/blur_x_simple-fragment-shader.js';
import { blur_y_simple_fragment_shader_source as blur_y_simple_fragment_shader_source_webgl2 } from './webgl-2/blur_y_simple-fragment-shader.js';
import { blur_vertex_shader_source as blur_vertex_shader_source_webgl2 } from './webgl-2/blur-vertex-shader.js';
import { ssao_fragment_shader_source as ssao_fragment_shader_source_webgl2 } from './webgl-2/ssao-fragment-shader.js';
import { edge_detect_fragment_shader_source as edge_detect_fragment_shader_source_webgl2 } from './webgl-2/edge-detect-fragment-shader.js';
import { blur_x_fragment_shader_source as blur_x_fragment_shader_source_webgl2 } from './webgl-2/blur_x-fragment-shader.js';
import { blur_y_fragment_shader_source as blur_y_fragment_shader_source_webgl2 } from './webgl-2/blur_y-fragment-shader.js';
import { lines_fragment_shader_source as lines_fragment_shader_source_webgl2 } from './webgl-2/lines-fragment-shader.js';
import { text_instanced_vertex_shader_source as text_instanced_vertex_shader_source_webgl2 } from './webgl-2/text-vertex-shader.js';
import { lines_vertex_shader_source as lines_vertex_shader_source_webgl2 } from './webgl-2/lines-vertex-shader.js';
import { perfect_sphere_fragment_shader_source as perfect_sphere_fragment_shader_source_webgl2 } from './webgl-2/perfect-sphere-fragment-shader.js';
import { pointspheres_fragment_shader_source as pointspheres_fragment_shader_source_webgl2 } from './webgl-2/pointspheres-fragment-shader.js';
import { pointspheres_vertex_shader_source as pointspheres_vertex_shader_source_webgl2 } from './webgl-2/pointspheres-vertex-shader.js';
import { render_framebuffer_fragment_shader_source as render_framebuffer_fragment_shader_source_webgl2 } from './webgl-2/render-framebuffer-fragment-shader.js';
import { shadow_depth_twod_vertex_shader_source as shadow_depth_twod_vertex_shader_source_webgl2 } from './webgl-2/shadow-depth-twodshapes-vertex-shader.js';
import { shadow_depth_perfect_sphere_fragment_shader_source as shadow_depth_perfect_sphere_fragment_shader_source_webgl2 } from './webgl-2/shadow-depth-perfect-sphere-fragment-shader.js';
import { shadow_fragment_shader_source as shadow_fragment_shader_source_webgl2 } from './webgl-2/shadow-depth-fragment-shader.js';
import { shadow_vertex_shader_source as shadow_vertex_shader_source_webgl2 } from './webgl-2/shadow-depth-vertex-shader.js';
import { shadow_instanced_vertex_shader_source as shadow_instanced_vertex_shader_source_webgl2 } from './webgl-2/shadow-depth-instanced-vertex-shader.js';
import { text_fragment_shader_source as text_fragment_shader_source_webgl2 } from './webgl-2/text-fragment-shader.js';
import { circles_fragment_shader_source as circles_fragment_shader_source_webgl2 } from './webgl-2/circle-fragment-shader.js';
import { circles_vertex_shader_source as circles_vertex_shader_source_webgl2 } from './webgl-2/circle-vertex-shader.js';
import { thick_lines_vertex_shader_source as thick_lines_vertex_shader_source_webgl2 } from './webgl-2/thick-lines-vertex-shader.js';
import { thick_lines_normal_vertex_shader_source as thick_lines_normal_vertex_shader_source_webgl2 } from './webgl-2/thick-lines-normal-vertex-shader.js';
import { triangle_fragment_shader_source as triangle_fragment_shader_source_webgl2, triangle_fragment_shader_source_fast as triangle_fragment_shader_source_fast_webgl2 } from './webgl-2/triangle-fragment-shader.js';
import { fxaa_shader_source as fxaa_shader_source_webgl2 } from './webgl-2/fxaa.js';
import { fxaa_shader_source as fxaa_shader_source_webgl1 } from './webgl-1/fxaa.js';
import { triangle_vertex_shader_source as triangle_vertex_shader_source_webgl2 } from './webgl-2/triangle-vertex-shader.js';
import { twod_fragment_shader_source as twod_fragment_shader_source_webgl2 } from './webgl-2/twodshapes-fragment-shader.js';
import { twod_vertex_shader_source as twod_vertex_shader_source_webgl2 } from './webgl-2/twodshapes-vertex-shader.js';
import { triangle_instanced_vertex_shader_source as triangle_instanced_vertex_shader_source_webgl2 } from './webgl-2/triangle-instanced-vertex-shader.js';
import { triangle_gbuffer_fragment_shader_source as triangle_gbuffer_fragment_shader_source_webgl2 } from './webgl-2/triangle-gbuffer-fragment-shader.js';
import { triangle_gbuffer_vertex_shader_source as triangle_gbuffer_vertex_shader_source_webgl2 } from './webgl-2/triangle-gbuffer-vertex-shader.js';
import { triangle_instanced_gbuffer_vertex_shader_source as triangle_instanced_gbuffer_vertex_shader_source_webgl2 } from './webgl-2/triangle-instanced-gbuffer-vertex-shader.js';
import { twod_gbuffer_vertex_shader_source as twod_gbuffer_vertex_shader_source_webgl2 } from './webgl-2/twodshapes-gbuffer-vertex-shader.js';
import { perfect_sphere_gbuffer_fragment_shader_source as perfect_sphere_gbuffer_fragment_shader_source_webgl2 } from './webgl-2/perfect-sphere-gbuffer-fragment-shader.js';
import { thick_lines_normal_gbuffer_vertex_shader_source as thick_lines_normal_gbuffer_vertex_shader_source_webgl2 } from './webgl-2/thick-lines-normal-gbuffer-vertex-shader.js';
import { triangle_texture_vertex_shader_source as triangle_texture_vertex_shader_source } from './webgl-2/triangle-texture-vertex-shader.js';
import { triangle_texture_fragment_shader_source as triangle_texture_fragment_shader_source } from './webgl-2/triangle-texture-fragment-shader.js';
//WebGL1 shaders
import { depth_peel_accum_vertex_shader_source as depth_peel_accum_vertex_shader_source_webgl1 } from './webgl-1/depth-peel-accum-vertex-shader.js';
import { depth_peel_accum_fragment_shader_source as depth_peel_accum_fragment_shader_source_webgl1 } from './webgl-1/depth-peel-accum-fragment-shader.js';
import { blur_vertex_shader_source as blur_vertex_shader_source_webgl1 } from './webgl-1/blur-vertex-shader.js';
import { ssao_fragment_shader_source as ssao_fragment_shader_source_webgl1 } from './webgl-1/ssao-fragment-shader.js';
import { edge_detect_fragment_shader_source as edge_detect_fragment_shader_source_webgl1 } from './webgl-1/edge-detect-fragment-shader.js';
import { blur_x_fragment_shader_source as blur_x_fragment_shader_source_webgl1 } from './webgl-1/blur_x-fragment-shader.js';
import { blur_y_fragment_shader_source as blur_y_fragment_shader_source_webgl1 } from './webgl-1/blur_y-fragment-shader.js';
import { lines_fragment_shader_source as lines_fragment_shader_source_webgl1 } from './webgl-1/lines-fragment-shader.js';
import { text_instanced_vertex_shader_source as text_instanced_vertex_shader_source_webgl1 } from './webgl-1/text-vertex-shader.js';
import { lines_vertex_shader_source as lines_vertex_shader_source_webgl1 } from './webgl-1/lines-vertex-shader.js';
import { perfect_sphere_fragment_shader_source as perfect_sphere_fragment_shader_source_webgl1 } from './webgl-1/perfect-sphere-fragment-shader.js';
import { pointspheres_fragment_shader_source as pointspheres_fragment_shader_source_webgl1 } from './webgl-1/pointspheres-fragment-shader.js';
import { pointspheres_vertex_shader_source as pointspheres_vertex_shader_source_webgl1 } from './webgl-1/pointspheres-vertex-shader.js';
import { render_framebuffer_fragment_shader_source as render_framebuffer_fragment_shader_source_webgl1 } from './webgl-1/render-framebuffer-fragment-shader.js';
import { shadow_depth_twod_vertex_shader_source as shadow_depth_twod_vertex_shader_source_webgl1 } from './webgl-1/shadow-depth-twodshapes-vertex-shader.js';
import { shadow_depth_perfect_sphere_fragment_shader_source as shadow_depth_perfect_sphere_fragment_shader_source_webgl1 } from './webgl-1/shadow-depth-perfect-sphere-fragment-shader.js';
import { shadow_fragment_shader_source as shadow_fragment_shader_source_webgl1 } from './webgl-1/shadow-depth-fragment-shader.js';
import { shadow_vertex_shader_source as shadow_vertex_shader_source_webgl1 } from './webgl-1/shadow-depth-vertex-shader.js';
import { shadow_instanced_vertex_shader_source as shadow_instanced_vertex_shader_source_webgl1 } from './webgl-1/shadow-depth-instanced-vertex-shader.js';
import { text_fragment_shader_source as text_fragment_shader_source_webgl1 } from './webgl-1/text-fragment-shader.js';
import { circles_fragment_shader_source as circles_fragment_shader_source_webgl1 } from './webgl-1/circle-fragment-shader.js';
import { circles_vertex_shader_source as circles_vertex_shader_source_webgl1 } from './webgl-1/circle-vertex-shader.js';
import { thick_lines_vertex_shader_source as thick_lines_vertex_shader_source_webgl1 } from './webgl-1/thick-lines-vertex-shader.js';
import { thick_lines_normal_vertex_shader_source as thick_lines_normal_vertex_shader_source_webgl1 } from './webgl-1/thick-lines-normal-vertex-shader.js';
import { triangle_fragment_shader_source as triangle_fragment_shader_source_webgl1 } from './webgl-1/triangle-fragment-shader.js';
import { triangle_vertex_shader_source as triangle_vertex_shader_source_webgl1 } from './webgl-1/triangle-vertex-shader.js';
import { twod_fragment_shader_source as twod_fragment_shader_source_webgl1 } from './webgl-1/twodshapes-fragment-shader.js';
import { twod_vertex_shader_source as twod_vertex_shader_source_webgl1 } from './webgl-1/twodshapes-vertex-shader.js';
import { triangle_instanced_vertex_shader_source as triangle_instanced_vertex_shader_source_webgl1 } from './webgl-1/triangle-instanced-vertex-shader.js';
import { triangle_gbuffer_fragment_shader_source as triangle_gbuffer_fragment_shader_source_webgl1 } from './webgl-1/triangle-gbuffer-fragment-shader.js';
import { triangle_gbuffer_vertex_shader_source as triangle_gbuffer_vertex_shader_source_webgl1 } from './webgl-1/triangle-gbuffer-vertex-shader.js';
import { triangle_instanced_gbuffer_vertex_shader_source as triangle_instanced_gbuffer_vertex_shader_source_webgl1 } from './webgl-1/triangle-instanced-gbuffer-vertex-shader.js';
import { twod_gbuffer_vertex_shader_source as twod_gbuffer_vertex_shader_source_webgl1 } from './webgl-1/twodshapes-gbuffer-vertex-shader.js';
import { perfect_sphere_gbuffer_fragment_shader_source as perfect_sphere_gbuffer_fragment_shader_source_webgl1 } from './webgl-1/perfect-sphere-gbuffer-fragment-shader.js';
import { thick_lines_normal_gbuffer_vertex_shader_source as thick_lines_normal_gbuffer_vertex_shader_source_webgl1 } from './webgl-1/thick-lines-normal-gbuffer-vertex-shader.js';
import { DistanceBetweenPointAndLine, DistanceBetweenLineAndPolyline, DihedralAngle, NormalizeVec3, vec3Cross, vec3Add, vec3Subtract, vec3Create  } from './mgMaths.js';
import { quatToMat4, quat4Inverse } from './quatToMat4.js';
import { TextCanvasTexture } from './textCanvasTexture'
import { DisplayBuffer } from './displayBuffer'
import { buildBuffers, appendOtherData } from './buildBuffers'
import { Camera } from './mgWebGLParts/camera'
import type { CameraController, CameraState, CameraTarget, MoveResult, Transition } from './cameraController'
import { type StoreSlab, clipOffsets, fogOffsets, isEchoOf, slabDifference, slabFromCamera, storeSlabFromCamera } from './slab'
import { MAX_SHADOW_SOFTNESS, type ShadowMapRegion } from './shadowFrustum'
import { setupStereoTransformations, setupMultiWayTransformations, setupThreeWayTransformations } from './mgWebGLParts/viewTransforms'
import { createEdgeDetectFramebufferBuffer, createGBuffers, createSSAOFramebufferBuffer, createSimpleBlurOffScreeenBuffers, recreateDepthPeelBuffers, recreateOffScreeenBuffers, ensureOffScreeenBuffers, initTextureFramebuffer, deleteTextureFramebuffer } from './mgWebGLParts/framebuffers'
import { makeCircleCanvas, makeTextCanvas } from './mgWebGLParts/canvasTextures'
import { makeBlurBuffers, initializeSSAOBuffers, bindSSAOBuffers } from './mgWebGLParts/postProcessUniformBuffers'
import { renderStatsText } from './mgWebGLParts/renderStats'
import { doRightClick, doClick, doHover, doWheel, doMouseUpMeasure, doMouseDownMeasure, doMouseMoveMeasure, doMouseUp, doMiddleClick, doDoubleClick, doMouseMove, doMouseDown, handleKeyUp, handleKeyDown } from './mgWebGLParts/eventHandlers'
import { doSpinTestFrame, startSpinTest, stopSpinTest, setOrientationAndZoomAnimated, setOrientationAnimated, moveCameraTo, stopPumpingCamera, setViewAnimated, setOriginOrientationAndZoomAnimated, setOriginAndZoomAnimated, setOriginAnimated, setZoomAnimated } from './mgWebGLParts/cameraAnimations'
import { drawTransparent, drawImagesAndText, drawTexturedShapes, drawTextLabels, drawDistancesAndLabels, drawCircles, drawLineMeasures, drawCrosshairs, drawMouseTrack, drawFPSMeter, drawTextOverlays } from './mgWebGLParts/overlays'
import { drawBuffer, drawMaxElementsUInt, setupModelViewTransformMatrixInteractive, drawTransformMatrixInteractive, drawTransformMatrix, drawTransformMatrixInteractivePMV, drawTransformMatrixPMV } from './mgWebGLParts/bufferDraw'
import { drawPeel, drawTriangles, drawScene, applySymmetryMatrix, bindFramebufferDrawBuffers } from './mgWebGLParts/drawCore'
import { pickHalfExtents } from './mgWebGLParts/projection'
import { initInstanceState, initGraphicsContext, attachCanvasListeners, initGraphics } from './mgWebGLParts/lifecycle'
import { getDeviceScale} from './webGLUtils'
import { rayMeshHit, buildMeshIndex } from './rayMesh'
import type { MeshCrossing, MeshHit } from './rayMesh'
import { instanceHits } from './instancePick'
import type { ExactInstances } from './instancePick'
import {getShader, initInstancedShadowShaders, initShadowShaders, initEdgeDetectShader, initSSAOShader, initBlurXShader, initBlurYShader, initSimpleBlurXShader, initSimpleBlurYShader, initRenderFrameBufferShaders, initCirclesShaders, initTextInstancedShaders, initTextBackgroundShaders, initGBufferShadersPerfectSphere, initGBufferShadersInstanced, initGBufferShaders, initShadersDepthPeelAccum, initShadersTextured, initShaders, initShadersInstanced, initGBufferThickLineNormalShaders, initThickLineNormalShaders, initThickLineShaders, initLineShaders, initDepthShadowPerfectSphereShaders, initPerfectSphereShaders, initImageShaders, initTwoDShapesShaders, initPointSpheresShaders } from './mgWebGLShaders'
import { Dispatch, Store } from '@reduxjs/toolkit';
import { Root } from 'react-dom/client';
import { RootState } from '@/store/MoorhenReduxStore';
import type { ExternalRenderer } from './externalRenderer';
import { clearRendererHover } from './hoverReset';
import { DEFAULT_ANAGLYPH_COLOURS, type AnaglyphColours } from './anaglyph';

export function getOffsetRect(elem) {
    const box = elem.getBoundingClientRect();
    const body = document.body;
    const docElem = document.documentElement;

    const scrollTop = window.pageYOffset || docElem.scrollTop || body.scrollTop;
    const scrollLeft = window.pageXOffset || docElem.scrollLeft || body.scrollLeft;
    const clientTop = docElem.clientTop || body.clientTop || 0;
    const clientLeft = docElem.clientLeft || body.clientLeft || 0;
    const top = box.top + scrollTop - clientTop;
    const left = box.left + scrollLeft - clientLeft;
    return { top: Math.round(top), left: Math.round(left) };
}

export function initGL(canvas) {
    let gl;
    gl = canvas.getContext("webgl2", {stencil: true});
    let WEBGL2 = true;
    if (!gl) {
        gl = canvas.getContext("webgl", {stencil: true});
        WEBGL2 = false;
    }
    if (!gl) {
        alert("Could not initialise WebGL, sorry... Make sure harware acceleration is enabled in your browser settings.");
    }
    gl.viewportWidth = canvas.width;
    gl.viewportHeight = canvas.height;

    if(WEBGL2){
        console.log("Max texture size:",gl.getParameter(gl.MAX_TEXTURE_SIZE))
        console.log("Max cube map texture size:",gl.getParameter(gl.MAX_CUBE_MAP_TEXTURE_SIZE))
        console.log("Max renderbuffer size:",gl.getParameter(gl.MAX_RENDERBUFFER_SIZE))
        console.log("Max viewport size:",gl.getParameter(gl.MAX_VIEWPORT_DIMS))
        console.log("Max vertex attribs:",gl.getParameter(gl.MAX_VERTEX_ATTRIBS))
        console.log("Max varying vectors:",gl.getParameter(gl.MAX_VARYING_VECTORS))
        console.log("Max vertex uniform vectors:",gl.getParameter(gl.MAX_VERTEX_UNIFORM_VECTORS))
        console.log("Max fragment uniform vectors:",gl.getParameter(gl.MAX_FRAGMENT_UNIFORM_VECTORS))
        console.log("Max texture image units:",gl.getParameter(gl.MAX_TEXTURE_IMAGE_UNITS))
        console.log("Max vertex texture image units:",gl.getParameter(gl.MAX_VERTEX_TEXTURE_IMAGE_UNITS))
        console.log("Max combined texture image units:",gl.getParameter(gl.MAX_COMBINED_TEXTURE_IMAGE_UNITS))
        console.log("MAX_ELEMENTS_INDICES:",gl.getParameter(gl.MAX_ELEMENTS_INDICES))
        console.log("MAX_ELEMENT_INDEX:",gl.getParameter(gl.MAX_ELEMENT_INDEX))
        console.log("MAX_VERTEX_ATTRIBS:",gl.getParameter(gl.MAX_VERTEX_ATTRIBS))
    }
    return {gl:gl,WEBGL2:WEBGL2};
}

export class MGWebGL extends React.Component implements webGL.MGWebGL {

        //Props
        declare props: webGL.MGWebGLPropsInterface;

        //Other stuff
        store: Store<RootState>;
        dispatch: Dispatch<any>;

        // Core view state lives in a Camera collaborator, which is now a facade over a
        // CameraController. The accessors below present the same `myQuat` / `zoom` / `origin` /
        // `fogClipOffset` interface that internal code and external consumers (glRef.current.*)
        // already use. Getters return the LIVE objects so in-place mutation (e.g.
        // quat4.multiply(this.myQuat, this.myQuat, …)) keeps working unchanged.
        private _camera: Camera = new Camera();
        /**
         * Whether objects can be faded in and out.
         *
         * The fade is a shader uniform, and only the WebGL2 shaders declare it - so on a WebGL1
         * context an object stays solid however its opacity is animated. Asked rather than
         * inferred, so a movie's UI can say that plainly instead of appearing to work.
         */
        get supportsObjectFading(): boolean { return this.WEBGL2 === true; }

        /** The camera controller. Nothing drives it yet; see mgWebGLParts/camera.ts. */
        get cameraController(): CameraController { return this._camera.controller; }
        get myQuat(): quat4 { return this._camera.quat; }
        set myQuat(q: quat4) { this._camera.quat = q; }
        get zoom(): number { return this._camera.zoom; }
        set zoom(z: number) { this._camera.zoom = z; }
        get origin(): [number, number, number] { return this._camera.origin; }
        set origin(o: [number, number, number]) { this._camera.origin = o; }
        get fogClipOffset(): number { return this._camera.fogClipOffset; }
        set fogClipOffset(v: number) { this._camera.fogClipOffset = v; }
        draggableMolecule: moorhen.Molecule
        activeMolecule: moorhen.Molecule
        specularPower: number;
        atomLabelDepthMode: boolean;
        clipCapPerfectSpheres: boolean;
        useOffScreenBuffers: boolean;
        /**
         * Another renderer drawing the main view in WebGL's place (the WebGPU main view), offered
         * each frame first; null while WebGL draws everything. See externalRenderer.ts.
         */
        externalRenderer: ExternalRenderer | null;
        blurSize: number;
        /** Depth-peel layers; see setDepthPeelLayers. */
        depthPeelLayers: number;
        /**
         * Whether the opaque scene is drawn once into peel layer 0 instead of into every layer.
         *
         * A switch rather than simply the new behaviour, because the two paths should produce
         * the same picture and the only way to be sure of that is to look at them side by side.
         */
        peelOpaqueSeparately: boolean;
        /**
         * What the current peel layer accepts: true for transparent buffers, false for opaque,
         * null when not peeling and everything is drawn as usual.
         */
        peelTransparentOnly: boolean | null;
        blurDepth:number;
        gl_fog_start: null | number;
        doDrawClickedAtomLines: boolean;
        gl_clipPlane0: null | Float32Array;
        gl_clipPlane1: null | Float32Array;
        gl_fog_end: number;
        light_colours_specular: Float32Array;
        light_colours_diffuse: Float32Array;
        light_positions: Float32Array;
        light_colours_ambient: Float32Array;
        background_colour: [number, number, number, number];
        drawEnvBOcc: boolean;
        environmentAtoms: {atom:webGL.clickAtom,label:string}[][];
        labelledAtoms: webGL.clickAtom[][];
        measuredAtoms: webGL.clickAtom[][];
        pixel_data: Uint8Array;
        screenshotBuffersReady: boolean;
        save_pixel_data: boolean;
        renderToTexture: boolean;
        transparentScreenshotBackground: boolean;
        /** The canvas cleared see-through, for 2D objects drawn behind the scene. Set each frame. */
        transparentLiveBackground: boolean;
        /** Set by GLrender round drawTriangles: solid draws replace rather than blend (setTriangleFragmentUniforms). */
        fadeReplaceSolid: boolean;
        showShortCutHelp: string[];
        WEBGL2: boolean;
        currentlyDraggedAtom: null | {atom: moorhen.AtomInfo; buffer: DisplayBuffer};
        canvas: HTMLCanvasElement;
        rttFramebuffer: webGL.MGWebGLFrameBuffer;
        doPerspectiveProjection: boolean;
        labelsTextCanvasTexture: TextCanvasTexture;
        annotationsInSceneTextCanvasTexture: TextCanvasTexture;
        annotationsOnTopTextCanvasTexture: TextCanvasTexture;
        texturedShapes: any[];
        circleTex: WebGLTexture;
        clipChangedEvent: Event;
        context2d: CanvasRenderingContext2D;
        doShadow: boolean;
        doSSAO: boolean;
        doEdgeDetect: boolean;
        depthThreshold: number;
        normalThreshold: number;
        scaleDepth: number;
        scaleNormal: number;
        occludeDiffuse: boolean;
        /** Penumbra radius of soft shadows, in angstrom. 0 is a hard edge. */
        shadowSoftness: number;
        /** Where the last shadow pass drew in the map, and the filter radius that goes with it. */
        shadowRegion: ShadowMapRegion | null;
        doPeel: boolean;
        doShadowDepthDebug: boolean;
        doSpin: boolean;
        doMultiView: boolean;
        multiViewRowsColumns: number[];
        specifyMultiViewRowsColumns: boolean;
        threeWayViewOrder: string;
        doThreeWayView: boolean;
        doSideBySideStereo: boolean;
        doCrossEyedStereo: boolean;
        doAnaglyphStereo: boolean;
        doneEvents: boolean;
        destroyTouchGestures?: () => void;
        fpsText: string;
        measurePointsArray: any[];
        mspfArray: number[];
        renderStatsText: string;
        ssaoRadius: number;
        ssaoBias: number;
        radius: number;
        reContourMapOnlyOnMouseUp: boolean;
        showAxes: boolean;
        showCrosshairs: boolean;
        showScaleBar: boolean;
        showFPS: boolean;
        declare state:  {width: number, height: number, hover_point: number, hoveridx: number, hoverIndices: number[] };
        displayBuffers: any[];
        gl:  any;
        canvasRef: any;
        animating: boolean;
        /**
         * The outstanding requestAnimationFrame of the camera pump, or null when nothing is moving.
         * Held so that overlapping requests do not pump the scene at twice the frame rate.
         */
        cameraPumpHandle: number | null;
        /** The once-a-second frame-stats timer, cleared on unmount so it stops holding the viewer alive. */
        statsIntervalHandle: ReturnType<typeof setInterval> | null;
        /**
         * Releases the GL context shortly after an unmount, unless the viewer is mounted again first.
         * React's StrictMode unmounts and remounts every component once in development, on the same
         * canvas, and a context lost there cannot be had back: getContext returns the lost one.
         */
        releaseContextHandle: ReturnType<typeof setTimeout> | null;
        /**
         * The outstanding requestAnimationFrame of requestDrawScene, or null when no draw is queued.
         */
        drawRequestHandle: number | null = null;
        /**
         * The timeout of a throttled requestDrawScene waiting for its turn, or null.
         */
        drawThrottleHandle: ReturnType<typeof setTimeout> | null = null;
        /**
         * When requestDrawScene last drew (performance.now()), for the throttle.
         */
        lastRequestedDraw: number = 0;
        /**
         * The time, in seconds, the camera is advanced to on the next draw. Null means wall clock.
         *
         * A movie export sets it to i/fps before asking for each frame, so every frame is kept and
         * the output runs at its authored speed however long rendering took. Nothing else sets it.
         */
        cameraTime: number | null;
        /** Detaches the store echo on unmount. */
        unsubscribeCamera: (() => void) | null;
        /** The slab echoSlabToStore last told the store (isOwnSlabEcho) */
        lastEchoedSlab: StoreSlab | null;
        doDepthPeelPass: boolean;
        environmentRadius: number;
        edgeDetectFramebufferSize : number;
        ssaoFramebufferSize : number;
        gBuffersFramebufferSize : number;
        doRedraw: boolean;
        circleCanvasInitialized: boolean;
        textCanvasInitialized: boolean;
        gl_cursorPos: Float32Array;
        textCtx: CanvasRenderingContext2D;
        circleCtx: CanvasRenderingContext2D;
        atom_span: number;
    /**
     * How far back the shadow camera's eye was put, in angstrom.
     *
     * Kept apart from atom_span because the two stopped being the same thing when the shadow
     * frustum was fitted to the view: the eye now sits at whatever distance clears the casters,
     * not at the structure's diagonal. setMatrixUniforms needs this one, not that one.
     */
    shadowEyeDistance: number;
        axesColourBuffer: WebGLBuffer;
        axesIndexBuffer: WebGLBuffer;
        axesNormalBuffer: WebGLBuffer;
        axesPositionBuffer: WebGLBuffer;
        axesTextColourBuffer: WebGLBuffer;
        axesTextIndexesBuffer: WebGLBuffer;
        axesTextNormalBuffer: WebGLBuffer;
        axesTextPositionBuffer: WebGLBuffer;
        axesTextTexCoordBuffer: WebGLBuffer;
        backColour: string | number[];
        blurXTexture: WebGLTexture;
        blurYTexture: WebGLTexture;
        simpleBlurXTexture: WebGLTexture;
        simpleBlurYTexture: WebGLTexture;
        calculatingShadowMap: boolean;
        cancelMouseTrack: boolean;
        diskBuffer: DisplayBuffer;
        diskVertices: number[];
        dx: number;
        dy: number;
        fogChangedEvent: Event;
        framebufferDrawBuffersReady: boolean;
        framebufferDrawIndexesBuffer: WebGLBuffer;
        framebufferDrawPositionBuffer: WebGLBuffer;
        framebufferDrawTexCoordBuffer: WebGLBuffer;
        glTextFont: string;
        gl_clipPlane2: Float32Array;
        gl_clipPlane3: Float32Array;
        gl_clipPlane4: Float32Array;
        gl_clipPlane5: Float32Array;
        gl_clipPlane6: Float32Array;
        gl_clipPlane7: Float32Array;
        gl_nClipPlanes: number;
        hitchometerColourBuffer: WebGLBuffer;
        hitchometerIndexBuffer: WebGLBuffer;
        hitchometerNormalBuffer: WebGLBuffer;
        hitchometerPositionBuffer: WebGLBuffer;
        doOrderIndependentTransparency: boolean;
        imageVertices: number[];
        init_x: number;
        init_y: number;
        mapLineWidth: number;
        measureCylinderBuffers: DisplayBuffer[];
        measureTextCanvasTexture: TextCanvasTexture;
        measureText2DCanvasTexture: TextCanvasTexture;
        mouseDown: boolean;
        measureHit: any;
        imageBuffer: DisplayBuffer;
        measureButton: number;
        measureDownPos: any;
        mouseDown_x: number;
        mouseDown_y: number;
        mouseDownedAt: number;
        mouseMoved: boolean;
        mouseTrackColourBuffer: WebGLBuffer;
        mouseTrackIndexBuffer: WebGLBuffer;
        mouseTrackNormalBuffer: WebGLBuffer;
        mouseTrackPoints: number[][];
        mouseTrackPositionBuffer: WebGLBuffer;
        moveFactor: number;
        pointsArray: number[];
        mvInvMatrix: Float32Array;
        mvMatrix: Float32Array;
        nAnimationFrames: number;
        nFrames: number;
        nPrevFrames: number;
        offScreenDepthTexture: WebGLTexture;
        offScreenFramebuffer: webGL.MGWebGLFrameBuffer;
        depthPeelFramebuffers: webGL.MGWebGLFrameBuffer[];
        depthPeelColorTextures: WebGLTexture[];
        depthPeelDepthTextures: WebGLTexture[];
        ssaoFramebuffer: webGL.MGWebGLFrameBuffer;
        edgeDetectFramebuffer: webGL.MGWebGLFrameBuffer;
        gFramebuffer: webGL.MGWebGLFrameBuffer;
        gBufferRenderbufferNormal: WebGLRenderbuffer;
        gBufferRenderbufferPosition: WebGLRenderbuffer;
        gBufferPositionTexture: WebGLTexture;
        gBufferDepthTexture: WebGLTexture;
        gBufferNormalTexture: WebGLTexture;
        ssaoTexture: WebGLTexture;
        edgeDetectTexture: WebGLTexture;
        offScreenFramebufferBlurX: webGL.MGWebGLFrameBuffer;
        offScreenFramebufferBlurY: webGL.MGWebGLFrameBuffer;
        offScreenFramebufferSimpleBlurX: webGL.MGWebGLFrameBuffer;
        offScreenFramebufferSimpleBlurY: webGL.MGWebGLFrameBuffer;
        offScreenFramebufferColor: webGL.MGWebGLFrameBuffer;
        offScreenReady: boolean;
        offScreenRenderbufferColor: WebGLRenderbuffer;
        offScreenRenderbufferDepth: WebGLRenderbuffer;
        depthPeelRenderbufferColor: WebGLRenderbuffer[];
        depthPeelRenderbufferDepth: WebGLRenderbuffer[];
        /** The multisampled buffer the opaque peel layer is drawn into; see ensureDepthPeelResolveBuffer. */
        depthPeelMSAAFramebuffer: webGL.MGWebGLFrameBuffer | null;
        depthPeelMSAAColor: WebGLRenderbuffer | null;
        depthPeelMSAADepth: WebGLRenderbuffer | null;
        depthPeelMSAASamples: number;
        depthPeelMSAASupported: number[] | null;
        depthPeelMSAAFailed: string | null;
        offScreenTexture: WebGLTexture;
        pMatrix: Float32Array;
        pmvMatrix: Float32Array;
        prevTime: number;
        ready: boolean;
        rttFramebufferColor: webGL.MGWebGLFrameBuffer;
        rttFramebufferDepth: webGL.MGWebGLFrameBuffer;
        rttTexture: WebGLTexture;
        rttDepthTexture: WebGLTexture;
        rttTextureDepth: WebGLTexture;
        /** Kept so they can be freed when the render-to-texture buffers are rebuilt at a new size. */
        rttRenderbuffers: WebGLRenderbuffer[];
        screenZ: number;
        shaderProgramTextured: webGL.MGWebGLTextureQuadShader;
        shaderProgramDepthPeelAccum: webGL.MGWebGLShaderDepthPeelAccum;
        /**
         * The triangle program currently in use: one of the two variants below.
         *
         * Swapped once per frame in drawScene rather than at each of the three dozen places
         * that reach for it, because the choice is a property of the whole pass - the
         * projection mode and whether depth peeling is running - and never varies within one.
         */
        shaderProgram: webGL.ShaderTriangles;
        /** With the clip and peel discards. Correct under any projection. */
        shaderProgramClip: webGL.ShaderTriangles;
        /** Without them. Only valid when the projection itself clips the slab. */
        shaderProgramFast: webGL.ShaderTriangles;
        shaderProgramGBuffers: webGL.ShaderGBuffersTriangles;
        shaderProgramGBuffersInstanced: webGL.ShaderGBuffersTrianglesInstanced;
        shaderProgramGBuffersPerfectSpheres: webGL.ShaderGBuffersPerfectSpheres;
        shaderProgramGBuffersThickLinesNormal: webGL.ShaderGBuffersThickLinesNormal;
        shaderProgramSSAO: webGL.ShaderSSAO;
        shaderProgramEdgeDetect: webGL.ShaderEdgeDetect;
        shaderProgramBlurX: webGL.ShaderBlurX;
        shaderProgramBlurY: webGL.ShaderBlurY;
        shaderProgramSimpleBlurX: webGL.ShaderSimpleBlurX;
        shaderProgramSimpleBlurY: webGL.ShaderSimpleBlurY;
        shaderProgramCircles: webGL.ShaderCircles;
        shaderProgramImages: webGL.ShaderImages;
        shaderProgramInstanced: webGL.ShaderTrianglesInstanced;
        shaderProgramInstancedClip: webGL.ShaderTrianglesInstanced;
        shaderProgramInstancedFast: webGL.ShaderTrianglesInstanced;
        shaderProgramInstancedShadow: webGL.ShaderTrianglesInstanced;
        shaderProgramLines: webGL.MGWebGLShader;
        shaderProgramPerfectSpheres: webGL.ShaderPerfectSpheres;
        shaderProgramPointSpheres: webGL.ShaderPointSpheres;
        shaderProgramPointSpheresShadow: webGL.ShaderPointSpheres;
        shaderProgramRenderFrameBuffer: webGL.ShaderFrameBuffer;
        shaderProgramShadow: webGL.MGWebGLShader;
        shaderProgramTextBackground: webGL.ShaderTextBackground;
        shaderProgramTextInstanced: webGL.ShaderTextInstanced;
        shaderProgramThickLines: webGL.ShaderThickLines;
        shaderProgramThickLinesNormal: webGL.ShaderThickLinesNormal;
        shaderProgramThickLinesNormalClip: webGL.ShaderThickLinesNormal;
        shaderProgramThickLinesNormalFast: webGL.ShaderThickLinesNormal;
        shaderProgramTwoDShapes: webGL.ShaderTwodShapes;
        shaderDepthShadowProgramPerfectSpheres: webGL.ShaderPerfectSpheres;
        shinyBack: boolean;
        sphereBuffer: DisplayBuffer;
        textHeightScaling: number;
        textTex: WebGLTexture;
        ssaoNoiseTexture: WebGLTexture;
        blurUBOBuffer: WebGLBuffer;
        ssaoKernelBuffer: WebGLBuffer;
        ssaoKernel: number[];
        trackMouse: boolean;
        extraFontCtxs: webGL.Dictionary<HTMLCanvasElement>;
        mouseDownButton: number;
        keysDown: webGL.Dictionary<number>;
        textLegends: any;
        textureMatrix: mat4;
        depth_texture: any;
        frag_depth_ext: any;
        drawBuffersExt: any;
        instanced_ext: any;
        ext: any;
        newTextLabels: any;
        axesTexture: any;
        drawingGBuffers: boolean;
        max_elements_indices: number;
        hoverSize: number;
        currentViewport: number[];
        currentAnaglyphColor: number[];
        /** Anaglyph stereo's colours, left eye first (anaglyph.ts; sceneSettings.anaglyphColours). */
        anaglyphColours: AnaglyphColours;
        threeWayViewports: number[][];
        stereoViewports: number[][];
        threeWayQuats: quat4[];
        stereoQuats: quat4[];
        multiWayViewports: number[][];
        multiViewOrigins: number[][];
        multiWayQuats: quat4[];
        multiWayRatio: number;
        currentMultiViewGroup: number;
        hoverBuffer: WebGLBuffer;

    setupStereoTransformations() : void {
        setupStereoTransformations(this)
    }

    /**
     * The canvas showing the view: another renderer's while it draws it (externalRenderer.ts), else
     * WebGL's. Movie export, screen recording and keyframe thumbnails take their pictures from this.
     * Input and sizing stay with WebGL's canvas, this.canvasRef.
     */
    getCanvasRef() : React.RefObject<HTMLCanvasElement>{
        const external = this.externalRenderer;
        if (external?.isShowing()) return { current: external.canvas };
        return this.canvasRef
    }

    getPixelData(doTransparentBackground=false) : Uint8Array {

        let pixels: Uint8Array = null

        if(this.isWebGL2()){
            this.setDoTransparentScreenshotBackground(doTransparentBackground)
            this.renderToTexture = true;
            this.drawScene();
            pixels = this.pixel_data;
            this.renderToTexture = false;
        } else {
            this.save_pixel_data = true;
            this.drawScene();
            pixels = this.pixel_data;
            this.save_pixel_data = false;
        }

        this.drawScene();

        return pixels
    }

    setupMultiWayTransformations(nmols:number) : {rows:number,cols:number} {
        return setupMultiWayTransformations(this, nmols)
    }

    setupThreeWayTransformations() : void {
        setupThreeWayTransformations(this)
    }

    /**
     * Render at a given size without changing how large the canvas looks on the page.
     *
     * A canvas has two sizes: the CSS box it occupies, and the drawing buffer WebGL actually
     * renders into. resize() ties them together, because for normal use they should agree. A movie
     * wants them apart: the output resolution should not depend on how the user happened to arrange
     * their browser, but the window should stay where it is while the export runs.
     *
     * Everything else follows from the buffer size by itself - the projection takes its aspect from
     * gl.viewportWidth/Height, so the frame is composed for the output rather than cropped or
     * stretched to it, and frames can be captured straight off the canvas with no read back.
     *
     * While this is in effect the canvas on screen shows the movie's shape squeezed into the
     * window's box, which looks distorted. That is the browser scaling the buffer into the CSS box,
     * not a fault in the frames.
     */
    setDrawingBufferSize(width: number, height: number) : void {
        this.canvas.width = Math.floor(width);
        this.canvas.height = Math.floor(height);

        // Deliberately not this.canvas.style: that is what keeps the page layout still.
        this.dispatch(setCanvasSize([this.canvas.width,this.canvas.height]))
        this.gl.viewportWidth = this.canvas.width;
        this.gl.viewportHeight = this.canvas.height;

        this.setupThreeWayTransformations()
        this.setupStereoTransformations()
        this.multiWayViewports = []

        if(this.useOffScreenBuffers&&this.WEBGL2){
            this.recreateOffScreeenBuffers(this.canvas.width,this.canvas.height);
        }
        if(this.edgeDetectFramebuffer){
            this.gl.deleteFramebuffer(this.edgeDetectFramebuffer);
            this.edgeDetectFramebuffer = null;
        }

        this.screenshotBuffersReady = false;
    }

    resize(width: number, height: number) : void {

        const theWidth = width;
        const theHeight = height;

        this.canvas.style.width = Math.floor(theWidth) + "px";
        this.canvas.style.height = Math.floor(theHeight) + "px";
        this.canvas.width = Math.floor(getDeviceScale() * Math.floor(theWidth));
        this.canvas.height = Math.floor(getDeviceScale() * Math.floor(theHeight));

        this.dispatch(setCanvasSize([this.canvas.width,this.canvas.height]))
        this.gl.viewportWidth = this.canvas.width;
        this.gl.viewportHeight = this.canvas.height;

        this.setupThreeWayTransformations()
        this.setupStereoTransformations()
        this.multiWayViewports = []

        if(this.useOffScreenBuffers&&this.WEBGL2){
            this.recreateOffScreeenBuffers(this.canvas.width,this.canvas.height);
        }
        if(this.edgeDetectFramebuffer){
            this.gl.deleteFramebuffer(this.edgeDetectFramebuffer);
            this.edgeDetectFramebuffer = null;

        }

        this.screenshotBuffersReady = false;
    }

    constructor(props : webGL.MGWebGLPropsInterface) {

        super(props);

        this.props = props;
        this.glTextFont = "18px Helvetica";
        this.showFPS = false;
        this.nFrames = 0;
        this.nPrevFrames = 0;
        this.prevTime = performance.now();
        this.fpsText = "";
        this.mspfArray = [];
        this.renderStatsText = "";
        this.externalRenderer = null;
        this.pointsArray = [];
        this.mouseTrackPoints = [];
        this.hoverSize = 0.27;
        this.depthPeelFramebuffers = [];
        this.depthPeelColorTextures = [];
        this.depthPeelDepthTextures = [];
        this.depthPeelRenderbufferDepth = [];
        this.depthPeelRenderbufferColor = [];
        this.depthPeelMSAAFramebuffer = null;
        this.depthPeelMSAAColor = null;
        this.depthPeelMSAADepth = null;
        this.depthPeelMSAASamples = 0;
        this.depthPeelMSAASupported = null;
        this.depthPeelMSAAFailed = null;
        this.currentViewport = [0,0, 400,400];
        this.currentAnaglyphColor = [1.0,0.0,0.0,1.0]
        this.anaglyphColours = DEFAULT_ANAGLYPH_COLOURS
        this.store = props.store;
        this.dispatch = props.dispatch

        // Started in componentDidMount, which is where unmounting's clearing is undone.
        this.statsIntervalHandle = null;
        this.releaseContextHandle = null;

        //Set to false to use WebGL 1
        this.WEBGL2 = false;
        this.state = { width: this.props.width, height: this.props.height,  hover_point: -1, hoveridx: -1, hoverIndices: [] };
        this.animating = false
        this.cameraPumpHandle = null
        this.cameraTime = null
        this.unsubscribeCamera = null
        this.lastEchoedSlab = null
        this.canvasRef = React.createRef();
        this.keysDown = {};
        this.atomLabelDepthMode = false;
        this.showScaleBar = false
        this.showCrosshairs = false
        this.trackMouse = false
        this.showAxes = false;
        this.reContourMapOnlyOnMouseUp = true;
        this.mapLineWidth = 1.0

        if (this.props.reContourMapOnlyOnMouseUp !== null) {
            this.reContourMapOnlyOnMouseUp = this.props.reContourMapOnlyOnMouseUp
        }
        if (this.props.showAxes !== null) {
            this.showAxes = this.props.showAxes
        }
        if (this.props.showScaleBar !== null) {
            this.showScaleBar = this.props.showScaleBar
        }
        if (this.props.showCrosshairs !== null) {
            this.showCrosshairs = this.props.showCrosshairs
        }
        if (this.props.showFPS !== null) {
            this.showFPS = this.props.showFPS
        }
        if (this.props.mapLineWidth !== null) {
            this.mapLineWidth = this.props.mapLineWidth
        }
    }

    render() {
        return <canvas ref={this.canvasRef} height={this.state.width} width={this.state.height} />;
    }

    draw() {
    }

    setSSAORadius(radius) {
        this.ssaoRadius = radius;
    }

    setSSAOBias(bias) {
        this.ssaoBias = bias;
    }

    setBlurSize(blurSize) {
        this.blurSize = blurSize
        this.makeBlurBuffers(blurSize)
    }

    /**
     * How many depth-peel layers transparency is resolved with.
     *
     * The buffers are not rebuilt here. drawPeel asks for the layers it wants on the next frame
     * that needs them, and recreateDepthPeelBuffers reallocates when the count or the size has
     * changed - so a scene with nothing transparent in it pays nothing for a change to this.
     */
    setDepthPeelLayers(layers: number) {
        this.depthPeelLayers = Math.max(1, Math.round(layers))
    }

    makeBlurBuffers(blurSize) {
        makeBlurBuffers(this, blurSize)
    }

    startSpinTest() {
        startSpinTest(this)
    }

    stopSpinTest() {
        stopSpinTest(this)
    }

    doSpinTestFrame() {
        doSpinTestFrame(this)
    }

    setDrawEnvBOcc(drawEnvBOcc) {
        this.drawEnvBOcc = drawEnvBOcc;
        if(!drawEnvBOcc){
            this.environmentAtoms = []
            this.updateLabels()
        }
    }

    setSpinTestState(doSpin) {
        this.doSpin = doSpin;
        if(this.doSpin){
            this.startSpinTest();
        } else {
            this.stopSpinTest();
        }
    }

    setDoTransparentScreenshotBackground(transparentScreenshotBackground) {
        this.transparentScreenshotBackground = transparentScreenshotBackground;
    }

    setDoAnaglyphStereo(doAnaglyphStereo) {
        this.doAnaglyphStereo = doAnaglyphStereo;
    }

    setDoCrossEyedStereo(doCrossEyedStereo) {
        this.doCrossEyedStereo = doCrossEyedStereo;
    }

    setDoSideBySideStereo(doSideBySideStereo:boolean) {
        this.doSideBySideStereo = doSideBySideStereo;
    }

    setDoRestrictDrawElements(elementsIndicesRestrict:boolean) {
        //This setting is now effectively always on. We hardwire max_elements_indices
        this.max_elements_indices = 65535;
    }

    setDoMultiView(doMultiView) {
        this.doMultiView = doMultiView;
    }

    setThreeWayViewOrder(threeWayViewOrder: string){
        this.threeWayViewOrder = threeWayViewOrder
    }

    setSpecifyMultiViewRowsColumns(specifyMultiViewRowsColumns: boolean){
        this.specifyMultiViewRowsColumns = specifyMultiViewRowsColumns
        this.multiWayViewports = []
    }

    setMultiViewRowsColumns(multiViewRowsColumns: number[]){
        this.multiViewRowsColumns = multiViewRowsColumns
        this.multiWayViewports = []
    }

    setDoThreeWayView(doThreeWayView) {
        this.doThreeWayView = doThreeWayView;
    }

    setDoOrderIndependentTransparency(doOrderIndependentTransparency) {
        this.doOrderIndependentTransparency = doOrderIndependentTransparency;
    }

    setShadowsOn(doShadow) {
        this.doShadow = doShadow;
    }

    setSSAOOn(doSSAO) {
        this.doSSAO = doSSAO;
    }

    setEdgeDetectDepthThreshold(depthThreshold:number) {
        this.depthThreshold = depthThreshold;
    }

    setEdgeDetectNormalThreshold(normalThreshold:number) {
        this.normalThreshold = normalThreshold;
    }

    setEdgeDetectDepthScale(depthScale) {
        this.scaleDepth = depthScale;
    }

    setEdgeDetectNormalScale(normalScale) {
        this.scaleNormal = normalScale;
    }

    setEdgeDetectOn(doEdgeDetect) {
        this.doEdgeDetect = doEdgeDetect;
    }

    setOccludeDiffuse(doOccludeDiffuse) {
        this.occludeDiffuse = doOccludeDiffuse;
    }

    setShadowSoftness(shadowSoftness: number) {
        // Clamped here as well as on the slider, so a larger value saved before the limit existed
        // cannot come back in through preferences.
        this.shadowSoftness = Math.min(Math.max(shadowSoftness, 0), MAX_SHADOW_SOFTNESS);
    }

    /**
     * Rebuild the shadow map at whatever size the current quality asks for.
     *
     * The map is allocated with the other render-to-texture buffers rather than per pass, so
     * changing its size means dropping the lot and letting the next render build them again -
     * which is exactly what deleteTextureFramebuffer plus a cleared screenshotBuffersReady does.
     */
    rebuildShadowMap() {
        // Nothing allocated yet - these buffers are built lazily, on the first render that wants
        // them - so there is nothing to free, and whenever that build happens it will read the
        // quality then. Freeing regardless would clear screenshotBuffersReady on a renderer that
        // has not finished starting up.
        if (!this.screenshotBuffersReady) return;
        deleteTextureFramebuffer(this);
    }

    /**
     * Show the shadow map itself instead of the scene.
     *
     * No UI reaches this - it is set from a preference, or from the console - and that is
     * deliberate. It is a debugging view, and an invaluable one: it is what finally localised a
     * shadow bug that three plausible explanations had failed to, by showing that the map was
     * simply empty.
     *
     * The body of this was missing, so the preference and the MoorhenWebMG effect that reads it
     * both ran and did nothing.
     *
     * Shadows have to be on for there to be a map to look at, which drawScene's gate already
     * requires. Switching them on here would be the convenient thing and the wrong one: a
     * debugging view should not quietly change the setting it is there to inspect.
     */
    setShadowDepthDebug(doShadowDebug: boolean) {
        this.doShadowDepthDebug = doShadowDebug;
    }

    componentDidUpdate(oldProps) {
        if (oldProps.width !== this.props.width || oldProps.height !== this.props.height) {
            this.resize(this.props.width, this.props.height)
        }
        if (oldProps.showScaleBar !== this.props.showScaleBar){
            this.showScaleBar = this.props.showScaleBar
            this.drawScene()
        }
        if (oldProps.showCrosshairs !== this.props.showCrosshairs){
            this.showCrosshairs = this.props.showCrosshairs
            this.drawScene()
        }
        if (oldProps.showAxes !== this.props.showAxes){
            this.showAxes = this.props.showAxes
            this.drawScene()
        }
        if (oldProps.showFPS !== this.props.showFPS){
            this.showFPS = this.props.showFPS
            this.drawScene()
        }
        if (oldProps.mapLineWidth !== this.props.mapLineWidth){
            this.mapLineWidth = this.props.mapLineWidth
            this.setOrigin(this.origin, true)
            this.drawScene()
        }
        if (oldProps.reContourMapOnlyOnMouseUp !== this.props.reContourMapOnlyOnMouseUp) {
            this.reContourMapOnlyOnMouseUp = this.props.reContourMapOnlyOnMouseUp
        }
    }

    lerp(a, b, f) {
        return a + f * (b - a);
    }

    initializeSSAOBuffers() {
        initializeSSAOBuffers(this)
    }

    bindSSAOBuffers() {
        bindSSAOBuffers(this)
    }

    /**
     * Move the eye towards or away from the view centre.
     *
     * Both sides of this merge fix the same bug, and the other side's diagnosis was exactly right:
     * clip and fog were stored as absolute distances from the eye, so moving the eye left them
     * behind and sliced the molecule open. It compensated by shifting the clip planes by however
     * far the eye had moved - clipPlanesAfterEyeMove - which put clip back where it belonged.
     *
     * This side removes the need for the compensation instead. The camera holds all four
     * boundaries as offsets from the view centre, so nothing is left behind when the eye moves and
     * there is nothing to shift: the absolute distances the shaders want are re-derived from those
     * offsets on every frame. It also covers fog, which the shifting fixed only for clip - fog was
     * still absolute, so it still slid 150A forward when the eye went from 250 to 400.
     *
     * clipPlanesAfterEyeMove therefore has nothing left to compensate for and no callers. It is
     * left in projection.ts with its tests rather than deleted here, because removing it is a
     * decision about the other branch's code and not a merge resolution.
     */
    setFogClipOffset(fogClipOffset: number) {
        this.setCameraSlab({ eyeDistance: fogClipOffset })
    }

    /** The once-a-second frame-stats timer, if it is not already running. */
    startStatsInterval() {
        if (this.statsIntervalHandle !== null) return
        this.statsIntervalHandle = setInterval(() => {
            if(!this.gl) return;
            const sum = this.mspfArray.reduce((a, b) => a + b, 0);
            const avg = (sum / this.mspfArray.length) || 0;
            const fps = 1.0/avg * 1000;
            this.fpsText = avg.toFixed(2)+" ms/frame (" + (fps).toFixed(0)+" fps) ["+this.canvas.width+" x "+this.canvas.height+"]";
            // Kept separate rather than appended, because each string becomes one entry in the
            // glyph atlas and one wider than the atlas cannot be laid out.
            this.renderStatsText = this.externalRenderer ? this.externalRenderer.statsText() : renderStatsText();
            }, 1000);
    }

    componentDidMount() {
        // Mounted again on the same canvas (StrictMode, in development): keep its context.
        if (this.releaseContextHandle !== null) {
            clearTimeout(this.releaseContextHandle)
            this.releaseContextHandle = null
        }
        this.startStatsInterval()
        // Startup sequence, split into ordered phases (see mgWebGLParts/lifecycle.ts).
        // Order matters: state defaults, then GL context + view layouts, then the
        // one-time listener wiring, then extensions / shaders / buffers / first draw.
        initInstanceState(this)
        initGraphicsContext(this)
        attachCanvasListeners(this)
        initGraphics(this)
        this.unsubscribeCamera = this._camera.controller.subscribe((_state, arrived) => {
            // The slab is current either way: it is derived from the camera, not a target.
            this.echoSlabToStore()
            // The view only when the camera is somewhere that was asked for. A move cut short
            // leaves it at a point nobody chose, and writing that into the store would overwrite
            // the place the view was being sent to - after which the reconciling effect sees the
            // two agree and has no reason to try again. See CameraController.subscribe.
            if (arrived) this.echoViewToStore()
        })
    }

    componentWillUnmount() {
        // The camera pump holds a requestAnimationFrame that calls drawScene. Left running, it
        // would draw into a torn-down GL context on the next frame.
        stopPumpingCamera(this)
        if (this.drawRequestHandle !== null) cancelAnimationFrame(this.drawRequestHandle)
        this.drawRequestHandle = null
        if (this.drawThrottleHandle !== null) clearTimeout(this.drawThrottleHandle)
        this.drawThrottleHandle = null
        this.unsubscribeCamera?.()
        this.unsubscribeCamera = null
        // Removes the touch recognisers and cancels a pending long-press timer, which would
        // otherwise call doRightClick on an unmounted viewer.
        this.destroyTouchGestures?.()
        this.destroyTouchGestures = undefined
        // The interval's closure holds this viewer, and so its GL context, for the life of the page.
        if (this.statsIntervalHandle !== null) {
            clearInterval(this.statsIntervalHandle)
            this.statsIntervalHandle = null
        }
        // Browsers allow only a handful of live contexts (16 in Chrome) and otherwise free one only
        // at garbage collection, so opening and closing viewers would run into that limit.
        //
        // Not at once, though: StrictMode mounts again straight after this, on the same canvas, and
        // a lost context cannot be got back - every shader would fail to compile. A remount cancels
        // this; a real unmount lets it run.
        const gl = this.gl
        this.releaseContextHandle = setTimeout(() => {
            this.releaseContextHandle = null
            gl?.getExtension("WEBGL_lose_context")?.loseContext()
        }, 0)
    }

    /**
     * Tell the store where the slab ended up.
     *
     * The camera owns the slab now, so the store's copy is an echo kept for the things that read it
     * rather than drive it: the two slider modals, and the session writer. Without this they would
     * describe a slab the renderer stopped using the moment auto-clip re-derived it.
     *
     * It fires when the camera comes to rest, not per frame - a move settles once on arrival, a
     * zoom settles immediately - so there is no React cost during motion.
     *
     * The equality guard is what stops it looping. The store's clip and fog feed two effects in
     * MoorhenWebMG that write straight back here, and converting absolute fog to an offset and back
     * is not always exact to the last bit. Comparing before dispatching means a value that differs
     * only in its last place is left alone rather than chasing itself around the loop.
     *
     * And in one dispatch. Four used to run one after the other, each re-rendering at once: between
     * them MoorhenWebMG's effects saw a half-written slab (a new clip start with the old clip end),
     * wrote it to the camera, which echoed again from inside this one, and this one went on with the
     * values it had read before. When all four change together - a scene switch - that never settled,
     * and React stopped it at its update limit (session-scenes.spec.ts, save and reload).
     */
    echoSlabToStore() {
        const echoed = storeSlabFromCamera(this._camera.controller.state)
        this.lastEchoedSlab = echoed
        const changes: SlabChanges = slabDifference(echoed, this.store.getState().sceneSettings)
        if (Object.keys(changes).length > 0) this.dispatch(setClipAndFog(changes))
    }

    /**
     * Whether the store's clip / fog values are this viewer's own echo (isEchoOf): MoorhenWebMG's
     * slab effects then leave the camera alone.
     */
    isOwnSlabEcho(values: Partial<StoreSlab>): boolean {
        return isEchoOf(values, this.lastEchoedSlab)
    }

    /**
     * Tell the store where the view ended up.
     *
     * The companion to echoSlabToStore, and for the same reason: the camera owns the view, the
     * store keeps a copy, and the copy has to stay current or MoorhenWebMG's reconciling effect
     * will see a disagreement and resolve it the wrong way - easing the camera back to a stale
     * value a moment after something put it somewhere.
     *
     * THIS REPLACES A RULE NOBODY COULD KNOW
     *
     * The copy used to be kept current by individual movers calling onOriginChanged,
     * onZoomChanged and onQuatChanged by hand. Every mover written since had to rediscover that
     * rule by watching the view slide away, and three features found it the hard way. Subscribed
     * here it applies to any way of moving the camera, including ones not yet written.
     *
     * The decision is in viewEcho, so the equality guard that stops the store and the camera
     * chasing each other can be reasoned about and tested without a renderer.
     */
    echoViewToStore() {
        const state = this.store.getState()
        const echo = viewDifference(this._camera.controller.state, {
            origin: state.sceneSettings.origin,
            quat: state.glRef.quat,
            zoom: state.sceneSettings.zoom,
        })
        if (isSilent(echo)) return

        if (echo.origin) this.dispatch(setStoreOrigin(echo.origin))
        if (echo.quat) this.dispatch(setStoreQuat(echo.quat))
        if (echo.zoom !== undefined) this.dispatch(setStoreZoom(echo.zoom))
    }

    initializeShaders() : void {
        let vertexShader;
        let fragmentShader;
        let gBufferVertexShader;
        let gBufferInstancedVertexShader;
        let gBufferFragmentShader;
        let gBufferTwodVertexShader;
        let gBufferThickLineNormalVertexShader;
        let gBufferPerfectSphereFragmentShader;
        let blurVertexShader;
        let ssaoFragmentShader;
        let edgeDetectFragmentShader;
        let blurXFragmentShader;
        let blurYFragmentShader;
        let simpleBlurXFragmentShader;
        let simpleBlurYFragmentShader;
        let lineVertexShader;
        let thickLineVertexShader;
        let thickLineNormalVertexShader;
        let lineFragmentShader;
        let textVertexShader;
        let textVertexShaderInstanced;
        let circlesVertexShader;
        let textFragmentShader;
        let circlesFragmentShader;
        let pointSpheresVertexShader;
        let pointSpheresFragmentShader;
        let twoDShapesFragmentShader;
        let twoDShapesVertexShader;
        let renderFrameBufferFragmentShader;
        let perfectSphereFragmentShader;

        let shadowVertexShader; //Depth pass
        let shadowVertexShaderInstanced; //Depth pass
        let shadowFragmentShader; //Depth pass
        let shadowDepthPerfectSphereFragmentShader; //Depth pass
        let shadowDeptTwoDShapesVertexShader; //Depth pass

        this.doRedraw = false;

        let ssao_fragment_shader_source = ssao_fragment_shader_source_webgl1;
        let edge_detect_fragment_shader_source = edge_detect_fragment_shader_source_webgl1;
        let blur_vertex_shader_source = blur_vertex_shader_source_webgl1;
        let blur_x_fragment_shader_source = blur_x_fragment_shader_source_webgl1;
        //I'm giving up on WebGL1 now ...
        let blur_x_simple_fragment_shader_source = blur_x_fragment_shader_source_webgl1;
        let blur_y_simple_fragment_shader_source = blur_y_fragment_shader_source_webgl1;
        let blur_y_fragment_shader_source = blur_y_fragment_shader_source_webgl1;
        let lines_fragment_shader_source = lines_fragment_shader_source_webgl1;
        let text_instanced_vertex_shader_source = text_instanced_vertex_shader_source_webgl1;
        let lines_vertex_shader_source = lines_vertex_shader_source_webgl1;
        let perfect_sphere_fragment_shader_source = perfect_sphere_fragment_shader_source_webgl1+fxaa_shader_source_webgl1;
        let pointspheres_fragment_shader_source = pointspheres_fragment_shader_source_webgl1;
        let pointspheres_vertex_shader_source = pointspheres_vertex_shader_source_webgl1;
        let render_framebuffer_fragment_shader_source = render_framebuffer_fragment_shader_source_webgl1;
        let shadow_fragment_shader_source = shadow_fragment_shader_source_webgl1;
        let shadow_depth_perfect_sphere_fragment_shader_source = shadow_depth_perfect_sphere_fragment_shader_source_webgl1;
        let shadow_depth_twod_vertex_shader_source = shadow_depth_twod_vertex_shader_source_webgl1;
        let shadow_vertex_shader_source = shadow_vertex_shader_source_webgl1;
        let shadow_instanced_vertex_shader_source = shadow_instanced_vertex_shader_source_webgl1;
        let text_fragment_shader_source = text_fragment_shader_source_webgl1;
        let circles_fragment_shader_source = circles_fragment_shader_source_webgl1;
        let circles_vertex_shader_source = circles_vertex_shader_source_webgl1;
        let thick_lines_vertex_shader_source = thick_lines_vertex_shader_source_webgl1;
        let thick_lines_normal_vertex_shader_source = thick_lines_normal_vertex_shader_source_webgl1;
        let triangle_fragment_shader_source = triangle_fragment_shader_source_webgl1+fxaa_shader_source_webgl1;
        // WebGL1 has no discard-free variant, so the fast program is simply the same program:
        // correct, and no slower than it is today. Only the WebGL2 path below splits them.
        let triangle_fragment_shader_source_fast = triangle_fragment_shader_source;
        let triangle_vertex_shader_source = triangle_vertex_shader_source_webgl1;
        let twod_fragment_shader_source = twod_fragment_shader_source_webgl1;
        let twod_vertex_shader_source = twod_vertex_shader_source_webgl1;
        let triangle_instanced_vertex_shader_source = triangle_instanced_vertex_shader_source_webgl1;
        let triangle_gbuffer_fragment_shader_source = triangle_gbuffer_fragment_shader_source_webgl1;
        let triangle_gbuffer_vertex_shader_source = triangle_gbuffer_vertex_shader_source_webgl1;
        let triangle_instanced_gbuffer_vertex_shader_source = triangle_instanced_gbuffer_vertex_shader_source_webgl1;
        let perfect_sphere_gbuffer_fragment_shader_source = perfect_sphere_gbuffer_fragment_shader_source_webgl1;
        let twod_gbuffer_vertex_shader_source = twod_gbuffer_vertex_shader_source_webgl1;
        let thick_lines_normal_gbuffer_vertex_shader_source = thick_lines_normal_gbuffer_vertex_shader_source_webgl1;
        let depth_peel_accum_vertex_shader_source = depth_peel_accum_vertex_shader_source_webgl1;
        let depth_peel_accum_fragment_shader_source = depth_peel_accum_fragment_shader_source_webgl1;

        if(this.WEBGL2){
            ssao_fragment_shader_source = ssao_fragment_shader_source_webgl2;
            edge_detect_fragment_shader_source = edge_detect_fragment_shader_source_webgl2;
            blur_vertex_shader_source = blur_vertex_shader_source_webgl2;
            blur_x_fragment_shader_source = blur_x_fragment_shader_source_webgl2;
            blur_x_simple_fragment_shader_source = blur_x_simple_fragment_shader_source_webgl2;
            blur_y_simple_fragment_shader_source = blur_y_simple_fragment_shader_source_webgl2;
            blur_y_fragment_shader_source = blur_y_fragment_shader_source_webgl2;
            lines_fragment_shader_source = lines_fragment_shader_source_webgl2;
            text_instanced_vertex_shader_source = text_instanced_vertex_shader_source_webgl2;
            lines_vertex_shader_source = lines_vertex_shader_source_webgl2;
            perfect_sphere_fragment_shader_source = perfect_sphere_fragment_shader_source_webgl2+fxaa_shader_source_webgl2;
            pointspheres_fragment_shader_source = pointspheres_fragment_shader_source_webgl2;
            pointspheres_vertex_shader_source = pointspheres_vertex_shader_source_webgl2;
            render_framebuffer_fragment_shader_source = render_framebuffer_fragment_shader_source_webgl2;
            shadow_fragment_shader_source = shadow_fragment_shader_source_webgl2;
            shadow_depth_perfect_sphere_fragment_shader_source = shadow_depth_perfect_sphere_fragment_shader_source_webgl2;
            shadow_depth_twod_vertex_shader_source = shadow_depth_twod_vertex_shader_source_webgl2;
            shadow_vertex_shader_source = shadow_vertex_shader_source_webgl2;
            shadow_instanced_vertex_shader_source = shadow_instanced_vertex_shader_source_webgl2;
            text_fragment_shader_source = text_fragment_shader_source_webgl2;
            circles_fragment_shader_source = circles_fragment_shader_source_webgl2;
            circles_vertex_shader_source = circles_vertex_shader_source_webgl2;
            thick_lines_vertex_shader_source = thick_lines_vertex_shader_source_webgl2;
            thick_lines_normal_vertex_shader_source = thick_lines_normal_vertex_shader_source_webgl2;
            triangle_fragment_shader_source = triangle_fragment_shader_source_webgl2+fxaa_shader_source_webgl2;
            triangle_fragment_shader_source_fast = triangle_fragment_shader_source_fast_webgl2+fxaa_shader_source_webgl2;
            triangle_vertex_shader_source = triangle_vertex_shader_source_webgl2;
            twod_fragment_shader_source = twod_fragment_shader_source_webgl2;
            twod_vertex_shader_source = twod_vertex_shader_source_webgl2;
            triangle_instanced_vertex_shader_source = triangle_instanced_vertex_shader_source_webgl2;
            triangle_gbuffer_fragment_shader_source = triangle_gbuffer_fragment_shader_source_webgl2;
            triangle_gbuffer_vertex_shader_source = triangle_gbuffer_vertex_shader_source_webgl2;
            triangle_instanced_gbuffer_vertex_shader_source = triangle_instanced_gbuffer_vertex_shader_source_webgl2;
            perfect_sphere_gbuffer_fragment_shader_source = perfect_sphere_gbuffer_fragment_shader_source_webgl2;
            twod_gbuffer_vertex_shader_source = twod_gbuffer_vertex_shader_source_webgl2;
            thick_lines_normal_gbuffer_vertex_shader_source = thick_lines_normal_gbuffer_vertex_shader_source_webgl2;
            depth_peel_accum_vertex_shader_source = depth_peel_accum_vertex_shader_source_webgl2;
            depth_peel_accum_fragment_shader_source = depth_peel_accum_fragment_shader_source_webgl2+fxaa_shader_source_webgl2;
        }

        vertexShader = getShader(this.gl, triangle_vertex_shader_source, "vertex");
        const vertexShaderInstanced = getShader(this.gl, triangle_instanced_vertex_shader_source, "vertex");
        fragmentShader = getShader(this.gl, triangle_fragment_shader_source, "fragment");
        const fragmentShaderFast = getShader(this.gl, triangle_fragment_shader_source_fast, "fragment");
        gBufferFragmentShader = getShader(this.gl, triangle_gbuffer_fragment_shader_source, "fragment");
        gBufferInstancedVertexShader = getShader(this.gl, triangle_instanced_gbuffer_vertex_shader_source, "vertex");
        gBufferTwodVertexShader = getShader(this.gl, twod_gbuffer_vertex_shader_source, "vertex");
        gBufferThickLineNormalVertexShader = getShader(this.gl, thick_lines_normal_gbuffer_vertex_shader_source, "vertex");
        gBufferPerfectSphereFragmentShader = getShader(this.gl, perfect_sphere_gbuffer_fragment_shader_source, "fragment");
        gBufferVertexShader = getShader(this.gl, triangle_gbuffer_vertex_shader_source, "vertex");
        this.shaderProgramGBuffers = initGBufferShaders(gBufferVertexShader, gBufferFragmentShader, this.gl);
        lineVertexShader = getShader(this.gl, lines_vertex_shader_source, "vertex");
        thickLineVertexShader = getShader(this.gl, thick_lines_vertex_shader_source, "vertex");
        thickLineNormalVertexShader = getShader(this.gl, thick_lines_normal_vertex_shader_source, "vertex");
        blurVertexShader = getShader(this.gl, blur_vertex_shader_source, "vertex");
        edgeDetectFragmentShader = getShader(this.gl, edge_detect_fragment_shader_source, "fragment");
        ssaoFragmentShader = getShader(this.gl, ssao_fragment_shader_source, "fragment");
        blurXFragmentShader = getShader(this.gl, blur_x_fragment_shader_source, "fragment");
        blurYFragmentShader = getShader(this.gl, blur_y_fragment_shader_source, "fragment");
        simpleBlurXFragmentShader = getShader(this.gl, blur_x_simple_fragment_shader_source, "fragment");
        simpleBlurYFragmentShader = getShader(this.gl, blur_y_simple_fragment_shader_source, "fragment");
        lineFragmentShader = getShader(this.gl, lines_fragment_shader_source, "fragment");
        textVertexShader = getShader(this.gl, triangle_vertex_shader_source, "vertex");
        textVertexShaderInstanced = getShader(this.gl, text_instanced_vertex_shader_source, "vertex");
        circlesVertexShader = getShader(this.gl, circles_vertex_shader_source, "vertex");
        textFragmentShader = getShader(this.gl, text_fragment_shader_source, "fragment");
        circlesFragmentShader = getShader(this.gl, circles_fragment_shader_source, "fragment");
        pointSpheresVertexShader = getShader(this.gl, pointspheres_vertex_shader_source, "vertex");
        pointSpheresFragmentShader = getShader(this.gl, pointspheres_fragment_shader_source, "fragment");
        twoDShapesVertexShader = getShader(this.gl, twod_vertex_shader_source, "vertex");
        twoDShapesFragmentShader = getShader(this.gl, twod_fragment_shader_source, "fragment");
        renderFrameBufferFragmentShader = getShader(this.gl, render_framebuffer_fragment_shader_source, "fragment");
        if (this.frag_depth_ext) {
            perfectSphereFragmentShader = getShader(this.gl, perfect_sphere_fragment_shader_source, "fragment");
            shadowVertexShader = getShader(this.gl, shadow_vertex_shader_source, "vertex");
            shadowVertexShaderInstanced = getShader(this.gl, shadow_instanced_vertex_shader_source, "vertex");
            shadowFragmentShader = getShader(this.gl, shadow_fragment_shader_source, "fragment");
            this.shaderProgramShadow = initShadowShaders(shadowVertexShader, shadowFragmentShader, this.gl);
            this.shaderProgramInstancedShadow = initInstancedShadowShaders(shadowVertexShaderInstanced, shadowFragmentShader, this.gl);
        }

        this.shaderProgramRenderFrameBuffer = initRenderFrameBufferShaders(blurVertexShader, renderFrameBufferFragmentShader, this.gl);
        this.shaderProgramLines = initLineShaders(lineVertexShader, lineFragmentShader, this.gl);
        this.shaderProgramBlurX = initBlurXShader(blurVertexShader, blurXFragmentShader, this.gl, this.WEBGL2);
        this.shaderProgramSSAO = initSSAOShader(blurVertexShader, ssaoFragmentShader, this.gl, this.WEBGL2);
        this.shaderProgramEdgeDetect = initEdgeDetectShader(blurVertexShader, edgeDetectFragmentShader, this.gl);
        this.shaderProgramBlurY = initBlurYShader(blurVertexShader, blurYFragmentShader, this.gl, this.WEBGL2);
        this.shaderProgramSimpleBlurX = initSimpleBlurXShader(blurVertexShader, simpleBlurXFragmentShader, this.gl, this.WEBGL2);
        this.shaderProgramSimpleBlurY = initSimpleBlurYShader(blurVertexShader, simpleBlurYFragmentShader, this.gl, this.WEBGL2);
        this.shaderProgramThickLines = initThickLineShaders(thickLineVertexShader, lineFragmentShader, this.gl);
        this.shaderProgramThickLinesNormalClip = initThickLineNormalShaders(thickLineNormalVertexShader, fragmentShader, this.gl);
        this.shaderProgramThickLinesNormalFast = initThickLineNormalShaders(thickLineNormalVertexShader, fragmentShaderFast, this.gl);
        this.shaderProgramThickLinesNormal = this.shaderProgramThickLinesNormalClip;
        this.shaderProgramPointSpheres = initPointSpheresShaders(pointSpheresVertexShader, pointSpheresFragmentShader, this.gl);
        this.shaderProgramTwoDShapes = initTwoDShapesShaders(twoDShapesVertexShader, twoDShapesFragmentShader, this.gl);
        this.shaderProgramImages = initImageShaders(twoDShapesVertexShader, textFragmentShader, this.gl);
        if (this.frag_depth_ext) {
            this.shaderProgramPerfectSpheres = initPerfectSphereShaders(twoDShapesVertexShader, perfectSphereFragmentShader, this.gl);
            shadowDepthPerfectSphereFragmentShader = getShader(this.gl, shadow_depth_perfect_sphere_fragment_shader_source, "fragment");
            shadowDeptTwoDShapesVertexShader = getShader(this.gl, shadow_depth_twod_vertex_shader_source, "vertex");
            this.shaderDepthShadowProgramPerfectSpheres = initDepthShadowPerfectSphereShaders(shadowDepthPerfectSphereFragmentShader, shadowDeptTwoDShapesVertexShader, this.gl);
        }
        this.shaderProgramTextBackground = initTextBackgroundShaders(textVertexShader, textFragmentShader, this.gl);
        this.shaderProgramTextInstanced = initTextInstancedShaders(textVertexShaderInstanced, textFragmentShader, this.gl);
        this.gl.disableVertexAttribArray(this.shaderProgramTextBackground.vertexTextureAttribute, this.gl);
        this.shaderProgramCircles = initCirclesShaders(circlesVertexShader, circlesFragmentShader, this.gl);
        this.gl.disableVertexAttribArray(this.shaderProgramCircles.vertexTextureAttribute);
        // Three programs share this fragment shader, so all three need both variants. The
        // discard-free ones are selected per frame in drawScene; see the header of
        // webgl-2/triangle-fragment-shader.js for why they exist. Each program carries its own
        // uniform locations, so the pair are interchangeable at draw time.
        this.shaderProgramClip = initShaders(vertexShader, fragmentShader, this.gl);
        this.shaderProgramFast = initShaders(vertexShader, fragmentShaderFast, this.gl);
        this.shaderProgram = this.shaderProgramClip;
        this.shaderProgramInstancedClip = initShadersInstanced(vertexShaderInstanced, fragmentShader, this.gl);
        this.shaderProgramInstancedFast = initShadersInstanced(vertexShaderInstanced, fragmentShaderFast, this.gl);
        this.shaderProgramInstanced = this.shaderProgramInstancedClip;
        this.shaderProgramGBuffersInstanced = initGBufferShadersInstanced(gBufferInstancedVertexShader, gBufferFragmentShader, this.gl);
        this.shaderProgramGBuffersPerfectSpheres = initGBufferShadersPerfectSphere(gBufferTwodVertexShader, gBufferPerfectSphereFragmentShader, this.gl);
        this.shaderProgramGBuffersThickLinesNormal = initGBufferThickLineNormalShaders(gBufferThickLineNormalVertexShader, gBufferFragmentShader, this.gl);
        if(this.WEBGL2){
            const vertexShaderTextured = getShader(this.gl, triangle_texture_vertex_shader_source, "vertex");
            const fragmentShaderTextured = getShader(this.gl, triangle_texture_fragment_shader_source, "fragment");
            this.shaderProgramTextured = initShadersTextured(vertexShaderTextured, fragmentShaderTextured, this.gl);
        }
        const vertexShaderDepthPeelAccum = getShader(this.gl, depth_peel_accum_vertex_shader_source, "vertex");
        const fragmentShaderDepthPeelAccum = getShader(this.gl, depth_peel_accum_fragment_shader_source, "fragment");
        this.shaderProgramDepthPeelAccum = initShadersDepthPeelAccum(vertexShaderDepthPeelAccum, fragmentShaderDepthPeelAccum, this.gl);
    }

    setActiveMolecule(molecule: moorhen.Molecule) : void {
        console.log("**************************************************")
        console.log("**************************************************")
        console.log("setActiveMolecule",molecule)
        console.log("**************************************************")
        console.log("**************************************************")
        this.activeMolecule = molecule;
    }

    appendOtherData(jsondata: any, skipRebuild?: boolean, name?: string) : any {

        const theseBuffers = [];
        return theseBuffers;
    }

    /**
     * Write the camera's slab into the four values the shaders read.
     *
     * The camera holds offsets from the view centre; `gl_clipPlane0[3]`, `gl_clipPlane1[3]`,
     * `gl_fog_start` and `gl_fog_end` are the same slab measured from the eye, which is what the
     * uniforms want. They are derived, not stored: nothing should assign them directly any more,
     * because the next frame would overwrite it. Write the camera instead.
     *
     * Called on every draw, and by each setter below so that code reading the absolutes between a
     * setter and the next draw sees the new slab rather than the old one.
     */
    applySlabToRenderer() {
        const slab = slabFromCamera(this._camera.controller.liveState)
        // Fog or clipping turned off (doFog, doClip in the scene settings): only what is drawn
        // changes. The camera and the store keep the planes, for when it is turned on again.
        // The WebGPU view reads these four values too.
        const sceneSettings = this.store?.getState().sceneSettings
        const doClip = sceneSettings?.doClip ?? true
        const doFog = sceneSettings?.doFog ?? true
        // Front plane: (0,0,-1,w) keeps z <= w, so far in front is a large positive w
        if (this.gl_clipPlane0) this.gl_clipPlane0[3] = doClip ? slab.clipPlane0W : SLAB_OFF_DISTANCE
        if (this.gl_clipPlane1) this.gl_clipPlane1[3] = doClip ? slab.clipPlane1W : SLAB_OFF_DISTANCE
        this.gl_fog_start = doFog ? slab.fogStart : SLAB_OFF_DISTANCE
        this.gl_fog_end = doFog ? slab.fogEnd : SLAB_OFF_DISTANCE + 1
    }

    setFog(fog) {
        this.setCameraSlab({ fogFront: -fog[0], fogBack: fog[1] })
        this.drawScene();
    }

    setSlab(slab) {
        // The eye distance cancels out of both: this always described a slab about the centre.
        this.setCameraSlab({
            clipFront: slab[0] * 0.5 + slab[1],
            clipBack: slab[0] * 0.5 - slab[1],
        })
        this.drawScene();
    }

    /**
     * Put part of the slab on the camera and re-derive. The one way the slab is written.
     *
     * Not through `settle`, which stands aside for an active driver: these are the renderer's own
     * direct writes and have always landed unconditionally.
     *
     * A write that names clip or fog stands, even under auto-clip. The policy only re-derives when
     * the zoom moves, which is what "reset clip and fog on zoom" says and what it did before the
     * camera work. This comment used to claim the opposite and to explain why the settings sliders
     * were disabled under auto-clip; they were disabled because the policy was overreaching, and
     * both the overreach and the disabling are gone.
     */
    private setCameraSlab(part: Partial<CameraState>) {
        this._camera.controller.writeLive(part)
        this.applySlabToRenderer()
    }

    /**
     * Point the view in a given direction.
     *
     * Through the camera rather than through the `myQuat` setter, which writes the live state
     * silently - no notify, so no subscriber hears it. That used not to matter: drawScene echoed
     * the orientation to the store once per frame, so the store caught up on the next draw
     * whatever had written it. That per-frame echo has gone, replaced by echoViewToStore on the
     * camera's own subscription, and a silent write reaches neither.
     *
     * The consequence of getting this wrong is not a stale number. MoorhenWebMG reconciles from
     * the store, and resolves a disagreement by easing the camera *back* - so a setQuat that did
     * not notify would turn the view and have it drift away again a moment later, which is a
     * maddening thing to debug and has already been found three times in other guises.
     */
    setQuat(q: quat4) : void {
        this._camera.controller.writeLive({ quat: [q[0], q[1], q[2], q[3]] });
        this.drawScene();
    }

    setTextFont(family: string,size: number) : void {
        if(family && size){
            this.glTextFont = ""+size+"px "+family;
            this.updateLabels();
            this.labelsTextCanvasTexture.clearBigTexture();
            this.drawScene();
        }
    }

    setBackground(col: [number, number, number, number]) : void {
        this.background_colour = col;
        this.updateLabels()
        this.drawScene();
    }

    setOrientationAndZoomAnimated(q,z) {
        setOrientationAndZoomAnimated(this, q, z)
    }

    setOrientationAnimated(q) {
        setOrientationAnimated(this, q)
    }

    handleOriginUpdated(doDispatch: boolean) {
        const displayBuffers = this.store.getState().glRef.displayBuffers
        if(doDispatch){
            //FIXME - This might have to go ...
            // A copy: a listener that retained or froze this would take the camera's origin with it.
            const originUpdateEvent = new CustomEvent("originUpdate", { detail: {origin: [this.origin[0], this.origin[1], this.origin[2]]} })
            document.dispatchEvent(originUpdateEvent);
        }
        if(this.drawEnvBOcc) {
            const near_atoms = []
            displayBuffers.forEach(buffer => {
                if (buffer.visible) {
                    buffer.atoms.forEach(atom => {
                        const ax = atom.x
                        const ay = atom.y
                        const az = atom.z
                        const ox = -this.origin[0]
                        const oy = -this.origin[1]
                        const oz = -this.origin[2]
                        if(Math.abs(ax-ox)<this.environmentRadius && Math.abs(ay-oy)<this.environmentRadius && Math.abs(az-oz)<this.environmentRadius){
                            const distsq = (ax-ox)*(ax-ox) + (ay-oy)*(ay-oy) + (az-oz)*(az-oz)
                            if(distsq<this.environmentRadius*this.environmentRadius) near_atoms.push(atom)
                        }
                    })
                }
            })
            this.environmentAtoms = []
            near_atoms.forEach(atom => {
                const atomLabel = parseAtomInfoLabel(atom);
                if (this.environmentAtoms.length === 0 || (this.environmentAtoms[this.environmentAtoms.length - 1].length > 1)) {
                    this.environmentAtoms.push([]);
                }
                // No padding: the atlas gives every string in a font the same height and baseline
                // (TextCanvasTexture.lineBox), so these line up with clicked-atom labels as they are.
                const label = atom.tempFactor.toFixed(2) + " " + atom.occupancy.toFixed(2)
                //atom.label = atom.tempFactor.toFixed(2) + " " + atom.occupancy.toFixed(2) + spacing + ")"
                //atom.label = atom.tempFactor.toFixed(2) + " " + atom.occupancy.toFixed(2) + " " + atomLabel
                this.environmentAtoms[this.environmentAtoms.length - 1].push({atom:atom,label:label})
            })
            this.updateLabels()
        }
    }

    /**
     * Put the camera somewhere, over whatever time the caller asks for.
     *
     * `{ kind: "instant" }` is the operation that did not exist before. See moveCameraTo.
     */
    moveCameraTo(target: CameraTarget, transition: Transition): Promise<MoveResult> {
        return moveCameraTo(this, target, transition)
    }

    /**
     * Turn the view by a relative rotation. What a mouse drag does.
     *
     * Goes through the camera rather than multiplying `myQuat` in place, so that a drag arriving
     * during a centring move accumulates and is applied on arrival instead of being overwritten by
     * the move's next frame.
     */
    turnCameraBy(delta: [number, number, number, number]) {
        this._camera.controller.turnBy(delta)
    }

    setViewAnimated(o,q,z) {
        setViewAnimated(this, o, q, z)
    }

    setOriginOrientationAndZoomAnimated(o: number[],q: quat4,z: number, options: { instant?: boolean } = {}) : void {
        setOriginOrientationAndZoomAnimated(this, o, q, z, options)
    }

    calculateOriginDelta(newOrigin: [number, number, number], oldOrigin: [number, number, number], nFrames: number): [number, number, number] {
        const [old_x, old_y, old_z] = oldOrigin
        const [new_x, new_y, new_z] = newOrigin
        const DX = (new_x - old_x) / nFrames
        const DY = (new_y - old_y) / nFrames
        const DZ = (new_z - old_z) / nFrames
        return [ DX, DY, DZ ]
    }

    setOriginAndZoomAnimated(newOrigin: [number, number, number], newZoom: number) {
        setOriginAndZoomAnimated(this, newOrigin, newZoom)
    }

    setOriginAnimated(oldOrigin: number[]) : void {
        setOriginAnimated(this, oldOrigin)
    }

    setOrigin(o: [number, number, number], doDrawScene=true, dispatchEvent=true) : void {
        this.origin = o;
        //default is to drawScene, unless doDrawScene provided and value is false
        if (doDrawScene) {
            this.drawScene();
        }
        this.handleOriginUpdated(dispatchEvent)
        // A copy, never the camera's own array. This is called with `this.origin` from
        // componentDidUpdate, and onOriginChanged dispatches into Redux, which freezes what it is
        // given - leaving the camera unable to write its own origin ever again. See ownCopy in
        // mgWebGLParts/camera.ts.
        this.props.onOriginChanged([this.origin[0], this.origin[1], this.origin[2]])
    }

    setAmbientLightNoUpdate(r:number, g:number, b:number) : void {
        this.light_colours_ambient = new Float32Array([r, g, b, 1.0]);
    }

    setSpecularLightNoUpdate(r:number, g:number, b:number) : void {
        this.light_colours_specular = new Float32Array([r, g, b, 1.0]);
    }

    setSpecularPowerNoUpdate(p) {
        this.specularPower = p;
    }

    setDiffuseLightNoUpdate(r:number, g:number, b:number) : void {
        this.light_colours_diffuse = new Float32Array([r, g, b, 1.0]);
    }

    setLightPositionNoUpdate(x:number, y:number, z:number) : void {
        this.light_positions = new Float32Array([x, y, z, 1.0]);
    }

    setAmbientLight(r:number, g:number, b:number) : void {
        this.light_colours_ambient = new Float32Array([r, g, b, 1.0]);
        this.drawScene();
    }

    setSpecularLight(r:number, g:number, b:number) : void {
        this.light_colours_specular = new Float32Array([r, g, b, 1.0]);
        this.drawScene();
    }

    setSpecularPower(p:number) : void {
        this.specularPower = p;
        this.drawScene();
    }

    setDiffuseLight(r:number, g:number, b:number) : void {
        this.light_colours_diffuse = new Float32Array([r, g, b, 1.0]);
        this.drawScene();
    }

    setLightPosition(x:number, y:number, z:number) : void {
        this.light_positions = new Float32Array([x, y, z, 1.0]);
        this.drawScene();
    }

    setWheelContour(contourFactor:number, drawScene:boolean) {
        const wheelContourChanged = new CustomEvent("wheelContourLevelChanged", {
            "detail": {
                factor: contourFactor,
            }
        });
        document.dispatchEvent(wheelContourChanged);

        if (drawScene) this.drawScene();
    }

    setZoomAnimated(newZoom: number) {
        setZoomAnimated(this, newZoom)
    }

    setZoom(z: number, drawScene?: boolean) {
        const oldZoom = this.zoom
        this.zoom = z;
        const zoomChanged = new CustomEvent("zoomChanged", {
            "detail": {
                oldZoom,
                newZoom: z
            }
        });
        document.dispatchEvent(zoomChanged);
        this.props.onZoomChanged(z)

        if (drawScene) this.drawScene();
    }

    setShowAxes(a) {
        this.showAxes = a;
        this.drawScene();
    }

    createEdgeDetectFramebufferBuffer(width : number,height : number){
        createEdgeDetectFramebufferBuffer(this, width, height)
    }

    createGBuffers(width : number,height : number){
        createGBuffers(this, width, height)
    }

    createSSAOFramebufferBuffer(){
        createSSAOFramebufferBuffer(this)
    }

    createSimpleBlurOffScreeenBuffers(){
        createSimpleBlurOffScreeenBuffers(this)
    }

    recreateDepthPeelBuffers(width,height,layers?:number){
        recreateDepthPeelBuffers(this, width, height, layers)
    }

    ensureOffScreeenBuffers(width,height){
        ensureOffScreeenBuffers(this, width, height)
    }

    recreateOffScreeenBuffers(width,height){
        recreateOffScreeenBuffers(this, width, height)
    }

    initTextureFramebuffer() : void {
        initTextureFramebuffer(this)
    }

    initTextBuffersBuffer(buffer) {
        buffer.textNormalBuffer = this.gl.createBuffer();
        buffer.textPositionBuffer = this.gl.createBuffer();
        buffer.textColourBuffer = this.gl.createBuffer();
        buffer.textTexCoordBuffer = this.gl.createBuffer();
        buffer.textIndexesBuffer = this.gl.createBuffer();

        buffer.clickLinePositionBuffer = this.gl.createBuffer();
        buffer.clickLineColourBuffer = this.gl.createBuffer();
        buffer.clickLineIndexesBuffer = this.gl.createBuffer();
    }

    initTextBuffers() {
    }

    set_clip_range(clipStart: number, clipEnd: number, update?: boolean) : void {
        if (typeof (this.gl) === 'undefined') {
            return;
        }
        this.setCameraSlab(clipOffsets(clipStart, clipEnd));
        if (update)
            this.drawScene();
    }

    set_fog_range(fogStart: number, fogEnd: number, update?: boolean) : void {
        this.setCameraSlab(fogOffsets(this.fogClipOffset, fogStart, fogEnd));
        if (typeof (this.gl) === 'undefined') {
            return;
        }
        if (update)
            this.drawScene();
    }

    setLightUniforms(program,transform=true) {
        if(transform) {
            const light_position = vec3.create();
            vec3.transformMat4(light_position, this.light_positions, this.mvInvMatrix);
            NormalizeVec3(light_position);
            this.gl.uniform4fv(program.light_positions, new Float32Array([light_position[0],light_position[1],light_position[2],1.0]));
        } else {
            this.gl.uniform4fv(program.light_positions, this.light_positions);
        }
        this.gl.uniform4fv(program.light_colours_ambient, this.light_colours_ambient);
        this.gl.uniform4fv(program.light_colours_specular, this.light_colours_specular);
        this.gl.uniform4fv(program.light_colours_diffuse, this.light_colours_diffuse);
        if(program.specularPower) this.gl.uniform1f(program.specularPower, this.specularPower);
    }

    setMatrixUniforms(program) {
        this.gl.uniformMatrix4fv(program.pMatrixUniform, false, this.pMatrix);
        this.gl.uniformMatrix4fv(program.mvMatrixUniform, false, this.mvMatrix);
        this.gl.uniformMatrix4fv(program.mvInvMatrixUniform, false, this.mvInvMatrix);
        this.gl.uniform1f(program.fog_start, this.gl_fog_start);
        this.gl.uniform1f(program.fog_end, this.gl_fog_end);
        this.gl.uniform1i(program.nClipPlanes, this.gl_nClipPlanes);
        if(this.calculatingShadowMap&&typeof(this.shadowEyeDistance)!=="undefined"){
            // The front clip plane, moved from the camera's eye into the shadow camera's.
            //
            // `fogClipOffset + gl_clipPlane0[3]` is how far in front of the view centre the plane
            // sits; the shadow eye is `shadowEyeDistance` behind that same centre, so the plane
            // lands here. This used to read atom_span, which was the distance the shadow modelview
            // was translated by until the frustum was fitted to the view - after which the two
            // diverged, this plane fell in front of everything, and the whole shadow pass was
            // discarded. An empty depth map reads as "nothing occludes anything", so the symptom
            // was no shadows at all rather than anything pointing here.
            const offy = -this.shadowEyeDistance+(this.fogClipOffset+this.gl_clipPlane0[3])
            this.gl.uniform4fv(program.clipPlane0, [0, 0, -1, offy]);
        }else{
            //console.log(this.gl_clipPlane0[3],this.gl_clipPlane1[3])
            this.gl.uniform4fv(program.clipPlane0, this.gl_clipPlane0);
        }
        this.gl.uniform4fv(program.clipPlane1, this.gl_clipPlane1);
        this.gl.uniform4fv(program.clipPlane2, this.gl_clipPlane2);
        this.gl.uniform4fv(program.clipPlane3, this.gl_clipPlane3);
        this.gl.uniform4fv(program.clipPlane4, this.gl_clipPlane4);
        this.gl.uniform4fv(program.clipPlane5, this.gl_clipPlane5);
        this.gl.uniform4fv(program.clipPlane6, this.gl_clipPlane6);
        this.gl.uniform4fv(program.clipPlane7, this.gl_clipPlane7);
        this.gl.uniform4fv(program.fogColour, new Float32Array(this.background_colour));
        if(Object.prototype.hasOwnProperty.call(program,"cursorPos")) {
            this.gl.uniform2fv(program.cursorPos, this.gl_cursorPos);
        }
    }

    buildBuffers() : void {
        if (typeof (this.imageBuffer) === "undefined") {
            const diskIndices = [];
            const diskNormals = [];
            this.imageVertices = [];
            const accuStep = 90;
            let diskIdx = 0;
            this.imageVertices.push(0.0);
            this.imageVertices.push(0.0);
            this.imageVertices.push(0.0);
            diskNormals.push(0.0);
            diskNormals.push(0.0);
            diskNormals.push(-1.0);
            diskIndices.push(diskIdx++);
            for (let theta = 45; theta <= 405; theta += accuStep) {
                const theta1 = Math.PI * (theta) / 180.0;
                const x1 = Math.cos(theta1);
                const y1 = Math.sin(theta1);
                this.imageVertices.push(x1);
                this.imageVertices.push(-y1);
                this.imageVertices.push(0.0);
                diskNormals.push(0.0);
                diskNormals.push(0.0);
                diskNormals.push(-1.0);
                diskIndices.push(diskIdx++);
            }
            this.imageBuffer = new DisplayBuffer();
            this.imageBuffer.triangleVertexNormalBuffer.push(this.gl.createBuffer());
            this.imageBuffer.triangleVertexPositionBuffer.push(this.gl.createBuffer());
            this.imageBuffer.triangleVertexIndexBuffer.push(this.gl.createBuffer());
            this.imageBuffer.triangleVertexTextureBuffer.push(this.gl.createBuffer());
            this.gl.bindBuffer(this.gl.ELEMENT_ARRAY_BUFFER, this.imageBuffer.triangleVertexIndexBuffer[0]);
            this.imageBuffer.triangleVertexIndexBuffer[0].itemSize = 1;
            this.imageBuffer.triangleVertexIndexBuffer[0].numItems = diskIndices.length;
            if (this.isWebGL2) {
                this.gl.bufferData(this.gl.ELEMENT_ARRAY_BUFFER, new Uint32Array(diskIndices), this.gl.STATIC_DRAW);
            } else {
                this.gl.bufferData(this.gl.ELEMENT_ARRAY_BUFFER, new Uint16Array(diskIndices), this.gl.STATIC_DRAW);
            }
            this.gl.bindBuffer(this.gl.ARRAY_BUFFER, this.imageBuffer.triangleVertexNormalBuffer[0]);
            this.imageBuffer.triangleVertexNormalBuffer[0].itemSize = 3;
            this.imageBuffer.triangleVertexNormalBuffer[0].numItems = diskNormals.length / 3;
            this.gl.bufferData(this.gl.ARRAY_BUFFER, new Float32Array(diskNormals), this.gl.STATIC_DRAW);
            this.gl.bindBuffer(this.gl.ARRAY_BUFFER, this.imageBuffer.triangleVertexPositionBuffer[0]);
            this.imageBuffer.triangleVertexPositionBuffer[0].itemSize = 3;
            this.imageBuffer.triangleVertexPositionBuffer[0].numItems = this.imageVertices.length / 3;
            this.gl.bufferData(this.gl.ARRAY_BUFFER, new Float32Array(this.imageVertices), this.gl.DYNAMIC_DRAW);

            const imageTextures = [0.5, 0.5, 1.0, 1.0, 0.0, 1.0, 0.0, 0.0, 1.0, 0.0, 1.0, 1.0];
            this.gl.bindBuffer(this.gl.ARRAY_BUFFER, this.imageBuffer.triangleVertexTextureBuffer[0]);
            this.imageBuffer.triangleVertexTextureBuffer[0].itemSize = 2;
            this.imageBuffer.triangleVertexTextureBuffer[0].numItems = imageTextures.length / 2;
            this.gl.bufferData(this.gl.ARRAY_BUFFER, new Float32Array(imageTextures), this.gl.STATIC_DRAW);
        }
        // The scene's buffers - the store's, which are what WebGL draws; this.displayBuffers is a
        // leftover that nothing fills - and this context, given outright: WebGL is about to draw,
        // so whatever was left dirty while another renderer drew (deferWebGLUploads) is uploaded
        // now. Building only this.displayBuffers was harmless while every buffer was uploaded as
        // it was made, and left WebGL drawing buffers with nothing in them once uploads waited.
        buildBuffers(this.store.getState().glRef.displayBuffers, this.store, this.gl)
    }

    drawTransformMatrixInteractive(transformMatrix:number[], transformOrigin:number[], buffer:any, shader:webGL.MGWebGLShader, vertexType:number, bufferIdx:number, specialDrawBuffer?:number) {
        drawTransformMatrixInteractive(this, transformMatrix, transformOrigin, buffer, shader, vertexType, bufferIdx, specialDrawBuffer);
    }

    applySymmetryMatrix(theShader,symmetryMatrix,tempMVMatrix,tempMVInvMatrix,doTransform=true){
        applySymmetryMatrix(this, theShader,symmetryMatrix,tempMVMatrix,tempMVInvMatrix,doTransform)
    }

    drawBuffer(theBuffer:any,theShaderIn:webGL.MGWebGLShader|webGL.ShaderTrianglesInstanced,j:number,vertexType:number,specialDrawBuffer?:any) : void {
        drawBuffer(this, theBuffer, theShaderIn, j, vertexType, specialDrawBuffer);
    }

    drawMaxElementsUInt(vertexType, numItems) {
        drawMaxElementsUInt(this, vertexType, numItems);
    }

    setupModelViewTransformMatrixInteractive(transformMatrix, transformOrigin, buffer, shader, vertexType, bufferIdx, specialDrawBuffer) {
        setupModelViewTransformMatrixInteractive(this, transformMatrix, transformOrigin, buffer, shader, vertexType, bufferIdx, specialDrawBuffer);
    }

    drawTransformMatrix(transformMatrix:number[], buffer:any, shader:any, vertexType:number, bufferIdx:number, specialDrawBuffer?:any) : void {
        drawTransformMatrix(this, transformMatrix, buffer, shader, vertexType, bufferIdx, specialDrawBuffer);
    }

    drawTransformMatrixInteractivePMV(transformMatrix:number[], transformOrigin:number[], buffer:any, shader:any, vertexType:number, bufferIdx:number) {
        drawTransformMatrixInteractivePMV(this, transformMatrix, transformOrigin, buffer, shader, vertexType, bufferIdx);
    }

    drawTransformMatrixPMV(transformMatrix:number[], buffer:any, shader:any, vertexType:number, bufferIdx:number) {
        drawTransformMatrixPMV(this, transformMatrix, buffer, shader, vertexType, bufferIdx);
    }

    drawPeel(theShaders,doClear=true,ratioMult=1.0){
        return drawPeel(this, theShaders,doClear,ratioMult)
    }

    drawScene() : void {
        drawScene(this)
    }

    /**
     * Draw the scene on the next animation frame, once however many times it is asked for before then.
     *
     * For redraws triggered by store changes (new buffers, labels, visibility): loading many
     * molecules changes the store once per molecule, and drawing every molecule on each change
     * made loading N molecules cost N full draws. Use drawScene when the frame must be drawn now
     * (a screenshot, a movie frame).
     */
    requestDrawScene() : void {
        if (this.drawRequestHandle !== null || this.drawThrottleHandle !== null) return
        const draw = () => {
            this.drawRequestHandle = requestAnimationFrame(() => {
                this.drawRequestHandle = null
                this.lastRequestedDraw = performance.now()
                this.drawScene()
            })
        }
        // While a task asks for it (glRef.drawsThrottled), at most one draw per THROTTLED_DRAW_MS:
        // a batch of ligands asks after every one, and each draw costs more as the scene grows.
        // Moving the camera draws directly, so the view still responds.
        const wait = this.store?.getState().glRef.drawsThrottled > 0
            ? this.lastRequestedDraw + MGWebGL.THROTTLED_DRAW_MS - performance.now()
            : 0
        if (wait > 0) {
            this.drawThrottleHandle = setTimeout(() => {
                this.drawThrottleHandle = null
                draw()
            }, wait)
        } else {
            draw()
        }
    }

    static readonly THROTTLED_DRAW_MS = 100

    bindFramebufferDrawBuffers() {
        bindFramebufferDrawBuffers(this)
    }

    drawTriangles(calculatingShadowMap, invMat) {
        drawTriangles(this, calculatingShadowMap, invMat)
    }

    drawTransparent(theMatrix) {
        drawTransparent(this, theMatrix)
    }

    drawImagesAndText(invMat) {
        drawImagesAndText(this, invMat)
    }

    clearTextPositionBuffers() {
        if(this.displayBuffers && this.displayBuffers[0])
            delete this.displayBuffers[0].textPositionBuffer;
    }

    drawTexturedShapes(invMat) {
        drawTexturedShapes(this, invMat)
    }

    drawTextLabels(up, right) {
        drawTextLabels(this, up, right)
    }

    isWebGL2() {
        return this.WEBGL2;
    }

    drawDistancesAndLabels(pass: "inScene" | "onTop") {
        drawDistancesAndLabels(this, pass)
    }

    drawCircles(up, right) {
        drawCircles(this, up, right)
    }

    getFrontAndBackPos(event: KeyboardEvent) : [number[], number[], number, number]  {
        const x = this.gl_cursorPos[0];
        const y = this.canvas.height - this.gl_cursorPos[1];
        const invQuat = quat4.create();
        quat4Inverse(this.myQuat, invQuat);
        const theMatrix = quatToMat4(invQuat);
        const ratio = 1.0 * this.gl.viewportWidth / this.gl.viewportHeight;
        const fracX = 1.0 * x / this.gl.viewportWidth;
        const fracY = 1.0 * (y) / this.gl.viewportHeight;

        // The slab offsets of the two ends of the ray, measured from the view centre along the
        // view axis, positive towards the viewer: the front clip plane is clipFront in front of
        // the centre and the back one clipBack behind it (slab.ts).
        //
        // These were both negated, which put the "front" end behind the view centre and the
        // "back" end in front of it: the slab mirrored about the centre. Nothing showed while the
        // two ends were only ever used as a line (orthographic: the same line whichever way round)
        // but a caller that walks the ray from the viewer started at the far end, over a stretch
        // of the scene that was not the one drawn - and under perspective each end's extents,
        // which are those of its true depth, were placed at the mirrored depth.
        const frontZ = this.gl_clipPlane0[3] + this.fogClipOffset;
        const backZ = this.fogClipOffset - this.gl_clipPlane1[3];

        // Where the cursor lands depends on how wide the view is at that depth, and under
        // perspective that is not the same at the two ends of the ray. This used to use one pair
        // of extents - the orthographic ones - for both ends and both projections, so in
        // perspective the ray was built as though the view were orthographic and picking, hover,
        // measurement and gizmo dragging all aimed slightly wrong.
        //
        // Orthographic is unchanged: pickHalfExtents returns 24*zoom by 24*zoom*ratio whatever
        // depth it is given, which is exactly the two pairs of numbers that were here.
        const atDepth = (slabZ: number) => {
            const { halfWidth, halfHeight } =
                pickHalfExtents(this.fogClipOffset - slabZ, this.zoom, ratio, this.doPerspectiveProjection,
                                this.fogClipOffset);
            return [
                -halfWidth + fracX * 2 * halfWidth,
                halfHeight - fracY * 2 * halfHeight,
            ];
        };

        const [frontX, frontY] = atDepth(frontZ);
        const [backX, backY] = atDepth(backZ);

        const frontPos = vec3Create([frontX, frontY, frontZ]);
        const backPos = vec3Create([backX, backY, backZ]);
        vec3.transformMat4(frontPos, frontPos, theMatrix);
        vec3.transformMat4(backPos, backPos, theMatrix);
        vec3.subtract(frontPos, frontPos, this.origin);
        vec3.subtract(backPos, backPos, this.origin);
        return [frontPos, backPos, x, y];
    }

    doRightClick(event, self) {
        doRightClick(this, event)
    }

    doClick(event, self) {
        doClick(this, event)
    }

    updateLabels(){
        const displayBuffers = this.store.getState().glRef.displayBuffers
        let newBuffers = []
        const self = this;
        this.clearMeasureCylinderBuffers()
        const atomPairs = []
        this.measuredAtoms.forEach(bump => {
            if(bump.length>1){
                for(let ib=1;ib<bump.length;ib++){
                    const first = bump[ib];
                    const second = bump[ib-1];
                    const firstAtomInfo = {
                        pos: [first.x, first.y, first.z],
                        x: first.x,
                        y: first.y,
                        z: first.z,
                    }

                    const secondAtomInfo = {
                        pos: [second.x, second.y, second.z],
                        x: second.x,
                        y: second.y,
                        z: second.z,
                    }

                    const pair = [firstAtomInfo, secondAtomInfo]
                    atomPairs.push(pair)

                    const v1 = vec3Create([first.x, first.y, first.z]);
                    const v2 = vec3Create([second.x, second.y, second.z]);

                    const v1diffv2 = vec3.create();
                    vec3Subtract(v1, v2, v1diffv2);
                    const linesize = vec3.length(v1diffv2).toFixed(3);
                    const mid = vec3.create();
                    vec3Add(v1, v2, mid);
                    mid[0] *= 0.5;
                    mid[1] *= 0.5;
                    mid[2] *= 0.5;
                    this.measureTextCanvasTexture.addBigTextureTextImage({font:this.glTextFont,text:linesize,x:mid[0],y:mid[1],z:mid[2]})
                    if(bump.length>2&&ib>1){
                        const third = bump[ib-2];
                        const v3 = vec3Create([third.x, third.y, third.z]);
                        const v2diffv3 = vec3.create();
                        vec3Subtract(v2, v3, v2diffv3);
                        NormalizeVec3(v2diffv3);
                        const v2diffv1 = vec3.create();
                        vec3Subtract(v2, v1, v2diffv1);
                        NormalizeVec3(v2diffv1);

                        const v12plusv23 = vec3.create();
                        vec3Add(v2diffv3, v2diffv1, v12plusv23);
                        NormalizeVec3(v12plusv23);
                        v12plusv23[0] *= -.5
                        v12plusv23[1] *= -.5
                        v12plusv23[2] *= -.5

                        const angle = (Math.acos(vec3.dot(v2diffv1, v2diffv3)) * 180.0 / Math.PI).toFixed(1)+"˚";
                        this.measureTextCanvasTexture.addBigTextureTextImage({font:this.glTextFont,text:angle,x:second.x+v12plusv23[0],y:second.y+v12plusv23[1],z:second.z+v12plusv23[2]})

                        if(bump.length>3&&ib>2){
                            const fourth = bump[ib-3];
                            const v4 = vec3Create([fourth.x, fourth.y, fourth.z]);
                            const dihedral = (DihedralAngle(v1, v2, v3, v4) * 180.0 / Math.PI).toFixed(1)+"˚"
                            const cross = vec3.create();
                            vec3Cross(v2diffv1, v2diffv3,cross)
                            NormalizeVec3(cross);
                            const dihedralOffset = vec3.create();
                            vec3Cross(v2diffv3, cross, dihedralOffset)
                            dihedralOffset[0] *= .25
                            dihedralOffset[1] *= .25
                            dihedralOffset[2] *= .25
                            const mid23 = vec3.create();
                            vec3Add(v2, v3, mid23);
                            mid23[0] *= 0.5;
                            mid23[1] *= 0.5;
                            mid23[2] *= 0.5;
                            this.measureTextCanvasTexture.addBigTextureTextImage({font:this.glTextFont,text:dihedral,x:mid23[0]+dihedralOffset[0],y:mid23[1]+dihedralOffset[1],z:mid23[2]+dihedralOffset[2]})
                        }
                    }

                }
            }
        })
        const atomColours = {}
        const colour = [1.0,0.0,0.0,1.0]
        atomPairs.forEach(atom => { atomColours[`${atom[0].serial}`] = colour; atomColours[`${atom[1].serial}`] = colour })
        const objects = [
            gemmiAtomPairsToCylindersInfo(atomPairs, 0.07, atomColours, false, 0.01, 1000.0)
        ]
        objects.filter(object => typeof object !== 'undefined' && object !== null).forEach(object => {
            const a = appendOtherData(object, this.store, true);
            newBuffers = [...newBuffers,...a]
            buildBuffers(a, this.store)
            self.measureCylinderBuffers = self.measureCylinderBuffers.concat(a)
        })
        self.measuredAtoms.forEach(atoms => {
            atoms.forEach(atom => {
                self.measureTextCanvasTexture.addBigTextureTextImage({font:self.glTextFont,text:atom.label,x:atom.x,y:atom.y,z:atom.z})
            })
        })

        self.labelledAtoms.forEach(atoms => {
            atoms.forEach(atom => {
                self.measureTextCanvasTexture.addBigTextureTextImage({font:self.glTextFont,text:atom.label,x:atom.x,y:atom.y,z:atom.z})
            })
        })

        self.environmentAtoms.forEach(atoms => {
            atoms.forEach(atom => {
                self.measureTextCanvasTexture.addBigTextureTextImage({font:self.glTextFont,text:atom.label,x:atom.atom.x,y:atom.atom.y,z:atom.atom.z})
            })
        })

        this.measureTextCanvasTexture.recreateBigTextureBuffers();
        this.dispatch(setDisplayBuffers([...displayBuffers,...newBuffers]))
    }

    clearMeasureCylinderBuffers() : void {
        if(this.measureCylinderBuffers){
            this.measureCylinderBuffers.forEach((buffer) => {
                if("clearBuffers" in buffer){
                    buffer.clearBuffers(this.gl)
                    this.displayBuffers = this.displayBuffers.filter(glBuffer => glBuffer.id !== buffer.id)
                }
            })
        }
        this.measureCylinderBuffers = []
        this.measureTextCanvasTexture.clearBigTexture()
    }

    getThreeWayMatrixAndViewPort(x,yp,quats,viewports){
        const newQuat = quat4.clone(this.myQuat);
        let mvMatrix = []
        let viewportArray = []
        let theQuat = null
        for(let i=0;i<viewports.length;i++){
            if(x>=viewports[i][0]&&x<(viewports[i][0]+viewports[i][2])&&
               yp>=viewports[i][1]&&yp<(viewports[i][1]+viewports[i][3])){
                viewportArray = viewports[i]
                const theMatrix = mat4.create()
                mat4.translate(theMatrix, theMatrix, [0, 0, -this.fogClipOffset]);
                quat4.multiply(newQuat, newQuat, quats[i]);
                const theRotMatrix = quatToMat4(newQuat);
                mat4.multiply(theMatrix, theMatrix, theRotMatrix);
                if(this.doMultiView&&i<=this.multiViewOrigins.length&&this.multiViewOrigins.length>0&&this.multiViewOrigins[i])
                    mat4.translate(theMatrix, theMatrix, this.multiViewOrigins[i])
                else
                    mat4.translate(theMatrix, theMatrix, this.origin)
                mvMatrix = theMatrix
                theQuat = quats[i]
            }
        }
       return {"mat":mvMatrix,"viewport":viewportArray,quat:theQuat}
    }

    getAtomFomMouseXY(event, self) {
        const displayBuffers = this.store.getState().glRef.displayBuffers
        let x;
        let y;
        const e = event;
        if (e.pageX || e.pageY) {
            x = e.pageX;
            y = e.pageY;
        }
        else {
            x = e.clientX;
            y = e.clientY;
        }

        const c = this.canvasRef.current;
        const offset = getOffsetRect(c);

        x -= offset.left;
        y -= offset.top;
        x *= getDeviceScale();
        y *= getDeviceScale();

        let viewportArray = [
            0, 0, this.gl.viewportWidth, this.gl.viewportHeight
        ];
        let mvMatrix = mat4.clone(this.mvMatrix)

        const yp = this.canvas.height - y

        if(this.doMultiView||this.doThreeWayView||this.doSideBySideStereo||this.doCrossEyedStereo){
            let viewports
            let quats

            if(this.doThreeWayView){
                quats = this.threeWayQuats
                viewports = this.threeWayViewports
            } else if(this.doMultiView) {
                quats = this.multiWayQuats
                viewports = this.multiWayViewports
            } else if(this.doSideBySideStereo) {
                quats = this.stereoQuats
                viewports = this.stereoViewports
            } else {
                quats = this.stereoQuats.toReversed()
                viewports = this.stereoViewports
            }

            const mVPQ = this.getThreeWayMatrixAndViewPort(x,yp,quats,viewports)
            if(mVPQ.mat.length>0&& mVPQ.viewport.length>0) {
                mvMatrix = mVPQ.mat
                viewportArray = mVPQ.viewport
            }
        }

        // The results of the operation will be stored in this array.
        const modelPointArrayResultsFront = [];
        const modelPointArrayResultsBack = [];

        // unProject takes window depth, which runs 0 at the near plane to 1 at the far plane -
        // it maps the value straight onto normalised device coordinates with inp[2]*2-1. Since
        // the projection's near and far now are the slab, the two ends of the ray through the
        // slab are simply 0 and 1, and the clip planes need not appear here at all.
        //
        // What was here divided a world distance by 999.9, or 99.9 under perspective, and called
        // itself hackery. Working it through for a typical view it put the front endpoint at
        // about 0.5 - half way through the slab rather than at its front - and the back endpoint
        // slightly negative, i.e. in front of the near plane. The ray therefore ran from the
        // middle of the slab towards the viewer: short, and the wrong way round.
        const NEAR_PLANE_DEPTH = 0.0;
        const FAR_PLANE_DEPTH = 1.0;
        let success = unProject(
                x, yp, NEAR_PLANE_DEPTH,
                mvMatrix as unknown as number[], this.pMatrix as unknown as number[],
                viewportArray, modelPointArrayResultsFront);

        success = unProject(
                x, yp, FAR_PLANE_DEPTH,
                mvMatrix as unknown as number[], this.pMatrix as unknown as number[],
                viewportArray, modelPointArrayResultsBack);

        let mindist = 100000.0;
        let minx = 100000.0;
        let miny = 100000.0;
        let minz = 100000.0;
        let minidx = -1;
        let minj = -1;
        // The nearest atom drawn as an atom: one from a buffer with no pick points of its own.
        // A ribbon or surface buffer carries its residues' atoms too, at the same places, only
        // for picking; which of two atoms at one place was nearest then went by buffer order,
        // and the bonds lost to the ribbon over them. See the end of this function.
        let drawn: { idx: number; j: number; dist: number; eyeZ: number; sym: number; pos: number[] | null } | null = null;

        let mindist_pi = 100000.0;
        // Whether the winning pick candidate is one the cursor is actually over, and how near the
        // eye it is. Together these let two candidates that both contain the ray be separated by
        // depth, which their distance to it cannot do.
        let bestIsHit_pi = false;
        let bestDepth_pi = -Infinity;
        // A buffer that takes the pointer for itself outranks anything else under the cursor:
        // a handle drawn over an object has to be grabbable, not lost behind it.
        let bestClaims_pi = false;
        // Where two handles overlap, one may say it should be the one taken. Depth cannot settle
        // it: an arrow pointing towards the viewer collapses onto the middle of its own gizmo and
        // its tip is nearer the eye than anything at the centre, so the small handle underneath
        // becomes unreachable at exactly the angles where it is most wanted.
        let bestPriority_pi = 0;
        // Whether the winning hit is on something that can be seen through.
        let bestSeeThrough_pi = false;
        let minx_pi = 100000.0;
        let miny_pi = 100000.0;
        let minz_pi = 100000.0;
        let minidx_pi = -1;
        let minj_pi = -1;

        //TODO - This needs to depend on whether spheres, surface, etc. are drawn.
        //       We will start with metaballs, displayBuffers need something other than atoms?

        let minsym = -1;
        //TODO- Do not ignore non-atom hovering with symmetry.
        let minsym_pi = -1;

        const defaultClickTol = 3.65 * this.zoom;

        /**
         * Whether a candidate the pointer is genuinely on beats the best hit so far.
         *
         * Nearer wins - except that a see-through 3D object loses to anything else genuinely
         * under the pointer, whatever the depths. A transparent sphere drawn round a molecule is
         * in front of every ribbon inside it, and ranked by depth alone it would take the hover
         * from all of them; what shows through it is what the pointer is on. Where nothing else
         * is under the pointer, the sphere is.
         */
        const hitBeats = (depth: number, seeThrough: boolean) =>
            seeThrough !== bestSeeThrough_pi ? !seeThrough : depth > bestDepth_pi

        /**
         * Weigh a mesh the ray genuinely crosses as a pick candidate: a surface or cavity
         * (pick_exact), or an instance of a 3D object (exact_instances, instancePick.ts).
         * `pickPointOf` names the pick point that stands for the face crossed; `seeThrough` says
         * the thing can be seen through, which ranks it below anything else genuinely under the
         * pointer (hitBeats).
         */
        const considerMeshHit = (idx: number, hit: MeshHit, pickPointOf: (seen: MeshCrossing) => number, seeThrough: boolean) => {
            // The chord the ray cuts through the mesh, in eye space, where a
            // larger z is nearer the viewer.
            //
            // Which end of it faces the viewer cannot be assumed from the order
            // of the two unprojected points: the one named "front" is in fact
            // the farther of the two. Nor can how far along the ray the mesh
            // lies be judged from them - they straddle only part of the visible
            // depth - so what is visible is decided here, against the clip
            // planes themselves.
            const entryTrans = vec3Create([0, 0, 0]);
            const exitTrans = vec3Create([0, 0, 0]);
            vec3.transformMat4(entryTrans, vec3Create(hit.entry.point), mvMatrix);
            vec3.transformMat4(exitTrans, vec3Create(hit.exit.point), mvMatrix);
            const entryZ = entryTrans[2];
            const exitZ = exitTrans[2];
            const nearestZ = Math.max(entryZ, exitZ);
            const farthestZ = Math.min(entryZ, exitZ);
            // Some of the chord has to lie within the slab for any of the mesh
            // to be on screen here...
            const onScreen = nearestZ > -this.gl_clipPlane1[3]
                          && farthestZ < this.gl_clipPlane0[3];
            // The face you are actually looking at: the nearer of the two,
            // unless the front clip plane has cut it away, in which case you
            // are seeing through to the far wall.
            const nearer = entryZ >= exitZ ? hit.entry : hit.exit;
            const further = entryZ >= exitZ ? hit.exit : hit.entry;
            const frontCutAway = nearestZ >= this.gl_clipPlane0[3];
            const seen = frontCutAway ? further : nearer;
            // ...and how near that face is, which is what ranks this candidate
            // against the others: `depth > bestDepth_pi` means nearer wins.
            //
            // The depth of the face `seen` above, for the same reason it is the
            // one picked. This was `Math.min(nearestZ, gl_clipPlane0[3])` - the
            // nearest part of the chord still inside the slab - which for a mesh
            // cut open by the front clip is the clip plane itself, the nearest
            // depth anything in the scene can have. A cut-open surface therefore
            // outranked every piece of geometry inside it: clip into a molecule
            // with a surface and a ribbon both shown, and hovering the ribbon lit
            // a patch of the surface's *back* wall instead, because that patch
            // was claiming to be at the very front.
            //
            // Scoring the far wall as far away is a trade, not purely a fix: a
            // pocket you have deliberately clipped into becomes harder to pick,
            // because anything inside it now wins. That is the right way round
            // for a ribbon inside a surface, which is the case this came from.
            const depth = frontCutAway ? farthestZ : nearestZ;
            // Which pickable piece that is. A mesh that knows where its
            // vertices came from names the residue at a corner of the triangle
            // the ray crossed; a mesh that is one whole thing - a cavity - has
            // only pick point zero, its centroid, which is what centring wants
            // however it was hit.
            const pickPoint = pickPointOf(seen);
            const claimsPointer = !!displayBuffers[idx].pick_info.claims_pointer
            const priority = displayBuffers[idx].pick_info.pick_priority ?? 0
            const claimsThis = claimsPointer;
            const beatsBest =
                claimsThis !== bestClaims_pi ? claimsThis
                : (claimsThis && priority !== bestPriority_pi) ? priority > bestPriority_pi
                : bestIsHit_pi ? hitBeats(depth, seeThrough)
                : true;
            if(beatsBest && onScreen){
                minidx_pi = idx;
                minj_pi = pickPoint;
                mindist_pi = 0;
                bestIsHit_pi = true;
                bestDepth_pi = depth;
                bestClaims_pi = claimsThis;
                bestPriority_pi = priority;
                bestSeeThrough_pi = seeThrough;
            }
        }

        for (let idx = 0; idx < displayBuffers.length; idx++) {
            // Per buffer, and computed before anything uses it. This used to be one variable
            // carried across the whole loop and reassigned part way through each iteration, so a
            // buffer's own tolerance never reached its own pick points and then leaked into every
            // buffer processed after it - which made picking depend on display-buffer order.
            const clickTol = displayBuffers[idx].clickTol ? displayBuffers[idx].clickTol : defaultClickTol;

            if(displayBuffers[idx].pick_info&&displayBuffers[idx].visible){
                // A mesh that asks to be tested exactly is not measured against sample points
                // at all: the ray is intersected with its own triangles, which the buffer
                // already keeps on this side for building its GL buffers from.
                //
                // The answer slots into the rule below without changing any of it. An
                // intersection reports a distance of zero and the depth of the point where the
                // ray enters, so two meshes the pointer is genuinely over are separated by
                // depth - the nearer wins, which is what occlusion means - while a mesh the
                // ray misses is not a candidate at all and cannot win on a near miss.
                //
                // This replaces a sampled approximation with a tolerance that had no right
                // value: too generous and something merely nearby stole the pick, too tight and
                // something behind could be picked through what was in front of it.
                if(displayBuffers[idx].pick_info.pick_exact){
                    const verts = displayBuffers[idx].triangleVertices?.[0]
                    const tris = displayBuffers[idx].triangleIndexs?.[0]
                    if(verts && tris && tris.length > 2){
                        // A mesh with many owners gets its triangles grouped by owner, each
                        // group with its own box, the first time it is hovered.
                        //
                        // Without it a surface is swept whole on every hover, because its
                        // bounding box is the molecule: 24 ms on a ribosome, against 0.08 ms
                        // grouped. Built here rather than when the pick information is made,
                        // so a surface nobody hovers costs nothing - the price is that the
                        // first hover after a surface is drawn pauses for about 60 ms at that
                        // size.
                        //
                        // A mesh that is one whole thing, like a cavity, has a single owner
                        // and would group into a single box, so it is left alone.
                        const pickInfo = displayBuffers[idx].pick_info
                        const ownerCount = pickInfo.pick_points?.length ?? 0
                        if(pickInfo.vertex_pick_points && ownerCount > 1 && !pickInfo.mesh_index){
                            pickInfo.mesh_index = buildMeshIndex(
                                verts, tris, pickInfo.vertex_pick_points, ownerCount)
                        }
                        const hit = rayMeshHit(
                            verts, tris,
                            modelPointArrayResultsFront, modelPointArrayResultsBack,
                            pickInfo.pick_bounds,
                            pickInfo.mesh_index
                        )
                        if(hit){
                            considerMeshHit(idx, hit, seen => {
                                // Which pickable piece that is. A mesh that knows where its
                                // vertices came from names the residue at a corner of the triangle
                                // the ray crossed; a mesh that is one whole thing - a cavity - has
                                // only pick point zero, its centroid, which is what centring wants
                                // however it was hit.
                                const vertexPickPoints = displayBuffers[idx].pick_info.vertex_pick_points
                                if(vertexPickPoints && seen.triangle > -1){
                                    const corner = tris[3 * seen.triangle]
                                    const owner = vertexPickPoints[corner]
                                    if(owner !== undefined && owner < 0xFFFFFFFF) return owner;
                                }
                                return 0;
                            // A see-through mesh gives way to anything else genuinely under the pointer: the bonds
                            // inside a transparent surface are what is looked at (outlineVisibility.ts)
                            }, !!displayBuffers[idx].transparent);
                        }
                    }
                } else if(displayBuffers[idx].pick_info.pick_points){
                    // A 3D object's instances, intersected exactly (instancePick.ts). Its sample
                    // points below still catch a near miss; a genuine hit outranks them all.
                    const exactInstances: ExactInstances | undefined = displayBuffers[idx].pick_info.exact_instances
                    if(exactInstances){
                        for(const { instance, hit } of instanceHits(exactInstances, modelPointArrayResultsFront, modelPointArrayResultsBack)){
                            considerMeshHit(idx, hit, () => instance * exactInstances.stride, exactInstances.seeThrough[instance]);
                        }
                    }
                    const pickSpans = displayBuffers[idx].pick_info.pick_spans
                    // How near a candidate has to be to count as under the cursor rather than
                    // merely nearby. A tube supplies its own radius; anything that does not keeps
                    // the plain nearest-to-the-ray rule.
                    const pickRadius = displayBuffers[idx].pick_info.pick_radius
                    const claimsPointer = !!displayBuffers[idx].pick_info.claims_pointer
                    // Only consulted between two claimed hits; everything else is unranked.
                    const priority = displayBuffers[idx].pick_info.pick_priority ?? 0
                    for (let j = 0; j < displayBuffers[idx].pick_info.pick_points.length; j++) {
                        const atx = displayBuffers[idx].pick_info.pick_points[j][0];
                        const aty = displayBuffers[idx].pick_info.pick_points[j][1];
                        const atz = displayBuffers[idx].pick_info.pick_points[j][2];
                        const p = vec3Create([atx, aty, atz]);

                        // A pick point is only a fair stand-in for something small. Where a buffer
                        // offers the extent of each pickable piece as a polyline, measure against
                        // that instead: a long section is then picked anywhere along it rather
                        // than only near its middle, and cannot win from behind just because its
                        // midpoint happens to lie nearer the ray.
                        const span = pickSpans ? pickSpans[j] : null
                        let distance
                        let testPoint = p
                        if (span && span.length >= 6) {
                            const [spanDistance, closest] = DistanceBetweenLineAndPolyline(
                                modelPointArrayResultsFront, modelPointArrayResultsBack, span
                            );
                            if (spanDistance >= 0 && closest) {
                                distance = spanDistance;
                                testPoint = vec3Create(closest);
                            } else {
                                distance = DistanceBetweenPointAndLine(modelPointArrayResultsFront, modelPointArrayResultsBack, p)[0];
                            }
                        } else {
                            distance = DistanceBetweenPointAndLine(modelPointArrayResultsFront, modelPointArrayResultsBack, p)[0];
                        }

                        // Clipped on the point actually measured, which for a span is the nearest
                        // point of the piece rather than its middle.
                        const atPosTrans = vec3Create([0, 0, 0]);
                        vec3.transformMat4(atPosTrans, testPoint, mvMatrix);
                        const azDot = this.gl_clipPlane0[3]-atPosTrans[2];
                        const bzDot = this.gl_clipPlane1[3]+atPosTrans[2];

                        // Eye space looks down -z, so the larger z is the nearer the viewer.
                        const depth = atPosTrans[2];
                        const isHit = pickRadius !== undefined && distance <= pickRadius;

                        // Two pieces that both contain the ray score the same zero, and distance
                        // alone then picks whichever happened to come first - which is how a
                        // section behind wins. Where both are pieces the cursor is over, let the
                        // nearer to the eye take it; in every other case the old rule stands, so
                        // nothing that does not supply a radius behaves differently.
                        // A claim only outranks while the cursor is genuinely on the thing;
                        // otherwise a handle anywhere within the click tolerance would swallow
                        // every pick in the scene. Where neither claims, the rule is as before.
                        const claimsThis = claimsPointer && isHit;
                        const beatsBest =
                            claimsThis !== bestClaims_pi ? claimsThis
                            : (claimsThis && priority !== bestPriority_pi) ? priority > bestPriority_pi
                            : (isHit && bestIsHit_pi) ? hitBeats(depth, false)
                            : distance < mindist_pi;

                        if (
                                distance < clickTol //* targetFactor //clickTol modified to reflect proximity to rptation origin
                                && beatsBest
                                && azDot > 0 //Beyond near clipping plane
                                && bzDot > 0 //In front of far clipping plan
                           ) {
                            minidx_pi = idx;
                            minj_pi = j;
                            mindist_pi = distance;
                            bestIsHit_pi = isHit;
                            bestDepth_pi = depth;
                            bestClaims_pi = claimsPointer && isHit;
                            bestPriority_pi = priority;
                            bestSeeThrough_pi = false;
                        }
                    }
                }
            }
            if (!displayBuffers[idx].visible) {
                continue;
            }
            const drawsAtoms = !displayBuffers[idx].pick_info?.pick_points;
            for (let j = 0; j < displayBuffers[idx].atoms.length; j++) {

                const atx = displayBuffers[idx].atoms[j].x;
                const aty = displayBuffers[idx].atoms[j].y;
                const atz = displayBuffers[idx].atoms[j].z;
                const p = vec3Create([atx, aty, atz]);

                const dpl = DistanceBetweenPointAndLine(modelPointArrayResultsFront, modelPointArrayResultsBack, p);

                const atPosTrans = vec3Create([0, 0, 0]);
                vec3.transformMat4(atPosTrans, p, mvMatrix);
                const azDot = this.gl_clipPlane0[3]-atPosTrans[2];
                const bzDot = this.gl_clipPlane1[3]+atPosTrans[2];

                if (
                        dpl[0] < clickTol //* targetFactor //clickTol modified to reflect proximity to rptation origin
                        && dpl[0] < mindist //closest click seen
                        && azDot > 0 //Beyond near clipping plane
                        && bzDot > 0 //In front of far clipping plan
                   ) {
                    minidx = idx;
                    minj = j;
                    mindist = dpl[0];
                }
                if (drawsAtoms && dpl[0] < clickTol && (drawn === null || dpl[0] < drawn.dist) && azDot > 0 && bzDot > 0) {
                    drawn = { idx, j, dist: dpl[0], eyeZ: atPosTrans[2], sym: -1, pos: null };
                }
            }
            let isym = 0;
            displayBuffers[idx].symmetryAtoms.forEach(symmats => {
                let j = 0;
                symmats.forEach(symmat => {
                    const p = symmat.pos;
                    const dpl = DistanceBetweenPointAndLine(modelPointArrayResultsFront, modelPointArrayResultsBack, p);
                    const atPosTrans = vec3Create([0, 0, 0]);
                    vec3.transformMat4(atPosTrans, p, mvMatrix);
                    const azDot = this.gl_clipPlane0[3]-atPosTrans[2];
                    const bzDot = this.gl_clipPlane1[3]+atPosTrans[2];
                    if (
                        dpl[0] < clickTol //* targetFactor //clickTol modified to reflect proximity to rptation origin
                        && dpl[0] < mindist //closest click seen
                        && azDot > 0 //Beyond near clipping plane
                        && bzDot > 0 //In front of far clipping plan
                    ) {
                    minidx = idx;
                    minj = j;
                    mindist = dpl[0];
                    minsym = isym;
                    minx = p[0];
                    miny = p[1];
                    minz = p[2];
                    }
                    if (drawsAtoms && dpl[0] < clickTol && (drawn === null || dpl[0] < drawn.dist) && azDot > 0 && bzDot > 0) {
                        drawn = { idx, j, dist: dpl[0], eyeZ: atPosTrans[2], sym: isym, pos: [p[0], p[1], p[2]] };
                    }
                    j++;
                })
                isym++;
            })
        }

        // An atom drawn as an atom, unless behind the face of the mesh the ray hit, is what the
        // pointer is on: bonds beside or in front of a ribbon, a ligand in a pocket of a surface.
        // The two picks are made independently, and the mesh channel would otherwise report the
        // ribbon or the pocket wall behind - lit, labelled, and (MainContainer letting a mesh
        // outrank an atom of its own molecule) taking the hover from the atom altogether. So the
        // drawn atom is reported, in place of an atom that only rides along with a mesh for
        // picking (the ribbon's own, at the same place), and the mesh is dropped.
        //
        // Over a mesh the pointer is genuinely on, the atom has to be under the pointer too, not
        // merely within the click tolerance (four ångströms at the usual zoom): a ribbon clicked
        // beside a ligand's bonds is the ribbon. ATOM_ON_MESH_DISTANCE, about half a bond at the
        // usual zoom, scales with the zoom as the tolerance does; a pointer anywhere along a
        // drawn bond is that near one of its atoms.
        //
        // A drawn atom behind the face, or off to the side of the pointer, keeps the old
        // arrangement: the nearest atom of any buffer, both reported, and the mesh preferred for
        // its own molecule - not a hidden atom of another molecule taking the hover from the
        // ribbon in front of it. ATOM_FRONT_SLACK is about a drawn atom's radius: an atom whose
        // front is level with the face is in front of it.
        const ATOM_FRONT_SLACK = 0.5
        const ATOM_ON_MESH_DISTANCE = 1.0 * this.zoom
        const meshHit = minidx_pi > -1 && bestIsHit_pi
        const drawnWins = drawn !== null && (!meshHit
            || (drawn.dist <= ATOM_ON_MESH_DISTANCE && drawn.eyeZ + ATOM_FRONT_SLACK >= bestDepth_pi))
        if(drawnWins){
            minidx = drawn.idx;
            minj = drawn.j;
            mindist = drawn.dist;
            minsym = drawn.sym;
            [minx, miny, minz] = drawn.pos ?? [100000.0, 100000.0, 100000.0];
            if(meshHit){
                minidx_pi = -1;
                minj_pi = -1;
            }
        }

        // Last, 1 if the pointer is genuinely on the mesh piece reported rather than near it, else
        // 0: what a click needs to know before letting it speak over an atom (doMouseUp).
        return [minidx,minj,mindist,minsym,minx,miny,minz,minidx_pi,minj_pi,mindist_pi,minsym_pi,minx_pi,miny_pi,minz_pi, minidx_pi > -1 && bestIsHit_pi ? 1 : 0];

    }

    hoverDebounceTimeout: NodeJS.Timeout | null = null;
    /**
     * Where the pointer was (client coordinates) when the hover last reported what it was over,
     * or null when nothing is reported: hovering off, the pointer gone. A right click there can
     * go by the store's hoveredAtom, the hover's verdict (RightClickDetail.hoverIsHere).
     */
    hoveredAt: [number, number] | null = null;
    /**
     * The label a buffer claimed the pointer with, while a drag on it is in progress.
     *
     * Opaque here. The renderer's only interest is that while this is set, the pointer belongs
     * to whoever claimed it and must not turn the camera.
     */
    pointerClaim: { tag: string; bufferId: string } | null = null;

    /**
     * How much of a sectioned mesh counts as one thing at the current zoom.
     *
     * Written once per draw and read by the highlight and by the pick, so that the two never
     * disagree. It also carries the hysteresis: the decision depends on what it was last time,
     * which is why it is remembered here rather than worked out afresh at each use.
     */
    pickLevel: number = 0;

    /**
     * True while a picture is being taken, so that nothing the pointer is over appears in it.
     *
     * The hover is a pointer artefact - a lit ribbon section, a lit instance, an orange overlay on
     * a surface, the hover spheres - and none of it belongs in a screenshot, a keyframe thumbnail
     * or an exported movie frame. It is read by drawTriangles and, for the WebGPU renderer, by
     * hoverHighlight, which are the only two places that decide what a hover lights.
     *
     * A flag rather than clearing the hover, which is what the screenshot button used to do: the
     * hover lives in three places at once - this component's own state (what the pick wrote), the
     * store's hoveredSection (what the sequence viewer asked for) and the "hover" style buffers -
     * so clearing meant clearing all three and then hoping no redraw put them back before the
     * capture. It usually worked, which is the worst kind of usually. This cannot race, it cannot
     * miss one of the three, and it leaves the user still pointing at whatever they were pointing
     * at when the picture was taken.
     *
     * Set it around a capture with `withoutHover`, which puts it back however the capture ends.
     */
    hoverSuppressed: boolean = false;

    /**
     * Forget what the pointer is over: when it leaves the canvas, and when atom hovering is
     * turned off (MoorhenWebMG), since nothing else would clear what was lit. See hoverReset.ts.
     *
     * @returns whether anything was lit
     */
    clearHover(): boolean {
        return clearRendererHover(this);
    }

    /**
     * Take a picture with no hover in it, and leave the hover as it was.
     *
     * @param capture draws and reads back; anything it draws has the highlight suppressed.
     */
    async withoutHover<T>(capture: () => Promise<T> | T): Promise<T> {
        const wasSuppressed = this.hoverSuppressed;
        this.hoverSuppressed = true;
        try {
            return await capture();
        } finally {
            this.hoverSuppressed = wasSuppressed;
            // The view on screen still has a pointer over it, so put the highlight back.
            if (!this.hoverSuppressed) this.drawScene();
        }
    }

    doHover(event, self) {
        doHover(this, event)
    }

    doWheel(event) {
        doWheel(this, event)
    }

    drawLineMeasures(invMat) {
        drawLineMeasures(this, invMat)
    }

    drawCrosshairs(invMat,ratioMult=1.0) {
        drawCrosshairs(this, invMat, ratioMult)
    }

    drawMouseTrack() {
        drawMouseTrack(this)
    }

    drawFPSMeter() {
        drawFPSMeter(this)
    }

    drawTextOverlays(invMat,ratioMult=1.0,font_scale=1.0) {
        drawTextOverlays(this, invMat, ratioMult, font_scale)
    }

    canvasPointToGLPoint(point) {
        const mat_width = 48;
        const mat_height = 48;
        const x = ((point.x/this.gl.viewportWidth  * getDeviceScale())-0.5)*mat_width;
        const y = ((point.y/this.gl.viewportHeight * getDeviceScale())-0.5)*mat_height;
        return {x:x,y:y};
    }

    getMouseXYGL(evt,canvas){
        let x;
        let y;
        const e = evt;
        if (e.pageX || e.pageY) {
            x = e.pageX;
            y = e.pageY;
        }
        else {
            x = e.clientX;
            y = e.clientY;
        }

        const offset = getOffsetRect(canvas);

        x -= offset.left;
        y -= offset.top;

        return this.canvasPointToGLPoint({x:x,y:y});
    }

    doMouseUpMeasure(evt, self) {
        doMouseUpMeasure(this, evt)
    }

    doMouseDownMeasure(evt, self) {
        doMouseDownMeasure(this, evt)
    }

    doMouseMoveMeasure(evt, self) {
        doMouseMoveMeasure(this, evt)
    }

    doMouseUp(event, self) {
        doMouseUp(this, event)
    }

    drawSceneDirty() {
    }

    drawSceneIfDirty() {
        const activeMoleculeMotion = (this.activeMolecule != null) && (this.activeMolecule.representations.length > 0) ;
        if (this.activeMolecule) {
            if (this.activeMolecule.representations) {
                const dispObjs: moorhen.DisplayObject[][] = this.activeMolecule.representations.filter(item => item.style !== 'transformation').map(item => item.buffers)
                for (const value of dispObjs) {
                    for (let ibuf = 0; ibuf < value.length; ibuf++) {
                        if(!value[ibuf].transformMatrixInteractive){
                           value[ibuf].transformMatrixInteractive = [
                           1.0, 0.0, 0.0, 0.0,
                           0.0, 1.0, 0.0, 0.0,
                           0.0, 0.0, 1.0, 0.0,
                           0.0, 0.0, 0.0, 1.0,
                           ];
                        }
                        if(!value[ibuf].transformOriginInteractive){
                           value[ibuf].transformOriginInteractive = [0.0,0.0,0.0];
                        }
                    }
                }
            }
        }
        if (this.doRedraw||activeMoleculeMotion) {
            this.doRedraw = false;
            this.drawScene();
        }
    }

    reContourMaps() : void {
    }

    doMiddleClick(evt, self) {
        doMiddleClick(this, evt)
    }

    doDoubleClick(event, self) {
        doDoubleClick(this, event)
    }

    setDraggableMolecule(molecule: moorhen.Molecule): void {
        this.draggableMolecule = molecule
    }

    mouseMoveAnimateTrack(force,count){
        if(count===0||(this.cancelMouseTrack&&!force)){
            return;
        }
        this.drawScene()
        this.cancelMouseTrack = false;
        requestAnimationFrame(this.mouseMoveAnimateTrack.bind(this,false,count-1));
    }

    calculate3DVectorFrom2DVector(inp) {
        //What is this method for?
        const [dx,dy] = inp;
        const theVector = vec3.create();
        vec3.set(theVector, dx, dy, 0.0);
        const invQuat = quat4.create();
        quat4Inverse(this.myQuat, invQuat);
        const invMat = quatToMat4(invQuat);
        vec3.transformMat4(theVector, theVector, invMat);
        vec3.scale(theVector, theVector, this.zoom*getDeviceScale() * 48. / this.canvas.height);
        return theVector;
    }

    doMouseMove(event, self) {
        doMouseMove(this, event)
    }

    doMouseDown(event, self) {
        doMouseDown(this, event)
    }

    handleKeyUp(event, self) {
        handleKeyUp(this, event)
    }

    handleKeyDown(event, self) {
        handleKeyDown(this, event)
    }

    makeCircleCanvas(text, width, height, circleColour) {
        makeCircleCanvas(this, text, width, height, circleColour)
    }

    // Puts text in center of canvas.
    makeTextCanvas(text:string, width:number, height:number, textColour:string, font?:string)  : [number,CanvasRenderingContext2D] {
        return makeTextCanvas(this, text, width, height, textColour, font)
    }

}
