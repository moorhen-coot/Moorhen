/**
 * An outline round the hovered residue, in screen space, over what is drawn.
 *
 * The residue's instances are drawn alone into a multisampled mask, depth-tested against the scene's own depth
 * so that only what can be seen of them counts; resolved, each pixel of the mask holds how much of it the residue
 * covers. The distance from every pixel to the residue's edge is then found separably, along rows and down
 * columns (about 4 * reach texture reads a pixel), to a fraction of a pixel from that coverage; and the pixels
 * within a few of it, outside the residue, are painted in a colour that stands out against the background: solid,
 * antialiased at both edges, and fading as far again as `softness` says.
 *
 * The scene's depth is copied from the framebuffer being drawn into (blitFramebuffer), so its depth format has to
 * be found: the first that copies without an error is kept. Where none does, or where there is no depth to copy
 * (the depth-peel composite draws without it), the whole residue is outlined, through whatever is in front.
 *
 * For meshes whose instances light a residue at a time (Moorhen's own bonds: pick_info.instance_level_ranges,
 * instanceRuns.ts), at the view's pick level: its chain, or everything, further out. Drawn into whatever
 * framebuffer and viewport are bound when it is called, once the visible image is complete (drawCore.ts), and
 * the GL state it changes is put back. WebGL 2 only.
 */
import { instanceRunToLight } from "./instanceRuns";

/** What the outline looks like. Live: a change shows at the next redraw (window.moorhenHoverOutline). */
export const hoverOutlineSettings = {
    enabled: true,
    /** Width of the solid line, in CSS pixels */
    width: 3,
    /** How far beyond that it fades to nothing, in CSS pixels: a glow; 0 for a crisp (antialiased) edge */
    softness: 8,
    /** RGBA 0-1, or null for black on a light background and white on a dark one */
    colour: null as null | [number, number, number, number],
    /** Outline only what can be seen of the residue, rather than all of it through what is in front */
    honourDepth: true,
    /** How much the residue itself is lightened towards white, 0-1 (ribbons and shapes lighten by 1) */
    lighten: 0.3,
};

if (typeof window !== "undefined") (window as unknown as { moorhenHoverOutline?: typeof hoverOutlineSettings }).moorhenHoverOutline = hoverOutlineSettings;

/** The most pixels the outline reaches out */
const MAX_REACH = 32;
/** The distances stored between the passes run 0 to this, in 1/65535ths of it */
const DISTANCE_RANGE = 64;
const TEXTURE_UNIT = 14;

const MASK_VS = `#version 300 es
in vec3 aVertexPosition;
in vec3 instancePosition;
in vec3 instanceSize;
in mat4 instanceOrientation;
uniform mat4 uMVMatrix;
uniform mat4 uPMatrix;
out vec4 eyePos;
void main(void) {
    // As triangle-instanced-vertex-shader.js places a vertex
    vec4 theVert = vec4(instancePosition, 1.0) + instanceOrientation * vec4(instanceSize * aVertexPosition, 1.0);
    theVert.a = 1.0;
    eyePos = uMVMatrix * theVert;
    gl_Position = uPMatrix * eyePos;
}`;

const MASK_FS = `#version 300 es
precision mediump float;
in vec4 eyePos;
uniform vec4 clipPlane0;
uniform vec4 clipPlane1;
out vec4 fragColor;
void main(void) {
    // What the slab cuts away is not outlined either
    if (dot(eyePos, clipPlane0) < 0.0 || dot(eyePos, clipPlane1) < 0.0) discard;
    fragColor = vec4(1.0);
}`;

const FULL_SCREEN_VS = `#version 300 es
void main(void) {
    // One triangle covering the viewport
    vec2 corner = vec2(float((gl_VertexID << 1) & 2), float(gl_VertexID & 2));
    gl_Position = vec4(corner * 2.0 - 1.0, 0.0, 1.0);
}`;

// The scene's depth, copied, into the multisampled mask's own depth buffer: every sample of a pixel the same
const DEPTH_FILL_FS = `#version 300 es
precision highp float;
uniform highp sampler2D uDepth;
out vec4 fragColor;
void main(void) {
    gl_FragDepth = texelFetch(uDepth, ivec2(gl_FragCoord.xy), 0).r;
    fragColor = vec4(0.0);
}`;

// Each pixel's distance along its row to the residue's edge, within the reach, and how much of the pixel itself
// the residue covers. A pixel the residue covers a fraction m of has its edge about 0.5 - m from its middle.
const HORIZONTAL_FS = `#version 300 es
precision highp float;
uniform sampler2D uMask;
uniform int uReach;
out vec4 fragColor;
void main(void) {
    ivec2 p = ivec2(gl_FragCoord.xy);
    int width = textureSize(uMask, 0).x;
    float nearest = ${DISTANCE_RANGE}.0;
    for (int dx = -uReach; dx <= uReach; dx++) {
        int x = p.x + dx;
        if (x < 0 || x >= width) continue;
        float m = texelFetch(uMask, ivec2(x, p.y), 0).r;
        if (m > 0.0) nearest = min(nearest, max(0.0, float(abs(dx)) + 0.5 - m));
    }
    float v = floor(clamp(nearest / ${DISTANCE_RANGE}.0, 0.0, 1.0) * 65535.0 + 0.5);
    fragColor = vec4(floor(v / 256.0) / 255.0, mod(v, 256.0) / 255.0, texelFetch(uMask, p, 0).r, 1.0);
}`;

// The distance to the residue's edge, from the rows' distances up and down the column; and the outline it makes
const COMPOSITE_FS = `#version 300 es
precision highp float;
uniform sampler2D uRows;
uniform ivec2 uOrigin;
uniform float uWidth;
uniform float uSoftness;
uniform vec4 uColour;
out vec4 fragColor;
float rowDistance(ivec2 q) {
    vec4 t = texelFetch(uRows, q, 0);
    return (floor(t.r * 255.0 + 0.5) * 256.0 + floor(t.g * 255.0 + 0.5)) / 65535.0 * ${DISTANCE_RANGE}.0;
}
void main(void) {
    ivec2 size = textureSize(uRows, 0);
    ivec2 p = ivec2(gl_FragCoord.xy) - uOrigin;
    float own = texelFetch(uRows, p, 0).b;
    // Wholly the residue: lit by the main draw, not outlined
    if (own > 0.99) discard;
    float reach = uWidth + uSoftness + 0.5;
    int r = min(int(ceil(reach)), ${MAX_REACH});
    float nearest = 1e9;
    for (int dy = -r; dy <= r; dy++) {
        int y = p.y + dy;
        if (y < 0 || y >= size.y) continue;
        float across = rowDistance(ivec2(p.x, y));
        if (across < ${DISTANCE_RANGE}.0) nearest = min(nearest, length(vec2(across, float(dy))));
    }
    // Solid out to the width, its edge antialiased over a pixel - or fading from it over the softness
    float alpha;
    if (uSoftness < 1.0) {
        alpha = 1.0 - smoothstep(uWidth - 0.5, uWidth + 0.5, nearest);
    } else {
        float t = clamp((nearest - uWidth) / uSoftness, 0.0, 1.0);
        alpha = nearest <= uWidth ? 1.0 : (1.0 - t) * (1.0 - t);
    }
    // Where the residue's own (antialiased) edge covers part of the pixel, under it
    alpha *= 1.0 - own;
    if (alpha <= 0.0) discard;
    fragColor = vec4(uColour.rgb, uColour.a * alpha);
}`;

/** A depth format to copy the scene's depth into: it has to be exactly the framebuffer's */
type DepthFormat = { internal: number; format: number; type: number; attachment: number };

const depthFormats = (gl: WebGL2RenderingContext): DepthFormat[] => [
    { internal: gl.DEPTH24_STENCIL8, format: gl.DEPTH_STENCIL, type: gl.UNSIGNED_INT_24_8, attachment: gl.DEPTH_STENCIL_ATTACHMENT },
    { internal: gl.DEPTH_COMPONENT24, format: gl.DEPTH_COMPONENT, type: gl.UNSIGNED_INT, attachment: gl.DEPTH_ATTACHMENT },
    { internal: gl.DEPTH_COMPONENT32F, format: gl.DEPTH_COMPONENT, type: gl.FLOAT, attachment: gl.DEPTH_ATTACHMENT },
    { internal: gl.DEPTH_COMPONENT16, format: gl.DEPTH_COMPONENT, type: gl.UNSIGNED_SHORT, attachment: gl.DEPTH_ATTACHMENT },
    { internal: gl.DEPTH32F_STENCIL8, format: gl.DEPTH_STENCIL, type: gl.FLOAT_32_UNSIGNED_INT_24_8_REV, attachment: gl.DEPTH_STENCIL_ATTACHMENT },
];

type Uniforms = Record<string, WebGLUniformLocation | null>;

type OutlineGL = {
    mask: WebGLProgram;
    depthFill: WebGLProgram;
    horizontal: WebGLProgram;
    composite: WebGLProgram;
    uniforms: { mask: Uniforms; depthFill: Uniforms; horizontal: Uniforms; composite: Uniforms };
    attributes: { position: number; origin: number; size: number; orientation: number };
    vao: WebGLVertexArrayObject;
    /** With no attributes: for the full-screen passes */
    emptyVao: WebGLVertexArrayObject;
    samples: number;
    /** Multisampled: the mask as drawn, and its depth */
    msFramebuffer: WebGLFramebuffer;
    msColour: WebGLRenderbuffer;
    msDepth: WebGLRenderbuffer;
    /** The mask resolved: coverage */
    maskFramebuffer: WebGLFramebuffer;
    maskTexture: WebGLTexture;
    /** The rows' distances */
    rowsFramebuffer: WebGLFramebuffer;
    rowsTexture: WebGLTexture;
    /** The scene's depth, copied */
    depthFramebuffer: WebGLFramebuffer;
    depthTexture: WebGLTexture;
    depthFormat: DepthFormat | null;
    width: number;
    height: number;
};

const outlineGLs = new WeakMap<WebGL2RenderingContext, OutlineGL>();
/** By framebuffer drawn into (the canvas's as "canvas"): the depth format that copies from it, or null for none */
const canvasDepthFormat = new WeakMap<WebGL2RenderingContext, DepthFormat | null>();
const framebufferDepthFormat = new WeakMap<WebGLFramebuffer, DepthFormat | null>();

const program = (gl: WebGL2RenderingContext, vs: string, fs: string): WebGLProgram => {
    const shader = (type: number, source: string) => {
        const s = gl.createShader(type)!;
        gl.shaderSource(s, source);
        gl.compileShader(s);
        if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) throw new Error(`Hover outline shader: ${gl.getShaderInfoLog(s)}`);
        return s;
    };
    const p = gl.createProgram()!;
    gl.attachShader(p, shader(gl.VERTEX_SHADER, vs));
    gl.attachShader(p, shader(gl.FRAGMENT_SHADER, fs));
    gl.linkProgram(p);
    if (!gl.getProgramParameter(p, gl.LINK_STATUS)) throw new Error(`Hover outline program: ${gl.getProgramInfoLog(p)}`);
    return p;
};

const uniformsOf = (gl: WebGL2RenderingContext, p: WebGLProgram, names: string[]): Uniforms =>
    Object.fromEntries(names.map(name => [name, gl.getUniformLocation(p, name)]));

const outlineGL = (gl: WebGL2RenderingContext): OutlineGL => {
    let made = outlineGLs.get(gl);
    if (made) return made;
    const mask = program(gl, MASK_VS, MASK_FS);
    const depthFill = program(gl, FULL_SCREEN_VS, DEPTH_FILL_FS);
    const horizontal = program(gl, FULL_SCREEN_VS, HORIZONTAL_FS);
    const composite = program(gl, FULL_SCREEN_VS, COMPOSITE_FS);
    made = {
        mask,
        depthFill,
        horizontal,
        composite,
        uniforms: {
            mask: uniformsOf(gl, mask, ["uMVMatrix", "uPMatrix", "clipPlane0", "clipPlane1"]),
            depthFill: uniformsOf(gl, depthFill, ["uDepth"]),
            horizontal: uniformsOf(gl, horizontal, ["uMask", "uReach"]),
            composite: uniformsOf(gl, composite, ["uRows", "uOrigin", "uWidth", "uSoftness", "uColour"]),
        },
        attributes: {
            position: gl.getAttribLocation(mask, "aVertexPosition"),
            origin: gl.getAttribLocation(mask, "instancePosition"),
            size: gl.getAttribLocation(mask, "instanceSize"),
            orientation: gl.getAttribLocation(mask, "instanceOrientation"),
        },
        vao: gl.createVertexArray()!,
        emptyVao: gl.createVertexArray()!,
        samples: Math.max(1, Math.min(4, gl.getParameter(gl.MAX_SAMPLES) as number)),
        msFramebuffer: gl.createFramebuffer()!,
        msColour: gl.createRenderbuffer()!,
        msDepth: gl.createRenderbuffer()!,
        maskFramebuffer: gl.createFramebuffer()!,
        maskTexture: gl.createTexture()!,
        rowsFramebuffer: gl.createFramebuffer()!,
        rowsTexture: gl.createTexture()!,
        depthFramebuffer: gl.createFramebuffer()!,
        depthTexture: gl.createTexture()!,
        depthFormat: null,
        width: 0,
        height: 0,
    };
    outlineGLs.set(gl, made);
    return made;
};

const nearestTexture = (gl: WebGL2RenderingContext) => {
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
};

/** The mask's buffers, the size of the viewport */
const sizeBuffers = (gl: WebGL2RenderingContext, o: OutlineGL, width: number, height: number) => {
    if (o.width === width && o.height === height) return;
    gl.bindRenderbuffer(gl.RENDERBUFFER, o.msColour);
    gl.renderbufferStorageMultisample(gl.RENDERBUFFER, o.samples, gl.RGBA8, width, height);
    gl.bindRenderbuffer(gl.RENDERBUFFER, o.msDepth);
    gl.renderbufferStorageMultisample(gl.RENDERBUFFER, o.samples, gl.DEPTH_COMPONENT24, width, height);
    gl.bindRenderbuffer(gl.RENDERBUFFER, null);
    gl.bindFramebuffer(gl.FRAMEBUFFER, o.msFramebuffer);
    gl.framebufferRenderbuffer(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.RENDERBUFFER, o.msColour);
    gl.framebufferRenderbuffer(gl.FRAMEBUFFER, gl.DEPTH_ATTACHMENT, gl.RENDERBUFFER, o.msDepth);
    for (const [texture, framebuffer] of [[o.maskTexture, o.maskFramebuffer], [o.rowsTexture, o.rowsFramebuffer]] as const) {
        gl.bindTexture(gl.TEXTURE_2D, texture);
        gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, width, height, 0, gl.RGBA, gl.UNSIGNED_BYTE, null);
        nearestTexture(gl);
        gl.bindFramebuffer(gl.FRAMEBUFFER, framebuffer);
        gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, texture, 0);
    }
    o.width = width;
    o.height = height;
    o.depthFormat = null; // the depth texture is sized when depth is next copied
};

/** Allocate the depth copy in `format`, the size of the viewport */
const sizeDepthCopy = (gl: WebGL2RenderingContext, o: OutlineGL, format: DepthFormat) => {
    gl.bindTexture(gl.TEXTURE_2D, o.depthTexture);
    gl.texImage2D(gl.TEXTURE_2D, 0, format.internal, o.width, o.height, 0, format.format, format.type, null);
    nearestTexture(gl);
    gl.bindFramebuffer(gl.FRAMEBUFFER, o.depthFramebuffer);
    for (const attachment of [gl.DEPTH_ATTACHMENT, gl.DEPTH_STENCIL_ATTACHMENT]) gl.framebufferTexture2D(gl.FRAMEBUFFER, attachment, gl.TEXTURE_2D, null, 0);
    gl.framebufferTexture2D(gl.FRAMEBUFFER, format.attachment, gl.TEXTURE_2D, o.depthTexture, 0);
    o.depthFormat = format;
};

/**
 * Copy the scene's depth, under the viewport, from `target` into o.depthTexture. False if it cannot be: no format
 * of ours is the framebuffer's (found once, by trying each, and remembered).
 */
const copySceneDepth = (gl: WebGL2RenderingContext, o: OutlineGL, target: WebGLFramebuffer | null, vx: number, vy: number): boolean => {
    const known = target ? framebufferDepthFormat.get(target) : canvasDepthFormat.get(gl);
    if (known === null) return false;
    const blit = () => {
        gl.bindFramebuffer(gl.READ_FRAMEBUFFER, target);
        gl.bindFramebuffer(gl.DRAW_FRAMEBUFFER, o.depthFramebuffer);
        gl.blitFramebuffer(vx, vy, vx + o.width, vy + o.height, 0, 0, o.width, o.height, gl.DEPTH_BUFFER_BIT, gl.NEAREST);
    };
    if (known) {
        if (o.depthFormat !== known) sizeDepthCopy(gl, o, known);
        blit();
        return true;
    }
    // Errors from before are not ours to report, but would be taken for this copy's
    while (gl.getError() !== gl.NO_ERROR) { /* drain */ }
    let found: DepthFormat | null = null;
    for (const format of depthFormats(gl)) {
        sizeDepthCopy(gl, o, format);
        if (gl.checkFramebufferStatus(gl.FRAMEBUFFER) !== gl.FRAMEBUFFER_COMPLETE) continue;
        blit();
        if (gl.getError() === gl.NO_ERROR) {
            found = format;
            break;
        }
    }
    if (target) framebufferDepthFormat.set(target, found);
    else canvasDepthFormat.set(gl, found);
    if (!found) console.info("Hover outline: the scene's depth cannot be copied here, so the whole residue is outlined");
    return !!found;
};

/** The parts of the renderer the outline reads */
export type HoverOutlineSource = {
    gl: WebGL2RenderingContext | WebGLRenderingContext;
    WEBGL2: boolean;
    hoverSuppressed?: boolean;
    pickLevel: number;
    state: { hoveridx?: number; hover_point?: number };
    store: { getState(): { glRef: { displayBuffers: unknown[] }; hoveringStates: { hoveredSection?: { bufferId: string; section: number } | null } } };
    mvMatrix: Float32Array | number[];
    pMatrix: Float32Array | number[];
    gl_clipPlane0: Float32Array | null;
    gl_clipPlane1: Float32Array | null;
    background_colour: number[];
};

type GLBuffer = WebGLBuffer & { numItems: number; itemSize: number };
type OutlinedBuffer = {
    id?: string;
    visible?: boolean;
    pick_info?: { instance_level_ranges?: ArrayLike<number>[][]; pick_point_sections?: ArrayLike<number> } | null;
    triangleVertexPositionBuffer: GLBuffer[];
    triangleVertexIndexBuffer: GLBuffer[];
    triangleInstanceOriginBuffer: GLBuffer[];
    triangleInstanceSizeBuffer: GLBuffer[];
    triangleInstanceOrientationBuffer: GLBuffer[];
};

type Run = { buffer: OutlinedBuffer; j: number; from: number; to: number };

/** The instance runs to outline this frame: as drawCore lights them */
const runsToOutline = (self: HoverOutlineSource): Run[] => {
    if (self.hoverSuppressed || !hoverOutlineSettings.enabled) return [];
    const state = self.store.getState();
    const displayBuffers = state.glRef.displayBuffers as OutlinedBuffer[];
    const hoveredSection = state.hoveringStates.hoveredSection ?? null;
    const hoveridx = self.state.hoveridx ?? -1;
    const hoverPoint = self.state.hover_point ?? -1;
    const runs: Run[] = [];
    displayBuffers.forEach((buffer, idx) => {
        if (!buffer?.visible || !buffer.pick_info?.instance_level_ranges) return;
        const point = idx === hoveridx ? hoverPoint : -1;
        if (point < 0 && !hoveredSection) return;
        buffer.triangleInstanceOriginBuffer?.forEach((origins, j) => {
            if (!origins) return;
            const [from, to] = instanceRunToLight(buffer, j, self.pickLevel, point, hoveredSection);
            if (from >= 0) runs.push({ buffer, j, from, to });
        });
    });
    return runs;
};

/** The outline's colour: the setting's, or black on a light background and white on a dark one */
const outlineColour = (background: number[]): [number, number, number, number] => {
    if (hoverOutlineSettings.colour) return hoverOutlineSettings.colour;
    const [r, g, b] = background ?? [1, 1, 1];
    return 0.2126 * r + 0.7152 * g + 0.0722 * b > 0.5 ? [0, 0, 0, 1] : [1, 1, 1, 1];
};

/** Draw the runs' instances: into whatever is bound, with whatever depth test is set */
const drawRuns = (gl: WebGL2RenderingContext, o: OutlineGL, runs: Run[]) => {
    const A = o.attributes;
    gl.bindVertexArray(o.vao);
    for (const { buffer, j, from, to } of runs) {
        const origins = buffer.triangleInstanceOriginBuffer[j];
        const sizes = buffer.triangleInstanceSizeBuffer?.[j];
        const orientations = buffer.triangleInstanceOrientationBuffer?.[j];
        const vertices = buffer.triangleVertexPositionBuffer?.[j];
        const indices = buffer.triangleVertexIndexBuffer?.[j];
        if (!sizes || !orientations || !vertices || !indices) continue;
        gl.enableVertexAttribArray(A.position);
        gl.bindBuffer(gl.ARRAY_BUFFER, vertices);
        gl.vertexAttribPointer(A.position, 3, gl.FLOAT, false, 0, 0);
        gl.vertexAttribDivisor(A.position, 0);
        // The run, by starting each instance attribute at its first instance
        gl.enableVertexAttribArray(A.origin);
        gl.bindBuffer(gl.ARRAY_BUFFER, origins);
        gl.vertexAttribPointer(A.origin, 3, gl.FLOAT, false, 0, 12 * from);
        gl.vertexAttribDivisor(A.origin, 1);
        gl.enableVertexAttribArray(A.size);
        gl.bindBuffer(gl.ARRAY_BUFFER, sizes);
        gl.vertexAttribPointer(A.size, 3, gl.FLOAT, false, 0, 12 * from);
        gl.vertexAttribDivisor(A.size, 1);
        gl.bindBuffer(gl.ARRAY_BUFFER, orientations);
        for (let c = 0; c < 4; c++) {
            gl.enableVertexAttribArray(A.orientation + c);
            gl.vertexAttribPointer(A.orientation + c, 4, gl.FLOAT, false, 64, 64 * from + 16 * c);
            gl.vertexAttribDivisor(A.orientation + c, 1);
        }
        gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, indices);
        gl.drawElementsInstanced(gl.TRIANGLES, indices.numItems, gl.UNSIGNED_INT, 0, to - from);
    }
};

/**
 * Draw the outline round what the hover lights, into the framebuffer and viewport bound now. Does nothing when
 * nothing outlinable is hovered.
 */
export const drawHoverOutline = (self: HoverOutlineSource): void => {
    if (!self.WEBGL2) return;
    const runs = runsToOutline(self);
    if (runs.length === 0) return;
    const gl = self.gl as WebGL2RenderingContext;
    const o = outlineGL(gl);
    const U = o.uniforms;

    // What is changed, to put back
    const target = gl.getParameter(gl.FRAMEBUFFER_BINDING) as WebGLFramebuffer | null;
    const viewport = gl.getParameter(gl.VIEWPORT) as Int32Array;
    const saved = {
        program: gl.getParameter(gl.CURRENT_PROGRAM),
        blend: gl.isEnabled(gl.BLEND),
        depthTest: gl.isEnabled(gl.DEPTH_TEST),
        cullFace: gl.isEnabled(gl.CULL_FACE),
        scissor: gl.isEnabled(gl.SCISSOR_TEST),
        polygonOffset: gl.isEnabled(gl.POLYGON_OFFSET_FILL),
        polygonOffsetFactor: gl.getParameter(gl.POLYGON_OFFSET_FACTOR),
        polygonOffsetUnits: gl.getParameter(gl.POLYGON_OFFSET_UNITS),
        depthFunc: gl.getParameter(gl.DEPTH_FUNC),
        depthMask: gl.getParameter(gl.DEPTH_WRITEMASK),
        colourMask: gl.getParameter(gl.COLOR_WRITEMASK) as boolean[],
        clearColour: gl.getParameter(gl.COLOR_CLEAR_VALUE),
        clearDepth: gl.getParameter(gl.DEPTH_CLEAR_VALUE),
        blendState: [gl.BLEND_SRC_RGB, gl.BLEND_DST_RGB, gl.BLEND_SRC_ALPHA, gl.BLEND_DST_ALPHA].map(p => gl.getParameter(p)),
        activeTexture: gl.getParameter(gl.ACTIVE_TEXTURE),
        arrayBuffer: gl.getParameter(gl.ARRAY_BUFFER_BINDING),
    };
    gl.activeTexture(gl.TEXTURE0 + TEXTURE_UNIT);
    const unitTexture = gl.getParameter(gl.TEXTURE_BINDING_2D);
    const [vx, vy, width, height] = [viewport[0], viewport[1], viewport[2], viewport[3]];
    const targetDrawBuffers: number[] = target ? new Array(Math.min(4, gl.getParameter(gl.MAX_DRAW_BUFFERS))).fill(gl.NONE) : [];
    if (target) for (let i = 0; i < targetDrawBuffers.length; i++) targetDrawBuffers[i] = gl.getParameter(gl.DRAW_BUFFER0 + i);

    try {
        gl.disable(gl.SCISSOR_TEST);
        gl.disable(gl.BLEND);
        gl.disable(gl.CULL_FACE);
        gl.colorMask(true, true, true, true);
        gl.bindTexture(gl.TEXTURE_2D, null);
        sizeBuffers(gl, o, width, height);
        gl.viewport(0, 0, width, height);

        // The scene's depth, where it can be had
        const depth = hoverOutlineSettings.honourDepth && copySceneDepth(gl, o, target, vx, vy);

        // The mask, multisampled: depth-tested against the scene's, so only what can be seen of the residue
        gl.bindFramebuffer(gl.FRAMEBUFFER, o.msFramebuffer);
        gl.clearColor(0, 0, 0, 0);
        gl.clearDepth(1);
        gl.depthMask(true);
        gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
        if (depth) {
            gl.bindVertexArray(o.emptyVao);
            gl.useProgram(o.depthFill);
            gl.bindTexture(gl.TEXTURE_2D, o.depthTexture);
            gl.uniform1i(U.depthFill.uDepth, TEXTURE_UNIT);
            gl.enable(gl.DEPTH_TEST);
            gl.depthFunc(gl.ALWAYS);
            gl.colorMask(false, false, false, false);
            gl.drawArrays(gl.TRIANGLES, 0, 3);
            gl.colorMask(true, true, true, true);
            gl.bindTexture(gl.TEXTURE_2D, null);
            // The residue is in the scene's depth too: drawn a touch nearer, so that it is not hidden by itself
            gl.depthFunc(gl.LEQUAL);
            gl.depthMask(false);
            gl.enable(gl.POLYGON_OFFSET_FILL);
            gl.polygonOffset(-1, -4);
        } else {
            gl.disable(gl.DEPTH_TEST);
        }
        gl.useProgram(o.mask);
        gl.uniformMatrix4fv(U.mask.uMVMatrix, false, self.mvMatrix);
        gl.uniformMatrix4fv(U.mask.uPMatrix, false, self.pMatrix);
        gl.uniform4fv(U.mask.clipPlane0, self.gl_clipPlane0 ?? [0, 0, 0, 1]);
        gl.uniform4fv(U.mask.clipPlane1, self.gl_clipPlane1 ?? [0, 0, 0, 1]);
        drawRuns(gl, o, runs);
        gl.disable(gl.POLYGON_OFFSET_FILL);
        gl.disable(gl.DEPTH_TEST);

        // Resolved: how much of each pixel the residue covers
        gl.bindFramebuffer(gl.READ_FRAMEBUFFER, o.msFramebuffer);
        gl.bindFramebuffer(gl.DRAW_FRAMEBUFFER, o.maskFramebuffer);
        gl.blitFramebuffer(0, 0, width, height, 0, 0, width, height, gl.COLOR_BUFFER_BIT, gl.NEAREST);

        const scale = typeof window !== "undefined" ? window.devicePixelRatio || 1 : 1;
        const lineWidth = Math.max(0, hoverOutlineSettings.width) * scale;
        const softness = Math.max(0, hoverOutlineSettings.softness) * scale;
        const reach = Math.min(Math.ceil(lineWidth + softness + 0.5), MAX_REACH);

        // Each pixel's distance along its row to the residue's edge
        gl.bindVertexArray(o.emptyVao);
        gl.bindFramebuffer(gl.FRAMEBUFFER, o.rowsFramebuffer);
        gl.useProgram(o.horizontal);
        gl.bindTexture(gl.TEXTURE_2D, o.maskTexture);
        gl.uniform1i(U.horizontal.uMask, TEXTURE_UNIT);
        gl.uniform1i(U.horizontal.uReach, reach);
        gl.drawArrays(gl.TRIANGLES, 0, 3);

        // The outline, over what is there: into the target's first colour attachment alone, since this writes
        // only one (the depth-peel composite's target has more)
        gl.bindFramebuffer(gl.FRAMEBUFFER, target);
        if (target) gl.drawBuffers(targetDrawBuffers.map((buffer, i) => (i === 0 ? buffer : gl.NONE)));
        gl.viewport(vx, vy, width, height);
        if (saved.scissor) gl.enable(gl.SCISSOR_TEST);
        gl.useProgram(o.composite);
        gl.bindTexture(gl.TEXTURE_2D, o.rowsTexture);
        gl.uniform1i(U.composite.uRows, TEXTURE_UNIT);
        gl.uniform2i(U.composite.uOrigin, vx, vy);
        gl.uniform1f(U.composite.uWidth, lineWidth);
        gl.uniform1f(U.composite.uSoftness, softness);
        gl.uniform4fv(U.composite.uColour, outlineColour(self.background_colour));
        gl.enable(gl.BLEND);
        gl.blendFuncSeparate(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA, gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
        gl.depthMask(false);
        gl.drawArrays(gl.TRIANGLES, 0, 3);
    } finally {
        gl.bindVertexArray(null);
        gl.bindTexture(gl.TEXTURE_2D, unitTexture);
        gl.activeTexture(saved.activeTexture);
        gl.bindBuffer(gl.ARRAY_BUFFER, saved.arrayBuffer);
        gl.bindFramebuffer(gl.FRAMEBUFFER, target);
        if (target && targetDrawBuffers.some(buffer => buffer !== gl.NONE)) gl.drawBuffers(targetDrawBuffers);
        gl.viewport(vx, vy, width, height);
        gl.useProgram(saved.program);
        const toggle = (cap: number, on: boolean) => (on ? gl.enable(cap) : gl.disable(cap));
        toggle(gl.BLEND, saved.blend);
        toggle(gl.DEPTH_TEST, saved.depthTest);
        toggle(gl.CULL_FACE, saved.cullFace);
        toggle(gl.SCISSOR_TEST, saved.scissor);
        toggle(gl.POLYGON_OFFSET_FILL, saved.polygonOffset);
        gl.polygonOffset(saved.polygonOffsetFactor, saved.polygonOffsetUnits);
        gl.depthFunc(saved.depthFunc);
        gl.depthMask(saved.depthMask);
        gl.colorMask(saved.colourMask[0], saved.colourMask[1], saved.colourMask[2], saved.colourMask[3]);
        gl.clearColor(saved.clearColour[0], saved.clearColour[1], saved.clearColour[2], saved.clearColour[3]);
        gl.clearDepth(saved.clearDepth);
        gl.blendFuncSeparate(saved.blendState[0], saved.blendState[1], saved.blendState[2], saved.blendState[3]);
    }
};
