import react from "@vitejs/plugin-react";
import path from "path";
import { defineConfig } from "vite";
import checker from "vite-plugin-checker";
//@ts-ignore
import crossOriginIsolation from "vite-plugin-cross-origin-isolation";
// import { VitePWA } from "vite-plugin-pwa";
import svgr from "vite-plugin-svgr";
// @ts-ignore - a plain .mjs script
import { ribbonWorkerVitePlugin } from "./scripts/build-ribbon-worker.mjs";


const enableTypeCheck = process.env.MOORHEN_TYPECHECK === "1";
const enableCompilerDiagnostics = process.env.MOORHEN_COMPILER_DIAGNOSTICS === "1";

export default defineConfig({
    resolve: {
        alias: {
            "@": path.resolve(import.meta.dirname, "./src"),
        },
    },
    css: {
        preprocessorOptions: {
            scss: {},
        },
    },
    plugins: [

        svgr({
            include: "**/*.svg",
            svgrOptions: {
                exportType: "default",
                dimensions: false,
                svgo: true,
                svgoConfig: {
                    plugins: [
                        {
                            name: "preset-default",
                            params: {
                                overrides: {
                                    removeViewBox: false,
                                    cleanupIds: false,
                                },
                            },
                        },
                        "removeDimensions",
                        "removeComments",
                        "removeMetadata",
                        "removeUselessDefs",
                    ],
                },
            },
        }),
        // React Compiler via the Rust/Oxc port (experimental). The old `babel` option is
        // silently ignored by plugin-react >= 6, so don't reintroduce it here.
        // Set MOORHEN_COMPILER_DIAGNOSTICS=1 to log recoverable compiler warnings.
        react({ compiler: { logDiagnostics: enableCompilerDiagnostics } }),
        crossOriginIsolation(),
        // Keeps MoorhenAssets/wasm/RibbonWorker.js built from the current ribbon code while serving
        ribbonWorkerVitePlugin(),
        ...(enableTypeCheck
            ? [
                  checker({
                      typescript: {
                          root: "./",
                          tsconfigPath: "tsconfig.json",
                      },
                  }),
              ]
            : []),
        // VitePWA({
        //     registerType: "autoUpdate",
        //     workbox: {
        //         maximumFileSizeToCacheInBytes: 30 * 1024 * 1024,
        //     },
        //     devOptions: {
        //         enabled: true,
        //         type: "module",
        //     },
        //     manifest: {
        //         name: "Moorhen",
        //         short_name: "Moorhen",
        //         description: "Moorhen is a molecular graphics web application based on the Coot desktop program.",
        //         theme_color: "#000000",
        //         background_color: "#ffffff",
        //         display: "standalone",
        //         scope: "/",
        //         start_url: "/",
        //         icons: [
        //             {
        //                 src: "/baby-gru/favicon.ico",
        //                 sizes: "64x64 32x32 24x24 16x16",
        //                 type: "image/x-icon",
        //                 purpose: "any",
        //             },
        //             {
        //                 src: "/baby-gru/logo44.png",
        //                 type: "image/png",
        //                 sizes: "44x44",
        //                 purpose: "any",
        //             },
        //             {
        //                 src: "/baby-gru/logo71.png",
        //                 type: "image/png",
        //                 sizes: "71x71",
        //                 purpose: "any",
        //             },
        //             {
        //                 src: "/baby-gru/logo150.png",
        //                 type: "image/png",
        //                 sizes: "150x150",
        //                 purpose: "any",
        //             },
        //             {
        //                 src: "/baby-gru/logo192.png",
        //                 type: "image/png",
        //                 sizes: "192x192",
        //                 purpose: "any",
        //             },
        //             {
        //                 src: "/baby-gru/logo310x150.png",
        //                 type: "image/png",
        //                 sizes: "310x150",
        //                 purpose: "any",
        //             },
        //             {
        //                 src: "/baby-gru/logo310.png",
        //                 type: "image/png",
        //                 sizes: "310x310",
        //                 purpose: "any",
        //             },
        //             {
        //                 src: "/baby-gru/logo50.png",
        //                 type: "image/png",
        //                 sizes: "50x50",
        //                 purpose: "any",
        //             },
        //             {
        //                 src: "/baby-gru/logo512.png",
        //                 type: "image/png",
        //                 sizes: "512x512",
        //                 purpose: "any",
        //             },
        //             {
        //                 src: "/baby-gru/splash620x300.png",
        //                 type: "image/png",
        //                 sizes: "620x300",
        //                 purpose: "any",
        //             },
        //         ],
        //     },
        // }),
        {
            name: "configure-response-headers",
            configureServer: server => {
                server.middlewares.use((_req, res, next) => {
                    res.setHeader("Cross-Origin-Opener-Policy", "same-origin");
                    res.setHeader("Cross-Origin-Embedder-Policy", "require-corp");
                    next();
                });
            },
        },
    ],
    server: {
        headers: {
            "Cross-Origin-Opener-Policy": "same-origin",
            "Cross-Origin-Embedder-Policy": "require-corp",
        },
        watch: {
            ignored: [
                "**/public/MoorhenAssets/monomers/**",
                "**/public/MoorhenAssets/wasm/**",
                "**/public/MoorhenAssets/data.tar.gz",
                "**/public/pixmaps/**",
                "**/public/MoorhenAssets/tutorials/**",
            ],
        },
        hmr: {
            overlay: true,
        },
    },
    logLevel: "info", // can be 'info', 'warn', 'error', or 'silent'
    // Remove the lib build configuration for PWA mode
    build: {
        lib: {
            entry: "./src/moorhen.ts",
            name: "Moorhen",
            fileName: "moorhen",
        },
        minify: true,
        sourcemap: "inline",
        rollupOptions: {
            external: ["react", "react-dom"],
            // output: {
            //     manualChunks: {
            //         // vendor: ["react", "react-dom"],
            //     },
            // },
        },
        chunkSizeWarningLimit: 1000,
        target: "esnext",
    },
    base: "./",
    optimizeDeps: {
        exclude: ["iris-validation-backend"],
        // Only imported dynamically (movie export), so the dev server wouldn't find it when it
        // pre-bundles dependencies at start-up. Without this it is discovered on first use,
        // re-optimised, and the page's in-flight import of the old version fails.
        include: ["mediabunny"],
    },
});