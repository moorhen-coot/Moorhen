// Bonds between the sugars of a branched (carbohydrate) chain, drawn by coot's
// Bond_lines_container::add_carbohydrate_bonds() in the colour-by-chain-and-
// dictionary mode (Moorhen's default, "CBs").
//
// 6jpn chain B is a beta-1,4 penta-mannuronate (BEM 1-5). In two of its four
// linkages O3 of residue n is 2.95 A from C1 of residue n+1, inside coot's old
// 3 A cutoff, and coot drew a spurious C1-O3 bond beside each real C1-O4 bond.
// patches/coot-carbohydrate-bonds.patch bonds C1 only to the nearest of O1..O6
// of the previous residue, within 2.2 A.

const fs = require('fs')
const path = require('path')
const { ungzip } = require('node-gzip')
const createCootModule = require('../../public/MoorhenAssets/wasm/moorhen')

jest.setTimeout(60000)

let cootModule
let molecules_container = null

beforeAll(async () => {
    cootModule = await createCootModule({ print() {}, printErr() {} })
    const coordData = fs.readFileSync(path.join(__dirname, '..', 'test_data', '6jpn_updated.cif'), 'utf8')
    cootModule.FS_createDataFile('.', '6jpn_updated.cif', coordData, true, true)
    const cootDataZipped = fs.readFileSync(path.join(__dirname, '..', '..', 'public', 'MoorhenAssets', 'data.tar.gz'))
    const cootData = await ungzip(cootDataZipped)
    cootModule.FS.mkdir('data_tmp')
    cootModule.FS_createDataFile('data_tmp', 'data.tar', cootData, true, true)
    cootModule.unpackCootDataFile('data_tmp/data.tar', false, '', '')
    cootModule.FS_unlink('data_tmp/data.tar')
})

afterAll(() => {
    cootModule.FS_unlink('6jpn_updated.cif')
    cootModule = null
})

beforeEach(() => {
    molecules_container = new cootModule.molecules_container_js(false)
})

afterEach(() => {
    molecules_container?.delete?.()
    molecules_container = null
})

// Per instanced geometry: name, triangles in the prototype mesh and number of instances.
const meshSummary = (imol, cid, quality) => {
    const mesh = molecules_container.get_bonds_mesh_for_selection_instanced(
        imol, cid, 'COLOUR-BY-CHAIN-AND-DICTIONARY', false, 0.1, 1, false, false, false, false, quality
    )
    const geom = mesh.geom
    const summary = {}
    for (let i = 0; i < geom.size(); i++) {
        const g = geom.get(i)
        const nA = g.instancing_data_A.size()
        const nB = g.instancing_data_B.size()
        summary[g.name] = { triangles: g.triangles.size(), instances: nA + nB }
    }
    geom.delete()
    return summary
}

const bondInstances = (summary) => summary['cylinder-00']?.instances ?? 0

const drawnTriangles = (summary) =>
    Object.values(summary).reduce((n, g) => n + g.triangles * g.instances, 0)

describe('6jpn branched chain B bonds', () => {

    test.each([1, 2])('one bond per glycosidic link, quality %i', (quality) => {
        const imol = molecules_container.read_pdb('./6jpn_updated.cif')
        expect(imol).toBe(0)

        const chain = meshSummary(imol, '//B', quality)
        const residues = [1, 2, 3, 4, 5].map(n => meshSummary(imol, `//B/${n}`, quality))

        // Bond instances drawn for the whole chain, less those drawn for each
        // residue alone, are the inter-residue bonds: 4 links x 2 half-bonds.
        // The spurious C1-O3 bonds made this 12.
        const intraResidue = residues.reduce((n, s) => n + bondInstances(s), 0)
        expect(intraResidue).toBe(97)
        expect(bondInstances(chain)).toBe(105)
        expect(bondInstances(chain) - intraResidue).toBe(8)

        expect(chain['atoms'].instances).toBe(61)
    })

    test.each([
        [1, { atoms: 32, 'cylinder-00': 32, 'cylinder-11': 48 }, 7232],
        [2, { atoms: 128, 'cylinder-00': 64, 'cylinder-11': 96 }, 18368],
    ])('mesh triangle counts, quality %i', (quality, prototypeTriangles, total) => {
        const imol = molecules_container.read_pdb('./6jpn_updated.cif')
        const chain = meshSummary(imol, '//B', quality)
        for (const [name, triangles] of Object.entries(prototypeTriangles)) {
            expect(chain[name].triangles).toBe(triangles)
        }
        expect(drawnTriangles(chain)).toBe(total)
    })
})
