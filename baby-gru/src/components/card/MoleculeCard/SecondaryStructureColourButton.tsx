import { useMemo } from "react";
import {
    SECONDARY_STRUCTURE_COLOUR_CLASSES,
    SECONDARY_STRUCTURE_COLOUR_PRESETS,
    type SecondaryStructureColours,
    defaultSecondaryStructureColours,
    secondaryStructureColourList,
    secondaryStructureColoursOfList,
} from "../../../utils/secondaryStructure/secondaryStructureColours";
import { MoorhenMultiColourPickerButton } from "../../inputs";

const LABELS = SECONDARY_STRUCTURE_COLOUR_CLASSES.map(({ label }) => label);
const PRESETS = SECONDARY_STRUCTURE_COLOUR_PRESETS.map(preset => ({
    name: preset.name,
    colours: secondaryStructureColourList(preset.colours),
    credit: preset.credit,
}));

/**
 * The colours of a "colour by secondary structure" rule: the multi-colour picker (MoorhenMultiColourPicker) with
 * a colour for each class of residue and the secondary structure presets, behind a swatch of the five colours in
 * the classes' order.
 *
 * `colours` null is the default set. `onChange` is given every change as it is made (a drag in the picker gives
 * many): the caller sets the rule's colours and redraws.
 */
export const SecondaryStructureColourButton = (props: {
    colours: SecondaryStructureColours | null;
    onChange: (colours: SecondaryStructureColours) => void;
    popoverPlacement?: "left" | "right" | "top" | "bottom";
    style?: React.CSSProperties;
}) => {
    const colours = useMemo(() => secondaryStructureColourList(props.colours ?? defaultSecondaryStructureColours()), [props.colours]);
    return (
        <MoorhenMultiColourPickerButton
            tooltip="Secondary structure colours"
            popoverPlacement={props.popoverPlacement}
            style={props.style}
            colours={colours}
            labels={LABELS}
            presets={PRESETS}
            onChange={list => props.onChange(secondaryStructureColoursOfList(list))}
        />
    );
};
