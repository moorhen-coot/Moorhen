import { AnyAction, Dispatch, Store } from "@reduxjs/toolkit";
import { Root } from "protobufjs";
import { batch } from "react-redux";
import { MoorhenInstance } from "@/InstanceManager";
import { USER_SCENE_FORMAT_VERSION, type UserSceneState } from "@/store/userSceneFormat";
import { whileRestoringSession } from "../InstanceManager/StoreSync";
import { slabFromCamera } from "../WebGLgComponents/slab";
import { moorhensession } from "../protobuf/MoorhenSession";
import {
    MoorhenReduxStoreType,
    addCustomRepresentation,
    addFracPathOverlay,
    addImageOverlay,
    addLatexOverlay,
    addMap,
    addMolecule,
    addSvgPathOverlay,
    addTextOverlay,
    emptyMaps,
    emptyMolecules,
    emptyOverlays,
    enableUpdatingMaps,
    setAmbient,
    setBackgroundColor,
    setCameraSnap,
    setClipEnd,
    setClipStart,
    setConnectedMoleculeMolNo,
    setDepthBlurDepth,
    setDepthBlurRadius,
    setDiffuse,
    setDoEdgeDetect,
    setDoPerspectiveProjection,
    setDoSSAO,
    setDoShadow,
    setEdgeDetectDepthScale,
    setEdgeDetectDepthThreshold,
    setEdgeDetectNormalScale,
    setEdgeDetectNormalThreshold,
    setFoFcMapMolNo,
    setFogClipOffset,
    setFogEnd,
    setFogStart,
    setLightPosition,
    setOrigin,
    setPerspectiveEyeDistance,
    setQuat,
    setReflectionMapMolNo,
    setSpecular,
    setSpecularPower,
    setSsaoBias,
    setSsaoRadius,
    setTwoFoFcMapMolNo,
    setUseOffScreenBuffers,
    setZoom,
} from "../store";
import { MoorhenAnnotation, addAnnotations, emptyAnnotations, newAnnotation } from "../store/annotationsSlice";
import { type LoadedDictionary, emptyDictionaries } from "../store/dictionariesSlice";
import { setActiveMap } from "../store/generalStatesSlice";
import { showErrorReport } from "../store/globalUISlice";
import type { MapStyle } from "../store/mapContourSettingsSlice";
import { linkMap, setScrollMaps } from "../store/mapLinksSlice";
import { selectIsMapVisible, selectPrimaryMapRepresentation } from "../store/mapRepresentationsSlice";
import { newMovie, selectKeyframe, setMovies } from "../store/movieSlice";
import { addShapeOverlay, setOverlayDrawOrder, shapesFromSession } from "../store/overlaysSlice";
import type {
    Overlay2DCircle,
    Overlay2DFracPath,
    Overlay2DImageSrcFrac,
    Overlay2DLatexSrcFrac,
    Overlay2DLine,
    Overlay2DPolygon,
    Overlay2DSvgPath,
    Overlay2DTextFrac,
} from "../store/overlaysSlice";
import { ThreeDObject, addObject, emptyObjects } from "../store/threeDObjectsSlice";
import { MoorhenVector, addVector, emptyVectors, migrateVectorLatexLabel } from "../store/vectorsSlice";
import { moorhen } from "../types/moorhen";
import { ColourRule } from "./MoorhenColourRule";
import { MoorhenMap } from "./MoorhenMap";
import { MoorhenMolecule } from "./MoorhenMolecule";
import { m2tParameters, residueEnvironmentOptions } from "./Representation/MoorhenMoleculeRepresentation";
import { currentAlpha, currentRadius } from "./Representation/mapRepresentationData";
import type { wormOptions } from "./Representation/wormRadii";
import { isReadForEveryMolecule, readDictionary } from "./dictionaries";
import { errorReportOf, errorText } from "./errorReports";
import { DEFAULT_SLICE_CONTOUR_SPACING } from "./mapSlice/mapSlice";
import { cameraFromSession, sessionFromCamera } from "./sessionCamera";
import { mapLinksFromSession, mapLinksToSession } from "./sessionMapLinks";
import { representationIdForRestore } from "./sessionRepresentation";
import { exportMovieState, readMovieData } from "./movieSession";
import { isTransient, withMigratedTags } from "./tags";
import { guid } from "./utils";

export interface backupKey {
    name?: string;
    label?: string;
    dateTime: string;
    type: string;
    serNo: string | number;
    molNames: string[];
    mapNames?: string[];
    mtzNames?: string[];
}

/** A molecule or map a saved session is without, or a map it is saved without the reflection data of, and why */
export type SessionSaveFailure = {
    /** "reflectionData": the map is saved, without its reflection data (no live map updates or R-factors) */
    kind: "molecule" | "map" | "reflectionData";
    uniqueId: string;
    name: string;
    error: unknown;
};

/** What a session is saved with of a map */
type SavedMap = {
    map: moorhen.Map;
    /** Its grid (a CCP4 map file); null in a backup, which keeps it beside the session in the browser */
    mapData: Uint8Array | null;
    /** Its MTZ; null without one, and in a backup */
    reflectionData: Uint8Array | null;
    /** False when its reflection data could not be saved */
    hasReflectionData: boolean;
};

/** The paragraph of an error report about a failure, in a session saved as `savedAs` */
const saveFailureMessage = (failure: SessionSaveFailure, savedAs: string): string => {
    switch (failure.kind) {
        case "molecule":
            return `An error occurred when saving ${failure.name}, the ${savedAs} will be missing this molecule.`;
        case "map":
            return `An error occurred when saving ${failure.name}, the ${savedAs} will be missing this map.`;
        case "reflectionData":
            return (
                `An error occurred when saving the reflection data of ${failure.name}, the ${savedAs} will have this map ` +
                `without it: no live map updates or R-factors once loaded.`
            );
    }
};

export type moleculeSessionData = {
    name: string;
    molNo: number;
    coordString: string;
    coordFormat: moorhen.coorFormats;
    representations: {
        /**
         * The representation's identity, so that it survives a reload.
         *
         * Absent in sessions written before the field existed; those keep the guid minted on
         * restore, which is what has always happened.
         */
        uniqueId: string;
        cid: string;
        style: moorhen.RepresentationStyles;
        isCustom: boolean;
        colourRules: moorhen.ColourRuleObject[];
        bondOptions: moorhen.cootBondOptions;
        m2tParams: m2tParameters;
        /** A "Worm"'s own options; absent for a worm with the general ones, other styles and sessions written before them. */
        wormOptions?: Partial<wormOptions> | null;
        nonCustomOpacity: number;
        /** Absent in sessions saved before it existed. */
        surfaceChainsSeparate?: boolean;
        /** Surfaces: leave out bonded / other ligands. Absent in older sessions: everything surfaced. */
        surfaceExcludeBondedLigands?: boolean;
        surfaceExcludeFreeLigands?: boolean;
        /**
         * Whether the surface thickens where it is seen edge-on. Absent in sessions written
         * before it existed, which read as off.
         */
        viewDependentTransparency?: boolean;
        resEnvOptions: residueEnvironmentOptions;
        neighboursCid: string;
        restrictToNeighbours: boolean;
        excludeNeighbours: boolean;
        hbondedToCid: string;
        hbondedTo: boolean;
        neighboursDistance: number;
        /** The molecule neighboursCid is in, if not this one (a pocket around a docked ligand); absent in older sessions */
        neighboursMoleculeUid?: string;
        /** What made it (MoleculeRepresentation.tag); absent for none, and in older sessions */
        tag?: string | null;
    }[];
    defaultBondOptions: moorhen.cootBondOptions;
    defaultM2tParams: m2tParameters;
    defaultResEnvOptions: residueEnvironmentOptions;
    defaultColourRules: moorhen.ColourRuleObject[];
    connectedToMaps: number[];
    ligandDicts: { [comp_id: string]: string };
    symmetryOn: boolean;
    biomolOn: boolean;
    symmetryRadius: number;
    uniqueId: string;
    /** MoorhenMolecule.metadata; absent in sessions written before it existed */
    metadata?: Record<string, string>;
};

export type mapDataSession = {
    name: string;
    molNo: number;
    uniqueId: string;
    mapData: Uint8Array;
    reflectionData: Uint8Array;
    showOnLoad: boolean;
    contourLevel: number;
    radius: number;
    rgba: {
        mapColour: { r: number; g: number; b: number };
        positiveDiffColour: { r: number; g: number; b: number };
        negativeDiffColour: { r: number; g: number; b: number };
        a: number;
    };
    style: MapStyle;
    isDifference: boolean;
    /** Made from a Gaussian Cube. Optional: sessions written before cubes were readable lack it. */
    isCube?: boolean;
    /**
     * Where its 2D slice was, whether or not drawn as one now (mapSlice.ts). Absent for a map that
     * never had one, and in sessions written before slices.
     */
    slice?: { origin: number[]; orientation: number[]; nodalLines?: boolean; contourSpacing?: string } | null;
    /**
     * Whether the surface thickens where it is seen edge-on. Absent in sessions written before it
     * existed, which read as off.
     */
    viewDependentTransparency?: boolean;
    selectedColumns: moorhen.selectedMtzColumns;
    hasReflectionData: boolean;
    associatedReflectionFileName: string;
    /** The uniqueId of the map it belongs to (store mapLinks); absent with no parent, and in older sessions */
    parentUniqueId?: string | null;
    /** Whether the mouse wheel changes its contour level; absent in older sessions */
    scroll?: boolean | null;
};

export type viewDataSession = {
    origin: [number, number, number];
    backgroundColor: [number, number, number, number];
    ambientLight: [number, number, number, number];
    diffuseLight: [number, number, number, number];
    lightPosition: [number, number, number, number];
    specularLight: [number, number, number, number];
    specularPower: number;
    fogStart: number;
    fogEnd: number;
    zoom: number;
    doDrawClickedAtomLines: boolean;
    clipStart: number;
    clipEnd: number;
    /**
     * Distance from the eye to the view centre, the renderer's old `fogClipOffset`.
     *
     * Optional because sessions written before this field exists do not have it. `fogStart` and
     * `fogEnd` are measured from the eye, so without it they could only be read back against an
     * assumed 250 - which was right until the perspective eye-distance control made it movable.
     * See LEGACY_EYE_DISTANCE: 250 is not a guess for an older file, it is the only value for
     * which that file's fog numbers ever meant what they said.
     */
    eyeDistance?: number;
    quat4: any[];
    shadows: boolean;
    ssao: { enabled: boolean; radius: number; bias: number };
    edgeDetection: {
        enabled: boolean;
        depthScale: number;
        normalScale: number;
        depthThreshold: number;
        normalThreshold: number;
    };
    doPerspectiveProjection: boolean;
    blur: { enabled: boolean; depth: number; radius: number };
};

export type backupSession = {
    version: string;
    includesAdditionalMapData: boolean;
    moleculeData: moleculeSessionData[];
    mapData: mapDataSession[];
    viewData: viewDataSession;
    activeMapIndex: number;
    dataIsEmbedded: boolean;
    vectorData?: MoorhenVector[];
    annotationData?: MoorhenAnnotation[];
    overlay2dData?: Overlay2DSessionData;
    threeDObjectData?: ThreeDObject[];
    /**
     * The scenes and snapshots (JSON of a UserSceneState). The fields above describe the scene shown
     * when the session was saved; sessions saved without it load into the "General" scene.
     */
    sceneData?: string;
    /**
     * The movie (JSON of a MovieSessionState, movieSession.ts). Absent when there is none: loading a session
     * replaces the movie, by this one or by none.
     */
    movieData?: string;
    /**
     * Every ligand dictionary read into Coot (store `dictionaries`), including those whose molecule has
     * since been deleted. Older sessions only have each molecule's own copy (moleculeData[].ligandDicts).
     */
    dictionaries?: LoadedDictionary[];
};

export type Overlay2DSessionData = {
    fracPath2D: Overlay2DFracPath[];
    svgPath2D: Overlay2DSvgPath[];
    textFracPath2D: Overlay2DTextFrac[];
    /** Only in sessions saved before LaTeX became text with `latex` set; no longer written. */
    latexFracPath2D?: Overlay2DLatexSrcFrac[];
    imageFracPath2D: Overlay2DImageSrcFrac[];
    circle2D?: Overlay2DCircle[];
    polygon2D?: Overlay2DPolygon[];
    line2D?: Overlay2DLine[];
    /** uniqueIds bottom first, with OVERLAY_SCENE_ID for the 3D scene. Older sessions have none. */
    drawOrder?: string[];
};

export type Moorhen3DObjectSessionData = {
    objects: ThreeDObject[];
};

/**
 * Represents a time capsule with session backups
 * @constructor
 * @param {React.RefObject<moorhen.Molecule[]>} moleculesRef - A react reference to the list of loaded molecules
 * @param {React.RefObject<moorhen.Map[]>} mapsRef - A react reference to the list of loaded maps
 * @param {React.RefObject<moorhen.Map>} activeMapRef - A react reference to the currently active map
 * @param {React.RefObject<webGL.MGWebGL>} glRef - A react reference to the molecular graphics renderer
 * @param {Store} store - The Redux store
 * @property {string} version - Version number of the current time capsule
 * @property {boolean} busy - Indicates if time capsule is busy loading from local storage
 * @property {boolean} disableBackups - Disable time capsule
 * @property {number} maxBackupCount - Maximum number of automatic backups to store in local storage
 * @property {number} modificationCountBackupThreshold - Number of modifications to trigger an automatic backup
 * @property {function} onIsBusyChange - Callback function called whenever there's a change in the `this.busy` state
 */
export class MoorhenTimeCapsule {
    moleculesRef: React.RefObject<moorhen.Molecule[]>;
    mapsRef: React.RefObject<moorhen.Map[]>;
    activeMapRef: React.RefObject<moorhen.Map | null>;
    busy: boolean;
    modificationCount: number;
    modificationCountBackupThreshold: number;
    maxBackupCount: number;
    version: string;
    disableBackups: boolean;
    storageInstance: LocalForage;
    store: MoorhenReduxStoreType;
    onIsBusyChange: (arg0: boolean) => void;
    /** Provides the scenes to save in sessions (set by MoorhenInstance) */
    getSceneData: (() => string) | null = null;
    /** Failures shown already, by kind and uid: automatic backups show each once, not every few edits */
    private readonly failuresShown = new Set<string>();
    /** Whether an automatic backup failed as a whole and the user was told, which is done once */
    private backupFailureShown = false;

    /** Status returned by the session loaders for a session saved by a more recent version of Moorhen */
    static readonly NEWER_VERSION_STATUS = -2;
    static readonly NEWER_VERSION_MESSAGE = "This session file is for a more recent version of Moorhen, open it at moorhen.org";
    /** A session cannot be loaded while a movie plays or is exported: loading replaces what it shows */
    static readonly MOVIE_PLAYING_STATUS = -3;
    static readonly MOVIE_PLAYING_MESSAGE = "A movie is playing: stop it before loading a session";

    /**
     * Session versions older than the current one that can still be loaded. Add the outgoing
     * version here when bumping `this.version`, and drop any version whose format can no longer
     * be read.
     */
    static readonly supportedLegacyVersions: string[] = ["v21", "v22", "v23"];

    constructor(
        moleculesRef: React.RefObject<moorhen.Molecule[]>,
        mapsRef: React.RefObject<moorhen.Map[]>,
        activeMapRef: React.RefObject<moorhen.Map>,
        store: MoorhenReduxStoreType
    ) {
        this.store = store;
        this.moleculesRef = moleculesRef;
        this.mapsRef = mapsRef;
        this.activeMapRef = activeMapRef;
        this.busy = false;
        this.modificationCount = 0;
        this.modificationCountBackupThreshold = 5;
        this.maxBackupCount = 10;
        this.version = "v24";
        this.disableBackups = false;
        this.storageInstance = null;
        this.onIsBusyChange = null;
    }

    /**
     * Intiate the time capsule
     * @returns {Promise<void>}
     */
    init(): Promise<void> {
        if (this.storageInstance) {
            return this.checkVersion();
        } else {
            console.log("Time capsule storage instance has not been defined! Backups will be disabled...");
            this.disableBackups = true;
        }
    }

    /**
     * Toggles the time capsule disabled state
     */
    toggleDisableBackups() {
        this.disableBackups = !this.disableBackups;
    }

    /**
     * Sets instance attr. this.busy and calls this.onIsBusyChange()
     * @param {boolea} newValue - The new value for the busy attr.
     */
    setBusy(newValue: boolean) {
        this.busy = newValue;
        if (this.onIsBusyChange) {
            this.onIsBusyChange(this.busy);
        }
    }

    /**
     * Check if the current version is compatible with that stored in local storage
     */
    async checkVersion(): Promise<void> {
        const keyString = JSON.stringify({ type: "version" });
        const storedVersion = await this.storageInstance.getItem(keyString);
        if (!storedVersion || this.version !== storedVersion) {
            await this.storageInstance.clear();
            await this.storageInstance.setItem(keyString, this.version);
        }
    }

    /** The names map data is stored under in the browser, beside the backups that read it */
    private async storedMapDataNames(): Promise<{ mapData: Set<string>; mtzData: Set<string> }> {
        const keys: backupKey[] = (await this.storageInstance.keys()).map((keyString: string) => JSON.parse(keyString));
        const named = (type: string) => new Set(keys.filter(key => key.type === type).map(key => key.name));
        return { mapData: named("mapData"), mtzData: named("mtzData") };
    }

    /**
     * Store each map's grid, and its reflection data if it has some, in the browser beside the backups, which read
     * them from there, unless they are stored already. A map whose data cannot be had fails alone.
     */
    private async storeMapData(): Promise<{ keys: (string | void)[]; failures: SessionSaveFailure[] }> {
        const stored = await this.storedMapDataNames();
        const keys: (string | void)[] = [];
        const failures: SessionSaveFailure[] = [];
        await Promise.all(
            this.mapsRef.current.map(async (map: moorhen.Map) => {
                if (!stored.mapData.has(map.uniqueId)) {
                    try {
                        const mapData = await map.getMap();
                        keys.push(
                            await this.createBackup(JSON.stringify({ type: "mapData", name: map.uniqueId }), mapData.data.result.mapData)
                        );
                    } catch (error) {
                        failures.push({ kind: "map", uniqueId: map.uniqueId, name: map.name, error });
                        return;
                    }
                }
                const fileName = map.associatedReflectionFileName;
                if (map.hasReflectionData && fileName && !stored.mtzData.has(fileName)) {
                    try {
                        const reflectionData = await map.fetchReflectionData();
                        keys.push(
                            await this.createBackup(JSON.stringify({ type: "mtzData", name: fileName }), reflectionData.data.result.mtzData)
                        );
                    } catch (error) {
                        failures.push({ kind: "reflectionData", uniqueId: map.uniqueId, name: map.name, error });
                    }
                }
            })
        );
        return { keys, failures };
    }

    /**
     * Store the maps' data in the browser, where backups read it from. fetchSession(false) does it itself; a map whose
     * data cannot be had is only said in the console here.
     * @returns {Promise<string[]>} Backup keys for the new metadata files that were created if any
     */
    async updateDataFiles(): Promise<(string | void)[]> {
        const { keys, failures } = await this.storeMapData();
        failures.forEach(failure => console.warn(`The data of map ${failure.name} could not be stored in the browser`, failure.error));
        return keys;
    }

    /**
     * Fetch a backup session. A molecule or a map that cannot be saved is left out, a map whose reflection data cannot
     * be saved is saved without it, and the user is shown which (an error report over Moorhen, ErrorReportOverlay).
     * @param {boolean} [includeAdditionalMapData=true] - True if map data should be fetched and included in the resulting
     * session. False for a backup: the maps' data is then stored beside it in the browser, which this does first.
     * @returns {Promise<backupSession>} A backup for the current session
     */
    async fetchSession(includeAdditionalMapData: boolean = true, embedData: boolean = true): Promise<backupSession> {
        const wasBusy = this.busy;
        this.setBusy(true);
        try {
            const { session, failures } = await this.collectSession(includeAdditionalMapData, embedData);
            this.showSaveFailures(failures, includeAdditionalMapData ? "session file" : "backup");
            return session;
        } finally {
            this.setBusy(wasBusy);
        }
    }

    /**
     * Show the user what a saved session is without, over the whole of Moorhen (ErrorReportOverlay)
     * @param onlyNew - Leave out what was shown already: for automatic backups, which would show it every few edits
     */
    private showSaveFailures(failures: SessionSaveFailure[], savedAs: "session file" | "backup", onlyNew: boolean = false) {
        failures.forEach(failure => console.error(`${failure.name} could not be saved in the ${savedAs}`, failure.error));
        const keyOf = (failure: SessionSaveFailure) => `${failure.kind}:${failure.uniqueId}`;
        const shown = onlyNew ? failures.filter(failure => !this.failuresShown.has(keyOf(failure))) : failures;
        failures.forEach(failure => this.failuresShown.add(keyOf(failure)));
        if (shown.length === 0) return;
        this.store.dispatch(
            showErrorReport({
                id: guid(),
                title: `Error while saving the ${savedAs}`,
                messages: shown.map(failure => saveFailureMessage(failure, savedAs)),
                details: shown.map(failure => `${failure.name}: ${errorText(failure.error)}`),
            })
        );
    }

    /** The molecule's coordinates as a session holds them, or null with a failure when they cannot be written */
    private async writeMoleculeForSession(molecule: moorhen.Molecule, failures: SessionSaveFailure[]) {
        try {
            // The file the one writer gives (metadata kept), not the worker's text of the atoms
            const { text, format } = await molecule.writeStructureForSession();
            return { molecule, text, format };
        } catch (error) {
            failures.push({ kind: "molecule", uniqueId: molecule.uniqueId, name: molecule.name, error });
            return null;
        }
    }

    /**
     * What a session file holds of a map, read back from the browser where a backup stored it already, else from the
     * worker. Null with a failure without its grid; without its reflection data (and a failure) when only that fails.
     */
    private async fetchMapForSession(
        map: moorhen.Map,
        stored: { mapData: Set<string>; mtzData: Set<string> },
        failures: SessionSaveFailure[]
    ): Promise<SavedMap | null> {
        let mapData: Uint8Array;
        try {
            const kept = stored.mapData.has(map.uniqueId)
                ? await this.retrieveBackup(JSON.stringify({ type: "mapData", name: map.uniqueId }))
                : null;
            mapData = new Uint8Array(kept ?? (await map.getMap()).data.result.mapData);
        } catch (error) {
            failures.push({ kind: "map", uniqueId: map.uniqueId, name: map.name, error });
            return null;
        }
        let reflectionData: Uint8Array | null = null;
        if (map.hasReflectionData) {
            const fileName = map.associatedReflectionFileName;
            try {
                const kept = stored.mtzData.has(fileName)
                    ? await this.retrieveBackup(JSON.stringify({ type: "mtzData", name: fileName }))
                    : null;
                reflectionData = (kept ?? (await map.fetchReflectionData()).data.result.mtzData) as Uint8Array;
            } catch (error) {
                failures.push({ kind: "reflectionData", uniqueId: map.uniqueId, name: map.name, error });
            }
        }
        return { map, mapData, reflectionData, hasReflectionData: reflectionData !== null };
    }

    /**
     * What a backup holds of a map: its data is read from the browser, so without its grid stored there it is left
     * out, and without its reflection data stored there it is saved without. A failure for each, unless storing it
     * failed already (`failures`). With backups off nothing is stored, and the map is kept as it is.
     */
    private backupMapForSession(
        map: moorhen.Map,
        stored: { mapData: Set<string>; mtzData: Set<string> },
        failures: SessionSaveFailure[]
    ): SavedMap | null {
        const saved: SavedMap = { map, mapData: null, reflectionData: null, hasReflectionData: map.hasReflectionData };
        if (this.disableBackups) return saved;
        // Not stored, and no error said why: createBackup says it in the console (the browser's storage is full...)
        const notStored = (kind: SessionSaveFailure["kind"]) => {
            if (!failures.some(failure => failure.kind === kind && failure.uniqueId === map.uniqueId)) {
                failures.push({ kind, uniqueId: map.uniqueId, name: map.name, error: new Error("It could not be stored in the browser") });
            }
        };
        if (!stored.mapData.has(map.uniqueId)) {
            notStored("map");
            return null;
        }
        if (map.hasReflectionData && !stored.mtzData.has(map.associatedReflectionFileName)) {
            notStored("reflectionData");
            saved.hasReflectionData = false;
        }
        return saved;
    }

    /** The session fetchSession gives, and what it is without */
    private async collectSession(
        includeAdditionalMapData: boolean,
        embedData: boolean
    ): Promise<{ session: backupSession; failures: SessionSaveFailure[] }> {
        const failures: SessionSaveFailure[] = [];
        // A backup keeps the maps' data beside it in the browser: stored first (nothing is stored with backups off)
        if (!includeAdditionalMapData && !this.disableBackups) {
            failures.push(...(await this.storeMapData()).failures);
        }
        const stored = await this.storedMapDataNames();
        const state = this.store.getState();

        const [writtenMolecules, savedMapsOrNull] = await Promise.all([
            Promise.all(this.moleculesRef.current.map(molecule => this.writeMoleculeForSession(molecule, failures))),
            Promise.all(
                this.mapsRef.current.map(map =>
                    includeAdditionalMapData
                        ? this.fetchMapForSession(map, stored, failures)
                        : this.backupMapForSession(map, stored, failures)
                )
            ),
        ]);
        const writtenMoleculeList = writtenMolecules.filter(written => written !== null);
        const savedMaps = savedMapsOrNull.filter(saved => saved !== null);
        // In the order of the molecules and maps, whichever finished first
        const order = [...this.moleculesRef.current, ...this.mapsRef.current].map(item => item.uniqueId);
        failures.sort((a, b) => order.indexOf(a.uniqueId) - order.indexOf(b.uniqueId));

        // Updating maps are restored from the maps a molecule is connected to (restoreSessionData), which is not
        // possible without one of them, or without the first's reflection data
        const savedMapMolNos = new Set(savedMaps.map(saved => saved.map.molNo));
        const withReflectionData = new Set(savedMaps.filter(saved => saved.hasReflectionData).map(saved => saved.map.molNo));
        const connectableMaps = (molNos: number[]) =>
            molNos?.length > 0 && !(molNos.every(molNo => savedMapMolNos.has(molNo)) && withReflectionData.has(molNos[0])) ? [] : molNos;
        const noData = () => new TextEncoder().encode("NODATA");

        const moleculeData: moleculeSessionData[] = writtenMoleculeList.map(({ molecule, text, format }) => {
            return {
                name: molecule.name,
                molNo: molecule.molNo,
                // Of the text saved (mmCIF, as the writer gives it), not of the file the molecule was read from
                coordFormat: format,
                coordString: embedData ? text : "NODATA",
                uniqueId: molecule.uniqueId,
                // The shown ones: the session's scenes keep every representation, hidden ones included,
                // and loading shows the selected scene (UserSceneManager.importState)
                representations: molecule.representations
                    .filter(item => item.visible)
                    .map(item => {
                        return {
                            uniqueId: item.uniqueId,
                            cid: item.cid,
                            style: item.style,
                            isCustom: item.isCustom,
                            colourRules: item.useDefaultColourRules ? null : item.colourRules.map(item => item.objectify()),
                            bondOptions: item.useDefaultBondOptions ? null : item.bondOptions,
                            m2tParams: item.useDefaultM2tParams ? null : item.m2tParams,
                            wormOptions: item.style === "Worm" && !item.useDefaultWormOptions ? item.wormOptions : null,
                            nonCustomOpacity: item.nonCustomOpacity,
                            surfaceChainsSeparate: item.surfaceChainsSeparate,
                            surfaceExcludeBondedLigands: item.surfaceExcludeBondedLigands,
                            surfaceExcludeFreeLigands: item.surfaceExcludeFreeLigands,
                            viewDependentTransparency: item.viewDependentTransparency,
                            resEnvOptions: item.useDefaultResidueEnvironmentOptions ? null : item.residueEnvironmentOptions,
                            neighboursCid: item.neighboursCid,
                            restrictToNeighbours: item.restrictToNeighbours,
                            excludeNeighbours: item.excludeNeighbours,
                            hbondedToCid: item.hbondedToCid,
                            hbondedTo: item.hbondedTo,
                            neighboursDistance: item.neighboursDistance,
                            neighboursMoleculeUid: item.neighboursMoleculeUid,
                            tag: item.tag ?? null,
                        };
                    }),
                defaultColourRules: molecule.defaultColourRules.map(item => item.objectify()),
                defaultBondOptions: molecule.defaultBondOptions,
                defaultM2tParams: molecule.defaultM2tParams,
                defaultResEnvOptions: molecule.defaultResidueEnvironmentOptions,
                connectedToMaps: connectableMaps(molecule.connectedToMaps),
                ligandDicts: molecule.ligandDicts,
                symmetryOn: molecule.symmetryOn,
                biomolOn: molecule.biomolOn,
                symmetryRadius: molecule.symmetryRadius,
                metadata: { ...molecule.metadata },
            };
        });

        const mapData: mapDataSession[] = savedMaps.map(saved => {
            const { map } = saved;
            // The map's display record (map-display.md), in the format sessions have always had: one radius (the draw
            // mode's in use), one alpha (the style's in use), colours 0-255 and only where set. The whole record is
            // saved in Phase 5.
            const record = selectPrimaryMapRepresentation(state, map.uniqueId);
            const to255 = (colour: { r: number; g: number; b: number } | null) =>
                colour ? { r: Math.round(colour.r * 255), g: Math.round(colour.g * 255), b: Math.round(colour.b * 255) } : undefined;
            return {
                name: map.name,
                molNo: map.molNo,
                uniqueId: map.uniqueId,
                mapData: includeAdditionalMapData ? (embedData ? saved.mapData : noData()) : null,
                reflectionData: includeAdditionalMapData && saved.hasReflectionData ? (embedData ? saved.reflectionData : noData()) : null,
                // The map is shown when any of its representations is
                showOnLoad: selectIsMapVisible(state, map.uniqueId),
                contourLevel: record?.contourLevel,
                radius: record ? currentRadius(record) : undefined,
                rgba: {
                    a: record ? currentAlpha(record) : undefined,
                    mapColour: to255(record?.colour ?? null),
                    positiveDiffColour: to255(record?.positiveColour ?? null),
                    negativeDiffColour: to255(record?.negativeColour ?? null),
                },
                style: record?.style,
                isDifference: map.isDifference,
                isCube: map.isCube,
                // Thickens where seen edge-on (main's #794): the first record's
                viewDependentTransparency: record?.viewDependentTransparency ?? false,
                slice: record?.slice
                    ? {
                          origin: [...record.slice.origin],
                          orientation: [...record.slice.orientation],
                          nodalLines: record.slice.nodalLines,
                          contourSpacing: record.slice.contourSpacing,
                      }
                    : null,
                selectedColumns: map.selectedColumns,
                hasReflectionData: saved.hasReflectionData,
                associatedReflectionFileName: saved.hasReflectionData ? map.associatedReflectionFileName : null,
                // Its family, and whether the wheel changes it (map-links.md)
                ...mapLinksToSession(map.uniqueId, state.mapLinks),
            };
        });

        const lightPosition = this.store.getState().sceneSettings.lightPosition;
        const ambient = this.store.getState().sceneSettings.ambient;
        const specular = this.store.getState().sceneSettings.specular;
        const diffuse = this.store.getState().sceneSettings.diffuse;
        const specularPower = this.store.getState().sceneSettings.specularPower;
        const zoom = this.store.getState().sceneSettings.zoom;
        const quat = this.store.getState().glRef.quat;
        // The camera's conventions, translated to the session's by sessionCamera.ts - which is also
        // what reads them back. The session stores fog as absolute distances from the eye while
        // clip is relative to the view centre and negated; keeping both directions of that in one
        // tested module is the point. `eyeDistance` is new, and is the field whose absence meant
        // fog was saved against an eye whose position was not.
        const { fogStart, fogEnd, clipStart, clipEnd, eyeDistance } = sessionFromCamera({
            quat: [quat[0], quat[1], quat[2], quat[3]],
            origin: this.store.getState().sceneSettings.origin,
            zoom,
            eyeDistance: this.store.getState().sceneSettings.fogClipOffset,
            clipFront: this.store.getState().sceneSettings.clipStart,
            clipBack: this.store.getState().sceneSettings.clipEnd,
            fogFront: this.store.getState().sceneSettings.fogClipOffset - this.store.getState().sceneSettings.fogStart,
            fogBack: this.store.getState().sceneSettings.fogEnd - this.store.getState().sceneSettings.fogClipOffset,
        });

        const doShadow = this.store.getState().sceneSettings.doShadow;
        const doSSAO = this.store.getState().sceneSettings.doSSAO;
        const depthBlurRadius = this.store.getState().sceneSettings.depthBlurRadius;
        const depthBlurDepth = this.store.getState().sceneSettings.depthBlurDepth;
        const ssaoRadius = this.store.getState().sceneSettings.ssaoRadius;
        const ssaoBias = this.store.getState().sceneSettings.ssaoBias;
        const useOffScreenBuffers = this.store.getState().sceneSettings.useOffScreenBuffers;
        const doEdgeDetect = this.store.getState().sceneSettings.doEdgeDetect;
        const depthScale = this.store.getState().sceneSettings.edgeDetectDepthScale;
        const depthThreshold = this.store.getState().sceneSettings.edgeDetectDepthThreshold;
        const normalScale = this.store.getState().sceneSettings.edgeDetectNormalScale;
        const normalThreshold = this.store.getState().sceneSettings.edgeDetectNormalThreshold;
        const doPerspectiveProjection = this.store.getState().sceneSettings.doPerspectiveProjection;
        const backgroundColor = this.store.getState().sceneSettings.backgroundColor;

        const viewData: viewDataSession = {
            origin: this.store.getState().sceneSettings.origin,
            backgroundColor: backgroundColor,
            ambientLight: ambient,
            diffuseLight: diffuse,
            lightPosition: lightPosition,
            specularLight: specular,
            specularPower: specularPower,
            fogStart: fogStart,
            fogEnd: fogEnd,
            zoom: zoom,
            doDrawClickedAtomLines: false, // This is unused as far as I can tell
            clipStart: clipStart,
            clipEnd: clipEnd,
            eyeDistance: eyeDistance,
            quat4: [quat[0], quat[1], quat[2], quat[3]],
            doPerspectiveProjection: doPerspectiveProjection,
            edgeDetection: {
                enabled: doEdgeDetect,
                depthScale: depthScale,
                depthThreshold: depthThreshold,
                normalScale: normalScale,
                normalThreshold: normalThreshold,
            },
            shadows: doShadow,
            ssao: {
                enabled: doSSAO,
                radius: ssaoRadius,
                bias: ssaoBias,
            },
            blur: {
                enabled: useOffScreenBuffers,
                radius: depthBlurRadius,
                depth: depthBlurDepth,
            },
        };

        const vectorData: MoorhenVector[] = this.store.getState().vectors.vectorsList;
        // Not a draft being made, nor an angle arc: they belong to an editor and a panel, not to the session
        const threeDObjectData: ThreeDObject[] = this.store.getState().threeDObjects.objects.filter(object => !isTransient(object));

        const overlay2dData: Overlay2DSessionData = {
            fracPath2D: this.store.getState().overlays.fracPathOverlayList,
            svgPath2D: this.store.getState().overlays.svgPathOverlayList,
            textFracPath2D: this.store.getState().overlays.textOverlayList,
            imageFracPath2D: this.store.getState().overlays.imageOverlayList,
            circle2D: this.store.getState().overlays.shapeOverlayList.filter((s): s is Overlay2DCircle => s.type === "Circle"),
            polygon2D: this.store.getState().overlays.shapeOverlayList.filter((s): s is Overlay2DPolygon => s.type === "Polygon"),
            line2D: this.store.getState().overlays.shapeOverlayList.filter((s): s is Overlay2DLine => s.type === "Line"),
            drawOrder: this.store.getState().overlays.drawOrder,
        };

        const session: backupSession = {
            includesAdditionalMapData: includeAdditionalMapData,
            moleculeData: moleculeData,
            mapData: mapData,
            viewData: viewData,
            // The store's active map: the ref this was read from is one MoorhenInstance makes and nothing writes to,
            // so every session was saved without its active map
            activeMapIndex: savedMaps.findIndex(
                saved => saved.map.molNo === (state.generalStates.activeMap ?? this.activeMapRef.current)?.molNo
            ),
            version: this.version,
            dataIsEmbedded: embedData,
            overlay2dData: overlay2dData,
            vectorData: vectorData,
            annotationData: this.store.getState().annotations.annotationsList.filter(annotation => !isTransient(annotation)),
            threeDObjectData: threeDObjectData,
            dictionaries: Object.values(this.store.getState().dictionaries?.loaded ?? {}),
        };
        const sceneData = this.getSceneData?.();
        if (sceneData) session.sceneData = sceneData;
        const movieState = exportMovieState(state.movie);
        if (movieState) session.movieData = JSON.stringify(movieState);

        return { session, failures };
    }

    /**
     * Add a modification to the modification counter and create a backup if the modification count has reached
     * the modification threshold
     * @returns {Promise<string>} Backup key if a backup was created
     */
    async addModification(): Promise<string> {
        this.modificationCount += 1;
        if (this.modificationCount < this.modificationCountBackupThreshold || this.disableBackups) return;
        this.setBusy(true);
        this.modificationCount = 0;
        try {
            const { session, failures } = await this.collectSession(false, true);
            this.showSaveFailures(failures, "backup", true);
            const key: backupKey = {
                dateTime: `${Date.now()}`,
                type: "automatic",
                serNo: guid(),
                molNames: session.moleculeData.map(mol => mol.name),
                mapNames: session.mapData.map(map => map.uniqueId),
                mtzNames: session.mapData.filter(map => map.hasReflectionData).map(map => map.associatedReflectionFileName),
            };
            const keyString: string = JSON.stringify({
                ...key,
                label: MoorhenTimeCapsule.getBackupLabel(key),
            });
            return await this.createBackup(keyString, JSON.stringify(session));
        } catch (error) {
            // Not a failure of the edit that asked for the backup: history.addEntry awaits this once the worker has
            // made the edit, and what follows it (the molecule redrawn...) would not run
            console.error("The automatic backup failed", error);
            if (!this.backupFailureShown) {
                this.backupFailureShown = true;
                this.store.dispatch(
                    showErrorReport(
                        errorReportOf(
                            "Error while saving the backup",
                            "An error occurred when making an automatic backup, recent changes may not be backed up in the browser.",
                            error
                        )
                    )
                );
            }
        } finally {
            this.setBusy(false);
        }
    }

    /**
     * Remove the oldest automatic backup if the number of backups in the local storage has reached the threshold
     */
    async cleanupIfFull(): Promise<void> {
        const keyStrings: string[] = await this.storageInstance.keys();
        const keys: backupKey[] = keyStrings.map((keyString: string) => JSON.parse(keyString)).filter(key => key.type === "automatic");
        const sortedKeys = keys
            .sort((a, b) => {
                return parseInt(a.dateTime) - parseInt(b.dateTime);
            })
            .reverse();
        if (sortedKeys.length - 1 >= this.maxBackupCount) {
            const toRemoveCount = sortedKeys.length - this.maxBackupCount;
            const promises = sortedKeys.slice(-toRemoveCount).map(key => this.removeBackup(JSON.stringify(key)));
            await Promise.all(promises);
        }
    }

    /**
     * Remove orphan metadata files with no backup session associated
     */
    async cleanupUnusedDataFiles(): Promise<void> {
        const allKeyStrings = await this.storageInstance.keys();
        const allKeys: backupKey[] = allKeyStrings.map((keyString: string) => JSON.parse(keyString));
        const backupKeys = allKeys.filter((key: backupKey) => ["automatic", "manual"].includes(key.type));
        // Data files used by any backup, not only the first one
        const usedNames = new Set(backupKeys.flatMap((key: backupKey) => [...(key.mtzNames ?? []), ...(key.mapNames ?? [])]));

        await Promise.all(
            allKeys
                .filter((key: backupKey) => ["mtzData", "mapData"].includes(key.type))
                .map((key: backupKey) => {
                    if (!usedNames.has(key.name)) {
                        return this.removeBackup(JSON.stringify(key));
                    }
                    return Promise.resolve();
                })
        );
    }

    /**
     * Create a session backup
     * @param {string} key - Backup key
     * @param {string} value - JSON structure with session data
     * @returns {string} Backup key
     */
    async createBackup(key: string, value: string): Promise<string> {
        if (!this.disableBackups) {
            try {
                await this.storageInstance.setItem(key, value);
                await this.cleanupIfFull();
                this.setBusy(false);
                return key;
            } catch (err) {
                console.log(err);
            }
        }
    }

    /**
     * Retrieve a session backup
     * @param {string} key - Backup key
     */
    async retrieveBackup(key: string): Promise<string | ArrayBuffer> {
        try {
            return await this.storageInstance.getItem(key);
        } catch (err) {
            console.log(err);
        }
    }

    /**
     * Retrieve the latest backup stored in local storage
     * @returns {string} JSON structure with session data
     */
    async retrieveLastBackup(): Promise<string | ArrayBuffer> {
        try {
            const sortedKeys = await this.getSortedKeys();
            if (sortedKeys && sortedKeys.length > 0) {
                // getSortedKeys lists the newest backup first
                const lastBackupKey = sortedKeys[0];
                const backup = await this.retrieveBackup(JSON.stringify(lastBackupKey));
                return backup;
            }
        } catch (err) {
            console.log(err);
        }
    }

    /**
     * Remove a specific backup
     * @param {string} key - Backup key
     */
    async removeBackup(key: string): Promise<void> {
        try {
            await this.storageInstance.removeItem(key);
        } catch (err) {
            console.log(err);
        }
    }

    /**
     * Remove all backups
     */
    async dropAllBackups(): Promise<void> {
        try {
            await this.storageInstance.clear();
            await this.storageInstance.setItem(JSON.stringify({ type: "version" }), this.version);
        } catch (err) {
            console.log(err);
        }
    }

    /**
     * Get backup keys sorted by date
     * @returns {backupKey[]} A list of backup keys
     */
    async getSortedKeys(): Promise<backupKey[]> {
        const keyStrings = await this.storageInstance.keys();
        const keys: backupKey[] = keyStrings
            .map((keyString: string) => JSON.parse(keyString))
            .filter(key => ["automatic", "manual"].includes(key.type));
        const sortedKeys = keys
            .sort((a, b) => {
                return parseInt(a.dateTime) - parseInt(b.dateTime);
            })
            .reverse();
        return sortedKeys;
    }

    /**
     * A static function that can be used to get the backup label for a given key object
     * @param {backupKey} key - An object with the backup key data
     * @returns {string} A string corresponding with the backup label
     */
    static getBackupLabel(key: backupKey): string {
        const dateOptions = {
            weekday: "long",
            year: "numeric",
            month: "long",
            day: "numeric",
        } as const;
        const intK: number = parseInt(key.dateTime);
        const date: Date = new Date(intK);
        const dateString = `${date.toLocaleDateString(
            Intl.NumberFormat().resolvedOptions().locale,
            dateOptions
        )} ${date.getHours()}:${date.getMinutes()}:${date.getSeconds()}`;
        const moleculeNamesLabel: string =
            key.molNames.join(",").length > 10 ? key.molNames.join(",").slice(0, 8) + "..." : key.molNames.join(",");
        return `${moleculeNamesLabel} -- ${dateString} -- ${key.type === "automatic" ? "AUTO" : "MANUAL"}`;
    }

    /**
     * A static function that can be used to load a session data object
     * @param {backupSession} sessionData - An object containing session data
     * @param {string} monomerLibraryPath - Path to the monomer library
     * @param {moorhen.Molecule[]} molecules - State containing current molecules loaded in the session
     * @param {moorhen.Map[]} maps - State containing current maps loaded in the session
     * @param {React.RefObject<moorhen.CommandCentre>} commandCentre - React reference to the command centre
     * @param {React.RefObject<moorhen.TimeCapsule>} timeCapsuleRef - React reference to the time capsule
     * @param {React.RefObject<webGL.MGWebGL>} glRef - React reference to the webGL renderer
     * @param {Store} store - The Redux store
     * @param {Dispatch<AnyAction>} dispatch - Dispatch method for the MoorhenReduxStore
     * @param {Promise<string>} fetchExternalUrl - Function to fetch external file URL for non embedded data
     * @returns {number} Returns -1 if there was an error loading the session otherwise 0
     */
    static async loadSessionData(
        sessionData: backupSession,
        moorhenInstance: MoorhenInstance,
        fetchExternalUrl?: (uniqueId: string) => Promise<string>
    ): Promise<number> {
        const timeCapsuleRef = moorhenInstance.getTimeCapsuleRef();
        const store = moorhenInstance.store;

        if (!sessionData) {
            return -1;
        }
        // Versions are "v<number>": refuse sessions from a more recent Moorhen with a clear message
        const versionNumber = (version: unknown) => parseInt(String(version).replace(/^v/, ""));
        if (versionNumber(sessionData.version) > versionNumber(timeCapsuleRef.current.version)) {
            console.warn(MoorhenTimeCapsule.NEWER_VERSION_MESSAGE);
            return MoorhenTimeCapsule.NEWER_VERSION_STATUS;
        }
        let sceneState: UserSceneState | null = null;
        if (sessionData.sceneData) {
            try {
                sceneState = JSON.parse(sessionData.sceneData);
            } catch (error) {
                console.warn("Ignoring unreadable scene data in session", error);
            }
            if (sceneState?.formatVersion > USER_SCENE_FORMAT_VERSION) {
                console.warn(MoorhenTimeCapsule.NEWER_VERSION_MESSAGE);
                return MoorhenTimeCapsule.NEWER_VERSION_STATUS;
            }
        }
        const movieRead = readMovieData(sessionData.movieData);
        if (movieRead.newer) {
            console.warn(MoorhenTimeCapsule.NEWER_VERSION_MESSAGE);
            return MoorhenTimeCapsule.NEWER_VERSION_STATUS;
        }
        const sessionMovie = movieRead.movie;
        if (!Object.hasOwn(sessionData, "version") || timeCapsuleRef.current.version !== sessionData.version) {
            if (!MoorhenTimeCapsule.supportedLegacyVersions.includes(sessionData.version)) {
                console.warn(`Outdated session backup version (${sessionData.version}), wont load...`);
                return -1;
            }
        }
        // Loading deletes every molecule: no scene switch may run meanwhile (a running one finishes first)
        return moorhenInstance.userScene.whileLocked(async () => {
            // Checked once no switch runs: Play waits for the scenes too (see MovieManager.play)
            if (store.getState().movie.isPlaying) {
                console.warn(MoorhenTimeCapsule.MOVIE_PLAYING_MESSAGE);
                return MoorhenTimeCapsule.MOVIE_PLAYING_STATUS;
            }
            timeCapsuleRef.current.setBusy(true);
            // A session replaces everything, the movie included: its scene and the objects it
            // fades are about to go. The session's own movie is set once its objects are back (a movie
            // file sets its own after loading its session, which is written without one).
            store.dispatch(newMovie());
            try {
                await whileRestoringSession(moorhenInstance, () =>
                    MoorhenTimeCapsule.restoreSessionData(sessionData, sceneState, moorhenInstance, fetchExternalUrl)
                );
                if (sessionMovie) {
                    store.dispatch(setMovies({ movies: movieRead.movies, active: movieRead.active }));
                    // Otherwise the first, as for any movie that arrives
                    if (sessionMovie.selected !== undefined) store.dispatch(selectKeyframe(sessionMovie.selected));
                    // A movie of views only (a session saved before keyframes held looks) takes the scene
                    // it was made in as its look now, while that scene is the one the session restored
                    moorhenInstance.movie.adoptSceneAsLook();
                }
            } catch (error) {
                // Molecules may already be deleted: drop the old scenes, which refer to them
                moorhenInstance.userScene.resetForLegacySession();
                throw error;
            } finally {
                timeCapsuleRef.current.setBusy(false);
            }
            return 0;
        });
    }

    /** The session restore proper, once loadSessionData has checked the session can be loaded */
    private static async restoreSessionData(
        sessionData: backupSession,
        sceneState: UserSceneState | null,
        moorhenInstance: MoorhenInstance,
        fetchExternalUrl?: (uniqueId: string) => Promise<string>
    ): Promise<void> {
        const timeCapsuleRef = moorhenInstance.getTimeCapsuleRef();
        const molecules = moorhenInstance.getMoleculeList();
        const maps = moorhenInstance.getMapList();
        const store = moorhenInstance.store;
        const dispatch = moorhenInstance.dispatch;
        const monomerLibraryPath = moorhenInstance.paths.monomerLibraryPath;

        // Ids handed out to restored representations, so that a file carrying a duplicate - one
        // stitched together from two sessions, say - cannot make two representations answer to
        // the same name. See representationIdForRestore.
        const representationIdsTaken = new Set<string>();

        // Delete current scene
        molecules.forEach(molecule => {
            molecule.delete();
        });

        maps.forEach(map => {
            map.delete();
        });
        // Reflection data loaded alone too: the session replaces what was loaded (and does not save it yet)
        moorhenInstance.reflections.clear();

        batch(() => {
            dispatch(emptyMolecules());
            dispatch(emptyMaps());
            dispatch(emptyDictionaries());
        });

        // Dictionaries for every molecule, before any molecule is loaded: they draw with them, and
        // a ligand keeps its dictionary even if the molecule it came with was deleted before saving.
        // (In a session file a dictionary for every molecule has an empty moleculeUid.)
        const sessionDictionaries = (sessionData.dictionaries ?? []).map(dictionary => ({
            ...dictionary,
            moleculeUid: dictionary.moleculeUid || null,
        }));
        for (const dictionary of sessionDictionaries.filter(item => item.moleculeUid === null)) {
            await readDictionary(moorhenInstance, dictionary.content, null, dictionary.source || undefined);
        }

        // Load molecules stored in session from coords string
        const newMoleculePromises =
            sessionData.moleculeData?.map(async storedMoleculeData => {
                const newMolecule = new MoorhenMolecule(moorhenInstance);
                // Set before it is loaded, as the other fields of the molecule
                newMolecule.metadata = { ...(storedMoleculeData.metadata ?? {}) };
                if (sessionData.dataIsEmbedded || sessionData.dataIsEmbedded === undefined) {
                    newMolecule.uniqueId = storedMoleculeData.uniqueId;
                    // The session's own list of dictionaries is what is restored (above and below, each for the
                    // molecules it was read for): a dictionary block the molecule's file carries is not read
                    return newMolecule.loadToCootFromString(storedMoleculeData.coordString, storedMoleculeData.name, {
                        readDictionaries: false,
                    });
                } else {
                    if (fetchExternalUrl) {
                        newMolecule.uniqueId = storedMoleculeData.uniqueId;
                        const doppioUrl = await fetchExternalUrl(storedMoleculeData.uniqueId);
                        // As for a session that holds its files: the session's list of dictionaries is what is restored
                        return newMolecule.loadToCootFromURL(doppioUrl, storedMoleculeData.name, undefined, { readDictionaries: false });
                    }
                    console.warn("No function provided for fetchExternalUrl");
                }
            }) || [];

        // Load maps stored in session
        const newMapPromises =
            sessionData.mapData?.map(async storedMapData => {
                if (sessionData.includesAdditionalMapData) {
                    if (sessionData.dataIsEmbedded || sessionData.dataIsEmbedded === undefined) {
                        return MoorhenMap.loadToCootFromMapData(
                            storedMapData.mapData,
                            storedMapData.name,
                            storedMapData.isDifference,
                            moorhenInstance,
                            storedMapData.uniqueId
                        );
                    } else {
                        if (fetchExternalUrl) {
                            const doppioUrl = await fetchExternalUrl(storedMapData.uniqueId);
                            const newMap = MoorhenMap.loadToCootFromMapURL(
                                doppioUrl,
                                storedMapData.name,
                                moorhenInstance,
                                storedMapData.isDifference,
                                false,
                                undefined,
                                storedMapData.uniqueId
                            );
                            return newMap;
                        }
                        console.warn("No function provided for fetchExternalUrl");
                    }
                } else {
                    if (sessionData.dataIsEmbedded || sessionData.dataIsEmbedded === undefined) {
                        return timeCapsuleRef.current
                            .retrieveBackup(
                                JSON.stringify({
                                    type: "mapData",
                                    name: storedMapData.uniqueId,
                                })
                            )
                            .then(mapData => {
                                return MoorhenMap.loadToCootFromMapData(
                                    mapData as ArrayBuffer | Uint8Array,
                                    storedMapData.name,
                                    storedMapData.isDifference,
                                    moorhenInstance,
                                    storedMapData.uniqueId
                                );
                            });
                    } else {
                        if (fetchExternalUrl) {
                            const doppioUrl = await fetchExternalUrl(storedMapData.uniqueId);
                            return MoorhenMap.loadToCootFromMapURL(
                                doppioUrl,
                                storedMapData.name,
                                moorhenInstance,
                                storedMapData.isDifference,
                                false,
                                undefined,
                                storedMapData.uniqueId
                            );
                        }
                        console.warn("No function provided for fetchExternalUrl");
                    }
                }
            }) || [];

        const loadPromises = await Promise.all([...newMoleculePromises, ...newMapPromises]);
        const newMolecules = loadPromises.filter(item => item.type === "molecule") as moorhen.Molecule[];
        const newMaps = loadPromises.filter(item => item.type === "map") as moorhen.Map[];

        // Dictionaries read for one molecule, once it is loaded (its uniqueId is kept, its molNo is new)
        for (const dictionary of sessionDictionaries.filter(item => item.moleculeUid !== null)) {
            const molecule = newMolecules.find(item => item.uniqueId === dictionary.moleculeUid);
            if (molecule) await readDictionary(moorhenInstance, dictionary.content, molecule, dictionary.source || undefined);
        }

        // Draw the molecules with the styles stored in session (needs to be done sequentially due to colour rules)
        for (let i = 0; i < newMolecules.length; i++) {
            const molecule = newMolecules[i];
            const storedMoleculeData = sessionData.moleculeData[i];
            if (storedMoleculeData.ligandDicts) {
                await Promise.all(
                    Object.keys(storedMoleculeData.ligandDicts).map(compId => {
                        const content = storedMoleculeData.ligandDicts[compId];
                        // Read above for every molecule, as it is: only its cached copy (a thousand poses
                        // of one ligand would else each read it again, and record a copy of their own)
                        if (isReadForEveryMolecule(store, content)) return molecule.cacheLigandDict(content);
                        return molecule.addDict(content);
                    })
                );
            }
            // An empty list is not written to a session file (protobuf), so it can be absent
            molecule.defaultColourRules = (storedMoleculeData.defaultColourRules ?? []).map(item => {
                const colourRule = ColourRule.initFromDataObject(item, moorhenInstance.commandCentre, molecule);
                return colourRule;
            });
            if (storedMoleculeData.defaultBondOptions) {
                molecule.defaultBondOptions = storedMoleculeData.defaultBondOptions;
            }
            if (storedMoleculeData.defaultM2tParams) {
                molecule.defaultM2tParams = storedMoleculeData.defaultM2tParams;
            }
            if (storedMoleculeData.defaultResEnvOptions) {
                molecule.defaultResidueEnvironmentOptions = storedMoleculeData.defaultResEnvOptions;
            }
            if (storedMoleculeData.representations) {
                for (const item of storedMoleculeData.representations) {
                    const colourRules = !item.colourRules
                        ? null
                        : item.colourRules.map(item => {
                              const colourRule = ColourRule.initFromDataObject(item, moorhenInstance.commandCentre, molecule);
                              return colourRule;
                          });
                    const representation = await molecule.addRepresentation(
                        item.style,
                        item.cid,
                        item.isCustom,
                        colourRules,
                        item.bondOptions,
                        item.m2tParams,
                        item.resEnvOptions,
                        item.nonCustomOpacity,
                        item.neighboursCid,
                        item.restrictToNeighbours,
                        item.excludeNeighbours,
                        item.hbondedToCid,
                        item.hbondedTo,
                        item.neighboursDistance,
                        item.neighboursMoleculeUid ?? "",
                        item.wormOptions ?? undefined,
                        {
                            chainsSeparate: !!item.surfaceChainsSeparate,
                            excludeBondedLigands: !!item.surfaceExcludeBondedLigands,
                            excludeFreeLigands: !!item.surfaceExcludeFreeLigands,
                        }
                    );
                    // Its identity, back as it was saved. A session written before the format
                    // carried this keeps the guid minted a moment ago, which is what has always
                    // happened.
                    representation.uniqueId = representationIdForRestore(item.uniqueId, representationIdsTaken, representation.uniqueId);
                    representationIdsTaken.add(representation.uniqueId);
                    // A .pb session decodes an absent string as ""
                    representation.tag = item.tag || null;

                    // After the representation exists rather than through addRepresentation,
                    // which takes its arguments positionally and is long enough already. It is a
                    // uniform, so setting it afterwards costs nothing: the buffers are drawn and
                    // the next frame reads it. Coerced because it is absent in older sessions.
                    representation.setViewDependentTransparency(Boolean(item.viewDependentTransparency));

                    if (item.isCustom) {
                        dispatch(addCustomRepresentation(representation));
                    }
                }
            }
            if (storedMoleculeData.symmetryOn) {
                molecule.setSymmetryRadius(storedMoleculeData.symmetryRadius);
                await molecule.toggleSymmetry();
            } else if (storedMoleculeData.biomolOn) {
                molecule.toggleBiomolecule();
            }
        }

        // Associate maps to reflection data
        await Promise.all(
            newMaps.map((map, index) => {
                const storedMapData = sessionData.mapData[index];
                // Only with MTZ columns to read it with, and data: a map saved with an empty reflection data field (an
                // EM map) used to stop the whole load
                if (sessionData.includesAdditionalMapData && storedMapData.reflectionData?.length > 0 && storedMapData.selectedColumns) {
                    return map.associateToReflectionData(storedMapData.selectedColumns, storedMapData.reflectionData);
                } else if (storedMapData.associatedReflectionFileName && storedMapData.selectedColumns) {
                    return timeCapsuleRef.current
                        .retrieveBackup(
                            JSON.stringify({
                                type: "mtzData",
                                name: storedMapData.associatedReflectionFileName,
                            })
                        )
                        .then(reflectionData => {
                            return map.associateToReflectionData(storedMapData.selectedColumns, reflectionData as ArrayBuffer);
                        });
                }
                return Promise.resolve();
            })
        );

        // Add molecules
        newMolecules.forEach(molecule => {
            dispatch(addMolecule(molecule));
        });

        // Add maps
        newMaps.forEach((map, index) => {
            const storedMapData = sessionData.mapData[index];
            map.showOnLoad = storedMapData.showOnLoad;
            // Not into suggestedContourLevel: the map worked that out when it was loaded (initialise), and the map
            // wizard multiplies it (defaultContourLevel). The saved level goes into the record (initialDisplay below).
            // Absent in sessions written before cubes were readable, which is why it is coerced
            // rather than assigned: those maps are not orbitals and should get the full map card.
            map.isCube = Boolean(storedMapData.isCube);
            // What the map showed, as its first display record (map-display.md): sessions hold one radius (the draw
            // mode's in use when saved), one opacity (the style's in use) and colours 0-255 where set. The saved
            // radius no longer overwrites the map's suggested one, which the other draw mode still starts from.
            const toUnit = (rgb: { r: number; g: number; b: number } | null | undefined) =>
                rgb ? { r: rgb.r / 255, g: rgb.g / 255, b: rgb.b / 255 } : null;
            map.initialDisplay = {
                visible: Boolean(storedMapData.showOnLoad),
                ...(storedMapData.contourLevel !== undefined &&
                    storedMapData.contourLevel !== null && { contourLevel: storedMapData.contourLevel }),
                ...(storedMapData.style && { style: storedMapData.style as MapStyle }),
                ...(storedMapData.radius && { currentRadius: storedMapData.radius }),
                // proto3 has no unset float: a session without alpha reads back 0, which means the default
                currentAlpha: storedMapData.rgba?.a || 1,
                // Only colours the file has: without, the map keeps the default it was given (its record holds it)
                ...(storedMapData.rgba?.mapColour && { colour: toUnit(storedMapData.rgba.mapColour) }),
                ...(storedMapData.rgba?.positiveDiffColour && { positiveColour: toUnit(storedMapData.rgba.positiveDiffColour) }),
                ...(storedMapData.rgba?.negativeDiffColour && { negativeColour: toUnit(storedMapData.rgba.negativeDiffColour) }),
                // Absent in sessions written before it existed, which read as off
                viewDependentTransparency: Boolean(storedMapData.viewDependentTransparency),
            };
            // A map saved as a slice is drawn where it was rather than through the centre of the view
            const storedSlice = storedMapData.slice;
            if (storedSlice?.origin?.length === 3 && storedSlice.orientation?.length === 16) {
                const spacing = storedSlice.contourSpacing;
                map.initialDisplay.slice = {
                    origin: storedSlice.origin as [number, number, number],
                    orientation: [...storedSlice.orientation],
                    nodalLines: Boolean(storedSlice.nodalLines),
                    contourSpacing: spacing === "linear" || spacing === "geometric" ? spacing : DEFAULT_SLICE_CONTOUR_SPACING,
                };
            }
            batch(() => {
                dispatch(addMap(map));
            });
        });

        // Set active map
        if (sessionData.activeMapIndex !== undefined && sessionData.activeMapIndex !== -1) {
            dispatch(setActiveMap(newMaps[sessionData.activeMapIndex]));
        }

        // The maps' families, and which maps the wheel changes (map-links.md). After the active map, which sets
        // the wheel on itself: a session that says which maps scroll has the last word.
        // A session with no maps has no mapData at all (protobuf leaves an empty repeated field out).
        const savedLinks = mapLinksFromSession(
            sessionData.mapData ?? [],
            newMaps.map(map => map.uniqueId)
        );
        savedLinks.links.forEach(link => dispatch(linkMap(link)));
        if (savedLinks.scrollMapUids) dispatch(setScrollMaps(savedLinks.scrollMapUids));

        // A session saved before tags were a field has them written into the uniqueId instead,
        // so they are recovered on the way in. One-way, by design: nothing writes a tag into an
        // identifier any more, and a session written now is not expected to group correctly in
        // an older Moorhen. Anything already tagged is left alone.
        //
        // The XPID form needs the molecule ids to be separable from the rest of the identifier,
        // which is why they are collected first.
        const knownMoleculeIds = (sessionData.moleculeData ?? []).map(m => m.uniqueId).filter(Boolean);

        // Load 3D objects
        dispatch(emptyObjects());
        if (sessionData.threeDObjectData) {
            withMigratedTags(sessionData.threeDObjectData, knownMoleculeIds).forEach(d => {
                dispatch(addObject(d));
            });
        }

        // Load vectors
        dispatch(emptyVectors());
        if (sessionData.vectorData) {
            withMigratedTags(sessionData.vectorData, knownMoleculeIds).forEach(d => {
                // A label written $...$ before there was a LaTeX switch gets the switch instead.
                dispatch(addVector(migrateVectorLatexLabel(d)));
            });
        }

        // Load annotations
        dispatch(emptyAnnotations());
        if (sessionData.annotationData) {
            // Through the factory, so that fields protobuf leaves out (a coordinate of 0, say) get
            // their defaults rather than coming back undefined. Text is the exception: protobuf
            // leaves out an empty string too, and that must stay empty, not become the default.
            dispatch(addAnnotations(sessionData.annotationData.map(d => newAnnotation({ text: "", ...d }))));
        }

        // Load 2D canvas overlays
        dispatch(emptyOverlays());
        if (sessionData.overlay2dData) {
            if (sessionData.overlay2dData.fracPath2D) {
                sessionData.overlay2dData.fracPath2D.forEach(d => {
                    dispatch(addFracPathOverlay(d));
                });
            }
            if (sessionData.overlay2dData.svgPath2D) {
                sessionData.overlay2dData.svgPath2D.forEach(d => {
                    dispatch(addSvgPathOverlay(d));
                });
            }
            if (sessionData.overlay2dData.textFracPath2D) {
                sessionData.overlay2dData.textFracPath2D.forEach(d => {
                    dispatch(addTextOverlay(d));
                });
            }
            if (sessionData.overlay2dData.latexFracPath2D) {
                sessionData.overlay2dData.latexFracPath2D.forEach(d => {
                    dispatch(addLatexOverlay(d));
                });
            }
            shapesFromSession(sessionData.overlay2dData).forEach(shape => dispatch(addShapeOverlay(shape)));
            if (sessionData.overlay2dData.imageFracPath2D) {
                sessionData.overlay2dData.imageFracPath2D.forEach(d => {
                    dispatch(addImageOverlay(d));
                });
            }
            // Added in any order, each was placed by its depth and kind, which is how a session
            // saved before the draw order looks. A saved order replaces that.
            if (sessionData.overlay2dData.drawOrder?.length) {
                dispatch(setOverlayDrawOrder(sessionData.overlay2dData.drawOrder));
            }
        }

        // Set camera details
        const guardedDispatch = (action: (data) => AnyAction, data: unknown) => {
            if (dispatch && action) {
                if (typeof data === "undefined") {
                    console.warn(`Data is undefined for action ${action}`);
                    return;
                }
                dispatch(action(data));
            }
        };

        guardedDispatch(setOrigin, sessionData.viewData.origin);
        guardedDispatch(setAmbient, sessionData.viewData.ambientLight);
        guardedDispatch(setSpecular, sessionData.viewData.specularLight);
        guardedDispatch(setDiffuse, sessionData.viewData.diffuseLight);
        guardedDispatch(setLightPosition, sessionData.viewData.lightPosition);
        guardedDispatch(setSpecularPower, sessionData.viewData.specularPower);
        guardedDispatch(setZoom, sessionData.viewData.zoom);

        // The camera as the file describes it: fog turned from absolute distances into offsets from
        // the view centre, the clip negation undone, and an eye distance that an older file does
        // not carry and so is assumed to be the historical 250. The store still holds the old
        // shapes - absolute fog, positive clip - so they are turned straight back; the value of
        // going through here is that one tested module owns both directions of the conversion.
        //
        // The eye is dispatched before the fog. MoorhenWebMG reconciles them in that order for the
        // same reason: fog read against the wrong eye lands in the wrong place.
        //
        // A file missing any of these fields must still restore the rest, as it did when each one
        // went through guardedDispatch on its own. Origin and quat are only placeholders here - they
        // are restored separately - and a fog or clip computed from a missing field comes out NaN,
        // which is turned back into "absent" so guardedDispatch skips it.
        const restoredCamera = cameraFromSession({
            ...sessionData.viewData,
            origin: sessionData.viewData.origin ?? [0, 0, 0],
            quat4: sessionData.viewData.quat4 ?? [0, 0, 0, 1],
        });
        const restoredSlab = slabFromCamera(restoredCamera);
        const finiteOrAbsent = (value: number) => (Number.isFinite(value) ? value : undefined);
        guardedDispatch(setFogClipOffset, restoredCamera.eyeDistance);
        guardedDispatch(setFogStart, finiteOrAbsent(restoredSlab.fogStart));
        guardedDispatch(setFogEnd, finiteOrAbsent(restoredSlab.fogEnd));
        guardedDispatch(setClipStart, finiteOrAbsent(restoredCamera.clipFront));
        guardedDispatch(setClipEnd, finiteOrAbsent(restoredCamera.clipBack));
        guardedDispatch(setQuat, sessionData.viewData.quat4);
        // After the three it applies to, so that one render carries both the view and the
        // instruction to take it up at once. A restored view should not be animated to - and the
        // quarter second an ease takes is a window in which it can be interrupted and the view
        // left part of the way there, which is what used to happen. See glRefSlice.cameraSnap.
        dispatch(setCameraSnap(true));
        guardedDispatch(setBackgroundColor, sessionData.viewData.backgroundColor);
        guardedDispatch(setEdgeDetectDepthScale, sessionData.viewData.edgeDetection.depthScale);
        guardedDispatch(setEdgeDetectDepthThreshold, sessionData.viewData.edgeDetection.depthThreshold);
        guardedDispatch(setEdgeDetectNormalScale, sessionData.viewData.edgeDetection.normalScale);
        guardedDispatch(setEdgeDetectNormalThreshold, sessionData.viewData.edgeDetection.normalThreshold);
        guardedDispatch(setDoEdgeDetect, sessionData.viewData.edgeDetection.enabled);
        guardedDispatch(setDoShadow, sessionData.viewData.shadows);
        guardedDispatch(setDoSSAO, sessionData.viewData.ssao.enabled);
        guardedDispatch(setSsaoBias, sessionData.viewData.ssao.bias);
        guardedDispatch(setSsaoRadius, sessionData.viewData.ssao.radius);
        guardedDispatch(setUseOffScreenBuffers, sessionData.viewData.blur.enabled);
        guardedDispatch(setDepthBlurDepth, sessionData.viewData.blur.depth);
        guardedDispatch(setDepthBlurRadius, sessionData.viewData.blur.radius);
        guardedDispatch(setUseOffScreenBuffers, sessionData.viewData.blur.enabled);
        guardedDispatch(setDoPerspectiveProjection, sessionData.viewData.doPerspectiveProjection ?? false);
        // The eye distance is restored with the rest of the camera further up, through
        // cameraFromSession, which also applies the "a session without one means 250" rule. The
        // dispatch that used to be here said it ran before the fog was restored, and after this
        // merge it would have run after - so it goes rather than being left to mean the opposite
        // of what it says.

        // Set connected maps and molecules if any
        const connectedMoleculeIndex = sessionData.moleculeData?.findIndex(molecule => molecule.connectedToMaps?.length > 0);
        if (sessionData.mapData && sessionData.moleculeData && connectedMoleculeIndex !== -1) {
            const oldConnectedMolecule = sessionData.moleculeData[connectedMoleculeIndex];
            const molecule = newMolecules[connectedMoleculeIndex].molNo;
            const [reflectionMap, twoFoFcMap, foFcMap] = oldConnectedMolecule.connectedToMaps.map(
                item => newMaps[sessionData.mapData.findIndex(map => map.molNo === item)].molNo
            );
            await moorhenInstance.workerCommand.connect_updating_maps(molecule, reflectionMap, twoFoFcMap, foFcMap);
            await moorhenInstance.workerCommand.sfcalc_genmaps_using_bulk_solvent(molecule, twoFoFcMap, foFcMap, reflectionMap);
            // The 2Fo-Fc and Fo-Fc maps were made again in place, perhaps after they were first
            // fetched for the GPU contours.
            newMaps.filter(map => map.molNo === twoFoFcMap || map.molNo === foFcMap).forEach(map => map.markDataChanged());

            batch(() => {
                dispatch(setFoFcMapMolNo(foFcMap));
                dispatch(setTwoFoFcMapMolNo(twoFoFcMap));
                dispatch(setReflectionMapMolNo(reflectionMap));
                dispatch(setConnectedMoleculeMolNo(molecule));
                dispatch(enableUpdatingMaps());
            });
        }

        // The scenes, the selected one shown as it was recorded (its representations, hidden ones
        // included, over what was restored above)
        if (sceneState) {
            await moorhenInstance.userScene.importState(sceneState);
        } else {
            moorhenInstance.userScene.resetForLegacySession();
        }
    }

    /**
     * A static function that can be used to load a session from an array buffer
     * @param {ArrayBuffer} sessionArrayBuffer - An object containing session data
     * @param {string} monomerLibraryPath - Path to the monomer library
     * @param {moorhen.Molecule[]} molecules - State containing current molecules loaded in the session
     * @param {moorhen.Map[]} maps - State containing current maps loaded in the session
     * @param {React.RefObject<moorhen.CommandCentre>} commandCentre - React reference to the command centre
     * @param {React.RefObject<moorhen.TimeCapsule>} timeCapsuleRef - React reference to the time capsule
     * @param {React.RefObject<webGL.MGWebGL>} glRef - React reference to the webGL renderer
     * @param {Store} store - The Redux store
     * @param {Dispatch<AnyAction>} dispatch - Dispatch method for the MoorhenReduxStore
     * @returns {number} Returns 0 on success, -1 if there was an error loading the session, or
     * NEWER_VERSION_STATUS if the session is from a more recent Moorhen
     */
    static async loadSessionFromArrayBuffer(sessionArrayBuffer: ArrayBuffer, moorhenInstance: MoorhenInstance): Promise<number> {
        const timeCapsuleRef = moorhenInstance.getTimeCapsuleRef();
        timeCapsuleRef.current.setBusy(true);
        try {
            const bytes = new Uint8Array(sessionArrayBuffer);
            const sessionMessage = moorhensession.Session.decode(bytes, undefined, undefined);
            return await MoorhenTimeCapsule.loadSessionFromProtoMessage(sessionMessage, moorhenInstance);
        } finally {
            timeCapsuleRef.current.setBusy(false);
        }
    }

    /**
     * A static function that can be used to load a session from a protobuf message
     * @param {string} sessionProtoMessage - A protobuf message for the object containing session data
     * @param {string} monomerLibraryPath - Path to the monomer library
     * @param {moorhen.Molecule[]} molecules - State containing current molecules loaded in the session
     * @param {moorhen.Map[]} maps - State containing current maps loaded in the session
     * @param {React.RefObject<moorhen.CommandCentre>} commandCentre - React reference to the command centre
     * @param {React.RefObject<moorhen.TimeCapsule>} timeCapsuleRef - React reference to the time capsule
     * @param {React.RefObject<webGL.MGWebGL>} glRef - React reference to the webGL renderer
     * @param {Store} store - The Redux store
     * @param {Dispatch<AnyAction>} dispatch - Dispatch method for the MoorhenReduxStore
     * @returns {number} Returns -1 if there was an error loading the session otherwise 0
     */
    static async loadSessionFromProtoMessage(sessionProtoMessage: any, moorhenInstance: MoorhenInstance): Promise<number> {
        const timeCapsuleRef = moorhenInstance.getTimeCapsuleRef();
        timeCapsuleRef.current.setBusy(true);
        try {
            const sessionData = moorhensession.Session.toObject(sessionProtoMessage) as backupSession;
            return await MoorhenTimeCapsule.loadSessionData(sessionData, moorhenInstance);
        } finally {
            timeCapsuleRef.current.setBusy(false);
        }
    }

    /**
     * A static function that can be used to load a session from a JSON string representation of a session data object
     * @param {string} sessionDataString - A JSON string representation of the object containing session data
     * @param {string} monomerLibraryPath - Path to the monomer library
     * @param {moorhen.Molecule[]} molecules - State containing current molecules loaded in the session
     * @param {moorhen.Map[]} maps - State containing current maps loaded in the session
     * @param {React.RefObject<moorhen.CommandCentre>} commandCentre - React reference to the command centre
     * @param {React.RefObject<moorhen.TimeCapsule>} timeCapsuleRef - React reference to the time capsule
     * @param {React.RefObject<webGL.MGWebGL>} glRef - React reference to the webGL renderer
     * @param {Store} store - The Redux store
     * @param {Dispatch<AnyAction>} dispatch - Dispatch method for the MoorhenReduxStore
     * @returns {number} Returns -1 if there was an error loading the session otherwise 0
     */
    static async loadSessionFromJsonString(sessionDataString: string, moorhenInstance: MoorhenInstance): Promise<number> {
        const timeCapsuleRef = moorhenInstance.getTimeCapsuleRef();
        timeCapsuleRef.current.setBusy(true);
        try {
            const sessionData: backupSession = JSON.parse(sessionDataString);
            return await MoorhenTimeCapsule.loadSessionData(sessionData, moorhenInstance);
        } finally {
            timeCapsuleRef.current.setBusy(false);
        }
    }
}
