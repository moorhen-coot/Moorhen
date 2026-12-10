import type { Store } from "@reduxjs/toolkit";
import type { WorkerWrapper } from "@/InstanceManager/CommandCentre/WorkerWrapper";
import { type LoadedDictionary, addDictionaries } from "@/store/dictionariesSlice";

/**
 * Dictionaries read but not yet recorded, per store: those read in one tick (a batch of a thousand
 * ligands, each with its dictionary) go to the store in one dispatch, as each dispatch runs every
 * selector and, in development, walks the whole store.
 */
const pending = new WeakMap<Store, LoadedDictionary[]>();

/** How many tasks hold the records back, per store (see holdDictionaryRecords) */
const held = new WeakMap<Store, number>();

/** Record the queued dictionaries now, in one dispatch */
export const flushDictionaryRecords = (store: Store): void => {
    const queue = pending.get(store);
    if (!queue) return;
    pending.delete(store);
    store.dispatch(addDictionaries(queue));
};

/**
 * Keep queued dictionaries back past the end of the tick (true), until released (false) or flushed.
 * For a task reading many, each in its own tick (a batch of ligands of many types). Pair them
 * (try / finally): the last release records them.
 */
export const holdDictionaryRecords = (store: Store, hold: boolean): void => {
    const count = Math.max(0, (held.get(store) ?? 0) + (hold ? 1 : -1));
    held.set(store, count);
    if (count === 0) flushDictionaryRecords(store);
};

const recordDictionaries = (store: Store, dictionaries: LoadedDictionary[]) => {
    let queue = pending.get(store);
    if (!queue) {
        queue = [];
        pending.set(store, queue);
        queueMicrotask(() => {
            if (!held.get(store) && pending.get(store) === queue) flushDictionaryRecords(store);
        });
    }
    queue.push(...dictionaries);
};

/** Coot's "every molecule" molecule number */
export const ALL_MOLECULES = -999999;

/**
 * Whether this dictionary text is already read for every molecule, as it is (each of its compounds,
 * with the same content). A molecule given it then needs no read of its own, only its cached copy
 * (cacheLigandDict): a thousand poses of one ligand share the one read.
 */
export const isReadForEveryMolecule = (store: Store, text: string): boolean => {
    if (!text) return false;
    const recorded = new Map<string, string>();
    const loaded: Record<string, LoadedDictionary> = store.getState().dictionaries?.loaded ?? {};
    // Those read but not recorded yet too, the later one standing (as in the store)
    for (const dictionary of [...Object.values(loaded), ...(pending.get(store) ?? [])]) {
        if (dictionary.moleculeUid === null) recorded.set(dictionary.compId, dictionary.content);
    }
    const blocks = splitDictionary(text);
    return blocks.length > 0 && blocks.every(([compId, content]) => recorded.get(compId) === content);
};

/**
 * Give molecules a dictionary that some other molecule was made with (fitted poses, from their
 * template's). One read for every molecule is theirs already: only cached on them, so that they save
 * it. One read for one molecule only is not, and is read for each of them (addDict).
 */
export const giveDictionary = async (
    store: Store,
    molecules: { cacheLigandDict: (text: string) => void; addDict: (text: string) => Promise<void> }[],
    text: string | undefined
): Promise<void> => {
    if (!text) return;
    if (isReadForEveryMolecule(store, text)) molecules.forEach(molecule => molecule.cacheLigandDict(text));
    else await Promise.all(molecules.map(molecule => molecule.addDict(text)));
};

/**
 * Split dictionary text into its data_comp_ blocks: [comp_id, block]. The data_comp_list block (the
 * list of what the file defines) is not a compound of its own: it stays at the start of the first one.
 */
export const splitDictionary = (text: string): [string, string][] => {
    const blocks: [string, string][] = [];
    let compId = "list";
    let lines: string[] = [];
    const rx1 = /data_comp_(.*)/;
    const rx2 = /data_(.*)/;
    for (const line of text.split("\n")) {
        const trimmed = line.trim();
        const match = rx1.exec(trimmed) ?? rx2.exec(trimmed);
        if (match !== null) {
            // What comes before the first compound (the global_ header, the data_comp_list block) stays
            // at the start of the first one's text, as molecule.ligandDicts has always held it
            if (compId !== "list") {
                blocks.push([compId, lines.join("\n")]);
                lines = [];
            }
            compId = match[1];
        }
        lines.push(trimmed);
    }
    if (compId !== "list") blocks.push([compId, lines.join("\n")]);
    return blocks;
};

/**
 * Read a ligand dictionary into Coot, for every molecule or for one, and record it in the instance's
 * list of loaded dictionaries (store `dictionaries`), which sessions save. Every path that loads a
 * dictionary goes through here (.roadmaps/ligand-dictionaries.md, phase 3), so the list is complete
 * whatever loaded it and whichever molecules are deleted later. Recorded at the end of the tick, with
 * the other dictionaries read in it (one dispatch). Caching on molecules
 * (molecule.ligandDicts) is still the caller's, as before.
 * @param target - The instance, or a molecule (its instance's)
 * @param molecule - The molecule to read it for; every molecule if omitted
 * @param source - Where it came from, for display
 */
export const readDictionary = async (
    target: { store: Store; workerCommand: WorkerWrapper } | { store: Store; moorhenInstance: { workerCommand: WorkerWrapper } },
    text: string,
    molecule?: { molNo: number; uniqueId?: string } | null,
    source?: string
): Promise<void> => {
    if (!text) return;
    const workerCommand = "moorhenInstance" in target ? target.moorhenInstance.workerCommand : target.workerCommand;
    await workerCommand.read_dictionary_string(text, molecule ? molecule.molNo : ALL_MOLECULES);
    const blocks = splitDictionary(text);
    // A molecule Moorhen does not know (only its Coot number): read for it, as asked, but not
    // recorded, as no molecule would save it
    if (blocks.length === 0 || (molecule && !molecule.uniqueId)) return;
    recordDictionaries(
        target.store,
        blocks.map(([compId, content]) => ({ compId, content, moleculeUid: molecule?.uniqueId ?? null, source }))
    );
    // Read for every molecule: those whose records list one of its types as missing ask Coot again
    // (the one it was read for, if any, does so itself)
    if (!molecule) {
        const compIds = new Set(blocks.map(([compId]) => compId));
        const { moleculeList, moleculeRecords } = target.store.getState().molecules;
        for (const other of moleculeList) {
            if (moleculeRecords[other.uniqueId]?.missingDictionaries.some(type => compIds.has(type))) {
                void other.refreshMissingDictionaries();
            }
        }
    }
};
