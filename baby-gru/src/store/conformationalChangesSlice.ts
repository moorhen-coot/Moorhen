
import { createSlice, PayloadAction } from "@reduxjs/toolkit";
import type {
    ConformationalChange,
    ConformationalAnalysis
} from "@/utils/conformationalChange";

export interface SavedConformationalAnalysis {
    uniqueId: string;
    analysis: ConformationalAnalysis;

    reference: {
        structureName: string;
        modelNumber: number;
    };

    comparison: {
        structureName: string;
        modelNumber: number;
    };

    alignmentSelection: {
        reference: string;
        comparison: string;
    };

    analysisSelection: {
        reference: string;
        comparison: string;
    };
}

export interface SavedConformationalChange {
    transformation: ConformationalChange;
    moleculeUniqueId: string;
    analyses: SavedConformationalAnalysis[];
}

type NewSavedConformationalChange = Omit<
    SavedConformationalChange,
    "analyses"
>;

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
            action: PayloadAction<NewSavedConformationalChange>
        ) => {
            state.transformationsList.push({
                ...action.payload,
                analyses: []
            });
        },

        addTransformations: (
            state,
            action: PayloadAction<NewSavedConformationalChange[]>
        ) => {
            state.transformationsList.push(
                ...action.payload.map(item => ({
                    ...item,
                    analyses: []
                }))
            );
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

        emptyTransformations: state => {
            state.transformationsList = [];
        },

        addAnalysisToTransformation: (
            state,
            action: PayloadAction<{
                transformationUniqueId: string;
                analysis: SavedConformationalAnalysis;
            }>
        ) => {
            const transformation = state.transformationsList.find(
                item =>
                    item.transformation.uniqueId ===
                    action.payload.transformationUniqueId
            );

            if (transformation) {
                transformation.analyses.push(action.payload.analysis);
            }
        },

        removeAnalysisFromTransformation: (
            state,
            action: PayloadAction<{
                transformationUniqueId: string;
                analysisUniqueId: string;
            }>
        ) => {
            const transformation = state.transformationsList.find(
                item =>
                    item.transformation.uniqueId ===
                    action.payload.transformationUniqueId
            );

            if (transformation) {
                transformation.analyses =
                    transformation.analyses.filter(
                        analysis =>
                            analysis.uniqueId !==
                            action.payload.analysisUniqueId
                    );
            }
        },
    },
});

export const {
    addTransformation,
    addTransformations,
    removeTransformationById,
    removeTransformationsByIds,
    updateTransformationName,
    emptyTransformations,
    addAnalysisToTransformation,
    removeAnalysisFromTransformation,
} = conformationalChangesSlice.actions;

export default conformationalChangesSlice.reducer;
