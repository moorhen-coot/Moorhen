/*
 * WorkerQueue: the command queue under WorkerWrapper (the typed bindings, WorkerWrapper.ts).
 *
 * Commands are not posted to the worker when called. They wait in a list here and are sent one at a time, the next
 * one when the worker has replied to the previous one (the worker runs one command at a time anyway). While a command
 * waits it can still be squashed: a command sent with a `squashKey` removes the commands with the same key still
 * waiting, whose promises reject with a CommandSquashedError. Used for commands where only the latest matters, e.g.
 * map contours while the view moves.
 *
 * Where the squashing command goes: to the place of the oldest one it replaced, so that callers squashing all the
 * time still take turns (with two maps contoured while the view moves: A, B, A, B...) instead of the last one to
 * squash being sent first every time while the others wait. But only if everything queued after that place is
 * squashable too: it never moves ahead of a command without a key (a setter, an edit), which it may depend on (a
 * representation's mesh on the colour rules and M2T parameters its own draw has just set). Then it goes last.
 *
 * The next command is sent as soon as the worker has replied, not once the command centre has finished with the reply
 * (journaling, the automatic backup that can come with it, the command exit callbacks): the backup exports molecules
 * and maps with commands of its own, which would otherwise wait for the very command that is waiting for them.
 *
 * What the layers below already guarantee:
 *  - The worker (CootWorker.ts) replies to every message exactly once. If coot throws, the reply has
 *    `result.status === "Exception"`; it never goes silent.
 *  - The command centre rejects with a CootCommandError only when no reply can arrive (the worker failed to start,
 *    or a reply could not be deserialised).
 *  - CootCommandError and throwIfCootFailed (CootCommandError.ts) are the shared way to turn an Exception reply into a
 *    thrown error.
 *
 * The queue also reports which molecules the worker changed ({@link WorkerQueue.onMoleculesChanged}): the numbers a
 * command names in `changesMolecules`, as soon as the worker has replied, before the next command is sent and before
 * the caller carries on. The instance raises the molecules' revisions from that (InstanceManager/MoleculeRevisions.ts).
 * And it tells when a command is about to be queued ({@link WorkerQueue.beforeCommand}), so that what the worker
 * has not been given yet (a molecule edited on the main thread) is queued ahead of it.
 *
 * Calling the command centre directly (`commandCentre.cootCommand`, `postMessage`...) bypasses the queue: use the
 * bindings, or the generic {@link WorkerQueue.command} for commands that have none. A direct call that changes atoms
 * is not reported here, so backups and saved files are written without the change until
 * `molecule.markAtomsChanged()` is called (see CommandCentre.cootCommand).
 */
import { CommandSquashedError, CootCommandError, commandName, throwIfCootFailed } from "./CootCommandError";
import type { molecules_container_js } from "@/types/libcoot.generated";
import type { WorkerResponse, cootCommandKwargs } from "./MoorhenCommandCentre";

/** A method of Coot's molecules_container, as emscripten declares it (src/types/libcoot.generated.d.ts) */
export type CootMethodName = {
    [K in keyof molecules_container_js]: molecules_container_js[K] extends (...args: any[]) => any ? K : never;
}[keyof molecules_container_js];

/** The arguments of a molecules_container method, as emscripten declares them */
export type CootMethodArgs<K extends CootMethodName> = Parameters<molecules_container_js[K]>;

/** Arguments of a command that calls a molecules_container method directly: checked against its C++ signature */
export type CootMethodKwargs<K extends CootMethodName> = cootCommandKwargs & {
    command: K;
    commandArgs: CootMethodArgs<K>;
    /** How the worker converts the result to JS (the switch on returnType in CootWorker.ts) */
    returnType: string;
};

export type WorkerCommandOptions = {
    /**
     * Commands sharing a key squash each other: queuing one removes the older ones with the same key that are
     * still waiting (their promises reject with a CommandSquashedError) and takes the queue position of the oldest
     * of them, so callers that keep squashing still take turns; unless a command without a key was queued after that
     * position, which it never overtakes (it goes last). Use one key per caller and purpose,
     * e.g. `map-contour:<representation id>`.
     */
    squashKey?: string;
    /**
     * Whether the command is added to the history (undo journal, and the automatic backups that come with it).
     * Each binding has its own default, the usual case for that command; set it to override.
     */
    journal?: boolean;
};

/** What the queue sends commands through: the command centre */
export type WorkerTransport = {
    cootCommand: (kwargs: cootCommandKwargs, doJournal?: boolean, onReplied?: () => void) => Promise<WorkerResponse>;
    cootCommandList?: (commandList: cootCommandKwargs[], doJournal?: boolean, asOneJob?: boolean, onReplied?: () => void) => Promise<WorkerResponse>;
    postMessage?: (kwargs: cootCommandKwargs) => Promise<WorkerResponse>;
};

/** Sends one queued command; calls `onReplied` once the worker has replied, if before the promise settles */
type Execute = (onReplied: () => void) => Promise<WorkerResponse>;

type QueuedCommand = {
    name: string;
    squashKey?: string;
    /** `performance.now()` when queued */
    queuedAt: number;
    execute: Execute;
    resolve: (reply: WorkerResponse) => void;
    reject: (reason: unknown) => void;
};

/** A command in the queue, for display (see {@link WorkerQueue.getStatus}) */
export type WorkerQueueEntry = {
    command: string;
    squashKey?: string;
    /** `performance.now()` when queued */
    queuedAt: number;
};

/** What the queue is doing, as a snapshot: a new object each time something changes */
export type WorkerQueueStatus = {
    /** The command the worker is running, with `performance.now()` when it was sent */
    running: (WorkerQueueEntry & { sentAt: number }) | null;
    /** Commands waiting, in the order they will be sent */
    waiting: WorkerQueueEntry[];
    /** Counts since the queue was created */
    completed: number;
    squashed: number;
    failed: number;
    /** How long the last completed command took in the worker, ms */
    lastDurationMs: number | null;
};

const entryOf = (command: QueuedCommand): WorkerQueueEntry => ({
    command: command.name,
    squashKey: command.squashKey,
    queuedAt: command.queuedAt,
});

/** The queue and the generic ways to use it; {@link WorkerWrapper} adds one typed method per command */
export class WorkerQueue {
    private transport: WorkerTransport;
    private queue: QueuedCommand[] = [];
    private sending = false;
    private running: (WorkerQueueEntry & { sentAt: number }) | null = null;
    private counts = { completed: 0, squashed: 0, failed: 0 };
    private lastDurationMs: number | null = null;
    private status: WorkerQueueStatus | null = null;
    private readonly listeners = new Set<() => void>();

    /**
     * Called with the worker's numbers of the molecules whose atoms a command changed (its `changesMolecules`; for a
     * command list, those of all its commands), once the worker has replied. Set by the instance, which raises the
     * molecules' revisions. `commands` says which command changed which molecule, for the history to name its steps.
     */
    onMoleculesChanged: ((molNos: number[], commands: { molNo: number; command: string }[]) => void) | null = null;

    /**
     * Called when something is about to be queued, before it is: what it queues itself is sent first. Not called
     * for what it queues. Set by the instance, which sends the worker the molecules edited on the main thread
     * since the last command.
     */
    beforeCommand: (() => void) | null = null;
    private inBeforeCommand = false;

    /**
     * @param transport - The command centre. A bare `cootCommand` function is still accepted; the queue then cannot
     * send command lists or other worker messages.
     */
    constructor(transport: WorkerTransport | WorkerTransport["cootCommand"]) {
        this.transport = typeof transport === "function" ? { cootCommand: transport } : transport;
    }

    /** Whether the worker has replied to everything queued so far: nothing is waiting and nothing is running */
    get idle(): boolean {
        return this.queue.length === 0 && this.running === null;
    }

    /** Resolves once the queue is {@link idle} (at once if it is) */
    whenIdle(): Promise<void> {
        if (this.idle) return Promise.resolve();
        return new Promise<void>(resolve => {
            const stop = this.subscribe(() => {
                if (!this.idle) return;
                stop();
                resolve();
            });
        });
    }

    /** Number of commands waiting to be sent (not counting the one the worker is running) */
    get queueLength(): number {
        return this.queue.length;
    }

    /**
     * What the queue is doing. The same object until something changes, so it can be read with React's
     * `useSyncExternalStore(queue.subscribe, queue.getStatus)`. Not in the redux store: it changes many times a
     * second while maps follow the view.
     */
    readonly getStatus = (): WorkerQueueStatus => {
        if (!this.status) {
            this.status = {
                running: this.running,
                waiting: this.queue.map(entryOf),
                ...this.counts,
                lastDurationMs: this.lastDurationMs,
            };
        }
        return this.status;
    };

    /** Call `listener` whenever the queue changes; returns the function that stops it */
    readonly subscribe = (listener: () => void): (() => void) => {
        this.listeners.add(listener);
        return () => this.listeners.delete(listener);
    };

    private changed(): void {
        this.status = null;
        this.listeners.forEach(listener => listener());
    }

    /** Queue something to send; resolves with the worker's reply once it has been sent and run */
    private enqueueExecute(name: string, execute: Execute, squashKey?: string): Promise<WorkerResponse> {
        if (this.beforeCommand && !this.inBeforeCommand) {
            this.inBeforeCommand = true;
            try {
                this.beforeCommand();
            } catch (err) {
                console.error("Error before queuing a worker command", err);
            } finally {
                this.inBeforeCommand = false;
            }
        }
        return new Promise<WorkerResponse>((resolve, reject) => {
            const command: QueuedCommand = { name, squashKey, queuedAt: performance.now(), execute, resolve, reject };
            const position = squashKey === undefined ? -1 : this.queue.findIndex(waiting => waiting.squashKey === squashKey);
            if (position === -1) {
                this.queue.push(command);
            } else {
                // Replaces the waiting commands with the same key. At the place of the oldest one, so that callers
                // squashing all the time take turns, unless that would move it ahead of a command without a key
                // queued since (a setter, an edit): it may depend on it, e.g. a mesh on the colour rules its own
                // draw has just set. Then last.
                const squashed = this.queue.filter(waiting => waiting.squashKey === squashKey);
                const keepsPlace = this.queue.slice(position + 1).every(waiting => waiting.squashKey !== undefined);
                this.queue = this.queue.filter(waiting => waiting.squashKey !== squashKey);
                if (keepsPlace) {
                    this.queue.splice(position, 0, command);
                } else {
                    this.queue.push(command);
                }
                squashed.forEach(waiting => waiting.reject(new CommandSquashedError(waiting.name, squashKey)));
                this.counts.squashed += squashed.length;
            }
            this.changed();
            void this.sendQueued();
        });
    }

    /** Send the queued commands one at a time, each once the worker has replied to the previous one */
    private async sendQueued(): Promise<void> {
        if (this.sending) {
            return;
        }
        this.sending = true;
        while (this.queue.length > 0) {
            const command = this.queue.shift();
            const running = { ...entryOf(command), sentAt: performance.now() };
            this.running = running;
            this.changed();
            let onReplied: () => void;
            const replied = new Promise<void>(resolve => (onReplied = resolve));
            const finished = command.execute(() => onReplied()).then(
                reply => {
                    if (reply?.data?.result?.status === "Exception") {
                        this.counts.failed++;
                    } else {
                        this.counts.completed++;
                    }
                    command.resolve(reply);
                },
                err => {
                    this.counts.failed++;
                    command.reject(err);
                }
            );
            await Promise.race([replied, finished]);
            this.lastDurationMs = performance.now() - running.sentAt;
            this.running = null;
            this.changed();
        }
        this.sending = false;
    }

    /**
     * What to call once the worker has replied to these commands: reports the molecules they change
     * ({@link onMoleculesChanged}), the first time it is called. Whether or not the commands succeeded: one that
     * failed may have changed atoms before it did, and a change reported for nothing only costs reading the atoms
     * again.
     */
    private changeReporter(commands: cootCommandKwargs[]): () => void {
        let reported = false;
        return () => {
            if (reported) return;
            reported = true;
            const molNos = new Set<number>();
            const changes: { molNo: number; command: string }[] = [];
            commands.forEach(kwargs =>
                kwargs.changesMolecules?.forEach(molNo => {
                    if (typeof molNo !== "number" || molNo < 0) return;
                    molNos.add(molNo);
                    changes.push({ molNo, command: kwargs.command });
                })
            );
            if (molNos.size > 0) this.onMoleculesChanged?.([...molNos], changes);
        };
    }

    /** Queue a coot command; resolves with the worker's reply */
    protected enqueue(kwargs: cootCommandKwargs, doJournal: boolean, options: WorkerCommandOptions = {}): Promise<WorkerResponse> {
        const journal = options.journal ?? doJournal;
        const reportChanges = this.changeReporter([kwargs]);
        return this.enqueueExecute(
            commandName(kwargs),
            async onReplied => {
                // On the reply, so before the journal's backup reads the molecule and before the next command; and
                // once the command has resolved, for a transport that does not report the reply (tests)
                const reply = await this.transport.cootCommand(kwargs, journal, () => {
                    reportChanges();
                    onReplied();
                });
                reportChanges();
                return reply;
            },
            options.squashKey
        );
    }

    /** Queue a coot command, throw a CootCommandError naming it if it failed, return its result */
    protected async run<T>(kwargs: cootCommandKwargs, doJournal: boolean = false, options?: WorkerCommandOptions): Promise<T> {
        const reply = await this.enqueue(kwargs, doJournal, options);
        throwIfCootFailed(reply, kwargs);
        return reply.data.result.result as T;
    }

    /**
     * {@link run} for a command that calls a molecules_container method directly: the command name and arguments are
     * checked against the declarations emscripten generates from the C++ bindings, so a binding that no longer
     * matches Coot fails to compile. Worker-side commands (`shim_...`, module functions) use `run`.
     *
     * The result is what the worker converts for `returnType` (not the C++ return type), typed by the calling
     * method's declared return type: no type argument here, since giving one would stop TypeScript inferring the
     * command name, and with it the argument check.
     */
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    protected runCoot<K extends CootMethodName>(kwargs: CootMethodKwargs<K>, doJournal: boolean = false, options?: WorkerCommandOptions): Promise<any> {
        return this.run(kwargs, doJournal, options);
    }

    /** Run a command that returns JSON and parse it; throw a CootCommandError on {"error": ...}. */
    protected async runJson<T>(command: string, commandArgs: unknown[], options?: WorkerCommandOptions): Promise<T> {
        const parsed = JSON.parse(await this.run<string>({ command, commandArgs, returnType: "string" }, false, options));
        if (parsed && !Array.isArray(parsed) && typeof parsed.error === "string") {
            throw new CootCommandError(command, parsed.error);
        }
        return parsed as T;
    }

    /**
     * Run any coot command through the queue, for commands chosen at run time (user scripts, keyboard shortcuts) or
     * without a typed method yet: prefer the typed methods. Throws a CootCommandError if the command failed.
     *
     * @param kwargs - `command`, `commandArgs`, `returnType` (how the worker converts the result), and
     * `changesMolecules` (molecule numbers to redraw / back up afterwards).
     * @param doJournal - Add the command to the history (default false).
     * @returns The command's result, as converted by the worker for `returnType`.
     */
    async command<T = unknown>(kwargs: cootCommandKwargs, doJournal: boolean = false, options?: WorkerCommandOptions): Promise<T> {
        return this.run<T>(kwargs, doJournal, options);
    }

    /**
     * Run several coot commands in one message to the worker, through the queue. The reply's `data.resultList` holds
     * one result per command, in order; a failed command does not stop the others and is not thrown.
     *
     * @param asOneJob - Report the list to the command centre's start / exit callbacks once instead of once per command.
     */
    async commandList(commandList: cootCommandKwargs[], doJournal: boolean = false, asOneJob: boolean = false, options: WorkerCommandOptions = {}): Promise<WorkerResponse> {
        const transport = this.transport;
        if (!transport.cootCommandList) {
            throw new CootCommandError("coot_command_list", "this queue has no command centre to send command lists through");
        }
        const journal = options.journal ?? doJournal;
        const reportChanges = this.changeReporter(commandList);
        return this.enqueueExecute(
            "coot_command_list",
            async onReplied => {
                const reply = await transport.cootCommandList(commandList, journal, asOneJob, () => {
                    reportChanges();
                    onReplied();
                });
                reportChanges();
                return reply;
            },
            options.squashKey
        );
    }

    /**
     * Send a worker message other than a coot command (e.g. `get_map`, `get_mtz_data`, `delete_file_name`) through the
     * queue. Returns the worker's reply as is; throws a CootCommandError only if it is an Exception.
     */
    protected async workerMessage<T = any>(kwargs: cootCommandKwargs & { message: string }, options: WorkerCommandOptions = {}): Promise<WorkerResponse<T>> {
        const transport = this.transport;
        if (!transport.postMessage) {
            throw new CootCommandError(kwargs.message, "this queue has no command centre to send worker messages through");
        }
        const reply = await this.enqueueExecute(kwargs.message, () => transport.postMessage(kwargs), options.squashKey);
        throwIfCootFailed(reply, kwargs);
        return reply as WorkerResponse<T>;
    }
}
