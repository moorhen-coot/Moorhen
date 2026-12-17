import { memo, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { clickedResidueType } from "../card/MoleculeCard/MoleculeCard";
import { MoorhenButton } from "../inputs";
import type { GradientColourTable, GradientPreset } from "../inputs/MoorhenGradientPicker/gradientPresets";
import { CustomHorizontalScrollbar } from "./CustomHorizontalScrollbar";
import type {
    HoveredResidue,
    HoveredResidueSubscription,
    ResidueColoursSubscription,
    ResiduesSelection,
    SeqElement,
    SeqViewerSelection,
} from "./MoorhenSeqViewTypes";
import "./MoorhenSequenceViewer.css";
import { SequenceRow } from "./SequenceRow";
import { DEFAULT_COLLAPSE_GAPS_OVER, type LayoutCell, type LayoutRow, type SeqViewerLayout, buildLayout } from "./layout";
import { SeqViewerPainter } from "./painter";
import { compareResidueIds } from "./residues";
import { compileSelection, rangeSelection, withAddedRange } from "./selection";

type MoorhenSequenceViewerPropsType = {
    sequences: SeqElement | SeqElement[];
    clickedResidue?: clickedResidueType;
    /** A short click on a residue. `insCode` is the residue's insertion code ("": none), `resCID` its CID. */
    onResidueClick?: (modelIndex: number, molName: string, chain: string, seqNum: number, insCode?: string, resCID?: string) => void;
    /**
     * The residues shown selected: a range of a chain, CIDs (one, several joined by "||", or a list), or a list
     * of those. Without setSelectedResidues it is only the selection the viewer starts with.
     */
    selectedResidues?: SeqViewerSelection | null;
    /**
     * The range of residues the user selects in the viewer: its ends in order, in one chain. `add`: it was made
     * with Control (or Command) held, to be added to the selection as a piece of its own, not to replace it.
     */
    setSelectedResidues?: (selection: ResiduesSelection, add?: boolean) => void;
    onHoverResidue?: (molName: string, chain: string, resNum: number, resCode: string, resCID: string) => void;
    /** The residue to highlight as hovered. Prefer subscribeToHoveredResidue: a change of this prop re-renders the viewer. */
    hoveredResidue?: HoveredResidue;
    /** Highlights the hovered residue it reports, outside React (no re-render at mouse rate) */
    subscribeToHoveredResidue?: HoveredResidueSubscription;
    /**
     * Colours the residues it reports colours for, outside React (no re-render when the colours change). The
     * colours a sequence or a residue is given (SeqElement.colour, Residue.colour) show where it reports none.
     */
    subscribeToResidueColours?: ResidueColoursSubscription;
    maxDisplayHeight?: number;
    nameColumnWidth?: number;
    columnWidth?: number;
    selectIsActive?: boolean;
    reOrder?: boolean;
    fontSize?: number;
    showTitleBar?: boolean;
    className?: string;
    displayHeight?: number;
    forceRedrawScrollBarKey?: string | number;
    style?: React.CSSProperties;
    showValidationData?: boolean;
    validationTracks?: string[];
    /** The colour gradient of the validation tracks, as a preset name or as colour stops (0 is the good end) */
    validationGradient?: GradientPreset | GradientColourTable;
    /**
     * A run of more residue numbers than this that none of the sequences shown has a residue for takes a single
     * column, not one each. Default 30; Infinity: never.
     */
    collapseGapsOver?: number;
};

type ResidueEnd = { molNo: number; chain: string; resNum: number; insCode: string };

const nameSpacerStyle: React.CSSProperties = { minWidth: "var(--msv-name-width)", maxWidth: "var(--msv-name-width)" };

/**
 * Sequences, one per row, lined up by residue number.
 *
 * What is expensive here is the number of residue boxes, so they are rendered as seldom as possible:
 *
 * - React renders the rows from the layout (layout.ts), which changes only with the sequences shown. Rows and
 *   boxes are memoized on it, and are given nothing else that changes: no selection, no hover, no colour rule,
 *   no size (the sizes are CSS variables of the container) and no handler (the mouse is handled here, once).
 * - The selection, the hovered residue and the colours of the colour rules are put on the boxes by the painter
 *   (painter.ts), outside React.
 */
export const MoorhenSequenceViewer = memo((props: MoorhenSequenceViewerPropsType) => {
    const {
        nameColumnWidth = 2,
        columnWidth = 1,
        reOrder = true,
        fontSize = columnWidth,
        showTitleBar = true,
        className,
        onHoverResidue,
        onResidueClick,
        showValidationData = false,
        validationGradient,
        collapseGapsOver = DEFAULT_COLLAPSE_GAPS_OVER,
        subscribeToHoveredResidue,
        subscribeToResidueColours,
        hoveredResidue: hoveredResidueProp,
    } = props;

    const inputArray = useMemo(() => (Array.isArray(props.sequences) ? props.sequences : [props.sequences]), [props.sequences]);
    const noSequence: boolean = inputArray.length === 0;
    const invalidSequences: boolean = inputArray.some(seqObj => !seqObj || !seqObj.residues || seqObj.residues.length === 0);
    const validationTracks = useMemo(() => {
        if (!props.validationTracks) {
            return null;
        }
        return props.validationTracks.map((track, index) => (track === "" ? `empty track ${index + 1}` : track));
    }, [props.validationTracks]);

    const orderedSequences = useMemo(() => {
        if (noSequence || invalidSequences) return [];
        if (!reOrder) return inputArray;
        return inputArray.slice().sort((a, b) => {
            const chainA = a.chain.toUpperCase();
            const chainB = b.chain.toUpperCase();
            if (chainA < chainB) return -1;
            if (chainA > chainB) return 1;
            return 0;
        });
    }, [inputArray, reOrder, noSequence, invalidSequences]);

    /** The rows shown: `displayHeight` of the sequences, from the one the up and down buttons have scrolled to */
    const seqLength = orderedSequences.length;
    const displayHeight = props.displayHeight
        ? props.displayHeight
        : props.maxDisplayHeight < seqLength
          ? props.maxDisplayHeight
          : seqLength;
    const [scrolledTo, setScrolledTo] = useState<number>(0);
    const lastStart = Math.max(seqLength - displayHeight, 0);
    const firstRow = Math.min(scrolledTo, lastStart);

    const layout: SeqViewerLayout | null = useMemo(() => {
        if (orderedSequences.length === 0) return null;
        return buildLayout(orderedSequences.slice(firstRow, firstRow + displayHeight), collapseGapsOver);
    }, [orderedSequences, firstRow, displayHeight, collapseGapsOver]);

    const [ownSelection, setOwnSelection] = useState<SeqViewerSelection | null>(props.selectedResidues ?? null);
    const { setSelectedResidues } = props;
    const selection = setSelectedResidues ? props.selectedResidues : ownSelection;
    const compiledSelection = useMemo(() => compileSelection(selection), [selection]);

    /** What the mouse handlers read: they are made once, and must see the layout, selection and callbacks of now */
    const latestRef = useRef({ layout, selection, compiledSelection, onHoverResidue, onResidueClick, setSelectedResidues, lastStart });
    useLayoutEffect(() => {
        latestRef.current = { layout, selection, compiledSelection, onHoverResidue, onResidueClick, setSelectedResidues, lastStart };
    });

    const containerRef = useRef<HTMLDivElement>(null);
    const hoveredInfoRef = useRef<HTMLDivElement>(null);
    const mouseIsHoveringRef = useRef<boolean>(false);
    const isScrollingRef = useRef<boolean>(false);
    const setIsScrolling = useCallback((isScrolling: boolean) => {
        isScrollingRef.current = isScrolling;
    }, []);

    /**
     * The selection, the hovered residue and the colours of the colour rules are shown outside React, by the
     * painter: nothing renders when they change. It reads the residue boxes after each render that may have
     * changed them, and is told of the changes as they come.
     */
    const [painter] = useState(() => new SeqViewerPainter());

    useLayoutEffect(() => {
        painter.index(containerRef.current, layout);
        return () => painter.index(null, null);
    }, [painter, layout, showValidationData, validationTracks, validationGradient]);

    useLayoutEffect(() => {
        painter.setSelection(compiledSelection);
    }, [painter, compiledSelection]);

    // In a layout effect: the colours it has at once are on the boxes before the browser first paints them
    useLayoutEffect(() => {
        if (!subscribeToResidueColours) {
            painter.setColours(null);
            return;
        }
        return subscribeToResidueColours(colours => painter.setColours(colours));
    }, [painter, subscribeToResidueColours]);

    useEffect(() => {
        if (!subscribeToHoveredResidue) return;
        return subscribeToHoveredResidue(residue => painter.setHovered(residue));
    }, [painter, subscribeToHoveredResidue]);

    useEffect(() => {
        if (subscribeToHoveredResidue) return;
        painter.setHovered(hoveredResidueProp ?? null);
    }, [painter, hoveredResidueProp, subscribeToHoveredResidue]);

    /**
     * Selecting with the mouse. A short click on a residue only centres on it (onResidueClick); a long one
     * selects it; pressing on a residue and releasing on another of the same chain selects the range between
     * them, shown as it is dragged; a shift-click extends the selection to the residue, or starts one there.
     *
     * With Control (or Command, a Control-click being a right click on a Mac) held when the button goes down,
     * what is selected is added to the selection as a piece of its own, leaving out what is in between: a click,
     * short or long, adds the residue, a drag the range. The selection there is stays shown as it is dragged.
     *
     * One handler of each kind, on the container, for all the residue boxes: a box says which column it is
     * (data-col) and its row which row (data-msv-row), and the layout says what residue that is.
     */
    const glideStartRef = useRef<ResidueEnd | null>(null);
    /** The selection being made is added to the one there is */
    const glideAddsRef = useRef<boolean>(false);
    const isGlidingRef = useRef<boolean>(false);
    const clickTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
    const lastOverRef = useRef<Element | null>(null);

    const clearClickTimer = useCallback(() => {
        if (clickTimer.current) {
            clearTimeout(clickTimer.current);
            clickTimer.current = null;
        }
    }, []);

    const showGlide = useCallback(
        (end: ResidueEnd) => {
            const start = glideStartRef.current;
            if (!start) return;
            isGlidingRef.current = true;
            containerRef.current?.setAttribute("data-gliding", "");
            const sameChain = start.molNo === end.molNo && start.chain === end.chain;
            const range = rangeSelection(start.molNo, start.chain, start, sameChain ? end : start);
            painter.setPreview(compileSelection(glideAddsRef.current ? withAddedRange(latestRef.current.selection, range) : range));
        },
        [painter]
    );

    const endGlide = useCallback(() => {
        clearClickTimer();
        glideStartRef.current = null;
        glideAddsRef.current = false;
        isGlidingRef.current = false;
        containerRef.current?.removeAttribute("data-gliding");
        painter.setPreview(null);
    }, [painter, clearClickTimer]);

    // A button released outside the viewer ends the selection being made, selecting nothing
    useEffect(() => {
        const onMouseUp = () => {
            if (glideStartRef.current) endGlide();
        };
        window.addEventListener("mouseup", onMouseUp);
        return () => {
            window.removeEventListener("mouseup", onMouseUp);
            clearClickTimer();
        };
    }, [endGlide, clearClickTimer]);

    const select = useCallback((newSelection: ResiduesSelection, add: boolean = false) => {
        const { setSelectedResidues } = latestRef.current;
        if (setSelectedResidues) setSelectedResidues(newSelection, add);
        else setOwnSelection(current => (add ? withAddedRange(current, newSelection) : newSelection));
    }, []);

    /** The residue under the mouse: of a residue box, or (`boxOnly` false) of anything that stands for a residue */
    const residueAt = useCallback(
        (evt: React.MouseEvent, boxOnly: boolean): { element: Element; row: LayoutRow; cell: LayoutCell; end: ResidueEnd } | null => {
            const target = evt.target as Element | null;
            const element = target?.closest?.(boxOnly ? ".moorhen__seqviewer__residue-box[data-col]" : "[data-col]") as HTMLElement | null;
            const rowElement = element?.closest("[data-msv-row]") as HTMLElement | null;
            if (!element || !rowElement) return null;
            const row = latestRef.current.layout?.rows[Number(rowElement.dataset.msvRow)];
            const cell = row?.cells[Number(element.dataset.col)];
            if (!row || !cell) return null;
            const { molNo, chain } = row.sequence;
            return { element, row, cell, end: { molNo, chain, resNum: cell.residue.resNum, insCode: cell.residue.insCode ?? "" } };
        },
        []
    );

    const handleMouseOver = useCallback(
        (evt: React.MouseEvent<HTMLDivElement>) => {
            const hit = residueAt(evt, true);
            if (!hit) {
                lastOverRef.current = null;
                return;
            }
            // Within a box, the mouse is over the same residue
            if (hit.element === lastOverRef.current) return;
            lastOverRef.current = hit.element;
            const { sequence } = hit.row;
            const { residue } = hit.cell;

            const { onHoverResidue } = latestRef.current;
            if (onHoverResidue && mouseIsHoveringRef.current && !isScrollingRef.current) {
                onHoverResidue(sequence.molName, sequence.chain, residue.resNum, residue.resCode, residue.resCID);
            }
            // The title bar is written directly: a state would re-render the viewer at mouse rate
            if (hoveredInfoRef.current) {
                const name = residue.resName ? ` (${residue.resName})` : "";
                hoveredInfoRef.current.textContent = `Chain: ${sequence.chain} Res: ${residue.resNum}${residue.insCode ?? ""} ${residue.resCode}${name}`;
            }
            if (glideStartRef.current) {
                if (evt.buttons === 0) endGlide();
                else showGlide(hit.end);
            }
        },
        [residueAt, showGlide, endGlide]
    );

    const handleMouseDown = useCallback(
        (evt: React.MouseEvent<HTMLDivElement>) => {
            const hit = residueAt(evt, true);
            if (!hit || evt.shiftKey || evt.button !== 0) return;
            const start = hit.end;
            glideStartRef.current = start;
            glideAddsRef.current = evt.ctrlKey || evt.metaKey;
            clearClickTimer();
            if (glideAddsRef.current) {
                // Adding selects on any click, so the residue shows as selected at once
                showGlide(start);
                return;
            }
            // Long press: once the timer fires, the mouse up will select (single residue or range)
            clickTimer.current = setTimeout(() => {
                clickTimer.current = null;
                if (glideStartRef.current === start && !isGlidingRef.current) showGlide(start);
            }, 300);
        },
        [residueAt, showGlide, clearClickTimer]
    );

    const handleMouseUp = useCallback(
        (evt: React.MouseEvent<HTMLDivElement>) => {
            if (evt.button !== 0) return;
            const hit = residueAt(evt, false);
            const start = glideStartRef.current;
            const isShortClick = clickTimer.current !== null;
            const adds = glideAddsRef.current;
            endGlide();
            if (!hit) return;
            const { end } = hit;

            if (evt.shiftKey) {
                // Extend the selection to this residue, if it is one range of this chain; else start one here
                const current = latestRef.current.compiledSelection?.range ?? null;
                if (!current || current.molNo !== end.molNo || current.chain !== end.chain) {
                    select(rangeSelection(end.molNo, end.chain, end, end));
                    return;
                }
                const [loIns, hiIns] = current.insCodes ?? ["", ""];
                const lo = { resNum: current.range[0], insCode: loIns };
                const hi = { resNum: current.range[1], insCode: hiIns };
                if (compareResidueIds(end.resNum, end.insCode, lo.resNum, lo.insCode) < 0) {
                    select(rangeSelection(end.molNo, end.chain, end, hi));
                } else if (compareResidueIds(end.resNum, end.insCode, hi.resNum, hi.insCode) > 0) {
                    select(rangeSelection(end.molNo, end.chain, lo, end));
                }
                return;
            }

            const isDrag =
                start &&
                (start.molNo !== end.molNo || start.chain !== end.chain || start.resNum !== end.resNum || start.insCode !== end.insCode);
            if (start && (isDrag || !isShortClick || adds)) {
                // Long click (selects the residue), click-and-drag (selects the range) or any click that adds, within a chain
                if (start.molNo === end.molNo && start.chain === end.chain) {
                    select(rangeSelection(end.molNo, end.chain, start, end), adds);
                }
            } else {
                // Short click on a single residue: center on it only, no selection
                const { sequence } = hit.row;
                latestRef.current.onResidueClick?.(0, sequence.molName, sequence.chain, end.resNum, end.insCode, hit.cell.residue.resCID);
            }
        },
        [residueAt, endGlide, select]
    );

    /** this part is the scroll down functionality */
    const holdInterval = useRef<ReturnType<typeof setInterval> | null>(null);
    const timeoutScroll = useRef<ReturnType<typeof setTimeout> | null>(null);

    const scroll = (val: number) => {
        const { lastStart } = latestRef.current;
        setScrolledTo(prev => Math.min(Math.max(Math.min(prev, lastStart) + val, 0), lastStart));
    };

    const startScrollUp = (val: number) => {
        scroll(val);

        timeoutScroll.current = setTimeout(() => {
            holdInterval.current = setInterval(() => {
                scroll(val);
            }, 200);
        }, 500);
    };

    const stopScroll = () => {
        clearTimeout(timeoutScroll.current);
        clearInterval(holdInterval.current);
        holdInterval.current = null;
        timeoutScroll.current = null;
    };

    useEffect(() => stopScroll, []);

    const tickMarks = useMemo(() => {
        if (!layout) return null;
        return layout.ticks.map((tick, index) => {
            const width = `calc(var(--column-width) * ${tick.span})`;
            return (
                <div key={index} className={`moorhen__seqviewer__tick-mark`} style={{ maxWidth: width, minWidth: width }}>
                    {tick.label}
                </div>
            );
        });
    }, [layout]);

    const listOfSeqs: React.JSX.Element[] = useMemo(() => {
        if (!layout) return null;
        return layout.rows.map((row, index) => {
            const seqObj = row.sequence;
            return (
                <SequenceRow
                    // By the row's place among all the sequences, so that scrolling the rows moves them, not remounts them
                    key={`${seqObj.molNo}-${seqObj.chain}-${seqObj.key ? seqObj.key : firstRow + index}`}
                    row={row}
                    rowIndex={index}
                    columns={layout.columns}
                    showValidationData={showValidationData}
                    validationTracks={validationTracks}
                    validationGradient={validationGradient}
                />
            );
        });
    }, [layout, firstRow, showValidationData, validationTracks, validationGradient]);

    const leftButtonsBar =
        seqLength > displayHeight ? (
            <div className="moorhen__seqviewer-updown-buttons-bar">
                <MoorhenButton
                    type="icon-only"
                    icon="MatSymArrowUpward"
                    onMouseDown={() => startScrollUp(-1)}
                    onMouseUp={stopScroll}
                    onMouseLeave={stopScroll}
                />
                <MoorhenButton
                    type="icon-only"
                    icon="MatSymArrowDownward"
                    onMouseDown={() => startScrollUp(+1)}
                    onMouseUp={stopScroll}
                    onMouseLeave={stopScroll}
                />
            </div>
        ) : null;

    // The scrollbar measures what it scrolls again when the rows or the columns change
    const scrollbarKey = `${props.forceRedrawScrollBarKey ?? ""}-${layout?.rows.length}-${layout?.columns.length}-${showValidationData}`;

    const containerStyle = useMemo(
        () =>
            ({
                "--column-width": `${columnWidth}rem`,
                "--msv-font-size": `${fontSize}rem`,
                "--msv-name-width": `${nameColumnWidth}rem`,
            }) as React.CSSProperties,
        [columnWidth, fontSize, nameColumnWidth]
    );

    if (noSequence) {
        return <div className="moorhen__seqviewer-container moorhen__seqviewer-no-sequence">No sequences available</div>;
    }

    if (invalidSequences) {
        return <div>Some sequences are empty or invalid</div>;
    }

    return (
        <>
            <div
                ref={containerRef}
                className={`moorhen__seqviewer-container ${className ?? ""}`}
                style={containerStyle}
                /** Detect mouse on the seq viewer to switch to css hover of the residues box => better (feeling of) performance*/
                onMouseEnter={() => {
                    mouseIsHoveringRef.current = true;
                }}
                onMouseLeave={() => {
                    mouseIsHoveringRef.current = false;
                    lastOverRef.current = null;
                }}
                onMouseOver={handleMouseOver}
                onMouseDown={handleMouseDown}
                onMouseUp={handleMouseUp}
            >
                <div>
                    {showTitleBar && (
                        <div className="moorhen__seqviewer__hovered-residue-info">
                            <div ref={hoveredInfoRef}>Chain: - Res: -</div>
                        </div>
                    )}
                </div>
                <div style={{ display: "flex", flexDirection: "row" }}>
                    {leftButtonsBar}
                    <CustomHorizontalScrollbar onDraggingChange={setIsScrolling} forceRedrawScrollBarKey={scrollbarKey}>
                        <div className="moorhen__seqviewer__sticky-tick-marks">
                            <div style={nameSpacerStyle}></div>
                            {tickMarks}
                        </div>
                        {listOfSeqs}
                    </CustomHorizontalScrollbar>
                </div>
            </div>
        </>
    );
});
MoorhenSequenceViewer.displayName = "MoorhenSequenceViewer";
