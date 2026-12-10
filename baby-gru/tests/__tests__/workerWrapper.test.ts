/**
 * The worker command queue (WorkerWrapper): commands wait in a list and are sent one at a time, the next one when
 * the worker has replied; a command with a squash key removes the waiting commands with the same key.
 *
 * `send` is a fake worker: each call returns a promise the test settles by hand, so the test controls when the
 * worker "replies".
 */
import { WorkerWrapper } from "../../src/InstanceManager/CommandCentre/WorkerWrapper";
import { CommandSquashedError, CootCommandError } from "../../src/InstanceManager/CommandCentre/CootCommandError";
import { LatestRun } from "../../src/InstanceManager/CommandCentre/LatestRun";
import type { WorkerResponse, cootCommandKwargs } from "../../src/InstanceManager/CommandCentre/MoorhenCommandCentre";

type SentCommand = { kwargs: cootCommandKwargs; reply: (result: unknown, status?: string) => void; fail: (err: unknown) => void };

const makeWorker = () => {
    const sent: SentCommand[] = [];
    const send = (kwargs: cootCommandKwargs): Promise<WorkerResponse> =>
        new Promise((resolve, reject) => {
            sent.push({
                kwargs,
                reply: (result, status = "Completed") => resolve({ data: { result: { status, result } } } as WorkerResponse),
                fail: reject,
            });
        });
    return { wrapper: new WorkerWrapper(send), sent };
};

/** Let the queue react to settled promises */
const flush = () => new Promise(resolve => setTimeout(resolve, 0));

const contour = (wrapper: WorkerWrapper, imol: number, squashKey?: string) =>
    wrapper.get_map_contours_mesh(imol, [0, 0, 0], 10, 1, "lines_mesh", squashKey ? { squashKey } : undefined);

describe("WorkerWrapper queue", () => {
    test("sends one command at a time, in order, each once the previous one is replied to", async () => {
        const { wrapper, sent } = makeWorker();
        const results = [contour(wrapper, 1), contour(wrapper, 2), contour(wrapper, 3)];
        await flush();
        expect(sent.map(command => command.kwargs.commandArgs[0])).toEqual([1]);
        expect(wrapper.queueLength).toBe(2);

        sent[0].reply("mesh 1");
        await flush();
        expect(sent.map(command => command.kwargs.commandArgs[0])).toEqual([1, 2]);

        sent[1].reply("mesh 2");
        await flush();
        sent[2].reply("mesh 3");
        await expect(Promise.all(results)).resolves.toEqual(["mesh 1", "mesh 2", "mesh 3"]);
        expect(wrapper.queueLength).toBe(0);
    });

    test("a command with a squash key removes the waiting commands with the same key", async () => {
        const { wrapper, sent } = makeWorker();
        const running = contour(wrapper, 1, "map-contour:a");
        await flush();
        const squashed = [contour(wrapper, 2, "map-contour:a"), contour(wrapper, 3, "map-contour:a")];
        const latest = contour(wrapper, 4, "map-contour:a");

        for (const promise of squashed) {
            await expect(promise).rejects.toBeInstanceOf(CommandSquashedError);
        }
        await expect(squashed[0]).rejects.toMatchObject({ command: "get_map_contours_mesh", squashKey: "map-contour:a" });
        expect(wrapper.queueLength).toBe(1);

        // The command already sent is not squashed
        sent[0].reply("mesh 1");
        await expect(running).resolves.toBe("mesh 1");
        await flush();
        expect(sent.map(command => command.kwargs.commandArgs[0])).toEqual([1, 4]);
        sent[1].reply("mesh 4");
        await expect(latest).resolves.toBe("mesh 4");
    });

    test("other keys are not squashed; a squashing command takes the place of the one it replaces among squashable ones", async () => {
        const { wrapper, sent } = makeWorker();
        const first = contour(wrapper, 1);
        await flush();
        const others = [contour(wrapper, 2, "map-contour:a"), contour(wrapper, 3, "map-contour:b")];
        const replacing = contour(wrapper, 5, "map-contour:a");
        await expect(others[0]).rejects.toBeInstanceOf(CommandSquashedError);

        sent[0].reply("mesh 1");
        await first;
        for (let i = 1; i <= 2; i++) {
            await flush();
            sent[i].reply(`mesh ${sent[i].kwargs.commandArgs[0]}`);
        }
        await expect(Promise.all([others[1], replacing])).resolves.toEqual(["mesh 3", "mesh 5"]);
        expect(sent.map(command => command.kwargs.commandArgs[0])).toEqual([1, 5, 3]);
    });

    test("a squashing command never overtakes a command without a key queued since: it goes last", async () => {
        // A redraw: its setter (e.g. colour rules) is queued, then its mesh replaces the previous draw's mesh, which
        // was queued before the setter. The new mesh must be computed after the setter, not in the old mesh's place.
        const { wrapper, sent } = makeWorker();
        const first = contour(wrapper, 1);
        await flush();
        const oldMesh = contour(wrapper, 2, "representation:a");
        const otherMap = contour(wrapper, 3, "map-contour:b");
        const setter = contour(wrapper, 4);
        const newMesh = contour(wrapper, 5, "representation:a");
        await expect(oldMesh).rejects.toBeInstanceOf(CommandSquashedError);

        sent[0].reply("mesh 1");
        await first;
        for (let i = 1; i <= 3; i++) {
            await flush();
            sent[i].reply(`mesh ${sent[i].kwargs.commandArgs[0]}`);
        }
        await expect(Promise.all([otherMap, setter, newMesh])).resolves.toEqual(["mesh 3", "mesh 4", "mesh 5"]);
        expect(sent.map(command => command.kwargs.commandArgs[0])).toEqual([1, 3, 4, 5]);
    });

    test("callers squashing all the time take turns: two maps both follow a view that keeps moving", async () => {
        const { wrapper, sent } = makeWorker();
        // Map 1 and map 2 are contoured on every view move; each move arrives while a contour is running
        contour(wrapper, 1, "map-contour:a").catch(() => {});
        contour(wrapper, 2, "map-contour:b").catch(() => {});
        await flush();
        for (let move = 0; move < 6; move++) {
            contour(wrapper, 1, "map-contour:a").catch(() => {});
            contour(wrapper, 2, "map-contour:b").catch(() => {});
            sent[sent.length - 1].reply("mesh");
            await flush();
        }
        // Before, the last caller to squash went last every time: map 2 was only sent once the view stopped
        expect(sent.map(command => command.kwargs.commandArgs[0])).toEqual([1, 2, 1, 2, 1, 2, 1]);
    });

    test("getStatus describes the queue, and subscribers hear about every change", async () => {
        const { wrapper, sent } = makeWorker();
        const idle = wrapper.getStatus();
        expect(idle).toMatchObject({ running: null, waiting: [], completed: 0, squashed: 0, failed: 0, lastDurationMs: null });
        // Same object until something changes (what useSyncExternalStore needs)
        expect(wrapper.getStatus()).toBe(idle);

        let changes = 0;
        const unsubscribe = wrapper.subscribe(() => changes++);
        const first = contour(wrapper, 1, "map-contour:a");
        contour(wrapper, 2, "map-contour:b").catch(() => {});
        const failing = contour(wrapper, 3, "map-contour:b");
        await flush();
        const busy = wrapper.getStatus();
        expect(busy).not.toBe(idle);
        expect(busy.running).toMatchObject({ command: "get_map_contours_mesh", squashKey: "map-contour:a" });
        expect(busy.waiting.map(entry => entry.squashKey)).toEqual(["map-contour:b"]);
        expect(busy.squashed).toBe(1);

        sent[0].reply("mesh 1");
        await first;
        await flush();
        sent[1].reply(null, "Exception");
        await expect(failing).rejects.toBeInstanceOf(CootCommandError);
        expect(wrapper.getStatus()).toMatchObject({ running: null, waiting: [], completed: 1, failed: 1 });
        expect(wrapper.getStatus().lastDurationMs).toBeGreaterThanOrEqual(0);
        expect(changes).toBeGreaterThan(0);

        const before = changes;
        unsubscribe();
        contour(wrapper, 4).catch(() => {});
        expect(changes).toBe(before);
    });

    test("a failed command rejects and the queue goes on", async () => {
        const { wrapper, sent } = makeWorker();
        const failing = contour(wrapper, 1);
        const exception = contour(wrapper, 2);
        const next = contour(wrapper, 3);
        await flush();

        // No reply possible (e.g. the worker failed to start)
        sent[0].fail(new CootCommandError("get_map_contours_mesh", "The coot worker failed to start"));
        await expect(failing).rejects.toBeInstanceOf(CootCommandError);
        await flush();

        // Coot raised an exception: the typed method throws, naming the command
        sent[1].reply(null, "Exception");
        await expect(exception).rejects.toMatchObject({ name: "CootCommandError", command: "get_map_contours_mesh" });
        await flush();

        sent[2].reply("mesh 3");
        await expect(next).resolves.toBe("mesh 3");
    });

    test("the next command is sent once the worker has replied, before the command centre has journaled", async () => {
        // The journal's automatic backup exports molecules with commands of its own: waiting for the whole of
        // cootCommand before sending the next command would deadlock
        let wrapper: WorkerWrapper;
        let backup: Promise<unknown>;
        const sent: string[] = [];
        const cootCommand = async (kwargs: cootCommandKwargs, doJournal?: boolean, onReplied?: () => void): Promise<WorkerResponse> => {
            sent.push(kwargs.command);
            onReplied?.();
            if (doJournal) {
                backup = wrapper.command({ command: "molecule_to_mmCIF_string", commandArgs: [0], returnType: "string" });
                await backup;
            }
            return { data: { result: { status: "Completed", result: kwargs.command } } } as WorkerResponse;
        };
        wrapper = new WorkerWrapper({ cootCommand });
        await expect(wrapper.command({ command: "flipPeptide_cid", commandArgs: [0, "//A/1"], returnType: "status" }, true)).resolves.toBe("flipPeptide_cid");
        await expect(backup).resolves.toBe("molecule_to_mmCIF_string");
        expect(sent).toEqual(["flipPeptide_cid", "molecule_to_mmCIF_string"]);
    });

    test("options.journal overrides a method's journal default", async () => {
        const journals: boolean[] = [];
        const cootCommand = async (kwargs: cootCommandKwargs, doJournal?: boolean): Promise<WorkerResponse> => {
            journals.push(doJournal);
            return { data: { result: { status: "Completed", result: 0 } } } as WorkerResponse;
        };
        const wrapper = new WorkerWrapper({ cootCommand });
        await wrapper.command({ command: "a", commandArgs: [] }, true);
        await wrapper.command({ command: "b", commandArgs: [] }, true, { journal: false });
        await wrapper.command({ command: "c", commandArgs: [] }, false, { journal: true });
        expect(journals).toEqual([true, false, true]);
    });

    test("command lists and other worker messages wait in the same queue", async () => {
        const order: string[] = [];
        let replyFirst: () => void;
        const transport = {
            cootCommand: (kwargs: cootCommandKwargs) =>
                new Promise<WorkerResponse>(resolve => {
                    order.push(kwargs.command);
                    replyFirst = () => resolve({ data: { result: { status: "Completed", result: 1 } } } as WorkerResponse);
                }),
            cootCommandList: async (commandList: cootCommandKwargs[]) => {
                order.push(`list:${commandList.length}`);
                return { data: { resultList: [] } } as unknown as WorkerResponse;
            },
            postMessage: async (kwargs: cootCommandKwargs) => {
                order.push(kwargs.message);
                return { data: { result: { mapData: "bytes" } } } as unknown as WorkerResponse;
            },
        };
        const wrapper = new WorkerWrapper(transport);
        const first = wrapper.command({ command: "first", commandArgs: [] });
        const list = wrapper.commandList([{ command: "a" }, { command: "b" }]);
        const map = wrapper.get_map(3);
        await flush();
        expect(order).toEqual(["first"]);
        replyFirst();
        await Promise.all([first, list, map]);
        expect(order).toEqual(["first", "list:2", "get_map"]);
        await expect(map).resolves.toBe("bytes");
    });
});

describe("LatestRun", () => {
    /** A draw: fetch a mesh (squashable), then "build buffers" from it */
    const drawer = (wrapper: WorkerWrapper, latest: LatestRun, built: string[]) => (imol: number) =>
        latest.run(async options => {
            const mesh = await wrapper.get_map_contours_mesh(imol, [0, 0, 0], 10, 1, "lines_mesh", options);
            built.push(mesh as unknown as string);
            return mesh;
        });

    test("an older draw whose fetch was squashed settles with the latest draw, after it has built", async () => {
        const { wrapper, sent } = makeWorker();
        const built: string[] = [];
        const draw = drawer(wrapper, new LatestRun("representation:a"), built);
        const first = draw(1);
        await flush();
        const second = draw(2);
        const third = draw(3);
        await flush();

        sent[0].reply("mesh 1");
        await flush();
        // The second draw's fetch was squashed by the third's: only 1 and 3 reach the worker
        expect(sent.map(command => command.kwargs.commandArgs[0])).toEqual([1, 3]);
        sent[1].reply("mesh 3");

        await expect(first).resolves.toBe("mesh 1");
        await expect(second).resolves.toBe("mesh 3");
        await expect(third).resolves.toBe("mesh 3");
        expect(built).toEqual(["mesh 1", "mesh 3"]);
    });

    test("a failure of the latest draw reaches the squashed ones; other errors are not swallowed", async () => {
        const { wrapper, sent } = makeWorker();
        const draw = drawer(wrapper, new LatestRun("representation:a"), []);
        const running = draw(1);
        await flush();
        const squashed = draw(2);
        const latest = draw(3);
        sent[0].reply(null, "Exception");
        await expect(running).rejects.toBeInstanceOf(CootCommandError);
        await flush();
        sent[1].reply(null, "Exception");
        await expect(latest).rejects.toMatchObject({ name: "CootCommandError" });
        await expect(squashed).rejects.toMatchObject({ name: "CootCommandError" });
    });

    test("runs with different keys do not squash each other", async () => {
        const { wrapper, sent } = makeWorker();
        const drawA = drawer(wrapper, new LatestRun("representation:a"), []);
        const drawB = drawer(wrapper, new LatestRun("representation:b"), []);
        const running = drawA(0);
        await flush();
        const a = drawA(1);
        const b = drawB(2);
        await flush();
        sent[0].reply("mesh 0");
        await flush();
        sent[1].reply("mesh 1");
        await flush();
        sent[2].reply("mesh 2");
        await expect(Promise.all([running, a, b])).resolves.toEqual(["mesh 0", "mesh 1", "mesh 2"]);
    });
});
