import { useEffect, useRef, useState } from "react";
import { useMoorhenInstance } from "../../InstanceManager";
import { currentGpuContext, gpuMemoryOf } from "../../WebGPUComponents/gpu";
import { gpuSurfaceBudget, resetGpuSurfaceBudget } from "../../WebGPUComponents/smoothSurface";
import { type WorkerMemoryReport, formatMemoryReport, localMemoryReport, mb, workerMemoryReport } from "../../utils/memoryReport";
import { MoorhenMenuItem, MoorhenStack } from "../interface-base";

/** How often the page's own figures are read, and the Coot worker asked (it answers between commands). */
const REFRESH_MS = 1000;
const WORKER_MS = 3000;

/**
 * The Dev menu's Memory section (utils/memoryReport.ts): GPU, JavaScript and WebAssembly memory, read
 * while the section is open (the accordion mounts it only then), with the report to copy and paste
 * back. The worker is asked at most one question at a time, so a long Coot command only delays it.
 */
export const MoorhenMemorySection = () => {
    const moorhenInstance = useMoorhenInstance();
    const [lines, setLines] = useState<string[]>([]);
    const worker = useRef<{ report: WorkerMemoryReport | null; reason?: string } | null>(null);

    useEffect(() => {
        let live = true;
        let asking = false;
        let lastAsked = -Infinity;
        const render = () => {
            if (!live) return;
            setLines(formatMemoryReport({
                ...localMemoryReport(moorhenInstance),
                worker: worker.current?.report ?? null,
                workerReason: worker.current?.reason ?? (asking ? "asking (it answers between Coot commands)..." : undefined),
            }));
        };
        const tick = () => {
            if (!asking && performance.now() - lastAsked > WORKER_MS) {
                asking = true;
                lastAsked = performance.now();
                workerMemoryReport(moorhenInstance).then(answer => {
                    worker.current = answer;
                    asking = false;
                    render();
                });
            }
            render();
        };
        tick();
        const timer = setInterval(tick, REFRESH_MS);
        return () => {
            live = false;
            clearInterval(timer);
        };
    }, [moorhenInstance]);

    const copy = async () => {
        const text = ["Moorhen memory report", ...lines].join("\n");
        console.info(text);
        try {
            await navigator.clipboard.writeText(text);
            moorhenInstance.snackbar.enqueueSnackbar({ message: "Memory report copied to the clipboard (also in the console).", variant: "success" });
        } catch {
            moorhenInstance.snackbar.enqueueSnackbar({ message: "Memory report in the console (the clipboard was refused).", variant: "info" });
        }
    };

    return (
        <MoorhenStack>
            <pre style={{ fontSize: "0.75em", lineHeight: 1.35, margin: 0, padding: "0.25rem 0.5rem", overflowX: "auto", whiteSpace: "pre" }}>
                {lines.join("\n")}
            </pre>
            <MoorhenMenuItem onClick={() => void copy()}>Copy the memory report</MoorhenMenuItem>
            <MoorhenMenuItem
                onClick={() => {
                    const context = currentGpuContext();
                    const meter = context ? gpuMemoryOf(context.device) : null;
                    meter?.resetPeak();
                }}
            >
                Start the GPU peak again from now
            </MoorhenMenuItem>
            <MoorhenMenuItem
                onClick={() => {
                    // gpuBudget.ts: what a surface that failed taught it, forgotten - the default guess again.
                    resetGpuSurfaceBudget();
                    const context = currentGpuContext();
                    const budget = context ? gpuSurfaceBudget(context.adapterDescription) : null;
                    moorhenInstance.snackbar.enqueueSnackbar({
                        message: budget ? `GPU surface budget back to ${mb(budget.bytes)} (the default guess for this GPU).` : "GPU surface budget forgotten.",
                        variant: "info",
                    });
                }}
            >
                Forget the GPU surface memory budget learned here
            </MoorhenMenuItem>
        </MoorhenStack>
    );
};
