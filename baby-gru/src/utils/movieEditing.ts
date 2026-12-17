/**
 * Editing a movie document.
 *
 * Every operation the panel offers, as a function from a document to a new document. No React, no
 * store, no renderer - so the rules below can be checked directly, and so the panel is left with
 * nothing but which button was pressed.
 *
 * WHY THESE ARE NOT ONE-LINERS
 *
 * Keyframes and segments are separate lists with an invariant between them: there is exactly one
 * segment per gap, so a movie with n keyframes has n-1 segments. CCP4MG's editor avoids the
 * invariant by hanging each motion off the keyframe before it, and pays for it every time a
 * checkpoint is deleted - removing a view also removes a motion, and the neighbours have to be
 * renegotiated. Keeping them apart means a deleted keyframe leaves its two segments to merge into
 * one, which is both what an author expects and something that has to be written down somewhere.
 *
 * Every function returns a new document and leaves the old one alone. The panel keeps its document
 * in Redux, which freezes state in development, so an operation that mutated in place would work
 * in a build and throw in a dev session - a failure worth designing out rather than remembering.
 */

import type { Keyframe, Motion, Segment } from "./cameraPath";
import type { MovieDocument } from "./movieDocument";

/** How long a newly added segment runs, before anyone has said otherwise. */
export const DEFAULT_SEGMENT_SECONDS = 3;

const newSegment = (seconds = DEFAULT_SEGMENT_SECONDS): Segment => ({
    seconds,
    motion: { kind: "move" },
});

/**
 * Whether the movie ends with a motion that has nowhere to go.
 *
 * A segment describes what happens *from* the keyframe it starts at. For a move that means going
 * to the next one; for a hold, spin or rock the camera stays where it is and the movie cuts to the
 * next keyframe afterwards - which is how those have always behaved mid-path. Allowing one in the
 * last slot is therefore not a new idea, only the same one applied at the end: it is what lets a
 * movie be a single keyframe that spins, or a tour that finishes by turning on the spot.
 *
 * So `segments.length` is either `keyframes.length - 1` (every segment connects two keyframes) or
 * `keyframes.length` (the last one has no destination).
 */
export const hasTrailingSegment = (document: MovieDocument): boolean =>
    document.path.segments.length === document.path.keyframes.length
    && document.path.keyframes.length > 0;

/** A shallow copy deep enough that nothing shared with the old document can be written through. */
const withPath = (
    document: MovieDocument, keyframes: Keyframe[], segments: Segment[],
): MovieDocument => ({ ...document, path: { keyframes, segments } });

/**
 * Add a keyframe, and the segment that reaches it.
 *
 * @param at  where to put it; appended when omitted. Inserting in the middle splits the segment
 *            that spanned the gap, and the two halves each take half its time - so the movie's
 *            total length does not change, which is what makes inserting a keyframe to adjust a
 *            path feel like adjusting rather than lengthening.
 */
export function addKeyframe(
    document: MovieDocument, keyframe: Keyframe, at?: number,
): MovieDocument {
    const keyframes = [...document.path.keyframes];
    const segments = [...document.path.segments];
    const index = at === undefined ? keyframes.length : Math.max(0, Math.min(at, keyframes.length));

    const wasTrailing = hasTrailingSegment(document);

    keyframes.splice(index, 0, keyframe);

    if (keyframes.length === 1) return withPath(document, keyframes, segments);

    if (index === 0) {
        segments.unshift(newSegment());
    } else if (index >= keyframes.length - 1) {
        // Appending onto a movie that ended with a trailing motion needs no new segment: the
        // trailing one becomes the connector into the new keyframe. It keeps its own motion, so a
        // spin still spins where it always did and the movie then cuts to the new shot - exactly
        // what a spin does anywhere else in a path.
        //
        // That also makes deleting the new keyframe an undo: the segment goes back to being
        // trailing, and nothing has been renegotiated behind the author's back.
        if (!wasTrailing) segments.push(newSegment());
    } else {
        // Splitting a gap: the segment that used to span it becomes two, sharing its time.
        const split = segments[index - 1];
        const half = (split?.seconds ?? DEFAULT_SEGMENT_SECONDS) / 2;
        segments.splice(index - 1, 1, { ...split, seconds: half }, { ...split, seconds: half });
    }

    return withPath(document, keyframes, segments);
}

/**
 * Remove a keyframe, leaving the movie continuous.
 *
 * The two segments either side become one, carrying the sum of their times, so what was a path
 * through three views becomes a path through two over the same stretch of movie. Removing an end
 * keyframe simply drops the segment that reached it, which does shorten the movie - there is
 * nothing else it could mean.
 */
export function deleteKeyframe(document: MovieDocument, index: number): MovieDocument {
    const keyframes = [...document.path.keyframes];
    const segments = [...document.path.segments];
    if (index < 0 || index >= keyframes.length) return document;

    const wasTrailing = hasTrailingSegment(document);
    const [removed] = keyframes.splice(index, 1);
    // Its look was also that of the keyframes after it that have none of their own (they keep the
    // look of the keyframe before): the next one takes it, so that what they show does not change
    // with a keyframe that was only where it happened to be written.
    const next = keyframes[index];
    if (removed.look && next && !next.look) {
        keyframes[index] = { ...next, look: removed.look, ...(removed.lookName !== undefined && { lookName: removed.lookName }) };
    }

    if (keyframes.length === 0) {
        return withPath(document, keyframes, []);
    }
    if (index === 0) {
        segments.shift();
    } else if (index === keyframes.length) {
        // The last keyframe went. Exactly one segment has to go with it, and which one depends on
        // what the final segment meant.
        if (wasTrailing) {
            // The trailing motion belonged to the keyframe just deleted, but it is the connector
            // that has genuinely lost its purpose: it led to a shot that no longer exists. Keep
            // the motion, now trailing from the new last keyframe.
            segments.splice(segments.length - 2, 1);
        } else if (segments[segments.length - 1]?.motion.kind === "move") {
            // A move with nowhere to go means nothing, and leaving it would pad the movie with a
            // silent few seconds of nothing happening. This is the ordinary case and the ordinary
            // answer: deleting the last shot shortens the movie.
            segments.pop();
        }
        // Anything else - a hold, a spin, a rock - stands on its own, so it stays as the trailing
        // motion. That is what makes appending a keyframe and deleting it again a true undo of
        // each other for a movie that ended by spinning.
    } else {
        const before = segments[index - 1];
        const after = segments[index];
        segments.splice(index - 1, 2, {
            ...before,
            seconds: (before?.seconds ?? 0) + (after?.seconds ?? 0),
        });
    }

    return withPath(document, keyframes, segments);
}

/** Replace a keyframe in place - the "update this one to what I am looking at now" operation. */
export function replaceKeyframe(
    document: MovieDocument, index: number, keyframe: Keyframe,
): MovieDocument {
    if (index < 0 || index >= document.path.keyframes.length) return document;
    const keyframes = [...document.path.keyframes];
    keyframes[index] = keyframe;
    return withPath(document, keyframes, [...document.path.segments]);
}

/** Move a keyframe to a different place in the order, keeping the segment times where they are. */
export function moveKeyframe(
    document: MovieDocument, from: number, to: number,
): MovieDocument {
    const keyframes = [...document.path.keyframes];
    if (from < 0 || from >= keyframes.length || to < 0 || to >= keyframes.length || from === to) {
        return document;
    }
    const [moved] = keyframes.splice(from, 1);
    keyframes.splice(to, 0, moved);
    // The segments are deliberately left as they were. They describe the gaps by position - "the
    // third stretch of this movie lasts four seconds" - not the pair of views either side, so
    // reordering views does not reorder the timing.
    return withPath(document, keyframes, [...document.path.segments]);
}

/**
 * How long a segment runs, and what happens during it.
 *
 * Editing the slot just past the end creates the trailing motion. The panel shows that row for
 * every keyframe including the last, because "hold for three seconds here" was previously only
 * discoverable by adding a keyframe you did not want - and a movie that is one shot, spinning, had
 * no way to exist at all.
 */
export function setSegment(
    document: MovieDocument, index: number, change: Partial<Segment>,
): MovieDocument {
    const segments = [...document.path.segments];
    const creatingTrailing = index === segments.length && index === document.path.keyframes.length - 1;
    if (index < 0 || (index >= segments.length && !creatingTrailing)) return document;

    segments[index] = { ...(segments[index] ?? newSegment()), ...change };
    return withPath(document, [...document.path.keyframes], segments);
}

/**
 * A second keyframe exactly where one already is.
 *
 * The companion to a trailing motion. "Add keyframe from this view" captures wherever the camera
 * happens to be now; cloning says "start again from precisely here", which is what a shot that
 * spins and then carries on somewhere else needs - the spin ends where it began, so the next leg
 * has to start from the same place or the movie cuts.
 *
 * The thumbnail comes with it, since it is a picture of a view that has not changed.
 *
 * What led away from the original leads away from the copy, untouched: as long, and the same
 * motion. Between the two the view does not change, so what is put there is a hold, of the length
 * any new segment has - for the author to turn into the spin or the rock the copy was made for.
 * The movie is that much longer. (Not the halves `addKeyframe` makes of a segment it splits: that
 * keeps the length of a path a keyframe is added along, and a copy is not along the path, it is
 * at its start. Half the time for the journey that was already there is not what cloning asks.)
 *
 * Under the last keyframe a trailing motion becomes the one between the two, as when a keyframe
 * is added after it.
 */
export function cloneKeyframe(document: MovieDocument, index: number): MovieDocument {
    const original = document.path.keyframes[index];
    if (!original) return document;
    // Not its pause: the two would be paused on one after the other, which nobody asked for
    const { pause: _pause, ...copied } = original;
    const cloned = addKeyframe(document, {
        ...copied,
        origin: [...original.origin] as Keyframe["origin"],
        quat: [...original.quat] as Keyframe["quat"],
        ...(original.opacity ? { opacity: { ...original.opacity } } : {}),
        ...(original.scene ? { scene: { ...original.scene } } : {}),
    }, index + 1);
    // The last keyframe's copy was appended: nothing was split
    const leading = document.path.segments[index];
    if (index >= document.path.keyframes.length - 1 || !leading) return cloned;
    const segments = [...cloned.path.segments];
    segments.splice(index, 2, { seconds: DEFAULT_SEGMENT_SECONDS, motion: { kind: "hold" } }, leading);
    return withPath(cloned, cloned.path.keyframes, segments);
}

/**
 * Take the trailing motion away, leaving the movie to end on its last keyframe.
 *
 * The inverse of creating one through `setSegment`, and needed because the panel offers the
 * trailing slot as a dropdown: anything a choice adds, the same dropdown has to be able to remove,
 * or "spin at the end" becomes a decision that cannot be unmade without deleting the keyframe.
 *
 * A no-op when there is no trailing segment, so it can never eat a connector.
 */
export function removeTrailingSegment(document: MovieDocument): MovieDocument {
    if (!hasTrailingSegment(document)) return document;
    return withPath(document, [...document.path.keyframes], document.path.segments.slice(0, -1));
}

/** What happens during a segment, as the motion dropdown changes it. */
export const setMotion = (document: MovieDocument, index: number, motion: Motion): MovieDocument =>
    setSegment(document, index, { motion });

/**
 * One keyframe's scene settings, given to all of them.
 *
 * The lighting, background and focal plane are per keyframe so that they *can* change during a
 * movie, but most movies do not want them to - they want one look, arrived at by fiddling with a
 * single frame until it is right. Without this that means repeating the fiddling, or capturing
 * every keyframe again.
 */
export function applySceneToAll(document: MovieDocument, index: number): MovieDocument {
    const source = document.path.keyframes[index];
    if (!source) return document;
    const scene = source.scene ?? {};
    return withPath(
        document,
        document.path.keyframes.map(keyframe => ({ ...keyframe, scene: { ...scene } })),
        [...document.path.segments]);
}

/**
 * How solid an object is at one keyframe.
 *
 * Only this keyframe. An object absent from the others stays absent, and so stays untouched by
 * the movie there - which is the rule that lets a camera tour be played over a scene it was not
 * authored against.
 */
export function setObjectOpacity(
    document: MovieDocument, index: number, id: string, value: number,
): MovieDocument {
    const keyframe = document.path.keyframes[index];
    if (!keyframe) return document;
    const keyframes = [...document.path.keyframes];
    keyframes[index] = { ...keyframe, opacity: { ...(keyframe.opacity ?? {}), [id]: value } };
    return withPath(document, keyframes, [...document.path.segments]);
}

/**
 * Bring an object under the movie's control, everywhere.
 *
 * ALL the keyframes, which is the point. An object the movie mentions at one keyframe and not at
 * the next is not interpolated between them - it is animated at one and left alone at the other -
 * so an opacity set in a single frame does not produce a fade, it produces a jump followed by
 * whatever the scene happened to be doing.
 *
 * WHAT VALUE TO INTRODUCE IT AT
 *
 * The caller's choice, and the panel passes the opacity the object has right now - so bringing an
 * object under the movie's control changes nothing about how the movie looks, and the author then
 * edits the keyframes they care about. Zero was the original default, on the reasoning that a
 * molecule loaded after a movie was started should stay invisible until some keyframe says
 * otherwise. It reads badly in use: choosing an object from a picker made it disappear from every
 * keyframe but the one in front of you.
 *
 * Only the gaps are filled. A keyframe that already says something about this object keeps saying
 * it, which is what lets this be called defensively before setting a single keyframe's opacity -
 * the fades already authored are safe.
 */
export function introduceObject(
    document: MovieDocument, id: string, value = 0,
): MovieDocument {
    return withPath(
        document,
        document.path.keyframes.map(keyframe =>
            keyframe.opacity?.[id] !== undefined
                // Already spoken for. Introducing an object twice must not quietly reset the
                // fades somebody has already authored for it.
                ? keyframe
                : { ...keyframe, opacity: { ...(keyframe.opacity ?? {}), [id]: value } }),
        [...document.path.segments]);
}

/** Stop animating an object, at every keyframe. It goes back to being the scene's business. */
export function releaseObject(document: MovieDocument, id: string): MovieDocument {
    return withPath(
        document,
        document.path.keyframes.map(keyframe => {
            if (keyframe.opacity?.[id] === undefined) return keyframe;
            const opacity = { ...keyframe.opacity };
            delete opacity[id];
            return { ...keyframe, opacity };
        }),
        [...document.path.segments]);
}

/**
 * Every object this movie animates, in a stable order.
 *
 * Gathered across all keyframes rather than from one, so the list does not change as the selected
 * keyframe changes - a picker whose contents shift as you move through the movie is unusable.
 */
export function animatedObjects(document: MovieDocument): string[] {
    const seen = new Set<string>();
    document.path.keyframes.forEach(keyframe => {
        Object.keys(keyframe.opacity ?? {}).forEach(id => seen.add(id));
    });
    return [...seen].sort();
}

