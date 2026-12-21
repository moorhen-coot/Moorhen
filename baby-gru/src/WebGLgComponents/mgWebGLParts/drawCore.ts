import * as vec3 from 'gl-matrix/vec3';
import * as quat4 from 'gl-matrix/quat';
import * as mat4 from 'gl-matrix/mat4';
import { slabNearFar, focalPlaneDepth, baseProjection, zoomScaleFor, CameraFrame, viewProjection } from './projection';
import { gatherTextOverlays } from './overlays';
import type { ExternalRenderer } from '../externalRenderer';
import * as mat3 from 'gl-matrix/mat3';
import { quatToMat4, quat4Inverse } from '../quatToMat4.js';
import { vec3Create, NormalizeVec3, vec3Cross } from '../mgMaths.js';
import type { MGWebGL } from '../mgWebGL';
import { advanceCamera } from './cameraAnimations';
import { isInvisible, shouldCastShadow } from '../objectFade';
import { beginDepthOnlyPass } from '../shadowPass';
import { levelForHeight, visibleHeight, ownerMaskForLevel } from '../../utils/pickLevel';
import { highlightSiblings } from '../highlightGroup';
import { glTextureFor } from '../textureRegistry';
import { beginGpuTimer, endGpuTimer, recordFrame, renderStats, waitForGpu } from './renderStats';
import { ensureDepthPeelResolveBuffer, resolveDepthPeelResolveBuffer } from './framebuffers';
import { SCREENSHOT_HARD_SHADOW_RADIUS_TEXELS, SCREENSHOT_SOFT_SHADOW_TARGET_TEXELS, SOFT_SHADOW_TARGET_TEXELS, fitShadowFrustum, lightAxes, radiusAbout, softShadowRegion } from '../shadowFrustum';
import { anaglyphChannels } from '../anaglyph';
import { shadowPlaneMatrix, smoothShadowBias } from '../shadowPlane';
import { leftOutOfPicture } from '../hoverSuppression';
import { instanceRunToLight } from '../instanceRuns';
import { type HoverOutlineSource, drawHoverOutline, hoverOutlineSettings, selectionFillColour } from '../hoverOutline';
import { SELECTED_MASK, SELECTED_POINT, selectionTextures } from '../meshSelection';
import { type ClipCapSource, drawClipCaps } from '../clipCaps';
import { hoverRunBuffers, selectionRunBuffers, whatShows } from '../outlineVisibility';
import { gateHoverLit, hoveredCopyOf, symmetryCopies } from '../symmetryHover';
import { symmetryCopyAlpha } from './bufferDraw';

/** A mesh's influence lists as WebGL textures, and each texture's width */
type InfluenceTextures = { point: unknown; pointWidth: number; weight: unknown; weightWidth: number; offset: unknown; offsetWidth: number };
import { anyOverlayBehindScene } from '../../store/overlaysSlice';

/**
 * Whether this frame has a see-through background: a screenshot with a transparent background,
 * or the canvas while 2D objects are drawn behind the scene (transparentLiveBackground).
 */
export function seeThroughBackground(self: MGWebGL): boolean {
    return self.renderToTexture ? !!self.transparentScreenshotBackground : !!self.transparentLiveBackground
}

/**
 * What the background is cleared to.
 *
 * - See-through (seeThroughBackground): nothing at all, alpha and colour 0. Everything drawn over
 *   it - antialiased edges, blended surfaces, the fog's fade - then comes out premultiplied, which
 *   is what the canvas composites and what a screenshot straightens as it reads it back. (A
 *   transparent screenshot used to clear to the background's colour with alpha 0, which left a
 *   fringe of that colour round every edge.) The 2D overlay paints the background's colour under
 *   the canvas.
 * - Otherwise the background's colour, with `opaqueAlpha` if given, else its own alpha.
 */
export function backgroundClearColour(self: MGWebGL, opaqueAlpha?: number): [number, number, number, number] {
    const bg = self.background_colour
    if (seeThroughBackground(self)) return [0.0, 0.0, 0.0, 0.0]
    return [bg[0], bg[1], bg[2], opaqueAlpha ?? bg[3]]
}

/**
 * Tell the scene's fragment shaders whether to fog by fading out (a see-through background) or
 * by mixing towards the fog colour: the fogFade uniform (anaglyph-colour-snippet.js). Set only in
 * programs whose value differs, so a frame where nothing changed makes no GL calls.
 */
function setFogFade(self: MGWebGL, on: boolean): void {
    const gl = self.gl;
    const value = on ? 1 : 0;
    let current: WebGLProgram | null | undefined;
    const programs = self as unknown as Record<string, unknown>;
    for (const key of Object.keys(programs)) {
        if (!key.startsWith("shaderProgram")) continue;
        const program = programs[key] as (WebGLProgram & { fogFade?: WebGLUniformLocation | null, fogFadeValue?: number }) | null;
        if (!program || typeof WebGLProgram === "undefined" || !(program instanceof WebGLProgram)) continue;
        if (program.fogFadeValue === value) continue;
        if (program.fogFade === undefined) program.fogFade = gl.getUniformLocation(program, "fogFade");
        program.fogFadeValue = value;
        if (!program.fogFade) continue;
        if (current === undefined) current = gl.getParameter(gl.CURRENT_PROGRAM);
        gl.useProgram(program);
        gl.uniform1f(program.fogFade, value);
    }
    if (current !== undefined) gl.useProgram(current);
}

/** A bounding box over the shadow casters, with the diagonal the rest of the renderer calls the atom span. */
interface ShadowCasterBounds {
    min: [number, number, number];
    max: [number, number, number];
    span: number;
}

/**
 * The box containing everything that can cast a shadow, cached.
 *
 * This walks every atom of every visible buffer, and it used to do so on every shadowed frame -
 * a nested forEach over a hundred thousand atoms for a ribosome, sixty times a second, to
 * recompute a box that only changes when the geometry does. The cache is keyed on the identity of
 * the atom arrays themselves: a rebuilt representation brings new arrays, and nothing else needs
 * to remember to invalidate anything.
 */
function shadowCasterBounds(self: MGWebGL, displayBuffers: any[]): ShadowCasterBounds {
    const sources: any[] = [];
    displayBuffers.forEach(buffer => {
        if (buffer.visible && buffer.atoms && buffer.atoms.length > 0) sources.push(buffer.atoms);
    });

    const cached = (self as any)._shadowCasterBounds;
    if (cached && cached.sources.length === sources.length
        && cached.sources.every((atoms: any, i: number) => atoms === sources[i])) {
        return cached.bounds;
    }

    let min_x = Infinity, max_x = -Infinity;
    let min_y = Infinity, max_y = -Infinity;
    let min_z = Infinity, max_z = -Infinity;
    sources.forEach(atoms => {
        atoms.forEach((atom: { x: number; y: number; z: number }) => {
            if (atom.x > max_x) max_x = atom.x;
            if (atom.x < min_x) min_x = atom.x;
            if (atom.y > max_y) max_y = atom.y;
            if (atom.y < min_y) min_y = atom.y;
            if (atom.z > max_z) max_z = atom.z;
            if (atom.z < min_z) min_z = atom.z;
        });
    });

    // Nothing with atoms in it - a map or an imported mesh on its own. An empty box about the
    // origin gives a caster radius that the frustum reads as "no casters", and it then fits
    // itself to the view, which is the right answer rather than a guess at 1e5.
    if (!(min_x <= max_x)) {
        min_x = max_x = min_y = max_y = min_z = max_z = 0;
    }

    const span = Math.min(1000.0, Math.sqrt(
        (max_x - min_x) * (max_x - min_x)
        + (max_y - min_y) * (max_y - min_y)
        + (max_z - min_z) * (max_z - min_z)));

    const bounds: ShadowCasterBounds = {
        min: [min_x, min_y, min_z], max: [max_x, max_y, max_z], span,
    };
    (self as any)._shadowCasterBounds = { sources, bounds };
    return bounds;
}

/**
 * WHO OWNS WHICH TEXTURE UNIT
 *
 * Written down because getting it wrong does not look like a texture bug. A sampler uniform that
 * is never assigned reads as unit 0, and two samplers of *different types* on one unit - a
 * sampler2D and a sampler2DShadow, say - fail draw-time validation outright, so every draw in the
 * frame is discarded and the screen goes empty. There is nothing in the picture to point at the
 * unit, and the console says only "Two textures of different types use the same sampler location".
 *
 *   0  the general-purpose unit: peel layers, text and circle canvases, G-buffers, post-process
 *      inputs. Bound and rebound twenty-odd times a frame.
 *   1  second input to the two-input passes: colour peel, normals, blurred colour.
 *   2  third input: SSAO noise, depth for the depth-of-field composite.
 *   3  DEPTH_PEEL_TEXTURE_UNIT, and the second depth texture of the blur passes.
 *   4  glTF base colour.
 *   5  OPAQUE_DEPTH_TEXTURE_UNIT.
 *   6  SHADOW_TEXTURE_UNIT.
 *   7-9 the G-buffer attachments during the SSAO pass, and the hover influence textures.
 *  10  glTF normal map (NORMAL_MAP_TEXTURE_UNIT).
 *  11  glTF metallic-roughness map (METALLIC_ROUGHNESS_TEXTURE_UNIT).
 */

/**
 * Texture unit the shadow map is read from during the lit pass.
 *
 * Its own unit, not the shared unit 0: the comparison sampler below has to stay bound for as long
 * as the shadow map is being read, and a sampler with depth comparison turned on would corrupt
 * every ordinary read made through the same unit.
 *
 * It was 5 to begin with, on the strength of a comment three hundred lines down saying units 0-4
 * and 7-9 were taken. 5 is the opaque depth the peel pass reads, which only exists while something
 * is transparent - so solid geometry vanished the moment anything was given an opacity below 1,
 * and was fine the rest of the time. Hence the table above.
 */
const SHADOW_TEXTURE_UNIT = 6;

/**
 * How far, in model units, the triangle shaders move the point a vertex is looked up at in the
 * shadow map out along its normal (shadowNormalOffset in triangle-vertex-shader.js): a texel and a
 * half of a map `width` texels wide. The texture matrix maps model space to the map's 0..1, so the
 * length of its first row is map units per model unit (the light's projection is orthographic and
 * the same scale across). WebGPU does the same in previewShaders.ts (finish).
 */
export function shadowNormalOffset(textureMatrix: ArrayLike<number>, width: number): number {
    const perUnit = Math.hypot(textureMatrix[0], textureMatrix[4], textureMatrix[8]);
    return perUnit > 0 ? 1.5 / width / perUnit : 0;
}

/** The triangle fragment shader's flat shadow bias, in normalised light depth (lookup in triangle-fragment-shader.js). */
const SCENE_SHADOW_BIAS = 0.005;

const shadowPlaneScratch = new Float32Array(9);

/**
 * The receiver-plane matrix and smooth bias the triangle shaders follow a surface's normal with
 * (shadow-plane-snippet.js; shadowPlane.ts says why), for a shadow map at `textureMatrix`. Programs
 * without them - lines have no normal, spheres their own plane - are left alone.
 */
function setShadowPlaneUniforms(gl: WebGLRenderingContext, program: any, textureMatrix: ArrayLike<number>): void {
    if (program.shadowPlaneMatrix) gl.uniformMatrix3fv(program.shadowPlaneMatrix, false, shadowPlaneMatrix(textureMatrix, shadowPlaneScratch));
    if (program.smoothShadowBias) gl.uniform1f(program.smoothShadowBias, smoothShadowBias(textureMatrix, SCENE_SHADOW_BIAS));
    if (program.shadowPlaneFromNormal) gl.uniform1i(program.shadowPlaneFromNormal, program.shadowPlaneMatrix ? 1 : 0);
}

/** Where a mesh's glTF normal map is read from. */
const NORMAL_MAP_TEXTURE_UNIT = 10;

/** Where a mesh's glTF metallic-roughness map is read from. */
const METALLIC_ROUGHNESS_TEXTURE_UNIT = 11;

/**
 * Everything a program built from the triangle fragment shader has to be told, per draw.
 *
 * ONE PLACE, BECAUSE THE LIST KEEPS GROWING AND THE PROGRAMS ARE NOT OBVIOUS
 *
 * `mgWebGL.initShaders` pairs that one fragment shader with three different vertex shaders, so it
 * backs six programs: the triangle pair, the instanced pair, **and the thick-lines-normal pair**.
 * Nothing in the shader source says so - you have to read the `init*Shaders(vertexShader,
 * fragmentShader, gl)` call sites to find out - and the lines programs are the ones everybody
 * forgets, because "lines" does not sound like something drawn with the triangle shader. (It is:
 * lines are triangles here, for thickness.)
 *
 * Both uniforms below have now gone missing on the lines program once each, in separate pieces of
 * work, and both times the result was that lit lines vanished completely while everything else
 * looked perfect:
 *
 *   - `alphaMultiplier` unwritten is **0.0**, so every fragment's alpha is multiplied by zero.
 *   - `ShadowMap` unassigned is unit **0**, and unit 0 holds ordinary colour textures. A
 *     `sampler2DShadow` sharing a unit with a `sampler2D` fails draw-time validation outright -
 *     "Two textures of different types use the same sampler location" - and every draw in the
 *     frame is discarded. It was only ever safe before because `ShadowMap` was a plain
 *     `sampler2D` like its neighbours.
 *
 * Neither failure resembles a uniform from the outside, and neither is logged anywhere obvious.
 * So the rule is mechanical: if you draw with a program built from the triangle fragment shader,
 * call this immediately after `useProgram`, and if you add a uniform to that shader, add it here.
 *
 * @param program must already be the current program; these are uniform writes.
 */
/**
 * The fade of what is drawn next with a program built from the lines fragment shader (the map
 * mesh, through the thick-lines program).
 *
 * Unlike the triangle programs, these two are also used by draws that know nothing of a fade - the
 * axes, the crosshairs, the overlays - and a uniform stays as it was last written. So whoever
 * writes a fade here writes 1.0 again once its buffer is drawn.
 *
 * @param program must already be the current program; this is a uniform write.
 */
function setLinesFade(self: MGWebGL, program: any, alphaMultiplier: number): void {
    if (program.alphaMultiplier != null) {
        self.gl.uniform1f(program.alphaMultiplier, alphaMultiplier);
    }
}

function setTriangleFragmentUniforms(
    self: MGWebGL, program: any, alphaMultiplier: number, viewDependentTransparency = false, solid = false,
): void {
    if (program.ShadowMap != null) {
        self.gl.uniform1i(program.ShadowMap, SHADOW_TEXTURE_UNIT);
    }
    if (program.alphaMultiplier != null) {
        self.gl.uniform1f(program.alphaMultiplier, alphaMultiplier);
    }
    // Alongside the fade and for the same reason: every program built from the triangle fragment
    // shader declares it, so every one of them has to be told. Defaulted here as well as in the
    // shader, so a caller that has no opinion writes the identity rather than leaving whatever the
    // last draw set.
    if (program.viewDependentTransparency != null) {
        self.gl.uniform1i(program.viewDependentTransparency, viewDependentTransparency ? 1 : 0);
    }
    // Their own units whether or not anything is bound there, so that an unassigned sampler
    // never lands on unit 0 alongside whatever that holds. The flags that say whether to sample
    // them are set per sub-buffer, in the triangle loop.
    if (program.normalTexture != null) {
        self.gl.uniform1i(program.normalTexture, NORMAL_MAP_TEXTURE_UNIT);
    }
    if (program.metallicRoughnessTexture != null) {
        self.gl.uniform1i(program.metallicRoughnessTexture, METALLIC_ROUGHNESS_TEXTURE_UNIT);
    }
    // With a see-through background the fog fades the alpha, and then solid geometry must not
    // blend: everything already drawn behind it - back faces, the overlapping strips of a ribbon,
    // other atoms - showed through the faded surface as stripes and a grey cast. So, as WebGPU's
    // opaque pipelines do, a solid draw replaces what is there, premultiplied (fogPremultiplied),
    // and only what is really see-through blends. Only while GLrender says so (fadeReplaceSolid):
    // the depth-peel layers draw with blending off already and are composited straight.
    if (self.fadeReplaceSolid) {
        if (solid) self.gl.disable(self.gl.BLEND)
        else self.gl.enable(self.gl.BLEND)
    }
    if (program.fogPremultiplied === undefined) program.fogPremultiplied = self.gl.getUniformLocation(program, "fogPremultiplied")
    if (program.fogPremultiplied != null) {
        self.gl.uniform1f(program.fogPremultiplied, self.fadeReplaceSolid && solid ? 1 : 0)
    }
}

/**
 * Bind one of a mesh's textures (a base colour, a normal map, a metallic-roughness map) to its
 * unit and point its sampler there, leaving that unit active. False, and nothing bound, when the
 * mesh has no such texture, the program no such sampler, or the id does not resolve - which callers
 * treat as "draw without it".
 */
function bindSurfaceMap(self: MGWebGL, id: string | undefined, unit: number, sampler: WebGLUniformLocation | null): boolean {
    if (!id || sampler == null) return false;
    const texture = glTextureFor(self.gl, id);
    if (!texture) return false;
    self.gl.uniform1i(sampler, unit);
    self.gl.activeTexture(self.gl.TEXTURE0 + unit);
    self.gl.bindTexture(self.gl.TEXTURE_2D, texture);
    return true;
}

/** Where the previous peel layer's depth is read from. */
const DEPTH_PEEL_TEXTURE_UNIT = 3;

/** Where the opaque layer's depth is read from while peeling the transparent layers. */
const OPAQUE_DEPTH_TEXTURE_UNIT = 5;

/**
 * A sampler that does the depth comparison in the texture unit.
 *
 * This is what makes the lookup hardware PCF: with COMPARE_REF_TO_TEXTURE and LINEAR filtering,
 * one fetch compares against four texels and returns the blend, where the shader previously did
 * one NEAREST fetch and compared by hand - so every texel boundary was a hard step.
 *
 * A sampler object rather than parameters on the texture itself, because the shadow-depth debug
 * view reads the same texture as an ordinary sampler2D to display it; comparison state set on the
 * texture would make that read undefined. Sampler state belongs to the unit, so the two uses do
 * not collide.
 */
function shadowComparisonSampler(self: MGWebGL): WebGLSampler | null {
    if (!self.WEBGL2) return null;
    const gl = self.gl as WebGL2RenderingContext;
    const held = (self as any)._shadowComparisonSampler;
    if (held) return held;
    const sampler = gl.createSampler();
    gl.samplerParameteri(sampler, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
    gl.samplerParameteri(sampler, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.samplerParameteri(sampler, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.samplerParameteri(sampler, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    gl.samplerParameteri(sampler, gl.TEXTURE_COMPARE_MODE, gl.COMPARE_REF_TO_TEXTURE);
    // LEQUAL, so the lookup returns 1.0 where the fragment is in front of what the light saw -
    // lit - which is the polarity the shader already expected of its hand-rolled test.
    gl.samplerParameteri(sampler, gl.TEXTURE_COMPARE_FUNC, gl.LEQUAL);
    (self as any)._shadowComparisonSampler = sampler;
    return sampler;
}

/**
 * The scale drawScene applies to pMatrix after choosing a projection.
 *
 * The ordinary projection is built with a fixed half-height of 24 and then scaled by the zoom
 * here; the shadow pass has to know the same number so it can state its frustum in angstrom and
 * have it survive. One function so the two cannot drift - they had already, which is what the old
 * `excess += 150; // ?? It works.` was compensating for.
 */
function projectionZoomScale(self: MGWebGL, ratio: number): number {
    // The same number GLrender scales pMatrix by (zoomScaleFor(frame)), from the same frame.
    return zoomScaleFor(cameraFrame(self, ratio));
}

/**
 * The hot render core - drawScene orchestrates the frame (framebuffer setup,
 * passes, post-processing), drawTriangles draws all molecular geometry, and
 * drawPeel does depth-peeled order-independent transparency - moved out of
 * MGWebGL (following the viewTransforms/framebuffers/bufferDraw pattern). All
 * GL state, buffers, shaders and the many draw/setup helpers they call stay on
 * the instance, reached through the explicit `self` parameter.
 *
 * This file is large but is one cohesive module: the two sections below are a
 * single mutually-recursive pipeline, so they deliberately stay together rather
 * than split into two files (which would only create a circular import):
 *
 *   1. GEOMETRY & FRAME     - drawPeel, drawTriangles, drawScene, applySymmetryMatrix
 *   2. PASSES & POST-PROCESS - bindFramebufferDrawBuffers, getMultiViewInfo,
 *                              textureBlur, depthBlur, GLrender
 *
 * The coupling that keeps them one module: drawScene calls into the passes
 * (GLrender / depthBlur / textureBlur / getMultiViewInfo), and GLrender calls
 * back into drawTriangles - a genuine cycle, not an accident of layout.
 */

// ============================================================================
// SECTION 1 - GEOMETRY & FRAME
// ============================================================================


/**
 * The nearest transparent layer's depth texture, or null when there is no such thing.
 *
 * The blur passes read the opaque layer's depth, which under peelOpaqueSeparately is layer 0. A
 * pixel showing only a transparent surface therefore has no depth at all there - the buffer still
 * holds its cleared 1.0 - and the blur treats it as empty background. This supplies layer 1, the
 * nearest transparent layer, as a fallback for exactly those pixels.
 *
 * Without peelOpaqueSeparately, layer 0 already holds whatever is frontmost including transparent
 * geometry, so there is nothing to fall back to and this returns null.
 */
function transparentDepthLayer(self: MGWebGL): WebGLTexture | null {
    const canFallBack = self.doPeel && self.peelOpaqueSeparately && self.WEBGL2
        && self.depthPeelDepthTextures && self.depthPeelDepthTextures.length > 1;
    return canFallBack ? self.depthPeelDepthTextures[1] : null;
}

export function drawPeel(self: MGWebGL, theShaders,doClear=true,ratioMult=1.0){
        let invMat
            // Sized to the surface being drawn into rather than a fixed square.
            //
            // These were 2048x2048 on screen and 4096x4096 for capture, whatever the canvas. On
            // a 1854x1468 canvas that meant every layer rendered 1.54 times the canvas area -
            // and resampled in both directions at once, undersampling the width while
            // oversampling the height - so it was blurrier and more expensive at the same time.
            // Four layers came to six times an ordinary frame's pixels before anything was
            // composited.
            //
            // recreateDepthPeelBuffers now rebuilds when the size or the count changes, so the
            // explicit teardown that used to be needed when switching to capture has gone with
            // it, along with the resize bug it hid: the old early-out left the layers at
            // whatever size the window was when transparency was first turned on.
            const peelLayers = self.depthPeelLayers ?? 4;
            if(self.renderToTexture) {
                self.recreateDepthPeelBuffers(self.rttFramebuffer?.width ?? 4096,
                                              self.rttFramebuffer?.height ?? 4096, peelLayers);
            } else {
                self.recreateDepthPeelBuffers(self.gl.viewportWidth, self.gl.viewportHeight, peelLayers);
            }

            if(doClear) self.gl.clear(self.gl.DEPTH_BUFFER_BIT|self.gl.COLOR_BUFFER_BIT);
            const ratio = 1.0

            if(self.depthPeelFramebuffers.length>0&&self.depthPeelFramebuffers[0].width>0&&self.depthPeelFramebuffers[0].height>0){

                self.gl.enable(self.gl.DEPTH_TEST);
                // Named at the top of this file, with the rest of the unit allocation, rather
                // than here - a unit chosen locally is a unit the next reader cannot find.
                const depthPeelSampler0 = DEPTH_PEEL_TEXTURE_UNIT;
                const opaqueDepthUnit = OPAQUE_DEPTH_TEXTURE_UNIT;

                theShaders.forEach(shader => {
                        self.gl.useProgram(shader);
                        self.gl.uniform1f(shader.xSSAOScaling, 1.0/self.depthPeelFramebuffers[0].width );
                        self.gl.uniform1f(shader.ySSAOScaling, 1.0/self.depthPeelFramebuffers[0].height );
                        self.gl.uniform1i(shader.depthPeelSamplers, depthPeelSampler0);
                        })
                self.doDepthPeelPass = true;
                self.gl.disable(self.gl.BLEND);
                self.gl.enable(self.gl.DEPTH_TEST);
                // Layer 0 is the opaque scene; layers 1 upwards peel the transparent geometry.
                //
                // Every layer used to receive the entire scene, so the opaque geometry - which
                // for a molecule with a contoured map around it is most of the triangles - was
                // drawn once per layer to no purpose. Peeling only resolves transparency; the
                // opaque surface behind it is the same in every layer.
                //
                // No shader change was needed for this. Each transparent layer starts with the
                // opaque layer's depth blitted into it, so the ordinary depth test rejects
                // anything behind the opaque surface, and the peel test in the shader only has
                // to handle what it was always for: rejecting fragments nearer than the
                // previous transparent layer. The first transparent layer has no previous
                // layer, so it runs with the peel test off and keeps the nearest transparent
                // fragment in front of opaque.
                // blitFramebuffer is WebGL2 only, and the depth copy is what makes this work,
                // so a WebGL1 context keeps the old behaviour of drawing everything into every
                // layer. Correct either way; only the faster path needs the newer API.
                const separateOpaque = self.peelOpaqueSeparately && self.WEBGL2;
                // The opaque layer is drawn multisampled and resolved into layer 0, so that
                // transparency elsewhere in the scene does not cost the opaque geometry its
                // antialiasing. See ensureDepthPeelResolveBuffer. Only possible when the opaque
                // scene has a layer of its own.
                const msaaOpaque = separateOpaque && ensureDepthPeelResolveBuffer(self,
                    self.depthPeelFramebuffers[0].width, self.depthPeelFramebuffers[0].height);
                for(let ipeel=0;ipeel<self.depthPeelFramebuffers.length;ipeel++){
                    const isOpaqueLayer = separateOpaque && ipeel === 0;
                    self.peelTransparentOnly = separateOpaque ? !isOpaqueLayer : null;
                    const drawMultisampled = isOpaqueLayer && msaaOpaque;

                    self.gl.bindFramebuffer(self.gl.FRAMEBUFFER,
                        drawMultisampled ? self.depthPeelMSAAFramebuffer : self.depthPeelFramebuffers[ipeel]);

                    // The opaque depth goes to the shader as its own texture, not into this
                    // layer's depth buffer. Seeding the depth buffer was the obvious thing and
                    // it was wrong: compositing decides whether a layer drew anything by
                    // testing its depth against 1.0, so opaque depth sitting in it made every
                    // covered pixel look drawn and the layer's background washed over the
                    // opaque surface.
                    const showOpaqueDepth = separateOpaque && !isOpaqueLayer;
                    theShaders.forEach(shader => {
                            self.gl.useProgram(shader);
                            self.gl.uniform1i(shader.opaqueDepthSampler, opaqueDepthUnit);
                            self.gl.uniform1i(shader.haveOpaqueDepth, showOpaqueDepth ? 1 : 0);
                            })
                    self.gl.activeTexture(self.gl.TEXTURE0+opaqueDepthUnit);
                    self.gl.bindTexture(self.gl.TEXTURE_2D,
                                        showOpaqueDepth ? self.depthPeelDepthTextures[0] : null);

                    // Which layer's depth the peel test compares against, and whether it runs at
                    // all. Peeling transparent geometry separately shifts the numbering by one:
                    // layer 1 is the first transparent layer and has nothing before it.
                    // The layer whose depth this one peels against is always the one before it.
                    // What shifts when opaque takes layer 0 is the peel *number* the shader is
                    // told - layer 1 becomes the first transparent layer and so has nothing
                    // before it - and conflating the two made layer 1 compare against its own
                    // depth texture rather than the previous layer's.
                    const previousLayer = ipeel - 1;
                    const peelNumber = separateOpaque ? ipeel - 1 : ipeel;

                    self.gl.activeTexture(self.gl.TEXTURE0+depthPeelSampler0);
                    if(peelNumber>0){
                        self.gl.bindTexture(self.gl.TEXTURE_2D, self.depthPeelDepthTextures[previousLayer]);
                    } else {
                        self.gl.bindTexture(self.gl.TEXTURE_2D, null)
                    }
                    theShaders.forEach(shader => {
                            self.gl.useProgram(shader);
                            self.gl.uniform1i(shader.peelNumber,peelNumber);
                            })
                    invMat = GLrender(self, false,doClear,ratioMult);
                    if(drawMultisampled) resolveDepthPeelResolveBuffer(self, self.depthPeelFramebuffers[0]);
                    self.gl.bindFramebuffer(self.gl.FRAMEBUFFER, null);
                }
                self.peelTransparentOnly = null;
                theShaders.forEach(shader => {
                        self.gl.useProgram(shader);
                        self.gl.uniform1i(shader.haveOpaqueDepth, 0);
                        })

                self.doDepthPeelPass = false;
                theShaders.forEach(shader => {
                        self.gl.useProgram(shader);
                        self.gl.uniform1i(shader.peelNumber,-1);
                        })

                // And now accumulate onto one fullscreen quad

                const theShader = self.shaderProgramDepthPeelAccum;
                self.gl.useProgram(theShader);
                for(let i = 0; i<16; i++)
                    self.gl.disableVertexAttribArray(i);
                self.gl.enableVertexAttribArray(theShader.vertexPositionAttribute);
                self.gl.enableVertexAttribArray(theShader.vertexTextureAttribute);
                bindFramebufferDrawBuffers(self);

                const paintPMatrix = mat4.create();
                if(self.renderToTexture) {
                    if(!self.screenshotBuffersReady)
                        self.initTextureFramebuffer();
                    // Height as well as width: the render-to-texture buffer used to be square, so
                    // comparing one dimension was enough. It is not once a movie can ask for 16:9.
                    if(!(self.offScreenFramebuffer)
                        ||(self.offScreenFramebuffer.width!=self.rttFramebuffer.width)
                        ||(self.offScreenFramebuffer.height!=self.rttFramebuffer.height)){
                        self.offScreenReady = false
                        self.recreateOffScreeenBuffers(self.rttFramebuffer.width,self.rttFramebuffer.height);
                    }
                    self.gl.bindFramebuffer(self.gl.FRAMEBUFFER, self.offScreenFramebuffer);
                    self.gl.viewport(0, 0, self.rttFramebuffer.width, self.rttFramebuffer.height);
                    self.gl.uniform1f(theShader.xSSAOScaling, 1.0/self.rttFramebuffer.width );
                    self.gl.uniform1f(theShader.ySSAOScaling, 1.0/self.rttFramebuffer.height );
                } else {
                    if(self.useOffScreenBuffers&&self.WEBGL2){
                        self.ensureOffScreeenBuffers(self.canvas.width,self.canvas.height);
                        self.gl.bindFramebuffer(self.gl.FRAMEBUFFER, self.offScreenFramebuffer);
                    }
                    self.gl.viewport(0, 0, self.gl.viewportWidth, self.gl.viewportHeight);
                    self.gl.uniform1f(theShader.xSSAOScaling, 1.0/self.gl.viewportWidth );
                    self.gl.uniform1f(theShader.ySSAOScaling, 1.0/self.gl.viewportHeight );
                }
                mat4.ortho(paintPMatrix, -1.0/ratio , 1.0/ratio , -1.0, 1.0, 0.1, 1000.0);
                self.gl.uniformMatrix4fv(theShader.pMatrixUniform, false, paintPMatrix);

                self.gl.enable(self.gl.BLEND);
                self.gl.disable(self.gl.DEPTH_TEST);
                self.gl.clearColor(...backgroundClearColour(self));
                if(doClear) self.gl.clear(self.gl.DEPTH_BUFFER_BIT|self.gl.COLOR_BUFFER_BIT)
                self.gl.uniform1i(theShader.depthPeelSamplers, 0);
                self.gl.uniform1i(theShader.colorPeelSamplers, 1);
                // Back to front, so nearer layers blend over further ones. Driven by how many
                // layers were actually allocated rather than a hardcoded four, which is what
                // makes the count adjustable at all.
                //
                // With the opaque scene in layer 0, that layer is the furthest thing there is -
                // every transparent fragment kept is in front of it - so it goes down first and
                // the transparent layers blend over it in descending order. Compositing it last,
                // as the single loop below used to, would paint the opaque surface on top of
                // the transparency in front of it.
                const compositeOrder: number[] = [];
                if (separateOpaque) compositeOrder.push(0);
                for (let ipeel = self.depthPeelFramebuffers.length - 1;
                     ipeel >= (separateOpaque ? 1 : 0); ipeel--) {
                    compositeOrder.push(ipeel);
                }
                for(const ipeel of compositeOrder){
                    self.gl.activeTexture(self.gl.TEXTURE0);
                    self.gl.bindTexture(self.gl.TEXTURE_2D, self.depthPeelDepthTextures[ipeel]);
                    self.gl.activeTexture(self.gl.TEXTURE1);
                    self.gl.bindTexture(self.gl.TEXTURE_2D, self.depthPeelColorTextures[ipeel]);
                    self.gl.uniform1i(theShader.peelNumber,ipeel);
                    // A resolved layer already carries its antialiased edges blended with the
                    // background, so it is drawn as it is: no depth gate, which would cut those
                    // edges off wherever the resolved depth sample happened to be background, and
                    // no FXAA on top of real multisampling.
                    self.gl.uniform1i(theShader.resolvedLayer, (msaaOpaque && ipeel === 0) ? 1 : 0);
                    // FXAA only where the layer is dense enough for its neighbourhood taps to
                    // land on geometry. With the opaque scene drawn into layer 0 of its own,
                    // layers 1 upwards hold nothing but transparent surfaces surrounded by the
                    // colour they were cleared to - and filtering those averages the background
                    // into every silhouette. Without separateOpaque each layer still holds the
                    // whole scene, which is the arrangement FXAA was added for, so it stays on.
                    const sparseTransparentLayer = separateOpaque && ipeel > 0;
                    self.gl.uniform1i(theShader.filterEdges, sparseTransparentLayer ? 0 : 1);
                    if (self.ext) {
                        self.gl.drawElements(self.gl.TRIANGLES, 6, self.gl.UNSIGNED_INT, 0);
                    } else {
                        self.gl.drawElements(self.gl.TRIANGLES, 6, self.gl.UNSIGNED_SHORT, 0);
                    }
                }
                // The hover's outline over the layers put together (GLrender leaves it out of each layer)
                drawHoverOutline(self as unknown as HoverOutlineSource);
            }
            self.gl.activeTexture(self.gl.TEXTURE0);
            self.gl.bindFramebuffer(self.gl.FRAMEBUFFER, null);
            // The composite above runs with the depth test off, as a fullscreen quad must. Leaving
            // it off outlived the frame: the next frame begins with the shadow pass, and a pass
            // that renders depth with the test disabled writes no depth at all, so the shadow map
            // came out empty whenever anything in the scene was transparent. See shadowPass.ts.
            self.gl.enable(self.gl.DEPTH_TEST);
        return invMat
    }

/**
 * The slice of the depth range given to buffers that must not be hidden.
 *
 * Small enough that anything drawn in it beats ordinary scene geometry, large enough that such
 * buffers are still depth-tested properly against one another.
 */
const ON_TOP_DEPTH_RANGE = 0.02

export function drawTriangles(self: MGWebGL, calculatingShadowMap, invMat) {

        const displayBuffers = self.store.getState().glRef.displayBuffers
        const hoverSize = self.store.getState().glRef.hoverSize
        // A section lit from outside the 3D view - the sequence viewer, say. Read once per draw
        // rather than per buffer, and already resolved to a buffer and an index so that nothing
        // here has to know what it stands for.
        // Nothing the pointer is over is in a picture. One flag, read once, and the three ways a
        // hover lights something all go through the locals below - so a capture cannot be caught
        // between a cleared buffer and a draw that puts the highlight back, which is what made
        // this intermittent. See MGWebGL.hoverSuppressed.
        const hoverSuppressed = !!self.hoverSuppressed
        const hoveredSection = hoverSuppressed
            ? null
            : self.store.getState().hoveringStates.hoveredSection
        const hoveridx = hoverSuppressed ? -1 : self.state.hoveridx
        const hoverPoint = hoverSuppressed ? -1 : self.state.hover_point
        const hoverIndices = hoverSuppressed ? [] : self.state.hoverIndices
        // The symmetry copy the hover is on (symmetryHover.ts): null for the original
        const hoverSymmetry = hoverSuppressed ? null : self.state.hover_symmetry ?? null

        // How much of a sectioned mesh counts as one thing at this zoom. Settled once per draw
        // and kept on the renderer, so that the highlight below and the pick in doMouseUp agree
        // - and so that the hysteresis has somewhere to remember what it last decided. Zoom
        // changes redraw, which is what keeps this current. The viewport does not come into it:
        // see visibleHeight for why resizing the window must not change the grain.
        self.pickLevel = levelForHeight(visibleHeight(self.zoom), self.pickLevel)

        const bright_y = self.background_colour[0] * 0.299 + self.background_colour[1] * 0.587 + self.background_colour[2] * 0.114;

        if(self.doShadow&&!calculatingShadowMap&&!self.drawingGBuffers){
            self.gl.activeTexture(self.gl.TEXTURE0 + SHADOW_TEXTURE_UNIT);
            self.gl.bindTexture(self.gl.TEXTURE_2D, self.rttTextureDepth);
            const comparison = shadowComparisonSampler(self);
            if (comparison) {
                (self.gl as WebGL2RenderingContext).bindSampler(SHADOW_TEXTURE_UNIT, comparison);
            }
        }

        /**
         * Buffers that have to be seen whatever they are inside go last, with the depth buffer
         * wiped first so that nothing already drawn can hide them.
         *
         * The manipulation handles are the case: they hang off an object's centre, which for a
         * backbone trace is in the middle of the tangle, so the one at the very centre is buried
         * in geometry and invisible however large it is drawn.
         *
         * Done by squeezing them into the nearest sliver of the depth range, so they win almost
         * every depth comparison against the scene while still being tested normally against
         * each other - the far side of a ring must not show through the near side, which is why
         * the depth test cannot simply be switched off.
         *
         * An earlier attempt cleared the depth buffer instead. That made everything else vanish:
         * the passes that run afterwards - ambient occlusion, edge detection, depth blur - read
         * the depth buffer to work out what the scene looked like, and a cleared one tells them
         * there is nothing there. Only the handles' own pixels may be touched.
         *
         * The sort is stable, so everything else keeps the order it had.
         */
        const onTop = (idx: number) => !!displayBuffers[idx].alwaysOnTop
        const anyOnTop = displayBuffers.some(buffer => buffer.alwaysOnTop)
        const drawOrder = displayBuffers.map((_buffer, i) => i)
        if (anyOnTop) drawOrder.sort((a, b) => Number(onTop(a)) - Number(onTop(b)))
        // Not while building a shadow map or the geometry buffers: those record where things
        // really are, and a handle pretending to be at the front would be wrong in both.
        const mayDrawOnTop = anyOnTop && !calculatingShadowMap && !self.drawingGBuffers
        let nearRangeSet = false

        for (let n = 0; n < drawOrder.length; n++) {
            const idx = drawOrder[n]

            if (mayDrawOnTop && !nearRangeSet && onTop(idx)) {
                self.gl.depthRange(0.0, ON_TOP_DEPTH_RANGE);
                nearRangeSet = true;
            }

            if (!displayBuffers[idx].visible) {
                continue;
            }

            // The hover balls are buffers, not hover state, so the locals above cannot empty
            // them: while a picture is taken they are left out here instead, in every pass.
            if (leftOutOfPicture(displayBuffers[idx], hoverSuppressed)) {
                continue;
            }

            // What a fade has done to this buffer. Two separate decisions, both cheap, and both
            // wrong in a visible way if skipped - see objectFade.
            //
            // Faded to nothing: drawing it costs a full pass through the vertex shader, the
            // rasteriser and a peeling layer to contribute no pixels at all. A movie that fades
            // four molecules out should get faster, not carry their cost to the end.
            //
            // Faded at all: it stops casting a shadow. An object that has half vanished while its
            // shadow stays solid on the floor is the most obvious way to make a fade look wrong.
            const bufferFade = displayBuffers[idx].alphaMultiplier ?? 1.0;
            // Only on a see-through buffer: the curve leaves a solid alpha solid (viewDependentAlpha),
            // and the representation popups tick the switch for surfaces and MetaBalls before the
            // opacity is lowered (denserAtEdgesByDefault), so a buffer that carries it is often
            // solid and must still be drawn as solid below.
            const bufferViewDependent = !!displayBuffers[idx].viewDependentTransparency && !!displayBuffers[idx].transparent;
            // Nothing about it is see-through: drawn over what is behind it rather than blended
            // when the background is see-through (setTriangleFragmentUniforms).
            const bufferSolid = !displayBuffers[idx].transparent && !displayBuffers[idx].isHoverBuffer
                && bufferFade >= 1.0 && !bufferViewDependent;
            if (isInvisible(bufferFade)) {
                continue;
            }
            if (calculatingShadowMap
                && !shouldCastShadow(true, bufferFade, displayBuffers[idx].transparent)) {
                continue;
            }
            if(self.doMultiView&&displayBuffers[idx].origin&&displayBuffers[idx].origin.length===3){
                if(Object.hasOwn(displayBuffers[idx], "isHoverBuffer")&&!displayBuffers[idx].isHoverBuffer){
                    if(displayBuffers[idx].multiViewGroup!==self.currentMultiViewGroup){
                        continue
                    }
                }
            }

            const bufferTypes = displayBuffers[idx].bufferTypes;

            const triangleVertexNormalBuffer = displayBuffers[idx].triangleVertexNormalBuffer;
            const triangleVertexRealNormalBuffer = displayBuffers[idx].triangleVertexRealNormalBuffer;
            const triangleVertexPositionBuffer = displayBuffers[idx].triangleVertexPositionBuffer;
            const triangleVertexIndexBuffer = displayBuffers[idx].triangleVertexIndexBuffer;
            const triangleColourBuffer = displayBuffers[idx].triangleColourBuffer;

            const triangleVertices = displayBuffers[idx].triangleVertices;
            const triangleColours = displayBuffers[idx].triangleColours;

            const primitiveSizes = displayBuffers[idx].primitiveSizes;

            // What this pass is willing to draw.
            //
            // Without peeling, transparent buffers are skipped entirely - the old behaviour.
            // While peeling, each layer takes one kind or the other: layer 0 is the opaque
            // scene and the rest peel the transparent geometry. Drawing everything into every
            // layer, which is what used to happen, meant the opaque geometry - most of the
            // triangles in a molecule with a map contoured around it - was rendered once per
            // layer for a result that was identical each time.
            //
            // Hover balls go with the transparent geometry here. They are see-through on purpose -
            // [1, 0.5, 0, 0.35] - and the peel layers draw with blending off, keeping each
            // fragment's alpha for the composite to blend. Routed to the opaque layer, as they
            // used to be, a ball overwrote whatever was behind it and was then blended at 35% over
            // the bare background instead of over the scene: orange on white, which is the washed-
            // out cream balls seen whenever anything else in the scene was transparent. Behind a
            // transparent surface it was hidden by that surface's layer, which is why only balls
            // in front of one looked wrong.
            const isTransparent = displayBuffers[idx].transparent && !self.drawingGBuffers;
            // The skip below is a different question, and there a hover ball is exempt: it is not
            // transparent geometry in the sense this skip means.
            //
            // THE REGRESSION THIS FIXES
            //
            // This renderer used to walk its buffers twice: one loop for ordinary geometry, which
            // carried this skip, and a separate later loop for PERFECT_SPHERES, which carried no
            // transparency test at all. The hover ball is drawn as perfect spheres, so it was
            // never subject to the skip and was simply always drawn. Merging the two loops into
            // one brought it under a test it had never faced, and it fails that test every time:
            // it is transparent, and the scan that decides whether to peel deliberately refuses
            // to let a hover buffer switch peeling on - so doPeel is false precisely when the
            // ball is the only transparent thing in the scene. Nothing but bonds on screen, and
            // the ball was built on every hover and drawn on none of them.
            //
            // Hover buffers are the only casualty, which is why exempting them is the whole fix:
            // any other transparent buffer makes doPeel true by its own existence, so it is never
            // reached by this skip. The exemption also puts this line in step with the doPeel scan,
            // which makes it too. isTransparent above deliberately does not: see there.
            if (displayBuffers[idx].transparent && !self.drawingGBuffers
                && !displayBuffers[idx].isHoverBuffer) {
                if(!self.doPeel)
                    continue;
                // Nor does it cast a shadow. The shadow map holds one depth per texel and nothing
                // about opacity, so a transparent surface could only cast a solid one: a 0.67
                // molecular surface would put everything inside it in full shadow. Without
                // peeling, the skip above already kept it out; with peeling on, it used to reach
                // the shadow pass. video_record_take_three makes the same rule for faded objects
                // (shouldCastShadow in objectFade.ts), and the two agree once that branch lands.
                if(calculatingShadowMap)
                    continue;
            }
            if (self.peelTransparentOnly !== null && self.peelTransparentOnly !== undefined
                && self.peelTransparentOnly !== isTransparent) {
                continue;
            }

            for (let j = 0; j < triangleVertexIndexBuffer.length; j++) {
                let theShader;

                if(displayBuffers[idx].triangleInstanceOriginBuffer[j]){
                    if(self.drawingGBuffers){
                        theShader = self.shaderProgramGBuffersInstanced;
                    } else {
                        theShader = self.shaderProgramInstanced;
                        if (calculatingShadowMap)
                            theShader = self.shaderProgramInstancedShadow;
                    }
                } else {
                    if(self.drawingGBuffers){
                        theShader = self.shaderProgramGBuffers;
                    } else {
                        theShader = self.shaderProgram;
                        if (calculatingShadowMap)
                            theShader = self.shaderProgramShadow;
                    }
                }

                self.gl.useProgram(theShader);
                setTriangleFragmentUniforms(self, theShader, bufferFade, bufferViewDependent, bufferSolid);

                self.gl.uniform1ui(theShader.uHoveredPoint, 0xFFFFFFFF);
                // Always set alongside the hovered point, never left to default: an unset
                // uint uniform is zero, and zero as a mask matches every point id there is,
                // which would light whatever mesh forgot to set it from end to end.
                if(theShader.uHoverMask) self.gl.uniform1ui(theShader.uHoverMask, 0xFFFFFFFF);

                // Instanced buffers highlight a whole instance rather than a region of the mesh,
                // because the mesh is shared between instances and gl_VertexID cannot tell them
                // apart. -1 disables it.
                //
                // hover_point is an index into pick_points. An instance may offer several of them
                // so that a long or hollow shape is hoverable over its whole extent, so
                // pick_point_instances maps that index back to the instance it belongs to. Without
                // it the two are the same thing, which is the one-point-per-instance case.
                //
                // A buffer cannot be both kinds: the smooth mesh path is never instanced, so the
                // presence of an instance origin buffer is enough to tell the two apart.
                // A mesh divided into sections highlights one of them instead of the whole
                // instance, so the two are mutually exclusive: section_ranges present means the
                // range does the work and uHoveredInstance stays off.
                // The grain the view is at. Still indexed by section, so everything below is
                // unchanged except which array it reads: at the finest level this is the same
                // array, and at coarser ones a section's neighbours light with it. That is why
                // both the pointer hover and a hover driven from the sequence viewer widen
                // together without either of them knowing about zoom.
                const allLevels = displayBuffers[idx].pick_info?.section_level_ranges
                const sectionRanges = allLevels?.[self.pickLevel]
                    ?? displayBuffers[idx].pick_info?.section_ranges
                const isHovered = idx === hoveridx && hoverPoint>-1

                // Instances that light a residue at a time (Moorhen's own bonds): a pick point is an atom,
                // not an instance, so the one-instance highlight below must not read it as one.
                const instanceLevelRanges = displayBuffers[idx].pick_info?.instance_level_ranges

                // What the hover lights in this sub-buffer, kept for drawBuffer to light it on the copy the hover is on alone
                const lit = { hoveredInstance: -1, highlightFrom: -1, highlightTo: -1, instanceFrom: -1, instanceTo: -1 }
                if(theShader.uHoveredInstance){
                    let hoveredInstance = -1
                    if(!sectionRanges && !instanceLevelRanges && isHovered && displayBuffers[idx].triangleInstanceOriginBuffer[j]){
                        const pickPointInstances = displayBuffers[idx].pick_info?.pick_point_instances
                        hoveredInstance = pickPointInstances ? pickPointInstances[hoverPoint] ?? -1 : hoverPoint
                    }
                    self.gl.uniform1i(theShader.uHoveredInstance, hoveredInstance);
                    lit.hoveredInstance = hoveredInstance
                }

                // The section's vertices are a contiguous range because each section owns its own
                // copies of the rings it shares with its neighbours, so the shader can light it
                // with a pair of bounds and the edge lands exactly on the boundary ring.
                if(theShader.uHighlightFrom && theShader.uHighlightTo){
                    let from = -1
                    let to = -1
                    if(sectionRanges && isHovered && displayBuffers[idx].triangleInstanceOriginBuffer[j]){
                        const sections = displayBuffers[idx].pick_info?.pick_point_sections
                        const section = sections ? sections[hoverPoint] ?? -1 : -1
                        if(section > -1 && sectionRanges[section]){
                            from = sectionRanges[section][0]
                            to = sectionRanges[section][1]
                        }
                    } else if(
                        sectionRanges && hoveredSection
                        && displayBuffers[idx].id === hoveredSection.bufferId
                        && displayBuffers[idx].triangleInstanceOriginBuffer[j]
                        && sectionRanges[hoveredSection.section]
                    ){
                        // The mouse is not on this buffer, but something else has asked for one
                        // of its sections. The pointer wins where both have an opinion.
                        from = sectionRanges[hoveredSection.section][0]
                        to = sectionRanges[hoveredSection.section][1]
                    }
                    self.gl.uniform1i(theShader.uHighlightFrom, from);
                    self.gl.uniform1i(theShader.uHighlightTo, to);
                    lit.highlightFrom = from
                    lit.highlightTo = to
                }

                // The run of this sub-buffer's instances that lights with the hovered residue, at the
                // view's grain (its chain, or everything, further out). The pointer wins over a section
                // something else asked for, as above.
                if(theShader.uHighlightInstanceFrom && theShader.uHighlightInstanceTo){
                    const [from, to] = instanceRunToLight(displayBuffers[idx], j, self.pickLevel,
                        isHovered ? hoverPoint : -1, hoveredSection)
                    self.gl.uniform1i(theShader.uHighlightInstanceFrom, from);
                    self.gl.uniform1i(theShader.uHighlightInstanceTo, to);
                    if(theShader.uHighlightInstanceBoost) self.gl.uniform1f(theShader.uHighlightInstanceBoost, hoverOutlineSettings.lighten);
                    lit.instanceFrom = from
                    lit.instanceTo = to
                }
                // Lit on the symmetry copy the hover is on, and no other (symmetryHover.ts): set for the original's draw
                // here, and for each copy's by drawBuffer
                theShader.hoverLit = { buffer: displayBuffers[idx], j, copy: hoveredCopyOf(symmetryCopies(displayBuffers[idx]), hoverSymmetry), ...lit }
                gateHoverLit(self.gl, theShader, displayBuffers[idx], j, -1)

                if(theShader.uPointTex !== null){
                    self.gl.uniform1i(theShader.uPointTex, 7);
                }
                if(theShader.uWeightTex !== null){
                    self.gl.uniform1i(theShader.uWeightTex, 8);
                }
                if(theShader.uOffsetTex !== null){
                    self.gl.uniform1i(theShader.uOffsetTex, 9);
                }

                self.gl.uniform1i(theShader.doShadows, false);
                // ShadowMap's unit is set by setTriangleFragmentUniforms above, unconditionally.
                if(self.doShadow&&!calculatingShadowMap&&!self.drawingGBuffers){
                    self.gl.uniform1f(theShader.xPixelOffset, 1.0/self.rttFramebufferDepth.width);
                    self.gl.uniform1f(theShader.yPixelOffset, 1.0/self.rttFramebufferDepth.height);
                    self.gl.uniformMatrix4fv(theShader.textureMatrixUniform, false, self.textureMatrix);
                    if (theShader.shadowNormalOffset) self.gl.uniform1f(theShader.shadowNormalOffset, shadowNormalOffset(self.textureMatrix, self.rttFramebufferDepth.width));
                    setShadowPlaneUniforms(self.gl, theShader, self.textureMatrix);
                    self.gl.uniform1i(theShader.doShadows, true);
                    if(self.renderToTexture)
                        self.gl.uniform1i(theShader.shadowQuality, 1);
                    else
                        self.gl.uniform1i(theShader.shadowQuality, 0);
                    self.gl.uniform1f(theShader.shadowSoftness, self.shadowRegion?.radiusTexels ?? 0);
                }
                if(theShader.doSSAO!=null) self.gl.uniform1i(theShader.doSSAO, self.doSSAO);
                if(theShader.doEdgeDetect!=null) self.gl.uniform1i(theShader.doEdgeDetect, self.doEdgeDetect);
                if(theShader.occludeDiffuse!=null) self.gl.uniform1i(theShader.occludeDiffuse, self.occludeDiffuse);
                if(theShader.doPerspective!=null) self.gl.uniform1i(theShader.doPerspective, self.doPerspectiveProjection);
                if(self.WEBGL2&&theShader.doEdgeDetect&&!self.drawingGBuffers){
                    self.gl.uniform1i(theShader.edgeDetectMap, 2);
                    self.gl.activeTexture(self.gl.TEXTURE2);
                    self.gl.bindTexture(self.gl.TEXTURE_2D, self.edgeDetectTexture);
                    self.gl.activeTexture(self.gl.TEXTURE0);
                }
                if(self.WEBGL2&&theShader.doSSAO&&!self.drawingGBuffers){
                    //SSAO after double blur
                    self.gl.uniform1i(theShader.SSAOMap, 1);
                    self.gl.activeTexture(self.gl.TEXTURE1);
                    self.gl.bindTexture(self.gl.TEXTURE_2D, self.simpleBlurYTexture);
                    self.gl.activeTexture(self.gl.TEXTURE0);
                    if(!self.doDepthPeelPass){
                        if(self.renderToTexture){
                            self.gl.uniform1f(theShader.xSSAOScaling, 1.0/self.rttFramebuffer.width );
                            self.gl.uniform1f(theShader.ySSAOScaling, 1.0/self.rttFramebuffer.height );
                        } else {
                            self.gl.uniform1f(theShader.xSSAOScaling, 1.0/self.gl.viewportWidth );
                            self.gl.uniform1f(theShader.ySSAOScaling, 1.0/self.gl.viewportHeight );
                        }
                    }
                }

                // This sub-buffer's base colour texture, if it has one, on unit 4, and its normal
                // and metallic-roughness maps on 10 and 11 (the unit table at the top).
                //
                // Unit 4 because the whole of this loop assumes 0, 1 and 2 hold the shadow, SSAO
                // and edge-detect maps, 3 is the depth peel, and 7 to 9 are the hover influence
                // textures. In particular unit 0 is bound to the shadow map once before this loop
                // starts and only the uniform is re-set inside it, so binding anything there
                // would silently turn shadows into nonsense.
                //
                // Bound per sub-buffer rather than once per frame because the binding does not
                // survive a frame: the depth-peel passes and the screenshot path both recreate
                // framebuffers, which leaves textures unbound on whatever unit was current.
                //
                // activeTexture is put back to 0 afterwards, and that is not tidiness. The text
                // and circle shaders declare uSampler and never assign it
                // a unit, so they rely on 0 being current; and this loop leaves activeTexture on
                // unit 9 after a hovered buffer, which is why it is set explicitly here too
                // rather than assumed.
                let boundSurfaceTexture = false;
                if(theShader.hasBaseColourTexture!=null){
                    const material = displayBuffers[idx].materials?.[j];
                    const textureBuffer = displayBuffers[idx].triangleVertexTextureBuffer[j];
                    // Instanced buffers included. The per-vertex attributes - position, normal,
                    // colour and this one - are all pointed here, for both paths; bufferDraw
                    // adds only the per-instance ones. So the coordinate is per mesh vertex and
                    // shared between instances, which is exactly right: one mesh, one mapping,
                    // one texture per group.
                    //
                    // Nothing sets a divisor on this attribute's location, so it stays at 0 and
                    // advances per vertex. That matters because divisors are per-location global
                    // state: location 3 is below the instance attributes at 4 to 9, which
                    // restoreDivisor puts back after each instanced draw.
                    const wanted = self.WEBGL2
                        && !calculatingShadowMap
                        && !self.drawingGBuffers
                        && !!material
                        && !!textureBuffer && textureBuffer.itemSize === 2
                        && theShader.vertexTextureAttribute!=null && theShader.vertexTextureAttribute>-1;

                    // Each map is bound, and its flag set, only if it resolves to a texture. The
                    // base colour flag is written every time, not just when turning it on: it is a
                    // uniform on a shared program, so a previous sub-buffer's texture would
                    // otherwise go on being sampled by an untextured one. The two map flags are
                    // written only when they change, remembered on the program, since nothing
                    // else writes them and almost nothing has maps - so the untextured majority
                    // pays one uniform write a sub-buffer here, as it always has.
                    const base = wanted && bindSurfaceMap(self, material?.baseColourTexture, 4, theShader.baseColourTexture);
                    self.gl.uniform1i(theShader.hasBaseColourTexture, base ? 1 : 0);
                    const normal = wanted
                        && bindSurfaceMap(self, material?.normalTexture, NORMAL_MAP_TEXTURE_UNIT, theShader.normalTexture);
                    const metallicRoughness = wanted
                        && bindSurfaceMap(self, material?.metallicRoughnessTexture, METALLIC_ROUGHNESS_TEXTURE_UNIT, theShader.metallicRoughnessTexture);
                    if(theShader.hasNormalTexture!=null && theShader._normalMapOn !== normal){
                        self.gl.uniform1i(theShader.hasNormalTexture, normal ? 1 : 0);
                        theShader._normalMapOn = normal;
                    }
                    if(theShader.hasMetallicRoughnessTexture!=null && theShader._metallicRoughnessOn !== metallicRoughness){
                        self.gl.uniform1i(theShader.hasMetallicRoughnessTexture, metallicRoughness ? 1 : 0);
                        theShader._metallicRoughnessOn = metallicRoughness;
                    }
                    boundSurfaceTexture = base || normal || metallicRoughness;
                    if(boundSurfaceTexture) self.gl.activeTexture(self.gl.TEXTURE0);
                    if(normal && theShader.normalScale!=null){
                        self.gl.uniform1f(theShader.normalScale, material?.normalScale ?? 1);
                    }
                    if(metallicRoughness && theShader.metallicRoughnessFactors!=null){
                        self.gl.uniform2f(theShader.metallicRoughnessFactors, material?.metallicFactor ?? 1, material?.roughnessFactor ?? 1);
                    }
                }

                for(let i = 0; i<16; i++)
                    self.gl.disableVertexAttribArray(i);

                if(typeof(theShader.vertexNormalAttribute)!=="undefined" && theShader.vertexNormalAttribute!==null&&theShader.vertexNormalAttribute>-1){
                    if(!calculatingShadowMap){

                        self.gl.enableVertexAttribArray(theShader.vertexNormalAttribute);
                        self.gl.bindBuffer(self.gl.ARRAY_BUFFER, triangleVertexNormalBuffer[j]);
                        if (bufferTypes[j] !== "PERFECT_SPHERES") self.gl.vertexAttribPointer(theShader.vertexNormalAttribute, triangleVertexNormalBuffer[j].itemSize, self.gl.FLOAT, false, 0, 0);
                    }
                }

                self.gl.enableVertexAttribArray(theShader.vertexPositionAttribute);
                self.gl.bindBuffer(self.gl.ARRAY_BUFFER, triangleVertexPositionBuffer[j]);
                if (bufferTypes[j] !== "PERFECT_SPHERES") self.gl.vertexAttribPointer(theShader.vertexPositionAttribute, triangleVertexPositionBuffer[j].itemSize, self.gl.FLOAT, false, 0, 0);

                // Only when a texture was actually bound above. The attribute is declared in the
                // mesh vertex shaders and bound to location 3, and the loop above has just
                // disabled every array - so leaving it alone gives the shader the generic
                // attribute value, which is what every untextured mesh has always had.
                if(boundSurfaceTexture){
                    self.gl.enableVertexAttribArray(theShader.vertexTextureAttribute);
                    self.gl.bindBuffer(self.gl.ARRAY_BUFFER, displayBuffers[idx].triangleVertexTextureBuffer[j]);
                    self.gl.vertexAttribPointer(theShader.vertexTextureAttribute, 2, self.gl.FLOAT, false, 0, 0);
                }

                self.gl.bindBuffer(self.gl.ELEMENT_ARRAY_BUFFER, triangleVertexIndexBuffer[j]);

                if(theShader.vertexColourAttribute>-1){
                    if(displayBuffers[idx].customColour&&displayBuffers[idx].customColour.length==4){
                        self.gl.disableVertexAttribArray(theShader.vertexColourAttribute);
                        self.gl.vertexAttrib4f(theShader.vertexColourAttribute, ...displayBuffers[idx].customColour)
                    } else {
                        self.gl.enableVertexAttribArray(theShader.vertexColourAttribute);
                        self.gl.bindBuffer(self.gl.ARRAY_BUFFER, triangleColourBuffer[j]);
                        self.gl.vertexAttribPointer(theShader.vertexColourAttribute, triangleColourBuffer[j].itemSize, self.gl.FLOAT, false, 0, 0);
                    }
                }
                if (bufferTypes[j] === "TRIANGLES") {
                    if (displayBuffers[idx].transformMatrix) {
                        self.drawTransformMatrix(displayBuffers[idx].transformMatrix, displayBuffers[idx], theShader, self.gl.TRIANGLES, j);
                    } else if (displayBuffers[idx].transformMatrixInteractive) {
                        //And this is based on time...
                        const t = Date.now()
                        const tdiff = (Math.round(t/1000) - t/1000)
                        let sfrac;
                        if(tdiff<0){
                            sfrac = Math.sin(Math.PI+tdiff*Math.PI)
                        } else {
                            sfrac = Math.sin(tdiff*Math.PI)
                        }
                        self.gl.uniform4fv(theShader.light_colours_ambient, [sfrac,sfrac,sfrac,1.0]);
                        self.drawTransformMatrixInteractive(displayBuffers[idx].transformMatrixInteractive, displayBuffers[idx].transformOriginInteractive, displayBuffers[idx], theShader, self.gl.TRIANGLES, j);
                        self.gl.uniform4fv(theShader.light_colours_ambient, self.light_colours_ambient);
                    } else {
                        self.gl.uniform3fv(theShader.screenZ, self.screenZ);
                        self.drawBuffer(displayBuffers[idx],theShader,j,self.gl.TRIANGLES);
                    }
                } else if (bufferTypes[j] === "TRIANGLE_STRIP") {
                    if (displayBuffers[idx].transformMatrix) {
                        self.drawTransformMatrix(displayBuffers[idx].transformMatrix, displayBuffers[idx], self.shaderProgram, self.gl.TRIANGLE_STRIP, j);
                    } else if (displayBuffers[idx].transformMatrixInteractive) {
                        self.drawTransformMatrixInteractive(displayBuffers[idx].transformMatrixInteractive, displayBuffers[idx].transformOriginInteractive, displayBuffers[idx], self.shaderProgram, self.gl.TRIANGLE_STRIP, j);
                    } else {
                        if (self.ext) {
                        if(self.doAnaglyphStereo && !self.WEBGL2) {
                            self.gl.disableVertexAttribArray(theShader.vertexColourAttribute);
                            self.gl.vertexAttrib4f(theShader.vertexColourAttribute, ...self.currentAnaglyphColor)
                        }
                            self.gl.drawElements(self.gl.TRIANGLE_STRIP, triangleVertexIndexBuffer[j].numItems, self.gl.UNSIGNED_INT, 0);
                        } else {
                            self.gl.drawElements(self.gl.TRIANGLE_STRIP, triangleVertexIndexBuffer[j].numItems, self.gl.UNSIGNED_SHORT, 0);
                        }
                    }
                }
            }

            //shaderProgramPerfectSpheres
            //FIXME - broken with gbuffers
            for(let i = 0; i<16; i++)
                self.gl.disableVertexAttribArray(i);

            if (self.frag_depth_ext) {
                const invsymt = mat4.create();
                let program = self.shaderProgramPerfectSpheres;
                if (calculatingShadowMap) {
                    program = self.shaderDepthShadowProgramPerfectSpheres;
                }
                if(self.drawingGBuffers){
                    program = self.shaderProgramGBuffersPerfectSpheres;
                }
                mat4.set(invsymt,
                1.0, 0.0, 0.0, 0.0,
                0.0, 1.0, 0.0, 0.0,
                0.0, 0.0, 1.0, 0.0,
                0.0, 0.0, 0.0, 1.0,
                );
                self.gl.useProgram(program);
                setTriangleFragmentUniforms(self, program, bufferFade, bufferViewDependent, bufferSolid);
                self.gl.uniformMatrix4fv(program.invSymMatrixUniform, false, invsymt);
                self.setMatrixUniforms(program);
                self.gl.disableVertexAttribArray(program.vertexColourAttribute);
                self.gl.enableVertexAttribArray(program.vertexPositionAttribute);
                if (!calculatingShadowMap) {
                    self.setLightUniforms(program,false);
                    if(program.clipCap!=null) self.gl.uniform1i(program.clipCap,self.clipCapPerfectSpheres);
                    if(program.vertexNormalAttribute!=null&&program.vertexNormalAttribute>-1) self.gl.enableVertexAttribArray(program.vertexNormalAttribute);
                }
                if(program.vertexTextureAttribute!=null) self.gl.enableVertexAttribArray(program.vertexTextureAttribute);
                if(program.vertexColourAttribute!=null) self.gl.enableVertexAttribArray(program.vertexColourAttribute);
                if(program.offsetAttribute!=null) self.gl.enableVertexAttribArray(program.offsetAttribute);
                if(program.sizeAttribute!=null) self.gl.enableVertexAttribArray(program.sizeAttribute);
                if(program.doShadows!=null) self.gl.uniform1i(program.doShadows, false);
                // ShadowMap's unit is set by setTriangleFragmentUniforms above, unconditionally.
                if(self.doShadow&&!calculatingShadowMap&&!self.drawingGBuffers){
                    self.gl.activeTexture(self.gl.TEXTURE0 + SHADOW_TEXTURE_UNIT);
                    self.gl.bindTexture(self.gl.TEXTURE_2D, self.rttTextureDepth);
                    const comparison = shadowComparisonSampler(self);
                    if (comparison) {
                        (self.gl as WebGL2RenderingContext)
                            .bindSampler(SHADOW_TEXTURE_UNIT, comparison);
                    }
                    self.gl.uniform1f(program.xPixelOffset, 1.0/self.rttFramebufferDepth.width);
                    self.gl.uniform1f(program.yPixelOffset, 1.0/self.rttFramebufferDepth.height);
                    self.gl.uniformMatrix4fv(program.textureMatrixUniform, false, self.textureMatrix);
                    if (program.shadowNormalOffset) self.gl.uniform1f(program.shadowNormalOffset, shadowNormalOffset(self.textureMatrix, self.rttFramebufferDepth.width));
                    setShadowPlaneUniforms(self.gl, program, self.textureMatrix);
                    self.gl.uniform1i(program.doShadows, true);
                    if(self.renderToTexture)
                        self.gl.uniform1i(program.shadowQuality, 1);
                    else
                        self.gl.uniform1i(program.shadowQuality, 0);
                    self.gl.uniform1f(program.shadowSoftness, self.shadowRegion?.radiusTexels ?? 0);
                }
                if(program.doSSAO!=null) self.gl.uniform1i(program.doSSAO, self.doSSAO);
                if(program.doEdgeDetect!=null) self.gl.uniform1i(program.doEdgeDetect, self.doEdgeDetect);
                if(program.occludeDiffuse!=null) self.gl.uniform1i(program.occludeDiffuse, self.occludeDiffuse);
                if(program.doPerspective!=null) self.gl.uniform1i(program.doPerspective, self.doPerspectiveProjection);
                if(self.WEBGL2&&program.doEdgeDetect&&!self.drawingGBuffers){
                    self.gl.uniform1i(program.edgeDetectMap, 2);
                    self.gl.activeTexture(self.gl.TEXTURE2);
                    self.gl.bindTexture(self.gl.TEXTURE_2D, self.edgeDetectTexture);
                    self.gl.activeTexture(self.gl.TEXTURE0);
                }
                if(self.WEBGL2&&program.doSSAO&&!self.drawingGBuffers){
                    self.gl.uniform1i(program.SSAOMap, 1);
                    self.gl.activeTexture(self.gl.TEXTURE1);
                    self.gl.bindTexture(self.gl.TEXTURE_2D, self.simpleBlurYTexture);
                    self.gl.activeTexture(self.gl.TEXTURE0);
                    if(!self.doDepthPeelPass){
                        if(self.renderToTexture){
                            self.gl.uniform1f(program.xSSAOScaling, 1.0/self.rttFramebuffer.width );
                            self.gl.uniform1f(program.ySSAOScaling, 1.0/self.rttFramebuffer.height );
                        } else {
                            self.gl.uniform1f(program.xSSAOScaling, 1.0/self.gl.viewportWidth );
                            self.gl.uniform1f(program.ySSAOScaling, 1.0/self.gl.viewportHeight );
                        }
                    }
                }

                for (let j = 0; j < triangleVertexIndexBuffer.length; j++) {
                    if (bufferTypes[j] === "PERFECT_SPHERES") {

                        const buffer = self.imageBuffer;

                        self.gl.bindBuffer(self.gl.ARRAY_BUFFER, buffer.triangleVertexTextureBuffer[0]);
                        self.gl.vertexAttribPointer(program.vertexTextureAttribute, buffer.triangleVertexTextureBuffer[0].itemSize, self.gl.FLOAT, false, 0, 0);

                        if(program.vertexNormalAttribute!=null&&program.vertexNormalAttribute>-1){
                            self.gl.bindBuffer(self.gl.ARRAY_BUFFER, buffer.triangleVertexNormalBuffer[0]);
                            self.gl.vertexAttribPointer(program.vertexNormalAttribute, buffer.triangleVertexNormalBuffer[0].itemSize, self.gl.FLOAT, false, 0, 0);
                        }

                        self.gl.bindBuffer(self.gl.ARRAY_BUFFER, buffer.triangleVertexPositionBuffer[0]);
                        self.gl.vertexAttribPointer(program.vertexPositionAttribute, buffer.triangleVertexPositionBuffer[0].itemSize, self.gl.FLOAT, false, 0, 0);
                        self.gl.bindBuffer(self.gl.ELEMENT_ARRAY_BUFFER, buffer.triangleVertexIndexBuffer[0]);

                        //pos,normal, texture, index in "buffer"
                        //Instanced colour
                        //Instanced size
                        //Instanced offset
                        if (displayBuffers[idx].transformMatrixInteractive) {
                            const t = Date.now();
                            const tdiff = (Math.round(t/1000) - t/1000);
                            let sfrac;
                            if(tdiff<0){
                                sfrac = Math.sin(Math.PI+tdiff*Math.PI);
                            } else {
                                sfrac = Math.sin(tdiff*Math.PI);
                            }
                            self.gl.uniform4fv(program.light_colours_ambient, [sfrac,sfrac,sfrac,1.0]);
                            //FIXME - Looks like several unused arguments in this function.
                            self.setupModelViewTransformMatrixInteractive(displayBuffers[idx].transformMatrixInteractive, displayBuffers[idx].transformOriginInteractive, null, program, null, null, null);
                            const invsymt2 = mat4.create();
                            mat4.invert(invsymt2, displayBuffers[idx].transformMatrixInteractive);
                            invsymt2[12] = 0.0;
                            invsymt2[13] = 0.0;
                            invsymt2[14] = 0.0;
                            self.gl.uniformMatrix4fv(program.invSymMatrixUniform, false, invsymt2);
                        }
                        self.gl.enableVertexAttribArray(program.offsetAttribute);
                        self.gl.bindBuffer(self.gl.ARRAY_BUFFER, displayBuffers[idx].triangleInstanceOriginBuffer[j]);
                        self.gl.vertexAttribPointer(program.offsetAttribute, displayBuffers[idx].triangleInstanceOriginBuffer[j].itemSize, self.gl.FLOAT, false, 0, 0);
                        self.gl.enableVertexAttribArray(program.sizeAttribute);
                        self.gl.bindBuffer(self.gl.ARRAY_BUFFER, displayBuffers[idx].triangleInstanceSizeBuffer[j]);
                        self.gl.vertexAttribPointer(program.sizeAttribute, displayBuffers[idx].triangleInstanceSizeBuffer[j].itemSize, self.gl.FLOAT, false, 0, 0);
                        if(program.vertexColourAttribute!=null&&program.vertexColourAttribute>-1){
                            self.gl.enableVertexAttribArray(program.vertexColourAttribute);
                            self.gl.bindBuffer(self.gl.ARRAY_BUFFER, displayBuffers[idx].triangleColourBuffer[j]);
                            self.gl.vertexAttribPointer(program.vertexColourAttribute, displayBuffers[idx].triangleColourBuffer[j].itemSize, self.gl.FLOAT, false, 0, 0);
                        }
                        if (self.WEBGL2) {
                            if(program.vertexColourAttribute!=null) self.gl.vertexAttribDivisor(program.vertexColourAttribute, 1);
                            self.gl.vertexAttribDivisor(program.sizeAttribute, 1);
                            self.gl.vertexAttribDivisor(program.offsetAttribute, 1);
                            // The hover balls carry their own sizes (hoverBallSizes.ts); one size for
                            // them all only if a host has set it (setHoverSize).
                            if(displayBuffers[idx].isHoverBuffer&&hoverSize>0.27){
                                self.gl.disableVertexAttribArray(program.sizeAttribute);
                                self.gl.vertexAttribDivisor(program.sizeAttribute, 0);
                                const adjustedHoverSize = hoverSize + 0.4;
                                self.gl.vertexAttrib3f(program.sizeAttribute, adjustedHoverSize, adjustedHoverSize, adjustedHoverSize, 1.0);
                            }
                            self.gl.drawElementsInstanced(self.gl.TRIANGLE_FAN, buffer.triangleVertexIndexBuffer[0].numItems, self.gl.UNSIGNED_INT, 0, displayBuffers[idx].triangleInstanceOriginBuffer[j].numItems);
                            if(program.vertexColourAttribute!=null) self.gl.vertexAttribDivisor(program.vertexColourAttribute, 0);
                            self.gl.vertexAttribDivisor(program.sizeAttribute, 0);
                            self.gl.vertexAttribDivisor(program.offsetAttribute, 0);
                        } else {
                            if(program.vertexColourAttribute!=null) self.instanced_ext.vertexAttribDivisorANGLE(program.vertexColourAttribute, 1);
                            self.instanced_ext.vertexAttribDivisorANGLE(program.sizeAttribute, 1);
                            self.instanced_ext.vertexAttribDivisorANGLE(program.offsetAttribute, 1);
                            self.instanced_ext.drawElementsInstancedANGLE(self.gl.TRIANGLE_FAN, buffer.triangleVertexIndexBuffer[0].numItems, self.gl.UNSIGNED_INT, 0, displayBuffers[idx].triangleInstanceOriginBuffer[j].numItems);
                            self.instanced_ext.vertexAttribDivisorANGLE(program.vertexColourAttribute, 0);
                            self.instanced_ext.vertexAttribDivisorANGLE(program.sizeAttribute, 0);
                            self.instanced_ext.vertexAttribDivisorANGLE(program.offsetAttribute, 0);
                        }
                        if (displayBuffers[idx].transformMatrixInteractive) {
                            self.gl.uniform4fv(program.light_colours_ambient, self.light_colours_ambient);
                            self.gl.uniformMatrix4fv(program.mvMatrixUniform, false, self.mvMatrix);
                            self.gl.uniformMatrix4fv(program.mvInvMatrixUniform, false, self.mvInvMatrix);// All else
                            self.gl.uniformMatrix4fv(program.invSymMatrixUniform, false, invsymt);
                        }

                        if(displayBuffers[idx].symmetryMatrices.length>0){
                            if(program.vertexColourAttribute>-1&&displayBuffers[idx].changeColourWithSymmetry){
                                self.gl.disableVertexAttribArray(program.vertexColourAttribute);
                                // Grey, but as see-through as the original
                                const alpha = symmetryCopyAlpha(displayBuffers[idx], j)
                                if(bright_y>0.5)
                                    self.gl.vertexAttrib4f(program.vertexColourAttribute, 0.3, 0.3, 0.3, alpha);
                                else
                                    self.gl.vertexAttrib4f(program.vertexColourAttribute, 0.5, 0.5, 0.5, alpha);
                            }

                            const tempMVMatrix = mat4.create();
                            const tempMVInvMatrix = mat4.create();
                            if (self.WEBGL2) {
                                if(program.vertexColourAttribute!=null) self.gl.vertexAttribDivisor(program.vertexColourAttribute, 1);
                                self.gl.vertexAttribDivisor(program.sizeAttribute, 1);
                                self.gl.vertexAttribDivisor(program.offsetAttribute, 1);
                            } else {
                                if(program.vertexColourAttribute!=null) self.instanced_ext.vertexAttribDivisorANGLE(program.vertexColourAttribute, 1);
                                self.instanced_ext.vertexAttribDivisorANGLE(program.sizeAttribute, 1);
                                self.instanced_ext.vertexAttribDivisorANGLE(program.offsetAttribute, 1);
                            }
                            for (let isym = 0; isym < displayBuffers[idx].symmetryMatrices.length; isym++) {

                                applySymmetryMatrix(self, program,displayBuffers[idx].symmetryMatrices[isym],tempMVMatrix,tempMVInvMatrix,false)
                                    if (self.WEBGL2) {
                                        self.gl.drawElementsInstanced(self.gl.TRIANGLE_FAN, buffer.triangleVertexIndexBuffer[0].numItems, self.gl.UNSIGNED_INT, 0, displayBuffers[idx].triangleInstanceOriginBuffer[j].numItems);
                                    } else {
                                        self.instanced_ext.drawElementsInstancedANGLE(self.gl.TRIANGLE_FAN, buffer.triangleVertexIndexBuffer[0].numItems, self.gl.UNSIGNED_INT, 0, displayBuffers[idx].triangleInstanceOriginBuffer[j].numItems);
                                    }

                            }
                            if (self.WEBGL2) {
                                if(program.vertexColourAttribute!=null) self.gl.vertexAttribDivisor(program.vertexColourAttribute, 0);
                                self.gl.vertexAttribDivisor(program.sizeAttribute, 0);
                                self.gl.vertexAttribDivisor(program.offsetAttribute, 0);
                            } else {
                                if(program.vertexColourAttribute!=null) self.instanced_ext.vertexAttribDivisorANGLE(program.vertexColourAttribute, 0);
                                self.instanced_ext.vertexAttribDivisorANGLE(program.sizeAttribute, 0);
                                self.instanced_ext.vertexAttribDivisorANGLE(program.offsetAttribute, 0);
                            }
                            self.gl.uniformMatrix4fv(program.mvMatrixUniform, false, self.mvMatrix);// All else
                            self.gl.uniformMatrix4fv(program.mvInvMatrixUniform, false, self.mvInvMatrix);// All else

                            self.gl.enableVertexAttribArray(program.vertexColourAttribute);
                        }
                    }
                }

                if(program.vertexColourAttribute!=null) self.gl.enableVertexAttribArray(program.vertexColourAttribute);
                self.gl.disableVertexAttribArray(program.vertexTextureAttribute);
            }

            let shaderProgramThickLinesNormal = self.shaderProgramThickLinesNormal;
            if(self.drawingGBuffers){
                shaderProgramThickLinesNormal = self.shaderProgramGBuffersThickLinesNormal;
            } else {
                shaderProgramThickLinesNormal = self.shaderProgramThickLinesNormal;
            }

            self.gl.useProgram(shaderProgramThickLinesNormal);

            for(let i = 0; i<16; i++)
                self.gl.disableVertexAttribArray(i);

            // Lit lines are drawn with the triangle fragment shader, so they need everything a
            // triangle needs. This line has now had to be restored twice; see the helper.
            setTriangleFragmentUniforms(self, shaderProgramThickLinesNormal, bufferFade, bufferViewDependent, bufferSolid);

            self.gl.uniform1i(shaderProgramThickLinesNormal.shinyBack, true);
            self.setLightUniforms(shaderProgramThickLinesNormal);
            self.gl.uniform3fv(shaderProgramThickLinesNormal.screenZ, self.screenZ);
            self.gl.enableVertexAttribArray(shaderProgramThickLinesNormal.vertexPositionAttribute);
            self.gl.enableVertexAttribArray(shaderProgramThickLinesNormal.vertexColourAttribute);
            self.gl.enableVertexAttribArray(shaderProgramThickLinesNormal.vertexNormalAttribute);
            self.gl.enableVertexAttribArray(shaderProgramThickLinesNormal.vertexRealNormalAttribute);
            self.setMatrixUniforms(shaderProgramThickLinesNormal);
            self.gl.uniformMatrix4fv(shaderProgramThickLinesNormal.pMatrixUniform, false, self.pmvMatrix);

            // I do not think this is useful yet as I do not think that lines contribute to occlusion buffer.
            if(self.WEBGL2&&shaderProgramThickLinesNormal.doSSAO&&!self.drawingGBuffers){
                self.gl.uniform1i(shaderProgramThickLinesNormal.SSAOMap, 1);
                self.gl.activeTexture(self.gl.TEXTURE1);
                self.gl.bindTexture(self.gl.TEXTURE_2D, self.simpleBlurYTexture);
                self.gl.activeTexture(self.gl.TEXTURE0);
                if(!self.doDepthPeelPass){
                    if(self.renderToTexture){
                        self.gl.uniform1f(shaderProgramThickLinesNormal.xSSAOScaling, 1.0/self.rttFramebuffer.width );
                        self.gl.uniform1f(shaderProgramThickLinesNormal.ySSAOScaling, 1.0/self.rttFramebuffer.height );
                    } else {
                        self.gl.uniform1f(shaderProgramThickLinesNormal.xSSAOScaling, 1.0/self.gl.viewportWidth );
                        self.gl.uniform1f(shaderProgramThickLinesNormal.ySSAOScaling, 1.0/self.gl.viewportHeight );
                    }
                }
                if(shaderProgramThickLinesNormal.doSSAO!=null){
                    if(shaderProgramThickLinesNormal.doSSAO!=null) self.gl.uniform1i(shaderProgramThickLinesNormal.doSSAO, self.doSSAO);
                    if(shaderProgramThickLinesNormal.occludeDiffuse!=null) self.gl.uniform1i(shaderProgramThickLinesNormal.occludeDiffuse, self.occludeDiffuse);
                    if(shaderProgramThickLinesNormal.doPerspective!=null) self.gl.uniform1i(shaderProgramThickLinesNormal.doPerspective, self.doPerspectiveProjection);
                }
                //Arguably this should be zero?
                if(shaderProgramThickLinesNormal.doEdgeDetect!=null) self.gl.uniform1i(shaderProgramThickLinesNormal.doEdgeDetect, self.doEdgeDetect);
            }

            for (let j = 0; j < triangleVertexIndexBuffer.length; j++) {
                if (bufferTypes[j] !== "NORMALLINES") {
                    continue;
                }
                // FIXME ? We assume all are the same size. Anything else is a little tricky for now.
                if (typeof (displayBuffers[idx].primitiveSizes) !== "undefined" && typeof (displayBuffers[idx].primitiveSizes[j]) !== "undefined" && typeof (displayBuffers[idx].primitiveSizes[j][0]) !== "undefined") {
                    self.gl.uniform1f(shaderProgramThickLinesNormal.pixelZoom, displayBuffers[idx].primitiveSizes[j][0] * 0.04 * self.zoom);
                } else {
                    self.gl.uniform1f(shaderProgramThickLinesNormal.pixelZoom, 1.0 * 0.04 * self.zoom);
                }
                self.gl.bindBuffer(self.gl.ARRAY_BUFFER, triangleVertexNormalBuffer[j]);
                self.gl.vertexAttribPointer(shaderProgramThickLinesNormal.vertexNormalAttribute, triangleVertexNormalBuffer[j].itemSize, self.gl.FLOAT, false, 0, 0);
                self.gl.bindBuffer(self.gl.ARRAY_BUFFER, triangleVertexRealNormalBuffer[j]);
                self.gl.vertexAttribPointer(shaderProgramThickLinesNormal.vertexRealNormalAttribute, triangleVertexRealNormalBuffer[j].itemSize, self.gl.FLOAT, false, 0, 0);
                self.gl.bindBuffer(self.gl.ARRAY_BUFFER, triangleVertexPositionBuffer[j]);
                self.gl.vertexAttribPointer(shaderProgramThickLinesNormal.vertexPositionAttribute, triangleVertexPositionBuffer[j].itemSize, self.gl.FLOAT, false, 0, 0);
                if(displayBuffers[idx].customColour&&displayBuffers[idx].customColour.length==4){
                    self.gl.disableVertexAttribArray(self.shaderProgramThickLinesNormal.vertexColourAttribute);
                    self.gl.vertexAttrib4f(self.shaderProgramThickLinesNormal.vertexColourAttribute, ...displayBuffers[idx].customColour)
                } else {
                    self.gl.bindBuffer(self.gl.ARRAY_BUFFER, triangleColourBuffer[j]);
                    self.gl.vertexAttribPointer(shaderProgramThickLinesNormal.vertexColourAttribute, triangleColourBuffer[j].itemSize, self.gl.FLOAT, false, 0, 0);
                }
                self.gl.bindBuffer(self.gl.ELEMENT_ARRAY_BUFFER, triangleVertexIndexBuffer[j]);

                if (displayBuffers[idx].transformMatrix) {
                    self.drawTransformMatrixPMV(displayBuffers[idx].transformMatrix, displayBuffers[idx], shaderProgramThickLinesNormal, self.gl.TRIANGLES, j);
                } else {
                    if (self.ext) {
                        self.drawMaxElementsUInt(self.gl.TRIANGLES, triangleVertexIndexBuffer[j].numItems);
                    } else {
                        self.gl.drawElements(self.gl.TRIANGLES, triangleVertexIndexBuffer[j].numItems, self.gl.UNSIGNED_SHORT, 0);
                    }
                }
            }

            self.gl.disableVertexAttribArray(shaderProgramThickLinesNormal.vertexRealNormalAttribute);

            if(self.drawingGBuffers){
                //FIXME - Don't skip on thick lines.
                //console.log("Skip most stuff!");
                continue;
            }

            if (calculatingShadowMap)
                continue; //Nothing else implemented
            //Cylinders here

            //vertex attribute settings are likely wrong from here on... (REALLY - I HOPE NOT! SJM 26/10/2023)

            const sphereProgram = self.shaderProgramPointSpheres;

            self.gl.useProgram(sphereProgram);

            for(let i = 0; i<16; i++)
                self.gl.disableVertexAttribArray(i);

            self.gl.enableVertexAttribArray(sphereProgram.vertexPositionAttribute);
            self.gl.enableVertexAttribArray(sphereProgram.vertexNormalAttribute);

            const scaleMatrices = displayBuffers[idx].supplementary["scale_matrices"];
            self.gl.disableVertexAttribArray(sphereProgram.vertexColourAttribute);

            for (let j = 0; j < triangleVertexIndexBuffer.length; j++) {
                let theseScaleMatrices = [];
                if (bufferTypes[j] !== "SPHEROIDS" && bufferTypes[j] !== "POINTS_SPHERES") {
                    continue;
                }
                let buffer;
                let radMult;
                if (bufferTypes[j] === "POINTS_SPHERES" || bufferTypes[j] === "SPHEROIDS") {
                    buffer = self.sphereBuffer;
                    radMult = 1.0;
                    if (bufferTypes[j] === "SPHEROIDS") {
                        theseScaleMatrices = scaleMatrices[j];
                    }
                }
                self.gl.bindBuffer(self.gl.ARRAY_BUFFER, buffer.triangleVertexNormalBuffer[0]);
                self.gl.vertexAttribPointer(sphereProgram.vertexNormalAttribute, buffer.triangleVertexNormalBuffer[0].itemSize, self.gl.FLOAT, false, 0, 0);
                self.gl.bindBuffer(self.gl.ARRAY_BUFFER, buffer.triangleVertexPositionBuffer[0]);
                self.gl.vertexAttribPointer(sphereProgram.vertexPositionAttribute, buffer.triangleVertexPositionBuffer[0].itemSize, self.gl.FLOAT, false, 0, 0);
                self.gl.bindBuffer(self.gl.ELEMENT_ARRAY_BUFFER, buffer.triangleVertexIndexBuffer[0]);
                let isphere;

                // FIXME - The scaling will be a property of each object. e.g. B/U factors.
                //       - Perhaps we should have different shaders for scaled objects?
                let scaleMatrix = mat3.clone([1.0, 0.0, 0.0, 0.0, 1.0, 0.0, 0.0, 0.0, 1.0]);
                self.gl.uniformMatrix3fv(sphereProgram.scaleMatrix, false, scaleMatrix);

                const theOffSet = new Float32Array(3);
                if (theseScaleMatrices.length === triangleVertices[j].length / 3) {
                    for (isphere = 0; isphere < triangleVertices[j].length / 3; isphere++) {
                        scaleMatrix = mat3.clone(theseScaleMatrices[isphere]);
                        self.gl.uniformMatrix3fv(sphereProgram.scaleMatrix, false, scaleMatrix);
                        theOffSet[0] = triangleVertices[j][isphere * 3];
                        theOffSet[1] = triangleVertices[j][isphere * 3 + 1];
                        theOffSet[2] = triangleVertices[j][isphere * 3 + 2];
                        self.gl.vertexAttrib4f(sphereProgram.vertexColourAttribute, triangleColours[j][isphere * 4], triangleColours[j][isphere * 4 + 1], triangleColours[j][isphere * 4 + 2], triangleColours[j][isphere * 4 + 3]);
                        self.gl.uniform3fv(sphereProgram.offset, theOffSet);
                        self.gl.uniform1f(sphereProgram.size, primitiveSizes[j][isphere] * radMult);
                        if (displayBuffers[idx].transformMatrix) {
                            self.drawTransformMatrix(displayBuffers[idx].transformMatrix, buffer, sphereProgram, self.gl.TRIANGLES, j);
                        } else if (displayBuffers[idx].transformMatrixInteractive) {
                            self.drawTransformMatrixInteractive(displayBuffers[idx].transformMatrixInteractive, displayBuffers[idx].transformOriginInteractive, buffer, sphereProgram, self.gl.TRIANGLES, j);
                        } else {
                            if (self.ext) {
                                if(self.doAnaglyphStereo && !self.WEBGL2) {
                                    self.gl.disableVertexAttribArray(sphereProgram.vertexColourAttribute);
                                    self.gl.vertexAttrib4f(sphereProgram.vertexColourAttribute, ...self.currentAnaglyphColor)
                                }
                                self.drawMaxElementsUInt(self.gl.TRIANGLES, buffer.triangleVertexIndexBuffer[0].numItems);
                            } else {
                                self.gl.drawElements(self.gl.TRIANGLES, buffer.triangleVertexIndexBuffer[0].numItems, self.gl.UNSIGNED_SHORT, 0);
                            }
                        }
                    }
                } else {
                    for (isphere = 0; isphere < triangleVertices[j].length / 3; isphere++) {
                        theOffSet[0] = triangleVertices[j][isphere * 3];
                        theOffSet[1] = triangleVertices[j][isphere * 3 + 1];
                        theOffSet[2] = triangleVertices[j][isphere * 3 + 2];
                        self.gl.vertexAttrib4f(sphereProgram.vertexColourAttribute, triangleColours[j][isphere * 4], triangleColours[j][isphere * 4 + 1], triangleColours[j][isphere * 4 + 2], triangleColours[j][isphere * 4 + 3]);
                        self.gl.uniform3fv(sphereProgram.offset, theOffSet);
                        self.gl.uniform1f(sphereProgram.size, primitiveSizes[j][isphere] * radMult);
                        if (displayBuffers[idx].transformMatrix) {
                            self.drawTransformMatrix(displayBuffers[idx].transformMatrix, buffer, sphereProgram, self.gl.TRIANGLES, j);
                        } else if (displayBuffers[idx].transformMatrixInteractive) {
                            self.drawTransformMatrixInteractive(displayBuffers[idx].transformMatrixInteractive, displayBuffers[idx].transformOriginInteractive, buffer, sphereProgram, self.gl.TRIANGLES, j);
                        } else {
                            if (self.ext) {
                                if(self.doAnaglyphStereo && !self.WEBGL2) {
                                    self.gl.disableVertexAttribArray(sphereProgram.vertexColourAttribute);
                                    self.gl.vertexAttrib4f(sphereProgram.vertexColourAttribute, ...self.currentAnaglyphColor)
                                }
                                self.drawMaxElementsUInt(self.gl.TRIANGLES, buffer.triangleVertexIndexBuffer[0].numItems);
                            } else {
                                self.gl.drawElements(self.gl.TRIANGLES, buffer.triangleVertexIndexBuffer[0].numItems, self.gl.UNSIGNED_SHORT, 0);
                            }
                        }
                    }
                }
            }
            self.gl.enableVertexAttribArray(sphereProgram.vertexColourAttribute);

            self.gl.useProgram(self.shaderProgramTwoDShapes);
            self.setMatrixUniforms(self.shaderProgramTwoDShapes);
            self.gl.disableVertexAttribArray(self.shaderProgramTwoDShapes.vertexColourAttribute);
            self.gl.vertexAttrib4f(self.shaderProgramTwoDShapes.vertexColourAttribute, 1.0, 1.0, 0.0, 1.0);
            const diskVertices = [];
            if (typeof (self.diskVertices) !== "undefined") {
                for (let iv = 0; iv < self.diskVertices.length; iv += 3) {
                    const vold = vec3Create([self.diskVertices[iv], self.diskVertices[iv + 1], self.diskVertices[iv + 2]]);
                    const vnew = vec3.create();
                    vec3.transformMat4(vnew, vold, invMat);
                    diskVertices[iv] = vnew[0];
                    diskVertices[iv + 1] = vnew[1];
                    diskVertices[iv + 2] = vnew[2];
                }
                self.gl.bindBuffer(self.gl.ARRAY_BUFFER, self.diskBuffer.triangleVertexPositionBuffer[0]);
                self.gl.bufferData(self.gl.ARRAY_BUFFER, new Float32Array(diskVertices), self.gl.DYNAMIC_DRAW);
            }
            const imageVertices = [];
            if (typeof (self.imageVertices) !== "undefined") {
                for (let iv = 0; iv < self.imageVertices.length; iv += 3) {
                    const vold = vec3Create([self.imageVertices[iv], self.imageVertices[iv + 1], self.imageVertices[iv + 2]]);
                    const vnew = vec3.create();
                    vec3.transformMat4(vnew, vold, invMat);
                    imageVertices[iv] = vnew[0];
                    imageVertices[iv + 1] = vnew[1];
                    imageVertices[iv + 2] = vnew[2];
                }
                self.gl.bindBuffer(self.gl.ARRAY_BUFFER, self.imageBuffer.triangleVertexPositionBuffer[0]);
                self.gl.bufferData(self.gl.ARRAY_BUFFER, new Float32Array(imageVertices), self.gl.DYNAMIC_DRAW);
            }
            for (let j = 0; j < triangleVertexIndexBuffer.length; j++) {
                if (bufferTypes[j] === "POINTS") {
                    const buffer = self.diskBuffer;
                    let scaleImage = true;
                    if (typeof (self.gl, displayBuffers[idx].supplementary["vert_tri_2d"]) !== "undefined") {
                        const tempMVMatrix = mat4.create();
                        mat4.set(tempMVMatrix, self.mvMatrix[0], self.mvMatrix[1], self.mvMatrix[2], self.mvMatrix[3], self.mvMatrix[4], self.mvMatrix[5], self.mvMatrix[6], self.mvMatrix[7], self.mvMatrix[8], self.mvMatrix[9], self.mvMatrix[10], self.mvMatrix[11], (-24.0 + displayBuffers[idx].supplementary["vert_tri_2d"][0][0] * 48.0) * self.zoom, (-24.0 + displayBuffers[idx].supplementary["vert_tri_2d"][0][1] * 48.0) * self.zoom, -self.fogClipOffset, 1.0);
                        self.gl.uniformMatrix4fv(self.shaderProgramTwoDShapes.mvMatrixUniform, false, tempMVMatrix);
                        scaleImage = false;
                    }

                    self.gl.bindBuffer(self.gl.ARRAY_BUFFER, buffer.triangleVertexNormalBuffer[0]);
                    self.gl.vertexAttribPointer(self.shaderProgramTwoDShapes.vertexNormalAttribute, buffer.triangleVertexNormalBuffer[0].itemSize, self.gl.FLOAT, false, 0, 0);
                    self.gl.bindBuffer(self.gl.ARRAY_BUFFER, buffer.triangleVertexPositionBuffer[0]);
                    self.gl.vertexAttribPointer(self.shaderProgramTwoDShapes.vertexPositionAttribute, buffer.triangleVertexPositionBuffer[0].itemSize, self.gl.FLOAT, false, 0, 0);
                    self.gl.bindBuffer(self.gl.ELEMENT_ARRAY_BUFFER, buffer.triangleVertexIndexBuffer[0]);
                    // FIXME - And loop here
                    const theOffSet = new Float32Array(3);
                    for (let ishape = 0; ishape < triangleVertices[j].length / 3; ishape++) {
                        theOffSet[0] = triangleVertices[j][ishape * 3];
                        theOffSet[1] = triangleVertices[j][ishape * 3 + 1];
                        theOffSet[2] = triangleVertices[j][ishape * 3 + 2];
                        self.gl.uniform3fv(self.shaderProgramTwoDShapes.offset, theOffSet);
                        if (scaleImage) {
                            self.gl.uniform1f(self.shaderProgramTwoDShapes.size, primitiveSizes[j][ishape]);
                        } else {
                            self.gl.uniform1f(self.shaderProgramTwoDShapes.size, primitiveSizes[j][ishape] * self.zoom);
                        }

                        self.gl.vertexAttrib4f(self.shaderProgramTwoDShapes.vertexColourAttribute, triangleColours[j][ishape * 4], triangleColours[j][ishape * 4 + 1], triangleColours[j][ishape * 4 + 2], triangleColours[j][ishape * 4 + 3]);

                        if (self.ext) {
                            self.gl.drawElements(self.gl.TRIANGLE_FAN, buffer.triangleVertexIndexBuffer[0].numItems, self.gl.UNSIGNED_INT, 0);
                        } else {
                            self.gl.drawElements(self.gl.TRIANGLE_FAN, buffer.triangleVertexIndexBuffer[0].numItems, self.gl.UNSIGNED_SHORT, 0);
                        }
                    }
                    if (typeof (self.gl, displayBuffers[idx].supplementary["vert_tri_2d"]) !== "undefined") {
                        self.setMatrixUniforms(self.shaderProgramTwoDShapes);
                    }
                }
            }

            self.gl.enableVertexAttribArray(self.shaderProgramTwoDShapes.vertexColourAttribute);

            self.gl.useProgram(self.shaderProgramLines);
            const linesFaded = bufferFade < 1.0;
            if (linesFaded) setLinesFade(self, self.shaderProgramLines, bufferFade);
            for (let j = 0; j < triangleVertexIndexBuffer.length; j++) {
                if (bufferTypes[j] !== "LINE_LOOP" && bufferTypes[j] !== "LINE_STRIP") {
                    continue;
                }
                self.gl.bindBuffer(self.gl.ARRAY_BUFFER, triangleVertexPositionBuffer[j]);
                self.gl.vertexAttribPointer(self.shaderProgramLines.vertexPositionAttribute, triangleVertexPositionBuffer[j].itemSize, self.gl.FLOAT, false, 0, 0);
                self.gl.bindBuffer(self.gl.ARRAY_BUFFER, triangleColourBuffer[j]);
                self.gl.vertexAttribPointer(self.shaderProgramLines.vertexColourAttribute, triangleColourBuffer[j].itemSize, self.gl.FLOAT, false, 0, 0);
                self.gl.bindBuffer(self.gl.ELEMENT_ARRAY_BUFFER, triangleVertexIndexBuffer[j]);
                //self.gl.disableVertexAttribArray(2)
                if (bufferTypes[j] === "LINES") {
                    //console.log("Try to draw "+triangleVertexIndexBuffer[j].numItems+" lines, "+triangleColourBuffer[j].numItems+" colours, "+triangleVertexPositionBuffer[j].numItems+" vertices.");
                    if (self.ext) {
                        self.gl.drawElements(self.gl.LINES, triangleVertexIndexBuffer[j].numItems, self.gl.UNSIGNED_INT, 0);
                    } else {
                        self.gl.drawElements(self.gl.LINES, triangleVertexIndexBuffer[j].numItems, self.gl.UNSIGNED_SHORT, 0);
                    }
                }
                if (bufferTypes[j] === "LINE_STRIP") {
                    //console.log("Try to draw "+triangleVertexIndexBuffer[j].numItems+" lines, "+triangleColourBuffer[j].numItems+" colours, "+triangleVertexPositionBuffer[j].numItems+" vertices.");
                    if (self.ext) {
                        self.gl.drawElements(self.gl.LINE_STRIP, triangleVertexIndexBuffer[j].numItems, self.gl.UNSIGNED_INT, 0);
                    } else {
                        self.gl.drawElements(self.gl.LINE_STRIP, triangleVertexIndexBuffer[j].numItems, self.gl.UNSIGNED_SHORT, 0);
                    }
                }
            }

            // Still the lines program: back to solid for whoever draws with it next
            if (linesFaded) setLinesFade(self, self.shaderProgramLines, 1.0);

            self.gl.useProgram(self.shaderProgramThickLines);
            self.gl.uniform3fv(self.shaderProgramThickLines.screenZ, self.screenZ);
            self.gl.enableVertexAttribArray(self.shaderProgramThickLines.vertexNormalAttribute);
            self.setMatrixUniforms(self.shaderProgramThickLines);
            self.gl.uniformMatrix4fv(self.shaderProgramThickLines.pMatrixUniform, false, self.pmvMatrix);
            // A map drawn as a mesh fades here (lines-fragment-shader.js)
            if (linesFaded) setLinesFade(self, self.shaderProgramThickLines, bufferFade);

            for (let j = 0; j < triangleVertexIndexBuffer.length; j++) {
                if (bufferTypes[j] !== "LINES" && bufferTypes[j] !== "CIRCLES") {
                    continue;
                }
                // FIXME ? We assume all are the same size. Anything else is a little tricky for now.
                if (typeof (displayBuffers[idx].primitiveSizes) !== "undefined" && typeof (displayBuffers[idx].primitiveSizes[j]) !== "undefined" && typeof (displayBuffers[idx].primitiveSizes[j][0]) !== "undefined") {
                    self.gl.uniform1f(self.shaderProgramThickLines.pixelZoom, displayBuffers[idx].primitiveSizes[j][0] * 0.04 * self.zoom);
                } else {
                    self.gl.uniform1f(self.shaderProgramThickLines.pixelZoom, 1.0 * 0.04 * self.zoom);
                }
                self.gl.bindBuffer(self.gl.ARRAY_BUFFER, triangleVertexNormalBuffer[j]);
                self.gl.vertexAttribPointer(self.shaderProgramThickLines.vertexNormalAttribute, triangleVertexNormalBuffer[j].itemSize, self.gl.FLOAT, false, 0, 0);
                self.gl.bindBuffer(self.gl.ARRAY_BUFFER, triangleVertexPositionBuffer[j]);
                self.gl.vertexAttribPointer(self.shaderProgramThickLines.vertexPositionAttribute, triangleVertexPositionBuffer[j].itemSize, self.gl.FLOAT, false, 0, 0);
                self.gl.bindBuffer(self.gl.ARRAY_BUFFER, triangleColourBuffer[j]);
                if(displayBuffers[idx].customColour&&displayBuffers[idx].customColour.length==4){
                    self.gl.disableVertexAttribArray(self.shaderProgramThickLines.vertexColourAttribute);
                    self.gl.vertexAttrib4f(self.shaderProgramThickLines.vertexColourAttribute, ...displayBuffers[idx].customColour)
                } else {
                    self.gl.enableVertexAttribArray(self.shaderProgramThickLines.vertexColourAttribute);
                    self.gl.vertexAttribPointer(self.shaderProgramThickLines.vertexColourAttribute, triangleColourBuffer[j].itemSize, self.gl.FLOAT, false, 0, 0);
                }
                self.gl.bindBuffer(self.gl.ELEMENT_ARRAY_BUFFER, triangleVertexIndexBuffer[j]);

                if (displayBuffers[idx].transformMatrix) {
                    self.drawTransformMatrixPMV(displayBuffers[idx].transformMatrix, displayBuffers[idx], self.shaderProgramThickLines, self.gl.TRIANGLES, j);
                } else if (displayBuffers[idx].transformMatrixInteractive) {
                    self.drawTransformMatrixInteractivePMV(displayBuffers[idx].transformMatrixInteractive, displayBuffers[idx].transformOriginInteractive, displayBuffers[idx], self.shaderProgramThickLines, self.gl.TRIANGLES, j);
                } else {
                    if (self.ext) {
                        self.drawMaxElementsUInt(self.gl.TRIANGLES, triangleVertexIndexBuffer[j].numItems);
                    } else {
                        self.gl.drawElements(self.gl.TRIANGLES, triangleVertexIndexBuffer[j].numItems, self.gl.UNSIGNED_SHORT, 0);
                    }
                }
            }
            if (linesFaded) {
                // The matrix draws above may have changed program: this one, explicitly
                self.gl.useProgram(self.shaderProgramThickLines);
                setLinesFade(self, self.shaderProgramThickLines, 1.0);
            }
        }

        // The hover highlight is a blended overlay drawn on top of the geometry, so it has no
        // business in the passes that are not building the visible image: it would write colour
        // into the shadow map, and into the G-buffers where it would feed SSAO and edge detection.
        //
        // It does belong in the depth-peel passes. As soon as any one visible buffer is
        // transparent the whole scene switches to depth peeling, and the peel passes are then the
        // only place the geometry is drawn at all, so skipping them would lose the highlight
        // entirely. What it must not do is inherit their blend state - see below.
        const drawingVisibleImage = !calculatingShadowMap && !self.drawingGBuffers

        // hoveridx is an index into displayBuffers, and that array is rebuilt whenever buffers are
        // added or removed, so the index can outlive the buffer it referred to. Fetched once,
        // rather than indexed repeatedly below, so a stale index cannot throw part-way through a
        // frame and take the rest of the draw with it.
        // Which buffer this pass lights, and which of its pick points.
        //
        // Usually the pointer: hoveridx and hover_point are what the pick wrote. But a hover
        // can also come from somewhere with no pointer in it at all - the sequence viewer
        // naming a residue - and a surface can light that residue just as well, because
        // uHoveredPoint does not care where the index came from. The pointer wins where both
        // have an opinion, matching the instanced path above.
        let overlayIdx = hoveridx
        let overlayPoint = hoverPoint
        if(!(overlayIdx > -1 && overlayPoint > -1) && hoveredSection){
            const asked = displayBuffers.findIndex(buffer => buffer.id === hoveredSection.bufferId)
            // Only a mesh with the influence data can be lit this way. A sectioned mesh is
            // handled during the main draw, by uHighlightFrom and uHighlightTo.
            if(asked > -1 && displayBuffers[asked].pick_info?.influence_weights_texture){
                overlayIdx = asked
                overlayPoint = hoveredSection.section
            }
        }

        const hoveredBuffer = overlayIdx>-1 ? displayBuffers[overlayIdx] : undefined

        // Only the smooth mesh highlight can be drawn by this pass, and it is the only thing that
        // should be: the pass uses the non-instanced program and a non-instanced draw, so pointing
        // it at an instanced buffer would put a single untransformed copy of the shared mesh at
        // the world origin. The instanced shapes highlight themselves during the main draw
        // instead, via uHoveredInstance, so requiring the influence textures here keeps them out.
        const hoveredHasInfluenceTextures = !!hoveredBuffer?.pick_info?.influence_weights_texture
            && !!hoveredBuffer?.pick_info?.influence_point_indexes_texture
            && !!hoveredBuffer?.pick_info?.influence_index_offsets_texture

        // A mesh that is one whole thing - a cavity - wants the same overlay with no falloff.
        //
        // It can use this pass for the same reason a smooth mesh can: it is not instanced. What
        // it lacks is the influence data, and it does not need it. Leaving uHoveredPoint at the
        // sentinel makes the vertex shader take its other branch and set vHighlight to 1
        // everywhere, which gives full alpha across the mesh. So the whole thing lights solid orange with no shader change at all.
        const hoveredWholeMesh = !hoveredHasInfluenceTextures
            && !!hoveredBuffer?.pick_info?.highlight_whole

        /**
         * A mesh drawn again over itself, blended, each vertex as opaque as the share of it the given point has (summed
         * over the points whose code matches under the mask), in `colour`: the hover's orange, or the selection's fill.
         * `textures`: the influence lists to sum over; null for a whole mesh, every vertex fully.
         */
        const drawInfluenceOverlay = (target: number, textures: InfluenceTextures | null, code: number, mask: number, colour: number[],
                                      copy: ArrayLike<number> | null = null) => {
                 const triangleVertexNormalBuffer = displayBuffers[target].triangleVertexNormalBuffer
                 const triangleVertexPositionBuffer = displayBuffers[target].triangleVertexPositionBuffer
                 const triangleVertexIndexBuffer = displayBuffers[target].triangleVertexIndexBuffer
                 const theShader = self.shaderProgram
                 self.gl.useProgram(theShader)
                 // Over a symmetry copy, where the hover is on one (symmetryHover.ts)
                 if(copy) self.applySymmetryMatrix(theShader, copy, mat4.create(), mat4.create())
                 // Only for the smooth-mesh case; the whole-mesh one has no such textures and
                 // must not be handed undefined ones.
                 if(textures){
                 if(theShader.uPointTex !== null){
                     self.gl.uniform1i(theShader.uPointTex, 7);
                     self.gl.activeTexture(self.gl.TEXTURE7);
                     self.gl.bindTexture(self.gl.TEXTURE_2D, textures.point);
                     self.gl.uniform1ui(theShader.uPointTexWidth, textures.pointWidth);
                 }
                 if(theShader.uWeightTex !== null){
                     self.gl.uniform1i(theShader.uWeightTex, 8);
                     self.gl.activeTexture(self.gl.TEXTURE8);
                     self.gl.bindTexture(self.gl.TEXTURE_2D, textures.weight);
                     self.gl.uniform1ui(theShader.uWeightTexWidth, textures.weightWidth);
                 }
                 if(theShader.uOffsetTex !== null){
                     self.gl.uniform1i(theShader.uOffsetTex, 9);
                     self.gl.activeTexture(self.gl.TEXTURE9);
                     self.gl.bindTexture(self.gl.TEXTURE_2D, textures.offset);
                     self.gl.uniform1ui(theShader.uOffsetTexWidth, textures.offsetWidth);
                 }
                 }
                 self.gl.uniform1ui(theShader.uHoveredPoint, code >>> 0);
                 if(theShader.uHoverMask){
                     self.gl.uniform1ui(theShader.uHoverMask, mask >>> 0);
                 }
                 self.hoverBuffer ??= self.gl.createBuffer()
                 self.gl.enableVertexAttribArray(theShader.vertexNormalAttribute)
                 self.gl.bindBuffer(self.gl.ARRAY_BUFFER, triangleVertexNormalBuffer[0])
                 self.gl.vertexAttribPointer(theShader.vertexNormalAttribute, triangleVertexNormalBuffer[0].itemSize, self.gl.FLOAT, false, 0, 0)

                 self.gl.enableVertexAttribArray(theShader.vertexPositionAttribute)
                 self.gl.bindBuffer(self.gl.ARRAY_BUFFER, triangleVertexPositionBuffer[0])
                 self.gl.vertexAttribPointer(theShader.vertexPositionAttribute, triangleVertexPositionBuffer[0].itemSize, self.gl.FLOAT, false, 0, 0)

                 // Blending is the whole mechanism by which this overlay leaves the rest of the
                 // mesh alone: where the influence weight is low it emits an alpha of nearly
                 // zero and so contributes nothing. The depth-peel and G-buffer passes disable
                 // BLEND, and with blending off the overlay stops blending over the surface and
                 // *replaces* it - writing that near-zero alpha across the whole mesh and leaving
                 // only the hovered region visible. So do not inherit the pass's blend state;
                 // set it here and put it back afterwards.
                 const blendWasEnabled = self.gl.isEnabled(self.gl.BLEND);
                 self.gl.enable(self.gl.BLEND);
                 self.gl.enable(self.gl.DEPTH_TEST);
                 self.gl.depthFunc(self.gl.LEQUAL);
                 self.gl.depthMask(false);
                 self.gl.disableVertexAttribArray(theShader.vertexColourAttribute);
                 self.gl.vertexAttrib4f(theShader.vertexColourAttribute, colour[0], colour[1], colour[2], colour[3])

                 self.gl.bindBuffer(self.gl.ELEMENT_ARRAY_BUFFER, triangleVertexIndexBuffer[0]);
                 self.drawMaxElementsUInt(self.gl.TRIANGLES, triangleVertexIndexBuffer[0].numItems)
                 self.gl.enable(self.gl.DEPTH_TEST);
                 self.gl.depthFunc(self.gl.LESS);
                 self.gl.depthMask(true);
                 if(!blendWasEnabled) self.gl.disable(self.gl.BLEND);
                 if(copy){
                     self.setLightUniforms(theShader);
                     self.gl.uniformMatrix4fv(theShader.mvMatrixUniform, false, self.mvMatrix);
                     self.gl.uniformMatrix4fv(theShader.mvInvMatrixUniform, false, self.mvInvMatrix);
                 }
        }

        // The residue selection on ribbons and surfaces (meshSelection.ts): a pale fill in its colour, under the hover's,
        // and outlined (hoverOutline.ts). Not in a picture, as the selection's balls are not.
        if(drawingVisibleImage && !hoverSuppressed){
            const colour = selectionFillColour()
            const selectedMeshes = displayBuffers.flatMap((buffer, target) =>
                buffer?.visible && buffer.bufferTypes?.[0] === "TRIANGLES" && buffer.pick_info?.selected_owners ? [{ buffer, target }] : [])
            // Not a see-through surface round bonds that show the selection themselves (outlineVisibility.ts)
            const shows = whatShows(selectedMeshes.map(({ buffer }) => buffer), selectionRunBuffers(displayBuffers))
            for(const { buffer, target } of selectedMeshes){
                if(!shows.mesh(buffer)) continue
                const textures = selectionTextures(self.gl as WebGL2RenderingContext, buffer.pick_info)
                if(textures) drawInfluenceOverlay(target, textures, SELECTED_POINT, SELECTED_MASK, colour)
            }
        }

        if(drawingVisibleImage && hoveredBuffer && overlayPoint>-1
           && (hoveredHasInfluenceTextures || hoveredWholeMesh)
           && displayBuffers[overlayIdx].bufferTypes[0]==="TRIANGLES"){
            //TODO - We don't really need to do self.draw at all. This could be done in the
            //       general drawing above.
            // The sentinel the vertex shader compares against: anything at or above it
            // means "not hovering a particular point", which is the branch that sets
            // vHighlight to 1 for every vertex. That is precisely the whole-mesh case.
            //
            // Otherwise the point is identified by its code, not by its index, where the
            // mesh supplies codes - a surface does, packing the chain into the high half
            // so that masking the low half lights the chain and masking everything
            // lights the molecule. A mesh without codes, a metaball, keeps comparing
            // whole indices and is unaffected.
            const ownerCodes = displayBuffers[overlayIdx].pick_info?.owner_codes
            const hoveredCode = ownerCodes && overlayPoint < ownerCodes.length
                ? ownerCodes[overlayPoint] : overlayPoint
            const hoverMask = ownerCodes ? ownerMaskForLevel(self.pickLevel) : 0xFFFFFFFF

            // The hovered mesh, and the others of its highlight group (highlightGroup.ts: a
            // nucleic acid's backbone and its base sticks), with the same code and mask - their
            // owner codes come from one numbering, so the code names the same residue in each.
            // A sibling needs influence textures of its own; the whole-mesh case is the hovered
            // mesh's alone.
            const targets = [overlayIdx, ...highlightSiblings(displayBuffers, overlayIdx).filter(idx =>
                !!displayBuffers[idx].pick_info?.influence_weights_texture
                && !!displayBuffers[idx].pick_info?.influence_point_indexes_texture
                && !!displayBuffers[idx].pick_info?.influence_index_offsets_texture
                && displayBuffers[idx].bufferTypes?.[0]==="TRIANGLES")]
            // Fainter where an outline marks the hovered part too (hoverOutline.ts)
            const fill = hoverOutlineSettings.enabled && hoverOutlineSettings.meshes ? hoverOutlineSettings.meshFill : 1.0
            // Not a see-through surface round bonds the hover lights too: they are what is looked at (outlineVisibility.ts)
            const shows = whatShows(targets.map(target => displayBuffers[target]),
                hoverRunBuffers(displayBuffers, self.pickLevel, hoveridx, hoverPoint, hoveredSection))
            for(const target of targets){
                if(!shows.mesh(displayBuffers[target])) continue
                // On the symmetry copy the hover is on, if this mesh has it (symmetryHover.ts)
                const copies = symmetryCopies(displayBuffers[target])
                const litCopy = hoveredCopyOf(copies, hoverSymmetry)
                if(litCopy === null) continue
                const targetHasInfluenceTextures = target === overlayIdx ? hoveredHasInfluenceTextures : true
                const info = displayBuffers[target].pick_info
                drawInfluenceOverlay(target,
                    targetHasInfluenceTextures ? {
                        point: info.influence_point_indexes_texture, pointWidth: info.influence_point_indexes_width,
                        weight: info.influence_weights_texture, weightWidth: info.influence_weights_width,
                        offset: info.influence_index_offsets_texture, offsetWidth: info.influence_index_offsets_width,
                    } : null,
                    hoveredWholeMesh ? 0xFFFFFFFF : hoveredCode, hoveredWholeMesh ? 0xFFFFFFFF : hoverMask, [0.9, 0.5, 0.0, fill],
                    litCopy > -1 ? copies[litCopy] : null)
            }
        }

        // Same restriction and the same stale-index guard. This overlay needs no blend state of
        // its own: it draws fully opaque, so it lands the same way whether blending is on or off.
        const indicesCopies = hoveredBuffer && hoverIndices.length > 0 ? symmetryCopies(displayBuffers[hoveridx]) : []
        const indicesCopy = hoveredBuffer && hoverIndices.length > 0 ? hoveredCopyOf(indicesCopies, hoverSymmetry) : null
        if(drawingVisibleImage && hoveredBuffer && hoverIndices.length>0 && indicesCopy !== null){

            const bufferTypes = displayBuffers[hoveridx].bufferTypes
            if(bufferTypes[0]==="TRIANGLES"){

                 const triangleVertexNormalBuffer = displayBuffers[hoveridx].triangleVertexNormalBuffer
                 const triangleVertexPositionBuffer = displayBuffers[hoveridx].triangleVertexPositionBuffer

                 const theShader = self.shaderProgram
                 self.gl.useProgram(theShader)
                 self.hoverBuffer ??= self.gl.createBuffer()
                 self.gl.enableVertexAttribArray(theShader.vertexNormalAttribute)
                 self.gl.bindBuffer(self.gl.ARRAY_BUFFER, triangleVertexNormalBuffer[0])
                 self.gl.vertexAttribPointer(theShader.vertexNormalAttribute, triangleVertexNormalBuffer[0].itemSize, self.gl.FLOAT, false, 0, 0)

                 self.gl.enableVertexAttribArray(theShader.vertexPositionAttribute)
                 self.gl.bindBuffer(self.gl.ARRAY_BUFFER, triangleVertexPositionBuffer[0])
                 self.gl.vertexAttribPointer(theShader.vertexPositionAttribute, triangleVertexPositionBuffer[0].itemSize, self.gl.FLOAT, false, 0, 0)

                 self.gl.disable(self.gl.DEPTH_TEST)
                 self.gl.depthFunc(self.gl.ALWAYS)
                 self.gl.disableVertexAttribArray(theShader.vertexColourAttribute);
                 self.gl.vertexAttrib4f(theShader.vertexColourAttribute, 0.0, 0.0, 0.0, 1.0)

                 self.gl.bindBuffer(self.gl.ELEMENT_ARRAY_BUFFER, self.hoverBuffer)
                 self.gl.bufferData(self.gl.ELEMENT_ARRAY_BUFFER, new Uint32Array(hoverIndices), self.gl.DYNAMIC_DRAW)
                 // Over the symmetry copy the hover is on (symmetryHover.ts)
                 if(indicesCopy > -1) self.applySymmetryMatrix(theShader, indicesCopies[indicesCopy], mat4.create(), mat4.create())
                 self.drawMaxElementsUInt(self.gl.TRIANGLES, hoverIndices.length)
                 if(indicesCopy > -1){
                     self.setLightUniforms(theShader);
                     self.gl.uniformMatrix4fv(theShader.mvMatrixUniform, false, self.mvMatrix);
                     self.gl.uniformMatrix4fv(theShader.mvInvMatrixUniform, false, self.mvInvMatrix);
                 }

                 // Put the depth state back. This overlay deliberately draws in front of
                 // everything, but leaving DEPTH_TEST off and depthFunc at ALWAYS would carry
                 // into whatever is drawn next - the sibling overlay above restores LESS and
                 // depthMask for the same reason.
                 self.gl.enable(self.gl.DEPTH_TEST)
                 self.gl.depthFunc(self.gl.LESS)

            }
        }

        // Put the depth range back for whatever is drawn next. Left compressed, it would pull
        // every later pass towards the viewer, which is the sort of fault that shows up
        // somewhere else entirely.
        if (nearRangeSet) {
            self.gl.depthRange(0.0, 1.0);
        }
    }

/**
 * A frame drawn by another renderer (MGWebGL.externalRenderer: the WebGPU main view), with
 * everything drawScene does for a frame that is not WebGL drawing, so that the rest of Moorhen
 * finds the frame it expects: the camera advanced; the matrices GLrender would have left, which
 * picking (unProject) and the overlays read; picking's grain; the 2D overlay's quaternion; the
 * overlay text's glyph atlas (which the other renderer draws from); and the FPS meter's timings.
 *
 * A divided canvas (three ways, stereo side by side or crossed, multiple views) as drawScene
 * leaves it too: its layout kept current (getMultiViewInfo: multiple views get a cell a group);
 * the overlay text gathered for the first view, where it is drawn; and the projection and
 * viewport of the last view drawn, which picking reads with getThreeWayMatrixAndViewPort.
 */
function drawExternalFrame(self: MGWebGL, external: ExternalRenderer): void {
        advanceCamera(self)

        const width = self.gl.viewportWidth;
        const height = self.gl.viewportHeight;
        self.currentViewport = [0, 0, width, height];
        const { projection, view } = viewProjection(cameraFrame(self, width / height));
        self.pMatrix = projection;
        self.mvMatrix = view;
        const invQuat = quat4.create();
        quat4Inverse(self.myQuat, invQuat);
        const invMat = quatToMat4(invQuat);
        self.mvInvMatrix = invMat;
        vec3.set(self.screenZ, 0.0, 0.0, 1.0);
        vec3.transformMat4(self.screenZ, self.screenZ, invMat);
        // drawTriangles keeps this current for WebGL frames.
        self.pickLevel = levelForHeight(visibleHeight(self.zoom), self.pickLevel)

        // A copy, every frame, as WebGL's frames give one. The 2D overlay redraws - the axes, and the
        // scale bar from the store's zoom - only when the quaternion it is handed changes by
        // reference, and the camera's does not change on a zoom. WebGL's frames hand it a new one
        // without saying so: GLrender replaces myQuat with a clone whenever it sets up the
        // projection. Passing the camera's own here left the axes and scale bar still while WebGPU drew.
        self.props.setDrawQuat(quat4.clone(self.myQuat))

        const divided = self.doMultiView || self.doThreeWayView || self.doSideBySideStereo || self.doCrossEyedStereo;
        const layout = divided ? getMultiViewInfo(self) : null;
        const viewports = layout?.viewports ?? [];
        if (layout && viewports.length > 0 && !(self.doMultiView && layout.multiViewGroupsKeys.length === 0)) {
            const firstQuat = quat4.clone(self.myQuat);
            quat4.multiply(firstQuat, firstQuat, layout.quats[0]);
            const firstInverse = quat4.create();
            quat4Inverse(firstQuat, firstInverse);
            gatherTextOverlays(self, quatToMat4(firstInverse), layout.ratioMult, Math.sqrt(height / viewports[0][3]));
            self.currentViewport = viewports[viewports.length - 1];
            self.pMatrix = viewProjection(cameraFrame(self, width / height * layout.ratioMult)).projection;
        } else {
            gatherTextOverlays(self, invMat);
        }

        external.draw();

        if(self.showFPS){
            self.nFrames += 1;
            const thisTime = performance.now();
            const mspf = thisTime - self.prevTime;
            self.mspfArray.push(mspf);
            if(self.mspfArray.length>200) self.mspfArray.shift();
            self.prevTime = thisTime;
        }
}

export function drawScene(self: MGWebGL) : void {

        // See-through while any 2D object is drawn behind the scene (backgroundClearColour).
        self.transparentLiveBackground = anyOverlayBehindScene(self.store.getState().overlays)

        // Another renderer drawing the main view takes the frame, unless it is one read back from
        // the WebGL canvas (a screenshot, save_pixel_data) or one it declines. See externalRenderer.ts.
        const external = self.externalRenderer;
        if (external && !self.renderToTexture && !self.save_pixel_data && external.willDraw()) {
            drawExternalFrame(self, external);
            return;
        }

        // Only read when the counters are installed, so an uninstrumented frame pays for one
        // branch and nothing else.
        const drawSceneStart = renderStats.enabled ? performance.now() : 0;
        if(renderStats.enabled) beginGpuTimer(self.gl as WebGL2RenderingContext);

        // The camera is advanced here, immediately before anything reads it, rather than from a
        // loop of its own: one clock, and the frame always shows where the camera is *now* rather
        // than where some other loop last left it. Inside the timer, because advancing the camera
        // is part of the frame's work. See advanceCamera.
        advanceCamera(self)

        if(self.renderToTexture&&(!self.screenshotBuffersReady))
            self.initTextureFramebuffer();

        // With a see-through background the fog fades rather than colours, as WebGPU's does.
        setFogFade(self, seeThroughBackground(self));

        const displayBuffers = self.store.getState().glRef.displayBuffers

        let dirty = false
        const thisdisplayBufferslength = displayBuffers.length;

        for (let idx = 0; idx < thisdisplayBufferslength; idx++) {
            if (displayBuffers[idx].isDirty) {
                dirty = true;
                break
            }
        }
        if(dirty) self.buildBuffers()
        if(isNaN(self.myQuat[0])||isNaN(self.myQuat[1])||isNaN(self.myQuat[2])||isNaN(self.myQuat[3])){
            console.log("Something's gone wrong!!!!!!!!!!!!!")
            console.log(self.myQuat)
        }

        // Not while the camera is being driven. This used to test `animating`, which meant "a
        // centring move is running" and so missed a movie entirely - the movie code had to set the flag
        // by hand to get the same effect. `moving` is the condition that was always meant: a move
        // or a movie is in flight, and the store will hear about it when the camera comes to rest.
        //
        // The store's copy of the orientation is not sent from here any more.
        //
        // It used to be, once per drawn frame, and that was expensive in a way that did not show
        // up until recently: Redux freezes what it is given while the camera writes this array in
        // place, so the dispatch had to send a *copy* - and a fresh array every frame is a fresh
        // reference every frame, so every selector reading the stored quaternion re-rendered sixty
        // times a second throughout a drag. MoorhenWebMG, the scene sliders and the 3D objects
        // dialog all read it.
        //
        // echoViewToStore now sends it, from the camera's own subscription, and only when the
        // value has actually changed. That fires when the camera is turned, set, released or
        // arrives - never per frame of a move, which is the same restraint the `!moving` guard
        // here was expressing. One echo, in one place, for every way of moving the camera.
        //
        // setDrawQuat stays: it is React state rather than Redux, does not freeze, and is
        // deliberately given the live array so that a rotation does not re-render the 2D overlay.
        self.props.setDrawQuat(self.myQuat)

        // Decided here, before theShaders is built, because the shader variant chosen below
        // depends on it and that list must already hold the right programs. It used to be
        // computed further down; nothing between there and here reads it.
        self.doPeel = false;
        if(self.doOrderIndependentTransparency){
            for (let idx = 0; idx < displayBuffers.length && !self.doPeel; idx++) {
                if (displayBuffers[idx].visible) {
                    const triangleVertexIndexBuffer = displayBuffers[idx].triangleVertexIndexBuffer;
                    for (let j = 0; j < triangleVertexIndexBuffer.length&& !self.doPeel; j++) {
                        if (displayBuffers[idx].transparent&&!displayBuffers[idx].isHoverBuffer) {
                            self.doPeel = true;
                        }
                    }
                }
            }
        }

        // Pick the discard-free programs when nothing needs a discard: the projection clips the
        // slab through its own near and far planes, so the clip test in the shader can only
        // agree with it, and the peel test only matters while peeling.
        //
        // Derived from the same inputs the projection itself uses rather than read from a flag
        // GLrender sets, because GLrender runs after this - a flag would be a frame stale, and
        // a stale "the hardware is clipping" is a front clip that silently stops working.
        //
        // slab.exact is false only when a perspective near plane had to be clamped to stay
        // positive, which happens when the front clip is dragged to or behind the eye. The
        // discards are then the only thing enforcing the slab, so the full programs are used.
        //
        // Swapped wholesale rather than chosen at each use, so the dozens of places that read
        // self.shaderProgram need no knowledge of this at all.
        const slabForShaders = slabNearFar(
            self.gl_clipPlane0[3], self.gl_clipPlane1[3], self.gl_fog_end, self.doPerspectiveProjection);
        const useFastShaders = slabForShaders.exact && !self.doPeel;
        self.shaderProgram = useFastShaders ? self.shaderProgramFast : self.shaderProgramClip;
        self.shaderProgramInstanced = useFastShaders ? self.shaderProgramInstancedFast : self.shaderProgramInstancedClip;
        self.shaderProgramThickLinesNormal = useFastShaders ? self.shaderProgramThickLinesNormalFast : self.shaderProgramThickLinesNormalClip;

        // Every program that can draw into a peel layer. The two line programs were missing, so
        // they never got the peel uniforms and a transparent map mesh appeared in every layer.
        const theShaders = [
            self.shaderProgram,
            self.shaderProgramInstanced,
            self.shaderProgramThickLinesNormal,
            self.shaderProgramPerfectSpheres,
            self.shaderProgramTextInstanced,
            self.shaderProgramThickLines,
            self.shaderProgramLines
        ];

        theShaders.forEach(shader => {
            self.gl.useProgram(shader);
            self.gl.uniform1i(shader.peelNumber,-1);
        })

        self.currentViewport = [0, 0, self.gl.viewportWidth, self.gl.viewportHeight]
        const oldMouseDown = self.mouseDown;

        const origQuat = quat4.clone(self.myQuat);
        const origOrigin = self.origin
        const multiViewInfo = getMultiViewInfo(self)
        const multiViewOrigins = multiViewInfo.multiViewOrigins
        const multiViewGroupsKeys = multiViewInfo.multiViewGroupsKeys
        const quats = multiViewInfo.quats
        const viewports = multiViewInfo.viewports
        const ratioMult = multiViewInfo.ratioMult
        const multi_rows_cols = multiViewInfo.multi_rows_cols

        if ((self.doEdgeDetect||self.doSSAO)&&self.WEBGL2) {
            if(self.renderToTexture) {
                self.gBuffersFramebufferSize = 4096;
                if(self.gFramebuffer){
                    self.gl.deleteFramebuffer(self.gFramebuffer);
                    self.gFramebuffer = null;
                }
                self.createGBuffers(self.gBuffersFramebufferSize,self.gBuffersFramebufferSize);
            }
            if(!self.gFramebuffer) self.createGBuffers(self.gBuffersFramebufferSize,self.gBuffersFramebufferSize);
            //console.log("Do G-buffer pass for gPosition and gNormal)")
            self.gl.bindFramebuffer(self.gl.FRAMEBUFFER, self.gFramebuffer);
            self.gl.drawBuffers([self.gl.COLOR_ATTACHMENT0,self.gl.COLOR_ATTACHMENT1]);

            // Need triangle and perfect sphere gBuffer shaders
            self.drawingGBuffers = true;
            self.gl.enable(self.gl.DEPTH_TEST);

            if(self.doMultiView||self.doThreeWayView||self.doSideBySideStereo||self.doCrossEyedStereo){
                for(let i=0;i<viewports.length;i++){
                    if(self.doMultiView){
                        if(multiViewGroupsKeys.length>0){
                            self.currentMultiViewGroup = parseInt(multiViewGroupsKeys[i])
                            self.origin = groupOrigin(multiViewOrigins, self.currentMultiViewGroup, origOrigin)
                        } else {
                            continue
                        }
                    }

                    const newXQuat = quat4.clone(origQuat);
                    quat4.multiply(newXQuat, newXQuat, quats[i]);
                    self.myQuat = newXQuat
                    self.currentViewport = viewports[i]
                    const invQuat = quat4.create();
                    quat4Inverse(self.myQuat, invQuat);
                    const invMat = quatToMat4(invQuat);

                    const imageVertices = [];
                    if(typeof (self.imageVertices) !== "undefined") {
                        for (let iv = 0; iv < self.imageVertices.length; iv += 3) {
                            const vold = vec3Create([self.imageVertices[iv], self.imageVertices[iv + 1], self.imageVertices[iv + 2]]);
                            const vnew = vec3.create();
                            vec3.transformMat4(vnew, vold, invMat);
                            imageVertices[iv] = vnew[0];
                            imageVertices[iv + 1] = vnew[1];
                            imageVertices[iv + 2] = vnew[2];
                        }
                        self.gl.bindBuffer(self.gl.ARRAY_BUFFER, self.imageBuffer.triangleVertexPositionBuffer[0]);
                        self.gl.bufferData(self.gl.ARRAY_BUFFER, new Float32Array(imageVertices), self.gl.DYNAMIC_DRAW);
                    }

                    const doClear = i===0 ? true : false
                    GLrender(self, false,doClear,ratioMult);
                }
                self.myQuat = origQuat
                if(self.doMultiView&&multiViewGroupsKeys.length===0){
                    GLrender(self, false);
                }
                self.origin = origOrigin
            } else {
                self.currentViewport = [0, 0, self.gl.viewportWidth, self.gl.viewportHeight]
                GLrender(self, false);
            }

            self.drawingGBuffers = false;

            self.gl.drawBuffers([self.gl.COLOR_ATTACHMENT0]);
        }

        const f = self.gl_clipPlane0[3]+self.fogClipOffset;
        const b = Math.min(self.gl_clipPlane1[3],self.gl_fog_end);

        if (self.doEdgeDetect&&self.WEBGL2) {

            const ratio = 1.0 * self.gl.viewportWidth / self.gl.viewportHeight;

            if(self.renderToTexture) {
                self.edgeDetectFramebufferSize = 4096;
                if(self.edgeDetectFramebuffer){
                    self.gl.deleteFramebuffer(self.edgeDetectFramebuffer);
                    self.edgeDetectFramebuffer = null;
                }
                self.createGBuffers(self.gBuffersFramebufferSize,self.gBuffersFramebufferSize);
                if(!self.edgeDetectFramebuffer) self.createEdgeDetectFramebufferBuffer(4096,4096);
            } else {
                if(!self.edgeDetectFramebuffer){
                    if(ratio>1.0)
                        self.createEdgeDetectFramebufferBuffer(self.edgeDetectFramebufferSize,self.edgeDetectFramebufferSize/ratio);
                    else
                        self.createEdgeDetectFramebufferBuffer(self.edgeDetectFramebufferSize*ratio,self.edgeDetectFramebufferSize);
                }
            }

            self.gl.bindFramebuffer(self.gl.FRAMEBUFFER, self.edgeDetectFramebuffer);

            self.gl.useProgram(self.shaderProgramEdgeDetect);
            self.gl.uniform1i(self.shaderProgramEdgeDetect.gPositionTexture,0);
            self.gl.uniform1i(self.shaderProgramEdgeDetect.gNormalTexture,1);
            self.gl.uniform1f(self.shaderProgramEdgeDetect.zoom,self.zoom);

            self.gl.uniform1f(self.shaderProgramEdgeDetect.depthThreshold,self.depthThreshold);
            self.gl.uniform1f(self.shaderProgramEdgeDetect.normalThreshold,self.normalThreshold);
            if(self.renderToTexture){
                self.gl.uniform1f(self.shaderProgramEdgeDetect.scaleDepth,self.scaleDepth*4096./self.gl.viewportWidth*.5);
                self.gl.uniform1f(self.shaderProgramEdgeDetect.scaleNormal,self.scaleNormal*4096./self.gl.viewportWidth*.5);
            } else {
                self.gl.uniform1f(self.shaderProgramEdgeDetect.scaleDepth,self.scaleDepth/ratio);
                self.gl.uniform1f(self.shaderProgramEdgeDetect.scaleNormal,self.scaleNormal);
            }
            self.gl.uniform1f(self.shaderProgramEdgeDetect.xPixelOffset, 2.0/self.edgeDetectFramebuffer.width/ratio);
            self.gl.uniform1f(self.shaderProgramEdgeDetect.yPixelOffset, 2.0/self.edgeDetectFramebuffer.height/ratio);
            // The slab, so the shader can turn clip-space depth back into angstroms. This
            // replaces the depthFactor of 1/80 or 1 that used to be set here: that number was
            // standing in for the difference between the two projections' depth encodings, and
            // with the depth linearised there is a real conversion instead of a guess.
            const edgeSlab = slabNearFar(
                self.gl_clipPlane0[3], self.gl_clipPlane1[3], self.gl_fog_end, self.doPerspectiveProjection);
            self.gl.uniform1f(self.shaderProgramEdgeDetect.clipNear, edgeSlab.near);
            self.gl.uniform1f(self.shaderProgramEdgeDetect.clipFar, edgeSlab.far);
            self.gl.uniform1i(self.shaderProgramEdgeDetect.perspectiveProjection,
                              self.doPerspectiveProjection ? 1 : 0);

            self.gl.activeTexture(self.gl.TEXTURE0);
            self.gl.bindTexture(self.gl.TEXTURE_2D, self.gBufferPositionTexture);
            self.gl.activeTexture(self.gl.TEXTURE1);
            self.gl.bindTexture(self.gl.TEXTURE_2D, self.gBufferNormalTexture);

            for(let i = 0; i<16; i++)
                self.gl.disableVertexAttribArray(i);
            self.gl.enableVertexAttribArray(self.shaderProgramEdgeDetect.vertexTextureAttribute);
            self.gl.enableVertexAttribArray(self.shaderProgramEdgeDetect.vertexPositionAttribute);
            //FIXME - Size
            if(self.renderToTexture) {
                self.gl.viewport(0, 0, self.edgeDetectFramebufferSize, self.edgeDetectFramebufferSize);
            } else {
                if(ratio>1.0)
                    self.gl.viewport(0, 0, self.edgeDetectFramebufferSize, self.edgeDetectFramebufferSize/ratio);
                else
                    self.gl.viewport(0, 0, self.edgeDetectFramebufferSize*ratio, self.edgeDetectFramebufferSize);
            }

            const paintMvMatrix = mat4.create();
            const paintPMatrix = mat4.create();
            mat4.identity(paintMvMatrix);
            mat4.ortho(paintPMatrix, -1 , 1 , -1, 1, 0.1, 1000.0);
            self.gl.uniformMatrix4fv(self.shaderProgramEdgeDetect.pMatrixUniform, false, paintPMatrix);
            self.gl.uniformMatrix4fv(self.shaderProgramEdgeDetect.mvMatrixUniform, false, paintMvMatrix);

            self.gl.clearBufferfv(self.gl.COLOR, 0, [1.0, 0.0, 1.0, 1.0]);
            bindFramebufferDrawBuffers(self);

            if (self.ext) {
                self.gl.drawElements(self.gl.TRIANGLES, 6, self.gl.UNSIGNED_INT, 0);
            } else {
                self.gl.drawElements(self.gl.TRIANGLES, 6, self.gl.UNSIGNED_SHORT, 0);
            }
        }

        if (self.doSSAO&&self.WEBGL2) {
            if(self.renderToTexture){
                self.ssaoFramebufferSize = 4096;
                if(self.ssaoFramebuffer){
                    self.gl.deleteFramebuffer(self.ssaoFramebuffer);
                    self.ssaoFramebuffer = null;
                }
            }

            if(!self.ssaoFramebuffer) self.createSSAOFramebufferBuffer();
            if(!self.offScreenFramebufferSimpleBlurX) self.createSimpleBlurOffScreeenBuffers();

            self.gl.bindFramebuffer(self.gl.FRAMEBUFFER, self.ssaoFramebuffer);
            self.gl.useProgram(self.shaderProgramSSAO);
            self.gl.bindBuffer(self.gl.UNIFORM_BUFFER, self.ssaoKernelBuffer);
            self.gl.uniform1i(self.shaderProgramSSAO.gPositionTexture,0);
            self.gl.uniform1i(self.shaderProgramSSAO.gNormalTexture,1);
            self.gl.uniform1i(self.shaderProgramSSAO.texNoiseTexture,2);

            // The scene's own projection and its inverse. The shader needs the inverse to turn
            // the clip-space g-buffer back into eye space, and the forward matrix to find where
            // a sample point lands on screen - it used to project with the fullscreen quad's
            // matrix, which only resembled the right answer for an orthographic scene.
            self.gl.uniformMatrix4fv(self.shaderProgramSSAO.sceneProjection, false, self.pMatrix);
            const ssaoProjectionInverse = mat4.create();
            mat4.invert(ssaoProjectionInverse, self.pMatrix);
            self.gl.uniformMatrix4fv(self.shaderProgramSSAO.sceneProjectionInverse, false, ssaoProjectionInverse);

            // In angstroms, the same under either projection. The *2.0 and /zoom that used to be
            // here were compensating for a radius applied to a clip-space position, which is
            // why the usable range of the slider was so narrow.
            self.gl.uniform1f(self.shaderProgramSSAO.radius,self.ssaoRadius);

            self.gl.uniform1f(self.shaderProgramSSAO.bias,self.ssaoBias);
            self.gl.activeTexture(self.gl.TEXTURE0);
            self.gl.bindTexture(self.gl.TEXTURE_2D, self.gBufferPositionTexture);
            self.gl.activeTexture(self.gl.TEXTURE1);
            self.gl.bindTexture(self.gl.TEXTURE_2D, self.gBufferNormalTexture);
            self.gl.activeTexture(self.gl.TEXTURE2);
            self.gl.bindTexture(self.gl.TEXTURE_2D, self.ssaoNoiseTexture);

            for(let i = 0; i<16; i++)
                self.gl.disableVertexAttribArray(i);
            self.gl.enableVertexAttribArray(self.shaderProgramSSAO.vertexTextureAttribute);
            self.gl.enableVertexAttribArray(self.shaderProgramSSAO.vertexPositionAttribute);

            //These things probably need tweaking in the SSAO multiview case
            self.gl.uniform1f(self.shaderProgramSSAO.tileScaleBase_x,0.0);
            self.gl.uniform1f(self.shaderProgramSSAO.tileScaleBase_y,0.0);

            if(self.doThreeWayView) {
                self.gl.uniform1f(self.shaderProgramSSAO.tileScale_x,0.5);
                self.gl.uniform1f(self.shaderProgramSSAO.tileScale_y,0.5);
            } else if(self.doSideBySideStereo||self.doCrossEyedStereo) {
                self.gl.uniform1f(self.shaderProgramSSAO.tileScale_x,0.5);
                self.gl.uniform1f(self.shaderProgramSSAO.tileScale_y,1.0);
            } else if(self.doMultiView&&multi_rows_cols.rows>0&&multi_rows_cols.cols>0) {
                self.gl.uniform1f(self.shaderProgramSSAO.tileScale_x,1.0/multi_rows_cols.cols);
                self.gl.uniform1f(self.shaderProgramSSAO.tileScale_y,1.0/multi_rows_cols.rows);
            } else {
                self.gl.uniform1f(self.shaderProgramSSAO.tileScale_x,1.0);
                self.gl.uniform1f(self.shaderProgramSSAO.tileScale_y,1.0);
            }

            self.gl.viewport(0, 0, self.ssaoFramebuffer.width, self.ssaoFramebuffer.height);

            const paintMvMatrix = mat4.create();
            const paintPMatrix = mat4.create();
            mat4.identity(paintMvMatrix);
            if(self.doPerspectiveProjection){
                mat4.ortho(paintPMatrix, -2.85 , 2.85 , -2.85, 2.85, 0.1, 1000.0);
            } else {
                mat4.ortho(paintPMatrix, -1 , 1 , -1, 1, 0.1, 1000.0);
            }
            self.gl.uniformMatrix4fv(self.shaderProgramSSAO.pMatrixUniform, false, paintPMatrix);
            self.gl.uniformMatrix4fv(self.shaderProgramSSAO.mvMatrixUniform, false, paintMvMatrix);

            self.gl.clearBufferfv(self.gl.COLOR, 0, [1.0, 0.0, 1.0, 1.0]);
            bindFramebufferDrawBuffers(self);

            self.bindSSAOBuffers()

            if (self.ext) {
                self.gl.drawElements(self.gl.TRIANGLES, 6, self.gl.UNSIGNED_INT, 0);
            } else {
                self.gl.drawElements(self.gl.TRIANGLES, 6, self.gl.UNSIGNED_SHORT, 0);
            }

            // Now blur ....

            textureBlur(self, self.offScreenFramebufferSimpleBlurX.width,self.offScreenFramebufferSimpleBlurX.height,self.ssaoTexture);

        }

        if((self.doEdgeDetect||self.doSSAO)&&self.WEBGL2) {
            //Back to normal
            self.gl.activeTexture(self.gl.TEXTURE2);
            self.gl.bindTexture(self.gl.TEXTURE_2D, null);
            self.gl.activeTexture(self.gl.TEXTURE1);
            self.gl.bindTexture(self.gl.TEXTURE_2D, null);
            self.gl.activeTexture(self.gl.TEXTURE0);
            self.gl.bindTexture(self.gl.TEXTURE_2D, null);
            self.gl.bindFramebuffer(self.gl.FRAMEBUFFER, null);
        }

        if (self.doShadow) {
            self.calculatingShadowMap = true;
            GLrender(self, true);
            self.calculatingShadowMap = false;

            //FIXME - This is all following mgfbo.cc
            self.textureMatrix = mat4.create();
            mat4.identity(self.textureMatrix);
            // Clip space to the corner of the map the shadow pass drew into: all of it, unless
            // a soft shadow asked for less.
            const usedX = self.shadowRegion ? self.shadowRegion.width / self.rttFramebufferDepth.width : 1;
            const usedY = self.shadowRegion ? self.shadowRegion.height / self.rttFramebufferDepth.height : 1;
            mat4.translate(self.textureMatrix, self.textureMatrix, [0.5 * usedX, 0.5 * usedY, 0.5]);
            mat4.scale(self.textureMatrix, self.textureMatrix, [0.5 * usedX, 0.5 * usedY, 0.5]);
            mat4.multiply(self.textureMatrix, self.textureMatrix, self.pMatrix);
            mat4.multiply(self.textureMatrix, self.textureMatrix, self.mvMatrix);
            self.gl.bindFramebuffer(self.gl.FRAMEBUFFER, null);
        }

        let invMat;

        self.gl.enable(self.gl.DEPTH_TEST);
                if(self.doMultiView||self.doThreeWayView||self.doSideBySideStereo||self.doCrossEyedStereo){

                    const origQuat = quat4.clone(self.myQuat);
                    const origOrigin = self.origin


                    //console.log(multiViewOrigins)
                    //console.log(viewports)
                    for(let i=0;i<viewports.length;i++){

                        if(self.doMultiView){
                            if(multiViewGroupsKeys.length>0){
                                self.currentMultiViewGroup = parseInt(multiViewGroupsKeys[i])
                                self.origin = groupOrigin(multiViewOrigins, self.currentMultiViewGroup, origOrigin)
                            } else {
                                continue
                            }
                        }

                        const newXQuat = quat4.clone(origQuat);
                        quat4.multiply(newXQuat, newXQuat, quats[i]);
                        self.myQuat = newXQuat
                        self.currentViewport = viewports[i]

                        const doClear = i===0 ? true : false
                        if(self.doPeel){//Do depth peel
                            invMat = drawPeel(self, theShaders,doClear,ratioMult)
                        } else {
                            invMat = GLrender(self, false,doClear,ratioMult);
                        }
                        if (self.doPeel) {
                            self.gl.activeTexture(self.gl.TEXTURE0);
                            self.gl.bindTexture(self.gl.TEXTURE_2D, self.textTex);
                        }
                        // Labels in every view, over it, as an undivided view has them (depth-tested
                        // ones GLrender has drawn already). With the view's matrices and viewport, as
                        // GLrender left them; after a peel, back on the screen in the view's part. Not
                        // into a peeled screenshot, whose viewport there is the composite's.
                        if(!(self.doPeel && self.renderToTexture)){
                            if(self.doPeel) self.gl.viewport(self.currentViewport[0], self.currentViewport[1], self.currentViewport[2], self.currentViewport[3]);
                            self.drawDistancesAndLabels("onTop");
                        }
                        if(invMat&&i==0) self.drawTextOverlays(invMat,ratioMult, Math.sqrt(self.gl.viewportHeight /self.currentViewport[3]));
                        if (self.showFPS&&i==0) {
                            self.drawFPSMeter();
                        }
                    }
                    self.myQuat = origQuat
                    if(self.doMultiView&&multiViewGroupsKeys.length===0){
                        if(self.doPeel){//Do depth peel
                            invMat = drawPeel(self, theShaders)
                        } else {
                            invMat = GLrender(self, false);
                        }
                    }
                    self.origin = origOrigin
                } else {
                    self.currentViewport = [0, 0, self.gl.viewportWidth, self.gl.viewportHeight]
                    if(self.doPeel){//Do depth peel
                        invMat = drawPeel(self, theShaders)
                    } else {
                        invMat = GLrender(self, false);
                    }
                }

            if(self.doAnaglyphStereo){
                // Each eye grey, written only into its own colour channels (anaglyph.ts), the
                // second eye depth-tested against nothing of the first: so through each filter one
                // eye's picture shows on the background. (Before, the eyes were drawn red and green
                // over each other, the second depth-tested against the first, and where both drew
                // the nearer won.) The grey is each colour's brightest channel, made in the
                // shaders before the fog (anaglyphGrey), as WebGPU greys an eye; WebGL1's shaders
                // have no anaglyphGrey, so there everything is drawn white instead, as before.
                const origQuat = quat4.clone(self.myQuat);
                const quats = self.stereoQuats
                const channels = anaglyphChannels(self.anaglyphColours)

                self.gl.colorMask(true, true, true, true);
                self.gl.clear(self.gl.COLOR_BUFFER_BIT | self.gl.DEPTH_BUFFER_BIT);
                setAnaglyphGrey(self, true);
                for(let i=0;i<quats.length;i++){
                    const newXQuat = quat4.clone(origQuat);
                    quat4.multiply(newXQuat, newXQuat, quats[i]);
                    self.myQuat = newXQuat
                    self.currentAnaglyphColor = [1.0,1.0,1.0,1.0]
                    const [r, g, b] = i===0 ? channels.left : channels.right
                    if(i>0) self.gl.clear(self.gl.DEPTH_BUFFER_BIT);
                    self.gl.colorMask(r, g, b, false);
                    invMat = GLrender(self, false, false);
                }
                self.gl.colorMask(true, true, true, true);
                setAnaglyphGrey(self, false);
                self.myQuat = origQuat
            }

        //console.log(self.mvMatrix);
        //console.log(self.mvInvMatrix);
        //console.log(self.pMatrix);
        //console.log(self.screenZ);
        //console.log(invMat);

        if(!self.doMultiView&&!self.doThreeWayView&&!self.doSideBySideStereo&&!self.doCrossEyedStereo){

            if (self.showFPS) {
                self.drawFPSMeter();
            }

            if(!(self.useOffScreenBuffers&&self.offScreenReady)){
                if(self.renderToTexture){
                    if(self.doPeel){
                        self.gl.bindFramebuffer(self.gl.FRAMEBUFFER, self.offScreenFramebuffer);
                    } else {
                        self.gl.bindFramebuffer(self.gl.FRAMEBUFFER, self.rttFramebuffer);
                    }
                }
                self.drawDistancesAndLabels("onTop");
                self.drawLineMeasures(invMat);
                self.drawTextOverlays(invMat);
            }
        }

        if(self.trackMouse&&!self.renderToTexture){
            self.drawMouseTrack();
        }

        self.mouseDown = oldMouseDown;

        if(self.doShadowDepthDebug&&self.doShadow){
            self.gl.clearColor(1.0,1.0,0.0,1.0);
            self.gl.clear(self.gl.COLOR_BUFFER_BIT | self.gl.DEPTH_BUFFER_BIT);
            self.gl.bindFramebuffer(self.gl.FRAMEBUFFER, null);
            const paintMvMatrix = mat4.create();
            const paintPMatrix = mat4.create();
            mat4.identity(paintMvMatrix);
            mat4.ortho(paintPMatrix, -1 , 1 , -1, 1, 0.1, 1000.0);
            self.gl.useProgram(self.shaderProgramRenderFrameBuffer);

            self.gl.uniform1i(self.shaderProgramRenderFrameBuffer.focussedTexture,0);
            self.gl.uniform1i(self.shaderProgramRenderFrameBuffer.blurredTexture,1);
            self.gl.uniform1i(self.shaderProgramRenderFrameBuffer.depthTexture,2);
        self.gl.uniform1i(self.shaderProgramRenderFrameBuffer.depthTexture2,3);
        self.gl.uniform1i(self.shaderProgramRenderFrameBuffer.haveDepth2, transparentDepthLayer(self) ? 1 : 0);
        self.gl.activeTexture(self.gl.TEXTURE3);
        self.gl.bindTexture(self.gl.TEXTURE_2D,
            transparentDepthLayer(self));

            self.gl.activeTexture(self.gl.TEXTURE0);
            self.gl.bindTexture(self.gl.TEXTURE_2D, self.rttTextureDepth);
            self.gl.activeTexture(self.gl.TEXTURE1);
            self.gl.bindTexture(self.gl.TEXTURE_2D, self.rttTextureDepth);
            self.gl.activeTexture(self.gl.TEXTURE2);
            self.gl.bindTexture(self.gl.TEXTURE_2D, null);

            self.gl.enableVertexAttribArray(self.shaderProgramRenderFrameBuffer.vertexTextureAttribute);

            self.gl.viewport(0, 0, self.gl.viewportWidth, self.gl.viewportHeight);

            self.gl.uniformMatrix4fv(self.shaderProgramRenderFrameBuffer.pMatrixUniform, false, paintPMatrix);
            self.gl.uniformMatrix4fv(self.shaderProgramRenderFrameBuffer.mvMatrixUniform, false, paintMvMatrix);

            bindFramebufferDrawBuffers(self);

            if (self.ext) {
                self.gl.drawElements(self.gl.TRIANGLES, 6, self.gl.UNSIGNED_INT, 0);
            } else {
                self.gl.drawElements(self.gl.TRIANGLES, 6, self.gl.UNSIGNED_SHORT, 0);
            }

            self.gl.disableVertexAttribArray(self.shaderProgramRenderFrameBuffer.vertexTextureAttribute);

            self.gl.activeTexture(self.gl.TEXTURE3);
            self.gl.bindTexture(self.gl.TEXTURE_2D, null);
            self.gl.activeTexture(self.gl.TEXTURE2);
            self.gl.bindTexture(self.gl.TEXTURE_2D, null);
            self.gl.activeTexture(self.gl.TEXTURE1);
            self.gl.bindTexture(self.gl.TEXTURE_2D, null);
            self.gl.activeTexture(self.gl.TEXTURE0);
            self.gl.bindTexture(self.gl.TEXTURE_2D, null);
            self.gl.bindFramebuffer(self.gl.FRAMEBUFFER, null);

            return;
        }

        if (self.save_pixel_data) {
            console.log("Saving pixel data");
            const pixels = new Uint8Array(self.canvas.width * self.canvas.height * 4);
            self.gl.readPixels(0, 0, self.canvas.width, self.canvas.height, self.gl.RGBA, self.gl.UNSIGNED_BYTE, pixels);
            self.pixel_data = pixels;
        }

        if(self.renderToTexture&&!self.useOffScreenBuffers) {
            if (self.WEBGL2) {
                if(self.doPeel){
                     self.gl.bindFramebuffer(self.gl.READ_FRAMEBUFFER, self.offScreenFramebuffer);
                     self.gl.bindFramebuffer(self.gl.DRAW_FRAMEBUFFER, self.rttFramebufferColor);
                     self.gl.clearBufferfv(self.gl.COLOR, 0, [1.0, 1.0, 1.0, 1.0]);
                     self.gl.blitFramebuffer(0, 0, self.offScreenFramebuffer.width, self.offScreenFramebuffer.height,
                             0, 0, self.rttFramebuffer.width, self.rttFramebuffer.height,
                             self.gl.COLOR_BUFFER_BIT, self.gl.LINEAR);
                } else {
                     self.gl.bindFramebuffer(self.gl.READ_FRAMEBUFFER, self.rttFramebuffer);
                     self.gl.bindFramebuffer(self.gl.DRAW_FRAMEBUFFER, self.rttFramebufferColor);
                     self.gl.clearBufferfv(self.gl.COLOR, 0, [1.0, 1.0, 1.0, 1.0]);
                     self.gl.blitFramebuffer(0, 0, self.rttFramebuffer.width, self.rttFramebuffer.height,
                             0, 0, self.rttFramebuffer.width, self.rttFramebuffer.height,
                             self.gl.COLOR_BUFFER_BIT, self.gl.LINEAR);
                }
                self.gl.bindFramebuffer(self.gl.READ_FRAMEBUFFER, self.rttFramebufferColor);
            }
            // The whole render-to-texture buffer. This was written as
            // `viewportWidth / (viewportWidth / rttFramebuffer.width)`, which is the same number
            // by algebra but not necessarily in floating point - at an awkward size it can come
            // back a fraction under and silently drop a column.
            const readWidth = self.rttFramebuffer.width;
            const readHeight = self.rttFramebuffer.height;
            const pixels = new Uint8Array(readWidth * readHeight * 4);
            self.gl.readPixels(0, 0, readWidth, readHeight, self.gl.RGBA, self.gl.UNSIGNED_BYTE, pixels);
            self.pixel_data = pixels;
        }

        if(self.useOffScreenBuffers&&self.offScreenReady){
            depthBlur(self, invMat);
        }

        if(renderStats.enabled){
            endGpuTimer(self.gl as WebGL2RenderingContext);
            // Before the drawScene time is taken, so that a frame measured with the sync on
            // reports the whole cost of getting the picture finished rather than only the cost
            // of asking for it.
            waitForGpu(self.gl as WebGL2RenderingContext);
            recordFrame(performance.now() - drawSceneStart);
        }

        if(self.showFPS){
            self.nFrames += 1;
            const thisTime = performance.now();
            // The interval between the ends of successive frames, so this is the whole frame -
            // drawScene plus everything outside it. Compared against the drawScene time above,
            // that is what says whether the renderer is where the time goes at all.
            const mspf = thisTime - self.prevTime;
            self.mspfArray.push(mspf);
            if(self.mspfArray.length>200) self.mspfArray.shift();
            self.prevTime = thisTime;
        }

        if(self.renderToTexture) {
            self.edgeDetectFramebufferSize = 2048;
            self.gBuffersFramebufferSize = 2048;
            self.ssaoFramebufferSize = 1024;
            if(self.edgeDetectFramebuffer){
                self.gl.deleteFramebuffer(self.edgeDetectFramebuffer);
                self.edgeDetectFramebuffer = null;
            }
            if(self.gFramebuffer){
                self.gl.deleteFramebuffer(self.gFramebuffer);
                self.gFramebuffer = null;
            }
            if(self.ssaoFramebuffer){
                self.gl.deleteFramebuffer(self.ssaoFramebuffer);
                self.ssaoFramebuffer = null;
            }
        }
    }

export function applySymmetryMatrix(self: MGWebGL, theShader,symmetryMatrix,tempMVMatrix,tempMVInvMatrix,doTransform=true){
        const symt = mat4.create();
        const invsymt = mat4.create();
        mat4.set(symt,
                symmetryMatrix[0], symmetryMatrix[1], symmetryMatrix[2], symmetryMatrix[3],
                symmetryMatrix[4], symmetryMatrix[5], symmetryMatrix[6], symmetryMatrix[7],
                symmetryMatrix[8], symmetryMatrix[9], symmetryMatrix[10], symmetryMatrix[11],
                symmetryMatrix[12], symmetryMatrix[13], symmetryMatrix[14], symmetryMatrix[15]);
        mat4.multiply(tempMVMatrix, self.mvMatrix, symt);
        mat4.invert(invsymt, symt);
        invsymt[12] = 0.0;
        invsymt[13] = 0.0;
        invsymt[14] = 0.0;
        self.gl.uniformMatrix4fv(theShader.mvMatrixUniform, false, tempMVMatrix);
        self.gl.uniformMatrix4fv(theShader.invSymMatrixUniform, false, invsymt);
        tempMVMatrix[12] = 0.0;
        tempMVMatrix[13] = 0.0;
        tempMVMatrix[14] = 0.0;
        mat4.invert(tempMVInvMatrix, tempMVMatrix);// All else
        self.gl.uniformMatrix4fv(theShader.mvInvMatrixUniform, false, tempMVInvMatrix);// All else

        if(doTransform){
            const light_position = vec3.create();
            vec3.transformMat4(light_position, self.light_positions, tempMVInvMatrix);
            NormalizeVec3(light_position);
            self.gl.uniform4fv(theShader.light_positions, new Float32Array([light_position[0],light_position[1],light_position[2],1.0]));
        }

        const screenZ = vec3.create();
        screenZ[0] = 0.0;
        screenZ[1] = 0.0;
        screenZ[2] = 1.0;
        vec3.transformMat4(screenZ, screenZ, tempMVInvMatrix);
        self.gl.uniform3fv(theShader.screenZ, screenZ);
    }

// ============================================================================
// SECTION 2 - PASSES & POST-PROCESS
// GLrender is the top-level render entry (multi-view / stereo); depthBlur and
// textureBlur are post-processing passes; getMultiViewInfo / bindFramebuffer-
// DrawBuffers are framebuffer plumbing. GLrender calls back into drawTriangles
// (section 1), which is why the two sections stay in one module.
// ============================================================================

export function bindFramebufferDrawBuffers(self: MGWebGL) {
        if(!self.framebufferDrawBuffersReady) {
            const textTexCoords = [0.0, 0.0, 1.0, 0.0, 1.0, 1.0,
                  0.0, 0.0, 1.0, 1.0, 0.0, 1.0];
            const textVertices = [
                -1.0, - 1.0, -200,
                1.0, - 1.0, -200,
                1.0,  1.0, -200,
                -1.0,  - 1.0, -200,
                1.0, 1.0, -200,
                -1.0,  1.0, -200];
            const textIndexs = [0, 2, 1, 3, 4, 5];

            self.framebufferDrawPositionBuffer = self.gl.createBuffer();
            self.framebufferDrawTexCoordBuffer = self.gl.createBuffer();
            self.framebufferDrawIndexesBuffer = self.gl.createBuffer();

            self.gl.bindBuffer(self.gl.ELEMENT_ARRAY_BUFFER, self.framebufferDrawIndexesBuffer);
            if (self.ext) {
                self.gl.bufferData(self.gl.ELEMENT_ARRAY_BUFFER, new Uint32Array(textIndexs), self.gl.STATIC_DRAW);
            } else {
                self.gl.bufferData(self.gl.ELEMENT_ARRAY_BUFFER, new Uint16Array(textIndexs), self.gl.STATIC_DRAW);
            }

            self.gl.bindBuffer(self.gl.ARRAY_BUFFER, self.framebufferDrawTexCoordBuffer);
            self.gl.vertexAttribPointer(self.shaderProgramRenderFrameBuffer.vertexTextureAttribute, 2, self.gl.FLOAT, false, 0, 0);
            self.gl.bufferData(self.gl.ARRAY_BUFFER, new Float32Array(textTexCoords), self.gl.STATIC_DRAW);

            self.gl.bindBuffer(self.gl.ARRAY_BUFFER, self.framebufferDrawPositionBuffer);
            self.gl.vertexAttribPointer(self.shaderProgramRenderFrameBuffer.vertexPositionAttribute, 3, self.gl.FLOAT, false, 0, 0);
            self.gl.bufferData(self.gl.ARRAY_BUFFER, new Float32Array(textVertices), self.gl.DYNAMIC_DRAW);
            self.framebufferDrawBuffersReady = true;
        }

        self.gl.bindBuffer(self.gl.ARRAY_BUFFER, self.framebufferDrawTexCoordBuffer);
        self.gl.vertexAttribPointer(self.shaderProgramRenderFrameBuffer.vertexTextureAttribute, 2, self.gl.FLOAT, false, 0, 0);
        self.gl.bindBuffer(self.gl.ARRAY_BUFFER, self.framebufferDrawPositionBuffer);
        self.gl.vertexAttribPointer(self.shaderProgramRenderFrameBuffer.vertexPositionAttribute, 3, self.gl.FLOAT, false, 0, 0);
        self.gl.bindBuffer(self.gl.ELEMENT_ARRAY_BUFFER, self.framebufferDrawIndexesBuffer);
    }

/**
 * Turn anaglyph stereo's grey (the anaglyphGrey uniform of the scene's fragment shaders) on or off
 * in every program that has it. The uniform keeps its value, so it is on only between the two
 * calls round the eyes, and nothing else drawn is greyed.
 */
function setAnaglyphGrey(self: MGWebGL, on: boolean): void {
    const gl = self.gl;
    const current = gl.getParameter(gl.CURRENT_PROGRAM);
    const programs = self as unknown as Record<string, unknown>;
    for (const key of Object.keys(programs)) {
        if (!key.startsWith("shaderProgram")) continue;
        const program = programs[key] as (WebGLProgram & { anaglyphGrey?: WebGLUniformLocation | null }) | null;
        if (!program || typeof WebGLProgram === "undefined" || !(program instanceof WebGLProgram)) continue;
        if (program.anaglyphGrey === undefined) program.anaglyphGrey = gl.getUniformLocation(program, "anaglyphGrey");
        if (!program.anaglyphGrey) continue;
        gl.useProgram(program);
        gl.uniform1f(program.anaglyphGrey, on ? 1 : 0);
    }
    gl.useProgram(current);
}

/**
 * Where a multiple view of `group` is centred: its group's origin, kept by group in
 * multiViewOrigins (getMultiViewInfo), or the camera's if it has none. The loops over the views used
 * to read multiViewOrigins by view, which is the same only while the groups run 0, 1, 2...: with a
 * map between two molecules they run 0 and 2, and the second view kept the first view's origin.
 */
function groupOrigin(multiViewOrigins: number[][], group: number, cameraOrigin: [number, number, number]): [number, number, number] {
    const origin = Number.isInteger(group) ? multiViewOrigins[group] : undefined;
    return origin && origin.length === 3 ? [origin[0], origin[1], origin[2]] : cameraOrigin;
}

export function getMultiViewInfo(self: MGWebGL) : {multiViewOrigins,multiViewGroupsKeys,quats,viewports,ratioMult,multi_rows_cols} {

        const displayBuffers = self.store.getState().glRef.displayBuffers

        const multiViewOrigins = []
        let multiViewGroupsKeys = []

        let quats
        let viewports
        let ratioMult = 1.0
        let multi_rows_cols = {rows:0,cols:0}

        if(self.doThreeWayView){
            quats = self.threeWayQuats
            viewports = self.threeWayViewports
        } else if(self.doMultiView) {

            const multiViewGroups = {}
            for (let idx = 0; idx < displayBuffers.length; idx++) {
                if(displayBuffers[idx].multiViewGroup!==undefined&&displayBuffers[idx].origin&&displayBuffers[idx].origin.length===3){
                    //console.log(idx,displayBuffers[idx].multiViewGroup)
                    if(Object.hasOwn(displayBuffers[idx], "isHoverBuffer")&&!displayBuffers[idx].isHoverBuffer){
                        if(!(displayBuffers[idx].multiViewGroup in multiViewGroups)){
                            multiViewGroups[displayBuffers[idx].multiViewGroup] = displayBuffers[idx].multiViewGroup
                            multiViewOrigins[displayBuffers[idx].multiViewGroup] = displayBuffers[idx].origin
                        }
                    }
                }
            }
            //console.log(multiViewGroups)
            self.multiViewOrigins = multiViewOrigins
            multiViewGroupsKeys = Object.keys(multiViewGroups)
            if(self.multiWayViewports.length!==multiViewGroupsKeys.length&&multiViewGroupsKeys.length>0){
                multi_rows_cols = self.setupMultiWayTransformations(multiViewGroupsKeys.length)
            }

            quats = self.multiWayQuats
            viewports = self.multiWayViewports
            ratioMult = self.multiWayRatio
        } else if(self.doSideBySideStereo) {
            quats = self.stereoQuats
            viewports = self.stereoViewports
            ratioMult = 0.5
        } else {
            quats = self.stereoQuats.toReversed()
            viewports = self.stereoViewports
            ratioMult = 0.5
        }

        return {multiViewOrigins,multiViewGroupsKeys,quats,viewports,ratioMult,multi_rows_cols}

    }

export function textureBlur(self: MGWebGL, width,height,inputTexture) {

        const paintMvMatrix = mat4.create();
        const paintPMatrix = mat4.create();
        mat4.identity(paintMvMatrix);
        mat4.ortho(paintPMatrix, -1 , 1 , -1, 1, 0.1, 1000.0);

        const blurSize = 3

        const blurSizeX = blurSize/width;
        const blurSizeY = blurSize/height;

        self.gl.bindBuffer(self.gl.UNIFORM_BUFFER, self.blurUBOBuffer);
        self.makeBlurBuffers(blurSize);
        self.gl.useProgram(self.shaderProgramSimpleBlurX);

        for(let i = 0; i<16; i++)
            self.gl.disableVertexAttribArray(i);
        self.gl.enableVertexAttribArray(self.shaderProgramSimpleBlurX.vertexTextureAttribute);
        self.gl.enableVertexAttribArray(self.shaderProgramSimpleBlurX.vertexPositionAttribute);

        self.gl.uniform1i(self.shaderProgramSimpleBlurX.inputTexture,0);

        self.gl.bindFramebuffer(self.gl.FRAMEBUFFER, self.offScreenFramebufferSimpleBlurX);
        self.gl.activeTexture(self.gl.TEXTURE0);
        self.gl.bindTexture(self.gl.TEXTURE_2D, inputTexture);
        self.gl.viewport(0, 0, width, height);

        self.gl.uniformMatrix4fv(self.shaderProgramSimpleBlurX.pMatrixUniform, false, paintPMatrix);
        self.gl.uniformMatrix4fv(self.shaderProgramSimpleBlurX.mvMatrixUniform, false, paintMvMatrix);

        self.gl.uniform1f(self.shaderProgramSimpleBlurX.blurSize,blurSizeX);

        self.gl.clearBufferfv(self.gl.COLOR, 0, [1.0, 0.0, 1.0, 1.0]);
        bindFramebufferDrawBuffers(self);

        if (self.ext) {
            self.gl.drawElements(self.gl.TRIANGLES, 6, self.gl.UNSIGNED_INT, 0);
        } else {
            self.gl.drawElements(self.gl.TRIANGLES, 6, self.gl.UNSIGNED_SHORT, 0);
        }

        self.gl.bindBuffer(self.gl.UNIFORM_BUFFER, self.blurUBOBuffer);
        self.makeBlurBuffers(blurSize);
        self.gl.useProgram(self.shaderProgramSimpleBlurY);
        for(let i = 0; i<16; i++)
            self.gl.disableVertexAttribArray(i);
        self.gl.enableVertexAttribArray(self.shaderProgramSimpleBlurY.vertexTextureAttribute);
        self.gl.enableVertexAttribArray(self.shaderProgramSimpleBlurY.vertexPositionAttribute);

        self.gl.uniform1i(self.shaderProgramSimpleBlurY.inputTexture,0);

        self.gl.enableVertexAttribArray(self.shaderProgramSimpleBlurY.vertexTextureAttribute);
        self.gl.bindFramebuffer(self.gl.FRAMEBUFFER, self.offScreenFramebufferSimpleBlurY);
        self.gl.activeTexture(self.gl.TEXTURE0);
        self.gl.bindTexture(self.gl.TEXTURE_2D, self.simpleBlurXTexture);
        self.gl.viewport(0, 0, width, height);

        self.gl.uniformMatrix4fv(self.shaderProgramSimpleBlurY.pMatrixUniform, false, paintPMatrix);
        self.gl.uniformMatrix4fv(self.shaderProgramSimpleBlurY.mvMatrixUniform, false, paintMvMatrix);

        self.gl.uniform1f(self.shaderProgramSimpleBlurY.blurSize,blurSizeY);

        self.gl.clearBufferfv(self.gl.COLOR, 0, [1.0, 0.0, 1.0, 1.0]);
        bindFramebufferDrawBuffers(self);

        if (self.ext) {
            self.gl.drawElements(self.gl.TRIANGLES, 6, self.gl.UNSIGNED_INT, 0);
        } else {
            self.gl.drawElements(self.gl.TRIANGLES, 6, self.gl.UNSIGNED_SHORT, 0);
        }

        self.gl.bindFramebuffer(self.gl.FRAMEBUFFER, null);
        // And now our FB texture is blurred
    }

export function depthBlur(self: MGWebGL, invMat) {

        self.gl.bindFramebuffer(self.gl.FRAMEBUFFER, null);

        self.gl.viewport(0, 0, self.gl.viewportWidth, self.gl.viewportHeight);
        //Hmm - Why these 3 lines?
        //self.gl.clearColor(self.background_colour[0], self.background_colour[1], self.background_colour[2], self.background_colour[3]);
        //self.gl.clearColor(1.0,1.0,0.0,1.0);
        //self.gl.clear(self.gl.COLOR_BUFFER_BIT | self.gl.DEPTH_BUFFER_BIT);

        const paintMvMatrix = mat4.create();
        const paintPMatrix = mat4.create();
        mat4.identity(paintMvMatrix);
        mat4.ortho(paintPMatrix, -1 , 1 , -1, 1, 0.1, 1000.0);

        let srcWidth;
        let srcHeight;
        let dstWidth;
        let dstHeight;
        if(self.renderToTexture&&!self.doPeel) {
            self.recreateOffScreeenBuffers(self.rttFramebuffer.width,self.rttFramebuffer.height);
            // FIXME - This cannnot work with current framebuffers, textures, etc.
            console.log("Need to combine depthBlur and screenshot ...");
            self.gl.bindFramebuffer(self.gl.READ_FRAMEBUFFER, self.rttFramebuffer);
            self.gl.bindFramebuffer(self.gl.DRAW_FRAMEBUFFER, self.rttFramebufferColor);
            srcWidth = self.rttFramebuffer.width;
            srcHeight = self.rttFramebuffer.height;
            dstWidth = srcWidth;
            dstHeight = srcHeight;
        } else {
            self.gl.bindFramebuffer(self.gl.READ_FRAMEBUFFER, self.offScreenFramebuffer);
            self.gl.bindFramebuffer(self.gl.DRAW_FRAMEBUFFER, self.offScreenFramebufferColor);
            srcWidth = self.offScreenFramebuffer.width;
            srcHeight = self.offScreenFramebuffer.height;
            dstWidth = self.offScreenFramebufferColor.width;
            dstHeight = self.offScreenFramebufferColor.height;
        }

        self.gl.clearBufferfv(self.gl.COLOR, 0, [1.0, 1.0, 1.0, 1.0]);
        self.gl.clearBufferfi(self.gl.DEPTH_STENCIL, 0, 0.0, 0);

        self.gl.blitFramebuffer(0, 0, srcWidth, srcHeight, 0, 0, dstWidth, dstHeight, self.gl.COLOR_BUFFER_BIT, self.gl.LINEAR);
        self.gl.blitFramebuffer(0, 0, srcWidth, srcHeight, 0, 0, dstWidth, dstHeight, self.gl.DEPTH_BUFFER_BIT, self.gl.NEAREST);

        self.gl.bindFramebuffer(self.gl.FRAMEBUFFER, null);


        /*
         * In focus     - self.offScreenFramebufferBlurX
         * Out of focus - self.blurYTexture
         * Depth        - self.offScreenDepthTexture
         */

        //This is an example of chaining framebuffer shader effects.
        //FIXME - Scale to deal with different sized Framebuffers ...
        const blurSizeX = self.blurSize/self.gl.viewportWidth;
        let blurSizeY = self.blurSize/self.gl.viewportHeight;
        if(self.renderToTexture)
            blurSizeY *= self.gl.viewportHeight/dstHeight;

        self.gl.bindBuffer(self.gl.UNIFORM_BUFFER, self.blurUBOBuffer);
        self.makeBlurBuffers(self.blurSize);
        self.gl.useProgram(self.shaderProgramBlurX);

        for(let i = 0; i<16; i++)
            self.gl.disableVertexAttribArray(i);
        self.gl.enableVertexAttribArray(self.shaderProgramBlurX.vertexTextureAttribute);
        self.gl.enableVertexAttribArray(self.shaderProgramBlurX.vertexPositionAttribute);

        self.gl.uniform1i(self.shaderProgramBlurX.inputTexture,0);
        self.gl.uniform1i(self.shaderProgramBlurX.depthTexture,1);
        self.gl.uniform1i(self.shaderProgramBlurX.depthTexture2,3);
        self.gl.uniform1i(self.shaderProgramBlurX.haveDepth2, transparentDepthLayer(self) ? 1 : 0);
        self.gl.activeTexture(self.gl.TEXTURE3);
        self.gl.bindTexture(self.gl.TEXTURE_2D,
            transparentDepthLayer(self));

        self.gl.bindFramebuffer(self.gl.FRAMEBUFFER, self.offScreenFramebufferBlurX);

        self.gl.activeTexture(self.gl.TEXTURE0);
        if(self.renderToTexture&&!self.doPeel) {
            self.gl.bindTexture(self.gl.TEXTURE_2D, self.rttTexture);
        } else {
            self.gl.bindTexture(self.gl.TEXTURE_2D, self.offScreenTexture);
        }
        self.gl.activeTexture(self.gl.TEXTURE1);
        if(self.doPeel){
            self.gl.bindTexture(self.gl.TEXTURE_2D, self.depthPeelDepthTextures[0]);
        } else if(self.renderToTexture) {
            self.gl.bindTexture(self.gl.TEXTURE_2D, self.rttDepthTexture);
        } else {
            self.gl.bindTexture(self.gl.TEXTURE_2D, self.offScreenDepthTexture);
        }
        if(self.renderToTexture) {
            self.gl.viewport(0, 0, srcWidth, srcHeight);
        } else {
            self.gl.viewport(0, 0, self.gl.viewportWidth, self.gl.viewportHeight);
        }

        self.gl.uniformMatrix4fv(self.shaderProgramBlurX.pMatrixUniform, false, paintPMatrix);
        self.gl.uniformMatrix4fv(self.shaderProgramBlurX.mvMatrixUniform, false, paintMvMatrix);

        // blurDepth is a distance in angstroms from the view centre; the shaders compare against a
        // depth buffer. This is the only place that conversion happens, and it runs one way.
        // focalPlaneDepth knows how each projection writes depth, so perspective is exact now
        // rather than a few angstroms shy.
        const slab = slabNearFar(
            self.gl_clipPlane0[3], self.gl_clipPlane1[3], self.gl_fog_end, self.doPerspectiveProjection);

        const displayBuffers = self.store.getState().glRef.displayBuffers
        let min_x =  1e5;
        let max_x = -1e5;
        let min_y =  1e5;
        let max_y = -1e5;
        let min_z =  1e5;
        let max_z = -1e5;

        displayBuffers.forEach(buffer => {
            if (buffer.visible) {
                buffer.atoms.forEach(atom => {
                    if(atom.x>max_x) max_x = atom.x;
                    if(atom.x<min_x) min_x = atom.x;
                    if(atom.y>max_y) max_y = atom.y;
                    if(atom.y<min_y) min_y = atom.y;
                    if(atom.z>max_z) max_z = atom.z;
                    if(atom.z<min_z) min_z = atom.z;
                })
            }
        })
        //console.log(min_x,min_y,min_z,max_x,max_y,max_z)
        let atom_span = Math.sqrt((max_x - min_x) * (max_x - min_x) + (max_y - min_y) * (max_y - min_y) +(max_z - min_z) * (max_z - min_z));
        atom_span = Math.min(1000.0,atom_span);
        self.atom_span = atom_span;

        // This used to reconstruct the side-on widget's pixel scale from a magic 1.5, "because it
        // is 2 * 0.75 where 0.75 is scaling in the new widget". The signs in that arithmetic were
        // right; the coupling was not. The widget's scale stopped being 0.75 * atom_span once it
        // measured maps and 3D objects too, and this atom_span is atoms only, so it was never the
        // widget's number in the first place. A renderer should not have to know a widget's pixel
        // scale to do its job, which is why the setting is now a distance and this is the only
        // conversion.
        const fracDepth = focalPlaneDepth(
            self.blurDepth, slab.near, slab.far, self.fogClipOffset, self.doPerspectiveProjection)

        self.gl.uniform1f(self.shaderProgramBlurX.blurDepth,fracDepth);
        self.gl.uniform1f(self.shaderProgramBlurX.blurSize,blurSizeX);

        self.gl.clearBufferfv(self.gl.COLOR, 0, backgroundClearColour(self, 1.0));
        bindFramebufferDrawBuffers(self);

        if (self.ext) {
            self.gl.drawElements(self.gl.TRIANGLES, 6, self.gl.UNSIGNED_INT, 0);
        } else {
            self.gl.drawElements(self.gl.TRIANGLES, 6, self.gl.UNSIGNED_SHORT, 0);
        }

        self.gl.bindBuffer(self.gl.UNIFORM_BUFFER, self.blurUBOBuffer);
        self.makeBlurBuffers(self.blurSize);
        self.gl.useProgram(self.shaderProgramBlurY);
        for(let i = 0; i<16; i++)
            self.gl.disableVertexAttribArray(i);
        self.gl.enableVertexAttribArray(self.shaderProgramBlurY.vertexTextureAttribute);
        self.gl.enableVertexAttribArray(self.shaderProgramBlurY.vertexPositionAttribute);

        self.gl.uniform1i(self.shaderProgramBlurY.inputTexture,0);
        self.gl.uniform1i(self.shaderProgramBlurY.depthTexture,1);
        self.gl.uniform1i(self.shaderProgramBlurY.depthTexture2,3);
        self.gl.uniform1i(self.shaderProgramBlurY.haveDepth2, transparentDepthLayer(self) ? 1 : 0);
        self.gl.activeTexture(self.gl.TEXTURE3);
        self.gl.bindTexture(self.gl.TEXTURE_2D,
            transparentDepthLayer(self));

        self.gl.enableVertexAttribArray(self.shaderProgramBlurY.vertexTextureAttribute);
        self.gl.bindFramebuffer(self.gl.FRAMEBUFFER, self.offScreenFramebufferBlurY);
        self.gl.activeTexture(self.gl.TEXTURE0);
        self.gl.bindTexture(self.gl.TEXTURE_2D, self.blurXTexture);
        self.gl.activeTexture(self.gl.TEXTURE1);
        if(self.doPeel){
            self.gl.bindTexture(self.gl.TEXTURE_2D, self.depthPeelDepthTextures[0]);
        } else if(self.renderToTexture) {
            self.gl.bindTexture(self.gl.TEXTURE_2D, self.rttDepthTexture);
        } else {
            self.gl.bindTexture(self.gl.TEXTURE_2D, self.offScreenDepthTexture);
        }
        if(self.renderToTexture) {
            self.gl.viewport(0, 0, srcWidth, srcHeight);
        } else {
            self.gl.viewport(0, 0, self.gl.viewportWidth, self.gl.viewportHeight);
        }

        self.gl.uniformMatrix4fv(self.shaderProgramBlurY.pMatrixUniform, false, paintPMatrix);
        self.gl.uniformMatrix4fv(self.shaderProgramBlurY.mvMatrixUniform, false, paintMvMatrix);

        self.gl.uniform1f(self.shaderProgramBlurY.blurDepth,fracDepth);
        self.gl.uniform1f(self.shaderProgramBlurY.blurSize,blurSizeY);

        self.gl.clearBufferfv(self.gl.COLOR, 0, backgroundClearColour(self, 1.0));
        bindFramebufferDrawBuffers(self);

        if (self.ext) {
            self.gl.drawElements(self.gl.TRIANGLES, 6, self.gl.UNSIGNED_INT, 0);
        } else {
            self.gl.drawElements(self.gl.TRIANGLES, 6, self.gl.UNSIGNED_SHORT, 0);
        }

        if(self.renderToTexture) {
            //Do something different from below ....
            self.gl.bindFramebuffer(self.gl.FRAMEBUFFER, self.rttFramebuffer);
        } else {
            self.gl.bindFramebuffer(self.gl.FRAMEBUFFER, null);
        }

        self.gl.bindTexture(self.gl.TEXTURE_2D, self.blurYTexture);
        self.gl.useProgram(self.shaderProgramRenderFrameBuffer);
        self.gl.uniform1f(self.shaderProgramRenderFrameBuffer.blurDepth,fracDepth);

        self.gl.uniform1i(self.shaderProgramRenderFrameBuffer.focussedTexture,0);
        self.gl.uniform1i(self.shaderProgramRenderFrameBuffer.blurredTexture,1);
        self.gl.uniform1i(self.shaderProgramRenderFrameBuffer.depthTexture,2);

        self.gl.activeTexture(self.gl.TEXTURE0);
        if(self.renderToTexture&&!self.doPeel) {
            self.gl.bindTexture(self.gl.TEXTURE_2D, self.rttTexture);
        } else {
            self.gl.bindTexture(self.gl.TEXTURE_2D, self.offScreenTexture);
        }


        self.gl.activeTexture(self.gl.TEXTURE1);
        self.gl.bindTexture(self.gl.TEXTURE_2D, self.blurYTexture);

        self.gl.activeTexture(self.gl.TEXTURE2);
        if(self.doPeel){
            self.gl.bindTexture(self.gl.TEXTURE_2D, self.depthPeelDepthTextures[0]);
        } else if(self.renderToTexture) {
            self.gl.bindTexture(self.gl.TEXTURE_2D, self.rttDepthTexture);
        } else {
            self.gl.bindTexture(self.gl.TEXTURE_2D, self.offScreenDepthTexture);
        }

        // The nearest transparent layer, for pixels the opaque depth above says are empty.
        self.gl.uniform1i(self.shaderProgramRenderFrameBuffer.depthTexture2,3);
        self.gl.uniform1i(self.shaderProgramRenderFrameBuffer.haveDepth2, transparentDepthLayer(self) ? 1 : 0);
        self.gl.activeTexture(self.gl.TEXTURE3);
        self.gl.bindTexture(self.gl.TEXTURE_2D, transparentDepthLayer(self));

        for(let i = 0; i<16; i++)
            self.gl.disableVertexAttribArray(i);
        self.gl.enableVertexAttribArray(self.shaderProgramRenderFrameBuffer.vertexTextureAttribute);
        self.gl.enableVertexAttribArray(self.shaderProgramRenderFrameBuffer.vertexPositionAttribute);

        if(self.renderToTexture) {
            self.gl.viewport(0, 0, srcWidth, srcHeight);
        } else {
            self.gl.viewport(0, 0, self.gl.viewportWidth, self.gl.viewportHeight);
        }

        self.gl.uniformMatrix4fv(self.shaderProgramRenderFrameBuffer.pMatrixUniform, false, paintPMatrix);
        self.gl.uniformMatrix4fv(self.shaderProgramRenderFrameBuffer.mvMatrixUniform, false, paintMvMatrix);

        bindFramebufferDrawBuffers(self);

        if (self.ext) {
            self.gl.drawElements(self.gl.TRIANGLES, 6, self.gl.UNSIGNED_INT, 0);
        } else {
            self.gl.drawElements(self.gl.TRIANGLES, 6, self.gl.UNSIGNED_SHORT, 0);
        }

        self.drawDistancesAndLabels("onTop");
        self.drawLineMeasures(invMat);
        self.drawTextOverlays(invMat);

        if(self.renderToTexture) {
            if (self.WEBGL2) {
                self.gl.bindFramebuffer(self.gl.READ_FRAMEBUFFER, self.rttFramebuffer);
                self.gl.bindFramebuffer(self.gl.DRAW_FRAMEBUFFER, self.rttFramebufferColor);
                self.gl.clearBufferfv(self.gl.COLOR, 0, [1.0, 1.0, 1.0, 1.0]);
                self.gl.blitFramebuffer(0, 0, self.rttFramebuffer.width, self.rttFramebuffer.height,
                        0, 0, self.rttFramebuffer.width, self.rttFramebuffer.height,
                        self.gl.COLOR_BUFFER_BIT, self.gl.LINEAR);

                self.gl.bindFramebuffer(self.gl.READ_FRAMEBUFFER, self.rttFramebufferColor);
                for(let i=0;i<self.depthPeelFramebuffers.length;i++){
                    self.gl.deleteFramebuffer(self.depthPeelFramebuffers[i]);
                    self.gl.deleteRenderbuffer(self.depthPeelRenderbufferDepth[i]);
                    self.gl.deleteRenderbuffer(self.depthPeelRenderbufferColor[i]);
                    self.gl.deleteTexture(self.depthPeelColorTextures[i]);
                    self.gl.deleteTexture(self.depthPeelDepthTextures[i]);
                }
                self.depthPeelFramebuffers = [];
                self.offScreenReady = false
            }
            self.gl.bindFramebuffer(self.gl.READ_FRAMEBUFFER, self.rttFramebufferColor);
            // The whole render-to-texture buffer; see the note on the other readback above.
            const pixels = new Uint8Array(self.rttFramebuffer.width * self.rttFramebuffer.height * 4);
            self.gl.readPixels(0, 0, self.rttFramebuffer.width, self.rttFramebuffer.height, self.gl.RGBA, self.gl.UNSIGNED_BYTE, pixels);
            self.pixel_data = pixels;
            self.recreateOffScreeenBuffers(self.canvas.width,self.canvas.height);
            self.gl.bindFramebuffer(self.gl.FRAMEBUFFER, null);
        }

        self.gl.disableVertexAttribArray(self.shaderProgramRenderFrameBuffer.vertexTextureAttribute);

        self.gl.activeTexture(self.gl.TEXTURE2);
        self.gl.bindTexture(self.gl.TEXTURE_2D, null);
        self.gl.activeTexture(self.gl.TEXTURE1);
        self.gl.bindTexture(self.gl.TEXTURE_2D, null);
        self.gl.activeTexture(self.gl.TEXTURE0);
        self.gl.bindTexture(self.gl.TEXTURE_2D, null);

    }

/**
 * The renderer's camera state as projection.ts wants it, for the view GLrender is about to draw.
 *
 * The one place that says which MGWebGL fields mean what, so that anything else drawing the
 * scene (viewProjection) can be handed the same frame and get the same matrices.
 *
 * @param ratio  GLrender's ratio: gl.viewportWidth / gl.viewportHeight * ratioMult
 */
export function cameraFrame(self: MGWebGL, ratio: number): CameraFrame {
    const dividedView = !!(self.doMultiView || self.doThreeWayView || self.doSideBySideStereo || self.doCrossEyedStereo);
    return {
        quat: self.myQuat,
        origin: self.origin,
        zoom: self.zoom,
        eyeDistance: self.fogClipOffset,
        clipPlane0W: self.gl_clipPlane0[3],
        clipPlane1W: self.gl_clipPlane1[3],
        fogEnd: self.gl_fog_end,
        perspective: !!self.doPerspectiveProjection,
        viewport: self.currentViewport,
        aspect: ratio,
        offscreen: self.renderToTexture
            ? { canvasLandscape: self.gl.viewportWidth > self.gl.viewportHeight, dividedView }
            : undefined,
    };
}

export function GLrender(self: MGWebGL, calculatingShadowMap,doClear=true,ratioMult=1.0) {
        const displayBuffers = self.store.getState().glRef.displayBuffers
        const ratio = 1.0 * self.gl.viewportWidth / self.gl.viewportHeight * ratioMult;
        // Read before the shadow branch rotates the view towards the light, which it does on a
        // copy (newQuat) - so this is the ordinary camera either way.
        const frame = cameraFrame(self, ratio);

        if(self.WEBGL2){
            self.gl.useProgram(self.shaderProgram);
            self.gl.uniform1f(self.shaderProgram.ssaoMultiviewWidthHeightRatio,1.0);
            self.gl.uniform1f(self.shaderProgram.zoom,self.zoom);
            self.gl.useProgram(self.shaderProgramInstanced);
            self.gl.uniform1f(self.shaderProgramInstanced.ssaoMultiviewWidthHeightRatio,1.0);
            self.gl.uniform1f(self.shaderProgramInstanced.zoom,self.zoom);
            self.gl.useProgram(self.shaderProgramPerfectSpheres);
            self.gl.uniform1f(self.shaderProgramPerfectSpheres.ssaoMultiviewWidthHeightRatio,1.0);
            self.gl.uniform1f(self.shaderProgramPerfectSpheres.zoom,self.zoom);
        }

        if (calculatingShadowMap) {
            self.ensureOffScreeenBuffers(self.canvas.width,self.canvas.height);
            if(!self.screenshotBuffersReady)
                self.initTextureFramebuffer();
            self.gl.bindFramebuffer(self.gl.FRAMEBUFFER, self.rttFramebufferDepth);
            self.gl.viewport(0, 0, self.rttFramebufferDepth.width, self.rttFramebufferDepth.height);
            // This is the first pass of the frame, so it starts with whatever the last frame left
            // behind - depth state, and the shadow map still bound to its unit from the lit pass.
            // The shadow map is only as good as the depth it writes, so it says what it needs
            // rather than hoping.
            beginDepthOnlyPass(self.gl, SHADOW_TEXTURE_UNIT);
        } else if(self.drawingGBuffers) {
            const width_ratio = self.gl.viewportWidth / self.gFramebuffer.width;
            const height_ratio = self.gl.viewportHeight / self.gFramebuffer.height;
            self.gl.bindFramebuffer(self.gl.FRAMEBUFFER, self.gFramebuffer);
            self.gl.viewport(self.currentViewport[0]/ width_ratio, self.currentViewport[1]/ height_ratio, self.currentViewport[2]/ width_ratio, self.currentViewport[3]/ height_ratio);
        } else if(self.doDepthPeelPass&&self.renderToTexture&&(self.doMultiView||self.doThreeWayView||self.doSideBySideStereo||self.doCrossEyedStereo)) {
            if(!self.screenshotBuffersReady)
                self.initTextureFramebuffer();
            let viewport_start_x = Math.trunc(self.currentViewport[0] * self.rttFramebuffer.width  / self.gl.viewportWidth)
            let viewport_start_y = Math.trunc(self.currentViewport[1] * self.rttFramebuffer.height / self.gl.viewportHeight)
            let viewport_width =   Math.trunc(self.currentViewport[2] * self.rttFramebuffer.width  / self.gl.viewportWidth)
            let viewport_height =  Math.trunc(self.currentViewport[3] * self.rttFramebuffer.height / self.gl.viewportHeight)
            self.gl.viewport(viewport_start_x,viewport_start_y,viewport_width,viewport_height);
            if(self.gl.viewportWidth>self.gl.viewportHeight){
                const hp = self.gl.viewportHeight/self.gl.viewportWidth * self.rttFramebuffer.width
                const b = 0.5*(self.rttFramebuffer.height - hp)
                const vh = self.currentViewport[3] * self.rttFramebuffer.width  / self.gl.viewportWidth
                const bp = self.currentViewport[1] * self.rttFramebuffer.width  / self.gl.viewportWidth
                viewport_height = vh
                viewport_start_y = bp + b
            } else {
                const wp = self.gl.viewportWidth/self.gl.viewportHeight * self.rttFramebuffer.height
                const b = 0.5*(self.rttFramebuffer.width - wp)
                const vw = self.currentViewport[2] * self.rttFramebuffer.width  / self.gl.viewportHeight
                const bp = self.currentViewport[0] * self.rttFramebuffer.width  / self.gl.viewportHeight
                viewport_width = vw
                viewport_start_x =  bp + b
            }
            self.gl.viewport(viewport_start_x,viewport_start_y,viewport_width,viewport_height);
        } else if(self.doDepthPeelPass) {
            const viewport_start_x = Math.trunc(self.currentViewport[0] * self.depthPeelFramebuffers[0].width  / self.gl.viewportWidth)
            const viewport_start_y = Math.trunc(self.currentViewport[1] * self.depthPeelFramebuffers[0].height / self.gl.viewportHeight)
            const viewport_width =   Math.trunc(self.currentViewport[2] * self.depthPeelFramebuffers[0].width  / self.gl.viewportWidth)
            const viewport_height =  Math.trunc(self.currentViewport[3] * self.depthPeelFramebuffers[0].height / self.gl.viewportHeight)
            self.gl.viewport(viewport_start_x,viewport_start_y,viewport_width,viewport_height);
        } else if(self.renderToTexture) {
            self.gl.bindFramebuffer(self.gl.FRAMEBUFFER, self.rttFramebuffer);
            self.gl.enable(self.gl.DEPTH_TEST);
            self.gl.depthFunc(self.gl.LESS);
            let viewport_start_x = Math.trunc(self.currentViewport[0] * self.rttFramebuffer.width  / self.gl.viewportWidth)
            let viewport_start_y = Math.trunc(self.currentViewport[1] * self.rttFramebuffer.height / self.gl.viewportHeight)
            let viewport_width =   Math.trunc(self.currentViewport[2] * self.rttFramebuffer.width  / self.gl.viewportWidth)
            let viewport_height =  Math.trunc(self.currentViewport[3] * self.rttFramebuffer.height / self.gl.viewportHeight)
            self.gl.viewport(viewport_start_x,viewport_start_y,viewport_width,viewport_height);
            if(self.doMultiView||self.doThreeWayView||self.doSideBySideStereo||self.doCrossEyedStereo){
                self.gl.useProgram(self.shaderProgram);
                if(self.WEBGL2) self.gl.uniform1f(self.shaderProgram.ssaoMultiviewWidthHeightRatio,1.0*self.canvas.width/self.canvas.height);
                self.gl.useProgram(self.shaderProgramInstanced);
                if(self.WEBGL2) self.gl.uniform1f(self.shaderProgramInstanced.ssaoMultiviewWidthHeightRatio,1.0*self.canvas.width/self.canvas.height);
                self.gl.useProgram(self.shaderProgramPerfectSpheres);
                if(self.WEBGL2) self.gl.uniform1f(self.shaderProgramPerfectSpheres.ssaoMultiviewWidthHeightRatio,1.0*self.canvas.width/self.canvas.height);
                if(self.gl.viewportWidth>self.gl.viewportHeight){
                    const hp = self.gl.viewportHeight/self.gl.viewportWidth * self.rttFramebuffer.width
                    const b = 0.5*(self.rttFramebuffer.height - hp)
                    const vh = self.currentViewport[3] * self.rttFramebuffer.width  / self.gl.viewportWidth
                    const bp = self.currentViewport[1] * self.rttFramebuffer.width  / self.gl.viewportWidth
                    viewport_height = vh
                    viewport_start_y = bp + b
                } else {
                    const wp = self.gl.viewportWidth/self.gl.viewportHeight * self.rttFramebuffer.height
                    const b = 0.5*(self.rttFramebuffer.width - wp)
                    const vw = self.currentViewport[2] * self.rttFramebuffer.width  / self.gl.viewportHeight
                    const bp = self.currentViewport[0] * self.rttFramebuffer.width  / self.gl.viewportHeight
                    viewport_width = vw
                    viewport_start_x =  bp + b
                }
                self.gl.viewport(viewport_start_x,viewport_start_y,viewport_width,viewport_height);
            } else {
                self.gl.viewport(0, 0, self.rttFramebuffer.width, self.rttFramebuffer.height);
            }
        } else {
            self.gl.bindFramebuffer(self.gl.FRAMEBUFFER, null);
            if(self.useOffScreenBuffers&&self.WEBGL2){
                self.ensureOffScreeenBuffers(self.canvas.width,self.canvas.height);
                self.gl.bindFramebuffer(self.gl.FRAMEBUFFER, self.offScreenFramebuffer);
            }
            self.gl.viewport(self.currentViewport[0], self.currentViewport[1], self.currentViewport[2], self.currentViewport[3]);
        }

        if(self.drawingGBuffers) {
            self.gl.clearColor(self.background_colour[0], self.background_colour[1], self.background_colour[2], 0.0);
        } else {
            self.gl.clearColor(...backgroundClearColour(self));
        }
        if(doClear) self.gl.clear(self.gl.COLOR_BUFFER_BIT | self.gl.DEPTH_BUFFER_BIT);

        mat4.identity(self.mvMatrix);

        const oldQuat = quat4.clone(self.myQuat);
        const newQuat = quat4.clone(self.myQuat);

        if (calculatingShadowMap) {

            // Where everything is. Cached: this used to walk every atom of every visible buffer
            // on every shadowed frame - a nested forEach over a hundred thousand atoms for a
            // ribosome, sixty times a second - to recompute a box that only changes when the
            // geometry does.
            const bounds = shadowCasterBounds(self, displayBuffers);
            self.atom_span = bounds.span;

            let rotX = quat4.create();
            quat4.set(rotX, 0, 0, 0, -1);
            const zprime = vec3Create([self.light_positions[0], self.light_positions[1], self.light_positions[2]]);
            NormalizeVec3(zprime);
            const zorig = vec3Create([0.0, 0.0, 1.0]);
            const dp = vec3.dot(zprime, zorig);
            if ((1.0 - dp) > 1e-6) {
                const axis = vec3.create();
                vec3Cross(zprime, zorig, axis);
                NormalizeVec3(axis);
                const angle = -Math.acos(dp);
                const dval3 = Math.cos(angle / 2.0);
                const dval0 = axis[0] * Math.sin(angle / 2.0);
                const dval1 = axis[1] * Math.sin(angle / 2.0);
                const dval2 = axis[2] * Math.sin(angle / 2.0);
                rotX = quat4.create();
                quat4.set(rotX, dval0, dval1, dval2, dval3);
                quat4.multiply(newQuat, newQuat, rotX);
            } else {
                // Light straight down the view axis: light space is eye space.
                quat4.identity(rotX);
            }

            // What the camera can see, about the view centre. The 24 is the half-height the
            // ordinary projection is built with; the zoom that turns it into angstrom is applied
            // to pMatrix further down, and is undone again below.
            // The view centre in the atoms' own space. `origin` is the translation applied to the
            // modelview, so the world point that lands at the eye is its negation.
            const viewCentre: [number, number, number] =
                [-self.origin[0], -self.origin[1], -self.origin[2]];
            const casterRadius = radiusAbout(viewCentre, bounds.min, bounds.max);

            // How deep the visible region is: the slab, but never deeper than there is scene to
            // see through.
            //
            // The slab alone is the wrong number and was the bug. With clipping off it is the
            // wide-open default - 0 to 1000 A - so the box being fitted came out 27 x 19 x 1000,
            // the depth term swamped the other two, and the extents fell back on the caster
            // radius: the old behaviour, restored by accident. It also explained why toggling
            // clip on and off appeared to fix a freshly loaded structure - that recomputes the
            // planes to suit it.
            //
            // You cannot see through more scene than exists, so the molecule's own extent is the
            // honest bound when the planes are not doing any work.
            const slab = slabNearFar(self.gl_clipPlane0[3], self.gl_clipPlane1[3], self.gl_fog_end,
                                     self.doPerspectiveProjection);
            const slabHalfDepth = Math.max(0, slab.far - slab.near) / 2;
            const visible = {
                halfWidth: 24 * ratio * self.zoom,
                halfHeight: 24 * self.zoom,
                halfDepth: casterRadius > 0 ? Math.min(slabHalfDepth, casterRadius) : slabHalfDepth,
            };

            const axes = lightAxes(quatToMat4(rotX));
            const frustum = fitShadowFrustum(visible, casterRadius, axes);

            // pMatrix is scaled by 1/zoom (or perspMult*pScale/zoom) after this if/else, for the
            // benefit of the ordinary projection. That scale divides these extents, so they are
            // multiplied by it here to come out as asked. The old code met the perspective half
            // of this with `excess += 150; // ?? It works.`
            const undoLaterScale = projectionZoomScale(self, ratio);
            mat4.ortho(self.pMatrix,
                -frustum.halfWidth * undoLaterScale, frustum.halfWidth * undoLaterScale,
                -frustum.halfHeight * undoLaterScale, frustum.halfHeight * undoLaterScale,
                frustum.near, frustum.far);
            mat4.translate(self.mvMatrix, self.mvMatrix, [0, 0, -frustum.eyeDistance]);
            // setMatrixUniforms rewrites clipPlane0 for this pass relative to where the shadow
            // eye ended up, so it has to be told. It read atom_span before, which was this
            // distance until the frustum started being fitted to the view.
            self.shadowEyeDistance = frustum.eyeDistance;

            // A soft shadow is drawn into only as much of the map as its blur needs, so that the
            // blur is always the same few texels - see softShadowRegion. Screenshots are drawn
            // better than the view: more texels for a soft shadow, where the filter can afford more
            // taps, and a hard one's edge smoothed, as the 8 x 8 lookup screenshots had did. The
            // viewport set when this framebuffer was bound above is replaced; the clear still covers
            // the whole texture, so the unused part reads as lit.
            const mapSize = self.rttFramebufferDepth.width;
            self.shadowRegion = self.renderToTexture
                ? softShadowRegion(frustum, self.shadowSoftness, mapSize, SCREENSHOT_SOFT_SHADOW_TARGET_TEXELS, SCREENSHOT_HARD_SHADOW_RADIUS_TEXELS)
                : softShadowRegion(frustum, self.shadowSoftness, mapSize, SOFT_SHADOW_TARGET_TEXELS);
            self.gl.viewport(0, 0, self.shadowRegion.width, self.shadowRegion.height);

            self.gl.disable(self.gl.CULL_FACE);
            self.gl.cullFace(self.gl.FRONT);
        } else {
            self.gl.disable(self.gl.CULL_FACE);
            self.gl.cullFace(self.gl.BACK);
            // Screen or offscreen capture, orthographic or perspective: see baseProjection,
            // where the reasoning for each case now lives.
            baseProjection(self.pMatrix, frame);

            mat4.translate(self.mvMatrix, self.mvMatrix, [0, 0, -self.fogClipOffset]);

        }

        self.myQuat = quat4.clone(newQuat);
        const theMatrix = quatToMat4(self.myQuat);

        mat4.multiply(self.mvMatrix, self.mvMatrix, theMatrix);

        mat4.identity(self.mvInvMatrix);

        const invQuat = quat4.create();
        quat4Inverse(self.myQuat, invQuat);

        const invMat = quatToMat4(invQuat);
        self.mvInvMatrix = invMat;

        const right = vec3.create();
        vec3.set(right, 1.0, 0.0, 0.0);
        const up = vec3.create();
        vec3.set(up, 0.0, 1.0, 0.0);
        vec3.transformMat4(up, up, invMat);
        vec3.transformMat4(right, right, invMat);

        self.screenZ[0] = 0.0;
        self.screenZ[1] = 0.0;
        self.screenZ[2] = 1.0;

        vec3.transformMat4(self.screenZ, self.screenZ, invMat);

        self.gl.useProgram(self.shaderProgram);
        if (self.backColour === "default") {
            self.gl.uniform1i(self.shaderProgram.defaultColour, true);
        } else {
            self.gl.uniform1i(self.shaderProgram.defaultColour, false);
            self.gl.uniform4fv(self.shaderProgram.backColour, new Float32Array(self.backColour as number[]));
        }
        self.gl.uniform1i(self.shaderProgram.shinyBack, self.shinyBack);

        self.gl.useProgram(self.shaderProgramInstanced);
        if (self.backColour === "default") {
            self.gl.uniform1i(self.shaderProgramInstanced.defaultColour, true);
        } else {
            self.gl.uniform1i(self.shaderProgramInstanced.defaultColour, false);
            self.gl.uniform4fv(self.shaderProgramInstanced.backColour, new Float32Array(self.backColour as number[]));
        }
        self.gl.uniform1i(self.shaderProgramInstanced.shinyBack, self.shinyBack);

        // Applied to the shadow projection too. See zoomScaleFor.
        const zoomScale = zoomScaleFor(frame);
        mat4.scale(self.pMatrix, self.pMatrix, [zoomScale, zoomScale, 1.0]);
        mat4.translate(self.mvMatrix, self.mvMatrix, self.origin);

        self.pmvMatrix = mat4.create();
        mat4.multiply(self.pmvMatrix, self.pMatrix, self.mvMatrix);

        self.gl.useProgram(self.shaderProgramGBuffers);
        self.setMatrixUniforms(self.shaderProgramGBuffers);

        self.gl.useProgram(self.shaderProgramGBuffersInstanced);
        self.setMatrixUniforms(self.shaderProgramGBuffersInstanced);

        self.gl.useProgram(self.shaderProgramGBuffersPerfectSpheres);
        self.setMatrixUniforms(self.shaderProgramGBuffersPerfectSpheres);

        self.gl.useProgram(self.shaderProgram);
        self.setMatrixUniforms(self.shaderProgram);
        self.setLightUniforms(self.shaderProgram);

        self.gl.useProgram(self.shaderProgramInstanced);
        self.setMatrixUniforms(self.shaderProgramInstanced);
        self.setLightUniforms(self.shaderProgramInstanced);

        self.gl.useProgram(self.shaderProgramInstancedShadow);
        self.setMatrixUniforms(self.shaderProgramInstancedShadow);
        self.setLightUniforms(self.shaderProgramInstancedShadow);

        self.gl.useProgram(self.shaderProgramShadow);
        self.setMatrixUniforms(self.shaderProgramShadow);
        self.setLightUniforms(self.shaderProgramShadow);

        self.gl.useProgram(self.shaderProgramLines);
        self.setMatrixUniforms(self.shaderProgramLines);

        self.gl.useProgram(self.shaderProgramPointSpheres);
        self.setMatrixUniforms(self.shaderProgramPointSpheres);
        self.setLightUniforms(self.shaderProgramPointSpheres);

        self.gl.useProgram(self.shaderProgram);
        self.gl.enableVertexAttribArray(self.shaderProgram.vertexNormalAttribute);

        self.gl.useProgram(self.shaderProgramGBuffers);
        self.gl.enableVertexAttribArray(self.shaderProgramGBuffers.vertexNormalAttribute);

        self.gl.useProgram(self.shaderProgramGBuffersInstanced);
        self.gl.enableVertexAttribArray(self.shaderProgramGBuffersInstanced.vertexNormalAttribute);

        self.gl.useProgram(self.shaderProgramInstanced);
        self.gl.enableVertexAttribArray(self.shaderProgramInstanced.vertexNormalAttribute);

        if(self.doDepthPeelPass||(self.drawingGBuffers&&self.doPerspectiveProjection)){
            self.gl.disable(self.gl.BLEND);
        } else {
            self.gl.enable(self.gl.BLEND);
        }

        if(self.drawingGBuffers){
            drawTriangles(self, calculatingShadowMap, invMat);
            return;
        }

        // Solid geometry drawn over, not blended, while the background is see-through; blending
        // is put back for everything after (setTriangleFragmentUniforms).
        self.fadeReplaceSolid = seeThroughBackground(self) && !calculatingShadowMap && !self.doDepthPeelPass
        try {
            drawTriangles(self, calculatingShadowMap, invMat);
        } finally {
            if (self.fadeReplaceSolid) self.gl.enable(self.gl.BLEND);
            self.fadeReplaceSolid = false;
        }

        // Where the front clip plane cuts the balls of Moorhen's own bonds, their caps (clipCaps.ts): over the scene's
        // opaque meshes, before the outline, which then sees them in the depth
        if(!calculatingShadowMap && !self.doDepthPeelPass && !self.drawingGBuffers){
            drawClipCaps(self as unknown as ClipCapSource);
        }

        // The outline round the hovered residue, once the image is complete: here, unless this is one layer of
        // a depth peel, when it is drawn after the layers are put together (drawPeel).
        if(!calculatingShadowMap && !self.doDepthPeelPass){
            drawHoverOutline(self as unknown as HoverOutlineSource);
        }

        if(!calculatingShadowMap){
            self.drawImagesAndText(invMat);
            self.drawDistancesAndLabels("inScene");
            self.drawTextLabels(up, right);
            if(self.WEBGL2){
                self.drawTexturedShapes(theMatrix);
            }
            //self.drawCircles(up, right);
        }

        self.myQuat = quat4.clone(oldQuat);

        return invMat;

    }
