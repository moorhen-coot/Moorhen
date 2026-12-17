/**
 * Builds Moorhen's analytic molecular surface (analyticSurface.ts) in a worker of its own (analyticSurfaceWorker.ts),
 * so that the page stays responsive while a large one is made; a few atoms' is made on the main thread, where there
 * is no round trip.
 *
 * This is not Coot's worker and nothing goes through its command queue. The atoms cross (copied: they are the
 * caller's), and the surface comes back transferred.
 *
 * If the worker cannot be made or fails (its file missing, say), everything is made on the main thread from then on,
 * with one warning - as the ribbon worker's client does (ribbonWorkerClient.ts).
 */
import { versionedAssetUrl } from "../versionedUrl";
import { AnalyticSurface, AnalyticSurfaceOptions, analyticSurfaceDefaults, buildAnalyticSurface } from "./analyticSurface";
import type { AnalyticSurfaceRequest, AnalyticSurfaceResponse } from "./analyticSurfaceWorkerCore";

/** The analytic surface's parameters (dev menu). Read when a surface is (re)built. */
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

type Job = { request: AnalyticSurfaceRequest; resolve: (surface: AnalyticSurface) => void; reject: (err: unknown) => void };

const here = (request: AnalyticSurfaceRequest): AnalyticSurface =>
    buildAnalyticSurface(request.atoms, request.residueOf, request.probe, request.options);

class AnalyticSurfaceWorkerClient {
    failed = false;
    built = 0;
    private worker: AnalyticSurfaceWorkerLike | null = null;
    private nextId = 1;
    private readonly inFlight = new Map<number, Job>();

    constructor(
        readonly url: string,
        private readonly create: AnalyticSurfaceWorkerFactory
    ) {}

    build(request: Omit<AnalyticSurfaceRequest, "id">): Promise<AnalyticSurface> {
        return new Promise<AnalyticSurface>((resolve, reject) => {
            const job: Job = { request: { ...request, id: this.nextId++ }, resolve, reject };
            if (!this.start()) {
                this.runHere(job);
                return;
            }
            this.inFlight.set(job.request.id, job);
            try {
                this.worker!.postMessage(job.request);
            } catch (err) {
                console.warn("Moorhen: a surface could not be sent to the surface worker; making it on the main thread.", err);
                this.inFlight.delete(job.request.id);
                this.runHere(job);
            }
        });
    }

    dispose(): void {
        this.worker?.terminate();
        this.worker = null;
        this.failed = true;
        for (const job of this.inFlight.values()) job.reject(new Error("surface worker disposed"));
        this.inFlight.clear();
    }

    private start(): AnalyticSurfaceWorkerLike | null {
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
        try {
            job.resolve(here(job.request));
        } catch (err) {
            job.reject(err);
        }
    }

    /** The worker could not be made, or broke: everything waiting, and everything from now on, is made here. */
    private fail(reason: unknown): void {
        if (this.failed) return;
        this.failed = true;
        console.warn(`Moorhen: the surface worker (${this.url}) is not available; making surfaces on the main thread.`, reason);
        this.worker?.terminate();
        this.worker = null;
        const jobs = [...this.inFlight.values()];
        this.inFlight.clear();
        for (const job of jobs) this.runHere(job);
    }

    private receive(response: AnalyticSurfaceResponse): void {
        const job = this.inFlight.get(response.id);
        if (!job) return;
        this.inFlight.delete(response.id);
        if (response.kind === "built") {
            this.built++;
            job.resolve(response.surface);
        } else {
            // An error in the worker: make it here, so that the error (or the surface) is the main thread's own
            this.runHere(job);
        }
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

/** Where the worker is served from: beside Coot's and the ribbon worker, under the asset prefix. */
const workerUrl = (urlPrefix?: string): string => {
    const prefix = urlPrefix && urlPrefix.length > 0 ? urlPrefix : "MoorhenAssets";
    const base = typeof window !== "undefined" && window.location?.href ? window.location.href : "http://localhost/";
    return versionedAssetUrl(new URL(`${prefix}/wasm/SurfaceWorker.js`, base).href);
};

/**
 * buildAnalyticSurface, in the surface worker for analyticSurfaceSetting.minAtoms atoms or more, here otherwise (or
 * without a worker). `atoms`: x, y, z and radius per atom; neither it nor `residueOf` is changed or taken.
 */
export const buildAnalyticSurfaceInBackground = async (
    atoms: Float32Array,
    residueOf: Int32Array,
    probe: number,
    options: AnalyticSurfaceOptions = {},
    where: { urlPrefix?: string } = {}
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
    return client.build(request);
};
