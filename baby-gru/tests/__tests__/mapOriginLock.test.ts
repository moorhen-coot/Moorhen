/**
 * "Draw full map" (origin lock): a setting of each representation of a map (`MapRepresentationData.originLock`), not
 * of the map. `MoorhenMap` has no `isOriginLocked` / `drawOrigin` fields and no `toggleOriginLock` any more: the lock
 * is set in a representation's record, code that asks about the map goes through `selectOriginLockedRepresentation`,
 * and locking again draws around the centre the representation had when it was unlocked, wherever that came from (a
 * scene, a session).
 */
import { describe, expect, it } from "@jest/globals";
import { lockedCentreFollowingView } from "../../src/InstanceManager/mapDisplayRecords";
import { createMoorhenStore } from "../../src/store/MoorhenReduxStore";
import { addMap } from "../../src/store/mapsSlice";
import {
    addMapRepresentation,
    selectMapRepresentation,
    selectOriginLockedRepresentation,
    setMapRepresentation,
    setPrimaryMapRepresentation,
} from "../../src/store/mapRepresentationsSlice";
import { MoorhenMap } from "../../src/utils/MoorhenMap";
import { type MapRepresentationData, isViewOutside, originLockFor } from "../../src/utils/Representation/mapRepresentationData";

const record = (id: string, changes: Partial<MapRepresentationData> = {}): MapRepresentationData => ({
    id,
    mapUid: "map-1",
    visible: true,
    contourLevel: 0.3,
    radius: { local: 30, full: 120 },
    style: "solid",
    alpha: { lines: 1, "lit-lines": 1, solid: 1, slice: 1 },
    colour: null,
    positiveColour: null,
    negativeColour: null,
    colourByMap: null,
    colourShift: null,
    originLock: null,
    slice: null,
    viewDependentTransparency: false,
    ...changes,
});

/** A map with its fields only (no Coot), in a store of its own */
const mapInStore = (fields: Partial<MoorhenMap> = {}) => {
    const store = createMoorhenStore();
    const map: MoorhenMap = Object.assign(Object.create(MoorhenMap.prototype), { molNo: 1, uniqueId: "map-1", store, initialDisplay: null, ...fields });
    store.dispatch(addMap(map));
    return { store, map };
};

describe("the map has no origin lock of its own", () => {
    it("has none of the old fields or of the methods that set them", () => {
        const { map } = mapInStore();
        ["isOriginLocked", "drawOrigin", "otherMapForColouring", "toggleOriginLock", "setOtherMapForColouring"].forEach(name =>
            expect(name in map).toBe(false)
        );
    });

    it("a lock on a second representation is seen", () => {
        const { store } = mapInStore();
        store.dispatch(addMapRepresentation(record("first")));
        expect(selectOriginLockedRepresentation(store.getState(), "map-1")).toBeUndefined();
        store.dispatch(addMapRepresentation(record("second", { originLock: { centre: [10, 20, 30] } })));
        expect(selectOriginLockedRepresentation(store.getState(), "map-1")?.id).toBe("second");
    });

    it("what is shown counts: a hidden locked representation does not lock a map shown around the view", () => {
        const { store } = mapInStore();
        store.dispatch(addMapRepresentation(record("first")));
        store.dispatch(addMapRepresentation(record("second", { visible: false, originLock: { centre: [10, 20, 30] } })));
        expect(selectOriginLockedRepresentation(store.getState(), "map-1")).toBeUndefined();
        // With the whole map hidden, where it would be drawn
        store.dispatch(setMapRepresentation({ id: "first", changes: { visible: false } }));
        expect(selectOriginLockedRepresentation(store.getState(), "map-1")?.id).toBe("second");
    });

    it("centreOnMap goes to the centre of the locked representation, at its radius", async () => {
        const { store, map } = mapInStore({ mapCentre: [0, 0, 0] });
        store.dispatch(addMapRepresentation(record("first")));
        store.dispatch(addMapRepresentation(record("second", { originLock: { centre: [10, 20, 30] }, radius: { local: 30, full: 110 } })));
        await map.centreOnMap();
        expect(store.getState().sceneSettings.origin).toEqual([-10, -20, -30]);
        expect(store.getState().sceneSettings.zoom).toBeCloseTo(110 / 22);
    });
});

describe("the view leaving what is drawn", () => {
    const locked = record("locked", { originLock: { centre: [10, 20, 30] }, radius: { local: 30, full: 100 } });

    it("a locked representation is left beyond its full-map radius, less the margin", () => {
        // The view is a scene origin: the negative of the point looked at
        expect(isViewOutside(locked, [-10, -20, -30])).toBe(false);
        expect(isViewOutside(locked, [-105, -20, -30])).toBe(false);
        expect(isViewOutside(locked, [-105, -20, -30], 8)).toBe(true);
        expect(isViewOutside(locked, [-115, -20, -30])).toBe(true);
    });

    it("one that follows the view never is", () => {
        expect(isViewOutside(record("following"), [-1000, 0, 0])).toBe(false);
    });
});

describe("locking again", () => {
    it("a representation locks again around the centre it had, wherever that came from", () => {
        const { store, map } = mapInStore({ isEM: true, mapCentre: [-1, -2, -3] });
        // Locked at C1 by a scene, not at the map's own centre
        store.dispatch(addMapRepresentation(record("r", { originLock: { centre: [10, 20, 30] } })));

        store.dispatch(setMapRepresentation({ id: "r", changes: { originLock: null } }));
        expect(selectMapRepresentation(store.getState(), "r").originLock).toBeNull();
        const state = store.getState();
        const originLock = originLockFor(selectMapRepresentation(state, "r"), map, state.sceneSettings.origin);
        store.dispatch(setMapRepresentation({ id: "r", changes: { originLock } }));
        // The record it was: the centre is only remembered while unlocked
        expect(selectMapRepresentation(store.getState(), "r")).toStrictEqual(record("r", { originLock: { centre: [10, 20, 30] } }));
    });

    it("each representation keeps its own centre, whoever unlocks it", () => {
        const { store, map } = mapInStore();
        store.dispatch(addMapRepresentation(record("first", { originLock: { centre: [1, 2, 3] } })));
        store.dispatch(addMapRepresentation(record("second", { originLock: { centre: [10, 20, 30] } })));
        store.dispatch(setPrimaryMapRepresentation({ mapUid: "map-1", changes: { originLock: null } }));
        store.dispatch(setMapRepresentation({ id: "second", changes: { originLock: null } }));
        const view = store.getState().sceneSettings.origin;
        expect(originLockFor(selectMapRepresentation(store.getState(), "first"), map, view)).toEqual({ centre: [1, 2, 3] });
        expect(originLockFor(selectMapRepresentation(store.getState(), "second"), map, view)).toEqual({ centre: [10, 20, 30] });
    });

    it("never locked before: an EM map around its own centre, another map around the view", () => {
        const view = [-7, -8, -9];
        // mapCentre and the view are scene origins: the negative of the point
        expect(originLockFor(record("r"), { isEM: true, isCube: false, mapCentre: [-1, -2, -3], cellCentre: null }, view)).toEqual({ centre: [1, 2, 3] });
        expect(originLockFor(record("r"), { isEM: false, isCube: false, mapCentre: [-1, -2, -3], cellCentre: null }, view)).toEqual({ centre: [7, 8, 9] });
        expect(originLockFor(undefined, { isEM: true, isCube: false, mapCentre: null, cellCentre: null }, view)).toEqual({ centre: [7, 8, 9] });
    });
});

describe("an EM map read from an MTZ repeats: the cell the view is in is drawn", () => {
    const map = {
        isEM: true,
        dataOrigin: "mtz",
        headerInfo: { cell: { a: 100, b: 100, c: 100 } },
    } as unknown as MoorhenMap;

    it("stays while the view is in the cell drawn", () => {
        expect(lockedCentreFollowingView(map, record("r", { originLock: { centre: [50, 50, 50] } }), [-60, -40, -50])).toBeNull();
    });

    it("moves each locked representation by its own centre", () => {
        // The view (a scene origin, negated) has moved one cell along x
        const view = [-160, -40, -50];
        expect(lockedCentreFollowingView(map, record("first", { originLock: { centre: [50, 50, 50] } }), view)).toEqual([150, 50, 50]);
        // A second representation already there stays
        expect(lockedCentreFollowingView(map, record("second", { originLock: { centre: [150, 50, 50] } }), view)).toBeNull();
        // One that follows the view has nothing to move
        expect(lockedCentreFollowingView(map, record("third"), view)).toBeNull();
    });

    it("follows the view to negative coordinates too", () => {
        // The view (a scene origin, negated) is at x = -30: the cell from -100 to 0. Picking the cell by truncating
        // gave the cell already drawn, and the map stayed behind
        expect(lockedCentreFollowingView(map, record("r", { originLock: { centre: [50, 50, 50] } }), [30, -40, -50])).toEqual([-50, 50, 50]);
        // Several cells away, on several axes at once
        expect(lockedCentreFollowingView(map, record("r", { originLock: { centre: [50, 50, 50] } }), [260, -40, -380])).toEqual([-250, 50, 350]);
    });

    it("where it lands, the view is in the cell drawn: it does not move again", () => {
        const views = [[30, -40, -50], [260, -40, -380], [-160, -40, -50], [-99.9, 149.9, 0.1]];
        views.forEach(view => {
            const moved = lockedCentreFollowingView(map, record("r", { originLock: { centre: [50, 50, 50] } }), view);
            expect(moved).not.toBeNull();
            expect(lockedCentreFollowingView(map, record("r", { originLock: { centre: moved } }), view)).toBeNull();
        });
    });

    it("moves by whole cells from where it is locked, not back to the map's own centre", () => {
        // Locked off the map's centre (a scene, a host): the offset is kept
        expect(lockedCentreFollowingView(map, record("r", { originLock: { centre: [40, 55, 50] } }), [-160, -40, -50])).toEqual([140, 55, 50]);
    });

    it("leaves other maps alone", () => {
        const mapFile = { ...map, dataOrigin: "mapFile" } as unknown as MoorhenMap;
        expect(lockedCentreFollowingView(mapFile, record("r", { originLock: { centre: [50, 50, 50] } }), [-160, -40, -50])).toBeNull();
    });
});
