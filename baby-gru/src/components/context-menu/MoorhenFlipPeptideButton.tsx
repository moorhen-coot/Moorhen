import { useEffect, useState } from "react";
import { useSelector } from "react-redux";
import { getTooltipShortcutLabel } from "../../utils/utils";
import { moorhen } from "../../types/moorhen";
import { MoorhenContextButtonBase, ContextButtonProps } from "./MoorhenContextButtonBase";
import { useMoorhenInstance } from "@/hooks"; 
export const MoorhenFlipPeptideButton = (props: ContextButtonProps) => {
    const moorhenInstance = useMoorhenInstance();
    const [toolTipLabel, setToolTipLabel] = useState<string>("Flip Peptide");
    const shortCuts = useSelector((state: moorhen.State) => state.shortcutSettings.shortCuts);

    const editCommand = (selectedMolecule: moorhen.Molecule, chosenAtom: moorhen.ResidueSpec) => {
        return selectedMolecule.moorhenInstance.workerCommand.flipPeptide_cid(
            selectedMolecule.molNo,
            `//${chosenAtom.chain_id}/${chosenAtom.res_no}/${chosenAtom.atom_name}${chosenAtom.alt_conf === "" ? "" : ":" + chosenAtom.alt_conf}`,
            chosenAtom.alt_conf === "" ? "" : chosenAtom.alt_conf
        );
    };

    useEffect(() => {
        if (shortCuts) {
            const shortCut = JSON.parse(shortCuts as string).flip_peptide;
            setToolTipLabel(`Flip Peptide ${getTooltipShortcutLabel(shortCut)}`);
        }
    }, [shortCuts]);

    return (
        <MoorhenContextButtonBase
            icon={
                <img
                    className="moorhen-context-button__icon"
                    src={`${props.urlPrefix}/pixmaps/flip-peptide.svg`}
                    alt="Flip peptide"
                />
            }
            needsMapData={true}
            toolTipLabel={toolTipLabel}
            editCommand={editCommand}
            onExit={() => moorhenInstance.triggerMoleculeChanged(props.selectedMolecule.uniqueId, "modify")}
            {...props}
        />
    );
};
