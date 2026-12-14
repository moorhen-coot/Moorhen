/**
 * The picture wizard with nucleic acids: a nucleotide's "side chain" is its base (from C1'), drawn as bonds rimming a
 * thin fill on the ribbon ("BaseFill"), in "Ribbons and side chains" and in "Ribbons and bases" (bases only). Proteins
 * keep their side chains as before.
 */
import fetch from 'node-fetch'
import { MoorhenMolecule } from "../../src/utils/MoorhenMolecule"
import { runPictureWizard } from "../../src/utils/Representation/PictureWizard"
import { SIDE_CHAIN_EXCLUDED_ATOMS } from "../../src/utils/Representation/RepresentationBuilder"
import { MockMoorhenCommandCentre } from "../__mocks__/mockMoorhenCommandCentre"
import { WorkerWrapper } from "../../src/InstanceManager/CommandCentre/WorkerWrapper"
import { _MoorhenReduxStore as MoorhenReduxStore } from "../../src/store/MoorhenReduxStore"
import moorhen_test_use_gemmi from '../MoorhenTestsSettings'

jest.setTimeout(120000)

const fs = require('fs')
const path = require('path')
const { createCootModule, createGemmiModule } = require('../wasmModules.cjs')

const mockMoorhenInstance = {
    store: MoorhenReduxStore,
    paths: { monomerLibraryPath: "https://raw.githubusercontent.com/MRC-LMB-ComputationalStructuralBiology/monomers/master/" },
    commandCentre: new MockMoorhenCommandCentre(),
    triggerMoleculeChanged: jest.fn(),
}

global.fetch = (url) => {
    if (url.startsWith('http')) return fetch(url)
    const fileContents = fs.readFileSync(url, { encoding: 'utf8', flag: 'r' })
    return Promise.resolve({ ok: true, text: async () => fileContents })
}

let cootModule
beforeAll(async () => {
    cootModule = await createCootModule({ print: () => {}, printErr: () => {} })
    const gemmiModule = await createGemmiModule({ print: () => {}, printErr: () => {} })
    global.window = { CCP4Module: cootModule, gemmiModule }
})

let molecules_container = null
beforeEach(() => {
    molecules_container?.delete?.()
    molecules_container = new cootModule.molecules_container_js(false)
    molecules_container.set_use_gemmi(moorhen_test_use_gemmi)
    mockMoorhenInstance.commandCentre = new MockMoorhenCommandCentre(molecules_container, cootModule)
    mockMoorhenInstance.workerCommand = new WorkerWrapper(mockMoorhenInstance.commandCentre)
})

const load = async (file) => {
    const molecule = new MoorhenMolecule(mockMoorhenInstance)
    await molecule.loadToCootFromURL(path.join(__dirname, '..', 'test_data', file), file)
    return molecule
}

/** The names of the atoms a representation's selection covers, by chain */
const atomNames = async (molecule, cid) => {
    const byChain = {}
    for (const atom of await molecule.gemmiAtomsForCid(cid)) (byChain[atom.chain_id] ??= new Set()).add(atom.name)
    return byChain
}

const BACKBONE_AND_SUGAR = ["P", "OP1", "OP2", "O5'", "C5'", "C4'", "O4'", "C3'", "O3'", "C2'"]

describe("the picture wizard with nucleic acids", () => {
    test("a nucleotide's side chain is its base, from C1'; a protein's is as it was", async () => {
        const molecule = await load('3L1P.pdb')
        const names = await atomNames(molecule, `/*/*/(!HOH)/${SIDE_CHAIN_EXCLUDED_ATOMS}`)
        for (const chain of ["M", "N"]) {
            expect(names[chain].has("C1'")).toBe(true)
            expect(names[chain].has("N9")).toBe(true)
            for (const name of BACKBONE_AND_SUGAR) expect(names[chain].has(name)).toBe(false)
        }
        const before = await atomNames(molecule, "/*/*/(!HOH)/!O,C,N,H")
        expect([...names.A].sort()).toEqual([...before.A].sort())
        expect(names.A.has("CA")).toBe(true)
        // With hydrogens left out too (the side chains option and "no hydrogens"), as the builder writes it
        const noH = await atomNames(molecule, `/*/*/(!HOH)/${SIDE_CHAIN_EXCLUDED_ATOMS}[!H]`)
        expect([...noH.M].sort()).toEqual([...names.M].filter(n => !n.startsWith("H")).sort())
    })

    test("Ribbons and side chains: bonds over a ribbon with ring fills, for nucleic acid; a plain ribbon for protein alone", async () => {
        for (const [file, fill] of [['3L1P.pdb', true], ['5a3h.pdb', false]]) {
            const molecule = await load(file)
            const reps = await runPictureWizard({ molecule, wizardType: "ribbons-and-side-chains", dispatch: jest.fn() })
            const bonds = reps.find(rep => rep.style === "CBs")
            const ribbon = reps.find(rep => rep.style === "CRs")
            expect(bonds.cid).toContain(SIDE_CHAIN_EXCLUDED_ATOMS)
            if (fill) {
                expect(ribbon.useDefaultM2tParams).toBe(false)
                expect(ribbon.m2tParams.nucleotideRibbonStyle).toBe("BaseFill")
                // ... the molecule's own defaults left alone
                expect(molecule.defaultM2tParams.nucleotideRibbonStyle).toBe("StickBases")
            } else {
                expect(ribbon.useDefaultM2tParams).toBe(true)
            }
            // Both drawn, the ribbon by Moorhen with its bases in it
            expect(bonds.buffers.length).toBeGreaterThan(0)
            expect(ribbon.buffers.length).toBeGreaterThan(0)
        }
    })

    test("Ribbons and bases: the bases' bonds alone, over a ribbon with ring fills", async () => {
        const molecule = await load('3L1P.pdb')
        const reps = await runPictureWizard({ molecule, wizardType: "ribbons-and-bases", dispatch: jest.fn() })
        expect(reps.map(rep => rep.style).sort()).toEqual(["CBs", "CRs"])
        const bonds = reps.find(rep => rep.style === "CBs")
        const ribbon = reps.find(rep => rep.style === "CRs")
        expect(ribbon.m2tParams.nucleotideRibbonStyle).toBe("BaseFill")
        const names = await atomNames(molecule, bonds.cid)
        expect(Object.keys(names).sort()).toEqual(["M", "N"])
        expect(names.M.has("C1'")).toBe(true)
        for (const name of BACKBONE_AND_SUGAR) expect(names.M.has(name)).toBe(false)
        // Coot draws them
        expect(bonds.buffers.length).toBeGreaterThan(0)
        const mesh = (await bonds.getBufferObjects()).find(object => object.instance_origins)
        expect(mesh).toBeTruthy()
        // The fill is in the ribbon: fewer vertices than the same ribbon with blocks
        const withFill = (await ribbon.buildRibbons("CRs", ribbon.cid)).mesh.positions.length
        ribbon.m2tParams = { ...ribbon.m2tParams, nucleotideRibbonStyle: "BaseBlocks" }
        const withBlocks = (await ribbon.buildRibbons("CRs", ribbon.cid)).mesh.positions.length
        expect(withFill).toBeLessThan(withBlocks)
    })
})
