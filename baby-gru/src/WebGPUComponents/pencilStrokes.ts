/**
 * The pencil look (the scene settings doPencil, pencilStrength, pencilStrokeSize, pencilShading and
 * pencilOnModel): hatching strokes on every surface, drawn by the surface's own fragment shader
 * (previewShaders.ts calls pencilled on each finished colour). Meant for an outlined scene (the
 * Pencil look, sceneLooks.ts). The WebGL renderer does not draw it.
 *
 * The paper - the background's colour - shows through the gaps between strokes, and the colour is
 * a little darker along their cores, as coloured pencil lies on paper. The background itself is
 * left as it is.
 *
 * Each surface carries its own strokes, so a transparent one has them at its own opacity - blended
 * like the rest of its colour, peeled or not - and the strokes of what is behind it show through.
 *
 * Shading (pencilShading): the strokes follow the light, after Praun, Hoppe, Webb and Finkelstein,
 * "Real-Time Hatching" (SIGGRAPH 2001): more of them, and darker, where the surface is turned from
 * the light or occluded, fewer where it is lit, and strokes across the others only in the darkest
 * parts. Their nesting - a stroke of a lighter tone is in every darker one - comes here from
 * thresholding one noise field at a level that only falls as the tone darkens, so strokes are added
 * and taken away as the light moves and never jump. The tone is the surface's normal against the
 * light, times the ambient occlusion when that is on: the surface's own shading is not read, so flat
 * colours (the Goodsell look) get their shape drawn in too. Without shading the tone is the middle
 * one everywhere.
 *
 * The pattern is worked out in the shader from noise, so there is no image to ship and it never
 * repeats. It is in CSS pixels of the canvas, times the stroke size: a snapshot bigger than the
 * canvas has the same strokes, bigger, and its tiles join.
 *
 * On the model (pencilOnModel): the strokes are laid in the model's own space, on the planes of
 * its three axes, at the point of the surface a fragment is (worked out from its pixel and depth),
 * so they turn, move and zoom with the model (modelStrokeFields). Things moved against the model - a
 * dragged molecule, atoms in refinement - move through them. Lines, which have no surface to lay
 * strokes on, get none.
 *
 * On the screen (pencilOnModel off): the pattern is addressed by position in the whole image, on
 * surfaces and lines alike, and the scene slides under it as it moves.
 *
 * Textured meshes (surfaceTextures.ts) are pencilled like any other, with their mapped normals.
 *
 * Not done: a transparent snapshot has no paper to show through, so there the strokes only darken.
 */
import * as mat4 from "gl-matrix/mat4";

/**
 * The strokes, for a shader module that has `frame` (FRAME_WGSL in previewShaders.ts): pencilled
 * for a surface, pencilledLine for a line.
 */
export const PENCIL_WGSL = /* wgsl */ `
fn hash21(p: vec2f) -> f32 {
    var p3 = fract(vec3f(p.x, p.y, p.x) * 0.1031);
    p3 += dot(p3, p3.yzx + 33.33);
    return fract((p3.x + p3.y) * p3.z);
}

fn valueNoise(p: vec2f) -> f32 {
    let i = floor(p);
    let f = p - i;
    let u = f * f * (3.0 - 2.0 * f);
    let a = hash21(i);
    let b = hash21(i + vec2f(1.0, 0.0));
    let c = hash21(i + vec2f(0.0, 1.0));
    let d = hash21(i + vec2f(1.0, 1.0));
    return mix(mix(a, b, u.x), mix(c, d, u.x), u.y);
}

// Strokes along a direction (the cosine and sine of their angle): noise stretched along them,
// 'len' pixels long and 'width' across, wavering a little so they are not ruled.
fn strokes(p: vec2f, along: vec2f, len: f32, width: f32) -> f32 {
    let q = vec2f(along.x * p.x + along.y * p.y, -along.y * p.x + along.x * p.y);
    let waver = (valueNoise(q / 70.0) - 0.5) * 10.0;
    return valueNoise(vec2f(q.x / len, (q.y + waver) / width));
}

// The strokes' directions, as constants: this is worked out for every fragment of every surface.
const STROKES_HATCH = vec2f(0.8138785, 0.5810352);   // at 0.62 radians
const STROKES_HATCH_2 = vec2f(0.7109135, 0.7032794); // at 0.78
const STROKES_ACROSS = vec2f(0.6599831, -0.7512804); // at -0.85

// The strokes at a point of the pattern: two lots nearly the same way with a fainter lot across
// them (x), and the lot across alone (y).
fn strokeFields(p: vec2f) -> vec2f {
    let across = strokes(p + vec2f(41.0, 211.0), STROKES_ACROSS, 45.0, 2.2);
    let hatch = 0.5 * strokes(p, STROKES_HATCH, 55.0, 1.7)
        + 0.3 * strokes(p + vec2f(131.0, 57.0), STROKES_HATCH_2, 38.0, 2.6)
        + 0.2 * across;
    return vec2f(hatch, across);
}

// The strokes laid on the model, so that they turn, move and zoom with it: the pattern on the three
// planes of the model's axes, each counting by how squarely the surface faces it, and at two sizes a
// factor of two apart, mixed by where the zoom is between them - a stroke keeps its place on the
// model and about its width on the screen, fading into the next size as the zoom passes.
//
// Mixed about the fields' middle and divided by the root of the weights' squares, which keeps the
// spread a single field has: plainly averaged, two fields are flatter than one, and fewer strokes
// would pass the thresholds wherever two planes or two sizes meet.
fn modelStrokeFields(position: vec3f, normal: vec3f) -> vec2f {
    let level = log2(frame.pencil.w);
    let lower = floor(level);
    let between = level - lower;
    var weights = pow(abs(normal), vec3f(4.0));
    weights /= max(weights.x + weights.y + weights.z, 1e-6);
    var sum = vec2f(0.0);
    var squares = 0.0;
    for (var plane = 0u; plane < 3u; plane++) {
        if (weights[plane] < 0.01) { continue; }
        let q = position;
        let onPlane = select(select(q.xy, q.zx, plane == 1u), q.yz, plane == 0u);
        for (var octave = 0u; octave < 2u; octave++) {
            let weight = weights[plane] * select(1.0 - between, between, octave == 1u);
            if (weight < 0.005) { continue; }
            let size = exp2(lower + f32(octave));
            // Apart in the pattern, so that no two of the six show the same strokes.
            let p = onPlane / size + vec2f(300.0 * f32(plane), 170.0 * f32(octave));
            sum += weight * (strokeFields(p) - 0.5);
            squares += weight * weight;
        }
    }
    return 0.5 + sum / sqrt(max(squares, 1e-6));
}

// A finished colour with the strokes 'fields' on it, on a surface 'dark' to draw (0 in full light
// to 1 in none): the paper showing through by 'gap', the rest darkened along the strokes' cores.
// The alpha is left alone: what blends the colour blends its strokes with it.
//
// Every threshold below only falls as the surface darkens, so the strokes of a lighter tone are all
// in a darker one (see the top of the file). At the middle tone they are the pattern without
// shading: pigment from 0.19, cores from 0.50, no strokes across.
fn pencilMarks(colour: vec4f, fields: vec2f, dark: f32) -> vec4f {
    let hatch = fields.x;
    let across = fields.y;
    // Pigment lies where a stroke passes: over more of the paper in the dark.
    let pigmentFrom = 0.377 - 0.369 * dark;
    let pigment = smoothstep(pigmentFrom, pigmentFrom + 0.492, hatch);
    // The strokes' cores: more of them in the dark, and past the middle tone the ones across too
    // (the noise never reaches 1, so above it there are none).
    let coreFrom = 0.75 - 0.50 * dark;
    let acrossFrom = 1.65 - 1.30 * dark;
    let core = max(smoothstep(coreFrom, coreFrom + 0.25, hatch), smoothstep(acrossFrom, acrossFrom + 0.25, across));
    let strength = frame.pencil.x;
    // No paper to show in a transparent snapshot (frame.fog.x), whose colours are on nothing.
    let gap = clamp(strength * 0.55 * (1.0 - pigment), 0.0, 1.0) * (1.0 - frame.fog.x);
    // With shading the cores darken with the tone, whatever the strength: the shape has to read.
    let depth = clamp(strength * 0.165 + frame.pencil.y * 0.4125 * dark, 0.0, 0.675);
    // Lit colour can pass 1, which the target clamps: the strokes darken what is seen, so the
    // clamped colour - or a bright surface would show none until they had taken off the excess.
    let seen = clamp(colour.rgb, vec3f(0.0), vec3f(1.0));
    return vec4f(mix(seen * (1.0 - depth * core), frame.fogColour.rgb, gap), colour.a);
}

// The point of the pattern a pixel is at, for strokes on the screen.
fn pencilScreenPoint(fragCoord: vec4f) -> vec2f {
    return (fragCoord.xy + frame.pencilArea.xy) * frame.pencilArea.z;
}

// A surface's finished colour, pencilled. fragCoord and depth: where the fragment is (its
// builtin position, and the depth it writes); normal: the surface's, in model space; occ: the
// ambient occlusion there (occlusionAt). Nothing in it samples or takes derivatives, so it can be
// called after a discard.
fn pencilled(colour: vec4f, fragCoord: vec4f, depth: f32, normal: vec3f, occ: f32) -> vec4f {
    if (frame.pencil.x <= 0.0) { return colour; }
    let n = normal / max(length(normal), 1e-12);
    var fields: vec2f;
    if (frame.pencil.z > 0.5) {
        // The pixel in the frame's clip space, at the fragment's depth, and from there to the model.
        let inView = (fragCoord.xy - frame.viewport.xy) * frame.viewport.zw;
        let point = frame.toModel * vec4f(inView.x * 2.0 - 1.0, 1.0 - inView.y * 2.0, depth, 1.0);
        fields = modelStrokeFields(point.xyz / point.w, n);
    } else {
        fields = strokeFields(pencilScreenPoint(fragCoord));
    }
    // How dark the surface is to draw: the middle without shading, and moved from it by the
    // shading's amount towards what the light gives - the normal's share of it, times the occlusion.
    let tone = max(dot(n, frame.lightDir.xyz), 0.0) * occ;
    return pencilMarks(colour, fields, 0.5 + frame.pencil.y * (0.5 - tone));
}

// A line's finished colour: strokes only when they are on the screen, at the middle tone.
fn pencilledLine(colour: vec4f, fragCoord: vec4f) -> vec4f {
    if (frame.pencil.x <= 0.0 || frame.pencil.z > 0.5) { return colour; }
    return pencilMarks(colour, strokeFields(pencilScreenPoint(fragCoord)), 0.5);
}
`;

/** Where the pencil's floats start in the per-frame uniform block (Frame in previewShaders.ts), and how many. */
export const PENCIL_FRAME_OFFSET = 108;
export const PENCIL_FRAME_FLOATS = 28;

/** The scene's pencil settings, as effectSettings reads them (previewScene.ts). */
export interface PencilSettings {
    /** How much paper shows between the strokes and how dark they are: 0 none, 2 the most. */
    strength: number;
    /** The size of the strokes, as a multiple of the pattern's own. */
    strokeSize: number;
    /** How far the strokes follow the light: 0 the same everywhere, 1 all the way. */
    shading: number;
    /** The strokes laid on the model, not fixed to the screen. */
    onModel: boolean;
}

/** What the strokes need to know of the frame they are drawn in. */
export interface PencilFrame {
    /** The part of the target the frame is drawn in: all of it, or a view's rectangle. */
    viewport: { x: number; y: number; width: number; height: number };
    /** Image pixels an angstrom at the view centre. */
    pixelsPerAngstrom: number;
    /** Where the target's first pixel is in the whole image: a snapshot tile's corner. */
    origin: [number, number];
    /** Image pixels a pixel of the canvas: 1 on the canvas, more in a bigger snapshot. */
    imageScale: number;
}

/**
 * Write the pencil's part of a frame's uniforms: `pencil` as the frame draws it, or null for none.
 * `uniforms` must already hold the projection and view the frame is drawn with (its first 32
 * floats) - for a snapshot's tile or a view, narrowed to it.
 */
export function setPencilFrame(uniforms: Float32Array, pencil: PencilSettings | null | undefined, frame: PencilFrame): void {
    const at = PENCIL_FRAME_OFFSET;
    uniforms.fill(0, at, at + PENCIL_FRAME_FLOATS);
    if (!pencil || !(pencil.strength > 0)) return;
    const pixelRatio = typeof window !== "undefined" ? window.devicePixelRatio || 1 : 1;
    const patternPixels = 1 / (frame.imageScale * pixelRatio * Math.max(0.05, pencil.strokeSize));
    uniforms.set(
        [
            pencil.strength,
            Math.min(1, Math.max(0, pencil.shading)),
            pencil.onModel ? 1 : 0,
            // A pattern pixel on the model, at the view centre: an image pixel's angstroms over the
            // pattern pixels in it.
            1 / (Math.max(frame.pixelsPerAngstrom, 1e-6) * patternPixels),
        ],
        at
    );
    uniforms.set([frame.origin[0], frame.origin[1], patternPixels, 0], at + 4);
    uniforms.set([frame.viewport.x, frame.viewport.y, 1 / frame.viewport.width, 1 / frame.viewport.height], at + 8);
    // From clip space to the model, in doubles (plain arrays) and rounded once: the pattern is fine
    // against the model's size.
    const projection = Array.from(uniforms.subarray(0, 16)) as unknown as mat4.mat4;
    const view = Array.from(uniforms.subarray(16, 32)) as unknown as mat4.mat4;
    const toClip = mat4.multiply(new Array(16).fill(0) as unknown as mat4.mat4, projection, view);
    const toModel = mat4.invert(new Array(16).fill(0) as unknown as mat4.mat4, toClip);
    uniforms.set((toModel ?? mat4.create()) as unknown as number[], at + 12);
}
