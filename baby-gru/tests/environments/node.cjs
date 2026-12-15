// The node test environment, stopping wasm threads when a test file is done (see wasmThreads.cjs).
const { TestEnvironment } = require("jest-environment-node")
const { withWasmThreadTeardown } = require("./wasmThreads.cjs")

module.exports = withWasmThreadTeardown(TestEnvironment)
