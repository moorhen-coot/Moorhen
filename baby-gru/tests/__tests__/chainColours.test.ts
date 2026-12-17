/**
 * Colour by chain (utils/chainColours.ts): the chains and colours of a rule that gives every chain of a molecule a
 * colour of its own, the rule's data, and the rule itself.
 */
import { describe, expect, it } from "@jest/globals";
import { ColourRule } from "../../src/utils/MoorhenColourRule";
import {
    CHAIN_COLOURS_RULE_LABEL,
    chainColourData,
    chainColourInData,
    chainColourLabel,
    chainColourPresets,
    chainColourRule,
    chainColoursFromPalette,
    chainColoursOfData,
    chainColoursOfSelection,
    chainGroupsBySequence,
    chainPaletteColours,
    defaultChainColourRules,
    distinctChainNames,
    hasChainsTogether,
    isChainNameSelectable,
    moleculeChainColours,
    regroupedChainColours,
    withChainColours,
} from "../../src/utils/chainColours";
import { COLOUR_PALETTES, colourPalette, colourPalettePresets, cootChainColours, paletteColours } from "../../src/utils/colourPalettes";
import { colourAtomsByRules } from "../../src/utils/colourRuleAtoms";

const moleculeOf = (chains: string[], sequences: object[] = [], ligands: object[] = []) =>
    ({ molNo: 0, commandCentre: null, getChainNames: () => chains, sequences, ligands }) as never;
/** A chain's polymer sequence as a molecule holds it: one-letter codes, numbered from `first`. */
const polymer = (chain: string, letters: string, type = 1, first = 1) => ({
    chain,
    type,
    sequence: Array.from(letters, (resCode, index) => ({ resCode, resNum: first + index, cid: `//${chain}/${first + index}/` })),
});
/**
 * A copy of a chain as it was built: the stretches of `letters` given (first and last residue, counted from 1), each
 * residue keeping its number in the whole - moved on by `offset`.
 */
const built = (chain: string, letters: string, stretches: [number, number][], offset = 0, type = 1) => ({
    chain,
    type,
    sequence: stretches.flatMap(([from, to]) =>
        Array.from(letters.slice(from - 1, to), (resCode, index) => ({ resCode, resNum: from + index + offset, cid: "" }))
    ),
});
const ligand = (chainName: string, resName: string, modelName = "1") => ({ chainName, resName, modelName });
const singly = (chains: string[]) => chains.map(chain => [chain]);
const UBIQUITIN = "MQIFVKTLTGKTITLEVEPSDTIENVKAKIQDKEGIPPDQQRLIFAGKQLEDGRTLSDYNIQKESTLHLVLRLRGG";
const LYSOZYME =
    "KVFGRCELAAAMKRHGLDNYRGYSLGNWVCAAKFESNFNTQATNRNTDGSTDYGILQINSRWWCNDGRTPGSRNLCNIPCSALLSSDITASVNCAKKIVSDGNGMNAWVAWRNRCKGTDVQAWIRGCRL";
const palette = (name: string) => colourPalette(name)!;

describe("the chains to colour", () => {
    it("are a molecule's chain names, each once, in the order met, without the nameless", () => {
        // Two models of A and B, then a C in the second only; a chain with no name, which no selection names
        expect(distinctChainNames(["A", "B", "A", "B", "C"])).toEqual(["A", "B", "C"]);
        expect(distinctChainNames(["B", "A", "", " ", "AAA", "a"])).toEqual(["B", "A", "AAA", "a"]);
        // Nor one a list of chains in a selection could not hold
        expect(distinctChainNames(["A,B", "A/B", "*", "!A", "A B", "A1", "A-1", "A_1"])).toEqual(["A1", "A-1", "A_1"]);
        expect(distinctChainNames([])).toEqual([]);
    });
});

describe("a chain colours rule's data", () => {
    it("is a chain and its colour each, and is read back as it was written", () => {
        const chainColours = [
            { chains: ["A"], colour: "#d13d42" },
            { chains: ["BBB"], colour: "#E2C032" },
            { chains: ["c"], colour: "#262a3580" },
        ];
        expect(chainColourData(chainColours)).toBe("//A^#d13d42|//BBB^#E2C032|//c^#262a3580");
        expect(chainColoursOfData("//A^#d13d42|//BBB^#E2C032|//c^#262a3580")).toEqual(chainColours);
        // Chains that share a colour are one entry
        const shared = [
            { chains: ["A", "C", "E1"], colour: "#d13d42" },
            { chains: ["B"], colour: "#e2c032" },
        ];
        expect(chainColourData(shared)).toBe("//A,C,E1^#d13d42|//B^#e2c032");
        expect(chainColoursOfData("//A,C,E1^#d13d42|//B^#e2c032")).toEqual(shared);
        expect(chainColourData([])).toBe("");
        expect(chainColoursOfData("")).toEqual([]);
    });

    it.each([
        [{ chains: [""], colour: "#ffffff" }],
        [{ chains: [" "], colour: "#ffffff" }],
        [{ chains: ["A/1"], colour: "#ffffff" }],
        [{ chains: ["A|B"], colour: "#ffffff" }],
        [{ chains: ["A^"], colour: "#ffffff" }],
        [{ chains: ["A,B"], colour: "#ffffff" }],
        [{ chains: ["A", ""], colour: "#ffffff" }],
        [{ chains: [], colour: "#ffffff" }],
        [{ chains: ["*"], colour: "#ffffff" }],
        [{ chains: ["!A"], colour: "#ffffff" }],
        [{ chains: ["A"], colour: "red" }],
        [{ chains: ["A"], colour: "#fff" }],
        [{ chains: ["A"], colour: "#gggggg" }],
        [{ chains: ["A"], colour: "ffffff" }],
    ])("is not written for what is not chains and a colour: %j", chainColour => {
        expect(() => chainColourData([{ chains: ["B"], colour: "#000000" }, chainColour])).toThrow();
    });

    it.each([
        "/1/A/2-7^#ffffff",
        "//A",
        "//A^",
        "//^#ffffff",
        "A^#ffffff",
        "//A^#fff",
        "//A^#ffffff|//B",
        "//A/^#ffffff",
        "//A^#ffffff^#000000x",
        "/1A^#ffffff",
        "ABC^#ffffff",
        "//A,^#ffffff",
        "//,A^#ffffff",
        "//A,,B^#ffffff",
        "//*^#ffffff",
    ])("is not read as chains where it is another rule's: %s", data => {
        expect(() => chainColoursOfData(data)).toThrow();
    });
});

describe("a palette's colours for the chains", () => {
    it.each([1, 2, 3, 5, 6, 12, 35])("are its colours for that many (%i), in the chains' order", count => {
        const chains = Array.from({ length: count }, (_, index) => `C${index}`);
        for (const one of COLOUR_PALETTES) {
            const chainColours = chainColoursFromPalette(singly(chains), one);
            expect(chainColours.map(({ chains: own }) => own)).toEqual(singly(chains));
            expect(chainColours.map(({ colour }) => colour)).toEqual(paletteColours(one, count));
            // By name, however it is written
            expect(chainColoursFromPalette(singly(chains), one.name.toUpperCase())).toEqual(chainColours);
        }
    });

    it("are the moorhen's when no palette is named, and nothing for no chains", () => {
        expect(chainColoursFromPalette([["A"], ["B"]])).toEqual(chainColoursFromPalette([["A"], ["B"]], "Moorhen"));
        expect(chainColoursFromPalette([["A"], ["B"]])).not.toEqual(chainColoursFromPalette([["A"], ["B"]], "Kingfisher"));
        expect(chainColoursFromPalette([], "Kingfisher")).toEqual([]);
    });

    it("are not made up for a palette there is not", () => {
        expect(() => chainColoursFromPalette([["A"]], "Dodo")).toThrow(/Dodo/);
    });

    it("are a colour a group of chains: as many colours as groups, the groups' chains kept together", () => {
        const groups = [["A", "C", "D"], ["B"], ["E", "F"]];
        const chainColours = chainColoursFromPalette(groups, "Kingfisher");
        expect(chainColours.map(({ chains }) => chains)).toEqual(groups);
        expect(chainColours.map(({ colour }) => colour)).toEqual(paletteColours(palette("Kingfisher"), 3));
        // Copies: the caller's lists are not the rule's
        expect(chainColours[0].chains).not.toBe(groups[0]);
    });

    it("are for a molecule's chains, each once: a colour each unless chains of one sequence are to share", () => {
        const molecule = moleculeOf(
            ["A", "B", "C", "A", "B", "C"],
            [polymer("A", UBIQUITIN), polymer("B", LYSOZYME), polymer("C", UBIQUITIN)]
        );
        expect(moleculeChainColours(molecule, "Mallard")).toEqual(chainColoursFromPalette([["A"], ["B"], ["C"]], "Mallard"));
        expect(moleculeChainColours(molecule, "Mallard", false)).toEqual(chainColoursFromPalette([["A"], ["B"], ["C"]], "Mallard"));
        expect(moleculeChainColours(molecule, "Mallard", true)).toEqual(chainColoursFromPalette([["A", "C"], ["B"]], "Mallard"));
        // A molecule that has not read its ligands yet
        expect(moleculeChainColours({ getChainNames: () => ["A", "B"], sequences: [], ligands: null }, "Mallard", true)).toEqual(
            chainColoursFromPalette([["A", "B"]], "Mallard")
        );
    });

    it("are, of Coot's, the ones Coot gives that molecule: each molecule's start somewhere else on the wheel", () => {
        const coot = palette("Coot");
        // The first molecule's are the palette's; the others' are not, in any place
        expect(chainPaletteColours(coot, 6)).toEqual(paletteColours(coot, 6));
        expect(chainPaletteColours(coot, 6, 0)).toEqual(cootChainColours(6, 0));
        for (const moleculeNumber of [1, 2, 7]) {
            const colours = chainPaletteColours(coot, 6, moleculeNumber);
            expect(colours).toEqual(cootChainColours(6, moleculeNumber));
            colours.forEach((colour, index) => expect(colour).not.toBe(paletteColours(coot, 6)[index]));
        }
        // No other palette's depend on the molecule
        for (const one of COLOUR_PALETTES.filter(other => other !== coot)) {
            expect(chainPaletteColours(one, 6, 3)).toEqual(paletteColours(one, 6));
        }
        // For groups of chains, and for a molecule's chains: its number is taken from it
        expect(chainColoursFromPalette([["A", "C"], ["B"]], "Coot", 2)).toEqual([
            { chains: ["A", "C"], colour: cootChainColours(2, 2)[0] },
            { chains: ["B"], colour: cootChainColours(2, 2)[1] },
        ]);
        expect(chainColoursFromPalette([["A"], ["B"]], "Coot").map(({ colour }) => colour)).toEqual(cootChainColours(2, 0));
        const third = { molNo: 3, getChainNames: () => ["A", "B", "C"] };
        expect(moleculeChainColours(third, "Coot").map(({ colour }) => colour)).toEqual(cootChainColours(3, 3));
        expect(moleculeChainColours(third, "Kingfisher")).toEqual(chainColoursFromPalette([["A"], ["B"], ["C"]], "Kingfisher"));
        // A molecule Coot has no number for yet: the first molecule's
        expect(moleculeChainColours({ molNo: null, getChainNames: () => ["A", "B"] }, "Coot").map(({ colour }) => colour)).toEqual(
            cootChainColours(2, 0)
        );
        expect(chainColourRule({ ...third, commandCentre: null } as never, "Coot").multiColourData).toBe(
            chainColourData(chainColoursFromPalette([["A"], ["B"], ["C"]], "Coot", 3))
        );
    });

    it("are every palette's as presets, Coot's being that molecule's", () => {
        for (const count of [1, 4, 12]) {
            expect(chainColourPresets(count)).toEqual(colourPalettePresets(count));
            expect(chainColourPresets(count, 0)).toEqual(colourPalettePresets(count));
            const presets = chainColourPresets(count, 5);
            expect(presets.map(preset => preset.name)).toEqual(COLOUR_PALETTES.map(one => one.name));
            presets.forEach((preset, index) => {
                const one = COLOUR_PALETTES[index];
                expect(preset.colours).toEqual(one.name === "Coot" ? cootChainColours(count, 5) : paletteColours(one, count));
                expect(preset.credit).toBe(one.credit);
            });
            expect(presets.find(preset => preset.name === "Coot").colours).not.toEqual(paletteColours(palette("Coot"), count));
        }
    });

    it("are shown short where chains share one", () => {
        expect(chainColourLabel(["A"])).toBe("A");
        expect(chainColourLabel(["AAAA"])).toBe("AAAA");
        expect(chainColourLabel(["A", "B"])).toBe("A,B");
        expect(chainColourLabel(["AA", "B"])).toBe("AA,B");
        expect(chainColourLabel(["A", "B", "C"])).toBe("A+2");
        expect(chainColourLabel(["AA", "BB"])).toBe("AA+1");
        expect(chainColourLabel(["LONGNAME"])).toBe("LONGNAME");
    });
});

describe("the rules a molecule starts with", () => {
    const molecule = moleculeOf(["A", "B"]);
    const numbered = (molNo: number) => ({ molNo, commandCentre: null, getChainNames: () => [] }) as never;
    const plain = (rules: ColourRule[]) => rules.map(rule => [rule.ruleType, rule.cid, rule.color, rule.label, rule.multiColourData]);

    it("are one rule for its chains: each in the colour Coot gives it, the chains by name as Coot takes them", () => {
        // As a structure has them: a chain in more than one stretch, in the file's order
        const rules = defaultChainColourRules(molecule, ["B", "a", "A", "B", "A"]);
        const [first, second, third] = cootChainColours(3, 0);
        expect(plain(rules)).toEqual([["chains", "/*/*/*/*", "#ffffff", "Chains", `//A^${first}|//B^${second}|//a^${third}`]]);
        // Coot's own colours for its first molecule (see colourPalettes.test.ts)
        expect([first, second, third]).toEqual(["#a08766", "#6ca066", "#6694a0"]);
        const [rule] = rules;
        expect(rule).toBeInstanceOf(ColourRule);
        expect(rule.isMultiColourRule).toBe(true);
        expect(rule.applyColourToNonCarbonAtoms).toBe(false);
        expect(rule.parentMolecule).toBe(molecule);
        // Capitals before small letters, digits before both; a longer name after the name it starts with
        const names = ["b", "AA", "B", "1", "a", "A", "10", "2"];
        expect(chainColoursOfData(defaultChainColourRules(molecule, names)[0].multiColourData).map(({ chains }) => chains[0])).toEqual([
            "1",
            "10",
            "2",
            "A",
            "AA",
            "B",
            "a",
            "b",
        ]);
        // One chain: still the one rule
        expect(plain(defaultChainColourRules(molecule, ["A"]))).toEqual([["chains", "/*/*/*/*", "#ffffff", "Chains", `//A^${first}`]]);
    });

    it("are in the colours of the molecule's number, and of Coot's first molecule for one without", () => {
        for (const molNo of [1, 2, 7]) {
            const [a, b] = cootChainColours(2, molNo);
            expect(defaultChainColourRules(numbered(molNo), ["A", "B"])[0].multiColourData).toBe(`//A^${a}|//B^${b}`);
            expect(a).not.toBe(cootChainColours(2, 0)[0]);
        }
        const [a, b] = cootChainColours(2, 0);
        expect(defaultChainColourRules(numbered(null as never), ["A", "B"])[0].multiColourData).toBe(`//A^${a}|//B^${b}`);
    });

    it("are none for a molecule with no chain", () => {
        expect(defaultChainColourRules(molecule, [])).toEqual([]);
    });

    it("leave a chain the one rule cannot hold a rule of its own, first - and its place among Coot's colours", () => {
        // A chain with no name, one with a space: by name they come before the letters, and take the first colours
        const rules = defaultChainColourRules(molecule, ["A", "", "B", "a b", " "]);
        const colours = cootChainColours(5, 0);
        expect(plain(rules)).toEqual([
            ["chain", "//", colours[0], "//", ""],
            ["chain", "// ", colours[1], "// ", ""],
            ["chain", "//a b", colours[4], "//a b", ""],
            ["chains", "/*/*/*/*", "#ffffff", "Chains", `//A^${colours[2]}|//B^${colours[3]}`],
        ]);
        for (const rule of rules.slice(0, 3)) {
            expect(rule.isMultiColourRule).toBe(false);
            expect(rule.parentMolecule).toBe(molecule);
        }
        // Nothing but such chains: no rule for all chains
        expect(plain(defaultChainColourRules(molecule, [""]))).toEqual([["chain", "//", colours[0], "//", ""]]);
    });

    it("say which names a rule can hold", () => {
        for (const name of ["A", "AAA", "a1", "A-1", "A_b", "1"]) expect(isChainNameSelectable(name)).toBe(true);
        for (const name of ["", " ", "a b", "A,B", "A/B", "*", "A|B", "A^B", "(A)", "!A"]) expect(isChainNameSelectable(name)).toBe(false);
    });
});

describe("chains added to a rule", () => {
    const data = "//A,C^#111111|//B^#222222";

    it("come after those it has, each in its colour", () => {
        expect(withChainColours(data, [{ chain: "D", colour: "#444444" }])).toBe(`${data}|//D^#444444`);
        expect(
            withChainColours(data, [
                { chain: "D", colour: "#444444" },
                { chain: "E", colour: "#555555" },
            ])
        ).toBe(`${data}|//D^#444444|//E^#555555`);
        expect(withChainColours(data, [])).toBe(data);
    });

    it("are not added where the rule has them: alone or with others, or twice among those added", () => {
        expect(withChainColours(data, [{ chain: "B", colour: "#444444" }])).toBe(data);
        expect(withChainColours(data, [{ chain: "C", colour: "#444444" }])).toBe(data);
        expect(
            withChainColours(data, [
                { chain: "D", colour: "#444444" },
                { chain: "A", colour: "#555555" },
                { chain: "D", colour: "#666666" },
            ])
        ).toBe(`${data}|//D^#444444`);
    });

    it("are refused as any chain or colour a rule cannot hold is", () => {
        expect(() => withChainColours(data, [{ chain: "a b", colour: "#444444" }])).toThrow();
        expect(() => withChainColours(data, [{ chain: "D", colour: "red" }])).toThrow();
        expect(() => withChainColours("//A/1-5^#111111", [{ chain: "D", colour: "#444444" }])).toThrow();
    });

    it("and the colour a chain has in a rule: its own, or the one it shares; none if the rule has not the chain", () => {
        expect(chainColourInData(data, "A")).toBe("#111111");
        expect(chainColourInData(data, "C")).toBe("#111111");
        expect(chainColourInData(data, "B")).toBe("#222222");
        expect(chainColourInData(data, "D")).toBeUndefined();
        expect(chainColourInData(data, "")).toBeUndefined();
        // The first entry that has it
        expect(chainColourInData("//A^#111111|//A,B^#222222", "A")).toBe("#111111");
    });
});

describe("the colours a rule gives a selection", () => {
    const data = "//A,C^#111111|//B^#222222|//D^#111111|//E^#555555";

    it("are those of the chain it names, whatever it takes of the chain", () => {
        expect(chainColoursOfSelection(data, "//B")).toEqual(["#222222"]);
        expect(chainColoursOfSelection(data, "//C")).toEqual(["#111111"]);
        expect(chainColoursOfSelection(data, "/1/E/10-20")).toEqual(["#555555"]);
        expect(chainColoursOfSelection(data, "/1/B/301(ATP)/*[!H]")).toEqual(["#222222"]);
        expect(chainColoursOfSelection(data, "//B/*/*:*")).toEqual(["#222222"]);
    });

    it("are those of every chain it names, in the rule's order, a colour once", () => {
        expect(chainColoursOfSelection(data, "//E,B")).toEqual(["#222222", "#555555"]);
        expect(chainColoursOfSelection(data, "/1/E/301(ATP)||/1/A/302(ATP)")).toEqual(["#111111", "#555555"]);
        expect(chainColoursOfSelection(data, " //B || //E ")).toEqual(["#222222", "#555555"]);
        // A and D have one colour, and C shares A's
        expect(chainColoursOfSelection(data, "//A,C,D")).toEqual(["#111111"]);
        expect(chainColoursOfSelection(data, "//A||//D/5")).toEqual(["#111111"]);
    });

    it("are all the rule's for a selection of any chain, or one not written from the model down", () => {
        const all = ["#111111", "#222222", "#555555"];
        for (const cid of [
            "/*/*/*/*",
            "/*/*/*/*:*",
            "//*//:*",
            "//",
            "/",
            "",
            "//*/(ATP)",
            "//B||/*/*/*/*",
            "B/10",
            "B/10/CA",
            "//B||B/10",
        ]) {
            expect(chainColoursOfSelection(data, cid)).toEqual(all);
        }
    });

    it("are none where the rule has none of its chains", () => {
        expect(chainColoursOfSelection(data, "//X")).toEqual([]);
        expect(chainColoursOfSelection(data, "//X,Y/5")).toEqual([]);
        expect(chainColoursOfSelection(data, "//X||//B")).toEqual(["#222222"]);
        // A chain is its whole name
        expect(chainColoursOfSelection("//AA^#111111|//B^#222222", "//A")).toEqual([]);
    });
});

describe("a rule's chains put together another way", () => {
    // A and B are one protein, C and D another
    const sequences = [polymer("A", UBIQUITIN), polymer("B", UBIQUITIN), polymer("C", LYSOZYME), polymer("D", LYSOZYME)];
    const molecule = (molNo = 0) => ({ molNo, sequences, ligands: [] });
    const of = (name: string, count: number, molNo = 0) => chainPaletteColours(palette(name), count, molNo);

    it("with a palette in use: the chains of one sequence share a colour of that palette, and each has its own again after", () => {
        const [m1, m2, m3, m4] = of("Mandarin", 4);
        const apart = chainColoursFromPalette(singly(["A", "B", "C", "D"]), "Mandarin");
        expect(hasChainsTogether(apart)).toBe(false);
        const together = regroupedChainColours(apart, molecule(), true);
        // The palette's two colours for two: not the colours the groups' first chains had (C's was the third)
        expect(together).toEqual([
            { chains: ["A", "B"], colour: of("Mandarin", 2)[0] },
            { chains: ["C", "D"], colour: of("Mandarin", 2)[1] },
        ]);
        expect(together[1].colour).not.toBe(m3);
        expect(hasChainsTogether(together)).toBe(true);
        // And back: every chain its own colour of the palette's four
        expect(regroupedChainColours(together, molecule(), false)).toEqual([
            { chains: ["A"], colour: m1 },
            { chains: ["B"], colour: m2 },
            { chains: ["C"], colour: m3 },
            { chains: ["D"], colour: m4 },
        ]);
        expect(new Set([m1, m2, m3, m4]).size).toBe(4);
    });

    it("with Coot's colours: Coot's for that molecule still, and the rule the molecule started with comes back", () => {
        const [c1, c2, c3, c4] = cootChainColours(4, 3);
        const start = [
            { chains: ["A"], colour: c1 },
            { chains: ["B"], colour: c2 },
            { chains: ["C"], colour: c3 },
            { chains: ["D"], colour: c4 },
        ];
        const together = regroupedChainColours(start, molecule(3), true);
        expect(together).toEqual([
            { chains: ["A", "B"], colour: cootChainColours(2, 3)[0] },
            { chains: ["C", "D"], colour: cootChainColours(2, 3)[1] },
        ]);
        expect(together[1].colour).not.toBe(c3);
        expect(regroupedChainColours(together, molecule(3), false)).toEqual(start);
        // Coot's colours of another molecule are not this one's palette: they are kept, as colours chosen by hand are
        expect(regroupedChainColours(start, molecule(0), true).map(({ colour }) => colour)).toEqual([c1, c3]);
    });

    it("with colours chosen by hand: chains put together take the first one's, and taken apart each keeps the one they shared", () => {
        const byHand = [
            { chains: ["A"], colour: "#111111" },
            { chains: ["B"], colour: "#222222" },
            { chains: ["C"], colour: "#333333" },
            { chains: ["D"], colour: "#444444" },
        ];
        const together = regroupedChainColours(byHand, molecule(), true);
        expect(together).toEqual([
            { chains: ["A", "B"], colour: "#111111" },
            { chains: ["C", "D"], colour: "#333333" },
        ]);
        expect(regroupedChainColours(together, molecule(), false)).toEqual([
            { chains: ["A"], colour: "#111111" },
            { chains: ["B"], colour: "#111111" },
            { chains: ["C"], colour: "#333333" },
            { chains: ["D"], colour: "#333333" },
        ]);
        // One colour of a palette changed is colours chosen by hand: none is taken from the palette again
        const m3 = of("Mandarin", 4)[2];
        const changed = chainColoursFromPalette(singly(["A", "B", "C", "D"]), "Mandarin").map((entry, index) =>
            index === 0 ? { ...entry, colour: "#abcdef" } : entry
        );
        expect(regroupedChainColours(changed, molecule(), true).map(({ colour }) => colour)).toEqual(["#abcdef", m3]);
        // A palette is in use whatever the case its colours are written in
        const shouted = chainColoursFromPalette(singly(["A", "B", "C", "D"]), "Mandarin").map(entry => ({
            ...entry,
            colour: entry.colour.toUpperCase(),
        }));
        expect(regroupedChainColours(shouted, molecule(), true).map(({ colour }) => colour)).toEqual(of("Mandarin", 2));
    });

    it("takes the chains in Coot's order whatever the rule's: the first of a group is the first by name", () => {
        const backwards = [
            { chains: ["D"], colour: "#444444" },
            { chains: ["C"], colour: "#333333" },
            { chains: ["B"], colour: "#222222" },
            { chains: ["A"], colour: "#111111" },
        ];
        expect(regroupedChainColours(backwards, molecule(), true)).toEqual([
            { chains: ["A", "B"], colour: "#111111" },
            { chains: ["C", "D"], colour: "#333333" },
        ]);
        expect(regroupedChainColours(backwards, molecule(), false).map(({ chains }) => chains)).toEqual(singly(["A", "B", "C", "D"]));
    });

    it("is of the rule's chains: one the molecule has and the rule has not is not added, one only the rule has stays", () => {
        const rule = [
            { chains: ["A"], colour: "#111111" },
            { chains: ["B"], colour: "#222222" },
            { chains: ["X"], colour: "#999999" },
        ];
        expect(regroupedChainColours(rule, molecule(), true)).toEqual([
            { chains: ["A", "B"], colour: "#111111" },
            { chains: ["X"], colour: "#999999" },
        ]);
        // Chains together is some of them together, not all
        expect(hasChainsTogether(regroupedChainColours(rule, molecule(), true))).toBe(true);
        expect(hasChainsTogether(rule)).toBe(false);
        // A chain the rule names twice has the colour it is drawn in, the later one
        const twice = [...rule, { chains: ["A"], colour: "#555555" }];
        expect(regroupedChainColours(twice, molecule(), false)).toEqual([
            { chains: ["A"], colour: "#555555" },
            { chains: ["B"], colour: "#222222" },
            { chains: ["X"], colour: "#999999" },
        ]);
    });

    it("puts chains of the same ligands together, and nothing where no two chains are alike", () => {
        const sugars = {
            molNo: 0,
            sequences: [polymer("A", UBIQUITIN)],
            ligands: [ligand("B", "NAG"), ligand("B", "NAG"), ligand("C", "NAG"), ligand("C", "NAG"), ligand("D", "MAN")],
        };
        const apart = singly(["A", "B", "C", "D"]).map((chains, index) => ({ chains, colour: `#00000${index}` }));
        expect(regroupedChainColours(apart, sugars, true).map(({ chains }) => chains)).toEqual([["A"], ["B", "C"], ["D"]]);
        const unlike = { molNo: 0, sequences: [polymer("A", UBIQUITIN), polymer("B", LYSOZYME)], ligands: [] };
        const two = apart.slice(0, 2);
        expect(regroupedChainColours(two, unlike, true)).toEqual(two);
        expect(hasChainsTogether(regroupedChainColours(two, unlike, true))).toBe(false);
        // A molecule with neither sequences nor ligands known, and a rule of no chains
        expect(regroupedChainColours([], { molNo: 0 }, true)).toEqual([]);
    });
});

describe("chains of the same sequence", () => {
    it("are together, in the order of their first chain, and their chains in their own order", () => {
        const sequences = [
            polymer("A", UBIQUITIN),
            polymer("B", LYSOZYME),
            polymer("C", UBIQUITIN),
            polymer("D", LYSOZYME),
            // The same residues as B and D, in the opposite order
            polymer("E", Array.from(LYSOZYME).reverse().join("")),
        ];
        expect(chainGroupsBySequence(["A", "B", "C", "D", "E"], sequences)).toEqual([["A", "C"], ["B", "D"], ["E"]]);
        expect(chainGroupsBySequence(["D", "C", "B", "A"], sequences)).toEqual([
            ["D", "B"],
            ["C", "A"],
        ]);
        expect(chainGroupsBySequence([], sequences)).toEqual([]);
    });

    it("are the same whatever their numbering, and with ends and loops that were not built", () => {
        const sequences = [
            polymer("A", UBIQUITIN),
            // Numbered a thousand on
            polymer("B", UBIQUITIN, 1, 1001),
            // No first three residues, no last two
            built("C", UBIQUITIN, [[4, 74]]),
            // A loop of eight missing
            built("D", UBIQUITIN, [
                [1, 30],
                [39, 76],
            ]),
        ];
        expect(sequences[2].sequence[0].resNum).toBe(4);
        expect(sequences[3].sequence.map(residue => residue.resNum).slice(29, 31)).toEqual([30, 39]);
        expect(chainGroupsBySequence(["A", "B", "C", "D"], sequences)).toEqual([["A", "B", "C", "D"]]);
        // Whichever comes first
        expect(chainGroupsBySequence(["C", "D", "A", "B"], sequences)).toEqual([["C", "D", "A", "B"]]);
        expect(chainGroupsBySequence(["D", "B", "C"], sequences)).toEqual([["D", "B", "C"]]);
    });

    it("are the same where a copy is numbered straight through its missing loop: its residues are all in the complete one, in order", () => {
        // By their numbers the two agree only up to the loop, or only after it
        const sequences = [polymer("A", UBIQUITIN), polymer("B", UBIQUITIN.slice(0, 30) + UBIQUITIN.slice(38))];
        expect(sequences[1].sequence.map(residue => residue.resNum).slice(29, 31)).toEqual([30, 31]);
        expect(chainGroupsBySequence(["A", "B"], sequences)).toEqual([["A", "B"]]);
        expect(chainGroupsBySequence(["B", "A"], sequences)).toEqual([["B", "A"]]);
    });

    it("are found numbered apart though the shorter copy starts with residues the longer has not, or with a gap", () => {
        // Numbered 500 on, with twenty residues at its start that the other has not: how far apart they are numbered
        // is found from further along
        const startMissing = [built("A", LYSOZYME, [[1, 100]], 500), built("B", LYSOZYME, [[21, 129]])];
        expect(chainGroupsBySequence(["A", "B"], startMissing)).toEqual([["A", "B"]]);
        // And with a gap in its first residues, from the first that are numbered in a row
        const gapAtStart = [
            built(
                "A",
                LYSOZYME,
                [
                    [1, 3],
                    [10, 24],
                ],
                500
            ),
            built("B", LYSOZYME, [[2, 30]]),
        ];
        expect(gapAtStart[0].sequence.length).toBe(18);
        expect(chainGroupsBySequence(["A", "B"], gapAtStart)).toEqual([["A", "B"]]);
        // Not for being numbered apart alone: other residues at those numbers are another sequence
        const other = [built("A", LYSOZYME, [[1, 100]], 500), built("B", Array.from(LYSOZYME).reverse().join(""), [[21, 129]])];
        expect(chainGroupsBySequence(["A", "B"], other)).toEqual([["A"], ["B"]]);
    });

    it("are compared with the longest chain of a group, and join the first group they match", () => {
        // Two halves that share too little to be one sequence, and the whole, which is both
        const sequences = [
            built("P", LYSOZYME, [[1, 70]]),
            built("Q", LYSOZYME, [[60, 129]]),
            polymer("A", LYSOZYME),
            built("R", LYSOZYME, [[62, 129]]),
        ];
        expect(chainGroupsBySequence(["P", "Q"], sequences)).toEqual([["P"], ["Q"]]);
        // The whole joins the first; the second half that comes after it is then compared with the whole
        expect(chainGroupsBySequence(["P", "Q", "A"], sequences)).toEqual([["P", "A"], ["Q"]]);
        expect(chainGroupsBySequence(["Q", "P", "A"], sequences)).toEqual([["Q", "A"], ["P"]]);
        expect(chainGroupsBySequence(["P", "A", "Q", "R"], sequences)).toEqual([["P", "A", "Q", "R"]]);
        expect(chainGroupsBySequence(["P", "R"], sequences)).toEqual([["P"], ["R"]]);
    });

    it("are the same when each copy lacks what the other has, by their residue numbers", () => {
        // No complete copy: one without its ends, one without a loop, one without another loop and numbered 2000 on
        const sequences = [
            built("A", LYSOZYME, [[4, 125]]),
            built("B", LYSOZYME, [
                [1, 44],
                [53, 129],
            ]),
            built(
                "C",
                LYSOZYME,
                [
                    [1, 99],
                    [104, 129],
                ],
                2000
            ),
            // Numbered on, and without the residues the search for the numbering would start from
            built("D", LYSOZYME, [[9, 129]], 500),
        ];
        expect(sequences[2].sequence[0].resNum).toBe(2001);
        expect(chainGroupsBySequence(["A", "B", "C", "D"], sequences)).toEqual([["A", "B", "C", "D"]]);
        expect(chainGroupsBySequence(["C", "B", "D", "A"], sequences)).toEqual([["C", "B", "D", "A"]]);
        // A copy with residues modelled differently is still a copy while they are no more than one in twenty of the
        // places it shares: with B (1-44, 53-129), E (4-125) shares 114 places, so five may differ and six may not
        const changedAt = (places: number[]) =>
            built("E", Array.from(LYSOZYME, (letter, index) => (places.includes(index + 1) ? "X" : letter)).join(""), [[4, 125]]);
        expect(chainGroupsBySequence(["B", "E"], [...sequences, changedAt([70])])).toEqual([["B", "E"]]);
        expect(chainGroupsBySequence(["B", "E"], [...sequences, changedAt([10, 30, 70, 90, 110])])).toEqual([["B", "E"]]);
        expect(chainGroupsBySequence(["B", "E"], [...sequences, changedAt([10, 30, 70, 90, 110, 120])])).toEqual([["B"], ["E"]]);
        // Changes where the other chain has no residue are not seen
        expect(chainGroupsBySequence(["B", "E"], [...sequences, changedAt([10, 30, 70, 90, 110, 46, 47, 48, 49, 50])])).toEqual([
            ["B", "E"],
        ]);
        // The same residues at the same numbers in too few places: half the shorter chain is the least
        const overlapping = (from: number) => [built("F", LYSOZYME, [[1, 60]]), built("G", LYSOZYME, [[from, 100]])];
        expect(chainGroupsBySequence(["F", "G"], overlapping(31))).toEqual([["F", "G"]]);
        expect(chainGroupsBySequence(["F", "G"], overlapping(32))).toEqual([["F"], ["G"]]);
        // Residues that share a number (insertion codes) are told apart by their order
        const inserted = (chain: string, letters: string, from: number, to: number) => ({
            chain,
            type: 1,
            sequence: Array.from(letters, (resCode, index) => ({
                resCode,
                resNum: index < 3 ? 1 + index : index < 6 ? 4 : index - 1,
                cid: "",
            })).slice(from, to),
        });
        const withInsertions = [
            // Without its last two residues, without its first, and that one with two of the residues numbered 4 swapped
            inserted("P", "ACDEFGHIKLMN", 0, 10),
            inserted("Q", "ACDEFGHIKLMN", 1, 12),
            inserted("R", "ACDFEGHIKLMN", 1, 12),
        ];
        expect(withInsertions[0].sequence.map(residue => residue.resNum)).toEqual([1, 2, 3, 4, 4, 4, 5, 6, 7, 8]);
        expect(chainGroupsBySequence(["P", "Q", "R"], withInsertions)).toEqual([["P", "Q"], ["R"]]);
    });

    it("are two sequences for more than a few differing residues, another kind of polymer, or less than half the length", () => {
        // 76 residues: three may differ (one in twenty, rounded down), four may not
        const mutant = (places: number[]) => Array.from(UBIQUITIN, (letter, index) => (places.includes(index + 1) ? "X" : letter)).join("");
        expect(chainGroupsBySequence(["A", "B"], [polymer("A", UBIQUITIN), polymer("B", mutant([48]))])).toEqual([["A", "B"]]);
        expect(chainGroupsBySequence(["A", "B"], [polymer("A", UBIQUITIN), polymer("B", mutant([6, 27, 48]))])).toEqual([["A", "B"]]);
        expect(chainGroupsBySequence(["A", "B"], [polymer("A", UBIQUITIN), polymer("B", mutant([6, 27, 48, 63]))])).toEqual([["A"], ["B"]]);
        // A short chain has no residue to spare: one in nineteen is more than one in twenty
        expect(chainGroupsBySequence(["A", "B"], [polymer("A", UBIQUITIN.slice(0, 19)), polymer("B", mutant([6]).slice(0, 19))])).toEqual([
            ["A"],
            ["B"],
        ]);
        expect(chainGroupsBySequence(["A", "B"], [polymer("A", UBIQUITIN.slice(0, 20)), polymer("B", mutant([6]).slice(0, 20))])).toEqual([
            ["A", "B"],
        ]);
        // The same letters as protein and as nucleic acid
        expect(chainGroupsBySequence(["A", "B"], [polymer("A", "GATTACAGATTACA", 1), polymer("B", "GATTACAGATTACA", 3)])).toEqual([
            ["A"],
            ["B"],
        ]);
        expect(chainGroupsBySequence(["A", "B"], [polymer("A", "GATTACAGATTACA", 3), polymer("B", "GATTACAGATTACA", 3)])).toEqual([
            ["A", "B"],
        ]);
        // Half of it is the same sequence; less is not, though every residue of it is found in order
        const half = UBIQUITIN.slice(0, UBIQUITIN.length / 2);
        expect(chainGroupsBySequence(["A", "B"], [polymer("A", UBIQUITIN), polymer("B", half)])).toEqual([["A", "B"]]);
        expect(chainGroupsBySequence(["A", "B"], [polymer("A", UBIQUITIN), polymer("B", half.slice(1))])).toEqual([["A"], ["B"]]);
        // A peptide whose residues are all along the chain, far apart
        expect(chainGroupsBySequence(["A", "B"], [polymer("A", UBIQUITIN), polymer("B", "MVTEG")])).toEqual([["A"], ["B"]]);
        // The same residues in another order
        expect(chainGroupsBySequence(["A", "B"], [polymer("A", "ACDEFGHIK"), polymer("B", "ACDEFGHKI")])).toEqual([["A"], ["B"]]);
    });

    it("are, for chains with no polymer, those with the same residues in the same order", () => {
        const ligands = [
            ligand("E", "NAG"),
            ligand("E", "NAG"),
            ligand("E", "BMA"),
            ligand("F", "NAG"),
            ligand("G", "NAG"),
            ligand("G", "NAG"),
            ligand("G", "BMA"),
            ligand("H", "NAG"),
            ligand("H", "BMA"),
            ligand("H", "NAG"),
            ligand("I", "NAG"),
            // The polymer chain's own ligand is not its sequence
            ligand("A", "NAG"),
        ];
        const sequences = [polymer("A", UBIQUITIN)];
        expect(chainGroupsBySequence(["A", "E", "F", "G", "H", "I", "W", "X"], sequences, ligands)).toEqual([
            ["A"],
            ["E", "G"],
            ["F", "I"],
            ["H"],
            // Nothing but water in either
            ["W", "X"],
        ]);
        // A second model's copies of a chain's ligands are not more of them
        const twoModels = [ligand("E", "NAG"), ligand("E", "NAG", "2"), ligand("F", "NAG")];
        expect(chainGroupsBySequence(["E", "F"], [], twoModels)).toEqual([["E", "F"]]);
        // A chain listed with no residues in its sequence is not a polymer
        expect(chainGroupsBySequence(["E", "F"], [polymer("E", "")], twoModels)).toEqual([["E", "F"]]);
    });
});

describe("the chain colours rule", () => {
    it("colours every chain of the molecule with a palette", () => {
        const molecule = moleculeOf(["A", "B", "C", "A"]);
        const rule = chainColourRule(molecule, "Kingfisher");
        expect(rule).toBeInstanceOf(ColourRule);
        expect(rule.ruleType).toBe("chains");
        expect(rule.propertyType).toBe("chains");
        expect(rule.isMultiColourRule).toBe(true);
        expect(rule.label).toBe(CHAIN_COLOURS_RULE_LABEL);
        expect(rule.label).toBe("Chains");
        expect(rule.parentMolecule).toBe(molecule);
        const colours = paletteColours(palette("Kingfisher"), 3);
        expect(rule.multiColourData).toBe(`//A^${colours[0]}|//B^${colours[1]}|//C^${colours[2]}`);
        // The moorhen's colours when no palette is named; a palette itself is taken too
        expect(chainColourRule(molecule).multiColourData).toBe(chainColourData(chainColoursFromPalette([["A"], ["B"], ["C"]], "Moorhen")));
        expect(chainColourRule(molecule, palette("Robin")).multiColourData).toBe(
            chainColourData(chainColoursFromPalette([["A"], ["B"], ["C"]], "Robin"))
        );
        expect(() => chainColourRule(molecule, "Dodo")).toThrow();
    });

    it("gives the chains of one sequence one colour when asked to", () => {
        const molecule = moleculeOf(
            ["A", "B", "C", "D"],
            [polymer("A", UBIQUITIN), polymer("B", LYSOZYME), polymer("C", UBIQUITIN)],
            [ligand("D", "NAG")]
        );
        const [first, second, third] = paletteColours(palette("Kingfisher"), 3);
        expect(chainColourRule(molecule, "Kingfisher", { sameSequenceSameColour: true }).multiColourData).toBe(
            `//A,C^${first}|//B^${second}|//D^${third}`
        );
        // Not unless asked
        expect(chainColourRule(molecule, "Kingfisher", { sameSequenceSameColour: false }).multiColourData).toBe(
            chainColourRule(molecule, "Kingfisher").multiColourData
        );
        expect(chainColourRule(molecule, "Kingfisher").multiColourData.split("|").length).toBe(4);
    });

    it("takes the colours given for the chains as they are", () => {
        const rule = chainColourRule(moleculeOf(["A", "B", "C"]), [
            { chains: ["B"], colour: "#112233" },
            { chains: ["A", "C"], colour: "#445566" },
        ]);
        expect(rule.multiColourData).toBe("//B^#112233|//A,C^#445566");
    });

    it("is the same rule after a session: its type, its name, its chains and their colours", () => {
        const molecule = moleculeOf(["A", "B"]);
        const rule = chainColourRule(molecule, "Mandarin");
        const saved = JSON.parse(JSON.stringify(rule.objectify()));
        expect(saved).toMatchObject({ ruleType: "chains", isMultiColourRule: true, label: "Chains", args: [rule.multiColourData] });
        const restored = ColourRule.initFromDataObject(saved, null, molecule);
        expect(restored.ruleType).toBe("chains");
        expect(restored.propertyType).toBe("chains");
        expect(restored.label).toBe("Chains");
        expect(restored.multiColourData).toBe(rule.multiColourData);
        expect(chainColoursOfData(restored.multiColourData)).toEqual(chainColoursFromPalette([["A"], ["B"]], "Mandarin"));
    });

    it("gives Coot and Moorhen's own colouring each chain as a selection with its colour", async () => {
        const rule = chainColourRule(moleculeOf(["A", "B", "D"]), [
            { chains: ["A", "D"], colour: "#ff0000" },
            { chains: ["B"], colour: "#0000ff" },
        ]);
        expect(rule.getCootColourRuleArgs()).toEqual(["//A,D^#ff0000|//B^#0000ff"]);
        const rules = rule.getUserDefinedColours();
        expect(rules).toEqual([
            { cid: "//A,D", rgba: [1, 0, 0, 1], applyColourToNonCarbonAtoms: false },
            { cid: "//B", rgba: [0, 0, 1, 1], applyColourToNonCarbonAtoms: false },
        ]);
        // Moorhen's own matcher (ribbons, smooth surfaces): every atom in its chain's colour, whichever model it is in,
        // and a chain the rule does not have left as it was
        const atom = (model: string, chain: string, resNo: number) => ({
            mol_name: model,
            chain_id: chain,
            res_no: `${resNo}`,
            res_name: "ALA",
            name: "CA",
            element: "C",
            alt_loc: "",
            serial: 0,
        });
        const atoms = [atom("1", "A", 1), atom("1", "B", 1), atom("1", "D", 2), atom("2", "A", 1), atom("2", "B", 7), atom("1", "C", 1)];
        const asked: string[] = [];
        const colours = await colourAtomsByRules(atoms as never, rules, async cid => {
            asked.push(cid);
            return [];
        });
        const colourOf = (index: number) => Array.from(colours.slice(4 * index, 4 * index + 3));
        expect([0, 2, 3].map(colourOf)).toEqual(Array(3).fill([1, 0, 0]));
        expect([1, 4].map(colourOf)).toEqual(Array(2).fill([0, 0, 1]));
        expect(colourOf(5)).not.toEqual([1, 0, 0]);
        expect(colourOf(5)).not.toEqual([0, 0, 1]);
        expect(asked).toEqual([]);
    });
});
