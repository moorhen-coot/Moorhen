import { moorhen } from "../../types/moorhen";
import { MoorhenContextButtonBase, ContextButtonProps } from "./MoorhenContextButtonBase";

export const MoorhenJedFlipFalseButton = (props: ContextButtonProps) => {
    const editCommand = (selectedMolecule: moorhen.Molecule, chosenAtom: moorhen.ResidueSpec) => {
        return selectedMolecule.moorhenInstance.workerCommand.jed_flip(selectedMolecule.molNo, `//${chosenAtom.chain_id}/${chosenAtom.res_no}/${chosenAtom.atom_name}${chosenAtom.alt_conf === "" ? "" : ":" + chosenAtom.alt_conf}`, false);
    };

    return (
        <MoorhenContextButtonBase
            icon={
                <img
                    className="moorhen-context-button__icon"
                    src={`${props.urlPrefix}/pixmaps/edit-chi.svg`}
                    alt="jed-flip"
                />
            }
            ligandOnly={true}
            toolTipLabel="JED Flip: wag the tail"
            editCommand={editCommand}
            {...props}
        />
    );
};
