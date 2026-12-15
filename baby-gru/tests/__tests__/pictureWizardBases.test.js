/**
 * The picture wizard with nucleic acids: a nucleotide's "side chain" is its base (from C1'), drawn as bonds rimming a
 * thin fill on the ribbon ("BaseFill"), in "Ribbons and side chains" and in "Ribbons and bases" (bases only). Proteins
 * keep their side chains as before.
 */
import fetch from 'node-fetch'
import { MoorhenMolecule } from "../../src/utils/MoorhenMolecule"
import { runPictureWizard } from "../../src/utils/Representation/PictureWizard"
import { NUCLEOTIDE_SIDE_CHAIN_EXCLUDED_ATOMS, SIDE_CHAIN_EXCLUDED_ATOMS, buildCidSelection } from "../../src/utils/Representation/RepresentationBuilder"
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
    /** Side chains only, as the representation builder writes it */
    const sideChains = (molecule, extra = {}) =>
        buildCidSelection({ ruleType: "molecule", representationStyle: "CBs", molecule, notHOH: true, notH: false, sideChainOnly: true, ...extra })

    /** The names of the atoms a selection covers, by chain and residue name */
    const byResidue = async (molecule, cid) => {
        const out = {}
        for (const atom of await molecule.gemmiAtomsForCid(cid)) (out[`${atom.chain_id}/${atom.res_name}`] ??= new Set()).add(atom.name)
        return out
    }

    test("a nucleotide's side chain is its base, from C1'; a protein's is as it was", async () => {
        const molecule = await load('3L1P.pdb')
        const cid = sideChains(molecule)
        expect(cid).toContain("!O,C,N")
        const names = await atomNames(molecule, cid)
        for (const chain of ["M", "N"]) {
            expect(names[chain].has("C1'")).toBe(true)
            expect(names[chain].has("N9")).toBe(true)
            for (const name of BACKBONE_AND_SUGAR) expect(names[chain].has(name)).toBe(false)
        }
        const before = await atomNames(molecule, "/*/*/(!HOH)/!O,C,N,H")
        expect([...names.A].sort()).toEqual([...before.A].sort())
        expect(names.A.has("CA")).toBe(true)
        // With hydrogens left out too (the side chains option and "no hydrogens")
        const noH = await atomNames(molecule, sideChains(molecule, { notH: true }))
        expect([...noH.M].sort()).toEqual([...names.M].filter(n => !n.startsWith("H")).sort())
        // Coot reads it too (MMDB, the negated list of residue names included): the same bonds as yesterday's one list
        // for every residue, which 3L1P (no ligand with a sugar) cannot tell apart
        const instances = async selection => {
            const rep = await molecule.addRepresentation("CBs", selection)
            // By geometry, Coot's as arrays and Moorhen's own bonds' as typed arrays (which flat() leaves whole)
            const origins = (await rep.getBufferObjects()).find(object => object.instance_origins).instance_origins
            return origins.flat(1).filter(Boolean).reduce((n, list) => n + list.length, 0) / 3
        }
        const drawn = await instances(cid)
        expect(drawn).toBeGreaterThan(1000)
        expect(drawn).toBe(await instances(`/*/*/(!HOH)/${NUCLEOTIDE_SIDE_CHAIN_EXCLUDED_ATOMS}:*`))
        // A protein with no nucleic acid: exactly the selection it always had
        const protein = await load('5a3h.pdb')
        expect(sideChains(protein)).toBe("/*/*/(!HOH)/!O,C,N,H:*")
        expect(sideChains(protein, { ruleType: "chain", chainName: "A" })).toBe("//A/(!HOH)/!O,C,N,H:*")
    })

    test("only nucleotides lose their sugar and phosphate: ATP keeps its ribose, a phosphoserine its phosphate", async () => {
        const molecule = await load('sideChainMix.pdb')
        const check = names => {
            expect([...names["A/ATP"]]).toContain("C4'")
            expect([...names["A/ATP"]]).toContain("PA")
            expect([...names["A/SEP"]]).toEqual(expect.arrayContaining(["CB", "OG", "P", "O1P"]))
            expect([...names["A/SEP"]]).not.toContain("N")
            expect([...names["A/ALA"]].sort()).toEqual(["CA", "CB"])
            for (const da of ["A/DA", "B/DA"]) {
                if (!names[da]) continue
                expect(names[da].has("C1'")).toBe(true)
                expect(names[da].has("N6")).toBe(true)
                for (const name of BACKBONE_AND_SUGAR) expect(names[da].has(name)).toBe(false)
            }
        }
        // The whole molecule, a chain, a residue range holding every kind, and the residues near a ligand
        const whole = await byResidue(molecule, sideChains(molecule))
        check(whole)
        expect(whole["B/DA"]).toBeTruthy()
        check(await byResidue(molecule, sideChains(molecule, { ruleType: "chain", chainName: "A" })))
        const range = sideChains(molecule, { ruleType: "residue-range", chainName: "A", sequenceResidueRange: [1, 200] })
        check(await byResidue(molecule, range))
        const near = sideChains(molecule, { restrictToNeighbours: true, neighboursCid: "//A/101", neighboursDistance: 100, excludeNeighbours: false })
        const nearNames = await byResidue(molecule, near)
        check(nearNames)
        expect(nearNames["A/DA"]).toBeTruthy()
        // Every alternate location of a nucleotide's base
        expect((await molecule.gemmiAtomsForCid(sideChains(molecule))).filter(atom => atom.res_no === "3" && atom.name === "N6").length).toBe(2)
    })

    test("a residue range never leaves waters out by name (gemmi cannot read it), and never adds every water back", async () => {
        const molecule = await load('5a3h.pdb')
        const range = { ruleType: "residue-range", chainName: "A", sequenceResidueRange: [10, 20] }
        // Every combination, "Hide Waters" left on from another selection type included: gemmi reads them all
        for (const notHOH of [false, true]) for (const sideChainOnly of [false, true]) for (const notH of [false, true]) {
            const cid = sideChains(molecule, { ...range, notHOH, sideChainOnly, notH })
            expect(cid).not.toContain("(!HOH)")
            expect(cid).not.toContain("(HOH)")
            const atoms = await molecule.gemmiAtomsForCid(cid)
            expect(atoms.length).toBeGreaterThan(20)
            // Only the range's residues: none of the molecule's waters (A/901-1248)
            expect(atoms.every(atom => atom.chain_id === "A" && parseInt(atom.res_no) >= 10 && parseInt(atom.res_no) <= 20)).toBe(true)
            if (sideChainOnly) expect(atoms.some(atom => atom.name === "N")).toBe(false)
        }
        // The waters it does reach are drawn as its residues; Coot draws the range
        const withWaters = sideChains(molecule, { ruleType: "residue-range", chainName: "A", sequenceResidueRange: [300, 905], notHOH: true, sideChainOnly: false })
        expect((await molecule.gemmiAtomsForCid(withWaters)).filter(atom => atom.res_name === "HOH").length).toBe(5)
        const bonds = await molecule.addRepresentation("CBs", sideChains(molecule, { ...range, notHOH: true, sideChainOnly: false }))
        expect((await bonds.getBufferObjects()).find(object => object.instance_origins)).toBeTruthy()
        // Other selections keep "Hide Waters"
        expect(sideChains(molecule, { ruleType: "chain", chainName: "A", notHOH: true, sideChainOnly: false })).toBe("//A/(!HOH)/:*")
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
        // Every alternate location (MMDB takes only the blank one from an atom part without ":*")
        expect(bonds.cid.endsWith(":*")).toBe(true)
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
