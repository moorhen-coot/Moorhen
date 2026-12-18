/**
 * Builds Moorhen's analytic molecular surface (analyticSurface.ts) in a worker of its own (analyticSurfaceWorker.ts),
 * so that the page stays responsive while a large one is made; a few atoms' is made on the main thread, where there
 * is no round trip.
 *
 * This is not Coot's worker and nothing goes through its command queue. The atoms cross (copied: they are the
 * caller's), and the surface comes back transferred.
 *
 * If the worker cannot be made or loaded (its file missing, say), everything is made on the main thread from then on,
 * with one warning - as the ribbon worker's client does (ribbonWorkerClient.ts). A surface that fails in a worker
 * that works is not tried again there: the request is rejected, and the caller draws another kind of surface.
 */
import { versionedAssetUrl } from "../versionedUrl";
import { AnalyticSurface, AnalyticSurfaceOptions, analyticSurfaceDefaults, buildAnalyticSurface } from "./analyticSurface";
import type { AnalyticSurfaceRequest, AnalyticSurfaceResponse } from "./analyticSurfaceWorkerCore";

/** The analytic surface's parameters (nothing in the app sets them yet). Read when a surface is (re)built. */
export const analyticSurfaceSetting = {
    /** The length of a triangle's edge, Å, about. */
    edge: analyticSurfaceDefaults.edge,
    /** The most a triangle's edge may turn through on its sphere or circle, radians. */
    maxAngle: analyticSurfaceDefaults.maxAngle,
    /** Use the worker at all. */
    worker: true,
    /** Surfaces of fewer atoms are made on the main thread (about 0.15 ms an atom). */
    minAtoms: 200,
};

/** What the client needs of a Worker (a fake one in tests). */
export type AnalyticSurfaceWorkerLike = {
    postMessage(message: AnalyticSurfaceRequest): void;
    onmessage: ((event: { data: AnalyticSurfaceResponse }) => void) | null;
    onerror: ((event: unknown) => void) | null;
    terminate(): void;
};

export type AnalyticSurfaceWorkerFactory = (url: string) => AnalyticSurfaceWorkerLike;

/** A request a newer draw of the same thing (the same key) has made pointless: never built, or stopped. */
export class AnalyticSurfaceSuperseded extends Error {
    constructor() {
        super("superseded by a newer surface request for the same representation");
        this.name = "AnalyticSurfaceSuperseded";
    }
}

type Job = {
    request: AnalyticSurfaceRequest;
    key: string | undefined;
    generation: number;
    resolve: (surface: AnalyticSurface) => void;
    reject: (err: unknown) => void;
};

const here = (request: AnalyticSurfaceRequest): AnalyticSurface =>
    buildAnalyticSurface(request.atoms, request.residueOf, request.probe, request.options);

/**
 * One surface in the worker at a time, the rest waiting here, so that what a newer draw has made pointless can be
 * dropped: waiting, it is never sent; being built, the worker is stopped and another started (a big surface takes
 * seconds, a worker a few milliseconds).
 */
class AnalyticSurfaceWorkerClient {
    /** The worker's file could not be loaded: surfaces are made on the main thread. */
    failed = false;
    built = 0;
    superseded = 0;
    private worker: AnalyticSurfaceWorkerLike | null = null;
    /** Whether any worker has ever answered: one that has is there, and an error of its is the surface's. */
    private answered = false;
    private nextId = 1;
    private running: Job | null = null;
    private waiting: Job[] = [];
    /** The newest generation asked for, per key. */
    private readonly newest = new Map<string, number>();

    constructor(
        readonly url: string,
        private readonly create: AnalyticSurfaceWorkerFactory
    ) {}

    /**
     * `key` names what the surface is for and `generation` counts its draws: a request older than one already made
     * with its key is rejected (AnalyticSurfaceSuperseded), as are those it is newer than. Without a key, never.
     */
    build(request: Omit<AnalyticSurfaceRequest, "id">, key?: string, generation = 0): Promise<AnalyticSurface> {
        return new Promise<AnalyticSurface>((resolve, reject) => {
            const job: Job = { request: { ...request, id: this.nextId++ }, key, generation, resolve, reject };
            if (key !== undefined) {
                const newest = this.newest.get(key);
                if (newest !== undefined && generation < newest) {
                    this.superseded++;
                    reject(new AnalyticSurfaceSuperseded());
                    return;
                }
                this.newest.set(key, generation);
                const older = (other: Job) => other.key === key && other.generation < generation;
                for (const other of this.waiting.filter(older)) {
                    this.superseded++;
                    other.reject(new AnalyticSurfaceSuperseded());
                }
                this.waiting = this.waiting.filter(other => !older(other));
                if (this.running && older(this.running)) {
                    this.superseded++;
                    this.running.reject(new AnalyticSurfaceSuperseded());
                    this.running = null;
                    this.worker?.terminate();
                    this.worker = null;
                }
            }
            this.waiting.push(job);
            this.next();
        });
    }

    /**
     * Nothing more is wanted for `key` (what it names is gone): what it has waiting or being built is rejected
     * (AnalyticSurfaceSuperseded), and the key forgotten.
     */
    drop(key: string): void {
        this.newest.delete(key);
        const its = (other: Job) => other.key === key;
        for (const other of this.waiting.filter(its)) other.reject(new AnalyticSurfaceSuperseded());
        this.waiting = this.waiting.filter(other => !its(other));
        if (this.running && its(this.running)) {
            this.running.reject(new AnalyticSurfaceSuperseded());
            this.running = null;
            this.worker?.terminate();
            this.worker = null;
            this.next();
        }
    }

    dispose(): void {
        this.worker?.terminate();
        this.worker = null;
        this.failed = true;
        const jobs = this.running ? [this.running, ...this.waiting] : this.waiting;
        this.running = null;
        this.waiting = [];
        for (const job of jobs) job.reject(new Error("surface worker disposed"));
    }

    /** Send the worker the next surface waiting, if it is free; without a worker, make all of them here. */
    private next(): void {
        while (!this.running && this.waiting.length > 0) {
            const job = this.waiting.shift()!;
            if (!this.start()) {
                this.runHere(job);
                continue;
            }
            this.running = job;
            try {
                this.worker!.postMessage(job.request);
            } catch (err) {
                this.running = null;
                job.reject(err);
            }
        }
    }

    private start(): AnalyticSurfaceWorkerLike | null {
        if (this.worker || this.failed) return this.worker;
        try {
            const worker = this.create(this.url);
            worker.onmessage = event => {
                if (this.worker === worker) this.receive(event.data);
            };
            worker.onerror = event => {
                if (this.worker === worker) this.broke(event);
            };
            this.worker = worker;
        } catch (err) {
            this.unavailable(err);
        }
        return this.worker;
    }

    private runHere(job: Job): void {
        try {
            job.resolve(here(job.request));
        } catch (err) {
            job.reject(err);
        }
    }

    /** No worker can be had (its file is missing, say): surfaces are made on the main thread from now on. */
    private unavailable(reason: unknown): void {
        if (this.failed) return;
        this.failed = true;
        console.warn(`Moorhen: the surface worker (${this.url}) is not available; making surfaces on the main thread.`, reason);
        this.worker?.terminate();
        this.worker = null;
    }

    /**
     * The worker raised an error of its own. One that has never answered could not be loaded: see unavailable, and
     * the surface it was sent is made here. One that has was lost to that surface (out of memory, say), which fails
     * rather than being made again on the main thread; the next surface starts another worker.
     */
    private broke(reason: unknown): void {
        const job = this.running;
        this.running = null;
        if (!this.answered) {
            this.unavailable(reason);
            if (job) this.runHere(job);
        } else {
            this.worker?.terminate();
            this.worker = null;
            job?.reject(new Error("the surface worker failed while building a surface", { cause: reason }));
        }
        this.next();
    }

    private receive(response: AnalyticSurfaceResponse): void {
        this.answered = true;
        const job = this.running;
        if (!job || job.request.id !== response.id) return;
        this.running = null;
        if (response.kind === "built") {
            this.built++;
            job.resolve(response.surface);
        } else {
            // The surface could not be made, and would not be here either: the caller draws another kind
            job.reject(new Error(`the analytic surface could not be built: ${response.message}`));
        }
        this.next();
    }
}

const defaultFactory: AnalyticSurfaceWorkerFactory | null =
    typeof Worker !== "undefined" ? url => new Worker(url) as unknown as AnalyticSurfaceWorkerLike : null;
let factory: AnalyticSurfaceWorkerFactory | null = defaultFactory;
let client: AnalyticSurfaceWorkerClient | null = null;

/**
 * Use this to make the worker (tests: a fake), or null for none; undefined puts back the browser's Worker. Drops the
 * current worker.
 */
export const setAnalyticSurfaceWorkerFactory = (create: AnalyticSurfaceWorkerFactory | null | undefined): void => {
    client?.dispose();
    client = null;
    factory = create === undefined ? defaultFactory : create;
};

/** How many surfaces the worker has built (null if none has been made). */
export const analyticSurfaceWorkerBuilt = (): number | null => (client ? client.built : null);

/** How many requests a newer one has replaced (null if no worker has been made). */
export const analyticSurfaceWorkerSuperseded = (): number | null => (client ? client.superseded : null);

/**
 * Nothing more is wanted for `key` (the representation it names is gone): its surfaces waiting or being built are
 * dropped, their requests rejected with AnalyticSurfaceSuperseded.
 */
export const dropAnalyticSurfaceBuilds = (key: string): void => client?.drop(key);

/** Where the worker is served from: beside Coot's and the ribbon worker, under the asset prefix. */
const workerUrl = (urlPrefix?: string): string => {
    const prefix = urlPrefix && urlPrefix.length > 0 ? urlPrefix : "MoorhenAssets";
    const base = typeof window !== "undefined" && window.location?.href ? window.location.href : "http://localhost/";
    return versionedAssetUrl(new URL(`${prefix}/wasm/SurfaceWorker.js`, base).href);
};

/**
 * buildAnalyticSurface, in the surface worker for analyticSurfaceSetting.minAtoms atoms or more, here otherwise (or
 * without a worker). `atoms`: x, y, z and radius per atom; neither it nor `residueOf` is changed or taken.
 *
 * `key` names the drawing the surface is for (a representation) and `generation` counts that drawing's draws: a
 * request an older draw makes once a newer one has asked is rejected with AnalyticSurfaceSuperseded, as is anything
 * of an older draw's still waiting or being built. Without a key, never. A surface the worker fails to build is
 * rejected too, not made again on the main thread.
 */
export const buildAnalyticSurfaceInBackground = async (
    atoms: Float32Array,
    residueOf: Int32Array,
    probe: number,
    options: AnalyticSurfaceOptions = {},
    where: { urlPrefix?: string; key?: string; generation?: number } = {}
): Promise<AnalyticSurface> => {
    const request = {
        atoms,
        residueOf,
        probe,
        options: { edge: analyticSurfaceSetting.edge, maxAngle: analyticSurfaceSetting.maxAngle, ...options },
    };
    if (!analyticSurfaceSetting.worker || !factory || atoms.length / 4 < analyticSurfaceSetting.minAtoms)
        return here({ ...request, id: 0 });
    if (!client) client = new AnalyticSurfaceWorkerClient(workerUrl(where.urlPrefix), factory);
    if (client.failed) return here({ ...request, id: 0 });
    return client.build(request, where.key, where.generation);
};
