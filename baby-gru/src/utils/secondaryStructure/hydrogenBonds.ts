/**
 * A hydrogen bond as Moorhen records one, whichever finder made it. Today there is one finder, for the
 * protein backbone (backboneHydrogenBonds.ts); side chains, ligands, waters and nucleic acids are to come
 * (src/.roadmaps/secondary-structure.md, Stage 6) and will give the same record, with their own `kind`.
 */

export type HydrogenBondAtom = {
    model: string;
    chain: string;
    seqNum: number;
    insCode: string;
    resName: string;
    /** The atom's name ("N", "O"...). */
    atom: string;
};

export type HydrogenBondKind = "backbone";

export type HydrogenBond = {
    kind: HydrogenBondKind;
    /** The atom the hydrogen is bonded to. */
    donor: HydrogenBondAtom;
    acceptor: HydrogenBondAtom;
    /** Where the hydrogen is: read from the file or placed by the finder. Null if the finder did without. */
    hydrogen: [number, number, number] | null;
    /** Donor to acceptor, Å. */
    distance: number;
    /** Hydrogen to acceptor, Å. */
    hydrogenDistance: number | null;
    /** Donor - hydrogen ... acceptor, degrees (180 is straight). */
    angle: number | null;
    /** kcal/mol, for a finder whose criterion is an energy. */
    energy: number | null;
};
