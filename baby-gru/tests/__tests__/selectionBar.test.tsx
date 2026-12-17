/**
 * The residue selection's bar at the top of the view (.roadmaps/radial-context-menu.md): the
 * selection's wheel laid out flat. It offers what the wheel offers, under the wheel's group names;
 * an item is done to the selection; the card an item opens is put away by the item, and with the
 * selection it was opened for; while an item is at work nothing else can be started; a viewer that
 * cannot edit gets Clear only.
 */
import "@testing-library/jest-dom";
import { act, fireEvent, render, screen } from "@testing-library/react";
import { Provider } from "react-redux";
import { MoorhenInstanceProvider } from "../../src/InstanceManager";
import { MoorhenMenuSystem } from "../../src/components/menu-system/MenuSystem";
import { selectionModel } from "../../src/components/radial-menu/actions/selectionActions";
import { SelectionBar } from "../../src/components/snack-bars/PopupControls/SelectionBar";
import { createMoorhenStore } from "../../src/store/MoorhenReduxStore";
import { setActiveMap, setResidueSelection, setViewOnly } from "../../src/store/generalStatesSlice";
import type { ResidueSelection } from "../../src/store/generalStatesSlice";
import type { MoorhenMap } from "../../src/utils/MoorhenMap";
import type { MoorhenMolecule } from "../../src/utils/MoorhenMolecule";
import "./testUtils";

const mockMolecule = () =>
    ({
        molNo: 0,
        getNeighborResiduesCids: jest.fn(async () => ["//A/1-12/*:*", "//A/30-31/*:*"]),
        getNonSelectedCids: jest.fn(() => ["//A/1-3", "//A/10-99"]),
        drawResidueSelection: jest.fn(async () => {}),
        clearBuffersOfStyle: jest.fn(),
        parseCidIntoSelection: jest.fn(async (): Promise<ResidueSelection | null> => null),
    }) as unknown as MoorhenMolecule & { getNeighborResiduesCids: jest.Mock; drawResidueSelection: jest.Mock };

const rangeOf = (molecule: MoorhenMolecule): ResidueSelection => ({
    molecule,
    first: "/1/A/4/CA",
    second: "/1/A/9/CA",
    cid: "/*/A/4-9/*",
    isMultiCid: false,
    label: "/*/A/4-9/*",
});

const show = (selection: (molecule: MoorhenMolecule) => ResidueSelection | null = rangeOf) => {
    const store = createMoorhenStore();
    const molecule = mockMolecule();
    const made = selection(molecule);
    if (made) store.dispatch(setResidueSelection(made));
    const { container } = render(
        <Provider store={store}>
            <MoorhenInstanceProvider menuSystem={new MoorhenMenuSystem()}>
                <SelectionBar />
            </MoorhenInstanceProvider>
        </Provider>
    );
    /** The bar's groups as "name: item, item" */
    const groups = () =>
        [...container.querySelectorAll(".moorhen__radial-strip-group")].map(
            group =>
                `${group.querySelector(".moorhen__radial-strip-group-label").textContent}: ${[...group.querySelectorAll("button")]
                    .map(item => item.getAttribute("aria-label"))
                    .join(", ")}`
        );
    const card = () => container.querySelector(".moorhen__radial-strip-panel");
    return { store, molecule, container, groups, card };
};

describe("the residue selection's bar", () => {
    it("is not there without a selection", () => {
        const { container } = show(() => null);
        expect(container.querySelector(".moorhen__radial-strip")).toBeNull();
    });

    it("names the selection and offers what its wheel offers, group by group", () => {
        const { store, groups } = show();
        expect(screen.getByText("/*/A/4-9/*")).toBeInTheDocument();
        expect(groups()).toEqual(["Selection: Expand, Invert, Edit…", "Build: Rotate / translate, Copy", "Change: Colour…, Delete"]);
        expect(screen.getByRole("button", { name: "Clear" })).toBeInTheDocument();

        // With a map to fit to, the wheel's top group comes first
        act(() => {
            store.dispatch(setActiveMap({ molNo: 1 } as unknown as MoorhenMap));
        });
        expect(groups()[0]).toBe("Fit to map: Drag atoms, Refine, Rigid-body fit");

        // The same items as the wheel's own model, in its order
        const state = store.getState();
        const selection = state.generalStates.residueSelection;
        const model = selectionModel({ kind: "selection", molecule: selection.molecule, selection, drawnAs: "model" }, state);
        expect(groups()).toEqual(model.groups.map(group => `${group.label}: ${group.items.map(item => item.label).join(", ")}`));
    });

    it("does an item to the selection", async () => {
        const { store, molecule, groups } = show();
        await act(async () => {
            fireEvent.click(screen.getByRole("button", { name: "Expand" }));
        });
        expect(molecule.getNeighborResiduesCids).toHaveBeenCalledWith("/*/A/4-9/*", 7);
        expect(molecule.drawResidueSelection).toHaveBeenCalledWith("//A/1-12/*:*||//A/30-31/*:*");
        expect(store.getState().generalStates.residueSelection.cid).toEqual(["//A/1-12/*:*", "//A/30-31/*:*"]);
        // A selection in pieces is not expanded again, on the wheel or here
        expect(groups()[0]).toBe("Selection: Invert, Edit…");
    });

    it("clears the selection from its round button", async () => {
        const { store, container } = show();
        await act(async () => {
            fireEvent.click(screen.getByRole("button", { name: "Clear" }));
        });
        expect(store.getState().generalStates.residueSelection.molecule).toBeNull();
        expect(container.querySelector(".moorhen__radial-strip")).toBeNull();
    });

    it("opens an item's card under it, put away by the item, by Escape and with the selection", async () => {
        const { store, molecule, card } = show();
        const edit = () => screen.getByRole("button", { name: "Edit…" });
        const open = () =>
            act(async () => {
                fireEvent.click(edit());
            });

        await open();
        expect(card()).not.toBeNull();
        expect(edit()).toHaveClass("open");
        // Clicked again, the item puts its card away
        await open();
        expect(card()).toBeNull();

        await open();
        fireEvent.keyDown(document, { key: "Escape" });
        expect(card()).toBeNull();

        // A card is about the selection it was opened for
        await open();
        act(() => {
            store.dispatch(setResidueSelection({ ...rangeOf(molecule), cid: "/*/A/20-25/*", label: "/*/A/20-25/*" }));
        });
        expect(card()).toBeNull();
    });

    it("starts nothing else while an item is at work", async () => {
        const { molecule } = show();
        let finish: (pieces: string[]) => void;
        molecule.getNeighborResiduesCids.mockImplementation(() => new Promise<string[]>(resolve => (finish = resolve)));
        await act(async () => {
            fireEvent.click(screen.getByRole("button", { name: "Expand" }));
        });
        expect(screen.getByRole("button", { name: "Expand" })).toHaveClass("running");
        expect(screen.getByRole("button", { name: "Invert" })).toBeDisabled();
        expect(screen.getByRole("button", { name: "Clear" })).toBeDisabled();

        await act(async () => {
            finish(["//A/1-12/*:*"]);
        });
        expect(screen.getByRole("button", { name: "Invert" })).toBeEnabled();
    });

    it("gives a viewer that cannot edit the name and Clear only", () => {
        const { store, container, groups } = show();
        act(() => {
            store.dispatch(setViewOnly(true));
        });
        expect(groups()).toEqual([]);
        expect([...container.querySelectorAll("button")].map(item => item.getAttribute("aria-label"))).toEqual(["Clear"]);
        expect(screen.getByText("/*/A/4-9/*")).toBeInTheDocument();
    });
});
