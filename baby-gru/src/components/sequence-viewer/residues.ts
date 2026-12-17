/**
 * What identifies a residue in the sequence viewer - molecule, chain, number and insertion code - and the reading
 * of the CIDs that name one. No React, no DOM.
 */

/** The key of a residue: what the viewer's colours and its index of residue boxes are looked up by. */
export const residueKey = (molNo: number, chain: string, resNum: number, insCode: string = ""): string =>
    `${molNo}|${chain}|${resNum}|${insCode ?? ""}`;

/**
 * The order of two residues of a chain as a CID range reads it (and gemmi, and MMDB): by number, then by
 * insertion code with none first. So 10-20 holds 10A but not 20A.
 */
export const compareResidueIds = (numA: number, insA: string, numB: number, insB: string): number => {
    if (numA !== numB) return numA - numB;
    const a = insA ?? "";
    const b = insB ?? "";
    return a === b ? 0 : a < b ? -1 : 1;
};

/** "100", "100A", "100.A", "100(TYR)", "100A(TYR)", "100.A(TYR)" and Coot's "100(TYR).A": the residue part of a CID. */
const RESIDUE_PART = /^\s*(-?\d+)(?:\.?([A-Za-z]))?(?:\(([^)]*)\))?(?:\.([A-Za-z0-9]))?/;

export type ResidueId = {
    chain: string;
    resNum: number;
    insCode: string;
    /** null: the CID does not name it */
    resName: string | null;
};

/**
 * The residue a CID names ("/1/A/100.A(TYR)/CA", "//A/100A(TYR)/"...), or the first one of a range; null if it
 * names none. The insertion code is read wherever it is written: gemmi writes it right after the number, MMDB
 * after a dot, Coot after the residue name.
 */
export const parseResidueCid = (cid: string | null | undefined): ResidueId | null => {
    if (!cid) return null;
    const tokens = cid.split("/");
    // ["", model, chain, residue, atom]
    if (tokens.length < 4) return null;
    const match = RESIDUE_PART.exec(tokens[3]);
    if (!match) return null;
    return {
        chain: tokens[2],
        resNum: parseInt(match[1], 10),
        insCode: match[2] ?? match[4] ?? "",
        resName: match[3] ?? null,
    };
};

/** A residue number with its insertion code, as a CID has it: "100", "100.A". */
export const residueNumberCid = (resNum: number, insCode: string = ""): string => (insCode ? `${resNum}.${insCode}` : `${resNum}`);

/**
 * A CID with its insertion codes written after a dot ("100A" to "100.A"), each part of a "||" list on its own:
 * gemmi reads both, the CID matcher (ribbons/cidMatcher.ts) only the dotted one. Residue names are left alone.
 */
export const dottedInsCodes = (cid: string): string =>
    cid
        .split("||")
        .map(part => {
            const tokens = part.split("/");
            if (tokens.length < 4) return part;
            const paren = tokens[3].indexOf("(");
            const numbers = paren < 0 ? tokens[3] : tokens[3].slice(0, paren);
            const rest = paren < 0 ? "" : tokens[3].slice(paren);
            tokens[3] = numbers.replace(/(\d)([A-Za-z])/g, "$1.$2") + rest;
            return tokens.join("/");
        })
        .join("||");

/** Residues gemmi's table may not hold, or that are common enough not to ask it. */
const ONE_LETTER_CODES: Record<string, string> = {
    ALA: "A",
    ARG: "R",
    ASN: "N",
    ASP: "D",
    CYS: "C",
    GLN: "Q",
    GLU: "E",
    GLY: "G",
    HIS: "H",
    ILE: "I",
    LEU: "L",
    LYS: "K",
    MET: "M",
    PHE: "F",
    PRO: "P",
    SER: "S",
    THR: "T",
    TRP: "W",
    TYR: "Y",
    VAL: "V",
    MSE: "M",
    SEC: "U",
    PYL: "O",
    UNK: "X",
};

const oneLetterCodeCache = new Map<string, string>();

/**
 * The one-letter code to show for a residue the sequence came without one for: a modified residue's is its
 * parent's (MSE: M, SEP: S, 5MC: C), from gemmi's table of residues when gemmi is loaded; "X" for one nobody knows.
 */
export const oneLetterCode = (resName: string | null | undefined): string => {
    const name = (resName ?? "").trim().toUpperCase();
    if (!name) return "X";
    const cached = oneLetterCodeCache.get(name);
    if (cached) return cached;
    let code = ONE_LETTER_CODES[name];
    // Without gemmi (not loaded yet, or a test) the answer is not kept: it may know the residue later
    let known = !!code;
    if (!code) {
        try {
            const gemmi = typeof window !== "undefined" ? window.gemmiModule : undefined;
            const info = gemmi?.find_tabulated_residue?.(name);
            if (info) {
                known = true;
                // Lower case in gemmi's table: a modified residue, named after its parent
                const letter = info.found() ? String.fromCharCode(info.one_letter_code).trim().toUpperCase() : "";
                info.delete?.();
                if (/^[A-Z]$/.test(letter)) code = letter;
            }
        } catch (err) {
            console.warn(`Sequence viewer: no one-letter code from gemmi for ${name}`, err);
        }
    }
    code = code ?? "X";
    if (known) oneLetterCodeCache.set(name, code);
    return code;
};
