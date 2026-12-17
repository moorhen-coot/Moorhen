import { ColourRule } from "../../../utils/MoorhenColourRule";
import { chainColoursOfSelection } from "../../../utils/chainColours";

/**
 * A chip's colours, from the first of the representation's colour rules:
 * - a rule of one colour: that colour;
 * - a rule that colours every chain (utils/chainColours.ts): one colour too - the first of those the rule gives
 *   the chains of the representation's selection (its own chain's, for a representation of one chain), or the
 *   rule's first colour if it has none of them;
 * - any other rule of several colours (a property: B-factor, secondary structure...): a rainbow;
 * - no rule: grey.
 * @param colourRules - The representation's colour rules (the molecule's when it has none of its own)
 * @param repIsVisible - Whether the representation is shown: a hidden one's chip is fainter
 * @param isDark - The dark theme
 * @param width - The chip's width, when it is not its content's
 * @param cid - The representation's selection
 */
export const getChipStyle = (
    colourRules: ColourRule[],
    repIsVisible: boolean,
    isDark: boolean,
    width?: string,
    cid: string = "/*/*/*/*"
) => {
    const chipStyle = {};

    if (width) {
        chipStyle["width"] = width;
    }

    if (isDark) {
        chipStyle["color"] = "white";
    }

    const first = colourRules?.[0];
    // One colour for the chip: the rule's own, or of a rule for every chain the first that the selection has
    const single =
        first?.propertyType === "chains"
            ? (chainColoursOfSelection(first.multiColourData, cid)[0] ?? chainColoursOfSelection(first.multiColourData, "/*/*/*/*")[0])
            : first && !first.isMultiColourRule
              ? first.color
              : null;

    let [r, g, b, _a]: number[] = [214, 214, 214, 1];
    if (!single && first?.isMultiColourRule) {
        const alphaHex = repIsVisible ? "99" : "33";
        chipStyle["background"] =
            `linear-gradient( to right, #264CFF${alphaHex}, #3FA0FF${alphaHex}, #72D8FF${alphaHex}, #AAF7FF${alphaHex}, #E0FFFF${alphaHex}, #FFFFBF${alphaHex}, #FFE099${alphaHex}, #FFAD72${alphaHex}, #F76D5E${alphaHex}, #D82632${alphaHex}, #A50021${alphaHex} )`;
    } else {
        if (single) [r, g, b, _a] = ColourRule.parseHexToRgba(single);
        chipStyle["backgroundColor"] = `rgba(${r}, ${g}, ${b}, ${repIsVisible ? 0.5 : 0.1})`;
    }

    chipStyle["borderColor"] = `rgb(${r}, ${g}, ${b})`;

    return chipStyle;
};
