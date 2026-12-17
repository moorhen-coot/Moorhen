import { test } from "@playwright/test";
import { startAndGetInstance } from "./helpers";
import { surfaceOpacityMovie } from "./movieOpacityCase";

/**
 * The same representation at another opacity in the next keyframe, with the main view drawn by WebGPU: see
 * movieOpacityCase.ts. Runs in the chromium-webgpu and firefox-webgpu projects, and skips where there is no WebGPU.
 */
for (const edgeDense of [false, true]) {
    const title = edgeDense
        ? "a movie takes a surface from solid to 80% opacity and denser at the edge, as that surface (WebGPU)"
        : "a movie takes a surface from solid to 80% opacity as one surface (WebGPU)";
    test(title, async ({ page, browser }) => {
        test.setTimeout(300_000);
        // Whether WebGPU can draw here, asked of a page of its own: the case starts its own
        const probe = await browser.newPage();
        const moorhen = await startAndGetInstance(probe);
        const unavailable = await probe.evaluate(async targetId => {
            const host = document.getElementById(targetId) as any;
            return (await host.getMoorhenInstance()).webGPU.deviceUnavailableReason();
        }, moorhen.elementId);
        await probe.close();
        test.skip(unavailable !== null, `No WebGPU: ${unavailable}`);
        await surfaceOpacityMovie(page, edgeDense);
    });
}
