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
        return revision;
    }

    /**
     * A copy was brought up to date: it is now at this revision of the molecule (the current one, unless the atoms
     * it was made from were read at an earlier one).
     */
    markCurrent(molecule: Molecule, copy: MoleculeCopy, revision: number = this.get(molecule)): void {
        this.copiesOf(molecule)[copy] = revision;
        this.noteWorkerCopy(molecule);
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
