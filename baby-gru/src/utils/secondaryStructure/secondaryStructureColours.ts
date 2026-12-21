/**
 * Colouring by secondary structure: a colour for each class of residue, presets of them, and the colour rule
 * entries ("CID^colour|...", as a multi-colour rule holds them) that paint a secondary structure record
 * (secondaryStructure.ts) with them.
 *
 * The classes are the record's own, not what a ribbon draws of it (ribbonPolicy.ts): a 3-10 helix has its colour
 * whether or not the ribbon draws it as a helix.
 */
import { colourPalette } from "../colourPalettes";
import { SS_310_HELIX, SS_ALPHA_HELIX, SS_PI_HELIX, SS_STRAND, SecondaryStructure } from "./secondaryStructure";

/** A colour ("#rrggbb", or "#rrggbbaa") for each class. */
export type SecondaryStructureColours = {
    alphaHelix: string;
    strand: string;
    helix310: string;
    piHelix: string;
    /** Everything else: turns, bends, bridges, polyproline, loops - and what is not protein. */
    other: string;
};

export type SecondaryStructureColourClass = keyof SecondaryStructureColours;

/** The classes, in the order they are shown, with their names. */
export const SECONDARY_STRUCTURE_COLOUR_CLASSES: readonly { key: SecondaryStructureColourClass; label: string }[] = [
    { key: "alphaHelix", label: "α-helix" },
    { key: "strand", label: "β-strand" },
    { key: "helix310", label: "3-10 helix" },
    { key: "piHelix", label: "π-helix" },
    { key: "other", label: "Other" },
];

export type SecondaryStructureColourPreset = { name: string; colours: SecondaryStructureColours; credit?: string };

const preset = (name: string, alphaHelix: string, strand: string, helix310: string, piHelix: string, other: string) => ({
    name,
    colours: { alphaHelix, strand, helix310, piHelix, other },
    credit: colourPalette(name)?.credit,
});

/**
 * The presets: palettes of colourPalettes.ts, each colour given to a class. Which colour goes to which class is
 * Moorhen's choice - what a palette is asked for here is that helix, strand and "other" are told apart at a glance.
 *
 * The first is the default, the moorhen's own colours: helices the red of its frontal shield, strands the
 * yellow of its legs, everything else the slate of its head - with 3-10 helices the brown of its back, between
 * helix and "other" (they are mostly the ends of alpha helices), and pi helices the olive of its legs in shade.
 *
 * The others are BirdBrewer's palettes (9 of the 15: in GoldFinch, HerringGull, Mallard, Robin, Sparrowhawk and
 * WoodPigeon no three colours are far enough apart for helix, strand and "other"). A palette of four gives 3-10
 * and pi helices the same colour.
 */
export const SECONDARY_STRUCTURE_COLOUR_PRESETS: readonly SecondaryStructureColourPreset[] = [
    preset("Moorhen", "#d13d42", "#e2c032", "#7e6349", "#959144", "#262a35"),
    preset("Kingfisher", "#d12300", "#00b1b3", "#ffa31a", "#200d06", "#a4ffff"),
    preset("Mandarin", "#bd363c", "#002675", "#f55981", "#5f4c7a", "#f2984e"),
    preset("Parakeet", "#f25252", "#579280", "#c1d90b", "#b4bf60", "#ebeabb"),
    preset("Pheasant", "#bf0426", "#f28444", "#bf73ab", "#bf73ab", "#400d01"),
    preset("BlueTit", "#c39b3b", "#8c96cb", "#40456b", "#40456b", "#5e5c4d"),
    preset("ChafFinch", "#e5ad96", "#638bbf", "#7e8776", "#7e8776", "#1e2537"),
    preset("GreatTit", "#d5ce7d", "#424b5a", "#939554", "#939554", "#131514"),
    preset("Shoveller", "#8c2703", "#102e38", "#456f23", "#456f23", "#6e8897"),
    preset("Kestrel", "#38271d", "#d6bf7c", "#bf9278", "#bf9278", "#8c7c6f"),
];

export const defaultSecondaryStructureColours = (): SecondaryStructureColours => ({ ...SECONDARY_STRUCTURE_COLOUR_PRESETS[0].colours });

const HEX_COLOUR = /^#[0-9a-f]{6}([0-9a-f]{2})?$/;

/**
 * Colours from anything (a saved session, a caller): each class's colour where it is one ("#rrggbb" or
 * "#rrggbbaa", in lower case), the default's otherwise - a session saved before a class existed does not have it.
 */
export const secondaryStructureColoursFrom = (value: unknown): SecondaryStructureColours => {
    const colours = defaultSecondaryStructureColours();
    if (value && typeof value === "object") {
        for (const { key } of SECONDARY_STRUCTURE_COLOUR_CLASSES) {
            const given = (value as Record<string, unknown>)[key];
            if (typeof given === "string" && HEX_COLOUR.test(given.trim().toLowerCase())) colours[key] = given.trim().toLowerCase();
        }
    }
    return colours;
};

/** The colours as a list, in the classes' order (as the multi-colour picker takes them). */
export const secondaryStructureColourList = (colours: SecondaryStructureColours): string[] =>
    SECONDARY_STRUCTURE_COLOUR_CLASSES.map(({ key }) => colours[key]);

/** The colours of a list in the classes' order. */
export const secondaryStructureColoursOfList = (list: readonly string[]): SecondaryStructureColours =>
    secondaryStructureColoursFrom(Object.fromEntries(SECONDARY_STRUCTURE_COLOUR_CLASSES.map(({ key }, index) => [key, list[index]])));

/** Names a set of colours, for telling two apart. */
export const secondaryStructureColoursKey = (colours: SecondaryStructureColours): string =>
    SECONDARY_STRUCTURE_COLOUR_CLASSES.map(({ key }) => colours[key]).join(",");

/** The preset with exactly these colours, if there is one. */
export const secondaryStructureColourPresetOf = (colours: SecondaryStructureColours): SecondaryStructureColourPreset | null => {
    const key = secondaryStructureColoursKey(secondaryStructureColoursFrom(colours));
    return SECONDARY_STRUCTURE_COLOUR_PRESETS.find(p => secondaryStructureColoursKey(p.colours) === key) ?? null;
};

/** The class of a residue with this code of the record (SS_ALPHA_HELIX...). */
export const secondaryStructureColourClassOf = (code: string): SecondaryStructureColourClass =>
    code === SS_ALPHA_HELIX
        ? "alphaHelix"
        : code === SS_STRAND
          ? "strand"
          : code === SS_310_HELIX
            ? "helix310"
            : code === SS_PI_HELIX
              ? "piHelix"
              : "other";

/** A residue's number as a CID has it: "23", or "23.A" with an insertion code. */
const cidResidue = (seqNum: number, insCode: string) => (insCode ? `${seqNum}.${insCode}` : `${seqNum}`);

/**
 * The colour rule entries that paint the record: "CID^colour" joined by "|", later entries over earlier ones.
 *
 * The first entry is everything in the "other" colour (what is not protein has no secondary structure here, and
 * is "other" as well). Then one entry for each stretch of residues of one class, in each model: a range of
 * residue numbers ("/1/A/23-31", "/1/H/60.A-60.F") where the residues are bonded one to the next. A number alone
 * is the residue without an insertion code: "23" is not 23A.
 *
 * A range selects by number, so it must hold the stretch and nothing else of the chain. That is so wherever the
 * numbers go up along the chain; where they do not (thrombin has 1H to 1A before 1, and 221A before 221), a
 * stretch whose range would take in another residue of the chain has an entry for each of its residues instead.
 */
export const secondaryStructureColourRules = (ss: SecondaryStructure, colours: SecondaryStructureColours): string => {
    const { residues, linked } = ss.backbone;
    const entries = [`/*/*/*/*^${colours.other}`];
    /** Where residue j stands to residue i in the order of numbers: after (> 0), the same, or before. */
    const order = (i: number, j: number) =>
        residues[j].seqNum - residues[i].seqNum ||
        (residues[j].insCode > residues[i].insCode ? 1 : residues[j].insCode < residues[i].insCode ? -1 : 0);
    // The chains whose numbers do not go up all along, each with its residues: ranges are checked there.
    const chainOf = (i: number) => `${residues[i].model}/${residues[i].chain}`;
    const members = new Map<string, number[]>();
    const unordered = new Set<string>();
    for (let i = 0; i < residues.length; i++) {
        const chain = chainOf(i);
        const list = members.get(chain);
        if (list) list.push(i);
        else members.set(chain, [i]);
        if (i > 0 && chainOf(i - 1) === chain && order(i - 1, i) <= 0) unordered.add(chain);
    }
    /** The range from residue i to residue j holds them and what is between them along the chain, nothing else. */
    const rangeHoldsOnlyItsOwn = (i: number, j: number) => {
        if (!unordered.has(chainOf(i))) return true;
        for (let k = i; k < j; k++) if (order(k, k + 1) <= 0) return false;
        return members.get(chainOf(i))!.every(k => (k >= i && k <= j) || order(i, k) < 0 || order(j, k) > 0);
    };
    for (let i = 0; i < residues.length;) {
        const kind = secondaryStructureColourClassOf(ss.codes[i]);
        let j = i;
        if (kind !== "other") {
            while (j + 1 < residues.length && linked[j] && secondaryStructureColourClassOf(ss.codes[j + 1]) === kind) j++;
            const cid = (k: number) => cidResidue(residues[k].seqNum, residues[k].insCode);
            const prefix = `/${residues[i].model}/${residues[i].chain}/`;
            if (j === i) entries.push(`${prefix}${cid(i)}^${colours[kind]}`);
            else if (rangeHoldsOnlyItsOwn(i, j)) entries.push(`${prefix}${cid(i)}-${cid(j)}^${colours[kind]}`);
            else for (let k = i; k <= j; k++) entries.push(`${prefix}${cid(k)}^${colours[kind]}`);
        }
        i = j + 1;
    }
    return entries.join("|");
};
