import { RepresentationStyles } from "@/utils";
import { moorhen } from "../../../../../types/moorhen";
import { ColourRule } from "../../../../../utils/MoorhenColourRule";
import { M2T_SURFACE_REPRESENTATIONS } from "../../../../../utils/enums";
import { hexToRGB, rgbToHex } from "../../../../../utils/utils";
import { MoorhenIcon } from "../../../../icons";
import { MoorhenColourPicker, MoorhenSelect, MoorhenSlider, MoorhenToggle } from "../../../../inputs";
import { MoorhenStack } from "../../../../interface-base";
import { NcsColourSwatch } from "../../ColourRuleCard";

interface ColourSettingsSectionProps {
    useDefaultColours: boolean;
    setUseDefaultColours: React.Dispatch<React.SetStateAction<boolean>>;
    applyColourToNonCarbonAtoms: boolean;
    setApplyColourToNonCarbonAtoms: React.Dispatch<React.SetStateAction<boolean>>;
    colourMode: string;
    setColourMode: React.Dispatch<React.SetStateAction<string>>;
    colour: string;
    setColour: React.Dispatch<React.SetStateAction<string>>;
    nonCustomOpacity: number;
    setNonCustomOpacity: (val: number) => void;
    viewDependentTransparency: boolean;
    setViewDependentTransparency: (val: boolean) => void;
    representationStyle: RepresentationStyles;
    mode: "add" | "edit";
    molecule: moorhen.Molecule;
    urlPrefix: string;
    representation?: moorhen.MoleculeRepresentation;
    ncsColourRuleRef: React.MutableRefObject<ColourRule | null>;
}

export const ColourSettingsSection = (props: ColourSettingsSectionProps) => {
    const {
        useDefaultColours,
        setUseDefaultColours,
        applyColourToNonCarbonAtoms,
        setApplyColourToNonCarbonAtoms,
        colourMode,
        setColourMode,
        colour,
        setColour,
        nonCustomOpacity,
        setNonCustomOpacity,
        viewDependentTransparency,
        setViewDependentTransparency,
        representationStyle,
        mode,
        molecule,
        urlPrefix,
        representation,
        ncsColourRuleRef,
    } = props;

    const handleColourModeChange = (evt: React.ChangeEvent<HTMLSelectElement>) => {
        if (evt.target.value === "mol-symm" && !ncsColourRuleRef.current && mode === "edit" && representation?.uniqueId) {
            const rep = molecule.representations.find(item => item.uniqueId === representation.uniqueId);
            if (rep?.colourRules?.length > 0) {
                ncsColourRuleRef.current = rep.colourRules[0];
            }
        }
        setColourMode(evt.target.value);
    };

    const setBufferColour = (r: number, g: number, b: number) => {
        if (representation) {
            representation.setBufferColour(r, g, b);
        }
    };

    const handleCoulourChange = (newColour: number[]) => {
        setColour(rgbToHex(newColour[0], newColour[1], newColour[2]));

        if (
            representation?.buildParams &&
            (["cavities", "gaussian"].includes(representationStyle) || M2T_SURFACE_REPRESENTATIONS.includes(representationStyle))
        ) {
            // This directly mutate the represenation build parameter ar buffers so change of colour can be instant without cliking apply)
            setBufferColour(newColour[0] / 256, newColour[1] / 256, newColour[2] / 256);

            if (representation.useDefaultColourRules) {
                const colour = rgbToHex(newColour[0], newColour[1], newColour[2]);
                const colourRule = new ColourRule("molecule", representation.cid, colour, representation.commandCentre);
                representation.colourRules = [colourRule];
                return;
            }
            const colourRule = representation.colourRules?.[0];
            colourRule.color = rgbToHex(newColour[0], newColour[1], newColour[2]);
        }
    };

    const handleOpacityChange = (newVal: number) => {
        setNonCustomOpacity(newVal);
        if (representation) {
            representation.setNonCustomOpacity(newVal);
            // The switch beside it can be ticked without the representation having it yet (it starts
            // ticked for a surface or MetaBalls: see the card): given with the opacity, so what is
            // drawn is what is ticked. Not while another style is picked and waiting for Apply.
            if (representation.style === representationStyle && representation.viewDependentTransparency !== viewDependentTransparency) {
                representation.setViewDependentTransparency(viewDependentTransparency);
            }
        }
    };

    const handleViewDependentTransparencyChange = (enabled: boolean) => {
        setViewDependentTransparency(enabled);
        // Straight onto the buffers, as the opacity is: it is a uniform, so the representation
        // does not have to be rebuilt or reapplied to take it.
        representation?.setViewDependentTransparency(enabled);
    };

    const applyNcsColourChange = async () => {
        await molecule.redraw();
    };

    return (
        <>
            {/* Coot colours Bendix (Tubes) itself */}
            {!["allHBonds", "adaptativeBonds", "Tubes"].includes(representationStyle) && (
                <MoorhenToggle
                    type="switch"
                    label="Apply general colour settings"
                    checked={useDefaultColours}
                    onChange={() => setUseDefaultColours(prev => !prev)}
                />
            )}
            {["MetaBalls", "CBs", "VdwSpheres", "ligands"].includes(representationStyle) && !useDefaultColours && (
                <MoorhenToggle
                    type="switch"
                    label="Apply colour to non-carbon atoms also"
                    checked={applyColourToNonCarbonAtoms}
                    onChange={() => setApplyColourToNonCarbonAtoms(prev => !prev)}
                />
            )}
            {!useDefaultColours && !["cavities"].includes(representationStyle) && (
                <MoorhenSelect value={colourMode} onChange={handleColourModeChange}>
                    <>
                        <option value={"custom"} key={"custom"}>
                            User defined colour
                        </option>
                        <option value={"secondary-structure"} key={"secondary-structure"}>
                            Secondary structure
                        </option>
                        <option value={"jones-rainbow"} key={"jones-rainbow"}>
                            Jones' rainbow
                        </option>
                        <option value={"b-factor"} key={"b-factor"}>
                            B-Factor
                        </option>
                        <option value={"b-factor-norm"} key={"b-factor-norm"}>
                            B-Factor (normalised)
                        </option>
                        <option value={"af2-plddt"} key={"af2-plddt"}>
                            AF2 PLDDT
                        </option>
                        <option value={"mol-symm"} key={"mol-symm"}>
                            Mol. Symmetry
                        </option>
                        {props.molecule.numberOfModels > 1 && (
                            <option value={"RMSF"} key={"RMSF"}>
                                RMSF
                            </option>
                        )}
                    </>
                    {M2T_SURFACE_REPRESENTATIONS.includes(representationStyle) && (
                        <option value={"electrostatics"} key={"electrostatics"}>
                            Electrostatics
                        </option>
                    )}
                </MoorhenSelect>
            )}
            {/*
             * Outside the switch above: that one is about colours only, and how see-through a
             * representation is does not depend on where its colours come from.
             */}
            {representationStyle !== "adaptativeBonds" && (
                <MoorhenStack direction="row" addMargin align="center">
                    {useDefaultColours ? null : colourMode === "b-factor" || colourMode === "b-factor-norm" ? (
                        <img
                            className="colour-rule-icon"
                            src={`${urlPrefix}/pixmaps/temperature.svg`}
                            alt="b-factor"
                            style={{
                                width: "30px",
                                height: "30px",
                                borderRadius: "3px",
                                border: "1px solid #c9c9c9",
                                padding: 0,
                            }}
                            onClick={() => {}}
                        />
                    ) : colourMode === "secondary-structure" ? (
                        <img
                            className="colour-rule-icon"
                            src={`${urlPrefix}/pixmaps/secondary-structure-grey.svg`}
                            alt="ss2"
                            style={{
                                width: "30px",
                                height: "30px",
                                borderRadius: "3px",
                                border: "1px solid #c9c9c9",
                                padding: 0,
                            }}
                            onClick={() => {}}
                        />
                    ) : colourMode === "electrostatics" ? (
                        <img
                            className="colour-rule-icon"
                            src={`${urlPrefix}/pixmaps/esurf.svg`}
                            alt="Electrostatic surface"
                            style={{
                                width: "30px",
                                height: "30px",
                                borderRadius: "3px",
                                border: "1px solid #c9c9c9",
                                padding: 0,
                            }}
                            onClick={() => {}}
                        />
                    ) : colourMode === "jones-rainbow" ? (
                        <img
                            className="colour-rule-icon"
                            src={`${urlPrefix}/pixmaps/jones_rainbow.svg`}
                            alt="ss2"
                            style={{
                                width: "30px",
                                height: "30px",
                                borderRadius: "3px",
                                border: "1px solid #c9c9c9",
                                padding: 0,
                            }}
                            onClick={() => {}}
                        />
                    ) : colourMode === "mol-symm" ? (
                        mode === "edit" ? (
                            <NcsColourSwatch
                                style={{
                                    cursor: "pointer",
                                    height: "30px",
                                    width: "30px",
                                    padding: "0px",
                                    borderStyle: "solid",
                                    borderColor: "#ced4da",
                                    borderWidth: "3px",
                                    borderRadius: "8px",
                                }}
                                rule={ncsColourRuleRef?.current}
                                applyColourChange={applyNcsColourChange}
                            />
                        ) : (
                            <MoorhenIcon moorhenSVG="MatSymGrain" size="large" />
                        )
                    ) : colourMode === "custom" ? (
                        <MoorhenColourPicker colour={hexToRGB(colour)} setColour={colour => handleCoulourChange(colour)} />
                    ) : (
                        <img
                            className="colour-rule-icon"
                            src={`${urlPrefix}/pixmaps/alphafold_rainbow.svg`}
                            alt="ss2"
                            style={{
                                width: "30px",
                                height: "30px",
                                borderRadius: "3px",
                                border: "1px solid #c9c9c9",
                                padding: 0,
                            }}
                            onClick={() => {}}
                        />
                    )}
                    <MoorhenSlider
                        minVal={0.0}
                        maxVal={1.0}
                        showButtons={false}
                        decimalPlaces={2}
                        scale="linear"
                        sliderTitle="Opacity"
                        value={nonCustomOpacity}
                        setValue={(newVal: number) => handleOpacityChange(newVal)}
                    />
                    {/*
                     * Beside the opacity because it is the opacity's companion and does
                     * nothing without it: the effect is absorption through a shell, so a
                     * solid surface has no shell to look along. Disabled rather than hidden
                     * while it is solid, so somebody who has not met the effect can still
                     * see that it is there and what it is waiting for.
                     */}
                    <MoorhenToggle
                        type="switch"
                        label="Denser at edges"
                        tooltip={
                            nonCustomOpacity < 0.99
                                ? "Thicken the surface where it is seen edge-on, as looking along a shell would."
                                : "Lower the opacity to use this: a solid surface has no shell to look along."
                        }
                        disabled={nonCustomOpacity >= 0.99}
                        checked={viewDependentTransparency && nonCustomOpacity < 0.99}
                        onChange={() => handleViewDependentTransparencyChange(!viewDependentTransparency)}
                    />
                </MoorhenStack>
            )}
        </>
    );
};
