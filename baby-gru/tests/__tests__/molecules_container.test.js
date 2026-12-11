import moorhen_test_use_gemmi from '../MoorhenTestsSettings'

jest.setTimeout(60000)

const fs = require('fs')
const path = require('path')
const {gzip, ungzip} = require('node-gzip');
const { createCootModule } = require('../wasmModules.cjs')

let cootModule;
let cleanUpVariables = []

beforeAll(() => {
    return createCootModule({
        print(t) { () => console.log(["output", t]) },
        printErr(t) { () => console.log(["output", t]); }
    }).then(moduleCreated => {
        cootModule = moduleCreated
        return setupFunctions.copyTestDataToFauxFS()
    })
})

afterAll(() => {
    if (molecules_container !== null) {
        molecules_container.delete?.()
        molecules_container = null
    }
    setupFunctions.removeTestDataFromFauxFS()
    cootModule = null
})

let molecules_container = null

describe('Testing molecules_container_js', () => {
    let testStartTime;

    beforeEach(function() {
        testStartTime = performance.now()
        molecules_container = new cootModule.molecules_container_js(false)
        molecules_container.set_use_gemmi(moorhen_test_use_gemmi)
    })

    afterEach(function() {
        const testEndTime = performance.now()
        const duration = (testEndTime - testStartTime).toFixed(2)
        const testName = expect.getState().currentTestName || 'Unknown'
        console.log(`⏱️  [${testName}] execution time: ${duration}ms`)
        cleanUpVariables.forEach(item => {
            if (typeof item.delete === 'function' && !item.isDeleted()) {
                item.delete()
            }
        })
        cleanUpVariables = []
        if (molecules_container !== null) {
            molecules_container.delete?.()
            molecules_container = null
        }
    })

    test('get_map_cell', () => {
        const mapMolNo = molecules_container.read_mtz('./5a3h_sigmaa.mtz', 'FWT', 'PHWT', "", false, false)
        expect(mapMolNo).toBe(0)
        const cell = molecules_container.get_map_cell(mapMolNo)
        expect(cell.a()).toBeCloseTo(54.71,2)
        expect(cell.b()).toBeCloseTo(69.57,2)
        expect(cell.c()).toBeCloseTo(77.04,2)
        expect(cell.alpha()).toBeCloseTo(1.57,2)
        expect(cell.beta()).toBeCloseTo(1.57,2)
        expect(cell.gamma()).toBeCloseTo(1.57,2)
        const sg = molecules_container.get_map_spacegroup(mapMolNo)
        expect(sg.symbol_hm().as_string()).toBe("P 21 21 21")
        molecules_container.associate_data_mtz_file_with_map(mapMolNo, "./5a3h_sigmaa.mtz", "FP", "SIGFP", "FREE")
        const resol = molecules_container.get_map_data_resolution(mapMolNo)
        expect(resol).toBeCloseTo(1.82,2)
        cleanUpVariables.push(cell, sg)
    })

    test('fill_rotamer_probability_tables', () => {
        molecules_container.fill_rotamer_probability_tables()
    })

    test('add', () => {
        const ret = molecules_container.add(0)
        expect(ret).toBe(1)
    })

    test("header_info", () => {
        const coordMol = molecules_container.read_pdb('./5a3h.pdb')
        const header_info = molecules_container.get_header_info(coordMol)
        const journal_lines = header_info.journal_lines
        const author_lines = header_info.author_lines
        const compound_lines = header_info.compound_lines
        const helix_info = header_info.helix_info
        expect(journal_lines.size()).toBe(8)
        expect(author_lines.size()).toBe(2)
        expect(compound_lines.size()).toBe(9)
        expect(helix_info.size()).toBe(12)
        cleanUpVariables.push(journal_lines, author_lines, compound_lines, helix_info)
    })

    test("metaballs", () => {
        const coordMol = molecules_container.read_pdb('./5a3h.pdb')
        const gridSize = 0.15
        const radius = 0.65
        const isoLevel = 1.8
        const pick_mesh = molecules_container.DrawMoorhenMetaBalls(coordMol, "B/1-2", gridSize, radius, isoLevel, 1)
        const mesh = pick_mesh.mesh
        expect(mesh.vertices.size()).toBeGreaterThan(1000)
        expect(mesh.triangles.size()).toBeGreaterThan(1000)
        cleanUpVariables.push(mesh)
        cleanUpVariables.push(pick_mesh)
    })

    test("H-Bonds", () => {
        const coordMolNo_1 = molecules_container.read_pdb('./5a3h.pdb')
        const coordMolNo_2 = molecules_container.read_pdb('./5a3h.pdb')
        const g2fTlc = "G2F"
        const bgcTlc = "BGC"
        const attachMolNo_1 = coordMolNo_1
        const attachMolNo_2 = -999999
        const fileContents_G2F = fs.readFileSync(path.join(__dirname, '..', 'test_data', 'G2F.cif'), { encoding: 'utf8', flag: 'r' })
        const fileContents_BGC = fs.readFileSync(path.join(__dirname, '..', 'test_data', 'BGC.cif'), { encoding: 'utf8', flag: 'r' })
        const status_G2F_1 = molecules_container.read_dictionary_string(fileContents_G2F,attachMolNo_1)
        const status_BGC_1 = molecules_container.read_dictionary_string(fileContents_BGC,attachMolNo_1)
        const hbonds_1 = molecules_container.get_h_bonds(coordMolNo_1,"/*/*/*/*",false)
        const status_G2F_2 = molecules_container.read_dictionary_string(fileContents_G2F,attachMolNo_2)
        const status_BGC_2 = molecules_container.read_dictionary_string(fileContents_BGC,attachMolNo_2)
        const hbonds_2 = molecules_container.get_h_bonds(coordMolNo_2,"/*/*/*/*",false)
        expect(coordMolNo_1).toBe(0)
        expect(coordMolNo_2).toBe(1)
        expect(hbonds_1.size()).toBe(hbonds_2.size())
        cleanUpVariables.push(hbonds_1, hbonds_2)
    })

    test("read PDB", () => {
        const coordMolNo = molecules_container.read_pdb('./5a3h.pdb')
        const atomCount = molecules_container.get_number_of_atoms(coordMolNo)
        expect(coordMolNo).toBe(0)
        expect(atomCount).toBe(2765)
    })

    test("read MTZ", () => {
        const mapMolNo = molecules_container.read_mtz('./5a3h_sigmaa.mtz', 'FWT', 'PHWT', "", false, false)
        expect(mapMolNo).toBe(0)

        const isEM = molecules_container.is_EM_map(mapMolNo)
        expect(isEM).toBeFalsy()

        const rmsd = molecules_container.get_map_rmsd_approx(mapMolNo)
        expect(rmsd).toBeCloseTo(0.35, 1)

        const mapCentre = molecules_container.get_map_molecule_centre(mapMolNo)
        expect(mapCentre.updated_centre.x()).toBeCloseTo(-1.09, 1)
        expect(mapCentre.updated_centre.y()).toBeCloseTo(0.17, 1)
        expect(mapCentre.updated_centre.z()).toBeCloseTo(-2.94, 1)

        const suggestedLevel = molecules_container.get_suggested_initial_contour_level(mapMolNo)
        expect(suggestedLevel).toBeCloseTo(0.56, 1)
        cleanUpVariables.push(mapCentre)
    })

    test('glycoblocks', async () => {
        const coordMolNo = molecules_container.read_pdb('./5fjj.pdb')
        const glycoMeshData = molecules_container.DrawGlycoBlocks(coordMolNo, "//")
        const geom = glycoMeshData.geom
        const meshData = geom.get(0)
        const triangles = meshData.triangles

        expect(triangles.size()).toBeGreaterThan(10)
        cleanUpVariables.push(triangles, meshData, geom)
    })

    test('copy fragment', () => {
        const coordMolNo_1 = molecules_container.read_pdb('./5a3h.pdb')
        const coordMolNo_2 = molecules_container.copy_fragment_using_cid(coordMolNo_1, "//A/32-33/*");
        const atomCount = molecules_container.get_number_of_atoms(coordMolNo_2)
        expect(coordMolNo_2).not.toBe(-1)
        expect(atomCount).toBe(14)
    })

    test("get_svg_for_residue_type", () => {
        const coordMolNo = molecules_container.read_pdb('./5a3h.pdb')

        const svg_1 = molecules_container.get_svg_for_residue_type(coordMolNo, "LZA", false, "dark-bonds/opaque-bg")
        expect(svg_1).toBe("No dictionary for LZA")

        const result_import_dict = molecules_container.import_cif_dictionary('./LZA.cif', coordMolNo)
        expect(result_import_dict).toBe(1)

        const svg_2 = molecules_container.get_svg_for_residue_type(coordMolNo, "LZA", false, "dark-bonds/opaque-bg")
        expect(svg_2).not.toBe("No dictionary for LZA")
    })

    test("get_svg_for_residue_type -- any molecule", () => {
        const coordMolNo = molecules_container.read_pdb('./5a3h.mmcif')

        const svg_1 = molecules_container.get_svg_for_residue_type(coordMolNo, "LZA", false, "dark-bonds/opaque-bg")
        expect(svg_1).toBe("No dictionary for LZA")

        const result_import_dict = molecules_container.import_cif_dictionary('./LZA.cif', -999999)
        expect(result_import_dict).toBe(1)

        const svg_2 = molecules_container.get_svg_for_residue_type(coordMolNo, "LZA", false, "dark-bonds/opaque-bg")
        expect(svg_2).not.toBe("No dictionary for LZA")
    })

    test('fit_ligand_right_here 1', () => {

        const result_import_dict = molecules_container.import_cif_dictionary('./LZA.cif', -999999)
        expect(result_import_dict).toBe(1)

        const coords = [0, 0, 0]
        const tlc = 'LZA'
        const ligandMolNo = molecules_container.get_monomer_and_position_at(
            tlc, -999999, ...coords
        )
        expect(ligandMolNo).toBe(0)

        const useConformers = false
        const conformerCount = 10
        const eigen_orientation_search_mode = 2

        const coordMolNo = molecules_container.read_pdb('./5a3h_no_ligand.pdb')
        const mapMolNo = molecules_container.read_mtz('./5a3h_sigmaa.mtz', 'FWT', 'PHWT', "", false, false)
        const result = molecules_container.fit_ligand_right_here(
            coordMolNo, mapMolNo, ligandMolNo, ...coords, 1., useConformers, conformerCount, eigen_orientation_search_mode
        )
        expect(result.size()).toBeGreaterThan(0)
        cleanUpVariables.push(result)
    })

    test('fit_ligand_right_here 2', () => {

        const result_import_dict = molecules_container.import_cif_dictionary('./G2F.cif', -999999)
        expect(result_import_dict).toBe(1)

        const coords = [61.7, 45.6, 35.5]
        const tlc = 'G2F'
        const ligandMolNo = molecules_container.get_monomer_and_position_at(
            tlc, -999999, ...coords
        )
        expect(ligandMolNo).toBe(0)

        const useConformers = true
        const conformerCount = 50
        const eigen_orientation_search_mode = 2
        const coordMolNo = molecules_container.read_pdb('./5a3h_no_ligand.pdb')
        const mapMolNo = molecules_container.read_mtz('./5a3h_sigmaa.mtz', 'FWT', 'PHWT', "", false, false)
        const newMols = molecules_container.fit_ligand_right_here(
            coordMolNo, mapMolNo, ligandMolNo, ...coords, 1., useConformers, conformerCount, eigen_orientation_search_mode
        )
        const newMol = newMols.get(0)
        const cc_info = molecules_container.density_correlation_analysis(newMol, mapMolNo)
        const cc_name = cc_info.name;
        const cviv = cc_info.cviv;
        const cviv0 = cviv.get(0)
        const rviv = cviv0.rviv;
        const rviv0 = rviv.get(0)
        const fv = rviv0.function_value;
        console.log(cc_name, "function value: ", fv)
        expect(newMols.size()).toBeGreaterThan(0)

        cleanUpVariables.push(newMols,newMol,cc_info,cviv,cviv0,rviv,rviv0)
    })

    test("close_molecule", () => {
        const coordMolNo = molecules_container.read_pdb('./5a3h.pdb')
        expect(coordMolNo).toBe(0)
        const isValid_1 = molecules_container.is_valid_model_molecule(coordMolNo)
        expect(isValid_1).toBeTruthy()
        molecules_container.close_molecule(coordMolNo)
        const isValid_2 = molecules_container.is_valid_model_molecule(coordMolNo)
        expect(isValid_2).toBeFalsy()
    })

    test("close_map", () => {
        const imol_map = molecules_container.read_mtz("./rnasa-1.8-all_refmac1.mtz", "FWT", "PHWT", "W", false, false)
        expect(imol_map).toBe(0)
        const isValid_1 = molecules_container.is_valid_map_molecule(imol_map)
        expect(isValid_1).toBeTruthy()
        molecules_container.close_molecule(imol_map)
        const isValid_2 = molecules_container.is_valid_map_molecule(imol_map)
        expect(isValid_2).toBeFalsy()
    })

    test("pop_back", () => {
        const coordMolNo_1 = molecules_container.read_pdb('./5a3h.pdb')
        expect(coordMolNo_1).toBe(0)
        const isValid_1 = molecules_container.is_valid_model_molecule(coordMolNo_1)
        expect(isValid_1).toBeTruthy()
        molecules_container.pop_back()
        const isValid_2 = molecules_container.is_valid_model_molecule(coordMolNo_1)
        expect(isValid_2).toBeFalsy()
        const coordMolNo_2 = molecules_container.read_pdb('./5a3h.pdb')
        expect(coordMolNo_2).toBe(coordMolNo_1)
    })

    test('delete methods', () => {
        const coordMolNo = molecules_container.read_pdb('./5a3h.pdb')

        const result_cid = molecules_container.delete_using_cid(coordMolNo, "A/32-33/*", "LITERAL")
        expect(result_cid.first).toBe(1)
        expect(result_cid.second).toBe(2751)

        const result_sideChain = molecules_container.delete_side_chain(coordMolNo, "A", 154, "");
        expect(result_sideChain.first).toBe(1)
        expect(result_sideChain.second).toBe(2744)
    })

    test('add_terminal_residue methods', () => {
        const coordMolNo = molecules_container.read_pdb('./5a3h.pdb')
        const mapMolNo = molecules_container.read_mtz('./5a3h_sigmaa.mtz', 'FWT', 'PHWT', "", false, false)
        molecules_container.set_imol_refinement_map(mapMolNo)

        const atom_count_1 = molecules_container.get_number_of_atoms(coordMolNo)
        molecules_container.delete_using_cid(coordMolNo, "A/100-101/*", "LITERAL")
        const atom_count_2 = molecules_container.get_number_of_atoms(coordMolNo)
        expect(atom_count_2).toBe(atom_count_1 - 24)

        const result = molecules_container.add_terminal_residue_directly_using_cid(coordMolNo, "A/99")
        expect(result).not.toBe(-1)
        const atom_count_3 = molecules_container.get_number_of_atoms(coordMolNo)
        expect(atom_count_3).toBe(atom_count_2 + 5)
    })

    test('merge molecules', () => {
        const coordMolNo_1 = molecules_container.read_pdb('./5a3h.pdb')
        const coordMolNo_2 = molecules_container.read_pdb('./tm-A.pdb')
        const mergeMols = coordMolNo_2.toString()
        const merge_info = molecules_container.merge_molecules(coordMolNo_1, mergeMols)
        expect(merge_info.second.size()).toBe(1)
        const mi0 = merge_info.second.get(0)
        expect(mi0.chain_id).toBe("C")
        cleanUpVariables.push(merge_info.second)
    })

    test("water validation", () => {
        const coordMolNo = molecules_container.read_pdb('./5a3h.pdb')
        const mapMolNo = molecules_container.read_mtz('./5a3h_sigmaa.mtz', 'FWT', 'PHWT', "", false, false)
        expect(coordMolNo).toBe(0)
        expect(mapMolNo).toBe(1)

        const bad_water_info = molecules_container.find_water_baddies(
            coordMolNo, mapMolNo, 60.0, 0.8, 2.3, 3.5, false, false
        )

        const bad_water_info_size = bad_water_info.size()
        expect(bad_water_info_size).toBeGreaterThan(0)

        cleanUpVariables.push(bad_water_info)
    })

    test('ramachandran_validation', () => {
        const coordMolNo = molecules_container.read_pdb('./5a3h.pdb')
        const rama_info = molecules_container.ramachandran_validation(coordMolNo)
        const rama_info_size = rama_info.size()
        expect(rama_info_size).toBe(298)
        for (let i = 0; i < rama_info_size; i++) {
            const ri = rama_info.get(i)
            const phi_psi = ri.phi_psi
            const phi = phi_psi.phi()
            const psi = phi_psi.psi()
            expect(phi).toBeCloseTo(-54.90, 1)
            expect(psi).toBeCloseTo(-57.35, 1)
            cleanUpVariables.push(ri, phi_psi)
            break
        }
        cleanUpVariables.push(rama_info)
    })

    test.skip('get_residue', () => {
        const resSpec = new cootModule.residue_spec_t("A", 217, "");
        const coordMolNo = molecules_container.read_pdb('./5a3h.pdb')
        const res = molecules_container.get_residue(coordMolNo, resSpec)
        expect(res.nAtoms).toBe(5)
        expect(res.GetResName()).toBe("ALA")
        expect(res.GetChainID()).toBe("A")
        expect(res.GetSeqNum()).toBe(217)
        expect(res.GetResidueNo()).toBe(213)
        expect(res.GetNumberOfAtoms()).toBe(5)
        expect(res.isNTerminus()).toBe(false)
        expect(res.isCTerminus()).toBe(false)
        expect(res.isAminoacid()).toBe(true)
        expect(res.isNucleotide()).toBe(false)
        expect(res.isDNARNA()).toBe(0)
        expect(res.isSugar()).toBe(false)
        expect(res.isSolvent()).toBe(false)
        expect(res.isModRes()).toBe(false)
        expect(res.GetModelNum()).toBe(1)
        expect(res.GetInsCode()).toBe("")
        expect(res.GetLabelAsymID()).toBe("A")
        expect(res.GetLabelCompID()).toBe("ALA")
        expect(res.GetLabelSeqID()).toBe(217)
        expect(res.GetLabelEntityID()).toBe(1)
        const atom = res.GetAtom(0);
        expect(atom.x).toBeCloseTo(70.783, 3)
        expect(atom.y).toBeCloseTo(22.745, 3)
        expect(atom.z).toBeCloseTo(32.692, 3)
        expect(atom.GetSeqNum()).toBe(217)
        expect(atom.GetResidueNo()).toBe(213)
        expect(atom.tempFactor).toBeCloseTo(10.25, 2)
        expect(atom.occupancy).toBeCloseTo(1.00, 2)
        expect(atom.charge).toBeCloseTo(0.00, 2)
        expect(atom.GetAtomName()).toBe(" N  ")
        expect(atom.GetInsCode()).toBe("")
        expect(atom.GetChainID()).toBe("A")
        expect(atom.GetIndex()).toBe(1733)
        expect(atom.isNTerminus()).toBe(false)
        expect(atom.isCTerminus()).toBe(false)
        expect(atom.isTer()).toBe(false)
        expect(atom.isMetal()).toBe(false)
        expect(atom.GetModelNum()).toBe(1)
        expect(atom.GetLabelAsymID()).toBe("A")
        expect(atom.GetLabelCompID()).toBe("ALA")
        expect(atom.GetLabelSeqID()).toBe(217)
        expect(atom.GetLabelEntityID()).toBe(1)
        expect(atom.GetNBonds()).toBe(0)
        const movedN = new cootModule.moved_atom_t(" N  ", "", 2.468, 26.274, 12.957, -1)
        const movedCA = new cootModule.moved_atom_t(" CA ", "", 1.178, 26.922, 13.361, -1)
        const movedC = new cootModule.moved_atom_t(" C  ", "", 1.439, 28.343, 13.878, -1)
        const movedO = new cootModule.moved_atom_t(" O  ", "", 2.486, 28.630, 14.460, -1)
        const movedCB = new cootModule.moved_atom_t(" CB ", "", 0.480, 26.082, 14.404, -1)
        let movedVector = new cootModule.Vectormoved_atom_t()
        movedVector.push_back(movedN)
        movedVector.push_back(movedCA)
        movedVector.push_back(movedC)
        movedVector.push_back(movedO)
        movedVector.push_back(movedCB)
        expect(movedVector.size()).toBe(5)
        const success = molecules_container.new_positions_for_residue_atoms(coordMolNo, "A/217", movedVector)
        expect(success).toBe(5)
        const resUpdate = molecules_container.get_residue(coordMolNo, resSpec)
        const atomUpdate = resUpdate.GetAtom(0);
        expect(atomUpdate.x).toBeCloseTo(2.468, 3)
        expect(atomUpdate.y).toBeCloseTo(26.274, 3)
        expect(atomUpdate.z).toBeCloseTo(12.957, 3)
        cleanUpVariables.push(atom, res, movedVector)
    })

    test('get_single_letter_codes_for_chain', () => {
        molecules_container.geometry_init_standard()
        const imol = molecules_container.read_pdb('./tm-A.pdb')
        const codes = molecules_container.get_single_letter_codes_for_chain(imol, "A")
        const codesSize = codes.size()
        let sequence = []
        for (let ic = 0; ic < codesSize; ic++) {
            const code = codes.get(ic)
            expect(code.first.chain_id).toBe('A')
            sequence.push(code.second)
        }
        expect(sequence.join('')).toBe('DVSGTVCLSALPPEATDTLNLIASDGPFPYSQDGVVFQNRESVLPTQSYGYYHEYTVITPGARTRGTRRIICGEATQEDYYTGDHYATFSLID')
        cleanUpVariables.push(codes)
    })

    test.skip('auto_fit_rotamer', () => {
        molecules_container.geometry_init_standard()
        const imol = molecules_container.read_pdb('./tm-A.pdb')
        const imol_map = molecules_container.read_mtz("./rnasa-1.8-all_refmac1.mtz", "FWT", "PHWT", "W", false, false)
        const resSpec = new cootModule.residue_spec_t("A", 89, "");
        const res = molecules_container.get_residue(imol, resSpec)
        const CZatom = res.GetAtom(6);
        const CZatom_x = CZatom.x;
        const CZatom_y = CZatom.y;
        const CZatom_z = CZatom.z;
        const result = molecules_container.auto_fit_rotamer(imol, "A", 89, "", "", imol_map)
        expect(result).toBe(1)
        const dd = (CZatom.x - CZatom_x) * (CZatom.x - CZatom_x) + (CZatom.y - CZatom_y) * (CZatom.y - CZatom_y) + (CZatom.z - CZatom_z) * (CZatom.z - CZatom_z)
        const d = Math.sqrt(dd)
        expect(d).toBeCloseTo(7.28975, 5)
        cleanUpVariables.push(res, resSpec)
    })

    test.skip("change rotamer", () => {
        molecules_container.geometry_init_standard()
        const imol_molecule = molecules_container.read_pdb('./5a3h.pdb')

        // Create a fragment and change rotamer
        const imol_fragment = molecules_container.copy_fragment_using_cid(imol_molecule, '//A/179')
        molecules_container.change_to_next_rotamer(imol_fragment, '//A/179', '')

        // Get the OG atom for that new rotamer (still in the fragment)
        const resSpec = new cootModule.residue_spec_t("A", 179, "");
        const res_fragment = molecules_container.get_residue(imol_fragment, resSpec)
        const atom_fragment = res_fragment.GetAtom(5)

        // Replace fragment back into the molecule and get new OG atom
        molecules_container.replace_fragment(imol_molecule, imol_fragment, '//A/179')
        const res_new = molecules_container.get_residue(imol_molecule, resSpec)
        const atom_new = res_new.GetAtom(5)

        // This fails...
        expect(atom_new.x).toBe(atom_fragment.x)
        expect(atom_new.y).toBe(atom_fragment.y)
        expect(atom_new.z).toBe(atom_fragment.z)
    })

    test('Rama mesh', () => {
        const coordMolNo = molecules_container.read_pdb('./5a3h.pdb')
        const simpleMesh = molecules_container.get_ramachandran_validation_markup_mesh(coordMolNo);
        expect(simpleMesh.vertices.size()).toBe(22052)
        expect(simpleMesh.triangles.size()).toBe(38144)
        cleanUpVariables.push(simpleMesh)
    })

    test('Dodo mesh', () => {
        const coordMolNo = molecules_container.read_pdb('./5a3h.pdb')
        const simpleMesh = molecules_container.get_rotamer_dodecs(coordMolNo);
        expect(simpleMesh.vertices.size()).toBe(39000)
        expect(simpleMesh.triangles.size()).toBe(23400)
        cleanUpVariables.push(simpleMesh)
    })

    test('Dodo instanced mesh', () => {
        const coordMolNo = molecules_container.read_pdb('./5a3h.pdb')
        const instanceMesh = molecules_container.get_rotamer_dodecs_instanced(coordMolNo);
        const geom = instanceMesh.geom
        for (let i = 0; i < geom.size(); i++) {
            const inst = geom.get(i);
            expect(inst.vertices.size()).toBe(60)
            expect(inst.triangles.size()).toBe(36)
            expect(inst.instancing_data_A.size()).toBe(0)
            expect(inst.instancing_data_B.size()).toBe(0)
        }
        cleanUpVariables.push(instanceMesh, geom)
    })

    test.skip('backups', () => {
        const coordMolNo = molecules_container.read_pdb('./5a3h.pdb')
        const mapMolNo = molecules_container.read_mtz('./5a3h_sigmaa.mtz', 'FWT', 'PHWT', "", false, false)
        const resSpec = new cootModule.residue_spec_t("A", 32, "");
        const res = molecules_container.get_residue(coordMolNo, resSpec)
        const atom = res.GetAtom(2);
        expect(atom.x).toBeCloseTo(67.271, 3)
        expect(atom.y).toBeCloseTo(45.492, 3)
        expect(atom.z).toBeCloseTo(24.559, 3)
        molecules_container.flipPeptide_cid(coordMolNo, "A/33", "")
        expect(atom.x).toBeCloseTo(67.623, 3)
        expect(atom.y).toBeCloseTo(45.837, 3)
        expect(atom.z).toBeCloseTo(25.588, 3)
        molecules_container.undo(coordMolNo)
        // We seemingly need to re-get the residue after restore.
        const res2 = molecules_container.get_residue(coordMolNo, resSpec)
        const atom2 = res2.GetAtom(2);
        expect(atom2.x).toBeCloseTo(67.271, 3)
        expect(atom2.y).toBeCloseTo(45.492, 3)
        expect(atom2.z).toBeCloseTo(24.559, 3)
        cleanUpVariables.push(resSpec)
    })

    test('undo restores the right molecule when two molecules have been edited', () => {
        // Every molecule used to back up to coot-backup/placeholder-<n>, so the
        // second molecule's backup overwrote the first's, and undo() on the
        // first molecule loaded the second (fixed in coot by pemsley/coot#416).
        const imolA = molecules_container.read_pdb('./5a3h.pdb')
        const imolB = molecules_container.read_pdb('./tm-A.pdb')
        const nAtomsA = molecules_container.get_number_of_atoms(imolA)
        const nAtomsB = molecules_container.get_number_of_atoms(imolB)
        expect(nAtomsA).not.toBe(nAtomsB)

        molecules_container.delete_using_cid(imolA, "//A/10", "RESIDUE")
        molecules_container.delete_using_cid(imolB, "//A/20", "RESIDUE")
        const nAtomsAEdited = molecules_container.get_number_of_atoms(imolA)
        const nAtomsBEdited = molecules_container.get_number_of_atoms(imolB)
        expect(nAtomsAEdited).toBeLessThan(nAtomsA)
        expect(nAtomsBEdited).toBeLessThan(nAtomsB)

        molecules_container.undo(imolA)
        expect(molecules_container.get_number_of_atoms(imolA)).toBe(nAtomsA)
        expect(molecules_container.get_number_of_atoms(imolB)).toBe(nAtomsBEdited)

        molecules_container.undo(imolB)
        expect(molecules_container.get_number_of_atoms(imolB)).toBe(nAtomsB)
        expect(molecules_container.get_number_of_atoms(imolA)).toBe(nAtomsA)
    })

    test('validation_information_t type is a readable string', () => {
        // coot::validation_information_t only has a std::string "type" in wasm builds
        // (#ifdef __EMSCRIPTEN__ in api/validation-information.hh). A coot checkout that
        // still tested the old EMSCRIPTEN macro gave the coot library and the embind
        // wrappers different layouts for this class, and "type" came back as garbage.
        const imol = molecules_container.read_pdb('./5a3h.pdb')
        const rota = molecules_container.rotamer_analysis(imol)
        expect(rota.type).toBe('PROBABILITY')
        const omega = molecules_container.peptide_omega_analysis(imol)
        expect(omega.type).toBe('TORSION_ANGLE')
        cleanUpVariables.push(rota, omega)
    })

    test('SSM_superpose', () => {
        // With the layout mismatch above, destroying the result's alignment_info_vec
        // aborted or raised "memory access out of bounds".
        const imolRef = molecules_container.read_pdb('./5a3h.pdb')
        const imolMov = molecules_container.read_pdb('./5a3h.pdb')
        const result = molecules_container.SSM_superpose(imolRef, 'A', imolMov, 'A')
        const info = JSON.parse(result.superpose_info)
        expect(info.nalgn).toBe(300)
        expect(info.rmsd).toBeLessThan(0.01)
        expect(result.alignment_info_vec.size()).toBe(1)
        const vi = result.alignment_info_vec.get(0)
        expect(vi.cviv.size()).toBe(1)
        expect(vi.cviv.get(0).rviv.size()).toBe(300)
        expect(result.aligned_pairs.size()).toBe(300)
        cleanUpVariables.push(vi, result.alignment_info_vec, result.aligned_pairs)
    })

    test.skip('flip_peptide by residue spec', () => {
        const coordMolNo = molecules_container.read_pdb('./5a3h.pdb')
        expect(coordMolNo).toBe(0)

        const mapMolNo = molecules_container.read_mtz('./5a3h_sigmaa.mtz', 'FWT', 'PHWT', "", false, false)
        expect(mapMolNo).toBe(1)

        const atomSpec = new cootModule.atom_spec_t("A", 217, "", " N  ", "");
        const status = molecules_container.flipPeptide(coordMolNo, atomSpec, "")
        expect(status).toBe(1)
        const flippedFileName = "flip_out.pdb"
        const writeStatus = molecules_container.writePDBASCII(coordMolNo, flippedFileName)
        expect(writeStatus).toBe(0)
        const flippedFile = cootModule.FS.readFile(flippedFileName, { encoding: 'utf8' });

        const atomSpecFalse = new cootModule.atom_spec_t("A", 999, "", " N  ", "");
        const failedStatus = molecules_container.flipPeptide(coordMolNo, atomSpecFalse, "")
        expect(failedStatus).toBe(0)

        cleanUpVariables.push(atomSpec, atomSpecFalse)
    })

    test('Create Density Map Mesh', () => {
        const imol_map = molecules_container.read_mtz("rnasa-1.8-all_refmac1.mtz", "FWT", "PHWT", "W", false, false);
        const p = new cootModule.Coord_orth(55, 10, 10);
        expect(p.x()).toBe(55)
        expect(p.y()).toBe(10)
        expect(p.z()).toBe(10)
        const radius = 12;
        const contour_level = 0.13;
        const map_mesh = molecules_container.get_map_contours_mesh(imol_map, p.x(), p.y(), p.z(), radius, contour_level)
        const vertices = map_mesh.vertices
        const triangles = map_mesh.triangles
        const nVerticesDirect = vertices.size()
        const nTriangles = triangles.size()
        //It seems that the number of vertices can vary depending on number of threads?
        //expect(Math.abs(nVerticesDirect - 55000)).toBeLessThanOrEqual(3000)
        expect(Math.abs(nTriangles - 47024)).toBeLessThanOrEqual(3000)
        cleanUpVariables.push(p, nVerticesDirect, nTriangles, map_mesh, vertices, triangles)
    })

    test('Create test origin', () => {
        const simpleMesh = molecules_container.test_origin_cube();
        const nVertices = molecules_container.count_simple_mesh_vertices(simpleMesh)
        expect(nVertices).toBe(24)
        const vertices = simpleMesh.vertices
        const nVerticesDirect = vertices.size()
        expect(nVerticesDirect).toBe(24)
        const triangles = simpleMesh.triangles
        const nTriangles = triangles.size()
        expect(nTriangles).toBe(12)
        const firstTri_idxs = triangles.get(0).point_id
        const secondTri_idxs = triangles.get(1).point_id
        expect(firstTri_idxs[0]).toBe(0)
        expect(firstTri_idxs[1]).toBe(1)
        expect(firstTri_idxs[2]).toBe(2)
        expect(secondTri_idxs[0]).toBe(1)
        expect(secondTri_idxs[1]).toBe(3)
        expect(secondTri_idxs[2]).toBe(2)
        const t_x = vertices.get(secondTri_idxs[2]).pos[0]
        const t_y = vertices.get(secondTri_idxs[2]).pos[1]
        const t_z = vertices.get(secondTri_idxs[2]).pos[2]
        const n_x = vertices.get(secondTri_idxs[2]).normal[0]
        const n_y = vertices.get(secondTri_idxs[2]).normal[1]
        const n_z = vertices.get(secondTri_idxs[2]).normal[2]
        const c_r = vertices.get(secondTri_idxs[2]).color[0]
        const c_g = vertices.get(secondTri_idxs[2]).color[1]
        const c_b = vertices.get(secondTri_idxs[2]).color[2]
        const c_a = vertices.get(secondTri_idxs[2]).color[3]
        expect(t_x).toBeCloseTo(-5, 5)
        expect(t_y).toBeCloseTo(5, 5)
        expect(t_z).toBeCloseTo(-5, 5)
        expect(n_x).toBeCloseTo(0, 5)
        expect(n_y).toBeCloseTo(0, 5)
        expect(n_z).toBeCloseTo(-1, 5)
        expect(c_r).toBeCloseTo(0.5, 5)
        expect(c_g).toBeCloseTo(0.2, 5)
        expect(c_b).toBeCloseTo(0.5, 5)
        expect(c_a).toBeCloseTo(1.0, 5)
        cleanUpVariables.push(simpleMesh, vertices, triangles)
    })

    test('Surface mesh', () => {
        const coordMolNo = molecules_container.read_pdb('./5a3h.pdb')
        const simpleMesh = molecules_container.get_molecular_representation_mesh(
            0, "//", "colorRampChainsScheme", "MolecularSurface", true
        );
        expect(simpleMesh.vertices.size()).toBeCloseTo(147864, -4)
        expect(simpleMesh.triangles.size()).toBeCloseTo(174034, -4)
        cleanUpVariables.push(simpleMesh)
    })

    test("Tubes (Bendix: bendy helices)", () => {
        const coordMolNo = molecules_container.read_pdb('./5a3h.pdb')
        const simpleMesh = molecules_container.get_molecular_representation_mesh(coordMolNo, "//A", "", "Tubes", 2)
        cleanUpVariables.push(simpleMesh)
        expect(simpleMesh.vertices.size()).toBeGreaterThan(1000)
        expect(simpleMesh.triangles.size()).toBeGreaterThan(1000)
    })

    test("worm radii from residue properties", () => {
        // Coot's worm: a Ribbon with no secondary structure (all coil), each residue's radius a
        // multiple ("worm-radius") of the coil thickness, until the properties are cleared.
        const coordMolNo = molecules_container.read_pdb('./5a3h.pdb')
        molecules_container.M2T_updateFloatParameter(coordMolNo, "ribbonStyleCoilThickness", 0.3)
        const width = () => {
            const simpleMesh = molecules_container.get_molecular_representation_mesh(coordMolNo, "//A/10-30", "Chain", "Ribbon", 1)
            cleanUpVariables.push(simpleMesh)
            const vertices = simpleMesh.vertices
            let lo = Infinity, hi = -Infinity
            for (let i = 0; i < vertices.size(); i++) {
                const x = vertices.get(i).pos[0]
                lo = Math.min(lo, x)
                hi = Math.max(hi, x)
            }
            return hi - lo
        }
        const thin = width()
        const properties = []
        for (let resNo = 5; resNo <= 35; resNo++) {
            properties.push({ "chain-id": "A", "res-no": resNo, "ins-code": "", "worm-radius": 10 })
        }
        expect(molecules_container.set_residue_properties(coordMolNo, JSON.stringify(properties))).toBe(true)
        const fat = width()
        molecules_container.clear_residue_properties(coordMolNo)
        const again = width()
        // radius 0.3 A -> 3 A: wider by about twice the difference
        expect(fat - thin).toBeGreaterThan(4)
        expect(again).toBeCloseTo(thin, 3)
    })

    test("a worm has no secondary structure, even after a ribbon", () => {
        // DONT_USE leaves the residues' secondary structure as the last Ribbon calculated it, so
        // Moorhen clears it (keeping it) around a worm. Drawn that way, a worm after a ribbon is
        // the same as one before any; drawn without clearing, it has the ribbon's helices.
        const coordMolNo = molecules_container.read_pdb('./5a3h.pdb')
        const nVertices = (ssUsage) => {
            const simpleMesh = molecules_container.get_molecular_representation_mesh(coordMolNo, "//A", "Chain", "Ribbon", ssUsage)
            cleanUpVariables.push(simpleMesh)
            return simpleMesh.vertices.size()
        }
        const worm = () => {
            molecules_container.save_and_clear_residue_secondary_structure(coordMolNo)
            const n = nVertices(1)
            molecules_container.restore_residue_secondary_structure(coordMolNo)
            return n
        }
        const before = worm()
        const ribbon = nVertices(2)
        const stuck = nVertices(1)
        const after = worm()
        expect(after).toBe(before)
        expect(stuck).not.toBe(before)
        // and the ribbon's secondary structure is back
        expect(nVertices(1)).toBe(stuck)
        expect(ribbon).toBeGreaterThan(0)
    })

    test("a header-secondary-structure ribbon is the header's, even after a calculated one", () => {
        // USE_HEADER only adds the header's helices and strands to the residues' secondary
        // structure; Moorhen clears it (keeping it) first, so a calculated ribbon in between
        // leaves no trace.
        const coordMolNo = molecules_container.read_pdb('./5a3h.pdb')
        const nVertices = (ssUsage) => {
            const simpleMesh = molecules_container.get_molecular_representation_mesh(coordMolNo, "//A", "Chain", "Ribbon", ssUsage)
            cleanUpVariables.push(simpleMesh)
            return simpleMesh.vertices.size()
        }
        const fromHeader = () => {
            molecules_container.save_and_clear_residue_secondary_structure(coordMolNo)
            const n = nVertices(0)
            molecules_container.restore_residue_secondary_structure(coordMolNo)
            return n
        }
        const before = fromHeader()
        nVertices(2)
        expect(fromHeader()).toBe(before)
    })

    test("Van der Waals and solvent accessible surfaces", () => {
        // The other two surface types MoleculesToTriangles makes. The accessible surface is the van
        // der Waals one grown by the probe radius: along x, wider by twice the probe radius (the
        // atom furthest out is the same one; the tessellation misses its extreme by << 0.5 A).
        const coordMolNo = molecules_container.read_pdb('./5a3h.pdb')
        molecules_container.M2T_updateFloatParameter(coordMolNo, "surfaceStyleProbeRadius", 1.4)
        molecules_container.M2T_updateFloatParameter(coordMolNo, "ballsStyleRadiusMultiplier", 1.0)
        const surface = (style) => {
            const simpleMesh = molecules_container.get_molecular_representation_mesh(
                coordMolNo, "//A/10-30", "Chain", style, true
            )
            cleanUpVariables.push(simpleMesh)
            const vertices = simpleMesh.vertices
            let lo = Infinity, hi = -Infinity
            for (let i = 0; i < vertices.size(); i++) {
                const x = vertices.get(i).pos[0]
                lo = Math.min(lo, x)
                hi = Math.max(hi, x)
            }
            return { nVertices: vertices.size(), nTriangles: simpleMesh.triangles.size(), width: hi - lo }
        }
        const vdw = surface("VdWSurface")
        const accessible = surface("AccessibleSurface")
        expect(vdw.nTriangles).toBeGreaterThan(100)
        expect(accessible.nTriangles).toBeGreaterThan(100)
        expect(accessible.width - vdw.width).toBeCloseTo(2 * 1.4, 0)
    })

    test("ligand surface", () => {

        const result_import_dict = molecules_container.import_cif_dictionary('./LZA.cif', -999999)
        expect(result_import_dict).toBe(1)

        const coords = [0, 0, 0]
        const tlc = 'LZA'
        const ligandMolNo = molecules_container.get_monomer_and_position_at(
            tlc, -999999, ...coords
        )
        const simpleMesh = molecules_container.get_molecular_representation_mesh(
            ligandMolNo, "//", "Chain", "MolecularSurface", true
        )

        expect(simpleMesh.vertices.size()).toBeGreaterThan(100)
        expect(simpleMesh.triangles.size()).toBeGreaterThan(100)
        cleanUpVariables.push(simpleMesh)
    })

    test("import ligands with same name and animated refinement", () => {
        const coordMolNo_1 = molecules_container.read_pdb('./5a3h.pdb')
        const coordMolNo_2 = molecules_container.read_pdb('./5fjj.pdb')
        const mapMolNo = molecules_container.read_mtz('./5a3h_sigmaa.mtz', 'FWT', 'PHWT', "", false, false)

        molecules_container.import_cif_dictionary('./benzene.cif', coordMolNo_1)
        molecules_container.import_cif_dictionary('./nitrobenzene.cif', coordMolNo_2)

        const coords = [0, 0, 0]
        const tlc = 'LIG'

        const ligandMolNo_1 = molecules_container.get_monomer_and_position_at(tlc, coordMolNo_1, ...coords)
        const merge_info_1 = molecules_container.merge_molecules(coordMolNo_1, ligandMolNo_1.toString())
        expect(merge_info_1.second.size()).toBe(1)

        const ligandMolNo_2 = molecules_container.get_monomer_and_position_at(tlc, coordMolNo_2, ...coords)
        const merge_info_2 = molecules_container.merge_molecules(coordMolNo_2, ligandMolNo_2.toString())
        expect(merge_info_2.second.size()).toBe(1)

        const copyMolNo_1 = molecules_container.copy_fragment_for_refinement_using_cid(coordMolNo_1, '/1/C/1/*')
        molecules_container.init_refinement_of_molecule_as_fragment_based_on_reference(copyMolNo_1, coordMolNo_1, mapMolNo)
        molecules_container.copy_dictionary('LIG', coordMolNo_1, copyMolNo_1)
        let result_1 = []
        const refine_result_1 = molecules_container.refine(copyMolNo_1, 5000)
        const instanced_mesh_1 = refine_result_1.second
        const geom_vec_1 = instanced_mesh_1.geom
        const geom_vec_1_size = geom_vec_1.size()
        for (let i = 0; i < geom_vec_1_size; i++) {
            const geom = geom_vec_1.get(i)
            const inst_data_B_vec = geom.instancing_data_B
            const inst_data_B_vec_size = inst_data_B_vec.size()
            for (let j = 0; j < inst_data_B_vec_size; j++) {
                const inst_data_B = inst_data_B_vec.get(j)
                result_1.push(inst_data_B.size)
            }
            cleanUpVariables.push(geom, inst_data_B_vec)
        }
        molecules_container.clear_refinement(coordMolNo_1)

        const copyMolNo_2 = molecules_container.copy_fragment_for_refinement_using_cid(coordMolNo_2, '/1/j/1/*')
        molecules_container.init_refinement_of_molecule_as_fragment_based_on_reference(copyMolNo_2, coordMolNo_2, mapMolNo)
        molecules_container.copy_dictionary('LIG', coordMolNo_2, copyMolNo_2)
        let result_2 = []
        const refine_result_2 = molecules_container.refine(copyMolNo_2, 5000)
        const instanced_mesh_2 = refine_result_2.second
        const geom_vec_2 = instanced_mesh_2.geom
        const geom_vec_2_size = geom_vec_2.size()
        for (let i = 0; i < geom_vec_2_size; i++) {
            const geom = geom_vec_2.get(i)
            const inst_data_B_vec = geom.instancing_data_B
            const inst_data_B_vec_size = inst_data_B_vec.size()
            for (let j = 0; j < inst_data_B_vec_size; j++) {
                const inst_data_B = inst_data_B_vec.get(j)
                result_2.push(inst_data_B.size)
            }
            cleanUpVariables.push(geom, inst_data_B_vec)
        }
        molecules_container.clear_refinement(coordMolNo_2)

        expect(result_1).toHaveLength(15)
        expect(result_2).toHaveLength(22)
        result_1.forEach(difVec => {
            expect(difVec.every(size => size <= 2.25)).toBeTruthy()
        })
        result_2.forEach(difVec => {
            expect(difVec.every(size => size <= 2.25)).toBeTruthy()
        })

        cleanUpVariables.push(instanced_mesh_1, instanced_mesh_2, geom_vec_1, geom_vec_2)
    })

    test.skip("get_acedrg_types_for_residue_t", async () => {
        const coordMolNo = molecules_container.read_pdb('./5a3h-nitrobenzene.pdb')
        expect(coordMolNo).toBe(0)
        const pdbChemLig = await fetch(`https://www.ebi.ac.uk/pdbe/static/files/pdbechem_v2/LIG.cif`).then(response=>response.text())
        molecules_container.read_dictionary_string(pdbChemLig, coordMolNo)

        const cifString = fs.readFileSync(path.join(__dirname, '..', 'test_data', 'full-nitrobenzene.cif'), { encoding: 'utf8', flag: 'r' })
        expect(cifString.match(/data_comp_([A-Z0-9]{3,5})[\r\n+]/)[1]).toBe('LIG')

        molecules_container.read_dictionary_string(cifString, coordMolNo)

        //Residue A/298 is a Leucine, so should have eight bonds
        const result_298 = molecules_container.get_acedrg_atom_types_for_ligand(coordMolNo, '/1/A/298/*')
        expect(result_298.bond_types.size()).toBe(8)

        //Residue A/301 is a nitrobenzene, so should have 14 bonds
        const result_301 = molecules_container.get_acedrg_atom_types_for_ligand(coordMolNo, '/1/A/301/*')
        expect(result_301.bond_types.size()).toBe(14)
        cleanUpVariables.push(result_298, result_301, result_298.bond_types, result_301.bond_types)
    })

    test("smiles_to_pdb", () => {
        const result_1 = molecules_container.smiles_to_pdb('c1ccccc1', 'LIG', 10, 100)
        const fileContents_1 = fs.readFileSync(path.join(__dirname, '..', 'test_data', 'benzene.cif'), { encoding: 'utf8', flag: 'r' })
        expect(result_1.second).toBe(fileContents_1)
    })

    test("histogram map", () => {
        const mapMolNo = molecules_container.read_mtz('./5a3h_sigmaa.mtz', 'FWT', 'PHWT', "", false, false)
        expect(mapMolNo).toBe(0)

        const result = molecules_container.get_map_histogram(mapMolNo, 200, 1)
        expect(result.base).toBeCloseTo(-1.01, 1)
        expect(result.bin_width).toBeCloseTo(0.02, 1)
        expect(result.counts.size()).toBe(200)
    })

    test("get_molecule_atoms pdb", () => {
        const coordMolNo = molecules_container.read_pdb('./5a3h.pdb')
        const pdbString = molecules_container.get_molecule_atoms(coordMolNo, "pdb")
        expect(pdbString).toHaveLength(258719)
    })

    test("get_molecule_atoms mmcif", () => {
        const coordMolNo = molecules_container.read_pdb('./5a3h.pdb')
        const pdbString = molecules_container.get_molecule_atoms(coordMolNo, "mmcif")
        expect(pdbString).toHaveLength(297616)
    })

    test("read_coords_string pdb-format", () => {
        const coordMolNo_1 = molecules_container.read_pdb('./5a3h.pdb')
        const pdbString_1 = molecules_container.get_molecule_atoms(coordMolNo_1, "pdb")
        expect(pdbString_1).toHaveLength(258719)
        const coordMolNo_2 = molecules_container.read_coords_string(pdbString_1, "mol-name")
        expect(coordMolNo_2.first).toBe(1)
        expect(coordMolNo_2.second).toBe("pdb")
        const pdbString_2 = molecules_container.get_molecule_atoms(coordMolNo_2.first, "pdb")
        expect(pdbString_2).toBe(pdbString_1)
    })

    test("read_coords_string mmcif-format", () => {
        const coordMolNo_1 = molecules_container.read_pdb('./5a3h.pdb')
        const pdbString_1 = molecules_container.get_molecule_atoms(coordMolNo_1, "mmcif")
        expect(pdbString_1).toHaveLength(297616)
        const coordMolNo_2 = molecules_container.read_coords_string(pdbString_1, "mol-name")
        expect(coordMolNo_2.first).toBe(1)
        expect(coordMolNo_2.second).toBe("mmcif")
        // For some reason this fails, probably a coot thing
        // const pdbString_2  = molecules_container.get_molecule_atoms(coordMolNo_2.first, "mmcif")
        // expect(pdbString_2).toBe(pdbString_1)
    })

    test("replace_molecule_by_model_from_string", () => {
        const coordMolNo_1 = molecules_container.read_pdb('./5a3h.pdb')
        const pdbString_1 = molecules_container.get_molecule_atoms(coordMolNo_1, "pdb")
        expect(pdbString_1).toHaveLength(258719)
        const coordMolNo_2 = molecules_container.read_pdb('./5fjj.pdb')
        molecules_container.replace_molecule_by_model_from_string(coordMolNo_2, pdbString_1)
        const pdbString_2 = molecules_container.get_molecule_atoms(coordMolNo_2, "pdb")
        expect(pdbString_2).toBe(pdbString_1)
    })

    test("get_gphl_chem_comp_info 1 -pdb", () => {

        const coordMolNo_1 = molecules_container.read_pdb('./5a3h.pdb')
        expect(coordMolNo_1).toBe(0)

        const result_import_dict = molecules_container.import_cif_dictionary('./MOI.restraints.cif', -999999)
        expect(result_import_dict).toBe(1)

        const ligandMolNo = molecules_container.get_monomer_and_position_at(
            'MOI', -999999, 0, 0, 0
        )
        expect(ligandMolNo).toBe(1)

        const result_1 = molecules_container.get_gphl_chem_comp_info('MOI', coordMolNo_1)
        expect(result_1.size()).toBe(30)

        const result_2 = molecules_container.get_gphl_chem_comp_info('MOI', ligandMolNo)
        expect(result_2.size()).toBe(30)

        const merge_info = molecules_container.merge_molecules(coordMolNo_1, ligandMolNo.toString())
        expect(merge_info.second.size()).toBe(1)

        const result_3 = molecules_container.get_gphl_chem_comp_info('MOI', coordMolNo_1)
        expect(result_3.size()).toBe(30)

        const result_4 = molecules_container.get_gphl_chem_comp_info('MOI', ligandMolNo)
        expect(result_4.size()).toBe(30)

        cleanUpVariables.push(merge_info, result_1, result_2, result_3, result_4)
    })

    test("get_gphl_chem_comp_info 1 -mmcif", () => {

        const coordMolNo_1 = molecules_container.read_pdb('./5a3h.mmcif')
        expect(coordMolNo_1).toBe(0)

        const result_import_dict = molecules_container.import_cif_dictionary('./MOI.restraints.cif', -999999)
        expect(result_import_dict).toBe(1)

        const ligandMolNo = molecules_container.get_monomer_and_position_at(
            'MOI', -999999, 0, 0, 0
        )
        expect(ligandMolNo).toBe(1)

        const result_1 = molecules_container.get_gphl_chem_comp_info('MOI', coordMolNo_1)
        expect(result_1.size()).toBe(30)

        const result_2 = molecules_container.get_gphl_chem_comp_info('MOI', ligandMolNo)
        expect(result_2.size()).toBe(30)

        const merge_info = molecules_container.merge_molecules(coordMolNo_1, ligandMolNo.toString())
        expect(merge_info.second.size()).toBe(1)

        const result_3 = molecules_container.get_gphl_chem_comp_info('MOI', coordMolNo_1)
        expect(result_3.size()).toBe(30)

        const result_4 = molecules_container.get_gphl_chem_comp_info('MOI', ligandMolNo)
        expect(result_4.size()).toBe(30)

        cleanUpVariables.push(merge_info, result_1, result_2, result_3, result_4)
    })

    test("get_gphl_chem_comp_info 2", () => {

        const coordMolNo_1 = molecules_container.read_pdb('./5a3h.pdb')
        expect(coordMolNo_1).toBe(0)

        const result_import_dict = molecules_container.import_cif_dictionary('./MOI.restraints.cif', coordMolNo_1)
        expect(result_import_dict).toBe(1)

        const ligandMolNo = molecules_container.get_monomer_and_position_at(
            'MOI', coordMolNo_1, 0, 0, 0
        )
        expect(ligandMolNo).toBe(1)

        const result_1 = molecules_container.get_gphl_chem_comp_info('MOI', coordMolNo_1)
        expect(result_1.size()).toBe(30)

        const result_2 = molecules_container.get_gphl_chem_comp_info('MOI', ligandMolNo)
        expect(result_2.size()).toBe(0)

        const merge_info = molecules_container.merge_molecules(coordMolNo_1, ligandMolNo.toString())
        expect(merge_info.second.size()).toBe(1)

        const result_3 = molecules_container.get_gphl_chem_comp_info('MOI', coordMolNo_1)
        expect(result_3.size()).toBe(30)

        const result_4 = molecules_container.get_gphl_chem_comp_info('MOI', ligandMolNo)
        expect(result_4.size()).toBe(0)

        cleanUpVariables.push(merge_info, result_1, result_2, result_3, result_4)
    })

    test.skip("get_gphl_chem_comp_info 3", () => {

        const coordMolNo_1 = molecules_container.read_pdb('./5a3h.pdb')
        expect(coordMolNo_1).toBe(0)

        const result_import_dict_1 = molecules_container.import_cif_dictionary('./MOI.restraints.cif', -999999)
        expect(result_import_dict_1).toBe(1)

        const ligandMolNo = molecules_container.get_monomer_and_position_at(
            'MOI', -999999, 0, 0, 0
        )
        expect(ligandMolNo).toBe(1)

        const result_import_dict_2 = molecules_container.import_cif_dictionary('./MOI.restraints.cif', ligandMolNo)
        expect(result_import_dict_2).toBe(1)

        const result_1 = molecules_container.get_gphl_chem_comp_info('MOI', coordMolNo_1)
        expect(result_1.size()).toBe(30)

        const result_2 = molecules_container.get_gphl_chem_comp_info('MOI', ligandMolNo)
        expect(result_2.size()).toBe(30)

        cleanUpVariables.push(merge_info, result_1, result_2, result_3, result_4)
    })

    test("merge ligand and gemmi parse -mmcif", () => {

        const coordMolNo_1 = molecules_container.read_pdb('./5a3h.mmcif')
        expect(coordMolNo_1).toBe(0)

        const result_import_dict = molecules_container.import_cif_dictionary('./LZA.cif', -999999)
        expect(result_import_dict).toBe(1)

        const ligandMolNo = molecules_container.get_monomer_and_position_at(
            'LZA', -999999, 0, 0, 0
        )
        expect(ligandMolNo).toBe(1)

        const merge_info = molecules_container.merge_molecules(coordMolNo_1, ligandMolNo.toString())
        expect(merge_info.second.size()).toBe(1)
        const merge_chain_id = merge_info.second.get(0).chain_id

        molecules_container.write_coordinates(coordMolNo_1,"temp.cif")
        const st = cootModule.read_structure_file("temp.cif",cootModule.CoorFormat.Mmcif)

        cootModule.gemmi_setup_entities(st)
        cootModule.gemmi_add_entity_types(st, true)

        const model = st.first_model()
        const chains = model.chains

        for(let ich=0;ich<chains.size();ich++){
            const chain = chains.get(ich)
            if(chain.name===merge_chain_id){
                const ligands = chain.get_ligands_const()
                expect(ligands.length()).toBe(1)
                cleanUpVariables.push(ligands)
            }
            cleanUpVariables.push(chain)
        }

        cleanUpVariables.push(merge_info, st, model, chains)
    })

    test("merge ligand and gemmi parse -pdb", () => {

        const coordMolNo_1 = molecules_container.read_pdb('./5a3h.pdb')
        expect(coordMolNo_1).toBe(0)

        const result_import_dict = molecules_container.import_cif_dictionary('./LZA.cif', -999999)
        expect(result_import_dict).toBe(1)

        const ligandMolNo = molecules_container.get_monomer_and_position_at(
            'LZA', -999999, 0, 0, 0
        )
        expect(ligandMolNo).toBe(1)

        const merge_info = molecules_container.merge_molecules(coordMolNo_1, ligandMolNo.toString())
        expect(merge_info.second.size()).toBe(1)
        const merge_chain_id = merge_info.second.get(0).chain_id

        molecules_container.write_coordinates(coordMolNo_1,"temp.cif")
        const st = cootModule.read_structure_file("temp.cif",cootModule.CoorFormat.Mmcif)

        cootModule.gemmi_setup_entities(st)
        cootModule.gemmi_add_entity_types(st, true)
        const model = st.first_model()
        const chains = model.chains

        for(let ich=0;ich<chains.size();ich++){
            const chain = chains.get(ich)
            if(chain.name===merge_chain_id){
                const ligands = chain.get_ligands_const()
                expect(ligands.length()).toBe(1)
                cleanUpVariables.push(ligands)
            }
            cleanUpVariables.push(chain)
        }

        cleanUpVariables.push(merge_info, st, model, chains)
    })

    test("merge ligand.restraints dict and gemmi parse -pdb", () => {

        const coordMolNo_1 = molecules_container.read_pdb('./5a3h.pdb')
        expect(coordMolNo_1).toBe(0)

        const result_import_dict = molecules_container.import_cif_dictionary('./MOI.restraints.cif', -999999)
        expect(result_import_dict).toBe(1)

        const ligandMolNo = molecules_container.get_monomer_and_position_at(
            'MOI', -999999, 0, 0, 0
        )
        expect(ligandMolNo).toBe(1)

        const merge_info = molecules_container.merge_molecules(coordMolNo_1, ligandMolNo.toString())
        expect(merge_info.second.size()).toBe(1)
        const merge_chain_id = merge_info.second.get(0).chain_id

        molecules_container.write_coordinates(coordMolNo_1,"temp.cif")
        const st = cootModule.read_structure_file("temp.cif",cootModule.CoorFormat.Mmcif)

        cootModule.gemmi_setup_entities(st)
        cootModule.gemmi_add_entity_types(st, true)

        const model = st.first_model()
        const chains = model.chains

        for(let ich=0;ich<chains.size();ich++){
            const chain = chains.get(ich)
            if(chain.name===merge_chain_id){
                const ligands = chain.get_ligands_const()
                expect(ligands.length()).toBe(1)
                cleanUpVariables.push(ligands)
            }
            cleanUpVariables.push(chain)
        }

        cleanUpVariables.push(merge_info, st, model, chains)
    })

    test("merge ligand.restraints dict and gemmi parse -mmcif", () => {

        const coordMolNo_1 = molecules_container.read_pdb('./5a3h.mmcif')
        expect(coordMolNo_1).toBe(0)

        const result_import_dict = molecules_container.import_cif_dictionary('./MOI.restraints.cif', -999999)
        expect(result_import_dict).toBe(1)

        const ligandMolNo = molecules_container.get_monomer_and_position_at(
            'MOI', -999999, 0, 0, 0
        )
        expect(ligandMolNo).toBe(1)

        const merge_info = molecules_container.merge_molecules(coordMolNo_1, ligandMolNo.toString())
        expect(merge_info.second.size()).toBe(1)
        const merge_chain_id = merge_info.second.get(0).chain_id

        molecules_container.write_coordinates(coordMolNo_1,"temp.cif")
        const st = cootModule.read_structure_file("temp.cif",cootModule.CoorFormat.Mmcif)

        cootModule.gemmi_setup_entities(st)
        cootModule.gemmi_add_entity_types(st, true)
        const model = st.first_model()
        const chains = model.chains

        for(let ich=0;ich<chains.size();ich++){
            const chain = chains.get(ich)
            if(chain.name===merge_chain_id){
                const ligands = chain.get_ligands_const()
                expect(ligands.length()).toBe(1)
                cleanUpVariables.push(ligands)
            }
            cleanUpVariables.push(chain)
        }


        cleanUpVariables.push(merge_info, st, model, chains)
    })

    test("merge ligand and gemmi parse cross-format 1", () => {

        const coordMolNo_1 = molecules_container.read_pdb('./5a3h.pdb')
        expect(coordMolNo_1).toBe(0)

        const old_mmcifString = molecules_container.get_molecule_atoms(coordMolNo_1, 'mmcif')
        const old_st = cootModule.read_structure_from_string(old_mmcifString, 'test-molecule')
        cootModule.gemmi_setup_entities(old_st)
        cootModule.gemmi_add_entity_types(old_st, true)
        const old_model = old_st.first_model()
        const old_chains = old_model.chains

        const result_import_dict = molecules_container.import_cif_dictionary('./LZA.cif', -999999)
        expect(result_import_dict).toBe(1)

        const ligandMolNo = molecules_container.get_monomer_and_position_at(
            'LZA', -999999, 0, 0, 0
        )
        expect(ligandMolNo).toBe(1)

        const merge_info = molecules_container.merge_molecules(coordMolNo_1, ligandMolNo.toString())
        expect(merge_info.second.size()).toBe(1)
        const merge_chain_id = merge_info.second.get(0).chain_id

        molecules_container.write_coordinates(coordMolNo_1,"temp.cif")
        const st = cootModule.read_structure_file("temp.cif",cootModule.CoorFormat.Mmcif)

        cootModule.gemmi_setup_entities(st)
        cootModule.gemmi_add_entity_types(st, true)

        const model = st.first_model()
        const chains = model.chains

        for(let ich=0;ich<chains.size();ich++){
            const chain = chains.get(ich)
            if(chain.name===merge_chain_id){
                const ligands = chain.get_ligands_const()
                expect(ligands.length()).toBe(1)
                cleanUpVariables.push(ligands)
            }
            cleanUpVariables.push(chain)
        }


        cleanUpVariables.push(merge_info, old_chains, old_model, old_st, st, model, chains)
    })

    test("merge ligand and gemmi parse cross-format 2", () => {

        const coordMolNo_1 = molecules_container.read_pdb('./5a3h.mmcif')
        expect(coordMolNo_1).toBe(0)

        const old_mmcifString = molecules_container.get_molecule_atoms(coordMolNo_1, 'pdb')
        const old_st = cootModule.read_structure_from_string(old_mmcifString, 'test-molecule')
        cootModule.gemmi_setup_entities(old_st)
        cootModule.gemmi_add_entity_types(old_st, true)
        const old_model = old_st.first_model()
        const old_chains = old_model.chains

        const result_import_dict = molecules_container.import_cif_dictionary('./LZA.cif', -999999)
        expect(result_import_dict).toBe(1)

        const ligandMolNo = molecules_container.get_monomer_and_position_at(
            'LZA', -999999, 0, 0, 0
        )
        expect(ligandMolNo).toBe(1)

        const merge_info = molecules_container.merge_molecules(coordMolNo_1, ligandMolNo.toString())
        expect(merge_info.second.size()).toBe(1)
        const merge_chain_id = merge_info.second.get(0).chain_id

        molecules_container.write_coordinates(coordMolNo_1,"temp.cif")
        const st = cootModule.read_structure_file("temp.cif",cootModule.CoorFormat.Mmcif)

        cootModule.gemmi_setup_entities(st)
        cootModule.gemmi_add_entity_types(st, true)
        const model = st.first_model()
        const chains = model.chains

        for(let ich=0;ich<chains.size();ich++){
            const chain = chains.get(ich)
            if(chain.name===merge_chain_id){
                const ligands = chain.get_ligands_const()
                expect(ligands.length()).toBe(1)
                cleanUpVariables.push(ligands)
            }
            cleanUpVariables.push(chain)
        }

        cleanUpVariables.push(merge_info, old_chains, old_model, old_st, st, model, chains)
    })

    test.skip('test_the_threading --pool false', () => {
        const mapMolNo = molecules_container.read_mtz('./5a3h_sigmaa.mtz', 'FWT', 'PHWT', "", false, false)
        expect(mapMolNo).toBe(0)

        molecules_container.set_map_is_contoured_with_thread_pool(false)
        const maxThreads = 8
        molecules_container.set_max_number_of_threads_in_thread_pool(maxThreads)
        for (let nThreads = 1; nThreads < 9; nThreads++) {
            for (let nIteration = 0; nIteration < 6; nIteration++) {
                const t = molecules_container.test_the_threading(nThreads, mapMolNo)
                console.log(`RESULT: ${nIteration} ${nThreads} ${t} 0 ${maxThreads}`)
            }
        }
    })

    test.skip('test_the_threading --pool true', () => {
        const mapMolNo = molecules_container.read_mtz('./5a3h_sigmaa.mtz', 'FWT', 'PHWT', "", false, false)
        expect(mapMolNo).toBe(0)

        molecules_container.set_map_is_contoured_with_thread_pool(true)
        for (let nThreads = 1; nThreads < 9; nThreads++) {
            for (let nIteration = 0; nIteration < 6; nIteration++) {
                const t = molecules_container.test_the_threading(nThreads, mapMolNo)
                console.log(`RESULT: ${nIteration} ${nThreads} ${t} 1 0`)
            }
        }
    })

    test.skip("find ligand (long ligand name)", () => {
        const coordMolNo = molecules_container.read_pdb('./1cxq.cif')
        const mapMolNo = molecules_container.read_mtz('./1cxq_phases.mtz', 'FWT', 'PHWT', "", false, false)
        expect(coordMolNo).toBe(0)
        expect(mapMolNo).toBe(1)

        // Delete the original ligand
        const result_cid = molecules_container.delete_using_cid(coordMolNo, "/1/A/300/*", "LITERAL")

        // Import ligand with long name
        const result_import_dict = molecules_container.import_cif_dictionary('./7ZTVU.cif', -999999)
        expect(result_import_dict).toBe(1)

        const ligandMolNo = molecules_container.get_monomer_and_position_at(
            '7ZTVU', -999999, 0, 0, 0
        )
        expect(ligandMolNo).toBe(2)

        // Find and merge the ligand
        const fit_ligand_result = molecules_container.fit_ligand(
            coordMolNo, mapMolNo, ligandMolNo, 1., false, 10, 2
        )
        expect(fit_ligand_result.size()).toBeGreaterThan(0)
        const first_fitted_ligand_imol = fit_ligand_result.get(0).imol
        const mergeMols = first_fitted_ligand_imol.toString()
        molecules_container.merge_molecules(coordMolNo, mergeMols)

        // Now parse the result with GEMMI
        const mmcif_string = molecules_container.molecule_to_mmCIF_string(coordMolNo)
        const gemmi_structure = cootModule.read_structure_from_string(mmcif_string, '1cxq')
        cootModule.gemmi_setup_entities(gemmi_structure)
        cootModule.gemmi_add_entity_types(gemmi_structure, true)

        const model = gemmi_structure.first_model()
        const chains = model.chains

        const chain = chains.get(0)
        expect(chain.name).toBe('A')

        const ligands = chain.get_ligands_const()
        expect(ligands.size()).toBe(3) // ---> HERE IT FAILS. There were already 2 ligands in this chain so I'm looking for 3

        const ligand = ligands.at(2)
        expect(ligand.name).toBe('7ZTVU')

        cleanUpVariables.push(fit_ligand_result, model, chain, ligands, gemmi_structure)

    })

    test.skip("merge ligand (long ligand name)", () => {
        const coordMolNo = molecules_container.read_pdb('./1cxq.cif')
        const mapMolNo = molecules_container.read_mtz('./1cxq_phases.mtz', 'FWT', 'PHWT', "", false, false)
        expect(coordMolNo).toBe(0)
        expect(mapMolNo).toBe(1)

        // Delete the original ligand
        const result_cid = molecules_container.delete_using_cid(coordMolNo, "/1/A/300/*", "LITERAL")

        // Import ligand with long name
        const result_import_dict = molecules_container.import_cif_dictionary('./7ZTVU.cif', -999999)
        expect(result_import_dict).toBe(1)

        const ligandMolNo = molecules_container.get_monomer_and_position_at(
            '7ZTVU', -999999, 0, 0, 0
        )
        expect(ligandMolNo).toBe(2)

        // Merge the ligand (WITHOUT USING FIND LIGAND)
        const mergeMols = ligandMolNo.toString()
        molecules_container.merge_molecules(coordMolNo, mergeMols)

        // Now parse the result with GEMMI
        const mmcif_string = molecules_container.molecule_to_mmCIF_string(coordMolNo)
        const gemmi_structure = cootModule.read_structure_from_string(mmcif_string, '1cxq')
        cootModule.gemmi_setup_entities(gemmi_structure)
        cootModule.gemmi_add_entity_types(gemmi_structure, true)

        const model = gemmi_structure.first_model()
        const chains = model.chains

        // Unlike in previous test, the ligand gets added to chain B instead of A
        const chain = chains.get(1)
        expect(chain.name).toBe('B')

        const ligands = chain.get_ligands_const()
        expect(ligands.size()).toBe(1)

        const ligand = ligands.at(0)
        expect(ligand.name).toBe('7ZTVU')

        cleanUpVariables.push(model, chain, ligands, gemmi_structure)

    })

    test.skip("refine & merge ligand (long ligand name)", () => {
        const coordMolNo = molecules_container.read_pdb('./1cxq.cif')
        const mapMolNo = molecules_container.read_mtz('./1cxq_phases.mtz', 'FWT', 'PHWT', "", false, false)
        expect(coordMolNo).toBe(0)
        expect(mapMolNo).toBe(1)

        // Delete the original ligand
        const result_cid = molecules_container.delete_using_cid(coordMolNo, "/1/A/300/*", "LITERAL")

        // Import ligand with long name
        const result_import_dict = molecules_container.import_cif_dictionary('./7ZTVU.cif', -999999)
        expect(result_import_dict).toBe(1)

        const ligandMolNo = molecules_container.get_monomer_and_position_at(
            '7ZTVU', -999999, 0, 0, 0
        )
        expect(ligandMolNo).toBe(2)

        // Now refine the ligand
        molecules_container.refine_residues_using_atom_cid(ligandMolNo, "//", "LITERAL", 4000)

        // Merge the ligand (WITHOUT USING FIND LIGAND)
        const mergeMols = ligandMolNo.toString()
        molecules_container.merge_molecules(coordMolNo, mergeMols)

        // Now parse the result with GEMMI
        const mmcif_string = molecules_container.molecule_to_mmCIF_string(coordMolNo)
        const gemmi_structure = cootModule.read_structure_from_string(mmcif_string, '1cxq')
        cootModule.gemmi_setup_entities(gemmi_structure)
        cootModule.gemmi_add_entity_types(gemmi_structure, true)

        const model = gemmi_structure.first_model()
        const chains = model.chains

        // Unlike in previous test, the ligand gets added to chain B instead of A
        const chain = chains.get(1)
        expect(chain.name).toBe('B')

        const ligands = chain.get_ligands_const()
        expect(ligands.size()).toBe(1)

        const ligand = ligands.at(0)
        expect(ligand.name).toBe('7ZTVU')

        cleanUpVariables.push(model, chain, ligands, gemmi_structure)

    })

    test("updating maps", () => {
        const coordMolNo = molecules_container.read_pdb('./5a3h.pdb')
        const mapMolNo = molecules_container.read_mtz('./5a3h_sigmaa.mtz', 'FWT', 'PHWT', 'FOM', false, false)
        const diffMapMolNo = molecules_container.read_mtz('./5a3h_sigmaa.mtz', 'DELFWT', 'PHDELWT', 'FOM', false, true)
        expect(coordMolNo).toBe(0)
        expect(mapMolNo).toBe(1)
        expect(diffMapMolNo).toBe(2)

        molecules_container.associate_data_mtz_file_with_map(mapMolNo, './5a3h_sigmaa.mtz', 'FP', 'SIGFP', 'FREE')
        molecules_container.connect_updating_maps(coordMolNo, mapMolNo, mapMolNo, diffMapMolNo)
        molecules_container.sfcalc_genmaps_using_bulk_solvent(coordMolNo, mapMolNo, diffMapMolNo, mapMolNo)

        const scores_1 = molecules_container.get_r_factor_stats()
        const map_mesh_1 = molecules_container.get_map_contours_mesh(mapMolNo, 0, 0, 0, 13, 0.48)
        expect(scores_1.r_factor).toBeCloseTo(0.103, 2)
        expect(scores_1.free_r_factor).toBeCloseTo(0.155, 2)
        expect(scores_1.rail_points_total).toBe(0)
        expect(scores_1.rail_points_new).toBe(0)

        molecules_container.delete_using_cid(coordMolNo, "/1/A/300/*", "LITERAL")
        const map_mesh_2 = molecules_container.get_map_contours_mesh(mapMolNo, 0, 0, 0, 13, 0.48)
        const scores_2 = molecules_container.get_r_factor_stats()
        expect(scores_2.r_factor).toBeCloseTo(0.108, 2)
        expect(scores_2.free_r_factor).toBeCloseTo(0.158, 2)
        expect(scores_2.rail_points_total).toBe(-299)
        expect(scores_2.rail_points_new).toBe(-299)

        expect(map_mesh_1.vertices.size()).not.toBe(map_mesh_2.vertices.size())
        cleanUpVariables.push(map_mesh_1, map_mesh_2)
    })

    test.skip("get_diff_diff_map_peaks", () => {
        const coordMolNo = molecules_container.read_pdb('./5a3h.pdb')
        const mapMolNo = molecules_container.read_mtz('./5a3h_sigmaa.mtz', 'FWT', 'PHWT', 'FOM', false, false)
        const diffMapMolNo = molecules_container.read_mtz('./5a3h_sigmaa.mtz', 'DELFWT', 'PHDELWT', 'FOM', false, true)

        molecules_container.associate_data_mtz_file_with_map(mapMolNo, './5a3h_sigmaa.mtz', 'FP', 'SIGFP', 'FREE')
        molecules_container.connect_updating_maps(coordMolNo, mapMolNo, mapMolNo, diffMapMolNo)
        const result = molecules_container.sfcalc_genmaps_using_bulk_solvent(coordMolNo, mapMolNo, diffMapMolNo, mapMolNo)
        expect(result.r_factor).not.toBe(-1)

        molecules_container.get_r_factor_stats()
        molecules_container.get_map_contours_mesh(mapMolNo, 77.501, 45.049, 22.663, 13, 0.48)

        molecules_container.delete_using_cid(coordMolNo, "/1/A/300/*", "LITERAL")
        molecules_container.get_map_contours_mesh(mapMolNo, 77.501, 45.049, 22.663, 13, 0.48)
        molecules_container.get_r_factor_stats()

        const diff_diff_map_peaks = molecules_container.get_diff_diff_map_peaks(diffMapMolNo, 77.501, 45.049, 22.663)
        expect(diff_diff_map_peaks.size()).toBeGreaterThan(0)
    })

    test("export_model_molecule_as_gltf", () => {
        const coordMolNo = molecules_container.read_pdb('./5a3h.pdb')

        const fileName = 'molecule-test.glb'
        molecules_container.export_model_molecule_as_gltf(coordMolNo, '//', 'COLOUR-BY-CHAIN-AND-DICTIONARY', false, 0.1, 1, 1, false, false, fileName)
        const fileContents = cootModule.FS.readFile(fileName, { encoding: 'binary' })
        cootModule.FS.unlink(fileName)
        expect(fileContents.byteLength).toBeGreaterThan(1000000)
    })

    test("export_map_molecule_as_gltf", () => {
        const mapMolNo = molecules_container.read_mtz('./5a3h_sigmaa.mtz', 'FWT', 'PHWT', 'FOM', false, false)

        const fileName = 'map-test.glb'
        molecules_container.export_map_molecule_as_gltf(mapMolNo, 0, 0, 0, 13, 0.48, fileName)
        const fileContents = cootModule.FS.readFile(fileName, { encoding: 'binary' })
        cootModule.FS.unlink(fileName)
        expect(fileContents.byteLength).toBeGreaterThan(1000000)
    })

    test("getSecondaryStructure", () => {
        const coordMolNo = molecules_container.read_pdb('./5a3h.pdb')

        const ss2_vector = molecules_container.GetSecondaryStructure(coordMolNo, 1)
        expect(ss2_vector.size()).toBe(650)
        expect(ss2_vector.get(5).int_user_data).toBe(6)
        cleanUpVariables.push(ss2_vector)
    })

    test("get molecule diameter", () => {
        const coordMolNo = molecules_container.read_pdb('./5a3h.pdb')
        const diameter = molecules_container.get_molecule_diameter(coordMolNo)
        expect(diameter).toBeLessThanOrEqual(50)
        expect(diameter).toBeGreaterThanOrEqual(30)
    })

    test("non-drawn bonds and selection mesh", () => {
        const coordMolNo = molecules_container.read_pdb('./5a3h.pdb')

        const instanceMesh_1 = molecules_container.get_bonds_mesh_for_selection_instanced(
            coordMolNo, '//A/10-20', 'COLOUR-BY-CHAIN-AND-DICTIONARY', false, 0.1, 1, false, false, false, false, 1
        )

        molecules_container.add_to_non_drawn_bonds(coordMolNo, '//A/12-15')

        const instanceMesh_2 = molecules_container.get_bonds_mesh_for_selection_instanced(
            coordMolNo, '//A/10-20', 'COLOUR-BY-CHAIN-AND-DICTIONARY', false, 0.1, 1, false, false, false, false, 1
        )

        expect(
            instanceMesh_2.geom.get(1).instancing_data_B.size()
        ).not.toBe(
            instanceMesh_1.geom.get(1).instancing_data_B.size()
        )

        cleanUpVariables.push(instanceMesh_1, instanceMesh_2)
    })

    test("colour rules and bond mesh", () => {
        const coordMolNo = molecules_container.read_pdb('./5a3h.pdb')

        const instanceMesh_1 = molecules_container.get_bonds_mesh_instanced(
            coordMolNo, 'COLOUR-BY-CHAIN-AND-DICTIONARY', false, 0.1, 1, false, false, false, false, 1
        )

        const geom_1 = instanceMesh_1.geom
        const geomSize_1 = geom_1.size()
        let colours_1 = []
        for (let i = 0; i < geomSize_1; i++) {
            const inst = geom_1.get(i);
            const As = inst.instancing_data_A;
            const Asize = As.size();

            for (let j = 0; j < Asize; j++) {
                const inst_data = As.get(j)
                const instDataColour = inst_data.colour
                colours_1.push(instDataColour[0])
                colours_1.push(instDataColour[1])
                colours_1.push(instDataColour[2])
                colours_1.push(instDataColour[3])
            }
            As.delete()
        }

        let colourMap = new cootModule.MapIntFloat4()
        let indexedResiduesVec = new cootModule.VectorStringUInt_pair()

        const colours = [
            { cid: "//A/12-15", rgba: [1, 0, 0, 1] }
        ]
        colours.forEach((colour, index) => {
            colourMap.set(index + 51, colour.rgba)
            const i = { first: colour.cid, second: index + 51 }
            indexedResiduesVec.push_back(i)
        })

        molecules_container.set_user_defined_bond_colours(coordMolNo, colourMap)
        molecules_container.set_user_defined_atom_colour_by_selection(coordMolNo, indexedResiduesVec, false)

        const instanceMesh_2 = molecules_container.get_bonds_mesh_instanced(
            coordMolNo, 'COLOUR-BY-CHAIN-AND-DICTIONARY', false, 0.1, 1, false, false, false, false, 1
        )

        const geom_2 = instanceMesh_2.geom
        const geomSize_2 = geom_2.size()
        let colours_2 = []
        for (let i = 0; i < geomSize_2; i++) {
            const inst = geom_2.get(i);
            const As = inst.instancing_data_A;
            const Asize = As.size();

            for (let j = 0; j < Asize; j++) {
                const inst_data = As.get(j)
                const instDataColour = inst_data.colour
                colours_2.push(instDataColour[0])
                colours_2.push(instDataColour[1])
                colours_2.push(instDataColour[2])
                colours_2.push(instDataColour[3])
            }
            As.delete()
        }

        expect(colours_2).not.toEqual(colours_1)

        cleanUpVariables.push(instanceMesh_1, instanceMesh_2, indexedResiduesVec, colourMap, geom_2, geom_1)
    })


    test("colour rules and multi CID selection mesh --first", () => {
        const coordMolNo = molecules_container.read_pdb('./5a3h.pdb')

        const instanceMesh_1 = molecules_container.get_bonds_mesh_for_selection_instanced(
            coordMolNo, '//A/10-20||//A/25-30', 'COLOUR-BY-CHAIN-AND-DICTIONARY', false, 0.1, 1, false, false, false, false, 1
        )

        const geom_1 = instanceMesh_1.geom
        const geomSize_1 = geom_1.size()
        let colours_1 = []
        for (let i = 0; i < geomSize_1; i++) {
            const inst = geom_1.get(i);
            const As = inst.instancing_data_A;
            const Asize = As.size();

            for (let j = 0; j < Asize; j++) {
                const inst_data = As.get(j)
                const instDataColour = inst_data.colour
                colours_1.push(instDataColour[0])
                colours_1.push(instDataColour[1])
                colours_1.push(instDataColour[2])
                colours_1.push(instDataColour[3])
            }
            As.delete()
        }

        let colourMap = new cootModule.MapIntFloat4()
        let indexedResiduesVec = new cootModule.VectorStringUInt_pair()

        const colours = [
            { cid: "//A/12-15", rgba: [1, 0, 0, 1] }
        ]
        colours.forEach((colour, index) => {
            colourMap.set(index + 51, colour.rgba)
            const i = { first: colour.cid, second: index + 51 }
            indexedResiduesVec.push_back(i)
        })

        molecules_container.set_user_defined_bond_colours(coordMolNo, colourMap)
        molecules_container.set_user_defined_atom_colour_by_selection(coordMolNo, indexedResiduesVec, false)

        const instanceMesh_2 = molecules_container.get_bonds_mesh_for_selection_instanced(
            coordMolNo, '//A/10-20||//A/25-30', 'COLOUR-BY-CHAIN-AND-DICTIONARY', false, 0.1, 1, false, false, false, false, 1
        )

        const geom_2 = instanceMesh_2.geom
        const geomSize_2 = geom_2.size()
        let colours_2 = []
        for (let i = 0; i < geomSize_2; i++) {
            const inst = geom_2.get(i);
            const As = inst.instancing_data_A;
            const Asize = As.size();

            for (let j = 0; j < Asize; j++) {
                const inst_data = As.get(j)
                const instDataColour = inst_data.colour
                colours_2.push(instDataColour[0])
                colours_2.push(instDataColour[1])
                colours_2.push(instDataColour[2])
                colours_2.push(instDataColour[3])
            }
            As.delete()
        }

        expect(colours_2).not.toEqual(colours_1)

        cleanUpVariables.push(instanceMesh_1, instanceMesh_2, indexedResiduesVec, colourMap, geom_2, geom_1)
    })

    test("colour rules and multi CID selection mesh --second", () => {
        const coordMolNo = molecules_container.read_pdb('./5a3h.pdb')

        const instanceMesh_1 = molecules_container.get_bonds_mesh_for_selection_instanced(
            coordMolNo, '//A/10-20||//A/25-30', 'COLOUR-BY-CHAIN-AND-DICTIONARY', false, 0.1, 1, false, false, false, false, 1
        )

        const geom_1 = instanceMesh_1.geom
        const geomSize_1 = geom_1.size()
        let colours_1 = []
        for (let i = 0; i < geomSize_1; i++) {
            const inst = geom_1.get(i);
            const As = inst.instancing_data_A;
            const Asize = As.size();

            for (let j = 0; j < Asize; j++) {
                const inst_data = As.get(j)
                const instDataColour = inst_data.colour
                colours_1.push(instDataColour[0])
                colours_1.push(instDataColour[1])
                colours_1.push(instDataColour[2])
                colours_1.push(instDataColour[3])
            }
            As.delete()
        }

        let colourMap = new cootModule.MapIntFloat4()
        let indexedResiduesVec = new cootModule.VectorStringUInt_pair()

        const colours = [
            { cid: "//A/26-29", rgba: [1, 0, 0, 1] }
        ]
        colours.forEach((colour, index) => {
            colourMap.set(index + 51, colour.rgba)
            const i = { first: colour.cid, second: index + 51 }
            indexedResiduesVec.push_back(i)
        })

        molecules_container.set_user_defined_bond_colours(coordMolNo, colourMap)
        molecules_container.set_user_defined_atom_colour_by_selection(coordMolNo, indexedResiduesVec, false)

        const instanceMesh_2 = molecules_container.get_bonds_mesh_for_selection_instanced(
            coordMolNo, '//A/10-20||//A/25-30', 'COLOUR-BY-CHAIN-AND-DICTIONARY', false, 0.1, 1, false, false, false, false, 1
        )

        const geom_2 = instanceMesh_2.geom
        const geomSize_2 = geom_2.size()
        let colours_2 = []
        for (let i = 0; i < geomSize_2; i++) {
            const inst = geom_2.get(i);
            const As = inst.instancing_data_A;
            const Asize = As.size();

            for (let j = 0; j < Asize; j++) {
                const inst_data = As.get(j)
                const instDataColour = inst_data.colour
                colours_2.push(instDataColour[0])
                colours_2.push(instDataColour[1])
                colours_2.push(instDataColour[2])
                colours_2.push(instDataColour[3])
            }
            As.delete()
        }

        expect(colours_2).not.toEqual(colours_1)

        cleanUpVariables.push(instanceMesh_1, instanceMesh_2, indexedResiduesVec, colourMap, geom_2, geom_1)
    })

    test("colour rules and multi CID selection mesh --third", () => {
        const coordMolNo = molecules_container.read_pdb('./5a3h.pdb')

        const instanceMesh_1 = molecules_container.get_bonds_mesh_for_selection_instanced(
            coordMolNo, '//A/10-20||//A/25-30', 'COLOUR-BY-CHAIN-AND-DICTIONARY', false, 0.1, 1, false, false, false, false, 1
        )

        const geom_1 = instanceMesh_1.geom
        const geomSize_1 = geom_1.size()
        let colours_1 = []
        for (let i = 0; i < geomSize_1; i++) {
            const inst = geom_1.get(i);
            const As = inst.instancing_data_A;
            const Asize = As.size();

            for (let j = 0; j < Asize; j++) {
                const inst_data = As.get(j)
                const instDataColour = inst_data.colour
                colours_1.push(instDataColour[0])
                colours_1.push(instDataColour[1])
                colours_1.push(instDataColour[2])
                colours_1.push(instDataColour[3])
            }
            As.delete()
        }

        let colourMap = new cootModule.MapIntFloat4()
        let indexedResiduesVec = new cootModule.VectorStringUInt_pair()

        const colours = [
            { cid: "//A", rgba: [1, 0, 0, 1] }
        ]
        colours.forEach((colour, index) => {
            colourMap.set(index + 51, colour.rgba)
            const i = { first: colour.cid, second: index + 51 }
            indexedResiduesVec.push_back(i)
        })

        molecules_container.set_user_defined_bond_colours(coordMolNo, colourMap)
        molecules_container.set_user_defined_atom_colour_by_selection(coordMolNo, indexedResiduesVec, false)

        const instanceMesh_2 = molecules_container.get_bonds_mesh_for_selection_instanced(
            coordMolNo, '//A/10-20||//A/25-30', 'COLOUR-BY-CHAIN-AND-DICTIONARY', false, 0.1, 1, false, false, false, false, 1
        )

        const geom_2 = instanceMesh_2.geom
        const geomSize_2 = geom_2.size()
        let colours_2 = []
        for (let i = 0; i < geomSize_2; i++) {
            const inst = geom_2.get(i);
            const As = inst.instancing_data_A;
            const Asize = As.size();

            for (let j = 0; j < Asize; j++) {
                const inst_data = As.get(j)
                const instDataColour = inst_data.colour
                colours_2.push(instDataColour[0])
                colours_2.push(instDataColour[1])
                colours_2.push(instDataColour[2])
                colours_2.push(instDataColour[3])
            }
            As.delete()
        }

        expect(colours_2).not.toEqual(colours_1)

        cleanUpVariables.push(instanceMesh_1, instanceMesh_2, indexedResiduesVec, colourMap, geom_2, geom_1)
    })

    test("non-drawn bonds and multi CID selection mesh --first", () => {
        const coordMolNo = molecules_container.read_pdb('./5a3h.pdb')

        const instanceMesh_1 = molecules_container.get_bonds_mesh_for_selection_instanced(
            coordMolNo, '//A/10-20||//A/25-30', 'COLOUR-BY-CHAIN-AND-DICTIONARY', false, 0.1, 1, false, false, false, false, 1
        )

        molecules_container.add_to_non_drawn_bonds(coordMolNo, '//A/12-15')

        const instanceMesh_2 = molecules_container.get_bonds_mesh_for_selection_instanced(
            coordMolNo, '//A/10-20||//A/25-30', 'COLOUR-BY-CHAIN-AND-DICTIONARY', false, 0.1, 1, false, false, false, false, 1
        )

        expect(
            instanceMesh_2.geom.get(1).instancing_data_B.size()
        ).not.toBe(
            instanceMesh_1.geom.get(1).instancing_data_B.size()
        )

        cleanUpVariables.push(instanceMesh_1, instanceMesh_2)
    })

    test("non-drawn bonds and multi CID selection mesh --second", () => {
        const coordMolNo = molecules_container.read_pdb('./5a3h.pdb')

        const instanceMesh_1 = molecules_container.get_bonds_mesh_for_selection_instanced(
            coordMolNo, '//A/10-20||//A/25-30', 'COLOUR-BY-CHAIN-AND-DICTIONARY', false, 0.1, 1, false, false, false, false, 1
        )

        molecules_container.add_to_non_drawn_bonds(coordMolNo, '//A/26-27')

        const instanceMesh_2 = molecules_container.get_bonds_mesh_for_selection_instanced(
            coordMolNo, '//A/10-20||//A/25-30', 'COLOUR-BY-CHAIN-AND-DICTIONARY', false, 0.1, 1, false, false, false, false, 1
        )

        expect(
            instanceMesh_2.geom.get(1).instancing_data_B.size()
        ).not.toBe(
            instanceMesh_1.geom.get(1).instancing_data_B.size()
        )

        expect(
            instanceMesh_2.geom.get(0).instancing_data_A.size()
        ).not.toBe(
            instanceMesh_1.geom.get(0).instancing_data_A.size()
        )

        cleanUpVariables.push(instanceMesh_1, instanceMesh_2)
    })

    test("non-drawn bonds and bonds mesh", () => {
        const coordMolNo = molecules_container.read_pdb('./5a3h.pdb')

        const instanceMesh_1 = molecules_container.get_bonds_mesh_instanced(
            coordMolNo, 'COLOUR-BY-CHAIN-AND-DICTIONARY', false, 0.1, 1, false, false, false, false, 1
        )

        molecules_container.add_to_non_drawn_bonds(coordMolNo, '//A/12-15')

        const instanceMesh_2 = molecules_container.get_bonds_mesh_instanced(
            coordMolNo, 'COLOUR-BY-CHAIN-AND-DICTIONARY', false, 0.1, 1, false, false, false, false, 1
        )

        expect(
            instanceMesh_2.geom.get(1).instancing_data_B.size()
        ).not.toBe(
            instanceMesh_1.geom.get(1).instancing_data_B.size()
        )

        cleanUpVariables.push(instanceMesh_1, instanceMesh_2)
    })

    test("change chain ID -- whole chain", () => {
        const coordMolNo = molecules_container.read_pdb('./5a3h.pdb')

        let original_chains = []
        const original_chains_vec = molecules_container.get_chains_in_model(coordMolNo)
        const original_chains_vec_size = original_chains_vec.size()
        for (let i = 0; i < original_chains_vec_size; i++) {
            const chain_name = original_chains_vec.get(i)
            original_chains.push(chain_name)
        }

        molecules_container.change_chain_id(coordMolNo, 'A', 'X', false, 0, 0)

        let new_chains = []
        const new_chains_vec = molecules_container.get_chains_in_model(coordMolNo)
        const new_chains_vec_size = new_chains_vec.size()
        for (let i = 0; i < new_chains_vec_size; i++) {
            const chain_name = new_chains_vec.get(i)
            new_chains.push(chain_name)
        }

        expect(new_chains).not.toEqual(original_chains)
        expect(original_chains.includes('X')).toBeFalsy()
        expect(new_chains.includes('A')).toBeFalsy()
        expect(new_chains.includes('X')).toBeTruthy()

        cleanUpVariables.push(original_chains_vec, new_chains_vec)
    })

    test("change chain ID -- residue range", () => {
        const coordMolNo = molecules_container.read_pdb('./5a3h.pdb')

        let original_chains = []
        const original_chains_vec = molecules_container.get_chains_in_model(coordMolNo)
        const original_chains_vec_size = original_chains_vec.size()
        for (let i = 0; i < original_chains_vec_size; i++) {
            const chain_name = original_chains_vec.get(i)
            original_chains.push(chain_name)
        }

        molecules_container.change_chain_id(coordMolNo, 'A', 'X', true, 10, 20)

        let new_chains = []
        const new_chains_vec = molecules_container.get_chains_in_model(coordMolNo)
        const new_chains_vec_size = new_chains_vec.size()
        for (let i = 0; i < new_chains_vec_size; i++) {
            const chain_name = new_chains_vec.get(i)
            new_chains.push(chain_name)
        }

        expect(new_chains).not.toEqual(original_chains)
        expect(original_chains.includes('X')).toBeFalsy()
        expect(new_chains.includes('X')).toBeTruthy()

        const original_chain_res_names = []
        for (let idx = 10; idx < 21; idx++) {
            const resName = molecules_container.get_residue_name(coordMolNo, 'A', idx, '')
            original_chain_res_names.push(resName)
        }

        const new_chain_res_names = []
        for (let idx = 10; idx < 21; idx++) {
            const resName = molecules_container.get_residue_name(coordMolNo, 'X', idx, '')
            new_chain_res_names.push(resName)
        }

        expect(new_chain_res_names.every(item => item !== '')).toBeTruthy()
        expect(original_chain_res_names.every(item => item === '')).toBeTruthy()

        cleanUpVariables.push(original_chains_vec, new_chains_vec)
    })

    test("change chain ID -- colour rules", () => {
        const coordMolNo = molecules_container.read_pdb('./5a3h.pdb')

        molecules_container.delete_colour_rules(coordMolNo)

        let colourMap = new cootModule.MapIntFloat4()
        let indexedResiduesVec = new cootModule.VectorStringUInt_pair()

        const colours = [
            { cid: "//A", rgba: [1, 0, 0, 1] },
            { cid: "//B", rgba: [0, 0, 1, 1] }
        ]
        colours.forEach((colour, index) => {
            colourMap.set(index + 51, colour.rgba)
            const i = { first: colour.cid, second: index + 51 }
            indexedResiduesVec.push_back(i)
        })

        molecules_container.set_user_defined_bond_colours(coordMolNo, colourMap)
        molecules_container.set_user_defined_atom_colour_by_selection(coordMolNo, indexedResiduesVec, false)
        molecules_container.add_colour_rule(coordMolNo, '//A', '#ff0000')
        molecules_container.add_colour_rule(coordMolNo, '//B', '#0000ff')

        const instanceMesh_1 = molecules_container.get_bonds_mesh_instanced(
            coordMolNo, 'COLOUR-BY-CHAIN-AND-DICTIONARY', false, 0.1, 1, false, false, false, false, 1
        )

        let original_chains = []
        const original_chains_vec = molecules_container.get_chains_in_model(coordMolNo)
        const original_chains_vec_size = original_chains_vec.size()
        for (let i = 0; i < original_chains_vec_size; i++) {
            const chain_name = original_chains_vec.get(i)
            original_chains.push(chain_name)
        }

        molecules_container.change_chain_id(coordMolNo, 'A', 'X', false, 0, 0)

        let new_chains = []
        const new_chains_vec = molecules_container.get_chains_in_model(coordMolNo)
        const new_chains_vec_size = new_chains_vec.size()
        for (let i = 0; i < new_chains_vec_size; i++) {
            const chain_name = new_chains_vec.get(i)
            new_chains.push(chain_name)
        }

        expect(new_chains).not.toEqual(original_chains)
        expect(original_chains.includes('X')).toBeFalsy()
        expect(new_chains.includes('A')).toBeFalsy()
        expect(new_chains.includes('X')).toBeTruthy()

        molecules_container.delete_colour_rules(coordMolNo)

        let colourMap_2 = new cootModule.MapIntFloat4()
        let indexedResiduesVec_2 = new cootModule.VectorStringUInt_pair()

        const colours_2 = [
            { cid: "//A", rgba: [1, 0, 0, 1] },
            { cid: "//B", rgba: [0, 0, 1, 1] },
            { cid: "//X", rgba: [0, 1, 0, 1] }
        ]
        colours_2.forEach((colour, index) => {
            colourMap_2.set(index + 51, colour.rgba)
            const i = { first: colour.cid, second: index + 51 }
            indexedResiduesVec_2.push_back(i)
        })

        molecules_container.set_user_defined_bond_colours(coordMolNo, colourMap_2)
        molecules_container.set_user_defined_atom_colour_by_selection(coordMolNo, indexedResiduesVec_2, false)
        molecules_container.add_colour_rule(coordMolNo, '//A', '#ff0000')
        molecules_container.add_colour_rule(coordMolNo, '//B', '#0000ff')
        molecules_container.add_colour_rule(coordMolNo, '//X', '#0000ff')

        const instanceMesh_2 = molecules_container.get_bonds_mesh_instanced(
            coordMolNo, 'COLOUR-BY-CHAIN-AND-DICTIONARY', false, 0.1, 1, false, false, false, false, 1
        )

        expect(
            instanceMesh_2.geom.get(1).instancing_data_B.size()
        ).toBe(
            instanceMesh_1.geom.get(1).instancing_data_B.size()
        )

        cleanUpVariables.push(original_chains_vec, new_chains_vec, instanceMesh_1, instanceMesh_2, colourMap_2, colourMap, indexedResiduesVec)
    })

    test.skip("shift_field_b_factor_refinement", () => {
        const coordMolNo = molecules_container.read_pdb('./5a3h.pdb')
        const mapMolNo = molecules_container.read_mtz('./5a3h_sigmaa.mtz', 'FWT', 'PHWT', 'FOM', false, false)
        const diffMapMolNo = molecules_container.read_mtz('./5a3h_sigmaa.mtz', 'DELFWT', 'PHDELWT', 'FOM', false, true)
        expect(coordMolNo).toBe(0)
        expect(mapMolNo).toBe(1)
        expect(diffMapMolNo).toBe(2)

        const pdbString_1 = molecules_container.get_molecule_atoms(coordMolNo, "pdb")
        const st_1 = cootModule.read_structure_from_string(pdbString_1, 'test-molecule')
        cootModule.gemmi_setup_entities(st_1)
        cootModule.gemmi_add_entity_types(st_1, true)
        const bfactor_vec_1 = cootModule.get_structure_bfactors(st_1)
        const bfactor_vec_1_size = bfactor_vec_1.size()
        let bfactors_1 = []
        for (let i = 0; i < bfactor_vec_1_size; i++) {
            const resInfo = bfactor_vec_1.get(i)
            bfactors_1.push({ ...resInfo })
        }

        molecules_container.associate_data_mtz_file_with_map(mapMolNo, './5a3h_sigmaa.mtz', 'FP', 'SIGFP', 'FREE')
        molecules_container.connect_updating_maps(coordMolNo, mapMolNo, mapMolNo, diffMapMolNo)
        molecules_container.sfcalc_genmaps_using_bulk_solvent(coordMolNo, mapMolNo, diffMapMolNo, mapMolNo)

        const scores_1 = molecules_container.get_r_factor_stats()
        const map_mesh_1 = molecules_container.get_map_contours_mesh(mapMolNo, 0, 0, 0, 13, 0.48)
        expect(scores_1.r_factor).not.toBe(-1)

        const result = molecules_container.shift_field_b_factor_refinement(coordMolNo, mapMolNo)
        expect(result).toBeTruthy()

        const pdbString_2 = molecules_container.get_molecule_atoms(coordMolNo, "pdb")
        const st_2 = cootModule.read_structure_from_string(pdbString_2, 'test-molecule')
        cootModule.gemmi_setup_entities(st_2)
        cootModule.gemmi_add_entity_types(st_2, true)
        const bfactor_vec_2 = cootModule.get_structure_bfactors(st_2)
        const bfactor_vec_2_size = bfactor_vec_2.size()
        let bfactors_2 = []
        for (let i = 0; i < bfactor_vec_2_size; i++) {
            const resInfo = bfactor_vec_2.get(i)
            bfactors_2.push({ ...resInfo })
        }

        const map_mesh_2 = molecules_container.get_map_contours_mesh(mapMolNo, 0, 0, 0, 13, 0.48)
        const scores_2 = molecules_container.get_r_factor_stats()

        expect(scores_2.r_factor).not.toBe(-1)
        expect(scores_1).not.toEqual(scores_2)

        expect(
            bfactors_1.map(item => item.cid)
        ).toEqual(
            bfactors_2.map(item => item.cid)
        )

        expect(
            bfactors_1.map(item => item.bFactor)
        ).not.toEqual(
            bfactors_2.map(item => item.bFactor)
        )

        expect(
            bfactors_1.map(item => item.normalised_bFactor)
        ).not.toEqual(
            bfactors_2.map(item => item.normalised_bFactor)
        )

        cleanUpVariables.push(
            st_2, bfactor_vec_2, bfactor_vec_1
        )
    })

    test("multiply_residue_temperature_factors", () => {
        const coordMolNo = molecules_container.read_pdb('./5a3h.pdb')
        const mapMolNo = molecules_container.read_mtz('./5a3h_sigmaa.mtz', 'FWT', 'PHWT', 'FOM', false, false)
        const diffMapMolNo = molecules_container.read_mtz('./5a3h_sigmaa.mtz', 'DELFWT', 'PHDELWT', 'FOM', false, true)
        expect(coordMolNo).toBe(0)
        expect(mapMolNo).toBe(1)
        expect(diffMapMolNo).toBe(2)

        const pdbString_1 = molecules_container.get_molecule_atoms(coordMolNo, "pdb")
        const st_1 = cootModule.read_structure_from_string(pdbString_1, 'test-molecule')
        cootModule.gemmi_setup_entities(st_1)
        cootModule.gemmi_add_entity_types(st_1, true)
        const bfactor_vec_1 = cootModule.get_structure_bfactors(st_1)
        const bfactor_vec_1_size = bfactor_vec_1.size()
        let bfactors_1 = []
        for (let i = 0; i < bfactor_vec_1_size; i++) {
            const resInfo = bfactor_vec_1.get(i)
            bfactors_1.push({ ...resInfo })
        }

        molecules_container.associate_data_mtz_file_with_map(mapMolNo, './5a3h_sigmaa.mtz', 'FP', 'SIGFP', 'FREE')
        molecules_container.connect_updating_maps(coordMolNo, mapMolNo, mapMolNo, diffMapMolNo)
        molecules_container.sfcalc_genmaps_using_bulk_solvent(coordMolNo, mapMolNo, diffMapMolNo, mapMolNo)

        const scores_1 = molecules_container.get_r_factor_stats()
        molecules_container.get_map_contours_mesh(mapMolNo, 0, 0, 0, 13, 0.48)
        expect(scores_1.r_factor).not.toBe(-1)

        molecules_container.multiply_residue_temperature_factors(coordMolNo, '//', 2)

        const pdbString_2 = molecules_container.get_molecule_atoms(coordMolNo, "pdb")
        const st_2 = cootModule.read_structure_from_string(pdbString_2, 'test-molecule')
        cootModule.gemmi_setup_entities(st_2)
        cootModule.gemmi_add_entity_types(st_2, true)
        const bfactor_vec_2 = cootModule.get_structure_bfactors(st_2)
        const bfactor_vec_2_size = bfactor_vec_2.size()
        let bfactors_2 = []
        for (let i = 0; i < bfactor_vec_2_size; i++) {
            const resInfo = bfactor_vec_2.get(i)
            bfactors_2.push({ ...resInfo })
        }

        molecules_container.get_map_contours_mesh(mapMolNo, 0, 0, 0, 13, 0.48)
        const scores_2 = molecules_container.get_r_factor_stats()

        expect(scores_2.r_factor).not.toBe(-1)
        expect(scores_1).not.toEqual(scores_2)

        expect(
            bfactors_1.map(item => item.cid)
        ).toEqual(
            bfactors_2.map(item => item.cid)
        )

        expect(
            bfactors_1.map(item => item.bFactor * 2)
        ).toEqual(
            bfactors_2.map(item => item.bFactor)
        )

        expect(
            bfactors_1.map(item => item.normalised_bFactor)
        ).toEqual(
            bfactors_2.map(item => item.normalised_bFactor)
        )

        cleanUpVariables.push(
            st_2, bfactor_vec_2, bfactor_vec_1
        )
    })

    test("clear", () => {
        const coordMolNo = molecules_container.read_pdb('./5a3h.pdb')
        const mapMolNo = molecules_container.read_mtz('./5a3h_sigmaa.mtz', 'FWT', 'PHWT', 'FOM', false, false)
        const diffMapMolNo = molecules_container.read_mtz('./5a3h_sigmaa.mtz', 'DELFWT', 'PHDELWT', 'FOM', false, true)
        expect(coordMolNo).toBe(0)
        expect(mapMolNo).toBe(1)
        expect(diffMapMolNo).toBe(2)

        const isValid_1 = molecules_container.is_valid_model_molecule(coordMolNo)
        const isValid_2 = molecules_container.is_valid_map_molecule(mapMolNo)
        const isValid_3 = molecules_container.is_valid_map_molecule(diffMapMolNo)
        expect(isValid_1).toBeTruthy()
        expect(isValid_2).toBeTruthy()
        expect(isValid_3).toBeTruthy()

        molecules_container.clear()

        const isValid_4 = molecules_container.is_valid_model_molecule(coordMolNo)
        const isValid_5 = molecules_container.is_valid_map_molecule(mapMolNo)
        const isValid_6 = molecules_container.is_valid_map_molecule(diffMapMolNo)
        expect(isValid_4).toBeFalsy()
        expect(isValid_5).toBeFalsy()
        expect(isValid_6).toBeFalsy()

    })

    test('mutate to MSE', () => {
        const coordMolNo = molecules_container.read_pdb('./5a3h.pdb')
        expect(molecules_container.get_residue_name(coordMolNo, 'A', 32, '')).toBe('MET')
        const status = molecules_container.mutate(coordMolNo, '//A/32/CA', 'MSE')
        expect(status).toBe(1)
        expect(molecules_container.get_residue_name(coordMolNo, 'A', 32, '')).toBe('MSE')
    })

    test('mutate_base: a DNA base keeps its DNA name', () => {
        const coordMolNo = molecules_container.read_pdb('./3L1P.pdb')
        expect(molecules_container.get_residue_name(coordMolNo, 'N', 2, '')).toBe('DC')
        const nAtomsBefore = molecules_container.get_number_of_atoms(coordMolNo)
        // "G" on a DNA residue is made DG; DG says so directly
        const status_1 = molecules_container.mutate_base(coordMolNo, '//N/2/C1\'', 'G')
        expect(status_1).toBe(1)
        expect(molecules_container.get_residue_name(coordMolNo, 'N', 2, '')).toBe('DG')
        // a guanine base has three more atoms than a cytosine
        expect(molecules_container.get_number_of_atoms(coordMolNo)).toBeGreaterThan(nAtomsBefore)
        const status_2 = molecules_container.mutate_base(coordMolNo, '//N/2/C1\'', 'DT')
        expect(status_2).toBe(1)
        expect(molecules_container.get_residue_name(coordMolNo, 'N', 2, '')).toBe('DT')
        // undo goes back one base change at a time
        molecules_container.undo(coordMolNo)
        expect(molecules_container.get_residue_name(coordMolNo, 'N', 2, '')).toBe('DG')
    })

    test('replace_residue: SER to SEP with its dictionary, and undo', () => {
        const coordMolNo = molecules_container.read_pdb('./5a3h.pdb')
        expect(molecules_container.get_residue_name(coordMolNo, 'A', 13, '')).toBe('SER')
        const nAtomsBefore = molecules_container.get_number_of_atoms(coordMolNo)

        // without SEP's dictionary nothing happens, and it says so
        const status_no_dict = molecules_container.replace_residue(coordMolNo, '//A/13/CA', 'SEP', coordMolNo)
        expect(status_no_dict).toBe(0)
        expect(molecules_container.get_residue_name(coordMolNo, 'A', 13, '')).toBe('SER')
        expect(molecules_container.get_number_of_atoms(coordMolNo)).toBe(nAtomsBefore)

        const sepDict = fs.readFileSync(path.join(__dirname, '..', '..', '..', 'checkout', 'coot-1.0', 'monomers', 's', 'SEP.cif'), { encoding: 'utf8', flag: 'r' })
        molecules_container.read_dictionary_string(sepDict, coordMolNo)
        const status = molecules_container.replace_residue(coordMolNo, '//A/13/CA', 'SEP', coordMolNo)
        expect(status).toBe(1)
        expect(molecules_container.get_residue_name(coordMolNo, 'A', 13, '')).toBe('SEP')
        // P, O1P, O2P, O3P
        expect(molecules_container.get_number_of_atoms(coordMolNo)).toBe(nAtomsBefore + 4)
        // the atom selection was remade: bonds can be drawn from the changed molecule
        const bonds = molecules_container.get_bonds_mesh(coordMolNo, 'COLOUR-BY-CHAIN-AND-DICTIONARY', false, 0.1, 1.0, 1)
        expect(bonds.vertices.size()).toBeGreaterThan(0)
        cleanUpVariables.push(bonds)

        molecules_container.undo(coordMolNo)
        expect(molecules_container.get_residue_name(coordMolNo, 'A', 13, '')).toBe('SER')
        expect(molecules_container.get_number_of_atoms(coordMolNo)).toBe(nAtomsBefore)
    })
})

const testDataFiles = ['1cxq_phases.mtz', '1cxq.cif', '7ZTVU.cif', '5fjj.pdb', '5a3h.pdb', '5a3h.mmcif', '5a3h_no_ligand.pdb', 'MOI.restraints.cif', 'LZA.cif', 'nitrobenzene.cif', 'benzene.cif', '5a3h_sigmaa.mtz', 'rnasa-1.8-all_refmac1.mtz', 'tm-A.pdb', '5a3h-nitrobenzene.pdb', 'full-nitrobenzene.cif', 'BGC.cif', 'G2F.cif', '3L1P.pdb'

]

const setupFunctions = {
    removeTestDataFromFauxFS: () => {
        testDataFiles.forEach(fileName => {
            cootModule.FS_unlink(fileName)
        })
    },
    copyTestDataToFauxFS: () => {
        testDataFiles.forEach(fileName => {
            let dirName
            if (fileName === 'rnasa-1.8-all_refmac1.mtz') {
                dirName = path.join(__dirname, '..', '..', '..', 'checkout', 'coot-1.0', 'data')
            } else if (fileName === 'tm-A.pdb') {
                dirName = path.join(__dirname, '..', '..', '..', 'checkout', 'coot-1.0', 'api')
            } else {
                dirName = path.join(__dirname, '..', 'test_data')
            }
            const coordData = fs.readFileSync(path.join(dirName, fileName), { encoding: fileName.includes('mtz') ? null : 'utf8', flag: 'r' })
            cootModule.FS_createDataFile(".", fileName, coordData, true, true);
        })
        cootModule.FS.mkdir("COOT_BACKUP");
        const cootDataZipped = fs.readFileSync(path.join(__dirname, '..', '..', 'public', 'MoorhenAssets', 'data.tar.gz' ), { encoding: null, flag: 'r' })
        return ungzip(cootDataZipped).then((cootData) => {
            cootModule.FS.mkdir("data_tmp")
            cootModule.FS_createDataFile("data_tmp", "data.tar", cootData, true, true);
            cootModule.unpackCootDataFile("data_tmp/data.tar",false,"","")
            cootModule.FS_unlink("data_tmp/data.tar")
        })
    }
}
