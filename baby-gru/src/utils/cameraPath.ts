/**
 * Where the camera is at a given moment in a movie.
 *
 * Pure arithmetic: no GL, no store, no React. Give it a movie and a time in seconds and it returns
 * a camera and the set of things visible. What to do with that is the renderer's problem.
 *
 * THE SHAPE OF A MOVIE
 *
 * Keyframes say where the camera is. Segments say what happens between two of them. CCP4MG's movie
 * editor puts both on one object - each checkpoint carries its view *and* the motion leading away
 * from it - which is why deleting and re-adding checkpoints there behaves badly: removing a view
 * also removes a motion, and the neighbours have to be renegotiated. Kept apart, a keyframe can be
 * deleted and the two segments either side merge into one.
 *
 * Spin and rock are motions applied around a held view rather than interpolations, so their two
 * endpoint keyframes are the same. That is what lets them compose with moves instead of being a
 * special case inside them.
 *
 * PAUSING ON A KEYFRAME
 *
 * A keyframe can say how long the movie stays on it once it is there (`pause`). That is the
 * keyframe's, not a segment's: "go there, stay two seconds, go on" is one keyframe with a pause,
 * where a `hold` segment needs the keyframe twice - a hold stays on the keyframe it leaves and the
 * movie is at the next one when it ends. The pause comes before whatever leads away from the
 * keyframe, so the first keyframe can open the movie on a still and the last can close it on one.
 *
 * TURNING THE CORNER
 *
 * Interpolating A->B and B->C as separate eased segments makes the camera stop dead at B, which
 * reads as a slideshow. Avoiding that needs the path to be continuous in velocity through B, not
 * just position, so a run of consecutive `move` segments is treated as one curve:
 *
 *   - orientation by squad - slerp between slerps, with control quaternions derived from each
 *     keyframe's neighbours. Plain slerp per segment is continuous in position and not in velocity,
 *     which is exactly the corner problem.
 *   - everything else by centripetal Catmull-Rom. The uniform variety overshoots when the direction
 *     changes sharply, swinging the camera wide of a keyframe it was supposed to pass through.
 *
 * Easing is applied at the ends of a run, not at every keyframe. A spin, a hold or a keyframe's
 * pause breaks the run, because there the camera really has stopped and should ease into and out
 * of it.
 *
 * A caveat worth knowing: time maps linearly to the curve parameter within a segment, and equal
 * steps in parameter are not quite equal steps in distance on a curve. With keyframes spaced
 * roughly evenly the difference is not visible. It would need arc-length parameterisation to be
 * exactly right, which is a lot of machinery for a wobble nobody can see.
 */

import * as quat4 from "gl-matrix/quat";
// Type only: what a look is made of is the scenes' business, this module only carries it
import type { SceneContent } from "../store/userSceneFormat";
import { slabForZoom } from "../WebGLgComponents/slab";

export type Vec3 = [number, number, number];

/**
 * How a keyframe holds its clip planes, or its fog.
 *
 *  - "set": where the keyframe's four slab fields say. A run of these is splined, like the zoom.
 *  - "auto": where the zoom puts them (slabForZoom). On the way to or from such a keyframe they
 *    follow the zoom of each frame, not a line between two values worked out at the ends: the zoom
 *    is splined, and a slab that kept to a straight line beside it would not be the auto one
 *    anywhere but on the keyframes.
 *  - "off": not clipping, or not fogging. Its fields are where the planes wait: far enough out to
 *    do nothing (movieCompile, withOpenSlab), so that they slide in from there, and out to there.
 *
 * Between two keyframes that are not both "set", the planes go straight from the one's to the
 * other's as the move does. No spline through an "off": its planes are an order of magnitude
 * farther out than any other's, and a curve through one overshoots on the far side of the next.
 */
export type SlabMode = "set" | "auto" | "off";

/** Where the camera is, and how solid the things it looks at are. */
export interface Keyframe {
    /** View orientation, as the renderer's myQuat. */
    quat: quat4.quat;
    origin: Vec3;
    zoom: number;
    /**
     * The slab, as offsets from the view centre, matching CameraState.
     *
     * These were called clipStart/clipEnd/fogStart/fogEnd, which were the renderer's names for
     * absolute distances from the eye. They have always held offsets here; the names simply lied,
     * and a reader who believed them would place a movie's fog hundreds of angstroms adrift.
     */
    clipFront: number;
    clipBack: number;
    fogFront: number;
    fogBack: number;
    /**
     * How the clip planes, and the fog, are held at this keyframe (see SlabMode). Absent: "set".
     *
     * Not saved with a movie: movieCompile works it out from the keyframe's look, where the modes
     * are (Auto clip, Auto fog, and clipping or fog turned off).
     */
    slabMode?: { clip?: SlabMode; fog?: SlabMode };
    /**
     * How solid each object is at this keyframe, by unique id, from 0 to 1.
     *
     * Interpolated, which is what makes a fade possible - and once it is, visibility has no
     * separate existence: hidden is opacity 0, shown is 1, and an object that appears halfway
     * through is one that goes from 0 to 1. A boolean alongside this would only be a second way to
     * say the same thing, and they could disagree.
     *
     * An id missing from a keyframe is not animated by it rather than hidden by it, so a movie
     * that only moves the camera - a tour with no opacity map at all - leaves the scene's own
     * opacities alone. The authoring side keeps keyframes complete, adding new objects to earlier
     * keyframes at 0; this rule is what makes a hand-written movie behave sensibly anyway.
     */
    opacity?: Record<string, number>;
    /**
     * The rest of the scene at this keyframe, interpolated between keyframes like everything else.
     *
     * QUANTITIES LIVE HERE; MODES LIVE ON THE MOVIE
     *
     * A light's position and a background colour are quantities: halfway between two of them means
     * something, so they belong on a keyframe. Whether shadows are on is a mode - there is no
     * halfway between on and off - so it belongs to the movie as a whole, set once and applied
     * throughout. SSAO and edge detection go with it: their parameters are quantities, but they
     * describe a feature that is either running or not, and animating one while the other switches
     * is more confusion than anyone asked for.
     *
     * Blur splits along that line rather than against it. Whether the off-screen buffers are used
     * at all is the movie's; how deep and how wide the blur is are the keyframe's.
     */
    scene?: SceneKeyframe;
    /**
     * A small picture of this shot, as a data URL.
     *
     * Not camera path arithmetic, and it sits here anyway. The alternative - a parallel list of
     * images beside the keyframes - has to be kept in step by hand through every add, delete and
     * reorder, and the first time it slips the panel shows one shot and goes to another. Carried
     * on the keyframe it is simply part of the thing it depends on.
     *
     * Optional throughout: a hand-written movie has none, an older file has none, and a keyframe
     * whose picture could not be taken has none. Nothing but the panel reads it, and the panel
     * falls back to the numbers.
     */
    thumbnail?: string;
    /**
     * A whole look for this keyframe: a copy of what a snapshot shows (its representations, scene
     * settings, maps, vectors, annotations), without its camera, which is in the fields above.
     *
     * A copy and not the snapshot's id, so deleting the snapshot does not take the keyframe's look
     * with it. A keyframe without one keeps the look of the keyframe before it; a movie in which
     * no keyframe has one plays over the scene shown, as movies always did.
     *
     * Nothing here reads it: movieCompile turns the looks into the opacities and quantities this
     * module interpolates, and into what the player switches when a keyframe is reached.
     */
    look?: SceneContent;
    /** The name of the snapshot the look was copied from, for the panel. */
    lookName?: string;
    /**
     * Seconds the movie stays on this keyframe once it is there, before the segment that leads
     * away from it (or before the movie ends, on the last). Absent or zero: it does not stay.
     *
     * The camera arrives at rest and leaves from rest, as it does around a hold. Read through
     * keyframePause, which is what makes a value that is not a positive number mean no pause.
     */
    pause?: number;
}

/** A colour or a position, as the store holds them. */
export type Vec4 = [number, number, number, number];

/**
 * The scene's quantities at a keyframe. Every field optional, and absent means not animated.
 *
 * That is the same rule as opacity, and for the same reason: a movie that only moves the camera
 * must leave the scene it is shown in alone, not assert a lighting rig it never chose. A keyframe
 * captured from a live scene fills all of these in; one written by hand or generated need not.
 */
export interface SceneKeyframe {
    backgroundColor?: Vec4;
    lightPosition?: Vec4;
    ambient?: Vec4;
    diffuse?: Vec4;
    specular?: Vec4;
    specularPower?: number;
    /**
     * Depth of field: where the focal plane sits.
     *
     * The radius is not here, though it is just as much a quantity. Setting it calls
     * makeBlurBuffers, which reallocates the blur framebuffers - cheap for a slider someone drags
     * now and then, ruinous sixty times a second. It lives in the movie's settings instead, and
     * the half that carries the expression anyway is this one: what is in focus, not how soft the
     * rest is.
     */
    blurDepth?: number;
}

/** What happens between one keyframe and the next. */
export type Motion =
    /** Interpolate from one keyframe to the next. */
    | { kind: "move" }
    /** Stay where you are. */
    | { kind: "hold" }
    /** Whole turns about an axis, ending where it began. */
    | { kind: "spin"; turns?: number; axis?: "x" | "y" | "z" }
    /**
     * Swing out by `degrees` one way, the same the other, and back - `cycles` times over the
     * segment, however long the segment is.
     *
     * A whole number of swings, not a rate. It used to be a rate: a period in seconds, which meant
     * the rock ended wherever its last part-swing had got to. Three seconds against a two second
     * period is one and a half swings, and the only reason that landed back on the held view was
     * that a half swing happens to end in the middle; two and a half seconds would have ended
     * twenty degrees away from the keyframe, and the movie would have jumped there. Counting
     * swings instead means a rock always finishes where it started, and nobody has to think about
     * periods to get that.
     *
     * @param periodSeconds  the old rate, still read so that a movie written before this plays.
     *                       Converted to the nearest whole number of swings, which is what it
     *                       would have been if the author had been able to say so.
     */
    | { kind: "rock"; degrees?: number; cycles?: number; periodSeconds?: number; axis?: "x" | "y" | "z" };

export interface Segment {
    seconds: number;
    motion: Motion;
    /**
     * After a spin or a rock: seconds of a move from there to the next keyframe. Absent or zero,
     * the movie cuts to the next keyframe when the spin is done, as it always did - which is what
     * a movie made before this does. The panel gives a spin or a rock one when it is chosen: going
     * on is what is expected, and cutting is the choice.
     *
     * "Spin here, and then go there" used to take the keyframe twice - once to spin on, and a copy
     * to move from. This is that copy, made by the sampler instead of by the author (`unfolded`):
     * what the movie does is the same, and there is one keyframe fewer to keep in step. Read
     * through `followingMove`, which is what makes it mean nothing on any other motion, or under
     * the last keyframe, where there is nowhere to move to.
     */
    thenMove?: number;
}

export interface Movie {
    keyframes: Keyframe[];
    /** One per gap between keyframes, so there is always one fewer than there are keyframes. */
    segments: Segment[];
}

export interface MovieSample {
    quat: quat4.quat;
    origin: Vec3;
    zoom: number;
    /** Offsets from the view centre, as in Keyframe. */
    clipFront: number;
    clipBack: number;
    fogFront: number;
    fogBack: number;
    /** Only the objects this movie animates; anything absent is left as the scene has it. */
    opacity: Record<string, number>;
    /** Only the scene quantities this movie animates; likewise. */
    scene: SceneKeyframe;
    /**
     * The keyframe whose discrete state is in force: the last one reached.
     *
     * What cannot be interpolated - a mode, a list of annotations - changes on arriving at a
     * keyframe, not on the way to it. A move reports its destination only once it is there; a
     * hold, a spin or a rock stays on the keyframe it started at, as its opacities do; a pause is
     * on its own keyframe.
     */
    keyframe: number;
    /**
     * The keyframe a move is under way to, while it is under way: absent on a keyframe (paused on
     * it, at the very start of the move that leaves it, or arrived), and through a hold, a spin or
     * a rock, which stay on the keyframe they started at.
     *
     * What `keyframe` has and this one does not goes on leaving, rather than staying to the end of
     * a move towards a keyframe that does not show it (movieCompile.lookLeaving); what this one adds
     * comes on arriving, as `keyframe` says.
     */
    towards?: number;
}

const SPIN_DEFAULTS = { turns: 1, axis: "y" as const };
const ROCK_DEFAULTS = { degrees: 20, cycles: 1, axis: "y" as const };

/**
 * How many whole swings a rock makes, from whatever the segment says.
 *
 * Whole, and at least one, because that is what makes a rock end on the held view: the sine is
 * zero at every multiple of a full turn and nowhere else that matters. A fractional count would
 * put the camera somewhere out on the swing when the next segment began, which is the jump this
 * replaced.
 */
const rockCycles = (motion: { cycles?: number; periodSeconds?: number }, seconds: number): number => {
    const asked = motion.cycles
        // An older movie's rate, read as the number of swings it was trying to describe.
        ?? (motion.periodSeconds && motion.periodSeconds > 0 ? seconds / motion.periodSeconds : undefined)
        ?? ROCK_DEFAULTS.cycles;
    return Number.isFinite(asked) ? Math.max(1, Math.round(asked)) : ROCK_DEFAULTS.cycles;
};

/**
 * How much of a rock is spent getting into and out of the swing.
 *
 * An eighth at each end, so three quarters of it runs at an even rate. Small on purpose: this is
 * the whole difference between a rock that sets off and one that dithers.
 */
const ROCK_RAMP = 0.125;

/**
 * A clock that starts and stops smoothly but runs evenly in between.
 *
 * `easeInOut` is wrong for a rock, and it took a movie to see why. It has no even stretch at all -
 * it is slowest at both ends and fastest in the middle, always - so it does not merely soften the
 * entry, it redistributes the whole segment. A rock's three legs should take a quarter, a half and
 * a quarter of the time: twenty degrees out, forty across, twenty back, all at one speed. Eased
 * that way they take about a third each, so the middle sweep has to cover twice the angle in the
 * same time while the two outer legs crawl. Measured off an exported movie, the middle third of a
 * rock carried twice the motion of the outer thirds and twice the peak speed. The crawl at the
 * start is what reads as a wiggle before the swing gets going.
 *
 * So: ramp the rate up over the first `ramp` of the segment, hold it, ramp it down over the last.
 * The ends still arrive at rest - the rate is zero there - and everything between them keeps the
 * rhythm the motion is supposed to have. A spin has no rhythm to protect and keeps `easeInOut`.
 *
 * The returned value is a fraction of the way through the swing, not of the way through time, and
 * it reaches exactly 1: the area under the rate profile is what divides out, so a rock still ends
 * on a whole number of swings and therefore on its own keyframe.
 */
export const rampedClock = (u: number, ramp = ROCK_RAMP): number => {
    const t = Math.min(1, Math.max(0, u));
    const r = Math.min(0.5, Math.max(0, ramp));
    // No ramp at all is an even rate throughout, which is the honest answer rather than a
    // division by zero.
    if (r === 0) return t;
    // The area under one smoothstep ramp is half its width, so the whole profile covers 1 - r.
    const total = 1 - r;
    // Travelled during a ramp of width r, at distance x through it: the integral of smoothstep.
    const ramped = (x: number) => r * (x * x * x - (x * x * x * x) / 2);
    if (t <= r) return ramped(t / r) / total;
    if (t >= 1 - r) return (total - ramped((1 - t) / r)) / total;
    return (r / 2 + (t - r)) / total;
};

/** Catmull-Rom's exponent: 0 uniform, 0.5 centripetal, 1 chordal. */
const CENTRIPETAL = 0.5;

/**
 * How long the movie stays on a keyframe made from a snapshot, in seconds, until it is told
 * otherwise.
 *
 * A snapshot is a picture someone composed, to be looked at: the movie stops on it. And what only
 * one keyframe shows - a label, an arrow - comes on arriving at it and goes on leaving it, so a
 * keyframe passed through without stopping never shows it. A keyframe taken from the screen has no
 * pause until it is given one: it is as likely a point on the way as a place to stop.
 */
export const SNAPSHOT_KEYFRAME_PAUSE = 2;

/** How long a keyframe is paused on, in seconds: its `pause` if that is a positive number, else 0. */
export const keyframePause = (keyframe: Pick<Keyframe, "pause"> | undefined): number => {
    const pause = keyframe?.pause;
    return typeof pause === "number" && Number.isFinite(pause) && pause > 0 ? pause : 0;
};

/** A keyframe paused on for so long: the field is left out for no pause, so documents stay as they were. */
export const withPause = (keyframe: Keyframe, seconds: number): Keyframe => {
    const { pause: _pause, ...rest } = keyframe;
    const wanted = keyframePause({ pause: seconds });
    return wanted > 0 ? { ...rest, pause: wanted } : rest;
};

/** Whether a motion turns the view about where it is held, and ends where it began: what a move can follow */
export const turnsOnTheSpot = (motion: Motion): boolean => motion.kind === "spin" || motion.kind === "rock";

/**
 * The seconds of the move that follows a segment's spin or rock (`Segment.thenMove`), or 0 for none.
 * @param movie - The movie the segment is in.
 * @param index - The segment, which leaves the keyframe of the same index.
 */
export const followingMove = (movie: Movie, index: number): number => {
    const segment = movie.segments[index];
    if (!segment || !turnsOnTheSpot(segment.motion) || index + 1 >= movie.keyframes.length) return 0;
    return typeof segment.thenMove === "number" && segment.thenMove > 0 ? segment.thenMove : 0;
};

/** A movie with its following moves written out, and for each of its keyframes the one of the movie it stands for */
type Unfolded = { movie: Movie; original: number[] };

const unfoldedMovies = new WeakMap<Movie, Unfolded | null>();

/**
 * The movie with each spin or rock that a move follows written out as it would be authored by
 * hand: the spin, a copy of its keyframe, and a move from the copy to the next keyframe. Null for a
 * movie that has none, which is sampled as it is.
 *
 * The copy has no pause (the keyframe's was before the spin), and is a keyframe like any other to
 * the sampler: the move from it joins the moves after it in one run, eases away from rest, and
 * blends the opacities and the quantities on the way. Kept per movie - a movie is not written to,
 * and is sampled once a frame.
 */
const unfolded = (movie: Movie): Unfolded | null => {
    if (unfoldedMovies.has(movie)) return unfoldedMovies.get(movie);
    let result: Unfolded | null = null;
    if (movie.segments.some((_, index) => followingMove(movie, index) > 0)) {
        const keyframes: Keyframe[] = [];
        const segments: Segment[] = [];
        const original: number[] = [];
        movie.keyframes.forEach((keyframe, index) => {
            keyframes.push(keyframe);
            original.push(index);
            const segment = movie.segments[index];
            if (!segment) return;
            const { thenMove: _thenMove, ...turning } = segment;
            segments.push(turning);
            const seconds = followingMove(movie, index);
            if (seconds === 0) return;
            const { pause: _pause, ...copy } = keyframe;
            keyframes.push(copy);
            original.push(index);
            segments.push({ seconds, motion: { kind: "move" } });
        });
        result = { movie: { keyframes, segments }, original };
    }
    unfoldedMovies.set(movie, result);
    return result;
};

/** The movie's length: its segments, the moves that follow their spins and rocks, and the pauses on its keyframes. */
export const movieDuration = (movie: Movie): number =>
    movie.segments.reduce((total, segment, index) => total + Math.max(0, segment.seconds) + followingMove(movie, index), 0)
    + movie.keyframes.reduce((total, keyframe) => total + keyframePause(keyframe), 0);

/**
 * Smooth start and stop.
 *
 * The classic smoothstep: zero slope at both ends, so the camera neither jerks into motion nor
 * stops dead.
 */
export const easeInOut = (u: number): number => {
    const t = Math.min(1, Math.max(0, u));
    return t * t * (3 - 2 * t);
};

const axisVector = (axis: "x" | "y" | "z"): Vec3 =>
    axis === "x" ? [1, 0, 0] : axis === "z" ? [0, 0, 1] : [0, 1, 0];

/** The keyframe's orientation with an extra turn about an axis, as spin and rock both need. */
const rotatedBy = (base: quat4.quat, degrees: number, axis: "x" | "y" | "z"): quat4.quat => {
    const turn = quat4.create();
    quat4.setAxisAngle(turn, axisVector(axis), (degrees * Math.PI) / 180);
    const out = quat4.create();
    quat4.multiply(out, base, turn);
    return out;
};

/**
 * A phantom neighbour just beyond the end of a run.
 *
 * The spline needs a value on each side of the segment to find its tangent. At the ends of a run
 * there is nothing there, and repeating the endpoint does not work: two knots at the same value
 * give a zero-length interval and the formula collapses. Reflecting the other neighbour through
 * the endpoint - the usual "natural" end condition - keeps the knots apart and makes the curve
 * leave the end in the direction it was already going.
 */
const reflect = (at: number, away: number): number => 2 * at - away;

/**
 * One scalar of a centripetal Catmull-Rom spline.
 */
const catmullRom = (before: number, from: number, to: number, after: number, t: number): number => {
    // Knot spacing from the distances between values rather than assuming they are even; this is
    // what stops a sharp change of direction overshooting. A floor keeps coincident values - a
    // field that does not change across a segment - from producing a zero-length interval.
    const knot = (previous: number, a: number, b: number) =>
        previous + Math.max(1e-6, Math.pow(Math.abs(b - a), CENTRIPETAL));

    const t0 = 0;
    const t1 = knot(t0, before, from);
    const t2 = knot(t1, from, to);
    const t3 = knot(t2, to, after);
    if (!(t2 > t1)) return from;

    const at = t1 + t * (t2 - t1);
    const a1 = ((t1 - at) * before + (at - t0) * from) / (t1 - t0 || 1);
    const a2 = ((t2 - at) * from + (at - t1) * to) / (t2 - t1 || 1);
    const a3 = ((t3 - at) * to + (at - t2) * after) / (t3 - t2 || 1);
    const b1 = ((t2 - at) * a1 + (at - t0) * a2) / (t2 - t0 || 1);
    const b2 = ((t3 - at) * a2 + (at - t1) * a3) / (t3 - t1 || 1);
    return ((t2 - at) * b1 + (at - t1) * b2) / (t2 - t1 || 1);
};

/**
 * Shoemake's intermediate control quaternion for squad.
 *
 * It points the curve so that it arrives at `current` travelling in a direction that suits both
 * neighbours, which is what makes the orientation carry its velocity through an interior keyframe
 * instead of stopping there.
 */
const controlQuat = (before: quat4.quat, current: quat4.quat, after: quat4.quat): quat4.quat => {
    const inverse = quat4.create();
    quat4.invert(inverse, current);

    const toPrevious = quat4.create();
    quat4.multiply(toPrevious, inverse, before);
    quat4.ln(toPrevious, toPrevious);

    const toNext = quat4.create();
    quat4.multiply(toNext, inverse, after);
    quat4.ln(toNext, toNext);

    const sum = quat4.create();
    quat4.add(sum, toPrevious, toNext);
    quat4.scale(sum, sum, -0.25);
    quat4.exp(sum, sum);

    const control = quat4.create();
    quat4.multiply(control, current, sum);
    quat4.normalize(control, control);
    return control;
};

/**
 * The orientation one step further on, continuing the turn from `from` to `to`.
 *
 * The quaternion counterpart of reflecting a scalar: it supplies the phantom neighbour squad needs
 * at the end of a run, so the orientation leaves the last keyframe still turning the way it was
 * rather than being pulled back towards where it came from.
 */
const extrapolateQuat = (from: quat4.quat, to: quat4.quat): quat4.quat => {
    const inverse = quat4.create();
    quat4.invert(inverse, from);
    const delta = quat4.create();
    quat4.multiply(delta, inverse, to);
    const out = quat4.create();
    quat4.multiply(out, to, delta);
    quat4.normalize(out, out);
    return out;
};

/**
 * Which keyframes belong to the same uninterrupted run of moves.
 *
 * Returns, for a move segment, the index of the first and last keyframe of its run. A run's
 * interior keyframes are passed through; its ends are where the camera actually starts and stops,
 * and so where easing belongs.
 */
const runContaining = (movie: Movie, segmentIndex: number): { first: number; last: number } => {
    // Segment i leaves keyframe i: the keyframe between segments i - 1 and i is keyframe i, and a
    // pause on it ends the run there as a hold would
    const passedThrough = (keyframeIndex: number) => keyframePause(movie.keyframes[keyframeIndex]) === 0;
    let first = segmentIndex;
    while (first > 0 && movie.segments[first - 1]?.motion.kind === "move" && passedThrough(first)) first--;
    let last = segmentIndex;
    while (last + 1 < movie.segments.length && movie.segments[last + 1]?.motion.kind === "move" && passedThrough(last + 1)) last++;
    return { first, last: last + 1 };
};

/**
 * What covers a time: a keyframe's pause (`pausedOn`), or a segment and how far through it we are.
 *
 * The movie runs pause 0, segment 0, pause 1, segment 1 and so on: each keyframe's pause comes
 * before the segment that leaves it. A time past the end is the end: the last keyframe's pause if
 * it has one and no motion follows it, otherwise the end of the last segment.
 */
const locate = (movie: Movie, seconds: number): { index: number; u: number; pausedOn: number | null } => {
    if (movie.segments.length === 0) return { index: -1, u: 0, pausedOn: null };
    let remaining = Math.max(0, seconds);
    for (let index = 0; index < movie.keyframes.length; index++) {
        const pause = keyframePause(movie.keyframes[index]);
        const segment = movie.segments[index];
        if (pause > 0 && (remaining < pause || !segment)) return { index, u: 0, pausedOn: index };
        remaining -= pause;
        if (!segment) break;
        const length = Math.max(0, segment.seconds);
        // Nothing after this segment: no further segment, and no pause on the keyframe it arrives at
        const isLast = index === movie.segments.length - 1 && keyframePause(movie.keyframes[index + 1]) === 0;
        if (remaining <= length || isLast) {
            return { index, u: length > 0 ? Math.min(1, remaining / length) : 1, pausedOn: null };
        }
        remaining -= length;
    }
    return { index: movie.segments.length - 1, u: 1, pausedOn: null };
};

/**
 * Blend the two keyframes' opacities.
 *
 * Every id either keyframe mentions appears in the result. One that only one end mentions holds
 * that value rather than fading from an assumed zero: a movie that first names an object halfway
 * through is saying "from here it is this solid", not "ghost it in from nothing".
 *
 * LINEAR, NOT SPLINED, UNLIKE EVERYTHING ELSE HERE
 *
 * Opacity is bounded and the others are not. A Catmull-Rom through 0, 1, 0 - which is exactly what
 * fading something in and out looks like - overshoots both ends, so an object would go more than
 * solid and then less than invisible before coming back. Clamping that is visible as a pause at
 * the limit. Straight lines between the values, carrying the segment's own easing, are what a fade
 * should do.
 */
const blendOpacity = (
    from: Keyframe, to: Keyframe, t: number
): Record<string, number> => {
    const blended: Record<string, number> = {};
    for (const id of new Set([...Object.keys(from.opacity ?? {}), ...Object.keys(to.opacity ?? {})])) {
        const a = from.opacity?.[id] ?? to.opacity?.[id] as number;
        const b = to.opacity?.[id] ?? from.opacity?.[id] as number;
        blended[id] = Math.min(1, Math.max(0, a + (b - a) * t));
    }
    return blended;
};

/**
 * Blend the scene quantities, by the same rules as opacity.
 *
 * A field only one keyframe mentions holds that value rather than being interpolated from nothing,
 * and a field neither mentions is absent from the result, so whoever applies it leaves the scene's
 * own value alone. Straight lines, not splines: a colour channel is bounded like an opacity, and
 * a Catmull-Rom through three colours can leave the gamut on the way between them.
 */
const blendScene = (from: Keyframe, to: Keyframe, t: number): SceneKeyframe => {
    const a = from.scene ?? {};
    const b = to.scene ?? {};
    const blended: SceneKeyframe = {};

    const number = (key: "specularPower" | "blurDepth") => {
        const x = a[key] ?? b[key];
        const y = b[key] ?? a[key];
        if (x === undefined || y === undefined) return;
        blended[key] = x + (y - x) * t;
    };
    const vector = (key: "backgroundColor" | "lightPosition" | "ambient" | "diffuse" | "specular") => {
        const x = a[key] ?? b[key];
        const y = b[key] ?? a[key];
        if (!x || !y) return;
        blended[key] = [0, 1, 2, 3].map(i => x[i] + (y[i] - x[i]) * t) as Vec4;
    };

    (["specularPower", "blurDepth"] as const).forEach(number);
    (["backgroundColor", "lightPosition", "ambient", "diffuse", "specular"] as const).forEach(vector);
    return blended;
};

const sampleOf = (keyframe: Keyframe, quat: quat4.quat, index: number): MovieSample => ({
    keyframe: index,
    quat,
    origin: [...keyframe.origin] as Vec3,
    zoom: keyframe.zoom,
    clipFront: keyframe.clipFront,
    clipBack: keyframe.clipBack,
    fogFront: keyframe.fogFront,
    fogBack: keyframe.fogBack,
    opacity: { ...(keyframe.opacity ?? {}) },
    scene: { ...(keyframe.scene ?? {}) },
});

/**
 * The camera at a moment in the movie.
 *
 * @param seconds  from the start; clamped to the movie's length at both ends
 */
export function sampleMovie(movie: Movie, seconds: number): MovieSample {
    if (movie.keyframes.length === 0) throw new Error("A movie needs at least one keyframe");
    // One keyframe and no segments is a still. One keyframe *with* a segment is a movie - a spin
    // or a rock about a single held view - and used to be treated as a still too, which is why a
    // one-shot spin could not be made at all.
    if (movie.segments.length === 0) {
        const only = movie.keyframes[0];
        return sampleOf(only, quat4.clone(only.quat), 0);
    }
    // A spin or a rock with a move after it: sampled written out, and said in the movie's own keyframes
    const written = unfolded(movie);
    if (written) {
        const { towards, ...sample } = sampleMovie(written.movie, seconds);
        return {
            ...sample,
            keyframe: written.original[sample.keyframe],
            ...(towards !== undefined && { towards: written.original[towards] }),
        };
    }

    const { index, u, pausedOn } = locate(movie, seconds);
    // Paused on a keyframe: all of it as the keyframe has it, and its discrete state in force
    if (pausedOn !== null) {
        const paused = movie.keyframes[pausedOn];
        return sampleOf(paused, quat4.clone(paused.quat), pausedOn);
    }
    const segment = movie.segments[index];
    const from = movie.keyframes[index];
    const to = movie.keyframes[Math.min(index + 1, movie.keyframes.length - 1)];

    switch (segment.motion.kind) {
        // The camera stays put in all three of these, so the opacities do too - a spin or a rock
        // is one pose held while the view turns, not a journey between two keyframes.
        case "hold":
            return sampleOf(from, quat4.clone(from.quat), index);

        case "spin": {
            const { turns, axis } = { ...SPIN_DEFAULTS, ...segment.motion };
            // Eased, so a spin starts and stops smoothly rather than snapping into full speed.
            return sampleOf(from, rotatedBy(from.quat, easeInOut(u) * 360 * turns, axis), index);
        }

        case "rock": {
            const { degrees, axis } = { ...ROCK_DEFAULTS, ...segment.motion };
            // A sine rather than a triangle: it is already smooth at the turning points, which is
            // the whole character of a rock.
            //
            // Counted over the segment rather than per second, so a swing fits the time it is
            // given: out one way, out the other, and home - ending exactly on the held view
            // whatever `seconds` is.
            //
            // AND ON A RAMPED CLOCK, WHICH IS WHAT STOPS THE JOLT
            //
            // Run at a constant rate, a sine is at its steepest exactly where it crosses zero -
            // which is where a rock begins and ends. So the camera was thrown from rest into full
            // swing speed at the first frame and stopped dead at the last, and both ends of every
            // rock jolted. That is a property of the clock, not of the swing, which is why the
            // answer is in the clock: see rampedClock, including why easeInOut is the wrong one.
            //
            // Zero at the ends is right because everything a rock can sit next to has also come to
            // rest there. A rock breaks a run of moves, so the move before it eases to a stop and
            // the move after eases away from one; a spin eases too, and a hold is still. If some
            // later motion wants to hand over while moving, this is the line that has to learn
            // about its neighbours - as the move segments already do through `runContaining`.
            const cycles = rockCycles(segment.motion, segment.seconds);
            const swing = degrees * Math.sin(2 * Math.PI * cycles * rampedClock(u));
            return sampleOf(from, rotatedBy(from.quat, swing, axis), index);
        }

        case "move":
        default: {
            const run = runContaining(movie, index);
            // Ease only where the camera genuinely starts or stops. Inside a run it keeps its
            // speed, which is what carries it round the corner at an interior keyframe.
            const atRunStart = index === run.first;
            const atRunEnd = index + 1 === run.last;
            const eased = atRunStart && atRunEnd ? easeInOut(u)
                : atRunStart ? easeInOut(u * 0.5) * 2
                : atRunEnd ? (easeInOut(0.5 + u * 0.5) - 0.5) * 2
                : u;

            // Real neighbours where the run has them, reflected phantoms where it does not.
            const before = index - 1 >= run.first ? movie.keyframes[index - 1] : null;
            const after = index + 2 <= run.last ? movie.keyframes[index + 2] : null;

            const orientation = quat4.create();
            quat4.sqlerp(orientation, from.quat,
                controlQuat(before ? before.quat : extrapolateQuat(to.quat, from.quat), from.quat, to.quat),
                controlQuat(from.quat, to.quat, after ? after.quat : extrapolateQuat(from.quat, to.quat)),
                to.quat, eased);
            quat4.normalize(orientation, orientation);

            const spline = (pick: (keyframe: Keyframe) => number) =>
                catmullRom(
                    before ? pick(before) : reflect(pick(from), pick(to)),
                    pick(from), pick(to),
                    after ? pick(after) : reflect(pick(to), pick(from)),
                    eased);

            const zoom = spline(k => k.zoom);
            // The slab: see SlabMode
            const auto = slabForZoom(zoom);
            const modeOf = (keyframe: Keyframe | null, part: "clip" | "fog"): SlabMode => keyframe?.slabMode?.[part] ?? "set";
            const slab = (part: "clip" | "fog", field: "clipFront" | "clipBack" | "fogFront" | "fogBack"): number => {
                const leaving = modeOf(from, part);
                const reaching = modeOf(to, part);
                if (leaving === "set" && reaching === "set") {
                    // Splined, through the neighbours that are set too
                    return catmullRom(
                        before && modeOf(before, part) === "set" ? before[field] : reflect(from[field], to[field]),
                        from[field], to[field],
                        after && modeOf(after, part) === "set" ? after[field] : reflect(to[field], from[field]),
                        eased);
                }
                const start = leaving === "auto" ? auto[field] : from[field];
                const end = reaching === "auto" ? auto[field] : to[field];
                return start + (end - start) * eased;
            };

            return {
                // There, not nearly there: the cut belongs to the arrival
                keyframe: u >= 1 && index + 1 < movie.keyframes.length ? index + 1 : index,
                // Under way: it has left the one and is not at the other
                ...(u > 0 && u < 1 && index + 1 < movie.keyframes.length && { towards: index + 1 }),
                quat: orientation,
                origin: [
                    spline(k => k.origin[0]),
                    spline(k => k.origin[1]),
                    spline(k => k.origin[2]),
                ],
                zoom,
                clipFront: slab("clip", "clipFront"),
                clipBack: slab("clip", "clipBack"),
                fogFront: slab("fog", "fogFront"),
                fogBack: slab("fog", "fogBack"),
                // Eased like the rest of the move, so a fade keeps step with the camera, but
                // blended straight rather than splined. See blendOpacity.
                opacity: blendOpacity(from, to, eased),
                scene: blendScene(from, to, eased),
            };
        }
    }
}
