/**
 * Moorhen's own secondary structure (src/utils/secondaryStructure): the backbone found from atoms, the backbone
 * hydrogen bonds, and the assignment - checked against mkdssp 4.6.1 on real structures (fixtures made by
 * fixtures/secondaryStructure/make.mjs), every difference from it listed here with its reason.
 */
import { describe, expect, it } from "@jest/globals";
import * as fs from "fs";
import * as path from "path";
import { SS_USAGE_MOORHEN, ribbonSecondaryStructure, ribbonSecondaryStructureKey } from "../../src/utils/ribbons/moorhenRibbons";
import { BackboneAtomInfo, backboneResidueKey, buildBackbone } from "../../src/utils/secondaryStructure/backbone";
import {
    HYDROGEN_BOND_ENERGY,
    backboneHydrogenBondRecords,
    findBackboneHydrogenBonds,
} from "../../src/utils/secondaryStructure/backboneHydrogenBonds";
import {
    RIBBON_SSE_COIL,
    RIBBON_SSE_HELIX,
    RIBBON_SSE_STRAND,
    defaultRibbonSecondaryStructurePolicy,
    ribbonSecondaryStructureClasses,
    ribbonSecondaryStructureCodes,
    ribbonSecondaryStructureOptions,
} from "../../src/utils/secondaryStructure/ribbonPolicy";
import {
    SS_ALPHA_HELIX,
    SS_BRIDGE,
    SS_LOOP,
    SS_PI_HELIX,
    SS_PPII_HELIX,
    SS_STRAND,
    SecondaryStructure,
    assignSecondaryStructure,
    secondaryStructureCodesByResidue,
    secondaryStructureFromAtoms,
} from "../../src/utils/secondaryStructure/secondaryStructure";

type Position = [number, number, number] | null;
type Fixture = {
    id: string;
    residues: [string, string, string][];
    coordinates: Record<"N" | "CA" | "C" | "O", Position[]>;
    /** [code, bridge partners, sheet label, strongest N-H-->O, phi, psi, kappa, alpha], or null. */
    dssp: ([string, number[], string, number, number | null, number | null, number | null, number | null] | null)[];
};

const FIXTURES = ["1ubq", "1mbn", "1cag", "1ten", "3nir", "1ema", "1ppb", "2beg", "5a3h", "4dfr", "1igt", "1igt_A", "1yge"];
const fixtures = new Map<string, Fixture>();
const fixture = (id: string): Fixture => {
    let f = fixtures.get(id);
    if (!f) {
        f = JSON.parse(fs.readFileSync(path.join(__dirname, "fixtures", "secondaryStructure", `${id}.json`), "utf8")) as Fixture;
        fixtures.set(id, f);
    }
    return f;
};

const BACKBONE = ["N", "CA", "C", "O"] as const;

/** A fixture's atoms as Moorhen lists a molecule's. */
const atomsOf = (f: Fixture, model = "1", shift = 0): BackboneAtomInfo[] => {
    const atoms: BackboneAtomInfo[] = [];
    f.residues.forEach(([chain, resNo, resName], i) => {
        for (const name of BACKBONE) {
            const p = f.coordinates[name][i];
            if (p)
                atoms.push({
                    x: p[0] + shift,
                    y: p[1],
                    z: p[2],
                    name,
                    element: name[0],
                    mol_name: model,
                    chain_id: chain,
                    res_no: resNo,
                    res_name: resName,
                });
        }
    });
    return atoms;
};

const keyOf = (f: Fixture, i: number) => `${f.residues[i][0]}/${f.residues[i][1]}`;

/** Our result for a fixture, and for each of the fixture's residues its place in our backbone (-1: left out). */
const assigned = (f: Fixture, atoms = atomsOf(f)) => {
    const ss = secondaryStructureFromAtoms(atoms);
    const ours = new Map<string, number>();
    ss.backbone.residues.forEach((r, i) => ours.set(`${r.chain}/${r.resNo}`, i));
    const index = f.residues.map((_, i) => ours.get(keyOf(f, i)) ?? -1);
    return { ss, index };
};

/**
 * Where Moorhen's codes differ from mkdssp's, on purpose: residue -> [mkdssp, Moorhen].
 *
 * 1igt B 52A and 54: mkdssp makes a "parallel bridge" of two residues two apart in a tight turn (through an
 * N-H(i) ... O=C(i + 1) "bond"). Kabsch & Sander's bridges are between two stretches of three residues that do not
 * overlap, so the residues must be at least three apart: Moorhen has no bridge there, and the turn and bend
 * underneath show.
 */
const CODE_DIFFERENCES: Record<string, Record<string, [string, string]>> = {
    "1igt": { "B/52A": ["B", "T"], "B/54": ["B", "S"] },
};

/**
 * Residues whose strongest N-H ... O Moorhen does not have, on purpose: hydroxyproline has no amide hydrogen, any
 * more than proline; mkdssp only knows proline.
 */
const NO_AMIDE_HYDROGEN: Record<string, string[]> = { "1cag": ["C/62"] };

/**
 * Sheets that mkdssp keeps apart and Moorhen has as one, on purpose: mkdssp's label -> the label of the sheet it
 * belongs to.
 *
 * 1igt A: residue 114 makes a lone bridge with 137, which sits in a bulge of a strand of the domain's sheet (between
 * the bridges of 136 and 139). For mkdssp a bulge's residues are not in the ladder, so the bridge shares no residue
 * with the sheet and is a sheet of its own. For Moorhen the bulge is part of the strand (it is E, after all), and a
 * bridge onto a strand is in that strand's sheet.
 */
const SHEETS_JOINED: Record<string, Record<string, string>> = { "1igt_A": { B: "C" } };

const angleDifference = (a: number, b: number) => {
    const d = Math.abs(a - b) % 360;
    return Math.min(d, 360 - d);
};

/** The bulges of every ladder: the extra residues on each strand (most first), and the bridges either side. */
const bulges = (ss: SecondaryStructure) =>
    ss.ladders.flatMap(ladder =>
        ladder.bridges.slice(1).flatMap((k, n) => {
            const before = ss.bridges[ladder.bridges[n]],
                after = ss.bridges[k];
            const steps = [after.i - before.i - 1, Math.abs(after.j - before.j) - 1].sort((a, b) => b - a);
            return steps[0] > 0 ? [{ ladder, steps, before, after, from: ss.backbone.residues[before.i].seqNum }] : [];
        })
    );

describe("secondary structure against mkdssp", () => {
    it.each(FIXTURES)("%s: the same codes, but for the differences listed", id => {
        const f = fixture(id);
        const { ss, index } = assigned(f);
        const differences: Record<string, [string, string]> = {};
        let compared = 0;
        f.dssp.forEach((row, i) => {
            if (!row) return;
            expect(index[i]).toBeGreaterThanOrEqual(0);
            compared++;
            if (ss.codes[index[i]] !== row[0]) differences[keyOf(f, i)] = [row[0], ss.codes[index[i]]];
        });
        expect(compared).toBeGreaterThan(40);
        expect(differences).toEqual(CODE_DIFFERENCES[id] ?? {});
    });

    it("the fixtures have every kind of code", () => {
        const seen = new Set<string>();
        for (const id of FIXTURES) for (const code of assigned(fixture(id)).ss.codes) seen.add(code);
        expect([...seen].sort().join("")).toBe("-BEGHIPST");
    });

    it.each(FIXTURES)("%s: the same hydrogen bond energies", id => {
        const f = fixture(id);
        const atoms = atomsOf(f);
        const backbone = buildBackbone(atoms);
        const bonds = findBackboneHydrogenBonds(backbone, { maxEnergy: -0.05 });
        const { index } = assigned(f, atoms);
        const missing: string[] = [];
        let compared = 0;
        f.dssp.forEach((row, i) => {
            if (!row || !(row[3] < HYDROGEN_BOND_ENERGY)) return;
            const d = index[i];
            const strongest = bonds.donorStart[d] < bonds.donorStart[d + 1] ? bonds.energy[bonds.donorStart[d]] : 0;
            compared++;
            // mkdssp prints one decimal.
            if (Math.abs(strongest - row[3]) > 0.051) missing.push(keyOf(f, i));
        });
        expect(compared).toBeGreaterThan(20);
        expect(missing).toEqual(NO_AMIDE_HYDROGEN[id] ?? []);
    });

    it.each(FIXTURES)("%s: the same bridge partners and sheets", id => {
        const f = fixture(id);
        const { ss, index } = assigned(f);
        const place = (i: number) => index[i];
        const differing = new Set(Object.keys(CODE_DIFFERENCES[id] ?? {}));
        const sheetOfLabel = new Map<string, number>(),
            labelOfSheet = new Map<number, string>();
        f.dssp.forEach((row, i) => {
            if (!row || differing.has(keyOf(f, i))) return;
            const ours = [ss.partners[2 * place(i)], ss.partners[2 * place(i) + 1]].filter(p => p >= 0).sort((a, b) => a - b);
            const theirs = row[1].map(place).sort((a, b) => a - b);
            expect([keyOf(f, i), ours]).toEqual([keyOf(f, i), theirs]);
            // The same sheets: mkdssp's labels and our numbers are one to one.
            const sheet = ss.sheet[place(i)];
            expect([keyOf(f, i), sheet >= 0]).toEqual([keyOf(f, i), row[2] !== "-"]);
            if (sheet < 0) return;
            const label = SHEETS_JOINED[id]?.[row[2]] ?? row[2];
            expect([keyOf(f, i), sheetOfLabel.get(label) ?? sheet]).toEqual([keyOf(f, i), sheet]);
            expect([keyOf(f, i), labelOfSheet.get(sheet) ?? label]).toEqual([keyOf(f, i), label]);
            sheetOfLabel.set(label, sheet);
            labelOfSheet.set(sheet, label);
        });
    });

    it.each(FIXTURES)("%s: the same phi, psi, kappa and alpha", id => {
        const f = fixture(id);
        const { ss, index } = assigned(f);
        f.dssp.forEach((row, i) => {
            if (!row) return;
            const ours = [ss.phi, ss.psi, ss.kappa, ss.alpha].map(a => a[index[i]]);
            row.slice(4).forEach((theirs, k) => {
                if (theirs === null) expect([keyOf(f, i), k, ours[k]]).toEqual([keyOf(f, i), k, NaN]);
                else expect(angleDifference(ours[k], theirs as number)).toBeLessThan(0.11);
            });
        });
    });
});

describe("the backbone, from atoms", () => {
    const f = fixture("5a3h");
    const reference = assigned(f).ss;

    it("takes one conformer per atom: none, then A, then the most occupied", () => {
        const atoms: BackboneAtomInfo[] = [];
        for (const a of atomsOf(f)) {
            // Every third residue in two conformers, the right one called A; the other, far off, comes first.
            if (parseInt(a.res_no, 10) % 3 === 0) {
                atoms.push({ ...a, x: a.x + 1.5, y: a.y - 1, alt_loc: "B", occupancy: 0.7 });
                atoms.push({ ...a, alt_loc: "A", occupancy: 0.3 });
            } else atoms.push(a);
        }
        expect(secondaryStructureFromAtoms(atoms).codes).toBe(reference.codes);
        // Without an A: the most occupied.
        const renamed = atoms.map(a => (a.alt_loc === "A" ? { ...a, alt_loc: "C", occupancy: 0.8 } : a));
        expect(secondaryStructureFromAtoms(renamed).codes).toBe(reference.codes);
    });

    it("takes the first of two kinds of residue at one position", () => {
        const atoms: BackboneAtomInfo[] = [];
        const all = atomsOf(f);
        all.forEach((a, k) => {
            atoms.push(a);
            // After residue 50's last atom: the same position again, as a serine a little off.
            if (a.res_no === "50" && all[k + 1]?.res_no !== "50")
                for (const b of all.filter(x => x.res_no === "50")) atoms.push({ ...b, res_name: "SER", x: b.x + 0.3, alt_loc: "B" });
        });
        const ss = secondaryStructureFromAtoms(atoms);
        expect(ss.backbone.residues.length).toBe(reference.backbone.residues.length);
        expect(ss.codes).toBe(reference.codes);
    });

    it("knows an amino acid by its atoms, not its name", () => {
        const atoms = atomsOf(f).map(a => (a.res_name === "PRO" ? a : { ...a, res_name: "XXX" }));
        expect(secondaryStructureFromAtoms(atoms).codes).toBe(reference.codes);
    });

    it("does not depend on chain names or residue numbers", () => {
        const sheets = fixture("2beg");
        const expected = assigned(sheets).ss;
        // Every chain called A, numbered on from 1000 with a gap of 10 after every residue.
        let n = 1000;
        let last = "";
        const atoms = atomsOf(sheets).map(a => {
            const key = `${a.chain_id}/${a.res_no}`;
            if (key !== last) n += 10;
            last = key;
            return { ...a, chain_id: "A", res_no: String(n) };
        });
        const ss = secondaryStructureFromAtoms(atoms);
        expect(ss.codes).toBe(expected.codes);
        expect(Array.from(ss.backbone.run)).toEqual(Array.from(expected.backbone.run));
    });

    it("leaves out a ligand that has N, CA and C but is bonded to no residue", () => {
        // Methotrexate has a glutamate's atoms.
        const withLigand = fixture("4dfr");
        const { index } = assigned(withLigand);
        const leftOut = withLigand.residues.filter((_, i) => index[i] < 0).map(r => r[2]);
        expect(leftOut).toEqual(["MTX", "MTX"]);
    });

    it("breaks the chain at a residue without an alpha carbon", () => {
        // 1ema's chromophore stands for residues 65 to 67 and has no atom called CA.
        const barrel = fixture("1ema");
        const { ss, index } = assigned(barrel);
        const before = index[barrel.residues.findIndex(r => r[1] === "64")];
        expect(ss.backbone.residues[before + 1].resNo).toBe("68");
        expect(ss.backbone.linked[before]).toBe(0);
        // Its selenomethionines are residues like any other.
        const mse = index[barrel.residues.findIndex(r => r[2] === "MSE")];
        expect(ss.backbone.linked[mse - 1] + ss.backbone.linked[mse]).toBe(2);
    });

    it("breaks the chain where a peptide bond is missing, whatever the numbering says", () => {
        const helix = fixture("1mbn");
        const whole = assigned(helix).ss;
        // Residue 10 is in the middle of myoglobin's first helix.
        const at = helix.residues.findIndex(r => r[1] === "10");
        expect(whole.codes.slice(at - 4, at + 5)).toBe("HHHHHHHHH");
        // Take it out, and close the numbering over the gap.
        const atoms = atomsOf(helix)
            .filter(a => a.res_no !== "10")
            .map(a => (parseInt(a.res_no, 10) > 10 ? { ...a, res_no: String(parseInt(a.res_no, 10) - 1) } : a));
        const ss = secondaryStructureFromAtoms(atoms);
        expect(ss.backbone.linked[at - 1]).toBe(0);
        expect(ss.backbone.run[at]).toBe(ss.backbone.run[at - 1] + 1);
        // No turn, and so no helix, spans the break: the residue after it has no hydrogen, and none of the
        // helices goes across.
        for (const h of ss.helices) expect(h.start < at && h.end >= at).toBe(false);
        expect(Number.isNaN(ss.hydrogenBonds.hydrogen[3 * at])).toBe(true);
        // Hydrogen bonds do cross the gap, between residues now three apart in the list: they are not 3-turns.
        // The two residues at the break are in no turn at all.
        expect("S-").toContain(ss.codes[at - 1]);
        expect("S-").toContain(ss.codes[at]);
        // Away from the break nothing changes.
        expect(ss.codes.slice(at + 8)).toBe(whole.codes.slice(at + 9));
    });

    it("makes no bridge of a residue next to a break, and no ladder across one", () => {
        const sheet = fixture("1ubq");
        const whole = assigned(sheet).ss;
        // Residues 4 and 6 of ubiquitin's first strand each have two partners.
        const at = sheet.residues.findIndex(r => r[1] === "5");
        for (const i of [at - 1, at + 1]) expect(whole.partners[2 * i + 1]).toBeGreaterThanOrEqual(0);
        const ss = secondaryStructureFromAtoms(atomsOf(sheet).filter(a => a.res_no !== "5"));
        // Without residue 5 they have a neighbour on one side only: a bridge needs one on both.
        for (const i of [at - 1, at]) expect([ss.partners[2 * i], ss.partners[2 * i + 1]]).toEqual([-1, -1]);
        // Residues 3 and 7 keep their bridges, in ladders that stop at the break: two residues missing between
        // their bridges would otherwise pass for a bulge.
        expect(ss.partners[2 * (at - 2)]).toBeGreaterThanOrEqual(0);
        expect(ss.partners[2 * (at + 1)]).toBeGreaterThanOrEqual(0);
        for (const ladder of ss.ladders) for (const [from, to] of [ladder.first, ladder.second]) expect(from < at && to >= at).toBe(false);
    });

    it("gives each model its own assignment, and no bond between models", () => {
        const one = atomsOf(f);
        const two = [...one, ...atomsOf(f, "2", 1.0)];
        const ss = secondaryStructureFromAtoms(two);
        expect(ss.codes).toBe(reference.codes + reference.codes);
        expect(ss.hydrogenBonds.count).toBe(2 * reference.hydrogenBonds.count);
        const byResidue = secondaryStructureCodesByResidue(ss);
        expect(byResidue.size).toBe(2 * reference.backbone.residues.length);
        const first = ss.backbone.residues[20];
        expect(byResidue.get(backboneResidueKey({ ...first, model: "2" }))).toBe(reference.codes[20]);
    });
});

describe("backbone hydrogen bonds", () => {
    it("proline and hydroxyproline donate none", () => {
        for (const id of ["1cag", "5a3h"]) {
            const backbone = buildBackbone(atomsOf(fixture(id)));
            const bonds = findBackboneHydrogenBonds(backbone, { maxEnergy: 0 });
            expect(bonds.count).toBeGreaterThan(50);
            for (let k = 0; k < bonds.count; k++) expect(["PRO", "HYP"]).not.toContain(backbone.residues[bonds.donor[k]].resName);
        }
    });

    it("are found across chains", () => {
        const { ss } = assigned(fixture("2beg"));
        const chain = (i: number) => ss.backbone.residues[i].chain;
        const across = ss.bridges.filter(b => chain(b.i) !== chain(b.j));
        // An amyloid fibril: five chains, every bridge between two of them, all parallel.
        expect(across.length).toBe(ss.bridges.length);
        expect(across.length).toBeGreaterThan(50);
        expect(ss.bridges.every(b => b.parallel)).toBe(true);
    });

    it("come as records with the geometry of a hydrogen bond", () => {
        const backbone = buildBackbone(atomsOf(fixture("1ubq")));
        const bonds = findBackboneHydrogenBonds(backbone);
        const records = backboneHydrogenBondRecords(backbone, bonds);
        expect(records.length).toBe(bonds.count);
        expect(records.length).toBeGreaterThan(40);
        for (const r of records) {
            expect(r.kind).toBe("backbone");
            expect(r.donor.atom).toBe("N");
            expect(r.acceptor.atom).toBe("O");
            expect(r.energy).toBeLessThan(HYDROGEN_BOND_ENERGY);
            expect(r.distance).toBeGreaterThan(2.5);
            // 5.2 Å is the furthest N and O can be with an energy below -0.5 kcal/mol.
            expect(r.distance).toBeLessThan(5.2);
            expect(r.hydrogenDistance!).toBeLessThan(r.distance);
            // The energy allows a bond well off the straight line.
            expect(r.angle!).toBeGreaterThan(90);
        }
        // Ubiquitin's helix: 27 N-H to 23 O.
        const helical = records.find(r => r.donor.seqNum === 27 && r.acceptor.seqNum === 23);
        expect(helical).toBeDefined();
        expect(helical!.energy).toBeLessThan(-1.5);
    });

    it("are listed by donor and by acceptor, strongest first", () => {
        const backbone = buildBackbone(atomsOf(fixture("1ten")));
        const bonds = findBackboneHydrogenBonds(backbone, { maxEnergy: -0.1 });
        const count = backbone.residues.length;
        for (let i = 0; i < count; i++) {
            for (let k = bonds.donorStart[i]; k < bonds.donorStart[i + 1]; k++) {
                expect(bonds.donor[k]).toBe(i);
                if (k > bonds.donorStart[i]) expect(bonds.energy[k]).toBeGreaterThanOrEqual(bonds.energy[k - 1]);
            }
            for (let k = bonds.acceptorStart[i]; k < bonds.acceptorStart[i + 1]; k++) {
                expect(bonds.acceptor[bonds.byAcceptor[k]]).toBe(i);
                if (k > bonds.acceptorStart[i])
                    expect(bonds.energy[bonds.byAcceptor[k]]).toBeGreaterThanOrEqual(bonds.energy[bonds.byAcceptor[k - 1]]);
            }
        }
        expect(bonds.donorStart[count]).toBe(bonds.count);
        expect(bonds.acceptorStart[count]).toBe(bonds.count);
    });
});

describe("the secondary structure record", () => {
    const consistent = (ss: SecondaryStructure) => {
        const count = ss.backbone.residues.length;
        expect(ss.codes.length).toBe(count);
        // Bridges: each in one ladder, each ladder in one sheet, partners both ways.
        ss.bridges.forEach((bridge, k) => {
            expect(bridge.i).toBeLessThan(bridge.j);
            expect(ss.ladders[bridge.ladder].bridges).toContain(k);
            expect([ss.partners[2 * bridge.i], ss.partners[2 * bridge.i + 1]]).toContain(bridge.j);
            expect([ss.partners[2 * bridge.j], ss.partners[2 * bridge.j + 1]]).toContain(bridge.i);
        });
        ss.ladders.forEach((ladder, l) => {
            expect(ss.sheets[ladder.sheet].ladders).toContain(l);
            for (const k of ladder.bridges) expect(ss.bridges[k].parallel).toBe(ladder.parallel);
            for (const [from, to] of [ladder.first, ladder.second])
                for (let i = from; i <= to; i++) {
                    expect(ss.sheet[i]).toBe(ladder.sheet);
                    // A strand or a lone bridge, unless a helix took the residue.
                    if (ladder.bridges.length > 1) expect([SS_STRAND, SS_ALPHA_HELIX, SS_PI_HELIX]).toContain(ss.codes[i]);
                    else expect([SS_STRAND, SS_BRIDGE, SS_ALPHA_HELIX, SS_PI_HELIX]).toContain(ss.codes[i]);
                }
        });
        // Strands and helices are the runs of their codes.
        const covered = new Array(count).fill(SS_LOOP);
        for (const strand of ss.strands) {
            expect(ss.sheets[strand.sheet].strands).toContain(ss.strands.indexOf(strand));
            for (let i = strand.start; i <= strand.end; i++) covered[i] = SS_STRAND;
        }
        const letter = { alpha: "H", "3-10": "G", pi: "I", ppii: "P" };
        for (const helix of ss.helices) {
            for (let i = helix.start; i <= helix.end; i++) covered[i] = letter[helix.type];
            // Alpha and pi helices are right-handed in these structures; polyproline II is left-handed. (Short
            // 3-10 helices can be either.)
            if (helix.type !== "3-10") expect(helix.rightHanded).toBe(helix.type !== "ppii");
        }
        for (let i = 0; i < count; i++) if ("HGIPE".includes(ss.codes[i])) expect(covered[i]).toBe(ss.codes[i]);
        expect(covered.filter(c => c !== SS_LOOP).length).toBe([...ss.codes].filter(c => "HGIPE".includes(c)).length);
    };

    it.each(FIXTURES)("%s: bridges, ladders, sheets, strands and helices agree with the codes", id => {
        consistent(assigned(fixture(id)).ss);
    });

    it("has ubiquitin's sheet: five strands, a parallel and three antiparallel ladders", () => {
        const { ss } = assigned(fixture("1ubq"));
        const number = (i: number) => ss.backbone.residues[i].seqNum;
        // The sheet, and a lone bridge (22 to 55) that is a sheet of its own.
        expect(ss.sheets.length).toBe(2);
        expect(ss.sheets[0].strands.length).toBe(5);
        expect(ss.strands.map(s => [number(s.start), number(s.end)])).toEqual([
            [2, 7],
            [12, 16],
            [41, 45],
            [48, 49],
            [66, 71],
        ]);
        const ladders = ss.ladders.filter(l => l.bridges.length > 1);
        expect(ladders.map(l => [l.parallel, number(l.first[0]), number(l.first[1]), number(l.second[0]), number(l.second[1])])).toEqual([
            [false, 2, 6, 12, 16],
            [true, 4, 7, 66, 69],
            [false, 41, 44, 68, 71],
            [false, 44, 45, 48, 49],
        ]);
        const lone = ss.ladders.find(l => l.bridges.length === 1)!;
        expect([number(lone.first[0]), number(lone.second[0]), ss.codes[lone.first[0]], ss.codes[lone.second[0]]]).toEqual([
            22,
            55,
            "B",
            "B",
        ]);
        const helix = ss.helices.find(h => h.type === "alpha")!;
        expect([number(helix.start), number(helix.end), helix.rightHanded]).toEqual([23, 34, true]);
    });

    it("says which way a helix turns", () => {
        // 1igt's heavy chain has a left-handed 3-10 turn at 162 to 164; its other helices are right-handed.
        const { ss } = assigned(fixture("1igt"));
        const left = ss.helices.filter(h => h.type !== "ppii" && !h.rightHanded);
        expect(left.map(h => [h.type, ss.backbone.residues[h.start].seqNum, ss.backbone.residues[h.end].seqNum])).toEqual([
            ["3-10", 162, 164],
        ]);
    });

    it("has a ladder across a bulge as one ladder, the bulge in the strand", () => {
        // 1ten: two extra residues on one strand and one on the other.
        const small = assigned(fixture("1ten")).ss;
        expect(bulges(small).map(b => b.steps)).toEqual([[2, 1]]);
        // 1yge: four extra residues on one strand, the most a bulge can have, and one on the other.
        const large = assigned(fixture("1yge")).ss;
        const widest = bulges(large).find(b => b.steps[0] === 4)!;
        expect([widest.steps, widest.from]).toEqual([[4, 1], 45]);
        for (const ss of [small, large])
            for (const { ladder } of bulges(ss)) {
                expect(ladder.bulges).toBeGreaterThan(0);
                for (const [from, to] of [ladder.first, ladder.second])
                    for (let i = from; i <= to; i++) expect(ss.codes[i]).toBe(SS_STRAND);
            }
    });

    it("has no bulge across a chain break", () => {
        const f = fixture("1ten");
        const whole = assigned(f).ss;
        const [bulge] = bulges(whole);
        // The strand with two extra residues: break the chain between the two, by calling what follows chain B.
        // The bridges either side keep a neighbour on both sides, so they stay.
        const onFirst = bulge.after.i - bulge.before.i === 3;
        const second = onFirst ? bulge.before.i + 2 : Math.min(bulge.before.j, bulge.after.j) + 2;
        expect(whole.codes.slice(second - 1, second + 1)).toBe("EE");
        let renaming = false;
        const cutAt = whole.backbone.residues[second].resNo;
        const atoms = atomsOf(f).map(a => {
            if (a.res_no === cutAt) renaming = true;
            return renaming ? { ...a, chain_id: "B" } : a;
        });
        const ss = secondaryStructureFromAtoms(atoms);
        expect(ss.backbone.linked[second - 1]).toBe(0);
        expect(ss.bridges.length).toBe(whole.bridges.length);
        expect(bulges(ss)).toEqual([]);
        expect(ss.ladders.length).toBe(whole.ladders.length + 1);
        // The two residues are no longer between the bridges of one ladder: not a strand's.
        expect(ss.codes.slice(second - 1, second + 1)).not.toContain(SS_STRAND);
    });

    it("has collagen as polyproline II, and none of it without the option", () => {
        const atoms = atomsOf(fixture("1cag"));
        const ss = secondaryStructureFromAtoms(atoms);
        const count = [...ss.codes].filter(c => c === SS_PPII_HELIX).length;
        expect(count).toBeGreaterThan(30);
        expect(ss.helices.every(h => h.type === "ppii" && !h.rightHanded)).toBe(true);
        expect(secondaryStructureFromAtoms(atoms, { polyproline: false }).codes).not.toContain(SS_PPII_HELIX);
        // A longer shortest stretch gives fewer.
        const longer = [...secondaryStructureFromAtoms(atoms, { polyprolineStretch: 6 }).codes].filter(c => c === SS_PPII_HELIX).length;
        expect(longer).toBeLessThan(count);
    });

    it("gives a pi helix precedence over an alpha helix, unless told not to", () => {
        for (const [id, expected] of [
            ["1mbn", 5],
            ["5a3h", 10],
        ] as const) {
            const backbone = buildBackbone(atomsOf(fixture(id)));
            const pi = assignSecondaryStructure(backbone);
            const alpha = assignSecondaryStructure(backbone, { piOverAlpha: false });
            const piResidues = [...pi.codes].map((c, i) => (c === SS_PI_HELIX ? i : -1)).filter(i => i >= 0);
            expect(piResidues.length).toBe(expected);
            // Each pi helix overlaps an alpha helix; without precedence the alpha helix keeps its residues, and the
            // rest of the pi helix is left a turn.
            expect(alpha.codes).not.toContain(SS_PI_HELIX);
            const under = piResidues.map(i => alpha.codes[i]);
            expect(under.every(c => c === SS_ALPHA_HELIX || c === "T")).toBe(true);
            expect(under).toContain(SS_ALPHA_HELIX);
        }
    });

    it("a weaker hydrogen bond cutoff gives more structure, and bonds found beforehand give the same", () => {
        const backbone = buildBackbone(atomsOf(fixture("5a3h")));
        const usual = assignSecondaryStructure(backbone);
        const loose = assignSecondaryStructure(backbone, { hydrogenBondEnergy: -0.3 });
        const structured = (ss: SecondaryStructure) => [...ss.codes].filter(c => "HGIEB".includes(c)).length;
        expect(structured(loose)).toBeGreaterThan(structured(usual));
        const bonds = findBackboneHydrogenBonds(backbone, { maxEnergy: -0.05 });
        expect(assignSecondaryStructure(backbone, { hydrogenBonds: bonds }).codes).toBe(usual.codes);
    });
});

describe("what a ribbon draws of it", () => {
    const letters = (classes: Uint8Array) =>
        [...classes].map(c => (c === RIBBON_SSE_HELIX ? "H" : c === RIBBON_SSE_STRAND ? "E" : "-")).join("");
    const drawn = (id: string, policy = {}) =>
        letters(ribbonSecondaryStructureClasses(assigned(fixture(id)).ss, { ...defaultRibbonSecondaryStructurePolicy, ...policy }));

    it("3-10 and pi helices are helix, lone bridges and polyproline II coil", () => {
        const { ss } = assigned(fixture("1ubq"));
        //                 MQIFVKTLTGKTITLEVEPSDTIENVKAKIQDKEGIPPDQQRLIFAGKQLEDGRTLSDYNIQKESTLHLVLRLRGG
        expect(ss.codes).toBe("-EEEEEETTS-EEEEE--TTSBHHHHHHHHHHHH---GGGEEEEETTEEPPTTSBTGGGTPPTT-EEEEEE--S--");
        expect(drawn("1ubq")).toBe("-EEEEEE----EEEEE------HHHHHHHHHHHH---HHHEEEEE--EE-------HHH------EEEEEE-----");
        // Myoglobin's pi helix is the end of an alpha helix: one helix.
        const myoglobin = assigned(fixture("1mbn")).ss;
        const pi = myoglobin.codes.indexOf("IIIII");
        expect(myoglobin.codes.slice(pi - 3, pi + 5)).toBe("HHHIIIII");
        expect(drawn("1mbn").slice(pi - 3, pi + 5)).toBe("HHHHHHHH");
    });

    it("draws only alpha helices as helix when 3-10 and pi helices are switched off", () => {
        const alphaOnly = { ...defaultRibbonSecondaryStructurePolicy, helix310AndPiAsHelix: false };
        const drawnAlphaOnly = (id: string) => {
            const ss = secondaryStructureFromAtoms(atomsOf(fixture(id)), ribbonSecondaryStructureOptions(alphaOnly));
            return { codes: ss.codes, drawn: letters(ribbonSecondaryStructureClasses(ss, alphaOnly)) };
        };
        // Ubiquitin's two 3-10 helices are coil; its alpha helix and strands as before.
        expect(drawnAlphaOnly("1ubq").drawn).toBe("-EEEEEE----EEEEE------HHHHHHHHHHHH------EEEEE--EE----------------EEEEEE-----");
        // No 3-10 helix is drawn anywhere, however long, and nothing but helices changes.
        for (const id of FIXTURES) {
            const { codes, drawn: off } = drawnAlphaOnly(id);
            const on = drawn(id);
            for (let i = 0; i < codes.length; i++) {
                if (codes[i] === "G" || codes[i] === "I") expect(off[i]).toBe("-");
                if (off[i] !== on[i]) expect([on[i], off[i]]).toEqual(["H", "-"]);
            }
        }
        // The record is then made with alpha over pi, as the 1983 DSSP: myoglobin's helix that ends as a pi helix
        // (HHHIIIII) is helix as far as it is an alpha helix (three residues of the five), not cut where pi starts.
        const myoglobin = assigned(fixture("1mbn")).ss;
        const pi = myoglobin.codes.indexOf("IIIII");
        const { codes, drawn: off } = drawnAlphaOnly("1mbn");
        expect(codes.slice(pi - 3, pi + 5)).toBe("HHHHHHTT");
        expect(off.slice(pi - 3, pi + 5)).toBe("HHHHHH--");
        // Taken from the usual record instead, the helix would stop where pi starts.
        expect(letters(ribbonSecondaryStructureClasses(myoglobin, alphaOnly)).slice(pi - 3, pi + 5)).toBe("HHH-----");
        expect(ribbonSecondaryStructureOptions(defaultRibbonSecondaryStructurePolicy)).toEqual({ piOverAlpha: true });
    });

    it("draws lone bridges and polyproline II when asked", () => {
        const bridges = drawn("1ubq", { loneBridgeAsStrand: true, shortestStrand: 1 });
        expect([bridges[21], bridges[54]]).toEqual(["E", "E"]);
        // A lone bridge is one residue: the shortest strand still applies.
        expect(drawn("1ubq", { loneBridgeAsStrand: true })).toBe(drawn("1ubq"));
        expect(drawn("1cag")).not.toContain("H");
        const collagen = drawn("1cag", { polyprolineAsHelix: true });
        expect([...collagen].filter(c => c === "H").length).toBeGreaterThan(30);
        // Polyproline II of fewer residues than the shortest helix stays coil: ubiquitin's are two long.
        expect(drawn("1ubq", { polyprolineAsHelix: true })).toBe(drawn("1ubq"));
    });

    it("draws nothing shorter than the shortest helix and strand, counted over what is drawn alike", () => {
        for (const id of FIXTURES) {
            const { ss } = assigned(fixture(id));
            const classes = ribbonSecondaryStructureClasses(ss);
            for (let i = 0; i < classes.length;) {
                let j = i;
                while (j + 1 < classes.length && ss.backbone.linked[j] && classes[j + 1] === classes[i]) j++;
                if (classes[i] === RIBBON_SSE_HELIX) expect(j - i + 1).toBeGreaterThanOrEqual(3);
                if (classes[i] === RIBBON_SSE_STRAND) expect(j - i + 1).toBeGreaterThanOrEqual(2);
                i = j + 1;
            }
        }
        // 5a3h: a 3-10 helix on the end of an alpha helix (HHHHGGG) is kept at any shortest helix up to seven; one
        // on its own (GGG) goes at four.
        const { ss } = assigned(fixture("5a3h"));
        const joined = ss.codes.indexOf("HHHHGGG");
        const alone = ss.codes.indexOf("-GGGB");
        expect(joined).toBeGreaterThan(0);
        expect(alone).toBeGreaterThan(0);
        expect(drawn("5a3h").slice(alone, alone + 5)).toBe("-HHH-");
        const four = drawn("5a3h", { shortestHelix: 4 });
        expect(four.slice(joined, joined + 7)).toBe("HHHHHHH");
        expect(four.slice(alone, alone + 5)).toBe("-----");
    });

    it("counts lengths up to a chain break", () => {
        // A helix cut in two, three residues after its start: the three are too few for a helix of four.
        const helix = fixture("1mbn");
        const whole = assigned(helix).ss;
        const start = whole.codes.indexOf("HHHHHHHH");
        let renaming = false;
        const cutAt = whole.backbone.residues[start + 3].resNo;
        const atoms = atomsOf(helix).map(a => {
            if (a.res_no === cutAt) renaming = true;
            return renaming ? { ...a, chain_id: "B" } : a;
        });
        const ss = secondaryStructureFromAtoms(atoms);
        // The assignment itself loses the helix's start at the break; force the three residues to helix to test
        // the policy alone.
        const forced = { ...ss, codes: "HHH".padStart(start + 3, "-") + "H".repeat(8) + "-".repeat(ss.codes.length - start - 11) };
        const classes = letters(ribbonSecondaryStructureClasses(forced, { ...defaultRibbonSecondaryStructurePolicy, shortestHelix: 4 }));
        expect(classes.slice(start, start + 11)).toBe("---HHHHHHHH");
    });

    it("is a source of secondary structure for the ribbons, kept by policy", async () => {
        const atoms = atomsOf(fixture("1ubq"));
        const never = async () => {
            throw new Error("Coot is not asked");
        };
        const source = await ribbonSecondaryStructure(atoms, 0, SS_USAGE_MOORHEN, ["1"], never);
        expect(source?.kind).toBe("codes");
        if (source?.kind !== "codes") return;
        expect(source.codes).toEqual(ribbonSecondaryStructureCodes(secondaryStructureFromAtoms(atoms)));
        expect(source.codes.get("1/A/25")).toBe(RIBBON_SSE_HELIX);
        expect(source.codes.get("1/A/3")).toBe(RIBBON_SSE_STRAND);
        expect(source.codes.get("1/A/22")).toBe(RIBBON_SSE_COIL);
        expect(source.codes.get("1/A/39")).toBe(RIBBON_SSE_HELIX);
        // The same atoms and policy: the same answer, not worked out again.
        expect(await ribbonSecondaryStructure(atoms, 0, SS_USAGE_MOORHEN, ["1"], never)).toBe(source);
        expect(await ribbonSecondaryStructure(atoms, 0, SS_USAGE_MOORHEN, ["1"], never, { ...defaultRibbonSecondaryStructurePolicy })).toBe(
            source
        );
        // Another policy: another key, another answer - each switch of the policy tells.
        const key = ribbonSecondaryStructureKey(SS_USAGE_MOORHEN);
        expect(key).toBe(ribbonSecondaryStructureKey(SS_USAGE_MOORHEN, defaultRibbonSecondaryStructurePolicy));
        const policies = [
            { helix310AndPiAsHelix: false },
            { polyprolineAsHelix: true },
            { loneBridgeAsStrand: true },
            { shortestHelix: 4 },
            { shortestStrand: 1 },
        ].map(change => ({ ...defaultRibbonSecondaryStructurePolicy, ...change }));
        const keys = policies.map(policy => ribbonSecondaryStructureKey(SS_USAGE_MOORHEN, policy));
        expect(new Set([key, ...keys]).size).toBe(policies.length + 1);
        // The other sources do not depend on it.
        expect(ribbonSecondaryStructureKey(2, policies[0])).toBe(ribbonSecondaryStructureKey(2));
        const bridges = { ...defaultRibbonSecondaryStructurePolicy, loneBridgeAsStrand: true, shortestStrand: 1 };
        const other = await ribbonSecondaryStructure(atoms, 0, SS_USAGE_MOORHEN, ["1"], never, bridges);
        expect(other?.kind === "codes" && other.codes.get("1/A/22")).toBe(RIBBON_SSE_STRAND);
        // 3-10 and pi helices switched off: ubiquitin's 3-10 helix at 38-40 is coil.
        const alphaOnly = await ribbonSecondaryStructure(atoms, 0, SS_USAGE_MOORHEN, ["1"], never, policies[0]);
        expect(alphaOnly?.kind === "codes" && alphaOnly.codes.get("1/A/39")).toBe(RIBBON_SSE_COIL);
        expect(alphaOnly?.kind === "codes" && alphaOnly.codes.get("1/A/25")).toBe(RIBBON_SSE_HELIX);
        // Its record is made as the policy asks (alpha over pi): myoglobin's helix that ends as a pi helix.
        const myoglobin = atomsOf(fixture("1mbn"));
        const myoglobinAlphaOnly = await ribbonSecondaryStructure(myoglobin, 0, SS_USAGE_MOORHEN, ["1"], never, policies[0]);
        const alphaOverPi = secondaryStructureFromAtoms(myoglobin, { piOverAlpha: false });
        expect(myoglobinAlphaOnly?.kind === "codes" && myoglobinAlphaOnly.codes).toEqual(
            ribbonSecondaryStructureCodes(alphaOverPi, policies[0])
        );
        expect(myoglobinAlphaOnly?.kind === "codes" && myoglobinAlphaOnly.codes).not.toEqual(
            ribbonSecondaryStructureCodes(secondaryStructureFromAtoms(myoglobin), policies[0])
        );
        // And the first is still kept.
        expect(await ribbonSecondaryStructure(atoms, 0, SS_USAGE_MOORHEN, ["1"], never)).toBe(source);
    });
});
