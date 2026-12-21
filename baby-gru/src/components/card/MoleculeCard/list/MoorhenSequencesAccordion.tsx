import { useDispatch, useSelector, useStore } from "react-redux";
import React, { useCallback, useMemo } from "react";
import { RootState } from "../../../../store/MoorhenReduxStore";
import { setHoveredAtom } from "../../../../store/hoveringStatesSlice";
import { moorhen } from "../../../../types/moorhen";
import { MoorhenAccordion } from "../../../interface-base";
import { MoorhenSequenceViewer, MoorhenSequenceViewerSequence } from "../../../sequence-viewer";
import {
    MoleculeToSeqViewerSequences,
    MoorhenSelectionToSeqViewer,
    handleResiduesSelection,
    useHoveredResidueSubscription,
    useResidueColoursSubscription,
} from "../../../sequence-viewer/utils";

export const MoorhenSequencesAccordion = (props: {
    setBusy: React.Dispatch<React.SetStateAction<boolean>>;
    molecule: moorhen.Molecule;
    setSelectedResidues: React.Dispatch<React.SetStateAction<[number, number]>>;
    clickedResidue: {
        modelIndex: number;
        molName: string;
        chain: string;
        seqNum: number;
    };
    setClickedResidue: React.Dispatch<
        React.SetStateAction<{
            modelIndex: number;
            molName: string;
            chain: string;
            seqNum: number;
        }>
    >;
}) => {
    const dispatch = useDispatch();
    const store = useStore<RootState>();

    const residueSelection = useSelector((state: RootState) => state.generalStates.residueSelection);

    const sequenceSelection = useMemo(() => {
        return MoorhenSelectionToSeqViewer(residueSelection);
    }, [residueSelection]);

    const sequenceList = useMemo<MoorhenSequenceViewerSequence[]>(() => {
        return MoleculeToSeqViewerSequences(props.molecule);
    }, [props.molecule, props.molecule.sequences]);

    const display = sequenceList && sequenceList.length > 0 ? true : false;

    const handleClickResidue = useCallback(
        (modelIndex, molName, chain, seqNum) => {
            props.setClickedResidue({ modelIndex, molName, chain, seqNum });
        },
        [props.setClickedResidue]
    );

    const residueSelectionCallback = useCallback(
        (selection, add?: boolean) => {
            // Added (Control held): to the selection of now, read when it happens
            handleResiduesSelection(selection, props.molecule, dispatch, add ? store.getState().generalStates.residueSelection : null);
        },
        [props.molecule, dispatch, store]
    );

    const handleHoverResidue = useCallback(
        (molName, chain, resNum, resCode, resCID) => {
            dispatch(setHoveredAtom({ molecule: props.molecule, cid: resCID, atomInfo: null }));
        },
        [dispatch, props.molecule]
    );

    const subscribeToHoveredResidue = useHoveredResidueSubscription();
    // The molecule's colour rules, applied by the viewer outside React
    const subscribeToResidueColours = useResidueColoursSubscription(props.molecule);

    return (
        <MoorhenAccordion title="Sequences">
            {!display ? (
                <div>
                    <b>No sequence data</b>
                </div>
            ) : (
                <MoorhenSequenceViewer
                    sequences={sequenceList}
                    selectedResidues={sequenceSelection}
                    onResidueClick={handleClickResidue}
                    setSelectedResidues={residueSelectionCallback}
                    onHoverResidue={handleHoverResidue}
                    subscribeToHoveredResidue={subscribeToHoveredResidue}
                    subscribeToResidueColours={subscribeToResidueColours}
                    maxDisplayHeight={8}
                />
            )}
        </MoorhenAccordion>
    );
};
