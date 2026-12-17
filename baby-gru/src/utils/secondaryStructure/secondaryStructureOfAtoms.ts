/**
 * A molecule's secondary structure record, kept against its atom list (which Moorhen replaces whenever the
 * coordinates change): the ribbons, the colour rule and anything else that asks share one calculation.
 */
import { BackboneAtomInfo } from "./backbone";
import { SecondaryStructure, secondaryStructureFromAtoms } from "./secondaryStructure";

const records = new WeakMap<object, Map<boolean, SecondaryStructure>>();

/**
 * The record of these atoms (a molecule's whole atom list). `piOverAlpha` false gives the 1983 priority, alpha
 * helix before pi helix, which the ribbons ask for when they draw alpha helices only (ribbonPolicy.ts).
 */
export const secondaryStructureOfAtoms = (atoms: ArrayLike<BackboneAtomInfo>, piOverAlpha: boolean = true): SecondaryStructure => {
    let byPriority = records.get(atoms);
    if (!byPriority) records.set(atoms, (byPriority = new Map()));
    let record = byPriority.get(piOverAlpha);
    if (!record) byPriority.set(piOverAlpha, (record = secondaryStructureFromAtoms(atoms, { piOverAlpha })));
    return record;
};
