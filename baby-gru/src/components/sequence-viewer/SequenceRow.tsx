import React, { memo, useRef } from "react";
import type { GradientColourTable, GradientPreset } from "../inputs/MoorhenGradientPicker/gradientPresets";
import { MoorhenStack, MoorhenTooltip } from "../interface-base";
import type { SeqElement } from "./MoorhenSeqViewTypes";
import { GapBox, ResidueBox } from "./ResidueBox";
import { ValidationTracks } from "./ValidationTracks";
import type { LayoutCell, LayoutColumn, LayoutRow } from "./layout";

const columnStyle: React.CSSProperties = { display: "flex", flexDirection: "column" };

/** A residue with its validation tracks under it, and the popover of its validation data over the two. */
const ResidueColumn = memo(
    (props: {
        sequence: SeqElement;
        cell: LayoutCell | null;
        index: number;
        validationTracks?: string[];
        validationGradient?: GradientPreset | GradientColourTable;
    }) => {
        const { sequence, cell, index, validationTracks, validationGradient } = props;
        const ref = useRef<HTMLDivElement>(null);
        return (
            <div ref={ref} style={columnStyle}>
                <ResidueBox
                    residue={cell ? cell.residue : null}
                    index={index}
                    hideResCode={sequence.hideResCode}
                    solid={sequence.blockAlternateColour}
                />
                {cell && (
                    <ValidationTracks
                        sequence={sequence}
                        residue={cell.residue}
                        index={index}
                        validationTracks={validationTracks}
                        gradient={validationGradient}
                        popoverRef={ref}
                    />
                )}
            </div>
        );
    }
);
ResidueColumn.displayName = "ResidueColumn";

/**
 * One sequence of the viewer: its name, and a box for each column of the layout. Rendered again only when the
 * layout changes: the row is given no selection, hover, colour, size or mouse handler (see MoorhenSequenceViewer).
 */
export const SequenceRow = memo(
    (props: {
        row: LayoutRow;
        /** The row's place among the rows shown, which the mouse handlers and the painter find it by */
        rowIndex: number;
        columns: LayoutColumn[];
        showValidationData?: boolean;
        validationTracks?: string[];
        validationGradient?: GradientPreset | GradientColourTable;
    }) => {
        const { row, rowIndex, columns, showValidationData = true, validationTracks = undefined, validationGradient } = props;
        const { sequence, cells } = row;

        const validationTracksLabels = showValidationData
            ? validationTracks?.map((value, index) => (
                  <MoorhenTooltip key={`validation-track-label-${index}`} tooltip={`${value}`}>
                      <div className={`moorhen__seqviewer__sticky-left-column-validation-track-label`}>{value}</div>
                  </MoorhenTooltip>
              ))
            : null;

        const residues = cells.map((cell, j) => {
            const column = columns[j];
            if (column.gapEnd !== undefined) {
                const gap = <GapBox key={j} from={column.resNum} to={column.gapEnd} />;
                return showValidationData ? (
                    <div key={j} style={columnStyle}>
                        {gap}
                    </div>
                ) : (
                    gap
                );
            }
            return showValidationData ? (
                <ResidueColumn
                    key={j}
                    sequence={sequence}
                    cell={cell}
                    index={j}
                    validationTracks={validationTracks}
                    validationGradient={validationGradient}
                />
            ) : (
                <ResidueBox
                    key={j}
                    residue={cell ? cell.residue : null}
                    index={j}
                    hideResCode={sequence.hideResCode}
                    solid={sequence.blockAlternateColour}
                />
            );
        });

        return (
            <MoorhenStack direction="row">
                <div className="moorhen__seqviewer__sticky-left-column">
                    <div className="moorhen__seqviewer__sticky-left-column-seqName">
                        {sequence.displayName ? sequence.displayName : `${sequence.chain}`}
                    </div>
                    {validationTracksLabels}
                </div>

                <div className="moorhen__seqviewer__left-column-spacer" />
                <div
                    className="moorhen__seqviewer__residues-container"
                    data-msv-row={rowIndex}
                    style={
                        {
                            display: "flex",
                            flexDirection: "row",
                            ...(sequence.colour ? { "--overlay-color": sequence.colour } : {}),
                        } as React.CSSProperties
                    }
                >
                    {residues}
                </div>
            </MoorhenStack>
        );
    }
);
SequenceRow.displayName = "SequenceRow";
