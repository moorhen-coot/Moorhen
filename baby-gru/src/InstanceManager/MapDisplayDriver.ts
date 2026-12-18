import {
    addMapRepresentation,
    removeMapRepresentationsOfMap,
    selectPrimaryMapRepresentation,
    setMapRepresentation,
} from "../store/mapRepresentationsSlice";
import type { RootState } from "../store/MoorhenReduxStore";
import type { MoorhenMap } from "../utils/MoorhenMap";
import { MapRepresentation } from "../utils/Representation/MapRepresentation";
import type { MapRepresentationData } from "../utils/Representation/mapRepresentationData";
import { guid } from "../utils/utils";
import { onGpuMapContoursChanged } from "../WebGPUComponents/mapContour/setting";
import { enqueueSnackbar } from "../store/snackbarSlice";
import {
    hiddenBySceneSnackbar,
    initialMapRepresentationRecords,
    isHiddenBySceneDefault,
    lockedCentreFollowingView,
} from "./mapDisplayRecords";
import type { MoorhenInstance } from "./MoorhenInstance";

/**
 * Draws the maps of an instance from their representation records (`mapRepresentations` slice), outside React
 * (replaces MoorhenMapManager). One per instance, started by `startInstance`, stopped by `cleanup`.
 *
 * On every store change it:
 * - gives each new map its first record (defaults and the map's `initialDisplay`), and removes the records of closed
 *   maps;
 * - creates / disposes a `MapRepresentation` per record, and tells it when its record changed;
 * - re-contours representations that follow the view when the view moves (or on mouse up, with
 *   `reContourMapOnlyOnMouseUp`), and all of them when the line width changes.
 *
 * See .roadmaps/map-display.md.
 */
export class MapDisplayDriver {
    private readonly instance: MoorhenInstance;
    private readonly representations = new Map<string, MapRepresentation>();
    /**
     * Smaller radius while the user drags the contour level (useFastContourMode), per map uid and per control asking
     * for it: transient, not in the store
     */
    private readonly fastRadii = new Map<string, Map<unknown, number>>();
    private knownMapUids = new Set<string>();

    private lastRecordsSeen: RootState["mapRepresentations"]["representations"] | null = null;
    private lastMaps: RootState["maps"] | null = null;
    private lastRecords: Record<string, MapRepresentationData> = {};
    private lastOrigin: number[] | null = null;
    private lastLineWidth: number | null = null;
    private lastFastRadii = new Map<string, number | null>();

    private unsubscribe: (() => void) | null = null;
    private unsubscribeGpuMode: (() => void) | null = null;
    private processing = false;
    private changedWhileProcessing = false;

    constructor(instance: MoorhenInstance) {
        this.instance = instance;
    }

    start(): void {
        this.stop();
        const state = this.instance.store.getState();
        this.lastOrigin = state.sceneSettings.origin;
        this.lastLineWidth = state.mapContourSettings.mapLineWidth;
        this.unsubscribe = this.instance.store.subscribe(() => this.onStoreChange());
        // Maps moved to the GPU contours (Coot's buffers come off) or back to Coot (contour them again)
        this.unsubscribeGpuMode = onGpuMapContoursChanged(() => {
            this.representations.forEach(representation => void representation.redraw());
        });
        // No document in Node (API tests)
        if (typeof document !== "undefined") {
            document.addEventListener("mouseup", this.onMouseUp, { capture: true });
        }
        this.onStoreChange();
    }

    stop(): void {
        this.unsubscribe?.();
        this.unsubscribe = null;
        this.unsubscribeGpuMode?.();
        this.unsubscribeGpuMode = null;
        if (typeof document !== "undefined") {
            document.removeEventListener("mouseup", this.onMouseUp, { capture: true });
        }
        this.representations.forEach(representation => representation.dispose());
        this.representations.clear();
        this.fastRadii.clear();
        this.knownMapUids = new Set();
        this.lastMaps = null;
        this.lastRecordsSeen = null;
        this.lastRecords = {};
        this.lastFastRadii.clear();
    }

    /** The representations drawing a map */
    getRepresentations(mapUid: string): MapRepresentation[] {
        return [...this.representations.values()].filter(representation => representation.map.uniqueId === mapUid);
    }

    /** The representation drawing a record, if its map is loaded */
    getRepresentation(id: string): MapRepresentation | undefined {
        return this.representations.get(id);
    }

    /**
     * Every representation as faded as its record says (`MapRepresentationData.fade`), whatever a movie left it at:
     * a scene shown, a movie keyframe landed on. The caller asks for the redraw.
     */
    fadesFromRecords(): void {
        this.onStoreChange();
        this.representations.forEach(representation => representation.fadeFromRecord());
    }

    /**
     * A record with the fade its representation has now, for whoever saves what is shown (a scene recorded): a movie
     * fades the representation and not the record. The field is left out when solid.
     */
    withLiveFade(record: MapRepresentationData): MapRepresentationData {
        const { fade: _fade, ...rest } = record;
        const live = this.representations.get(record.id)?.fade ?? record.fade ?? 1;
        return live < 1 ? { ...rest, fade: live } : rest;
    }

    /**
     * Contour a map's representations again (its data changed: map updated after a refinement, reflections
     * replaced...). Resolves once drawn.
     */
    redrawMap(mapUid: string): Promise<void> {
        this.onStoreChange();
        return Promise.all(this.getRepresentations(mapUid).map(representation => representation.redraw())).then(() => undefined);
    }

    /**
     * Contour every map representation that follows the view around `origin` (a scene origin: the negated view
     * centre) instead of the store's, and resolve once all are drawn. For a movie export, which drives the camera
     * itself and captures each frame only once the scene has caught up (originFollowing.ts).
     */
    contourMapsAt(origin: readonly number[]): Promise<void> {
        const centre = [-origin[0], -origin[1], -origin[2]] as [number, number, number];
        return Promise.all([...this.representations.values()].map(representation => representation.contourAround(centre))).then(() => undefined);
    }

    /**
     * Draw a map's representations with a smaller radius around the view, even when its origin is locked, while the
     * user changes its contour level quickly (useFastContourMode); null to go back to the records. Not a setting:
     * nothing is written to the store. Ignored by GPU contours, which are fast enough at any radius.
     *
     * Several controls change a map's level (the scroll wheel, the card's slider, each chip's), each ending its own
     * fast mode after its own delay: the map stays small while any of them asks for it (the smallest radius asked),
     * so one ending does not take it from another still in use.
     * @param owner - Who asks, to give it back with null: any value of its own (one per hook instance)
     */
    setFastRadius(mapUid: string, radius: number | null, owner: unknown = "default"): void {
        const asked = this.fastRadii.get(mapUid) ?? new Map<unknown, number>();
        if (radius && radius > 0) {
            asked.set(owner, radius);
            this.fastRadii.set(mapUid, asked);
        } else {
            asked.delete(owner);
            if (asked.size === 0) {
                this.fastRadii.delete(mapUid);
            }
        }
        this.onStoreChange();
    }

    private onStoreChange(): void {
        // Dispatches made while processing (records written below) are handled in the next loop, not re-entrantly
        if (this.processing) {
            this.changedWhileProcessing = true;
            return;
        }
        this.processing = true;
        try {
            do {
                this.changedWhileProcessing = false;
                this.process();
            } while (this.changedWhileProcessing);
        } catch (err) {
            console.error("Map display driver failed:", err);
        } finally {
            this.processing = false;
        }
    }

    /**
     * EM maps read from an MTZ repeat: each of their locked representations draws the cell the view is in. Writes the
     * records that move (re-entrant dispatch: handled in the next loop).
     */
    private followViewWithLockedCells(state: RootState, origin: RootState["sceneSettings"]["origin"]): void {
        const maps = state.maps.filter(map => map.isEM && map.dataOrigin === "mtz");
        if (maps.length === 0) return;
        Object.values(state.mapRepresentations.representations).forEach(record => {
            const map = record.originLock ? maps.find(item => item.uniqueId === record.mapUid) : undefined;
            const centre = map ? lockedCentreFollowingView(map, record, origin) : null;
            if (centre) {
                this.instance.dispatch(setMapRepresentation({ id: record.id, changes: { originLock: { centre } } }));
            }
        });
    }

    private process(): void {
        const store = this.instance.store;
        let state = store.getState();
        const origin = state.sceneSettings.origin;
        const viewMoved = origin !== this.lastOrigin;

        // Records too: a map left without any (its last removed, a scene's dropped) gets a new one
        const mapsChanged = state.maps !== this.lastMaps;
        if (mapsChanged || state.mapRepresentations.representations !== this.lastRecordsSeen) {
            this.syncMaps(state.maps);
            this.lastMaps = state.maps;
            state = store.getState();
            this.lastRecordsSeen = state.mapRepresentations.representations;
        }

        if (viewMoved) {
            this.followViewWithLockedCells(state, origin);
            state = store.getState();
        }

        this.syncRepresentations(state.mapRepresentations.representations, mapsChanged);
        this.syncFastRadii(state);

        if (state.mapContourSettings.mapLineWidth !== this.lastLineWidth) {
            this.lastLineWidth = state.mapContourSettings.mapLineWidth;
            this.cootContoured().forEach(representation => void representation.redraw());
        }
        if (viewMoved) {
            this.lastOrigin = origin;
            if (!state.mapContourSettings.reContourMapOnlyOnMouseUp) {
                this.cootContoured().forEach(representation => representation.onViewMoved());
            }
        }
    }

    /**
     * The representations Coot contours. The others are hidden, slices (drawn by the map) or GPU contours (the WebGPU
     * map layer reads their records from the store): view moves and line width changes are nothing to them.
     */
    private cootContoured(): MapRepresentation[] {
        return [...this.representations.values()].filter(representation => representation.contouredByCoot);
    }

    /**
     * New maps get their records: as the scene shown draws new maps, with the display they were loaded with
     * (mapDisplayRecords.ts). A map left without any (its last removed by a host, a scene's records for it dropped)
     * gets them again. Closed maps lose their records, and representations coloured by a closed map go back to their
     * own colour.
     */
    private syncMaps(maps: RootState["maps"]): void {
        const dispatch = this.instance.dispatch;
        const uids = new Set(maps.map(map => map.uniqueId));
        maps.forEach(map => {
            const isNew = !this.knownMapUids.has(map.uniqueId);
            const state = this.instance.store.getState();
            if (selectPrimaryMapRepresentation(state, map.uniqueId)) return;
            // One left without any: at the defaults, not as it was loaded
            const records = initialMapRepresentationRecords(map, state, guid(), isNew ? (map.initialDisplay ?? null) : null);
            records.forEach(record => dispatch(addMapRepresentation(record)));
            // Loaded to be shown, in a scene that hides new maps of its kind: said, or it looks like a failed load
            if (isNew && isHiddenBySceneDefault(map, state)) dispatch(enqueueSnackbar(hiddenBySceneSnackbar(map, state)));
        });
        const closed = [...this.knownMapUids].filter(uid => !uids.has(uid));
        closed.forEach(uid => {
            this.fastRadii.delete(uid);
            this.lastFastRadii.delete(uid);
            dispatch(removeMapRepresentationsOfMap(uid));
        });
        if (closed.length > 0) {
            Object.values(this.instance.store.getState().mapRepresentations.representations)
                .filter(record => record.colourByMap && closed.includes(record.colourByMap.mapUid))
                .forEach(record => dispatch(setMapRepresentation({ id: record.id, changes: { colourByMap: null } })));
        }
        this.knownMapUids = uids;
    }

    /** One `MapRepresentation` per record: create, update or dispose */
    /**
     * @param mapsChanged - The map list changed: records already there for a map just added (a host may set a map's
     * display before adding it) get their representation now, though the records did not change. So do those
     * coloured by another map: it may be the one that just arrived (a scene naming a map loaded after it), and until
     * then they were drawn in their own colour.
     */
    private syncRepresentations(records: Record<string, MapRepresentationData>, mapsChanged = false): void {
        if (records === this.lastRecords && !mapsChanged) {
            return;
        }
        // Removed ones first: a record replaced by another for the same map (a scene shown) must not take down what
        // the new one draws (a map's 2D slice buffers are the map's: hiding the old one would cancel the new one's)
        this.representations.forEach((representation, id) => {
            if (!records[id]) {
                representation.dispose();
                this.representations.delete(id);
            }
        });
        // Those not drawn as a 2D slice first: one leaving the slice style hides the map's slice before one taking it
        // draws it (the slice buffers are the map's: hidden after, the new slice would be cancelled)
        const ordered = Object.values(records).sort((a, b) => Number(a.style === "slice") - Number(b.style === "slice"));
        ordered.forEach(record => {
            const existing = this.representations.get(record.id);
            if (existing) {
                if (record !== this.lastRecords[record.id] || (mapsChanged && record.colourByMap)) {
                    existing.update();
                }
                return;
            }
            const map: MoorhenMap | undefined = this.instance.getMapList().find(item => item.uniqueId === record.mapUid);
            if (map) {
                const representation = new MapRepresentation(record.id, map, this.instance);
                this.representations.set(record.id, representation);
                representation.update();
            }
        });
        this.lastRecords = records;
    }

    /** The fast-contour radius during interaction (`setFastRadius`) */
    private syncFastRadii(state: RootState): void {
        state.maps.forEach(map => {
            const asked = this.fastRadii.get(map.uniqueId);
            const radius = asked ? Math.min(...asked.values()) : null;
            if (radius !== (this.lastFastRadii.get(map.uniqueId) ?? null)) {
                this.lastFastRadii.set(map.uniqueId, radius);
                this.getRepresentations(map.uniqueId).forEach(representation => representation.setFastRadius(radius));
            }
        });
    }

    /** With `reContourMapOnlyOnMouseUp`, maps follow the view when the mouse is released */
    private readonly onMouseUp = (): void => {
        if (this.instance.store.getState().mapContourSettings.reContourMapOnlyOnMouseUp) {
            this.cootContoured().forEach(representation => representation.onViewMoved());
        }
    };
}
