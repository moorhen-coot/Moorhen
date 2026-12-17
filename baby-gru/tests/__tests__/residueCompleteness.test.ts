import { describe, expect, test } from "@jest/globals";
import { missingAtomNames } from "../../src/utils/residueCompleteness";

// The non-hydrogen atoms of LYS as the monomer library lists them
const LYS = ["N", "CA", "C", "O", "CB", "CG", "CD", "CE", "NZ", "OXT"];

describe("missingAtomNames", () => {
    test("a complete residue lacks nothing, with or without OXT", () => {
        expect(missingAtomNames(LYS, ["N", "CA", "C", "O", "CB", "CG", "CD", "CE", "NZ"])).toEqual([]);
        expect(missingAtomNames(LYS, LYS)).toEqual([]);
    });

    test("a deleted side chain: its atoms, in the dictionary's order", () => {
        expect(missingAtomNames(LYS, ["N", "CA", "C", "O", "CB"])).toEqual(["CG", "CD", "CE", "NZ"]);
    });

    test("a missing main-chain atom counts too", () => {
        expect(missingAtomNames(LYS, ["N", "CA", "C", "CB", "CG", "CD", "CE", "NZ"])).toEqual(["O"]);
    });

    test("an atom in one alternate conformation only is present", () => {
        // CE and NZ modelled twice, CD once: the names are all there
        expect(missingAtomNames(LYS, ["N", "CA", "C", "O", "CB", "CG", "CD", "CE", "CE", "NZ", "NZ"])).toEqual([]);
    });

    test("hydrogens and padded names in the model do not matter", () => {
        expect(missingAtomNames(LYS, [" N  ", " CA ", " C  ", " O  ", " CB ", " CG ", " CD ", " CE ", " NZ ", "HZ1", "HA"])).toEqual([]);
    });
});
