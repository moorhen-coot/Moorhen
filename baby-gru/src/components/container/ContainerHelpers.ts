import type { MoorhenInstance } from "../../InstanceManager/MoorhenInstance"

export const cootAPIHelpers = {
    setMakeBackups: async (moorhenInstance: MoorhenInstance, makeBackups: boolean) => {
        if (!moorhenInstance?.workerCommand) return
        await moorhenInstance.workerCommand.set_make_backups(makeBackups)
    },

    setSamplingRate: async (moorhenInstance: MoorhenInstance, rate: number) => {
        if (!moorhenInstance?.workerCommand) return
        await moorhenInstance.workerCommand.set_map_sampling_rate(rate)
    },

    setDrawMissingLoops: async (moorhenInstance: MoorhenInstance, drawMissingLoops: boolean) => {
        if (!moorhenInstance?.workerCommand) return
        await moorhenInstance.workerCommand.set_draw_missing_residue_loops(drawMissingLoops)
    }
}
