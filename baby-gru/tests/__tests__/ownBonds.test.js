/**
 * Moorhen's own bonds (src/utils/bonds) against Coot's: from Coot's bonds topology, every ball and cylinder of
 * Coot's own instanced bonds, at the same place and the same size.
 */
import { MoorhenMolecule } from "../../src/utils/MoorhenMolecule"
import { MockMoorhenCommandCentre } from "../__mocks__/mockMoorhenCommandCentre"
import { WorkerWrapper } from "../../src/InstanceManager/CommandCentre/WorkerWrapper"
import { _MoorhenReduxStore as MoorhenReduxStore } from "../../src/store/MoorhenReduxStore"
import { drawOwnBonds } from "../../src/utils/bonds/moorhenBonds"
import moorhen_test_use_gemmi from "../MoorhenTestsSettings"

const fs = require("fs")
const path = require("path")
const { createCootModule, createGemmiModule } = require("../wasmModules.cjs")

jest.setTimeout(170000)

global.fetch = (url) =>
    url.startsWith("http") ? Promise.reject(new Error("offline")) : Promise.resolve({ ok: true, text: async () => fs.readFileSync(url, "utf8") })

let instance

beforeAll(async () => {
    const cootModule = await createCootModule({ print: () => {}, printErr: () => {} })
    global.window = { CCP4Module: cootModule, gemmiModule: await createGemmiModule({ print: () => {}, printErr: () => {} }) }
    const molecules_container = new cootModule.molecules_container_js(false)
    molecules_container.set_use_gemmi(moorhen_test_use_gemmi)
    const commandCentre = new MockMoorhenCommandCentre(molecules_container, cootModule)
    instance = {
        store: MoorhenReduxStore,
        paths: { monomerLibraryPath: "https://example.invalid/" },
        triggerMoleculeChanged: jest.fn(),
        commandCentre,
        workerCommand: new WorkerWrapper(commandCentre),
    }
})

/** Instances of a mesh by kind, each "x,y,z|length|radius" (balls: "x,y,z|r") */
const instancesOf = (mesh) => {
    const balls = []
    const sticks = []
    mesh.instance_origins[0].forEach((origins, g) => {
        const sizes = mesh.instance_sizes[0][g]
        const isBall = sizes.length > 0 && Math.abs(sizes[2] - sizes[0]) < 1e-6
        for (let i = 0; i < origins.length / 3; i++) {
            const at = `${origins[3 * i].toFixed(2)},${origins[3 * i + 1].toFixed(2)},${origins[3 * i + 2].toFixed(2)}`
            if (isBall) balls.push(`${at}|${sizes[3 * i].toFixed(3)}`)
            else sticks.push(`${at}|${sizes[3 * i + 2].toFixed(2)}|${sizes[3 * i].toFixed(3)}`)
        }
    })
    return { balls: balls.sort(), sticks: sticks.sort() }
}

const counts = (list) => list.reduce((m, k) => m.set(k, (m.get(k) ?? 0) + 1), new Map())

describe("Moorhen's own bonds against Coot's", () => {
    test.each([
        ["5fjj.pdb", "/*/*/*/*", "COLOUR-BY-CHAIN-AND-DICTIONARY"],
        ["5fjj.pdb", "chain A, residues 10 to 40 of it", "COLOUR-BY-CHAIN-AND-DICTIONARY"],
        ["5fjj.pdb", "chain A, residues 10 to 40 of it", "CA+LIGANDS"],
        ["5fjj.pdb", "/*/*/*/*", "CA+LIGANDS"],
    ])("%s %s %s", async (file, selection, mode) => {
        const molecule = new MoorhenMolecule(instance)
        await molecule.loadToCootFromURL(path.join(__dirname, "..", "test_data", file), file)
        let cid = selection
        if (selection.startsWith("chain A")) {
            const residues = [...new Set((await molecule.gemmiAtomsForCid("//A")).map((atom) => parseInt(atom.res_no)))].sort((a, b) => a - b)
            cid = `//A/${residues[10]}-${residues[40]}`
        }
        const bondArgs = [mode, true, 0.1, 1.5, false, false, false, false, 1]
        const coot = cid === "/*/*/*/*"
            ? await instance.workerCommand.get_bonds_mesh_instanced(molecule.molNo, bondArgs, "instanced_mesh")
            : await instance.workerCommand.get_bonds_mesh_for_selection_instanced(molecule.molNo, cid, bondArgs, "instanced_mesh")
        const own = await drawOwnBonds({
            imol: molecule.molNo,
            cid,
            bondArgs,
            drawMissingLoops: true,
            rules: [],
            getTopology: (...args) => instance.workerCommand.get_bonds_topology(...args),
            resolveCid: (selection) => molecule.gemmiAtomsForCid(selection),
        })
        const theirs = instancesOf(coot)
        const ours = instancesOf(own)
        console.log(`${file} ${cid} ${mode}: Coot ${theirs.balls.length} balls ${theirs.sticks.length} sticks, ours ${ours.balls.length} balls ${ours.sticks.length} sticks, ${own.owners.length} residues`)
        expect(theirs.sticks.length).toBeGreaterThan(10)
        // Every one of Coot's, as many times as Coot has it; ours may split a whole line Coot drew in one
        const ourBalls = counts(ours.balls)
        const missingBalls = [...counts(theirs.balls)].filter(([k, n]) => (ourBalls.get(k) ?? 0) !== n)
        expect(missingBalls.slice(0, 5)).toEqual([])
        const ourSticks = counts(ours.sticks)
        const missingSticks = [...counts(theirs.sticks)].filter(([k, n]) => (ourSticks.get(k) ?? 0) < n)
        expect(missingSticks.slice(0, 5)).toEqual([])
        // Every instance knows its residue and its atom
        own.instance_owners[0].forEach((owners) => expect(Math.min(...owners)).toBeGreaterThanOrEqual(0))
        await molecule.delete?.()
    })

    test("Colours as Coot's under colour rules, dark and light", async () => {
        const molecule = new MoorhenMolecule(instance)
        await molecule.loadToCootFromURL(path.join(__dirname, "..", "test_data", "5fjj.pdb"), "5fjj")
        const chains = [...new Set((await molecule.gemmiAtomsForCid("/*/*/*/*")).map((atom) => atom.chain_id))]
        // As the app's chain rule: one colour a chain, carbons only, the last rule winning
        const rules = chains.map((chain, i) => ({ cid: `//${chain}`, rgba: [((i * 37) % 10) / 10, ((i * 53) % 10) / 10, ((i * 71) % 10) / 10, 1], applyColourToNonCarbonAtoms: false }))
        await instance.workerCommand.set_bond_colours(molecule.molNo, rules, false)
        const raw = await instance.workerCommand.get_bonds_topology(molecule.molNo, "/*/*/*/*", "COLOUR-BY-CHAIN-AND-DICTIONARY", false, true)
        // The colours of residues with no dictionary need this from Coot (a wasm built after it was added)
        expect(raw.atomFlags).toBeDefined()
        for (const dark of [true, false]) {
            const bondArgs = ["COLOUR-BY-CHAIN-AND-DICTIONARY", dark, 0.1, 1.5, false, false, false, false, 1]
            const coot = await instance.workerCommand.get_bonds_mesh_instanced(molecule.molNo, bondArgs, "instanced_mesh")
            const own = await drawOwnBonds({
                imol: molecule.molNo, cid: "/*/*/*/*", bondArgs, drawMissingLoops: true, rules,
                getTopology: async () => raw, resolveCid: (selection) => molecule.gemmiAtomsForCid(selection),
            })
            const coloured = (mesh) => {
                const byKey = new Map()
                mesh.instance_origins[0].forEach((origins, g) => {
                    const sizes = mesh.instance_sizes[0][g]
                    const colours = mesh.col_tri[0][g]
                    for (let i = 0; i < origins.length / 3; i++) {
                        const key = `${origins[3 * i].toFixed(2)},${origins[3 * i + 1].toFixed(2)},${origins[3 * i + 2].toFixed(2)}|${sizes[3 * i].toFixed(3)}|${sizes[3 * i + 2].toFixed(2)}`
                        byKey.set(key, Array.from(colours.slice(4 * i, 4 * i + 3)))
                    }
                })
                return byKey
            }
            const theirs = coloured(coot)
            const ours = coloured(own)
            const differ = new Map()
            for (const [key, colour] of theirs) {
                const mine = ours.get(key)
                // Coot works in float32
                if (!mine || colour.some((v, k) => Math.abs(v - mine[k]) > 1e-4)) {
                    const what = `${colour.map((v) => v.toFixed(4))} -> ${mine?.map((v) => v.toFixed(4))}`
                    differ.set(what, (differ.get(what) ?? 0) + 1)
                }
            }
            if (differ.size) console.log(`COLOUR DIFFERENCES dark=${dark}\n` + [...differ].slice(0, 20).map(([k, n]) => `${n} ${k}`).join("\n"))
            expect(differ.size).toBe(0)
        }
    })

    test("Links Coot leaves out (ASN ND2 - NAG C1: a three-letter atom name) drawn as Coot draws links, dashed", async () => {
        const molecule = new MoorhenMolecule(instance)
        await molecule.loadToCootFromURL(path.join(__dirname, "..", "test_data", "5fjj.pdb"), "5fjj")
        const links = molecule.connectionLinks()
        const glycosylations = links.filter((link) => link.end1.atomName === "ND2" && link.end2.atomName === "C1")
        // 5fjj's file has 38 of them
        expect(glycosylations.length).toBe(38)
        const raw = await instance.workerCommand.get_bonds_topology(molecule.molNo, "/*/*/*/*", "COLOUR-BY-CHAIN-AND-DICTIONARY", false, true)
        const ids = raw.atomIds.split("\n").map((id) => id.split("\t"))
        const atomOf = (end) => ids.findIndex((f) => f[1] === end.chain && f[2] === String(end.seqNum) && f[5] === end.atomName)
        const bondArgs = ["COLOUR-BY-CHAIN-AND-DICTIONARY", true, 0.1, 1.5, false, false, false, false, 1]
        const draw = (withLinks) => drawOwnBonds({
            imol: molecule.molNo, cid: "/*/*/*/*", bondArgs, drawMissingLoops: true, rules: [],
            getTopology: async () => raw, resolveCid: (selection) => molecule.gemmiAtomsForCid(selection),
            links: withLinks ? links : undefined,
        })
        // Each link's second dash from the asparagine (Coot's: the second of five in each half), and whose it is
        const dashesOn = (mesh) => glycosylations.filter((link) => {
            const a = atomOf(link.end1), b = atomOf(link.end2)
            const P = raw.atomPositions
            const at = [0, 1, 2].map((k) => P[3 * a + k] + (2 / 9.5) * ((P[3 * a + k] + P[3 * b + k]) / 2 - P[3 * a + k]))
            return mesh.instance_origins[0].some((origins, g) => {
                for (let i = 0; i < origins.length / 3; i++) {
                    if (Math.hypot(origins[3 * i] - at[0], origins[3 * i + 1] - at[1], origins[3 * i + 2] - at[2]) < 1e-3) {
                        return mesh.instance_atoms[0][g][i] === a
                    }
                }
                return false
            })
        }).length
        expect(dashesOn(await draw(false))).toBe(0)
        expect(dashesOn(await draw(true))).toBe(38)
        // Those Coot draws itself (NAG O4 - NAG C1) are not drawn twice
        const sticks = (mesh) => mesh.instance_origins[0].reduce((n, origins, g) => n + (mesh.geometry_names[g].startsWith("cylinder") ? origins.length / 3 : 0), 0)
        expect(sticks(await draw(true)) - sticks(await draw(false))).toBe(38 * 10)
        await molecule.delete?.()
    })
})
