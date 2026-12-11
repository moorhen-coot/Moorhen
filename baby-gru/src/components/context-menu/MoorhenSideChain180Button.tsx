import { moorhen } from "../../types/moorhen";
import { MoorhenContextButtonBase, ContextButtonProps } from "./MoorhenContextButtonBase";

export const MoorhenSideChain180Button = (props: ContextButtonProps) => {
    const editCommand = (selectedMolecule: moorhen.Molecule, chosenAtom: moorhen.ResidueSpec) => {
        return selectedMolecule.moorhenInstance.workerCommand.side_chain_180(selectedMolecule.molNo, `//${chosenAtom.chain_id}/${chosenAtom.res_no}/${chosenAtom.atom_name}${chosenAtom.alt_conf === "" ? "" : ":" + chosenAtom.alt_conf}`);
    };

    return (
        <MoorhenContextButtonBase
            icon={
                <img
                    className="moorhen-context-button__icon"
                    src={`${props.urlPrefix}/pixmaps/side-chain-180.svg`}
                    alt="Rotate Side-chain"
                />
            }
            toolTipLabel="Rotate side-chain 180 degrees"
            editCommand={editCommand}
            {...props}
        />
    );
};
