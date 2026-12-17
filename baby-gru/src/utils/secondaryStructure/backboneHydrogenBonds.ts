/**
 * Hydrogen bonds between backbone N-H and C=O groups, by the electrostatic model of Kabsch & Sander
 * (Biopolymers 1983, 22, 2577): partial charges +q1, -q1 on C, O and -q2, +q2 on N, H, with
 *
 *     E = q1 q2 f (1/r(ON) + 1/r(CH) - 1/r(OH) - 1/r(CN)),   q1 = 0.42 e, q2 = 0.20 e, f = 332 Å kcal/mol/e²
 *
 * and a bond where E is below -0.5 kcal/mol. The hydrogen is not read from the file: it is put 1 Å from N,
 * pointing the way the previous residue's O=C does, so that the result does not depend on whether the model
 * has hydrogens.
 *
 * Written from the publication. Residues of every chain are searched together, so sheets across chains are
 * found.
 */
import { Backbone, distance, hasAtom } from "./backbone";
import { HydrogenBond, HydrogenBondAtom } from "./hydrogenBonds";

/** q1 q2 f, kcal Å / mol. */
const COUPLING = 0.42 * 0.2 * 332;
/** Below this, kcal/mol, a hydrogen bond. */
export const HYDROGEN_BOND_ENERGY = -0.5;
/** Atoms closer than this (Å) are taken for a clash: the energy is set to LOWEST_ENERGY rather than diverging. */
const CLASH = 0.5;
const LOWEST_ENERGY = -9.9;
/** Only residues with alpha carbons within this (Å) are tested. */
const CA_REACH = 9.0;
const NH_BOND = 1.0;

/** Residues whose backbone N carries no hydrogen. */
const NO_AMIDE_HYDROGEN = new Set(["PRO", "HYP", "DPR"]);

export type BackboneHydrogenBonds = {
    count: number;
    /** Per bond, strongest first for each donor: the residue of the N-H, the residue of the C=O, kcal/mol. */
    donor: Int32Array;
    acceptor: Int32Array;
    energy: Float32Array;
    /** Residue d's bonds as donor are donorStart[d] to donorStart[d + 1] (not included). */
    donorStart: Int32Array;
    /** The same bonds ordered by acceptor, strongest first: indices into donor / acceptor / energy. */
    byAcceptor: Int32Array;
    acceptorStart: Int32Array;
    /** The amide hydrogen placed on each residue, 3 per residue; NaN where there is none. */
    hydrogen: Float64Array;
};

export type BackboneHydrogenBondOptions = {
    /** Keep interactions below this energy (kcal/mol). Default HYDROGEN_BOND_ENERGY; raise it to list weaker ones. */
    maxEnergy?: number;
};

/** The amide hydrogens: 1 Å from N along the previous residue's O to C direction. */
const placeHydrogens = (b: Backbone): Float64Array => {
    const count = b.residues.length;
    const h = new Float64Array(3 * count).fill(NaN);
    for (let i = 1; i < count; i++) {
        if (!b.linked[i - 1] || NO_AMIDE_HYDROGEN.has(b.residues[i].resName)) continue;
        if (!hasAtom(b.n, i) || !hasAtom(b.c, i - 1) || !hasAtom(b.o, i - 1)) continue;
        const p = 3 * (i - 1);
        const dx = b.c[p] - b.o[p],
            dy = b.c[p + 1] - b.o[p + 1],
            dz = b.c[p + 2] - b.o[p + 2];
        const length = Math.hypot(dx, dy, dz);
        if (!(length > 0)) continue;
        h[3 * i] = b.n[3 * i] + (NH_BOND * dx) / length;
        h[3 * i + 1] = b.n[3 * i + 1] + (NH_BOND * dy) / length;
        h[3 * i + 2] = b.n[3 * i + 2] + (NH_BOND * dz) / length;
    }
    return h;
};

/** Kabsch & Sander's energy between the N-H of `donor` and the C=O of `acceptor`; NaN if an atom is missing. */
export const backboneHydrogenBondEnergy = (b: Backbone, hydrogen: Float64Array, donor: number, acceptor: number): number => {
    if (!hasAtom(hydrogen, donor) || !hasAtom(b.c, acceptor) || !hasAtom(b.o, acceptor)) return NaN;
    const on = distance(b.o, acceptor, b.n, donor);
    const ch = distance(b.c, acceptor, hydrogen, donor);
    const oh = distance(b.o, acceptor, hydrogen, donor);
    const cn = distance(b.c, acceptor, b.n, donor);
    if (on < CLASH || ch < CLASH || oh < CLASH || cn < CLASH) return LOWEST_ENERGY;
    return Math.max(LOWEST_ENERGY, COUPLING * (1 / on + 1 / ch - 1 / oh - 1 / cn));
};

export const findBackboneHydrogenBonds = (b: Backbone, options: BackboneHydrogenBondOptions = {}): BackboneHydrogenBonds => {
    const maxEnergy = options.maxEnergy ?? HYDROGEN_BOND_ENERGY;
    const count = b.residues.length;
    const hydrogen = placeHydrogens(b);

    // Models never see each other.
    const model = new Int32Array(count);
    for (let i = 1; i < count; i++) model[i] = b.residues[i].model === b.residues[i - 1].model ? model[i - 1] : model[i - 1] + 1;

    // Alpha carbons in cells of CA_REACH: a residue's partners are in its cell or one of the 26 around it.
    let minX = Infinity,
        minY = Infinity,
        minZ = Infinity;
    for (let i = 0; i < count; i++) {
        minX = Math.min(minX, b.ca[3 * i]);
        minY = Math.min(minY, b.ca[3 * i + 1]);
        minZ = Math.min(minZ, b.ca[3 * i + 2]);
    }
    // Cell coordinates start at 1, so that a neighbour's are never negative; 2^17 cells a side is over 10^6 Å.
    const SIDE = 131072;
    const cellOf = (i: number, axis: number, min: number) => 1 + Math.floor((b.ca[3 * i + axis] - min) / CA_REACH);
    const cells = new Map<number, number[]>();
    const cx = new Int32Array(count),
        cy = new Int32Array(count),
        cz = new Int32Array(count);
    for (let i = 0; i < count; i++) {
        cx[i] = cellOf(i, 0, minX);
        cy[i] = cellOf(i, 1, minY);
        cz[i] = cellOf(i, 2, minZ);
        const key = (cx[i] * SIDE + cy[i]) * SIDE + cz[i];
        const cell = cells.get(key);
        if (cell) cell.push(i);
        else cells.set(key, [i]);
    }

    const donors: number[] = [],
        acceptors: number[] = [],
        energies: number[] = [];
    const test = (donor: number, acceptor: number) => {
        // The N-H of a residue and the C=O of the one before are one peptide group.
        if (acceptor === donor - 1 && b.linked[acceptor]) return;
        const e = backboneHydrogenBondEnergy(b, hydrogen, donor, acceptor);
        if (e < maxEnergy) {
            donors.push(donor);
            acceptors.push(acceptor);
            energies.push(e);
        }
    };
    const reach2 = CA_REACH * CA_REACH;
    for (let i = 0; i < count; i++) {
        const x = b.ca[3 * i],
            y = b.ca[3 * i + 1],
            z = b.ca[3 * i + 2];
        for (let dx = -1; dx <= 1; dx++)
            for (let dy = -1; dy <= 1; dy++)
                for (let dz = -1; dz <= 1; dz++) {
                    const cell = cells.get(((cx[i] + dx) * SIDE + cy[i] + dy) * SIDE + cz[i] + dz);
                    if (!cell) continue;
                    for (const j of cell) {
                        if (j <= i || model[j] !== model[i]) continue;
                        const ex = b.ca[3 * j] - x,
                            ey = b.ca[3 * j + 1] - y,
                            ez = b.ca[3 * j + 2] - z;
                        if (ex * ex + ey * ey + ez * ez >= reach2) continue;
                        test(i, j);
                        test(j, i);
                    }
                }
    }

    // By donor, strongest first; then the same by acceptor.
    const total = donors.length;
    const order = Array.from({ length: total }, (_, k) => k).sort(
        (p, q) => donors[p] - donors[q] || energies[p] - energies[q] || acceptors[p] - acceptors[q]
    );
    const bonds: BackboneHydrogenBonds = {
        count: total,
        donor: new Int32Array(total),
        acceptor: new Int32Array(total),
        energy: new Float32Array(total),
        donorStart: new Int32Array(count + 1),
        byAcceptor: new Int32Array(total),
        acceptorStart: new Int32Array(count + 1),
        hydrogen,
    };
    order.forEach((from, k) => {
        bonds.donor[k] = donors[from];
        bonds.acceptor[k] = acceptors[from];
        bonds.energy[k] = energies[from];
        bonds.donorStart[donors[from] + 1]++;
        bonds.acceptorStart[acceptors[from] + 1]++;
    });
    for (let i = 0; i < count; i++) {
        bonds.donorStart[i + 1] += bonds.donorStart[i];
        bonds.acceptorStart[i + 1] += bonds.acceptorStart[i];
    }
    const sorted = Array.from({ length: total }, (_, k) => k).sort(
        (p, q) => bonds.acceptor[p] - bonds.acceptor[q] || bonds.energy[p] - bonds.energy[q] || bonds.donor[p] - bonds.donor[q]
    );
    bonds.byAcceptor.set(sorted);
    return bonds;
};

const atomOf = (b: Backbone, i: number, atom: string): HydrogenBondAtom => {
    const r = b.residues[i];
    return { model: r.model, chain: r.chain, seqNum: r.seqNum, insCode: r.insCode, resName: r.resName, atom };
};

/** The bonds as Moorhen's hydrogen bond records (hydrogenBonds.ts), for annotation and drawing. */
export const backboneHydrogenBondRecords = (
    b: Backbone,
    bonds: BackboneHydrogenBonds,
    maxEnergy = HYDROGEN_BOND_ENERGY
): HydrogenBond[] => {
    const records: HydrogenBond[] = [];
    for (let k = 0; k < bonds.count; k++) {
        if (!(bonds.energy[k] < maxEnergy)) continue;
        const d = bonds.donor[k],
            a = bonds.acceptor[k];
        const h: [number, number, number] = [bonds.hydrogen[3 * d], bonds.hydrogen[3 * d + 1], bonds.hydrogen[3 * d + 2]];
        // The angle at the hydrogen, between its bonds to N and to O.
        const toN = [b.n[3 * d] - h[0], b.n[3 * d + 1] - h[1], b.n[3 * d + 2] - h[2]];
        const toO = [b.o[3 * a] - h[0], b.o[3 * a + 1] - h[1], b.o[3 * a + 2] - h[2]];
        const cos = (toN[0] * toO[0] + toN[1] * toO[1] + toN[2] * toO[2]) / (Math.hypot(...toN) * Math.hypot(...toO));
        records.push({
            kind: "backbone",
            donor: atomOf(b, d, "N"),
            acceptor: atomOf(b, a, "O"),
            hydrogen: h,
            distance: distance(b.n, d, b.o, a),
            hydrogenDistance: Math.hypot(...toO),
            angle: (Math.acos(Math.max(-1, Math.min(1, cos))) * 180) / Math.PI,
            energy: bonds.energy[k],
        });
    }
    return records;
};
