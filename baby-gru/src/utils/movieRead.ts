/**
 * A movie document read from a file: a session's movie data, or a movie file's manifest.
 *
 * What comes out of a file is whatever was written into it - by another version of Moorhen, or by
 * hand, which the movie file's readable JSON invites. Everything downstream (the compiler, the
 * sampler, the panel) takes a MovieDocument at its word, and the compiler runs while the panel
 * renders: a keyframe whose look has no list of representations would take the panel down with it.
 * So the document is read here, once, where it comes in.
 *
 * Two rules, by what can be done about each thing:
 *
 *  - what a movie cannot do without - a keyframe's view, a segment's motion - makes the document
 *    unreadable when it is wrong. Dropping a keyframe would leave its segments leading nowhere;
 *  - what a keyframe can do without - its look, its fades, its picture - is dropped when it is
 *    wrong. A keyframe without a look keeps the look of the keyframe before it, as it always could.
 *
 * A look is read as a scene is (`fromFileEntry`): malformed parts dropped, and the fields added to
 * a representation since the file was written filled in with their defaults.
 */
import { type SceneContent, fromFileEntry } from "../store/userSceneFormat";
import type { Keyframe, Motion, Segment } from "./cameraPath";
import { DEFAULT_OUTPUT, type MovieDocument, type MovieOutputSettings } from "./movieDocument";

const isObject = (value: unknown): value is Record<string, unknown> => typeof value === "object" && value !== null && !Array.isArray(value);

const isNumber = (value: unknown): value is number => typeof value === "number" && Number.isFinite(value);

/**
 * A list of so many numbers, or null.
 *
 * Also read from an object with the indices as keys, which is what a typed array is in JSON: a
 * quaternion is a Float32Array wherever gl-matrix made it (a generated tour), and a document holding
 * one is written `{"0": 0, "1": 0, "2": 0, "3": 1}`.
 */
const readNumbers = (value: unknown, length: number): number[] | null => {
    const numbers = Array.isArray(value) ? value : isObject(value) ? Array.from({ length }, (_, index) => value[index]) : null;
    if (!numbers || numbers.length !== length || !numbers.every(isNumber)) return null;
    return Array.isArray(value) || Object.keys(value).length === length ? numbers : null;
};

const MOTION_KINDS: readonly string[] = ["move", "hold", "spin", "rock"] satisfies Motion["kind"][];

const SLAB_FIELDS = ["clipFront", "clipBack", "fogFront", "fogBack"] as const;

/** A keyframe's look, read as a scene's content is; undefined when there is nothing of a look in it */
const readLook = (value: unknown): SceneContent | undefined => {
    if (!isObject(value)) return undefined;
    const content = fromFileEntry({ ...value, id: "", name: "" }).content;
    if (!content) return undefined;
    // The camera is the keyframe's own (its quat, origin and zoom), never the look's
    const { camera: _camera, ...look } = content;
    return look;
};

/** A keyframe, or null when it has no usable view */
const readKeyframe = (value: unknown): Keyframe | null => {
    if (!isObject(value)) return null;
    const quat = readNumbers(value.quat, 4);
    const origin = readNumbers(value.origin, 3);
    if (!quat || !origin || !isNumber(value.zoom)) return null;
    if (!SLAB_FIELDS.every(field => isNumber(value[field]))) return null;

    // Fields this version does not know are kept, as a scene's unknown sections are
    const keyframe = { ...value, quat, origin } as unknown as Keyframe & Record<string, unknown>;
    if (value.opacity !== undefined) {
        if (isObject(value.opacity)) {
            keyframe.opacity = Object.fromEntries(Object.entries(value.opacity).filter(([, fade]) => isNumber(fade))) as Record<string, number>;
        } else {
            delete keyframe.opacity;
        }
    }
    if (value.scene !== undefined && !isObject(value.scene)) delete keyframe.scene;
    if (value.thumbnail !== undefined && typeof value.thumbnail !== "string") delete keyframe.thumbnail;
    if (value.lookName !== undefined && typeof value.lookName !== "string") delete keyframe.lookName;
    if (value.pause !== undefined && !isNumber(value.pause)) delete keyframe.pause;
    if (value.look !== undefined) {
        const look = readLook(value.look);
        if (look) {
            keyframe.look = look;
        } else {
            delete keyframe.look;
            // The name is the look's: without one it would name the look of the keyframe before
            delete keyframe.lookName;
        }
    }
    return keyframe;
};

const readSegment = (value: unknown): Segment | null => {
    if (!isObject(value) || !isNumber(value.seconds)) return null;
    if (!isObject(value.motion) || typeof value.motion.kind !== "string" || !MOTION_KINDS.includes(value.motion.kind)) return null;
    // The move after a spin or a rock: a number of seconds, or not there
    const { thenMove, ...segment } = value;
    return { ...segment, ...(isNumber(thenMove) && thenMove > 0 && { thenMove }) } as unknown as Segment;
};

/** The output settings, each of the three numbers at its default where the file's is not a number */
const readOutput = (value: unknown): MovieOutputSettings => {
    const output = (isObject(value) ? { ...value } : {}) as unknown as MovieOutputSettings;
    for (const field of ["fps", "width", "height"] as const) {
        if (!isNumber(output[field])) output[field] = DEFAULT_OUTPUT[field];
    }
    return output;
};

/**
 * Read a movie document from a file's JSON.
 * @returns The document, with what was malformed in its keyframes' optional parts dropped; or null
 * when it is not a movie document, or one of its keyframes or segments cannot be read.
 */
export function readMovieDocument(value: unknown): MovieDocument | null {
    if (!isObject(value) || !isObject(value.path)) return null;
    const { keyframes, segments } = value.path;
    if (!Array.isArray(keyframes) || !Array.isArray(segments)) return null;

    const readKeyframes = keyframes.map(readKeyframe);
    const readSegments = segments.map(readSegment);
    if (readKeyframes.some(keyframe => keyframe === null) || readSegments.some(segment => segment === null)) return null;

    return {
        ...value,
        name: typeof value.name === "string" ? value.name : "Untitled movie",
        path: { ...value.path, keyframes: readKeyframes, segments: readSegments },
        output: readOutput(value.output),
    } as MovieDocument;
}
