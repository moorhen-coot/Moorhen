import localforage from "localforage";
import { Dispatch, Store, UnknownAction } from "redux";
import { v4 as uuidv4 } from "uuid";
import React from "react";
import { MoorhenWebComponent } from "@/WebComponent/MoorhenWebComponent";
import { makeWebGPUApi } from "@/WebGPUComponents/instanceApi";
import type { WebGPUApi } from "@/WebGPUComponents/instanceApi";
import type { MoorhenMenuSystem } from "@/components/menu-system/MenuSystem";
import { addCustomRepresentation, removeCustomRepresentation, setOrigin } from "@/store";
import type { AppDispatch, MoorhenReduxStoreType } from "@/store/MoorhenReduxStore";
import {
    MoorhenAnnotation,
    addAnnotation,
    emptyAnnotations,
    newAnnotation,
    removeAnnotationById,
    removeAnnotationsByTag,
    updateAnnotation,
} from "@/store/annotationsSlice";
import type { LoadedDictionary } from "@/store/dictionariesSlice";
import { setCootInitialized, toggleCootCommandExit, toggleCootCommandStart } from "@/store/generalStatesSlice";
import { setBusy, setGlobalInstanceReady } from "@/store/globalUISlice";
import { ThreeDObject, addObject, emptyObjects, removeObjectById, removeObjectsByTag, updateObject } from "@/store/threeDObjectsSlice";
import { MoorhenVector, addVector, emptyVectors, removeVectorById, removeVectorsByTag } from "@/store/vectorsSlice";
import type { MoorhenMap, MoorhenMolecule } from "@/utils";
import { batchLoadLigands } from "@/utils/BatchLigandLoading";
import type { BatchLigandSource, BatchLoadLigandsOptions, BatchLoadLigandsResult } from "@/utils/BatchLigandLoading";
import { autoOpenFiles } from "@/utils/FileLoading";
import { ScreenRecorder } from "@/utils/MoorhenScreenRecorder";
import { MoorhenTimeCapsule, backupSession } from "@/utils/MoorhenTimeCapsule";
import { loadMtzMaps } from "@/utils/MtzLoading";
import type { MtzMapRequest } from "@/utils/MtzLoading";
import { MoleculeRepresentation } from "@/utils/Representation/MoorhenMoleculeRepresentation";
import { runPictureWizard } from "@/utils/Representation/PictureWizard";
import type { PictureWizardType } from "@/utils/Representation/PictureWizard";
import { INTERNAL_REPRESENTATION_STYLES } from "@/utils/Representation/RepresentationBuilder";
import type { CreateRepresentationParams, PublicRepresentationStyles } from "@/utils/Representation/RepresentationBuilder";
import { flushDictionaryRecords, readDictionary, splitDictionary } from "@/utils/dictionaries";
import { Tags, isTransient, matchesTags } from "@/utils/tags";
import { AllowedObjectKeys, OBJECT_TYPES, ThreeDObjectCreateParams, newObjectOfType } from "@/utils/threeDObjectFactories";
import { guid } from "@/utils/utils";
import { newVector } from "@/utils/vectorFactories";
import { type DefaultRepresentationStyle, setDefaultRepresentationStyle } from "../store/sceneSettingsSlice";
import { moorhen } from "../types/moorhen";
import { CommandCentre } from "./CommandCentre";
import { WorkerWrapper } from "./CommandCentre/WorkerWrapper";
import { MapDisplayDriver } from "./MapDisplayDriver";
import { MoleculeRevisions } from "./MoleculeRevisions";
import { Preferences } from "./Preferences/MoorhenPreferences";
import { initPreferencePersistence } from "./Preferences/PreferencePersistence";
import { StoreExtension } from "./StoreExtension";
import { startStoreSyncs } from "./StoreSync";
import { ReflectionDataRegistry } from "./ReflectionData";
import { StructureHistory } from "./StructureHistory";
import { MoorhenUiExtensions } from "./UiExtensions";
import { MovieManager } from "./MovieManager";
import { MoorhenPlugins } from "./Plugins";
import { MoorhenUserSceneManager } from "./UserSceneManager";
import { makeMapRepresentationApi } from "./mapRepresentationApi";
import type { MapRepresentationApi } from "./mapRepresentationApi";

/**
 * What `MoorhenInstance.files.save` writes: a molecule as `"mmcif"` or `"pdb"` text, a map as the bytes of a
 * CCP4/MRC `"map"` file.
 */
export type SaveFormat = "mmcif" | "pdb" | "map" | "mtz";

/**
 * Result of a file-loading operation: one entry per successfully loaded file,
 * describing the kind of object created and how to refer to it afterwards.
 * @property {string} type - "molecule" when a model was loaded, "map" when a map was loaded, "reflections" when
 * an MTZ file Coot makes no map of (observations and free flags) was kept as reflection data
 * (`MoorhenInstance.reflections`)
 * @property {string} uniqueID - Unique ID of the created {@link MoorhenMolecule}, {@link MoorhenMap} or reflection data
 * @property {number} molNo - Molecule/map number used by the Coot worker; -1 for reflection data, which Coot does not hold
 * @property {string} fileName - Name of the source file that was loaded
 */
export type LoadFilesResult = {
    type: "molecule" | "map" | "reflections";
    uniqueID: string;
    molNo: number;
    fileName: string;
}[];

/**
 * Facts about one file passed to `files.loadFiles`, set by the caller instead of taken from the file
 * name. Anything left out is still taken from the file name.
 *
 * `name` and `uniqueId` apply to a file that makes one molecule or map: a structure, a map file, a
 * single-orbital cube. An MTZ makes one reflection data object (`MoorhenInstance.reflections`), which
 * they name, and its maps get new unique IDs: give them theirs with `maps` (see {@link LoadFileSource}).
 * For a file that makes several molecules or maps (ligand poses, a cube of several orbitals) the objects
 * get new unique IDs and a warning says so.
 * @property visible - Show what the file makes once loaded (default true; false for a local-resolution
 * map). Hidden, it is loaded and listed but not drawn, does not move the view, and can be shown from
 * its card.
 * @property isDifference - For a map file: whether it is a difference map.
 * @property name - The name of the molecule, map or reflection data in Moorhen.
 * @property uniqueId - The unique ID of the molecule, map or reflection data, e.g. to restore one saved
 * earlier. If a molecule, map or reflection data already has it, the file is not loaded and a warning is
 * shown.
 */
export type LoadFileOptions = {
    visible?: boolean;
    isDifference?: boolean;
    name?: string;
    uniqueId?: string;
};

/** Where a {@link LoadFileSource} comes from: a URL to fetch, a `File`, or contents already in memory */
export type LoadFileFrom =
    { url: string | URL; filename?: string } | { file: File } | { data: string | ArrayBuffer | ArrayBufferView; filename?: string };

/**
 * One file for `files.loadFiles`: where it comes from ({@link LoadFileFrom}), with either
 * - its {@link LoadFileOptions}, or
 * - for an MTZ file, `maps`: the maps to read from it, each with its own columns, name, unique ID,
 *   visibility... ({@link MtzMapRequest}, as `files.loadMtz` takes them). The file-level options do not
 *   apply then, and cannot be given.
 *
 * `filename` names the file when Moorhen has to make one. When the file name does not say what the file
 * is (no or an unknown extension), Moorhen tells from its contents: an MTZ, a CCP4/MRC map (gzipped or
 * not), or else coordinates.
 */
export type LoadFileSource = LoadFileFrom &
    (
        | (LoadFileOptions & { maps?: never })
        | { maps: MtzMapRequest[]; visible?: never; isDifference?: never; name?: never; uniqueId?: never }
    );

/** What `files.loadFiles` passes on about one file it was given as a {@link LoadFileSource}: its options or its MTZ maps */
export type LoadFileSettings = LoadFileOptions & { maps?: MtzMapRequest[] };

/** One input accepted by `files.loadFiles`: a `File`, a URL (string or `URL`) or a {@link LoadFileSource}. */
export type LoadFileInput = File | string | URL | LoadFileSource;

/**
 * User preferences as exchanged with a host application: what Moorhen keeps in its preference storage,
 * i.e. only the preferences that differ from their default, each as `{ version, value }`.
 */
export type StoredPreferences = {
    format: "moorhen-1.0";
    entries: { [label: string]: { version: number; value: unknown } };
};

/**
 * One input of `files.loadFiles` or `dictionaries.add` as a `File`, with the options it came with: a URL is fetched
 * (a path read from disk in Node), contents in memory are wrapped. Null, with a warning, if it cannot be had.
 */
const fileOfInput = async (
    moorhenInstance: MoorhenInstance,
    input: LoadFileInput
): Promise<{ file: File; options?: LoadFileSettings } | null> => {
    const getFileFromURL = async (url: string | URL, filename?: string): Promise<File | null> => {
        const urlString = url instanceof URL ? url.toString() : url;
        const finalFilename = filename || urlString.split(/[?#]/)[0].split("/").pop() || "downloaded_file";

        // Handle Node.js file system paths or it bugs in testing
        if (
            typeof urlString === "string" &&
            !urlString.startsWith("http") &&
            !urlString.startsWith("blob:") &&
            !urlString.startsWith("file://")
        ) {
            try {
                // Try to import fs (will work in Node.js)
                const fs = await import("fs");
                const fsPromises = fs.promises;
                const fileBuffer = await fsPromises.readFile(urlString);
                const blob = new Blob([fileBuffer]);
                return new File([blob], finalFilename, { type: blob.type });
            } catch (err) {
                // fs not available or file not found, fall back to fetch
                console.log("Could not read file from filesystem, trying fetch...", err);
            }
        }
        const response = await fetch(urlString);
        // Skip a failed download rather than passing an empty file to Coot
        if (!response.ok) {
            const message = `Could not fetch ${finalFilename} (${response.status} ${response.statusText})`;
            console.warn(`${message} from ${urlString}`);
            moorhenInstance.snackbar.enqueueSnackbar({ message, variant: "warning" });
            return null;
        }
        const blob = await response.blob();
        return new File([blob], finalFilename, { type: blob.type });
    };

    // The input as a File, with the options it came with
    if (input instanceof File) {
        return { file: input };
    }
    if (typeof input === "string" || input instanceof URL) {
        const file = await getFileFromURL(input);
        return file ? { file } : null;
    }
    if (input && typeof input === "object") {
        const { visible, isDifference, name, uniqueId, maps } = input;
        const options: LoadFileSettings = { visible, isDifference, name, uniqueId, maps };
        let file: File | null = null;
        if ("file" in input) {
            file = input.file;
        } else if ("url" in input) {
            file = await getFileFromURL(input.url, input.filename);
        } else if ("data" in input) {
            file = new File([input.data as BlobPart], input.filename || "data");
        }
        return file ? { file, options } : null;
    }
    console.warn("Unrecognized file input, expected a File, a string, a URL or a { url | file | data } object:", input);
    return null;
};

/**
 * MoorhenInstance is the key public API entry point for the whole application.
 * It ties together the Redux store, the {@link CommandCentre} (which wraps the Coot
 * worker), the session {@link MoorhenTimeCapsule}, the user {@link Preferences},
 * the container ref that hosts the WebGL component and all high-level actions such
 * as loading files, restoring sessions and managing representations.
 *
 * High-level operations are grouped behind getters that each return an object of
 * related methods:
 * - `files` - loading molecules and maps (from files, URLs, strings or SMILES), and saving them
 * - `session` - restoring data from a saved session
 * - `representation` - creating, editing, deleting and styling representations
 *
 * The instance is constructed and initialised (via the `@private` constructor and
 * `startInstance`) by the application shell. Code that holds a reference to the
 * instance - for example through the `useMoorhenInstance` hook - should use
 * `execWhenReady` to run anything that depends on Coot being initialised.
 *
 * @extends StoreExtension
 */
export class MoorhenInstance extends StoreExtension {
    private _filesLoadedCallbacks: { [callbackUID: string]: { callback: (filesLoaded: LoadFilesResult, origin: string) => void } } = {};
    private _commandCentre: CommandCentre;
    private commandCentreRef: React.RefObject<CommandCentre | null>;
    private timeCapsule: MoorhenTimeCapsule;
    private timeCapsuleRef: React.RefObject<MoorhenTimeCapsule | null>;
    private videoRecorder: ScreenRecorder;
    private videoRecorderRef: React.RefObject<ScreenRecorder | null>;
    private aceDRGInstance: moorhen.AceDRGInstance | null = null;
    private containerRef: React.RefObject<HTMLDivElement> = null;
    private _preferences: Preferences;
    private _preferencesRestore: (() => Promise<void>) | null = null;
    private _preferencesChangeCallbacks = new Set<(stored: StoredPreferences) => void>();
    private moleculesRef: React.RefObject<MoorhenMolecule[] | null>;
    private mapsRef: React.RefObject<MoorhenMap[] | null>;
    private _workerCommand: WorkerWrapper;
    /**
     * The revision of each molecule's atoms, and which of its two copies (the worker's, the gemmi structure) is at
     * it: see {@link MoleculeRevisions}. Every change to a molecule's atoms is recorded here: worker commands
     * through the worker queue, edits on the main thread through `molecule.editStructureRecord`.
     */
    public readonly moleculeRevisions = new MoleculeRevisions<MoorhenMolecule>();
    /**
     * What undo and redo step through: the changes made to the atoms of the instance's molecules, in the order
     * they were made, each kept as the residues it changed. See {@link StructureHistory}.
     * @example
     * await instance.structureHistory.undo();              // the last change, of whichever molecule
     * await instance.structureHistory.redo(moleculeUid);   // the last change undone on one molecule
     */
    public readonly structureHistory = new StructureHistory(this);
    /**
     * The MTZ files read, kept on the main thread whole: one record per file, shared by the maps made from it, and
     * kept for itself when the file has no map coefficients (observations and free flags only). What a map's
     * reflection data is read from (`map.reflectionDataUid`), and what a program that needs the observations is
     * given. See {@link ReflectionDataRegistry}.
     * @example
     * const reflections = instance.reflections.list().filter(r => r.header.records.columns.some(c => c.type === "I"));
     * const mtz = instance.reflections.get(uid).data;
     */
    public readonly reflections = new ReflectionDataRegistry();
    private _menuSystem: MoorhenMenuSystem;
    private _uiExtensions = new MoorhenUiExtensions();
    private _plugins = new MoorhenPlugins(this._uiExtensions, () => this._menuSystem ?? null);
    private ready: boolean = false;
    private _webComponent: MoorhenWebComponent | null = null;
    private readyCallbacks: Array<() => void | Promise<void>> = [];
    private preferencesUnsubscribe: (() => void) | null = null;
    private storeSyncsUnsubscribe: (() => void) | null = null;
    private _mapDisplay: MapDisplayDriver | null = null;
    private _userScene: MoorhenUserSceneManager;
    private _movie: MovieManager;

    /**
     * Create a new Moorhen instance.
     *
     * **Internal use only.** The application shell constructs and wires up the
     * instance; consumers should obtain an already-initialised instance from the
     * application rather than constructing one (and calling `startInstance`) themselves.
     *
     * @private
     * @param containerRef - Ref to the HTML container that hosts the WebGL component.
     * @param menuSystem - Optional menu system that drives the application UI.
     * @param externalCommandCentre - Optional {@link CommandCentre} to use instead of
     * creating one internally during `startInstance`.
     * @param externalTimeCapsuleRef - Optional ref that is populated with the
     * {@link MoorhenTimeCapsule} once it is created, so the caller can access it externally.
     */
    constructor(
        containerRef: React.RefObject<HTMLDivElement>,
        menuSystem?: MoorhenMenuSystem,
        externalCommandCentre?: CommandCentre,
        externalTimeCapsuleRef?: React.RefObject<MoorhenTimeCapsule | null>
    ) {
        super();
        this.commandCentreRef = React.createRef<CommandCentre>();
        this.timeCapsuleRef = React.createRef<MoorhenTimeCapsule>();
        this.videoRecorderRef = React.createRef<ScreenRecorder>();
        this.moleculesRef = React.createRef<MoorhenMolecule[]>();
        this.mapsRef = React.createRef<MoorhenMap[]>();
        if (externalCommandCentre) {
            this.setCommandCentre(externalCommandCentre);
        }
        this._preferences = new Preferences();
        this._menuSystem = menuSystem || null;
        this.containerRef = containerRef;
        this._userScene = new MoorhenUserSceneManager(this);
        this._movie = new MovieManager(this);
        // The one place molecule-changed callbacks are fired from for a change of atoms: a molecule of this
        // instance, once the change is resolved (its gemmi structure and the worker both have the atoms). Not a
        // molecule made on the side (a fragment being refined, a copy not yet added), which nobody was shown
        this.moleculeRevisions.onChangeResolved = molecule => {
            if (this.getMolecule(molecule.uniqueId) === molecule) this.triggerMoleculeChanged(molecule.uniqueId);
        };
        // And the one place that sees to it that a change gets resolved, for the same molecules: see catchUp
        this.moleculeRevisions.onChangeUnresolved = molecule => {
            if (this.getMolecule(molecule.uniqueId) !== molecule) return;
            this.moleculesToCatchUp.add(molecule);
            if (!this.catchingUp) this.catchingUp = this.catchUp();
        };
    }

    /** The instance's molecules with a change recorded that one of their two copies of the atoms does not have */
    private readonly moleculesToCatchUp = new Set<MoorhenMolecule>();
    private catchingUp: Promise<void> | null = null;

    /**
     * Resolves once every change made so far to the instance's molecules is resolved, or cannot be (the worker
     * refused an edited structure): the molecule-changed callbacks for them have been called. At once when there
     * is nothing to resolve.
     */
    public whenMoleculesResolved(): Promise<void> {
        return this.catchingUp ?? Promise.resolve();
    }

    /**
     * Brings the copy that is behind up to date, for each molecule a change left unresolved: the gemmi structure is
     * read again from the worker after a worker command, the worker is sent the structure after an edit of it.
     * Nothing else has to (a redraw, the next command), so a change is always resolved and those who listen for
     * molecule changes always told.
     *
     * Not at once: when the worker queue has had nothing to do for a turn of the event loop. Whoever made the
     * change goes on first, so commands awaited one after the other are caught up with once, after the last, and
     * a caller that reads or draws the molecule itself has done the work by then.
     */
    private async catchUp(): Promise<void> {
        const turn = () => new Promise<void>(resolve => setTimeout(resolve, 0));
        try {
            while (this.moleculesToCatchUp.size > 0) {
                await turn();
                const queue = this._workerCommand;
                if (queue && !queue.idle) {
                    await queue.whenIdle();
                    continue;
                }
                const molecules = [...this.moleculesToCatchUp];
                // Each is tried once: a change made meanwhile puts its molecule back
                this.moleculesToCatchUp.clear();
                for (const molecule of molecules) {
                    // Removed since, or not in the worker (any more)
                    if (this.getMolecule(molecule.uniqueId) !== molecule || typeof molecule.molNo !== "number" || molecule.molNo < 0)
                        continue;
                    try {
                        if (molecule.gemmiStructureStale) {
                            await molecule.updateAtoms();
                        } else if (molecule.workerCopyStale) {
                            await molecule.sendGemmiStructureToWorker();
                        }
                    } catch (err) {
                        console.error(`Molecule ${molecule.name}: could not bring its two copies of the atoms in step`, err);
                    }
                }
            }
        } finally {
            // Here and not by whoever started it: a change recorded once the loop has ended must start another
            this.catchingUp = null;
        }
    }

    /**
     * Paths used to locate the Coot worker assets and the monomer library.
     * `urlPrefix` prefixes asset URLs; `monomerLibraryPath` points at the directory
     * holding the monomer (ligand) restraints. Populated via `setPaths`.
     */
    public paths: {
        urlPrefix: string;
        monomerLibraryPath: string;
    } = {
        urlPrefix: "",
        monomerLibraryPath: "",
    };

    /**
     * Execute a callback once the instance is fully initialised (i.e. after
     * `startInstance` has completed), or immediately if it is already ready.
     *
     * This avoids having to check `isReady()` in every method that needs to
     * interact with the Coot command or other attributes that might not be
     * available as soon as the instance is created.
     *
     * @param callback - Function to run once the instance is ready. It may be
     * synchronous or return a promise; its resolved value is forwarded to the caller.
     * @returns A promise that resolves with the return value of `callback`.
     * @example
     * instance.execWhenReady(() => {
     *     // Coot is initialised and safe to call here.
     *     console.log("Moorhen instance ready");
     * });
     */
    public execWhenReady<T>(callback: () => T | Promise<T>): Promise<T> {
        if (this.ready) {
            return Promise.resolve(callback());
        } else {
            return new Promise(resolve => {
                this.readyCallbacks.push(async () => {
                    const result = await callback();
                    resolve(result);
                });
            });
        }
    }

    /**
     * Attach a {@link CommandCentre} to this instance and (re)build the wrapper
     * used to send commands to the Coot worker.
     *
     * **Internal use only.** Called by the application wiring during startup.
     * @private
     * @param commandCentre - The command centre to attach.
     */
    public setCommandCentre(commandCentre: CommandCentre): void {
        this._commandCentre = commandCentre;
        this.commandCentreRef.current = commandCentre;
        this._workerCommand = new WorkerWrapper(this.commandCentre);
        this._workerCommand.onMoleculesChanged = (molNos, commands) => {
            // Before the change is recorded: the history names the step it makes of it from these
            this.structureHistory.noteCommands(commands);
            this.moleculeRevisions.changedInWorker(molNos);
        };
        // A molecule whose gemmi structure was edited is sent to the worker ahead of the next command, whatever
        // the command: the worker then never answers from atoms older than the molecule's
        this._workerCommand.beforeCommand = () =>
            this.moleculeRevisions.workerStale().forEach(molecule => void molecule.sendGemmiStructureToWorker());
    }
    /**
     * The typed API to send commands to the worker, queued and sent one at a time (see {@link WorkerWrapper}).
     */
    public get workerCommand(): WorkerWrapper {
        return this._workerCommand;
    }

    /**
     * Draws the maps from their representation records (see {@link MapDisplayDriver}); null before `startInstance`.
     */
    public get mapDisplay(): MapDisplayDriver | null {
        return this._mapDisplay;
    }

    /**
     * @deprecated Renamed {@link MoorhenInstance.workerCommand}.
     */
    public get cootCommand(): WorkerWrapper {
        return this._workerCommand;
    }

    /**
     * The {@link CommandCentre} attached to this instance.
     */
    public get commandCentre(): CommandCentre {
        return this._commandCentre;
    }

    /**
     * Get the React ref holding the {@link CommandCentre}, for callers that need
     * the raw ref object rather than the centre itself.
     *
     * @returns The command centre React ref.
     */
    public getCommandCentreRef(): React.RefObject<CommandCentre> {
        return this.commandCentreRef;
    }

    /**
     * Attach a {@link MoorhenTimeCapsule} to this instance.
     *
     * **Internal use only.** Called by the application wiring during startup.
     * @private
     * @param timeCapsule - The time capsule to attach.
     */
    public setTimeCapsule(timeCapsule: MoorhenTimeCapsule): void {
        this.timeCapsule = timeCapsule;
        this.timeCapsuleRef.current = timeCapsule;
    }

    /**
     * The session {@link MoorhenTimeCapsule} attached to this instance.
     *
     */
    public getTimeCapsule(): MoorhenTimeCapsule {
        return this.timeCapsule;
    }

    /**
     * Get the React ref holding the session {@link MoorhenTimeCapsule}.
     *
     * @returns The time capsule React ref.
     */
    public getTimeCapsuleRef(): React.RefObject<MoorhenTimeCapsule> {
        return this.timeCapsuleRef;
    }

    /**
     * Attach a screen recorder to this instance (used to capture the GL canvas).
     *
     * **Internal use only.** Called by the application wiring during startup.
     * @private
     * @param videoRecorder - The screen recorder to attach.
     */
    public setVideoRecorder(videoRecorder: ScreenRecorder): void {
        this.videoRecorder = videoRecorder;
        this.videoRecorderRef.current = videoRecorder;
    }

    /**
     * The screen recorder attached to this instance.
     *
     * **Internal use only.**
     * @private
     */
    public getVideoRecorder(): ScreenRecorder {
        return this.videoRecorder;
    }

    /**
     * Get the React ref holding the screen recorder.
     *
     * **Internal use only.**
     * @private
     * @returns The screen recorder React ref.
     */
    public getVideoRecorderRef(): React.RefObject<ScreenRecorder> {
        return this.videoRecorderRef;
    }

    /**
     * The user {@link Preferences} object for this instance.
     */
    public getPreferences(): Preferences {
        return this._preferences;
    }

    /**
     * Initialise preference persistence (restore from local storage + subscribe
     * to the store).
     *
     * **Internal use only.** Called by the application wiring during startup.
     *
     * @private
     * @param store - The Redux store that drives this instance.
     * @param dispatch - Redux dispatch function used to apply preference changes.
     * @param onUserPreferencesChange - Optional callback invoked whenever a user
     * preference changes; receives the preference key and its new value.
     * @returns An unsubscribe function; call it to stop subscribing to the store
     * (e.g. during cleanup).
     */
    public initPreferences(
        store: MoorhenReduxStoreType,
        dispatch: AppDispatch,
        onUserPreferencesChange?: (key: string, value: unknown) => void
    ): () => void {
        if (this.preferencesUnsubscribe) {
            this.preferencesUnsubscribe();
        }
        // Needed by userScene before startInstance runs
        this.store = store;
        this.dispatch = dispatch;
        const persistence = initPreferencePersistence({
            store,
            dispatch,
            localStorageInstance: this._preferences,
            onUserPreferencesChange,
            // Once per store change: saving a scene changes many preferences at once
            onPreferencesStored: () => {
                if (this._preferencesChangeCallbacks.size > 0) {
                    this.preferences.export().then(stored => this._preferencesChangeCallbacks.forEach(callback => callback(stored)));
                }
            },
            // The built-in scenes start from their saved settings, at start-up and after an import
            onRestored: () => this.userScene.applySavedScenes(),
        });
        this._preferencesRestore = persistence.restore;
        this.preferencesUnsubscribe = persistence;
        return this.preferencesUnsubscribe;
    }

    /**
     * Set the paths used to locate the Coot worker assets and the monomer library.
     *
     * **Internal use only.** Called by the application wiring during startup.
     * @private
     * @param urlPrefix - Prefix prepended to asset URLs.
     * @param monomerLibrary - Path to the directory of monomer (ligand) restraints.
     */
    public setPaths(urlPrefix: string, monomerLibrary: string): void {
        this.paths.urlPrefix = urlPrefix;
        this.paths.monomerLibraryPath = monomerLibrary;
    }

    /**
     * Attach the AceDRG instance used to generate ligand restraints.
     *
     * **Internal use only.** Called by the application wiring during startup.
     * @private
     * @param aceDRGInstance - The AceDRG instance to attach.
     */
    public setAceDRGInstance(aceDRGInstance: moorhen.AceDRGInstance): void {
        this.aceDRGInstance = aceDRGInstance;
    }

    /**
     * The AceDRG instance used to generate ligand restraints.
     *
     * **Internal use only.**
     * @private
     * @returns The AceDRG instance, or null if none has been attached.
     */
    public getAceDRGInstance(): moorhen.AceDRGInstance | null {
        return this.aceDRGInstance;
    }

    /**
     * Get the React ref of the HTML container that hosts the WebGL component.
     *
     * **Internal use only.**
     * @private
     * @returns The container ref.
     */
    public getContainerRef() {
        return this.containerRef;
    }

    /**
     * The menu system driving the application UI.
     *
     * Use it to add your own main-menu entries and submenus. See
     * {@link MoorhenMenuSystem} for the methods and the menu configuration types.
     */
    public get menuSystem(): MoorhenMenuSystem | null {
        return this._menuSystem;
    }

    /**
     * Modals and side panels added by the host or by plugins, either as React components or
     * as `<slot>`s filled from the web component's light DOM. See {@link MoorhenUiExtensions}.
     */
    public get uiExtensions(): MoorhenUiExtensions {
        return this._uiExtensions;
    }

    /**
     * The plugins added to this instance: what each says of itself (listed in Help > Plugins, with the references to
     * cite), and what it added through {@link uiExtensions} and the menus, taken out when it is removed. See
     * {@link MoorhenPlugins}.
     */
    public get plugins(): MoorhenPlugins {
        return this._plugins;
    }

    /**
     * Whether the instance has completed `startInstance` initialisation.
     * @returns True once the instance is ready to interact with Coot.
     */
    public isReady(): boolean {
        return this.ready;
    }

    //========================================
    // Files loading and saving methods

    /**
     * File loading and saving API for this instance.
     *
     * The loading methods return a {@link LoadFilesResult}: one entry per successfully
     * loaded file. Loaded objects are automatically added to the store and drawn.
     * `save` gives a loaded molecule or map back as a file.
     */
    public get files() {
        const moorhenInstance = this;
        const store = this.store;
        const workerCommand = this.workerCommand;
        const dispatch = this.dispatch;
        const paths = this.paths;
        const timeCapsuleRef = this.timeCapsuleRef;
        const execWhenReady = this.execWhenReady.bind(this);
        const filesLoadedCallbacks = this._filesLoadedCallbacks;

        return {
            /**
             * Load one or more structure/map files into Moorhen.
             *
             * Files can be supplied in several forms, alone or in an array (which may mix them):
             * - a `File` or a `FileList` (e.g. from an `<input type="file">`)
             * - a `string` or `URL` pointing at a file to fetch
             *   (`http(s)://`, `blob:`, `file://` or, in a Node context, a local path)
             * - a {@link LoadFileSource}: `{ url }`, `{ file }` or `{ data }` (text or bytes already
             *   in memory), with an optional `filename` and the {@link LoadFileOptions} `visible`,
             *   `isDifference`, `name` and `uniqueId`; or, for an MTZ, `maps`: the maps to read, as
             *   `loadMtz` takes them ({@link MtzMapRequest})
             *
             * What is created is decided from the file name:
             * - `.pdb`, `.ent`, `.cif`, `.mmcif` are read as structures (a `.cif` that
             *   is not a structure is attempted as a ligand dictionary)
             * - `.mtz` reflection data are read into one or more maps; the file is kept whole on the main
             *   thread (`MoorhenInstance.reflections`), and one Coot makes no map of (observations and free
             *   flags only) is kept as reflection data, an entry of type "reflections"
             * - `.mrc`, `.map`, `.ccp4` (optionally `.gz`) are read as maps; names
             *   containing `fofc`, `diff`, `delfwt` or `mfo-dfc` are treated as difference maps and
             *   `_locres.mrc` as local-resolution maps
             * - `.cube`, `.cub` are Gaussian Cubes, converted in memory and read as maps;
             *   a cube holding several orbitals becomes one map per orbital
             * A file whose name has no or an unknown extension is recognised from its contents: an MTZ,
             * a CCP4/MRC map (gzipped or not), or else text read as coordinates.
             * Unless set in the options, the molecule or map is named after the file, without its
             * extension, and difference maps are recognised from their file name.
             *
             * @param files - The file(s), URL(s) or source(s) to load.
             * @param origin - Optional label describing where the load came from; it is
             * forwarded to subscribers registered via `newFilesLoadedCallback`.
             * @returns A promise resolving to a {@link LoadFilesResult}.
             * @example
             * await instance.files.loadFiles([
             *   "https://example.com/model.pdb",
             *   { url: "https://example.com/emd.map", filename: "my-map.map" },
             *   { url: "https://example.com/job/42/diff", isDifference: true, name: "Fo-Fc" },
             *   { data: coordinatesText, name: "refined", uniqueId: savedMoleculeId },
             *   { url: mtzUrl, maps: [
             *     { columns: { F: "FWT", PHI: "PHWT" }, uniqueId: "2fofc" },
             *     { columns: { F: "DELFWT", PHI: "PHDELWT" }, isDifference: true, visible: false, uniqueId: "fofc" },
             *   ] },
             * ]);
             */
            async loadFiles(files: LoadFileInput | LoadFileInput[] | FileList, origin?: string): Promise<LoadFilesResult> {
                const toFile = (input: LoadFileInput) => fileOfInput(moorhenInstance, input);

                const inputs: LoadFileInput[] =
                    typeof FileList !== "undefined" && files instanceof FileList
                        ? Array.from(files)
                        : Array.isArray(files)
                          ? files
                          : [files as LoadFileInput];
                const sources = (await Promise.all(inputs.map(toFile))).filter(Boolean);
                const filesArray = sources.map(source => source.file);
                const fileOptions = new Map<File, LoadFileSettings>();
                for (const source of sources) {
                    if (source.options) fileOptions.set(source.file, source.options);
                }
                console.log("Files to load: ", filesArray);

                const defaultBondSmoothness = store.getState().sceneSettings.defaultBondSmoothness;
                const backgroundColor = store.getState().sceneSettings.backgroundColor;
                const createdObjects = await execWhenReady(() =>
                    autoOpenFiles(filesArray, moorhenInstance, backgroundColor, defaultBondSmoothness, fileOptions)
                );

                for (const callbacks of Object.values(filesLoadedCallbacks)) {
                    callbacks.callback(createdObjects as LoadFilesResult, origin ?? "unknown");
                }
                return createdObjects as LoadFilesResult;
            },

            /**
             * Replace the contents of a loaded molecule or map in place, keeping its unique ID,
             * name, representations and display settings.
             *
             * - A molecule takes new coordinates (PDB or mmCIF), as text or bytes. The file is exchanged
             *   whole: what the molecule had from its first file beside the atoms (cell, entities, header)
             *   is replaced by what the new one says, and `save` then gives the new file. Its history is
             *   emptied: nothing before can be undone. To give back the atoms of a program that refined or
             *   rebuilt the molecule, as a step that can be undone, use `update`.
             * - A map read from an MTZ file takes new MTZ data, as bytes, and is recalculated
             *   from the same columns. Its reflection data (for R-factors and updating maps) is
             *   replaced too, if it had any.
             *
             * Maps read from a map file (CCP4/MRC) or a cube file cannot be replaced: remove them and
             * load the new file instead.
             *
             * @param uniqueID - The unique ID of the molecule or map, as returned by `loadFiles`.
             * @param data - The new file contents, never a URL: fetch the file first.
             * @returns A promise that resolves once the new contents are drawn, and rejects if
             * there is no such molecule or map, if it cannot be replaced, or if Coot cannot read the data.
             * @example
             * const response = await fetch(`${jobUrl}/refined.pdb`);
             * await instance.files.replace(moleculeID, await response.text());
             */
            async replace(uniqueID: string, data: string | ArrayBuffer | ArrayBufferView | Blob): Promise<void> {
                return execWhenReady(async () => {
                    const molecule = moorhenInstance.getMolecule(uniqueID);
                    if (molecule) {
                        const coordData = typeof data === "string" ? data : await new Blob([data as BlobPart]).text();
                        await molecule.replaceModelWithCoordData(coordData);
                        return;
                    }
                    const map = moorhenInstance.getMap(uniqueID);
                    if (map) {
                        if (map.dataOrigin !== "mtz" || !map.selectedColumns?.F) {
                            throw new Error(`Map ${map.name} was not read from an MTZ file and cannot be replaced`);
                        }
                        if (typeof data === "string") {
                            throw new Error(`Map ${map.name} is replaced from MTZ data, which must be given as bytes`);
                        }
                        const mtzData = new Uint8Array(await new Blob([data as BlobPart]).arrayBuffer());
                        await map.replaceMapWithMtzData(mtzData);
                        return;
                    }
                    throw new Error(`No molecule or map with uniqueID ${uniqueID}`);
                });
            },

            /**
             * Give a molecule the atoms of a program that changed it outside Moorhen (a refinement, a rebuild),
             * as one step of its history: undo puts back the atoms from before, and the steps before stay.
             *
             * Only the atoms of the file are taken (models, links, cis peptides): the molecule keeps its name,
             * representations and what its own file said beside the atoms (cell, entities, header). Residues are
             * matched by model, chain, number, insertion code and name, so a program that keeps those (servalcat
             * does) gives a step that changes the residues it moved and keeps their entities. The molecule is
             * modified afterwards (`isModified`), and `save` gives its file with the new atoms.
             *
             * The step is named by `tag` in the History menu, and `details`, if given, is shown under it as it is:
             * what the program says of its result, so that the steps of several runs can be told apart.
             *
             * @param uniqueID - The unique ID of the molecule, as returned by `loadFiles`.
             * @param data - The new coordinates, PDB or mmCIF, as text or bytes; never a URL: fetch the file first.
             * @param options.tag - Names the step: what made the change (default "update from file").
             * @param options.details - One line said of the change, e.g. the R factors of a refinement.
             * @returns A promise that resolves once the new atoms are drawn, and rejects, leaving the molecule as it
             * was, if there is no such molecule (maps have no history: use `replace`) or if the data hold no residue.
             * @example
             * const { mmcif, rWork, rFree } = await runRefinement(await instance.files.save(moleculeID));
             * await instance.files.update(moleculeID, mmcif, {
             *     tag: "servalcat refine",
             *     details: `Rwork ${rWork.toFixed(4)}, Rfree ${rFree.toFixed(4)}`,
             * });
             */
            async update(
                uniqueID: string,
                data: string | ArrayBuffer | ArrayBufferView | Blob,
                options: { tag?: string; details?: string } = {}
            ): Promise<void> {
                return execWhenReady(async () => {
                    const molecule = moorhenInstance.getMolecule(uniqueID);
                    if (!molecule) {
                        if (moorhenInstance.getMap(uniqueID)) {
                            throw new Error(`${uniqueID} is a map, which has no history: give it new data with replace`);
                        }
                        throw new Error(`No molecule with uniqueID ${uniqueID}`);
                    }
                    const coordData = typeof data === "string" ? data : await new Blob([data as BlobPart]).text();
                    await molecule.updateModelWithCoordData(coordData, { tag: options.tag, details: options.details });
                });
            },

            /**
             * A loaded molecule or map as a file, in its current state: what a host stores, or sends back to
             * where the data came from.
             *
             * A molecule is by default an mmCIF file, the one Moorhen writes everywhere (downloads, sessions,
             * backups):
             * - a molecule whose atoms have not changed is the file it was read from;
             * - one whose atoms changed keeps what its file said that is true whatever the atoms (the entry,
             *   cell, experiment, entities, sequences, citations...), is named as edited by Moorhen
             *   (`_software`), and has no other table: not those that described the atoms as they were
             *   (validation, refinement statistics, binding sites...), nor one Moorhen does not know;
             * - the dictionaries of its ligands follow, from the instance's list, so the file can be read
             *   anywhere with its ligands restrained.
             *
             * `format: "pdb"` gives a PDB file of the atoms instead, as Coot writes it: nothing of the above,
             * and no dictionaries. Residue names longer than three characters do not fit that format.
             *
             * A map is a CCP4/MRC map file (`format: "map"`), whatever it was read from: the map as Coot
             * holds it, not the reflection data of an MTZ.
             *
             * Several molecules can be saved as one file, by giving their unique IDs in a list. They are merged
             * for the file only: the molecules in Moorhen are left as they are, and nothing is added to the undo
             * history. The file is the first molecule (its cell, space group and header) with the chains of the
             * others, a chain whose name is taken being given a free one. As mmCIF it is written from the merged
             * atoms, without what the files of the molecules said beside them, and with the dictionaries of all
             * their ligands. A list of one molecule is that molecule, saved as above. Maps cannot be merged.
             *
             * Reflection data (`MoorhenInstance.reflections`, an entry of type "reflections") is the MTZ file
             * as it was read (`format: "mtz"`). The reflection data of a map is `map.reflectionDataUid`.
             *
             * The format need not be given. Giving it says what is expected back, text or bytes, and the call
             * rejects if the object is not of that kind.
             *
             * @param uniqueID - The unique ID of the molecule, map or reflection data, as returned by `loadFiles`, or a
             * list of the unique IDs of molecules to save as one file.
             * @param options.format - `"mmcif"` (default for a molecule) or `"pdb"`; `"map"` for a map; `"mtz"`
             * for reflection data.
             * @returns A promise that resolves to the contents of the file, text for a molecule and bytes for a
             * map or reflection data, and rejects if there is no such molecule or map, or if it cannot be saved in that format.
             * @example
             * const mmcif = await instance.files.save(moleculeID, { format: "mmcif" });
             * await fetch(`${jobUrl}/model.mmcif`, { method: "PUT", body: mmcif });
             * const map = await instance.files.save(mapID, { format: "map" });
             * const complex = await instance.files.save([proteinID, ligandID], { format: "pdb" });
             */
            save: (async (uniqueID: string | string[], options: { format?: SaveFormat } = {}): Promise<string | Uint8Array> => {
                return execWhenReady(async () => {
                    const { format } = options;
                    if (Array.isArray(uniqueID)) {
                        if (uniqueID.length === 0) throw new Error("No molecule to save");
                        if (uniqueID.length > 1) {
                            if (format === "map" || format === "mtz") throw new Error(`Molecules are saved as one file as "mmcif" or "pdb", not as "${format}"`);
                            const molecules = uniqueID.map(id => {
                                const molecule = moorhenInstance.getMolecule(id);
                                if (!molecule) throw new Error(`No molecule with uniqueID ${id}: only molecules are saved as one file`);
                                return molecule;
                            });
                            return molecules[0].writeMergedWith(molecules.slice(1), format ?? "mmcif");
                        }
                        uniqueID = uniqueID[0];
                    }
                    const molecule = moorhenInstance.getMolecule(uniqueID);
                    if (molecule) {
                        if (format === "pdb") return molecule.getAtoms("pdb");
                        if (format === undefined || format === "mmcif") return molecule.writeStructure();
                        throw new Error(`Molecule ${molecule.name} is saved as "mmcif" or "pdb", not as "${format}"`);
                    }
                    const map = moorhenInstance.getMap(uniqueID);
                    if (map) {
                        if (format === undefined || format === "map") return new Uint8Array(await workerCommand.get_map(map.molNo));
                        throw new Error(`Map ${map.name} is saved as "map", not as "${format}"`);
                    }
                    const reflections = moorhenInstance.reflections.get(uniqueID);
                    if (reflections) {
                        // A copy: the record's bytes are read by its maps
                        if (format === undefined || format === "mtz") return reflections.data.slice();
                        throw new Error(`Reflection data ${reflections.name} is saved as "mtz", not as "${format}"`);
                    }
                    throw new Error(`No molecule, map or reflection data with uniqueID ${uniqueID}`);
                });
            }) as {
                (uniqueID: string | string[], options: { format: "mmcif" | "pdb" }): Promise<string>;
                (uniqueID: string, options: { format: "map" | "mtz" }): Promise<Uint8Array>;
                (uniqueID: string | string[], options?: { format?: SaveFormat }): Promise<string | Uint8Array>;
            },

            /**
             * Whether a molecule's atoms changed since it was last read from a file: loaded, replaced with `replace`,
             * or restored from a session or backup. Undoing every change makes it false again, and so does
             * `replace`. A molecule made in Moorhen (a monomer, a copy) is unmodified until its atoms change.
             *
             * @param uniqueID - The unique ID of the molecule, as returned by `loadFiles`.
             * @returns Whether the molecule changed. Throws if there is no molecule with that unique ID.
             * @example
             * const changed = instance.getMoleculeList().filter(molecule => instance.files.isModified(molecule.uniqueId));
             */
            isModified(uniqueID: string): boolean {
                const molecule = moorhenInstance.getMolecule(uniqueID);
                if (!molecule) throw new Error(`No molecule with uniqueID ${uniqueID}`);
                return molecule.isModified;
            },

            /**
             * Load many ligand coordinate files at once (hundreds to thousands, e.g. docking poses).
             *
             * This is a dedicated path for that purpose, not the normal way to load a ligand: use
             * `loadFiles` for a few files. Each file becomes one molecule drawn as bonds, as with
             * `loadFiles`, but the work is grouped so that the time per ligand stays flat as the
             * number of molecules grows:
             * - the worker is sent a few messages per chunk of files instead of about twelve per file;
             * - a missing dictionary is fetched once per residue type for the whole batch, in parallel;
             * - the scene and molecule list are updated once per chunk.
             *
             * The batch is a single step: it is not recorded in the undo history and does not trigger
             * backups. It does not move the camera unless `centre` is set, does not change the
             * sequence viewer, and shows one summary message if some files fail instead of one each.
             * In the Models panel, these ligands are listed by name with the other ligand-only molecules,
             * instead of a full card per molecule.
             *
             * @param sources - PDB, mmCIF or small-molecule CIF (COD, CSD) files, one ligand each: `File`s,
             * URLs, or `{ url, filename }`.
             * A source may come with `metadata` (`{ url, filename, metadata }` or `{ file, metadata }`):
             * facts about that ligand as strings by name, such as a docking score. They are set on the
             * molecule (`MoorhenMolecule.metadata`), shown on its ligand card and saved in sessions.
             * @param options.dictionaries - Restraint dictionaries known up front; the residue types they
             * define are not looked up.
             * @param options.centre - Centre the view on the last loaded ligand at the end (default false).
             * @param options.chunkSize - Ligands per chunk (default 20; larger chunks are no faster, only longer pauses).
             * @param options.onProgress - Called with (done, total) after each chunk is added.
             * @param origin - Optional label forwarded to subscribers registered via `newFilesLoadedCallback`.
             * @returns `loaded`, one entry per loaded file in input order (as `loadFiles` returns), and
             * `failed`, the files that could not be loaded with the reason.
             * @example
             * const { loaded, failed } = await instance.files.batchLoadLigands(poseUrls, {
             *     onProgress: (done, total) => console.log(`${done}/${total}`),
             * });
             * @example
             * // Each pose with its score
             * await instance.files.batchLoadLigands(
             *     poses.map(pose => ({ url: pose.url, filename: pose.name, metadata: { Score: pose.score.toFixed(2) } }))
             * );
             */
            async batchLoadLigands(
                sources: BatchLigandSource[],
                options?: BatchLoadLigandsOptions,
                origin?: string
            ): Promise<BatchLoadLigandsResult> {
                const result = await execWhenReady(() => batchLoadLigands(moorhenInstance, sources, options));
                if (result.loaded.length > 0) {
                    for (const callbacks of Object.values(filesLoadedCallbacks)) {
                        callbacks.callback(result.loaded, origin ?? "unknown");
                    }
                }
                return result;
            },

            /**
             * Load one or more maps from a single MTZ file, with explicitly chosen columns and display options.
             *
             * The file is fetched once for all maps, and every requested column is checked against its
             * header before anything is sent to Coot. A missing `F` or `PHI` column rejects the call with a
             * message listing the available columns; a missing `Fobs`/`SigFobs`/`FreeR` column only gives a
             * warning, and the map is loaded without reflection data.
             *
             * Active map: the first map requested with `active: true` becomes active; otherwise the first
             * map does, unless a map is already active.
             *
             * @param source - A URL or a `File`.
             * @param maps - The maps to read. If omitted, the maps are detected automatically, exactly as when
             * the file is passed to `loadFiles`.
             * @param origin - Optional label forwarded to subscribers registered via `newFilesLoadedCallback`.
             * @returns A promise resolving to a {@link LoadFilesResult}, one entry per map in request order.
             * @example
             * await instance.files.loadMtz("job/output.mtz", [
             *   { name: "map", columns: { F: "FWT", PHI: "PHWT", Fobs: "FP", SigFobs: "SIGFP", FreeR: "FreeR_flag" }, active: true },
             *   { name: "diff-map", columns: { F: "DELFWT", PHI: "PHDELWT" }, isDifference: true },
             * ]);
             */
            async loadMtz(source: string | URL | File, maps?: MtzMapRequest[], origin?: string): Promise<LoadFilesResult> {
                const createdObjects = await loadMtzMaps(moorhenInstance, source, maps);
                for (const callbacks of Object.values(filesLoadedCallbacks)) {
                    callbacks.callback(createdObjects, origin ?? "unknown");
                }
                return createdObjects;
            },

            /**
             * Generate a ligand from a SMILES string (via Coot/AceDRG) and load the
             * resulting restraints dictionary as a new molecule.
             * @param smiles - The SMILES string describing the ligand.
             * @param ligname - Name to give the generated ligand/molecule (defaults to "LIG").
             * @returns A promise resolving to a {@link LoadFilesResult}.
             */
            async ligandFromSmiles(smiles: string, ligname: string): Promise<LoadFilesResult> {
                const pdbString = await workerCommand.get_pdb_from_smiles(smiles, ligname ?? "LIG", 10, 100);
                return this.loadCifString(pdbString, ligname);
            },

            /**
             * Load a model from a raw PDB-format string.
             * @param pdbString - The PDB file contents.
             * @param name - Base name used for the resulting file/molecule.
             * @returns A promise resolving to a {@link LoadFilesResult}.
             */
            loadPDBString(pdbString: string, name: string): Promise<LoadFilesResult> {
                const blob = new Blob([pdbString], { type: "text/plain" });
                const file = new File([blob], name + ".pdb", { type: "text/plain" });
                return this.loadFiles(file);
            },

            /**
             * Load a model (or ligand dictionary) from a raw mmCIF-format string.
             * @param cifString - The mmCIF file contents.
             * @param name - Base name used for the resulting file/molecule.
             * @returns A promise resolving to a {@link LoadFilesResult}.
             */
            async loadCifString(cifString: string, name: string): Promise<LoadFilesResult> {
                const blob = new Blob([cifString], { type: "text/plain" });
                const file = new File([blob], name + ".cif", { type: "text/plain" });
                return this.loadFiles(file);
            },

            /**
             * Register a callback that is invoked whenever files are loaded through
             * `loadFiles` (or helpers built on top of it).
             * @param callback - Function called with the {@link LoadFilesResult} of the
             * load and the `origin` label that was passed to `loadFiles`.
             * @returns A function that unregisters the callback.
             */
            newFilesLoadedCallback(callback: (filesLoaded: LoadFilesResult, origin: string) => void): () => void {
                const callbackUID = guid();
                filesLoadedCallbacks[callbackUID] = { callback: callback };
                return () => {
                    delete filesLoadedCallbacks[callbackUID];
                };
            },
        };
    }

    /**
     * The ligand dictionaries of the instance: the restraints Moorhen and Coot use for residue types, and what is
     * saved with structures (`files.save`) and sessions. One list for the instance (.roadmaps/ligand-dictionaries.md),
     * whatever loaded each dictionary: this API, a dictionary file given to `loadFiles`, the menus, the monomer library.
     */
    public get dictionaries() {
        const moorhenInstance = this;
        const execWhenReady = this.execWhenReady.bind(this);

        return {
            /**
             * Load a ligand dictionary: register it for every molecule, those loaded now and those loaded later, or
             * for one molecule only. No molecule is made from it (giving a dictionary file to `files.loadFiles`
             * makes one per compound).
             *
             * Molecules that contain one of its residue types are drawn again with it. A dictionary for a residue
             * type already registered for the same molecules replaces it.
             *
             * @param source - The dictionary: a URL (string or `URL`), a `File`, or `{ url }`, `{ file }` or
             * `{ data }` (its text), as `files.loadFiles` takes them. `filename` names where it came from.
             * @param options.molecule - The unique ID of the one molecule to register it for; every molecule if
             * left out.
             * @returns A promise that resolves to the residue types (comp_id) the dictionary defines, and rejects if
             * it cannot be read, holds no dictionary, or there is no such molecule.
             * @example
             * await instance.dictionaries.add(`${jobUrl}/LIG.cif`);
             * await instance.dictionaries.add({ data: dictionaryText, filename: "LIG.cif" }, { molecule: moleculeID });
             */
            async add(source: LoadFileInput, options: { molecule?: string } = {}): Promise<string[]> {
                return execWhenReady(async () => {
                    const molecule = options.molecule === undefined ? null : moorhenInstance.getMolecule(options.molecule);
                    if (molecule === undefined) throw new Error(`No molecule with uniqueID ${options.molecule}`);
                    const read = await fileOfInput(moorhenInstance, source);
                    if (!read) throw new Error("Could not read the dictionary");
                    const text = await read.file.text();
                    const compIds = splitDictionary(text).map(([compId]) => compId);
                    if (compIds.length === 0) throw new Error(`${read.file.name} holds no ligand dictionary (no data_comp_ block)`);

                    await readDictionary(moorhenInstance, text, molecule, read.file.name);
                    // Kept on the molecules it is for, as the menus do (fragments and xPID read it there), and drawn
                    // again: their bonds depend on it
                    const types = new Set(compIds);
                    const users = (molecule ? [molecule] : moorhenInstance.getMoleculeList()).filter(
                        user => user === molecule || user.ligands?.some(ligand => types.has(ligand.resName))
                    );
                    for (const user of users) user.cacheLigandDict(text);
                    if (molecule) await molecule.refreshMissingDictionaries();
                    await Promise.all(users.map(user => user.redraw()));
                    return compIds;
                });
            },

            /**
             * The ligand dictionaries loaded, one per residue type (comp_id) and scope: `moleculeUid` is null for a
             * dictionary registered for every molecule, else the molecule it is for. `content` is that residue
             * type's block, `source` where it came from (a file name, "monomer library"...).
             * @returns A copy of the list.
             * @example
             * const forEveryMolecule = instance.dictionaries.list().filter(dictionary => dictionary.moleculeUid === null);
             */
            list(): LoadedDictionary[] {
                flushDictionaryRecords(moorhenInstance.store);
                return structuredClone(Object.values(moorhenInstance.store.getState().dictionaries.loaded));
            },
        };
    }

    /**
     * Preferences API for host applications that store the user preferences themselves.
     */
    public get preferences() {
        const moorhenInstance = this;
        const storage = this._preferences.localStorageInstance;
        return {
            /**
             * Replace the stored preferences with `stored` and apply them, at any time. Anything that is not
             * a {@link StoredPreferences} object is ignored. Does not fire `onChange`.
             */
            async import(stored: unknown): Promise<void> {
                const preferences = stored as StoredPreferences;
                if (preferences?.format !== "moorhen-1.0" || typeof preferences.entries !== "object" || !preferences.entries) {
                    return;
                }
                await storage.clear();
                await Promise.all(Object.entries(preferences.entries).map(([label, entry]) => storage.setItem(label, entry)));
                await moorhenInstance._preferencesRestore?.();
            },

            /** The stored preferences, in the format accepted by `import` */
            async export(): Promise<StoredPreferences> {
                const entries: StoredPreferences["entries"] = {};
                await storage.iterate((entry: { version: number; value: unknown }, label: string) => {
                    entries[label] = entry;
                });
                return { format: "moorhen-1.0", entries };
            },

            /**
             * Call `callback` with the exported preferences after every stored change, including a preference
             * set back to its default.
             * @returns A function that unregisters the callback.
             */
            onChange(callback: (stored: StoredPreferences) => void): () => void {
                moorhenInstance._preferencesChangeCallbacks.add(callback);
                return () => moorhenInstance._preferencesChangeCallbacks.delete(callback);
            },
        };
    }

    /**
     * Session-restore API for this instance.
     */
    public get session() {
        const moorhenInstance = this;

        return {
            /**
             * Restore a previously saved Moorhen session into this instance.
             *
             * The `backupSession` object is produced by the time capsule and can contain
             * molecule data (coordinates, representations, colour rules, ligand
             * dictionaries), map data (optionally including additional/reflection data),
             * the view state (origin, lighting, zoom...), the active map index and any
             * vector/2D-overlay annotations.
             *
             * @param sessionData - The session data to restore.
             * @param fetchExternalUrl - Optional callback that returns the URL of a file
             * by its unique ID; used to fetch external data that was not embedded in the
             * session blob.
             * @returns A promise resolving to the number of molecules that were restored.
             */
            loadSessionData(sessionData: backupSession, fetchExternalUrl?: (uniqueId: string) => Promise<string>): Promise<number> {
                const result = MoorhenTimeCapsule.loadSessionData(sessionData, moorhenInstance, fetchExternalUrl);
                return result;
            },
        };
    }

    /**
     * The WebGPU renderer: who draws the main view, and WebGPU for tests and the console.
     *
     * `mainView()` says whether WebGPU or WebGL draws the main view and why, and `setMainView()`
     * asks for one (the preference). `report()` gives one line on how this machine draws Moorhen,
     * for a tester to paste back. `snapshot()` draws what the main view shows with WebGPU,
     * offscreen, with the main view's camera (anything it cannot draw is listed in `skipped`), and
     * `webGLSnapshot()` reads the WebGL view's own pixels to compare with. See instanceApi.ts.
     * @example
     * if (instance.webGPU.available()) {
     *     const gpu = await instance.webGPU.snapshot();
     *     const gl = instance.webGPU.webGLSnapshot();
     * }
     */
    public get webGPU(): WebGPUApi {
        return makeWebGPUApi(this);
    }

    //========================================
    // General basics methods

    /**
     * Get the {@link MoorhenMolecule} whose unique ID matches `uid`.
     * @param uid - The unique ID of the molecule to look up.
     * @returns The matching molecule, or undefined if no loaded molecule has that ID.
     */
    public getMolecule(uid: string): MoorhenMolecule {
        const state = this.store.getState();
        return state.molecules.moleculeList.filter(molecule => molecule.uniqueId === uid)[0];
    }

    /**
     * Get all currently loaded molecules.
     * @returns The list of loaded {@link MoorhenMolecule}s.
     */
    public getMoleculeList(): MoorhenMolecule[] {
        const state = this.store.getState();
        return state.molecules.moleculeList;
    }

    /**
     * Get all currently loaded maps.
     * @returns The list of loaded {@link MoorhenMap}s.
     */
    public getMapList(): MoorhenMap[] {
        const state = this.store.getState();
        return state.maps;
    }

    /**
     * Scene presets API for this instance: switch between, create, rename and delete
     * named sets of representations (see {@link MoorhenUserSceneManager}).
     * @example
     * await instance.userScene.select("Model Building");
     */
    public get userScene(): MoorhenUserSceneManager {
        return this._userScene;
    }

    /**
     * Movie API for this instance: make keyframes from what is shown or from snapshots, show them,
     * play the movie and export it (see {@link MovieManager}). The movie itself is in the `movie`
     * store slice.
     * @example
     * const id = instance.userScene.takeSnapshot("Active site");
     * await instance.movie.addKeyframeFromSnapshot(id);
     * await instance.movie.play();
     */
    public get movie(): MovieManager {
        return this._movie;
    }

    /**
     * 3D object API for this instance.
     *
     * Lets you get, create, edit and delete the geometric shapes - spheres, cylinders,
     * arcs, paths, polyhedra and the rest - drawn in the 3D view alongside the molecules.
     * Each object's `uniqueId` is its handle, as a representation's is.
     *
     * Unlike a representation, an object is plain data rather than an instance of a class:
     * it goes into the store, and the viewer draws whatever it finds there. So there is no
     * separate step to draw or redraw one, and no async work - these methods return as soon
     * as the store has been updated.
     *
     * @example
     * const uid = instance.object.create({ type: "sphere", origin: [10, 0, 0], radius: 5 });
     * instance.object.edit(uid, { colour: "#00ff00ff", wireframe: true });
     * instance.object.delete(uid);
     */
    public get object() {
        const moorhenInstance = this;
        return {
            /**
             * The shape names that {@link create} accepts.
             * @example
             * console.log(instance.object.types); // ["sphere", "cylinder", "cone", ...]
             */
            get types(): ThreeDObject["type"][] {
                return OBJECT_TYPES;
            },

            /**
             * Get a 3D object by its unique ID.
             * @param uniqueId - The unique identifier of the object.
             * @returns The matching object, or null if there is no such object.
             * @example
             * const sphere = instance.object.get(uid);
             */
            get(uniqueId: string): ThreeDObject | null {
                const state = moorhenInstance.store.getState();
                return state.threeDObjects.objects.find(obj => obj.uniqueId === uniqueId) ?? null;
            },

            /**
             * Get the 3D objects currently in the scene, in the order they were added.
             *
             * @param tags - Optional filter. An object must carry all the pairs given to be
             * included, so `{ source: "myApp" }` returns everything that application drew and
             * adding another pair narrows it further. Omit it for everything.
             * @returns The matching objects. Treat the list as read-only: change an object
             * through {@link edit} rather than by mutating what comes back, or the viewer will
             * not hear about it.
             * @example
             * instance.object.list().forEach(obj => console.log(obj.type, obj.uniqueId));
             * instance.object.list({ source: "myApp" }).length;
             */
            list(tags?: Tags): ThreeDObject[] {
                // Not the transient ones (an editor's draft, the Vectors panel's angle arc): the UI's own, for the moment.
                const all = moorhenInstance.store.getState().threeDObjects.objects.filter(obj => !isTransient(obj));
                return tags ? all.filter(obj => matchesTags(obj, tags)) : all;
            },

            /**
             * Create a 3D object and draw it.
             *
             * `type` is the only required field. Everything else falls back to that shape's
             * default, so `{ type: "sphere" }` is a complete request and gives a unit sphere
             * at the origin. Because the object types form a discriminated union, naming the
             * type narrows the rest of the fields: a "sphere" takes `radius`, a "cylinder"
             * takes `end` and `radius`, a "torus" takes `major_radius` and `minor_radius`.
             *
             * Any `uniqueId` in `params` is ignored - the new object always gets a fresh one,
             * so two calls with the same parameters give two objects rather than one.
             *
             * @param params - The shape to make, plus any fields to override its defaults.
             * @param params.type - One of {@link types}.
             * @returns The unique ID of the new object, which is its handle for
             * {@link get}, {@link edit} and {@link delete}. Null if `type` is not a
             * known shape.
             * @example
             * const uid = instance.object.create({
             *     type: "cylinder",
             *     origin: [0, 0, 0],
             *     end: [0, 20, 0],
             *     radius: 2,
             *     colour: "#3366ffff"
             * });
             */
            create<P extends ThreeDObjectCreateParams>(
                params: P & { [Key in Exclude<keyof P, AllowedObjectKeys<P>>]: never }
            ): string | null {
                if (!params || !(OBJECT_TYPES as readonly string[]).includes(params.type)) {
                    console.warn(`3D object type "${params?.type}" is not one of ${OBJECT_TYPES.join(", ")}.`);
                    return null;
                }
                // The default first, then the caller's fields over the top, then a fresh id
                // last so that a uniqueId passed in cannot displace it.
                const object = {
                    ...newObjectOfType(params.type),
                    ...params,
                    uniqueId: uuidv4(),
                } as ThreeDObject;
                moorhenInstance.dispatch(addObject(object));
                return object.uniqueId;
            },

            /**
             * Edit an existing 3D object in place.
             *
             * A partial update: fields left out keep their current value. The object's
             * `type` and `uniqueId` cannot be changed - to turn a sphere into a cube,
             * delete it and create the cube, which also makes it clear in a session that
             * two different objects were involved.
             *
             * @param uniqueId - Unique ID of the object to edit.
             * @param params - The fields to change.
             * @returns True if the object was found and updated, otherwise false.
             * @example
             * instance.object.edit(uid, { radius: 8, colour: "#ff0000ff" });
             */
            edit(uniqueId: string, params: Partial<Omit<ThreeDObject, "type" | "uniqueId">>): boolean {
                const existing = this.get(uniqueId);
                if (!existing) {
                    return false;
                }
                // Locked means locked, `locked` itself included. One rule rather than two, and
                // nothing is lost by it: an owner that wants a locked object changed deletes it
                // and creates the replacement, which is what a redraw does anyway.
                if (existing.locked) {
                    return false;
                }
                // updateObject replaces the stored object wholesale, so the merge happens
                // here; without it, an edit of one field would drop every other.
                const { type: _ignoredType, uniqueId: _ignoredId, ...changes } = params as Record<string, unknown>;
                moorhenInstance.dispatch(updateObject({ ...existing, ...changes } as ThreeDObject));
                return true;
            },

            /**
             * Delete a 3D object, removing it from the scene.
             * @param uniqueId - Unique ID of the object to delete.
             * @returns True if the object was found and deleted, otherwise false.
             * @example
             * const deleted = instance.object.delete(uid);
             */
            delete(uniqueId: string): boolean {
                if (!this.get(uniqueId)) {
                    return false;
                }
                moorhenInstance.dispatch(removeObjectById(uniqueId));
                return true;
            },

            /**
             * Delete 3D objects in bulk. Molecules and maps are untouched.
             *
             * This is how whatever created a group of objects disposes of them: tag them on the
             * way in, and clear by that tag rather than having to remember their ids. A custom
             * representation that redraws itself wants exactly this.
             *
             * @param tags - Optional filter, with the same meaning as in {@link list}. Omit it
             * to clear everything. An empty object - `{}` - clears nothing rather than
             * everything, so a tag object that came out empty by accident cannot wipe the
             * scene; pass no argument to mean all of them.
             * @returns The number of objects removed.
             * @example
             * instance.object.clear({ source: "myApp" });   // just that application's
             * instance.object.clear();                      // all of them
             */
            clear(tags?: Tags): number {
                if (tags === undefined) {
                    const count = this.list().length;
                    moorhenInstance.dispatch(emptyObjects());
                    return count;
                }
                // An empty query is the one place the two conventions pull apart. As a filter,
                // {} matches everything, which is the identity you want from an optional
                // argument; as a destructive query it must match nothing. Removal is guarded in
                // the reducer, so without this the count returned would claim objects had gone
                // that had not.
                if (Object.keys(tags).length === 0) {
                    return 0;
                }
                const count = this.list(tags).length;
                moorhenInstance.dispatch(removeObjectsByTag(tags));
                return count;
            },
        };
    }

    /**
     * Vector API for this instance.
     *
     * Vectors are the arrows, dashed lines and distance labels drawn between atoms or points -
     * XH-pi interactions, NOE restraints, and anything an application wants to point at
     * something with.
     *
     * This extends rather than replaces what the generated store API already offered. Everything
     * from there is still here, so `addVector(wholeVector)` and the rest keep working; the
     * additions are the shape the 3D object API uses - `type`-free defaults, a returned handle,
     * tag filtering - so that the two read alike.
     *
     * Overriding the getter rather than adding a second namespace is deliberate. The generated
     * methods are grouped by slice name, which gives `instance.vectors`; a curated
     * `instance.vector` beside it would be one keystroke apart and do something different.
     *
     * @example
     * const uid = instance.vectors.create({ xTo: 10, yTo: 5, tags: { source: "myApp" } });
     * instance.vectors.edit(uid, { labelText: "3.4 A", labelMode: "middle" });
     * instance.vectors.clear({ source: "myApp" });
     */
    public get vectors() {
        const moorhenInstance = this;
        // The generated per-reducer methods, kept as the low-level route.
        const generated = super.vectors;
        return {
            ...generated,

            /**
             * Get a vector by its unique ID.
             * @param uniqueId - The unique identifier of the vector.
             * @returns The matching vector, or null if there is no such vector.
             */
            get(uniqueId: string): MoorhenVector | null {
                const state = moorhenInstance.store.getState();
                return state.vectors.vectorsList.find(v => v.uniqueId === uniqueId) ?? null;
            },

            /**
             * Get the vectors currently in the scene, in the order they were added.
             * @param tags - Optional filter; a vector must carry all the pairs given.
             * @returns The matching vectors, to be treated as read-only.
             */
            list(tags?: Tags): MoorhenVector[] {
                const all = moorhenInstance.store.getState().vectors.vectorsList;
                return tags ? all.filter(v => matchesTags(v, tags)) : all;
            },

            /**
             * Create a vector and draw it.
             *
             * Every field is optional: what is left out takes its default, so
             * `create({ xTo: 10 })` is a complete request. Any `uniqueId` passed is ignored and
             * a fresh one minted, so two identical calls give two vectors rather than one.
             *
             * A field that does not exist on a vector is a compile error, whether it is written
             * at the call site or arrives in a variable.
             *
             * @param params - Fields to set, in place of their defaults.
             * @returns The unique ID of the new vector, which is its handle for {@link get},
             * {@link edit} and {@link delete}.
             */
            create<P extends Partial<Omit<MoorhenVector, "uniqueId">>>(
                params: P & { [K in Exclude<keyof P, keyof MoorhenVector>]: never } = {} as never
            ): string {
                const vector = { ...newVector(params as Partial<MoorhenVector>), uniqueId: uuidv4() };
                moorhenInstance.dispatch(addVector(vector));
                return vector.uniqueId;
            },

            /**
             * Edit an existing vector in place.
             *
             * A partial update: fields left out keep their current value. `uniqueId` cannot be
             * changed.
             *
             * @param uniqueId - Unique ID of the vector to edit.
             * @param params - The fields to change.
             * @returns True if the vector was found and updated, otherwise false.
             */
            edit(uniqueId: string, params: Partial<Omit<MoorhenVector, "uniqueId">>): boolean {
                const existing = this.get(uniqueId);
                if (!existing) {
                    return false;
                }
                // As for objects: a locked vector is not edited, `locked` included.
                if (existing.locked) {
                    return false;
                }
                const { uniqueId: _ignored, ...changes } = params as Record<string, unknown>;
                // There is no update reducer for vectors, so this is a remove and re-add. The
                // vector keeps its id, so handles held elsewhere stay valid; it does move to the
                // end of the list, which affects nothing but draw order between vectors.
                moorhenInstance.dispatch(removeVectorById(uniqueId));
                moorhenInstance.dispatch(addVector({ ...existing, ...changes } as MoorhenVector));
                return true;
            },

            /**
             * Delete a vector.
             * @param uniqueId - Unique ID of the vector to delete.
             * @returns True if the vector was found and deleted, otherwise false.
             */
            delete(uniqueId: string): boolean {
                if (!this.get(uniqueId)) {
                    return false;
                }
                moorhenInstance.dispatch(removeVectorById(uniqueId));
                return true;
            },

            /**
             * Delete vectors in bulk.
             * @param tags - Optional filter, as in {@link list}. Omit it to clear everything;
             * `{}` clears nothing rather than everything.
             * @returns The number of vectors removed.
             */
            clear(tags?: Tags): number {
                if (tags === undefined) {
                    const count = this.list().length;
                    moorhenInstance.dispatch(emptyVectors());
                    return count;
                }
                // See the note on object.clear: {} matches everything as a filter and nothing as
                // a destructive query, so the count has to follow the removal, not the filter.
                if (Object.keys(tags).length === 0) {
                    return 0;
                }
                const count = this.list(tags).length;
                moorhenInstance.dispatch(removeVectorsByTag(tags));
                return count;
            },
        };
    }

    /**
     * Annotation API for this instance.
     *
     * Annotations are text labels placed in the 3D scene, at a point or on atoms, as CCP4MG's
     * annotations are. The text stays the same size on screen (fontPixelSize, in CSS pixels)
     * at any zoom. Set `latex: true` to typeset it with MathJax, and `alwaysOnTop: true` to
     * draw it over everything rather than hidden behind what is in front of it.
     *
     * Laid out as the 3D object and vector APIs are: create returns a handle, edit is partial,
     * and list and clear take a tag filter.
     *
     * @example
     * const uid = instance.annotations.create({ text: "Active site", positionMode: "atom", molUniqueId: mol.uniqueId, cid: "//A/57/OG" });
     * instance.annotations.edit(uid, { colour: "#ff0000ff", fontPixelSize: 32 });
     * instance.annotations.create({ text: "\\Delta G", latex: true, x: 10, y: 5, z: 0, tags: { source: "myApp" } });
     * instance.annotations.clear({ source: "myApp" });
     */
    public get annotations() {
        const moorhenInstance = this;
        return {
            /**
             * Get an annotation by its unique ID.
             * @param uniqueId - The unique identifier of the annotation.
             * @returns The matching annotation, or null if there is none.
             */
            get(uniqueId: string): MoorhenAnnotation | null {
                const state = moorhenInstance.store.getState();
                return state.annotations.annotationsList.find(a => a.uniqueId === uniqueId) ?? null;
            },

            /**
             * Get the annotations currently in the scene, in the order they were added.
             * @param tags - Optional filter; an annotation must carry all the pairs given.
             * @returns The matching annotations, to be treated as read-only.
             */
            list(tags?: Tags): MoorhenAnnotation[] {
                // Not an editor's draft: the UI's own, for the moment.
                const all = moorhenInstance.store.getState().annotations.annotationsList.filter(a => !isTransient(a));
                return tags ? all.filter(a => matchesTags(a, tags)) : all;
            },

            /**
             * Create an annotation and draw it.
             *
             * Every field is optional: what is left out takes its default. Any `uniqueId` passed
             * is ignored and a fresh one minted.
             *
             * @param params - Fields to set, in place of their defaults.
             * @returns The unique ID of the new annotation, its handle for get, edit and delete.
             */
            create<P extends Partial<Omit<MoorhenAnnotation, "uniqueId">>>(
                params: P & { [K in Exclude<keyof P, keyof MoorhenAnnotation>]: never } = {} as never
            ): string {
                const annotation = { ...newAnnotation(params as Partial<MoorhenAnnotation>), uniqueId: uuidv4() };
                moorhenInstance.dispatch(addAnnotation(annotation));
                return annotation.uniqueId;
            },

            /**
             * Edit an existing annotation in place. Fields left out keep their current value;
             * `uniqueId` cannot be changed, and a locked annotation is not edited at all.
             *
             * @param uniqueId - Unique ID of the annotation to edit.
             * @param params - The fields to change.
             * @returns True if the annotation was found and updated, otherwise false.
             */
            edit(uniqueId: string, params: Partial<Omit<MoorhenAnnotation, "uniqueId">>): boolean {
                const existing = this.get(uniqueId);
                if (!existing || existing.locked) {
                    return false;
                }
                moorhenInstance.dispatch(updateAnnotation({ uniqueId, changes: params }));
                return true;
            },

            /**
             * Delete an annotation.
             * @param uniqueId - Unique ID of the annotation to delete.
             * @returns True if the annotation was found and deleted, otherwise false.
             */
            delete(uniqueId: string): boolean {
                if (!this.get(uniqueId)) {
                    return false;
                }
                moorhenInstance.dispatch(removeAnnotationById(uniqueId));
                return true;
            },

            /**
             * Delete annotations in bulk.
             * @param tags - Optional filter, as in list. Omit it to clear everything; `{}` clears
             * nothing rather than everything.
             * @returns The number of annotations removed.
             */
            clear(tags?: Tags): number {
                if (tags === undefined) {
                    const count = this.list().length;
                    moorhenInstance.dispatch(emptyAnnotations());
                    return count;
                }
                if (Object.keys(tags).length === 0) {
                    return 0;
                }
                const count = this.list(tags).length;
                moorhenInstance.dispatch(removeAnnotationsByTag(tags));
                return count;
            },
        };
    }

    /**
     * Representation API for this instance.
     *
     * Lets you get, create, edit, delete and style the molecular representations
     * (cartoons, spheres, surfaces...) shown in the 3D view, plus configure the
     * default style applied to newly loaded molecules.
     */
    public get representation() {
        const moorhenInstance = this;
        return {
            /**
             * Set the default representation style of the scene shown: how it draws molecules
             * when they are loaded (or loaded while it was not shown). A scene setting
             * (`defaultRepresentationStyle`), so each scene has its own and the built-in ones save
             * it. Accepts plain styles ("CAs", "CBs", "CRs") or picture-wizard style names
             * ("ribbons-and-ligands", "ribbons-and-side-chains", "site-and-ribbons").
             * @param style - The default style to apply.
             */
            set defaultStyle(style: DefaultRepresentationStyle) {
                moorhenInstance.dispatch(setDefaultRepresentationStyle(style));
            },
            /**
             * The default representation style of the scene shown, applied to newly loaded molecules.
             */
            get defaultStyle(): DefaultRepresentationStyle {
                return moorhenInstance.store.getState().sceneSettings.defaultRepresentationStyle;
            },

            /**
             * Get a representation by its unique ID, searching across all molecules.
             * @param uniqueID - The unique identifier of the representation.
             * @returns The matching representation, or undefined if not found.
             * @example
             * const rep = instance.representation.get("representation-abc");
             */
            get(uniqueID: string): MoleculeRepresentation | null {
                let representation: MoleculeRepresentation | null = null;
                for (const molecule of moorhenInstance.getMoleculeList()) {
                    representation = molecule.representations.find(rep => rep.uniqueId === uniqueID);
                    if (representation) {
                        break;
                    }
                }
                return representation;
            },
            /**
             * Create a new representation on the given molecule via the public API and
             * (optionally) add it to the interface.
             *
             * `params.representationStyle` must be a public style; internal-only styles
             * (hover highlights, validation/analysis tools, etc.) are rejected with a
             * warning and a `null` return.
             *
             * @param moleculeUid - Unique ID of the molecule the representation is added to.
             * @param params - Creation options. `representationStyle` is the only required
             * field and must be a public style. All other fields are optional and are
             * described below.
             * @param params.representationStyle - The visual style of the representation.
             * Public styles are: VdwSpheres, ligands, CAs, CBs, CDs, gaussian, allHBonds,
             * CRs, Worm, Tubes, MolecularSurface, DishyBases, VdWSurface, AccessibleSurface, Calpha, unitCell,
             * ligand_environment, contact_dots, restraints, MetaBalls, StickBases,
             * residue_environment, NEFRestraints and RMSD. Internal-only styles (hover,
             * environment, residueSelection, transformation, rama, rotamer,
             * chemical_features, ligand_validation, glycoBlocks) are
             * rejected.
             * @param params.ruleType - How the represented selection is built: "ligands",
             * "cid", "molecule", "chain", "residue-range" or "neighbourhood". When omitted
             * it is inferred from `cid`/`sequenceResidueRange`/`chainName` (default "molecule").
             * @param params.chainName - Chain identifier (e.g. "A") used by the "chain" and
             * "residue-range" selection types.
             * @param params.sequenceResidueRange - A `[start, end]` residue-number range used
             * by the "residue-range" selection type (e.g. `[12, 45]`).
             * @param params.cid - A full selection CID (e.g. "//A/12-20/*:*") used directly by
             * the "cid" selection type.
             * @param params.notHOH - Exclude water molecules from the selection (default false).
             * @param params.notH - Exclude hydrogen atoms from the selection (default false).
             * @param params.sideChainOnly - Only represent side-chain atoms (default false).
             * @param params.restrictToNeighbours - Only represent atoms lying within
             * `neighboursDistance` of the (optional) `neighboursCid` selection (default false).
             * @param params.excludeNeighbours - Invert `restrictToNeighbours` so the
             * neighbourhood is excluded instead of restricted to (default false).
             * @param params.neighboursCid - Additional CID defining the centre of the
             * neighbourhood selection.
             * @param params.neighboursDistance - Radius (in Angstrom) around the neighbourhood
             * selection (default 6.0).
             * @param params.useDefaultColours - Use the molecule's default colour scheme
             * (default true when no explicit `colour` is given).
             * @param params.colourMode - Colour mode: "custom" for a single colour, or a
             * multi-colour mode such as "b-factor", "secondary-structure" or "mol-symm".
             * @param params.secondaryStructureColours - For the "secondary-structure" colour mode: the
             * colour of each class of residue, `{ alphaHelix, strand, helix310, piHelix, other }` as hex
             * colours (see `SECONDARY_STRUCTURE_COLOUR_PRESETS`). Moorhen's default colours when left out.
             * @param params.colour - Hex colour (e.g. "#FF8800") used when `colourMode` is
             * "custom". Providing a colour disables `useDefaultColours`. A colour has no alpha
             * (that of a "#rrggbbaa" is dropped): see `nonCustomOpacity`.
             * @param params.applyColourToNonCarbonAtoms - Whether the colour also applies to
             * non-carbon atoms (default false).
             * @param params.ncsColourRule - Colour rule used by the "mol-symm" colour mode.
             * @param params.isCustom - Mark the representation as custom (user-created);
             * internal representations set this to false.
             * @param params.bondOptions - Overrides for bond rendering (thickness, colour...).
             * @param params.m2tParams - Overrides for mesh-to-triangle rendering.
             * @param params.wormOptions - For a "Worm" (Coot's worm: a ribbon trace whose
             * radius varies by residue), where its radii come from: `radiusSource` "b-factor"
             * (default; `bFactorScale` A per A^2, 0.05), "uniform" (`uniformRadius` A, 1.0) or
             * "custom" (`residueRadii`: `[{ chainId, resNo, insCode?, radius }]` in A, or
             * `radiusAniso: [x, y, z]` in place of `radius`).
             * @param params.residueEnvironmentOptions - Options for residue-environment
             * (neighbourhood) rendering.
             * @param params.nonCustomOpacity - Opacity of the representation, 0 to 1 (default 1),
             * whatever its colours are.
             * @param params.hbondedTo - Only represent atoms hydrogen-bonded to the
             * `neighboursCid` selection (default false).
             * @param hideFromInterface - If true the representation is created and drawn but
             * not added to the interface (molecule card) list.
             * @returns The unique ID of the new representation, or null if creation failed.
             * @example
             * const repUid = await instance.representation.create(molecule.uniqueId, {
             *     representationStyle: "CAs",
             *     colourMode: "b-factor"
             * });
             */
            async create(
                moleculeUid: string,
                params: Omit<CreateRepresentationParams, "molecule" | "representationStyle" | "existingRepresentation"> & {
                    representationStyle: PublicRepresentationStyles;
                },
                hideFromInterface: boolean = false
            ): Promise<string | null> {
                if ((INTERNAL_REPRESENTATION_STYLES as readonly string[]).includes(params.representationStyle)) {
                    console.warn(
                        `Representation style "${params.representationStyle}" is internal-only and not allowed via the public API.`
                    );
                    return null;
                }
                const molecule = moorhenInstance.getMolecule(moleculeUid);
                const representation = await MoleculeRepresentation.create({ ...params, molecule: molecule });
                if (representation) {
                    if (!hideFromInterface) {
                        await moorhenInstance.dispatch(addCustomRepresentation(representation));
                    }
                    return representation.uniqueId;
                } else {
                    return null;
                }
            },

            getList(moleculeUid: string): MoleculeRepresentation[] {
                const molecule = moorhenInstance.getMolecule(moleculeUid);
                if (!molecule) {
                    return [];
                }
                const representations = moorhenInstance.store
                    .getState()
                    .molecules.customRepresentations.filter(
                        (rep: MoleculeRepresentation) => rep.parentMolecule.uniqueId === molecule.uniqueId
                    );
                return representations;
            },

            /**
             * Delete an existing representation via the public API.
             *
             * The representation is removed from its parent molecule and from the
             * interface (molecule card) list, and redrawn away.
             *
             * @param representationUid - Unique ID of the representation to delete.
             * @returns True if the representation was found and deleted, otherwise false.
             * @example
             * const deleted = await instance.representation.delete(repUid);
             */
            async delete(representationUid: string): Promise<boolean> {
                const representation: MoleculeRepresentation | null = this.get(representationUid);
                if (representation) {
                    representation.parentMolecule.removeRepresentation(representationUid); //it's a bit roundabout way but it works
                    moorhenInstance.dispatch(removeCustomRepresentation(representation));
                    return true;
                }
                return false;
            },

            /**
             * Edit an existing representation in place via the public API.
             *
             * The representation is looked up by its unique ID and updated in place
             * (no new representation is created). `representationStyle` is the only
             * required field; any other field that is omitted keeps the representation's
             * current value, so partial updates are supported. Internal-only styles
             * (hover, validation/analysis tools, etc.) are rejected with a warning.
             *
             * @param representationUid - Unique ID of the representation to edit.
             * @param params - The fields to change. `representationStyle` is required; all
             * other fields are optional and keep the representation's existing value when omitted.
             * @param params.representationStyle - The new visual style. Must be one of the
             * public styles (VdwSpheres, ligands, CAs, CBs, CDs, gaussian, allHBonds, CRs, Worm, Tubes,
             * MolecularSurface, DishyBases, VdWSurface, AccessibleSurface, Calpha, unitCell, ligand_environment,
             * contact_dots, restraints, MetaBalls, StickBases, residue_environment,
             * NEFRestraints, RMSD). Internal-only styles (hover, environment,
             * residueSelection, transformation, rama, rotamer, chemical_features,
             * ligand_validation, glycoBlocks) are rejected.
             * @param params.ruleType - How the represented selection is built: "ligands",
             * "cid", "molecule", "chain", "residue-range" or "neighbourhood".
             * @param params.chainName - Chain identifier used by the "chain"/"residue-range"
             * selection types.
             * @param params.sequenceResidueRange - A `[start, end]` residue-number range used
             * by the "residue-range" selection type.
             * @param params.cid - A full selection CID used directly by the "cid" selection type.
             * @param params.notHOH - Exclude water molecules from the selection.
             * @param params.notH - Exclude hydrogen atoms from the selection.
             * @param params.sideChainOnly - Only represent side-chain atoms.
             * @param params.restrictToNeighbours - Only represent atoms within
             * `neighboursDistance` of the `neighboursCid` selection.
             * @param params.excludeNeighbours - Invert `restrictToNeighbours` to exclude the
             * neighbourhood instead of restricting to it.
             * @param params.neighboursCid - Additional CID defining the neighbourhood centre.
             * @param params.neighboursDistance - Radius (in Angstrom) of the neighbourhood.
             * @param params.useDefaultColours - Use the molecule's default colour scheme.
             * @param params.colourMode - Colour mode: "custom" or a multi-colour mode
             * (e.g. "b-factor", "secondary-structure", "mol-symm").
             * @param params.secondaryStructureColours - For the "secondary-structure" colour mode: the
             * colour of each class of residue, `{ alphaHelix, strand, helix310, piHelix, other }` as hex
             * colours (see `SECONDARY_STRUCTURE_COLOUR_PRESETS`). Left out, the representation keeps the
             * colours it has; null gives Moorhen's default colours.
             * @param params.colour - Hex colour (e.g. "#FF8800") used when `colourMode` is "custom".
             * A colour has no alpha (that of a "#rrggbbaa" is dropped): see `nonCustomOpacity`.
             * @param params.applyColourToNonCarbonAtoms - Whether the colour also applies to
             * non-carbon atoms.
             * @param params.ncsColourRule - Colour rule used by the "mol-symm" colour mode.
             * @param params.isCustom - Whether the representation is marked as custom.
             * @param params.bondOptions - Overrides for bond rendering (thickness, colour...).
             * @param params.m2tParams - Overrides for mesh-to-triangle rendering.
             * @param params.wormOptions - For a "Worm" (Coot's worm: a ribbon trace whose
             * radius varies by residue), where its radii come from: `radiusSource` "b-factor"
             * (default; `bFactorScale` A per A^2, 0.05), "uniform" (`uniformRadius` A, 1.0) or
             * "custom" (`residueRadii`: `[{ chainId, resNo, insCode?, radius }]` in A, or
             * `radiusAniso: [x, y, z]` in place of `radius`).
             * @param params.residueEnvironmentOptions - Options for residue-environment
             * (neighbourhood) rendering.
             * @param params.nonCustomOpacity - Opacity of the representation, 0 to 1, whatever its colours are.
             * @param params.surfaceChainsSeparate - Surfaces: build each chain's smooth surface from its own atoms.
             * @param params.surfaceExcludeBondedLigands - Surfaces: leave out the ligands covalently bound to the polymer.
             * @param params.surfaceExcludeFreeLigands - Surfaces: leave out the other ligands (default true).
             * @param params.hbondedTo - Only represent atoms hydrogen-bonded to the
             * `neighboursCid` selection.
             * @returns The unique ID of the updated representation, or null if the style was
             * rejected or the representation was not found.
             * @example
             * await instance.representation.edit(repUid, { colourMode: "secondary-structure" });
             */
            async edit(
                representationUid: string,
                params: Omit<CreateRepresentationParams, "molecule" | "representationStyle" | "existingRepresentation"> & {
                    representationStyle: PublicRepresentationStyles;
                }
            ) {
                if ((INTERNAL_REPRESENTATION_STYLES as readonly string[]).includes(params.representationStyle)) {
                    console.warn(
                        `Representation style "${params.representationStyle}" is internal-only and not allowed via the public API.`
                    );
                    return null;
                }
                const representation = this.get(representationUid);

                representation?.edit(params);
                return representation ? representation.uniqueId : null;
            },

            /**
             * Run the picture wizard on the given molecule via the public API.
             *
             * Optionally deletes the molecule's existing representations first, then
             * creates the set of representations implied by the wizard type. The created
             * representations are added to the interface.
             *
             * @param molecule - The target molecule unique ID, or a {@link MoorhenMolecule}
             * object. Passing the object avoids a store lookup, which is needed when the
             * molecule has not yet been added to the store.
             * @param wizardType - The wizard type to run: "site-and-ribbons" (binding site
             * and ribbons), "ribbons-and-ligands" (ribbons and ligands),
             * "ribbons-and-side-chains" (ribbons and side chains), "catrace" (CA trace and
             * ligands), or "bonds" (bonds).
             * @param deleteExisting - If true, delete existing representations before creating
             * new ones (defaults to true).
             * @returns The unique IDs of the created representations.
             * @example
             * const createdUids = await instance.representation.wizard("mol-1", "ribbons-and-ligands");
             */
            async wizard(
                molecule: string | MoorhenMolecule,
                wizardType: PictureWizardType,
                deleteExisting: boolean = true
            ): Promise<string[]> {
                const targetMolecule = typeof molecule === "string" ? moorhenInstance.getMolecule(molecule) : molecule;
                const representations = await runPictureWizard({
                    molecule: targetMolecule,
                    wizardType,
                    deleteExisting,
                    dispatch: moorhenInstance.dispatch,
                });
                for (const representation of representations) {
                    await moorhenInstance.dispatch(addCustomRepresentation(representation));
                }
                return representations.map(representation => representation.uniqueId);
            },
        };
    }

    /**
     * Map representation API for this instance: get, create, edit and delete the representations of a map (a mesh,
     * a surface, a 2D slice..., each at its own level, colour and opacity), and run the map wizard. The counterpart
     * of {@link representation} for maps. See {@link MapRepresentationApi}.
     *
     * A map representation is a plain record ({@link MapRepresentationData}); a map gets its first one when it is
     * loaded, and always has at least one.
     * @example
     * const [first] = instance.mapRepresentation.getList(mapUid);
     * const repUid = await instance.mapRepresentation.create(mapUid, { style: "solid", contourLevel: 2 * first.contourLevel, alpha: 0.4 });
     * await instance.mapRepresentation.edit(repUid, { colour: { r: 1, g: 0.5, b: 0 } });
     * await instance.mapRepresentation.delete(repUid);
     */
    public get mapRepresentation(): MapRepresentationApi {
        return makeMapRepresentationApi(this);
    }

    /**
     * Get the {@link MoorhenMap} whose unique ID matches `uid`.
     * @param uid - The unique ID of the map to look up.
     * @returns The matching map, or undefined if no loaded map has that ID.
     */
    public getMap(uid: string): MoorhenMap {
        const state = this.store.getState();
        return state.maps.filter(map => map.uniqueId === uid)[0];
    }

    /**
     * Center the view on the given world-space coordinate.
     *
     * The scene's `origin` holds the negative of the point being looked at - translating the
     * world by it is what brings that point to the middle of the screen - so a coordinate to
     * centre on has to be negated on the way in. Without that this centred on minus the point
     * it was given, which is to say on the wrong side of the origin by twice the distance.
     *
     * @param x - X coordinate to centre on.
     * @param y - Y coordinate to centre on.
     * @param z - Z coordinate to centre on.
     */
    public centerOnCoordinate(x: number, y: number, z: number): void {
        this.dispatch(setOrigin([-x, -y, -z]));
    }

    /**
     * Center the view on a given residue.
     *
     * If no `moleculeUID` is given the first loaded molecule is used (only
     * meaningful when a single molecule is loaded).
     *
     * @param chain - Chain identifier of the residue (e.g. "A").
     * @param residueNumber - Number of the residue to centre on.
     * @param moleculeUID - Optional unique ID of the molecule containing the residue.
     */
    public centerOnResidue(chain: string, residueNumber: number, moleculeUID?: string): void {
        const state = this.store.getState();
        let molecule: MoorhenMolecule;
        if (!moleculeUID) {
            molecule = state.molecules.moleculeList[0];
        } else {
            molecule = this.getMolecule(moleculeUID);
        }
        molecule.centreOn(`/*/${chain}/${residueNumber}/*:*`);
    }

    /**
     * Center the view on a given atom.
     *
     * If no `moleculeUID` is given the first loaded molecule is used (only
     * meaningful when a single molecule is loaded).
     *
     * @param chain - Chain identifier of the atom (e.g. "A").
     * @param residueNumber - Number of the residue containing the atom.
     * @param atomName - Name of the atom (e.g. "CA").
     * @param moleculeUID - Optional unique ID of the molecule containing the atom.
     */
    public centerOnAtom(chain: string, residueNumber: number, atomName: string, moleculeUID?: string): void {
        const state = this.store.getState();
        let molecule: MoorhenMolecule;
        if (!moleculeUID) {
            molecule = state.molecules.moleculeList[0];
        } else {
            molecule = this.getMolecule(moleculeUID);
        }
        molecule.centreOn(`/*/${chain}/${residueNumber}/${atomName}:*`);
    }

    //========================================
    // methods with callbacks

    /**
     * Register a callback that fires whenever a new atom is hovered in the 3D view.
     *
     * The callback only fires once the hovered-atom store state carries a real atom
     * (i.e. a molecule and atom info are available).
     *
     * @param callback - Function invoked with the unique ID of the hovered atom's
     * molecule, the residue number and the atom name.
     * @returns A function that unsubscribes the callback.
     * @example
     * const unsubscribe = instance.newAtomHoveredCallback((moleculeID, residueNumber, atomName) => {
     *     console.log(`Hovered atom: ${atomName} in residue ${residueNumber} of molecule ${moleculeID}`);
     * });
     */
    public newAtomHoveredCallback(callback: (moleculeID: string, residueNumber: string, atomName: string) => void): () => void {
        const unsubscribe = this.subscribeToStore(
            state => state.hoveringStates.hoveredAtom,
            hoveredAtom => {
                if (hoveredAtom && hoveredAtom.molecule && hoveredAtom.atomInfo) {
                    callback(hoveredAtom.molecule.uniqueId, hoveredAtom.atomInfo.res_no, hoveredAtom.atomInfo.name);
                }
            }
        );

        return unsubscribe;
    }

    // ================= Molecules changed callbacks =================

    private _moleculeChangedCallbacks: { [callbackUID: string]: { applyTo: string; callback: (moleculeUID: string) => void } } = {};

    /**
     * Register a callback that fires whenever a molecule changes.
     *
     * It fires by itself each time the atoms of one of the instance's molecules have changed and the change
     * is resolved: the molecule on the main thread (its sequences, ligands and atoms) and the one in the worker
     * both hold the new atoms, so a callback may read either. That is shortly after the command that changes
     * it returns, not when it does: the instance brings the two in step once the worker has nothing left to do
     * (sooner if the molecule is read or drawn), and several changes before that are told as one;
     * {@link whenMoleculesResolved} waits for it. Nothing that changes a molecule needs to call
     * {@link triggerMoleculeChanged} for it.
     *
     * The callback is not told what changed: it reads the molecule.
     *
     * If `moleculeUID` is provided the callback only runs for that molecule;
     * otherwise it runs for any molecule change.
     *
     * @param callback - Function invoked with the unique ID of the changed molecule.
     * @param moleculeUID - Optional unique ID restricting the callback to a single molecule.
     * @returns A function that unsubscribes the callback.
     * @example
     * const unsubscribe = instance.newMoleculeChangedCallback(uid => {
     *     console.log(`Molecule ${uid} changed`);
     * });
     */
    public newMoleculeChangedCallback(callback: (moleculeUID: string) => void, moleculeUID?: string): () => void {
        const callbackUID = guid();
        this._moleculeChangedCallbacks[callbackUID] = { applyTo: moleculeUID ?? "any", callback: callback };

        return () => {
            delete this._moleculeChangedCallbacks[callbackUID];
        };
    }

    /**
     * Notify all registered molecule-change callbacks that a molecule changed. Not needed after a change to a
     * molecule's atoms, which is told by itself (see {@link newMoleculeChangedCallback}): for what the atoms
     * do not say, such as a molecule that was just added.
     *
     * `UIDorMolNo` can be either a molecule unique ID or a molecule number. When a
     * number is provided it is resolved to the current molecule unique ID before
     * invoking the matching callbacks.
     *
     * A callback that throws is logged and does not stop the others.
     *
     * @param UIDorMolNo - The unique ID (string) or molecule number (number) of the
     * molecule that changed.
     */
    public triggerMoleculeChanged(UIDorMolNo: string | number): void {
        const state = this.store.getState();
        const molecule =
            typeof UIDorMolNo === "number" ? state.molecules.moleculeList.filter(mol => mol.molNo === UIDorMolNo)[0] : undefined;
        const resolvedMoleculeUID = typeof UIDorMolNo === "string" ? UIDorMolNo : molecule?.uniqueId;

        Object.values(this._moleculeChangedCallbacks).forEach(callbackInfo => {
            if (callbackInfo.applyTo === "any" || callbackInfo.applyTo === resolvedMoleculeUID) {
                // Called from where the molecule is updated: what a listener throws must stop neither that nor
                // the other listeners
                try {
                    callbackInfo.callback(resolvedMoleculeUID);
                } catch (err) {
                    console.error(`A molecule-changed callback failed for molecule ${resolvedMoleculeUID}`, err);
                }
            }
        });
    }

    //========================================
    // Methods to set attributes on the web component from the instance, which will trigger re-render of the react tree when they change
    /**
     * Set the width of the web component hosting the application. Accepts a CSS
     * size string, a number of pixels or null. Forwarded to the attached web
     * component, triggering a re-render of the React tree.
     *
     * @param value - The new width.
     */
    set width(value: number | string | null) {
        if (this._webComponent) {
            this._webComponent.width = value;
        }
    }

    /**
     * Set the height of the web component hosting the application. Accepts a CSS
     * size string, a number of pixels or null. Forwarded to the attached web
     * component, triggering a re-render of the React tree.
     *
     * @param value - The new height.
     */
    set height(value: number | string | null) {
        if (this._webComponent) {
            this._webComponent.height = value;
        }
    }

    /**
     * Set the URL prefix used to locate Moorhen assets. Forwarded to the attached
     * web component.
     *
     * @param value - The new URL prefix.
     */
    set urlPrefix(value: string) {
        if (this._webComponent) {
            this._webComponent.urlPrefix = value;
        }
    }

    /**
     * Enable/disable the file-upload controls of the web component. Forwarded to
     * the attached web component.
     * @param value - True to disable file uploads.
     */
    set disableFileUploads(value: boolean) {
        if (this._webComponent) {
            this._webComponent.disableFileUploads = value;
        }
    }

    /**
     * Put the web component into read-only (view-only) mode. Forwarded to the
     * attached web component.
     *
     * @param value - True to enable view-only mode.
     */
    set viewOnly(value: boolean) {
        if (this._webComponent) {
            this._webComponent.viewOnly = value;
        }
    }

    /**
     * Attach the web component that hosts the application UI.
     *
     * **Internal use only.** Set by the application wiring when the component mounts.
     * @private
     * @param webComponent - The web component to attach.
     */
    set webComponent(webComponent: MoorhenWebComponent) {
        this._webComponent = webComponent;
    }

    /**
     * Create (or reuse) a local storage instance used to persist data such as
     * time-capsule backups and preferences.
     *
     * **Internal use only.** Low-level helper used to back the time capsule.
     * @private
     * @param name - Name of the storage instance; also used as the store name.
     * @param empty - If true, clear any existing data in the instance first.
     * @returns A localforage instance ready for read/write access.
     */
    static createLocalStorageInstance = (name: string, empty: boolean = false): LocalForage => {
        const instance = localforage.createInstance({
            driver: [localforage.INDEXEDDB, localforage.LOCALSTORAGE],
            name: name,
            storeName: name,
        });
        if (empty) {
            instance.clear();
        }
        return instance;
    };

    /**
     * Initialise the instance and mark it ready.
     *
     * **Internal use only.** The application shell calls this once after constructing
     * the instance; consumers of a running instance should not call it.
     *
     * Wires up the Redux store/dispatch and the molecule/map refs, then initialises
     * the session {@link MoorhenTimeCapsule} (backed by a local-storage instance that
     * can be overridden via `timeCapsuleConfig`) and the {@link CommandCentre} if one
     * was not already provided. Finally it flags the instance as ready and flushes
     * all callbacks that were registered with `execWhenReady`.
     *
     * @private
     * @param dispatch - Redux dispatch function used to update the store.
     * @param moleculesRef - React ref that will hold the list of loaded molecules.
     * @param mapsRef - React ref that will hold the list of loaded maps.
     * @param store - The Redux store driving the instance.
     * @param externalCommandCentreRef - Optional ref that is populated with the created
     * {@link CommandCentre}, so the caller can access it externally.
     * @param externalTimeCapsuleRef - Optional ref that is populated with the created
     * {@link MoorhenTimeCapsule}.
     * @param timeCapsuleConfig - Optional configuration for the session time capsule.
     * @param timeCapsuleConfig.providedBackupStorageInstance - A localforage instance to
     * use for backups; if omitted a default "Moorhen-TimeCapsule" instance is created.
     * @param timeCapsuleConfig.maxBackupCount - Maximum number of backups to keep.
     * @param timeCapsuleConfig.modificationCountBackupThreshold - Number of molecule
     * modifications that trigger a new backup.
     */
    public async startInstance(
        dispatch: Dispatch<UnknownAction>,
        moleculesRef: React.RefObject<moorhen.Molecule[]>,
        mapsRef: React.RefObject<moorhen.Map[]>,
        store: Store,
        externalCommandCentreRef?: React.RefObject<CommandCentre | null>,
        externalTimeCapsuleRef?: React.RefObject<MoorhenTimeCapsule | null>,
        timeCapsuleConfig?: {
            providedBackupStorageInstance?: LocalForage | null;
            maxBackupCount: number;
            modificationCountBackupThreshold: number;
        }
    ): Promise<void> {
        this.dispatch = dispatch;
        this.store = store;
        this.moleculesRef = moleculesRef;
        this.mapsRef = mapsRef;
        // == Init Time capsule ==
        const activeMapRef = React.createRef<moorhen.Map>();
        const newTimeCapsule = new MoorhenTimeCapsule(this.moleculesRef, this.mapsRef, activeMapRef, this.store);
        const backupStorageInstance = timeCapsuleConfig?.providedBackupStorageInstance
            ? timeCapsuleConfig.providedBackupStorageInstance
            : MoorhenInstance.createLocalStorageInstance("Moorhen-TimeCapsule");
        newTimeCapsule.storageInstance = backupStorageInstance;
        if (timeCapsuleConfig?.maxBackupCount) {
            newTimeCapsule.maxBackupCount = timeCapsuleConfig?.maxBackupCount;
        }

        if (timeCapsuleConfig?.modificationCountBackupThreshold) {
            newTimeCapsule.modificationCountBackupThreshold = timeCapsuleConfig?.modificationCountBackupThreshold;
        }
        newTimeCapsule.getSceneData = () => JSON.stringify(this.userScene.exportState());
        await newTimeCapsule.init();
        this.setTimeCapsule(newTimeCapsule);
        if (externalTimeCapsuleRef) {
            externalTimeCapsuleRef.current = this.timeCapsule;
        }

        if (!this.commandCentre) {
            // == Init Command Centre ==
            const newCommandCentre = new CommandCentre(this.paths.urlPrefix, this.timeCapsuleRef, {
                onCootInitialized: () => {
                    this.dispatch(setCootInitialized(true));
                },
                // Only for the long job notification, which shows a task's progress instead while one
                // reports it: a batch of a thousand ligands would otherwise toggle these 8000 times.
                onCommandExit: () => {
                    if (!this.store.getState().generalStates.jobProgress) this.dispatch(toggleCootCommandExit());
                },
                onCommandStart: () => {
                    if (!this.store.getState().generalStates.jobProgress) this.dispatch(toggleCootCommandStart());
                },
            });
            // Only when it changes: called twice per command, and each dispatch notifies every subscriber.
            // Kept on while a task shows its progress: its worker queue empties for a moment between
            // messages, and each of those would restart the spinner's delay (a blinking spinner).
            newCommandCentre.onActiveMessagesChanged = newActiveMessages => {
                const busy = newActiveMessages.length !== 0 || !!this.store.getState().generalStates.jobProgress;
                if (this.store.getState().globalUI.busy !== busy) this.dispatch(setBusy(busy));
            };
            this.setCommandCentre(newCommandCentre);
            if (externalCommandCentreRef) {
                externalCommandCentreRef.current = this.commandCentre;
            }

            await newCommandCentre.init();
        }

        this.workerCommand.set_max_number_of_simple_mesh_vertices(10000000);
        this.storeSyncsUnsubscribe?.();
        this.storeSyncsUnsubscribe = startStoreSyncs(this);
        this._mapDisplay?.stop();
        this._mapDisplay = new MapDisplayDriver(this);
        this._mapDisplay.start();
        this.dispatch(setGlobalInstanceReady(true));
        this.ready = true;
        await Promise.all(this.readyCallbacks.map(callback => callback()));
        this.readyCallbacks = [];
    }

    /**
     * Tear the instance down: unsubscribe from preferences and close the command
     * centre, clearing the attached time capsule and video recorder.
     *
     * **Internal use only.** Called by the application shell when the instance is no
     * longer needed (e.g. on unmount).
     * @private
     */
    public cleanup(): void {
        if (this.preferencesUnsubscribe) {
            this.preferencesUnsubscribe();
            this.preferencesUnsubscribe = null;
        }
        this.storeSyncsUnsubscribe?.();
        this.storeSyncsUnsubscribe = null;
        this._mapDisplay?.stop();
        this._mapDisplay = null;
        // Their workers and listeners end with the instance
        this._plugins.removeAll();
        // Its steps are kept in the wasm heap, which outlives the instance
        this.structureHistory.clear();
        this.reflections.clear();
        if (this._commandCentre) {
            this.commandCentre.close();
            this._commandCentre = undefined;
            this.timeCapsule = undefined;
            this.videoRecorder = undefined;
        }
    }
}
