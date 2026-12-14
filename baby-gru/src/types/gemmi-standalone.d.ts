// TypeScript declarations for the standalone gemmi WASM module.
// This module provides gemmi crystallography functions without the full
// coot/moorhen stack, and does NOT require SharedArrayBuffer/pthreads.
//
// The module is declared by emscripten from its bindings (src/types/gemmi.generated.d.ts,
// scripts/update-gemmi-types.sh): every function and class bound in wasm_src/gemmi-*.cc is here.

import type { MainModule } from "../types/gemmi.generated";

export type * from "../types/gemmi.generated";

/** The standalone gemmi module: what `createGemmiModule()` resolves to, and `window.gemmiModule` in Moorhen */
export type GemmiModule = MainModule;

/**
 * Create a standalone gemmi WASM module.
 * Does NOT require SharedArrayBuffer or Cross-Origin headers.
 *
 * @example
 * ```typescript
 * import createGemmiModule from 'moorhen/gemmi';
 * const gemmi = await createGemmiModule();
 * const mtz = gemmi.read_mtz_file('./data.mtz');
 * console.log(mtz.nreflections, mtz.resolution_high());
 * ```
 */
declare function createGemmiModule(options?: {
    print?: (text: string) => void;
    printErr?: (text: string) => void;
    locateFile?: (path: string, prefix: string) => string;
}): Promise<GemmiModule>;

export default createGemmiModule;
