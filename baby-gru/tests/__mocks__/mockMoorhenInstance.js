import { _MoorhenReduxStore as MoorhenReduxStore } from "../../src/store/MoorhenReduxStore"
import { MockMoorhenCommandCentre } from "./mockMoorhenCommandCentre"
import { WorkerWrapper } from "../../src/InstanceManager/CommandCentre/WorkerWrapper"
import { MoleculeRevisions } from "../../src/InstanceManager/MoleculeRevisions"

export class MockMoorhenInstance {
    constructor(commandCentre = null, store = null) {
        this.store = store ?? MoorhenReduxStore
        this.commandCentre = commandCentre ?? new MockMoorhenCommandCentre(null, null)
        this.workerCommand = new WorkerWrapper(this.commandCentre)
        // As MoorhenInstance.setCommandCentre: the molecules the worker changes have their revision raised, and
        // those edited on the main thread are sent to the worker ahead of the next command
        this.moleculeRevisions = new MoleculeRevisions()
        this.workerCommand.onMoleculesChanged = molNos => this.moleculeRevisions.changedInWorker(molNos)
        this.workerCommand.beforeCommand = () =>
            this.moleculeRevisions.workerStale().forEach(molecule => void molecule.sendGemmiStructureToWorker())
    }
}
