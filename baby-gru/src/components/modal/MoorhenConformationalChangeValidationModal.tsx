import { useRef } from "react";
import { useSelector } from "react-redux";
import { moorhen } from "../../types/moorhen";
import { modalKeys } from "../../utils/enums";
import { convertRemToPx, convertViewtoPx } from "../../utils/utils";
import { MoorhenDraggableModalBase } from "../interface-base/ModalBase/DraggableModalBase";
import { MoorhenConformationalChangeValidation } from "../validation-tools/MoorhenConformationalChangeValidation";

export const MoorhenConformationalChangeValidationModal = () => {
    const resizeNodeRef = useRef<HTMLDivElement>(null);

    const width = useSelector((state: moorhen.State) => state.sceneSettings.width);
    const height = useSelector((state: moorhen.State) => state.sceneSettings.height);

    return (
        <MoorhenDraggableModalBase
            modalId={modalKeys.CONFORMATIONAL_CHANGE_VALIDATION}
            left={width / 6}
            top={height / 3}
            minHeight={convertViewtoPx(30, height)}
            minWidth={convertRemToPx(37)}
            maxHeight={convertViewtoPx(90, height)}
            maxWidth={convertViewtoPx(80, width)}
            enforceMaxBodyDimensions={false}
            overflowY="auto"
            overflowX="auto"
            headerTitle="Conformational Change Validation"
            footer={null}
            resizeNodeRef={resizeNodeRef}
            body={<MoorhenConformationalChangeValidation />}
        />
    );
};