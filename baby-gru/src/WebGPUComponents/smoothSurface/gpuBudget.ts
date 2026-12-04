/**
 * Whether a smooth surface should be made on the GPU here, judged before it is started, and what is
 * learned when one fails: so that on a smaller GPU a surface too large for it goes to the C++ (the
 * same surface, more slowly) instead of failing part way - or, worse, losing the device the main
 * view draws with.
 *
 * WebGPU never says how much memory the GPU has, so:
 * - **The surface's need is estimated** from its grid and atoms, before anything is made
 *   (estimateGpuSurfaceBytes): the field and blur take a few grid-sized buffers at once, the contour
 *   and finish so much a vertex. Checked against what gpu/gpuMemory.ts counts, in the tests.
 * - **What is already held** is counted (gpuMemoryOf(device).live): other surfaces' fields, the
 *   scene's buffers, and the surface being replaced, which is held until the new one is made.
 * - **The budget** they are weighed against is a guess at first (DEFAULT_BUDGET: less on an
 *   integrated GPU, which shares the computer's memory), lowered when a surface fails - out of memory,
 *   or the device lost while one was being made - to a little under what that one needed, and
 *   remembered for this GPU (localStorage). So a machine fails once, not every time.
 * - **Lost devices**: after MAX_SESSION_LOSSES during surfaces, none are made on the GPU until the
 *   page is loaded again. The main view has its own limit (MoorhenWebGPUMainView: WebGL after
 *   three losses in a minute).
 */

/** The field, blur and contour, a grid point: measured 33 (1hck, 2.2M points) and 33 (3j2w, 17M). */
export const BYTES_PER_GRID_POINT = 32;
/** The contour and finish, a vertex (positions, normals, atoms, read back): measured 50 to 110. */
export const BYTES_PER_VERTEX = 150;
/**
 * Vertices of the unsplit contour per atom, times the grid spacing squared (they go with the surface's
 * area over the grid's cells): measured 7.6 (1hck) and 8.5 (3j2w). A split surface has 4 times as many.
 */
export const VERTICES_PER_ATOM = 10;

/** What a guess starts from, by kind of GPU; and the least a learned budget goes down to. */
export const DEFAULT_BUDGET = { discrete: 2 * 1024 ** 3, integrated: 1024 ** 3 };
export const MIN_BUDGET = 256 * 1024 ** 2;
/** A learned budget: this share of what the surface that failed needed, with what was held then. */
export const LEARNED_SHARE = 0.8;
/** Devices lost during surfaces before none are made on the GPU, this session. */
export const MAX_SESSION_LOSSES = 2;

/** Peak GPU bytes making a surface on `grid` from `atoms` atoms takes, over what is held already. */
export function estimateGpuSurfaceBytes(grid: { nx: number; ny: number; nz: number; spacing: number }, atoms: number, split: boolean): number {
    const points = grid.nx * grid.ny * grid.nz;
    const vertices = (VERTICES_PER_ATOM * atoms) / (grid.spacing * grid.spacing) * (split ? 4 : 1);
    return BYTES_PER_GRID_POINT * points + BYTES_PER_VERTEX * vertices;
}

/**
 * Whether the adapter (as gpu/context.ts describes it) is likely a small one sharing the computer's
 * memory: Intel's (but its Arc cards), and the phone and laptop ARM GPUs. Not Apple's, whose unified
 * memory is the computer's whole memory, and large.
 */
export function isIntegratedAdapter(adapterDescription: string): boolean {
    return /\b(intel|qualcomm|adreno|mali|arm|imagination|powervr)\b/i.test(adapterDescription)
        && !/\b(arc|dg2|alchemist|battlemage)\b/i.test(adapterDescription);
}

const STORAGE_KEY = "moorhen-gpu-surface-budget";
/** Where localStorage is not there (tests in node, a private window): remembered for the page only. */
const inPage = new Map<string, number>();

function learned(adapterDescription: string): number | null {
    try {
        const all = JSON.parse(globalThis.localStorage?.getItem(STORAGE_KEY) ?? "{}") as Record<string, number>;
        if (typeof all[adapterDescription] === "number") return all[adapterDescription];
    } catch {
        // Storage refused, or not JSON: the page's own memory.
    }
    return inPage.get(adapterDescription) ?? null;
}

function remember(adapterDescription: string, bytes: number | null): void {
    if (bytes === null) inPage.delete(adapterDescription);
    else inPage.set(adapterDescription, bytes);
    try {
        const storage = globalThis.localStorage;
        if (!storage) return;
        const all = JSON.parse(storage.getItem(STORAGE_KEY) ?? "{}") as Record<string, number>;
        if (bytes === null) delete all[adapterDescription];
        else all[adapterDescription] = bytes;
        storage.setItem(STORAGE_KEY, JSON.stringify(all));
    } catch {
        // Kept for the page only.
    }
}

export interface GpuSurfaceBudget {
    bytes: number;
    /** Lowered by a failure on this GPU (rather than the default guess). */
    learned: boolean;
}

/** The budget for surfaces on this GPU: learned from a failure, or the default for its kind. */
export function gpuSurfaceBudget(adapterDescription: string): GpuSurfaceBudget {
    const bytes = learned(adapterDescription);
    if (bytes !== null) return { bytes, learned: true };
    return { bytes: isIntegratedAdapter(adapterDescription) ? DEFAULT_BUDGET.integrated : DEFAULT_BUDGET.discrete, learned: false };
}

/** Forgets what was learned on this GPU (every GPU, without one): the default guess again. */
export function resetGpuSurfaceBudget(adapterDescription?: string): void {
    if (adapterDescription !== undefined) {
        remember(adapterDescription, null);
        return;
    }
    inPage.clear();
    try {
        globalThis.localStorage?.removeItem(STORAGE_KEY);
    } catch {
        // Nothing stored.
    }
    sessionLosses = 0;
}

let sessionLosses = 0;

/**
 * A surface failed on the GPU: `needed` bytes (held then, and its estimate), and `cause`. The budget
 * comes down to LEARNED_SHARE of that (never up, never below MIN_BUDGET). Returns the new budget.
 */
export function recordGpuSurfaceFailure(adapterDescription: string, needed: number, cause: "out of memory" | "device lost"): GpuSurfaceBudget {
    if (cause === "device lost") sessionLosses++;
    const now = gpuSurfaceBudget(adapterDescription).bytes;
    const bytes = Math.max(MIN_BUDGET, Math.min(now, Math.floor(LEARNED_SHARE * needed)));
    remember(adapterDescription, bytes);
    return { bytes, learned: true };
}

/** Whether surfaces are still made on the GPU this session (not after MAX_SESSION_LOSSES lost devices). */
export function gpuSurfacesAllowed(): boolean {
    return sessionLosses < MAX_SESSION_LOSSES;
}

export interface GpuSurfaceCheck {
    /** Make it on the GPU. */
    fits: boolean;
    held: number;
    estimate: number;
    budget: GpuSurfaceBudget;
    /** Why not, for the console. */
    reason?: string;
}

/** Whether a surface needing `estimate` bytes, with `held` held already, should be made on the GPU. */
export function checkGpuSurface(adapterDescription: string, held: number, estimate: number): GpuSurfaceCheck {
    const budget = gpuSurfaceBudget(adapterDescription);
    const mb = (bytes: number) => `${Math.round(bytes / 1024 ** 2)} MB`;
    if (!gpuSurfacesAllowed()) {
        return { fits: false, held, estimate, budget, reason: `the GPU was lost ${sessionLosses} times making surfaces this session` };
    }
    if (held + estimate > budget.bytes) {
        return {
            fits: false, held, estimate, budget,
            reason: `it needs about ${mb(estimate)} with ${mb(held)} held, over this GPU's budget of ${mb(budget.bytes)}` +
                (budget.learned ? " (learned from a surface that failed)" : ""),
        };
    }
    return { fits: true, held, estimate, budget };
}

/** One GPU surface at a time: two at once would each be weighed against the memory the other is about to take. */
let queue: Promise<unknown> = Promise.resolve();
export function oneGpuSurfaceAtATime<T>(work: () => Promise<T>): Promise<T> {
    const run = queue.then(work, work);
    queue = run.catch(() => undefined);
    return run;
}
