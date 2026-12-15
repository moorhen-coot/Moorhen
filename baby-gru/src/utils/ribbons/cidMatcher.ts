/**
 * MMDB-style atom selections (CIDs), parsed once and matched against residues and atoms in
 * plain TypeScript: /model/chain/residues/atom[element]:altloc.
 *
 * Covers what Moorhen itself writes - "//A", "/1/A/23(ALA)", "//A/10-20", "/*\/*\/*\/*",
 * "//A/23.B", residue names "(ALA,GLY)", atom names, [elements], :altlocs, "!" before a list -
 * and "||" between several. Anything else returns null from parseCid, and the caller is
 * expected to ask gemmi instead, so an unusual CID costs speed, never correctness.
 */

type NameList = { names: Set<string>; negate: boolean } | null;

export type ParsedCid = {
    models: NameList;
    chains: NameList;
    /** Residue number ranges; null for any. Insertion codes: null for any. */
    range: { lo: number; loIns: string | null; hi: number; hiIns: string | null } | null;
    resNames: NameList;
    atomNames: NameList;
    elements: NameList;
    altLocs: NameList;
};

const parseList = (text: string): NameList | undefined => {
    let t = text.trim();
    if (t === "" || t === "*") return null;
    let negate = false;
    if (t.startsWith("!")) {
        negate = true;
        t = t.slice(1);
    }
    const names = t.split(",").map(s => s.trim());
    if (names.some(s => s === "" || /[\s/()[\]{}&|^]/.test(s))) return undefined;
    if (!negate && names.includes("*")) return null;
    return { names: new Set(names), negate };
};

const NUMBER = /^-?\d+$/;

/**
 * "23", "23.B", "23.*", "-5", "*" - the number and insertion code, or undefined if not one. As gemmi and MMDB read
 * them, a number alone is the residue with no insertion code (ins ""): "23" is not 23A. Only "*" is any (ins null).
 */
const parseResidueNumber = (text: string): { num: number | null; ins: string | null } | undefined => {
    const t = text.trim();
    if (t === "" || t === "*" || t === "*.*") return { num: null, ins: null };
    const dot = t.indexOf(".");
    const numPart = dot < 0 ? t : t.slice(0, dot);
    const insPart = dot < 0 ? "" : t.slice(dot + 1);
    if (!NUMBER.test(numPart)) return undefined;
    if (!/^[A-Za-z0-9*]?$/.test(insPart)) return undefined;
    return { num: parseInt(numPart, 10), ins: insPart === "*" ? null : insPart };
};

/** Parse a single CID (no "||"); null if it is not in the grammar above. */
export const parseCid = (cid: string): ParsedCid | null => {
    const text = cid.trim();
    if (!text.startsWith("/")) return null;
    const parts = text.split("/");
    // ["", model, chain, residue, atom]
    if (parts.length > 5) return null;
    const [, modelText = "", chainText = "", residueText = "", atomText = ""] = parts;

    // Model 0 is every model, as gemmi and cidModel read it (the sequence viewer writes "/0/A/36-60").
    const models = modelText.trim() === "0" ? null : parseList(modelText);
    const chains = parseList(chainText);
    if (models === undefined || chains === undefined) return null;
    if (models && [...models.names].some(m => !NUMBER.test(m))) return null;

    // Residues: [range][(names)]
    let resNames: NameList = null;
    let rangeText = residueText.trim();
    // Coot writes an insertion code after the name: "23(ALA).B" is "23.B(ALA)".
    const trailingIns = /^(.*)(\([^)]*\))\.([A-Za-z0-9])$/.exec(rangeText);
    if (trailingIns) rangeText = `${trailingIns[1]}.${trailingIns[3]}${trailingIns[2]}`;
    const paren = rangeText.indexOf("(");
    if (paren >= 0) {
        if (!rangeText.endsWith(")")) return null;
        const list = parseList(rangeText.slice(paren + 1, -1));
        if (list === undefined) return null;
        resNames = list;
        rangeText = rangeText.slice(0, paren);
    }
    let range: ParsedCid["range"] = null;
    if (rangeText !== "" && rangeText !== "*" && rangeText !== "*.*") {
        // "a-b" where either may be negative: split on the first "-" that follows a digit or
        // an insertion code.
        const m = /^(-?\d+(?:\.[A-Za-z0-9*]?)?)(?:-(-?\d+(?:\.[A-Za-z0-9*]?)?))?$/.exec(rangeText);
        if (!m) return null;
        const lo = parseResidueNumber(m[1]);
        const hi = m[2] !== undefined ? parseResidueNumber(m[2]) : lo;
        if (!lo || !hi || lo.num === null || hi.num === null) return null;
        range = { lo: lo.num, loIns: lo.ins, hi: hi.num, hiIns: hi.ins };
    }

    // Atoms: names[elements]:altlocs
    let atomNames: NameList = null,
        elements: NameList = null,
        altLocs: NameList = null;
    let a = atomText.trim();
    const colon = a.indexOf(":");
    if (colon >= 0) {
        const list = parseList(a.slice(colon + 1));
        if (list === undefined) return null;
        altLocs = list;
        a = a.slice(0, colon);
    }
    const bracket = a.indexOf("[");
    if (bracket >= 0) {
        if (!a.endsWith("]")) return null;
        const list = parseList(a.slice(bracket + 1, -1));
        if (list === undefined) return null;
        elements = list;
        a = a.slice(0, bracket);
    }
    const names = parseList(a);
    if (names === undefined) return null;
    atomNames = names;

    return { models, chains, range, resNames, atomNames, elements, altLocs };
};

/** Parse "a||b||c"; null if any part is outside the grammar. */
export const parseMultiCid = (cid: string): ParsedCid[] | null => {
    const result: ParsedCid[] = [];
    for (const part of cid.split("||")) {
        if (part.trim() === "") continue;
        const parsed = parseCid(part);
        if (!parsed) return null;
        result.push(parsed);
    }
    return result;
};

const inList = (list: NameList, value: string): boolean => (list === null ? true : list.names.has(value) !== list.negate);

/**
 * Compare residue (num, ins) with a bound; ins null in the bound means "any". Otherwise by number, then insertion
 * code with none ("") first, as gemmi orders them: "128-129" is not 129A, "129-130" is.
 */
const compareResidue = (num: number, ins: string, boundNum: number, boundIns: string | null): number => {
    if (num !== boundNum) return num - boundNum;
    if (boundIns === null) return 0;
    return ins === boundIns ? 0 : ins < boundIns ? -1 : 1;
};

export type MatchAtom = {
    model: string;
    chain: string;
    seqNum: number;
    insCode: string;
    resName: string;
    atomName: string;
    element: string;
    altLoc: string;
};

/** Does the residue part (model, chain, residue) of the CID match? */
export const cidMatchesResidue = (cid: ParsedCid, a: MatchAtom): boolean => {
    if (!inList(cid.models, a.model)) return false;
    if (!inList(cid.chains, a.chain)) return false;
    if (cid.range) {
        if (compareResidue(a.seqNum, a.insCode, cid.range.lo, cid.range.loIns) < 0) return false;
        if (compareResidue(a.seqNum, a.insCode, cid.range.hi, cid.range.hiIns) > 0) return false;
    }
    return inList(cid.resNames, a.resName);
};

/** Does the CID select this atom? */
export const cidMatchesAtom = (cid: ParsedCid, a: MatchAtom): boolean => {
    if (!cidMatchesResidue(cid, a)) return false;
    if (!inList(cid.atomNames, a.atomName)) return false;
    if (!inList(cid.elements, a.element)) return false;
    // An atom with no altloc is selected by any altloc list that is not a negation, as MMDB
    // does for ":A" on a residue without alternatives.
    if (cid.altLocs && a.altLoc !== "") return inList(cid.altLocs, a.altLoc);
    return true;
};

/**
 * If the CID names residues in specific chains by number and nothing else narrows it, the
 * chains and the range: lets a caller look residues up instead of testing every one.
 */
export const indexableCid = (cid: ParsedCid): { chains: string[]; lo: number; hi: number } | null => {
    if (!cid.chains || cid.chains.negate || !cid.range) return null;
    return { chains: [...cid.chains.names], lo: cid.range.lo, hi: cid.range.hi };
};
