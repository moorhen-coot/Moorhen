import { createSlice, PayloadAction } from "@reduxjs/toolkit";
import { matchesTags, Tags } from "../utils/tags";

export type VectorsCoordMode = "atoms" | "points" | "atompoint";
export type VectorsLabelMode = "none" | "start" | "end" | "middle";
export type VectorsDrawMode = "cylinder" | "dashedcylinder";
export type VectorsArrowMode = "none" | "start" | "end" | "both";

export interface MoorhenVector {
    coordsMode: VectorsCoordMode;
    labelMode: VectorsLabelMode;
    labelText: string;
    drawMode: VectorsDrawMode;
    arrowMode: VectorsArrowMode;
    xFrom: number;
    yFrom: number;
    zFrom: number;
    xTo: number;
    yTo: number;
    zTo: number;
    cidFrom: string;
    cidTo: string;
    molFromUniqueId: string;
    molToUniqueId: string;
    uniqueId: string;
    vectorColour: { r: number; g: number; b: number };
    textColour: { r: number; g: number; b: number };
    radius?: number;
    /**
     * Who made this vector, and how it should group. See utils/tags.
     *
     * Replaces both customTags below and the older habit of writing a tag into uniqueId.
     */
    tags?: Tags;
    /**
     * Whether this may be changed in place.
     *
     * Set by whatever owns it - a custom representation, say - to mean "this geometry follows
     * from something else, so editing it here would only put the two out of step". The API's
     * `edit` does nothing to a locked item, including to this field, and the drag handles are
     * not offered for one.
     *
     * Deleting is deliberately still allowed. An owner that redraws recreates what it owns, so a
     * deletion is self-correcting rather than something to defend against, and refusing it would
     * leave the owner unable to clear its own on redraw.
     */
    locked?: boolean;
    /**
     * Shown in its side panel's list. Absent means listed. False keeps it out of the list - and so
     * out of "Delete all" - while it is still drawn, kept in scenes and sessions, and reached through
     * the API: for what an app draws and manages itself.
     */
    listed?: boolean;
    /** Drawn or not. Absent means shown, so vectors made before this existed still are. */
    visible?: boolean;
    /**
     * @deprecated Superseded by `tags`. Kept so a session saved earlier round-trips unchanged;
     * nothing reads it.
     */
    customTags?: string[]
    dashSpacing?: number;
    arrowHeadLength?: number;
    arrowHeadRadiusScale?: number;
    labelFontSize?: number;
    /**
     * How far the label stands off the vector, in Å - so the gap grows and shrinks with the
     * vector as the view zooms - at right angles to it on screen however the view turns (0: on it).
     * Positive is to the left of the vector as it points across the screen, negative to the right:
     * the sign flips the label to the other side. Absent: DEFAULT_MIDDLE_LABEL_OFFSET for a middle label, which would
     * otherwise sit on its own vector, and 0 for one at an end. See labelScreenOffsetOf.
     */
    labelScreenOffsetDistance?: number;
    /** Typeset labelText as LaTeX. labelFontSize is then the em size. */
    labelIsLatex?: boolean;
    /**
     * Label the vector with its own length, in Å, worked out each time it is drawn - so a vector
     * between atoms keeps the right figure as they move. labelText and labelIsLatex are then not
     * used (but kept, for switching back).
     */
    labelIsMeasure?: boolean;
}

/**
 * A vector as saved before labels had a LaTeX switch, brought up to date.
 *
 * LaTeX used to be inferred from a label written as `$...$`. That now means the switch on and the
 * dollars dropped. A vector that already says either way is returned unchanged, so this is safe
 * to apply to anything loaded.
 */
/** A middle label's distance off its vector when it sets none, in Å: clear of a measure's cylinder. */
export const DEFAULT_MIDDLE_LABEL_OFFSET = 0.3;

/** How far a vector's label stands off it, in Å: its own setting, else the default for where it is. */
export const labelScreenOffsetOf = (vec: Pick<MoorhenVector, "labelMode" | "labelScreenOffsetDistance">): number =>
    vec.labelScreenOffsetDistance ?? (vec.labelMode === "middle" ? DEFAULT_MIDDLE_LABEL_OFFSET : 0);

export const migrateVectorLatexLabel = <T extends Pick<MoorhenVector, "labelText"> & { labelIsLatex?: boolean }>(vector: T): T => {
    if (vector.labelIsLatex !== undefined) return vector;
    const text = vector.labelText;
    if (typeof text === "string" && text.length >= 2 && text.startsWith("$") && text.endsWith("$")) {
        return { ...vector, labelText: text.substring(1, text.length - 1), labelIsLatex: true };
    }
    return vector;
};

const initialState: { vectorsList: MoorhenVector[] } = {
    vectorsList: [],
};

const vectorsSlice = createSlice({
    name: "vectors",
    initialState: initialState,
    reducers: {
        // API
        /**
         * Vectors that do not say whether their label is LaTeX are read the old way ($...$), so a
         * caller or scene from before the switch keeps its typeset labels.
         */
        addVectors: (state, action: PayloadAction<MoorhenVector[]>) => {
            state.vectorsList.push(...action.payload.map(migrateVectorLatexLabel));
        },
        // API
        addVector: (state, action: PayloadAction<MoorhenVector>) => {
            state.vectorsList.push(migrateVectorLatexLabel(action.payload));
        },
        // API
        removeVectors: (state, action: PayloadAction<MoorhenVector[]>) => {
            const ids = action.payload.map(x => x.uniqueId);
            state.vectorsList = state.vectorsList.filter(item => !ids.includes(item.uniqueId));
        },
        // API
        /**
         * @deprecated Matches a substring of uniqueId, from when a tag was written into the
         * identifier. Use removeVectorsByTag. Kept because it is public and takes an arbitrary
         * string, so identifiers in the wild carry tags that cannot be migrated.
         */
        removeVectorsMatchingIDString: (state, action: PayloadAction<string>) => {
            state.vectorsList = state.vectorsList.filter(item => !item.uniqueId.includes(action.payload));
        },
        // API
        /**
         * Remove every vector carrying all of the given tags. One pair removes a whole group,
         * several narrow it: { source: "xpid" } takes every XPID vector, and adding
         * { molecule: uid } restricts it to one molecule's. An empty query removes nothing, so
         * that a tag object which came out empty by accident cannot clear the scene; use
         * emptyVectors to mean all of them.
         */
        removeVectorsByTag: (state, action: PayloadAction<Tags>) => {
            const query = action.payload;
            if (!query || Object.keys(query).length === 0) {
                return;
            }
            state.vectorsList = state.vectorsList.filter(item => !matchesTags(item, query));
        },
        // API
        /** Remove one vector by its uniqueId, without needing the vector itself. */
        removeVectorById: (state, action: PayloadAction<string>) => {
            state.vectorsList = state.vectorsList.filter(item => item.uniqueId !== action.payload);
        },
        // API
        /** Remove several vectors by their uniqueIds, without needing the vectors themselves. */
        removeVectorsByIds: (state, action: PayloadAction<string[]>) => {
            const ids = new Set(action.payload);
            state.vectorsList = state.vectorsList.filter(item => !ids.has(item.uniqueId));
        },
        // API
        removeVector: (state, action: PayloadAction<MoorhenVector>) => {
            state.vectorsList = state.vectorsList.filter(item => item.uniqueId !== action.payload.uniqueId);
        },
        // API
        /** Show or hide one vector. Allowed on a locked one: hiding does not change its geometry. */
        setVectorVisible: (state, action: PayloadAction<{ uniqueId: string; visible: boolean }>) => {
            const vector = state.vectorsList.find(item => item.uniqueId === action.payload.uniqueId);
            if (vector) vector.visible = action.payload.visible;
        },
        // API
        /**
         * Replace a vector in place, keeping its place in the list. Does nothing to a locked one
         * or to an id that is not there.
         */
        updateVector: (state, action: PayloadAction<MoorhenVector>) => {
            const index = state.vectorsList.findIndex(item => item.uniqueId === action.payload.uniqueId);
            if (index !== -1 && !state.vectorsList[index].locked) {
                state.vectorsList[index] = migrateVectorLatexLabel(action.payload);
            }
        },
        // API
        emptyVectors: state => {
            return initialState;
        },
    },
});

export const {
    addVector,
    removeVector,
    emptyVectors,
    addVectors,
    removeVectors,
    removeVectorsMatchingIDString,
    removeVectorsByTag,
    removeVectorById,
    removeVectorsByIds,
    setVectorVisible,
    updateVector,
} = vectorsSlice.actions;

export default vectorsSlice.reducer;
