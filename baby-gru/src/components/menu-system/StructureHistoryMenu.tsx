import { useDispatch } from "react-redux";
import { useCallback, useState, useSyncExternalStore } from "react";
import { useMoorhenInstance } from "@/InstanceManager";
import { describeStep } from "@/InstanceManager/StructureHistory";
import type { MoorhenMolecule } from "@/utils/MoorhenMolecule";
import { triggerUpdate } from "../../store";
import { MoorhenButton } from "../inputs/MoorhenButton/MoorhenButton";
import { MoorhenMenuItem, MoorhenStack } from "../interface-base";

/**
 * The History entry of the main menu: the changes made to the atoms of the molecules, the latest at the top, from
 * the instance's history (InstanceManager/StructureHistory.ts). Undo and redo step through them; a click on a
 * step makes it the last one done, undoing those made after it or redoing those up to it.
 */
export const MoorhenStructureHistoryMenu = () => {
    const moorhenInstance = useMoorhenInstance();
    const history = moorhenInstance.structureHistory;
    const dispatch = useDispatch();
    const subscribe = useCallback((listener: () => void) => history.subscribe(listener), [history]);
    const steps = useSyncExternalStore(subscribe, () => history.steps);
    // One at a time: a step is not chosen from a list that an undo on its way is about to change
    const [busy, setBusy] = useState(false);

    const run = async (change: () => Promise<MoorhenMolecule[] | MoorhenMolecule | null>) => {
        if (busy) return;
        setBusy(true);
        try {
            const changed = await change();
            const molecules = Array.isArray(changed) ? changed : changed ? [changed] : [];
            for (const molecule of molecules) {
                await molecule.redraw();
                dispatch(triggerUpdate(molecule.molNo));
            }
        } catch (err) {
            console.error("Could not step through the history", err);
        } finally {
            setBusy(false);
        }
    };

    const done = steps.filter(step => !step.undone).length;
    const latestFirst = [...steps].reverse();

    return (
        <MoorhenStack direction="column" gap="0.25rem" style={{ minWidth: "18rem", maxHeight: "70vh" }}>
            <MoorhenStack direction="row" gap="0.5rem" align="center">
                <MoorhenButton
                    type="icon-only"
                    icon="MatSymUndo"
                    tooltip="Undo (the last change)"
                    ariaLabel="Undo"
                    disabled={busy || done === 0}
                    onClick={() => void run(() => history.undo())}
                />
                <MoorhenButton
                    type="icon-only"
                    icon="MatSymRedo"
                    tooltip="Redo (the last change undone)"
                    ariaLabel="Redo"
                    disabled={busy || done === steps.length}
                    onClick={() => void run(() => history.redo())}
                />
                <span>
                    {steps.length === 0 ? "No change to undo" : `${done} of ${steps.length} ${steps.length === 1 ? "change" : "changes"}`}
                </span>
            </MoorhenStack>
            {latestFirst.map((step, index) => {
                const { title, detail } = describeStep(step);
                const name = moorhenInstance.getMolecule(step.moleculeUid)?.name ?? "molecule";
                // The last step done is where the molecules are now
                const current = !step.undone && steps.length - 1 - index === done - 1;
                return (
                    <MoorhenMenuItem
                        key={step.id}
                        selected={current}
                        ariaCurrent={current}
                        ariaLabel={`${step.undone ? "Redo up to" : "Undo back to"}: ${name}, ${title}, ${detail}${step.details ? `, ${step.details}` : ""}`}
                        disabled={busy}
                        style={step.undone ? { color: "var(--moorhen-disabled)" } : undefined}
                        onClick={() => void run(() => history.goTo(step.id))}
                    >
                        <MoorhenStack direction="column" gap="0">
                            <span>
                                <strong>{name}</strong> · {title}
                            </span>
                            <small>{detail}</small>
                            {/* What the program that made the step says of it (files.update) */}
                            {step.details && <small>{step.details}</small>}
                        </MoorhenStack>
                    </MoorhenMenuItem>
                );
            })}
            {steps.length > 0 && (
                <MoorhenMenuItem
                    selected={done === 0}
                    ariaCurrent={done === 0}
                    ariaLabel="Undo every change"
                    disabled={busy}
                    onClick={() => void run(() => history.goTo(null))}
                >
                    Before these changes
                </MoorhenMenuItem>
            )}
        </MoorhenStack>
    );
};
