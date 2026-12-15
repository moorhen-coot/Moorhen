/**
 * Which residue a labelled mesh piece stands for, and whether it or the nearest atom is what the
 * pointer is on.
 *
 * The renderer reports two independent findings under the pointer: the atom nearest its line, at
 * any depth, and the labelled piece of mesh it is on (a section of a ribbon or a 3D object path, a
 * patch of a molecular surface). They need not agree, and the renderer cannot settle it, because
 * the question is about molecules and it knows only buffers. The hover (MainContainer's
 * onSectionHovered) and the right-click wheel (radial-menu/context.ts) both settle it here, so
 * that what is lit and labelled is also what the wheel acts on.
 */
import { MOORHEN_ATOM_TAG_KIND, MOORHEN_MESH_RESIDUE_TAG_KIND } from "./enums";

/** A labelled piece of mesh, as the renderer reports one: its label, the label's scheme and its buffer. */
export type PickedSection = { kind: string; tag: string; buffer: { id: string } };

/** What these need of a molecule: enough to find the one a label or a buffer belongs to. */
type MoleculeLike = { uniqueId: string; buffersInclude(buffer: { id: string }): boolean };

/**
 * The molecule and residue CID a mesh piece names, or null for a label in any other scheme (a 3D
 * object's own, a manipulation handle's), which is ignored rather than guessed at.
 *
 *  - MOORHEN_ATOM_TAG_KIND, "<uniqueId>|<chain>|<residue>|<cid>": the molecule is named, and the
 *    CID is the last field;
 *  - MOORHEN_MESH_RESIDUE_TAG_KIND: the tag is the CID Coot wrote, and the molecule is the one
 *    that owns the buffer, which is how an atom finds its molecule too.
 */
export const sectionResidue = <M extends MoleculeLike>(
    section: PickedSection | null | undefined,
    molecules: readonly M[]
): { molecule: M; cid: string } | null => {
    if (!section?.tag) return null;
    if (section.kind === MOORHEN_ATOM_TAG_KIND) {
        // Only the first and last fields matter here; the middle two exist so the reverse
        // direction can match without parsing a CID.
        const fields = section.tag.split("|");
        if (fields.length < 4) return null;
        const cid = fields.slice(3).join("|");
        const molecule = molecules.find(item => item.uniqueId === fields[0]);
        return molecule && cid ? { molecule, cid } : null;
    }
    if (section.kind === MOORHEN_MESH_RESIDUE_TAG_KIND) {
        const molecule = molecules.find(item => item.buffersInclude(section.buffer));
        return molecule ? { molecule, cid: section.tag } : null;
    }
    return null;
};

/**
 * Whether a mesh piece of `sectionMolecule` outranks the nearest atom, which belongs to
 * `atomMolecule` (null when no atom was found).
 *
 * A mesh that names a residue of the same molecule as the atom wins: it is the representation
 * being pointed at, and a surface patch or ribbon section that stays lit should not be labelled
 * with an atom that wanders beneath it (near a peptide bond the nearest atom flips between one
 * residue's C and the next one's N with a pixel of movement; a surface has no atoms of its own,
 * so its competitor is always some other buffer's, often far behind). An atom of another
 * molecule is left alone: it is a different object and has its own claim. With no atom, the piece
 * speaks for itself.
 */
export const sectionOutranksAtom = <M>(sectionMolecule: M, atomMolecule: M | null): boolean =>
    atomMolecule === null || atomMolecule === sectionMolecule;
