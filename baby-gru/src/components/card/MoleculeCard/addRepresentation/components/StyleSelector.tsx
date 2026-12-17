import { moorhen } from "../../../../../types/moorhen";
import { M2T_SURFACE_REPRESENTATIONS, representationLabelMapping, surfaceTypeLabelMapping } from "../../../../../utils/enums";
import { MoorhenSelect } from "../../../../inputs";

interface StyleSelectorProps {
    value: moorhen.RepresentationStyles;
    onChange: (style: moorhen.RepresentationStyles) => void;
    mode: "add" | "edit";
}

/**
 * The styles offered, by group and in order; "MolecularSurface" stands for every surface type (M2T_SURFACE_REPRESENTATIONS).
 * Residue environments are added, not edited into or out of another style.
 */
const STYLE_GROUPS: { label: string; styles: string[] }[] = [
    { label: "Atoms", styles: ["CBs", "VdwSpheres", "MetaBalls"] },
    { label: "Backbone", styles: ["CRs", "Worm", "CAs"] },
    { label: "Surfaces", styles: ["MolecularSurface", "gaussian", "bloboids"] },
    { label: "Analysis", styles: ["residue_environment", "allHBonds", "cavities", "Tubes"] },
];

const styleLabel = (key: string) => (key === "MolecularSurface" ? "Surface" : representationLabelMapping[key]);

export const StyleSelector = (props: StyleSelectorProps) => {
    const { value, onChange, mode } = props;
    // The surfaces are one style here, "Surface", with a surface type below it.
    const isSurface = M2T_SURFACE_REPRESENTATIONS.includes(value);
    const option = (key: string) => (
        <option value={key} key={key}>
            {styleLabel(key)}
        </option>
    );

    return (
        <>
            <MoorhenSelect
                value={isSurface ? "MolecularSurface" : value}
                label={"Style"}
                onChange={evt => {
                    onChange(evt.target.value as moorhen.RepresentationStyles);
                }}
            >
                {STYLE_GROUPS.map(group => (
                    <optgroup label={group.label} key={group.label}>
                        {group.styles.filter(key => mode !== "edit" || key !== "residue_environment").map(option)}
                    </optgroup>
                ))}
            </MoorhenSelect>
            {isSurface && (
                <MoorhenSelect
                    value={value}
                    label={"Surface type"}
                    onChange={evt => {
                        onChange(evt.target.value as moorhen.RepresentationStyles);
                    }}
                >
                    {M2T_SURFACE_REPRESENTATIONS.map(key => (
                        <option value={key} key={key}>
                            {surfaceTypeLabelMapping[key]}
                        </option>
                    ))}
                </MoorhenSelect>
            )}
        </>
    );
};
