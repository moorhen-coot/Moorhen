/**
 * Dragging a slider redraws a representation many times a second (MoleculeRepresentationSettingsCard redraws on every
 * value). Against real molecules in Coot, through the worker queue: how many commands reach the worker, how many
 * meshes it builds, and how long until the drag's redraws have all settled - the time "Please wait..." can show.
 */
import fetch from 'node-fetch'
import { MoorhenMolecule } from "../../src/utils/MoorhenMolecule"
import { MoleculeRepresentation } from "../../src/utils/Representation/MoorhenMoleculeRepresentation"
import { ribbonSettings } from "../../src/utils/ribbons/moorhenRibbons"
import { bondsSettings } from "../../src/utils/bonds/moorhenBonds"
import { RibbonWorkerCore } from "../../src/utils/ribbons/ribbonWorkerCore"
import { ribbonWorkerSettings, ribbonWorkerStats, setRibbonWorkerFactory } from "../../src/utils/ribbons/ribbonWorkerClient"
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
    const fileContents = fs.readFileSync(url, { encoding: 'utf8', flag: 'r' })
    return Promise.resolve({ ok: true, text: async () => fileContents })
}

beforeAll(async () => {
    cootModule = await createCootModule({ print: () => {}, printErr: () => {} })
    const gemmiModule = await createGemmiModule({ print: () => {}, printErr: () => {} })
    global.window = { CCP4Module: cootModule, gemmiModule }
})

const sleep = ms => new Promise(resolve => setTimeout(resolve, ms))

/** A representation whose buffers are only counted (no WebGL here) */
const representationOf = (molecule, style) => {
    const rep = new MoleculeRepresentation(style, "/*/*/*/*", molecule.commandCentre)
    rep.setParentMolecule(molecule)
    rep.builds = 0
    rep.buildBuffers = objects => { rep.builds++; rep.buffers = []; rep.lastObjects = objects }
    rep.deleteBuffers = () => {}
    rep.setAtomBuffers = () => {}
    return rep
}

/** `steps` redraws, one a frame, as a slider drag gives them; then wait for them all */
const drag = async (rep, change, steps = 20) => {
    const history = instance.commandCentre.commandHistory
    const before = history.length
    const start = performance.now()
    const draws = []
    for (let k = 0; k < steps; k++) {
        change(k)
        draws.push(rep.redraw())
        await sleep(16)
    }
    await Promise.all(draws)
    const sent = history.slice(before).map(c => c.command)
    return {
        ms: Math.round(performance.now() - start),
        commands: sent.length,
        meshes: sent.filter(c => /mesh/.test(c)).length,
        builds: rep.builds,
    }
}

const load = async (file, where) => {
    const molecule = new MoorhenMolecule(instance)
    await molecule.loadToCootFromURL(where ?? path.join(__dirname, '..', 'test_data', file), file)
    await molecule.fetchDefaultColourRules()
    return molecule
}

describe("dragging a slider", () => {
    let molecules_container = null
    beforeEach(() => {
        molecules_container?.delete?.()
        molecules_container = new cootModule.molecules_container_js(false)
        molecules_container.set_use_gemmi(moorhen_test_use_gemmi)
        instance.commandCentre = new MockMoorhenCommandCentre(molecules_container, cootModule)
        instance.workerCommand = new WorkerWrapper(instance.commandCentre)
    })

    const ribbonDrag = async (file, own, where) => {
        const molecule = await load(file, where)
        const rep = representationOf(molecule, "CRs")
        await rep.redraw()
        rep.builds = 0
        ribbonSettings.enabled = own
        try {
            const result = await drag(rep, k => {
                molecule.defaultM2tParams = { ...molecule.defaultM2tParams, ribbonStyleHelixWidth: 1.0 + 0.05 * k }
            })
            console.log(`${file} ribbons (${own ? "Moorhen's" : "Coot's"}), 20 redraws:`, JSON.stringify(result))
            return result
        } finally {
            ribbonSettings.enabled = true
        }
    }

    test("Moorhen's ribbons on a protein: nothing for Coot to do", async () => {
        const result = await ribbonDrag('5a3h.pdb', true)
        expect(result.commands).toBe(0)
        expect(result.builds).toBe(20)
    })

    test("Moorhen's ribbons on DNA: the bases are Moorhen's too", async () => {
        const result = await ribbonDrag('3L1P.pdb', true)
        expect(result.commands).toBe(0)
    })

    test("Moorhen's ribbons on a ribosome", async () => {
        const where = path.join(__dirname, '..', '..', '1ibm_updated.cif')
        if (!fs.existsSync(where)) return
        const result = await ribbonDrag('1ibm_updated.cif', true, where)
        expect(result.commands).toBe(0)
    })

    /**
     * While the worker is busy with a slow mesh the page stays responsive, and the slider's values keep coming: each
     * starts a redraw. Here they come all at once. Only the last should reach the worker; the others settle with it.
     */
    const burst = async (rep, change, count = 20) => {
        const history = instance.commandCentre.commandHistory
        const before = history.length
        const draws = []
        for (let k = 0; k < count; k++) {
            change(k)
            draws.push(rep.redraw())
        }
        await Promise.all(draws)
        const sent = history.slice(before).map(c => c.command)
        // A mesh from Coot, or the topology Moorhen's own bonds are drawn from
        return { commands: sent.length, meshes: sent.filter(c => /mesh|topology/.test(c)).length, builds: rep.builds }
    }

    test("Coot's ribbons: of a burst of redraws, only the last asks the worker for anything", async () => {
        const molecule = await load('5a3h.pdb')
        const rep = representationOf(molecule, "CRs")
        ribbonSettings.enabled = false
        try {
            await rep.redraw()
            const one = instance.commandCentre.commandHistory.length
            rep.builds = 0
            const result = await burst(rep, k => {
                molecule.defaultM2tParams = { ...molecule.defaultM2tParams, ribbonStyleHelixWidth: 1.0 + 0.05 * k }
            })
            console.log("5a3h Coot ribbons, 20 redraws at once:", JSON.stringify(result), "one draw:", one)
            expect(result.meshes).toBe(1)
            expect(result.builds).toBe(1)
        } finally {
            ribbonSettings.enabled = true
        }
    })

    test.each([["Coot's", false], ["Moorhen's own", true]])("%s bonds: of a burst of redraws, only the last asks the worker for anything", async (_, own) => {
        const ownBonds = bondsSettings.enabled
        bondsSettings.enabled = own
        try {
            const molecule = await load('5a3h.pdb')
            const rep = representationOf(molecule, "CBs")
            rep.useDefaultBondOptions = false
            await rep.redraw()
            rep.builds = 0
            const result = await burst(rep, k => { rep.bondOptions = { ...rep.bondOptions, width: 0.1 + 0.01 * k } })
            console.log(`5a3h ${own ? "own" : "Coot"} bonds, 20 redraws at once:`, JSON.stringify(result))
            expect(result.meshes).toBe(1)
            expect(result.builds).toBe(1)
            expect(result.commands).toBeLessThanOrEqual(3)
        } finally {
            bondsSettings.enabled = ownBonds
        }
    })

    test("a single redraw is not held up", async () => {
        const molecule = await load('5a3h.pdb')
        const rep = representationOf(molecule, "CBs")
        await rep.redraw()
        rep.builds = 0
        await rep.redraw()
        expect(rep.builds).toBe(1)
    })

    /**
     * A big molecule's ribbons are built in the ribbon worker (ribbonWorkerClient.ts), off the main thread. Jest has
     * no Worker, so a fake one runs the worker's core a few ms later, as a busy worker would. A drag must not leave a
     * backlog there, must keep showing meshes as they come, and must end on the last value.
     */
    const withRibbonWorker = async (body) => {
        const saved = { ...ribbonWorkerSettings }
        setRibbonWorkerFactory(() => {
            const core = new RibbonWorkerCore()
            const worker = {
                onmessage: null,
                onerror: null,
                terminate() {},
                postMessage(message) {
                    const copy = structuredClone(message)
                    // A build takes a while: 40 ms here, two or three slider steps
                    setTimeout(async () => worker.onmessage?.({ data: await core.handle(copy) }), 40)
                },
            }
            return worker
        })
        ribbonWorkerSettings.minResidues = 0
        try {
            return await body()
        } finally {
            Object.assign(ribbonWorkerSettings, saved)
            setRibbonWorkerFactory(undefined)
        }
    }

    const positionsOf = rep => rep.lastObjects?.[rep.lastObjects.length - 1]?.vert_tri?.[0]?.[0]

    test("Moorhen's ribbons in the ribbon worker: a drag builds no backlog, shows meshes as they come, ends on its last value", async () => {
        await withRibbonWorker(async () => {
            const molecule = await load('3L1P.pdb')
            const rep = representationOf(molecule, "CRs")
            await rep.redraw()
            rep.builds = 0
            const before = ribbonWorkerStats().built
            const width = k => 1.0 + 0.05 * k
            const result = await drag(rep, k => {
                molecule.defaultM2tParams = { ...molecule.defaultM2tParams, ribbonStyleHelixWidth: width(k) }
            })
            const built = ribbonWorkerStats().built - before
            console.log("3L1P ribbons in the ribbon worker, 20 redraws a frame apart:", JSON.stringify({ ...result, workerBuilt: built }))
            expect(result.commands).toBe(0)
            expect(built).toBeLessThan(12)
            // Meshes were shown during the drag, not only at its end
            expect(result.builds).toBeGreaterThan(2)
            // ... and the last one shown is the last width's, as the main thread draws it
            ribbonWorkerSettings.enabled = false
            const expected = (await rep.buildRibbons("CRs", "/*/*/*/*")).mesh.positions
            expect(Array.from(positionsOf(rep))).toEqual(Array.from(expected))
            // The pick information came from the worker, and is what the main thread makes
            const pickInfo = rep.lastObjects[rep.lastObjects.length - 1].pick_info
            const here = await rep.getRibbonBuffers("CRs", "/*/*/*/*", "")
            expect(pickInfo.vertex_pick_points.length).toBe(expected.length / 3)
            expect(pickInfo).toEqual(here[0].pick_info)
        })
    })

    test("Moorhen's ribbons in the ribbon worker: of a burst of redraws, the worker builds the first and the last", async () => {
        await withRibbonWorker(async () => {
            const molecule = await load('3L1P.pdb')
            const rep = representationOf(molecule, "CRs")
            await rep.redraw()
            rep.builds = 0
            const before = ribbonWorkerStats().built
            const result = await burst(rep, k => {
                molecule.defaultM2tParams = { ...molecule.defaultM2tParams, ribbonStyleHelixWidth: 1.0 + 0.05 * k }
            })
            const built = ribbonWorkerStats().built - before
            console.log("3L1P ribbons in the ribbon worker, 20 redraws at once:", JSON.stringify({ ...result, workerBuilt: built }))
            expect(result.commands).toBe(0)
            expect(built).toBeLessThanOrEqual(2)
            ribbonWorkerSettings.enabled = false
            const expected = (await rep.buildRibbons("CRs", "/*/*/*/*")).mesh.positions
            expect(Array.from(positionsOf(rep))).toEqual(Array.from(expected))
        })
    })

    // A representation's default selection is "/*/*/*/*:*", and the representation builder (the molecule card) makes
    // "/*/*/*/:*" for a whole molecule. Each redraw asks the molecule for the atoms it covers (for its centre). Those
    // must come from the molecule's cache, not from gemmi again: for 1ibm that read took about 140 ms, most of each
    // step of a slider drag on the ribosome in Chrome.
    test.each(["/*/*/*/*:*", "/*/*/*/:*"])("redrawing a whole-molecule representation (%s) does not read the atoms out of gemmi again", async cid => {
        const molecule = await load('3L1P.pdb')
        const rep = new MoleculeRepresentation("CRs", cid, molecule.commandCentre)
        rep.setParentMolecule(molecule)
        rep.buildBuffers = () => { rep.buffers = [{}] }
        rep.deleteBuffers = () => {}
        await rep.redraw()
        const gemmi = window.gemmiModule
        const read = gemmi.get_atom_info_for_selection
        const asked = []
        gemmi.get_atom_info_for_selection = (structure, cid, excluded) => {
            asked.push(cid)
            return read.call(gemmi, structure, cid, excluded)
        }
        try {
            for (let k = 0; k < 3; k++) await rep.redraw()
            expect(asked).toEqual([])
            // Hidden atoms are still left out: with something hidden, the selection is read as before
            const all = (await molecule.gemmiAtomsForCid(cid, true)).length
            molecule.excludedSelections.push("//A")
            const shown = await molecule.gemmiAtomsForCid(cid, true)
            expect(asked).toEqual([cid])
            expect(shown.length).toBeLessThan(all)
            expect(shown.some(atom => atom.chain_id === "A")).toBe(false)
            // ... and the whole molecule is still the whole molecule
            expect((await molecule.gemmiAtomsForCid(cid)).length).toBe(all)
        } finally {
            gemmi.get_atom_info_for_selection = read
            molecule.excludedSelections.length = 0
        }
    })

    // Coot keeps one set of colour rules per molecule, so a representation takes its turn with them
    // (MoorhenMolecule.withCootColourState) while it sets its rules and gets its mesh. Moorhen's own ribbons set
    // nothing there and skip it - else every slider value would hold up the molecule's other representations while
    // the ribbon worker builds - but take it if they fall back to Coot's. The turn is not re-entrant: a ribbon that
    // already has it (coloured by electrostatics, so not Moorhen's own) must not ask again, or it waits on itself.
    test("Moorhen's ribbons skip the molecule's turn with its colour rules in Coot, unless Coot draws them", async () => {
        const molecule = await load('5a3h.pdb')
        const turns = []
        const take = molecule.withCootColourState.bind(molecule)
        molecule.withCootColourState = work => {
            turns.push(1)
            return take(work)
        }
        const within = (promise, ms = 20000) => Promise.race([promise, sleep(ms).then(() => { throw new Error("waited on itself") })])

        const ribbons = representationOf(molecule, "CRs")
        await within(ribbons.redraw())
        expect(turns.length).toBe(0)

        const bonds = representationOf(molecule, "CBs")
        await within(bonds.redraw())
        expect(turns.length).toBe(1)

        // Coot draws the ribbon after all (as when the header's secondary structure cannot be had): one turn
        turns.length = 0
        ribbons.getRibbonBuffers = async () => null
        await within(ribbons.redraw())
        expect(turns.length).toBe(1)
        expect(ribbons.builds).toBeGreaterThan(1)

        // Not Moorhen's own, so drawn with the turn already taken: no second one
        turns.length = 0
        ribbons.drawsOwnRibbons = () => false
        await within(ribbons.redraw())
        expect(turns.length).toBe(1)
    })
})
