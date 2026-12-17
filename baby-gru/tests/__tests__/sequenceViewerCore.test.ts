/*
 * The sequence viewer's own logic, away from React and the DOM: where residues go (layout.ts), which are selected
 * (selection.ts), and what colour the colour rules give them (residueColours.ts). The cases are the ones the
 * viewer used to get wrong: insertion codes, residues out of order or without a one-letter code, selections of
 * several CIDs, and more than one colour rule.
 */
import type { Residue, SeqElement } from "../../src/components/sequence-viewer/MoorhenSeqViewTypes";
import { buildLayout } from "../../src/components/sequence-viewer/layout";
import { cidsToResolve, colourResidues, compileColourRule, residueBoxColour } from "../../src/components/sequence-viewer/residueColours";
import {
    compareResidueIds,
    dottedInsCodes,
    oneLetterCode,
    parseResidueCid,
    residueKey,
} from "../../src/components/sequence-viewer/residues";
import { compileSelection, rangeSelection } from "../../src/components/sequence-viewer/selection";
import {
    MoorhenSelectionToSeqViewer,
    handleResiduesSelection,
    moorhenSequenceToSeqViewer,
} from "../../src/components/sequence-viewer/utils";
import { type ResidueSelection, setResidueSelection } from "../../src/store/generalStatesSlice";
import type { MoorhenMolecule } from "../../src/utils/MoorhenMolecule";

/** "10 11 100A 100B": residues by number and insertion code, all alanines unless named ("12:MSE") */
const residues = (text: string): Residue[] =>
    text
        .split(/\s+/)
        .filter(Boolean)
        .map(token => {
            const [id, resName = "ALA"] = token.split(":");
            const [, num, insCode] = /^(-?\d+)([A-Za-z]?)$/.exec(id);
            return { resNum: parseInt(num), insCode, resName, resCode: "A", resCID: `//A/${num}${insCode ? "." + insCode : ""}(${resName})/` };
        });

const sequence = (chain: string, text: string, extra: Partial<SeqElement> = {}): SeqElement => ({
    molName: "mol",
    molNo: 0,
    chain,
    residues: residues(text),
    ...extra,
});

/** A row as text: each residue as its number and insertion code, "-" for a missing one, "." for nothing, "~" for a gap */
const rowText = (layout: ReturnType<typeof buildLayout>, row: number): string =>
    layout.rows[row].cells
        .map((cell, j) =>
            layout.columns[j].gapEnd !== undefined ? "~" : !cell ? "." : cell.missing ? "-" : `${cell.residue.resNum}${cell.residue.insCode ?? ""}`
        )
        .join(" ");

describe("reading residues from CIDs", () => {
    it("finds the insertion code wherever it is written", () => {
        expect(parseResidueCid("//H/100A(TYR)/")).toEqual({ chain: "H", resNum: 100, insCode: "A", resName: "TYR" });
        expect(parseResidueCid("/1/H/100.A(TYR)/CA")).toEqual({ chain: "H", resNum: 100, insCode: "A", resName: "TYR" });
        expect(parseResidueCid("/1/H/100(TYR).A/CA:B")).toEqual({ chain: "H", resNum: 100, insCode: "A", resName: "TYR" });
        expect(parseResidueCid("//A/-5(MSE)/")).toEqual({ chain: "A", resNum: -5, insCode: "", resName: "MSE" });
        expect(parseResidueCid("/1/A/23/CA")).toEqual({ chain: "A", resNum: 23, insCode: "", resName: null });
        expect(parseResidueCid("//A/(ALA)")).toBeNull();
        expect(parseResidueCid(null)).toBeNull();
    });

    it("writes insertion codes after a dot, and leaves residue names alone", () => {
        expect(dottedInsCodes("//H/100A-100C(5MC)/CA")).toBe("//H/100.A-100.C(5MC)/CA");
        expect(dottedInsCodes("//H/100.A||//L/27B")).toBe("//H/100.A||//L/27.B");
        expect(dottedInsCodes("//A/10-20")).toBe("//A/10-20");
    });

    it("orders residues as a CID range does: no insertion code first", () => {
        expect(compareResidueIds(100, "", 100, "A")).toBeLessThan(0);
        expect(compareResidueIds(100, "B", 100, "A")).toBeGreaterThan(0);
        expect(compareResidueIds(99, "Z", 100, "")).toBeLessThan(0);
        expect(compareResidueIds(100, "A", 100, "A")).toBe(0);
    });

    it("gives a molecule's residues their insertion code, name, a code to show and a CID that says which they are", () => {
        const seq = moorhenSequenceToSeqViewer(
            {
                name: "mol_H",
                chain: "H",
                type: 1,
                sequence: [
                    { resNum: 100, resCode: "Y", cid: "//H/100(TYR)/" },
                    { resNum: 100, resCode: "G", cid: "//H/100A(GLY)/" },
                    // gemmi's sequence has no one-letter code for a modified residue
                    { resNum: 101, resCode: "", cid: "//H/101(MSE)/" },
                    { resNum: 102, resCode: "", cid: "//H/102(ZZZ)/" },
                ],
            },
            "mol",
            3
        );
        expect(seq.residues.map(r => `${r.resNum}${r.insCode}`)).toEqual(["100", "100A", "101", "102"]);
        expect(seq.residues.map(r => r.resName)).toEqual(["TYR", "GLY", "MSE", "ZZZ"]);
        expect(seq.residues.map(r => r.resCode)).toEqual(["Y", "G", "M", "X"]);
        expect(seq.residues[1].resCID).toBe("//H/100.A(GLY)/");
        expect(seq.residues[0].resCID).toBe("//H/100(TYR)/");
        expect(oneLetterCode("MSE")).toBe("M");
    });
});

describe("the layout", () => {
    it("gives a residue with an insertion code a column of its own", () => {
        const layout = buildLayout([sequence("H", "99 100 100A 100B 101")]);
        expect(rowText(layout, 0)).toBe("99 100 100A 100B 101");
        expect(layout.rows[0].hidden).toBe(0);
        expect(layout.rows[0].cells[2].key).toBe(residueKey(0, "H", 100, "A"));
    });

    it("keeps the order a sequence has its insertion codes in", () => {
        // Chymotrypsin numbering: the insertions come before the residue they are numbered after
        const layout = buildLayout([sequence("L", "1C 1B 1A 1 2")]);
        expect(rowText(layout, 0)).toBe("1C 1B 1A 1 2");
    });

    it("lines sequences up by number, and their insertions with each other", () => {
        const layout = buildLayout([sequence("H", "99 100 100A 100B 101"), sequence("L", "98 99 100 100A 100C 101")]);
        expect(rowText(layout, 0)).toBe(". 99 100 100A 100B . 101");
        expect(rowText(layout, 1)).toBe("98 99 100 100A . 100C 101");
        // An insertion another sequence has is not a residue this one is missing
        expect(layout.rows[0].cells[5]).toBeNull();
    });

    it("shows every residue of a sequence that is not in order", () => {
        // A fusion numbered after the chain it is inserted in: the viewer used to stop at the last residue's number
        const layout = buildLayout([sequence("A", "1 2 3 1001 1002 4 5")]);
        expect(layout.rows[0].cells.filter(cell => cell && !cell.missing)).toHaveLength(7);
        expect(rowText(layout, 0)).toBe("1 2 3 4 5 ~ 1001 1002");
        expect(layout.columns[5]).toEqual({ resNum: 6, insCode: "", gapEnd: 1000 });
    });

    it("shows missing residues one by one up to a run length, then as one gap", () => {
        const seq = sequence("A", "1 2 6 7 50");
        expect(rowText(buildLayout([seq], 30), 0)).toBe("1 2 - - - 6 7 ~ 50");
        expect(rowText(buildLayout([seq], Infinity), 0).split(" ")).toHaveLength(50);
        // A run another sequence has residues in is not left out
        const layout = buildLayout([seq, sequence("B", "8 20 40")], 30);
        expect(layout.columns.some(column => column.gapEnd !== undefined)).toBe(false);
        expect(layout.rows[0].cells[19]).toMatchObject({ missing: true, key: null, residue: { resNum: 20, resCID: "" } });
    });

    it("shows nothing, or the code asked for, where a sequence has no residue", () => {
        expect(rowText(buildLayout([sequence("A", "1 3", { missingAs: "none" })]), 0)).toBe("1 . 3");
        const layout = buildLayout([sequence("A", "1 3", { missingAs: "?" })]);
        expect(layout.rows[0].cells[1].residue.resCode).toBe("?");
        // Nothing before a sequence's first residue or after its last
        const two = buildLayout([sequence("A", "1 2 3 4 5"), sequence("B", "2 4")]);
        expect(rowText(two, 1)).toBe(". 2 - 4 .");
    });

    it("places a sequence by its display offset, and keeps its residues' own numbers", () => {
        const layout = buildLayout([sequence("A", "1 2 3 4 5 6"), sequence("B", "1 2", { residuesDisplayOffset: 3 })]);
        expect(rowText(layout, 1)).toBe(". . . 1 2 .");
        expect(layout.rows[1].cells[3].key).toBe(residueKey(0, "B", 1, ""));
    });

    it("shows the first of two residues with one number and insertion code, and counts the other", () => {
        const layout = buildLayout([sequence("A", "1 2 2 3")]);
        expect(rowText(layout, 0)).toBe("1 2 3");
        expect(layout.rows[0].hidden).toBe(1);
    });

    it("keeps the residues as they were given: a memoized box renders again only for another residue", () => {
        const seq = sequence("A", "1 2 3");
        const layout = buildLayout([seq]);
        expect(layout.rows[0].sequence).toBe(seq);
        layout.rows[0].cells.forEach((cell, i) => expect(cell.residue).toBe(seq.residues[i]));
    });

    it("puts a tick every five numbers, as wide as the columns it stands over", () => {
        // 1, 6 and 11 on the grid; the two insertions of 8 widen the second tick
        const layout = buildLayout([sequence("A", "1 2 3 4 5 6 7 8 8A 8B 9 10 11 12")]);
        expect(layout.ticks).toEqual([
            { label: 1, span: 5 },
            { label: 6, span: 7 },
            { label: 11, span: 2 },
        ]);
        expect(layout.ticks.reduce((sum, tick) => sum + tick.span, 0)).toBe(layout.columns.length);
    });

    it("says where the numbering is at the start and after a gap, room allowing", () => {
        const layout = buildLayout([sequence("A", "23 24 25 26 27 1004 1005 1006 1007")]);
        expect(layout.ticks).toEqual([
            { label: 23, span: 3 },
            { label: 26, span: 2 },
            { label: null, span: 1 },
            { label: null, span: 2 },
            { label: 1006, span: 2 },
        ]);
        expect(buildLayout([sequence("A", "-6 -5 -4 -3 -2")]).ticks).toEqual([
            { label: null, span: 2 },
            { label: -4, span: 3 },
        ]);
    });

    it("has rows and no columns for sequences without residues", () => {
        expect(buildLayout([])).toEqual({ columns: [], rows: [], ticks: [] });
    });
});

describe("the selection", () => {
    const isSelected = (selection: Parameters<typeof compileSelection>[0], chain: string, id: string, resName = "ALA", molNo = 0) => {
        const [, num, insCode] = /^(-?\d+)([A-Za-z]?)$/.exec(id);
        return compileSelection(selection).matches(molNo, chain, parseInt(num), insCode, resName);
    };

    it("is a range of a chain, its ends in either order", () => {
        const selection = { molNo: 0, chain: "A", range: [20, 10] as [number, number] };
        expect(isSelected(selection, "A", "10")).toBe(true);
        expect(isSelected(selection, "A", "20")).toBe(true);
        expect(isSelected(selection, "A", "21")).toBe(false);
        expect(isSelected(selection, "B", "15")).toBe(false);
        expect(isSelected(selection, "A", "15", "ALA", 1)).toBe(false);
    });

    it("takes in the insertions of an end only if the end is one, as a CID range does", () => {
        const toHundred = { molNo: 0, chain: "H", range: [95, 100] as [number, number] };
        expect(isSelected(toHundred, "H", "99A")).toBe(true);
        expect(isSelected(toHundred, "H", "100")).toBe(true);
        expect(isSelected(toHundred, "H", "100A")).toBe(false);
        const toHundredB = { ...toHundred, insCodes: ["", "B"] as [string, string] };
        expect(isSelected(toHundredB, "H", "100A")).toBe(true);
        expect(isSelected(toHundredB, "H", "100B")).toBe(true);
        expect(isSelected(toHundredB, "H", "100C")).toBe(false);
        expect(rangeSelection(0, "H", { resNum: 100, insCode: "B" }, { resNum: 95 })).toEqual(toHundredB);
        expect(rangeSelection(0, "H", { resNum: 20 }, { resNum: 10 })).toEqual({ molNo: 0, chain: "H", range: [10, 20] });
    });

    it("is every residue of several CIDs, in whatever chains", () => {
        const selection = { molNo: 0, cid: ["//A/10-12", "/1/B/5/CA", "//C/(HIS,MSE)"] };
        expect(isSelected(selection, "A", "11")).toBe(true);
        expect(isSelected(selection, "A", "13")).toBe(false);
        expect(isSelected(selection, "B", "5")).toBe(true);
        expect(isSelected(selection, "C", "40", "MSE")).toBe(true);
        expect(isSelected(selection, "C", "40", "ALA")).toBe(false);
        expect(isSelected(selection, "A", "11", "ALA", 2)).toBe(false);
        // The same, joined
        expect(isSelected({ molNo: 0, cid: "//A/10-12||//B/5" }, "B", "5")).toBe(true);
        // Chains by list, by negation and all of them
        expect(isSelected({ molNo: 0, cid: "//A,B/1-3" }, "B", "2")).toBe(true);
        expect(isSelected({ molNo: 0, cid: "//!A/1-3" }, "A", "2")).toBe(false);
        expect(isSelected({ molNo: 0, cid: "//!A/1-3" }, "B", "2")).toBe(true);
        expect(isSelected({ molNo: 0, cid: "/*/*/*/*" }, "Z", "999")).toBe(true);
    });

    it("reads insertion codes in CIDs as gemmi writes them", () => {
        expect(isSelected({ molNo: 0, cid: "//H/100A-100C" }, "H", "100B")).toBe(true);
        expect(isSelected({ molNo: 0, cid: "//H/100A-100C" }, "H", "100")).toBe(false);
        expect(isSelected({ molNo: 0, cid: "/1/H/100A(TYR)/CA" }, "H", "100A", "TYR")).toBe(true);
    });

    it("can be a mix of ranges and CIDs", () => {
        const selection = [
            { molNo: 0, chain: "A", range: [1, 2] as [number, number] },
            { molNo: 1, cid: "//B" },
        ];
        expect(isSelected(selection, "A", "2")).toBe(true);
        expect(isSelected(selection, "B", "7", "ALA", 1)).toBe(true);
        expect(isSelected(selection, "B", "7", "ALA", 0)).toBe(false);
    });

    it("knows when it is one range of one chain, which a shift-click extends", () => {
        expect(compileSelection({ molNo: 0, cid: "/*/A/10-20/*" }).range).toEqual({ molNo: 0, chain: "A", range: [10, 20] });
        expect(compileSelection({ molNo: 0, cid: ["/*/H/99-100.B/*"] }).range).toEqual({
            molNo: 0,
            chain: "H",
            range: [99, 100],
            insCodes: ["", "B"],
        });
        expect(compileSelection({ molNo: 0, chain: "A", range: [20, 10] }).range).toMatchObject({ chain: "A", range: [10, 20] });
        expect(compileSelection({ molNo: 0, cid: "//A/10-20||//A/30-40" }).range).toBeNull();
        expect(compileSelection({ molNo: 0, cid: "//A" }).range).toBeNull();
        expect(compileSelection({ molNo: 0, cid: "//A,B/10-20" }).range).toBeNull();
        expect(compileSelection({ molNo: 0, cid: "//A/10-20(ALA)" }).range).toBeNull();
    });

    it("is nothing for no selection", () => {
        expect(compileSelection(null)).toBeNull();
        expect(compileSelection([])).toBeNull();
        expect(compileSelection({ molNo: 0, cid: [] })).toBeNull();
    });
});

/**
 * A range selected in the viewer, on its way to Moorhen's residue selection: alone, or (Control held) added to
 * the selection there is as a piece of its own.
 */
describe("a range selected in the viewer, as Moorhen's residue selection", () => {
    const moleculeNumbered = (molNo: number) => {
        const drawn: string[] = [];
        return { molecule: { molNo, drawResidueSelection: (cid: string) => void drawn.push(cid) } as unknown as MoorhenMolecule, drawn };
    };
    /** Select the range as the viewer reports it, and give back the residue selection dispatched, if any */
    const select = (
        molecule: MoorhenMolecule,
        range: [number, number],
        addTo?: ResidueSelection | null,
        insCodes?: [string, string]
    ): ResidueSelection | null => {
        const dispatched: { type: string; payload: ResidueSelection }[] = [];
        handleResiduesSelection(
            { molNo: molecule.molNo, chain: "A", range, ...(insCodes ? { insCodes } : {}) },
            molecule,
            action => dispatched.push(action as unknown as { type: string; payload: ResidueSelection }) && action,
            addTo
        );
        // Whatever else is dispatched with it (showing the selection's controls, say)
        const selections = dispatched.filter(action => action.type === setResidueSelection.type);
        expect(selections.length).toBeLessThanOrEqual(1);
        if (selections.length === 0) expect(dispatched).toEqual([]);
        return selections[0]?.payload ?? null;
    };
    /** The residues of chain A, 1 to 30, that a residue selection shows selected in the viewer */
    const shown = (selection: ResidueSelection): number[] => {
        const compiled = compileSelection(MoorhenSelectionToSeqViewer(selection));
        return Array.from({ length: 30 }, (_, i) => i + 1).filter(resNum => compiled.matches(selection.molecule.molNo, "A", resNum, "", "ALA"));
    };

    it("replaces the selection when it is not made to be added", () => {
        const { molecule, drawn } = moleculeNumbered(0);
        const selection = select(molecule, [3, 5]);
        expect(selection).toMatchObject({ molecule, cid: "/*/A/3-5/*", isMultiCid: false, first: "/1/A/3/CA", second: "/1/A/5/CA" });
        expect(drawn).toEqual(["/*/A/3-5/*"]);
        expect(shown(selection)).toEqual([3, 4, 5]);
    });

    it("adds it to the selection as a piece of its own, leaving out what is in between", () => {
        const { molecule, drawn } = moleculeNumbered(0);
        const one = select(molecule, [3, 5]);
        const two = select(molecule, [10, 11], one);
        expect(two).toMatchObject({ molecule, cid: ["/*/A/3-5/*", "/*/A/10-11/*"], isMultiCid: true, label: "/*/A/3-5/*||/*/A/10-11/*" });
        expect(drawn[1]).toBe("/*/A/3-5/*||/*/A/10-11/*");
        expect(shown(two)).toEqual([3, 4, 5, 10, 11]);

        // And to one already in pieces, insertion codes and all
        const three = select(molecule, [20, 20], two, ["", "B"]);
        expect(three.cid).toEqual(["/*/A/3-5/*", "/*/A/10-11/*", "/*/A/20-20.B/*"]);
        expect(drawn[2]).toBe("/*/A/3-5/*||/*/A/10-11/*||/*/A/20-20.B/*");
        expect(shown(three)).toEqual([3, 4, 5, 10, 11, 20]);
    });

    it("adds to a selection that is one residue clicked in the 3D view", () => {
        const { molecule, drawn } = moleculeNumbered(0);
        const clicked: ResidueSelection = { molecule, first: "/1/A/7/CA", second: null, cid: null, isMultiCid: false, label: "/0/A/7" };
        const selection = select(molecule, [10, 11], clicked);
        expect(selection.cid).toEqual(["/*/A/7-7/*", "/*/A/10-11/*"]);
        expect(selection.isMultiCid).toBe(true);
        expect(drawn).toEqual(["/*/A/7-7/*||/*/A/10-11/*"]);
        expect(shown(selection)).toEqual([7, 10, 11]);
    });

    it("does nothing when asked to add a piece the selection already has", () => {
        const { molecule, drawn } = moleculeNumbered(0);
        const one = select(molecule, [3, 5]);
        expect(select(molecule, [3, 5], one)).toBeNull();
        expect(drawn).toHaveLength(1);
    });

    it("replaces a selection of another molecule, or an empty one, even when made to be added", () => {
        const { molecule } = moleculeNumbered(0);
        const other = moleculeNumbered(1);
        const elsewhere = select(other.molecule, [3, 5]);
        expect(select(molecule, [10, 11], elsewhere)).toMatchObject({ molecule, cid: "/*/A/10-11/*", isMultiCid: false });
        const empty: ResidueSelection = { molecule: null, first: null, second: null, cid: null, isMultiCid: false, label: "" };
        expect(select(molecule, [10, 11], empty)).toMatchObject({ molecule, cid: "/*/A/10-11/*", isMultiCid: false });
    });
});

describe("the residue colours", () => {
    const RED = [1, 0, 0, 1];
    const GREEN = [0, 1, 0, 1];
    const BLUE = [0, 0, 1, 1];
    const red = residueBoxColour(RED);
    const green = residueBoxColour(GREEN);
    const blue = residueBoxColour(BLUE);
    const sequences = [sequence("A", "1 2 3 4 5 5A 6:MSE"), sequence("B", "1 2 3")];
    const colours = (rules: { cid: string; rgba: number[] }[], resolved?: Map<string, Set<string>>) =>
        colourResidues(sequences, rules.map(compileColourRule), resolved);
    const colourOf = (map: Map<string, string>, chain: string, resNum: number, insCode = "") => map.get(residueKey(0, chain, resNum, insCode));

    it("lightens a rule's colour, for the letter to read on it", () => {
        expect(red).toBe("rgb(255, 128, 128)");
        expect(residueBoxColour([0, 0, 0])).toBe("rgb(128, 128, 128)");
    });

    it("applies every rule, the last one that selects a residue winning", () => {
        const map = colours([
            { cid: "//A", rgba: RED },
            { cid: "//B", rgba: GREEN },
            { cid: "//A/2-3", rgba: BLUE },
        ]);
        expect(colourOf(map, "A", 1)).toBe(red);
        expect(colourOf(map, "A", 2)).toBe(blue);
        expect(colourOf(map, "A", 3)).toBe(blue);
        expect(colourOf(map, "A", 4)).toBe(red);
        expect(colourOf(map, "B", 2)).toBe(green);
        // A rule over all of it, applied last, covers the others
        expect(colourOf(colours([{ cid: "//A/2-3", rgba: BLUE }, { cid: "/*/*/*/*:*", rgba: RED }]), "A", 2)).toBe(red);
    });

    it("leaves a residue no rule selects without a colour", () => {
        const map = colours([{ cid: "//A/1-2", rgba: RED }]);
        expect(map.size).toBe(2);
        expect(colourOf(map, "B", 1)).toBeUndefined();
    });

    it("colours residues by number and insertion code, and by name", () => {
        const map = colours([
            { cid: "//A/5.A", rgba: RED },
            { cid: "//A/(MSE)", rgba: GREEN },
        ]);
        expect(colourOf(map, "A", 5)).toBeUndefined();
        expect(colourOf(map, "A", 5, "A")).toBe(red);
        expect(colourOf(map, "A", 6)).toBe(green);
        // A range stops at its end's own insertion code: 4-5 is not 5A
        expect(colourOf(colours([{ cid: "//A/4-5", rgba: BLUE }]), "A", 5, "A")).toBeUndefined();
        expect(colourOf(colours([{ cid: "//A/4-5.A", rgba: BLUE }]), "A", 5, "A")).toBe(blue);
    });

    it("applies a rule for each residue, as the property rules are", () => {
        // What ColourRule.getUserDefinedColours gives for a B-factor rule: one CID per residue, every altloc
        const map = colours([
            { cid: "//A", rgba: RED },
            { cid: "//A/1(ALA)/*:*", rgba: BLUE },
            { cid: "//A/6(MSE)/*:*", rgba: GREEN },
        ]);
        expect(colourOf(map, "A", 1)).toBe(blue);
        expect(colourOf(map, "A", 2)).toBe(red);
        expect(colourOf(map, "A", 6)).toBe(green);
    });

    it("takes a rule on atoms as a ribbon does: by the residue's guide atom", () => {
        expect(colourOf(colours([{ cid: "//A/*/CA", rgba: RED }]), "A", 1)).toBe(red);
        expect(colourOf(colours([{ cid: "//A/*/CA,C,N,O", rgba: RED }]), "A", 1)).toBe(red);
        expect(colourOf(colours([{ cid: "//A/*/*[C]", rgba: RED }]), "A", 1)).toBe(red);
        // Side chain atoms, or the oxygens, are not what a residue is coloured by
        expect(colourOf(colours([{ cid: "//A/*/CB", rgba: RED }]), "A", 1)).toBeUndefined();
        expect(colourOf(colours([{ cid: "//A/*/*[O]", rgba: RED }]), "A", 1)).toBeUndefined();
    });

    it("ignores the model of a CID: a sequence is a chain's", () => {
        expect(colourOf(colours([{ cid: "/2/A/1", rgba: RED }]), "A", 1)).toBe(red);
    });

    it("leaves a CID the matcher does not read to the caller, and applies it in its place among the rules", () => {
        const rules = [
            { cid: "//A", rgba: RED },
            { cid: "(ALA,GLY)", rgba: GREEN },
            { cid: "//A/3", rgba: BLUE },
        ];
        expect(cidsToResolve(rules.map(compileColourRule))).toEqual(["(ALA,GLY)"]);
        // Nor a filter on an atom property, which the matcher would take for part of a name
        expect(cidsToResolve([{ cid: "/*/*/*/*;b>30", rgba: GREEN }].map(compileColourRule))).toEqual(["/*/*/*/*;b>30"]);
        const resolved = new Map([["(ALA,GLY)", new Set(["A|2|", "A|3|", "A|5|A"])]]);
        const map = colours(rules, resolved);
        expect(colourOf(map, "A", 1)).toBe(red);
        expect(colourOf(map, "A", 2)).toBe(green);
        expect(colourOf(map, "A", 3)).toBe(blue);
        expect(colourOf(map, "A", 5, "A")).toBe(green);
        // Not resolved: it colours nothing, and the rules around it still apply
        expect(colourOf(colours(rules), "A", 2)).toBe(red);
    });

    it("colours a large structure by a rule per residue with a lookup per rule", () => {
        const text = Array.from({ length: 5000 }, (_, i) => `${i + 1}`).join(" ");
        const chains = ["A", "B", "C", "D"].map(chain => sequence(chain, text));
        const rules = chains.flatMap(seq => seq.residues.map(r => ({ cid: `//${seq.chain}/${r.resNum}(ALA)/*:*`, rgba: BLUE })));
        const compiled = [{ cid: "/*/*/*/*:*", rgba: RED }, ...rules].map(compileColourRule);
        const start = performance.now();
        const map = colourResidues(chains, compiled);
        const elapsed = performance.now() - start;
        expect(map.size).toBe(20000);
        expect(map.get(residueKey(0, "C", 2500, ""))).toBe(blue);
        // 20,000 residues, 20,001 rules: a lookup per rule. A pass over the residues per rule would be minutes.
        expect(elapsed).toBeLessThan(5000);
    });
});
