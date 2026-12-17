import { PayloadAction, createSlice } from "@reduxjs/toolkit";
import { MoorhenMap } from "../utils/MoorhenMap";
import { MoorhenMolecule } from "../utils/MoorhenMolecule";

export type ResidueSelection = {
    molecule: null | MoorhenMolecule;
    first: null | string;
    second: null | string;
    cid: null | string | string[];
    isMultiCid: boolean;
    label: string;
};

const initialState: {
    devMode: boolean;
    useGemmi: boolean;
    /**
     * Draw molecular, van der Waals and accessible surfaces as Moorhen's smooth surface
     * (smoothSurface.ts) rather than M2T's. A user preference; on by default.
     */
    useSmoothSurface: boolean;
    /**
     * Draw them instead as Moorhen's analytic molecular surface (utils/analyticSurface): the
     * solvent-excluded surface itself, triangulated patch by patch. A user preference; takes
     * precedence over useSmoothSurface.
     */
    useAnalyticSurface: boolean;
    /**
     * Draw glycoblocks with privateer's symbol table (the symbols of its 2D glycan diagrams; sugars it
     * has none for are white hexagons with a letter) rather than glycoblocks' own SNFG tables, which
     * draw modified sugars as their parent sugar. A user preference; on by default.
     */
    glycoBlocksPrivateerSymbols: boolean;
    userPreferencesMounted: boolean;
    appTitle: string;
    cootInitialized: boolean;
    activeMap: MoorhenMap;
    theme: string;
    residueSelection: ResidueSelection;
    selectedThreeDObjectId: string | null;
    /** Which 2D overlay object is showing its handles, or none. Like selectedThreeDObjectId. */
    selected2DObjectId: string | null;
    /**
     * Whether the selected polygon shows its corner points for reshaping, rather than the handles
     * that move, resize and turn it. Off again whenever the selection changes.
     */
    edit2DPoints: boolean;
    /** The map representation whose 2D slice shows manipulation handles (its id), or none */
    movingMapSlice: string | null;
    /** The maps (uids) whose card shows its representations card even with a single one (Draw Settings toggle) */
    multiRepresentationMaps: string[];
    isShowingTomograms: boolean;
    /** Progress of a long task that reports it (e.g. files.batchLoadLigands), shown by the long job notification */
    jobProgress: { label: string; done: number; total: number } | null;
    /** How many files.batchLoadLigands are running: the ligand list waits for them to end before rendering its rows */
    ligandBatchLoads: number;
    isAnimatingTrajectory: boolean;
    isChangingRotamers: boolean;
    isDraggingAtoms: boolean;
    isRotatingAtoms: boolean;
    newCootCommandExit: boolean;
    newCootCommandStart: boolean;
    useRamaRefinementRestraints: boolean;
    useTorsionRefinementRestraints: false;
    defaultExpandDisplayCards: boolean;
    transparentModalsOnMouseOut: boolean;
    showHoverInfo: boolean;
    viewOnly: boolean;
    allowScripting: boolean;
    /** @deprecated Read by nothing: the Fit ligand modal always offers to save a pose as a new molecule. */
    allowAddNewFittedLigand: boolean;
    /** @deprecated Read by nothing: the Fit ligand modal no longer merges a pose into the model. */
    allowMergeFittedLigand: boolean;
    disableFileUpload: boolean;
} = {
    devMode: null,
    useGemmi: true,
    useSmoothSurface: true,
    useAnalyticSurface: false,
    glycoBlocksPrivateerSymbols: true,
    userPreferencesMounted: false,
    appTitle: "Moorhen",
    cootInitialized: false,
    activeMap: null,
    theme: "flatly",

    showHoverInfo: true,
    selectedThreeDObjectId: null,
    selected2DObjectId: null,
    edit2DPoints: false,
    movingMapSlice: null,
    multiRepresentationMaps: [],
    residueSelection: {
        molecule: null,
        first: null,
        second: null,
        cid: null,
        isMultiCid: false,
        label: null,
    } as ResidueSelection,
    defaultExpandDisplayCards: null,
    transparentModalsOnMouseOut: null,
    isShowingTomograms: false,
    jobProgress: null,
    ligandBatchLoads: 0,
    isAnimatingTrajectory: false,
    isChangingRotamers: false,
    isDraggingAtoms: false,
    isRotatingAtoms: false,
    newCootCommandExit: false,
    newCootCommandStart: false,
    useRamaRefinementRestraints: false,
    useTorsionRefinementRestraints: false,
    viewOnly: false,
    allowScripting: false,
    allowAddNewFittedLigand: false,
    allowMergeFittedLigand: false,
    disableFileUpload: false,
};

const generalStatesSlice = createSlice({
    name: "generalStates",
    initialState: initialState,
    reducers: {
        resetGeneralStates: () => {
            return initialState;
        },
        setIsShowingTomograms: (state, action: PayloadAction<boolean>) => {
            state.isShowingTomograms = action.payload;
        },
        // API globalUI
        setJobProgress: (state, action: PayloadAction<{ label: string; done: number; total: number } | null>) => {
            state.jobProgress = action.payload;
        },
        /** true when a ligand batch load starts, false when it ends (however it ends) */
        setLigandBatchLoading: (state, action: PayloadAction<boolean>) => {
            state.ligandBatchLoads = Math.max(0, state.ligandBatchLoads + (action.payload ? 1 : -1));
        },
        setIsAnimatingTrajectory: (state, action: PayloadAction<boolean>) => {
            state.isAnimatingTrajectory = action.payload;
        },
        toggleCootCommandStart: state => {
            state.newCootCommandStart = !state.newCootCommandStart;
        },
        toggleCootCommandExit: state => {
            state.newCootCommandExit = !state.newCootCommandExit;
        },
        setIsChangingRotamers: (state, action: PayloadAction<boolean>) => {
            state.isChangingRotamers = action.payload;
        },
        setIsDraggingAtoms: (state, action: PayloadAction<boolean>) => {
            state.isDraggingAtoms = action.payload;
        },
        setIsRotatingAtoms: (state, action: PayloadAction<boolean>) => {
            state.isRotatingAtoms = action.payload;
        },
        setTheme: (state, action: PayloadAction<string>) => {
            state.theme = action.payload;
        },
        // API generalOptions
        /* Set the view-only mode of the application. In view-only mode, users can interact with the visualisation but cannot make any modifications to the loaded structures or maps.*/
        setViewOnly: (state, action: PayloadAction<boolean>) => {
            state.viewOnly = action.payload;
        },
        // API globalUI
        setShowHoverInfo: (state, action: PayloadAction<boolean>) => {
            state.showHoverInfo = action.payload;
        },
        // API maps
        /**
         * The active map: the one refined against, and the one the mouse wheel changes the contour level of, with the
         * maps linked to it as its children (`mapLinks`, which listens for this). To set the two apart:
         * `setRefinementMap` and `setMapScroll`.
         */
        setActiveMap: (state, action: PayloadAction<MoorhenMap>) => {
            state.activeMap = action.payload as unknown as typeof state.activeMap;
        },
        /** The map refined against (`activeMap`), leaving the mouse wheel on the maps it is on */
        setRefinementMap: (state, action: PayloadAction<MoorhenMap>) => {
            state.activeMap = action.payload as unknown as typeof state.activeMap;
        },
        setCootInitialized: (state, action: PayloadAction<boolean>) => {
            state.cootInitialized = action.payload;
        },
        setAppTittle: (state, action: PayloadAction<string>) => {
            state.appTitle = action.payload;
        },
        setUserPreferencesMounted: (state, action: PayloadAction<boolean>) => {
            state.userPreferencesMounted = action.payload;
        },
        // API globalUI
        /* Show dev menu and extra tools */
        setDevMode: (state, action: PayloadAction<boolean>) => {
            state.devMode = action.payload;
        },
        // API  generalOptions
        setUseGemmi: (state, action: PayloadAction<boolean>) => {
            state.useGemmi = action.payload;
        },
        setUseSmoothSurface: (state, action: PayloadAction<boolean>) => {
            state.useSmoothSurface = action.payload;
        },
        setUseAnalyticSurface: (state, action: PayloadAction<boolean>) => {
            state.useAnalyticSurface = action.payload;
        },
        setGlycoBlocksPrivateerSymbols: (state, action: PayloadAction<boolean>) => {
            state.glycoBlocksPrivateerSymbols = action.payload;
        },
        clearResidueSelection: state => {
            state.residueSelection = {
                molecule: null,
                first: null,
                second: null,
                cid: null,
                isMultiCid: false,
                label: null,
            };
        },
        /**
         * Which 3D object is showing manipulation handles, or none.
         *
         * Here rather than in the objects themselves: it is a property of what the interface is
         * doing, not of the object, and has no business being saved into a session.
         */
        setSelectedThreeDObject: (state, action: PayloadAction<string | null>) => {
            state.selectedThreeDObjectId = action.payload;
            // One thing has handles at a time.
            if (action.payload !== null) state.movingMapSlice = null;
        },
        /**
         * Which map representation's 2D slice is showing manipulation handles (its id), or none: as
         * setSelectedThreeDObject for a 3D object, and the two take turns.
         */
        setMovingMapSlice: (state, action: PayloadAction<string | null>) => {
            state.movingMapSlice = action.payload;
            if (action.payload !== null) state.selectedThreeDObjectId = null;
        },
        /** Show a map's representations card in its card even with a single representation (or stop) */
        setMapMultiRepresentation: (state, action: PayloadAction<{ mapUid: string; on: boolean }>) => {
            const others = state.multiRepresentationMaps.filter(uid => uid !== action.payload.mapUid);
            state.multiRepresentationMaps = action.payload.on ? [...others, action.payload.mapUid] : others;
        },
        /** Which 2D overlay object is showing its handles, or none. */
        setSelected2DObject: (state, action: PayloadAction<string | null>) => {
            if (state.selected2DObjectId !== action.payload) state.edit2DPoints = false;
            state.selected2DObjectId = action.payload;
        },
        setEdit2DPoints: (state, action: PayloadAction<boolean>) => {
            state.edit2DPoints = action.payload;
        },
        setResidueSelection: (state, action: PayloadAction<ResidueSelection>) => {
            state.residueSelection = action.payload as unknown as typeof state.residueSelection;
        },
        setMoleculeResidueSelection: (state, action: PayloadAction<MoorhenMolecule>) => {
            state.residueSelection.molecule = action.payload as unknown as typeof state.residueSelection.molecule;
        },
        setStopResidueSelection: (state, action: PayloadAction<string>) => {
            state.residueSelection.second = action.payload;
        },
        setStartResidueSelection: (state, action: PayloadAction<string>) => {
            state.residueSelection.first = action.payload;
        },
        setCidResidueSelection: (state, action: PayloadAction<string>) => {
            state.residueSelection.cid = action.payload;
        },
        setDefaultExpandDisplayCards: (state, action: PayloadAction<boolean>) => {
            state.defaultExpandDisplayCards = action.payload;
        },
        setTransparentModalsOnMouseOut: (state, action: PayloadAction<boolean>) => {
            state.transparentModalsOnMouseOut = action.payload;
        },
        setAllowScripting: (state, action: PayloadAction<boolean>) => {
            state.allowScripting = action.payload;
        },
        /** @deprecated No effect (see allowAddNewFittedLigand); kept so hosts that call it still compile. */
        setAllowAddNewFittedLigand: (state, action: PayloadAction<boolean>) => {
            state.allowAddNewFittedLigand = action.payload;
        },
        /** @deprecated No effect (see allowMergeFittedLigand); kept so hosts that call it still compile. */
        setAllowMergeFittedLigand: (state, action: PayloadAction<boolean>) => {
            state.allowMergeFittedLigand = action.payload;
        },
        // API  generalOptions
        /* disable file upload through the interface, API call still works normally */
        setDisableFileUpload: (state, action: PayloadAction<boolean>) => {
            state.disableFileUpload = action.payload;
        },
    },
});

export const {
    setSelectedThreeDObject,
    setSelected2DObject,
    setEdit2DPoints,
    setMovingMapSlice,
    setActiveMap,
    setRefinementMap,
    setMapMultiRepresentation,
    setViewOnly,
    setTheme,
    setIsDraggingAtoms,
    setAppTittle,
    setUserPreferencesMounted,
    setDevMode,
    setCootInitialized,
    setStopResidueSelection,
    setStartResidueSelection,
    clearResidueSelection,
    setMoleculeResidueSelection,
    setResidueSelection,
    setCidResidueSelection,
    setIsRotatingAtoms,
    setIsChangingRotamers,
    toggleCootCommandExit,
    toggleCootCommandStart,
    setIsAnimatingTrajectory,
    resetGeneralStates,
    setIsShowingTomograms,
    setJobProgress,
    setLigandBatchLoading,
    setDefaultExpandDisplayCards,
    setTransparentModalsOnMouseOut,
    setUseGemmi,
    setUseSmoothSurface,
    setUseAnalyticSurface,
    setGlycoBlocksPrivateerSymbols,
    setShowHoverInfo,
    setAllowScripting,
    setAllowAddNewFittedLigand,
    setAllowMergeFittedLigand,
    setDisableFileUpload,
} = generalStatesSlice.actions;

export default generalStatesSlice.reducer;
