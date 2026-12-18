/**
 * The hover's label over Moorhen's own bonds names the atom (moorhenBonds' pick_point_tags), with its details from the
 * buffer's atoms (hoveredMeshAtom.ts); what lights is still the residue (section_tags).
 */
import { expect, test } from "@jest/globals"
import { hoveredMeshAtom } from "../../src/utils/hoveredMeshAtom"
import { atomCid } from "../../src/utils/bonds/moorhenBonds"
import { cidToSpec } from "../../src/utils/utils"

const atom = (chain: string, resNo: string, name: string, altLoc = "", tempFactor = 20) =>
    ({ chain_id: chain, res_no: resNo, name, alt_loc: altLoc, has_altloc: !!altLoc, tempFactor, occupancy: 1, res_name: "TRP" }) as never

test("An atom's tag: its residue's CID and its name (and alt conf), read back to the same residue", () => {
    const tag = atomCid("/1/H/29(TRP)", "CZ2", "")
    expect(tag).toBe("/1/H/29(TRP)/CZ2")
    expect(atomCid("/1/H/29(TRP)", "CA", "B")).toBe("/1/H/29(TRP)/CA:B")
    const spec = cidToSpec(tag)
    expect([spec.chain_id, spec.res_no, spec.atom_name]).toEqual(["H", 29, "CZ2"])
})

test("The atom a tag names, among its buffer's atoms: by chain, residue, insertion code, name and alt conf", () => {
    const atoms = [atom("H", "29", "CA"), atom("H", "29", "CZ2", "", 31.5), atom("H", "29", "CZ2", "B", 40), atom("A", "52A", "CB")]
    const buffer = { atoms }
    expect(hoveredMeshAtom(buffer, "/1/H/29(TRP)/CZ2")).toBe(atoms[1])
    expect(hoveredMeshAtom(buffer, "/1/H/29(TRP)/CZ2:B")).toBe(atoms[2])
    expect(hoveredMeshAtom(buffer, "/1/A/52(ALA).A/CB")).toBe(atoms[3])
    // A residue's tag (a surface's), or an atom the buffer does not hold: none
    expect(hoveredMeshAtom(buffer, "/1/H/29(TRP)")).toBeNull()
    expect(hoveredMeshAtom(buffer, "/1/H/30(GLY)/CA")).toBeNull()
    expect(hoveredMeshAtom({}, "/1/H/29(TRP)/CA")).toBeNull()
})
