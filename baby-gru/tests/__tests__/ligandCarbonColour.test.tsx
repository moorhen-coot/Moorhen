/*
 * The carbon colour a ligand's row offers to change (LigandListCard): until one is picked, the colour the ligand is
 * drawn in by the molecule's default colour rules - with the rule a molecule starts with, a colour for each chain
 * (utils/chainColours.ts), the colour of the ligand's own chain.
 */
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { Provider } from "react-redux";
import { MoorhenInstanceProvider } from "@/InstanceManager";
import { LigandListCard } from "@/components/card/LigandListCard/LigandListCard";
import { MoorhenMenuSystem } from "@/components/menu-system/MenuSystem";
import { createMoorhenStore } from "@/store/MoorhenReduxStore";
import { addMoleculeList, setMoleculeRecords } from "@/store/moleculesSlice";
import { ColourRule } from "@/utils/MoorhenColourRule";
import { chainColourRule } from "@/utils/chainColours";
import "./testUtils";

const ligand = (resName: string, chainName: string, resNum: string) => ({
    resName,
    chainName,
    resNum,
    modelName: "1",
    cid: `/1/${chainName}/${resNum}(${resName})`,
});
const rgb = (hex: string) => `rgb(${[1, 3, 5].map(i => parseInt(hex.slice(i, i + 2), 16)).join(", ")})`;

/** The colour on the carbon colour button of each ligand's row, opened: by the row's name. */
const carbonColours = async (defaultColourRules: ColourRule[] | null, isLigandOnly = false) => {
    const user = userEvent.setup();
    const molecule = {
        uniqueId: "mol-1",
        molNo: 0,
        name: "model",
        // A molecule that is one ligand is listed as a whole, by its name
        ligands: isLigandOnly
            ? [ligand("LIG", "A", "1")]
            : [ligand("BGC", "A", "301"), ligand("ATP", "B", "302"), ligand("HEM", "C", "303")],
        representations: [],
        ligandDicts: {},
        defaultColourRules,
        defaultBondOptions: { width: 0.1, atomRadiusBondRatio: 1, smoothness: 1 },
        gemmiAtomsForCid: async () => [],
    } as any;
    const store = createMoorhenStore();
    store.dispatch(addMoleculeList([molecule]));
    store.dispatch(setMoleculeRecords([{ uniqueId: molecule.uniqueId, isLigandOnly, ligands: molecule.ligands, missingDictionaries: [] }]));
    const { unmount } = render(
        <Provider store={store}>
            <MoorhenInstanceProvider menuSystem={new MoorhenMenuSystem()}>
                <LigandListCard molecules={[molecule]} />
            </MoorhenInstanceProvider>
        </Provider>
    );
    const colours: Record<string, string> = {};
    for (const name of isLigandOnly ? ["model"] : ["BGC A/301", "ATP B/302", "HEM C/303"]) {
        const row = screen.getByText(name).closest(".moorhen__ligand-list-row") as HTMLElement;
        await user.click(screen.getByText(name));
        await waitFor(() => expect(row.querySelector('[aria-label="Colour picker"]')).not.toBeNull());
        colours[name] = (row.querySelector('[aria-label="Colour picker"]') as HTMLElement).style.backgroundColor;
    }
    unmount();
    return colours;
};

const molecule = { molNo: 0, commandCentre: null, getChainNames: () => ["A", "B", "C"] } as never;
const single = (cid: string, colour: string) => new ColourRule("chain", cid, colour, null);

test("with the rule a molecule starts with, a colour for each chain: the colour of the ligand's chain", async () => {
    const chains = chainColourRule(molecule, [
        { chains: ["A"], colour: "#a08766" },
        { chains: ["B", "C"], colour: "#6ca066" },
    ]);
    expect(await carbonColours([chains])).toEqual({
        "BGC A/301": rgb("#a08766"),
        "ATP B/302": rgb("#6ca066"),
        "HEM C/303": rgb("#6ca066"),
    });
});

test("for a chain the rule has not, or a ligand that is the whole molecule: the rule's first colour", async () => {
    const chains = chainColourRule(molecule, [
        { chains: ["B"], colour: "#6ca066" },
        { chains: ["A"], colour: "#a08766" },
    ]);
    expect(await carbonColours([chains])).toEqual({
        "BGC A/301": rgb("#a08766"),
        "ATP B/302": rgb("#6ca066"),
        "HEM C/303": rgb("#6ca066"),
    });
    expect(await carbonColours([chains], true)).toEqual({ model: rgb("#6ca066") });
});

test("the first rule that is one colour or a colour for each chain decides; with neither, grey", async () => {
    const chains = chainColourRule(molecule, [{ chains: ["A", "B", "C"], colour: "#6ca066" }]);
    const property = new ColourRule("b-factor", "/*/*/*/*", "#ffffff", null, true, false, "//A/1^#ff0000");
    // A single-colour rule first: its colour, as before there was a rule for all chains
    expect(Object.values(await carbonColours([single("//A", "#123456"), chains]))).toEqual(Array(3).fill(rgb("#123456")));
    // A rule that is neither is passed over
    expect(Object.values(await carbonColours([property, chains, single("//A", "#123456")]))).toEqual(Array(3).fill(rgb("#6ca066")));
    expect(Object.values(await carbonColours([property]))).toEqual(Array(3).fill(rgb("#a0a0a0")));
    expect(Object.values(await carbonColours([]))).toEqual(Array(3).fill(rgb("#a0a0a0")));
    expect(Object.values(await carbonColours(null))).toEqual(Array(3).fill(rgb("#a0a0a0")));
});
