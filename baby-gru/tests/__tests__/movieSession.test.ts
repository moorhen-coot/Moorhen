/*
 * The movie in a session file (`backupSession.movieData`, src/utils/movieSession.ts): JSON beside the scenes'.
 */
import type { Keyframe } from "@/utils/cameraPath";
import { emptyMovie } from "@/utils/movieDocument";
import { addKeyframe } from "@/utils/movieEditing";
import { MOVIE_DATA_FORMAT_VERSION, exportMovieState, readMovieData } from "@/utils/movieSession";

const keyframe = (zoom: number): Keyframe => ({
    quat: [0, 0, 0, 1] as unknown as Keyframe["quat"],
    origin: [0, 0, 0],
    zoom,
    clipFront: 8,
    clipBack: 21,
    fogFront: 8,
    fogBack: 21,
});

const movie = (keyframes: number) =>
    Array.from({ length: keyframes }, (_, index) => keyframe(index + 1)).reduce(
        (document, each) => addKeyframe(document, each),
        emptyMovie("Tour")
    );

let warned: jest.SpyInstance;
beforeEach(() => {
    warned = jest.spyOn(console, "warn").mockImplementation(() => {});
});
afterEach(() => warned.mockRestore());

describe("the movie a session saves", () => {
    test("is none for a movie without keyframes", () => {
        expect(exportMovieState({ document: emptyMovie(), selected: null })).toBeNull();
    });

    test("is a list of one movie, with the keyframe the panel is on, and reads back as it was", () => {
        const document = movie(3);
        const saved = exportMovieState({ document, selected: 2 });
        expect(saved).toEqual({ formatVersion: MOVIE_DATA_FORMAT_VERSION, movies: [document], selectedKeyframe: 2 });

        expect(readMovieData(JSON.stringify(saved))).toEqual({ newer: false, movie: { document, selected: 2 }, movies: [document], active: 0 });
        expect(warned).not.toHaveBeenCalled();
    });

    test("keeps no keyframe selected as none", () => {
        const document = movie(2);
        const read = readMovieData(JSON.stringify(exportMovieState({ document, selected: null })));
        expect(read.movie).toEqual({ document, selected: null });
    });
});

describe("the movies of a session that has several", () => {
    const named = (name: string, keyframes: number) => ({ ...movie(keyframes), name });

    test("are all saved, as listed, with the one being worked on and its keyframe", () => {
        const [first, second, third] = [named("One", 2), named("Two", 3), named("Three", 1)];
        const saved = exportMovieState({ document: second, selected: 1, shelf: [{ document: first }, { document: third }], position: 1 });
        expect(saved).toEqual({ formatVersion: MOVIE_DATA_FORMAT_VERSION, movies: [first, second, third], selectedMovie: 1, selectedKeyframe: 1 });

        const read = readMovieData(JSON.stringify(saved));
        expect(read.movies).toEqual([first, second, third]);
        expect([read.active, read.movie]).toEqual([1, { document: second, selected: 1 }]);
        expect(warned).not.toHaveBeenCalled();
    });

    test("leave out those without a keyframe, the one being worked on included", () => {
        const kept = named("Kept", 2);
        const saved = exportMovieState({ document: emptyMovie(), selected: null, shelf: [{ document: emptyMovie("Also empty") }, { document: kept }], position: 1 });
        expect(saved).toEqual({ formatVersion: MOVIE_DATA_FORMAT_VERSION, movies: [kept] });
        // The first, and its first keyframe as for any movie that arrives
        expect(readMovieData(JSON.stringify(saved))).toEqual({ newer: false, movie: { document: kept }, movies: [kept], active: 0 });
    });

    test("leave out one that cannot be read, and say so; the one worked on is still the one worked on", () => {
        const [first, last] = [named("One", 2), named("Last", 2)];
        const read = readMovieData(JSON.stringify({ formatVersion: 1, movies: [first, { name: "broken" }, last], selectedMovie: 2, selectedKeyframe: 1 }));
        expect(read.movies).toEqual([first, last]);
        expect([read.active, read.movie]).toEqual([1, { document: last, selected: 1 }]);
        expect(warned).toHaveBeenCalledTimes(1);
    });
});

describe("reading a session's movie", () => {
    test("is none for a session without one", () => {
        for (const absent of [undefined, null, ""]) expect(readMovieData(absent)).toEqual({ newer: false, movie: null });
        expect(warned).not.toHaveBeenCalled();
    });

    test("refuses a format from a more recent Moorhen", () => {
        const newer = { ...exportMovieState({ document: movie(2), selected: 0 }), formatVersion: MOVIE_DATA_FORMAT_VERSION + 1 };
        expect(readMovieData(JSON.stringify(newer))).toEqual({ newer: true, movie: null });
    });

    test("is none, and says so, for what is not a movie", () => {
        const notMovies = [
            "{ not json",
            "null",
            "{}",
            JSON.stringify({ formatVersion: 1, movies: [] }),
            JSON.stringify({ formatVersion: 1, movies: [{ name: "x" }] }),
        ];
        for (const data of notMovies) expect(readMovieData(data)).toEqual({ newer: false, movie: null });
        expect(warned).toHaveBeenCalledTimes(notMovies.length);
    });

    test("leaves the selection unsaid when it names no keyframe of the movie", () => {
        const document = movie(2);
        for (const selectedKeyframe of [2, -1, 0.5, "1", undefined]) {
            const read = readMovieData(JSON.stringify({ formatVersion: 1, movies: [document], selectedKeyframe }));
            expect(read.movie).toEqual({ document });
        }
    });

    test("works on the first of several movies where the session does not say which", () => {
        const [first, second] = [movie(2), movie(3)];
        const read = readMovieData(JSON.stringify({ formatVersion: 1, movies: [first, second], selectedKeyframe: 1 }));
        expect(read.movie).toEqual({ document: first, selected: 1 });
        expect([read.movies, read.active]).toEqual([[first, second], 0]);
        expect(warned).not.toHaveBeenCalled();
    });
});
