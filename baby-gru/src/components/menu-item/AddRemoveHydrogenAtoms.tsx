import { useSelector } from "react-redux";
import { useCallback, useRef } from "react";
import { moorhen } from "../../types/moorhen";
import { MoorhenButton } from "../inputs";
import { MoorhenMoleculeSelect } from "../inputs";
import { MoorhenStack } from "../interface-base";
import { useMoorhenInstance } from "@/hooks";

("Add/Remove hydrogen atoms...");

export const AddRemoveHydrogenAtoms = () => {
    const moleculeSelectRef = useRef<null | HTMLSelectElement>(null);
    const molecules = useSelector((state: moorhen.State) => state.molecules.moleculeList);
    const moorhenInstance = useMoorhenInstance();
    const handleClick = useCallback(
        async (action: "add" | "delete") => {
            if (moleculeSelectRef.current !== null && moleculeSelectRef.current.value) {
                const selectedMolNo = parseInt(moleculeSelectRef.current.value);
                if (action === "add") {
                    await moorhenInstance.workerCommand.add_hydrogen_atoms(selectedMolNo);
                } else {
                    await moorhenInstance.workerCommand.delete_hydrogen_atoms(selectedMolNo);
                }
                const selectedMolecule = molecules.find(molecule => molecule.molNo === selectedMolNo);
                selectedMolecule?.setAtomsDirty(true);
                selectedMolecule?.redraw();
                document.body.click();
                moorhenInstance.triggerMoleculeChanged(selectedMolNo, "modify");
            }
            document.body.click();
            
        },
        [moleculeSelectRef, molecules, moorhenInstance]
    );

    return (
        <>
            <MoorhenMoleculeSelect ref={moleculeSelectRef} />
            <MoorhenStack direction="line" justify="flex-start">
                <MoorhenButton className="mx-2" variant="primary" onClick={() => handleClick("add")}>
                    Add
                </MoorhenButton>
                <MoorhenButton className="mx-2" variant="danger" onClick={() => handleClick("delete")}>
                    Remove
                </MoorhenButton>
            </MoorhenStack>
        </>
    );
};
