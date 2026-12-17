/**
 * What the sequence viewer shows on its residue boxes that is not the sequence itself - the colours from the
 * colour rules, the selection, the hovered residue - put on the boxes directly, outside React.
 *
 * These change often (the hover at mouse rate, the selection while a range is dragged, the colours while a colour
 * is picked) and each touches few boxes or only a CSS property of many, where a render would go through every
 * residue of every sequence shown. React renders the boxes when the sequences change, and nothing else; the
 * painter then reads them once (`index`) and from there on writes only what differs from what it last wrote:
 *
 * - the colour, as the CSS variable `--msv-rule-color`, which the box's background uses before its own colour;
 * - the selection, as the attribute `data-selected`;
 * - the hover, as the attribute `data-hovered`.
 *
 * Attributes and a variable of its own, not classes or React's style properties: React rewrites `className` and
 * the style properties it was given, and leaves alone what it does not manage.
 */
import type { HoveredResidue, ResidueColours } from "./MoorhenSeqViewTypes";
import type { SeqViewerLayout } from "./layout";
import { residueKey } from "./residues";
import type { CompiledSelection } from "./selection";

const COLOUR_PROPERTY = "--msv-rule-color";
const BOX_SELECTOR = ".moorhen__seqviewer__residue-box";

/** A residue box, with what was last written on it */
type Box = {
    element: HTMLElement;
    key: string;
    molNo: number;
    chain: string;
    resNum: number;
    insCode: string;
    resName: string;
    selected: boolean;
    hovered: boolean;
    colour: string | null;
};

export class SeqViewerPainter {
    private boxes: Box[] = [];
    private boxesByKey = new Map<string, Box[]>();
    private selection: CompiledSelection | null = null;
    private preview: CompiledSelection | null = null;
    private colours: ResidueColours | null = null;
    private hoveredKey: string | null = null;

    /**
     * Read the residue boxes as React has just rendered them for this layout, and bring them up to date. To call
     * after each render that may have changed them, before the browser paints.
     */
    index(container: HTMLElement | null, layout: SeqViewerLayout | null): void {
        this.boxes = [];
        this.boxesByKey = new Map();
        if (!container || !layout) return;
        container.querySelectorAll<HTMLElement>("[data-msv-row]").forEach(rowElement => {
            const row = layout.rows[Number(rowElement.dataset.msvRow)];
            rowElement.querySelectorAll<HTMLElement>(BOX_SELECTOR).forEach(element => {
                const column = element.dataset.col;
                const cell = row && column !== undefined ? row.cells[Number(column)] : null;
                if (!cell || cell.missing || cell.key === null) {
                    // A box React has reused for something that is not a residue may still be decorated as one
                    if (element.hasAttribute("data-selected")) element.removeAttribute("data-selected");
                    if (element.hasAttribute("data-hovered")) element.removeAttribute("data-hovered");
                    if (element.style.getPropertyValue(COLOUR_PROPERTY)) element.style.removeProperty(COLOUR_PROPERTY);
                    return;
                }
                const box: Box = {
                    element,
                    key: cell.key,
                    molNo: row.sequence.molNo,
                    chain: row.sequence.chain,
                    resNum: cell.residue.resNum,
                    insCode: cell.residue.insCode ?? "",
                    resName: cell.residue.resName ?? "",
                    selected: element.hasAttribute("data-selected"),
                    hovered: element.hasAttribute("data-hovered"),
                    colour: element.style.getPropertyValue(COLOUR_PROPERTY) || null,
                };
                this.boxes.push(box);
                const sameResidue = this.boxesByKey.get(box.key);
                if (sameResidue) sameResidue.push(box);
                else this.boxesByKey.set(box.key, [box]);
            });
        });
        this.paintSelection();
        this.paintColours();
        this.paintHovered(this.boxes);
    }

    /** The selection to show; null: none. */
    setSelection(selection: CompiledSelection | null): void {
        if (selection === this.selection) return;
        this.selection = selection;
        if (!this.preview) this.paintSelection();
    }

    /** A selection shown in place of the selection while it is being made (a range being dragged); null: no more. */
    setPreview(preview: CompiledSelection | null): void {
        if (preview === this.preview) return;
        this.preview = preview;
        this.paintSelection();
    }

    /** The residues' colours from the colour rules; null: none. */
    setColours(colours: ResidueColours | null): void {
        if (colours === this.colours) return;
        this.colours = colours;
        this.paintColours();
    }

    /** The hovered residue; null: none. */
    setHovered(residue: HoveredResidue | null): void {
        const key = residue ? residueKey(residue.molNo, residue.chain, residue.resNum, residue.insCode ?? "") : null;
        if (key === this.hoveredKey) return;
        const before = this.hoveredKey ? this.boxesByKey.get(this.hoveredKey) : undefined;
        this.hoveredKey = key;
        if (before) this.paintHovered(before);
        const now = key ? this.boxesByKey.get(key) : undefined;
        if (now) this.paintHovered(now);
    }

    private paintSelection(): void {
        const selection = this.preview ?? this.selection;
        for (const box of this.boxes) {
            const selected = !!selection && selection.matches(box.molNo, box.chain, box.resNum, box.insCode, box.resName);
            if (selected === box.selected) continue;
            box.element.toggleAttribute("data-selected", selected);
            box.selected = selected;
        }
    }

    private paintColours(): void {
        const colours = this.colours;
        for (const box of this.boxes) {
            const colour = colours?.get(box.key) ?? null;
            if (colour === box.colour) continue;
            if (colour) box.element.style.setProperty(COLOUR_PROPERTY, colour);
            else box.element.style.removeProperty(COLOUR_PROPERTY);
            box.colour = colour;
        }
    }

    private paintHovered(boxes: Box[]): void {
        for (const box of boxes) {
            const hovered = box.key === this.hoveredKey;
            if (hovered === box.hovered) continue;
            box.element.toggleAttribute("data-hovered", hovered);
            box.hovered = hovered;
        }
    }
}
