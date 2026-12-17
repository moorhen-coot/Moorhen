import { useDispatch, useSelector } from "react-redux";
import { useRef, useState } from "react";
import { MoorhenIcon } from "@/components/icons";
import { MoorhenButton, MoorhenPopoverButton, MoorhenTextInput } from "@/components/inputs";
import { useMoorhenInstance } from "@/hooks";
import { RootState, setSceneSelectorOpen, setShownSidePanel } from "@/store";
import { MOVIE_SCENE_ID, MOVIE_SCENE_NAME, UserScene, isBuiltInScene } from "@/store/userScenesSlice";
import { MoorhenInfoCard, MoorhenMenuItem, MoorhenPopover, MoorhenStack, MoorhenTooltip } from "../../interface-base";
import { CopySceneButton } from "./CopySceneButton";
import { ResetSceneButton } from "./ResetSceneButton";
import { SaveSceneButton } from "./SaveSceneButton";
import "./scene-selector.css";

const scenesInfo = (
    <span>
        <b>Scenes</b>
        <br />A scene is a whole look of the view: the representations of every molecule, the drawings, and the scene settings (lighting,
        background, effects, fog and clipping). Switching scene swaps all of it, the camera stays where it is. A scene keeps its changes
        while you work in another one.
        <br />
        <br />
        <b>General and Model Building</b>
        <br />
        Built in. Save their settings (background colour, lightning...) to start Moorhen with them; reset brings back the saved or the
        default settings, and the default representations if you tick the box.
        <br />
        <br />
        <b>Custom scenes</b>
        <br />
        Click + to create a new scene, it starts as a copy of the current scene. They are saved in the session files.
        <br />
        <br />
        <b>Movie</b>
        <br />
        The movie stage is where the keyframes of a movie are shown, set up and played. It is always there, whichever movie is being
        worked on; going to it opens the movie panel.
        <br />
        <br />
        <b>Snapshots</b>
        <br />
        A scene with its camera, that cannot be changed: changes made while it is shown are not kept. The target button moves the camera to
        a snapshot&apos;s view and leaves the current scene as it is.
        <br />
        <br />
        The copy button gives a scene the settings (and representations) of another one, the gear opens the scene settings.
    </span>
);

export const UserSceneSelector = () => {
    const userScenes = useSelector((state: RootState) => state.userScenes.scenes);
    const userSnapshots = useSelector((state: RootState) => state.userScenes.snapshots);
    const selectedScene = useSelector((state: RootState) => state.userScenes.selectedScene);
    const isSceneChanging = useSelector((state: RootState) => state.userScenes.isSceneChanging);
    const isMoviePlaying = useSelector((state: RootState) => state.movie.isPlaying);
    // Switching scene deletes the representations a movie fades, and a snapshot moves its camera
    const isLocked = isSceneChanging || isMoviePlaying;
    // In the store so the View menu can open it too
    const isShown = useSelector((state: RootState) => state.globalUI.isSceneSelectorOpen);
    const [renameInputValue, setRenameInputValue] = useState<string>("");
    const [openPopover, setOpenPopover] = useState<string | null>(null);
    // A snapshot taken from anywhere (e.g. with a screenshot) plays an animation on the button. Only
    // for one added snapshot: loading a session replaces the whole list
    const [snapshotCount, setSnapshotCount] = useState<number>(userSnapshots.length);
    const [snapshotAnimationKey, setSnapshotAnimationKey] = useState<number>(0);
    if (userSnapshots.length !== snapshotCount) {
        if (userSnapshots.length === snapshotCount + 1) setSnapshotAnimationKey(snapshotAnimationKey + 1);
        setSnapshotCount(userSnapshots.length);
    }
    const buttonRef = useRef<HTMLButtonElement>(null);
    const moorhenInstance = useMoorhenInstance();
    const dispatch = useDispatch();
    const setIsShown = (value: boolean) => dispatch(setSceneSelectorOpen(value));

    const handleClick = () => {
        setIsShown(!isShown);
    };

    const handleNewScene = () => {
        moorhenInstance.userScene.create();
        setIsShown(false);
    };

    const isMovieScene = (id: string) => id === MOVIE_SCENE_ID;
    // Not until it has been gone to, or a keyframe shown: there is then nothing to copy settings into
    const hasMovieScene = userScenes.some(userScene => isMovieScene(userScene.id));
    const isSnapshotShown = selectedScene.startsWith("snapshot-");
    const sceneName = [...userScenes, ...userSnapshots].find(userScene => userScene.id === selectedScene)?.name ?? selectedScene;
    const sceneCustomNumber = selectedScene.startsWith("custom-") || isSnapshotShown ? parseInt(selectedScene.split("-")[1]) : null;

    let sceneIcon: "MatSymPhotoCam" | "MatSymWallpaperSlideshow" | "clapperboard" = "MatSymWallpaperSlideshow";
    if (isSnapshotShown) sceneIcon = "MatSymPhotoCam";
    if (isMovieScene(selectedScene)) sceneIcon = "clapperboard";

    const link = (
        <MoorhenTooltip
            tooltip={isMoviePlaying ? `Scene selector: ${sceneName} (locked while a movie plays)` : `Scene selector: ${sceneName}`}
            placement="bottom"
        >
            <button
                ref={buttonRef}
                disabled={isMoviePlaying}
                className={`moorhen__main-menu-button moorhen__scene-selector${isShown ? " open" : ""}`}
                onClick={handleClick}
                aria-label={`Scene selector, showing ${sceneName}`}
                aria-haspopup="dialog"
                aria-expanded={isShown}
            >
                <MoorhenIcon moorhenSVG={sceneIcon} alt="Scenes" size="medium" />
                <div className="moorhen__scene-selector-number">{sceneCustomNumber}</div>
                {selectedScene === "Model Building" && <MoorhenIcon moorhenSVG="MatSymBuild" size="small" />}
                {/* Keyed: a new snapshot mounts a new element, which restarts the animation */}
                {snapshotAnimationKey > 0 && (
                    <span key={snapshotAnimationKey} className="moorhen__scene-selector-snapshot-added" aria-hidden="true">
                        <MoorhenIcon moorhenSVG="MatSymPhotoCam" size="small" />
                    </span>
                )}
            </button>
        </MoorhenTooltip>
    );

    // Which row popover is open ("rename:<id>", "restore:<id>"...), so its own buttons can close it
    const popoverProps = (key: string) => ({
        isShown: openPopover === key,
        setIsShown: (isShown: boolean) => setOpenPopover(isShown ? key : null),
    });

    const applyRename = (id: string) => {
        const name = renameInputValue.trim();
        if (name === "") return;
        moorhenInstance.userScene.rename(id, name);
        setOpenPopover(null);
    };

    const extraControls = (id: string) => {
        // The movie stage is always there, under its one name: neither deleted nor renamed
        if (isMovieScene(id)) return <CopySceneButton sceneId={id} />;
        if (!isBuiltInScene(id)) {
            const kind = id.startsWith("snapshot-") ? "Snapshot" : "Scene";
            const name = [...userScenes, ...userSnapshots].find(userScene => userScene.id === id)?.name ?? id;
            return (
                <>
                    {/* Its camera alone: the scene shown stays. The selector stays open, to go from view to view */}
                    {kind === "Snapshot" && (
                        <MoorhenButton
                            type="icon-only"
                            icon="MatSymMyLocation"
                            tooltip="Go to this snapshot's view, without changing scene"
                            ariaLabel={`Go to the view of snapshot "${name}", without changing scene`}
                            disabled={isLocked}
                            onClick={() => moorhenInstance.userScene.recallView(id)}
                        />
                    )}
                    {
                        <MoorhenPopoverButton
                            type="icon-only"
                            icon="MatSymDelete"
                            tooltip={`Delete this ${kind.toLowerCase()}`}
                            ariaLabel={`Delete ${kind.toLowerCase()} "${name}"`}
                            disabled={isLocked}
                            {...popoverProps(`delete:${id}`)}
                        >
                            <MoorhenButton
                                variant="danger"
                                disabled={isLocked}
                                onClick={() => {
                                    moorhenInstance.userScene.delete(id);
                                    setOpenPopover(null);
                                }}
                            >
                                Delete This {kind}
                            </MoorhenButton>
                        </MoorhenPopoverButton>
                    }
                    {/* One rename popover is open at a time, so they share one input */}
                    <MoorhenPopoverButton
                        type="icon-only"
                        icon="MatSymEdit"
                        extraOnClick={() => setRenameInputValue(name)}
                        tooltip={`Rename this ${kind.toLowerCase()}`}
                        ariaLabel={`Rename ${kind.toLowerCase()} "${name}"`}
                        {...popoverProps(`rename:${id}`)}
                    >
                        <MoorhenTextInput text={renameInputValue} setText={setRenameInputValue} onSubmit={() => applyRename(id)} />
                        <MoorhenButton disabled={renameInputValue.trim() === ""} onClick={() => applyRename(id)}>
                            Apply
                        </MoorhenButton>
                    </MoorhenPopoverButton>
                    {kind === "Scene" && <CopySceneButton sceneId={id} />}
                </>
            );
        } else {
            return (
                <>
                    <SaveSceneButton sceneId={id} iconOnly={true} />
                    <CopySceneButton sceneId={id} />
                    <ResetSceneButton sceneId={id} />
                </>
            );
        }
    };

    const sceneItem = (userScene: UserScene) => (
        <MoorhenStack direction="line" key={userScene.id}>
            <MoorhenMenuItem
                disabled={isLocked}
                selected={userScene.id === selectedScene}
                ariaCurrent={userScene.id === selectedScene}
                style={{ flex: 1 }}
                onClick={() => {
                    moorhenInstance.userScene.select(userScene.id);
                    setIsShown(false);
                }}
            >
                {userScene.name}
            </MoorhenMenuItem>
            {extraControls(userScene.id)}
        </MoorhenStack>
    );

    return (
        <MoorhenPopover
            link={link}
            linkRef={buttonRef}
            isShown={isShown}
            setIsShown={setIsShown}
            popoverPlacement="bottom-left"
            type="custom"
        >
            {/* A dialog, not a menu: its rows hold several controls each, reached with Tab. Escape
                closes it, the usual dialog behaviour, which the rule below does not know about */}
            {/* eslint-disable-next-line jsx-a11y/no-noninteractive-element-interactions */}
            <div
                role="dialog"
                aria-label="Scenes"
                onKeyDown={event => {
                    if (event.key !== "Escape") return;
                    setIsShown(false);
                    buttonRef.current?.focus();
                }}
            >
                <MoorhenStack className="moorhen__scene-selector-menu" style={{ maxHeight: "80vh", overflowY: "auto" }}>
                    <MoorhenStack direction="line" align="center">
                        <div
                            className="moorhen__submenu-title"
                            style={{ flex: 1, display: "flex", alignItems: "center", pointerEvents: "auto" }}
                        >
                            Scenes
                            <MoorhenInfoCard infoText={scenesInfo} popoverPlacement="right" width="25rem" />
                            <MoorhenButton
                                type="icon-only"
                                icon="MatSymSettings"
                                tooltip="Scene settings"
                                ariaLabel="Scene settings"
                                style={{ alignSelf: "top", position: "absolute", right: "0.5rem" }}
                                onClick={() => {
                                    dispatch(setShownSidePanel("sceneSettings"));
                                    setIsShown(false);
                                }}
                            />
                        </div>
                    </MoorhenStack>
                    {userScenes.filter(userScene => !isMovieScene(userScene.id)).map(sceneItem)}
                    <MoorhenButton
                        tooltip="New Custom Scene"
                        ariaLabel="New custom scene"
                        disabled={isLocked}
                        onClick={handleNewScene}
                        type="icon-only"
                        icon="MatSymAdd"
                    />
                    {/* Always there, before the movie has a keyframe too: it is how the movie editor is
                        reached from the scenes. From another scene it opens the movie panel
                        (MovieManager.goToStage). */}
                    <div className="moorhen__submenu-title">Movie</div>
                    <MoorhenStack direction="line">
                        <MoorhenMenuItem
                            disabled={isLocked}
                            selected={isMovieScene(selectedScene)}
                            ariaCurrent={isMovieScene(selectedScene)}
                            style={{ flex: 1 }}
                            onClick={() => {
                                void moorhenInstance.movie.goToStage();
                                setIsShown(false);
                            }}
                        >
                            {/* The icon the selector's button has while it is shown */}
                            <span style={{ display: "inline-flex", alignItems: "center", gap: "0.4rem" }}>
                                <MoorhenIcon moorhenSVG="clapperboard" size="small" />
                                {MOVIE_SCENE_NAME}
                            </span>
                        </MoorhenMenuItem>
                        {hasMovieScene && extraControls(MOVIE_SCENE_ID)}
                    </MoorhenStack>
                    <div className="moorhen__submenu-title">Snapshots</div>
                    {userSnapshots.map(sceneItem)}
                    <MoorhenButton
                        tooltip="Take a snapshot of the current view"
                        ariaLabel="Take a snapshot of the current view"
                        disabled={isLocked}
                        onClick={() => moorhenInstance.userScene.takeSnapshot()}
                        type="icon-only"
                        icon="MatSymPhotoCam"
                    />
                </MoorhenStack>
            </div>
        </MoorhenPopover>
    );
};
