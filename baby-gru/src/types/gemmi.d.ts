// The types of the gemmi objects and of the gemmi module, as emscripten declares them from the bindings
// (wasm_src/gemmi-*.cc): `gemmi.Structure`, `gemmi.Model`, `gemmi.cifDocument`, ... and `gemmi.MainModule`.
// Not written by hand: src/types/gemmi.generated.d.ts is copied from the wasm build by
// scripts/update-gemmi-types.sh, which is to be run when the bindings change.
//
// The same classes are bound in the Coot module of the worker, so these are their types there too.
export * as gemmi from "./gemmi.generated";
