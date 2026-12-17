/**
 * "Is there an atom here": the atoms of a model sorted into bins, with the copies a crystal makes
 * of them.
 *
 * A crystal's map holds the density of every copy of the model: the symmetry copies, and all of
 * them again in every cell. The model's atom list holds one. Asking whether a point of the map is
 * near an atom has to count the copies too, or the density of a symmetry mate looks like density
 * nobody has built into. So every atom is put in under every symmetry operation, in fractional
 * coordinates wrapped into the cell, and a point is compared with what is in the bins around it
 * by the shortest way round the cell.
 *
 * For a map that does not repeat (an EM map), or a model with no crystal (a monomer loaded on
 * its own), the atoms are binned as they are.
 */
import { inverse3 } from "@/WebGPUComponents/mapContour/mapContourBox";

/** A symmetry operation on fractional coordinates: x' = rot x + tran (rot row by row). */
export type SymmetryOp = { rot: number[]; tran: [number, number, number] };

export const IDENTITY_OP: SymmetryOp = { rot: [1, 0, 0, 0, 1, 0, 0, 0, 1], tran: [0, 0, 0] };

/** The furthest a lookup can be asked about, Å: its bins are at least this wide. */
export const ATOM_LOOKUP_REACH = 2.5;

/** The most bins along an axis: a huge cell gets wider bins, not more of them. */
const MAX_BINS = 128;

export interface AtomLookup {
    /**
     * Whether an atom, or a copy of one, is within `radius` of the point (world coordinates, Å).
     * @throws If `radius` is more than ATOM_LOOKUP_REACH.
     */
    anyWithin(x: number, y: number, z: number, radius: number): boolean;
}

type Atoms = ArrayLike<{ x: number; y: number; z: number }>;

const checkRadius = (radius: number): void => {
    if (!(radius <= ATOM_LOOKUP_REACH)) throw new Error(`An atom lookup reaches ${ATOM_LOOKUP_REACH} Å, not ${radius}`);
};

/** Points sorted by bin: `starts[bin]` to `starts[bin + 1]` are the bin's points in `points` (three numbers each). */
const sortIntoBins = (points: Float32Array, binOfPoint: Int32Array, binCount: number): { starts: Int32Array; points: Float32Array } => {
    const starts = new Int32Array(binCount + 1);
    for (let index = 0; index < binOfPoint.length; index++) starts[binOfPoint[index] + 1]++;
    for (let bin = 0; bin < binCount; bin++) starts[bin + 1] += starts[bin];
    const next = starts.slice(0, binCount);
    const sorted = new Float32Array(points.length);
    for (let index = 0; index < binOfPoint.length; index++) {
        const to = 3 * next[binOfPoint[index]]++;
        sorted[to] = points[3 * index];
        sorted[to + 1] = points[3 * index + 1];
        sorted[to + 2] = points[3 * index + 2];
    }
    return { starts, points: sorted };
};

/**
 * The atoms of a crystal, with their symmetry copies, in every cell.
 *
 * @param orth - Fractional to orthogonal coordinates, row by row (the map's: MapUnitCellGrid.orth).
 * @param ops - The space group's operations, the identity among them.
 */
const crystalLookup = (atoms: Atoms, orth: number[], ops: SymmetryOp[]): AtomLookup => {
    const toFrac = inverse3(orth);
    // Bins of fractional coordinates. Across an axis the cell is as thick as the spacing of its planes there,
    // and the rows of the inverse are those planes' normals: so many bins that each is at least the reach thick.
    const bins = [0, 1, 2].map(axis => {
        const planeSpacing = 1 / Math.hypot(toFrac[3 * axis], toFrac[3 * axis + 1], toFrac[3 * axis + 2]);
        return Math.max(1, Math.min(MAX_BINS, Math.floor(planeSpacing / ATOM_LOOKUP_REACH)));
    });
    const wrap01 = (value: number): number => value - Math.floor(value);
    const binOf = (fraction: number, axis: number): number => Math.min(bins[axis] - 1, Math.floor(fraction * bins[axis]));
    const keyOf = (i: number, j: number, k: number): number => (k * bins[1] + j) * bins[0] + i;

    const copies = atoms.length * ops.length;
    const fractions = new Float32Array(3 * copies);
    const binOfCopy = new Int32Array(copies);
    let copy = 0;
    for (let index = 0; index < atoms.length; index++) {
        const { x, y, z } = atoms[index];
        const fu = toFrac[0] * x + toFrac[1] * y + toFrac[2] * z;
        const fv = toFrac[3] * x + toFrac[4] * y + toFrac[5] * z;
        const fw = toFrac[6] * x + toFrac[7] * y + toFrac[8] * z;
        for (const { rot, tran } of ops) {
            // Float32 can round a fraction just under 1 up to it: such a point is at 0 of the next cell
            const u = Math.fround(wrap01(rot[0] * fu + rot[1] * fv + rot[2] * fw + tran[0])) % 1;
            const v = Math.fround(wrap01(rot[3] * fu + rot[4] * fv + rot[5] * fw + tran[1])) % 1;
            const w = Math.fround(wrap01(rot[6] * fu + rot[7] * fv + rot[8] * fw + tran[2])) % 1;
            fractions[3 * copy] = u;
            fractions[3 * copy + 1] = v;
            fractions[3 * copy + 2] = w;
            binOfCopy[copy++] = keyOf(binOf(u, 0), binOf(v, 1), binOf(w, 2));
        }
    }
    const { starts, points } = sortIntoBins(fractions, binOfCopy, bins[0] * bins[1] * bins[2]);

    // The bins to look in along an axis: the point's own and the one each side, round the cell, each once
    const around = [0, 1, 2].map(axis => {
        const n = bins[axis];
        const all = Array.from({ length: n }, (_, index) => index);
        return n <= 3 ? all.map(() => all) : all.map(bin => [(bin + n - 1) % n, bin, (bin + 1) % n]);
    });

    return {
        anyWithin(x: number, y: number, z: number, radius: number): boolean {
            checkRadius(radius);
            const u = wrap01(toFrac[0] * x + toFrac[1] * y + toFrac[2] * z);
            const v = wrap01(toFrac[3] * x + toFrac[4] * y + toFrac[5] * z);
            const w = wrap01(toFrac[6] * x + toFrac[7] * y + toFrac[8] * z);
            const limit = radius * radius;
            for (const k of around[2][binOf(w, 2)]) {
                for (const j of around[1][binOf(v, 1)]) {
                    for (const i of around[0][binOf(u, 0)]) {
                        const key = keyOf(i, j, k);
                        for (let index = 3 * starts[key]; index < 3 * starts[key + 1]; index += 3) {
                            // The shortest way round the cell
                            let du = points[index] - u;
                            let dv = points[index + 1] - v;
                            let dw = points[index + 2] - w;
                            du -= Math.round(du);
                            dv -= Math.round(dv);
                            dw -= Math.round(dw);
                            const dx = orth[0] * du + orth[1] * dv + orth[2] * dw;
                            const dy = orth[3] * du + orth[4] * dv + orth[5] * dw;
                            const dz = orth[6] * du + orth[7] * dv + orth[8] * dw;
                            if (dx * dx + dy * dy + dz * dz < limit) return true;
                        }
                    }
                }
            }
            return false;
        },
    };
};

/** The atoms as they are: no copies. */
const plainLookup = (atoms: Atoms): AtomLookup => {
    const binned = new Map<string, number[]>();
    const binOf = (value: number): number => Math.floor(value / ATOM_LOOKUP_REACH);
    for (let index = 0; index < atoms.length; index++) {
        const { x, y, z } = atoms[index];
        const key = `${binOf(x)},${binOf(y)},${binOf(z)}`;
        const bin = binned.get(key);
        if (bin) bin.push(x, y, z);
        else binned.set(key, [x, y, z]);
    }
    return {
        anyWithin(x: number, y: number, z: number, radius: number): boolean {
            checkRadius(radius);
            const limit = radius * radius;
            const bi = binOf(x);
            const bj = binOf(y);
            const bk = binOf(z);
            for (let i = bi - 1; i <= bi + 1; i++) {
                for (let j = bj - 1; j <= bj + 1; j++) {
                    for (let k = bk - 1; k <= bk + 1; k++) {
                        const bin = binned.get(`${i},${j},${k}`);
                        if (!bin) continue;
                        for (let index = 0; index < bin.length; index += 3) {
                            const dx = bin[index] - x;
                            const dy = bin[index + 1] - y;
                            const dz = bin[index + 2] - z;
                            if (dx * dx + dy * dy + dz * dz < limit) return true;
                        }
                    }
                }
            }
            return false;
        },
    };
};

/**
 * A lookup of a model's atoms for asking about points of a map.
 *
 * @param crystal - The cell and symmetry the copies are made with: the map's cell (`orth`,
 * fractional to orthogonal, row by row) and the model's space group operations. Null for a map
 * that does not repeat or a model with no crystal: the atoms as they are.
 */
export const makeAtomLookup = (atoms: Atoms, crystal: { orth: number[]; ops: SymmetryOp[] } | null): AtomLookup =>
    crystal ? crystalLookup(atoms, crystal.orth, crystal.ops) : plainLookup(atoms);
