/**
 * Colour palettes: named sets of a few colours, and any number of colours from one of them
 * (`paletteColours(palette, count)`), for whatever takes several colours at once - the multi-colour picker
 * (MoorhenMultiColourPicker) offers them as presets.
 *
 * "Moorhen" is the bird's own colours, sampled from a photograph of an adult common moorhen: "Common moorhen
 * (Gallinula chloropus) France.jpg" by Alexis Lours (Wikimedia Commons, CC BY 4.0) - the red of the frontal
 * shield, the yellow of the legs, the slate of the head, the olive of the legs in shade and the brown of the back.
 * (The photograph is named here only: the line shown to the user credits BirdBrewer, "with extra moorhen".)
 *
 * "Coot" is the colours Coot gives the chains of a molecule (`cootChainColours`): not a few colours but a series
 * with no end, so any number of them are Coot's own.
 *
 * The others are BirdBrewer's, "Colour palettes based on BIRDS" (https://github.com/lauriebelch/BirdBrewer, by
 * GitHub user lauriebelch), as published: 15 palettes of four or five colours.
 */

export type ColourPalette = {
    name: string;
    /** "#rrggbb", lower case, in the palette's own order. */
    colours: readonly string[];
    /** The credit shown under a list of presets that has this palette. */
    credit?: string;
    /**
     * For a palette that is a series: its first `count` colours, whatever the count. `paletteColours` then gives
     * these, in the series' own order, and `colours` is only its beginning.
     */
    series?: (count: number) => string[];
};

/** A palette's colours for a use: as many as the use has places for. */
export type ColourPreset = { name: string; colours: string[]; credit?: string };

/** One line for all of them: BirdBrewer's palettes, and the moorhen added to them. */
export const COLOUR_PALETTES_CREDIT = "Bird palettes from github.com/lauriebelch/BirdBrewer (with extra moorhen!)";

/** The base colour of Coot's chain colours (coot::molecule_t's base_colour_for_bonds), before it is lightened. */
const COOT_BASE_COLOUR = [0.43, 0.33, 0.2];
/** How far round the colour wheel Coot goes from one chain to the next, in degrees. */
const COOT_HUE_STEP = 79;

/**
 * The colours Coot gives the chains of a molecule, as its get_colour_rules() has them (libcootapi's
 * coot::molecule_t::fill_default_colour_rules): one colour, its hue turned 79 degrees further for each chain. So
 * there is a colour for any number of chains, the tenth close to the first - and, some dozens of chains on, one
 * that is the same as an earlier one. Coot takes the chains in the order of their names, and starts each molecule
 * further round the wheel than the one before, so the same chain of two molecules is not one colour.
 *
 * Coot works in single precision and cuts the result down to a whole number, so the same is done here, step for
 * step: the colours are Coot's to the last digit (chainColourRule.test.js compares them with Coot's own).
 * @param count - How many colours
 * @param moleculeNumber - Coot's number for the molecule (`molecule.molNo`): 0 for the colours of the first molecule
 * @returns The colours, "#rrggbb", for the first chain, the second...
 */
export const cootChainColours = (count: number, moleculeNumber: number = 0): string[] => {
    const f = Math.fround;
    const base = COOT_BASE_COLOUR.map(c => f(f(c) + 0.2));
    // To hue, saturation and value
    const value = Math.max(...base);
    const range = f(value - Math.min(...base));
    const saturation = f(range / value);
    const [rc, gc, bc] = base.map(c => f(f(value - c) / range));
    const sixth = base[0] === value ? f(bc - gc) : base[1] === value ? f(2 + rc - bc) : f(4 + gc - rc);
    const baseHue = f(sixth / 6 - f(Math.floor(f(sixth / 6))));
    // Every molecule is turned a little more than the one before
    const moleculeTurn = f(f(f(moleculeNumber + 1) * f(0.24)) / 360);
    const colours: string[] = [];
    for (let index = 0; index < count; index++) {
        const place = f(index + 1.2 * moleculeNumber);
        let turn = f(f((place * COOT_HUE_STEP) / 360) + moleculeTurn);
        while (turn > 1) turn = f(turn - 1);
        let hue = baseHue;
        if (turn > 0) {
            hue = f(hue + turn);
            if (hue > 1) hue = f(hue - 1);
        }
        // Back to red, green and blue
        const sector = f(Math.floor(f(hue * 6)));
        const within = f(hue * 6 - sector);
        const p = f(value * (1 - saturation));
        const q = f(value * (1 - saturation * within));
        const t = f(value * (1 - saturation * (1 - within)));
        const rgb = [
            [value, t, p],
            [q, value, p],
            [p, value, t],
            [p, q, value],
            [t, p, value],
            [value, p, q],
            [value, t, p],
        ][sector];
        colours.push(
            `#${rgb
                .map(c =>
                    Math.trunc(f(Math.min(1, Math.max(0, c)) * 255))
                        .toString(16)
                        .padStart(2, "0")
                )
                .join("")}`
        );
    }
    return colours;
};

/** The name of the palette of Coot's chain colours. */
export const COOT_PALETTE_NAME = "Coot";
/** Coot's colours of one turn of the wheel, its most different: the ones after fall between these. */
const COOT_PALETTE_SIZE = 5;

const bird = (name: string, ...colours: string[]): ColourPalette => ({ name, colours, credit: COLOUR_PALETTES_CREDIT });

export const COLOUR_PALETTES: readonly ColourPalette[] = [
    bird("Moorhen", "#d13d42", "#e2c032", "#262a35", "#959144", "#7e6349"),
    { name: COOT_PALETTE_NAME, colours: cootChainColours(COOT_PALETTE_SIZE), series: count => cootChainColours(count) },
    bird("Kingfisher", "#200d06", "#00b1b3", "#a4ffff", "#ffa31a", "#d12300"),
    bird("BlueTit", "#8c96cb", "#40456b", "#c39b3b", "#5e5c4d"),
    bird("ChafFinch", "#638bbf", "#1e2537", "#7e8776", "#e5ad96"),
    bird("GoldFinch", "#621016", "#79512d", "#d9ae30", "#e29a0a"),
    bird("GreatTit", "#131514", "#939554", "#d5ce7d", "#424b5a"),
    bird("HerringGull", "#f29f05", "#d97904", "#8c3503", "#590202"),
    bird("Kestrel", "#38271d", "#8c7c6f", "#d6bf7c", "#bf9278"),
    bird("Mallard", "#232609", "#00534c", "#02733e", "#04bf68"),
    bird("Mandarin", "#bd363c", "#f55981", "#f2984e", "#5f4c7a", "#002675"),
    bird("Parakeet", "#f25252", "#579280", "#c1d90b", "#b4bf60", "#ebeabb"),
    bird("Pheasant", "#400d01", "#bf0426", "#bf73ab", "#f28444"),
    bird("Robin", "#783b0f", "#ae6846", "#f48246", "#f69548"),
    bird("Shoveller", "#102e38", "#456f23", "#8c2703", "#6e8897"),
    bird("Sparrowhawk", "#3f3529", "#a0866b", "#7b4636", "#5872a6"),
    bird("WoodPigeon", "#7f848a", "#93b1b1", "#d0d0b8", "#ffd998", "#f2f2f2"),
];

/** The palette of this name (case ignored). */
export const colourPalette = (name: string): ColourPalette | undefined =>
    COLOUR_PALETTES.find(palette => palette.name.toLowerCase() === name.toLowerCase());

type Lab = [number, number, number];

const toLinear = (c: number) => (c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4);
const fromLinear = (c: number) => (c <= 0.0031308 ? 12.92 * c : 1.055 * c ** (1 / 2.4) - 0.055);

/** "#rrggbb" in OKLab (Ottosson 2020): distances in it are close to the differences the eye sees. */
export const hexToOklab = (hex: string): Lab => {
    const [r, g, b] = [1, 3, 5].map(i => toLinear(parseInt(hex.slice(i, i + 2), 16) / 255));
    const l = Math.cbrt(0.4122214708 * r + 0.5363325363 * g + 0.0514459929 * b);
    const m = Math.cbrt(0.2119034982 * r + 0.6806995451 * g + 0.1073969566 * b);
    const s = Math.cbrt(0.0883024619 * r + 0.2817188376 * g + 0.6299787005 * b);
    return [
        0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s,
        1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s,
        0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s,
    ];
};

export const oklabToHex = ([L, a, b]: Lab): string => {
    const l = (L + 0.3963377774 * a + 0.2158037573 * b) ** 3;
    const m = (L - 0.1055613458 * a - 0.0638541728 * b) ** 3;
    const s = (L - 0.0894841775 * a - 1.291485548 * b) ** 3;
    const rgb = [
        4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s,
        -1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s,
        -0.0041960863 * l - 0.7034186147 * m + 1.707614701 * s,
    ];
    return `#${rgb
        .map(c =>
            Math.round(255 * Math.min(1, Math.max(0, fromLinear(c))))
                .toString(16)
                .padStart(2, "0")
        )
        .join("")}`;
};

/** How different two colours look: 0 the same, 100 black to white. */
export const colourDifference = (a: string, b: string): number => {
    const [A, B] = [hexToOklab(a), hexToOklab(b)];
    return 100 * Math.hypot(A[0] - B[0], A[1] - B[1], A[2] - B[2]);
};

/**
 * `count` colours of a palette, the ones that are easiest to tell apart first: the two colours of the palette
 * that differ most, then each time the colour that differs most from those already taken. So two colours of a
 * palette are its most different pair, and the first colours stay what they were as more are asked for: give
 * the first places to what most needs telling apart.
 *
 * More than the palette has: all of its colours, then colours made between two of them - the palette is put in
 * order of lightness and a colour added halfway between the two neighbours that differ most, again and again.
 *
 * A palette that is a series (Coot's) gives its own first `count` colours instead, in its own order.
 */
export const paletteColours = (palette: ColourPalette, count: number): string[] => {
    if (count <= 0) return [];
    if (palette.series) return palette.series(count);
    const all = [...palette.colours];
    if (all.length === 0) return [];
    // The most different pair first (the earlier one in the palette first)
    let pair: [number, number] = [0, 0];
    let widest = -1;
    for (let i = 0; i < all.length; i++) {
        for (let j = i + 1; j < all.length; j++) {
            const d = colourDifference(all[i], all[j]);
            if (d > widest) [widest, pair] = [d, [i, j]];
        }
    }
    const taken = all.length > 1 ? [all[pair[0]], all[pair[1]]] : [all[0]];
    const left = all.filter((_, i) => all.length === 1 || (i !== pair[0] && i !== pair[1]));
    while (left.length > 0) {
        let best = 0;
        let bestDistance = -1;
        left.forEach((colour, i) => {
            const d = Math.min(...taken.map(other => colourDifference(colour, other)));
            if (d > bestDistance) [bestDistance, best] = [d, i];
        });
        taken.push(...left.splice(best, 1));
    }
    // Colours between the palette's own, in the widest gap of the palette laid out by lightness
    const ramp = [...taken].sort((a, b) => hexToOklab(a)[0] - hexToOklab(b)[0]);
    while (taken.length < count && ramp.length > 1) {
        let at = 0;
        let gap = -1;
        for (let i = 0; i + 1 < ramp.length; i++) {
            const d = colourDifference(ramp[i], ramp[i + 1]);
            if (d > gap) [gap, at] = [d, i];
        }
        const [A, B] = [hexToOklab(ramp[at]), hexToOklab(ramp[at + 1])];
        const between = oklabToHex([(A[0] + B[0]) / 2, (A[1] + B[1]) / 2, (A[2] + B[2]) / 2]);
        ramp.splice(at + 1, 0, between);
        taken.push(between);
    }
    // A palette of one colour has nothing between: that colour again
    while (taken.length < count) taken.push(taken[0]);
    return taken.slice(0, count);
};

/** Every palette as a preset of `count` colours. */
export const colourPalettePresets = (count: number): ColourPreset[] =>
    COLOUR_PALETTES.map(palette => ({ name: palette.name, colours: paletteColours(palette, count), credit: palette.credit }));
