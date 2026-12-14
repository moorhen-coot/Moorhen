import {
    addMovie,
    appendKeyframe,
    enqueueSnackbar,
    movieList,
    removeMovie,
    selectKeyframe,
    selectMovie,
    setMovieBusy,
    setMovieFileName,
    setMoviePlaying,
    setMovieStatus,
    updateKeyframe,
} from "../store";
import type { RootState } from "../store";
import { centreOfObject, extentOfObject } from "../store/threeDObjectsSlice";
import { MOVIE_SCENE_ID } from "../store/userScenesSlice";
import { moorhensession } from "../protobuf/MoorhenSession";
import { rebuildsSettled } from "../utils/bufferRebuilds";
import { SNAPSHOT_KEYFRAME_PAUSE, keyframePause, withPause } from "../utils/cameraPath";
import type { Keyframe, Movie, MovieSample, Vec3 } from "../utils/cameraPath";
import { drawThenCapture } from "../utils/keyframeThumbnail";
import {
    type CompiledMovie,
    compileMovie,
    keyframeFromScreen,
    keyframeFromSnapshot,
    lookAt,
    lookFades,
    lookLeaving,
    movieNeedsLook,
    quantitiesOfLook,
    stageAt,
    withLook,
    withOpenSlab,
} from "../utils/movieCompile";
import { MOVIE_EXTENSION, packMovie } from "../utils/movieContainer";
import { type MovieDocument, movieProblems } from "../utils/movieDocument";
import { type MovieRenderResult, type PreviewHandle, downloadMovie, previewMovie, recordMovieToMp4 } from "../utils/moviePlayer";
import { type OpenedMovie, openMovieFile } from "../utils/openMovieFile";
import {
    type FadeableMapRepresentation,
    type QuantityRenderer,
    type SceneHostInputs,
    fadeableObjects,
    sceneHostFrom,
    writeSceneToRenderer,
} from "../utils/sceneHostAdapter";
import { applySample, captureKeyframe } from "../utils/sceneKeyframe";
import { EMPTY_SCENE_SPAN, type Sphere, boundsOfPoints, reachFrom, sphereOfPoints } from "../utils/sceneExtent";
import { currentRadius } from "../utils/Representation/mapRepresentationData";
import { doDownload } from "../utils/utils";
import { DEFAULT_QUALITY } from "../utils/videoBitrate";
// Type only: MoorhenInstance imports this module, a value import would be undefined while it loads
import type { MoorhenInstance } from "./MoorhenInstance";

/**
 * The movie of this instance: making its keyframes, showing them, playing it and getting it out.
 *
 * The movie itself - its keyframes, the segments between them, its output settings - is data in the
 * `movie` store slice, edited by that slice's actions. This is what does things with it that touch
 * the scene and the renderer: a keyframe taken from the screen or from a snapshot, a keyframe shown,
 * the movie played or exported. It used to be the movie panel's, and a panel is the wrong owner: it
 * is unmounted when closed, so a movie could not be played without it, and one playing when it was
 * closed went on with nobody holding it.
 *
 * A KEYFRAME IS A SNAPSHOT
 *
 * A keyframe holds a whole look as well as a view: a copy of everything that was shown when it was
 * made. Showing a keyframe shows it as a snapshot is shown, alone, in the movie scene
 * (`MOVIE_SCENE_ID`). To play or export, the looks are compiled into a stage (utils/movieCompile.ts):
 * the movie scene with everything any keyframe shows, faded in and out. It is built when the movie
 * starts and replaced by the keyframe the movie ended on when it stops.
 *
 * ONE KIND OF MOVIE
 *
 * A movie whose keyframes are views only - made before keyframes held looks, written by hand, or
 * generated - is given the scene it plays in as the look of its first keyframe the first time
 * anything is done with it (`adoptSceneAsLook`). The keyframes after it keep that look, and the
 * fades set by hand on them still say how solid its representations are there. From then on it is a
 * movie like any other.
 *
 * What happened last is said in the store (`movie.status`), where the panel reads it.
 *
 * Access it through `moorhenInstance.movie`.
 */
export class MovieManager {
    private instance: MoorhenInstance;
    private preview: PreviewHandle | null = null;
    /** The last document compiled: compiling is asked for often, and is free until the document changes */
    private compiledCache: { document: MovieDocument; compiled: CompiledMovie } | null = null;

    constructor(instance: MoorhenInstance) {
        this.instance = instance;
    }

    /** The movie: its name, its keyframes and segments, its output settings */
    public get document(): MovieDocument {
        return this.state.movie.document;
    }

    /** Whether the movie is playing in the view (not while it is exported) */
    public get isPreviewing(): boolean {
        return this.preview !== null;
    }

    /** Whether the movie is being exported, saved or opened: none of them, nor Play, can be started meanwhile */
    public get isBusy(): boolean {
        return this.state.movie.busy;
    }

    private get state(): RootState {
        return this.instance.store.getState();
    }

    private get glRef() {
        return this.instance.getVideoRecorderRef()?.current?.glRef ?? null;
    }

    private say(status: string) {
        this.instance.dispatch(setMovieStatus(status));
    }

    /**
     * The movie compiled: its stage, its fades, and the path the player samples.
     *
     * Of the store's document as it is now: everything here that shows a keyframe or plays the movie
     * runs across awaits, during which the document it started with may have been replaced.
     */
    private compiled(): CompiledMovie {
        const document = this.document;
        if (this.compiledCache?.document !== document) this.compiledCache = { document, compiled: compileMovie(document) };
        return this.compiledCache.compiled;
    }

    /**
     * Give a movie whose keyframes are views only the scene it plays in as the look of its first
     * keyframe: the movie scene if the session has one (as on screen now, if it is the scene shown),
     * otherwise what is shown. Nothing is done to a movie that has a look already, or no keyframe.
     *
     * Called by everything here that makes, shows or plays a keyframe, so it needs calling only to
     * have it done sooner: when a session or a movie file brings such a movie, while the scene it was
     * made in is known to be the one in place.
     * @returns True if the movie was given a look.
     */
    public adoptSceneAsLook(): boolean {
        const document = this.document;
        if (!movieNeedsLook(document)) return false;
        const scenes = this.instance.userScene;
        const look = scenes.movieSceneContent() ?? scenes.shownContent();
        // Without a name: a look's name is the snapshot it was copied from, and this one is from none
        this.instance.dispatch(updateKeyframe({ index: 0, keyframe: withLook(document.path.keyframes[0], look) }));
        return true;
    }

    /** The map representations a movie can fade: those contoured into buffers (not a 2D slice, which the map draws) */
    private fadeableMaps(): FadeableMapRepresentation[] {
        const records = Object.values(this.state.mapRepresentations.representations).filter(record => record.visible && record.style !== "slice");
        return records.flatMap(record => {
            const drawn = this.instance.mapDisplay?.getRepresentation(record.id);
            if (!drawn) return [];
            return [
                {
                    id: record.id,
                    label: drawn.map.name,
                    get fade() {
                        return drawn.fade;
                    },
                    setFade: (fade: number) => drawn.setFade(fade),
                },
            ];
        });
    }

    /**
     * How far what is drawn reaches from a view centre, given as a keyframe's origin (the centre
     * negated): where the planes of a keyframe that does not clip or fog wait (`withOpenSlab`).
     *
     * Measured once, of the stage as it is shown: everything any keyframe draws. A molecule is the
     * ball its atoms are in, a 3D object its extent, and a map the ball it is contoured in, about
     * where it is locked or else about the view centre, with which it moves.
     */
    private reachOfStage(): (origin: Vec3) => number {
        const state = this.state;
        function* atoms(): Generator<Vec3> {
            for (const buffer of state.glRef.displayBuffers) for (const atom of buffer.atoms ?? []) yield [atom.x, atom.y, atom.z];
        }
        const spheres: (Sphere | null)[] = [sphereOfPoints(atoms(), boundsOfPoints(atoms()))];
        for (const object of state.threeDObjects.objects) spheres.push({ centre: centreOfObject(object), radius: extentOfObject(object) });
        const following: number[] = [];
        for (const record of Object.values(state.mapRepresentations.representations)) {
            const radius = currentRadius(record);
            if (!record.visible || record.style === "slice" || !Number.isFinite(radius)) continue;
            if (record.originLock) spheres.push({ centre: [...record.originLock.centre] as Vec3, radius });
            else following.push(radius);
        }
        return origin => {
            const reach = Math.max(reachFrom([-origin[0], -origin[1], -origin[2]], spheres), ...following);
            // Nothing that can be measured: roughly a small protein, rather than planes on the view centre
            return reach > 0 ? reach : EMPTY_SCENE_SPAN;
        };
    }

    /** The compiled movie as it is played: with the planes that are off where they do nothing to what is on the stage */
    private played(compiled: CompiledMovie): Movie {
        return withOpenSlab(compiled.movie, this.reachOfStage());
    }

    /** The scene as the store has it now, in the shape a keyframe is captured from and a sample applied to */
    private hostInputs(): SceneHostInputs | null {
        const glRef = this.glRef;
        if (!glRef) return null;
        const state = this.state;
        const store = this.instance.store;
        return {
            glRef,
            molecules: state.molecules.moleculeList,
            mapRepresentations: this.fadeableMaps(),
            threeDObjects: state.threeDObjects.objects,
            displayBuffers: state.glRef.displayBuffers,
            get sceneSettings() {
                return store.getState().sceneSettings;
            },
            // The quantities go to the renderer, not the store (see writeSceneToRenderer)
            writeScene: scene => writeSceneToRenderer(glRef.current as unknown as QuantityRenderer, scene),
            redraw: () => glRef.current?.drawScene(),
        } as unknown as SceneHostInputs;
    }

    /**
     * What to do with each frame of a playing movie, beyond the camera: its fades and its quantities.
     *
     * The fadeable list is gathered once, when play starts, rather than on every frame: the set of
     * objects cannot change while a movie plays, and gathering it walks every representation.
     */
    private playbackApplier(): ((sample: MovieSample) => void) | undefined {
        const inputs = this.hostInputs();
        if (!inputs) return undefined;
        // No redraw from inside a fade, which is not an optimisation but a correctness fix.
        //
        // A sample is produced from *inside* drawScene: the renderer ticks the camera at the top of a
        // frame, the controller asks the movie's sampler where to be, and this runs. A redraw asked
        // for here re-enters drawScene, which ticks again, which samples again at a slightly later
        // time: a whole segment was being consumed inside one animation frame. The player draws
        // every frame itself, so there is nothing to ask for.
        const quiet: SceneHostInputs = { ...inputs, redraw: () => {} };
        const host = sceneHostFrom(quiet);
        const objects = fadeableObjects(quiet);
        const frozen = { ...host, fadeable: () => objects };
        return (sample: MovieSample) => applySample(frozen, sample);
    }

    /**
     * Put a keyframe's look on the stage that is shown: its fades, and what does not interpolate
     * (modes, maps, vectors, annotations). Immediate - nothing is built.
     *
     * The quantities go to the renderer as well as to the store: a movie that was stopped between
     * two keyframes left the renderer between their values, and the store, which still holds the
     * values of the keyframe last reached, would see nothing to send.
     */
    private landOn(index: number) {
        const compiled = this.compiled();
        if (!compiled.stage) return;
        const at = Math.max(0, Math.min(index, compiled.looks.length - 1));
        this.instance.userScene.applyMovieLook(compiled.looks[at], compiled.fades[at]);
        const quantities = compiled.movie.keyframes[at]?.scene;
        if (quantities) writeSceneToRenderer(this.glRef?.current as unknown as QuantityRenderer, quantities);
    }

    /**
     * What does not interpolate, changed as the movie goes: on reaching a keyframe, all its look has
     * - its modes, its maps, its vectors, annotations and 3D objects; on leaving it for another,
     * the vectors, annotations and 3D objects the other does not have go (`lookLeaving`).
     */
    private step(compiled: CompiledMovie, index: number, towards?: number) {
        const look = compiled.looks[index];
        const next = towards === undefined ? null : compiled.looks[towards];
        this.instance.userScene.applyMovieLook(look && next ? lookLeaving(look, next) : look);
    }

    /** Say that the movie scene was switched to, the first time something of the movie is shown from another scene */
    private sayArrived() {
        this.instance.dispatch(
            enqueueSnackbar({
                message:
                    "Switched to the movie scene, which shows the movie's keyframes.\n" +
                    "Your other scenes and your snapshots are not affected.",
                variant: "info",
                autoHideDuration: 5000,
            })
        );
    }

    private get movieSceneName(): string {
        return `Movie: ${this.document.name}`;
    }

    /**
     * Show a keyframe as a snapshot is shown: the movie scene with that keyframe's look and nothing
     * of the other keyframes'. What it shares with what is on screen is kept, the rest is built or
     * removed - nothing at all when the keyframe is already what is shown, apart from putting back
     * what does not need building (a fade, a setting, a label).
     * @param say - Say so in the status while it is being built. Not after an export, whose result
     *     is what the status has to say.
     * @returns False if it could not be shown (a scene switch already running, or no such keyframe).
     */
    private async showKeyframeLook(index: number, say: boolean = true): Promise<boolean> {
        const look = lookAt(this.document.path.keyframes, index);
        if (!look) return false;
        const scenes = this.instance.userScene;
        if (scenes.isBusy) return false;
        if (scenes.isMovieStageShown(look, true)) {
            scenes.applyMovieLook(look, lookFades(look));
        } else {
            const arriving = this.state.userScenes.selectedScene !== MOVIE_SCENE_ID;
            if (say) this.say("Showing the keyframe...");
            if (!(await scenes.showMovieStage(look, this.movieSceneName))) return false;
            if (say) this.say("");
            if (arriving) this.sayArrived();
        }
        // To the renderer too: a movie stopped between two keyframes left it between their values
        writeSceneToRenderer(this.glRef?.current as unknown as QuantityRenderer, quantitiesOfLook(look));
        return true;
    }

    /**
     * Show the stage the movie plays on, as it is at its first keyframe: everything any keyframe
     * shows, what the first does not faded right out. Built here, from what is on screen: all that
     * the shown keyframe lacks. For playing and exporting only - `showKeyframeLook` puts a keyframe
     * back when the movie stops.
     * @returns False if it could not be shown (a scene switch already running, or a movie without keyframes).
     */
    private async showStage(): Promise<boolean> {
        const compiled = this.compiled();
        if (!compiled.stage) return false;
        const scenes = this.instance.userScene;
        if (scenes.isBusy) return false;
        if (!scenes.isMovieStageShown(compiled.stage)) {
            const arriving = this.state.userScenes.selectedScene !== MOVIE_SCENE_ID;
            this.say("Preparing the movie...");
            if (!(await scenes.showMovieStage(stageAt(compiled, 0), this.movieSceneName))) return false;
            this.say("");
            if (arriving) this.sayArrived();
        }
        this.landOn(0);
        return true;
    }

    /**
     * What is on screen as a keyframe: the view, a copy of everything shown as its look, and a
     * picture. Whatever scene is shown - the keyframe is a copy, as a snapshot is.
     */
    private captureKeyframe(): Keyframe | null {
        const inputs = this.hostInputs();
        const gl = this.glRef?.current;
        if (!inputs || !gl) return null;
        // Neither the fades nor the quantities of what is shown: both are read from the look
        const keyframe = keyframeFromScreen(captureKeyframe(sceneHostFrom(inputs)), this.instance.userScene.shownContent());
        const thumbnail = drawThenCapture(gl);
        return thumbnail ? { ...keyframe, thumbnail } : keyframe;
    }

    /** Neither playing nor exported, saved or opened: the movie can be changed from what is on screen */
    private get canEdit(): boolean {
        return !this.isBusy && !this.state.movie.isPlaying;
    }

    /**
     * The session's movies, as the movie panel lists them: their names, and which is being worked on
     * (`document`). One at least - a session starts with an empty one.
     * @example
     * moorhenInstance.movie.list.map(movie => movie.name);
     */
    public get list(): { name: string; keyframes: number; isCurrent: boolean }[] {
        const { movie } = this.state;
        return movieList(movie).map(({ document }, index) => ({
            name: document.name,
            keyframes: document.path.keyframes.length,
            isCurrent: index === movie.position,
        }));
    }

    /** After the movie worked on has changed: its keyframe in place of the other movie's, if the movie scene is the one shown */
    private async showCurrentMovie(): Promise<void> {
        if (this.state.userScenes.selectedScene !== MOVIE_SCENE_ID) return;
        if (this.document.path.keyframes.length > 0) await this.showKeyframe(this.state.movie.selected ?? 0);
    }

    /**
     * Work on another of the session's movies: the one the panel edits, plays and exports. The
     * movies share one scene; if it is the scene shown, it shows the movie's selected keyframe.
     * @param index - Where the movie is in `list`.
     * @returns False if there is no such movie, or while a movie plays or is exported, saved or opened.
     * @example
     * await moorhenInstance.movie.select(1);
     */
    public async select(index: number): Promise<boolean> {
        if (!this.canEdit || !this.list[index]) return false;
        if (index === this.state.movie.position) return true;
        this.instance.dispatch(selectMovie(index));
        this.say("");
        await this.showCurrentMovie();
        return true;
    }

    /**
     * Start another movie, empty, beside those there are: it becomes the one worked on. What is on
     * screen stays.
     * @returns False while a movie plays or is exported, saved or opened.
     * @example
     * moorhenInstance.movie.create();
     */
    public create(): boolean {
        if (!this.canEdit) return false;
        this.instance.dispatch(addMovie());
        this.say("");
        return true;
    }

    /**
     * Delete the movie being worked on. The next in the list is worked on, or the last; the only
     * movie is emptied. Nothing else of the session goes: its snapshots and scenes are as they were.
     * @returns False while a movie plays or is exported, saved or opened.
     * @example
     * await moorhenInstance.movie.remove();
     */
    public async remove(): Promise<boolean> {
        if (!this.canEdit) return false;
        const { name } = this.document;
        this.instance.dispatch(removeMovie());
        this.say(`Deleted ${name}`);
        await this.showCurrentMovie();
        return true;
    }

    /**
     * Add what is shown now as a new keyframe, after the others: the view and a copy of everything in
     * it. Whatever scene is shown - nothing is switched.
     * @returns The index of the new keyframe, or null if there is no 3D view yet, or while the movie
     * plays or is exported.
     * @example
     * moorhenInstance.movie.addKeyframe();
     */
    public addKeyframe(): number | null {
        if (!this.canEdit) return null;
        this.adoptSceneAsLook();
        const keyframe = this.captureKeyframe();
        if (!keyframe) {
            this.say("No 3D view yet");
            return null;
        }
        this.instance.dispatch(appendKeyframe(keyframe));
        const index = this.document.path.keyframes.length - 1;
        this.say(`Keyframe ${index + 1} captured`);
        return index;
    }

    /**
     * Add a keyframe made from a snapshot, after the others: its camera, and a copy of all it shows
     * as the keyframe's look. The snapshot is copied, so it can be renamed or deleted afterwards. The
     * movie stays on it for `SNAPSHOT_KEYFRAME_PAUSE` seconds until told otherwise (a keyframe taken
     * from the screen has no pause). The new keyframe is then shown.
     * @param snapshotId - Id of the snapshot (`moorhenInstance.userScene.snapshots`).
     * @returns The index of the new keyframe, or null if there is no such snapshot, or while the
     * movie plays or is exported.
     * @example
     * const id = moorhenInstance.userScene.takeSnapshot("Active site");
     * await moorhenInstance.movie.addKeyframeFromSnapshot(id);
     */
    public async addKeyframeFromSnapshot(snapshotId: string): Promise<number | null> {
        if (!this.canEdit) return null;
        const snapshot = this.instance.userScene.snapshots.find(scene => scene.id === snapshotId);
        const keyframe = snapshot?.content ? keyframeFromSnapshot(snapshot.content, snapshot.name) : null;
        if (!keyframe) {
            this.say("That snapshot has no view to make a keyframe from");
            return null;
        }
        // Before the new keyframe: a movie of views only keeps the scene it was made in, as the look
        // of its first keyframe. Without this its keyframes would all take the snapshot's look.
        this.adoptSceneAsLook();
        this.instance.dispatch(appendKeyframe(withPause(keyframe, SNAPSHOT_KEYFRAME_PAUSE)));
        const index = this.document.path.keyframes.length - 1;
        this.say(`Keyframe ${index + 1} added from "${snapshot.name}"`);
        await this.showKeyframe(index);
        return index;
    }

    /**
     * Add a keyframe from each of several snapshots, in the order given (`addKeyframeFromSnapshot`).
     * @param snapshotIds - Ids of the snapshots.
     * @returns How many keyframes were added.
     * @example
     * await moorhenInstance.movie.addKeyframesFromSnapshots(moorhenInstance.userScene.snapshots.map(snapshot => snapshot.id));
     */
    public async addKeyframesFromSnapshots(snapshotIds: string[]): Promise<number> {
        let added = 0;
        for (const id of snapshotIds) {
            if ((await this.addKeyframeFromSnapshot(id)) !== null) added++;
        }
        if (added > 1) this.say(`${added} keyframes added from snapshots`);
        return added;
    }

    /**
     * Make a keyframe what is shown now, view and look: as a snapshot taken again. How long the
     * movie stays on it is the movie's, and kept.
     * @param index - The keyframe to replace.
     * @returns False if there is no such keyframe or no 3D view yet, or while the movie plays or is exported.
     */
    public updateKeyframe(index: number): boolean {
        if (!this.canEdit) return false;
        this.adoptSceneAsLook();
        const current = this.document.path.keyframes[index];
        const keyframe = current ? this.captureKeyframe() : null;
        if (!keyframe) return false;
        this.instance.dispatch(updateKeyframe({ index, keyframe: withPause(keyframe, keyframePause(current)) }));
        this.instance.dispatch(selectKeyframe(index));
        this.say(`Keyframe ${index + 1} updated to what is shown`);
        return true;
    }

    /**
     * Show a keyframe, so it can be judged and corrected: its look, alone, in the movie scene, from
     * its view. It becomes the selected keyframe. While the movie plays only the selection changes:
     * the stage is shown then, and the player is putting looks on it itself.
     * @param index - The keyframe to show.
     * @returns False if there is no such keyframe or no 3D view yet, or it could not be shown (a
     * scene switch already running).
     * @example
     * await moorhenInstance.movie.showKeyframe(0);
     */
    public async showKeyframe(index: number): Promise<boolean> {
        this.adoptSceneAsLook();
        // From the store: a keyframe added a moment ago is shown at once
        const keyframe = this.document.path.keyframes[index];
        const gl = this.glRef?.current;
        if (!keyframe || !gl) return false;
        const selectedBefore = this.state.movie.selected;
        this.instance.dispatch(selectKeyframe(index));
        if (this.preview) return true;

        // Its look first: the keyframe alone, as a snapshot is shown
        if (!(await this.showKeyframeLook(index))) {
            // Not shown (another keyframe is still being built): the selected keyframe stays the one
            // on screen, rather than one that is not
            if (this.state.movie.selected === index) this.instance.dispatch(selectKeyframe(selectedBefore));
            this.say("Could not show the movie's scene, try again");
            return false;
        }

        // Through moveCameraTo rather than a movie hold. A hold *acquires* the camera, and acquiring
        // supersedes whatever was driving it: right for a movie, which is meant to take over, and
        // wrong for something that should put the view somewhere and get out of the way.
        // moveCameraTo declines when another driver is active, and its instant branch redraws.
        const controller = gl.cameraController;
        const previousPolicy = controller.slabPolicy;
        // The keyframe's own slab, not one re-derived from its zoom by the auto policy. The policy is
        // a plain field that is consulted on the next write, so putting it back straight away leaves
        // the user's auto-clip setting in force for whatever they do next.
        controller.slabPolicy = { kind: "manual" };
        try {
            gl.moveCameraTo(
                {
                    // Copied element by element: these come out of Redux, which freezes state in
                    // development, and the camera writes its arrays in place.
                    quat: [keyframe.quat[0], keyframe.quat[1], keyframe.quat[2], keyframe.quat[3]],
                    origin: [keyframe.origin[0], keyframe.origin[1], keyframe.origin[2]],
                    zoom: keyframe.zoom,
                    clipFront: keyframe.clipFront,
                    clipBack: keyframe.clipBack,
                    fogFront: keyframe.fogFront,
                    fogBack: keyframe.fogBack,
                },
                { kind: "instant" }
            );
        } finally {
            controller.slabPolicy = previousPolicy;
        }

        // A keyframe made from a snapshot, or given another keyframe's look, has no picture until it
        // has been shown: this is the first time. Once what the look switched has reached the
        // renderer (its vectors, annotations and 3D objects rebuilt), and only if the keyframe is
        // still the one that was asked for - and still the one on screen: another shown meanwhile is
        // selected, and may be half built.
        if (keyframe.thumbnail) return true;
        await rebuildsSettled(this.instance.store);
        if (this.document.path.keyframes[index] !== keyframe) return true;
        if (this.state.movie.selected !== index || this.instance.userScene.isBusy || this.preview) return true;
        const thumbnail = drawThenCapture(gl);
        if (thumbnail) this.instance.dispatch(updateKeyframe({ index, keyframe: { ...keyframe, thumbnail } }));
        return true;
    }

    /**
     * Give every keyframe what one of them shows, each keeping its view: for a movie that is one look
     * seen from several places, changed in one of them. Their pictures are of what they showed
     * before, so they go, and are taken again when each is next shown.
     * @param index - The keyframe whose look the others take.
     * @returns False if there is no such keyframe, or while the movie plays or is exported.
     */
    public giveLookToAll(index: number): boolean {
        if (!this.canEdit) return false;
        this.adoptSceneAsLook();
        const all = this.document.path.keyframes;
        const look = lookAt(all, index);
        if (!look || !all[index]) return false;
        all.forEach((keyframe, at) => {
            if (at === index) return;
            const { thumbnail: _thumbnail, lookName: _lookName, opacity: _opacity, ...rest } = keyframe;
            this.instance.dispatch(updateKeyframe({ index: at, keyframe: withLook(rest, look, all[index].lookName) }));
        });
        this.say(`Every keyframe shows what keyframe ${index + 1} shows`);
        return true;
    }

    /**
     * Play the movie in the view, from its first keyframe, on its stage. Resolves when it has ended
     * or was stopped (`stop`), with the keyframe it ended on shown alone. The view is left where the
     * movie left it.
     * @returns False if it did not play: already playing, being exported, nothing to play, no 3D view
     * yet, or its scene could not be shown.
     * @example
     * await moorhenInstance.movie.play();
     */
    public async play(): Promise<boolean> {
        if (this.preview || this.isBusy || this.state.movie.isPlaying) return false;
        const glRef = this.glRef;
        if (!glRef?.current) {
            this.say("No 3D view yet");
            return false;
        }
        // Segments, not keyframes: one keyframe with a motion under it is a movie - that is what the
        // trailing slot is for - and a list of keyframes with nothing between them is not.
        if (this.document.path.segments.length === 0) {
            this.say("Nothing to play yet. Add a keyframe to move to, or a motion to end on.");
            return false;
        }
        this.adoptSceneAsLook();
        if (!(await this.showStage())) {
            this.say("Could not switch to the movie's scene, try again");
            return false;
        }
        // Meanwhile, across the await: played or exported from elsewhere
        if (this.preview || this.isBusy || this.state.movie.isPlaying) return false;
        const compiled = this.compiled();
        let endedOn: number | null = null;
        try {
            const handle = previewMovie(glRef, this.played(compiled), {
                onSample: this.playbackApplier(),
                onStep: (index, towards) => this.step(compiled, index, towards),
                // Stay where the movie ends: snapping back to wherever it was started from reads as
                // the movie undoing itself
                restoreView: false,
                onProgress: (seconds, total) => this.say(`Playing ${seconds.toFixed(1)}s of ${total.toFixed(1)}s`),
            });
            this.preview = handle;
            this.instance.dispatch(setMoviePlaying(true));
            const { keyframe } = await handle.finished;
            // Exactly on the keyframe it ended on (or was stopped on), store and renderer agreeing
            this.landOn(keyframe);
            endedOn = keyframe;
            this.say("Played");
        } finally {
            this.preview = null;
            this.instance.dispatch(setMoviePlaying(false));
        }
        // The stage was for playing: what stays on screen is the keyframe the movie ended on, alone
        // (the scene cannot change while a movie plays, so only now). The view is left where the
        // movie left it, which is that keyframe's unless it was stopped on the way.
        if (endedOn !== null) {
            this.instance.dispatch(selectKeyframe(endedOn));
            this.say((await this.showKeyframeLook(endedOn)) ? "Played" : "Played. Click a keyframe to show it alone.");
        }
        return true;
    }

    /** Stop the movie playing in the view (`play`), which then ends on the keyframe it had reached. Nothing if it is not playing. */
    public stop(): void {
        this.preview?.stop();
    }

    /** A file name from the movie's name, safe on every platform this lands on */
    private baseName(): string {
        return (this.document.name || "moorhen_movie").replace(/[^\w.-]+/g, "_");
    }

    /**
     * The movie and the session it was made in, as one file, handed to the user.
     *
     * The session goes in. A movie without one is a few kilobytes of camera path that needs the
     * right scene already open to mean anything; with one it opens anywhere.
     */
    private async writeMovieFile(name: string): Promise<number> {
        this.say("Fetching the session...");
        // Without the session's own copy of the movie: the file holds the movie beside the session
        const { movieData: _movieData, ...sessionData } = await this.instance.getTimeCapsuleRef().current.fetchSession(true);
        const sessionBytes = moorhensession.Session.encode(moorhensession.Session.fromObject(sessionData)).finish();
        this.say("Packing...");
        const blob = (await packMovie({ movie: this.document, session: sessionBytes }, { type: "blob", writtenBy: "Moorhen" })) as Blob;
        doDownload([blob], `${name}${MOVIE_EXTENSION}`);
        this.instance.dispatch(setMovieFileName(`${name}${MOVIE_EXTENSION}`));
        return blob.size;
    }

    /** Run something long during which the movie is busy, however it ends */
    private async whileBusy<T>(task: () => Promise<T>): Promise<T> {
        this.instance.dispatch(setMovieBusy(true));
        try {
            return await task();
        } finally {
            this.instance.dispatch(setMovieBusy(false));
        }
    }

    /**
     * Save the movie with its session as a movie file (`.mhm`), downloaded under the movie's name.
     * @returns False if it could not be saved (said in the status), or while it plays or is busy.
     */
    public async save(): Promise<boolean> {
        if (!this.canEdit) return false;
        return this.whileBusy(async () => {
            try {
                const size = await this.writeMovieFile(this.baseName());
                this.say(`Saved ${(size / 1e6).toFixed(2)} MB`);
                return true;
            } catch (err) {
                console.error(err);
                this.say(`Could not save: ${err instanceof Error ? err.message : String(err)}`);
                return false;
            }
        });
    }

    /**
     * Open a movie file: restore its session, load its movie, and show the movie panel
     * (utils/openMovieFile.ts, which File > Open and a file dropped on the window share).
     * @returns What happened, in words, also said in the status.
     */
    public async open(file: File): Promise<OpenedMovie> {
        if (this.isBusy) return { ok: false, restoredScene: false, message: `${file.name} not opened: the movie is busy` };
        return this.whileBusy(async () => {
            const opened = await openMovieFile(file, this.instance, message => this.say(message));
            this.say(opened.message);
            return opened;
        });
    }

    /**
     * Render the movie out as an MP4, downloaded under the movie's name, with the movie file beside
     * it: an MP4 cannot be edited back into the movie that made it. The selected keyframe is shown
     * again when it is done.
     *
     * Refused outright when the movie has problems (`movieProblems`), rather than started and failed
     * somewhere in the middle: an odd output width is rejected by some encoders and silently cropped
     * by others.
     * @returns What was rendered, or null if it was not: problems, no 3D view yet, already playing or
     * busy, its scene could not be shown, or the export failed (said in the status).
     * @example
     * const result = await moorhenInstance.movie.exportMp4();
     */
    public async exportMp4(): Promise<MovieRenderResult | null> {
        if (!this.canEdit) return null;
        const problems = movieProblems(this.document);
        if (problems.length > 0) {
            this.say(`Cannot export: ${problems.join("; ")}`);
            return null;
        }
        const glRef = this.glRef;
        if (!glRef?.current) {
            this.say("No 3D view yet");
            return null;
        }
        this.adoptSceneAsLook();
        return this.whileBusy(async () => {
            if (!(await this.showStage())) {
                this.say("Could not switch to the movie's scene, try again");
                return null;
            }
            const document = this.document;
            const compiled = this.compiled();
            const store = this.instance.store;
            // The first frame is drawn with the first keyframe's vectors, annotations and 3D objects
            await rebuildsSettled(store);
            this.instance.dispatch(setMoviePlaying(true));
            try {
                const result = await recordMovieToMp4(glRef, this.played(compiled), {
                    onSample: this.playbackApplier(),
                    // Awaited by the export: no frame is drawn before the keyframe's objects are
                    onStep: async (index, towards) => {
                        this.step(compiled, index, towards);
                        await rebuildsSettled(store);
                    },
                    mapDisplay: this.instance.mapDisplay,
                    width: document.output.width,
                    height: document.output.height,
                    fps: document.output.fps,
                    quality: document.output.quality ?? DEFAULT_QUALITY,
                    onProgress: (done, total) => {
                        if (done % 10 === 0 || done === total) this.say(`Rendering frame ${done} of ${total}...`);
                    },
                });
                this.instance.dispatch(setMoviePlaying(false));
                const name = this.baseName();
                downloadMovie(result.blob, `${name}.mp4`);

                // And the movie file beside it, unasked. Rendering is exactly the moment someone
                // discovers a shot they want two seconds longer - so the version that produced this
                // MP4, scene and all, is worth having without having had the foresight to save first.
                let saved = "";
                try {
                    this.say("Saving the movie beside it...");
                    const size = await this.writeMovieFile(name);
                    saved = `, saved as ${name}${MOVIE_EXTENSION} (${(size / 1e6).toFixed(1)} MB)`;
                } catch (err) {
                    // The MP4 is already written and downloaded. Failing to also save the editable
                    // version is worth saying, and not worth reporting as a failed export.
                    console.error(err);
                    saved = `. The movie file could not be saved alongside it: ${err instanceof Error ? err.message : String(err)}`;
                }

                this.say(
                    `${result.frames} frames, ${result.width}x${result.height}, ` +
                        `${(result.blob.size / 1e6).toFixed(1)} MB, rendered in ` +
                        `${result.elapsedSeconds.toFixed(1)}s${saved}`
                );
                return result;
            } catch (err) {
                console.error(err);
                this.say(`Could not export: ${err instanceof Error ? err.message : String(err)}`);
                return null;
            } finally {
                this.instance.dispatch(setMoviePlaying(false));
                // The view is put back by the export; the stage is replaced by the selected keyframe, alone
                await this.showKeyframeLook(this.state.movie.selected ?? 0, false).catch(err => console.error(err));
            }
        });
    }
}
