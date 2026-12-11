/**
 * SmallMoleculeCifToMMCif splits the asymmetric unit into its molecules: one residue each, a dictionary
 * per compound. COD 1505182 is a co-crystal of caffeine (C8 H10 N4 O2, 24 atoms) and 1-hydroxy-2-naphthoic
 * acid (C11 H8 O3, 22 atoms): two residues, two dictionaries.
 */
jest.setTimeout(60000)

const fs = require('fs')
const path = require('path')
const { createCootModule } = require('../wasmModules.cjs')

let cootModule

beforeAll(async () => {
    cootModule = await createCootModule({ print: () => {}, printErr: () => {} })
})

test('a co-crystal becomes one residue per molecule, each with its dictionary', () => {
    const cif = fs.readFileSync(path.join(__dirname, '..', 'test_data', 'cod_1505182_caffeine_cocrystal.cif'), 'utf8')
    const result = cootModule.SmallMoleculeCifToMMCif(cif)
    const atoms = result.first.split('\n').filter(line => /^(ATOM|HETATM)/.test(line)).map(line => line.trim().split(/\s+/))
    const residues = {}
    for (const fields of atoms) residues[fields[5]] = (residues[fields[5]] ?? 0) + 1
    expect(residues).toEqual({ '1505182A': 24, '1505182B': 22 })

    const compounds = result.second.match(/^data_comp_\S+/gm)
    expect(compounds).toEqual(['data_comp_list', 'data_comp_1505182A', 'data_comp_1505182B'])

    // The dictionaries have atoms and bonds only, and say so: description level M (minimal), the last
    // column of each compound's row in the list, where "." would claim a full set of restraints
    expect(result.second).toMatch(/_chem_comp_bond\./)
    expect(result.second).not.toMatch(/_chem_comp_(angle|tor|chir|plane_atom)\./)
    const levels = result.second.split('\n').filter(line => /\bnon-polymer\b/.test(line)).map(line => line.trim().split(/\s+/))
    expect(levels.map(fields => [fields[0], fields[fields.length - 1]])).toEqual([['1505182A', 'M'], ['1505182B', 'M']])

    // The structure keeps its crystal: cell and space group, for symmetry
    expect(result.first).toMatch(/_cell\.length_a\s+7\.6063/)
    expect(result.first).toMatch(/P 1 21\/n 1/)
})
