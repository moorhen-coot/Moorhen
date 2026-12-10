import { useCallback } from "react";
import { useSelector } from "react-redux";
import { moorhen } from "../../types/moorhen";
import { MoorhenContextButtonBase, ContextButtonProps } from "./MoorhenContextButtonBase";
import { useMoorhenInstance } from "@/hooks";

export const MoorhenMutateButton = (props: ContextButtonProps) => {
    const activeMap = useSelector((state: moorhen.State) => state.generalStates.activeMap);
    const moorhenInstance = useMoorhenInstance();

    const mutateModes = [
        "ALA",
        "CYS",
        "ASP",
        "GLU",
        "PHE",
        "GLY",
        "HIS",
        "ILE",
        "LYS",
        "LEU",
        "MET",
        "ASN",
        "PRO",
        "GLN",
        "ARG",
        "SER",
        "THR",
        "VAL",
        "TRP",
        "TYR",
    ];

    const autoFitRotamer = useCallback(
        async (molecule: moorhen.Molecule, chosenAtom: moorhen.ResidueSpec) => {
            if (activeMap) {
                await molecule.moorhenInstance.workerCommand.auto_fit_rotamer(
                    molecule.molNo,
                    chosenAtom.chain_id,
                    chosenAtom.res_no,
                    chosenAtom.ins_code,
                    chosenAtom.alt_conf,
                    activeMap.molNo
                );
            }
        },
        [activeMap]
    );

    const editCommand = (selectedMolecule: moorhen.Molecule, chosenAtom: moorhen.ResidueSpec, selectedMode: string) => {
        return selectedMolecule.moorhenInstance.workerCommand.mutate(
            selectedMolecule.molNo,
            `//${chosenAtom.chain_id}/${chosenAtom.res_no}/${chosenAtom.atom_name}${chosenAtom.alt_conf === "" ? "" : ":" + chosenAtom.alt_conf}`,
            selectedMode
        );
    };

    return (
        <MoorhenContextButtonBase
            icon={
                <img
                    className="moorhen-context-button__icon"
                    src={`${props.urlPrefix}/pixmaps/mutate.svg`}
                    alt="Mutate"
                />
            }
            needsMapData={false}
            onCompleted={autoFitRotamer}
            toolTipLabel="Mutate residue"
            popoverSettings={{
                label: "Mutate to...",
                options: mutateModes,
                editCommand: editCommand,
                defaultValue: props.defaultActionButtonSettings["mutate"],
                setDefaultValue: (newValue: string) => {
                    props.setDefaultActionButtonSettings({ key: "mutate", value: newValue });
                },
            }}
            onExit={() => moorhenInstance.triggerMoleculeChanged(props.selectedMolecule.uniqueId, "modify")}
            {...props}
        />
    );
};
