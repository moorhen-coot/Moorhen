/**
 * The camera's slab echoed into the store, and the store's slab written back to the camera
 * (slab.ts: storeSlabFromCamera, slabDifference, isEchoOf; MGWebGL.echoSlabToStore and
 * MoorhenWebMG's slab effects).
 *
 * The pair used to chase each other: while the camera eased its zoom with auto clip / fog on, the
 * store's copy was always a step behind, the effects wrote it back to the camera as a manual slab,
 * the camera re-derived and echoed again inside the same dispatch, and React stopped it at its
 * update limit (a scene switch just after taking a snapshot). The effects now leave the camera
 * alone when the store holds the camera's own echo; tests/e2e/session-scenes.spec.ts ("save and
 * reload") is the case in a browser.
 */
import { describe, expect, it } from "@jest/globals";
import { readFileSync } from "fs";
import { join } from "path";
import * as quat4 from "gl-matrix/quat";
import { CameraController } from "../../src/WebGLgComponents/cameraController";
import { type StoreSlab, clipOffsets, isEchoOf, slabDifference, slabFromCamera, storeSlabFromCamera } from "../../src/WebGLgComponents/slab";
import { Movie } from "../../src/utils/cameraPath";
import { holdCameraForMovie } from "../../src/utils/movieCamera";

const camera = { eyeDistance: 250, clipFront: 2.13, clipBack: 5.59, fogFront: 2.13, fogBack: 5.59 };

describe("the camera's slab, as the store keeps it", () => {
    it("is clip as offsets and fog as distances from the eye", () => {
        const slab = slabFromCamera(camera);
        expect(storeSlabFromCamera(camera)).toEqual({ clipStart: 2.13, clipEnd: 5.59, fogStart: slab.fogStart, fogEnd: slab.fogEnd });
        expect(storeSlabFromCamera(camera).fogStart).toBeCloseTo(247.87, 10);
    });

    it("is told to the store only where the store differs, all of it at once", () => {
        const echoed = storeSlabFromCamera(camera);
        expect(slabDifference(echoed, echoed)).toEqual({});
        // A last-bit difference from converting fog back and forth is not a change
        expect(slabDifference(echoed, { ...echoed, fogStart: echoed.fogStart + 1e-12 })).toEqual({});
        // A scene switch changes all four: one update with all four
        expect(slabDifference(echoed, { clipStart: 4, clipEnd: 10.5, fogStart: 246, fogEnd: 260.5 })).toEqual(echoed);
        expect(slabDifference(echoed, { ...echoed, clipEnd: 10.5 })).toEqual({ clipEnd: 5.59 });
    });
});

describe("the store's slab, written back to the camera", () => {
    const echoed = storeSlabFromCamera(camera);

    it("is not written when it is the camera's own echo", () => {
        expect(isEchoOf({ clipStart: echoed.clipStart, clipEnd: echoed.clipEnd }, echoed)).toBe(true);
        expect(isEchoOf({ fogStart: echoed.fogStart, fogEnd: echoed.fogEnd }, echoed)).toBe(true);
    });

    it("is written when it is a request: anything else, or before the camera has echoed", () => {
        // A scene's slab, the sliders, a session, a script
        expect(isEchoOf({ clipStart: 4, clipEnd: 10.5 }, echoed)).toBe(false);
        expect(isEchoOf({ clipStart: echoed.clipStart, clipEnd: 10.5 }, echoed)).toBe(false);
        expect(isEchoOf({ fogStart: 246, fogEnd: echoed.fogEnd }, echoed)).toBe(false);
        expect(isEchoOf({ clipStart: echoed.clipStart, clipEnd: echoed.clipEnd }, null)).toBe(false);
    });

    it("is written when it was asked about nothing, because nothing cannot have been echoed", () => {
        // `every` on no keys is true, which would answer "this is my own echo, leave the camera
        // alone" to a question about no values at all. Both callers pass a pair; this is so that a
        // third cannot be quietly wrong.
        expect(isEchoOf({}, echoed)).toBe(false);
    });

    it("eased with auto clip: each echo a step behind the camera is left alone, so the pair settles", () => {
        // The camera's slab follows its zoom (auto clip / fog, 8 and 21 per unit of zoom) while it eases
        const atZoom = (zoom: number) => ({ eyeDistance: 250, clipFront: 8 * zoom, clipBack: 21 * zoom, fogFront: 8 * zoom, fogBack: 21 * zoom });
        let store = { clipStart: 4, clipEnd: 10.5, fogStart: 246, fogEnd: 260.5 };
        let lastEchoed = null;
        let writesBack = 0;
        for (let step = 0; step < 100; step++) {
            const now = atZoom(0.266 + step * 0.001);
            // The camera echoes...
            lastEchoed = storeSlabFromCamera(now);
            store = { ...store, ...slabDifference(lastEchoed, store) };
            // ...the camera has moved on by the time the effects run; they write back only a request
            const moved = atZoom(0.266 + (step + 1) * 0.001);
            const cameraClip = storeSlabFromCamera(moved);
            const agrees = Math.abs(cameraClip.clipStart - store.clipStart) < 1e-9 && Math.abs(cameraClip.clipEnd - store.clipEnd) < 1e-9;
            if (!agrees && !isEchoOf({ clipStart: store.clipStart, clipEnd: store.clipEnd }, lastEchoed)) writesBack++;
        }
        expect(writesBack).toBe(0);
    });
});

/**
 * A movie, which is where this mattered before anyone noticed the loop.
 *
 * A preview sets a motion echo so that what follows the view centre keeps up, and that echo
 * notifies listeners - so the movie's own clip and fog are dispatched into the store partway
 * through a journey the camera then carries on with. By the time React ran the slab effects the
 * camera was frames further on, the effects disagreed with it, and `writeLive` lands whether or not
 * a driver holds the camera: the movie's slab was pulled back to an earlier frame for a frame, over
 * and over, for the length of the movie.
 *
 * Recognising the store's values as the camera's own echo is what stops that, so a fade now plays
 * as it was authored. The export never had the problem - it sets no echo, because it drives those
 * updates itself, frame by frame.
 */
describe("a movie whose clip and fog fade", () => {
    const frame = (x: number, clip: number) => ({
        quat: quat4.fromValues(0, 0, 0, -1),
        origin: [x, 0, 0] as [number, number, number],
        zoom: 1,
        clipFront: clip, clipBack: clip * 2.5,
        fogFront: clip, fogBack: clip * 2.5,
    });

    /** Travels far enough to echo, and opens the slab out as it goes. */
    const fading: Movie = {
        keyframes: [frame(0, 2), frame(100, 20)],
        segments: [{ seconds: 10, motion: { kind: "move" } }],
    };

    /**
     * Play it, recording what the store was left holding by each echo.
     *
     * The effects are driven by the store changing, so an echo that dispatches nothing cannot run
     * them - which is why only the dispatches are collected here. Each is paired with the slab the
     * camera had stamped as its own at that moment, and judged against where the camera had got to
     * by the next tick, because that is the gap React leaves.
     */
    const playing = () => {
        const controller = new CameraController({
            quat: [0, 0, 0, -1], origin: [0, 0, 0], zoom: 1, eyeDistance: 250,
            clipFront: 2, clipBack: 5, fogFront: 2, fogBack: 5,
        });
        let store: StoreSlab = storeSlabFromCamera(controller.state);
        let lastEchoed: StoreSlab | null = null;
        const dispatches: { store: StoreSlab; lastEchoed: StoreSlab }[] = [];
        controller.subscribe(() => {
            lastEchoed = storeSlabFromCamera(controller.state);
            const changes = slabDifference(lastEchoed, store);
            if (Object.keys(changes).length === 0) return;
            store = { ...store, ...changes };
            dispatches.push({ store, lastEchoed });
        });
        const hold = holdCameraForMovie({ cameraController: controller }, true, { distance: 10 });
        hold.play(fading);
        return { controller, hold, dispatches };
    };

    it("is not pulled back to an earlier frame by the store's echo of it", () => {
        const { controller, dispatches } = playing();
        let pulledBack = 0;
        let disagreed = 0;
        for (let step = 0; step <= 100; step++) {
            const before = dispatches.length;
            controller.tick(step / 10);
            if (dispatches.length === before) continue;
            // An echo landed. The effect it wakes runs a frame or so later, by which time the
            // camera has ticked on - so it disagrees, and without the check it would write.
            const { store, lastEchoed } = dispatches.at(-1)!;
            controller.tick((step + 1) / 10);
            const camera = storeSlabFromCamera(controller.state);
            const agrees = Math.abs(camera.clipStart - store.clipStart) < 1e-9
                && Math.abs(camera.clipEnd - store.clipEnd) < 1e-9;
            if (agrees) continue;
            disagreed++;
            if (!isEchoOf({ clipStart: store.clipStart, clipEnd: store.clipEnd }, lastEchoed)) pulledBack++;
        }
        // The disagreement is real and is the whole hazard: without the echo check every one of
        // these would have been a write back into a camera the movie was driving.
        expect(disagreed).toBeGreaterThan(0);
        expect(pulledBack).toBe(0);
    });

    it("plays the fade as authored, with the effects actually running", () => {
        // The same again, but the write is carried out rather than counted - `set_clip_range` goes
        // through writeLive, which lands whether or not a driver holds the camera. So if the guard
        // lets one through, the camera really does step back to an earlier frame, and the frames
        // the viewer sees stop matching the movie.
        const { controller, dispatches } = playing();
        const authored = (seconds: number) => 2 + 18 * (seconds / 10);
        let departures = 0;
        for (let step = 0; step <= 100; step++) {
            const before = dispatches.length;
            controller.tick(step / 10);
            if (dispatches.length > before) {
                const { store, lastEchoed } = dispatches.at(-1)!;
                if (!isEchoOf({ clipStart: store.clipStart, clipEnd: store.clipEnd }, lastEchoed)) {
                    controller.writeLive(clipOffsets(store.clipStart, store.clipEnd));
                }
            }
            // Eased, so not linear in time - but it passes through every authored value, and
            // never outside them. A write-back lands outside, because it is an older frame.
            const clip = controller.state.clipFront;
            if (clip < authored(0) - 1e-9 || clip > authored(10) + 1e-9) departures++;
        }
        expect(dispatches.length).toBeGreaterThan(0);
        expect(departures).toBe(0);
        // And it arrives where the fade was authored to end.
        expect(controller.state.clipFront).toBeCloseTo(20, 6);
        expect(controller.state.clipBack).toBeCloseTo(50, 6);
    });
});

/**
 * The helpers above are only worth having if the two effects actually ask. Read from the source,
 * because the renderer cannot be imported here - and because the failure this guards against is
 * silent: the loop comes back, and nothing about the picture says why.
 */
describe("the effects that write the store's slab back", () => {
    const webMG = readFileSync(
        join(__dirname, "../../src/components/webMG/MoorhenWebMG.tsx"), "utf8");

    it("both ask whether the values are the camera's own echo", () => {
        expect(webMG).toContain("isOwnSlabEcho({ clipStart, clipEnd })");
        expect(webMG).toContain("isOwnSlabEcho({ fogStart, fogEnd })");
    });

    it("asks before writing, not after", () => {
        for (const [guard, write] of [
            ["isOwnSlabEcho({ clipStart, clipEnd })", "set_clip_range"],
            ["isOwnSlabEcho({ fogStart, fogEnd })", "set_fog_range"],
        ]) {
            expect(webMG.indexOf(guard)).toBeLessThan(webMG.indexOf(write));
        }
    });

    it("is told the slab in one dispatch, so no effect sees half of it", () => {
        // Four dispatches re-rendered four times, and the effects ran in between on a new clip
        // start with the old clip end - which is a slab nobody asked for, written back to the
        // camera as though somebody had.
        const renderer = readFileSync(
            join(__dirname, "../../src/WebGLgComponents/mgWebGL.tsx"), "utf8");
        const echo = renderer.slice(renderer.indexOf("echoSlabToStore() {"));
        const body = echo.slice(0, echo.indexOf("\n    }"));
        expect(body).toContain("setClipAndFog");
        expect(body.match(/this\.dispatch\(/g) ?? []).toHaveLength(1);
    });
});
