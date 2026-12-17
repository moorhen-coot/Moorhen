import { describe, expect, test } from "@jest/globals";
import type { ResidueSelection } from "../../src/store/generalStatesSlice";
import type { MoorhenMolecule } from "../../src/utils/MoorhenMolecule";
import { residueRangeOfCid, selectionCid, selectionCids, selectionIncludes } from "../../src/utils/residueSelectionCids";

const molecule = (molNo: number, atoms: { chain_id: string; res_no: string }[] = [], asked: string[] = []) =>
    ({
        molNo,
        gemmiAtomsForCid: async (cid: string) => {
            asked.push(cid);
            return atoms;
        },
    }) as unknown as MoorhenMolecule;

const selection = (fields: Partial<ResidueSelection>): ResidueSelection => ({
    molecule: null,
    first: null,
    second: null,
    cid: null,
    isMultiCid: false,
    label: null,
    ...fields,
});

describe("the residue selection as cids", () => {
    test("each way a selection is held gives its pieces", () => {
        const mol = molecule(0);
        // One residue clicked (Shift + click, the wheel's Select): only `first`
        expect(selectionCids(selection({ molecule: mol, first: "/1/A/34(SER)/CA" }))).toEqual(["//A/34"]);
        // A range
        expect(selectionCids(selection({ molecule: mol, first: "/1/A/34(SER)/CA", cid: "/*/A/34-39/*" }))).toEqual(["/*/A/34-39/*"]);
        // Pieces: expanded, inverted
        const pieces = ["//A/1-9", "//A/40-300"];
        expect(selectionCids(selection({ molecule: mol, cid: pieces, isMultiCid: true }))).toEqual(pieces);
        expect(selectionCid(selection({ molecule: mol, cid: pieces, isMultiCid: true }))).toBe("//A/1-9||//A/40-300");
        // None
        expect(selectionCids(selection({}))).toEqual([]);
        expect(selectionCid(selection({}))).toBeNull();
    });

    test("a run of residues of one chain is read without gemmi; anything else is not", () => {
        expect(residueRangeOfCid("/*/A/34-39/*")).toEqual({ chain: "A", from: 34, to: 39 });
        expect(residueRangeOfCid("//A/39-34")).toEqual({ chain: "A", from: 34, to: 39 });
        expect(residueRangeOfCid("/1/B/7")).toEqual({ chain: "B", from: 7, to: 7 });
        // Expand's pieces
        expect(residueRangeOfCid("//A/32-44/*:*")).toEqual({ chain: "A", from: 32, to: 44 });
        for (const other of [
            "//",
            "/*/*/1-10",
            "//A",
            "//A/10.A-12",
            "//A/10-20/CA",
            "//A,B/1-5",
            "//A/-5-3",
            "//A/(ALA)",
            "//A/10/*:B",
            "//A/10/CA:*",
        ]) {
            expect(residueRangeOfCid(other)).toBeNull();
        }
    });

    test("whether a residue is in it: ranges by number, other cids by gemmi, only on its molecule", async () => {
        const asked: string[] = [];
        const mol = molecule(0, [{ chain_id: "B", res_no: "12" }], asked);
        const range = selection({ molecule: mol, first: "/1/A/34(SER)/CA", cid: "/*/A/34-39/*" });
        expect(await selectionIncludes(range, mol, "A", 34)).toBe(true);
        expect(await selectionIncludes(range, mol, "A", 39)).toBe(true);
        expect(await selectionIncludes(range, mol, "A", 40)).toBe(false);
        expect(await selectionIncludes(range, mol, "B", 35)).toBe(false);
        expect(asked).toEqual([]);
        // Another molecule's selection: not this one's, whatever the numbers
        expect(await selectionIncludes(range, molecule(1), "A", 35)).toBe(false);
        // One residue
        const single = selection({ molecule: mol, first: "/1/A/34(SER)/CA" });
        expect(await selectionIncludes(single, mol, "A", 34)).toBe(true);
        expect(await selectionIncludes(single, mol, "A", 35)).toBe(false);
        // A cid only gemmi reads (everything, issue #622): asked, and its atoms looked through
        const typed = selection({ molecule: mol, cid: "//", label: "//" });
        expect(await selectionIncludes(typed, mol, "B", 12)).toBe(true);
        expect(await selectionIncludes(typed, mol, "B", 13)).toBe(false);
        expect(asked).toEqual(["//", "//"]);
        // No selection
        expect(await selectionIncludes(selection({}), mol, "A", 34)).toBe(false);
    });
});
