/**
 * What the surface worker (analyticSurfaceWorker.ts) does with a request, apart from the messaging, so that it can
 * be tested without a Worker: build the surface, exactly as the main thread would, and say which buffers to hand
 * back.
 */
import { AnalyticSurface, AnalyticSurfaceOptions, buildAnalyticSurface } from "./analyticSurface";

export type AnalyticSurfaceRequest = {
    id: number;
    /** x, y, z and radius per atom. */
    atoms: Float32Array;
    residueOf: Int32Array;
    probe: number;
    options: AnalyticSurfaceOptions;
};

export type AnalyticSurfaceResponse =
    { id: number; kind: "built"; surface: AnalyticSurface } | { id: number; kind: "error"; message: string };

export const handleAnalyticSurfaceRequest = (request: AnalyticSurfaceRequest): AnalyticSurfaceResponse => {
    try {
        return {
            id: request.id,
            kind: "built",
            surface: buildAnalyticSurface(request.atoms, request.residueOf, request.probe, request.options),
        };
    } catch (err) {
        return { id: request.id, kind: "error", message: err instanceof Error ? err.message : String(err) };
    }
};

/** The buffers of a built surface, to transfer rather than copy. */
export const analyticSurfaceTransferables = (response: AnalyticSurfaceResponse): ArrayBuffer[] => {
    if (response.kind !== "built") return [];
    const s = response.surface;
    const buffers = new Set<ArrayBuffer>();
    for (const a of [s.positions, s.normals, s.indices, s.atom, s.other, s.weight, s.near, s.nearGap, s.patch])
        buffers.add(a.buffer as ArrayBuffer);
    return [...buffers];
};
