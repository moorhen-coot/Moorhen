import { emscriptem } from './emscriptem';
import { gemmi } from './gemmi';
import { privateer } from './privateer';

// Warning: do not import moorhen namespace otherwise worker code breaks during transpilation

declare global {
    function print(arg0: string): void;
    function createCoot64Module(arg0: any): Promise<libcootApi.CootModule>;
    function createCootModule(arg0: any): Promise<libcootApi.CootModule>;
    function createGemmi64Module(arg0: any): Promise<gemmi.MainModule>;
    function createGemmiModule(arg0: any): Promise<gemmi.MainModule>;
}

export namespace libcootApi {
    type CCP4ModuleType = {
        SeqId: { new (arg0: string): gemmi.SeqId };
        AtomAddress: { new (arg0: string, arg1: gemmi.SeqId, arg2: string, arg3: string, arg4: number): gemmi.AtomAddress };
        get_non_selected_cids(gemmiStructure: gemmi.Structure, cid: string): emscriptem.vector<string>;
        parse_multi_cids(gemmiStructure: gemmi.Structure, cid: string): emscriptem.vector<string>;
        parse_ligand_dict_info(fileContent: string): emscriptem.vector<{ comp_id: string; dict_contents: string }>;
        get_ligand_info_for_structure(gemmiStructure: gemmi.Structure): emscriptem.vector<{
            resName: string;
            chainName: string;
            resNum: string;
            modelName: string;
            cid: string;
        }>;
        // Written out, not imported from MoorhenMolecule (LigandBonding): an import would pull the app into the worker's build.
        get_ligand_bonding_for_structure(gemmiStructure: gemmi.Structure): emscriptem.vector<{
            cid: string;
            resName: string;
            chainName: string;
            resNum: string;
            modelName: string;
            covalent: boolean;
            anchor: string;
        }>;
        guess_coord_data_format(coordDataString: string): number;
        get_structure_bfactors(gemmiStructure: gemmi.Structure): emscriptem.vector<{ cid: string; bFactor: number; normalised_bFactor }>;
        get_sequence_info(gemmiStructure: gemmi.Structure, molName: string): emscriptem.vector<SequenceEntry>;
        get_atom_info_for_selection(gemmiStructure: gemmi.Structure, arg1: string, arg2: string): emscriptem.vector<AtomInfo>;
        structure_is_ligand(gemmiStructure: gemmi.Structure): boolean;
        count_residues_in_selection(gemmiStructure: gemmi.Structure, selection: gemmi.Selection): number;
        remove_non_selected_atoms(gemmiStructure: gemmi.Structure, selection: gemmi.Selection): gemmi.Structure;
        check_polymer_type(polymerConst: emscriptem.instance<number>): { value: number };
        remove_ligands_and_waters_chain(chain: gemmi.Chain): void;
        gemmi_setup_entities(gemmiStructure: gemmi.Structure): void;
        has_hydrogen(model: gemmi.Model): number;
        gemmi_add_entity_types(gemmiStructure: gemmi.Structure, overWrite: boolean): void;
        remove_ligands_and_waters_structure(gemmiStructure: gemmi.Structure): void;
        remove_hydrogens_structure(gemmiStructure: gemmi.Structure): void;
        read_structure_from_string(coordData: string | ArrayBuffer, molName: string): gemmi.Structure;
        read_string(coordData: string): gemmi.cifDocument;
        is_small_structure(coordData: string): boolean;
        copy_to_assembly_to_new_structure(gemmiStructure: gemmi.Structure, assembly_name: string): gemmi.Structure;
        get_mtz_columns(fileName: string): emscriptem.vector<string>;
        FS_createDataFile(arg0: string, fileName: string, byteArray: Uint8Array, arg3: boolean, arg4: boolean): void;
        getElementNameAsString: (arg0: gemmi.Element) => string;
        FS_unlink: (arg0: string) => void;
        cif_parse_string: (arg0: gemmi.cifDocument, arg1: string) => void;
        get_pdb_string_from_gemmi_struct: (arg0: gemmi.Structure) => string;
        get_mmcif_string_from_gemmi_struct: (arg0: gemmi.Structure) => string;
        validate: (file: string, name: string) => emscriptem.vector<privateer.ResultsEntry>;
        calculate_cremer_pople_parameters: (file: string, name: string) => emscriptem.vector<privateer.CremerPopleParameters>;
        DrawCremerPopleSphere(arg0: string, arg1: boolean): any;
        Selection: { new (cid: string): gemmi.Selection };
        NeighborSearch: { new (model: gemmi.Model, unitCell: gemmi.UnitCell, radius: number): gemmi.NeighborSearch };
        Position: { new (x: number, y: number, z: number): gemmi.Position };
        Fractional: { new (x: number, y: number, z: number): gemmi.Fractional };
        cifDocument: { new (): gemmi.cifDocument };
        get_nef_info(nef_input:string): string;
        get_nef_restraints(nef_input:string): string;
        get_chem_shift_info(nef_input:string): string;
        calculate_omega_for_model(nef_input:string): string;

        cidToNeighboursCid: (arg0: gemmi.Structure, arg1: string, arg2: string, arg3: number, arg4: boolean) => string;
        /** The residues of the first selection near those of the second, in another structure */
        cidToNeighboursCidAcross: (st: gemmi.Structure, cid: string, stNeighbours: gemmi.Structure, cidNeighbours: string, distance: number, exclude: boolean) => string;
        // Gemmi free functions
        read_structure_file(filePath: string, format: number): gemmi.Structure;
        read_mtz_file(filePath: string): gemmi.Mtz;
        find_tabulated_residue(name: string): gemmi.ResidueInfo;
        get_spacegroup_by_name(name: string, allow_raw_pointers?: boolean): gemmi.SpaceGroup;
        guess_coord_data_format(fileContents: string): number;
        structure_is_ligand(structure: gemmi.Structure): boolean;
        count_residues_in_selection(structure: gemmi.Structure, selection: gemmi.Selection): number;
        remove_non_selected_atoms(structure: gemmi.Structure, selection: gemmi.Selection): gemmi.Structure;
        // JS-friendly wrapper functions
        metadata_has_double_field(metadata: gemmi.Metadata, fieldName: string): boolean;
        metadata_has_int_field(metadata: gemmi.Metadata, fieldName: string): boolean;
        metadata_has_string_field(metadata: gemmi.Metadata, fieldName: string): boolean;
        selection_get_models(selection: gemmi.Selection, structure: gemmi.Structure): emscriptem.vector<gemmi.Model>;
        selection_get_chains(selection: gemmi.Selection, model: gemmi.Model): emscriptem.vector<gemmi.Chain>;
        selection_get_residues(selection: gemmi.Selection, chain: gemmi.Chain): emscriptem.vector<gemmi.GemmiResidue>;
        selection_get_atoms(selection: gemmi.Selection, residue: gemmi.GemmiResidue): emscriptem.vector<gemmi.GemmiAtom>;
        // Gemmi enums
        CoorFormat: { Unknown: number; UnknownAny: number; Pdb: number; Mmcif: number; Mmjson: number; ChemComp: number; };
        // Gemmi vector constructors
        VectorString: { new (): emscriptem.vector<string> };
        detect_xhpi_interactions_json(arg0: gemmi.Structure): string;
        detect_xhpi_interactions_json_with_monomer_library(arg0: gemmi.Structure, arg1: string): string;
        cloneGemmiStructureWithTrimmedAtomNames(arg0: gemmi.Structure): gemmi.Structure;
        get_nef_info(nef_input:string): string;
        get_nef_restraints(nef_input:string): string;
        get_chem_shift_info(nef_input:string): string;
        calculate_omega_for_model(nef_input:string): string;

    };
    type headerInfoGemmi = {
        title: string;
        journal: emscriptem.map<emscriptem.vector<string>, string>;
        author: emscriptem.map<emscriptem.vector<string>, string>;
        compound: string;
        software: string;
    };
    type AuthorJournal = {
        journal: string[];
        author: string[];
        id: string;
    };
    type headerInfoGemmiJS = {
        title: string;
        author_journal: AuthorJournal[];
        compound: string;
        software: string;
    };
    type headerInfo = {
        title: string;
        journal_lines: emscriptem.vector<string>;
        author_lines: emscriptem.vector<string>;
        compound_lines: emscriptem.vector<string>;
    };
    type headerInfoJS = {
        title: string;
        author_journal: AuthorJournal[];
        compound_lines: string[];
    };
    type mapCell = {
        a: () => number;
        b: () => number;
        c: () => number;
        alpha: () => number;
        beta: () => number;
        gamma: () => number;
    };
    type mapCellJS = {
        a: number;
        b: number;
        c: number;
        alpha: number;
        beta: number;
        gamma: number;
    };
    type SequenceResInfo = {
        resNum: number;
        resCode: string;
        cid: string;
    };
    type SequenceEntry = {
        type: number;
        name: string;
        chain: string;
        sequence: emscriptem.vector<SequenceResInfo>;
    };
    // We need to define AtomInfo here because we cannot import moorhen namespace otherwise worker code breaks during transpilation
    type AtomInfo = {
        x: number;
        y: number;
        z: number;
        charge: number;
        element: string;
        tempFactor: number;
        serial: number;
        occupancy: number;
        name: string;
        has_altloc: boolean;
        alt_loc: string;
        mol_name: string;
        chain_id: string;
        res_no: string;
        res_name: string;
    };
    interface AutoReadMtzInfo {
        idx: number;
        F: string;
        phi: string;
        w: string;
        F_obs: string;
        sigF_obs: string;
        Rfree: string;
        weights_used: boolean;
    }
    interface CootPhiPsi extends emscriptem.instance<CootPhiPsi> {
        ins_code: string;
        residue_number: number;
        chain_id: string;
        phi: () => number;
        psi: () => number;
    }
    interface CootPhiPsiProbT extends emscriptem.instance<CootPhiPsiProbT> {
        phi_psi: CootPhiPsi;
        is_allowed_flag: boolean;
        residue_name: () => string;
    }
    interface ValidateOptions {
        pdb_file: string;
        model_file: string;
        seqfile: string;
        seqformat: string;
        pdb_chain: string;
        model_chain: string;
        output: string;
        overwrite: boolean;
        gap_opening_penalty: number;
        seq_separation_cutoff: number;
        gap_extension_penalty: number;
        n_iterations: number;
        use_gap_ss: boolean;
        gap_ss_w: number;
        use_prf: boolean;
        prf_w: number;
        map_align_silent: boolean;
        silent: boolean;
        renumber: boolean;
    }
    interface InterestingPlaceT {
        feature_type: string;
        residue_spec: ResidueSpecT;
        x: number;
        y: number;
        z: number;
        button_label: string;
        feature_value: number;
        badness: number;
    }
    interface InterestingPlaceDataJS extends ResidueSpecJS {
        featureType: string;
        featureValue: number;
        buttonLabel: string;
        badness: number;
        coordX: number;
        coordY: number;
        coordZ: number;
    }
    interface HBondAtom extends emscriptem.instance<HBondAtom> {
        serial: number;
        x: number;
        y: number;
        z: number;
        charge: number;
        occ: number;
        b_iso: number;
        element: string;
        name: string;
        model: number;
        chain: string;
        res_no: number;
        residue_name: string;
        altLoc: number | string;
    }
    interface AcedrgTypesForBond extends emscriptem.instance<AcedrgTypesForBond> {
        atom_id_1: string;
        atom_id_2: string;
        atom_type_1: string;
        atom_type_2: string;
        bond_length: number;
    }
    interface AcedrgTypesForBondJS {
        atom_id_1: string;
        atom_id_2: string;
        atom_type_1: string;
        atom_type_2: string;
        bond_length: number;
    }
    interface MoorhenHBond extends emscriptem.instance<MoorhenHBond> {
        hb_hydrogen: HBondAtom;
        donor: HBondAtom;
        acceptor: HBondAtom;
        donor_neigh: HBondAtom;
        acceptor_neigh: HBondAtom;
        angle_1: number;
        angle_2: number;
        angle_3: number;
        dist: number;
        ligand_atom_is_donor: boolean;
        hydrogen_is_ligand_atom: boolean;
        bond_has_hydrogen_flag: boolean;
    }
    interface HistogramInfo extends emscriptem.instance<HistogramInfo> {
        base: number;
        bin_width: number;
        counts: emscriptem.vector<number>;
    }
    type HistogramInfoJS = {
        base: number;
        bin_width: number;
        counts: number[];
    };
    type AutoReadMtzInfoJS = {
        idx: number;
        F: string;
        phi: string;
        w: string;
        F_obs: string;
        sigF_obs: string;
        Rfree: string;
        weights_used: boolean;
    };
    type HBondJS = {
        hb_hydrogen: libcootApi.HBondAtom;
        donor: libcootApi.HBondAtom;
        acceptor: libcootApi.HBondAtom;
        donor_neigh: libcootApi.HBondAtom;
        acceptor_neigh: libcootApi.HBondAtom;
        angle_1: number;
        angle_2: number;
        angle_3: number;
        dist: number;
        ligand_atom_is_donor: boolean;
        hydrogen_is_ligand_atom: boolean;
        bond_has_hydrogen_flag: boolean;
    };
    interface MMRCCStatsJS {
        'All atoms': DensityCorrelationStatsInfoJS[];
        'Side-chains': DensityCorrelationStatsInfoJS[];
    }
    interface DensityCorrelationStatsInfoJS {
        resNum: number;
        insCode: string;
        modelNumber: number;
        chainId: string;
        n: number;
        correlation: number;
    }
    interface DensityCorrelationStatsInfoT extends emscriptem.instance<DensityCorrelationStatsInfoT> {
        n: number;
        sum_xy: number;
        sum_sqrd_x: number;
        sum_sqrd_y: number;
        sum_x: number;
        sum_y: number;
        correlation: () => number;
    }
    interface CootCartesian extends emscriptem.instance<CootCartesian> {
        x: () => number;
        y: () => number;
        z: () => number;
    }
    interface CootCartesianPair extends emscriptem.instance<CootCartesianPair> {
        getStart: () => CootCartesian;
        getFinish: () => CootCartesian;
        amplitude: () => number;
        size: number;
    }
    interface Generic3dLinesBondsBoxT {
        line_segments: emscriptem.vector<emscriptem.vector<CootCartesianPair>>;
    }
    type Generic3dLinesBondsBoxJS = {
        start: { x: number; y: number; z: number };
        end: { x: number; y: number; z: number };
        dist: number;
    };
    type DiffDiffMapPeaksJS = {
        value: number;
        coord: { x: number; y: number; z: number };
    }[];
    type RotamerInfoJS = {
        name: string;
        rank: number;
        status: string;
        richardson_probability: number;
    };
    interface SimpleMeshT {
        vertices: emscriptem.vector<VncVertex>;
        triangles: emscriptem.vector<gTriangle>;
        // 1 if the mesh is the answer, 0 if Coot threw while building it. Not the same as an
        // empty mesh, which is a perfectly good answer for a selection that matched nothing.
        status?: number;
        // Which residue each vertex belongs to, and the residues as CIDs. Present but empty
        // for every mesh that does not know where its vertices came from.
        vertex_owner?: emscriptem.vector<number>;
        // A vertex in the groove between two atoms belongs to both: the second residue, and
        // how much of the vertex belongs to the first.
        vertex_owner_other?: emscriptem.vector<number>;
        vertex_owner_weight?: emscriptem.vector<number>;
        owners?: emscriptem.vector<string>;
        name?: string;
    }
    /**
     * One material's worth of an imported glTF.
     *
     * Three separate things because simple_mesh_t has nowhere to put the other two: its vertex is
     * position, normal and colour, and adding a field would be a change to Coot. So the texture
     * coordinates travel beside the mesh, and the material is a bare glTF index - what it means,
     * and which image it names, is worked out on this side, which has to decode the images anyway.
     */
    interface MoorhenGltfMeshT {
        mesh: SimpleMeshT;
        /** u,v per vertex, or empty when this material's geometry carried none. */
        texCoords: emscriptem.vector<number>;
        /** The glTF material index, or -1 for a primitive that named no material. */
        material: number;
    }

    interface SimpleMeshJS {
        prim_types: [[string]];
        useIndices?: [[boolean]];
        idx_tri: [[number[] | Uint32Array]];
        vert_tri: [[number[] | Float32Array]];
        additional_norm_tri?: [[number[] | Float32Array]];
        norm_tri: [[number[] | Float32Array]];
        col_tri: [[number[] | Float32Array]];
        //! 1 if the mesh is the answer, 0 if Coot threw while building it.
        status?: number;
        // One entry per vertex, indexing owners. Absent unless the mesh knows.
        vertex_owners?: Uint32Array;
        // The second owner of a saddle vertex, and the share belonging to the first. Present
        // together with vertex_owners or not at all.
        vertex_owners_other?: Uint32Array;
        vertex_owner_weights?: Float32Array;
        owners?: string[];
        name?: string;
    }
    interface SymmetryData {
        cell: CellTranslation;
        symm_trans: emscriptem.vector<PairType<SymmetryTransT, CellTranslation>>;
    }
    interface CellTranslation extends emscriptem.instance<CellTranslation> {
        us: number;
        vs: number;
        ws: number;
    }
    interface SymmetryTransT extends emscriptem.instance<SymmetryTransT> {
        x: () => number;
        y: () => number;
        z: () => number;
        is_identity: () => boolean;
        str: () => string;
        isym: () => number;
        symm_as_string: string;
    }
    type PairType<T1, T2> = {
        first: T1;
        second: T2;
    };
    interface ClipperCoordOrth extends emscriptem.instance<ClipperCoordOrth> {
        x: () => number;
        y: () => number;
        z: () => number;
    }
    interface MapMoleculeCentreInfo extends emscriptem.instance<MapMoleculeCentreInfo> {
        success: boolean;
        updated_centre: ClipperCoordOrth;
        suggested_contour_level: number;
        suggested_radius: number;
        sum_of_densities: number;
    }
    type MapMoleculeCentreInfoJS = {
        success: boolean;
        updated_centre: [number, number, number];
        suggested_contour_level: number;
        suggested_radius: number;
    };
    interface ResidueSpecT {
        model_number: number;
        chain_id: string;
        res_no: number;
        ins_code: string;
        int_user_data: number;
    }
    interface ResidueSpecJS {
        resNum: number;
        insCode: string;
        modelNumber: number;
        chainId: string;
        intUserData: number;
    }
    interface AtomSpecT {
        chain_id: string;
        res_no: number;
        ins_code: string;
        atom_name: string;
        alt_conf: string;
        int_user_data: number;
        float_user_data: number;
        string_user_data: string;
        model_number: number;
    }
    interface AtomSpecJS {
        chain_id: string;
        res_no: number;
        ins_code: string;
        atom_name: string;
        alt_conf: string;
        int_user_data: number;
        float_user_data: number;
        string_user_data: string;
        model_number: number;
    }
    interface PlainAtomOverlap {
        ligand_atom_index: number;
        atom_spec_1: AtomSpecT;
        atom_spec_2: AtomSpecT;
        overlap_volume: number;
        r_1: number;
        r_2: number;
        is_h_bond: boolean;
    }
    interface ResidueValidationInformationT {
        label: string;
        residue_spec: ResidueSpecT;
        function_value: number;
    }
    interface ChainValidationInformationT {
        chain_id: string;
        rviv: emscriptem.vector<ResidueValidationInformationT>;
    }
    interface ValidationInformationT extends emscriptem.instance<ValidationInformationT> {
        get_index_for_chain: (arg0: string) => number;
        empty: () => boolean;
        name: string;
        cviv: emscriptem.vector<ChainValidationInformationT>;
    }
    type ValidationInformationJS = {
        chainId: string;
        insCode: string;
        seqNum: number;
        restype: string;
        value: number;
        label?: string;
    };
    interface SuperposeResultsT extends emscriptem.instance<SuperposeResultsT> {
        superpose_info: string;
        alignment: PairType<string, string>;
        alignment_info_vec: emscriptem.vector<ValidationInformationT>;
        aligned_pairs: emscriptem.vector<PairType<ResidueValidationInformationT, ResidueValidationInformationT>>;
    }
    type SuperposeResultsJS = {
        referenceSequence: string;
        movingSequence: string;
        supperposeInfo: string;
        alignedPairsData: { reference: ValidationInformationJS; moving: ValidationInformationJS }[];
    };
    type InstancedDataType = {
        position: [number, number, number];
        size: [number, number, number];
        colour: [number, number, number, number];
        orientation: [
            [number, number, number, number],
            [number, number, number, number],
            [number, number, number, number],
            [number, number, number, number],
        ];
    };
    interface gTriangle {
        point_id: [number, number, number];
    }
    interface VncVertex {
        pos: [number, number, number];
        normal: [number, number, number];
        color: [number, number, number, number];
    }
    interface InstancedGeomT {
        vertices: emscriptem.vector<VncVertex>;
        triangles: emscriptem.vector<gTriangle>;
        name: string;
        instancing_data_A: emscriptem.vector<InstancedDataType>;
        instancing_data_B: emscriptem.vector<InstancedDataType>;
    }
    interface InstancedMeshT {
        geom: emscriptem.vector<InstancedGeomT>;
        markup: SimpleMeshT;
    }
    /**
     * The bonds Coot works out for a bonds drawing, without the drawing (molecules_container_js.get_bonds_topology in
     * wasm_src; read in utils/bonds/bondsTopology.ts). Atoms are numbered by Coot's atom index, which lineAtoms and
     * ballAtoms give.
     */
    type BondsTopologyJS = {
        atomCount: number;
        /** 3 an atom */
        atomPositions: Float32Array;
        /** One line an atom: model, chain, residue number, insertion code, residue name, atom name, altloc, element, tab-separated */
        atomIds: string;
        /** 1 an atom: 1 = its residue type has no dictionary (Coot draws those magenta and fat), 2 = HETATM */
        atomFlags: Uint8Array;
        lineCount: number;
        /** 3 a line */
        lineStarts: Float32Array;
        lineEnds: Float32Array;
        /** 2 a line: the bond's two atoms, -1 for none */
        lineAtoms: Int32Array;
        /** bits 0-2 the cylinder class (0 unknown, 1 single, 2 double, 3 triple, 4 the inner bond of a Kekule double bond), 8 a start cap, 16 an end cap, 32 thin */
        lineFlags: Uint8Array;
        ballCount: number;
        ballAtoms: Int32Array;
        /** 3 a ball */
        ballPositions: Float32Array;
        /** Over 1 for waters, metals and atoms with no dictionary (sized from the bond radius) */
        ballRadiusScale: Float32Array;
        /** 1 water, 2 hydrogen, 4 anisotropic U set */
        ballFlags: Uint8Array;
        /** 6 a ball: u11 u22 u33 u12 u13 u23, or 0 */
        ballAniso: Float32Array;
        /** The cis peptides Coot marks; missing from a wasm built before they were added */
        cisPeptideCount?: number;
        /** 12 a cis peptide: CA, C, N and the next residue's CA */
        cisPeptideQuads?: Float32Array;
        /** 1 a cis peptide: 1 cis, 2 cis before a proline, 3 twisted trans */
        cisPeptideTypes?: Uint8Array;
        /** 4 a cis peptide: its atoms' indices, -1 where unknown */
        cisPeptideAtoms?: Int32Array;
    };

    type InstancedMeshJS = {
        prim_types: any;
        idx_tri: any;
        vert_tri: any;
        norm_tri: any;
        col_tri: any;
        instance_use_colors: any;
        instance_sizes: any;
        instance_origins: any;
        instance_orientations: any;
    };
    interface MovedAtomT extends emscriptem.instance<MovedAtomT> {
        atom_name: string;
        alt_conf: string;
        x: number;
        y: number;
        z: number;
        index: number;
    }
    interface MovedResidueT extends emscriptem.instance<MovedResidueT> {
        add_atom: (arg: MovedAtomT) => void;
        chain_id: string;
        res_no: number;
        ins_code: string;
        moved_atoms: emscriptem.vector<MovedAtomT>;
    }
    interface RamaData extends emscriptem.instance<RamaData> {
        chainId: string;
        insCode: string;
        seqNum: number;
        restype: string;
        phi: number;
        psi: number;
        isOutlier: boolean;
        is_pre_pro: boolean;
    }
    type RamaDataJS = {
        chainId: string;
        insCode: string;
        seqNum: number;
        restype: string;
        isOutlier: boolean;
        phi: number;
        psi: number;
        is_pre_pro: boolean;
    };
    type textureAsFloats = {
        width: number;
        height: number;
        x_size: number;
        y_size: number;
        z_position: number;
    };
    type textureAsFloatsJS = {
        width: number;
        height: number;
        x_size: number;
        y_size: number;
        z_position: number;
        image_data: Float32Array;
    };
    type fitLigandInfo = {
        imol: number;
        /** Index of the density cluster (blob) the pose was fitted into; Coot orders clusters by their density score */
        cluster_idx: number;
        /** Index of the pose within its cluster */
        ligand_idx: number;
        /** Correlation of the pose with the map (higher is better); -1 when Coot did not score it */
        fitting_score: number;
        /** Volume of the density cluster, in cubic Angstroms */
        cluster_volume: number;
    };
    type compoundInfo = {
        name: string;
        three_letter_code: string;
    };
    type CootModule = {
        /**
         * The number of threads that coot may use: the number to give to
         * `set_max_number_of_threads()`. It is the number of cores, at least 4 and at most 8, unless
         * `moorhenThreadLimit` was passed in the module options. Set in `wasm_src/coot_env_web.js`.
         */
        moorhenThreadLimit?: number;
        /**
         * The number of pthread workers that the module started with, `2 * moorhenThreadLimit + 4`.
         * Giving coot a bigger thread limit than `moorhenThreadLimit` can use them all up, and a
         * call that needs a worker when none is free never returns.
         */
        moorhenPthreadPoolSize?: number;
        /**
         * Read a glTF or glb file from the module's filesystem and return it as one mesh.
         *
         * By path rather than from a string, because a .glb may refer to buffers or images in
         * files beside it and only a path lets those be resolved. `status` is 0 and `name`
         * carries the reason when the file could not be read.
         */
        LoadGltFromFile(fileName: string): SimpleMeshT;
        /**
         * The same file as one mesh per material.
         *
         * A glTF primitive is drawn with exactly one material, and a texture hangs off a
         * material - so a file with several cannot be one mesh if any of them is textured. Each
         * element becomes one sub-buffer of the single imported object.
         *
         * A failure comes back as one element whose `mesh.status` is 0, with the reason in its
         * `mesh.name`, exactly as LoadGltFromFile reports it.
         */
        LoadGltfGroupsFromFile(fileName: string): emscriptem.vector<MoorhenGltfMeshT>;
        /**
         * Copy a bound vector of floats into a Float32Array, in one memcpy.
         *
         * The array must already be at least as long as the vector. Reading a bound vector with
         * `get` instead is a call per element, which for a mesh of a million vertices is not a
         * reasonable thing to do.
         */
        getFloatsFromVector(values: emscriptem.vector<number>, out: Float32Array): void;
        unpackCootDataFile(arg0: string, arg1: boolean, arg2: string, arg3: string): number;
        SmilesToPDB(arg0: string, arg1: string, arg2: number, arg3: number): PairType<string, string>;
        get_mmcif_string_from_gemmi_struct(arg0: gemmi.Structure): string;
        read_structure_from_string(coordData: string | ArrayBuffer, molName: string): gemmi.Structure;
        read_string(coordData: string): gemmi.cifDocument;
        MolTextToPDB(
            mol_text_cpp: string,
            TLC: string,
            nconf: number,
            maxIters: number,
            keep_orig_coords: boolean,
            minimize: boolean
        ): PairType<string, string>;

        FS: {
            readFile(tempFilename: string, arg1: { encoding: string }): string | Uint8Array;
            mkdir: (arg0: string) => void;
            /** Removes an empty directory. Throws if anything is still in it. */
            rmdir: (arg0: string) => void;
            readdir?: (path: string) => string[];
            stat?: (path: string) => { mode: number; size: number };
            isDir?: (mode: number) => boolean;
            isFile?: (mode: number) => boolean;
        };
        /**
         * The wasm heap (wasm_src/moorhen-wrappers-helpers.h): JSON of wasm_memory_bytes (the size
         * wasm memory has grown to, never shrinking), and mallinfo's arena_bytes, in_use_bytes,
         * free_bytes, mmap_bytes. Absent from a module built before it.
         */
        get_heap_stats_json?: () => string;
        FS_unlink(tempFilename: string): void;
        FS_createDataFile(arg0: string, arg1: string, arg2: Uint8Array | string, arg3: boolean, arg4: boolean, arg5?: boolean): void;
        testFloat32Array(arg0: any): Float32Array;
        copy_to_assembly_to_new_structure(gemmiStructure: gemmi.Structure, assembly_name: string): gemmi.Structure;
        getPositionsFromSimpleMesh(arg0: any): Float32Array;
        getNormalsFromSimpleMesh(arg0: any): Float32Array;
        getReversedNormalsFromSimpleMesh(arg0: any): Float32Array;
        getColoursFromSimpleMesh(arg0: any): Float32Array;
        getTextureArray(arg0: any, arg1: any): void;
        getPositionsFromVertices(vertices: emscriptem.vector<VncVertex>, out: Float32Array): void;
        getNormalsFromVertices(vertices: emscriptem.vector<VncVertex>, out: Float32Array): void;
        getReversedNormalsFromVertices(vertices: emscriptem.vector<VncVertex>, out: Float32Array): void;
        getColoursFromVertices(vertices: emscriptem.vector<VncVertex>, out: Float32Array): void;
        getFloat32ArrayFromVector(arg0: any, arg1: any): void;
        getUint32ArrayFromVector(arg0: any, arg1: any): void;
        getLineIndicesFromSimpleMesh(arg0: any): Uint32Array;
        getPermutedTriangleIndicesFromSimpleMesh(arg0: any): Uint32Array;
        getTriangleIndicesFromSimpleMesh(arg0: any): Uint32Array;
        getLineIndicesFromTriangles(triangles: emscriptem.vector<gTriangle>, out: Uint32Array): void;
        getPermutedTriangleIndicesFromTriangles(triangles: emscriptem.vector<gTriangle>, out: Uint32Array): void;
        getTriangleIndicesFromTriangles(triangles: emscriptem.vector<gTriangle>, out: Uint32Array): void;
        getRamachandranData(arg0: string, arg1: string): emscriptem.vector<RamaData>;
        validate(arg0: string, arg1: string): emscriptem.vector<PrivateerResultsEntry>;
        calculate_cremer_pople_parameters(arg0: string, arg1: string): emscriptem.vector<PrivateerCremerPopleParameters>;
        DrawCremerPopleSphere(arg0: string, arg1: boolean): any;
        parse_mon_lib_list_cif(arg0: string): emscriptem.vector<compoundInfo>;
        SmallMoleculeCifToMMCif(fileName: string): PairType<string, string>;
        get_coord_header_info(docString: string, path: string): headerInfoGemmi;
        molecules_container_js: { new (verbose: boolean): MoleculesContainerJS };
        Vectormoved_residue_t: { new (): emscriptem.vector<MovedResidueT> };
        moved_residue_t: { new (arg0: string, arg1: number, arg2: string): MovedResidueT };
        moved_atom_t: { new (arg0: string, arg1: string, arg2: number, arg3: number, arg4: number, arg5: number): MovedAtomT };
        MapIntFloat3: { new (): emscriptem.map<[number, number, number], number> };
        MapIntFloat4: { new (): emscriptem.map<[number, number, number, number], number> };
        VectorStringUInt_pair: { new (): emscriptem.vector<{ first: string; second: number }> };
        vector_pair_double_vector_double: { new (): emscriptem.vector<{ first: double; second: emscriptem.vector<double> }> };
        SeqId: { new (arg0: string): gemmi.SeqId };
        AtomAddress: { new (arg0: string, arg1: SeqId, arg2: string, arg3: string, arg4: number): gemmi.AtomAddress };
        VectorDouble: { new (): emscriptem.vector<double> };
        VectorFloat: { new (): emscriptem.vector<number> };
        is64bit(): boolean;
        run_conkit_validate(options:ValidateOptions): number;
        get_nef_info(nef_input:string): string;
        get_nef_restraints(nef_input:string): string;
        get_chem_shift_info(nef_input:string): string;
        calculate_omega_for_model(nef_input:string): string;

        // Gemmi free functions
        read_structure_file(filePath: string, format: number): gemmi.Structure;
        read_mtz_file(filePath: string): gemmi.Mtz;
        find_tabulated_residue(name: string): gemmi.ResidueInfo;
        get_spacegroup_by_name(name: string): gemmi.SpaceGroup;
        guess_coord_data_format(fileContents: string): number;
        structure_is_ligand(structure: gemmi.Structure): boolean;
        count_residues_in_selection(structure: gemmi.Structure, selection: gemmi.Selection): number;
        remove_non_selected_atoms(structure: gemmi.Structure, selection: gemmi.Selection): gemmi.Structure;
        getSpaceGroupHMAsString(spaceGroup: gemmi.SpaceGroup): string;
        getSpaceGroupHallAsString(spaceGroup: gemmi.SpaceGroup): string;
        calculate_mass_model(model: gemmi.Model): number;
        calculate_mass_chain(chain: gemmi.Chain): number;
        gemmi_setup_entities(structure: gemmi.Structure): void;
        remove_ligands_and_waters_structure(structure: gemmi.Structure): void;
        // JS-friendly wrapper functions
        metadata_has_double_field(metadata: gemmi.Metadata, fieldName: string): boolean;
        metadata_has_int_field(metadata: gemmi.Metadata, fieldName: string): boolean;
        metadata_has_string_field(metadata: gemmi.Metadata, fieldName: string): boolean;
        selection_get_models(selection: gemmi.Selection, structure: gemmi.Structure): emscriptem.vector<gemmi.Model>;
        selection_get_chains(selection: gemmi.Selection, model: gemmi.Model): emscriptem.vector<gemmi.Chain>;
        selection_get_residues(selection: gemmi.Selection, chain: gemmi.Chain): emscriptem.vector<gemmi.GemmiResidue>;
        selection_get_atoms(selection: gemmi.Selection, residue: gemmi.GemmiResidue): emscriptem.vector<gemmi.GemmiAtom>;
        // Gemmi enums
        CoorFormat: { Unknown: number; UnknownAny: number; Pdb: number; Mmcif: number; Mmjson: number; ChemComp: number; };
        // Gemmi vector/type constructors
        VectorString: { new (): emscriptem.vector<string> };
        Selection: { new (cid: string): gemmi.Selection };
        NeighborSearch: { new (model: gemmi.Model, unitCell: gemmi.UnitCell, radius: number): gemmi.NeighborSearch };
        Position: { new (x: number, y: number, z: number): gemmi.Position };
        Fractional: { new (x: number, y: number, z: number): gemmi.Fractional };
        cifDocument: { new (): gemmi.cifDocument };
        detect_xhpi_interactions_json(arg0: gemmi.Structure): string;
        detect_xhpi_interactions_json_with_monomer_library(arg0: gemmi.Structure, arg1: string): string;
        cloneGemmiStructureWithTrimmedAtomNames(arg0: gemmi.Structure): gemmi.Structure;
        get_nef_info(nef_input:string): string;
        get_chem_shift_info(nef_input:string): string;
        get_nef_restraints(nef_input:string): string;
        calculate_omega_for_model(nef_input:string): string;

    };
    interface DoublePairDoubleJS {
        first: number;
        second: any;
    }
    interface MoleculesContainerJS {
        [key: string]: any;
        delete(): void;
        set_max_number_of_simple_mesh_vertices(maxVertex: number);
        get_max_number_of_simple_mesh_vertices(): numbers;
        get_overlap_dots(imol: number): void;
        get_atom_overlaps(imol: number): PlainAtomOverlap[];
        set_colour_map_for_map_coloured_by_other_map(arg0: any): void;
        set_refinement_is_verbose(arg0: boolean): void;
        set_use_gemmi(arg0: boolean): void;
        get_use_gemmi(): boolean;
        get_molecular_representation_mesh(imol: number, cid: string, colourScheme: string, style: string, secondaryStructureUsageFlag: number): SimpleMeshJS;
        /** Per-residue properties of a molecule's M2T Ribbon, as JSON: `[{"chain-id": "A", "res-no": 34, "ins-code": "", "worm-radius": 1.2}]` (or `"worm-radius-aniso": [x, y, z]`) */
        set_residue_properties(imol: number, jsonString: string): boolean;
        clear_residue_properties(imol: number): void;
        /** Moorhen's (molecules_container_js): clear every residue's secondary structure, keeping it, for a worm */
        save_and_clear_residue_secondary_structure(imol: number): void;
        restore_residue_secondary_structure(imol: number): void;
        /** Moorhen's (molecules_container_js): every residue's MMDB SSE code in int_user_data, all models, for flag 0 (header), 1 (none) or 2 (calculated) */
        get_ribbon_secondary_structure(imol: number, flag: number): emscriptem.vector<ResidueSpecT>;
        /** Moorhen's (molecules_container_js): the bonds Coot works out, without the drawing (utils/bonds/bondsTopology.ts) */
        get_bonds_topology(imol: number, cid: string, mode: string, drawHydrogens: boolean, drawMissingLoops: boolean): BondsTopologyJS;
        export_molecular_representation_as_gltf(
            imol: number,
            cid: string,
            colourScheme: string,
            style: string,
            useSecondaryStructureScheme: number,
            fileName: string
        ): void;
        export_model_molecule_as_gltf(
            imol: number,
            cid: string,
            mode: string,
            isDark: boolean,
            bondWidth: number,
            atomRadius: number,
            bondSmoothness: number,
            drawHydrogens: boolean,
            drawMissingResidues: boolean,
            fileName: string
        ): void;
        export_map_molecule_as_gltf(
            imol: number,
            x: number,
            y: number,
            z: number,
            radius: number,
            contourLevel: number,
            fileName: string
        ): void;
        set_max_number_of_threads(arg0: number): void;
        set_map_is_contoured_with_thread_pool(arg0: boolean): void;
        close_molecule(molNo: number): number;
        copy_fragment_using_residue_range(molNo: number, chainId: string, res_no_start: number, res_no_end: number): number;
        writeCCP4Map(molNo: number, tempFilename: string): void;
        writeCIFASCII(molNo: number, tempFilename: string): void;
        writePDBASCII(molNo: number, tempFilename: string): void;
        molecule_to_mmCIF_string(imol: number): string;
        molecule_to_mmCIF_string_with_gemmi(imol: number): string;
        set_map_sampling_rate(arg0: number): void;
        fill_rotamer_probability_tables(): void;
        read_coords_string(pdb_string: string, molecule_name: string): PairType<number, string>;
        set_user_defined_atom_colour_by_selection(
            imol: number,
            indexedResiduesVec: emscriptem.vector<{ first: string; second: number }>,
            nonCarbon: boolean
        ): void;
        set_user_defined_bond_colours(imol: number, colourMap: emscriptem.map<[number, number, number, number], number>): void;
        read_ccp4_map(arg0: string, arg2: boolean): number;
        associate_data_mtz_file_with_map(arg0: number, arg1: string, arg2: string, arg3: string, arg5: string): void;
        read_mtz(arg0: string, arg1: string, arg2: string, arg3: string, arg4: boolean, arg5: boolean): number;
        replace_map_by_mtz_from_file(arg0: number, arg1: string, arg2: string, arg3: string, arg4: string, arg5: boolean): number;
        replace_molecule_by_model_from_file(imol: number, tempFilename: string): void;
        import_cif_dictionary(tempFilename: string, associatedMolNo: number): number;
        auto_read_mtz(tempFilename: string): emscriptem.vector<number>;
        read_pdb(tempFilename: string): number;
        set_show_timings: (arg0: boolean) => void;
        new_positions_for_atoms_in_residues: (arg0: number, arg1: emscriptem.vector<MovedResidueT>) => number;
        get_map_spacegroup(arg0: number): string;
        get_map_data_resolution(arg0: number): number;
        find_density_center(arg0: number, arg1: boolean): emscriptem.vector<number>;
    }
}
