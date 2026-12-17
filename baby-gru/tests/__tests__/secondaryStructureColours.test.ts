/**
 * Colour by secondary structure: the colours of each class of residue and their presets, the colour rule entries
 * that paint a record with them, and the rule that keeps itself up to date with its molecule.
 *
 * The entries are selections (CIDs) written for three readers - MMDB in Coot, gemmi, and the ribbons' own matcher.
 * Here they are painted through the ribbons' matcher (cidMatcher.ts), which reads them as the other two do, and
 * every residue must come out in the colour of its class: that is the test of the selections, insertion codes,
 * chain breaks and models included.
 */
import { describe, expect, it, jest } from "@jest/globals";
import * as fs from "fs";
import * as path from "path";
import * as protobuf from "protobufjs";
import { ColourRule } from "../../src/utils/MoorhenColourRule";
import { COLOUR_PALETTES_CREDIT, colourDifference, colourPalette } from "../../src/utils/colourPalettes";
import { cidMatchesResidue, parseCid } from "../../src/utils/ribbons/cidMatcher";
import { BackboneAtomInfo } from "../../src/utils/secondaryStructure/backbone";
import { SecondaryStructure, secondaryStructureFromAtoms } from "../../src/utils/secondaryStructure/secondaryStructure";
import {
    SECONDARY_STRUCTURE_COLOUR_CLASSES,
    SECONDARY_STRUCTURE_COLOUR_PRESETS,
    SecondaryStructureColours,
    defaultSecondaryStructureColours,
    secondaryStructureColourClassOf,
    secondaryStructureColourList,
    secondaryStructureColourPresetOf,
    secondaryStructureColourRules,
    secondaryStructureColoursFrom,
    secondaryStructureColoursKey,
    secondaryStructureColoursOfList,
} from "../../src/utils/secondaryStructure/secondaryStructureColours";
import { secondaryStructureOfAtoms } from "../../src/utils/secondaryStructure/secondaryStructureOfAtoms";
import { getMultiColourRuleArgs } from "../../src/utils/utils";

type Position = [number, number, number] | null;
type Fixture = { residues: [string, string, string][]; coordinates: Record<"N" | "CA" | "C" | "O", Position[]> };

const FIXTURES = ["1ubq", "1mbn", "1cag", "1ten", "3nir", "1ema", "1ppb", "2beg", "5a3h", "4dfr", "1igt", "1igt_A", "1yge"];
const fixture = (id: string): Fixture =>
    JSON.parse(fs.readFileSync(path.join(__dirname, "fixtures", "secondaryStructure", `${id}.json`), "utf8")) as Fixture;

/** A fixture's atoms as Moorhen lists a molecule's. */
const atomsOf = (f: Fixture, model = "1", shift = 0): BackboneAtomInfo[] => {
    const atoms: BackboneAtomInfo[] = [];
    f.residues.forEach(([chain, resNo, resName], i) => {
        for (const name of ["N", "CA", "C", "O"] as const) {
            const p = f.coordinates[name][i];
            if (p)
                atoms.push({
                    x: p[0] + shift,
                    y: p[1],
                    z: p[2],
                    name,
                    element: name[0],
                    mol_name: model,
                    chain_id: chain,
                    res_no: resNo,
                    res_name: resName,
                });
        }
    });
    return atoms;
};

type Residue = { model: string; chain: string; seqNum: number; insCode: string };

/** The colour the entries give a residue: the last entry that selects it, as every reader of them has it. */
const painter = (entries: string) => {
    const rules = entries.split("|").map(entry => {
        const [cid, colour] = entry.split("^");
        const parsed = parseCid(cid);
        if (!parsed) throw new Error(`The ribbons' matcher cannot read ${cid}`);
        return { parsed, colour };
    });
    return (r: Residue): string | null => {
        let colour: string | null = null;
        for (const rule of rules) {
            if (cidMatchesResidue(rule.parsed, { ...r, resName: "ALA", atomName: "CA", element: "C", altLoc: "" })) colour = rule.colour;
        }
        return colour;
    };
};

const COLOURS: SecondaryStructureColours = {
    alphaHelix: "#aa0000",
    strand: "#0000bb",
    helix310: "#cc6600",
    piHelix: "#dd00dd",
    other: "#eeeeee",
};

/** Every residue of the record is painted the colour of its class. */
const expectPainted = (ss: SecondaryStructure, entries: string, colours = COLOURS) => {
    const paint = painter(entries);
    const wrong: string[] = [];
    ss.backbone.residues.forEach((r, i) => {
        const expected = colours[secondaryStructureColourClassOf(ss.codes[i])];
        const got = paint(r);
        if (got !== expected) wrong.push(`${r.model}/${r.chain}/${r.resNo} ${ss.codes[i]}: ${got}, not ${expected}`);
    });
    expect(wrong).toEqual([]);
};

describe("the colours of secondary structure", () => {
    it("has a colour for alpha helix, strand, 3-10 helix, pi helix and everything else", () => {
        expect(SECONDARY_STRUCTURE_COLOUR_CLASSES.map(c => c.key)).toEqual(["alphaHelix", "strand", "helix310", "piHelix", "other"]);
        expect(SECONDARY_STRUCTURE_COLOUR_CLASSES.map(c => c.label)).toEqual(["α-helix", "β-strand", "3-10 helix", "π-helix", "Other"]);
        expect([..."HEGIBTSP-"].map(secondaryStructureColourClassOf)).toEqual([
            "alphaHelix",
            "strand",
            "helix310",
            "piHelix",
            "other",
            "other",
            "other",
            "other",
            "other",
        ]);
    });

    it("defaults to the moorhen's own colours: shield red helices, leg yellow strands, the rest head slate", () => {
        const colours = defaultSecondaryStructureColours();
        expect(colours).toEqual({ alphaHelix: "#d13d42", strand: "#e2c032", helix310: "#7e6349", piHelix: "#959144", other: "#262a35" });
        // A copy each time: changing one does not change the default
        colours.alphaHelix = "#000000";
        expect(defaultSecondaryStructureColours().alphaHelix).toBe("#d13d42");
        expect(SECONDARY_STRUCTURE_COLOUR_PRESETS[0].name).toBe("Moorhen");
        expect(SECONDARY_STRUCTURE_COLOUR_PRESETS[0].colours.alphaHelix).toBe("#d13d42");
    });

    it("has presets: palettes by name, every colour of each in use, helix, strand and other well apart", () => {
        const names = SECONDARY_STRUCTURE_COLOUR_PRESETS.map(p => p.name);
        expect(names).toEqual([
            "Moorhen",
            "Kingfisher",
            "Mandarin",
            "Parakeet",
            "Pheasant",
            "BlueTit",
            "ChafFinch",
            "GreatTit",
            "Shoveller",
            "Kestrel",
        ]);
        for (const { name, colours, credit } of SECONDARY_STRUCTURE_COLOUR_PRESETS) {
            // As the app writes colours, and as they are saved
            expect(secondaryStructureColoursFrom(colours)).toEqual(colours);
            expect(Object.keys(colours).sort()).toEqual(SECONDARY_STRUCTURE_COLOUR_CLASSES.map(c => c.key).sort());
            // The palette of that name, all of it and nothing else, with its credit
            const palette = colourPalette(name)!;
            expect([...new Set(Object.values(colours))].sort()).toEqual([...palette.colours].sort());
            expect(credit).toBe(palette.credit);
            expect(credit).toBe(COLOUR_PALETTES_CREDIT);
            // Helix, strand and other are told apart at a glance in every preset (the six palettes left out have
            // no three colours this far apart); a palette of four has one colour for 3-10 and pi
            const apart = Math.min(
                colourDifference(colours.alphaHelix, colours.strand),
                colourDifference(colours.alphaHelix, colours.other),
                colourDifference(colours.strand, colours.other)
            );
            expect(apart).toBeGreaterThan(19);
            expect(colours.helix310 === colours.piHelix).toBe(palette.colours.length === 4);
        }
        // No two presets are the same
        expect(new Set(SECONDARY_STRUCTURE_COLOUR_PRESETS.map(p => secondaryStructureColoursKey(p.colours))).size).toBe(names.length);
    });

    it("goes to a list in the classes' order and back", () => {
        expect(secondaryStructureColourList(COLOURS)).toEqual(["#aa0000", "#0000bb", "#cc6600", "#dd00dd", "#eeeeee"]);
        expect(secondaryStructureColoursOfList(["#aa0000", "#0000bb", "#cc6600", "#dd00dd", "#eeeeee"])).toEqual(COLOURS);
        for (const preset of SECONDARY_STRUCTURE_COLOUR_PRESETS) {
            expect(secondaryStructureColoursOfList(secondaryStructureColourList(preset.colours))).toEqual(preset.colours);
        }
        // What is not a colour, or not there, is the default's
        expect(secondaryStructureColoursOfList(["#AA0000", "red"])).toEqual({
            ...defaultSecondaryStructureColours(),
            alphaHelix: "#aa0000",
        });
    });

    it("knows a preset by its colours", () => {
        for (const preset of SECONDARY_STRUCTURE_COLOUR_PRESETS)
            expect(secondaryStructureColourPresetOf({ ...preset.colours })?.name).toBe(preset.name);
        expect(secondaryStructureColourPresetOf(defaultSecondaryStructureColours())?.name).toBe("Moorhen");
        expect(secondaryStructureColourPresetOf({ ...defaultSecondaryStructureColours(), piHelix: "#123456" })).toBeNull();
    });

    it("reads colours from anything, class by class: a colour where there is one, the default's otherwise", () => {
        const defaults = defaultSecondaryStructureColours();
        expect(secondaryStructureColoursFrom(undefined)).toEqual(defaults);
        expect(secondaryStructureColoursFrom(null)).toEqual(defaults);
        expect(secondaryStructureColoursFrom("#ff0000")).toEqual(defaults);
        // A session saved before a class existed, or with protobuf's "" for a colour never set
        expect(secondaryStructureColoursFrom({ alphaHelix: "#112233", strand: "", piHelix: undefined })).toEqual({
            ...defaults,
            alphaHelix: "#112233",
        });
        expect(secondaryStructureColoursFrom({ alphaHelix: " #AABBCC ", other: "#AABBCC80" })).toEqual({
            ...defaults,
            alphaHelix: "#aabbcc",
            other: "#aabbcc80",
        });
        for (const bad of ["red", "#abc", "#12345", "#1234567", "112233", "#gggggg", 0x112233, null, {}]) {
            expect(secondaryStructureColoursFrom({ strand: bad }).strand).toBe(defaults.strand);
        }
        // Nothing else comes through
        expect(Object.keys(secondaryStructureColoursFrom({ ...COLOURS, turn: "#000000" })).sort()).toEqual(Object.keys(defaults).sort());
        expect(secondaryStructureColoursKey(COLOURS)).toBe("#aa0000,#0000bb,#cc6600,#dd00dd,#eeeeee");
    });
});

describe("the colour rule entries of a record", () => {
    it("paint ubiquitin: everything in the other colour, then each helix and strand over it", () => {
        const ss = secondaryStructureFromAtoms(atomsOf(fixture("1ubq")));
        expect(ss.codes).toBe("-EEEEEETTS-EEEEE--TTSBHHHHHHHHHHHH---GGGEEEEETTEEPPTTSBTGGGTPPTT-EEEEEE--S--");
        expect(secondaryStructureColourRules(ss, COLOURS)).toBe(
            [
                "/*/*/*/*^#eeeeee",
                "/1/A/2-7^#0000bb",
                "/1/A/12-16^#0000bb",
                "/1/A/23-34^#aa0000",
                "/1/A/38-40^#cc6600",
                "/1/A/41-45^#0000bb",
                "/1/A/48-49^#0000bb",
                "/1/A/57-59^#cc6600",
                "/1/A/66-71^#0000bb",
            ].join("|")
        );
    });

    it.each(FIXTURES)("paint every residue of %s in the colour of its class", id => {
        const ss = secondaryStructureFromAtoms(atomsOf(fixture(id)));
        const entries = secondaryStructureColourRules(ss, COLOURS);
        expectPainted(ss, entries);
        // One entry for everything, then nothing in the other colour: only helices and strands
        expect(entries.split("|")[0]).toBe("/*/*/*/*^#eeeeee");
        expect(
            entries
                .split("|")
                .slice(1)
                .filter(entry => entry.endsWith("^#eeeeee"))
        ).toEqual([]);
        // Few entries: a range for each stretch, not an entry for each residue
        const coloured = [...ss.codes].filter(code => secondaryStructureColourClassOf(code) !== "other").length;
        if (coloured > 20) expect(entries.split("|").length).toBeLessThan(coloured / 2);
    });

    it("paint what is not protein, and residues the record leaves out, in the other colour", () => {
        const ss = secondaryStructureFromAtoms(atomsOf(fixture("1ubq")));
        const paint = painter(secondaryStructureColourRules(ss, COLOURS));
        expect(paint({ model: "1", chain: "A", seqNum: 25, insCode: "" })).toBe("#aa0000");
        // A water, a ligand in another chain, another model
        expect(paint({ model: "1", chain: "A", seqNum: 301, insCode: "" })).toBe("#eeeeee");
        expect(paint({ model: "1", chain: "W", seqNum: 25, insCode: "" })).toBe("#eeeeee");
        expect(paint({ model: "2", chain: "A", seqNum: 25, insCode: "" })).toBe("#eeeeee");
    });

    it("tell a residue from the ones with its number and an insertion code", () => {
        // Thrombin's heavy chain: 60, 60A ... 60I; 1igt has 52, 52A and 82, 82A, 82B, 82C
        for (const id of ["1ppb", "1igt"]) {
            const ss = secondaryStructureFromAtoms(atomsOf(fixture(id)));
            expect(ss.backbone.residues.filter(r => r.insCode).length).toBeGreaterThan(5);
            const entries = secondaryStructureColourRules(ss, COLOURS);
            expectPainted(ss, entries);
        }
        const ss = secondaryStructureFromAtoms(atomsOf(fixture("1ppb")));
        const entries = secondaryStructureColourRules(ss, COLOURS).split("|");
        // A stretch that starts or ends on an insertion code says so: "14.C-14.G", not "14-14"
        const withCodes = entries.filter(entry => /\/\d+\.[A-Z]/.test(entry));
        expect(withCodes.length).toBeGreaterThan(0);
        for (const entry of withCodes) expect(parseCid(entry.split("^")[0])).not.toBeNull();
    });

    it("do not run across a chain break, so nothing numbered in the gap is painted", () => {
        // The helix of myoglobin from 4, with residue 10 taken out: two stretches, and a 10 that is not protein
        // (a ligand given the number) stays in the other colour.
        const f = fixture("1mbn");
        const whole = secondaryStructureFromAtoms(atomsOf(f));
        expect(whole.codes.slice(3, 17)).toBe("HHHHHHHHHHHHHH");
        const atoms = atomsOf(f).filter(a => a.res_no !== "10");
        const ss = secondaryStructureFromAtoms(atoms);
        const entries = secondaryStructureColourRules(ss, COLOURS);
        expectPainted(ss, entries);
        const paint = painter(entries);
        const nine = ss.backbone.residues.findIndex(r => r.seqNum === 9);
        const eleven = ss.backbone.residues.findIndex(r => r.seqNum === 11);
        expect(eleven).toBe(nine + 1);
        // Helix on both sides of the gap still (a helix of myoglobin survives the loss of one residue's bonds)
        expect([ss.codes[nine - 1], ss.codes[eleven + 2]]).toEqual(["H", "H"]);
        expect(paint({ model: "1", chain: "A", seqNum: 10, insCode: "" })).toBe("#eeeeee");
        for (const entry of entries.split("|").slice(1)) {
            const range = parseCid(entry.split("^")[0])!.range!;
            expect(range.lo <= 10 && range.hi >= 10).toBe(false);
        }
    });

    it("stop at every break in the chain, down to a residue on its own", () => {
        // Ubiquitin's record with its helix 23-34 cut after 26 and on both sides of 30 (as if the peptide bonds
        // there were not made): each piece has its own entry, 30 alone.
        const whole = secondaryStructureFromAtoms(atomsOf(fixture("1ubq")));
        const at = (number: number) => whole.backbone.residues.findIndex(r => r.seqNum === number);
        const linked = whole.backbone.linked.slice();
        for (const number of [26, 29, 30]) {
            expect(linked[at(number)]).toBeTruthy();
            linked[at(number)] = 0;
        }
        const cut = { ...whole, backbone: { ...whole.backbone, linked } } as SecondaryStructure;
        const entries = secondaryStructureColourRules(cut, COLOURS).split("|");
        expect(entries.filter(entry => entry.endsWith("^#aa0000"))).toEqual([
            "/1/A/23-26^#aa0000",
            "/1/A/27-29^#aa0000",
            "/1/A/30^#aa0000",
            "/1/A/31-34^#aa0000",
        ]);
        expectPainted(cut, entries.join("|"));
        // The other stretches are as they were
        expect(entries.filter(entry => !entry.endsWith("^#aa0000"))).toEqual(
            secondaryStructureColourRules(whole, COLOURS)
                .split("|")
                .filter(entry => !entry.endsWith("^#aa0000"))
        );
    });

    it("give each residue its own entry in a chain whose numbers do not go up", () => {
        // Ubiquitin numbered backwards: 76 down to 1
        const f = fixture("1ubq");
        const count = f.residues.length;
        const backwards: Fixture = { ...f, residues: f.residues.map(([chain, , name], i) => [chain, `${count - i}`, name]) };
        const ss = secondaryStructureFromAtoms(atomsOf(backwards));
        expect(ss.backbone.residues[0].seqNum).toBe(76);
        expect(ss.codes).toBe(secondaryStructureFromAtoms(atomsOf(f)).codes);
        const entries = secondaryStructureColourRules(ss, COLOURS);
        expectPainted(ss, entries);
        expect(
            entries
                .split("|")
                .slice(1)
                .every(entry => !entry.split("^")[0].includes("-"))
        ).toBe(true);
        // One chain numbered so does not stop the others having ranges
        const second = atomsOf(f, "1", 100).map(a => ({ ...a, chain_id: "B" }));
        const both = secondaryStructureFromAtoms([...atomsOf(backwards), ...second]);
        const bothEntries = secondaryStructureColourRules(both, COLOURS);
        expectPainted(both, bothEntries);
        expect(bothEntries.split("|")).toContain("/1/B/23-34^#aa0000");
        expect(bothEntries.split("|")).toContain("/1/A/54^#aa0000");
    });

    it("keep ranges wherever a range holds only its own stretch, in a chain numbered out of order somewhere", () => {
        // Ubiquitin with residue 60 numbered 30, a number inside the helix 23-34: "23-34" would paint it too, so
        // that helix goes residue by residue; the other stretches, which no stray number falls in, keep their ranges.
        const f = fixture("1ubq");
        const stray: Fixture = {
            ...f,
            residues: f.residues.map(([chain, number, name]) => [chain, number === "60" ? "30" : number, name]),
        };
        const ss = secondaryStructureFromAtoms(atomsOf(stray));
        expect(ss.codes).toBe(secondaryStructureFromAtoms(atomsOf(f)).codes);
        const entries = secondaryStructureColourRules(ss, COLOURS).split("|");
        expect(entries.filter(entry => entry.endsWith("^#aa0000"))).toEqual(
            [23, 24, 25, 26, 27, 28, 29, 30, 31, 32, 33, 34].map(n => `/1/A/${n}^#aa0000`)
        );
        expect(entries).toContain("/1/A/2-7^#0000bb");
        expect(entries).toContain("/1/A/66-71^#0000bb");
        // The second 30 is in a turn: it is the one thing here the entries cannot tell from its namesake
        const second = ss.backbone.residues.findIndex((r, i) => r.seqNum === 30 && i > 40);
        expect(secondaryStructureColourClassOf(ss.codes[second])).toBe("other");

        // Thrombin: 1H down to 1A before 1 in the light chain, 221A before 221 and an inhibitor numbered 1 to 3
        // after 247 in the heavy chain. None of that is inside a helix or a strand: a range for every stretch.
        const thrombin = secondaryStructureFromAtoms(atomsOf(fixture("1ppb")));
        const thrombinEntries = secondaryStructureColourRules(thrombin, COLOURS).split("|");
        expectPainted(thrombin, thrombinEntries.join("|"));
        expect(thrombinEntries.length).toBe(25);
        expect(thrombinEntries.slice(1).every(entry => entry.split("^")[0].includes("-"))).toBe(true);
        expect(thrombinEntries).toContain("/1/L/14.D-14.I^#aa0000");
        expect(thrombinEntries).toContain("/1/H/60-60.A^#0000bb");
        expect(thrombinEntries).toContain("/1/H/126-129.C^#aa0000");
    });

    it("paint each model from its own secondary structure", () => {
        // Model 2 is model 1 with its first helix residues gone: its strands are painted, that helix is not
        const f = fixture("1ubq");
        const second = atomsOf(f, "2", 200).filter(a => Number(a.res_no) < 23 || Number(a.res_no) > 34);
        const ss = secondaryStructureFromAtoms([...atomsOf(f), ...second]);
        const entries = secondaryStructureColourRules(ss, COLOURS);
        expectPainted(ss, entries);
        expect(entries.split("|")).toContain("/1/A/23-34^#aa0000");
        expect(entries.split("|")).toContain("/2/A/2-7^#0000bb");
        expect(entries.split("|").some(entry => entry.startsWith("/2/A/") && entry.endsWith("^#aa0000"))).toBe(false);
    });

    it("are in the colours given", () => {
        const ss = secondaryStructureFromAtoms(atomsOf(fixture("5a3h")));
        const kingfisher = SECONDARY_STRUCTURE_COLOUR_PRESETS.find(p => p.name === "Kingfisher")!.colours;
        const entries = secondaryStructureColourRules(ss, kingfisher);
        expectPainted(ss, entries, kingfisher);
        // 5a3h has every class: each colour of the set is used
        expect(new Set(entries.split("|").map(entry => entry.split("^")[1]))).toEqual(new Set(Object.values(kingfisher)));
    });
});

describe("a molecule's secondary structure record", () => {
    it("is worked out once for an atom list, for each priority of alpha and pi helices", () => {
        const atoms = atomsOf(fixture("1mbn"));
        const record = secondaryStructureOfAtoms(atoms);
        expect(secondaryStructureOfAtoms(atoms)).toBe(record);
        expect(secondaryStructureOfAtoms(atoms, true)).toBe(record);
        expect(record.codes).toBe(secondaryStructureFromAtoms(atoms).codes);
        expect(record.codes).toContain("I");
        const alphaFirst = secondaryStructureOfAtoms(atoms, false);
        expect(alphaFirst).not.toBe(record);
        expect(alphaFirst.codes).toBe(secondaryStructureFromAtoms(atoms, { piOverAlpha: false }).codes);
        expect(secondaryStructureOfAtoms(atoms, false)).toBe(alphaFirst);
        // Another atom list (the molecule changed): another record
        expect(secondaryStructureOfAtoms([...atoms])).not.toBe(record);
    });
});

/** As much of a molecule as a colour rule asks of it. */
const moleculeOf = (atoms: BackboneAtomInfo[]) => {
    const molecule = { molNo: 0, atoms, gemmiAtomsForCid: jest.fn(async (_cid: string) => molecule.atoms) };
    return molecule;
};
type AnyMolecule = Parameters<ColourRule["setParentMolecule"]>[0];

const secondaryStructureRule = (molecule: ReturnType<typeof moleculeOf> | null) => {
    const rule = new ColourRule("secondary-structure", "/*/*/*/*", "#ffffff", null, true);
    if (molecule) rule.setParentMolecule(molecule as unknown as AnyMolecule);
    return rule;
};

describe("a rule that colours by secondary structure", () => {
    it("works its colours out from the molecule's atoms, in the default colours until given its own", async () => {
        const atoms = atomsOf(fixture("1ubq"));
        const molecule = moleculeOf(atoms);
        const rule = secondaryStructureRule(molecule);
        expect(rule.isSecondaryStructureRule).toBe(true);
        expect(rule.secondaryStructureColours).toBeNull();
        expect(rule.multiColourData).toBe("");
        expect(await rule.update()).toBe(true);
        expect(molecule.gemmiAtomsForCid).toHaveBeenLastCalledWith("/*/*/*/*");
        const record = secondaryStructureFromAtoms(atoms);
        expect(rule.multiColourData).toBe(secondaryStructureColourRules(record, defaultSecondaryStructureColours()));
        // As every reader of a rule takes it: the entries, each with its colour
        const colours = rule.getUserDefinedColours();
        expect(colours.length).toBe(9);
        expect(colours[0]).toEqual({
            cid: "/*/*/*/*:*",
            rgba: [0x26 / 255, 0x2a / 255, 0x35 / 255, 1],
            applyColourToNonCarbonAtoms: false,
        });
        expect(colours[3]).toEqual({
            cid: "/1/A/23-34",
            rgba: [0xd1 / 255, 0x3d / 255, 0x42 / 255, 1],
            applyColourToNonCarbonAtoms: false,
        });
        expect(rule.getCootColourRuleArgs()).toEqual([rule.multiColourData.replace("/*/*/*/*^", "/*/*/*/*:*^")]);
    });

    it("is not worked out again while neither the atoms nor the colours have changed", async () => {
        const molecule = moleculeOf(atomsOf(fixture("1ubq")));
        const rule = secondaryStructureRule(molecule);
        await rule.update();
        const data = rule.multiColourData;
        // Tampered with, to see that it is left alone
        rule.multiColourData = "kept";
        expect(await rule.update()).toBe(false);
        expect(rule.multiColourData).toBe("kept");
        rule.multiColourData = data;

        // Its own colours: worked out again, once
        rule.setSecondaryStructureColours(COLOURS);
        expect(rule.secondaryStructureColours).toEqual(COLOURS);
        expect(await rule.update()).toBe(true);
        expect(rule.multiColourData).toBe(secondaryStructureColourRules(secondaryStructureFromAtoms(molecule.atoms), COLOURS));
        expect(await rule.update()).toBe(false);
        // The rule's colours are its own: the caller's object can change after, and anything it holds is read as
        // colours are (secondaryStructureColoursFrom)
        const mine = { ...COLOURS, alphaHelix: "#AA0000", turn: "#123456" };
        rule.setSecondaryStructureColours(mine);
        mine.strand = "#00ff00";
        expect(rule.secondaryStructureColours).toEqual(COLOURS);
        expect(await rule.update()).toBe(false);
        // The same colours set again: nothing to do
        rule.setSecondaryStructureColours({ ...COLOURS });
        expect(await rule.update()).toBe(false);
        // Back to the default ones
        rule.setSecondaryStructureColours(null);
        expect(rule.secondaryStructureColours).toBeNull();
        expect(await rule.update()).toBe(true);
        expect(rule.multiColourData).toBe(data);
    });

    it("follows the molecule: another atom list, another colouring", async () => {
        const f = fixture("1ubq");
        const molecule = moleculeOf(atomsOf(f));
        const rule = secondaryStructureRule(molecule);
        await rule.update();
        const before = rule.multiColourData;
        expect(before).toContain("/1/A/23-34^#d13d42");
        // The model is edited: the helix loses its start (Moorhen makes a new atom list on any change)
        molecule.atoms = atomsOf(f).filter(a => Number(a.res_no) < 20 || Number(a.res_no) > 27);
        expect(await rule.update()).toBe(true);
        expect(rule.multiColourData).not.toBe(before);
        expect(rule.multiColourData).toBe(
            secondaryStructureColourRules(secondaryStructureFromAtoms(molecule.atoms), defaultSecondaryStructureColours())
        );
        expect(rule.multiColourData).not.toContain("/1/A/23-34");
        // The same structure in a new atom list: looked at again, and found the same
        molecule.atoms = [...molecule.atoms];
        expect(await rule.update()).toBe(false);
    });

    it("leaves other rules alone, and a rule with no molecule", async () => {
        const molecule = moleculeOf(atomsOf(fixture("1ubq")));
        for (const type of ["b-factor", "jones-rainbow", "mol-symm", "af2-plddt"] as const) {
            const rule = new ColourRule(type, "/*/*/*/*", "#ffffff", null, true, false, "//A^#112233");
            rule.setParentMolecule(molecule as unknown as AnyMolecule);
            expect(rule.isSecondaryStructureRule).toBe(false);
            expect(await rule.update()).toBe(false);
            expect(rule.multiColourData).toBe("//A^#112233");
        }
        const single = new ColourRule("chain", "//A", "#112233", null);
        single.setParentMolecule(molecule as unknown as AnyMolecule);
        expect(await single.update()).toBe(false);
        expect(molecule.gemmiAtomsForCid).not.toHaveBeenCalled();
        const orphan = secondaryStructureRule(null);
        expect(await orphan.update()).toBe(false);
        expect(orphan.multiColourData).toBe("");
        // A rule made the old way - "property", with its property set after - is one too
        const old = new ColourRule("property", "/*/*/*/*", "#ffffff", null, true);
        old.propertyType = "secondary-structure";
        old.setParentMolecule(molecule as unknown as AnyMolecule);
        expect(old.isSecondaryStructureRule).toBe(true);
        expect(await old.update()).toBe(true);
    });

    it("keeps its colours through being saved and restored, and says nothing of them while they are the default", async () => {
        const molecule = moleculeOf(atomsOf(fixture("1ubq")));
        const rule = secondaryStructureRule(molecule);
        await rule.update();
        expect(rule.objectify()).not.toHaveProperty("secondaryStructureColours");
        expect(rule.objectify().ruleType).toBe("secondary-structure");
        rule.setSecondaryStructureColours(COLOURS);
        await rule.update();
        const saved = rule.objectify();
        expect(saved.secondaryStructureColours).toEqual(COLOURS);
        // A copy: the saved colours do not follow the rule's
        rule.secondaryStructureColours!.strand = "#00ff00";
        expect(saved.secondaryStructureColours).toEqual(COLOURS);
        rule.setSecondaryStructureColours(COLOURS);

        const restored = ColourRule.initFromString(JSON.stringify(saved), null, molecule as unknown as AnyMolecule);
        expect(restored.isSecondaryStructureRule).toBe(true);
        expect(restored.secondaryStructureColours).toEqual(COLOURS);
        expect(restored.multiColourData).toBe(saved.args[0]);
        // And works itself out from the molecule it is given, in those colours
        expect(await restored.update()).toBe(false);
        molecule.atoms = [...molecule.atoms];
        restored.multiColourData = "";
        expect(await restored.update()).toBe(true);
        expect(restored.multiColourData).toBe(saved.args[0]);

        // Other rules never carry them, whatever the data says
        const other = ColourRule.initFromDataObject(
            { ...saved, ruleType: "b-factor" } as Parameters<typeof ColourRule.initFromDataObject>[0],
            null,
            molecule as unknown as AnyMolecule
        );
        expect(other.secondaryStructureColours).toBeNull();
        expect(other.objectify()).not.toHaveProperty("secondaryStructureColours");
        other.setSecondaryStructureColours(COLOURS);
        expect(other.objectify()).not.toHaveProperty("secondaryStructureColours");
    });

    it("has a place in a session file, where an older session has none", () => {
        const schema = protobuf.loadSync(path.resolve(__dirname, "../../src/protobuf/MoorhenSession.proto"));
        const ColourRuleObject = schema.lookupType("ColourRuleObject");
        const roundTrip = (rule: object) =>
            ColourRuleObject.toObject(ColourRuleObject.decode(ColourRuleObject.encode(ColourRuleObject.create(rule)).finish()));
        // Every class has a field: a class added to the colours and not to the schema would be dropped on saving
        const fields = Object.keys(schema.lookupType("SecondaryStructureColours").fields).sort();
        expect(fields).toEqual(SECONDARY_STRUCTURE_COLOUR_CLASSES.map(c => c.key).sort());
        const saved = {
            ruleType: "secondary-structure",
            isMultiColourRule: true,
            args: ["/*/*/*/*^#eeeeee"],
            secondaryStructureColours: COLOURS,
        };
        expect(roundTrip(saved)).toMatchObject(saved);
        expect(roundTrip({ ruleType: "secondary-structure", isMultiColourRule: true, args: ["x"] })).not.toHaveProperty(
            "secondaryStructureColours"
        );
    });

    it("is what getMultiColourRuleArgs gives for a molecule, in the default colours or those asked for", async () => {
        const molecule = moleculeOf(atomsOf(fixture("1ubq")));
        const rule = secondaryStructureRule(molecule);
        await rule.update();
        type Molecule = Parameters<typeof getMultiColourRuleArgs>[0];
        expect(await getMultiColourRuleArgs(molecule as unknown as Molecule, "secondary-structure")).toBe(rule.multiColourData);
        rule.setSecondaryStructureColours(COLOURS);
        await rule.update();
        expect(
            await getMultiColourRuleArgs(molecule as unknown as Molecule, "secondary-structure", { secondaryStructureColours: COLOURS })
        ).toBe(rule.multiColourData);
        // Some of the colours: the rest are the default's
        const partly = await getMultiColourRuleArgs(molecule as unknown as Molecule, "secondary-structure", {
            secondaryStructureColours: { strand: "#00ff00" },
        });
        expect(partly).toContain("/1/A/2-7^#00ff00");
        expect(partly).toContain("/1/A/23-34^#d13d42");
    });
});
