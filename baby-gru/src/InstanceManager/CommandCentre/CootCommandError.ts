import type { WorkerResponse, cootCommandKwargs } from "./MoorhenCommandCentre";

/**
 * Thrown when a coot command fails: coot raised an exception in the worker, or the
 * worker could not reply at all (it failed to start, or its reply was unreadable).
 *
 * This is the single error type for failed coot commands, so callers can tell them
 * apart from other errors with `err instanceof CootCommandError`.
 */
export class CootCommandError extends Error {
    /** The coot command (or worker message type) that failed. */
    readonly command: string;
    /** The worker's console message for the failure, if there was one. */
    readonly consoleMessage?: string;

    constructor(command: string, consoleMessage?: string) {
        super(`Coot command ${command} failed${consoleMessage ? `: ${consoleMessage}` : ""}`);
        this.name = "CootCommandError";
        this.command = command;
        this.consoleMessage = consoleMessage;
    }
}

/**
 * Rejects a queued command that a newer command with the same squash key replaced before it was sent
 * (see WorkerWrapper). Not a failure: callers that squash expect it and ignore it.
 */
export class CommandSquashedError extends CootCommandError {
    /** The squash key shared by the command and the one that replaced it. */
    readonly squashKey: string;

    constructor(command: string, squashKey: string) {
        super(command);
        this.message = `Coot command ${command} was replaced by a newer one (${squashKey}) before it was sent`;
        this.name = "CommandSquashedError";
        this.squashKey = squashKey;
    }
}

/**
 * Whether a command failed because this build of Coot has no such function (an older wasm): the worker reports
 * "molecules_container[command] is not a function". Not any other failure of it.
 */
export const isMissingCootFunction = (err: unknown): boolean =>
    err instanceof CootCommandError && /is not a function/.test(err.consoleMessage ?? err.message);

/** The name to report for a command: the coot command, or else the worker message type. */
export const commandName = (kwargs: cootCommandKwargs): string => kwargs?.command ?? kwargs?.message ?? "unknown";

/**
 * Throw a {@link CootCommandError} if the worker replied with an Exception status.
 *
 * The worker always replies, and reports a failure as `result.status === "Exception"`
 * rather than rejecting, so callers that need to know about failures use this.
 */
export const throwIfCootFailed = (reply: WorkerResponse, kwargs: cootCommandKwargs): void => {
    if (reply?.data?.result?.status === "Exception") {
        throw new CootCommandError(commandName(kwargs), reply.data.consoleMessage);
    }
};

/**
 * Throw a {@link CootCommandError} unless `replace_molecule_by_model_from_string` reports that the molecule took the
 * new model (status 1). Coot reads the coordinates without saying whether it could: when it cannot, the molecule
 * keeps its atoms and the command still succeeds, so the status is all there is to go on (wasm_src/moorhen-wrappers-helpers.h).
 */
export const throwIfModelNotReplaced = (status: unknown): void => {
    if (status !== 1) {
        throw new CootCommandError("replace_molecule_by_model_from_string", "Coot could not read the coordinates: the molecule keeps its atoms");
    }
};
