import { useEffect, useState } from "react";
import { useSelector } from "react-redux";
import { useMoorhenInstance } from "@/hooks"; 
import { getTooltipShortcutLabel } from "../../utils/utils";
import { moorhen } from "../../types/moorhen";
import { MoorhenContextButtonBase, ContextButtonProps } from "./MoorhenContextButtonBase";

export const MoorhenAddTerminalResidueButton = (props: ContextButtonProps) => {
    const [toolTip, setToolTip] = useState<string>("Add Residue");
    const moorhenInstance = useMoorhenInstance();
    const shortCuts = useSelector((state: moorhen.State) => state.shortcutSettings.shortCuts);

    const { selectedMolecule, chosenAtom, urlPrefix } = { ...props };

    const editCommand = (selectedMolecule: moorhen.Molecule, chosenAtom: moorhen.ResidueSpec) => {
        return selectedMolecule.moorhenInstance.workerCommand.add_terminal_residue_directly_using_cid(selectedMolecule.molNo, `//${chosenAtom.chain_id}/${chosenAtom.res_no}`);
    };

    useEffect(() => {
        if (shortCuts) {
            const shortCut = JSON.parse(shortCuts as string).add_terminal_residue;
            setToolTip(`Add Residue ${getTooltipShortcutLabel(shortCut)}`);
        }
    }, [shortCuts]);

    return (
        <MoorhenContextButtonBase
            icon={
                <img
                    className="moorhen-context-button__icon"
                    src={`${urlPrefix}/pixmaps/add-peptide-1.svg`}
                    alt="Add Residue"
                />
            }
            needsMapData={true}
            toolTipLabel={toolTip}
            editCommand={editCommand}
            onExit={() => moorhenInstance.triggerMoleculeChanged(selectedMolecule.uniqueId, "add")}
    
            {...props}
        />
    );
};
