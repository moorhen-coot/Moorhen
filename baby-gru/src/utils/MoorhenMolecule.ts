import { Store } from "@reduxjs/toolkit";
import * as mat3 from "gl-matrix/mat3";
import * as mat4 from "gl-matrix/mat4";
import * as quat4 from "gl-matrix/quat";
import * as vec3 from "gl-matrix/vec3";
import "pako";
import { quatToMat4 } from "../WebGLgComponents/quatToMat4.js";
import { isDarkBackground } from "../WebGLgComponents/webGLUtils";
import { enqueueSnackbar, setOrigin, setQuat, setRequestDrawScene, setZoom } from "../store";
import { type MoleculeRecord, hideMolecule, removeMoleculeRecord } from "../store/moleculesSlice";
import { gemmi } from "../types/gemmi";
import { libcootApi } from "../types/libcoot";
import { webGL } from "../types/mgWebGL";
import { moorhen } from "../types/moorhen";
import { privateer } from "../types/privateer";
import { ColourRule, ColourRuleType } from "./MoorhenColourRule";
import { MoleculeRepresentation, RepresentationStyles, gaussianSurfSettings, m2tParameters, residueEnvironmentOptions } from "./Representation/MoorhenMoleculeRepresentation";
import type { wormOptions } from "./Representation/wormRadii";
import { cidBuildParams } from "./Representation/RepresentationBuilder";
import { groupLinksForCoot, planCrossRepresentationLinks, readConnections } from "./Representation/crossRepresentationLinks";
import type { PlannedLink } from "./Representation/crossRepresentationLinks";
import {
    centreOnGemmiAtoms,
    doDownload,
    formatLigandSVG,
    getCentreAtom,
    getCidAltConf,
    getRandomMoleculeColour,
    guid,
    moleculeNameFromFileName,
    parseAtomInfoLabel,
    readGemmiCifDocument,
    readGemmiStructure,
    restrictCidToAltConf,
} from "./utils";
import { ZOOM_DIVISOR, moleculeDiameter } from "./moleculeExtent";
import { SeqElement } from "@/components/sequence-viewer/MoorhenSeqViewTypes";
import { MoleculeToSeqViewerSequences } from "@/components/sequence-viewer/utils";
import { MoorhenInstance } from "@/InstanceManager/index";
import { CommandCentre } from "@/InstanceManager/CommandCentre/index";
import { fetchMonomerDictionary } from "./monomerLibrary";
import { queueMoleculeRecord, queuedMoleculeRecord } from "./moleculeRecords";
import { ALL_MOLECULES, readDictionary, splitDictionary } from "./dictionaries";

export type ResidueInfo = {
    resCode: string;
    resNum: number;
    cid: string;
};

export type LigandInfo = {
    resName: string;
    chainName: string;
    resNum: string;
    modelName: string;
    cid: string;
    svg?: string;
    flev_svg?: string;
    smiles?: string;
    chem_comp_info?: { first: string; second: string }[];
};

export type Sequence = {
    name: string;
    chain: string;
    type: number;
    sequence: ResidueInfo[];
};

export type ChemShift = {
    atom: string;
    chain: string;
    element: string;
    isotope: number;
    resname: string;
    seq: number;
    chemshift: number;
    uncertainty?: number;
    ambiguityFlag: boolean;
}

export type NEFRestraint = {
    atom1: string;
    chain1: string;
    atom2: string;
    chain2: string;
    res1: string;
    res2: string;
    name1: number;
    name2: number;
    ambiguityFlag: boolean;
    restraintID: number;
}

/**
 * Whether a representation's buffer is a mesh, rather than one of the plain records appendOtherData
 * also returns for text labels and textured images ({labels, uuid}, {texturedShapes, uuid}).
 * Those records are published to the store with the meshes, and the store freezes plain objects,
 * so setting a property on one throws ("Cannot add property ..., object is not extensible").
 */
const isMeshBuffer = (buffer: unknown): buffer is moorhen.DisplayObject =>
    typeof buffer === "object" && buffer !== null && "bufferTypes" in buffer;

/** The metadata key of a fitted ligand pose's correlation with the map (higher is better) */
export const FIT_CORRELATION_KEY = "Fit correlation";
/** The metadata key of the volume of the density blob a ligand pose was fitted into */
export const FIT_CLUSTER_VOLUME_KEY = "Fitted density volume";

/**
 * Represents a molecule
 * @property {string} name - The name assigned to this molecule instance
 * @property {number} molNo - The imol assigned to this molecule instance
 * @property {boolean} atomsDirty - Whether the cached atoms are outdated
 * @property {boolean} symmetryOn - Whether the symmetry is currently being displayed
 * @property {object} sequences - List of sequences present in the molecule
 * @property {object} gemmiStructure - Object representation of the cached gemmi structure for this molecule
 * @property {object} gemmiDocument - Object representation of the cached gemmi document for this molecule
 * @property {React.RefObject<moorhen.CommandCentre>} commandCentre - A react reference to the command centre instance
 * @property {React.RefObject<webGL.MGWebGL>} glRef - A react reference to the MGWebGL instance
 * @property {string} monomerLibraryPath - A string with the path to the monomer library, relative to the root of the app
 * @constructor
 * @param {React.RefObject<moorhen.CommandCentre>} commandCentre - A react reference to the command centre instance
 * @param {React.RefObject<webGL.MGWebGL>} glRef - A react reference to the MGWebGL instance
 * @param {Store} [store=undefined] - A Redux store. By default Moorhen Redux store will be used
 * @param {string} [monomerLibraryPath="./monomers"] - A string with the path to the monomer library, relative to the root of the app
 * @example
 * import { MoorhenMolecule } from 'moorhen';
 *
 * const example = async () => {
 *    // Create a new molecule
 *    const molecule = new MoorhenMolecule(commandCentre, glRef, monomerLibraryPath);
 *    const backgroundColor = useSelector((state: moorhen.State) => state.sceneSettings.backgroundColor)
 *
 *    // Set some defaults
 *    molecule.setBackgroundColour(backgroundColor)
 *
 *    // Load file from a URL
 *    await molecule.loadToCootFromURL('/uri/to/file.pdb', 'mol-1');
 *
 *    // Draw coot bond representation and centre on molecule
 *    await molecule.fetchIfDirtyAndDraw('CBs');
 *    await molecule.centreOn();
 *
 *    // Delete molecule
 *    await molecule.delete();
 * }
 */
export class MoorhenMolecule {
    type: string;
    atomCount: number;
    moorhenInstance: MoorhenInstance;
    commandCentre: CommandCentre;
    atomsDirty: boolean;
    name: string;
    molNo: number | null;
    gemmiStructure: gemmi.Structure;
    private _numberOfModels: number;
    gemmiDocument: gemmi.cifDocument;
    sequences: Sequence[];
    representations: moorhen.MoleculeRepresentation[];
    ligands: LigandInfo[];
    ligandDicts: { [comp_id: string]: string };
    /**
     * Facts about the molecule as plain strings, by name: what a file said about it that is not a
     * structure (a docking score: "Vina score" from a PDBQT), or whatever a host wants to attach (set
     * entries on it directly). Every entry is shown under a ligand's 2D drawing on its ligand card,
     * and saved in sessions.
     */
    metadata: Record<string, string>;
    connectedToMaps: number[];
    excludedSelections: string[];
    excludedCids: string[];
    symmetryOn: boolean;
    biomolOn: boolean;
    symmetryRadius: number;
    symmetryMatrices: number[][][];
    gaussianSurfaceSettings: gaussianSurfSettings;
    isDarkBackground: boolean;
    defaultBondOptions: moorhen.cootBondOptions;
    defaultM2tParams: m2tParameters;
    defaultResidueEnvironmentOptions: residueEnvironmentOptions;
    displayObjectsTransformation: { origin: [number, number, number]; quat: any; centre: [number, number, number] };
    uniqueId: string;
    monomerLibraryPath: string;
    defaultColourRules: moorhen.ColourRule[];
    adaptativeBondsRepresentation: moorhen.MoleculeRepresentation;
    hoverRepresentation: moorhen.MoleculeRepresentation;
    unitCellRepresentation: moorhen.MoleculeRepresentation;
    environmentRepresentation: moorhen.MoleculeRepresentation;
    selectionRepresentation: moorhen.MoleculeRepresentation;
    hasGlycans: boolean;
    hasDNA: boolean;
    restraints: { maxRadius: number; cid: string }[];
    isLigand: boolean;
    coordsFormat: moorhen.coorFormats;
    cachedPrivateerValidation: privateer.ResultsEntry[];
    cachedPrivateerCremerPopleParameters: privateer.CremerPopleParameters[];
    cachedGemmiAtoms: moorhen.AtomInfo[];
    cachedLigandSVGs: { [key: string]: string };
    moleculeDiameter: number;
    adaptativeBondsEnabled: boolean;
    store: Store;
    headerInfo: libcootApi.headerInfoJS;
    isMRSearchModel: boolean;
    chemShifts: ChemShift[];
    NEFRestraints: NEFRestraint[];
    NEFRestraintRepresentation: moorhen.MoleculeRepresentation;
    moleculeCardState: { showXpidList: boolean };
    private _seqViewerData: SeqElement[]
    moleculeChangedCallbacks: ((molecule: string, changeType: string) => void)[];
    /**
     * Links drawn between two bond representations, one internal layer per representation whose
     * style they take (see crossRepresentationLinks.ts). Not in `representations`: they are not
     * something to list, edit or delete, and follow the representations they join.
     */
    crossRepresentationLinkLayers: Map<string, { layer: moorhen.MoleculeRepresentation; signature: string }> = new Map();
    /**
     * The representations that held an end of a link at the last look. They are asked to report
     * their changes whatever their style now is (see notifyCrossRepresentationLinks).
     */
    crossRepresentationLinkParticipants: Set<string> = new Set();
    private crossLinksTimer: ReturnType<typeof setTimeout> | null = null;
    private crossLinksRunning: Promise<void> | null = null;
    private crossLinksAgain = false;
    private crossLinksDisposed = false;
    private cootColourStateQueue: Promise<unknown> = Promise.resolve();

    constructor(moorhenInstance: MoorhenInstance) {
        this.type = "molecule";
        this.moorhenInstance = moorhenInstance;
        this.store = moorhenInstance.store;
        this.commandCentre = moorhenInstance.commandCentre;
        this.monomerLibraryPath = moorhenInstance.paths.monomerLibraryPath;
        this.atomsDirty = true;
        this.name = "unnamed";
        this.molNo = null;
        this.coordsFormat = null;
        this.gemmiStructure = null;
        this.gemmiDocument = null;
        this.sequences = [];
        this.headerInfo = null;
        this.cachedGemmiAtoms = null;
        this.cachedLigandSVGs = null;
        this.cachedPrivateerValidation = null;
        this.ligands = null;
        this.ligandDicts = {};
        this.metadata = {};
        this.connectedToMaps = null;
        this.representations = [];
        this.excludedSelections = [];
        this.excludedCids = [];
        this.symmetryOn = false;
        this.biomolOn = false;
        this.symmetryRadius = 25;
        this.symmetryMatrices = [];
        this.isDarkBackground = false;
        this.atomCount = null;
        this.gaussianSurfaceSettings = {
            sigma: 4.4,
            countourLevel: 4.0,
            boxRadius: 5.0,
            gridScale: 0.7,
            bFactor: 100,
        };
        this.defaultBondOptions = {
            // Enum value: 1 = Coarse, 2 = Nice, 3 = Smooth (NOT the slider value 1/50/100)
            smoothness: 2,
            width: 0.1,
            atomRadiusBondRatio: 2,
            showAniso: false,
            showOrtep: false,
            showHs: true,
        };
        this.defaultM2tParams = {
            ribbonStyleCoilThickness: 0.3,
            ribbonStyleHelixWidth: 1.2,
            ribbonStyleStrandWidth: 1.2,
            ribbonStyleArrowWidth: 1.5,
            ribbonStyleDNARNAWidth: 1.5,
            ribbonStyleAxialSampling: 6,
            cylindersStyleAngularSampling: 6,
            cylindersStyleCylinderRadius: 0.2,
            cylindersStyleBallRadius: 0.2,
            surfaceStyleProbeRadius: 1.4,
            ballsStyleRadiusMultiplier: 1,
            nucleotideRibbonStyle: "StickBases",
            dishStyleAngularSampling: 32,
            ssUsageScheme: 2,
        };
        this.defaultResidueEnvironmentOptions = {
            maxDist: 3.5,
            adaptiveDist: 8.0,
            backgroundRepresentation: "CRs",
            focusRepresentation: "CBs",
            labelled: true,
            showHBonds: true,
            showContacts: true,
            showNEF: false,
        };
        this.restraints = [];
        this.adaptativeBondsEnabled = false;
        this.hasDNA = false;
        this.hasGlycans = false;
        this.isLigand = false;
        this.isMRSearchModel = false;
        this.displayObjectsTransformation = { origin: [0, 0, 0], quat: null, centre: [0, 0, 0] };
        this.uniqueId = guid();
        this.defaultColourRules = null;
        this.moleculeDiameter = null;
        this.unitCellRepresentation = new MoleculeRepresentation("unitCell", "/*/*/*/*", this.commandCentre);
        this.unitCellRepresentation.setParentMolecule(this);
        this.environmentRepresentation = new MoleculeRepresentation("environment", null, this.commandCentre);
        this.environmentRepresentation.setParentMolecule(this);
        this.hoverRepresentation = new MoleculeRepresentation("hover", null, this.commandCentre);
        this.hoverRepresentation.setParentMolecule(this);
        this.selectionRepresentation = new MoleculeRepresentation("residueSelection", null, this.commandCentre);
        this.selectionRepresentation.setParentMolecule(this);
        this.adaptativeBondsRepresentation = new MoleculeRepresentation("adaptativeBonds", null, this.commandCentre);
        this.adaptativeBondsRepresentation.setParentMolecule(this);
        this.chemShifts = [];
        this.NEFRestraints = [];
        this.moleculeCardState = { showXpidList: false };
        this.NEFRestraintRepresentation = new MoleculeRepresentation("NEFRestraints", null, this.commandCentre);
        this.NEFRestraintRepresentation.setParentMolecule(this);
    }

    /**
     * Replace the current molecule with the model in a file
     * @param {string} fileUrl - The uri to the file with the new model
     */
    async replaceModelWithFile(fileUrl: string): Promise<void> {
        let coordData: string;
        let fetchResponse: Response;

        try {
            fetchResponse = await fetch(fileUrl);
        } catch (err) {
            return Promise.reject(`Unable to fetch file ${fileUrl}`);
        }

        if (fetchResponse.ok) {
            coordData = await fetchResponse.text();
        } else {
            return Promise.reject(`Error fetching data from url ${fileUrl}`);
        }

        return this.replaceModelWithCoordData(coordData);
    }

    /**
     * Replace the current molecule some file contents
     * @param {string} coordData - The coord data for new model
     */
    async replaceModelWithCoordData(coordData: string): Promise<void> {
        const cootResponse = await this.commandCentre.cootCommand(
            {
                returnType: "status",
                command: "replace_molecule_by_model_from_string",
                commandArgs: [this.molNo, coordData],
                changesMolecules: [this.molNo],
            },
            true
        );

        if (cootResponse.data.result.status === "Completed") {
            this.atomsDirty = true;
            return this.redraw().then(() => {
                // as these call are often chained, we should do the trigger refine from the caller, not here
                // this.moorhenInstance.triggerMoleculeChanged(this.uniqueId, "new")(this.uniqueId, "new"));
            });
        }

        return Promise.reject(cootResponse.data.result.status);
        
    }

    /**
     * Turn on/off molecule symmetry
     */
    toggleBiomolecule(): void {
        this.biomolOn = !this.biomolOn;
        if (this.biomolOn) {
            this.symmetryOn = false;
        } else {
            this.representations.forEach(representation => {
                representation.buffers?.forEach(buffer => {
                    if (isMeshBuffer(buffer)) buffer.changeColourWithSymmetry = true;
                });
            });
        }
        return this.drawBiomolecule();
    }

    /**
     * Turn on/off molecule symmetry
     */
    toggleSymmetry(): Promise<void> {
        this.symmetryOn = !this.symmetryOn;
        if (this.symmetryOn) {
            this.biomolOn = false;
            this.representations.forEach(representation => {
                representation.buffers?.forEach(buffer => {
                    if (isMeshBuffer(buffer)) buffer.changeColourWithSymmetry = true;
                });
            });
        }
        return this.drawSymmetry();
    }

    /**
     * Set the radius to draw symmetry mates
     * @param {number} radius - Symmetry mates with an atom within this radius will be drawn
     */
    setSymmetryRadius(radius: number): Promise<void> {
        this.symmetryRadius = radius;
        return this.drawSymmetry();
    }

    /**
     * Fetch the matrices representing the biomolecule of the current model from gemmi
     */
    fetchBiomoleculeMatrix(): void {
        this.symmetryMatrices = [];
        if (this.biomolOn) {
            const assemblies = this.gemmiStructure.assemblies;
            const n_assembly = assemblies.size();
            //if (n_assembly > 0) { // Just doing this with get(0) below ignores some matrices which is wrong.
            //const assembly = assemblies.get(1)
            for (let i_as = 0; i_as < n_assembly; i_as++) {
                // But this with get(i_as) applies all mats to all chains which is also wrong.
                const assembly = assemblies.get(i_as);
                console.log("assembly");
                console.log(assembly.name);
                const generators = assembly.generators;
                const n_gen = generators.size();
                console.log("n_gen", n_gen);
                for (let i_gen = 0; i_gen < n_gen; i_gen++) {
                    const gen = generators.get(i_gen);
                    const operators = gen.operators;
                    const n_op = operators.size();
                    const chains = gen.chains;
                    const subchains = gen.subchains;
                    const n_chains = chains.size();
                    const n_subchains = subchains.size();

                    for (let i_op = 0; i_op < n_op; i_op++) {
                        const mat16 = [];
                        const op = operators.get(i_op);
                        const transform = op.transform;
                        const vec = transform.vec;
                        const mat = transform.mat;

                        if (mat.is_identity() && Math.abs(vec.x) < 1e-4 && Math.abs(vec.y) < 1e-4 && Math.abs(vec.z) < 1e-4) {
                            continue;
                        }

                        const mat_array = mat.as_array();
                        console.log(mat_array);

                        const matrot = mat4.create();
                        mat4.set(
                            matrot,
                            mat_array[0],
                            mat_array[1],
                            mat_array[2],
                            0.0,
                            mat_array[3],
                            mat_array[4],
                            mat_array[5],
                            0.0,
                            mat_array[6],
                            mat_array[7],
                            mat_array[8],
                            0.0,
                            0.0,
                            0.0,
                            0.0,
                            1.0
                        );
                        const matvec = mat4.create();
                        mat4.set(matvec, 1.0, 0.0, 0.0, 0.0, 0.0, 1.0, 0.0, 0.0, 0.0, 0.0, 1.0, 0.0, -vec.x, -vec.y, -vec.z, 1.0);

                        mat4.multiply(matrot, matrot, matvec);

                        mat16.push(matrot[0]);
                        mat16.push(matrot[1]);
                        mat16.push(matrot[2]);
                        mat16.push(matrot[3]);
                        mat16.push(matrot[4]);
                        mat16.push(matrot[5]);
                        mat16.push(matrot[6]);
                        mat16.push(matrot[7]);
                        mat16.push(matrot[8]);
                        mat16.push(matrot[9]);
                        mat16.push(matrot[10]);
                        mat16.push(matrot[11]);
                        mat16.push(matrot[12]);
                        mat16.push(matrot[13]);
                        mat16.push(matrot[14]);
                        mat16.push(matrot[15]);

                        this.symmetryMatrices.push(mat16);
                        transform.delete();
                        vec.delete();
                        mat.delete();
                        op.delete();
                    }
                    operators.delete();
                    gen.delete();
                    subchains.delete();
                    chains.delete();
                }
                generators.delete();
                assembly.delete();
            }
            assemblies.delete();
        }
        console.log("Number of matrices", this.symmetryMatrices.length);
    }

    /**
     * Fetch the symmetry matrix for the current model from libcoot api
     */
    async fetchSymmetryMatrix(): Promise<void> {
        if (!this.symmetryOn) {
            this.symmetryMatrices = [];
        } else {
            const originState = this.store.getState().sceneSettings.origin;
            const selectionCentre: number[] = originState.map(coord => -coord);
            const response = (await this.commandCentre.cootCommand(
                {
                    returnType: "symmetry",
                    command: "get_symmetry_with_matrices",
                    commandArgs: [this.molNo, this.symmetryRadius, ...selectionCentre],
                },
                false
            )) as moorhen.WorkerResponse<{ matrix: number[][] }[]>;
            this.symmetryMatrices = response.data.result.result.map(symm => symm.matrix);
        }
    }

    /**
     * Draw symmetry mates for the current molecule
     * @param {boolean} [fetchSymMatrix=true] - Indicates whether a new symmetry matrix must be fetched from libcoot api
     */
    drawBiomolecule(fetchSymMatrix: boolean = true): void {
        if (this.symmetryOn) {
            console.warn("Biomolecule will not be drawn when Crystal symmetry is being shown.");
            return;
        }
        if (fetchSymMatrix) {
            this.fetchBiomoleculeMatrix();
        }
        this.representations.forEach(representation => representation.drawSymmetry());
        this.representations.forEach(representation => {
            representation.buffers?.forEach(buffer => {
                if (isMeshBuffer(buffer)) buffer.changeColourWithSymmetry = false;
            });
        });
        if (this.adaptativeBondsEnabled) {
            this.adaptativeBondsRepresentation.drawSymmetry();
        }
    }

    /**
     * Draw symmetry mates for the current molecule
     * @param {boolean} [fetchSymMatrix=true] - Indicates whether a new symmetry matrix must be fetched from libcoot api
     */
    async drawSymmetry(fetchSymMatrix: boolean = true): Promise<void> {
        if (this.biomolOn) {
            console.warn("Crystal symmetry will not be drawn when biomolecule is being shown.");
            return;
        }
        if (fetchSymMatrix) {
            await this.fetchSymmetryMatrix();
        }
        this.representations.forEach(representation => representation.drawSymmetry());
        if (this.adaptativeBondsEnabled) {
            this.adaptativeBondsRepresentation.drawSymmetry();
        }
    }

    /**
     * Set the background colour where the molecule is being drawn. Used to detect whether the background is dark and molecule needs to be rendered using lighter colours.
     * @param {number[]} backgroundColour - The rgba indicating the background colour
     */
    setBackgroundColour(backgroundColour: [number, number, number, number]) {
        this.isDarkBackground = isDarkBackground(...backgroundColour);
    }

    /**
     * Tell the user that gemmi could not read this molecule's coordinates.
     *
     * Coot may still have read them, so the molecule draws, but everything Moorhen takes from the
     * gemmi copy - sequences, ligands, hovered-atom details, selections by CID - will be missing
     * or stale. That is worth a toast rather than only a line in the console.
     */
    private warnGemmiParseFailure(err: unknown): void {
        console.warn("Issue parsing coordinates into Gemmi structure", err);
        this.store.dispatch(
            enqueueSnackbar({
                message: `Could not fully read ${this.name}: sequences, ligands and atom details may be missing`,
                variant: "warning",
            })
        );
    }

    /**
     * Update the cached gemmi structure for this molecule
     */
    async updateGemmiStructure(coordString: string): Promise<void> {
        this.freeGemmiStructure();
        this.cachedGemmiAtoms = null;
        this.gemmiStructure = readGemmiStructure(coordString, this.name);
        window.gemmiModule.gemmi_setup_entities(this.gemmiStructure);
        // Only override if this is mmcif
        window.gemmiModule.gemmi_add_entity_types(this.gemmiStructure, this.coordsFormat === "mmcif");
        this.parseSequences();
        this.updateLigands();
        try {
            //Only do this with original cif file - we (probably) want original header info.
            if (!this.gemmiDocument) {
                this.gemmiDocument = readGemmiCifDocument(coordString as string);
            }
        } catch (e) {
            this.gemmiDocument = null;
        }
    }

    /**
     * Get the unit cell parameters for the molecule
     * @returns An object with the unit cell parameters
     */
    getUnitCellParams(): { a: number; b: number; c: number; alpha: number; beta: number; gamma: number } {
        if (this.gemmiStructure === null) {
            return;
        }

        const structure = this.gemmiStructure.clone();
        const unitCell = this.gemmiStructure.cell;

        const unitCellParams = {
            a: unitCell.a,
            b: unitCell.b,
            c: unitCell.c,
            alpha: unitCell.alpha,
            beta: unitCell.beta,
            gamma: unitCell.gamma,
        };

        structure.delete();
        unitCell.delete();

        return unitCellParams;
    }

    /**
     * Get the CIDs for all residues wihtin a distance threshold of a set of residues
     * @param {string} selectionCid - The CID indicating the selection of residues used for the search
     * @param {number} radius - The radius used in the search
     * @param {number} minDist - Minimum distance for the serch
     * @param {number} maxDist - Maximum distance for the search
     * @returns {Promise<string[]>} List of CIDs with the residues found within the radius of search
     */
    async getNeighborResiduesCids(selectionCid: string, maxDist: number): Promise<string[]> {
        const response = (await this.commandCentre.cootCommand(
            {
                returnType: "status",
                command: "get_neighbours_cid",
                commandArgs: [this.molNo, selectionCid, maxDist],
            },
            false
        )) as moorhen.WorkerResponse<string>;

        // Guard against a missing/empty backend response so callers get an empty
        // list to handle rather than a thrown "cannot read .split of undefined".
        const rawResult = response?.data?.result?.result;
        if (typeof rawResult !== "string" || rawResult.length === 0) {
            return [];
        }

        const multiCidRanges: string[] = rawResult.split("||");
        const fixedAltConf = multiCidRanges.map(cid => `${cid}:*`);
        return fixedAltConf;
    }

    /**
     * Parse the sequences in the molecule
     */
    parseSequences(): void {
        if (this.gemmiStructure === null) {
            return;
        }

        const result: Sequence[] = [];
        const sequenceInfoVec = window.gemmiModule.get_sequence_info(this.gemmiStructure, this.name);
        const sequenceInfoVecSize = sequenceInfoVec.size();
        for (let i = 0; i < sequenceInfoVecSize; i++) {
            const sequenceInfo = sequenceInfoVec.get(i);
            const sequenceInfoSeq = sequenceInfo.sequence;
            const currentSequence: ResidueInfo[] = [];
            const sequenceInfoSize = sequenceInfoSeq.size();
            for (let i = 0; i < sequenceInfoSize; i++) {
                currentSequence.push(sequenceInfoSeq.get(i));
            }
            sequenceInfoSeq.delete();
            result.push({
                name: sequenceInfo.name,
                chain: sequenceInfo.chain,
                type: sequenceInfo.type,
                sequence: currentSequence,
            });
        }
        sequenceInfoVec.delete();

        this.sequences = result;
        // Do not cache seqViewer data while molNo is not yet assigned (e.g. during
        // the initial load, parseSequences runs before read_coords_string returns),
        // otherwise the cached data would permanently carry molNo === null and
        // residue selection/interaction in the sequence viewer would break.
        if (this.molNo !== null) {
            this.updateSeqViewerData();
        }
        this.hasDNA = this.sequences.some(sequence => [3, 4, 5].includes(sequence.type));
    }

    updateSeqViewerData() {
        if (this.sequences.length === 0) {
            this._seqViewerData = [];
            return;
        }
        this._seqViewerData = MoleculeToSeqViewerSequences(this);
    }

    get seqViewerData(): SeqElement[] {
        const cachedMolNo = this._seqViewerData?.[0]?.molNo;
        const needsRefresh =
            !this._seqViewerData ||
            this._seqViewerData.length === 0 ||
            (this.molNo !== null && cachedMolNo !== this.molNo);
        if (needsRefresh) {
            this.updateSeqViewerData();
        }
        return this._seqViewerData;
    }

    set seqViewerData(newData: SeqElement[]) {
        this._seqViewerData = newData;
    }

        /**
     * Check if the molecule instance consists of a ligand
     * @returns {boolean} True if the molecule is a ligand
     */
    /**
     * Whether this molecule is only ligands: no polymer residue (see checkIsLigand, a gemmi test on
     * entity types) and at least one ligand, so a molecule of waters only is not one. The Models panel
     * lists these molecules together, by name, instead of a full card each, and a molecule that is not
     * one cannot be merged into one.
     */
    isLigandOnly(): boolean {
        return this.isLigand && (this.ligands?.length ?? 0) > 0;
    }

    checkIsLigand(): boolean {
        const isLigand = true;
        this.isLigand = window.gemmiModule.structure_is_ligand(this.gemmiStructure);
        return isLigand;
    }

    /**
     * Delete this molecule instance
     * @param {boolean} [popBackImol=false] - Indicates whether the imol for this molecule instance should be popped back (useful for ephemeral molecules)
     * @param {boolean} [doJournal=true] - Record the deletion in the command history (false for a molecule that never made it into the session, e.g. a file a batch failed to load)
     */
    async delete(popBackImol: boolean = false, doJournal: boolean = true): Promise<moorhen.WorkerResponse> {
        this.crossLinksDisposed = true;
        if (this.crossLinksTimer) clearTimeout(this.crossLinksTimer);
        this.crossRepresentationLinkLayers.forEach(({ layer }) => layer.deleteBuffers());
        this.crossRepresentationLinkLayers.clear();
        this.hoverRepresentation?.deleteBuffers();
        this.unitCellRepresentation?.deleteBuffers();
        this.environmentRepresentation?.deleteBuffers();
        this.selectionRepresentation?.deleteBuffers();
        this.adaptativeBondsRepresentation?.deleteBuffers();
        this.representations.forEach(representation => representation.deleteBuffers());
        this.closeRecord();
        this.store.dispatch(setRequestDrawScene(true));
        const response = (await this.commandCentre.cootCommand(
            {
                returnType: "status",
                command: popBackImol ? "pop_back" : "close_molecule",
                commandArgs: popBackImol ? [] : [this.molNo],
            },
            doJournal
        )) as moorhen.WorkerResponse<number>;
        this.freeGemmiStructure();
        return response;
    }

    /**
     * Forget a molecule that Coot never read (e.g. a file that failed to load): its record, the
     * dictionaries recorded for it and its gemmi structure. Use delete() for a molecule Coot read.
     */
    forget(): void {
        this.closeRecord();
        this.freeGemmiStructure();
    }

    /**
     * Free the gemmi structure and drop the reference to it.
     *
     * Dropping it matters as much as freeing it: anything still holding this molecule (an old
     * props object, a closure) would otherwise reach a freed embind object, and every property on
     * it throws "cannot call emscripten binding method ... on deleted object" when read. React's
     * development build reads them when it diffs a changed `molecules` prop for its performance
     * track - it walks inherited enumerable keys, which embind getters are.
     */
    private freeGemmiStructure(): void {
        if (this.gemmiStructure && !this.gemmiStructure.isDeleted()) {
            this.gemmiStructure.delete();
        }
        this.gemmiStructure = null;
    }

    /** No more record for this molecule, and none written back by a refresh still in flight */
    private closeRecord(): void {
        this.recordClosed = true;
        queueMoleculeRecord(this.store, this.uniqueId, null);
        this.store.dispatch(removeMoleculeRecord(this.uniqueId));
    }

    /**
     * Transfer metadata stored in this molecule instance to other molecule
     * @param {morhen.Molecule} otherMolecule - The molecule where the metadata will be transferred
     * @param {boolean} [transferDicts=true] - Indicates whether ligand dictionaries should also be transferred
     */
    async transferMetaData(otherMolecule: moorhen.Molecule, transferDicts: boolean = true) {
        otherMolecule.defaultBondOptions = this.defaultBondOptions;
        otherMolecule.defaultM2tParams = this.defaultM2tParams;
        otherMolecule.environmentRepresentation = this.environmentRepresentation;
        otherMolecule.coordsFormat = this.coordsFormat;
        otherMolecule.isLigand = this.isLigand;
        otherMolecule.hasGlycans = this.hasGlycans;
        otherMolecule.hasDNA = this.hasDNA;
        otherMolecule.isDarkBackground = this.isDarkBackground;
        if (transferDicts) {
            await this.transferLigandDicts(otherMolecule);
        }
    }

    /**
     * Transfer ligand dictionaries stored in this molecule instance to other molecule
     * @param {morhen.Molecule} toMolecule - The molecule where the metadata will be transferred
     * @param {boolean} [override=false] - Override ligand dictionaries already stored under the same ligand name in the other molecule instance
     */
    async transferLigandDicts(toMolecule: moorhen.Molecule, override: boolean = false) {
        await Promise.all(
            Object.keys(this.ligandDicts).map(async key => {
                if (override || !Object.hasOwn(toMolecule.ligandDicts, key)) {
                    await toMolecule.addDict(this.ligandDicts[key]);
                }
            })
        );
    }

    /**
     * Copy molecule into a new instance
     * @returns {moorhen.Molecule} New molecule instance
     */
    async copyMolecule(doRedraw: boolean = true): Promise<moorhen.Molecule> {
        const state = this.store.getState();
        const useGemmi = state.generalStates.useGemmi;
        const use_gemmi_response = await this.commandCentre.cootCommand(
            {
                returnType: "status",
                command: "set_use_gemmi",
                commandArgs: [useGemmi],
            },
            true
        );
        const coordString = await this.getAtoms();
        const newMolecule = new MoorhenMolecule(this.moorhenInstance);
        newMolecule.name = `${this.name}-copy`;

        const response = (await this.commandCentre.cootCommand(
            {
                returnType: "status",
                command: "read_coords_string",
                commandArgs: [coordString, newMolecule.name],
            },
            true
        )) as moorhen.WorkerResponse<libcootApi.PairType<number, moorhen.coorFormats>>;

        newMolecule.molNo = response.data.result.result.first;

        await this.transferMetaData(newMolecule);
        await newMolecule.fetchDefaultColourRules();
        if (doRedraw) {
            await newMolecule.fetchIfDirtyAndDraw("CBs");
        }
        return newMolecule;
    }

    /**
     * Copy a fragment of the current model into a new molecule using a selection CID
     * @param {string} cid - The CID selection indicating the residues that will be copied into the new fragment
     * @param {boolean} [doRecentre=true] - Indicates whether the view should re-centre on the new copied fragment
     * @param {boolean} [style="CBs"] - Indicates the style used to draw the copied fragment (only takes effect if doRecentre=true)
     * @returns {Promise<moorhen.Molecule>}  New molecule instance
     */
    async copyFragmentUsingCid(
        cid: string,
        doRecentre: boolean = true,
        style: moorhen.RepresentationStyles = "CBs"
    ): Promise<moorhen.Molecule> {
        const response = (await this.commandCentre.cootCommand(
            {
                returnType: "status",
                command: "copy_fragment_using_cid",
                commandArgs: [this.molNo, cid],
            },
            true
        )) as moorhen.WorkerResponse<number>;
        const newMolecule = new MoorhenMolecule(this.moorhenInstance);
        newMolecule.name = `${this.name} fragment`;
        newMolecule.molNo = response.data.result.result;
        await this.transferMetaData(newMolecule);
        await newMolecule.fetchDefaultColourRules();
        if (doRecentre) {
            newMolecule.setAtomsDirty(true);
            await newMolecule.fetchIfDirtyAndDraw(style);
            await newMolecule.centreOn("/*/*/*/*", true, true);
        }
        return newMolecule;
    }

    /**
     * Copy a fragment of the current model into a new molecule for refinement
     * @param {string[]} cid - The CID selection indicating the residues that will be copied into the new fragment
     * @param {moorhen.Map} refinementMap - The map instance used in the refinement
     * @param {boolean} redraw - Indicate if the molecules should be redrawn
     * @param {boolean} redrawFragmentFirst - Indicate if the fragment should be redrawn first
     * @returns {moorhen.Molecule} A new molecule instance that can be used for refinement
     */
    async copyFragmentForRefinement(
        cid: string[],
        refinementMap: moorhen.Map,
        redraw: boolean = true,
        redrawFragmentFirst: boolean = true
    ): Promise<moorhen.Molecule> {
        const newMolecule = new MoorhenMolecule(this.moorhenInstance);
        const copyResult = await this.commandCentre.cootCommand(
            {
                returnType: "int",
                command: "copy_fragment_for_refinement_using_cid",
                commandArgs: [this.molNo, cid.join("||")],
            },
            false
        );

        if (copyResult.data.result.result !== -1) {
            newMolecule.molNo = copyResult.data.result.result;
            // Coot keeps dictionaries per molecule, and the copy is a new one: it needs the ligand
            // dictionaries before its refinement is set up, or a ligand is refined with no restraints
            await this.transferLigandDicts(newMolecule);
            await this.commandCentre.cootCommand(
                {
                    returnType: "status",
                    command: "init_refinement_of_molecule_as_fragment_based_on_reference",
                    commandArgs: [newMolecule.molNo, this.molNo, refinementMap.molNo],
                },
                false
            );
            newMolecule.setAtomsDirty(true);
            if (redraw) {
                const drawMissingLoops = this.store.getState().sceneSettings.drawMissingLoops;
                if (drawMissingLoops) {
                    await this.commandCentre.cootCommand(
                        {
                            command: "set_draw_missing_residue_loops",
                            returnType: "status",
                            commandArgs: [false],
                        },
                        false
                    );
                }
                await Promise.all(
                    cid.map(cid => {
                        return this.hideCid(cid, false);
                    })
                );
                if (redrawFragmentFirst) {
                    await newMolecule.fetchIfDirtyAndDraw("CBs");
                    await this.redraw();
                } else {
                    await this.redraw();
                    await newMolecule.fetchIfDirtyAndDraw("CBs");
                }
            }
        } else {
            console.warn(`Unable to copy fragment for refinement using cid ${cid} for molecule ${this.molNo}`);
        }

        return newMolecule;
    }

    /**
     * Merge a fragment that was used for refinement into the current molecule
     * @param {string[]} cid - The CID selection used to create the fragment
     * @param {moorhen.Molecule} fragmentMolecule - The fragment molecule
     * @param {boolean} [acceptTransform=true] - Indicates whether the transformation should be accepted
     * @param {boolean} [refineAfterMerge=false] - Indicates whether another cycle of refinement should be run after merging the fragment
     */
    async mergeFragmentFromRefinement(
        cid: string,
        fragmentMolecule: moorhen.Molecule,
        acceptTransform: boolean = true,
        refineAfterMerge: boolean = false
    ) {
        const drawMissingLoops = this.store.getState().sceneSettings.drawMissingLoops;
        if (drawMissingLoops) {
            await this.commandCentre.cootCommand(
                {
                    command: "set_draw_missing_residue_loops",
                    returnType: "status",
                    commandArgs: [true],
                },
                false
            );
        }

        await this.commandCentre.cootCommand(
            {
                returnType: "status",
                command: "clear_refinement",
                commandArgs: [this.molNo],
            },
            false
        );

        if (acceptTransform) {
            await this.commandCentre.cootCommand(
                {
                    returnType: "status",
                    command: "replace_fragment",
                    commandArgs: [this.molNo, fragmentMolecule.molNo, cid],
                    changesMolecules: [this.molNo],
                },
                !refineAfterMerge
            );
            if (refineAfterMerge) {
                await this.refineResiduesUsingAtomCid(cid, "LITERAL", 4000, false);
            }
            this.setAtomsDirty(true);
        }

        await this.unhideAll();
        await fragmentMolecule.delete(true);
                // as these call are often chhained, we should do the trigger refine from the caller, not here
        // this.moorhenInstance.triggerMoleculeChanged(this.uniqueId, "new")(this.uniqueId, "new")
    }

    /**
     * Load a new molecule from a file URL
     * @param {string} url - The url to the path with the data for the new molecule
     * @param {string} molName - The new molecule name
     * @param {object} [options] - Options passed to fetch API
     * @returns {Promise<moorhen.Molecule>} The new molecule
     */
    async loadToCootFromURL(url: RequestInfo | URL, molName: string, options?: RequestInit): Promise<moorhen.Molecule> {
        console.log(url);
        const response = await fetch(url, options);
        try {
            if (response.ok) {
                const coordData = await response.text();
                return this.loadToCootFromString(coordData, molName);
            } else {
                return Promise.reject(`Error fetching data from url ${url}`);
            }
        } catch (err) {
            return Promise.reject(err);
        }
    }

    /**
     * Load a new molecule from the contents of a file
     * @param {File} source - The input file
     * @returns {Promise<moorhen.Molecule>} The new molecule
     */
    async loadToCootFromFile(source: File): Promise<moorhen.Molecule> {
        try {
            const coordData = await source.text();
            const lowerName = source.name.toLowerCase();
            // A small-molecule CIF needs no handling here: loadToCootFromString recognises one
            // whichever way it arrives, so a file opened from the menu, a dropped file, a URL and
            // a string all load the same way.
            if (lowerName.endsWith(".mol")) {
                const response = (await this.commandCentre.cootCommand(
                    {
                        command: "mol_text_to_pdb",
                        commandArgs: [coordData, "UNL", 10, 100, true, false],
                        returnType: "str_str_pair",
                    },
                    true
                )) as moorhen.WorkerResponse<libcootApi.PairType<string, string>>;
                const pdb = response.data.result.result.first;
                const dict = response.data.result.result.second;
                const mol = await this.loadToCootFromString(pdb, source.name);
                await readDictionary(this, dict, mol, source.name);
                return mol;
            }
            return await this.loadToCootFromString(coordData, source.name);
        } catch (err) {
            return await Promise.reject(err);
        }
    }

    /**
     * Guess the coordinate format from the file contents
     * @param {string} coordDataString - The file contents
     * @returns {string} - The file format
     */
    static guessCoordFormat(coordDataString: string): moorhen.coorFormats {
        let result: moorhen.coorFormats = "pdb";
        try {
            const format = window.gemmiModule.guess_coord_data_format(coordDataString);
            if (format === 0) {
                // result = 'unknown'
            } else if (format === 1) {
                // result = 'detect'
            } else if (format === 2) {
                result = "pdb";
            } else if (format === 3) {
                result = "mmcif";
            } else if (format === 4) {
                // result = 'mmjson'
            } else if (format === 5) {
                // result = 'chemComp'
            }
        } catch (err) {
            console.warn(err);
            console.log("Unable to guess format of coords using gemmi... Defaulting to PDB format");
        }
        return result;
    }

    /**
     * Whether a coordinate string is a small-molecule (coreCIF) file rather than mmCIF or PDB.
     *
     * Such a file - from the COD or the CSD, say - gives its atoms as fractional coordinates in
     * _atom_site_fract_x, a tag no mmCIF or PDB file has, so that cheap test comes first and
     * gemmi's full parse is only run on files that pass it. Without it, every protein loaded
     * would be parsed twice.
     */
    static isSmallMoleculeCif(coordData: ArrayBuffer | string): boolean {
        if (typeof coordData !== "string" || !/_atom_site[._]fract_x/i.test(coordData)) {
            return false;
        }
        try {
            return window.gemmiModule.is_small_structure(coordData);
        } catch (err) {
            console.warn(err);
            return false;
        }
    }

    /**
     * Turn a small-molecule CIF into an mmCIF that Coot and gemmi can read, and give Coot the
     * restraint dictionary that comes with it.
     *
     * The structure becomes one residue in chain A, named after the CIF's data block. Coot alone
     * cannot read the original: it fails, and the loader then tries the file as a monomer
     * dictionary, which fails with a gemmi binding error instead of a useful message.
     * @returns {Promise<string>} The mmCIF text
     */
    private async smallMoleculeCifToMMCif(coordData: string, name: string): Promise<string> {
        const response = (await this.commandCentre.cootCommand(
            {
                command: "SmallMoleculeCifToMMCif",
                commandArgs: [coordData],
                returnType: "str_str_pair",
            },
            true
        )) as moorhen.WorkerResponse<libcootApi.PairType<string, string>>;
        const coordContent = response.data.result.result.first;
        const dictContent = response.data.result.result.second;
        //FIXME - I think I want specific molecule, but there is a circular dependency between mol and dicts
        // Read for every molecule, through readDictionary: recorded in the instance's list, so sessions save it
        await readDictionary(this, dictContent, null, name);
        return coordContent;
    }

    /**
     * Load a new molecule from a string: PDB, mmCIF, or a small-molecule CIF (made into mmCIF first)
     * @param {string} coordData - The molecule data
     * @param {string} name - The new molecule name
     * @returns {Promise<moorhen.Molecule>} The new molecule
     */
    async loadToCootFromString(coordData: ArrayBuffer | string, name: string): Promise<moorhen.Molecule> {
        this.freeGemmiStructure();

        if (MoorhenMolecule.isSmallMoleculeCif(coordData)) {
            coordData = await this.smallMoleculeCifToMMCif(coordData as string, name);
        }

        this.name = moleculeNameFromFileName(name);

        try {
            const state = this.store.getState();
            const useGemmi = state.generalStates.useGemmi;
            const use_gemmi_response = await this.commandCentre.cootCommand(
                {
                    returnType: "status",
                    command: "set_use_gemmi",
                    commandArgs: [useGemmi],
                },
                true
            );
            // Awaited so that a string gemmi cannot read is reported here rather than as an
            // unhandled rejection. It does not stop the load: Coot may still read what gemmi
            // cannot, and whether it did is what the caller checks, through molNo. Not a structure
            // at all, e.g. a ligand dictionary (from a .cif file or from SMILES): Coot's read below
            // says so too, and the caller then tries it as a dictionary.
            let gemmiParseError: unknown = null;
            try {
                await this.updateGemmiStructure(coordData as string);
            } catch (err) {
                gemmiParseError = err;
            }
            this.atomsDirty = false;
            const response = (await this.commandCentre.cootCommand(
                {
                    returnType: "status",
                    command: "read_coords_string",
                    commandArgs: [coordData, this.name],
                },
                true
            )) as moorhen.WorkerResponse<libcootApi.PairType<number, moorhen.coorFormats>>;
            this.molNo = response.data.result.result.first;
            this.coordsFormat = response.data.result.result.second;
            // Not a structure (e.g. a ligand dictionary): the caller checks molNo === -1 and tries
            // something else, so don't query Coot about a molecule that does not exist.
            if (this.molNo === -1) {
                return this;
            }
            await Promise.all([
                this.getNumberOfAtoms(),
                this.loadMissingMonomers(),
                this.checkHasGlycans(),
                this.fetchDefaultColourRules(),
            ]);
            // Only when Coot found atoms. A file that is not coordinates at all - a reflection
            // CIF, a restraint dictionary - fails in gemmi too, but the loader already says so:
            // "Failed to read molecule" when Coot gives up (molNo -1), or "no atoms found" when it
            // returns an empty molecule, which it does when Moorhen's "use gemmi" setting is off.
            if (gemmiParseError !== null && this.molNo !== -1 && this.atomCount > 0) {
                this.warnGemmiParseFailure(gemmiParseError);
            }
            return this;
        } catch (err) {
            console.log("Error in loadToCootFromString", err);
        }
    }

    /**
     * Load a the missing dictionary for a monomer. First attempts to load it from the monomer library, if it fails it will load from the EBI.
     * @param {string} newTlc - Three letter code for the monomer
     * @param {number} attachToMolecule - Molecule number for which the dicitonary will be associated
     */
    async loadMissingMonomer(newTlc: string, attachToMolecule: number): Promise<string> {
        const dictContent = await fetchMonomerDictionary(newTlc, this.monomerLibraryPath);

        if (dictContent) {
            const molecule =
                attachToMolecule === ALL_MOLECULES
                    ? null
                    : attachToMolecule === this.molNo
                      ? this
                      : this.store.getState().molecules.moleculeList.find(other => other.molNo === attachToMolecule);
            // A molecule number not in the store (a host's addLigandOfType) is still that molecule's,
            // not every molecule's
            await readDictionary(this, dictContent, molecule ?? (attachToMolecule === ALL_MOLECULES ? null : { molNo: attachToMolecule }), "monomer library");
        }

        return dictContent;
    }

    /**
     * Attempt to load dictionaries for all missing monomers present in the molecule
     * @returns {Promise<moorhen.Molecule>} This molecule instance
     */
    async loadMissingMonomers(): Promise<void> {
        const response = (await this.commandCentre.cootCommand(
            {
                returnType: "string_array",
                command: "get_residue_names_with_no_dictionary",
                commandArgs: [this.molNo],
            },
            false
        )) as moorhen.WorkerResponse<string[]>;

        if (response.data.result.status === "Completed") {
            // Nothing missing: that is the record's answer, no need to ask again
            if (response.data.result.result.length === 0) {
                this.refreshRecord([]);
                return;
            }
            try {
                const ligandDicts = await Promise.all(
                    response.data.result.result.map(newTlc => {
                        return this.loadMissingMonomer(newTlc, this.molNo);
                    })
                );
                // A type no source has a dictionary for (e.g. UNL) has nothing to cache
                ligandDicts.filter(Boolean).forEach(ligandDict => this.cacheLigandDict(ligandDict));
                await this.refreshMissingDictionaries();
            } catch (err) {
                console.log(err);
                console.warn("Error in loadMissingMonomers...");
            }
        } else {
            console.log("Error in loadMissingMonomers...");
        }
    }

    /**
     * Set the cached molecule atoms as "dirty". This means new bond representations need to be fetched
     * next time the molecule is redrawn.
     * @param {boolean} state - Indicate whether the current atom representation is dirty
     */
    setAtomsDirty(state: boolean): void {
        this.atomsDirty = state;
    }

    /**
     * Get a string with the PDB file contents of the molecule in its current state
     * @param {string} [format='pdb'] - File format will match the one of the original file unless specified here
     * @returns {string}  A string representation file contents
     */
    async getAtoms(format?: moorhen.coorFormats): Promise<string> {
        const state = this.store.getState();
        const useGemmi = state.generalStates.useGemmi;
        let cootCommand = "molecule_to_PDB_string";
        if (format) {
            cootCommand = format === "mmcif" ? "molecule_to_mmCIF_string" : "molecule_to_PDB_string";
        } else if (this.coordsFormat) {
            cootCommand = this.coordsFormat === "mmcif" ? "molecule_to_mmCIF_string" : "molecule_to_PDB_string";
        }
        if (useGemmi && cootCommand === "molecule_to_mmCIF_string") cootCommand = "molecule_to_mmCIF_string_with_gemmi";
        const response = (await this.commandCentre.cootCommand(
            {
                returnType: "string",
                command: cootCommand,
                commandArgs: [this.molNo],
            },
            false
        )) as moorhen.WorkerResponse<string>;
        return response.data.result.result;
    }

    /**
     * Download the PDB file contents of the molecule in its current state
     * @param {string} [format='pdb'] - File format will match the one of the original file unless specified here
     */
    async downloadAtoms(format?: moorhen.coorFormats, fileName?: string) {
        const coordsString = await this.getAtoms(format);
        doDownload([coordsString], `${fileName ?? this.name}.${format ? format : this.coordsFormat ? this.coordsFormat : "pdb"}`);
    }

    /**
     * Check if the current molecule has glycans
     * @returns {Promise<boolean>} - True if the current molecule has glycans
     */
    async checkHasGlycans(): Promise<boolean> {
        this.cachedPrivateerValidation = null;
        const result = (await this.commandCentre.cootCommand(
            {
                returnType: "boolean",
                command: "model_has_glycans",
                commandArgs: [this.molNo],
            },
            false
        )) as moorhen.WorkerResponse<boolean>;
        this.hasGlycans = result.data.result.result;
        return this.hasGlycans;
    }

    /**
     * Get the diameter of this molecule
     * @returns {number} The molecule diameter
     */
    async getMoleculeDiameter(): Promise<number> {
        const diameter = (await this.commandCentre.cootCommand(
            {
                returnType: "int",
                command: "get_molecule_diameter",
                commandArgs: [this.molNo],
            },
            false
        )) as moorhen.WorkerResponse<number>;

        this.moleculeDiameter = diameter.data.result.result;

        return diameter.data.result.result;
    }

    /**
     * Update the cached atoms with the latest information from the libcoot api
     */
    async updateAtoms() {
        this.freeGemmiStructure();
        // The diameter used to be fetched here too, on every atom update. It fed only the initial
        // zoom, which now measures the atoms directly, so this is one fewer round trip to the
        // worker after every modification.
        const [_hasGlycans, coordString] = await Promise.all([this.checkHasGlycans(), this.getAtoms()]);
        try {
            // Awaited: updateGemmiStructure is async, so without it an error from gemmi escaped
            // this catch as an unhandled rejection instead of the warning and toast below.
            await this.updateGemmiStructure(coordString);
        } catch (err) {
            // The text Coot handed back is the useful thing to see when this happens.
            console.warn("Coordinates gemmi could not parse:", coordString);
            // A molecule whose atoms have all been deleted fails here too: Coot's gemmi-based
            // mmCIF writer gives an empty molecule a file gemmi will not read back. That is not
            // news to the user, so the toast is only for a molecule that still has atoms. The
            // count is fetched only on this path, so a normal update costs nothing extra.
            if ((await this.getNumberOfAtoms()) > 0) {
                this.warnGemmiParseFailure(err);
            } else {
                console.warn("Issue parsing coordinates into Gemmi structure (molecule has no atoms)", err);
            }
        }
        this.atomsDirty = false;
    }

    /**
     * Draw the molecule with a particular style. If the molecule atoms are marked as "dirty" then fetch new atoms.
     * @param {string} style - The style that will be drawn
     */
    private findDefaultRepresentation(style: moorhen.RepresentationStyles): moorhen.MoleculeRepresentation | undefined {
        // Identify this molecule's own representation by style and the isCustom flag,
        // not by cid. Callers used to compare against a hardcoded whole-molecule cid
        // literal, but the representation builder derives the cid it actually stores
        // from the style and its options -- a whole-molecule CBs representation is
        // stored with a different cid again when waters are excluded. The literal
        // therefore never matched, so every redraw built an additional representation
        // and left the previous one's buffers in the scene.
        return this.representations.find(item => item.style === style && !item.isCustom);
    }

    async fetchIfDirtyAndDraw(style: moorhen.RepresentationStyles): Promise<void> {
        if (this.atomsDirty) {
            await this.updateAtoms();
        }

        const representation = this.findDefaultRepresentation(style);
        if (representation) {
            await this.redrawRepresentation(representation.uniqueId);
        } else {
            await MoleculeRepresentation.create({ representationStyle: style, molecule: this, isCustom: false });
        }
    }

    /**
     * Centre the view and align it with the axis of a particular residue
     * @param {string} selectionCid - CID selection for the residue to centre the view on
     * @param {boolean} [alignWithCB=false] - Indicates whether to align with the CB atom for better view of the side chain (when present in the residue)
     * @param {number} [zoomLevel=0.3] - Indicates the zoom level to use
     */
    async centreAndAlignViewOn(selectionCid: string, alignWithCB: boolean = false, zoomLevel: number = 0.3): Promise<void> {
        if (this.atomsDirty) {
            await this.updateAtoms();
        }

        let selectionAtomsAlign: moorhen.AtomInfo[] = [];
        let selectionAtomsCentre: moorhen.AtomInfo[] = [];
        if (selectionCid) {
            selectionAtomsAlign = await this.gemmiAtomsForCid(selectionCid + "*");
            selectionAtomsCentre = await this.gemmiAtomsForCid(selectionCid + "CA");
        } else {
            selectionAtomsAlign = await this.gemmiAtomsForCid("/*/*/*/*");
            selectionAtomsCentre = await this.gemmiAtomsForCid("/*/*/*/*");
        }

        let CA: number[];
        let CB: number[];
        let C: number[];
        let O: number[];

        selectionAtomsAlign.forEach(atom => {
            if (atom.name === "CA") {
                CA = [atom.x, atom.y, atom.z];
            } else if (atom.name === "CB") {
                CB = [atom.x, atom.y, atom.z];
            } else if (atom.name === "C") {
                C = [atom.x, atom.y, atom.z];
            } else if (atom.name === "O") {
                O = [atom.x, atom.y, atom.z];
            }
        });

        let newQuat = null;

        if (C && CA && O) {
            const right = vec3.create();
            vec3.set(right, C[0] - CA[0], C[1] - CA[1], C[2] - CA[2]);
            const rightNorm = vec3.create();
            vec3.normalize(rightNorm, right);

            const upInit = vec3.create();
            if (CB && alignWithCB) {
                vec3.set(upInit, CB[0] - C[0], CB[1] - C[1], CB[2] - C[2]);
            } else {
                vec3.set(upInit, O[0] - C[0], O[1] - C[1], O[2] - C[2]);
            }
            const upInitNorm = vec3.create();
            vec3.normalize(upInitNorm, upInit);

            const forward = vec3.create();
            vec3.cross(forward, right, upInitNorm);
            const forwardNorm = vec3.create();
            vec3.normalize(forwardNorm, forward);

            const up = vec3.create();
            vec3.cross(up, forwardNorm, rightNorm);
            const upNorm = vec3.create();
            vec3.normalize(upNorm, up);

            newQuat = quat4.create();
            const mat = mat3.create();
            const [right_x, right_y, right_z] = [rightNorm[0], rightNorm[1], rightNorm[2]];
            const [up_x, up_y, up_z] = [upNorm[0], upNorm[1], upNorm[2]];
            const [formaward_x, formaward_y, formaward_z] = [forwardNorm[0], forwardNorm[1], forwardNorm[2]];
            mat3.set(mat, right_x, right_y, right_z, up_x, up_y, up_z, formaward_x, formaward_y, formaward_z);
            quat4.fromMat3(newQuat, mat);
        }

        const selectionCentre = centreOnGemmiAtoms(selectionAtomsCentre);
        if (newQuat) {
            this.store.dispatch(setOrigin(selectionCentre));
            this.store.dispatch(setQuat(newQuat));
            this.store.dispatch(setZoom(zoomLevel));
        } else {
            await this.centreOn(selectionCid, true, true);
        }
    }

    /**
     * Centre the view on a particular residue
     * @param {string} selectionCid - CID selection for the residue to centre the view on
     * @param {boolean} [animate=true] - Indicates whether the change will be animated
     */
    async centreOn(selectionCid: string = "/*/*/*/*", animate: boolean = true, doSetZoom: boolean = true): Promise<void> {
        if (this.atomsDirty) {
            await this.updateAtoms();
        }

        const selectionAtoms = await this.gemmiAtomsForCid(selectionCid);

        if (selectionAtoms.length === 0) {
            console.log("Unable to select any atoms, skip centering...");
            return;
        }

        // The centre first, because the extent is measured from it and these can be a few million
        // atoms. centreOnGemmiAtoms returns the negated mean, which is what the origin wants.
        const selectionCentre = centreOnGemmiAtoms(selectionAtoms);

        let zoomLevel: number;
        if (selectionCid === "/*/*/*/*" || selectionCid === "//") {
            // Measured from the atoms rather than asked of coot. get_molecule_diameter samples a
            // thousand random pairs from a global stream that nothing seeds, so its answer depended
            // on what else had drawn random numbers first - and since zoom sets clipStart, the front
            // clip plane moved with it between one load and the next. See utils/moleculeExtent.
            this.moleculeDiameter = moleculeDiameter(selectionAtoms, [
                -selectionCentre[0],
                -selectionCentre[1],
                -selectionCentre[2],
            ]);
            // A single atom has no extent. Falling back to the same zoom a residue selection uses
            // beats dividing zero by the divisor; coot returned -1 here, which was worse.
            zoomLevel = this.moleculeDiameter > 0 ? this.moleculeDiameter / ZOOM_DIVISOR : 0.4;
        } else {
            zoomLevel = 0.4;
        }
        if (doSetZoom) {
            this.store.dispatch(setOrigin(selectionCentre));
            this.store.dispatch(setZoom(zoomLevel));
        } else {
            this.store.dispatch(setOrigin(selectionCentre));
        }
    }

    /**
     * Draw molecule from a given mesh
     * @param {string} style - Indicate the style to be drawn
     * @param {any[]} meshObjects - The mesh obects that will be drawn
     * @param {string} [cid] - The new buffer CID selection; if omitted, the molecule's own representation of this style is reused
     */
    async drawWithStyleFromMesh(
        style: moorhen.RepresentationStyles,
        meshObjects: any[],
        cid?: string,
        fetchAtomBuffers: boolean = false
    ): Promise<void> {
        // Without an explicit cid, draw into the same representation fetchIfDirtyAndDraw() uses.
        // Matching on a literal cid here created a second representation, so drag/refine frames
        // and the final redraw updated different ones and the stale one was left as a ghost.
        let representation = cid
            ? this.representations.find(item => item.style === style && item.cid === cid)
            : this.findDefaultRepresentation(style);
        cid = representation?.cid ?? cid ?? "/*/*/*/*";
        if (!representation) {
            representation = new MoleculeRepresentation(style, cid, this.commandCentre);
            representation.setParentMolecule(this);
            this.representations.push(representation);
        }

        representation.deleteBuffers();
        representation.buildBuffers(meshObjects);
        if (fetchAtomBuffers) {
            const bufferAtoms = await this.gemmiAtomsForCid(cid);
            if (bufferAtoms.length > 0) {
                representation.setAtomBuffers(bufferAtoms);
            }
        }
        await representation.show();
    }

    addColourRule(
        ruleType: ColourRuleType,
        cid: string,
        color: string,
        isMultiColourRule: boolean = false,
        applyColourToNonCarbonAtoms: boolean = false,
        label?: string
    ) {
        const newColourRule = new ColourRule(ruleType, cid, color, this.commandCentre, isMultiColourRule, applyColourToNonCarbonAtoms);
        newColourRule.setParentMolecule(this);
        if (label) {
            newColourRule.setLabel(label);
        }
        this.defaultColourRules.push(newColourRule);
    }

    /**
     * Add a representation to the molecule
     * @param {string} style - The style of the new representation
     * @param {string} cid - The CID selection for the residues included in the new representation
     * @param {boolean} [isCustom=false] - Indicates if the representation is considered "custom"
     * @param {moorhen.ColourRule[]} [colourRules=undefined] - A list of colour rules that will be applied to the new representation
     * @param {moorhen.cootBondOptions} [bondOptions=undefined] - An object that describes bond width, atom/bond ratio and other bond settings.
     * @param {moorhen.m2tParameters} [m2tParams=undefined] - An object that describes ribbon width, nucleotide style and other ribbon settings.
     * @param {string} [neighboursMoleculeUid=""] - The molecule neighboursCid is in (uniqueId), if not this one.
     * @param {wormOptions} [wormOptions=undefined] - A "Worm"'s own options (see wormRadii.ts); none: the general ones.
     * @deprecated Use MoleculeRepresentation.create() instead.
     */
    async addRepresentation(
        style: RepresentationStyles,
        cid: string = "/*/*/*/*:*",
        isCustom: boolean = false,
        colourRules?: moorhen.ColourRule[],
        bondOptions?: moorhen.cootBondOptions,
        m2tParams?: m2tParameters,
        residueEnvOptions?: residueEnvironmentOptions,
        nonCustomOpacity?: number,
        neighboursCid: string = "",
        restrictToNeighbours: boolean = false,
        excludeNeighbours: boolean = false,
        hbondedToCid: string = "",
        hbondedTo: boolean = false,
        neighboursDistance: number = 6.0,
        neighboursMoleculeUid: string = "",
        wormOptions?: Partial<wormOptions>
    ) {
        if (!this.defaultColourRules) {
            await this.fetchDefaultColourRules();
        }

        const representation = new MoleculeRepresentation(style, cid, this.commandCentre);
        representation.isCustom = isCustom;
        representation.setParentMolecule(this);
        representation.colourRules = colourRules;
        representation.setBondOptions(bondOptions);
        representation.setM2tParams(m2tParams);
        representation.setResidueEnvOptions(residueEnvOptions);
        representation.setNonCustomOpacity(nonCustomOpacity);
        representation.neighboursCid = neighboursCid;
        representation.restrictToNeighbours = restrictToNeighbours;
        representation.excludeNeighbours = excludeNeighbours;
        representation.hbondedToCid = hbondedToCid;
        representation.hbondedTo = hbondedTo;
        representation.neighboursDistance = neighboursDistance;
        representation.neighboursMoleculeUid = neighboursMoleculeUid;
        representation.setWormOptions(wormOptions);
        representation.interfaceOption = { visible: undefined, selectionType: cid === "/*/*/*/*:*" ? "molecule" : "cid" };
        representation.buildParams = cidBuildParams(representation);

        await representation.draw();
        this.representations.push(representation);
        await this.drawSymmetry(false);
        this.drawBiomolecule(false);
        return representation;
    }

    /**
     * Redraw a molecule representation
     * @param {string} id - Unique identifier for the representation of interest
     */
    async redrawRepresentation(id: string) {
        const representation = this.representations.find(representation => representation.uniqueId === id);
        await representation.redraw();
        await this.drawSymmetry(false);
    }

    /**
     * Show the representation for the molecule
     * @param {string} style - The representation style to show
     * @param {string} [cid=undefined] - The CID selection for the representation
     */
    async show(style: moorhen.RepresentationStyles, cid?: string): Promise<moorhen.MoleculeRepresentation> {
        let representation: moorhen.MoleculeRepresentation;
        try {
            if (style === "ligands") {
                representation = this.representations.find(item => item.style === style);
            } else if (!cid) {
                representation = this.findDefaultRepresentation(style);
            } else {
                representation = this.representations.find(item => item.style === style && item.cid === cid);
            }
            if (representation) {
                await representation.show();
            } else {
                representation = await MoleculeRepresentation.create({
                    representationStyle: style,
                    molecule: this,
                    ruleType: "cid",
                    cid: cid ?? "/*/*/*/*:*",
                    isCustom: false,
                });
            }
        } catch (err) {
            console.log(err);
        }
        return representation;
    }

    /**
     * Hide a type of representation for the molecule
     * @param {string} style - The representation style to hide
     * @param {string} [cid=undefined] - The CID selection for the representation
     */
    hide(style: moorhen.RepresentationStyles, cid?: string): moorhen.MoleculeRepresentation {
        let representation: moorhen.MoleculeRepresentation;
        try {
            if (style === "ligands") {
                representation = this.representations.find(item => item.style === style);
            } else if (!cid) {
                representation = this.findDefaultRepresentation(style);
            } else {
                representation = this.representations.find(item => item.style === style && item.cid === cid);
            }
            if (representation) {
                representation.hide();
            }
        } catch (err) {
            console.log(err);
        }
        return representation;
    }

    /**
     * Clears the representation buffers for a particular style
     * @param {string} style - The style to clear
     */
    clearBuffersOfStyle(style: string) {
        if (style === "hover") {
            this.hoverRepresentation?.deleteBuffers();
        } else if (style === "unitCell") {
            this.unitCellRepresentation?.deleteBuffers();
        } else if (style === "environment") {
            this.environmentRepresentation?.deleteBuffers();
        } else if (style === "residueSelection") {
            this.selectionRepresentation?.deleteBuffers();
        } else if (style === "adaptativeBonds") {
            this.adaptativeBondsRepresentation?.deleteBuffers();
         } else if (style === "NEFRestraints") {
            this.NEFRestraintRepresentation?.deleteBuffers();
                       
        } else {
            this.representations.forEach(representation => (representation.style === style ? representation.deleteBuffers() : null));
            this.representations = this.representations.filter(representation => representation.style !== style);
        }
    }

    /**
     * Run `work` with this molecule's colour state in Coot to itself.
     *
     * Coot keeps one set of user colour rules per molecule, and a representation sets its own just
     * before asking for its mesh (applyColourRules, then getBufferObjects). Two of those running at
     * once can each set their rules and then build with the other's. Taking turns here keeps each
     * set of rules with the mesh it was set for.
     */
    withCootColourState<T>(work: () => Promise<T>): Promise<T> {
        const run = this.cootColourStateQueue.then(work, work);
        this.cootColourStateQueue = run.catch(() => undefined);
        return run;
    }

    /**
     * Look again, shortly, at which links need drawing between bond representations. Called by a
     * bond representation whenever it is drawn, shown, hidden or cleared; the short wait turns the
     * several calls of one change (a redraw clears, then builds) into one look.
     */
    scheduleCrossRepresentationLinksUpdate(): void {
        if (this.crossLinksDisposed) return;
        if (this.crossLinksTimer) clearTimeout(this.crossLinksTimer);
        this.crossLinksTimer = setTimeout(() => {
            this.crossLinksTimer = null;
            if (this.crossLinksRunning) {
                this.crossLinksAgain = true;
                return;
            }
            this.crossLinksRunning = this.updateCrossRepresentationLinks()
                .catch(err => console.warn("Drawing links between representations failed", err))
                .finally(() => {
                    this.crossLinksRunning = null;
                    if (this.crossLinksAgain) {
                        this.crossLinksAgain = false;
                        this.scheduleCrossRepresentationLinksUpdate();
                    }
                });
        }, 30);
    }

    /**
     * Draw the links whose two atoms are in different visible bond representations and in no one
     * of them, each in the style of the representation that owns it (see crossRepresentationLinks.ts),
     * and take away those that no longer qualify.
     */
    async updateCrossRepresentationLinks(): Promise<void> {
        if (this.crossLinksDisposed) return;
        if (this.atomsDirty) await this.updateAtoms();
        if (!this.gemmiStructure || this.gemmiStructure.isDeleted()) return;

        const participants = new Set<string>();
        const plan = planCrossRepresentationLinks(
            readConnections(this.gemmiStructure),
            this.representations.map(representation => ({
                uniqueId: representation.uniqueId,
                style: representation.style,
                visible: representation.visible,
                restrictToNeighbours: representation.restrictToNeighbours,
                hbondedTo: representation.hbondedTo,
                atoms: representation.buffers?.[0]?.atoms,
            })),
            participants
        );
        this.crossRepresentationLinkParticipants = participants;

        const byOwner = new Map<string, PlannedLink[]>();
        for (const planned of plan) {
            if (!byOwner.has(planned.ownerId)) byOwner.set(planned.ownerId, []);
            byOwner.get(planned.ownerId).push(planned);
        }

        let changed = false;
        for (const [ownerId, { layer }] of this.crossRepresentationLinkLayers) {
            if (!byOwner.has(ownerId)) {
                layer.deleteBuffers();
                this.crossRepresentationLinkLayers.delete(ownerId);
                changed = true;
            }
        }

        for (const [ownerId, links] of byOwner) {
            const owner = this.representations.find(representation => representation.uniqueId === ownerId);
            if (!owner) continue;
            const selections = groupLinksForCoot(links);
            // The owner's last build stands for its colours and bond options: when it is rebuilt,
            // its links are too.
            const signature = `${owner.buildCount}|${selections.join(" ")}`;
            let entry = this.crossRepresentationLinkLayers.get(ownerId);
            let rebuilt = false;

            if (!entry || entry.signature !== signature) {
                const objects = await this.withCootColourState(async () => {
                    await owner.applyColourRules();
                    const bondArgs = owner.getBondArgs(owner.style);
                    const meshes = [];
                    for (const cid of selections) {
                        const response = (await this.commandCentre.cootCommand(
                            {
                                returnType: "instanced_mesh_bonds_only",
                                command: "get_bonds_mesh_for_selection_instanced",
                                commandArgs: [this.molNo, cid, ...bondArgs],
                            },
                            false
                        )) as moorhen.WorkerResponse<libcootApi.InstancedMeshJS>;
                        const mesh = response.data.result.result;
                        if (mesh?.instance_origins?.[0]?.some((origins: number[]) => origins.length > 0)) {
                            meshes.push({ ...mesh, pick_info: {} });
                        }
                    }
                    return meshes;
                });
                if (this.crossLinksDisposed) return;
                if (!entry) {
                    const layer = new MoleculeRepresentation("crossRepresentationLinks", null, this.commandCentre);
                    layer.setParentMolecule(this);
                    entry = { layer, signature };
                    this.crossRepresentationLinkLayers.set(ownerId, entry);
                }
                entry.signature = signature;
                entry.layer.deleteBuffers();
                entry.layer.buildBuffers(objects);
                entry.layer.visible = true;
                changed = rebuilt = true;
            }
            // Like the representation it belongs to. Fresh buffers are opaque, whatever the layer
            // was set to before.
            if ((rebuilt && owner.nonCustomOpacity < 0.99) || entry.layer.nonCustomOpacity !== owner.nonCustomOpacity) {
                entry.layer.setNonCustomOpacity(owner.nonCustomOpacity);
            }
            if (owner.viewDependentTransparency !== entry.layer.viewDependentTransparency) {
                entry.layer.setViewDependentTransparency(owner.viewDependentTransparency);
            }
        }

        if (changed) this.store.dispatch(setRequestDrawScene(true));
    }

    /**
     * Remove a representation for this molecule instance
     * @param {string} representationId - The unique identifier for the representation
     */
    removeRepresentation(representationId: string) {
        this.representations.forEach(representation =>
            representation.uniqueId === representationId ? representation.deleteBuffers() : null
        );
        this.representations = this.representations.filter(representation => representation.uniqueId !== representationId);
    }

    /**
     * Check whether a particular buffer is included within the representation buffer for this molecule
     * @param bufferIn - The buffer with the ID to search for
     * @returns {boolean} True if the buffer is included in this molecule
     */
    buffersInclude(bufferIn: { id: string }): boolean {
        try {
            for (const representation of this.representations) {
                if (Array.isArray(representation.buffers)) {
                    for (const buffer of representation.buffers) {
                        if (bufferIn.id === buffer.id) {
                            return true;
                        }
                    }
                }
            }
            if (this.adaptativeBondsEnabled) {
                if (Array.isArray(this.adaptativeBondsRepresentation.buffers)) {
                    for (const buffer of this.adaptativeBondsRepresentation.buffers) {
                        if (bufferIn.id === buffer.id) {
                            return true;
                        }
                    }
                }
            }
        } catch (e) {
            console.log(e);
            return false;
        }
        return false;
    }

    /**
     * Draw the unit cell of this molecule
     */
    async drawUnitCell() {
        if (this.unitCellRepresentation && this.unitCellRepresentation.buffers?.length > 0) {
            await this.unitCellRepresentation.show();
        } else {
            await this.unitCellRepresentation.draw();
        }
    }

    /**
     * Draw a hover effect over a selected residue
     * @param {string} selectionString - The CID selection for the residue that will be highlighted
     */
    async drawHover(selectionString: string): Promise<void> {
        if (typeof selectionString === "string") {
            this.hoverRepresentation.cid = selectionString;
            await this.hoverRepresentation.redraw();
            this.hoverRepresentation.drawSymmetry();
            this.hoverRepresentation.buffers[0].changeColourWithSymmetry = false;
        }
    }

    /**
     * Highlight residues in a selected CID range
     * @param {string} selectionString - The CID selection for the residues that will be highlighted
     */
    async drawResidueSelection(selectionString: string): Promise<void> {
        if (typeof selectionString === "string") {
            this.selectionRepresentation.cid = selectionString;
            await this.selectionRepresentation.redraw();
        }
    }

    /**
     * Get the active atom for this molecule
     * @returns {string} The active atom CID
     */
    async getActiveAtom(): Promise<string> {
        const [_molecule, activeAtomCid] = await getCentreAtom([this], this.commandCentre, this.store);
        return activeAtomCid;
    }

    /**
     * Value setter for MoorhenMolecule.adaptativeBondsEnabled
     * @param {boolean} newValue - The new value
     */
    async setDrawAdaptativeBonds(newValue: boolean) {
        this.adaptativeBondsEnabled = newValue;
        if (newValue) {
            const activeAtomCid = await this.getActiveAtom();
            if (activeAtomCid === this.adaptativeBondsRepresentation.cid) {
                await this.adaptativeBondsRepresentation.show();
            }
            await this.redrawAdaptativeBonds(activeAtomCid);
        } else {
            this.adaptativeBondsRepresentation.hide();
        }
    }

    /**
     * Draw bonds for a given glRef origin
     * @param {string} selectionString - The CID selection for the residues that will be highlighted
     */
    async redrawAdaptativeBonds(selectionCid?: string): Promise<void> {
        if (!this.adaptativeBondsEnabled) {
            this.adaptativeBondsRepresentation?.deleteBuffers();
            this.adaptativeBondsEnabled = false;
            return;
        } else if (!selectionCid && !this.adaptativeBondsRepresentation.cid) {
            console.warn(`No selection string provided when drawing origin bonds`);
            this.adaptativeBondsEnabled = false;
            return;
        } else if (selectionCid) {
            this.adaptativeBondsRepresentation.cid = selectionCid;
        }

        this.adaptativeBondsEnabled = true;
        await this.adaptativeBondsRepresentation.redraw();
    }

    /**
     * Draw enviroment distances for a given residue
     * @param {string} [selectionCid=undefined] - The CID selection to draw the environment. If undefined then it will automatically determine the closest CID to the screen center.
     */
    async drawEnvironment(selectionCid?: string): Promise<void> {
        if (typeof selectionCid === "string") {
            this.environmentRepresentation.cid = selectionCid;
            await this.environmentRepresentation.redraw();
        } else {
            const [molecule, cid] = await getCentreAtom([this], this.commandCentre, this.store);
            this.clearBuffersOfStyle("environment");
            if (molecule?.molNo === this.molNo && cid) {
                this.environmentRepresentation.cid = cid;
                await this.environmentRepresentation.redraw();
            }
        }
    }
    async drawNEFRestraints(selectionCid?: string) {
        if (typeof selectionCid === "string") {
            this.NEFRestraintRepresentation.cid = selectionCid;
            await this.NEFRestraintRepresentation.redraw();
        } else {
            const [molecule, cid] = await getCentreAtom([this], this.commandCentre, this.store);
            this.clearBuffersOfStyle("NEFRestraints");
            if (molecule?.molNo === this.molNo && cid) {
                this.NEFRestraintRepresentation.cid = cid;
                await this.NEFRestraintRepresentation.redraw();

            }
        }

    }
    /**
     * Redraw the molecule representations
     */
    async redraw(): Promise<void> {
        if (this.atomsDirty) {
            try {
                await this.updateAtoms();
            } catch (err) {
                console.log(err);
                return;
            }
        }

        for (const representation of this.representations) {
            if (representation.visible) {
                await this.redrawRepresentation(representation.uniqueId);
            } else {
                representation.deleteBuffers();
            }
        }

        await this.redrawAdaptativeBonds();
        await this.drawSymmetry(false);
    }

    /**
     * Move residues by applying a series of cached matrix transformations
     * @param {string} selectionCid - The CID selection for the set of residues that will be moved
     * @returns {moorhen.AtomInfo[][]} New atom information for the moved residues
     */
    transformedCachedAtomsAsMovedAtoms(selectionCid: string = "/*/*/*/*"): moorhen.AtomInfo[][] {
        const movedResidues: moorhen.AtomInfo[][] = [];

        const selection = new window.gemmiModule.Selection(selectionCid);
        const models = this.gemmiStructure.models;
        const modelsSize = this.gemmiStructure.models.size();
        for (let modelIndex = 0; modelIndex < modelsSize; modelIndex++) {
            const model = models.get(modelIndex);
            if (!selection.matches_model(model)) {
                model.delete();
                continue;
            }
            const chains = model.chains;
            const chainsSize = chains.size();
            const originState = this.store.getState().sceneSettings.origin;
            for (let chainIndex = 0; chainIndex < chainsSize; chainIndex++) {
                const chain = chains.get(chainIndex);
                if (!selection.matches_chain(chain)) {
                    chain.delete();
                    continue;
                }
                const residues = chain.residues;
                const residuesSize = residues.size();
                for (let residueIndex = 0; residueIndex < residuesSize; residueIndex++) {
                    const residue = residues.get(residueIndex);
                    if (!selection.matches_residue(residue)) {
                        residue.delete();
                        continue;
                    }
                    const residueSeqId = residue.seqid;
                    const movedAtoms: moorhen.AtomInfo[] = [];
                    const atoms = residue.atoms;
                    const atomsSize = atoms.size();
                    for (let atomIndex = 0; atomIndex < atomsSize; atomIndex++) {
                        const atom = atoms.get(atomIndex);
                        if (!selection.matches_atom(atom)) {
                            atom.delete();
                            continue;
                        }
                        const atomElement = atom.element;
                        const gemmiAtomPos = atom.pos;
                        const atomAltLoc = atom.altloc;
                        const atomSerial = atom.serial;
                        const atomHasAltLoc = atom.has_altloc();
                        const atomElementString: string = window.gemmiModule.getElementNameAsString(atomElement);
                        const atomName = atomElementString.length === 2 ? atom.name.padEnd(4, " ") : (" " + atom.name).padEnd(4, " ");
                        const diff = this.displayObjectsTransformation.centre;
                        const x = gemmiAtomPos.x + originState[0] - diff[0];
                        const y = gemmiAtomPos.y + originState[1] - diff[1];
                        const z = gemmiAtomPos.z + originState[2] - diff[2];
                        const origin = this.displayObjectsTransformation.origin;
                        const quat = this.displayObjectsTransformation.quat;
                        if (quat) {
                            const theMatrix = quatToMat4(quat);
                            theMatrix[12] = origin[0];
                            theMatrix[13] = origin[1];
                            theMatrix[14] = origin[2];
                            // And then transform ...
                            const atomPos = vec3.create();
                            const transPos = vec3.create();
                            vec3.set(atomPos, x, y, z);
                            vec3.transformMat4(transPos, atomPos, theMatrix);
                            movedAtoms.push({
                                mol_name: String(model.name),
                                chain_id: chain.name,
                                res_no: residueSeqId.str(),
                                res_name: residue.name,
                                name: atomName,
                                element: atomElementString,
                                tempFactor: atom.b_iso,
                                charge: atom.charge,
                                occupancy: atom.occ,
                                x: transPos[0] - originState[0] + diff[0],
                                y: transPos[1] - originState[1] + diff[1],
                                z: transPos[2] - originState[2] + diff[2],
                                serial: atomSerial,
                                has_altloc: atomHasAltLoc,
                                alt_loc: atomHasAltLoc ? String.fromCharCode(atomAltLoc) : "",
                            });
                        }
                        atom.delete();
                        atomElement.delete();
                        gemmiAtomPos.delete();
                    }
                    movedResidues.push(movedAtoms);
                    residue.delete();
                    residueSeqId.delete();
                    atoms.delete();
                }
                chain.delete();
                residues.delete();
            }
            model.delete();
            chains.delete();
        }
        models.delete();
        selection.delete();

        return movedResidues;
    }

    /**
     * Update the molecule with a set of moved residues
     * @param {moorhen.AtomInfo[][]} movedResidues - Set of moved residues
     */
    async updateWithMovedAtoms(movedResidues: moorhen.AtomInfo[][]): Promise<void> {
        await this.commandCentre.cootCommand(
            {
                returnType: "status",
                command: "shim_new_positions_for_residue_atoms",
                commandArgs: [this.molNo, movedResidues],
                changesMolecules: [this.molNo],
            },
            true
        );
        this.displayObjectsTransformation.origin = [0, 0, 0];
        this.displayObjectsTransformation.quat = null;
        this.displayObjectsTransformation.centre = [0, 0, 0];
        this.setAtomsDirty(true);
        await this.redraw();
                // as these call are often chhained, we should do the trigger refine from the caller, not here
        // this.moorhenInstance.triggerMoleculeChanged(this.uniqueId, "new")(this.uniqueId, "modify")
    }

    /**
     * Apply cached transformation matrix to molecule
     */
    applyTransform() {
        const movedResidues = this.transformedCachedAtomsAsMovedAtoms();
        return this.updateWithMovedAtoms(movedResidues);
    }

    /**
     * Get a list with the names of the chains in the current model
     * @returns {string[]} - A list of chain names in the current structure
     */
    getChainNames(): string[] {
        const result: string[] = [];
        const models = this.gemmiStructure.models;
        const modelsSize = models.size();
        for (let modelIndex = 0; modelIndex < modelsSize; modelIndex++) {
            const model = models.get(modelIndex);
            const chains = model.chains;
            const chainsSize = chains.size();
            for (let chainIndex = 0; chainIndex < chainsSize; chainIndex++) {
                const chain = chains.get(chainIndex);
                result.push(chain.name);
                chain.delete();
            }
            model.delete();
            chains.delete();
        }
        models.delete();
        return result;
    }

    /**
     * Merge a set of molecules in this molecule instance
     * @param {moorhen.Molecule} otherMolecules - A list of other molecules to merge into this instance
     * @param {boolean} [doHide=false] - Indicates whether the source molecules should be hidden when finish
     */
    async mergeMolecules(otherMolecules: moorhen.Molecule[], doHide: boolean = false, doRedraw: boolean = true): Promise<void> {
        try {
            const prevChainNames = this.getChainNames();
            await this.commandCentre.cootCommand(
                {
                    command: "merge_molecules",
                    commandArgs: [this.molNo, `${otherMolecules.map(molecule => molecule.molNo).join(":")}`],
                    returnType: "merge_molecules_return",
                    changesMolecules: [this.molNo],
                },
                true
            );

            await Promise.all(
                otherMolecules.map(molecule => {
                    if (doHide) {
                        this.store.dispatch(hideMolecule(molecule));
                    }
                    return molecule.transferLigandDicts(this, false);
                })
            );

            await this.updateAtoms();
            const currentChains = this.getChainNames();
            const newChains = currentChains.filter(chainName => !prevChainNames.includes(chainName));
            newChains.forEach(chainName => {
                const selectedColour = getRandomMoleculeColour();
                this.addColourRule("chain", `//${chainName}`, selectedColour);
            });

            if (doRedraw) {
                await this.redraw();
            }
                    // as these call are often chhained, we should do the trigger refine from the caller, not here
        // this.moorhenInstance.triggerMoleculeChanged(this.uniqueId, "new")(this.uniqueId, "modify")
        } catch (err) {
            console.log(err);
        }
    }

    /**
     * Add a ligand of a given type to this molecule isntance
     * @param {string} resType - Three letter code for the ligand of interest
     * @param {number} [fromMolNo=-999999] - Indicate the molecule number to which the ligand dictionary was associated (use -999999 for "any")
     */
    async addLigandOfType(resType: string, fromMolNo: number = -999999): Promise<moorhen.WorkerResponse> {
        const originState = this.store.getState().sceneSettings.origin;
        const getMonomer = () => {
            return this.commandCentre.cootCommand(
                {
                    returnType: "status",
                    command: "get_monomer_and_position_at",
                    commandArgs: [resType.toUpperCase(), fromMolNo, ...originState.map(coord => -coord)],
                },
                true
            ) as Promise<moorhen.WorkerResponse<number>>;
        };

        let result = await getMonomer();

        if (result.data.result.result === -1) {
            await this.loadMissingMonomer(resType.toUpperCase(), fromMolNo);
            result = await getMonomer();
        }
        if (result.data.result.status === "Completed" && result.data.result.result !== -1) {
            const newMolecule = new MoorhenMolecule(this.moorhenInstance);
            newMolecule.setAtomsDirty(true);
            newMolecule.molNo = result.data.result.result;
            newMolecule.name = resType.toUpperCase();
            newMolecule.defaultBondOptions = this.defaultBondOptions;
            newMolecule.defaultM2tParams = this.defaultM2tParams;
            newMolecule.defaultResidueEnvironmentOptions = this.defaultResidueEnvironmentOptions;
            await this.mergeMolecules([newMolecule], true);
            return newMolecule.delete();
        } else {
            console.log("Error getting monomer... Missing dictionary?");
        }
    }

    /**
     * Get dictionary for a ligand associated with this molecule
     * @param {string} comp_id - Three letter code for the ligand of interest
     * @returns {string} The ligand dictionary
     */
    getDict(comp_id: string): string {
        if (Object.hasOwn(this.ligandDicts, comp_id)) {
            return this.ligandDicts[comp_id];
        }
        console.log(`Cannot find ligand dict with comp_id ${comp_id}`);
    }

    /**
     * Internal function used to store a ligand dictionary in the cache for this molecule instance
     * @param {string} fileContent - The dictionary contents
     */
    cacheLigandDict(fileContent: string): void {
        if (!fileContent) {
            console.warn("File contents for dictionary not found, doing nothing...");
            return;
        }

        for (const [compId, block] of splitDictionary(fileContent)) {
            this.ligandDicts[compId] = block;
        }
        this.moorhenInstance.triggerMoleculeChanged(this.uniqueId)
    }

    /**
     * Associate ligand dictionary with this molecule instance
     * @param {string} fileContent - The dictionary contents
     */
    async addDict(fileContent: string): Promise<void> {
        if (!fileContent) {
            console.warn("File contents for dictionary not found, doing nothing...");
            return;
        }

        await readDictionary(this, fileContent, this);

        this.cacheLigandDict(fileContent);
        await this.refreshMissingDictionaries();
    }

    /**
     * Undo last action performed on this molecule
     */
    async undo(): Promise<void> {
        await this.commandCentre.cootCommand(
            {
                returnType: "status",
                command: "undo",
                commandArgs: [this.molNo],
                changesMolecules: [this.molNo],
            },
            true
        );
        this.setAtomsDirty(true);
                // as these call are often chhained, we should do the trigger refine from the caller, not here
        // this.moorhenInstance.triggerMoleculeChanged(this.uniqueId, "new")(this.uniqueId, "modify")
        return this.redraw();
    }

    /**
     * Redo last action performed on this molecule
     */
    async redo(): Promise<void> {
        await this.commandCentre.cootCommand(
            {
                returnType: "status",
                command: "redo",
                commandArgs: [this.molNo],
                changesMolecules: [this.molNo],
            },
            true
        );
        this.setAtomsDirty(true);
                // as these call are often chhained, we should do the trigger refine from the caller, not here
        // this.moorhenInstance.triggerMoleculeChanged(this.uniqueId, "new")(this.uniqueId, "modify")
        return this.redraw();
    }

    /**
     * Update the ligand dictionaries for this molecule instance
     */
    async updateLigands(): Promise<void> {
        this.cachedLigandSVGs = null;
        const ligandList: LigandInfo[] = [];
        const ligandInfoVec = window.gemmiModule.get_ligand_info_for_structure(this.gemmiStructure);
        const ligandInfoVecSize = ligandInfoVec.size();
        for (let i = 0; i < ligandInfoVecSize; i++) {
            const ligandInfo = ligandInfoVec.get(i);
            ligandList.push({ ...ligandInfo });
        }
        ligandInfoVec.delete();

        this.ligands = ligandList;
        this.checkIsLigand();
        this.refreshRecord();
        void this.refreshMissingDictionaries();
    }

    /** Set once deleted: a refresh still in flight must not write the record back */
    private recordClosed = false;

    /**
     * Refresh this molecule's record in the store (molecules.moleculeRecords, see MoleculeRecord):
     * written only when a field differs from what the store holds or will hold.
     * @param missingDictionaries - New missing dictionaries; by default the record keeps its own
     */
    refreshRecord(missingDictionaries?: string[]): void {
        if (this.recordClosed || !this.store) return;
        const queued = queuedMoleculeRecord(this.store, this.uniqueId);
        const previous: MoleculeRecord | undefined =
            queued !== undefined ? (queued ?? undefined) : this.store.getState()?.molecules?.moleculeRecords?.[this.uniqueId];
        const record: MoleculeRecord = {
            uniqueId: this.uniqueId,
            isLigandOnly: this.isLigandOnly(),
            ligands: (this.ligands ?? []).map(({ resName, chainName, resNum, modelName, cid }) => ({ resName, chainName, resNum, modelName, cid })),
            missingDictionaries: missingDictionaries ?? previous?.missingDictionaries ?? [],
        };
        if (JSON.stringify(record) !== JSON.stringify(previous)) queueMoleculeRecord(this.store, this.uniqueId, record);
    }

    /**
     * Ask Coot which residue types of this molecule have no dictionary, into its record (a store sync
     * warns about new ones). Done when its atoms change and when it is given a dictionary; drawing a
     * representation does not ask.
     */
    async refreshMissingDictionaries(): Promise<void> {
        // Not in Coot yet (a molecule's gemmi structure is read before Coot gives it a number)
        if (this.recordClosed || typeof this.molNo !== "number" || this.molNo < 0) return;
        let missing: string[] = [];
        try {
            missing = (await this.moorhenInstance?.cootCommand?.get_residue_names_with_no_dictionary(this.molNo)) ?? [];
        } catch {
            // Not known: the record keeps what it had
            return;
        }
        this.refreshRecord([...missing].sort());
    }

    /**
     * Get atom information for a given CID selection
     * @param {string} cid - The CID selection
     * @returns {Promise<moorhen.AtomInfo[]>} JS objects containing atom information
     */
    async gemmiAtomsForCid(cid: string, omitExcludedCids: boolean = false): Promise<moorhen.AtomInfo[]> {
        if (this.atomsDirty || !this.gemmiStructure || this.gemmiStructure.isDeleted()) {
            await this.updateAtoms();
        }

        if (this.cachedGemmiAtoms && (cid === "/*/*/*/*" || cid === "//")) {
            return this.cachedGemmiAtoms;
        }

        const result: moorhen.AtomInfo[] = [];
        const atomInfoVec = window.gemmiModule.get_atom_info_for_selection(
            this.gemmiStructure,
            cid,
            omitExcludedCids ? this.excludedSelections.join("||") : ""
        );
        const atomInfoVecSize = atomInfoVec.size();
        for (let i = 0; i < atomInfoVecSize; i++) {
            const atomInfo = atomInfoVec.get(i);
            result.push(atomInfo);
        }
        atomInfoVec.delete();

        if (cid === "/*/*/*/*" || cid === "//") {
            this.cachedGemmiAtoms = result;
        }

        return result;
    }

    /**
     * Determine whether this molecule instance has any visible buffers
     * @param {string[]} excludeStyles - A list of representation styles that should be excluded from this check
     * @returns {boolean} True if the molecule has any visible buffers
     */
    isVisible(
        excludeStyles: string[] = [
            "hover",
            "unitCell",
            "originNeighbours",
            "selection",
            "transformation",
            "contact_dots",
            "chemical_features",
        ]
    ): boolean {
        const state = this.store.getState();
        const isVisible = state.molecules.visibleMolecules.some(molNo => molNo === this.molNo);
        const hasVisibleBuffers = this.representations.filter(item => !excludeStyles.includes(item.style)).some(item => item.visible);
        return (hasVisibleBuffers || this.adaptativeBondsEnabled) && isVisible;
    }

    /**
     * Set the default colour rules for this molecule from libcoot API
     */
    async fetchDefaultColourRules() {
        if (this.defaultColourRules) {
            console.log("Default colour rules already set, doing nothing...");
            return;
        }

        const response = (await this.commandCentre.cootCommand(
            {
                message: "coot_command",
                command: "get_colour_rules",
                returnType: "colour_rules",
                commandArgs: [this.molNo],
            },
            false
        )) as moorhen.WorkerResponse<libcootApi.PairType<string, string>[]>;

        this.defaultColourRules = [];
        for (const rule of response.data.result.result) {
            this.addColourRule("chain", rule.first, rule.second);
        }
    }

    /**
     * Hide representations for a given CID selection
     * @param {string} cid - The CID selection
     * @param {boolean} [redraw=true] - Indicates if the molecule should be redrawn
     */
    async hideCid(cid: string, redraw: boolean = true): Promise<void> {
        if (cid.includes("||")) {
            await Promise.all(
                cid.split("||").map(i => {
                    this.commandCentre.cootCommand(
                        {
                            message: "coot_command",
                            command: "add_to_non_drawn_bonds",
                            returnType: "status",
                            commandArgs: [this.molNo, i],
                        },
                        false
                    );
                })
            );
        } else {
            await this.commandCentre.cootCommand(
                {
                    message: "coot_command",
                    command: "add_to_non_drawn_bonds",
                    returnType: "status",
                    commandArgs: [this.molNo, cid],
                },
                false
            );
        }

        // We want a list with the CID ranges (e.g. //A/1-10)
        if (cid.includes("||")) {
            this.excludedSelections.push(...cid.split("||"));
        } else {
            this.excludedSelections.push(cid);
        }

        // We also want a list with individual residue CIDs
        const cidVect = window.gemmiModule.parse_multi_cids(this.gemmiStructure, cid);
        const cidVectSize = cidVect.size();
        for (let i = 0; i < cidVectSize; i++) {
            const cid = cidVect.get(i);
            this.excludedCids.push(cid);
        }
        cidVect.delete();

        // Redraw to apply changes
        if (redraw) {
            await this.redraw();
        }
    }

    /**
     * Unhide all the molecule representations
     * @param {boolean} [redraw=true] - Indicates if the molecule should be redrawn
     */
    async unhideAll(redraw: boolean = true) {
        await this.commandCentre.cootCommand(
            {
                message: "coot_command",
                command: "clear_non_drawn_bonds",
                returnType: "status",
                commandArgs: [this.molNo],
            },
            false
        );
        this.excludedSelections = [];
        this.excludedCids = [];
        if (redraw) {
            await this.redraw();
        }
    }

    /**
     * Run rigid body fitting
     * @param {string} cidsString - Residue CID selection
     * @param {number} mapNo - Map number that should be used
     */
    async rigidBodyFit(cidsString: string, mapNo: number, redraw: boolean = true): Promise<void> {
        await this.commandCentre.cootCommand(
            {
                command: "rigid_body_fit",
                returnType: "status",
                commandArgs: [this.molNo, cidsString, mapNo],
                changesMolecules: [this.molNo],
            },
            true
        );

        this.setAtomsDirty(true);
        if (redraw) {
            await this.redraw();
        }
                // as these call are often chhained, we should do the trigger refine from the caller, not here
        // this.moorhenInstance.triggerMoleculeChanged(this.uniqueId, "new")(this.uniqueId, "modify")
    }

    /**
     * Generate self restraints
     * @param {string} [cid="//"] The CID for local restraints
     * @param {number} [maxRadius=4.2] The maximum radius for the restraints
     */
    async generateSelfRestraints(cid: string = "//", maxRadius: number = 4.2): Promise<void> {
        await this.commandCentre.cootCommand(
            {
                command: "generate_local_self_restraints",
                returnType: "status",
                commandArgs: [this.molNo, maxRadius, cid],
            },
            false
        );
        this.restraints.push({ maxRadius, cid });
    }

    /**
     * Clear all additional restraints
     */
    clearExtraRestraints(): Promise<moorhen.WorkerResponse> {
        this.restraints = [];
        return this.commandCentre.cootCommand(
            {
                command: "clear_extra_restraints",
                returnType: "status",
                commandArgs: [this.molNo],
            },
            false
        );
    }

    /**
     * Check whether a residue is partial, i.e. has atoms missing compared to its dictionary.
     * Atoms missing in only some of a residue's alt confs do not count.
     * @param {string} chainId - The chain ID of the residue
     * @param {number} resNo - The residue number
     * @param {string} [insCode=""] - The insertion code of the residue
     * @returns {Promise<boolean>} True if the residue has missing atoms
     */
    async residueHasMissingAtoms(chainId: string, resNo: number, insCode: string = ""): Promise<boolean> {
        const response = (await this.commandCentre.cootCommand(
            {
                returnType: "residue_specs",
                command: "residues_with_missing_atoms",
                commandArgs: [this.molNo],
            },
            false
        )) as moorhen.WorkerResponse<libcootApi.ResidueSpecJS[]>;
        return (response.data.result.result ?? []).some(
            residue => residue.chainId === chainId && residue.resNum === resNo && (residue.insCode ?? "") === (insCode ?? "")
        );
    }

    /**
     * Auto-fit the rotamer of a residue into a map
     *
     * With an alt conf only that conformation is fitted. libcoot's auto_fit_rotamer copies the fitted
     * coordinates onto every conformation of the residue, so the fit is done on a fragment holding only
     * that alt conf (and the atoms without one) and merged back.
     * @param {string} chainId - The chain ID of the residue
     * @param {number} resNo - The residue number
     * @param {string} insCode - The insertion code of the residue
     * @param {string} altConf - The alt conf to fit, or "" for a residue without alt confs
     * @param {moorhen.Map} map - The map to fit into
     * @returns {Promise<number>} 1 if the rotamer was fitted, 0 otherwise
     */
    async autoFitRotamer(chainId: string, resNo: number, insCode: string, altConf: string, map: moorhen.Map): Promise<number> {
        if (!altConf) {
            const result = (await this.commandCentre.cootCommand(
                {
                    returnType: "status",
                    command: "auto_fit_rotamer",
                    commandArgs: [this.molNo, chainId, resNo, insCode, "", map.molNo],
                    changesMolecules: [this.molNo],
                },
                true
            )) as moorhen.WorkerResponse<number>;
            this.setAtomsDirty(true);
            return result.data.result.result;
        }

        // The flanking residues give the fit its backrub neighbours
        const residue = `${resNo - 1}-${resNo + 1}`;
        const fragmentCid = restrictCidToAltConf(`//${chainId}/${residue}`, altConf);
        const copyResult = (await this.commandCentre.cootCommand(
            {
                returnType: "status",
                command: "copy_fragment_using_cid",
                commandArgs: [this.molNo, fragmentCid],
            },
            false
        )) as moorhen.WorkerResponse<number>;
        const fragmentMolNo = copyResult.data.result.result;
        if (fragmentMolNo === -1) {
            return 0;
        }

        try {
            const fitResult = (await this.commandCentre.cootCommand(
                {
                    returnType: "status",
                    command: "auto_fit_rotamer",
                    commandArgs: [fragmentMolNo, chainId, resNo, insCode, altConf, map.molNo],
                },
                false
            )) as moorhen.WorkerResponse<number>;
            if (fitResult.data.result.result !== 1) {
                return 0;
            }
            await this.commandCentre.cootCommand(
                {
                    returnType: "status",
                    command: "replace_fragment",
                    commandArgs: [this.molNo, fragmentMolNo, fragmentCid],
                    changesMolecules: [this.molNo],
                },
                true
            );
            this.setAtomsDirty(true);
            return 1;
        } finally {
            await this.commandCentre.cootCommand(
                {
                    returnType: "status",
                    command: "close_molecule",
                    commandArgs: [fragmentMolNo],
                },
                false
            );
        }
    }

    /**
     * Get the residue CIDs that libcoot's refinement `mode` would select around `cid`
     * (mirrors coot::molecule_t::select_residues). Only used for alt-conf refinement, where
     * libcoot cannot be asked to do the selection itself.
     * @param {string} cid - The (multi-)CID of the central residue(s)
     * @param {string} mode - Refinement mode (SINGLE, LITERAL, TRIPLE, QUINTUPLE, HEPTUPLE, SPHERE, BIG_SPHERE, CHAIN, ALL)
     * @returns {Promise<string[]>} Residue CIDs
     */
    private async getResidueCidsForRefinementMode(cid: string, mode: string): Promise<string[]> {
        const sequenceWindow = { TRIPLE: 1, QUINTUPLE: 2, HEPTUPLE: 3 }[mode];
        const sphereRadius = { SPHERE: 4.2, BIG_SPHERE: 8.0 }[mode];
        const parts = cid.split("||");
        if (sphereRadius) {
            return this.getNeighborResiduesCids(cid, sphereRadius);
        } else if (mode === "ALL") {
            return ["//*/*"];
        } else if (mode === "CHAIN") {
            return parts.map(part => `//${part.split("/")[2] || "*"}/*`);
        } else if (sequenceWindow) {
            return parts.map(part => {
                const [, model = "", chain = "", residue = ""] = part.split("/");
                const resNo = /^-?\d+$/.test(residue) ? parseInt(residue) : null;
                return resNo === null ? part : `/${model}/${chain}/${resNo - sequenceWindow}-${resNo + sequenceWindow}`;
            });
        }
        return parts;
    }

    /**
     * Refine a set of residues
     *
     * If the CID ends in `:X` (e.g. `//A/42/*:B`) only alternate conformation X and the atoms without
     * an alt conf are refined, the other conformations stay fixed. libcoot's in-place refinement
     * ignores alt confs, so that case goes through a refinement fragment restricted to the alt conf.
     * @param {string} cid - The CID selection with the atoms that should be refined
     * @param {string} mode - Refinement mode (SINGLE, TRIPLE ...etc.)
     * @param {number} [ncyc=4000] - Number of refinement cycles
     * @param {boolean} [redraw=true] - Indicates if the molecule should be redrawn
     */
    async refineResiduesUsingAtomCid(cid: string, mode: string, ncyc: number = 4000, redraw: boolean = true): Promise<void> {
        const altConf = getCidAltConf(cid);
        const refinementMap = this.store.getState().generalStates.activeMap as unknown as moorhen.Map | null;
        if (altConf && refinementMap) {
            const residueCids = await this.getResidueCidsForRefinementMode(cid, mode);
            const fragmentCid = residueCids.map(residueCid => restrictCidToAltConf(residueCid, altConf)).join("||");
            const fragment = await this.copyFragmentForRefinement([fragmentCid], refinementMap, false);
            if (fragment.molNo !== null) {
                await this.commandCentre.cootCommand(
                    {
                        returnType: "status_instanced_mesh_pair",
                        command: "refine",
                        commandArgs: [fragment.molNo, ncyc],
                    },
                    false
                );
                await this.mergeFragmentFromRefinement(fragmentCid, fragment, true, false);
            }
        } else {
            await this.commandCentre.cootCommand(
                {
                    command: "refine_residues_using_atom_cid",
                    returnType: "status",
                    commandArgs: [this.molNo, cid, mode, ncyc],
                    changesMolecules: [this.molNo],
                },
                true
            );
        }

        this.setAtomsDirty(true);
        if (redraw) {
            await this.redraw();
        }
                // as these call are often chhained, we should do the trigger refine from the caller, not here
        // this.moorhenInstance.triggerMoleculeChanged(this.uniqueId, "new")(this.uniqueId, "refine", cid)
    }

    /**
     * Refine a residue range
     * @param {string} chainId - The chain ID for the residue range
     * @param {string} start - First residue number in the range
     * @param {string} stop - Last residue number in the range
     * @param {number} [ncyc=4000] - Number of refinement cycles
     * @param {boolean} [redraw=true] - Indicates if the molecule should be redrawn
     */
    async refineResidueRange(chainId: string, start: number, stop: number, ncyc: number = 4000, redraw: boolean = true): Promise<void> {
        await this.commandCentre.cootCommand(
            {
                returnType: "status",
                command: "refine_residue_range",
                commandArgs: [this.molNo, chainId, start, stop, ncyc],
                changesMolecules: [this.molNo],
            },
            true
        );

        this.setAtomsDirty(true);
        if (redraw) {
            await this.redraw();
        }
                // as these call are often chhained, we should do the trigger refine from the caller, not here
        // this.moorhenInstance.triggerMoleculeChanged(this.uniqueId, "new")(this.uniqueId, "refine", `//${chainId}/${start}-${stop}`)
    }

    /**
     * Refine a residue CID with animation
     * @param {string[]} cid - The CID selection used to create the fragment
     * @param {moorhen.Map} activeMap - The map instance used in the refinement
     * @param {number} dist - The maximum distance used to get neighboring residues for the refinement. Use -1 for literal CID instead of neighbours.
     * @param {boolean} redraw - Indicate if the molecules should be redrawn
     * @param {boolean} redrawFragmentFirst - Indicate if the fragment should be redrawn first
     */
    async refineResiduesUsingAtomCidAnimated(
        cid: string,
        activeMap: moorhen.Map,
        dist: number = 6,
        redraw: boolean = true,
        redrawFragmentFirst: boolean = true
    ) {
        let cidList: string[];
        if (dist <= 0) {
            cidList = [cid];
        } else {
            cidList = await this.getNeighborResiduesCids(cid, dist);
        }
        // A CID ending in `:X` refines only alt conf X (plus the atoms with no alt conf)
        const altConf = getCidAltConf(cid);
        if (altConf) {
            cidList = cidList.map(residueCid => restrictCidToAltConf(residueCid, altConf));
        }

        const newMolecule = await this.copyFragmentForRefinement(cidList, activeMap, redraw, redrawFragmentFirst);
        await newMolecule.animateRefine(50, 30, 50);
        await this.mergeFragmentFromRefinement(cidList.join("||"), newMolecule, true, true);
                // as these call are often chhained, we should do the trigger refine from the caller, not here
        // this.moorhenInstance.triggerMoleculeChanged(this.uniqueId, "new")(this.uniqueId, "refine", cidList.join("||"))
    }
    

    /**
     * Refine a molecule with animation effect
     * @param {number} n_cyc - The total number of refinement cycles for each iteration
     * @param {number} n_iteration - The number of iterations
     * @param {number} [final_n_cyc=100] - Number of refinement cycles in the last iteration
     */
    async animateRefine(n_cyc: number, n_iteration: number, final_n_cyc: number = 100) {
        for (let i = 0; i <= n_iteration; i++) {
            const result = (await this.commandCentre.cootCommand(
                {
                    returnType: "status_instanced_mesh_pair",
                    command: "refine",
                    commandArgs: [this.molNo, i !== n_iteration ? n_cyc : final_n_cyc],
                },
                false
            )) as moorhen.WorkerResponse<{ status: number; mesh: libcootApi.InstancedMeshJS[] }>;

            if (result.data.result.result.status !== -2) {
                return;
            }

            if (i !== n_iteration) {
                await this.drawWithStyleFromMesh("CBs", [result.data.result.result.mesh]);
            }
        }
        this.setAtomsDirty(true);
        await this.fetchIfDirtyAndDraw("CBs");
    }

    /**
     * Delete residues in a given CID
     * @param {string} cid - The CID to delete
     * @param {boolean} [redraw=true] - Indicates if the molecule should be redrawn
     * @returns {object} - A pair where first is the return status and second is the atom count of the molecule after deletion
     */
    async deleteCid(cid: string, redraw: boolean = true): Promise<libcootApi.PairType<number, number>> {
        const result = (await this.commandCentre.cootCommand(
            {
                returnType: "status",
                command: "delete_using_cid",
                commandArgs: [this.molNo, cid, "LITERAL"],
                changesMolecules: [this.molNo],
            },
            true
        )) as moorhen.WorkerResponse<libcootApi.PairType<number, number>>;

        this.setAtomsDirty(true);
        if (redraw) {
            await this.redraw();
        }

                // as these call are often chhained, we should do the trigger refine from the caller, not here
        // this.moorhenInstance.triggerMoleculeChanged(this.uniqueId, "new")(this.uniqueId, "delete", cid)

        return result.data.result.result;
    }

    /**
     * Use SSM to superpose this molecule (as the moving structure) with another molecule isntance
     * @param {string} movChainId - Chain ID for the moving structure
     * @param {string} refMolNo - Molecule number for the reference structure
     * @param {string} refChainId - Chain ID for the reference structure
     * @param {boolean} [redraw=true] - Indicates if the molecule should be redrawn
     */
    async SSMSuperpose(movChainId: string, refMolNo: number, refChainId: string, redraw: boolean = true): Promise<void> {
        // This was previously fire-and-forget: a failure in coot was neither awaited
        // nor inspected, so the caller carried on redrawing a molecule that had not
        // moved and had no way to report the failure.
        const response = await this.commandCentre.cootCommand(
            {
                command: "SSM_superpose",
                returnType: "superpose_results",
                commandArgs: [refMolNo, refChainId, this.molNo, movChainId],
                changesMolecules: [this.molNo],
            },
            true
        );

        if (response?.data?.result?.status === "Exception") {
            return Promise.reject(new Error(response.data.consoleMessage ?? "SSM superposition failed"));
        }

        this.setAtomsDirty(true);
        if (redraw) {
            await this.redraw();
            await this.centreOn("/*/*/*/*", true);
        }
                // as these call are often chhained, we should do the trigger refine from the caller, not here
        // this.moorhenInstance.triggerMoleculeChanged(this.uniqueId, "new")(this.uniqueId, "modify")
    }

    /**
     * Use LSQKB to superpose this molecule (as the moving structure) with another molecule isntance
     * @param {string} refMolNo - Molecule number for the reference structure
     * @param {moorhen.lskqbResidueRangeMatch[]} residueMatches - A list of objects describing the residue matches for LSQKB
     * @param {number} [matchType=1] - The match type for LSQKB: 0 - all | 1 - main | 2 - CAs
     * @param {boolean} [redraw=true] - Indicates if the molecule should be redrawn
     */
    async lsqkbSuperpose(
        refMolNo: number,
        residueMatches: moorhen.lskqbResidueRangeMatch[],
        matchType: number = 1,
        redraw: boolean = true
    ): Promise<void> {
        await this.commandCentre.cootCommand(
            {
                command: "clear_lsq_matches",
                commandArgs: [],
                returnType: "status",
            },
            false
        );

        await Promise.all(
            residueMatches.map(item => {
                return this.commandCentre.cootCommand(
                    {
                        command: "add_lsq_superpose_match",
                        commandArgs: [item.refChainId, ...item.refResidueRange, item.movChainId, ...item.movResidueRange, matchType],
                        returnType: "status",
                    },
                    false
                );
            })
        );

        await this.commandCentre.cootCommand(
            {
                command: "lsq_superpose",
                commandArgs: [refMolNo, this.molNo],
                returnType: "status",
            },
            false
        );

        this.setAtomsDirty(true);
        if (redraw) {
            await this.redraw();
            await this.centreOn("/*/*/*/*", true);
        }
    }

    /**
     * A function to fit a given ligand
     * @param {number} mapMolNo - The map iMol that will be used for ligand fitting
     * @param {number} ligandMolNo - The ligand iMol that will be fitted
     * @param {boolean} [fitRightHere=true] - Indicates if the ligand should be fitted at the current origin
     * @param {boolean} [redraw=false] - Indicates if the fitted ligands should be drawn
     * @param {boolean} [useConformers=false] - Indicates if there is need to test multiple conformers
     * @param {number} [conformerCount=0] - Conformer count
     * @returns {Promise<moorhen.Molecule[]>} - A list of fitted ligands. When fitting anywhere, best correlation
     * with the map first, each with its correlation and the volume of its density blob in `metadata`
     * (FIT_CORRELATION_KEY, FIT_CLUSTER_VOLUME_KEY). Fitting right here gives no scores, in Coot's order.
     */
    async fitLigand(
        mapMolNo: number,
        ligandMolNo: number,
        fitRightHere: boolean = true,
        redraw: boolean = false,
        useConformers: boolean = false,
        conformerCount: number = 0
    ): Promise<moorhen.Molecule[]> {
        const originState = this.store.getState().sceneSettings.origin;
        let newMolecules: moorhen.Molecule[] = [];
        const command = fitRightHere ? "fit_ligand_right_here" : "fit_ligand";
        const returnType = fitRightHere ? "int_array" : "fit_ligand_info_array";
        const eigen_orientation_search_mode = 2

        const commandArgs = fitRightHere
            ? [this.molNo, mapMolNo, ligandMolNo, ...originState.map(coord => -coord), 1, useConformers, conformerCount, eigen_orientation_search_mode]
            : [this.molNo, mapMolNo, ligandMolNo, 1, useConformers, conformerCount, eigen_orientation_search_mode];

        const result = (await this.commandCentre.cootCommand(
            {
                returnType: returnType,
                command: command,
                commandArgs: commandArgs,
                changesMolecules: [this.molNo],
            },
            true
        )) as moorhen.WorkerResponse<number[] | libcootApi.fitLigandInfo[]>;

        if (result.data.result.status === "Completed") {
            const ligandMolecule: moorhen.Molecule = this.store
                .getState()
                .molecules.moleculeList.find((molecule: moorhen.Molecule) => molecule.molNo === ligandMolNo);
            // Coot lists the poses cluster by cluster, biggest blob of density first, and sorts by
            // correlation only within a cluster: the best pose of the biggest blob need not be the
            // best fit. Best correlation first across all of them, so that #1 is the best fit.
            const fits = fitRightHere
                ? (result.data.result.result as number[]).map(imol => ({ imol, info: null as libcootApi.fitLigandInfo | null }))
                : [...(result.data.result.result as libcootApi.fitLigandInfo[])]
                      .sort((a, b) => b.fitting_score - a.fitting_score)
                      .map(info => ({ imol: info.imol, info }));
            newMolecules = await Promise.all(
                fits.map(async ({ imol, info }, idx: number) => {
                    const newMolecule = new MoorhenMolecule(this.moorhenInstance);
                    newMolecule.molNo = imol;
                    newMolecule.name = `${ligandMolecule?.name ? ligandMolecule.name : "Lig."} fit. #${idx + 1}`;
                    if (info && info.fitting_score >= 0) {
                        newMolecule.metadata[FIT_CORRELATION_KEY] = info.fitting_score.toFixed(3);
                    }
                    if (info && info.cluster_volume >= 0) {
                        newMolecule.metadata[FIT_CLUSTER_VOLUME_KEY] = `${info.cluster_volume.toFixed(0)} Å³`;
                    }
                    newMolecule.isDarkBackground = this.isDarkBackground;
                    newMolecule.defaultBondOptions = this.defaultBondOptions;
                    await ligandMolecule?.transferLigandDicts?.(newMolecule);
                    if (redraw) {
                        await newMolecule.fetchIfDirtyAndDraw("CBs");
                    }
                    return newMolecule;
                })
            );
        } else {
            console.warn("Something went wrong when finding ligands...");
        }
                // as these call are often chhained, we should do the trigger refine from the caller, not here
        // this.moorhenInstance.triggerMoleculeChanged(this.uniqueId, "new")(this.uniqueId, "add")
        return newMolecules;
    }

    /**
     * Get information about the residue B-factors
     * @returns {object[]} An array of objects indicating the residue CID and B-factor
     */
    getResidueBFactors() {
        const result: { cid: string; bFactor: number; normalised_bFactor: number }[] = [];
        const resBfactorInfoVec = window.gemmiModule.get_structure_bfactors(this.gemmiStructure);
        const resBfactorInfoVecSize = resBfactorInfoVec.size();
        for (let i = 0; i < resBfactorInfoVecSize; i++) {
            const resInfo = resBfactorInfoVec.get(i);
            result.push({ ...resInfo });
        }
        resBfactorInfoVec.delete();

        return result;
    }

    getResidueCAPositions() {
        const residueMap = new Map();

        const models = this.gemmiStructure.models;

        for (let modelIndex = 0; modelIndex < models.size(); modelIndex++) {

            const model = models.get(modelIndex);
            const chains = model.chains;

            for (let chainIndex = 0; chainIndex < chains.size(); chainIndex++) {

                const chain = chains.get(chainIndex);
                const residues = chain.residues;

                for (let residueIndex = 0; residueIndex < residues.size(); residueIndex++) {

                    const residue = residues.get(residueIndex);

                    const residueKey =
                        `${chain.name}/${residue.seqid.str()}`;

                    const atoms = residue.atoms;

                    for (let atomIndex = 0; atomIndex < atoms.size(); atomIndex++) {

                        const atom = atoms.get(atomIndex);

                        if (atom.name.trim() === "CA") {

                            if (!residueMap.has(residueKey)) {
                                residueMap.set(residueKey, {
                                    cid: residueKey,
                                    positions: []
                                });
                            }

                            residueMap.get(residueKey).positions.push({
                                x: atom.pos.x,
                                y: atom.pos.y,
                                z: atom.pos.z
                            });
                        }

                        atom.delete();
                    }

                    atoms.delete();
                    residue.delete();
                }

                residues.delete();
                chain.delete();
            }

            chains.delete();
            model.delete();
        }

        models.delete();

        return residueMap;
    }
    /**
     * Calculate RMSF
     * @returns {object[]} An array of objects indicating the residue CID and RMSF
     */
    getRMSFs() {
        const result: { cid: string; RMSF: number }[] = [];
        const residueMap = this.getResidueCAPositions()
        const averagePositions = [];
        for (const [cid, residue] of residueMap.entries()) {

            const n = residue.positions.length;

            const avgX =
                residue.positions.reduce((s,p)=>s+p.x,0) / n;

            const avgY =
                residue.positions.reduce((s,p)=>s+p.y,0) / n;

            const avgZ =
                residue.positions.reduce((s,p)=>s+p.z,0) / n;

            averagePositions.push({
                cid,
                x: avgX,
                y: avgY,
                z: avgZ
            });
        }
        const rmsfValues = [];
        for (const [cid, residue] of residueMap.entries()) {

            const n = residue.positions.length;

            const avgX =
                residue.positions.reduce((s,p)=>s+p.x,0) / n;

            const avgY =
                residue.positions.reduce((s,p)=>s+p.y,0) / n;

            const avgZ =
                residue.positions.reduce((s,p)=>s+p.z,0) / n;

            let sumSq = 0;

            residue.positions.forEach(pos => {

                const dx = pos.x - avgX;
                const dy = pos.y - avgY;
                const dz = pos.z - avgZ;

                sumSq += dx*dx + dy*dy + dz*dz;
            });

            const RMSF = Math.sqrt(sumSq / n);

            rmsfValues.push({
                cid,
                RMSF
            });
        }
        return rmsfValues;
        }

    /**
     * Get chain IDs that are related by NCS or molecular symmetry
     * @returns {string[][]} An array of arrays where chain IDs are grouped together
     */
    async getNcsRelatedChains(): Promise<string[][]> {
        const result = (await this.commandCentre.cootCommand(
            {
                returnType: "string_array_array",
                command: "get_ncs_related_chains",
                commandArgs: [this.molNo],
            },
            false
        )) as moorhen.WorkerResponse<string[][]>;
        return result.data.result.result;
    }

    /**
     * A function to get the number of atoms in the current molecule
     * @returns {Promise<number>} The number of atoms in the molecule
     */
    async getNumberOfAtoms(): Promise<number> {
        const result = (await this.commandCentre.cootCommand(
            {
                returnType: "int",
                command: "get_number_of_atoms",
                commandArgs: [this.molNo],
            },
            false
        )) as moorhen.WorkerResponse<number>;
        this.atomCount = result.data.result.result;
        return result.data.result.result;
    }

    /**
     * Move the molecule to a new position
     * @param {number} x - Coordinate X
     * @param {number} y - Coordinate Y
     * @param {number} z - Coordinate Z
     */
    async moveMoleculeHere(x: number, y: number, z: number): Promise<void> {
        (await this.commandCentre.cootCommand(
            {
                returnType: "int",
                command: "move_molecule_to_new_centre",
                commandArgs: [this.molNo, x, y, z],
            },
            false
        )) as moorhen.WorkerResponse<number>;
        this.setAtomsDirty(true);
        await this.redraw();
    }

    /**
     * Parse a CID selection into a residue selection object
     * @param {string} cid - The CID selection
     * @returns {object} An object for the residue selection
     */
    async parseCidIntoSelection(cid: string): Promise<moorhen.ResidueSelection> {
        const selectionAtoms = await this.gemmiAtomsForCid(cid);
        if (!selectionAtoms || selectionAtoms.length === 0) {
            console.warn(`Specified CID resulted in no residue selection: ${cid}`);
            return;
        }

        return {
            molecule: this,
            first: parseAtomInfoLabel(selectionAtoms[0]),
            second: parseAtomInfoLabel(selectionAtoms[selectionAtoms.length - 1]),
            isMultiCid: cid.includes("||"),
            cid: cid.includes("||") ? cid.split("||") : cid,
            label: cid,
        };
    }

    /**
     * Test whether an atom selection is valid
     * @param {string} cid - The CID selection
     * @returns {boolean} Whether the selection is valid
     */
    async isValidSelection(cid: string): Promise<boolean> {
        try {
            const selectedAtoms = await this.gemmiAtomsForCid(cid);
            if (!selectedAtoms || selectedAtoms.length === 0) {
                return false;
            }
        } catch (error) {
            console.warn(error);
            return false;
        }
        return true;
    }

    /**
     * Get the CIDs of residues not included in the input CID
     * @param {string} cid - The input CID selection
     * @returns {string[]} An array of CIDs for the residue ranges not included in the input CID
     */
    getNonSelectedCids(cid: string): string[] {
        const result: string[] = [];
        const nonSelectedCidVec = window.gemmiModule.get_non_selected_cids(this.gemmiStructure, cid);
        const nonSelectedCidVecSize = nonSelectedCidVec.size();
        for (let i = 0; i < nonSelectedCidVecSize; i++) {
            const iCid = nonSelectedCidVec.get(i);
            result.push(iCid);
        }
        nonSelectedCidVec.delete();
        return result;
    }

    /**
     * Get the secondary structure information for the residues in the current molecule
     * @param {number} modelNumber - The model number to extract secondary structure information from
     * @returns {object[]} An array of objects containing the secondary structure information for each residue
     */
    async getSecondaryStructInfo(modelNumber: number = 1): Promise<libcootApi.ResidueSpecJS[]> {
        const secondaryStructInfoVec = (await this.commandCentre.cootCommand(
            {
                returnType: "residue_specs",
                command: "GetSecondaryStructure",
                commandArgs: [this.molNo, modelNumber],
            },
            false
        )) as moorhen.WorkerResponse<libcootApi.ResidueSpecJS[]>;

        return secondaryStructInfoVec.data.result.result;
    }

    /**
     * Export the current molecule as a gltf file in binary format
     * @param {string} representationId - The id of the representation to export
     * @returns {ArrayBuffer} - The contents of the gltf file in binary format
     */
    async exportAsGltf(representationId: string): Promise<ArrayBuffer> {
        const selectedRepresentation = this.representations.find(item => item.uniqueId === representationId);
        if (selectedRepresentation) {
            const fileContents = await selectedRepresentation.exportAsMeshFile("gltf");
            return fileContents;
        } else {
            console.warn(`Could not find representation with id ${representationId}`);
        }
    }

    /**
     * Get results of privateer validation for this molecule instance
     * @param {boolean} useCache - Whether to use the cached results or not
     * @returns {Promise<privateer.ResultsEntry[]>} A list of results from privateer validation
     */
    async getPrivateerValidation(useCache: boolean = false): Promise<privateer.ResultsEntry[]> {
        if (useCache && this.cachedPrivateerValidation && !this.atomsDirty) {
            return this.cachedPrivateerValidation;
        }

        const input_cif_string = window.gemmiModule.get_mmcif_string_from_gemmi_struct(this.gemmiStructure)
        const result = (await this.commandCentre.cootCommand(
            {
                command: "privateer_validate",
                message: "privateer_validate",
                commandArgs: [input_cif_string],
                returnType: "privateer_results",
            },
            false
        )) as moorhen.WorkerResponse<privateer.ResultsEntry[]>;

        if (useCache) {
            this.cachedPrivateerValidation = result.data.result.result;
        }

        return result.data.result.result;
    }

    /**
     * Get results of privateer validation for this molecule instance
     * @param {boolean} useCache - Whether to use the cached results or not
     * @returns {Promise<privateer.CremerPopleParameters[]>} A list of results from privateer validation
     */
    async getPrivateerCremerPopleParameters(useCache: boolean = false): Promise<privateer.CremerPopleParameters[]> {
        if (useCache && this.cachedPrivateerCremerPopleParameters && !this.atomsDirty) {
            return this.cachedPrivateerCremerPopleParameters;
        }

        const input_cif_string = window.gemmiModule.get_mmcif_string_from_gemmi_struct(this.gemmiStructure)
        const result = (await this.commandCentre.cootCommand(
            {
                command: "privateer_calculate_cremer_pople_parameters",
                message: "privateer_calculate_cremer_pople_parameters",
                commandArgs: [input_cif_string],
                returnType: "privateer_cremer_pople_parameters",
            },
            false
        )) as moorhen.WorkerResponse<privateer.CremerPopleParameters[]>;

        if (useCache) {
            this.cachedPrivateerCremerPopleParameters = result.data.result.result;
        }

        return result.data.result.result;
    }


    /**
     * Get SVG descriptions for the ligand environment
     * @param {string} cid - The selection string of the ligand to get SVG descriptions for
     */
    async getFLEVSVG(cid: string): Promise<string> {
        if (window.gemmiModule.has_hydrogen(this.gemmiStructure.first_model())) {
            const flev_result = (await this.commandCentre.cootCommand(
                {
                    returnType: "string",
                    command: "get_svg_for_2d_ligand_environment_view",
                    commandArgs: [this.molNo, cid, true],
                },
                false
            )) as moorhen.WorkerResponse<string>;
            const ligandSVG = flev_result.data.result.result;
            return ligandSVG;
        } else {
            const placeHolderSVG = `<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink" viewBox="-12.000000 -2.000000 22.000000 2.000000" width="100%" height="100%">
<!-- Substitution Contour -->
   <text x="-9." y="-1.1" text-anchor="middle" font-family="Helvetica, sans-serif" font-size="0.055000em" fill="slategrey">You must add hydrogen atoms to the model </text>
   <text x="-9." y="-0.4" text-anchor="middle" font-family="Helvetica, sans-serif" font-size="0.055000em" fill="slategrey">before ligand environment can be shown correctly</text>
</svg>`;

            return placeHolderSVG;
        }
    }

    /**
     * Get SVG descriptions for the ligands in this molecule instance
     * @param {string} resName - The name of the ligand to get SVG descriptions for
     * @param {boolean} useCache - Whether to use the cached results or not
     * @returns {Promise<string[]>} A list of SVG descriptions for the ligands in this molecule instance
     */
    async getLigandSVG(resName: string, useCache: boolean = false): Promise<string> {
        if (useCache && this.cachedLigandSVGs && !this.atomsDirty && resName in this.cachedLigandSVGs) {
            return this.cachedLigandSVGs[resName];
        }

        const state = this.store.getState();
        const isDark = state.sceneSettings.isDark;
        let coot_bg_type;
        if (isDark) coot_bg_type = "light-bonds/transparent-bg";
        else coot_bg_type = "dark-bonds/transparent-bg";

        const use_rdkit = true;

        const result = (await this.commandCentre.cootCommand(
            {
                returnType: "string",
                command: "get_svg_for_residue_type",
                commandArgs: [this.molNo, resName, use_rdkit, coot_bg_type],
            },
            false
        )) as moorhen.WorkerResponse<string>;

        const ligandSVG = formatLigandSVG(result.data.result.result, false);

        if (useCache && ligandSVG !== `No dictionary for ${resName}`) {
            this.cachedLigandSVGs = { ...this.cachedLigandSVGs, [resName]: ligandSVG };
        }

        return ligandSVG;
    }

    /**
     * Change the ID of a given chain
     * @param {string} oldId - The old chain ID
     * @param {string} newId - The new chain ID
     * @param {number} startResNo - The start residue number
     * @param {number} endResNo - The end residue number
     * @returns {number} - Status code -1 on a conflict, 1 on good, 0 on did nothing
     */
    async changeChainId(oldId: string, newId: string, redraw: boolean = false, startResNo?: number, endResNo?: number): Promise<number> {
        const status = (await this.commandCentre.cootCommand(
            {
                returnType: "pair_int_str",
                command: "change_chain_id",
                commandArgs: [
                    this.molNo,
                    oldId,
                    newId,
                    startResNo !== undefined && endResNo !== undefined,
                    startResNo ? startResNo : 0,
                    endResNo ? endResNo : 0,
                ],
            },
            false
        )) as moorhen.WorkerResponse<{ first: number; second: string }>;

        if (status.data.result.result.first === 1) {
            this.setAtomsDirty(true);
            // If the chain is new, then we need to create a random colour rule for it...
            const selectedColour = getRandomMoleculeColour();
            this.addColourRule("chain", `//${newId}`, selectedColour);
            if (redraw) {
                await this.redraw();
            }
        } else {
            console.warn(status.data.result.result.second);
            console.warn(`change_chain_id returned status ${status.data.result.result.first}`);
        }
        return status.data.result.result.first;
    }

    /**
     * Split a molecule with multiple models into separate molecules (one for each model)
     * @param {boolean} [draw=false] - Indicates whether the new molecules should be drawn
     * @returns {moorhen.Molecule[]} - A list with the new molecules
     */
    async generateAssembly(assemblyNumber: string, draw: boolean = false): Promise<moorhen.Molecule> {
        const coordString = await this.gemmiStructure.as_string();
        const newMolecule = new MoorhenMolecule(this.moorhenInstance);
        newMolecule.name = `${this.name}-assembly-${assemblyNumber}`;
        const response = (await this.commandCentre.cootCommand(
            {
                returnType: "status",
                command: "shim_generate_assembly",
                commandArgs: [coordString, assemblyNumber, newMolecule.name],
            },
            true
        )) as moorhen.WorkerResponse<libcootApi.PairType<number, moorhen.coorFormats>>;

        newMolecule.molNo = response.data.result.result.first;

        await this.transferMetaData(newMolecule);
        await newMolecule.fetchDefaultColourRules();
        await newMolecule.fetchIfDirtyAndDraw("CBs");
        return newMolecule;
    }

    /**
     * Split a molecule with multiple models into separate molecules (one for each model)
     * @param {boolean} [draw=false] - Indicates whether the new molecules should be drawn
     * @param {boolean} [transferDicts=true] - Read this molecule's ligand dictionaries for each new molecule (false: the caller makes them available another way)
     * @returns {moorhen.Molecule[]} - A list with the new molecules
     */
    async splitMultiModels(draw: boolean = false, transferDicts: boolean = true): Promise<moorhen.Molecule[]> {
        const result = (await this.commandCentre.cootCommand(
            {
                returnType: "int_array",
                command: "split_multi_model_molecule",
                commandArgs: [this.molNo],
            },
            false
        )) as moorhen.WorkerResponse<number[]>;

        if (result.data.result.status === "Completed") {
            if (draw) {
                this.store.dispatch(hideMolecule(this));
            }
            return await Promise.all(
                result.data.result.result.map(async (molNo, index) => {
                    const newMolecule = new MoorhenMolecule(this.moorhenInstance);
                    newMolecule.name = `${this.name}-${index + 1}`;
                    newMolecule.molNo = molNo;
                    await this.transferMetaData(newMolecule, transferDicts);
                    newMolecule.setAtomsDirty(true);
                    await newMolecule.fetchDefaultColourRules();
                    if (draw) {
                        await newMolecule.fetchIfDirtyAndDraw("CBs");
                    }
                    return newMolecule;
                })
            );
        } else {
            console.warn(result.data.consoleMessage);
        }
    }

    /**
     * Minimize the energy of a given set of residues (usually a ligand)
     * @param cid - The CID for the input residues
     * @param ncyc - The number of cycles
     * @param nIterations - The number of iterations
     * @param useRamaRestraints - Indicates whether ramachandran restraints should be used
     * @param ramaWeight - Indicates the weight assigned to ramachandran restraints
     * @param useTorsionRestraints - Indicates whether torsion restraints should be used
     * @param torsionWeight - Indicates the weight assigned to torsion restraints
     */
    async minimizeEnergyUsingCidAnimated(
        cid: string,
        ncyc: number,
        nIterations: number,
        useRamaRestraints: boolean,
        ramaWeight: number,
        useTorsionRestraints: boolean,
        torsionWeight: number
    ) {
        const commandArgs = [this.molNo, cid, ncyc, useRamaRestraints, ramaWeight, useTorsionRestraints, torsionWeight, true];
        for (let i = 0; i < nIterations; i++) {
            const result = (await this.commandCentre.cootCommand(
                {
                    command: "minimize_energy",
                    commandArgs: commandArgs,
                    returnType: "status_instanced_mesh_pair",
                },
                false
            )) as moorhen.WorkerResponse<{ status: number; mesh: libcootApi.InstancedMeshJS }>;

            if (result.data.result.result.status !== -2) {
                break;
            } else {
                await this.drawWithStyleFromMesh("CBs", [result.data.result.result.mesh]);
            }
        }
        this.setAtomsDirty(true);
        await this.redraw();
    }

    /**
     * Fetch header information for this molecule instance
     * @param {boolean} useCache - Whether to use the cached results or not
     * @returns {Promise<libcootApi.headerInfoJS>} Object containing header information
     */
    async fetchHeaderInfo(useCache: boolean = true): Promise<libcootApi.headerInfoJS> {
        const coordString = await this.gemmiStructure.as_string();
        let docString = "";
        if (this.gemmiDocument) {
            docString = await this.gemmiDocument.as_string();
        }

        const dummy_name = this.gemmiDocument ? "dummy.cif" : "dummy.pdb";

        const headerInfoGemmi = this.gemmiDocument
            ? ((await this.commandCentre.cootCommand(
                  {
                      command: "get_coord_header_info",
                      commandArgs: [docString, dummy_name],
                      returnType: "header_info_gemmi_t",
                  },
                  true
              )) as moorhen.WorkerResponse<libcootApi.headerInfoGemmiJS>)
            : ((await this.commandCentre.cootCommand(
                  {
                      command: "get_coord_header_info",
                      commandArgs: [coordString, dummy_name],
                      returnType: "header_info_gemmi_t",
                  },
                  true
              )) as moorhen.WorkerResponse<libcootApi.headerInfoGemmiJS>);

        if (useCache && this.headerInfo !== null) {
            return this.headerInfo;
        }

        const headerInfo = (await this.commandCentre.cootCommand(
            {
                command: "get_header_info",
                commandArgs: [this.molNo],
                returnType: "header_info_t",
            },
            false
        )) as moorhen.WorkerResponse<libcootApi.headerInfoJS>;

        if (useCache) {
            this.headerInfo = headerInfo.data.result.result;
            if (this.gemmiDocument && headerInfoGemmi.data.result.status === "Completed") {
                this.headerInfo.title = headerInfoGemmi.data.result.result.title;
                this.headerInfo.author_journal = headerInfoGemmi.data.result.result.author_journal;
                this.headerInfo.compound_lines = headerInfoGemmi.data.result.result.compound.split("\n");
            } else {
                if (headerInfoGemmi.data.result.result.title.length > headerInfo.data.result.result.title.length) {
                    this.headerInfo.title = headerInfoGemmi.data.result.result.title;
                } else {
                    this.headerInfo.title = headerInfo.data.result.result.title;
                }
                this.headerInfo.author_journal = headerInfo.data.result.result.author_journal;
                this.headerInfo.compound_lines = headerInfo.data.result.result.compound_lines;
            }
        }

        return headerInfo.data.result.result;
    }

    /**
     * Calculate the Q-Score for a CID
     * @param {string} cid - The CID selection used to calcualte the qscore
     * @param {moorhen.Map} activeMap - The map instance used in the refinement
     */
    async calculateQscore(activeMap: moorhen.Map, cid?: string) {
        const result = (await this.commandCentre.cootCommand(
            {
                command: cid ? "get_q_score_for_cid" : "get_q_score",
                commandArgs: cid ? [this.molNo, cid, activeMap.molNo] : [this.molNo, activeMap.molNo],
                returnType: "validation_data",
            },
            false
        )) as moorhen.WorkerResponse<libcootApi.ValidationInformationJS[]>;
        return result.data.result.result;
    }

    get numberOfModels() {
        if (this._numberOfModels) return this._numberOfModels;
        const models = this.gemmiStructure.models;
        this._numberOfModels = models.size();
        models.delete();
        return this._numberOfModels;
    }
}
