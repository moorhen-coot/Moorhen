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
 * quantities are worked out from the looks, so there is nothing here to set them by hand.
 *
 * A VIEW, NOT THE OWNER
 *
 * Everything that touches the scene or the renderer - taking a keyframe, showing one, playing,
 * exporting - is `moorhenInstance.movie` (InstanceManager/MovieManager.ts), which also says
 * what happened (`movie.status`) and whether it is busy. A panel is unmounted when it is closed,
 * and a movie has to go on playing, and be playable, without one.
 */

import { useState } from "react";
import { useDispatch, useSelector, useStore } from "react-redux";
import { MoorhenStack } from "@/components/interface-base";
import { MoorhenButton, MoorhenCheckList, MoorhenPopoverButton, MoorhenSelect, MoorhenTextInput } from "@/components/inputs";
import { MoorhenNumberInput } from "@/components/inputs";
import { RootState } from "@/store";
import { MOVIE_SCENE_ID, MOVIE_SCENE_NAME } from "@/store/userScenesSlice";
import {
    clearTrailingMotion, duplicateKeyframe, removeKeyframe, reorderKeyframe, setMovieName,
    updateKeyframe, updateMovieOutput, updateSegment,
} from "@/store";
// A selector, not an action: scripts/CreateStoreExport.py does not put it in store/index.ts
import { movieList } from "@/store/movieSlice";
import { useMoorhenInstance } from "@/InstanceManager";
import { documentDuration, documentFrameCount, movieProblems } from "@/utils/movieDocument";
import { followingMove, keyframePause, turnsOnTheSpot, withPause } from "@/utils/cameraPath";
import { DEFAULT_SEGMENT_SECONDS } from "@/utils/movieEditing";
import type { Motion } from "@/utils/cameraPath";
import { DEFAULT_QUALITY } from "@/utils/videoBitrate";
import type { VideoQuality } from "@/utils/videoBitrate";
import { SidePanelContainer } from "../utils/SidePanelContainer";

const MOTIONS: Motion["kind"][] = ["move", "hold", "spin", "rock"];

export const MoviePanel = () => {
    const dispatch = useDispatch();
    const store = useStore<RootState>();
    const moorhenInstance = useMoorhenInstance();
    const movie = moorhenInstance.movie;

    const document = useSelector((state: RootState) => state.movie.document);
    const selected = useSelector((state: RootState) => state.movie.selected);
    // What the movie manager last did, and whether it is exporting, saving or opening
    const status = useSelector((state: RootState) => state.movie.status);
    const busy = useSelector((state: RootState) => state.movie.busy);
    // Playing in the view. An export holds the scene too (isPlaying), and is busy.
    const playing = useSelector((state: RootState) => state.movie.isPlaying && !state.movie.busy);
    // The movie plays in a scene of its own (MOVIE_SCENE_ID)
    const movieScene = useSelector((state: RootState) =>
        state.userScenes.scenes.find(scene => scene.id === MOVIE_SCENE_ID));
    const selectedScene = useSelector((state: RootState) => state.userScenes.selectedScene);
    // What a keyframe can take its look from
    const snapshots = useSelector((state: RootState) => state.userScenes.snapshots);

    // The session's movies, for the selector: names only, so that editing a keyframe does not redraw it
    const movieNames = useSelector(
        (state: RootState) => movieList(state.movie).map(listed => listed.document.name),
        (a, b) => a.length === b.length && a.every((name, index) => name === b[index])
    );
    const moviePosition = useSelector((state: RootState) => state.movie.position);
    // The snapshots ticked in "Keyframes from snapshots", and whether it is open
    const [tickedSnapshots, setTickedSnapshots] = useState<string[]>([]);
    const [snapshotsShown, setSnapshotsShown] = useState(false);
    // Whether "Delete movie" is asking to be confirmed
    const [deleteShown, setDeleteShown] = useState(false);

    const glRef = moorhenInstance.getVideoRecorderRef().current?.glRef;

    const keyframes = document.path.keyframes;
    const segments = document.path.segments;
    const problems = movieProblems(document);

    /** The snapshots a keyframe can be made from: those with a view (all of them, unless a file was edited by hand). */
    const snapshotsWithView = snapshots.filter(snapshot => snapshot.content?.camera);

    const keyframeCard = (index: number) => {
        const keyframe = keyframes[index];
        const isSelected = selected === index;

        return (
            <div
                key={index}
                className="moorhen__movie-keyframe"
                // The whole card opens the frame. A "Go to" button beside "Update" and "Delete"
                // read as a third thing you might do to the keyframe, when it is really the one
                // thing you do with it; clicking the card is what people try first anyway.
                onClick={() => void movie.showKeyframe(index)}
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
                        tooltip="Make this keyframe what is shown now: the view and everything in it"
                        onClick={event => { event.stopPropagation(); movie.updateKeyframe(index); }}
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
                {(keyframe.look ? keyframe.lookName !== undefined : index > 0) && (
                    <div style={{ fontSize: "0.8rem", opacity: 0.8, marginTop: "0.25rem" }}>
                        {keyframe.look ? `From snapshot: ${keyframe.lookName}` : "Shows what the keyframe before shows"}
                    </div>
                )}

                {isSelected && (
                    <MoorhenStack>
                        <div style={{ display: "flex", gap: "0.25rem", alignItems: "center" }}>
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
    /** One action of a row with its time: laid out in a line, and never broken across two */
    const block: React.CSSProperties = { display: "inline-flex", alignItems: "center", gap: "0.15rem", whiteSpace: "nowrap", flex: "0 0 auto" };
    const unit = <span style={{ fontSize: "0.85rem", opacity: 0.8 }}>s</span>;

    const segmentRow = (index: number) => {
        const segment = segments[index];
        const isTrailing = index === keyframes.length - 1;
        if (!segment && !isTrailing) return null;
        const pause = keyframePause(keyframes[index]);
        const following = followingMove(document.path, index);

        return (
            <div
                key={`segment-${index}`}
                style={{
                    display: "flex", alignItems: "center", gap: "0.25rem 0.35rem", flexWrap: "wrap",
                    padding: "0.25rem 0.4rem", marginBottom: "0.25rem",
                    borderLeft: "3px solid #bbb",
                }}
            >
                {/* Each thing the movie does here, with the time it takes: the action, the
                    seconds, the unit - kept together as one block, so that where the row wraps it
                    wraps between two of them and never inside one. */}

                {/* The keyframe's own: stay this long, then go. Zero is not staying, which is how
                    a movie made before this plays. */}
                <span style={block}>
                    <MoorhenNumberInput
                        label="Pause"
                        width="2.6rem"
                        decimalDigits={1}
                        allowNegativeValues={false}
                        tooltip="Seconds the movie stays on this keyframe once it is there, before going on"
                        value={pause}
                        setValue={value => setPause(index, value)}
                    />
                    {unit};
                </span>

                {/* What leads away from it */}
                <span style={block}>
                    <MoorhenSelect
                        inline
                        value={segment?.motion.kind ?? ""}
                        onChange={event => {
                            const kind = event.target.value;
                            // The empty choice is only offered at the end, and it is how a trailing
                            // motion is taken away again: whatever this dropdown can add, it has to be
                            // able to remove.
                            if (!kind) {
                                dispatch(clearTrailingMotion());
                                return;
                            }
                            const motion = { kind } as Motion;
                            // A spin or a rock newly chosen goes on to the next keyframe when it is
                            // done, which is what is expected of it: cutting there is the choice to
                            // make. One that was a spin or a rock already keeps what it was followed by.
                            const startsTurning = turnsOnTheSpot(motion) && !(segment && turnsOnTheSpot(segment.motion));
                            dispatch(updateSegment({ index, change: { motion, ...(startsTurning && { thenMove: DEFAULT_SEGMENT_SECONDS }) } }));
                        }}
                    >
                        {isTrailing && <option value="">end</option>}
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
                    {segment && (
                        <>
                            <MoorhenNumberInput
                                width="2.6rem"
                                decimalDigits={1}
                                tooltip="Seconds the motion that leads away from this keyframe takes"
                                value={segment.seconds}
                                setValue={value => {
                                    dispatch(updateSegment({ index, change: { seconds: value } }));
                                }}
                            />
                            {unit}
                            {/* Something follows: what a spin or a rock goes on to, or the end */}
                            {(turnsOnTheSpot(segment.motion) || isTrailing) && ";"}
                        </>
                    )}
                </span>

                {/* What a spin or a rock is followed by. It ends where it began, so the movie can go
                    on from there to the next keyframe without a second keyframe to go on from; or
                    cut to it, as it always did. Under the last keyframe there is only the end. */}
                {segment && turnsOnTheSpot(segment.motion) && !isTrailing && (
                    <span style={block}>
                        <MoorhenSelect
                            inline
                            value={following > 0 ? "move" : ""}
                            onChange={event =>
                                dispatch(updateSegment({
                                    index,
                                    change: { thenMove: event.target.value === "move" ? DEFAULT_SEGMENT_SECONDS : undefined },
                                }))}
                        >
                            <option value="">cut</option>
                            <option value="move">move</option>
                        </MoorhenSelect>
                        {following > 0 && (
                            <>
                                <MoorhenNumberInput
                                    width="2.6rem"
                                    decimalDigits={1}
                                    allowNegativeValues={false}
                                    tooltip="Seconds the move to the next keyframe takes, once the spin or the rock is done"
                                    value={following}
                                    setValue={value => { dispatch(updateSegment({ index, change: { thenMove: value > 0 ? value : undefined } })); }}
                                />
                                {unit}
                            </>
                        )}
                    </span>
                )}
                {isTrailing && segment && (
                    <span style={{ ...block, fontSize: "0.85rem", opacity: 0.8 }}>end</span>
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
            {/* As tall as the panel and no taller: the keyframes scroll in their own container
                below, under controls that stay where they are. */}
            <MoorhenStack gap="0.6rem" style={{ padding: "0.6rem 0.5rem 0 0.5rem", height: "100%", boxSizing: "border-box" }}>
                {/* Which of the session's movies this is. All of them are kept with the session;
                    they share the movie scene, which shows the one chosen here. */}
                <MoorhenStack direction="row" align="center" gap="0.25rem" flex={0}>
                    <div style={{ flex: 1, minWidth: 0 }}>
                        <MoorhenSelect
                            label="Movie"
                            value={String(moviePosition)}
                            disabled={busy || playing}
                            onChange={event => void movie.select(Number(event.target.value))}
                        >
                            {movieNames.map((name, index) => (
                                <option key={index} value={String(index)}>{name || "(no name)"}</option>
                            ))}
                        </MoorhenSelect>
                    </div>
                    <MoorhenButton
                        type="icon-only"
                        icon="MatSymAdd"
                        ariaLabel="New movie"
                        tooltip="Start another movie. The others are kept."
                        disabled={busy || playing}
                        onClick={() => movie.create()}
                    />
                    {/* Asked again before it goes: a movie is not put back, and the button sits
                        beside the one that makes them */}
                    <MoorhenPopoverButton
                        icon="MatSymDelete"
                        ariaLabel="Delete movie"
                        tooltip="Delete this movie. Snapshots and scenes are not affected."
                        disabled={busy || playing || (movieNames.length === 1 && keyframes.length === 0)}
                        popoverPlacement="bottom"
                        isShown={deleteShown}
                        setIsShown={setDeleteShown}
                        popoverContent={
                            <MoorhenStack gap="0.5rem" style={{ padding: "0.25rem" }}>
                                <span>
                                    {`Delete "${document.name}"`}
                                    {keyframes.length > 0 ? ` and its ${keyframes.length} keyframe${keyframes.length > 1 ? "s" : ""}` : ""}?
                                </span>
                                <MoorhenStack direction="row" gap="0.25rem" justify="flex-end" flex={0}>
                                    <MoorhenButton variant="secondary" onClick={() => setDeleteShown(false)}>Cancel</MoorhenButton>
                                    <MoorhenButton
                                        variant="danger"
                                        onClick={() => { setDeleteShown(false); void movie.remove(); }}
                                    >
                                        Delete movie
                                    </MoorhenButton>
                                </MoorhenStack>
                            </MoorhenStack>
                        }
                    />
                </MoorhenStack>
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

                {/* What the movie is. Where it lives needs no line: it is kept with the session. */}
                <div style={{ fontSize: "0.95rem" }}>
                    {keyframes.length} keyframes · {documentDuration(document).toFixed(1)}s ·{" "}
                    {documentFrameCount(document)} frames at {document.output.fps}fps
                </div>

                {/* Where the movie plays: its own scene, which shows a keyframe alone when one is
                    shown and everything the keyframes show while the movie plays */}
                <MoorhenStack direction="row" align="center" gap="0.25rem" flex={0}>
                    <div style={{ flex: 1, fontSize: "0.95rem" }}>
                        {keyframes.length > 0
                            ? `Scene: ${MOVIE_SCENE_NAME}, built from the keyframes`
                            : `Scene: ${MOVIE_SCENE_NAME}`}
                    </div>
                    <MoorhenButton
                        onClick={() => void movie.goToStage()}
                        disabled={(!!movieScene && selectedScene === movieScene.id) || busy || playing}
                        tooltip="Show the movie stage, at the selected keyframe"
                    >
                        Go to scene
                    </MoorhenButton>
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
                <MoorhenStack direction="row" align="center" gap="0.25rem" flex={0} style={{ flexWrap: "wrap" }}>
                    <MoorhenButton
                        onClick={() => movie.addKeyframe()}
                        disabled={busy || playing}
                        tooltip="Capture what is shown now as a new keyframe: the view and everything in it"
                    >
                        Keyframe from current view
                    </MoorhenButton>

                    {/* Keyframes copied from snapshots instead of from the screen: tick those wanted,
                        and they are added in the order they are listed. There with no snapshot too,
                        saying where snapshots come from - an absent control teaches nobody that it
                        exists. */}
                    <MoorhenPopoverButton
                        type="default"
                        icon="MatSymAdd"
                        label="Keyframes from snapshots"
                        tooltip="Add keyframes from snapshots: each with its view and all it shows"
                        disabled={busy || playing}
                        popoverPlacement="bottom"
                        isShown={snapshotsShown}
                        setIsShown={setSnapshotsShown}
                        popoverContent={
                            <MoorhenStack gap="0.5rem" style={{ padding: "0.25rem", minWidth: "16rem" }}>
                                <MoorhenCheckList
                                    label="Snapshots"
                                    options={snapshotsWithView.map(snapshot => ({ value: snapshot.id, label: snapshot.name }))}
                                    selected={tickedSnapshots}
                                    setSelected={setTickedSnapshots}
                                    emptyText="No snapshot yet. Take one from the scene selector."
                                    maxHeight="16rem"
                                />
                                <MoorhenButton
                                    disabled={busy || playing || tickedSnapshots.length === 0}
                                    onClick={() => {
                                        const ids = tickedSnapshots;
                                        setSnapshotsShown(false);
                                        setTickedSnapshots([]);
                                        void movie.addKeyframesFromSnapshots(ids);
                                    }}
                                >
                                    {tickedSnapshots.length > 1 ? `Add ${tickedSnapshots.length} keyframes` : "Add keyframe"}
                                </MoorhenButton>
                            </MoorhenStack>
                        }
                    />
                </MoorhenStack>

                <MoorhenStack direction="row" align="center" gap="0.25rem" flex={0}>
                    <MoorhenButton onClick={() => (playing ? movie.stop() : void movie.play())} disabled={busy}>
                        {playing ? "Stop" : "Play"}
                    </MoorhenButton>
                    <MoorhenButton onClick={() => void movie.exportMp4()} disabled={busy || playing || problems.length > 0}>
                        Export MP4…
                    </MoorhenButton>
                </MoorhenStack>

                {!glRef?.current?.supportsObjectFading && (
                    <div style={{ fontSize: "0.8rem", color: "var(--moorhen-warning, #b26a00)" }}>
                        This browser is using WebGL1, where objects cannot be faded. The camera
                        will move; opacity will have no effect.
                    </div>
                )}

                {/* The list of shots is the other half of the panel, so it starts with a visible
                    break rather than butting straight up against the buttons. */}
                <MoorhenStack
                    gap="0.25rem"
                    className="moorhen__movie-keyframes"
                    // Their own container, which scrolls: what is above stays in reach however many
                    // there are. Never so short that a card cannot be seen - the panel scrolls then.
                    style={{
                        marginTop: "0.5rem", flex: "1 1 0", minHeight: "12rem", overflowY: "auto",
                        paddingRight: "0.25rem", paddingBottom: "0.5rem",
                    }}
                >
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
