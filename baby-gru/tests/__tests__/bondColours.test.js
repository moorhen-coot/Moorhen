/**
 * Coot's bond colours in TS (src/utils/bonds/bondColours.ts) against Coot: colours measured from Coot's instanced
 * bonds (both backgrounds, molecules 1 and 3 for the carbon rotation, residues with no dictionary), and every
 * polymer atom and water of 5fjj against the balls of Coot's own colour-by-chain-and-dictionary bonds.
 */
import { MoorhenMolecule } from "../../src/utils/MoorhenMolecule"
import { MockMoorhenCommandCentre } from "../__mocks__/mockMoorhenCommandCentre"
import { WorkerWrapper } from "../../src/InstanceManager/CommandCentre/WorkerWrapper"
import { _MoorhenReduxStore as MoorhenReduxStore } from "../../src/store/MoorhenReduxStore"
import { BondColour, bondIndexColour, chainCarbonColour, cootAtomColour, elementColourIndex } from "../../src/utils/bonds/bondColours"
import moorhen_test_use_gemmi from "../MoorhenTestsSettings"

const path = require("path")
const fs = require("fs")
const { createCootModule, createGemmiModule } = require("../wasmModules.cjs")

jest.setTimeout(120000)

// Coordinates from the test data; the monomer library is not reached (as in CI without network), so the residue
// types Coot has dictionaries for are its own
global.fetch = (url) =>
    url.startsWith("http") ? Promise.reject(new Error("offline")) : Promise.resolve({ ok: true, text: async () => fs.readFileSync(url, "utf8") })

const close = (actual, expected, tolerance = 2e-4) => {
    expect(actual.length).toBeGreaterThanOrEqual(3)
    for (let i = 0; i < 3; i++) expect(Math.abs(actual[i] - expected[i])).toBeLessThan(tolerance)
}

describe("Coot's bond colours", () => {
    test("Element colours as measured from Coot, dark and light", () => {
        // element: [dark, light], molecule 0 (only carbon depends on the molecule)
        const measured = {
            N: [[0.25, 0.5125, 1], [0.1, 0.275, 0.6]],
            O: [[0.9, 0, 0.315], [0.6, 0.075, 0.2337]],
            S: [[0.873, 0.98, 0.2], [0.7, 0.455, 0]],
            P: [[0.89, 0.6135, 0.1], [0.5, 0.36, 0.1]],
            MG: [[0.169, 0.39, 0.05], [0.169, 0.39, 0.05]],
        }
        for (const [element, [dark, light]] of Object.entries(measured)) {
            close(bondIndexColour(elementColourIndex(element), 0, true), dark)
            close(bondIndexColour(elementColourIndex(element), 0, false), light)
        }
        // Residues with no dictionary
        close(bondIndexColour(BondColour.MAGENTA, 0, true), [0.7135, 0.2, 0.99])
        close(bondIndexColour(BondColour.MAGENTA, 0, false), [0.36, 0.1, 0.5])
    })

    test("Carbons of residues with no dictionary and of chains, as measured from Coot", () => {
        // Bonds of residues with no dictionary (NAG here) are coloured by atom type
        close(cootAtomColour({ element: "C", noDictionary: true, chainIndex: 1 }, 1, true, "bond"), [0.7, 0.4606, 0])
        close(cootAtomColour({ element: "C", noDictionary: true, chainIndex: 0 }, 3, true, "bond"), [0.7, 0.4662, 0])
        close(cootAtomColour({ element: "C", noDictionary: true, chainIndex: 0 }, 3, false, "bond"), [0.2, 0.1332, 0])
        close(cootAtomColour({ element: "C", noDictionary: true, chainIndex: 0 }, 3, false, "ball"), [0.36, 0.1, 0.5])
        const chains = [
            [[0.63, 0.4, 0.5561], [0.3956, 0.184, 0.3276]],
            [[0.63, 0.5467, 0.4], [0.3956, 0.319, 0.184]],
            [[0.4105, 0.63, 0.4], [0.1936, 0.3956, 0.184]],
        ]
        chains.forEach(([dark, light], chainIndex) => {
            close(chainCarbonColour(chainIndex, 3, true), dark)
            close(chainCarbonColour(chainIndex, 3, false), light)
        })
    })

    test("Elements outside Coot's table", () => {
        expect(elementColourIndex("ZN")).toBe(BondColour.GREY)
        expect(elementColourIndex("Cl")).toBe(BondColour.GREEN)
        expect(elementColourIndex(" K")).toBe(BondColour.VIOLET)
        // Fluorine's colour index (GREEN_BUT_SLIGHTLY_BLUE) is not in Coot's colour tables, so it takes the default
        // colour turned by its index: orange, not green
        close(bondIndexColour(BondColour.GREEN_BUT_SLIGHTLY_BLUE, 0, true), [0.8, 0.55, 0.2])
    })

    test("Polymer atoms and waters of 5fjj as Coot draws them", async () => {
        const cootModule = await createCootModule({ print: () => {}, printErr: () => {} })
        global.window = { CCP4Module: cootModule, gemmiModule: await createGemmiModule({ print: () => {}, printErr: () => {} }) }
        const molecules_container = new cootModule.molecules_container_js(false)
        molecules_container.set_use_gemmi(moorhen_test_use_gemmi)
        const commandCentre = new MockMoorhenCommandCentre(molecules_container, cootModule)
        const instance = {
            store: MoorhenReduxStore,
            paths: { monomerLibraryPath: "https://example.invalid/" },
            triggerMoleculeChanged: jest.fn(),
            commandCentre,
            workerCommand: new WorkerWrapper(commandCentre),
        }
        const molecule = new MoorhenMolecule(instance)
        await molecule.loadToCootFromURL(path.join(__dirname, "..", "test_data", "5fjj.pdb"), "5fjj")
        const atoms = await molecule.gemmiAtomsForCid("/*/*/*/*")
        const chainOrder = [...new Set(atoms.map((atom) => atom.chain_id))]
        const polymer = new Set(["ALA", "ARG", "ASN", "ASP", "CYS", "GLN", "GLU", "GLY", "HIS", "ILE", "LEU", "LYS", "MET", "PHE",
            "PRO", "SER", "THR", "TRP", "TYR", "VAL", "HOH"])
        const byPosition = new Map(atoms.map((atom) => [`${atom.x.toFixed(2)},${atom.y.toFixed(2)},${atom.z.toFixed(2)}`, atom]))

        const mismatches = new Map()
        for (const dark of [true, false]) {
            const mesh = await instance.workerCommand.get_bonds_mesh_instanced(molecule.molNo,
                ["COLOUR-BY-CHAIN-AND-DICTIONARY", dark, 0.1, 2, false, false, false, true, 1], "instanced_mesh")
            let checkedBalls = 0
            let checkedBonds = 0
            for (let g = 0; g < mesh.instance_origins[0].length; g++) {
                const origins = mesh.instance_origins[0][g]
                const colours = mesh.col_tri[0][g]
                const sizes = mesh.instance_sizes[0][g]
                // Balls are sized (r, r, r), bonds (r, r, length) and start at one of their atoms
                const balls = Math.abs(sizes[2] - sizes[0]) < 1e-6
                for (let i = 0; i < origins.length / 3; i++) {
                    const atom = byPosition.get(`${origins[3 * i].toFixed(2)},${origins[3 * i + 1].toFixed(2)},${origins[3 * i + 2].toFixed(2)}`)
                    if (!atom || !polymer.has(atom.res_name)) continue
                    // With no monomer library Coot has no dictionaries at all, so every residue is drawn as one with none
                    const input = { element: atom.element, noDictionary: true, chainIndex: chainOrder.indexOf(atom.chain_id) }
                    const expected = cootAtomColour(input, molecule.molNo, dark, balls ? "ball" : "bond")
                    // The peptide bond's carbon half keeps the chain colour (see cootAtomColour)
                    const peptide = !balls && atom.name === "C" ? cootAtomColour({ ...input, noDictionary: false }, molecule.molNo, dark, "bond") : null
                    const got = [colours[4 * i], colours[4 * i + 1], colours[4 * i + 2]]
                    const differs = (want) => got.some((v, k) => Math.abs(v - want[k]) > 2e-4)
                    if (differs(expected) && (!peptide || differs(peptide))) {
                        const key = `${dark} ${balls ? "ball" : "bond"} ${atom.element} ${atom.chain_id} ${atom.res_name} got ${got.map((v) => v.toFixed(4))} want ${expected.map((v) => v.toFixed(4))}`
                        mismatches.set(key, (mismatches.get(key) ?? 0) + 1)
                    }
                    if (balls) checkedBalls++
                    else checkedBonds++
                }
            }
            expect(checkedBalls).toBeGreaterThan(1000)
            expect(checkedBonds).toBeGreaterThan(1000)
        }
        if (mismatches.size) console.log("MISMATCHES\n" + [...mismatches].slice(0, 40).map(([k, n]) => `${n} ${k}`).join("\n"))
        expect(mismatches.size).toBe(0)
    })
})
