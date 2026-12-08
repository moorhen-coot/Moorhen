
import { createSlice, PayloadAction } from "@reduxjs/toolkit";
import type { ConformationalChange } from "@/utils/conformationalChange";

export interface SavedConformationalChange {
    transformation: ConformationalChange;
    moleculeUniqueId: string;
}

export interface ConformationalChangesState {
    transformationsList: SavedConformationalChange[];
}

const initialState: ConformationalChangesState = {
    transformationsList: [],
};

const conformationalChangesSlice = createSlice({
    name: "conformationalChanges",
    initialState,
    reducers: {
        addTransformation: (
            state,
            action: PayloadAction<SavedConformationalChange>
        ) => {
            state.transformationsList.push(action.payload);
        },

        addTransformations: (
            state,
            action: PayloadAction<SavedConformationalChange[]>
        ) => {
            state.transformationsList.push(...action.payload);
        },

        removeTransformationById: (
            state,
            action: PayloadAction<string>
        ) => {
            state.transformationsList = state.transformationsList.filter(
                item => item.transformation.uniqueId !== action.payload
            );
        },

        removeTransformationsByIds: (
            state,
            action: PayloadAction<string[]>
        ) => {
            const ids = new Set(action.payload);

            state.transformationsList = state.transformationsList.filter(
                item => !ids.has(item.transformation.uniqueId)
            );
        },

        updateTransformationName: (
            state,
            action: PayloadAction<{ uniqueId: string; name: string }>
        ) => {
            const item = state.transformationsList.find(
                item => item.transformation.uniqueId === action.payload.uniqueId
            );

            if (item) {
                item.transformation.name = action.payload.name;
            }
        },
        emptyTransformations: () => initialState,
    },
});

export const {
    addTransformation,
    addTransformations,
    removeTransformationById,
    removeTransformationsByIds,
    updateTransformationName,
    emptyTransformations,
} = conformationalChangesSlice.actions;

export default conformationalChangesSlice.reducer;
