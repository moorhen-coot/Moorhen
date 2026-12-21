/**
 * The atom a mesh's hover tag names (MainContainer's onSectionHovered): Moorhen's own bonds tag each pick point with its
 * atom's CID, so the hover's label names the atom and gives its B factor and occupancy, as an atom hover does. A tag that
 * names only a residue (a surface's, a ribbon's) has no atom to find.
 */
import type { moorhen } from "../types/moorhen";
import { cidToSpec } from "./utils";

/** A buffer's atoms by chain, residue (with its insertion code), name and alt conf: made once for each atoms array */
const atomsByName = new WeakMap<object, Map<string, moorhen.AtomInfo>>();
const atomKey = (chain: string, residue: string, name: string, altLoc: string) => `${chain}/${residue}/${name}/${altLoc}`;

/** The atom `tag` names among the buffer's atoms, or null: for a tag that names only a residue, or an atom it does not hold */
export const hoveredMeshAtom = (buffer: { atoms?: moorhen.AtomInfo[] } | null | undefined, tag: string): moorhen.AtomInfo | null => {
    const spec = cidToSpec(tag);
    const atoms = buffer?.atoms;
    if (!spec?.atom_name || !Array.isArray(atoms) || atoms.length === 0) return null;
    let byName = atomsByName.get(atoms);
    if (!byName) {
        byName = new Map();
        for (const atom of atoms) byName.set(atomKey(atom.chain_id, `${atom.res_no}`, atom.name, atom.has_altloc ? atom.alt_loc ?? "" : ""), atom);
        atomsByName.set(atoms, byName);
    }
    return byName.get(atomKey(spec.chain_id, `${spec.res_no}${spec.ins_code ?? ""}`, spec.atom_name, spec.alt_conf ?? "")) ?? null;
};
