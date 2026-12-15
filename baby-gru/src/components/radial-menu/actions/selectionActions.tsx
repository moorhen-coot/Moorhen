/**
 * What can be done to the residue selection: the wheel a right click on a residue in it opens
 * (context.ts). What the selection tools popup did, which this replaces.
 *
 * The directions mean what they do on a residue's wheel: fitting to the map up, the selection
 * itself left, building right, changing it - and deleting it - down. Clear is in the centre,
 * where a residue's wheel has Select.
 *
 * Right-clicked on a ribbon or a surface, the wheel is a small one: the selection itself and its
 * look (colour, and side chains on a ribbon).
 */
import { MoorhenModifyColourRulesCard } from "@/components/card/MoleculeCard/ModifyColourRulesCard";
import {
    addMolecule,
    clearResidueSelection,
    removeMolecule,
    setHoveredAtom,
    setIsDraggingAtoms,
    setIsRotatingAtoms,
    setResidueSelection,
    setShownControl,
    triggerUpdate,
} from "@/store";
import type { RootState } from "@/store";
import { refineResidueSelection } from "@/utils/refineResidueSelection";
import { residueRangeOfCid, selectionCid, selectionCids } from "@/utils/residueSelectionCids";
import { CidPanel } from "../panels";
import type { RadialEnv, RadialGroup, RadialItem, RadialMenuModel, SelectionTarget } from "../types";
import { sideChainsCid, sideChainsItem } from "./sideChains";

/** How much of a long label (an inverted selection's lists every piece) the hub shows. */
const HUB_LABEL = 18;

export const selectionModel = (target: SelectionTarget, state: RootState): RadialMenuModel => {
    const { molecule, selection } = target;
    const cid = selectionCid(selection);
    const hasMap = Boolean(state.generalStates.activeMap);

    // Put the selection away: its drawing goes with it (StoreSync)
    const clear = (env: RadialEnv) => {
        env.dispatch(clearResidueSelection());
    };
    // Moving it by hand: drawn again once the move is accepted or not (AcceptRejectDragAtoms,
    // AcceptRejectRotateTranslate)
    const startMoving = (env: RadialEnv) => {
        molecule.clearBuffersOfStyle("residueSelection");
        env.dispatch(setHoveredAtom({ molecule: null, cid: null, atomInfo: null }));
    };

    const fit: RadialItem[] = [];
    if (hasMap) {
        // Refine in the middle of the group, so it is exactly up
        fit.push(
            {
                id: "selection.drag",
                label: "Drag atoms",
                hint: "Drag the selection's atoms, refining as they go",
                icon: { pixmap: "drag.svg" },
                run: env => {
                    startMoving(env);
                    env.dispatch(setIsDraggingAtoms(true));
                    env.dispatch(
                        setShownControl({
                            name: "acceptRejectDraggingAtoms",
                            payload: { molNo: molecule.molNo, fragmentCid: selectionCids(selection), drawSelectionOnClose: true },
                        })
                    );
                },
            },
            {
                id: "selection.refine",
                label: "Refine",
                hint: "Refine the selection",
                icon: { pixmap: "refine-1.svg" },
                run: async env => {
                    molecule.clearBuffersOfStyle("residueSelection");
                    await refineResidueSelection(selection, env.store.getState().refinementSettings.animateRefine, env.activeMap);
                    env.dispatch(triggerUpdate(molecule.molNo));
                    clear(env);
                },
            },
            {
                id: "selection.rigidBodyFit",
                label: "Rigid-body fit",
                hint: "Rigid-body fit the selection",
                icon: { pixmap: "rigid-body.svg" },
                run: async env => {
                    await molecule.rigidBodyFit(cid, env.activeMap.molNo, true);
                    env.dispatch(triggerUpdate(molecule.molNo));
                    clear(env);
                },
            }
        );
    }

    const select: RadialItem[] = [];
    // Pieces (already expanded, inverted) are not expanded again: Coot's neighbour search takes one cid
    if (!Array.isArray(selection.cid)) {
        select.push({
            id: "selection.expand",
            label: "Expand",
            hint: "Add the residues within 7 Å",
            icon: { svg: "MatSymAllOut" },
            run: async env => {
                const pieces = await molecule.getNeighborResiduesCids(cid, 7);
                await molecule.drawResidueSelection(pieces.join("||"));
                env.dispatch(setResidueSelection({ ...selection, cid: pieces, isMultiCid: true, label: `${selection.label} +7Å` }));
            },
        });
    }
    select.push(
        {
            id: "selection.invert",
            label: "Invert",
            hint: "Select the rest of the molecule instead",
            icon: { svg: "MatSymSwapVert" },
            run: async env => {
                const pieces = molecule.getNonSelectedCids(cid);
                const joined = pieces.join("||");
                await molecule.drawResidueSelection(joined);
                env.dispatch(setResidueSelection({ ...selection, cid: pieces, isMultiCid: true, label: joined }));
            },
        },
        {
            id: "selection.edit",
            label: "Edit…",
            hint: "Type the selection as a cid",
            icon: { svg: "MatSymEdit" },
            keepOpen: true,
            run: env =>
                env.openPanel(
                    <CidPanel
                        initial={selection.label ?? cid}
                        action="Select"
                        close={env.close}
                        onSubmit={async typed => {
                            const next = await molecule.parseCidIntoSelection(typed).catch((): null => null);
                            if (!next) return false;
                            await molecule.drawResidueSelection(typed);
                            env.dispatch(setResidueSelection(next));
                            return true;
                        }}
                    />
                ),
        }
    );

    const build: RadialItem[] = [
        {
            id: "selection.rotateTranslate",
            label: "Rotate / translate",
            hint: "Rotate or translate the selection",
            icon: { pixmap: "rtz.svg" },
            run: env => {
                startMoving(env);
                env.dispatch(setIsRotatingAtoms(true));
                env.dispatch(
                    setShownControl({
                        name: "acceptRejectRotateTranslate",
                        payload: { molNo: molecule.molNo, fragmentCid: cid, drawSelectionOnClose: true },
                    })
                );
            },
        },
        {
            id: "selection.copy",
            label: "Copy",
            hint: "Copy the selection into a new molecule",
            icon: { svg: "MatSymCopyAll" },
            run: async env => {
                const copy = await molecule.copyFragmentUsingCid(cid, true);
                env.dispatch(addMolecule(copy));
                clear(env);
            },
        },
    ];

    const colour: RadialItem = {
        id: "selection.colour",
        label: "Colour…",
        hint: "Colour the selection",
        icon: { svg: "MatSymColors" },
        keepOpen: true,
        run: env => env.openPanel(<MoorhenModifyColourRulesCard molecule={molecule} cids={selectionCids(selection)} />),
    };

    const label = selection.label ?? cid;
    const hub = {
        title: "Selection",
        subtitle: label.length > HUB_LABEL ? `${label.slice(0, HUB_LABEL - 1)}…` : label,
        centre: [{ id: "selection.clear", label: "Clear", hint: "Clear the selection", icon: { svg: "MatSymClose" as const }, run: clear }],
    };

    // Right-clicked on a ribbon or a surface: choosing and colouring, and on a ribbon the side
    // chains - not fitting or building, which are for the model drawn as bonds (residueActions.tsx
    // drawnResidueModel). Side chains only for a selection of residue runs, which says which
    // residues without asking gemmi.
    if (target.drawnAs !== "model") {
        const look: RadialItem[] = [colour];
        const runs = selectionCids(selection).map(residueRangeOfCid);
        if (target.drawnAs === "ribbon" && runs.every(run => run !== null)) {
            const plural = runs.length > 1 || runs[0].from !== runs[0].to;
            look.push(sideChainsItem(molecule, sideChainsCid(runs), "the selection", plural));
        }
        return {
            ...hub,
            subtitle: `${hub.subtitle} · ${target.drawnAs}`,
            groups: [
                { direction: "left", label: "Selection", items: select },
                { direction: "right", label: "Look", items: look },
            ],
        };
    }

    const change: RadialItem[] = [
        colour,
        {
            id: "selection.delete",
            label: "Delete",
            hint: "Delete the selected residues",
            icon: { pixmap: "delete.svg" },
            danger: true,
            run: async env => {
                clear(env);
                const result = await molecule.deleteCid(cid, true);
                // Nothing left of the molecule: it goes
                if (result.second < 1) {
                    await molecule.delete();
                    env.dispatch(removeMolecule(molecule));
                    return;
                }
                env.dispatch(triggerUpdate(molecule.molNo));
            },
        },
    ];

    const groups: RadialGroup[] = [
        { direction: "top", label: "Fit to map", items: fit },
        { direction: "left", label: "Selection", items: select },
        { direction: "right", label: "Build", items: build },
        { direction: "bottom", label: "Change", items: change },
    ];

    return { ...hub, groups: groups.filter(group => group.items.length > 0) };
};
