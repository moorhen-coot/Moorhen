/**
 * The movie being authored.
 *
 * In the store rather than in the panel, for one reason: a movie outlives the panel. Side panels
 * are unmounted when they are closed, so a document held in component state would be thrown away
 * by closing the panel to look at something - which, since authoring a movie consists largely of
 * looking at things, would happen constantly.
 *
 * All the editing lives in utils/movieEditing as plain functions. The reducers here only say which
 * one to call, so the rules that matter - a deleted keyframe merging its segments, an object
 * introduced to every keyframe rather than one - are tested without a store.
 *
 * ON FROZEN STATE
 *
 * Redux Toolkit freezes state in development. Two consequences worth stating, because both have
 * bitten this codebase already:
 *
 *  - every editing function returns a new document and mutates nothing, which is what makes them
 *    safe here;
 *  - a keyframe taken *out* of here and handed to the camera must be copied first. captureKeyframe
 *    stores plain arrays and cameraTargetFrom copies them element by element, so the live path is
 *    safe; anything new that reaches into a keyframe's quat should do the same rather than hand
 *    the array to a renderer that mutates in place.
 */

import { createSlice, type PayloadAction } from "@reduxjs/toolkit";
import type { Keyframe, Motion, Segment } from "../utils/cameraPath";
import { type MovieDocument, type MovieOutputSettings, emptyMovie } from "../utils/movieDocument";
import {
    addKeyframe, applySceneToAll, cloneKeyframe, deleteKeyframe, introduceObject, moveKeyframe,
    releaseObject, removeTrailingSegment, replaceKeyframe, setObjectOpacity,
    setSegment,
} from "../utils/movieEditing";

/** A movie that is not the one being worked on, with what is put back when it is chosen again. */
export interface ShelvedMovie {
    document: MovieDocument;
    selected: number | null;
    fileName: string | null;
}

export interface MovieState {
    document: MovieDocument;
    /**
     * The session's other movies, in the order the selector lists them. The one being worked on is
     * not among them: it is `document`, `selected` and `fileName` above, which is where everything
     * that edits or plays a movie reads it, and it is listed at `position`. See `movieList`.
     */
    shelf: ShelvedMovie[];
    /** Where the movie being worked on is listed among the others: 0 to `shelf.length`. */
    position: number;
    /**
     * Which keyframe the panel is working on, or null for none.
     *
     * Kept beside the document rather than in the panel because deleting a keyframe has to move
     * it, and a selection that outlived the thing it pointed at would read as an empty editor
     * over a movie that plainly has keyframes in it.
     */
    selected: number | null;
    /** Where the document came from, for the title bar and for deciding what Save means. */
    fileName: string | null;
    /**
     * A movie is playing or being rendered. The scene must not change under it: switching scene
     * deletes the representations it fades, and a snapshot moves the camera it holds.
     */
    isPlaying: boolean;
    /**
     * The movie is being exported, saved or opened: long enough that none of them, nor Play, may be
     * started meanwhile. In the store with `status` because whoever does the work is not the panel
     * (MovieManager): closing the panel must not lose either.
     */
    busy: boolean;
    /** The last thing that happened to the movie, in words for the panel. Empty for nothing to say. */
    status: string;
}

const initialState: MovieState = {
    document: emptyMovie(),
    shelf: [],
    position: 0,
    selected: null,
    fileName: null,
    isPlaying: false,
    busy: false,
    status: "",
};

/** Keep the selection pointing at something, after the list it indexes has changed length. */
const clampSelection = (state: MovieState) => {
    const count = state.document.path.keyframes.length;
    if (count === 0) state.selected = null;
    else if (state.selected === null) state.selected = 0;
    else state.selected = Math.max(0, Math.min(state.selected, count - 1));
};

type Listed = Pick<MovieState, "document" | "selected" | "fileName" | "shelf" | "position">;

/** Every movie of the session, in the order the selector lists them, the one being worked on among them. */
export const movieList = (state: Listed): ShelvedMovie[] => {
    const current: ShelvedMovie = { document: state.document, selected: state.selected, fileName: state.fileName };
    return [...state.shelf.slice(0, state.position), current, ...state.shelf.slice(state.position)];
};

/** Make the movie listed at `index` the one being worked on. The list is otherwise as it was. */
const work = (state: MovieState, movies: ShelvedMovie[], index: number) => {
    const at = Math.max(0, Math.min(index, movies.length - 1));
    const { document, selected, fileName } = movies[at];
    state.shelf = movies.filter((_, listed) => listed !== at);
    state.position = at;
    state.document = document;
    state.selected = selected;
    state.fileName = fileName;
    clampSelection(state);
};

/** A name no movie of the session has: "Untitled movie", then "Untitled movie 2"... */
const freeName = (movies: ShelvedMovie[]): string => {
    const taken = new Set(movies.map(movie => movie.document.name));
    const base = emptyMovie().name;
    if (!taken.has(base)) return base;
    let count = 2;
    while (taken.has(`${base} ${count}`)) count++;
    return `${base} ${count}`;
};

/** Changing which movie is worked on while it plays or is exported would take it from under the player. */
const held = (state: MovieState): boolean => state.isPlaying || state.busy;

export const movieSlice = createSlice({
    name: "movie",
    initialState,
    reducers: {
        setMovieDocument: (state, action: PayloadAction<MovieDocument>) => {
            state.document = action.payload;
            clampSelection(state);
        },
        setMovieName: (state, action: PayloadAction<string>) => {
            state.document = { ...state.document, name: action.payload };
        },
        setMovieFileName: (state, action: PayloadAction<string | null>) => {
            state.fileName = action.payload;
        },
        /** One empty movie and no other: what a session that is being replaced leaves. */
        newMovie: state => {
            state.document = emptyMovie();
            state.shelf = [];
            state.position = 0;
            state.selected = null;
            state.fileName = null;
        },
        /**
         * Another movie, listed last, which becomes the one worked on: empty, or the one given (a
         * movie file opened beside the movies there are). The others are kept.
         */
        addMovie: (state, action: PayloadAction<{ document: MovieDocument; fileName?: string | null } | undefined>) => {
            if (held(state)) return;
            const movies = movieList(state);
            const document = action.payload?.document ?? emptyMovie(freeName(movies));
            work(state, [...movies, { document, selected: null, fileName: action.payload?.fileName ?? null }], movies.length);
        },
        /** Work on the movie listed at this index (`movieList`). */
        selectMovie: (state, action: PayloadAction<number>) => {
            const movies = movieList(state);
            if (held(state) || action.payload === state.position || !movies[action.payload]) return;
            work(state, movies, action.payload);
        },
        /** Take away the movie being worked on. The one listed after it is worked on, or the last; the only one is emptied. */
        removeMovie: state => {
            if (held(state)) return;
            if (state.shelf.length === 0) {
                state.document = emptyMovie();
                state.selected = null;
                state.fileName = null;
                return;
            }
            work(state, [...state.shelf], state.position);
        },
        /** The movies of a session that was loaded, in place of those there are. Nothing is done with none. */
        setMovies: (state, action: PayloadAction<{ movies: MovieDocument[]; active?: number }>) => {
            const { movies, active = 0 } = action.payload;
            if (movies.length === 0) return;
            work(state, movies.map(document => ({ document, selected: null, fileName: null })), active);
        },

        setMoviePlaying: (state, action: PayloadAction<boolean>) => {
            state.isPlaying = action.payload;
        },

        setMovieBusy: (state, action: PayloadAction<boolean>) => {
            state.busy = action.payload;
        },
        setMovieStatus: (state, action: PayloadAction<string>) => {
            state.status = action.payload;
        },

        selectKeyframe: (state, action: PayloadAction<number | null>) => {
            state.selected = action.payload;
        },

        appendKeyframe: (state, action: PayloadAction<Keyframe>) => {
            state.document = addKeyframe(state.document, action.payload);
            // Select what was just added. The next thing an author does is almost always to it.
            state.selected = state.document.path.keyframes.length - 1;
        },
        insertKeyframe: (state, action: PayloadAction<{ keyframe: Keyframe; at: number }>) => {
            state.document = addKeyframe(state.document, action.payload.keyframe, action.payload.at);
            state.selected = action.payload.at;
        },
        updateKeyframe: (state, action: PayloadAction<{ index: number; keyframe: Keyframe }>) => {
            state.document = replaceKeyframe(state.document, action.payload.index, action.payload.keyframe);
        },
        removeKeyframe: (state, action: PayloadAction<number>) => {
            state.document = deleteKeyframe(state.document, action.payload);
            clampSelection(state);
        },
        duplicateKeyframe: (state, action: PayloadAction<number>) => {
            state.document = cloneKeyframe(state.document, action.payload);
            // Select the copy, not the original. The reason to clone is to carry on from here, so
            // the new one is what the next edit is meant for - and with two identical cards in the
            // list, a selection left on the first is simply misleading about which is which.
            state.selected = Math.min(
                action.payload + 1, state.document.path.keyframes.length - 1);
        },
        reorderKeyframe: (state, action: PayloadAction<{ from: number; to: number }>) => {
            state.document = moveKeyframe(state.document, action.payload.from, action.payload.to);
            state.selected = action.payload.to;
        },

        updateSegment: (state, action: PayloadAction<{ index: number; change: Partial<Segment> }>) => {
            state.document = setSegment(state.document, action.payload.index, action.payload.change);
        },
        updateMotion: (state, action: PayloadAction<{ index: number; motion: Motion }>) => {
            state.document = setSegment(state.document, action.payload.index, { motion: action.payload.motion });
        },
        /** End on the last keyframe rather than on a motion. See removeTrailingSegment. */
        clearTrailingMotion: state => {
            state.document = removeTrailingSegment(state.document);
        },

        spreadSceneFromKeyframe: (state, action: PayloadAction<number>) => {
            state.document = applySceneToAll(state.document, action.payload);
        },
        updateMovieOutput: (state, action: PayloadAction<Partial<MovieOutputSettings>>) => {
            state.document = { ...state.document, output: { ...state.document.output, ...action.payload } };
        },

        updateObjectOpacity: (
            state, action: PayloadAction<{ index: number; id: string; value: number }>,
        ) => {
            state.document = setObjectOpacity(
                state.document, action.payload.index, action.payload.id, action.payload.value);
        },
        addObjectToMovie: (state, action: PayloadAction<{ id: string; value?: number }>) => {
            state.document = introduceObject(state.document, action.payload.id, action.payload.value ?? 0);
        },
        removeObjectFromMovie: (state, action: PayloadAction<string>) => {
            state.document = releaseObject(state.document, action.payload);
        },
    },
});

export const {
    setMovieDocument, setMovieName, setMovieFileName, newMovie,
    addMovie, selectMovie, removeMovie, setMovies,
    setMoviePlaying, setMovieBusy, setMovieStatus, selectKeyframe,
    appendKeyframe, insertKeyframe, updateKeyframe, removeKeyframe, reorderKeyframe,
    duplicateKeyframe,
    updateSegment, updateMotion, clearTrailingMotion,
    spreadSceneFromKeyframe, updateMovieOutput,
    updateObjectOpacity, addObjectToMovie, removeObjectFromMovie,
} = movieSlice.actions;

export default movieSlice.reducer;
