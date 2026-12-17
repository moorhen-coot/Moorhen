/*
 * MoleculeRevisions: which state of its atoms each molecule of an instance is at, and which copy holds it.
 *
 * A molecule's revision is a counter of its own: 0 when the molecule is made, raised by one each time its atoms
 * change, whoever changes them. Every change is recorded in one place, {@link MoleculeRevisions.recordChange}.
 *
 * The atoms exist twice: in the worker, and as the gemmi structure on the main thread. A change is made in one of
 * the two, which is then the copy at the molecule's revision; the other is stale until it is brought up to date:
 *  - a worker command changed the atoms: the gemmi structure is stale, and is read again from the worker
 *    (MoorhenMolecule.updateAtoms);
 *  - the gemmi structure was edited (MoorhenMolecule.editStructureRecord): the worker's copy is stale, and is sent
 *    the structure before the next worker command (MoorhenInstance, from WorkerQueue.beforeCommand).
 * One of the two is always at the molecule's revision. Whatever else is made from the atoms (drawn buffers, cached
 * validation, later a saved state of the structure) can remember the revision it was made at in the same way.
 *
 * Kept by the instance, not by the worker bindings, because a change need not come from the worker:
 *  - a worker command that changes atoms names the molecules by their number in the worker (`changesMolecules`); the
 *    worker queue reports those numbers here ({@link MoleculeRevisions.changedInWorker}), and the molecule a number
 *    belongs to is known from {@link MoleculeRevisions.bind}, which a molecule calls when the worker numbers it;
 *  - anything else calls {@link MoleculeRevisions.recordChange} with the molecule.
 *
 * It is also where the rest of Moorhen learns that a molecule changed ({@link MoleculeRevisions.onChangeResolved}):
 * told once a change is resolved, which is when both copies hold the changed atoms and the worker has answered for
 * its own. Not when the change is made: what listens draws the molecule again, from the gemmi structure (sequences,
 * ligands) and from the worker (validation), and one of the two does not have the atoms yet. So nothing that
 * changes a molecule needs to say so itself.
 *
 * A change that leaves a copy behind is announced too ({@link MoleculeRevisions.onChangeUnresolved}), so that the
 * instance can bring that copy up to date without waiting for something to read or draw the molecule
 * (MoorhenInstance.catchUp): every change gets resolved, and told.
 *
 * A change that changed nothing is still counted: a command that failed or found nothing to do is reported like
 * any other. It is found out when the gemmi structure reads the atoms back and they are the ones it has
 * ({@link MoleculeRevisions.sameAtoms}): the revision stays where it is, never to be used for other atoms, and
 * nobody is told of a change.
 *
 * Counted per molecule object, not per unique id (a restored session gives a new molecule object the id it was
 * saved with) and not per worker number (the worker gives the number of a closed molecule to a new one).
 */

/** The two copies of a molecule's atoms */
export type MoleculeCopy = "worker" | "gemmi";

type CopyRevisions = { worker: number | null; gemmi: number | null };

export class MoleculeRevisions<Molecule extends object = object> {
    private readonly counts = new WeakMap<Molecule, number>();
    /** The revision each copy of a molecule is at; null for a copy that was never made */
    private readonly copies = new WeakMap<Molecule, CopyRevisions>();
    private readonly byMolNo = new Map<number, Molecule>();
    private readonly molNos = new WeakMap<Molecule, number>();
    /** The molecules in the worker whose copy there is stale, in the order they became so */
    private readonly staleInWorker = new Set<Molecule>();

    /** The revision each molecule's listeners were last told of; 0, the atoms it was made with, until then */
    private readonly told = new WeakMap<Molecule, number>();
    /** The revision of the structure the worker was sent and has not answered for ({@link sentToWorker}) */
    private readonly unanswered = new WeakMap<Molecule, number>();

    /**
     * Called when a change to a molecule's atoms is resolved: both copies are at the molecule's revision, and the
     * worker has answered for the structure it was sent, if it was. Once per revision that gets there (changes made
     * one after the other before the copies meet are told as one), and not for the atoms a molecule is made with.
     * Set by the instance, which tells whoever listens for molecule changes.
     */
    onChangeResolved: ((molecule: Molecule, revision: number) => void) | null = null;

    /**
     * Called when a change was recorded that is not resolved: one copy has the atoms and the other is to be given
     * them. Set by the instance, which sees to it.
     */
    onChangeUnresolved: ((molecule: Molecule, revision: number) => void) | null = null;

    /** Whether both copies hold the molecule's atoms, and the worker has answered for the structure it was sent */
    isResolved(molecule: Molecule): boolean {
        if (this.isStale(molecule, "gemmi") || this.isStale(molecule, "worker")) return false;
        return this.unanswered.get(molecule) !== this.get(molecule);
    }

    /** Tells {@link onChangeResolved}, if the molecule's last change is resolved and was not told yet */
    private tellIfResolved(molecule: Molecule): void {
        const revision = this.get(molecule);
        if ((this.told.get(molecule) ?? 0) === revision || !this.isResolved(molecule)) return;
        this.told.set(molecule, revision);
        this.onChangeResolved?.(molecule, revision);
    }

    private copiesOf(molecule: Molecule): CopyRevisions {
        let copies = this.copies.get(molecule);
        if (!copies) {
            copies = { worker: null, gemmi: null };
            this.copies.set(molecule, copies);
        }
        return copies;
    }

    /** The revision of a molecule's atoms; 0 until they change */
    get(molecule: Molecule): number {
        return this.counts.get(molecule) ?? 0;
    }

    /**
     * The atoms of a molecule changed, in the copy named: raises its revision by one, which that copy is now at and
     * the other copy is not. Every change to a molecule's atoms comes through here.
     * @returns The new revision
     */
    recordChange(molecule: Molecule, changedCopy: MoleculeCopy): number {
        if (this.isStale(molecule, changedCopy) && this.copiesOf(molecule)[changedCopy] !== null) {
            // The change was made to a copy that had not been given the other's last change, which is lost. Not
            // reachable through editStructureRecord and the worker queue, which bring the copy up to date first.
            console.warn(`The ${changedCopy} copy of a molecule was changed while it was stale: the change made to its other copy is lost`);
        }
        const revision = this.get(molecule) + 1;
        this.counts.set(molecule, revision);
        this.copiesOf(molecule)[changedCopy] = revision;
        this.noteWorkerCopy(molecule);
        // Resolved already when the molecule has one copy only: a gemmi structure the worker does not have
        this.tellIfResolved(molecule);
        if (!this.isResolved(molecule)) this.onChangeUnresolved?.(molecule, revision);
        return revision;
    }

    /**
     * A copy was brought up to date: it is now at this revision of the molecule (the current one, unless the atoms
     * it was made from were read at an earlier one).
     */
    markCurrent(molecule: Molecule, copy: MoleculeCopy, revision: number = this.get(molecule)): void {
        this.copiesOf(molecule)[copy] = revision;
        this.noteWorkerCopy(molecule);
        this.tellIfResolved(molecule);
    }

    /** The revision a copy of a molecule's atoms is at; null for a copy that was never made */
    revisionOf(molecule: Molecule, copy: MoleculeCopy): number | null {
        return this.copies.get(molecule)?.[copy] ?? null;
    }

    /**
     * The gemmi structure of a molecule is being exchanged for another (a new file in place of the molecule's):
     * what it holds is no revision of the molecule's atoms until it is said to be ({@link markCurrent}). Stale
     * meanwhile, and not something a read of the worker's atoms can be found unchanged against
     * ({@link sameAtoms}).
     */
    gemmiStructureExchanged(molecule: Molecule): void {
        this.copiesOf(molecule).gemmi = null;
    }

    /**
     * The gemmi structure read the worker's atoms at this revision and they are the ones it had: the changes
     * recorded since the revision it was at changed nothing. It is now at this revision, and those who were told of
     * the atoms it had are not told again.
     */
    sameAtoms(molecule: Molecule, revision: number = this.get(molecule)): void {
        const before = this.revisionOf(molecule, "gemmi");
        if (before !== null && (this.told.get(molecule) ?? 0) === before) this.told.set(molecule, revision);
        this.markCurrent(molecule, "gemmi", revision);
    }

    /**
     * The worker was sent the gemmi structure at this revision, as a command queued ahead of whatever follows: its
     * copy is at that revision for every command queued from here on ({@link markCurrent}), but the change is not
     * resolved until the worker has answered ({@link workerAnswered}).
     */
    sentToWorker(molecule: Molecule, revision: number = this.get(molecule)): void {
        this.unanswered.set(molecule, revision);
        this.markCurrent(molecule, "worker", revision);
    }

    /**
     * The worker answered for the structure it was sent at this revision. If it refused it, the caller has first
     * said which revision the worker's copy is at ({@link markCurrent}).
     */
    workerAnswered(molecule: Molecule, revision: number): void {
        if (this.unanswered.get(molecule) === revision) this.unanswered.delete(molecule);
        this.tellIfResolved(molecule);
    }

    /**
     * Whether a copy is older than the molecule's atoms. The gemmi structure: read at another revision, or never.
     * The worker's copy: only for a molecule the worker has, when the gemmi structure was edited since.
     */
    isStale(molecule: Molecule, copy: MoleculeCopy): boolean {
        const at = this.copies.get(molecule)?.[copy] ?? null;
        if (copy === "worker") {
            return this.molNos.has(molecule) && at !== this.get(molecule);
        }
        return at === null || at !== this.get(molecule);
    }

    /** The molecules whose copy in the worker is stale: to be sent before the worker is asked anything */
    workerStale(): Molecule[] {
        return [...this.staleInWorker];
    }

    private noteWorkerCopy(molecule: Molecule): void {
        if (this.isStale(molecule, "worker")) {
            this.staleInWorker.add(molecule);
        } else {
            this.staleInWorker.delete(molecule);
        }
    }

    /**
     * The worker gave this molecule a number: changes the worker reports for that number are this molecule's, and
     * the copy the worker has just made is at the molecule's revision. A number has one molecule: the last one bound
     * to it (the worker reuses the numbers of closed molecules).
     */
    bind(molNo: number, molecule: Molecule): void {
        this.unbind(molecule);
        this.byMolNo.set(molNo, molecule);
        this.molNos.set(molecule, molNo);
        this.markCurrent(molecule, "worker");
    }

    /** The molecule is no longer in the worker (deleted, or never read) */
    unbind(molecule: Molecule): void {
        this.staleInWorker.delete(molecule);
        const molNo = this.molNos.get(molecule);
        if (molNo === undefined) return;
        this.molNos.delete(molecule);
        if (this.byMolNo.get(molNo) === molecule) this.byMolNo.delete(molNo);
        this.copiesOf(molecule).worker = null;
    }

    /** Worker commands changed the atoms of the molecules with these numbers: records the change for each, once */
    changedInWorker(molNos: Iterable<number>): void {
        new Set(molNos).forEach(molNo => {
            const molecule = this.byMolNo.get(molNo);
            if (molecule) this.recordChange(molecule, "worker");
        });
    }
}
