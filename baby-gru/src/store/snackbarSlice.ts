import { type Middleware, PayloadAction, createSlice } from "@reduxjs/toolkit";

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
    /**
     * Shown once only: when a message with its tag (its text, without a tag) has been shown since Moorhen was
     * started, this one is not shown. For what is worth saying the first time and is noise after.
     */
    once?: boolean;
};

/** What makes two "once" messages the same one: the tag, or the text of a message without a tag */
export const snackbarOnceKey = (payload: Pick<SnackbarPayload, "message" | "tag">): string => payload.tag ?? payload.message;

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
        @param tag An optional tag. A new message with the same tag replaces the previous one, and closeSnackbarByTag closes it.
        @param once If true, the message is shown only the first time: once a message with its tag (its text, without a tag) has been shown since Moorhen was started, it is not shown again. */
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

/**
 * The "once" messages shown since the store was made (`snackbarOnceKey` of each), kept after they are closed: what
 * `snackbarOnceMiddleware` goes by. Beside the list of messages on screen and not in it, as that list is an array
 * that hosts and components read. Not saved anywhere: it starts empty with each store.
 */
const snackbarsShownOnceSlice = createSlice({
    name: "snackbarsShownOnce",
    initialState: [] as string[],
    reducers: {},
    extraReducers: builder => {
        builder.addCase(enqueueSnackbar, (state, action) => {
            const key = snackbarOnceKey(action.payload);
            if (action.payload.once && !state.includes(key)) {
                state.push(key);
            }
        });
    },
});

export const snackbarsShownOnceReducer = snackbarsShownOnceSlice.reducer;

/**
 * Stops a "once" message that has been shown before (`SnackbarPayload.once`): the reducer of the messages cannot
 * see what was shown and closed, the store can. A store made without this middleware shows such a message each time.
 */
export const snackbarOnceMiddleware: Middleware = store => next => action => {
    if (enqueueSnackbar.match(action) && action.payload.once) {
        const shown: string[] | undefined = store.getState().snackbarsShownOnce;
        if (shown?.includes(snackbarOnceKey(action.payload))) {
            return action;
        }
    }
    return next(action);
};
