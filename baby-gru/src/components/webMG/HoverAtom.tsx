import { useSelector } from "react-redux";
import { useEffect, useRef } from "react";
import { RootState } from "../../store/MoorhenReduxStore";
import { moorhen } from "../../types/moorhen";
import { ATOM_LEVEL_STYLES } from "../../utils/Representation/MoorhenMoleculeRepresentation";
import { type AtomLevelRepresentation, residueDrawnAsAtoms } from "../../utils/drawnResidues";

/**
 * A hover ball is a sphere at an atom's position, so it only means anything where that atom is
 * drawn. On a residue shown as ribbon or surface it would hang in space beside geometry that
 * never mentions the atom it is marking - and that holds residue by residue: a molecule showing
 * only its ligands as atoms puts no balls on the protein (utils/drawnResidues.ts).
 */
const showsAtomsOf = (molecule: moorhen.Molecule, cid: string): boolean =>
    residueDrawnAsAtoms(
        (molecule?.representations ?? []).filter(representation => !lightsItsOwnResidues(representation)) as unknown as AtomLevelRepresentation[],
        ATOM_LEVEL_STYLES,
        cid
    );

/**
 * Moorhen's own bonds light the hovered residue themselves, its balls and sticks (pick_info.instance_level_ranges:
 * utils/bonds), so balls on top would only hide that. Coot's bonds, which cannot, still get them.
 */
const lightsItsOwnResidues = (representation: moorhen.MoleculeRepresentation): boolean =>
    !!representation.buffers?.some(buffer => buffer?.pick_info?.instance_level_ranges);

export const DrawHoverAtom = () => {
    const lastHoveredAtomRef = useRef<null | moorhen.HoveredAtom>(null);
    const hoveredAtom = useSelector((state: RootState) => state.hoveringStates.hoveredAtom);
    const drawHover = async () => {
        const molecule = hoveredAtom?.molecule;

        // Drawing the ball is a separate question from being hovered. The hover state stands
        // whatever happens here - the info panel and the sequence highlight read it, and a hover
        // can now come from somewhere other than the mouse landing on an atom - but the ball
        // itself is only drawn where there are atoms on screen for it to sit on.
        const shouldDraw = !!(molecule && hoveredAtom.cid && showsAtomsOf(molecule, hoveredAtom.cid));

        if (shouldDraw) {
            if (
                lastHoveredAtomRef.current == null ||
                molecule !== lastHoveredAtomRef.current.molecule ||
                hoveredAtom.cid !== lastHoveredAtomRef.current.cid
            ) {
                await molecule.drawHover(hoveredAtom.cid); //this takes 25ms seems way too much
            }
        } else if (molecule) {
            molecule.clearBuffersOfStyle("hover");
        }

        if (
            lastHoveredAtomRef.current !== null &&
            lastHoveredAtomRef.current.molecule !== null &&
            lastHoveredAtomRef.current.molecule !== molecule
        ) {
            lastHoveredAtomRef.current.molecule.clearBuffersOfStyle("hover");
        }
        lastHoveredAtomRef.current = hoveredAtom;
    };

    useEffect(() => {
        drawHover();
    }, [hoveredAtom]);
    return null;
};
