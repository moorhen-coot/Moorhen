/**
 * Moorhen's own ribbons and worms through MoleculeRepresentation, against real molecules loaded
 * in Coot: they draw, own their vertices per residue (hover), follow the molecule's colour rules,
 * and export as drawn. Coot's M2T ribbon is drawn alongside for the timings and for comparison.
 */
import fetch from 'node-fetch'
import { MoorhenMolecule } from "../../src/utils/MoorhenMolecule"
import { MoleculeRepresentation } from "../../src/utils/Representation/MoorhenMoleculeRepresentation"
import { ribbonSettings } from "../../src/utils/ribbons/moorhenRibbons"
import { MockMoorhenCommandCentre } from "../__mocks__/mockMoorhenCommandCentre"
import { WorkerWrapper } from "../../src/InstanceManager/CommandCentre/WorkerWrapper"
import { _MoorhenReduxStore as MoorhenReduxStore } from "../../src/store/MoorhenReduxStore"
import moorhen_test_use_gemmi from '../MoorhenTestsSettings'

jest.setTimeout(120000)

const fs = require('fs')
const path = require('path')
const { createCootModule, createGemmiModule } = require('../wasmModules.cjs')

let cootModule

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

beforeAll(async () => {
    cootModule = await createCootModule({ print: () => {}, printErr: () => {} })
    const gemmiModule = await createGemmiModule({ print: () => {}, printErr: () => {} })
    global.window = { CCP4Module: cootModule, gemmiModule }
})

let molecules_container = null

const load = async (file) => {
    const molecule = new MoorhenMolecule(mockMoorhenInstance)
    await molecule.loadToCootFromURL(path.join(__dirname, '..', 'test_data', file), file)
    await molecule.fetchDefaultColourRules?.()
    return molecule
}

const representation = (molecule, style = "CRs", cid = "/*/*/*/*") => {
    const rep = new MoleculeRepresentation(style, cid, molecule.commandCentre)
    rep.setParentMolecule(molecule)
    return rep
}

/** Draw a representation's buffers, by Moorhen's ribbons or by Coot's. */
const buffers = async (rep, own = true, cid = rep.cid) => {
    const was = ribbonSettings.enabled
    ribbonSettings.enabled = own
    try {
        const start = performance.now()
        const objects = await rep.getM2TRepresentationBuffers(rep.style, cid)
        return { objects, ms: performance.now() - start }
    } finally {
        ribbonSettings.enabled = was
    }
}

const ribbonOf = (objects) => objects[objects.length - 1]

describe("Moorhen's ribbons in Moorhen", () => {
    beforeEach(() => {
        molecules_container?.delete?.()
        molecules_container = new cootModule.molecules_container_js(false)
        molecules_container.set_use_gemmi(moorhen_test_use_gemmi)
        mockMoorhenInstance.commandCentre = new MockMoorhenCommandCentre(molecules_container, cootModule)
        mockMoorhenInstance.workerCommand = new WorkerWrapper(mockMoorhenInstance.commandCentre)
    })

    test("draw a protein, owning every vertex by residue", async () => {
        const molecule = await load('5a3h.pdb')
        const rep = representation(molecule)
        const own = await buffers(rep, true)
        const coot = await buffers(rep, false)
        const mine = ribbonOf(own.objects)
        const nVerts = mine.vert_tri[0][0].length / 3
        console.log(`5a3h ribbons: Moorhen ${own.ms.toFixed(0)} ms, ${nVerts} vertices; Coot ${coot.ms.toFixed(0)} ms, ${ribbonOf(coot.objects).vert_tri[0][0].length / 3} vertices`)
        expect(nVerts).toBeGreaterThan(1000)
        expect(mine.col_tri[0][0].length).toBe(4 * nVerts)
        expect(mine.idx_tri[0][0].length % 3).toBe(0)
        // Every vertex belongs to a residue, every residue drawn has a pick point.
        expect(mine.pick_info.vertex_pick_points.length).toBe(nVerts)
        expect(Array.from(mine.pick_info.vertex_pick_points).every(p => p !== 0xFFFFFFFF)).toBe(true)
        expect(mine.pick_info.pick_point_tags.length).toBeGreaterThan(250)
        // The ribbon is where Coot's is: their bounding boxes agree to within a couple of Å.
        const box = (v) => {
            const lo = [Infinity, Infinity, Infinity], hi = [-Infinity, -Infinity, -Infinity]
            for (let i = 0; i < v.length; i += 3) for (let d = 0; d < 3; d++) { lo[d] = Math.min(lo[d], v[i + d]); hi[d] = Math.max(hi[d], v[i + d]) }
            return [...lo, ...hi]
        }
        const a = box(mine.vert_tri[0][0]), b = box(ribbonOf(coot.objects).vert_tri[0][0])
        for (let k = 0; k < 6; k++) expect(Math.abs(a[k] - b[k])).toBeLessThan(2.5)
    })

    test("follow the molecule's colour rules", async () => {
        const molecule = await load('5a3h.pdb')
        const rep = representation(molecule)
        rep.colourRules = []
        const { ColourRule } = require("../../src/utils/MoorhenColourRule")
        const rule = new ColourRule("cid", "//A/10-20", "#ff0000", mockMoorhenInstance.commandCentre, false)
        rule.setParentRepresentation(rep)
        const rest = new ColourRule("cid", "//A", "#0000ff", mockMoorhenInstance.commandCentre, false)
        rest.setParentRepresentation(rep)
        rep.colourRules = [rest, rule]
        const mine = ribbonOf((await buffers(rep, true)).objects)
        const tags = mine.pick_info.pick_point_tags
        const colours = mine.col_tri[0][0]
        const colourOf = (tagStart) => {
            const p = tags.findIndex(t => t.includes(tagStart))
            const v = Array.from(mine.pick_info.vertex_pick_points).indexOf(p)
            return Array.from(colours.slice(4 * v, 4 * v + 3)).map(x => Math.round(x * 100) / 100)
        }
        console.log("example pick tags", tags.slice(0, 3))
        expect(colourOf("/A/15")).toEqual([1, 0, 0])
        expect(colourOf("/A/50")).toEqual([0, 0, 1])
    })

    test("draw part of a chain, and a worm", async () => {
        const molecule = await load('5a3h.pdb')
        const part = ribbonOf((await buffers(representation(molecule, "CRs", "//A/95-98"), true)).objects)
        expect(part.pick_info.pick_point_tags.length).toBe(4)
        const worm = ribbonOf((await buffers(representation(molecule, "Worm"), true)).objects)
        expect(worm.vert_tri[0][0].length).toBeGreaterThan(1000)
    })

    test("draw nucleic acid with its bases in one mesh, in each style, and the bases on their own", async () => {
        const molecule = await load('3L1P.pdb')
        expect(molecule.hasDNA).toBeTruthy()
        const rep = representation(molecule)
        const vertices = {}
        for (const style of ["StickBases", "DishyBases", "BaseBlocks", "BaseFill"]) {
            molecule.defaultM2tParams = { ...molecule.defaultM2tParams, nucleotideRibbonStyle: style }
            const { objects } = await buffers(rep, true)
            expect(objects.length).toBe(1)
            vertices[style] = ribbonOf(objects).vert_tri[0][0].length / 3
        }
        expect(vertices.DishyBases).toBeGreaterThan(vertices.BaseBlocks)
        expect(vertices.BaseBlocks).toBeGreaterThan(vertices.StickBases)
        // A fill is a block's slab with one stick, not two
        expect(vertices.BaseFill).toBeLessThan(vertices.BaseBlocks)
        // "None": the ribbon alone, as a worm's length of it would be with no bases
        molecule.defaultM2tParams = { ...molecule.defaultM2tParams, nucleotideRibbonStyle: "None" }
        const plain = ribbonOf((await buffers(rep, true)).objects).vert_tri[0][0].length / 3
        expect(plain).toBeLessThan(vertices.StickBases)
        expect(plain).toBe((await rep.buildRibbons("CRs", "/*/*/*/*")).mesh.positions.length / 3)
        molecule.defaultM2tParams = { ...molecule.defaultM2tParams, nucleotideRibbonStyle: "StickBases" }
        // The "Bases" style: dishes on the nucleotides alone, no ribbon, no protein
        const bases = ribbonOf((await buffers(representation(molecule, "DishyBases"), true)).objects)
        const tags = bases.pick_info.pick_point_tags
        expect(tags.length).toBeGreaterThan(20)
        expect(tags.every(t => /\/[MN]\//.test(t))).toBe(true)
        expect(bases.vert_tri[0][0].length / 3).toBeLessThan(vertices.DishyBases)
    })

    test("recolour, without a rebuild, to what a redraw would draw - coloured helix regions, opacity and all", async () => {
        const molecule = await load('5a3h.pdb')
        const rep = representation(molecule)
        molecule.defaultM2tParams = { ...molecule.defaultM2tParams, ribbonStyleHelixShape: "piped", ribbonStyleHelixInsideColour: "#12ab34", ribbonStyleStrandEdgeColour: "#ffffff" }
        const { ColourRule } = require("../../src/utils/MoorhenColourRule")
        const rule = (cid, colour) => new ColourRule("cid", cid, colour, mockMoorhenInstance.commandCentre, false)
        rep.colourRules = [rule("//A", "#0000ff")]
        const drawn = ribbonOf((await buffers(rep, true)).objects)
        // What buildBuffers keeps of it, and what recolour hands back
        const buffer = { triangleColours: [drawn.col_tri[0][0]], setVertexColours(colours) { this.triangleColours[0] = colours; this.given = (this.given ?? 0) + 1 } }
        rep.buffers = [buffer]

        // A per-residue rule (as B-factor colouring gives) over a chain colour
        const multi = new ColourRule("b-factor", "/*/*/*/*", "#ffffff", mockMoorhenInstance.commandCentre, true)
        multi.setMultiColourData(Array.from({ length: 300 }, (_, i) => `//A/${i + 1}^#${((i * 2654435761) % 16777216).toString(16).padStart(6, "0")}`).join("|"))
        rep.colourRules = [rule("//A", "#ff0000"), multi, rule("//A/40-60", "#00ff00")]
        const build = jest.spyOn(rep, "buildRibbons")
        try {
            expect(await rep.recolour()).toBe(true)
            expect(build).not.toHaveBeenCalled()
        } finally {
            build.mockRestore()
        }
        expect(buffer.given).toBe(1)
        const redrawn = ribbonOf((await buffers(rep, true)).objects).col_tri[0][0]
        const recoloured = buffer.triangleColours[0]
        expect(recoloured.length).toBe(redrawn.length)
        let worst = 0
        for (let i = 0; i < redrawn.length; i++) worst = Math.max(worst, Math.abs(recoloured[i] - redrawn[i]))
        expect(worst).toBeLessThan(1e-6)
        // The helices' insides kept their own colour
        let inside = 0
        for (let v = 0; v < recoloured.length; v += 4) if ([0x12, 0xab, 0x34].every((x, k) => Math.abs(recoloured[v + k] * 255 - x) < 0.5)) inside++
        expect(inside).toBeGreaterThan(100)

        // A faded representation stays faded
        rep.buffers = [buffer]
        rep.nonCustomOpacity = 0.5
        rep.colourRules = [rule("//A", "#ffff00")]
        expect(await rep.recolour()).toBe(true)
        expect(buffer.triangleColours[0][3]).toBe(0.5)
        expect(buffer.triangleColours[0][0]).toBe(1)
        rep.nonCustomOpacity = 1

        // Not what was built: a redraw instead
        rep.buffers = [{ triangleColours: [new Float32Array(8)], setVertexColours() { throw new Error("not this one") } }]
        expect(await rep.recolour()).toBe(false)
        rep.buffers = [buffer]
        molecule.cachedGemmiAtoms = [...molecule.cachedGemmiAtoms]
        expect(await rep.recolour()).toBe(false)
    })

    test("an adaptive draw's ribbon background leaves out its focus without touching the molecule's hidden residues", async () => {
        const molecule = await load('5a3h.pdb')
        molecule.excludedSelections = ["//A/200-210"]
        // Every write to the molecule's list, while the adaptive draw runs
        let list = molecule.excludedSelections
        const writes = []
        Object.defineProperty(molecule, "excludedSelections", { configurable: true, get: () => list, set: value => { writes.push(value); list = value } })
        const adaptive = representation(molecule, "adaptativeBonds", "//A/100")
        // Meanwhile, another ribbon of the molecule (it takes no colour-state turn, so nothing orders it after)
        const other = representation(molecule)
        const [objects, meanwhile] = await Promise.all([adaptive.getAdaptativeBondBuffers("//A/100", "CBs", "CRs"), other.buildRibbons("CRs", "/*/*/*/*")])
        expect(writes).toEqual([])
        // The background ribbon: none of the residues near A/100, the rest of the chain
        // The ribbon: Moorhen's own bonds are tagged by residue too, and light by runs of instances
        const ribbon = objects.find(object => object.pick_info?.pick_point_tags && !object.pick_info.instance_level_ranges)
        const owners = ribbon.pick_info.pick_point_tags.join(" ")
        expect(owners).not.toMatch(/\/A\/100\(/)
        expect(owners).toMatch(/\/A\/50\(/)
        // The other ribbon: the molecule's hidden residues left out, A/100 drawn
        expect(meanwhile.owners.some(cid => cid.includes("/A/100("))).toBe(true)
        expect(meanwhile.owners.some(cid => cid.includes("/A/205("))).toBe(false)
    })

    test("a representation given only some M2T parameters takes the rest from the molecule; the dish sampling rounds the dishes", async () => {
        const molecule = await load('3L1P.pdb')
        const partial = representation(molecule)
        partial.setM2tParams({ ribbonStyleHelixWidth: 2 })
        const full = representation(molecule)
        full.setM2tParams({ ...molecule.defaultM2tParams, ribbonStyleHelixWidth: 2 })
        expect(partial.getRibbonStyle("CRs")).toEqual(full.getRibbonStyle("CRs"))
        expect(partial.getRibbonStyle("CRs").helixHalfWidth).toBe(2)
        expect(partial.nucleotideRibbonStyle).toBe("StickBases")
        const a = (await partial.buildRibbons("CRs", "/*/*/*/*")).mesh.positions
        const b = (await full.buildRibbons("CRs", "/*/*/*/*")).mesh.positions
        expect(a.length).toBeGreaterThan(1000)
        expect(a.every(Number.isFinite)).toBe(true)
        expect(Array.from(a)).toEqual(Array.from(b))
        // A base style Coot would not know is Coot's default, sticks
        partial.setM2tParams({ nucleotideRibbonStyle: "Bananas" })
        expect(partial.nucleotideRibbonStyle).toBe("StickBases")
        // The dishes' sides are the dish sampling's
        const dishes = representation(molecule, "DishyBases")
        const verticesWith = async sides => {
            dishes.setM2tParams({ dishStyleAngularSampling: sides })
            return (await dishes.buildRibbons("DishyBases", "/*/*/*/*")).mesh.positions.length / 3
        }
        const coarse = await verticesWith(12), fine = await verticesWith(48)
        expect(fine).toBeGreaterThan(1.5 * coarse)
    })

    test("the whole molecule without its hidden atoms is neither taken from the whole-molecule cache nor kept as it", async () => {
        const molecule = await load('5a3h.pdb')
        molecule.excludedSelections = ["//A/200-210"]
        molecule.cachedGemmiAtoms = null
        const hidden = atoms => atoms.filter(atom => atom.chain_id === "A" && parseInt(atom.res_no) >= 200 && parseInt(atom.res_no) <= 210).length
        for (const cid of ["/*/*/*/*", "//", "/*/*/*/*:*"]) {
            const without = await molecule.gemmiAtomsForCid(cid, true)
            expect(hidden(without)).toBe(0)
            const whole = await molecule.gemmiAtomsForCid("/*/*/*/*")
            expect(hidden(whole)).toBeGreaterThan(50)
            // ... and the other way round, from a filled cache
            expect(hidden(await molecule.gemmiAtomsForCid(cid, true))).toBe(0)
        }
        // An adaptive draw's own exclusions in place of the molecule's
        expect(hidden(await molecule.gemmiAtomsForCid("/*/*/*/*", true, ["//A/100"]))).toBeGreaterThan(50)
        expect((await molecule.gemmiAtomsForCid("/*/*/*/*", true, ["//A/100"])).some(atom => atom.res_no === "100")).toBe(false)
        // Nothing hidden: the cache
        molecule.excludedSelections = []
        expect(await molecule.gemmiAtomsForCid("/*/*/*/*", true)).toBe(await molecule.gemmiAtomsForCid("/*/*/*/*"))
    })

    test("draw helices and strands in each cross section and their own colours, which Coot is not sent", async () => {
        const molecule = await load('5a3h.pdb')
        const rep = representation(molecule)
        // Molecules and older sessions without them: rounded, no colours
        expect(rep.getRibbonStyle("CRs")).toMatchObject({ helixShape: "rounded", strandShape: "rounded", helixInsideColour: null, helixEdgeColour: null, strandEdgeColour: null })
        const { ribbonStyleHelixShape, ribbonStyleHelixInsideColour, ...older } = molecule.defaultM2tParams
        molecule.defaultM2tParams = older
        expect(rep.getRibbonStyle("CRs")).toMatchObject({ helixShape: "rounded", helixInsideColour: null })
        const rounded = ribbonOf((await buffers(rep, true)).objects).vert_tri[0][0].length / 3

        molecule.defaultM2tParams = {
            ...molecule.defaultM2tParams,
            ribbonStyleHelixShape: "piped",
            ribbonStyleStrandShape: "square",
            ribbonStyleHelixInsideColour: "#12ab34",
            ribbonStyleHelixEdgeColour: "#ff8000",
            ribbonStyleStrandEdgeColour: "",
        }
        const st = rep.getRibbonStyle("CRs")
        expect(st).toMatchObject({ helixShape: "piped", strandShape: "square", strandEdgeColour: null })
        expect(Array.from(st.helixInsideColour).map(x => Math.round(x * 255))).toEqual([0x12, 0xab, 0x34, 255])
        expect(Array.from(st.helixEdgeColour).map(x => Math.round(x * 255))).toEqual([255, 0x80, 0, 255])

        const mesh = ribbonOf((await buffers(rep, true)).objects)
        expect(mesh.vert_tri[0][0].length / 3).toBeGreaterThan(rounded)
        const colours = mesh.col_tri[0][0]
        const count = (rgb) => {
            let n = 0
            for (let v = 0; v < colours.length; v += 4) if (rgb.every((x, k) => Math.abs(colours[v + k] * 255 - x) < 0.5)) n++
            return n
        }
        expect(count([0x12, 0xab, 0x34])).toBeGreaterThan(100)
        expect(count([255, 0x80, 0])).toBeGreaterThan(100)

        // Coot is sent its own numbers only, none of the shapes, colours or base style
        const sent = []
        const workerCommand = rep.workerCommand
        const intSpy = jest.spyOn(workerCommand, "M2T_updateIntParameter").mockImplementation(async (imol, param, value) => { sent.push([param, value]) })
        const floatSpy = jest.spyOn(workerCommand, "M2T_updateFloatParameter").mockImplementation(async (imol, param, value) => { sent.push([param, value]) })
        try {
            await rep.applyM2tParams()
        } finally {
            intSpy.mockRestore()
            floatSpy.mockRestore()
        }
        expect(sent.length).toBeGreaterThan(5)
        expect(sent.every(([, value]) => typeof value === "number")).toBe(true)
        expect(sent.map(([param]) => param)).not.toContain("ribbonStyleHelixShape")
    })

    test("take the secondary structure Moorhen calculates unless told otherwise, with 3-10 and pi helices as helix unless switched off", async () => {
        const molecule = await load('5a3h.pdb')
        const rep = representation(molecule)
        // The default, for a molecule and for a representation of its own parameters: Moorhen's (3), which Coot's M2T,
        // drawing in the ribbons' place or writing a file, is given as calculated (2). A worm has none.
        expect(molecule.defaultM2tParams).toMatchObject({ ssUsageScheme: 3, ribbonStyle310AndPiAsHelix: true })
        expect(new MoleculeRepresentation("CRs", "/*/*/*/*", molecule.commandCentre).m2tParams).toMatchObject({ ssUsageScheme: 3, ribbonStyle310AndPiAsHelix: true })
        expect([rep.getSsUsageScheme(), rep.getM2tSsUsageScheme()]).toEqual([3, 2])
        const worm = representation(molecule, "Worm")
        expect([worm.getSsUsageScheme(), worm.getM2tSsUsageScheme()]).toEqual([1, 1])
        expect(rep.getRibbonSecondaryStructurePolicy()).toMatchObject({ helix310AndPiAsHelix: true, polyprolineAsHelix: false, loneBridgeAsStrand: false })

        // Coot is not asked for secondary structure, and is when it is to calculate it
        const asked = []
        const commandSpy = jest.spyOn(rep.workerCommand, "command")
        const cootAskedDuring = async fn => {
            commandSpy.mockClear()
            const result = await fn()
            asked.push(commandSpy.mock.calls.filter(([message]) => /secondary_structure/i.test(message.command)).length)
            return result
        }
        const positions = async () => Array.from((await rep.buildRibbons("CRs", "/*/*/*/*")).mesh.positions)
        const usual = await cootAskedDuring(positions)
        expect(usual.length).toBeGreaterThan(3000)
        expect(asked).toEqual([0])

        // An older session's parameters do not say whether 3-10 and pi helices are helix: they are
        const { ribbonStyle310AndPiAsHelix, ...older } = molecule.defaultM2tParams
        molecule.defaultM2tParams = older
        expect(rep.getRibbonSecondaryStructurePolicy().helix310AndPiAsHelix).toBe(true)
        expect(await positions()).toEqual(usual)

        // Switched off: another ribbon (5a3h has 3-10 helices on their own and on the ends of alpha helices)
        molecule.defaultM2tParams = { ...older, ribbonStyle310AndPiAsHelix: false }
        expect(rep.getRibbonSecondaryStructurePolicy().helix310AndPiAsHelix).toBe(false)
        const alphaOnly = await cootAskedDuring(positions)
        expect(alphaOnly).not.toEqual(usual)
        expect(asked).toEqual([0, 0])
        // A representation's own parameters over the molecule's
        const own = representation(molecule)
        own.setM2tParams({ ribbonStyle310AndPiAsHelix: true })
        expect(own.getRibbonSecondaryStructurePolicy().helix310AndPiAsHelix).toBe(true)
        expect(Array.from((await own.buildRibbons("CRs", "/*/*/*/*")).mesh.positions)).toEqual(usual)

        // Coot's calculation: asked for, and another ribbon again; the switch is not its business
        molecule.defaultM2tParams = { ...older, ssUsageScheme: 2 }
        expect([rep.getSsUsageScheme(), rep.getM2tSsUsageScheme()]).toEqual([2, 2])
        const coot = await cootAskedDuring(positions)
        expect(asked[2]).toBeGreaterThan(0)
        expect(coot).not.toEqual(usual)
        expect(coot).not.toEqual(alphaOnly)
        molecule.defaultM2tParams = { ...older, ssUsageScheme: 2, ribbonStyle310AndPiAsHelix: false }
        expect(await positions()).toEqual(coot)
        commandSpy.mockRestore()

        // Coot is not sent the switch
        const sent = []
        const intSpy = jest.spyOn(rep.workerCommand, "M2T_updateIntParameter").mockImplementation(async (imol, param, value) => { sent.push([param, value]) })
        const floatSpy = jest.spyOn(rep.workerCommand, "M2T_updateFloatParameter").mockImplementation(async (imol, param, value) => { sent.push([param, value]) })
        try {
            await rep.applyM2tParams()
        } finally {
            intSpy.mockRestore()
            floatSpy.mockRestore()
        }
        expect(sent.length).toBeGreaterThan(5)
        expect(sent.map(([param]) => param)).not.toContain("ribbonStyle310AndPiAsHelix")
    })

    test("export what is drawn", async () => {
        const molecule = await load('5a3h.pdb')
        const rep = representation(molecule)
        const glb = await rep.exportAsMeshFile("gltf")
        expect(new DataView(glb).getUint32(0, true)).toBe(0x46546c67)
        const obj = new TextDecoder().decode(await rep.exportAsMeshFile("obj"))
        expect(obj.startsWith("v ")).toBe(true)
        const model = new TextDecoder().decode(await rep.exportAsMeshFile("3mf"))
        expect(model).toContain("<triangles>")
    })

    test("timings", async () => {
        for (const file of ['5a3h.pdb', '1ibm_updated.cif']) {
            const where = file.startsWith('1ibm') ? path.join(__dirname, '..', '..', file) : path.join(__dirname, '..', 'test_data', file)
            if (!fs.existsSync(where)) continue
            const molecule = new MoorhenMolecule(mockMoorhenInstance)
            await molecule.loadToCootFromURL(where, file)
            await molecule.fetchDefaultColourRules?.()
            const rep = representation(molecule)
            const times = []
            for (let k = 0; k < 3; k++) times.push((await buffers(rep, true)).ms.toFixed(0))
            const coot = []
            for (let k = 0; k < 2; k++) coot.push((await buffers(rep, false)).ms.toFixed(0))
            console.log(`${file}: Moorhen ribbons ${times.join(", ")} ms; Coot ${coot.join(", ")} ms`)
        }
    })
})
