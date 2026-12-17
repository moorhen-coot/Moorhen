/**
 * The traces ribbons are drawn along, found from a molecule's atoms: per model and chain, runs of
 * amino acids (through their CAs) and of nucleotides (through their C3's) with no break.
 *
 * Depends on coordinates only, so a molecule's trace can be kept until its atoms change.
 */

/** The fields of Moorhen's AtomInfo this needs. */
export type TraceAtomInfo = {
    x: number;
    y: number;
    z: number;
    name: string;
    element: string;
    occupancy?: number;
    alt_loc?: string;
    mol_name: string;
    chain_id: string;
    res_no: string;
    res_name: string;
};

export type TraceResidue = {
    model: string;
    chain: string;
    seqNum: number;
    insCode: string;
    /** The residue number as gemmi wrote it ("23", "23A"). */
    resNo: string;
    resName: string;
    /** "/1/A/23(ALA)", or "/1/A/23(ALA).B" with an insertion code - as Coot names owners. */
    cid: string;
    /** The guide atom (CA or C3'), for matching selections at atom level. */
    guideName: string;
    guideElement: string;
    guideAltLoc: string;
};

export type TraceSegment = {
    model: string;
    chain: string;
    kind: "protein" | "nucleic";
    residues: TraceResidue[];
    /** Guide atom positions, 3 per residue. */
    guide: Float64Array;
    /** Middle of the O3'(i-1)-P(i) link per residue (NaN where none), for nucleotides. */
    boundaryPoints?: Float64Array;
    /**
     * For nucleotides, per residue, the positions of the sugar and base atoms the bases are drawn from
     * (ribbonBases.ts), by name ("C1'", "N9"...); "*" in old-style names is written "'".
     */
    nucleotideAtoms?: NucleotideAtoms[];
};

export type RibbonTrace = {
    segments: TraceSegment[];
    residueCount: number;
};

/** Consecutive alpha carbons further apart than this are a chain break. Coot uses 4.1. */
const PROTEIN_BREAK = 4.2;
/** And consecutive C3' atoms. Coot uses 8.0. */
const NUCLEIC_BREAK = 8.0;

export const AMINO_ACIDS = new Set([
    "ALA",
    "ARG",
    "ASN",
    "ASP",
    "CYS",
    "GLN",
    "GLU",
    "GLY",
    "HIS",
    "ILE",
    "LEU",
    "LYS",
    "MET",
    "PHE",
    "PRO",
    "SER",
    "THR",
    "TRP",
    "TYR",
    "VAL",
    "MSE",
    "SEC",
    "PYL",
    "UNK",
    "TPO",
    "SEP",
    "PTR",
    "THP",
    "MLY",
    "HYP",
    "CSO",
    "KCX",
]);

/** Prefer no altloc, then A, then the most occupied. */
export const better = (candidate: TraceAtomInfo, current: TraceAtomInfo | undefined): boolean => {
    if (!current) return true;
    const ca = candidate.alt_loc ?? "",
        cu = current.alt_loc ?? "";
    if (cu === "") return false;
    if (ca === "") return true;
    if (cu === "A") return false;
    if (ca === "A") return true;
    return (candidate.occupancy ?? 0) > (current.occupancy ?? 0);
};

export const parseResNo = (resNo: string): { seqNum: number; insCode: string } => {
    const m = /^\s*(-?\d+)\s*([A-Za-z]?)\s*$/.exec(resNo);
    if (!m) return { seqNum: parseInt(resNo, 10) || 0, insCode: "" };
    return { seqNum: parseInt(m[1], 10), insCode: m[2] };
};

type ResidueAtoms = Map<string, TraceAtomInfo>;

/** A nucleotide's sugar and base atoms by name, x y z each. */
export type NucleotideAtoms = Record<string, [number, number, number]>;

/** The atoms of a nucleotide its bases are drawn from: the sugar ring and the base's ring and substituent atoms. */
const NUCLEOTIDE_ATOMS = [
    "O4'",
    "C1'",
    "C2'",
    "C3'",
    "C4'",
    "N1",
    "C2",
    "N3",
    "C4",
    "C5",
    "C6",
    "N7",
    "C8",
    "N9",
    "O2",
    "O4",
    "N4",
    "O6",
    "N6",
    "N2",
    "C5M",
    "C7",
];

const WANTED = new Set(["CA", "N", "C", "O", "C3*", "P", "O3'", "O3*", "O4*", "C1*", "C2*", "C4*", ...NUCLEOTIDE_ATOMS]);

export const buildRibbonTrace = (atoms: ArrayLike<TraceAtomInfo>): RibbonTrace => {
    const segments: TraceSegment[] = [];
    let residueCount = 0;

    let current: TraceSegment | null = null;
    let guide: number[] = [];
    let bpoints: number[] = [];
    let nucleotideAtoms: NucleotideAtoms[] = [];
    let lastGuide: [number, number, number] | null = null;
    let lastO3: TraceAtomInfo | undefined;

    const finish = () => {
        if (current && current.residues.length > 0) {
            current.guide = Float64Array.from(guide);
            if (current.kind === "nucleic") {
                current.boundaryPoints = Float64Array.from(bpoints);
                current.nucleotideAtoms = nucleotideAtoms;
            }
            segments.push(current);
            residueCount += current.residues.length;
        }
        current = null;
        guide = [];
        bpoints = [];
        nucleotideAtoms = [];
        lastGuide = null;
        lastO3 = undefined;
    };

    const addResidue = (first: TraceAtomInfo, residueAtoms: ResidueAtoms) => {
        const ca = residueAtoms.get("CA");
        const c3 = residueAtoms.get("C3'") ?? residueAtoms.get("C3*");
        let kind: "protein" | "nucleic" | null = null;
        let g: TraceAtomInfo | undefined;
        if (
            ca &&
            ca.element.toUpperCase() === "C" &&
            (AMINO_ACIDS.has(first.res_name) || (residueAtoms.has("N") && residueAtoms.has("C")))
        ) {
            kind = "protein";
            g = ca;
        } else if (c3) {
            kind = "nucleic";
            g = c3;
        }
        if (!kind || !g) {
            finish();
            return;
        }
        const pos: [number, number, number] = [g.x, g.y, g.z];
        const breakDistance = kind === "protein" ? PROTEIN_BREAK : NUCLEIC_BREAK;
        if (
            !current ||
            current.kind !== kind ||
            current.chain !== first.chain_id ||
            current.model !== first.mol_name ||
            !lastGuide ||
            Math.hypot(pos[0] - lastGuide[0], pos[1] - lastGuide[1], pos[2] - lastGuide[2]) > breakDistance
        ) {
            finish();
            current = { model: first.mol_name, chain: first.chain_id, kind, residues: [], guide: new Float64Array(0) };
        }
        const { seqNum, insCode } = parseResNo(first.res_no);
        current.residues.push({
            model: first.mol_name,
            chain: first.chain_id,
            seqNum,
            insCode,
            resNo: first.res_no,
            resName: first.res_name,
            cid: `/${first.mol_name}/${first.chain_id}/${seqNum}(${first.res_name})${insCode ? "." + insCode : ""}`,
            guideName: g.name,
            guideElement: g.element,
            guideAltLoc: g.alt_loc ?? "",
        });
        guide.push(pos[0], pos[1], pos[2]);
        if (kind === "nucleic") {
            const p = residueAtoms.get("P");
            if (lastO3 && p && Math.hypot(p.x - lastO3.x, p.y - lastO3.y, p.z - lastO3.z) < 2.5) {
                bpoints.push(0.5 * (p.x + lastO3.x), 0.5 * (p.y + lastO3.y), 0.5 * (p.z + lastO3.z));
            } else {
                bpoints.push(NaN, NaN, NaN);
            }
            lastO3 = residueAtoms.get("O3'") ?? residueAtoms.get("O3*");
            const named: NucleotideAtoms = {};
            for (const name of NUCLEOTIDE_ATOMS) {
                const a = residueAtoms.get(name) ?? (name.endsWith("'") ? residueAtoms.get(name.slice(0, -1) + "*") : undefined);
                if (a) named[name] = [a.x, a.y, a.z];
            }
            nucleotideAtoms.push(named);
        }
        lastGuide = pos;
    };

    const n = atoms.length;
    let i = 0;
    while (i < n) {
        const first = atoms[i];
        const residueAtoms: ResidueAtoms = new Map();
        let j = i;
        while (
            j < n &&
            atoms[j].res_no === first.res_no &&
            atoms[j].chain_id === first.chain_id &&
            atoms[j].mol_name === first.mol_name &&
            atoms[j].res_name === first.res_name
        ) {
            const a = atoms[j];
            if (WANTED.has(a.name) && better(a, residueAtoms.get(a.name))) residueAtoms.set(a.name, a);
            j++;
        }
        addResidue(first, residueAtoms);
        i = j;
    }
    finish();
    return { segments, residueCount };
};
