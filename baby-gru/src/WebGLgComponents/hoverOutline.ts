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
import { type PixelRect, type WorldBox, instanceRunToLight, screenRect, sectionsBox, selectedInstanceRuns, unionBox } from "./instanceRuns";
import { highlightSiblings } from "./highlightGroup";
import { ownerMaskForLevel, visibleHeight } from "../utils/pickLevel";
import { SELECTED_MASK, SELECTED_POINT, type SelectionTextures, selectionBox, selectionTextures } from "./meshSelection";
import { whatShows } from "./outlineVisibility";
import { drawCapsIntoMask } from "./clipCaps";
import * as mat4 from "gl-matrix/mat4";
import { hoveredCopyOf, symmetryCopies } from "./symmetryHover";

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
    /** Outline the hovered residue of ribbons and surfaces (meshes lit through their owners' weights) too */
    meshes: true,
    /** With an outline, how opaque the orange a ribbon's or surface's hovered residue is lit with, 0-1 (without, 1) */
    meshFill: 0.5,
    /** The hover's glow round a ribbon's or surface's part alone, in CSS pixels: shorter than round bonds, as a part can be small */
    meshSoftness: 4,
    /**
     * Round a ribbon's or surface's part alone, bits of it this small (CSS pixels across, about) are not outlined: the odd
     * island where a share passes a half away from the rest. The mask is shrunk by half this, and the outline measured from
     * what is left plus as much again. 0: every bit.
     */
    speckSize: 3,
    /** The hover's colour where `colour` is null: dark on a light background, light on a dark one */
    darkColour: [0.15, 0.15, 0.15, 1] as [number, number, number, number],
    lightColour: [1, 1, 1, 1] as [number, number, number, number],
    /** The residue selection's outline (drawResidueSelection), the same but in this colour: RGBA 0-1 */
    selectionColour: [0.15, 0.68, 0.35, 1] as [number, number, number, number],
    /** The selection's outline is thinner than the hover's, as it can cover much more: in CSS pixels */
    selectionWidth: 5,
    selectionSoftness: 5,
    /**
     * The selection's outline is two-tone: next to what it goes round, this much of its width (CSS pixels) is in
     * selectionRimColour, dark, so that it shows against a molecule of any colour - the green alone vanishes on a
     * pale green one. The green beyond shows against the background.
     */
    selectionRim: 2.5,
    selectionRimColour: [0.04, 0.2, 0.09, 1] as [number, number, number, number],
    /**
     * On a dark background the green beyond the rim is lightened this much towards white (0-1), so that it stands out
     * from the background as the dark rim stands out from the (lightened) residues. The rim is never more than half the
     * line, so there is always some of the green.
     */
    selectionOnDarkLighten: 0.35,
    /**
     * A ribbon's or surface's selected residues are lightened, as the hover lightens bonds, rather than tinted, which
     * vanishes on a molecule near the selection's colour: by this much, 0-1, towards white with a touch of the
     * selection's colour (selectionFillWhiteness of the way from it to white; meshSelection.ts, selectionFillColour)
     */
    selectionFill: 0.7,
    selectionFillWhiteness: 0.75,
    /**
     * Zoomed out, both thin: in proportion once an ångström is fewer than `fullWidthAt` CSS pixels on screen, to
     * no less than `thinnest` of their width. A fixed width would be wider than the sticks it goes round.
     */
    zoomThinning: true,
    fullWidthAt: 40,
    thinnest: 0.35,
};

/** The selection outline's colour against `background`: its own, lightened on a dark background (selectionOnDarkLighten) */
export const selectionOutlineColour = (background: ArrayLike<number> | undefined): [number, number, number, number] => {
    const { selectionColour: [r, g, b, a], selectionOnDarkLighten: k } = hoverOutlineSettings;
    const [br, bg, bb] = background ? [background[0], background[1], background[2]] : [1, 1, 1];
    if (0.2126 * br + 0.7152 * bg + 0.0722 * bb > 0.5) return [r, g, b, a];
    return [r + (1 - r) * k, g + (1 - g) * k, b + (1 - b) * k, a];
};

/**
 * The fill of a ribbon's or surface's selected residues, blended over them: white with a touch of the selection's colour
 * (selectionFillWhiteness of the way to white), as opaque as they are to be lightened (selectionFill)
 */
export const selectionFillColour = (): [number, number, number, number] => {
    const { selectionColour: [r, g, b], selectionFillWhiteness: w, selectionFill } = hoverOutlineSettings;
    return [r + (1 - r) * w, g + (1 - g) * w, b + (1 - b) * w, selectionFill];
};

/**
 * An outline's width and softness in CSS pixels, for the hover's or the selection's, at a zoom (MGWebGL's) and in
 * a view this many CSS pixels high. Shared by the WebGL and WebGPU outlines.
 */
export const outlineWidths = (kind: "hover" | "selection", zoom: number, viewHeight: number, meshesAlone = false): { width: number; softness: number; rim: number } => {
    const s = hoverOutlineSettings;
    const [width, softness] = kind === "selection" ? [s.selectionWidth, s.selectionSoftness] : [s.width, meshesAlone ? s.meshSoftness : s.softness];
    // The selection's dark rim, thinned with the rest
    const rim = kind === "selection" ? Math.max(0, s.selectionRim) : 0;
    let factor = 1;
    if (s.zoomThinning && zoom > 0 && viewHeight > 0 && s.fullWidthAt > 0) {
        const pixelsPerAngstrom = viewHeight / visibleHeight(zoom);
        factor = Math.min(1, Math.max(s.thinnest, pixelsPerAngstrom / s.fullWidthAt));
    }
    const w = Math.max(0, width) * factor;
    // At least most of a pixel, or it greys out - but never more than half the line, which stays partly green
    return { width: w, softness: Math.max(0, softness) * factor, rim: rim > 0 ? Math.min(w / 2, Math.max(rim * factor, Math.min(rim, 0.75))) : 0 };
};

if (typeof window !== "undefined") (window as unknown as { moorhenHoverOutline?: typeof hoverOutlineSettings }).moorhenHoverOutline = hoverOutlineSettings;

/** The most pixels the outline reaches out */
const MAX_REACH = 32;
/** The distances stored between the passes run 0 to this, in 1/65535ths of it */
const DISTANCE_RANGE = 64;
const TEXTURE_UNIT = 14;
/** The mask's own coverage, beside the shrunk one the rows are measured from */
const OWN_UNIT = 15;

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

// A mesh lit through its owners' weights (ribbons, surfaces: ownedMeshPick.ts): each vertex's share of the hovered
// point, summed over the points whose owner code matches under the mask, as triangle-vertex-shader.js has it
const MESH_MASK_VS = `#version 300 es
precision mediump usampler2D;
in vec3 aVertexPosition;
uniform mat4 uMVMatrix;
uniform mat4 uPMatrix;
uniform usampler2D uPointTex;
uniform sampler2D uWeightTex;
uniform usampler2D uOffsetTex;
uniform uint uHoveredPoint;
uniform uint uHoverMask;
uniform uint uPointTexWidth;
uniform uint uOffsetTexWidth;
uniform uint uWeightTexWidth;
out vec4 eyePos;
out float weight;
uint fetchOffset(uint idx) { return texelFetch(uOffsetTex, ivec2(int(idx % uOffsetTexWidth), int(idx / uOffsetTexWidth)), 0).r; }
uint fetchPoint(uint idx) { return texelFetch(uPointTex, ivec2(int(idx % uPointTexWidth), int(idx / uPointTexWidth)), 0).r; }
float fetchWeight(uint idx) { return texelFetch(uWeightTex, ivec2(int(idx % uWeightTexWidth), int(idx / uWeightTexWidth)), 0).r; }
void main(void) {
    if (uHoveredPoint == 0xFFFFFFFFu) {
        // One whole thing (a cavity)
        weight = 1.0;
    } else {
        uint v = uint(gl_VertexID);
        uint begin = v == 0u ? 0u : fetchOffset(v - 1u);
        uint end = fetchOffset(v);
        float total = 0.0;
        for (uint i = begin; i < end; ++i) {
            if ((fetchPoint(i) & uHoverMask) == (uHoveredPoint & uHoverMask)) total += fetchWeight(i);
        }
        weight = min(total, 1.0);
    }
    eyePos = uMVMatrix * vec4(aVertexPosition, 1.0);
    gl_Position = uPMatrix * eyePos;
}`;

// The hovered part: where its share passes a half, the edge there antialiased over a pixel by the share's slope
const MESH_MASK_FS = `#version 300 es
precision highp float;
in vec4 eyePos;
in float weight;
uniform vec4 clipPlane0;
uniform vec4 clipPlane1;
out vec4 fragColor;
void main(void) {
    if (dot(eyePos, clipPlane0) < 0.0 || dot(eyePos, clipPlane1) < 0.0) discard;
    float slope = fwidth(weight);
    float a = slope > 0.0 ? clamp((weight - 0.5) / slope + 0.5, 0.0, 1.0) : step(0.5, weight);
    if (a <= 0.0) discard;
    fragColor = vec4(a);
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
uniform sampler2D uOwn;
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
    fragColor = vec4(floor(v / 256.0) / 255.0, mod(v, 256.0) / 255.0, texelFetch(uOwn, p, 0).r, 1.0);
}`;

// The mask shrunk by a radius (the least coverage within it), so that bits narrower than twice that are gone
const ERODE_FS = `#version 300 es
precision highp float;
uniform sampler2D uMask;
uniform int uRadius;
out vec4 fragColor;
void main(void) {
    ivec2 p = ivec2(gl_FragCoord.xy);
    ivec2 size = textureSize(uMask, 0);
    float least = 1.0;
    for (int dy = -uRadius; dy <= uRadius; dy++) {
        for (int dx = -uRadius; dx <= uRadius; dx++) {
            if (dx * dx + dy * dy > uRadius * uRadius) continue;
            ivec2 q = clamp(p + ivec2(dx, dy), ivec2(0), size - 1);
            least = min(least, texelFetch(uMask, q, 0).r);
        }
    }
    fragColor = vec4(least);
}`;

// The distance to the residue's edge, from the rows' distances up and down the column; and the outline it makes
const COMPOSITE_FS = `#version 300 es
precision highp float;
uniform sampler2D uRows;
uniform ivec2 uOrigin;
uniform float uWidth;
uniform float uSoftness;
uniform vec4 uColour;
uniform float uRim;
uniform vec4 uRimColour;
uniform float uErosion;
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
    float reach = uWidth + uSoftness + 0.5 + uErosion;
    int r = min(int(ceil(reach)), ${MAX_REACH});
    float nearest = 1e9;
    for (int dy = -r; dy <= r; dy++) {
        int y = p.y + dy;
        if (y < 0 || y >= size.y) continue;
        float across = rowDistance(ivec2(p.x, y));
        if (across < ${DISTANCE_RANGE}.0) nearest = min(nearest, length(vec2(across, float(dy))));
    }
    // Measured from the mask shrunk to drop specks: as far again from its own edge
    nearest = max(0.0, nearest - uErosion);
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
    // Two-tone: next to what it goes round, the rim's colour, then the outline's, the change antialiased over a pixel
    vec4 colour = uRim > 0.0 ? mix(uRimColour, uColour, smoothstep(uRim - 0.5, uRim + 0.5, nearest)) : uColour;
    fragColor = vec4(colour.rgb, colour.a * alpha);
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
    meshMask: WebGLProgram;
    meshPosition: number;
    depthFill: WebGLProgram;
    horizontal: WebGLProgram;
    erode: WebGLProgram;
    composite: WebGLProgram;
    uniforms: { mask: Uniforms; meshMask: Uniforms; depthFill: Uniforms; horizontal: Uniforms; erode: Uniforms; composite: Uniforms };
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
    /** The coverage shrunk, to drop specks */
    erodedFramebuffer: WebGLFramebuffer;
    erodedTexture: WebGLTexture;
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
    const meshMask = program(gl, MESH_MASK_VS, MESH_MASK_FS);
    const depthFill = program(gl, FULL_SCREEN_VS, DEPTH_FILL_FS);
    const horizontal = program(gl, FULL_SCREEN_VS, HORIZONTAL_FS);
    const erode = program(gl, FULL_SCREEN_VS, ERODE_FS);
    const composite = program(gl, FULL_SCREEN_VS, COMPOSITE_FS);
    made = {
        mask,
        meshMask,
        meshPosition: gl.getAttribLocation(meshMask, "aVertexPosition"),
        depthFill,
        horizontal,
        erode,
        composite,
        uniforms: {
            mask: uniformsOf(gl, mask, ["uMVMatrix", "uPMatrix", "clipPlane0", "clipPlane1"]),
            meshMask: uniformsOf(gl, meshMask, ["uMVMatrix", "uPMatrix", "clipPlane0", "clipPlane1", "uPointTex", "uWeightTex", "uOffsetTex",
                "uHoveredPoint", "uHoverMask", "uPointTexWidth", "uOffsetTexWidth", "uWeightTexWidth"]),
            depthFill: uniformsOf(gl, depthFill, ["uDepth"]),
            horizontal: uniformsOf(gl, horizontal, ["uMask", "uOwn", "uReach"]),
            erode: uniformsOf(gl, erode, ["uMask", "uRadius"]),
            composite: uniformsOf(gl, composite, ["uRows", "uOrigin", "uWidth", "uSoftness", "uColour", "uRim", "uRimColour", "uErosion"]),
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
        erodedFramebuffer: gl.createFramebuffer()!,
        erodedTexture: gl.createTexture()!,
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
    for (const [texture, framebuffer] of [[o.maskTexture, o.maskFramebuffer], [o.rowsTexture, o.rowsFramebuffer], [o.erodedTexture, o.erodedFramebuffer]] as const) {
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
const copySceneDepth = (gl: WebGL2RenderingContext, o: OutlineGL, target: WebGLFramebuffer | null, vx: number, vy: number,
                        area: PixelRect = { x: 0, y: 0, width: o.width, height: o.height }): boolean => {
    const known = target ? framebufferDepthFormat.get(target) : canvasDepthFormat.get(gl);
    if (known === null) return false;
    const blit = () => {
        gl.bindFramebuffer(gl.READ_FRAMEBUFFER, target);
        gl.bindFramebuffer(gl.DRAW_FRAMEBUFFER, o.depthFramebuffer);
        const { x, y, width, height } = area;
        gl.blitFramebuffer(vx + x, vy + y, vx + x + width, vy + y + height, x, y, x + width, y + height, gl.DEPTH_BUFFER_BIT, gl.NEAREST);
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
    zoom: number;
    state: { hoveridx?: number; hover_point?: number; hover_symmetry?: ArrayLike<number> | null };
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
    bufferTypes?: string[];
    statsLabel?: string;
    transparent?: boolean;
    multiViewGroup?: number;
    pick_info?: {
        instance_level_ranges?: ArrayLike<number>[][];
        pick_point_sections?: ArrayLike<number>;
        selected_sections?: ArrayLike<number> | null;
        owner_codes?: ArrayLike<number>;
        highlight_whole?: boolean;
        selected_owners?: ArrayLike<number> | null;
        influence_weights_texture?: WebGLTexture;
        influence_point_indexes_texture?: WebGLTexture;
        influence_index_offsets_texture?: WebGLTexture;
        influence_weights_width?: number;
        influence_point_indexes_width?: number;
        influence_index_offsets_width?: number;
    } | null;
    triangleVertexPositionBuffer: GLBuffer[];
    triangleVertexIndexBuffer: GLBuffer[];
    triangleInstanceOriginBuffer: GLBuffer[];
    triangleInstanceSizeBuffer: GLBuffer[];
    triangleInstanceOrientationBuffer: GLBuffer[];
};

/** `modelView`: where it is drawn - the view's, or a symmetry copy's the hover is on (symmetryHover.ts) */
type Run = { buffer: OutlinedBuffer; j: number; from: number; to: number; modelView?: ArrayLike<number> };
/**
 * A mesh lit through its owners' weights: the code of the point it lights by, and the bits of codes that count;
 * `textures`: the lists to sum over, where not its own (the selection's: meshSelection.ts)
 */
type MeshPart = { buffer: OutlinedBuffer; point: number; mask: number; textures?: SelectionTextures; modelView?: ArrayLike<number> };

/** An outline: the runs of instances it goes round, and its colour */
/** `box`: round what it goes round, for the area its passes need (null: not known, the whole view) */
/** `boxModelView`: what places `box` (a symmetry copy's, for a hover on one) */
type OutlineGroup = { kind: "hover" | "selection"; runs: Run[]; meshes: MeshPart[]; colour: [number, number, number, number]; box: WorldBox | null;
                      boxModelView?: ArrayLike<number> };

/**
 * Where the hover's part of `buffer` is drawn: the view's model-view, or that times the symmetry copy the hover is on;
 * null where the hover is on a copy this buffer does not have, when none of it is lit (symmetryHover.ts)
 */
const hoverModelView = (self: HoverOutlineSource, buffer: OutlinedBuffer): ArrayLike<number> | null => {
    const copies = symmetryCopies(buffer as never);
    const copy = hoveredCopyOf(copies, self.state.hover_symmetry ?? null);
    if (copy === null) return null;
    if (copy < 0) return self.mvMatrix;
    return mat4.multiply(mat4.create(), Array.from(self.mvMatrix).slice(0, 16) as unknown as mat4.mat4,
                         Array.from(copies[copy]!).slice(0, 16) as unknown as mat4.mat4);
};

/** Grow a box that may not be known (null) by one that may not be */
const addBox = (box: WorldBox | undefined | null, more: WorldBox | undefined | null): WorldBox | undefined | null =>
    box === null || more === null ? null : unionBox(box, more);

/** Å round a mesh's hovered pick point that its lit part is taken to lie within */
const MESH_PART_REACH = 8;

const hasInfluenceTextures = (buffer: OutlinedBuffer | undefined): boolean =>
    !!buffer?.pick_info?.influence_weights_texture && !!buffer.pick_info.influence_point_indexes_texture && !!buffer.pick_info.influence_index_offsets_texture;

/**
 * The meshes lit through their owners' weights that the hover lights (ribbons, surfaces), with the point and mask
 * they light by: exactly as drawCore picks them for its overlay - the pointer's, or else the one the sequence viewer
 * asks for, and its highlight group.
 */
const hoveredMeshes = (self: HoverOutlineSource, displayBuffers: OutlinedBuffer[],
                       hoveredSection: { bufferId: string; section: number } | null): { parts: MeshPart[]; box: WorldBox | undefined | null } => {
    const none = { parts: [], box: undefined };
    let overlayIdx = self.state.hoveridx ?? -1;
    let overlayPoint = self.state.hover_point ?? -1;
    if (!(overlayIdx > -1 && overlayPoint > -1) && hoveredSection) {
        const asked = displayBuffers.findIndex(buffer => buffer?.id === hoveredSection.bufferId);
        if (asked > -1 && hasInfluenceTextures(displayBuffers[asked])) {
            overlayIdx = asked;
            overlayPoint = hoveredSection.section;
        }
    }
    const hovered = overlayIdx > -1 ? displayBuffers[overlayIdx] : undefined;
    if (!hovered?.visible || overlayPoint < 0 || hovered.bufferTypes?.[0] !== "TRIANGLES") return none;
    const whole = !hasInfluenceTextures(hovered) && !!hovered.pick_info?.highlight_whole;
    if (!hasInfluenceTextures(hovered) && !whole) return none;
    if (whole) return { parts: [{ buffer: hovered, point: 0xFFFFFFFF, mask: 0xFFFFFFFF }], box: null };
    const codes = hovered.pick_info?.owner_codes;
    const point = codes && overlayPoint < codes.length ? codes[overlayPoint] : overlayPoint;
    const mask = codes ? ownerMaskForLevel(self.pickLevel) >>> 0 : 0xFFFFFFFF;
    const siblings = highlightSiblings(displayBuffers as never, overlayIdx)
        .map(idx => displayBuffers[idx])
        .filter(buffer => buffer?.visible && hasInfluenceTextures(buffer) && buffer.bufferTypes?.[0] === "TRIANGLES");
    const box = meshPartBox(hovered.pick_info as { pick_points?: number[][] }, overlayPoint, self.pickLevel, siblings.length > 0);
    // Each on the symmetry copy the hover is on, where it has it
    const parts = [hovered, ...siblings].flatMap(buffer => {
        const modelView = hoverModelView(self, buffer);
        return modelView ? [{ buffer, point, mask, modelView }] : [];
    });
    return { parts, box };
};

/**
 * Round the hovered part of a mesh lit through its owners' weights, for the outline's area: a residue's part lies near
 * its pick point; a chain's or more (or one lit with others of its highlight group), anywhere (null). Shared with WebGPU.
 */
export const meshPartBox = (pickInfo: { pick_points?: ArrayLike<ArrayLike<number>> } | null | undefined, point: number,
                            level: number, withSiblings: boolean): WorldBox | null => {
    const at = Math.round(level) === 0 && !withSiblings ? pickInfo?.pick_points?.[point] : undefined;
    const r = MESH_PART_REACH;
    return at ? [at[0] - r, at[1] - r, at[2] - r, at[0] + r, at[1] + r, at[2] + r] : null;
};

/**
 * The outlines to draw this frame: round the residue selection, in its colour, and round what the hover lights
 * (as drawCore lights it), over that.
 */
const outlineGroups = (self: HoverOutlineSource): OutlineGroup[] => {
    if (self.hoverSuppressed || !hoverOutlineSettings.enabled) return [];
    const state = self.store.getState();
    const displayBuffers = state.glRef.displayBuffers as OutlinedBuffer[];
    const hoveredSection = state.hoveringStates.hoveredSection ?? null;
    const hoveridx = self.state.hoveridx ?? -1;
    const hoverPoint = self.state.hover_point ?? -1;
    const selected: Run[] = [];
    const hovered: Run[] = [];
    let selectedBox: WorldBox | undefined | null = undefined;
    let hoveredBox: WorldBox | undefined | null = undefined;
    const residueLevel = Math.round(self.pickLevel) === 0;
    let hoveredModelView: ArrayLike<number> | undefined = undefined;
    displayBuffers.forEach((buffer, idx) => {
        if (!buffer?.visible || !buffer.pick_info?.instance_level_ranges) return;
        const point = idx === hoveridx ? hoverPoint : -1;
        // The hover's part on the symmetry copy it is on, if this buffer has it
        const modelView = hoverModelView(self, buffer);
        const sections = buffer.pick_info.selected_sections;
        if (sections?.length) selectedBox = addBox(selectedBox, sectionsBox(buffer as never, sections));
        let lit = false;
        buffer.triangleInstanceOriginBuffer?.forEach((origins, j) => {
            if (!origins) return;
            for (const [from, to] of selectedInstanceRuns(buffer, j)) selected.push({ buffer, j, from, to });
            if ((point < 0 && !hoveredSection) || !modelView) return;
            const [from, to] = instanceRunToLight(buffer, j, self.pickLevel, point, hoveredSection);
            if (from >= 0) {
                hovered.push({ buffer, j, from, to, modelView });
                hoveredModelView ??= modelView;
                lit = true;
            }
        });
        if (lit) {
            const section = point > -1 ? buffer.pick_info.pick_point_sections?.[point] ?? -1 : hoveredSection && buffer.id === hoveredSection.bufferId ? hoveredSection.section : -1;
            hoveredBox = addBox(hoveredBox, residueLevel && section > -1 ? sectionsBox(buffer as never, [section]) : null);
        }
    });
    const meshes = hoverOutlineSettings.meshes ? hoveredMeshes(self, displayBuffers, hoveredSection) : { parts: [], box: undefined };
    if (meshes.parts.length) {
        hoveredBox = addBox(hoveredBox, meshes.box);
        hoveredModelView ??= meshes.parts[0].modelView;
    }
    // The selection on ribbons and surfaces (meshSelection.ts), by the lists it is lit by
    const selectedMeshes: MeshPart[] = [];
    if (self.WEBGL2) {
        for (const buffer of displayBuffers) {
            if (!buffer?.visible || buffer.bufferTypes?.[0] !== "TRIANGLES" || !buffer.pick_info?.selected_owners) continue;
            const textures = selectionTextures(self.gl as WebGL2RenderingContext, buffer.pick_info as never);
            if (!textures) continue;
            selectedMeshes.push({ buffer, point: SELECTED_POINT, mask: SELECTED_MASK, textures });
            selectedBox = addBox(selectedBox, selectionBox(buffer.pick_info as never));
        }
    }
    // What can be seen of them (outlineVisibility.ts): bonds inside an opaque surface, or a see-through surface round bonds, not
    const selectedShows = whatShows(selectedMeshes.map(part => part.buffer), selected.map(run => run.buffer));
    const hoveredShows = whatShows(meshes.parts.map(part => part.buffer), hovered.map(run => run.buffer));
    return [
        { kind: "selection" as const, runs: selected.filter(run => selectedShows.runs(run.buffer)), meshes: selectedMeshes.filter(part => selectedShows.mesh(part.buffer)),
          colour: selectionOutlineColour(self.background_colour), box: selectedBox ?? null },
        { kind: "hover" as const, runs: hovered.filter(run => hoveredShows.runs(run.buffer)), meshes: meshes.parts.filter(part => hoveredShows.mesh(part.buffer)),
          colour: outlineColour(self.background_colour), box: hoveredBox ?? null, boxModelView: hoveredModelView },
    ].filter(group => group.runs.length > 0 || group.meshes.length > 0);
};

/** The outline's colour: the setting's, or black on a light background and white on a dark one */
const outlineColour = (background: number[]): [number, number, number, number] => {
    if (hoverOutlineSettings.colour) return hoverOutlineSettings.colour;
    const [r, g, b] = background ?? [1, 1, 1];
    return 0.2126 * r + 0.7152 * g + 0.0722 * b > 0.5 ? hoverOutlineSettings.darkColour : hoverOutlineSettings.lightColour;
};

/** Influence textures' units, as drawCore binds them for its overlay */
const INFLUENCE_UNITS = [7, 8, 9];

/** Draw the meshes' lit parts into the mask: into whatever is bound, with whatever depth test is set */
const drawMeshes = (gl: WebGL2RenderingContext, o: OutlineGL, meshes: MeshPart[], self: HoverOutlineSource) => {
    const U = o.uniforms.meshMask;
    gl.useProgram(o.meshMask);
    gl.uniformMatrix4fv(U.uMVMatrix, false, self.mvMatrix);
    gl.uniformMatrix4fv(U.uPMatrix, false, self.pMatrix);
    gl.uniform4fv(U.clipPlane0, self.gl_clipPlane0 ?? [0, 0, 0, 1]);
    gl.uniform4fv(U.clipPlane1, self.gl_clipPlane1 ?? [0, 0, 0, 1]);
    gl.bindVertexArray(o.vao);
    for (const part of meshes) {
        const { buffer, point, mask } = part;
        gl.uniformMatrix4fv(U.uMVMatrix, false, (part.modelView ?? self.mvMatrix) as Float32Array);
        const vertices = buffer.triangleVertexPositionBuffer?.[0];
        const indices = buffer.triangleVertexIndexBuffer?.[0];
        if (!vertices || !indices) continue;
        const info = buffer.pick_info!;
        // Each sampler on its own unit, even for a whole mesh that reads none of them: left unset, all three are on
        // unit 0, an integer sampler and a float one on one texture, and WebGL refuses the draw
        const whole = point === 0xFFFFFFFF && !part.textures;
        const own = part.textures;
        const textures = whole ? [null, null, null]
            : own ? [own.point, own.weight, own.offset]
            : [info.influence_point_indexes_texture, info.influence_weights_texture, info.influence_index_offsets_texture];
        textures.forEach((texture, k) => {
            gl.activeTexture(gl.TEXTURE0 + INFLUENCE_UNITS[k]);
            gl.bindTexture(gl.TEXTURE_2D, texture ?? null);
        });
        gl.activeTexture(gl.TEXTURE0 + TEXTURE_UNIT);
        gl.uniform1i(U.uPointTex, INFLUENCE_UNITS[0]);
        gl.uniform1i(U.uWeightTex, INFLUENCE_UNITS[1]);
        gl.uniform1i(U.uOffsetTex, INFLUENCE_UNITS[2]);
        gl.uniform1ui(U.uPointTexWidth, own ? own.pointWidth : info.influence_point_indexes_width ?? 1);
        gl.uniform1ui(U.uWeightTexWidth, own ? own.weightWidth : info.influence_weights_width ?? 1);
        gl.uniform1ui(U.uOffsetTexWidth, own ? own.offsetWidth : info.influence_index_offsets_width ?? 1);
        gl.uniform1ui(U.uHoveredPoint, point >>> 0);
        gl.uniform1ui(U.uHoverMask, mask >>> 0);
        for (let a = 0; a < 16; a++) gl.disableVertexAttribArray(a);
        gl.enableVertexAttribArray(o.meshPosition);
        gl.bindBuffer(gl.ARRAY_BUFFER, vertices);
        gl.vertexAttribPointer(o.meshPosition, 3, gl.FLOAT, false, 0, 0);
        gl.vertexAttribDivisor(o.meshPosition, 0);
        gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, indices);
        gl.drawElements(gl.TRIANGLES, indices.numItems, gl.UNSIGNED_INT, 0);
    }
};

/** Draw the runs' instances: into whatever is bound, with whatever depth test is set */
const drawRuns = (gl: WebGL2RenderingContext, o: OutlineGL, runs: Run[], modelView: ArrayLike<number>) => {
    const A = o.attributes;
    gl.bindVertexArray(o.vao);
    for (let a = 0; a < 16; a++) gl.disableVertexAttribArray(a);
    for (const { buffer, j, from, to, modelView: own } of runs) {
        gl.uniformMatrix4fv(o.uniforms.mask.uMVMatrix, false, (own ?? modelView) as Float32Array);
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
    const groups = outlineGroups(self);
    if (groups.length === 0) return;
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
        scissorBox: gl.getParameter(gl.SCISSOR_BOX) as Int32Array,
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
    const influenceTextures = INFLUENCE_UNITS.map(unit => {
        gl.activeTexture(gl.TEXTURE0 + unit);
        return gl.getParameter(gl.TEXTURE_BINDING_2D);
    });
    gl.activeTexture(gl.TEXTURE0 + OWN_UNIT);
    const ownUnitTexture = gl.getParameter(gl.TEXTURE_BINDING_2D);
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

        // Each outline's widths, and the part of the view its passes need: round what it goes round, as far as it
        // reaches (or all of it, where that is not known)
        const scale = typeof window !== "undefined" ? window.devicePixelRatio || 1 : 1;
        const whole: PixelRect = { x: 0, y: 0, width, height };
        const sized = groups.map(group => {
            const meshesAlone = group.runs.length === 0;
            const widths = outlineWidths(group.kind, self.zoom, height / scale, meshesAlone);
            const lineWidth = widths.width * scale;
            const softness = widths.softness * scale;
            const rim = widths.rim * scale;
            // Round a mesh's part alone, specks dropped (speckSize): bonds are thin enough zoomed out to be dropped too
            const erosion = meshesAlone ? Math.round(Math.max(0, hoverOutlineSettings.speckSize) * scale / 2) : 0;
            const reach = Math.min(Math.ceil(lineWidth + softness + 0.5 + erosion), MAX_REACH);
            const area = group.box ? screenRect(group.box, self.pMatrix, group.boxModelView ?? self.mvMatrix, width, height, reach + 2, 1) ?? whole : whole;
            return { group, lineWidth, softness, rim, erosion, reach, area };
        }).filter(({ area }) => area.width > 0 && area.height > 0);
        if (sized.length === 0) return;
        const left = Math.min(...sized.map(({ area }) => area.x)), bottom = Math.min(...sized.map(({ area }) => area.y));
        const either: PixelRect = { x: left, y: bottom,
            width: Math.max(...sized.map(({ area }) => area.x + area.width)) - left, height: Math.max(...sized.map(({ area }) => area.y + area.height)) - bottom };
        const within = (area: PixelRect) => gl.scissor(area.x, area.y, area.width, area.height);

        // The scene's depth, where it can be had
        const depth = hoverOutlineSettings.honourDepth && copySceneDepth(gl, o, target, vx, vy, either);

        for (const { group, lineWidth, softness, rim, erosion, reach, area } of sized) {
            // Each from where the last left the GL: offscreen, unblended, uncut
            gl.disable(gl.SCISSOR_TEST);
            gl.disable(gl.BLEND);
            gl.depthMask(true);
            gl.viewport(0, 0, width, height);
            // The mask, multisampled: depth-tested against the scene's, so only what can be seen of the residue
            gl.bindFramebuffer(gl.FRAMEBUFFER, o.msFramebuffer);
            gl.clearColor(0, 0, 0, 0);
            gl.clearDepth(1);
            gl.depthMask(true);
            gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
            gl.enable(gl.SCISSOR_TEST);
            within(area);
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
            if (group.runs.length) {
                drawRuns(gl, o, group.runs, self.mvMatrix);
                drawCapsIntoMask(gl, group.runs as never, self as never);
            }
            if (group.meshes.length) drawMeshes(gl, o, group.meshes, self);
            gl.disable(gl.POLYGON_OFFSET_FILL);
            gl.disable(gl.DEPTH_TEST);

            // Resolved: how much of each pixel the residue covers
            gl.disable(gl.SCISSOR_TEST);
            gl.bindFramebuffer(gl.READ_FRAMEBUFFER, o.msFramebuffer);
            gl.bindFramebuffer(gl.DRAW_FRAMEBUFFER, o.maskFramebuffer);
            gl.blitFramebuffer(area.x, area.y, area.x + area.width, area.y + area.height, area.x, area.y, area.x + area.width, area.y + area.height,
                gl.COLOR_BUFFER_BIT, gl.NEAREST);

            gl.bindVertexArray(o.emptyVao);
            // Shrunk, to drop specks, where they are to be dropped
            if (erosion > 0) {
                gl.bindFramebuffer(gl.FRAMEBUFFER, o.erodedFramebuffer);
                gl.clearColor(0, 0, 0, 0);
                gl.disable(gl.SCISSOR_TEST);
                gl.clear(gl.COLOR_BUFFER_BIT);
                gl.enable(gl.SCISSOR_TEST);
                within(area);
                gl.useProgram(o.erode);
                gl.bindTexture(gl.TEXTURE_2D, o.maskTexture);
                gl.uniform1i(U.erode.uMask, TEXTURE_UNIT);
                gl.uniform1i(U.erode.uRadius, erosion);
                gl.drawArrays(gl.TRIANGLES, 0, 3);
            }

            // Each pixel's distance along its row to the residue's edge: everywhere else, none within reach
            gl.bindFramebuffer(gl.FRAMEBUFFER, o.rowsFramebuffer);
            gl.clearColor(1, 1, 0, 1);
            gl.disable(gl.SCISSOR_TEST);
            gl.clear(gl.COLOR_BUFFER_BIT);
            gl.enable(gl.SCISSOR_TEST);
            within(area);
            gl.useProgram(o.horizontal);
            gl.bindTexture(gl.TEXTURE_2D, erosion > 0 ? o.erodedTexture : o.maskTexture);
            gl.uniform1i(U.horizontal.uMask, TEXTURE_UNIT);
            gl.activeTexture(gl.TEXTURE0 + OWN_UNIT);
            gl.bindTexture(gl.TEXTURE_2D, o.maskTexture);
            gl.activeTexture(gl.TEXTURE0 + TEXTURE_UNIT);
            gl.uniform1i(U.horizontal.uOwn, OWN_UNIT);
            gl.uniform1i(U.horizontal.uReach, reach);
            gl.drawArrays(gl.TRIANGLES, 0, 3);

            // The outline, over what is there: into the target's first colour attachment alone, since this writes
            // only one (the depth-peel composite's target has more)
            gl.bindFramebuffer(gl.FRAMEBUFFER, target);
            if (target) gl.drawBuffers(targetDrawBuffers.map((buffer, i) => (i === 0 ? buffer : gl.NONE)));
            gl.viewport(vx, vy, width, height);
            // Kept to the area, and to what the renderer had cut the view to
            let cut: PixelRect = { x: vx + area.x, y: vy + area.y, width: area.width, height: area.height };
            if (saved.scissor) {
                const [sx, sy, sw, sh] = Array.from(saved.scissorBox);
                const x0 = Math.max(cut.x, sx), y0 = Math.max(cut.y, sy);
                cut = { x: x0, y: y0, width: Math.max(0, Math.min(cut.x + cut.width, sx + sw) - x0), height: Math.max(0, Math.min(cut.y + cut.height, sy + sh) - y0) };
            }
            gl.enable(gl.SCISSOR_TEST);
            within(cut);
            gl.useProgram(o.composite);
            gl.bindTexture(gl.TEXTURE_2D, o.rowsTexture);
            gl.uniform1i(U.composite.uRows, TEXTURE_UNIT);
            gl.uniform2i(U.composite.uOrigin, vx, vy);
            gl.uniform1f(U.composite.uWidth, lineWidth);
            gl.uniform1f(U.composite.uSoftness, softness);
            gl.uniform4fv(U.composite.uColour, group.colour);
            gl.uniform1f(U.composite.uRim, rim);
            gl.uniform1f(U.composite.uErosion, erosion);
            gl.uniform4fv(U.composite.uRimColour, hoverOutlineSettings.selectionRimColour);
            gl.enable(gl.BLEND);
            gl.blendFuncSeparate(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA, gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
            gl.depthMask(false);
            gl.drawArrays(gl.TRIANGLES, 0, 3);
        }
    } finally {
        gl.bindVertexArray(null);
        gl.bindTexture(gl.TEXTURE_2D, unitTexture);
        gl.activeTexture(gl.TEXTURE0 + OWN_UNIT);
        gl.bindTexture(gl.TEXTURE_2D, ownUnitTexture);
        INFLUENCE_UNITS.forEach((unit, k) => {
            gl.activeTexture(gl.TEXTURE0 + unit);
            gl.bindTexture(gl.TEXTURE_2D, influenceTextures[k]);
        });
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
        gl.scissor(saved.scissorBox[0], saved.scissorBox[1], saved.scissorBox[2], saved.scissorBox[3]);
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
