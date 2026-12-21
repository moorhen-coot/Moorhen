/**
 * WGSL for the WebGPU renderer: lit, fogged triangles (plain, instanced and textured), sphere
 * impostors and thick lines, with shadows, ambient occlusion, edges and depth-peel entry points;
 * and text, overlay lines and textured shapes.
 *
 * The triangles transcribe webgl-2/triangle-vertex-shader.js, triangle-instanced-vertex-shader.js
 * and triangle-fragment-shader.js. Textured meshes (base colour, normal and metallic-roughness
 * maps) have entry points of their own: fs_textured. Keep the lighting in step with the fragment
 * shader there, or the two views will drift apart in ways that look like bugs in whichever one is
 * newer.
 *
 * Perfect spheres follow twodshapes-vertex-shader.js and perfect-sphere-fragment-shader.js: a
 * quad per sphere facing the viewer, shaded and given the depth of a sphere in the fragment
 * shader. Their lighting is not the triangles': see fs_sphere.
 *
 * Thick lines follow thick-lines-vertex-shader.js (unlit, with lines-fragment-shader.js) and
 * thick-lines-normal-vertex-shader.js (lit), but build their quads in the vertex shader from the
 * GPU's own buffers, where WebGL has them built on the CPU (linesToThickLinesWithIndices).
 *
 * Text (TEXT_WGSL) follows text-vertex-shader.js and text-fragment-shader.js.
 *
 * Depth peeling (depthPeel.ts) draws the transparent geometry through *_peel entry points: the
 * same colour, kept only if it is in front of the opaque scene at one of its samples at least and
 * behind the previous layer (peelKeep).
 *
 * The pencil look's strokes (pencilStrokes.ts) are put on each finished colour: pencilled for a
 * surface, pencilledLine for a line.
 *
 * Frame must match the packing in previewScene.ts (frameUniforms, FRAME_FLOATS).
 */

import { PENCIL_WGSL } from "./pencilStrokes";
import { ATOM_COLOUR_WGSL, ATOM_SHARE_WGSL, FIELD_GRADIENT_WGSL } from "./smoothSurface/surfaceField";

/** The per-frame uniforms, at group 0, shared by every pipeline the renderer draws a frame with. */
export const FRAME_WGSL = /* wgsl */ `
struct Frame {
    projection: mat4x4f,
    view: mat4x4f,
    lightDir: vec4f,     // model space, normalised
    eyeDir: vec4f,       // model space
    ambient: vec4f,
    diffuse: vec4f,
    specular: vec4f,
    fogColour: vec4f,
    params: vec4f,       // fog start, fog end, specular power, sphere clip caps (1 or 0)
    rightDir: vec4f,     // the screen's right, in model space
    upDir: vec4f,        // the screen's up, in model space
    clipPlane0: vec4f,   // front clip plane, eye space
    clipPlane1: vec4f,   // back clip plane, eye space
    effects: vec4f,      // 1 where the frame has them: ambient occlusion, edges, shadows; edge map texels a pixel
    effectsArea: vec4f,  // where this target's pixels are in the effects maps (x, y), and 1 / the maps' size
    shadowMatrix: mat4x4f, // model space to the shadow map: x, y in 0..1 (rows down), z the depth
    shadowParams: vec4f, // the map's texel size (x, y), the depth bias, the soft filter's radius in texels (0 hard)
    fog: vec4f,          // x: 1 to fade into nothing with distance rather than into fogColour (a
                         // transparent snapshot: the picture is premultiplied, on nothing);
                         // y: 1 to draw N.L as contour stripes (shadingDebug, temporary)
    // The pencil look (pencilStrokes.ts, setPencilFrame): all zero without it.
    pencil: vec4f,       // strength (0: no pencil); how far the strokes follow the light, 0 to 1;
                         // 1 where the strokes are laid on the model; angstroms a pattern pixel
    pencilArea: vec4f,   // where the target's first pixel is in the whole image (x, y); pattern pixels an image pixel
    viewport: vec4f,     // the frame's part of the target: its corner (x, y), 1 / its size
    toModel: mat4x4f,    // from the frame's clip space to model space
    shadowPlane: mat3x3f, // a model-space normal to its receiver plane's normal in the shadow map (shadowPlane.ts)
    shadowSmooth: vec4f, // x: the bias of a surface whose plane follows its normal (smoothShadowBias, shadowPlane.ts)
};

@group(0) @binding(0) var<uniform> frame: Frame;
`;

export const PREVIEW_WGSL = FRAME_WGSL + PENCIL_WGSL + /* wgsl */ `
struct Draw {
    colour: vec4f,       // used when the colour comes from a uniform (customColour)
    params: vec4f,       // alpha multiplier (an object fade), thick lines' half width (Å) or
                         // every sphere's radius (a hover highlight; 0 for their own),
                         // 1 to colour everything copyColour (a grey symmetry copy; its own alpha kept),
                         // segments' colour: 0 their first vertex's, 1 each end's own, 2 draw.colour
    copyColour: vec4f,
    model: mat4x4f,      // where this copy goes: a symmetry operator, or identity for the original
                         // (or, while it is dragged, its drag)
    ambient: vec4f,      // w = 1: this ambient light instead of the frame's (the drag's pulse)
    output: vec4f,       // x: 1 where the pipeline writes its colour as it is (opaque), 0 where it
                         // blends it over what is there (transparent, or into a peel layer);
                         // y: 1 where a transparent surface thickens edge-on (viewDependentAlpha)
    highlight: vec4i,    // the hover (hoverHighlight.ts), for instanced meshes: x the instance lit
                         // whole, y and z the mesh vertices [y, z) lit (a section), -1 for none;
                         // w the mesh vertex this chunk's vertex 0 is (see MeshChunk)
    instances: vec4i,    // x, y: the instances [x, y) lit, a residue of Moorhen's own bonds
                         // (instanceRuns.ts), -1 for none; z: how much they are lightened, in
                         // thousandths (hoverOutlineSettings.lighten: an outline marks them too)
};

fn ambientLight() -> vec4f {
    return select(frame.ambient, vec4f(draw.ambient.xyz, 1.0), draw.ambient.w > 0.5);
}

@group(1) @binding(0) var<uniform> draw: Draw;

// The effects maps (effectPasses.ts), read at the fragment's pixel; 1 x 1 white stand-ins when the
// frame has none, and the flags in frame.effects say so too. For a tile of a snapshot the maps
// cover the tile and a margin round it, so the pixel is offset into them.
@group(0) @binding(1) var aoMap: texture_2d<f32>;
@group(0) @binding(2) var edgeMap: texture_2d<f32>;
@group(0) @binding(3) var effectSampler: sampler;
@group(0) @binding(4) var shadowMap: texture_depth_2d;
@group(0) @binding(5) var shadowSampler: sampler_comparison;

// How lit a point is by the light, 0 to 1, from where it lands in the shadow map: the lookup in
// triangle-fragment-shader.js. 1 without shadows.
//
// Hard (radius 0): one compare, which blends the 2 x 2 texels round it. Soft: a tent-weighted grid
// of those, no more than a texel apart, out to the radius - which softShadowRegion holds to a few
// texels by drawing the map coarser, so the grid stays small (at most 9 x 9 on screen, 16 x 16 in
// snapshots).
//
// Each compare is against the depth the surface itself has where that tap lands, not at the
// fragment (the receiver plane, slope: d(depth)/du and /dv): over a wide kernel a surface sloped
// to the light changes depth by more than the flat bias and would shadow itself in speckles. Capped
// at twice the bias, so a surface near edge-on cannot push past a real occluder. And a texel's
// worth of that slope on top of the bias, since each texel holds one depth for all its area and a
// soft map's texels are big.
fn shadowLookup(p: vec4f, slope: vec2f) -> f32 {
    return shadowLookupBiased(p, slope, frame.shadowParams.z);
}

fn shadowLookupBiased(p: vec4f, slope: vec2f, bias: f32) -> f32 {
    let texel = frame.shadowParams.xy;
    let depth = p.z - bias - min(dot(abs(slope), texel), 2.0 * bias);
    let radius = frame.shadowParams.w;
    if (radius <= 0.0) {
        return textureSampleCompareLevel(shadowMap, shadowSampler, p.xy, depth);
    }
    let n = clamp(i32(ceil(2.0 * radius)) + 1, 2, 16);
    let spacing = 2.0 * radius / f32(n - 1);
    let reach = radius + spacing;
    var lit = 0.0;
    var total = 0.0;
    for (var j = 0; j < n; j++) {
        for (var i = 0; i < n; i++) {
            let offset = vec2f(f32(i), f32(j)) * spacing - radius;
            let tent = 1.0 - abs(offset) / reach;
            let w = tent.x * tent.y;
            let duv = offset * texel;
            let along = clamp(dot(slope, duv), -2.0 * bias, 2.0 * bias);
            lit += w * textureSampleCompareLevel(shadowMap, shadowSampler, p.xy + duv, depth + along);
            total += w;
        }
    }
    return lit / total;
}

// The receiver plane's slope from two directions across the surface, each given as its change in
// (u, v, depth): solved for d(depth)/du and d(depth)/dv. Zero where the plane is edge-on to the
// light and there is no useful answer.
fn planeSlope(a: vec3f, b: vec3f) -> vec2f {
    let det = a.x * b.y - a.y * b.x;
    if (abs(det) < 1e-14) { return vec2f(0.0); }
    return vec2f(b.y * a.z - a.y * b.z, a.x * b.z - b.x * a.z) / det;
}

// For a sphere impostor, whose surface is not the square it is drawn on: its tangent plane, from
// the model-space normal there, taken into the map as a plane's normal goes (frame.shadowPlane). Exact, where screen derivatives of a curved surface would vary
// with how pixels pair in their quads - which differs between a snapshot's tiles and the whole.
fn shadowAtNormal(p: vec4f, n: vec3f) -> f32 {
    return shadowAtNormalBiased(p, n, frame.shadowParams.z);
}

fn shadowAtNormalBiased(p: vec4f, n: vec3f, bias: f32) -> f32 {
    if (frame.effects.z < 0.5) { return 1.0; }
    return shadowLookupBiased(p, normalSlope(frame.shadowPlane * n), bias);
}

// The receiver plane's slope from its normal in the map, m (frame.shadowPlane times a model-space
// normal, of any length): the plane m.x du + m.y dv + m.z depth = 0. Zero where it is edge-on to the
// light, as planeSlope.
fn normalSlope(m: vec3f) -> vec2f {
    if (abs(m.z) <= 1e-6 * length(m.xy)) { return vec2f(0.0); }
    return -m.xy / m.z;
}

// For a mesh: the receiver plane from its interpolated normal, the surface the triangles stand for,
// rather than from each triangle's plane. Taken from the triangle, each facet's slope to the light
// set its own bias - up to three times the scene's - and on a curved tube in a cast shadow a facet
// near edge-on to the light was pushed in front of the caster: a straight-edged lit cut through the
// middle of the shadow, along the triangle's edges. Smooth normals give neighbouring facets nearly
// the same plane, so the bias can be the smooth surface's, in Å (frame.shadowSmooth: shadowPlane.ts).
//
// The facet's slope is still there, from the screen derivatives of where it lands in the map, for
// anything drawn with no normal at all. The derivatives are taken before the branch on the normal,
// and the early return is on a uniform, so they are taken in uniform control flow; and nothing is
// paid with shadows off.
fn meshShadow(p: vec4f, normal: vec3f) -> f32 {
    if (frame.effects.z < 0.5) { return 1.0; }
    let dx = dpdx(p.xyz);
    let dy = dpdy(p.xyz);
    if (dot(normal, normal) <= 0.0) { return shadowLookup(p, planeSlope(dx, dy)); }
    return shadowLookupBiased(p, normalSlope(frame.shadowPlane * normal), frame.shadowSmooth.x);
}

// WebGL's use of it: the light dimmed by up to a half and the highlight taken away, both
// continuous in the shadow so a soft edge stays soft. A back face, flat, is just scaled.
fn shaded(light: vec4f, specular: vec4f, shadow: f32) -> vec4f {
    return light * min(shadow + 0.5, 1.0) + specular * smoothstep(0.3, 0.7, shadow);
}

// The shadow terminator, as triangle-fragment-shader.js: a front face turning away from the light
// is in its own shadow whatever the map says, so the shadow is never lighter than N.L allows - only
// ever darker, so a shadow cast from elsewhere stays as dark as it is. Only with shadows on.
fn terminatorShadow(shadow: f32, n: vec3f) -> f32 {
    if (frame.effects.z < 0.5) { return shadow; }
    let facing = dot(normalize(n), normalize(frame.lightDir.xyz));
    return min(shadow, smoothstep(-0.05, 0.1, facing));
}

fn backShade(shadow: f32) -> f32 {
    return select(shadow, min(shadow + 0.5, 1.0), shadow < 0.5);
}

// Depth peeling (depthPeel.ts): the opaque scene's depth, multisampled as it was drawn, and the
// depth of the layer before this one (cleared to 0 for the first). 1 x 1 stand-ins otherwise.
@group(0) @binding(6) var opaqueDepth: texture_depth_multisampled_2d;
@group(0) @binding(7) var previousLayer: texture_depth_2d;

// Whether a transparent fragment at this depth belongs in this layer, as the peel test in
// triangle-fragment-shader.js decides it: not behind the opaque scene - here, not behind it at
// every one of its samples, so a fragment at an opaque silhouette is kept for the samples it shows
// in, and the composite sorts out which - and not at or in front of the previous layer.
fn peelKeep(fragCoord: vec4f, depth: f32) -> bool {
    let p = vec2i(fragCoord.xy);
    let z = clamp(depth, 0.0, 1.0);
    var farthest = 0.0;
    for (var i = 0u; i < textureNumSamples(opaqueDepth); i++) {
        farthest = max(farthest, textureLoad(opaqueDepth, p, i));
    }
    if (z >= farthest) { return false; }
    let previous = textureLoad(previousLayer, p, 0);
    return !(z <= previous || abs(z - previous) < 1e-6);
}

// Ambient occlusion at this pixel: what triangle-fragment-shader.js multiplies its ambient and
// diffuse light by (SSAOMap). 1 without it.
fn occlusionAt(fragCoord: vec4f) -> f32 {
    if (frame.effects.x < 0.5) { return 1.0; }
    // Half size: a texel for every 2 x 2 pixels, from the corner.
    let uv = (fragCoord.xy + frame.effectsArea.xy) * 0.5 / vec2f(textureDimensions(aoMap));
    return textureSampleLevel(aoMap, effectSampler, uv, 0.0).r;
}

// The edge map, bilinearly, at a point in pixels of the effects area. The map has frame.effects.w
// texels a pixel (2 for an ordinary view: effectPasses.ts), so at a pixel's centre this is the
// average of the 2 x 2 texels under it - WebGL's finer edges filtered down, as WebGL reads its own.
// Worked out from texel positions rather than sampled at a 0..1 coordinate: every pixel centre
// falls exactly between texels, where a coordinate rounded differently in another tile of a
// snapshot would tip the weights, and the tiles would not join.
fn edgeMapAt(pos: vec2f) -> f32 {
    let size = vec2i(textureDimensions(edgeMap));
    let t = pos * frame.effects.w - 0.5;
    let i = vec2i(floor(t));
    let f = t - floor(t);
    let a = textureLoad(edgeMap, clamp(i, vec2i(0), size - 1), 0).r;
    let b = textureLoad(edgeMap, clamp(i + vec2i(1, 0), vec2i(0), size - 1), 0).r;
    let c = textureLoad(edgeMap, clamp(i + vec2i(0, 1), vec2i(0), size - 1), 0).r;
    let d = textureLoad(edgeMap, clamp(i + vec2i(1, 1), vec2i(0), size - 1), 0).r;
    return mix(mix(a, b, f.x), mix(c, d, f.x), f.y);
}

// The edge factor at this pixel, 0 on an edge and 1 elsewhere, antialiased as WebGL reads its edge
// map: through the FXAA filter of fxaa.js, on one channel. 1 without edges.
fn edgeAt(fragCoord: vec4f) -> f32 {
    if (frame.effects.y < 0.5) { return 1.0; }
    let p = fragCoord.xy + frame.effectsArea.xy;
    let nw = edgeMapAt(p + vec2f(-1.0, -1.0));
    let ne = edgeMapAt(p + vec2f(1.0, -1.0));
    let sw = edgeMapAt(p + vec2f(-1.0, 1.0));
    let se = edgeMapAt(p + vec2f(1.0, 1.0));
    let m = edgeMapAt(p);
    // Luma of a grey is the grey.
    let lumaMin = min(m, min(min(nw, ne), min(sw, se)));
    let lumaMax = max(m, max(max(nw, ne), max(sw, se)));
    // Along the edge: perpendicular to the gradient, whichever way y runs.
    var dir = vec2f(-((nw + ne) - (sw + se)), (nw + sw) - (ne + se));
    let dirReduce = max((nw + ne + sw + se) * (0.25 / 8.0), 1.0 / 128.0);
    let rcpDirMin = 1.0 / (min(abs(dir.x), abs(dir.y)) + dirReduce);
    dir = clamp(dir * rcpDirMin, vec2f(-8.0), vec2f(8.0));
    let a = 0.5 * (edgeMapAt(p + dir * (1.0 / 3.0 - 0.5)) + edgeMapAt(p + dir * (2.0 / 3.0 - 0.5)));
    let b = a * 0.5 + 0.25 * (edgeMapAt(p - dir * 0.5) + edgeMapAt(p + dir * 0.5));
    return select(b, a, b < lumaMin || b > lumaMax);
}

struct VOut {
    // Invariant: the hover overlay (vs_hover_overlay) draws a mesh again over itself, depth-tested
    // less-equal, so both must land on exactly the same depth.
    @builtin(position) @invariant position: vec4f,
    @location(0) colour: vec4f,
    @location(1) normal: vec3f,
    @location(2) eyeDistance: f32,
    // Where this is in the shadow map (meshShadow).
    @location(5) shadowPos: vec4f,
    // The hover highlight, as vHighlight in triangle-fragment-shader.js (withHighlight): 1 for
    // nothing, 2 for lit (an instance or section), 0..1 a smooth mesh's share of the hovered point.
    @location(6) highlight: f32,
};

fn finish(world: vec4f, normal: vec3f, colour: vec4f) -> VOut {
    var out: VOut;
    // A symmetry copy is lit as if the operator had moved the mesh, as applySymmetryMatrix does
    // by turning the light and eye into the copy's frame.
    let eye = frame.view * (draw.model * world);
    out.position = frame.projection * eye;
    // A grey symmetry copy keeps its own alpha: see-through where the original is
    out.colour = select(colour, vec4f(draw.copyColour.rgb, colour.a), draw.params.z > 0.5);
    out.normal = (draw.model * vec4f(normal, 0.0)).xyz;
    out.eyeDistance = abs(eye.z / eye.w);
    // Looked up in the shadow map a texel and a half out along the normal, as
    // triangle-vertex-shader.js (shadowNormalOffset): the map's units per model unit are the
    // length of the shadow matrix's first row.
    let perUnit = length(vec3f(frame.shadowMatrix[0].x, frame.shadowMatrix[1].x, frame.shadowMatrix[2].x));
    let normalLength = length(out.normal);
    let along = select(vec3f(0.0), out.normal / normalLength * (1.5 * frame.shadowParams.x / perUnit), normalLength > 0.0 && perUnit > 0.0);
    out.shadowPos = frame.shadowMatrix * (draw.model * world + vec4f(along, 0.0));
    out.highlight = 1.0;
    return out;
}

@vertex
fn vs_mesh_vertex_colour(@location(0) position: vec3f, @location(1) normal: vec3f,
                         @location(2) colour: vec4f) -> VOut {
    return finish(vec4f(position, 1.0), normal, colour);
}

@vertex
fn vs_mesh_uniform_colour(@location(0) position: vec3f, @location(1) normal: vec3f) -> VOut {
    return finish(vec4f(position, 1.0), normal, draw.colour);
}

// As the WebGL instanced shader: the orientation is applied to the scaled vertex with w = 1 and
// the result's w forced back to 1, and the normal is rotated with w = 1 too.
fn instanceWorld(position: vec3f, origin: vec3f, size: vec3f, o0: vec4f, o1: vec4f, o2: vec4f, o3: vec4f) -> vec4f {
    var world = vec4f(origin, 1.0) + mat4x4f(o0, o1, o2, o3) * vec4f(size * position, 1.0);
    world.w = 1.0;
    return world;
}

// A normal through the instance's frame and size: by their inverse transpose, right for a frame that stretches unevenly
// (a thermal ellipsoid's, utils/bonds/ellipsoids.ts) and the frame's turn alone for any other
fn instanceNormal(normal: vec3f, size: vec3f, o0: vec4f, o1: vec4f, o2: vec4f) -> vec3f {
    let s = select(size, vec3f(1.0), abs(size) < vec3f(1e-9));
    return normalize(transpose(inverse3(mat3x3f(o0.xyz, o1.xyz, o2.xyz))) * (normal / s));
}

fn placeInstance(position: vec3f, normal: vec3f, origin: vec3f, size: vec3f,
                 o0: vec4f, o1: vec4f, o2: vec4f, o3: vec4f, colour: vec4f) -> VOut {
    return finish(instanceWorld(position, origin, size, o0, o1, o2, o3), instanceNormal(normal, size, o0, o1, o2), colour);
}

// The hover highlight of an instanced mesh, as triangle-instanced-vertex-shader.js has it: 2 (lit:
// halfway to white) for the hovered instance, or for the vertices of the hovered section (by the
// mesh's own numbering: vertex_index counts from the chunk's first vertex), 1 otherwise. Siblings
// are left alone, as WebGL leaves them.
fn instanceHighlight(instance: u32, vertex: u32) -> f32 {
    let h = draw.highlight;
    let id = i32(vertex) + h.w;
    let wholeInstance = h.x >= 0 && i32(instance) == h.x;
    let section = h.y >= 0 && id >= h.y && id < h.z;
    let run = draw.instances.x >= 0 && i32(instance) >= draw.instances.x && i32(instance) < draw.instances.y;
    let runLit = select(1.0, 1.0 + f32(draw.instances.z) / 1000.0, run);
    return select(runLit, 2.0, wholeInstance || section);
}

// Used for both per-vertex and per-instance colours: the pipeline's step mode is the difference.
@vertex
fn vs_instanced_attribute_colour(@location(0) position: vec3f, @location(1) normal: vec3f,
                                 @location(2) colour: vec4f,
                                 @location(3) origin: vec3f, @location(4) size: vec3f,
                                 @location(5) o0: vec4f, @location(6) o1: vec4f,
                                 @location(7) o2: vec4f, @location(8) o3: vec4f,
                                 @builtin(instance_index) instance: u32, @builtin(vertex_index) vertex: u32) -> VOut {
    var out = placeInstance(position, normal, origin, size, o0, o1, o2, o3, colour);
    out.highlight = instanceHighlight(instance, vertex);
    return out;
}

@vertex
fn vs_instanced_uniform_colour(@location(0) position: vec3f, @location(1) normal: vec3f,
                               @location(3) origin: vec3f, @location(4) size: vec3f,
                               @location(5) o0: vec4f, @location(6) o1: vec4f,
                               @location(7) o2: vec4f, @location(8) o3: vec4f,
                               @builtin(instance_index) instance: u32, @builtin(vertex_index) vertex: u32) -> VOut {
    var out = placeInstance(position, normal, origin, size, o0, o1, o2, o3, draw.colour);
    out.highlight = instanceHighlight(instance, vertex);
    return out;
}

// occ: the ambient occlusion here, which darkens the ambient and diffuse light but not the
// highlight, as in triangle-fragment-shader.js.
fn lit(base: vec4f, normal: vec3f, occ: f32, shadow: f32) -> vec4f {
    let n = normalize(normal);
    let L = frame.lightDir.xyz;
    let E = frame.eyeDir.xyz;
    let R = normalize(-reflect(L, n));
    let diffuse = frame.diffuse * max(dot(n, L), 0.0);
    let specular = frame.specular * pow(max(dot(R, E), 0.0), frame.params.z);
    // BANDING TEST 3 (temporary): N.L as contour stripes, 20 per unit.
    if (frame.fog.y > 0.5) { return vec4f(vec3f(step(0.5, fract(dot(n, normalize(L)) * 20.0))), 1.0); }
    return shaded((1.5 * base * ambientLight() + 1.2 * base * diffuse) * occ, specular, terminatorShadow(shadow, n));
}

// Beer-Lambert through a shell, then the fifth power that keeps the bulk glassy while the rim
// stays solid: a transparent surface thickens where it is seen edge-on. Coot's curve, matched
// line for line with triangle-fragment-shader.js and WebGLgComponents/viewDependentTransparency.ts
// so that the same scene drawn by either renderer comes out the same.
//
// frame.eyeDir is in model space, as WebGL's screenZFrag is, and so is the interpolated normal -
// the model matrix is applied to it in finish() - so this is the same dot product there and here.
fn viewDependentAlpha(base: f32, normal: vec3f) -> f32 {
    if (draw.output.y < 0.5) { return base; }
    let transmitted = 1.0 - clamp(base, 0.0, 1.0);
    if (transmitted <= 0.0) { return 1.0; }
    if (transmitted >= 1.0) { return 0.0; }
    let facing = max(abs(dot(normalize(normal), normalize(frame.eyeDir.xyz))), 0.01);
    let shell = 1.0 - pow(transmitted, 1.0 / facing);
    return shell * shell * shell * shell * shell;
}

// Fogged as triangle-fragment-shader.js: mixed towards the fog colour with distance. For a
// transparent snapshot (frame.fog.x), faded into nothing instead - the colour kept, the alpha
// taken down by the same amount - so that over the fog colour it is the same picture, and over
// anything else the distance fades into that. The picture is premultiplied then: what an opaque
// pipeline writes as it is must be premultiplied too; what is blended goes in straight, and the
// blend premultiplies it. Lit colour can pass 1 (highlights), which the target would clamp after
// premultiplying, leaving a colour brighter than its alpha allows: so clamped first, as WebGL's
// is before it shows over anything.
//
// The alpha given is what is drawn, the object fade already in it (faded).
fn fogged(colour: vec4f, alpha: f32, eyeDistance: f32) -> vec4f {
    let fogStart = frame.params.x;
    let fogEnd = frame.params.y;
    let fogFactor = 1.0 - clamp((fogEnd - eyeDistance) / (fogEnd - fogStart), 0.0, 1.0);
    if (frame.fog.x > 0.5) {
        let a = alpha * (1.0 - fogFactor);
        let c = clamp(colour.rgb, vec3f(0.0), vec3f(1.0));
        return select(vec4f(c, a), vec4f(c * a, a), draw.output.x > 0.5);
    }
    var out = mix(colour, frame.fogColour, fogFactor);
    out.a = alpha;
    return out;
}

// An alpha with the object fade in it (a movie fading the object in or out). Before
// viewDependentAlpha, as in triangle-fragment-shader.js: a surface faded to 80% is the same picture
// as one whose own opacity is 80%, denser at the edge like it.
fn faded(alpha: f32) -> f32 {
    return alpha * draw.params.x;
}

// The hover highlight on a finished colour, as the end of triangle-fragment-shader.js has it:
// above 1, lightened halfway to white (an instance or a section lit); below 1, that much of the alpha (the smooth
// mesh overlay fading away from the hovered point). At exactly 1, nothing changes. Where the
// colour is premultiplied (an opaque pipeline in a transparent snapshot: fogged), so is the change.
fn withHighlight(colour: vec4f, h: f32) -> vec4f {
    let premultiplied = frame.fog.x > 0.5 && draw.output.x > 0.5;
    let scale = select(1.0, colour.a, premultiplied);
    let rgb = mix(colour.rgb, vec3f(scale), 0.5 * clamp(h - 1.0, 0.0, 1.0));
    let fade = min(h, 1.0);
    return vec4f(select(rgb, rgb * fade, premultiplied), colour.a * fade);
}

// The edge factor scales everything, back faces too; the occlusion only the lit front.
fn meshColour(in: VOut, frontFacing: bool) -> vec4f {
    // Back faces are drawn flat in their own colour, as in WebGL.
    let shadow = meshShadow(in.shadowPos, in.normal);
    let occ = occlusionAt(in.position);
    let colour = select(in.colour * backShade(shadow), lit(in.colour, in.normal, occ, shadow), frontFacing);
    return pencilled(
        withHighlight(
            fogged(colour * edgeAt(in.position),
                   viewDependentAlpha(faded(in.colour.a), in.normal), in.eyeDistance),
            in.highlight),
        in.position, in.position.z, in.normal, occ);
}

@fragment
fn fs_main(in: VOut, @builtin(front_facing) frontFacing: bool) -> @location(0) vec4f {
    return meshColour(in, frontFacing);
}

// The peel entry points shade first and discard after, so that anything taking derivatives does
// so in uniform control flow.
@fragment
fn fs_main_peel(in: VOut, @builtin(front_facing) frontFacing: bool) -> @location(0) vec4f {
    let colour = meshColour(in, frontFacing);
    if (!peelKeep(in.position, in.position.z)) { discard; }
    return colour;
}

// The hover overlay on a smooth mesh (MetaBalls, molecular surfaces), as drawCore draws it after
// the scene: the hovered mesh again, orange, blended over itself, each vertex as opaque as the share
// of it the hovered point has (triangle-vertex-shader.js, weightForHoveredPoint). The influence
// lists are CSR: vertex v's are [ends[v - 1], ends[v]) of the points and weights. A point matches
// when its owner code equals the hovered one under the mask: all ones for one point; a surface
// masks off the residue half to light a chain, or everything to light the molecule. A vertex in
// the groove between two residues of one chain belongs to both, so the matches are summed, not the
// first taken. whole: every vertex fully (a cavity, which has no lists). pixelShare: a surface shaded
// per pixel from its field, whose atoms and their owner codes are bound too (fs_hover_overlay_field),
// lit by each pixel's own share rather than its vertices' blended.
struct Hover {
    point: u32,
    mask: u32,
    whole: u32,
    pixelShare: u32,
    // The hover's orange, or the residue selection's pale fill (meshSelection.ts); alpha as opaque as it is at most
    colour: vec4f,
};

@group(2) @binding(12) var<uniform> hover: Hover;
@group(2) @binding(13) var<storage, read> influenceEnds: array<u32>;
@group(2) @binding(14) var<storage, read> influencePoints: array<u32>;
@group(2) @binding(15) var<storage, read> influenceWeights: array<f32>;

fn hoverWeight(v: u32) -> f32 {
    if (hover.whole != 0u) { return 1.0; }
    let begin = select(influenceEnds[v - 1u], 0u, v == 0u);
    let end = influenceEnds[v];
    let wanted = hover.point & hover.mask;
    var total = 0.0;
    for (var i = begin; i < end; i++) {
        if ((influencePoints[i] & hover.mask) == wanted) { total += influenceWeights[i]; }
    }
    return min(total, 1.0);
}

@vertex
fn vs_hover_overlay(@location(0) position: vec3f, @location(1) normal: vec3f,
                    @builtin(vertex_index) vertex: u32) -> VOut {
    var out = finish(vec4f(position, 1.0), normal, hover.colour);
    out.highlight = hoverWeight(u32(i32(vertex) + draw.highlight.w));
    return out;
}

// Clip caps (clipCaps.ts in WebGL, previewRenderer's drawClipCaps here): where the front clip plane cuts a ball or a stick
// of Moorhen's own bonds, the pixels where, along the pixel's ray, the true solid's front is cut away and its back is not,
// drawn flat in its colour at the plane's depth, so that what is inside is hidden. A ball or stick the plane does not cut
// (or every one, with frame.params.w, the clip cap setting, off) is put outside the view and never rasterised. Nothing can
// be in front of the front clip plane, so the caps are drawn with no depth test (depthCompare "always"): inside its own
// region a cap simply wins, where a test against the mesh a hair behind it at the cap's edge made noise. Sticks are
// unit cylinders along z from 0 to 1, scaled by (radius, radius, length): capCylinder, a pipeline constant, says which.
override capCylinder: bool = false;
// An ORTEP ball (an octant cut away: x > 0, y > 0, z < 0 in its own space), capped but not across the gap: fragment only
override capOctant: bool = false;

struct CapOut {
    @builtin(position) position: vec4f,
    @location(0) colour: vec4f,
    @location(1) eye: vec3f,
    // A ball's centre, or a stick's two ends; and its radius
    @location(2) @interpolate(flat) a: vec3f,
    @location(3) @interpolate(flat) b: vec3f,
    @location(4) @interpolate(flat) radius: f32,
    // A ball's eye space to its own, where it is the unit sphere (a thermal ellipsoid's too): its rows
    @location(5) @interpolate(flat) toUnit0: vec3f,
    @location(6) @interpolate(flat) toUnit1: vec3f,
    @location(7) @interpolate(flat) toUnit2: vec3f,
};

// The inverse of m, by its adjugate
fn inverse3(m: mat3x3f) -> mat3x3f {
    let a = m[0];
    let b = m[1];
    let c = m[2];
    let r0 = cross(b, c);
    let r1 = cross(c, a);
    let r2 = cross(a, b);
    let det = dot(a, r0);
    // Rows r0, r1, r2 over the determinant: as columns, the transpose
    return transpose(mat3x3f(r0, r1, r2)) * (1.0 / det);
}

@vertex
fn vs_clip_cap(@location(0) position: vec3f, @location(2) colour: vec4f,
               @location(3) origin: vec3f, @location(4) size: vec3f,
               @location(5) o0: vec4f, @location(6) o1: vec4f,
               @location(7) o2: vec4f, @location(8) o3: vec4f,
               @builtin(instance_index) instance: u32) -> CapOut {
    var out: CapOut;
    let modelView = frame.view * draw.model;
    let planeLength = length(frame.clipPlane0.xyz);
    var cut: bool;
    if (capCylinder) {
        let a = modelView * instanceWorld(vec3f(0.0), origin, size, o0, o1, o2, o3);
        let b = modelView * instanceWorld(vec3f(0.0, 0.0, 1.0), origin, size, o0, o1, o2, o3);
        let side = modelView * instanceWorld(vec3f(1.0, 0.0, 0.0), origin, size, o0, o1, o2, o3);
        let radius = length(side.xyz - a.xyz);
        let da = dot(a, frame.clipPlane0) / planeLength;
        let db = dot(b, frame.clipPlane0) / planeLength;
        let axis = b.xyz - a.xyz;
        let along = length(axis);
        let cosine = select(1.0, dot(axis / along, frame.clipPlane0.xyz / planeLength), along > 0.0);
        // How far the stick's side reaches either way of its axis, towards the plane's normal
        let reach = radius * sqrt(max(0.0, 1.0 - cosine * cosine));
        cut = min(da, db) - reach < 0.0 && max(da, db) + reach > 0.0;
        out.a = a.xyz;
        out.b = b.xyz;
        out.radius = radius;
    } else {
        // The unit sphere, through the instance's frame and size, into eye space: a ball, or an ellipsoid
        let centre = modelView * vec4f(origin, 1.0);
        let mv3 = mat3x3f(modelView[0].xyz, modelView[1].xyz, modelView[2].xyz);
        let o3 = mat3x3f(o0.xyz, o1.xyz, o2.xyz);
        let toEye = mv3 * o3 * mat3x3f(vec3f(size.x, 0.0, 0.0), vec3f(0.0, size.y, 0.0), vec3f(0.0, 0.0, size.z));
        // How far it reaches along the plane's normal (its support), either side of its centre
        let reach = length(transpose(toEye) * (frame.clipPlane0.xyz / planeLength));
        cut = abs(dot(centre, frame.clipPlane0) / planeLength) < reach;
        out.a = centre.xyz;
        out.radius = reach;
        let toUnit = transpose(inverse3(toEye));
        out.toUnit0 = toUnit[0];
        out.toUnit1 = toUnit[1];
        out.toUnit2 = toUnit[2];
    }
    if (!cut || frame.params.w < 0.5) {
        out.position = vec4f(2.0, 2.0, 2.0, 1.0);
        return out;
    }
    let eye = modelView * instanceWorld(position, origin, size, o0, o1, o2, o3);
    out.position = frame.projection * eye;
    out.eye = eye.xyz;
    // Lit with its residue, as the scene's shader lights it
    let run = draw.instances.x >= 0 && i32(instance) >= draw.instances.x && i32(instance) < draw.instances.y;
    // A symmetry copy in its grey, as the scene's shader draws it
    let base = select(colour.rgb, draw.copyColour.rgb, draw.params.z > 0.5);
    let lit = select(base, mix(base, vec3f(1.0), 0.5 * f32(draw.instances.z) / 1000.0), run);
    out.colour = vec4f(lit, 1.0);
    return out;
}

struct CapFragment {
    @location(0) colour: vec4f,
    @builtin(frag_depth) depth: f32,
};

// Where along the line (o + t d, d a unit vector; t either side of o) it is inside the solid, [x, y]; x >= y for nowhere
fn capSpan(in: CapOut, o: vec3f, d: vec3f) -> vec2f {
    if (!capCylinder) {
        // In the ball's own space, the unit sphere: |o' + t d'| = 1
        let rel = o - in.a;
        let oc = vec3f(dot(in.toUnit0, rel), dot(in.toUnit1, rel), dot(in.toUnit2, rel));
        let dc = vec3f(dot(in.toUnit0, d), dot(in.toUnit1, d), dot(in.toUnit2, d));
        let a = dot(dc, dc);
        let b = dot(oc, dc);
        let disc = b * b - a * (dot(oc, oc) - 1.0);
        if (disc < 0.0) { return vec2f(1.0, -1.0); }
        let s = sqrt(disc);
        return vec2f((-b - s) / a, (-b + s) / a);
    }
    // The capped cylinder from a to b
    let ba = in.b - in.a;
    let oc = o - in.a;
    let baba = dot(ba, ba);
    let bard = dot(ba, d);
    let baoc = dot(ba, oc);
    let k2 = baba - bard * bard;
    let k1 = baba * dot(oc, d) - baoc * bard;
    let k0 = baba * dot(oc, oc) - baoc * baoc - in.radius * in.radius * baba;
    var t1 = -1e30;
    var t2 = 1e30;
    if (abs(k2) < 1e-6 * baba) {
        // Along the axis: inside the round, or not at all
        if (k0 > 0.0) { return vec2f(1.0, -1.0); }
    } else {
        let h = k1 * k1 - k2 * k0;
        if (h < 0.0) { return vec2f(1.0, -1.0); }
        let s = sqrt(h);
        t1 = (-k1 - s) / k2;
        t2 = (-k1 + s) / k2;
    }
    // Between its two ends
    if (abs(bard) < 1e-9) {
        if (baoc < 0.0 || baoc > baba) { return vec2f(1.0, -1.0); }
    } else {
        let s0 = -baoc / bard;
        let s1 = (baba - baoc) / bard;
        t1 = max(t1, min(s0, s1));
        t2 = min(t2, max(s0, s1));
    }
    return vec2f(t1, t2);
}

// The cap's depth at this pixel, or -1 where there is no cap
fn capDepth(in: CapOut) -> f32 {
    // The pixel's ray: from the eye, or straight in, for an orthographic view (its projection's w row is 0 0 0 1). Taken
    // from this fragment's own point on it, beside the solid, not from the eye: from the eye, hundreds of Å away, the
    // solid's equation lost a stick's or a ball's radius to rounding, and caps came and went pixel by pixel as noise.
    let perspective = frame.projection[3].w < 0.5;
    let o = in.eye;
    let d = select(vec3f(0.0, 0.0, -1.0), normalize(in.eye), perspective);
    let span = capSpan(in, o, d);
    if (span.x >= span.y) { return -1.0; }
    let front = o + span.x * d;
    let back = o + span.y * d;
    // Cap only where the front is cut away and the back is not
    if (dot(vec4f(front, 1.0), frame.clipPlane0) >= 0.0 || dot(vec4f(back, 1.0), frame.clipPlane0) < 0.0) { return -1.0; }
    let t = -(dot(o, frame.clipPlane0.xyz) + frame.clipPlane0.w) / dot(d, frame.clipPlane0.xyz);
    if (capOctant) {
        let rel = o + t * d - in.a;
        let p = vec3f(dot(in.toUnit0, rel), dot(in.toUnit1, rel), dot(in.toUnit2, rel));
        if (p.x > 0.0 && p.y > 0.0 && p.z < 0.0) { return -1.0; }
    }
    let clip = frame.projection * vec4f(o + t * d, 1.0);
    return clamp(clip.z / clip.w, 0.0, 1.0);
}

@fragment
fn fs_clip_cap(in: CapOut) -> CapFragment {
    let depth = capDepth(in);
    if (depth < 0.0) { discard; }
    var out: CapFragment;
    out.colour = in.colour;
    out.depth = depth;
    return out;
}

// The cap as part of the hover's (or the selection's) outline mask (hoverOutline.ts): a cut ball or stick counts as solid
// there, so the outline neither rings a hole where the cap is nor what is inside. A touch nearer than the cap the scene
// drew, so as not to lose to it by rounding.
@fragment
fn fs_clip_cap_mask(in: CapOut) -> CapFragment {
    let depth = capDepth(in);
    if (depth < 0.0) { discard; }
    var out: CapFragment;
    out.colour = vec4f(1.0);
    out.depth = max(depth - 1e-5, 0.0);
    return out;
}

// A run of instances as the outline's mask (hoverOutline.ts, with its fs_mask), placed by its Draw block's model: where the
// run is drawn - the original, a drag, or the symmetry copy the hover is on (symmetryHover.ts)
struct OutlineRunOut {
    @builtin(position) position: vec4f,
    @location(0) eye: vec4f,
};

@vertex
fn vs_outline_run_mask(@location(0) position: vec3f, @location(1) origin: vec3f, @location(2) size: vec3f,
                       @location(3) o0: vec4f, @location(4) o1: vec4f, @location(5) o2: vec4f, @location(6) o3: vec4f) -> OutlineRunOut {
    var out: OutlineRunOut;
    out.eye = frame.view * draw.model * instanceWorld(position, origin, size, o0, o1, o2, o3);
    out.position = frame.projection * out.eye;
    return out;
}

// The hover's (or the selection's) part of a mesh as the outline's mask (hoverOutline.ts): where its share passes a
// half, the edge there antialiased over a pixel by the share's slope, as WebGL's MESH_MASK_FS
@fragment
fn fs_outline_mesh_mask(in: VOut) -> @location(0) vec4f {
    let w = in.highlight;
    let slope = fwidth(w);
    let a = select(step(0.5, w), clamp((w - 0.5) / slope + 0.5, 0.0, 1.0), slope > 0.0);
    if (a <= 0.0) { discard; }
    return vec4f(a);
}

// The g-buffer (effectPasses.ts): the surface's normal in eye space, w = 1 where anything is drawn.
// Depth is the depth attachment's. Facing as the mesh says, as WebGL's g-buffer has it, so a back
// face's normal points away from the viewer.
@fragment
fn fs_gbuffer(in: VOut) -> @location(0) vec4f {
    return vec4f(normalize((frame.view * vec4f(in.normal, 0.0)).xyz), 1.0);
}

// Textured meshes: a sub-buffer with a BufferMaterial (textureRegistry.ts) and a texture
// coordinate per vertex, as triangle-fragment-shader.js draws them - the base colour multiplied
// into the vertex colour, a tangent-space normal map, and a metallic-roughness map that reshapes
// the highlight. Separate entry points and pipelines, so that the untextured meshes - nearly
// everything - go through fs_main exactly as before.
struct Material {
    flags: vec4f,        // 1 where there is a base colour, a normal map, a metallic-roughness map
    factors: vec4f,      // normal scale, metallic factor, roughness factor
};

@group(2) @binding(7) var<uniform> material: Material;
@group(2) @binding(8) var materialSampler: sampler;
@group(2) @binding(9) var baseColourMap: texture_2d<f32>;
@group(2) @binding(10) var normalMap: texture_2d<f32>;
@group(2) @binding(11) var metallicRoughnessMap: texture_2d<f32>;

struct TexturedOut {
    @builtin(position) position: vec4f,
    @location(0) colour: vec4f,
    @location(1) normal: vec3f,
    @location(2) eyeDistance: f32,
    @location(3) uv: vec2f,
    // Where the vertex is, in the frame the normal is in, for the normal map's tangent frame.
    @location(4) world: vec3f,
    @location(5) shadowPos: vec4f,
    @location(6) highlight: f32,
};

fn textured(world: vec4f, normal: vec3f, colour: vec4f, uv: vec2f) -> TexturedOut {
    let v = finish(world, normal, colour);
    var out: TexturedOut;
    out.position = v.position;
    out.colour = v.colour;
    out.normal = v.normal;
    out.eyeDistance = v.eyeDistance;
    out.uv = uv;
    out.world = (draw.model * world).xyz;
    out.shadowPos = v.shadowPos;
    out.highlight = v.highlight;
    return out;
}

@vertex
fn vs_mesh_vertex_colour_textured(@location(0) position: vec3f, @location(1) normal: vec3f,
                                  @location(2) colour: vec4f, @location(9) uv: vec2f) -> TexturedOut {
    return textured(vec4f(position, 1.0), normal, colour, uv);
}

@vertex
fn vs_mesh_uniform_colour_textured(@location(0) position: vec3f, @location(1) normal: vec3f,
                                   @location(9) uv: vec2f) -> TexturedOut {
    return textured(vec4f(position, 1.0), normal, draw.colour, uv);
}

@vertex
fn vs_instanced_attribute_colour_textured(@location(0) position: vec3f, @location(1) normal: vec3f,
                                          @location(2) colour: vec4f,
                                          @location(3) origin: vec3f, @location(4) size: vec3f,
                                          @location(5) o0: vec4f, @location(6) o1: vec4f,
                                          @location(7) o2: vec4f, @location(8) o3: vec4f,
                                          @location(9) uv: vec2f,
                                          @builtin(instance_index) instance: u32, @builtin(vertex_index) vertex: u32) -> TexturedOut {
    var out = textured(instanceWorld(position, origin, size, o0, o1, o2, o3), instanceNormal(normal, size, o0, o1, o2), colour, uv);
    out.highlight = instanceHighlight(instance, vertex);
    return out;
}

@vertex
fn vs_instanced_uniform_colour_textured(@location(0) position: vec3f, @location(1) normal: vec3f,
                                        @location(3) origin: vec3f, @location(4) size: vec3f,
                                        @location(5) o0: vec4f, @location(6) o1: vec4f,
                                        @location(7) o2: vec4f, @location(8) o3: vec4f,
                                        @location(9) uv: vec2f,
                                        @builtin(instance_index) instance: u32, @builtin(vertex_index) vertex: u32) -> TexturedOut {
    var out = textured(instanceWorld(position, origin, size, o0, o1, o2, o3), instanceNormal(normal, size, o0, o1, o2), draw.colour, uv);
    out.highlight = instanceHighlight(instance, vertex);
    return out;
}

// metalReflection in triangle-fragment-shader.js: what a metal shows in place of diffuse light, a
// reflection of a plain studio, bright towards the light, blurred towards the normal's view of
// the light as the metal gets rougher.
fn metalReflection(N: vec3f, E: vec3f, L: vec3f, roughness: f32) -> f32 {
    let Rv = reflect(-E, N);
    let t = mix(dot(Rv, L), dot(N, L), roughness);
    let w = 0.25 + 0.75 * roughness;
    return mix(0.2, 1.0, smoothstep(-w, w, t));
}

// lit, with what a metallic-roughness map changes: the highlight's exponent and colour, and the
// diffuse light traded for a metal's reflection.
fn litSurface(base: vec4f, n: vec3f, shininess: f32, specularTint: vec4f, metallic: f32, roughness: f32, occ: f32, shadow: f32) -> vec4f {
    let L = frame.lightDir.xyz;
    let E = frame.eyeDir.xyz;
    let R = normalize(-reflect(L, n));
    let diffuse = frame.diffuse * (max(dot(n, L), 0.0) * (1.0 - metallic) + metallic * metalReflection(n, E, L, roughness));
    let specular = specularTint * frame.specular * pow(max(dot(R, E), 0.0), shininess);
    // BANDING TEST 3 (temporary): N.L as contour stripes, 20 per unit.
    if (frame.fog.y > 0.5) { return vec4f(vec3f(step(0.5, fract(dot(n, normalize(L)) * 20.0))), 1.0); }
    return shaded((1.5 * base * ambientLight() + 1.2 * base * diffuse) * occ, specular, terminatorShadow(shadow, n));
}

// The normal map's normal, as mappedNormal in triangle-fragment-shader.js: the directions in
// which u and v increase along the surface, solved for from the screen-space derivatives of
// position and coordinate (so independent of which way the screen's y runs - WebGPU's is down,
// WebGL's up), made perpendicular to the interpolated normal; glTF's +Y is up the image, minus v.
fn mappedNormal(N: vec3f, sampled: vec3f, dp1: vec3f, dp2: vec3f, duv1: vec2f, duv2: vec2f) -> vec3f {
    let m = vec3f((sampled.xy * 2.0 - 1.0) * material.factors.x, sampled.z * 2.0 - 1.0);
    let det = duv1.x * duv2.y - duv1.y * duv2.x;
    var t = dp1 * duv2.y - dp2 * duv1.y;
    var b = dp2 * duv1.x - dp1 * duv2.x;
    t -= N * dot(N, t);
    b -= N * dot(N, b);
    if (abs(det) < 1e-20 || dot(t, t) < 1e-20 || dot(b, b) < 1e-20) { return N; }
    let handed = select(1.0, -1.0, det < 0.0);
    return normalize(handed * (normalize(t) * m.x - normalize(b) * m.y) + N * m.z);
}

fn texturedColour(in: TexturedOut, frontFacing: bool) -> vec4f {
    // Everything that takes derivatives first, while control flow is still uniform. A map the
    // material does not have is a 1 x 1 stand-in, so sampling it costs next to nothing.
    let baseSample = textureSample(baseColourMap, materialSampler, in.uv);
    let normalSample = textureSample(normalMap, materialSampler, in.uv).xyz;
    let mrSample = textureSample(metallicRoughnessMap, materialSampler, in.uv);
    let dp1 = dpdx(in.world);
    let dp2 = dpdy(in.world);
    let duv1 = dpdx(in.uv);
    let duv2 = dpdy(in.uv);

    var colour = in.colour;
    if (material.flags.x > 0.5) { colour = vec4f(colour.rgb * baseSample.rgb, colour.a); }
    var n = normalize(in.normal);
    if (material.flags.y > 0.5) { n = mappedNormal(n, normalSample, dp1, dp2, duv1, duv2); }
    var shininess = frame.params.z;
    var specularTint = vec4f(1.0);
    var metallic = 0.0;
    var roughness = 1.0;
    if (material.flags.z > 0.5) {
        roughness = clamp(mrSample.g * material.factors.z, 0.05, 1.0);
        metallic = clamp(mrSample.b * material.factors.y, 0.0, 1.0);
        let r2 = roughness * roughness;
        shininess = clamp((2.0 / (r2 * r2) - 2.0) / 4.0, 1.0, 1024.0);
        specularTint = vec4f(mix(vec3f(1.0), colour.rgb, metallic) * (1.0 - roughness), 1.0);
    }
    // Back faces flat in their (textured) colour, as fs_main. The shadow from the geometric normal,
    // not the normal map's: it is the shape the map was rendered from.
    let shadow = meshShadow(in.shadowPos, in.normal);
    let occ = occlusionAt(in.position);
    let surface = select(colour * backShade(shadow),
        litSurface(colour, n, shininess, specularTint, metallic, roughness, occ, shadow), frontFacing);
    // n, not in.normal: where there is a normal map the shell follows the mapped normal, as
    // triangle-fragment-shader.js does - it takes the alpha from norm, after mappedNormal has had
    // it. A bumped surface should thicken along the bumps.
    return pencilled(
        withHighlight(
            fogged(surface * edgeAt(in.position),
                   viewDependentAlpha(faded(in.colour.a), n), in.eyeDistance),
            in.highlight),
        in.position, in.position.z, n, occ);
}

@fragment
fn fs_textured(in: TexturedOut, @builtin(front_facing) frontFacing: bool) -> @location(0) vec4f {
    return texturedColour(in, frontFacing);
}

@fragment
fn fs_textured_peel(in: TexturedOut, @builtin(front_facing) frontFacing: bool) -> @location(0) vec4f {
    let colour = texturedColour(in, frontFacing);
    if (!peelKeep(in.position, in.position.z)) { discard; }
    return colour;
}

// Smooth surfaces shaded per pixel from their field (smoothSurface/surfaceField.ts): each fragment's
// normal is the field's B-spline gradient where the fragment is, in the mesh's own frame, turned by
// the copy's operator as finish() turns vertex normals. Everything else as fs_main. The vertex normal
// stays the fallback, where the gradient vanishes (deep inside or far out, never on the surface).
@group(2) @binding(16) var<uniform> fieldGrid: FieldGrid;
@group(2) @binding(17) var<storage, read> fieldValues: array<f32>;
${FIELD_GRADIENT_WGSL}
// And coloured per pixel from its atoms, when they are attached (fieldGrid.binDims.w).
@group(2) @binding(18) var<storage, read> colourAtoms: array<vec4f>;
@group(2) @binding(19) var<storage, read> atomColours: array<vec4f>;
@group(2) @binding(20) var<storage, read> colourBinStart: array<u32>;
@group(2) @binding(21) var<storage, read> colourBinMembers: array<u32>;
${ATOM_COLOUR_WGSL}

struct FieldOut {
    // Invariant, as VOut's: the hover overlay draws the mesh again with vs_hover_overlay.
    @builtin(position) @invariant position: vec4f,
    @location(0) colour: vec4f,
    @location(1) normal: vec3f,
    @location(2) eyeDistance: f32,
    // Where the fragment is in the mesh's own frame - the field's.
    @location(3) local: vec3f,
    @location(5) shadowPos: vec4f,
    @location(6) highlight: f32,
};

fn fielded(position: vec3f, normal: vec3f, colour: vec4f) -> FieldOut {
    let v = finish(vec4f(position, 1.0), normal, colour);
    var out: FieldOut;
    out.position = v.position;
    out.colour = v.colour;
    out.normal = v.normal;
    out.eyeDistance = v.eyeDistance;
    out.local = position;
    out.shadowPos = v.shadowPos;
    out.highlight = v.highlight;
    return out;
}

@vertex
fn vs_mesh_vertex_colour_field(@location(0) position: vec3f, @location(1) normal: vec3f,
                               @location(2) colour: vec4f) -> FieldOut {
    return fielded(position, normal, colour);
}

@vertex
fn vs_mesh_uniform_colour_field(@location(0) position: vec3f, @location(1) normal: vec3f) -> FieldOut {
    return fielded(position, normal, draw.colour);
}

fn fieldNormal(in: FieldOut) -> vec3f {
    let g = fieldGradient(in.local);
    let len = length(g);
    if (len < 1e-12) { return in.normal; }
    return (draw.model * vec4f(g / len, 0.0)).xyz;
}

// The fragment's own colour from the atoms, where it has them - not for a grey symmetry copy, which
// is coloured as a whole (finish). The alpha stays the vertex colour's: the representation's opacity
// is written there (setNonCustomOpacity), never into the atoms' colours.
fn fieldBase(in: FieldOut) -> vec4f {
    if (draw.params.z > 0.5) { return in.colour; }
    return vec4f(atomColourAt(in.local, in.colour).rgb, in.colour.a);
}

// The shadow with the field's normal rather than the triangle's, both where it is looked up and the
// plane its bias follows: the lookup a texel and a half out along the normal from this fragment, as
// finish() does from the vertices; the receiver plane the smooth surface's tangent plane, as
// shadowAtNormal gives a sphere its own. From the triangle's plane, each facet's slope to the
// light set its own bias, and at a grazing angle neighbouring facets' slopes differ enough that
// whole triangles fell in and out of shadow.
//
// And a bias in Å, not the scene's (frame.shadowSmooth: shadowPlane.ts).
fn fieldShadow(in: FieldOut, n: vec3f) -> f32 {
    if (frame.effects.z < 0.5) { return 1.0; }
    let world = draw.model * vec4f(in.local, 1.0);
    let perUnit = length(vec3f(frame.shadowMatrix[0].x, frame.shadowMatrix[1].x, frame.shadowMatrix[2].x));
    let along = select(vec3f(0.0), n * (1.5 * frame.shadowParams.x / perUnit), perUnit > 0.0);
    return shadowAtNormalBiased(frame.shadowMatrix * (world + vec4f(along, 0.0)), n, frame.shadowSmooth.x);
}

fn fieldColour(in: FieldOut, frontFacing: bool) -> vec4f {
    return fieldColourOf(in, fieldBase(in), frontFacing, in.highlight);
}

// A surface shaded per pixel, in colour base: its own (fieldColour), or the hover's orange. With
// the hover highlight h (withHighlight) and the pencil's strokes on it.
fn fieldColourOf(in: FieldOut, base: vec4f, frontFacing: bool, h: f32) -> vec4f {
    let n = normalize(fieldNormal(in));
    let shadow = fieldShadow(in, n);
    let occ = occlusionAt(in.position);
    let colour = select(base * backShade(shadow), lit(base, n, occ, shadow), frontFacing);
    // Denser at the edge as a mesh is (meshColour), along the field's normal.
    return pencilled(
        withHighlight(fogged(colour * edgeAt(in.position), viewDependentAlpha(faded(base.a), n), in.eyeDistance), h),
        in.position, in.position.z, n, occ);
}

@fragment
fn fs_field(in: FieldOut, @builtin(front_facing) frontFacing: bool) -> @location(0) vec4f {
    return fieldColour(in, frontFacing);
}

// Unlike fs_main_peel, the peel test first: nothing in fieldColour takes derivatives (its shadow
// plane is the field normal's, its lookups are explicit-level), so a fragment that is not in this
// layer - most of them, in every layer - is thrown away before its normal and colour are worked out,
// not after.
@fragment
fn fs_field_peel(in: FieldOut, @builtin(front_facing) frontFacing: bool) -> @location(0) vec4f {
    if (!peelKeep(in.position, in.position.z)) { discard; }
    return fieldColour(in, frontFacing);
}

// The hover overlay (vs_hover_overlay) on a surface shaded per pixel from its field: lit as the surface
// under it is, by the field's normal at each pixel rather than the vertices' across the triangle - so
// the orange shows no triangles the surface does not. And, where the surface is coloured per pixel from
// its atoms, each pixel as opaque as the hovered residue's own share of it (atomShareAt, by the colour
// blend's weights, so the hover's edge is the colour's), not the vertices' shares blended across the
// triangle - which stepped along the triangles. The vertices' shares still decide where that is needed:
// none at any corner, nothing lit; all of all three, all of it.
@group(2) @binding(22) var<storage, read> atomOwnerCodes: array<u32>;
${ATOM_SHARE_WGSL}

@vertex
fn vs_hover_overlay_field(@location(0) position: vec3f, @location(1) normal: vec3f,
                          @builtin(vertex_index) vertex: u32) -> FieldOut {
    var out = fielded(position, normal, hover.colour);
    out.highlight = hoverWeight(u32(i32(vertex) + draw.highlight.w));
    return out;
}

@fragment
fn fs_hover_overlay_field(in: FieldOut, @builtin(front_facing) frontFacing: bool) -> @location(0) vec4f {
    var h = in.highlight;
    if (h <= 0.0) { discard; }
    if (hover.pixelShare != 0u && hover.whole == 0u && h < 0.999) {
        let share = atomShareAt(in.local, hover.point, hover.mask);
        if (share >= 0.0) { h = share; }
        if (h <= 0.0) { discard; }
    }
    return fieldColourOf(in, in.colour, frontFacing, min(h, 1.0));
}

// The depth pre-pass (previewRenderer.ts, Prepass): depth alone, its colour writes masked off.
@fragment
fn fs_depth_only() -> @location(0) vec4f {
    return vec4f(0.0);
}

// The g-buffer with the same normals the picture is lit with, so ambient occlusion and edges agree.
@fragment
fn fs_field_gbuffer(in: FieldOut) -> @location(0) vec4f {
    return vec4f(normalize((frame.view * vec4f(fieldNormal(in), 0.0)).xyz), 1.0);
}

// Thick lines, drawn from a mesh's own vertex buffers and a list of its edges as pairs of vertex
// indices (a GPU map contour's): each line is a quad facing the viewer, two triangles, six
// vertices, so a draw of 6 vertices per line needs no index or vertex buffers. Positions and
// normals are packed vec3s, as for the vertex buffers.
@group(2) @binding(0) var<storage, read> linePositions: array<f32>;
@group(2) @binding(1) var<storage, read> lineNormals: array<f32>;
@group(2) @binding(2) var<storage, read> lineEnds: array<u32>;

// The six corners in the order linesToThickLinesWithIndices draws them (its indices 0, 2, 1, 3,
// 4, 5): which end of the edge, and which side of it.
const LINE_CORNER_END = array<u32, 6>(0u, 1u, 0u, 0u, 1u, 1u);
const LINE_CORNER_SIDE = array<f32, 6>(1.0, -1.0, -1.0, 1.0, 1.0, -1.0);

fn thickLine(vertex: u32) -> VOut {
    let line = vertex / 6u;
    let corner = vertex - 6u * line;
    let a = lineEnds[2u * line];
    let b = lineEnds[2u * line + 1u];
    let atB = LINE_CORNER_END[corner] == 1u;
    let i = select(a, b, atB);
    let pa = vec3f(linePositions[3u * a], linePositions[3u * a + 1u], linePositions[3u * a + 2u]);
    let pb = vec3f(linePositions[3u * b], linePositions[3u * b + 1u], linePositions[3u * b + 2u]);
    let p = select(pa, pb, atB);
    // Across the line and across the line of sight, in model space (eyeDir is WebGL's screenZ). A
    // degenerate line - (0, 0), one with an end beyond the room - has no across, and draws nothing.
    let across = cross(pb - pa, frame.eyeDir.xyz);
    let len = length(across);
    let offset = select(vec3f(0.0), across / len, len > 1e-20) * (draw.params.y * LINE_CORNER_SIDE[corner]);
    // Lit lines are lit as if they faced the viewer, whichever way the surface faces.
    var n = vec3f(lineNormals[3u * i], lineNormals[3u * i + 1u], lineNormals[3u * i + 2u]);
    if (dot(n, frame.eyeDir.xyz) < 0.0) { n = -n; }
    var out = finish(vec4f(p + offset, 1.0), n, draw.colour);
    // Fog by the line's own depth, not the offset corner's, as WebGL does.
    let eye = frame.view * (draw.model * vec4f(p, 1.0));
    out.eyeDistance = abs(eye.z / eye.w);
    return out;
}

@vertex
fn vs_thick_line(@builtin(vertex_index) vertex: u32) -> VOut {
    return thickLine(vertex);
}

// Thick lines from a DisplayBuffer's LINES or NORMALLINES: a quad per segment, six vertices,
// between the vertices an index pair names (or consecutive vertices, given indices 0 1 2 3 ...).
// The same quads as above, built as linesToThickLines builds them on the CPU for WebGL.
@group(2) @binding(3) var<storage, read> segPositions: array<f32>;
@group(2) @binding(4) var<storage, read> segNormals: array<f32>;
@group(2) @binding(5) var<storage, read> segColours: array<f32>;
@group(2) @binding(6) var<storage, read> segments: array<u32>;

fn segPosition(i: u32) -> vec3f { return vec3f(segPositions[3u * i], segPositions[3u * i + 1u], segPositions[3u * i + 2u]); }
fn segColour(i: u32) -> vec4f { return vec4f(segColours[4u * i], segColours[4u * i + 1u], segColours[4u * i + 2u], segColours[4u * i + 3u]); }

fn segmentCorner(vertex: u32, lit: bool) -> VOut {
    let s = vertex / 6u;
    let corner = vertex - 6u * s;
    let a = segments[2u * s];
    let b = segments[2u * s + 1u];
    let i = select(a, b, LINE_CORNER_END[corner] == 1u);
    let p = segPosition(i);
    let along = segPosition(b) - segPosition(a);
    // Across the line of sight as the segment's own frame sees it - turned with a drag, as
    // drawTransformMatrixInteractivePMV turns screenZ - so it is as wide wherever it is moved.
    let eyeLocal = (transpose(draw.model) * vec4f(frame.eyeDir.xyz, 0.0)).xyz;
    let across = cross(along, eyeLocal);
    let len = length(across);
    let offset = select(vec3f(0.0), across / len, len > 1e-20) * (draw.params.y * LINE_CORNER_SIDE[corner]);
    var n = vec3f(0.0, 0.0, 1.0);
    if (lit) {
        n = vec3f(segNormals[3u * i], segNormals[3u * i + 1u], segNormals[3u * i + 2u]);
        if (dot(n, eyeLocal) < 0.0) { n = -n; }
    }
    // linesToThickLinesWithIndices colours a segment by its first vertex; linesToThickLines
    // colours each end its own.
    let mode = draw.params.w;
    let colour = select(select(segColour(a), segColour(i), mode > 0.5), draw.colour, mode > 1.5);
    var out = finish(vec4f(p + offset, 1.0), n, colour);
    let eye = frame.view * (draw.model * vec4f(p, 1.0));
    out.eyeDistance = abs(eye.z / eye.w);
    return out;
}

@vertex
fn vs_segment(@builtin(vertex_index) vertex: u32) -> VOut {
    return segmentCorner(vertex, false);
}

@vertex
fn vs_lit_segment(@builtin(vertex_index) vertex: u32) -> VOut {
    return segmentCorner(vertex, true);
}

@fragment
fn fs_line(in: VOut) -> @location(0) vec4f {
    return pencilledLine(fogged(in.colour, faded(in.colour.a), in.eyeDistance), in.position);
}

@fragment
fn fs_line_peel(in: VOut) -> @location(0) vec4f {
    if (!peelKeep(in.position, in.position.z)) { discard; }
    return pencilledLine(fogged(in.colour, faded(in.colour.a), in.eyeDistance), in.position);
}

// Lit lines are drawn with the triangle shader in WebGL, so occlusion and edges darken them too.
fn litLineColour(in: VOut) -> vec4f {
    // Not shadowed: WebGL never tells the lines program about shadows. They do cast them.
    //
    // Edge-dense too, because in WebGL lit lines are drawn by the triangle program and so share
    // its uniform - see the note above litLineColour's WebGL counterpart. Plain lines are not:
    // they have their own fragment shader there, which knows nothing about this.
    return pencilledLine(
        fogged(lit(in.colour, in.normal, occlusionAt(in.position), 1.0) * edgeAt(in.position),
               viewDependentAlpha(faded(in.colour.a), in.normal), in.eyeDistance),
        in.position);
}

@fragment
fn fs_lit_line(in: VOut) -> @location(0) vec4f {
    return litLineColour(in);
}

@fragment
fn fs_lit_line_peel(in: VOut) -> @location(0) vec4f {
    let colour = litLineColour(in);
    if (!peelKeep(in.position, in.position.z)) { discard; }
    return colour;
}

// Perfect spheres: impostors. Each sphere is a square of side 2r centred on it, facing the
// viewer, drawn as two triangles from the per-instance origin, size and colour alone. The
// fragment shader cuts the disc out of it and gives each pixel the depth and normal of the
// sphere's front surface there.
struct SphereOut {
    @builtin(position) position: vec4f,
    @location(0) colour: vec4f,
    // Where on the square, -1 to 1 each way: x right, y up.
    @location(1) quad: vec2f,
    // The square's point in eye space, at the depth of the sphere's centre.
    @location(2) eye: vec4f,
    @location(3) @interpolate(flat) radius: f32,
    // The centre, in model space (placed), for where the surface is in the shadow map.
    @location(4) @interpolate(flat) centre: vec3f,
};

const SPHERE_CORNERS = array<vec2f, 6>(
    vec2f(-1.0, -1.0), vec2f(1.0, -1.0), vec2f(1.0, 1.0),
    vec2f(-1.0, -1.0), vec2f(1.0, 1.0), vec2f(-1.0, 1.0));

@vertex
fn vs_sphere(@builtin(vertex_index) vertex: u32, @location(0) origin: vec3f, @location(1) size: vec3f,
             @location(2) colour: vec4f) -> SphereOut {
    let corner = SPHERE_CORNERS[vertex];
    // As twodshapes-vertex-shader.js: its unit-radius quad, scaled by sqrt(2) * size, has corners
    // size along the screen's axes; drawCore turns them to face the screen.
    let r = select(size.x, draw.params.y, draw.params.y > 0.0);
    let centre = (draw.model * vec4f(origin, 1.0)).xyz;
    let world = vec4f(centre + r * (corner.x * frame.rightDir.xyz + corner.y * frame.upDir.xyz), 1.0);
    var out: SphereOut;
    out.eye = frame.view * world;
    out.position = frame.projection * out.eye;
    // A grey symmetry copy keeps its own alpha: see-through where the original is
    out.colour = select(colour, vec4f(draw.copyColour.rgb, colour.a), draw.params.z > 0.5);
    out.quad = corner;
    out.radius = r;
    out.centre = centre;
    return out;
}

struct SphereFragment {
    @location(0) colour: vec4f,
    @builtin(frag_depth) depth: f32,
};

fn sphereFragment(in: SphereOut) -> SphereFragment {
    let x = in.quad.x;
    let y = in.quad.y;
    let zz = 1.0 - x * x - y * y;
    // The same edge as WebGL's: a little inside the true silhouette.
    if (zz <= 0.06) { discard; }
    // The back plane is tested at the square, so a sphere beyond it goes whole, not sliced.
    if (dot(in.eye, frame.clipPlane1) < 0.0) { discard; }
    let capped = frame.params.w > 0.5;
    // So is the front plane, without clip caps.
    if (!capped && dot(in.eye, frame.clipPlane0) < 0.0) { discard; }
    let z = sqrt(zz);

    var out: SphereFragment;
    // The front surface's depth: the square's point brought forward by z r, in eye space.
    var surface = in.eye;
    surface.z += z * in.radius;
    let clip = frame.projection * surface;
    out.depth = clip.z / clip.w;

    // perfect-sphere-fragment-shader.js lights in eye space, with the light direction as given
    // and the normal (x, y, z); here both are in model space, which gives the same products.
    // Its specular term is not the triangles': pow(N.L), not a reflection.
    let n = x * frame.rightDir.xyz + y * frame.upDir.xyz + z * frame.eyeDir.xyz;
    let nl = max(dot(n, frame.lightDir.xyz), 0.0);
    let base = in.colour;
    let occ = occlusionAt(in.position);
    // Shadowed at the surface point itself, where WebGL looks up the square's point: the same away
    // from the sphere's own edge, and it does not shadow itself.
    let shadow = shadowAtNormal(frame.shadowMatrix * vec4f(in.centre + in.radius * n, 1.0), n);
    let lit = shaded((1.5 * base * ambientLight() + 1.2 * base * (frame.diffuse * nl)) * occ, frame.specular * pow(nl, frame.params.z), shadow);
    let eyeDistance = abs(in.eye.z / in.eye.w);
    out.colour = pencilled(fogged(lit * edgeAt(in.position), faded(base.a), eyeDistance), in.position, out.depth, n, occ);

    // Clip caps, as perfect-sphere-fragment-shader.js fakes them: where the front surface is
    // beyond the front plane, the sphere shows its flat, unlit colour, as if cut there; where the
    // back surface is too, so that the whole chord is beyond it, nothing. The cap is the plane's
    // whole cut through the sphere and meets the lit surface where front = 0.
    if (capped) {
        let front = dot(surface, frame.clipPlane0);
        var backPlane = frame.clipPlane0;
        backPlane.w += z * in.radius;
        let back = dot(in.eye, backPlane);
        if (front < 0.0) { out.colour = pencilled(fogged(base, faded(base.a), eyeDistance), in.position, out.depth, n, occ); }
        if (back < 0.0) { discard; }
    }
    return out;
}

@fragment
fn fs_sphere(in: SphereOut) -> SphereFragment {
    return sphereFragment(in);
}

// Peeled at the depth the sphere gives itself, not the square's.
@fragment
fn fs_sphere_peel(in: SphereOut) -> SphereFragment {
    let out = sphereFragment(in);
    if (!peelKeep(in.position, out.depth)) { discard; }
    return out;
}

// A sphere in the shadow map: the light's camera is the frame's, so the square faces the light and
// this is the surface the light sees. WebGL's shadow pass draws the square flat, at the centre.
@fragment
fn fs_sphere_shadow(in: SphereOut) -> @builtin(frag_depth) f32 {
    let x = in.quad.x;
    let y = in.quad.y;
    let zz = 1.0 - x * x - y * y;
    if (zz <= 0.06) { discard; }
    var surface = in.eye;
    surface.z += sqrt(zz) * in.radius;
    let clip = frame.projection * surface;
    return clip.z / clip.w;
}

struct SphereGBuffer {
    @location(0) normal: vec4f,
    @builtin(frag_depth) depth: f32,
};

// A sphere in the g-buffer, as perfect-sphere-gbuffer-fragment-shader.js: the same cut and depth,
// both clip planes tested at the square (no caps), and the eye-space normal (x, y, z).
@fragment
fn fs_sphere_gbuffer(in: SphereOut) -> SphereGBuffer {
    let x = in.quad.x;
    let y = in.quad.y;
    let zz = 1.0 - x * x - y * y;
    if (zz <= 0.06) { discard; }
    if (dot(in.eye, frame.clipPlane1) < 0.0 || dot(in.eye, frame.clipPlane0) < 0.0) { discard; }
    let z = sqrt(zz);
    var surface = in.eye;
    surface.z += z * in.radius;
    let clip = frame.projection * surface;
    var out: SphereGBuffer;
    out.depth = clip.z / clip.w;
    out.normal = vec4f(x, y, z, 1.0);
    return out;
}
`;

/**
 * Text: labels from the WebGL renderer's glyph atlases (TextCanvasTexture), one quad per label,
 * facing the screen and a fixed number of pixels big, as text-vertex-shader.js draws them. Each
 * atlas is a texture at group 1 with its pixel zoom; the labels are instances.
 */
export const TEXT_WGSL = FRAME_WGSL + /* wgsl */ `
struct Text {
    params: vec4f,       // pixel zoom (zoom x atlas height / image height), unused x3
};

@group(1) @binding(0) var<uniform> text: Text;
@group(1) @binding(1) var atlas: texture_2d<f32>;
@group(1) @binding(2) var atlasSampler: sampler;

struct TextOut {
    @builtin(position) position: vec4f,
    @location(0) uv: vec2f,
    @location(1) eye: vec4f,
};

// The quad as TextCanvasTexture builds it: corners (0,0) (1,0) (1,1) (0,1), indices 0 1 2 0 2 3,
// and the atlas row 0 at the top, so the quad's bottom samples the label's bottom.
const TEXT_CORNERS = array<vec2f, 6>(vec2f(0.0, 0.0), vec2f(1.0, 0.0), vec2f(1.0, 1.0),
                                     vec2f(0.0, 0.0), vec2f(1.0, 1.0), vec2f(0.0, 1.0));

@vertex
fn vs_text(@builtin(vertex_index) vertex: u32, @location(0) offset: vec3f, @location(1) size: vec3f,
           @location(2) texOffsets: vec4f, @location(3) screenOffset: vec4f) -> TextOut {
    let corner = TEXT_CORNERS[vertex];
    // size.z: how much of the width lies left of the point (0: its left edge there, 0.5: centred).
    var textOffset = size * vec3f(corner, 0.0) - vec3f(size.z * size.x, 0.0, 0.0);
    // Placed beside a world-space vector rather than at the point: across it on the screen.
    if (screenOffset.w != 0.0) {
        let toClip = frame.projection * frame.view;
        let originClip = toClip * vec4f(offset, 1.0);
        let targetClip = toClip * vec4f(offset + screenOffset.xyz, 1.0);
        let screenDir = targetClip.xy / targetClip.w - originClip.xy / originClip.w;
        let perpendicular = select(vec2f(1.0, 0.0), normalize(vec2f(-screenDir.y, screenDir.x)), length(screenDir) > 0.0001);
        let halfExtent = 0.5 * (abs(perpendicular.x) * size.x + abs(perpendicular.y) * size.y);
        textOffset = size * (vec3f(corner, 0.0) - vec3f(0.5, 0.5, 0.0));
        // The gap in model units (Å), zooming with the atoms; the half-extent in screen terms, as the text.
        // A negative gap puts the label on the other side, as far off.
        let away = sign(screenOffset.w) * (abs(screenOffset.w) / text.params.x + halfExtent);
        textOffset = vec3f(textOffset.xy + perpendicular * away, textOffset.z);
    }
    // uMVINVMatrix (the inverse view rotation) times the offset: screen axes in model space.
    let p = text.params.x * textOffset;
    let world = vec4f(offset + p.x * frame.rightDir.xyz + p.y * frame.upDir.xyz + p.z * frame.eyeDir.xyz, 1.0);
    var out: TextOut;
    out.eye = frame.view * world;
    out.position = frame.projection * out.eye;
    out.uv = vec2f(texOffsets.x + corner.x * texOffsets.y, texOffsets.z + (1.0 - corner.y) * texOffsets.w);
    return out;
}

@fragment
fn fs_text(in: TextOut) -> @location(0) vec4f {
    // Sampled first: textureSample needs uniform control flow, which a discard ahead of it breaks.
    let colour = textureSample(atlas, atlasSampler, in.uv);
    if (dot(in.eye, frame.clipPlane0) < 0.0 || dot(in.eye, frame.clipPlane1) < 0.0) { discard; }
    return colour;
}
`;

/**
 * Line overlays drawn in a frame of their own (the FPS meter, the on-screen measuring lines):
 * segments as vertex pairs with a colour per vertex, made thick across `screenZ` as
 * thick-lines-vertex-shader.js does, and put on screen by one matrix, over everything.
 */
export const OVERLAY_LINES_WGSL = /* wgsl */ `
struct Overlay {
    clip: mat4x4f,       // the overlay's whole transform, to WebGPU clip space
    screenZ: vec4f,      // the direction lines are widened across, in the overlay's space
    params: vec4f,       // half width, unused x3
};

@group(1) @binding(0) var<uniform> overlay: Overlay;
@group(1) @binding(1) var<storage, read> overlayPositions: array<f32>;
@group(1) @binding(2) var<storage, read> overlayColours: array<f32>;

struct OverlayOut {
    @builtin(position) position: vec4f,
    @location(0) colour: vec4f,
};

// As LINE_CORNER_END and LINE_CORNER_SIDE in PREVIEW_WGSL.
const OVERLAY_CORNER_END = array<u32, 6>(0u, 1u, 0u, 0u, 1u, 1u);
const OVERLAY_CORNER_SIDE = array<f32, 6>(1.0, -1.0, -1.0, 1.0, 1.0, -1.0);

fn overlayPosition(i: u32) -> vec3f {
    return vec3f(overlayPositions[3u * i], overlayPositions[3u * i + 1u], overlayPositions[3u * i + 2u]);
}

@vertex
fn vs_overlay_line(@builtin(vertex_index) vertex: u32) -> OverlayOut {
    let s = vertex / 6u;
    let corner = vertex - 6u * s;
    let i = 2u * s + OVERLAY_CORNER_END[corner];
    let along = overlayPosition(2u * s + 1u) - overlayPosition(2u * s);
    let across = cross(along, overlay.screenZ.xyz);
    let len = length(across);
    let offset = select(vec3f(0.0), across / len, len > 1e-20) * (overlay.params.x * OVERLAY_CORNER_SIDE[corner]);
    var out: OverlayOut;
    out.position = overlay.clip * vec4f(overlayPosition(i) + offset, 1.0);
    // linesToThickLines colours each end its own.
    out.colour = vec4f(overlayColours[4u * i], overlayColours[4u * i + 1u], overlayColours[4u * i + 2u], overlayColours[4u * i + 3u]);
    return out;
}

@fragment
fn fs_overlay_line(in: OverlayOut) -> @location(0) vec4f {
    return in.colour;
}
`;

/**
 * Textured shapes (TexturedShape: a plane of values from Coot, coloured through a ramp), as
 * triangle-texture-vertex-shader.js and triangle-texture-fragment-shader.js draw them: a
 * rectangle x_size by y_size at z, in world coordinates; each pixel's value, nearest texel, picks
 * the nearest colour of the ramp; fogged.
 */
export const TEXTURED_WGSL = FRAME_WGSL + /* wgsl */ `
struct Shape {
    size: vec4f,         // x_size, y_size, z_position, unused
};

@group(1) @binding(0) var<uniform> shape: Shape;
@group(1) @binding(1) var shapeValues: texture_2d<f32>;
@group(1) @binding(2) var shapeRamp: texture_2d<f32>;

struct ShapeOut {
    @builtin(position) position: vec4f,
    @location(0) uv: vec2f,
    @location(1) eye: vec4f,
};

// TexturedShape's two triangles: (0,0) (x,0) (x,y), (0,0) (x,y) (0,y), texture coordinates alike.
const SHAPE_CORNERS = array<vec2f, 6>(vec2f(0.0, 0.0), vec2f(1.0, 0.0), vec2f(1.0, 1.0),
                                      vec2f(0.0, 0.0), vec2f(1.0, 1.0), vec2f(0.0, 1.0));

@vertex
fn vs_shape(@builtin(vertex_index) vertex: u32) -> ShapeOut {
    let corner = SHAPE_CORNERS[vertex];
    var out: ShapeOut;
    out.eye = frame.view * vec4f(corner.x * shape.size.x, corner.y * shape.size.y, shape.size.z, 1.0);
    out.position = frame.projection * out.eye;
    out.uv = corner;
    return out;
}

@fragment
fn fs_shape(in: ShapeOut) -> @location(0) vec4f {
    if (dot(in.eye, frame.clipPlane0) < 0.0 || dot(in.eye, frame.clipPlane1) < 0.0) { discard; }
    // NEAREST sampling, clamped to the edge, done by hand: 32-bit float textures need not filter.
    let size = vec2i(textureDimensions(shapeValues));
    let texel = clamp(vec2i(floor(in.uv * vec2f(size))), vec2i(0), size - 1);
    let value = textureLoad(shapeValues, texel, 0).x;
    let rampSize = i32(textureDimensions(shapeRamp).x);
    let colour = textureLoad(shapeRamp, vec2i(clamp(i32(floor(value * f32(rampSize))), 0, rampSize - 1), 0), 0);
    let fogStart = frame.params.x;
    let fogEnd = frame.params.y;
    let fogFactor = 1.0 - clamp((fogEnd - abs(in.eye.z / in.eye.w)) / (fogEnd - fogStart), 0.0, 1.0);
    // Faded rather than fogged in a transparent snapshot, as fogged() does; blended, so straight.
    if (frame.fog.x > 0.5) { return vec4f(colour.rgb, colour.a * (1.0 - fogFactor)); }
    return mix(colour, frame.fogColour, fogFactor);
}
`;
