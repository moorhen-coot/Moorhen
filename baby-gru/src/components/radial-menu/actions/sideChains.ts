/**
 * Side chains shown over a ribbon from the wheel: a residue's, or a selection's, drawn as sticks
 * without the backbone so they join the ribbon at CA - what the picture wizard's "ribbons and side
 * chains" draws for a whole molecule. Each is a custom representation of its own, so the
 * representations panel lists it and it can be restyled or removed there as well as here.
 *
 * The wheel finds one it made by its CID: right-clicked again, the same residue or selection offers
 * to hide it.
 */
import { addCustomRepresentation, removeCustomRepresentation } from "@/store";
import type { MoorhenMolecule } from "@/utils/MoorhenMolecule";
import { MoleculeRepresentation } from "@/utils/Representation/MoorhenMoleculeRepresentation";
import type { RadialItem } from "../types";

/** A residue's atoms other than its backbone, as the representation builder writes them. */
const SIDE_CHAIN_ATOMS = "/!O,C,N,H:*";

/** The side chains of runs of residues, as one CID. */
export const sideChainsCid = (runs: { chain: string; from: number; to: number }[]): string =>
    runs.map(({ chain, from, to }) => `//${chain}/${from === to ? from : `${from}-${to}`}${SIDE_CHAIN_ATOMS}`).join("||");

/**
 * Show the side chains `cid` names (sideChainsCid), or hide them if the wheel showed them already.
 * `of` names them in the hint ("SER 34", "the selection"); `plural` says whether there are several.
 */
export const sideChainsItem = (molecule: MoorhenMolecule, cid: string, of: string, plural: boolean): RadialItem => {
    const noun = plural ? "side chains" : "side chain";
    const shown = molecule.representations.find(
        representation => representation.isCustom && representation.style === "CBs" && representation.cid === cid
    );
    if (shown) {
        return {
            id: "sideChains.hide",
            label: `Hide ${noun}`,
            hint: `Hide the ${noun} of ${of}`,
            icon: { svg: "MatSymVisibilityOff" },
            run: env => {
                molecule.removeRepresentation(shown.uniqueId);
                env.dispatch(removeCustomRepresentation(shown));
            },
        };
    }
    return {
        id: "sideChains.show",
        label: plural ? "Side chains" : "Side chain",
        hint: `Show the ${noun} of ${of} as sticks`,
        icon: { svg: "MatSymVisibility" },
        run: async env => {
            const representation = await MoleculeRepresentation.create({
                representationStyle: "CBs",
                molecule,
                ruleType: "cid",
                cid,
                isCustom: true,
            });
            if (representation) env.dispatch(addCustomRepresentation(representation));
        },
    };
};
