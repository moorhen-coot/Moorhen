import { CommandSquashedError } from "./CootCommandError";
import type { WorkerCommandOptions } from "./WorkerQueue";

/**
 * Latest wins, for an operation that sends worker commands and whose older runs are worthless once a newer one has
 * started: drawing one representation, contouring one map, fetching the data one panel shows.
 *
 * The operation passes `options` (a squash key of its own) to the commands it sends for its result. A newer run's
 * command then replaces an older run's command still waiting in the queue (WorkerQueue.ts), so the worker computes
 * only the latest. The older run does not reject with the CommandSquashedError: it resolves (or rejects) with the
 * newest run's outcome, so whoever awaits a draw resumes once the latest draw is done, never with nothing drawn.
 *
 * Only pass `options` to commands that read (meshes, analyses). Never to commands that change Coot's state (edits,
 * settings): a squashed setter is a setting lost. An operation that changes state around its reads (e.g. sets a
 * global, reads a mesh, restores the global) must restore in a `finally`, since it can stop at any squashed read.
 *
 * One LatestRun per object and purpose (e.g. per representation); its key must not be used by anything else.
 */
export class LatestRun {
    /** Pass to the commands whose result is only wanted from the latest run */
    readonly options: WorkerCommandOptions;
    private latest: Promise<unknown> | null = null;

    constructor(readonly squashKey: string) {
        this.options = { squashKey };
    }

    /** Run `operation`; if a newer run squashes one of its commands, settle as that newer run does */
    run<T>(operation: (options: WorkerCommandOptions) => Promise<T>): Promise<T> {
        const promise: Promise<T> = operation(this.options).catch(err => {
            // Squashed: a newer run has started since (it replaced the command), and is now `latest`
            if (err instanceof CommandSquashedError && err.squashKey === this.squashKey && this.latest !== promise) {
                return this.latest as Promise<T>;
            }
            throw err;
        });
        this.latest = promise;
        return promise;
    }
}
