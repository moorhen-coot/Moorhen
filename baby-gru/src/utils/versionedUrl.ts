import { assetVersion, styleVersion } from "../assetVersion";

const withVersion = (url: string, id: string): string => `${url}${url.includes("?") ? "&" : "?"}v=${id}`;

/**
 * The URL of a file Moorhen loads at runtime from its asset directory, with the id of this
 * build's assets appended as `?v=<id>`.
 *
 * The files keep the same name from one build to the next, so a browser may otherwise go on
 * using a cached copy from an older build. The id changes when the files do (it is written by
 * scripts/create-asset-version.mjs), which gives a changed file a new URL.
 *
 * For the worker, the WASM modules and their glue, and the data archives.
 */
export const versionedAssetUrl = (url: string): string => withVersion(url, assetVersion);

/** As {@link versionedAssetUrl}, for moorhen.css, whose id follows the style sources. */
export const versionedStyleUrl = (url: string): string => withVersion(url, styleVersion);
