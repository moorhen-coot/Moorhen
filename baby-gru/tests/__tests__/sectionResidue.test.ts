import { MOORHEN_3D_OBJECT_TAG_KIND, MOORHEN_ATOM_TAG_KIND, MOORHEN_MESH_RESIDUE_TAG_KIND } from "../../src/utils/enums";
import { sectionOutranksAtom, sectionResidue } from "../../src/utils/sectionResidue";

const molecule = (uniqueId: string, bufferIds: string[]) => ({
    uniqueId,
    buffersInclude: (buffer: { id: string }) => bufferIds.includes(buffer.id),
});

describe("sectionResidue", () => {
    const one = molecule("mol-1", ["surface-1"]);
    const two = molecule("mol-2", ["ribbon-2"]);
    const molecules = [one, two];

    test("a path section names its molecule and the CID after the key", () => {
        const found = sectionResidue({ kind: MOORHEN_ATOM_TAG_KIND, tag: "mol-2|A|23|/1/A/23(ALA)/CA", buffer: { id: "path" } }, molecules);
        expect(found).toEqual({ molecule: two, cid: "/1/A/23(ALA)/CA" });
    });

    test("a mesh residue belongs to the molecule owning the buffer", () => {
        const found = sectionResidue({ kind: MOORHEN_MESH_RESIDUE_TAG_KIND, tag: "/1/A/23(ALA)", buffer: { id: "surface-1" } }, molecules);
        expect(found).toEqual({ molecule: one, cid: "/1/A/23(ALA)" });
    });

    test("nothing for an unknown molecule, a short tag, another scheme or no section", () => {
        expect(sectionResidue({ kind: MOORHEN_ATOM_TAG_KIND, tag: "mol-9|A|23|/1/A/23(ALA)", buffer: { id: "x" } }, molecules)).toBeNull();
        expect(sectionResidue({ kind: MOORHEN_ATOM_TAG_KIND, tag: "mol-1|A|23", buffer: { id: "x" } }, molecules)).toBeNull();
        expect(
            sectionResidue({ kind: MOORHEN_MESH_RESIDUE_TAG_KIND, tag: "/1/A/23(ALA)", buffer: { id: "nobody" } }, molecules)
        ).toBeNull();
        expect(sectionResidue({ kind: MOORHEN_3D_OBJECT_TAG_KIND, tag: "mol-1", buffer: { id: "surface-1" } }, molecules)).toBeNull();
        expect(sectionResidue(null, molecules)).toBeNull();
    });
});

describe("sectionOutranksAtom", () => {
    test("a piece beats no atom and an atom of its own molecule, not another molecule's", () => {
        const one = molecule("mol-1", []);
        const two = molecule("mol-2", []);
        expect(sectionOutranksAtom(one, null)).toBe(true);
        expect(sectionOutranksAtom(one, one)).toBe(true);
        expect(sectionOutranksAtom(one, two)).toBe(false);
    });
});
