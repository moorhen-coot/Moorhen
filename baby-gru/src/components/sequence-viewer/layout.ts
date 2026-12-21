/**
 * Where each residue goes in the sequence viewer: the grid of columns the sequences shown share, and each
 * sequence's row of cells in it. No React, no DOM - made once per set of sequences, and read by the rows, the
 * tick marks, the mouse handlers and the painter.
 *
 * The grid is a number line: a residue's column is found from its number and insertion code, whatever its place
 * in the sequence, so sequences line up by residue number and none is left out for being out of order. A residue
 * with an insertion code (100A) gets a column of its own after its number's.
 */
import type { Residue, SeqElement } from "./MoorhenSeqViewTypes";
import { residueKey } from "./residues";

/** Numbers that no sequence shown has a residue for, in a row: up to this many are shown one by one. */
export const DEFAULT_COLLAPSE_GAPS_OVER = 30;

export type LayoutColumn = {
    /** The residue number, as displayed (with the sequences' residuesDisplayOffset) */
    resNum: number;
    insCode: string;
    /** Not a residue's column but a run of numbers left out, [resNum, gapEnd], that no sequence shown has residues for */
    gapEnd?: number;
};

export type LayoutCell = {
    /** The residue; for a missing one, a stand-in with no CID */
    residue: Residue;
    /** A number the sequence has no residue for, between residues it has */
    missing: boolean;
    /** residueKey of the residue; null for a missing one */
    key: string | null;
};

export type LayoutRow = {
    sequence: SeqElement;
    /** One per column; null: nothing of this sequence there */
    cells: (LayoutCell | null)[];
    /** Residues not shown, their number and insertion code being those of an earlier residue of the sequence */
    hidden: number;
};

export type LayoutTick = {
    /** The residue number written at the tick's left end; null: none */
    label: number | null;
    /** How many columns wide */
    span: number;
};

export type SeqViewerLayout = {
    columns: LayoutColumn[];
    rows: LayoutRow[];
    ticks: LayoutTick[];
};

const EMPTY_LAYOUT: SeqViewerLayout = { columns: [], rows: [], ticks: [] };

const displayNumber = (sequence: SeqElement, residue: Residue): number => residue.resNum + (sequence.residuesDisplayOffset ?? 0);

/**
 * The insertion codes found at one residue number, in the order to show them: the order each sequence has them
 * in (not always alphabetical: 1H, 1G... 1A, 1 in some numberings). A later sequence's new ones are fitted in
 * between the ones it shares with the earlier sequences, where it has them; among the codes only the others
 * have, about which it says nothing, in alphabetical order.
 */
const mergeInsCodes = (merged: string[], codes: string[]): void => {
    codes.forEach((code, i) => {
        if (merged.includes(code)) return;
        // After the code before it in this sequence (now in `merged`), before the next of its codes that is there
        const from = i > 0 ? merged.indexOf(codes[i - 1]) + 1 : 0;
        const next = codes.slice(i + 1).find(later => merged.includes(later));
        const to = next !== undefined ? merged.indexOf(next) : merged.length;
        let at = from;
        while (at < to && merged[at] < code) at++;
        merged.splice(at, 0, code);
    });
};

const tickMarks = (columns: LayoutColumn[]): LayoutTick[] => {
    type Tick = LayoutTick & { onGrid: boolean };
    const ticks: Tick[] = [];
    let current: Tick | null = null;
    columns.forEach((column, i) => {
        if (column.gapEnd !== undefined) {
            ticks.push({ label: null, span: 1, onGrid: true });
            current = null;
            return;
        }
        const previous = i > 0 ? columns[i - 1] : null;
        const firstOfNumber = !previous || previous.gapEnd !== undefined || previous.resNum !== column.resNum;
        // Every fifth number, on 1, 6, 11... (and -4, -9...)
        const onGrid = firstOfNumber && ((column.resNum % 5) + 5) % 5 === 1;
        if (onGrid || !current) {
            current = { label: column.resNum, span: 1, onGrid };
            ticks.push(current);
        } else {
            current.span++;
        }
    });
    // A tick off the grid (the first one, and the first after a gap) says where the numbering is, room allowing
    return ticks.map(({ label, span, onGrid }) => ({ label: onGrid || span >= 3 ? label : null, span }));
};

/**
 * The layout of these sequences, shown together.
 * @param collapseGapsOver - A run of more numbers than this with no residue in any of the sequences takes one
 * column, not one each (0: every run)
 */
export const buildLayout = (sequences: SeqElement[], collapseGapsOver: number = DEFAULT_COLLAPSE_GAPS_OVER): SeqViewerLayout => {
    // The numbers that have residues, and those that have some with an insertion code
    const present = new Set<number>();
    const withInsCodes = new Set<number>();
    for (const sequence of sequences) {
        for (const residue of sequence.residues) {
            const num = displayNumber(sequence, residue);
            if (!Number.isFinite(num)) continue;
            present.add(num);
            if (residue.insCode) withInsCodes.add(num);
        }
    }
    if (present.size === 0) return sequences.length === 0 ? EMPTY_LAYOUT : { ...EMPTY_LAYOUT, rows: sequences.map(sequence => ({ sequence, cells: [], hidden: 0 })) };

    const insCodes = new Map<number, string[]>();
    if (withInsCodes.size > 0) {
        for (const sequence of sequences) {
            const ofSequence = new Map<number, string[]>();
            for (const residue of sequence.residues) {
                const num = displayNumber(sequence, residue);
                if (!withInsCodes.has(num)) continue;
                const codes = ofSequence.get(num);
                const code = residue.insCode ?? "";
                if (!codes) ofSequence.set(num, [code]);
                else if (!codes.includes(code)) codes.push(code);
            }
            for (const [num, codes] of ofSequence) {
                const merged = insCodes.get(num);
                if (!merged) insCodes.set(num, codes);
                else mergeInsCodes(merged, codes);
            }
        }
    }

    const columns: LayoutColumn[] = [];
    /** The first column of each number */
    const firstColumn = new Map<number, number>();
    const numbers = [...present].sort((a, b) => a - b);
    numbers.forEach((num, i) => {
        if (i > 0) {
            const from = numbers[i - 1] + 1;
            const length = num - from;
            if (length > Math.max(collapseGapsOver, 0)) {
                columns.push({ resNum: from, insCode: "", gapEnd: num - 1 });
            } else {
                for (let missing = from; missing < num; missing++) {
                    firstColumn.set(missing, columns.length);
                    columns.push({ resNum: missing, insCode: "" });
                }
            }
        }
        firstColumn.set(num, columns.length);
        const codes = insCodes.get(num);
        if (codes) codes.forEach(insCode => columns.push({ resNum: num, insCode }));
        else columns.push({ resNum: num, insCode: "" });
    });

    const columnOf = (num: number, insCode: string): number => {
        let column = firstColumn.get(num);
        if (column === undefined) return -1;
        if (!withInsCodes.has(num)) return column;
        for (; column < columns.length && columns[column].resNum === num && columns[column].gapEnd === undefined; column++) {
            if (columns[column].insCode === insCode) return column;
        }
        return -1;
    };

    const rows: LayoutRow[] = sequences.map(sequence => {
        const cells: (LayoutCell | null)[] = new Array(columns.length).fill(null);
        const offset = sequence.residuesDisplayOffset ?? 0;
        const numbersOfSequence = new Set<number>();
        let first = columns.length;
        let last = -1;
        let hidden = 0;
        for (const residue of sequence.residues) {
            const num = residue.resNum + offset;
            const insCode = residue.insCode ?? "";
            const column = columnOf(num, insCode);
            if (column < 0) continue;
            if (cells[column]) {
                hidden++;
                continue;
            }
            cells[column] = { residue, missing: false, key: residueKey(sequence.molNo, sequence.chain, residue.resNum, insCode) };
            numbersOfSequence.add(num);
            if (column < first) first = column;
            if (column > last) last = column;
        }
        if (sequence.missingAs !== "none") {
            const resCode = sequence.missingAs ? sequence.missingAs : "-";
            for (let column = first + 1; column < last; column++) {
                const { resNum, gapEnd } = columns[column];
                if (cells[column] || gapEnd !== undefined || numbersOfSequence.has(resNum) || firstColumn.get(resNum) !== column) continue;
                cells[column] = { residue: { resNum: resNum - offset, insCode: "", resCode, resCID: "" }, missing: true, key: null };
            }
        }
        return { sequence, cells, hidden };
    });

    return { columns, rows, ticks: tickMarks(columns) };
};
