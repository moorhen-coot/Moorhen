/**
 * A map representation's contours (src/utils/Representation/MapRepresentation.ts): what it asks Coot for when its record
 * changes while a contour is still running. The worker is faked (each contour finishes when the test says), and the GL
 * buffer building is mocked out: a buffer records the level it was made at.
 */
import { describe, expect, it, jest } from "@jest/globals";

jest.mock("../../src/WebGLgComponents/buildBuffers", () => {
    // Made with `new`, as a DisplayBuffer is: the store does not freeze class instances
    function MockBuffer(this: Record<string, unknown>, level: number) {
        this.id = `buffer-${level}-${Math.random()}`;
        this.level = level;
        this.triangleColours = [[0, 0, 0, 1]];
        this.transparent = false;
        this.setCustomColour = () => {};
        this.clearBuffers = () => {};
        // As DisplayBuffer.setAlphaMultiplier: a faded buffer is drawn as transparent
        this.alphaMultiplier = 1;
        this.setAlphaMultiplier = (value: number) => {
            this.alphaMultiplier = value;
            if (value < 0.99) this.transparent = true;
        };
    }
    return {
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        appendOtherData: (mesh: { level: number }) => [new (MockBuffer as any)(mesh.level)],
        buildBuffers: () => {},
    };
});

import { CommandSquashedError } from "../../src/InstanceManager/CommandCentre/CootCommandError";
import { createMoorhenStore } from "../../src/store/MoorhenReduxStore";
import { addMap } from "../../src/store/mapsSlice";
import { addMapRepresentation, setMapRepresentation } from "../../src/store/mapRepresentationsSlice";
import { MapRepresentation } from "../../src/utils/Representation/MapRepresentation";
import type { MapRepresentationData } from "../../src/utils/Representation/mapRepresentationData";

const map = {
    molNo: 1,
    uniqueId: "map-1",
    isDifference: false,
    defaultMapColour: { r: 0.3, g: 0.3, b: 0.7 },
    defaultPositiveMapColour: { r: 0.4, g: 0.8, b: 0.4 },
    defaultNegativeMapColour: { r: 0.8, g: 0.4, b: 0.4 },
    drawMapSlice: async () => {},
    hideMapSlice: () => {},
};

const record: MapRepresentationData = {
    id: "rep-1",
    mapUid: "map-1",
    visible: true,
    contourLevel: 1,
    radius: { local: 18, full: 18 },
    style: "lines",
    alpha: { lines: 1, "lit-lines": 1, solid: 1, slice: 1 },
    colour: null,
    positiveColour: null,
    negativeColour: null,
    colourByMap: null,
    colourShift: null,
    originLock: null,
    slice: null,
    viewDependentTransparency: false,
};

/**
 * A representation whose contours wait: `finish(i)` lets the i-th one land. As in the worker queue, the oldest
 * unfinished contour is the one running; a newer contour with the same squash key rejects those waiting behind it.
 */
const setUp = () => {
    const store = createMoorhenStore();
    store.dispatch(addMap(map as never));
    store.dispatch(addMapRepresentation(record));
    const requests: { level: number; finish: () => void; squash: (key: string) => void; done: boolean; squashed: boolean }[] = [];
    const instance = {
        store,
        dispatch: store.dispatch,
        getMapList: () => [map],
        workerCommand: {
            get_map_contours_mesh: (
                _molNo: number,
                _centre: number[],
                _radius: number,
                level: number,
                _meshType: string,
                options?: { squashKey?: string }
            ) => {
                const waiting = requests.filter(request => !request.done).slice(1);
                if (options?.squashKey) {
                    waiting.forEach(request => request.squash(options.squashKey));
                }
                return new Promise((resolve, reject) => {
                    const request = {
                        level,
                        done: false,
                        squashed: false,
                        finish: () => {
                            request.done = true;
                            resolve({ level });
                        },
                        squash: (key: string) => {
                            request.done = true;
                            request.squashed = true;
                            reject(new CommandSquashedError("get_map_contours_mesh", key));
                        },
                    };
                    requests.push(request);
                });
            },
        },
    };
    const representation = new MapRepresentation("rep-1", map as never, instance as never);
    const change = (changes: Partial<MapRepresentationData>) => {
        store.dispatch(setMapRepresentation({ id: "rep-1", changes }));
        representation.update();
    };
    const settle = () => new Promise(resolve => setTimeout(resolve, 0));
    const drawnLevel = () => (representation.displayBuffers[0] as unknown as { level: number } | undefined)?.level;
    const drawnFade = () => (representation.displayBuffers[0] as unknown as { alphaMultiplier: number } | undefined)?.alphaMultiplier;
    const drawnTransparent = () => (representation.displayBuffers[0] as unknown as { transparent: boolean } | undefined)?.transparent;
    return { representation, requests, change, settle, drawnLevel, drawnFade, drawnTransparent };
};

describe("a map representation's fade", () => {
    it("is put on its buffers without asking for a contour", async () => {
        const { representation, requests, settle, drawnFade, drawnTransparent } = setUp();
        representation.update();
        requests[0].finish();
        await settle();
        expect(drawnFade()).toBe(1);
        expect(drawnTransparent()).toBe(false);

        representation.setFade(0.4);
        expect(representation.fade).toBe(0.4);
        expect(drawnFade()).toBe(0.4);
        expect(drawnTransparent()).toBe(true);
        representation.setFade(1);
        expect(drawnTransparent()).toBe(false);
        expect(requests.length).toBe(1);
    });

    it("is kept by the contours made while it is faded: a map followed by the view does not flash solid", async () => {
        const { representation, requests, change, settle, drawnLevel, drawnFade } = setUp();
        representation.update();
        requests[0].finish();
        await settle();
        representation.setFade(0.25);
        change({ contourLevel: 2 });
        requests[1].finish();
        await settle();
        expect(drawnLevel()).toBe(2);
        expect(drawnFade()).toBe(0.25);
        // Nor does a change of anything but the record's fade take it away
        expect(representation.fade).toBe(0.25);
    });

    it("follows the record's fade when that changes, and is built with it from the start", async () => {
        const { representation, requests, change, settle, drawnFade } = setUp();
        change({ fade: 0 });
        requests[0].finish();
        await settle();
        expect(drawnFade()).toBe(0);
        change({ fade: 0.5 });
        expect(drawnFade()).toBe(0.5);
        expect(requests.length).toBe(1);
    });

    it("goes back to the record's when asked, whatever a movie left it at", async () => {
        const { representation, requests, settle, drawnFade } = setUp();
        representation.update();
        requests[0].finish();
        await settle();
        representation.setFade(0);
        representation.fadeFromRecord();
        expect(drawnFade()).toBe(1);
    });

    it("leaves a map that is see-through by its own opacity see-through when it is solid again", async () => {
        const { representation, requests, change, settle, drawnTransparent } = setUp();
        change({ alpha: { lines: 0.5, "lit-lines": 1, solid: 1, slice: 1 } });
        requests[0].finish();
        await settle();
        expect(drawnTransparent()).toBe(true);
        representation.setFade(0.3);
        representation.setFade(1);
        expect(drawnTransparent()).toBe(true);
    });
});

describe("a map representation's contour", () => {
    it("is asked for again when a change is undone while its contour runs: the late one is not left drawn", async () => {
        const { representation, requests, change, settle, drawnLevel } = setUp();
        representation.update();
        requests[0].finish();
        await settle();
        expect(drawnLevel()).toBe(1);

        // Up, and back down before the first contour lands
        change({ contourLevel: 2 });
        change({ contourLevel: 1 });
        expect(requests.map(request => request.level)).toEqual([1, 2, 1]);
        requests[1].finish();
        await settle();
        requests[2].finish();
        await settle();
        expect(drawnLevel()).toBe(1);
    });

    it("is not asked for twice for the same change", async () => {
        const { representation, requests, change, settle } = setUp();
        representation.update();
        requests[0].finish();
        await settle();
        change({ contourLevel: 2 });
        // Something else in the record (its opacity): the level's contour is already on its way
        change({ alpha: { ...record.alpha, lines: 0.5 } });
        expect(requests.map(request => request.level)).toEqual([1, 2]);
    });

    it("is painted as the record is when it lands, not as it was when asked for", async () => {
        const { representation, requests, change, settle } = setUp();
        representation.update();
        requests[0].finish();
        await settle();
        change({ contourLevel: 2 });
        // Made transparent while the level's contour runs
        change({ alpha: { ...record.alpha, lines: 0.5 } });
        requests[1].finish();
        await settle();
        expect((representation.displayBuffers[0] as unknown as { transparent: boolean }).transparent).toBe(true);
    });

    it("is not contoured for a movie's frame while it is faded right out, and is for the first frame it is seen in", async () => {
        const { representation, requests, settle, drawnFade } = setUp();
        representation.update();
        requests[0].finish();
        await settle();

        // Faded out by the movie: on its stage for a later keyframe, in no frame yet
        representation.setFade(0);
        let framesDrawn = 0;
        for (const x of [1, 2, 3]) void representation.contourAround([x, 0, 0]).then(() => framesDrawn++);
        await settle();
        // Nothing was asked of the worker, and the frames did not wait
        expect(requests.length).toBe(1);
        expect(framesDrawn).toBe(3);

        // The export sets a frame's fades before it asks for its contours: the frame it fades in on is contoured
        representation.setFade(0.05);
        void representation.contourAround([4, 0, 0]).then(() => framesDrawn++);
        expect(requests.length).toBe(2);
        requests[1].finish();
        await settle();
        expect(framesDrawn).toBe(4);
        expect(drawnFade()).toBe(0.05);

        // And every frame from then on, as before
        representation.setFade(1);
        void representation.contourAround([5, 0, 0]);
        expect(requests.length).toBe(3);
    });

    it("resumes a squashed contour's awaiter only once the newer contour that replaced it is drawn", async () => {
        const { representation, requests, change, settle, drawnLevel } = setUp();
        representation.update();
        // The first contour runs; a movie frame's contour waits behind it
        let frameDrawn = false;
        void representation.contourAround([1, 2, 3]).then(() => {
            frameDrawn = true;
        });
        // A level change squashes the frame's contour, still waiting
        change({ contourLevel: 3 });
        expect(requests.map(request => request.squashed)).toEqual([false, true, false]);
        requests[0].finish();
        await settle();
        expect(frameDrawn).toBe(false);
        requests[2].finish();
        await settle();
        expect(frameDrawn).toBe(true);
        expect(drawnLevel()).toBe(3);
    });
});
