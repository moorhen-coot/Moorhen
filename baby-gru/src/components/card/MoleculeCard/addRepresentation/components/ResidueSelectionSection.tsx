import { MoorhenMolecule } from "@/utils/MoorhenMolecule";
import { MoorhenSelect, MoorhenSlider, MoorhenToggle } from "../../../../inputs";
import { MoorhenCidInputForm } from "../../../../inputs/Cid/MoorhenCidInputForm";
import { MoorhenChainSelect } from "../../../../inputs/Selector/MoorhenChainSelect";
import { MoorhenLigandSelect } from "../../../../inputs/Selector/MoorhenLigandSelect";
import { ResidueRangeSelector } from "@/components/inputs/ResidueRange";
import { useEffect, useState } from "react";

export type ResidueSelectionRuleType = "ligands" | "cid" | "molecule" | "chain" | "residue-range" | "neighbourhood" | "property-range";
export type AtomProperty = "tempFactor" | "occupancy";

interface ResidueSelectionSectionProps {
    ruleType: ResidueSelectionRuleType;
    setRuleType: (val: ResidueSelectionRuleType) => void;
    representationStyle: string;
    molecules: MoorhenMolecule[];
    molecule: MoorhenMolecule;
    selectedChain: string;
    setSelectedChain: (val: string) => void;
    sequenceResidueRange: [number, number];
    setSequenceResidueRange: React.Dispatch<React.SetStateAction<[number, number] | null>>;
    cid: string;
    setCid: (val: string) => void;
    setRestrictToNeighbours: (val: boolean) => void;
    isThereLigand: boolean;
    propertyRange: [number, number];
    setPropertyRange: React.Dispatch<React.SetStateAction<[number, number]>>;
    propertyName: AtomProperty;
    setPropertyName: (val: AtomProperty) => void;
    propertyRangeMode: "within" | "outside";
    setPropertyRangeMode: (val: "within" | "outside") => void;
    propertyLimits: [number, number] | null;
}



export const ResidueSelectionSection = (props: ResidueSelectionSectionProps) => {
    const {
        ruleType,
        setRuleType,
        representationStyle,
        molecules,
        molecule,
        selectedChain,
        setSelectedChain,
        sequenceResidueRange,
        setSequenceResidueRange,
        cid,
        setCid,
        setRestrictToNeighbours,
        isThereLigand,
        propertyRange,
        setPropertyRange,
        propertyName,
        setPropertyName,
        propertyRangeMode,
        setPropertyRangeMode,
        propertyLimits,
    } = props;

    return (
        <>
            <MoorhenSelect
                label={"Residue selection"}
                defaultValue={ruleType}
                setValue={e => {
                    setRuleType(e as ResidueSelectionRuleType);
                    if (e === "neighbourhood") {
                        setRestrictToNeighbours(true);
                    } else {
                        setRestrictToNeighbours(false);
                    }
                }}
            >
                {representationStyle === "residue_environment" ? (
                    <>
                        <option value={"cid"} key={"cid"}>
                            Atom selection
                        </option>
                    </>
                ) : (
                    <>
                        <option value={"molecule"} key={"molecule"}>
                            All molecule
                        </option>
                        <option value={"chain"} key={"chain"}>
                            Chain
                        </option>
                        <option value={"residue-range"} key={"residue-range"}>
                            Residue range
                        </option>
                        {isThereLigand && (
                            <option value={"ligands"} key={"ligands"}>
                                Ligands
                            </option>
                        )}
                        <option value={"neighbourhood"} key={"neighbourhood"}>
                            Neighborhood of
                        </option>
                        <option value={"cid"} key={"cid"}>
                            Atom selection
                        </option>
                        <option value={"property-range"} key={"property-range"}>
                            Property range
                        </option>
                    </>
                )}
            </MoorhenSelect>

            {ruleType === "cid" && representationStyle !== "adaptativeBonds" && (
                <MoorhenCidInputForm setValue={setCid} label="Atom selection" defaultValue={cid} allowUseCurrentSelection={true} />
            )}
            {(ruleType === "chain" ||
                ruleType === "residue-range" ||
                ruleType === "property-range") && (
                <MoorhenChainSelect
                    molecules={molecules}
                    value={selectedChain}
                    setValue={value => {
                        setSelectedChain(value);
                        setSequenceResidueRange(null);
                    }}
                    selectedCoordMolNo={molecule.molNo}
                    allowedTypes={[1, 2, 3, 4, 5]}
                />
            )}
            {ruleType === "ligands" && (
                <MoorhenLigandSelect selectedCoordMolNo={molecule.molNo} molecules={[molecule]} allowAll setValue={setCid} />
            )}
            {ruleType === "residue-range"  &&(
                <ResidueRangeSelector
                    molecule={molecule}
                    selectedChain={selectedChain}
                    sequenceResidueRange={sequenceResidueRange}
                    setSequenceResidueRange={setSequenceResidueRange}
                    style={{gridColumn: "1 / -1",}}
                />
 
            )}
            {ruleType === "property-range" && (
                <>
                    <MoorhenSelect
                        label="Property"
                        defaultValue={propertyName}
                        setValue={value => setPropertyName(value as AtomProperty)}
                    >
                        <option value="tempFactor">B-factor</option>
                        <option value="occupancy">Occupancy</option>
                    </MoorhenSelect>

                    <MoorhenSelect
                        label="Selection"
                        defaultValue={propertyRangeMode}
                        setValue={value =>
                            setPropertyRangeMode(value as "within" | "outside")
                        }
                    >
                        <option value="within">Within range</option>
                        <option value="outside">Outside range</option>
                    </MoorhenSelect>

                    <label>Minimum</label>
                    <input
                        type="number"
                        min={propertyLimits?.[0]}
                        max={propertyLimits?.[1]}
                        disabled={!propertyLimits}
                        value={propertyRange[0]}
                        onChange={e =>
                            setPropertyRange([Number(e.target.value), propertyRange[1]])
                        }
                    />

                    <label>Maximum</label>
                    <input
                        type="number"
                        min={propertyLimits?.[0]}
                        max={propertyLimits?.[1]}
                        disabled={!propertyLimits}
                        value={propertyRange[1]}
                        onChange={e =>
                            setPropertyRange([propertyRange[0], Number(e.target.value)])
                        }

                    />
                </>
            )}
        </>
    );
};
