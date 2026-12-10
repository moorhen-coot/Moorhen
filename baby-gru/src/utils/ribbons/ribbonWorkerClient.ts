/**
 * Builds Moorhen's own ribbons for big molecules in a worker of their own (ribbonWorker.ts), so
 * that the page stays responsive while, say, a ribbon slider is dragged across a large structure;
 * small molecules are drawn on the main thread as before, where there is no round trip.
 *
 * This is not Coot's worker and nothing goes through its command queue. What crosses:
 *  - a molecule's trace, once (the worker keeps it under an id), then only that id;
 *  - the build options, with any CID the TS matcher cannot read resolved here first (gemmi lives
 *    on this side);
 *  - the mesh back, transferred, not copied.
 *
 * Latest wins per key: a request made while an earlier one with the same key is being built waits,
 * and replaces any request already waiting (which is rejected with RibbonWorkerSuperseded), so a
 * burst of slider values builds the first and the last, never a backlog.
 *
 * If the worker cannot be made or fails (its file missing, say), everything is drawn on the main
 * thread from then on, with one warning.
 */
import type { OwnedMeshPickInfo } from "../../WebGLgComponents/ownedMeshPick";
import { versionedAssetUrl } from "../versionedUrl";
import { parseMultiCid } from "./cidMatcher";
import { RibbonBuildOptions, RibbonBuildResult, buildRibbonMesh } from "./ribbonBuilder";
import { RibbonTrace } from "./ribbonTrace";
import { RibbonWorkerOptions, RibbonWorkerRequest, RibbonWorkerResponse } from "./ribbonWorkerCore";

/**
 * A built ribbon, and its pick information when the worker was asked for it and made it (undefined when not: built
 * here, it is the caller's to make).
 */
export type RibbonBuildResultWithPicking = RibbonBuildResult & { pickInfo?: OwnedMeshPickInfo | null };

export const ribbonWorkerSettings = {
    /** Use the worker at all. */
    enabled: true,
    /**
     * Molecules with fewer residues are built on the main thread. A slider step costs about 8 µs a residue (ribbon and
     * stick bases, warm), so around here a build starts to take more than a frame.
     */
    minResidues: 1500,
};

/** What the client needs of a Worker (a fake one in tests). */
export type RibbonWorkerLike = {
    postMessage(message: RibbonWorkerRequest): void;
    onmessage: ((event: { data: RibbonWorkerResponse }) => void) | null;
    onerror: ((event: unknown) => void) | null;
    terminate(): void;
};

export type RibbonWorkerFactory = (url: string) => RibbonWorkerLike;

export class RibbonWorkerSuperseded extends Error {
    constructor() {
        super("superseded by a newer ribbon request for the same representation");
        this.name = "RibbonWorkerSuperseded";
    }
}

type Job = {
    id: number;
    key?: string;
    trace: RibbonTrace;
    traceId: number;
    options: RibbonWorkerOptions;
    pickInfo: boolean;
    fallback: () => Promise<RibbonBuildResult>;
    resolve: (result: RibbonBuildResultWithPicking) => void;
    reject: (err: unknown) => void;
    resentTrace: boolean;
};

export type RibbonWorkerStats = { posted: number; built: number; superseded: number; fallbacks: number; tracesSent: number };

class RibbonWorkerClient {
    failed = false;
    readonly stats: RibbonWorkerStats = { posted: 0, built: 0, superseded: 0, fallbacks: 0, tracesSent: 0 };
    private worker: RibbonWorkerLike | null = null;
    private nextId = 1;
    private nextTraceId = 1;
    private readonly traceIds = new WeakMap<RibbonTrace, number>();
    private readonly sentTraces = new Set<number>();
    private readonly inFlight = new Map<number, Job>();
    private readonly runningByKey = new Map<string, number>();
    private readonly waitingByKey = new Map<string, Job>();

    constructor(
        readonly url: string,
        private readonly create: RibbonWorkerFactory
    ) {}

    build(
        trace: RibbonTrace,
        options: RibbonWorkerOptions,
        key: string | undefined,
        pickInfo: boolean,
        fallback: () => Promise<RibbonBuildResult>
    ) {
        return new Promise<RibbonBuildResultWithPicking>((resolve, reject) => {
            let traceId = this.traceIds.get(trace);
            if (traceId === undefined) {
                traceId = this.nextTraceId++;
                this.traceIds.set(trace, traceId);
            }
            const job: Job = { id: this.nextId++, key, trace, traceId, options, pickInfo, fallback, resolve, reject, resentTrace: false };
            if (!this.start()) {
                this.runHere(job);
                return;
            }
            if (key !== undefined && this.runningByKey.has(key)) {
                const older = this.waitingByKey.get(key);
                if (older) {
                    this.stats.superseded++;
                    older.reject(new RibbonWorkerSuperseded());
                }
                this.waitingByKey.set(key, job);
                return;
            }
            this.post(job);
        });
    }

    dispose(): void {
        this.worker?.terminate();
        this.worker = null;
        this.failed = true;
        for (const job of [...this.inFlight.values(), ...this.waitingByKey.values()]) job.reject(new Error("ribbon worker disposed"));
        this.inFlight.clear();
        this.waitingByKey.clear();
        this.runningByKey.clear();
    }

    private start(): RibbonWorkerLike | null {
        if (this.worker || this.failed) return this.worker;
        try {
            const worker = this.create(this.url);
            worker.onmessage = event => this.receive(event.data);
            worker.onerror = event => this.fail(event);
            this.worker = worker;
        } catch (err) {
            this.fail(err);
        }
        return this.worker;
    }

    private runHere(job: Job): void {
        this.stats.fallbacks++;
        job.fallback().then(job.resolve, job.reject);
    }

    /** The worker could not be made, or broke: everything waiting, and everything from now on, is drawn here. */
    private fail(reason: unknown): void {
        if (this.failed) return;
        this.failed = true;
        console.warn(`Moorhen: the ribbon worker (${this.url}) is not available; drawing ribbons on the main thread.`, reason);
        this.worker?.terminate();
        this.worker = null;
        const jobs = [...this.inFlight.values(), ...this.waitingByKey.values()];
        this.inFlight.clear();
        this.waitingByKey.clear();
        this.runningByKey.clear();
        for (const job of jobs) this.runHere(job);
    }

    private post(job: Job, withTrace = !this.sentTraces.has(job.traceId)): void {
        if (job.key !== undefined) this.runningByKey.set(job.key, job.id);
        this.inFlight.set(job.id, job);
        this.sentTraces.add(job.traceId);
        this.stats.posted++;
        if (withTrace) this.stats.tracesSent++;
        try {
            this.worker!.postMessage({
                id: job.id,
                traceId: job.traceId,
                trace: withTrace ? job.trace : undefined,
                options: job.options,
                pickInfo: job.pickInfo,
            });
        } catch (err) {
            // Options that cannot be cloned (not expected: plain data): this one is built here
            console.warn("Moorhen: a ribbon could not be sent to the ribbon worker; drawing it on the main thread.", err);
            this.inFlight.delete(job.id);
            if (job.key !== undefined && this.runningByKey.get(job.key) === job.id) this.runningByKey.delete(job.key);
            this.runHere(job);
        }
    }

    private receive(response: RibbonWorkerResponse): void {
        const job = this.inFlight.get(response.id);
        if (!job) return;
        this.inFlight.delete(response.id);
        if (response.kind === "needTrace" && !job.resentTrace) {
            // The worker has let this molecule's trace go: send it again, in the same place in the queue
            job.resentTrace = true;
            this.post(job, true);
            return;
        }
        if (job.key !== undefined && this.runningByKey.get(job.key) === job.id) {
            this.runningByKey.delete(job.key);
            const next = this.waitingByKey.get(job.key);
            if (next) {
                this.waitingByKey.delete(job.key);
                this.post(next);
            }
        }
        if (response.kind === "built") {
            this.stats.built++;
            job.resolve(job.pickInfo ? { ...response.result, pickInfo: response.pickInfo ?? null } : response.result);
        } else {
            // An error in the worker: build here, so that the error (or the drawing) is the main thread's own
            this.runHere(job);
        }
    }
}

const defaultFactory: RibbonWorkerFactory | null =
    typeof Worker !== "undefined" ? url => new Worker(url) as unknown as RibbonWorkerLike : null;
let factory: RibbonWorkerFactory | null = defaultFactory;
let client: RibbonWorkerClient | null = null;

/**
 * Use this to make the worker (tests: a fake), or null for none; undefined puts back the browser's Worker. Drops the
 * current worker.
 */
export const setRibbonWorkerFactory = (create: RibbonWorkerFactory | null | undefined): void => {
    client?.dispose();
    client = null;
    factory = create === undefined ? defaultFactory : create;
};

/** What the worker has done so far (null if none has been made). */
export const ribbonWorkerStats = (): RibbonWorkerStats | null => (client ? { ...client.stats } : null);

/**
 * Where the worker is served from: beside Coot's, under the asset prefix, as gltfDracoDecoder finds its decoder
 * (an empty prefix means "MoorhenAssets", relative to the page).
 */
const workerUrl = (urlPrefix?: string): string => {
    const prefix = urlPrefix && urlPrefix.length > 0 ? urlPrefix : "MoorhenAssets";
    const base = typeof window !== "undefined" && window.location?.href ? window.location.href : "http://localhost/";
    return versionedAssetUrl(new URL(`${prefix}/wasm/RibbonWorker.js`, base).href);
};

/** The CIDs in the options that the TS matcher cannot read, resolved with options.resolveCid, as ribbonBuilder would. */
const resolveUnreadableCids = async (options: RibbonBuildOptions): Promise<Record<string, string[]> | undefined> => {
    if (!options.resolveCid) return undefined;
    const cids = [options.selection, ...(options.excluded ?? []), options.restrict ?? "", ...options.colourRules.map(rule => rule.cid)];
    const resolved: Record<string, string[]> = {};
    let any = false;
    for (const cid of cids) {
        for (const part of (cid ?? "").split("||")) {
            if (part.trim() === "" || part in resolved) continue;
            const parsed = parseMultiCid(part);
            if (parsed && parsed.length === 1) continue;
            resolved[part] = [...(await options.resolveCid(part))];
            any = true;
        }
    }
    return any ? resolved : undefined;
};

/**
 * buildRibbonMesh, in the ribbon worker for a molecule of ribbonWorkerSettings.minResidues residues or more, here
 * otherwise (or without a worker). `key` names the drawing a request is for (a representation): a request with the
 * key of one being built waits, and replaces one waiting (see RibbonWorkerSuperseded). Without a key, never replaced.
 * With `pickInfo`, the worker makes the mesh's pick information too (result.pickInfo); built here, there is none, and
 * the caller makes it.
 */
export const buildRibbonMeshInBackground = async (
    trace: RibbonTrace,
    options: RibbonBuildOptions,
    where: { urlPrefix?: string; key?: string; pickInfo?: boolean } = {}
): Promise<RibbonBuildResultWithPicking> => {
    const here = () => buildRibbonMesh(trace, options);
    if (!ribbonWorkerSettings.enabled || !factory || trace.residueCount < ribbonWorkerSettings.minResidues) return here();
    if (!client) client = new RibbonWorkerClient(workerUrl(where.urlPrefix), factory);
    if (client.failed) return here();
    const { resolveCid: _resolveCid, ...transferable } = options;
    const resolvedCids = await resolveUnreadableCids(options);
    return client.build(trace, { ...transferable, resolvedCids }, where.key, !!where.pickInfo, here);
};
