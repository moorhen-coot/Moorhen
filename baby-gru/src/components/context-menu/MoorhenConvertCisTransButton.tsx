import { moorhen } from "../../types/moorhen";
import { MoorhenContextButtonBase, ContextButtonProps } from "./MoorhenContextButtonBase";
import { useMoorhenInstance } from "@/hooks"; 

export const MoorhenConvertCisTransButton = (props: ContextButtonProps) => {
    const moorhenInstance = useMoorhenInstance();
    const editCommand = (selectedMolecule: moorhen.Molecule, chosenAtom: moorhen.ResidueSpec) => {
        return selectedMolecule.moorhenInstance.workerCommand.cis_trans_convert(selectedMolecule.molNo, `//${chosenAtom.chain_id}/${chosenAtom.res_no}/${chosenAtom.atom_name}${chosenAtom.alt_conf === "" ? "" : ":" + chosenAtom.alt_conf}`);
    };

    return (
        <MoorhenContextButtonBase
            icon={
                <img
                    className="moorhen-context-button__icon"
                    src={`${props.urlPrefix}/pixmaps/cis-trans.svg`}
                    alt="Cis/Trans"
                />
            }
            needsMapData={false}
            refineAfterMod={false}
            toolTipLabel={"Cis/Trans isomerisation"}
            editCommand={editCommand}
            onExit={() => moorhenInstance.triggerMoleculeChanged(props.selectedMolecule.uniqueId, "modify")}
            {...props}
        />
    );
};
