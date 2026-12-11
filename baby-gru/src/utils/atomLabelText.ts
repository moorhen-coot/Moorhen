/**
 * An atom's selection (as parseAtomInfoLabel writes it, /model/chain/resno(RES)/atom[:altloc]) the
 * way the hover panel shows it: "A - Ala 12 - CA". Chain, residue (name then number, insertion
 * code included) and atom, whichever of them the selection has.
 *
 * The residue name is read out of the brackets rather than by counting characters in from each
 * end: an insertion code after the bracket, or a two-letter nucleotide, would otherwise come out
 * wrong.
 */
export const naturalAtomLabel = (cid: string): string => {
    const { chain, residue, atom } = atomLabelParts(cid);
    return [chain, residue, atom].filter(Boolean).join(" - ");
};

/** An atom's selection in its parts, as people read them: "A", "Ala 12", "12", "CA". Empty where it has none. */
export const atomLabelParts = (cid: string): { chain: string; residue: string; residueNumber: string; atom: string } => {
    const parts = cid.split("/");
    const residueField = parts[3] ?? "";
    const residueCode = residueField.match(/\(([^)]*)\)/)?.[1] ?? "";
    const residueName = residueCode ? residueCode[0] + residueCode.slice(1).toLowerCase() : "";
    const insertionCode = residueField.split(").")[1] ?? "";
    const residueNumber = residueField.split("(")[0] + insertionCode;
    return { chain: parts[2] ?? "", residue: `${residueName} ${residueNumber}`.trim(), residueNumber, atom: parts[4] ?? "" };
};

/** An atom's B-factor and occupancy, as a label gives them. */
export const bFactorOccupancyText = (bFactor: number, occupancy: number): string => `B ${bFactor.toFixed(1)} · Occ ${occupancy.toFixed(2)}`;
