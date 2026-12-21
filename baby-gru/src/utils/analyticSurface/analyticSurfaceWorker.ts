/**
 * The surface worker: Moorhen's analytic molecular surface (analyticSurface.ts) built off the main thread, so that
 * the page stays responsive while a large one is made. Bundled by scripts/build-ribbon-worker.mjs into
 * MoorhenAssets/wasm/SurfaceWorker.js; driven by analyticSurfaceClient.ts. Nothing to do with Coot or its worker.
 */
import {
    AnalyticSurfaceRequest,
    AnalyticSurfaceResponse,
    analyticSurfaceTransferables,
    handleAnalyticSurfaceRequest,
} from "./analyticSurfaceWorkerCore";

const scope = self as unknown as {
    onmessage: ((event: MessageEvent<AnalyticSurfaceRequest>) => void) | null;
    postMessage: (message: AnalyticSurfaceResponse, transfer: Transferable[]) => void;
};

scope.onmessage = event => {
    const response = handleAnalyticSurfaceRequest(event.data);
    scope.postMessage(response, analyticSurfaceTransferables(response));
};
