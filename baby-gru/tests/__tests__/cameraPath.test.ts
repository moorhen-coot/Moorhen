/**
 * The camera path: does it go where it was told, and does it stop when it should?
 *
 * The property that matters most is the one that is easiest to get wrong and hardest to see in a
 * static test: velocity continuity through an interior keyframe. A path that is continuous in
 * position but not in velocity passes every "is it at B at 2 seconds" test and still looks like a
 * slideshow. So the interesting tests here measure finite differences, not positions.
 */
import { describe, expect, it } from "@jest/globals";
import * as quat4 from "gl-matrix/quat";
import { slabForZoom } from "../../src/WebGLgComponents/slab";
import {
    Keyframe, Movie, Vec3, easeInOut, followingMove, keyframePause, movieDuration, rampedClock, sampleMovie, withPause,
} from "../../src/utils/cameraPath";

const keyframe = (
    origin: Vec3, zoom = 1, degreesAboutY = 0, opacity?: Record<string, number>
): Keyframe => {
    const q = quat4.create();
    quat4.setAxisAngle(q, [0, 1, 0], (degreesAboutY * Math.PI) / 180);
    // Offsets from the view centre, which is what these four have always held - the default slab
    // at zoom 1, as execAutoClipFogByZoom would derive it.
    return { quat: q, origin, zoom, clipFront: 8, clipBack: 21, fogFront: 8, fogBack: 21, opacity };
};

/** How far the camera moves per second at a moment, by finite difference. */
const speedAt = (movie: Movie, seconds: number, step = 1e-3): number => {
    const before = sampleMovie(movie, seconds - step).origin;
    const after = sampleMovie(movie, seconds + step).origin;
    return Math.hypot(after[0] - before[0], after[1] - before[1], after[2] - before[2]) / (2 * step);
};

/** Angular speed in degrees per second, likewise. */
const turnRateAt = (movie: Movie, seconds: number, step = 1e-3): number => {
    const before = sampleMovie(movie, seconds - step).quat;
    const after = sampleMovie(movie, seconds + step).quat;
    return (quat4.getAngle(before, after) * 180) / Math.PI / (2 * step);
};

describe("easing", () => {
    it("starts and stops still", () => {
        expect(easeInOut(0)).toBe(0);
        expect(easeInOut(1)).toBe(1);
        expect(easeInOut(0.5)).toBeCloseTo(0.5, 10);
        // Zero slope at both ends is the whole point.
        expect(easeInOut(0.001)).toBeLessThan(0.001);
        expect(1 - easeInOut(0.999)).toBeLessThan(0.001);
    });

    it("clamps rather than extrapolating", () => {
        expect(easeInOut(-1)).toBe(0);
        expect(easeInOut(2)).toBe(1);
    });
});

describe("a movie's shape", () => {
    it("adds up its segments", () => {
        const movie: Movie = {
            keyframes: [keyframe([0, 0, 0]), keyframe([10, 0, 0]), keyframe([20, 0, 0])],
            segments: [{ seconds: 2, motion: { kind: "move" } }, { seconds: 3, motion: { kind: "hold" } }],
        };
        expect(movieDuration(movie)).toBe(5);
    });

    it("is just the one keyframe when there is nothing to move between", () => {
        const movie: Movie = { keyframes: [keyframe([1, 2, 3], 4)], segments: [] };
        expect(sampleMovie(movie, 0).origin).toEqual([1, 2, 3]);
        expect(sampleMovie(movie, 99).zoom).toBe(4);
    });

    it("refuses a movie with no keyframes rather than guessing", () => {
        expect(() => sampleMovie({ keyframes: [], segments: [] }, 0)).toThrow();
    });
});

describe("passing through keyframes", () => {
    const movie: Movie = {
        keyframes: [keyframe([0, 0, 0], 1), keyframe([10, 5, 0], 2), keyframe([20, 0, 0], 3)],
        segments: [{ seconds: 2, motion: { kind: "move" } }, { seconds: 2, motion: { kind: "move" } }],
    };

    it("is at each keyframe at its own time", () => {
        expect(sampleMovie(movie, 0).origin[0]).toBeCloseTo(0, 6);
        expect(sampleMovie(movie, 2).origin[0]).toBeCloseTo(10, 6);
        expect(sampleMovie(movie, 2).origin[1]).toBeCloseTo(5, 6);
        expect(sampleMovie(movie, 4).origin[0]).toBeCloseTo(20, 6);
    });

    it("interpolates the other camera fields too", () => {
        expect(sampleMovie(movie, 2).zoom).toBeCloseTo(2, 6);
        const midway = sampleMovie(movie, 1).zoom;
        expect(midway).toBeGreaterThan(1);
        expect(midway).toBeLessThan(2);
    });

    it("clamps outside its own duration instead of extrapolating", () => {
        expect(sampleMovie(movie, -5).origin[0]).toBeCloseTo(0, 6);
        expect(sampleMovie(movie, 500).origin[0]).toBeCloseTo(20, 6);
    });
});

describe("turning the corner", () => {
    /** A->B->C with a bend at B, as two move segments. */
    const bend: Movie = {
        keyframes: [keyframe([0, 0, 0]), keyframe([10, 10, 0]), keyframe([20, 0, 0])],
        segments: [{ seconds: 2, motion: { kind: "move" } }, { seconds: 2, motion: { kind: "move" } }],
    };

    it("does not stop at an interior keyframe", () => {
        // The failure this exists for: per-segment easing brings the camera to a halt at B.
        const throughB = speedAt(bend, 2);
        const midFirst = speedAt(bend, 1);
        expect(throughB).toBeGreaterThan(0.5 * midFirst);
    });

    it("keeps its speed continuous across the corner", () => {
        const before = speedAt(bend, 2 - 0.05);
        const after = speedAt(bend, 2 + 0.05);
        expect(Math.abs(after - before) / Math.max(before, after)).toBeLessThan(0.25);
    });

    it("does ease at the beginning and the end", () => {
        expect(speedAt(bend, 0.02)).toBeLessThan(0.5 * speedAt(bend, 1));
        expect(speedAt(bend, 3.98)).toBeLessThan(0.5 * speedAt(bend, 3));
    });

    it("stops at a keyframe where the run is broken by a hold", () => {
        // A hold means the camera really has arrived, so easing belongs there.
        const interrupted: Movie = {
            keyframes: [keyframe([0, 0, 0]), keyframe([10, 10, 0]), keyframe([10, 10, 0]), keyframe([20, 0, 0])],
            segments: [
                { seconds: 2, motion: { kind: "move" } },
                { seconds: 1, motion: { kind: "hold" } },
                { seconds: 2, motion: { kind: "move" } },
            ],
        };
        expect(speedAt(interrupted, 1.98)).toBeLessThan(0.5 * speedAt(interrupted, 1));
    });

    it("turns the orientation corner too, not just the position", () => {
        const turning: Movie = {
            keyframes: [keyframe([0, 0, 0], 1, 0), keyframe([0, 0, 0], 1, 90), keyframe([0, 0, 0], 1, 180)],
            segments: [{ seconds: 2, motion: { kind: "move" } }, { seconds: 2, motion: { kind: "move" } }],
        };
        const throughB = turnRateAt(turning, 2);
        expect(throughB).toBeGreaterThan(0.5 * turnRateAt(turning, 1));
    });

    it("does not swing wide of a keyframe it should pass through", () => {
        // Uniform Catmull-Rom overshoots on a sharp direction change; centripetal does not. B is
        // the extreme point in y, so nothing on the path should go markedly beyond it.
        let highest = -Infinity;
        for (let t = 0; t <= 4; t += 0.01) highest = Math.max(highest, sampleMovie(bend, t).origin[1]);
        expect(highest).toBeLessThan(10.5);
    });
});

describe("pausing on a keyframe", () => {
    /** A->B->C with a bend at B, two seconds each way, and B paused on for one. */
    const paused: Movie = {
        keyframes: [keyframe([0, 0, 0]), withPause(keyframe([10, 10, 0], 2), 1), keyframe([20, 0, 0])],
        segments: [{ seconds: 2, motion: { kind: "move" } }, { seconds: 2, motion: { kind: "move" } }],
    };

    it("makes the movie that much longer", () => {
        expect(movieDuration(paused)).toBe(5);
    });

    it("stays on the keyframe for the pause, all of it as the keyframe has it", () => {
        for (const seconds of [2, 2.01, 2.5, 2.99]) {
            const sample = sampleMovie(paused, seconds);
            expect(sample.origin).toEqual([10, 10, 0]);
            expect(sample.zoom).toBe(2);
            expect(sample.keyframe).toBe(1);
        }
    });

    it("goes on afterwards from where it paused, the whole segment still ahead", () => {
        expect(sampleMovie(paused, 3).origin).toEqual([10, 10, 0]);
        // Half way through the second move, which now runs from 3s to 5s
        const half = sampleMovie(paused, 4);
        expect(half.origin[0]).toBeGreaterThan(10);
        expect(half.origin[0]).toBeLessThan(20);
        // On the way, the keyframe it left is still the one in force
        expect(half.keyframe).toBe(1);
        expect(sampleMovie(paused, 5).origin[0]).toBeCloseTo(20);
        expect(sampleMovie(paused, 5).keyframe).toBe(2);
    });

    it("says where a move is under way to, from leaving a keyframe until arriving at the next", () => {
        // On the first keyframe, at the very start of the move that leaves it
        expect(sampleMovie(paused, 0).towards).toBeUndefined();
        // Under way to the second
        for (const seconds of [0.01, 1, 1.99]) {
            const sample = sampleMovie(paused, seconds);
            expect([sample.keyframe, sample.towards]).toEqual([0, 1]);
        }
        // Arrived, and paused there
        for (const seconds of [2, 2.5, 3]) {
            const sample = sampleMovie(paused, seconds);
            expect([sample.keyframe, sample.towards]).toEqual([1, undefined]);
        }
        // Left for the third
        expect([sampleMovie(paused, 3.01).keyframe, sampleMovie(paused, 3.01).towards]).toEqual([1, 2]);
        expect([sampleMovie(paused, 5).keyframe, sampleMovie(paused, 5).towards]).toEqual([2, undefined]);
    });

    it("is under way to nowhere through a hold, a spin or a rock: they stay on the keyframe they started at", () => {
        for (const kind of ["hold", "spin", "rock"] as const) {
            const onTheSpot: Movie = {
                keyframes: [keyframe([0, 0, 0]), keyframe([10, 0, 0])],
                segments: [{ seconds: 2, motion: { kind } }],
            };
            const sample = sampleMovie(onTheSpot, 1);
            expect([sample.keyframe, sample.towards]).toEqual([0, undefined]);
        }
    });

    it("arrives at rest and leaves from rest, where an unpaused keyframe is passed at speed", () => {
        expect(speedAt(paused, 1.98)).toBeLessThan(0.5 * speedAt(paused, 1));
        expect(speedAt(paused, 3.02)).toBeLessThan(0.5 * speedAt(paused, 4));
    });

    it("is the same movie as the keyframe twice with a hold between, without the second keyframe", () => {
        const [a, b, c] = paused.keyframes.map(each => withPause(each, 0));
        const copied: Movie = {
            keyframes: [a, b, b, c],
            segments: [
                { seconds: 2, motion: { kind: "move" } },
                { seconds: 1, motion: { kind: "hold" } },
                { seconds: 2, motion: { kind: "move" } },
            ],
        };
        for (const seconds of [0, 0.7, 1.5, 2, 2.5, 3.3, 4.1, 5]) {
            const one = sampleMovie(paused, seconds);
            const other = sampleMovie(copied, seconds);
            one.origin.forEach((value, axis) => expect(value).toBeCloseTo(other.origin[axis], 9));
            expect(one.zoom).toBeCloseTo(other.zoom, 9);
        }
    });

    it("can open the movie on a still and close it on one", () => {
        const bookended: Movie = {
            keyframes: [withPause(keyframe([0, 0, 0]), 1), withPause(keyframe([10, 0, 0]), 2)],
            segments: [{ seconds: 2, motion: { kind: "move" } }],
        };
        expect(movieDuration(bookended)).toBe(5);
        expect(sampleMovie(bookended, 0.5).origin).toEqual([0, 0, 0]);
        expect(sampleMovie(bookended, 0.5).keyframe).toBe(0);
        expect(sampleMovie(bookended, 2).origin[0]).toBeCloseTo(5);
        // The last keyframe is reached inside the movie, a second before it ends
        expect(sampleMovie(bookended, 3.5).origin).toEqual([10, 0, 0]);
        expect(sampleMovie(bookended, 3.5).keyframe).toBe(1);
        expect(sampleMovie(bookended, 99).origin).toEqual([10, 0, 0]);
    });

    it("comes before a motion on the spot, and before the one at the end", () => {
        const spinning: Movie = {
            keyframes: [withPause(keyframe([0, 0, 0]), 1)],
            segments: [{ seconds: 2, motion: { kind: "spin" } }],
        };
        expect(movieDuration(spinning)).toBe(3);
        expect(turnRateAt(spinning, 0.5)).toBeCloseTo(0);
        expect(turnRateAt(spinning, 2)).toBeGreaterThan(10);
    });

    it("pauses a movie of one keyframe: a still that lasts", () => {
        const still: Movie = { keyframes: [withPause(keyframe([1, 2, 3]), 4)], segments: [] };
        expect(movieDuration(still)).toBe(4);
        expect(sampleMovie(still, 2).origin).toEqual([1, 2, 3]);
    });

    it("takes anything that is not a positive number as no pause, and leaves no field for it", () => {
        expect(keyframePause(undefined)).toBe(0);
        expect(keyframePause({ pause: -1 })).toBe(0);
        expect(keyframePause({ pause: Number.NaN })).toBe(0);
        expect(keyframePause({ pause: "2" as unknown as number })).toBe(0);
        expect("pause" in withPause(withPause(keyframe([0, 0, 0]), 2), 0)).toBe(false);
        expect(withPause(keyframe([0, 0, 0]), 2).pause).toBe(2);
    });

    it("leaves a movie without pauses exactly as it was", () => {
        const bend: Movie = { ...paused, keyframes: paused.keyframes.map(each => withPause(each, 0)) };
        expect(movieDuration(bend)).toBe(4);
        // Passed at speed, as "turning the corner" has it
        expect(speedAt(bend, 2)).toBeGreaterThan(0.5 * speedAt(bend, 1));
    });
});

describe("spin", () => {
    const spin: Movie = {
        keyframes: [keyframe([0, 0, 0]), keyframe([0, 0, 0])],
        segments: [{ seconds: 4, motion: { kind: "spin", turns: 1 } }],
    };

    it("ends where it began", () => {
        const start = sampleMovie(spin, 0).quat;
        const end = sampleMovie(spin, 4).quat;
        expect(quat4.getAngle(start, end)).toBeCloseTo(0, 4);
    });

    it("goes round the long way rather than not moving at all", () => {
        const quarter = sampleMovie(spin, 1).quat;
        const start = sampleMovie(spin, 0).quat;
        expect(quat4.getAngle(start, quarter)).toBeGreaterThan(0.1);
    });

    it("leaves position and zoom alone", () => {
        const midway = sampleMovie(spin, 2);
        expect(midway.origin).toEqual([0, 0, 0]);
        expect(midway.zoom).toBe(1);
    });

    it("starts and stops smoothly", () => {
        expect(turnRateAt(spin, 0.02)).toBeLessThan(0.5 * turnRateAt(spin, 2));
    });

    it("does two turns when asked", () => {
        const twice: Movie = { ...spin, segments: [{ seconds: 4, motion: { kind: "spin", turns: 2 } }] };
        // Half way through an eased double turn is one full turn, so back to the start.
        expect(quat4.getAngle(sampleMovie(twice, 0).quat, sampleMovie(twice, 2).quat)).toBeCloseTo(0, 3);
    });
});

/**
 * A rock: start on the keyframe, swing out one way, out the other, and come back - at rest at both
 * ends.
 *
 * TWO THINGS WERE WRONG, AND THE SECOND WAS THE ONE PEOPLE SAW
 *
 * It used to be timed as a rate - a period in seconds - so it ended wherever the last part-swing
 * had got to. A three second rock against the two second default is one and a half swings, which
 * lands back in the middle only because a half swing happens to; two and a half seconds ended
 * twenty degrees out, and the next segment began by jumping back. Counting whole swings over the
 * segment makes the ending a property of the rock rather than of its arithmetic.
 *
 * And it ran at a constant rate, which puts the camera at its *fastest* exactly where the swing
 * crosses the middle - which is where a rock begins and ends. So every rock was entered by being
 * thrown from rest into full speed and left by stopping dead. Easing the clock fixes that without
 * touching the shape of the swing.
 *
 * THE ASSERTIONS ARE ABOUT SHAPE, NOT ABOUT TIMING
 *
 * An earlier version of these pinned the extremes to particular instants - a quarter and three
 * quarters of the way through - which is only true while the clock runs at a constant rate, and so
 * they failed the moment easing was added even though every one of them still *happened*. What
 * makes a rock a rock is the sequence and the limits, so that is what is checked here.
 */
/**
 * The clock a rock runs on: up to speed, even, and back down.
 *
 * Its own describe because the rock's two complaints - the jolt and the dawdle - are both
 * properties of this one function, and they pull in opposite directions. Zero rate at the ends is
 * what stops the jolt; an even rate in between is what stops the dawdle. `easeInOut` gives the
 * first and not the second, which is why a rock does not use it.
 */
describe("the ramped clock", () => {
    const rate = (u: number, h = 1e-4) => (rampedClock(u + h) - rampedClock(u - h)) / (2 * h);

    it("covers the whole swing, so the rock still lands on its keyframe", () => {
        expect(rampedClock(0)).toBeCloseTo(0, 12);
        expect(rampedClock(1)).toBeCloseTo(1, 12);
    });

    it("never goes backwards", () => {
        let last = -1;
        for (let i = 0; i <= 500; i++) {
            const value = rampedClock(i / 500);
            expect(value).toBeGreaterThanOrEqual(last);
            last = value;
        }
    });

    it("is at rest at both ends", () => {
        expect(rate(0.001)).toBeLessThan(0.05);
        expect(rate(0.999)).toBeLessThan(0.05);
    });

    it("runs evenly through the middle, which easeInOut does not", () => {
        const middle = [0.3, 0.4, 0.5, 0.6, 0.7].map(u => rate(u));
        for (const r of middle) expect(r).toBeCloseTo(middle[2], 6);
        // For contrast: easeInOut is never even. Its rate is 6u(1-u), a parabola with no flat
        // stretch anywhere, so it is nearly three times faster at the half way point than a tenth
        // of the way in. That is the redistribution that cost the rock its rhythm, and it is a
        // property of the curve rather than of how hard it is applied - which is why the fix had
        // to be a different clock and not a gentler one.
        const eased = (u: number, h = 1e-4) => (easeInOut(u + h) - easeInOut(u - h)) / (2 * h);
        expect(eased(0.5) / eased(0.1)).toBeGreaterThan(2.5);
        expect(rate(0.5) / rate(0.3)).toBeCloseTo(1, 6);
    });

    it("is an even rate throughout when there is no ramp to speak of", () => {
        expect(rampedClock(0.37, 0)).toBeCloseTo(0.37, 12);
    });
});

describe("rock", () => {
    const rocking =(seconds: number, motion: Partial<Extract<Movie["segments"][number]["motion"], { kind: "rock" }>> = {}): Movie => ({
        keyframes: [keyframe([0, 0, 0]), keyframe([0, 0, 0])],
        segments: [{ seconds, motion: { kind: "rock", degrees: 20, ...motion } }],
    });
    const rock = rocking(4);

    /**
     * How far from the held view, in degrees, and which way.
     *
     * Signed, because "goes both ways" is the whole point and an unsigned angle cannot tell the
     * two sides apart. Through atan2 rather than acos: near zero - which is where a rock starts,
     * finishes and crosses - acos loses most of its precision, and these quaternions are only
     * unit length to about a part in 10^6. An earlier measurement of this made with acos reported
     * a 0.4 degree step at a segment boundary that does not exist.
     */
    const swing = (movie: Movie, t: number): number => {
        const held = quat4.normalize(quat4.create(), sampleMovie(movie, 0).quat);
        const now = quat4.normalize(quat4.create(), sampleMovie(movie, t).quat);
        const inverse = quat4.create();
        quat4.invert(inverse, held);
        const delta = quat4.create();
        quat4.multiply(delta, inverse, now);
        quat4.normalize(delta, delta);
        // The rock turns about y, so the y component carries the sign.
        const magnitude = 2 * Math.atan2(Math.hypot(delta[0], delta[1], delta[2]), Math.abs(delta[3]));
        return (Math.sign(delta[1] * delta[3]) || 1) * (magnitude * 180) / Math.PI;
    };

    /** Where it goes, in order, with the flat bits between extremes collapsed. */
    const shapeOf = (movie: Movie, seconds: number) => {
        const steps = 2000;
        const samples = Array.from({ length: steps + 1 }, (_, i) => swing(movie, (i * seconds) / steps));
        const crossings = samples.slice(1).filter((value, i) =>
            Math.sign(value) !== 0 && Math.sign(samples[i]) !== 0 && Math.sign(value) !== Math.sign(samples[i])).length;
        return { crossings, widest: Math.max(...samples), narrowest: Math.min(...samples) };
    };

    it("ends on the held view, whatever the segment's length", () => {
        // Every one of these was a different part-swing under a fixed period, and 2.5 and 3.5
        // seconds ended twenty degrees away from the keyframe.
        for (const seconds of [1, 2, 2.5, 3, 3.5, 4, 7, 11.3]) {
            expect(Math.abs(swing(rocking(seconds), seconds))).toBeLessThan(1e-3);
        }
    });

    it("keeps an even rhythm, rather than crawling out and whipping across", () => {
        // What easeInOut got wrong, and what an exported movie showed before the maths did. A
        // rock's three legs are twenty degrees out, forty across, twenty back, so at one speed
        // they take a quarter, a half and a quarter of the segment. Eased over the whole clock
        // they took about a third each, which made the middle sweep twice as fast as the outer
        // two and the entry a visible dawdle.
        //
        // Asserted as *when the first extreme happens*, which is the one number that says it: a
        // quarter of the way through for an even rock, a third for an eased one.
        const steps = 2000;
        let furthest = { at: 0, by: 0 };
        for (let i = 0; i <= steps; i++) {
            const by = swing(rock, (i * 4) / steps);
            if (by > furthest.by) furthest = { at: i / steps, by };
        }
        expect(furthest.at).toBeGreaterThan(0.21);
        expect(furthest.at).toBeLessThan(0.29);
    });

    it("starts and ends at rest", () => {
        // The jolt. At a constant rate the first and last frames were the fastest in the whole
        // segment; now they are a small fraction of it, which is what a smooth join looks like.
        const frame = 1 / 60;
        const speedAt = (t: number) => Math.abs(swing(rock, t + frame) - swing(rock, t)) / frame;
        let peak = 0;
        for (let t = 0; t < 4; t += frame) peak = Math.max(peak, speedAt(t));
        expect(speedAt(0)).toBeLessThan(peak / 20);
        expect(speedAt(4 - frame)).toBeLessThan(peak / 20);
    });

    it("goes out one way, then the other, and reaches the rock angle on both sides", () => {
        const { crossings, widest, narrowest } = shapeOf(rock, 4);
        // One pass back through the middle, between the two extremes.
        expect(crossings).toBe(1);
        expect(widest).toBeGreaterThan(19.5);
        expect(widest).toBeLessThan(20.5);
        expect(narrowest).toBeLessThan(-19.5);
        expect(narrowest).toBeGreaterThan(-20.5);
    });

    it("does several swings when asked, and still ends in the middle", () => {
        const three = rocking(5, { cycles: 3 });
        expect(Math.abs(swing(three, 5))).toBeLessThan(1e-3);
        // Three swings cross the middle five times on the way: out, back, out, back, out, back.
        expect(shapeOf(three, 5).crossings).toBe(5);
    });

    it("counts in whole swings, because a part of one cannot end where it started", () => {
        // Asked for one and a half, given two. Nobody can author a rock that lands off the
        // keyframe, which is the whole point of counting rather than timing.
        expect(Math.abs(swing(rocking(4, { cycles: 1.5 }), 4))).toBeLessThan(1e-3);
        expect(shapeOf(rocking(4, { cycles: 1.5 }), 4).crossings).toBe(3);
        // And nought is not a rock at all, so it is one.
        expect(shapeOf(rocking(4, { cycles: 0 }), 4).crossings).toBe(1);
    });

    it("still plays a movie written when a rock was a rate", () => {
        // periodSeconds is read as the number of swings it was trying to describe: four seconds at
        // two seconds a swing is two of them, which cross the middle three times.
        const old = rocking(4, { periodSeconds: 2 });
        expect(shapeOf(old, 4).crossings).toBe(3);
        expect(Math.abs(swing(old, 4))).toBeLessThan(1e-3);
    });
});

describe("opacity", () => {
    // A ligand fading in while the ribbons fade out, which is the thing opacity exists for and
    // the thing a visible/hidden flag could not express at all.
    const movie: Movie = {
        keyframes: [
            keyframe([0, 0, 0], 1, 0, { ribbons: 1, ligand: 0 }),
            keyframe([10, 0, 0], 1, 0, { ribbons: 0, ligand: 1 }),
        ],
        segments: [{ seconds: 2, motion: { kind: "move" } }],
    };

    it("ends where the keyframes say", () => {
        expect(sampleMovie(movie, 0).opacity).toEqual({ ribbons: 1, ligand: 0 });
        expect(sampleMovie(movie, 2).opacity).toEqual({ ribbons: 0, ligand: 1 });
    });

    it("is somewhere in between on the way, in both directions at once", () => {
        const half = sampleMovie(movie, 1).opacity;
        expect(half.ligand).toBeGreaterThan(0);
        expect(half.ligand).toBeLessThan(1);
        expect(half.ribbons).toBeCloseTo(1 - half.ligand, 10);
    });

    it("never leaves the range, where a spline would", () => {
        // The reason this one interpolates straight while everything else is splined. Fading in
        // and out again is 0, 1, 0 - exactly the shape a Catmull-Rom overshoots at both ends, so
        // an object would go more than solid and then less than invisible.
        const inAndOut: Movie = {
            keyframes: [
                keyframe([0, 0, 0], 1, 0, { ligand: 0 }),
                keyframe([10, 0, 0], 1, 0, { ligand: 1 }),
                keyframe([20, 0, 0], 1, 0, { ligand: 0 }),
            ],
            segments: [{ seconds: 2, motion: { kind: "move" } }, { seconds: 2, motion: { kind: "move" } }],
        };
        for (let t = 0; t <= 4; t += 0.05) {
            const { ligand } = sampleMovie(inAndOut, t).opacity;
            expect(ligand).toBeGreaterThanOrEqual(0);
            expect(ligand).toBeLessThanOrEqual(1);
        }
    });

    it("holds a value the other end does not mention, rather than fading from nothing", () => {
        // "From here it is this solid", not "ghost it in". A keyframe that says nothing about an
        // object is not asserting that it was invisible a moment ago.
        const late: Movie = {
            keyframes: [keyframe([0, 0, 0]), keyframe([10, 0, 0], 1, 0, { ligand: 0.5 })],
            segments: [{ seconds: 2, motion: { kind: "move" } }],
        };
        expect(sampleMovie(late, 0).opacity.ligand).toBe(0.5);
        expect(sampleMovie(late, 1).opacity.ligand).toBe(0.5);
    });

    it("leaves a camera-only movie with nothing to apply", () => {
        // A tour that only moves the camera must not hide the scene by implication. Anything
        // absent from the sample is left as the scene has it.
        const movie: Movie = {
            keyframes: [keyframe([0, 0, 0]), keyframe([1, 0, 0])],
            segments: [{ seconds: 1, motion: { kind: "move" } }],
        };
        expect(sampleMovie(movie, 0.5).opacity).toEqual({});
    });

    it("holds the departing keyframe's opacities through a spin or a rock", () => {
        // The camera turns; nothing is travelling between two keyframes, so nothing fades.
        const held: Movie = {
            keyframes: [keyframe([0, 0, 0], 1, 0, { ligand: 0.25 }), keyframe([0, 0, 0], 1, 0, { ligand: 1 })],
            segments: [{ seconds: 2, motion: { kind: "spin", turns: 1 } }],
        };
        expect(sampleMovie(held, 1).opacity).toEqual({ ligand: 0.25 });
    });
});

describe("a movie that mixes motions", () => {
    // The thing the whole model exists for: move in, rock to show it off, move on.
    const movie: Movie = {
        keyframes: [
            keyframe([0, 0, 0], 0.2),
            keyframe([10, 0, 0], 1.5),
            keyframe([10, 0, 0], 1.5),
            keyframe([30, 10, 0], 0.4),
        ],
        segments: [
            { seconds: 3, motion: { kind: "move" } },
            { seconds: 4, motion: { kind: "rock", degrees: 15, periodSeconds: 2 } },
            { seconds: 3, motion: { kind: "move" } },
        ],
    };

    it("runs for as long as its segments do", () => {
        expect(movieDuration(movie)).toBe(10);
    });

    it("holds position while rocking", () => {
        for (const t of [3.5, 4.5, 5.5, 6.5]) {
            expect(sampleMovie(movie, t).origin[0]).toBeCloseTo(10, 6);
            expect(sampleMovie(movie, t).zoom).toBeCloseTo(1.5, 6);
        }
    });

    it("never produces a value that is not a number", () => {
        for (let t = 0; t <= 10; t += 0.05) {
            const sample = sampleMovie(movie, t);
            [...sample.origin, sample.zoom,
             sample.clipFront, sample.clipBack, sample.fogFront, sample.fogBack,
             ...Object.values(sample.opacity)]
                .forEach(value => expect(Number.isFinite(value)).toBe(true));
            sample.quat.forEach(value => expect(Number.isFinite(value)).toBe(true));
            expect(quat4.length(sample.quat)).toBeCloseTo(1, 6);
        }
    });
});

describe("the clip planes and the fog", () => {
    const move = { seconds: 2, motion: { kind: "move" } } as const;
    const held = (zoom: number, slab: number, slabMode?: Keyframe["slabMode"]): Keyframe => ({
        ...keyframe([0, 0, 0], zoom),
        clipFront: slab,
        clipBack: slab,
        fogFront: slab,
        fogBack: slab,
        slabMode,
    });
    const auto = (zoom: number): Keyframe => ({ ...keyframe([0, 0, 0], zoom), ...slabForZoom(zoom), slabMode: { clip: "auto", fog: "auto" } });
    const times = [0.25, 0.5, 1, 1.5, 1.75];

    it("follow the zoom of each frame between two keyframes that are on auto", () => {
        // Three keyframes: the zoom is splined through the middle one, and is not on a line between the ends
        const movie: Movie = { keyframes: [auto(1), auto(4), auto(2)], segments: [move, move] };
        for (const seconds of [...times, 2.5, 3, 3.5]) {
            const sample = sampleMovie(movie, seconds);
            const wanted = slabForZoom(sample.zoom);
            expect(sample.clipFront).toBeCloseTo(wanted.clipFront, 9);
            expect(sample.clipBack).toBeCloseTo(wanted.clipBack, 9);
            expect(sample.fogFront).toBeCloseTo(wanted.fogFront, 9);
            expect(sample.fogBack).toBeCloseTo(wanted.fogBack, 9);
        }
    });

    it("follow it for the one of the two that is on auto, the other as its keyframe has it", () => {
        const movie: Movie = {
            keyframes: [{ ...auto(1), slabMode: { clip: "auto", fog: "set" } }, { ...auto(3), slabMode: { clip: "auto", fog: "set" } }],
            segments: [move],
        };
        const sample = sampleMovie(movie, 1);
        expect(sample.clipBack).toBeCloseTo(slabForZoom(sample.zoom).clipBack, 9);
        // Halfway between the two it was set to
        expect(sample.fogBack).toBeCloseTo((slabForZoom(1).fogBack + slabForZoom(3).fogBack) / 2, 9);
    });

    it("go from where they were set to where the zoom puts them, with no jump at either end", () => {
        const movie: Movie = { keyframes: [held(1, 50), auto(3)], segments: [move] };
        expect(sampleMovie(movie, 0).clipFront).toBeCloseTo(50, 9);
        expect(sampleMovie(movie, 2).clipFront).toBeCloseTo(slabForZoom(3).clipFront, 9);
        const fronts = [0, ...times, 2].map(seconds => sampleMovie(movie, seconds).clipFront);
        // One way all along: 50 down to 24
        fronts.slice(1).forEach((front, index) => expect(front).toBeLessThan(fronts[index]));
        // And just off a keyframe, just off its value
        expect(sampleMovie(movie, 0.01).clipFront).toBeCloseTo(50, 1);
        expect(sampleMovie(movie, 1.99).clipFront).toBeCloseTo(slabForZoom(3).clipFront, 1);
    });

    it("slide in from where a keyframe that is off left them, evenly across the move", () => {
        const movie: Movie = { keyframes: [held(1, 200, { clip: "off", fog: "off" }), held(1, 20)], segments: [move] };
        // Halfway there in time is halfway there: nothing waits for the end of the move
        expect(sampleMovie(movie, 1).clipFront).toBeCloseTo(110, 9);
        expect(sampleMovie(movie, 1).fogBack).toBeCloseTo(110, 9);
        expect(sampleMovie(movie, 2).clipFront).toBeCloseTo(20, 9);
    });

    it("do not swing past where they are set after coming in from far out", () => {
        // A spline through the far-out planes of the keyframe that is off would dip under 20 on the way from the
        // second keyframe to the third
        const movie: Movie = { keyframes: [held(1, 200, { clip: "off", fog: "off" }), held(1, 20), held(1, 20)], segments: [move, move] };
        for (const seconds of [2.25, 2.5, 3, 3.5]) expect(sampleMovie(movie, seconds).clipFront).toBeCloseTo(20, 9);
    });

    it("are splined between keyframes that set them, as they were", () => {
        const movie: Movie = { keyframes: [held(1, 10), held(1, 30), held(1, 20)], segments: [move, move] };
        const plain: Movie = { ...movie, keyframes: movie.keyframes.map(({ slabMode: _slabMode, ...rest }) => rest) };
        const explicit: Movie = { ...movie, keyframes: movie.keyframes.map(k => ({ ...k, slabMode: { clip: "set", fog: "set" } })) };
        for (const seconds of [0.5, 1.5, 2.5, 3.5]) {
            expect(sampleMovie(explicit, seconds).clipFront).toBe(sampleMovie(plain, seconds).clipFront);
        }
        // Round the corner at the middle keyframe: over 30 just after it, where a straight line would not be
        expect(sampleMovie(plain, 2.2).clipFront).toBeGreaterThan(29.5);
    });
});

describe("a spin or a rock with a move after it", () => {
    const here = keyframe([0, 0, 0], 1, 0, { ligand: 0 });
    const there = keyframe([10, 0, 0], 2, 0, { ligand: 1 });
    const spin = { seconds: 2, motion: { kind: "spin" } } as const;
    const folded: Movie = { keyframes: [here, there], segments: [{ ...spin, thenMove: 3 }] };
    // As it had to be authored: the keyframe twice, a spin between the two and a move from the copy
    const byHand: Movie = { keyframes: [here, here, there], segments: [spin, { seconds: 3, motion: { kind: "move" } }] };

    it("lasts the spin and the move", () => {
        expect(movieDuration(folded)).toBe(5);
        expect(movieDuration({ ...folded, segments: [spin] })).toBe(2);
    });

    it("plays as the keyframe twice would, a spin between the two and a move from the copy", () => {
        for (const seconds of [0, 0.5, 1, 1.99, 2, 2.5, 3.5, 4.5, 5, 9]) {
            const sample = sampleMovie(folded, seconds);
            const wanted = sampleMovie(byHand, seconds);
            expect(Array.from(sample.quat)).toEqual(Array.from(wanted.quat));
            expect([sample.origin, sample.zoom, sample.opacity]).toEqual([wanted.origin, wanted.zoom, wanted.opacity]);
        }
        // It spins where it is, then goes: not at the next keyframe when the spin is done
        expect(sampleMovie(folded, 2).origin[0]).toBeCloseTo(0, 9);
        expect(sampleMovie(folded, 3.5).origin[0]).toBeCloseTo(5, 6);
        expect(sampleMovie(folded, 5).origin[0]).toBeCloseTo(10, 9);
    });

    it("says where it is in the movie's own keyframes: on the first until it arrives, and towards the second while it moves", () => {
        const steps = [1, 2, 3.5, 5].map(seconds => sampleMovie(folded, seconds)).map(({ keyframe: at, towards }) => [at, towards]);
        expect(steps).toEqual([[0, undefined], [0, undefined], [0, 1], [1, undefined]]);
    });

    it("cuts to the next keyframe without one, as it did", () => {
        const cut: Movie = { keyframes: [here, withPause(there, 1)], segments: [spin] };
        expect(sampleMovie(cut, 1.99).origin[0]).toBeCloseTo(0, 9);
        expect(sampleMovie(cut, 2.01).origin[0]).toBeCloseTo(10, 9);
    });

    it("joins the moves that come after it in one run, and pauses where the keyframe says, before the spin", () => {
        const onwards = keyframe([20, 0, 0], 3);
        const move = { seconds: 2, motion: { kind: "move" } } as const;
        const movie: Movie = { keyframes: [withPause(here, 1), there, onwards], segments: [{ ...spin, thenMove: 2 }, move] };
        expect(movieDuration(movie)).toBe(7);
        // Paused, spun, and only then away
        expect(sampleMovie(movie, 3).origin[0]).toBeCloseTo(0, 9);
        // Through the second keyframe without stopping
        expect(speedAt(movie, 5)).toBeGreaterThan(1);
        expect(sampleMovie(movie, 5).keyframe).toBe(1);
        expect(sampleMovie(movie, 7).origin[0]).toBeCloseTo(20, 9);
    });

    it("means nothing after a move or a hold, or under the last keyframe", () => {
        expect(followingMove(folded, 0)).toBe(3);
        const moving: Movie = { ...folded, segments: [{ seconds: 2, motion: { kind: "move" }, thenMove: 3 }] };
        const trailing: Movie = { keyframes: [here], segments: [{ ...spin, thenMove: 3 }] };
        expect([followingMove(moving, 0), followingMove(trailing, 0)]).toEqual([0, 0]);
        expect([movieDuration(moving), movieDuration(trailing)]).toEqual([2, 2]);
        expect(sampleMovie(trailing, 9).origin[0]).toBeCloseTo(0, 9);
    });
});
