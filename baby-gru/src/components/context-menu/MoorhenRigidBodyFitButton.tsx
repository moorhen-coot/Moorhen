import { useSelector } from "react-redux";
import { useCallback, useRef, useState } from "react";
import { moorhen } from "../../types/moorhen";
import { MoorhenToggle } from "../inputs";
import { ContextButtonProps, MoorhenContextButtonBase } from "./MoorhenContextButtonBase";
import { useMoorhenInstance } from "@/hooks"; 

export const MoorhenRigidBodyFitButton = (props: ContextButtonProps) => {
    const [randomJiggleMode, setRandomJiggleMode] = useState<boolean>(false);
    const customCid = useRef<null | string>(null);
    const activeMap = useSelector((state: moorhen.State) => state.generalStates.activeMap);
    const moorhenInstance = useMoorhenInstance();
    const rigidBodyModes = ["RESIDUE", "CHAIN", "MOLECULE"];

    const rigidBodyFitFormatArgs = (
        molecule: moorhen.Molecule,
        chosenAtom: moorhen.ResidueSpec,
        selectedMode: string,
        activeMapMolNo: number
    ) => {
        const selectedSequence = molecule.sequences.find(sequence => sequence.chain === chosenAtom.chain_id);
        let selectedResidueIndex: number = -1;
        let commandArgs: [number, string, number];

        if (typeof selectedSequence !== "undefined") {
            selectedResidueIndex = selectedSequence.sequence.findIndex(residue => residue.resNum === chosenAtom.res_no);
        }

        if (selectedResidueIndex === -1) {
            selectedMode = "SINGLE";
        }

        switch (selectedMode) {
            case "RESIDUE":
                commandArgs = [molecule.molNo, `//${chosenAtom.chain_id}/${chosenAtom.res_no}`, activeMapMolNo];
                break;
            case "CHAIN":
                commandArgs = [molecule.molNo, `//${chosenAtom.chain_id}/*`, activeMapMolNo];
                break;
            case "MOLECULE":
                commandArgs = [molecule.molNo, `//*/*`, activeMapMolNo];
                break;
            case "CUSTOM":
                commandArgs = [molecule.molNo, customCid.current, activeMapMolNo];
                break;
            default:
                console.log("Unrecognised rigid body fit mode...");
                break;
        }
        return commandArgs;
    };

    const editCommand = useCallback(
        async (
            selectedMolecule: moorhen.Molecule,
            chosenAtom: moorhen.ResidueSpec,
            selectedMode: string,
            randomJiggleModeSelectRef?: React.RefObject<HTMLInputElement>
        ) => {
            const commandArgs = rigidBodyFitFormatArgs(selectedMolecule, chosenAtom, selectedMode, activeMap.molNo);

            const useRandomJiggle =
                typeof randomJiggleModeSelectRef !== "undefined" ? randomJiggleModeSelectRef.current.checked : randomJiggleMode;

            if (!commandArgs) return;
            const workerCommand = selectedMolecule.moorhenInstance.workerCommand;
            const [imol, cid, imolMap] = commandArgs;
            if (useRandomJiggle) {
                // 0 trials and a negative translation scale factor: Coot's defaults
                return workerCommand.fit_to_map_by_random_jiggle_using_cid(imol, cid, 0, -1);
            }
            return workerCommand.rigid_body_fit(imol, cid, imolMap);
        },
        [activeMap, randomJiggleMode]
    );

    return (
        <MoorhenContextButtonBase
            icon={<img className="moorhen-context-button__icon" src={`${props.urlPrefix}/pixmaps/rigid-body.svg`} alt="Rigid body fit" />}
            refineAfterMod={false}
            needsMapData={true}
            toolTipLabel="Rigid body fit"
            popoverSettings={{
                label: "Rigid body fit",
                options: rigidBodyModes,
                editCommand: editCommand,
                defaultValue: props.defaultActionButtonSettings["rigidBodyFit"],
                setDefaultValue: (newValue: string) => {
                    props.setDefaultActionButtonSettings({ key: "rigidBodyFit", value: newValue });
                },
                extraInput: ref => {
                    return <MoorhenToggle ref={ref} style={{ paddingTop: "0.1rem" }} type="switch" label="Use random jiggle fit" />;
                },
            }}
            onExit={() => moorhenInstance.triggerMoleculeChanged(props.selectedMolecule.uniqueId, "modify")}
            {...props}
        />
    );
};
