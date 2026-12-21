/**
 * Bundles Moorhen's own workers into MoorhenAssets/wasm, where their clients load them from at runtime:
 *
 *  - the ribbon worker (src/utils/ribbons/ribbonWorker.ts and the ribbon code it imports) into RibbonWorker.js,
 *    for ribbonWorkerClient.ts;
 *  - the surface worker (src/utils/analyticSurface/analyticSurfaceWorker.ts: the analytic molecular surface) into
 *    SurfaceWorker.js, for analyticSurfaceClient.ts.
 *
 * Built and served like Draco's decoder (copy-draco.mjs) rather than through the bundlers: one
 * plain classic-worker file beside CootWorker.js works the same for the Vite app, the webpack
 * webcomponent and library builds, and anyone serving MoorhenAssets themselves. Destinations as
 * copy-draco's: public/MoorhenAssets/wasm, and dist/public/MoorhenAssets/wasm if that exists
 * (the webcomponent dev server's public directory).
 *
 *   node scripts/build-ribbon-worker.mjs          build once (prestart, prebuild)
 *
 * The Vite dev server rebuilds them when any of their source files changes (ribbonWorkerVitePlugin, below,
 * in vite.config.mts), so a worker never runs older code than the page.
 *
 * Without a file, Moorhen still works: its client warns once and does the work on the main thread.
 */
import { build } from "esbuild";
import { access, copyFile, mkdir } from "node:fs/promises";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const root = join(here, "..");
const WORKERS = [
    { file: "RibbonWorker.js", entry: join(root, "src", "utils", "ribbons", "ribbonWorker.ts"), name: "ribbon worker" },
    { file: "SurfaceWorker.js", entry: join(root, "src", "utils", "analyticSurface", "analyticSurfaceWorker.ts"), name: "surface worker" },
];
// The source files the last build was made from (esbuild's metafile), absolute: what the dev plugin watches.
let inputs = new Set();

const exists = async path => {
    try {
        await access(path);
        return true;
    } catch {
        return false;
    }
};

export const buildRibbonWorker = async ({ quiet = false, dev = false } = {}) => {
    const built = new Set();
    for (const { file, entry, name } of WORKERS) {
        const out = join(root, "public", "MoorhenAssets", "wasm", file);
        await mkdir(dirname(out), { recursive: true });
        const result = await build({
            entryPoints: [entry],
            bundle: true,
            format: "iife",
            platform: "browser",
            target: "es2020",
            minify: true,
            sourcemap: dev ? "inline" : false,
            legalComments: "none",
            outfile: out,
            metafile: true,
            // The metafile's input paths are relative to this
            absWorkingDir: root,
            logLevel: quiet ? "error" : "warning",
        });
        for (const input of Object.keys(result.metafile.inputs)) built.add(resolve(root, input));
        const mirror = join(root, "dist", "public", "MoorhenAssets", "wasm");
        if (await exists(join(root, "dist", "public"))) {
            await mkdir(mirror, { recursive: true });
            await copyFile(out, join(mirror, file));
        }
        if (!quiet) console.log(`${name} -> ${out}`);
    }
    inputs = built;
};

/**
 * Vite plugin: build the workers when the dev server starts, and again whenever a file one is built from changes (the
 * ribbon code and the pick information code in WebGLgComponents it uses; the analytic surface code).
 */
export const ribbonWorkerVitePlugin = () => {
    let running = null;
    let again = false;
    // One build at a time; a change during a build gets one more build after it.
    const rebuild = () => {
        if (running) {
            again = true;
            return running;
        }
        running = (async () => {
            do {
                again = false;
                await buildRibbonWorker({ quiet: true, dev: true }).catch(err => console.error("worker build failed:", err.message));
            } while (again);
        })().finally(() => (running = null));
        return running;
    };
    return {
        name: "moorhen-ribbon-worker",
        apply: "serve",
        async configureServer(server) {
            await rebuild();
            server.watcher.on("change", file => {
                if (inputs.has(resolve(file))) rebuild();
            });
        },
    };
};

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
    await buildRibbonWorker();
}
