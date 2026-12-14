import { useDispatch } from "react-redux";
import { useMoorhenInstance } from "../../InstanceManager";
import type { WorkerCommandOptions } from "../../InstanceManager/CommandCentre/WorkerQueue";
import { setOrigin } from "../../store";
import { libcootApi } from "../../types/libcoot";
import { MoorhenButton } from "../inputs";
import { MoorhenStack } from "../interface-base";
import { MoorhenValidationListWidgetBase } from "./MoorhenValidationListWidgetBase";

export const MoorhenUnmodelledBlobs = () => {
    const dispatch = useDispatch();
    const moorhenInstance = useMoorhenInstance();

    //FIXME - RMSD cutoff should be user settable.
    async function fetchCardData(selectedModel: number, selectedMap: number, options?: WorkerCommandOptions): Promise<libcootApi.InterestingPlaceDataJS[]> {
        return moorhenInstance.workerCommand.unmodelled_blobs(selectedModel, selectedMap, 1.4, options);
    }

    const getCards = (selectedModel: number, selectedMap: number, blobs: libcootApi.InterestingPlaceDataJS[]) => {
        return blobs.map((blob, index) => {
            return (
                <MoorhenStack gap={"1rem"} direction="row">
                    <label style={{ height:"2.1rem", display: "flex", alignItems: "center" }}>{`${blob.buttonLabel} ( size: ${blob.featureValue.toFixed(2)} )`}</label>
                    <MoorhenStack direction="row" style={{ display: "flex", marginLeft: "auto", marginRight: "0rem" }}>
                    <MoorhenButton
                        style={{ display: "flex", marginLeft: "auto", marginRight: "0.1rem" }}
                        onClick={() => {
                            dispatch(setOrigin([-blob.coordX, -blob.coordY, -blob.coordZ]));
                        }}
                    >
                        View
                    </MoorhenButton>
                </MoorhenStack>
                </MoorhenStack>
            );
        });
    };

    return <MoorhenValidationListWidgetBase fetchData={fetchCardData} getCards={getCards} menuId="unmodelled-blobs-validation" />;
};
