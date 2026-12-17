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
import { colourPalette, cootChainColours, paletteColours } from "../../src/utils/colourPalettes";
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

// What Coot gave the first chains of 5fjj.pdb read as its first molecule, and of a molecule read second, when these
// tests were written (get_colour_rules, libcootapi built from Coot 1.0)
const COOT_FIRST_MOLECULE = ["#a08766", "#6ca066", "#6694a0", "#8466a0", "#a0666f", "#97a066", "#66a081", "#6672a0", "#a0669a", "#a07e66"];
const COOT_SECOND_MOLECULE = ["#66a06e", "#6685a0", "#9466a0", "#a06c66", "#88a066", "#66a091", "#6966a0", "#a0668a", "#a08e66"];

// First in this file: the molecules' numbers in Coot, which its colours depend on, are counted from here
describe("the rule a molecule starts with", () => {
    /** The molecule's one rule: its chains, one an entry, and their colours. */
    const startingRule = molecule => {
        expect(molecule.defaultColourRules.length).toBe(1);
        const [rule] = molecule.defaultColourRules;
        expect([rule.ruleType, rule.propertyType, rule.label, rule.isMultiColourRule, rule.applyColourToNonCarbonAtoms]).toEqual([
            "chains",
            "chains",
            "Chains",
            true,
            false,
        ]);
        expect(rule.parentMolecule).toBe(molecule);
        const chainColours = chainColoursOfData(rule.multiColourData);
        for (const { chains } of chainColours) expect(chains.length).toBe(1);
        return { rule, chains: chainColours.map(({ chains }) => chains[0]), colours: chainColours.map(({ colour }) => colour) };
    };

    test("is one rule for all its chains, each in the colour Coot gives it - and Coot's colours are worked out the same here", async () => {
        const first = await load("5fjj.pdb");
        expect(first.molNo).toBe(0);
        const { chains, colours } = startingRule(first);
        // Coot's order: the chains by name, capitals before small letters
        expect(chains).toEqual([..."ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghi"]);
        expect(new Set(first.getChainNames())).toEqual(new Set(chains));
        // Coot's colours, as it gives them now, and as it gave them
        const coot = await instance.workerCommand.get_colour_rules(first.molNo);
        expect(coot.map(rule => rule.first)).toEqual(chains.map(chain => `//${chain}`));
        expect(colours).toEqual(coot.map(rule => rule.second));
        expect(colours.slice(0, 10)).toEqual(COOT_FIRST_MOLECULE);
        // The "Coot" palette is these: the same colours worked out in Moorhen, however many chains
        expect(cootChainColours(35, 0)).toEqual(colours);
        expect(paletteColours(colourPalette("Coot"), 35)).toEqual(colours);

        // Each molecule after is started somewhere else on the wheel: no chain in the colour it has in the first
        const numbers = [0];
        for (const file of ["3j2w.pdb", "5fjj.pdb", "4dfr.pdb", "5a3h.pdb", "5fjj.pdb", "3j2w.pdb"]) {
            const molecule = await load(file);
            numbers.push(molecule.molNo);
            const later = startingRule(molecule);
            const cootLater = await instance.workerCommand.get_colour_rules(molecule.molNo);
            expect(later.chains).toEqual(cootLater.map(rule => rule.first.slice(2)));
            expect(later.colours).toEqual(cootLater.map(rule => rule.second));
            expect(cootChainColours(later.colours.length, molecule.molNo)).toEqual(later.colours);
            later.colours.forEach((colour, index) => expect(colour).not.toBe(colours[index]));
            if (molecule.molNo === 1) expect(later.colours.slice(0, 9)).toEqual(COOT_SECOND_MOLECULE);
        }
        expect(numbers).toEqual([0, 1, 2, 3, 4, 5, 6]);
    });

    test("paints every atom in its chain's colour, with gemmi, Moorhen's matcher and Coot", async () => {
        const molecule = await load("4dfr.pdb");
        const { rule, chains, colours } = startingRule(molecule);
        expect(chains).toEqual(["A", "B"]);
        expect(colours[0]).not.toBe(colours[1]);
        const painted = await paintedWrong(molecule, rule, { A: colours[0], B: colours[1] });
        expect(painted.gemmi).toEqual([]);
        expect(painted.matcher).toEqual([]);
        expect(painted.coot).toEqual([]);
        for (const chain of ["A", "B"]) expect(painted.seen[chain]).toBeGreaterThan(0.6 * painted.carbons[chain]);
        // A representation with no colours of its own is drawn with it
        const representation = new MoleculeRepresentation("CRs", "/*/*/*/*", instance.commandCentre);
        representation.setParentMolecule(molecule);
        expect(representation.useDefaultColourRules).toBe(true);
        expect(representation.colourRules).toEqual([rule]);
    });

    test("leaves a chain with no name the rule of its own it had, before the rule for the others", async () => {
        // 5a3h with its ligand's chain, B, given no name
        const text = fs.readFileSync(path.join(__dirname, "..", "test_data", "5a3h.pdb"), "utf8");
        const unnamed = text
            .split("\n")
            .map(line => (/^(ATOM|HETATM|ANISOU|TER)/.test(line) && line[21] === "B" ? `${line.slice(0, 21)} ${line.slice(22)}` : line))
            .join("\n");
        expect(unnamed).not.toBe(text);
        const molecule = new MoorhenMolecule(instance);
        await molecule.loadToCootFromString(unnamed, "unnamed.pdb");
        expect(new Set(molecule.getChainNames())).toEqual(new Set(["A", ""]));
        const coot = await instance.workerCommand.get_colour_rules(molecule.molNo);
        expect(coot.map(rule => rule.first)).toEqual(["//", "//A"]);
        expect(molecule.defaultColourRules.map(rule => [rule.ruleType, rule.cid, rule.color, rule.label, rule.multiColourData])).toEqual([
            ["chain", "//", coot[0].second, "//", ""],
            ["chains", "/*/*/*/*", "#ffffff", "Chains", `//A^${coot[1].second}`],
        ]);
        expect(molecule.defaultColourRules[0].parentMolecule).toBe(molecule);
        expect(molecule.defaultColourRules[0].isMultiColourRule).toBe(false);
    });

    test("is given the chains the molecule gets later, in a colour each, and keeps the colours it has", async () => {
        const molecule = await load("5a3h.pdb");
        const other = await load("4dfr.pdb");
        const before = startingRule(molecule);
        expect(before.chains).toEqual(["A", "B"]);
        // 4dfr's A and B come in as C and D
        await molecule.mergeMolecules([other], false, false);
        const merged = startingRule(molecule);
        expect(merged.rule).toBe(before.rule);
        expect(merged.chains).toEqual(["A", "B", "C", "D"]);
        expect(new Set(molecule.getChainNames())).toEqual(new Set(merged.chains));
        expect(merged.colours.slice(0, 2)).toEqual(before.colours);
        for (const colour of merged.colours.slice(2)) expect(colour).toMatch(/^#[0-9a-f]{6}$/);
        // The whole molecule is still painted by the one rule: old chains and new
        const colourOfChain = Object.fromEntries(merged.chains.map((chain, index) => [chain, merged.colours[index]]));
        const painted = await paintedWrong(molecule, merged.rule, colourOfChain);
        expect(new Set(painted.atoms.map(atom => atom.chain_id))).toEqual(new Set(["A", "B", "C", "D"]));
        expect(painted.gemmi).toEqual([]);
        expect(painted.matcher).toEqual([]);
        expect(painted.coot).toEqual([]);

        // A chain renamed: the new name in the rule. Named back, it has the colour the rule still has for it
        expect(await molecule.changeChainId("C", "X", false)).toBe(1);
        const renamed = startingRule(molecule);
        expect(renamed.chains).toEqual(["A", "B", "C", "D", "X"]);
        expect(renamed.colours.slice(0, 4)).toEqual(merged.colours);
        expect(await molecule.changeChainId("X", "C", false)).toBe(1);
        expect(startingRule(molecule).chains).toEqual(renamed.chains);
        expect(startingRule(molecule).colours).toEqual(renamed.colours);

        // A name a list of chains cannot hold: a rule of its own, as before
        expect(await molecule.changeChainId("B", "a b", false)).toBe(1);
        expect(molecule.defaultColourRules.length).toBe(2);
        expect(molecule.defaultColourRules[0]).toBe(before.rule);
        expect(chainColoursOfData(before.rule.multiColourData).map(({ chains }) => chains[0])).toEqual(renamed.chains);
        const [, own] = molecule.defaultColourRules;
        expect([own.ruleType, own.cid, own.label, own.isMultiColourRule]).toEqual(["chain", "//a b", "//a b", false]);
        expect(own.color).toMatch(/^#[0-9a-f]{6}$/);
    });

    test("is made when the rules are first read, from the chains the molecule then has - and again after the rules are set to none", async () => {
        // Not read yet: no chains to make it from
        const unread = new MoorhenMolecule(instance);
        expect(unread.defaultColourRules).toBeNull();
        const molecule = await load("5a3h.pdb");
        const { rule, chains, colours } = startingRule(molecule);
        expect(chains).toEqual(["A", "B"]);
        expect(colours).toEqual(cootChainColours(2, molecule.molNo));
        // The same rule each time it is read, and the one the user changes
        expect(molecule.defaultColourRules[0]).toBe(rule);
        rule.setMultiColourData("//A^#111111|//B^#222222");
        expect(startingRule(molecule).colours).toEqual(["#111111", "#222222"]);
        // No rules is the molecule's rules too: they are not made again for that
        molecule.defaultColourRules = [];
        expect(molecule.defaultColourRules).toEqual([]);
        // Set to none: the rule it starts with again, for the chains it has now
        await molecule.mergeMolecules([await load("4dfr.pdb")], false, false);
        molecule.defaultColourRules = null;
        const again = startingRule(molecule);
        expect(again.rule).not.toBe(rule);
        expect(again.chains).toEqual(["A", "B", "C", "D"]);
        expect(again.colours).toEqual(cootChainColours(4, molecule.molNo));

        // A molecule the worker made has no chains known until its atoms are fetched
        const fragment = await molecule.copyFragmentUsingCid("//B", false);
        expect(fragment.defaultColourRules).toBeNull();
        expect(fragment.gemmiStructureStale).toBe(true);
        await fragment.updateAtoms();
        const ofFragment = startingRule(fragment);
        expect(ofFragment.chains).toEqual(["B"]);
        expect(ofFragment.colours).toEqual(cootChainColours(1, fragment.molNo));
        // A copy is read from text: its rule is there at once, in the colours of its own number
        const copy = await molecule.copyMolecule(false);
        expect(startingRule(copy).chains).toEqual(["A", "B", "C", "D"]);
        expect(startingRule(copy).colours).toEqual(cootChainColours(4, copy.molNo));
        expect(copy.molNo).not.toBe(molecule.molNo);
    });

    test("tells those who asked when the molecule's rules change: the list, or a rule's colours", async () => {
        const molecule = await load("5a3h.pdb");
        const listener = jest.fn();
        const unsubscribe = molecule.subscribeToColourRules(listener);
        // Reading the rules, which makes the one it starts with, is not a change
        const { rule } = startingRule(molecule);
        expect(listener).not.toHaveBeenCalled();
        // Another palette, another colour
        rule.setMultiColourData("//A^#111111|//B^#222222");
        expect(listener).toHaveBeenCalledTimes(1);
        molecule.addColourRule("molecule", "/*/*/*/*", "#ff0000");
        expect(listener).toHaveBeenCalledTimes(2);
        molecule.defaultColourRules[1].setColor("#00ff00");
        expect(listener).toHaveBeenCalledTimes(3);
        molecule.defaultColourRules[1].setCid("//A");
        expect(listener).toHaveBeenCalledTimes(4);
        molecule.defaultColourRules = [rule];
        expect(listener).toHaveBeenCalledTimes(5);
        molecule.defaultColourRules = null;
        expect(listener).toHaveBeenCalledTimes(6);
        // A chain the molecule gets
        expect(await molecule.changeChainId("B", "X", false)).toBe(1);
        expect(listener).toHaveBeenCalledTimes(7);
        // One that fails does not stop the others, nor the change
        const error = jest.spyOn(console, "error").mockImplementation(() => {});
        const failing = molecule.subscribeToColourRules(() => {
            throw new Error("listener failure, expected by the test");
        });
        const later = jest.fn();
        molecule.subscribeToColourRules(later);
        molecule.defaultColourRules[0].setMultiColourData("//A^#333333");
        expect(molecule.defaultColourRules[0].multiColourData).toBe("//A^#333333");
        expect(later).toHaveBeenCalledTimes(1);
        expect(error).toHaveBeenCalledTimes(1);
        error.mockRestore();
        failing();
        // No more told once it has unsubscribed
        unsubscribe();
        molecule.defaultColourRules[0].setMultiColourData("//A^#444444");
        expect(listener).toHaveBeenCalledTimes(8);
        expect(later).toHaveBeenCalledTimes(2);

        // Told too when the rules a molecule starts with can first be read: once it is read from its file
        const unread = new MoorhenMolecule(instance);
        const early = jest.fn(() => unread.defaultColourRules?.length ?? 0);
        unread.subscribeToColourRules(early);
        await unread.loadToCootFromString(fs.readFileSync(path.join(__dirname, "..", "test_data", "5a3h.pdb"), "utf8"), "5a3h");
        expect(early).toHaveBeenCalledTimes(1);
        expect(early).toHaveReturnedWith(1);
        // and, for a molecule the worker made, once its atoms are fetched - but not each time they are after that
        const fragment = await unread.copyFragmentUsingCid("//B", false);
        const ofFragment = jest.fn(() => fragment.defaultColourRules?.length ?? 0);
        fragment.subscribeToColourRules(ofFragment);
        expect(fragment.defaultColourRules).toBeNull();
        await fragment.updateAtoms();
        expect(ofFragment).toHaveBeenCalledTimes(1);
        expect(ofFragment).toHaveReturnedWith(1);
        await fragment.updateAtoms();
        expect(ofFragment).toHaveBeenCalledTimes(1);
    });

    test("is not there to be given them when the molecule's rules are others: new chains have a rule each, as before", async () => {
        const molecule = await load("5a3h.pdb");
        const other = await load("4dfr.pdb");
        // One colour for all of it, and a rule of several colours that is not one for chains
        molecule.defaultColourRules = [];
        molecule.addColourRule("molecule", "/*/*/*/*", "#ff0000");
        molecule.addColourRule("b-factor", "/*/*/*/*", "#ffffff", true);
        molecule.defaultColourRules[1].setMultiColourData("//A/4-10^#00ff00");
        await molecule.mergeMolecules([other], false, false);
        expect(molecule.defaultColourRules.map(rule => [rule.ruleType, rule.cid, rule.multiColourData])).toEqual([
            ["molecule", "/*/*/*/*", ""],
            ["b-factor", "/*/*/*/*", "//A/4-10^#00ff00"],
            ["chain", "//C", ""],
            ["chain", "//D", ""],
        ]);
    });
});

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
