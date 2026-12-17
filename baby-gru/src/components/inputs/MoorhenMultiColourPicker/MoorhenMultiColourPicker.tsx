import { useMemo, useRef, useState } from "react";
import { type ColourPreset, colourPalettePresets } from "../../../utils/colourPalettes";
import { hexToRGB, rgbToHex } from "../../../utils/utils";
import { MoorhenStack } from "../../interface-base";
import { MoorhenPopover } from "../../interface-base/Popovers/Popover";
import { MoorhenTooltip } from "../../interface-base/Popovers/Tooltip";
import { MoorhenColourPicker } from "../MoorhenColourPicker/MoorhenColourPicker";

/** A strip of colours, one bar each, in their order. */
export const MoorhenColourStrip = (props: { colours: readonly string[]; width?: number; height?: number }) => {
    const { colours, width = 40, height = 14 } = props;
    return (
        <span
            aria-hidden
            style={{
                display: "inline-flex",
                width,
                height,
                flex: "none",
                borderRadius: "3px",
                overflow: "hidden",
                border: "1px solid var(--moorhen-border)",
            }}
        >
            {colours.map((colour, index) => (
                <span key={index} style={{ flex: 1, backgroundColor: colour }} />
            ))}
        </span>
    );
};

export type MoorhenMultiColourPickerProps = {
    /**
     * The colours, "#rrggbb" each: as many as there are to choose. Their number is the number of places the picker
     * shows (and of colours each preset gives).
     */
    colours: readonly string[];
    /** Given every change as it is made (a drag in the picker gives many), all the colours each time. */
    onChange: (colours: string[]) => void;
    /** A name for each colour, shown under its swatch ("1", "2"... without) */
    labels?: readonly string[];
    /**
     * A fuller name for each colour, where its label is short for something ("A+5" for six chains): what the
     * swatch is called to a screen reader, and shows when the pointer rests on it. Without: the label.
     */
    names?: readonly string[];
    /**
     * The presets offered. Without: every palette of colourPalettes.ts, as many colours of each as there are
     * places (`colourPalettePresets`). A preset with fewer colours than there are places leaves the rest as they are.
     */
    presets?: readonly ColourPreset[];
    /**
     * Controls of the caller's own, shown above the colours: for what decides which colours there are to choose
     * (how the chains of a molecule share them, say). The picker follows the `colours` it is then given.
     */
    controls?: React.ReactNode;
};

/** How many colours a row of the picker holds: more wrap to further rows. */
const COLOURS_IN_A_ROW = 7;

const sameColours = (a: readonly string[], b: readonly string[]) =>
    a.length === b.length && a.every((colour, index) => colour.toLowerCase() === b[index].toLowerCase());

/**
 * Several colours chosen together: a swatch for each (click one, and the picker below changes it) and presets
 * that set them all at once. For as many colours as it is given: seven to a row, and past four rows they scroll.
 */
export const MoorhenMultiColourPicker = (props: MoorhenMultiColourPickerProps) => {
    const { colours, onChange, labels, names, controls } = props;
    const count = colours.length;
    const [chosen, setChosen] = useState<number>(0);
    const selected = Math.min(chosen, count - 1);
    const presets = useMemo(() => props.presets ?? colourPalettePresets(count), [props.presets, count]);
    /** What a preset makes of the colours: its own, and the current ones where it has none. */
    const withPreset = (preset: ColourPreset) => colours.map((colour, index) => preset.colours[index] ?? colour);
    const credits = [...new Set(presets.map(preset => preset.credit).filter((credit): credit is string => !!credit))];

    if (count === 0) return null;
    return (
        <MoorhenStack direction="column" gap="0.5rem" style={{ padding: "0.5rem", minWidth: "17rem" }}>
            {controls}
            {/* Each colour: the one chosen is the one the picker below changes */}
            <div
                role="radiogroup"
                style={{
                    display: "grid",
                    gridTemplateColumns: `repeat(${Math.min(count, COLOURS_IN_A_ROW)}, 1fr)`,
                    gap: "0.25rem",
                    // Of the colours, not of the popover's own box: that would cut its arrow off
                    maxHeight: "13rem",
                    overflowY: "auto",
                }}
            >
                {colours.map((colour, index) => {
                    const label = labels?.[index];
                    const name = names?.[index] ?? label;
                    return (
                        <button
                            key={index}
                            type="button"
                            role="radio"
                            aria-checked={selected === index}
                            aria-label={name ? `${name} colour` : `Colour ${index + 1}`}
                            title={names?.[index]}
                            onClick={() => setChosen(index)}
                            style={{
                                display: "flex",
                                flexDirection: "column",
                                alignItems: "center",
                                gap: "0.2rem",
                                minWidth: 0,
                                padding: "0.25rem 0.1rem",
                                cursor: "pointer",
                                background: "none",
                                color: "inherit",
                                font: "inherit",
                                fontSize: "0.75rem",
                                whiteSpace: "nowrap",
                                borderRadius: "6px",
                                border: selected === index ? "2px solid var(--moorhen-accent)" : "2px solid transparent",
                            }}
                        >
                            <span
                                data-testid={`multi-colour-${index}`}
                                style={{
                                    width: "25px",
                                    height: "25px",
                                    borderRadius: "8px",
                                    border: "2px solid rgb(255, 255, 255)",
                                    boxShadow: "0 0 0 2px rgba(0, 0, 0, 0.2), inset 0 0 0 1px rgba(0, 0, 0, 0.15)",
                                    backgroundColor: colour,
                                }}
                            />
                            {label ?? index + 1}
                        </button>
                    );
                })}
            </div>
            {/* The picker is as wide as its colour square: in the middle */}
            <div style={{ width: "200px", alignSelf: "center" }}>
                <MoorhenColourPicker
                    asPopoverButton={false}
                    showColourSwatches={false}
                    colour={hexToRGB(colours[selected])}
                    setColour={c =>
                        onChange(
                            colours.map((colour, index) =>
                                index === selected ? rgbToHex(Math.round(c[0]), Math.round(c[1]), Math.round(c[2])) : colour
                            )
                        )
                    }
                />
            </div>
            {presets.length > 0 && (
                <MoorhenStack direction="column" gap="0.25rem">
                    <span style={{ fontSize: "0.8rem" }}>Presets</span>
                    <div style={{ display: "grid", gridTemplateColumns: "repeat(2, 1fr)", gap: "0.25rem" }}>
                        {presets.map(preset => {
                            const inUse = sameColours(withPreset(preset), colours);
                            return (
                                <button
                                    key={preset.name}
                                    type="button"
                                    aria-label={`${preset.name} colours`}
                                    aria-pressed={inUse}
                                    onClick={() => onChange(withPreset(preset))}
                                    style={{
                                        display: "flex",
                                        alignItems: "center",
                                        gap: "0.4rem",
                                        padding: "0.2rem 0.3rem",
                                        cursor: "pointer",
                                        background: "none",
                                        color: "inherit",
                                        font: "inherit",
                                        fontSize: "0.8rem",
                                        borderRadius: "6px",
                                        border: inUse ? "2px solid var(--moorhen-accent)" : "2px solid transparent",
                                    }}
                                >
                                    <MoorhenColourStrip colours={preset.colours.slice(0, count)} width={50} />
                                    {preset.name}
                                </button>
                            );
                        })}
                    </div>
                    {/* As wide as the presets, however long: a credit wraps and does not widen the picker */}
                    {credits.map(credit => (
                        <span key={credit} style={{ fontSize: "0.7rem", opacity: 0.7, width: 0, minWidth: "100%" }}>
                            {credit}
                        </span>
                    ))}
                </MoorhenStack>
            )}
        </MoorhenStack>
    );
};

/**
 * The multi-colour picker behind a button: the colours themselves, side by side in a swatch (as the single colour
 * picker's button is its colour), open the picker in a popover.
 */
export const MoorhenMultiColourPickerButton = (
    props: MoorhenMultiColourPickerProps & {
        /** The button's tooltip, and its accessible name */
        tooltip?: string;
        popoverPlacement?: "left" | "right" | "top" | "bottom";
        /** Of the button, in pixels (it is as high as the single colour picker's) */
        width?: number;
        style?: React.CSSProperties;
    }
) => {
    const { tooltip = "Colours", popoverPlacement = "top", width = 50, style, ...picker } = props;
    const [isShown, setIsShown] = useState<boolean>(false);
    const buttonRef = useRef<HTMLButtonElement>(null);
    const button = (
        <MoorhenTooltip tooltip={tooltip}>
            <button
                ref={buttonRef}
                type="button"
                aria-label={tooltip}
                aria-expanded={isShown}
                onClick={() => setIsShown(!isShown)}
                style={{
                    display: "flex",
                    width: `${width}px`,
                    minWidth: `${width}px`,
                    height: "25px",
                    flexShrink: 0,
                    padding: 0,
                    overflow: "hidden",
                    cursor: "pointer",
                    borderRadius: "8px",
                    border: "2px solid rgb(255, 255, 255)",
                    boxShadow: "0 0 0 2px rgba(0, 0, 0, 0.2), inset 0 0 0 1px rgba(0, 0, 0, 0.15)",
                    ...style,
                }}
            >
                {picker.colours.map((colour, index) => (
                    <span key={index} style={{ flex: 1, backgroundColor: colour }} />
                ))}
            </button>
        </MoorhenTooltip>
    );
    return (
        <MoorhenPopover link={button} linkRef={buttonRef} isShown={isShown} setIsShown={setIsShown} popoverPlacement={popoverPlacement}>
            <MoorhenMultiColourPicker {...picker} />
        </MoorhenPopover>
    );
};
