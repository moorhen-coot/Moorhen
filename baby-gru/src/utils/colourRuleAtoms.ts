/**
 * Atoms coloured by colour rules, matched in TypeScript rather than one gemmi selection per CID.
 *
 * A per-residue rule (B-factor, pLDDT, rainbow) has one CID per residue: thousands on a large structure, each of
 * which, asked of gemmi, walked the whole structure and brought every selected atom over as an object. On 1ibm
 * (52,038 atoms, 3,924 residue CIDs) that was about 6 s; matched here against an index by chain and residue
 * number, about 0.1 s, with the same colours.
 *
 * The CIDs are read with the ribbons' matcher (ribbons/cidMatcher.ts). A CID it cannot read, or one that names
 * elements, alternate locations or atom names with wildcards - where its reading and gemmi's might differ - goes
 * to gemmi as before (`resolveCid`), whole.
 */
import type { moorhen } from "../types/moorhen";
import { type MatchAtom, type ParsedCid, cidMatchesAtom, parseMultiCid } from "./ribbons/cidMatcher";
import { parseResNo } from "./ribbons/ribbonTrace";
import { yieldToBrowser } from "./timeSlicing";

/** One selection and its colour (RGBA, 0-1). */
export type AtomColourRule = { cid: string; rgba: ArrayLike<number> };

/** The atoms in a form the matcher reads, with each chain's atoms sorted by residue number. */
type AtomIndex = {
    atoms: MatchAtom[];
    /** Per chain: atom indices sorted by residue number, and those numbers alongside. */
    byChain: Map<string, { order: Int32Array; seqNums: Int32Array }>;
};

const indexCache = new WeakMap<readonly moorhen.AtomInfo[], AtomIndex>();

const indexAtoms = (records: readonly moorhen.AtomInfo[]): AtomIndex => {
    let index = indexCache.get(records);
    if (index) return index;
    const atoms: MatchAtom[] = records.map(record => {
        const { seqNum, insCode } = parseResNo(record.res_no);
        return {
            model: String(record.mol_name),
            chain: record.chain_id,
            seqNum,
            insCode,
            resName: record.res_name,
            atomName: record.name,
            element: record.element,
            altLoc: record.alt_loc ?? "",
        };
    });
    const lists = new Map<string, number[]>();
    atoms.forEach((atom, i) => {
        let list = lists.get(atom.chain);
        if (!list) lists.set(atom.chain, (list = []));
        list.push(i);
    });
    const byChain = new Map<string, { order: Int32Array; seqNums: Int32Array }>();
    for (const [chain, list] of lists) {
        list.sort((a, b) => atoms[a].seqNum - atoms[b].seqNum || a - b);
        byChain.set(chain, { order: Int32Array.from(list), seqNums: Int32Array.from(list, i => atoms[i].seqNum) });
    }
    index = { atoms, byChain };
    indexCache.set(records, index);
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

const hasWildcard = (list: ParsedCid["atomNames"]): boolean => !!list && [...list.names].some(name => /[*?]/.test(name));

/** Whether the matcher's reading of this CID is surely gemmi's: no elements, alternate locations or wildcards. */
const matchedHere = (cid: ParsedCid): boolean => !cid.elements && !cid.altLocs && !hasWildcard(cid.atomNames) && !hasWildcard(cid.resNames);

/** Call fn for each atom the CID selects. */
const forEachAtom = (index: AtomIndex, cid: ParsedCid, fn: (i: number) => void) => {
    const { atoms, byChain } = index;
    if (cid.chains && !cid.chains.negate) {
        for (const chain of cid.chains.names) {
            const entry = byChain.get(chain);
            if (!entry) continue;
            const { order, seqNums } = entry;
            const start = cid.range ? lowerBound(seqNums, cid.range.lo) : 0;
            const end = cid.range ? lowerBound(seqNums, cid.range.hi + 1) : order.length;
            for (let k = start; k < end; k++) if (cidMatchesAtom(cid, atoms[order[k]])) fn(order[k]);
        }
        return;
    }
    for (let i = 0; i < atoms.length; i++) if (cidMatchesAtom(cid, atoms[i])) fn(i);
};

/**
 * Each atom's colour (RGBA, 4 per atom of `records`), as Coot's M2T applies colour rules (ColorScheme::colorForAtom):
 * in order, the last rule whose selection holds the atom wins, and an atom no rule selects is white. `resolveCid`
 * gives the atoms of a CID the matcher leaves to gemmi; they are found in `records` by serial number. The browser
 * gets a turn every 10 ms or so.
 */
export const colourAtomsByRules = async (
    records: readonly moorhen.AtomInfo[],
    rules: readonly AtomColourRule[],
    resolveCid: (cid: string) => Promise<readonly moorhen.AtomInfo[]>
): Promise<Float32Array> => {
    const colours = new Float32Array(4 * records.length).fill(1);
    if (rules.length === 0 || records.length === 0) return colours;
    const index = indexAtoms(records);
    let bySerial: Map<number, number> | null = null;
    let slice = performance.now();
    for (const rule of rules) {
        if (!rule.cid) continue;
        if (performance.now() - slice > 10) {
            await yieldToBrowser();
            slice = performance.now();
        }
        const r = rule.rgba[0],
            g = rule.rgba[1],
            b = rule.rgba[2],
            a = rule.rgba[3] ?? 1;
        const apply = (i: number) => {
            colours[4 * i] = r;
            colours[4 * i + 1] = g;
            colours[4 * i + 2] = b;
            colours[4 * i + 3] = a;
        };
        const parsed = parseMultiCid(rule.cid);
        if (parsed && parsed.every(matchedHere)) {
            for (const cid of parsed) forEachAtom(index, cid, apply);
            continue;
        }
        if (!bySerial) {
            bySerial = new Map();
            records.forEach((record, i) => bySerial!.set(record.serial, i));
        }
        for (const atom of await resolveCid(rule.cid)) {
            const i = bySerial.get(atom.serial);
            if (i !== undefined) apply(i);
        }
    }
    return colours;
};
