/**
 * What is wrong with what was right-clicked, said above the wheel: each warning names a problem
 * and, clicked, fixes it. A sign for each also goes in the wheel's open centre, near where the
 * pointer starts, as there is no room there for the words.
 *
 * The checks run once the wheel is up (MoorhenRadialMenu), so a slow one never holds it back: a
 * warning shows when its check is done. A check is a function from the target to a warning or
 * nothing; `CHECKS` is the list.
 */
import type { RootState } from "@/store";
import { missingAtomNames, monomerLibraryHeavyAtoms } from "@/utils/residueCompleteness";
import { runResidueEdit } from "./actions/residueEdit";
import type { MenuTarget, RadialWarning, ResidueTarget } from "./types";

/** How many atom names a warning spells out before it counts the rest. */
const NAMED_ATOMS = 5;

/**
 * A standard amino acid with atoms missing - a side chain deleted, or never built.
 *
 * Only what Coot can rebuild (the 20 and MSE): elsewhere a missing atom is often meant (the O1
 * of a linked sugar, the leaving atoms of a bound ligand) and there is nothing to fix it with.
 */
const missingAtoms = async (target: ResidueTarget): Promise<RadialWarning | null> => {
    if (!target.isStandard) return null;
    const { molecule, spec } = target;
    const expected = await monomerLibraryHeavyAtoms(spec.res_name, molecule.monomerLibraryPath);
    if (!expected) return null;
    const atoms = await molecule.gemmiAtomsForCid(`//${spec.chain_id}/${spec.res_no}/*`);
    const present = atoms.filter(atom => atom.res_name === spec.res_name).map(atom => atom.name);
    // Nothing found for a residue that was clicked: the structure changed under the check
    if (present.length === 0) return null;
    const missing = missingAtomNames(expected, present);
    if (missing.length === 0) return null;
    const named = missing.slice(0, NAMED_ATOMS).join(" ");
    const more = missing.length > NAMED_ATOMS ? ` +${missing.length - NAMED_ATOMS}` : "";
    return {
        id: "warning.missingAtoms",
        label: `Incomplete residue: ${named}${more} missing`,
        hint: "Click to rebuild it",
        run: env =>
            runResidueEdit(target, env, () =>
                molecule.moorhenInstance.workerCommand.fill_partial_residue(molecule.molNo, spec.chain_id, spec.res_no, spec.ins_code)
            ),
    };
};

const RESIDUE_CHECKS: ((target: ResidueTarget, state: RootState) => Promise<RadialWarning | null>)[] = [missingAtoms];

/** The warnings for a target, in the order of the checks. A check that fails is reported and gives none. */
export const warningsFor = async (target: MenuTarget, state: RootState): Promise<RadialWarning[]> => {
    // Fixes to the model: for a residue clicked on the model, not on a ribbon or a surface
    if (target.kind !== "residue" || target.drawnAs !== "model") return [];
    const found = await Promise.all(
        RESIDUE_CHECKS.map(check =>
            check(target, state).catch(err => {
                console.error("Radial menu: a residue check failed", err);
                return null;
            })
        )
    );
    return found.filter(warning => warning !== null);
};
