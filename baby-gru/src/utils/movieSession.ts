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
 * A LIST OF MOVIES
 *
 * A session has as many movies as were made in it (the movie panel's selector), and all that have a keyframe
 * are written, in the order they are listed, with which of them was being worked on. A session written when
 * there was only ever one reads as a list of one.
 *
 * A movie file (.mhm, movieContainer.ts) is the other way to keep a movie: the movie beside a session, in a
 * zip. The session it embeds is written without this, since the file already holds the movie.
 */
import type { MovieDocument } from "./movieDocument";
import { readMovieDocument } from "./movieRead";

/**
 * The format's version. Incremented only for a change an older Moorhen cannot safely ignore: it then
 * refuses the session ("for a more recent version of Moorhen"), as it does for the scenes.
 */
export const MOVIE_DATA_FORMAT_VERSION = 1;

export type MovieSessionState = {
    formatVersion: number;
    /** The session's movies, as the movie panel lists them. */
    movies: MovieDocument[];
    /** Which of them the movie panel was on. Absent: the first. */
    selectedMovie?: number;
    /**
     * The keyframe of that movie the panel was on, or null for none. Kept because it is the keyframe "Update" writes
     * to, and the session comes back with what was on screen then.
     */
    selectedKeyframe?: number | null;
};

/** What of the movie store a session keeps: the movie worked on, the others, and where it is listed among them. */
type MoviesToSave = {
    document: MovieDocument;
    selected: number | null;
    shelf?: { document: MovieDocument }[];
    position?: number;
};

/**
 * The movies as a session saves them, or null if there is none to save: a movie without keyframes is the
 * movie panel as it starts, and is not kept.
 */
export const exportMovieState = ({ document, selected, shelf = [], position = 0 }: MoviesToSave): MovieSessionState | null => {
    const others = shelf.map(movie => movie.document);
    const listed = [...others.slice(0, position), document, ...others.slice(position)];
    const movies = listed.filter(movie => movie.path.keyframes.length > 0);
    if (movies.length === 0) return null;
    const worked = movies.indexOf(document);
    return {
        formatVersion: MOVIE_DATA_FORMAT_VERSION,
        movies,
        ...(worked > 0 && { selectedMovie: worked }),
        // Of the movie worked on: none is said when that one, being empty, is not kept
        ...(worked >= 0 && { selectedKeyframe: selected }),
    };
};

export type ReadMovieData = {
    /** Written by a more recent Moorhen, in a format this one does not know: the session is not to be loaded. */
    newer: boolean;
    /**
     * The session's movie, or none: it has none, or what it has cannot be read (said in the console).
     * `selected` is absent when the session does not say, or names no keyframe of the movie.
     */
    movie: { document: MovieDocument; selected?: number | null } | null;
    /** All the session's movies that can be read, `movie`'s among them at `active`. Absent with no movie. */
    movies?: MovieDocument[];
    active?: number;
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
    const written: unknown[] = Array.isArray(state?.movies) ? state.movies : [];
    // Read as a movie file's is: a keyframe's malformed look is dropped, a movie without usable views is not loaded
    const read = written.map(movie => readMovieDocument(movie));
    const movies = read.filter(Boolean);
    if (movies.length === 0) {
        console.warn("Ignoring movie data in session: it holds no movie that can be read");
        return { newer: false, movie: null };
    }
    if (movies.length < written.length) console.warn(`${written.length - movies.length} of the session's movies cannot be read, and are left out`);
    // The one that was worked on, if it could be read: else the first, and no keyframe of it is said
    const wanted = Number.isInteger(state.selectedMovie) ? read[state.selectedMovie] : read[0];
    const document = wanted ?? movies[0];
    const selected = wanted ? state.selectedKeyframe : undefined;
    const isKeyframe = Number.isInteger(selected) && selected >= 0 && selected < document.path.keyframes.length;
    return {
        newer: false,
        movie: { document, ...((isKeyframe || selected === null) && { selected }) },
        movies,
        active: movies.indexOf(document),
    };
};
