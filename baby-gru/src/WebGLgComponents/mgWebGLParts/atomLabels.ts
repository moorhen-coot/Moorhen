import type { Store } from "@reduxjs/toolkit";
import type { RootState } from "../../store/MoorhenReduxStore";
import { addAnnotation, newAnnotation, removeAnnotationById, updateAnnotation } from "../../store/annotationsSlice";
import type { MoorhenAnnotation } from "../../store/annotationsSlice";
import { SOURCE_ATOM_LABEL, TAG_ATOM, TAG_MOLECULE, TAG_SOURCE, TAG_SYMOP, type Tags } from "../../utils/tags";
import { revealSidePanel } from "./measureVectors";
import { atomLabelParts, bFactorOccupancyText, naturalAtomLabel } from "../../utils/atomLabelText";
import type { AtomLabelDefaults } from "../../store/labelSettingsSlice";
import type { gemmi } from "../../types/gemmi";

/** An atom clicked to be labelled: on an atom of a loaded molecule, or a symmetry copy (a point). */
export type ClickedAtomLabel = {
    /** The atom's selection, as parseAtomInfoLabel writes it. */
    cid: string;
    /** For a symmetry copy: which, by its operator (n_klm), when known. */
    symop?: string | null;
    /** The molecule the atom (or the atom a symmetry copy is of) is in, when known. */
    moleculeUniqueId?: string;
    bFactor?: number;
    occupancy?: number;
    position: [number, number, number];
    atom: { moleculeUniqueId: string; cid: string } | null;
};

/** What an atom label says, as the defaults have it: the atom, named or by selection, and maybe its B-factor and occupancy then. */
export const atomLabelText = (clicked: ClickedAtomLabel, defaults: AtomLabelDefaults): string => {
    const { residue, residueNumber, atom } = atomLabelParts(clicked.cid);
    const name =
        defaults.format === "cid"
            ? clicked.cid
            : defaults.format === "residue"
              ? residue
              : defaults.format === "number"
                ? residueNumber
                : defaults.format === "atom"
                ? atom
                : defaults.format === "residueAtom"
                  ? [residue, atom].filter(Boolean).join(" - ")
                  : naturalAtomLabel(clicked.cid);
    const parts = [clicked.symop ? `${name} ${clicked.symop}` : name];
    if (defaults.bFactorOccupancy && clicked.bFactor !== undefined && clicked.occupancy !== undefined) {
        parts.push(bFactorOccupancyText(clicked.bFactor, clicked.occupancy));
    }
    return parts.join(" · ");
};

/**
 * Label the clicked atom, or take its label away if it has one (the label shortcut).
 *
 * The label is an annotation, tagged as an atom label: listed in the Annotations panel, kept by
 * scenes and sessions, and on the atom (by its selection), so it follows the atom when it moves.
 * A symmetry copy, which has no selection of its own, is labelled where it is. Written and styled
 * as the atom label defaults say (labelSettings.atomLabelDefaults). A new one shows the Annotations panel (see revealSidePanel).
 */
export const toggleAtomLabel = (store: Store<RootState>, clicked: ClickedAtomLabel) => {
    const { annotations, labelSettings } = store.getState();
    const { format: _format, bFactorOccupancy: _bOcc, ...style } = labelSettings.atomLabelDefaults;
    const [x, y, z] = clicked.position;
    const existing = annotations.annotationsList.find(
        annotation =>
            annotation.tags?.[TAG_SOURCE] === SOURCE_ATOM_LABEL &&
            (clicked.atom
                ? annotation.positionMode === "atom" && annotation.molUniqueId === clicked.atom.moleculeUniqueId && annotation.cid === clicked.atom.cid
                : annotation.positionMode === "point" && Math.hypot(annotation.x - x, annotation.y - y, annotation.z - z) < 1e-3)
    );
    if (existing) {
        store.dispatch(removeAnnotationById(existing.uniqueId));
        return;
    }
    store.dispatch(
        addAnnotation(
            newAnnotation({
                ...style,
                text: atomLabelText(clicked, labelSettings.atomLabelDefaults),
                positionMode: clicked.atom ? "atom" : "point",
                molUniqueId: clicked.atom?.moleculeUniqueId ?? "",
                cid: clicked.atom?.cid ?? "",
                x,
                y,
                z,
                tags: atomLabelTags(clicked),
            })
        )
    );
    revealSidePanel(store, "annotations");
};

/**
 * An atom label's tags: that it is one, and which atom it is of - so that it can be written again
 * (applyAtomLabelDefaults), a symmetry copy's included, whose annotation sits at a point.
 */
const atomLabelTags = (clicked: ClickedAtomLabel): Tags => ({
    [TAG_SOURCE]: SOURCE_ATOM_LABEL,
    [TAG_ATOM]: clicked.cid,
    ...((clicked.moleculeUniqueId ?? clicked.atom?.moleculeUniqueId) && { [TAG_MOLECULE]: clicked.moleculeUniqueId ?? clicked.atom.moleculeUniqueId }),
    ...(clicked.symop && { [TAG_SYMOP]: clicked.symop }),
});

/** The atom labels the defaults can be applied to: unedited (an edited one is the user's own) and not locked. */
export const reapplicableAtomLabels = (annotations: MoorhenAnnotation[]) =>
    annotations.filter(annotation => annotation.tags?.[TAG_SOURCE] === SOURCE_ATOM_LABEL && !annotation.locked);

/** An atom's B-factor and occupancy as the model has them now, or null if it cannot be found. */
const currentBFactorOccupancy = (molecule: { gemmiStructure: gemmi.Structure } | undefined, cid: string): { bFactor: number; occupancy: number } | null => {
    if (!molecule?.gemmiStructure) return null;
    let atoms = null;
    try {
        atoms = window.gemmiModule.get_atom_info_for_selection(molecule.gemmiStructure, cid, "");
        if (atoms.size() === 0) return null;
        const atom = atoms.get(0);
        return { bFactor: atom.tempFactor, occupancy: atom.occupancy };
    } catch {
        return null;
    } finally {
        atoms?.delete();
    }
};

/**
 * Write the atom labels again as the defaults now say: text and look. B-factors and occupancies,
 * when asked for, are read again from the model, so they are brought up to date too.
 *
 * Only unedited atom labels (reapplicableAtomLabels). One whose atom is not known (a symmetry copy
 * labelled before labels recorded it) or whose values cannot be read keeps its text, and takes the
 * look.
 */
export const applyAtomLabelDefaults = (store: Store<RootState>) => {
    const { annotations, labelSettings, molecules } = store.getState();
    const defaults = labelSettings.atomLabelDefaults;
    const { format: _format, bFactorOccupancy, ...style } = defaults;
    reapplicableAtomLabels(annotations.annotationsList).forEach(annotation => {
        const cid = annotation.tags?.[TAG_ATOM] ?? (annotation.positionMode === "atom" ? annotation.cid : "");
        const moleculeUniqueId = annotation.tags?.[TAG_MOLECULE] ?? annotation.molUniqueId;
        let text = annotation.text;
        if (cid) {
            const values = bFactorOccupancy
                ? currentBFactorOccupancy(molecules.moleculeList.find(mol => mol.uniqueId === moleculeUniqueId), cid)
                : null;
            if (!bFactorOccupancy || values) {
                text = atomLabelText({ cid, symop: annotation.tags?.[TAG_SYMOP], ...values, position: [0, 0, 0], atom: null }, defaults);
            }
        }
        store.dispatch(updateAnnotation({ uniqueId: annotation.uniqueId, changes: { ...style, text } }));
    });
};
