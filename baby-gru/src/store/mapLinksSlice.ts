import { type PayloadAction, createSelector, createSlice } from "@reduxjs/toolkit";
import { setActiveMap } from "./generalStatesSlice";
import { addMapList, emptyMaps, removeMap } from "./mapsSlice";

/**
 * Which maps belong together, and which ones the mouse wheel changes. Plain data, keyed by map uid.
 * See .roadmaps/map-links.md.
 *
 * **Links.** A map can have a parent: a difference map is the child of the map it is the difference of. A family is
 * a parent and its children; what is known of one member can be asked of the others (the density clicked in a map is
 * looked for in its difference map too). One level only: a parent has no parent. Maps that reach the store together
 * (`addMapList`: the maps of one MTZ file, map files opened together) are linked there and then, the first map that is
 * not a difference map being the parent of the others; the user links and unlinks the rest from the map card.
 *
 * **Scroll.** "Active" used to mean two things: the map refined against, and the map the wheel changes the contour
 * level of. The first is still `generalStates.activeMap`. The second is `scrollMapUids` here, and can be several maps:
 * a parent made to scroll takes its children with it, and each can then be set on its own. `setActiveMap` still does
 * both, so what set the active map before now also sets the wheel on it and on its children.
 */
export type MapLinksState = {
    /** Child uid to parent uid */
    parents: Record<string, string>;
    /** The maps whose contour level the mouse wheel changes, in the order they were set */
    scrollMapUids: string[];
};

const initialState: MapLinksState = {
    parents: {},
    scrollMapUids: [],
};

/** The uids of the children of a map, in the order they were linked */
export const childrenOf = (parents: Record<string, string>, mapUid: string): string[] =>
    Object.keys(parents).filter(childUid => parents[childUid] === mapUid);

/** The family a map is in, parent first: itself alone if it is linked to nothing */
export const familyOf = (parents: Record<string, string>, mapUid: string): string[] => {
    const parentUid = parents[mapUid] ?? mapUid;
    return [parentUid, ...childrenOf(parents, parentUid)];
};

/** Link (draft): one level only, so the parent's own parent is taken, and the child's children follow it */
const link = (state: MapLinksState, childUid: string, parentUid: string): void => {
    const top = state.parents[parentUid] ?? parentUid;
    if (top === childUid) {
        return;
    }
    childrenOf(state.parents, childUid).forEach(grandChild => {
        state.parents[grandChild] = top;
    });
    state.parents[childUid] = top;
    // A map joining a family that scrolls scrolls with it
    if (state.scrollMapUids.includes(top) && !state.scrollMapUids.includes(childUid)) {
        state.scrollMapUids.push(childUid);
    }
};

const mapLinksSlice = createSlice({
    name: "mapLinks",
    initialState,
    reducers: {
        /** Make a map the child of another. A map has one parent: this replaces the one it had. */
        linkMap: (state, action: PayloadAction<{ childUid: string; parentUid: string }>) => {
            link(state, action.payload.childUid, action.payload.parentUid);
        },
        /** Take a map out of its family: a child leaves its parent, a parent lets go of all its children */
        unlinkMap: (state, action: PayloadAction<string>) => {
            delete state.parents[action.payload];
            childrenOf(state.parents, action.payload).forEach(childUid => {
                delete state.parents[childUid];
            });
        },
        /** Replace all the links */
        setMapLinks: (state, action: PayloadAction<Record<string, string>>) => {
            state.parents = { ...action.payload };
        },
        /**
         * Whether the mouse wheel changes a map's contour level. A parent takes its children with it, on and off; a
         * child is set alone.
         */
        setMapScroll: (state, action: PayloadAction<{ mapUid: string; scroll: boolean }>) => {
            const { mapUid, scroll } = action.payload;
            const changed = [mapUid, ...childrenOf(state.parents, mapUid)];
            state.scrollMapUids = state.scrollMapUids.filter(uid => !changed.includes(uid));
            if (scroll) {
                state.scrollMapUids.push(...changed);
            }
        },
        /** Replace the maps the wheel changes: a session loaded (utils/sessionMapLinks.ts) */
        setScrollMaps: (state, action: PayloadAction<string[]>) => {
            state.scrollMapUids = [...new Set(action.payload)];
        },
    },
    extraReducers: builder => {
        builder
            // Maps that arrive together belong together: the first that is not a difference map is the parent
            .addCase(addMapList, (state, action) => {
                const parent = action.payload.find(map => !map.isDifference);
                if (!parent) {
                    return;
                }
                action.payload.filter(map => map !== parent).forEach(map => link(state, map.uniqueId, parent.uniqueId));
            })
            .addCase(removeMap, (state, action) => {
                const mapUid = action.payload.uniqueId;
                delete state.parents[mapUid];
                childrenOf(state.parents, mapUid).forEach(childUid => {
                    delete state.parents[childUid];
                });
                state.scrollMapUids = state.scrollMapUids.filter(uid => uid !== mapUid);
            })
            .addCase(emptyMaps, () => initialState)
            // The active map is the one refined against and, with its children, the one the wheel changes
            .addCase(setActiveMap, (state, action) => {
                const mapUid = action.payload?.uniqueId;
                state.scrollMapUids = mapUid ? [mapUid, ...childrenOf(state.parents, mapUid)] : [];
            });
    },
});

type StateWithMapLinks = { mapLinks: MapLinksState };

/** The uid of a map's parent, undefined if it has none */
export const selectMapParentUid = (state: StateWithMapLinks, mapUid: string): string | undefined => state.mapLinks.parents[mapUid];

/** The uids of a map's children */
export const selectMapChildUids = createSelector(
    [(state: StateWithMapLinks) => state.mapLinks.parents, (_state: StateWithMapLinks, mapUid: string) => mapUid],
    (parents, mapUid) => childrenOf(parents, mapUid)
);

/** The uids of the family a map is in, parent first */
export const selectMapFamilyUids = createSelector(
    [(state: StateWithMapLinks) => state.mapLinks.parents, (_state: StateWithMapLinks, mapUid: string) => mapUid],
    (parents, mapUid) => familyOf(parents, mapUid)
);

export const selectIsScrollMap = (state: StateWithMapLinks, mapUid: string): boolean => state.mapLinks.scrollMapUids.includes(mapUid);

export const { linkMap, unlinkMap, setMapLinks, setMapScroll, setScrollMaps } = mapLinksSlice.actions;

export default mapLinksSlice.reducer;
