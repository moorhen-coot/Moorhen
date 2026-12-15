/**
 * The maps' families, and which maps the mouse wheel changes (store mapLinks), in a session.
 *
 * Both are saved with each map: the uniqueId of its parent, and whether it scrolls. A session
 * keeps a map's uniqueId, so the parent is found again by it.
 */
import type { MapLinksState } from "../store/mapLinksSlice";

/** What a session holds of them for one map: mapDataSession has these fields. */
export type MapLinksInSession = {
    uniqueId: string;
    /** Absent (undefined, null or "") for a map with no parent, and in sessions older than the field. */
    parentUniqueId?: string | null;
    /** Absent in sessions older than the field. */
    scroll?: boolean | null;
};

/** What to save for a map. */
export const mapLinksToSession = (mapUid: string, links: MapLinksState | undefined): { parentUniqueId?: string; scroll: boolean } => ({
    parentUniqueId: links?.parents[mapUid],
    scroll: Boolean(links?.scrollMapUids.includes(mapUid)),
});

/**
 * What to restore, given the maps that did load (a map whose data could not be read is not there
 * to be linked to).
 *
 * @returns The links to make, and the maps the wheel changes - null when the session is older
 * than the field, and what is active when it is loaded decides, as it did then.
 */
export const mapLinksFromSession = (
    saved: readonly MapLinksInSession[],
    loadedUids: readonly string[]
): { links: { childUid: string; parentUid: string }[]; scrollMapUids: string[] | null } => {
    const loaded = new Set(loadedUids);
    const links = saved
        .filter(
            map => map.parentUniqueId && map.parentUniqueId !== map.uniqueId && loaded.has(map.uniqueId) && loaded.has(map.parentUniqueId)
        )
        .map(map => ({ childUid: map.uniqueId, parentUid: map.parentUniqueId }));
    const hasScroll = saved.some(map => map.scroll !== undefined && map.scroll !== null);
    return {
        links,
        scrollMapUids: hasScroll ? saved.filter(map => map.scroll && loaded.has(map.uniqueId)).map(map => map.uniqueId) : null,
    };
};
