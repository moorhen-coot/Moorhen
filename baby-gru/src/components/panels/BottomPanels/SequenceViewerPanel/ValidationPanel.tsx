import { useDispatch, useSelector, useStore } from "react-redux";
import { useEffect, useId, useMemo, useState } from "react";
import {  MoorhenInstance, useMoorhenInstance } from "@/InstanceManager";
import {
    addValidationDataToSeqViewerSequences,
    cootMMRCCToSeqViewer,
    cootValidationDataToSeqViewer,
} from "@/components/sequence-viewer/utils";
import { RootState, setValidationOption } from "@/store";
import { BaseSequenceViewerPanel } from "./BaseSequenceViewerPanel";
import { OverlayModal } from "@/components/interface-base/ModalBase/OverlayModal";
import { MoorhenSpinner } from "@/components/icons/MoorhenSpinner";
import type { SeqElement } from "@/components/sequence-viewer/MoorhenSeqViewTypes";
import { useMoleculeChanged } from "@/hooks";
import { MoorhenMolecule } from "@/utils/MoorhenMolecule";
import { libcootApi } from "@/types/libcoot";
import { WorkerResponse } from "@/InstanceManager/CommandCentre";
import { LatestRun } from "@/InstanceManager/CommandCentre/LatestRun";
import type { WorkerCommandOptions } from "@/InstanceManager/CommandCentre/WorkerQueue";

export type ValidationOption = {
    selectedMolecule: string
    selectedMap: string
    availableData: string[]
    shownData: string[]
    columnWidth: number
};


/** `options` go to every analysis: only the latest panel update is wanted (see ValidationPanel) */
const updateValidationData = async (moorhenInstance: MoorhenInstance, molecule: MoorhenMolecule, map?: number, options?: WorkerCommandOptions) => {
        const skipDensity = map === undefined || map === null;
        if (!molecule || molecule.molNo === null) {
            return;
        }
            const sequences: SeqElement[] = molecule.seqViewerData.map(seq => ({
                ...seq,
                residues: seq.residues.map(res => ({ ...res })),
            }));

            const scaleRMSZ = val => {
                return Math.min(val / 4, 1);
            };


            const geoValidationData = await moorhenInstance.workerCommand.getGeoValidationData(molecule.molNo, options);
            addValidationDataToSeqViewerSequences(sequences, geoValidationData, "Geometry", undefined, scaleRMSZ);
            // console.log(geoValidationData);

            const BValidationData = await moorhenInstance.workerCommand.getBValidationData(molecule.molNo, options);
            addValidationDataToSeqViewerSequences(sequences, BValidationData, "B Factor", undefined, (value) => { return Math.min(value / 100 , 1); });

            if (!skipDensity) {
                // const MMRRCC = await moorhenInstance.workerCommand.mmrrcc(molecule.molNo, "A", map);

                // addValidationDataToSeqViewerSequences(
                //     sequences,
                //     cootMMRCCToSeqViewer(MMRRCC),
                //     "Density",
                //     true,              
                // );

                const newCootDensityCorrelationData = await moorhenInstance.workerCommand.getDensityCorrelationAnalysis(
                    molecule.molNo,
                    map,
                    options
                );
                addValidationDataToSeqViewerSequences(
                    sequences,
                    cootValidationDataToSeqViewer(newCootDensityCorrelationData, "Density Correlation"),
                    "Density",
                    true,
                );

                const qScore = await moorhenInstance.workerCommand.getQScore(molecule.molNo, map, options);
                addValidationDataToSeqViewerSequences(
                    sequences,
                    cootValidationDataToSeqViewer(qScore, "Q Score"),
                    "Density",
                    true,
                );
            }
            molecule.seqViewerData = sequences;
            return sequences;        
        }

export const ValidationPanel = () => {
    const moorhenInstance = useMoorhenInstance();

    const validationOption = useSelector((state: RootState) => state.bottomPanels.validationOption);
    const validationGradient = useSelector((state: RootState) => state.bottomPanels.validationGradient);
    const dispatch = useDispatch();
    const store = useStore<RootState>();
    const [isLoading, setIsLoading] = useState<boolean>(false);
    // Fast molecule / map changes and edits: only the latest update's validation is wanted, one LatestRun per panel
    const instanceId = useId();
    const [updateRun] = useState(() => new LatestRun(`validation-panel:${instanceId}`));

    const moleculeList = useSelector((state: RootState) => state.molecules.moleculeList);
    const molecule = useMemo(() => {
        return moleculeList.length > 0
            ? (moleculeList.find(molecule => molecule.uniqueId === validationOption.selectedMolecule) ?? moleculeList[0])
            : null;
    }, [moleculeList, validationOption.selectedMolecule]);

    const mapList  = useSelector((state: RootState) => state.maps);
    const mapNo = useMemo(() => {
        return mapList.find(map => map.uniqueId === validationOption.selectedMap)?.molNo ?? mapList[0]?.molNo ?? null;
    }, [mapList, validationOption.selectedMap]);



    const updateSequences = async () => {
        if (!molecule || molecule.molNo === null) {
            return;
        }
        await updateRun.run(async options => {
            const sequences = await updateValidationData(moorhenInstance, molecule, mapNo, options);
            if (sequences) {
                // Only availableData, merged into the options as they are now: the user may have changed them (the
                // selection included) while this ran, and writing back the ones this render saw would undo that,
                // and refetch the old selection, whose update would undo the new one, and so on.
                const availableData = sequences[0]?.validationTracks?.map(track => track.name) ?? [];
                const current = store.getState().bottomPanels.validationOption;
                const unchanged =
                    current.availableData?.length === availableData.length &&
                    current.availableData.every((name, index) => name === availableData[index]);
                if (!unchanged) {
                    dispatch(setValidationOption({ ...current, availableData }));
                }
                // setValidationState({ molUID: molecule.uniqueId, mapUID: validationOption.selectedMap, sequences });
            }
        });
    };


    useMoleculeChanged({
        uid: molecule?.uniqueId ?? undefined,
        onChange: async () => {
            setIsLoading(true);
            await updateSequences();
            setIsLoading(false);
        }
    });


    useEffect(() => {
        const fetchData = async () => {
            if (!molecule || molecule.molNo === null) {
                return; 
            }
            setIsLoading(true);
            await updateSequences();
            setIsLoading(false);       
        };
        fetchData();
    }, [molecule, mapNo]);

    const displaySequence =  molecule?.seqViewerData ?? [];

    return (
        <div style={{ position: "relative"}}>
        <OverlayModal overlay={<><MoorhenSpinner size="4rem" colour="white"/> Loading</>} isShown={isLoading} style={{ height: "calc(100% - 54px)", transform: "translateY(52px)"}}>
        <BaseSequenceViewerPanel
            selectedMolecule={molecule?.uniqueId ?? undefined}
            sequences={displaySequence}
            displayHeight={1}
            showValidationData={true}
            nameColumnWidth={4}
            validationTracks={validationOption.shownData ?? []}
            validationGradient={validationGradient}
            columnWidth={validationOption.columnWidth}
        /></OverlayModal>
        </div>
    );
};
