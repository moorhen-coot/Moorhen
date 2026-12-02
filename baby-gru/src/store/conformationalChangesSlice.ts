
import { createSlice, PayloadAction } from "@reduxjs/toolkit";
import type { ConformationalChange } from "@/utils/conformationalChange";

export interface ConformationalChangesState {
    transformationsList: ConformationalChange[];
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
            action: PayloadAction<ConformationalChange>
        ) => {
            state.transformationsList.push(action.payload);
        },

        addTransformations: (
            state,
            action: PayloadAction<ConformationalChange[]>
        ) => {
            state.transformationsList.push(...action.payload);
        },

        removeTransformationById: (
            state,
            action: PayloadAction<string>
        ) => {
            state.transformationsList = state.transformationsList.filter(
                transformation => transformation.uniqueId !== action.payload
            );
        },

        removeTransformationsByIds: (
            state,
            action: PayloadAction<string[]>
        ) => {
            const ids = new Set(action.payload);

            state.transformationsList = state.transformationsList.filter(
                transformation => !ids.has(transformation.uniqueId)
            );
        },

        updateTransformationName: (
            state,
            action: PayloadAction<{ uniqueId: string; name: string }>
        ) => {
            const transformation = state.transformationsList.find(
                item => item.uniqueId === action.payload.uniqueId
            );

            if (transformation) {
                transformation.name = action.payload.name;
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
