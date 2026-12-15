// The jsdom test environment, stopping wasm threads when a test file is done (see wasmThreads.cjs).
const { TestEnvironment } = require("jest-environment-jsdom")
const { withWasmThreadTeardown } = require("./wasmThreads.cjs")

module.exports = withWasmThreadTeardown(TestEnvironment)
