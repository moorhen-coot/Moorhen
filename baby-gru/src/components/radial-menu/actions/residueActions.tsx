/**
 * What can be done to a residue.
 *
 * Each block below builds one item, or nothing when the item does not apply to this residue -
 * a ligand gets no rotamers, a glycine no side chain to flip, a residue in mid-chain no "add
 * residue". Nothing is offered disabled.
 *
 * Groups sit in fixed directions so a direction keeps its meaning from one residue to the next:
 * fitting to the map is up, the side chain (or a ligand's conformation) left, the backbone and
 * building right, changing what the residue is - and deleting it - down.
 *
 * That is the wheel for a residue clicked on the model (bonds). Clicked on a ribbon or a surface
 * it is a small one: selecting, colouring, deleting the residue or its chain, and on a ribbon its side chain (drawnResidueModel).
 */
import { MoorhenModifyColourRulesCard } from "@/components/card/MoleculeCard/ModifyColourRulesCard";
import {
    enqueueSnackbar,
    removeMolecule,
    setHoveredAtom,
    setIsDraggingAtoms,
    setIsRotatingAtoms,
    setResidueSelection,
    setShownControl,
    triggerUpdate,
} from "@/store";
import type { RootState } from "@/store";
import { DNA_MUTATE_TYPES, PROTEIN_MUTATE_TYPES, RNA_MUTATE_TYPES, cootAtomCid } from "@/utils/residueKinds";
import { selectionCids } from "@/utils/residueSelectionCids";
import { cidToSpec, residueCidForRefinement } from "@/utils/utils";
import { ResidueCodePanel } from "../panels";
import type { RadialEnv, RadialGroup, RadialIcon, RadialItem, RadialMenuModel, ResidueTarget } from "../types";
import { runResidueEdit } from "./residueEdit";
import { sideChainsItem } from "./sideChains";

/** A variant of a parent item: shares its icon, and names both when shown away from it. */
const variant = (
    parent: { id: string; label: string; icon: RadialIcon; danger?: boolean },
    key: string,
    label: string,
    run: RadialItem["run"],
    extra: Partial<RadialItem> = {}
): RadialItem => ({
    id: `${parent.id}.${key}`,
    label,
    hint: `${parent.label}: ${label.toLowerCase()}`,
    icon: parent.icon,
    danger: parent.danger,
    run,
    ...extra,
});

const altSuffix = (target: ResidueTarget): string => (target.spec.alt_conf ? `:${target.spec.alt_conf}` : "");

/** Residue numbers `reach` either side of the residue, as a range for a CID. */
const residueWindow = (target: ResidueTarget, reach: number): string =>
    reach === 0 ? `${target.spec.res_no}` : `${target.spec.res_no - reach}-${target.spec.res_no + reach}`;

const isPolymer = (target: ResidueTarget): boolean =>
    target.residueClass === "protein" || target.residueClass === "dna" || target.residueClass === "rna";

const isLigand = (target: ResidueTarget): boolean => target.residueClass === "ligand" || target.residueClass === "boundLigand";

/** What to call the residue itself in a label: "Residue" reads oddly for a water. */
const selfLabel = (target: ResidueTarget): string => {
    switch (target.residueClass) {
        case "water":
            return "Water";
        case "ion":
            return "Ion";
        case "ligand":
        case "boundLigand":
            return "Ligand";
        default:
            return "Residue";
    }
};

/* ------------------------------------------------------------------ fit to the map (up) */

const SEQUENCE_REACH: Record<string, number> = { SINGLE: 0, TRIPLE: 1, QUINTUPLE: 2, HEPTUPLE: 3 };

const refineItem = (target: ResidueTarget): RadialItem => {
    const parent = { id: "refine", label: "Refine", icon: { pixmap: "refine-1.svg" } as RadialIcon };
    const { molecule, spec } = target;

    const refine = (mode: string) => async (env: RadialEnv) => {
        env.dispatch(setHoveredAtom({ molecule: null, cid: null, atomInfo: null }));
        const state = env.store.getState();
        const cid = residueCidForRefinement(spec);
        // Whole chains and molecules are refined in place: animating means copying them out as a
        // fragment and drawing every step, which is the wrong trade for something that size.
        const animate = state.refinementSettings.animateRefine && mode !== "CHAIN" && mode !== "ALL";
        if (animate) {
            if (mode === "SPHERE" || mode === "BIG_SPHERE") {
                await molecule.refineResiduesUsingAtomCidAnimated(cid, env.activeMap, mode === "SPHERE" ? 6 : 8);
            } else {
                const rangeCid = `//${spec.chain_id}/${residueWindow(target, SEQUENCE_REACH[mode])}${spec.alt_conf ? `/*:${spec.alt_conf}` : ""}`;
                await molecule.refineResiduesUsingAtomCidAnimated(rangeCid, env.activeMap, -1);
            }
        } else {
            await molecule.refineResiduesUsingAtomCid(cid, mode, 4000);
        }
        env.dispatch(triggerUpdate(molecule.molNo));
    };

    const children = isPolymer(target)
        ? [
              variant(parent, "SINGLE", "Residue", refine("SINGLE")),
              variant(parent, "TRIPLE", "3 residues", refine("TRIPLE"), { shortcut: "triple_refine" }),
              variant(parent, "QUINTUPLE", "5 residues", refine("QUINTUPLE")),
              variant(parent, "HEPTUPLE", "7 residues", refine("HEPTUPLE")),
              variant(parent, "SPHERE", "Sphere", refine("SPHERE"), { shortcut: "sphere_refine" }),
              variant(parent, "BIG_SPHERE", "Big sphere", refine("BIG_SPHERE")),
              variant(parent, "CHAIN", "Chain", refine("CHAIN")),
              variant(parent, "ALL", "Molecule", refine("ALL")),
          ]
        : [
              variant(parent, "SINGLE", selfLabel(target), refine("SINGLE")),
              variant(parent, "SPHERE", "Sphere", refine("SPHERE"), { shortcut: "sphere_refine" }),
              variant(parent, "BIG_SPHERE", "Big sphere", refine("BIG_SPHERE")),
          ];
    // Clicked itself, it refines as it did last time
    return { ...parent, children, defaultVariant: isPolymer(target) ? "refine.TRIPLE" : "refine.SINGLE" };
};

const dragItem = (target: ResidueTarget): RadialItem => {
    const parent = { id: "drag", label: "Drag atoms", icon: { pixmap: "drag.svg" } as RadialIcon };
    const { molecule, spec } = target;

    const drag = (mode: string) => async (env: RadialEnv) => {
        let fragmentCid: string[];
        if (mode === "SPHERE") {
            fragmentCid = await molecule.getNeighborResiduesCids(spec.cid, 6);
            if (!fragmentCid || fragmentCid.length === 0) {
                env.dispatch(enqueueSnackbar({ message: "Could not determine a residue selection to drag", variant: "warning" }));
                return;
            }
        } else {
            fragmentCid = [`//${spec.chain_id}/${residueWindow(target, SEQUENCE_REACH[mode])}/*:*`];
        }
        env.dispatch(setShownControl({ name: "acceptRejectDraggingAtoms", payload: { molNo: molecule.molNo, fragmentCid } }));
        env.dispatch(setHoveredAtom({ molecule: null, cid: null, atomInfo: null }));
        env.dispatch(setIsDraggingAtoms(true));
    };

    const children = isPolymer(target)
        ? [
              variant(parent, "SINGLE", "Residue", drag("SINGLE")),
              variant(parent, "TRIPLE", "3 residues", drag("TRIPLE")),
              variant(parent, "QUINTUPLE", "5 residues", drag("QUINTUPLE")),
              variant(parent, "HEPTUPLE", "7 residues", drag("HEPTUPLE")),
              variant(parent, "SPHERE", "Sphere", drag("SPHERE")),
          ]
        : [variant(parent, "SINGLE", selfLabel(target), drag("SINGLE")), variant(parent, "SPHERE", "Sphere", drag("SPHERE"))];
    // Clicked itself, it drags what it did last time
    return { ...parent, children, defaultVariant: isPolymer(target) ? "drag.TRIPLE" : "drag.SINGLE" };
};

/**
 * Rigid-body fit and jiggle fit: one item, the same three scopes fitted two ways. Kept as one so
 * that the group is three wide and Refine sits exactly at the top.
 */
const fitToMapItem = (target: ResidueTarget): RadialItem => {
    const icon: RadialIcon = { pixmap: "rigid-body.svg" };
    const rigid = { id: "rigidBodyFit", label: "Rigid-body fit", icon };
    const jiggle = { id: "jiggleFit", label: "Jiggle fit", icon };
    const { molecule, spec } = target;

    const fit = (cid: string, useJiggle: boolean) => (env: RadialEnv) =>
        runResidueEdit(
            target,
            env,
            () => {
                const workerCommand = molecule.moorhenInstance.workerCommand;
                // 0 trials and a negative translation scale factor: Coot's defaults
                return useJiggle
                    ? workerCommand.fit_to_map_by_random_jiggle_using_cid(molecule.molNo, cid, 0, -1)
                    : workerCommand.rigid_body_fit(molecule.molNo, cid, env.activeMap.molNo);
            },
            { refineAfter: false }
        );

    const scopes: [string, string, string][] = [
        ["RESIDUE", selfLabel(target), `//${spec.chain_id}/${spec.res_no}`],
        ["CHAIN", "Chain", `//${spec.chain_id}/*`],
        ["MOLECULE", "Molecule", `//*/*`],
    ];
    return {
        ...rigid,
        hint: "Rigid-body fit, or jiggle fit, to the map",
        children: [
            ...scopes.map(([key, label, cid]) => variant(rigid, key, label, fit(cid, false))),
            ...scopes.map(([key, label, cid]) =>
                variant(jiggle, key, `Jiggle ${label.toLowerCase()}`, fit(cid, true), { hint: `Jiggle fit: ${label.toLowerCase()}` })
            ),
        ],
    };
};

/* ------------------------------------------------------------------ side chain / conformation (left) */

const autoFitRotamerItem = (target: ResidueTarget): RadialItem => ({
    id: "autoFitRotamer",
    label: "Auto-fit rotamer",
    shortcut: "auto_fit_rotamer",
    icon: { pixmap: "auto-fit-rotamer.svg" },
    run: env =>
        runResidueEdit(target, env, async () => {
            // Only fill a residue that is actually partial: fill_partial_residue rebuilds the side
            // chain without alt conf, so on a complete residue with alt confs it adds a third copy
            // of the side chain. Otherwise fit the rotamer, of the clicked alt conf only.
            const { molecule, spec } = target;
            const { chain_id, res_no, ins_code, alt_conf } = spec;
            if (await molecule.residueHasMissingAtoms(chain_id, res_no, ins_code)) {
                return molecule.moorhenInstance.workerCommand.fill_partial_residue(molecule.molNo, chain_id, res_no, ins_code);
            }
            return molecule.autoFitRotamer(chain_id, res_no, ins_code, alt_conf, env.activeMap);
        }),
});

const changeRotamerItem = (target: ResidueTarget): RadialItem => ({
    id: "changeRotamer",
    label: "Rotamers",
    hint: "Step through the rotamers",
    icon: { pixmap: "rotamers.svg" },
    run: env => {
        env.dispatch(setShownControl({ name: "changeRotamer", payload: { molNo: target.molecule.molNo, chosenAtom: target.spec } }));
    },
});

/** An edit that is one worker command taking the molecule and the clicked atom. */
const atomCommandItem = (
    target: ResidueTarget,
    item: Pick<RadialItem, "id" | "label" | "hint" | "icon" | "shortcut">,
    command: (molNo: number, atomCid: string) => Promise<unknown>,
    refineAfter: boolean = true
): RadialItem => ({
    ...item,
    run: env => runResidueEdit(target, env, () => command(target.molecule.molNo, cootAtomCid(target.spec)), { refineAfter }),
});

/* ------------------------------------------------------------------ backbone / build (right) */

const addTerminalResidueItem = (target: ResidueTarget): RadialItem => ({
    id: "addTerminalResidue",
    label: "Add residue",
    hint: "Add a residue at this end of the chain",
    shortcut: "add_terminal_residue",
    icon: { pixmap: "add-peptide-1.svg" },
    run: env =>
        runResidueEdit(target, env, () =>
            target.molecule.moorhenInstance.workerCommand.add_terminal_residue_directly_using_cid(
                target.molecule.molNo,
                `//${target.spec.chain_id}/${target.spec.res_no}`
            )
        ),
});

const addAltConfItem = (target: ResidueTarget): RadialItem => ({
    id: "addAltConf",
    label: "Add alt conf",
    hint: "Add an alternative conformation",
    icon: { pixmap: "add-alt-conf.svg" },
    run: env =>
        runResidueEdit(
            target,
            env,
            () =>
                target.molecule.moorhenInstance.workerCommand.add_alternative_conformation(
                    target.molecule.molNo,
                    `/1/${target.spec.chain_id}/${target.spec.res_no}/*${altSuffix(target)}`
                ),
            { refineAfter: false }
        ),
});

const rotateTranslateItem = (target: ResidueTarget): RadialItem => {
    const parent = { id: "rotateTranslate", label: "Rotate / translate", icon: { pixmap: "rtz.svg" } as RadialIcon };
    const { molecule, spec } = target;

    const move = (fragmentCid: string) => (env: RadialEnv) => {
        env.dispatch(setHoveredAtom({ molecule: null, cid: null, atomInfo: null }));
        env.dispatch(setIsRotatingAtoms(true));
        env.dispatch(setShownControl({ name: "acceptRejectRotateTranslate", payload: { molNo: molecule.molNo, fragmentCid } }));
    };

    const atom = variant(parent, "ATOM", "Atom", move(`//${spec.chain_id}/${spec.res_no}/${spec.atom_name}${altSuffix(target)}`));
    const residue = variant(parent, "RESIDUE", selfLabel(target), move(`//${spec.chain_id}/${spec.res_no}/*${altSuffix(target)}`));
    const chain = variant(parent, "CHAIN", "Chain", move(`/*/${spec.chain_id}`));
    const whole = variant(parent, "MOLECULE", "Molecule", move(`/*/*`));
    // A water or an ion is one atom, so "atom" and "residue" would be the same thing twice.
    const single = target.residueClass === "water" || target.residueClass === "ion";
    return { ...parent, children: single ? [residue, whole] : [atom, residue, chain, whole] };
};

/* ------------------------------------------------------------------ change / delete (down) */

/** replace_residue() to a residue code, fetching its dictionary if Coot does not have it. */
const replaceResidue = async (target: ResidueTarget, env: RadialEnv, newType: string): Promise<number> => {
    const { molecule, spec } = target;
    const runReplace = () =>
        molecule.moorhenInstance.workerCommand.replace_residue(molecule.molNo, cootAtomCid(spec), newType, molecule.molNo);
    let status = await runReplace();
    if (status !== 1) {
        const dictionary = await molecule.loadMissingMonomer(newType, molecule.molNo);
        if (dictionary) status = await runReplace();
    }
    if (status !== 1) {
        env.dispatch(
            enqueueSnackbar({
                message: `Could not change ${spec.res_name} ${spec.chain_id}/${spec.res_no} to ${newType}`,
                variant: "warning",
            })
        );
    }
    return status;
};

const mutateItem = (target: ResidueTarget): RadialItem => {
    const parent = { id: "mutate", label: "Mutate", icon: { pixmap: "mutate.svg" } as RadialIcon };
    const { molecule, spec } = target;
    const isNucleotide = target.residueClass === "dna" || target.residueClass === "rna";

    const mutateTo = (newType: string) => (env: RadialEnv) =>
        runResidueEdit(
            target,
            env,
            () => {
                const workerCommand = molecule.moorhenInstance.workerCommand;
                return isNucleotide
                    ? workerCommand.mutate_base(molecule.molNo, cootAtomCid(spec), newType)
                    : workerCommand.mutate(molecule.molNo, cootAtomCid(spec), newType);
            },
            {
                // A new side chain comes in as Coot's standard one: fit it to the map
                afterEdit: async () => {
                    if (!isNucleotide && env.activeMap) {
                        await molecule.moorhenInstance.workerCommand.auto_fit_rotamer(
                            molecule.molNo,
                            spec.chain_id,
                            spec.res_no,
                            spec.ins_code,
                            spec.alt_conf,
                            env.activeMap.molNo
                        );
                    }
                },
            }
        );

    const types: readonly string[] =
        target.residueClass === "dna" ? DNA_MUTATE_TYPES : target.residueClass === "rna" ? RNA_MUTATE_TYPES : PROTEIN_MUTATE_TYPES;
    const children: RadialItem[] = types
        .filter(type => type !== spec.res_name)
        .map(type => variant(parent, type, type, mutateTo(type), { icon: { text: type }, hint: `Mutate to ${type}` }));

    if (target.residueClass === "protein") {
        children.push({
            id: "mutate.other",
            label: "Other…",
            hint: "Mutate to a residue code you type",
            icon: { text: "…" },
            keepOpen: true,
            run: env => {
                env.openPanel(
                    <ResidueCodePanel
                        action="Mutate"
                        placeholder="e.g. SEP"
                        onSubmit={code => runResidueEdit(target, env, () => replaceResidue(target, env, code))}
                        close={env.close}
                    />
                );
            },
        });
    }
    return { ...parent, children };
};

const modifyItem = (target: ResidueTarget): RadialItem => {
    const parent = { id: "modify", label: "Modify", icon: { svg: "MatSymExperiment" } as RadialIcon };
    return {
        ...parent,
        hint: `Turn this ${target.spec.res_name} into a modified residue`,
        children: target.modifications.map(modification =>
            variant(
                parent,
                modification.code,
                modification.label,
                env => runResidueEdit(target, env, () => replaceResidue(target, env, modification.code)),
                {
                    icon: { text: modification.code },
                    hint: `${modification.label} (${modification.code})`,
                }
            )
        ),
    };
};

/**
 * Delete, its fan by what the residue is. `wholeOnly`, for a residue clicked on a ribbon or a
 * surface: the residue or its chain, nothing finer (no atom, no hydrogens, which are not drawn there).
 */
const deleteItem = (target: ResidueTarget, wholeOnly = false): RadialItem => {
    const parent = { id: "delete", label: "Delete", icon: { pixmap: "delete.svg" } as RadialIcon, danger: true };
    const { molecule, spec } = target;
    const residue = `/1/${spec.chain_id}/${spec.res_no}`;

    const remove = (cid: string) => (env: RadialEnv) =>
        runResidueEdit(target, env, () => molecule.moorhenInstance.workerCommand.delete_using_cid(molecule.molNo, cid, "LITERAL"), {
            refineAfter: false,
            onDone: result => {
                // Nothing left of the molecule: take it away rather than leave an empty one listed
                if (result.second < 1) {
                    molecule.delete();
                    env.dispatch(removeMolecule(molecule));
                }
            },
        });

    const atom = variant(parent, "ATOM", "Atom", remove(`${residue}/${spec.atom_name}${altSuffix(target)}`));
    const whole = variant(parent, "RESIDUE", selfLabel(target), remove(`${residue}/*${altSuffix(target)}`), { shortcut: "delete_residue" });
    const residueHydrogens = variant(parent, "RESIDUE HYDROGENS", `${selfLabel(target)} H`, remove(`${residue}/[H,D]`), {
        hint: `Delete: ${selfLabel(target).toLowerCase()} hydrogens`,
    });
    const chain = variant(parent, "CHAIN", "Chain", remove(`/1/${spec.chain_id}/*/*:*`));
    const chainHydrogens = variant(parent, "CHAIN HYDROGENS", "Chain H", remove(`/1/${spec.chain_id}/*/[H,D]`), {
        hint: "Delete: chain hydrogens",
    });
    const allHydrogens = variant(parent, "MOLECULE HYDROGENS", "All H", remove(`/1/*/*/[H,D]`), {
        hint: "Delete: every hydrogen in the molecule",
    });

    // A water or an ion is one atom: Delete deletes it, with no fan. (A fan offered its chain,
    // which for a water in the protein's chain is the whole protein.) It keeps the variant's
    // shortcut.
    if (target.residueClass === "water" || target.residueClass === "ion") {
        return { ...whole, label: parent.label, hint: `Delete this ${selfLabel(target).toLowerCase()}` };
    }

    if (wholeOnly) return { ...parent, children: [whole, chain] };

    let children: RadialItem[];
    switch (target.residueClass) {
        case "ligand":
        case "boundLigand":
            children = [atom, whole, residueHydrogens, allHydrogens];
            break;
        // No "side chain" for an amino acid: deleting a side chain is wrong, and not offered. One
        // that was deleted is warned about, and rebuilt from the warning (warnings.ts).
        default:
            children = [atom, whole, residueHydrogens, chain, chainHydrogens, allHydrogens];
    }
    return { ...parent, children };
};

/* ------------------------------------------------------------------ the model */

const CLASS_NAMES: Record<ResidueTarget["residueClass"], string> = {
    protein: "amino acid",
    dna: "DNA",
    rna: "RNA",
    water: "water",
    ion: "ion",
    ligand: "ligand",
    boundLigand: "bound ligand",
};

/**
 * Select the residue - or, with a residue of the same chain already selected, everything from that
 * one to this, as a second Shift + click does (AtomClickManager). A right click on it then gives
 * the selection's wheel (selectionActions.tsx). A residue of another chain or molecule starts a
 * new selection (Shift + click clears it there).
 */
const selectItem = (target: ResidueTarget, state: RootState): RadialItem => {
    const { molecule, spec } = target;
    const current = state.generalStates.residueSelection;
    const anchor = current.molecule?.molNo === molecule.molNo && current.first ? cidToSpec(current.first) : null;
    const from = anchor && anchor.chain_id === spec.chain_id && anchor.res_no !== spec.res_no ? anchor : null;
    const [start, end] = from ? [from.res_no, spec.res_no].sort((a, b) => a - b) : [spec.res_no, spec.res_no];
    const range = `${spec.chain_id}/${start}-${end}`;
    return {
        id: "select",
        label: "Select",
        hint: from ? `Select ${range}, from ${from.chain_id}/${from.res_no} to here` : `Select ${spec.res_name} ${spec.res_no}`,
        icon: { svg: "MatSymSelectArrow" },
        run: async env => {
            // (One drawn on another molecule goes: StoreSync)
            const cid = `/*/${range}/*`;
            await molecule.drawResidueSelection(cid);
            env.dispatch(
                setResidueSelection({
                    molecule,
                    first: from ? current.first : spec.cid,
                    second: from ? spec.cid : null,
                    cid: from ? cid : null,
                    isMultiCid: false,
                    label: `/${molecule.molNo}/${from ? range : `${spec.chain_id}/${spec.res_no}`}`,
                })
            );
        },
    };
};

/**
 * Add the residue to the selection by itself, leaving out those in between: for residues picked one
 * by one. Only with a selection on the same molecule (a selection is of one molecule). The
 * selection is then in pieces, as an expanded one is.
 */
const addToSelectionItem = (target: ResidueTarget, state: RootState): RadialItem | null => {
    const { molecule, spec } = target;
    const current = state.generalStates.residueSelection;
    if (!current.molecule || current.molecule.molNo !== molecule.molNo) return null;
    const pieces = [...selectionCids(current), `//${spec.chain_id}/${spec.res_no}`];
    const joined = pieces.join("||");
    return {
        id: "selectAdd",
        label: "Add",
        hint: `Add ${spec.res_name} ${spec.res_no} to the selection, alone`,
        icon: { svg: "MatSymAdd" },
        run: async env => {
            await molecule.drawResidueSelection(joined);
            env.dispatch(setResidueSelection({ ...current, cid: pieces, isMultiCid: true, label: joined }));
        },
    };
};

/** Colour the residue by itself, no selection made: a colour rule for it (the colour rules card). */
const colourItem = (target: ResidueTarget): RadialItem => {
    const { molecule, spec } = target;
    return {
        id: "colour",
        label: "Colour…",
        hint: `Colour ${spec.res_name} ${spec.res_no}`,
        icon: { svg: "MatSymColors" },
        keepOpen: true,
        run: env =>
            env.openPanel(
                <MoorhenModifyColourRulesCard
                    molecule={molecule}
                    cids={[`//${spec.chain_id}/${spec.res_no}`]}
                    cidsLabel={`${spec.res_name} ${spec.res_no}`}
                    chain={spec.chain_id}
                />
            ),
    };
};

/**
 * A residue clicked on a ribbon or a surface: what makes sense there - choosing it, colouring it,
 * on a ribbon showing its side chain (sideChains.ts), and deleting it or its chain. Fitting and building are for the model
 * drawn as bonds (the user, 2026-12-15: "refinement tools makes little sense on most
 * representation that are not bonds"), so a residue clicked there gets the full wheel.
 *
 * Few items: the small wheel, choosing on the left, the look on the right, as the full wheel's
 * centre has them below the hub (Select, Add left of it, Colour right).
 */
const drawnResidueModel = (target: ResidueTarget, state: RootState): RadialMenuModel => {
    const { molecule, spec, residueClass } = target;
    const look: RadialItem[] = [colourItem(target)];
    // A side chain to show: an amino acid with more than its backbone
    if (target.drawnAs === "ribbon" && residueClass === "protein" && spec.res_name !== "GLY") {
        look.push(sideChainsItem(molecule, [{ chain: spec.chain_id, resNo: spec.res_no }], `${spec.res_name} ${spec.res_no}`));
    }
    const groups: RadialGroup[] = [
        {
            direction: "left",
            label: "Selection",
            items: [selectItem(target, state), addToSelectionItem(target, state)].filter(item => item !== null),
        },
        { direction: "right", label: "Look", items: look },
        // The residue or its chain (the user, 2026-12-16: "Ribbon should provide a delete residue/chain, maybe surface as well")
        { direction: "bottom", label: "Delete", items: [deleteItem(target, true)] },
    ];
    return {
        title: `${spec.res_name} ${spec.res_no}`,
        subtitle: `${spec.chain_id} · ${CLASS_NAMES[residueClass]} · ${target.drawnAs}`,
        groups,
    };
};

export const residueModel = (target: ResidueTarget, state: RootState): RadialMenuModel => {
    if (target.drawnAs !== "model") return drawnResidueModel(target, state);
    const { molecule, spec, residueClass } = target;
    const hasMap = Boolean(state.generalStates.activeMap);
    const workerCommand = molecule.moorhenInstance.workerCommand;
    const protein = residueClass === "protein";
    const ligand = isLigand(target);

    const fit: RadialItem[] = [];
    if (hasMap) {
        // Refine in the middle of the group, so it is exactly up
        if (residueClass !== "water" && residueClass !== "ion") {
            fit.push(dragItem(target), refineItem(target), fitToMapItem(target));
        } else {
            fit.push(refineItem(target), dragItem(target));
        }
    }

    const shape: RadialItem[] = [];
    if (target.isStandard && hasMap) shape.push(autoFitRotamerItem(target));
    if (target.hasRotamers) shape.push(changeRotamerItem(target));
    if (protein && !["GLY", "ALA", "PRO"].includes(spec.res_name)) {
        shape.push(
            atomCommandItem(
                target,
                {
                    id: "sideChain180",
                    label: "Flip side chain",
                    hint: "Rotate the side chain 180 degrees",
                    icon: { pixmap: "side-chain-180.svg" },
                },
                (molNo, cid) => workerCommand.side_chain_180(molNo, cid)
            )
        );
    }
    if (ligand) {
        shape.push(
            atomCommandItem(
                target,
                {
                    id: "eigenFlip",
                    label: "Eigen flip",
                    hint: "Flip the ligand around its eigenvectors",
                    shortcut: "eigen_flip",
                    icon: { pixmap: "spin-view.svg" },
                },
                (molNo, cid) => workerCommand.eigen_flip_ligand(molNo, cid)
            ),
            atomCommandItem(
                target,
                { id: "jedFlip", label: "JED flip", hint: "JED flip: wag the tail", icon: { pixmap: "edit-chi.svg" } },
                (molNo, cid) => workerCommand.jed_flip(molNo, cid, false)
            ),
            atomCommandItem(
                target,
                {
                    id: "jedFlipReverse",
                    label: "JED flip reverse",
                    hint: "JED flip: wag the dog",
                    icon: { pixmap: "jed-flip-reverse.svg" },
                },
                (molNo, cid) => workerCommand.jed_flip(molNo, cid, true)
            )
        );
    }

    const build: RadialItem[] = [];
    if (protein && hasMap) {
        build.push(
            atomCommandItem(
                target,
                { id: "flipPeptide", label: "Flip peptide", shortcut: "flip_peptide", icon: { pixmap: "flip-peptide.svg" } },
                (molNo, cid) => workerCommand.flipPeptide_cid(molNo, cid, spec.alt_conf ?? "")
            )
        );
    }
    if (protein) {
        build.push(
            atomCommandItem(
                target,
                { id: "cisTrans", label: "Cis / trans", hint: "Cis/trans isomerisation", icon: { pixmap: "cis-trans.svg" } },
                (molNo, cid) => workerCommand.cis_trans_convert(molNo, cid),
                false
            )
        );
    }
    if (protein && target.isChainEnd && hasMap) build.push(addTerminalResidueItem(target));
    if (residueClass !== "water" && residueClass !== "ion") build.push(addAltConfItem(target));
    build.push(rotateTranslateItem(target));

    const change: RadialItem[] = [];
    if (protein || residueClass === "dna" || residueClass === "rna") change.push(mutateItem(target));
    if (target.modifications.length > 0) change.push(modifyItem(target));
    change.push(deleteItem(target));

    const groups: RadialGroup[] = [
        { direction: "top", label: "Fit to map", items: fit },
        { direction: "left", label: ligand ? "Conformation" : "Side chain", items: shape },
        { direction: "right", label: "Build", items: build },
        { direction: "bottom", label: "Change", items: change },
    ];

    const altConf = spec.alt_conf ? ` alt ${spec.alt_conf}` : "";
    return {
        title: `${spec.res_name} ${spec.res_no}`,
        subtitle: `${spec.chain_id}${altConf} · ${CLASS_NAMES[residueClass]}`,
        groups: groups.filter(group => group.items.length > 0),
        // Select straight down; Colour always on its right; Add, there only with a selection, on its left
        centre: [selectItem(target, state), colourItem(target), addToSelectionItem(target, state)].filter(item => item !== null),
    };
};
