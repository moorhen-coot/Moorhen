import { refineResidueSelection } from "../../src/utils/refineResidueSelection";

// Which refinement call a selection from the selection tools turns into (issue #622)

const fakeMolecule = () => ({
    molNo: 0,
    refineResiduesUsingAtomCid: jest.fn(async () => {}),
    refineResiduesUsingAtomCidAnimated: jest.fn(async () => {}),
    refineResidueRange: jest.fn(async () => {}),
});

const fakeMap = { molNo: 1 } as any;

// What Edit > Create a selection... makes of `//` on a model with several chains
const everythingSelection = (molecule: any) => ({
    molecule,
    first: "/1o6a/A/2(MET)/N",
    second: "/1o6a/B/2071(HOH)/O",
    isMultiCid: false,
    cid: "//",
    label: "//",
});

describe("refineResidueSelection", () => {
    test("A selection of everything refines its CID, not the first chain", async () => {
        const molecule = fakeMolecule();
        await refineResidueSelection(everythingSelection(molecule), false, fakeMap);
        expect(molecule.refineResiduesUsingAtomCid).toHaveBeenCalledWith("//", "LITERAL", 5000, true);
        expect(molecule.refineResidueRange).not.toHaveBeenCalled();
    });

    test("Animated refinement of a selection of everything uses its CID", async () => {
        const molecule = fakeMolecule();
        await refineResidueSelection(everythingSelection(molecule), true, fakeMap);
        expect(molecule.refineResiduesUsingAtomCidAnimated).toHaveBeenCalledWith("//", fakeMap, -1, true);
        expect(molecule.refineResiduesUsingAtomCid).not.toHaveBeenCalled();
    });

    test("A clicked residue range refines that range", async () => {
        const molecule = fakeMolecule();
        const selection = {
            molecule,
            first: "/1o6a/A/10(ALA)/CA",
            second: "/1o6a/A/20(GLY)/CA",
            isMultiCid: false,
            cid: "/*/A/10-20/*",
            label: "/1/A/10-20",
        };
        await refineResidueSelection(selection as any, false, fakeMap);
        expect(molecule.refineResiduesUsingAtomCid).toHaveBeenCalledWith("/*/A/10-20/*", "LITERAL", 5000, true);
    });

    test("A multi-CID selection refines all its parts", async () => {
        const molecule = fakeMolecule();
        const selection = {
            molecule,
            first: "/1o6a/A/10(ALA)/CA",
            second: "/1o6a/B/30(GLY)/CA",
            isMultiCid: true,
            cid: ["//A/10-12", "//B/28-30"],
            label: "//A/10-12||//B/28-30",
        };
        await refineResidueSelection(selection as any, false, fakeMap);
        expect(molecule.refineResiduesUsingAtomCid).toHaveBeenCalledWith("//A/10-12||//B/28-30", "LITERAL", 5000, true);
    });

    test("A single clicked residue refines that residue", async () => {
        const molecule = fakeMolecule();
        const selection = { molecule, first: "/1o6a/B/42(LYS)/CA", second: null, isMultiCid: false, cid: null, label: "/1/B/42" };
        await refineResidueSelection(selection as any, false, fakeMap);
        expect(molecule.refineResiduesUsingAtomCid).toHaveBeenCalledWith("//B/42", "LITERAL", 5000, true);
    });

    test("An empty selection does nothing", async () => {
        const molecule = fakeMolecule();
        await refineResidueSelection({ molecule, first: null, second: null, isMultiCid: false, cid: null, label: "" } as any, false, fakeMap);
        await refineResidueSelection({ molecule: null, first: null, second: null, isMultiCid: false, cid: null, label: "" }, false, fakeMap);
        expect(molecule.refineResiduesUsingAtomCid).not.toHaveBeenCalled();
        expect(molecule.refineResiduesUsingAtomCidAnimated).not.toHaveBeenCalled();
    });
});
