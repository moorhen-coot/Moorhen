/**
 * A map representation's colour shift (`MapRepresentationData.colourShift`): its contour is drawn in its record's
 * colour made lighter and turned in hue, in CIELAB. The record keeps the colour picked for the whole map, so a preset's
 * surface stays lighter than its mesh when that colour changes.
 */
import type { MapColour } from "./mapRepresentationData";

/** sRGB (0-1) channel to linear light, and back */
const toLinear = (c: number) => (c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4);
const toSrgb = (c: number) => (c <= 0.0031308 ? 12.92 * c : 1.055 * c ** (1 / 2.4) - 0.055);

/** D65 white point, and the CIELAB companding function and its inverse */
const WHITE = [0.95047, 1, 1.08883];
const labF = (t: number) => (t > (6 / 29) ** 3 ? Math.cbrt(t) : t / (3 * (6 / 29) ** 2) + 4 / 29);
const labFInv = (t: number) => (t > 6 / 29 ? t ** 3 : 3 * (6 / 29) ** 2 * (t - 4 / 29));

/** A change of colour in CIELAB: `lighter` L* points (0-100), hue turned by `hue` degrees */
export type ColourShift = { lighter: number; hue: number };

/** `colour` (sRGB, 0-1) shifted in CIELAB: lighter and its hue turned, chroma kept (as far as sRGB allows) */
export const shiftColour = (colour: MapColour, { lighter, hue }: ColourShift): MapColour => {
    const [r, g, b] = [colour.r, colour.g, colour.b].map(toLinear);
    const x = (0.4124564 * r + 0.3575761 * g + 0.1804375 * b) / WHITE[0];
    const y = (0.2126729 * r + 0.7151522 * g + 0.072175 * b) / WHITE[1];
    const z = (0.0193339 * r + 0.119192 * g + 0.9503041 * b) / WHITE[2];
    const [fx, fy, fz] = [x, y, z].map(labF);
    const L = Math.min(100, 116 * fy - 16 + lighter);
    const a0 = 500 * (fx - fy);
    const b0 = 200 * (fy - fz);
    const turn = (hue * Math.PI) / 180;
    const a = a0 * Math.cos(turn) - b0 * Math.sin(turn);
    const bLab = a0 * Math.sin(turn) + b0 * Math.cos(turn);

    const fy2 = (L + 16) / 116;
    const X = WHITE[0] * labFInv(fy2 + a / 500);
    const Y = WHITE[1] * labFInv(fy2);
    const Z = WHITE[2] * labFInv(fy2 - bLab / 200);
    const out = [
        3.2404542 * X - 1.5371385 * Y - 0.4985314 * Z,
        -0.969266 * X + 1.8760108 * Y + 0.041556 * Z,
        0.0556434 * X - 0.2040259 * Y + 1.0572252 * Z,
    ].map(c => Math.min(1, Math.max(0, toSrgb(Math.max(0, c)))));
    return { r: out[0], g: out[1], b: out[2] };
};

/** The colours a representation is drawn in: its own (the map's defaults where it has none), shifted */
export const drawnColours = (
    data: { colour: MapColour | null; positiveColour: MapColour | null; negativeColour: MapColour | null; colourShift?: ColourShift | null },
    map: { defaultMapColour: MapColour; defaultPositiveMapColour: MapColour; defaultNegativeMapColour: MapColour }
): { colour: MapColour; positiveColour: MapColour; negativeColour: MapColour } => {
    const shift = data.colourShift;
    const shifted = (colour: MapColour) => (shift && colour ? shiftColour(colour, shift) : colour);
    return {
        colour: shifted(data.colour ?? map.defaultMapColour),
        positiveColour: shifted(data.positiveColour ?? map.defaultPositiveMapColour),
        negativeColour: shifted(data.negativeColour ?? map.defaultNegativeMapColour),
    };
};
