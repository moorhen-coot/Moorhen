/*
 * The ligand list warns about a ligand whose dictionary is a minimal description (atoms and bonds,
 * no angles: from a small-molecule CIF, a SMILES string...): it can be drawn, not refined. From the
 * `minimal` flag of the dictionary's record (see minimalDictionary.test.ts), that of the dictionary
 * Coot uses for the molecule: the one read for it, else the one read for every molecule.
 */
import { act, render, screen } from "@testing-library/react";
import { Provider } from "react-redux";
import { MoorhenInstanceProvider } from "@/InstanceManager";
import { LigandListCard } from "@/components/card/LigandListCard/LigandListCard";
import { MoorhenMenuSystem } from "@/components/menu-system/MenuSystem";
import { createMoorhenStore } from "@/store/MoorhenReduxStore";
import { addDictionaries } from "@/store/dictionariesSlice";
import { addMoleculeList, setMoleculeRecords } from "@/store/moleculesSlice";
import "./testUtils";

const ligand = (resName: string, resNum: string) => ({
    resName,
    chainName: "A",
    resNum,
    modelName: "1",
    cid: `/1/A/${resNum}(${resName})`,
});

// A model with two ligands: glucose and a compound called LIG
const molecule = {
    uniqueId: "mol-1",
    molNo: 0,
    name: "model",
    ligands: [ligand("BGC", "301"), ligand("LIG", "302")],
    representations: [],
    ligandDicts: {},
} as any;

const renderList = () => {
    const store = createMoorhenStore();
    store.dispatch(addMoleculeList([molecule]));
    store.dispatch(
        setMoleculeRecords([{ uniqueId: molecule.uniqueId, isLigandOnly: false, ligands: molecule.ligands, missingDictionaries: [] }])
    );
    render(
        <Provider store={store}>
            <MoorhenInstanceProvider menuSystem={new MoorhenMenuSystem()}>
                <LigandListCard molecules={[molecule]} />
            </MoorhenInstanceProvider>
        </Provider>
    );
    /** The names of the rows that carry the warning */
    const warned = () =>
        screen
            .queryAllByText("Minimal dictionary")
            .map(warning => warning.closest(".moorhen__ligand-list-row")?.querySelector(".moorhen__ligand-list-row-name")?.textContent);
    return { store, warned };
};

test("a ligand with a minimal dictionary is marked, one with a full dictionary is not", () => {
    const { store, warned } = renderList();
    expect(screen.getByText("BGC A/301")).toBeTruthy();
    expect(warned()).toEqual([]);

    act(() => {
        store.dispatch(
            addDictionaries([
                { compId: "BGC", content: "data_comp_BGC", moleculeUid: null },
                { compId: "LIG", content: "data_comp_LIG", moleculeUid: null, minimal: true },
            ])
        );
    });
    expect(warned()).toEqual(["LIG A/302"]);
    // Not the warning of a ligand with no dictionary at all
    expect(screen.queryByText("No dictionary")).toBeNull();
});

test("the warning goes when a full dictionary is read for that compound", () => {
    const { store, warned } = renderList();
    act(() => {
        store.dispatch(addDictionaries([{ compId: "LIG", content: "data_comp_LIG", moleculeUid: null, minimal: true }]));
    });
    expect(warned()).toEqual(["LIG A/302"]);
    act(() => {
        store.dispatch(addDictionaries([{ compId: "LIG", content: "data_comp_LIG full", moleculeUid: null }]));
    });
    expect(warned()).toEqual([]);
});

test("a dictionary read for the molecule stands over the one read for every molecule", () => {
    const { store, warned } = renderList();
    act(() => {
        store.dispatch(addDictionaries([{ compId: "LIG", content: "data_comp_LIG", moleculeUid: null, minimal: true }]));
        store.dispatch(addDictionaries([{ compId: "LIG", content: "data_comp_LIG full", moleculeUid: molecule.uniqueId }]));
    });
    expect(warned()).toEqual([]);
    // And the other way round: a minimal one for this molecule, a full one for the others
    act(() => {
        store.dispatch(addDictionaries([{ compId: "BGC", content: "data_comp_BGC full", moleculeUid: null }]));
        store.dispatch(addDictionaries([{ compId: "BGC", content: "data_comp_BGC", moleculeUid: molecule.uniqueId, minimal: true }]));
    });
    expect(warned()).toEqual(["BGC A/301"]);
});
