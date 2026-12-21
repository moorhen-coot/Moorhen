/**
 * The colours of "colour by secondary structure" as the user sets them: the button that opens a colour for each
 * class of residue and the presets, on a colour rule's card and in the representation dialog's colour settings.
 */
import "@testing-library/jest-dom";
import { fireEvent, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import * as fs from "fs";
import * as path from "path";
import { useRef, useState } from "react";
import { MoorhenInstanceProvider } from "../../src/InstanceManager";
import { MoorhenColourRuleCard } from "../../src/components/card/MoleculeCard/ColourRuleCard";
import { MoorhenModifyColourRulesCard } from "../../src/components/card/MoleculeCard/ModifyColourRulesCard";
import { SecondaryStructureColourButton } from "../../src/components/card/MoleculeCard/SecondaryStructureColourButton";
import { AddCustomRepresentationCard } from "../../src/components/card/MoleculeCard/addRepresentation/AddRepresentationCard";
import { ColourSettingsSection } from "../../src/components/card/MoleculeCard/addRepresentation/components/ColourSettingsSection";
import { ColourRule } from "../../src/utils/MoorhenColourRule";
import { MoleculeRepresentation } from "../../src/utils/Representation/MoorhenMoleculeRepresentation";
import {
    SECONDARY_STRUCTURE_COLOUR_PRESETS,
    type SecondaryStructureColours,
    defaultSecondaryStructureColours,
} from "../../src/utils/secondaryStructure/secondaryStructureColours";
import { mockMenuSystem, renderWithinInstance } from "./testUtils";

const BUTTON = "Secondary structure colours";
/** The colours the button shows: it is a swatch of them, one bar each. */
const buttonColours = () =>
    (Array.from(screen.getByRole("button", { name: BUTTON }).children) as HTMLElement[]).map(bar => bar.style.backgroundColor);
const CLASSES: [keyof SecondaryStructureColours, string][] = [
    ["alphaHelix", "α-helix colour"],
    ["strand", "β-strand colour"],
    ["helix310", "3-10 helix colour"],
    ["piHelix", "π-helix colour"],
    ["other", "Other colour"],
];
const preset = (name: string) => SECONDARY_STRUCTURE_COLOUR_PRESETS.find(p => p.name === name)!.colours;
const rgb = (hex: string) => `rgb(${[1, 3, 5].map(i => parseInt(hex.slice(i, i + 2), 16)).join(", ")})`;
const render = (component: React.ReactNode) =>
    renderWithinInstance(<MoorhenInstanceProvider menuSystem={mockMenuSystem}>{component}</MoorhenInstanceProvider>);

/** The colour each class's swatch shows in the open popover. */
const swatches = () =>
    Object.fromEntries(CLASSES.map(([key], index) => [key, screen.getByTestId(`multi-colour-${index}`).style.backgroundColor]));
const shown = (colours: SecondaryStructureColours) => Object.fromEntries(CLASSES.map(([key]) => [key, rgb(colours[key])]));

/** The button with its colours held as a caller holds them. */
const Held = (props: { initial: SecondaryStructureColours | null; onChange: (colours: SecondaryStructureColours) => void }) => {
    const [colours, setColours] = useState(props.initial);
    return (
        <SecondaryStructureColourButton
            colours={colours}
            onChange={next => {
                props.onChange(next);
                setColours(next);
            }}
        />
    );
};

describe("the secondary structure colours button", () => {
    test("opens a colour for each class of residue and the presets, showing the default colours when given none", async () => {
        const user = userEvent.setup();
        const onChange = jest.fn();
        render(<Held initial={null} onChange={onChange} />);
        expect(screen.queryByRole("radio")).not.toBeInTheDocument();
        await user.click(screen.getByRole("button", { name: BUTTON }));

        const radios = screen.getAllByRole("radio");
        expect(radios.map(radio => radio.getAttribute("aria-label"))).toEqual(CLASSES.map(([, label]) => label));
        expect(radios.map(radio => radio.textContent)).toEqual(["α-helix", "β-strand", "3-10 helix", "π-helix", "Other"]);
        expect(swatches()).toEqual(shown(defaultSecondaryStructureColours()));
        // The alpha helix's colour is the one in the picker to begin with
        expect(screen.getByRole("radio", { name: "α-helix colour" })).toBeChecked();
        expect(screen.getAllByRole("radio", { checked: true }).length).toBe(1);
        expect((screen.getByLabelText("Hex input") as HTMLInputElement).value.toLowerCase()).toBe("d13d42");

        // Every preset, the default one marked as the one in use
        const presets = SECONDARY_STRUCTURE_COLOUR_PRESETS.map(p => screen.getByRole("button", { name: `${p.name} colours` }));
        expect(presets.length).toBe(10);
        expect(presets.map(button => button.getAttribute("aria-pressed"))).toEqual(["true", ...Array(9).fill("false")]);
        expect(presets[0]).toHaveTextContent("Moorhen");
        // The presets are credited, in one line
        expect(screen.getAllByText(/BirdBrewer/).length).toBe(1);
        expect(screen.getByText(/BirdBrewer/)).toHaveTextContent("github.com/lauriebelch/BirdBrewer (with extra moorhen!)");
        expect(screen.queryByText(/photograph/)).not.toBeInTheDocument();
        // Nothing changes for being looked at
        expect(onChange).not.toHaveBeenCalled();
    });

    test("a preset gives its colours, all five", async () => {
        const user = userEvent.setup();
        const onChange = jest.fn();
        render(<Held initial={null} onChange={onChange} />);
        await user.click(screen.getByRole("button", { name: BUTTON }));
        await user.click(screen.getByRole("button", { name: "Kingfisher colours" }));
        expect(onChange).toHaveBeenCalledTimes(1);
        expect(onChange).toHaveBeenLastCalledWith(preset("Kingfisher"));
        // A copy: the caller's colours are not the preset itself
        expect(onChange.mock.calls[0][0]).not.toBe(preset("Kingfisher"));
        expect(swatches()).toEqual(shown(preset("Kingfisher")));
        expect(screen.getByRole("button", { name: "Kingfisher colours" })).toHaveAttribute("aria-pressed", "true");
        expect(screen.getByRole("button", { name: "Moorhen colours" })).toHaveAttribute("aria-pressed", "false");
        await user.click(screen.getByRole("button", { name: "Mandarin colours" }));
        expect(onChange).toHaveBeenLastCalledWith(preset("Mandarin"));
        expect(screen.getAllByRole("button", { pressed: true }).map(button => button.getAttribute("aria-label"))).toEqual([
            "Mandarin colours",
        ]);
    });

    test.each(CLASSES)("the picker changes the colour of the class chosen (%s), and of no other", async (key, label) => {
        const user = userEvent.setup();
        const onChange = jest.fn();
        render(<Held initial={preset("Mandarin")} onChange={onChange} />);
        await user.click(screen.getByRole("button", { name: BUTTON }));
        await user.click(screen.getByRole("radio", { name: label }));
        expect(screen.getAllByRole("radio", { checked: true }).map(radio => radio.getAttribute("aria-label"))).toEqual([label]);
        // The picker shows that class's colour
        const hex = screen.getByLabelText("Hex input") as HTMLInputElement;
        expect(`#${hex.value.toLowerCase()}`).toBe(preset("Mandarin")[key]);
        expect(onChange).not.toHaveBeenCalled();
        fireEvent.change(hex, { target: { value: "12AB34" } });
        expect(onChange).toHaveBeenLastCalledWith({ ...preset("Mandarin"), [key]: "#12ab34" });
        expect(swatches()).toEqual({ ...shown(preset("Mandarin")), [key]: "rgb(18, 171, 52)" });
        // No longer a preset's colours
        expect(screen.queryAllByRole("button", { pressed: true })).toEqual([]);
    });

    test("the button is the five colours in the classes' order, and no icon", async () => {
        const user = userEvent.setup();
        const { container } = render(<Held initial={preset("Kingfisher")} onChange={jest.fn()} />);
        expect(container.querySelectorAll("button").length).toBe(1);
        expect(container.querySelector("svg, img")).toBeNull();
        expect(buttonColours()).toEqual(CLASSES.map(([key]) => rgb(preset("Kingfisher")[key])));
        await user.click(screen.getByRole("button", { name: BUTTON }));
        await user.click(screen.getByRole("button", { name: "Mandarin colours" }));
        expect(buttonColours()).toEqual(CLASSES.map(([key]) => rgb(preset("Mandarin")[key])));
    });

    test("the button shows the default colours when given none", () => {
        render(<Held initial={null} onChange={jest.fn()} />);
        expect(buttonColours()).toEqual(CLASSES.map(([key]) => rgb(defaultSecondaryStructureColours()[key])));
    });
});

/** As much of a molecule as a rule's card asks of it. */
const moleculeWith = () => {
    const molecule = { molNo: 0, redraw: jest.fn(async () => {}) };
    return molecule;
};
type CardMolecule = Parameters<typeof MoorhenColourRuleCard>[0]["molecule"];

const ruleOf = (type: "secondary-structure" | "b-factor" | "property", propertyType?: string) => {
    const rule = new ColourRule(type, "/*/*/*/*", "#ffffff", null, true);
    if (propertyType) rule.propertyType = propertyType as never;
    rule.setLabel("Secondary struct.");
    return rule;
};

describe("a colour rule's card", () => {
    const card = (rule: ColourRule, molecule = moleculeWith()) => {
        const view = render(
            <MoorhenColourRuleCard
                molecule={molecule as unknown as CardMolecule}
                index={0}
                rule={rule}
                setRuleList={jest.fn()}
                reversedOrder={false}
            />
        );
        return { ...view, molecule };
    };

    test("of a secondary structure rule shows the rule's colours and sets them, redrawing the molecule", async () => {
        const user = userEvent.setup();
        const rule = ruleOf("secondary-structure");
        const { molecule } = card(rule);
        expect(buttonColours()).toEqual(Object.values(shown(defaultSecondaryStructureColours())));
        await user.click(screen.getByRole("button", { name: BUTTON }));
        expect(rule.secondaryStructureColours).toBeNull();
        expect(molecule.redraw).not.toHaveBeenCalled();

        await user.click(screen.getByRole("button", { name: "Kingfisher colours" }));
        expect(rule.secondaryStructureColours).toEqual(preset("Kingfisher"));
        await waitFor(() => expect(molecule.redraw).toHaveBeenCalledTimes(1));
        expect(buttonColours()).toEqual(Object.values(shown(preset("Kingfisher"))));

        await user.click(screen.getByRole("radio", { name: "β-strand colour" }));
        fireEvent.change(screen.getByLabelText("Hex input"), { target: { value: "00ff00" } });
        expect(rule.secondaryStructureColours).toEqual({ ...preset("Kingfisher"), strand: "#00ff00" });
        await waitFor(() => expect(molecule.redraw).toHaveBeenCalledTimes(2));
    });

    test("of a rule with its own colours (a restored session) shows those", async () => {
        const user = userEvent.setup();
        const rule = ruleOf("secondary-structure");
        rule.setSecondaryStructureColours(preset("Pheasant"));
        card(rule);
        expect(buttonColours()).toEqual(Object.values(shown(preset("Pheasant"))));
        await user.click(screen.getByRole("button", { name: BUTTON }));
        expect(screen.getByRole("button", { name: "Pheasant colours" })).toHaveAttribute("aria-pressed", "true");
    });

    test("many changes while a redraw is under way make one more redraw, with the last colours", async () => {
        const user = userEvent.setup();
        const rule = ruleOf("secondary-structure");
        const molecule = moleculeWith();
        const finish: (() => void)[] = [];
        molecule.redraw = jest.fn(() => new Promise<void>(resolve => finish.push(resolve)));
        card(rule, molecule);
        await user.click(screen.getByRole("button", { name: BUTTON }));
        for (const name of ["Kingfisher", "Mandarin", "Parakeet", "Kestrel"])
            await user.click(screen.getByRole("button", { name: `${name} colours` }));
        expect(molecule.redraw).toHaveBeenCalledTimes(1);
        expect(rule.secondaryStructureColours).toEqual(preset("Kestrel"));
        finish[0]();
        await waitFor(() => expect(molecule.redraw).toHaveBeenCalledTimes(2));
        finish[1]();
        await new Promise(resolve => setTimeout(resolve, 20));
        expect(molecule.redraw).toHaveBeenCalledTimes(2);
    });

    test("of another rule has no such button", () => {
        card(ruleOf("b-factor"));
        expect(screen.queryByRole("button", { name: BUTTON })).not.toBeInTheDocument();
    });

    test("of a secondary structure rule made the old way (a property rule) has it too", () => {
        card(ruleOf("property", "secondary-structure"));
        expect(screen.getByRole("button", { name: BUTTON })).toBeInTheDocument();
    });
});

describe("the representation dialog's colour settings", () => {
    const Section = (props: {
        colourMode: string;
        initial: SecondaryStructureColours | null;
        onColours: (c: SecondaryStructureColours) => void;
    }) => {
        const [colours, setColours] = useState(props.initial);
        const [colourMode, setColourMode] = useState(props.colourMode);
        const ncsColourRuleRef = useRef<ColourRule | null>(null);
        return (
            <ColourSettingsSection
                useDefaultColours={false}
                setUseDefaultColours={() => {}}
                applyColourToNonCarbonAtoms={false}
                setApplyColourToNonCarbonAtoms={() => {}}
                colourMode={colourMode}
                setColourMode={setColourMode}
                colour="#47d65f"
                setColour={() => {}}
                nonCustomOpacity={1}
                setNonCustomOpacity={() => {}}
                viewDependentTransparency={false}
                setViewDependentTransparency={() => {}}
                representationStyle="CRs"
                mode="add"
                molecule={{ molNo: 0, representations: [] } as never}
                urlPrefix=""
                ncsColourRuleRef={ncsColourRuleRef}
                secondaryStructureColours={colours}
                setSecondaryStructureColours={next => {
                    props.onColours(next);
                    setColours(next);
                }}
            />
        );
    };

    test("offer the secondary structure colours when colouring by secondary structure, and not otherwise", async () => {
        const user = userEvent.setup();
        const onColours = jest.fn();
        const { container } = render(<Section colourMode="custom" initial={null} onColours={onColours} />);
        expect(screen.queryByRole("button", { name: BUTTON })).not.toBeInTheDocument();
        const mode = Array.from(container.querySelectorAll("select")).find(select =>
            Array.from(select.options).some(option => option.value === "secondary-structure")
        )!;
        await user.selectOptions(mode, "secondary-structure");
        await user.click(screen.getByRole("button", { name: BUTTON }));
        expect(swatches()).toEqual(shown(defaultSecondaryStructureColours()));
        await user.click(screen.getByRole("button", { name: "Shoveller colours" }));
        expect(onColours).toHaveBeenLastCalledWith(preset("Shoveller"));
        expect(swatches()).toEqual(shown(preset("Shoveller")));
        expect(buttonColours()).toEqual(Object.values(shown(preset("Shoveller"))));
        await user.selectOptions(mode, "b-factor");
        expect(screen.queryByRole("button", { name: BUTTON })).not.toBeInTheDocument();
    });

    test("show the colours the representation has when it is edited", async () => {
        const user = userEvent.setup();
        render(<Section colourMode="secondary-structure" initial={preset("GreatTit")} onColours={jest.fn()} />);
        await user.click(screen.getByRole("button", { name: BUTTON }));
        expect(swatches()).toEqual(shown(preset("GreatTit")));
        expect(screen.getByRole("button", { name: "GreatTit colours" })).toHaveAttribute("aria-pressed", "true");
    });
});

describe("the molecule's colour rules", () => {
    /** Ubiquitin's backbone as a molecule's atom list. */
    const ubiquitin = () => {
        const f = JSON.parse(fs.readFileSync(path.join(__dirname, "fixtures", "secondaryStructure", "1ubq.json"), "utf8"));
        const atoms: object[] = [];
        f.residues.forEach(([chain, resNo, resName]: [string, string, string], i: number) => {
            for (const name of ["N", "CA", "C", "O"]) {
                const p = f.coordinates[name][i];
                if (p)
                    atoms.push({
                        x: p[0],
                        y: p[1],
                        z: p[2],
                        name,
                        element: name[0],
                        mol_name: "1",
                        chain_id: chain,
                        res_no: resNo,
                        res_name: resName,
                    });
            }
        });
        return atoms;
    };

    test("a rule added for secondary structure is one by name, worked out from the molecule, and still one after a session", async () => {
        const user = userEvent.setup();
        const atoms = ubiquitin();
        const representation = {
            useDefaultColourRules: true,
            visible: true,
            recolour: jest.fn(async () => true),
            redraw: jest.fn(async () => {}),
        };
        const molecule = {
            molNo: 0,
            sequences: [],
            numberOfModels: 1,
            defaultColourRules: [] as ColourRule[],
            representations: [representation],
            fetchDefaultColourRules: jest.fn(async () => {}),
            gemmiAtomsForCid: jest.fn(async () => atoms),
            redraw: jest.fn(async () => {}),
        };
        const { container } = render(<MoorhenModifyColourRulesCard molecule={molecule as never} />);
        const select = (value: string) =>
            Array.from(container.querySelectorAll("select")).find(element =>
                Array.from(element.options).some(option => option.value === value)
            )!;
        await user.selectOptions(select("property"), "property");
        await user.selectOptions(select("secondary-structure"), "secondary-structure");
        await user.click(screen.getByRole("button", { name: "Add rule" }));

        await waitFor(() => expect(molecule.defaultColourRules.length).toBe(1));
        const [rule] = molecule.defaultColourRules;
        expect(rule.ruleType).toBe("secondary-structure");
        expect(rule.isSecondaryStructureRule).toBe(true);
        expect(rule.isMultiColourRule).toBe(true);
        expect(rule.label).toBe("Secondary struct.");
        expect(rule.multiColourData.split("|").slice(0, 4)).toEqual([
            "/*/*/*/*^#262a35",
            "/1/A/2-7^#e2c032",
            "/1/A/12-16^#e2c032",
            "/1/A/23-34^#d13d42",
        ]);
        await waitFor(() => expect(representation.recolour).toHaveBeenCalled());

        // Its card has the colours button, and the colours it sets are the rule's
        await user.click(await screen.findByRole("button", { name: BUTTON }));
        await user.click(screen.getByRole("button", { name: "Kingfisher colours" }));
        expect(rule.secondaryStructureColours).toEqual(preset("Kingfisher"));
        await waitFor(() => expect(molecule.redraw).toHaveBeenCalled());

        // Saved and restored (a session), it is the same rule: by secondary structure, in its colours, following its molecule
        const restored = ColourRule.initFromString(JSON.stringify(rule.objectify()), null, molecule as never);
        expect(restored.isSecondaryStructureRule).toBe(true);
        expect(restored.secondaryStructureColours).toEqual(preset("Kingfisher"));
        expect(await restored.update()).toBe(true);
        expect(restored.multiColourData).toContain(`/1/A/23-34^${preset("Kingfisher").alphaHelix}`);
    });

    test("a rule added for another property is named by it too", async () => {
        const user = userEvent.setup();
        const molecule = {
            molNo: 0,
            sequences: [],
            numberOfModels: 1,
            defaultColourRules: [] as ColourRule[],
            representations: [],
            fetchDefaultColourRules: jest.fn(async () => {}),
            // Jones' rainbow asks only for the sequences
            gemmiAtomsForCid: jest.fn(async () => []),
            redraw: jest.fn(async () => {}),
        };
        const { container } = render(<MoorhenModifyColourRulesCard molecule={molecule as never} />);
        const select = (value: string) =>
            Array.from(container.querySelectorAll("select")).find(element =>
                Array.from(element.options).some(option => option.value === value)
            )!;
        await user.selectOptions(select("property"), "property");
        await user.selectOptions(select("jones-rainbow"), "jones-rainbow");
        await user.click(screen.getByRole("button", { name: "Add rule" }));
        await waitFor(() => expect(molecule.defaultColourRules.length).toBe(1));
        const [rule] = molecule.defaultColourRules;
        expect(rule.ruleType).toBe("jones-rainbow");
        expect(rule.isSecondaryStructureRule).toBe(false);
        expect(rule.label).toBe("Jones-Rainbow");
        expect(screen.queryByRole("button", { name: BUTTON })).not.toBeInTheDocument();
        const restored = ColourRule.initFromString(JSON.stringify(rule.objectify()), null, molecule as never);
        expect(restored.propertyType).toBe("jones-rainbow");
    });
});

describe("the representation dialog", () => {
    // jsdom has no structuredClone, which reading a representation's parameters uses on plain data
    const hadStructuredClone = "structuredClone" in globalThis;
    beforeAll(() => {
        if (!hadStructuredClone) globalThis.structuredClone = (value: unknown) => JSON.parse(JSON.stringify(value));
    });
    afterAll(() => {
        if (!hadStructuredClone) delete (globalThis as { structuredClone?: unknown }).structuredClone;
    });
    const moleculeFor = (representations: MoleculeRepresentation[] = []) => ({
        molNo: 0,
        sequences: [],
        ligands: [],
        representations,
        commandCentre: null,
        defaultM2tParams: {},
        defaultBondOptions: {},
        gemmiAtomsForCid: jest.fn(async () => []),
    });
    afterEach(() => jest.restoreAllMocks());

    test("creates a representation coloured by secondary structure in the colours chosen", async () => {
        const user = userEvent.setup();
        const created = { uniqueId: "new", style: "CBs" };
        const create = jest.spyOn(MoleculeRepresentation, "create").mockResolvedValue(created as never);
        const molecule = moleculeFor();
        const { container } = render(<AddCustomRepresentationCard molecule={molecule as never} urlPrefix="" mode="add" />);
        await user.click(screen.getByLabelText("Apply general colour settings"));
        const mode = Array.from(container.querySelectorAll("select")).find(select =>
            Array.from(select.options).some(option => option.value === "secondary-structure")
        )!;
        await user.selectOptions(mode, "secondary-structure");
        await user.click(screen.getByRole("button", { name: BUTTON }));
        await user.click(screen.getByRole("button", { name: "Parakeet colours" }));
        await user.click(screen.getByRole("button", { name: "Create" }));
        await waitFor(() => expect(create).toHaveBeenCalledTimes(1));
        expect(create.mock.calls[0][0]).toMatchObject({
            molecule,
            colourMode: "secondary-structure",
            useDefaultColours: false,
            secondaryStructureColours: preset("Parakeet"),
        });
    });

    test("creates one in the default colours when none were chosen", async () => {
        const user = userEvent.setup();
        const create = jest.spyOn(MoleculeRepresentation, "create").mockResolvedValue({ uniqueId: "new", style: "CBs" } as never);
        const { container } = render(<AddCustomRepresentationCard molecule={moleculeFor() as never} urlPrefix="" mode="add" />);
        await user.click(screen.getByLabelText("Apply general colour settings"));
        const mode = Array.from(container.querySelectorAll("select")).find(select =>
            Array.from(select.options).some(option => option.value === "secondary-structure")
        )!;
        await user.selectOptions(mode, "secondary-structure");
        await user.click(screen.getByRole("button", { name: "Create" }));
        await waitFor(() => expect(create).toHaveBeenCalledTimes(1));
        expect(create.mock.calls[0][0].colourMode).toBe("secondary-structure");
        expect(create.mock.calls[0][0].secondaryStructureColours).toBeNull();
    });

    test("edits a representation showing its colours, and applies the ones chosen", async () => {
        const user = userEvent.setup();
        const representation = new MoleculeRepresentation("CRs", "/*/*/*/*", null);
        const rule = new ColourRule("secondary-structure", "/*/*/*/*:*", "#ffffff", null, true);
        rule.setSecondaryStructureColours(preset("Kingfisher"));
        representation.colourRules = [rule];
        representation.useDefaultColourRules = false;
        representation.buildParams = { ...representation.buildParams, ruleType: "molecule", colourMode: "secondary-structure" } as never;
        const molecule = moleculeFor([representation]);
        representation.parentMolecule = molecule as never;
        const edit = jest.spyOn(representation, "edit").mockImplementation(() => {});
        render(<AddCustomRepresentationCard molecule={molecule as never} urlPrefix="" mode="edit" representation={representation} />);

        await user.click(screen.getByRole("button", { name: BUTTON }));
        expect(swatches()).toEqual(shown(preset("Kingfisher")));
        // Applied as it is: the colours it has
        await user.click(screen.getByRole("button", { name: "Apply" }));
        await waitFor(() => expect(edit).toHaveBeenCalledTimes(1));
        expect(edit.mock.calls[0][0]).toMatchObject({ colourMode: "secondary-structure", secondaryStructureColours: preset("Kingfisher") });
        // Nothing is changed before Apply
        expect(rule.secondaryStructureColours).toEqual(preset("Kingfisher"));
        if (!screen.queryByRole("button", { name: "Kestrel colours" })) await user.click(screen.getByRole("button", { name: BUTTON }));
        await user.click(screen.getByRole("button", { name: "Kestrel colours" }));
        expect(rule.secondaryStructureColours).toEqual(preset("Kingfisher"));
        expect(edit).toHaveBeenCalledTimes(1);
        await user.click(screen.getByRole("button", { name: "Apply" }));
        await waitFor(() => expect(edit).toHaveBeenCalledTimes(2));
        expect(edit.mock.calls[1][0].secondaryStructureColours).toEqual(preset("Kestrel"));
    });
});
