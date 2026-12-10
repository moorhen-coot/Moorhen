import { _MoorhenReduxStore as MoorhenReduxStore } from "../../src/store/MoorhenReduxStore"
import { MockMoorhenCommandCentre } from "./mockMoorhenCommandCentre"
import { WorkerWrapper } from "../../src/InstanceManager/CommandCentre/WorkerWrapper"

export class MockMoorhenInstance {
    constructor(commandCentre = null, store = null) {
        this.store = store ?? MoorhenReduxStore
        this.commandCentre = commandCentre ?? new MockMoorhenCommandCentre(null, null)
        this.workerCommand = new WorkerWrapper(this.commandCentre)
    }
}
