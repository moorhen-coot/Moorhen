// One line as each test file starts and one as it ends, with the time, the process's memory and the
// names of any tests that failed: so a long run (npm run test-api) shows where it is and what failed
// as it goes. The summary reporter alongside it gives each failure in full at the end.
const path = require("path")

const t0 = Date.now()
const stamp = () => `[${((Date.now() - t0) / 1000).toFixed(0)} s, ${Math.round(process.memoryUsage().rss / 2 ** 20)} MB]`

class ProgressReporter {
    onTestStart(test) {
        process.stderr.write(`${stamp()} START ${path.basename(test.path)}\n`)
    }

    onTestResult(test, result) {
        const name = path.basename(test.path)
        if (result.testExecError) {
            process.stderr.write(`${stamp()} FAIL  ${name}: could not run (${result.testExecError.message?.split("\n")[0]})\n`)
            return
        }
        const failed = result.testResults.filter(t => t.status === "failed")
        const counts = `${result.numPassingTests} passed${result.numFailingTests ? `, ${result.numFailingTests} FAILED` : ""}${result.numPendingTests ? `, ${result.numPendingTests} skipped` : ""}`
        process.stderr.write(`${stamp()} ${failed.length ? "FAIL " : "END  "} ${name} (${counts})\n`)
        for (const t of failed) process.stderr.write(`        ✕ ${t.fullName}\n`)
    }
}

module.exports = ProgressReporter
