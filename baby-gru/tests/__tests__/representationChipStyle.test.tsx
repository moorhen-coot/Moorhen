/**
 * The colours of a representation's chip (getChipStyle, in representationChipStyle.ts): those the first of its colour rules
 * gives it - and, of the rule a molecule starts with, which colours every chain (utils/chainColours.ts), the first
 * of the colours of the chains the representation's selection covers.
 */
import { act, render } from "@testing-library/react";
import { Provider } from "react-redux";
import { MoorhenInstanceProvider } from "../../src/InstanceManager";
import { CustomRepresentationChip } from "../../src/components/card/MoleculeCard/RepresentationChip";
import { getChipStyle } from "../../src/components/card/MoleculeCard/representationChipStyle";
import { createMoorhenStore } from "../../src/store/MoorhenReduxStore";
import { hideMolecule, showMolecule } from "../../src/store/moleculesSlice";
import { ColourRule } from "../../src/utils/MoorhenColourRule";
import { MoorhenMolecule } from "../../src/utils/MoorhenMolecule";
import { chainColourRule } from "../../src/utils/chainColours";
import { mockMenuSystem } from "./testUtils";

// The chip asks Coot which of the molecule's residues have no dictionary: none here
jest.mock("../../src/InstanceManager/useMoorhenInstance", () => {
    const actual = jest.requireActual("../../src/InstanceManager/useMoorhenInstance");
    const workerCommand = { get_residue_names_with_no_dictionary: async () => [] };
    return {
        ...actual,
        useMoorhenInstance: () =>
            new Proxy(actual.useMoorhenInstance(), {
                get: (instance, key) => (key === "workerCommand" ? workerCommand : Reflect.get(instance, key)),
            }),
    };
});

const molecule = { molNo: 0, commandCentre: null, getChainNames: () => [] } as never;
const chains = chainColourRule(molecule, [
    { chains: ["A"], colour: "#a08766" },
    { chains: ["B", "C"], colour: "#6ca066" },
    { chains: ["D"], colour: "#6694a0" },
]);
const single = new ColourRule("molecule", "/*/*/*/*", "#102030", null);
const property = new ColourRule("b-factor", "/*/*/*/*", "#ffffff", null, true, false, "//A/1^#ff0000|//A/2^#00ff00");
const GREY = { backgroundColor: "rgba(214, 214, 214, 0.5)", borderColor: "rgb(214, 214, 214)" };

describe("a representation's chip", () => {
    test("of one chain, with the rule that colours every chain: that chain's colour, as a rule of one colour would give", () => {
        expect(getChipStyle([chains], true, false, undefined, "//A")).toEqual({
            backgroundColor: "rgba(160, 135, 102, 0.5)",
            borderColor: "rgb(160, 135, 102)",
        });
        expect(getChipStyle([chains], true, false, undefined, "//C/10-20")).toEqual({
            backgroundColor: "rgba(108, 160, 102, 0.5)",
            borderColor: "rgb(108, 160, 102)",
        });
        expect(getChipStyle([chains], true, false, undefined, "//A")).toEqual(
            getChipStyle([new ColourRule("chain", "//A", "#a08766", null)], true, false, undefined, "//A")
        );
        // Chains that share a colour are one colour
        expect(getChipStyle([chains], true, false, undefined, "//B,C")).toEqual(getChipStyle([chains], true, false, undefined, "//B"));
    });

    test("of several chains: one colour still, the first of theirs in the rule", () => {
        const ofA = { backgroundColor: "rgba(160, 135, 102, 0.5)", borderColor: "rgb(160, 135, 102)" };
        const ofB = { backgroundColor: "rgba(108, 160, 102, 0.5)", borderColor: "rgb(108, 160, 102)" };
        // All chains: the first chain's, as when every chain had a rule and the first rule was the chip's
        expect(getChipStyle([chains], true, false, undefined, "/*/*/*/*:*")).toEqual(ofA);
        expect(getChipStyle([chains], true, false)).toEqual(ofA);
        // Ligands of two chains, a list of chains: the one that comes first in the rule, however they are written
        expect(getChipStyle([chains], true, false, undefined, "/1/D/301(ATP)||/1/B/302(ATP)")).toEqual(ofB);
        expect(getChipStyle([chains], true, false, undefined, "//D,C")).toEqual(ofB);
    });

    test("of a chain the rule has not: the rule's first colour; with no rule, grey", () => {
        expect(getChipStyle([chains], true, false, undefined, "//X")).toEqual({
            backgroundColor: "rgba(160, 135, 102, 0.5)",
            borderColor: "rgb(160, 135, 102)",
        });
        expect(getChipStyle([], true, false, undefined, "//A")).toEqual(GREY);
        expect(getChipStyle(undefined, true, false, undefined, "//A")).toEqual(GREY);
    });

    test("with another first rule, as before: a rule of one colour is its colour, a property a rainbow", () => {
        expect(getChipStyle([single, chains], true, false, undefined, "//A")).toEqual({
            backgroundColor: "rgba(16, 32, 48, 0.5)",
            borderColor: "rgb(16, 32, 48)",
        });
        const rainbow = getChipStyle([property, chains], true, false, undefined, "//A") as Record<string, string>;
        expect(Object.keys(rainbow)).toEqual(["background", "borderColor"]);
        expect(rainbow.background).toMatch(/^linear-gradient\( to right, #264CFF99, .*#A5002199 \)$/);
        expect(rainbow.borderColor).toBe("rgb(214, 214, 214)");
        // The first rule decides, whatever comes after it
        expect(getChipStyle([chains, single], true, false, undefined, "//A")).toEqual(
            getChipStyle([chains], true, false, undefined, "//A")
        );
    });

    test("is fainter when what it stands for is hidden, and takes the theme's text and a width", () => {
        expect(getChipStyle([chains], false, false, undefined, "//A")).toEqual({
            backgroundColor: "rgba(160, 135, 102, 0.1)",
            borderColor: "rgb(160, 135, 102)",
        });
        expect(getChipStyle([single], false, false)).toEqual({ backgroundColor: "rgba(16, 32, 48, 0.1)", borderColor: "rgb(16, 32, 48)" });
        expect((getChipStyle([property], false, false) as Record<string, string>).background).toMatch(/#264CFF33, /);
        expect(getChipStyle([], false, true, "10rem")).toEqual({
            width: "10rem",
            color: "white",
            backgroundColor: "rgba(214, 214, 214, 0.1)",
            borderColor: "rgb(214, 214, 214)",
        });
    });
});

describe("the chip of a representation in a molecule's card", () => {
    /** The chip of a representation with the molecule's own rules, as the card draws it. */
    const chipOf = (cid: string, selectionType: string, shown = true) => {
        const shownMolecule = { molNo: 0, uniqueId: "mol-1", numberOfModels: 1, ligands: [], ligandDicts: {} };
        const representation = {
            uniqueId: `rep ${cid}`,
            style: "CRs",
            cid,
            colourRules: [chains],
            visible: true,
            interfaceOption: { selectionType },
            buildParams: null,
        };
        const store = createMoorhenStore();
        store.dispatch(shown ? showMolecule(shownMolecule as never) : hideMolecule(shownMolecule as never));
        const { container } = render(
            <Provider store={store}>
                <MoorhenInstanceProvider menuSystem={mockMenuSystem}>
                    <CustomRepresentationChip
                        addColourRulesAnchorDivRef={{ current: null }}
                        molecule={shownMolecule as never}
                        representation={representation as never}
                    />
                </MoorhenInstanceProvider>
            </Provider>
        );
        const chip = container.querySelector(".moorhen__representation-chip") as HTMLElement;
        return { name: chip.textContent, colour: chip.style.backgroundColor, border: chip.style.borderColor };
    };

    test("is in the colour of the representation's own chain, not of the molecule's first", () => {
        expect(chipOf("//A", "chain")).toEqual({
            name: "RibbonsChain: A",
            colour: "rgba(160, 135, 102, 0.5)",
            border: "rgb(160, 135, 102)",
        });
        expect(chipOf("//D", "chain")).toEqual({
            name: "RibbonsChain: D",
            colour: "rgba(102, 148, 160, 0.5)",
            border: "rgb(102, 148, 160)",
        });
        // Fainter with its molecule hidden
        expect(chipOf("//D", "chain", false).colour).toBe("rgba(102, 148, 160, 0.1)");
    });

    test("follows the rule: another palette, another colour for the chain, and the chip has it without being drawn again by its card", () => {
        const store = createMoorhenStore();
        const shownMolecule = new MoorhenMolecule({ store, commandCentre: null, paths: { monomerLibraryPath: "" } } as never);
        shownMolecule.molNo = 0;
        shownMolecule.ligands = [];
        // No structure read here: what the chip asks of one is given
        (shownMolecule as unknown as { _numberOfModels: number })._numberOfModels = 1;
        const rule = chainColourRule(shownMolecule, [
            { chains: ["A"], colour: "#a08766" },
            { chains: ["D"], colour: "#6694a0" },
        ]);
        shownMolecule.defaultColourRules = [rule];
        const representation = {
            uniqueId: "rep //D",
            style: "CRs",
            cid: "//D",
            colourRules: shownMolecule.defaultColourRules,
            visible: true,
            interfaceOption: { selectionType: "chain" },
            buildParams: null,
        };
        store.dispatch(showMolecule(shownMolecule as never));
        const { container, unmount } = render(
            <Provider store={store}>
                <MoorhenInstanceProvider menuSystem={mockMenuSystem}>
                    <CustomRepresentationChip
                        addColourRulesAnchorDivRef={{ current: null }}
                        molecule={shownMolecule}
                        representation={representation as never}
                    />
                </MoorhenInstanceProvider>
            </Provider>
        );
        const colour = () => (container.querySelector(".moorhen__representation-chip") as HTMLElement).style.backgroundColor;
        expect(colour()).toBe("rgba(102, 148, 160, 0.5)");

        // As the palette picker does: the rule's colours changed in place
        act(() => rule.setMultiColourData("//A^#ff0000|//D^#0000ff"));
        expect(colour()).toBe("rgba(0, 0, 255, 0.5)");
        // The rule exchanged for another: the molecule's list changes, and the chip is told of that too
        const red = new ColourRule("molecule", "/*/*/*/*", "#ff0000", null);
        red.setParentMolecule(shownMolecule);
        representation.colourRules = [red];
        act(() => {
            shownMolecule.defaultColourRules = [red];
        });
        expect(colour()).toBe("rgba(255, 0, 0, 0.5)");
        act(() => red.setColor("#00ff00"));
        expect(colour()).toBe("rgba(0, 255, 0, 0.5)");

        // A chip taken away listens no more
        const listeners = (shownMolecule as unknown as { colourRulesListeners: Set<() => void> }).colourRulesListeners;
        expect(listeners.size).toBe(1);
        unmount();
        expect(listeners.size).toBe(0);
    });
});
