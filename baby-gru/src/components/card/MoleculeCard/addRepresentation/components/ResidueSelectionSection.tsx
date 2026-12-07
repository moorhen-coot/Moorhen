import { MoorhenMolecule } from "@/utils/MoorhenMolecule";
import { MoorhenSelect, MoorhenSlider, MoorhenToggle } from "../../../../inputs";
import { MoorhenCidInputForm } from "../../../../inputs/Cid/MoorhenCidInputForm";
import { MoorhenChainSelect } from "../../../../inputs/Selector/MoorhenChainSelect";
import { MoorhenLigandSelect } from "../../../../inputs/Selector/MoorhenLigandSelect";
import { ResidueRangeSelector } from "@/components/inputs/ResidueRange";
import { ATOM_PROPERTY_DECIMAL_PLACES, AtomProperty } from "@/utils/Representation/RepresentationBuilder";

export type ResidueSelectionRuleType = "ligands" | "cid" | "molecule" | "chain" | "residue-range" | "neighbourhood";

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
    propertyFilter: boolean;
    setPropertyFilter: (val: boolean) => void;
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
        propertyFilter,
        setPropertyFilter,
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
            {ruleType === "cid" && representationStyle !== "adaptativeBonds" && representationStyle !== "residue_environment" && (
                <MoorhenToggle
                    type="switch"
                    label="Filter by property"
                    checked={propertyFilter}
                    onChange={() => setPropertyFilter(!propertyFilter)}
                    style={{ gridColumn: "1 / -1" }}
                />
            )}
            {(ruleType === "chain" || ruleType === "residue-range") && (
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
            {ruleType === "cid" && propertyFilter && representationStyle !== "adaptativeBonds" && representationStyle !== "residue_environment" && (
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

                    <MoorhenSlider
                        type="range"
                        value={propertyRange[0]}
                        value2={propertyRange[1]}
                        setValue={value => setPropertyRange(([, max]) => [value, max])}
                        setValue2={value => setPropertyRange(([min]) => [min, value])}
                        minVal={propertyLimits?.[0] ?? 0}
                        maxVal={propertyLimits?.[1] ?? 100}
                        sliderTitle={propertyName === "tempFactor" ? "B-factor range" : "Occupancy range"}
                        decimalPlaces={ATOM_PROPERTY_DECIMAL_PLACES[propertyName]}
                        showButtons={false}
                        showLabels={false}
                        showTicks={false}
                        usePreciseInput={true}
                        isDisabled={!propertyLimits}
                        style={{ gridColumn: "1 / -1" }}
                    />
                </>
            )}
        </>
    );
};
