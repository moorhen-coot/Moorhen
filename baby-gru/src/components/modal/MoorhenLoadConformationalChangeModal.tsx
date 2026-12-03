
import { useDispatch } from "react-redux";
import { useState } from "react";
import { enqueueSnackbar } from "@/store";
import { hideModal } from "@/store/modalsSlice";
import { MoorhenMoleculeSelect } from "../inputs/Selector/MoleculeSelector"

import { MoorhenDraggableModalBase } from "../interface-base/ModalBase/DraggableModalBase";
import { ModalComponentProps } from "../interface-base/ModalBase/ModalsContainer";
import type { ConformationalChange } from "@/utils/conformationalChange";
import { addTransformation } from "@/store/conformationalChangesSlice";


const modalId = "load-conformational-change";

export const MoorhenLoadConformationalChangeModal = (props: ModalComponentProps) => {
    const dispatch = useDispatch();

    const [selectedMolecule, setSelectedMolecule] = useState<string | undefined>();

    const transformationJson = props.modalProps?.transformationJson;

    let transformation: ConformationalChange | null = null;
    let parseError: string | null = null;

    try {
        if (typeof transformationJson !== "string") {
            throw new Error("No transformation data was provided.");
        }

        const parsed = JSON.parse(transformationJson);

        if (
            parsed.format !== "moorhen-conformational-change" ||
            parsed.version !== 1 ||
            !parsed.uniqueId ||
            !parsed.name ||
            !parsed.alignment ||
            !Array.isArray(parsed.displacements) ||
            !Array.isArray(parsed.alignmentAtomKeys)
        ) {
            throw new Error("The file is not a valid Moorhen conformational transformation.");
        }

        transformation = parsed as ConformationalChange;
    } catch (error) {
        parseError = error instanceof Error ? error.message : "Could not read transformation file.";
    }

    const handleConfirm = () => {
        if (!transformation || !selectedMolecule) return;

        dispatch(addTransformation({
            transformation,
            moleculeUniqueId: selectedMolecule,
        }));

        dispatch(hideModal(modalId));
    };

    const body = (
        <div style={{ padding: "10px" }}>
            {parseError ? (
                <p style={{ color: "red" }}>{parseError}</p>
            ) : (
                <>
                    <h4>Load conformational transformation</h4>

                    <p>
                        Transformation: <strong>{transformation?.name}</strong>
                    </p>

                    <p>
                        Select the molecule ensemble to associate this transformation with.
                    </p>

                    <MoorhenMoleculeSelect
                        useUniqueId
                        selectedMolecule={selectedMolecule}
                        setSelectedMolecule={setSelectedMolecule}
                        label="Associate with molecule:"
                    />
                </>
            )}
        </div>
    );

    const footer = (
        <div style={{ display: "flex", justifyContent: "flex-end", gap: "8px", padding: "8px" }}>
            <button
                onClick={() => dispatch(hideModal(modalId))}
            >
                Cancel
            </button>

            <button
                onClick={handleConfirm}
                disabled={!transformation || !selectedMolecule}
            >
                Load transformation
            </button>
        </div>
    );

    return (
        <MoorhenDraggableModalBase
            modalId={modalId}
            headerTitle="Load conformational transformation"
            openDocked={props.openDocked}
            allowDocking={true}
            body={body}
            footer={footer}
        />
    );
};
