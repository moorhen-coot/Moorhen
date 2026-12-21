import { useSelector } from "react-redux";
import { useCallback, useEffect, useRef, useState } from "react";
import { usePersistentState } from "../../store/menusSlice";
import { moorhen } from "../../types/moorhen";
import { MoorhenButton, MoorhenSelect, MoorhenSlider, MoorhenToggle } from "../inputs";
import { MoorhenMoleculeSelect } from "../inputs";
import { MoorhenCidInputForm } from "../inputs/Cid/MoorhenCidInputForm";
import { MoorhenChainSelect } from "../inputs/Selector/MoorhenChainSelect";
import { MoorhenLigandSelect } from "../inputs/Selector/MoorhenLigandSelect";
import { MoorhenStack } from "../interface-base";

interface MinimizeEnergyProps {
    initialMolNo?: number;
    onComplete?: () => void | Promise<void>;
}

export const MinimizeEnergy = ({
        initialMolNo,
        onComplete, 
    }: MinimizeEnergyProps) => {
    const molecules = useSelector((state: moorhen.State) => state.molecules.moleculeList);
    const menu = "minimizeEnergyMenu";

    const chainSelectRef = useRef<null | HTMLSelectElement>(null);
    const selectionTypeSelectRef = useRef<null | HTMLSelectElement>(null);
    const moleculeSelectRef = useRef<null | HTMLSelectElement>(null);
    const ligandSelectRef = useRef<null | HTMLSelectElement>(null);
    const cidInputRef = useRef<null | HTMLInputElement>(null);

    const [selectionType, setSelectionType] = useState("molecule");
    const [selectedMolNo, setSelectedMolNo] = useState<number | null>(
        initialMolNo ?? 1
    );
    const [ramaWeight, setRamaWeight] = usePersistentState<number>(menu, "ramaWeight", 1, true);
    const [torsionWeight, setTorsionWeight] = usePersistentState<number>(menu, "torsionWeight", 1, true);
    const [ncyc, setNcyc] = usePersistentState<number>(menu, "ncyc", 50, true);
    const [nIterations, setNIterations] = usePersistentState<number>(menu, "nIterations", 50, true);
    const [useRamaRestraints, setUseRamaRestraints] = usePersistentState<boolean>(menu, "useRamaRestraints", false, true);
    const [useTorsionRestraints, setUseTorsionRestraints] = usePersistentState<boolean>(menu, "useTorsionRestraints", false, true);

    const menuItemText = "Minimize energy...";

    useEffect(() => {
        if (molecules.length === 0) {
            setSelectedMolNo(null);
        } else if (
            initialMolNo !== undefined &&
            molecules.some(molecule => molecule.molNo === initialMolNo)
        ) {
            setSelectedMolNo(initialMolNo);
        } else if (
            selectedMolNo === null ||
            !molecules.some(molecule => molecule.molNo === selectedMolNo)
        ) {
            setSelectedMolNo(molecules[0].molNo);
        }
    }, [molecules, initialMolNo]);

    const minimizeEnergy = useCallback(async () => {
        if (!moleculeSelectRef.current.value) {
            return;
        }

        const molNo = parseInt(moleculeSelectRef.current.value);
        const selectedMolecule = molecules.find(molecule => molecule.molNo === molNo);

        if (!selectedMolecule) {
            return;
        }

        let cid: string;
        switch (selectionTypeSelectRef.current?.value) {
            case "molecule":
                cid = "//";
                break;
            case "chain":
                cid = `//${chainSelectRef.current.value}`;
                break;
            case "cid":
                cid = cidInputRef.current.value;
                break;
            case "ligand":
                cid = ligandSelectRef.current.value;
                break;
            default:
                console.log("Unrecognised mask type...");
                break;
        }

        if (!cid) {
            return;
        }

        document.body.click();

        await selectedMolecule.minimizeEnergyUsingCidAnimated(
            cid,
            ncyc,
            nIterations,
            useRamaRestraints,
            ramaWeight,
            useTorsionRestraints,
            torsionWeight
        );
        await onComplete?.();

        }, [
            molecules,
            ncyc,
            nIterations,
            useRamaRestraints,
            ramaWeight,
            useTorsionRestraints,
            torsionWeight,
            onComplete
        ]);
   
    return (
        <>
            <MoorhenStack inputGrid style={{ margin: "0.2rem" }}>
            <MoorhenSelect
                label="Selection type..."
                ref={selectionTypeSelectRef}
                defaultValue={selectionType}
                onChange={evt => {
                    setSelectionType(evt.target.value);
                    selectionTypeSelectRef.current.value = evt.target.value;
                }}
            >
                <option value="molecule">Entire molecule</option>
                <option value="ligand">By ligand</option>
                <option value="chain">By chain</option>
                <option value="cid">By atom selection</option>
            </MoorhenSelect>
            <MoorhenMoleculeSelect
                molecules={molecules}
                allowAny={false}
                ref={moleculeSelectRef}
                selectedMolecule={selectedMolNo}
                setSelectedMolecule={setSelectedMolNo}
                onChange={evt => setSelectedMolNo(parseInt(evt.target.value))}
            />
            {selectionType === "cid" && (
                <MoorhenCidInputForm width="20rem" margin="0.5rem" ref={cidInputRef} allowUseCurrentSelection={true} />
            )}
            {selectionType === "chain" && (
                <MoorhenChainSelect molecules={molecules} selectedCoordMolNo={selectedMolNo} ref={chainSelectRef} />
            )}
            {selectionType === "ligand" && (
                <MoorhenLigandSelect
                    molecules={molecules}
                    selectedCoordMolNo={parseInt(moleculeSelectRef.current?.value)}
                    ref={ligandSelectRef}
                />
            )}
            </MoorhenStack>

            <MoorhenToggle
                type="switch"
                checked={useRamaRestraints}
                onChange={() => {
                    setUseRamaRestraints(!useRamaRestraints);
                }}
                label="Use Ramachandran restraints"
            />

            <MoorhenToggle
                type="switch"
                checked={useTorsionRestraints}
                onChange={() => {
                    setUseTorsionRestraints(!useTorsionRestraints);
                }}
                label="Use torsion restraints"
            />
            <div style={{ display: useRamaRestraints ? "" : "none" }}>
                <MoorhenSlider
                    isDisabled={!useRamaRestraints}
                    sliderTitle="Ramachandran restraints weight"
                    minVal={0.1}
                    maxVal={100}
                    decimalPlaces={2}
                    scale="log"
                    value={ramaWeight}
                    setValue={value => setRamaWeight(value)}
                />
            </div>
            <div style={{ display: useTorsionRestraints ? "" : "none" }}>
                <MoorhenSlider
                    isDisabled={!useTorsionRestraints}
                    sliderTitle="Torsion restraints weight"
                    minVal={0.1}
                    maxVal={10}
                    decimalPlaces={2}
                    scale="log"
                    value={torsionWeight}
                    setValue={setTorsionWeight}
                />
            </div>
            <MoorhenSlider
                sliderTitle="Number of iterations"
                minVal={1}
                maxVal={100}
                scale="linear"
                decimalPlaces={0}
                value={nIterations}
                setValue={value => setNIterations(value)}
            />
            <MoorhenSlider
                sliderTitle="Number of cycles"
                minVal={1}
                maxVal={100}
                scale="linear"
                decimalPlaces={0}
                value={ncyc}
                setValue={value => setNcyc(value)}
            />
            <p />
            <MoorhenButton variant="primary" onClick={minimizeEnergy}>
                OK
            </MoorhenButton>
        </>
    );
};
export const MinimizeEnergyMenu = () => {
    return <MinimizeEnergy />;
};
