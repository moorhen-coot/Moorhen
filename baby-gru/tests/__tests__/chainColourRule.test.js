/**
 * The chain colours rule (utils/chainColours.ts) in a molecule, with real Coot and gemmi.
 *
 * The rule's entries are whole chains, read by three readers: gemmi, Moorhen's own matcher (ribbons, smooth
 * surfaces) and MMDB in Coot (bonds). Each must paint every atom - protein, ligand and water alike, wherever the
 * chain's atoms are in the file - in its chain's colour.
 */
import { WorkerWrapper } from "../../src/InstanceManager/CommandCentre/WorkerWrapper";
import { _MoorhenReduxStore as MoorhenReduxStore } from "../../src/store/MoorhenReduxStore";
import { MoorhenMolecule } from "../../src/utils/MoorhenMolecule";
import { MoleculeRepresentation } from "../../src/utils/Representation/MoorhenMoleculeRepresentation";
import { chainColourRule, chainColoursOfData, chainGroupsBySequence, distinctChainNames } from "../../src/utils/chainColours";
import { colourPalette, paletteColours } from "../../src/utils/colourPalettes";
import { colourAtomsByRules } from "../../src/utils/colourRuleAtoms";
import moorhen_test_use_gemmi from "../MoorhenTestsSettings";
import { MockMoorhenCommandCentre } from "../__mocks__/mockMoorhenCommandCentre";

jest.setTimeout(170000);

const fs = require("fs");
const path = require("path");
const { createCootModule, createGemmiModule } = require("../wasmModules.cjs");

let cootModule;
const instance = {
    store: MoorhenReduxStore,
    paths: { monomerLibraryPath: "https://raw.githubusercontent.com/MRC-LMB-ComputationalStructuralBiology/monomers/master/" },
    triggerMoleculeChanged: jest.fn(),
};

global.fetch = url => {
    if (url.startsWith("http")) return Promise.reject(new Error("no network in this test"));
    return Promise.resolve({ ok: true, text: async () => fs.readFileSync(url, { encoding: "utf8", flag: "r" }) });
};

let log;
beforeAll(async () => {
    cootModule = await createCootModule({ print: () => {}, printErr: () => {} });
    const gemmiModule = await createGemmiModule({ print: () => {}, printErr: () => {} });
    global.window = { CCP4Module: cootModule, gemmiModule };
    const molecules_container = new cootModule.molecules_container_js(false);
    molecules_container.set_use_gemmi(moorhen_test_use_gemmi);
    instance.commandCentre = new MockMoorhenCommandCentre(molecules_container, cootModule);
    instance.workerCommand = new WorkerWrapper(instance.commandCentre);
    // The loading of a molecule says a great deal
    log = jest.spyOn(console, "log").mockImplementation(() => {});
});
afterAll(() => log.mockRestore());

const rgbOf = hex => [1, 3, 5].map(i => parseInt(hex.slice(i, i + 2), 16) / 255);

const load = async file => {
    const molecule = new MoorhenMolecule(instance);
    await molecule.loadToCootFromString(fs.readFileSync(path.join(__dirname, "..", "test_data", file), "utf8"), file);
    return molecule;
};

/** The atoms not in the colour expected of their chain, with each of the three readers of a rule's selections. */
const paintedWrong = async (molecule, rule, colourOfChain) => {
    const atoms = await molecule.gemmiAtomsForCid("/*/*/*/*");
    const expected = atom => rgbOf(colourOfChain[atom.chain_id]);
    const wrong = colours =>
        atoms
            .filter((atom, i) => expected(atom).some((x, k) => Math.abs(colours[4 * i + k] - x) > 0.003))
            .map(atom => `${atom.chain_id}/${atom.res_no}/${atom.name}`);
    const rules = rule.getUserDefinedColours();

    // gemmi: each entry's selection is its chains' atoms, all of them and no others
    const byGemmi = new Float32Array(4 * atoms.length).fill(-1);
    // (An atom by its chain, name and place: serial numbers come twice in a molecule that others were merged into)
    const whichAtom = atom => `${atom.chain_id}|${atom.name}|${atom.x}|${atom.y}|${atom.z}`;
    const index = new Map(atoms.map((atom, i) => [whichAtom(atom), i]));
    expect(index.size).toBe(atoms.length);
    for (const { cid, rgba } of rules) {
        const chains = cid.slice(2).split(",");
        const selected = await molecule.gemmiAtomsForCid(cid);
        expect(selected.length).toBe(atoms.filter(atom => chains.includes(atom.chain_id)).length);
        for (const atom of selected) byGemmi.set(rgba, 4 * index.get(whichAtom(atom)));
    }

    // Moorhen's own matcher, as ribbons and smooth surfaces use it: without asking gemmi
    const asked = [];
    const ours = await colourAtomsByRules(atoms, rules, cid => {
        asked.push(cid);
        return molecule.gemmiAtomsForCid(cid);
    });
    expect(asked).toEqual([]);

    // Coot (MMDB), drawing bonds: the bonds it draws from each carbon atom are in the colour of the atom's chain.
    // (Its first group of instances is the atoms' balls, which come back in one colour here whatever the rules
    // are; the bonds are the groups after it.)
    const rep = new MoleculeRepresentation("CBs", "/*/*/*/*", molecule.commandCentre);
    rep.setParentMolecule(molecule);
    rule.setParentRepresentation(rep);
    rep.colourRules = [rule];
    await rep.applyColourRules();
    const [mesh] = await rep.getCootSelectionBondBuffers("CBs", "/*/*/*/*");
    const at = new Map();
    const key = (x, y, z) => `${Math.round(x * 100)},${Math.round(y * 100)},${Math.round(z * 100)}`;
    mesh.instance_origins[0].forEach((origins, group) => {
        if (group === 0) return;
        const colours = mesh.col_tri[0][group];
        for (let i = 0; 3 * i < origins.length; i++) {
            const k = key(origins[3 * i], origins[3 * i + 1], origins[3 * i + 2]);
            if (!at.has(k)) at.set(k, []);
            at.get(k).push(Array.from(colours.slice(4 * i, 4 * i + 3)));
        }
    });
    const byCoot = [];
    const seen = {};
    const carbons = {};
    for (const atom of atoms) {
        if (atom.element !== "C") continue;
        carbons[atom.chain_id] = (carbons[atom.chain_id] ?? 0) + 1;
        const drawn = at.get(key(atom.x, atom.y, atom.z));
        if (!drawn) continue;
        seen[atom.chain_id] = (seen[atom.chain_id] ?? 0) + 1;
        if (drawn.some(colour => colour.some((x, k) => Math.abs(x - expected(atom)[k]) > 0.01)))
            byCoot.push(`${atom.chain_id}/${atom.res_no}/${atom.name}`);
    }
    return { atoms, gemmi: wrong(byGemmi), matcher: wrong(ours), coot: byCoot, seen, carbons };
};

describe("the chain colours rule in a molecule", () => {
    // 4dfr: two copies of dihydrofolate reductase, A and B, each with its methotrexate and waters after both proteins
    test("gemmi, Moorhen's matcher and Coot each paint every atom in its chain's colour", async () => {
        const molecule = await load("4dfr.pdb");
        const rule = chainColourRule(molecule, "Kingfisher");
        const [a, b] = paletteColours(colourPalette("Kingfisher"), 2);
        expect(rule.multiColourData).toBe(`//A^${a}|//B^${b}`);
        expect(chainColoursOfData(rule.multiColourData)).toEqual([
            { chains: ["A"], colour: a },
            { chains: ["B"], colour: b },
        ]);
        const painted = await paintedWrong(molecule, rule, { A: a, B: b });
        expect(new Set(painted.atoms.map(atom => atom.chain_id))).toEqual(new Set(["A", "B"]));
        // Each chain's atoms are in more than one place in the file: protein, then ligand, then water
        const runs = painted.atoms.map(atom => atom.chain_id).filter((chain, i, all) => chain !== all[i - 1]);
        expect(runs.length).toBeGreaterThan(2);
        expect(painted.gemmi).toEqual([]);
        expect(painted.matcher).toEqual([]);
        expect(painted.coot).toEqual([]);
        // Most carbon atoms of each chain are found at the start of a bond (about three in four)
        for (const chain of ["A", "B"]) {
            expect(painted.carbons[chain]).toBeGreaterThan(800);
            expect(painted.seen[chain]).toBeGreaterThan(0.6 * painted.carbons[chain]);
        }
    });

    test("chains of one sequence share one entry, which the three paint in its colour", async () => {
        const molecule = await load("4dfr.pdb");
        // The two copies are one sequence; a second colour for one of them would show
        const rule = chainColourRule(molecule, "Kingfisher", { sameSequenceSameColour: true });
        const [a, b] = paletteColours(colourPalette("Kingfisher"), 2);
        expect(rule.multiColourData).toBe(`//A,B^${a}`);
        const painted = await paintedWrong(molecule, rule, { A: a, B: a });
        expect(painted.gemmi).toEqual([]);
        expect(painted.matcher).toEqual([]);
        expect(painted.coot).toEqual([]);
        expect(painted.seen.A + painted.seen.B).toBeGreaterThan(0.6 * (painted.carbons.A + painted.carbons.B));
        // And a list of chains beside a single chain: the list is not read as its first chain alone, or as every chain
        const mixed = chainColourRule(molecule, [
            { chains: ["B", "A"], colour: a },
            { chains: ["B"], colour: b },
        ]);
        expect(mixed.multiColourData).toBe(`//B,A^${a}|//B^${b}`);
        const paintedMixed = await paintedWrong(molecule, mixed, { A: a, B: b });
        expect(paintedMixed.gemmi).toEqual([]);
        expect(paintedMixed.matcher).toEqual([]);
        expect(paintedMixed.coot).toEqual([]);
    });

    test("real structures: copies numbered apart, copies with a residue missing or modelled differently, sugar chains", async () => {
        const groups = async file => {
            const molecule = await load(file);
            return chainGroupsBySequence(distinctChainNames(molecule.getChainNames()), molecule.sequences, molecule.ligands);
        };
        // 5fjj: four copies of a protein, A and C of 839 residues, B and D without the last; and 31 chains of sugars,
        // which are together where they are the same sugars in the same order (read from the file: NAG-NAG-BMA
        // for E, G and W, NAG-NAG for I, L, Q..., and so on)
        expect(await groups("5fjj.pdb")).toEqual([
            ["A", "B", "C", "D"],
            ["E", "G", "W"],
            ["F", "M", "O", "U", "e"],
            ["H", "P"],
            ["I", "L", "Q", "T", "Y", "b", "c", "d", "g"],
            ["J", "N"],
            ["K", "R", "Z", "a", "h", "i"],
            ["S", "V"],
            ["X"],
            ["f"],
        ]);
        // 3j2w: five proteins, four copies of each numbered 1000 apart; of M, N, O and P, the last has its last
        // residue as MET where the others have LEU
        expect(await groups("3j2w.pdb")).toEqual([
            ["A", "B", "C", "D"],
            ["M", "N", "O", "P"],
            ["E", "F", "G", "H"],
            ["Q", "R", "S", "T"],
            ["I", "J", "K", "L"],
        ]);
        // 5a3h: a protein, and a chain of its ligand; 4dfr: two copies
        expect(await groups("5a3h.pdb")).toEqual([["A"], ["B"]]);
        expect(await groups("4dfr.pdb")).toEqual([["A", "B"]]);
    });
});
