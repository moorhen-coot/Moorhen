/**
 * The opacity the GPU map layer draws a record's contours with (GpuMapLayer, gpuMapOpacity): the record's own,
 * times how faded its representation is now - which a movie changes every frame without writing the record.
 */
import { describe, expect, it } from "@jest/globals";
import { gpuMapOpacity } from "../../src/WebGPUComponents/mapContour/gpuMapLayer";
import type { MapRepresentationData } from "../../src/utils/Representation/mapRepresentationData";

const record = (changes: Partial<MapRepresentationData> = {}): MapRepresentationData =>
    ({ id: "a", style: "lines", alpha: { lines: 1, solid: 0.5 }, ...changes }) as MapRepresentationData;

describe("the opacity of a map contoured on the GPU", () => {
    it("is the record's own for the style drawn, with nothing fading it", () => {
        expect(gpuMapOpacity(record())).toBe(1);
        expect(gpuMapOpacity(record({ style: "solid" }))).toBe(0.5);
    });

    it("takes the fade the record was left with when nothing draws it", () => {
        expect(gpuMapOpacity(record({ style: "solid", fade: 0.5 }))).toBe(0.25);
        expect(gpuMapOpacity(record({ fade: 0.5 }), () => undefined)).toBe(0.5);
    });

    it("takes the fade its representation has now over the record's: a movie playing", () => {
        const live = (id: string) => (id === "a" ? 0.4 : undefined);
        expect(gpuMapOpacity(record({ fade: 1 }), live)).toBeCloseTo(0.4);
        expect(gpuMapOpacity(record({ fade: 0 }), live)).toBeCloseTo(0.4);
        expect(gpuMapOpacity(record({ id: "b", fade: 0.8 }), live)).toBeCloseTo(0.8);
    });

    it("is null when faded right out, by the record or by the movie: nothing is drawn", () => {
        expect(gpuMapOpacity(record({ fade: 0 }))).toBeNull();
        expect(gpuMapOpacity(record({ fade: 1 }), () => 0)).toBeNull();
        expect(gpuMapOpacity(record({ fade: 1 }), () => 0.001)).toBeNull();
    });

    it("keeps a fade within 0 and 1", () => {
        expect(gpuMapOpacity(record(), () => 3)).toBe(1);
        expect(gpuMapOpacity(record(), () => -1)).toBeNull();
    });
});
