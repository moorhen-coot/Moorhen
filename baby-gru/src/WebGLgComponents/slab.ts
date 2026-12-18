/**
 * The slab, in the renderer's terms and in the camera's.
 *
 * TWO CONVENTIONS, AND WHY THERE WERE EVER TWO
 *
 * The camera holds four offsets from the view centre: how far in front the front clip plane sits,
 * how far behind the back one does, and the same two for fog. Four numbers, one origin, one sign
 * convention.
 *
 * The renderer holds the same slab as four absolute distances measured from the eye, because that
 * is what the shaders want - `gl_fog_start` goes straight into a uniform, and the clip plane W
 * components are the planes' distances from the eye along the view axis. Those are the right values
 * *at the point of drawing* and the wrong values to keep state in, because every one of them moves
 * when the eye moves even though the slab has not.
 *
 * That is the whole reason this file exists. Translate at the boundary, keep the offsets inside.
 *
 * THE ARITHMETIC, READ OFF THE CODE IT REPLACES
 *
 *     set_clip_range(clipStart, clipEnd):
 *         gl_clipPlane0[3] = -eyeDistance - clipStart       and callers pass -clipFront
 *         gl_clipPlane1[3] =  eyeDistance + clipEnd                          clipBack
 *
 *     the fog, which was already absolute:
 *         gl_fog_start     =  eyeDistance - fogFront
 *         gl_fog_end       =  eyeDistance + fogBack
 *
 * Checked against the values MGWebGL opens with - an eye at 250, clip planes at -0.0 and 1000, fog
 * 250 to 1250 - which come back as clipFront 250, clipBack 750, fogFront 0, fogBack 1000.
 */

import type { CameraState } from "./cameraController";

/** The slab as the renderer and its shaders want it: absolute distances from the eye. */
export interface RendererSlab {
    /** gl_clipPlane0[3] - the front plane, negated, as the shader's plane equation wants it. */
    clipPlane0W: number;
    /** gl_clipPlane1[3] - the back plane. */
    clipPlane1W: number;
    /** gl_fog_start. */
    fogStart: number;
    /** gl_fog_end. */
    fogEnd: number;
}

/** Just the parts of the camera the slab depends on. */
export type SlabSource = Pick<CameraState, "eyeDistance" | "clipFront" | "clipBack" | "fogFront" | "fogBack">;

/**
 * How deep the slab is either side of the view centre, per unit of zoom.
 *
 * These two numbers are what "Reset clip and fog on zoom" means. They were written out in three
 * places - the slab policy, the store's reducer, and nothing at all in a movie, which is how a
 * movie came to freeze its slab while its zoom changed by a factor of thirty.
 */
export const FIELD_DEPTH_FRONT = 8;
export const FIELD_DEPTH_BACK = 21;

/**
 * Where Auto fog starts: this fraction of the slab's depth behind the front clip plane.
 *
 * It used to start at the front plane itself. The view centre is 8/29 of the way into the slab, so
 * whatever was being looked at had already lost more than a quarter of its colour to the fog, and
 * everything in front of it some. From a third of the way in, the front of the slab and the view
 * centre are clear and the fog only takes what is behind.
 */
export const AUTO_FOG_START = 1 / 3;

/**
 * The slab Auto clip and Auto fog choose at this zoom, as offsets from the view centre. The one
 * place that says so: the camera's slab policy, the store's reducer and a movie's "auto" keyframes
 * all ask here.
 *
 * `fogFront` is negative when the fog starts behind the view centre, which it does with the
 * depths above.
 *
 * A movie needs this because its slab policy is manual for its duration: whoever authors a
 * keyframe has to say what the slab is, and a keyframe captured from a live scene gets whatever
 * the user was looking at. A keyframe computed rather than captured - a generated tour - has no
 * such scene to read, so it asks for the slab that zoom implies.
 */
export function slabForZoom(
    zoom: number,
    fieldDepthFront: number = FIELD_DEPTH_FRONT,
    fieldDepthBack: number = FIELD_DEPTH_BACK
): Pick<CameraState, "clipFront" | "clipBack" | "fogFront" | "fogBack"> {
    const front = zoom * fieldDepthFront;
    const back = zoom * fieldDepthBack;
    return { clipFront: front, clipBack: back, fogFront: front - (front + back) * AUTO_FOG_START, fogBack: back };
}

/** What the renderer should be holding, given where the camera is. */
export function slabFromCamera(camera: SlabSource): RendererSlab {
    return {
        clipPlane0W: -camera.eyeDistance + camera.clipFront,
        clipPlane1W: camera.eyeDistance + camera.clipBack,
        fogStart: camera.eyeDistance - camera.fogFront,
        fogEnd: camera.eyeDistance + camera.fogBack,
    };
}

/**
 * The inverse, for the setters that still speak the old language.
 *
 * `set_clip_range` takes the front distance negated, which is how it has always been called - the
 * session format stores it negated too, and the two negations cancelled, which is why nobody
 * noticed. Here it is undone once, in the open.
 */
export function clipOffsets(clipStart: number, clipEnd: number): Pick<CameraState, "clipFront" | "clipBack"> {
    return { clipFront: -clipStart, clipBack: clipEnd };
}

/** The inverse for fog, which the renderer measures from the eye. */
export function fogOffsets(eyeDistance: number, fogStart: number, fogEnd: number): Pick<CameraState, "fogFront" | "fogBack"> {
    return { fogFront: eyeDistance - fogStart, fogBack: fogEnd - eyeDistance };
}

/**
 * The slab as the store keeps it (sceneSettings): clip as offsets from the view centre, fog as
 * distances from the eye. The store's copy is an echo of the camera's (MGWebGL.echoSlabToStore).
 */
export interface StoreSlab {
    clipStart: number;
    clipEnd: number;
    fogStart: number;
    fogEnd: number;
}

/** Below this, two slab values are the same: converting fog to an offset and back is not exact to the last bit. */
export const SLAB_EPSILON = 1e-9;

/** The store's slab for where the camera is. */
export function storeSlabFromCamera(camera: SlabSource): StoreSlab {
    const slab = slabFromCamera(camera);
    return { clipStart: camera.clipFront, clipEnd: camera.clipBack, fogStart: slab.fogStart, fogEnd: slab.fogEnd };
}

/** The values of `wanted` that `held` does not already agree with: what the echo needs to tell the store. */
export function slabDifference(wanted: StoreSlab, held: StoreSlab): Partial<StoreSlab> {
    const changes: Partial<StoreSlab> = {};
    for (const key of ["clipStart", "clipEnd", "fogStart", "fogEnd"] as const) {
        if (!(Math.abs(wanted[key] - held[key]) < SLAB_EPSILON)) changes[key] = wanted[key];
    }
    return changes;
}

/**
 * Whether these store values are the camera's own echo: the slab it last told the store. Then they
 * are not a request, and writing them back to the camera would be wrong.
 *
 * While the camera eases its zoom with auto clip / fog on, it re-derives its slab from the zoom
 * every time anything writes to it. The store's copy is then always one step behind, and pushing
 * it back to the camera as a manual slab made the camera re-derive and echo again, nested inside
 * the same dispatch, until React stopped at its update limit (a scene switch just after taking a
 * snapshot: tests/e2e/session-scenes.spec.ts, "save and reload").
 */
export function isEchoOf(values: Partial<StoreSlab>, echoed: StoreSlab | null): boolean {
    if (!echoed) return false;
    const keys = Object.keys(values) as (keyof StoreSlab)[];
    // Nothing is not an echo. `every` on an empty list is true, which would answer "yes, leave the
    // camera alone" to a caller that asked about no values at all - the one answer that cannot be
    // checked against anything. Both callers today pass a pair; this is so a third cannot be quietly
    // wrong.
    if (keys.length === 0) return false;
    return keys.every(key => Math.abs(values[key] - echoed[key]) < SLAB_EPSILON);
}
