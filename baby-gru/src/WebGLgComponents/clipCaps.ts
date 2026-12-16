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
 * inside. Sticks are drawn first, so that where a stick's cap meets its ball's, the ball's colour is seen.
 *
 * Not drawn into a shadow map, the ambient occlusion's g-buffer or a depth peel's layers; nor for symmetry copies or a
 * molecule being dragged.
 */
import { instanceRunToLight } from "./instanceRuns";
import { hoverOutlineSettings } from "./hoverOutline";

export type ClipCapSource = {
    gl: WebGL2RenderingContext | WebGLRenderingContext;
    WEBGL2: boolean;
    clipCapPerfectSpheres: boolean;
    doPerspectiveProjection: boolean;
    hoverSuppressed?: boolean;
    pickLevel: number;
    state: { hoveridx?: number; hover_point?: number };
    store: { getState(): { glRef: { displayBuffers: unknown[] }; hoveringStates: { hoveredSection?: { bufferId: string; section: number } | null } } };
    mvMatrix: Float32Array | number[];
    pMatrix: Float32Array | number[];
    gl_clipPlane0: Float32Array | number[] | null;
};

type GLBuffer = WebGLBuffer & { numItems: number; itemSize: number };
type CappedBuffer = {
    id?: string;
    visible?: boolean;
    transparent?: boolean;
    transformMatrixInteractive?: unknown;
    pick_info?: { sphere_geometries?: number[]; cylinder_geometries?: number[]; instance_level_ranges?: ArrayLike<number>[][] } | null;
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
out vec4 vColour;
out vec3 vEye;
// A ball's centre, or a stick's two ends; and its radius
flat out vec3 vA;
flat out vec3 vB;
flat out float vRadius;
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
    } else {
        vec4 centre = uMVMatrix * vec4(instancePosition, 1.0);
        float radius = length((uMVMatrix * vec4(instanceSize.x, 0.0, 0.0, 0.0)).xyz);
        cut = abs(dot(centre, clipPlane0) / planeLength) < radius;
        vA = centre.xyz;
        vB = centre.xyz;
        vRadius = radius;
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
    vColour = vec4(lit ? mix(aVertexColour.rgb, vec3(1.0), 0.5 * uLighten) : aVertexColour.rgb, 1.0);
}`;

const CAP_FS = `#version 300 es
precision highp float;
in vec4 vColour;
in vec3 vEye;
flat in vec3 vA;
flat in vec3 vB;
flat in float vRadius;
uniform mat4 uPMatrix;
uniform vec4 clipPlane0;
uniform bool uPerspective;
uniform bool uCylinder;
// As part of the hover's (or the selection's) outline mask: coverage, a touch nearer than the cap the scene drew
uniform bool uMask;
out vec4 fragColor;
// Where along the ray (o + t d, d a unit vector) it is inside the solid, [x, y]; x >= y for nowhere
vec2 span(vec3 o, vec3 d) {
    if (!uCylinder) {
        vec3 oc = o - vA;
        float b = dot(oc, d);
        float disc = b * b - (dot(oc, oc) - vRadius * vRadius);
        if (disc < 0.0) return vec2(1.0, -1.0);
        float s = sqrt(disc);
        return vec2(-b - s, -b + s);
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
    // The pixel's ray: from the eye, or straight in, for an orthographic view
    vec3 o = uPerspective ? vec3(0.0) : vec3(vEye.xy, 0.0);
    vec3 d = uPerspective ? normalize(vEye) : vec3(0.0, 0.0, -1.0);
    vec2 inside = span(o, d);
    if (inside.x >= inside.y) discard;
    vec3 front = o + inside.x * d;
    vec3 back = o + inside.y * d;
    // Cap only where the front is cut away and the back is not
    if (dot(vec4(front, 1.0), clipPlane0) >= 0.0 || dot(vec4(back, 1.0), clipPlane0) < 0.0) discard;
    // At the plane, along the ray
    float t = -(dot(o, clipPlane0.xyz) + clipPlane0.w) / dot(d, clipPlane0.xyz);
    vec4 clip = uPMatrix * vec4(o + t * d, 1.0);
    // A stick's cap a hair behind a ball's: both are at the plane, each worked out from its own mesh's interpolated
    // position, and where the stick's lies inside its ball's they fought, pixel by pixel, in the stick's darker colour
    float depth = clamp(clip.z / clip.w * 0.5 + 0.5 + (uCylinder ? 2e-5 : 0.0), 0.0, 1.0);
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
        uniforms: Object.fromEntries(["uMVMatrix", "uPMatrix", "clipPlane0", "uLitFrom", "uLitTo", "uLighten", "uPerspective", "uMask", "uCylinder"]
            .map(name => [name, gl.getUniformLocation(program, name)])),
    };
    capGLs.set(gl, made);
    return made;
};

/**
 * The sub-buffers to cap, of visible, opaque, unmoved buffers of Moorhen's own bonds: the sticks first, so that where a
 * stick's cap and its ball's meet at the plane, the ball's colour is the one seen
 */
const cappedGeometries = (displayBuffers: readonly CappedBuffer[]): { buffer: CappedBuffer; idx: number; j: number; cylinder: boolean }[] => {
    const of = (cylinder: boolean) => displayBuffers.flatMap((buffer, idx) => {
        const geometries = cylinder ? buffer?.pick_info?.cylinder_geometries : buffer?.pick_info?.sphere_geometries;
        if (!geometries?.length || !buffer.visible || buffer.transparent || buffer.transformMatrixInteractive) return [];
        return geometries.filter(j => buffer.triangleInstanceOriginBuffer?.[j]).map(j => ({ buffer, idx, j, cylinder }));
    });
    return [...of(true), ...of(false)];
};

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
    try {
        gl.useProgram(o.program);
        gl.bindVertexArray(o.vao);
        gl.disable(gl.BLEND);
        gl.disable(gl.CULL_FACE);
        gl.enable(gl.DEPTH_TEST);
        gl.depthFunc(gl.LEQUAL);
        gl.depthMask(true);
        gl.uniformMatrix4fv(U.uMVMatrix, false, self.mvMatrix);
        gl.uniformMatrix4fv(U.uPMatrix, false, self.pMatrix);
        gl.uniform4fv(U.clipPlane0, self.gl_clipPlane0);
        gl.uniform1i(U.uPerspective, self.doPerspectiveProjection ? 1 : 0);
        gl.uniform1f(U.uLighten, hoverOutlineSettings.lighten);
        gl.uniform1i(U.uMask, 0);
        for (let a = 0; a < 16; a++) gl.disableVertexAttribArray(a);
        for (const { buffer, idx, j, cylinder } of balls) {
            gl.uniform1i(U.uCylinder, cylinder ? 1 : 0);
            const vertices = buffer.triangleVertexPositionBuffer?.[j];
            const indices = buffer.triangleVertexIndexBuffer?.[j];
            const colours = buffer.triangleColourBuffer?.[j];
            const origins = buffer.triangleInstanceOriginBuffer?.[j];
            const sizes = buffer.triangleInstanceSizeBuffer?.[j];
            const orientations = buffer.triangleInstanceOrientationBuffer?.[j];
            if (!vertices || !indices || !colours || !origins || !sizes || !orientations) continue;
            const [from, to] = instanceRunToLight(buffer, j, self.pickLevel, idx === hoveridx ? hoverPoint : -1, hoveredSection);
            gl.uniform1i(U.uLitFrom, from);
            gl.uniform1i(U.uLitTo, to);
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
            gl.drawElementsInstanced(gl.TRIANGLES, indices.numItems, gl.UNSIGNED_INT, 0, origins.numItems);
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
export type MaskRun = { buffer: CappedBuffer; j: number; from: number; to: number };

/**
 * The caps of the balls among `runs`, into the outline's mask: into whatever is bound, with whatever depth test is set.
 * A cut ball is then solid in the outline as it is in the picture, rather than ringed round a hole and the stick's end.
 */
export const drawCapsIntoMask = (gl: WebGL2RenderingContext, runs: readonly MaskRun[],
                                 source: Pick<ClipCapSource, "clipCapPerfectSpheres" | "doPerspectiveProjection" | "mvMatrix" | "pMatrix" | "gl_clipPlane0">): void => {
    if (!source.clipCapPerfectSpheres || !source.gl_clipPlane0) return;
    const isCylinder = (run: MaskRun) => !!run.buffer.pick_info?.cylinder_geometries?.includes(run.j);
    const balls = runs.filter(run => isCylinder(run) || run.buffer.pick_info?.sphere_geometries?.includes(run.j));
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
    gl.uniform1i(U.uLitFrom, -1);
    gl.uniform1i(U.uLitTo, -1);
    for (let a = 0; a < 16; a++) gl.disableVertexAttribArray(a);
    for (const run of balls) {
        const { buffer, j, from, to } = run;
        gl.uniform1i(U.uCylinder, isCylinder(run) ? 1 : 0);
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
