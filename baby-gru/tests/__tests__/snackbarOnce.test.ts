/**
 * Messages shown once only (`enqueueSnackbar({ once: true })`, src/store/snackbarSlice.ts): once such a message has
 * been shown since the store was made, the same one is not shown again, whether the first is still on screen or
 * was closed. Other messages are shown each time.
 */
import { describe, expect, it } from "@jest/globals";
import { configureStore } from "@reduxjs/toolkit";
import { createMoorhenStore } from "../../src/store/MoorhenReduxStore";
import snackBarsReducer, { clearSnackbar, closeSnackbarByTag, enqueueSnackbar } from "../../src/store/snackbarSlice";

const messages = (store: { getState: () => { snackBars: { message: string }[] } }) =>
    store.getState().snackBars.map(snackbar => snackbar.message);

describe("a message shown once only", () => {
    it("is shown the first time, and not again once it has been closed", () => {
        const store = createMoorhenStore();
        store.dispatch(enqueueSnackbar({ message: "Maps are hidden here", tag: "hidden-maps", once: true }));
        expect(messages(store)).toEqual(["Maps are hidden here"]);
        store.dispatch(closeSnackbarByTag({ tag: "hidden-maps" }));
        store.dispatch(enqueueSnackbar({ message: "Maps are hidden here", tag: "hidden-maps", once: true }));
        expect(messages(store)).toEqual([]);
        // Nor after every message was cleared
        store.dispatch(clearSnackbar());
        store.dispatch(enqueueSnackbar({ message: "Maps are hidden here", tag: "hidden-maps", once: true }));
        expect(messages(store)).toEqual([]);
    });

    it("asked for again while it is on screen: left as it is, not started again", () => {
        const store = createMoorhenStore();
        store.dispatch(enqueueSnackbar({ message: "Maps are hidden here", tag: "hidden-maps", once: true }));
        const [first] = store.getState().snackBars;
        store.dispatch(enqueueSnackbar({ message: "Maps are hidden here", tag: "hidden-maps", once: true }));
        expect(store.getState().snackBars).toEqual([first]);
    });

    it("is the same message by its tag, whatever it says; by its text when it has no tag", () => {
        const store = createMoorhenStore();
        store.dispatch(enqueueSnackbar({ message: "2 maps are hidden", tag: "hidden-maps", once: true }));
        store.dispatch(enqueueSnackbar({ message: "3 maps are hidden", tag: "hidden-maps", once: true }));
        store.dispatch(enqueueSnackbar({ message: "Another thing", tag: "another", once: true }));
        expect(messages(store)).toEqual(["2 maps are hidden", "Another thing"]);

        store.dispatch(clearSnackbar());
        store.dispatch(enqueueSnackbar({ message: "No tag", once: true }));
        store.dispatch(clearSnackbar());
        store.dispatch(enqueueSnackbar({ message: "No tag", once: true }));
        store.dispatch(enqueueSnackbar({ message: "No tag either", once: true }));
        expect(messages(store)).toEqual(["No tag either"]);
    });

    it("does not stop the same message asked for without it", () => {
        const store = createMoorhenStore();
        store.dispatch(enqueueSnackbar({ message: "Saved", tag: "saved", once: true }));
        store.dispatch(clearSnackbar());
        store.dispatch(enqueueSnackbar({ message: "Saved", tag: "saved" }));
        expect(messages(store)).toEqual(["Saved"]);
        // And a message shown without it does not count as shown once
        store.dispatch(enqueueSnackbar({ message: "Loaded", tag: "loaded" }));
        store.dispatch(clearSnackbar());
        store.dispatch(enqueueSnackbar({ message: "Loaded", tag: "loaded", once: true }));
        expect(messages(store)).toEqual(["Loaded"]);
    });

    it("starts again with each store", () => {
        const first = createMoorhenStore();
        first.dispatch(enqueueSnackbar({ message: "Once", once: true }));
        const second = createMoorhenStore();
        second.dispatch(enqueueSnackbar({ message: "Once", once: true }));
        expect(messages(second)).toEqual(["Once"]);
    });

    it("in a store a host made from the reducer alone: shown each time, as any message", () => {
        const store = configureStore({ reducer: { snackBars: snackBarsReducer } });
        store.dispatch(enqueueSnackbar({ message: "Once", once: true }));
        store.dispatch(clearSnackbar());
        store.dispatch(enqueueSnackbar({ message: "Once", once: true }));
        expect(messages(store)).toEqual(["Once"]);
    });
});
