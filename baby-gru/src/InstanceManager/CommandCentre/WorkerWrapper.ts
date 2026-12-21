/*
 * WorkerWrapper: the typed API for every worker command (coot and the other libraries the worker runs), one method
 * per command, on top of the command queue (WorkerQueue.ts: squashing, one command at a time).
 *
 * All code calls the worker through `moorhenInstance.workerCommand` instead of `commandCentre.cootCommand(...)`
 * directly, so that every command has typed arguments, a typed return value, consistent error reporting, and goes
 * through the queue.
 *
 * Conventions:
 *  1. Methods go through `run` (queues the command, throws a CootCommandError naming it if it failed, returns its
 *     result), so callers never have to inspect a WorkerResponse. A few older methods, published before this
 *     convention, still return the WorkerResponse; their return type is kept to avoid breaking callers.
 *  2. Methods return the typed result (e.g. `Promise<number>`), not WorkerResponse.
 *  3. Every method takes `options?: WorkerCommandOptions` last: `squashKey` (only the latest waiting command with
 *     the key is sent) and `journal` (override the method's default for adding it to the history).
 *  4. A method that changes a molecule's atoms reports it (`changesMolecules`), so that the molecule is backed up
 *     with its journal entry; callers redraw as before.
 *  5. Callers that want to tell the user (snackbar, modal) catch CootCommandError; everything else lets it
 *     propagate so the failure at least reaches the console with the command name.
 *  6. Commands chosen at run time (user scripts, keyboard shortcuts) use the generic `command` method.
 */
import type { libcootApi } from "@/types/libcoot";
import type { privateer } from "@/types/privateer";
import type { MapUnitCellGrid } from "@/WebGPUComponents/mapContour/mapContourBox";
import { throwIfCootFailed, throwIfModelNotReplaced } from "./CootCommandError";
import type { WorkerResponse } from "./MoorhenCommandCentre";
import { WorkerQueue } from "./WorkerQueue";
import type { WorkerCommandOptions } from "./WorkerQueue";

export type { WorkerCommandOptions, WorkerQueueEntry, WorkerQueueStatus, WorkerTransport } from "./WorkerQueue";

/** How the worker returns a map contour: lines, lit lines or a solid surface */
export type MapContourMeshType = "lines_mesh" | "lit_lines_mesh" | "mesh_perm";

/** A map contour as returned by the worker, ready for `appendOtherData` */
export type MapContourMesh = {
    prim_types: string[][];
    vert_tri: number[][][];
    norm_tri: number[][][];
    col_tri: number[][][];
    idx_tri: number[][][];
    [key: string]: unknown;
};

export type CootValidationData = {
    chainId: string;
    seqNum: number;
    restype: string;
    value: number;
}[];

export type ResidueValidationData = {
    seqNum: number;
    insCode?: string;
    resName?: string;
} & Record<string, number | null>;

export type ValidationData = Record<string, ResidueValidationData[]>;

/** An atom as the selection contacts give it (wasm_src/selection-contacts.h). */
export type CootContactAtom = {
    /** Relative to the molecule analysed, e.g. "//A/45/NZ" */
    cid: string;
    chainId: string;
    resNo: number;
    insCode: string;
    resName: string;
    atomName: string;
    altLoc: string;
    xyz: [number, number, number];
};

/** A molecule made by make_merged_molecule, and where each of its chains came from. */
export type MergedMolecule = {
    imol: number;
    chains: { chainId: string; imol: number; sourceChainId: string }[];
};

export type SelectionHBond = {
    /** Null when the bond was found from its hydrogen only (McDonald & Thornton) */
    donor: CootContactAtom | null;
    hydrogen: CootContactAtom | null;
    acceptor: CootContactAtom;
    /** H...A when the bond has its hydrogen, else D...A */
    distance: number;
    /** The selection the donor is in */
    donorSelection: 1 | 2;
};

export type SaltBridge = {
    /** From the first selection */
    atom1: CootContactAtom;
    /** From the second selection */
    atom2: CootContactAtom;
    distance: number;
    /** The charge of atom1; atom2 has the opposite one */
    charge1: -1 | 1;
};

/** One XH-π interaction found by XPID (checkout/xpid_moorhen/interface.h). */
export type XhpiInteraction = {
    pdb: string;
    model: string;
    pi_chain: string;
    pi_res: string;
    pi_id: number;
    pi_seqid: string;
    pi_ring: string;
    X_chain: string;
    X_res: string;
    X_id: number;
    X_seqid: string;
    X_atom: string;
    H_atom: string;
    dist_X_Pi: number;
    is_plevin: number;
    is_hudson: number;
    remark: string;
    pi_center_x: number;
    pi_center_y: number;
    pi_center_z: number;
    X_xyz_x: number;
    X_xyz_y: number;
    X_xyz_z: number;
    method: string;
    theta: number;
    angle_xh_pi: number;
    angle_xpcn: number;
    proj_dist: number;
} & Record<string, string | number | null>;

/** A refinement step's status (-2 while Coot wants more cycles) and the moving atoms' bonds mesh */
export type StatusInstancedMeshPair = {
    status: number;
    mesh: libcootApi.InstancedMeshJS;
};

/** R-factors after a map update, and the rail points earned */
export type RFactorStats = {
    r_factor: number;
    free_r_factor: number;
    rail_points_total: number;
    rail_points_new: number;
};

/** merge_molecules' raw result: `first` is 1 if a merge happened; `second` is an embind vector handle, not usable here */
export type MergeMoleculesResult = {
    first: number;
    second: unknown;
};

/** A residue and the slice slicendice put it in */
export type SliceNDiceResidue = {
    residue: string;
    slice: number;
};

/** Molecules, coordinates, model building, refinement, superposition, ligands, dictionaries and undo/redo */

/** MTZ columns to read a map from (and, for structure factors, the observed data); as `moorhen.selectedMtzColumns` */
export type MtzColumns = {
    F?: string;
    PHI?: string;
    Fobs?: string;
    SigFobs?: string;
    FreeR?: string;
    isDifference?: boolean;
    useWeight?: boolean;
    calcStructFact?: boolean;
};

/** One point of a Fourier shell correlation curve */
export type FscPoint = { x: number; y: number };

/**
 * The bond drawing arguments, in the order Coot's get_bonds_mesh_instanced takes them after the molecule (and the
 * selection), as MoorhenMoleculeRepresentation.getBondArgs makes them.
 */
export type BondMeshArgs = [
    mode: string,
    isDarkBackground: boolean,
    bondWidth: number,
    atomRadiusToBondWidthRatio: number,
    showAniso: boolean,
    showOrtep: boolean,
    showAnisoAsEmpty: boolean,
    drawHydrogens: boolean,
    smoothness: number,
];

/** How the worker returns a bonds mesh: instanced as is, or with its spheres as perfect (impostor) spheres */
/** `instanced_mesh_bonds_only`: the bond cylinders without the atoms (links between two representations) */
export type BondMeshType = "instanced_mesh" | "instanced_mesh_perfect_spheres" | "instanced_mesh_bonds_only";

/** A mesh file format the exporters write: binary glTF, Wavefront OBJ or 3MF (its 3dmodel.model XML) */
export type MeshFileType = "gltf" | "obj" | "3mf";

/** A colour given to a selection, as ColourRule.getUserDefinedColours makes them (RGBA 0-1) */
export type SelectionColour = { cid: string; rgba: number[] };

/** One symmetry mate, as the worker returns get_symmetry_with_matrices */
export type SymmetryMateJS = {
    x: number;
    y: number;
    z: number;
    asString: string;
    isym: number;
    us: number;
    ws: number;
    vs: number;
    /** The transform of the mate, 4x4 */
    matrix: number[][];
};

/** A MetaBalls mesh and what picking it needs (returnType "PickableMeshPerm") */
export type PickableMeshJS = {
    mesh: libcootApi.SimpleMeshJS;
    pick_info: {
        influence_weights: Float32Array;
        influence_index_offsets: Uint32Array;
        influence_point_indexes: Uint32Array;
        pick_points: number[][];
    };
};

/** A file the glTF refers to (buffers, images), by the name it uses */
export type GltfSidecar = { name: string; data: Uint8Array };

/** One material's worth of an imported glTF, as flat arrays */
export type GltfGroupJS = {
    vertices: Float32Array;
    normals: Float32Array;
    colours: Float32Array;
    indices: Uint32Array;
    /** Empty when this material's geometry carried no coordinates */
    texCoords: Float32Array;
    /** The glTF material index, or -1 */
    material: number;
};

/** An imported glTF, one group per material. `status` 0: Coot could not read it, and `name` says why. */
export type GltfGroupsJS = { status: number; name: string; groups: GltfGroupJS[] };

/**
 * Wrapper allowing the execution of web worker commands.
 *
 * It is not destined to be constructed directly, but attached to the
 * `moorhenInstance` as `moorhenInstance.workerCommand` and used as
 * `moorhenInstance.workerCommand.command_name(params)`.
 *
 * One fully typed method per command, with proper argument and return types. Commands are queued and sent to the
 * worker one at a time (see WorkerQueue.ts). You can open a github issue or PR for any command you need wrapped;
 * meanwhile {@link WorkerQueue.command} runs any command through the queue.
 */
export class WorkerWrapper extends WorkerQueue {
    /**
     * The residue types of a molecule for which Coot has no dictionary (no restraints in its
     * geometry store): such residues are drawn from guessed bonds and cannot be refined.
     */
    async get_residue_names_with_no_dictionary(imol: number, options?: WorkerCommandOptions): Promise<string[]> {
        return this.run<string[]>({ command: "get_residue_names_with_no_dictionary", commandArgs: [imol], returnType: "string_array" }, false, options);
    }

    /**
     * Make a temporary molecule holding the atoms of `cid1` in molecule `imol1` and of `cid2` in
     * `imol2`, so that analyses of one molecule (H-bonds, salt bridges, XH-π, FLEV...) can look
     * across two. The first selection keeps its chain ids; a chain of the second gets a new id if
     * the first already uses its own (`chains` says where each came from). Residue numbers are
     * kept. Delete it with {@link delete_merged_molecule} when done.
     *
     * @param imol1 - The molecule of the first selection.
     * @param cid1 - The first selection; several CIDs can be joined with "||".
     * @param imol2 - The molecule of the second selection.
     * @param cid2 - The second selection.
     */
    async make_merged_molecule(imol1: number, cid1: string, imol2: number, cid2: string, options?: WorkerCommandOptions): Promise<MergedMolecule> {
        return this.runJson<MergedMolecule>("make_merged_molecule_json", [imol1, cid1, imol2, cid2], options);
    }

    /**
     * Delete a molecule made by {@link make_merged_molecule}, and any closed molecules after it,
     * so that their indices are reused.
     */
    async delete_merged_molecule(imol: number, options?: WorkerCommandOptions): Promise<void> {
        await this.run<number>({ command: "delete_merged_molecule", commandArgs: [imol], returnType: "status" }, false, options);
    }

    /**
     * Hydrogen bonds between two selections of a molecule. The second selection never includes
     * atoms of the first, so "/*" as the second means "everything else".
     *
     * @param mcdonaldAndThornton - Use explicit hydrogens (McDonald & Thornton). Otherwise donors and
     * acceptors come from the dictionaries and no hydrogens are needed.
     */
    async get_h_bonds_between(imol: number, cid1: string, cid2: string, mcdonaldAndThornton: boolean = false, options?: WorkerCommandOptions): Promise<SelectionHBond[]> {
        return this.runJson<SelectionHBond[]>("get_h_bonds_between_json", [imol, cid1, cid2, mcdonaldAndThornton], options);
    }

    /**
     * Salt bridges between two selections of a molecule: oppositely charged N / O / S atoms within
     * `maxDistance`, once per pair of charged groups. Standard residues use a fixed table, other
     * residues the formal charges of their dictionaries. "/*" as the second selection means
     * "everything else".
     */
    async get_salt_bridges(imol: number, cid1: string, cid2: string, maxDistance: number = 4.0, options?: WorkerCommandOptions): Promise<SaltBridge[]> {
        return this.runJson<SaltBridge[]>("get_salt_bridges_json", [imol, cid1, cid2, maxDistance], options);
    }

    /**
     * XH-π interactions in a molecule, by XPID. XPID adds hydrogens from the monomer library, so
     * dictionaries it would not find there (ligands) are passed by comp id.
     *
     * @param coordString - Analyse these coordinates (e.g. the molecule's gemmi structure as a string) instead of
     * Coot's copy of the molecule.
     */
    async detect_xhpi_interactions(
        imol: number,
        ligandDictionaries: Record<string, string> = {},
        coordString: string | null = null,
        options?: WorkerCommandOptions
    ): Promise<XhpiInteraction[]> {
        return this.runJson<XhpiInteraction[]>("shim_detect_xhpi_interactions", [imol, ligandDictionaries, coordString], options);
    }

    /**
     * Coot's 2D ligand environment diagram (FLEV) as SVG; empty when Coot cannot draw it. The
     * ligand's dictionary must be loaded.
     *
     * @param residueCid - The ligand residue, e.g. "//B/1".
     */
    async get_svg_for_2d_ligand_environment_view(imol: number, residueCid: string, addKey: boolean = false, options?: WorkerCommandOptions): Promise<string> {
        return this.run<string>(
            {
                command: "get_svg_for_2d_ligand_environment_view",
                commandArgs: [imol, residueCid, addKey],
                returnType: "string",
            },
            false,
            options
        );
    }

    /**
     * Contour a map in a sphere.
     *
     * @param imol - The map molecule number.
     * @param centre - Centre of the sphere, world coordinates.
     * @param radius - Radius of the sphere, in Å.
     * @param contourLevel - Contour level, in map units (difference maps are contoured at ±level).
     * @param meshType - Lines, lit lines or solid surface.
     * @param options - `squashKey`: only the latest contour with this key is drawn (see {@link WorkerCommandOptions}).
     */
    async get_map_contours_mesh(
        imol: number,
        centre: [number, number, number],
        radius: number,
        contourLevel: number,
        meshType: MapContourMeshType,
        options?: WorkerCommandOptions
    ): Promise<MapContourMesh> {
        return this.runCoot(
            {
                command: "get_map_contours_mesh",
                commandArgs: [imol, ...centre, radius, contourLevel],
                returnType: meshType,
            },
            false,
            options
        );
    }

    /**
     * Contour a map in a sphere, coloured by the values of another map.
     *
     * @param imol - The map molecule number.
     * @param imolForColours - The map whose values colour the contour.
     * @param centre - Centre of the sphere, world coordinates.
     * @param radius - Radius of the sphere, in Å.
     * @param contourLevel - Contour level, in map units.
     * @param otherMapMin - Value of the colouring map at the start of the colour ramp.
     * @param otherMapMax - Value of the colouring map at the end of the colour ramp.
     * @param meshType - Lines, lit lines or solid surface.
     * @param invertColourRamp - Reverse the colour ramp.
     * @param options - `squashKey`: only the latest contour with this key is drawn (see {@link WorkerCommandOptions}).
     */
    async get_map_contours_mesh_using_other_map_for_colours(
        imol: number,
        imolForColours: number,
        centre: [number, number, number],
        radius: number,
        contourLevel: number,
        otherMapMin: number,
        otherMapMax: number,
        meshType: MapContourMeshType,
        invertColourRamp: boolean = false,
        options?: WorkerCommandOptions
    ): Promise<MapContourMesh> {
        return this.run<MapContourMesh>(
            {
                command: "get_map_contours_mesh_using_other_map_for_colours",
                commandArgs: [imol, imolForColours, ...centre, radius, contourLevel, otherMapMin, otherMapMax, invertColourRamp],
                returnType: meshType,
            },
            false,
            options
        );
    }
    /**
     * Contour a map in a sphere, coloured by the values of another map along a gradient. Sets Coot's colour map (one
     * for all maps) and contours in one worker command, so that two maps coloured with different gradients cannot
     * use each other's.
     *
     * @param gradient - The colours from `otherMapMin` to `otherMapMax`, as the gradient picker gives them (stops
     * 0-1, colours 0-255).
     * @param options - `squashKey`: only the latest contour with this key is drawn (see {@link WorkerCommandOptions}).
     */
    async get_map_contours_mesh_coloured_by_other_map(
        gradient: [number, [number, number, number]][],
        imol: number,
        imolForColours: number,
        centre: [number, number, number],
        radius: number,
        contourLevel: number,
        otherMapMin: number,
        otherMapMax: number,
        meshType: MapContourMeshType,
        invertColourRamp: boolean = false,
        options?: WorkerCommandOptions
    ): Promise<MapContourMesh> {
        return this.run<MapContourMesh>(
            {
                command: "shim_get_map_contours_mesh_coloured_by_other_map",
                commandArgs: [gradient, imol, imolForColours, ...centre, radius, contourLevel, otherMapMin, otherMapMax, invertColourRamp],
                returnType: meshType,
            },
            false,
            options
        );
    }
    /**
     * Sets the maximum number of vertices allowed for simple mesh rendering in Coot.
     * This parameter controls the complexity of meshes that can be displayed, affecting
     * both rendering performance and visual quality.
     *
     * @param maxVertices - The maximum number of vertices allowed for simple meshes.
     *                     Default is 1,000,000,000. Higher values allow more detailed
     *                     meshes but may impact performance.
     */
    async set_max_number_of_simple_mesh_vertices(maxVertices: number = 1000000000, options?: WorkerCommandOptions): Promise<WorkerResponse> {
        return await this.enqueue(
            {
                command: "set_max_number_of_simple_mesh_vertices",
                commandArgs: [maxVertices],
                returnType: "void",
            },
            false,
            options
        );
    }

    /**
     * Adds water molecules to the specified molecule using the provided map.
     *
     * @param moleculeMolNo - The molecule number to which water molecules will be added.
     * @param mapMolNo - The map molecule number used for water placement.
     * @returns A promise that resolves to a {@link WorkerResponse} indicating the status of the operation.
     */
    async add_water(moleculeMolNo, mapMolNo, options?: WorkerCommandOptions): Promise<WorkerResponse> {
        return await this.enqueue(
            {
                command: "add_waters",
                commandArgs: [moleculeMolNo, mapMolNo],
                returnType: "number",
                changesMolecules: [moleculeMolNo],
            },
            true,
            options
        );
    }

    /**
     * Sets the sigma cutoff value for adding water molecules.
     *
     * @param sigma - The sigma cutoff threshold used to determine water placement criteria.
     * @returns A promise that resolves to a {@link WorkerResponse} indicating the status of the operation.
     */
    async set_add_waters_sigma_cutoff(sigma: number, options?: WorkerCommandOptions): Promise<WorkerResponse> {
        return await this.enqueue(
            {
                command: "set_add_waters_sigma_cutoff",
                commandArgs: [sigma],
                returnType: "void",
            },
            true,
            options
        );
    }

    /**
     * Removes dust artifacts from the specified map.
     *
     * This method sends a 'dedust_map' command to the Coot backend, which processes the map
     * identified by the given `imol` parameter to eliminate dust or noise artifacts.
     *
     * @param imol - The identifier of the map to be dedusted.
     */
    async dedust_map(imol, options?: WorkerCommandOptions): Promise<WorkerResponse> {
        return await this.enqueue(
            {
                command: "dedust_map",
                commandArgs: [imol],
                returnType: "number",
            },
            true,
            options
        );
    }

    /**
     * Retrieves density fit analysis data for a molecule against a selected map.
     * Density fit values represent the average map value at atomic centres and can be
     * converted to Z-scores by dividing by the map RMS.
     *
     * @param imol - The molecule identifier for which to analyze density fit.
     * @param selectedMap - The map to use for density fit analysis.
     * @param mapRMS - Optional map RMS value to convert density fit values to Z-scores.
     * @returns A promise that resolves to {@link CootValidationData} containing the density fit analysis results.
     */
    async getDensityFitAnalysis(imol, selectedMap, mapRMS?: number, options?: WorkerCommandOptions): Promise<CootValidationData> {
        const DensityData = this.enqueue(
            {
                command: "density_fit_analysis",
                returnType: "validation_data",
                commandArgs: [imol, selectedMap],
                needsMapData: true,
            },
            false,
            options
        );
        const data = (await DensityData).data.result.result as CootValidationData;
        if (mapRMS !== undefined) {
            data.forEach(item => {
                if (item.value !== null) {
                    item.value = item.value * mapRMS;
                }
            });
        }
        return data;
    }

    /**
     * Retrieves density correlation analysis data for a molecule against a selected map.
     *
     * @param imol - The molecule identifier for which to analyze density correlation.
     * @param selectedMap - The map to use for density correlation analysis.
     * @returns A promise that resolves to {@link CootValidationData} containing the density correlation analysis results.
     */
    async getDensityCorrelationAnalysis(imol, selectedMap, options?: WorkerCommandOptions): Promise<CootValidationData> {
        const DensityData = this.enqueue(
            {
                command: "density_correlation_analysis",
                returnType: "validation_data",
                commandArgs: [imol, selectedMap],
                needsMapData: true,
            },
            false,
            options
        );
        return (await DensityData).data.result.result as CootValidationData;
    }

    /**
     * Retrieves geometric validation data for a molecule.
     *
     * @param imol - The molecule identifier for which to retrieve validation data.
     * @returns A promise that resolves to {@link ValidationData} containing the geometric validation results organized by chain.
     */
    async getGeoValidationData(imol, options?: WorkerCommandOptions): Promise<ValidationData> {
        const newValidationData = this.enqueue(
            {
                command: "get_validation",
                commandArgs: [imol as number],
                returnType: "string",
            },
            false,
            options
        );
        const newValidationDataResult = await newValidationData;

        // console.log("getGeoValidationData: command result", newValidationDataResult.data.result);
        if (newValidationDataResult.data.result.status !== "Completed" ) {
            console.warn(`getGeoValidationData: command did not complete successfully. Status: ${newValidationDataResult.data.result.status}`);
            return {} as ValidationData;
        }
        return JSON.parse(newValidationDataResult.data.result.result) as ValidationData;

    }

    /**
     * Retrieves per-residue B-factor validation data for a molecule.
     *
     * For each residue it provides the average B-factor of the main chain
     * atoms and the average B-factor of the side chain atoms.
     *
     * @param imol - The molecule identifier for which to retrieve B-factor data.
     * @returns A promise that resolves to {@link ValidationData} containing the
     * per-residue B-factor averages organized by chain.
     */
    async getBValidationData(imol, options?: WorkerCommandOptions): Promise<ValidationData> {
        const newValidationData = this.enqueue(
            {
                command: "get_B_validation",
                commandArgs: [imol as number],
                returnType: "string",
            },
            false,
            options
        );
        return JSON.parse((await newValidationData).data.result.result) as ValidationData;
    }

    /**
     * Retrieves Q-score validation data for a model against a selected map.
     *
     * @param selectedModel - The model molecule identifier to score.
     * @param selectedMap - The map to use for Q-score calculation.
     * @returns The Q-score of each residue.
     */
    async getQScore(selectedModel: number, selectedMap: number, options?: WorkerCommandOptions): Promise<libcootApi.ValidationInformationJS[]> {
        return this.runCoot({ command: "get_q_score", commandArgs: [selectedModel, selectedMap], returnType: "validation_data" }, false, options);
    }

    async getPeptideOmegaAnalysis(selectedModel, options?: WorkerCommandOptions): Promise<CootValidationData> {
        const result = this.enqueue(
            {
                command: "peptide_omega_analysis",
                returnType: "validation_data",
                commandArgs: [selectedModel],
            },
            false,
            options
        );
        return (await result).data.result.result as CootValidationData;
    }

    async get_map_bounding_sphere(imol: number, thresold: number, options?: WorkerCommandOptions): Promise<{ center: [number, number, number]; radius: number }> {
        const results = await this.runCoot(
            { command: "get_map_bounding_sphere", commandArgs: [imol, thresold], returnType: "status" },
            false,
            options
        );
        return { center: [results.position[0], results.position[1], results.position[2]], radius: results.value };
    }

    async get_pdb_from_smiles(smiles: string, name: string, conformers: number, iterations: number, options?: WorkerCommandOptions): Promise<string> {
        const response = (await this.enqueue(
            {
                command: "smiles_to_pdb",
                commandArgs: [smiles, name, conformers, iterations],
                returnType: "str_str_pair",
            },
            true,
            options
        )) as WorkerResponse<libcootApi.PairType<string, string>>;

        const result = response.data.result.result.second;
        console.log("pdb from smile", result);
        return result;
    }

    // ---- Molecules: coordinates, editing, refinement, ligands ----

    // ---- Reading and writing coordinates ----

    /**
     * Read coordinates (PDB, mmCIF...) into a new molecule. Journalled by default.
     * @returns `first`: the new molecule number (-1 on failure); `second`: the format read.
     */
    async read_coords_string(coordData: string, name: string, options?: WorkerCommandOptions): Promise<libcootApi.PairType<number, string>> {
        return this.runCoot({ command: "read_coords_string", commandArgs: [coordData, name], returnType: "status" }, true, options);
    }

    /**
     * Replace a molecule's model by the one in a coordinates string. Journalled by default.
     * @throws {CootCommandError} if Coot did not take the new model (it could not read the string): the molecule
     * keeps its atoms.
     */
    async replace_molecule_by_model_from_string(imol: number, coordData: string, options?: WorkerCommandOptions): Promise<void> {
        const status: number = await this.runCoot(
            { command: "replace_molecule_by_model_from_string", commandArgs: [imol, coordData], returnType: "status", changesMolecules: [imol] },
            true,
            options
        );
        throwIfModelNotReplaced(status);
    }

    /** The molecule as PDB file contents */
    async molecule_to_PDB_string(imol: number, options?: WorkerCommandOptions): Promise<string> {
        return this.runCoot({ command: "molecule_to_PDB_string", commandArgs: [imol], returnType: "string" }, false, options);
    }

    /** The molecule as mmCIF file contents, written by mmdb */
    async molecule_to_mmCIF_string(imol: number, options?: WorkerCommandOptions): Promise<string> {
        return this.runCoot({ command: "molecule_to_mmCIF_string", commandArgs: [imol], returnType: "string" }, false, options);
    }

    /** The molecule as mmCIF file contents, written by gemmi */
    async molecule_to_mmCIF_string_with_gemmi(imol: number, options?: WorkerCommandOptions): Promise<string> {
        return this.runCoot({ command: "molecule_to_mmCIF_string_with_gemmi", commandArgs: [imol], returnType: "string" }, false, options);
    }

    /** Read coordinates with gemmi (true) or mmdb. Journalled by default. */
    async set_use_gemmi(useGemmi: boolean, options?: WorkerCommandOptions): Promise<void> {
        return this.runCoot({ command: "set_use_gemmi", commandArgs: [useGemmi], returnType: "status" }, true, options);
    }

    // Coot's undo, redo and set_make_backups have no method here: undo and redo are Moorhen's own
    // (InstanceManager/StructureHistory.ts), and Coot is built to make no backup of a molecule
    // (patches/coot-no-backups.patch), which set_make_backups never turned off.

    /**
     * Convert a small-molecule CIF to an mmCIF model and its dictionary. Journalled by default.
     * @returns `first`: the mmCIF coordinates; `second`: the dictionary.
     */
    async SmallMoleculeCifToMMCif(coordData: string, options?: WorkerCommandOptions): Promise<libcootApi.PairType<string, string>> {
        return this.run<libcootApi.PairType<string, string>>(
            { command: "SmallMoleculeCifToMMCif", commandArgs: [coordData], returnType: "str_str_pair" },
            true,
            options
        );
    }

    /**
     * Convert MOL file contents to PDB coordinates and a dictionary (RDKit). Journalled by default.
     * @param nConformers - Conformers to generate.
     * @param nIterations - Minimisation iterations.
     * @returns `first`: the PDB coordinates; `second`: the dictionary.
     */
    async mol_text_to_pdb(
        molText: string,
        compId: string,
        nConformers: number,
        nIterations: number,
        keepOrientation: boolean,
        addHydrogens: boolean,
        options?: WorkerCommandOptions
    ): Promise<libcootApi.PairType<string, string>> {
        return this.runCoot(
            {
                command: "mol_text_to_pdb",
                commandArgs: [molText, compId, nConformers, nIterations, keepOrientation, addHydrogens],
                returnType: "str_str_pair",
            },
            true,
            options
        );
    }

    /**
     * Build a biological assembly of a structure (gemmi) and read it as a new molecule. Journalled by default.
     * @param assemblyNumber - The assembly's name in the file, e.g. "1".
     * @returns `first`: the new molecule number; `second`: the format read.
     */
    async generate_assembly(coordData: string, assemblyNumber: string, name: string, options?: WorkerCommandOptions): Promise<libcootApi.PairType<number, string>> {
        return this.run<libcootApi.PairType<number, string>>(
            { command: "shim_generate_assembly", commandArgs: [coordData, assemblyNumber, name], returnType: "status" },
            true,
            options
        );
    }

    /** Header information (title, authors, journal, compound) read from coordinates file contents. Journalled by default. */
    async get_coord_header_info(coordData: string, name: string, options?: WorkerCommandOptions): Promise<libcootApi.headerInfoGemmiJS> {
        return this.run<libcootApi.headerInfoGemmiJS>(
            { command: "get_coord_header_info", commandArgs: [coordData, name], returnType: "header_info_gemmi_t" },
            true,
            options
        );
    }

    /** Header information (title, authors, journal, compound) of a molecule */
    async get_header_info(imol: number, options?: WorkerCommandOptions): Promise<libcootApi.headerInfoJS> {
        return this.runCoot({ command: "get_header_info", commandArgs: [imol], returnType: "header_info_t" }, false, options);
    }

    /** Whether the worker runs the 64-bit (memory64) build */
    async is64bit(options?: WorkerCommandOptions): Promise<boolean> {
        return this.run<boolean>({ command: "is64bit", commandArgs: [], returnType: "boolean" }, false, options);
    }

    // ---- Molecules ----

    /** Close a molecule (or map). Journalled by default; pass `journal: false` for temporary molecules. */
    async close_molecule(imol: number, options?: WorkerCommandOptions): Promise<number> {
        return this.runCoot({ command: "close_molecule", commandArgs: [imol], returnType: "status" }, true, options);
    }

    /** Remove the last molecule, so that its number is reused (for ephemeral molecules). Journalled by default. */
    async pop_back(options?: WorkerCommandOptions): Promise<void> {
        return this.runCoot({ command: "pop_back", commandArgs: [], returnType: "status" }, true, options);
    }

    /** Delete closed molecules at the end of the list, so that their numbers are reused */
    async end_delete_closed_molecules(options?: WorkerCommandOptions): Promise<void> {
        return this.runCoot({ command: "end_delete_closed_molecules", commandArgs: [], returnType: "void" }, false, options);
    }

    /** Copy a selection into a new molecule; returns its number. Journalled by default. */
    async copy_fragment_using_cid(imol: number, cid: string, options?: WorkerCommandOptions): Promise<number> {
        return this.runCoot({ command: "copy_fragment_using_cid", commandArgs: [imol, cid], returnType: "status" }, true, options);
    }

    /**
     * Copy a selection into a new molecule to be refined (with its neighbours as fixed atoms); returns its number.
     * @param cid - The selection; several CIDs can be joined with "||".
     */
    async copy_fragment_for_refinement_using_cid(imol: number, cid: string, options?: WorkerCommandOptions): Promise<number> {
        return this.runCoot({ command: "copy_fragment_for_refinement_using_cid", commandArgs: [imol, cid], returnType: "int" }, false, options);
    }

    /** Replace the atoms of `cid` in molecule `imol` by those of `imolFragment`. Journalled by default. */
    async replace_fragment(imol: number, imolFragment: number, cid: string, options?: WorkerCommandOptions): Promise<number> {
        return this.runCoot(
            { command: "replace_fragment", commandArgs: [imol, imolFragment, cid], returnType: "status", changesMolecules: [imol] },
            true,
            options
        );
    }

    /**
     * Merge molecules into `imol`. Journalled by default.
     * @param otherImols - The molecules to merge in, colon-separated, e.g. "2:3:4".
     */
    async merge_molecules(imol: number, otherImols: string, options?: WorkerCommandOptions): Promise<MergeMoleculesResult> {
        return this.runCoot(
            { command: "merge_molecules", commandArgs: [imol, otherImols], returnType: "merge_molecules_return", changesMolecules: [imol] },
            true,
            options
        );
    }

    /** Split a multi-model molecule into one new molecule per model; returns their numbers */
    async split_multi_model_molecule(imol: number, options?: WorkerCommandOptions): Promise<number[]> {
        return this.runCoot({ command: "split_multi_model_molecule", commandArgs: [imol], returnType: "int_array" }, false, options);
    }

    /**
     * Change the id of a chain (or of a residue range in it).
     * @returns `first`: -1 on a conflict, 1 on success, 0 if nothing was done; `second`: a message.
     */
    async change_chain_id(
        imol: number,
        fromChainId: string,
        toChainId: string,
        useResnoRange: boolean,
        startResNo: number,
        endResNo: number,
        options?: WorkerCommandOptions
    ): Promise<libcootApi.PairType<number, string>> {
        return this.runCoot(
            {
                command: "change_chain_id",
                commandArgs: [imol, fromChainId, toChainId, useResnoRange, startResNo, endResNo],
                returnType: "pair_int_str",
                changesMolecules: [imol],
            },
            false,
            options
        );
    }

    /** Move the molecule so that its centre is at (x, y, z); 1 on success */
    async move_molecule_to_new_centre(imol: number, x: number, y: number, z: number, options?: WorkerCommandOptions): Promise<number> {
        return this.runCoot({ command: "move_molecule_to_new_centre", commandArgs: [imol, x, y, z], returnType: "int", changesMolecules: [imol] }, false, options);
    }

    /**
     * The atom nearest the screen centre among the given molecules.
     * @param imols - Colon-separated molecule numbers, e.g. "2:3:4".
     * @returns `first`: the molecule number (-1 if none); `second`: the atom CID.
     */
    async get_active_atom(x: number, y: number, z: number, imols: string, options?: WorkerCommandOptions): Promise<libcootApi.PairType<number, string>> {
        return this.runCoot({ command: "get_active_atom", commandArgs: [x, y, z, imols], returnType: "int_string_pair" }, false, options);
    }

    /**
     * The residues within `maxDist` of a selection, as a "||"-separated CID.
     * @param maxDist - Distance in Å.
     */
    async get_neighbours_cid(imol: number, cid: string, maxDist: number, options?: WorkerCommandOptions): Promise<string> {
        return this.runCoot({ command: "get_neighbours_cid", commandArgs: [imol, cid, maxDist], returnType: "status" }, false, options);
    }

    /** The molecule's diameter, in Å */
    async get_molecule_diameter(imol: number, options?: WorkerCommandOptions): Promise<number> {
        return this.runCoot({ command: "get_molecule_diameter", commandArgs: [imol], returnType: "int" }, false, options);
    }

    async get_number_of_atoms(imol: number, options?: WorkerCommandOptions): Promise<number> {
        return this.runCoot({ command: "get_number_of_atoms", commandArgs: [imol], returnType: "int" }, false, options);
    }

    /** Groups of NCS-related chain ids */
    async get_ncs_related_chains(imol: number, options?: WorkerCommandOptions): Promise<string[][]> {
        return this.runCoot({ command: "get_ncs_related_chains", commandArgs: [imol], returnType: "string_array_array" }, false, options);
    }

    async model_has_glycans(imol: number, options?: WorkerCommandOptions): Promise<boolean> {
        return this.runCoot({ command: "model_has_glycans", commandArgs: [imol], returnType: "boolean" }, false, options);
    }

    /** Residues that miss atoms of their dictionary */
    async residues_with_missing_atoms(imol: number, options?: WorkerCommandOptions): Promise<libcootApi.ResidueSpecJS[]> {
        return this.runCoot({ command: "residues_with_missing_atoms", commandArgs: [imol], returnType: "residue_specs" }, false, options);
    }


    /**
     * Split a molecule into domains (slicendice).
     * @param method - "kmeans", "agglomerative", "birch" or "pae".
     * @param paeContents - The PAE file contents for "pae", else "".
     */
    async slicendice_slice(imol: number, nClusters: number, method: string, paeContents: string, options?: WorkerCommandOptions): Promise<SliceNDiceResidue[]> {
        return this.runCoot(
            { command: "slicendice_slice", commandArgs: [imol, nClusters, method, paeContents], returnType: "vector_pair_string_int" },
            false,
            options
        );
    }

    // ---- Editing ----

    /**
     * Delete a selection. Journalled by default.
     * @param scope - "ATOM", "WATER", "RESIDUE", "CHAIN", "MOLECULE" or "LITERAL".
     * @returns `first`: 1 on success; `second`: the molecule's atom count afterwards.
     */
    async delete_using_cid(imol: number, cid: string, scope: string, options?: WorkerCommandOptions): Promise<libcootApi.PairType<number, number>> {
        return this.runCoot(
            { command: "delete_using_cid", commandArgs: [imol, cid, scope], returnType: "status", changesMolecules: [imol] },
            true,
            options
        );
    }

    /** Add hydrogens to a molecule. Journalled by default. */
    async add_hydrogen_atoms(imol: number, options?: WorkerCommandOptions): Promise<number> {
        return this.runCoot({ command: "add_hydrogen_atoms", commandArgs: [imol], returnType: "status", changesMolecules: [imol] }, true, options);
    }

    /** Delete a molecule's hydrogens. Journalled by default. */
    async delete_hydrogen_atoms(imol: number, options?: WorkerCommandOptions): Promise<number> {
        return this.runCoot({ command: "delete_hydrogen_atoms", commandArgs: [imol], returnType: "status", changesMolecules: [imol] }, true, options);
    }

    /**
     * Flip the peptide of an atom's residue. Journalled by default.
     * @param atomCid - e.g. "//A/15/C".
     */
    async flipPeptide_cid(imol: number, atomCid: string, altConf: string, options?: WorkerCommandOptions): Promise<number> {
        return this.runCoot(
            { command: "flipPeptide_cid", commandArgs: [imol, atomCid, altConf], returnType: "status", changesMolecules: [imol] },
            true,
            options
        );
    }

    /** Rotate a side chain by 180° about its last chi. Journalled by default. */
    async side_chain_180(imol: number, atomCid: string, options?: WorkerCommandOptions): Promise<number> {
        return this.runCoot({ command: "side_chain_180", commandArgs: [imol, atomCid], returnType: "status", changesMolecules: [imol] }, true, options);
    }

    /**
     * JED-flip the ligand or side chain at an atom. Journalled by default.
     * @param invertSelection - Move the larger fragment instead.
     * @returns A message if there was a problem, else "".
     */
    async jed_flip(imol: number, atomCid: string, invertSelection: boolean, options?: WorkerCommandOptions): Promise<string> {
        return this.runCoot(
            { command: "jed_flip", commandArgs: [imol, atomCid, invertSelection], returnType: "status", changesMolecules: [imol] },
            true,
            options
        );
    }

    /** Flip a ligand around its eigenvectors (the next of its orientations each call). Journalled by default. */
    async eigen_flip_ligand(imol: number, cid: string, options?: WorkerCommandOptions): Promise<void> {
        return this.runCoot({ command: "eigen_flip_ligand", commandArgs: [imol, cid], returnType: "status", changesMolecules: [imol] }, true, options);
    }

    /** Convert a peptide between cis and trans. Journalled by default. */
    async cis_trans_convert(imol: number, atomCid: string, options?: WorkerCommandOptions): Promise<number> {
        return this.runCoot({ command: "cis_trans_convert", commandArgs: [imol, atomCid], returnType: "status", changesMolecules: [imol] }, true, options);
    }

    /** Add an alternative conformation to the residue(s) of a selection. Journalled by default. */
    async add_alternative_conformation(imol: number, cid: string, options?: WorkerCommandOptions): Promise<number> {
        return this.runCoot(
            { command: "add_alternative_conformation", commandArgs: [imol, cid], returnType: "status", changesMolecules: [imol] },
            true,
            options
        );
    }

    /** Add a residue after (or before) a terminal residue, fitted to the refinement map. Journalled by default. */
    async add_terminal_residue_directly_using_cid(imol: number, residueCid: string, options?: WorkerCommandOptions): Promise<number> {
        return this.runCoot(
            { command: "add_terminal_residue_directly_using_cid", commandArgs: [imol, residueCid], returnType: "status", changesMolecules: [imol] },
            true,
            options
        );
    }

    /**
     * Mutate a residue. Journalled by default.
     * @param newResType - Three-letter code, e.g. "TRP".
     */
    async mutate(imol: number, cid: string, newResType: string, options?: WorkerCommandOptions): Promise<number> {
        return this.runCoot({ command: "mutate", commandArgs: [imol, cid, newResType], returnType: "status", changesMolecules: [imol] }, true, options);
    }

    /**
     * Mutate a nucleotide base, keeping the sugar-phosphate backbone. Journalled by default.
     * @param newBaseType - "A", "C", "G", "T", "U" (or "DA" ...); for DNA "C" becomes "DC".
     * @returns 1 on success, 0 on failure.
     */
    async mutate_base(imol: number, cid: string, newBaseType: string, options?: WorkerCommandOptions): Promise<number> {
        return this.runCoot({ command: "mutate_base", commandArgs: [imol, cid, newBaseType], returnType: "status", changesMolecules: [imol] }, true, options);
    }

    /**
     * Change the type of a residue (e.g. "TYR" to "PTR"), using the dictionary of the new type. Journalled by default.
     * @returns 1 on success, 0 on failure (e.g. no dictionary for the current or the new type).
     */
    async replace_residue(imol: number, cid: string, newResType: string, imolEnc: number, options?: WorkerCommandOptions): Promise<number> {
        return this.runCoot(
            { command: "replace_residue", commandArgs: [imol, cid, newResType, imolEnc], returnType: "status", changesMolecules: [imol] },
            true,
            options
        );
    }

    /** Add the atoms a residue misses (from its dictionary). Journalled by default. */
    async fill_partial_residue(imol: number, chainId: string, resNo: number, insCode: string, options?: WorkerCommandOptions): Promise<number> {
        return this.runCoot(
            { command: "fill_partial_residue", commandArgs: [imol, chainId, resNo, insCode], returnType: "status", changesMolecules: [imol] },
            true,
            options
        );
    }

    /** Fit the best rotamer of a residue into a map. Journalled by default. */
    async auto_fit_rotamer(imol: number, chainId: string, resNo: number, insCode: string, altConf: string, imolMap: number, options?: WorkerCommandOptions): Promise<number> {
        return this.runCoot(
            {
                command: "auto_fit_rotamer",
                commandArgs: [imol, chainId, resNo, insCode, altConf, imolMap],
                returnType: "status",
                changesMolecules: [imol],
            },
            true,
            options
        );
    }

    /** Move a residue to its next rotamer */
    async change_to_next_rotamer(imol: number, residueCid: string, altConf: string, options?: WorkerCommandOptions): Promise<libcootApi.RotamerInfoJS> {
        return this.runCoot({ command: "change_to_next_rotamer", commandArgs: [imol, residueCid, altConf], returnType: "rotamer_info_t", changesMolecules: [imol] }, false, options);
    }

    /** Move a residue to its previous rotamer */
    async change_to_previous_rotamer(imol: number, residueCid: string, altConf: string, options?: WorkerCommandOptions): Promise<libcootApi.RotamerInfoJS> {
        return this.runCoot({ command: "change_to_previous_rotamer", commandArgs: [imol, residueCid, altConf], returnType: "rotamer_info_t", changesMolecules: [imol] }, false, options);
    }

    /** Move a residue to its first (most likely) rotamer */
    async change_to_first_rotamer(imol: number, residueCid: string, altConf: string, options?: WorkerCommandOptions): Promise<libcootApi.RotamerInfoJS> {
        return this.runCoot({ command: "change_to_first_rotamer", commandArgs: [imol, residueCid, altConf], returnType: "rotamer_info_t", changesMolecules: [imol] }, false, options);
    }

    /** Set the occupancy of the atoms of a selection */
    async set_occupancy(imol: number, cid: string, occupancy: number, options?: WorkerCommandOptions): Promise<void> {
        return this.runCoot({ command: "set_occupancy", commandArgs: [imol, cid, occupancy], returnType: "status", changesMolecules: [imol] }, false, options);
    }

    /** Multiply the B-factors of the atoms of a selection by `factor` */
    async multiply_residue_temperature_factors(imol: number, cid: string, factor: number, options?: WorkerCommandOptions): Promise<void> {
        return this.runCoot({ command: "multiply_residue_temperature_factors", commandArgs: [imol, cid, factor], returnType: "status", changesMolecules: [imol] }, false, options);
    }

    /** Move atoms of residues to new positions (e.g. after dragging). Journalled by default. */
    async new_positions_for_residue_atoms(imol: number, movedResidues: (Omit<libcootApi.AtomInfo, "alt_loc"> & { alt_loc?: string })[][], options?: WorkerCommandOptions): Promise<number> {
        return this.run<number>(
            { command: "shim_new_positions_for_residue_atoms", commandArgs: [imol, movedResidues], returnType: "status", changesMolecules: [imol] },
            true,
            options
        );
    }

    // ---- Fitting and refinement ----

    /**
     * Rigid-body fit a selection into a map. Journalled by default.
     * @param cid - The selection; several CIDs can be joined with "||".
     */
    async rigid_body_fit(imol: number, cid: string, imolMap: number, options?: WorkerCommandOptions): Promise<number> {
        return this.runCoot({ command: "rigid_body_fit", commandArgs: [imol, cid, imolMap], returnType: "status", changesMolecules: [imol] }, true, options);
    }

    /**
     * Fit a selection into the refinement map by random jiggling. Journalled by default.
     * @param nTrials - 0 for Coot's default.
     * @param translationScaleFactor - Negative for Coot's default.
     * @returns The fit score; less than -99.9 on failure.
     */
    async fit_to_map_by_random_jiggle_using_cid(imol: number, cid: string, nTrials: number, translationScaleFactor: number, options?: WorkerCommandOptions): Promise<number> {
        return this.runCoot(
            {
                command: "fit_to_map_by_random_jiggle_using_cid",
                commandArgs: [imol, cid, nTrials, translationScaleFactor],
                returnType: "status",
                changesMolecules: [imol],
            },
            true,
            options
        );
    }

    /**
     * Refine the residues around an atom selection against the refinement map. Journalled by default.
     * @param mode - "SINGLE", "TRIPLE", "QUINTUPLE", "HEPTUPLE", "SPHERE", "BIG_SPHERE", "CHAIN" or "ALL".
     * @param nCycles - Refinement cycles.
     */
    async refine_residues_using_atom_cid(imol: number, cid: string, mode: string, nCycles: number, options?: WorkerCommandOptions): Promise<number> {
        return this.runCoot(
            { command: "refine_residues_using_atom_cid", commandArgs: [imol, cid, mode, nCycles], returnType: "status", changesMolecules: [imol] },
            true,
            options
        );
    }

    /** Refine a residue range against the refinement map; 1 if refinement was done. Journalled by default. */
    async refine_residue_range(imol: number, chainId: string, resNoStart: number, resNoEnd: number, nCycles: number, options?: WorkerCommandOptions): Promise<number> {
        return this.runCoot(
            {
                command: "refine_residue_range",
                commandArgs: [imol, chainId, resNoStart, resNoEnd, nCycles],
                returnType: "status",
                changesMolecules: [imol],
            },
            true,
            options
        );
    }

    /** Start refining molecule `imolFragment` (a copy of part of `imolReference`) against a map */
    async init_refinement_of_molecule_as_fragment_based_on_reference(imolFragment: number, imolReference: number, imolMap: number, options?: WorkerCommandOptions): Promise<void> {
        return this.runCoot(
            {
                command: "init_refinement_of_molecule_as_fragment_based_on_reference",
                commandArgs: [imolFragment, imolReference, imolMap],
                returnType: "status",
            },
            false,
            options
        );
    }

    /** Run `nCycles` cycles of the refinement started on a molecule; status -2 means it has not converged yet */
    async refine(imol: number, nCycles: number, options?: WorkerCommandOptions): Promise<StatusInstancedMeshPair> {
        return this.runCoot({ command: "refine", commandArgs: [imol, nCycles], returnType: "status_instanced_mesh_pair", changesMolecules: [imol] }, false, options);
    }

    /** Stop the refinement of a molecule */
    async clear_refinement(imol: number, options?: WorkerCommandOptions): Promise<void> {
        return this.runCoot({ command: "clear_refinement", commandArgs: [imol], returnType: "status" }, false, options);
    }

    /**
     * Restrain an atom to a position and refine (atom dragging).
     * @param nCycles - Refinement cycles; -1 for none (just the mesh).
     * @returns The refined molecule's bonds mesh.
     */
    async add_target_position_restraint_and_refine(
        imol: number,
        atomCid: string,
        x: number,
        y: number,
        z: number,
        nCycles: number,
        options?: WorkerCommandOptions
    ): Promise<libcootApi.InstancedMeshJS> {
        return this.runCoot(
            {
                command: "add_target_position_restraint_and_refine",
                commandArgs: [imol, atomCid, x, y, z, nCycles],
                returnType: "instanced_mesh",
                changesMolecules: [imol],
            },
            false,
            options
        );
    }

    /** Remove the target position restraints of a molecule */
    async clear_target_position_restraints(imol: number, options?: WorkerCommandOptions): Promise<void> {
        return this.runCoot({ command: "clear_target_position_restraints", commandArgs: [imol], returnType: "status" }, false, options);
    }

    /**
     * Minimise the energy of a selection (usually a ligand), without a map; status -2 means it has not converged yet.
     * @param quiet - Less diagnostic output.
     */
    async minimize_energy(
        imol: number,
        cid: string,
        nCycles: number,
        useRamaRestraints: boolean,
        ramaWeight: number,
        useTorsionRestraints: boolean,
        torsionWeight: number,
        quiet: boolean,
        options?: WorkerCommandOptions
    ): Promise<StatusInstancedMeshPair> {
        return this.runCoot(
            {
                command: "minimize_energy",
                commandArgs: [imol, cid, nCycles, useRamaRestraints, ramaWeight, useTorsionRestraints, torsionWeight, quiet],
                returnType: "status_instanced_mesh_pair",
                changesMolecules: [imol],
            },
            false,
            options
        );
    }

    /**
     * Generate local self restraints (Geman-McClure) for residues.
     * @param maxDist - Maximum distance, in Å (e.g. 4.6).
     * @param cid - "||"-separated residue CIDs.
     */
    async generate_local_self_restraints(imol: number, maxDist: number, cid: string, options?: WorkerCommandOptions): Promise<void> {
        return this.runCoot({ command: "generate_local_self_restraints", commandArgs: [imol, maxDist, cid], returnType: "status" }, false, options);
    }

    /** Remove the extra restraints of a molecule */
    async clear_extra_restraints(imol: number, options?: WorkerCommandOptions): Promise<void> {
        return this.runCoot({ command: "clear_extra_restraints", commandArgs: [imol], returnType: "status" }, false, options);
    }

    /** Refine the B-factors of a molecule against a map (shift-field); true on success */
    async shift_field_b_factor_refinement(imol: number, imolMap: number, options?: WorkerCommandOptions): Promise<boolean> {
        return this.runCoot({ command: "shift_field_b_factor_refinement", commandArgs: [imol, imolMap], returnType: "status", changesMolecules: [imol] }, false, options);
    }

    /** R-factors after the last map update (for maps from reflection data) */
    async get_r_factor_stats(options?: WorkerCommandOptions): Promise<RFactorStats> {
        return this.runCoot({ command: "get_r_factor_stats", commandArgs: [], returnType: "r_factor_stats" }, false, options);
    }

    // ---- Refinement settings ----

    async get_rama_plot_restraints_weight(options?: WorkerCommandOptions): Promise<number> {
        return this.runCoot({ command: "get_rama_plot_restraints_weight", commandArgs: [], returnType: "int" }, false, options);
    }

    async set_rama_plot_restraints_weight(weight: number, options?: WorkerCommandOptions): Promise<void> {
        return this.runCoot({ command: "set_rama_plot_restraints_weight", commandArgs: [weight], returnType: "status" }, false, options);
    }

    async get_torsion_restraints_weight(options?: WorkerCommandOptions): Promise<number> {
        return this.runCoot({ command: "get_torsion_restraints_weight", commandArgs: [], returnType: "int" }, false, options);
    }

    async set_torsion_restraints_weight(weight: number, options?: WorkerCommandOptions): Promise<void> {
        return this.runCoot({ command: "set_torsion_restraints_weight", commandArgs: [weight], returnType: "status" }, false, options);
    }

    async set_use_rama_plot_restraints(useRamaRestraints: boolean, options?: WorkerCommandOptions): Promise<void> {
        return this.runCoot({ command: "set_use_rama_plot_restraints", commandArgs: [useRamaRestraints], returnType: "status" }, false, options);
    }

    async set_use_torsion_restraints(useTorsionRestraints: boolean, options?: WorkerCommandOptions): Promise<void> {
        return this.runCoot({ command: "set_use_torsion_restraints", commandArgs: [useTorsionRestraints], returnType: "status" }, false, options);
    }

    /** Set the alpha of the Geman-McClure local self restraints. Journalled by default. */
    async set_refinement_geman_mcclure_alpha(alpha: number, options?: WorkerCommandOptions): Promise<void> {
        return this.runCoot(
            { command: "set_refinement_geman_mcclure_alpha", commandArgs: [alpha], returnType: "status", changesMolecules: [] },
            true,
            options
        );
    }

    // ---- Superposition ----

    /**
     * Superpose a chain of molecule `imolMoving` onto a chain of `imolReference` (SSM). Journalled by default.
     */
    async SSM_superpose(
        imolReference: number,
        referenceChainId: string,
        imolMoving: number,
        movingChainId: string,
        options?: WorkerCommandOptions
    ): Promise<libcootApi.SuperposeResultsJS> {
        return this.runCoot(
            {
                command: "SSM_superpose",
                commandArgs: [imolReference, referenceChainId, imolMoving, movingChainId],
                returnType: "superpose_results",
                changesMolecules: [imolMoving],
            },
            true,
            options
        );
    }

    /** Clear the residue matches set up for {@link lsq_superpose} */
    async clear_lsq_matches(options?: WorkerCommandOptions): Promise<void> {
        return this.runCoot({ command: "clear_lsq_matches", commandArgs: [], returnType: "status" }, false, options);
    }

    /**
     * Add a residue range match for {@link lsq_superpose}.
     * @param matchType - 0: all atoms, 1: main chain, 2: CAs, 3: N, CA, C, 4: N, CA, CB, C.
     */
    async add_lsq_superpose_match(
        referenceChainId: string,
        referenceResNoStart: number,
        referenceResNoEnd: number,
        movingChainId: string,
        movingResNoStart: number,
        movingResNoEnd: number,
        matchType: number,
        options?: WorkerCommandOptions
    ): Promise<void> {
        return this.runCoot(
            {
                command: "add_lsq_superpose_match",
                commandArgs: [referenceChainId, referenceResNoStart, referenceResNoEnd, movingChainId, movingResNoStart, movingResNoEnd, matchType],
                returnType: "status",
            },
            false,
            options
        );
    }

    /** Superpose molecule `imolMoving` onto `imolReference` using the matches added; false if too few atoms matched */
    async lsq_superpose(imolReference: number, imolMoving: number, options?: WorkerCommandOptions): Promise<boolean> {
        return this.runCoot({ command: "lsq_superpose", commandArgs: [imolReference, imolMoving], returnType: "status", changesMolecules: [imolMoving] }, false, options);
    }

    // ---- Ligands, monomers and dictionaries ----

    /**
     * Read a monomer dictionary. Coot keeps it for molecule `imol` only, or for all molecules with -999999.
     * @returns 1 on success.
     */
    async read_dictionary_string(dictionary: string, imol: number, options?: WorkerCommandOptions): Promise<number> {
        return this.runCoot(
            { command: "read_dictionary_string", commandArgs: [dictionary, imol], returnType: "status", changesMolecules: [] },
            false,
            options
        );
    }

    /**
     * Make a new molecule of a monomer, placed at (x, y, z); returns its number (-1 on failure). Journalled by default.
     * @param imol - The molecule whose dictionaries to use; -999999 for any.
     */
    async get_monomer_and_position_at(compId: string, imol: number, x: number, y: number, z: number, options?: WorkerCommandOptions): Promise<number> {
        return this.runCoot({ command: "get_monomer_and_position_at", commandArgs: [compId, imol, x, y, z], returnType: "status" }, true, options);
    }

    /** The monomers listed in mon_lib_list.cif contents */
    async parse_mon_lib_list_cif(fileContents: string, options?: WorkerCommandOptions): Promise<libcootApi.compoundInfo[]> {
        return this.run<libcootApi.compoundInfo[]>({ command: "parse_mon_lib_list_cif", commandArgs: [fileContents], returnType: "status" }, false, options);
    }

    /** The SMILES of a residue type, from its dictionary */
    async get_SMILES_for_residue_type(compId: string, imol: number, options?: WorkerCommandOptions): Promise<string> {
        return this.runCoot({ command: "get_SMILES_for_residue_type", commandArgs: [compId, imol], returnType: "string" }, false, options);
    }

    /** The GPhL chem comp info (key, value pairs) of a residue type's dictionary */
    async get_gphl_chem_comp_info(compId: string, imol: number, options?: WorkerCommandOptions): Promise<libcootApi.PairType<string, string>[]> {
        return this.runCoot(
            { command: "get_gphl_chem_comp_info", commandArgs: [compId, imol], returnType: "string_string_pair_vector" },
            false,
            options
        );
    }

    /** A residue type as a pickled RDKit molecule, base64-encoded */
    async get_rdkit_mol_pickle_base64(compId: string, imol: number, options?: WorkerCommandOptions): Promise<string> {
        return this.runCoot({ command: "get_rdkit_mol_pickle_base64", commandArgs: [compId, imol], returnType: "string" }, false, options);
    }

    /**
     * A 2D drawing of a residue type, as SVG.
     * @param useRdkit - Draw with RDKit.
     * @param backgroundType - "light-bonds/transparent-bg", "light-bonds/opaque-bg", "dark-bonds/transparent-bg" or
     * "dark-bonds/opaque-bg".
     */
    async get_svg_for_residue_type(imol: number, compId: string, useRdkit: boolean, backgroundType: string, options?: WorkerCommandOptions): Promise<string> {
        return this.runCoot(
            { command: "get_svg_for_residue_type", commandArgs: [imol, compId, useRdkit, backgroundType], returnType: "string" },
            false,
            options
        );
    }

    /**
     * Fit a ligand into the map blob nearest (x, y, z). Journalled by default.
     * @param nRmsd - Map level for the blobs, in RMSDs.
     * @param eigenOrientationSearchMode - 0: sorted (fastest), 1: legacy, 2: all 24 axis permutations.
     * @returns The numbers of the new molecules, one per fitted ligand.
     */
    async fit_ligand_right_here(
        imol: number,
        imolMap: number,
        imolLigand: number,
        x: number,
        y: number,
        z: number,
        nRmsd: number,
        useConformers: boolean,
        nConformers: number,
        eigenOrientationSearchMode: number,
        options?: WorkerCommandOptions
    ): Promise<number[]> {
        return this.runCoot(
            {
                command: "fit_ligand_right_here",
                commandArgs: [imol, imolMap, imolLigand, x, y, z, nRmsd, useConformers, nConformers, eigenOrientationSearchMode],
                returnType: "int_array",
                changesMolecules: [imol],
            },
            true,
            options
        );
    }

    /**
     * Fit a ligand into every blob of the map. Journalled by default.
     * @param nRmsd - Map level for the blobs, in RMSDs.
     * @param eigenOrientationSearchMode - 0: sorted (fastest), 1: legacy, 2: all 24 axis permutations.
     */
    async fit_ligand(
        imol: number,
        imolMap: number,
        imolLigand: number,
        nRmsd: number,
        useConformers: boolean,
        nConformers: number,
        eigenOrientationSearchMode: number,
        options?: WorkerCommandOptions
    ): Promise<libcootApi.fitLigandInfo[]> {
        return this.runCoot(
            {
                command: "fit_ligand",
                commandArgs: [imol, imolMap, imolLigand, nRmsd, useConformers, nConformers, eigenOrientationSearchMode],
                returnType: "fit_ligand_info_array",
                changesMolecules: [imol],
            },
            true,
            options
        );
    }

    /** Move and twist the ligand of molecule `imolMoving` to match the ligand `cid` of `imolReference`; true on success */
    async match_ligand_torsions_and_position_using_cid(imolMoving: number, imolReference: number, cid: string, options?: WorkerCommandOptions): Promise<boolean> {
        return this.runCoot(
            { command: "match_ligand_torsions_and_position_using_cid", commandArgs: [imolMoving, imolReference, cid], returnType: "boolean", changesMolecules: [imolMoving] },
            false,
            options
        );
    }

    // ---- Maps: loading, statistics, map changes, map-based fitting ----

    // ---- Loading maps ----

    /**
     * Read a map from MTZ data (journaled by default).
     * @param data - The MTZ file contents.
     * @param selectedColumns - `F`, `PHI` and `isDifference` are used.
     * @returns The new map's molecule number (-1 on failure).
     */
    async read_mtz(data: Uint8Array | ArrayBuffer, name: string, selectedColumns: MtzColumns, options?: WorkerCommandOptions): Promise<number> {
        return this.run<number>({ command: "shim_read_mtz", commandArgs: [data, name, selectedColumns], returnType: "status" }, true, options);
    }

    /**
     * Read every map Coot finds columns for in MTZ data (journaled by default). Entries with `idx === -1` failed.
     * @param data - The MTZ file contents.
     */
    async auto_read_mtz(data: Uint8Array | ArrayBuffer, options?: WorkerCommandOptions): Promise<libcootApi.AutoReadMtzInfoJS[]> {
        return this.run<libcootApi.AutoReadMtzInfoJS[]>(
            { command: "shim_auto_read_mtz", commandArgs: [data], returnType: "auto_read_mtz_info_array" },
            true,
            options
        );
    }

    /**
     * Read a CCP4/MRC map (journaled by default).
     * @param data - The map file contents (decompressed, or gzipped if `name` ends in .map.gz / .mrc.gz).
     * @returns The new map's molecule number (-1 on failure).
     */
    async read_ccp4_map(data: Uint8Array | ArrayBuffer, name: string, isDiffMap: boolean, options?: WorkerCommandOptions): Promise<number> {
        return this.run<number>({ command: "shim_read_ccp4_map", commandArgs: [data, name, isDiffMap], returnType: "status" }, true, options);
    }

    /**
     * Recalculate a map in place from MTZ data, e.g. after the sampling rate changed (journaled by default).
     * @param selectedColumns - `F` and `PHI` are used.
     */
    async replace_map_by_mtz_from_file(imol: number, mtzData: Uint8Array | ArrayBuffer, selectedColumns: MtzColumns, options?: WorkerCommandOptions): Promise<number> {
        return this.run<number>(
            { command: "shim_replace_map_by_mtz_from_file", commandArgs: [imol, mtzData, selectedColumns], returnType: "status" },
            true,
            options
        );
    }

    /**
     * Attach observed reflection data to a map, for structure factor calculations (updating maps, R-factors). The
     * worker keeps the data as a file.
     * @param reflectionData - `fileName` names the file the worker keeps (without extension), `data` the MTZ contents.
     * @returns The name of the file the worker wrote (for `get_mtz_data` / `delete_file_name`).
     */
    async associate_data_mtz_file_with_map(
        imol: number,
        reflectionData: { fileName: string; data: Uint8Array | ArrayBuffer },
        fObs: string,
        sigFObs: string,
        freeR: string,
        options?: WorkerCommandOptions
    ): Promise<string> {
        return this.run<string>(
            { command: "shim_associate_data_mtz_file_with_map", commandArgs: [imol, reflectionData, fObs, sigFObs, freeR], returnType: "status" },
            false,
            options
        );
    }

    // ---- Map statistics ----

    /** Approximate rms of the map's values (σ). */
    async get_map_rmsd_approx(imol: number, options?: WorkerCommandOptions): Promise<number> {
        return this.runCoot({ command: "get_map_rmsd_approx", commandArgs: [imol], returnType: "float" }, false, options);
    }

    /** Mean of the map's values. */
    async get_map_mean(imol: number, options?: WorkerCommandOptions): Promise<number> {
        return this.runCoot({ command: "get_map_mean", commandArgs: [imol], returnType: "float" }, false, options);
    }

    /** Coot's suggested initial contour level for a crystallographic map (-1 on failure). */
    async get_suggested_initial_contour_level(imol: number, options?: WorkerCommandOptions): Promise<number> {
        return this.runCoot({ command: "get_suggested_initial_contour_level", commandArgs: [imol], returnType: "float" }, false, options);
    }

    /** The centre of the map's density, with a suggested radius and contour level. */
    async get_map_molecule_centre(imol: number, options?: WorkerCommandOptions): Promise<libcootApi.MapMoleculeCentreInfoJS> {
        return this.runCoot({ command: "get_map_molecule_centre", commandArgs: [imol], returnType: "map_molecule_centre_info_t" }, false, options);
    }

    /**
     * Centre of mass of the map's density, world coordinates.
     * @param positiveOnly - Count only positive density.
     */
    async find_density_center_of_mass(imol: number, positiveOnly: boolean = true, options?: WorkerCommandOptions): Promise<[number, number, number]> {
        return this.runCoot({ command: "find_density_center_of_mass", commandArgs: [imol, positiveOnly], returnType: "status" }, false, options);
    }

    /**
     * Histogram of the map's values.
     * @param zoomFactor - Narrows the histogram's range around the mean (1: the whole range).
     */
    async get_map_histogram(imol: number, nBins: number, zoomFactor: number, options?: WorkerCommandOptions): Promise<libcootApi.HistogramInfoJS> {
        return this.runCoot({ command: "get_map_histogram", commandArgs: [imol, nBins, zoomFactor], returnType: "histogram_info_t" }, false, options);
    }

    /**
     * Histogram of another map's values at the vertices of this map's contour in a sphere: what colouring this map by
     * the other one spans.
     * @param imolOther - The map whose values are counted.
     * @param centre - Centre of the sphere, world coordinates.
     * @param radius - Radius of the sphere, in Å.
     * @param contourLevel - Level this map is contoured at, in map units.
     */
    async get_map_vertices_histogram(
        imol: number,
        imolOther: number,
        centre: [number, number, number],
        radius: number,
        contourLevel: number,
        nBins: number,
        options?: WorkerCommandOptions
    ): Promise<libcootApi.HistogramInfoJS> {
        return this.runCoot(
            {
                command: "get_map_vertices_histogram",
                commandArgs: [imol, imolOther, centre[0], centre[1], centre[2], radius, contourLevel, nBins],
                returnType: "histogram_info_t",
            },
            false,
            options
        );
    }

    /** Whether the map is a difference map. */
    async is_a_difference_map(imol: number, options?: WorkerCommandOptions): Promise<boolean> {
        return this.runCoot({ command: "is_a_difference_map", commandArgs: [imol], returnType: "boolean" }, false, options);
    }

    /** Whether the molecule number is a map that has not been closed. */
    async is_valid_map_molecule(imol: number, options?: WorkerCommandOptions): Promise<boolean> {
        return this.runCoot({ command: "is_valid_map_molecule", commandArgs: [imol], returnType: "boolean" }, false, options);
    }

    /** The map as one whole unit cell (every symmetry copy filled in), for GPU contours and 2D slices. */
    async get_map_unit_cell_grid(imol: number, options?: WorkerCommandOptions): Promise<MapUnitCellGrid> {
        return this.run<MapUnitCellGrid>({ command: "shim_get_map_unit_cell_grid", commandArgs: [imol], returnType: "unit_cell_grid" }, false, options);
    }

    // ---- Map settings ----

    /** Make the map the one refinement fits to. */
    async set_imol_refinement_map(imol: number, options?: WorkerCommandOptions): Promise<void> {
        return this.runCoot({ command: "set_imol_refinement_map", commandArgs: [imol], returnType: "status" }, false, options);
    }

    /** Set the weight of the refinement map against the geometry restraints. */
    async set_map_weight(weight: number, options?: WorkerCommandOptions): Promise<void> {
        return this.runCoot({ command: "set_map_weight", commandArgs: [weight], returnType: "status" }, false, options);
    }

    /** The weight of the refinement map against the geometry restraints. */
    async get_map_weight(options?: WorkerCommandOptions): Promise<number> {
        return this.runCoot({ command: "get_map_weight", commandArgs: [], returnType: "status" }, false, options);
    }

    /**
     * Set the grid sampling rate for maps calculated from structure factors (MTZ) from now on.
     * @param rate - Grid points per resolution unit (Coot's default 1.8).
     */
    async set_map_sampling_rate(rate: number, options?: WorkerCommandOptions): Promise<void> {
        return this.runCoot({ command: "set_map_sampling_rate", commandArgs: [rate], returnType: "status" }, false, options);
    }

    // ---- Changing maps ----

    /** Multiply the map's values by a factor, in place. */
    async scale_map(imol: number, scaleFactor: number, options?: WorkerCommandOptions): Promise<void> {
        return this.runCoot({ command: "scale_map", commandArgs: [imol, scaleFactor], returnType: "status" }, false, options);
    }

    /**
     * Sharpen (negative B) or blur (positive B) a map.
     * @param bFactor - In Å².
     * @param inPlace - Change the map itself; otherwise make a new map.
     * @returns The new map's molecule number, or the map's when in place (-1 on failure).
     */
    async sharpen_blur_map(imol: number, bFactor: number, inPlace: boolean, options?: WorkerCommandOptions): Promise<number> {
        return this.runCoot({ command: "sharpen_blur_map", commandArgs: [imol, bFactor, inPlace], returnType: "status" }, false, options);
    }

    /**
     * Sharpen (negative B) or blur (positive B) a map and resample it.
     * @param bFactor - In Å².
     * @param resampleFactor - Grid sampling multiplier (e.g. 2: twice as fine).
     * @param inPlace - Change the map itself; otherwise make a new map.
     * @returns The new map's molecule number, or the map's when in place (-1 on failure).
     */
    async sharpen_blur_map_with_resample(
        imol: number,
        bFactor: number,
        resampleFactor: number,
        inPlace: boolean,
        options?: WorkerCommandOptions
    ): Promise<number> {
        return this.runCoot(
            { command: "sharpen_blur_map_with_resample", commandArgs: [imol, bFactor, resampleFactor, inPlace], returnType: "status" },
            false,
            options
        );
    }

    /** Flip the hand of a map, making a new map (journaled by default). Returns its molecule number (-1 on failure). */
    async flip_hand(imol: number, options?: WorkerCommandOptions): Promise<number> {
        return this.runCoot({ command: "flip_hand", commandArgs: [imol], returnType: "status" }, true, options);
    }

    /**
     * Make a new map masked around (or, inverted, away from) the selected atoms.
     * @param imolModel - The molecule the atoms are taken from.
     * @param radius - Mask radius around each atom, in Å.
     * @param invert - Keep the density away from the atoms instead.
     * @returns The new map's molecule number (-1 on failure).
     */
    async mask_map_by_atom_selection(imolModel: number, imolMap: number, cid: string, radius: number, invert: boolean, options?: WorkerCommandOptions): Promise<number> {
        return this.runCoot(
            { command: "mask_map_by_atom_selection", commandArgs: [imolModel, imolMap, cid, radius, invert], returnType: "status" },
            false,
            options
        );
    }

    /** Make one masked map per chain of the model. Returns the new maps' molecule numbers. */
    async make_masked_maps_split_by_chain(imolModel: number, imolMap: number, options?: WorkerCommandOptions): Promise<number[]> {
        return this.runCoot({ command: "make_masked_maps_split_by_chain", commandArgs: [imolModel, imolMap], returnType: "int_array" }, false, options);
    }

    // ---- Updating maps ----

    /**
     * Connect a model to maps that Coot recalculates when the model changes.
     * @param imolModel - The model.
     * @param imolWithData - The map the observed reflection data is attached to (`associate_data_mtz_file_with_map`).
     * @param imol2FoFc - The 2Fo-Fc map, recalculated in place.
     * @param imolFoFc - The Fo-Fc map, recalculated in place.
     */
    async connect_updating_maps(imolModel: number, imolWithData: number, imol2FoFc: number, imolFoFc: number, options?: WorkerCommandOptions): Promise<number> {
        return this.runCoot(
            { command: "connect_updating_maps", commandArgs: [imolModel, imolWithData, imol2FoFc, imolFoFc], returnType: "status" },
            false,
            options
        );
    }

    /**
     * Calculate structure factors from the model (with bulk solvent) and remake the 2Fo-Fc and Fo-Fc maps in place.
     * The stats Coot returns are not converted: nothing is returned.
     * @param imolWithData - The map the observed reflection data is attached to.
     */
    async sfcalc_genmaps_using_bulk_solvent(imolModel: number, imol2FoFc: number, imolFoFc: number, imolWithData: number, options?: WorkerCommandOptions): Promise<void> {
        await this.runCoot(
            { command: "sfcalc_genmaps_using_bulk_solvent", commandArgs: [imolModel, imol2FoFc, imolFoFc, imolWithData], returnType: "status" },
            false,
            options
        );
    }


    // ---- Map-based fitting and searches ----

    /**
     * Fit the selected atoms to a blurred map by random rigid-body jiggling.
     * @param bFactor - Blur applied to the map, in Å².
     * @param nTrials - Number of random trials.
     * @param translationScaleFactor - Scale of the random translations.
     */
    async fit_to_map_by_random_jiggle_with_blur_using_cid(
        imol: number,
        imolMap: number,
        cid: string,
        bFactor: number,
        nTrials: number,
        translationScaleFactor: number,
        options?: WorkerCommandOptions
    ): Promise<number> {
        return this.runCoot(
            {
                command: "fit_to_map_by_random_jiggle_with_blur_using_cid",
                commandArgs: [imol, imolMap, cid, bFactor, nTrials, translationScaleFactor],
                returnType: "status",
                changesMolecules: [imol],
            },
            false,
            options
        );
    }

    /**
     * Peaks of a difference map near the model.
     * @param nRmsd - Peak threshold, in multiples of the map's rms.
     */
    async difference_map_peaks(imolMap: number, imolModel: number, nRmsd: number, options?: WorkerCommandOptions): Promise<libcootApi.InterestingPlaceDataJS[]> {
        return this.runCoot(
            { command: "difference_map_peaks", commandArgs: [imolMap, imolModel, nRmsd], returnType: "interesting_places_data" },
            false,
            options
        );
    }

    /**
     * Peptides a difference map suggests flipping.
     * @param nRmsd - Peak threshold, in multiples of the map's rms.
     */
    async pepflips_using_difference_map(imolModel: number, imolDifferenceMap: number, nRmsd: number, options?: WorkerCommandOptions): Promise<libcootApi.InterestingPlaceDataJS[]> {
        return this.runCoot(
            { command: "pepflips_using_difference_map", commandArgs: [imolModel, imolDifferenceMap, nRmsd], returnType: "interesting_places_data" },
            false,
            options
        );
    }

    /**
     * Blobs of density the model does not explain.
     * @param rmsdCutOff - Density threshold, in multiples of the map's rms.
     */
    async unmodelled_blobs(imolModel: number, imolMap: number, rmsdCutOff: number, options?: WorkerCommandOptions): Promise<libcootApi.InterestingPlaceDataJS[]> {
        return this.runCoot(
            { command: "unmodelled_blobs", commandArgs: [imolModel, imolMap, rmsdCutOff], returnType: "interesting_places_data" },
            false,
            options
        );
    }

    /**
     * Waters that look wrong: high B, weak density, too close to or too far from other atoms.
     * @param bFactorLimit - B-factors above this are flagged, in Å².
     * @param sigmaLevel - Density below this, in multiples of the map's rms, is flagged.
     * @param minDist - Closer than this to another atom is flagged, in Å.
     * @param maxDist - Farther than this from any other atom is flagged, in Å.
     */
    async find_water_baddies(
        imolModel: number,
        imolMap: number,
        bFactorLimit: number,
        sigmaLevel: number,
        minDist: number,
        maxDist: number,
        ignorePartOccupancy: boolean,
        ignoreZeroOccupancy: boolean,
        options?: WorkerCommandOptions
    ): Promise<libcootApi.AtomSpecJS[]> {
        return this.runCoot(
            {
                command: "find_water_baddies",
                commandArgs: [imolModel, imolMap, bFactorLimit, sigmaLevel, minDist, maxDist, ignorePartOccupancy, ignoreZeroOccupancy],
                returnType: "atom_specs",
            },
            false,
            options
        );
    }

    /**
     * The density blob nearest the viewer along a line through the screen (e.g. from a double click).
     * @param front - Front end of the line, world coordinates.
     * @param back - Back end of the line, world coordinates.
     * @param contourLevel - Density level defining the blobs, in map units.
     * @returns The blob's centre `[x, y, z]`, or an empty array if none.
     */
    async go_to_blob_array(front: [number, number, number], back: [number, number, number], contourLevel: number, options?: WorkerCommandOptions): Promise<number[]> {
        return this.runCoot(
            { command: "go_to_blob_array", commandArgs: [front[0], front[1], front[2], back[0], back[1], back[2], contourLevel], returnType: "float_array" },
            false,
            options
        );
    }

    // ---- Map-model and map-map correlation ----

    /** Fourier shell correlation between two maps, as points of the curve (`x`: resolution term, `y`: correlation). */
    async fourier_shell_correlation(imolMap1: number, imolMap2: number, options?: WorkerCommandOptions): Promise<FscPoint[]> {
        return this.runCoot({ command: "fourier_shell_correlation", commandArgs: [imolMap1, imolMap2], returnType: "fsc_result" }, false, options);
    }

    /** Per-residue map-model correlation of a chain, for all atoms and side chains. */
    async mmrrcc(imolModel: number, chainId: string, imolMap: number, options?: WorkerCommandOptions): Promise<libcootApi.MMRCCStatsJS> {
        return this.runCoot({ command: "mmrrcc", commandArgs: [imolModel, chainId, imolMap], returnType: "mmrrcc_stats" }, false, options);
    }

    // ---- Export ----

    /**
     * Export the map's contour in a sphere as a mesh file.
     * @param centre - Centre of the sphere, world coordinates.
     * @param radius - Radius of the sphere, in Å.
     * @param contourLevel - In map units.
     * @returns The file contents (glb for "gltf"), or null for an unknown file type. Not corrected for winding: see
     * `MoorhenMap.exportAsMeshFile`.
     */
    async export_map_as_mesh_file(
        imol: number,
        centre: [number, number, number],
        radius: number,
        contourLevel: number,
        fileType: "gltf" | "obj",
        options?: WorkerCommandOptions
    ): Promise<ArrayBuffer | null> {
        return this.run<ArrayBuffer | null>(
            {
                command: "shim_export_map_as_mesh_file",
                commandArgs: [imol, ...centre, radius, contourLevel, fileType],
                returnType: "arrayBuffer",
                changesMolecules: [],
            },
            false,
            options
        );
    }

    // ---- Meshes, colours, validation and export ----

    // ---- Bonds ----

    /**
     * The bonds of a whole molecule, instanced.
     *
     * @param bondArgs - How to draw them (see {@link BondMeshArgs}).
     * @param meshType - `instanced_mesh_perfect_spheres` to get the atoms as perfect spheres (VdW spheres).
     */
    async get_bonds_mesh_instanced(imol: number, bondArgs: BondMeshArgs, meshType: BondMeshType = "instanced_mesh", options?: WorkerCommandOptions): Promise<libcootApi.InstancedMeshJS> {
        return this.runCoot({ command: "get_bonds_mesh_instanced", commandArgs: [imol, ...bondArgs], returnType: meshType }, false, options);
    }

    /**
     * The bonds of a selection, instanced.
     *
     * @param bondArgs - How to draw them (see {@link BondMeshArgs}).
     * @param meshType - `instanced_mesh_perfect_spheres` to get the atoms as perfect spheres (VdW spheres).
     */
    async get_bonds_mesh_for_selection_instanced(
        imol: number,
        cid: string,
        bondArgs: BondMeshArgs,
        meshType: BondMeshType = "instanced_mesh",
        options?: WorkerCommandOptions
    ): Promise<libcootApi.InstancedMeshJS> {
        return this.runCoot({ command: "get_bonds_mesh_for_selection_instanced", commandArgs: [imol, cid, ...bondArgs], returnType: meshType }, false, options);
    }

    /**
     * The bonds Coot works out for a bonds drawing, without the drawing: which atoms are bonded and how, the caps, the
     * dashes of missing loops, which atoms are balls (see libcootApi.BondsTopologyJS). For Moorhen's own bonds
     * (utils/bonds). The arrays come back transferred, not copied.
     *
     * @param cid - "/*\/*\/*\/*" for the whole molecule, else a selection ("||" between several)
     * @param mode - "COLOUR-BY-CHAIN-AND-DICTIONARY" (bonds, ligands) or "CA+LIGANDS"
     */
    async get_bonds_topology(
        imol: number,
        cid: string,
        mode: string,
        drawHydrogens: boolean,
        drawMissingLoops: boolean,
        options?: WorkerCommandOptions
    ): Promise<libcootApi.BondsTopologyJS> {
        // Untyped until libcoot.generated.d.ts is made from a wasm build with it (scripts/update-libcoot-types.sh).
        return this.command<libcootApi.BondsTopologyJS>(
            { command: "get_bonds_topology", commandArgs: [imol, cid, mode, drawHydrogens, drawMissingLoops], returnType: "bonds_topology" },
            false,
            options
        );
    }

    /** Stop drawing the bonds of a selection (until {@link clear_non_drawn_bonds}). */
    async add_to_non_drawn_bonds(imol: number, cid: string, options?: WorkerCommandOptions): Promise<void> {
        return this.runCoot({ command: "add_to_non_drawn_bonds", commandArgs: [imol, cid], returnType: "status" }, false, options);
    }

    /** Draw again every bond hidden with {@link add_to_non_drawn_bonds}. */
    async clear_non_drawn_bonds(imol: number, options?: WorkerCommandOptions): Promise<void> {
        return this.runCoot({ command: "clear_non_drawn_bonds", commandArgs: [imol], returnType: "status" }, false, options);
    }

    /** Whether bonds meshes draw missing residues as loops (one setting for all molecules). */
    async set_draw_missing_residue_loops(drawMissingLoops: boolean, options?: WorkerCommandOptions): Promise<void> {
        return this.runCoot({ command: "set_draw_missing_residue_loops", commandArgs: [drawMissingLoops], returnType: "status" }, false, options);
    }

    /** The extra restraints (e.g. ProSMART) of a molecule as an instanced mesh. */
    async get_extra_restraints_mesh(imol: number, mode: number = 0, options?: WorkerCommandOptions): Promise<libcootApi.InstancedMeshJS> {
        return this.runCoot({ command: "get_extra_restraints_mesh", commandArgs: [imol, mode], returnType: "instanced_mesh" }, false, options);
    }

    /**
     * Contacts and H-bonds around a residue, as line segments: `[bumps, hbonds]`.
     *
     * @param altConf - The residue's alternate conformation, "" for none.
     * @param maxDist - Distance cut-off, in Å.
     */
    async make_exportable_environment_bond_box(
        imol: number,
        chainId: string,
        resNo: number,
        altConf: string,
        maxDist: number,
        options?: WorkerCommandOptions
    ): Promise<libcootApi.Generic3dLinesBondsBoxJS[][]> {
        return this.runCoot(
            {
                command: "make_exportable_environment_bond_box",
                commandArgs: [imol, chainId, resNo, altConf, maxDist],
                returnType: "generic_3d_lines_bonds_box",
            },
            false,
            options
        );
    }

    // ---- Colours ----

    /** The molecule's default colour rules (chain selection, colour). */
    async get_colour_rules(imol: number, options?: WorkerCommandOptions): Promise<libcootApi.PairType<string, string>[]> {
        return this.runCoot({ command: "get_colour_rules", commandArgs: [imol], returnType: "colour_rules" }, false, options);
    }

    /** Colour a selection (M2T representations); `colour` as "#rrggbb". */
    async add_colour_rule(imol: number, cid: string, colour: string, options?: WorkerCommandOptions): Promise<void> {
        return this.runCoot({ command: "add_colour_rule", commandArgs: [imol, cid, colour], returnType: "status" }, false, options);
    }

    /**
     * Add several colour rules at once (M2T representations).
     *
     * @param selectionsAndColours - Rules joined by "|", each a CID and a colour joined by "^", e.g. "//A/1^#cc0000|//A/2^#cb0002".
     */
    async add_colour_rules_multi(imol: number, selectionsAndColours: string, options?: WorkerCommandOptions): Promise<void> {
        return this.runCoot({ command: "add_colour_rules_multi", commandArgs: [imol, selectionsAndColours], returnType: "status" }, false, options);
    }

    /** Delete the molecule's colour rules. */
    async delete_colour_rules(imol: number, options?: WorkerCommandOptions): Promise<void> {
        return this.runCoot({ command: "delete_colour_rules", commandArgs: [imol], returnType: "status" }, false, options);
    }

    /**
     * Colour the bonds of selections (bond representations), each its own colour.
     *
     * @param applyColourToNonCarbonAtoms - Colour N, O, S... too, rather than by element.
     */
    async set_bond_colours(imol: number, colours: SelectionColour[], applyColourToNonCarbonAtoms: boolean, options?: WorkerCommandOptions): Promise<void> {
        return this.run<void>(
            { command: "shim_set_bond_colours", commandArgs: [imol, colours, applyColourToNonCarbonAtoms], returnType: "status" },
            false,
            options
        );
    }

    // ---- Ribbons and surfaces (MoleculesToTriangles) ----

    /** Set a float M2T parameter of a molecule (e.g. "cylindersStyleCylinderRadius"); applies to its next M2T meshes. */
    async M2T_updateFloatParameter(imol: number, paramName: string, value: number, options?: WorkerCommandOptions): Promise<void> {
        return this.runCoot({ command: "M2T_updateFloatParameter", commandArgs: [imol, paramName, value], returnType: "status" }, false, options);
    }

    /** Set an integer M2T parameter of a molecule (e.g. "ribbonStyleAxialSampling"); applies to its next M2T meshes. */
    async M2T_updateIntParameter(imol: number, paramName: string, value: number, options?: WorkerCommandOptions): Promise<void> {
        return this.runCoot({ command: "M2T_updateIntParameter", commandArgs: [imol, paramName, value], returnType: "status" }, false, options);
    }

    /**
     * A ribbon, surface or other M2T representation. The molecule's secondary structure is set as
     * `ssUsageScheme` says, and a worm's residue properties and integer parameters applied, for this mesh only.
     *
     * @param cid - An M2T selection (MoorhenMoleculeRepresentation.getM2tArgs).
     * @param colourScheme - "" for the colour rules, or e.g. "ByOwnPotential".
     * @param style - The M2T style, e.g. "Ribbon", "MolecularSurface", "DishyBases".
     * @param ssUsageScheme - Secondary structure: 0 from the header, 1 none, 2 calculated.
     * @param residuePropertiesJson - A worm's residue properties (set_residue_properties' JSON), or null.
     * @param intParameters - M2T integer parameters for this mesh only, or null.
     * @param meshType - `mesh_perm3` for nucleotide bases (triangles permuted, normals kept).
     */
    async get_molecular_representation_mesh(
        imol: number,
        cid: string,
        colourScheme: string,
        style: string,
        ssUsageScheme: number,
        residuePropertiesJson: string | null = null,
        intParameters: Record<string, number> | null = null,
        meshType: "mesh" | "mesh_perm3" = "mesh",
        options?: WorkerCommandOptions
    ): Promise<libcootApi.SimpleMeshJS> {
        return this.run<libcootApi.SimpleMeshJS>(
            {
                command: "shim_get_molecular_representation_mesh",
                commandArgs: [imol, cid, colourScheme, style, ssUsageScheme, residuePropertiesJson, intParameters],
                returnType: meshType,
            },
            false,
            options
        );
    }

    /**
     * A Gaussian surface of the molecule (waters excluded).
     *
     * @param boxRadius - In Å.
     * @param bFactor - The B-factor the atoms are blurred with.
     */
    async get_gaussian_surface(
        imol: number,
        sigma: number,
        contourLevel: number,
        boxRadius: number,
        gridScale: number,
        bFactor: number,
        options?: WorkerCommandOptions
    ): Promise<libcootApi.SimpleMeshJS> {
        return this.runCoot(
            { command: "get_gaussian_surface", commandArgs: [imol, sigma, contourLevel, boxRadius, gridScale, bFactor], returnType: "mesh" },
            false,
            options
        );
    }

    /** The molecule's cavities, one mesh each. */
    async get_cavities(imol: number, options?: WorkerCommandOptions): Promise<libcootApi.SimpleMeshJS[]> {
        return this.runCoot({ command: "get_cavities", commandArgs: [imol], returnType: "mesh_array" }, false, options);
    }

    /**
     * MetaBalls of a selection, with pick information.
     *
     * @param gridSize - Grid spacing, in Å.
     * @param radius - Ball radius, in Å.
     * @param nThreads - Threads to compute it with.
     */
    async DrawMoorhenMetaBalls(
        imol: number,
        cid: string,
        gridSize: number,
        radius: number,
        isoLevel: number,
        nThreads: number = 4,
        options?: WorkerCommandOptions
    ): Promise<PickableMeshJS> {
        return this.runCoot(
            { command: "DrawMoorhenMetaBalls", commandArgs: [imol, cid, gridSize, radius, isoLevel, nThreads], returnType: "PickableMeshPerm" },
            false,
            options
        );
    }

    /** Bloboids: an ellipsoid per chain of the selection, each coloured as `colours` gives its chain. */
    async draw_bloboids(imol: number, cid: string, colours: SelectionColour[], options?: WorkerCommandOptions): Promise<libcootApi.SimpleMeshJS> {
        return this.run<libcootApi.SimpleMeshJS>({ command: "shim_draw_bloboids", commandArgs: [imol, cid, colours], returnType: "mesh" }, false, options);
    }

    /** Glycan blocks (SNFG symbols) for the carbohydrates of a selection. */
    async DrawGlycoBlocks(imol: number, cid: string, privateerSymbols: boolean = true, options?: WorkerCommandOptions): Promise<libcootApi.InstancedMeshJS> {
        return this.runCoot(
            { command: "DrawGlycoBlocks", commandArgs: [imol, cid, privateerSymbols ? 1 : 0], returnType: "instanced_mesh" },
            false,
            options
        );
    }

    /** Chemical features (donors, acceptors, aromatic rings...) of a selection. */
    async get_chemical_features_mesh(imol: number, cid: string, options?: WorkerCommandOptions): Promise<libcootApi.SimpleMeshJS> {
        return this.runCoot({ command: "get_chemical_features_mesh", commandArgs: [imol, cid], returnType: "mesh" }, false, options);
    }

    // ---- Contacts and H-bonds ----

    /** Contact dots between a ligand (selection) and its surroundings. */
    async contact_dots_for_ligand(imol: number, cid: string, smoothness: number, options?: WorkerCommandOptions): Promise<libcootApi.InstancedMeshJS> {
        return this.runCoot({ command: "contact_dots_for_ligand", commandArgs: [imol, cid, smoothness], returnType: "instanced_mesh" }, false, options);
    }

    /** Contact dots for the whole molecule. */
    async all_molecule_contact_dots(imol: number, smoothness: number, options?: WorkerCommandOptions): Promise<libcootApi.InstancedMeshJS> {
        return this.runCoot({ command: "all_molecule_contact_dots", commandArgs: [imol, smoothness], returnType: "instanced_mesh" }, false, options);
    }

    /**
     * Hydrogen bonds of a selection with the rest of the molecule.
     *
     * @param mcdonaldAndThornton - Use explicit hydrogens (McDonald & Thornton).
     */
    async get_h_bonds(imol: number, cid: string, mcdonaldAndThornton: boolean = false, options?: WorkerCommandOptions): Promise<libcootApi.HBondJS[]> {
        return this.runCoot({ command: "get_h_bonds", commandArgs: [imol, cid, mcdonaldAndThornton], returnType: "vector_hbond" }, false, options);
    }

    // ---- Symmetry and secondary structure ----

    /**
     * The symmetry mates near a point.
     *
     * @param radius - Search radius, in Å.
     * @param centre - World coordinates (the negated origin of the view).
     */
    async get_symmetry_with_matrices(imol: number, radius: number, centre: [number, number, number], options?: WorkerCommandOptions): Promise<SymmetryMateJS[]> {
        return this.runCoot({ command: "get_symmetry_with_matrices", commandArgs: [imol, radius, ...centre], returnType: "symmetry" }, false, options);
    }

    /** The secondary structure of each residue of a model (`modelNumber` from 1). */
    async GetSecondaryStructure(imol: number, modelNumber: number = 1, options?: WorkerCommandOptions): Promise<libcootApi.ResidueSpecJS[]> {
        return this.runCoot({ command: "GetSecondaryStructure", commandArgs: [imol, modelNumber], returnType: "residue_specs" }, false, options);
    }

    // ---- Validation ----

    /** Ramachandran balls: a ball per residue, coloured by probability. */
    async get_ramachandran_validation_markup_mesh(imol: number, options?: WorkerCommandOptions): Promise<libcootApi.SimpleMeshJS> {
        return this.runCoot({ command: "get_ramachandran_validation_markup_mesh", commandArgs: [imol], returnType: "mesh" }, false, options);
    }

    /** Rotamer dodecahedra: one per side chain, coloured by rotamer probability. */
    async get_rotamer_dodecs_instanced(imol: number, options?: WorkerCommandOptions): Promise<libcootApi.InstancedMeshJS> {
        return this.runCoot({ command: "get_rotamer_dodecs_instanced", commandArgs: [imol], returnType: "instanced_mesh_perm" }, false, options);
    }

    /** A ligand's geometry against its dictionary, coloured by badness (red beyond 3 sd). */
    async get_mesh_for_ligand_validation_vs_dictionary(imol: number, cid: string, options?: WorkerCommandOptions): Promise<libcootApi.SimpleMeshJS> {
        return this.runCoot({ command: "get_mesh_for_ligand_validation_vs_dictionary", commandArgs: [imol, cid], returnType: "mesh" }, false, options);
    }

    /** Phi / psi and outlier flag of each residue of a chain. */
    async ramachandran_validation(imol: number, chainId: string, options?: WorkerCommandOptions): Promise<libcootApi.RamaDataJS[]> {
        return this.runCoot({ command: "ramachandran_validation", commandArgs: [imol], returnType: "ramachandran_data", chainID: chainId }, false, options);
    }

    /** Per-residue density correlation of a model with a map; `chainId` null for all chains. */
    async density_correlation_analysis_json(imol: number, mapImol: number, chainId: string | null = null, options?: WorkerCommandOptions): Promise<libcootApi.ValidationInformationJS[]> {
        return this.runCoot(
            { command: "density_correlation_analysis_json", commandArgs: [imol, mapImol], returnType: "validation_data_json", chainID: chainId },
            false,
            options
        );
    }

    /** Per-residue density fit of a model in a map; `chainId` null for all chains. */
    async density_fit_analysis_json(imol: number, mapImol: number, chainId: string | null = null, options?: WorkerCommandOptions): Promise<libcootApi.ValidationInformationJS[]> {
        return this.runCoot(
            { command: "density_fit_analysis_json", commandArgs: [imol, mapImol], returnType: "validation_data_json", chainID: chainId },
            false,
            options
        );
    }

    /** Per-residue rotamer score; `chainId` null for all chains. */
    async rotamer_analysis_json(imol: number, chainId: string | null = null, options?: WorkerCommandOptions): Promise<libcootApi.ValidationInformationJS[]> {
        return this.runCoot({ command: "rotamer_analysis_json", commandArgs: [imol], returnType: "validation_data_json", chainID: chainId }, false, options);
    }

    /** Per-residue Ramachandran score; `chainId` null for all chains. */
    async ramachandran_analysis_json(imol: number, chainId: string | null = null, options?: WorkerCommandOptions): Promise<libcootApi.ValidationInformationJS[]> {
        return this.runCoot({ command: "ramachandran_analysis_json", commandArgs: [imol], returnType: "validation_data_json", chainID: chainId }, false, options);
    }

    /** Per-residue peptide omega deviation; `chainId` null for all chains. */
    async peptide_omega_analysis_json(imol: number, chainId: string | null = null, options?: WorkerCommandOptions): Promise<libcootApi.ValidationInformationJS[]> {
        return this.runCoot({ command: "peptide_omega_analysis_json", commandArgs: [imol], returnType: "validation_data_json", chainID: chainId }, false, options);
    }

    /** Per-residue Q-score of a selection of a model against a map. */
    async get_q_score_for_cid(imol: number, cid: string, mapImol: number, options?: WorkerCommandOptions): Promise<libcootApi.ValidationInformationJS[]> {
        return this.runCoot({ command: "get_q_score_for_cid", commandArgs: [imol, cid, mapImol], returnType: "validation_data" }, false, options);
    }

    /**
     * Privateer validation of the carbohydrates of a structure (fetches Privateer's torsion database the first time).
     *
     * @param cifString - The structure as mmCIF (the molecule's gemmi structure).
     */
    async privateer_validate(cifString: string, options?: WorkerCommandOptions): Promise<privateer.ResultsEntry[]> {
        return this.run<privateer.ResultsEntry[]>(
            { message: "privateer_validate", command: "privateer_validate", commandArgs: [cifString], returnType: "privateer_results" },
            false,
            options
        );
    }

    /**
     * Cremer-Pople ring puckering parameters of the carbohydrates of a structure.
     *
     * @param cifString - The structure as mmCIF.
     */
    async privateer_calculate_cremer_pople_parameters(cifString: string, options?: WorkerCommandOptions): Promise<privateer.CremerPopleParameters[]> {
        return this.run<privateer.CremerPopleParameters[]>(
            {
                message: "privateer_calculate_cremer_pople_parameters",
                command: "privateer_calculate_cremer_pople_parameters",
                commandArgs: [cifString],
                returnType: "privateer_cremer_pople_parameters",
            },
            false,
            options
        );
    }

    /**
     * The Cremer-Pople sphere of the carbohydrate rings of a structure, a pin per ring.
     *
     * @param cifString - The structure as mmCIF.
     * @param showRadialConformations - Draw the radial conformation rings too.
     */
    async DrawCremerPopleSphere(cifString: string, showRadialConformations: boolean, options?: WorkerCommandOptions): Promise<libcootApi.SimpleMeshJS> {
        return this.run<libcootApi.SimpleMeshJS>(
            { message: "DrawCremerPopleSphere", command: "DrawCremerPopleSphere", commandArgs: [cifString, showRadialConformations], returnType: "mesh" },
            false,
            options
        );
    }

    /**
     * ConKit validation of a model against a predicted model: the JSON ConKit writes (`{ residues: [...] }`,
     * empty when it failed).
     *
     * @param inputCif - The model, as mmCIF.
     * @param refCif - The predicted model, as mmCIF.
     * @param inputFileName - Names the worker gives the two files, e.g. "input.cif" and "ref.cif".
     * @param useRefChain - Compare with `refChain` only, rather than ConKit's choice.
     * @param renumber - Renumber the model as the prediction.
     * @param useSequence - Align with the sequence in `sequenceText`.
     * @param sequenceFileName - The name of the sequence file, or null.
     */
    async run_conkit_validate(
        inputCif: string,
        refCif: string,
        inputFileName: string,
        refFileName: string,
        inputChain: string,
        useRefChain: boolean,
        refChain: string,
        renumber: boolean,
        useSequence: boolean,
        sequenceText: string | null,
        sequenceFileName: string | null,
        options?: WorkerCommandOptions
    ): Promise<string> {
        // A worker message of its own, which replies with the JSON as `result` (not `result.result`)
        const kwargs = {
            message: "run_conkit_validate",
            command: "run_conkit_validate",
            returnType: "string",
            commandArgs: [inputCif, refCif, inputFileName, refFileName, inputChain, useRefChain, refChain, renumber, useSequence, sequenceText, sequenceFileName],
        };
        const reply = await this.enqueue(kwargs, false, options);
        throwIfCootFailed(reply, kwargs);
        return reply.data.result as unknown as string;
    }

    // ---- Mesh export and import ----

    /**
     * Export a bond representation as a mesh file.
     *
     * @param bondArgs - How to draw it (see {@link BondMeshArgs}).
     * @param drawMissingLoops - Draw missing residues as loops.
     * @returns The file contents; null for an unknown file type.
     */
    async export_molecule_as_mesh_file(
        imol: number,
        cid: string,
        bondArgs: BondMeshArgs,
        drawMissingLoops: boolean,
        fileType: MeshFileType,
        options?: WorkerCommandOptions
    ): Promise<ArrayBuffer | null> {
        return this.run<ArrayBuffer | null>(
            { command: "shim_export_molecule_as_mesh_file", commandArgs: [imol, cid, ...bondArgs, drawMissingLoops, fileType], returnType: "string" },
            false,
            options
        );
    }

    /**
     * Export an M2T representation as a mesh file. Arguments as {@link get_molecular_representation_mesh}.
     *
     * @returns The file contents; null for an unknown file type.
     */
    async export_molecular_representation_as_mesh_file(
        imol: number,
        cid: string,
        colourScheme: string,
        style: string,
        ssUsageScheme: number,
        fileType: MeshFileType,
        residuePropertiesJson: string | null = null,
        intParameters: Record<string, number> | null = null,
        options?: WorkerCommandOptions
    ): Promise<ArrayBuffer | null> {
        return this.run<ArrayBuffer | null>(
            {
                command: "shim_export_molecular_representation_as_mesh_file",
                commandArgs: [imol, cid, colourScheme, style, ssUsageScheme, fileType, residuePropertiesJson, intParameters],
                returnType: "string",
            },
            false,
            options
        );
    }

    /**
     * Export MetaBalls of a selection as a mesh file (a glTF comes out inside-out).
     *
     * @param gridSize - Grid spacing, in Å.
     * @param radius - Ball radius, in Å.
     * @returns The file contents; null for an unknown file type.
     */
    async export_metaballs_as_mesh_file(
        imol: number,
        cid: string,
        gridSize: number,
        radius: number,
        isoLevel: number,
        fileType: MeshFileType,
        options?: WorkerCommandOptions
    ): Promise<ArrayBuffer | null> {
        return this.run<ArrayBuffer | null>(
            { command: "shim_export_metaballs_as_mesh_file", commandArgs: [imol, cid, gridSize, radius, isoLevel, fileType], returnType: "string" },
            false,
            options
        );
    }

    /**
     * Read a glTF file as one mesh per material. Journaled by default.
     *
     * @param sidecars - The files the glTF refers to (buffers, images).
     */
    async load_gltf_groups(fileData: ArrayBuffer | Uint8Array, name: string, sidecars: GltfSidecar[] = [], options?: WorkerCommandOptions): Promise<GltfGroupsJS> {
        return this.run<GltfGroupsJS>({ command: "shim_load_gltf_groups", commandArgs: [fileData, name, sidecars], returnType: "status" }, true, options);
    }

    // ---- Worker messages other than coot commands ----

    /** The map as CCP4 map file contents */
    async get_map(imol: number, options?: WorkerCommandOptions): Promise<ArrayBuffer> {
        const reply = await this.workerMessage<never>({ message: "get_map", molNo: imol }, options);
        return (reply.data.result as unknown as { mapData: ArrayBuffer }).mapData;
    }

    /** The contents of a reflection data file the worker keeps for a map (see `shim_associate_data_mtz_file_with_map`) */
    async get_mtz_data(imol: number, fileName: string, options?: WorkerCommandOptions): Promise<Uint8Array> {
        const reply = await this.workerMessage<never>({ message: "get_mtz_data", molNo: imol, fileName }, options);
        return (reply.data.result as unknown as { mtzData: Uint8Array }).mtzData;
    }

    /** Delete a file the worker keeps (e.g. a map's reflection data) */
    async delete_file_name(fileName: string, options?: WorkerCommandOptions): Promise<void> {
        await this.workerMessage({ message: "delete_file_name", fileName }, options);
    }
}

/** @deprecated Renamed {@link WorkerWrapper}: the worker runs more than coot. */
export const CootCommandWrapper = WorkerWrapper;
/** @deprecated Renamed {@link WorkerWrapper}: the worker runs more than coot. */
export type CootCommandWrapper = WorkerWrapper;
