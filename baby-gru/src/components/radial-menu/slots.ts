/**
 * The quick slots: the four items of the inner ring.
 *
 * A slot keeps its place. Using an item that is already in a slot changes nothing about where
 * it is; using one that is not puts it in the slot used longest ago. So the ring fills with what
 * is actually used, and a direction that has been learnt stays learnt - a list reordered by
 * recency would move everything on every use.
 *
 * Each kind of target has its own four (SlotSet), remembered in the browser between sessions.
 */
import type { SlotSet } from "./types";

type Slot = { id: string; usedAt: number };
type SlotState = Partial<Record<SlotSet, Slot[]>>;

const STORAGE_KEY = "moorhen.radialMenu.slots";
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

/** The four slots of a set, the defaults standing in for any that were never filled. */
const slotsOf = (state: SlotState, set: SlotSet, defaults: string[]): Slot[] => {
    const stored = state[set] ?? [];
    const slots: Slot[] = [];
    for (let index = 0; index < SLOT_COUNT; index++) {
        const slot = stored[index];
        if (slot?.id) {
            slots.push(slot);
        } else {
            // A default not already in a slot; the earlier the default, the more recent it counts
            const fallback = defaults.find(id => !stored.some(other => other?.id === id) && !slots.some(other => other.id === id));
            slots.push({ id: fallback ?? "", usedAt: -index });
        }
    }
    return slots;
};

/** The item ids in the four slots of a set; "" for a slot with nothing in it. */
export const slotIds = (set: SlotSet, defaults: string[]): string[] => slotsOf(read(), set, defaults).map(slot => slot.id);

/** Note that an item was used. */
export const noteUsed = (set: SlotSet, id: string, defaults: string[]): void => {
    const state = read();
    const slots = slotsOf(state, set, defaults);
    const now = Date.now();
    const existing = slots.find(slot => slot.id === id);
    if (existing) {
        existing.usedAt = now;
    } else {
        const empty = slots.find(slot => !slot.id);
        const oldest = empty ?? slots.reduce((least, slot) => (slot.usedAt < least.usedAt ? slot : least));
        oldest.id = id;
        oldest.usedAt = now;
    }
    write({ ...state, [set]: slots });
};
