/**
 * Whose each display buffer is, so that one nothing holds any more can be found.
 *
 * The renderer draws one flat list of buffers (`glRef.displayBuffers`). Whoever builds a buffer adds it to the list
 * and takes it out again. A buffer left in the list by an owner that has let go of it is drawn for ever: nothing in
 * the interface leads to it, and a scene switch, which works from the representations the store lists, never sees
 * it (a surface stuck on screen through every scene change).
 *
 * An owner claims the buffers it builds (claimDisplayBuffers) and can then be asked, about any buffer of the list,
 * whether it still holds it. findStrayDisplayBuffers asks, for the whole list; after each scene switch the scene
 * manager takes the strays off the screen (dropStrayDisplayBuffers) and reports them.
 *
 * Buffers nobody claimed (vectors, 3D objects, measurements, a map's slice) are not judged.
 */
import type { DisplayBuffer } from "../../WebGLgComponents/displayBuffer";
import { releaseSurfaceField } from "../../WebGPUComponents/smoothSurface/surfaceField";
import { setDisplayBuffers, setLabelBuffers } from "../../store/glRefSlice";

/** Something that puts display buffers in the renderer's list, and answers for the ones it put there */
export interface DisplayBufferOwner {
    /** Why a buffer this owner built should not be on screen any more, or null while the owner holds it */
    strayReason(buffer: DisplayBuffer): string | null;
    /** What the owner is, in words, for a report */
    describeAsBufferOwner(): string;
}

/** A group of buffers of one owner left in the renderer's list for one reason */
export interface StrayDisplayBuffers {
    owner: string;
    why: string;
    buffers: DisplayBuffer[];
}

// Weak: a buffer that has left the list, and its owner with it, can be collected
const owners = new WeakMap<object, DisplayBufferOwner>();

/** Say that `owner` built these buffers: it answers for them from now on */
export const claimDisplayBuffers = (owner: DisplayBufferOwner, buffers: readonly object[]): void => {
    buffers.forEach(buffer => owners.set(buffer, owner));
};

/** Who claimed a buffer, if anyone did */
export const claimedOwnerOf = (buffer: object): DisplayBufferOwner | undefined => owners.get(buffer);

/**
 * The buffers of a list that their owner does not hold any more, grouped by owner and reason.
 *
 * Call it between tasks, not half way through a draw: an owner changes its own list of buffers and the renderer's
 * in one synchronous step, so that every claimed buffer in the renderer's list is held by its owner at any other time.
 */
export const findStrayDisplayBuffers = (displayBuffers: readonly DisplayBuffer[]): StrayDisplayBuffers[] => {
    const strays = new Map<string, StrayDisplayBuffers>();
    for (const buffer of displayBuffers) {
        const owner = claimedOwnerOf(buffer);
        const why = owner?.strayReason(buffer);
        if (!owner || !why) continue;
        const name = owner.describeAsBufferOwner();
        const key = `${name}\n${why}`;
        if (!strays.has(key)) strays.set(key, { owner: name, why, buffers: [] });
        strays.get(key).buffers.push(buffer);
    }
    return [...strays.values()];
};

/** The part of the store this needs */
interface DisplayBufferStore {
    getState(): {
        glRef: {
            displayBuffers?: DisplayBuffer[];
            labelBuffers?: { uuid: string }[];
            glCtx?: WebGLRenderingContext | WebGL2RenderingContext | null;
        };
    };
    dispatch(action: ReturnType<typeof setDisplayBuffers> | ReturnType<typeof setLabelBuffers>): unknown;
}

/**
 * Take the stray buffers out of the renderer's list and give back what they hold on the GPU, as their owner does
 * for the ones it deletes. Returns them, for the caller to report: each is the trace of a bug somewhere else.
 * The caller asks for the redraw.
 */
export const dropStrayDisplayBuffers = (store: DisplayBufferStore): StrayDisplayBuffers[] => {
    const { displayBuffers, labelBuffers, glCtx } = store.getState().glRef;
    const strays = findStrayDisplayBuffers(displayBuffers ?? []);
    if (strays.length === 0) return strays;
    const gone = new Set(strays.flatMap(stray => stray.buffers));
    // The list also holds the plain records appendOtherData makes for text labels ({labels, uuid}): their
    // labels are drawn from labelBuffers, and they hold nothing on the GPU
    const goneLabels = new Set<string>();
    gone.forEach(buffer => {
        if ("labels" in buffer) {
            goneLabels.add((buffer as unknown as { uuid: string }).uuid);
            return;
        }
        buffer.fieldShading?.forEach(field => releaseSurfaceField(field));
        buffer.clearBuffers(glCtx ?? null);
    });
    store.dispatch(setDisplayBuffers(displayBuffers.filter(buffer => !gone.has(buffer))));
    if (goneLabels.size > 0 && labelBuffers) {
        store.dispatch(setLabelBuffers(labelBuffers.filter(label => !goneLabels.has(label.uuid))));
    }
    return strays;
};
