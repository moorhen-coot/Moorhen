/**
 * The right-click menu: a wheel of actions round the pointer.
 *
 * From the centre out: a hub naming what was clicked, four quick slots, every action that
 * applies to the target grouped by direction, and - beyond the item the pointer is on - a fan
 * of that item's variants. A target with few actions gets a small wheel: no quick slots, the
 * actions right round the hub (ringsFor in geometry.ts).
 *
 * The quick slots are the user's: Ctrl + click an action, then click the slot it goes in.
 * Refine and Drag atoms can be clicked themselves: they run the variant used last (lastVariants.ts).
 *
 * It can be used two ways with the same picture. Click, and the wheel stays up to be clicked.
 * Or press, drag to an item and let go: the wheel is up only for as long as the button is down,
 * and with the directions learnt it need not be looked at.
 *
 * What the target is, what can be done to it and where the wedges go are decided elsewhere
 * (context.ts, actions/, geometry.ts); this draws the result and follows the pointer.
 */
import { useDispatch, useSelector, useStore } from "react-redux";
import { useCallback, useEffect, useId, useLayoutEffect, useMemo, useRef, useState } from "react";
import type { MGWebGL } from "@/WebGLgComponents/mgWebGL";
import type { RightClickDetail } from "@/WebGLgComponents/mgWebGLParts/eventHandlers";
import { enqueueSnackbar } from "@/store";
import type { RootState } from "@/store";
import { getTooltipShortcutLabel } from "@/utils/utils";
import { usePaths } from "../../InstanceManager";
import { MoorhenIcon } from "../icons";
import { modelFor } from "./actions";
import { resolveTarget } from "./context";
import {
    FULL_RINGS,
    WHEEL,
    fanReach,
    layoutFan,
    layoutInner,
    layoutOuter,
    placeOf,
    polar,
    reachToward,
    ringsFor,
    slotAt,
    slotSpan,
    wedgeCentre,
    wedgePath,
    wedgeWidth,
} from "./geometry";
import type { PointerPlace, Wedge } from "./geometry";
import { lastVariantId, noteVariantUsed, variantToRun } from "./lastVariants";
import "./radial-menu.css";
import { SLOT_COUNT, setSlot, slotIds } from "./slots";
import type { RadialEnv, RadialIcon, RadialItem, RadialMenuModel, RadialWarning } from "./types";
import { warningsFor } from "./warnings";

/**
 * Half the angle the warnings take up, seen from the centre, in degrees: a fan that opens
 * within it pushes them further out, so that they are never under one.
 */
const WARNING_HALF_ANGLE = 30;
/** Room kept for one warning when deciding whether they fit above the wheel, in pixels. */
const WARNING_HEIGHT = 40;

type OpenMenu = {
    model: RadialMenuModel;
    /** What is wrong with the target (warnings.ts): empty until the checks are done, and when they find nothing. */
    warnings: RadialWarning[];
    /** Where the pointer was pressed, in window coordinates. */
    pressX: number;
    pressY: number;
    /** The button that opened the menu is still down: letting go over an item chooses it. */
    held: boolean;
};

/** A leaf item wherever it is in the model, with the item it is a variant of, if any. */
const findLeaf = (model: RadialMenuModel, id: string): { item: RadialItem; parent: RadialItem | null } | null => {
    for (const group of model.groups) {
        for (const item of group.items) {
            if (item.id === id && item.run) return { item, parent: null };
            const child = item.children?.find(candidate => candidate.id === id);
            if (child) return { item: child, parent: item };
        }
    }
    return null;
};

const Icon = (props: { icon: RadialIcon; urlPrefix: string }) => {
    const { icon } = props;
    if ("pixmap" in icon) {
        return <img className="moorhen__radial-icon" draggable={false} alt="" src={`${props.urlPrefix}/pixmaps/${icon.pixmap}`} />;
    }
    if ("svg" in icon) return <MoorhenIcon moorhenSVG={icon.svg} className="moorhen__radial-icon" />;
    if ("swatch" in icon) return <span className="moorhen__radial-swatch" style={{ background: icon.swatch }} />;
    return <span className="moorhen__radial-code">{icon.text}</span>;
};

export const MoorhenRadialMenu = (props: { viewOnly: boolean; glRef: React.RefObject<MGWebGL> }) => {
    const { viewOnly, glRef } = props;
    const store = useStore<RootState>();
    const dispatch = useDispatch();
    const { urlPrefix } = usePaths();
    const shortCuts = useSelector((state: RootState) => state.shortcutSettings.shortCuts);
    const labelPathId = useId();

    const [menu, setMenu] = useState<OpenMenu | null>(null);
    const [centre, setCentre] = useState<{ x: number; y: number } | null>(null);
    const [hover, setHover] = useState<{ ring: Wedge["ring"]; id: string } | null>(null);
    const [fanParentId, setFanParentId] = useState<string | null>(null);
    const [panel, setPanel] = useState<React.JSX.Element | null>(null);
    /** An item on its way to a quick slot (Ctrl + click): the next click on a slot puts it there. */
    const [assigning, setAssigning] = useState<{ id: string; name: string } | null>(null);
    /** While assigning, the slot the pointer is on. */
    const [assignSlot, setAssignSlot] = useState<number | null>(null);
    /** Counts the changes made to the slots, so that the wheel is laid out again with them. */
    const [slotsChanged, setSlotsChanged] = useState(0);

    const backdropRef = useRef<HTMLDivElement>(null);
    const lastRequest = useRef<{ x: number; y: number; at: number } | null>(null);
    const pendingFan = useRef<{ id: string | null; timer: number } | null>(null);

    const close = useCallback(() => {
        if (pendingFan.current) window.clearTimeout(pendingFan.current.timer);
        pendingFan.current = null;
        setMenu(null);
        setCentre(null);
        setHover(null);
        setFanParentId(null);
        setPanel(null);
        setAssigning(null);
        setAssignSlot(null);
    }, []);

    /* ---------------------------------------------------------------- opening */

    useEffect(() => {
        const onRightClick = async (event: CustomEvent<RightClickDetail>) => {
            const detail = event.detail;
            // The renderer reports a right click twice where the browser sends both a mousedown
            // and a contextmenu for it: the second, at the same place a moment later, is the same click
            const now = performance.now();
            const last = lastRequest.current;
            if (last && now - last.at < 400 && last.x === detail.clientX && last.y === detail.clientY) return;
            lastRequest.current = { x: detail.clientX, y: detail.clientY, at: now };

            // Something else already has the pointer: an edit in progress, a selection being made
            const { isRotatingAtoms, isChangingRotamers, isDraggingAtoms, residueSelection } = store.getState().generalStates;
            if (isRotatingAtoms || isChangingRotamers || isDraggingAtoms || residueSelection.molecule) return;

            // A viewer that cannot edit gets the scene's wheel whatever was clicked: nothing to look for
            const target = viewOnly ? ({ kind: "scene" } as const) : await resolveTarget(detail, store);
            const model = modelFor(target, store.getState(), viewOnly);
            if (model.groups.length === 0) return;
            // What is wrong with the target is looked for with the wheel already up, and shown when
            // found - if that wheel is still the one up. A viewer that cannot edit has nothing to fix.
            if (!viewOnly) {
                void warningsFor(target, store.getState()).then(warnings => {
                    if (warnings.length > 0) setMenu(current => (current?.model === model ? { ...current, warnings } : current));
                });
            }
            setHover(null);
            setFanParentId(null);
            setPanel(null);
            setAssigning(null);
            setAssignSlot(null);
            setCentre(null);
            setMenu({ model, warnings: [], pressX: detail.clientX, pressY: detail.clientY, held: (detail.buttons & 2) !== 0 });
        };
        document.addEventListener("rightClick", onRightClick);
        return () => document.removeEventListener("rightClick", onRightClick);
    }, [store, viewOnly]);

    /* ---------------------------------------------------------------- layout */

    const layout = useMemo(() => {
        if (!menu) return null;
        const { model } = menu;
        const rings = ringsFor(model.groups, model.defaultSlots.length > 0);
        const slotted = rings.slots
            ? slotIds(model.slotSet, model.defaultSlots)
                  .slice(0, SLOT_COUNT)
                  .map(id => (id ? findLeaf(model, id) : null))
            : [];
        const inner = layoutInner(
            slotted.map(found => found?.item ?? null),
            rings
        );
        const outer = layoutOuter(model.groups, rings);
        const fanParent = outer.find(wedge => wedge.item.id === fanParentId && wedge.item.children) ?? null;
        const fan = fanParent ? layoutFan(fanParent, rings) : [];
        // What a slot says under its icon: a variant is named with what it is a variant of
        const slotParents = new Map(slotted.filter(Boolean).map(found => [found.item.id, found.parent]));
        // How far out the wheel can reach, with its biggest fan open
        const reach = outer.reduce((furthest, wedge) => Math.max(furthest, fanReach(wedge, rings)), rings.outerOut);
        // And how far straight up and straight down, with any fan that opens there: the warnings sit beyond
        const reachUp = reachToward(outer, 0, WARNING_HALF_ANGLE, rings);
        const reachDown = reachToward(outer, 180, WARNING_HALF_ANGLE, rings);
        // The variant each item that can be clicked itself would run: the one used last
        const repeats = new Map<string, RadialItem>();
        for (const { item } of outer) {
            const variant = variantToRun(item, lastVariantId(item.id));
            if (variant) repeats.set(item.id, variant);
        }
        return { rings, inner, outer, fan, fanParent, slotParents, repeats, reach, reachUp, reachDown };
        // slotsChanged: the slots are read from the browser's storage, which React does not watch
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [menu, fanParentId, slotsChanged]);

    // Centred on the press, moved only as far as it takes to keep the whole wheel on screen -
    // fans included, when there is room for them
    const rings = layout?.rings ?? FULL_RINGS;
    const reach = layout?.reach ?? rings.outerOut;
    const outerOut = rings.outerOut;
    const pressX = menu?.pressX;
    const pressY = menu?.pressY;
    useLayoutEffect(() => {
        if (pressX === undefined || pressY === undefined || !backdropRef.current) return;
        const rect = backdropRef.current.getBoundingClientRect();
        const fit = (position: number, size: number): number => {
            const margin = 8;
            const radius = size >= 2 * (reach + margin) ? reach : outerOut;
            if (size < 2 * (radius + margin)) return size / 2;
            return Math.max(radius + margin, Math.min(size - radius - margin, position));
        };
        setCentre({ x: fit(pressX - rect.left, rect.width), y: fit(pressY - rect.top, rect.height) });
    }, [pressX, pressY, reach, outerOut]);

    /* ---------------------------------------------------------------- choosing */

    const placeAt = (clientX: number, clientY: number): PointerPlace => {
        if (!layout || !centre || !backdropRef.current) return { where: "outside" };
        const rect = backdropRef.current.getBoundingClientRect();
        return placeOf(
            clientX - rect.left - centre.x,
            clientY - rect.top - centre.y,
            layout.inner,
            layout.outer,
            layout.fan,
            layout.fanParent,
            layout.rings
        );
    };

    /** The quick slot at a pointer position, empty or not. */
    const slotAtPointer = (clientX: number, clientY: number): number | null => {
        if (!layout || !centre || !backdropRef.current) return null;
        const rect = backdropRef.current.getBoundingClientRect();
        return slotAt(clientX - rect.left - centre.x, clientY - rect.top - centre.y, layout.rings);
    };

    /**
     * Ask for a fan (or for none). With no fan open it opens at once. With one open, the change
     * waits for the pointer to rest: the straight way to the far end of a fan often crosses a
     * neighbouring item, and that must not snatch the fan away.
     */
    const wantFan = (id: string | null) => {
        const cancel = () => {
            if (pendingFan.current) window.clearTimeout(pendingFan.current.timer);
            pendingFan.current = null;
        };
        if (id === fanParentId) {
            cancel();
        } else if (fanParentId === null) {
            cancel();
            setFanParentId(id);
        } else if (pendingFan.current?.id !== id) {
            cancel();
            const timer = window.setTimeout(() => {
                pendingFan.current = null;
                setFanParentId(id);
            }, WHEEL.fanDwell);
            pendingFan.current = { id, timer };
        }
    };

    const follow = (place: PointerPlace) => {
        if (place.where === "wedge") {
            const { wedge } = place;
            if (wedge.ring === "outer") wantFan(wedge.item.children ? wedge.item.id : null);
            else if (wedge.ring === "inner") wantFan(null);
            else wantFan(fanParentId);
            setHover(current =>
                current?.ring === wedge.ring && current.id === wedge.item.id ? current : { ring: wedge.ring, id: wedge.item.id }
            );
        } else {
            wantFan(place.where === "hub" ? null : fanParentId);
            setHover(null);
        }
    };

    const choose = (item: Pick<RadialItem, "id" | "label" | "run" | "keepOpen">) => {
        if (!menu || !item.run) return;
        // A variant of an item that repeats its last one: this is the one it repeats from now on
        const parent = findLeaf(menu.model, item.id)?.parent;
        if (parent?.defaultVariant !== undefined) noteVariantUsed(parent.id, item.id);
        const env: RadialEnv = {
            store,
            dispatch,
            activeMap: store.getState().generalStates.activeMap,
            close,
            openPanel: content => setPanel(content),
        };
        if (!item.keepOpen) close();
        Promise.resolve()
            .then(() => item.run(env))
            .catch(err => {
                console.error(`Radial menu: "${item.id}" failed`, err);
                dispatch(enqueueSnackbar({ message: `${item.label}: could not be completed`, variant: "warning" }));
                close();
            });
    };

    /**
     * Act on where the pointer is. `released`: this is the button that opened the menu coming up.
     * `toSlot`: Ctrl (or Cmd) is down, which sends the item to a quick slot instead of running it.
     */
    const act = (place: PointerPlace, released: boolean, toSlot: boolean) => {
        if (place.where === "wedge") {
            const { item } = place.wedge;
            if (toSlot && item.run && layout?.rings.slots && menu) {
                // A variant is named with what it is a variant of ("Refine: sphere")
                const parent = findLeaf(menu.model, item.id)?.parent;
                setAssigning({ id: item.id, name: parent ? `${parent.label}: ${item.label}` : item.label });
                setAssignSlot(null);
                setHover(null);
            } else if (item.run) {
                choose(item);
            } else if (!toSlot && layout?.repeats.has(item.id)) {
                choose(layout.repeats.get(item.id));
            }
            // Any other item with variants: its fan is already open, and stays
        } else if (place.where === "outside" || place.where === "between" || (place.where === "hub" && !released)) {
            // On nothing that can be clicked - beyond the wheel, in a gap of it, an empty slot, the
            // hub: a click away, which puts the wheel away. (The hub is where the pointer starts:
            // the opening button coming up there is not one.)
            close();
        }
    };

    /** While an item is on its way to a slot: a click on a slot puts it there, a click anywhere else lets it go. */
    const assignAt = (clientX: number, clientY: number) => {
        const slot = slotAtPointer(clientX, clientY);
        if (slot !== null && menu && assigning) {
            setSlot(menu.model.slotSet, slot, assigning.id, menu.model.defaultSlots);
            setSlotsChanged(count => count + 1);
        }
        setAssigning(null);
        setAssignSlot(null);
    };

    const onMouseMove = (event: React.MouseEvent) => {
        if (panel) return;
        // The button came up before the wheel was there to see it: this was a click, not a drag
        if (menu?.held && (event.buttons & 2) === 0) setMenu({ ...menu, held: false });
        if (assigning) {
            setAssignSlot(slotAtPointer(event.clientX, event.clientY));
            return;
        }
        follow(placeAt(event.clientX, event.clientY));
    };

    const onMouseDown = (event: React.MouseEvent) => {
        if (event.button !== 2) return;
        if (panel && event.target !== backdropRef.current) return;
        // A right click away from the wheel is a right click on whatever is there instead
        const place = panel ? ({ where: "outside" } as PointerPlace) : placeAt(event.clientX, event.clientY);
        if (place.where === "outside") {
            const nativeEvent = event.nativeEvent;
            close();
            glRef.current?.doRightClick(nativeEvent, glRef.current);
        }
    };

    const onMouseUp = (event: React.MouseEvent) => {
        if (!menu || (event.button !== 0 && event.button !== 2)) return;
        if (panel) {
            // Clicks in the panel are the panel's; one beside it puts the menu away
            if (event.target === backdropRef.current) close();
            return;
        }
        if (assigning) {
            assignAt(event.clientX, event.clientY);
            return;
        }
        const place = placeAt(event.clientX, event.clientY);
        const toSlot = event.ctrlKey || event.metaKey;
        if (menu.held && event.button === 2) {
            setMenu({ ...menu, held: false });
            const travel = Math.hypot(event.clientX - menu.pressX, event.clientY - menu.pressY);
            // Let go where it was pressed: a click, and the wheel stays up to be clicked
            if (travel >= WHEEL.gestureTravel) act(place, true, toSlot);
            return;
        }
        act(place, false, toSlot);
    };

    useEffect(() => {
        if (!menu) return;
        const onKeyDown = (event: KeyboardEvent) => {
            if (event.key === "Escape") {
                event.stopPropagation();
                // Out of choosing a slot first, then out of the menu
                if (assigning) {
                    setAssigning(null);
                    setAssignSlot(null);
                } else {
                    close();
                }
            }
        };
        document.addEventListener("keydown", onKeyDown, true);
        return () => document.removeEventListener("keydown", onKeyDown, true);
    }, [menu, close, assigning]);

    /* ---------------------------------------------------------------- drawing */

    if (!menu || !layout) return null;
    const { model } = menu;
    const { inner, outer, fan, fanParent, slotParents, repeats } = layout;

    // The warnings: above the wheel, clear of the hint and of any fan that opens upwards; below
    // it when the wheel is too near the top of the view for them
    const warningClearance = (fanEdge: number) => Math.max(fanEdge + 10, rings.outerOut + 54);
    const warningsBelow = centre !== null && centre.y - warningClearance(layout.reachUp) - menu.warnings.length * WARNING_HEIGHT < 8;
    const warnings =
        menu.warnings.length > 0 && !assigning ? (
            <div
                className={`moorhen__radial-warnings ${warningsBelow ? "below" : ""}`}
                role="presentation"
                style={warningsBelow ? { top: warningClearance(layout.reachDown) } : { bottom: warningClearance(layout.reachUp) }}
                // The pointer on a warning is on nothing of the wheel's
                onMouseMove={event => {
                    event.stopPropagation();
                    setHover(null);
                }}
                onMouseDown={event => event.stopPropagation()}
            >
                {menu.warnings.map(warning => (
                    <button
                        key={warning.id}
                        type="button"
                        className="moorhen__radial-warning"
                        // A click, or the button that opened the wheel let go here
                        onMouseUp={event => {
                            event.stopPropagation();
                            if (event.button === 0 || event.button === 2) choose(warning);
                        }}
                    >
                        <MoorhenIcon moorhenSVG="MatSymWarning" className="moorhen__radial-warning-icon" />
                        <span>
                            {warning.label}
                            <small>{warning.hint}</small>
                        </span>
                    </button>
                ))}
            </div>
        ) : null;

    const isHovered = (wedge: Wedge): boolean => hover?.ring === wedge.ring && hover.id === wedge.item.id;
    const hovered = [...inner, ...outer, ...fan].find(isHovered) ?? null;

    const shortcutOf = (item: RadialItem): string => {
        if (!item.shortcut || !shortCuts) return "";
        const shortcut = JSON.parse(shortCuts)[item.shortcut];
        return shortcut ? getTooltipShortcutLabel(shortcut) : "";
    };

    const wedgeClass = (wedge: Wedge): string =>
        [
            "moorhen__radial-wedge",
            wedge.ring,
            isHovered(wedge) ? "hovered" : "",
            fanParent === wedge ? "open" : "",
            wedge.ring === "fan" && fanParent && repeats.get(fanParent.item.id) === wedge.item ? "current" : "",
            wedge.item.active ? "active" : "",
            wedge.item.danger ? "danger" : "",
            wedge.item.children ? "parent" : "",
        ]
            .filter(Boolean)
            .join(" ");

    const content = (wedge: Wedge) => {
        const position = wedgeCentre(wedge);
        const { item } = wedge;
        const parent = wedge.ring === "inner" ? slotParents.get(item.id) : null;
        // An item that runs its last variant when clicked says which
        const repeated = wedge.ring === "outer" ? repeats.get(item.id) : null;
        const bare = wedge.ring === "fan" && ("swatch" in item.icon || "text" in item.icon);
        return (
            <div
                key={`${wedge.ring}:${item.id}`}
                className={`moorhen__radial-content ${wedge.ring} ${isHovered(wedge) ? "hovered" : ""} ${item.danger ? "danger" : ""}`}
                style={{ left: position.x, top: position.y, width: Math.min(wedge.ring === "inner" ? 68 : 84, wedgeWidth(wedge) - 6) }}
            >
                {wedge.ring !== "fan" || bare ? <Icon icon={item.icon} urlPrefix={urlPrefix} /> : null}
                {bare ? null : (
                    <span className="moorhen__radial-label">
                        {parent ? (
                            <>
                                {parent.shortLabel ?? parent.label}
                                <small>{item.label}</small>
                            </>
                        ) : repeated ? (
                            <>
                                {item.shortLabel ?? item.label}
                                <small>{repeated.shortLabel ?? repeated.label}</small>
                            </>
                        ) : (
                            (item.shortLabel ?? item.label)
                        )}
                    </span>
                )}
            </div>
        );
    };

    // The name of each group, written round the outside of the outer ring; out of the way of a fan
    const groupLabels =
        fan.length > 0
            ? []
            : model.groups.map(group => {
                  const wedges = outer.filter(wedge => wedge.direction === group.direction);
                  if (wedges.length === 0) return null;
                  const start = wedges[0].start;
                  const end = wedges[wedges.length - 1].end;
                  const middle = ((((start + end) / 2) % 360) + 360) % 360;
                  // Round the bottom the text is written the other way, so it is never upside down
                  const flipped = middle > 90 && middle < 270;
                  const radius = rings.outerOut + (flipped ? 15 : 7);
                  const from = polar(flipped ? end : start, radius);
                  const to = polar(flipped ? start : end, radius);
                  const id = `${labelPathId}-${group.direction}`;
                  return (
                      <g key={group.direction}>
                          <path
                              id={id}
                              // The long way round for a group that takes more than half the wheel
                              d={`M ${from.x} ${from.y} A ${radius} ${radius} 0 ${end - start > 180 ? 1 : 0} ${flipped ? 0 : 1} ${to.x} ${to.y}`}
                              fill="none"
                          />
                          <text className="moorhen__radial-group-label">
                              <textPath href={`#${id}`} startOffset="50%" textAnchor="middle">
                                  {group.label}
                              </textPath>
                          </text>
                      </g>
                  );
              });

    const extent = layout.reach + WHEEL.overshoot;
    const hoveredRepeat = hovered?.ring === "outer" ? repeats.get(hovered.item.id) : null;
    const hint = assigning
        ? `Click a quick slot for “${assigning.name}”`
        : hovered
          ? hoveredRepeat
              ? [`${hovered.item.label}: ${hoveredRepeat.label}`, shortcutOf(hoveredRepeat)].filter(Boolean).join("  ")
              : [hovered.item.hint ?? hovered.item.label, shortcutOf(hovered.item)].filter(Boolean).join("  ")
          : "";
    // What Ctrl + click would do here, said under the hint: the only way to find out that it does anything
    const canPin = !assigning && rings.slots && Boolean(hovered?.item.run);
    // The hint goes on the side of the wheel away from the pointer - below, or above when the
    // bottom half is being worked - which is also the side an open fan is not on
    const hoveredAngle = hovered ? ((((hovered.start + hovered.end) / 2) % 360) + 360) % 360 : 0;
    const hintAbove = hovered && hoveredAngle > 90 && hoveredAngle < 270;
    const hintOffset = rings.outerOut + (canPin ? 30 : 24);

    return (
        <div
            ref={backdropRef}
            className="moorhen__radial-backdrop"
            role="presentation"
            onMouseMove={onMouseMove}
            onMouseDown={onMouseDown}
            onMouseUp={onMouseUp}
            onContextMenu={event => event.preventDefault()}
            onWheel={() => !panel && close()}
        >
            {centre && !panel && (
                <div
                    className={`moorhen__radial-wheel ${menu.held ? "held" : ""} ${assigning ? "assigning" : ""}`}
                    style={{ left: centre.x, top: centre.y }}
                >
                    <svg
                        className="moorhen__radial-svg"
                        width={2 * extent}
                        height={2 * extent}
                        viewBox={`${-extent} ${-extent} ${2 * extent} ${2 * extent}`}
                    >
                        {[...inner, ...outer].map(wedge => (
                            <path key={`${wedge.ring}:${wedge.item.id}`} className={wedgeClass(wedge)} d={wedgePath(wedge)} />
                        ))}
                        <g key={fanParent?.item.id ?? "no-fan"} className="moorhen__radial-fan">
                            {fan.map(wedge => (
                                <path key={wedge.item.id} className={wedgeClass(wedge)} d={wedgePath(wedge, 1.5)} />
                            ))}
                        </g>
                        {groupLabels}
                        {assigning
                            ? Array.from({ length: SLOT_COUNT }, (_, index) => (
                                  <path
                                      key={`slot:${index}`}
                                      className={`moorhen__radial-slot ${assignSlot === index ? "hovered" : ""}`}
                                      d={wedgePath(slotSpan(index, rings))}
                                  />
                              ))
                            : null}
                    </svg>
                    {[...inner, ...outer].map(content)}
                    <div key={fanParent?.item.id ?? "no-fan"} className="moorhen__radial-fan">
                        {fan.map(content)}
                    </div>
                    <div className="moorhen__radial-hub" style={{ width: 2 * rings.hub, height: 2 * rings.hub }}>
                        <strong>{model.title}</strong>
                        {model.subtitle ? <span>{model.subtitle}</span> : null}
                    </div>
                    {warnings}
                    {hint ? (
                        <div className="moorhen__radial-hint" style={{ top: hintAbove ? -hintOffset : hintOffset }}>
                            {hint}
                            {canPin ? <small>Ctrl + click: make it a quick action</small> : null}
                        </div>
                    ) : null}
                </div>
            )}
            {centre && panel && (
                <div className="moorhen__radial-panel" style={{ left: centre.x, top: centre.y }}>
                    {panel}
                </div>
            )}
        </div>
    );
};
