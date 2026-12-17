import { useDispatch, useSelector, useStore } from "react-redux";
import { useEffect, useMemo, useRef, useState } from "react";
import { Icon } from "@/components/radial-menu/Icon";
import { selectionModel } from "@/components/radial-menu/actions/selectionActions";
import "@/components/radial-menu/radial-menu.css";
import type { RadialEnv, RadialItem } from "@/components/radial-menu/types";
import { enqueueSnackbar } from "@/store";
import type { RootState } from "@/store";
import { selectionCid } from "@/utils/residueSelectionCids";
import { usePaths } from "../../../InstanceManager";

/**
 * The residue selection, at the top of the screen while there is one and no other control is
 * shown there (PopupControls): what it is, and what can be done to it.
 *
 * It is the selection's wheel laid out flat (the user, 2026-12-17: "we might have to bring back
 * some of the selection tool as displayed menu as the interface isn't super intuitive like this.
 * Not like it was before though, using the style and icon of the radial menu"): the same items,
 * from the same model (radial-menu/actions/selectionActions.tsx), under the same group names, in
 * the wheel's colours (radial-menu.css) - so a selection made says what can be done with it
 * without a right click on one of its residues first, and the two never differ. The wheel's hub is
 * the name at the left, its centre button (Clear) the round one at the right; the card an item
 * opens on the wheel (Colour..., Edit...) opens under the bar.
 *
 * A viewer that cannot edit gets the name and Clear only: every item changes the model or how it
 * is shown, as on the wheels.
 */
export const SelectionBar = () => {
    const store = useStore<RootState>();
    const dispatch = useDispatch();
    const { urlPrefix } = usePaths();
    const selection = useSelector((state: RootState) => state.generalStates.residueSelection);
    const hasMap = useSelector((state: RootState) => Boolean(state.generalStates.activeMap));
    const viewOnly = useSelector((state: RootState) => state.generalStates.viewOnly);

    /** The card an item opened, and which item: clicked again, it puts the card away. */
    const [panel, setPanel] = useState<{ itemId: string; content: React.JSX.Element } | null>(null);
    /** The item at work (a refinement takes a while): nothing else is started meanwhile. */
    const [running, setRunning] = useState<string | null>(null);
    /** What the item under the pointer does, and where along the bar that item is. */
    const [hint, setHint] = useState<{ text: string; x: number } | null>(null);
    const barRef = useRef<HTMLDivElement>(null);

    // What the items offer depends on the selection and on there being a map to fit to
    const model = useMemo(
        () =>
            selection.molecule
                ? selectionModel({ kind: "selection", molecule: selection.molecule, selection, drawnAs: "model" }, store.getState())
                : null,
        // eslint-disable-next-line react-hooks/exhaustive-deps
        [selection, hasMap, store]
    );

    // A card is about the selection it was opened for
    useEffect(() => setPanel(null), [selection]);

    useEffect(() => {
        if (!panel) return;
        const onKeyDown = (event: KeyboardEvent) => {
            if (event.key !== "Escape") return;
            event.stopPropagation();
            setPanel(null);
        };
        document.addEventListener("keydown", onKeyDown, true);
        return () => document.removeEventListener("keydown", onKeyDown, true);
    }, [panel]);

    if (!model) return null;

    const choose = (item: RadialItem) => {
        if (!item.run || running) return;
        setHint(null);
        if (panel?.itemId === item.id) {
            setPanel(null);
            return;
        }
        const env: RadialEnv = {
            store,
            dispatch,
            activeMap: store.getState().generalStates.activeMap,
            close: () => setPanel(null),
            openPanel: content => setPanel({ itemId: item.id, content }),
        };
        if (!item.keepOpen) setPanel(null);
        setRunning(item.id);
        Promise.resolve()
            .then(() => item.run(env))
            .catch(err => {
                console.error(`Selection bar: "${item.id}" failed`, err);
                dispatch(enqueueSnackbar({ message: `${item.label}: could not be completed`, variant: "warning" }));
            })
            .finally(() => setRunning(null));
    };

    /** A button for an item: `className` says which kind (one of a group, the round one). */
    const button = (item: RadialItem, className: string, labelled: boolean) => (
        <button
            key={item.id}
            type="button"
            aria-label={item.label}
            disabled={running !== null}
            className={[
                className,
                item.danger ? "danger" : "",
                panel?.itemId === item.id ? "open" : "",
                running === item.id ? "running" : "",
            ]
                .filter(Boolean)
                .join(" ")}
            onClick={() => choose(item)}
            onMouseEnter={event => {
                const bar = barRef.current;
                if (!bar) return;
                const place = event.currentTarget.getBoundingClientRect();
                setHint({ text: item.hint ?? item.label, x: place.left + place.width / 2 - bar.getBoundingClientRect().left });
            }}
            onMouseLeave={() => setHint(null)}
        >
            <Icon icon={item.icon} urlPrefix={urlPrefix} />
            {labelled ? <span className="moorhen__radial-label">{item.shortLabel ?? item.label}</span> : null}
        </button>
    );

    const label = selection.label ?? selectionCid(selection);
    // An item with variants needs the wheel's fan: none of the selection's has any
    const groups = viewOnly
        ? []
        : model.groups.map(group => ({ ...group, items: group.items.filter(item => item.run) })).filter(group => group.items.length > 0);

    return (
        <div ref={barRef} className={`moorhen__popup-control moorhen__radial-strip ${running ? "busy" : ""}`}>
            <div className="moorhen__radial-strip-hub" title={label}>
                <strong>{model.title}</strong>
                <span>{label}</span>
            </div>
            {groups.map(group => (
                <div key={group.direction} className="moorhen__radial-strip-group">
                    <span className="moorhen__radial-strip-group-label">{group.label}</span>
                    <div className="moorhen__radial-strip-items">
                        {group.items.map(item => button(item, "moorhen__radial-strip-item", true))}
                    </div>
                </div>
            ))}
            <div className="moorhen__radial-strip-centre">
                {(model.centre ?? []).map(item => button(item, "moorhen__radial-strip-round", false))}
            </div>
            {panel ? (
                <div className="moorhen__radial-strip-panel">{panel.content}</div>
            ) : hint ? (
                <div className="moorhen__radial-hint moorhen__radial-strip-hint" style={{ left: hint.x }}>
                    {hint.text}
                </div>
            ) : null}
        </div>
    );
};
