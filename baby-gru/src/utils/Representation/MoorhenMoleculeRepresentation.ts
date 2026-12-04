import { batch } from "react-redux";
import { correctExportedGltf } from "../gltfWinding";
import { appendOtherData, buildBuffers } from "../../WebGLgComponents/buildBuffers";
import { setDisplayBuffers, setLabelBuffers, setRequestDrawScene } from "../../store/glRefSlice";
import { enqueueSnackbar } from "../../store/snackbarSlice";
import { gemmi } from "../../types/gemmi";
import { libcootApi } from "../../types/libcoot";
import { webGL } from "../../types/mgWebGL";
import { moorhen } from "../../types/moorhen";
import { ColourRule, ColourRuleType } from "../MoorhenColourRule";
import { createRepresentation, extractRepresentationParams, neighbourResidues, withCidModel } from "./RepresentationBuilder";
import type { BuildRepresentationParams, CreateRepresentationParams, RepresentationBackup } from "./RepresentationBuilder";
import { COOT_BOND_REPRESENTATIONS, M2T_REPRESENTATIONS, M2T_SURFACE_REPRESENTATIONS } from "../enums";
import { defaultWormOptions, wormM2tIntParameters, wormOptions, wormResidueProperties, wormResidueRadii } from "./wormRadii";
import { centreOnGemmiAtoms, cidToSpec, copyStructureSelection, countResiduesInSelection, gemmiAtomPairsToCylindersInfo, gemmiAtomsToCirclesSpheresInfo, getCubeLines, guid, hexToRGB } from "../utils";
import { ResidueSelectionRuleType } from "@/components/card/MoleculeCard/addRepresentation/components/ResidueSelectionSection";
import { CommandCentre } from "@/InstanceManager/CommandCentre";
import { wholeMeshPickInfo } from "../../WebGLgComponents/wholeMeshPick";
import { type OwnerNumbering, newOwnerNumbering, ownedMeshPickInfo, ownedMeshPickInfoSliced } from "../../WebGLgComponents/ownedMeshPick";
import { reassignNucleotideOwners } from "../../WebGLgComponents/nucleotideOwners";
import {
    METABALLS_GRID_SIZE, METABALLS_ISO_LEVEL, METABALLS_RADIUS, METABALLS_SPHERE_ARGS,
    gpuMetaBallsSetting, metaballsInputFromSpheres, metaballsMeshData, sharedGpuMetaBalls,
} from "../../WebGPUComponents/metaballs";
import {
    type AtomSurface, type SurfaceAtom, type VertexAtoms, COLOUR_ATOMS, atomSurfaceColoursSliced,
    atomSurfaceInfluencesSliced, atomSurfaceMeshSliced, mergeAtomSurfaces, nearestVertices, packAtoms, residueCid, smoothSurfaceSetting, splitSurface,
    smoothVertexColoursSliced, vertexNeighbours,
} from "../smoothSurface";
import { influenceListsFromSharesSliced } from "../../WebGLgComponents/ownedMeshPick";
import { runSliced, yieldToBrowser } from "../timeSlicing";
import { surfaceAtomRadius } from "../m2tAtomRadii";
import {
    GPU_SMOOTH_MAX_LINE, type GpuSmoothSurface, type SmoothBlurOptions, type SmoothUnblurredField, type SurfaceField, attachSurfaceColouring, checkGpuSurface,
    estimateGpuSurfaceBytes, gpuSmoothSurfaceIfFast, gpuSurfacesAllowed, onSurfaceFieldLost, oneGpuSurfaceAtATime, ownershipBand,
    recordGpuSurfaceFailure, releaseSurfaceField, setSurfaceColours, smoothGrid,
} from "../../WebGPUComponents/smoothSurface";
import { type GpuContext, getGpuContext, gpuMemoryOf, isGpuOutOfMemory } from "../../WebGPUComponents/gpu";
import { surfaceChainGroups } from "../surfaceChainGroups";

/**
 * The styles that actually put individual atoms on the screen, and so the only ones a per-atom
 * highlight such as the hover ball can sit on.
 */
/** Water, left out of a smooth surface (M2T's names for it, m2tAtomRadii.ts). */
const WATER_RESIDUES = new Set(["HOH", "WAT", "DOD", "H2O", "OH2"]);

export const ATOM_LEVEL_STYLES: string[] = ["CBs", "CAs", "VdwSpheres", "ligands"];

export type MeshType =
    | libcootApi.InstancedMeshJS
    | libcootApi.SimpleMeshJS
    | ReturnType<typeof gemmiAtomsToCirclesSpheresInfo>
    | ReturnType<typeof gemmiAtomPairsToCylindersInfo>;

export type PickableMesh = MeshType & {
    pick_info?: {};
};

export type RepresentationStyles =
    | "VdwSpheres"
    | "ligands"
    | "CAs"
    | "CBs"
    | "CDs"
    | "gaussian"
    | "cavities"
    | "allHBonds"
    | "rama"
    | "rotamer"
    | "CRs"
    | "Worm"
    | "Tubes"
    | "MolecularSurface"
    | "DishyBases"
    | "VdWSurface"
    | "AccessibleSurface"
    | "Calpha"
    | "unitCell"
    | "hover"
    | "environment"
    | "ligand_environment"
    | "contact_dots"
    | "chemical_features"
    | "ligand_validation"
    | "glycoBlocks"
    | "restraints"
    | "residueSelection"
    | "MetaBalls"
    | "bloboids"
    | "adaptativeBonds"
    | "StickBases"
    | "residue_environment"
    | "transformation"
    | "NEFRestraints"
    | "RMSF";

/**
 * Represents a molecule representation
 * @property {string} style - The style of this molecule representation instance
 * @property {string} cid - The CID selection
 * @property {string} restrictToNeighbours - Whether or not to restrict to neighbourhood
 * @property {string} neighboursCid - The CID for additional selection for neighbourhood
 * @property {MoorhenMolecule} parentMolecule - The molecule assigned to this colour rule
 * @property {string} uniqueId - A unique identifier for this colour rule
 * @property {boolean} visible - Indicates whether the molecule representation is currently visible
 * @property {moorhen.ColourRule[]} colourRules - The list of colour rules associated to this molecule representation
 * @property {moorhen.CommandCentre} commandCentre - The command centre instance
 * @property {React.RefObject<webGL.MGWebGL>} glRef - A react reference to the MGWebGL instance
 * @constructor
 * @param {moorhen.RepresentationStyles} style - The style of this molecule representation instance
 * @param {string} cid - The CID selection for this colour rule
 * @param {moorhen.CommandCentre} commandCentre - The command centre instance
 * @param {React.RefObject<webGL.MGWebGL>} glRef - A react reference to the MGWebGL instance
 * @example
 * import { MoorhenMolecule, MoorhenColourRule } from 'moorhen';
 *
 * const example = async () => {
 *    const molecule = new MoorhenMolecule(commandCentre, glRef, monomerLibraryPath);
 *
 *    const representation = new MoorhenMoleculeRepresentation(style, cid, commandCentre, glRef)
 *    representation.setParentMolecule(molecule)
 *    await representation.draw()
 * }
 */

export type m2tParameters = {
    ribbonStyleCoilThickness: number;
    ribbonStyleHelixWidth: number;
    ribbonStyleStrandWidth: number;
    ribbonStyleArrowWidth: number;
    ribbonStyleDNARNAWidth: number;
    ribbonStyleAxialSampling: number;
    cylindersStyleAngularSampling: number;
    cylindersStyleCylinderRadius: number;
    cylindersStyleBallRadius: number;
    surfaceStyleProbeRadius: number;
    ballsStyleRadiusMultiplier: number;
    nucleotideRibbonStyle: "StickBases" | "DishyBases";
    dishStyleAngularSampling: number;
    ssUsageScheme: number;
};

export type residueEnvironmentOptions = {
    maxDist: number;
    adaptiveDist: number;
    backgroundRepresentation: RepresentationStyles;
    focusRepresentation: RepresentationStyles;
    labelled: boolean;
    showHBonds: boolean;
    showContacts: boolean;
    showNEF: boolean;
};

export type gaussianSurfSettings = {
    sigma: number;
    countourLevel: number;
    boxRadius: number;
    gridScale: number;
    bFactor: number;
};

/**
 * A mesh without the ownership arrays Coot now sends alongside it.
 *
 * Those four are the raw material for pick information and nothing else reads them: once
 * ownedMeshPickInfo has turned them into pick points, codes and influence lists, they are
 * finished with. Leaving them on the buffer object was doing two kinds of harm - they sat in
 * memory for the life of the buffer, megabytes of it on a ribosome, and mergeBufferObjects
 * calls concat on every key it finds, which a Uint32Array does not have.
 */
/** A smooth surface's hover shares (atomSurfaceMesh), for ownedMeshPickInfo; undefined for any other mesh. */
const smoothInfluences = (mesh: libcootApi.SimpleMeshJS) => {
    const { vertex_influence_owners: owners, vertex_influence_weights: weights } =
        mesh as libcootApi.SimpleMeshJS & { vertex_influence_owners?: Uint32Array; vertex_influence_weights?: Float32Array };
    const count = (mesh.vert_tri?.[0]?.[0]?.length ?? 0) / 3;
    return owners && weights && count > 0 ? { stride: owners.length / count, owners, weights } : undefined;
};

const withoutOwnershipArrays = (mesh: libcootApi.SimpleMeshJS) => {
    const { vertex_owners, owners, vertex_owners_other, vertex_owner_weights, vertex_influence_owners, vertex_influence_weights, ...rest } =
        mesh as libcootApi.SimpleMeshJS & { vertex_influence_owners?: Uint32Array; vertex_influence_weights?: Float32Array };
    return rest;
};

/**
 * Every name a water goes by in the structures this project reads.
 *
 * Copied from the water entries of MoorhenMolecule's `ligandsCid`, which is the one place that
 * already enumerates them - so the two agree by construction rather than by memory.
 */
const WATER_RESIDUE_NAMES = ["WAT", "HOH", "OH2", "H2O"];

export class MoleculeRepresentation {
    uniqueId: string;
    style: RepresentationStyles;
    cid: string;
    neighboursCid: string;
    /** The molecule neighboursCid is in (uniqueId), if not this one: a pocket around a docked ligand */
    neighboursMoleculeUid: string;
    restrictToNeighbours: boolean;
    neighboursDistance: number;
    hbondedToCid: string;
    hbondedTo: boolean;
    excludeNeighbours: boolean;
    // eslint-disable-next-line @typescript-eslint/no-explicit-any -- WebGL buffer objects are heterogeneous and flow through untyped appendOtherData/buildBuffers
    buffers: any;
    commandCentre: CommandCentre;
    parentMolecule: moorhen.Molecule;
    styleHasAtomBuffers: boolean;
    styleHasColourRules: boolean;
    styleHasSymmetry: boolean;
    styleIsM2tRepresentation: boolean;
    styleIsCootBondRepresentation: boolean;
    styleIsCombinedRepresentation: boolean;
    visible: boolean;
    private _colourRules: moorhen.ColourRule[];
    private _useDefaultColourRules: boolean;
    isCustom: boolean;
    useDefaultBondOptions: boolean;
    useDefaultResidueEnvironmentOptions: boolean;
    useDefaultM2tParams: boolean;
    gaussianSurfaceSettings: gaussianSurfSettings;
    useDefaultGaussianSurfaceSettings: boolean;
    bondOptions: moorhen.cootBondOptions;
    m2tParams: m2tParameters;
    /** A "Worm"'s own options: where its radii come from, how finely it is drawn (see wormRadii.ts). */
    wormOptions: wormOptions;
    /** Whether a "Worm" is drawn with the general (default) worm options rather than its own. */
    useDefaultWormOptions: boolean;
    nonCustomOpacity: number;
    /** Whether this representation thickens where it is seen edge-on. Nothing while it is solid. */
    viewDependentTransparency: boolean;
    residueEnvironmentOptions: residueEnvironmentOptions;
    ligandsCid: string;
    hoverColor: number[];
    residueSelectionColor: number[];
    mergeBufferObjects: (
        bufferObj1: PickableMesh[],
        bufferObj2: PickableMesh[]
    ) => PickableMesh[];
    interfaceOption: { visible: boolean; selectionType: ResidueSelectionRuleType };
    /** Snapshot of the lossy build parameters (see BuildRepresentationParams). Null for legacy/deserialized reps. */
    buildParams: BuildRepresentationParams | null;
    cavities: {index: number, mesh: libcootApi.SimpleMeshJS[]} | null;
    /**
     * Surface each chain separately: a smooth surface made from the atoms is built chain by chain,
     * each from its own atoms alone, so every chain is surfaced whole - the interfaces between them
     * included - rather than the complex as one. Smooth surfaces from the atoms only (not
     * electrostatics, not M2T). Set when the representation is created or edited.
     */
    surfaceChainsSeparate: boolean = false;
    /** Surfaces: leave out the ligands covalently bound to the polymer (MoorhenMolecule.ligandBonding). */
    surfaceExcludeBondedLigands: boolean = false;
    /** Surfaces: leave out the ligands not covalently bound to it. On by default: bound ligands only. */
    surfaceExcludeFreeLigands: boolean = true;
    /**
     * What a smooth surface made from the atoms keeps to be coloured again without being rebuilt
     * (recolour): its atoms, each vertex's nearest atoms, and its triangles. Null for anything else.
     */
    smoothColouring: {
        records: moorhen.AtomInfo[];
        residueOf: Int32Array;
        vertex: VertexAtoms;
        indices: Uint32Array;
        neighbours?: { indices: ArrayLike<number>; count: Int32Array };
    } | null = null;

    constructor(style: RepresentationStyles, cid: string, commandCentre: CommandCentre) {
        this.uniqueId = guid();
        this.cid = cid;
        this.setStyle(style);
        this.commandCentre = commandCentre;
        this.parentMolecule = null;
        this.buffers = null;
        this.visible = false;
        this._colourRules = [];
        this.isCustom = false;
        this._useDefaultColourRules = true;
        this.useDefaultBondOptions = true;
        this.nonCustomOpacity = 1.0;
        this.viewDependentTransparency = false;
        this.useDefaultM2tParams = true;
        this.useDefaultResidueEnvironmentOptions = true;
        this.bondOptions = {
            smoothness: 1,
            width: 0.1,
            atomRadiusBondRatio: 1,
            showAniso: false,
            showOrtep: false,
            showHs: true,
        };
        this.useDefaultGaussianSurfaceSettings = true;
        this.gaussianSurfaceSettings = {
            sigma: 4,
            countourLevel: 4,
            boxRadius: 5,
            gridScale: 0.7,
            bFactor: 100,
        };
        this.m2tParams = {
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
        this.wormOptions = defaultWormOptions();
        this.useDefaultWormOptions = true;
        this.residueEnvironmentOptions = {
            maxDist: 3.5,
            adaptiveDist: 8.0,
            backgroundRepresentation: "CRs",
            focusRepresentation: "CBs",
            labelled: true,
            showHBonds: true,
            showContacts: true,
            showNEF: false,
        };
        this.ligandsCid =
            "/*/*/(!ALA,CYS,ASP,GLU,PHE,GLY,HIS,ILE,LYS,LEU,MET,ASN,PRO,GLN,ARG,SER,THR,VAL,TRP,TYR,WAT,HOH,THP,SEP,TPO,TYP,PTR,OH2,H2O,G,C,U,A,T)";
        this.hoverColor = [1.0, 0.5, 0.0, 0.35];
        this.residueSelectionColor = [0.25, 1.0, 0.25, 0.35];
        this.interfaceOption = { visible: undefined, selectionType: "cid" };
        this.neighboursCid = "";
        this.neighboursMoleculeUid = "";
        this.restrictToNeighbours = false;
        this.neighboursDistance = 6.0;
        this.hbondedToCid = "";
        this.hbondedTo = false;
        this.buildParams = null;
        this.cavities = null;
    }

    /**
     * Factory method to create (and add) a new representation on the given molecule
     * from a params object. Builds the CID selection and colour rule internally,
     * adds the representation to the molecule and returns it (or null if the
     * selection is invalid).
     */
    static create(params: Omit<CreateRepresentationParams, "existingRepresentation">) { return createRepresentation(params)}
    public edit(params: Omit<CreateRepresentationParams, "molecule" | "existingRepresentation">)  {createRepresentation({...params, molecule: this.parentMolecule, existingRepresentation: this })}

    /**
     * Snapshot everything needed to rebuild this representation as plain, JSON-serialisable data
     * (no molecule or colour rule references). Pass it to MoleculeRepresentation.create() with a
     * molecule, or to the instance API's representation.create() with the molecule uid.
     */
    public backup(): RepresentationBackup {
        return extractRepresentationParams(this);
    }

    /**
     * A method to set M2T style parameters for this molecule representation
     * @param {m2tParameters} m2tParams - The new M2T parameters
     */
    setM2tParams(m2tParams: m2tParameters) {
        if (m2tParams) {
            this.useDefaultM2tParams = false;
            this.m2tParams = m2tParams;
        } else {
            this.useDefaultM2tParams = true;
        }
    }

    /**
     * Give a "Worm" its own options (any not given keep their defaults), e.g.
     * `{ radiusSource: "custom", residueRadii: [{ chainId: "A", resNo: 34, radius: 2.5 }] }`, in
     * angstroms; or, with none, draw it with the general ones. Takes effect on the next draw.
     */
    setWormOptions(options: Partial<wormOptions> | null | undefined) {
        if (options) {
            this.useDefaultWormOptions = false;
            this.wormOptions = { ...defaultWormOptions(), ...options };
        } else {
            this.useDefaultWormOptions = true;
        }
    }

    /** The worm options a "Worm" is drawn with: its own, or the general ones. */
    get drawnWormOptions(): wormOptions {
        return this.useDefaultWormOptions ? defaultWormOptions() : this.wormOptions;
    }

    /** Show one model of a multi-model molecule (0: all of them). The model is kept in the CID */
    setShownMultimodel(modelIndex: number) {
        this.cid = withCidModel(this.cid, modelIndex);
        this.redraw();
    }

    setBufferColour(r: number, g:number, b:number) {
        if (this.buffers) {
            this.buffers.forEach(buffer => {
                buffer.triangleColours.forEach(colbuffer => {
                    for (let idx = 0; idx < colbuffer.length; idx += 4) {
                        colbuffer[idx] = r;
                        colbuffer[idx+1] = g;
                        colbuffer[idx+2] = b;
                    }
                });
                buffer.isDirty = true;
            });
            buildBuffers(this.buffers, this.parentMolecule.store);
        }
        this.parentMolecule.store.dispatch(setRequestDrawScene(true));
    }

    /**
     * Undo a movie fade (DisplayBuffer.setAlphaMultiplier): back to the representation's own
     * opacity. A rebuilt representation starts unfaded; a kept one (scene switch) must too.
     */
    resetFade() {
        let wasFaded = false;
        this.buffers?.forEach(buffer => {
            if (buffer.alphaMultiplier === undefined || buffer.alphaMultiplier === 1) return;
            wasFaded = true;
            buffer.setAlphaMultiplier?.(1);
            // setAlphaMultiplier only knows custom colours: a see-through representation stays see-through
            if (this.nonCustomOpacity < 0.99) buffer.transparent = true;
        });
        if (wasFaded) this.parentMolecule.store.dispatch(setRequestDrawScene(true));
    }

    /**
     * A method to set alpha for molecular representation in case of colour not picked with colour picker
     */
    setNonCustomOpacity(nonCustomOpacity: number) {
        if (typeof nonCustomOpacity !== "number") return;
        this.nonCustomOpacity = nonCustomOpacity;
        if (this.buffers) {
            this.buffers.forEach(buffer => {
                if (nonCustomOpacity < 0.99) {
                    buffer.transparent = true;
                } else {
                    buffer.transparent = false;
                }
                buffer.triangleColours.forEach(colbuffer => {
                    for (let idx = 0; idx < colbuffer.length; idx += 4) {
                        colbuffer[idx + 3] = nonCustomOpacity;
                    }
                });
                buffer.isDirty = true;
                buffer.alphaChanged = true;
            });
            buildBuffers(this.buffers, this.parentMolecule.store);
        }
        this.parentMolecule.store.dispatch(setRequestDrawScene(true));
    }

    /**
     * Whether this representation thickens where it is seen edge-on.
     *
     * The companion to nonCustomOpacity and useless without it - the effect is absorption through
     * a shell, and a solid surface has no shell to look along. A uniform, so unlike the opacity
     * there are no vertices to rewrite and no buffers to rebuild: the next frame reads it.
     */
    setViewDependentTransparency(enabled: boolean) {
        this.viewDependentTransparency = enabled;
        this.buffers?.forEach(buffer => { buffer.viewDependentTransparency = enabled; });
        this.parentMolecule?.store.dispatch(setRequestDrawScene(true));
    }

    /**
     * A method to set bond style options for this molecule representation
     * @param {moorhen.cootBondOptions} bondOptions - The new bond options
     */
    setBondOptions(bondOptions: moorhen.cootBondOptions) {
        if (bondOptions) {
            this.useDefaultBondOptions = false;
            this.bondOptions = bondOptions;
        } else {
            this.useDefaultBondOptions = true;
        }
    }

    /**
     * A method to set gaussian surface settings for this molecule representation
     * @param {gaussianSurfSettings} settings - The new gaussian surface settings
     */
    setGaussianSurfaceSettings(settings: gaussianSurfSettings) {
        if (settings) {
            this.useDefaultGaussianSurfaceSettings = false;
            this.gaussianSurfaceSettings = settings;
        } else {
            this.useDefaultGaussianSurfaceSettings = true;
        }
    }

    /**
     * A method to set res. env. options for this molecule representation
     * @param {moorhen.residueEnvironmentOptions} newOptions - The new res. env. options
     */
    setResidueEnvOptions(newOptions: residueEnvironmentOptions) {
        if (newOptions) {
            this.useDefaultResidueEnvironmentOptions = false;
            this.residueEnvironmentOptions = newOptions;
        } else {
            this.useDefaultResidueEnvironmentOptions = true;
        }
    }

    /**
     * A method to set the style attribute of this molecule representation instance
     * @param {moorhen.RepresentationStyles} style - The new representation style
     */
    setStyle(style: moorhen.RepresentationStyles) {
        this.style = style;
        this.styleHasAtomBuffers = ![
            "contact_dots",
            "ligand_validation",
            "chemical_features",
            "unitCell",
            "MolecularSurface",
            "VdWSurface",
            "AccessibleSurface",
            "residueSelection",
            "gaussian",
            "cavities",
            "allHBonds",
            "rotamer",
            "rama",
            "environment",
            "ligand_environment",
            "hover",
            "CDs",
            "restraints",
            "NEFRestraints"
        ].includes(style);
        this.styleHasSymmetry = ![
            "residueSelection",
            "unitCell",
            "originNeighbours",
            "selection",
            "transformation",
            "contact_dots",
            "residue_environment",
            "chemical_features",
            "restraints",
            "environment",
            "ligand_environment",
            "CDs",
            "ligand_validation",
            "NEFRestraints"
        ].includes(style);
        this.styleHasColourRules = ![
            "Tubes",
            "allHBonds",
            "rama",
            "rotamer",
            "unitCell",
            "hover",
            "environment",
            "ligand_environment",
            "contact_dots",
            "chemical_features",
            "ligand_validation",
            "restraints",
            "residueSelection",
            "NEFRestraints"
        ].includes(style);
        if (style === "ligands") {
            this.cid =
                this.parentMolecule?.ligands?.length > 0
                    ? this.parentMolecule.ligands.map(ligand => ligand.cid).join("||")
                    : this.ligandsCid;
        }

        this.styleIsM2tRepresentation = M2T_REPRESENTATIONS.includes(this.style);
        this.styleIsCootBondRepresentation = COOT_BOND_REPRESENTATIONS.includes(this.style);
        this.styleIsCombinedRepresentation = ["adaptativeBonds", "residue_environment"].includes(this.style);
    }

    /**
     * The colour rules currently applied to this representation. Default
     * * representations resolve these dynamically from their parent molecule;
     * custom representations use their own rule list.
     */
    get colourRules(): moorhen.ColourRule[] {
        return this.useDefaultColourRules ? this.parentMolecule?.defaultColourRules ?? [] : this._colourRules;
    }

    /**
     * Set custom rules for this representation, or pass an empty value to use
     * the parent molecule's defaults.
     */
    set colourRules(colourRules: moorhen.ColourRule[] | null | undefined) {
        this._colourRules = colourRules ? [...colourRules] : [];
        this.useDefaultColourRules = this._colourRules.length === 0;
        if (!this.useDefaultColourRules) {
            this._colourRules.forEach(rule => rule.setParentRepresentation(this));
        }
    }

    /** Whether this representation resolves colours from its parent molecule. */
    get useDefaultColourRules(): boolean {
        return this._useDefaultColourRules;
    }

    set useDefaultColourRules(useDefaultColourRules: boolean) {
        this._useDefaultColourRules = useDefaultColourRules;
        if (useDefaultColourRules) {
            this._colourRules = [];
        }
    }

    /**
     * A method to associate a new colour rule to this representation
     * @param {string} ruleType - The type of this colour rule instance
     * @param {string} cid - The CID selection for this colour rule
     * @param {string} color - The colour for this rule (hex format)
     * @property {any[]} args - A list of arguments passed to libcoot API
     * @param {boolean} [isMultiColourRule=false] - Indicates whether this colour rule consists of multiple colours assigned to different residues
     * @param {boolean} [applyColourToNonCarbonAtoms=false] - Indicates if the colour rule will also be applied to non carbon atoms
     * @property {string} [label=undefined] - Label displayed in the UI for this colour rule
     */
    addColourRule(
        ruleType: ColourRuleType,
        cid: string,
        color: string,
        isMultiColourRule: boolean = false,
        applyColourToNonCarbonAtoms: boolean = false,
        label?: string
    ) {
        const newColourRule = new ColourRule(ruleType, cid, color, this.commandCentre, isMultiColourRule, applyColourToNonCarbonAtoms);
        if (label) {
            newColourRule.setLabel(label);
        }

        this.colourRules = [...this._colourRules, newColourRule];
    }

    /**
     * Whether a mesh Coot returned is an answer or a failure, saying so if it is the latter.
     *
     * simple_mesh_t carries a status: 1 if it was built, 0 if Coot caught an exception while
     * building it - in practice a bad_alloc on a mesh too large to fit. Before that flag was
     * honoured the two were indistinguishable, because a failed mesh arrives empty and an
     * empty mesh is a perfectly good answer for a selection that matched nothing. So nothing
     * appeared, nothing was said, and the only trace was one line of Coot's stdout among
     * hundreds.
     *
     * The message hedges on the cause deliberately: the catch that sets the flag is a
     * catch(...) and cannot know it was memory, however likely that is.
     *
     * No throttling needed - the snackbar slice drops an existing entry with the same tag
     * before pushing, so a representation that fails on every redraw replaces its own toast
     * rather than stacking them.
     */
    meshFailedToBuild(mesh: { status?: number }): boolean {
        if (mesh?.status !== 0) {
            return false;
        }
        const message = `Could not draw ${this.style} for ${this.parentMolecule.name}: `
            + `Coot failed to build the mesh, most likely from running out of memory. `
            + `Try a smaller selection or a simpler style.`;
        console.warn(message);
        this.parentMolecule.store.dispatch(enqueueSnackbar({
            message,
            variant: "warning",
            tag: `mesh-build-failed-${this.parentMolecule.molNo}-${this.style}`,
        }));
        return true;
    }

    /**
     * Set the representation buffers
     * @param {moorhen.DisplayObject[]} buffers - The new buffers
     */
    setBuffers(buffers: moorhen.DisplayObject[]) {
        this.buffers = buffers;
    }

    /**
     * Set the atom information in the buffers of this representation
     * @param {moorhen.AtomInfo[]} atomBuffers - The atom info objects that will be added to the representation buffers
     */
    setAtomBuffers(atomBuffers: moorhen.AtomInfo[]) {
        if (atomBuffers?.length > 0 && this.buffers?.length > 0) {
            this.buffers[0].atoms = atomBuffers;
        }
    }

    /**
     * The atoms this representation is willing to be asked about, from the atoms of its selection.
     *
     * A buffer's `atoms` array is what the pick loop's atom channel searches, so it is the list of
     * things the pointer can land on and the status box can name. It is filled from
     * `gemmiAtomsForCid(this.cid)`, which for "All Chains" is every atom in the molecule - and a
     * ribbon drawn over the whole chain therefore offered up its waters, which it does not draw.
     * Hovering a surface with a ribbon also displayed reported "Hoh 1044" while highlighting a
     * patch of protein: the water was never on screen, but the ribbon was holding it.
     *
     * Only the M2T styles that keep atom buffers at all - CRs, DishyBases, StickBases, Calpha -
     * and every one of those draws polymer and nothing else. The bond representations are
     * untouched, and must be: CBs and its relatives *do* draw waters, and picking one there is
     * the whole point.
     *
     * Waters only, deliberately. A ligand sitting under a ribbon is still offered, which is not
     * right either - but the set of residues M2T will actually ribbon is not written down
     * anywhere (the ribbon styles pass "//" and let M2T decide), so narrowing further would mean
     * inventing a polymer list and risking a nucleic acid or a modified residue losing its hover.
     * This removes what is certainly wrong without guessing at what is merely probably wrong.
     */
    private atomsThisStyleDraws(atomBuffers: moorhen.AtomInfo[]): moorhen.AtomInfo[] {
        if (!this.styleIsM2tRepresentation || !atomBuffers?.length) {
            return atomBuffers;
        }
        return atomBuffers.filter(atom => !WATER_RESIDUE_NAMES.includes(atom.res_name));
    }

    /**
     * Set the molecule associated with this representation
     * @param {moorhen.Molecule} molecule - The molecule associated to this representation
     */
    setParentMolecule(molecule: moorhen.Molecule) {
        this.parentMolecule = molecule;
        if (!this.useDefaultColourRules) {
            this._colourRules.forEach(rule => rule.setParentRepresentation(this));
        }
        if (this.useDefaultBondOptions) {
            this.bondOptions = this.parentMolecule.defaultBondOptions;
        }
        if (this.useDefaultM2tParams) {
            this.m2tParams = this.parentMolecule.defaultM2tParams;
        }
        if (this.useDefaultResidueEnvironmentOptions) {
            this.residueEnvironmentOptions = this.parentMolecule.defaultResidueEnvironmentOptions;
        }
        if (this.style === "ligands") {
            this.cid =
                this.parentMolecule?.ligands?.length > 0
                    ? this.parentMolecule.ligands.map(ligand => ligand.cid).join("||")
                    : this.ligandsCid;
        }
    }

    /**
     * Build the buffers for this representation
     * @param {moorhen.DisplayObject[]} objects - The display objects for this representation
     */
    buildBuffers(
        objects: PickableMesh[]) {
        const displayBuffers = this.parentMolecule.store.getState().glRef.displayBuffers;
        let newBuffers = [];
        if (objects.length > 0 && !this.parentMolecule.gemmiStructure?.isDeleted()) {
            objects
                .filter(object => typeof object !== "undefined" && object !== null)
                .forEach(object => {
                    const a = appendOtherData(object, this.parentMolecule.store, true);
                    newBuffers = [...newBuffers, ...a];
                    buildBuffers(a, this.parentMolecule.store);
                    if (this.buffers) {
                        this.buffers = this.buffers.concat(a);
                    } else {
                        this.buffers = a;
                    }
                });
        }
        if (this.buffers) {
            this.buffers.forEach(buf => {
                buf.multiViewGroup = this.parentMolecule.molNo;
                buf.statsLabel = this.style;
            });
            this.parentMolecule.store.dispatch(setDisplayBuffers([...displayBuffers, ...newBuffers]));
        } else {
            this.buffers = [];
        }
    }

    /**
     * Draw this molecule representation (typically for the first time)
     */
    async draw() {
        this.visible = true;
        if (!this.colourRulesOnDemand) await this.applyColourRules();
        const objects = await this.getBufferObjects();
        this.buildBuffers(objects);
        const atomBuffers = await this.parentMolecule.gemmiAtomsForCid(this.styleIsCombinedRepresentation ? "/*/*/*/*" : this.cid, true);
        if (this.styleHasAtomBuffers) {
            // Narrowed, not the raw selection: see atomsThisStyleDraws. The unnarrowed list is
            // still what the centre below is measured from - that wants the whole selection.
            this.setAtomBuffers(this.atomsThisStyleDraws(atomBuffers));
        }
        const selectionCentre = centreOnGemmiAtoms(atomBuffers);
        if (this.buffers) {
            this.buffers.forEach(buf => {
                if (Object.hasOwn(buf, "origin")) {
                    buf.origin = selectionCentre;
                }
            });
        }
        if (this.nonCustomOpacity < 0.99) {
            this.setNonCustomOpacity(this.nonCustomOpacity);
        }
        // Alongside the opacity, because fresh buffers start without it and a representation that
        // was drawn edge-dense must still be after a rebuild.
        if (this.viewDependentTransparency) {
            this.setViewDependentTransparency(true);
        }
        if(this.style==="cavities"&&this.colourRules.length>0&&this.colourRules[0].color){
            const rgb = hexToRGB(this.colourRules[0].color)
            this.setBufferColour(rgb[0]/255,rgb[1]/255,rgb[2]/255)
        }
    }

    /**
     * Redraw this molecule representation (typically not the first time)
     */
    async redraw() {
        this.visible = true;
        if (!this.colourRulesOnDemand) await this.applyColourRules();
        const objects = await this.getBufferObjects();
        this.deleteBuffers();
        this.buildBuffers(objects);
        const atomBuffers = await this.parentMolecule.gemmiAtomsForCid(this.styleIsCombinedRepresentation ? "/*/*/*/*" : this.cid, true);
        if (this.styleHasAtomBuffers) {
            // Narrowed, not the raw selection: see atomsThisStyleDraws. The unnarrowed list is
            // still what the centre below is measured from - that wants the whole selection.
            this.setAtomBuffers(this.atomsThisStyleDraws(atomBuffers));
        }
        const selectionCentre = centreOnGemmiAtoms(atomBuffers);
        this.buffers.forEach(buf => {
            if (Object.hasOwn(buf, "origin")) {
                buf.origin = selectionCentre;
            }
        });
        if (this.nonCustomOpacity < 0.99) {
            this.setNonCustomOpacity(this.nonCustomOpacity);
        }
        // Alongside the opacity, because fresh buffers start without it and a representation that
        // was drawn edge-dense must still be after a rebuild.
        if (this.viewDependentTransparency) {
            this.setViewDependentTransparency(true);
        }
        if(this.style==="cavities"&&this.colourRules.length>0&&this.colourRules[0].color){
            const rgb = hexToRGB(this.colourRules[0].color)
            this.setBufferColour(rgb[0]/255,rgb[1]/255,rgb[2]/255)
        }
    }

    /**
     * Delete the current representation buffers
     */
    deleteBuffers() {
        const labelBuffers = this.parentMolecule.store.getState().glRef.labelBuffers;
        let newLabelBuffers = labelBuffers;
        const displayBuffers = this.parentMolecule.store.getState().glRef.displayBuffers;
        let newBuffers = displayBuffers;
        if (displayBuffers) {
            newBuffers = displayBuffers;
        }
        if (this.buffers?.length > 0) {
            const gl = this.parentMolecule.store.getState().glRef.glCtx;
            this.buffers.forEach(buffer => {
                if ("clearBuffers" in buffer) {
                    // A smooth surface's field, kept on the GPU for per-pixel shading, goes with it.
                    buffer.fieldShading?.forEach(field => releaseSurfaceField(field));
                    buffer.clearBuffers(gl);
                    newBuffers = newBuffers.filter(glBuffer => glBuffer !== buffer);
                } else if ("labels" in buffer) {
                    newLabelBuffers = newLabelBuffers.filter(buf => buf.uuid !== buffer.uuid);
                }
            });
            this.buffers = [];
        }
        batch(() => {
            this.parentMolecule.store.dispatch(setDisplayBuffers(newBuffers));
            // filter() returns a new array even when nothing was removed, and a new label array
            // rebuilds the whole label texture.
            if (newLabelBuffers.length !== labelBuffers.length) {
                this.parentMolecule.store.dispatch(setLabelBuffers(newLabelBuffers));
            } else {
                this.parentMolecule.store.dispatch(setRequestDrawScene(true));
            }
        });
    }

    /**
     * Make the representation visible
     * @param requestDraw - Ask for the scene to be redrawn (default). Pass false when showing many at
     * once and ask once at the end: each request is a store dispatch.
     */
    async show(requestDraw: boolean = true) {
        const labelBuffers = this.parentMolecule.store.getState().glRef.labelBuffers;
        const newLabelBuffers = [];
        try {
            this.visible = true;
            if (this.buffers && this.buffers.length > 0) {
                this.buffers?.forEach(buffer => {
                    if (Object.hasOwn(buffer, "visible")) {
                        buffer.visible = true;
                    }
                    if ("labels" in buffer) {
                        buffer.labels.forEach(label => {
                            newLabelBuffers.push({ label: label, uuid: buffer.uuid });
                        });
                    }
                });
            } else {
                await this.draw();
            }
        } catch (err) {
            console.log(err);
        }
        // A new label array rebuilds the label texture and redraws; visibility alone only needs a redraw.
        if (newLabelBuffers.length > 0) {
            this.parentMolecule.store.dispatch(setLabelBuffers([...labelBuffers, ...newLabelBuffers]));
        } else if (requestDraw) {
            this.parentMolecule.store.dispatch(setRequestDrawScene(true));
        }
    }

    /**
     * Make the representation not visible
     * @param requestDraw - Ask for the scene to be redrawn (default). Pass false when hiding many at
     * once and ask once at the end: each request is a store dispatch.
     */
    hide(requestDraw: boolean = true) {
        const labelBuffers = this.parentMolecule.store.getState().glRef.labelBuffers;
        let newLabelBuffers = labelBuffers;
        try {
            this.visible = false;
            this.buffers?.forEach(buffer => {
                if (Object.hasOwn(buffer, "visible")) {
                    buffer.visible = false;
                }
                if ("labels" in buffer) {
                    newLabelBuffers = newLabelBuffers.filter(buf => buf.uuid !== buffer.uuid);
                }
            });
        } catch (err) {
            console.log(err);
        }
        if (newLabelBuffers.length !== labelBuffers.length) {
            this.parentMolecule.store.dispatch(setLabelBuffers(newLabelBuffers));
        } else if (requestDraw) {
            this.parentMolecule.store.dispatch(setRequestDrawScene(true));
        }
    }

    /**
     * Use libcoot API to get the buffers for this molecule representation
     * @param {moorhen.RepresentationStyles} [style=undefined] - The style of the representation (MoorhenMoleculeRepresentation.style attribute will be used if left undefined)
     * @param {string} [cid=undefined] - The CID selection (MoorhenMoleculeRepresentation.cid attribute will be used if left undefined)
     * @returns {object[]} The buffer objects for this molecule representation
     */
    async getBufferObjects(style?: moorhen.RepresentationStyles, cid?: string) : Promise<PickableMesh[]> {
        const _style = style ?? this.style;
        let _cid = cid ?? this.cid;
        let restrictedCid = "";

        const drawMissingLoops = this.parentMolecule.store.getState().sceneSettings.drawMissingLoops;

        if (this.restrictToNeighbours || this.hbondedToCid) {
            await this.commandCentre.cootCommand(
                {
                    command: "set_draw_missing_residue_loops",
                    returnType: "status",
                    commandArgs: [false],
                },
                false
            );
            console.log("Set set_draw_missing_residue_loops to false");
        }

        if (this.hbondedTo&&this.hbondedToCid) {
            const oldCid = this.restrictToNeighbours ? _cid : ""
            _cid = "";
            const hBonds = [];
            const splitHBondedToCids = this.hbondedToCid.split("||");
            for (let isplit = 0; isplit < splitHBondedToCids.length; isplit++) {
                const response = await this.commandCentre.cootCommand(
                    {
                        returnType: "vector_hbond",
                        command: "get_h_bonds",
                        commandArgs: [this.parentMolecule.molNo, splitHBondedToCids[isplit], false],
                    },
                    false
                );
                const splitHBonds = response.data.result.result;
                hBonds.push(...splitHBonds);
            }

            const models = this.parentMolecule.gemmiStructure.models;
            const model = models.get(0);

            hBonds.forEach(hb => {
                [hb.acceptor, hb.donor].forEach(hbEnd => {
                    const seqId_acc: gemmi.SeqId = new window.gemmiModule.SeqId("" + hbEnd.res_no);
                    const addr_acc: gemmi.AtomAddress = new window.gemmiModule.AtomAddress(
                        hbEnd.chain,
                        seqId_acc,
                        hbEnd.residue_name,
                        hbEnd.name,
                        0
                    );
                    const cra_acc: gemmi.const_CRA = model.find_cra_const(addr_acc, false);
                    const thisResidue = cra_acc.residue;
                    const thisResidueAtoms = thisResidue.atoms;
                    const thisResidueAtomsSize = thisResidueAtoms.size();
                    let haveO = false;
                    let haveN = false;
                    let haveC = false;
                    for (let iat = 0; iat < thisResidueAtomsSize; iat++) {
                        const thisAt = thisResidueAtoms.get(iat);
                        if (thisAt.name.trim() === "O") haveO = true;
                        if (thisAt.name.trim() === "C") haveC = true;
                        if (thisAt.name.trim() === "N") haveN = true;
                    }
                    if (haveO && haveN && haveC) {
                        //Probable amino acid
                        if (hbEnd.name.trim() === "O" || hbEnd.name.trim() === "N" || hbEnd.name.trim() === "S") {
                            _cid += `${hbEnd.chain}/${hbEnd.res_no}/CA,N,C,O||`;
                        } else {
                            _cid += `${hbEnd.chain}/${hbEnd.res_no}/!N,C,O,H||`;
                        }
                    } else {
                        //Anything else
                        _cid += `${hbEnd.chain}/${hbEnd.res_no}||`;
                    }
                    thisResidueAtoms.delete();
                    cra_acc.delete();
                    addr_acc.delete();
                    seqId_acc.delete();
                });
            });
            model.delete();
            models.delete();
            if (_cid.length > 2) _cid = _cid.substring(0, _cid.length - 2);
            if (oldCid.length > 0) _cid += "||" + oldCid
            if (_cid.length === 0) return [];
        }

        if (this.restrictToNeighbours) {
            //Now we might not want to use the new method, maybe we should use the old one.
            if (["CRs", "Worm", "MolecularSurface", "DishyBases", "VdWSurface", "AccessibleSurface", "Calpha"].includes(_style)) {
                restrictedCid = neighbourResidues(
                    this.parentMolecule,
                    _cid,
                    this.neighboursCid,
                    this.neighboursDistance,
                    this.excludeNeighbours,
                    this.neighboursMoleculeUid
                );
            } else {
                if (restrictedCid.length > 0) _cid = restrictedCid;
            }
        }

        let objects;
        switch (_style) {
            case "VdwSpheres":
            case "ligands":
            case "CAs":
            case "CBs":
                objects = await this.getCootSelectionBondBuffers(_style, _cid);
                break;
            case "CDs":
                objects = await this.getCootContactDotsBuffers();
                break;
            case "gaussian":
                objects = await this.getCootGaussianSurfaceBuffers();
                break;
            case "cavities":
                objects = await this.getCootCavitiesBuffers();
                break;
            case "allHBonds":
                if (this.restrictToNeighbours) objects = await this.getHBondBuffers(this.neighboursCid);
                else objects = await this.getHBondBuffers(_cid);
                break;
            case "rama":
                objects = await this.getRamachandranBallBuffers();
                break;
            case "rotamer":
                objects = await this.getRotamerDodecahedraBuffers();
                break;
            case "glycoBlocks":
                objects = await this.getGlycoBlockBuffers(_cid);
                break;
            case "CRs":
            case "Worm":
            case "Tubes":
            case "MolecularSurface":
            case "DishyBases":
            case "VdWSurface":
            case "AccessibleSurface":
            case "Calpha":
                objects = await this.getM2TRepresentationBuffers(_style, _cid, restrictedCid);
                break;
            case "unitCell":
                objects = this.getUnitCellRepresentationBuffers();
                break;
            case "hover":
                objects = await this.getResidueHighlightBuffers(_cid, this.hoverColor);
                break;
            case "residueSelection":
                objects = await this.getResidueHighlightBuffers(_cid, this.residueSelectionColor, true);
                break;
            case "environment":
            case "ligand_environment":
                objects = await this.getEnvironmentBuffers(_cid);
                break;
            case "residue_environment":
                objects = await this.getResidueEnvironmentBuffers(_cid);
                break;
            case "contact_dots":
                objects = await this.getCootContactDotsCidBuffers(_cid);
                break;
            case "chemical_features":
                objects = await this.getCootChemicalFeaturesCidBuffers(_cid);
                break;
            case "ligand_validation":
                objects = await this.getLigandValidationBuffers(_cid);
                break;
            case "restraints":
                objects = await this.getRestraintsMeshBuffers();
                break;
            case "MetaBalls":
                objects = await this.getMetaBallBuffers(_cid);
                break;
            case "bloboids":
                objects = await this.getBloboidsBuffers(_cid);
                break;
            case "adaptativeBonds":
                objects = await this.getAdaptativeBondBuffers(
                    _cid,
                    this.residueEnvironmentOptions.focusRepresentation,
                    this.residueEnvironmentOptions.backgroundRepresentation
                );
                break;
            case "NEFRestraints":
                objects = await this.getNEFBuffers(_cid);

                break;
            default:
                console.log(`Unrecognised style ${_style}...`);
                break;
        }

        if (this.restrictToNeighbours && drawMissingLoops) {
            await this.commandCentre.cootCommand(
                {
                    command: "set_draw_missing_residue_loops",
                    returnType: "status",
                    commandArgs: [true],
                },
                false
            );
        }

        // Monomers with no dictionary are warned about from the molecule's record (StoreSync), once per
        // change, not by asking Coot after every draw of every representation

        return objects;
    }

    /**
     * A static method that can be used to merge together arrays of buffer objects
     * @param {libcootApi.InstancedMeshJS[]} bufferObj1 - The first array to be merged
     * @param {libcootApi.InstancedMeshJS[]} bufferObj2 - The second array to be merged
     * @returns {libcootApi.InstancedMeshJS[]} A merged array with the buffer objects in the second and first array
     */
    static mergeBufferObjects(
        bufferObj1: PickableMesh[],
        bufferObj2: PickableMesh[]
    ): PickableMesh[] {
        const resultBufferObjects: PickableMesh[] = [];

        for (let i = 0; i < bufferObj1.length; i++) {
            const iObjects = {};
            for (const key in bufferObj1[i]) {
                if (key === "pick_info") continue
                if (!(key in bufferObj2[i])) {
                    console.warn(`Failed to merge: attr. ${key} with index ${i} not found in buffer object no. 2, skipping...`);
                } else if (typeof bufferObj1[i][key]?.concat !== "function") {
                    // Every key used to be a plain array of arrays. When Coot began sending
                    // per-vertex ownership as typed arrays this threw, because a Uint32Array
                    // has no concat - and it threw from here, three frames away from anything
                    // that mentions ownership. Those arrays are stripped before a buffer is
                    // built now, so this should not fire; it says so rather than crashing if
                    // something else ever arrives in a form that cannot be joined end to end.
                    console.warn(`Failed to merge: attr. ${key} with index ${i} is not concatenable, skipping...`);
                } else {
                    iObjects[key] = bufferObj1[i][key].concat(bufferObj2[i][key]);
                }
            }
            resultBufferObjects.push({
                ...(iObjects as MeshType),
                pick_info: {},
            });
        }

        return resultBufferObjects;
    }

    /**
     * Get the buffers objects for a representation of style residue_environment
     * @param {string} cid - The CID selection for the representation
     * @returns {object[]} An array with the buffer objects for this representation
     */
    async getResidueEnvironmentBuffers(cid: string): Promise<PickableMesh[]> {
        const envBuffers = await this.getEnvironmentBuffers(cid);
        const bufferObj = await this.getAdaptativeBondBuffers(
            cid,
            this.residueEnvironmentOptions.focusRepresentation,
            this.residueEnvironmentOptions.backgroundRepresentation
        );
        return [...bufferObj, ...envBuffers];
    }

    /**
     * Get the buffers objects for a representation of style adaptiveBonds
     * @param {string} cid - The CID selection for the representation
     * @param {moorhen.RepresentationStyles} [focusRepresentation="CBs"] - The representation style for the CID at focus
     * @param {moorhen.RepresentationStyles} [backgroundRepresentation="CAs"] - The representation style for the rest of the molecule
     * @returns {object[]} An array with the buffer objects for this representation
     */
    async getAdaptativeBondBuffers(
        cid: string,
        focusRepresentation: moorhen.RepresentationStyles = "CBs",
        backgroundRepresentation: moorhen.RepresentationStyles = "CAs"
    ) : Promise<PickableMesh[]> {
        if (!cid) {
            console.warn("No selection string provided when drawing origin bonds");
            return [];
        }

        const maxDist = this.useDefaultResidueEnvironmentOptions
            ? this.parentMolecule.defaultResidueEnvironmentOptions.adaptiveDist
            : this.residueEnvironmentOptions.adaptiveDist;
        let neighBoringResidues = await this.parentMolecule.getNeighborResiduesCids(cid, maxDist);
        let focusCids = neighBoringResidues.join("||");

        if (!focusCids) {
            const isValid = await this.parentMolecule.isValidSelection(cid);
            if (isValid) {
                console.warn(`Cannot find neighboring residues for ${cid}`);
                return [];
            }
            const currentActiveAtom = await this.parentMolecule.getActiveAtom();
            neighBoringResidues = await this.parentMolecule.getNeighborResiduesCids(currentActiveAtom, maxDist);
            focusCids = neighBoringResidues.join("||");
            if (!focusCids) {
                console.warn(`Cannot find neighboring residues for ${cid}`);
                return [];
            }
            console.warn(`Cannot find neighboring residues for ${cid}, defaulting to active atom ${currentActiveAtom}`);
        }

        const drawMissingLoops = this.parentMolecule.store.getState().sceneSettings.drawMissingLoops;

        if (COOT_BOND_REPRESENTATIONS.includes(focusRepresentation) && drawMissingLoops) {
            await this.commandCentre.cootCommand(
                {
                    command: "set_draw_missing_residue_loops",
                    returnType: "status",
                    commandArgs: [false],
                },
                false
            );
        }

        const focusBufferObjects = await this.getBufferObjects(focusRepresentation, focusCids);

        if (COOT_BOND_REPRESENTATIONS.includes(focusRepresentation) && drawMissingLoops) {
            await this.commandCentre.cootCommand(
                {
                    command: "set_draw_missing_residue_loops",
                    returnType: "status",
                    commandArgs: [true],
                },
                false
            );
        }

        let originalExcludedSelections: string[];
        if (M2T_REPRESENTATIONS.includes(backgroundRepresentation)) {
            originalExcludedSelections = [...this.parentMolecule.excludedSelections];
            this.parentMolecule.excludedSelections = [...neighBoringResidues];
        } else {
            await Promise.all(
                neighBoringResidues.map(i => {
                    this.commandCentre.cootCommand(
                        {
                            message: "coot_command",
                            command: "add_to_non_drawn_bonds",
                            returnType: "status",
                            commandArgs: [this.parentMolecule.molNo, i],
                        },
                        false
                    );
                })
            );
        }

        const backgroundBufferObjects = await this.getBufferObjects(backgroundRepresentation, "/*/*/*/*");

        if (M2T_REPRESENTATIONS.includes(backgroundRepresentation)) {
            this.parentMolecule.excludedSelections = [...originalExcludedSelections];
        } else {
            await this.commandCentre.cootCommand(
                {
                    message: "coot_command",
                    command: "clear_non_drawn_bonds",
                    returnType: "status",
                    commandArgs: [this.parentMolecule.molNo],
                },
                false
            );

            await Promise.all(
                this.parentMolecule.excludedSelections.map(i => {
                    this.commandCentre.cootCommand(
                        {
                            message: "coot_command",
                            command: "add_to_non_drawn_bonds",
                            returnType: "status",
                            commandArgs: [this.parentMolecule.molNo, i],
                        },
                        false
                    );
                })
            );
        }

        return [...focusBufferObjects, ...backgroundBufferObjects];
    }

    /**
     * Get buffer objects for restraints mesh representation
     * @returns {object[]} An array with the buffer objects for this representation
    */
    async getRestraintsMeshBuffers(): Promise<PickableMesh[]> {
        try {
            const response = (await this.commandCentre.cootCommand(
                {
                   returnType: "instanced_mesh",
                   command: "get_extra_restraints_mesh",
                   commandArgs: [this.parentMolecule.molNo, 0],
                },
              false
            )) as moorhen.WorkerResponse<libcootApi.InstancedMeshJS>;
            const objects = [{ ...response.data.result.result, pick_info: {} }];
            return objects;
        } catch (err) {
            console.log(err);
            return [];
        }
    }

    /**
     * Get buffer objects for residue environment representation
     * @param {string} cid - The CID selection for this representation
     * @returns {object[]} An array with the buffer objects for this representation
     */
    async getEnvironmentBuffers(cid: string): Promise<PickableMesh[]> {
        const resSpec = cidToSpec(cid);
        console.log(this.residueEnvironmentOptions.maxDist);

        const response = await this.commandCentre.cootCommand(
            {
                returnType: "generic_3d_lines_bonds_box",
                command: "make_exportable_environment_bond_box",
                commandArgs: [
                    this.parentMolecule.molNo,
                    resSpec.chain_id,
                    resSpec.res_no,
                    resSpec.alt_conf,
                    this.residueEnvironmentOptions.maxDist,
                ],
            },
            false
        );
        const envDistances = response.data.result.result;

        const labelled = this.useDefaultResidueEnvironmentOptions
            ? this.parentMolecule.defaultResidueEnvironmentOptions.labelled
            : this.residueEnvironmentOptions.labelled; 
        const showContacts = this.useDefaultResidueEnvironmentOptions
            ? this.parentMolecule.defaultResidueEnvironmentOptions.showContacts
            : this.residueEnvironmentOptions.showContacts;
        const showHBonds = this.useDefaultResidueEnvironmentOptions
            ? this.parentMolecule.defaultResidueEnvironmentOptions.showHBonds
            : this.residueEnvironmentOptions.showHBonds;

        const bumps = showContacts ? envDistances[0] : [];
        const hbonds = showHBonds ? envDistances[1] : [];

        const bumpAtomsPairs = bumps.map(bump => {
            const start = bump.start;
            const end = bump.end;

            const startAtomInfo = {
                pos: [start.x, start.y, start.z],
                x: start.x,
                y: start.y,
                z: start.z,
            };

            const endAtomInfo = {
                pos: [end.x, end.y, end.z],
                x: end.x,
                y: end.y,
                z: end.z,
            };

            const pair = [startAtomInfo, endAtomInfo];
            return pair;
        });

        const originNeighboursBump = this.getGemmiAtomPairsBuffers(bumpAtomsPairs, [0.7, 0.4, 0.25, 1.0], labelled);

        const hbondAtomsPairs = hbonds.map(hbond => {
            const start = hbond.start;
            const end = hbond.end;

            const startAtomInfo = {
                pos: [start.x, start.y, start.z],
                x: start.x,
                y: start.y,
                z: start.z,
            };

            const endAtomInfo = {
                pos: [end.x, end.y, end.z],
                x: end.x,
                y: end.y,
                z: end.z,
            };

            const pair = [startAtomInfo, endAtomInfo];
            return pair;
        });

        const originNeighboursHBond = this.getGemmiAtomPairsBuffers(hbondAtomsPairs, [0.7, 0.2, 0.7, 1.0], labelled);

        return originNeighboursBump.concat(originNeighboursHBond);
    }


    async getNEFBuffers(cid: string) {
        const resSpec = cidToSpec(cid);
        const nefRestraints = this.parentMolecule.NEFRestraints ?? [];

        const matchingRestraints = nefRestraints.filter(row => {
            const match1 =
                row.chain1 === resSpec.chain_id &&
                parseInt(row.res1) === resSpec.res_no;

            const match2 =
                row.chain2 === resSpec.chain_id &&
                parseInt(row.res2) === resSpec.res_no;

            return match1 || match2;
        });

        const restraintIDs = new Set(matchingRestraints.map(r => r.restraintID));

        const expandedRestraints = nefRestraints.filter(row =>
            restraintIDs.has(row.restraintID)
        );
        console.log("expandedRestraints:") 
        console.log(expandedRestraints)
        const atomPairsAmbiguous: any[] = [];
        const atomPairsUnambiguous: any[] = [];

        for (const restraint of expandedRestraints) {
            const cid1 = `//${restraint.chain1}/${restraint.res1}/${restraint.atom1}`;
            const cid2 = `//${restraint.chain2}/${restraint.res2}/${restraint.atom2}`;

            const atoms1 = await this.parentMolecule.gemmiAtomsForCid(cid1);
            const atoms2 = await this.parentMolecule.gemmiAtomsForCid(cid2);

            const atom1 = atoms1?.[0];
            const atom2 = atoms2?.[0];

            if (!atom1 || !atom2) continue;

            const pair = [
                {
                    pos: [atom1.x, atom1.y, atom1.z],
                    x: atom1.x,
                    y: atom1.y,
                    z: atom1.z,
                    serial: `${restraint.chain1}:${restraint.res1}:${restraint.atom1}`
                },
                {
                    pos: [atom2.x, atom2.y, atom2.z],
                    x: atom2.x,
                    y: atom2.y,
                    z: atom2.z,
                    serial: `${restraint.chain2}:${restraint.res2}:${restraint.atom2}`
                }
            ];

            if (restraint.ambiguityFlag) {
                atomPairsAmbiguous.push(pair);
            } else {
                atomPairsUnambiguous.push(pair);
            }
        }
    const ambiguousBuffers = this.getGemmiAtomPairsBuffers(atomPairsAmbiguous, [0.7, 0.2, 0.7, 1.0], false);
    const unambiguousBuffers = this.getGemmiAtomPairsBuffers(atomPairsUnambiguous, [0.0, 0.0, 0.0, 1.0], false);

    return ambiguousBuffers.concat(unambiguousBuffers)
}
    
    /**
     * Get arguments passed to libcoot API for M2T representations
     * @param style - The style of this representation
     * @param cidSelection - The CID selection of this representation
     * @returns {object} An object with the style name and CID selection to be passed as arguments to libcoot API
     */
    getM2tArgs(style: string, cidSelection: string, restrictSelection?: string) {
        let m2tStyle: string;
        let m2tSelection: string;

        switch (style) {
            case "CRs":
            case "Worm":
                m2tStyle = "Ribbon";
                m2tSelection = "//";
                break;
            case "Tubes":
                // Coot's bendy helices pick their residues with a plain MMDB selection, not M2T's
                // {a & b} compound ones, so the CID as it is (one of them: MMDB has no "||"), with
                // no residue-type filter, exclusions or neighbourhood.
                return {
                    m2tStyle: "Tubes",
                    m2tSelection: cidSelection && !cidSelection.includes("||") ? cidSelection : "//",
                };
            case "MolecularSurface":
                m2tStyle = "MolecularSurface";
                m2tSelection = "(ALA,CYS,ASP,GLU,PHE,GLY,HIS,ILE,LYS,LEU,MET,MSE,ASN,PRO,GLN,ARG,SER,THR,VAL,TRP,TYR)";
                break;
            case "VdWSurface":
                m2tStyle = "VdWSurface";
                m2tSelection = "(ALA,CYS,ASP,GLU,PHE,GLY,HIS,ILE,LYS,LEU,MET,MSE,ASN,PRO,GLN,ARG,SER,THR,VAL,TRP,TYR)";
                break;
            case "AccessibleSurface":
                m2tStyle = "AccessibleSurface";
                m2tSelection = "(ALA,CYS,ASP,GLU,PHE,GLY,HIS,ILE,LYS,LEU,MET,MSE,ASN,PRO,GLN,ARG,SER,THR,VAL,TRP,TYR)";
                break;
            case "DishyBases":
                m2tStyle = "DishyBases";
                m2tSelection = "(ALA,CYS,ASP,GLU,PHE,GLY,HIS,ILE,LYS,LEU,MET,ASN,PRO,GLN,ARG,SER,THR,VAL,TRP,TYR)";
                break;
            case "Calpha":
                m2tStyle = "Calpha";
                m2tSelection = "(ALA,CYS,ASP,GLU,PHE,GLY,HIS,ILE,LYS,LEU,MET,MSE,ASN,PRO,GLN,ARG,SER,THR,VAL,TRP,TYR)";
                break;
            case "ligands":
                m2tStyle = "Cylinders";
                m2tSelection = "(!ALA,CYS,ASP,GLU,PHE,GLY,HIS,ILE,LYS,LEU,MET,MSE,ASN,PRO,GLN,ARG,SER,THR,VAL,TRP,TYR,HOH)";
                break;
            default:
                m2tStyle = "Ribbon";
                m2tSelection = "//";
                break;
        }

        if (cidSelection) {
            const struct_1 = copyStructureSelection(this.parentMolecule.gemmiStructure, cidSelection);
            const count_1 = countResiduesInSelection(struct_1);

            const struct_2 = copyStructureSelection(struct_1, m2tSelection);
            const count_2 = countResiduesInSelection(struct_2);

            struct_1.delete();
            struct_2.delete();

            if (count_1 > 0 && count_2 === 0) {
                m2tSelection = cidSelection;
            } else {
                m2tSelection = `{${m2tSelection} & {${cidSelection}}}`;
            }
        }

        if (this.parentMolecule.excludedSelections.length > 0) {
            m2tSelection = `{${m2tSelection} & !{${this.parentMolecule.excludedSelections.join(" | ")}}}`;
        }

        if (restrictSelection) {
            const re = new RegExp("\\|\\|", "g");
            const m2tRestrict = restrictSelection.replace(re, " | ");
            m2tSelection = `{${m2tSelection} & {${m2tRestrict}}}`;
        }

        return {
            m2tStyle,
            m2tSelection,
        };
    }

    /**
     * The secondary structure usage flag of this representation's M2T calls: 1 (DONT_USE, so all
     * coil) for a worm, otherwise the M2T parameters' (0 header, 2 calculated).
     */
    getM2tSsUsageScheme(): number {
        if (this.style === "Worm") return 1;
        return this.useDefaultM2tParams ? this.parentMolecule.defaultM2tParams.ssUsageScheme : this.m2tParams.ssUsageScheme;
    }

    /**
     * The residue properties a "Worm" is drawn with, as the JSON Coot's set_residue_properties
     * takes (each residue's radius as a multiple of the coil thickness); null for other styles.
     */
    getWormResidueProperties(): string | null {
        if (this.style !== "Worm") return null;
        const params = this.useDefaultM2tParams ? this.parentMolecule.defaultM2tParams : this.m2tParams;
        const options = this.drawnWormOptions;
        const needsBFactors = options.radiusSource !== "custom" || !options.residueRadii?.length;
        const radii = wormResidueRadii(options, needsBFactors ? this.parentMolecule.getResidueBFactors() : []);
        return wormResidueProperties(radii, params.ribbonStyleCoilThickness);
    }

    /** The M2T integer parameters a "Worm" is drawn with in place of the M2T parameters'; null for other styles. */
    getWormM2tIntParameters(): Record<string, number> | null {
        return this.style === "Worm" ? wormM2tIntParameters(this.drawnWormOptions) : null;
    }

    /**
     * Apply M2T parameters using libcoot API. This needs to be called before getting M2T buffer objects
     */
    async applyM2tParams() {
        await Promise.all(
            Object.keys(this.m2tParams)
                .filter(param => param !== "nucleotideRibbonStyle")
                .map(param => {
                    return this.commandCentre.cootCommand(
                        {
                            returnType: "status",
                            command: ["ribbonStyleAxialSampling", "cylindersStyleAngularSampling", "dishStyleAngularSampling"].includes(
                                param
                            )
                                ? "M2T_updateIntParameter"
                                : "M2T_updateFloatParameter",
                            commandArgs: [
                                this.parentMolecule.molNo,
                                param,
                                this.useDefaultM2tParams ? this.parentMolecule.defaultM2tParams[param] : this.m2tParams[param],
                            ],
                        },
                        false
                    );
                })
        );
    }

    /**
     * Get buffer objects for nucleotide representation
     * @param {string} cidSelection - The CID selection for this representation
     * @returns {libcootApi.InstancedMeshJS[]} The buffer objects for this representation
     */
    async getNucleotideRepresentationBuffers(cidSelection: string, numbering?: OwnerNumbering): Promise<PickableMesh[]> {
        const style = this.useDefaultM2tParams
            ? this.parentMolecule.defaultM2tParams.nucleotideRibbonStyle
            : this.m2tParams.nucleotideRibbonStyle;

        await Promise.all([
            this.commandCentre.cootCommand(
                {
                    returnType: "status",
                    command: "M2T_updateFloatParameter",
                    commandArgs: [this.parentMolecule.molNo, "cylindersStyleCylinderRadius", style === "StickBases" ? 0.35 : 0.2],
                },
                false
            ),
            this.commandCentre.cootCommand(
                {
                    returnType: "status",
                    command: "M2T_updateFloatParameter",
                    commandArgs: [this.parentMolecule.molNo, "cylindersStyleBallRadius", style === "StickBases" ? 0.5 : 0.2],
                },
                false
            ),
        ]);

        const result = (await this.commandCentre.cootCommand(
            {
                returnType: "mesh_perm3",
                command: "get_molecular_representation_mesh",
                commandArgs: [this.parentMolecule.molNo, cidSelection, "", style, 2],
            },
            false
        )) as moorhen.WorkerResponse<libcootApi.InstancedMeshJS>;

        await Promise.all([
            this.commandCentre.cootCommand(
                {
                    returnType: "status",
                    command: "M2T_updateFloatParameter",
                    commandArgs: [
                        this.parentMolecule.molNo,
                        "cylindersStyleCylinderRadius",
                        this.useDefaultM2tParams
                            ? this.parentMolecule.defaultM2tParams.cylindersStyleCylinderRadius
                            : this.m2tParams.cylindersStyleCylinderRadius,
                    ],
                },
                false
            ),
            this.commandCentre.cootCommand(
                {
                    returnType: "status",
                    command: "M2T_updateFloatParameter",
                    commandArgs: [
                        this.parentMolecule.molNo,
                        "cylindersStyleBallRadius",
                        this.useDefaultM2tParams
                            ? this.parentMolecule.defaultM2tParams.cylindersStyleBallRadius
                            : this.m2tParams.cylindersStyleBallRadius,
                    ],
                },
                false
            ),
        ]);

        // Nucleotide bases are drawn with cylinders, and cylinders name the atom behind each
        // vertex, so these carry ownership like any other mesh that knows - which means the
        // bases are hoverable on the same terms as the ribbon beside them.
        const nucleotideMesh = result.data.result.result as libcootApi.SimpleMeshJS
        if (this.meshFailedToBuild(nucleotideMesh)) {
            return [];
        }
        const pick_info = ownedMeshPickInfo(
            nucleotideMesh.vert_tri?.[0]?.[0] ?? [], nucleotideMesh.vertex_owners,
            nucleotideMesh.owners, nucleotideMesh.vertex_owners_other,
            nucleotideMesh.vertex_owner_weights, numbering)
        // TEMPORARY: is the geometry arriving at all? Remove once the dishy bases are sorted.
        console.log(`Nucleotide mesh, style "${style}": `
            + `${(nucleotideMesh.vert_tri?.[0]?.[0]?.length ?? 0) / 3} vertices, `
            + `${(nucleotideMesh.idx_tri?.[0]?.[0]?.length ?? 0) / 3} triangles, `
            + `${nucleotideMesh.owners?.length ?? 0} residues named`)

        const objects = [{ ...withoutOwnershipArrays(nucleotideMesh), pick_info: pick_info ?? {} }];
        return objects;
    }

    /**
     * Get representation buffers for a M2T representation
     * @param style
     * @param cidSelection
     */
    async getM2TRepresentationBuffers(
        style: string,
        cidSelection?: string,
        restrictSelection?: string
    ): Promise<PickableMesh[]> {
        const { m2tStyle, m2tSelection } = this.getM2tArgs(style, cidSelection, restrictSelection);

        let colorStyle: string = "";

        if (this.colourRules.length > 0 && this.colourRules[0].ruleType === "electrostatics") colorStyle = "ByOwnPotential";

        const ssUsageScheme = this.getM2tSsUsageScheme();


        // Moorhen's smooth surface unless the user prefers M2T's (Preferences, useSmoothSurface): made
        // from the atoms in the Coot worker (the C++), coloured and owned here from each vertex's
        // atoms. Not for a residue environment's restricted surface, which it does not cut down.
        const useSmoothSurface = this.parentMolecule.store.getState().generalStates.useSmoothSurface;
        const smoothInput = useSmoothSurface && M2T_SURFACE_REPRESENTATIONS.includes(m2tStyle) && !restrictSelection
            ? await this.smoothSurfaceInput(m2tStyle, cidSelection).catch(err => {
                console.warn("Smooth surface: no atoms; drawing the M2T surface.", err);
                return null;
            })
            : null;

        // The M2T mesh of `selection` as it is, with this representation's M2T parameters and (only now
        // for a surface: colourRulesOnDemand) its colour rules - sent to Coot only when Coot makes the
        // mesh, so a smooth surface made from the atoms sends neither.
        const m2tSurfaceMesh = async (selection: string): Promise<libcootApi.SimpleMeshJS> => {
            await this.applyM2tParams();
            if (this.colourRulesOnDemand) await this.applyColourRules();
            // The residues' secondary structure as ssUsageScheme says, and a worm's radii, are the
            // molecule's: set and put back around the mesh in one worker command (see
            // withM2tMoleculeState in CootWorker).
            const response = (await this.commandCentre.cootCommand(
                {
                    returnType: "mesh",
                    command: "shim_get_molecular_representation_mesh",
                    commandArgs: [
                        this.parentMolecule.molNo, selection, colorStyle, m2tStyle, ssUsageScheme,
                        this.getWormResidueProperties(), this.getWormM2tIntParameters(),
                    ],
                },
                false
            )) as moorhen.WorkerResponse<libcootApi.InstancedMeshJS>;
            return response.data.result.result as libcootApi.SimpleMeshJS;
        };

        let m2tMesh: libcootApi.SimpleMeshJS | null = null;
        this.smoothColouring = null;
        if (smoothInput) {
            // Electrostatics: M2T works out the potential on its own surface; each smooth vertex takes
            // the colour of the nearest M2T vertex.
            const potential = colorStyle === "ByOwnPotential" ? await m2tSurfaceMesh(m2tSelection) : null;
            const options = {
                spacing: smoothSurfaceSetting.spacing, sigma: smoothSurfaceSetting.sigma, maxShift: smoothSurfaceSetting.maxShift,
                openRadius: smoothSurfaceSetting.openRadius, openUncapped: smoothSurfaceSetting.openUncapped,
                healBlur: smoothSurfaceSetting.healBlur,
                // Split, for a surface shaded per vertex; atomSurfaceFor decides again for one kept with its field.
                refine: splitSurface(false),
            };
            // "Surface each chain separately" (this representation's): each chain's from its own atoms.
            m2tMesh = await this.smoothSurfaceFromAtoms(smoothInput, options, this.surfaceChainsSeparate, potential);
            if (!m2tMesh) console.warn("Smooth surface failed; drawing the M2T surface.");
        }
        if (!m2tMesh) m2tMesh = await m2tSurfaceMesh(m2tSelection);

        // A mesh that knows which residue made each of its vertices is hoverable per residue.
        //
        // Coot fills this in for the molecular surface and for nothing else so far, so this is
        // a question about the mesh rather than about the style: ask what arrived. Ribbons and
        // the rest simply have no owners and fall through unchanged.
        if (this.meshFailedToBuild(m2tMesh)) {
            return [];
        }
        // A nucleic acid ribbon comes as two meshes (below), which light together when either
        // is hovered (highlightGroup.ts): numbered from one table, so their owner codes agree,
        // and in one highlight group.
        // A worm is a trace: no bases.
        const withBases = m2tStyle === "Ribbon" && this.style !== "Worm" && this.parentMolecule.hasDNA;
        const numbering = newOwnerNumbering();
        const highlightGroup = withBases ? `ribbon-and-bases-${guid()}` : null;
        // Coot gives a nucleotide the stretch of ribbon centred on its C3', which hands each
        // phosphate to the residue before it; nucleotideOwners.ts moves the boundaries to the
        // O3'-P links. Until Coot does that itself.
        const ribbonOwners = withBases && m2tMesh.vertex_owners && m2tMesh.owners
            ? reassignNucleotideOwners(m2tMesh.vert_tri?.[0]?.[0] ?? [], m2tMesh.vertex_owners, m2tMesh.owners,
                await this.parentMolecule.gemmiAtomsForCid("/*/*/*/*"))
            : m2tMesh.vertex_owners
        const influences = smoothInfluences(m2tMesh);
        const meshPickInfo = await runSliced(ownedMeshPickInfoSliced(
            m2tMesh.vert_tri?.[0]?.[0] ?? [], ribbonOwners as Uint32Array | number[] | undefined, m2tMesh.owners,
            m2tMesh.vertex_owners_other, m2tMesh.vertex_owner_weights, numbering, influences))
        const ribbonBufferObjects = [{
            ...withoutOwnershipArrays(m2tMesh),
            pick_info: meshPickInfo ? { ...meshPickInfo, highlight_group: highlightGroup } : {},
        }];

        let resultBufferObjects: PickableMesh[];
        if (withBases) {
            // Kept as two buffers rather than merged into one.
            //
            // Pick information is per buffer and describes that buffer's own vertices, so
            // merging two meshes would mean merging two sets of it: remapping owner indices,
            // renumbering chains that were numbered independently, and rebasing every offset
            // in the influence lists. mergeBufferObjects did none of that - it set pick_info
            // to {} - so on any structure with nucleotides the ribbon lost its ownership and
            // nothing hovered at all, protein included.
            //
            // Two buffers cost one more draw call and need no remapping, and each keeps what
            // it knows about itself. buildBuffers has always taken a list; a cavities
            // representation returns one buffer per cavity.
            //
            // Nucleotides first, because that is the order the merge produced.
            //
            // No stronger claim than that. The merge concatenated nucleotides then ribbon, so
            // this keeps the draw order unchanged from before the split - buffers are drawn in
            // the order given here, and coincident geometry is decided by depth on LESS, so
            // the order is not free in general even if nothing is known to depend on it.
            const nucleotideBufferObjects = (await this.getNucleotideRepresentationBuffers(m2tSelection, numbering))
                .map(object => Object.keys(object.pick_info ?? {}).length > 0
                    ? { ...object, pick_info: { ...object.pick_info, highlight_group: highlightGroup } }
                    : object);
            resultBufferObjects = [...nucleotideBufferObjects, ...ribbonBufferObjects];
        } else {
            resultBufferObjects = ribbonBufferObjects;
        }

        return resultBufferObjects
    }

    /**
     * What a smooth surface of this M2T style is made from, as M2T sizes its spheres
     * (CXXSurfaceMaker-gemmi.cc): the molecular surface rolls the probe over the atoms; the van
     * der Waals surface is the atoms themselves (radii times ballsStyleRadiusMultiplier), which is
     * a molecular surface with no probe; the accessible surface is the same on atoms grown by the
     * probe radius.
     */
    async smoothSurfaceInput(m2tStyle: string, cidSelection?: string): Promise<{ atoms: SurfaceAtom[]; probe: number; records: moorhen.AtomInfo[] }> {
        const params = this.useDefaultM2tParams ? this.parentMolecule.defaultM2tParams : this.m2tParams;
        const surfaceProbe = params.surfaceStyleProbeRadius;
        const multiplier = params.ballsStyleRadiusMultiplier > 0 ? params.ballsStyleRadiusMultiplier : 1;
        const { atoms: chosen, records } = await this.smoothSurfaceAtoms(cidSelection);
        const atoms = chosen.map(atom =>
            m2tStyle === "MolecularSurface" ? atom
            : m2tStyle === "VdWSurface" ? { ...atom, r: atom.r * multiplier }
            : { ...atom, r: atom.r * multiplier + surfaceProbe });
        return { atoms, probe: m2tStyle === "MolecularSurface" ? surfaceProbe : 0, records };
    }

    /**
     * A smooth surface made from the atoms alone, with no M2T mesh, coloured here afterwards: each
     * vertex's colour and residue owners come from its nearest atom (and, near a boundary between
     * residues, the other residue's atom), so a colour-rule change needs no new surface. The worker
     * makes the surface (the C++). `potential`: M2T's electrostatics surface, whose colours the
     * vertices take instead, nearest vertex for vertex. Null if nothing could be made (the caller then
     * draws the M2T surface).
     */
    async smoothSurfaceFromAtoms(input: { atoms: SurfaceAtom[]; probe: number; records: moorhen.AtomInfo[] },
                                 options: Record<string, number | boolean>, separateChains = false,
                                 potential: libcootApi.SimpleMeshJS | null = null): Promise<libcootApi.SimpleMeshJS | null> {
        const { atoms, probe, records } = input;
        // The owner table, one entry per residue, named as M2T names them.
        const residueIndex = new Map<string, number>();
        const residues: string[] = [];
        const residueOf = new Int32Array(records.length);
        records.forEach((record, i) => {
            const cid = residueCid(record.mol_name, record.chain_id, record.res_no, record.res_name);
            let k = residueIndex.get(cid);
            if (k === undefined) { k = residues.length; residues.push(cid); residueIndex.set(cid, k); }
            residueOf[i] = k;
        });
        let surface: AtomSurface | null = null;
        // Each polymer chain with the glycan and ligand chains it touches (surfaceChainGroups).
        const chainOf = separateChains ? surfaceChainGroups(records) : [];
        const chains = [...new Set(chainOf)];
        if (chains.length > 1) {
            // Each group from its own atoms, then one surface: atom indices back to the whole list's.
            const parts: { surface: AtomSurface; atomIndex: number[] }[] = [];
            for (const chain of chains) {
                const atomIndex = records.map((_, i) => i).filter(i => chainOf[i] === chain);
                // Per-vertex normals: one surface from parts has no one field to shade it from.
                const part = await this.atomSurfaceFor(atomIndex.map(i => atoms[i]), Int32Array.from(atomIndex, i => residueOf[i]), probe, options);
                if (part) parts.push({ surface: part, atomIndex });
            }
            surface = parts.length > 0 ? mergeAtomSurfaces(parts) : null;
        } else {
            // Its field kept, to shade it per pixel from, where WebGPU draws the view - whether it is shaded
            // so now or not (smoothSurfaceSetting.fieldShading), which the renderer reads each frame.
            const keepField = !!this.parentMolecule.store.getState().sceneSettings.useWebGPU;
            surface = await this.atomSurfaceFor(atoms, residueOf, probe, options, keepField);
        }
        if (!surface) return null;
        // Kept for recolour: only what colours and hover shares are made from.
        this.smoothColouring = {
            records, residueOf, indices: surface.indices,
            vertex: { atom: surface.atom, other: new Int32Array(0), weight: new Float32Array(0), near: surface.near, nearGap: surface.nearGap },
        };
        // Electrostatics colours come from M2T's potential below: no atom colours needed (its rule has
        // no colour list to read).
        const colours = potential ? new Float32Array(4 * records.length).fill(1) : await this.smoothSurfaceAtomColours(records);
        // In slices: on a large structure this is hundreds of milliseconds, which in one go froze the view.
        // Shaded from its field: its atoms with it, to colour it per pixel too (smoothSurfaceSetting.pixelColours,
        // read each frame) and to light it per pixel when hovered (their residues) - but not for
        // electrostatics, whose colours are M2T's, per vertex.
        // Its field gone with a lost device: the surface made again (on the new device, or by the C++
        // if the budget says so), rather than drawn per vertex from a mesh left unsplit for the field.
        if (surface.field) {
            const field = surface.field;
            onSurfaceFieldLost(field, () => this.remakeAfterLostField(field));
        }
        if (surface.field && !potential) {
            void attachSurfaceColouring(surface.field, packAtoms(atoms), colours, ownershipBand(probe), smoothSurfaceSetting.colourBlend, residueOf);
        }
        const mesh = await runSliced(atomSurfaceMeshSliced(surface, residueOf, residues, colours, smoothSurfaceSetting.colourBlend,
            smoothSurfaceSetting.colourSmoothing));
        // Electrostatics: the colours of the nearest vertices of M2T's surface, which carries the potential.
        const m2tPositions = potential?.vert_tri?.[0]?.[0], m2tColours = potential?.col_tri?.[0]?.[0];
        if (m2tPositions?.length && m2tColours?.length) {
            const nearest = nearestVertices(surface.positions, m2tPositions);
            const stride = Math.round(m2tColours.length / (m2tPositions.length / 3));
            const out = mesh.col_tri[0][0];
            for (let v = 0; v < nearest.length; v++) {
                const n = nearest[v];
                for (let k = 0; k < 4; k++) out[4 * v + k] = n >= 0 ? (k < stride ? m2tColours[stride * n + k] : 1) : 0.5;
            }
        }
        return mesh as unknown as libcootApi.SimpleMeshJS;
    }

    /**
     * A surface whose field (to shade it per pixel) went with a lost WebGPU device: made again if it
     * is still this representation's - now, if it is shown; when next shown, if it is hidden.
     */
    private remakeAfterLostField(field: SurfaceField): void {
        if (!this.buffers?.some(buffer => buffer.fieldShading?.includes(field))) return;
        if (this.visible) {
            this.redraw().catch(err => console.warn("Remaking a surface after the WebGPU device was lost failed:", err));
        } else {
            this.deleteBuffers();
        }
    }

    /**
     * The surface of `atoms`, with each vertex's atoms numbered as in `atoms`. With WebGPU
     * (smoothSurfaceSetting.gpu), the C++ makes the field in the worker and the GPU the rest
     * (src/WebGPUComponents/smoothSurface); otherwise, or if the GPU fails, the C++ makes all of it.
     * Null if nothing could be made.
     */
    async atomSurfaceFor(atoms: SurfaceAtom[], residueOf: Int32Array, probe: number,
                         options: Record<string, number | boolean>, keepField = false): Promise<AtomSurface | null> {
        const packed = packAtoms(atoms);
        const gpu = smoothSurfaceSetting.gpu ? await gpuSmoothSurfaceIfFast(smoothSurfaceSetting.gpuOnSoftware) : null;
        if (gpu) {
            const surface = await oneGpuSurfaceAtATime(() => this.gpuAtomSurface(gpu, packed, atoms.length, residueOf, probe, options, keepField));
            if (surface !== undefined) return surface;
        }
        const response = (await this.commandCentre.cootCommand(
            { returnType: "smoothed_surface", command: "shim_smooth_surface_from_atoms", commandArgs: [packed, residueOf.slice(), probe, options] },
            false
        )) as moorhen.WorkerResponse<{ surface: AtomSurface | null }>;
        return response.data.result.status === "Completed" ? response.data.result.result.surface : null;
    }

    /**
     * The surface made on the GPU, or undefined for the C++ to make it: when it would not fit this
     * GPU's memory budget (WebGPUComponents/smoothSurface/gpuBudget.ts), or failed. A failure from
     * running out of memory, or the device lost while it was being made, lowers the budget for next
     * time and says so. Null if there is nothing to contour. One at a time (oneGpuSurfaceAtATime).
     */
    private async gpuAtomSurface(gpu: GpuSmoothSurface, packed: Float32Array, atomCount: number, residueOf: Int32Array, probe: number,
                                 options: Record<string, number | boolean>, keepField: boolean): Promise<AtomSurface | null | undefined> {
        let context: GpuContext;
        try {
            context = await getGpuContext();
        } catch {
            return undefined;
        }
        const blur = {
            sigma: smoothSurfaceSetting.sigma, maxShift: smoothSurfaceSetting.maxShift,
            openUncapped: smoothSurfaceSetting.openUncapped, healBlur: smoothSurfaceSetting.healBlur, fieldShading: keepField,
            // Split or not (smoothSurfaceSetting.refine): "auto" leaves one shaded per pixel whole.
            split: splitSurface(keepField && smoothSurfaceSetting.fieldShading),
        };
        const grid = smoothGrid(packed, probe, smoothSurfaceSetting.spacing, smoothSurfaceSetting.sigma, smoothSurfaceSetting.openRadius);
        // Before anything is made: what it would take, with what is held already, against the budget.
        const meter = gpuMemoryOf(context.device);
        const held = meter?.live ?? 0;
        const estimate = estimateGpuSurfaceBytes(grid, atomCount, blur.split);
        const check = checkGpuSurface(context.adapterDescription, held, estimate);
        if (!check.fits) {
            console.info(`Smooth surface: ${atomCount} atoms made on the CPU, as ${check.reason}.`);
            return undefined;
        }
        meter?.resetPeak();
        const mb = (bytes: number) => `${Math.round(bytes / 1024 ** 2)} MB`;
        const memory = () => `; GPU memory ${mb((meter?.peak ?? held) - held)} at most over ${mb(held)} held (estimate ${mb(estimate)})`;
        let lostInfo: GPUDeviceLostInfo | null = null;
        const lost = context.lost.then(info => {
            lostInfo = info;
            throw new Error(`the WebGPU device was lost: ${info.message}`);
        });
        lost.catch(() => undefined);
        try {
            // A lost device can leave a wait unanswered: whichever comes first.
            return await Promise.race([this.gpuAtomSurfaceWork(gpu, packed, atomCount, residueOf, probe, options, blur, grid, memory), lost]);
        } catch (err) {
            // A lost device is known a moment after the failure it causes.
            if (!lostInfo) await Promise.race([lost.catch(() => undefined), new Promise(resolve => setTimeout(resolve, 250))]);
            // A device destroyed on purpose (the page closing) is no failure of the surface's.
            const deviceLost = !!lostInfo && (lostInfo as GPUDeviceLostInfo).reason !== "destroyed";
            const cause = deviceLost ? "device lost" : isGpuOutOfMemory(err) ? "out of memory" : null;
            if (cause) {
                const budget = recordGpuSurfaceFailure(context.adapterDescription, held + estimate, cause);
                const message = `The GPU ${cause === "out of memory" ? "ran out of memory" : "was lost"} making a surface: it is made on the CPU ` +
                    `instead. Surfaces needing over ${mb(budget.bytes)} will be from now on on this GPU` +
                    (gpuSurfacesAllowed() ? "." : ", and every surface until the page is loaded again.");
                console.warn(message, err);
                this.parentMolecule.store.dispatch(enqueueSnackbar({ message, variant: "warning" }));
            } else {
                console.warn("GPU smooth surface failed; the C++ makes it.", err);
            }
            return undefined;
        }
    }

    /** gpuAtomSurface's making of it: all on the GPU, or (grid lines too long) the field to the opening by the C++. */
    private async gpuAtomSurfaceWork(gpu: GpuSmoothSurface, packed: Float32Array, atomCount: number, residueOf: Int32Array, probe: number,
                                     options: Record<string, number | boolean>, blur: SmoothBlurOptions & { fieldShading: boolean; split: boolean },
                                     grid: { nx: number; ny: number; nz: number; spacing: number }, memory: () => string): Promise<AtomSurface | null> {
        // All of it on the GPU, from the atoms (stages 5 to 1) - unless the grid's lines are too long.
        if (Math.max(grid.nx, grid.ny, grid.nz) <= GPU_SMOOTH_MAX_LINE) {
            const { surface, exposureMs } = await gpu.surfaceFromAtoms(packed, residueOf, {
                ...blur, probe, openRadius: smoothSurfaceSetting.openRadius, spacing: smoothSurfaceSetting.spacing,
            });
            if (surface) {
                console.debug(`Smooth surface: ${atomCount} atoms, grid ${grid.nx}x${grid.ny}x${grid.nz} at ` +
                    `${grid.spacing.toFixed(2)} Å; ${surface.positions.length / 3} vertices, ${surface.indices.length / 3} triangles; ` +
                    `exposed SAS (WebGPU) ${exposureMs.toFixed(0)} ms, field + blur + contour (WebGPU) ${surface.timings.contour.toFixed(0)} ms, ` +
                    `finish (WebGPU) ${surface.timings.finish.toFixed(0)} ms; ${surface.field ? "shaded per pixel (unsplit)" : "per-vertex normals (split)"}` +
                    memory());
            }
            return surface;
        }
        // A grid line longer than the GPU's feature transform takes: the C++ makes the field up
        // to the opening, the GPU the rest.
        const started = performance.now();
        const response = (await this.commandCentre.cootCommand(
            { returnType: "smoothed_field", command: "shim_smooth_surface_unblurred_field_from_atoms", commandArgs: [packed.slice(), probe, options] },
            false
        )) as moorhen.WorkerResponse<{ field: (SmoothUnblurredField & { timings: Record<string, number> }) | null }>;
        if (response.data.result.status !== "Completed") throw new Error("the worker made no field");
        const field = response.data.result.result.field;
        if (!field) return null;
        const fieldMs = performance.now() - started;
        const surface = await gpu.surfaceFromUnblurred(field, blur, packed, residueOf, probe);
        if (surface) {
            const t = field.timings;
            console.debug(`Smooth surface: ${atomCount} atoms, grid ${field.nx}x${field.ny}x${field.nz} at ${field.spacing.toFixed(2)} Å; ` +
                `${surface.positions.length / 3} vertices, ${surface.indices.length / 3} triangles; field to the opening (C++) ${fieldMs.toFixed(0)} ms ` +
                `(sas ${t.sas.toFixed(0)}, seeds ${t.seeds.toFixed(0)}, transform ${t.transform.toFixed(0)}, distance ${t.distance.toFixed(0)}), ` +
                `blur + contour (WebGPU) ${surface.timings.contour.toFixed(0)} ms, finish (WebGPU) ${surface.timings.finish.toFixed(0)} ms` + memory());
        }
        return surface;
    }

    /**
     * Each atom's colour (RGBA, 4 per atom of `records`) from this representation's colour rules, as
     * M2T applies them (ColorScheme::colorForAtom): in order, the last rule whose selection holds the
     * atom wins, and an atom no rule selects is white. Each rule as it is sent to Coot - its CID and
     * colour, or a multi-colour rule's CID^colour list.
     */
    /**
     * Colour this representation again without rebuilding it - its colour rules, or the colour
     * blend and smoothing settings, changed - and say whether it could. Only a smooth surface made
     * from the atoms can: its vertex colours and hover shares are worked out again from the atoms
     * it kept (smoothColouring) and handed to its buffer, which uploads them on the next frame. No
     * Coot, no field, no worker. Anything else returns false, for the caller to redraw it.
     */
    async recolour(): Promise<boolean> {
        const state = this.smoothColouring;
        if (!state || !this.buffers?.length) return false;
        // Electrostatics colours from the M2T mesh's potential: that needs a redraw.
        if (this.colourRules?.length > 0 && this.colourRules[0].ruleType === "electrostatics") return false;
        const count = state.vertex.atom.length;
        const buffer = this.buffers.find(b => b.triangleColours?.[0]?.length === 4 * count);
        if (!buffer) return false;
        const atomColours = await this.smoothSurfaceAtomColours(state.records);
        // In slices (timeSlicing.ts), as when the surface was made: a large surface recolours without freezing the view.
        let colours = await runSliced(atomSurfaceColoursSliced(state.vertex, atomColours, smoothSurfaceSetting.colourBlend));
        if (smoothSurfaceSetting.colourSmoothing > 0) {
            state.neighbours ??= vertexNeighbours(state.indices, count);
            colours = await runSliced(smoothVertexColoursSliced(colours, state.neighbours, smoothSurfaceSetting.colourSmoothing));
        }
        // The opacity lives in the vertex colours' alpha (setNonCustomOpacity): kept through a recolour.
        if (this.nonCustomOpacity < 0.99) {
            for (let i = 3; i < colours.length; i += 4) colours[i] = this.nonCustomOpacity;
        }
        buffer.setVertexColours(colours);
        // Coloured per pixel: the atoms' new colours and the blend width, a few thousand entries.
        const field = buffer.fieldShading?.[0];
        if (field?.colouring) void setSurfaceColours(field, atomColours, smoothSurfaceSetting.colourBlend);
        // The hover's shares follow the blend width; owners and their codes stay what they were.
        const pickInfo = buffer.pick_info;
        if (pickInfo?.vertex_pick_points && pickInfo.owner_codes) {
            const shares = await runSliced(atomSurfaceInfluencesSliced(state.vertex, state.residueOf, smoothSurfaceSetting.colourBlend));
            const lists = await runSliced(influenceListsFromSharesSliced(pickInfo.vertex_pick_points, { stride: COLOUR_ATOMS, ...shares }, pickInfo.owner_codes));
            buffer.setInfluence({ weights: lists.weights, point_indexes: lists.point_indexes, index_offsets: lists.index_offsets });
        }
        this.parentMolecule.store.dispatch(setRequestDrawScene(true));
        return true;
    }

    async smoothSurfaceAtomColours(records: moorhen.AtomInfo[]): Promise<Float32Array> {
        const colours = new Float32Array(4 * records.length).fill(1);
        const index = new Map<number, number>();
        records.forEach((record, i) => index.set(record.serial, i));
        // Each selection's atoms come over from gemmi as objects - a few milliseconds a chain on a large
        // structure - so the browser gets a turn between them (timeSlicing.ts).
        let slice = performance.now();
        for (const rule of this.colourRules ?? []) {
            const pairs = rule.isMultiColourRule
                ? (rule.multiColourData ?? "").split("|").filter(Boolean).map(entry => entry.split("^"))
                : [[rule.cid, rule.color]];
            for (const [cid, hex] of pairs) {
                if (!cid || !hex) continue;
                if (performance.now() - slice > 10) {
                    await yieldToBrowser();
                    slice = performance.now();
                }
                const [r, g, b, a] = ColourRule.parseHexToRgba(hex);
                const found = await this.parentMolecule.gemmiAtomsForCid(cid);
                for (const atom of found) {
                    const i = index.get(atom.serial);
                    if (i !== undefined) colours.set([r / 255, g / 255, b / 255, a], 4 * i);
                }
            }
        }
        return colours;
    }

    /**
     * The atoms a smooth surface is made from, and their radii: everything in the selection - protein,
     * nucleic acids, glycans, ligands, modified residues - but water and monatomic ions (a residue of a
     * single atom other than hydrogen), hydrogens included; and ligands bound to the polymer, or the
     * others, left out if this representation says so (surfaceExcludeBondedLigands / FreeLigands). (M2T itself surfaces only the standard
     * amino acids when there are any.) Radii are M2T's united-atom radii where its table has the atom,
     * else by element (surfaceAtomRadius).
     */
    async smoothSurfaceAtoms(cidSelection?: string): Promise<{ atoms: SurfaceAtom[]; records: moorhen.AtomInfo[] }> {
        // The first model only, as M2T (MyMolecule::getModel); mol_name is the model number.
        const atoms = await this.parentMolecule.gemmiAtomsForCid(cidSelection || "/*/*/*/*", true);
        const all = atoms.filter(atom => atom.mol_name === atoms[0]?.mol_name);
        const isHydrogen = (atom: moorhen.AtomInfo) => ["H", "D"].includes(atom.element.trim().toUpperCase());
        const residueKey = (atom: moorhen.AtomInfo) => `${atom.chain_id}/${atom.res_no}/${atom.res_name}`;
        const heavyAtoms = new Map<string, number>();
        for (const atom of all) if (!isHydrogen(atom)) heavyAtoms.set(residueKey(atom), (heavyAtoms.get(residueKey(atom)) ?? 0) + 1);
        let chosen = all.filter(atom => !WATER_RESIDUES.has(atom.res_name.trim()) && (heavyAtoms.get(residueKey(atom)) ?? 0) > 1);
        // This representation's ligand options: bound ligands and the rest left out if asked
        // (MoorhenMolecule.ligandBonding). Polymer residues, modified ones included, always stay.
        if (this.surfaceExcludeBondedLigands || this.surfaceExcludeFreeLigands) {
            if (!this.parentMolecule.ligandBonding) await this.parentMolecule.updateLigands();
            const covalent = new Map((this.parentMolecule.ligandBonding ?? []).map(ligand => [ligand.cid, ligand.covalent]));
            chosen = chosen.filter(atom => {
                const bound = covalent.get(`/${atom.mol_name}/${atom.chain_id}/${atom.res_no}(${atom.res_name})`);
                if (bound === undefined) return true;
                return bound ? !this.surfaceExcludeBondedLigands : !this.surfaceExcludeFreeLigands;
            });
        }
        return {
            atoms: chosen.map(atom => ({ x: atom.x, y: atom.y, z: atom.z, r: surfaceAtomRadius(atom.name, atom.res_name, atom.element) })),
            records: chosen,
        };
    }

    /**
     * Get arguments passed to libcoot API to obtain bond representations
     * @param {string} name - The name of the representation style
     * @returns {any[]} An array of arguments passed to libcoot API
     */
    /**
     * The bond arguments, in the order coot's get_bonds_mesh_instanced takes them:
     * mode, isDark, bondWidth, atomRadius, showAniso, showOrtep, showAnisoAsEmpty,
     * drawHydrogens, smoothness.
     *
     * Nine, not eight. This was annotated as an eight-tuple and cast to it, so the extra one
     * was invisible to the compiler - and a consumer that spread it into a function expecting
     * eight had every later argument arrive one place early, with no error anywhere. That is
     * what stopped bonds, spheres, CAs and ligands exporting as glTF.
     */
    getBondArgs(name: string): [string, boolean, number, number, boolean, boolean, boolean, boolean, number] {
        const bondSettings: (string | boolean | number)[] = [
            name === "VdwSpheres" ? "VDW-BALLS" : name === "CAs" ? "CA+LIGANDS" : "COLOUR-BY-CHAIN-AND-DICTIONARY",
            this.parentMolecule.isDarkBackground,
        ];
        if (this.useDefaultBondOptions) {
            bondSettings.push(
                name === "ligands" || name === "CAs"
                    ? this.parentMolecule.defaultBondOptions.width * 1.5
                    : this.parentMolecule.defaultBondOptions.width,
                name === "ligands" || name === "CAs"
                    ? this.parentMolecule.defaultBondOptions.atomRadiusBondRatio * 1.5
                    : this.parentMolecule.defaultBondOptions.atomRadiusBondRatio,
                this.parentMolecule.defaultBondOptions.showAniso,
                this.parentMolecule.defaultBondOptions.showOrtep,
                false,
                this.parentMolecule.defaultBondOptions.showHs,
                this.parentMolecule.defaultBondOptions.smoothness
            );
        } else {
            bondSettings.push(
                name === "ligands" || name === "CAs" ? this.bondOptions.width * 1.5 : this.bondOptions.width,
                name === "ligands" || name === "CAs" ? this.bondOptions.atomRadiusBondRatio * 1.5 : this.bondOptions.atomRadiusBondRatio,
                this.bondOptions.showAniso,
                this.bondOptions.showOrtep,
                false,
                this.bondOptions.showHs,
                this.bondOptions.smoothness
            );
        }
        return bondSettings as [string, boolean, number, number, boolean, boolean, boolean, boolean, number];
    }

    /**
     * Get bond representation buffers for a particular CID selection
     * @param {string} name - The name of the representation style
     * @param {string} cid - The CID selection for this representation
     * @returns {libcootApi.InstancedMeshJS[]} The representation buffers
     */
    async getCootSelectionBondBuffers(name: string, cid: null | string): Promise<PickableMesh[]> {
        const drawMissingLoops = this.parentMolecule.store.getState().sceneSettings.drawMissingLoops;
        console.log("getCootSelectionBondBuffers", drawMissingLoops);
        const bondArgs = this.getBondArgs(name);
        let meshCommand: Promise<moorhen.WorkerResponse<libcootApi.InstancedMeshJS>>;
        const returnType = name === "VdwSpheres" ? "instanced_mesh_perfect_spheres" : "instanced_mesh";

        if (name === "ligands") {
            this.cid =
                this.parentMolecule.ligands.length > 0 ? this.parentMolecule.ligands.map(ligand => ligand.cid).join("||") : this.ligandsCid;
        }

        if (typeof cid !== "string" || cid === "/*/*/*/*") {
            meshCommand = this.commandCentre.cootCommand(
                {
                    returnType: returnType,
                    command: "get_bonds_mesh_instanced",
                    commandArgs: [this.parentMolecule.molNo, ...bondArgs],
                },
                false
            );
        } else {
            meshCommand = this.commandCentre.cootCommand(
                {
                    returnType: returnType,
                    command: "get_bonds_mesh_for_selection_instanced",
                    commandArgs: [this.parentMolecule.molNo, cid, ...bondArgs],
                },
                false
            );
        }

        const response = await meshCommand;
        const objects = [{ ...response.data.result.result, pick_info: {} }];
        return objects
    }

    /**
     * Draw molecule representations for the symmetry mates
     */
    drawSymmetry() {
        if (this.parentMolecule.symmetryMatrices && this.buffers && this.styleHasSymmetry) {
            this.buffers.forEach((displayObject: moorhen.DisplayObject) => {
                // Only meshes: text-label and image records ride along in buffers, frozen by the store.
                if (!("bufferTypes" in displayObject)) return;
                displayObject.symmetryMatrices = this.parentMolecule.symmetryMatrices;
                displayObject.updateSymmetryAtoms();
            });
        }
    }

    /**
     * The models drawn by the parent molecule's visible atom-level representations, so a highlight
     * lands only on atoms that are on screen. A representation restricted to "/2/*" contributes
     * model 2; one with a wildcard, empty or chain-first model field shows every model, and "*"
     * is returned.
     * @returns {string[]} Model numbers, or ["*"] for all models
     */
    getDisplayedModels(): string[] {
        const models = new Set<string>();
        for (const representation of this.parentMolecule?.representations ?? []) {
            if (!representation.visible || !ATOM_LEVEL_STYLES.includes(representation.style)) {
                continue;
            }
            for (const part of (representation.cid ?? "").split("||")) {
                const trimmed = part.trim();
                const model = trimmed.split("/")[1];
                if (!trimmed.startsWith("/") || !/^\d+$/.test(model ?? "")) {
                    return ["*"];
                }
                models.add(model);
            }
        }
        return models.size > 0 ? [...models] : ["*"];
    }

    /**
     * Get representation buffers corresponding with the residue highlight representation
     * @param {string} selectionString - The CID selection
     * @param {number[]} colour - The colour for the highlight
     * @param {boolean} [isResidueRange=false] - Indicates whether the CID selection consists of a residue range (e.g. //A/1-10)
     * @returns {object[]} Representation buffers for the residue highlight
     */
    async getResidueHighlightBuffers(selectionString: string, colour: number[], isResidueRange: boolean = false) : Promise<PickableMesh[]> {
        if (typeof selectionString !== "string") {
            return [];
        }

        let modifiedSelection: string;
        if (isResidueRange) {
            modifiedSelection = selectionString;
        } else {
            const resSpec: moorhen.ResidueSpec = cidToSpec(selectionString);
            const atomName = this.parentMolecule.isLigand ? resSpec.atom_name : "*";
            const altConf = resSpec.alt_conf === "" ? "" : `:${resSpec.alt_conf}`;
            // The model field of the hovered CID can't be trusted - the sequence viewer writes the
            // molecule number there - so the models come from what is actually on screen instead.
            modifiedSelection = this.getDisplayedModels()
                .map(model => `/${model}/${resSpec.chain_id}/${resSpec.res_no}-${resSpec.res_no}/${atomName}${altConf}`)
                .join("||");
        }

        const selectedGemmiAtoms = await this.parentMolecule.gemmiAtomsForCid(modifiedSelection);
        const atomColours = {};
        selectedGemmiAtoms.forEach(atom => {
            atomColours[`${atom.serial}`] = colour;
        });
        const sphere_size = 0.3;
        //const objects = [{mesh:gemmiAtomsToCirclesSpheresInfo(selectedGemmiAtoms, sphere_size, "PERFECT_SPHERES", atomColours),pick_info:{}}];
        const objects = [{ ...gemmiAtomsToCirclesSpheresInfo(selectedGemmiAtoms, sphere_size, "PERFECT_SPHERES", atomColours), pick_info: {} }]
        objects.forEach(object => {
            object["clickTol"] = 1e-6;
            object["isHoverBuffer"] = true;
        });
        return objects
    }

    /**
     * Get representation buffers for the contact dots representation
     * @param {string} cid - The CID selection for this representation
     * @returns {libcootApi.InstancedMeshJS[]} The representation buffers
     */
    async getCootContactDotsCidBuffers(cid: string) : Promise<PickableMesh[]>{
        try {
            const response = (await this.commandCentre.cootCommand(
                {
                    returnType: "instanced_mesh",
                    command: "contact_dots_for_ligand",
                    commandArgs: [this.parentMolecule.molNo, cid, this.bondOptions.smoothness],
                },
                false
            )) as moorhen.WorkerResponse<libcootApi.InstancedMeshJS>;
            const objects = [{ ...response.data.result.result, pick_info: {} }];
            return objects;
        } catch (err) {
            console.log(err);
            return []
        }
    }

    /**
     * Get representation buffers for lines between pairs of atoms
     * @param {moorhen.AtomInfo[]} gemmiAtomPairs - An array describing the atom pairs
     * @param {number[]} colour - The colour for the lines
     * @param {boolean} [labelled=false] - Indicates whether the representation should include labels with the distance between the atom pairs
     * @returns {libcootApi.InstancedMeshJS[]} The representation buffers
     */
    getGemmiAtomPairsBuffers(
        gemmiAtomPairs: [
            { x: number; y: number; z: number; serial: number | string },
            { x: number; y: number; z: number; serial: number | string },
        ][],
        colour: number[],
        labelled: boolean = false,
        NEF?
    ): PickableMesh[] {
        const atomColours = {};
      
        gemmiAtomPairs.forEach(atom => {
        atomColours[`${atom[0].serial}`] = colour;
        atomColours[`${atom[1].serial}`] = colour;
        });
        const objects = [{...gemmiAtomPairsToCylindersInfo(gemmiAtomPairs, 0.07, atomColours, labelled),pick_info:{}}]
        // const objects = [gemmiAtomPairsToCylindersInfo(gemmiAtomPairs, 0.07, atomColours, labelled)];
        return objects;
    }

    /**
     * Get representation buffers for the bloboids representation: an ellipsoid for each chain,
     * showing where its atoms are (wasm_src/bloboids.hh), in the colours this representation's
     * colour rules give the chain - passed to Coot with the request, rather than set on the
     * molecule as for bonds (applyColourRules), as a blob is coloured whole.
     * @param {string} cid - The CID selection for this representation
     * @returns {libcootApi.SimpleMeshJS[]} The representation buffers
     */
    async getBloboidsBuffers(cid: string): Promise<PickableMesh[]> {
        const colours = (this.colourRules ?? []).flatMap(rule => rule.getUserDefinedColours());
        try {
            const response = (await this.commandCentre.cootCommand(
                {
                    returnType: "mesh",
                    command: "shim_draw_bloboids",
                    commandArgs: [this.parentMolecule.molNo, cid, colours],
                },
                false
            )) as moorhen.WorkerResponse<libcootApi.InstancedMeshJS>;
            return [{ ...response.data.result.result, pick_info: {} }];
        } catch (err) {
            console.log(err);
            return [];
        }
    }

    /**
     * Get representation buffers for the glycoblocks representation
     * @param {string} cid - The CID selection for this representation
     * @returns {libcootApi.InstancedMeshJS[]} The representation buffers
     */
    async getGlycoBlockBuffers(cid: string) : Promise<PickableMesh[]>{
        try {
            const response = (await this.commandCentre.cootCommand(
                {
                    returnType: "instanced_mesh",
                    command: "DrawGlycoBlocks",
                    commandArgs: [this.parentMolecule.molNo, cid],
                },
                false
            )) as moorhen.WorkerResponse<libcootApi.InstancedMeshJS>;
            const objects = [{...response.data.result.result,pick_info:{}}];
            return objects;
        } catch (err) {
            console.log(err);
            return []
        }
    }

    /**
     * Get representation buffers for the H-bonds representation
     * @param {string} cid - The CID selection for this representation
     * @param {boolean} [labelled=false] - Indicates whether the representation should include labels with the distance between the atom pairs
     * @returns {libcootApi.InstancedMeshJS[]} The representation buffers
     */
    async getHBondBuffers(cid: string, labelled: boolean = false) : Promise<PickableMesh[]> {
        const hBonds = [];
        const splitHBondedToCids = cid.split("||");
        for (let isplit = 0; isplit < splitHBondedToCids.length; isplit++) {
            const response = await this.commandCentre.cootCommand(
                {
                    returnType: "vector_hbond",
                    command: "get_h_bonds",
                    commandArgs: [this.parentMolecule.molNo, splitHBondedToCids[isplit], false],
                },
                false
            );
            const splitHBonds = response.data.result.result;
            hBonds.push(...splitHBonds);
        }

        const selectedGemmiAtomsPairs = hBonds.map(hbond => {
            const donor = hbond.donor;
            const acceptor = hbond.acceptor;

            const donorAtomInfo: { x: number; y: number; z: number; serial: number | string } = {
                x: donor.x,
                y: donor.y,
                z: donor.z,
                serial: donor.serial,
            };

            const acceptorAtomInfo: { x: number; y: number; z: number; serial: number | string } = {
                x: acceptor.x,
                y: acceptor.y,
                z: acceptor.z,
                serial: acceptor.serial,
            };

            const pair: [
                { x: number; y: number; z: number; serial: number | string },
                { x: number; y: number; z: number; serial: number | string },
            ] = [donorAtomInfo, acceptorAtomInfo];
            return pair;
        });

        return this.getGemmiAtomPairsBuffers( selectedGemmiAtomsPairs, [0.7, 0.2, 0.7, 1.0], labelled);
    }

    /**
     * Get representation buffers for the ligand validation representation
     * @param {string} cid - The CID selection for this representation
     * @returns {libcootApi.InstancedMeshJS[]} The representation buffers
     */
    async getLigandValidationBuffers(cid: string) : Promise<PickableMesh[]>{
        const response = (await this.commandCentre.cootCommand(
            {
                returnType: "mesh",
                command: "get_mesh_for_ligand_validation_vs_dictionary",
                commandArgs: [this.parentMolecule.molNo, cid],
            },
            false
        )) as moorhen.WorkerResponse<libcootApi.InstancedMeshJS>;
        try {
            const objects = [{...response.data.result.result,pick_info:{}}];
            return objects;
        } catch (err) {
            console.log(err);
        }
    }

    /**
     * Get representation buffers for the chem. feat. representation
     * @param {string} cid - The CID selection for this representation
     * @returns {libcootApi.InstancedMeshJS[]} The representation buffers
     */
    async getCootChemicalFeaturesCidBuffers(cid: string) : Promise<PickableMesh[]>{
        const response = (await this.commandCentre.cootCommand(
            {
                returnType: "mesh",
                command: "get_chemical_features_mesh",
                commandArgs: [this.parentMolecule.molNo, cid],
            },
            false
        )) as moorhen.WorkerResponse<libcootApi.InstancedMeshJS>;
        try {
            const objects = [{...response.data.result.result,pick_info:{}}];
            return objects;
        } catch (err) {
            console.log(err);
        }
    }

    /**
     * Get representation buffers for the meta-balls representation
     * @param {string} cid - The CID selection for this representation
     * @returns {libcootApi.SimpleMeshJS[]} The representation buffers
     */
    async getMetaBallBuffers(cid: string) : Promise<PickableMesh[]>{
        if (gpuMetaBallsSetting.enabled) {
            try {
                const objects = await this.getMetaBallBuffersOnGpu(cid);
                if (objects) return objects;
            } catch (err) {
                console.warn("GPU MetaBalls failed; making them with Coot instead.", err);
            }
        }
        const response = (await this.commandCentre.cootCommand(
            {
                returnType: "PickableMeshPerm",
                command: "DrawMoorhenMetaBalls",
                commandArgs: [this.parentMolecule.molNo, cid, METABALLS_GRID_SIZE, METABALLS_RADIUS, METABALLS_ISO_LEVEL, 4],
            },
            false
        )) as moorhen.WorkerResponse<{mesh:libcootApi.SimpleMeshJS,pick_info:{pick_points:number[][]}}>;
        const objects = [{ ...response.data.result.result.mesh, pick_info: response.data.result.result.pick_info }];
        return objects;
    }

    /**
     * The same MetaBalls mesh made with WebGPU compute: Coot supplies the spheres, as it does for
     * DrawMoorhenMetaBalls, and the field, marching cubes and per-vertex pass run on the GPU.
     * Null when WebGPU is not available. See WebGPUComponents/metaballs.
     */
    async getMetaBallBuffersOnGpu(cid: string) : Promise<PickableMesh[] | null>{
        const generator = await sharedGpuMetaBalls();
        if (!generator) return null;
        const started = performance.now();
        const response = (await this.commandCentre.cootCommand(
            {
                returnType: "instanced_mesh_perfect_spheres",
                command: "get_bonds_mesh_for_selection_instanced",
                commandArgs: [this.parentMolecule.molNo, cid, ...METABALLS_SPHERE_ARGS],
            },
            false
        )) as moorhen.WorkerResponse<libcootApi.InstancedMeshJS>;
        const spheresMs = performance.now() - started;
        const { input, pickPoints } = metaballsInputFromSpheres(response.data.result.result as never, METABALLS_RADIUS);
        const mesh = await generator.generate(input, {
            gridSize: METABALLS_GRID_SIZE, isoLevel: METABALLS_ISO_LEVEL, splitField: gpuMetaBallsSetting.splitField, pickable: true,
        });
        const grid = mesh.grid ? mesh.grid.n.join("x") : "none";
        const t = mesh.timings;
        const other = t.totalMs - t.setupMs - t.encodeMs - t.waitMs - t.copyMs;
        console.debug(`GPU MetaBalls: ${pickPoints.length} points, grid ${grid}, ${mesh.positions.length / 3} vertices, ` +
            `${mesh.indices.length / 3} triangles; spheres from Coot ${spheresMs.toFixed(0)} ms, ` +
            `GPU ${t.totalMs.toFixed(0)} ms in ${t.slabs} slab(s), ${t.field ?? "no"} field: ` +
            `setup ${t.setupMs.toFixed(0)}, encode ${t.encodeMs.toFixed(0)}, wait ${t.waitMs.toFixed(0)}, ` +
            `copy ${t.copyMs.toFixed(0)}, other ${other.toFixed(0)}` + (t.retries ? `, ${t.retries} retry(s)` : ""));
        // Read back after the mesh is made, so as not to hold it up.
        t.gpuMs?.then(gpuMs => {
            if (gpuMs) console.debug(`GPU MetaBalls, GPU time per kernel: ${Object.entries(gpuMs).map(([k, ms]) => `${k} ${ms.toFixed(1)}`).join(", ")}`);
        });
        const data = metaballsMeshData(mesh, pickPoints);
        return [data as unknown as PickableMesh];
    }

    /**
     * Get representation buffers for the rama-balls representation
     * @param {string} cid - The CID selection for this representation
     * @returns {libcootApi.SimpleMeshJS[]} The representation buffers
     */
    async getRamachandranBallBuffers() : Promise<PickableMesh[]> {
        const response = (await this.commandCentre.cootCommand(
            {
                returnType: "mesh",
                command: "get_ramachandran_validation_markup_mesh",
                commandArgs: [this.parentMolecule.molNo],
            },
            false
        )) as moorhen.WorkerResponse<libcootApi.SimpleMeshJS>;
        const objects = [{...response.data.result.result,pick_info:{}}];
        return objects;
    }

    /**
     * Get representation buffers for the gaussian surf. representation
     * @param {string} cid - The CID selection for this representation
     * @returns {libcootApi.InstancedMeshJS[]} The representation buffers
     */
    async getCootGaussianSurfaceBuffers(): Promise<PickableMesh[]> {
        const args = this.useDefaultGaussianSurfaceSettings ? this.parentMolecule.gaussianSurfaceSettings : this.gaussianSurfaceSettings;
        const response = (await this.commandCentre.cootCommand(
            {
                returnType: "mesh",
                command: "get_gaussian_surface",
                commandArgs: [this.parentMolecule.molNo, args.sigma, args.countourLevel, args.boxRadius, args.gridScale, args.bFactor],
            },
            false
        )) as moorhen.WorkerResponse<libcootApi.InstancedMeshJS>;
        try {
            const objects = [{ ...response.data.result.result, pick_info: {} }];
            if (objects.length > 0 && this.parentMolecule.gemmiStructure && !this.parentMolecule.gemmiStructure.isDeleted()) {
                const flippedNormalsObjects = objects.map(object => {
                    const flippedNormalsObject = { ...object };
                    flippedNormalsObject.idx_tri = object.idx_tri.map(element => element.map(subElement => subElement.reverse()));
                    return flippedNormalsObject;
                });
                //Empty existing buffers of this type
                return flippedNormalsObjects;
            }
        } catch (err) {
            console.log(err);
        }
    }

    /**
     * Get representation buffers for the cavities surf. representation
     * @returns {libcootApi.InstancedMeshJS[]} The representation buffers
     */
    async getCootCavities(): Promise<void> {
        try {
        const response = (await this.commandCentre.cootCommand(
            {
                returnType: "mesh_array",
                command: "get_cavities",
                commandArgs: [this.parentMolecule.molNo],
            },
            false
        )) as moorhen.WorkerResponse<libcootApi.SimpleMeshJS[]>;
            const meshes = response.data.result.result.map(object => {
                 const flippedNormalsObject = { ...object };
                 flippedNormalsObject.idx_tri = object.idx_tri.map(element => element.map(subElement => subElement.reverse()));
                 return flippedNormalsObject;
            });
            this.cavities = {index: 1, mesh: meshes };
        } catch (err) {
            console.log(err);
        }
    }

    async getCootCavitiesBuffers() {
        if (!this.cavities) {
            await this.getCootCavities();
        }
        if (this.cavities) {
            const _objects = this.cavities.mesh;
            const cavityIndex = this.cavities.index ?? 1;
            if (_objects.length > 0 && this.parentMolecule.gemmiStructure && !this.parentMolecule.gemmiStructure.isDeleted()) {

                let objects = [];
                if (cavityIndex === 0) {
                    objects = _objects;
                } else {
                    objects = [_objects[cavityIndex -1]];
                }
                // A cavity is one thing, so it is hovered and centred on as one thing: the
                // whole pocket lights up and centring goes to its middle rather than to
                // wherever on the surface the pointer happened to be. Everything needed for
                // that is in the vertices Coot already sent, so this asks libcoot for nothing.
                return objects.map(object => {
                    const pick_info = wholeMeshPickInfo(object.vert_tri?.[0]?.[0] ?? []);
                    return pick_info ? { ...object, pick_info } : object;
                });
            }
        }
    }
    /**
     * Get representation buffers for the molecule-wide contact dots representation
     * @returns {libcootApi.InstancedMeshJS[]} The representation buffers
     */
    async getCootContactDotsBuffers() : Promise<PickableMesh[]>{
        const response = (await this.commandCentre.cootCommand(
            {
                returnType: "instanced_mesh",
                command: "all_molecule_contact_dots",
                commandArgs: [this.parentMolecule.molNo, this.bondOptions.smoothness],
            },
            false
        )) as moorhen.WorkerResponse<libcootApi.InstancedMeshJS>;
        try {
            const objects = [{...response.data.result.result,pick_info:{}}];
            return objects;
        } catch (err) {
            console.log(err);
        }
    }

    /**
     * Get representation buffers for the molecule-wide rotamer dodec. representation
     * @returns {libcootApi.InstancedMeshJS[]} The representation buffers
     */
    async getRotamerDodecahedraBuffers() : Promise<PickableMesh[]>{
        const response = (await this.commandCentre.cootCommand(
            {
                returnType: "instanced_mesh_perm",
                command: "get_rotamer_dodecs_instanced",
                commandArgs: [this.parentMolecule.molNo],
            },
            false
        )) as moorhen.WorkerResponse<libcootApi.InstancedMeshJS>;
        try {
            const objects = [{...response.data.result.result,pick_info:{}}];
            return objects;
        } catch (err) {
            console.log(err);
        }
    }

    /**
     * Get representation buffers for the unit cell representation
     * @returns {object[]} The representation buffers
     */
    getUnitCellRepresentationBuffers() : PickableMesh[]{
        const unitCell = this.parentMolecule.gemmiStructure.cell;
        const lines = getCubeLines(unitCell);
        unitCell.delete();

        const objects = [{...gemmiAtomPairsToCylindersInfo(lines, 0.1, { unit_cell: [0.7, 0.4, 0.25, 1.0] }, false, 0, 99999, false),pick_info:{}}];

        return objects;
    }

    /**
     * Whether Coot needs this representation's colour rules only if it makes the mesh: the surfaces,
     * which are smooth surfaces coloured here from the atoms unless smooth surfaces are off, the
     * colouring is electrostatics, or the smooth surface fails - and then the rules go to Coot just
     * before it is asked (getM2TRepresentationBuffers), not with every draw.
     */
    get colourRulesOnDemand(): boolean {
        return M2T_SURFACE_REPRESENTATIONS.includes(this.style);
    }

    /**
     * Apply the colour rules associated with this molecule representation
     */
    async applyColourRules() {
        // Bloboids take their colours with the request (getBloboidsBuffers).
        if (!this.styleHasColourRules || this.style === "bloboids") {
            return;
        }

        await this.commandCentre.cootCommand(
            {
                message: "coot_command",
                command: "delete_colour_rules",
                returnType: "status",
                commandArgs: [this.parentMolecule.molNo],
            },
            false
        );

        if (this.colourRules?.length > 0) {
            if (this.styleIsCootBondRepresentation || this.styleIsCombinedRepresentation) {
                const colourObjectList: { cid: string; rgba: number[]; applyColourToNonCarbonAtoms: boolean }[] = [];
                this.colourRules.forEach(rule => {
                    colourObjectList.push(...rule.getUserDefinedColours());
                });
                await this.commandCentre.cootCommand(
                    {
                        message: "coot_command",
                        command: "shim_set_bond_colours",
                        returnType: "status",
                        // FIXME: Here we just take applyColourToNonCarbonAtoms from the first colour rule but this needs
                        // to be done in a colour by colour basis.
                        commandArgs: [this.parentMolecule.molNo, colourObjectList, colourObjectList[0].applyColourToNonCarbonAtoms],
                    },
                    false
                );
            }
            if (!this.styleIsCootBondRepresentation || this.styleIsCombinedRepresentation) {
                for (let colourRuleIndex = 0; colourRuleIndex < this.colourRules.length; colourRuleIndex++) {
                    const colourRule = this.colourRules[colourRuleIndex];
                    await colourRule.apply(this.style);
                }
            }
        }
    }

    /**
     * Export the current representation as a Wavefront Obj file
     * @returns {ArrayBuffer} - The contents of the obj file
     */
    async exportAsObj(): Promise<ArrayBuffer> {
        await this.applyColourRules();
        let gltfData: ArrayBuffer;
        if (this.styleIsCootBondRepresentation || this.styleIsCombinedRepresentation) {
            const bondArgs = this.getBondArgs(this.style);
            const state = this.parentMolecule.store.getState();
            const drawMissingLoops = state.sceneSettings.drawMissingLoops;
            const result = (await this.commandCentre.cootCommand(
                {
                    returnType: "string",
                    command: "shim_export_molecule_as_obj",
                    commandArgs: [this.parentMolecule.molNo, this.cid, ...bondArgs, drawMissingLoops],
                },
                false
            )) as moorhen.WorkerResponse<ArrayBuffer>;
            gltfData = result.data.result.result;
        } else if (this.styleIsM2tRepresentation || this.styleIsCombinedRepresentation) {
            const { m2tStyle, m2tSelection } = this.getM2tArgs(this.style, this.cid);
            const ssUsageScheme = this.getM2tSsUsageScheme();
            const result = (await this.commandCentre.cootCommand(
                {
                    returnType: "string",
                    command: "shim_export_molecular_representation_as_obj",
                    commandArgs: [this.parentMolecule.molNo, m2tSelection, "", m2tStyle, ssUsageScheme],
                },
                false
            )) as moorhen.WorkerResponse<ArrayBuffer>;
            gltfData = result.data.result.result;
        } else {
            console.warn(`Unable to export molecule representation of style ${this.style} as gltf`);
        }
        return gltfData;
    }

    /**
     * Export the current representation as a gltf binary file or Wavefront Obj file
     * @returns {ArrayBuffer} - The contents of the gltf binary file
     */
    async exportAsMeshFile(fileType: string): Promise<ArrayBuffer> {
        await this.applyColourRules();

        let gltfData: ArrayBuffer;
        /**
         * Whether this export needs its winding reversed and normals negated.
         *
         * Per path, not for everything, because Coot's generators do not agree with each other.
         * Measured on real exports: metaballs come out inside-out by the glTF convention (signed
         * volume -101.7), while M2T (+822.6) and coot bonds (+166.6) come out standard. Applying
         * one rule to all of them inverts whichever were already right - which is precisely what
         * a first attempt at this did to M2T, on the strength of a single sample that turned out
         * to be metaballs misread as a surface.
         *
         * Left false for any path not actually measured. Being faithful to a generator that is
         * already correct costs nothing; "correcting" one that was right breaks it.
         */
        let windingIsInverted = false;
        if (!(this.style === "MetaBalls") && (this.styleIsCootBondRepresentation || this.styleIsCombinedRepresentation)) {
            const bondArgs = this.getBondArgs(this.style);
            const state = this.parentMolecule.store.getState();
            const drawMissingLoops = state.sceneSettings.drawMissingLoops;
            const result = (await this.commandCentre.cootCommand(
                {
                    returnType: "string",
                    command: "shim_export_molecule_as_mesh_file",
                    commandArgs: [this.parentMolecule.molNo, this.cid, ...bondArgs, drawMissingLoops, fileType],
                },
                false
            )) as moorhen.WorkerResponse<ArrayBuffer>;
            gltfData = result.data.result.result;
        } else if (!(this.style === "MetaBalls") && (this.styleIsM2tRepresentation || this.styleIsCombinedRepresentation)) {
            const { m2tStyle, m2tSelection } = this.getM2tArgs(this.style, this.cid);
            const ssUsageScheme = this.getM2tSsUsageScheme();
            const result = (await this.commandCentre.cootCommand(
                {
                    returnType: "string",
                    command: "shim_export_molecular_representation_as_mesh_file",
                    commandArgs: [
                        this.parentMolecule.molNo, m2tSelection, "", m2tStyle, ssUsageScheme, fileType,
                        this.getWormResidueProperties(), this.getWormM2tIntParameters(),
                    ],
                },
                false
            )) as moorhen.WorkerResponse<ArrayBuffer>;
            gltfData = result.data.result.result;
        } else if (this.style === "MetaBalls") {
            const result = (await this.commandCentre.cootCommand(
                {
                    returnType: "string",
                    command: "shim_export_metaballs_as_mesh_file",
                    commandArgs: [this.parentMolecule.molNo, this.cid, 0.2, 0.67, 1.8, fileType],
                },
                false
            )) as moorhen.WorkerResponse<ArrayBuffer>;
            gltfData = result.data.result.result;
            // Measured: export_metaballs_as_gltf produces an inside-out mesh.
            windingIsInverted = true;
        } else {
            console.warn(`Unable to export molecule representation of style ${this.style} as mesh file`);
        }
        // Moorhen's glTF exports are inside-out by the glTF convention: Coot's meshes are wound
        // clockwise seen from outside, Moorhen compensates on screen by asking for "mesh_perm3",
        // and the exporters write the Coot mesh verbatim - so the compensation never reaches the
        // file. Corrected here rather than in Coot, whose meshes have assorted histories, and
        // here rather than in the worker, which is loaded as a classic script and so cannot
        // import a module.
        if (!gltfData) {
            // Silence here is the old behaviour and is hard to act on: the caller only does
            // `if (gltfData) doDownload(...)`, so a representation Coot cannot export produces
            // no file and no message. Whatever the reason, say so.
            console.warn(
                `Export of ${this.parentMolecule?.name ?? "molecule"} representation "${this.style}" ` +
                `as ${fileType} produced nothing. If the worker reported an exception it will be ` +
                `logged above this line.`
            );
            return gltfData;
        }
        return fileType === "gltf" && windingIsInverted ? correctExportedGltf(gltfData) : gltfData;
    }
}
