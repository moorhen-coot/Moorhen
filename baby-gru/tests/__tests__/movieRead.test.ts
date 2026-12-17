/*
 * A movie document read from a file (src/utils/movieRead.ts): a session's movie data or a movie file's manifest,
 * which is JSON anyone can have edited. What a movie cannot do without makes it unreadable; what a keyframe can
 * do without is dropped.
 */
import type { Keyframe } from "@/utils/cameraPath";
import { compileMovie } from "@/utils/movieCompile";
import { emptyMovie } from "@/utils/movieDocument";
import { addKeyframe } from "@/utils/movieEditing";
import { readMovieDocument } from "@/utils/movieRead";

const view = (zoom: number): Keyframe => ({
    quat: [0, 0, 0, 1] as unknown as Keyframe["quat"],
    origin: [1, 2, 3],
    zoom,
    clipFront: 8,
    clipBack: 21,
    fogFront: 8,
    fogBack: 21,
});

const look = () => ({
    objects: { molecules: { "mol-1": "model.pdb" } },
    sections: {
        representations: [{ moleculeUniqueId: "mol-1", params: { representationStyle: "CRs", uniqueId: "a" } }],
        sceneSettings: { doShadow: true },
    },
});

/** A movie of two keyframes as a file has it: plain JSON, the first keyframe changed by `edit` */
const fromFile = (edit: (keyframe: Record<string, unknown>) => void = () => {}) => {
    const document = [view(1), view(2)].reduce((movie, keyframe) => addKeyframe(movie, keyframe), emptyMovie("Tour"));
    const json = JSON.parse(JSON.stringify(document));
    edit(json.path.keyframes[0]);
    return json;
};

describe("a movie document that is as it should be", () => {
    it("comes back as it went in", () => {
        const json = fromFile(keyframe => Object.assign(keyframe, { opacity: { surface: 0.4 }, pause: 2, thumbnail: "data:image/jpeg;base64,AAAA" }));
        expect(readMovieDocument(json)).toEqual(json);
    });

    it("keeps a look, with the fields a representation has gained since it was written filled in", () => {
        const read = readMovieDocument(fromFile(keyframe => Object.assign(keyframe, { look: look(), lookName: "Close-up" })));
        const first = read.path.keyframes[0];
        expect(first.look).toMatchObject(look());
        expect(first.lookName).toBe("Close-up");
        // A field added to RepresentationBackup after such a file was written
        expect(first.look.sections.representations[0].params).toHaveProperty("viewDependentTransparency", false);
    });

    it("reads a quaternion that was a typed array when it was written, as the list it is", () => {
        // gl-matrix makes Float32Arrays (a generated tour's keyframes), and JSON writes one as an object
        const typed = JSON.parse(JSON.stringify({ quat: new Float32Array([0, 0, 0, 1]) })).quat;
        expect(typed).toEqual({ 0: 0, 1: 0, 2: 0, 3: 1 });
        const read = readMovieDocument(fromFile(keyframe => Object.assign(keyframe, { quat: typed })));
        expect(read.path.keyframes[0].quat).toEqual([0, 0, 0, 1]);
        expect(Array.isArray(read.path.keyframes[0].quat)).toBe(true);
    });

    it("keeps what this version does not know, as a scene keeps its unknown sections", () => {
        const json = fromFile(keyframe => Object.assign(keyframe, { fromTheFuture: { anything: 1 } }));
        json.chapters = ["one"];
        const read = readMovieDocument(json) as unknown as Record<string, any>;
        expect(read.chapters).toEqual(["one"]);
        expect(read.path.keyframes[0].fromTheFuture).toEqual({ anything: 1 });
    });
});

describe("a keyframe's optional parts that are malformed", () => {
    it.each([
        ["no sections", { objects: { molecules: {} } }],
        ["a string", "the active site"],
        ["a list", [1, 2]],
        ["null", null],
    ])("drops a look that is %s, and its name with it: the keyframe keeps the look before it", (_what, badLook) => {
        const read = readMovieDocument(fromFile(keyframe => Object.assign(keyframe, { look: badLook, lookName: "Close-up" })));
        expect(read.path.keyframes[0]).not.toHaveProperty("look");
        expect(read.path.keyframes[0]).not.toHaveProperty("lookName");
        expect(read.path.keyframes).toHaveLength(2);
    });

    it("reads a look whose list of representations is missing as one that shows none - which the compiler takes", () => {
        // The case that took the movie panel down: the compiler runs while it renders
        const json = fromFile(keyframe => Object.assign(keyframe, { look: { sections: { sceneSettings: {} } } }));
        expect(() => compileMovie(json)).toThrow();
        const read = readMovieDocument(json);
        expect(read.path.keyframes[0].look.sections.representations).toEqual([]);
        expect(read.path.keyframes[0].look.objects.molecules).toEqual({});
        expect(compileMovie(read).stage.sections.representations).toEqual([]);
    });

    it("drops the malformed entries of a look's lists, as a scene read from a session does", () => {
        const withJunk = look();
        (withJunk.sections.representations as unknown[]).push("not a representation", { moleculeUniqueId: 3, params: {} });
        const read = readMovieDocument(fromFile(keyframe => Object.assign(keyframe, { look: withJunk })));
        expect(read.path.keyframes[0].look.sections.representations).toHaveLength(1);
    });

    it("takes the camera out of a look: the view is the keyframe's own", () => {
        const withCamera = { ...look(), camera: { origin: [9, 9, 9], zoom: 9, quat: [1, 0, 0, 0] } };
        const read = readMovieDocument(fromFile(keyframe => Object.assign(keyframe, { look: withCamera })));
        expect(read.path.keyframes[0].look).not.toHaveProperty("camera");
        expect(read.path.keyframes[0].origin).toEqual([1, 2, 3]);
    });

    it("keeps the fades that are numbers and drops the rest", () => {
        const read = readMovieDocument(fromFile(keyframe => Object.assign(keyframe, { opacity: { surface: 0.4, ribbons: "half", bonds: null } })));
        expect(read.path.keyframes[0].opacity).toEqual({ surface: 0.4 });
        expect(readMovieDocument(fromFile(keyframe => Object.assign(keyframe, { opacity: "all" }))).path.keyframes[0]).not.toHaveProperty("opacity");
    });

    it("drops a picture, a pause or scene quantities of the wrong kind", () => {
        const read = readMovieDocument(fromFile(keyframe => Object.assign(keyframe, { thumbnail: 12, pause: "long", scene: [1, 2] })));
        expect(read.path.keyframes[0]).toEqual(view(1));
    });
});

describe("what a movie cannot do without", () => {
    it.each([
        ["a quaternion of three numbers", { quat: [0, 0, 1] }],
        ["a quaternion that is some other object", { quat: { x: 0, y: 0, z: 0, w: 1 } }],
        ["a quaternion written from a longer typed array", { quat: { 0: 0, 1: 0, 2: 0, 3: 1, 4: 0 } }],
        ["a centre that is not numbers", { origin: [1, "two", 3] }],
        ["no zoom", { zoom: undefined }],
        ["a zoom that is not finite", { zoom: null }],
        ["no slab", { clipFront: undefined }],
    ])("is not read with a keyframe that has %s: its segments would lead nowhere", (_what, change) => {
        expect(readMovieDocument(fromFile(keyframe => Object.assign(keyframe, change)))).toBeNull();
    });

    it("is not read with a segment that has no motion it knows, or no duration", () => {
        const unknownMotion = fromFile();
        unknownMotion.path.segments[0].motion = { kind: "teleport" };
        expect(readMovieDocument(unknownMotion)).toBeNull();
        const noDuration = fromFile();
        delete noDuration.path.segments[0].seconds;
        expect(readMovieDocument(noDuration)).toBeNull();
    });

    it.each([["nothing", null], ["a string", "movie"], ["no path", { name: "Tour", output: {} }], ["keyframes that are not a list", { path: { keyframes: {}, segments: [] } }]])(
        "is not read from %s",
        (_what, value) => {
            expect(readMovieDocument(value)).toBeNull();
        }
    );

    it("gets a name and output settings when the file has none, so it can be shown and exported", () => {
        const json = fromFile();
        delete json.name;
        json.output = { fps: "fast", quality: "high" };
        const read = readMovieDocument(json);
        expect(read.name).toBe("Untitled movie");
        expect(read.output).toEqual({ fps: 30, width: 1920, height: 1080, quality: "high" });
    });
});

describe("the move after a spin or a rock", () => {
    const withSegment = (segment: Record<string, unknown>) => {
        const json = fromFile();
        json.path.segments[0] = segment;
        return readMovieDocument(json).path.segments[0];
    };

    it("is read where it is a number of seconds, and dropped where it is not", () => {
        expect(withSegment({ seconds: 2, motion: { kind: "spin" }, thenMove: 1.5 })).toEqual({ seconds: 2, motion: { kind: "spin" }, thenMove: 1.5 });
        for (const thenMove of ["1.5", -1, 0, null]) {
            expect(withSegment({ seconds: 2, motion: { kind: "spin" }, thenMove })).toEqual({ seconds: 2, motion: { kind: "spin" } });
        }
    });
});
