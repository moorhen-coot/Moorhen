import type { MoorhenInstance } from "../../InstanceManager/MoorhenInstance"

export const cootAPIHelpers = {
    setSamplingRate: async (moorhenInstance: MoorhenInstance, rate: number) => {
        if (!moorhenInstance?.workerCommand) return
        await moorhenInstance.workerCommand.set_map_sampling_rate(rate)
    },

    setDrawMissingLoops: async (moorhenInstance: MoorhenInstance, drawMissingLoops: boolean) => {
        if (!moorhenInstance?.workerCommand) return
        await moorhenInstance.workerCommand.set_draw_missing_residue_loops(drawMissingLoops)
    }
}
