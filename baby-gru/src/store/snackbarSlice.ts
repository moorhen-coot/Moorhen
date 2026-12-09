import { PayloadAction, createSlice } from "@reduxjs/toolkit";

export type Snackbar = {
    message: string;
    variant: "success" | "error" | "warning" | "info";
    /** false: the message stays, with a close button, until closed */
    autoHide: boolean;
    autoHideDuration: number;
    createdAt: number;
    uid: string;
    tag?: string;
};

export type SnackbarPayload = {
    message: string;
    variant?: "success" | "error" | "warning" | "info";
    autoHide?: boolean;
    autoHideDuration?: number | null;
    tag?: string;
};

const initialState: Snackbar[] = [];

const snackbarSlice = createSlice({
    name: "snackbar",
    initialState,
    reducers: {
        // API
        /* Display a message on the interface with the provided content and styling options.
        @param message The content of the message to be displayed.
        @param variant The styling variant for the message, which can be "success", "error", "warning", or "info". Defaults to "info" if not provided.
        @param autoHide Whether the message hides by itself after autoHideDuration. Defaults to true. If false, the message stays, with a close button, until the user closes it or closeSnackbar / closeSnackbarByTag is dispatched.
        @param autoHideDuration The duration in milliseconds for which the message should be displayed before automatically hiding, when autoHide is true. Defaults to 6000 milliseconds if not provided or null.
        @param tag An optional tag. A new message with the same tag replaces the previous one, and closeSnackbarByTag closes it. */
        enqueueSnackbar: (state, action: PayloadAction<SnackbarPayload>) => {
            // A tagged snackbar replaces the one with its tag. Untagged ones all have `tag` undefined, so they must not
            // be matched by it: each untagged snackbar used to replace the one before (a scene's "uses maps that are not
            // loaded" warning was gone at once, replaced by the switch's "Loaded")
            if (action.payload.tag !== undefined) {
                const existingTag = state.findIndex(snackbar => snackbar.tag === action.payload.tag);
                if (existingTag !== -1) {
                    state.splice(existingTag, 1);
                }
            }

            const existingMessage = state.findIndex(snackbar => snackbar.message === action.payload.message);
            if (existingMessage !== -1) {
                state.splice(existingMessage, 1);
            }

            const autoHide = action.payload.autoHide ?? true;

            state.push({
                message: action.payload.message,
                variant: action.payload.variant || "info",
                autoHide,
                autoHideDuration: action.payload.autoHideDuration ?? 6000,
                createdAt: Date.now(),
                uid: `${Date.now()}-${Math.random()}`,
                tag: action.payload.tag,
            });
        },
        // API
        // Remove the message with the specified unique identifier from the display.
        closeSnackbar: (state, action: PayloadAction<{ uid: string }>) => {
            const index = state.findIndex(snackbar => snackbar.uid === action.payload.uid);
            if (index !== -1) {
                state.splice(index, 1);
            }
        },
        // API
        // Remove the message(s) with the specified tag from the display.
        closeSnackbarByTag: (state, action: PayloadAction<{ tag: string }>) => {
            return state.filter(snackbar => snackbar.tag !== action.payload.tag);
        },
        // API
        // Clear all messages from the display.
        clearSnackbar: state => {
            state.length = 0;
        },
    },
});

export const { enqueueSnackbar, closeSnackbar, closeSnackbarByTag, clearSnackbar } = snackbarSlice.actions;
export default snackbarSlice.reducer;
