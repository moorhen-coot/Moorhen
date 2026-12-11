import { useSelector } from "react-redux";
import { useState } from "react";
import type { RootState } from "../../../store/MoorhenReduxStore";
import { getHexForCanvasColourName, hexToRGB } from "../../../utils/utils";
import { MoorhenButton, MoorhenColourPicker } from "../../inputs";
import { MoorhenStack } from "../../interface-base";
import { MoorhenPopoverButton } from "../../interface-base/Popovers/PopoverButton";
import { MoorhenTooltip } from "../../interface-base/Popovers/Tooltip";
import "../MoleculeCard/representation.css";
import "./object-list.css";

/**
 * A CSS colour (a name, #rgb, #rrggbb or #rrggbbaa) as 0-255 rgb, or null for one that is not a
 * single colour (a gradient, nothing set).
 */
export const cssColourToRgb = (colour: string | undefined): [number, number, number] | null => {
    if (!colour || colour === "gradient") return null;
    // Alpha says nothing about the hue, and would throw off the 6-digit parse.
    const opaque = colour.startsWith("#") && colour.length === 9 ? colour.substring(0, 7) : colour;
    const rgb = hexToRGB(getHexForCanvasColourName(opaque));
    return rgb.every(Number.isFinite) ? rgb : null;
};

export type ObjectChipProps = {
    /** The first line: what kind of object, in bold. */
    title: React.ReactNode;
    /** The second line: what tells it from the others of its kind. Also its tooltip. */
    info?: React.ReactNode;
    /** Tints the chip, as a representation's colour does. Grey without one. */
    colour?: [number, number, number] | null;
    /** A small picture before the text (an image overlay's own image). */
    thumbnail?: string;
    visible: boolean;
    /** Selected (by clicking the chip, or in the view), outlined. */
    selected?: boolean;
    /** Its editor is open, in the edit button's popover. */
    editing?: boolean;
    /** Owned by something else: offered no edit (deleting is still allowed). */
    locked?: boolean;
    /** A click on the chip itself (not its buttons): select it, or let it go. */
    onSelect?: () => void;
    onToggleVisible: () => void;
    /** Leave out for objects with no place in the scene (2D overlays). */
    onCentre?: () => void;
    onEdit: () => void;
    onDelete: () => void;
    testId?: string;
    /** Its editor, given while it is the one being edited: shown in the edit button's popover. */
    editor?: React.ReactNode;
    editorTitle?: React.ReactNode;
    onCloseEditor?: () => void;
};

/**
 * An editor in its popover, as a map representation chip's: the popover has a close button, and so
 * no click-away - it stays open while the object's handles are dragged in the view, or other chips
 * are selected. Long editors scroll inside, so the popover's own box (and its arrow) is left alone.
 */
const EditorContent = (props: { title?: React.ReactNode; children: React.ReactNode }) => (
    <MoorhenStack direction="vertical" gap="0.5rem" style={{ minWidth: "22rem", maxHeight: "80vh", overflowY: "auto" }}>
        {props.title && <b>{props.title}</b>}
        {props.children}
    </MoorhenStack>
);

/**
 * One object in a side panel's list: tinted by its colour, with its kind and a line of detail,
 * and the same eye / edit / delete buttons as a representation chip, plus centre-on for those in
 * the scene. Clicking the chip itself selects it; only the edit button opens its editor.
 */
export const ObjectChip = (props: ObjectChipProps) => {
    const isDark = useSelector((state: RootState) => state.sceneSettings.isDark);
    const [r, g, b] = props.colour ?? [214, 214, 214];
    const style: React.CSSProperties = {
        backgroundColor: `rgba(${r}, ${g}, ${b}, ${props.visible ? 0.5 : 0.1})`,
        borderColor: `rgb(${r}, ${g}, ${b})`,
        color: isDark ? "white" : undefined,
    };
    const stop = (action: () => void) => (evt: React.MouseEvent) => {
        evt.stopPropagation();
        action();
    };

    return (
        <div
            className={`moorhen__representation-chip moorhen__object-chip${props.selected ? " moorhen__object-chip-selected" : ""}`}
            style={style}
            data-testid={props.testId}
            onClick={evt => {
                // Not a click on the chip: one on its buttons, or inside an editor popover (React
                // carries those out of the portal, though the DOM has them elsewhere).
                const target = evt.target as HTMLElement;
                if (!evt.currentTarget.contains(target) || target.closest(".moorhen__object-chip-buttons")) return;
                props.onSelect?.();
            }}
        >
            <MoorhenStack direction="row" align="center" gap="0.2rem">
                {props.thumbnail && <img className="moorhen__object-chip-thumbnail" src={props.thumbnail} alt="" />}
                <div className="moorhen__object-chip-text">
                    <b>{props.title}</b>
                    {props.info !== undefined && (
                        <MoorhenTooltip tooltip={<>{props.info}</>}>
                            <div className="moorhen__object-chip-info">{props.info}</div>
                        </MoorhenTooltip>
                    )}
                </div>
                <MoorhenStack direction="row" align="center" gap="0.1rem" flex={0} className="moorhen__object-chip-buttons">
                    <MoorhenButton
                        type="icon-only"
                        size="accordion"
                        icon={props.visible ? "MatSymVisibility" : "MatSymVisibilityOff"}
                        tooltip={props.visible ? "Hide" : "Show"}
                        ariaLabel={props.visible ? "Hide" : "Show"}
                        onClick={stop(props.onToggleVisible)}
                    />
                    {props.onCentre && (
                        <MoorhenButton
                            type="icon-only"
                            size="accordion"
                            icon="MatSymMyLocation"
                            tooltip="Centre the view on it"
                            ariaLabel="Centre the view on it"
                            onClick={stop(props.onCentre)}
                        />
                    )}
                    {props.locked ? (
                        <MoorhenButton
                            type="icon-only"
                            size="accordion"
                            icon="MatSymLockClose"
                            disabled
                            tooltip="Drawn by something else, which keeps it up to date: not editable here"
                            ariaLabel="Edit"
                        />
                    ) : (
                        <MoorhenPopoverButton
                            icon="MatSymEdit"
                            size="accordion"
                            tooltip="Edit"
                            ariaLabel="Edit"
                            popoverPlacement="left"
                            closeButton
                            isShown={!!props.editing && !!props.editor}
                            setIsShown={shown => (shown ? props.onEdit() : props.onCloseEditor?.())}
                        >
                            <EditorContent title={props.editorTitle}>{props.editor}</EditorContent>
                        </MoorhenPopoverButton>
                    )}
                    <MoorhenButton
                        type="icon-only"
                        size="accordion"
                        icon="MatSymDelete"
                        // A locked one too: its owner redraws what it owns (see ThreeDObjectBase.locked).
                        tooltip="Delete"
                        ariaLabel="Delete"
                        onClick={stop(props.onDelete)}
                    />
                </MoorhenStack>
            </MoorhenStack>
        </div>
    );
};

/**
 * A side panel's object list, laid out as a card's representations: "+" on top, its popover the
 * editor for a new object, and the chips in a card, each with its own editor in its edit popover.
 */
export const ObjectListLayout = (props: {
    newTooltip: string;
    onNew: () => void;
    /** The new object's editor, while one is being made. */
    newEditor: React.ReactNode | null;
    newEditorTitle?: React.ReactNode;
    onCloseEditor: () => void;
    /** Beside "+": controls acting on the selected objects. */
    toolbar?: React.ReactNode;
    /** Under the buttons: settings for what is made from the view (how atom labels are named). */
    controls?: React.ReactNode;
    /** A small note under the buttons (other ways to make one). */
    hint?: React.ReactNode;
    emptyText: string;
    /** A line above the chips (what the picked ones measure, how to pick). */
    summary?: React.ReactNode;
    chips: React.ReactNode[];
}) => (
    <MoorhenStack direction="vertical" gap="0.5rem">
        <MoorhenStack direction="row" justify="center" align="center" gap="0.5rem">
            <MoorhenPopoverButton
                type="default"
                icon="MatSymAdd"
                tooltip={props.newTooltip}
                ariaLabel={props.newTooltip}
                style={{ width: "5rem" }}
                popoverPlacement="bottom"
                closeButton
                isShown={!!props.newEditor}
                setIsShown={shown => (shown ? props.onNew() : props.onCloseEditor())}
            >
                <EditorContent title={props.newEditorTitle}>{props.newEditor}</EditorContent>
            </MoorhenPopoverButton>
            {props.toolbar}
        </MoorhenStack>
        {props.controls}
        {props.hint && <div className="moorhen__object-list-hint">{props.hint}</div>}
        <MoorhenStack direction="vertical" card>
            {props.summary && <div className="moorhen__object-list-summary">{props.summary}</div>}
            <div className="moorhen__molecule_card_representation-chip-container">
                {props.chips.length > 0 ? props.chips : <span className="moorhen__object-list-empty">{props.emptyText}</span>}
            </div>
        </MoorhenStack>
    </MoorhenStack>
);

/** In a list's summary line: let the selection go. */
export const ClearSelectionButton = (props: { onClear: () => void }) => (
    <MoorhenButton
        type="icon-only"
        size="accordion"
        icon="MatSymClose"
        tooltip="Clear the selection"
        ariaLabel="Clear the selection"
        onClick={props.onClear}
    />
);

/**
 * Beside "+": the colour of the selected objects, all of them at once. Shows the first one's
 * colour; faded and inert while nothing is selected.
 */
export const SelectedColourPicker = (props: {
    /** 0-255, of the first selected; null while nothing is selected. */
    colour: [number, number, number] | null;
    setColour: (rgb: [number, number, number]) => void;
    noun: string;
}) => (
    <MoorhenColourPicker
        colour={props.colour ?? [128, 128, 128]}
        setColour={colour => props.setColour([colour[0], colour[1], colour[2]])}
        position="bottom"
        tooltip={props.colour ? `Colour of the selected ${props.noun}` : `Select ${props.noun} to colour them`}
        ariaLabel={`Colour of the selected ${props.noun}`}
        style={props.colour ? undefined : { opacity: 0.4, pointerEvents: "none" }}
    />
);

/**
 * Beside "+": delete every object in the list - or, given `selected`, the selected ones - once
 * confirmed in its popover: there is no undo. Inert while there is nothing to delete.
 */
export const DeleteAllButton = (props: {
    /** How many it would delete. */
    count: number;
    onDeleteAll: () => void;
    noun: string;
    /** It deletes the selected ones, not all. */
    selected?: boolean;
    /** Said under the question: what is spared. */
    note?: string;
}) => {
    const [shown, setShown] = useState(false);
    const what = props.selected ? `the selected ${props.noun}` : `all ${props.noun}`;
    return (
        <MoorhenPopoverButton
            icon="MatSymDelete"
            tooltip={`Delete ${what}`}
            ariaLabel={`Delete ${what}`}
            popoverPlacement="bottom"
            disabled={props.count === 0}
            isShown={shown && props.count > 0}
            setIsShown={setShown}
        >
            <MoorhenStack direction="vertical" gap="0.5rem" align="center">
                <span>
                    {props.selected ? `Delete the ${props.count} selected ${props.noun}?` : `Delete all ${props.count} ${props.noun}?`}
                </span>
                {props.note && <span className="moorhen__object-list-hint">{props.note}</span>}
                <MoorhenButton
                    type="default"
                    label={props.selected ? "Delete" : "Delete all"}
                    onClick={() => {
                        props.onDeleteAll();
                        setShown(false);
                    }}
                />
            </MoorhenStack>
        </MoorhenPopoverButton>
    );
};
