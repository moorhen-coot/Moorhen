/**
 * Residue kinds (residueKinds.ts): which Mutate list a residue gets, and whether the ligand-only
 * context menu buttons apply.
 */
import { describe, expect, it } from "@jest/globals";
import {
    DNA_MUTATE_TYPES,
    MUTATE_OTHER,
    PROTEIN_MUTATE_TYPES,
    RNA_MUTATE_TYPES,
    cootAtomCid,
    isLigandResidueName,
    mutateOptionsForKind,
    residueKindFromAtoms,
    residueKindFromName,
} from "../../src/utils/residueKinds";

describe("residueKindFromName", () => {
    it("knows the amino acids, MSE and common modified amino acids", () => {
        for (const name of ["ALA", "TYR", "MSE", "SEP", "TPO", "PTR", "HYP"]) {
            expect(residueKindFromName(name)).toBe("protein");
        }
    });
    it("tells DNA from RNA", () => {
        for (const name of ["DA", "DC", "DG", "DT"]) expect(residueKindFromName(name)).toBe("dna");
        for (const name of ["A", "C", "G", "U"]) expect(residueKindFromName(name)).toBe("rna");
    });
    it("knows water, and leaves other names to the atoms", () => {
        expect(residueKindFromName("HOH")).toBe("water");
        expect(residueKindFromName("NAG")).toBeNull();
        expect(residueKindFromName("5CM")).toBeNull();
    });
    it("ignores case and padding", () => {
        expect(residueKindFromName(" mse ")).toBe("protein");
        expect(residueKindFromName(" DA")).toBe("dna");
    });
});

describe("residueKindFromAtoms", () => {
    it("an amino acid has N, CA and C", () => {
        expect(residueKindFromAtoms(["N", "CA", "C", "O", "CB", "SD"])).toBe("protein");
    });
    it("a nucleotide has C1' and a base nitrogen; RNA has O2'", () => {
        const deoxy = ["P", "OP1", "OP2", "O5'", "C5'", "C4'", "O4'", "C3'", "O3'", "C2'", "C1'", "N1", "C2", "O2", "N3", "C4", "N4", "C5", "C6", "C5M"];
        expect(residueKindFromAtoms(deoxy)).toBe("dna"); // 5-methyl-dC
        expect(residueKindFromAtoms([...deoxy, "O2'"])).toBe("rna");
        expect(residueKindFromAtoms(["C1'", "N9", "O2'"])).toBe("rna");
    });
    it("anything else is other", () => {
        expect(residueKindFromAtoms(["C1", "C2", "O5", "N2"])).toBe("other"); // a sugar
        expect(residueKindFromAtoms([])).toBe("other");
    });
});

describe("mutateOptionsForKind", () => {
    it("amino acids: the 20, MSE and a typed code", () => {
        const options = mutateOptionsForKind("protein");
        expect(options).toEqual([...PROTEIN_MUTATE_TYPES, MUTATE_OTHER]);
        expect(options).toContain("MSE");
        expect(options).toHaveLength(22);
    });
    it("nucleotides: their own bases", () => {
        expect(mutateOptionsForKind("dna")).toEqual([...DNA_MUTATE_TYPES]);
        expect(mutateOptionsForKind("rna")).toEqual([...RNA_MUTATE_TYPES]);
    });
    it("nothing for water, ligands or a residue not yet checked", () => {
        expect(mutateOptionsForKind("water")).toEqual([]);
        expect(mutateOptionsForKind("other")).toEqual([]);
        expect(mutateOptionsForKind(null)).toEqual([]);
    });
});

describe("isLigandResidueName", () => {
    it("polymer residues and water are not ligands, including DNA and MSE", () => {
        for (const name of ["ALA", "MSE", "SEP", "DA", "DT", "A", "U", "HOH", "THP", "TYP"]) {
            expect(isLigandResidueName(name)).toBe(false);
        }
    });
    it("other names are", () => {
        for (const name of ["NAG", "ATP", "LZA"]) expect(isLigandResidueName(name)).toBe(true);
    });
});

describe("cootAtomCid", () => {
    it("adds the insertion code and alt conf only when there are any", () => {
        expect(cootAtomCid({ chain_id: "A", res_no: 15, ins_code: "", atom_name: "CA", alt_conf: "" })).toBe("//A/15/CA");
        expect(cootAtomCid({ chain_id: "A", res_no: 15, ins_code: "B", atom_name: "CA", alt_conf: "A" })).toBe("//A/15.B/CA:A");
    });
});
