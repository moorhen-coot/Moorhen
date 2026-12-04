/**
 * The sky's shaders, WGSL and GLSL: a triangle over the whole target, each pixel the sky in its
 * direction. crossCoord is crossTexCoord (skybox.ts) again; keep the three the same.
 */

/**
 * crossCoord in WGSL: the texture coordinate in a cross of the sky in direction d. Shared by the
 * sky itself and by reflections of it (previewShaders.ts).
 */
export const SKY_CROSS_WGSL = /* wgsl */ `
fn crossCoord(d: vec3f, vertical: bool, cells: vec2f, faceTexels: f32) -> vec2f {
    let a = abs(d);
    var cell: vec2f;
    var st: vec2f;
    if (a.x >= a.y && a.x >= a.z) {
        if (d.x > 0.0) { cell = vec2f(2.0, 1.0); st = vec2f(d.z, -d.y) / a.x; }
        else { cell = vec2f(0.0, 1.0); st = vec2f(-d.z, -d.y) / a.x; }
    } else if (a.y >= a.z) {
        if (d.y > 0.0) { cell = vec2f(1.0, 0.0); st = vec2f(d.x, -d.z) / a.y; }
        else { cell = vec2f(1.0, 2.0); st = vec2f(d.x, d.z) / a.y; }
    } else if (d.z < 0.0) {
        cell = vec2f(1.0, 1.0); st = vec2f(d.x, -d.y) / a.z;
    } else if (vertical) {
        cell = vec2f(1.0, 3.0); st = vec2f(d.x, d.y) / a.z;
    } else {
        cell = vec2f(3.0, 1.0); st = vec2f(-d.x, -d.y) / a.z;
    }
    let edge = 0.5 / faceTexels;
    let inFace = clamp(st * 0.5 + 0.5, vec2f(edge), vec2f(1.0 - edge));
    return (cell + inFace) / cells;
}
`;

export const SKYBOX_WGSL = /* wgsl */ `
struct Sky {
    rotation: mat4x4f,   // an eye-space direction to a model-space one (the view's inverse rotation)
    lens: vec4f,         // xy: tan of the half field of view across and up; zw: the image's size (px)
    tile: vec4f,         // xy: this target's corner in the image (px); z: 1 for a vertical cross
}
@group(1) @binding(0) var<uniform> sky: Sky;
@group(1) @binding(1) var skyImage: texture_2d<f32>;
@group(1) @binding(2) var skySampler: sampler;

@vertex
fn vs_sky(@builtin(vertex_index) index: u32) -> @builtin(position) vec4f {
    let corner = vec2f(f32((index << 1u) & 2u), f32(index & 2u));
    return vec4f(corner * 2.0 - 1.0, 0.0, 1.0);
}

${SKY_CROSS_WGSL}
@fragment
fn fs_sky(@builtin(position) position: vec4f) -> @location(0) vec4f {
    let pixel = position.xy + sky.tile.xy;
    let ndc = vec2f(2.0 * pixel.x / sky.lens.z - 1.0, 1.0 - 2.0 * pixel.y / sky.lens.w);
    let eye = normalize(vec3f(ndc * sky.lens.xy, -1.0));
    let d = (sky.rotation * vec4f(eye, 0.0)).xyz;
    let vertical = sky.tile.z > 0.5;
    let cells = select(vec2f(4.0, 3.0), vec2f(3.0, 4.0), vertical);
    let faceTexels = f32(textureDimensions(skyImage).x) / cells.x;
    let colour = textureSampleLevel(skyImage, skySampler, crossCoord(d, vertical, cells, faceTexels), 0.0);
    return vec4f(colour.rgb, 1.0);
}
`;

export const SKYBOX_GLSL_VERTEX = `#version 300 es
in vec2 aPosition;
void main() {
    gl_Position = vec4(aPosition, 0.0, 1.0);
}
`;

export const SKYBOX_GLSL_FRAGMENT = `#version 300 es
precision highp float;
uniform mat4 uRotation;
uniform vec4 uLens;      // x: tan of the half field of view up (across follows the viewport)
uniform vec4 uViewport;  // the GL viewport: x, y, width, height
uniform float uVertical;
uniform sampler2D uImage;
out vec4 fragColour;

vec2 crossCoord(vec3 d, bool vertical, vec2 cells, float faceTexels) {
    vec3 a = abs(d);
    vec2 cell;
    vec2 st;
    if (a.x >= a.y && a.x >= a.z) {
        if (d.x > 0.0) { cell = vec2(2.0, 1.0); st = vec2(d.z, -d.y) / a.x; }
        else { cell = vec2(0.0, 1.0); st = vec2(-d.z, -d.y) / a.x; }
    } else if (a.y >= a.z) {
        if (d.y > 0.0) { cell = vec2(1.0, 0.0); st = vec2(d.x, -d.z) / a.y; }
        else { cell = vec2(1.0, 2.0); st = vec2(d.x, d.z) / a.y; }
    } else if (d.z < 0.0) {
        cell = vec2(1.0, 1.0); st = vec2(d.x, -d.y) / a.z;
    } else if (vertical) {
        cell = vec2(1.0, 3.0); st = vec2(d.x, d.y) / a.z;
    } else {
        cell = vec2(3.0, 1.0); st = vec2(-d.x, -d.y) / a.z;
    }
    float edge = 0.5 / faceTexels;
    vec2 inFace = clamp(st * 0.5 + 0.5, vec2(edge), vec2(1.0 - edge));
    return (cell + inFace) / cells;
}

void main() {
    // gl_FragCoord runs up from the bottom, as normalised device coordinates do.
    vec2 ndc = 2.0 * (gl_FragCoord.xy - uViewport.xy) / uViewport.zw - 1.0;
    float aspect = uViewport.z / max(uViewport.w, 1.0);
    vec3 eye = normalize(vec3(ndc.x * uLens.y * aspect, ndc.y * uLens.y, -1.0));
    vec3 d = (uRotation * vec4(eye, 0.0)).xyz;
    bool vertical = uVertical > 0.5;
    vec2 cells = vertical ? vec2(3.0, 4.0) : vec2(4.0, 3.0);
    float faceTexels = float(textureSize(uImage, 0).x) / cells.x;
    fragColour = vec4(textureLod(uImage, crossCoord(d, vertical, cells, faceTexels), 0.0).rgb, 1.0);
}
`;
