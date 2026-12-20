/**
 * The history of the instance's molecules: what undo and redo step through (.roadmaps/undo-snapshots.md).
 *
 * One list for all the molecules, in the order the changes were made, so that undo goes back through them
 * whichever molecule each touched. An entry is not a copy of a structure: it is the diff that puts a molecule's
 * record back as it was before one change (`StructureRecordDiff`, wasm_src/gemmi-wrappers-helpers.h), which holds
 * the residues the change took out and nothing of the others. Applying it gives the diff that undoes that, which
 * is the entry of the other list: there is one copy of the changed residues per step, never two.
 *
 * Entries are made where a molecule's record changes and nowhere else (`MoorhenMolecule.putStructureRecord`), so
 * whoever changes a molecule has nothing to do for the change to be undoable: a worker command once its atoms are
 * read back, an edit of the gemmi structure on the main thread. What a molecule is told between two reads of its
 * atoms is one step. A change that changed nothing makes no entry.
 *
 * Undoing is an edit of the gemmi structure like any other: the molecule's revision is raised, the worker is sent
 * the structure, and those who listen for molecule changes are told. The worker's own undo is not used.
 *
 * A program that changed a molecule outside Moorhen gives its atoms back as a step too (`files.update`): named by the
 * program (its tag) and with what it says of them (its details, R factors for a refinement), shown with the step.
 *
 * Not in the history: a molecule made on the side (a fragment being refined), molecules being opened or closed,
 * and a file read in place of a molecule's (`files.replace`), which empties the molecule's history. Nothing of it
 * is saved with a session.
 */
import type { gemmi } from "@/types/gemmi";
import type { MoorhenMolecule } from "@/utils/MoorhenMolecule";
import type { MoorhenInstance } from "./MoorhenInstance";

/** What a step of the history did, for those who show it: see {@link StructureHistory.steps} */
export type StructureHistoryStep = {
    /** Names this step as long as it is in the history, whether to undo or to redo */
    id: number;
    moleculeUid: string;
    /**
     * What made the change: the worker commands since the molecule's atoms were last read, "structure edit", or the
     * tag a program gave its atoms with (`files.update`)
     */
    commands: string[];
    /** What the program that made the change says of it, as it gave it (`files.update`): "Rwork 0.198, Rfree 0.241" */
    details: string | null;
    /** The residues the change left in place and changed, put in, and took out; null when not known */
    residues: { changed: number; added: number; removed: number; first: string; last: string } | null;
    /** How many atoms the history keeps for this step */
    atoms: number;
    /** Whether the step is undone, and can be redone */
    undone: boolean;
};

type StructureHistoryEntry = {
    id: number;
    commands: string[];
    details: string | null;
    residues: StructureHistoryStep["residues"];
    moleculeUid: string;
    /** Puts the molecule's record back as it was; lives in the wasm heap, and is deleted with the entry */
    diff: gemmi.StructureRecordDiff;
    /** Whether the record the diff puts back is the one the molecule's file was read with */
    restoresFile: boolean;
    /** How many atoms the diff holds: what the entry costs to keep */
    atoms: number;
};

/**
 * A step in words, for a list of the history: what made the change ("delete using cid") and the residues it
 * concerned ("A/10 removed", "2 changed, 1 removed (A/20 to A/280)"). `details`, what the program that made the
 * change says of it, is the step's own and is not part of these: see {@link StructureHistoryStep.details}.
 */
export const describeStep = (step: Pick<StructureHistoryStep, "commands" | "residues">): { title: string; detail: string } => {
    const title =
        step.commands.length > 0 ? step.commands.map(command => command.replace(/^shim_/, "").replace(/_/g, " ")).join(", ") : "change";
    const residues = step.residues;
    if (!residues) return { title, detail: "models changed" };
    const counts: [number, string][] = [
        [residues.changed, "changed"],
        [residues.added, "added"],
        [residues.removed, "removed"],
    ];
    const kinds = counts.filter(([count]) => count > 0);
    const total = residues.changed + residues.added + residues.removed;
    // Links, cis peptides or entities alone
    if (total === 0) return { title, detail: "no residue changed" };
    if (total === 1) return { title, detail: `${residues.first} ${kinds[0][1]}` };
    const what = kinds.length === 1 ? `${total} residues ${kinds[0][1]}` : kinds.map(([count, kind]) => `${count} ${kind}`).join(", ");
    return {
        title,
        detail: residues.first === residues.last ? `${what} (${residues.first})` : `${what} (${residues.first} to ${residues.last})`,
    };
};

export class StructureHistory {
    /** The steps that can be undone, oldest first */
    private undoEntries: StructureHistoryEntry[] = [];
    /** The steps undone that can be redone, the first undone first */
    private redoEntries: StructureHistoryEntry[] = [];
    private listeners = new Set<() => void>();
    private nextId = 1;
    /** The worker commands that changed each molecule (by its number in the worker) since its atoms were last read */
    private pendingCommands = new Map<number, string[]>();
    private stepsCache: StructureHistoryStep[] | null = null;

    /** The most steps kept, undone ones included; the oldest are dropped first */
    maxEntries = 200;
    /**
     * The most atoms kept in all the steps together, about 100 bytes each; the oldest steps are dropped first, the
     * latest is always kept. A step holds the residues it changed: all of them for a move of the whole molecule.
     */
    maxAtoms = 2_000_000;

    constructor(private readonly instance: MoorhenInstance) {}

    /**
     * A change of a molecule's record, as the diff that puts it back. The history takes the diff over and deletes
     * it when the step is dropped. A molecule that is not one of the instance's has no history.
     * @param source - What made the change, when not the worker commands noted since the atoms were last read
     * @param details - What the program that made it says of the change, shown with the step
     */
    record(molecule: MoorhenMolecule, diff: gemmi.StructureRecordDiff, restoresFile: boolean, source?: string, details?: string): void {
        const commands = source !== undefined ? [source] : (this.pendingCommands.get(molecule.molNo) ?? []);
        this.pendingCommands.delete(molecule.molNo);
        if (this.instance.getMolecule(molecule.uniqueId) !== molecule) {
            diff.delete();
            return;
        }
        // What was undone for this molecule was undone from a record it no longer has
        this.redoEntries = this.dropWhere(this.redoEntries, entry => entry.moleculeUid === molecule.uniqueId);
        this.undoEntries.push({
            id: this.nextId++,
            commands,
            details: details || null,
            residues: diff.whole
                ? null
                : {
                      changed: diff.residues_changed,
                      added: diff.residues_added,
                      removed: diff.residues_removed,
                      first: diff.first_residue,
                      last: diff.last_residue,
                  },
            moleculeUid: molecule.uniqueId,
            diff,
            restoresFile,
            // A number in every build (a 64-bit build that gave a size_t would give a BigInt)
            atoms: Number(diff.atom_count()),
        });
        this.trim(this.undoEntries[this.undoEntries.length - 1]);
        this.notify();
    }

    /**
     * Worker commands changed molecules, named by their number in the worker: the next step of each is named
     * after them. Called by the instance for every command the worker queue reports.
     */
    noteCommands(commands: { molNo: number; command: string }[]): void {
        commands.forEach(({ molNo, command }) => {
            const pending = this.pendingCommands.get(molNo) ?? [];
            if (pending[pending.length - 1] !== command) pending.push(command);
            this.pendingCommands.set(molNo, pending);
        });
    }

    /** A molecule's atoms were read and are the ones it had: the commands since the last read made no step */
    noChange(molecule: MoorhenMolecule): void {
        if (typeof molecule.molNo === "number") this.pendingCommands.delete(molecule.molNo);
    }

    /**
     * The steps, in the order they were made: those that can be undone, then those undone, the next to redo first.
     * The same array until the history changes ({@link subscribe}).
     */
    get steps(): StructureHistoryStep[] {
        if (!this.stepsCache) {
            const step = (entry: StructureHistoryEntry, undone: boolean): StructureHistoryStep => ({
                id: entry.id,
                moleculeUid: entry.moleculeUid,
                commands: entry.commands,
                details: entry.details,
                residues: entry.residues,
                atoms: entry.atoms,
                undone,
            });
            this.stepsCache = [
                ...this.undoEntries.map(entry => step(entry, false)),
                ...[...this.redoEntries].reverse().map(entry => step(entry, true)),
            ];
        }
        return this.stepsCache;
    }

    /**
     * Undo or redo until the step given is the last one done: every step made after it is undone, and it and every
     * step before it redone. With null, every step is undone. Resolves with the molecules that changed (not redrawn).
     */
    async goTo(stepId: number | null): Promise<MoorhenMolecule[]> {
        const changed = new Set<MoorhenMolecule>();
        const position = () => (stepId === null ? -1 : this.steps.findIndex(step => step.id === stepId));
        if (stepId !== null && position() < 0) return [];
        // One step at a time, looking again each time: a change made meanwhile makes steps and drops others
        for (;;) {
            const target = position();
            if (stepId !== null && target < 0) break;
            const done = this.undoEntries.length;
            if (done === target + 1) break;
            const molecule = done > target + 1 ? await this.undo() : await this.redo();
            if (!molecule) break;
            changed.add(molecule);
        }
        return [...changed];
    }

    /** Whether there is a step to undo, for one molecule or for any */
    canUndo(moleculeUid?: string): boolean {
        return this.undoEntries.some(entry => moleculeUid === undefined || entry.moleculeUid === moleculeUid);
    }

    /** Whether there is a step to redo, for one molecule or for any */
    canRedo(moleculeUid?: string): boolean {
        return this.redoEntries.some(entry => moleculeUid === undefined || entry.moleculeUid === moleculeUid);
    }

    /** How many steps are kept, and how many atoms they hold */
    get size(): { undo: number; redo: number; atoms: number } {
        const atoms = [...this.undoEntries, ...this.redoEntries].reduce((sum, entry) => sum + entry.atoms, 0);
        return { undo: this.undoEntries.length, redo: this.redoEntries.length, atoms };
    }

    /**
     * Undo the last change: of the molecule given, or of any molecule. Resolves once the worker has the atoms too
     * and the molecule-changed callbacks have been called, with the molecule (not redrawn), or with null when
     * there was nothing to undo.
     */
    undo(moleculeUid?: string): Promise<MoorhenMolecule | null> {
        return this.step("undo", moleculeUid);
    }

    /** Redo the last change undone: as {@link undo} */
    redo(moleculeUid?: string): Promise<MoorhenMolecule | null> {
        return this.step("redo", moleculeUid);
    }

    /** Drop the steps of a molecule: it was closed, or its structure is no longer the one they were made from */
    forget(moleculeUid: string): void {
        const molNo = this.instance.getMolecule(moleculeUid)?.molNo;
        if (typeof molNo === "number") this.pendingCommands.delete(molNo);
        const before = this.undoEntries.length + this.redoEntries.length;
        this.undoEntries = this.dropWhere(this.undoEntries, entry => entry.moleculeUid === moleculeUid);
        this.redoEntries = this.dropWhere(this.redoEntries, entry => entry.moleculeUid === moleculeUid);
        if (this.undoEntries.length + this.redoEntries.length !== before) this.notify();
    }

    /** Drop every step */
    clear(): void {
        const before = this.undoEntries.length + this.redoEntries.length;
        this.undoEntries = this.dropWhere(this.undoEntries, () => true);
        this.redoEntries = this.dropWhere(this.redoEntries, () => true);
        if (before > 0) this.notify();
    }

    /** Called when a step is added, undone, redone or dropped. Returns what stops the calls. */
    subscribe(listener: () => void): () => void {
        this.listeners.add(listener);
        return () => this.listeners.delete(listener);
    }

    private async step(direction: "undo" | "redo", moleculeUid?: string): Promise<MoorhenMolecule | null> {
        for (;;) {
            // Nothing on its way that could change a molecule: a change not read back yet has no entry yet, and the
            // last entry would not be the last change
            const queue = this.instance.workerCommand;
            if (queue && !queue.idle) {
                await queue.whenIdle();
                continue;
            }
            const from = direction === "undo" ? this.undoEntries : this.redoEntries;
            let index = from.length - 1;
            while (index >= 0 && moleculeUid !== undefined && from[index].moleculeUid !== moleculeUid) index--;
            if (index < 0) return null;
            const entry = from[index];
            const molecule = this.instance.getMolecule(entry.moleculeUid);
            if (!molecule) {
                this.forget(entry.moleculeUid);
                continue;
            }
            // Its atoms changed in the worker since they were read: read now, which makes the entry of that change
            if (molecule.gemmiStructureStale) {
                const revision = molecule.revision;
                await molecule.updateAtoms();
                // Read, nothing changed it meanwhile, and still not the worker's atoms: reading again would not
                // end. Said, not waited for
                if (molecule.gemmiStructureStale && molecule.revision === revision && (!queue || queue.idle)) {
                    throw new Error(`Molecule ${molecule.name}: its structure could not be brought up to date with the worker's atoms`);
                }
                continue;
            }
            // From here to the entry in the other list, nothing is awaited
            from.splice(index, 1);
            let back: { diff: gemmi.StructureRecordDiff; restoresFile: boolean };
            try {
                back = molecule.applyStructureRecordDiff(entry.diff, entry.restoresFile);
            } catch (err) {
                // The diff is not of the record the molecule has: none of its steps can be trusted
                this.forget(entry.moleculeUid);
                throw err;
            } finally {
                entry.diff.delete();
            }
            const other: StructureHistoryEntry = {
                id: entry.id,
                commands: entry.commands,
                details: entry.details,
                residues: entry.residues,
                moleculeUid: entry.moleculeUid,
                diff: back.diff,
                restoresFile: back.restoresFile,
                atoms: Number(back.diff.atom_count()),
            };
            (direction === "undo" ? this.redoEntries : this.undoEntries).push(other);
            this.trim(other);
            this.notify();
            await this.instance.whenMoleculesResolved();
            return molecule;
        }
    }

    /** The entries that stay; the diffs of the others are deleted */
    private dropWhere(entries: StructureHistoryEntry[], drop: (entry: StructureHistoryEntry) => boolean): StructureHistoryEntry[] {
        return entries.filter(entry => {
            if (!drop(entry)) return true;
            entry.diff.delete();
            return false;
        });
    }

    /**
     * Within {@link maxEntries} and {@link maxAtoms}: the oldest steps to undo go first, then the steps to redo
     * that are furthest from being redone. Never `latest`, the step just made, undone or redone, whatever it holds.
     */
    private trim(latest: StructureHistoryEntry): void {
        const over = () => {
            const { undo, redo, atoms } = this.size;
            return undo + redo > this.maxEntries || atoms > this.maxAtoms;
        };
        while (over()) {
            // Each list has what goes first at its start; the latest is at the end of the one it was put in
            const list = [this.undoEntries, this.redoEntries].find(entries => entries.length > 0 && entries[0] !== latest);
            if (!list) break;
            list.shift().diff.delete();
        }
    }

    private notify(): void {
        this.stepsCache = null;
        this.listeners.forEach(listener => {
            try {
                listener();
            } catch (err) {
                console.error("Error in a structure history listener", err);
            }
        });
    }
}
