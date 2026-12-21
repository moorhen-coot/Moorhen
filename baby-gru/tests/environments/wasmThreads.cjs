/*
 * Jest test environments that stop the pthread workers of every wasm module (coot, gemmi) a test
 * file made, once the file is done: tests/__mocks__/moorhenTransformer.cjs notes each module's
 * PThread in __moorhenPThreads.
 *
 * Emscripten only stops them when its runtime exits, which the coot module never does (it is kept
 * alive: runtimeKeepalive.test.js). In a --runInBand run the workers would outlive their file and
 * keep its shared wasm memory alive until the whole run ends: about 100 MB more per test file that
 * makes a module, which ran a CI runner out of memory (the run was "Killed").
 *
 * In the environment's teardown, not an afterAll: that runs after the file's own afterAll, which may
 * still need the threads - deleting a molecules_container joins coot's thread pool, and hangs for ever
 * once its workers are gone.
 */
const withWasmThreadTeardown = Base =>
    class extends Base {
        async teardown() {
            const pthreads = this.global?.__moorhenPThreads ?? []
            if (this.global) this.global.__moorhenPThreads = []
            for (const pthread of pthreads) {
                try {
                    pthread.terminateAllThreads()
                } catch (err) {
                    console.warn("Could not stop a wasm module's threads:", err)
                }
            }
            await super.teardown()
        }
    }

module.exports = { withWasmThreadTeardown }
