import { useCallback, useMemo } from "react";
import { useDispatch, useSelector, useStore } from "react-redux";
import { MoorhenSequenceViewer, MoorhenSequenceViewerSequence } from "@/components/sequence-viewer";
import type { ResiduesSelection } from "@/components/sequence-viewer/MoorhenSeqViewTypes";
import type { GradientColourTable, GradientPreset } from "@/components/inputs/MoorhenGradientPicker/gradientPresets";
import {
    MoorhenSelectionToSeqViewer,
    handleResiduesSelection,
    useHoveredResidueSubscription,
    useResidueColoursSubscription,
} from "@/components/sequence-viewer/utils";
import { residueNumberCid } from "@/components/sequence-viewer/residues";
import { RootState, setHoveredAtom } from "@/store";
import type { MoorhenMolecule } from "@/utils/MoorhenMolecule";

export interface BaseSequenceViewerPanelProps {
    selectedMolecule: string;
    sequences: MoorhenSequenceViewerSequence[];
    displayHeight?: number;
    showValidationData?: boolean;
    nameColumnWidth?: number;
    validationTracks?: string[];
    validationGradient?: GradientPreset | GradientColourTable;
    showTitleBar?: boolean;
    columnWidth?: number;
}

/**
 * Generic base component for rendering a sequence viewer
 * Eliminates duplication between SequenceViewerPanel and ValidationPanel
 */
export const BaseSequenceViewerPanel = ({
    selectedMolecule,
    sequences,
    displayHeight = 1,
    showValidationData = false,
    nameColumnWidth,
    validationTracks,
    validationGradient,
    showTitleBar = false,
    columnWidth = 1,
}: BaseSequenceViewerPanelProps) => {
    const dispatch = useDispatch();
    const store = useStore<RootState>();
    const moleculeList = useSelector((state: RootState) => state.molecules.moleculeList);
    const residueSelection = useSelector((state: RootState) => state.generalStates.residueSelection);
    const viewOnly = useSelector((state: RootState) => state.generalStates.viewOnly);

    const molecule: MoorhenMolecule | null = useMemo(() => {
        return moleculeList.length > 0
            ? (moleculeList.find(molecule => molecule.uniqueId === selectedMolecule) ?? moleculeList[0])
            : null;
    }, [moleculeList, selectedMolecule]);

    const sequenceSelection = useMemo(() => MoorhenSelectionToSeqViewer(residueSelection), [residueSelection]);
    const subscribeToHoveredResidue = useHoveredResidueSubscription();
    // The molecule's colour rules, applied by the viewer outside React
    const subscribeToResidueColours = useResidueColoursSubscription(molecule);

    const handleClick = useCallback(
        (modelIndex: number, molName: string, chain: string, seqNum: number, insCode?: string) => {
            if (!molecule) return;
            molecule.centreOn(`//${chain}/${residueNumberCid(seqNum, insCode)}/*`);
        },
        [molecule]
    );

    const residueSelectionCallback = useCallback(
        (selection: ResiduesSelection, add?: boolean) => {
            if (!molecule || viewOnly) return;
            // Added (Control held): to the selection of now, read when it happens
            handleResiduesSelection(selection, molecule, dispatch, add ? store.getState().generalStates.residueSelection : null);
        },
        [molecule, dispatch, viewOnly, store]
    );

    const handleHoverResidue = useCallback(
        (molName: string, chain: string, resNum: number, resCode: string, resCID: string) => {
            if (!molecule) return;
            dispatch(setHoveredAtom({ molecule: molecule, cid: resCID, atomInfo: null }));
        },
        [dispatch, molecule]
    );

    const seqViewerKey = molecule?.molNo !== undefined ? molecule.molNo : "no-molecule";

    return (
        <MoorhenSequenceViewer
            key={seqViewerKey}
            sequences={sequences}
            selectedResidues={sequenceSelection}
            subscribeToHoveredResidue={subscribeToHoveredResidue}
            subscribeToResidueColours={subscribeToResidueColours}
            displayHeight={displayHeight}
            showTitleBar={showTitleBar}
            onResidueClick={handleClick}
            setSelectedResidues={residueSelectionCallback}
            onHoverResidue={handleHoverResidue}
            showValidationData={showValidationData}
            nameColumnWidth={nameColumnWidth}
            validationTracks={validationTracks}
            validationGradient={validationGradient}
            columnWidth={columnWidth}
        />
    );
};
