/**
 * The quick slots: the four items of the inner ring.
 *
 * They are the user's to set: Ctrl + click an item, then click the slot it should go in
 * (MoorhenRadialMenu). Until one is set, a kind of target shows the defaults its wheel comes
 * with. Using an item changes nothing: a slot holds what was put there, where it was put, so a
 * direction that has been learnt stays learnt.
 *
 * Each kind of target has its own four (SlotSet), remembered in the browser between sessions.
 */
import type { SlotSet } from "./types";

type SlotState = Partial<Record<SlotSet, string[]>>;

const STORAGE_KEY = "moorhen.radialMenu.quickSlots";
export const SLOT_COUNT = 4;

const read = (): SlotState => {
    try {
        const stored = window.localStorage.getItem(STORAGE_KEY);
        return stored ? (JSON.parse(stored) as SlotState) : {};
    } catch {
        // No storage (private mode, an embedding that forbids it): the defaults, every time
        return {};
    }
};

const write = (state: SlotState): void => {
    try {
        window.localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
    } catch {
        // As above: nothing to remember them in
    }
};

/** Four item ids from a list: "" for each one missing. */
const fourOf = (ids: readonly unknown[]): string[] =>
    Array.from({ length: SLOT_COUNT }, (_, index) => (typeof ids[index] === "string" ? (ids[index] as string) : ""));

/**
 * The slots with an item put in one of them. An item that was in another slot changes places
 * with what was in this one, so nothing is in two slots and nothing is lost.
 */
export const withSlotSet = (slots: readonly string[], index: number, id: string): string[] => {
    const next = fourOf(slots);
    if (index < 0 || index >= SLOT_COUNT) return next;
    const from = next.indexOf(id);
    if (from >= 0) next[from] = next[index];
    next[index] = id;
    return next;
};

/** The item ids in the four slots of a set; "" for a slot with nothing in it. */
export const slotIds = (set: SlotSet, defaults: string[]): string[] => {
    const stored = read()[set];
    return fourOf(Array.isArray(stored) ? stored : defaults);
};

/** Put an item in a slot of a set, and remember it. */
export const setSlot = (set: SlotSet, index: number, id: string, defaults: string[]): void => {
    const state = read();
    // From the first slot set on, all four are the user's: the defaults shown until then are kept where they were
    const current = Array.isArray(state[set]) ? state[set] : defaults;
    write({ ...state, [set]: withSlotSet(current, index, id) });
};
