import { useEffect, useState } from "react";
import type { MoorhenMolecule } from "../utils/MoorhenMolecule";

/**
 * Render again when a molecule's colour rules change (MoorhenMolecule.subscribeToColourRules): the list of its
 * default rules, or the selection or colours of one of its rules. For what shows the molecule's colours, such as
 * a representation's chip.
 * @param molecule - The molecule
 * @returns How many changes there have been since the component was mounted: something to depend on
 */
export const useColourRulesChanged = (molecule: Pick<MoorhenMolecule, "subscribeToColourRules"> | null | undefined): number => {
    const [changes, setChanges] = useState(0);
    useEffect(() => molecule?.subscribeToColourRules?.(() => setChanges(count => count + 1)), [molecule]);
    return changes;
};
