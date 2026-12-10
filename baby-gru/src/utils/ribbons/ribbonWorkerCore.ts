/**
 * What the ribbon worker (ribbonWorker.ts) does with a request, apart from the messaging, so that it
 * can be tested without a Worker: build a ribbon mesh with ribbonBuilder, exactly as the main
 * thread would, and say which buffers to hand back.
 *
 * A molecule's trace is sent once and kept here under an id (the client numbers traces), so a
 * redraw sends only the id and the options; a trace no longer kept is asked for again.
 */
import { RibbonBuildOptions, RibbonBuildResult, buildRibbonMesh } from "./ribbonBuilder";
import { RibbonTrace } from "./ribbonTrace";

/** The build options as they cross to the worker: no functions, and CIDs the worker cannot read already resolved. */
export type RibbonWorkerOptions = Omit<RibbonBuildOptions, "resolveCid"> & {
    /** For each CID the TS matcher cannot read: the guide atoms it selects, as atomKey() strings. */
    resolvedCids?: Record<string, string[]>;
};

export type RibbonWorkerRequest = {
    id: number;
    traceId: number;
    /** Sent the first time, and again when the worker asks for it. */
    trace?: RibbonTrace;
    options: RibbonWorkerOptions;
};

export type RibbonWorkerResponse =
    | { id: number; kind: "built"; result: RibbonBuildResult; ms: number }
    | { id: number; kind: "needTrace" }
    | { id: number; kind: "error"; message: string };

/** Traces kept in the worker: a few molecules' worth. */
export const RIBBON_WORKER_TRACES = 8;

export class RibbonWorkerCore {
    private readonly traces = new Map<number, RibbonTrace>();

    /** The traces kept, oldest first (for tests). */
    get traceIds(): number[] {
        return [...this.traces.keys()];
    }

    async handle(request: RibbonWorkerRequest): Promise<RibbonWorkerResponse> {
        const { id, traceId } = request;
        let trace = request.trace;
        if (trace) {
            this.traces.delete(traceId);
            this.traces.set(traceId, trace);
            while (this.traces.size > RIBBON_WORKER_TRACES) this.traces.delete(this.traces.keys().next().value as number);
        } else {
            trace = this.traces.get(traceId);
            if (!trace) return { id, kind: "needTrace" };
            // Most recently used last.
            this.traces.delete(traceId);
            this.traces.set(traceId, trace);
        }
        try {
            const { resolvedCids, ...options } = request.options;
            const resolved = resolvedCids ?? {};
            const start = performance.now();
            const result = await buildRibbonMesh(trace, { ...options, resolveCid: async cid => new Set(resolved[cid] ?? []) });
            return { id, kind: "built", result, ms: performance.now() - start };
        } catch (err) {
            return { id, kind: "error", message: err instanceof Error ? err.message : String(err) };
        }
    }
}

/** The buffers of a built mesh, to transfer rather than copy (each once: arrays may share one). */
export const ribbonTransferables = (response: RibbonWorkerResponse): ArrayBuffer[] => {
    if (response.kind !== "built") return [];
    const m = response.result.mesh;
    const buffers = new Set<ArrayBuffer>();
    for (const a of [m.positions, m.normals, m.colours, m.indices, m.vertexOwners]) buffers.add(a.buffer as ArrayBuffer);
    return [...buffers];
};
