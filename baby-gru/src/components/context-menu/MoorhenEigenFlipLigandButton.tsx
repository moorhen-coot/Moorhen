import { useEffect, useState } from "react";
import { useSelector } from "react-redux";
import { getTooltipShortcutLabel } from "../../utils/utils";
import { moorhen } from "../../types/moorhen";
import { MoorhenContextButtonBase, ContextButtonProps } from "./MoorhenContextButtonBase";
import { useMoorhenInstance } from "@/hooks"; 
export const MoorhenEigenFlipLigandButton = (props: ContextButtonProps) => {
    const moorhenInstance = useMoorhenInstance();
    const [toolTipLabel, setToolTipLabel] = useState("Eigen Flip: flip the ligand around its eigenvectors");
    const shortCuts = useSelector((state: moorhen.State) => state.shortcutSettings.shortCuts);

    const editCommand = (selectedMolecule: moorhen.Molecule, chosenAtom: moorhen.ResidueSpec) => {
        return selectedMolecule.moorhenInstance.workerCommand.eigen_flip_ligand(selectedMolecule.molNo, `//${chosenAtom.chain_id}/${chosenAtom.res_no}/${chosenAtom.atom_name}${chosenAtom.alt_conf === "" ? "" : ":" + chosenAtom.alt_conf}`);
    };

    
    useEffect(() => {
        if (shortCuts) {
            const shortCut = JSON.parse(shortCuts as string).eigen_flip;
            setToolTipLabel(`Eigen Flip: flip the ligand around its eigenvectors ${getTooltipShortcutLabel(shortCut)}`);
        }
    }, [shortCuts]);

    return (
        <MoorhenContextButtonBase
            icon={
                <img
                    className="moorhen-context-button__icon"
                    src={`${props.urlPrefix}/pixmaps/spin-view.svg`}
                    alt="Eigen flip"
                />
            }
            toolTipLabel={toolTipLabel}
            ligandOnly={true}
            editCommand={editCommand}
            onExit={() => moorhenInstance.triggerMoleculeChanged(props.selectedMolecule.uniqueId, "modify")}
            {...props}
        />
    );
};
