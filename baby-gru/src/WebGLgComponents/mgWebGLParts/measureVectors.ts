import type { Store } from "@reduxjs/toolkit";
import type { RootState } from "../../store/MoorhenReduxStore";
import { setShownSidePanel } from "../../store/globalUISlice";
import type { SidePanelIDs } from "../../components/panels/SidePanels/SidePanelList";
import type { MoorhenVector } from "../../store/vectorsSlice";
import { newVector } from "../../utils/vectorFactories";
import { SOURCE_CLICKED_ARROW, SOURCE_MEASURE, TAG_SOURCE } from "../../utils/tags";

/**
 * One end of a measurement: where it is, and - for an atom of a loaded molecule rather than a
 * symmetry copy of one - which atom, so the vector follows it when the model changes.
 */
export type MeasureEnd = {
    position: [number, number, number];
    atom: { moleculeUniqueId: string; cid: string } | null;
};

/** How a measurement is drawn: dashed, red as the old measurements were, labelled with its length. */
const MEASURE_STYLE: Partial<MoorhenVector> = {
    drawMode: "dashedcylinder",
    arrowMode: "none",
    labelMode: "middle",
    labelIsMeasure: true,
    vectorColour: { r: 255, g: 0, b: 0 },
    radius: 0.07,
    tags: { [TAG_SOURCE]: SOURCE_MEASURE },
};

/** How an arrow drawn between atoms (the arrow shortcut) looks: solid, pointing at the second atom. */
const ARROW_STYLE: Partial<MoorhenVector> = {
    drawMode: "cylinder",
    arrowMode: "end",
    labelMode: "none",
    vectorColour: { r: 255, g: 140, b: 0 },
    radius: 0.07,
    tags: { [TAG_SOURCE]: SOURCE_CLICKED_ARROW },
};

/** What the two-click shortcuts make: a measurement (m) or an arrow (v). */
export type ClickedVectorKind = "measure" | "arrow";

/**
 * The vector from one clicked end to the other: between the atoms where both are atoms, an atom
 * and a point where only the first is, two points otherwise.
 *
 * A measurement has no arrows, so its direction says nothing and an atom given second is put
 * first, to keep that end on its atom. An arrow's direction is the point of it, so it is kept,
 * at the price of both ends becoming points when only the second is an atom.
 */
export const newClickedVector = (kind: ClickedVectorKind, from: MeasureEnd, to: MeasureEnd): MoorhenVector => {
    if (kind === "measure" && !from.atom && to.atom) [from, to] = [to, from];
    const bothAtoms = !!(from.atom && to.atom);
    const fromAtom = from.atom && (bothAtoms || !to.atom) ? from.atom : null;
    const [xFrom, yFrom, zFrom] = from.position;
    const [xTo, yTo, zTo] = to.position;
    return newVector({
        ...(kind === "measure" ? MEASURE_STYLE : ARROW_STYLE),
        coordsMode: bothAtoms ? "atoms" : fromAtom ? "atompoint" : "points",
        molFromUniqueId: fromAtom?.moleculeUniqueId ?? "",
        cidFrom: fromAtom?.cid ?? "",
        molToUniqueId: bothAtoms ? to.atom.moleculeUniqueId : "",
        cidTo: bothAtoms ? to.atom.cid : "",
        xFrom,
        yFrom,
        zFrom,
        xTo,
        yTo,
        zTo,
    });
};

/** A measurement between two clicked ends; see newClickedVector. */
export const newMeasureVector = (from: MeasureEnd, to: MeasureEnd): MoorhenVector => newClickedVector("measure", from, to);

/**
 * After something is made from the view (a clicked vector, an atom label): show the panel that
 * lists it - unless that panel is minimised (has a tab, but nothing is shown), which it is left.
 */
export const revealSidePanel = (store: Store<RootState>, id: SidePanelIDs) => {
    const { shownSidePanel, sidePanelTabs } = store.getState().globalUI;
    if (shownSidePanel === null && sidePanelTabs.includes(id)) return;
    store.dispatch(setShownSidePanel(id));
};

/** The Vectors panel, where a clicked vector can be seen, styled, or picked with another for an angle. */
export const revealVectorsPanel = (store: Store<RootState>) => revealSidePanel(store, "vectors");
