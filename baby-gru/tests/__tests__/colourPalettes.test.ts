/**
 * Colour palettes: the moorhen's own colours, Coot's chain colours and BirdBrewer's 15, and any number of colours
 * from one of them.
 */
import { describe, expect, it } from "@jest/globals";
import {
    COLOUR_PALETTES,
    COLOUR_PALETTES_CREDIT,
    colourDifference,
    colourPalette,
    colourPalettePresets,
    cootChainColours,
    hexToOklab,
    oklabToHex,
    paletteColours,
} from "../../src/utils/colourPalettes";

// BirdBrewer's palettes (R/BirdColours.R at https://github.com/lauriebelch/BirdBrewer), as published.
const BIRDS: Record<string, string[]> = {
    Kingfisher: ["#200D06", "#00B1B3", "#A4FFFF", "#FFA31A", "#D12300"],
    BlueTit: ["#8C96CB", "#40456B", "#C39B3B", "#5E5C4D"],
    ChafFinch: ["#638BBF", "#1E2537", "#7E8776", "#E5AD96"],
    GoldFinch: ["#621016", "#79512D", "#D9AE30", "#E29A0A"],
    GreatTit: ["#131514", "#939554", "#D5CE7D", "#424B5A"],
    HerringGull: ["#F29F05", "#D97904", "#8C3503", "#590202"],
    Kestrel: ["#38271D", "#8C7C6F", "#D6BF7C", "#BF9278"],
    Mallard: ["#232609", "#00534C", "#02733E", "#04BF68"],
    Mandarin: ["#BD363C", "#F55981", "#F2984E", "#5F4C7A", "#002675"],
    Parakeet: ["#F25252", "#579280", "#C1D90B", "#B4BF60", "#EBEABB"],
    Pheasant: ["#400D01", "#BF0426", "#BF73AB", "#F28444"],
    Robin: ["#783B0F", "#AE6846", "#F48246", "#F69548"],
    Shoveller: ["#102E38", "#456F23", "#8C2703", "#6E8897"],
    Sparrowhawk: ["#3F3529", "#A0866B", "#7B4636", "#5872A6"],
    WoodPigeon: ["#7F848A", "#93B1B1", "#D0D0B8", "#FFD998", "#F2F2F2"],
};

const HEX = /^#[0-9a-f]{6}$/;

// What Coot itself gave the 35 chains of 5fjj.pdb read as its first molecule (get_colour_rules, libcootapi built
// from Coot 1.0), and the first chains of molecules read after it. chainColourRule.test.js asks Coot again.
const COOT_FIRST_MOLECULE =
    "#a08766 #6ca066 #6694a0 #8466a0 #a0666f #97a066 #66a081 #6672a0 #a0669a #a07e66 #75a066 #669da0 #7b66a0 #a06678 #a0a066 #66a078 #667ba0 #9d66a0 #a07566 #7ea066 #66a09a #7266a0 #a06681 #a09866 #66a06f #6684a0 #9566a0 #a06c66 #87a066 #66a092 #6a66a0 #a0668a #a08f66 #66a067 #668ca0".split(
        " "
    );
const COOT_LATER_MOLECULES: Record<number, string[]> = {
    1: ["#66a06e", "#6685a0", "#9466a0", "#a06c66", "#88a066", "#66a091", "#6966a0", "#a0668a", "#a08e66"],
    2: ["#6675a0", "#a0669d", "#a07b66", "#78a066", "#66a0a0", "#7866a0", "#a0667b", "#a09d66", "#66a075"],
    3: ["#a0668d", "#a08b66"],
    4: ["#a09b66", "#66a073", "#6681a0", "#9866a0", "#a07066", "#83a066", "#66a095", "#6d66a0", "#a06686"],
    5: ["#66a082", "#6671a0", "#a06699", "#a07f66", "#74a066", "#669ca0", "#7c66a0", "#a06677", "#9fa066"],
    6: ["#6a66a0", "#a06689", "#a08f66", "#66a067", "#668ca0", "#8c66a0", "#a06667", "#8fa066", "#66a089"],
};

describe("the colour palettes", () => {
    it("are the moorhen's colours, Coot's, then BirdBrewer's 15 as published: the birds under one credit", () => {
        expect(COLOUR_PALETTES.map(palette => palette.name)).toEqual(["Moorhen", "Coot", ...Object.keys(BIRDS)]);
        for (const palette of COLOUR_PALETTES) {
            for (const colour of palette.colours) expect(colour).toMatch(HEX);
            expect(new Set(palette.colours).size).toBe(palette.colours.length);
            // Coot's are no bird's: no credit, and a series rather than a few colours
            expect(palette.credit).toBe(palette.name === "Coot" ? undefined : COLOUR_PALETTES_CREDIT);
            expect(typeof palette.series).toBe(palette.name === "Coot" ? "function" : "undefined");
            if (palette.name === "Moorhen" || palette.name === "Coot") continue;
            expect(palette.colours).toEqual(BIRDS[palette.name].map(colour => colour.toLowerCase()));
        }
        // Sampled from a photograph of the bird: shield red, leg yellow, head slate, leg olive, back brown
        const moorhen = COLOUR_PALETTES[0];
        expect(moorhen.colours).toEqual(["#d13d42", "#e2c032", "#262a35", "#959144", "#7e6349"]);
        // The credit shown: BirdBrewer's repository, and the moorhen added - the photograph is not named there
        expect(COLOUR_PALETTES_CREDIT).toBe("Bird palettes from github.com/lauriebelch/BirdBrewer (with extra moorhen!)");
        expect(colourPalette("kingfisher")).toBe(COLOUR_PALETTES[2]);
        expect(colourPalette("coot")).toBe(COLOUR_PALETTES[1]);
        expect(colourPalette("Dodo")).toBeUndefined();
    });

    it("measure colours as the eye does: nothing for the same colour, 100 from black to white", () => {
        expect(colourDifference("#123456", "#123456")).toBe(0);
        expect(colourDifference("#000000", "#ffffff")).toBeCloseTo(100, 1);
        expect(colourDifference("#ff0000", "#00ff00")).toBeCloseTo(colourDifference("#00ff00", "#ff0000"), 10);
        // A red and a slightly different red are closer than a red and a blue
        expect(colourDifference("#d13d42", "#d94a4a")).toBeLessThan(5);
        expect(colourDifference("#d13d42", "#2b4bd1")).toBeGreaterThan(30);
        // OKLab's published values for the primaries
        const close = (lab: number[], expected: number[]) => lab.forEach((value, i) => expect(value).toBeCloseTo(expected[i], 3));
        close(hexToOklab("#ff0000"), [0.62796, 0.22486, 0.12585]);
        close(hexToOklab("#00ff00"), [0.86644, -0.23389, 0.1795]);
        close(hexToOklab("#0000ff"), [0.45201, -0.03246, -0.31153]);
        // To OKLab and back is the colour itself
        for (const palette of COLOUR_PALETTES) for (const colour of palette.colours) expect(oklabToHex(hexToOklab(colour))).toBe(colour);
        expect(hexToOklab("#ffffff")[0]).toBeCloseTo(1, 3);
        expect(hexToOklab("#000000")).toEqual([0, 0, 0]);
    });
});

describe("a number of colours from a palette", () => {
    const smallest = (colours: string[]) => {
        let least = Infinity;
        for (let i = 0; i < colours.length; i++)
            for (let j = i + 1; j < colours.length; j++) least = Math.min(least, colourDifference(colours[i], colours[j]));
        return least;
    };

    // The palettes of a few colours: a series (Coot's) has its own colours however many are asked for
    const FEW = COLOUR_PALETTES.filter(palette => !palette.series);

    it.each(FEW.map(palette => [palette.name, palette] as const))(
        "%s: its own colours, the ones easiest to tell apart first",
        (_name, palette) => {
            const own = palette.colours.length;
            expect(paletteColours(palette, 0)).toEqual([]);
            expect(paletteColours(palette, -1)).toEqual([]);
            // All of them: the palette, in another order
            const all = paletteColours(palette, own);
            expect([...all].sort()).toEqual([...palette.colours].sort());
            // Fewer: the first of the same order, so a place keeps its colour as places are added
            for (let count = 1; count <= own; count++) expect(paletteColours(palette, count)).toEqual(all.slice(0, count));
            // Two: the pair of the palette that differs most
            let widest = 0;
            for (const a of palette.colours) for (const b of palette.colours) widest = Math.max(widest, colourDifference(a, b));
            expect(colourDifference(all[0], all[1])).toBeCloseTo(widest, 10);
            // Each one after is the one left that differs most from those before it
            for (let count = 3; count <= own; count++) {
                const before = all.slice(0, count - 1);
                const nearest = (colour: string) => Math.min(...before.map(other => colourDifference(colour, other)));
                for (const later of all.slice(count)) expect(nearest(all[count - 1])).toBeGreaterThanOrEqual(nearest(later));
            }
        }
    );

    it.each(FEW.map(palette => [palette.name, palette] as const))(
        "%s: more than it has - its own, then colours between them",
        (_name, palette) => {
            const own = palette.colours.length;
            const all = paletteColours(palette, own);
            const lightness = (colour: string) => hexToOklab(colour)[0];
            const [darkest, lightest] = [Math.min(...all.map(lightness)), Math.max(...all.map(lightness))];
            for (const count of [own + 1, own + 2, 8, 12]) {
                const colours = paletteColours(palette, count);
                expect(colours.length).toBe(count);
                expect(colours.slice(0, own)).toEqual(all);
                for (const colour of colours) expect(colour).toMatch(HEX);
                // All different, and the added ones inside the palette's range of lightness
                expect(new Set(colours).size).toBe(count);
                for (const added of colours.slice(own)) {
                    expect(lightness(added)).toBeGreaterThanOrEqual(darkest - 1e-3);
                    expect(lightness(added)).toBeLessThanOrEqual(lightest + 1e-3);
                }
                // And the same ones first as more are asked for
                expect(paletteColours(palette, count + 1).slice(0, count)).toEqual(colours);
            }
            // The first one added is halfway between the two neighbours (by lightness) that differ most
            const ramp = [...all].sort((a, b) => lightness(a) - lightness(b));
            let at = 0;
            for (let i = 1; i + 1 < ramp.length; i++)
                if (colourDifference(ramp[i], ramp[i + 1]) > colourDifference(ramp[at], ramp[at + 1])) at = i;
            const added = paletteColours(palette, own + 1)[own];
            expect(Math.abs(colourDifference(added, ramp[at]) - colourDifference(added, ramp[at + 1]))).toBeLessThan(1.5);
            expect(colourDifference(added, ramp[at]) + colourDifference(added, ramp[at + 1])).toBeLessThan(
                colourDifference(ramp[at], ramp[at + 1]) + 1.5
            );
        }
    );

    it("of the moorhen: leg yellow and head slate, then shield red, leg olive, back brown", () => {
        expect(paletteColours(COLOUR_PALETTES[0], 5)).toEqual(["#e2c032", "#262a35", "#d13d42", "#959144", "#7e6349"]);
        expect(smallest(paletteColours(COLOUR_PALETTES[0], 3))).toBeGreaterThan(30);
    });

    it("of Coot: the colours Coot gives the chains of a molecule, in its order, however many", () => {
        const coot = colourPalette("Coot");
        expect(FEW.length).toBe(COLOUR_PALETTES.length - 1);
        // Coot's own, to the digit - for its first molecule, and for the ones after, which it starts elsewhere
        expect(cootChainColours(35)).toEqual(COOT_FIRST_MOLECULE);
        expect(cootChainColours(35, 0)).toEqual(COOT_FIRST_MOLECULE);
        for (const [moleculeNumber, colours] of Object.entries(COOT_LATER_MOLECULES)) {
            expect(cootChainColours(colours.length, Number(moleculeNumber))).toEqual(colours);
        }
        expect(cootChainColours(0)).toEqual([]);
        expect(cootChainColours(-2)).toEqual([]);
        // The palette is the first molecule's, in Coot's order (not its most different first), for any number
        for (const count of [1, 2, 4, 9, 10, 35]) expect(paletteColours(coot, count)).toEqual(COOT_FIRST_MOLECULE.slice(0, count));
        expect(paletteColours(coot, 0)).toEqual([]);
        expect(paletteColours(coot, -1)).toEqual([]);
        // What it has as its few colours: one turn of the wheel. The sixth falls between two of them, and the
        // tenth is nearly the first again
        expect(coot.colours).toEqual(COOT_FIRST_MOLECULE.slice(0, 5));
        expect(smallest([...coot.colours])).toBeGreaterThan(8.5);
        expect(smallest(COOT_FIRST_MOLECULE.slice(0, 6))).toBeLessThan(6);
        expect(colourDifference(COOT_FIRST_MOLECULE[9], COOT_FIRST_MOLECULE[0])).toBeLessThan(3);
        // One colour turned round the wheel: as strong and as light each time. Chains 41 apart are a degree apart
        // on the wheel, which a colour of three bytes may not show: the 69th chain is the first with a colour had before
        const hundred = cootChainColours(100);
        expect(new Set(hundred.slice(0, 68)).size).toBe(68);
        expect(hundred[68]).toBe(hundred[27]);
        for (const colour of hundred) {
            const channels = [1, 3, 5].map(i => parseInt(colour.slice(i, i + 2), 16));
            expect(Math.max(...channels)).toBe(0xa0);
            expect(Math.min(...channels)).toBe(0x66);
        }
        // The same series when a palette is made with one
        expect(paletteColours({ name: "Made", colours: ["#000000"], series: count => Array(count).fill("#abcdef") }, 3)).toEqual([
            "#abcdef",
            "#abcdef",
            "#abcdef",
        ]);
    });

    it("of a palette of one colour, or none", () => {
        expect(paletteColours({ name: "One", colours: ["#123456"], credit: "" }, 3)).toEqual(["#123456", "#123456", "#123456"]);
        expect(paletteColours({ name: "None", colours: [], credit: "" }, 3)).toEqual([]);
    });

    it("every palette as a preset of as many colours as asked for", () => {
        for (const count of [1, 2, 3, 5, 7]) {
            const presets = colourPalettePresets(count);
            expect(presets.map(preset => preset.name)).toEqual(COLOUR_PALETTES.map(palette => palette.name));
            presets.forEach((preset, index) => {
                expect(preset.colours).toEqual(paletteColours(COLOUR_PALETTES[index], count));
                expect(preset.credit).toBe(COLOUR_PALETTES[index].credit);
            });
        }
    });
});
