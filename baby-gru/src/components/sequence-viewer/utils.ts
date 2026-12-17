import { useSelector, useStore } from "react-redux";
import { Dispatch, UnknownAction } from "redux";
import { useCallback, useMemo } from "react";
import { ResidueValidationData, ValidationData } from "@/InstanceManager/CommandCentre/WorkerWrapper";
import { useMoorhenInstance } from "@/InstanceManager/useMoorhenInstance";
import { setShownControl } from "@/store/globalUISlice";
import { libcootApi } from "@/types/libcoot";
import { RootState } from "../../store/MoorhenReduxStore";
import { type ResidueSelection, setResidueSelection } from "../../store/generalStatesSlice";
import type { ColourRule } from "../../utils/MoorhenColourRule";
import type { MoorhenMolecule, Sequence } from "../../utils/MoorhenMolecule";
import { parseMultiCid } from "../../utils/ribbons/cidMatcher";
import { sequenceIsValid } from "../../utils/utils";
import type {
    HoveredResidue,
    HoveredResidueSubscription,
    ResidueColours,
    ResidueColoursSubscription,
    ResiduesSelection,
    SeqElement,
    SeqViewerSelection,
} from "./MoorhenSeqViewTypes";
import { type CompiledColourRule, cidsToResolve, colourResidues, compileColourRule, resolvedResidueKey } from "./residueColours";
import { compareResidueIds, dottedInsCodes, oneLetterCode, parseResidueCid, residueNumberCid } from "./residues";

export const stringToSeqViewer = (
    seqAsString: string,
    start?: number,
    name?: string,
    molName?: string,
    molNo?: number,
    chain?: string
): SeqElement => {
    const sequence: SeqElement = {
        molName: molName ? molName : "",
        chain: chain ? chain : "",
        molNo: molNo ? molNo : 0,
        displayName: name ? name : "",
        residues: [],
    };
    let resNum = start ? start : 1;
    for (const res of seqAsString) {
        sequence.residues.push({
            resNum: resNum,
            resCode: res,
            resCID: "/" + sequence.molNo + "/" + sequence.chain + "/" + resNum,
        });
        resNum++;
    }
    return sequence;
};

/**
 * A molecule's sequence as the viewer shows it.
 *
 * A residue of the molecule comes with its number only, and a one-letter code only if it is a standard residue;
 * its CID (written by gemmi: "//A/100A(TYR)/") has the rest. So the insertion code and the residue name are read
 * from the CID, the CID is written again with the insertion code after a dot (which gemmi, Coot and the CID
 * matcher all read), and a residue without a code is given its parent's (MSE: M), or X.
 */
export function moorhenSequenceToSeqViewer(sequence: Sequence, molName: string, molNo: number): SeqElement | null {
    if (sequence && sequence.sequence.length > 0) {
        return {
            molName: molName,
            chain: sequence.chain,
            molNo: molNo,
            residues: sequence.sequence.map(residue => {
                const id = parseResidueCid(residue.cid);
                const insCode = id?.insCode ?? "";
                const resName = id?.resName ?? undefined;
                return {
                    resNum: residue.resNum,
                    insCode,
                    resName,
                    resCode: residue.resCode ? residue.resCode : oneLetterCode(resName),
                    resCID:
                        insCode && id.resNum === residue.resNum
                            ? `//${sequence.chain}/${residueNumberCid(residue.resNum, insCode)}${resName ? `(${resName})` : ""}/`
                            : residue.cid,
                };
            }),
        } as SeqElement;
    }
    return null;
}

/**
 * The sequences of a molecule's chains as the viewer shows them. They carry no colour: the molecule's colour
 * rules are applied by the viewer itself, outside React (see useResidueColoursSubscription).
 */
export function MoleculeToSeqViewerSequences(molecule: MoorhenMolecule | null): SeqElement[] {
    if (!molecule) return [];
    return molecule.sequences
        .filter(sequence => sequenceIsValid(sequence.sequence))
        .map(sequence => moorhenSequenceToSeqViewer(sequence, molecule.name, molecule.molNo))
        .filter(sequence => sequence !== null);
}

/** The rules of a colour rule as the viewer applies them, kept until the rule changes: a property rule has one per residue. */
const compiledRules = new WeakMap<ColourRule, { signature: string; rules: CompiledColourRule[] }>();

const compiledColourRules = (rule: ColourRule): CompiledColourRule[] => {
    const signature = rule.isMultiColourRule ? rule.multiColourData : `${rule.cid}^${rule.color}`;
    const kept = compiledRules.get(rule);
    if (kept && kept.signature === signature) return kept.rules;
    let rules: CompiledColourRule[] = [];
    try {
        rules = rule.getUserDefinedColours().map(compileColourRule);
    } catch (err) {
        console.warn(`Sequence viewer: cannot read the colour rule ${rule.label}`, err);
    }
    compiledRules.set(rule, { signature, rules });
    return rules;
};

/**
 * The colour of each residue of a molecule's sequences under its colour rules (`defaultColourRules`, all of them,
 * in order: see residueColours.ts). At once if the CID matcher reads every rule, which it does of those Moorhen
 * writes; a rule it does not read is asked of gemmi, and the colours are then promised.
 *
 * A rule whose colours are worked out from the molecule (colour by secondary structure) is brought up to date
 * first (ColourRule.update), as a draw of the 3D view does: the viewer may be asked before the next draw, or
 * with nothing drawn in these rules. The colours are then promised too.
 */
export const moleculeResidueColours = (molecule: MoorhenMolecule): ResidueColours | Promise<ResidueColours> => {
    // A surface coloured by its own potential has no colour to give a residue
    const colourRules = (molecule.defaultColourRules ?? []).filter(rule => rule.ruleType !== "electrostatics");
    const workedOut = colourRules.filter(rule => rule.isSecondaryStructureRule);
    if (workedOut.length === 0) return residueColoursUnder(molecule, colourRules);
    return (async () => {
        for (const rule of workedOut) {
            try {
                await rule.update();
            } catch (err) {
                console.warn(`Sequence viewer: cannot bring the colour rule ${rule.label} up to date`, err);
            }
        }
        return residueColoursUnder(molecule, colourRules);
    })();
};

const residueColoursUnder = (molecule: MoorhenMolecule, colourRules: readonly ColourRule[]): ResidueColours | Promise<ResidueColours> => {
    const rules = colourRules.flatMap(compiledColourRules);
    const unread = cidsToResolve(rules);
    if (unread.length === 0) return colourResidues(molecule.seqViewerData, rules);
    return (async () => {
        const resolved = new Map<string, Set<string>>();
        for (const cid of unread) {
            const residues = new Set<string>();
            try {
                for (const atom of await molecule.gemmiAtomsForCid(cid)) {
                    const id = parseResidueCid(`//${atom.chain_id}/${atom.res_no}`);
                    if (id) residues.add(resolvedResidueKey(id.chain, id.resNum, id.insCode));
                }
            } catch (err) {
                console.warn(`Sequence viewer: cannot colour by the selection ${cid}`, err);
            }
            resolved.set(cid, residues);
        }
        return colourResidues(molecule.seqViewerData, rules, resolved);
    })();
};

/**
 * A molecule's residue colours (see moleculeResidueColours) as a subscription for MoorhenSequenceViewer: worked
 * out again when its colour rules change (MoorhenMolecule.subscribeToColourRules) or its atoms do, once per frame
 * however many changes there are, and applied by the viewer outside React.
 */
export const useResidueColoursSubscription = (molecule: MoorhenMolecule | null): ResidueColoursSubscription => {
    const moorhenInstance = useMoorhenInstance();
    return useCallback(
        (callback: (colours: ResidueColours | null) => void) => {
            if (!molecule) {
                callback(null);
                return () => {};
            }
            let stopped = false;
            let frame: number | null = null;
            let latest = 0;
            const update = () => {
                frame = null;
                const run = ++latest;
                let colours: ResidueColours | Promise<ResidueColours>;
                try {
                    colours = moleculeResidueColours(molecule);
                } catch (err) {
                    console.warn("Sequence viewer: cannot work out the residue colours", err);
                    return;
                }
                if (!(colours instanceof Promise)) {
                    callback(colours);
                    return;
                }
                colours.then(
                    result => {
                        if (!stopped && run === latest) callback(result);
                    },
                    err => console.warn("Sequence viewer: cannot work out the residue colours", err)
                );
            };
            const schedule = () => {
                if (frame === null) frame = requestAnimationFrame(update);
            };
            update();
            const unsubscribeFromRules = molecule.subscribeToColourRules(schedule);
            const unsubscribeFromMolecule = moorhenInstance.newMoleculeChangedCallback(schedule, molecule.uniqueId);
            return () => {
                stopped = true;
                if (frame !== null) cancelAnimationFrame(frame);
                unsubscribeFromRules();
                unsubscribeFromMolecule();
            };
        },
        [molecule, moorhenInstance]
    );
};


export const cootValidationDataToSeqViewer = (cootData, valueName: string): ValidationData => {
    const validationData: ValidationData = {};
    const chainIDs: string[] = Array.from(new Set(cootData.map(item => item.chainId)));

    for (const chainId of chainIDs) {
        const residues: ResidueValidationData[] = cootData
            .filter(item => item.chainId === chainId)
            .map(item => ({ seqNum: item.seqNum, insCode: " ", resName: item.restype, [valueName]: item.value }));
        validationData[chainId] = residues;
    }
    return validationData;
};

export const cootMMRCCToSeqViewer = (cootData: libcootApi.MMRCCStatsJS): ValidationData => {
    const chainID = cootData["All atoms"][0].chainId;
    const validationData: ValidationData = {};
    const residues: ResidueValidationData[] = cootData["All atoms"].map(item => ({
        seqNum: item.resNum,
        "MMRRCC All Atoms": item.correlation,
        "MMRRCC Side Chain": cootData["Side-chains"].find(i => i.resNum === item.resNum)?.correlation ?? null,
    }));
    validationData[chainID] = residues;
    return validationData;
};

export const addValidationDataToSeqViewerSequences = (
    sequences: SeqElement[],
    validationData: ValidationData,
    category: string,
    reverseGradient?: boolean,
    scoreTransform?: (value: number) => number,
): SeqElement[] => {




    const newSequences = [...sequences];
    for (const sequence of newSequences) {
        const validationTracks = new Map<string, {categorie: string, name: string }>();
        for (const track of sequence.validationTracks ?? []) {
            const trackKey = `${track.categorie}::${track.name}`;
            validationTracks.set(trackKey, { categorie: track.categorie, name: track.name });
        }
        const chainValidationData = validationData[sequence.chain];
        if (!chainValidationData) {
            continue;
        }
        // By number and insertion code where the data says which residue of a number it is for, else by number
        const chainValidationBySeqNum = new Map<number, ResidueValidationData>();
        const chainValidationByResidue = new Map<string, ResidueValidationData>();
        for (const entry of chainValidationData) {
            // Preserve previous behavior of Array.find by keeping the first match for each seqNum.
            if (!chainValidationBySeqNum.has(entry.seqNum)) {
                chainValidationBySeqNum.set(entry.seqNum, entry);
            }
            const residueId = `${entry.seqNum}|${(entry.insCode ?? "").trim()}`;
            if (!chainValidationByResidue.has(residueId)) {
                chainValidationByResidue.set(residueId, entry);
            }
        }
        for (const residue of sequence.residues) {
            const resValidation =
                chainValidationByResidue.get(`${residue.resNum}|${residue.insCode ?? ""}`) ??
                // A residue with an insertion code is not given the data of the one that has its number and none
                (residue.insCode ? undefined : chainValidationBySeqNum.get(residue.resNum));
            if (resValidation) {
                if (!residue.validationData) {
                    residue.validationData = {};
                }
                for (const [key, value] of Object.entries(resValidation)) {
                    if (key !== "seqNum" && key !== "insCode" && key !== "resName") {
                        if (typeof value === "number") {
                            if (!residue.validationData[key]) {
                                residue.validationData[key] = { value: null };
                            }
                            if (scoreTransform) {
                                residue.validationData[key] = {
                                    value: [scoreTransform(value), value],
                                    reverseGradient: reverseGradient ?? false,
                                    category: key.includes("Rota") || key.includes("Rama") ? "Ramachandran & Rotamer" : category,
                                };
                            } else {
                                residue.validationData[key] = {
                                    value: value,
                                    reverseGradient: reverseGradient ?? false,
                                    category: category,
                                };
                            }
                            const trackCategory = key.includes("Rota") || key.includes("Rama") ? "Ramachandran & Rotamer" : category;
                            const trackKey = `${trackCategory}::${key}`;
                            validationTracks.set(trackKey, { categorie: trackCategory, name: key });
                        }
                    }
                }
            }

        }
        sequence.validationTracks = Array.from(validationTracks.values());
    }
    return newSequences;
};

/**
 * Moorhen's residue selection as the viewer shows it: every residue its CIDs select, in whatever chains, when it
 * has CIDs (one, or several: `isMultiCid`) that the CID matcher reads; else the range from its first residue to
 * its second, as far as they are in one chain.
 */
export const MoorhenSelectionToSeqViewer = (residueSelection: ResidueSelection): SeqViewerSelection | null => {
    if (!residueSelection?.molecule) return null;
    const molNo = residueSelection.molecule.molNo;
    const cids = (Array.isArray(residueSelection.cid) ? residueSelection.cid : [residueSelection.cid]).filter(cid => !!cid);
    if (cids.length > 0 && cids.every(cid => parseMultiCid(dottedInsCodes(cid)) !== null)) {
        return { molNo, cid: cids };
    }
    const first = parseResidueCid(residueSelection.first);
    if (!first) return null;
    const second = parseResidueCid(residueSelection.second);
    const last = second && second.chain === first.chain ? second : first;
    const selection: ResiduesSelection = { molNo, chain: first.chain, range: [first.resNum, last.resNum] };
    if (first.insCode || last.insCode) selection.insCodes = [first.insCode, last.insCode];
    return selection;
};

/** A residue selection's pieces, each a CID: its CIDs, or the one residue it starts at when it has no more. */
const selectionPieces = (residueSelection: ResidueSelection): string[] => {
    const cids = (Array.isArray(residueSelection.cid) ? residueSelection.cid : [residueSelection.cid]).filter(cid => !!cid);
    if (cids.length > 0) return cids;
    const first = parseResidueCid(residueSelection.first);
    if (!first) return [];
    const residue = residueNumberCid(first.resNum, first.insCode);
    return [`/*/${first.chain}/${residue}-${residue}/*`];
};

/**
 * Make the range of residues selected in a sequence viewer Moorhen's residue selection, and draw it.
 * @param addTo - The residue selection there is, for a range made to be added to it (Control held in the viewer):
 * the selection is then that one and the range, as a piece of its own. One of another molecule, or an empty one,
 * is replaced as without it.
 */
export const handleResiduesSelection = (
    selection: ResiduesSelection,
    molecule: MoorhenMolecule,
    dispatch: Dispatch<UnknownAction>,
    addTo?: ResidueSelection | null
) => {
    if (selection.molNo !== molecule.molNo) return;
    let first = residueNumberCid(selection.range[0], selection.insCodes?.[0]);
    let second = residueNumberCid(selection.range[1], selection.insCodes?.[1]);
    if (compareResidueIds(selection.range[0], selection.insCodes?.[0] ?? "", selection.range[1], selection.insCodes?.[1] ?? "") > 0) {
        [first, second] = [second, first];
    }
    const range = "/*/" + selection.chain + "/" + first + "-" + second + "/*";
    const pieces = addTo?.molecule?.molNo === molecule.molNo ? selectionPieces(addTo) : [];
    // Adding a piece it already has changes nothing
    if (pieces.includes(range)) return;
    const cids = [...pieces, range];
    const newSelection: ResidueSelection =
        pieces.length > 0
            ? { ...addTo, molecule, cid: cids, isMultiCid: true, label: cids.join("||") }
            : {
                  molecule: molecule,
                  first: "/1/" + selection.chain + "/" + first + "/CA",
                  second: "/1/" + selection.chain + "/" + second + "/CA",
                  cid: range,
                  isMultiCid: false,
                  label: range,
              };
    dispatch(setResidueSelection(newSelection));
    molecule.drawResidueSelection(cids.join("||"));
    dispatch(setShownControl({ name: "selectionTools" }));
};

/** The residue of a hovered atom (hoveringStates.hoveredAtom), as the viewer highlights it. */
const hoveredResidueOf = (hoveredAtom: RootState["hoveringStates"]["hoveredAtom"]): HoveredResidue | null => {
    if (!hoveredAtom?.cid || !hoveredAtom.molecule) return null;
    const residue = parseResidueCid(hoveredAtom.cid);
    if (!residue) return null;
    return { molNo: hoveredAtom.molecule.molNo, chain: residue.chain, resNum: residue.resNum, insCode: residue.insCode };
};

export const useHoveredResidue = (): HoveredResidue | null => {
    const hoveredAtom = useSelector((state: RootState) => state.hoveringStates.hoveredAtom);
    return useMemo(() => hoveredResidueOf(hoveredAtom), [hoveredAtom]);
};

/**
 * The hovered residue (hoveringStates.hoveredAtom) as a subscription for MoorhenSequenceViewer:
 * the hover changes at mouse rate, so it is read from the store outside React and the viewer
 * highlights the residue by DOM manipulation, with no component re-rendering.
 */
export const useHoveredResidueSubscription = (): HoveredResidueSubscription => {
    const store = useStore<RootState>();
    return useCallback(
        (callback: (residue: HoveredResidue | null) => void) => {
            let lastHoveredAtom: RootState["hoveringStates"]["hoveredAtom"] | undefined = undefined;
            const update = () => {
                const hoveredAtom = store.getState().hoveringStates.hoveredAtom;
                if (hoveredAtom === lastHoveredAtom) return;
                lastHoveredAtom = hoveredAtom;
                callback(hoveredResidueOf(hoveredAtom));
            };
            update();
            return store.subscribe(update);
        },
        [store]
    );
};
