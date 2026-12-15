/**
 * Atoms coloured by colour rules in TS (colourRuleAtoms.ts) against gemmi, one selection per CID as the smooth surface
 * did before: the same colours on real structures for every kind of CID Moorhen writes, the ones the matcher leaves to
 * gemmi asked of gemmi, and a per-residue rule much faster.
 */
import { MoorhenMolecule } from "../../src/utils/MoorhenMolecule"
import { MoleculeRepresentation } from "../../src/utils/Representation/MoorhenMoleculeRepresentation"
import { ColourRule } from "../../src/utils/MoorhenColourRule"
import { colourAtomsByRules } from "../../src/utils/colourRuleAtoms"
import { MockMoorhenCommandCentre } from "../__mocks__/mockMoorhenCommandCentre"
import { WorkerWrapper } from "../../src/InstanceManager/CommandCentre/WorkerWrapper"
import { _MoorhenReduxStore as MoorhenReduxStore } from "../../src/store/MoorhenReduxStore"
import moorhen_test_use_gemmi from '../MoorhenTestsSettings'

jest.setTimeout(170000)

const fs = require('fs')
const path = require('path')
const { createCootModule, createGemmiModule } = require('../wasmModules.cjs')

let cootModule
const instance = {
    store: MoorhenReduxStore,
    paths: { monomerLibraryPath: "https://raw.githubusercontent.com/MRC-LMB-ComputationalStructuralBiology/monomers/master/" },
    triggerMoleculeChanged: jest.fn(),
}

global.fetch = (url) => {
    if (url.startsWith('http')) return Promise.reject(new Error("no network in this test"))
    return Promise.resolve({ ok: true, text: async () => fs.readFileSync(url, { encoding: 'utf8', flag: 'r' }) })
}

beforeAll(async () => {
    cootModule = await createCootModule({ print: () => {}, printErr: () => {} })
    const gemmiModule = await createGemmiModule({ print: () => {}, printErr: () => {} })
    global.window = { CCP4Module: cootModule, gemmiModule }
    const molecules_container = new cootModule.molecules_container_js(false)
    molecules_container.set_use_gemmi(moorhen_test_use_gemmi)
    instance.commandCentre = new MockMoorhenCommandCentre(molecules_container, cootModule)
    instance.workerCommand = new WorkerWrapper(instance.commandCentre)
})

const load = async (where, name) => {
    const molecule = new MoorhenMolecule(instance)
    await molecule.loadToCootFromURL(where, name)
    return molecule
}

/** What the smooth surface did before: each CID asked of gemmi, its atoms found by serial number */
const byGemmi = async (molecule, records, rules) => {
    const colours = new Float32Array(4 * records.length).fill(1)
    const index = new Map(records.map((record, i) => [record.serial, i]))
    for (const rule of rules) {
        for (const atom of await molecule.gemmiAtomsForCid(rule.cid)) {
            const i = index.get(atom.serial)
            if (i !== undefined) colours.set([rule.rgba[0], rule.rgba[1], rule.rgba[2], rule.rgba[3]], 4 * i)
        }
    }
    return colours
}

const differing = (a, b) => {
    let count = 0
    for (let i = 0; i < a.length; i++) if (Math.abs(a[i] - b[i]) > 1e-6) count++
    return count
}

const colour = k => [((k * 37) % 255) / 255, ((k * 91) % 255) / 255, ((k * 53) % 255) / 255, 1]

/** A residue's CID as a per-residue rule writes it: number and insertion code */
const residueCid = record => {
    const m = /^(-?\d+)([A-Za-z]?)$/.exec(String(record.res_no))
    return `//${record.chain_id}/${m[1]}${m[2] ? "." + m[2] : ""}`
}

const perResidue = records => {
    const seen = new Set()
    const rules = []
    for (const record of records) {
        const cid = residueCid(record)
        if (seen.has(cid)) continue
        seen.add(cid)
        rules.push({ cid, rgba: colour(rules.length) })
    }
    return rules
}

const compare = async (molecule, rules, expectAsked) => {
    const records = await molecule.gemmiAtomsForCid("/*/*/*/*")
    const asked = []
    const resolve = cid => { asked.push(cid); return molecule.gemmiAtomsForCid(cid) }
    let start = performance.now()
    const ours = await colourAtomsByRules(records, rules, resolve)
    const tsMs = performance.now() - start
    start = performance.now()
    const theirs = await byGemmi(molecule, records, rules)
    const gemmiMs = performance.now() - start
    expect(differing(ours, theirs)).toBe(0)
    // Not everything left white: the rules did select atoms
    expect(Array.from(ours).some(x => x !== 1)).toBe(true)
    if (expectAsked) expect(asked).toEqual(expectAsked)
    return { tsMs, gemmiMs, records }
}

describe("colour rules matched in TS", () => {
    test("5a3h: the kinds of CID Moorhen writes give gemmi's colours; the uncertain ones are asked of gemmi", async () => {
        const molecule = await load(path.join(__dirname, '..', 'test_data', '5a3h.pdb'), '5a3h')
        // Elements and alternate locations are asked of gemmi. (So are wildcard names, which gemmi itself throws on.)
        const leftToGemmi = ["/*/*/*/*[N]", "//A/27/CB:A", "/*/*/*/*:B"]
        const rules = [
            { cid: "/*/*/*/*", rgba: colour(1) },
            { cid: "//A", rgba: colour(2) },
            { cid: "/1/A/10-50", rgba: colour(3) },
            { cid: "//A/60-70||//A/200-210", rgba: colour(4) },
            { cid: "/*/*/(ALA,GLY)", rgba: colour(5) },
            { cid: "//A/*/CA", rgba: colour(6) },
            { cid: "//A/*/!N,C,O,CA", rgba: colour(7) },
            { cid: "/*/*/(HOH)", rgba: colour(8) },
            { cid: "//A/100(TRP)", rgba: colour(9) },
            { cid: "/*/!B", rgba: colour(10) },
            ...leftToGemmi.map((cid, k) => ({ cid, rgba: colour(20 + k) })),
            { cid: "//A/27", rgba: colour(30) },
            { cid: "//A/150-160/CB", rgba: colour(31) },
        ]
        await compare(molecule, rules, leftToGemmi)
        const records = await molecule.gemmiAtomsForCid("/*/*/*/*")
        const asked = []
        await colourAtomsByRules(records, [{ cid: "//A/*/C*", rgba: colour(1) }, { cid: "/*/*/(AL*)", rgba: colour(2) }, { cid: "not a cid", rgba: colour(3) }], async cid => { asked.push(cid); return [] })
        expect(asked).toEqual(["//A/*/C*", "/*/*/(AL*)", "not a cid"])
    })

    test("5a3h and 3L1P: a rule per residue gives gemmi's colours, without asking gemmi", async () => {
        for (const file of ['5a3h.pdb', '3L1P.pdb']) {
            const molecule = await load(path.join(__dirname, '..', 'test_data', file), file)
            const records = await molecule.gemmiAtomsForCid("/*/*/*/*")
            const { tsMs, gemmiMs } = await compare(molecule, perResidue(records), [])
            console.log(`${file}: per-residue rule, TS ${tsMs.toFixed(0)} ms, gemmi per CID ${gemmiMs.toFixed(0)} ms`)
        }
    })

    test("a ribosome with insertion codes (1ibm, if here): a rule per residue, the same colours and much faster", async () => {
        const where = path.join(__dirname, '..', '..', '1ibm_updated.cif')
        if (!fs.existsSync(where)) return
        const molecule = await load(where, '1ibm')
        const records = await molecule.gemmiAtomsForCid("/*/*/*/*")
        const rules = perResidue(records)
        // A residue with an insertion code and the one without, both ways round
        const inserted = records.find(record => /[A-Za-z]$/.test(String(record.res_no)))
        if (inserted) {
            const plain = `//${inserted.chain_id}/${parseInt(inserted.res_no)}`
            rules.push({ cid: residueCid(inserted), rgba: colour(1) }, { cid: plain, rgba: colour(2) }, { cid: residueCid(inserted), rgba: colour(3) })
            // And each on its own, and in ranges, over white: a number alone is not the inserted residue
            const n = parseInt(inserted.res_no), ins = String(inserted.res_no).slice(-1), chain = inserted.chain_id
            for (const cid of [plain, `//${chain}/${n}.*`, `//${chain}/${n - 1}-${n}`, `//${chain}/${n}-${n + 1}`, `//${chain}/${n}.${ins}-${n + 1}`])
                await compare(molecule, [{ cid, rgba: colour(4) }], [])
        }
        const { tsMs, gemmiMs } = await compare(molecule, rules, [])
        console.log(`1ibm: ${records.length} atoms, ${rules.length} CIDs: TS ${tsMs.toFixed(0)} ms, gemmi per CID ${gemmiMs.toFixed(0)} ms`)
        expect(tsMs).toBeLessThan(gemmiMs / 5)
    })

    test("the smooth surface's atom colours come from it", async () => {
        const molecule = await load(path.join(__dirname, '..', 'test_data', '5a3h.pdb'), '5a3h')
        const rep = new MoleculeRepresentation("MolecularSurface", "/*/*/*/*", molecule.commandCentre)
        rep.setParentMolecule(molecule)
        const { records } = await rep.smoothSurfaceAtoms()
        const multi = new ColourRule("b-factor", "/*/*/*/*", "#ffffff", molecule.commandCentre, true)
        multi.setMultiColourData(perResidue(records).map(rule => `${rule.cid}^#${rule.rgba.slice(0, 3).map(x => Math.round(x * 255).toString(16).padStart(2, "0")).join("")}`).join("|"))
        rep.colourRules = [new ColourRule("chain", "//A", "#ff0000", molecule.commandCentre), multi, new ColourRule("cid", "/*/*/*/*[O]", "#00ff00", molecule.commandCentre)]
        const ours = await rep.smoothSurfaceAtomColours(records)
        const rules = rep.colourRules.flatMap(rule => (rule.isMultiColourRule ? rule.multiColourData.split("|").filter(Boolean).map(e => e.split("^")) : [[rule.cid, rule.color]])
            .map(([cid, hex]) => { const [r, g, b, a] = ColourRule.parseHexToRgba(hex); return { cid, rgba: [r / 255, g / 255, b / 255, a] } }))
        expect(differing(ours, await byGemmi(molecule, records, rules))).toBe(0)
    })
})
