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
import type { MoorhenMolecule } from "@/utils/MoorhenMolecule";
import { densityUnderPointer } from "@/utils/densityUnderPointer";
import { MOORHEN_3D_OBJECT_TAG_KIND } from "@/utils/enums";
import { PROTEIN_MUTATE_TYPES, residueKindFromAtoms, residueKindFromName } from "@/utils/residueKinds";
import { selectionIncludes } from "@/utils/residueSelectionCids";
import { sectionOutranksAtom, sectionResidue } from "@/utils/sectionResidue";
import { atomInfoToResSpec, cidToSpec } from "@/utils/utils";
import type { DrawnAs, MenuTarget, ResidueClass, ResidueSpec, ResidueTarget } from "./types";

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

/**
 * How far behind the top of the density clicked (PointedDensity.peakDistance) an atom can be and
 * still be in that density rather than behind it, Å: about an atom's radius, and less than any
 * distance between two atoms.
 */
const ATOM_IN_DENSITY_DEPTH = 1.0;

/**
 * How much of the fog's fade hides a thing from the eye: at 95% of the way from where the fog
 * begins to where it is complete, an atom or a blob is drawn in a twentieth of its colour or less,
 * and a right click there is a click on empty space (the user, 2026-12-16: "some part of the
 * screen look empty of density or residue ... in reality this is not empty it is hidden in the
 * fog"). Anything less faded is as before.
 */
const FOG_HIDES = 0.95;

/**
 * Whether the point `along` Å from the front of the pointer's line is hidden in the fog. The fog
 * is linear in the distance from the eye (the shaders' fogFactor), and so is that distance along
 * the line, from its front end to its back. No fog: nothing is hidden.
 */
const fogged = (fog: RightClickDetail["fog"], eye: number): boolean => (eye - fog.start) / (fog.end - fog.start) >= FOG_HIDES;

const hiddenInFog = (detail: RightClickDetail, along: number): boolean => {
    const { fog, ray } = detail;
    if (!fog || !(fog.end > fog.start)) return false;
    const line = Math.hypot(ray.back[0] - ray.front[0], ray.back[1] - ray.front[1], ray.back[2] - ray.front[2]);
    if (!(line > 0)) return false;
    return fogged(fog, fog.frontEye + (fog.backEye - fog.frontEye) * (along / line));
};

/**
 * Whether what was clicked as a residue is hidden in the fog: the atom, on the model. Never on a
 * ribbon or a surface. What is seen there is the mesh's face, not the atom standing for the
 * residue, which can lie well behind it (a surface's deep inside); and the renderer's depth for
 * a face is unreliable where the front clip plane cuts a surface open (the far end of the chord
 * through it, which can lie past the back of the slab). Judged by either, a surface plainly seen
 * opened the scene's wheel at the default fog: 11 presses in 35.
 */
const residueHiddenInFog = (detail: RightClickDetail, drawn: DrawnAs, atomAlong: number): boolean =>
    drawn === "model" && hiddenInFog(detail, atomAlong);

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

/** How far a point is from the line through `front` and `back`. */
const distanceFromLine = (point: Point, front: Point, back: Point): number => {
    const along = subtract(back, front);
    const offset = subtract(point, front);
    const length = dot(along, along);
    const t = length > 1e-12 ? dot(offset, along) / length : 0;
    const apart = subtract(offset, [along[0] * t, along[1] * t, along[2] * t]);
    return Math.sqrt(dot(apart, apart));
};

/** An atom under the pointer, its molecule, and the buffer it was found in (null if not known). */
type PointedAtom = { molecule: MoorhenMolecule; atom: RightClickDetail["atom"]; bufferId: string | null };

/** Styles that draw the model's atoms: bonds, spheres, the hover's balls, a residue's surroundings as sticks. */
const MODEL_STYLES: readonly string[] = [
    "CBs",
    "CAs",
    "ligands",
    "VdwSpheres",
    "adaptativeBonds",
    "crossRepresentationLinks",
    "residue_environment",
    "hover",
];
/** Cartoons of the chain, and of what hangs off it. */
const RIBBON_STYLES: readonly string[] = ["CRs", "Worm", "Tubes", "Calpha", "DishyBases", "StickBases", "glycoBlocks"];
const SURFACE_STYLES: readonly string[] = ["MolecularSurface", "VdWSurface", "AccessibleSurface", "gaussian", "MetaBalls", "bloboids"];

/**
 * What the residue was clicked on as, by the style of the representation the buffer belongs to;
 * null for one that does not answer a right click (the user, 2026-12-15: "most other
 * representation should probably not react to right click") - H-bonds, contact dots, Ramachandran
 * balls, rotamer dodecahedra, restraints, environment distances, the unit cell, a representation
 * gone since the hover. A right click there is on nothing, as on empty space: density, or the
 * scene's wheel. With no buffer known (a hover that did not come from the renderer), the model.
 */
const drawnAs = (molecule: MoorhenMolecule, bufferId: string | null): DrawnAs | null => {
    if (!bufferId) return "model";
    const representation = [...molecule.representations, molecule.adaptativeBondsRepresentation].find(
        candidate => Array.isArray(candidate?.buffers) && candidate.buffers.some(buffer => buffer.id === bufferId)
    );
    const style = representation?.style;
    if (MODEL_STYLES.includes(style)) return "model";
    if (RIBBON_STYLES.includes(style)) return "ribbon";
    if (SURFACE_STYLES.includes(style)) return "surface";
    return null;
};

/**
 * The atom of the residue a CID names that is nearest the pointer's line, standing for a residue
 * a mesh picked; null if the molecule has no such residue (a mesh not yet redrawn after an edit).
 */
const residueAtomNearestLine = async (
    molecule: MoorhenMolecule,
    cid: string,
    ray: RightClickDetail["ray"],
    bufferId: string | null
): Promise<PointedAtom | null> => {
    const spec = cidToSpec(cid);
    const atoms = (await molecule.gemmiAtomsForCid(`//${spec.chain_id}/${spec.res_no}/*`)).filter(
        atom => !spec.res_name || atom.res_name === spec.res_name
    );
    let nearest: RightClickDetail["atom"] | null = null;
    let nearestDistance = Infinity;
    for (const atom of atoms) {
        const distance = distanceFromLine([atom.x, atom.y, atom.z], ray.front, ray.back);
        if (distance < nearestDistance) {
            nearest = atom;
            nearestDistance = distance;
        }
    }
    return nearest ? { molecule, atom: nearest, bufferId } : null;
};

/**
 * The atom the pointer is on, and its molecule; null for none.
 *
 * What the hover settled on, when it last reported at this very point (detail.hoverIsHere): the
 * store's hoveredAtom, which is what is lit and labelled - an atom of the bonds, or the residue of
 * a ribbon section or surface patch, for which its atom nearest the pointer's line stands. The two
 * findings under the pointer (the nearest atom, the labelled piece of mesh) are settled there and
 * only there, so the wheel opens on what the user sees picked. Going by the nearest atom alone, it
 * did not: on a surface - which has no atoms of its own - that is some other buffer's, often far
 * behind; on a ribbon it flips between neighbours with a pixel of movement.
 *
 * Where the hover has not reported (a long press on a touch screen, hovering off, a press quicker
 * than the hover's debounce), the pointer's own findings, settled by the hover's rule
 * (utils/sectionResidue.ts).
 */
const pointedAtom = async (detail: RightClickDetail, state: RootState): Promise<PointedAtom | null> => {
    if (detail.hoverIsHere) {
        const { molecule, cid, atomInfo, bufferId = null } = state.hoveringStates.hoveredAtom;
        if (!molecule || !cid) return null;
        if (atomInfo) return { molecule, atom: atomInfo, bufferId };
        return residueAtomNearestLine(molecule, cid, detail.ray, bufferId);
    }
    const molecules = state.molecules.moleculeList as unknown as MoorhenMolecule[];
    const atomMolecule =
        detail.atom && detail.buffer ? (molecules.find(candidate => candidate.buffersInclude(detail.buffer)) ?? null) : null;
    const piece = sectionResidue(detail.section, molecules);
    if (piece && sectionOutranksAtom(piece.molecule, atomMolecule)) {
        return residueAtomNearestLine(piece.molecule, piece.cid, detail.ray, detail.section.buffer.id);
    }
    return atomMolecule ? { molecule: atomMolecule, atom: detail.atom, bufferId: detail.buffer.id } : null;
};

const residueTarget = async (molecule: MoorhenMolecule, spec: ResidueSpec, drawn: DrawnAs): Promise<ResidueTarget> => {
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
        drawnAs: drawn,
        isStandard,
        hasRotamers: isStandard && resName !== "GLY" && resName !== "ALA",
        isChainEnd,
        hasAltConf: Boolean(spec.alt_conf),
        modifications: residueClass === "protein" ? (MODIFICATIONS[resName] ?? []) : [],
        anchor: bonding?.anchor ?? "",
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
 * nearly always one - and it may be one in front of the clip plane, which is not drawn: the line
 * starts at that plane, and such an atom does not outrank density that is.)
 *
 * It yields as well to an atom that is in the density clicked (PointedDensity.covers) at the depth clicked:
 * the atom under the pointer is the one highlighted, and with its density round it, it is what
 * was aimed at - whatever else that density holds (a peak of the difference map beside a water,
 * say, or an unbuilt group joined to the residue). Not to an atom further back than that: where
 * a blob's density runs on into the model's behind it, the atom behind is in the same contour,
 * and it is still the blob that was clicked.
 *
 * The atom is the one the hover settled on, or one of the residue it lights on a ribbon or a
 * surface (pointedAtom); which of those it was clicked on as is part of the target (drawnAs). An
 * atom of a representation that does not answer a right click (H-bonds, contact dots...) is not.
 *
 * An atom of a residue in the residue selection is the selection: its wheel acts on all of it.
 *
 * An atom or density hidden in the fog (hiddenInFog) is not a target: what looks like empty space
 * opens the scene's wheel.
 */
export const resolveTarget = async (detail: RightClickDetail, store: Store<RootState>): Promise<MenuTarget> => {
    const state = store.getState();

    if (detail.picked?.kind === MOORHEN_3D_OBJECT_TAG_KIND && (!detail.atom || detail.onMesh)) {
        const object = state.threeDObjects.objects.find(candidate => candidate.uniqueId === detail.picked.tag);
        if (object) return { kind: "threeDObject", object };
    }

    const vector = vectorUnderPointer(detail, state);
    if (vector) return { kind: "vector", vector };

    // Density is a target where it has no model in it (utils/densityUnderPointer.ts)
    const density = await densityUnderPointer(detail.ray, state);
    // Hidden in the fog where it is entered: not there, for a right click
    const blob = density?.unbuilt && !hiddenInFog(detail, density.distance) ? density : null;

    const pointed = await pointedAtom(detail, state);
    // Drawn by a representation that does not answer a right click: nothing under the pointer
    const drawn = pointed ? drawnAs(pointed.molecule, pointed.bufferId) : null;
    if (pointed && drawn) {
        const { molecule } = pointed;
        const { front, back } = detail.ray;
        const along = subtract(back, front);
        const atom: Point = [pointed.atom.x, pointed.atom.y, pointed.atom.z];
        const atomDistance = dot(subtract(atom, front), along) / Math.sqrt(dot(along, along));
        const inDensityClicked = blob !== null && atomDistance <= blob.peakDistance + ATOM_IN_DENSITY_DEPTH && blob.covers(atom);
        // An atom hidden in the fog is not there, for a right click: what is in front of it, or the scene
        const atomIsClicked =
            !residueHiddenInFog(detail, drawn, atomDistance) &&
            (!blob || (atomDistance >= 0 && (atomDistance <= blob.distance || inDensityClicked)));
        if (atomIsClicked) {
            const spec = atomInfoToResSpec(pointed.atom);
            const selection = state.generalStates.residueSelection;
            if (await selectionIncludes(selection, molecule, spec.chain_id, spec.res_no)) {
                return { kind: "selection", molecule, selection, drawnAs: drawn };
            }
            return residueTarget(molecule, spec, drawn);
        }
    }

    if (blob) return { kind: "blob", map: blob.map, ...blob.unbuilt };

    return { kind: "scene" };
};
