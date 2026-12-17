/**
 * The sequence viewer's data from a real molecule: gemmi's sequences (which give a residue's number without its
 * insertion code, and no one-letter code for a modified residue) read into residues the viewer can tell apart,
 * every one of them placed, and coloured by all of the molecule's colour rules - again when the rules change.
 */
import { MoorhenMolecule } from "../../src/utils/MoorhenMolecule"
import { ColourRule } from "../../src/utils/MoorhenColourRule"
import { buildLayout } from "../../src/components/sequence-viewer/layout"
import { residueBoxColour } from "../../src/components/sequence-viewer/residueColours"
import { parseResidueCid, residueKey } from "../../src/components/sequence-viewer/residues"
import { MoleculeToSeqViewerSequences, moleculeResidueColours } from "../../src/components/sequence-viewer/utils"
import { parseAtomInfoLabel } from "../../src/utils/utils"
import { secondaryStructureFromAtoms } from "../../src/utils/secondaryStructure/secondaryStructure"
import {
    SECONDARY_STRUCTURE_COLOUR_PRESETS,
    defaultSecondaryStructureColours,
    secondaryStructureColourClassOf,
} from "../../src/utils/secondaryStructure/secondaryStructureColours"
import { MockMoorhenCommandCentre } from "../__mocks__/mockMoorhenCommandCentre"
import { WorkerWrapper } from "../../src/InstanceManager/CommandCentre/WorkerWrapper"
import { _MoorhenReduxStore as MoorhenReduxStore } from "../../src/store/MoorhenReduxStore"
import moorhen_test_use_gemmi from '../MoorhenTestsSettings'

jest.setTimeout(170000)

const fs = require('fs')
const os = require('os')
const path = require('path')
const { createCootModule, createGemmiModule } = require('../wasmModules.cjs')

let cootModule
let pdbFile
const instance = {
    store: MoorhenReduxStore,
    paths: { monomerLibraryPath: "https://raw.githubusercontent.com/MRC-LMB-ComputationalStructuralBiology/monomers/master/" },
    triggerMoleculeChanged: jest.fn(),
}

global.fetch = (url) => {
    if (url.startsWith('http')) return Promise.reject(new Error("no network in this test"))
    return Promise.resolve({ ok: true, text: async () => fs.readFileSync(url, { encoding: 'utf8', flag: 'r' }) })
}

/**
 * Chain H: an antibody-like numbering with insertions (100, 100A, 100B), a selenomethionine, and three residues
 * numbered 1001-1003 between 101 and 102, as a fusion partner is. Chain L: five plain residues.
 */
const RESIDUES = [
    ["H", 98, " ", "GLY"], ["H", 99, " ", "TYR"], ["H", 100, " ", "SER"], ["H", 100, "A", "GLY"], ["H", 100, "B", "TRP"],
    ["H", 101, " ", "MSE"], ["H", 1001, " ", "ALA"], ["H", 1002, " ", "LYS"], ["H", 1003, " ", "ALA"], ["H", 102, " ", "VAL"],
    ["H", 103, " ", "ASP"],
    ["L", 1, " ", "ASP"], ["L", 2, " ", "ILE"], ["L", 3, " ", "GLN"], ["L", 4, " ", "MET"], ["L", 5, " ", "THR"],
]

const pdbText = () => {
    const lines = ["CRYST1   60.000   60.000   60.000  90.00  90.00  90.00 P 1           1"]
    let serial = 1
    RESIDUES.forEach(([chain, num, ins, name], i) => {
        if (i > 0 && RESIDUES[i - 1][0] !== chain) lines.push("TER")
        // A straight chain of alpha carbons, each chain on its own line
        const x = (3.8 * i).toFixed(3).padStart(8)
        const y = (chain === "H" ? 0 : 10).toFixed(3).padStart(8)
        const record = name === "MSE" ? "HETATM" : "ATOM  "
        lines.push(`${record}${String(serial++).padStart(5)}  CA  ${name} ${chain}${String(num).padStart(4)}${ins}   ${x}${y}   0.000  1.00 20.00           C`)
    })
    lines.push("TER", "END")
    return lines.join("\n") + "\n"
}

beforeAll(async () => {
    cootModule = await createCootModule({ print: () => {}, printErr: () => {} })
    const gemmiModule = await createGemmiModule({ print: () => {}, printErr: () => {} })
    global.window = { CCP4Module: cootModule, gemmiModule }
    const molecules_container = new cootModule.molecules_container_js(false)
    molecules_container.set_use_gemmi(moorhen_test_use_gemmi)
    instance.commandCentre = new MockMoorhenCommandCentre(molecules_container, cootModule)
    instance.workerCommand = new WorkerWrapper(instance.commandCentre)
    pdbFile = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'moorhen-seqviewer-')), 'inscodes.pdb')
    fs.writeFileSync(pdbFile, pdbText())
})

afterAll(() => {
    fs.rmSync(path.dirname(pdbFile), { recursive: true, force: true })
})

const load = async () => {
    const molecule = new MoorhenMolecule(instance)
    await molecule.loadToCootFromURL(pdbFile, 'inscodes')
    return molecule
}

const ids = sequence => sequence.residues.map(residue => `${residue.resNum}${residue.insCode}`)

const RED = "#ff0000"
const GREEN = "#00ff00"
const BLUE = "#0000ff"
const boxColour = hex => residueBoxColour(ColourRule.parseHexToRgba(hex).map((value, i) => (i < 3 ? value / 255 : value)))

describe("a molecule in the sequence viewer", () => {
    test("every residue is there, told apart by its insertion code, with a letter to show", async () => {
        const molecule = await load()
        // What gemmi's sequence gives, and why the viewer cannot use it as it is: one number for three residues,
        // and no letter for the selenomethionine
        const heavyRaw = molecule.sequences.find(sequence => sequence.chain === "H")
        expect(heavyRaw.sequence.filter(residue => residue.resNum === 100)).toHaveLength(3)
        expect(heavyRaw.sequence.find(residue => residue.resNum === 101).resCode).toBe("")

        const sequences = MoleculeToSeqViewerSequences(molecule)
        expect(sequences.map(sequence => sequence.chain)).toEqual(["H", "L"])
        const [heavy, light] = sequences
        expect(ids(heavy)).toEqual(["98", "99", "100", "100A", "100B", "101", "1001", "1002", "1003", "102", "103"])
        expect(heavy.residues.map(residue => residue.resCode).join("")).toBe("GYSGWMAKAVD")
        expect(heavy.residues.find(residue => residue.resNum === 101).resName).toBe("MSE")
        expect(ids(light)).toEqual(["1", "2", "3", "4", "5"])
        expect(molecule.seqViewerData.map(ids)).toEqual(sequences.map(ids))

        // Each residue's CID selects that residue and no other, in gemmi
        for (const residue of heavy.residues) {
            const atoms = await molecule.gemmiAtomsForCid(residue.resCID)
            expect(atoms.map(atom => atom.res_no)).toEqual([`${residue.resNum}${residue.insCode}`])
        }

        // And each is given a place: none is left out for being out of order, or for sharing a number
        const layout = buildLayout([heavy])
        expect(layout.rows[0].hidden).toBe(0)
        expect(layout.rows[0].cells.filter(cell => cell && !cell.missing).map(cell => `${cell.residue.resNum}${cell.residue.insCode}`)).toEqual(
            ["98", "99", "100", "100A", "100B", "101", "102", "103", "1001", "1002", "1003"]
        )
        expect(layout.columns.filter(column => column.gapEnd !== undefined)).toEqual([{ resNum: 104, insCode: "", gapEnd: 1000 }])
    })

    test("an atom hovered in the 3D view is found in the viewer by its residue's insertion code", async () => {
        const molecule = await load()
        const [atom] = await molecule.gemmiAtomsForCid("//H/100.B")
        expect(parseResidueCid(parseAtomInfoLabel(atom))).toMatchObject({ chain: "H", resNum: 100, insCode: "B", resName: "TRP" })
    })

    test("the residues are coloured by all the colour rules, the last that selects one winning", async () => {
        const molecule = await load()
        const rule = (cid, colour) => {
            const colourRule = new ColourRule("cid", cid, colour, instance.commandCentre)
            colourRule.setParentMolecule(molecule)
            return colourRule
        }
        // A property rule: a colour per residue, here for two of them
        const property = new ColourRule("b-factor", "/*/*/*/*", "#ffffff", instance.commandCentre, true)
        property.setParentMolecule(molecule)
        property.multiColourData = `//H/100(SER)/*^${GREEN}|//H/100.B(TRP)/*^${GREEN}`
        molecule.defaultColourRules = [rule("//H", RED), rule("//H/99-100.A", BLUE), property]

        const colours = moleculeResidueColours(molecule)
        // Read by the CID matcher: there at once, with nothing asked of gemmi
        expect(colours instanceof Map).toBe(true)
        const colourOf = (chain, resNum, insCode = "") => colours.get(residueKey(molecule.molNo, chain, resNum, insCode))
        expect(colourOf("H", 98)).toBe(boxColour(RED))
        expect(colourOf("H", 99)).toBe(boxColour(BLUE))
        expect(colourOf("H", 100)).toBe(boxColour(GREEN))
        expect(colourOf("H", 100, "A")).toBe(boxColour(BLUE))
        expect(colourOf("H", 100, "B")).toBe(boxColour(GREEN))
        expect(colourOf("H", 1002)).toBe(boxColour(RED))
        // No rule for the other chain
        expect(colourOf("L", 1)).toBeUndefined()
        expect(colours.size).toBe(11)
    })

    test("a rule the CID matcher does not read is asked of gemmi, and applied in its place", async () => {
        const molecule = await load()
        const rule = (cid, colour) => {
            const colourRule = new ColourRule("cid", cid, colour, instance.commandCentre)
            colourRule.setParentMolecule(molecule)
            return colourRule
        }
        // A CID that does not start at the model is gemmi's to read: here the glycines and the glutamine. So is a
        // list of residue numbers, which gemmi does not read either: that rule colours nothing, and says so
        molecule.defaultColourRules = [rule("/*/*/*/*", RED), rule("(GLY,GLN)", GREEN), rule("//H/100.A", BLUE), rule("//L/4,5", BLUE)]
        const warn = jest.spyOn(console, 'warn').mockImplementation(() => {})
        const pending = moleculeResidueColours(molecule)
        expect(pending instanceof Promise).toBe(true)
        const colours = await pending
        expect(warn.mock.calls.map(call => String(call[0])).filter(message => message.startsWith("Sequence viewer"))).toEqual([
            "Sequence viewer: cannot colour by the selection //L/4,5",
        ])
        warn.mockRestore()
        const colourOf = (chain, resNum, insCode = "") => colours.get(residueKey(molecule.molNo, chain, resNum, insCode))
        expect(colourOf("H", 98)).toBe(boxColour(GREEN))
        expect(colourOf("H", 99)).toBe(boxColour(RED))
        expect(colourOf("H", 100, "A")).toBe(boxColour(BLUE))
        expect(colourOf("L", 3)).toBe(boxColour(GREEN))
        expect(colourOf("L", 4)).toBe(boxColour(RED))
        expect(colours.size).toBe(16)
    })

    test("a listener is told when the colour rules change, in whatever way", async () => {
        const molecule = new MoorhenMolecule(instance)
        const listener = jest.fn()
        const unsubscribe = molecule.subscribeToColourRules(listener)

        // The rule the molecule starts with, readable once it is loaded: one for its two chains, in Coot's colours
        await molecule.loadToCootFromURL(pdbFile, 'inscodes')
        expect(molecule.defaultColourRules).toHaveLength(1)
        expect(molecule.defaultColourRules[0].ruleType).toBe("chains")
        expect(listener).toHaveBeenCalled()
        const before = moleculeResidueColours(molecule)
        expect(before.size).toBe(16)

        listener.mockClear()
        molecule.addColourRule("cid", "//L/2-3", BLUE)
        expect(listener).toHaveBeenCalledTimes(1)
        expect(moleculeResidueColours(molecule).get(residueKey(molecule.molNo, "L", 2, ""))).toBe(boxColour(BLUE))

        // A rule changed in place, as the colour picker does at mouse rate
        const [, added] = molecule.defaultColourRules
        added.setColor(GREEN)
        expect(listener).toHaveBeenCalledTimes(2)
        expect(moleculeResidueColours(molecule).get(residueKey(molecule.molNo, "L", 2, ""))).toBe(boxColour(GREEN))
        added.setCid("//L/4")
        expect(listener).toHaveBeenCalledTimes(3)
        const after = moleculeResidueColours(molecule)
        expect(after.get(residueKey(molecule.molNo, "L", 4, ""))).toBe(boxColour(GREEN))
        expect(after.get(residueKey(molecule.molNo, "L", 2, ""))).toBe(before.get(residueKey(molecule.molNo, "L", 2, "")))

        // The list replaced, as the colour rules card does
        molecule.defaultColourRules = molecule.defaultColourRules.slice(0, 1)
        expect(listener).toHaveBeenCalledTimes(4)

        // One listener throwing stops neither the change nor the others
        const failing = molecule.subscribeToColourRules(() => { throw new Error("listener failure, expected by the test") })
        const error = jest.spyOn(console, 'error').mockImplementation(() => {})
        molecule.addColourRule("cid", "//L/1", RED)
        expect(listener).toHaveBeenCalledTimes(5)
        expect(error).toHaveBeenCalled()
        error.mockRestore()
        failing()

        unsubscribe()
        molecule.addColourRule("cid", "//L/5", RED)
        expect(listener).toHaveBeenCalledTimes(5)
    })

    test("a rule that colours by secondary structure is brought up to date, and each residue has the colour of its class", async () => {
        // 5a3h with insertion codes at the end of a strand (100A, for 101), inside a helix (80A-80C, for 81-83)
        // and at the start of one (111A, for 112)
        const renumbered = { 81: "80A", 82: "80B", 83: "80C", 101: "100A", 112: "111A" }
        const text = fs.readFileSync(path.join(__dirname, '..', 'test_data', '5a3h.pdb'), 'utf8').split("\n").map(line => {
            if (!/^(ATOM {2}|HETATM|ANISOU|TER {3})/.test(line) || line[21] !== "A") return line
            const to = renumbered[Number(line.slice(22, 26))]
            if (!to || line[26] !== " ") return line
            return `${line.slice(0, 22)}${to.slice(0, -1).padStart(4)}${to.slice(-1)}${line.slice(27)}`
        }).join("\n")
        const log = jest.spyOn(console, "log").mockImplementation(() => {})
        const molecule = new MoorhenMolecule(instance)
        await molecule.loadToCootFromString(text, '5a3h')
        log.mockRestore()

        // The class of each residue, from the atoms themselves
        const ss = secondaryStructureFromAtoms(await molecule.gemmiAtomsForCid("/*/*/*/*"))
        const classes = new Map()
        ss.backbone.residues.forEach((r, i) => classes.set(`${r.chain}/${r.resNo}`, secondaryStructureColourClassOf(ss.codes[i])))
        const expected = set => {
            const colours = new Map()
            for (const sequence of molecule.seqViewerData) {
                for (const residue of sequence.residues) {
                    const kind = classes.get(`${sequence.chain}/${residue.resNum}${residue.insCode}`) ?? "other"
                    colours.set(residueKey(molecule.molNo, sequence.chain, residue.resNum, residue.insCode), boxColour(set[kind]))
                }
            }
            return colours
        }

        // The rule as the colour rules card makes it - but not brought up to date: no draw has come yet
        const rule = new ColourRule("secondary-structure", "/*/*/*/*", "#ffffff", molecule.commandCentre, true)
        rule.setParentMolecule(molecule)
        expect(rule.multiColourData).toBeFalsy()
        molecule.defaultColourRules = [rule]

        const moorhens = defaultSecondaryStructureColours()
        const colours = await moleculeResidueColours(molecule)
        expect(colours).toEqual(expected(moorhens))
        // All five classes are in 5a3h, and the insertion codes are in their stretches
        expect(new Set(colours.values())).toEqual(new Set(Object.values(moorhens).map(boxColour)))
        const at = (num, ins) => colours.get(residueKey(molecule.molNo, "A", num, ins))
        expect(at(80, "B")).toBe(boxColour(moorhens.alphaHelix))
        expect(at(100, "A")).toBe(boxColour(moorhens.strand))
        expect(at(111, "A")).toBe(boxColour(moorhens.alphaHelix))
        expect(at(111, "")).toBe(boxColour(moorhens.other))

        // Other colours: the listeners are told, and the viewer has them without a draw
        const listener = jest.fn()
        const unsubscribe = molecule.subscribeToColourRules(listener)
        const kingfisher = SECONDARY_STRUCTURE_COLOUR_PRESETS[1].colours
        rule.setSecondaryStructureColours(kingfisher)
        expect(listener).toHaveBeenCalledTimes(1)
        expect(await moleculeResidueColours(molecule)).toEqual(expected(kingfisher))

        // A later rule still goes over it
        molecule.addColourRule("cid", "//A/80.A-80.C", BLUE)
        const over = await moleculeResidueColours(molecule)
        expect(over.get(residueKey(molecule.molNo, "A", 80, "B"))).toBe(boxColour(BLUE))
        expect(over.get(residueKey(molecule.molNo, "A", 80, ""))).toBe(boxColour(kingfisher.alphaHelix))
        expect(over.get(residueKey(molecule.molNo, "A", 84, ""))).toBe(boxColour(kingfisher.alphaHelix))
        unsubscribe()
    })
})
