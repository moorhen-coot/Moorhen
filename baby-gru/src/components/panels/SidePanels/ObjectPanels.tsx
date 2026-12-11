import { useDispatch, useSelector, useStore } from "react-redux";
import { v4 as uuidv4 } from "uuid";
import { useEffect, useId, useMemo, useRef, useState } from "react";
import { DEFAULT_SHORTCUTS, type Shortcut } from "../../../InstanceManager/Preferences/DefaultShortcuts";
import { annotationPosition } from "../../../WebGLgComponents/annotationsDraw";
import {
    type ClickedAtomLabel,
    applyAtomLabelDefaults,
    atomLabelText,
    reapplicableAtomLabels,
} from "../../../WebGLgComponents/mgWebGLParts/atomLabels";
import { vectorEnds, vectorLengthLabel } from "../../../WebGLgComponents/vectorsDraw";
import type { RootState } from "../../../store/MoorhenReduxStore";
import { removeAnnotationById, updateAnnotation } from "../../../store/annotationsSlice";
import type { MoorhenAnnotation } from "../../../store/annotationsSlice";
import { setSelected2DObject, setSelectedThreeDObject } from "../../../store/generalStatesSlice";
import { addSidePanelTab } from "../../../store/globalUISlice";
import { type AtomLabelDefaults, setAtomLabelDefaults } from "../../../store/labelSettingsSlice";
import {
    OVERLAY_SCENE_ID,
    normaliseDrawOrder,
    removeFracPathOverlay,
    removeImageOverlay,
    removeShapeOverlay,
    removeSvgPathOverlay,
    removeTextOverlay,
    updateOverlay,
} from "../../../store/overlaysSlice";
import type { Overlay2DObject } from "../../../store/overlaysSlice";
import { setOrigin } from "../../../store/sceneSettingsSlice";
import {
    addObject,
    centreOfObject,
    removeObjectById,
    removeObjectsByTag,
    setObjectVisible,
    updateObject,
} from "../../../store/threeDObjectsSlice";
import type { Matrix4x4, ThreeDObject } from "../../../store/threeDObjectsSlice";
import { removeVector, removeVectorsByIds, setVectorVisible, updateVector } from "../../../store/vectorsSlice";
import type { MoorhenVector } from "../../../store/vectorsSlice";
import {
    LEGACY_TAG_PREFIX,
    SOURCE_ATOM_LABEL,
    SOURCE_KEPT_ANGLE,
    SOURCE_LIGAND_CONTACTS,
    SOURCE_MEASURE,
    SOURCE_NEF,
    SOURCE_VECTOR_ANGLE,
    SOURCE_XPID,
    TAG_PANEL,
    TAG_SOURCE,
    isListed,
    isTransient,
} from "../../../utils/tags";
import { contrastingTextColour } from "../../../utils/textStyle";
import { newArcObject } from "../../../utils/threeDObjectFactories";
import { getTooltipShortcutLabel, rgbToHex } from "../../../utils/utils";
import { angleArc, angleBetweenVectors } from "../../../utils/vectorAngles";
import {
    ClearSelectionButton,
    DeleteAllButton,
    ObjectChip,
    ObjectListLayout,
    SelectedColourPicker,
    cssColourToRgb,
} from "../../card/ObjectList/ObjectChip";
import { MoorhenButton, MoorhenNumberInput, MoorhenSelect, MoorhenTextStyleEditor, MoorhenToggle } from "../../inputs";
import { MoorhenStack } from "../../interface-base";
import { MoorhenPopoverButton } from "../../interface-base/Popovers/PopoverButton";
import { Moorhen2DCanvasObjects } from "../../modal/Moorhen2DCanvasObjectsModal";
import { Moorhen3DObjects } from "../../modal/Moorhen3DObjectsModal";
import { MoorhenAnnotations, annotationWhere } from "../../modal/MoorhenAnnotationsModal";
import { MoorhenVectors } from "../../modal/MoorhenVectorsModal";

type Vec3 = [number, number, number];
const fmt = (v: number, digits = 1) => (Number.isFinite(v) ? v.toFixed(digits) : "?");
const fmt3 = (p: readonly number[]) => p.map(v => fmt(v)).join(", ");

/** What the panel's editor is on: an object's uniqueId, "new", or null when it is closed. */
const useEditId = () => useState<string | null>(null);

// ---------------------------------------------------------------------------------------------
// Vectors
// ---------------------------------------------------------------------------------------------

/**
 * Vectors Moorhen draws and keeps up to date from elsewhere (XPID, NEF restraints, ligand
 * contacts), which have their own controls there and can run into the hundreds. Left out of the
 * list, as the old dropdown left out those tagged the legacy way.
 */
const MANAGED_VECTOR_SOURCES = [SOURCE_XPID, SOURCE_NEF, SOURCE_LIGAND_CONTACTS];
const isUserVector = (vec: MoorhenVector) =>
    isListed(vec) && !vec.uniqueId.includes(LEGACY_TAG_PREFIX) && !MANAGED_VECTOR_SOURCES.includes(vec.tags?.[TAG_SOURCE]);

const vectorEndText = (vec: MoorhenVector, end: "from" | "to") => {
    const isAtom = end === "from" ? vec.coordsMode !== "points" : vec.coordsMode === "atoms";
    if (isAtom) return (end === "from" ? vec.cidFrom : vec.cidTo) || "?";
    return end === "from" ? fmt3([vec.xFrom, vec.yFrom, vec.zFrom]) : fmt3([vec.xTo, vec.yTo, vec.zTo]);
};

/** What a vector chip calls it: a measurement (made by m, or labelled with its length), or by how it is drawn. */
const vectorKind = (vec: MoorhenVector) =>
    vec.tags?.[TAG_SOURCE] === SOURCE_MEASURE || (vec.labelIsMeasure && vec.labelMode !== "none")
        ? "Measure"
        : vec.drawMode === "dashedcylinder"
          ? "Dashed vector"
          : "Vector";

const ARROWS: Record<MoorhenVector["arrowMode"], string> = { none: "—", end: "→", start: "←", both: "↔" };

/**
 * The other way to draw a vector: the two-click shortcuts, by the keys they are bound to now (they
 * can be rebound, or unbound). The defaults stand in until the user's set is loaded.
 */
/**
 * Under the buttons: the shortcuts that make these objects from the view, named by the keys they
 * are bound to now. One left unbound is left out.
 */
const ShortcutsHint = (props: { testId: string; items: [action: string, what: string][] }) => {
    const stored = useSelector((state: RootState) => state.shortcutSettings.shortCuts);
    let shortcuts: Record<string, Shortcut> = DEFAULT_SHORTCUTS;
    try {
        if (stored) shortcuts = { ...DEFAULT_SHORTCUTS, ...JSON.parse(stored) };
    } catch {
        // A stored set that does not parse: the defaults, as the shortcuts themselves fall back to.
    }
    const key = (action: string) => (shortcuts[action]?.keyPress ? getTooltipShortcutLabel(shortcuts[action]) : null);
    const parts = props.items.filter(([action]) => key(action)).map(([action, what]) => `${key(action)} + ${what}`);
    return parts.length > 0 ? <span data-testid={props.testId}>{parts.join(" · ")}</span> : null;
};

const VectorShortcutsHint = () => (
    <ShortcutsHint
        testId="vector-shortcuts-hint"
        items={[
            ["measure_distances", "click two atoms to measure"],
            ["draw_vector", "click two atoms for an arrow"],
        ]}
    />
);

export const MoorhenVectorsPanel = () => {
    const dispatch = useDispatch();
    const store = useStore<RootState>();
    const vectors = useSelector((state: RootState) => state.vectors.vectorsList).filter(isUserVector);
    const [editId, setEditId] = useEditId();
    /** The selected vectors, in the order selected: coloured together; two give an angle or dihedral. */
    const [picked, setPicked] = useState<string[]>([]);

    // A vector deleted elsewhere takes its editor with it, and leaves the picked ones.
    useEffect(() => {
        if (editId && editId !== "new" && !vectors.some(vec => vec.uniqueId === editId)) setEditId(null);
        if (picked.some(id => !vectors.some(vec => vec.uniqueId === id)))
            setPicked(picked.filter(id => vectors.some(vec => vec.uniqueId === id)));
    }, [vectors, editId, setEditId, picked]);

    /** Clicking a chip selects it, or lets it go. */
    const toggleSelected = (uniqueId: string) =>
        setPicked(prev => (prev.includes(uniqueId) ? prev.filter(id => id !== uniqueId) : [...prev, uniqueId]));
    const clearLink = <ClearSelectionButton onClear={() => setPicked([])} />;

    // The angle the two selected vectors make, drawn as an arc between them while they are selected.
    // Read from the atoms, so worked out again when a molecule changes.
    useSelector((state: RootState) => state.moleculeMapUpdate.moleculeUpdate);
    // This panel's arc only: the Vectors modal shows the same panel, with an arc of its own.
    const panelId = useId();
    const ownArc = { [TAG_SOURCE]: SOURCE_VECTOR_ANGLE, [TAG_PANEL]: panelId };
    const pickedEnds =
        picked.length === 2
            ? picked
                  .map(id => vectors.find(vec => vec.uniqueId === id))
                  .map(vec => (vec ? vectorEnds(vec, store.getState().molecules.moleculeList) : null))
            : [];
    const measured = pickedEnds.length === 2 && pickedEnds[0] && pickedEnds[1] ? angleBetweenVectors(pickedEnds[0], pickedEnds[1]) : null;
    const arc = measured ? angleArc(pickedEnds[0], pickedEnds[1]) : null;
    // The signed dihedral, though the arc only sweeps its size.
    const arcLabel = measured ? `${measured.degrees.toFixed(1)}°` : "";
    const arcKey = arc ? JSON.stringify(arc) + arcLabel : "";
    /** The arc kept as a 3D object of its own: the live one is not drawn over it while it is the same. */
    const [keptArcKey, setKeptArcKey] = useState<string | null>(null);
    useEffect(() => {
        dispatch(removeObjectsByTag(ownArc));
        if (arc && arcKey !== keptArcKey) {
            dispatch(
                addObject({
                    ...newArcObject(),
                    origin: arc.origin,
                    orientation: arc.orientation as Matrix4x4,
                    major_radius: arc.radius,
                    minor_radius: 0.08,
                    sweep_angle: arc.sweepDegrees,
                    colour: "#ffd000ff",
                    locked: true,
                    geometryLocked: true,
                    tags: ownArc,
                    label: arcLabel,
                })
            );
        }
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [arcKey, keptArcKey]);
    /**
     * The angle as a 3D object of the scene's: listed, kept in scenes and sessions, edited, left by
     * "c". Where the vectors are now - it does not follow their atoms, as the live arc does.
     */
    const keepArc = () => {
        if (!arc) return;
        dispatch(
            addObject({
                ...newArcObject(),
                uniqueId: uuidv4(),
                origin: arc.origin,
                orientation: arc.orientation as Matrix4x4,
                major_radius: arc.radius,
                minor_radius: 0.08,
                sweep_angle: arc.sweepDegrees,
                colour: "#ffd000ff",
                label: arcLabel,
                // Where and how big it is is what it measures.
                geometryLocked: true,
                tags: { [TAG_SOURCE]: SOURCE_KEPT_ANGLE },
            })
        );
        setKeptArcKey(arcKey);
        // Where it is now listed: a tab to find it by, the Vectors panel left in front.
        dispatch(addSidePanelTab("3DObjects"));
    };
    // Gone with the panel, whose selection it shows.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    useEffect(() => () => void dispatch(removeObjectsByTag(ownArc)), [dispatch, panelId]);

    let summary: React.ReactNode = vectors.length > 1 ? "Select two vectors for the angle or dihedral between them" : null;
    if (picked.length === 2) {
        const result = measured;
        summary = (
            <span data-testid="vector-angle" className="moorhen__object-list-summary-line">
                {result ? (
                    <b>{`${result.kind === "angle" ? "Angle" : "Dihedral"}: ${result.degrees.toFixed(1)}°`}</b>
                ) : (
                    "These two measure no angle"
                )}{" "}
                {arc && arcKey !== keptArcKey && (
                    <MoorhenButton
                        type="icon-only"
                        size="accordion"
                        icon="MatSymSave"
                        tooltip="Keep as a 3D object"
                        ariaLabel="Keep as 3D object"
                        onClick={keepArc}
                    />
                )}
                {clearLink}
            </span>
        );
    } else if (picked.length === 1 && vectors.length > 1) {
        summary = "Select one more vector for the angle or dihedral";
    } else if (picked.length > 2) {
        summary = (
            <span className="moorhen__object-list-summary-line">
                {picked.length} vectors selected {clearLink}
            </span>
        );
    }

    const selectedVectors = picked.map(id => vectors.find(vec => vec.uniqueId === id)).filter(vec => vec !== undefined);
    const firstColour = selectedVectors[0]?.vectorColour;
    const colourSelected = ([r, g, b]: [number, number, number]) => {
        // From the store as it is now, so that a drag of the picker does not undo itself.
        const current = store.getState().vectors.vectorsList;
        picked.forEach(id => {
            const vec = current.find(item => item.uniqueId === id);
            if (vec) dispatch(updateVector({ ...vec, vectorColour: { r, g, b } }));
        });
    };

    /** What delete takes: the selected ones if any, else all listed (not those other panels show); never the locked. */
    const deletable = (picked.length > 0 ? selectedVectors : vectors).filter(vec => !vec.locked);

    const centreOn = (vec: MoorhenVector) => {
        const ends = vectorEnds(vec, store.getState().molecules.moleculeList);
        if (!ends) return;
        const [from, to] = ends;
        dispatch(setOrigin([0, 1, 2].map(i => -(from[i] + to[i]) / 2) as Vec3));
    };

    /** One editor, in the popover of what it is on: a chip's edit button, or "+" for a new one. */
    const editor = editId && <MoorhenVectors editId={editId} onEditIdChange={setEditId} />;

    const chips = vectors.map(vec => {
        let label = "";
        if (vec.labelMode !== "none" && vec.labelIsMeasure) {
            const ends = vectorEnds(vec, store.getState().molecules.moleculeList);
            label = ends ? ` · ${vectorLengthLabel(Math.hypot(...[0, 1, 2].map(i => ends[1][i] - ends[0][i])))}` : "";
        } else if (vec.labelMode !== "none" && vec.labelText) {
            label = ` · ${vec.labelText}`;
        }
        return (
            <ObjectChip
                key={vec.uniqueId}
                editor={editId === vec.uniqueId ? editor : null}
                editorTitle="Edit vector"
                onCloseEditor={() => setEditId(null)}
                testId="vector-chip"
                title={`${vectorKind(vec)}${label}`}
                info={`${vectorEndText(vec, "from")} ${ARROWS[vec.arrowMode] ?? "—"} ${vectorEndText(vec, "to")}`}
                colour={[vec.vectorColour.r, vec.vectorColour.g, vec.vectorColour.b]}
                visible={vec.visible !== false}
                selected={picked.includes(vec.uniqueId)}
                editing={editId === vec.uniqueId}
                onSelect={() => toggleSelected(vec.uniqueId)}
                locked={vec.locked}
                onToggleVisible={() => dispatch(setVectorVisible({ uniqueId: vec.uniqueId, visible: vec.visible === false }))}
                onCentre={() => centreOn(vec)}
                onEdit={() => setEditId(vec.uniqueId)}
                onDelete={() => dispatch(removeVector(vec))}
            />
        );
    });

    return (
        <ObjectListLayout
            newTooltip="New vector"
            onNew={() => setEditId("new")}
            newEditor={editId === "new" ? editor : null}
            newEditorTitle="New vector"
            onCloseEditor={() => setEditId(null)}
            hint={<VectorShortcutsHint />}
            toolbar={
                <>
                    <SelectedColourPicker
                        noun="vectors"
                        colour={firstColour ? [firstColour.r, firstColour.g, firstColour.b] : null}
                        setColour={colourSelected}
                    />
                    <DeleteAllButton
                        noun="vectors"
                        selected={picked.length > 0}
                        count={deletable.length}
                        note={
                            (picked.length > 0 ? selectedVectors : vectors).some(vec => vec.locked)
                                ? "Locked ones, kept up to date by something else, stay."
                                : undefined
                        }
                        onDeleteAll={() => dispatch(removeVectorsByIds(deletable.map(vec => vec.uniqueId)))}
                    />
                </>
            }
            emptyText="No vectors yet: + to draw one, or m-click atoms to measure."
            summary={summary}
            chips={chips}
        />
    );
};

// ---------------------------------------------------------------------------------------------
// 3D objects
// ---------------------------------------------------------------------------------------------

const THREE_D_TYPE_LABELS: Partial<Record<ThreeDObject["type"], string>> = {
    flatfrustum: "Flat-sided frustum",
    truncatedoctahedron: "Truncated octahedron",
    rhombicdodecahedron: "Rhombic dodecahedron",
};
const threeDTypeLabel = (type: string) => THREE_D_TYPE_LABELS[type] ?? type.charAt(0).toUpperCase() + type.slice(1);

const threeDInfo = (obj: ThreeDObject) => {
    if (obj.type === "path") {
        const runs = Math.max(1, obj.run_starts?.length ?? 1);
        return `${obj.points.length / 3} points${runs > 1 ? ` in ${runs} runs` : ""}`;
    }
    const wire = "wireframe" in obj && obj.wireframe ? " · wireframe" : "";
    return `at ${fmt3(obj.origin)}${wire}`;
};

export const Moorhen3DObjectsPanel = () => {
    const dispatch = useDispatch();
    const store = useStore<RootState>();
    // Not the vectors panel's angle arc, nor the draft of a new object: they come and go with that
    // panel's selection and the editor.
    const objects = useSelector((state: RootState) => state.threeDObjects.objects).filter(obj => !isTransient(obj) && isListed(obj));
    const selectedId = useSelector((state: RootState) => state.generalStates.selectedThreeDObjectId);
    const [editId, setEditId] = useEditId();
    /**
     * The selected objects, in the order selected, coloured together. The view has one selection
     * (whose handles it shows): the last of these. One selected in the view replaces them.
     */
    const [selected, setSelectedState] = useState<string[]>([]);
    // The selection as of the last change, not the last render: two clicks before a render must
    // both count.
    const selectedRef = useRef<string[]>([]);
    const setSelected = (next: string[]) => {
        selectedRef.current = next;
        setSelectedState(next);
    };

    useEffect(() => {
        if (!selectedId) setSelected([]);
        else if (!selectedRef.current.includes(selectedId)) setSelected([selectedId]);
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [selectedId]);

    // One deleted elsewhere takes its editor with it, and leaves the selection.
    useEffect(() => {
        if (editId && editId !== "new" && !objects.some(obj => obj.uniqueId === editId)) setEditId(null);
        if (selected.some(id => !objects.some(obj => obj.uniqueId === id)))
            setSelected(selected.filter(id => objects.some(obj => obj.uniqueId === id)));
    }, [objects, editId, setEditId, selected]);

    const select = (next: string[]) => {
        setSelected(next);
        const last = next[next.length - 1] ?? null;
        if (last !== store.getState().generalStates.selectedThreeDObjectId) dispatch(setSelectedThreeDObject(last));
    };
    const toggleSelected = (uniqueId: string) => {
        const current = selectedRef.current;
        select(current.includes(uniqueId) ? current.filter(id => id !== uniqueId) : [...current, uniqueId]);
    };

    const firstSelected = objects.find(obj => obj.uniqueId === selected[0]);
    const colourSelected = ([r, g, b]: [number, number, number]) => {
        const current = store.getState().threeDObjects.objects;
        selectedRef.current.forEach(id => {
            const obj = current.find(item => item.uniqueId === id);
            if (!obj) return;
            // Each keeps its own opacity.
            const alpha = obj.colour?.startsWith("#") && obj.colour.length === 9 ? obj.colour.substring(7) : "";
            dispatch(updateObject({ ...obj, colour: rgbToHex(r, g, b) + alpha }));
        });
    };
    const summary =
        selected.length > 1 ? (
            <span className="moorhen__object-list-summary-line">
                {selected.length} objects selected <ClearSelectionButton onClear={() => select([])} />
            </span>
        ) : null;

    const close = () => setEditId(null);

    /** One editor, in the popover of what it is on: a chip's edit button, or "+" for a new one. */
    const editor = editId && <Moorhen3DObjects editId={editId} onEditIdChange={id => (id ? setEditId(id) : close())} />;

    const chips = objects.map(obj => (
        <ObjectChip
            key={obj.uniqueId}
            editor={editId === obj.uniqueId ? editor : null}
            editorTitle="Edit 3D object"
            onCloseEditor={close}
            testId="3d-object-chip"
            title={`${threeDTypeLabel(obj.type)}${obj.label ? ` · ${obj.label}` : ""}`}
            info={threeDInfo(obj)}
            colour={cssColourToRgb(obj.colour)}
            visible={obj.visible !== false}
            selected={selected.includes(obj.uniqueId)}
            editing={editId === obj.uniqueId}
            onSelect={() => toggleSelected(obj.uniqueId)}
            locked={obj.locked}
            onToggleVisible={() => dispatch(setObjectVisible({ uniqueId: obj.uniqueId, visible: obj.visible === false }))}
            onCentre={() => {
                const centre = centreOfObject(obj);
                dispatch(setOrigin([-centre[0], -centre[1], -centre[2]]));
            }}
            onEdit={() => setEditId(obj.uniqueId)}
            onDelete={() => {
                if (selectedId === obj.uniqueId) dispatch(setSelectedThreeDObject(null));
                dispatch(removeObjectById(obj.uniqueId));
            }}
        />
    ));

    return (
        <ObjectListLayout
            newTooltip="New 3D object"
            onNew={() => {
                // Otherwise the editor, which follows the selection, opens on that instead.
                if (selectedId) dispatch(setSelectedThreeDObject(null));
                setEditId("new");
            }}
            newEditor={editId === "new" ? editor : null}
            newEditorTitle="New 3D object"
            onCloseEditor={close}
            toolbar={
                <>
                    <SelectedColourPicker
                        noun="3D objects"
                        colour={firstSelected ? cssColourToRgb(firstSelected.colour) : null}
                        setColour={colourSelected}
                    />
                    <DeleteAllButton
                        noun="3D objects"
                        count={objects.filter(obj => !obj.locked).length}
                        note={objects.some(obj => obj.locked) ? "Locked ones, kept up to date by something else, stay." : undefined}
                        onDeleteAll={() => {
                            const doomed = objects.filter(obj => !obj.locked);
                            if (doomed.some(obj => obj.uniqueId === selectedId)) dispatch(setSelectedThreeDObject(null));
                            doomed.forEach(obj => dispatch(removeObjectById(obj.uniqueId)));
                        }}
                    />
                </>
            }
            emptyText="No 3D objects yet: + to add one."
            summary={summary}
            chips={chips}
        />
    );
};

// ---------------------------------------------------------------------------------------------
// 2D objects
// ---------------------------------------------------------------------------------------------

const overlayTitle = (o: Overlay2DObject): string => {
    switch (o.type) {
        case "Text":
            return o.latex ? "LaTeX" : "Text";
        case "Image":
            return "Image";
        case "SvgPath":
            return "SVG path";
        case "FracPath":
            return "Path";
        case "Circle":
            return o.radiusX === o.radiusY ? "Circle" : "Ellipse";
        case "Polygon":
            return `Polygon (${o.sides} sides)`;
        case "Line":
            return o.arrowStart || o.arrowEnd ? "Arrow" : "Line";
    }
};

const overlayInfo = (o: Overlay2DObject): string => {
    switch (o.type) {
        case "Text":
            return o.text || "(empty)";
        case "Image":
            return `${Math.round(o.width)} × ${Math.round(o.height)} px`;
        case "SvgPath":
            return o.path;
        case "FracPath":
            return `${Math.floor(o.path.flat().length / 2)} points`;
        case "Circle":
        case "Polygon":
            return `at ${fmt(o.x, 2)}, ${fmt(o.y, 2)}`;
        case "Line":
            return `${fmt(o.x1, 2)}, ${fmt(o.y1, 2)} → ${fmt(o.x2, 2)}, ${fmt(o.y2, 2)}`;
    }
};

const overlayColour = (o: Overlay2DObject) => {
    if (o.type === "Image") return null;
    if (o.type === "Line") return cssColourToRgb(o.strokeStyle);
    return cssColourToRgb(o.drawStyle === "stroke" ? (o.strokeStyle ?? o.fillStyle) : (o.fillStyle ?? o.strokeStyle));
};

export const Moorhen2DObjectsPanel = () => {
    const dispatch = useDispatch();
    const overlays = useSelector((state: RootState) => state.overlays);
    const selectedId = useSelector((state: RootState) => state.generalStates.selected2DObjectId);
    const [editId, setEditId] = useEditId();

    // Listed as layers: the one drawn on top first, the scene's place marked by where "behind" starts.
    const byId = new Map<string, Overlay2DObject>(
        [
            ...overlays.textOverlayList,
            ...overlays.imageOverlayList,
            ...overlays.svgPathOverlayList,
            ...overlays.fracPathOverlayList,
            ...overlays.shapeOverlayList,
        ]
            .filter(isListed)
            .map(o => [o.uniqueId, o])
    );
    const order = normaliseDrawOrder(overlays.drawOrder, overlays).reverse();
    const sceneAt = order.indexOf(OVERLAY_SCENE_ID);

    useEffect(() => {
        if (editId && editId !== "new" && !byId.has(editId)) setEditId(null);
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [overlays, editId]);

    const close = () => setEditId(null);

    const remove = (o: Overlay2DObject) => {
        if (selectedId === o.uniqueId) dispatch(setSelected2DObject(null));
        if (o.type === "Text") dispatch(removeTextOverlay(o));
        else if (o.type === "Image") dispatch(removeImageOverlay(o));
        else if (o.type === "SvgPath") dispatch(removeSvgPathOverlay(o));
        else if (o.type === "FracPath") dispatch(removeFracPathOverlay(o));
        else dispatch(removeShapeOverlay({ uniqueId: o.uniqueId }));
    };

    /** One editor, in the popover of what it is on: a chip's edit button, or "+" for a new one. */
    const editor = editId && <Moorhen2DCanvasObjects editId={editId} onEditIdChange={id => (id ? setEditId(id) : close())} />;

    const chips = order.flatMap((id, i) => {
        const o = byId.get(id);
        if (!o) return [];
        const behind = i > sceneAt ? " · behind the scene" : "";
        return [
            <ObjectChip
                key={o.uniqueId}
                editor={editId === o.uniqueId ? editor : null}
                editorTitle="Edit 2D object"
                onCloseEditor={close}
                testId="2d-object-chip"
                title={overlayTitle(o)}
                info={`${overlayInfo(o)}${behind}`}
                colour={overlayColour(o)}
                thumbnail={o.type === "Image" ? o.src.replace(";base64,   ", ";base64,") : undefined}
                visible={o.visible !== false}
                selected={selectedId === o.uniqueId}
                editing={editId === o.uniqueId}
                onSelect={() => dispatch(setSelected2DObject(selectedId === o.uniqueId ? null : o.uniqueId))}
                onToggleVisible={() => dispatch(updateOverlay({ uniqueId: o.uniqueId, changes: { visible: o.visible === false } }))}
                onEdit={() => setEditId(o.uniqueId)}
                onDelete={() => remove(o)}
            />,
        ];
    });

    return (
        <ObjectListLayout
            newTooltip="New 2D object"
            onNew={() => {
                if (selectedId) dispatch(setSelected2DObject(null));
                setEditId("new");
            }}
            newEditor={editId === "new" ? editor : null}
            newEditorTitle="New 2D object"
            onCloseEditor={close}
            toolbar={<DeleteAllButton noun="2D objects" count={byId.size} onDeleteAll={() => [...byId.values()].forEach(remove)} />}
            emptyText="No 2D objects yet: + to add one."
            chips={chips}
        />
    );
};

// ---------------------------------------------------------------------------------------------
// Annotations
// ---------------------------------------------------------------------------------------------
/** An atom to show the defaults on. */
const EXAMPLE_ATOM: ClickedAtomLabel = { cid: "/1/A/42(SER)/OG", bFactor: 23.4, occupancy: 1, position: [0, 0, 0], atom: null };

/**
 * Under the buttons: how atom labels (the label shortcut) are named, always in view - as the
 * hover panel names an atom, shorter, or by selection - and beside it a gear for the rest: B-factor
 * and occupancy, their look, their offset, and applying all that to the labels already made. Each
 * label made is an annotation of its own after, edited one by one.
 */
const AtomLabelDefaultsRow = () => {
    const dispatch = useDispatch();
    const defaults = useSelector((state: RootState) => state.labelSettings.atomLabelDefaults);
    const format = defaults.format;
    return (
        <MoorhenStack direction="vertical" align="center" gap="0.1rem">
            <MoorhenStack direction="row" justify="center" align="center" gap="0.5rem">
                <MoorhenSelect
                    label="Label style"
                    // Its own width, not the row's: the gear sits right beside it.
                    style={{ flex: 0 }}
                    value={format}
                    onChange={evt => dispatch(setAtomLabelDefaults({ format: evt.target.value as AtomLabelDefaults["format"] }))}
                >
                    <option value="natural">Chain - residue - atom</option>
                    <option value="residueAtom">Residue - atom</option>
                    <option value="residue">Residue</option>
                    <option value="number">Residue number</option>
                    <option value="atom">Atom</option>
                    <option value="cid">Selection</option>
                </MoorhenSelect>
                <AtomLabelDefaultsButton />
            </MoorhenStack>
            {/* What the choice gives, B-factor and all, on an atom of its own. */}
            <span className="moorhen__object-list-hint" data-testid="atom-label-example">
                e.g. {atomLabelText(EXAMPLE_ATOM, defaults)}
            </span>
        </MoorhenStack>
    );
};

/** Beside the atom naming: the rest of the atom label defaults, in a popover. */
const AtomLabelDefaultsButton = () => {
    const dispatch = useDispatch();
    const store = useStore<RootState>();
    const defaults = useSelector((state: RootState) => state.labelSettings.atomLabelDefaults);
    const existing = useSelector((state: RootState) => reapplicableAtomLabels(state.annotations.annotationsList).length);
    const set = (changes: Partial<AtomLabelDefaults>) => dispatch(setAtomLabelDefaults(changes));
    const bOccId = useId();
    return (
        <MoorhenPopoverButton icon="MatSymSettings" tooltip="Atom label defaults" ariaLabel="Atom label defaults" popoverPlacement="left">
            <MoorhenStack direction="vertical" gap="0.5rem" style={{ minWidth: "20rem" }}>
                <b>New atom labels</b>
                <MoorhenStack inputGrid>
                    <label htmlFor={bOccId}>B-factor and occupancy</label>
                    <MoorhenToggle
                        label=""
                        id={bOccId}
                        checked={defaults.bFactorOccupancy}
                        onChange={evt => set({ bFactorOccupancy: evt.target.checked })}
                    />
                    <MoorhenTextStyleEditor
                        styleOnly
                        value={{ ...defaults, text: "" }}
                        onChange={({ text: _text, latex: _latex, ...changes }) => set(changes)}
                    />
                    <MoorhenNumberInput
                        value={defaults.screenOffsetDistance}
                        type="number"
                        label="Text offset:"
                        tooltip="How far the text stands to the right of its atom in Å, so it zooms with the atoms and does not sit on them (0: on it)"
                        decimalDigits={2}
                        allowNegativeValues={false}
                        setValue={value => {
                            set({ screenOffsetDistance: value as number });
                        }}
                    />
                </MoorhenStack>
                <MoorhenButton
                    type="default"
                    label={`Apply to existing labels (${existing})`}
                    tooltip="Write the atom labels already made this way, B-factors and occupancies read again. Labels you have edited are yours, and left alone."
                    disabled={existing === 0}
                    onClick={() => applyAtomLabelDefaults(store)}
                />
            </MoorhenStack>
        </MoorhenPopoverButton>
    );
};

/**
 * The 3D annotations, as the vectors are: chips to select (several, coloured or deleted together),
 * show or hide, centre on, edit in a popover, delete. Atom labels (the label shortcut) are among
 * them, marked as such until edited.
 */
export const MoorhenAnnotationsPanel = () => {
    const dispatch = useDispatch();
    const store = useStore<RootState>();
    const allAnnotations = useSelector((state: RootState) => state.annotations.annotationsList);
    // Not the draft of one being made: it is in its editor, not the list, until Apply.
    const annotations = useMemo(
        () => allAnnotations.filter(annotation => !isTransient(annotation) && isListed(annotation)),
        [allAnnotations]
    );
    const [editId, setEditId] = useEditId();
    /** The selected annotations, in the order selected. */
    const [picked, setPicked] = useState<string[]>([]);

    // One deleted elsewhere takes its editor with it, and leaves the selection.
    useEffect(() => {
        if (editId && editId !== "new" && !annotations.some(a => a.uniqueId === editId)) setEditId(null);
        if (picked.some(id => !annotations.some(a => a.uniqueId === id)))
            setPicked(picked.filter(id => annotations.some(a => a.uniqueId === id)));
    }, [annotations, editId, setEditId, picked]);

    const toggleSelected = (uniqueId: string) =>
        setPicked(prev => (prev.includes(uniqueId) ? prev.filter(id => id !== uniqueId) : [...prev, uniqueId]));
    const selected = picked.map(id => annotations.find(a => a.uniqueId === id)).filter(a => a !== undefined);
    const summary =
        picked.length > 1 ? (
            <span className="moorhen__object-list-summary-line">
                {picked.length} annotations selected <ClearSelectionButton onClear={() => setPicked([])} />
            </span>
        ) : null;

    /** An annotation without a colour of its own is drawn in one that stands out from the background. */
    const shownColour = (annotation: MoorhenAnnotation) =>
        cssColourToRgb(annotation.colour ?? contrastingTextColour(store.getState().sceneSettings.backgroundColor));
    const colourSelected = ([r, g, b]: [number, number, number]) =>
        picked.forEach(uniqueId => dispatch(updateAnnotation({ uniqueId, changes: { colour: rgbToHex(r, g, b) } })));

    /** What delete takes: the selected ones if any, else all; never the locked. */
    const deletable = (picked.length > 0 ? selected : annotations).filter(a => !a.locked);

    const centreOn = (annotation: MoorhenAnnotation) => {
        const position = annotationPosition(annotation, store.getState().molecules.moleculeList);
        if (position) dispatch(setOrigin([-position[0], -position[1], -position[2]]));
    };

    /** One editor, in the popover of what it is on: a chip's edit button, or "+" for a new one. */
    const editor = editId && <MoorhenAnnotations editId={editId} onEditIdChange={setEditId} />;

    const chips = annotations.map(annotation => (
        <ObjectChip
            key={annotation.uniqueId}
            editor={editId === annotation.uniqueId ? editor : null}
            editorTitle="Edit annotation"
            onCloseEditor={() => setEditId(null)}
            testId="annotation-chip"
            title={`${annotation.tags?.[TAG_SOURCE] === SOURCE_ATOM_LABEL ? "Atom label" : annotation.latex ? "LaTeX annotation" : "Annotation"} · ${annotation.text}`}
            info={annotationWhere(annotation)}
            colour={shownColour(annotation)}
            visible={annotation.visible !== false}
            selected={picked.includes(annotation.uniqueId)}
            editing={editId === annotation.uniqueId}
            onSelect={() => toggleSelected(annotation.uniqueId)}
            locked={annotation.locked}
            onToggleVisible={() =>
                dispatch(updateAnnotation({ uniqueId: annotation.uniqueId, changes: { visible: annotation.visible === false } }))
            }
            onCentre={() => centreOn(annotation)}
            onEdit={() => setEditId(annotation.uniqueId)}
            onDelete={() => dispatch(removeAnnotationById(annotation.uniqueId))}
        />
    ));

    return (
        <ObjectListLayout
            newTooltip="New annotation"
            onNew={() => setEditId("new")}
            newEditor={editId === "new" ? editor : null}
            newEditorTitle="New annotation"
            onCloseEditor={() => setEditId(null)}
            controls={<AtomLabelDefaultsRow />}
            hint={<ShortcutsHint testId="annotation-shortcuts-hint" items={[["label_atom", "click an atom to label it"]]} />}
            toolbar={
                <>
                    <SelectedColourPicker
                        noun="annotations"
                        colour={selected[0] ? shownColour(selected[0]) : null}
                        setColour={colourSelected}
                    />
                    <DeleteAllButton
                        noun="annotations"
                        selected={picked.length > 0}
                        count={deletable.length}
                        note={
                            (picked.length > 0 ? selected : annotations).some(a => a.locked)
                                ? "Locked ones, kept up to date by something else, stay."
                                : undefined
                        }
                        onDeleteAll={() => deletable.forEach(a => dispatch(removeAnnotationById(a.uniqueId)))}
                    />
                </>
            }
            emptyText="No annotations yet: + to add one, or label an atom."
            summary={summary}
            chips={chips}
        />
    );
};
