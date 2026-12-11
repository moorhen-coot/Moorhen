import type { Store } from "@reduxjs/toolkit";
import type { RootState } from "../../store/MoorhenReduxStore";
import { addAnnotation, newAnnotation, removeAnnotationById } from "../../store/annotationsSlice";
import { SOURCE_ATOM_LABEL, TAG_SOURCE } from "../../utils/tags";
import { revealSidePanel } from "./measureVectors";

/** An atom clicked to be labelled: on an atom of a loaded molecule, or a symmetry copy (a point). */
export type ClickedAtomLabel = {
    text: string;
    position: [number, number, number];
    atom: { moleculeUniqueId: string; cid: string } | null;
};

/**
 * Label the clicked atom, or take its label away if it has one (the label shortcut).
 *
 * The label is an annotation, tagged as an atom label: listed in the Annotations panel, kept by
 * scenes and sessions, and on the atom (by its selection), so it follows the atom when it moves.
 * A symmetry copy, which has no selection of its own, is labelled where it is. In the font set for
 * atom labels. A new one shows the Annotations panel (see revealSidePanel).
 */
export const toggleAtomLabel = (store: Store<RootState>, clicked: ClickedAtomLabel) => {
    const { annotations, labelSettings } = store.getState();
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
                text: clicked.text,
                positionMode: clicked.atom ? "atom" : "point",
                molUniqueId: clicked.atom?.moleculeUniqueId ?? "",
                cid: clicked.atom?.cid ?? "",
                x,
                y,
                z,
                fontFamily: labelSettings.GLLabelsFontFamily || "Helvetica",
                fontPixelSize: labelSettings.GLLabelsFontSize || 18,
                tags: { [TAG_SOURCE]: SOURCE_ATOM_LABEL },
            })
        )
    );
    revealSidePanel(store, "annotations");
};
