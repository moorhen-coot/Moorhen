/**
 * The reflection data of the instance, kept on the main thread: MTZ files as they were read, one record per file,
 * whether or not they hold map coefficients.
 *
 * Coot is given a copy for each map whose R factors and updates it calculates (`associate_data_mtz_file_with_map`),
 * but that copy is Coot's: a file in the worker, read back by message, and gone with the map. Moorhen's is this
 * one: what `MoorhenMap.fetchReflectionData` gives, what a program that needs the observations (a refinement) is
 * handed, and the only place where an MTZ with observations and no map coefficients (F, SIGF and free flags from
 * data processing) is kept at all, Coot making no map of it.
 *
 * A record is kept while something holds it: the maps that read their observations from it, and the user, for a
 * file loaded for its reflection data alone (`files.loadFiles` gives it an entry of type "reflections"). It is
 * dropped when the last map holding it is deleted and nobody loaded it alone, or when it is removed and no map
 * holds it.
 *
 * Not saved with a session yet (sessions-to-scenes.md: reflections/<uid>.mtz): the data of a map is saved with the
 * map, as before, and a file loaded alone is not saved.
 */
import { v4 as uuidv4 } from "uuid";
import { type MTZHeaderJson, readMTZHeader } from "@/utils/mapHeaders";

/** One MTZ file Moorhen keeps: see {@link ReflectionDataRegistry} */
export type ReflectionData = {
    uniqueId: string;
    /** Shown to the user: the file name without its extension, unless given */
    name: string;
    fileName: string;
    /**
     * The file, as it was read. Not to be changed or transferred to a worker (copy it first): it is the record's, and
     * every map holding it reads it
     */
    data: Uint8Array;
    /** What the file says of itself: its columns (label and type), cell, space group, resolution */
    header: MTZHeaderJson;
};

type Entry = {
    record: ReflectionData;
    /** The maps that read their observations from the record, by unique ID */
    maps: Set<string>;
    /** Loaded for itself, and kept until removed */
    loaded: boolean;
};

const sameBytes = (a: Uint8Array, b: Uint8Array): boolean => {
    if (a.byteLength !== b.byteLength) return false;
    for (let i = 0; i < a.byteLength; i++) if (a[i] !== b[i]) return false;
    return true;
};

export class ReflectionDataRegistry {
    private entries = new Map<string, Entry>();
    private listeners = new Set<() => void>();
    private listCache: ReflectionData[] | null = null;

    /**
     * Keep an MTZ file. Bytes equal to those of a record already kept give that record (the two maps of a file
     * replaced with the same new data share one), named as it was.
     * @param data - The file; copied, so the caller may do what it likes with it afterwards
     * @param options.loaded - Kept for itself, until {@link remove}d, rather than for the maps that will hold it
     * @returns The record; rejects if the data are not an MTZ file
     */
    async add(
        data: Uint8Array | ArrayBuffer,
        options: { fileName: string; name?: string; uniqueId?: string; loaded?: boolean }
    ): Promise<ReflectionData> {
        const bytes = data instanceof Uint8Array ? data : new Uint8Array(data);
        const existing = [...this.entries.values()].find(entry => sameBytes(entry.record.data, bytes));
        if (existing && options.uniqueId === undefined) {
            if (options.loaded && !existing.loaded) {
                existing.loaded = true;
                this.notify();
            }
            return existing.record;
        }
        if (options.uniqueId !== undefined && this.entries.has(options.uniqueId)) {
            throw new Error(`Reflection data with uniqueID ${options.uniqueId} is already loaded`);
        }
        const header = await readMTZHeader(bytes);
        if (typeof header === "number") throw new Error(`${options.fileName} is not an MTZ file`);
        const record: ReflectionData = {
            uniqueId: options.uniqueId ?? uuidv4(),
            name: options.name ?? options.fileName.replace(/\.mtz$/i, ""),
            fileName: options.fileName,
            data: bytes.slice(),
            header,
        };
        this.entries.set(record.uniqueId, { record, maps: new Set(), loaded: options.loaded ?? false });
        this.notify();
        return record;
    }

    get(uniqueId: string): ReflectionData | undefined {
        return this.entries.get(uniqueId)?.record;
    }

    /** Every record kept, in the order they were added. The same array until one is added or dropped ({@link subscribe}) */
    list(): ReflectionData[] {
        if (!this.listCache) this.listCache = [...this.entries.values()].map(entry => entry.record);
        return this.listCache;
    }

    /** The maps that read their observations from a record, by unique ID */
    mapsOf(uniqueId: string): string[] {
        return [...(this.entries.get(uniqueId)?.maps ?? [])];
    }

    /** A map reads its observations from the record from now on. Throws for a record that is not kept */
    hold(uniqueId: string, mapUid: string): void {
        const entry = this.entries.get(uniqueId);
        if (!entry) throw new Error(`No reflection data with uniqueID ${uniqueId}`);
        entry.maps.add(mapUid);
    }

    /** A map no longer reads its observations from the record (it was deleted, or given others) */
    release(uniqueId: string, mapUid: string): void {
        const entry = this.entries.get(uniqueId);
        if (!entry) return;
        entry.maps.delete(mapUid);
        this.dropIfUnheld(entry);
    }

    /**
     * The user no longer wants a record loaded for itself: dropped, unless maps hold it. Throws for a record that
     * is not kept.
     */
    remove(uniqueId: string): void {
        const entry = this.entries.get(uniqueId);
        if (!entry) throw new Error(`No reflection data with uniqueID ${uniqueId}`);
        entry.loaded = false;
        this.dropIfUnheld(entry);
    }

    /** Drop every record: the instance is closing, or a session replaces what was loaded */
    clear(): void {
        if (this.entries.size === 0) return;
        this.entries.clear();
        this.notify();
    }

    /** Called when a record is added or dropped. Returns what stops the calls. */
    subscribe(listener: () => void): () => void {
        this.listeners.add(listener);
        return () => this.listeners.delete(listener);
    }

    private dropIfUnheld(entry: Entry): void {
        if (entry.loaded || entry.maps.size > 0) return;
        this.entries.delete(entry.record.uniqueId);
        this.notify();
    }

    private notify(): void {
        this.listCache = null;
        this.listeners.forEach(listener => {
            try {
                listener();
            } catch (err) {
                console.error("Error in a reflection data listener", err);
            }
        });
    }
}
