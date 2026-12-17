import { PayloadAction, createSlice } from "@reduxjs/toolkit";
import { BottomPanelIDs, SidePanelIDs } from "@/components/panels";
import { ShownControl } from "@/components/snack-bars/PopupControls/PopupControlList";

/** An error shown over the whole of Moorhen until the user closes it (ErrorReportOverlay) */
export type ErrorReport = {
    id: string;
    title: string;
    /** What happened and what it means for the user, a paragraph each */
    messages: string[];
    /** The errors themselves, for an issue on GitHub. None: no GitHub link either */
    details: string[];
};

const initialState: {
    busy: boolean;
    isTimeCapsuleBusy: boolean;
    isGlobalInstanceReady: boolean;
    isMainMenuOpen: boolean;
    isSceneSelectorOpen: boolean;
    isSearchBarActive: boolean;
    areShortcutsBlocked: boolean;
    shownSidePanel: SidePanelIDs | null;
    /** The side panels with a tab, in the order opened: shown, or minimised. */
    sidePanelTabs: SidePanelIDs[];
    sidePanelWidth: number;
    bottomPanelHeight: number | null;
    shownControl: ShownControl | null;
    controlLocked: number | null;
    clickAwayListenerPauseCount: number;
    /** Shown one at a time, oldest first */
    errorReports: ErrorReport[];
} = {
    busy: false,
    isTimeCapsuleBusy: false,
    isGlobalInstanceReady: false,
    isMainMenuOpen: true,
    isSceneSelectorOpen: false,
    isSearchBarActive: false,
    areShortcutsBlocked: false,
    shownSidePanel: null,
    sidePanelTabs: [],
    sidePanelWidth: 450,
    bottomPanelHeight: 0,
    shownControl: null,
    controlLocked: null,
    clickAwayListenerPauseCount: 0,
    errorReports: [],
};

const globalUISlice = createSlice({
    name: "globalUI",
    initialState,
    reducers: {
        setBusy: (state, action: PayloadAction<boolean>) => {
            state.busy = action.payload;
        },
        setGlobalInstanceReady: (state, action: PayloadAction<boolean>) => {
            state.isGlobalInstanceReady = action.payload;
        },
        setTimeCapsuleBusy: (state, action: PayloadAction<boolean>) => {
            state.isTimeCapsuleBusy = action.payload;
        },
        setMainMenuOpen: (state, action: PayloadAction<boolean>) => {
            state.isMainMenuOpen = action.payload;
        },
        /* Open or close the scene selector. Opening it closes the main menu, which it sits next to */
        setSceneSelectorOpen: (state, action: PayloadAction<boolean>) => {
            state.isSceneSelectorOpen = action.payload;
            if (action.payload) state.isMainMenuOpen = false;
        },
        setSearchBarActive: (state, action: PayloadAction<boolean>) => {
            state.isSearchBarActive = action.payload;
        },
        // API
        /* Block or unblock shortcuts globally. This is used to prevent shortcut actions from being triggered when the user is typing in an input field, for example. */
        setShortCutsBlocked: (state, action: PayloadAction<boolean>) => {
            state.areShortcutsBlocked = action.payload;
        },
        // API
        /* Display the side panel corresponding to the provided ID, or hide the side panel if the payload is null. 
        @param value SidePanelIDs | null */
        setShownSidePanel: (state, action: PayloadAction<SidePanelIDs | null>) => {
            state.shownSidePanel = action.payload;
            if (action.payload !== null && !state.sidePanelTabs.includes(action.payload)) state.sidePanelTabs.push(action.payload);
        },
        /* Open a side panel's tab without showing the panel: whatever is shown stays in front. */
        addSidePanelTab: (state, action: PayloadAction<SidePanelIDs>) => {
            if (!state.sidePanelTabs.includes(action.payload)) state.sidePanelTabs.push(action.payload);
        },
        /* Close a side panel's tab, hiding the panel if it is the one shown. */
        removeSidePanelTab: (state, action: PayloadAction<SidePanelIDs>) => {
            state.sidePanelTabs = state.sidePanelTabs.filter(id => id !== action.payload);
            if (state.shownSidePanel === action.payload) state.shownSidePanel = null;
        },
        // API
        setSidePanelWidth: (state, action: PayloadAction<number>) => {
            state.sidePanelWidth = action.payload;
        },
        setBottomPanelHeight: (state, action: PayloadAction<number>) => {
            state.bottomPanelHeight = action.payload;
        },
        setShownControl: (state, action: PayloadAction<ShownControl | null>) => {
            if (state.controlLocked) return;

            state.shownControl = action.payload;
        },
        lockControls: (state, action: PayloadAction<number>) => {
            state.controlLocked = action.payload;
        },
        unlockControls: (state, action: PayloadAction<number>) => {
            if (state.controlLocked === action.payload) {
                state.controlLocked = null;
            }
        },
        // Reference-counted pausing: independent pauses stack, and an early resume can
        // never leave the click-away listeners disabled for the remaining pauses (the
        // original "listener never re-activated" bug).
        pauseClickAwayListener: state => {
            state.clickAwayListenerPauseCount += 1;
        },
        resumeClickAwayListener: state => {
            state.clickAwayListenerPauseCount = Math.max(0, state.clickAwayListenerPauseCount - 1);
        },
        /* Show an error over the whole of Moorhen, after any shown already */
        showErrorReport: (state, action: PayloadAction<ErrorReport>) => {
            state.errorReports.push(action.payload);
        },
        dismissErrorReport: (state, action: PayloadAction<string>) => {
            state.errorReports = state.errorReports.filter(report => report.id !== action.payload);
        },
    },
});

export const {
    setBusy,
    setTimeCapsuleBusy,
    setGlobalInstanceReady,
    setSearchBarActive,
    setMainMenuOpen,
    setSceneSelectorOpen,
    setShortCutsBlocked,
    setShownSidePanel,
    addSidePanelTab,
    removeSidePanelTab,
    setSidePanelWidth,
    setBottomPanelHeight,
    setShownControl,
    lockControls,
    unlockControls,
    pauseClickAwayListener,
    resumeClickAwayListener,
    showErrorReport,
    dismissErrorReport,
} = globalUISlice.actions;
export default globalUISlice.reducer;
