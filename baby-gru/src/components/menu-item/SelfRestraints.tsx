import { useDispatch, useSelector } from "react-redux";
import { useCallback, useEffect, useRef, useState } from "react";
import {
    MoorhenButton,
    MoorhenChainSelect,
    MoorhenCidInputForm,
    MoorhenMoleculeSelect,
    MoorhenSelect,
    MoorhenSlider,
} from "@/components/inputs";
import { MoorhenStack } from "@/components/interface-base";
import { addGeneralRepresentation, triggerUpdate } from "@/store";
import { moorhen } from "@/types/moorhen";
import { MoleculeRepresentation } from "@/utils/Representation/MoorhenMoleculeRepresentation";
import { usePersistentState } from "@/hooks";

export const SelfRestraints = () => {
    const molecules = useSelector((state: moorhen.State) => state.molecules.moleculeList);
    const isDark = useSelector((state: moorhen.State) => state.sceneSettings.isDark);

    const modeTypeSelectRef = useRef<HTMLSelectElement | null>(null);
    const moleculeSelectRef = useRef<HTMLSelectElement | null>(null);
    const chainSelectRef = useRef<HTMLSelectElement | null>(null);
    const cidSelectRef = useRef<HTMLInputElement | null>(null);

    const [selectedMode, setSelectedMode] = usePersistentState<string>("self-restraints", "selectedMode", "Molecule");
    const [selectedMolNo, setSelectedMolNo] = useState<null | number>(null);
    const [selectedChain, setSelectedChain] = useState<string>("");
    const [maxDist, setMaxDist] = usePersistentState<number>("self-restraints", "maxDist", 4.5);
    const [cid, setCid] = useState<string>("");

    const dispatch = useDispatch();

    const modes = ["Molecule", "Chain", "Atom Selection"];

    useEffect(() => {
        if (molecules.length === 0) {
            setSelectedMolNo(null);
        } else if (selectedMolNo === null || !molecules.map(molecule => molecule.molNo).includes(selectedMolNo)) {
            setSelectedMolNo(molecules[0].molNo);
        }
    }, [molecules.length]);

    const handleModelChange = (evt: React.ChangeEvent<HTMLSelectElement>) => {
        const selectedMolecule = molecules.find(molecule => molecule.molNo === parseInt(evt.target.value));
        if (selectedMolecule) {
            setSelectedMolNo(parseInt(evt.target.value));
            setSelectedChain(selectedMolecule.sequences.length > 0 ? selectedMolecule.sequences[0].chain : "");
        }
    };

    const onCompleted = useCallback(async () => {
        if (!moleculeSelectRef.current.value || maxDist === null) {
            return;
        }

        const selectedMolecule = molecules.find(molecule => molecule.molNo === parseInt(moleculeSelectRef.current.value));
        if (!selectedMolecule) {
            return;
        }

        let cid: string;
        switch (modeTypeSelectRef.current.value) {
            case "Molecule":
                cid = "/*/*/*/*";
                break;
            case "Chain":
                cid = `/*/${chainSelectRef.current.value}/*/*`;
                break;
            case "Atom Selection":
                if (cidSelectRef.current.value) {
                    cid = cidSelectRef.current.value;
                }
                break;
            default:
                console.warn("Unrecognised self restraints mode...", modeTypeSelectRef.current.value);
        }

        if (cid) {
            await selectedMolecule.generateSelfRestraints(cid, maxDist);
            const restraintsRepresenation = selectedMolecule.representations.find(item => item.style === "restraints");
            if (restraintsRepresenation) {
                await restraintsRepresenation.redraw();
            } else {
                const representation = await MoleculeRepresentation.create({
                    representationStyle: "restraints",
                    molecule: selectedMolecule,
                    ruleType: "cid",
                    cid: "/*/*/*/*",
                    isCustom: false,
                });
                dispatch(addGeneralRepresentation(representation));
            }
            dispatch(triggerUpdate(selectedMolecule.molNo));
        }
    }, [molecules, maxDist]);

    return (
        <>
            <MoorhenStack inputGrid align="center">
                <MoorhenSelect
                    label="Selection"
                    ref={modeTypeSelectRef}
                    defaultValue={selectedMode}
                    onChange={evt => setSelectedMode(evt.target.value)}
                >
                    {modes.map(type => {
                        return (
                            <option value={type} key={type}>
                                {type}
                            </option>
                        );
                    })}
                </MoorhenSelect>
                <MoorhenMoleculeSelect ref={moleculeSelectRef} molecules={molecules} onChange={handleModelChange} />
                {selectedMode === "Chain" && (
                    <MoorhenChainSelect
                        ref={chainSelectRef}
                        molecules={molecules}
                        selectedCoordMolNo={selectedMolNo}
                        onChange={evt => setSelectedChain(evt.target.value)}
                    />
                )}
                {selectedMode === "Atom Selection" && (
                    <MoorhenCidInputForm
                        ref={cidSelectRef}
                        margin="0.5rem"
                        onChange={evt => setCid(evt.target.value)}
                        allowUseCurrentSelection={true}
                        placeholder={cidSelectRef.current ? "" : "Input custom selection e.g. //A,B"}
                    />
                )}
            </MoorhenStack>
            <MoorhenSlider
                sliderTitle="Max. dist."
                minVal={4}
                maxVal={6}
                showLabels={false}
                scale="linear"
                value={maxDist}
                stepButtons={0.25}
                decimalPlaces={2}
                setValue={value => setMaxDist(value)}
            />
            <MoorhenButton onClick={onCompleted}>OK</MoorhenButton>
        </>
    );
};
