/**
 * Colour by chain: one colour rule that gives every chain of a molecule a colour of its own - or chains of the
 * same sequence one colour between them - taken from a palette (colourPalettes.ts) or chosen one by one.
 *
 * The rule is a multi-colour rule of type "chains". Its data - "//A,C^#d13d42|//B^#e2c032", some chains and their
 * colour each - is all there is to it: the chains and their colours are read back from the data
 * (`chainColoursOfData`), so the rule is saved in a session and restored as any other multi-colour rule is. It
 * holds the chains the molecule had when it was made, and those it is given since (`withChainColours`).
 *
 * A molecule starts with one such rule, in the colours Coot gives its chains (`defaultChainColourRules`): the
 * "Coot" palette, which for a molecule is Coot's colours for that molecule (`chainPaletteColours`).
 */
import { ColourRule } from "./MoorhenColourRule";
import type { LigandInfo, MoorhenMolecule, Sequence } from "./MoorhenMolecule";
import {
    COLOUR_PALETTES,
    COOT_PALETTE_NAME,
    type ColourPalette,
    type ColourPreset,
    colourPalette,
    cootChainColours,
    paletteColours,
} from "./colourPalettes";

/** Chains, by name, and the colour ("#rrggbb") they share: one chain, or the chains of one sequence. */
export type ChainColour = { chains: string[]; colour: string };

/** The name a chain colours rule is listed under. */
export const CHAIN_COLOURS_RULE_LABEL = "Chains";

/** The palette a chain colours rule takes when none is named. */
export const DEFAULT_CHAIN_COLOURS_PALETTE = "Moorhen";

const COLOUR = /^#[0-9a-fA-F]{6}([0-9a-fA-F]{2})?$/;
/**
 * A chain's name as a selection can hold it in a list of chains: not blank, and none of the characters a selection
 * or the rule's data is made with.
 */
const isSelectable = (chain: string) => /^[^\s/()[\]{}&|^,!*]+$/.test(chain);
/** Can a chain colours rule hold a chain of this name? Not one with no name, or with a character selections are written with. */
export const isChainNameSelectable = isSelectable;

/**
 * The chains to colour, from a molecule's chain names (`molecule.getChainNames()`, which has a chain once for each
 * model and each stretch of the file it is in): each name once, in the order met. A chain with no name is left out,
 * as no selection names it.
 */
export const distinctChainNames = (names: readonly string[]): string[] => [...new Set(names)].filter(isSelectable);

/** A shorter chain is the same sequence as a longer one only if it is at least this much of its length. */
const SAME_SEQUENCE_MIN_LENGTH_RATIO = 0.5;
/** And, compared by residue number, only if this much of the shorter chain is at numbers the longer has too. */
const SAME_SEQUENCE_MIN_SHARED = 0.5;
/** And only if no more than this much of those places have another residue: a copy may have a residue modelled differently. */
const SAME_SEQUENCE_MAX_DIFFERENT = 0.05;
/** Residues in a row looked for in the other chain to find how far apart two chains are numbered. */
const SEED_LENGTH = 5;
/** One seed is taken every so many residues along the shorter chain. */
const SEED_SPACING = 20;
/** No more ways of numbering one chain against the other are tried than this. */
const MAX_OFFSETS = 16;

/** As much of a molecule's sequences and ligands as chains are compared by. */
export type ChainSequenceInfo = Pick<Sequence, "chain" | "type"> & { sequence: readonly { resCode: string; resNum: number }[] };
export type ChainLigandInfo = Pick<LigandInfo, "chainName" | "resName" | "modelName">;

/**
 * What a chain is compared by: a polymer's residues (and its type) with their numbers, or the residue names of a
 * chain without one.
 */
type ChainSequence = { kind: string; residues: string[]; numbers: number[] };

/** Are `short`'s items all in `long`, in order (not necessarily next to each other)? */
const isSubsequence = (short: readonly string[], long: readonly string[]): boolean => {
    let found = 0;
    for (let i = 0; i < long.length && found < short.length; i++) if (long[i] === short[found]) found++;
    return found === short.length;
};

/**
 * A chain's residues by where they are: the residue number, and for residues that share one (insertion codes) which
 * of them it is.
 */
const residuesByPlace = ({ residues, numbers }: ChainSequence, offset: number = 0): Map<string, string> => {
    const byPlace = new Map<string, string>();
    let repeat = 0;
    numbers.forEach((number, index) => {
        repeat = index > 0 && numbers[index - 1] === number ? repeat + 1 : 0;
        byPlace.set(`${number + offset}/${repeat}`, residues[index]);
    });
    return byPlace;
};

/** The first of `length` residues numbered in a row from `start`, as one text; null if they are not in a row. */
const seedAt = ({ residues, numbers }: ChainSequence, start: number, length: number): string | null => {
    if (start + length > residues.length) return null;
    for (let i = 1; i < length; i++) if (numbers[start + i] !== numbers[start] + i) return null;
    return residues.slice(start, start + length).join(" ");
};

/**
 * How far apart two chains may be numbered: not at all, and what puts a few residues in a row of `short` on the
 * same residues in a row of `long` (copies numbered from 1, 1001, 2001... are met).
 */
const candidateOffsets = (short: ChainSequence, long: ChainSequence): number[] => {
    const offsets = new Set<number>([0]);
    const length = Math.min(SEED_LENGTH, short.residues.length);
    const inLong = new Map<string, number[]>();
    for (let start = 0; start + length <= long.residues.length; start++) {
        const seed = seedAt(long, start, length);
        if (seed === null) continue;
        if (!inLong.has(seed)) inLong.set(seed, []);
        inLong.get(seed)!.push(long.numbers[start]);
    }
    for (let start = 0; start + length <= short.residues.length && offsets.size < MAX_OFFSETS; start += SEED_SPACING) {
        // The first seed at or after this place: one may fall on residues not numbered in a row
        for (let at = start; at < start + SEED_SPACING && at + length <= short.residues.length; at++) {
            const seed = seedAt(short, at, length);
            if (seed === null) continue;
            for (const number of inLong.get(seed) ?? []) if (offsets.size < MAX_OFFSETS) offsets.add(number - short.numbers[at]);
            break;
        }
    }
    return [...offsets];
};

/**
 * Numbered `offset` apart, do the two chains have the same residue where both have one (all but a few such places),
 * and enough such places?
 */
const agreeByNumber = (short: ChainSequence, long: Map<string, string>, offset: number): boolean => {
    let shared = 0;
    let different = 0;
    for (const [place, residue] of residuesByPlace(short, offset)) {
        const other = long.get(place);
        if (other === undefined) continue;
        shared++;
        if (other !== residue) different++;
    }
    return (
        shared > 0 &&
        shared >= SAME_SEQUENCE_MIN_SHARED * short.residues.length &&
        different <= Math.floor(SAME_SEQUENCE_MAX_DIFFERENT * shared)
    );
};

const sameSequence = (a: ChainSequence, b: ChainSequence): boolean => {
    if (a.kind !== b.kind) return false;
    const [short, long] = a.residues.length <= b.residues.length ? [a, b] : [b, a];
    // Not a polymer: the same residues, all of them
    if (a.kind === "other") {
        return short.residues.length === long.residues.length && short.residues.every((name, index) => name === long.residues[index]);
    }
    if (short.residues.length < SAME_SEQUENCE_MIN_LENGTH_RATIO * long.residues.length) return false;
    if (isSubsequence(short.residues, long.residues)) return true;
    const longByPlace = residuesByPlace(long);
    return candidateOffsets(short, long).some(offset => agreeByNumber(short, longByPlace, offset));
};

/**
 * The chains, those of the same sequence together: each group in the order of its first chain, and its chains in
 * their own order.
 *
 * Two polymer chains are of the same sequence when they are the same kind of polymer, the shorter is at least half
 * as long as the longer (a short peptide is easily found, residue by residue, along a long chain), and either
 * - every residue of the shorter is found, in order, in the longer: whatever their numbering, and with ends or loops
 *   that were not built in the shorter; or
 * - by residue number - as they are, or one chain's moved along by a constant (copies numbered from 1, 1001,
 *   2001...) - at least half the shorter chain's residues are at numbers the longer has too, and at no more than
 *   one in twenty of those is the residue another: each chain may lack ends or loops the other has, and a copy with
 *   a residue or two modelled differently (or a point mutant) is still a copy.
 * A chain is compared with the longest chain of each group so far, and joins the first it matches.
 *
 * A chain with no polymer in it (sugars, ligands, waters) is compared by the names of its ligand residues
 * (`molecule.ligands`), which must all be the same, in the same order.
 * @param chains - The chains' names
 * @param sequences - The molecule's polymer sequences (`molecule.sequences`)
 * @param ligands - The molecule's ligands (`molecule.ligands`)
 */
export const chainGroupsBySequence = (
    chains: readonly string[],
    sequences: readonly ChainSequenceInfo[],
    ligands: readonly ChainLigandInfo[] = []
): string[][] => {
    const sequenceOf = (chain: string): ChainSequence => {
        const polymer = sequences.find(sequence => sequence.chain === chain && sequence.sequence.length > 0);
        if (polymer) {
            return {
                kind: `polymer ${polymer.type}`,
                residues: polymer.sequence.map(residue => residue.resCode),
                numbers: polymer.sequence.map(residue => residue.resNum),
            };
        }
        // In one model: the first the chain has ligands in
        const own = ligands.filter(ligand => ligand.chainName === chain);
        const residues = own.filter(ligand => ligand.modelName === own[0].modelName).map(ligand => ligand.resName);
        return { kind: "other", residues, numbers: [] };
    };
    const groups: { chains: string[]; longest: ChainSequence }[] = [];
    for (const chain of chains) {
        const sequence = sequenceOf(chain);
        const group = groups.find(candidate => sameSequence(candidate.longest, sequence));
        if (!group) groups.push({ chains: [chain], longest: sequence });
        else {
            group.chains.push(chain);
            if (sequence.residues.length > group.longest.residues.length) group.longest = sequence;
        }
    }
    return groups.map(group => group.chains);
};

/** The data of a chain colours rule: "//A,C^#d13d42|//B^#e2c032". */
export const chainColourData = (chainColours: readonly ChainColour[]): string =>
    chainColours
        .map(({ chains, colour }) => {
            if (chains.length === 0) throw new Error("A colour for no chain");
            for (const chain of chains) {
                if (!isSelectable(chain)) throw new Error(`Not a chain name a colour rule can select: "${chain}"`);
            }
            if (!COLOUR.test(colour)) throw new Error(`Not a colour (#rrggbb): "${colour}"`);
            return `//${chains.join(",")}^${colour}`;
        })
        .join("|");

/** The chains and colours of a chain colours rule, from its data. */
export const chainColoursOfData = (data: string): ChainColour[] =>
    data
        .split("|")
        .filter(Boolean)
        .map(entry => {
            const caret = entry.lastIndexOf("^");
            const chains = entry.slice(2, caret < 0 ? undefined : caret).split(",");
            const colour = caret < 0 ? "" : entry.slice(caret + 1);
            if (!entry.startsWith("//") || !chains.every(isSelectable) || !COLOUR.test(colour)) {
                throw new Error(`Not chains and their colour ("//A^#rrggbb"): "${entry}"`);
            }
            return { chains, colour };
        });

/**
 * `count` colours of a palette for the chains of a molecule (`paletteColours`). Coot's are the ones Coot gives that
 * molecule: it starts each molecule somewhere else on the colour wheel, so the same chain of two molecules is not
 * one colour - and "Coot", for a molecule, is the colours it was first drawn in.
 * @param palette - The palette
 * @param count - How many colours
 * @param moleculeNumber - Coot's number for the molecule (`molecule.molNo`)
 */
export const chainPaletteColours = (palette: ColourPalette, count: number, moleculeNumber: number = 0): string[] =>
    palette.name === COOT_PALETTE_NAME ? cootChainColours(count, moleculeNumber) : paletteColours(palette, count);

/** Every palette as a preset of `count` colours for the chains of a molecule (`chainPaletteColours`). */
export const chainColourPresets = (count: number, moleculeNumber: number = 0): ColourPreset[] =>
    COLOUR_PALETTES.map(palette => ({
        name: palette.name,
        colours: chainPaletteColours(palette, count, moleculeNumber),
        credit: palette.credit,
    }));

/**
 * A colour of a palette for each group of chains: the palette's most different colours first, and colours in
 * between its own when there are more groups than it has colours (`paletteColours`) - or, of Coot's, the colours
 * Coot gives that many chains of the molecule, in its order.
 * @param groups - The chains' names: the chains that share a colour together (one each, for a colour each)
 * @param palette - The palette, or its name ("Moorhen", "Coot", "Kingfisher"... - see COLOUR_PALETTES)
 * @param moleculeNumber - Coot's number for the molecule (`molecule.molNo`), which Coot's colours depend on
 */
export const chainColoursFromPalette = (
    groups: readonly (readonly string[])[],
    palette: ColourPalette | string = DEFAULT_CHAIN_COLOURS_PALETTE,
    moleculeNumber: number = 0
): ChainColour[] => {
    const found = typeof palette === "string" ? colourPalette(palette) : palette;
    if (!found) throw new Error(`No colour palette named "${palette}"`);
    const colours = chainPaletteColours(found, groups.length, moleculeNumber);
    return groups.map((chains, index) => ({ chains: [...chains], colour: colours[index] }));
};

/** As much of a molecule as its chains' colours are worked out from. */
export type ChainColoursMolecule = Pick<MoorhenMolecule, "getChainNames"> & {
    sequences?: readonly ChainSequenceInfo[];
    ligands?: readonly ChainLigandInfo[] | null;
    /** Coot's number for the molecule: Coot's colours depend on it. */
    molNo?: number | null;
};

/**
 * The chains of a molecule as a chain colours rule takes them, in the colours of a palette.
 * @param molecule - The molecule
 * @param palette - The palette or its name (the moorhen's colours when left out)
 * @param sameSequenceSameColour - Give the chains of one sequence one colour (see `chainGroupsBySequence`), rather than every chain its own
 */
export const moleculeChainColours = (
    molecule: ChainColoursMolecule,
    palette: ColourPalette | string = DEFAULT_CHAIN_COLOURS_PALETTE,
    sameSequenceSameColour: boolean = false
): ChainColour[] => {
    const chains = distinctChainNames(molecule.getChainNames());
    const groups = sameSequenceSameColour
        ? chainGroupsBySequence(chains, molecule.sequences ?? [], molecule.ligands ?? [])
        : chains.map(chain => [chain]);
    return chainColoursFromPalette(groups, palette, molecule.molNo ?? 0);
};

/** What chains that share a colour are shown as where there is little room: "A", "A,B", or "A+5" for A and five more. */
export const chainColourLabel = (chains: readonly string[]): string => {
    const all = chains.join(",");
    return chains.length === 1 || all.length <= 4 ? all : `${chains[0]}+${chains.length - 1}`;
};

/**
 * A colour rule that colours every chain of a molecule: with a palette, or with the colours given for the chains.
 * The rule is not added to the molecule: add it to `molecule.defaultColourRules`, or to a representation's rules.
 * @param molecule - The molecule
 * @param colours - A palette or its name (the moorhen's colours when left out), or the chains and their colours
 * @param options.sameSequenceSameColour - With a palette: give the chains of one sequence one colour, rather than every chain its own
 * @returns The rule
 * @example
 * const rule = chainColourRule(molecule, "Kingfisher", { sameSequenceSameColour: true });
 * molecule.defaultColourRules.push(rule);
 * await molecule.redraw();
 */
export const chainColourRule = (
    molecule: MoorhenMolecule,
    colours: readonly ChainColour[] | ColourPalette | string = DEFAULT_CHAIN_COLOURS_PALETTE,
    options: { sameSequenceSameColour?: boolean } = {}
): ColourRule => {
    const chainColours = Array.isArray(colours)
        ? (colours as readonly ChainColour[])
        : moleculeChainColours(molecule, colours as ColourPalette | string, options.sameSequenceSameColour);
    const rule = new ColourRule("chains", "/*/*/*/*", "#ffffff", molecule.commandCentre, true, false, chainColourData(chainColours));
    rule.setLabel(CHAIN_COLOURS_RULE_LABEL);
    rule.setParentMolecule(molecule);
    return rule;
};

/** Chain names once each, in the order Coot gives chains their colours in: by name, as `std::sort` has them. */
const inCootOrder = (chainNames: readonly string[]): string[] => [...new Set(chainNames)].sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));

/**
 * The colour rules a molecule starts with: one chain colours rule for all its chains, each in the colour Coot
 * gives it (`cootChainColours`). As Coot does, the chains are taken by name (capitals before small letters), and
 * the colours are those of the molecule's number.
 *
 * A chain whose name a list of chains cannot hold (a chain with no name, say) has a rule of its own, as every
 * chain used to have: these come first (Coot has them before any name of letters and digits).
 * @param molecule - The molecule: its number in Coot (`molNo`) says which colours
 * @param chainNames - The chains of the molecule's first model (those Coot gives colours to), in any order, any number of times
 * @returns The rules, which are not added to the molecule
 */
export const defaultChainColourRules = (molecule: MoorhenMolecule, chainNames: readonly string[]): ColourRule[] => {
    const cootOrder = inCootOrder(chainNames);
    const colours = cootChainColours(cootOrder.length, molecule.molNo ?? 0);
    const rules: ColourRule[] = [];
    const chainColours: ChainColour[] = [];
    cootOrder.forEach((chain, index) => {
        if (isSelectable(chain)) {
            chainColours.push({ chains: [chain], colour: colours[index] });
        } else {
            const rule = new ColourRule("chain", `//${chain}`, colours[index], molecule.commandCentre);
            rule.setParentMolecule(molecule);
            rules.push(rule);
        }
    });
    if (chainColours.length > 0) rules.push(chainColourRule(molecule, chainColours));
    return rules;
};

/**
 * A chain colours rule's chains put together another way: the chains of one sequence one colour between them
 * (`chainGroupsBySequence`), or every chain its own. The chains are the rule's own, in Coot's order (by name), as
 * in the rule a molecule starts with.
 *
 * The colours: with a palette in use - the colours are those a palette gives that many, for this molecule - the
 * same palette's for the new number of them. Otherwise the colours there are, which were chosen by hand: chains
 * put together take the colour of the first of them, and chains taken apart each keep the colour they shared.
 * @param chainColours - The rule's chains and colours (`chainColoursOfData`)
 * @param molecule - The molecule: its sequences and ligands tell which chains are of one sequence
 * @param sameSequenceSameColour - Give the chains of one sequence one colour, rather than every chain its own
 */
export const regroupedChainColours = (
    chainColours: readonly ChainColour[],
    molecule: Pick<ChainColoursMolecule, "sequences" | "ligands" | "molNo">,
    sameSequenceSameColour: boolean
): ChainColour[] => {
    // A chain named twice has the colour it is drawn in: the later one, which is painted over the earlier
    const colourOfChain = new Map<string, string>();
    for (const { chains, colour } of chainColours) {
        for (const chain of chains) colourOfChain.set(chain, colour);
    }
    const chains = inCootOrder([...colourOfChain.keys()]);
    const groups = sameSequenceSameColour
        ? chainGroupsBySequence(chains, molecule.sequences ?? [], molecule.ligands ?? [])
        : chains.map(chain => [chain]);
    const moleculeNumber = molecule.molNo ?? 0;
    // A palette's colours are written in lower case
    const current = chainColours.map(({ colour }) => colour.toLowerCase());
    const inUse = COLOUR_PALETTES.find(palette => {
        const colours = chainPaletteColours(palette, current.length, moleculeNumber);
        return colours.length === current.length && colours.every((colour, index) => colour === current[index]);
    });
    if (inUse) return chainColoursFromPalette(groups, inUse, moleculeNumber);
    return groups.map(group => ({ chains: group, colour: colourOfChain.get(group[0]) }));
};

/**
 * Whether a chain colours rule has chains that share a colour: it was made, or put (`regroupedChainColours`), with
 * the chains of one sequence together.
 */
export const hasChainsTogether = (chainColours: readonly ChainColour[]): boolean => chainColours.some(({ chains }) => chains.length > 1);

/**
 * A chain colours rule's data with more chains in it, each in its colour, after those it has. A chain the rule
 * already has keeps the colour it has there.
 * @param data - The rule's data (`rule.multiColourData`)
 * @param added - The chains to add, and the colour of each
 * @returns The new data: set it with `rule.setMultiColourData`
 */
export const withChainColours = (data: string, added: readonly { chain: string; colour: string }[]): string => {
    const chainColours = chainColoursOfData(data);
    const known = new Set(chainColours.flatMap(({ chains }) => chains));
    for (const { chain, colour } of added) {
        if (known.has(chain)) continue;
        known.add(chain);
        chainColours.push({ chains: [chain], colour });
    }
    return chainColourData(chainColours);
};

/** The colour a chain has in a chain colours rule's data; undefined if the rule does not have the chain. */
export const chainColourInData = (data: string, chain: string): string | undefined =>
    chainColoursOfData(data).find(({ chains }) => chains.includes(chain))?.colour;

/**
 * The colours a chain colours rule gives what a selection covers: those of the chains the selection names, each
 * colour once, in the rule's order - all the rule's colours for a selection of any chain. None if the rule has
 * none of the selection's chains.
 * @param data - The rule's data (`rule.multiColourData`)
 * @param cid - The selection: "//A", "/1/A,B/10-20", "/1/A/301(ATP)||/1/B/302(ATP)", or one of every chain
 */
export const chainColoursOfSelection = (data: string, cid: string): string[] => {
    const named = new Set<string>();
    let anyChain = false;
    for (const part of cid.split("||")) {
        // /model/chain/residue/atom: a part not written from the model down is not looked into
        const chain = part.trim().startsWith("/") ? (part.trim().split("/")[2] ?? "") : "";
        if (chain === "" || chain === "*") anyChain = true;
        else chain.split(",").forEach(name => named.add(name));
    }
    const colours = chainColoursOfData(data)
        .filter(({ chains }) => anyChain || chains.some(chain => named.has(chain)))
        .map(({ colour }) => colour);
    return [...new Set(colours)];
};
