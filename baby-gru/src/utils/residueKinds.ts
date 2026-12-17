/**
 * What kind of residue a residue is, for menus that offer different things for amino acids,
 * nucleotides and everything else (Mutate, the ligand-only buttons).
 */

export type ResidueKind = "protein" | "dna" | "rna" | "water" | "other";

/** What Coot's mutate() can make: the residue types in its standard-residues.pdb (the 20 and MSE). */
export const PROTEIN_MUTATE_TYPES = [
    "ALA", "CYS", "ASP", "GLU", "PHE", "GLY", "HIS", "ILE", "LYS", "LEU",
    "MET", "ASN", "PRO", "GLN", "ARG", "SER", "THR", "VAL", "TRP", "TYR",
    "MSE",
] as const;

/** What Coot's mutate_base() can make, by the kind of nucleotide being changed. */
export const DNA_MUTATE_TYPES = ["DA", "DC", "DG", "DT"] as const;
export const RNA_MUTATE_TYPES = ["A", "C", "G", "U"] as const;

/** The entry in the protein Mutate list that asks for a residue code to be typed */
export const MUTATE_OTHER = "Other...";

const AMINO_ACID_NAMES = new Set<string>([
    ...PROTEIN_MUTATE_TYPES,
    "UNK",
    // common modified amino acids
    "SEP", "TPO", "PTR", "HYP", "MLY", "M3L", "MLZ", "ALY", "CSO", "CSD", "OCS", "CME", "CSS",
    "KCX", "PCA", "LLP", "SEC", "PYL",
]);
const DNA_NAMES = new Set<string>(["DA", "DC", "DG", "DT", "DU", "DI", "DN"]);
const RNA_NAMES = new Set<string>(["A", "C", "G", "U", "I", "N", "PSU"]);
const WATER_NAMES = new Set<string>(["HOH", "WAT", "H2O", "OH2", "DOD"]);

/** The nucleotide residue names known here, DNA then RNA (as a CID residue list, for one) */
export const NUCLEOTIDE_NAMES: readonly string[] = [...DNA_NAMES, ...RNA_NAMES];

/**
 * The kind of residue a residue name says, or null for a name not known here (a ligand, or a
 * modified residue not in the lists): residueKindFromAtoms() then decides.
 */
export const residueKindFromName = (resName: string): ResidueKind | null => {
    const name = (resName ?? "").trim().toUpperCase();
    if (AMINO_ACID_NAMES.has(name)) return "protein";
    if (DNA_NAMES.has(name)) return "dna";
    if (RNA_NAMES.has(name)) return "rna";
    if (WATER_NAMES.has(name)) return "water";
    return null;
};

/**
 * The kind of residue from its atom names: N, CA and C make an amino acid; C1' and a base
 * nitrogen bonded to it (N9 for purines, N1 for pyrimidines) a nucleotide, RNA with O2' and DNA
 * without. Anything else is "other".
 */
export const residueKindFromAtoms = (atomNames: string[]): ResidueKind => {
    const names = new Set(atomNames.map(name => name.trim()));
    if (names.has("N") && names.has("CA") && names.has("C")) return "protein";
    if (names.has("C1'") && (names.has("N9") || names.has("N1"))) {
        return names.has("O2'") ? "rna" : "dna";
    }
    return "other";
};

/**
 * Whether the ligand-only context menu buttons apply. Amino acids, nucleotides and water by name
 * are not ligands, nor are THP and TYP, kept from the list this replaced.
 */
export const isLigandResidueName = (resName: string): boolean => {
    const name = (resName ?? "").trim().toUpperCase();
    return residueKindFromName(name) === null && name !== "THP" && name !== "TYP";
};

/** The Mutate list for a residue of this kind (empty: Mutate does not apply). */
export const mutateOptionsForKind = (kind: ResidueKind | null): string[] => {
    switch (kind) {
        case "protein":
            return [...PROTEIN_MUTATE_TYPES, MUTATE_OTHER];
        case "dna":
            return [...DNA_MUTATE_TYPES];
        case "rna":
            return [...RNA_MUTATE_TYPES];
        default:
            return [];
    }
};

/** A Coot (mmdb) CID for a residue's atom, with the insertion code and alt conf when there are any */
export const cootAtomCid = (atom: { chain_id: string; res_no: number; ins_code?: string; atom_name: string; alt_conf?: string }): string => {
    const insCode = atom.ins_code ? `.${atom.ins_code}` : "";
    const altConf = atom.alt_conf ? `:${atom.alt_conf}` : "";
    return `//${atom.chain_id}/${atom.res_no}${insCode}/${atom.atom_name}${altConf}`;
};
