/**
 * A molecule's protein backbone, found from its atoms: per residue the N, CA, C and O positions, and
 * which residues are bonded to the next one. This is all the secondary structure assignment
 * (secondaryStructure.ts) and the backbone hydrogen bonds (backboneHydrogenBonds.ts) read.
 *
 * Depends on coordinates only. Residues are known as the ribbon trace knows them (ribbonTrace.ts: model, chain,
 * number and insertion code - backboneResidueKey), and chosen the same way but for two cases, given at
 * buildBackbone.
 */
import { AMINO_ACIDS, TraceAtomInfo, better, parseResNo } from "../ribbons/ribbonTrace";

export type BackboneAtomInfo = TraceAtomInfo;

export type BackboneResidue = {
    model: string;
    chain: string;
    seqNum: number;
    insCode: string;
    /** The residue number as gemmi wrote it ("23", "23A"). */
    resNo: string;
    resName: string;
};

export type Backbone = {
    residues: BackboneResidue[];
    /** Positions, 3 per residue; NaN where the residue has no such atom. */
    n: Float64Array;
    ca: Float64Array;
    c: Float64Array;
    o: Float64Array;
    /**
     * Per residue: 1 if it is bonded to the next residue in the list (same model and chain, and a peptide bond
     * C-N no longer than PEPTIDE_BOND; where either atom is missing, alpha carbons no further than CA_CA apart).
     */
    linked: Uint8Array;
    /** Per residue: the number of its run of linked residues. "i to j without a break" is run[i] === run[j]. */
    run: Int32Array;
};

/** A C-N distance over this is a chain break (as DSSP has it). */
export const PEPTIDE_BOND = 2.5;
/** Consecutive alpha carbons over this are a chain break, where the C-N bond cannot be measured (as the ribbon trace). */
export const CA_CA = 4.2;

const WANTED = new Set(["N", "CA", "C", "O"]);

const present = (xyz: Float64Array, i: number) => !Number.isNaN(xyz[3 * i]);

export const distance = (a: Float64Array, i: number, b: Float64Array, j: number): number =>
    Math.hypot(a[3 * i] - b[3 * j], a[3 * i + 1] - b[3 * j + 1], a[3 * i + 2] - b[3 * j + 2]);

/** The key the ribbons know a residue by. */
export const backboneResidueKey = (r: { model: string; chain: string; seqNum: number; insCode: string }): string =>
    `${r.model}/${r.chain}/${r.seqNum}${r.insCode}`;

/** Which residues are bonded to the next, and the runs that makes. */
const link = (backbone: Backbone) => {
    const { residues } = backbone;
    backbone.linked.fill(0);
    let run = 0;
    for (let k = 0; k < residues.length; k++) {
        backbone.run[k] = run;
        const a = residues[k],
            b = residues[k + 1];
        let linked = false;
        if (b && a.model === b.model && a.chain === b.chain) {
            if (present(backbone.c, k) && present(backbone.n, k + 1)) linked = distance(backbone.c, k, backbone.n, k + 1) <= PEPTIDE_BOND;
            else linked = distance(backbone.ca, k, backbone.ca, k + 1) <= CA_CA;
        }
        if (linked) backbone.linked[k] = 1;
        else run++;
    }
};

/**
 * The backbone from a molecule's atoms (in file order: a residue's atoms together).
 *
 * - One position per atom name: no alternate location first, then A, then the most occupied.
 * - Where a position has two kinds of residue (microheterogeneity: the same number, two names), the first.
 * - A residue is an amino acid by its name, or by having N, CA and C. A ligand can have those too
 *   (methotrexate does): one that is bonded to no neighbour and has no amino acid's name is left out.
 */
export const buildBackbone = (atoms: ArrayLike<BackboneAtomInfo>): Backbone => {
    type Found = { residue: BackboneResidue; atoms: Map<string, BackboneAtomInfo> };
    let found: Found[] = [];

    const total = atoms.length;
    let i = 0;
    while (i < total) {
        const first = atoms[i];
        const named = new Map<string, BackboneAtomInfo>();
        let j = i;
        while (
            j < total &&
            atoms[j].res_no === first.res_no &&
            atoms[j].chain_id === first.chain_id &&
            atoms[j].mol_name === first.mol_name &&
            atoms[j].res_name === first.res_name
        ) {
            const a = atoms[j];
            if (WANTED.has(a.name) && better(a, named.get(a.name))) named.set(a.name, a);
            j++;
        }
        i = j;
        const alpha = named.get("CA");
        // A calcium ion is "CA" too.
        if (!alpha || alpha.element.toUpperCase() !== "C") continue;
        if (!AMINO_ACIDS.has(first.res_name) && !(named.has("N") && named.has("C"))) continue;
        const last = found[found.length - 1]?.residue;
        if (last && last.resNo === first.res_no && last.chain === first.chain_id && last.model === first.mol_name) continue;
        const { seqNum, insCode } = parseResNo(first.res_no);
        found.push({
            residue: { model: first.mol_name, chain: first.chain_id, seqNum, insCode, resNo: first.res_no, resName: first.res_name },
            atoms: named,
        });
    }

    const fill = (): Backbone => {
        const count = found.length;
        const backbone: Backbone = {
            residues: found.map(f => f.residue),
            n: new Float64Array(3 * count).fill(NaN),
            ca: new Float64Array(3 * count).fill(NaN),
            c: new Float64Array(3 * count).fill(NaN),
            o: new Float64Array(3 * count).fill(NaN),
            linked: new Uint8Array(count),
            run: new Int32Array(count),
        };
        const put = (to: Float64Array, k: number, a: BackboneAtomInfo | undefined) => {
            if (a) to.set([a.x, a.y, a.z], 3 * k);
        };
        found.forEach((f, k) => {
            put(backbone.n, k, f.atoms.get("N"));
            put(backbone.ca, k, f.atoms.get("CA"));
            put(backbone.c, k, f.atoms.get("C"));
            put(backbone.o, k, f.atoms.get("O"));
        });
        link(backbone);
        return backbone;
    };

    const backbone = fill();
    const alone = (k: number) => !backbone.linked[k] && !(k > 0 && backbone.linked[k - 1]);
    const kept = found.filter((f, k) => AMINO_ACIDS.has(f.residue.resName) || !alone(k));
    if (kept.length === found.length) return backbone;
    found = kept;
    return fill();
};

export const hasAtom = present;
