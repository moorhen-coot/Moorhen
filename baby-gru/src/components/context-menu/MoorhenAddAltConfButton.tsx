import { useMoorhenInstance } from "@/hooks";
import { moorhen } from "../../types/moorhen";
import { MoorhenContextButtonBase, ContextButtonProps } from "./MoorhenContextButtonBase";

export const MoorhenAddAltConfButton = (props: ContextButtonProps) => {
    const moorhenInstance = useMoorhenInstance();
    const editCommand = (selectedMolecule: moorhen.Molecule, chosenAtom: moorhen.ResidueSpec) => {
        return selectedMolecule.moorhenInstance.workerCommand.add_alternative_conformation(
            selectedMolecule.molNo,
            `/1/${chosenAtom.chain_id}/${chosenAtom.res_no}/*${chosenAtom.alt_conf === "" ? "" : ":" + chosenAtom.alt_conf}`
        );
    };

    return (
        <MoorhenContextButtonBase
            icon={
                <img
                    className="moorhen-context-button__icon"
                    alt="Add side chain"
                    src={`${props.urlPrefix}/pixmaps/add-alt-conf.svg`}
                />
            }
            refineAfterMod={false}
            toolTipLabel="Add alternative conformation"
            editCommand={editCommand}
            onExit={() => moorhenInstance.triggerMoleculeChanged(props.selectedMolecule.uniqueId, "modify")}
            {...props}
        />
    );
};
