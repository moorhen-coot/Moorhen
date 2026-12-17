/**
 * The multi-colour picker: several colours chosen together - a swatch for each, one picker for the one chosen,
 * presets that set them all - for as many colours as it is given, with every palette as a preset by default.
 */
import "@testing-library/jest-dom";
import { fireEvent, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { useState } from "react";
import { MoorhenInstanceProvider } from "../../../src/InstanceManager";
import { MoorhenColourStrip, MoorhenMultiColourPicker, MoorhenMultiColourPickerButton } from "../../../src/components/inputs";
import {
    COLOUR_PALETTES,
    COLOUR_PALETTES_CREDIT,
    type ColourPreset,
    colourPalette,
    paletteColours,
} from "../../../src/utils/colourPalettes";
import { mockMenuSystem, renderWithinInstance } from "../testUtils";

const rgb = (hex: string) => `rgb(${[1, 3, 5].map(i => parseInt(hex.slice(i, i + 2), 16)).join(", ")})`;
const render = (component: React.ReactNode) =>
    renderWithinInstance(<MoorhenInstanceProvider menuSystem={mockMenuSystem}>{component}</MoorhenInstanceProvider>);
const swatches = () => screen.getAllByTestId(/^multi-colour-\d+$/).map(swatch => swatch.style.backgroundColor);
const palette = (name: string) => COLOUR_PALETTES.find(p => p.name === name)!;

/** The picker with its colours held as a caller holds them. */
const Held = (props: {
    initial: string[];
    onChange?: (colours: string[]) => void;
    labels?: string[];
    presets?: ColourPreset[];
    button?: boolean;
}) => {
    const [colours, setColours] = useState(props.initial);
    const Picker = props.button ? MoorhenMultiColourPickerButton : MoorhenMultiColourPicker;
    return (
        <Picker
            colours={colours}
            labels={props.labels}
            presets={props.presets}
            onChange={next => {
                props.onChange?.(next);
                setColours(next);
            }}
        />
    );
};

describe("the multi-colour picker", () => {
    test.each([1, 2, 3, 4, 5, 7])("has a place for each of %i colours, and every palette as a preset of that many", async count => {
        const user = userEvent.setup();
        const onChange = jest.fn();
        const initial = Array.from({ length: count }, (_, i) => `#${(i + 1).toString(16).repeat(6)}`);
        render(<Held initial={initial} onChange={onChange} />);
        const radios = screen.getAllByRole("radio");
        expect(radios.length).toBe(count);
        // Without names: numbered
        expect(radios.map(radio => radio.getAttribute("aria-label"))).toEqual(initial.map((_, i) => `Colour ${i + 1}`));
        expect(radios.map(radio => radio.textContent)).toEqual(initial.map((_, i) => `${i + 1}`));
        expect(swatches()).toEqual(initial.map(rgb));
        expect(screen.getAllByRole("radio", { checked: true })).toEqual([radios[0]]);

        // Every palette, none of them in use, each shown with as many colours as there are places
        const presets = COLOUR_PALETTES.map(p => screen.getByRole("button", { name: `${p.name} colours` }));
        expect(presets.length).toBe(17);
        expect(presets.map(button => button.getAttribute("aria-pressed"))).toEqual(Array(17).fill("false"));
        presets.forEach((button, index) => {
            const bars = Array.from(button.querySelectorAll("span[aria-hidden] > span")) as HTMLElement[];
            expect(bars.map(bar => bar.style.backgroundColor)).toEqual(paletteColours(COLOUR_PALETTES[index], count).map(rgb));
        });
        // One credit for them all, once
        expect(screen.getAllByText(COLOUR_PALETTES_CREDIT).length).toBe(1);
        expect(screen.queryByText(/photograph/)).not.toBeInTheDocument();
        expect(onChange).not.toHaveBeenCalled();

        // A preset sets them all: that many colours of its palette
        await user.click(screen.getByRole("button", { name: "Mallard colours" }));
        const mallard = paletteColours(palette("Mallard"), count);
        expect(onChange).toHaveBeenLastCalledWith(mallard);
        expect(swatches()).toEqual(mallard.map(rgb));
        expect(screen.getAllByRole("button", { pressed: true }).map(button => button.getAttribute("aria-label"))).toEqual([
            "Mallard colours",
        ]);

        // The picker changes the last one, and only it
        await user.click(radios[count - 1]);
        expect(`#${(screen.getByLabelText("Hex input") as HTMLInputElement).value.toLowerCase()}`).toBe(mallard[count - 1]);
        fireEvent.change(screen.getByLabelText("Hex input"), { target: { value: "12AB34" } });
        expect(onChange).toHaveBeenLastCalledWith([...mallard.slice(0, count - 1), "#12ab34"]);
        expect(screen.queryAllByRole("button", { pressed: true })).toEqual([]);
    });

    test("names its colours when given names, and offers the presets it is given", async () => {
        const user = userEvent.setup();
        const onChange = jest.fn();
        const presets = [
            { name: "Warm", colours: ["#ff0000", "#ff8800", "#ffff00"], credit: "From somewhere." },
            { name: "Cold", colours: ["#0000ff", "#00ffff", "#00ff88"] },
            // Fewer colours than places: the rest stay; more: the first ones
            { name: "Short", colours: ["#111111"] },
            { name: "Long", colours: ["#aaaaaa", "#bbbbbb", "#cccccc", "#dddddd"] },
        ];
        render(
            <Held initial={["#0000FF", "#00ffff", "#00ff88"]} labels={["Low", "Middle", "High"]} presets={presets} onChange={onChange} />
        );
        expect(screen.getAllByRole("radio").map(radio => radio.getAttribute("aria-label"))).toEqual([
            "Low colour",
            "Middle colour",
            "High colour",
        ]);
        expect(screen.getAllByRole("radio").map(radio => radio.textContent)).toEqual(["Low", "Middle", "High"]);
        // The preset whose colours these are is the one in use, whatever the case they are written in
        expect(screen.getAllByRole("button", { pressed: true }).map(button => button.getAttribute("aria-label"))).toEqual(["Cold colours"]);
        expect(screen.queryByRole("button", { name: "Moorhen colours" })).not.toBeInTheDocument();
        expect(screen.getByText("From somewhere.")).toBeInTheDocument();
        expect(screen.queryByText(COLOUR_PALETTES_CREDIT)).not.toBeInTheDocument();

        await user.click(screen.getByRole("button", { name: "Warm colours" }));
        expect(onChange).toHaveBeenLastCalledWith(["#ff0000", "#ff8800", "#ffff00"]);
        // What it is given is its own: not the preset's list
        expect(onChange.mock.calls[0][0]).not.toBe(presets[0].colours);
        await user.click(screen.getByRole("button", { name: "Short colours" }));
        expect(onChange).toHaveBeenLastCalledWith(["#111111", "#ff8800", "#ffff00"]);
        await user.click(screen.getByRole("button", { name: "Long colours" }));
        expect(onChange).toHaveBeenLastCalledWith(["#aaaaaa", "#bbbbbb", "#cccccc"]);
        const long = Array.from(screen.getByRole("button", { name: "Long colours" }).querySelectorAll("span[aria-hidden] > span"));
        expect(long.length).toBe(3);
    });

    test("with no presets is the swatches and the picker alone; with no colours, nothing", () => {
        const { unmount } = render(<Held initial={["#ff0000", "#00ff00"]} presets={[]} />);
        expect(screen.getAllByRole("radio").length).toBe(2);
        expect(screen.queryByText("Presets")).not.toBeInTheDocument();
        unmount();
        const { container } = render(<Held initial={[]} />);
        expect(container.querySelector("[role=radiogroup]")).toBeNull();
    });

    test("keeps to the colours it has when their number goes down", async () => {
        const user = userEvent.setup();
        const Shrinking = () => {
            const [colours, setColours] = useState(["#ff0000", "#00ff00", "#0000ff"]);
            return (
                <>
                    <button onClick={() => setColours(colours.slice(0, 2))}>fewer</button>
                    <MoorhenMultiColourPicker colours={colours} onChange={setColours} presets={[]} />
                </>
            );
        };
        render(<Shrinking />);
        await user.click(screen.getByRole("radio", { name: "Colour 3" }));
        await user.click(screen.getByRole("button", { name: "fewer" }));
        // The third is gone: the last one left is the one chosen
        expect(screen.getAllByRole("radio").length).toBe(2);
        expect(screen.getByRole("radio", { name: "Colour 2" })).toBeChecked();
        expect((screen.getByLabelText("Hex input") as HTMLInputElement).value.toLowerCase()).toBe("00ff00");
    });

    test("names: what a swatch is called where its label is short for something", () => {
        render(
            <MoorhenMultiColourPicker
                colours={["#ff0000", "#00ff00", "#0000ff"]}
                labels={["A+2", "B", "C"]}
                names={["Chains A, D, E", "Chain B"]}
                onChange={() => {}}
                presets={[]}
            />
        );
        const radios = screen.getAllByRole("radio");
        expect(radios.map(radio => radio.textContent)).toEqual(["A+2", "B", "C"]);
        // The name where there is one, the label where there is not
        expect(radios.map(radio => radio.getAttribute("aria-label"))).toEqual(["Chains A, D, E colour", "Chain B colour", "C colour"]);
        expect(radios.map(radio => radio.getAttribute("title"))).toEqual(["Chains A, D, E", "Chain B", null]);
    });

    test.each([
        [1, 1],
        [5, 5],
        [7, 7],
        [8, 7],
        [35, 7],
    ])("%i colours are %i to a row, and scroll rather than grow without end", (count, inARow) => {
        const colours = Array.from({ length: count }, () => "#123456");
        render(<MoorhenMultiColourPicker colours={colours} onChange={() => {}} presets={[]} />);
        const group = screen.getByRole("radiogroup");
        expect(group.style.display).toBe("grid");
        expect(group.style.gridTemplateColumns).toBe(`repeat(${inARow}, 1fr)`);
        expect(group.style.maxHeight).not.toBe("");
        expect(group.style.overflowY).toBe("auto");
        expect(screen.getAllByRole("radio").length).toBe(count);
    });

    test("behind a button: the button is the colours, and opens and closes the picker", async () => {
        const user = userEvent.setup();
        const { container } = render(<Held button initial={["#ff0000", "#00ff00", "#0000ff"]} />);
        expect(screen.queryByRole("radio")).not.toBeInTheDocument();
        // Nothing but the button to begin with: one bar a colour, in their order, and no icon
        expect(container.querySelectorAll("button").length).toBe(1);
        const button = screen.getByRole("button", { name: "Colours" });
        const bars = () => (Array.from(button.children) as HTMLElement[]).map(bar => bar.style.backgroundColor);
        expect(bars()).toEqual(["rgb(255, 0, 0)", "rgb(0, 255, 0)", "rgb(0, 0, 255)"]);
        expect(button.querySelector("svg, img")).toBeNull();
        expect(button).toHaveTextContent("");
        expect(button).toHaveAttribute("aria-expanded", "false");

        await user.click(button);
        expect(button).toHaveAttribute("aria-expanded", "true");
        expect(screen.getAllByRole("radio").length).toBe(3);
        // The button follows the colours as they are chosen
        await user.click(screen.getByRole("button", { name: "Kingfisher colours" }));
        expect(bars()).toEqual(paletteColours(colourPalette("Kingfisher"), 3).map(rgb));
        await user.click(screen.getByRole("radio", { name: "Colour 2" }));
        fireEvent.change(screen.getByLabelText("Hex input"), { target: { value: "12AB34" } });
        expect(bars()[1]).toBe("rgb(18, 171, 52)");

        await user.click(button);
        expect(screen.queryByRole("radio")).not.toBeInTheDocument();
        expect(button).toHaveAttribute("aria-expanded", "false");
    });

    test("shows the controls it is given above its colours, and none of its own otherwise", async () => {
        const user = userEvent.setup();
        const { unmount } = render(<MoorhenMultiColourPicker colours={["#ff0000", "#00ff00"]} onChange={() => {}} presets={[]} />);
        expect(screen.queryByRole("checkbox")).not.toBeInTheDocument();
        unmount();
        const onClick = jest.fn();
        render(
            <MoorhenMultiColourPickerButton
                colours={["#ff0000", "#00ff00"]}
                onChange={() => {}}
                tooltip="Chain colours"
                controls={
                    <button type="button" onClick={onClick}>
                        Another way
                    </button>
                }
            />
        );
        // Behind the button with the rest
        expect(screen.queryByRole("button", { name: "Another way" })).not.toBeInTheDocument();
        await user.click(screen.getByRole("button", { name: "Chain colours" }));
        const control = screen.getByRole("button", { name: "Another way" });
        expect(control.compareDocumentPosition(screen.getAllByRole("radio")[0]) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
        await user.click(control);
        expect(onClick).toHaveBeenCalledTimes(1);
    });

    test("the button takes a name and a width", () => {
        render(<MoorhenMultiColourPickerButton colours={["#ff0000"]} onChange={() => {}} tooltip="Chain colours" width={80} />);
        const button = screen.getByRole("button", { name: "Chain colours" });
        expect(button.style.width).toBe("80px");
        expect(button.style.height).toBe("25px");
    });

    test("the strip shows the colours it is given, in their order", () => {
        const { container } = render(<MoorhenColourStrip colours={["#ff0000", "#00ff00", "#0000ff"]} />);
        const bars = Array.from(container.querySelectorAll("span[aria-hidden] > span")) as HTMLElement[];
        expect(bars.map(bar => bar.style.backgroundColor)).toEqual(["rgb(255, 0, 0)", "rgb(0, 255, 0)", "rgb(0, 0, 255)"]);
    });
});
