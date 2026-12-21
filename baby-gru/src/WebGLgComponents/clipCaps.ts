/**
 * Clip caps for the balls and sticks of Moorhen's own bonds (WebGL): where the front clip plane cuts one, the cut is drawn
 * flat in its colour, at the plane, so that what is inside - the stick running into a ball - is hidden rather than seen
 * through the hollow - as the impostor spheres cap themselves (perfect-sphere-fragment-shader.js), and when the
 * scene's clip cap setting is on (clipCapPerfectSpheres).
 *
 * Balls and sticks are instanced meshes, drawn with the scene's own shader, untouched. This is a pass of its own after
 * them: their instances again, from the same buffers. Its vertex stage throws away every one the plane does not cut, so
 * in practice only the few being cut reach the fragment stage: the scene keeps its early depth test, and this costs a
 * vertex pass over the balls and sticks. A pixel of a cut one is cap if, along the pixel's ray, the true solid's (sphere's
 * or finite cylinder's) front is cut away and its back is not; it then takes the plane's depth there, in front of what is
 * inside. Nothing can be in front of the front clip plane, so a cap needs no depth test: inside its own region it simply
 * wins (a test against the mesh behind it, a hair away at the cap's edge, made noise there). Sticks are drawn first, so
 * that where a stick's cap meets its ball's, the ball's colour is seen.
 *
 * A molecule being dragged is capped where the drag has it, and symmetry copies where they are, grey as drawBuffer greys
 * them; a copy (or a molecule) whose instances, all together, the plane does not reach is skipped without a draw, so
 * copies away from the plane cost nothing. Not drawn into a shadow map, the ambient occlusion's g-buffer or a depth
 * peel's layers.
 */
import * as mat4 from 'gl-matrix/mat4';
import { samePlacement } from './symmetryHover';
import { instanceRunToLight } from "./instanceRuns";
import { hoverOutlineSettings } from "./hoverOutline";

export type ClipCapSource = {
    gl: WebGL2RenderingContext | WebGLRenderingContext;
    WEBGL2: boolean;
    clipCapPerfectSpheres: boolean;
    doPerspectiveProjection: boolean;
    hoverSuppressed?: boolean;
    pickLevel: number;
    state: { hoveridx?: number; hover_point?: number; hover_symmetry?: ArrayLike<number> | null };
    store: { getState(): { glRef: { displayBuffers: unknown[] }; hoveringStates: { hoveredSection?: { bufferId: string; section: number } | null } } };
    mvMatrix: Float32Array | number[];
    pMatrix: Float32Array | number[];
    gl_clipPlane0: Float32Array | number[] | null;
    /** The view's origin, which a drag's transform is about (setupModelViewTransformMatrixInteractive) */
    origin: ArrayLike<number>;
    background_colour: ArrayLike<number>;
};

type GLBuffer = WebGLBuffer & { numItems: number; itemSize: number };
type CappedBuffer = {
    id?: string;
    visible?: boolean;
    transparent?: boolean;
    transformMatrix?: unknown;
    transformMatrixInteractive?: ArrayLike<number> | null;
    transformOriginInteractive?: ArrayLike<number> | null;
    symmetryMatrices?: unknown;
    changeColourWithSymmetry?: boolean;
    triangleInstanceOrigins?: ArrayLike<number>[];
    triangleInstanceSizes?: ArrayLike<number>[];
    pick_info?: { sphere_geometries?: number[]; cylinder_geometries?: number[]; ortep_geometries?: number[]; instance_level_ranges?: ArrayLike<number>[][] } | null;
    triangleVertexPositionBuffer?: GLBuffer[];
    triangleVertexIndexBuffer?: GLBuffer[];
    triangleColourBuffer?: GLBuffer[];
    triangleInstanceOriginBuffer?: GLBuffer[];
    triangleInstanceSizeBuffer?: GLBuffer[];
    triangleInstanceOrientationBuffer?: GLBuffer[];
};

const CAP_VS = `#version 300 es
in vec3 aVertexPosition;
in vec4 aVertexColour;
in vec3 instancePosition;
in vec3 instanceSize;
in mat4 instanceOrientation;
uniform mat4 uMVMatrix;
uniform mat4 uPMatrix;
uniform vec4 clipPlane0;
uniform bool uCylinder;
uniform int uLitFrom;
uniform int uLitTo;
uniform float uLighten;
// A symmetry copy's grey, for every instance, when uCopy
uniform bool uCopy;
uniform vec4 uCopyColour;
out vec4 vColour;
out vec3 vEye;
// A ball's centre, or a stick's two ends; and its radius
flat out vec3 vA;
flat out vec3 vB;
flat out float vRadius;
// A ball's eye space to its own, where it is the unit sphere: a thermal ellipsoid's too (bonds/ellipsoids.ts)
flat out mat3 vToUnit;
vec4 placed(vec3 p) {
    vec4 world = vec4(instancePosition, 1.0) + instanceOrientation * vec4(instanceSize * p, 1.0);
    world.w = 1.0;
    return uMVMatrix * world;
}
void main(void) {
    float planeLength = length(clipPlane0.xyz);
    bool cut;
    if (uCylinder) {
        // A unit cylinder along z from 0 to 1, scaled by (radius, radius, length)
        vec4 a = placed(vec3(0.0));
        vec4 b = placed(vec3(0.0, 0.0, 1.0));
        float radius = length(placed(vec3(1.0, 0.0, 0.0)).xyz - a.xyz);
        float da = dot(a, clipPlane0) / planeLength;
        float db = dot(b, clipPlane0) / planeLength;
        vec3 axis = b.xyz - a.xyz;
        float along = length(axis);
        float cosine = along > 0.0 ? dot(axis / along, clipPlane0.xyz / planeLength) : 1.0;
        // How far the stick's side reaches either way of its axis, towards the plane's normal
        float reach = radius * sqrt(max(0.0, 1.0 - cosine * cosine));
        cut = min(da, db) - reach < 0.0 && max(da, db) + reach > 0.0;
        vA = a.xyz;
        vB = b.xyz;
        vRadius = radius;
        vToUnit = mat3(1.0);
    } else {
        // The unit sphere, through the instance's frame and size, into eye space: a ball, or an ellipsoid
        vec4 centre = uMVMatrix * vec4(instancePosition, 1.0);
        mat3 toEye = mat3(uMVMatrix) * mat3(instanceOrientation) * mat3(instanceSize.x, 0.0, 0.0, 0.0, instanceSize.y, 0.0, 0.0, 0.0, instanceSize.z);
        // How far it reaches along the plane's normal (its support), either side of its centre
        float reach = length(transpose(toEye) * (clipPlane0.xyz / planeLength));
        cut = abs(dot(centre, clipPlane0) / planeLength) < reach;
        vA = centre.xyz;
        vB = centre.xyz;
        vRadius = reach;
        vToUnit = inverse(toEye);
    }
    // One the plane does not cut has no cap: put wholly outside the view, it is never rasterised
    if (!cut) {
        gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
        return;
    }
    vec4 eye = placed(aVertexPosition);
    vEye = eye.xyz;
    gl_Position = uPMatrix * eye;
    // Lit with its residue, as the scene's shader lights it
    bool lit = uLitFrom >= 0 && gl_InstanceID >= uLitFrom && gl_InstanceID < uLitTo;
    vec3 base = uCopy ? uCopyColour.rgb : aVertexColour.rgb;
    vColour = vec4(lit ? mix(base, vec3(1.0), 0.5 * uLighten) : base, 1.0);
}`;

const CAP_FS = `#version 300 es
precision highp float;
in vec4 vColour;
in vec3 vEye;
flat in vec3 vA;
flat in vec3 vB;
flat in float vRadius;
flat in mat3 vToUnit;
uniform mat4 uPMatrix;
uniform bool uOctant;
uniform vec4 clipPlane0;
uniform bool uPerspective;
uniform bool uCylinder;
// As part of the hover's (or the selection's) outline mask: coverage, a touch nearer than the cap the scene drew
uniform bool uMask;
out vec4 fragColor;
// Where along the line (o + t d, d a unit vector; t either side of o) it is inside the solid, [x, y]; x >= y for nowhere
vec2 span(vec3 o, vec3 d) {
    if (!uCylinder) {
        // In the ball's own space, the unit sphere: |o' + t d'| = 1
        vec3 oc = vToUnit * (o - vA);
        vec3 dc = vToUnit * d;
        float a = dot(dc, dc);
        float b = dot(oc, dc);
        float disc = b * b - a * (dot(oc, oc) - 1.0);
        if (disc < 0.0) return vec2(1.0, -1.0);
        float s = sqrt(disc);
        return vec2((-b - s) / a, (-b + s) / a);
    }
    // The capped cylinder from vA to vB
    vec3 ba = vB - vA;
    vec3 oc = o - vA;
    float baba = dot(ba, ba);
    float bard = dot(ba, d);
    float baoc = dot(ba, oc);
    float k2 = baba - bard * bard;
    float k1 = baba * dot(oc, d) - baoc * bard;
    float k0 = baba * dot(oc, oc) - baoc * baoc - vRadius * vRadius * baba;
    float t1 = -1e30;
    float t2 = 1e30;
    if (abs(k2) < 1e-6 * baba) {
        // Along the axis: inside the round, or not at all
        if (k0 > 0.0) return vec2(1.0, -1.0);
    } else {
        float h = k1 * k1 - k2 * k0;
        if (h < 0.0) return vec2(1.0, -1.0);
        float s = sqrt(h);
        t1 = (-k1 - s) / k2;
        t2 = (-k1 + s) / k2;
    }
    // Between its two ends
    if (abs(bard) < 1e-9) {
        if (baoc < 0.0 || baoc > baba) return vec2(1.0, -1.0);
    } else {
        float s0 = -baoc / bard;
        float s1 = (baba - baoc) / bard;
        t1 = max(t1, min(s0, s1));
        t2 = min(t2, max(s0, s1));
    }
    return vec2(t1, t2);
}
void main(void) {
    // The pixel's ray: from the eye, or straight in, for an orthographic view. Taken from this fragment's own point on it,
    // beside the solid, not from the eye: from the eye, hundreds of Å away, the solid's equation lost a stick's or a ball's
    // radius to rounding (|o - centre|^2 - r^2 in single precision), and caps came and went pixel by pixel as noise.
    vec3 o = vEye;
    vec3 d = uPerspective ? normalize(vEye) : vec3(0.0, 0.0, -1.0);
    vec2 inside = span(o, d);
    if (inside.x >= inside.y) discard;
    vec3 front = o + inside.x * d;
    vec3 back = o + inside.y * d;
    // Cap only where the front is cut away and the back is not
    if (dot(vec4(front, 1.0), clipPlane0) >= 0.0 || dot(vec4(back, 1.0), clipPlane0) < 0.0) discard;
    // At the plane, along the ray
    float t = -(dot(o, clipPlane0.xyz) + clipPlane0.w) / dot(d, clipPlane0.xyz);
    // An ORTEP ball has an octant cut away (x > 0, y > 0, z < 0 in its own space): no cap where the plane crosses that
    if (uOctant) {
        vec3 p = vToUnit * (o + t * d - vA);
        if (p.x > 0.0 && p.y > 0.0 && p.z < 0.0) discard;
    }
    vec4 clip = uPMatrix * vec4(o + t * d, 1.0);
    float depth = clamp(clip.z / clip.w * 0.5 + 0.5, 0.0, 1.0);
    gl_FragDepth = uMask ? max(depth - 1e-5, 0.0) : depth;
    fragColor = uMask ? vec4(1.0) : vColour;
}`;

type CapGL = {
    program: WebGLProgram;
    vao: WebGLVertexArrayObject;
    attributes: { position: number; colour: number; origin: number; size: number; orientation: number };
    uniforms: Record<string, WebGLUniformLocation | null>;
};

const capGLs = new WeakMap<WebGL2RenderingContext, CapGL>();

const capGL = (gl: WebGL2RenderingContext): CapGL => {
    let made = capGLs.get(gl);
    if (made) return made;
    const shader = (type: number, source: string) => {
        const s = gl.createShader(type)!;
        gl.shaderSource(s, source);
        gl.compileShader(s);
        if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) throw new Error(`Clip cap shader: ${gl.getShaderInfoLog(s)}`);
        return s;
    };
    const program = gl.createProgram()!;
    gl.attachShader(program, shader(gl.VERTEX_SHADER, CAP_VS));
    gl.attachShader(program, shader(gl.FRAGMENT_SHADER, CAP_FS));
    gl.linkProgram(program);
    if (!gl.getProgramParameter(program, gl.LINK_STATUS)) throw new Error(`Clip cap program: ${gl.getProgramInfoLog(program)}`);
    made = {
        program,
        vao: gl.createVertexArray()!,
        attributes: {
            position: gl.getAttribLocation(program, "aVertexPosition"),
            colour: gl.getAttribLocation(program, "aVertexColour"),
            origin: gl.getAttribLocation(program, "instancePosition"),
            size: gl.getAttribLocation(program, "instanceSize"),
            orientation: gl.getAttribLocation(program, "instanceOrientation"),
        },
        uniforms: Object.fromEntries(["uMVMatrix", "uPMatrix", "clipPlane0", "uLitFrom", "uLitTo", "uLighten", "uPerspective", "uMask", "uCylinder", "uOctant", "uCopy", "uCopyColour"]
            .map(name => [name, gl.getUniformLocation(program, name)])),
    };
    capGLs.set(gl, made);
    return made;
};

/**
 * A ball round all of a sub-buffer's instances, in its own (model) space: centre and radius, [x, y, z, r]; null for none.
 * Kept while its instances are the same array.
 */
const instanceBalls = new WeakMap<object, Float32Array>();
export const instanceBall = (buffer: Pick<CappedBuffer, "triangleInstanceOrigins" | "triangleInstanceSizes">, j: number): Float32Array | null => {
    const origins = buffer.triangleInstanceOrigins?.[j];
    const sizes = buffer.triangleInstanceSizes?.[j];
    if (!origins || !sizes || origins.length < 3) return null;
    const known = instanceBalls.get(origins);
    if (known) return known;
    const n = Math.min(Math.floor(origins.length / 3), Math.floor(sizes.length / 3));
    const low = [Infinity, Infinity, Infinity];
    const high = [-Infinity, -Infinity, -Infinity];
    for (let i = 0; i < n; i++) {
        for (let k = 0; k < 3; k++) {
            low[k] = Math.min(low[k], origins[3 * i + k]);
            high[k] = Math.max(high[k], origins[3 * i + k]);
        }
    }
    const centre = [0, 1, 2].map(k => (low[k] + high[k]) / 2);
    let radius = 0;
    for (let i = 0; i < n; i++) {
        // An instance's mesh lies within its sizes' length of its origin: a unit ball, or a unit cylinder along z
        const reach = Math.hypot(sizes[3 * i], sizes[3 * i + 1], sizes[3 * i + 2]);
        const away = Math.hypot(origins[3 * i] - centre[0], origins[3 * i + 1] - centre[1], origins[3 * i + 2] - centre[2]);
        radius = Math.max(radius, away + reach);
    }
    const ball = new Float32Array([centre[0], centre[1], centre[2], radius]);
    instanceBalls.set(origins, ball);
    return ball;
};

/** Whether the plane (in eye space) may cut `ball` (instanceBall), placed by `modelView` */
export const planeMayCut = (modelView: ArrayLike<number>, ball: ArrayLike<number> | null, plane: ArrayLike<number>): boolean => {
    if (!ball) return true;
    const m = modelView;
    const x = m[0] * ball[0] + m[4] * ball[1] + m[8] * ball[2] + m[12];
    const y = m[1] * ball[0] + m[5] * ball[1] + m[9] * ball[2] + m[13];
    const z = m[2] * ball[0] + m[6] * ball[1] + m[10] * ball[2] + m[14];
    const normal = Math.hypot(plane[0], plane[1], plane[2]);
    if (!(normal > 0)) return true;
    const scale = Math.hypot(m[0], m[1], m[2]);
    return Math.abs(x * plane[0] + y * plane[1] + z * plane[2] + plane[3]) / normal < ball[3] * scale;
};

/** The model-view of a buffer being dragged, as setupModelViewTransformMatrixInteractive makes it */
export const draggedModelView = (mv: ArrayLike<number>, transform: ArrayLike<number>, transformOrigin: ArrayLike<number> | null | undefined,
                                 origin: ArrayLike<number>): mat4.mat4 => {
    const o = transformOrigin ?? [0, 0, 0];
    const d: [number, number, number] = [o[0] - origin[0], o[1] - origin[1], o[2] - origin[2]];
    const out = mat4.translate(mat4.create(), mat4.clone(Array.from(mv).slice(0, 16) as unknown as mat4.mat4), d);
    mat4.multiply(out, out, Array.from(transform).slice(0, 16) as unknown as mat4.mat4);
    return mat4.translate(out, out, [-d[0], -d[1], -d[2]]);
};

/** drawBuffer's grey for symmetry copies */
const copyGrey = (background: ArrayLike<number>): number[] => {
    const luma = background[0] * 0.299 + background[1] * 0.587 + background[2] * 0.114;
    return luma > 0.5 ? [0.3, 0.3, 0.3, 1] : [0.5, 0.5, 0.5, 1];
};

/**
 * Where a buffer is drawn: the original (where a drag has it), then each symmetry copy, as drawBuffer draws them; with the
 * grey a copy is drawn in, or null for its own colours
 */
export const capPlacements = (buffer: CappedBuffer, mv: ArrayLike<number>, origin: ArrayLike<number>,
                              background: ArrayLike<number>): { modelView: ArrayLike<number>; grey: number[] | null; copy: ArrayLike<number> | null }[] => {
    const original = buffer.transformMatrixInteractive
        ? draggedModelView(mv, buffer.transformMatrixInteractive, buffer.transformOriginInteractive, origin)
        : mv;
    const matrices = (Array.isArray(buffer.symmetryMatrices) ? buffer.symmetryMatrices : []) as (ArrayLike<number> | null)[];
    const copies = matrices.filter((m): m is ArrayLike<number> => !!m && m.length === 16);
    const grey = buffer.changeColourWithSymmetry !== false ? copyGrey(background) : null;
    return [
        { modelView: original, grey: null, copy: null },
        ...copies.map(m => ({ modelView: mat4.multiply(mat4.create(), Array.from(mv).slice(0, 16) as unknown as mat4.mat4,
                                                       Array.from(m).slice(0, 16) as unknown as mat4.mat4), grey, copy: m })),
    ];
};

/**
 * The sub-buffers to cap, of visible, opaque buffers of Moorhen's own bonds: the sticks first, so that where a stick's
 * cap and its ball's meet at the plane, the ball's colour is the one seen
 */
const cappedGeometries = (displayBuffers: readonly CappedBuffer[]): { buffer: CappedBuffer; idx: number; j: number; cylinder: boolean; octant: boolean }[] => {
    const of = (shape: CapShape) => displayBuffers.flatMap((buffer, idx) => {
        const geometries = shapeGeometries(buffer, shape);
        if (!geometries?.length || !buffer.visible || buffer.transparent || buffer.transformMatrix) return [];
        return geometries.filter(j => buffer.triangleInstanceOriginBuffer?.[j])
            .map(j => ({ buffer, idx, j, cylinder: shape === "cylinder", octant: shape === "ortep" }));
    });
    return [...of("cylinder"), ...of("sphere"), ...of("ortep")];
};

/** What a cap is cut from: a ball (or a thermal ellipsoid), a stick, or an ORTEP ball, an octant cut away */
export type CapShape = "sphere" | "cylinder" | "ortep";
const shapeGeometries = (buffer: CappedBuffer | undefined, shape: CapShape): number[] | undefined =>
    shape === "cylinder" ? buffer?.pick_info?.cylinder_geometries : shape === "ortep" ? buffer?.pick_info?.ortep_geometries : buffer?.pick_info?.sphere_geometries;
/** The shape of a buffer's sub-buffer `j`, or null for one not capped */
export const capShapeOf = (buffer: CappedBuffer | undefined, j: number): CapShape | null =>
    (["cylinder", "sphere", "ortep"] as const).find(shape => shapeGeometries(buffer, shape)?.includes(j)) ?? null;

/** Draw the caps into the framebuffer, viewport and depth bound now, once the scene's opaque meshes are drawn */
export const drawClipCaps = (self: ClipCapSource): void => {
    if (!self.WEBGL2 || !self.clipCapPerfectSpheres || !self.gl_clipPlane0) return;
    const displayBuffers = self.store.getState().glRef.displayBuffers as CappedBuffer[];
    const balls = cappedGeometries(displayBuffers);
    if (!balls.length) return;
    const gl = self.gl as WebGL2RenderingContext;
    const o = capGL(gl);
    const U = o.uniforms;
    const A = o.attributes;

    const saved = {
        program: gl.getParameter(gl.CURRENT_PROGRAM),
        blend: gl.isEnabled(gl.BLEND),
        depthTest: gl.isEnabled(gl.DEPTH_TEST),
        cullFace: gl.isEnabled(gl.CULL_FACE),
        depthFunc: gl.getParameter(gl.DEPTH_FUNC),
        depthMask: gl.getParameter(gl.DEPTH_WRITEMASK),
        arrayBuffer: gl.getParameter(gl.ARRAY_BUFFER_BINDING),
    };
    const hoverSuppressed = !!self.hoverSuppressed;
    const hoveridx = hoverSuppressed ? -1 : self.state.hoveridx ?? -1;
    const hoverPoint = hoverSuppressed ? -1 : self.state.hover_point ?? -1;
    const hoveredSection = hoverSuppressed ? null : self.store.getState().hoveringStates.hoveredSection ?? null;
    // The symmetry copy the hover is on, lit alone (symmetryHover.ts); null for the original
    const hoverSymmetry = hoverSuppressed ? null : self.state.hover_symmetry ?? null;
    try {
        gl.useProgram(o.program);
        gl.bindVertexArray(o.vao);
        gl.disable(gl.BLEND);
        gl.disable(gl.CULL_FACE);
        // Always: inside its region a cap is nearest (see above). Depth is still written, for what is drawn after.
        gl.enable(gl.DEPTH_TEST);
        gl.depthFunc(gl.ALWAYS);
        gl.depthMask(true);
        gl.uniformMatrix4fv(U.uPMatrix, false, self.pMatrix);
        gl.uniform4fv(U.clipPlane0, self.gl_clipPlane0);
        gl.uniform1i(U.uPerspective, self.doPerspectiveProjection ? 1 : 0);
        gl.uniform1f(U.uLighten, hoverOutlineSettings.lighten);
        gl.uniform1i(U.uMask, 0);
        for (let a = 0; a < 16; a++) gl.disableVertexAttribArray(a);
        for (const { buffer, idx, j, cylinder, octant } of balls) {
            const ball = instanceBall(buffer, j);
            const placements = capPlacements(buffer, self.mvMatrix, self.origin, self.background_colour)
                .filter(({ modelView }) => planeMayCut(modelView, ball, self.gl_clipPlane0!));
            if (!placements.length) continue;
            gl.uniform1i(U.uCylinder, cylinder ? 1 : 0);
            gl.uniform1i(U.uOctant, octant ? 1 : 0);
            const vertices = buffer.triangleVertexPositionBuffer?.[j];
            const indices = buffer.triangleVertexIndexBuffer?.[j];
            const colours = buffer.triangleColourBuffer?.[j];
            const origins = buffer.triangleInstanceOriginBuffer?.[j];
            const sizes = buffer.triangleInstanceSizeBuffer?.[j];
            const orientations = buffer.triangleInstanceOrientationBuffer?.[j];
            if (!vertices || !indices || !colours || !origins || !sizes || !orientations) continue;
            const [from, to] = instanceRunToLight(buffer, j, self.pickLevel, idx === hoveridx ? hoverPoint : -1, hoveredSection);
            const attribute = (location: number, glBuffer: GLBuffer, size: number, divisor: number) => {
                gl.enableVertexAttribArray(location);
                gl.bindBuffer(gl.ARRAY_BUFFER, glBuffer);
                gl.vertexAttribPointer(location, size, gl.FLOAT, false, 0, 0);
                gl.vertexAttribDivisor(location, divisor);
            };
            attribute(A.position, vertices, 3, 0);
            attribute(A.colour, colours, 4, 1);
            attribute(A.origin, origins, 3, 1);
            attribute(A.size, sizes, 3, 1);
            gl.bindBuffer(gl.ARRAY_BUFFER, orientations);
            for (let c = 0; c < 4; c++) {
                gl.enableVertexAttribArray(A.orientation + c);
                gl.vertexAttribPointer(A.orientation + c, 4, gl.FLOAT, false, 64, 16 * c);
                gl.vertexAttribDivisor(A.orientation + c, 1);
            }
            gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, indices);
            for (const { modelView, grey, copy } of placements) {
                const lit = samePlacement(copy, hoverSymmetry);
                gl.uniform1i(U.uLitFrom, lit ? from : -1);
                gl.uniform1i(U.uLitTo, lit ? to : -1);
                gl.uniformMatrix4fv(U.uMVMatrix, false, modelView as Float32Array);
                gl.uniform1i(U.uCopy, grey ? 1 : 0);
                if (grey) gl.uniform4fv(U.uCopyColour, grey);
                gl.drawElementsInstanced(gl.TRIANGLES, indices.numItems, gl.UNSIGNED_INT, 0, origins.numItems);
            }
        }
    } finally {
        gl.bindVertexArray(null);
        gl.bindBuffer(gl.ARRAY_BUFFER, saved.arrayBuffer);
        gl.useProgram(saved.program);
        const toggle = (cap: number, on: boolean) => (on ? gl.enable(cap) : gl.disable(cap));
        toggle(gl.BLEND, saved.blend);
        toggle(gl.DEPTH_TEST, saved.depthTest);
        toggle(gl.CULL_FACE, saved.cullFace);
        gl.depthFunc(saved.depthFunc);
        gl.depthMask(saved.depthMask);
    }
};

/** A run of a buffer's instances, as the outline draws them (hoverOutline.ts) */
export type MaskRun = { buffer: CappedBuffer; j: number; from: number; to: number; modelView?: ArrayLike<number> };

/**
 * The caps of the balls among `runs`, into the outline's mask: into whatever is bound, with whatever depth test is set.
 * A cut ball is then solid in the outline as it is in the picture, rather than ringed round a hole and the stick's end.
 */
export const drawCapsIntoMask = (gl: WebGL2RenderingContext, runs: readonly MaskRun[],
                                 source: Pick<ClipCapSource, "clipCapPerfectSpheres" | "doPerspectiveProjection" | "mvMatrix" | "pMatrix" | "gl_clipPlane0">): void => {
    if (!source.clipCapPerfectSpheres || !source.gl_clipPlane0) return;
    const balls = runs.filter(run => capShapeOf(run.buffer, run.j) !== null);
    if (!balls.length) return;
    const o = capGL(gl);
    const U = o.uniforms;
    const A = o.attributes;
    gl.useProgram(o.program);
    gl.bindVertexArray(o.vao);
    gl.uniformMatrix4fv(U.uMVMatrix, false, source.mvMatrix);
    gl.uniformMatrix4fv(U.uPMatrix, false, source.pMatrix);
    gl.uniform4fv(U.clipPlane0, source.gl_clipPlane0);
    gl.uniform1i(U.uPerspective, source.doPerspectiveProjection ? 1 : 0);
    gl.uniform1i(U.uMask, 1);
    gl.uniform1i(U.uCopy, 0);
    gl.uniform1i(U.uLitFrom, -1);
    gl.uniform1i(U.uLitTo, -1);
    for (let a = 0; a < 16; a++) gl.disableVertexAttribArray(a);
    for (const run of balls) {
        const { buffer, j, from, to } = run;
        // Where the run is drawn: a symmetry copy the hover is on, if it is (symmetryHover.ts)
        gl.uniformMatrix4fv(U.uMVMatrix, false, (run.modelView ?? source.mvMatrix) as Float32Array);
        const shape = capShapeOf(buffer, j);
        gl.uniform1i(U.uCylinder, shape === "cylinder" ? 1 : 0);
        gl.uniform1i(U.uOctant, shape === "ortep" ? 1 : 0);
        const vertices = buffer.triangleVertexPositionBuffer?.[j];
        const indices = buffer.triangleVertexIndexBuffer?.[j];
        const colours = buffer.triangleColourBuffer?.[j];
        const origins = buffer.triangleInstanceOriginBuffer?.[j];
        const sizes = buffer.triangleInstanceSizeBuffer?.[j];
        const orientations = buffer.triangleInstanceOrientationBuffer?.[j];
        if (!vertices || !indices || !colours || !origins || !sizes || !orientations) continue;
        // The run, by starting each instance attribute at its first instance
        const attribute = (location: number, glBuffer: GLBuffer, size: number, divisor: number, offset: number) => {
            gl.enableVertexAttribArray(location);
            gl.bindBuffer(gl.ARRAY_BUFFER, glBuffer);
            gl.vertexAttribPointer(location, size, gl.FLOAT, false, 0, offset);
            gl.vertexAttribDivisor(location, divisor);
        };
        attribute(A.position, vertices, 3, 0, 0);
        attribute(A.colour, colours, 4, 1, 16 * from);
        attribute(A.origin, origins, 3, 1, 12 * from);
        attribute(A.size, sizes, 3, 1, 12 * from);
        gl.bindBuffer(gl.ARRAY_BUFFER, orientations);
        for (let c = 0; c < 4; c++) {
            gl.enableVertexAttribArray(A.orientation + c);
            gl.vertexAttribPointer(A.orientation + c, 4, gl.FLOAT, false, 64, 64 * from + 16 * c);
            gl.vertexAttribDivisor(A.orientation + c, 1);
        }
        gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, indices);
        gl.drawElementsInstanced(gl.TRIANGLES, indices.numItems, gl.UNSIGNED_INT, 0, to - from);
    }
    for (let a = 0; a < 16; a++) gl.disableVertexAttribArray(a);
};
