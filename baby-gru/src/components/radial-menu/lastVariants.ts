/**
 * The variant an item runs when the item itself is clicked.
 *
 * Most items with variants only open their fan: Delete does not delete anything until what to
 * delete is chosen. A few are used over and over with the same variant (Refine, Drag atoms), and
 * for those the item can be clicked: it runs the variant used last, and says which on its wedge.
 * The fan is still there to pick another, which is then the one remembered.
 *
 * Remembered by the item's id, which is the same whatever was clicked, in the browser between
 * sessions. A variant the target does not have (3 residues, on a ligand) leaves what is
 * remembered alone: the item's default is run there instead.
 */
import type { RadialItem } from "./types";

const STORAGE_KEY = "moorhen.radialMenu.lastVariants";

const read = (): Record<string, string> => {
    try {
        const stored = window.localStorage.getItem(STORAGE_KEY);
        return stored ? (JSON.parse(stored) as Record<string, string>) : {};
    } catch {
        // No storage (private mode, an embedding that forbids it): the defaults, every time
        return {};
    }
};

/** The id of the variant of an item that was used last; null if none has been. */
export const lastVariantId = (itemId: string): string | null => read()[itemId] ?? null;

/** Note that a variant of an item was used. */
export const noteVariantUsed = (itemId: string, variantId: string): void => {
    try {
        window.localStorage.setItem(STORAGE_KEY, JSON.stringify({ ...read(), [itemId]: variantId }));
    } catch {
        // As above: nothing to remember it in
    }
};

/**
 * The variant a click on an item runs: the one used last if the item has it here, else its
 * default, else its first. Null for an item that only opens its fan (no `defaultVariant`).
 */
export const variantToRun = (item: RadialItem, lastId: string | null): RadialItem | null => {
    if (!item.children || item.defaultVariant === undefined) return null;
    const runnable = item.children.filter(child => child.run);
    return runnable.find(child => child.id === lastId) ?? runnable.find(child => child.id === item.defaultVariant) ?? runnable[0] ?? null;
};
