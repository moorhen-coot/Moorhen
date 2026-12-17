/**
 * The rebuilds of the view's object buffers that are still running.
 *
 * Vectors, 3D objects and annotations are drawn from buffers that React effects rebuild when their
 * lists change, and those rebuilds are asynchronous (atom selections, LaTeX, mesh parts). Whoever
 * changes a list and then needs the picture to show it - a movie export cutting to a keyframe,
 * a thumbnail - waits here, rather than for a number of turns that is enough until it is not.
 *
 * Kept by owner (the store), so two Moorhen on one page do not wait for each other.
 */
const inFlight = new WeakMap<object, { count: number; waiting: (() => void)[] }>();

const nextTask = () => new Promise<void>(resolve => setTimeout(resolve, 0));

/**
 * Count a rebuild as running until it settles, however it ends.
 *
 * Counting a rebuild handles its failure: one that nobody else reports is no longer an unhandled rejection, and
 * would fail without a word. Its caller reports it (reportRebuildFailure).
 */
export const trackRebuild = (owner: object, rebuild: Promise<unknown>): void => {
    const state = inFlight.get(owner) ?? { count: 0, waiting: [] };
    inFlight.set(owner, state);
    state.count++;
    const done = () => {
        state.count--;
        if (state.count === 0) state.waiting.splice(0).forEach(resolve => resolve());
    };
    rebuild.then(done, done);
};

/** What a rebuild that is counted does with its failure: says so, and of what (`trackRebuild(owner, rebuild().catch(...))`). */
export const reportRebuildFailure =
    (what: string) =>
    (error: unknown): void => {
        console.error(`The ${what} could not be rebuilt`, error);
    };

/**
 * Resolves once what was dispatched before the call has been rebuilt into buffers.
 *
 * The rebuilds start from React effects, which run in a later task than the dispatch that causes
 * them: two turns of the task queue for the render and its effects, then whatever they started,
 * and again in case finishing started another. Timers, not animation frames: an export must not
 * stall because its tab is in the background.
 */
export const rebuildsSettled = async (owner: object): Promise<void> => {
    for (;;) {
        await nextTask();
        await nextTask();
        const state = inFlight.get(owner);
        if (!state || state.count === 0) return;
        await new Promise<void>(resolve => state.waiting.push(resolve));
    }
};
