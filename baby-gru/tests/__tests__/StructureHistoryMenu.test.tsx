/*
 * The History entry of the main menu (components/menu-system/StructureHistoryMenu.tsx): the steps of the
 * instance's structure history, the latest first, with undo, redo and a click to go to a step. What the history
 * itself does is in structureHistory.test.ts; here it is stood in for.
 */
import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { Provider } from "react-redux";
import { MoorhenInstance, MoorhenInstanceProvider } from "@/InstanceManager";
import { StructureHistory, type StructureHistoryStep } from "@/InstanceManager/StructureHistory";
import { MoorhenMenuSystem } from "@/components/menu-system/MenuSystem";
import { MoorhenStructureHistoryMenu } from "@/components/menu-system/StructureHistoryMenu";
import { createMoorhenStore } from "@/store/MoorhenReduxStore";
import "./testUtils";

const step = (
    id: number,
    undone: boolean,
    commands: string[],
    removed: number,
    first: string,
    details: string = null
): StructureHistoryStep => ({
    id,
    moleculeUid: "uid-1",
    commands,
    details,
    residues: { changed: 0, added: 0, removed, first, last: first },
    atoms: 4,
    undone,
});

/** The menu, with the instance's history made to hold `steps`; a redrawn molecule for whatever is undone */
const renderMenu = (steps: StructureHistoryStep[]) => {
    const molecule = { name: "5a3h", molNo: 0, redraw: jest.fn().mockResolvedValue(undefined) };
    jest.spyOn(StructureHistory.prototype, "steps", "get").mockReturnValue(steps);
    jest.spyOn(MoorhenInstance.prototype, "getMolecule").mockReturnValue(molecule as never);
    const undo = jest.spyOn(StructureHistory.prototype, "undo").mockResolvedValue(molecule as never);
    const redo = jest.spyOn(StructureHistory.prototype, "redo").mockResolvedValue(null);
    const goTo = jest.spyOn(StructureHistory.prototype, "goTo").mockResolvedValue([molecule as never]);
    render(
        <Provider store={createMoorhenStore()}>
            <MoorhenInstanceProvider menuSystem={new MoorhenMenuSystem()}>
                <MoorhenStructureHistoryMenu />
            </MoorhenInstanceProvider>
        </Provider>
    );
    return { molecule, undo, redo, goTo };
};

afterEach(() => jest.restoreAllMocks());

test("the main menu has a History entry, just above Preferences", () => {
    const labels = Object.values(new MoorhenMenuSystem().mainMenuMap).map(entry => entry.label);
    expect(labels.slice(0, 3)).toEqual(["File", "Edit", "Refine"]);
    expect(labels.indexOf("History")).toBe(labels.indexOf("Preferences") - 1);
});

test("with no change made, there is nothing to undo or redo", () => {
    renderMenu([]);
    expect(screen.getByText("No change to undo")).toBeTruthy();
    expect((screen.getByLabelText("Undo") as HTMLButtonElement).disabled).toBe(true);
    expect((screen.getByLabelText("Redo") as HTMLButtonElement).disabled).toBe(true);
    expect(screen.queryByText("Before these changes")).toBeNull();
});

test("the steps are listed latest first, with the last one done marked, and those undone told apart", () => {
    renderMenu([
        step(1, false, ["delete_using_cid"], 1, "A/10"),
        step(2, false, ["flipPeptide_cid"], 0, "A/100"),
        step(3, true, ["structure edit"], 1, "B/1"),
    ]);
    expect(screen.getByText("2 of 3 changes")).toBeTruthy();
    const rows = screen.getAllByRole("button").filter(button => button.textContent.includes("5a3h"));
    expect(rows.map(row => row.textContent)).toEqual([
        "5a3h · structure editB/1 removed",
        "5a3h · flipPeptide cidno residue changed",
        "5a3h · delete using cidA/10 removed",
    ]);
    expect(rows.map(row => row.getAttribute("aria-current"))).toEqual([null, "true", null]);
    expect(rows.map(row => row.getAttribute("aria-label").split(":")[0])).toEqual(["Redo up to", "Undo back to", "Undo back to"]);
    expect((screen.getByLabelText("Undo") as HTMLButtonElement).disabled).toBe(false);
    expect((screen.getByLabelText("Redo") as HTMLButtonElement).disabled).toBe(false);
});

test("a step given by a program shows what the program said of it under the residues", () => {
    renderMenu([
        step(1, false, ["servalcat refine"], 0, "A/1"),
        step(2, false, ["servalcat refine"], 0, "A/1", "Rwork 0.1982, Rfree 0.2415"),
    ]);
    const rows = screen.getAllByRole("button").filter(button => button.textContent.includes("5a3h"));
    expect(rows.map(row => row.textContent)).toEqual([
        "5a3h · servalcat refineno residue changedRwork 0.1982, Rfree 0.2415",
        "5a3h · servalcat refineno residue changed",
    ]);
    expect(rows[0].getAttribute("aria-label")).toBe("Undo back to: 5a3h, servalcat refine, no residue changed, Rwork 0.1982, Rfree 0.2415");
});

test("a click on a step goes to it, and the molecules that changed are drawn again", async () => {
    const { goTo, molecule } = renderMenu([
        step(1, false, ["delete_using_cid"], 1, "A/10"),
        step(2, false, ["delete_using_cid"], 1, "A/20"),
    ]);
    act(() => {
        fireEvent.click(screen.getByText("A/10 removed"));
    });
    await waitFor(() => expect(molecule.redraw).toHaveBeenCalledTimes(1));
    expect(goTo).toHaveBeenCalledWith(1);

    act(() => {
        fireEvent.click(screen.getByText("Before these changes"));
    });
    await waitFor(() => expect(molecule.redraw).toHaveBeenCalledTimes(2));
    expect(goTo).toHaveBeenLastCalledWith(null);
});

test("undo and redo step through the history; nothing is drawn when nothing was undone", async () => {
    const { undo, redo, molecule } = renderMenu([
        step(1, false, ["delete_using_cid"], 1, "A/10"),
        step(2, true, ["delete_using_cid"], 1, "A/20"),
    ]);
    act(() => {
        fireEvent.click(screen.getByLabelText("Undo"));
    });
    await waitFor(() => expect(molecule.redraw).toHaveBeenCalledTimes(1));
    expect(undo).toHaveBeenCalledTimes(1);

    act(() => {
        fireEvent.click(screen.getByLabelText("Redo"));
    });
    await waitFor(() => expect(redo).toHaveBeenCalledTimes(1));
    expect(molecule.redraw).toHaveBeenCalledTimes(1);
});
