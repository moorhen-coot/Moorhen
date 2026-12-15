/**
 * The ribbon worker: Moorhen's own ribbons (ribbonBuilder.ts) built off the main thread, for big
 * molecules, so that dragging a ribbon slider does not stall the page. Bundled by
 * scripts/build-ribbon-worker.mjs into MoorhenAssets/wasm/RibbonWorker.js; driven by
 * ribbonWorkerClient.ts. Nothing to do with Coot or its worker.
 */
import { RibbonWorkerCore, RibbonWorkerRequest, ribbonTransferables } from "./ribbonWorkerCore";

const core = new RibbonWorkerCore();
const scope = self as unknown as {
    onmessage: ((event: MessageEvent<RibbonWorkerRequest>) => void) | null;
    postMessage: (message: unknown, transfer: Transferable[]) => void;
};

scope.onmessage = async event => {
    const response = await core.handle(event.data);
    scope.postMessage(response, ribbonTransferables(response));
};
