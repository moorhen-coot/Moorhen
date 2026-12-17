/**
 * Colour by secondary structure in a molecule, with real Coot and gemmi.
 *
 * The rule's entries are selections read by three readers: gemmi, Moorhen's own matcher (ribbons, smooth surfaces) and
 * MMDB in Coot (bonds). Each must paint every atom in the colour of its residue's class - with insertion codes at
 * the start, the end, inside and just outside a stretch. And the representation must bring the rule up to date with
 * its molecule and its colours before it reads it: on a draw, a recolour, and when it hands rules to Coot.
 */
import { MoorhenMolecule } from "../../src/utils/MoorhenMolecule"
import { MoleculeRepresentation } from "../../src/utils/Representation/MoorhenMoleculeRepresentation"
import { ColourRule } from "../../src/utils/MoorhenColourRule"
import { colourAtomsByRules } from "../../src/utils/colourRuleAtoms"
import { createRepresentation, secondaryStructureColoursOfRules } from "../../src/utils/Representation/RepresentationBuilder"
import { ribbonSettings } from "../../src/utils/ribbons/moorhenRibbons"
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

let log
beforeAll(async () => {
    cootModule = await createCootModule({ print: () => {}, printErr: () => {} })
    const gemmiModule = await createGemmiModule({ print: () => {}, printErr: () => {} })
    global.window = { CCP4Module: cootModule, gemmiModule }
    const molecules_container = new cootModule.molecules_container_js(false)
    molecules_container.set_use_gemmi(moorhen_test_use_gemmi)
    instance.commandCentre = new MockMoorhenCommandCentre(molecules_container, cootModule)
    instance.workerCommand = new WorkerWrapper(instance.commandCentre)
    // The loading of a molecule says a great deal
    log = jest.spyOn(console, "log").mockImplementation(() => {})
})
afterAll(() => log.mockRestore())

const PDB = fs.readFileSync(path.join(__dirname, '..', 'test_data', '5a3h.pdb'), 'utf8')

/**
 * 5a3h with insertion codes where a range of residue numbers could go wrong. Its helix 79-92 has 80A, 80B, 80C
 * inside (for 81-83); its strand 95-101 ends on 100A (for 101); its helix 112-126 starts on 111A (for 112), after
 * a 111 that is not helix; and its strand 60-66 is followed by a 66A (for 67) that is not strand.
 */
const RENUMBERED = { 81: "80A", 82: "80B", 83: "80C", 101: "100A", 112: "111A", 67: "66A" }
const withInsertionCodes = () => PDB.split("\n").map(line => {
    if (!/^(ATOM {2}|HETATM|ANISOU|TER {3})/.test(line) || line[21] !== "A") return line
    const to = RENUMBERED[Number(line.slice(22, 26))]
    if (!to || line[26] !== " ") return line
    return `${line.slice(0, 22)}${to.slice(0, -1).padStart(4)}${to.slice(-1)}${line.slice(27)}`
}).join("\n")

const load = async (text, name) => {
    const molecule = new MoorhenMolecule(instance)
    await molecule.loadToCootFromString(text, name)
    return molecule
}

const secondaryStructureRule = (molecule, rep) => {
    const rule = new ColourRule("secondary-structure", "/*/*/*/*", "#ffffff", molecule.commandCentre, true)
    rule.setParentMolecule(molecule)
    if (rep) rule.setParentRepresentation(rep)
    return rule
}

const representation = (molecule, style) => {
    const rep = new MoleculeRepresentation(style, "/*/*/*/*", molecule.commandCentre)
    rep.setParentMolecule(molecule)
    return rep
}

const rgbOf = hex => [1, 3, 5].map(i => parseInt(hex.slice(i, i + 2), 16) / 255)

/** The class of each residue, by "chain/number", from the atoms themselves: what the entries are checked against. */
const classesOf = atoms => {
    const ss = secondaryStructureFromAtoms(atoms)
    const classes = new Map()
    ss.backbone.residues.forEach((r, i) => classes.set(`${r.chain}/${r.resNo}`, secondaryStructureColourClassOf(ss.codes[i])))
    return { ss, classOf: atom => classes.get(`${atom.chain_id}/${atom.res_no}`) ?? "other" }
}

/** Each rule's selection asked of gemmi, later rules over earlier ones. */
const byGemmi = async (molecule, atoms, rules) => {
    const colours = new Float32Array(4 * atoms.length).fill(-1)
    const index = new Map(atoms.map((atom, i) => [atom.serial, i]))
    for (const rule of rules) {
        for (const atom of await molecule.gemmiAtomsForCid(rule.cid)) {
            const i = index.get(atom.serial)
            if (i !== undefined) colours.set(rule.rgba, 4 * i)
        }
    }
    return colours
}

/** The atoms not in the colour of their class. */
const wrong = (atoms, colours, classOf, set) => {
    const list = []
    atoms.forEach((atom, i) => {
        const expected = rgbOf(set[classOf(atom)])
        if (expected.some((x, k) => Math.abs(colours[4 * i + k] - x) > 0.003)) list.push(`${atom.chain_id}/${atom.res_no}/${atom.name}`)
    })
    return list
}

describe("colour by secondary structure in a molecule", () => {
    test.each([["5a3h as it is", () => PDB, false], ["5a3h with insertion codes", withInsertionCodes, true]])(
        "%s: gemmi, Moorhen's matcher and Coot each paint every atom in the colour of its class", async (_name, text, inserted) => {
            const molecule = await load(text(), "5a3h")
            const atoms = await molecule.gemmiAtomsForCid("/*/*/*/*")
            const { ss, classOf } = classesOf(atoms)
            const set = defaultSecondaryStructureColours()
            // All five classes are there, and the insertion codes where they were put
            expect(new Set(atoms.map(classOf))).toEqual(new Set(["alphaHelix", "strand", "helix310", "piHelix", "other"]))
            const numbers = new Set(atoms.map(atom => String(atom.res_no)))
            for (const number of Object.values(RENUMBERED)) expect(numbers.has(number)).toBe(inserted)

            const rule = secondaryStructureRule(molecule)
            expect(await rule.update()).toBe(true)
            const entries = rule.multiColourData.split("|")
            if (inserted) {
                // The same structure, so the same stretches, written with the new numbers
                expect(entries).toContain("/1/A/79-92^#d13d42")
                expect(entries).toContain("/1/A/95-100.A^#e2c032")
                expect(entries).toContain("/1/A/111.A-126^#d13d42")
                expect(entries).toContain("/1/A/60-66^#e2c032")
                expect(classOf({ chain_id: "A", res_no: "111" })).toBe("other")
                expect(classOf({ chain_id: "A", res_no: "66A" })).toBe("other")
                expect(classOf({ chain_id: "A", res_no: "80B" })).toBe("alphaHelix")
            } else {
                expect(entries).toContain("/1/A/95-101^#e2c032")
            }
            const rules = rule.getUserDefinedColours()

            // gemmi
            expect(wrong(atoms, await byGemmi(molecule, atoms, rules), classOf, set)).toEqual([])

            // Moorhen's own matcher, as ribbons and smooth surfaces use it: the same, and without asking gemmi
            const asked = []
            const ours = await colourAtomsByRules(atoms, rules, cid => { asked.push(cid); return molecule.gemmiAtomsForCid(cid) })
            expect(wrong(atoms, ours, classOf, set)).toEqual([])
            expect(asked).toEqual([])

            // Coot (MMDB), drawing bonds: the bonds it draws from each carbon atom are in the colour of the atom's class.
            // (Its first group of instances is the atoms' balls, which come back in one colour here whatever the
            // rules are; the bonds are the groups after it.)
            // The rule here is a new one, never brought up to date: handing rules to Coot does that.
            const rep = representation(molecule, "CBs")
            const fresh = secondaryStructureRule(molecule, rep)
            rep.colourRules = [fresh]
            expect(fresh.multiColourData).toBe("")
            // forCoot: with Moorhen's own bonds (PR #838) a plain call leaves Coot alone
            await rep.applyColourRules(undefined, true)
            expect(fresh.multiColourData).toBe(rule.multiColourData)
            const [mesh] = await rep.getCootSelectionBondBuffers("CBs", "/*/*/*/*")
            const at = new Map()
            const key = (x, y, z) => `${Math.round(x * 100)},${Math.round(y * 100)},${Math.round(z * 100)}`
            mesh.instance_origins[0].forEach((origins, group) => {
                if (group === 0) return
                const colours = mesh.col_tri[0][group]
                for (let i = 0; 3 * i < origins.length; i++) {
                    const k = key(origins[3 * i], origins[3 * i + 1], origins[3 * i + 2])
                    if (!at.has(k)) at.set(k, [])
                    at.get(k).push(Array.from(colours.slice(4 * i, 4 * i + 3)))
                }
            })
            const off = []
            let seen = 0
            const classesSeen = new Set()
            for (const atom of atoms) {
                if (atom.element !== "C") continue
                const drawn = at.get(key(atom.x, atom.y, atom.z))
                if (!drawn) continue
                seen++
                classesSeen.add(classOf(atom))
                const expected = rgbOf(set[classOf(atom)])
                if (drawn.some(colour => colour.some((x, k) => Math.abs(x - expected[k]) > 0.01))) off.push(`${atom.chain_id}/${atom.res_no}/${atom.name}`)
            }
            expect(off).toEqual([])
            expect(seen).toBeGreaterThan(1100)
            expect(classesSeen.size).toBe(5)
            expect(ss.backbone.residues.length).toBeGreaterThan(290)
        })

    test("ribbons are in the rule's colours, and follow the rule's colours and the molecule", async () => {
        const molecule = await load(PDB, "5a3h")
        const rep = representation(molecule, "CRs")
        const rule = secondaryStructureRule(molecule, rep)
        rep.colourRules = [rule]
        const atoms = await molecule.gemmiAtomsForCid("/*/*/*/*")
        const { classOf } = classesOf(atoms)
        ribbonSettings.enabled = true
        expect(rep.drawsOwnRibbons()).toBe(true)

        /** The pick points (one a residue) not in the colour of their residue's class. */
        const offColour = (mesh, colours, set) => {
            const owners = Array.from(mesh.pick_info.vertex_pick_points)
            const firstVertex = new Map()
            owners.forEach((p, v) => { if (!firstVertex.has(p)) firstVertex.set(p, v) })
            const off = []
            let checked = 0
            mesh.pick_info.pick_point_tags.forEach((tag, p) => {
                const m = /^\/\d+\/([^/]+)\/(-?\d+[A-Za-z]?)/.exec(tag)
                const v = firstVertex.get(p)
                if (!m || v === undefined) return
                checked++
                const expected = rgbOf(set[classOf({ chain_id: m[1], res_no: m[2] })])
                if (expected.some((x, k) => Math.abs(colours[4 * v + k] - x) > 0.003)) off.push(tag)
            })
            expect(checked).toBeGreaterThan(290)
            return off
        }

        // A draw begins by bringing the rule up to date (it has never been)
        expect(rule.multiColourData).toBe("")
        await rep.startDraw({})
        expect(rule.multiColourData).toContain("/1/A/79-92^#d13d42")
        const objects = await rep.getM2TRepresentationBuffers("CRs", "/*/*/*/*")
        const mesh = objects[objects.length - 1]
        expect(offColour(mesh, mesh.col_tri[0][0], defaultSecondaryStructureColours())).toEqual([])

        // Other colours: a recolour paints them on what is drawn, without building the ribbon again
        const buffer = { triangleColours: [mesh.col_tri[0][0]], setVertexColours(colours) { this.triangleColours[0] = colours; this.given = (this.given ?? 0) + 1 } }
        rep.buffers = [buffer]
        const kingfisher = SECONDARY_STRUCTURE_COLOUR_PRESETS.find(preset => preset.name === "Kingfisher").colours
        rule.setSecondaryStructureColours(kingfisher)
        const build = jest.spyOn(rep, "buildRibbons")
        try {
            expect(await rep.recolour()).toBe(true)
            expect(build).not.toHaveBeenCalled()
        } finally {
            build.mockRestore()
        }
        expect(buffer.given).toBe(1)
        expect(offColour(mesh, buffer.triangleColours[0], kingfisher)).toEqual([])
        expect(offColour(mesh, buffer.triangleColours[0], defaultSecondaryStructureColours()).length).toBeGreaterThan(290)

        // The molecule changes - the helix 79-92 loses its middle: the next draw colours what is left as it now is
        molecule.cachedGemmiAtoms = atoms.filter(atom => !(atom.chain_id === "A" && Number(atom.res_no) >= 83 && Number(atom.res_no) <= 88))
        const before = rule.multiColourData
        await rep.startDraw({})
        expect(rule.multiColourData).not.toBe(before)
        expect(rule.multiColourData).not.toContain("/1/A/79-92")
        const changed = classesOf(molecule.cachedGemmiAtoms)
        const paintedBy = await colourAtomsByRules(molecule.cachedGemmiAtoms, rule.getUserDefinedColours(), () => [])
        expect(wrong(molecule.cachedGemmiAtoms, paintedBy, changed.classOf, kingfisher)).toEqual([])
    })

    test("a representation is made and edited with its colours, keeps them when an edit does not say, and carries them in its backup", async () => {
        const molecule = await load(PDB, "5a3h")
        const rep = representation(molecule, "CRs")
        rep.redraw = jest.fn(async () => {})
        const kingfisher = SECONDARY_STRUCTURE_COLOUR_PRESETS.find(preset => preset.name === "Kingfisher").colours
        const mandarin = SECONDARY_STRUCTURE_COLOUR_PRESETS.find(preset => preset.name === "Mandarin").colours
        const edit = params => createRepresentation({ molecule, existingRepresentation: rep, representationStyle: "CRs", ...params })
        const theRule = () => {
            expect(rep.colourRules.length).toBe(1)
            return rep.colourRules[0]
        }

        // Colour by secondary structure, saying nothing of colours: the default ones, and the rule is ready to be read
        await edit({ colourMode: "secondary-structure", useDefaultColours: false })
        expect(theRule().isSecondaryStructureRule).toBe(true)
        expect(theRule().secondaryStructureColours).toBeNull()
        expect(theRule().multiColourData).toContain("/1/A/79-92^#d13d42")
        expect(rep.backup().colourMode).toBe("secondary-structure")
        expect(secondaryStructureColoursOfRules(rep.backup().colourRules)).toBeNull()

        // With colours
        await edit({ colourMode: "secondary-structure", useDefaultColours: false, secondaryStructureColours: kingfisher })
        expect(theRule().secondaryStructureColours).toEqual(kingfisher)
        expect(theRule().multiColourData).toContain(`/1/A/79-92^${kingfisher.alphaHelix}`)
        expect(theRule().multiColourData.startsWith(`/*/*/*/*^${kingfisher.other}`)).toBe(true)

        // An edit of something else (as the settings dialog's Apply, or the API's edit) keeps them
        await edit({ nonCustomOpacity: 0.8 })
        expect(theRule().secondaryStructureColours).toEqual(kingfisher)
        expect(theRule().multiColourData).toContain(`/1/A/79-92^${kingfisher.alphaHelix}`)
        expect(rep.redraw).toHaveBeenCalledTimes(3)

        // Its backup carries them, and a representation made from the backup has them
        const backup = JSON.parse(JSON.stringify(rep.backup()))
        expect(secondaryStructureColoursOfRules(backup.colourRules)).toEqual(kingfisher)
        const other = representation(molecule, "CRs")
        other.redraw = jest.fn(async () => {})
        await createRepresentation({ ...backup, molecule, existingRepresentation: other })
        expect(other.colourRules[0].secondaryStructureColours).toEqual(kingfisher)
        expect(other.colourRules[0].isSecondaryStructureRule).toBe(true)
        expect(other.colourRules[0].multiColourData).toBe(theRule().multiColourData)

        // Other colours, then null: the default ones again
        await edit({ secondaryStructureColours: mandarin })
        expect(theRule().secondaryStructureColours).toEqual(mandarin)
        await edit({ secondaryStructureColours: null })
        expect(theRule().secondaryStructureColours).toBeNull()
        expect(theRule().multiColourData).toContain("/1/A/79-92^#d13d42")

        // Another colour mode has no such colours, and none come back with secondary structure after it
        await edit({ secondaryStructureColours: kingfisher })
        await edit({ colourMode: "b-factor" })
        expect(theRule().isSecondaryStructureRule).toBe(false)
        expect(theRule().secondaryStructureColours).toBeNull()
        expect(secondaryStructureColoursOfRules(rep.backup().colourRules)).toBeNull()
        await edit({ colourMode: "secondary-structure" })
        expect(theRule().secondaryStructureColours).toBeNull()
    })
})
