/**
 * Secondary structure from coordinates: per residue a code, and the things the codes come from - backbone
 * hydrogen bonds, helices by type, bridges with their partners, ladders and sheets.
 *
 * The definitions are those of Kabsch & Sander (Biopolymers 1983, 22, 2577), "DSSP":
 *
 *   - Hbond(i, j): the C=O of residue i accepts the N-H of residue j (backboneHydrogenBonds.ts).
 *   - n-turn(i) = Hbond(i, i + n), n = 3, 4, 5.
 *   - A minimal helix is two consecutive n-turns: turns at i - 1 and i make residues i to i + n - 1 a helix
 *     (n = 4: alpha, H; 3: 3-10, G; 5: pi, I).
 *   - Bridge(i, j), between residues with a neighbour on each side:
 *       parallel      [Hbond(i - 1, j) and Hbond(j, i + 1)] or [Hbond(j - 1, i) and Hbond(i, j + 1)]
 *       antiparallel  [Hbond(i, j) and Hbond(j, i)] or [Hbond(i - 1, j + 1) and Hbond(j - 1, i + 1)]
 *   - A ladder is a set of consecutive bridges of one type; two ladders of one type separated by a bulge (at
 *     most one extra residue on one strand and four on the other) are one ladder. A lone bridge is B; residues
 *     of longer ladders, the bulges' included, are E. Ladders that share a residue are one sheet.
 *   - Bend S: the chain turns by over 70 degrees between CA(i - 2) -> CA(i) and CA(i) -> CA(i + 2).
 *   - Turn T: the residues inside an n-turn that are nothing else.
 *   - Where two apply, in order: H, B, E, G, I, T, S.
 *
 * with two later additions, as in DSSP 4 (Hekkelman et al., Protein Science 2025, 34, e70208):
 *
 *   - a pi helix takes precedence over an alpha helix (Cooley et al., J. Mol. Biol. 2010, 404, 232: pi helices
 *     are mostly short insertions inside alpha helices, and were hidden by them);
 *   - polyproline II, P: at least three consecutive residues with phi -75 ± 29 and psi 145 ± 29 degrees
 *     (Mansiaux et al., PLoS ONE 2011, 6, e18401), where nothing else is assigned.
 *
 * Written from the publications. Nothing here depends on chain names or residue numbers: a chain break is a
 * missing peptide bond (backbone.ts), and every residue of a model is searched together.
 */
import { Backbone, BackboneAtomInfo, backboneResidueKey, buildBackbone } from "./backbone";
import { BackboneHydrogenBonds, HYDROGEN_BOND_ENERGY, findBackboneHydrogenBonds } from "./backboneHydrogenBonds";

export const SS_ALPHA_HELIX = "H";
export const SS_310_HELIX = "G";
export const SS_PI_HELIX = "I";
export const SS_PPII_HELIX = "P";
export const SS_STRAND = "E";
export const SS_BRIDGE = "B";
export const SS_TURN = "T";
export const SS_BEND = "S";
export const SS_LOOP = "-";

export type SecondaryStructureCode = "H" | "G" | "I" | "P" | "E" | "B" | "T" | "S" | "-";

export type Bridge = {
    /** The two residues, i before j in the backbone's list. */
    i: number;
    j: number;
    parallel: boolean;
    ladder: number;
};

export type Ladder = {
    parallel: boolean;
    /** Its bridges (indices into `bridges`), in order along the first strand. */
    bridges: number[];
    /** First and last residue of each strand, bulges included; the first strand is the one earlier in the list. */
    first: [number, number];
    second: [number, number];
    /** How many bulges it runs across. */
    bulges: number;
    sheet: number;
};

export type Sheet = {
    ladders: number[];
    /** Its strands (indices into `strands`), in the backbone's order. */
    strands: number[];
};

export type HelixType = "alpha" | "3-10" | "pi" | "ppii";

export type Helix = {
    type: HelixType;
    /** First and last residue. */
    start: number;
    end: number;
    /**
     * From the alpha carbons' dihedrals: true for the usual right-handed helix. Left-handed 3-10 turns do occur
     * (two or three residues in the left-handed helical conformation); polyproline II is always left-handed.
     */
    rightHanded: boolean;
};

export type Strand = {
    start: number;
    end: number;
    /** -1 for a strand in no sheet (which cannot happen for E, but can for a strand a policy made). */
    sheet: number;
};

export type SecondaryStructure = {
    backbone: Backbone;
    /** One SecondaryStructureCode per residue. */
    codes: string;
    hydrogenBonds: BackboneHydrogenBonds;
    bridges: Bridge[];
    ladders: Ladder[];
    sheets: Sheet[];
    helices: Helix[];
    strands: Strand[];
    /** Per residue, its bridge partners: up to two, -1 for none. */
    partners: Int32Array;
    /** Per residue, its sheet; -1 for none. */
    sheet: Int32Array;
    /** Per residue, degrees; NaN where undefined (chain ends and breaks, missing atoms). */
    phi: Float32Array;
    psi: Float32Array;
    omega: Float32Array;
    /** The bend at CA(i): the angle between CA(i - 2) -> CA(i) and CA(i) -> CA(i + 2). */
    kappa: Float32Array;
    /** The dihedral CA(i - 1), CA(i), CA(i + 1), CA(i + 2). */
    alpha: Float32Array;
};

export type SecondaryStructureOptions = {
    /** Hydrogen bonds are those below this energy, kcal/mol. Default -0.5. */
    hydrogenBondEnergy?: number;
    /** A pi helix takes precedence over an alpha helix. Default true. */
    piOverAlpha?: boolean;
    /** Look for polyproline II. Default true. */
    polyproline?: boolean;
    /** The shortest polyproline II stretch. Default 3. */
    polyprolineStretch?: number;
    /** Hydrogen bonds already found for this backbone (with maxEnergy at or above hydrogenBondEnergy). */
    hydrogenBonds?: BackboneHydrogenBonds;
};

const BEND = 70;
const PP_PHI = -75,
    PP_PSI = 145,
    PP_TOLERANCE = 29;

const DEG = 180 / Math.PI;

const sub = (a: Float64Array, i: number, b: Float64Array, j: number): [number, number, number] => [
    a[3 * i] - b[3 * j],
    a[3 * i + 1] - b[3 * j + 1],
    a[3 * i + 2] - b[3 * j + 2],
];
const cross = (u: number[], v: number[]): [number, number, number] => [
    u[1] * v[2] - u[2] * v[1],
    u[2] * v[0] - u[0] * v[2],
    u[0] * v[1] - u[1] * v[0],
];
const dot = (u: number[], v: number[]) => u[0] * v[0] + u[1] * v[1] + u[2] * v[2];

/** The dihedral of four atoms (IUPAC sign), degrees; NaN if one is missing or three are in line. */
export const dihedral = (
    a: Float64Array,
    i: number,
    b: Float64Array,
    j: number,
    c: Float64Array,
    k: number,
    d: Float64Array,
    l: number
): number => {
    const b1 = sub(b, j, a, i),
        b2 = sub(c, k, b, j),
        b3 = sub(d, l, c, k);
    const n1 = cross(b1, b2),
        n2 = cross(b2, b3);
    const length = Math.hypot(...b2);
    const y = dot(cross(n1, n2), b2) / length,
        x = dot(n1, n2);
    if (Number.isNaN(x) || Number.isNaN(y) || (x === 0 && y === 0)) return NaN;
    return Math.atan2(y, x) * DEG;
};

const backboneAngles = (b: Backbone) => {
    const count = b.residues.length;
    const phi = new Float32Array(count).fill(NaN),
        psi = new Float32Array(count).fill(NaN),
        omega = new Float32Array(count).fill(NaN),
        kappa = new Float32Array(count).fill(NaN),
        alpha = new Float32Array(count).fill(NaN);
    for (let i = 0; i < count; i++) {
        if (i > 0 && b.linked[i - 1]) phi[i] = dihedral(b.c, i - 1, b.n, i, b.ca, i, b.c, i);
        if (b.linked[i]) {
            psi[i] = dihedral(b.n, i, b.ca, i, b.c, i, b.n, i + 1);
            omega[i] = dihedral(b.ca, i, b.c, i, b.n, i + 1, b.ca, i + 1);
        }
        if (i >= 2 && i + 2 < count && b.run[i - 2] === b.run[i + 2]) {
            const u = sub(b.ca, i, b.ca, i - 2),
                v = sub(b.ca, i + 2, b.ca, i);
            const cos = dot(u, v) / (Math.hypot(...u) * Math.hypot(...v));
            kappa[i] = Math.acos(Math.max(-1, Math.min(1, cos))) * DEG;
        }
        if (i >= 1 && i + 2 < count && b.run[i - 1] === b.run[i + 2]) alpha[i] = dihedral(b.ca, i - 1, b.ca, i, b.ca, i + 1, b.ca, i + 2);
    }
    return { phi, psi, omega, kappa, alpha };
};

export const assignSecondaryStructure = (backbone: Backbone, options: SecondaryStructureOptions = {}): SecondaryStructure => {
    const b = backbone;
    const count = b.residues.length;
    const cutoff = options.hydrogenBondEnergy ?? HYDROGEN_BOND_ENERGY;
    const hb = options.hydrogenBonds ?? findBackboneHydrogenBonds(b, { maxEnergy: cutoff });
    const angles = backboneAngles(b);

    /** Hbond(acceptor, donor). */
    const bonded = (acceptor: number, donor: number): boolean => {
        if (acceptor < 0 || donor < 0 || acceptor >= count || donor >= count) return false;
        for (let k = hb.donorStart[donor]; k < hb.donorStart[donor + 1]; k++) if (hb.acceptor[k] === acceptor) return hb.energy[k] < cutoff;
        return false;
    };
    /** i has a bonded residue on both sides. */
    const inside = (i: number) => i > 0 && i + 1 < count && b.linked[i - 1] === 1 && b.linked[i] === 1;

    const codes: string[] = new Array(count).fill(SS_LOOP);

    // ---- Bridges ----
    const bridges: Bridge[] = [];
    const bridgeAt = new Map<number, number>();
    const pairKey = (i: number, j: number, parallel: boolean) => (i * count + j) * 2 + (parallel ? 1 : 0);
    const isParallel = (i: number, j: number) => (bonded(i - 1, j) && bonded(j, i + 1)) || (bonded(j - 1, i) && bonded(i, j + 1));
    const isAntiparallel = (i: number, j: number) => (bonded(i, j) && bonded(j, i)) || (bonded(i - 1, j + 1) && bonded(j - 1, i + 1));
    const tryBridge = (p: number, q: number) => {
        const i = Math.min(p, q),
            j = Math.max(p, q);
        // Two stretches of three residues that do not overlap.
        if (j - i < 3 || !inside(i) || !inside(j)) return;
        // A pair that fits both is taken as parallel.
        const parallel = isParallel(i, j);
        if (!parallel && !isAntiparallel(i, j)) return;
        const key = pairKey(i, j, parallel);
        if (bridgeAt.has(key)) return;
        bridgeAt.set(key, bridges.length);
        bridges.push({ i, j, parallel, ladder: -1 });
    };
    // Every bridge has a hydrogen bond in one of four places relative to its pair.
    for (let k = 0; k < hb.count; k++) {
        if (!(hb.energy[k] < cutoff)) continue;
        const a = hb.acceptor[k],
            d = hb.donor[k];
        tryBridge(a, d);
        tryBridge(a + 1, d - 1);
        tryBridge(a + 1, d);
        tryBridge(d - 1, a);
    }
    bridges.sort((p, q) => p.i - q.i || p.j - q.j || Number(p.parallel) - Number(q.parallel));
    bridgeAt.clear();
    bridges.forEach((bridge, k) => bridgeAt.set(pairKey(bridge.i, bridge.j, bridge.parallel), k));

    // ---- Ladders: runs of consecutive bridges, then runs joined across bulges ----
    const next = (bridge: Bridge) => bridgeAt.get(pairKey(bridge.i + 1, bridge.parallel ? bridge.j + 1 : bridge.j - 1, bridge.parallel));
    const previous = (bridge: Bridge) =>
        bridgeAt.get(pairKey(bridge.i - 1, bridge.parallel ? bridge.j - 1 : bridge.j + 1, bridge.parallel));
    type Run = { parallel: boolean; bridges: number[]; joined: boolean };
    const runs: Run[] = [];
    bridges.forEach((bridge, k) => {
        if (previous(bridge) !== undefined) return;
        const run: Run = { parallel: bridge.parallel, bridges: [k], joined: false };
        for (let following = next(bridge); following !== undefined; following = next(bridges[following])) run.bridges.push(following);
        runs.push(run);
    });
    // Runs by the residue their first strand starts at (runs are already in that order).
    const runsFrom = new Map<number, number[]>();
    runs.forEach((run, r) => {
        const start = bridges[run.bridges[0]].i;
        const there = runsFrom.get(start);
        if (there) there.push(r);
        else runsFrom.set(start, [r]);
    });
    const ladders: Ladder[] = [];
    runs.forEach((run, r) => {
        if (run.joined) return;
        const ladder: Ladder = { parallel: run.parallel, bridges: [...run.bridges], first: [0, 0], second: [0, 0], bulges: 0, sheet: -1 };
        // Follow bulges: the nearest run of the same type starting up to four extra residues on, with at most one
        // extra residue on the other strand (or the other way round), and no chain break in between.
        for (let current = r; ;) {
            const last = bridges[runs[current].bridges[runs[current].bridges.length - 1]];
            let found = -1;
            for (let step = 1; step <= 5 && found < 0; step++) {
                for (const candidate of runsFrom.get(last.i + step) ?? []) {
                    const other = runs[candidate];
                    if (other.joined || candidate === r || other.parallel !== run.parallel) continue;
                    const start = bridges[other.bridges[0]];
                    const stepJ = run.parallel ? start.j - last.j : last.j - start.j;
                    if (stepJ < 1 || !((step < 6 && stepJ < 3) || (stepJ < 6 && step < 3))) continue;
                    if (b.run[last.i] !== b.run[start.i] || b.run[last.j] !== b.run[start.j]) continue;
                    found = candidate;
                    break;
                }
            }
            if (found < 0) break;
            runs[found].joined = true;
            ladder.bridges.push(...runs[found].bridges);
            ladder.bulges++;
            current = found;
        }
        run.joined = true;
        const head = bridges[ladder.bridges[0]],
            tail = bridges[ladder.bridges[ladder.bridges.length - 1]];
        ladder.first = [head.i, tail.i];
        ladder.second = [Math.min(head.j, tail.j), Math.max(head.j, tail.j)];
        for (const k of ladder.bridges) bridges[k].ladder = ladders.length;
        ladders.push(ladder);
    });

    // ---- Strands and lone bridges; sheets ----
    const partners = new Int32Array(2 * count).fill(-1);
    const addPartner = (i: number, j: number) => {
        if (partners[2 * i] < 0) partners[2 * i] = j;
        else if (partners[2 * i + 1] < 0 && partners[2 * i] !== j) partners[2 * i + 1] = j;
    };
    for (const bridge of bridges) {
        addPartner(bridge.i, bridge.j);
        addPartner(bridge.j, bridge.i);
    }
    const sheetOfLadder = ladders.map((_, l) => l);
    const root = (l: number): number => {
        while (sheetOfLadder[l] !== l) l = sheetOfLadder[l] = sheetOfLadder[sheetOfLadder[l]];
        return l;
    };
    const ladderAt = new Int32Array(count).fill(-1);
    ladders.forEach((ladder, l) => {
        const code = ladder.bridges.length > 1 ? SS_STRAND : SS_BRIDGE;
        for (const [from, to] of [ladder.first, ladder.second])
            for (let i = from; i <= to; i++) {
                if (codes[i] !== SS_STRAND) codes[i] = code;
                if (ladderAt[i] < 0) ladderAt[i] = l;
                else sheetOfLadder[root(l)] = root(ladderAt[i]);
            }
    });
    const sheets: Sheet[] = [];
    const sheetNumber = new Map<number, number>();
    ladders.forEach((ladder, l) => {
        const r = root(l);
        let s = sheetNumber.get(r);
        if (s === undefined) {
            s = sheets.length;
            sheetNumber.set(r, s);
            sheets.push({ ladders: [], strands: [] });
        }
        ladder.sheet = s;
        sheets[s].ladders.push(l);
    });
    const sheet = new Int32Array(count).fill(-1);
    for (let i = 0; i < count; i++) if (ladderAt[i] >= 0) sheet[i] = ladders[ladderAt[i]].sheet;

    // ---- Helices ----
    const turn = (i: number, n: number) => i >= 0 && i + n < count && b.run[i] === b.run[i + n] && bonded(i, i + n);
    const helixStart = (i: number, n: number) => turn(i - 1, n) && turn(i, n);
    const piOverAlpha = options.piOverAlpha ?? true;
    for (let i = 1; i + 3 < count; i++) if (helixStart(i, 4)) for (let j = i; j <= i + 3; j++) codes[j] = SS_ALPHA_HELIX;
    for (let i = 1; i + 2 < count; i++) {
        if (!helixStart(i, 3)) continue;
        let free = true;
        for (let j = i; j <= i + 2; j++) free = free && (codes[j] === SS_LOOP || codes[j] === SS_310_HELIX);
        if (free) for (let j = i; j <= i + 2; j++) codes[j] = SS_310_HELIX;
    }
    for (let i = 1; i + 4 < count; i++) {
        if (!helixStart(i, 5)) continue;
        let free = true;
        for (let j = i; j <= i + 4; j++)
            free = free && (codes[j] === SS_LOOP || codes[j] === SS_PI_HELIX || (piOverAlpha && codes[j] === SS_ALPHA_HELIX));
        if (free) for (let j = i; j <= i + 4; j++) codes[j] = SS_PI_HELIX;
    }

    // ---- Turns, bends ----
    for (let n = 3; n <= 5; n++)
        for (let i = 0; i + n < count; i++)
            if (turn(i, n)) for (let j = i + 1; j < i + n; j++) if (codes[j] === SS_LOOP) codes[j] = SS_TURN;
    for (let i = 0; i < count; i++) if (codes[i] === SS_LOOP && angles.kappa[i] > BEND) codes[i] = SS_BEND;

    // ---- Polyproline II ----
    if (options.polyproline ?? true) {
        const stretch = Math.max(1, options.polyprolineStretch ?? 3);
        const fits = (i: number) => Math.abs(angles.phi[i] - PP_PHI) <= PP_TOLERANCE && Math.abs(angles.psi[i] - PP_PSI) <= PP_TOLERANCE;
        for (let i = 0; i < count;) {
            if (!fits(i)) {
                i++;
                continue;
            }
            let j = i;
            while (j + 1 < count && b.linked[j] && fits(j + 1)) j++;
            if (j - i + 1 >= stretch) for (let k = i; k <= j; k++) if (codes[k] === SS_LOOP) codes[k] = SS_PPII_HELIX;
            i = j + 1;
        }
    }

    // ---- Segments ----
    const helixTypes: Record<string, HelixType> = {
        [SS_ALPHA_HELIX]: "alpha",
        [SS_310_HELIX]: "3-10",
        [SS_PI_HELIX]: "pi",
        [SS_PPII_HELIX]: "ppii",
    };
    const helices: Helix[] = [];
    const strands: Strand[] = [];
    for (let i = 0; i < count;) {
        let j = i;
        while (j + 1 < count && b.linked[j] && codes[j + 1] === codes[i] && (codes[i] !== SS_STRAND || sheet[j + 1] === sheet[i])) j++;
        const type = helixTypes[codes[i]];
        if (type) {
            // The side the alpha carbons' dihedrals lie on, on average. Polyproline II is left-handed by its
            // definition; its dihedrals come close to 180 degrees, where the sign means nothing.
            let side = 0;
            for (let k = i; k <= j; k++) if (!Number.isNaN(angles.alpha[k])) side += Math.sin(angles.alpha[k] / DEG);
            helices.push({ type, start: i, end: j, rightHanded: type !== "ppii" && side >= 0 });
        } else if (codes[i] === SS_STRAND) {
            if (sheet[i] >= 0) sheets[sheet[i]].strands.push(strands.length);
            strands.push({ start: i, end: j, sheet: sheet[i] });
        }
        i = j + 1;
    }

    return {
        backbone: b,
        codes: codes.join(""),
        hydrogenBonds: hb,
        bridges,
        ladders,
        sheets,
        helices,
        strands,
        partners,
        sheet,
        ...angles,
    };
};

/** A molecule's secondary structure from its atoms (in file order). */
export const secondaryStructureFromAtoms = (
    atoms: ArrayLike<BackboneAtomInfo>,
    options: SecondaryStructureOptions = {}
): SecondaryStructure => assignSecondaryStructure(buildBackbone(atoms), options);

/** Each residue's code by the key the ribbons know it by (backboneResidueKey). */
export const secondaryStructureCodesByResidue = (ss: SecondaryStructure): Map<string, SecondaryStructureCode> => {
    const byKey = new Map<string, SecondaryStructureCode>();
    ss.backbone.residues.forEach((r, i) => byKey.set(backboneResidueKey(r), ss.codes[i] as SecondaryStructureCode));
    return byKey;
};
