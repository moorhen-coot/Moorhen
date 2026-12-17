import React, { memo } from "react";
import type { Residue } from "./MoorhenSeqViewTypes";

interface ResidueBoxProps {
    /** The residue (or the stand-in of a missing one); null: an empty place */
    residue: Residue | null;
    /** The box's column, which the mouse handlers and the painter find its residue by */
    index: number;
    hideResCode?: boolean;
    /** One colour for the whole row, not the two tones of alternate columns */
    solid?: boolean;
}

/**
 * Whether a box would render the same: it shows its residue's code and own colour, and nothing else of it. So a
 * molecule read again after an edit, whose sequences are all new objects, renders only the boxes of the residues
 * that are no longer what they were.
 */
const showsTheSame = (before: ResidueBoxProps, after: ResidueBoxProps): boolean =>
    before.index === after.index &&
    !before.hideResCode === !after.hideResCode &&
    !before.solid === !after.solid &&
    (before.residue === after.residue ||
        (!!before.residue &&
            !!after.residue &&
            before.residue.resCode === after.residue.resCode &&
            before.residue.colour === after.residue.colour));

/**
 * One residue of a sequence. It shows the sequence only: the selection, the hovered residue and the colours of
 * the colour rules are put on it by the painter (painter.ts), and the mouse is handled by the viewer, for all the
 * boxes at once - so a box renders again only if its residue changes.
 */
export const ResidueBox = memo((props: ResidueBoxProps) => {
    const { residue, index, hideResCode = false, solid = false } = props;

    if (!residue) {
        return <div className="moorhen__seqviewer__residue-box msv__empty"></div>;
    }
    const tone = solid ? "msv__solid" : index % 2 === 0 ? "msv__even" : "msv__odd";
    return (
        <div
            role="button"
            className={`moorhen__seqviewer__residue-box ${tone}`}
            data-col={index}
            style={residue.colour ? ({ "--overlay-color": residue.colour } as React.CSSProperties) : undefined}
        >
            {!hideResCode && residue.resCode ? residue.resCode : " "}
        </div>
    );
}, showsTheSame);
ResidueBox.displayName = "ResidueBox";

/** A run of residue numbers left out of the grid, no sequence shown having residues there. */
export const GapBox = memo((props: { from: number; to: number }) => (
    <div className="moorhen__seqviewer__residue-box msv__gap" title={`No residues from ${props.from} to ${props.to}`}>
        ⋯
    </div>
));
GapBox.displayName = "GapBox";
