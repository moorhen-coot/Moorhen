import {
    addAnnotations,
    addCustomRepresentation,
    addObject,
    addUserScene,
    addUserSnapshot,
    addVectors,
    applySceneSettingsSnapshot,
    closeSnackbarByTag,
    emptyAnnotations,
    emptyObjects,
    emptyVectors,
    enqueueSnackbar,
    removeCustomRepresentation,
    removeUserScene,
    renameUserScene,
    saveSceneSettings,
    setOrigin,
    setQuat,
    setSceneChanging,
    setSelectedScene,
    setSelectedThreeDObject,
    setUserSceneState,
    setZoom,
} from "../store";
import type { RootState } from "../store";
import { setRequestDrawScene } from "../store/glRefSlice";
import { replaceMapRepresentationsOfMaps } from "../store/mapRepresentationsSlice";
import { setMoleculesVisible } from "../store/moleculesSlice";
import {
    type SceneSettingsSnapshot,
    getPerSceneSettings,
    getSceneSettingsSnapshot,
    isSamePerSceneSettings,
    isSameSceneSettingValue,
} from "../store/sceneSettingsSlice";
import {
    type MoleculeDefaults,
    type SceneContent,
    type SceneSections,
    USER_SCENE_FORMAT_VERSION,
    type UserSceneFileEntry,
    type UserSceneState,
    drawnJson,
    drawnKey,
    drawnShapeKey,
    emptyContent,
    fromFileEntry,
    ownOpacity,
    readSceneList,
    toFileEntry,
} from "../store/userSceneFormat";
import {
    BUILT_IN_SCENE_IDS,
    type BuiltInSceneId,
    MOVIE_SCENE_ID,
    MOVIE_SCENE_NAME,
    type UserScene,
    builtInSceneDefaults,
    isBuiltInScene,
    sceneShown,
    setSceneContent,
} from "../store/userScenesSlice";
import { ColourRule, type ColourRuleData } from "../utils/MoorhenColourRule";
import type { MoorhenMap } from "../utils/MoorhenMap";
import type { MoorhenMolecule } from "../utils/MoorhenMolecule";
import type { MoleculeRepresentation } from "../utils/Representation/MoorhenMoleculeRepresentation";
import type { RepresentationBackup } from "../utils/Representation/RepresentationBuilder";
import { drawSameMaps, sceneDefaultMapRecords, sceneDefaultMapVisible } from "../utils/Representation/defaultMapRepresentation";
import { dropStrayDisplayBuffers } from "../utils/Representation/displayBufferOwners";
import { drawDefaultRepresentation } from "../utils/Representation/defaultRepresentation";
import { type MapRepresentationData, mapDrawnKey } from "../utils/Representation/mapRepresentationData";
import { isTransient } from "../utils/tags";
// Type only: MoorhenInstance imports this module, a value import would be undefined while it loads
import type { MoorhenInstance } from "./MoorhenInstance";
import { hiddenBySceneSnackbar } from "./mapDisplayRecords";

const isSnapshot = (sceneId: string) => sceneId.startsWith("snapshot-");

/**
 * Whether a scene shows only what it was made with: a snapshot, and the movie stage (keyframes are snapshots). A
 * molecule or map loaded since is hidden there, not drawn in the scene's default style as a scene draws it.
 */
const showsOnlyWhatItSaw = (sceneId: string) => isSnapshot(sceneId) || sceneId === MOVIE_SCENE_ID;

/** An object with fields (not null, not an array): what a scene and its sections are */
const isPlainObject = (value: unknown): value is Record<string, unknown> =>
    typeof value === "object" && value !== null && !Array.isArray(value);

/** Tag of the "snapshot loaded" message, which stays until the next scene switch */
const SNAPSHOT_LOADED_SNACKBAR_TAG = "user-scene-snapshot-loaded";

/** Next free number for ids like "custom-N" or "snapshot-N" (highest existing + 1, so ids never collide) */
const nextNumber = (scenes: UserScene[], prefix: string) =>
    Math.max(0, ...scenes.filter(scene => scene.id.startsWith(prefix)).map(scene => parseInt(scene.id.slice(prefix.length)))) + 1;

/** `name`, or `name (2)`, `name (3)`... if it is already used, so entries in the scene menu can be told apart */
const uniqueName = (scenes: UserScene[], name: string) => {
    const names = new Set(scenes.map(scene => scene.name));
    let candidate = name;
    for (let n = 2; names.has(candidate); n++) candidate = `${name} (${n})`;
    return candidate;
};

const findScene = (state: RootState, sceneId: string): UserScene | undefined =>
    [...state.userScenes.scenes, ...state.userScenes.snapshots].find(scene => scene.id === sceneId);

/** `content` with other scene settings and, if given, other representations */
const replaceContent = (
    content: SceneContent,
    sceneSettings: SceneSettingsSnapshot,
    representations?: {
        representations: SceneSections["representations"];
        molecules: SceneContent["objects"]["molecules"];
        /** The molecules' default colour rules go with the representations that use them */
        moleculeDefaults: MoleculeDefaults | undefined;
        /** The maps' representations, when they are replaced too */
        maps?: { records: SceneSections["maps"]; names: SceneContent["objects"]["maps"] };
    }
): SceneContent => ({
    ...content,
    objects: representations
        ? { ...content.objects, molecules: representations.molecules, ...(representations.maps && { maps: representations.maps.names }) }
        : content.objects,
    sections: {
        ...content.sections,
        sceneSettings,
        ...(representations && { representations: representations.representations, moleculeDefaults: representations.moleculeDefaults }),
        ...(representations?.maps && { maps: representations.maps.records }),
    },
});

const colourRulesData = (molecule: MoorhenMolecule): ColourRuleData[] | null =>
    molecule.defaultColourRules?.map(rule => rule.objectify()) ?? null;

/**
 * Scene presets: named sets of representations the user can switch between.
 *
 * Snapshots are scenes that also restore the camera (origin, zoom, rotation) and are immutable:
 * changes made while a snapshot is shown are not saved when leaving it, and selecting the shown
 * snapshot again re-applies it.
 *
 * Switching scene saves the current custom representations of every molecule, deletes them,
 * then restores the representations saved for the new scene. A scene visited for the first
 * time starts as a copy of the current one. Molecules a scene has not seen are drawn in its
 * default style, a scene setting (`defaultRepresentationStyle`: bonds in "Model Building"), and maps
 * in its default for new maps. A snapshot, and the movie stage, show only what they were made with:
 * molecules and maps loaded since are hidden there.
 * Access it through `moorhenInstance.userScene`.
 *
 * The scenes and snapshots, with what each shows (`content`), the selected scene and whether a
 * switch is running live in the `userScenes` store slice.
 */
export class MoorhenUserSceneManager {
    private instance: MoorhenInstance;
    // The built-in scene Moorhen opens on, and whether start-up has shown it already
    private _startupScene: BuiltInSceneId = "General";
    private hasStarted: boolean = false;
    /**
     * Built-in scenes not shown since they were set from their saved settings (start-up, a
     * preferences import, a session without them): their first visit takes the background colour
     * of the scene shown, unless the user saved one for them (see firstVisitContent). The scene
     * shown is never one of them: it leaves the set when it is left (see changeScene)
     */
    private notShownYet = new Set<string>(BUILT_IN_SCENE_IDS);
    // Not read from the store: two calls in the same tick must already see each other
    private isChanging: boolean = false;
    /** Representations already reported as drawn but in no card (reportUnlistedRepresentations) */
    private reportedUnlisted = new WeakSet<MoleculeRepresentation>();
    // hasUnsavedChanges runs in selectors, so on every dispatch: recompute only when its inputs change
    private unsavedChangesCache = new Map<string, { inputs: unknown[]; result: boolean }>();

    constructor(instance: MoorhenInstance) {
        this.instance = instance;
    }

    /** The available scenes, in menu order */
    public get list(): UserScene[] {
        return this.instance.store.getState().userScenes.scenes;
    }

    /** The available snapshots, in menu order */
    public get snapshots(): UserScene[] {
        return this.instance.store.getState().userScenes.snapshots;
    }

    /** The id of the scene or snapshot currently shown */
    public get selected(): string {
        return this.instance.store.getState().userScenes.selectedScene;
    }

    /** Whether a scene switch is in progress (switching again is ignored until it ends) */
    public get isBusy(): boolean {
        return this.isChanging;
    }

    /** The built-in scene Moorhen opens on: "General" (the default) or "Model Building" */
    public get startupScene(): BuiltInSceneId {
        return this._startupScene;
    }

    /**
     * Choose the built-in scene Moorhen opens on, e.g. "Model Building" for a host app made for
     * model building. Before start-up it is the scene Moorhen opens on; once Moorhen has started
     * it is shown now (the web component's `startup-scene` attribute sets it before start-up).
     * @param sceneId - "General" or "Model Building".
     * @returns False if the scene is not a built-in one, or (once started) if the switch is refused
     * (a switch running, or a movie playing).
     * @example
     * await moorhenInstance.userScene.setStartupScene("Model Building");
     */
    public async setStartupScene(sceneId: "General" | "Model Building"): Promise<boolean> {
        if (!isBuiltInScene(sceneId)) {
            console.warn(`setStartupScene: "${sceneId}" is not a built-in scene (${BUILT_IN_SCENE_IDS.join(", ")})`);
            return false;
        }
        this._startupScene = sceneId;
        return this.hasStarted ? this.selected === sceneId || this.select(sceneId) : true;
    }

    /**
     * Show the start-up scene. Preferences must be restored first, so built-in scenes have their
     * saved settings.
     *
     * **Internal use only.** Called once by MoorhenContainer when Moorhen starts.
     * @private
     * @param sceneId - The start-up scene the container was given, if any (else the one set by API).
     */
    public async showStartupScene(sceneId?: "General" | "Model Building"): Promise<void> {
        if (sceneId !== undefined) await this.setStartupScene(sceneId);
        this.hasStarted = true;
        if (this.selected !== this._startupScene) await this.select(this._startupScene);
    }

    /** Resolve once no scene switch is running (e.g. before loading a session, which deletes every molecule) */
    public async waitUntilIdle(): Promise<void> {
        while (this.isChanging) {
            await new Promise(resolve => setTimeout(resolve, 100));
        }
    }

    /**
     * Run a task during which no scene may change (a session load, which deletes every molecule):
     * waits for a running switch first, then refuses switches until the task ends.
     *
     * **Internal use only.** Called by the session loader.
     * @private
     */
    public async whileLocked<T>(task: () => Promise<T>): Promise<T> {
        await this.waitUntilIdle();
        this.setChanging(true);
        try {
            return await task();
        } finally {
            this.setChanging(false);
        }
    }

    /**
     * Start the built-in scenes from their saved settings (user preferences), keeping their
     * representations, and show them if a built-in scene is selected.
     *
     * **Internal use only.** Called after preferences are restored: at start-up and after an import.
     * @private
     */
    public applySavedScenes(): void {
        const { savedSceneSettings } = this.instance.store.getState().userScenes;
        for (const sceneId of BUILT_IN_SCENE_IDS) {
            const content = this.contentOf(sceneId) ?? emptyContent(savedSceneSettings[sceneId]);
            this.setContent(sceneId, replaceContent(content, savedSceneSettings[sceneId]));
            if (sceneId !== this.selected) this.notShownYet.add(sceneId);
        }
        if (isBuiltInScene(this.selected)) this.applySceneSettings(this.contentOf(this.selected));
    }

    /**
     * Save the current settings of a built-in scene as user preferences, used the next time Moorhen
     * starts. What is shown does not change.
     * @param sceneId - "General" or "Model Building".
     * @returns True if the scene was saved, false if it is not built-in.
     * @example
     * moorhenInstance.userScene.saveScene("Model Building");
     */
    public saveScene(sceneId: string): boolean {
        if (!isBuiltInScene(sceneId)) return false;
        const settings = getPerSceneSettings(this.sceneSettingsOf(sceneId), builtInSceneDefaults(sceneId));
        this.instance.dispatch(saveSceneSettings({ sceneId, settings }));
        return true;
    }

    /**
     * Whether the current settings of a built-in scene differ from its saved ones. False for other scenes.
     * @param sceneId - The id of the scene.
     * @param state - The store state to read (the current one by default), e.g. in a `useSelector` selector.
     */
    public hasUnsavedChanges(sceneId: string, state: RootState = this.instance.store.getState()): boolean {
        if (!isBuiltInScene(sceneId)) return false;
        const saved = state.userScenes.savedSceneSettings[sceneId];
        const inputs = [state.userScenes.selectedScene === sceneId ? state.sceneSettings : findScene(state, sceneId)?.content, saved];
        const cached = this.unsavedChangesCache.get(sceneId);
        if (cached && cached.inputs.every((input, i) => input === inputs[i])) return cached.result;
        const result = !isSamePerSceneSettings(
            getPerSceneSettings(this.sceneSettingsOf(sceneId, state), builtInSceneDefaults(sceneId)),
            saved
        );
        this.unsavedChangesCache.set(sceneId, { inputs, result });
        return result;
    }

    /**
     * All the scenes and snapshots, to save in a session file. The shown scene is recorded first,
     * since a scene is otherwise only recorded when leaving it.
     */
    public exportState(): UserSceneState {
        // Mid-switch, what is shown is half built: keep the last recorded version instead
        if (!this.isChanging) this.recordScene(this.selected);
        return {
            formatVersion: USER_SCENE_FORMAT_VERSION,
            selectedScene: this.selected,
            scenes: this.list.map(toFileEntry),
            snapshots: this.snapshots.map(toFileEntry),
        };
    }

    /**
     * Replace all the scenes and snapshots with the ones from a session file, and show the selected
     * one as it was recorded. The session loader has already put the molecules and their shown
     * representations on screen; showing the scene keeps those (identical ones are reused), adds the
     * hidden ones (the session's own list has shown ones only) and applies its settings. A selected
     * snapshot is not shown again, only its settings applied: changes made while it was shown are
     * in the session, not in the snapshot. Malformed entries are dropped.
     *
     * **Internal use only.** Called by the session loader.
     * @private
     */
    public async importState(state: UserSceneState): Promise<void> {
        // Built-in scenes are always available, in their usual place if the file lost them, and
        // start from their saved settings if the file has none
        const fromFile = readSceneList(state.scenes, id => !isSnapshot(id));
        const withContent = new Set(fromFile.filter(scene => scene.content).map(scene => scene.id));
        const scenes = fromFile
            .map(scene => (isBuiltInScene(scene.id) && !scene.content ? this.savedBuiltInScene(scene.id, scene.name) : scene))
            // The movie scene has one name (a session saved when it was named after its movie: "Movie: Tour")
            .map(scene => (scene.id === MOVIE_SCENE_ID && scene.name !== MOVIE_SCENE_NAME ? { ...scene, name: MOVIE_SCENE_NAME } : scene));
        const missingBuiltIns = BUILT_IN_SCENE_IDS.filter(sceneId => !scenes.some(scene => scene.id === sceneId));
        scenes.unshift(...missingBuiltIns.map(sceneId => this.savedBuiltInScene(sceneId)));
        const snapshots = readSceneList(state.snapshots, isSnapshot);
        const isListed = [...scenes, ...snapshots].some(scene => scene.id === state.selectedScene);
        const selectedScene = isListed ? state.selectedScene : "General";

        this.instance.dispatch(setUserSceneState({ scenes, snapshots, selectedScene }));
        // Built-in scenes the file had no content for start from their saved settings
        this.notShownYet = new Set(BUILT_IN_SCENE_IDS.filter(sceneId => sceneId !== selectedScene && !withContent.has(sceneId)));
        const content = this.contentOf(selectedScene);
        if (!content) return;
        // A scene recorded with its representations is shown whole; an older one only has settings.
        // Not a snapshot: saving does not record it again (it is immutable), so what was on screen
        // when the session was saved is what the loader restored, not what the snapshot holds
        if (content.sections.representations && !isSnapshot(selectedScene)) await this.showScene(selectedScene, content);
        else this.applySceneSettings(content);
    }

    /**
     * Start from the built-in scenes after loading a session saved without scenes: what the session
     * shows becomes the "General" scene (its own view settings are kept, not the General preset).
     *
     * **Internal use only.** Called by the session loader.
     * @private
     */
    public resetForLegacySession(): void {
        this.instance.dispatch(
            setUserSceneState({
                scenes: BUILT_IN_SCENE_IDS.map(sceneId => this.savedBuiltInScene(sceneId)),
                snapshots: [],
                selectedScene: "General",
            })
        );
        this.notShownYet = new Set(BUILT_IN_SCENE_IDS.filter(sceneId => sceneId !== "General"));
    }

    /**
     * Switch to another scene.
     * @param sceneId - The id of the scene or snapshot to show.
     * @param saveCurrentScene - Save the current representations as the scene being left (default true).
     * Snapshots are never saved.
     * @returns True if the switch ran, false if it was ignored (same scene, a switch already running,
     * or a movie playing).
     * @example
     * await moorhenInstance.userScene.select("Model Building");
     */
    public async select(sceneId: string, saveCurrentScene: boolean = true): Promise<boolean> {
        // Selecting the shown snapshot again re-applies it, undoing any change made since
        if ((sceneId === this.selected && !isSnapshot(sceneId)) || !this.canChange) return false;
        this.instance.dispatch(closeSnackbarByTag({ tag: SNAPSHOT_LOADED_SNACKBAR_TAG }));
        await this.runSwitch(async () => {
            try {
                await this.changeScene(sceneId, saveCurrentScene);
            } finally {
                this.instance.dispatch(setSelectedScene(sceneId));
            }
        });
        if (isSnapshot(sceneId)) {
            this.instance.dispatch(
                enqueueSnackbar({
                    message: `${this.nameOf(sceneId)} Loaded
                    Snapshots are immutable: representation changes made while it is shown are not saved unless you create a new scene or a new snapshot`,
                    variant: "info",
                    // Stays while the snapshot is shown: closed by the user or by the next switch
                    autoHide: false,
                    tag: SNAPSHOT_LOADED_SNACKBAR_TAG,
                })
            );
        }
        this.recordInHistory();
        return true;
    }

    /**
     * Add a custom scene and switch to it. It starts as a copy of the current scene.
     * @param name - Display name (defaults to "Custom N"), numbered "Name (2)"... if already used.
     * @returns The id of the new scene, or null if it could not be shown (a switch running or a
     * movie playing): the scene is then not added.
     */
    public async create(name?: string): Promise<string | null> {
        const customNumber = nextNumber(this.list, "custom-");
        return this.addAndSelect(`custom-${customNumber}`, name ?? `Custom ${customNumber}`);
    }

    /**
     * Add the scene a movie plays in and switch to it. Like a custom scene it starts as a copy of
     * the current one. There is only one (id "movie"): if it already exists it is shown, unchanged. It
     * cannot be deleted while the movie has keyframes.
     *
     * **Internal use only.** Called by the movie manager when the movie stage is gone to before the movie has a
     * keyframe (`MovieManager.goToStage`); with keyframes, the movie scene is created with the first one shown
     * (`showMovieStage`). It is also how a session saved before keyframes held looks came by its movie scene.
     * @private
     * @param name - Display name, numbered "Name (2)"... if already used.
     * @returns The id of the new scene, or null if it could not be shown (the scene is then not added).
     */
    public async createMovieScene(name: string): Promise<string | null> {
        if (!this.find(MOVIE_SCENE_ID)) return this.addAndSelect(MOVIE_SCENE_ID, name);
        return this.selected === MOVIE_SCENE_ID || (await this.select(MOVIE_SCENE_ID)) ? MOVIE_SCENE_ID : null;
    }

    /**
     * Show the movie scene with this content: one keyframe's look, alone, when a keyframe is shown, or the stage
     * the movie plays on (utils/movieCompile.ts) when it is played or exported. Created if the session has none.
     * What is drawn already is kept, as on any switch, so only what the content lacks is built and what it does
     * not have is removed.
     *
     * **Internal use only.** Called by the movie manager (`moorhenInstance.movie`) to show a keyframe, and before the movie plays or is exported.
     * @private
     * @param content - A keyframe's look (`lookAt`), or the stage as it is at a keyframe (`stageAt`).
     * @param name - Display name of the movie scene, if it has to be created.
     * @returns False if it could not be shown (a switch running or a movie playing).
     */
    public async showMovieStage(content: SceneContent, name: string): Promise<boolean> {
        if (!this.canChange) return false;
        if (!this.find(MOVIE_SCENE_ID)) {
            this.instance.dispatch(addUserScene({ id: MOVIE_SCENE_ID, name: uniqueName(this.allScenes, name), content }));
            if (await this.select(MOVIE_SCENE_ID)) return true;
            this.instance.dispatch(removeUserScene(MOVIE_SCENE_ID));
            return false;
        }
        if (this.selected === MOVIE_SCENE_ID) {
            await this.replaceScene(MOVIE_SCENE_ID, content, true);
            return true;
        }
        this.setContent(MOVIE_SCENE_ID, content);
        return this.select(MOVIE_SCENE_ID);
    }

    /**
     * What the movie scene shows (as on screen now if it is the scene shown), or undefined if the
     * session has none.
     *
     * **Internal use only.** A movie whose keyframes are views only takes it as the look of its first
     * keyframe (`MovieManager.adoptSceneAsLook`).
     * @private
     */
    public movieSceneContent(): SceneContent | undefined {
        return this.find(MOVIE_SCENE_ID) ? this.workingContent(MOVIE_SCENE_ID) : undefined;
    }

    /**
     * What is shown now, as a scene's content, without a camera: what a movie keyframe keeps as its look.
     *
     * **Internal use only.** Called by the movie manager when a keyframe is added or updated from the screen.
     * @private
     */
    public shownContent(): SceneContent {
        return this.capture();
    }

    /**
     * Whether what is shown is this stage: the movie scene, with every one of the stage's
     * representations drawn as the stage has it (apart from how faded). False after the user
     * changed or removed one, or left the scene: the stage is then shown again.
     *
     * **Internal use only.**
     * @private
     * @param exactly - And nothing else: no other representation of a molecule or of a map, and each shown or
     *     hidden as the content has it. For a keyframe's look, which is shown alone; the stage of a movie may
     *     have more on screen than it asks for.
     */
    public isMovieStageShown(stage: SceneContent, exactly: boolean = false): boolean {
        if (this.selected !== MOVIE_SCENE_ID || this.isChanging) return false;
        const rules = new Map<string, ColourRuleData[] | null>();
        const shown = new Map<string, string>();
        const visible = new Map<string, boolean>();
        for (const molecule of this.instance.getMoleculeList()) {
            const shownRules = colourRulesData(molecule);
            // Coot's own colours, or a molecule the stage does not mention: whatever the molecule has
            const stageRules = stage.sections.moleculeDefaults?.[molecule.uniqueId]?.colourRules ?? shownRules;
            // Default colours other than the stage's: what uses them is drawn in the wrong ones
            if (drawnJson(stageRules) !== drawnJson(shownRules)) return false;
            rules.set(molecule.uniqueId, stageRules);
            for (const representation of this.instance.representation.getList(molecule.uniqueId)) {
                shown.set(representation.uniqueId, drawnKey(molecule.uniqueId, representation.backup(), stageRules));
                visible.set(representation.uniqueId, representation.visible);
            }
        }
        const wanted = stage.sections.representations.filter(({ moleculeUniqueId }) => rules.has(moleculeUniqueId));
        const representationsShown = wanted.every(
            ({ moleculeUniqueId, params }) => shown.get(params.uniqueId) === drawnKey(moleculeUniqueId, params, rules.get(moleculeUniqueId))
        );
        if (!representationsShown) return false;
        if (
            exactly &&
            (shown.size !== wanted.length || wanted.some(({ params }) => visible.get(params.uniqueId) !== (params.visible ?? true)))
        ) {
            return false;
        }
        // The stage's map representations, of the maps loaded: drawing what the stage has them draw. Whether a 2D
        // slice is shown changes from keyframe to keyframe, and how faded the others are: neither is the stage's.
        const mapRecords = this.instance.store.getState().mapRepresentations.representations;
        const loadedMaps = new Set(this.instance.getMapList().map(map => map.uniqueId));
        const wantedMaps = (stage.sections.maps ?? []).filter(record => loadedMaps.has(record.mapUid));
        // A look saved before maps were in scenes says nothing about them: whatever is drawn is its maps
        if (
            exactly &&
            stage.sections.maps &&
            Object.values(mapRecords).filter(record => loadedMaps.has(record.mapUid)).length !== wantedMaps.length
        ) {
            return false;
        }
        return wantedMaps.every(record => {
            const drawn = mapRecords[record.id];
            return !!drawn && mapDrawnKey(drawn) === mapDrawnKey(record) && (record.style === "slice" || drawn.visible === record.visible);
        });
    }

    /**
     * Put a movie keyframe's look on the stage that is shown: how faded each representation is,
     * and what a movie cannot interpolate - the look's modes and settings, its maps, vectors,
     * annotations and 3D objects. Nothing is built, so this is immediate; what is already as the
     * look has it is left alone.
     *
     * Not refused while a movie plays: it is how the player cuts to a keyframe's look when the
     * keyframe is reached. It does not change which scene is selected.
     *
     * **Internal use only.**
     * @private
     * @param look - The look in force at the keyframe, as the movie's compile gives it (the stage's map
     *     representations as faded as the keyframe has them), or null to leave settings and lists as they are.
     * @param fades - How solid each molecule representation is, by id. One not mentioned is left as it is.
     */
    public applyMovieLook(look: SceneContent | null, fades: Record<string, number> = {}): void {
        for (const molecule of this.instance.getMoleculeList()) {
            for (const representation of this.instance.representation.getList(molecule.uniqueId)) {
                const fade = fades[representation.uniqueId];
                // One request for a draw below, not one per representation
                if (fade !== undefined) representation.setFade(fade, false);
            }
        }
        if (look) {
            this.applySceneSettings(look);
            this.showAnnotations(look);
            this.showMaps(look);
        }
        this.instance.dispatch(setRequestDrawScene(true));
    }

    /**
     * Snapshot what is shown now: representations, scene settings and camera. The snapshot is
     * added to the snapshot list; the current scene stays selected.
     * @param name - Display name (defaults to "Snapshot N"), numbered "Name (2)"... if already used.
     * @returns The id of the new snapshot, or null while a scene switch is running.
     * @example
     * const id = moorhenInstance.userScene.takeSnapshot("Active site");
     * await moorhenInstance.userScene.select(id);
     */
    public takeSnapshot(name?: string): string | null {
        if (this.isChanging) return null;
        const snapshotNumber = nextNumber(this.snapshots, "snapshot-");
        const id = `snapshot-${snapshotNumber}`;
        const { sceneSettings, glRef } = this.instance.store.getState();
        this.instance.dispatch(
            addUserSnapshot({
                id,
                name: uniqueName(this.allScenes, name ?? `Snapshot ${snapshotNumber}`),
                content: {
                    ...this.capture(),
                    camera: { origin: [...sceneSettings.origin], zoom: sceneSettings.zoom, quat: [...glRef.quat] },
                },
            })
        );
        this.recordInHistory();
        return id;
    }

    /**
     * Give a scene the parameters of another scene or snapshot: its scene settings (lighting,
     * background, effects, fog and clipping...) and, optionally, its representations. The camera is
     * never copied. Snapshots cannot be changed. The scene is rebuilt now if it is shown, otherwise
     * the copy is used on its next visit. A built-in scene's saved preferences are not changed.
     * @param targetId - The scene that changes.
     * @param sourceId - The scene or snapshot to copy from.
     * @param withRepresentations - Also replace the scene's representations with copies of the source's
     * (a movie's fades on the replaced ones stop working).
     * @returns True if the scene changed, false if one of them does not exist, the target is a
     * snapshot or the source itself, a switch is running or a movie is playing.
     * @example
     * await moorhenInstance.userScene.copyFrom("movie", "General");
     */
    public async copyFrom(targetId: string, sourceId: string, withRepresentations: boolean = false): Promise<boolean> {
        if (!this.canChange || isSnapshot(targetId) || targetId === sourceId || !this.find(targetId) || !this.find(sourceId)) return false;
        const source = this.workingContent(sourceId);
        const representations = withRepresentations
            ? {
                  representations: source.sections.representations,
                  molecules: source.objects.molecules,
                  moleculeDefaults: source.sections.moleculeDefaults,
                  // Map representations are representations too (a source saved before maps were in scenes has none)
                  maps: source.sections.maps ? { records: source.sections.maps, names: source.objects.maps ?? {} } : undefined,
              }
            : undefined;
        const content = replaceContent(this.workingContent(targetId), source.sections.sceneSettings, representations);
        await this.replaceScene(targetId, content, withRepresentations);
        return true;
    }

    /**
     * Reset a scene's settings to its defaults (a built-in scene's original settings, the default
     * settings for other scenes) or, for a built-in scene, to its saved ones; optionally also give
     * every molecule the scene's default representations (bonds for "Model Building", ribbons and
     * ligands otherwise) and every map its default one (the scene's choice for crystallographic maps
     * and for EM maps). The settings saved as preferences and the camera are
     * not changed. Applied now if the scene is shown, otherwise on its next visit.
     * @param sceneId - The id of the scene.
     * @param to - "default" (the default) or "saved".
     * @param withRepresentations - Also reset the representations.
     * @returns True if the scene was reset, false for a snapshot, a missing scene, "saved" on a scene
     * that is not built-in, a switch running or a movie playing.
     * @example
     * await moorhenInstance.userScene.reset("Model Building", "saved", true);
     */
    public async reset(sceneId: string, to: "default" | "saved" = "default", withRepresentations: boolean = false): Promise<boolean> {
        if (!this.canChange || isSnapshot(sceneId) || !this.find(sceneId)) return false;
        let sceneSettings: SceneSettingsSnapshot = {};
        if (isBuiltInScene(sceneId)) {
            sceneSettings =
                to === "saved" ? this.instance.store.getState().userScenes.savedSceneSettings[sceneId] : builtInSceneDefaults(sceneId);
        } else if (to === "saved") {
            return false;
        }
        const working = this.workingContent(sceneId);
        // Default representations, keeping each molecule's colour rules: there is no fixed default to
        // go back to (Coot's chain colours, or what the molecule was loaded with: pLDDT, a fragment
        // colour...). The colour rules card changes them.
        // No map seen: each gets the scene's default representation again, from how it is shown (its colours stay)
        const representations = withRepresentations
            ? {
                  representations: [],
                  molecules: {},
                  moleculeDefaults: working.sections.moleculeDefaults,
                  maps: { records: [], names: {} },
              }
            : undefined;
        await this.replaceScene(sceneId, replaceContent(working, sceneSettings, representations), withRepresentations);
        return true;
    }

    /**
     * Delete a custom scene or a snapshot, with its saved representations. Deleting the current
     * one switches back to "General" first. Built-in scenes, and the movie scene while the movie has
     * keyframes, cannot be deleted.
     * @param sceneId - The id of the scene or snapshot to delete.
     * @returns True if the scene was deleted.
     */
    public async delete(sceneId: string): Promise<boolean> {
        if (!this.canChange || isBuiltInScene(sceneId)) return false;
        const hasKeyframes = this.instance.store.getState().movie.document.path.keyframes.length > 0;
        // The movie scene holds the look of the movie's keyframes
        if (sceneId === MOVIE_SCENE_ID && hasKeyframes) return false;
        // Leaving the deleted scene must not save it again
        if (this.selected === sceneId) await this.select("General", false);
        this.instance.dispatch(removeUserScene(sceneId));
        this.recordInHistory();
        return true;
    }

    /**
     * Change the display name of a scene or snapshot.
     * @param sceneId - The id of the scene or snapshot to rename.
     * @param name - The new display name.
     */
    public rename(sceneId: string, name: string): void {
        this.instance.dispatch(renameUserScene({ id: sceneId, name }));
        this.recordInHistory();
    }

    /**
     * Everything a scene shows, as session files save it: its settings (lighting, background, fog and
     * clipping, perspective, effects...), representations, maps, vectors, shapes and annotations, each in a
     * section of {@link UserSceneFileEntry}.
     *
     * For the shown scene, what is on screen now, with the camera: `camera.origin` is the view centre negated
     * (as the store and session files hold it), `zoom` and `quat` the zoom and rotation. Another scene is given
     * as it is kept, without a camera: only snapshots keep one.
     *
     * A host saves it, and gives it back to {@link setScene}.
     * @param sceneId - The id of the scene or snapshot; the shown one by default.
     * @returns A copy of the scene, or null if there is no such scene.
     * @example
     * const view = moorhenInstance.userScene.getScene();
     * localStorage.setItem("view", JSON.stringify(view));
     */
    public getScene(sceneId: string = this.selected): UserSceneFileEntry | null {
        const scene = this.find(sceneId);
        if (!scene) return null;
        // Mid-switch, what is shown is half built: the scene as last recorded instead
        const shownNow = sceneId === this.selected && !this.isChanging;
        const content = shownNow ? this.capture() : this.workingContent(sceneId);
        if (shownNow) {
            const { sceneSettings, glRef } = this.instance.store.getState();
            content.camera = { origin: [...sceneSettings.origin], zoom: sceneSettings.zoom, quat: [...glRef.quat] };
        }
        return structuredClone(toFileEntry({ ...scene, content }));
    }

    /**
     * Give a scene what another one, or {@link getScene}, holds: each section given replaces the scene's,
     * and a section that is not given is kept. So the view alone is set with `{ camera, sections: { sceneSettings } }`,
     * and a whole scene with what `getScene` returned. Sections are as session files save them; malformed entries
     * are dropped. `sceneSettings` is the whole settings section: a setting it does not name takes its default.
     *
     * The camera is applied if the scene is shown, and not kept with the scene (only snapshots keep one). The scene
     * is shown again at once if it is shown, else on its next visit. The `id` and `name` of the given scene are
     * ignored: the scene keeps its own. A built-in scene's saved preferences are not changed.
     * @param scene - The sections, objects and camera to give the scene.
     * @param sceneId - The id of the scene to change; the shown one by default. Snapshots cannot be changed.
     * @returns True if the scene changed, false if there is no such scene, it is a snapshot, a switch is running
     * or a movie is playing.
     * @example
     * // The view CCP4 Cloud saved, back on screen
     * await moorhenInstance.userScene.setScene(JSON.parse(localStorage.getItem("view")));
     */
    public async setScene(scene: Partial<UserSceneFileEntry>, sceneId: string = this.selected): Promise<boolean> {
        if (!this.canChange || isSnapshot(sceneId) || !this.find(sceneId)) return false;
        const given = isPlainObject(scene) ? scene : {};
        const givenSections = isPlainObject(given.sections) ? given.sections : {};
        // Read as a scene from a session file: what is malformed is dropped
        const read = fromFileEntry({
            id: sceneId,
            name: "",
            objects: given.objects,
            sections: givenSections,
            camera: given.camera,
        }).content;
        const content = structuredClone(this.workingContent(sceneId));
        delete content.camera;
        for (const section of Object.keys(givenSections)) content.sections[section] = read.sections[section];
        if (isPlainObject(given.objects?.molecules)) content.objects.molecules = read.objects.molecules;
        if (isPlainObject(given.objects?.maps) && read.objects.maps) content.objects.maps = read.objects.maps;
        if (given.camera !== undefined && !read.camera)
            console.warn("setScene: the camera is not { origin: [x, y, z], zoom, quat: [x, y, z, w] }, ignored");
        if (sceneId === this.selected && read.camera) {
            // Before the scene settings: automatic fog and clipping follow the zoom
            this.instance.dispatch(setOrigin([...read.camera.origin]));
            this.instance.dispatch(setZoom(read.camera.zoom));
            this.instance.dispatch(setQuat([...read.camera.quat]));
        }
        const rebuild = Object.keys(givenSections).some(section => section !== "sceneSettings") || given.objects !== undefined;
        await this.replaceScene(sceneId, content, rebuild);
        return true;
    }

    /**
     * Move the camera to a snapshot's view (centre, zoom and rotation) without showing the snapshot: the
     * scene shown stays as it is, with its representations and settings.
     * @param snapshotId - Id of the snapshot.
     * @returns False if there is no such snapshot, or while a scene switch runs or a movie plays (they hold
     * the camera).
     * @example
     * const id = moorhenInstance.userScene.takeSnapshot("Active site");
     * // ... later, from any scene
     * moorhenInstance.userScene.recallView(id);
     */
    public recallView(snapshotId: string): boolean {
        const camera = isSnapshot(snapshotId) ? this.contentOf(snapshotId)?.camera : undefined;
        if (!camera || !this.canChange) return false;
        this.moveCameraTo(camera);
        return true;
    }

    private moveCameraTo(camera: SceneContent["camera"]) {
        this.instance.dispatch(setOrigin([...camera.origin]));
        this.instance.dispatch(setZoom(camera.zoom));
        this.instance.dispatch(setQuat([...camera.quat]));
    }

    /** Neither a scene switch running nor a movie playing (the scene must not change under it) */
    private get canChange(): boolean {
        return !this.isChanging && !this.instance.store.getState().movie.isPlaying;
    }

    private get allScenes(): UserScene[] {
        return [...this.list, ...this.snapshots];
    }

    private find(sceneId: string): UserScene | undefined {
        return findScene(this.instance.store.getState(), sceneId);
    }

    private nameOf(sceneId: string): string {
        return this.find(sceneId)?.name ?? sceneId;
    }

    /** What a scene shows when selected (for the shown one, when last recorded); undefined if never shown */
    private contentOf(sceneId: string): SceneContent | undefined {
        return this.find(sceneId)?.content;
    }

    private setContent(sceneId: string, content: SceneContent) {
        this.instance.dispatch(setSceneContent({ id: sceneId, content }));
    }

    /** A built-in scene with no saved representations, from its saved settings */
    private savedBuiltInScene(sceneId: BuiltInSceneId, name: string = sceneId): UserScene {
        const { savedSceneSettings } = this.instance.store.getState().userScenes;
        return { id: sceneId, name, content: emptyContent(savedSceneSettings[sceneId]) };
    }

    /** Add a scene and switch to it, or leave the list unchanged if the switch is refused */
    private async addAndSelect(id: string, name: string): Promise<string | null> {
        if (!this.canChange) return null;
        this.instance.dispatch(addUserScene({ id, name: uniqueName(this.allScenes, name) }));
        if (await this.select(id)) return id;
        this.instance.dispatch(removeUserScene(id));
        return null;
    }

    private setChanging(value: boolean) {
        this.isChanging = value;
        this.instance.dispatch(setSceneChanging(value));
    }

    /**
     * Run a change of what is shown: other switches are refused until it ends. An error is logged
     * and reported to the user: what is shown may then be incomplete.
     */
    private async runSwitch(change: () => Promise<void>) {
        this.setChanging(true);
        try {
            await change();
        } catch (error) {
            console.error("Error changing scene:", error);
            this.instance.dispatch(
                enqueueSnackbar({
                    message:
                        "Something went wrong while changing scene: the view may be incomplete. " +
                        "Please report it at https://github.com/moorhen-coot/Moorhen/issues",
                    variant: "error",
                    autoHideDuration: 15000,
                })
            );
        } finally {
            try {
                this.dropStrayDisplayBuffers();
                this.reportUnlistedRepresentations();
            } finally {
                this.setChanging(false);
            }
        }
    }

    /**
     * After a change of what is shown, whether or not it went well: display buffers still in the renderer's list
     * that their owner has let go of (displayBufferOwners.ts) are taken off the screen, and reported. Each is the
     * trace of a bug somewhere else, and nothing else can remove one: a scene switch works from the listed
     * representations, so a mesh none of them holds stays through every scene.
     */
    private dropStrayDisplayBuffers() {
        const strays = dropStrayDisplayBuffers(this.instance.store);
        if (strays.length === 0) return;
        this.instance.dispatch(setRequestDrawScene(true));
        const count = strays.reduce((sum, stray) => sum + stray.buffers.length, 0);
        console.error(
            `Moorhen: ${count} display buffer${count === 1 ? " was" : "s were"} still drawn with nothing holding ` +
                `${count === 1 ? "it" : "them"} after showing "${this.nameOf(this.selected)}", and ${count === 1 ? "was" : "were"} removed. ` +
                "Please report it at https://github.com/moorhen-coot/Moorhen/issues",
            strays.map(({ owner, why, buffers }) => ({
                owner,
                why,
                buffers: buffers.length,
                shown: buffers.filter(buffer => buffer.visible).length,
                triangles: buffers.reduce((sum, buffer) => sum + Math.round((buffer.triangleIndexs?.[0]?.length ?? 0) / 3), 0),
            }))
        );
    }

    /**
     * After a change of what is shown: custom representations a molecule draws that the store does not list are
     * reported, once each. No card leads to one, and a scene neither records nor removes it: it stays through
     * every scene. Only reported: a host can create one on purpose (representation.create with
     * hideFromInterface), and for anything else it is the trace of a bug, to be found from the report.
     * Not the non-custom ones: they are listed only once their molecule's card has been shown.
     */
    private reportUnlistedRepresentations() {
        const listed = new Set<unknown>(this.instance.store.getState().molecules.customRepresentations);
        const unlisted = this.instance
            .getMoleculeList()
            .flatMap(molecule => molecule.representations)
            .filter(
                representation =>
                    representation.isCustom &&
                    representation.visible &&
                    representation.buffers?.length > 0 &&
                    !listed.has(representation) &&
                    !this.reportedUnlisted.has(representation)
            );
        if (unlisted.length === 0) return;
        unlisted.forEach(representation => this.reportedUnlisted.add(representation));
        console.warn(
            `Moorhen: ${unlisted.length} representation${unlisted.length === 1 ? " is" : "s are"} drawn but in no card after showing ` +
                `"${this.nameOf(this.selected)}": scenes neither record nor remove ${unlisted.length === 1 ? "it" : "them"}. ` +
                "Unless a host created them hidden from the interface, please report it at https://github.com/moorhen-coot/Moorhen/issues",
            unlisted.map(representation => representation.describeAsBufferOwner())
        );
    }

    /** Count a scene change towards the next time capsule backup, like other modifications */
    private recordInHistory() {
        this.instance
            .getTimeCapsuleRef()
            .current?.addModification()
            .catch(error => console.error("Error backing up scenes:", error));
    }

    /** The settings a scene shows if it is selected, otherwise the ones it shows when selected again */
    private sceneSettingsOf(sceneId: string, state: RootState = this.instance.store.getState()): SceneSettingsSnapshot {
        const content = findScene(state, sceneId)?.content;
        // A scene never visited starts as a copy of the current one
        if (sceneId === state.userScenes.selectedScene || !content) return getSceneSettingsSnapshot(state.sceneSettings);
        return content.sections.sceneSettings;
    }

    /** What a scene shows if it is selected or never visited (it starts as a copy of the shown one), otherwise its content */
    private workingContent(sceneId: string): SceneContent {
        const content = this.contentOf(sceneId);
        return sceneId === this.selected || !content ? this.capture() : content;
    }

    /**
     * Store a scene's new content (not a snapshot), and show it if the scene is shown
     * @param rebuild - The representations changed: rebuild them, not only the scene settings.
     */
    private async replaceScene(sceneId: string, content: SceneContent, rebuild: boolean) {
        // Set on purpose (a copy, a reset): its first visit must not change it
        this.notShownYet.delete(sceneId);
        this.setContent(sceneId, content);
        if (sceneId === this.selected) {
            if (rebuild) await this.runSwitch(() => this.showScene(sceneId, content));
            else this.applySceneSettings(content);
        }
        this.recordInHistory();
    }

    private applySceneSettings(content: SceneContent) {
        this.instance.dispatch(applySceneSettingsSnapshot(content.sections.sceneSettings));
    }

    /**
     * Record what is shown now, as the content of a scene: the shown one, or one never visited (which
     * starts as a copy of the shown one).
     */
    private capture(): SceneContent {
        const content = emptyContent(getSceneSettingsSnapshot(this.instance.store.getState().sceneSettings));
        const { vectors, threeDObjects, annotations } = this.instance.store.getState();
        // Copies: the store freezes what it holds, and the shown lists keep changing
        content.sections.vectors = structuredClone(vectors.vectorsList);
        // Not a draft being made, nor an angle arc: they belong to an editor and a panel, not to the scene
        content.sections.annotations = structuredClone(annotations.annotationsList.filter(annotation => !isTransient(annotation)));
        content.sections.threeDObjects = structuredClone(threeDObjects.objects.filter(object => !isTransient(object)));
        // The map representation records (map-display.md), of the maps loaded now
        const maps = this.instance.getMapList();
        content.objects.maps = Object.fromEntries(maps.map(map => [map.uniqueId, map.name]));
        // As faded as they are drawn: a movie fades the representation and not its record (MapRepresentation.setFade)
        const mapDisplay = this.instance.mapDisplay;
        content.sections.maps = structuredClone(
            Object.values(this.instance.store.getState().mapRepresentations.representations)
                .filter(record => Object.hasOwn(content.objects.maps, record.mapUid))
                .map(record => mapDisplay?.withLiveFade(record) ?? record)
        );
        content.sections.moleculeDefaults = {};
        for (const molecule of this.instance.getMoleculeList()) {
            content.objects.molecules[molecule.uniqueId] = molecule.name;
            content.sections.moleculeDefaults[molecule.uniqueId] = { colourRules: colourRulesData(molecule) };
            for (const representation of this.instance.representation.getList(molecule.uniqueId)) {
                // A copy: the store freezes what it holds, and the backup may share objects with the live representation
                const params = structuredClone(representation.backup());
                content.sections.representations.push({ moleculeUniqueId: molecule.uniqueId, params });
            }
        }
        return content;
    }

    /** Store what is shown now as the scene's content (snapshots are immutable) */
    private recordScene(sceneId: string) {
        if (!isSnapshot(sceneId)) this.setContent(sceneId, this.capture());
    }

    /** Replace what is shown by a scene's content: its settings and representations */
    private async showScene(sceneId: string, content: SceneContent) {
        // Default colour rules: the shown ones, and the scene's (a molecule it does not mention keeps its own)
        const shownRules = new Map(this.instance.getMoleculeList().map(molecule => [molecule.uniqueId, colourRulesData(molecule)]));
        const sceneRules = (moleculeUniqueId: string) => {
            const defaults = content.sections.moleculeDefaults?.[moleculeUniqueId];
            return defaults ? defaults.colourRules : shownRules.get(moleculeUniqueId);
        };
        // A shown representation identical to one of the scene's (e.g. switching between snapshots
        // of the same scene) is kept and given the scene's one id, instead of being rebuilt
        const shown = new Map<string, MoleculeRepresentation[]>();
        for (const molecule of this.instance.getMoleculeList()) {
            for (const representation of this.instance.representation.getList(molecule.uniqueId)) {
                const key = drawnKey(molecule.uniqueId, representation.backup(), shownRules.get(molecule.uniqueId));
                shown.set(key, [...(shown.get(key) ?? []), representation]);
            }
        }
        // The molecule may have been closed since the scene was saved
        const wanted = content.sections.representations
            .filter(({ moleculeUniqueId }) => this.instance.getMolecule(moleculeUniqueId))
            .map(({ moleculeUniqueId, params }) => ({
                moleculeUniqueId,
                params,
                kept: shown.get(drawnKey(moleculeUniqueId, params, sceneRules(moleculeUniqueId)))?.shift(),
            }));
        // The same thing at another opacity is kept too, and given the scene's opacity below: setting it builds
        // nothing (a movie's stage draws a representation as solid as its most solid keyframe has it, and showing
        // one of the others must not rebuild it)
        const leftByShape = new Map<string, MoleculeRepresentation[]>();
        for (const molecule of this.instance.getMoleculeList()) {
            const left = new Set([...shown.values()].flat());
            for (const representation of this.instance.representation.getList(molecule.uniqueId)) {
                if (!left.has(representation)) continue;
                const shape = drawnShapeKey(molecule.uniqueId, representation.backup(), shownRules.get(molecule.uniqueId));
                leftByShape.set(shape, [...(leftByShape.get(shape) ?? []), representation]);
            }
        }
        for (const item of wanted) {
            if (item.kept) continue;
            item.kept = leftByShape.get(drawnShapeKey(item.moleculeUniqueId, item.params, sceneRules(item.moleculeUniqueId)))?.shift();
            if (item.kept) shown.forEach(same => same.includes(item.kept) && same.splice(same.indexOf(item.kept), 1));
        }
        // Deleted by id: before the kept ones take theirs, which a deleted one may still hold
        for (const representation of [...shown.values()].flat()) {
            await this.instance.representation.delete(representation.uniqueId);
        }
        // Give the kept ones their new ids at once, with no await in between: a representation left
        // out of the store if something failed would stay drawn, but never be captured or deleted
        // again. All out first, since ids can swap between kept representations.
        const kept = wanted.filter(item => item.kept);
        kept.forEach(({ kept }) => this.instance.dispatch(removeCustomRepresentation(kept)));
        kept.forEach(({ kept, params }) => (kept.uniqueId = params.uniqueId));
        kept.forEach(({ kept }) => this.instance.dispatch(addCustomRepresentation(kept)));
        // Before rebuilding: new representations are drawn with them
        for (const molecule of this.instance.getMoleculeList()) {
            const rules = sceneRules(molecule.uniqueId);
            if (drawnJson(rules) !== drawnJson(shownRules.get(molecule.uniqueId))) await this.setDefaultColourRules(molecule, rules);
        }
        // Before the scene settings: automatic fog and clipping follow the zoom
        if (content.camera) this.moveCameraTo(content.camera);
        this.applySceneSettings(content);
        this.showAnnotations(content);
        this.showMaps(content);
        this.showUnseenMaps(sceneId, content);
        for (const { moleculeUniqueId, params, kept } of wanted) {
            if (kept) {
                // As a rebuilt one: with the scene's opacity (one kept for its shape may have another), faded as
                // the scene has it (solid unless it says otherwise), shown or hidden as create() does (both
                // default to shown)
                if (kept.nonCustomOpacity !== ownOpacity(params)) kept.setNonCustomOpacity(ownOpacity(params));
                if (kept.viewDependentTransparency !== !!params.viewDependentTransparency) {
                    kept.setViewDependentTransparency(!!params.viewDependentTransparency);
                }
                kept.setFade(params.fade ?? 1);
                const visible = params.visible ?? true;
                kept.interfaceOption.visible = params.interfaceVisible ?? true;
                if (visible && !kept.visible) await kept.show();
                else if (!visible && kept.visible) kept.hide();
            } else {
                // A copy: the stored params are frozen, the representation keeps (and may change) them
                const copy = structuredClone(params) as Parameters<typeof this.instance.representation.create>[1];
                await this.instance.representation.create(moleculeUniqueId, copy);
            }
        }
        this.putInSceneOrder(wanted.map(({ params }) => params.uniqueId));
        // Molecules loaded since the scene was saved get its default style (its settings are applied by now). A
        // snapshot draws none: their representations, not in it, are gone already
        const style = this.instance.store.getState().sceneSettings.defaultRepresentationStyle;
        for (const molecule of this.instance.getMoleculeList()) {
            if (!showsOnlyWhatItSaw(sceneId) && !Object.hasOwn(content.objects.molecules, molecule.uniqueId)) {
                await drawDefaultRepresentation(this.instance, molecule.uniqueId, style);
            }
        }
        this.syncMoleculeVisibility();
        this.reportMissingObjects(sceneId, content);
        this.instance.dispatch(sceneShown());
    }

    /**
     * Mark each molecule shown or hidden (molecules.visibleMolecules, which the eye buttons show) by
     * whether the scene left any of its representations shown: the scene sets the representations,
     * not that list.
     */
    private syncMoleculeVisibility() {
        const visible = new Set(this.instance.store.getState().molecules.visibleMolecules);
        const toShow: number[] = [];
        const toHide: number[] = [];
        for (const molecule of this.instance.getMoleculeList()) {
            // Its environment and NEF restraints count too (what its eye button hides with it)
            const shown =
                molecule.representations.some(representation => representation.visible) ||
                !!molecule.environmentRepresentation?.visible ||
                !!molecule.NEFRestraintRepresentation?.visible;
            if (shown !== visible.has(molecule.molNo)) (shown ? toShow : toHide).push(molecule.molNo);
        }
        // At most two dispatches, however many molecules (a thousand ligands): each runs every selector
        if (toShow.length > 0) this.instance.dispatch(setMoleculesVisible({ molNos: toShow, visible: true }));
        if (toHide.length > 0) this.instance.dispatch(setMoleculesVisible({ molNos: toHide, visible: false }));
    }

    /**
     * Show the scene's vectors, 3D shapes and text annotations, if it has them (an older scene keeps
     * the shown ones).
     * A list already shown is left alone, so it is not redrawn.
     */
    private showAnnotations(content: SceneContent) {
        const { vectors, threeDObjects, annotations, generalStates } = this.instance.store.getState();
        const { vectors: sceneVectors, threeDObjects: sceneObjects, annotations: sceneAnnotations } = content.sections;
        // A draft stays through a switch, as it is not the scene's
        const transientAnnotations = annotations.annotationsList.filter(annotation => isTransient(annotation));
        const shownAnnotations = annotations.annotationsList.filter(annotation => !isTransient(annotation));
        if (sceneAnnotations && JSON.stringify(sceneAnnotations) !== JSON.stringify(shownAnnotations)) {
            this.instance.dispatch(emptyAnnotations());
            this.instance.dispatch(addAnnotations([...structuredClone(sceneAnnotations), ...transientAnnotations]));
        }
        if (sceneVectors && JSON.stringify(sceneVectors) !== JSON.stringify(vectors.vectorsList)) {
            this.instance.dispatch(emptyVectors());
            // Copies: the scene's are frozen in the store, the shown ones can be edited
            this.instance.dispatch(addVectors(structuredClone(sceneVectors)));
        }
        // The transient ones (a draft, an angle arc) stay through a switch, as they are not the scene's
        const transient = threeDObjects.objects.filter(object => isTransient(object));
        const shownObjects = threeDObjects.objects.filter(object => !isTransient(object));
        if (sceneObjects && JSON.stringify(sceneObjects) !== JSON.stringify(shownObjects)) {
            this.instance.dispatch(emptyObjects());
            [...structuredClone(sceneObjects), ...transient].forEach(object => this.instance.dispatch(addObject(object)));
            // The selected shape (its handles) may not be in this scene - unless it is one that stays (a draft)
            const selected = generalStates.selectedThreeDObjectId;
            const stays = [...sceneObjects, ...transient].some(object => object.uniqueId === selected);
            if (selected && !stays) this.instance.dispatch(setSelectedThreeDObject(null));
        }
    }

    /**
     * Show the scene's maps as it does (its map representation records, map-display.md), if it has them: an older
     * scene keeps the shown ones. Maps loaded after the scene was saved keep theirs; maps it shows as they already
     * are are left alone (not redrawn). One dispatch.
     */
    private showMaps(content: SceneContent) {
        const sceneRecords = content.sections.maps;
        if (!sceneRecords) return;
        const sceneMaps = content.objects.maps ?? {};
        const mapUids = this.instance
            .getMapList()
            .map(map => map.uniqueId)
            .filter(uniqueId => Object.hasOwn(sceneMaps, uniqueId));
        if (mapUids.length === 0) return;
        const shown = Object.values(this.instance.store.getState().mapRepresentations.representations).filter(record =>
            mapUids.includes(record.mapUid)
        );
        const wanted = sceneRecords.filter(record => mapUids.includes(record.mapUid));
        if (JSON.stringify(shown) !== JSON.stringify(wanted)) {
            // Copies: the scene's are frozen in the store, the shown ones change
            this.instance.dispatch(replaceMapRepresentationsOfMaps({ mapUids, records: structuredClone(wanted) }));
        }
        // As faded as the scene has them, whatever a movie left the drawn ones at
        this.instance.mapDisplay?.fadesFromRecords();
    }

    /**
     * Maps loaded since the scene was saved get its default representation (its settings are applied by now): the
     * one for crystallographic maps or the one for EM maps (defaultMapRepresentation.ts), as molecules get its
     * default style, and an EM map is drawn whole or around the view as the scene says. Made from the map as it is
     * shown: its radii and colours stay, and its level when the default is a style. The scene shows it, unless it
     * does not show new maps of that kind (`defaultCrystalMapVisible` / `defaultEMMapVisible`: the representations
     * are there, hidden) or the map was loaded hidden and never shown. A map already drawn that way is left alone
     * (not redrawn).
     * A snapshot, and the movie stage, hide them instead: as they are drawn, so the next scene shows them as before.
     * A scene that says nothing of maps (saved before they were in scenes) keeps the shown ones.
     */
    private showUnseenMaps(sceneId: string, content: SceneContent) {
        if (!content.sections.maps) return;
        const sceneMaps = content.objects.maps ?? {};
        const state = this.instance.store.getState();
        const records = Object.values(state.mapRepresentations.representations);
        const mapUids: string[] = [];
        const wanted: MapRepresentationData[] = [];
        const hiddenByScene = new Map<boolean, MoorhenMap>();
        for (const map of this.instance.getMapList()) {
            if (Object.hasOwn(sceneMaps, map.uniqueId)) continue;
            const shown = records.filter(record => record.mapUid === map.uniqueId);
            // Not reached the store yet: the display driver gives it the scene's default
            if (shown.length === 0) continue;
            if (showsOnlyWhatItSaw(sceneId)) {
                if (shown.every(record => !record.visible)) continue;
                mapUids.push(map.uniqueId);
                wanted.push(...shown.map(record => ({ ...record, visible: false })));
                continue;
            }
            const { hiddenWithMap: _hiddenWithMap, ...first } = shown[0];
            // To be shown where the scene shows maps of its kind (sceneDefaultMapRecords): a map another scene does
            // not show, or that was hidden there, is shown here. One loaded hidden and not shown since (a local
            // resolution map, a map a host loads for later) stays hidden. Not as faded as a movie left it.
            const base: MapRepresentationData = { ...first, visible: map.showOnLoad || shown.some(record => record.visible) };
            delete base.fade;
            const asDefault = sceneDefaultMapRecords(map, base, state.sceneSettings);
            if (drawSameMaps(shown, asDefault)) continue;
            mapUids.push(map.uniqueId);
            wanted.push(...asDefault);
            // A map that would be shown, and that this scene hides: said, once for each kind of map
            if (base.visible && !sceneDefaultMapVisible(map, state.sceneSettings)) hiddenByScene.set(map.isEM, map);
        }
        if (mapUids.length === 0) return;
        this.instance.dispatch(replaceMapRepresentationsOfMaps({ mapUids, records: wanted }));
        // Named here: the scene is selected in the store once it is shown
        hiddenByScene.forEach(map => this.instance.dispatch(enqueueSnackbar(hiddenBySceneSnackbar(map, state, sceneId))));
        this.instance.mapDisplay?.fadesFromRecords();
    }

    /**
     * Order the custom representations (in the store and in each molecule's own list) as the scene
     * lists them, as if they were all rebuilt: kept ones would otherwise stay where they were.
     * @param uniqueIds - The scene's representations, in its order.
     */
    private putInSceneOrder(uniqueIds: string[]) {
        const rank = new Map(uniqueIds.map((uniqueId, index) => [uniqueId, index]));
        const inScene = (representation: MoleculeRepresentation) => representation.isCustom && rank.has(representation.uniqueId);
        const byRank = (a: MoleculeRepresentation, b: MoleculeRepresentation) => rank.get(a.uniqueId) - rank.get(b.uniqueId);
        const custom: MoleculeRepresentation[] = this.instance.store.getState().molecules.customRepresentations;
        const ordered = [...custom.filter(rep => !inScene(rep)), ...custom.filter(inScene).sort(byRank)];
        if (ordered.some((rep, index) => rep !== custom[index])) {
            ordered.forEach(rep => this.instance.dispatch(removeCustomRepresentation(rep)));
            ordered.forEach(rep => this.instance.dispatch(addCustomRepresentation(rep)));
        }
        for (const molecule of this.instance.getMoleculeList()) {
            const others = molecule.representations.filter(rep => !inScene(rep));
            molecule.representations = [...others, ...molecule.representations.filter(inScene).sort(byRank)];
        }
    }

    /**
     * Give a molecule other default colour rules (null: those it starts with), and redraw its own (not custom)
     * representations that use them, as the colour rules card does. Custom ones are rebuilt by the
     * scene switch, since their drawn key includes these rules.
     */
    private async setDefaultColourRules(molecule: MoorhenMolecule, rules: ColourRuleData[] | null) {
        if (rules === null) {
            // The rules it starts with: made again from its chains when they are next read
            molecule.defaultColourRules = null;
        } else {
            molecule.defaultColourRules = rules.map(rule => ColourRule.initFromDataObject(rule, this.instance.commandCentre, molecule));
        }
        for (const representation of molecule.representations.filter(rep => !rep.isCustom && rep.useDefaultColourRules)) {
            if (representation.visible) await representation.redraw();
            else representation.deleteBuffers();
        }
    }

    /** Warn about molecules the scene was saved with that are not loaded any more */
    private reportMissingObjects(sceneId: string, content: SceneContent) {
        const missingMolecules = Object.entries(content.objects.molecules)
            .filter(([uniqueId]) => !this.instance.getMolecule(uniqueId))
            .map(([, name]) => name);
        const loadedMaps = new Set(this.instance.getMapList().map(map => map.uniqueId));
        const missingMaps = Object.entries(content.objects.maps ?? {})
            .filter(([uniqueId]) => !loadedMaps.has(uniqueId))
            .map(([, name]) => name);
        const missing = [
            missingMolecules.length > 0 && `molecules that are not loaded: ${missingMolecules.join(", ")}`,
            missingMaps.length > 0 && `maps that are not loaded: ${missingMaps.join(", ")}`,
        ].filter(Boolean);
        if (missing.length === 0) return;
        this.instance.dispatch(
            enqueueSnackbar({
                message: `"${this.nameOf(sceneId)}" uses ${missing.join("; and ")}`,
                variant: "warning",
            })
        );
    }

    /**
     * A built-in scene shown for the first time since it was set from its saved settings keeps the
     * background colour of the scene shown, so switching to it does not change the background - unless
     * the user saved a background for it (its saved one is not its default). Its saved preferences
     * are not changed: it then shows as unsaved.
     */
    private firstVisitContent(sceneId: string, content: SceneContent | undefined): SceneContent | undefined {
        if (!content || !isBuiltInScene(sceneId) || !this.notShownYet.has(sceneId)) return content;
        this.notShownYet.delete(sceneId);
        const savedBackground = this.instance.store.getState().userScenes.savedSceneSettings[sceneId].backgroundColor;
        if (!isSameSceneSettingValue(savedBackground, builtInSceneDefaults(sceneId).backgroundColor)) return content;
        const backgroundColor = [...this.instance.store.getState().sceneSettings.backgroundColor] as [number, number, number, number];
        const updated = replaceContent(content, { ...content.sections.sceneSettings, backgroundColor });
        this.setContent(sceneId, updated);
        return updated;
    }

    private async changeScene(sceneId: string, saveCurrentScene: boolean) {
        // The scene being left has been shown (the one Moorhen started in too): coming back to it is
        // not a first visit
        this.notShownYet.delete(this.selected);
        if (saveCurrentScene) this.recordScene(this.selected);
        const content = this.firstVisitContent(sceneId, this.contentOf(sceneId));
        if (content) {
            await this.showScene(sceneId, content);
        } else {
            // A scene visited for the first time (e.g. Custom) starts as a copy of the current one,
            // its default style included
            this.setContent(sceneId, this.capture());
        }
    }
}
