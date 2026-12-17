/**
 * The colour of each residue of the sequence viewer under a list of colour rules, applied as the 3D view applies
 * them: in order, the last rule that selects a residue wins, and a residue no rule selects has none (the viewer
 * then shows its own default). No React, no DOM.
 *
 * The rules' CIDs are read with the ribbons' matcher (ribbons/cidMatcher.ts) and found in an index of the residues
 * by chain and number, so a per-residue rule (B-factor, pLDDT, rainbow: one CID per residue) costs a lookup per
 * CID, not a pass over the residues. A CID that names atoms colours a residue as it colours a ribbon: if it selects
 * the residue's guide atom, CA or C3'. A CID the matcher cannot read is one for gemmi: `cidsToResolve` lists them,
 * and the caller passes back the residues each selects.
 */
import { type MatchAtom, type ParsedCid, cidMatchesAtom, cidMatchesResidue, parseMultiCid } from "../../utils/ribbons/cidMatcher";
import type { ResidueColours, SeqElement } from "./MoorhenSeqViewTypes";
import { dottedInsCodes, residueKey } from "./residues";

/** One selection and its colour (RGBA, 0-1), as ColourRule.getUserDefinedColours gives them. */
export type ResidueColourRule = { cid: string; rgba: ArrayLike<number> };

/** A rule ready to be applied: its CID read once (null: for gemmi), its colour as the residue boxes take it. */
export type CompiledColourRule = { cid: string; parsed: ParsedCid[] | null; colour: string };

/**
 * A rule's colour as a residue box shows it: half way to white, so that the black letter reads on any colour.
 * The alpha, which is the 3D object's transparency, is not used.
 */
export const residueBoxColour = (rgba: ArrayLike<number>): string => {
    const channel = (value: number): number => Math.round((Math.min(Math.max(value ?? 0, 0), 1) * 255 + 255) / 2);
    return `rgb(${channel(rgba[0])}, ${channel(rgba[1])}, ${channel(rgba[2])})`;
};

export const compileColourRule = (rule: ResidueColourRule): CompiledColourRule => {
    // ";" starts gemmi's filters on atom properties (";b>30", ";q<1"), which the matcher takes for part of a name
    const parsed = rule.cid && !rule.cid.includes(";") ? parseMultiCid(dottedInsCodes(rule.cid)) : rule.cid ? null : [];
    return {
        cid: rule.cid,
        // The model is not looked at: a sequence is a chain's, in whatever model
        parsed: parsed ? parsed.map(cid => ({ ...cid, models: null })) : null,
        colour: residueBoxColour(rule.rgba),
    };
};

/** The CIDs to ask gemmi about, the matcher not reading them. */
export const cidsToResolve = (rules: readonly CompiledColourRule[]): string[] => [
    ...new Set(rules.filter(rule => !rule.parsed).map(rule => rule.cid)),
];

/** A residue among those a CID was resolved to, for `colourResidues`: see `resolved`. */
export const resolvedResidueKey = (chain: string, resNum: number, insCode: string): string => `${chain}|${resNum}|${insCode ?? ""}`;

type IndexedResidue = { key: string; chain: string; seqNum: number; insCode: string; resName: string };
type ChainIndex = { residues: IndexedResidue[]; seqNums: Int32Array };

const indexResidues = (sequences: readonly SeqElement[]): Map<string, ChainIndex> => {
    const lists = new Map<string, IndexedResidue[]>();
    for (const sequence of sequences) {
        if (!sequence?.residues) continue;
        let list = lists.get(sequence.chain);
        if (!list) lists.set(sequence.chain, (list = []));
        for (const residue of sequence.residues) {
            const insCode = residue.insCode ?? "";
            list.push({
                key: residueKey(sequence.molNo, sequence.chain, residue.resNum, insCode),
                chain: sequence.chain,
                seqNum: residue.resNum,
                insCode,
                resName: residue.resName ?? "",
            });
        }
    }
    const index = new Map<string, ChainIndex>();
    for (const [chain, list] of lists) {
        // Stable: residues of one number stay in the order the sequence has them
        list.sort((a, b) => a.seqNum - b.seqNum);
        index.set(chain, { residues: list, seqNums: Int32Array.from(list, residue => residue.seqNum) });
    }
    return index;
};

/** The first place in a sorted list whose value is at least `value`. */
const lowerBound = (sorted: Int32Array, value: number): number => {
    let lo = 0,
        hi = sorted.length;
    while (lo < hi) {
        const mid = (lo + hi) >> 1;
        if (sorted[mid] < value) lo = mid + 1;
        else hi = mid;
    }
    return lo;
};

/** The atoms a ribbon is drawn through, and so the ones that say what colour a residue is: see ribbonTrace.ts. */
const GUIDE_ATOMS = [
    { atomName: "CA", element: "C" },
    { atomName: "C3'", element: "C" },
];

// One object for every test, rather than one per residue
const scratch: MatchAtom = { model: "", chain: "", seqNum: 0, insCode: "", resName: "", atomName: "", element: "", altLoc: "" };

const selects = (cid: ParsedCid, residue: IndexedResidue): boolean => {
    scratch.chain = residue.chain;
    scratch.seqNum = residue.seqNum;
    scratch.insCode = residue.insCode;
    scratch.resName = residue.resName;
    if (!cid.atomNames && !cid.elements) return cidMatchesResidue(cid, scratch);
    for (const guide of GUIDE_ATOMS) {
        scratch.atomName = guide.atomName;
        scratch.element = guide.element;
        if (cidMatchesAtom(cid, scratch)) return true;
    }
    return false;
};

/**
 * Each coloured residue's colour, by residueKey.
 * @param resolved - For each CID of `cidsToResolve`, the residues it selects (see `resolvedResidueKey`); a rule
 * whose CID is not there colours nothing
 */
export const colourResidues = (
    sequences: readonly SeqElement[],
    rules: readonly CompiledColourRule[],
    resolved?: ReadonlyMap<string, ReadonlySet<string>>
): ResidueColours => {
    const colours: ResidueColours = new Map();
    if (rules.length === 0 || sequences.length === 0) return colours;
    const index = indexResidues(sequences);
    for (const rule of rules) {
        if (!rule.cid) continue;
        if (!rule.parsed) {
            const residues = resolved?.get(rule.cid);
            if (!residues || residues.size === 0) continue;
            for (const chain of index.values()) {
                for (const residue of chain.residues) {
                    if (residues.has(resolvedResidueKey(residue.chain, residue.seqNum, residue.insCode))) colours.set(residue.key, rule.colour);
                }
            }
            continue;
        }
        for (const cid of rule.parsed) {
            const chains = cid.chains && !cid.chains.negate ? cid.chains.names : index.keys();
            for (const chainName of chains) {
                const chain = index.get(chainName);
                if (!chain) continue;
                const start = cid.range ? lowerBound(chain.seqNums, cid.range.lo) : 0;
                const end = cid.range ? lowerBound(chain.seqNums, cid.range.hi + 1) : chain.residues.length;
                for (let i = start; i < end; i++) {
                    if (selects(cid, chain.residues[i])) colours.set(chain.residues[i].key, rule.colour);
                }
            }
        }
    }
    return colours;
};
