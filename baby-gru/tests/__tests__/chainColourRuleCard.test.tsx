/**
 * The chain colours rule as the user makes and changes it: "All chains (palette)" in the molecule's colour rules,
 * and the swatch on the rule's card that opens a colour for each chain.
 */
import "@testing-library/jest-dom";
import { fireEvent, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MoorhenInstanceProvider } from "../../src/InstanceManager";
import { MoorhenProvider } from "../../src/components/MoorhenProvider";
import { MoorhenColourRuleCard } from "../../src/components/card/MoleculeCard/ColourRuleCard";
import { MoorhenModifyColourRulesCard } from "../../src/components/card/MoleculeCard/ModifyColourRulesCard";
import { ColourRule } from "../../src/utils/MoorhenColourRule";
import {
    chainColourData,
    chainColourRule,
    chainColoursFromPalette,
    defaultChainColourRules,
    withChainColours,
} from "../../src/utils/chainColours";
import { COLOUR_PALETTES, colourPalette, cootChainColours, paletteColours } from "../../src/utils/colourPalettes";
import { mockMenuSystem, renderWithinInstance } from "./testUtils";

const BUTTON = "Chain colours";
const rgb = (hex: string) => `rgb(${[1, 3, 5].map(i => parseInt(hex.slice(i, i + 2), 16)).join(", ")})`;
const render = (component: React.ReactNode) =>
    renderWithinInstance(<MoorhenInstanceProvider menuSystem={mockMenuSystem}>{component}</MoorhenInstanceProvider>);
const of = (palette: string, count: number) => paletteColours(colourPalette(palette)!, count);
/** The colours the rule's swatch shows, one bar a chain. */
const buttonColours = () =>
    (Array.from(screen.getByRole("button", { name: BUTTON }).children) as HTMLElement[]).map(bar => bar.style.backgroundColor);

/** As much of a molecule as the colour rules card asks of it; `chains` as getChainNames gives them. */
const moleculeWith = (chains: string[], sequences: object[] = [], ligands: object[] = [], molNo = 0) => ({
    molNo,
    commandCentre: null,
    sequences,
    ligands,
    numberOfModels: 1,
    defaultColourRules: [] as ColourRule[],
    representations: [{ useDefaultColourRules: true, visible: true, recolour: jest.fn(async () => true), redraw: jest.fn(async () => {}) }],
    getChainNames: jest.fn(() => chains),
    redraw: jest.fn(async () => {}),
});
/** A chain's polymer sequence as a molecule holds it. */
const polymer = (chain: string, letters: string) => ({
    chain,
    type: 1,
    sequence: Array.from(letters, (resCode, index) => ({ resCode, resNum: index + 1, cid: "" })),
});
const UBIQUITIN = "MQIFVKTLTGKTITLEVEPSDTIENVKAKIQDKEGIPPDQQRLIFAGKQLEDGRTLSDYNIQKESTLHLVLRLRGG";
const INSULIN_B = "FVNQHLCGSHLVEALYLVCGERGFFYTPKT";
const singly = (chains: string[]) => chains.map(chain => [chain]);
const selectWith = (container: HTMLElement, value: string) =>
    Array.from(container.querySelectorAll("select")).find(element => Array.from(element.options).some(option => option.value === value))!;

describe("a rule for all chains, in the molecule's colour rules", () => {
    test("is made with a palette: one rule, every chain in a colour of it", async () => {
        const user = userEvent.setup();
        // Two models of A, B and C
        const molecule = moleculeWith(["A", "B", "C", "A", "B", "C"]);
        const { container } = render(<MoorhenModifyColourRulesCard molecule={molecule as never} />);
        // The molecule's chains are not asked for until this kind of rule is chosen
        expect(molecule.getChainNames).not.toHaveBeenCalled();
        expect(selectWith(container, "Kingfisher")).toBeUndefined();
        expect(screen.queryByTestId("chain-palette-preview")).not.toBeInTheDocument();

        await user.selectOptions(selectWith(container, "chains"), "chains");
        expect(screen.getByRole("option", { name: "All chains (palette)" })).toBeInTheDocument();
        // Every palette, the moorhen's to begin with
        const palettes = selectWith(container, "Kingfisher");
        expect(Array.from(palettes.options).map(option => option.value)).toEqual(COLOUR_PALETTES.map(palette => palette.name));
        expect(palettes.value).toBe("Moorhen");
        // What the rule will be: a bar a chain, in the palette's colours
        const preview = () =>
            (Array.from(screen.getByTestId("chain-palette-preview").querySelectorAll("span[aria-hidden] > span")) as HTMLElement[]).map(
                bar => bar.style.backgroundColor
            );
        expect(preview()).toEqual(of("Moorhen", 3).map(rgb));
        expect(screen.getByTestId("chain-palette-preview")).toHaveAttribute("title", "A B C");
        expect(screen.getByText("3 chains, each in its own colour")).toBeInTheDocument();
        // A colour a chain unless asked otherwise
        expect(screen.getByRole("checkbox", { name: "Same sequence, same colour" })).not.toBeChecked();
        // In the place of the single colour of the other kinds of rule
        expect(screen.queryByLabelText("Hex input")).not.toBeInTheDocument();

        await user.selectOptions(palettes, "Kingfisher");
        expect(preview()).toEqual(of("Kingfisher", 3).map(rgb));
        expect(molecule.defaultColourRules).toEqual([]);

        await user.click(screen.getByRole("button", { name: "Add rule" }));
        await waitFor(() => expect(molecule.defaultColourRules.length).toBe(1));
        const [rule] = molecule.defaultColourRules;
        expect(rule.ruleType).toBe("chains");
        expect(rule.isMultiColourRule).toBe(true);
        expect(rule.label).toBe("Chains");
        expect(rule.parentMolecule).toBe(molecule);
        const [a, b, c] = of("Kingfisher", 3);
        expect(rule.multiColourData).toBe(`//A^${a}|//B^${b}|//C^${c}`);
        await waitFor(() => expect(molecule.representations[0].recolour).toHaveBeenCalled());

        // Its card: named, with the chains' colours as its swatch
        expect(screen.getByText("Chains")).toBeInTheDocument();
        expect(buttonColours()).toEqual([a, b, c].map(rgb));
    });

    test("is made in Coot's colours for that molecule with the Coot palette", async () => {
        const user = userEvent.setup();
        // Coot's third molecule
        const molecule = moleculeWith(["A", "B", "C", "D"], [], [], 2);
        const { container } = render(<MoorhenModifyColourRulesCard molecule={molecule as never} />);
        await user.selectOptions(selectWith(container, "chains"), "chains");
        await user.selectOptions(selectWith(container, "Kingfisher"), "Coot");
        const bars = Array.from(screen.getByTestId("chain-palette-preview").querySelectorAll("span[aria-hidden] > span")) as HTMLElement[];
        expect(bars.map(bar => bar.style.backgroundColor)).toEqual(cootChainColours(4, 2).map(rgb));
        expect(cootChainColours(4, 2)).not.toEqual(cootChainColours(4, 0));
        await user.click(screen.getByRole("button", { name: "Add rule" }));
        await waitFor(() => expect(molecule.defaultColourRules.length).toBe(1));
        const [a, b, c, d] = cootChainColours(4, 2);
        expect(molecule.defaultColourRules[0].multiColourData).toBe(`//A^${a}|//B^${b}|//C^${c}|//D^${d}`);
    });

    test("gives the chains of one sequence one colour when asked to", async () => {
        const user = userEvent.setup();
        const molecule = moleculeWith(
            ["A", "B", "C", "D", "E"],
            [polymer("A", UBIQUITIN), polymer("B", INSULIN_B), polymer("C", UBIQUITIN), polymer("D", UBIQUITIN), polymer("E", INSULIN_B)]
        );
        const { container } = render(<MoorhenModifyColourRulesCard molecule={molecule as never} />);
        await user.selectOptions(selectWith(container, "chains"), "chains");
        await user.selectOptions(selectWith(container, "Kingfisher"), "Kingfisher");
        const preview = () =>
            (Array.from(screen.getByTestId("chain-palette-preview").querySelectorAll("span[aria-hidden] > span")) as HTMLElement[]).map(
                bar => bar.style.backgroundColor
            );
        expect(preview()).toEqual(of("Kingfisher", 5).map(rgb));

        await user.click(screen.getByRole("checkbox", { name: "Same sequence, same colour" }));
        expect(screen.getByRole("checkbox", { name: "Same sequence, same colour" })).toBeChecked();
        // Two colours: a bar a chain still, the chains of a colour side by side
        const [first, second] = of("Kingfisher", 2);
        expect(preview()).toEqual([first, first, first, second, second].map(rgb));
        expect(screen.getByTestId("chain-palette-preview")).toHaveAttribute("title", "A C D B E");
        expect(screen.getByText("5 chains, 2 sequences")).toBeInTheDocument();

        await user.click(screen.getByRole("button", { name: "Add rule" }));
        await waitFor(() => expect(molecule.defaultColourRules.length).toBe(1));
        const [rule] = molecule.defaultColourRules;
        expect(rule.ruleType).toBe("chains");
        expect(rule.multiColourData).toBe(`//A,C,D^${first}|//B,E^${second}`);
        // Its card: a bar a sequence
        expect(buttonColours()).toEqual([first, second].map(rgb));

        // And back to a colour a chain for the next rule
        await user.click(screen.getByRole("checkbox", { name: "Same sequence, same colour" }));
        expect(preview()).toEqual(of("Kingfisher", 5).map(rgb));
        expect(screen.getByText("5 chains, each in its own colour")).toBeInTheDocument();
    });

    test("counts one sequence as one", async () => {
        const user = userEvent.setup();
        const molecule = moleculeWith(["A", "B"], [polymer("A", UBIQUITIN), polymer("B", UBIQUITIN)]);
        const { container } = render(<MoorhenModifyColourRulesCard molecule={molecule as never} />);
        await user.selectOptions(selectWith(container, "chains"), "chains");
        await user.click(screen.getByRole("checkbox", { name: "Same sequence, same colour" }));
        expect(screen.getByText("2 chains, 1 sequence")).toBeInTheDocument();
    });

    test("says so when the molecule has no chain, and adds no rule", async () => {
        const user = userEvent.setup();
        const warn = jest.spyOn(console, "warn").mockImplementation(() => {});
        const molecule = moleculeWith([]);
        const { container } = render(<MoorhenModifyColourRulesCard molecule={molecule as never} />);
        await user.selectOptions(selectWith(container, "chains"), "chains");
        expect(screen.getByText("No chains to colour")).toBeInTheDocument();
        expect(screen.queryByTestId("chain-palette-preview")).not.toBeInTheDocument();
        await user.click(screen.getByRole("button", { name: "Add rule" }));
        expect(molecule.defaultColourRules).toEqual([]);
        expect(screen.getByText("No rules created yet")).toBeInTheDocument();
        warn.mockRestore();
    });

    test("counts one chain as one", async () => {
        const user = userEvent.setup();
        const { container } = render(<MoorhenModifyColourRulesCard molecule={moleculeWith(["A"]) as never} />);
        await user.selectOptions(selectWith(container, "chains"), "chains");
        expect(screen.getByText("1 chain, each in its own colour")).toBeInTheDocument();
    });

    test("leaves the other kinds of rule as they were: one colour, and no palette", async () => {
        const user = userEvent.setup();
        const molecule = moleculeWith(["A", "B"]);
        const { container } = render(<MoorhenModifyColourRulesCard molecule={molecule as never} />);
        await user.selectOptions(selectWith(container, "chains"), "chains");
        await user.selectOptions(selectWith(container, "chains"), "molecule");
        expect(selectWith(container, "Kingfisher")).toBeUndefined();
        expect(screen.getByLabelText("Hex input")).toBeInTheDocument();
        await user.click(screen.getByRole("button", { name: "Add rule" }));
        await waitFor(() => expect(molecule.defaultColourRules.length).toBe(1));
        expect(molecule.defaultColourRules[0]).toMatchObject({ ruleType: "molecule", cid: "//*", isMultiColourRule: false });
    });
});

describe("a chain colours rule's card", () => {
    const card = (rule: ColourRule, molNo = 0, sequences: object[] = []) => {
        const molecule = { molNo, sequences, ligands: [], redraw: jest.fn(async () => {}) };
        const element = () => (
            <MoorhenInstanceProvider menuSystem={mockMenuSystem}>
                <MoorhenColourRuleCard molecule={molecule as never} index={0} rule={rule} setRuleList={jest.fn()} reversedOrder={false} />
            </MoorhenInstanceProvider>
        );
        const { rerender } = renderWithinInstance(element());
        return Object.assign(molecule, { again: () => rerender(<MoorhenProvider>{element()}</MoorhenProvider>) });
    };
    const ruleFor = (chains: string[], palette: string) =>
        chainColourRule({ molNo: 0, commandCentre: null, getChainNames: () => chains } as never, palette);

    test("opens a colour for each chain and every palette, and sets the rule's colours, redrawing the molecule", async () => {
        const user = userEvent.setup();
        const rule = ruleFor(["A", "B", "C"], "Moorhen");
        const molecule = card(rule);
        expect(buttonColours()).toEqual(of("Moorhen", 3).map(rgb));
        expect(screen.queryByRole("radio")).not.toBeInTheDocument();

        await user.click(screen.getByRole("button", { name: BUTTON }));
        // A place a chain, named by it
        expect(screen.getAllByRole("radio").map(radio => radio.getAttribute("aria-label"))).toEqual(["A colour", "B colour", "C colour"]);
        expect(screen.getAllByRole("radio").map(radio => radio.textContent)).toEqual(["A", "B", "C"]);
        // Every palette, the rule's own marked
        expect(COLOUR_PALETTES.map(palette => screen.getByRole("button", { name: `${palette.name} colours` })).length).toBe(17);
        expect(screen.getAllByRole("button", { pressed: true }).map(button => button.getAttribute("aria-label"))).toEqual([
            "Moorhen colours",
        ]);
        expect(molecule.redraw).not.toHaveBeenCalled();

        // Another palette: every chain's colour
        await user.click(screen.getByRole("button", { name: "Mandarin colours" }));
        expect(rule.multiColourData).toBe(chainColourData(chainColoursFromPalette(singly(["A", "B", "C"]), "Mandarin")));
        expect(buttonColours()).toEqual(of("Mandarin", 3).map(rgb));
        await waitFor(() => expect(molecule.redraw).toHaveBeenCalledTimes(1));

        // One chain's colour: that chain's, and no other
        await user.click(screen.getByRole("radio", { name: "B colour" }));
        fireEvent.change(screen.getByLabelText("Hex input"), { target: { value: "12AB34" } });
        const [a, , c] = of("Mandarin", 3);
        expect(rule.multiColourData).toBe(`//A^${a}|//B^#12ab34|//C^${c}`);
        expect(buttonColours()).toEqual([a, "#12ab34", c].map(rgb));
        await waitFor(() => expect(molecule.redraw).toHaveBeenCalledTimes(2));
        // Still a chain colours rule, by the name it had
        expect(rule.ruleType).toBe("chains");
        expect(rule.label).toBe("Chains");
    });

    test("of the rule a molecule starts with: Coot's colours for that molecule, which the Coot palette goes back to", async () => {
        const user = userEvent.setup();
        // As Coot gives its fourth molecule's chains their colours
        const coot = cootChainColours(3, 3);
        const fourth = { molNo: 3, commandCentre: null, getChainNames: () => ["A", "B", "C"] };
        const [rule] = defaultChainColourRules(fourth as never, ["A", "B", "C"]);
        const molecule = card(rule, 3);
        expect(buttonColours()).toEqual(coot.map(rgb));
        await user.click(screen.getByRole("button", { name: BUTTON }));
        const pressed = () => screen.getAllByRole("button", { pressed: true }).map(button => button.getAttribute("aria-label"));
        expect(pressed()).toEqual(["Coot colours"]);
        // The palette is shown as it is for this molecule, not as it is for Coot's first
        const shown = (name: string) =>
            (Array.from(screen.getByRole("button", { name }).querySelectorAll("span[aria-hidden] > span")) as HTMLElement[]).map(
                bar => bar.style.backgroundColor
            );
        expect(shown("Coot colours")).toEqual(coot.map(rgb));
        expect(coot).not.toEqual(cootChainColours(3, 0));

        await user.click(screen.getByRole("button", { name: "Kingfisher colours" }));
        expect(rule.multiColourData).toBe(chainColourData(chainColoursFromPalette(singly(["A", "B", "C"]), "Kingfisher")));
        expect(pressed()).toEqual(["Kingfisher colours"]);
        // And back to what the molecule started with
        await user.click(screen.getByRole("button", { name: "Coot colours" }));
        expect(rule.multiColourData).toBe(`//A^${coot[0]}|//B^${coot[1]}|//C^${coot[2]}`);
        expect(buttonColours()).toEqual(coot.map(rgb));
        await waitFor(() => expect(molecule.redraw).toHaveBeenCalledTimes(2));
    });

    test("shows the chains the rule is given later: a place and a colour more", async () => {
        const user = userEvent.setup();
        const rule = ruleFor(["A", "B"], "Moorhen");
        const molecule = card(rule);
        expect(buttonColours()).toEqual(of("Moorhen", 2).map(rgb));
        // A chain merged into the molecule
        rule.setMultiColourData(withChainColours(rule.multiColourData, [{ chain: "C", colour: "#123456" }]));
        molecule.again();
        expect(buttonColours()).toEqual([...of("Moorhen", 2), "#123456"].map(rgb));
        await user.click(screen.getByRole("button", { name: BUTTON }));
        expect(screen.getAllByRole("radio").map(radio => radio.textContent)).toEqual(["A", "B", "C"]);
        // A palette is now of three colours, and changes the new chain's too
        await user.click(screen.getByRole("button", { name: "Mandarin colours" }));
        expect(rule.multiColourData).toBe(chainColourData(chainColoursFromPalette(singly(["A", "B", "C"]), "Mandarin")));
    });

    test("shows a rule restored from a session with the colours it had, changed ones included", async () => {
        const user = userEvent.setup();
        const made = ruleFor(["A", "B"], "Kingfisher");
        made.setMultiColourData("//A^#010203|//B^#a0b0c0");
        const restored = ColourRule.initFromString(JSON.stringify(made.objectify()), null, null as never);
        card(restored);
        expect(buttonColours()).toEqual(["rgb(1, 2, 3)", "rgb(160, 176, 192)"]);
        await user.click(screen.getByRole("button", { name: BUTTON }));
        expect(screen.getAllByRole("radio").map(radio => radio.textContent)).toEqual(["A", "B"]);
        // No palette's colours
        expect(screen.queryAllByRole("button", { pressed: true })).toEqual([]);
    });

    test("has as many places as the rule has chains, however many", async () => {
        const user = userEvent.setup();
        const chains = Array.from({ length: 35 }, (_, index) => `c${index}`);
        const rule = ruleFor(chains, "Kingfisher");
        card(rule);
        expect(buttonColours()).toEqual(of("Kingfisher", 35).map(rgb));
        await user.click(screen.getByRole("button", { name: BUTTON }));
        expect(screen.getAllByRole("radio").map(radio => radio.textContent)).toEqual(chains);
        await user.click(screen.getByRole("button", { name: "Robin colours" }));
        expect(rule.multiColourData).toBe(chainColourData(chainColoursFromPalette(singly(chains), "Robin")));
    });

    test("has a place a colour where chains share one: named by its chains, and changing them all", async () => {
        const user = userEvent.setup();
        const rule = chainColourRule({ molNo: 0, commandCentre: null, getChainNames: () => [] } as never, [
            { chains: ["A", "C", "D"], colour: "#ff0000" },
            { chains: ["B", "E"], colour: "#00ff00" },
            { chains: ["F"], colour: "#0000ff" },
        ]);
        const molecule = card(rule);
        expect(buttonColours()).toEqual(["rgb(255, 0, 0)", "rgb(0, 255, 0)", "rgb(0, 0, 255)"]);
        await user.click(screen.getByRole("button", { name: BUTTON }));
        const radios = screen.getAllByRole("radio");
        // Short where there are many chains, and in full for a screen reader and under the pointer
        expect(radios.map(radio => radio.textContent)).toEqual(["A+2", "B,E", "F"]);
        expect(radios.map(radio => radio.getAttribute("aria-label"))).toEqual(["Chains A, C, D colour", "Chains B, E colour", "F colour"]);
        expect(radios.map(radio => radio.getAttribute("title"))).toEqual(["Chains A, C, D", "Chains B, E", "F"]);

        await user.click(screen.getByRole("radio", { name: "Chains B, E colour" }));
        fireEvent.change(screen.getByLabelText("Hex input"), { target: { value: "12AB34" } });
        expect(rule.multiColourData).toBe("//A,C,D^#ff0000|//B,E^#12ab34|//F^#0000ff");
        await waitFor(() => expect(molecule.redraw).toHaveBeenCalledTimes(1));
        // A palette: a colour a place, the chains of each as they were
        await user.click(screen.getByRole("button", { name: "Mallard colours" }));
        const [first, second, third] = of("Mallard", 3);
        expect(rule.multiColourData).toBe(`//A,C,D^${first}|//B,E^${second}|//F^${third}`);
    });

    test("has a switch for the chains of one sequence to share a colour, in the palette in use - and back to a colour each", async () => {
        const user = userEvent.setup();
        // A and B are one protein, C and D another
        const sequences = [polymer("A", UBIQUITIN), polymer("B", UBIQUITIN), polymer("C", INSULIN_B), polymer("D", INSULIN_B)];
        const rule = ruleFor(["A", "B", "C", "D"], "Mandarin");
        const start = rule.multiColourData;
        const molecule = card(rule, 0, sequences);
        await user.click(screen.getByRole("button", { name: BUTTON }));
        const toggle = () => screen.getByLabelText("Same sequence, same colour") as HTMLInputElement;
        const places = () => screen.getAllByRole("radio").map(radio => radio.getAttribute("aria-label"));
        const pressed = () => screen.queryAllByRole("button", { pressed: true }).map(button => button.getAttribute("aria-label"));
        expect(toggle()).not.toBeChecked();
        expect(toggle()).not.toBeDisabled();
        // Above the colours it decides the number of
        expect(toggle().compareDocumentPosition(screen.getAllByRole("radio")[0]) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
        expect(places()).toEqual(["A colour", "B colour", "C colour", "D colour"]);

        await user.click(toggle());
        const [first, second] = of("Mandarin", 2);
        expect(rule.multiColourData).toBe(`//A,B^${first}|//C,D^${second}`);
        expect(toggle()).toBeChecked();
        expect(places()).toEqual(["Chains A, B colour", "Chains C, D colour"]);
        expect(buttonColours()).toEqual([first, second].map(rgb));
        expect(pressed()).toEqual(["Mandarin colours"]);
        await waitFor(() => expect(molecule.redraw).toHaveBeenCalledTimes(1));

        // Colours chosen by hand are kept: each chain has the one its chains shared
        await user.click(screen.getByRole("radio", { name: "Chains C, D colour" }));
        fireEvent.change(screen.getByLabelText("Hex input"), { target: { value: "12AB34" } });
        await user.click(toggle());
        expect(rule.multiColourData).toBe(`//A^${first}|//B^${first}|//C^#12ab34|//D^#12ab34`);
        expect(toggle()).not.toBeChecked();
        expect(places()).toEqual(["A colour", "B colour", "C colour", "D colour"]);
        expect(pressed()).toEqual([]);

        // With a palette in use again, the switch there and back gives the rule as it was
        await user.click(screen.getByRole("button", { name: "Mandarin colours" }));
        expect(rule.multiColourData).toBe(start);
        await user.click(toggle());
        await user.click(toggle());
        expect(rule.multiColourData).toBe(start);
        await waitFor(() => expect(molecule.redraw.mock.calls.length).toBeGreaterThanOrEqual(2));
    });

    test("has the switch off and out of use where no two chains are of one sequence, and in use to take apart chains that share a colour", async () => {
        const user = userEvent.setup();
        const unlike = [polymer("A", UBIQUITIN), polymer("B", INSULIN_B)];
        const rule = ruleFor(["A", "B"], "Moorhen");
        const start = rule.multiColourData;
        const { unmount } = renderWithinInstance(
            <MoorhenInstanceProvider menuSystem={mockMenuSystem}>
                <MoorhenColourRuleCard
                    molecule={{ molNo: 0, sequences: unlike, ligands: [], redraw: jest.fn(async () => {}) } as never}
                    index={0}
                    rule={rule}
                    setRuleList={jest.fn()}
                    reversedOrder={false}
                />
            </MoorhenInstanceProvider>
        );
        await user.click(screen.getByRole("button", { name: BUTTON }));
        const toggle = () => screen.getByLabelText("Same sequence, same colour") as HTMLInputElement;
        expect(toggle()).not.toBeChecked();
        expect(toggle()).toBeDisabled();
        await user.click(toggle());
        expect(rule.multiColourData).toBe(start);
        unmount();

        // Chains that share a colour in the same molecule (a rule from a session, say): the switch takes them apart
        const shared = chainColourRule({ molNo: 0, commandCentre: null, getChainNames: () => [] } as never, [
            { chains: ["A", "B"], colour: "#ff0000" },
        ]);
        card(shared, 0, unlike);
        await user.click(screen.getByRole("button", { name: BUTTON }));
        expect(toggle()).toBeChecked();
        expect(toggle()).not.toBeDisabled();
        await user.click(toggle());
        expect(shared.multiColourData).toBe("//A^#ff0000|//B^#ff0000");
        // And now there is nothing to put together
        expect(toggle()).not.toBeChecked();
        expect(toggle()).toBeDisabled();
    });

    test("is not what another multi-colour rule gets", () => {
        const rule = new ColourRule("b-factor", "/*/*/*/*", "#ffffff", null, true, false, "/1/A/1-5^#ff0000");
        rule.setLabel("B-factor");
        card(rule);
        expect(screen.queryByRole("button", { name: BUTTON })).not.toBeInTheDocument();
    });
});
