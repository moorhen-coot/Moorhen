import { Store } from "@reduxjs/toolkit";
import * as mat3 from "gl-matrix/mat3";
import * as mat4 from "gl-matrix/mat4";
import * as quat4 from "gl-matrix/quat";
import * as vec3 from "gl-matrix/vec3";
import "pako";
import { CommandSquashedError, throwIfModelNotReplaced } from "@/InstanceManager/CommandCentre/CootCommandError";
import { LatestRun } from "@/InstanceManager/CommandCentre/LatestRun";
import type { WorkerCommandOptions } from "@/InstanceManager/CommandCentre/WorkerQueue";
import type { WorkerWrapper } from "@/InstanceManager/CommandCentre/WorkerWrapper";
import { CommandCentre, CootCommandError } from "@/InstanceManager/CommandCentre/index";
import { MoleculeRevisions } from "@/InstanceManager/MoleculeRevisions";
import { MoorhenInstance } from "@/InstanceManager/index";
import { SeqElement } from "@/components/sequence-viewer/MoorhenSeqViewTypes";
import { MoleculeToSeqViewerSequences } from "@/components/sequence-viewer/utils";
import type { LoadedDictionary } from "@/store/dictionariesSlice";
import { quatToMat4 } from "../WebGLgComponents/quatToMat4.js";
import { isDarkBackground } from "../WebGLgComponents/webGLUtils";
import { enqueueSnackbar, setOrigin, setQuat, setRequestDrawScene, setZoom } from "../store";
import { type MoleculeRecord, hideMolecule, removeMoleculeRecord } from "../store/moleculesSlice";
import { gemmi } from "../types/gemmi";
import { libcootApi } from "../types/libcoot";
import { webGL } from "../types/mgWebGL";
import { moorhen } from "../types/moorhen";
import { privateer } from "../types/privateer";
import { version as moorhenVersion } from "../version";
import { ColourRule, ColourRuleType } from "./MoorhenColourRule";
import { defaultChainColourRules, isChainNameSelectable, withChainColours } from "./chainColours";
import {
    MoleculeRepresentation,
    RepresentationStyles,
    defaultRibbonLookParams,
    gaussianSurfSettings,
    m2tParameters,
    residueEnvironmentOptions,
} from "./Representation/MoorhenMoleculeRepresentation";
import { cidBuildParams } from "./Representation/RepresentationBuilder";
import { groupLinksForCoot, planCrossRepresentationLinks, readConnections } from "./Representation/crossRepresentationLinks";
import type { ConnectionLink, PlannedLink } from "./Representation/crossRepresentationLinks";
import type { wormOptions } from "./Representation/wormRadii";
import { SS_USAGE_MOORHEN } from "./ribbons/moorhenRibbons";
import {
    ALL_MOLECULES,
    findLoadedDictionary,
    flushDictionaryRecords,
    isReadForEveryMolecule,
    readDictionary,
    splitDictionary,
} from "./dictionaries";
import { ZOOM_DIVISOR, moleculeDiameter } from "./moleculeExtent";
import { queueMoleculeRecord, queuedMoleculeRecord } from "./moleculeRecords";
import { fetchMonomerDictionary } from "./monomerLibrary";
import { symmetryOperatorCode } from "./symmetryOperatorCode";
import { yieldToBrowser } from "./timeSlicing";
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
import { mergeGemmiStructures } from "./mergeStructures";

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
    /** Covalently bound to the polymer, directly or through other ligands (LigandBonding). */
    covalent?: boolean;
    svg?: string;
    flev_svg?: string;
    smiles?: string;
    chem_comp_info?: { first: string; second: string }[];
};

/**
 * A ligand - any residue neither polymer nor water: small molecules, sugars, ions - and whether it is
 * covalently bound to the polymer (wasm_src/ligand-bonding.hh): bonded to a polymer residue, or to a
 * ligand that is, so every sugar of an N-linked glycan is bound through the NAG on its Asn. Bonded:
 * a covalent or disulphide LINK in the file, or two atoms within the sum of their covalent radii plus
 * 0.4 A (hydrogens, metals and symmetry copies left out).
 */
export type LigandBonding = {
    /** /model/chain/seqid(NAME), as LigandInfo.cid */
    cid: string;
    resName: string;
    chainName: string;
    resNum: string;
    modelName: string;
    covalent: boolean;
    /** The polymer residue it is bound to (through other ligands, the one their chain is bound to); "" if none. */
    anchor: string;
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
};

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
};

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


// Selections that are the whole molecule, every atom in every alternate location, as gemmi reads them: the same
// atoms, in the same order, as "/*/*/*/*" (checked on 5a3h, which has alternate locations, and 1ibm). "/*/*/*/*:*" is
// a representation's default selection and "/*/*/*/:*" what the representation builder makes for a whole molecule.
const WHOLE_MOLECULE_CIDS = new Set(["/*/*/*/*:*", "/*/*/*/:*", "/*/*/*/", "/*/*/*"]);

/**
 * The record of a structure: a gemmi structure holding models (chains, residues, atoms), with the cell and space
 * group, the links and the cis peptides, and no metadata. What `MoorhenMolecule.editStructureRecord` hands out and
 * takes back.
 */
export type GemmiStructureRecord = gemmi.Structure;

/**
 * How a change of the atoms is named in the history: `tag`, what made it ("servalcat refine"; "structure edit"
 * when not given), and `details`, what that says of the change ("Rwork 0.198, Rfree 0.241"), shown with the step.
 */
export type StructureStepLabel = { tag?: string; details?: string };

/**
 * Represents a molecule
 * @property {string} name - The name assigned to this molecule instance
 * @property {number} molNo - The imol assigned to this molecule instance
 * @property {boolean} gemmiStructureStale - Whether the gemmi structure is older than the molecule's atoms
 * @property {number} revision - Raised each time the atoms are changed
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
    name: string;
    private _molNo: number | null = null;
    /** Revisions for a molecule whose instance keeps none (a stand-in instance in a test) */
    private ownRevisions: MoleculeRevisions<MoorhenMolecule> | null = null;
    gemmiStructure: gemmi.Structure;
    private _numberOfModels: number;
    gemmiDocument: gemmi.cifDocument;
    /**
     * The {@link revision} at which the structure and its document were read from a file. At another revision the
     * atoms have changed since, and the file written says so ({@link writeStructure}). It follows the revision
     * over changes that changed nothing ({@link updateAtoms}): the structure is then still the file's.
     */
    private fileRevision = 0;
    /** The revision of an edited structure the worker could not read ({@link sendGemmiStructureToWorker}) */
    private workerRefusedRevision: number | null = null;
    sequences: Sequence[];
    representations: moorhen.MoleculeRepresentation[];
    ligands: LigandInfo[];
    /** Every ligand and whether it is covalently bound to the polymer; updated with `ligands`. */
    ligandBonding: LigandBonding[];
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
    /** PDB-style n_klm name of each of symmetryMatrices ("" where there is none, e.g. assemblies). */
    symmetryOperators: string[];
    gaussianSurfaceSettings: gaussianSurfSettings;
    isDarkBackground: boolean;
    defaultBondOptions: moorhen.cootBondOptions;
    defaultM2tParams: m2tParameters;
    defaultResidueEnvironmentOptions: residueEnvironmentOptions;
    displayObjectsTransformation: { origin: [number, number, number]; quat: any; centre: [number, number, number] };
    uniqueId: string;
    monomerLibraryPath: string;
    private _defaultColourRules: moorhen.ColourRule[] | null = null;
    private colourRulesListeners = new Set<() => void>();
    hoverRepresentation: moorhen.MoleculeRepresentation;
    unitCellRepresentation: moorhen.MoleculeRepresentation;
    environmentRepresentation: moorhen.MoleculeRepresentation;
    selectionRepresentation: moorhen.MoleculeRepresentation;
    /** The residue selection drawn (drawResidueSelection), or null: Moorhen's own bonds outline it (hoverOutline.ts) */
    residueSelectionCid: string | null = null;
    hasGlycans: boolean;
    hasDNA: boolean;
    restraints: { maxRadius: number; cid: string }[];
    // Used by CCP4 Cloud (its exit data leaves ligands out): keep the name and meaning
    isLigand: boolean;
    coordsFormat: moorhen.coorFormats;
    cachedPrivateerValidation: privateer.ResultsEntry[];
    cachedPrivateerCremerPopleParameters: privateer.CremerPopleParameters[];
    cachedGemmiAtoms: moorhen.AtomInfo[];
    cachedLigandSVGs: { [key: string]: string };
    moleculeDiameter: number;
    store: Store;
    headerInfo: libcootApi.headerInfoJS;
    // Used by CCP4 Cloud (its exit data always includes MR search models): keep the name and meaning
    isMRSearchModel: boolean;
    chemShifts: ChemShift[];
    NEFRestraints: NEFRestraint[];
    NEFRestraintRepresentation: moorhen.MoleculeRepresentation;
    moleculeCardState: { showXpidList: boolean };
    private _seqViewerData: SeqElement[];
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
        this.ligandBonding = null;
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
        this.symmetryOperators = [];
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
            showBasePairHBonds: true,
            dashedCovalentLinks: true,
            showCisPeptides: true,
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
            ssUsageScheme: SS_USAGE_MOORHEN,
            ribbonStyle310AndPiAsHelix: true,
            ...defaultRibbonLookParams(),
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
        this.chemShifts = [];
        this.NEFRestraints = [];
        this.moleculeCardState = { showXpidList: false };
        this.NEFRestraintRepresentation = new MoleculeRepresentation("NEFRestraints", null, this.commandCentre);
        this.NEFRestraintRepresentation.setParentMolecule(this);
    }

    /** The typed, queued worker commands of this molecule's instance */
    private get workerCommand(): WorkerWrapper {
        return this.moorhenInstance.workerCommand;
    }

    /** Where the revisions of the instance's molecules are kept */
    private get revisions(): MoleculeRevisions<MoorhenMolecule> {
        return this.moorhenInstance?.moleculeRevisions ?? (this.ownRevisions ??= new MoleculeRevisions<MoorhenMolecule>());
    }

    /** The number of this molecule in the worker; null until the worker has read it */
    get molNo(): number | null {
        return this._molNo;
    }

    set molNo(molNo: number | null) {
        this._molNo = molNo;
        // From now on, what worker commands change under this number is this molecule, and the worker's copy is
        // at the molecule's revision (-1: a file the worker could not read)
        if (typeof molNo === "number" && molNo >= 0) {
            this.revisions.bind(molNo, this);
        } else {
            this.revisions.unbind(this);
        }
    }

    /**
     * The revision of this molecule's atoms: 0 when the molecule is made, raised by one each time its atoms change.
     * Worker commands sent through `moorhenInstance.workerCommand` raise it themselves (they report the molecules
     * they change), and so does {@link editStructureRecord}.
     *
     * The atoms exist twice, in the worker and as the gemmi structure. A change is made in one, and the other is
     * stale ({@link gemmiStructureStale}, {@link workerCopyStale}) until it is brought up to date, which happens
     * by itself: the gemmi structure is given the worker's atoms when it is needed, the worker is sent the structure ahead of
     * its next command.
     */
    get revision(): number {
        return this.revisions.get(this);
    }

    /**
     * Whether the atoms changed since the molecule was last read from a file or text: loaded, replaced
     * (`files.replace`), or restored from a session or backup. Undoing back to that state makes it false again; a
     * change that changed nothing leaves it false. A molecule made in Moorhen (a monomer, a copy) is unmodified until
     * its atoms change.
     */
    get isModified(): boolean {
        return this.revision !== this.fileRevision;
    }

    /**
     * Whether the gemmi structure (and what is cached from it) is older than the molecule's atoms: read at another
     * {@link revision}, or never read. {@link updateAtoms} reads it again.
     */
    get gemmiStructureStale(): boolean {
        return this.revisions.isStale(this, "gemmi");
    }

    /**
     * Whether the worker's copy of the atoms is older than the molecule's: the gemmi structure was edited
     * ({@link editStructureRecord}) and no worker command was sent since. The structure is sent ahead of the next one.
     */
    get workerCopyStale(): boolean {
        return this.revisions.isStale(this, "worker");
    }

    /**
     * The molecule's atoms changed in the worker without the worker queue knowing: raises its {@link revision}, so
     * the gemmi structure is stale and the next redraw fetches new bonds.
     *
     * Not needed after a command sent through `moorhenInstance.workerCommand`: those report the molecules they
     * change. For the command centre called directly, or a command run with the generic `command` without
     * `changesMolecules`. To change the atoms on the main thread, use {@link editStructureRecord}.
     * @returns The new revision
     */
    markAtomsChanged(): number {
        return this.revisions.recordChange(this, "worker");
    }

    /**
     * The gemmi structure was just made from the molecule's current atoms (e.g. parsed from the text the worker is
     * given), so it does not need reading again.
     */
    markGemmiStructureCurrent(): void {
        // Whatever commands changed the worker's atoms since they were last read are no step of the history
        this.moorhenInstance?.structureHistory?.noChange(this);
        this.revisions.markCurrent(this, "gemmi");
    }

    /**
     * Change the molecule's atoms on the main thread. `edit` is given the structure record: a gemmi structure
     * holding this molecule's models (with its cell and space group, its links and cis peptides) and none of its
     * metadata. It changes the record in place or returns another one, and only the record is put back into the
     * molecule's gemmi structure: an edit cannot reach the metadata, which stays as the file had it
     * (.roadmaps/structure-record.md). Residues that are still there keep their entity, subchain and
     * `label_seq_id`; new ones are given them.
     *
     * Raises the {@link revision}; the worker is sent the record ahead of its next command, or by the instance once
     * its queue has nothing to do (MoorhenInstance.catchUp), so several edits in a row cost one transfer. The
     * molecule's sequences and ligands are read again. Those who listen for molecule changes are told once the
     * worker has the record too.
     *
     * Waits for the worker to have replied to everything queued, so that no command changes the worker's copy of
     * the atoms meanwhile. `edit` runs without interruption (it cannot be async); if it throws, the molecule is
     * left as it was.
     * @param label - How the step of the history is named: "structure edit" unless a tag is given
     */
    async editStructureRecord(
        edit: (record: GemmiStructureRecord) => GemmiStructureRecord | void,
        label: StructureStepLabel = {}
    ): Promise<void> {
        const queue = this.moorhenInstance?.workerCommand;
        // Until the structure is the molecule's atoms and nothing is on its way that could change them
        for (;;) {
            if (this.gemmiStructureStale) {
                if (typeof this.molNo !== "number" || this.molNo < 0) {
                    throw new Error(`Molecule ${this.name} has no structure to edit`);
                }
                await this.updateAtoms();
            } else if (queue && !queue.idle) {
                await queue.whenIdle();
            } else {
                break;
            }
        }
        if (!this.gemmiStructure || this.gemmiStructure.isDeleted()) {
            throw new Error(`Molecule ${this.name} has no structure to edit`);
        }
        const record: GemmiStructureRecord = window.gemmiModule.structure_record(this.gemmiStructure);
        let edited: GemmiStructureRecord = record;
        let changed: boolean;
        try {
            edited = edit(record) || record;
            changed = this.putStructureRecord(edited, false, label);
        } finally {
            if (edited !== record && !edited.isDeleted()) edited.delete();
            if (!record.isDeleted()) record.delete();
        }
        // An edit that left the record as it was is no change
        if (changed) this.revisions.recordChange(this, "gemmi");
    }

    /**
     * Put the record of `incoming` (its models, links and cis peptides) into this molecule's gemmi structure, whose
     * metadata stays: see `replace_structure_record` (wasm_src/gemmi-wrappers-helpers.h). Then what is read from
     * the structure (sequences, ligands) is read again.
     * @param askWorker - Whether the worker has these atoms, and can be asked about their dictionaries
     * @param label - How the step is named, for a change made on the main thread (a worker change is named after
     * its commands)
     * @returns Whether anything was replaced: false when the incoming record is the one the structure has (the
     * serial numbers of the atoms aside), and the structure and what was read from it are then left as they are
     */
    private putStructureRecord(incoming: gemmi.Structure, askWorker: boolean, label: StructureStepLabel = {}): boolean {
        // Whether the record about to be replaced is the one the file was read with
        const restoresFile = this.fileRevision === this.revisions.revisionOf(this, "gemmi");
        // What the replacement takes out, as what puts it back: the step of the history this change is
        const diff = window.gemmiModule.replace_structure_record(this.gemmiStructure, incoming);
        const history = this.moorhenInstance?.structureHistory;
        if (!diff.changed) {
            diff.delete();
            history?.noChange(this);
            return false;
        }
        if (history) {
            try {
                // From the worker's atoms, the step is named after the commands that changed them
                if (askWorker) history.record(this, diff, restoresFile);
                else history.record(this, diff, restoresFile, label.tag || "structure edit", label.details);
            } catch (err) {
                // The structure has the new record whatever happened to the step: a failure here is not one to read
                // the atoms (updateAtoms would take it for one, and free the structure). The molecule's steps may not
                // be whole any more, so they all go, and the diff with them if it was not kept
                console.error(`Molecule ${this.name}: the change could not be kept in the history, whose steps for it are dropped`, err);
                history.forget(this.uniqueId);
                if (!diff.isDeleted()) diff.delete();
            }
        } else {
            diff.delete();
        }
        this.structureRecordChanged(askWorker);
        return true;
    }

    /** What is read from the gemmi structure (sequences, ligands, cached atoms) is read again: its record changed */
    private structureRecordChanged(askWorker: boolean): void {
        this.cachedGemmiAtoms = null;
        this.cachedPrivateerValidation = null;
        this.cachedPrivateerCremerPopleParameters = null;
        this.parseSequences();
        void this.updateLigands(askWorker);
    }

    /**
     * Put the molecule's record back as it was before a change, from the diff that change left
     * (InstanceManager/StructureHistory.ts, which is what calls this: use `undo()` and `redo()`). An edit of the
     * gemmi structure on the main thread, as {@link editStructureRecord}: the {@link revision} is raised, the
     * worker is sent the record, those who listen for molecule changes are told once it has it.
     *
     * Not async, so that nothing changes the molecule between the choice of the diff and its use. Throws when the
     * structure is not the molecule's atoms (a worker command changed them, or is on its way), and when the diff
     * was not made from the record the structure holds; the structure is then as it was.
     * @param diff - Emptied by this; still to be deleted by the caller
     * @param restoresFile - Whether the record the diff puts back is the one the molecule's file was read with:
     * the molecule is then written as its file again
     * @returns The diff that undoes this, to be deleted by the caller, and whether the record it puts back is the
     * file's
     */
    applyStructureRecordDiff(
        diff: gemmi.StructureRecordDiff,
        restoresFile: boolean
    ): { diff: gemmi.StructureRecordDiff; restoresFile: boolean } {
        const queue = this.moorhenInstance?.workerCommand;
        if (!this.gemmiStructure || this.gemmiStructure.isDeleted()) {
            throw new Error(`Molecule ${this.name} has no structure to put a change back into`);
        }
        if (this.gemmiStructureStale || (queue && !queue.idle)) {
            throw new Error(`Molecule ${this.name}: its structure is not up to date with the worker's atoms`);
        }
        const wasFile = this.fileRevision === this.revision;
        const back = window.gemmiModule.apply_structure_record_diff(this.gemmiStructure, diff);
        this.structureRecordChanged(false);
        const revision = this.revisions.recordChange(this, "gemmi");
        if (restoresFile) this.fileRevision = revision;
        return { diff: back, restoresFile: wasFile };
    }

    /**
     * Give the worker the gemmi structure, when its copy is stale ({@link workerCopyStale}): queued as a worker
     * command, in the format the molecule was read in. Called before any worker command is queued
     * (MoorhenInstance); nothing else needs to call it.
     *
     * The whole structure, not its record alone: the worker orders the chains by the first line that names each,
     * which in a PDB file is a header line (SEQRES, DBREF, HELIX), so without the header the chains change
     * order; and the header panel still reads the worker's copy.
     * @returns Once the worker has the structure; logs if it could not read it
     */
    async sendGemmiStructureToWorker(): Promise<void> {
        if (!this.workerCopyStale) return;
        if (!this.gemmiStructure || this.gemmiStructure.isDeleted()) {
            console.warn(`Molecule ${this.name}: the edited structure is gone before the worker was given it`);
            this.revisions.markCurrent(this, "worker");
            return;
        }
        const revision = this.revision;
        // Refused already: not sent again until the structure changes
        if (this.workerRefusedRevision === revision) return;
        try {
            const text =
                this.coordsFormat === "mmcif"
                    ? window.gemmiModule.get_mmcif_string_from_gemmi_struct(this.gemmiStructure)
                    : window.gemmiModule.get_pdb_string_from_gemmi_struct(this.gemmiStructure);
            // Now, not on the reply: the command is queued ahead of whatever follows, so the worker's copy is at
            // this revision for every command queued from here on
            this.revisions.sentToWorker(this, revision);
            // The generic command: the typed one reports a change, and this is the worker catching up with one
            const status = await this.workerCommand.command<number>({
                command: "replace_molecule_by_model_from_string",
                commandArgs: [this.molNo, text],
                returnType: "status",
            });
            // Coot says nothing when it cannot read the structure, and keeps the atoms from before: the status tells
            throwIfModelNotReplaced(status);
            // Both copies have the edit: those who listen for molecule changes are told
            this.revisions.workerAnswered(this, revision);
            void this.refreshMissingDictionaries();
        } catch (err) {
            console.error(`Molecule ${this.name}: the worker could not read the edited structure`, err);
            // The worker still has the atoms from before the edit, and is not said to have these: its copy is at
            // the revision before, unless a command has changed its atoms since
            this.workerRefusedRevision = revision;
            if (this.revision === revision) this.revisions.markCurrent(this, "worker", revision - 1);
            this.revisions.workerAnswered(this, revision);
            this.store.dispatch(
                enqueueSnackbar({
                    message: `The change made to ${this.name} could not be given to Coot: its commands still run on the atoms from before`,
                    variant: "warning",
                })
            );
        }
    }

    private _symmetryRun: LatestRun | null = null;

    /**
     * Fetching the symmetry mates about the origin and drawing them, latest wins: redone on every view move
     * (MoleculesOriginListener), so a fetch still waiting when the view moves again is replaced by the newer one.
     */
    private get symmetryRun(): LatestRun {
        const key = `symmetry:${this.uniqueId}`;
        if (this._symmetryRun?.squashKey !== key) {
            this._symmetryRun = new LatestRun(key);
        }
        return this._symmetryRun;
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
     * Take the atoms of another file as a change of this molecule's, one step of its history: what a program that
     * refined or rebuilt the molecule outside Moorhen gives back (`files.update`). Only the file's record goes in
     * (models, links, cis peptides), as with {@link editStructureRecord}: the molecule keeps its metadata, and
     * residues matched by chain, number, insertion code and name keep their entity and subchain. Undo puts the atoms
     * back as they were before.
     *
     * Then redrawn. Rejects, leaving the molecule as it was, when the text has no residue (gemmi reads garbage as
     * an empty structure, which would empty the molecule).
     * @param coordData - PDB or mmCIF text; gemmi finds which from the content
     * @param label - How the step is named ("update from file" unless a tag is given) and what is said of it
     */
    async updateModelWithCoordData(coordData: string, label: StructureStepLabel = {}): Promise<void> {
        await this.editStructureRecord(
            () => {
                const incoming = readGemmiStructure(coordData, this.name);
                // Counted without copying the model (models.get would)
                const names = window.gemmiModule.structure_residue_names(incoming);
                const residueTypes = names.size();
                names.delete();
                if (residueTypes === 0) {
                    incoming.delete();
                    throw new Error(`Molecule ${this.name}: the coordinates given hold no residue, and are not taken`);
                }
                return incoming;
            },
            { tag: label.tag || "update from file", details: label.details }
        );
        await this.redraw();
    }

    /**
     * Replace the current molecule with the contents of another file, whole: its atoms in the worker, and the
     * structure and document that hold what the file says beside them
     * @param {string} coordData - The coord data for new model
     */
    async replaceModelWithCoordData(coordData: string): Promise<void> {
        // The file is exchanged whole, not its atoms alone: the structure and the document are read from the new
        // text, as at load, so that what the molecule writes is the new file and not the new atoms in the old one.
        // Before the worker is given the text: the backup that journaling the command can make is then written
        // from the new file already. The old ones are kept until the worker has accepted it.
        // Once the worker has nothing left to do: a command still on its way would change the atoms of the old
        // file after the new one is in place, and the revision the new file is at would not be the next one
        const queue = this.moorhenInstance?.workerCommand;
        while (queue && !queue.idle) await queue.whenIdle();
        const previous = {
            structure: this.gemmiStructure,
            document: this.gemmiDocument,
            coordsFormat: this.coordsFormat,
            fileRevision: this.fileRevision,
            gemmiRevision: this.revisions.revisionOf(this, "gemmi"),
        };
        this.gemmiStructure = null;
        this.gemmiDocument = null;
        try {
            this.gemmiDocument = readGemmiCifDocument(coordData);
        } catch (err) {
            // Not CIF: a PDB file
        }
        this.coordsFormat = this.gemmiDocument ? "mmcif" : "pdb";
        try {
            await this.updateGemmiStructure(coordData);
        } catch (err) {
            // As at load: Coot may read what gemmi cannot. The structure is then made from the worker's text
            console.warn(`Replacing ${this.name}: gemmi could not read the new coordinates`, err);
        }
        // An edit of the old structure the worker was not given yet is of no use to it now. Sent, not current: the
        // new file is what the worker is given for it, and there is nothing to tell of the edit by itself
        if (this.workerCopyStale) this.revisions.sentToWorker(this);
        // The revision the command raises the molecule to is the one of this file
        this.fileRevision = this.revision + 1;
        // The structure is the new file's from here on, and no revision of the molecule's atoms until the worker
        // has taken the text: whoever reads the atoms meanwhile (a backup made as the command is journalled)
        // reads them from the worker, and is not to conclude that nothing changed
        this.revisions.gemmiStructureExchanged(this);
        try {
            // Rejects with a CootCommandError if Coot cannot read it
            await this.workerCommand.replace_molecule_by_model_from_string(this.molNo, coordData);
        } catch (err) {
            // The molecule is as it was
            this.freeGemmiStructure();
            this.freeGemmiDocument();
            this.gemmiStructure = previous.structure;
            this.gemmiDocument = previous.document;
            this.coordsFormat = previous.coordsFormat;
            this.fileRevision = previous.fileRevision;
            this.cachedGemmiAtoms = null;
            if (this.gemmiStructure && !this.gemmiStructure.isDeleted()) {
                if (previous.gemmiRevision !== null) this.revisions.markCurrent(this, "gemmi", previous.gemmiRevision);
                this.parseSequences();
                void this.updateLigands();
            }
            throw err;
        }
        if (previous.structure && !previous.structure.isDeleted()) previous.structure.delete();
        if (previous.document && !previous.document.isDeleted()) previous.document.delete();
        // As at load: the structure was read from the text the worker has just taken, and is at the revision that
        // made. Said here, not found by reading the atoms back: they would be found to be the ones the structure
        // has, which is what a change that changed nothing looks like
        if (this.gemmiStructure && !this.gemmiStructure.isDeleted()) this.markGemmiStructureCurrent();
        await this.readDictionariesOfFileOrWarn();
        // What the worker says of the atoms, asked again now that it has the new ones: the structure asked as it
        // was read, which the worker answered for the old file
        void this.refreshMissingDictionaries();
        await this.checkHasGlycans();
        await this.redraw();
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
        this.symmetryOperators = [];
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
                        this.symmetryOperators.push("");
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
    async fetchSymmetryMatrix(options?: WorkerCommandOptions): Promise<void> {
        if (!this.symmetryOn) {
            this.symmetryMatrices = [];
            this.symmetryOperators = [];
        } else {
            const originState = this.store.getState().sceneSettings.origin;
            const selectionCentre: number[] = originState.map(coord => -coord);
            const mates = await this.workerCommand.get_symmetry_with_matrices(
                this.molNo,
                this.symmetryRadius,
                selectionCentre as [number, number, number],
                options
            );
            this.symmetryMatrices = mates.map(symm => symm.matrix);
            this.symmetryOperators = mates.map(symm => symmetryOperatorCode(symm) ?? "");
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
        this.store.dispatch(setRequestDrawScene(true));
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
        const draw = () => {
            this.representations.forEach(representation => representation.drawSymmetry());
            // The mates only change the buffers' matrices: ask for a frame, or they show at the next
            // redraw something else triggers (a mouse move), not as the radius slider moves
            this.store.dispatch(setRequestDrawScene(true));
        };
        if (fetchSymMatrix) {
            // A fetch squashed by a newer one stops here, and resolves once the newer one has drawn
            await this.symmetryRun.run(async options => {
                await this.fetchSymmetryMatrix(options);
                draw();
            });
        } else {
            draw();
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
        // A molecule the worker made has its first structure here, and with it the colour rules it starts with
        // (see defaultColourRules)
        if (this._defaultColourRules === null && this.molNo !== null && this.molNo >= 0) this.colourRulesChanged();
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
     * @param [options] - For a draw that a newer draw may squash (see LatestRun); none for every other use
     * @returns {Promise<string[]>} List of CIDs with the residues found within the radius of search
     */
    async getNeighborResiduesCids(selectionCid: string, maxDist: number, options?: WorkerCommandOptions): Promise<string[]> {
        let rawResult: string;
        try {
            rawResult = await this.workerCommand.get_neighbours_cid(this.molNo, selectionCid, maxDist, options);
        } catch (err) {
            // Squashed (options from a draw that a newer draw replaced): not "no neighbours", the draw stops
            if (!(err instanceof CootCommandError) || err instanceof CommandSquashedError) throw err;
            return [];
        }

        // Guard against a missing/empty backend response so callers get an empty
        // list to handle rather than a thrown "cannot read .split of undefined".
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
            !this._seqViewerData || this._seqViewerData.length === 0 || (this.molNo !== null && cachedMolNo !== this.molNo);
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
    async delete(popBackImol: boolean = false, doJournal: boolean = true): Promise<void> {
        this.crossLinksDisposed = true;
        if (this.crossLinksTimer) clearTimeout(this.crossLinksTimer);
        this.crossRepresentationLinkLayers.forEach(({ layer }) => layer.deleteBuffers());
        this.crossRepresentationLinkLayers.clear();
        this.hoverRepresentation?.deleteBuffers();
        this.unitCellRepresentation?.deleteBuffers();
        this.environmentRepresentation?.deleteBuffers();
        this.selectionRepresentation?.deleteBuffers();
        this.representations.forEach(representation => representation.discard());
        this.closeRecord();
        this.store.dispatch(setRequestDrawScene(true));
        if (popBackImol) {
            await this.workerCommand.pop_back({ journal: doJournal });
        } else {
            await this.workerCommand.close_molecule(this.molNo, { journal: doJournal });
        }
        this.revisions.unbind(this);
        this.freeGemmiStructure();
        this.freeGemmiDocument();
    }

    /**
     * Forget a molecule that Coot never read (e.g. a file that failed to load): its record, the
     * dictionaries recorded for it and its gemmi structure. Use delete() for a molecule Coot read.
     */
    forget(): void {
        this.closeRecord();
        this.revisions.unbind(this);
        this.freeGemmiStructure();
        this.freeGemmiDocument();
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
        // The steps of the history were made from this structure, and fit no other
        this.moorhenInstance?.structureHistory?.forget(this.uniqueId);
        if (this.gemmiStructure && !this.gemmiStructure.isDeleted()) {
            this.gemmiStructure.delete();
        }
        this.gemmiStructure = null;
    }

    /** Free the document the molecule was read from and drop the reference to it, as {@link freeGemmiStructure} */
    private freeGemmiDocument(): void {
        if (this.gemmiDocument && !this.gemmiDocument.isDeleted()) {
            this.gemmiDocument.delete();
        }
        this.gemmiDocument = null;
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
     * Copy molecule into a new instance. The copy is read from the file {@link writeStructureForSession} gives,
     * so it has what this molecule's file said beside the atoms, and is written with it in turn.
     * @returns {moorhen.Molecule} New molecule instance
     */
    async copyMolecule(doRedraw: boolean = true): Promise<moorhen.Molecule> {
        const state = this.store.getState();
        const useGemmi = state.generalStates.useGemmi;
        await this.workerCommand.set_use_gemmi(useGemmi);
        const { text: coordString, written } = await this.writeStructureForSession();
        const newMolecule = new MoorhenMolecule(this.moorhenInstance);
        newMolecule.name = `${this.name}-copy`;

        if (written) {
            // The copy's own structure and document, from the text the worker is given: as when a file is loaded
            try {
                await newMolecule.updateGemmiStructure(coordString);
                newMolecule.markGemmiStructureCurrent();
            } catch (err) {
                console.warn(`Copy of ${this.name}: its structure will be read from the worker`, err);
            }
        }
        const readResult = await this.workerCommand.read_coords_string(coordString, newMolecule.name);
        newMolecule.molNo = readResult.first;

        await this.transferMetaData(newMolecule);
        // The format of the text the copy was read from, not of the file this molecule was
        newMolecule.coordsFormat = readResult.second as moorhen.coorFormats;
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
        const fragmentMolNo = await this.workerCommand.copy_fragment_using_cid(this.molNo, cid);
        const newMolecule = new MoorhenMolecule(this.moorhenInstance);
        newMolecule.name = `${this.name} fragment`;
        newMolecule.molNo = fragmentMolNo;
        await this.transferMetaData(newMolecule);
        if (doRecentre) {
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
        const fragmentMolNo = await this.workerCommand.copy_fragment_for_refinement_using_cid(this.molNo, cid.join("||"));

        if (fragmentMolNo !== -1) {
            newMolecule.molNo = fragmentMolNo;
            // Coot keeps dictionaries per molecule, and the copy is a new one: it needs the ligand
            // dictionaries before its refinement is set up, or a ligand is refined with no restraints
            await this.transferLigandDicts(newMolecule);
            await this.workerCommand.init_refinement_of_molecule_as_fragment_based_on_reference(
                newMolecule.molNo,
                this.molNo,
                refinementMap.molNo
            );
            if (redraw) {
                const drawMissingLoops = this.store.getState().sceneSettings.drawMissingLoops;
                if (drawMissingLoops) {
                    await this.workerCommand.set_draw_missing_residue_loops(false);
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
            await this.workerCommand.set_draw_missing_residue_loops(true);
        }

        await this.workerCommand.clear_refinement(this.molNo);

        if (acceptTransform) {
            await this.workerCommand.replace_fragment(this.molNo, fragmentMolecule.molNo, cid, { journal: !refineAfterMerge });
            if (refineAfterMerge) {
                await this.refineResiduesUsingAtomCid(cid, "LITERAL", 4000, false);
            }
        }

        await this.unhideAll();
        await fragmentMolecule.delete(true);
    }

    /**
     * Load a new molecule from a file URL
     * @param {string} url - The url to the path with the data for the new molecule
     * @param {string} molName - The new molecule name
     * @param {object} [options] - Options passed to fetch API
     * @param {object} [loadOptions] - As for {@link loadToCootFromString}: `readDictionaries: false` leaves the
     * dictionaries the file carries unread
     * @returns {Promise<moorhen.Molecule>} The new molecule
     */
    async loadToCootFromURL(
        url: RequestInfo | URL,
        molName: string,
        options?: RequestInit,
        loadOptions: { readDictionaries?: boolean } = {}
    ): Promise<moorhen.Molecule> {
        console.log(url);
        const response = await fetch(url, options);
        try {
            if (response.ok) {
                const coordData = await response.text();
                return this.loadToCootFromString(coordData, molName, loadOptions);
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
                const converted = await this.workerCommand.mol_text_to_pdb(coordData, "UNL", 10, 100, true, false);
                const pdb = converted.first;
                const dict = converted.second;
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
     * The structure becomes one residue per molecule of its asymmetric unit, in chain A (a co-crystal:
     * one residue each, with a dictionary each; see SmallMoleculeCifToMMCif). Coot alone
     * cannot read the original: it fails, and the loader then tries the file as a monomer
     * dictionary, which fails with a gemmi binding error instead of a useful message.
     * @returns {Promise<string>} The mmCIF text
     */
    private async smallMoleculeCifToMMCif(coordData: string, name: string): Promise<string> {
        const converted = await this.workerCommand.SmallMoleculeCifToMMCif(coordData);
        const coordContent = converted.first;
        const dictContent = converted.second;
        //FIXME - I think I want specific molecule, but there is a circular dependency between mol and dicts
        // Read for every molecule, through readDictionary: recorded in the instance's list, so sessions save it
        await readDictionary(this, dictContent, null, name);
        return coordContent;
    }

    /**
     * Load a new molecule from a string: PDB, mmCIF, or a small-molecule CIF (made into mmCIF first)
     * @param {string} coordData - The molecule data
     * @param {string} name - The new molecule name
     * @param options.readDictionaries - false to leave the dictionaries the file carries unread
     * ({@link readDictionariesOfFile}): for a caller that restores the instance's dictionaries itself, as a
     * session does
     * @returns {Promise<moorhen.Molecule>} The new molecule
     */
    async loadToCootFromString(
        coordData: ArrayBuffer | string,
        name: string,
        options: { readDictionaries?: boolean } = {}
    ): Promise<moorhen.Molecule> {
        this.freeGemmiStructure();
        // Of a file read into this molecule before: the document is the one of the file read now
        this.freeGemmiDocument();

        if (MoorhenMolecule.isSmallMoleculeCif(coordData)) {
            coordData = await this.smallMoleculeCifToMMCif(coordData as string, name);
        }

        this.name = moleculeNameFromFileName(name);

        try {
            const state = this.store.getState();
            const useGemmi = state.generalStates.useGemmi;
            await this.workerCommand.set_use_gemmi(useGemmi);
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
            // Only a structure that was read: without one the molecule's structure is made from the worker's atoms
            // the first time it is needed (updateAtoms), where Coot could read what gemmi could not
            if (gemmiParseError === null) this.markGemmiStructureCurrent();
            this.fileRevision = this.revision;
            if (options.readDictionaries !== false) await this.readDictionariesOfFileOrWarn();
            const readResult = await this.workerCommand.read_coords_string(coordData as string, this.name);
            this.molNo = readResult.first;
            this.coordsFormat = readResult.second as moorhen.coorFormats;
            // Not a structure (e.g. a ligand dictionary): the caller checks molNo === -1 and tries
            // something else, so don't query Coot about a molecule that does not exist.
            if (this.molNo === -1) {
                return this;
            }
            await Promise.all([this.getNumberOfAtoms(), this.loadMissingMonomers(), this.checkHasGlycans()]);
            // The colour rules the molecule starts with can be read from here on (see defaultColourRules)
            this.colourRulesChanged();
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
     * Load the missing dictionary for a monomer: the one the instance already has for another
     * molecule if any (its list of loaded dictionaries, store `dictionaries`), else from the monomer
     * library, else from the EBI.
     * @param {string} newTlc - The monomer's code
     * @param {number} attachToMolecule - Molecule number for which the dicitonary will be associated
     */
    async loadMissingMonomer(newTlc: string, attachToMolecule: number): Promise<string> {
        const molecule =
            attachToMolecule === ALL_MOLECULES
                ? null
                : attachToMolecule === this.molNo
                  ? this
                  : this.store.getState().molecules.moleculeList.find(other => other.molNo === attachToMolecule);
        // The instance's own dictionaries first: one a user brought in for another molecule stands
        // over the library's of the same code, and may be the only one there is
        const loaded = findLoadedDictionary(this.store, newTlc, molecule?.uniqueId);
        const dictContent = loaded?.content ?? (await fetchMonomerDictionary(newTlc, this.monomerLibraryPath));

        if (dictContent) {
            // A molecule number not in the store (a host's addLigandOfType) is still that molecule's,
            // not every molecule's
            await readDictionary(
                this,
                dictContent,
                molecule ?? (attachToMolecule === ALL_MOLECULES ? null : { molNo: attachToMolecule }),
                loaded ? loaded.source : "monomer library"
            );
        }

        return dictContent;
    }

    /**
     * Attempt to load dictionaries for all missing monomers present in the molecule
     * @returns {Promise<moorhen.Molecule>} This molecule instance
     */
    async loadMissingMonomers(): Promise<void> {
        let missingTlcs: string[];
        try {
            missingTlcs = await this.workerCommand.get_residue_names_with_no_dictionary(this.molNo);
        } catch (err) {
            if (!(err instanceof CootCommandError)) throw err;
            missingTlcs = null;
        }

        if (missingTlcs !== null) {
            // Nothing missing: that is the record's answer, no need to ask again
            if (missingTlcs.length === 0) {
                this.refreshRecord([]);
                return;
            }
            try {
                const ligandDicts = await Promise.all(
                    missingTlcs.map(newTlc => {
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
     * Get a string with the PDB file contents of the molecule in its current state
     * @param {string} [format='pdb'] - File format will match the one of the original file unless specified here
     * @returns {string}  A string representation file contents
     */
    async getAtoms(format?: moorhen.coorFormats): Promise<string> {
        const state = this.store.getState();
        const useGemmi = state.generalStates.useGemmi;
        const asMmcif = (format || this.coordsFormat) === "mmcif";
        if (!asMmcif) {
            return this.workerCommand.molecule_to_PDB_string(this.molNo);
        }
        return useGemmi
            ? this.workerCommand.molecule_to_mmCIF_string_with_gemmi(this.molNo)
            : this.workerCommand.molecule_to_mmCIF_string(this.molNo);
    }

    /**
     * The molecule as an mmCIF file, in its current state: the one way Moorhen writes a structure
     * (.roadmaps/structure-record.md, Phase 2). Written from the gemmi structure and the document the molecule was
     * read from, so what the file said beside the atoms is still there:
     *  - a molecule whose atoms have not changed is written as it was read;
     *  - one whose atoms changed has the categories that follow from them brought up to date, the categories
     *    known to stay true whatever the atoms (entry, cell, experiment, sample...) as they were, no other
     *    (`stays_true_when_the_atoms_change` in wasm_src/gemmi-wrappers-helpers.h), and a row of `_software`
     *    saying Moorhen changed it, with Moorhen's version;
     *  - one that came from a PDB file is written by gemmi from what it read, remarks included.
     * Then the dictionaries of its residue types, from the instance's list of them (`dictionaries.loaded`: the
     * one read for this molecule, else the one read for every molecule), as further blocks.
     *
     * The gemmi structure is read from the worker first if the worker has the newer atoms.
     * @param options.dictionaries - false for the structure alone
     */
    async writeStructure(options: { dictionaries?: boolean } = {}): Promise<string> {
        if (this.gemmiStructureStale && typeof this.molNo === "number" && this.molNo >= 0) await this.updateAtoms();
        if (!this.gemmiStructure || this.gemmiStructure.isDeleted()) {
            throw new Error(`Molecule ${this.name} has no structure to write`);
        }
        const document = this.gemmiDocument && !this.gemmiDocument.isDeleted() ? this.gemmiDocument : null;
        const dictionaries = new window.gemmiModule.VectorString();
        try {
            if (options.dictionaries !== false) this.dictionariesToWrite().forEach(text => dictionaries.push_back(text));
            const changed = this.revision !== this.fileRevision;
            return window.gemmiModule.write_structure(this.gemmiStructure, document, changed, "Moorhen", moorhenVersion, dictionaries);
        } finally {
            dictionaries.delete();
        }
    }

    /**
     * This molecule and others as one file, without merging them in Moorhen: the molecules are left as they are, and
     * the merge is made in gemmi from their structures ({@link mergeGemmiStructures}), not in Coot.
     *
     * The file is this molecule (cell, space group, header) with the chains of the others, renamed where
     * their names are taken. As mmCIF it is written by gemmi from the merged structure, not from the document any
     * of them was read from, and the dictionaries of all their residue types follow; as PDB it is the atoms.
     * @param others - The molecules whose chains are added to this one's, in that order
     * @param format - "mmcif" or "pdb"
     * @param options.dictionaries - false for the structure alone (mmCIF)
     */
    async writeMergedWith(others: MoorhenMolecule[], format: "mmcif" | "pdb", options: { dictionaries?: boolean } = {}): Promise<string> {
        const molecules: MoorhenMolecule[] = [this, ...others];
        for (const molecule of molecules) {
            if (molecule.gemmiStructureStale && typeof molecule.molNo === "number" && molecule.molNo >= 0) await molecule.updateAtoms();
            if (!molecule.gemmiStructure || molecule.gemmiStructure.isDeleted()) {
                throw new Error(`Molecule ${molecule.name} has no structure to write`);
            }
        }
        const merged = mergeGemmiStructures(molecules.map(molecule => molecule.gemmiStructure));
        const dictionaries = new window.gemmiModule.VectorString();
        try {
            if (format === "pdb") return window.gemmiModule.get_pdb_string_from_gemmi_struct(merged);
            if (options.dictionaries !== false) {
                // The writer takes the first of each type: this molecule's own come first
                const texts = new Set(molecules.flatMap(molecule => molecule.dictionariesToWrite()));
                texts.forEach(text => dictionaries.push_back(text));
            }
            return window.gemmiModule.write_structure(merged, null, true, "Moorhen", moorhenVersion, dictionaries);
        } finally {
            dictionaries.delete();
            merged.delete();
        }
    }

    /**
     * The molecule as text for what Moorhen itself reads back: a session, a backup, a copy. The file
     * {@link writeStructure} gives, so that the molecule read back has what the file said beside the atoms, without
     * the dictionaries of the instance's list: a session saves that list, with which molecule each dictionary was
     * read for (which a file cannot say), and a copy is given its dictionaries.
     *
     * A molecule gemmi has no structure of (or cannot write) is given as the worker writes it, as before, so that
     * a backup never fails on one molecule.
     * @returns The text, its format, and whether the writer wrote it
     */
    async writeStructureForSession(): Promise<{ text: string; format: MoorhenMolecule["coordsFormat"]; written: boolean }> {
        try {
            return { text: await this.writeStructure({ dictionaries: false }), format: "mmcif", written: true };
        } catch (err) {
            console.warn(`Molecule ${this.name} is saved as the worker writes it, without what its file said beside the atoms`, err);
            return { text: await this.getAtoms(), format: this.coordsFormat, written: false };
        }
    }

    /**
     * A coordinate file that carries the dictionaries of its ligands, as {@link writeStructure} writes them (the
     * blocks after the structure): read for every molecule and recorded in the instance's list, before the
     * worker reads the coordinates, so that the ligands are restrained from the start. Not read again when the
     * list has the same text already (a thousand poses saved with the one dictionary). Called by what loads a
     * molecule, after {@link updateGemmiStructure}.
     */
    async readDictionariesOfFile(): Promise<void> {
        if (!this.gemmiDocument || this.gemmiDocument.isDeleted()) return;
        const dictionaries = window.gemmiModule.document_dictionaries(this.gemmiDocument);
        if (dictionaries && !isReadForEveryMolecule(this.store, dictionaries)) await readDictionary(this, dictionaries, null, this.name);
    }

    /**
     * {@link readDictionariesOfFile} for a load: a dictionary that cannot be read is no reason not to read the
     * coordinates. The ligand is then looked for like any other without a dictionary.
     */
    private async readDictionariesOfFileOrWarn(): Promise<void> {
        try {
            await this.readDictionariesOfFile();
        } catch (err) {
            console.warn(`The dictionaries in the file of ${this.name} could not be read: its coordinates are read without them`, err);
        }
    }

    /**
     * The dictionaries a file of this molecule carries: those of the instance's list for the residue types it
     * has, the ones read for this molecule before the ones read for every molecule (the writer takes the first
     * of each type).
     */
    private dictionariesToWrite(): string[] {
        flushDictionaryRecords(this.store);
        const loaded: LoadedDictionary[] = Object.values(this.store.getState().dictionaries?.loaded ?? {});
        const names = window.gemmiModule.structure_residue_names(this.gemmiStructure);
        const types = new Set<string>();
        for (let i = 0; i < names.size(); i++) types.add(names.get(i));
        names.delete();
        const mine = loaded.filter(dictionary => dictionary.moleculeUid === this.uniqueId);
        const everyones = loaded.filter(dictionary => dictionary.moleculeUid === null);
        const chosen = [...mine, ...everyones].filter(dictionary => types.has(dictionary.compId));
        const texts = chosen.map(dictionary => dictionary.content);
        // The list of a dictionary file (data_comp_list: the group of each compound) is kept with the first
        // compound of the file only: for one chosen without its list, the texts that have one are passed too,
        // and the writer takes the rows it needs from them
        if (chosen.some(dictionary => !dictionary.content.includes("data_comp_list"))) {
            for (const dictionary of [...mine, ...everyones]) {
                if (!chosen.includes(dictionary) && dictionary.content.includes("data_comp_list")) texts.push(dictionary.content);
            }
        }
        return texts;
    }

    /**
     * Download the molecule in its current state, as an mmCIF file with its dictionaries ({@link writeStructure}),
     * named `.mmcif`: the file is mmCIF (the PDBx/mmCIF dictionary), of which CIF is only the syntax
     * @param format - "pdb" for a PDB file of the atoms instead, as the worker writes it: without what the
     * file said beside the atoms, and without dictionaries
     * @param fileName - The name of the file, without extension; the molecule's name if omitted
     */
    async downloadAtoms(format?: moorhen.coorFormats, fileName?: string) {
        if (format === "pdb") {
            doDownload([await this.getAtoms("pdb")], `${fileName ?? this.name}.pdb`);
            return;
        }
        doDownload([await this.writeStructure()], `${fileName ?? this.name}.mmcif`);
    }

    /**
     * Check if the current molecule has glycans
     * @returns {Promise<boolean>} - True if the current molecule has glycans
     */
    async checkHasGlycans(): Promise<boolean> {
        this.cachedPrivateerValidation = null;
        this.hasGlycans = await this.workerCommand.model_has_glycans(this.molNo);
        return this.hasGlycans;
    }

    /**
     * Get the diameter of this molecule
     * @returns {number} The molecule diameter
     */
    async getMoleculeDiameter(): Promise<number> {
        this.moleculeDiameter = await this.workerCommand.get_molecule_diameter(this.molNo);
        return this.moleculeDiameter;
    }

    /**
     * Bring the gemmi structure up to date with the worker's atoms. The structure is kept: the atoms the worker
     * returns replace its record (models, links, cis peptides) and nothing else, so what the file said beside
     * its atoms stays, and residues that are still there keep their entity, subchain and `label_seq_id`
     * (.roadmaps/structure-record.md). A molecule with no structure yet (one the worker made) gets one from the
     * worker's text.
     */
    async updateAtoms() {
        // What the atoms fetched below are at least as new as: a command that changes them while this waits for the
        // worker raises the revision past it, and the molecule stays out of date
        const revision = this.revision;
        const structure = this.gemmiStructure;
        // The structure is the copy with the newer atoms: the worker gets them first
        if (this.workerCopyStale) void this.sendGemmiStructureToWorker();
        // The diameter used to be fetched here too, on every atom update. It fed only the initial
        // zoom, which now measures the atoms directly, so this is one fewer round trip to the
        // worker after every modification.
        const [_hasGlycans, coordString] = await Promise.all([this.checkHasGlycans(), this.getAtoms()]);
        // The structure was changed on the main thread while this waited (editStructureRecord, a file read): it
        // is the newer copy, and the atoms fetched are from before it
        if (this.revision !== revision && !this.gemmiStructureStale) return;
        // The structure was exchanged for another while this waited (a file read in place of the molecule's,
        // replaceModelWithCoordData): the atoms fetched are the old file's, and not to be put into the new one
        if (this.gemmiStructure !== structure) return;
        const kept = Boolean(this.gemmiStructure) && !this.gemmiStructure.isDeleted();
        // Whether the worker's atoms are other than the ones the structure had
        let changed = true;
        try {
            if (kept) {
                const incoming = readGemmiStructure(coordString, this.name);
                try {
                    changed = this.putStructureRecord(incoming, true);
                } finally {
                    incoming.delete();
                }
            } else {
                // Awaited: updateGemmiStructure is async, so without it an error from gemmi escaped
                // this catch as an unhandled rejection instead of the warning and toast below.
                await this.updateGemmiStructure(coordString);
            }
        } catch (err) {
            // The text Coot handed back is the useful thing to see when this happens.
            console.warn("Coordinates gemmi could not parse:", coordString);
            // A molecule whose atoms have all been deleted fails here too: Coot's gemmi-based
            // mmCIF writer gives an empty molecule a file gemmi will not read back. That is not
            // news to the user, so the toast is only for a molecule that still has atoms. The
            // count is fetched only on this path, so a normal update costs nothing extra.
            if ((await this.getNumberOfAtoms()) > 0) {
                this.warnGemmiParseFailure(err);
                // The structure does not have these atoms: none is better than one that would be written,
                // edited or read as if it had them. The next change reads it again from the worker's text
                this.freeGemmiStructure();
                this.cachedGemmiAtoms = null;
            } else {
                console.warn("Issue parsing coordinates into Gemmi structure (molecule has no atoms)", err);
                // The kept structure has no atoms either then; its metadata stays
                if (kept && !this.gemmiStructure.isDeleted()) {
                    const empty = this.gemmiStructure.empty_copy();
                    try {
                        this.putStructureRecord(empty, true);
                    } finally {
                        empty.delete();
                    }
                }
            }
        }
        if (changed) {
            this.revisions.markCurrent(this, "gemmi", revision);
        } else {
            // What was recorded since the structure was last read changed nothing: a command that failed or had
            // nothing to do, an edit and its undo. The file the structure was read from is still what it holds,
            // and nobody is told of a change
            if (this.fileRevision === this.revisions.revisionOf(this, "gemmi")) this.fileRevision = revision;
            this.revisions.sameAtoms(this, revision);
        }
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
        if (this.gemmiStructureStale) {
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
        if (this.gemmiStructureStale) {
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
        if (this.gemmiStructureStale) {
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
            this.moleculeDiameter = moleculeDiameter(selectionAtoms, [-selectionCentre[0], -selectionCentre[1], -selectionCentre[2]]);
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

    /**
     * The molecule's colour rules: those of every representation that has none of its own. Setting them tells the
     * listeners (see subscribeToColourRules); what changes them in place - a rule added to the list, a rule given
     * another colour - calls colourRulesChanged.
     *
     * A molecule starts with one rule that gives each of its chains the colour Coot gives it
     * (defaultChainColourRules in chainColours.ts). It is made the first time the rules are read, from the
     * chains the molecule then has; set to null, the rules are made again the next time. Null only while the
     * chains cannot be known: a molecule not read yet, or one the worker made whose atoms have not been fetched
     * (updateAtoms).
     */
    get defaultColourRules(): moorhen.ColourRule[] | null {
        if (this._defaultColourRules === null && this.molNo !== null && this.molNo >= 0 && this.gemmiStructure) {
            this._defaultColourRules = defaultChainColourRules(this, this.firstModelChainNames());
        }
        return this._defaultColourRules;
    }

    set defaultColourRules(colourRules: moorhen.ColourRule[] | null) {
        this._defaultColourRules = colourRules;
        this.colourRulesChanged();
    }

    /**
     * Be told when the molecule's colour rules change: the list, or the selection or colour of one of its rules.
     * For what shows the molecule's colours without drawing it, e.g. the sequence viewer. The listener is not told
     * what changed: it reads defaultColourRules. Several changes may come in a row (a list of rules is added one
     * at a time), so a listener with work to do should put it off to the end of them.
     * @param listener - Called on each change
     * @returns A function that unsubscribes the listener
     */
    subscribeToColourRules(listener: () => void): () => void {
        this.colourRulesListeners.add(listener);
        return () => {
            this.colourRulesListeners.delete(listener);
        };
    }

    /**
     * Tell the listeners (see subscribeToColourRules) that the molecule's colour rules have changed. Setting
     * defaultColourRules and the setters of a rule of this molecule (ColourRule.setColor, setCid,
     * setMultiColourData) call it; to call after changing the list, or a rule's fields, in place.
     */
    colourRulesChanged(): void {
        // A copy: a listener may unsubscribe as it is called. And what one throws must not stop the others,
        // nor the change that is telling them.
        for (const listener of [...this.colourRulesListeners]) {
            try {
                listener();
            } catch (err) {
                console.error(`A colour-rules listener failed for molecule ${this.uniqueId}`, err);
            }
        }
    }

    /** The names of the chains of the molecule's first model, each as often as the structure has it. */
    private firstModelChainNames(): string[] {
        const result: string[] = [];
        const models = this.gemmiStructure.models;
        if (models.size() > 0) {
            const model = models.get(0);
            const chains = model.chains;
            const chainsSize = chains.size();
            for (let chainIndex = 0; chainIndex < chainsSize; chainIndex++) {
                const chain = chains.get(chainIndex);
                result.push(chain.name);
                chain.delete();
            }
            chains.delete();
            model.delete();
        }
        models.delete();
        return result;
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
        this.colourRulesChanged();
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
     * @param surface - Surfaces: `chainsSeparate`, each chain's smooth surface from its own atoms;
     * `excludeBondedLigands` / `excludeFreeLigands`, leave out the ligands covalently bound to the
     * polymer (default false) / the rest (default true) (LigandBonding).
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
        wormOptions?: Partial<wormOptions>,
        surface: { chainsSeparate?: boolean; excludeBondedLigands?: boolean; excludeFreeLigands?: boolean } = {}
    ) {
        // The rules a molecule starts with are for its chains: its structure is needed for them
        if (!this.defaultColourRules && this.gemmiStructureStale) {
            await this.updateAtoms();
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
        representation.surfaceChainsSeparate = !!surface.chainsSeparate;
        representation.surfaceExcludeBondedLigands = !!surface.excludeBondedLigands;
        representation.surfaceExcludeFreeLigands = surface.excludeFreeLigands ?? true;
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
            this.markResidueSelection(null);
        } else if (style === "NEFRestraints") {
            this.NEFRestraintRepresentation?.deleteBuffers();
        } else {
            this.representations.forEach(representation => (representation.style === style ? representation.discard() : null));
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
    /**
     * The molecule's links, as its gemmi structure holds them (struct_conn / LINK records): what Coot builds its own from
     * when it reads a file. Empty while there is no structure. Read afresh each time: a few hundred at most.
     */
    connectionLinks(): ConnectionLink[] {
        try {
            const structure = this.gemmiStructure;
            if (!structure || structure.isDeleted()) return [];
            return readConnections(structure);
        } catch (err) {
            console.warn("Reading the molecule's links failed", err);
            return [];
        }
    }

    async updateCrossRepresentationLinks(): Promise<void> {
        if (this.crossLinksDisposed) return;
        if (this.gemmiStructureStale) await this.updateAtoms();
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
                        const mesh = await this.workerCommand.get_bonds_mesh_for_selection_instanced(
                            this.molNo,
                            cid,
                            bondArgs,
                            "instanced_mesh_bonds_only"
                        );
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
        // discard, not deleteBuffers: a draw of it still running must not put its mesh on screen afterwards
        this.representations.forEach(representation => (representation.uniqueId === representationId ? representation.discard() : null));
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
            this.markResidueSelection(selectionString);
            this.selectionRepresentation.cid = selectionString;
            await this.selectionRepresentation.redraw();
        }
    }

    /**
     * Record the residue selection (null: none) and mark it on the representations that outline it themselves
     * (Moorhen's own bonds), asking for the scene to be drawn again if any did.
     */
    markResidueSelection(cid: string | null): void {
        this.residueSelectionCid = cid;
        const marked = (this.representations ?? []).map(representation => representation.markSelectedResidues?.(cid) ?? false);
        if (marked.some(Boolean)) this.store.dispatch(setRequestDrawScene(true));
    }

    /**
     * The residues (residueKeyOf) the residue selection is shown on by the representations themselves rather than drawn
     * with balls: own bonds' (outlined), ribbons' and surfaces' (filled and outlined)
     */
    residuesOutlinedBySelection(): Set<string> {
        return new Set((this.representations ?? []).flatMap(representation => representation.residuesShowingSelection?.() ?? []));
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
        if (this.gemmiStructureStale) {
            try {
                await this.updateAtoms();
            } catch (err) {
                console.log(err);
                return;
            }
        }

        for (const representation of this.representations) {
            if (representation.visible) {
                // One representation Coot fails to draw (its command throws a CootCommandError) must not stop the others
                try {
                    await this.redrawRepresentation(representation.uniqueId);
                } catch (err) {
                    console.error(`Could not draw representation ${representation.style} (${representation.cid}) of ${this.name}`, err);
                }
            } else {
                representation.deleteBuffers();
            }
        }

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
        await this.workerCommand.new_positions_for_residue_atoms(this.molNo, movedResidues);
        this.displayObjectsTransformation.origin = [0, 0, 0];
        this.displayObjectsTransformation.quat = null;
        this.displayObjectsTransformation.centre = [0, 0, 0];
        await this.redraw();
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
            await this.workerCommand.merge_molecules(this.molNo, `${otherMolecules.map(molecule => molecule.molNo).join(":")}`);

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
            this.colourNewChains(newChains);

            if (doRedraw) {
                await this.redraw();
            }
        } catch (err) {
            console.log(err);
        }
    }

    /**
     * Add a ligand of a given type to this molecule isntance
     * @param {string} resType - Three letter code for the ligand of interest
     * @param {number} [fromMolNo=-999999] - Indicate the molecule number to which the ligand dictionary was associated (use -999999 for "any")
     * @param {number[]} [position] - Where to put it, in world coordinates. The centre of the view if not given.
     */
    async addLigandOfType(resType: string, fromMolNo: number = -999999, position?: readonly [number, number, number]): Promise<void> {
        const origin = this.store.getState().sceneSettings.origin;
        // The scene origin is the view centre negated
        const [x, y, z] = position ?? [-origin[0], -origin[1], -origin[2]];
        /** The new monomer's molecule number, -1 if Coot has no dictionary for it, null if the command failed */
        const getMonomer = async (): Promise<number | null> => {
            try {
                return await this.workerCommand.get_monomer_and_position_at(
                    resType.toUpperCase(),
                    fromMolNo,
                    x,
                    y,
                    z
                );
            } catch (err) {
                if (!(err instanceof CootCommandError)) throw err;
                return null;
            }
        };

        let monomerMolNo = await getMonomer();

        if (monomerMolNo === -1) {
            await this.loadMissingMonomer(resType.toUpperCase(), fromMolNo);
            monomerMolNo = await getMonomer();
        }
        if (monomerMolNo !== null && monomerMolNo !== -1) {
            if (["HOH", "WAT", "H2O"].includes(resType.toUpperCase())) {
                // The dictionary monomer for water has its two hydrogens. Add hydrogens never
                // puts hydrogens on waters, so a water placed by hand should be the oxygen alone.
                await this.workerCommand.delete_hydrogen_atoms(monomerMolNo);
                // Coot centred the monomer with its hydrogens, which leaves the oxygen 0.4 Å from
                // the place asked for: the oxygen is the water, and goes there.
                await this.workerCommand.move_molecule_to_new_centre(monomerMolNo, x, y, z);
            }
            const newMolecule = new MoorhenMolecule(this.moorhenInstance);
            newMolecule.molNo = monomerMolNo;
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
        // Not a change of the atoms, which is told by itself (MoleculeRevisions.onChangeResolved): what is drawn
        // of the molecule's ligands depends on its dictionaries too
        this.moorhenInstance.triggerMoleculeChanged(this.uniqueId);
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
     * Undo the last change made to this molecule's atoms, whatever made it, and redraw the molecule. Does nothing
     * when there is none to undo. From the instance's history (`instance.structureHistory`), which also undoes
     * the changes of all the molecules in the order they were made.
     */
    async undo(): Promise<void> {
        if (await this.moorhenInstance.structureHistory.undo(this.uniqueId)) await this.redraw();
    }

    /**
     * Redo the last change undone on this molecule, and redraw it. Does nothing when there is none to redo.
     */
    async redo(): Promise<void> {
        if (await this.moorhenInstance.structureHistory.redo(this.uniqueId)) await this.redraw();
    }

    /**
     * Update the ligand dictionaries for this molecule instance
     * @param askWorker - Also ask the worker which residue types have no dictionary (default). False when the
     * worker does not have these atoms yet: it is asked once it does (sendGemmiStructureToWorker).
     */
    async updateLigands(askWorker: boolean = true): Promise<void> {
        this.cachedLigandSVGs = null;
        const ligandList: LigandInfo[] = [];
        const ligandInfoVec = window.gemmiModule.get_ligand_info_for_structure(this.gemmiStructure);
        const ligandInfoVecSize = ligandInfoVec.size();
        for (let i = 0; i < ligandInfoVecSize; i++) {
            const ligandInfo = ligandInfoVec.get(i);
            ligandList.push({ ...ligandInfo });
        }
        ligandInfoVec.delete();

        const bondingVec = window.gemmiModule.get_ligand_bonding_for_structure(this.gemmiStructure);
        const bonding: LigandBonding[] = [];
        for (let i = 0; i < bondingVec.size(); i++) bonding.push({ ...bondingVec.get(i) });
        bondingVec.delete();
        const covalent = new Map(bonding.map(ligand => [ligand.cid, ligand.covalent]));
        for (const ligand of ligandList) ligand.covalent = covalent.get(ligand.cid) ?? false;

        this.ligands = ligandList;
        this.ligandBonding = bonding;
        this.checkIsLigand();
        this.refreshRecord();
        if (askWorker) void this.refreshMissingDictionaries();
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
            ligands: (this.ligands ?? []).map(({ resName, chainName, resNum, modelName, cid }) => ({
                resName,
                chainName,
                resNum,
                modelName,
                cid,
            })),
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
            missing = (await this.moorhenInstance?.workerCommand?.get_residue_names_with_no_dictionary(this.molNo)) ?? [];
        } catch {
            // Not known: the record keeps what it had
            return;
        }
        this.refreshRecord([...missing].sort());
    }

    /**
     * Whether the residue `cid` (/model/chain/seqid(NAME), or /model/chain/seqid) is a ligand covalently
     * bound to the polymer (LigandBonding); false for a ligand that is not, undefined for a residue
     * that is no ligand (polymer, water) or not there.
     */
    isCovalentlyBound(cid: string): boolean | undefined {
        const key = cid.replace(/\/\*$/, "");
        const found = (this.ligandBonding ?? []).find(ligand => ligand.cid === key || ligand.cid.replace(/\(.*\)$/, "") === key);
        return found?.covalent;
    }

    /**
     * Get atom information for a given CID selection
     * @param {string} cid - The CID selection
     * @param {boolean} omitExcludedCids - Leave out the hidden atoms (excludedSelections)
     * @param {string[]} excludedCids - With omitExcludedCids, the selections to leave out in place of excludedSelections
     *   (a residue environment's background leaves out its focus residues instead)
     * @returns {Promise<moorhen.AtomInfo[]>} JS objects containing atom information
     */
    async gemmiAtomsForCid(cid: string, omitExcludedCids: boolean = false, excludedCids?: string[]): Promise<moorhen.AtomInfo[]> {
        if (this.gemmiStructureStale || !this.gemmiStructure || this.gemmiStructure.isDeleted()) {
            await this.updateAtoms();
        }

        // Every way of writing the whole molecule (WHOLE_MOLECULE_CIDS: a representation's default selection, and the
        // one the representation builder makes) shares the whole-molecule cache - unless atoms are to be left out, when
        // what is read is not the whole molecule and must neither come from the cache nor go into it. Without the
        // cache, every redraw of a whole-molecule representation read every atom out of gemmi again: about 140 ms a
        // redraw for a ribosome (1ibm), most of the time a slider drag took.
        const excluded = omitExcludedCids ? (excludedCids ?? this.excludedSelections).filter(selection => selection) : [];
        const wholeMolecule = (cid === "/*/*/*/*" || cid === "//" || WHOLE_MOLECULE_CIDS.has(cid)) && excluded.length === 0;

        if (this.cachedGemmiAtoms && wholeMolecule) {
            return this.cachedGemmiAtoms;
        }

        const result: moorhen.AtomInfo[] = [];
        const atomInfoVec = window.gemmiModule.get_atom_info_for_selection(
            this.gemmiStructure,
            cid,
            excluded.join("||")
        );
        const atomInfoVecSize = atomInfoVec.size();
        // Each atom comes over as an object, a few microseconds each: on a large structure, about a
        // tenth of a second - so the browser gets a turn every 10 ms (timeSlicing.ts). The vector
        // is a copy, independent of the structure, so it stays valid across the turns.
        let slice = performance.now();
        for (let i = 0; i < atomInfoVecSize; i++) {
            if ((i & 1023) === 1023 && performance.now() - slice > 10) {
                await yieldToBrowser();
                slice = performance.now();
            }
            const atomInfo = atomInfoVec.get(i);
            result.push(atomInfo);
        }
        atomInfoVec.delete();

        if (wholeMolecule) {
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
        return hasVisibleBuffers && isVisible;
    }

    /**
     * Give a colour (a random one) to chains this molecule has just got. They go in the molecule's chain colours
     * rule if its default rules have one - where a chain the rule already has keeps its colour - and otherwise
     * (or if a chain's name cannot be in such a rule) each has a rule of its own.
     * @param {string[]} chainNames - The new chains
     */
    private colourNewChains(chainNames: string[]) {
        const chainsRule = this.defaultColourRules.find(rule => rule.propertyType === "chains");
        const added: { chain: string; colour: string }[] = [];
        for (const chainName of chainNames) {
            const colour = getRandomMoleculeColour();
            if (chainsRule && isChainNameSelectable(chainName)) {
                added.push({ chain: chainName, colour });
            } else {
                this.addColourRule("chain", `//${chainName}`, colour);
            }
        }
        if (added.length > 0) {
            chainsRule.setMultiColourData(withChainColours(chainsRule.multiColourData, added));
        }
    }

    /**
     * Hide representations for a given CID selection
     * @param {string} cid - The CID selection
     * @param {boolean} [redraw=true] - Indicates if the molecule should be redrawn
     */
    async hideCid(cid: string, redraw: boolean = true): Promise<void> {
        if (cid.includes("||")) {
            await Promise.all(cid.split("||").map(i => this.workerCommand.add_to_non_drawn_bonds(this.molNo, i)));
        } else {
            await this.workerCommand.add_to_non_drawn_bonds(this.molNo, cid);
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
        await this.workerCommand.clear_non_drawn_bonds(this.molNo);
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
        await this.workerCommand.rigid_body_fit(this.molNo, cidsString, mapNo);

        if (redraw) {
            await this.redraw();
        }
    }

    /**
     * Generate self restraints
     * @param {string} [cid="//"] The CID for local restraints
     * @param {number} [maxRadius=4.2] The maximum radius for the restraints
     */
    async generateSelfRestraints(cid: string = "//", maxRadius: number = 4.2): Promise<void> {
        await this.workerCommand.generate_local_self_restraints(this.molNo, maxRadius, cid);
        this.restraints.push({ maxRadius, cid });
    }

    /**
     * Clear all additional restraints
     */
    clearExtraRestraints(): Promise<void> {
        this.restraints = [];
        return this.workerCommand.clear_extra_restraints(this.molNo);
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
        const residues = await this.workerCommand.residues_with_missing_atoms(this.molNo);
        return (residues ?? []).some(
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
            return this.workerCommand.auto_fit_rotamer(this.molNo, chainId, resNo, insCode, "", map.molNo);
        }

        // The flanking residues give the fit its backrub neighbours
        const residue = `${resNo - 1}-${resNo + 1}`;
        const fragmentCid = restrictCidToAltConf(`//${chainId}/${residue}`, altConf);
        const fragmentMolNo = await this.workerCommand.copy_fragment_using_cid(this.molNo, fragmentCid, { journal: false });
        if (fragmentMolNo === -1) {
            return 0;
        }

        try {
            const fitStatus = await this.workerCommand.auto_fit_rotamer(fragmentMolNo, chainId, resNo, insCode, altConf, map.molNo, {
                journal: false,
            });
            if (fitStatus !== 1) {
                return 0;
            }
            await this.workerCommand.replace_fragment(this.molNo, fragmentMolNo, fragmentCid);
            return 1;
        } finally {
            await this.workerCommand.close_molecule(fragmentMolNo, { journal: false });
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
                await this.workerCommand.refine(fragment.molNo, ncyc);
                await this.mergeFragmentFromRefinement(fragmentCid, fragment, true, false);
            }
        } else {
            await this.workerCommand.refine_residues_using_atom_cid(this.molNo, cid, mode, ncyc);
        }

        if (redraw) {
            await this.redraw();
        }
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
        await this.workerCommand.refine_residue_range(this.molNo, chainId, start, stop, ncyc);

        if (redraw) {
            await this.redraw();
        }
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
    }

    /**
     * Refine a molecule with animation effect
     * @param {number} n_cyc - The total number of refinement cycles for each iteration
     * @param {number} n_iteration - The number of iterations
     * @param {number} [final_n_cyc=100] - Number of refinement cycles in the last iteration
     */
    async animateRefine(n_cyc: number, n_iteration: number, final_n_cyc: number = 100) {
        for (let i = 0; i <= n_iteration; i++) {
            const result = await this.workerCommand.refine(this.molNo, i !== n_iteration ? n_cyc : final_n_cyc);

            if (result.status !== -2) {
                return;
            }

            if (i !== n_iteration) {
                await this.drawWithStyleFromMesh("CBs", [result.mesh]);
            }
        }
        await this.fetchIfDirtyAndDraw("CBs");
    }

    /**
     * Delete residues in a given CID
     * @param {string} cid - The CID to delete
     * @param {boolean} [redraw=true] - Indicates if the molecule should be redrawn
     * @returns {object} - A pair where first is the return status and second is the atom count of the molecule after deletion
     */
    async deleteCid(cid: string, redraw: boolean = true): Promise<libcootApi.PairType<number, number>> {
        const result = await this.workerCommand.delete_using_cid(this.molNo, cid, "LITERAL");

        if (redraw) {
            await this.redraw();
        }

        return result;
    }

    /**
     * Use SSM to superpose this molecule (as the moving structure) with another molecule isntance
     * @param {string} movChainId - Chain ID for the moving structure
     * @param {string} refMolNo - Molecule number for the reference structure
     * @param {string} refChainId - Chain ID for the reference structure
     * @param {boolean} [redraw=true] - Indicates if the molecule should be redrawn
     */
    async SSMSuperpose(movChainId: string, refMolNo: number, refChainId: string, redraw: boolean = true): Promise<void> {
        // Rejects with a CootCommandError if the superposition fails, so that the caller can
        // report it rather than redraw a molecule that has not moved.
        await this.workerCommand.SSM_superpose(refMolNo, refChainId, this.molNo, movChainId);

        if (redraw) {
            await this.redraw();
            await this.centreOn("/*/*/*/*", true);
        }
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
        await this.workerCommand.clear_lsq_matches();

        await Promise.all(
            residueMatches.map(item => {
                return this.workerCommand.add_lsq_superpose_match(
                    item.refChainId,
                    item.refResidueRange[0],
                    item.refResidueRange[1],
                    item.movChainId,
                    item.movResidueRange[0],
                    item.movResidueRange[1],
                    matchType
                );
            })
        );

        await this.workerCommand.lsq_superpose(refMolNo, this.molNo);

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
        const eigen_orientation_search_mode = 2;

        let fits: { imol: number; info: libcootApi.fitLigandInfo | null }[] | null = null;
        try {
            if (fitRightHere) {
                const imols = await this.workerCommand.fit_ligand_right_here(
                    this.molNo,
                    mapMolNo,
                    ligandMolNo,
                    -originState[0],
                    -originState[1],
                    -originState[2],
                    1,
                    useConformers,
                    conformerCount,
                    eigen_orientation_search_mode
                );
                fits = imols.map(imol => ({ imol, info: null }));
            } else {
                const infos = await this.workerCommand.fit_ligand(
                    this.molNo,
                    mapMolNo,
                    ligandMolNo,
                    1,
                    useConformers,
                    conformerCount,
                    eigen_orientation_search_mode
                );
                // Coot lists the poses cluster by cluster, biggest blob of density first, and sorts by
                // correlation only within a cluster: the best pose of the biggest blob need not be the
                // best fit. Best correlation first across all of them, so that #1 is the best fit.
                fits = [...infos].sort((a, b) => b.fitting_score - a.fitting_score).map(info => ({ imol: info.imol, info }));
            }
        } catch (err) {
            if (!(err instanceof CootCommandError)) throw err;
        }

        if (fits !== null) {
            const ligandMolecule: moorhen.Molecule = this.store
                .getState()
                .molecules.moleculeList.find((molecule: moorhen.Molecule) => molecule.molNo === ligandMolNo);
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

                    const residueKey = `${chain.name}/${residue.seqid.str()}`;

                    const atoms = residue.atoms;

                    for (let atomIndex = 0; atomIndex < atoms.size(); atomIndex++) {
                        const atom = atoms.get(atomIndex);

                        if (atom.name.trim() === "CA") {
                            if (!residueMap.has(residueKey)) {
                                residueMap.set(residueKey, {
                                    cid: residueKey,
                                    positions: [],
                                });
                            }

                            residueMap.get(residueKey).positions.push({
                                x: atom.pos.x,
                                y: atom.pos.y,
                                z: atom.pos.z,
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
        const residueMap = this.getResidueCAPositions();
        const averagePositions = [];
        for (const [cid, residue] of residueMap.entries()) {
            const n = residue.positions.length;

            const avgX = residue.positions.reduce((s, p) => s + p.x, 0) / n;

            const avgY = residue.positions.reduce((s, p) => s + p.y, 0) / n;

            const avgZ = residue.positions.reduce((s, p) => s + p.z, 0) / n;

            averagePositions.push({
                cid,
                x: avgX,
                y: avgY,
                z: avgZ,
            });
        }
        const rmsfValues = [];
        for (const [cid, residue] of residueMap.entries()) {
            const n = residue.positions.length;

            const avgX = residue.positions.reduce((s, p) => s + p.x, 0) / n;

            const avgY = residue.positions.reduce((s, p) => s + p.y, 0) / n;

            const avgZ = residue.positions.reduce((s, p) => s + p.z, 0) / n;

            let sumSq = 0;

            residue.positions.forEach(pos => {
                const dx = pos.x - avgX;
                const dy = pos.y - avgY;
                const dz = pos.z - avgZ;

                sumSq += dx * dx + dy * dy + dz * dz;
            });

            const RMSF = Math.sqrt(sumSq / n);

            rmsfValues.push({
                cid,
                RMSF,
            });
        }
        return rmsfValues;
    }

    /**
     * Get chain IDs that are related by NCS or molecular symmetry
     * @returns {string[][]} An array of arrays where chain IDs are grouped together
     */
    async getNcsRelatedChains(): Promise<string[][]> {
        return this.workerCommand.get_ncs_related_chains(this.molNo);
    }

    /**
     * A function to get the number of atoms in the current molecule
     * @returns {Promise<number>} The number of atoms in the molecule
     */
    async getNumberOfAtoms(): Promise<number> {
        this.atomCount = await this.workerCommand.get_number_of_atoms(this.molNo);
        return this.atomCount;
    }

    /**
     * Move the molecule to a new position
     * @param {number} x - Coordinate X
     * @param {number} y - Coordinate Y
     * @param {number} z - Coordinate Z
     */
    async moveMoleculeHere(x: number, y: number, z: number): Promise<void> {
        await this.workerCommand.move_molecule_to_new_centre(this.molNo, x, y, z);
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
        return this.workerCommand.GetSecondaryStructure(this.molNo, modelNumber);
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
        if (useCache && this.cachedPrivateerValidation && !this.gemmiStructureStale) {
            return this.cachedPrivateerValidation;
        }

        const input_cif_string = window.gemmiModule.get_mmcif_string_from_gemmi_struct(this.gemmiStructure);
        const result = await this.workerCommand.privateer_validate(input_cif_string);

        if (useCache) {
            this.cachedPrivateerValidation = result;
        }

        return result;
    }

    /**
     * Get results of privateer validation for this molecule instance
     * @param {boolean} useCache - Whether to use the cached results or not
     * @returns {Promise<privateer.CremerPopleParameters[]>} A list of results from privateer validation
     */
    async getPrivateerCremerPopleParameters(useCache: boolean = false): Promise<privateer.CremerPopleParameters[]> {
        if (useCache && this.cachedPrivateerCremerPopleParameters && !this.gemmiStructureStale) {
            return this.cachedPrivateerCremerPopleParameters;
        }

        const input_cif_string = window.gemmiModule.get_mmcif_string_from_gemmi_struct(this.gemmiStructure);
        const result = await this.workerCommand.privateer_calculate_cremer_pople_parameters(input_cif_string);

        if (useCache) {
            this.cachedPrivateerCremerPopleParameters = result;
        }

        return result;
    }

    /**
     * Get SVG descriptions for the ligand environment
     * @param {string} cid - The selection string of the ligand to get SVG descriptions for
     */
    async getFLEVSVG(cid: string): Promise<string> {
        if (window.gemmiModule.has_hydrogen(this.gemmiStructure.first_model())) {
            return this.workerCommand.get_svg_for_2d_ligand_environment_view(this.molNo, cid, true);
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
        if (useCache && this.cachedLigandSVGs && !this.gemmiStructureStale && resName in this.cachedLigandSVGs) {
            return this.cachedLigandSVGs[resName];
        }

        const state = this.store.getState();
        const isDark = state.sceneSettings.isDark;
        let coot_bg_type;
        if (isDark) coot_bg_type = "light-bonds/transparent-bg";
        else coot_bg_type = "dark-bonds/transparent-bg";

        const use_rdkit = true;

        const svg = await this.workerCommand.get_svg_for_residue_type(this.molNo, resName, use_rdkit, coot_bg_type);

        const ligandSVG = formatLigandSVG(svg, false);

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
        const status = await this.workerCommand.change_chain_id(
            this.molNo,
            oldId,
            newId,
            startResNo !== undefined && endResNo !== undefined,
            startResNo ? startResNo : 0,
            endResNo ? endResNo : 0
        );

        if (status.first === 1) {
            // If the chain is new, then it needs a colour (a random one)...
            this.colourNewChains([newId]);
            if (redraw) {
                await this.redraw();
            }
        } else {
            console.warn(status.second);
            console.warn(`change_chain_id returned status ${status.first}`);
        }
        return status.first;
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
        const assembly = await this.workerCommand.generate_assembly(coordString, assemblyNumber, newMolecule.name);
        newMolecule.molNo = assembly.first;

        await this.transferMetaData(newMolecule);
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
        let molNos: number[];
        try {
            molNos = await this.workerCommand.split_multi_model_molecule(this.molNo);
        } catch (err) {
            if (!(err instanceof CootCommandError)) throw err;
            console.warn(err.consoleMessage ?? err.message);
            return;
        }

        if (draw) {
            this.store.dispatch(hideMolecule(this));
        }
        return await Promise.all(
            molNos.map(async (molNo, index) => {
                const newMolecule = new MoorhenMolecule(this.moorhenInstance);
                newMolecule.name = `${this.name}-${index + 1}`;
                newMolecule.molNo = molNo;
                await this.transferMetaData(newMolecule, transferDicts);
                if (draw) {
                    await newMolecule.fetchIfDirtyAndDraw("CBs");
                }
                return newMolecule;
            })
        );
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
        for (let i = 0; i < nIterations; i++) {
            const result = await this.workerCommand.minimize_energy(
                this.molNo,
                cid,
                ncyc,
                useRamaRestraints,
                ramaWeight,
                useTorsionRestraints,
                torsionWeight,
                true
            );

            if (result.status !== -2) {
                break;
            } else {
                await this.drawWithStyleFromMesh("CBs", [result.mesh]);
            }
        }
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

        // Null if gemmi could not read the header: Coot's header info is used instead
        let headerInfoGemmi: libcootApi.headerInfoGemmiJS | null = null;
        try {
            headerInfoGemmi = await this.workerCommand.get_coord_header_info(this.gemmiDocument ? docString : coordString, dummy_name);
        } catch (err) {
            if (!(err instanceof CootCommandError)) throw err;
        }

        if (useCache && this.headerInfo !== null) {
            return this.headerInfo;
        }

        const headerInfo = await this.workerCommand.get_header_info(this.molNo);

        if (useCache) {
            this.headerInfo = headerInfo;
            if (this.gemmiDocument && headerInfoGemmi !== null) {
                this.headerInfo.title = headerInfoGemmi.title;
                this.headerInfo.author_journal = headerInfoGemmi.author_journal;
                this.headerInfo.compound_lines = headerInfoGemmi.compound.split("\n");
            } else {
                if ((headerInfoGemmi?.title.length ?? -1) > headerInfo.title.length) {
                    this.headerInfo.title = headerInfoGemmi.title;
                } else {
                    this.headerInfo.title = headerInfo.title;
                }
                this.headerInfo.author_journal = headerInfo.author_journal;
                this.headerInfo.compound_lines = headerInfo.compound_lines;
            }
        }

        return headerInfo;
    }

    /**
     * Calculate the Q-Score for a CID
     * @param {string} cid - The CID selection used to calcualte the qscore
     * @param {moorhen.Map} activeMap - The map instance used in the refinement
     */
    async calculateQscore(activeMap: moorhen.Map, cid?: string) {
        if (cid) {
            return this.workerCommand.get_q_score_for_cid(this.molNo, cid, activeMap.molNo);
        }
        // getQScore is typed CootValidationData, but returns Coot's validation_data as is
        return (await this.workerCommand.getQScore(this.molNo, activeMap.molNo)) as unknown as libcootApi.ValidationInformationJS[];
    }

    get numberOfModels() {
        if (this._numberOfModels) return this._numberOfModels;
        const models = this.gemmiStructure.models;
        this._numberOfModels = models.size();
        models.delete();
        return this._numberOfModels;
    }
}
