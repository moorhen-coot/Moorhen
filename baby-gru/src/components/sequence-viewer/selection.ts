/**
 * The selection the sequence viewer shows, made ready to be asked "is this residue in it?" for every residue box:
 * ranges of residues, CIDs (one, several joined by "||", or a list), or any mix of them. No React, no DOM.
 */
import { type MatchAtom, type ParsedCid, cidMatchesResidue, parseCid } from "../../utils/ribbons/cidMatcher";
import type { ResiduesCidSelection, ResiduesSelection, SeqViewerSelection } from "./MoorhenSeqViewTypes";
import { compareResidueIds, dottedInsCodes } from "./residues";

export type CompiledSelection = {
    matches: (molNo: number, chain: string, resNum: number, insCode: string, resName: string) => boolean;
    /** The selection as one range of residues in one chain, if that is all it is: what a shift-click extends */
    range: ResiduesSelection | null;
};

type ResidueEnd = { resNum: number; insCode?: string };

/** The range between two residues of a chain, whichever comes first. */
export const rangeSelection = (molNo: number, chain: string, a: ResidueEnd, b: ResidueEnd): ResiduesSelection => {
    const [lo, hi] = compareResidueIds(a.resNum, a.insCode ?? "", b.resNum, b.insCode ?? "") <= 0 ? [a, b] : [b, a];
    const selection: ResiduesSelection = { molNo, chain, range: [lo.resNum, hi.resNum] };
    if (lo.insCode || hi.insCode) selection.insCodes = [lo.insCode ?? "", hi.insCode ?? ""];
    return selection;
};

/** A selection with a range added to it as a piece of its own: the selection is kept, whatever it is made of. */
export const withAddedRange = (selection: SeqViewerSelection | null | undefined, range: ResiduesSelection): SeqViewerSelection => [
    ...(!selection ? [] : Array.isArray(selection) ? selection : [selection]),
    range,
];

/** A range selection with its ends in order, and their insertion codes filled in. */
const orderedRange = (selection: ResiduesSelection): Required<ResiduesSelection> => {
    const ordered = rangeSelection(
        selection.molNo,
        selection.chain,
        { resNum: selection.range[0], insCode: selection.insCodes?.[0] },
        { resNum: selection.range[1], insCode: selection.insCodes?.[1] }
    );
    return { ...ordered, insCodes: ordered.insCodes ?? ["", ""] };
};

const isCidSelection = (selection: ResiduesSelection | ResiduesCidSelection): selection is ResiduesCidSelection =>
    (selection as ResiduesCidSelection).cid !== undefined;

/** One CID as a range of one chain, if it is no more than that. */
const cidAsRange = (molNo: number, cid: ParsedCid): ResiduesSelection | null => {
    if (!cid.chains || cid.chains.negate || cid.chains.names.size !== 1 || !cid.range || cid.resNames) return null;
    // An end with any insertion code ("10.*") is not one residue
    if (cid.range.loIns === null || cid.range.hiIns === null) return null;
    const [chain] = cid.chains.names;
    return rangeSelection(
        molNo,
        chain,
        { resNum: cid.range.lo, insCode: cid.range.loIns },
        { resNum: cid.range.hi, insCode: cid.range.hiIns }
    );
};

/** The CIDs of a molecule, those naming chains found by chain. */
type MoleculeCids = { byChain: Map<string, ParsedCid[]>; anyChain: ParsedCid[] };

// One object for every test, rather than one per residue box
const scratch: MatchAtom = { model: "", chain: "", seqNum: 0, insCode: "", resName: "", atomName: "", element: "", altLoc: "" };

/**
 * Make a selection ready for testing residues against. A CID is read for the residues it names: its model and
 * atoms are ignored. One the CID matcher cannot read (see ribbons/cidMatcher.ts) is left out, with a warning.
 */
export const compileSelection = (selection: SeqViewerSelection | null | undefined): CompiledSelection | null => {
    if (!selection) return null;
    const items = Array.isArray(selection) ? selection : [selection];
    const ranges: Required<ResiduesSelection>[] = [];
    const cids = new Map<number, MoleculeCids>();
    let single: ResiduesSelection | null = null;
    let count = 0;

    for (const item of items) {
        if (!item) continue;
        if (!isCidSelection(item)) {
            if (!item.range) continue;
            const range = orderedRange(item);
            ranges.push(range);
            single = range;
            count++;
            continue;
        }
        const parts = (Array.isArray(item.cid) ? item.cid : [item.cid]).flatMap(cid => (cid ? cid.split("||") : []));
        for (const part of parts) {
            if (part.trim() === "") continue;
            const parsed = parseCid(dottedInsCodes(part));
            if (!parsed) {
                console.warn(`Sequence viewer: cannot show the selection ${part}`);
                // Not a single range any more, whatever else there is
                count += 2;
                continue;
            }
            let ofMolecule = cids.get(item.molNo);
            if (!ofMolecule) cids.set(item.molNo, (ofMolecule = { byChain: new Map(), anyChain: [] }));
            const residues: ParsedCid = { ...parsed, models: null };
            if (residues.chains && !residues.chains.negate) {
                for (const chain of residues.chains.names) {
                    const list = ofMolecule.byChain.get(chain);
                    if (list) list.push(residues);
                    else ofMolecule.byChain.set(chain, [residues]);
                }
            } else {
                ofMolecule.anyChain.push(residues);
            }
            single = cidAsRange(item.molNo, residues);
            count++;
        }
    }
    if (count === 0) return null;

    const matches = (molNo: number, chain: string, resNum: number, insCode: string, resName: string): boolean => {
        for (const range of ranges) {
            if (
                range.molNo === molNo &&
                range.chain === chain &&
                compareResidueIds(resNum, insCode, range.range[0], range.insCodes[0]) >= 0 &&
                compareResidueIds(resNum, insCode, range.range[1], range.insCodes[1]) <= 0
            ) {
                return true;
            }
        }
        const ofMolecule = cids.get(molNo);
        if (!ofMolecule) return false;
        const ofChain = ofMolecule.byChain.get(chain);
        if (!ofChain && ofMolecule.anyChain.length === 0) return false;
        scratch.chain = chain;
        scratch.seqNum = resNum;
        scratch.insCode = insCode;
        scratch.resName = resName;
        if (ofChain) for (const cid of ofChain) if (cidMatchesResidue(cid, scratch)) return true;
        for (const cid of ofMolecule.anyChain) if (cidMatchesResidue(cid, scratch)) return true;
        return false;
    };

    return { matches, range: count === 1 ? single : null };
};
