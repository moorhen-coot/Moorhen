/**
 * Side chains shown over a ribbon from the wheel, drawn as sticks without the backbone so they join
 * the ribbon at CA - what the picture wizard's "ribbons and side chains" draws for a whole molecule.
 *
 * One representation per molecule (the user, 2026-12-15: "could the side chain on/off be a single
 * representation? it should be able to just add the CID to an existing one?"), found by its tag
 * (MoleculeRepresentation.tag, kept by sessions and scenes): showing a residue's side chain adds it
 * to that representation's CID, hiding takes it out, and the last one hidden removes the
 * representation. It is a custom representation like any other, so the representations panel
 * lists it and it can be restyled or removed there too.
 *
 * Its CID is written here, as runs of residues: `//A/30-34/!O,C,N,H:*||//A/40/!O,C,N,H:*`. A piece
 * in any other form (edited by hand in the panel) is kept as it is, and shows nothing as shown.
 */
import { addCustomRepresentation, removeCustomRepresentation } from "@/store";
import type { MoorhenMolecule } from "@/utils/MoorhenMolecule";
import { MoleculeRepresentation } from "@/utils/Representation/MoorhenMoleculeRepresentation";
import type { RadialItem } from "../types";

export const SIDE_CHAINS_TAG = "radial-menu:side-chains";

/** A residue's atoms other than its backbone, as the representation builder writes them. */
const SIDE_CHAIN_ATOMS = "/!O,C,N,H:*";
const RUN = /^\/\/([^/]+)\/(-?\d+)(?:-(-?\d+))?\/!O,C,N,H:\*$/;

export type SideChainResidue = { chain: string; resNo: number };

const key = (residue: SideChainResidue): string => `${residue.chain}/${residue.resNo}`;

/** The residues of runs, one by one. */
export const residuesOfRuns = (runs: { chain: string; from: number; to: number }[]): SideChainResidue[] =>
    runs.flatMap(({ chain, from, to }) =>
        Array.from({ length: Math.abs(to - from) + 1 }, (_, index) => ({ chain, resNo: Math.min(from, to) + index }))
    );

/** Residues as runs of consecutive numbers, per chain, as one CID of their side chains. */
export const sideChainsCid = (residues: SideChainResidue[]): string => {
    const sorted = [...new Map(residues.map(residue => [key(residue), residue])).values()].sort((a, b) =>
        a.chain === b.chain ? a.resNo - b.resNo : a.chain < b.chain ? -1 : 1
    );
    const runs: { chain: string; from: number; to: number }[] = [];
    for (const { chain, resNo } of sorted) {
        const last = runs[runs.length - 1];
        if (last && last.chain === chain && last.to === resNo - 1) last.to = resNo;
        else runs.push({ chain, from: resNo, to: resNo });
    }
    return runs.map(({ chain, from, to }) => `//${chain}/${from === to ? from : `${from}-${to}`}${SIDE_CHAIN_ATOMS}`).join("||");
};

/** What a side-chains CID shows: the residues of its runs, and any piece in another form. */
export const parseSideChainsCid = (cid: string): { residues: SideChainResidue[]; others: string[] } => {
    const runs: { chain: string; from: number; to: number }[] = [];
    const others: string[] = [];
    for (const piece of cid.split("||").filter(piece => piece.length > 0)) {
        const match = RUN.exec(piece);
        if (match) {
            const from = parseInt(match[2]);
            runs.push({ chain: match[1], from, to: match[3] !== undefined ? parseInt(match[3]) : from });
        } else {
            others.push(piece);
        }
    }
    return { residues: residuesOfRuns(runs), others };
};

/**
 * Show the side chains of `residues` (adding them to the molecule's side-chains representation,
 * made if it has none), or hide them if every one is shown already. `of` names them in the hint
 * ("SER 34", "the selection").
 */
export const sideChainsItem = (molecule: MoorhenMolecule, residues: SideChainResidue[], of: string): RadialItem => {
    const plural = residues.length > 1;
    const noun = plural ? "side chains" : "side chain";
    const representation = molecule.representations.find(candidate => candidate.tag === SIDE_CHAINS_TAG);
    const current = representation ? parseSideChainsCid(representation.cid) : { residues: [], others: [] };
    const shown = new Set(current.residues.map(key));
    const wanted = new Set(residues.map(key));

    // A new CID for the representation: drawn again, or the representation gone when nothing is left
    const showOnly = async (kept: SideChainResidue[]) => {
        const pieces = [sideChainsCid(kept), ...current.others].filter(piece => piece.length > 0);
        if (pieces.length > 0)
            await representation.edit({ representationStyle: representation.style, ruleType: "cid", cid: pieces.join("||") });
        else molecule.removeRepresentation(representation.uniqueId);
        return pieces.length > 0;
    };

    if (representation && residues.every(residue => shown.has(key(residue)))) {
        return {
            id: "sideChains.hide",
            label: `Hide ${noun}`,
            hint: `Hide the ${noun} of ${of}`,
            icon: { svg: "MatSymVisibilityOff" },
            run: async env => {
                if (!(await showOnly(current.residues.filter(residue => !wanted.has(key(residue)))))) {
                    env.dispatch(removeCustomRepresentation(representation));
                }
            },
        };
    }
    return {
        id: "sideChains.show",
        label: plural ? "Side chains" : "Side chain",
        hint: `Show the ${noun} of ${of} as sticks`,
        icon: { svg: "MatSymVisibility" },
        run: async env => {
            if (representation) {
                await showOnly([...current.residues, ...residues]);
                return;
            }
            const made = await MoleculeRepresentation.create({
                representationStyle: "CBs",
                molecule,
                ruleType: "cid",
                cid: sideChainsCid(residues),
                isCustom: true,
                tag: SIDE_CHAINS_TAG,
            });
            if (made) env.dispatch(addCustomRepresentation(made));
        },
    };
};
