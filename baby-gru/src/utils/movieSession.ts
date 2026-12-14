/**
 * The movie in a session file (`backupSession.movieData`).
 *
 * JSON, as the scenes are (`sceneData`, src/.roadmaps/sessions-to-scenes.md): the session's schema stays as
 * it is while the movie's format changes in TypeScript, and when sessions become a zip this is the content
 * of a `movies.json` beside `scenes.json`, unchanged.
 *
 * A keyframe holds a copy of all it shows (its look, a scene's content), so the movie needs nothing of the
 * scenes but the objects they both name by uid, which a session restores under the same uids.
 *
 * A LIST OF MOVIES, OF WHICH THERE IS ONE
 *
 * The movie panel edits one movie, and one is written. It is written as a list so that several is a change
 * to the panel and the store, not to the files. Read by this version, the first is the movie and the others
 * are dropped (and said so in the console).
 *
 * A movie file (.mhm, movieContainer.ts) is the other way to keep a movie: the movie beside a session, in a
 * zip. The session it embeds is written without this, since the file already holds the movie.
 */
import type { MovieDocument } from "./movieDocument";

/**
 * The format's version. Incremented only for a change an older Moorhen cannot safely ignore: it then
 * refuses the session ("for a more recent version of Moorhen"), as it does for the scenes.
 */
export const MOVIE_DATA_FORMAT_VERSION = 1;

export type MovieSessionState = {
    formatVersion: number;
    /** The session's movies: one, the movie of the movie panel. */
    movies: MovieDocument[];
    /**
     * The keyframe the movie panel was on, or null for none. Kept because it is the keyframe "Update" writes
     * to, and the session comes back with what was on screen then.
     */
    selectedKeyframe?: number | null;
};

/** What of the movie store a session keeps (its `document` and `selected`). */
type MovieToSave = { document: MovieDocument; selected: number | null };

/**
 * The movie as a session saves it, or null if there is none to save: a movie without keyframes is the
 * movie panel as it starts.
 */
export const exportMovieState = ({ document, selected }: MovieToSave): MovieSessionState | null => {
    if (document.path.keyframes.length === 0) return null;
    return { formatVersion: MOVIE_DATA_FORMAT_VERSION, movies: [document], selectedKeyframe: selected };
};

const isMovieDocument = (value: unknown): value is MovieDocument => {
    const document = value as MovieDocument;
    return (
        !!document &&
        typeof document === "object" &&
        Array.isArray(document.path?.keyframes) &&
        Array.isArray(document.path?.segments) &&
        !!document.output &&
        typeof document.output === "object"
    );
};

export type ReadMovieData = {
    /** Written by a more recent Moorhen, in a format this one does not know: the session is not to be loaded. */
    newer: boolean;
    /**
     * The session's movie, or none: it has none, or what it has cannot be read (said in the console).
     * `selected` is absent when the session does not say, or names no keyframe of the movie.
     */
    movie: { document: MovieDocument; selected?: number | null } | null;
};

/** Read a session's `movieData`. */
export const readMovieData = (movieData: string | null | undefined): ReadMovieData => {
    if (!movieData) return { newer: false, movie: null };
    let state: MovieSessionState;
    try {
        state = JSON.parse(movieData);
    } catch (error) {
        console.warn("Ignoring unreadable movie data in session", error);
        return { newer: false, movie: null };
    }
    if (state?.formatVersion > MOVIE_DATA_FORMAT_VERSION) return { newer: true, movie: null };
    const movies = Array.isArray(state?.movies) ? state.movies : [];
    if (movies.length === 0 || !isMovieDocument(movies[0])) {
        console.warn("Ignoring movie data in session: it holds no movie");
        return { newer: false, movie: null };
    }
    if (movies.length > 1) console.warn(`The session holds ${movies.length} movies: only the first is loaded`);
    const document = movies[0];
    const selected = state.selectedKeyframe;
    const isKeyframe = Number.isInteger(selected) && selected >= 0 && selected < document.path.keyframes.length;
    return { newer: false, movie: { document, ...((isKeyframe || selected === null) && { selected }) } };
};
