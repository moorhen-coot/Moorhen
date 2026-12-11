import { createSlice, PayloadAction } from "@reduxjs/toolkit";
import type { MoorhenTextStyle } from "../utils/textStyle";
import { DEFAULT_ATOM_ANNOTATION_OFFSET } from "./annotationsSlice";

/**
 * How an atom label (the label shortcut) is made: its text - the atom as the hover panel names it,
 * or its selection (cid) - with or without the atom's B-factor and occupancy as they are when it is
 * made, and its look. A user preference: atom labels are annotations, edited one by one after.
 */
export type AtomLabelDefaults = Omit<MoorhenTextStyle, "text" | "latex"> & {
    /**
     * natural: chain, residue and atom, as the hover panel ("A - Leu 96 - CA"); residueAtom: no
     * chain ("Leu 96 - CA"); residue: the residue only ("Leu 96"); number: its number only ("96");
     * atom: the atom only ("CA"); cid: the selection.
     */
    format: "natural" | "residueAtom" | "residue" | "number" | "atom" | "cid";
    bFactorOccupancy: boolean;
    /** How far the text stands off its atom, in Å, to its right on screen (an annotation's screenOffsetDistance). */
    screenOffsetDistance: number;
};

/** Some fields of AtomLabelDefaults, to change. */
export type AtomLabelDefaultsChanges = Partial<AtomLabelDefaults>;

export const DEFAULT_ATOM_LABEL_DEFAULTS: AtomLabelDefaults = {
    format: "natural",
    bFactorOccupancy: false,
    screenOffsetDistance: DEFAULT_ATOM_ANNOTATION_OFFSET,
    fontFamily: "sans-serif",
    fontPixelSize: 18,
    drawStyle: "fill",
    lineWidth: 1,
};

const initialState: {
    atomLabelDepthMode: boolean;
    GLLabelsFontFamily: string;
    GLLabelsFontSize: number;
    availableFonts: string[];
    atomLabelDefaults: AtomLabelDefaults;
} = {
    atomLabelDepthMode: null,
    GLLabelsFontFamily: null,
    GLLabelsFontSize: null,
    availableFonts: [],
    atomLabelDefaults: DEFAULT_ATOM_LABEL_DEFAULTS,
};

const labelSettingsSlice = createSlice({
    name: "labelSettings",
    initialState: initialState,
    reducers: {
        resetLabelSettings: () => {
            return initialState;
        },
        addAvailableFont: (state, action: PayloadAction<string>) => {
            state.availableFonts.push(action.payload);
        },
        removeAvailableFont: (state, action: PayloadAction<string>) => {
            state.availableFonts = state.availableFonts.filter(item => item !== action.payload);
        },
        emptyAvailableFonts: state => {
            state.availableFonts = [];
        },
        addAvailableFontList: (state, action: PayloadAction<string[]>) => {
            state.availableFonts.push(...action.payload);
        },
        // API
        setAtomLabelDepthMode: (state, action: PayloadAction<boolean>) => {
            state.atomLabelDepthMode = action.payload;
        },
        // API
        setGLLabelsFontFamily: (state, action: PayloadAction<string>) => {
            state.GLLabelsFontFamily = action.payload;
        },
        // API
        setGLLabelsFontSize: (state, action: PayloadAction<number>) => {
            state.GLLabelsFontSize = action.payload;
        },
        // API
        /* Change how new atom labels (the label shortcut) are made: some fields of AtomLabelDefaults. */
        setAtomLabelDefaults: (state, action: PayloadAction<AtomLabelDefaultsChanges>) => {
            state.atomLabelDefaults = { ...state.atomLabelDefaults, ...action.payload };
        },
    },
});

export const {
    emptyAvailableFonts,
    addAvailableFontList,
    setAtomLabelDepthMode,
    setGLLabelsFontFamily,
    setGLLabelsFontSize,
    setAtomLabelDefaults,
    resetLabelSettings,
} = labelSettingsSlice.actions;

export default labelSettingsSlice.reducer;
