/**
 * Cube-map skyboxes: one image holding the six faces of a cube in a cross, drawn behind the scene
 * as the sky seen in each direction. The sky turns with the view (as if the camera orbited the
 * molecule inside it) and does not move with zoom or translation: it is infinitely far away.
 *
 * The image is kept as it is, cross and all, and sampled in the shader: the direction picks a face
 * and a point on it, which is turned into a coordinate in the cross (crossTexCoord here, and the
 * same in WGSL and GLSL). That keeps one orientation convention for both renderers, with no
 * per-API cube-map face conventions in the way. Sampled at level 0 (no mipmaps), so there is no
 * seam where the face changes.
 *
 * Layouts: a horizontal cross, 4 x 3 faces -
 *
 *            [+Y]
 *      [-X]  [-Z]  [+X]  [+Z]
 *            [-Y]
 *
 * - and a vertical cross, 3 x 4, the same but with +Z (the back) below -Y, upside down.
 *
 * The middle face of the cross is the one seen when looking down -Z with +Y up (Moorhen's
 * eye-space view with no rotation), so with an unrotated view the cross reads as it is drawn.
 */
import { quatToMat4, quat4Inverse } from './quatToMat4.js';

export type SkyboxLayout = "horizontal-cross" | "vertical-cross";

export interface Skybox {
    /** Where it came from (the file name), for the UI. */
    name: string;
    image: ImageBitmap;
    width: number;
    height: number;
    layout: SkyboxLayout;
    /** Changes whenever the image does, so renderers know to upload it again. */
    revision: number;
}

/** The longest side a skybox image is kept at: within every WebGL2 and WebGPU device's limits. */
export const MAX_SKYBOX_TEXELS = 4096;
/** Vertical field of view of the sky, in degrees, whatever the scene's own projection. */
export const DEFAULT_SKYBOX_FIELD_OF_VIEW = 70;
export const MIN_SKYBOX_FIELD_OF_VIEW = 20;
export const MAX_SKYBOX_FIELD_OF_VIEW = 140;
/** How much surfaces reflect the sky face-on when reflections are on (Schlick's F0). */
export const DEFAULT_SKYBOX_REFLECTIVITY = 0.3;
/** Refraction through transparent surfaces (WebGPU, depth peeled): defaults. */
export const DEFAULT_REFRACTIVE_INDEX = 1.33;
export const DEFAULT_REFRACTION_THICKNESS = 1;
/** Floats in the skybox uniform block (skyboxUniforms). */
export const SKYBOX_FLOATS = 24;

let nextRevision = 1;

/** The cross an image of this size holds, or null if it is not 4:3 or 3:4. */
export function crossLayout(width: number, height: number): SkyboxLayout | null {
    if (!(width > 0 && height > 0)) return null;
    const ratio = width / height;
    if (Math.abs(ratio - 4 / 3) < 0.01) return "horizontal-cross";
    if (Math.abs(ratio - 3 / 4) < 0.01) return "vertical-cross";
    return null;
}

/** Columns and rows of faces in the cross. */
export function crossCells(layout: SkyboxLayout): [number, number] {
    return layout === "horizontal-cross" ? [4, 3] : [3, 4];
}

/** Read an image file as a skybox, scaled down if it is larger than MAX_SKYBOX_TEXELS. */
export async function loadSkybox(file: Blob, name: string): Promise<Skybox> {
    const probe = await createImageBitmap(file, { colorSpaceConversion: "none" });
    const layout = crossLayout(probe.width, probe.height);
    if (!layout) {
        const message = `${name} is ${probe.width} × ${probe.height}: a cube-map cross is 4:3 (horizontal) or 3:4 (vertical)`;
        probe.close();
        throw new Error(message);
    }
    let image = probe;
    const longest = Math.max(probe.width, probe.height);
    if (longest > MAX_SKYBOX_TEXELS) {
        const scale = MAX_SKYBOX_TEXELS / longest;
        const [columns, rows] = crossCells(layout);
        // Whole faces, so that every face is the same number of texels.
        const face = Math.floor((probe.width / columns) * scale);
        image = await createImageBitmap(probe, { resizeWidth: face * columns, resizeHeight: face * rows, resizeQuality: "high" });
        probe.close();
    }
    return { name, image, width: image.width, height: image.height, layout, revision: nextRevision++ };
}

/**
 * Where direction `d` (model space) meets the cube: which cell of the cross ([column, row]) and
 * where on that face, each of s and t from -1 to 1, t running down the image.
 */
export function crossFace(d: ArrayLike<number>, layout: SkyboxLayout): { cell: [number, number]; st: [number, number] } {
    const [x, y, z] = [d[0], d[1], d[2]];
    const ax = Math.abs(x), ay = Math.abs(y), az = Math.abs(z);
    if (ax >= ay && ax >= az) {
        return x > 0 ? { cell: [2, 1], st: [z / ax, -y / ax] } : { cell: [0, 1], st: [-z / ax, -y / ax] };
    }
    if (ay >= az) {
        return y > 0 ? { cell: [1, 0], st: [x / ay, -z / ay] } : { cell: [1, 2], st: [x / ay, z / ay] };
    }
    if (z < 0) return { cell: [1, 1], st: [x / az, -y / az] };
    return layout === "vertical-cross" ? { cell: [1, 3], st: [x / az, y / az] } : { cell: [3, 1], st: [-x / az, -y / az] };
}

/**
 * The texture coordinate (0 to 1, t down from the image's top row) that direction `d` samples:
 * kept half a texel inside its face, so that filtering never reaches the next cell of the cross
 * (or the empty corners). As crossCoord in the shaders.
 */
export function crossTexCoord(d: ArrayLike<number>, layout: SkyboxLayout, faceTexels: number): [number, number] {
    const { cell, st } = crossFace(d, layout);
    const [columns, rows] = crossCells(layout);
    const edge = 0.5 / faceTexels;
    const inFace = (v: number) => Math.min(Math.max(v * 0.5 + 0.5, edge), 1 - edge);
    return [(cell[0] + inFace(st[0])) / columns, (cell[1] + inFace(st[1])) / rows];
}

/**
 * The uniforms both renderers' sky shaders read:
 *   0-15  the view's inverse rotation (an eye-space direction to a model-space one), as
 *         frameUniforms makes it;
 *   16-19 tan of the half field of view across and up, and the whole image's size in pixels;
 *   20-23 this target's corner in the image (a snapshot tile's), and 1 for a vertical cross.
 */
export function skyboxUniforms(myQuat: ArrayLike<number>, fieldOfViewDegrees: number, layout: SkyboxLayout,
                               width: number, height: number, tile: { x: number; y: number } | null,
                               out = new Float32Array(SKYBOX_FLOATS)): Float32Array {
    out.set(quatToMat4(quat4Inverse(myQuat, [0, 0, 0, 1])), 0);
    const fov = Math.min(Math.max(fieldOfViewDegrees || DEFAULT_SKYBOX_FIELD_OF_VIEW, 1), 179);
    const t = Math.tan((fov * Math.PI) / 360);
    out.set([t * (width / Math.max(1, height)), t, width, height], 16);
    out.set([tile?.x ?? 0, tile?.y ?? 0, layout === "vertical-cross" ? 1 : 0, 0], 20);
    return out;
}
