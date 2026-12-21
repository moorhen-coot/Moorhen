import { batch } from "react-redux";
import { correctExportedGltf } from "../gltfWinding";
import { appendOtherData, buildBuffers } from "../../WebGLgComponents/buildBuffers";
import type { DisplayBuffer } from "../../WebGLgComponents/displayBuffer";
import { setDisplayBuffers, setLabelBuffers, setRequestDrawScene } from "../../store/glRefSlice";
import { enqueueSnackbar } from "../../store/snackbarSlice";
import { gemmi } from "../../types/gemmi";
import { libcootApi } from "../../types/libcoot";
import { webGL } from "../../types/mgWebGL";
import { moorhen } from "../../types/moorhen";
import { ColourRule, ColourRuleType } from "../MoorhenColourRule";
import { createRepresentation, extractRepresentationParams, neighbourResidues, withCidModel } from "./RepresentationBuilder";
import type { BuildRepresentationParams, CreateRepresentationParams, RepresentationBackup } from "./RepresentationBuilder";
import { COOT_BOND_REPRESENTATIONS, M2T_REPRESENTATIONS, M2T_SURFACE_REPRESENTATIONS, MOORHEN_MESH_RESIDUE_TAG_KIND } from "../enums";
import { LINK_BOND_STYLES } from "./crossRepresentationLinks";
import { type DisplayBufferOwner, claimDisplayBuffers } from "./displayBufferOwners";
import { defaultWormOptions, wormM2tIntParameters, wormOptions, wormResidueProperties, wormResidueRadii } from "./wormRadii";
import { centreOnGemmiAtoms, cidToSpec, copyStructureSelection, countResiduesInSelection, gemmiAtomPairsToCylindersInfo, gemmiAtomsToCirclesSpheresInfo, getCubeLines, guid, hexToRGB } from "../utils";
import { ResidueSelectionRuleType } from "@/components/card/MoleculeCard/addRepresentation/components/ResidueSelectionSection";
import { CommandCentre } from "@/InstanceManager/CommandCentre";
import type { MeshFileType, WorkerWrapper } from "@/InstanceManager/CommandCentre/WorkerWrapper";
import type { WorkerCommandOptions } from "@/InstanceManager/CommandCentre/WorkerQueue";
import { LatestRun } from "@/InstanceManager/CommandCentre/LatestRun";
import { CommandSquashedError, isMissingCootFunction } from "@/InstanceManager/CommandCentre/CootCommandError";
import { clampFade, isFaded } from "../../WebGLgComponents/objectFade";
import { wholeMeshPickInfo } from "../../WebGLgComponents/wholeMeshPick";
import { type OwnedMeshPickInfo, type OwnerNumbering, newOwnerNumbering, ownedMeshPickInfo, ownedMeshPickInfoSliced } from "../../WebGLgComponents/ownedMeshPick";
import { reassignNucleotideOwners } from "../../WebGLgComponents/nucleotideOwners";
import { addGlycoBlockLabelTextures } from "../glycoBlockLabels";
import { RibbonBuildOptions, RibbonBuildResult, atomKey, buildRibbonMesh, recolourRibbonVertices, ribbonOwnerColours } from "../ribbons/ribbonBuilder";
import { RibbonWorkerSuperseded, buildRibbonMeshInBackground } from "../ribbons/ribbonWorkerClient";
import { AnalyticSurfaceSuperseded, buildAnalyticSurfaceInBackground, dropAnalyticSurfaceBuilds } from "../analyticSurface/analyticSurfaceClient";
import { RibbonShape, RibbonStyle, defaultRibbonStyle } from "../ribbons/ribbonGeometry";
import { exportRibbonMesh } from "../ribbons/ribbonExport";
import { NUCLEOTIDE_BASE_STYLES, type NucleotideBaseStyle } from "../ribbons/ribbonBases";

/** Styles drawn by Moorhen's own ribbons (utils/ribbons): the ribbon, the worm, and nucleotide bases on their own */
const OWN_RIBBON_STYLES = ["CRs", "Worm", "DishyBases"];
import {
    SS_USAGE_CALCULATED,
    SS_USAGE_MOORHEN,
    SS_USAGE_NONE,
    ribbonSecondaryStructure,
    ribbonSecondaryStructureKey,
    ribbonSettings,
    ribbonTraceForAtoms,
    traceModels,
} from "../ribbons/moorhenRibbons";
import type { RibbonTrace } from "../ribbons/ribbonTrace";
import { type RibbonSecondaryStructurePolicy, defaultRibbonSecondaryStructurePolicy } from "../secondaryStructure/ribbonPolicy";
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
import { type AtomColourRule, colourAtomsByRules } from "../colourRuleAtoms";
import { type BondArgs, drawOwnBonds, ownBondsDraw, selectedSections } from "../bonds/moorhenBonds";
import { residueKeyOf } from "../drawnResidues";
import { influencePick } from "../../WebGLgComponents/influencePick";

/**
 * A MetaBalls mesh picked exactly, by its triangles (influencePick.ts), rather than by its atoms alone: so that its face,
 * in front, beats the bonds inside it.
 */
const withInfluencePick = (object: PickableMesh): PickableMesh => {
    const mesh = object as unknown as { vert_tri?: ArrayLike<number>[][]; pick_info?: Record<string, unknown> };
    const info = mesh.pick_info;
    const positions = mesh.vert_tri?.[0]?.[0];
    const ends = info?.influence_index_offsets as ArrayLike<number> | undefined;
    const points = info?.influence_point_indexes as ArrayLike<number> | undefined;
    const weights = info?.influence_weights as ArrayLike<number> | undefined;
    if (!info || !positions || !ends || !points || !weights || info.pick_exact) return object;
    const exact = influencePick(positions, ends, points, weights);
    return exact ? ({ ...object, pick_info: { ...info, ...exact } } as PickableMesh) : object;
};

/** What a buffer's pick_info carries of the residue selection: own bonds' sections, or a mesh's owners */
type SelectionMarks = {
    section_tags?: string[];
    selected_sections?: Int32Array | null;
    pick_point_tags?: string[];
    pick_tag_kind?: string;
    influence?: unknown;
    pending_influence?: unknown;
    selected_owners?: Int32Array | null;
};

/** A ribbon's or surface's owners (its pick points' residue CIDs), when it is lit through their weights; else null */
const meshSelectionOwners = (pickInfo: SelectionMarks | undefined): string[] | null =>
    pickInfo?.pick_point_tags && pickInfo.pick_tag_kind === MOORHEN_MESH_RESIDUE_TAG_KIND && !pickInfo.section_tags
    && (pickInfo.influence || pickInfo.pending_influence) ? pickInfo.pick_point_tags : null;

/**
 * For the catches that turn a failed mesh into an empty one: a mesh read squashed by a newer draw of the same
 * representation is not a failure, and must stop this (stale) draw rather than let it draw nothing (see LatestRun).
 */
const rethrowIfSquashed = (err: unknown): void => {
    if (err instanceof CommandSquashedError) throw err;
};

/**
 * The options a draw passes down: its LatestRun's (squash key), and which draw of the representation it is, so that
 * the draw can stop where a newer one has started (see MoleculeRepresentation.throwIfStale).
 */
/**
 * `excludedSelections`: what this draw leaves out in place of the molecule's hidden residues (a residue
 * environment's background leaves out its focus residues). Passed down, not set on the molecule, which other representations - drawn
 * meanwhile, some without its colour-state turn - read too.
 */
type DrawOptions = WorkerCommandOptions & { drawGeneration?: number; excludedSelections?: string[] };


/**
 * A bond representation has been drawn, shown, hidden, cleared or made more or less opaque, which
 * can change the links drawn between it and the others: ask its molecule to look again. The
 * molecule waits a moment and looks once, so a redraw (which clears and then builds) asks twice
 * and costs one.
 *
 * So does one that held an end of a link at the molecule's last look, whatever its style is now:
 * editing a representation changes its style in place, and a CBs representation turned into
 * MetaBalls has stopped holding its end - but would not say so if only bond styles reported.
 * Other representations (and the molecule's own hover, selection and environment layers, which
 * redraw constantly) stay quiet.
 *
 * A function, not a method: the representation methods that call it are also called on plain
 * objects shaped like a representation (tests do, through the prototype), which have no methods
 * of their own and may have no molecule.
 */
const notifyCrossRepresentationLinks = (representation: {
    style?: string;
    uniqueId?: string;
    parentMolecule?: {
        scheduleCrossRepresentationLinksUpdate?: () => void;
        crossRepresentationLinkParticipants?: Set<string>;
    } | null;
}) => {
    const molecule = representation.parentMolecule;
    if (!molecule) return;
    const isBondStyle = !!representation.style && LINK_BOND_STYLES.includes(representation.style);
    const heldALinkEnd = !!representation.uniqueId && !!molecule.crossRepresentationLinkParticipants?.has(representation.uniqueId);
    if (isBondStyle || heldALinkEnd) {
        molecule.scheduleCrossRepresentationLinksUpdate?.();
    }
};

/** The molecule's lock on its colour state in Coot (MoorhenMolecule.withCootColourState), or none for one without it. */
const withCootColourState = <T,>(molecule: { withCootColourState?: <U>(work: () => Promise<U>) => Promise<U> } | null | undefined, work: () => Promise<T>): Promise<T> =>
    molecule?.withCootColourState ? molecule.withCootColourState(work) : work();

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
    /** Internal: links between two bond representations (see crossRepresentationLinks.ts). */
    | "crossRepresentationLinks"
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
    nucleotideRibbonStyle: NucleotideBaseStyle;
    dishStyleAngularSampling: number;
    /**
     * Where the ribbons' secondary structure comes from: 0 the file's HELIX and SHEET records, 1 none, 2 calculated by
     * Coot (MMDB), 3 calculated by Moorhen (DSSP's definitions; src/utils/secondaryStructure) - the default.
     */
    ssUsageScheme: number;
    /**
     * Draw 3-10 and pi helices as helix (the default; an older session does not say, and gets it) rather than as coil.
     * Only for Moorhen's own secondary structure (ssUsageScheme 3).
     */
    ribbonStyle310AndPiAsHelix?: boolean;
    /** Cross section of helices and strands in Moorhen's own ribbons: "rounded", "square" or "piped" (a tube down each edge) */
    ribbonStyleHelixShape?: RibbonShape;
    ribbonStyleStrandShape?: RibbonShape;
    /** Optional colours ("#rrggbb", "" for none) of the inside face of helices and the edges of helices and strands */
    ribbonStyleHelixInsideColour?: string;
    ribbonStyleHelixEdgeColour?: string;
    ribbonStyleStrandEdgeColour?: string;
};

/** The ribbon cross sections and colours not sent to Coot (applyM2tParams) */
export const defaultRibbonLookParams = (): Pick<
    m2tParameters,
    | "ribbonStyleHelixShape"
    | "ribbonStyleStrandShape"
    | "ribbonStyleHelixInsideColour"
    | "ribbonStyleHelixEdgeColour"
    | "ribbonStyleStrandEdgeColour"
> => ({
    ribbonStyleHelixShape: "rounded",
    ribbonStyleStrandShape: "rounded",
    ribbonStyleHelixInsideColour: "",
    ribbonStyleHelixEdgeColour: "",
    ribbonStyleStrandEdgeColour: "",
});

const RIBBON_SHAPES: readonly RibbonShape[] = ["rounded", "square", "piped"];

/** A ribbon shape parameter as a RibbonShape, "rounded" for anything else (older sessions have none) */
const ribbonShapeOf = (value: unknown): RibbonShape => (RIBBON_SHAPES.includes(value as RibbonShape) ? (value as RibbonShape) : "rounded");

/** A "#rrggbb" colour parameter as rgba in 0..1, null for "" or anything that is not one */
const ribbonColourOf = (value: unknown): number[] | null => {
    if (typeof value !== "string") return null;
    const m = /^#?([0-9a-f]{2})([0-9a-f]{2})([0-9a-f]{2})$/i.exec(value.trim());
    return m ? [parseInt(m[1], 16) / 255, parseInt(m[2], 16) / 255, parseInt(m[3], 16) / 255, 1] : null;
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

/**
 * Coot's bonds mesh without its markup (its cis peptides): the second part of every per-part array, after the bonds'
 * (CootWorker's instancedMeshToMeshData puts it there). A mesh with one part is returned as it is.
 */
const withoutCootMarkup = <T extends { prim_types?: unknown[] }>(mesh: T): T => {
    const parts = mesh?.prim_types?.length ?? 0;
    if (parts < 2) return mesh;
    const out = { ...mesh } as Record<string, unknown>;
    for (const [key, value] of Object.entries(mesh)) {
        if (Array.isArray(value) && value.length === parts) out[key] = value.slice(0, 1);
    }
    return out as T;
};

export class MoleculeRepresentation implements DisplayBufferOwner {
    uniqueId: string;
    /**
     * What made this representation, for the code that made it to find it again; null for one
     * made by hand. Saved and restored with it (backup(), sessions, scenes). The radial menu's
     * side chains are "radial-menu:side-chains" (radial-menu/actions/sideChains.ts): one
     * representation per molecule whose CID grows and shrinks as side chains are shown and hidden.
     */
    tag: string | null = null;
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
    /** How solid the whole representation is drawn, 0 to 1, on top of its own opacity. See setFade. */
    fade: number;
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
    /**
     * What Moorhen's own ribbons, worm or bases keep to be coloured again without being rebuilt (recolour): the trace
     * they were built from, each owner's residue and colour, and each vertex's owner and region mix
     * (RibbonMesh.regionMix). Null for anything else.
     */
    ribbonColouring: {
        trace: RibbonTrace;
        ownerResidues: Uint32Array;
        ownerColours: Float32Array;
        vertexOwners: Uint32Array;
        regionMix?: Float32Array;
    } | null = null;
    smoothColouring: {
        records: moorhen.AtomInfo[];
        residueOf: Int32Array;
        vertex: VertexAtoms;
        indices: Uint32Array;
        neighbours?: { indices: ArrayLike<number>; count: Int32Array };
    } | null = null;
    /**
     * What made the surface last drawn: Moorhen's analytic surface, its smooth surface, or M2T. Null
     * for anything but a surface.
     */
    surfaceKind: "analytic" | "smooth" | "m2t" | null = null;
    /** How many times buffers have been built: changes whenever what is drawn may have. */
    buildCount: number = 0;

    /** The worker commands, through the parent molecule's Moorhen instance */
    private get workerCommand(): WorkerWrapper {
        return this.parentMolecule.moorhenInstance.workerCommand;
    }

    private _drawRun: LatestRun | null = null;

    /** Counts the draws started (draw and redraw), so that a draw can tell whether a newer one has started since */
    private drawGeneration = 0;

    /**
     * Taken out of its molecule (discard), for good: it is never drawn again, and a draw that was running has nothing
     * to report. Whoever still holds it from before - a loop that redraws or shows a molecule's representations one
     * after another, across an await; an edit card left open - asks for nothing by drawing it. Before, such a draw
     * brought it back: its mesh was on screen for a representation neither its molecule nor the store listed, so no
     * card led to it and no scene switch took it away.
     */
    private discarded = false;

    /** Draws numbered below this were started before the representation was discarded: they build nothing. */
    private discardedBefore = 0;

    /**
     * Names this representation's draws to the surface worker. Its own, which uniqueId is not: a scene gives a
     * representation it rebuilds the id of the one it replaces, and swaps ids between the ones it keeps, and the
     * worker would then take the newcomer's first draw for an old one of the other's.
     */
    private readonly surfaceBuildKey = guid();

    /**
     * Stop a draw a newer draw of this representation has made pointless, before it asks the worker for anything
     * more: its LatestRun then settles it as the newer draw settles. Without this, a slider dragged across a big
     * molecule queued every value's colour rules, parameters and meshes, and the worker worked through all of them
     * (the long "Please wait"): only meshes can be squashed in the queue, never the setters each draw sends first.
     * Does nothing for a call that is not part of a draw (no generation) or of one without a squash key.
     */
    private throwIfStale(options?: DrawOptions): void {
        if (options?.squashKey && options.drawGeneration !== undefined && options.drawGeneration !== this.drawGeneration) {
            throw new CommandSquashedError("draw", options.squashKey);
        }
    }

    /**
     * A draw that stops because its representation was discarded meanwhile has drawn nothing, as asked: it settles
     * quietly, rather than failing whoever asked for it.
     */
    private async unlessDiscarded(drawn: Promise<void>): Promise<void> {
        try {
            await drawn;
        } catch (err) {
            if (!this.discarded) throw err;
        }
    }

    /**
     * This representation is leaving its molecule: its buffers are deleted, and a draw still running builds none.
     * deleteBuffers alone leaves such a draw to finish, and its mesh - a surface takes seconds - was then put on
     * screen for a representation that was gone, where nothing could take it away again.
     */
    discard() {
        this.discarded = true;
        // A draw still running is now an old one: it stops at its next step (throwIfStale), or when its mesh
        // arrives (dropMeshIfDiscarded)
        this.discardedBefore = ++this.drawGeneration;
        dropAnalyticSurfaceBuilds(this.surfaceBuildKey);
        this.deleteBuffers();
    }

    /**
     * Stop a draw whose representation was discarded while its mesh was being made, before it builds anything. The
     * mesh is dropped, and what it holds on the GPU (a smooth surface's field) given back, as deleteBuffers does
     * for one that was built.
     *
     * Only that: the mesh of a draw a newer draw has overtaken is still built, on purpose - a slider dragged over
     * Moorhen's ribbons shows the meshes as they come (sliderDrag.test.js), and the newer draw replaces it.
     */
    private dropMeshIfDiscarded(objects: PickableMesh[], options: DrawOptions): void {
        if (options.drawGeneration === undefined || options.drawGeneration >= this.discardedBefore) return;
        for (const object of objects ?? []) {
            const fields = (object as { field_shading?: Parameters<typeof releaseSurfaceField>[0][][] } | null)?.field_shading;
            fields?.flat().forEach(field => releaseSurfaceField(field));
        }
        throw new CommandSquashedError("draw", options.squashKey);
    }

    /** Begin a draw: wait for anything already waiting to run (a newer draw), and stop if it was one */
    private async startDraw(options: WorkerCommandOptions): Promise<DrawOptions> {
        const run: DrawOptions = { ...options, drawGeneration: ++this.drawGeneration };
        // Let the rest of what is waiting run first (e.g. a slider's next value, or the other draws of a burst, which
        // start newer draws). yieldToBrowser, not a timer: a hidden tab holds timers back to about one a second.
        await yieldToBrowser();
        this.throwIfStale(run);
        await this.updateColourRules();
        this.throwIfStale(run);
        return run;
    }

    /**
     * Bring the colour rules that are worked out from the molecule (ColourRule.update: colour by secondary
     * structure) up to date with it, before they are read: at the start of every draw, recolour and export.
     */
    private async updateColourRules(): Promise<void> {
        for (const rule of this.colourRules ?? []) await rule.update();
    }

    /**
     * Drawing this representation, latest wins: a draw or redraw started while an older one still waits for its
     * mesh replaces that mesh request in the worker queue, and the older call resolves once the newer one has drawn.
     * Keyed on uniqueId, which can be reassigned after construction (RepresentationBuilder), hence made on demand.
     */
    private get drawRun(): LatestRun {
        const key = `molecule-representation:${this.uniqueId}`;
        if (this._drawRun?.squashKey !== key) {
            this._drawRun = new LatestRun(key);
        }
        return this._drawRun;
    }

    constructor(style: RepresentationStyles, cid: string, commandCentre: CommandCentre) {
        this.uniqueId = guid();
        this.cid = cid;
        this.setStyle(style);
        this.commandCentre = commandCentre;
        this.parentMolecule = null;
        this.buffers = null;
        this.visible = false;
        this.fade = 1;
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
            showBasePairHBonds: true,
            dashedCovalentLinks: true,
            showCisPeptides: true,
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
            ssUsageScheme: SS_USAGE_MOORHEN,
            ribbonStyle310AndPiAsHelix: true,
            ...defaultRibbonLookParams(),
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
    /** Change it in place and draw it again: params not given keep their current values. Resolves once drawn. */
    public edit(params: Omit<CreateRepresentationParams, "molecule" | "existingRepresentation">) {
        return createRepresentation({ ...params, molecule: this.parentMolecule, existingRepresentation: this });
    }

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
     * Fade the whole representation, on top of its own opacity: 0 is not drawn at all, 1 (the
     * default) is as it is. One number per buffer and no geometry touched, so a movie can change it
     * every frame. It belongs to the representation, not to its buffers: a redraw keeps it, and it
     * is saved with the representation (backup()) when it is not 1.
     * @param fade - 0 to 1.
     * @param requestDraw - Ask for the scene to be redrawn (default). Pass false from inside a
     * frame, where the caller draws: the request is a store dispatch.
     */
    setFade(fade: number, requestDraw: boolean = true) {
        this.fade = clampFade(fade);
        if (this.applyFade() && requestDraw) this.parentMolecule.store.dispatch(setRequestDrawScene(true));
    }

    /** Back to the representation's own opacity. */
    resetFade() {
        this.setFade(1);
    }

    /** Give the buffers the representation's fade. True if any of them changed. */
    private applyFade(): boolean {
        let changed = false;
        this.buffers?.forEach(buffer => {
            if (!buffer.setAlphaMultiplier || (buffer.alphaMultiplier ?? 1) === this.fade) return;
            changed = true;
            buffer.setAlphaMultiplier(this.fade);
            // setAlphaMultiplier only knows custom colours: a see-through representation stays see-through
            if (this.nonCustomOpacity < 0.99) buffer.transparent = true;
        });
        return changed;
    }

    /**
     * Set the opacity of this representation, 0 to 1, whatever its colours are (the name is from
     * when it applied to the multi-colour modes only)
     */
    setNonCustomOpacity(nonCustomOpacity: number) {
        if (typeof nonCustomOpacity !== "number") return;
        this.nonCustomOpacity = nonCustomOpacity;
        if (this.buffers) {
            this.buffers.forEach(buffer => {
                // A faded buffer stays see-through whatever its own opacity: the fade is not reapplied
                // when it has not changed, and a solid buffer would be drawn in the opaque pass
                buffer.transparent = nonCustomOpacity < 0.99 || isFaded(buffer.alphaMultiplier ?? 1);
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
        notifyCrossRepresentationLinks(this);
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
        notifyCrossRepresentationLinks(this);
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
            "NEFRestraints",
            "crossRepresentationLinks"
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
            "NEFRestraints",
            "crossRepresentationLinks"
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
        this.styleIsCombinedRepresentation = this.style === "residue_environment";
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
        this.buildCount++;
        const displayBuffers = this.parentMolecule.store.getState().glRef.displayBuffers;
        let newBuffers = [];
        if (objects.length > 0 && !this.parentMolecule.gemmiStructure?.isDeleted()) {
            objects
                .filter(object => typeof object !== "undefined" && object !== null)
                .forEach(object => {
                    const a = appendOtherData(object, this.parentMolecule.store, true);
                    newBuffers = [...newBuffers, ...a];
                    buildBuffers(a, this.parentMolecule.store);
                    claimDisplayBuffers(this, a);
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
            // The residue selection, on ribbons and surfaces drawn again while there is one
            if (this.style !== "hover" && this.style !== "residueSelection" && this.parentMolecule.residueSelectionCid) {
                this.markSelectedResidues(this.parentMolecule.residueSelectionCid);
            }
            // New buffers start solid: a faded representation stays faded through a redraw
            if (this.fade !== 1) this.applyFade();
            this.parentMolecule.store.dispatch(setDisplayBuffers([...displayBuffers, ...newBuffers]));
        } else {
            this.buffers = [];
        }
    }

    /** Why a buffer this representation built should not be on screen any more (displayBufferOwners.ts) */
    strayReason(buffer: DisplayBuffer): string | null {
        if (this.discarded) return "its representation was removed from its molecule";
        if (!(this.buffers as unknown[] | null)?.includes(buffer)) return "its representation has let go of it";
        return null;
    }

    describeAsBufferOwner(): string {
        return `${this.style} representation of ${this.cid} in molecule "${this.parentMolecule?.name ?? "?"}" (id ${this.uniqueId})`;
    }

    /**
     * Draw this molecule representation (typically for the first time)
     */
    draw(): Promise<void> {
        if (this.discarded) return Promise.resolve();
        return this.unlessDiscarded(this.drawRun.run(options => this.drawOnce(options)));
    }

    private async drawOnce(drawOptions: WorkerCommandOptions) {
        this.visible = true;
        const options = await this.startDraw(drawOptions);
        // Moorhen's own ribbons set nothing in Coot (applyColourRules leaves them out), so they need not wait their turn
        // for the molecule's colour state - and must not, or every value of a slider would hold up the molecule's
        // other representations while the ribbon worker builds. One that falls back to Coot's takes its turn then
        // (getM2TRepresentationBuffers).
        const objects = this.drawsOwnRibbons()
            ? await this.getBufferObjects(undefined, undefined, options)
            : await withCootColourState(this.parentMolecule, async () => {
                  if (!this.colourRulesOnDemand) await this.applyColourRules(options);
                  this.throwIfStale(options);
                  return this.getBufferObjects(undefined, undefined, options);
              });
        this.dropMeshIfDiscarded(objects, options);
        this.buildBuffers(objects);
        this.hideIfHiddenMeanwhile();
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
        notifyCrossRepresentationLinks(this);
    }

    /**
     * Redraw this molecule representation (typically not the first time)
     */
    redraw(): Promise<void> {
        if (this.discarded) return Promise.resolve();
        return this.unlessDiscarded(this.drawRun.run(options => this.redrawOnce(options)));
    }

    private async redrawOnce(drawOptions: WorkerCommandOptions) {
        this.visible = true;
        const options = await this.startDraw(drawOptions);
        // Moorhen's own ribbons set nothing in Coot (applyColourRules leaves them out), so they need not wait their turn
        // for the molecule's colour state - and must not, or every value of a slider would hold up the molecule's
        // other representations while the ribbon worker builds. One that falls back to Coot's takes its turn then
        // (getM2TRepresentationBuffers).
        const objects = this.drawsOwnRibbons()
            ? await this.getBufferObjects(undefined, undefined, options)
            : await withCootColourState(this.parentMolecule, async () => {
                  if (!this.colourRulesOnDemand) await this.applyColourRules(options);
                  this.throwIfStale(options);
                  return this.getBufferObjects(undefined, undefined, options);
              });
        this.dropMeshIfDiscarded(objects, options);
        this.deleteBuffers();
        this.buildBuffers(objects);
        this.hideIfHiddenMeanwhile();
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
        notifyCrossRepresentationLinks(this);
    }

    /**
     * A draw shows the representation (it sets `visible` as it starts), and builds its buffers shown. Hidden
     * since - its own button, its molecule's eye, a scene - while the mesh was being made, the new buffers are
     * hidden too: before, a surface hidden while it was rebuilt came back on screen with its button still off.
     */
    private hideIfHiddenMeanwhile() {
        if (!this.visible) this.hide();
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
                    // Published with the meshes (buildBuffers): it leaves the renderer's list with them
                    newBuffers = newBuffers.filter(glBuffer => glBuffer !== buffer);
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
        notifyCrossRepresentationLinks(this);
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
        notifyCrossRepresentationLinks(this);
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
        notifyCrossRepresentationLinks(this);
    }

    /**
     * Use libcoot API to get the buffers for this molecule representation
     * @param {moorhen.RepresentationStyles} [style=undefined] - The style of the representation (MoorhenMoleculeRepresentation.style attribute will be used if left undefined)
     * @param {string} [cid=undefined] - The CID selection (MoorhenMoleculeRepresentation.cid attribute will be used if left undefined)
     * @param [options] - Passed to the commands that read what is drawn, so that a newer draw of this
     * representation can squash them (draw/redraw pass their LatestRun's). None: every call is computed.
     * @returns {object[]} The buffer objects for this molecule representation
     */
    async getBufferObjects(style?: moorhen.RepresentationStyles, cid?: string, options?: WorkerCommandOptions) : Promise<PickableMesh[]> {
        const drawMissingLoops = this.parentMolecule.store.getState().sceneSettings.drawMissingLoops;

        if (this.restrictToNeighbours || this.hbondedToCid) {
            await this.workerCommand.set_draw_missing_residue_loops(false);
            console.log("Set set_draw_missing_residue_loops to false");
        }

        try {
            return await this.getBufferObjectsOfStyle(style ?? this.style, cid ?? this.cid, options);
        } finally {
            // In finally: a squashed read stops the draw, and the loops must be put back all the same
            if (this.restrictToNeighbours && drawMissingLoops) {
                await this.workerCommand.set_draw_missing_residue_loops(true);
            }
        }
    }

    private async getBufferObjectsOfStyle(_style: moorhen.RepresentationStyles, _cid: string, options?: WorkerCommandOptions) : Promise<PickableMesh[]> {
        let restrictedCid = "";

        if (this.hbondedTo&&this.hbondedToCid) {
            const oldCid = this.restrictToNeighbours ? _cid : ""
            _cid = "";
            const hBonds = [];
            const splitHBondedToCids = this.hbondedToCid.split("||");
            for (let isplit = 0; isplit < splitHBondedToCids.length; isplit++) {
                const splitHBonds = await this.workerCommand.get_h_bonds(this.parentMolecule.molNo, splitHBondedToCids[isplit], false, options);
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
                objects = await this.getCootSelectionBondBuffers(_style, _cid, options);
                break;
            case "CDs":
                objects = await this.getCootContactDotsBuffers(options);
                break;
            case "gaussian":
                objects = await this.getCootGaussianSurfaceBuffers(options);
                break;
            case "cavities":
                objects = await this.getCootCavitiesBuffers(options);
                break;
            case "allHBonds":
                if (this.restrictToNeighbours) objects = await this.getHBondBuffers(this.neighboursCid, false, options);
                else objects = await this.getHBondBuffers(_cid, false, options);
                break;
            case "rama":
                objects = await this.getRamachandranBallBuffers(options);
                break;
            case "rotamer":
                objects = await this.getRotamerDodecahedraBuffers(options);
                break;
            case "glycoBlocks":
                objects = await this.getGlycoBlockBuffers(_cid, options);
                break;
            case "CRs":
            case "Worm":
            case "Tubes":
            case "MolecularSurface":
            case "DishyBases":
            case "VdWSurface":
            case "AccessibleSurface":
            case "Calpha":
                objects = await this.getM2TRepresentationBuffers(_style, _cid, restrictedCid, options);
                break;
            case "unitCell":
                objects = this.getUnitCellRepresentationBuffers();
                break;
            case "hover":
                objects = await this.getResidueHighlightBuffers(_cid, this.hoverColor);
                break;
            case "residueSelection": {
                // Residues Moorhen's own bonds draw are outlined instead (markSelectedResidues, hoverOutline.ts)
                const outlined = this.parentMolecule.residuesOutlinedBySelection?.() ?? new Set<string>();
                objects = await this.getResidueHighlightBuffers(_cid, this.residueSelectionColor, true,
                    outlined.size ? atom => outlined.has(residueKeyOf(atom.chain_id, String(atom.res_no))) : undefined);
                break;
            }
            case "environment":
            case "ligand_environment":
                objects = await this.getEnvironmentBuffers(_cid, options);
                break;
            case "residue_environment":
                objects = await this.getResidueEnvironmentBuffers(_cid, options);
                break;
            case "contact_dots":
                objects = await this.getCootContactDotsCidBuffers(_cid, options);
                break;
            case "chemical_features":
                objects = await this.getCootChemicalFeaturesCidBuffers(_cid, options);
                break;
            case "ligand_validation":
                objects = await this.getLigandValidationBuffers(_cid, options);
                break;
            case "restraints":
                objects = await this.getRestraintsMeshBuffers(options);
                break;
            case "MetaBalls":
                objects = await this.getMetaBallBuffers(_cid, options);
                break;
            case "bloboids":
                objects = await this.getBloboidsBuffers(_cid, options);
                break;
            case "NEFRestraints":
                objects = await this.getNEFBuffers(_cid);

                break;
            default:
                console.log(`Unrecognised style ${_style}...`);
                break;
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
    async getResidueEnvironmentBuffers(cid: string, options?: WorkerCommandOptions): Promise<PickableMesh[]> {
        const envBuffers = await this.getEnvironmentBuffers(cid, options);
        const bufferObj = await this.getFocusAndBackgroundBuffers(
            cid,
            this.residueEnvironmentOptions.focusRepresentation,
            this.residueEnvironmentOptions.backgroundRepresentation,
            options
        );
        return [...bufferObj, ...envBuffers];
    }

    /**
     * Get the buffers objects for a selection's neighbourhood in one style and the rest of the molecule in another
     * (a residue environment's)
     * @param {string} cid - The CID selection for the representation
     * @param {moorhen.RepresentationStyles} [focusRepresentation="CBs"] - The representation style for the CID's neighbourhood
     * @param {moorhen.RepresentationStyles} [backgroundRepresentation="CAs"] - The representation style for the rest of the molecule
     * @returns {object[]} An array with the buffer objects for this representation
     */
    async getFocusAndBackgroundBuffers(
        cid: string,
        focusRepresentation: moorhen.RepresentationStyles = "CBs",
        backgroundRepresentation: moorhen.RepresentationStyles = "CAs",
        options?: WorkerCommandOptions
    ) : Promise<PickableMesh[]> {
        if (!cid) {
            console.warn("No selection string provided when drawing a focus and background");
            return [];
        }

        const maxDist = this.useDefaultResidueEnvironmentOptions
            ? this.parentMolecule.defaultResidueEnvironmentOptions.adaptiveDist
            : this.residueEnvironmentOptions.adaptiveDist;
        let neighBoringResidues = await this.parentMolecule.getNeighborResiduesCids(cid, maxDist, options);
        let focusCids = neighBoringResidues.join("||");

        if (!focusCids) {
            const isValid = await this.parentMolecule.isValidSelection(cid);
            if (isValid) {
                console.warn(`Cannot find neighboring residues for ${cid}`);
                return [];
            }
            const currentActiveAtom = await this.parentMolecule.getActiveAtom();
            neighBoringResidues = await this.parentMolecule.getNeighborResiduesCids(currentActiveAtom, maxDist, options);
            focusCids = neighBoringResidues.join("||");
            if (!focusCids) {
                console.warn(`Cannot find neighboring residues for ${cid}`);
                return [];
            }
            console.warn(`Cannot find neighboring residues for ${cid}, defaulting to active atom ${currentActiveAtom}`);
        }

        const drawMissingLoops = this.parentMolecule.store.getState().sceneSettings.drawMissingLoops;

        if (COOT_BOND_REPRESENTATIONS.includes(focusRepresentation) && drawMissingLoops) {
            await this.workerCommand.set_draw_missing_residue_loops(false);
        }

        // The focus and background are two different things drawn in one run: their reads share this
        // representation's key, but are sent one after the other, so never squash each other.
        // The state changed around each read is put back in finally, as a squashed read stops the draw.
        let focusBufferObjects: PickableMesh[];
        try {
            focusBufferObjects = await this.getBufferObjects(focusRepresentation, focusCids, options);
        } finally {
            if (COOT_BOND_REPRESENTATIONS.includes(focusRepresentation) && drawMissingLoops) {
                await this.workerCommand.set_draw_missing_residue_loops(true);
            }
        }

        // An M2T background (ribbons, surfaces) leaves out the focus residues in place of the molecule's hidden ones,
        // through the draw's options: the molecule's own list is read meanwhile by its other representations.
        const m2tBackground = M2T_REPRESENTATIONS.includes(backgroundRepresentation);
        const backgroundOptions: DrawOptions = m2tBackground ? { ...options, excludedSelections: [...neighBoringResidues] } : options;
        let backgroundBufferObjects: PickableMesh[];
        try {
            if (!m2tBackground) {
                await Promise.all(
                    neighBoringResidues.map(i => this.workerCommand.add_to_non_drawn_bonds(this.parentMolecule.molNo, i))
                );
            }

            backgroundBufferObjects = await this.getBufferObjects(backgroundRepresentation, "/*/*/*/*", backgroundOptions);
        } finally {
            if (!m2tBackground) {
                await this.workerCommand.clear_non_drawn_bonds(this.parentMolecule.molNo);

                await Promise.all(
                    this.parentMolecule.excludedSelections.map(i => this.workerCommand.add_to_non_drawn_bonds(this.parentMolecule.molNo, i))
                );
            }
        }

        return [...focusBufferObjects, ...backgroundBufferObjects];
    }

    /**
     * Get buffer objects for restraints mesh representation
     * @returns {object[]} An array with the buffer objects for this representation
    */
    async getRestraintsMeshBuffers(options?: WorkerCommandOptions): Promise<PickableMesh[]> {
        try {
            const restraintsMesh = await this.workerCommand.get_extra_restraints_mesh(this.parentMolecule.molNo, 0, options);
            const objects = [{ ...restraintsMesh, pick_info: {} }];
            return objects;
        } catch (err) {
            rethrowIfSquashed(err);
            console.log(err);
            return [];
        }
    }

    /**
     * Get buffer objects for residue environment representation
     * @param {string} cid - The CID selection for this representation
     * @returns {object[]} An array with the buffer objects for this representation
     */
    async getEnvironmentBuffers(cid: string, options?: WorkerCommandOptions): Promise<PickableMesh[]> {
        const resSpec = cidToSpec(cid);
        console.log(this.residueEnvironmentOptions.maxDist);

        const envDistances = await this.workerCommand.make_exportable_environment_bond_box(
            this.parentMolecule.molNo,
            resSpec.chain_id,
            resSpec.res_no,
            resSpec.alt_conf,
            this.residueEnvironmentOptions.maxDist,
            options
        );

        const labelled = this.useDefaultResidueEnvironmentOptions
            ? this.parentMolecule.defaultResidueEnvironmentOptions.labelled
            : this.residueEnvironmentOptions.labelled; 
        const showContacts = this.useDefaultResidueEnvironmentOptions
            ? this.parentMolecule.defaultResidueEnvironmentOptions.showContacts
            : this.residueEnvironmentOptions.showContacts;
        const showHBonds = this.useDefaultResidueEnvironmentOptions
            ? this.parentMolecule.defaultResidueEnvironmentOptions.showHBonds
            : this.residueEnvironmentOptions.showHBonds;

        // The pair ends carry no serial: their colours all share the key "undefined" (getGemmiAtomPairsBuffers)
        type AtomPairs = Parameters<MoleculeRepresentation["getGemmiAtomPairsBuffers"]>[0];
        // Coot sorts environment distances into three lists (Bond_lines_container, the residue
        // environment constructor):
        //   0 - untyped: any pair not in Coot's donor/acceptor table, which lists heavy atoms
        //       only, so every contact that involves a hydrogen lands here;
        //   1 - one atom is a carbon, or both are typed but cannot hydrogen bond;
        //   2 - a donor and an acceptor by atom name (distance only, no angles).
        // Only list 2 is H-bonds. Moorhen used to draw list 1 as its H-bonds and never draw
        // list 2, so carbon contacts appeared as H-bonds and real ones did not appear at all.
        const bumps = showContacts ? (envDistances[0] ?? []).concat(envDistances[1] ?? []) : [];
        const hbonds = showHBonds ? (envDistances[2] ?? []) : [];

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

        const originNeighboursBump = this.getGemmiAtomPairsBuffers(bumpAtomsPairs as unknown as AtomPairs, [0.7, 0.4, 0.25, 1.0], labelled);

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

        const originNeighboursHBond = this.getGemmiAtomPairsBuffers(hbondAtomsPairs as unknown as AtomPairs, [0.7, 0.2, 0.7, 1.0], labelled);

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
    getM2tArgs(style: string, cidSelection: string, restrictSelection?: string, excludedSelections: string[] = this.parentMolecule.excludedSelections) {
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

        if (excludedSelections.length > 0) {
            m2tSelection = `{${m2tSelection} & !{${excludedSelections.join(" | ")}}}`;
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
        const scheme = this.getSsUsageScheme();
        return scheme === SS_USAGE_MOORHEN ? SS_USAGE_CALCULATED : scheme;
    }

    /**
     * The secondary structure usage flag of this representation, as Moorhen's own ribbons read it: as
     * getM2tSsUsageScheme, and 3 for Moorhen's own secondary structure (which Coot's M2T, drawing in the ribbons'
     * place or writing a mesh file, takes as calculated).
     */
    getSsUsageScheme(): number {
        if (this.style === "Worm") return SS_USAGE_NONE;
        return this.drawnM2tParams.ssUsageScheme;
    }

    /** What this representation's ribbons draw of Moorhen's own secondary structure (ssUsageScheme 3). */
    getRibbonSecondaryStructurePolicy(): RibbonSecondaryStructurePolicy {
        // Off only where it says so: an older session, or a caller's own parameters, may not mention it.
        return { ...defaultRibbonSecondaryStructurePolicy, helix310AndPiAsHelix: this.drawnM2tParams.ribbonStyle310AndPiAsHelix !== false };
    }

    /**
     * The residue properties a "Worm" is drawn with, as the JSON Coot's set_residue_properties
     * takes (each residue's radius as a multiple of the coil thickness); null for other styles.
     */
    getWormResidueProperties(): string | null {
        if (this.style !== "Worm") return null;
        const params = this.drawnM2tParams;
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
                .map(param => [param, this.useDefaultM2tParams ? this.parentMolecule.defaultM2tParams[param] : this.m2tParams[param]])
                // Coot's M2T parameters are numbers; the base style, shapes and colours are Moorhen's
                .filter(([param, value]) => param !== "nucleotideRibbonStyle" && typeof value === "number")
                .map(([param, value]) => {
                    return ["ribbonStyleAxialSampling", "cylindersStyleAngularSampling", "dishStyleAngularSampling"].includes(param)
                        ? this.workerCommand.M2T_updateIntParameter(this.parentMolecule.molNo, param, value)
                        : this.workerCommand.M2T_updateFloatParameter(this.parentMolecule.molNo, param, value);
                })
        );
    }

    /**
     * Get buffer objects for nucleotide representation
     * @param {string} cidSelection - The CID selection for this representation
     * @returns {libcootApi.InstancedMeshJS[]} The buffer objects for this representation
     */
    async getNucleotideRepresentationBuffers(cidSelection: string, numbering?: OwnerNumbering, options?: WorkerCommandOptions): Promise<PickableMesh[]> {
        // Coot has sticks and dishes; blocks are only Moorhen's (utils/ribbons/ribbonBases.ts), so sticks here
        const style = this.nucleotideRibbonStyle === "DishyBases" ? "DishyBases" : "StickBases";

        await Promise.all([
            this.workerCommand.M2T_updateFloatParameter(this.parentMolecule.molNo, "cylindersStyleCylinderRadius", style === "StickBases" ? 0.35 : 0.2),
            this.workerCommand.M2T_updateFloatParameter(this.parentMolecule.molNo, "cylindersStyleBallRadius", style === "StickBases" ? 0.5 : 0.2),
        ]);

        let nucleotideMesh: Awaited<ReturnType<WorkerWrapper["get_molecular_representation_mesh"]>>;
        try {
            nucleotideMesh = await this.workerCommand.get_molecular_representation_mesh(
                this.parentMolecule.molNo, cidSelection, "", style, 2, null, null, "mesh_perm3", options
            );
        } finally {
            // In finally: a squashed read stops the draw, and the radii must be put back all the same
            await Promise.all([
                this.workerCommand.M2T_updateFloatParameter(
                    this.parentMolecule.molNo,
                    "cylindersStyleCylinderRadius",
                    this.useDefaultM2tParams
                        ? this.parentMolecule.defaultM2tParams.cylindersStyleCylinderRadius
                        : this.m2tParams.cylindersStyleCylinderRadius
                ),
                this.workerCommand.M2T_updateFloatParameter(
                    this.parentMolecule.molNo,
                    "cylindersStyleBallRadius",
                    this.useDefaultM2tParams
                        ? this.parentMolecule.defaultM2tParams.cylindersStyleBallRadius
                        : this.m2tParams.cylindersStyleBallRadius
                ),
            ]);
        }

        // Nucleotide bases are drawn with cylinders, and cylinders name the atom behind each
        // vertex, so these carry ownership like any other mesh that knows - which means the
        // bases are hoverable on the same terms as the ribbon beside them.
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

    /** The style of a ribbon's nucleotide bases */
    /** What a draw leaves out: its own exclusions (DrawOptions), or the molecule's hidden residues. */
    private excludedFor(options?: DrawOptions): string[] {
        return options?.excludedSelections ?? this.parentMolecule.excludedSelections;
    }

    /**
     * The M2T parameters this representation is drawn with: the molecule's, or its own over the molecule's - a caller
     * may give only some (setM2tParams({ ribbonStyleHelixWidth: 2 })), and the rest are the molecule's, not missing.
     */
    get drawnM2tParams(): m2tParameters {
        const defaults = this.parentMolecule?.defaultM2tParams;
        if (this.useDefaultM2tParams || !this.m2tParams) return defaults ?? this.m2tParams;
        const own = Object.fromEntries(Object.entries(this.m2tParams).filter(([, value]) => value !== undefined && value !== null));
        return { ...defaults, ...own } as m2tParameters;
    }

    /** The nucleotide base style, as M2T reads it: anything it does not know (or none) is sticks, Coot's default. */
    get nucleotideRibbonStyle(): NucleotideBaseStyle {
        const style = this.drawnM2tParams?.nucleotideRibbonStyle;
        return NUCLEOTIDE_BASE_STYLES.includes(style) ? style : "StickBases";
    }

    /**
     * Whether this representation is drawn by Moorhen's own ribbons (utils/ribbons) with nothing asked of Coot for
     * each draw: Ribbons, Worm and the nucleotide "Bases" style, unless coloured by electrostatics (Coot's). The
     * header's secondary structure without get_ribbon_secondary_structure in the wasm also falls back to Coot, which
     * only shows when drawing (getM2TRepresentationBuffers).
     */
    drawsOwnRibbons(): boolean {
        if (!ribbonSettings.enabled || !OWN_RIBBON_STYLES.includes(this.style)) return false;
        return !(this.colourRules ?? []).some(rule => rule.ruleType === "electrostatics");
    }

    /**
     * The style Moorhen's own ribbons (utils/ribbons) are drawn with: Coot's M2T ribbon
     * parameters, or a worm's options.
     */
    getRibbonStyle(style: string): RibbonStyle {
        const params = this.drawnM2tParams;
        const defaults = defaultRibbonStyle();
        // A number that is not one (a parameter missing everywhere) keeps the ribbon's own default, rather than
        // making every vertex NaN and the ribbon vanish
        const size = (value: unknown, fallback: number) => (typeof value === "number" && Number.isFinite(value) && value > 0 ? value : fallback);
        const worm = style === "Worm" ? wormM2tIntParameters(this.drawnWormOptions) : null;
        const axial = size(worm ? worm.ribbonStyleAxialSampling : params.ribbonStyleAxialSampling, 6);
        const angular = size(worm ? worm.cylindersStyleAngularSampling : params.cylindersStyleAngularSampling, 6);
        return {
            ...defaults,
            coilRadius: size(params.ribbonStyleCoilThickness, defaults.coilRadius),
            thickness: size(params.ribbonStyleCoilThickness, defaults.thickness),
            helixHalfWidth: size(params.ribbonStyleHelixWidth, defaults.helixHalfWidth),
            strandHalfWidth: size(params.ribbonStyleStrandWidth, defaults.strandHalfWidth),
            arrowHalfWidth: size(params.ribbonStyleArrowWidth, defaults.arrowHalfWidth),
            nucleicHalfWidth: size(params.ribbonStyleDNARNAWidth, defaults.nucleicHalfWidth),
            // Finer than M2T's defaults (6 and 6): a curved section needs more than 6 sides
            // to look round, and the box of a strand needs its corners. Only the tessellation
            // changes with these, never the shape.
            samplesPerResidue: Math.max(4, axial),
            profileVertices: Math.max(12, 4 * Math.round((2 * angular) / 4)),
            helixShape: ribbonShapeOf(params.ribbonStyleHelixShape),
            strandShape: ribbonShapeOf(params.ribbonStyleStrandShape),
            helixInsideColour: ribbonColourOf(params.ribbonStyleHelixInsideColour),
            helixEdgeColour: ribbonColourOf(params.ribbonStyleHelixEdgeColour),
            strandEdgeColour: ribbonColourOf(params.ribbonStyleStrandEdgeColour),
        };
    }

    /**
     * Ribbons ("CRs") and worms drawn by Moorhen's own code (utils/ribbons), in the form
     * getM2TRepresentationBuffers returns; null where that code cannot draw them as asked, and
     * Coot's should: colouring by electrostatic potential (Coot colours the mesh by the
     * potential at each vertex), or the header's secondary structure with a Coot build that
     * cannot report it.
     */
    async getRibbonBuffers(
        style: string,
        cidSelection: string,
        restrictSelection: string,
        options?: DrawOptions
    ): Promise<PickableMesh[] | null> {
        const built = await this.buildRibbons(style, cidSelection, restrictSelection, options, true);
        if (!built) return null;
        const { mesh, owners } = built;
        // Kept for recolour: a change of colour rules refills the colours, nothing more.
        this.ribbonColouring = mesh.positions.length > 0
            ? { trace: built.trace, ownerResidues: built.ownerResidues, ownerColours: built.ownerColours, vertexOwners: mesh.vertexOwners, regionMix: mesh.regionMix }
            : null;
        // Nucleotide bases are in the same mesh as the ribbon (buildRibbons), so they light with their residue's
        // piece of ribbon without a highlight group.
        const numbering = newOwnerNumbering();
        const highlightGroup: string | null = null;
        const ribbonMesh: libcootApi.SimpleMeshJS = {
            prim_types: [["TRIANGLES"]],
            idx_tri: [[mesh.indices]],
            vert_tri: [[mesh.positions]],
            norm_tri: [[mesh.normals]],
            col_tri: [[mesh.colours]],
        };
        // Each residue's piece of ribbon names it, nucleotides from their O3'-P link on, so no
        // reassignNucleotideOwners here.
        // Made in the ribbon worker for a big molecule (buildRibbons), here otherwise
        const pickInfo =
            built.pickInfo !== undefined ? built.pickInfo : ownedMeshPickInfo(mesh.positions, mesh.vertexOwners, owners, undefined, undefined, numbering);
        const ribbonObjects: PickableMesh[] = mesh.positions.length > 0
            ? [{ ...ribbonMesh, pick_info: pickInfo ? { ...pickInfo, highlight_group: highlightGroup } : {} }]
            : [];
        return ribbonObjects;
    }

    /**
     * The mesh of Moorhen's own ribbons or worm (see getRibbonBuffers), or null where Coot's should be used. With
     * `withPickInfo`, a mesh built in the ribbon worker comes with its pick information (pickInfo; undefined when
     * built here).
     */
    async buildRibbons(
        style: string,
        cidSelection: string,
        restrictSelection?: string | null,
        options?: DrawOptions,
        withPickInfo = false
    ): Promise<(RibbonBuildResult & { trace: RibbonTrace; pickInfo?: OwnedMeshPickInfo | null }) | null> {
        const colourRules = this.colourRules ?? [];
        if (colourRules.some(rule => rule.ruleType === "electrostatics")) return null;

        const molecule = this.parentMolecule;
        const atoms = await molecule.gemmiAtomsForCid("/*/*/*/*");
        const trace = ribbonTraceForAtoms(atoms);
        const ssUsage = this.getSsUsageScheme();
        const ssPolicy = this.getRibbonSecondaryStructurePolicy();
        // Through the queue, and not squashable: the answer is kept (moorhenRibbons.ts) for every later draw. Null only
        // where this build of Coot has no such call; any other failure fails the draw rather than drawing it otherwise.
        const fetchResidueSpecs = async (command: string, commandArgs: unknown[]) => {
            try {
                const result = await this.workerCommand.command<libcootApi.ResidueSpecJS[]>({ returnType: "residue_specs", command, commandArgs }, false);
                if (!Array.isArray(result)) throw new Error(`Coot command ${command} gave no residues`);
                return result;
            } catch (err) {
                if (isMissingCootFunction(err)) return null;
                throw err;
            }
        };
        const secondaryStructure = await ribbonSecondaryStructure(atoms, molecule.molNo, ssUsage, traceModels(trace), fetchResidueSpecs, ssPolicy);
        if (!secondaryStructure) return null;

        const isWorm = style === "Worm";
        let wormRadii = null;
        if (isWorm) {
            const options = this.drawnWormOptions;
            const needsBFactors = options.radiusSource !== "custom" || !options.residueRadii?.length;
            wormRadii = wormResidueRadii(options, needsBFactors ? molecule.getResidueBFactors() : []);
        }

        // The last chance to stop before the work: a newer draw has made this one pointless
        this.throwIfStale(options);
        const ribbonStyle = this.getRibbonStyle(style);
        // The bases: the ribbon's, in the ribbon's base style, or alone (the "Bases" style, dishes)
        const basesOnly = style === "DishyBases";
        const baseKind = basesOnly ? "DishyBases" : this.nucleotideRibbonStyle;
        // Dishes round by the dish sampling (M2T's "Nucl. Dish Angular Sampling"), sticks and balls by the cylinders'
        const dishSides = this.drawnM2tParams?.dishStyleAngularSampling;
        const bases = isWorm || baseKind === "None" ? null : { kind: baseKind, sides: ribbonStyle.profileVertices, dishSides };
        const buildOptions: RibbonBuildOptions = {
            style: ribbonStyle,
            bases,
            ribbon: !basesOnly,
            secondaryStructure,
            secondaryStructureKey: ribbonSecondaryStructureKey(ssUsage, ssPolicy),
            selection: cidSelection || "/*/*/*/*",
            excluded: this.excludedFor(options),
            restrict: restrictSelection ? restrictSelection : null,
            colourRules: colourRules.flatMap(rule => rule.getUserDefinedColours()),
            wormRadii,
            resolveCid: this.ribbonResolveCid(),
        };
        // A big molecule is built in the ribbon worker (ribbonWorkerClient.ts), off the main thread. The key makes a
        // burst of redraws (a slider) latest-wins there: a request replaced by a newer draw's settles as that draw
        // does (throwIfStale). A mesh that arrives after a newer draw has started is still shown: it is newer than
        // what is on the screen, and the newer draw replaces it when its own arrives.
        const key = options?.drawGeneration !== undefined ? `${this.uniqueId}|${style}|${cidSelection}|${restrictSelection ?? ""}` : undefined;
        try {
            const built = await buildRibbonMeshInBackground(trace, buildOptions, {
                urlPrefix: molecule.moorhenInstance?.paths?.urlPrefix,
                key,
                pickInfo: withPickInfo,
            });
            return { ...built, trace };
        } catch (err) {
            if (!(err instanceof RibbonWorkerSuperseded)) throw err;
            this.throwIfStale(options);
            // Replaced, but not by a newer draw of this representation (not expected): build it here
            return { ...(await buildRibbonMesh(trace, buildOptions)), trace };
        }
    }

    /** For Moorhen's own ribbons: the guide atoms of a CID their matcher cannot read, from gemmi, as atomKey strings. */
    private ribbonResolveCid(): (cid: string) => Promise<Set<string>> {
        return async (cid: string) => {
            const selected = await this.parentMolecule.gemmiAtomsForCid(cid);
            return new Set(selected.map(atom => atomKey(atom.mol_name, atom.chain_id, atom.res_no, atom.name)));
        };
    }

    /**
     * recolour for Moorhen's own ribbons, worm and bases: each vertex takes its residue's new colour - a coloured
     * helix or strand region keeps its own share (RibbonMesh.regionMix) - and the buffer uploads it on the next frame.
     * No geometry, pick tables or worker. False if the buffer or the molecule's atoms are not what was built.
     */
    private async recolourOwnRibbons(): Promise<boolean> {
        const state = this.ribbonColouring;
        if (!state || !this.buffers?.length) return false;
        const vertexCount = state.vertexOwners.length;
        const buffer = this.buffers.find(b => b.triangleColours?.length === 1 && b.triangleColours[0]?.length === 4 * vertexCount);
        if (!buffer) return false;
        // Built from these atoms still (the trace is kept per atom list): otherwise the molecule changed, so redraw.
        const atoms = await this.parentMolecule.gemmiAtomsForCid("/*/*/*/*");
        if (ribbonTraceForAtoms(atoms) !== state.trace) return false;
        const rules = (this.colourRules ?? []).flatMap(rule => rule.getUserDefinedColours());
        const ownerColours = await ribbonOwnerColours(state.trace, state.ownerResidues, rules, { resolveCid: this.ribbonResolveCid() });
        if (this.ribbonColouring !== state) return false;
        const colours = recolourRibbonVertices(buffer.triangleColours[0], state.vertexOwners, state.regionMix, state.ownerColours, ownerColours);
        // The opacity lives in the vertex colours' alpha (setNonCustomOpacity): kept through a recolour.
        if (this.nonCustomOpacity < 0.99) {
            for (let i = 3; i < colours.length; i += 4) colours[i] = this.nonCustomOpacity;
        }
        state.ownerColours = ownerColours;
        buffer.setVertexColours(colours);
        this.parentMolecule.store.dispatch(setRequestDrawScene(true));
        return true;
    }

    /**
     * Get representation buffers for a M2T representation
     * @param style
     * @param cidSelection
     */
    async getM2TRepresentationBuffers(
        style: string,
        cidSelection?: string,
        restrictSelection?: string,
        options?: WorkerCommandOptions,
        cootRibbons = false
    ): Promise<PickableMesh[]> {
        const { m2tStyle, m2tSelection } = this.getM2tArgs(style, cidSelection, restrictSelection, this.excludedFor(options));

        // Ribbons, worms and bases are Moorhen's own (utils/ribbons) unless that cannot be done here.
        if (OWN_RIBBON_STYLES.includes(style) && ribbonSettings.enabled && !cootRibbons) {
            const ribbons = await this.getRibbonBuffers(style, cidSelection, restrictSelection, options);
            if (ribbons) return ribbons;
            // Coot draws them after all. A representation drawn as Moorhen's own came here without the molecule's
            // colour state (drawOnce, redrawOnce) or its colour rules (applyColourRules): take both now, then draw.
            // Any other (coloured by electrostatics) already has both - taking the colour state again would wait on
            // itself.
            if (this.drawsOwnRibbons()) {
                return withCootColourState(this.parentMolecule, async () => {
                    await this.applyColourRules(options, true);
                    this.throwIfStale(options);
                    return this.getM2TRepresentationBuffers(style, cidSelection, restrictSelection, options, true);
                });
            }
        }

        let colorStyle: string = "";

        if (this.colourRules.length > 0 && this.colourRules[0].ruleType === "electrostatics") colorStyle = "ByOwnPotential";

        const ssUsageScheme = this.getM2tSsUsageScheme();


        // Moorhen's own surface unless the user prefers M2T's (Preferences): the analytic one
        // (useAnalyticSurface: utils/analyticSurface, made in its own worker) or else the smooth one
        // (useSmoothSurface: made in the Coot worker, the C++). Either is made from the atoms, and
        // coloured and owned here from each vertex's atoms. Not for a residue environment's
        // restricted surface, which neither cuts down.
        const { useSmoothSurface, useAnalyticSurface } = this.parentMolecule.store.getState().generalStates;
        const smoothInput = (useSmoothSurface || useAnalyticSurface) && M2T_SURFACE_REPRESENTATIONS.includes(m2tStyle) && !restrictSelection
            ? await this.smoothSurfaceInput(m2tStyle, cidSelection, this.excludedFor(options)).catch(err => {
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
            return this.workerCommand.get_molecular_representation_mesh(
                this.parentMolecule.molNo, selection, colorStyle, m2tStyle, ssUsageScheme,
                this.getWormResidueProperties(), this.getWormM2tIntParameters(), undefined, options
            );
        };

        let m2tMesh: libcootApi.SimpleMeshJS | null = null;
        this.smoothColouring = null;
        this.surfaceKind = null;
        if (smoothInput) {
            // Electrostatics: M2T works out the potential on its own surface; each smooth vertex takes
            // the colour of the nearest M2T vertex.
            const potential = colorStyle === "ByOwnPotential" ? await m2tSurfaceMesh(m2tSelection) : null;
            const surfaceOptions = {
                spacing: smoothSurfaceSetting.spacing, sigma: smoothSurfaceSetting.sigma, maxShift: smoothSurfaceSetting.maxShift,
                openRadius: smoothSurfaceSetting.openRadius, openUncapped: smoothSurfaceSetting.openUncapped,
                healBlur: smoothSurfaceSetting.healBlur,
                // Split, for a surface shaded per vertex; atomSurfaceFor decides again for one kept with its field.
                refine: splitSurface(false),
            };
            // "Surface each chain separately" (this representation's): each chain's from its own atoms.
            m2tMesh = await this.smoothSurfaceFromAtoms(smoothInput, surfaceOptions, this.surfaceChainsSeparate, potential, options);
            if (!m2tMesh) console.warn("Moorhen's own surface failed; drawing the M2T surface.");
        }
        if (!m2tMesh) {
            m2tMesh = await m2tSurfaceMesh(m2tSelection);
            if (M2T_SURFACE_REPRESENTATIONS.includes(m2tStyle)) this.surfaceKind = "m2t";
        }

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
        const withBases =
            m2tStyle === "Ribbon" && this.style !== "Worm" && this.parentMolecule.hasDNA && this.nucleotideRibbonStyle !== "None";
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
            const nucleotideBufferObjects = (await this.getNucleotideRepresentationBuffers(m2tSelection, numbering, options))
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
    async smoothSurfaceInput(m2tStyle: string, cidSelection?: string, excludedSelections?: string[]): Promise<{ atoms: SurfaceAtom[]; probe: number; records: moorhen.AtomInfo[] }> {
        const params = this.drawnM2tParams;
        const surfaceProbe = params.surfaceStyleProbeRadius;
        const multiplier = params.ballsStyleRadiusMultiplier > 0 ? params.ballsStyleRadiusMultiplier : 1;
        const { atoms: chosen, records } = await this.smoothSurfaceAtoms(cidSelection, excludedSelections);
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
                                 potential: libcootApi.SimpleMeshJS | null = null, draw?: DrawOptions): Promise<libcootApi.SimpleMeshJS | null> {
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
                const part = await this.atomSurfaceFor(atomIndex.map(i => atoms[i]), Int32Array.from(atomIndex, i => residueOf[i]), probe, options, false, draw);
                if (part) parts.push({ surface: part, atomIndex });
            }
            surface = parts.length > 0 ? mergeAtomSurfaces(parts) : null;
        } else {
            // Its field kept, to shade it per pixel from, where WebGPU draws the view - whether it is shaded
            // so now or not (smoothSurfaceSetting.fieldShading), which the renderer reads each frame.
            const keepField = !!this.parentMolecule.store.getState().sceneSettings.useWebGPU;
            surface = await this.atomSurfaceFor(atoms, residueOf, probe, options, keepField, draw);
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
                         options: Record<string, number | boolean>, keepField = false, draw?: DrawOptions): Promise<AtomSurface | null> {
        const packed = packAtoms(atoms);
        // The analytic surface, if that is the user's preference: the solvent-excluded surface itself, in
        // its own worker. No field: its normals are the surface's own.
        const { useAnalyticSurface, useSmoothSurface } = this.parentMolecule.store.getState().generalStates;
        if (useAnalyticSurface) {
            try {
                // In a draw that a newer one may replace (a squash key), latest wins in the worker too: what an
                // older draw of this representation asks for, or is still waiting for, is dropped there.
                const latestWins = draw?.squashKey && draw.drawGeneration !== undefined;
                const surface = await buildAnalyticSurfaceInBackground(packed, residueOf, probe, { band: ownershipBand(probe) }, {
                    urlPrefix: this.parentMolecule.moorhenInstance?.paths?.urlPrefix,
                    key: latestWins ? this.surfaceBuildKey : undefined,
                    generation: draw?.drawGeneration,
                });
                if (surface.indices.length > 0) {
                    this.surfaceKind = "analytic";
                    return surface;
                }
            } catch (err) {
                if (err instanceof AnalyticSurfaceSuperseded) {
                    // A newer draw of this representation has started: this one stops, and settles as that does
                    this.throwIfStale(draw);
                    throw err;
                }
                console.warn("The analytic surface failed.", err);
            }
            if (!useSmoothSurface) return null;
        }
        this.surfaceKind = "smooth";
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
     * blend and smoothing settings, changed - and say whether it could. A smooth surface made from
     * the atoms can: its vertex colours and hover shares are worked out again from the atoms it kept
     * (smoothColouring) and handed to its buffer, which uploads them on the next frame. No Coot, no
     * field, no worker. So can Moorhen's own ribbons, worms and bases (recolourOwnRibbons). Anything
     * else returns false, for the caller to redraw it.
     */
    async recolour(): Promise<boolean> {
        await this.updateColourRules();
        if (this.drawsOwnRibbons()) return this.recolourOwnRibbons();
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
        const rules: AtomColourRule[] = [];
        for (const rule of this.colourRules ?? []) {
            const pairs = rule.isMultiColourRule
                ? (rule.multiColourData ?? "").split("|").filter(Boolean).map(entry => entry.split("^"))
                : [[rule.cid, rule.color]];
            for (const [cid, hex] of pairs) {
                if (!cid || !hex) continue;
                // A rule has no alpha (withoutAlpha, MoorhenColourRule): the opacity is the representation's.
                const [r, g, b] = ColourRule.parseHexToRgba(hex);
                rules.push({ cid, rgba: [r / 255, g / 255, b / 255, 1] });
            }
        }
        // Matched in TS (colourRuleAtoms.ts) rather than one gemmi selection per CID: a per-residue rule
        // (B-factor, pLDDT) has one CID per residue, which on a ribosome took seconds. It still gives the
        // browser a turn every 10 ms.
        return colourAtomsByRules(records, rules, cid => this.parentMolecule.gemmiAtomsForCid(cid));
    }

    /**
     * The atoms a smooth surface is made from, and their radii: everything in the selection - protein,
     * nucleic acids, glycans, ligands, modified residues - but water and monatomic ions (a residue of a
     * single atom other than hydrogen), hydrogens included; and ligands bound to the polymer, or the
     * others, left out if this representation says so (surfaceExcludeBondedLigands / FreeLigands). (M2T itself surfaces only the standard
     * amino acids when there are any.) Radii are M2T's united-atom radii where its table has the atom,
     * else by element (surfaceAtomRadius).
     */
    async smoothSurfaceAtoms(cidSelection?: string, excludedSelections?: string[]): Promise<{ atoms: SurfaceAtom[]; records: moorhen.AtomInfo[] }> {
        // The first model only, as M2T (MyMolecule::getModel); mol_name is the model number.
        const atoms = await this.parentMolecule.gemmiAtomsForCid(cidSelection || "/*/*/*/*", true, excludedSelections);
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
    async getCootSelectionBondBuffers(name: string, cid: null | string, options?: WorkerCommandOptions): Promise<PickableMesh[]> {
        const drawMissingLoops = this.parentMolecule.store.getState().sceneSettings.drawMissingLoops;
        console.log("getCootSelectionBondBuffers", drawMissingLoops);
        const bondArgs = this.getBondArgs(name);
        const meshType = name === "VdwSpheres" ? "instanced_mesh_perfect_spheres" : "instanced_mesh";

        if (name === "ligands") {
            this.cid =
                this.parentMolecule.ligands.length > 0 ? this.parentMolecule.ligands.map(ligand => ligand.cid).join("||") : this.ligandsCid;
        }

        if (this.drawsOwnBonds(name)) {
            const own = await this.getOwnBondBuffers(typeof cid === "string" ? cid : "/*/*/*/*", bondArgs, drawMissingLoops, options);
            if (own) return own;
            // Coot draws them after all, so it needs the colour rules that were kept from it
            await this.applyColourRules(options, true);
        }

        const bondsMesh =
            typeof cid !== "string" || cid === "/*/*/*/*"
                ? await this.workerCommand.get_bonds_mesh_instanced(this.parentMolecule.molNo, bondArgs, meshType, options)
                : await this.workerCommand.get_bonds_mesh_for_selection_instanced(this.parentMolecule.molNo, cid, bondArgs, meshType, options);
        // Coot always marks cis peptides (its mesh's "markup", a second part after the bonds): left off if the settings say
        const marked = ["CBs", "CAs", "ligands"].includes(name) && this.effectiveBondOptions().showCisPeptides === false
            ? withoutCootMarkup(bondsMesh)
            : bondsMesh;
        const objects = [{ ...marked, pick_info: {} }];
        return objects
    }

    /**
     * Mark which residues of `cid` (the molecule's residue selection, or null for none) this representation's own
     * bonds draw, for the renderer to outline (hoverOutline.ts). Nothing for other representations.
     */
    markSelectedResidues(cid: string | null): boolean {
        let marked = false;
        for (const buffer of this.buffers ?? []) {
            const pickInfo = (buffer as { pick_info?: SelectionMarks })?.pick_info;
            if (pickInfo?.section_tags) {
                pickInfo.selected_sections = selectedSections(pickInfo.section_tags, cid);
                marked = true;
            }
            // A ribbon or surface: its owners, lit through their weights (meshSelection.ts)
            const owners = meshSelectionOwners(pickInfo);
            if (owners) {
                pickInfo.selected_owners = selectedSections(owners, cid);
                marked = true;
            }
        }
        return marked;
    }

    /**
     * The residues (residueKeyOf: chain and number) this representation shows the residue selection on itself, if it
     * is visible: those its own bonds draw (outlined), and those of its ribbons and surfaces (filled and outlined).
     */
    residuesShowingSelection(): string[] {
        if (!this.visible) return [];
        return (this.buffers ?? []).flatMap(buffer => {
            const pickInfo = (buffer as { pick_info?: SelectionMarks })?.pick_info;
            const tags = pickInfo?.section_tags ?? meshSelectionOwners(pickInfo) ?? [];
            return tags.map(tag => {
                const parts = tag.split("/");
                return residueKeyOf(parts[2] ?? "", parts[3] ?? "");
            });
        });
    }

    /** The bond options this representation draws with: the molecule's, or its own */
    effectiveBondOptions(): moorhen.cootBondOptions {
        return (this.useDefaultBondOptions ? this.parentMolecule.defaultBondOptions : this.bondOptions) ?? this.bondOptions;
    }

    /**
     * Whether this representation's bonds are Moorhen's own (utils/bonds) rather than Coot's: bonds, ligands and
     * CAs when they are switched on (bondsSettings), thermal ellipsoids and ORTEP included.
     */
    drawsOwnBonds(style: string = this.style): boolean {
        return ownBondsDraw(style, this.getBondArgs(style) as BondArgs);
    }

    /**
     * Moorhen's own bonds for a selection: Coot's topology, coloured by the colour rules here. Null if this Coot
     * has no get_bonds_topology, when Coot draws them as before.
     */
    private async getOwnBondBuffers(cid: string, bondArgs: BondArgs, drawMissingLoops: boolean, options?: WorkerCommandOptions): Promise<PickableMesh[] | null> {
        const rules = (this.colourRules ?? []).flatMap(rule => rule.getUserDefinedColours());
        const bondOptions = this.effectiveBondOptions();
        try {
            const own = await drawOwnBonds({
                imol: this.parentMolecule.molNo,
                cid,
                bondArgs,
                drawMissingLoops,
                rules,
                getTopology: (imol, selection, mode, drawHydrogens, loops) =>
                    this.workerCommand.get_bonds_topology(imol, selection, mode, drawHydrogens, loops, options),
                resolveCid: selection => this.parentMolecule.gemmiAtomsForCid(selection),
                links: this.parentMolecule.connectionLinks?.(),
                linkOptions: {
                    basePairHBonds: bondOptions.showBasePairHBonds !== false,
                    dashedCovalentLinks: bondOptions.dashedCovalentLinks !== false,
                },
                cisPeptides: bondOptions.showCisPeptides !== false,
            });
            this.throwIfStale(options);
            own.pick_info.selected_sections = selectedSections(own.owners, this.parentMolecule.residueSelectionCid);
            // The cis peptides' marks, a buffer of their own after the bonds' (as Coot's markup comes)
            const { cis_peptides: cisPeptides, ...bonds } = own;
            return cisPeptides ? [bonds, { ...cisPeptides, pick_info: {} } as unknown as PickableMesh] : [bonds];
        } catch (err) {
            if (!isMissingCootFunction(err)) throw err;
            console.warn("This Coot has no get_bonds_topology: Coot draws the bonds");
            return null;
        }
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
                displayObject.symmetryOperators = this.parentMolecule.symmetryOperators ?? [];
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
    async getResidueHighlightBuffers(selectionString: string, colour: number[], isResidueRange: boolean = false,
                                     leaveOut?: (atom: moorhen.AtomInfo) => boolean) : Promise<PickableMesh[]> {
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

        const selectedGemmiAtoms = (await this.parentMolecule.gemmiAtomsForCid(modifiedSelection)).filter(atom => !leaveOut?.(atom));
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
    async getCootContactDotsCidBuffers(cid: string, options?: WorkerCommandOptions) : Promise<PickableMesh[]>{
        try {
            const contactDotsMesh = await this.workerCommand.contact_dots_for_ligand(this.parentMolecule.molNo, cid, this.bondOptions.smoothness, options);
            const objects = [{ ...contactDotsMesh, pick_info: {} }];
            return objects;
        } catch (err) {
            rethrowIfSquashed(err);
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
    async getBloboidsBuffers(cid: string, options?: WorkerCommandOptions): Promise<PickableMesh[]> {
        const colours = (this.colourRules ?? []).flatMap(rule => rule.getUserDefinedColours());
        try {
            const bloboidsMesh = await this.workerCommand.draw_bloboids(this.parentMolecule.molNo, cid, colours, options);
            return [{ ...bloboidsMesh, pick_info: {} }];
        } catch (err) {
            rethrowIfSquashed(err);
            console.log(err);
            return [];
        }
    }

    /**
     * Get representation buffers for the glycoblocks representation
     * @param {string} cid - The CID selection for this representation
     * @returns {libcootApi.InstancedMeshJS[]} The representation buffers
     */
    async getGlycoBlockBuffers(cid: string, options?: WorkerCommandOptions) : Promise<PickableMesh[]>{
        try {
            const glycoBlocksMesh = await this.workerCommand.DrawGlycoBlocks(
                this.parentMolecule.molNo,
                cid,
                this.parentMolecule.store.getState().generalStates.glycoBlocksPrivateerSymbols ?? true,
                options
            );
            // Blocks carrying a text label come as their own geometries; give them the texture.
            addGlycoBlockLabelTextures(glycoBlocksMesh);
            const objects = [{...glycoBlocksMesh,pick_info:{}}];
            return objects;
        } catch (err) {
            rethrowIfSquashed(err);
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
    async getHBondBuffers(cid: string, labelled: boolean = false, options?: WorkerCommandOptions) : Promise<PickableMesh[]> {
        const hBonds = [];
        const splitHBondedToCids = cid.split("||");
        for (let isplit = 0; isplit < splitHBondedToCids.length; isplit++) {
            const splitHBonds = await this.workerCommand.get_h_bonds(this.parentMolecule.molNo, splitHBondedToCids[isplit], false, options);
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
    async getLigandValidationBuffers(cid: string, options?: WorkerCommandOptions) : Promise<PickableMesh[]>{
        const mesh = await this.workerCommand.get_mesh_for_ligand_validation_vs_dictionary(this.parentMolecule.molNo, cid, options);
        try {
            const objects = [{...mesh,pick_info:{}}];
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
    async getCootChemicalFeaturesCidBuffers(cid: string, options?: WorkerCommandOptions) : Promise<PickableMesh[]>{
        const mesh = await this.workerCommand.get_chemical_features_mesh(this.parentMolecule.molNo, cid, options);
        try {
            const objects = [{...mesh,pick_info:{}}];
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
    async getMetaBallBuffers(cid: string, options?: WorkerCommandOptions) : Promise<PickableMesh[]>{
        if (gpuMetaBallsSetting.enabled) {
            try {
                const objects = await this.getMetaBallBuffersOnGpu(cid, options);
                if (objects) return objects.map(withInfluencePick);
            } catch (err) {
                rethrowIfSquashed(err);
                console.warn("GPU MetaBalls failed; making them with Coot instead.", err);
            }
        }
        const metaBalls = await this.workerCommand.DrawMoorhenMetaBalls(
            this.parentMolecule.molNo, cid, METABALLS_GRID_SIZE, METABALLS_RADIUS, METABALLS_ISO_LEVEL, 4, options
        );
        const objects = [{ ...metaBalls.mesh, pick_info: metaBalls.pick_info }];
        return objects.map(withInfluencePick);
    }

    /**
     * The same MetaBalls mesh made with WebGPU compute: Coot supplies the spheres, as it does for
     * DrawMoorhenMetaBalls, and the field, marching cubes and per-vertex pass run on the GPU.
     * Null when WebGPU is not available. See WebGPUComponents/metaballs.
     */
    async getMetaBallBuffersOnGpu(cid: string, options?: WorkerCommandOptions) : Promise<PickableMesh[] | null>{
        const generator = await sharedGpuMetaBalls();
        if (!generator) return null;
        const started = performance.now();
        const spheres = await this.workerCommand.get_bonds_mesh_for_selection_instanced(
            this.parentMolecule.molNo, cid, [...METABALLS_SPHERE_ARGS], "instanced_mesh_perfect_spheres", options
        );
        const spheresMs = performance.now() - started;
        const { input, pickPoints } = metaballsInputFromSpheres(spheres as never, METABALLS_RADIUS);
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
    async getRamachandranBallBuffers(options?: WorkerCommandOptions) : Promise<PickableMesh[]> {
        const ramaMesh = await this.workerCommand.get_ramachandran_validation_markup_mesh(this.parentMolecule.molNo, options);
        const objects = [{...ramaMesh,pick_info:{}}];
        return objects;
    }

    /**
     * Get representation buffers for the gaussian surf. representation
     * @param {string} cid - The CID selection for this representation
     * @returns {libcootApi.InstancedMeshJS[]} The representation buffers
     */
    async getCootGaussianSurfaceBuffers(options?: WorkerCommandOptions): Promise<PickableMesh[]> {
        const args = this.useDefaultGaussianSurfaceSettings ? this.parentMolecule.gaussianSurfaceSettings : this.gaussianSurfaceSettings;
        const surfaceMesh = await this.workerCommand.get_gaussian_surface(
            this.parentMolecule.molNo, args.sigma, args.countourLevel, args.boxRadius, args.gridScale, args.bFactor, options
        );
        try {
            const objects = [{ ...surfaceMesh, pick_info: {} }];
            if (objects.length > 0 && this.parentMolecule.gemmiStructure && !this.parentMolecule.gemmiStructure.isDeleted()) {
                const flippedNormalsObjects = objects.map(object => {
                    const flippedNormalsObject = { ...object };
                    flippedNormalsObject.idx_tri = object.idx_tri.map(element => element.map(subElement => subElement.reverse())) as typeof object.idx_tri;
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
    async getCootCavities(options?: WorkerCommandOptions): Promise<void> {
        try {
            const cavityMeshes = await this.workerCommand.get_cavities(this.parentMolecule.molNo, options);
            const meshes = cavityMeshes.map(object => {
                 const flippedNormalsObject = { ...object };
                 flippedNormalsObject.idx_tri = object.idx_tri.map(element => element.map(subElement => subElement.reverse())) as typeof object.idx_tri;
                 return flippedNormalsObject;
            });
            this.cavities = {index: 1, mesh: meshes };
        } catch (err) {
            rethrowIfSquashed(err);
            console.log(err);
        }
    }

    async getCootCavitiesBuffers(options?: WorkerCommandOptions) {
        if (!this.cavities) {
            await this.getCootCavities(options);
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
    async getCootContactDotsBuffers(options?: WorkerCommandOptions) : Promise<PickableMesh[]>{
        const contactDotsMesh = await this.workerCommand.all_molecule_contact_dots(this.parentMolecule.molNo, this.bondOptions.smoothness, options);
        try {
            const objects = [{...contactDotsMesh,pick_info:{}}];
            return objects;
        } catch (err) {
            console.log(err);
        }
    }

    /**
     * Get representation buffers for the molecule-wide rotamer dodec. representation
     * @returns {libcootApi.InstancedMeshJS[]} The representation buffers
     */
    async getRotamerDodecahedraBuffers(options?: WorkerCommandOptions) : Promise<PickableMesh[]>{
        const dodecsMesh = await this.workerCommand.get_rotamer_dodecs_instanced(this.parentMolecule.molNo, options);
        try {
            const objects = [{...dodecsMesh,pick_info:{}}];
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
    async applyColourRules(options?: DrawOptions, forCoot: boolean = false) {
        // Bloboids take their colours with the request (getBloboidsBuffers).
        if (!this.styleHasColourRules || this.style === "bloboids") {
            return;
        }
        // Moorhen's own ribbons colour themselves: Coot only needs the rules if it draws (getM2TRepresentationBuffers
        // asks with forCoot if it falls back to Coot).
        if (!forCoot && this.drawsOwnRibbons()) {
            return;
        }
        // Moorhen's own bonds colour themselves too (getOwnBondBuffers); if they fall back to Coot, it asks with forCoot.
        if (!forCoot && this.drawsOwnBonds()) {
            return;
        }

        await this.updateColourRules();
        this.throwIfStale(options);
        await this.workerCommand.delete_colour_rules(this.parentMolecule.molNo);

        if (this.colourRules?.length > 0) {
            if (this.styleIsCootBondRepresentation || this.styleIsCombinedRepresentation) {
                const colourObjectList: { cid: string; rgba: number[]; applyColourToNonCarbonAtoms: boolean }[] = [];
                this.colourRules.forEach(rule => {
                    colourObjectList.push(...rule.getUserDefinedColours());
                });
                // FIXME: Here we just take applyColourToNonCarbonAtoms from the first colour rule but this needs
                // to be done in a colour by colour basis.
                this.throwIfStale(options);
                await this.workerCommand.set_bond_colours(this.parentMolecule.molNo, colourObjectList, colourObjectList[0].applyColourToNonCarbonAtoms);
            }
            if (!this.styleIsCootBondRepresentation || this.styleIsCombinedRepresentation) {
                for (let colourRuleIndex = 0; colourRuleIndex < this.colourRules.length; colourRuleIndex++) {
                    const colourRule = this.colourRules[colourRuleIndex];
                    this.throwIfStale(options);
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
        // Coot makes the file, so it needs the colour rules even where Moorhen draws (its own bonds)
        await this.applyColourRules(undefined, true);
        if (OWN_RIBBON_STYLES.includes(this.style) && ribbonSettings.enabled) {
            const built = await this.buildRibbons(this.style, this.cid);
            if (built) return exportRibbonMesh(built.mesh, "obj");
        }
        let gltfData: ArrayBuffer;
        if (this.styleIsCootBondRepresentation || this.styleIsCombinedRepresentation) {
            const bondArgs = this.getBondArgs(this.style);
            const state = this.parentMolecule.store.getState();
            const drawMissingLoops = state.sceneSettings.drawMissingLoops;
            gltfData = await this.workerCommand.export_molecule_as_mesh_file(this.parentMolecule.molNo, this.cid, bondArgs, drawMissingLoops, "obj");
        } else if (this.styleIsM2tRepresentation || this.styleIsCombinedRepresentation) {
            const { m2tStyle, m2tSelection } = this.getM2tArgs(this.style, this.cid);
            const ssUsageScheme = this.getM2tSsUsageScheme();
            gltfData = await this.workerCommand.export_molecular_representation_as_mesh_file(
                this.parentMolecule.molNo, m2tSelection, "", m2tStyle, ssUsageScheme, "obj"
            );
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
        // Coot makes the file, so it needs the colour rules even where Moorhen draws (its own bonds)
        await this.applyColourRules(undefined, true);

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
        // Moorhen's own ribbons and worms export what is on screen (outward-facing already).
        if (OWN_RIBBON_STYLES.includes(this.style) && ribbonSettings.enabled) {
            const built = await this.buildRibbons(this.style, this.cid);
            if (built) return exportRibbonMesh(built.mesh, fileType);
        }
        if (!(this.style === "MetaBalls") && (this.styleIsCootBondRepresentation || this.styleIsCombinedRepresentation)) {
            const bondArgs = this.getBondArgs(this.style);
            const state = this.parentMolecule.store.getState();
            const drawMissingLoops = state.sceneSettings.drawMissingLoops;
            gltfData = await this.workerCommand.export_molecule_as_mesh_file(
                this.parentMolecule.molNo, this.cid, bondArgs, drawMissingLoops, fileType as MeshFileType
            );
        } else if (!(this.style === "MetaBalls") && (this.styleIsM2tRepresentation || this.styleIsCombinedRepresentation)) {
            const { m2tStyle, m2tSelection } = this.getM2tArgs(this.style, this.cid);
            const ssUsageScheme = this.getM2tSsUsageScheme();
            gltfData = await this.workerCommand.export_molecular_representation_as_mesh_file(
                this.parentMolecule.molNo, m2tSelection, "", m2tStyle, ssUsageScheme, fileType as MeshFileType,
                this.getWormResidueProperties(), this.getWormM2tIntParameters()
            );
        } else if (this.style === "MetaBalls") {
            gltfData = await this.workerCommand.export_metaballs_as_mesh_file(this.parentMolecule.molNo, this.cid, 0.2, 0.67, 1.8, fileType as MeshFileType);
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
