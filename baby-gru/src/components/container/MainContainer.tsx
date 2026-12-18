import { useDispatch, useSelector, useStore } from "react-redux";
import React, { useCallback, useEffect, useLayoutEffect, useMemo, useRef } from "react";
import { SnackBars } from "@/components/snack-bars";
import { enqueueSnackbar } from "@/store";
import { MoorhenInstance, useCommandAndCapsule, useMoorhenInstance } from "../../InstanceManager";
import { CommandCentre } from "../../InstanceManager/CommandCentre";
import { isDarkBackground } from "../../WebGLgComponents/webGLUtils";
import "../../global.css";
import { useWindowEventListener } from "../../hooks/useWindowEventListener";
import { RootState } from "../../store/MoorhenReduxStore";
import {
    setAllowAddNewFittedLigand,
    setAllowMergeFittedLigand,
    setAllowScripting,
    setDisableFileUpload,
    setViewOnly,
} from "../../store/generalStatesSlice";
import { setRequestDrawScene } from "../../store/glRefSlice";
import { setHoveredAtom } from "../../store/hoveringStatesSlice";
import { addAvailableFontList, emptyAvailableFonts } from "../../store/labelSettingsSlice";
import { setGlViewportHeight, setGlViewportWidth, setHeight, setIsDark, setWidth } from "../../store/sceneSettingsSlice";
import { webGL } from "../../types/mgWebGL";
import { moorhen } from "../../types/moorhen";
import { MOORHEN_MESH_RESIDUE_TAG_KIND, allFontsSet } from "../../utils/enums";
import { loadMathjax } from "../../utils/mathJaxLoader";
import { sectionOutranksAtom, sectionResidue } from "../../utils/sectionResidue";
import { getTooltipShortcutLabel, parseAtomInfoLabel } from "../../utils/utils";
import { hoveredMeshAtom } from "../../utils/hoveredMeshAtom";
import { versionedStyleUrl } from "../../utils/versionedUrl";
import { windowGemmiLoader } from "../../utils/windowCootCCP4Loader";
import { MoorhenSpinner } from "../icons";
import { MoorhenStack } from "../interface-base";
import { ErrorReportOverlay } from "../interface-base/ModalBase/ErrorReportOverlay";
import { MoorhenModalsContainer } from "../interface-base/ModalBase/ModalsContainer";
import { OverlayModal } from "../interface-base/ModalBase/OverlayModal";
import { AtomClickManager } from "../managers/AtomClickManager";
import { MoorhenMapsHeadManager } from "../managers/maps/MoorhenMapsHeadManager";
import { MoleculesOriginListener } from "../managers/molecules/MoleculesOriginListener";
import { MoorhenMainMenu } from "../menu-system/MainMenu";
import { MoorhenMenuSystem } from "../menu-system/MenuSystem";
import { BottomPanelContainer } from "../panels/BottomPanels/BottomPanel";
import { MoorhenSidePanel } from "../panels/SidePanels/SidePanel";
import { ActivityIndicator } from "../snack-bars/ActivityIndicator/ActivityIndicator";
import { UpdatingMapsManager } from "../snack-bars/ActivityIndicator/UpdatingMaps";
import { LongJobSnackNotification } from "../snack-bars/LongJobSnackNotification";
import { PopupControls } from "../snack-bars/PopupControls/PopupControls";
import { MoorhenWebMG } from "../webMG/MoorhenWebMG";
import { cootAPIHelpers } from "./ContainerHelpers";
import { MoorhenDroppable } from "./MoorhenDroppable";
import "./container.css";

interface ContainerRefs {
    glRef?: React.RefObject<null | webGL.MGWebGL>;
    timeCapsuleRef?: React.RefObject<null | moorhen.TimeCapsule>;
    commandCentre?: React.RefObject<null | CommandCentre>;
    videoRecorderRef?: React.RefObject<null | moorhen.ScreenRecorder>;
    moleculesRef?: React.RefObject<null | moorhen.Molecule[]>;
    mapsRef?: React.RefObject<null | moorhen.Map[]>;
    activeMapRef?: React.RefObject<moorhen.Map>;
    lastHoveredAtomRef?: React.RefObject<null | moorhen.HoveredAtom>;
    moorhenInstanceRef?: React.RefObject<null | MoorhenInstance>;
    moorhenMenuSystemRef?: React.RefObject<null | MoorhenMenuSystem>;
    parentElementRef?: React.RefObject<null | HTMLElement>;
}

interface ContainerOptionalProps {
    onUserPreferencesChange?: (key: string, value: unknown) => void;
    onInitialisationCompleted?: () => void;
    disableFileUploads?: boolean;
    urlPrefix?: string;
    viewOnly: boolean;
    /**
     * Extra modals for React hosts, added to `instance.uiExtensions` (web component hosts call
     * `instance.uiExtensions.addModal` instead). Each element is rendered all the time and decides
     * itself when to show; its `modalId` prop is its id.
     */
    extraDraggableModals?: React.JSX.Element[];
    /**
     * Extra side panels for React hosts, keyed by id and added to `instance.uiExtensions` (web
     * component hosts call `instance.uiExtensions.addSidePanel` instead).
     */
    extraSidePanels?: Record<string, import("../panels").MoorhenPanel>;
    monomerLibraryPath?: string;
    allowScripting?: boolean;
    backupStorageInstance?: moorhen.LocalStorageInstance;
    aceDRGInstance?: moorhen.AceDRGInstance | null;
    /** @deprecated No effect: the Fit ligand modal always offers to save a pose as a new molecule. */
    allowAddNewFittedLigand?: boolean;
    /** @deprecated No effect: the Fit ligand modal no longer merges a pose into the model. */
    allowMergeFittedLigand?: boolean;
    webComponentMode?: boolean;
    size?: [number, number];
    /** The built-in scene Moorhen opens on: "General" (default) or "Model Building" */
    startupScene?: "General" | "Model Building";
}

export interface ContainerProps extends Partial<ContainerRefs>, Partial<ContainerOptionalProps> {}

export const MoorhenContainer = (props: ContainerProps) => {
    const {
        urlPrefix = "/MoorhenAssets",
        monomerLibraryPath = "./MoorhenAssets/monomers",
        disableFileUploads = false,
        allowScripting = true,
        allowAddNewFittedLigand = false,
        allowMergeFittedLigand = true,
        aceDRGInstance = null,
        webComponentMode = false,
    } = props;

    const innerGlRef = useRef<null | webGL.MGWebGL>(null);
    const glRef = props.glRef ? props.glRef : innerGlRef;
    //const innerLastHoveredAtomRef = useRef<null | moorhen.HoveredAtom>(null);
    //const lastHoveredAtomRef = props.lastHoveredAtomRef ? props.lastHoveredAtomRef : innerLastHoveredAtomRef;

    const viewOnly = useSelector((state: RootState) => state.generalStates.viewOnly);

    const molecules = useSelector((state: moorhen.State) => state.molecules.moleculeList);
    const maps = useSelector((state: moorhen.State) => state.maps);
    // const hoveredAtom = useSelector((state: moorhen.State) => state.hoveringStates.hoveredAtom);
    const cursorStyle = useSelector((state: moorhen.State) => state.hoveringStates.cursorStyle);

    const cootInitialized = useSelector((state: moorhen.State) => state.generalStates.cootInitialized);
    const userPreferencesMounted = useSelector((state: moorhen.State) => state.generalStates.userPreferencesMounted);
    const activeMap = useSelector((state: moorhen.State) => state.generalStates.activeMap);
    const isGlobalInstanceReady = useSelector((state: moorhen.State) => state.globalUI.isGlobalInstanceReady);

    const backgroundColor = useSelector((state: moorhen.State) => state.sceneSettings.backgroundColor);
    const height = useSelector((state: moorhen.State) => state.sceneSettings.height);
    const width = useSelector((state: moorhen.State) => state.sceneSettings.width);
    const GlViewportHeight = useSelector((state: moorhen.State) => state.sceneSettings.GlViewportHeight);
    const GlViewportWidth = useSelector((state: moorhen.State) => state.sceneSettings.GlViewportWidth);
    const isDark = useSelector((state: moorhen.State) => state.sceneSettings.isDark);
    const drawMissingLoops = useSelector((state: moorhen.State) => state.sceneSettings.drawMissingLoops);

    const defaultMapSamplingRate = useSelector((state: moorhen.State) => state.mapContourSettings.defaultMapSamplingRate);

    const maxBackupCount = useSelector((state: moorhen.State) => state.backupSettings.maxBackupCount);
    const modificationCountBackupThreshold = useSelector((state: moorhen.State) => state.backupSettings.modificationCountBackupThreshold);

    const sidePanelWidth = useSelector((state: RootState) => state.globalUI.sidePanelWidth);
    const sidePanelIsOpen = useSelector((state: RootState) => state.globalUI.shownSidePanel !== null);
    const bottomPanelHeight = useSelector((state: RootState) => state.globalUI.bottomPanelHeight);

    const containerRef = useRef<HTMLDivElement>(null);

    if (props.moleculesRef) {
        // eslint-disable-next-line
        props.moleculesRef.current = molecules;
    }

    const timeCapsuleMapRef = useRef<moorhen.Map[]>(maps);
    const timeCapsuleMoleculeRef = useRef<moorhen.Molecule[]>(molecules);

    timeCapsuleMapRef.current = maps;
    timeCapsuleMoleculeRef.current = molecules;

    const dispatch = useDispatch();
    const store = useStore<RootState>();

    const moorhenInstance = useMoorhenInstance();
    // Hosts can only register once the instance is ready, so this runs before any of them
    if (webComponentMode) moorhenInstance.uiExtensions.restrictToSlots();

    useEffect(() => {
        if (props.moorhenInstanceRef) {
            props.moorhenInstanceRef.current = moorhenInstance;
        }
    }, [props.moorhenInstanceRef]);

    // The extra modals and side panels props go through the instance's uiExtensions, like everything added at run time
    useEffect(() => {
        if (!props.extraDraggableModals?.length) return;
        const removers = props.extraDraggableModals.map((element, index) => {
            const modalId = (element as React.ReactElement<{ modalId?: string }>).props?.modalId;
            return moorhenInstance.uiExtensions.addModal({ id: modalId ?? `extra-draggable-modal-${index}`, element });
        });
        return () => removers.forEach(remove => remove());
    }, [props.extraDraggableModals, moorhenInstance]);

    useEffect(() => {
        if (!props.extraSidePanels) return;
        const removers = Object.entries(props.extraSidePanels).map(([id, panel]) =>
            moorhenInstance.uiExtensions.addSidePanel({ id, label: panel.label, icon: panel.icon, content: panel.panelContent })
        );
        return () => removers.forEach(remove => remove());
    }, [props.extraSidePanels, moorhenInstance]);

    const { commandCentre, timeCapsuleRef } = useCommandAndCapsule();

    const onUserPreferencesChange = useCallback(
        (key: string, value: unknown) => {
            props.onUserPreferencesChange?.(key, value);
        },
        [props.onUserPreferencesChange]
    );

    // Keep the latest host callback so the instance always notifies the current handler.
    const onUserPreferencesChangeRef = useRef(onUserPreferencesChange);
    useEffect(() => {
        onUserPreferencesChangeRef.current = onUserPreferencesChange;
    }, [onUserPreferencesChange]);

    // Initialise preference persistence (restore from local storage + subscribe to the store) on
    // the instance. This replaces the old React-based MoorhenPreferencesContainer, so it is
    // independent of UI mounting. The instance dispatches `userPreferencesMounted` once all
    // preferences are restored, which then triggers the startup effect below.
    useEffect(() => {
        const unsubscribe = moorhenInstance.initPreferences(store, dispatch, (key, value) =>
            onUserPreferencesChangeRef.current?.(key, value)
        );
        return unsubscribe;
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, []);

    /**
     * The molecule the atom channel landed on during this pointer move, or null.
     *
     * The renderer reports its two findings in order - the nearest atom, then the labelled mesh
     * piece - within one handler, so a ref is read back reliably in the second from the first.
     * Which of the two should be believed is decided in onSectionHovered, and this is how it
     * knows what the other channel said.
     */
    const atomHoverMoleculeRef = useRef<moorhen.Molecule | null>(null);

    const onAtomHovered = useCallback(
        (identifier: { buffer: { id: string }; atom: moorhen.AtomInfo }) => {
            atomHoverMoleculeRef.current = null;
            if (identifier == null) {
                dispatch(setHoveredAtom({ molecule: null, cid: null, atomInfo: null }));
            } else {
                molecules.forEach(molecule => {
                    if (molecule.buffersInclude(identifier.buffer)) {
                        atomHoverMoleculeRef.current = molecule;
                        const newCid = parseAtomInfoLabel(identifier.atom);
                        dispatch(
                            setHoveredAtom({ molecule: molecule, cid: newCid, atomInfo: identifier.atom, bufferId: identifier.buffer.id })
                        );
                    }
                });
            }
        },
        [molecules]
    );

    /**
     * The one place that knows both worlds.
     *
     * A mesh can label its pickable pieces with strings; nothing in the 3D object code, the
     * geometry or the pick test reads them. Here, a label written in the scheme we recognise is
     * turned into an ordinary atom hover, so the info panel and the sequence highlight respond
     * exactly as they do for a real atom - they are reading hoveredAtom either way and cannot
     * tell the difference.
     *
     * A label in any other scheme is ignored rather than guessed at, which is what lets another
     * generator label its paths for its own purposes without colliding with this.
     */
    const onSectionHovered = useCallback(
        (identifier: { buffer: { id: string }; kind: string; tag: string }) => {
            // Which residue the piece names, and whether it outranks what the atom channel just
            // reported, by the rule the right-click wheel uses too (utils/sectionResidue.ts).
            const pointed = sectionResidue(identifier, molecules);
            if (pointed && sectionOutranksAtom(pointed.molecule, atomHoverMoleculeRef.current)) {
                // A tag that names an atom (Moorhen's own bonds) brings the atom's details, as an atom hover does: its B
                // factor and occupancy for the label (hoveredMeshAtom.ts). A residue's (a surface's, a ribbon's) has none.
                const atomInfo =
                    identifier.kind === MOORHEN_MESH_RESIDUE_TAG_KIND
                        ? hoveredMeshAtom(identifier.buffer as { atoms?: moorhen.AtomInfo[] }, identifier.tag)
                        : null;
                dispatch(setHoveredAtom({ molecule: pointed.molecule, cid: pointed.cid, atomInfo, bufferId: identifier.buffer.id }));
            }
        },
        [molecules, dispatch]
    );

    const setWindowDimensions = useCallback(() => {
        const parent = props.parentElementRef?.current;
        let [newWidth, newHeight]: [number, number] = [1, 1];
        // The page's own size, as the viewport tag sets it, rather than window.innerWidth/Height:
        // on a phone those report the visual viewport, which grows when the browser zooms out to
        // fit anything wider than the screen. Moorhen sized itself from that, which kept the page
        // too wide, which kept the zoom out - a 384-wide phone drew a 952-wide canvas, five times
        // the pixels. The root element's client size stays the screen's, and is the same as the
        // window's on a desktop, where the scrollbar is hidden (stop-scrolling).
        const pageSize = (): [number, number] => {
            const root = document.documentElement;
            return [root?.clientWidth || window.innerWidth, root?.clientHeight || window.innerHeight];
        };

        if (props.size) {
            [newWidth, newHeight] = props.size;
        } else if (parent) {
            const parentSize = parent.getBoundingClientRect();
            if (parentSize.width === 0 || parentSize.height === 0) {
                console.warn(
                    "Parent element has zero width or height. Defaulting to window dimensions. You might want to place moorhen into a div container with appropriate size."
                );
                [newWidth, newHeight] = pageSize();
            } else {
                [newWidth, newHeight] = [parentSize.width, parentSize.height];
            }
        } else {
            [newWidth, newHeight] = pageSize();
        }

        const GLviewWidth = newWidth - (sidePanelIsOpen ? sidePanelWidth : 0);
        const GLviewHeigth = newHeight - (bottomPanelHeight ? bottomPanelHeight - 35 : 0);
        dispatch(setWidth(newWidth));
        dispatch(setGlViewportWidth(GLviewWidth));
        dispatch(setHeight(newHeight));
        dispatch(setGlViewportHeight(GLviewHeigth));
    }, [props.size, sidePanelIsOpen, bottomPanelHeight, sidePanelWidth]);

    useLayoutEffect(() => {
        setWindowDimensions();
    }, [setWindowDimensions]);

    useLayoutEffect(() => {
        if (props.size) {
            return;
        }

        const parent = props.parentElementRef?.current;
        if (!parent || typeof ResizeObserver === "undefined") {
            return;
        }

        const resizeObserver = new ResizeObserver(() => {
            setWindowDimensions();
        });

        resizeObserver.observe(parent);

        return () => {
            resizeObserver.disconnect();
        };
    }, [props.size, props.parentElementRef, setWindowDimensions]);

    useWindowEventListener("resize", setWindowDimensions);

    // Style append to header at initialization
    useLayoutEffect(() => {
        if (webComponentMode) {
            // In web component mode, styles are handled within the shadow DOM, so we can skip appending styles to the document head
            return;
        }
        const head = document.head;
        const style: HTMLLinkElement = document.createElement("link");
        style.href = versionedStyleUrl(`${urlPrefix}/moorhen.css`);
        style.rel = "stylesheet";
        style.type = "text/css";
        head.appendChild(style);
    }, []);

    useEffect(() => {
        const _isDark = isDarkBackground(...backgroundColor);

        if (isDark !== _isDark) {
            dispatch(setIsDark(_isDark));
        }
    }, [backgroundColor]);

    useEffect(() => {
        if (drawMissingLoops !== null && cootInitialized) {
            cootAPIHelpers.setDrawMissingLoops(moorhenInstance, drawMissingLoops);
        }
    }, [drawMissingLoops]);

    // MathJax (about 0.5 MB, from a CDN) is only needed for LaTeX labels. Load it once libcoot is
    // up, so that it isn't competing with the libcoot download for bandwidth during start-up.
    useEffect(() => {
        if (cootInitialized && !window.MathJax) loadMathjax(`${urlPrefix}`);
    }, [cootInitialized]);

    // Keep the store in sync with the prop so hosts can toggle view-only at runtime.
    // Skipped when the prop is undefined so it doesn't override store.extension.setViewOnly().
    useEffect(() => {
        if (props.viewOnly !== undefined) dispatch(setViewOnly(props.viewOnly));
    }, [props.viewOnly, dispatch]);

    useEffect(() => {
        const startupEffect = async () => {
            if (!window.gemmiModule) windowGemmiLoader(`${urlPrefix}/wasm/`);
            setWindowDimensions();
            dispatch(setDisableFileUpload(disableFileUploads));
            dispatch(setAllowScripting(allowScripting));
            dispatch(setAllowAddNewFittedLigand(allowAddNewFittedLigand));
            dispatch(setAllowMergeFittedLigand(allowMergeFittedLigand));

            if (!userPreferencesMounted) {
                return false;
            }

            //moorhenInstance.setMoleculesAndMapsRefs(timeCapsuleMoleculeRef, timeCapsuleMapRef);
            moorhenInstance.setPaths(urlPrefix, monomerLibraryPath);
            moorhenInstance.startInstance(
                dispatch,
                timeCapsuleMoleculeRef,
                timeCapsuleMapRef,
                store,
                props.commandCentre,
                props.timeCapsuleRef,

                {
                    providedBackupStorageInstance: props.backupStorageInstance,
                    maxBackupCount: maxBackupCount,
                    modificationCountBackupThreshold: modificationCountBackupThreshold,
                }
            );

            if (aceDRGInstance) {
                moorhenInstance.setAceDRGInstance(aceDRGInstance);
            }

            cootAPIHelpers.setSamplingRate(moorhenInstance, defaultMapSamplingRate);
            cootAPIHelpers.setDrawMissingLoops(moorhenInstance, drawMissingLoops);
            const shortCuts = store.getState().shortcutSettings.shortCuts;

            const shortCut = JSON.parse(shortCuts as string).show_shortcuts;
            try {
                dispatch(enqueueSnackbar({ message: `Press ${getTooltipShortcutLabel(shortCut)} to show help`, variant: "info" }));
            } catch (error) {
                console.error("Error parsing shortcuts:", error);
            }
            // Before onInitialisationCompleted, so a host sees Moorhen in its start-up scene
            await moorhenInstance.userScene.showStartupScene(props.startupScene);
            return true;
        };
        startupEffect().then(started => {
            // Only once start-up has actually run, not for the early return before preferences are mounted
            if (started && props.onInitialisationCompleted) {
                props.onInitialisationCompleted();
            }
        });
    }, [userPreferencesMounted]);

    useEffect(() => {
        dispatch(setRequestDrawScene(true));
    }, [width, height]);

    useEffect(() => {
        for (const map of maps) {
            map.setActive(false);
        }
        if (activeMap && commandCentre.current) {
            activeMap.setActive(true);
        }
    }, [activeMap]);

    useEffect(() => {
        const fetchAvailableFonts = async () => {
            await document.fonts.ready;
            dispatch(emptyAvailableFonts());
            const fontAvailable: string[] = [];
            allFontsSet.forEach((font: string) => {
                if (document.fonts.check(`12px "${font}"`)) {
                    fontAvailable.push(font);
                }
            });
            dispatch(addAvailableFontList(fontAvailable));
        };
        fetchAvailableFonts();
    }, []);

    const backgroundStyle = useMemo(
        () => ({
            backgroundColor: `rgba(
            ${255 * backgroundColor[0]},
            ${255 * backgroundColor[1]},
            ${255 * backgroundColor[2]},
            ${backgroundColor[3]})`,
            cursor: cursorStyle,
            margin: 0,
            padding: 0,
            height: height,
            width: width,
        }),
        [backgroundColor, cursorStyle, height, width, isDark]
    );
    const viewportStyle = useMemo(
        () => ({
            height: Math.floor(GlViewportHeight),
            width: Math.floor(GlViewportWidth),
            maxHeight: Math.floor(GlViewportHeight),
            maxWidth: Math.floor(GlViewportWidth),
        }),
        [GlViewportHeight, GlViewportWidth]
    );

    // ========== Loading Screen ==========
    if (!isGlobalInstanceReady) {
        return (
            <div style={backgroundStyle} className="moorhen__inner-container">
                <OverlayModal
                    isShown={true}
                    overlay={
                        <MoorhenStack align="center" justify="center">
                            <div>Moorhen is loading...</div>
                            <MoorhenSpinner size="6rem" colour="var(--moorhen-secondary)" />
                        </MoorhenStack>
                    }
                >
                    {" "}
                    <div />
                </OverlayModal>
            </div>
        );
    }

    // ========== Main Interface ==========
    return (
        <>
            <div
                style={backgroundStyle}
                className="moorhen__inner-container"
                ref={containerRef}
                id="moorhen-main-container"
                data-theme={isDark ? "dark" : "light"}
            >
                <div className="moorhen__viewport-container" style={viewportStyle}>
                    {!viewOnly && <MoorhenMainMenu />}
                    <PopupControls />
                    <SnackBars />
                    <ActivityIndicator />
                    <MoorhenModalsContainer />
                    <AtomClickManager />
                    <UpdatingMapsManager />
                    <MoorhenMapsHeadManager />
                    <MoleculesOriginListener />
                    <LongJobSnackNotification />
                    <MoorhenDroppable monomerLibraryPath={monomerLibraryPath} timeCapsuleRef={timeCapsuleRef} commandCentre={commandCentre}>
                        <MoorhenWebMG
                            ref={glRef}
                            monomerLibraryPath={monomerLibraryPath}
                            timeCapsuleRef={timeCapsuleRef}
                            onAtomHovered={onAtomHovered}
                            onSectionHovered={onSectionHovered}
                            urlPrefix={urlPrefix}
                            viewOnly={viewOnly}
                        />
                    </MoorhenDroppable>
                </div>
                <BottomPanelContainer />

                <MoorhenSidePanel />
                {/* Last, over the panels too */}
                <ErrorReportOverlay />
            </div>
        </>
    );
};
