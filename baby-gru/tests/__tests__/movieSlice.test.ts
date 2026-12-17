/*
 * Several movies in a session (src/store/movieSlice.ts): the one being worked on is the slice's `document`,
 * the others are on its shelf, and the selector lists them all in one order.
 */
import { describe, expect, it } from "@jest/globals";
import reducer, {
    addMovie, appendKeyframe, movieList, newMovie, removeMovie, selectKeyframe, selectMovie, setMovieBusy, setMovieFileName,
    setMovieName, setMoviePlaying, setMovies,
} from "../../src/store/movieSlice";
import type { MovieState } from "../../src/store/movieSlice";
import type { Keyframe } from "../../src/utils/cameraPath";
import { emptyMovie } from "../../src/utils/movieDocument";

const keyframe = (zoom: number): Keyframe => ({ quat: [0, 0, 0, 1], origin: [0, 0, 0], zoom, clipFront: 8, clipBack: 21, fogFront: 8, fogBack: 21 });
const start = (): MovieState => reducer(undefined, { type: "@@init" });
const names = (state: MovieState) => movieList(state).map(movie => movie.document.name);
const apply = (state: MovieState, ...actions: { type: string }[]) => actions.reduce(reducer, state);

/** Three movies, of one, two and no keyframes, the last being worked on */
const three = () =>
    apply(
        start(),
        setMovieName("One"), appendKeyframe(keyframe(1)), setMovieFileName("one.mhm"),
        addMovie(), setMovieName("Two"), appendKeyframe(keyframe(2)), appendKeyframe(keyframe(3)), selectKeyframe(0),
        addMovie()
    );

describe("a session's movies", () => {
    it("start as one, empty", () => {
        expect(names(start())).toEqual(["Untitled movie"]);
        expect(start().position).toBe(0);
    });

    it("gain another, empty, which is the one worked on, under a name none has", () => {
        const state = three();
        expect(names(state)).toEqual(["One", "Two", "Untitled movie"]);
        expect([state.position, state.document.path.keyframes.length, state.selected, state.fileName]).toEqual([2, 0, null, null]);
        expect(names(apply(state, addMovie()))).toEqual(["One", "Two", "Untitled movie", "Untitled movie 2"]);
    });

    it("are each put back as they were left when chosen again: keyframes, selection and file", () => {
        const state = three();
        const first = apply(state, selectMovie(0));
        expect(names(first)).toEqual(["One", "Two", "Untitled movie"]);
        expect([first.position, first.document.name, first.document.path.keyframes.length, first.fileName]).toEqual([0, "One", 1, "one.mhm"]);
        const second = apply(first, selectMovie(1));
        expect([second.position, second.document.path.keyframes.length, second.selected, second.fileName]).toEqual([1, 2, 0, null]);
        // Editing the one worked on leaves the others alone
        const edited = apply(second, appendKeyframe(keyframe(9)), selectMovie(0));
        expect(movieList(edited).map(movie => movie.document.path.keyframes.length)).toEqual([1, 3, 0]);
    });

    it("ignore a movie that is not listed, and the one already worked on", () => {
        const state = three();
        expect(apply(state, selectMovie(7))).toBe(state);
        expect(apply(state, selectMovie(2))).toBe(state);
    });

    it("lose the one worked on when it is deleted: the next is worked on, or the last", () => {
        const middle = apply(three(), selectMovie(1), removeMovie());
        expect([names(middle), middle.position, middle.document.name]).toEqual([["One", "Untitled movie"], 1, "Untitled movie"]);
        const last = apply(middle, removeMovie());
        expect([names(last), last.position, last.document.path.keyframes.length]).toEqual([["One"], 0, 1]);
        // The only one is emptied
        const none = apply(last, removeMovie());
        expect([names(none), none.document.path.keyframes.length, none.fileName]).toEqual([["Untitled movie"], 0, null]);
    });

    it("stay as they are while a movie plays or is exported", () => {
        for (const hold of [setMoviePlaying(true), setMovieBusy(true)]) {
            const state = apply(three(), hold);
            expect(apply(state, selectMovie(0), addMovie(), removeMovie())).toBe(state);
        }
    });

    it("are replaced by a session's, the one it was on being worked on, at its first keyframe", () => {
        const [a, b] = [{ ...emptyMovie("A") }, apply(start(), setMovieName("B"), appendKeyframe(keyframe(1))).document];
        const state = apply(three(), setMovies({ movies: [a, b], active: 1 }));
        expect([names(state), state.position, state.document, state.selected]).toEqual([["A", "B"], 1, b, 0]);
        // None in the session: those there are stay
        expect(names(apply(three(), setMovies({ movies: [] })))).toEqual(["One", "Two", "Untitled movie"]);
    });

    it("are one empty movie again for a new session", () => {
        const state = apply(three(), newMovie());
        expect([names(state), state.position, state.shelf]).toEqual([["Untitled movie"], 0, []]);
    });

    it("take a movie that was opened from a file beside them", () => {
        const opened = apply(start(), setMovieName("Opened"), appendKeyframe(keyframe(4))).document;
        const state = apply(three(), addMovie({ document: opened, fileName: "opened.mhm" }));
        expect([names(state).at(-1), state.document, state.fileName, state.selected]).toEqual(["Opened", opened, "opened.mhm", 0]);
    });
});
