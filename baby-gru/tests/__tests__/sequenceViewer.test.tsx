/*
 * The sequence viewer rendered: residues with insertion codes get boxes of their own, a selection of several CIDs
 * is shown, the colours of the colour rules reach the boxes - and none of the selection, the hover or the colours
 * renders a residue box again, which is what makes the viewer fast on a long sequence (see painter.ts).
 */
import { act, fireEvent } from "@testing-library/react";
import { type ReactNode, useState } from "react";
import { MoorhenSequenceViewer } from "@/components/sequence-viewer";
import type {
    HoveredResidue,
    Residue,
    ResidueColours,
    ResiduesSelection,
    SeqElement,
    SeqViewerSelection,
} from "@/components/sequence-viewer/MoorhenSeqViewTypes";
import { residueKey } from "@/components/sequence-viewer/residues";
import { renderWithinInstance } from "./testUtils";

/** How many times a residue box has rendered */
const mockRenders = { boxes: 0 };

jest.mock("@/components/sequence-viewer/ResidueBox", () => {
    const React = jest.requireActual("react");
    const actual = jest.requireActual("@/components/sequence-viewer/ResidueBox");
    // The component inside the memo, called by a memo of our own that counts, memoized as it is
    const Box = actual.ResidueBox.type;
    const ResidueBox = React.memo((props: object) => {
        mockRenders.boxes++;
        return Box(props);
    }, actual.ResidueBox.compare);
    return { ...actual, ResidueBox };
});

const residues = (text: string): Residue[] =>
    text
        .split(/\s+/)
        .filter(Boolean)
        .map(token => {
            const [id, resName = "ALA"] = token.split(":");
            const [, num, insCode] = /^(-?\d+)([A-Za-z]?)$/.exec(id);
            return {
                resNum: parseInt(num),
                insCode,
                resName,
                resCode: resName[0],
                resCID: `//X/${num}${insCode ? "." + insCode : ""}(${resName})/`,
            };
        });

const sequence = (chain: string, text: string, extra: Partial<SeqElement> = {}): SeqElement => ({
    molName: "mol",
    molNo: 0,
    chain,
    residues: residues(text),
    ...extra,
});

const heavy = sequence("H", "98 99 100 100A 100B 101 102:MSE");
const light = sequence("L", "98 99 100 101 102");

/** The residue boxes of a row, by residue ("100A") */
const boxesOf = (container: HTMLElement, rowIndex: number, seq: SeqElement): Map<string, HTMLElement> => {
    const row = container.querySelector(`[data-msv-row="${rowIndex}"]`);
    const boxes = Array.from(row.querySelectorAll<HTMLElement>(".moorhen__seqviewer__residue-box[data-col]"));
    expect(boxes).toHaveLength(seq.residues.length);
    return new Map(boxes.map((box, i) => [`${seq.residues[i].resNum}${seq.residues[i].insCode}`, box]));
};

const selectedOf = (boxes: Map<string, HTMLElement>): string[] =>
    [...boxes].filter(([, box]) => box.hasAttribute("data-selected")).map(([id]) => id);

/** A subscription the test publishes to, as the viewer's subscribeTo... props take */
const publisher = <T,>(initial: T) => {
    let listener: ((value: T) => void) | null = null;
    const subscribe = (callback: (value: T) => void) => {
        listener = callback;
        callback(initial);
        return () => {
            listener = null;
        };
    };
    return { subscribe, publish: (value: T) => act(() => listener?.(value)), subscribed: () => listener !== null };
};

/**
 * A parent that renders the viewer from a value it holds, and the function that changes the value: the viewer
 * then renders again with other props, as it does in Moorhen, rather than being mounted anew.
 */
const host = <T,>(initial: T, view: (value: T) => ReactNode) => {
    let setValue: (value: T) => void;
    const Host = () => {
        const [value, set] = useState<T>(initial);
        setValue = set;
        return <>{view(value)}</>;
    };
    return { ...renderWithinInstance(<Host />), set: (value: T) => act(() => setValue(value)) };
};

describe("the sequence viewer", () => {
    beforeEach(() => {
        mockRenders.boxes = 0;
    });

    it("shows a residue with an insertion code in a box of its own", () => {
        const { container } = renderWithinInstance(<MoorhenSequenceViewer sequences={[heavy, light]} />);
        const heavyBoxes = boxesOf(container, 0, heavy);
        expect([...heavyBoxes.keys()]).toEqual(["98", "99", "100", "100A", "100B", "101", "102"]);
        // The light chain has no residue under the heavy chain's insertions, and is not missing any
        const lightRow = container.querySelector(`[data-msv-row="1"]`);
        expect(lightRow.querySelectorAll(".moorhen__seqviewer__residue-box.msv__empty")).toHaveLength(2);
        expect(lightRow.querySelectorAll(".moorhen__seqviewer__residue-box")).toHaveLength(7);

        fireEvent.mouseOver(heavyBoxes.get("100A"));
        expect(container.querySelector(".moorhen__seqviewer__hovered-residue-info").textContent).toBe("Chain: H Res: 100A A (ALA)");
    });

    it("shows a selection of several CIDs, in every chain it is in", () => {
        const selection: SeqViewerSelection = { molNo: 0, cid: ["//H/100-100.A", "//L/98-99||//H/(MSE)"] };
        const { container } = renderWithinInstance(
            <MoorhenSequenceViewer sequences={[heavy, light]} selectedResidues={selection} setSelectedResidues={() => {}} />
        );
        expect(selectedOf(boxesOf(container, 0, heavy))).toEqual(["100", "100A", "102"]);
        expect(selectedOf(boxesOf(container, 1, light))).toEqual(["98", "99"]);
    });

    it("changes the selection without rendering a residue box", () => {
        const setSelected = () => {};
        const sequences = [heavy, light];
        const { container, set } = host<SeqViewerSelection | null>({ molNo: 0, chain: "H", range: [99, 100] }, selection => (
            <MoorhenSequenceViewer sequences={sequences} selectedResidues={selection} setSelectedResidues={setSelected} />
        ));
        const boxes = boxesOf(container, 0, heavy);
        expect(selectedOf(boxes)).toEqual(["99", "100"]);
        const rendered = mockRenders.boxes;
        expect(rendered).toBe(heavy.residues.length + 7);

        set({ molNo: 0, cid: "//H/100.A-101" });
        expect(selectedOf(boxes)).toEqual(["100A", "100B", "101"]);
        set(null);
        expect(selectedOf(boxes)).toEqual([]);
        expect(mockRenders.boxes).toBe(rendered);
    });

    it("colours the residues from the subscription, without rendering a residue box", () => {
        const colours = publisher<ResidueColours | null>(new Map([[residueKey(0, "H", 100, "A"), "rgb(255, 128, 128)"]]));
        const { container, unmount } = renderWithinInstance(
            <MoorhenSequenceViewer sequences={[heavy, light]} subscribeToResidueColours={colours.subscribe} />
        );
        const boxes = boxesOf(container, 0, heavy);
        const colourOf = (id: string) => boxes.get(id).style.getPropertyValue("--msv-rule-color");
        // There at the first paint
        expect(colourOf("100A")).toBe("rgb(255, 128, 128)");
        expect(colourOf("100")).toBe("");
        const rendered = mockRenders.boxes;

        colours.publish(
            new Map([
                [residueKey(0, "H", 100, ""), "rgb(128, 255, 128)"],
                [residueKey(0, "H", 100, "A"), "rgb(128, 128, 255)"],
            ])
        );
        expect(colourOf("100")).toBe("rgb(128, 255, 128)");
        expect(colourOf("100A")).toBe("rgb(128, 128, 255)");
        colours.publish(null);
        expect(colourOf("100")).toBe("");
        expect(colourOf("100A")).toBe("");
        expect(mockRenders.boxes).toBe(rendered);

        unmount();
        expect(colours.subscribed()).toBe(false);
    });

    it("highlights the hovered residue from the subscription, insertion code and all", () => {
        const hovered = publisher<HoveredResidue | null>(null);
        const { container } = renderWithinInstance(
            <MoorhenSequenceViewer sequences={[heavy, light]} subscribeToHoveredResidue={hovered.subscribe} />
        );
        const boxes = boxesOf(container, 0, heavy);
        const hoveredBoxes = () => [...boxes].filter(([, box]) => box.hasAttribute("data-hovered")).map(([id]) => id);
        const rendered = mockRenders.boxes;

        hovered.publish({ molNo: 0, chain: "H", resNum: 100, insCode: "B" });
        expect(hoveredBoxes()).toEqual(["100B"]);
        hovered.publish({ molNo: 0, chain: "H", resNum: 100 });
        expect(hoveredBoxes()).toEqual(["100"]);
        hovered.publish(null);
        expect(hoveredBoxes()).toEqual([]);
        expect(mockRenders.boxes).toBe(rendered);
    });

    it("keeps the selection and the colours on the boxes of new sequences", () => {
        const colours = publisher<ResidueColours | null>(new Map([[residueKey(0, "H", 101, ""), "rgb(255, 128, 128)"]]));
        const selection = { molNo: 0, cid: "//H/100-101" };
        const setSelected = () => {};
        const { container, set } = host<SeqElement>(heavy, seq => (
            <MoorhenSequenceViewer
                sequences={seq}
                selectedResidues={selection}
                setSelectedResidues={setSelected}
                subscribeToResidueColours={colours.subscribe}
            />
        ));
        const before = boxesOf(container, 0, heavy);
        expect(selectedOf(before)).toEqual(["100", "100A", "100B", "101"]);
        const rendered = mockRenders.boxes;

        // A residue deleted, one added: the boxes after it are other residues' now
        const edited = sequence("H", "98 99 100 100B 101 102:MSE 103");
        set(edited);
        const boxes = boxesOf(container, 0, edited);
        // React keeps the boxes, by column: the painter must not leave on them what it put there for other residues
        expect(boxes.get("100B")).toBe(before.get("100A"));
        // The sequence is all new objects, as a molecule's is after an edit, but only the boxes that show another
        // letter rendered: the last two, where the MSE was and now is
        expect(mockRenders.boxes - rendered).toBe(2);
        expect(selectedOf(boxes)).toEqual(["100", "100B", "101"]);
        const coloured = [...boxes].filter(([, box]) => box.style.getPropertyValue("--msv-rule-color")).map(([id]) => id);
        expect(coloured).toEqual(["101"]);
    });

    it("selects the range dragged over, showing it as it is dragged", () => {
        const selections: ResiduesSelection[] = [];
        const { container } = renderWithinInstance(
            <MoorhenSequenceViewer sequences={[heavy, light]} selectedResidues={null} setSelectedResidues={s => selections.push(s)} />
        );
        const boxes = boxesOf(container, 0, heavy);
        const rendered = mockRenders.boxes;

        fireEvent.mouseDown(boxes.get("99"), { button: 0 });
        fireEvent.mouseOver(boxes.get("100"), { buttons: 1 });
        expect(selectedOf(boxes)).toEqual(["99", "100"]);
        fireEvent.mouseOver(boxes.get("100B"), { buttons: 1 });
        expect(selectedOf(boxes)).toEqual(["99", "100", "100A", "100B"]);
        expect(container.querySelector(".moorhen__seqviewer-container").hasAttribute("data-gliding")).toBe(true);
        fireEvent.mouseUp(boxes.get("100B"), { button: 0 });

        expect(selections).toEqual([{ molNo: 0, chain: "H", range: [99, 100], insCodes: ["", "B"] }]);
        // The selection is the parent's to show: the preview is gone
        expect(selectedOf(boxes)).toEqual([]);
        expect(container.querySelector(".moorhen__seqviewer-container").hasAttribute("data-gliding")).toBe(false);
        expect(mockRenders.boxes).toBe(rendered);
    });

    it("selects nothing when a drag ends outside the viewer or in another chain", () => {
        const selections: ResiduesSelection[] = [];
        const { container } = renderWithinInstance(
            <MoorhenSequenceViewer sequences={[heavy, light]} selectedResidues={null} setSelectedResidues={s => selections.push(s)} />
        );
        const heavyBoxes = boxesOf(container, 0, heavy);
        const lightBoxes = boxesOf(container, 1, light);

        fireEvent.mouseDown(heavyBoxes.get("99"), { button: 0 });
        fireEvent.mouseOver(heavyBoxes.get("101"), { buttons: 1 });
        fireEvent.mouseUp(window);
        expect(selectedOf(heavyBoxes)).toEqual([]);

        fireEvent.mouseDown(heavyBoxes.get("99"), { button: 0 });
        fireEvent.mouseOver(lightBoxes.get("100"), { buttons: 1 });
        fireEvent.mouseUp(lightBoxes.get("100"), { button: 0 });
        expect(selections).toEqual([]);
    });

    it("centres on a residue clicked, and keeps its own selection when given no setter", () => {
        const clicks: unknown[][] = [];
        const { container } = renderWithinInstance(
            <MoorhenSequenceViewer sequences={[heavy, light]} onResidueClick={(...args) => clicks.push(args)} />
        );
        const boxes = boxesOf(container, 0, heavy);
        fireEvent.mouseDown(boxes.get("100A"), { button: 0 });
        fireEvent.mouseUp(boxes.get("100A"), { button: 0 });
        expect(clicks).toEqual([[0, "mol", "H", 100, "A", "//X/100.A(ALA)/"]]);
        expect(selectedOf(boxes)).toEqual([]);

        // Shift-click: select, then extend - to an end that has an insertion code
        fireEvent.mouseUp(boxes.get("99"), { button: 0, shiftKey: true });
        expect(selectedOf(boxes)).toEqual(["99"]);
        fireEvent.mouseUp(boxes.get("100A"), { button: 0, shiftKey: true });
        expect(selectedOf(boxes)).toEqual(["99", "100", "100A"]);
        fireEvent.mouseUp(boxes.get("98"), { button: 0, shiftKey: true });
        expect(selectedOf(boxes)).toEqual(["98", "99", "100", "100A"]);
        expect(clicks).toHaveLength(1);
    });

    it("starts a selection where a shift-click cannot extend one of several CIDs", () => {
        const selections: ResiduesSelection[] = [];
        const { container } = renderWithinInstance(
            <MoorhenSequenceViewer
                sequences={[heavy, light]}
                selectedResidues={{ molNo: 0, cid: ["//H/98", "//L/98"] }}
                setSelectedResidues={s => selections.push(s)}
            />
        );
        fireEvent.mouseUp(boxesOf(container, 0, heavy).get("101"), { button: 0, shiftKey: true });
        expect(selections).toEqual([{ molNo: 0, chain: "H", range: [101, 101] }]);
    });

    it("adds what is selected with Control held as a piece of its own, the selection staying shown", () => {
        const clicks: unknown[][] = [];
        const { container } = renderWithinInstance(
            <MoorhenSequenceViewer sequences={[heavy, light]} onResidueClick={(...args) => clicks.push(args)} />
        );
        const heavyBoxes = boxesOf(container, 0, heavy);
        const lightBoxes = boxesOf(container, 1, light);
        const rendered = mockRenders.boxes;

        fireEvent.mouseDown(heavyBoxes.get("98"), { button: 0 });
        fireEvent.mouseOver(heavyBoxes.get("99"), { buttons: 1 });
        fireEvent.mouseUp(heavyBoxes.get("99"), { button: 0 });
        expect(selectedOf(heavyBoxes)).toEqual(["98", "99"]);

        // A range dragged with Control: shown with the selection as it is dragged, from the button going down
        fireEvent.mouseDown(heavyBoxes.get("100B"), { button: 0, ctrlKey: true });
        expect(selectedOf(heavyBoxes)).toEqual(["98", "99", "100B"]);
        fireEvent.mouseOver(heavyBoxes.get("101"), { buttons: 1, ctrlKey: true });
        expect(selectedOf(heavyBoxes)).toEqual(["98", "99", "100B", "101"]);
        fireEvent.mouseUp(heavyBoxes.get("101"), { button: 0, ctrlKey: true });
        // 100 and 100A, in between, are left out
        expect(selectedOf(heavyBoxes)).toEqual(["98", "99", "100B", "101"]);

        // A short click with Control adds the residue - in another chain, here - and does not centre on it
        fireEvent.mouseDown(lightBoxes.get("100"), { button: 0, ctrlKey: true });
        fireEvent.mouseUp(lightBoxes.get("100"), { button: 0, ctrlKey: true });
        expect(selectedOf(lightBoxes)).toEqual(["100"]);
        expect(selectedOf(heavyBoxes)).toEqual(["98", "99", "100B", "101"]);
        expect(clicks).toEqual([]);

        // Command, as Control
        fireEvent.mouseDown(lightBoxes.get("102"), { button: 0, metaKey: true });
        fireEvent.mouseUp(lightBoxes.get("102"), { button: 0, metaKey: true });
        expect(selectedOf(lightBoxes)).toEqual(["100", "102"]);

        // A Control-drag given up outside the viewer adds nothing, and the selection is shown again as it was
        fireEvent.mouseDown(lightBoxes.get("98"), { button: 0, ctrlKey: true });
        expect(selectedOf(lightBoxes)).toEqual(["98", "100", "102"]);
        fireEvent.mouseUp(window);
        expect(selectedOf(lightBoxes)).toEqual(["100", "102"]);

        // Without Control, what is selected replaces all of it
        fireEvent.mouseDown(heavyBoxes.get("101"), { button: 0 });
        fireEvent.mouseOver(heavyBoxes.get("102"), { buttons: 1 });
        fireEvent.mouseUp(heavyBoxes.get("102"), { button: 0 });
        expect(selectedOf(heavyBoxes)).toEqual(["101", "102"]);
        expect(selectedOf(lightBoxes)).toEqual([]);
        expect(mockRenders.boxes).toBe(rendered);
    });

    it("tells its parent which selections were made to be added", () => {
        const selections: [ResiduesSelection, boolean | undefined][] = [];
        const clicks: unknown[][] = [];
        const { container } = renderWithinInstance(
            <MoorhenSequenceViewer
                sequences={[heavy, light]}
                selectedResidues={{ molNo: 0, cid: "//H/98-99" }}
                setSelectedResidues={(selection, add) => selections.push([selection, add])}
                onResidueClick={(...args) => clicks.push(args)}
            />
        );
        const boxes = boxesOf(container, 0, heavy);

        fireEvent.mouseDown(boxes.get("101"), { button: 0, ctrlKey: true });
        // The parent's selection, a CID here, stays shown under what is being added
        expect(selectedOf(boxes)).toEqual(["98", "99", "101"]);
        fireEvent.mouseOver(boxes.get("102"), { buttons: 1, ctrlKey: true });
        fireEvent.mouseUp(boxes.get("102"), { button: 0, ctrlKey: true });
        fireEvent.mouseDown(boxes.get("100A"), { button: 0, ctrlKey: true });
        fireEvent.mouseUp(boxes.get("100A"), { button: 0, ctrlKey: true });
        fireEvent.mouseDown(boxes.get("100"), { button: 0 });
        fireEvent.mouseOver(boxes.get("100A"), { buttons: 1 });
        fireEvent.mouseUp(boxes.get("100A"), { button: 0 });

        expect(selections).toEqual([
            [{ molNo: 0, chain: "H", range: [101, 102] }, true],
            [{ molNo: 0, chain: "H", range: [100, 100], insCodes: ["A", "A"] }, true],
            [{ molNo: 0, chain: "H", range: [100, 100], insCodes: ["", "A"] }, false],
        ]);
        expect(clicks).toEqual([]);
        // The selection is the parent's to change: it has not
        expect(selectedOf(boxes)).toEqual(["98", "99"]);
    });

    it("reports the residue hovered with the mouse", () => {
        const hovers: unknown[][] = [];
        const { container } = renderWithinInstance(
            <MoorhenSequenceViewer sequences={[heavy]} onHoverResidue={(...args) => hovers.push(args)} />
        );
        const boxes = boxesOf(container, 0, heavy);
        fireEvent.mouseEnter(container.querySelector(".moorhen__seqviewer-container"));
        fireEvent.mouseOver(boxes.get("100B"));
        fireEvent.mouseOver(boxes.get("100B"));
        expect(hovers).toEqual([["mol", "H", 100, "A", "//X/100.B(ALA)/"]]);
    });

    it("shows a long run of numbers without residues as one gap, and what is beyond it", () => {
        const fusion = sequence("A", "1 2 3 1001 1002 4 5");
        const { container } = renderWithinInstance(<MoorhenSequenceViewer sequences={fusion} />);
        expect(container.querySelectorAll(".moorhen__seqviewer__residue-box[data-col]")).toHaveLength(7);
        const gaps = container.querySelectorAll(".moorhen__seqviewer__residue-box.msv__gap");
        expect(gaps).toHaveLength(1);
        expect(gaps[0].getAttribute("title")).toBe("No residues from 6 to 1000");
    });

    it("scrolls through more sequences than it shows", () => {
        const chains = ["A", "B", "C"].map(chain => sequence(chain, "1 2 3"));
        const { container } = renderWithinInstance(<MoorhenSequenceViewer sequences={chains} displayHeight={2} />);
        const names = () => Array.from(container.querySelectorAll(".moorhen__seqviewer__sticky-left-column-seqName")).map(el => el.textContent);
        expect(names()).toEqual(["A", "B"]);
        const [, down] = Array.from(container.querySelectorAll(".moorhen__seqviewer-updown-buttons-bar button"));
        fireEvent.mouseDown(down);
        fireEvent.mouseUp(down);
        expect(names()).toEqual(["B", "C"]);
        fireEvent.mouseDown(down);
        fireEvent.mouseUp(down);
        expect(names()).toEqual(["B", "C"]);
    });
});
