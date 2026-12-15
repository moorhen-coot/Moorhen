/**
 * What was right-clicked.
 *
 * The renderer reports a position and what it found there (RightClickDetail) without knowing
 * what any of it means. This is where that becomes a target the menu can offer actions for: a
 * residue and what sort of residue it is, a 3D object, a vector, a blob of density with no model
 * in it, or nothing in particular.
 */
import type { Store } from "@reduxjs/toolkit";
import type { RightClickDetail } from "@/WebGLgComponents/mgWebGLParts/eventHandlers";
import { selectionCentroid } from "@/WebGLgComponents/vectorsDraw";
import type { RootState } from "@/store";
import type { MoorhenVector } from "@/store/vectorsSlice";
import type { MoorhenMap } from "@/utils/MoorhenMap";
import type { MoorhenMolecule } from "@/utils/MoorhenMolecule";
import { currentRadius } from "@/utils/Representation/mapRepresentationData";
import { MOORHEN_3D_OBJECT_TAG_KIND } from "@/utils/enums";
import { segmentInsideSphere } from "@/utils/goToBlob";
import { type ContourCrossing, firstContourCrossing, floodBlob } from "@/utils/mapBlob";
import { PROTEIN_MUTATE_TYPES, residueKindFromAtoms, residueKindFromName } from "@/utils/residueKinds";
import { atomInfoToResSpec } from "@/utils/utils";
import type { BlobTarget, MenuTarget, ResidueClass, ResidueSpec, ResidueTarget } from "./types";

type Point = [number, number, number];

/**
 * Residues that can be turned into a modified form of themselves by replacing them, by residue
 * name. Each is a residue code Coot's replace_residue() can make given its dictionary, which is
 * fetched when missing.
 *
 * Glycosylation is not here: a sugar is added to ASN, it does not replace it.
 */
const MODIFICATIONS: Record<string, { code: string; label: string }[]> = {
    SER: [{ code: "SEP", label: "Phosphoserine" }],
    THR: [{ code: "TPO", label: "Phosphothreonine" }],
    TYR: [{ code: "PTR", label: "Phosphotyrosine" }],
    LYS: [
        { code: "ALY", label: "Acetyl-lysine" },
        { code: "MLZ", label: "Methyl-lysine" },
        { code: "MLY", label: "Dimethyl-lysine" },
        { code: "M3L", label: "Trimethyl-lysine" },
    ],
    CYS: [
        { code: "CSO", label: "S-hydroxycysteine" },
        { code: "OCS", label: "Cysteine sulfonic acid" },
    ],
    PRO: [{ code: "HYP", label: "Hydroxyproline" }],
    MET: [{ code: "MSE", label: "Selenomethionine" }],
};

/** How close to a vector's axis the pointer must be to count as on it, in pixels. */
const VECTOR_PICK_PIXELS = 7;

/**
 * How much of each end of a vector is left to whatever is there. A vector drawn between two
 * atoms ends on them, and near an end the atom is the finer thing to have been aiming at.
 */
const VECTOR_END_MARGIN = 0.12;

const subtract = (a: Point, b: Point): Point => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const dot = (a: Point, b: Point): number => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const clamp01 = (value: number): number => Math.max(0, Math.min(1, value));

/**
 * The closest approach of two segments: the distance, and how far along the second (0 to 1) its
 * nearest point is.
 */
const segmentSegmentDistance = (p1: Point, q1: Point, p2: Point, q2: Point): { distance: number; t: number } => {
    const d1 = subtract(q1, p1);
    const d2 = subtract(q2, p2);
    const r = subtract(p1, p2);
    const a = dot(d1, d1);
    const e = dot(d2, d2);
    const f = dot(d2, r);
    let s = 0;
    let t = 0;
    if (a > 1e-12 && e > 1e-12) {
        const b = dot(d1, d2);
        const c = dot(d1, r);
        const denominator = a * e - b * b;
        s = denominator > 1e-12 ? clamp01((b * f - c * e) / denominator) : 0;
        t = (b * s + f) / e;
        if (t < 0) {
            t = 0;
            s = clamp01(-c / a);
        } else if (t > 1) {
            t = 1;
            s = clamp01((b - c) / a);
        }
    } else if (e > 1e-12) {
        t = clamp01(f / e);
    } else if (a > 1e-12) {
        s = clamp01(-dot(d1, r) / a);
    }
    const c1: Point = [p1[0] + d1[0] * s, p1[1] + d1[1] * s, p1[2] + d1[2] * s];
    const c2: Point = [p2[0] + d2[0] * t, p2[1] + d2[1] * t, p2[2] + d2[2] * t];
    const separation = subtract(c1, c2);
    return { distance: Math.sqrt(dot(separation, separation)), t };
};

/** The two ends of a vector, as vectorsDraw places them; null if either cannot be found. */
const vectorEnds = (vector: MoorhenVector, molecules: MoorhenMolecule[]): [Point, Point] | null => {
    let from: Point | null = null;
    let to: Point | null = null;
    if (vector.coordsMode === "points") {
        from = [vector.xFrom, vector.yFrom, vector.zFrom];
        to = [vector.xTo, vector.yTo, vector.zTo];
    } else {
        if (vector.coordsMode === "atompoint") {
            to = [vector.xTo, vector.yTo, vector.zTo];
        }
        if (vector.molFromUniqueId !== undefined && vector.cidFrom.length > 0) {
            const molecule = molecules.find(mol => mol.uniqueId === vector.molFromUniqueId);
            from = molecule ? selectionCentroid(molecule, vector.cidFrom) : null;
        }
        if (vector.coordsMode === "atoms" && vector.molToUniqueId !== undefined && vector.cidTo.length > 0) {
            const molecule = molecules.find(mol => mol.uniqueId === vector.molToUniqueId);
            to = molecule ? selectionCentroid(molecule, vector.cidTo) : null;
        }
    }
    return from && to ? [from, to] : null;
};

/**
 * The vector the pointer is on, if any.
 *
 * Vectors carry no pick labels, so the renderer cannot say; the pointer's ray is tested against
 * each vector's axis here instead. Depth is not considered: a vector behind a surface is still
 * found. Giving vectors pick labels of their own would be the proper fix.
 */
const vectorUnderPointer = (detail: RightClickDetail, state: RootState): MoorhenVector | null => {
    const vectors = state.vectors.vectorsList;
    if (vectors.length === 0) return null;
    const molecules = state.molecules.moleculeList as unknown as MoorhenMolecule[];
    let best: MoorhenVector | null = null;
    let bestDistance = Infinity;
    for (const vector of vectors) {
        const ends = vectorEnds(vector, molecules);
        if (!ends) continue;
        const { distance, t } = segmentSegmentDistance(detail.ray.front, detail.ray.back, ends[0], ends[1]);
        if (t < VECTOR_END_MARGIN || t > 1 - VECTOR_END_MARGIN) continue;
        const tolerance = Math.max(vector.radius ?? 0.07, VECTOR_PICK_PIXELS * detail.ray.worldPerPixel);
        if (distance <= tolerance && distance < bestDistance) {
            best = vector;
            bestDistance = distance;
        }
    }
    return best;
};

const residueTarget = async (molecule: MoorhenMolecule, spec: ResidueSpec): Promise<ResidueTarget> => {
    const resName = (spec.res_name ?? "").trim().toUpperCase();
    const sequence = molecule.sequences?.find(candidate => candidate.chain === spec.chain_id);
    const sequenceIndex = sequence ? sequence.sequence.findIndex(residue => residue.resNum === spec.res_no) : -1;
    const bonding = (molecule.ligandBonding ?? []).find(
        ligand => ligand.chainName === spec.chain_id && parseInt(ligand.resNum) === spec.res_no && ligand.resName === spec.res_name
    );

    let residueClass: ResidueClass;
    const nameKind = residueKindFromName(resName);
    if (nameKind !== null && nameKind !== "other") {
        residueClass = nameKind;
    } else {
        // A name the lists do not know: a ligand, or a modified residue. Its atoms say which.
        const atoms = await molecule.gemmiAtomsForCid(`//${spec.chain_id}/${spec.res_no}/*`);
        const atomNames = atoms.filter(atom => atom.res_name === spec.res_name).map(atom => atom.name);
        const atomKind = residueKindFromAtoms(atomNames);
        if (sequenceIndex > -1 && (atomKind === "protein" || atomKind === "dna" || atomKind === "rna")) {
            residueClass = atomKind;
        } else if (atomNames.length === 1) {
            residueClass = "ion";
        } else {
            residueClass = bonding?.covalent ? "boundLigand" : "ligand";
        }
    }

    const isPolymer = residueClass === "protein" || residueClass === "dna" || residueClass === "rna";
    let isChainEnd = false;
    if (isPolymer && sequence && sequenceIndex > -1) {
        const residues = sequence.sequence;
        const previous = residues[sequenceIndex - 1];
        const next = residues[sequenceIndex + 1];
        isChainEnd = !previous || !next || previous.resNum < spec.res_no - 1 || next.resNum > spec.res_no + 1;
    }

    const isStandard = residueClass === "protein" && (PROTEIN_MUTATE_TYPES as readonly string[]).includes(resName);

    return {
        kind: "residue",
        molecule,
        spec,
        residueClass,
        isStandard,
        hasRotamers: isStandard && resName !== "GLY" && resName !== "ALA",
        isChainEnd,
        hasAltConf: Boolean(spec.alt_conf),
        modifications: residueClass === "protein" ? (MODIFICATIONS[resName] ?? []) : [],
        anchor: bonding?.anchor ?? "",
    };
};

/**
 * How much of a blob is followed, Å³. Well past the largest ligand; density that runs on beyond
 * it is a protein's (everything joins up at a low level), and is not worth walking through.
 */
const BLOB_MAX_VOLUME = 3000;

/**
 * Density that goes on has no outline to look for atoms in: it counts as modelled where an atom
 * is this close to the point clicked, Å. Inside a modelled residue's density nothing is further
 * than this from an atom; in a ligand's, the protein around it is.
 */
const MODELLED_DISTANCE = 2;

/**
 * The density with no model in it that the pointer is on, if any.
 *
 * The pointer's line is followed through every map that is displayed as a contour, each inside
 * the sphere it is drawn in and at the level it is drawn at: what counts is the contour that is
 * seen. The first one the line goes into, from the front, is the one clicked. It is then a
 * target only if no atom is in that blob of density - the density of the model is not something
 * to fit a ligand into.
 *
 * Symmetry copies of the model are not looked at: their density counts as having no model.
 *
 * @returns The blob, and how far along the pointer's line (from its front end, Å) it is entered.
 */
const blobUnderPointer = async (detail: RightClickDetail, state: RootState): Promise<{ target: BlobTarget; distance: number } | null> => {
    const maps = state.maps as unknown as MoorhenMap[];
    const origin = state.sceneSettings.origin;
    const { front, back } = detail.ray;

    let hit: { map: MoorhenMap; level: number; crossing: ContourCrossing; distance: number } | null = null;
    for (const representation of Object.values(state.mapRepresentations.representations)) {
        if (!representation.visible || representation.style === "slice") continue;
        const map = maps.find(candidate => candidate.uniqueId === representation.mapUid);
        if (!map) continue;
        // The scene origin is the view centre negated; a lock centre is in world coordinates
        const centre: Point = representation.originLock ? [...representation.originLock.centre] : [-origin[0], -origin[1], -origin[2]];
        const ray = segmentInsideSphere(front, back, centre, currentRadius(representation));
        if (!ray) continue;
        const sampler = await map.getGridSampler();
        if (!sampler) continue;
        const crossing = firstContourCrossing(sampler, ray[0], ray[1], representation.contourLevel, map.isDifference);
        if (!crossing) continue;
        const toCrossing = subtract(crossing.point, front);
        const distance = Math.sqrt(dot(toCrossing, toCrossing));
        if (!hit || distance < hit.distance) hit = { map, level: representation.contourLevel, crossing, distance };
    }
    if (!hit) return null;

    const { map, level, crossing } = hit;
    const found = floodBlob(await map.getUnitCellGrid(), crossing.peak, level, crossing.sign, BLOB_MAX_VOLUME);
    const blob = found?.complete ? found : null;
    const position = blob ? blob.centre : crossing.peak;

    // The model nearest the blob is what a water or a ligand placed here is added to. A ligand
    // loaded on its own (to be fitted, say) is not a model to add to, but its atoms are atoms.
    const molecules = state.molecules.moleculeList as unknown as MoorhenMolecule[];
    let nearest: MoorhenMolecule | null = null;
    let nearestDistance = Infinity;
    for (const molecule of molecules) {
        const atoms = await molecule.gemmiAtomsForCid("/*/*/*/*");
        for (const atom of atoms) {
            const distance = Math.hypot(atom.x - position[0], atom.y - position[1], atom.z - position[2]);
            if (crossing.sign === 1) {
                const modelled = blob
                    ? blob.contains(atom.x, atom.y, atom.z)
                    : Math.hypot(atom.x - crossing.peak[0], atom.y - crossing.peak[1], atom.z - crossing.peak[2]) < MODELLED_DISTANCE;
                if (modelled) return null;
            }
            if (!molecule.isLigand && distance < nearestDistance) {
                nearest = molecule;
                nearestDistance = distance;
            }
        }
    }

    return {
        target: { kind: "blob", map, position, sign: crossing.sign, volume: blob ? blob.volume : null, molecule: nearest },
        distance: hit.distance,
    };
};

/**
 * The target of a right click.
 *
 * A 3D object the pointer is genuinely on outranks an atom, by the rule a click uses (see
 * doMouseUp): an atom counts as under the pointer anywhere near the ray at any depth, so
 * otherwise an object drawn round a molecule could be reached almost nowhere. A vector outranks
 * an atom along its middle and yields to one at its ends.
 *
 * Density with no model in it outranks an atom that is behind it, and yields to one in front:
 * whichever of the two is nearer the viewer along the pointer's line is what was clicked. (The
 * atom found is the one nearest that line at any depth, so behind a water's density there is
 * nearly always one.) Density with the model in it is never a target: there the atom is.
 */
export const resolveTarget = async (detail: RightClickDetail, store: Store<RootState>): Promise<MenuTarget> => {
    const state = store.getState();

    if (detail.picked?.kind === MOORHEN_3D_OBJECT_TAG_KIND && (!detail.atom || detail.onMesh)) {
        const object = state.threeDObjects.objects.find(candidate => candidate.uniqueId === detail.picked.tag);
        if (object) return { kind: "threeDObject", object };
    }

    const vector = vectorUnderPointer(detail, state);
    if (vector) return { kind: "vector", vector };

    const blob = await blobUnderPointer(detail, state);

    if (detail.atom && detail.buffer) {
        const molecules = state.molecules.moleculeList as unknown as MoorhenMolecule[];
        const molecule = molecules.find(candidate => candidate.buffersInclude(detail.buffer));
        if (molecule) {
            const { front, back } = detail.ray;
            const along = subtract(back, front);
            const atomDistance = dot(subtract([detail.atom.x, detail.atom.y, detail.atom.z], front), along) / Math.sqrt(dot(along, along));
            if (!blob || atomDistance <= blob.distance) return residueTarget(molecule, atomInfoToResSpec(detail.atom));
        }
    }

    if (blob) return blob.target;

    return { kind: "scene" };
};
