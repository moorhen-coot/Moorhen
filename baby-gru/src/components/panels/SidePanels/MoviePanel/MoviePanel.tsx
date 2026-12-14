/**
 * Authoring a movie.
 *
 * A vertical list of keyframes with the segments between them, because the panel is tall and
 * narrow. A horizontal timeline is the usual shape for this, and it is the wrong one here: screens
 * are wider than they are tall, which is exactly why Moorhen puts its panels at the sides, and a
 * horizontal timeline squeezed into a 450px column would show about three keyframes.
 *
 * Reading downwards also makes the structure visible. A keyframe card is a view; between two of
 * them sits the segment that gets from one to the other, with its own duration and motion. That is
 * the model - separate lists with one segment per gap - rather than a diagram of it, so deleting a
 * keyframe visibly merges two segments into one.
 *
 * WHAT IS NOT HERE
 *
 * What a keyframe shows - its representations, its maps, its modes (shadows, SSAO, edge
 * detection, depth blur) - is not edited here but on screen, with everything else in Moorhen, and
 * put in the keyframe with "Update" (see A KEYFRAME IS A SNAPSHOT). Here are the things that
 * belong to the movie: the order of the keyframes, the time and the motion between them.
 *
 * PAUSING ON A KEYFRAME
 *
 * The row under a keyframe starts with its pause: how long the movie stays there once it has
 * arrived, before the motion beside it leads away. "Go there, stay, go on" is that one number;
 * a `hold` is something else - it stays on the keyframe it leaves and the movie is at the next
 * keyframe when it ends, a cut.
 *
 * A KEYFRAME IS A SNAPSHOT
 *
 * A keyframe holds a whole look as well as a view: a copy of everything that was shown when it was
 * made - representations, settings, maps, vectors, annotations - from the screen ("Add keyframe",
 * "Update") or from a snapshot. It is not in the scene selector; the keyframe list is where it
 * lives. Clicking a keyframe shows it as a snapshot is shown: the movie scene then holds that
 * keyframe and nothing of the others, so what is listed and edited is what is seen. Changes made
 * there are the screen's until "Update" puts them in the keyframe.
 *
 * To play or export, the keyframes are compiled into a stage (utils/movieCompile.ts): the movie
 * scene with everything any keyframe shows, faded in and out. It is built when the movie starts
 * and replaced by the keyframe the movie ended on when it stops. The fades and the scene's
 * quantities are worked out from the looks, so the controls for setting those by hand are only
 * there for a movie made before keyframes held looks, which plays over its scene as it always did.
 */

import { useCallback, useMemo, useRef, useState } from "react";
import { useDispatch, useSelector, useStore } from "react-redux";
import { MoorhenStack } from "@/components/interface-base";
import { MoorhenButton, MoorhenPopoverButton, MoorhenSelect, MoorhenSlider, MoorhenTextInput } from "@/components/inputs";
import { MoorhenNumberInput } from "@/components/inputs";
import { RootState } from "@/store";
import { MOVIE_SCENE_ID } from "@/store/userScenesSlice";
import {
    addObjectToMovie, appendKeyframe, clearTrailingMotion, duplicateKeyframe, enqueueSnackbar, removeKeyframe,
    removeObjectFromMovie, reorderKeyframe, selectKeyframe, setMovieFileName, setMovieName, setMoviePlaying, spreadSceneFromKeyframe, updateKeyframe, updateMotion, updateMovieOutput,
    updateObjectOpacity, updateSegment,
} from "@/store";
import { useMoorhenInstance } from "@/InstanceManager";
import { documentDuration, documentFrameCount, movieProblems } from "@/utils/movieDocument";
import { animatedObjects } from "@/utils/movieEditing";
import {
    type CompiledMovie, compileMovie, keyframeFromScreen, keyframeFromSnapshot, lookAt, lookFades, quantitiesOfLook, stageAt, withLook,
} from "@/utils/movieCompile";
import { applySample, captureKeyframe } from "@/utils/sceneKeyframe";
import { drawThenCapture } from "@/utils/keyframeThumbnail";
import {
    fadeableObjects, sceneHostFrom, writeSceneToRenderer,
    type FadeableMapRepresentation, type NamedFadeable, type QuantityRenderer, type SceneHostInputs,
} from "@/utils/sceneHostAdapter";
import { downloadMovie, previewMovie, recordMovieToMp4, type PreviewHandle } from "@/utils/moviePlayer";
import { rebuildsSettled } from "@/utils/bufferRebuilds";
import { MOVIE_EXTENSION, packMovie } from "@/utils/movieContainer";
import { openMovieFile } from "@/utils/openMovieFile";
import { moorhensession } from "@/protobuf/MoorhenSession";
import { doDownload } from "@/utils/utils";
import { keyframePause, withPause } from "@/utils/cameraPath";
import type { Keyframe, Motion, MovieSample } from "@/utils/cameraPath";
import type { MovieDocument } from "@/utils/movieDocument";
import { DEFAULT_QUALITY } from "@/utils/videoBitrate";
import type { VideoQuality } from "@/utils/videoBitrate";
import { SidePanelContainer } from "../utils/SidePanelContainer";

const MOTIONS: Motion["kind"][] = ["move", "hold", "spin", "rock"];

export const MoviePanel = () => {
    const dispatch = useDispatch();
    const store = useStore<RootState>();
    const moorhenInstance = useMoorhenInstance();

    const document = useSelector((state: RootState) => state.movie.document);
    const selected = useSelector((state: RootState) => state.movie.selected);
    // The file this movie was last saved to or opened from. Shown rather than merely recorded:
    // once a movie can be saved and reopened, "which one am I editing" is a real question.
    const fileName = useSelector((state: RootState) => state.movie.fileName);
    // The movie plays in a scene of its own (MOVIE_SCENE_ID)
    const movieScene = useSelector((state: RootState) =>
        state.userScenes.scenes.find(scene => scene.id === MOVIE_SCENE_ID));
    const selectedScene = useSelector((state: RootState) => state.userScenes.selectedScene);
    // What a keyframe can take its look from
    const snapshots = useSelector((state: RootState) => state.userScenes.snapshots);
    const molecules = useSelector((state: RootState) => state.molecules.moleculeList);
    const threeDObjects = useSelector((state: RootState) => state.threeDObjects.objects);
    const displayBuffers = useSelector((state: RootState) => state.glRef.displayBuffers);
    const mapRecords = useSelector((state: RootState) => state.mapRepresentations.representations);

    const [status, setStatus] = useState<string>("");
    // Both: the ref is what stop() is called on, and the flag is what the button renders from.
    // A ref alone would not re-render, so the button would stay saying "Play" while playing.
    const previewRef = useRef<PreviewHandle | null>(null);
    const [playing, setPlaying] = useState<boolean>(false);
    // Saving, opening and exporting all take long enough to need the panel to say so, and none of
    // them should be startable twice.
    const [busy, setBusy] = useState<boolean>(false);
    const openInputRef = useRef<HTMLInputElement | null>(null);
    const glRef = moorhenInstance.getVideoRecorderRef().current?.glRef;

    /**
     * The live scene, in the shape captureKeyframe wants.
     *
     * Rebuilt whenever the scene changes rather than held, because what is fadeable changes as
     * molecules and representations come and go - and a stale host would offer a slider for a
     * representation that has been deleted.
     */
    /**
     * The map representations a movie can fade: those contoured into buffers. Named by their map and
     * style, with the level when a map has more than one.
     */
    const fadeableMaps = useCallback((all = store.getState().mapRepresentations.representations): FadeableMapRepresentation[] => {
        const records = Object.values(all).filter(record => record.visible && record.style !== "slice");
        return records.flatMap(record => {
            const drawn = moorhenInstance.mapDisplay?.getRepresentation(record.id);
            if (!drawn) return [];
            const several = records.filter(other => other.mapUid === record.mapUid).length > 1;
            return [{
                id: record.id,
                label: `${drawn.map.name} · ${record.style === "solid" ? "surface" : record.style === "lit-lines" ? "lit mesh" : "mesh"}`
                    + (several ? ` at ${record.contourLevel.toPrecision(3)}` : ""),
                get fade() { return drawn.fade; },
                setFade: (fade: number) => drawn.setFade(fade),
            }];
        });
    }, [store, moorhenInstance]);

    const hostInputs: SceneHostInputs | null = useMemo(() => glRef ? {
        glRef,
        molecules,
        // From the records as rendered: what can be faded changes with them, as with the molecules'
        mapRepresentations: fadeableMaps(mapRecords),
        threeDObjects,
        displayBuffers,
        // Read at the moment of capture rather than subscribed: a keyframe records what the scene
        // was when the button was pressed.
        get sceneSettings() { return store.getState().sceneSettings; },
        writeScene: () => { /* applying a sample is #163's business; capture does not write. */ },
        redraw: () => glRef.current?.drawScene(),
    } as unknown as SceneHostInputs : null, [glRef, molecules, mapRecords, fadeableMaps, threeDObjects, displayBuffers, store]);

    const fadeable: NamedFadeable[] = useMemo(
        () => hostInputs ? fadeableObjects(hostInputs) : [], [hostInputs]);
    const fadeableById = useMemo(
        () => new Map(fadeable.map(object => [object.id, object])), [fadeable]);

    const keyframes = document.path.keyframes;
    const segments = document.path.segments;
    const problems = movieProblems(document);
    const movieObjects = animatedObjects(document);

    /**
     * The movie compiled: its stage, its fades, and the path the player samples.
     *
     * For a document, not for a render: everything below that shows a keyframe or plays the movie
     * runs across awaits, during which the document it started with may have been replaced. They
     * ask for the store's document as it is then; the last answer is kept, so asking is free
     * until the document changes.
     */
    const compiledCache = useRef<{ document: MovieDocument; compiled: CompiledMovie } | null>(null);
    const compiledFor = useCallback((movie: MovieDocument): CompiledMovie => {
        if (compiledCache.current?.document !== movie) {
            compiledCache.current = { document: movie, compiled: compileMovie(movie) };
        }
        return compiledCache.current.compiled;
    }, []);
    const compiledNow = useCallback(() => compiledFor(store.getState().movie.document), [compiledFor, store]);
    /** Some keyframe has a look of its own, so the movie plays on a stage built from the looks. */
    const hasLooks = useMemo(() => compiledFor(document).stage !== null, [compiledFor, document]);
    /** The scene as the store has it now, not as of the last render: see compiledFor. */
    const hostInputsNow = useCallback((): SceneHostInputs | null => {
        if (!glRef) return null;
        const state = store.getState();
        return {
            glRef,
            molecules: state.molecules.moleculeList,
            mapRepresentations: fadeableMaps(),
            threeDObjects: state.threeDObjects.objects,
            displayBuffers: state.glRef.displayBuffers,
            get sceneSettings() { return store.getState().sceneSettings; },
            writeScene: () => { /* only a movie with looks animates the scene's quantities */ },
            redraw: () => glRef.current?.drawScene(),
        } as unknown as SceneHostInputs;
    }, [glRef, store, fadeableMaps]);

    /**
     * What to do with each frame of a playing movie, beyond the camera.
     *
     * applySample is what puts the fades on the scene, and until now nothing called it outside its
     * tests: playback drove the camera and dropped the opacity half of every sample on the floor,
     * so an authored fade was saved correctly, reloaded correctly, and never seen.
     *
     * The fadeable list is gathered once, when play starts, rather than on every frame. Rebuilding
     * it per frame means walking every molecule's representations and filtering the display buffers
     * sixty times a second, which is the sort of thing this renderer is careful not to do - and the
     * set of objects cannot change while a movie is playing anyway.
     */
    const playbackApplier = (withQuantities: boolean) => {
        // The scene as it is now: the stage may have been built since the last render
        const inputs = hostInputsNow();
        if (!inputs) return undefined;

        // No redraw from inside a fade, which is not an optimisation but a correctness fix.
        //
        // A sample is produced from *inside* drawScene: the renderer ticks the camera at the top
        // of a frame, the controller asks the movie's sampler where to be, and this runs. Setting
        // an opacity normally asks for a redraw - right when a slider moves, catastrophic here,
        // because that redraw re-enters drawScene, which ticks again, which samples again at a
        // slightly later time. During a fade every nested sample differs from the last, so the
        // "unchanged, skip it" guard never fires and the recursion only unwinds once the fade
        // stops changing. A whole segment was being consumed inside one animation frame, which
        // looked like the fade-in being skipped with the odd frame of it flashing past.
        //
        // The player draws every frame itself, so there is nothing to ask for.
        const quiet: SceneHostInputs = {
            ...inputs,
            redraw: () => { /* the player draws */ },
            // The quantities go to the renderer, not the store (see writeSceneToRenderer), and only
            // for a movie with looks, whose keyframes take them from their snapshots. In a movie
            // made in the movie scene they are that scene's, as they always were: its keyframes'
            // captured copies stay unapplied, or changing the scene's background would stop
            // changing the movie's.
            writeScene: withQuantities
                ? scene => writeSceneToRenderer(glRef?.current as unknown as QuantityRenderer, scene)
                : inputs.writeScene,
        };
        const host = sceneHostFrom(quiet);
        const objects = fadeableObjects(quiet);
        const frozen = { ...host, fadeable: () => objects };
        return (sample: MovieSample) => applySample(frozen, sample);
    };

    /**
     * The scene as a keyframe, picture and all.
     *
     * The picture is taken here rather than inside captureKeyframe because captureKeyframe knows
     * nothing about canvases - it takes a host of plain values so it can be tested without a
     * renderer, and a DOM dependency would end that.
     */
    const capture = useCallback(() => {
        if (!hostInputs) return null;
        const keyframe = captureKeyframe(sceneHostFrom(hostInputs));
        const gl = glRef?.current;
        const thumbnail = gl ? drawThenCapture(gl) : undefined;
        return thumbnail ? { ...keyframe, thumbnail } : keyframe;
    }, [hostInputs, glRef]);

    /**
     * Show the movie's scene before playing or exporting: its modes and the representations it
     * fades are the movie's. A movie opened without its session plays over the scene shown.
     * @param explain - Say why the scene changed: true unless the user asked for the switch.
     * @returns False if the scene could not be shown (a scene switch already running).
     */
    const goToMovieScene = async (explain: boolean = true): Promise<boolean> => {
        // A scene switch or a session load is running: the scene may change under the movie
        if (moorhenInstance.userScene.isBusy) return false;
        if (!movieScene || selectedScene === movieScene.id) return true;
        const switched = await moorhenInstance.userScene.select(movieScene.id);
        if (switched && explain) {
            dispatch(enqueueSnackbar({
                message: `Switched to the movie scene. Movie can be modified or played only here.\n`
                        + "Change its settings to change how the movie looks; your other scenes are not affected.",
            variant: "info",
            autoHideDuration: 5000,
            }));
        }
        return switched;
    };

    /** Like goToMovieScene, but the first keyframe creates the scene, as a copy of the one shown */
    const ensureMovieScene = async (): Promise<boolean> => {
        if (movieScene) return goToMovieScene();
        const name = `Movie: ${document.name}`;
        if (!(await moorhenInstance.userScene.createMovieScene(name))) return false;
        dispatch(enqueueSnackbar({
            message: `Created a copy of the current scene, for this movie to play in.\n`
                + "Change its settings to change how the movie looks; your other scenes are not affected.",
            variant: "info",
            autoHideDuration: 5000,
        }));
        return true;
    };

    /**
     * Put a keyframe's look on the stage that is shown: its fades, and what does not interpolate
     * (modes, maps, vectors, annotations). Immediate - nothing is built.
     *
     * The quantities go to the renderer as well as to the store: a movie that was stopped between
     * two keyframes left the renderer between their values, and the store, which still holds the
     * values of the keyframe last reached, would see nothing to send.
     */
    const landOn = (index: number) => {
        const compiled = compiledNow();
        if (!compiled.stage) return;
        const at = Math.max(0, Math.min(index, compiled.looks.length - 1));
        moorhenInstance.userScene.applyMovieLook(compiled.looks[at], compiled.fades[at]);
        const quantities = compiled.movie.keyframes[at]?.scene;
        if (quantities) writeSceneToRenderer(glRef?.current as unknown as QuantityRenderer, quantities);
    };

    /** Say that the movie scene was switched to, the first time something of the movie is shown from another scene */
    const sayArrived = () => {
        dispatch(enqueueSnackbar({
            message: "Switched to the movie scene, which shows the movie's keyframes.\n"
                + "Your other scenes and your snapshots are not affected.",
            variant: "info",
            autoHideDuration: 5000,
        }));
    };

    /**
     * Show a keyframe as a snapshot is shown: the movie scene with that keyframe's look and
     * nothing of the other keyframes'. What it shares with what is on screen is kept, the rest is
     * built or removed - nothing at all when the keyframe is already what is shown, apart from
     * putting back what does not need building (a fade, a setting, a label).
     *
     * A movie without looks shows the movie scene, as it stands.
     * @param say - Say so in the status line while it is being built. Not after an export, whose
     *     result is what the status line has to say.
     * @returns False if it could not be shown (a scene switch already running).
     */
    const showKeyframeLook = async (index: number, say: boolean = true): Promise<boolean> => {
        const look = lookAt(store.getState().movie.document.path.keyframes, index);
        if (!look) return goToMovieScene();
        const scenes = moorhenInstance.userScene;
        if (scenes.isBusy) return false;
        if (scenes.isMovieStageShown(look, true)) {
            scenes.applyMovieLook(look, lookFades(look));
        } else {
            const arriving = store.getState().userScenes.selectedScene !== MOVIE_SCENE_ID;
            if (say) setStatus("Showing the keyframe...");
            const name = `Movie: ${store.getState().movie.document.name}`;
            if (!(await scenes.showMovieStage(look, name))) return false;
            if (say) setStatus("");
            if (arriving) sayArrived();
        }
        // To the renderer too: a movie stopped between two keyframes left it between their values
        writeSceneToRenderer(glRef?.current as unknown as QuantityRenderer, quantitiesOfLook(look));
        return true;
    };

    /**
     * Show the stage the movie plays on, as it is at its first keyframe: everything any keyframe
     * shows, what the first does not faded right out. Built here, from what is on screen: all that
     * the shown keyframe lacks. For playing and exporting only - `showKeyframeLook` puts a keyframe
     * back when the movie stops.
     *
     * A movie without looks plays over the movie scene, as it stands.
     * @returns False if it could not be shown (a scene switch already running).
     */
    const showStage = async (): Promise<boolean> => {
        const compiled = compiledNow();
        if (!compiled.stage) return goToMovieScene();
        const scenes = moorhenInstance.userScene;
        if (scenes.isBusy) return false;
        if (!scenes.isMovieStageShown(compiled.stage)) {
            const arriving = store.getState().userScenes.selectedScene !== MOVIE_SCENE_ID;
            setStatus("Preparing the movie...");
            const name = `Movie: ${store.getState().movie.document.name}`;
            if (!(await scenes.showMovieStage(stageAt(compiled, 0), name))) return false;
            setStatus("");
            if (arriving) sayArrived();
        }
        landOn(0);
        return true;
    };

    /**
     * What is on screen as a keyframe: the view, a copy of everything shown as its look, and a
     * picture. Whatever scene is shown - the keyframe is a copy, as a snapshot is.
     */
    const captureWithLook = (): Keyframe | null => {
        const inputs = hostInputsNow();
        const gl = glRef?.current;
        if (!inputs || !gl) return null;
        // Neither the fades nor the quantities of what is shown: both are read from the look
        const keyframe = keyframeFromScreen(captureKeyframe(sceneHostFrom(inputs)), moorhenInstance.userScene.shownContent());
        const thumbnail = drawThenCapture(gl);
        return thumbnail ? { ...keyframe, thumbnail } : keyframe;
    };

    /** A movie made before keyframes held looks, with keyframes already: it stays as it was made */
    const madeWithoutLooks = !hasLooks && keyframes.length > 0;

    const addFromView = async () => {
        if (!hostInputs) {
            setStatus("No 3D view yet");
            return;
        }
        if (!madeWithoutLooks) {
            const keyframe = captureWithLook();
            if (!keyframe) {
                setStatus("No 3D view yet");
                return;
            }
            dispatch(appendKeyframe(keyframe));
            setStatus(`Keyframe ${keyframes.length + 1} captured`);
            return;
        }
        if (!(await ensureMovieScene())) {
            setStatus("Could not switch to the movie's scene, try again");
            return;
        }
        const keyframe = capture();
        if (!keyframe) {
            setStatus("No 3D view yet");
            return;
        }
        dispatch(appendKeyframe(keyframe));
        setStatus(`Keyframe ${keyframes.length + 1} captured`);
    };

    /**
     * A keyframe made from a snapshot: its camera, and a copy of all it shows as the keyframe's look.
     *
     * The snapshot is copied, so it can be renamed or deleted afterwards. Nothing is switched to
     * make the keyframe - the copy is data - but it is then shown: adding a keyframe and not
     * seeing it would be a strange way to find out it worked.
     */
    const addFromSnapshot = async (snapshotId: string) => {
        const snapshot = snapshots.find(scene => scene.id === snapshotId);
        const keyframe = snapshot?.content ? keyframeFromSnapshot(snapshot.content, snapshot.name) : null;
        if (!keyframe) {
            setStatus("That snapshot has no view to make a keyframe from");
            return;
        }
        // A movie made in the movie scene, before keyframes held looks, keeps it: the scene
        // becomes the look of its first keyframe, which the keyframes after it keep until this
        // new one. Without this they would all take the snapshot's look.
        if (madeWithoutLooks) {
            const movieLook = moorhenInstance.userScene.movieSceneContent();
            if (movieLook) dispatch(updateKeyframe({ index: 0, keyframe: withLook(keyframes[0], movieLook, movieScene?.name) }));
        }
        dispatch(appendKeyframe(keyframe));
        setStatus(`Keyframe ${keyframes.length + 1} added from "${snapshot.name}"`);
        await goTo(keyframes.length);
    };

    const updateFromView = async (index: number) => {
        if (hasLooks) {
            // The keyframe becomes what is on screen, view and look: as a snapshot taken again. How
            // long the movie stays there is the movie's, and kept.
            const keyframe = captureWithLook();
            const current = store.getState().movie.document.path.keyframes[index];
            if (!keyframe || !current) return;
            dispatch(updateKeyframe({ index, keyframe: withPause(keyframe, keyframePause(current)) }));
            dispatch(selectKeyframe(index));
            setStatus(`Keyframe ${index + 1} updated to what is shown`);
            return;
        }
        if (!(await ensureMovieScene())) {
            setStatus("Could not switch to the movie's scene, try again");
            return;
        }
        const keyframe = capture();
        if (!keyframe) return;
        // The view and what is shown change; how long the movie stays there does not
        const pause = keyframePause(store.getState().movie.document.path.keyframes[index]);
        dispatch(updateKeyframe({ index, keyframe: withPause(keyframe, pause) }));
        setStatus(`Keyframe ${index + 1} updated to this view`);
    };

    /**
     * Put the camera where a keyframe says, so it can be judged and corrected.
     *
     * Through a hold rather than by writing the camera directly, for the same reason a movie does:
     * the camera has one owner. `restoreView` is false here - the whole point is to land on the
     * keyframe and stay there - and the hold is released immediately, which leaves the view where
     * it was put and hands the camera back to whatever wants it next.
     */
    const goTo = async (index: number) => {
        // From the store, not from this render: a keyframe added a moment ago is shown at once
        const keyframe = store.getState().movie.document.path.keyframes[index];
        const gl = glRef?.current;
        if (!keyframe || !gl) return;
        const selectedBefore = store.getState().movie.selected;
        dispatch(selectKeyframe(index));

        // Its look first: the keyframe alone, as a snapshot is shown. Not while the movie plays -
        // the stage is shown then, and the player is putting looks on it itself.
        const withLooks = compiledNow().stage !== null;
        if (withLooks) {
            if (previewRef.current) return;
            if (!(await showKeyframeLook(index))) {
                // Not shown (another keyframe is still being built): the selected keyframe stays the
                // one on screen, rather than one that is not
                if (store.getState().movie.selected === index) dispatch(selectKeyframe(selectedBefore));
                setStatus("Could not show the movie's scene, try again");
                return;
            }
        }

        // Through moveCameraTo rather than a movie hold, which is what this used to do and was
        // wrong twice over.
        //
        // A hold *acquires* the camera, and acquiring supersedes whatever was driving it. That is
        // right for a movie, which is meant to take over, and wrong for a button that should put
        // the view somewhere and get out of the way - it cancelled any move in flight and left the
        // camera between owners. moveCameraTo instead declines when another driver is active.
        //
        // And its instant branch redraws. The hold did not, so the camera was moved and the screen
        // was not: the view only caught up when something else happened to cause a frame, which
        // from the outside looked like the button doing nothing until the mouse entered the canvas.
        const controller = gl.cameraController;
        const previousPolicy = controller.slabPolicy;
        // The keyframe's own slab, not one re-derived from its zoom by the auto policy. The policy
        // is a plain field that is consulted on the next write, so putting it back straight away
        // costs nothing here and leaves the user's auto-clip setting in force for whatever they do
        // next.
        controller.slabPolicy = { kind: "manual" };
        try {
            gl.moveCameraTo({
                // Copied element by element: these come out of Redux, which freezes state in
                // development, and the camera writes its arrays in place.
                quat: [keyframe.quat[0], keyframe.quat[1], keyframe.quat[2], keyframe.quat[3]],
                origin: [keyframe.origin[0], keyframe.origin[1], keyframe.origin[2]],
                zoom: keyframe.zoom,
                clipFront: keyframe.clipFront,
                clipBack: keyframe.clipBack,
                fogFront: keyframe.fogFront,
                fogBack: keyframe.fogBack,
            }, { kind: "instant" });
        } finally {
            controller.slabPolicy = previousPolicy;
        }

        // And the fades. Opening a keyframe should show the keyframe, not its camera angle over
        // whatever the scene happens to be faded to - otherwise judging a fade means pressing Play
        // and watching it go past.
        //
        // Only what this keyframe names, which is the rule playback follows too: an object the
        // movie says nothing about is the scene's business, not the movie's.
        if (!withLooks) {
            const fades = keyframe.opacity ?? {};
            fadeable.forEach(object => {
                const wanted = fades[object.id];
                if (wanted !== undefined && object.opacity !== wanted) object.setOpacity(wanted);
            });
            return;
        }

        // A keyframe made from a snapshot, or given another keyframe's look, has no picture until
        // it has been shown: this is the first time. Once what the look switched has reached the renderer (its vectors,
        // annotations and 3D objects rebuilt), and only if the keyframe is still the one that
        // was asked for - and still the one on screen: another clicked meanwhile is selected, and
        // may be half built.
        if (keyframe.thumbnail) return;
        await rebuildsSettled(store);
        if (store.getState().movie.document.path.keyframes[index] !== keyframe) return;
        if (store.getState().movie.selected !== index || moorhenInstance.userScene.isBusy || previewRef.current) return;
        const thumbnail = drawThenCapture(gl);
        if (thumbnail) dispatch(updateKeyframe({ index, keyframe: { ...keyframe, thumbnail } }));
    };

    const play = async () => {
        if (previewRef.current) {
            previewRef.current.stop();
            return;
        }
        if (!glRef?.current) {
            setStatus("No 3D view yet");
            return;
        }
        // Segments, not keyframes: one keyframe with a motion under it is a movie - that is what
        // the trailing slot is for - and a list of keyframes with nothing between them is not.
        if (segments.length === 0) {
            setStatus("Nothing to play yet. Add a keyframe to move to, or a motion to end on.");
            return;
        }
        // From its first keyframe, on its stage if it has looks
        if (!(await showStage())) {
            setStatus("Could not switch to the movie's scene, try again");
            return;
        }
        const compiled = compiledNow();
        const withLooks = compiled.stage !== null;
        let endedOn: number | null = null;
        try {
            const handle = previewMovie(glRef, compiled.movie, {
                onSample: playbackApplier(withLooks),
                // What does not interpolate changes on reaching a keyframe
                onStep: withLooks
                    ? index => moorhenInstance.userScene.applyMovieLook(compiled.looks[index])
                    : undefined,
                // Stay where the movie ends. previewMovie restores the view by
                // default, which is right for "show me this once"; here the playing is the work,
                // and snapping back to wherever Play was pressed reads as the movie undoing
                // itself.
                restoreView: false,
                onProgress: (seconds, total) =>
                    setStatus(`Playing ${seconds.toFixed(1)}s of ${total.toFixed(1)}s`),
            });
            previewRef.current = handle;
            setPlaying(true);
            dispatch(setMoviePlaying(true));
            const { keyframe } = await handle.finished;
            // Exactly on the keyframe it ended on (or was stopped on), store and renderer agreeing
            if (withLooks) {
                landOn(keyframe);
                endedOn = keyframe;
            }
            setStatus("Played");
        } finally {
            previewRef.current = null;
            setPlaying(false);
            dispatch(setMoviePlaying(false));
        }
        // The stage was for playing: what stays on screen is the keyframe the movie ended on, alone
        // (the scene cannot change while a movie plays, so only now). The view is left where the
        // movie left it, which is that keyframe's unless it was stopped on the way.
        if (endedOn !== null) {
            dispatch(selectKeyframe(endedOn));
            setStatus((await showKeyframeLook(endedOn)) ? "Played" : "Played. Click a keyframe to show it alone.");
        }
    };

    /**
     * Give every keyframe what this one shows, each keeping its view: for a movie that is one look
     * seen from several places, changed in one of them. Their pictures are of what they showed
     * before, so they go, and are taken again when each is next shown.
     */
    const lookToAll = (index: number) => {
        const all = store.getState().movie.document.path.keyframes;
        const look = lookAt(all, index);
        if (!look) return;
        all.forEach((keyframe, at) => {
            if (at === index) return;
            const { thumbnail: _thumbnail, lookName: _lookName, opacity: _opacity, ...rest } = keyframe;
            dispatch(updateKeyframe({ index: at, keyframe: withLook(rest, look, all[index].lookName) }));
        });
        setStatus(`Every keyframe shows what keyframe ${index + 1} shows`);
    };

    /**
     * The movie and the scene it was authored against, as one file.
     *
     * The session goes in. A movie without one is a few kilobytes of camera path that needs the
     * right scene already open to mean anything; with one it opens anywhere, which is what makes
     * it a saved movie rather than a note to self. The three lines that fetch and encode the
     * session are the ones ManageSession uses to write a .pb, so what lands in the container is
     * exactly what loadSessionFromArrayBuffer reads back.
     */
    /** A file name from the movie's name, safe on every platform this lands on. */
    const baseName = () => (document.name || "moorhen_movie").replace(/[^\w.-]+/g, "_");

    /** Fetch the session, pack it with the document, and hand the user the file. */
    const writeMovieFile = async (name: string): Promise<number> => {
        setStatus("Fetching the session...");
        const timeCapsule = moorhenInstance.getTimeCapsuleRef().current;
        // Without the session's own copy of the movie: the file holds the movie beside the session
        const { movieData: _movieData, ...sessionData } = await timeCapsule.fetchSession(true);
        const sessionBytes = moorhensession.Session
            .encode(moorhensession.Session.fromObject(sessionData)).finish();

        setStatus("Packing...");
        const blob = await packMovie(
            { movie: document, session: sessionBytes },
            { type: "blob", writtenBy: "Moorhen" }) as Blob;

        doDownload([blob], `${name}${MOVIE_EXTENSION}`);
        dispatch(setMovieFileName(`${name}${MOVIE_EXTENSION}`));
        return blob.size;
    };

    const saveMovie = async () => {
        setBusy(true);
        try {
            const size = await writeMovieFile(baseName());
            setStatus(`Saved ${(size / 1e6).toFixed(2)} MB`);
        } catch (err) {
            console.error(err);
            setStatus(`Could not save: ${err instanceof Error ? err.message : String(err)}`);
        } finally {
            setBusy(false);
        }
    };

    /**
     * A movie file, opened.
     *
     * The work is in openMovieFile, shared with File -> Open and with dropping a .mhm on the
     * window, so that all three ways in restore the scene, load the document and show the panel in
     * the same order. This button only has to say what happened.
     */
    const openMovie = async (file: File) => {
        setBusy(true);
        try {
            setStatus((await openMovieFile(file, moorhenInstance, setStatus)).message);
        } finally {
            setBusy(false);
        }
    };

    /**
     * The movie, rendered out as an MP4.
     *
     * Refused outright when the document has problems, rather than started and failed somewhere in
     * the middle: an odd output width is rejected by some encoders and silently cropped by others,
     * and finding that out after waiting for a render is the worst way to learn it.
     */
    const exportMovie = async () => {
        if (problems.length > 0) {
            setStatus(`Cannot export: ${problems.join("; ")}`);
            return;
        }
        if (!glRef?.current) {
            setStatus("No 3D view yet");
            return;
        }
        if (!(await showStage())) {
            setStatus("Could not switch to the movie's scene, try again");
            return;
        }
        const compiled = compiledNow();
        const withLooks = compiled.stage !== null;
        // The first frame is drawn with the first keyframe's vectors, annotations and 3D objects
        if (withLooks) await rebuildsSettled(store);
        setBusy(true);
        dispatch(setMoviePlaying(true));
        try {
            const result = await recordMovieToMp4(glRef, compiled.movie, {
                onSample: playbackApplier(withLooks),
                // Awaited by the export: no frame is drawn before the keyframe's objects are
                onStep: withLooks
                    ? async index => {
                          moorhenInstance.userScene.applyMovieLook(compiled.looks[index]);
                          await rebuildsSettled(store);
                      }
                    : undefined,
                mapDisplay: moorhenInstance.mapDisplay,
                width: document.output.width,
                height: document.output.height,
                fps: document.output.fps,
                quality: document.output.quality ?? DEFAULT_QUALITY,
                onProgress: (done, total) => {
                    if (done % 10 === 0 || done === total) {
                        setStatus(`Rendering frame ${done} of ${total}...`);
                    }
                },
            });
            dispatch(setMoviePlaying(false));
            const name = baseName();
            downloadMovie(result.blob, `${name}.mp4`);

            // And the movie file beside it, unasked.
            //
            // An MP4 is a finished thing that cannot be edited back into the movie that made it.
            // Rendering is also exactly the moment someone discovers a shot they want two seconds
            // longer - so the version that produced this MP4, scene and all, is worth having
            // without having had the foresight to press Save first. It is a few megabytes against
            // a render that just took minutes.
            let saved = "";
            try {
                setStatus("Saving the movie beside it...");
                const size = await writeMovieFile(name);
                saved = `, saved as ${name}${MOVIE_EXTENSION} (${(size / 1e6).toFixed(1)} MB)`;
            } catch (err) {
                // The MP4 is already written and downloaded. Failing to also save the editable
                // version is worth saying, and not worth reporting as a failed export.
                console.error(err);
                saved = `. The movie file could not be saved alongside it: `
                    + `${err instanceof Error ? err.message : String(err)}`;
            }

            setStatus(
                `${result.frames} frames, ${result.width}x${result.height}, ` +
                `${(result.blob.size / 1e6).toFixed(1)} MB, rendered in ` +
                `${result.elapsedSeconds.toFixed(1)}s${saved}`);
        } catch (err) {
            console.error(err);
            setStatus(`Could not export: ${err instanceof Error ? err.message : String(err)}`);
        } finally {
            dispatch(setMoviePlaying(false));
            // The view is put back by the export; the stage is replaced by the selected keyframe, alone
            if (withLooks) await showKeyframeLook(store.getState().movie.selected ?? 0, false).catch(err => console.error(err));
            setBusy(false);
        }
    };

    /** The snapshots a keyframe can be made from: those with a view (all of them, unless a file was edited by hand). */
    const snapshotsWithView = snapshots.filter(snapshot => snapshot.content?.camera);

    const keyframeCard = (index: number) => {
        const keyframe = keyframes[index];
        const isSelected = selected === index;
        // Only what this keyframe actually animates, with a picker to introduce more. A molecule
        // with ribbons, bonds and a surface would otherwise put three rows in every card whether
        // or not the movie touches them.
        const faded = Object.keys(keyframe.opacity ?? {}).sort();

        return (
            <div
                key={index}
                className="moorhen__movie-keyframe"
                // The whole card opens the frame. A "Go to" button beside "Update" and "Delete"
                // read as a third thing you might do to the keyframe, when it is really the one
                // thing you do with it; clicking the card is what people try first anyway.
                onClick={() => void goTo(index)}
                style={{
                    border: isSelected ? "2px solid var(--moorhen-primary, #3f51b5)" : "1px solid #ccc",
                    borderRadius: "6px", padding: "0.5rem", marginBottom: "0.25rem",
                    cursor: isSelected ? "default" : "pointer",
                }}
            >
                <div style={{ display: "flex", alignItems: "center", gap: "0.25rem" }}>
                    <strong style={{ flex: 1 }}>Keyframe {index + 1}</strong>
                    {/* Buttons inside a clickable card have to stop the click reaching it, or
                        deleting a keyframe would first open it. */}
                    <MoorhenButton
                        disabled={busy || playing}
                        tooltip={hasLooks
                            ? "Make this keyframe what is shown now: the view and everything in it"
                            : "Make this keyframe the current view"}
                        onClick={event => { event.stopPropagation(); void updateFromView(index); }}
                    >
                        Update
                    </MoorhenButton>
                    {/* A second keyframe exactly here. The companion to a motion that ends where
                        it began: after a spin the camera is back where it started, so carrying on
                        somewhere else needs a keyframe at that same place to leave from. Cloning
                        is how you get one without having to put the view back by hand. */}
                    <MoorhenButton onClick={event => { event.stopPropagation(); dispatch(duplicateKeyframe(index)); }}>
                        Clone
                    </MoorhenButton>
                    <MoorhenButton
                        variant="danger"
                        onClick={event => { event.stopPropagation(); dispatch(removeKeyframe(index)); }}
                    >
                        Delete
                    </MoorhenButton>
                </div>

                {keyframe.thumbnail ? (
                    <img
                        src={keyframe.thumbnail}
                        alt={`Keyframe ${index + 1}`}
                        // Full width of the card, its own aspect ratio, and never a drag target -
                        // the card beneath it is what responds to a click.
                        style={{
                            display: "block", width: "100%", height: "auto",
                            borderRadius: "4px", pointerEvents: "none",
                        }}
                        draggable={false}
                    />
                ) : (
                    // A movie written by hand, opened from an older file, or a shot whose picture
                    // could not be taken. The numbers are poor but they are not nothing.
                    <div style={{ fontSize: "0.75rem", opacity: 0.75 }}>
                        zoom {keyframe.zoom.toFixed(3)} · centre{" "}
                        {keyframe.origin.map(value => (-value).toFixed(1)).join(", ")}
                    </div>
                )}

                {/* Where its look is from, when that is worth saying: a snapshot, by name, or the
                    keyframe before - a keyframe of an older movie that only moved the camera. One
                    taken from the screen is its own picture. */}
                {hasLooks && (keyframe.lookName !== undefined || !keyframe.look) && (
                    <div style={{ fontSize: "0.8rem", opacity: 0.8, marginTop: "0.25rem" }}>
                        {keyframe.look ? `From snapshot: ${keyframe.lookName}` : "Shows what the keyframe before shows"}
                    </div>
                )}

                {isSelected && (
                    <MoorhenStack>
                        <div style={{ display: "flex", gap: "0.25rem", alignItems: "center" }}>
                            {/* One keyframe given to the others: all it shows, or, in a movie made
                                before keyframes held looks, its scene quantities. */}
                            {hasLooks ? (
                                keyframes.length > 1 && (
                                    <MoorhenButton
                                        disabled={busy || playing}
                                        tooltip="Give every keyframe what this one shows. Each keeps its view."
                                        onClick={event => { event.stopPropagation(); lookToAll(index); }}
                                    >
                                        Look to all
                                    </MoorhenButton>
                                )
                            ) : (
                                <MoorhenButton onClick={event => { event.stopPropagation(); dispatch(spreadSceneFromKeyframe(index)); }}>
                                    Scene to all
                                </MoorhenButton>
                            )}
                            <span style={{ flex: 1 }} />
                            <MoorhenButton
                                type="icon-only"
                                icon="MatSymArrowUpward"
                                disabled={index === 0}
                                onClick={event => { event.stopPropagation(); dispatch(reorderKeyframe({ from: index, to: index - 1 })); }}
                            />
                            <MoorhenButton
                                type="icon-only"
                                icon="MatSymArrowDownward"
                                disabled={index === keyframes.length - 1}
                                onClick={event => { event.stopPropagation(); dispatch(reorderKeyframe({ from: index, to: index + 1 })); }}
                            />
                        </div>

                        {/* Fades set by hand, for a movie made in the movie scene. In a movie
                            with looks, what is seen at a keyframe is what its snapshot shows. */}
                        {!hasLooks && faded.map(id => (
                            <div key={id} style={{ display: "flex", alignItems: "center", gap: "0.25rem" }}
                                 onClick={event => event.stopPropagation()}>
                                <MoorhenSlider
                                    sliderTitle={fadeableById.get(id)?.label ?? `${id.slice(0, 8)} (not in this scene)`}
                                    minVal={0}
                                    maxVal={1}
                                    decimalPlaces={2}
                                    value={keyframe.opacity?.[id] ?? 1}
                                    setValue={value => {
                                        // Present at every keyframe first, solid where it is not
                                        // already mentioned. An object the movie animates at one
                                        // keyframe and not the next is not interpolated between
                                        // them - it is set at one and left alone at the other - so
                                        // fading it here and saying nothing elsewhere means it
                                        // simply stays faded for the rest of the movie. Filling
                                        // the gaps with 1 is what makes this a fade rather than a
                                        // one-way change, and introduceObject only fills gaps, so
                                        // keyframes that already say something keep saying it.
                                        dispatch(addObjectToMovie({ id, value: 1 }));
                                        dispatch(updateObjectOpacity({ index, id, value: value as number }));
                                        // And show it. The slider edits the movie, which is a
                                        // description of what will happen later; without this the
                                        // control appeared to do nothing until you pressed Play.
                                        // The keyframe being edited is the one on screen, so
                                        // applying it live is both honest and what you want.
                                        fadeableById.get(id)?.setOpacity(value as number);
                                    }}
                                />
                                <MoorhenButton
                                    type="icon-only"
                                    icon="MatSymClose"
                                    variant="danger"
                                    onClick={event => {
                                        event.stopPropagation();
                                        // Out of the movie entirely, so the scene has it back:
                                        // put it back to solid rather than leaving it wherever the
                                        // fade had got to.
                                        dispatch(removeObjectFromMovie(id));
                                        fadeableById.get(id)?.setOpacity(1);
                                    }}
                                />
                            </div>
                        ))}

                        {/* Wrapped rather than given its own handler: MoorhenSelect takes no
                            onClick, and a select inside a clickable card must not re-open it. */}
                        {!hasLooks && (
                        <div onClick={event => event.stopPropagation()}>
                        {/* An empty picker is indistinguishable from a broken one, so say which.
                            There are two ways to have nothing to offer and they want different
                            answers. */}
                        {fadeable.length === 0 ? (
                            <span style={{ fontSize: "0.8rem", opacity: 0.8 }}>
                                {glRef?.current?.supportsObjectFading === false
                                    ? "This browser is using WebGL1, where objects cannot be faded."
                                    : "Nothing here can be faded yet. Load a molecule, or add a mesh object."}
                            </span>
                        ) : fadeable.every(object => movieObjects.includes(object.id)) ? (
                            <span style={{ fontSize: "0.8rem", opacity: 0.8 }}>
                                Every object in the scene is already in the movie.
                            </span>
                        ) : (
                        <MoorhenSelect
                            label="Fade an object"
                            value=""
                            onChange={event => {
                                const id = event.target.value;
                                if (!id) return;
                                // Introduced at the opacity it has right now, at every keyframe,
                                // so that picking an object changes nothing about how the movie
                                // looks. It used to go in at zero everywhere, which meant
                                // choosing an object made it vanish from every keyframe but this
                                // one - a surprising amount to happen on a selection.
                                //
                                // Every keyframe, because an object the movie mentions at one and
                                // not the next is not interpolated between them.
                                dispatch(addObjectToMovie({ id, value: fadeableById.get(id)?.opacity ?? 1 }));
                            }}
                        >
                            <option value="">Choose...</option>
                            {fadeable
                                .filter(object => !movieObjects.includes(object.id))
                                .map(object => (
                                    <option key={object.id} value={object.id}>{object.label}</option>
                                ))}
                        </MoorhenSelect>
                        )}
                        </div>
                        )}
                    </MoorhenStack>
                )}
            </div>
        );
    };

    /**
     * What happens from this keyframe onwards.
     *
     * Shown under every keyframe, the last one included, which is the point. A segment used to
     * appear only where there was a keyframe after it, so "spin here for five seconds" was
     * reachable only by adding a keyframe nobody wanted, and a movie that is one shot spinning
     * could not be expressed at all - the control for it existed but had nowhere to appear.
     *
     * Under the last keyframe the row starts empty and offers "ends here", because a movie that
     * stops when its last shot arrives is the ordinary case and should not have to be chosen.
     * `move` is disabled there: a move is defined by where it is going, and there is nowhere.
     */
    /** How long the movie stays on a keyframe once it is there. From the store: the row's own keyframe may be a render behind. */
    const setPause = (index: number, seconds: number) => {
        const current = store.getState().movie.document.path.keyframes[index];
        if (current) dispatch(updateKeyframe({ index, keyframe: withPause(current, seconds) }));
    };
    const setPauseOnAll = (seconds: number) => {
        store.getState().movie.document.path.keyframes.forEach((keyframe, index) => {
            if (keyframePause(keyframe) !== seconds) dispatch(updateKeyframe({ index, keyframe: withPause(keyframe, seconds) }));
        });
        setStatus(seconds > 0 ? `Every keyframe paused on for ${seconds.toFixed(1)}s` : "No keyframe paused on");
    };

    const segmentRow = (index: number) => {
        const segment = segments[index];
        const isTrailing = index === keyframes.length - 1;
        if (!segment && !isTrailing) return null;
        const pause = keyframePause(keyframes[index]);
        const samePauseEverywhere = keyframes.every(keyframe => keyframePause(keyframe) === pause);

        return (
            <div
                key={`segment-${index}`}
                style={{
                    display: "flex", alignItems: "center", gap: "0.25rem",
                    padding: "0.25rem 1rem", marginBottom: "0.25rem",
                    borderLeft: "3px solid #bbb",
                }}
            >
                {/* The keyframe's, shown with what leads away from it: stay this long, then go.
                    Zero is not staying, which is how a movie made before this plays. */}
                <MoorhenNumberInput
                    label="Pause"
                    width="3.2rem"
                    decimalDigits={1}
                    allowNegativeValues={false}
                    tooltip="Seconds the movie stays on this keyframe once it is there, before going on"
                    value={pause}
                    setValue={value => setPause(index, value)}
                />
                {/* Only beside a pause there is: on every row it would be a button per keyframe
                    for something done once */}
                {pause > 0 && !samePauseEverywhere && (
                    <MoorhenButton
                        tooltip={`Pause for ${pause.toFixed(1)}s on every keyframe`}
                        onClick={() => setPauseOnAll(pause)}
                    >
                        to all
                    </MoorhenButton>
                )}
                {segment && (
                    <MoorhenNumberInput
                        label={pause > 0 ? "then" : "s"}
                        width="4rem"
                        decimalDigits={1}
                        value={segment.seconds}
                        setValue={value => {
                            dispatch(updateSegment({ index, change: { seconds: value } }));
                        }}
                    />
                )}
                <MoorhenSelect
                    inline
                    value={segment?.motion.kind ?? ""}
                    onChange={event => {
                        const kind = event.target.value;
                        // The empty choice is only offered at the end, and it is how a trailing
                        // motion is taken away again: whatever this dropdown can add, it has to be
                        // able to remove.
                        if (!kind) dispatch(clearTrailingMotion());
                        else dispatch(updateMotion({ index, motion: { kind } as Motion }));
                    }}
                >
                    {isTrailing && <option value="">ends here</option>}
                    {MOTIONS.map(kind => (
                        <option
                            key={kind}
                            value={kind}
                            // A move needs a destination. Left visible rather than filtered out so
                            // that the four motions are always the same four in the same order.
                            disabled={isTrailing && kind === "move"}
                        >
                            {kind}
                        </option>
                    ))}
                </MoorhenSelect>
                {isTrailing && segment && (
                    <span style={{ fontSize: "0.75rem", opacity: 0.7 }}>then ends</span>
                )}
            </div>
        );
    };

    return (
        <SidePanelContainer title="Movie">
            {/* The panel's own breathing room. The container puts no padding inside the title
                bar's sibling, so without this the name box sits flush against the grey heading
                and reads as part of it. */}
            {/* One stack with a gap, rather than seven hand-rolled flex divs with none. The stack
                sets no gap by default, so every child used to sit flush against the next and the
                spacing came from whatever ad-hoc margin each happened to carry - which is why the
                name box touched the heading and the buttons touched the first keyframe. */}
            <MoorhenStack gap="0.6rem" style={{ padding: "0.6rem 0.5rem 0 0.5rem" }}>
                <MoorhenStack direction="row" align="center" gap="0.25rem" flex={0}>
                    <div style={{ flex: 1, minWidth: 0 }}>
                        <MoorhenTextInput
                            label="Name"
                            text={document.name}
                            setText={name => dispatch(setMovieName(name))}
                        />
                    </div>
                    {/* A popover rather than something that unfolds in place. A gear says
                        "settings live elsewhere", and MoorhenPopoverButton defaults its icon to
                        this very gear - so a popover is what this codebase already means by one.
                        The four fields are real inputs inside it, so nothing about editing them
                        gets harder, and the panel below does not jump about when it opens. */}
                    <MoorhenPopoverButton
                        icon="MatSymSettings"
                        // No `label`: MoorhenButton renders one as text inside the button whatever
                        // its type, which would put "Output" beside the gear. The error boundary
                        // falls back to the tooltip for its name.
                        tooltip="Output settings"
                        popoverPlacement="bottom"
                        popoverContent={
                            <MoorhenStack gap="0.75rem" style={{ padding: "0.25rem" }}>
                                {/* `integer` rather than decimalDigits={0}: all three of these
                                    are counts of whole things - frames and pixels - and the prop
                                    says so, as well as stepping the spinners by one instead of by
                                    a hundredth. They were reading "1920.00 pixels". */}
                                <MoorhenStack direction="row" align="center" gap="0.25rem" flex={0}>
                                    <MoorhenNumberInput
                                        label="fps" width="4rem" integer value={document.output.fps}
                                        setValue={fps => { dispatch(updateMovieOutput({ fps })); }}
                                    />
                                    <MoorhenNumberInput
                                        label="width" width="5rem" integer value={document.output.width}
                                        setValue={width => { dispatch(updateMovieOutput({ width })); }}
                                    />
                                    <MoorhenNumberInput
                                        label="height" width="5rem" integer value={document.output.height}
                                        setValue={height => { dispatch(updateMovieOutput({ height })); }}
                                    />
                                </MoorhenStack>
                                {/* The same three presets as "Record the screen", and the same
                                    arithmetic behind them: the bitrate is worked out from the
                                    frame, so raising the size above raises the bits to go with it. */}
                                <MoorhenSelect
                                    label="Quality"
                                    value={document.output.quality ?? DEFAULT_QUALITY}
                                    onChange={event =>
                                        dispatch(updateMovieOutput({ quality: event.target.value as VideoQuality }))}
                                >
                                    <option value="low">Low (smaller file)</option>
                                    <option value="medium">Medium</option>
                                    <option value="high">High (larger file)</option>
                                </MoorhenSelect>
                            </MoorhenStack>
                        }
                    />
                </MoorhenStack>

                {/* Two lines rather than one long one: what the movie is, then where it lives.
                    Run together they were a single run of small print that nobody reads. */}
                <MoorhenStack gap="0.15rem" flex={0}>
                    <div style={{ fontSize: "0.95rem" }}>
                        {keyframes.length} keyframes · {documentDuration(document).toFixed(1)}s ·{" "}
                        {documentFrameCount(document)} frames at {document.output.fps}fps
                    </div>
                    <div style={{ fontSize: "0.95rem", opacity: 0.7, textAlign: "right" }}
                         title={fileName ? "The file this movie was last saved to or opened from" : undefined}>
                        {fileName ?? "Not saved yet"}
                    </div>
                </MoorhenStack>

                {/* Where the movie plays: its own scene, holding its shadows, SSAO, edge
                    detection and depth blur, and the representations it fades */}
                <MoorhenStack direction="row" align="center" gap="0.25rem" flex={0}>
                    <div style={{ flex: 1, fontSize: "0.95rem" }}>
                        {hasLooks
                            ? `Scene: ${movieScene?.name ?? "the movie's"}, built from the keyframes' snapshots`
                            : movieScene
                              ? `Scene: ${movieScene.name}`
                              : document.path.keyframes.length > 0
                                ? "Scene: not in this session, plays over the current scene"
                                : "Scene: created with the first keyframe"}
                    </div>
                    {hasLooks ? (
                        <MoorhenButton
                            onClick={() => void goTo(selected ?? 0)}
                            disabled={(!!movieScene && selectedScene === movieScene.id) || busy || playing}
                            tooltip="Show the movie's scene, at the selected keyframe"
                        >
                            Go to scene
                        </MoorhenButton>
                    ) : (
                        <MoorhenButton
                            onClick={() => goToMovieScene(false)}
                            disabled={!movieScene || selectedScene === movieScene.id || busy || playing}
                            tooltip="Show the movie's scene, to change how the movie looks"
                        >
                            Go to scene
                        </MoorhenButton>
                    )}
                </MoorhenStack>

                {problems.length > 0 && (
                    <div style={{ fontSize: "0.85rem", color: "var(--moorhen-warning, #b26a00)" }}>
                        {problems.join("; ")}
                    </div>
                )}
                {status && <div style={{ fontSize: "0.85rem", opacity: 0.8 }}>{status}</div>}

                {/* Three jobs, three groups, in the order they are done: build the movie, watch
                    it, then get it out. Lumping Play in with "Add keyframe" and Export in with
                    the file buttons made each row a list of unrelated things.

                    "Add keyframe from this view" said where the shot comes from, which is the one
                    thing the button cannot help being - there is nowhere else it could come from.
                    The tooltip keeps the explanation for anyone who wants it. */}
                <MoorhenButton
                    onClick={addFromView}
                    disabled={busy || playing}
                    tooltip={madeWithoutLooks
                        ? "Capture the current view as a new keyframe"
                        : "Capture what is shown now as a new keyframe: the view and everything in it"}
                >
                    Add keyframe
                </MoorhenButton>

                {/* A keyframe copied from a snapshot instead of from the screen. Listed even with
                    nothing to list, saying where snapshots come from - an absent control teaches
                    nobody that it exists. */}
                {snapshotsWithView.length > 0 ? (
                    <MoorhenSelect
                        label="Add keyframe from snapshot"
                        value=""
                        disabled={busy || playing}
                        onChange={event => {
                            const id = event.target.value;
                            if (id) void addFromSnapshot(id);
                        }}
                    >
                        <option value="">Choose...</option>
                        {snapshotsWithView.map(snapshot => (
                            <option key={snapshot.id} value={snapshot.id}>{snapshot.name}</option>
                        ))}
                    </MoorhenSelect>
                ) : (
                    <span style={{ fontSize: "0.8rem", opacity: 0.8 }}>
                        A snapshot (scene selector) can be added as a keyframe too.
                    </span>
                )}

                <MoorhenStack direction="row" align="center" gap="0.25rem" flex={0}>
                    <MoorhenButton onClick={play}>{playing ? "Stop" : "Play"}</MoorhenButton>
                    <MoorhenButton onClick={exportMovie} disabled={busy || problems.length > 0}>
                        Export MP4…
                    </MoorhenButton>
                    <span style={{ flex: 1 }} />
                    <MoorhenButton onClick={() => openInputRef.current?.click()} disabled={busy}>
                        Open…
                    </MoorhenButton>
                    <MoorhenButton onClick={saveMovie} disabled={busy}>Save…</MoorhenButton>
                </MoorhenStack>

                <input
                    ref={openInputRef}
                    type="file"
                    accept={MOVIE_EXTENSION}
                    style={{ display: "none" }}
                    onChange={event => {
                        const file = event.target.files?.[0];
                        // Cleared so that choosing the same file twice still fires a change, which
                        // is exactly what reopening a movie you have just saved wants to do.
                        event.target.value = "";
                        if (file) void openMovie(file);
                    }}
                />



                {!glRef?.current?.supportsObjectFading && (
                    <div style={{ fontSize: "0.8rem", color: "var(--moorhen-warning, #b26a00)" }}>
                        This browser is using WebGL1, where objects cannot be faded. The camera
                        will move; opacity will have no effect.
                    </div>
                )}

                {/* The list of shots is the other half of the panel, so it starts with a visible
                    break rather than butting straight up against the buttons. */}
                <MoorhenStack gap="0.25rem" style={{ marginTop: "0.5rem" }}>
                {keyframes.length === 0
                    ? <span>No keyframes yet. Set up a view and add one.</span>
                    : keyframes.map((_, index) => (
                        <div key={`frame-${index}`}>
                            {keyframeCard(index)}
                            {segmentRow(index)}
                        </div>
                    ))}
                </MoorhenStack>
            </MoorhenStack>
        </SidePanelContainer>
    );
};
