/*
 * The Vectors, 3D objects and 2D objects side panels as lists: a chip per object, tinted by its
 * colour, with show/hide, centre-on (3D and vectors), edit and delete, a "+" for a new one, and
 * the editor below the list.
 */
import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { Provider } from "react-redux";
import "./testUtils";
import { createMoorhenStore } from "@/store/MoorhenReduxStore";
import { addVector, labelScreenOffsetOf, setVectorVisible, updateVector } from "@/store/vectorsSlice";
import { addObject, setObjectVisible, updateObject } from "@/store/threeDObjectsSlice";
import type { ArcObject, Matrix4x4 } from "@/store/threeDObjectsSlice";
import { isTransient } from "@/utils/tags";
import { SelectClickedObject } from "@/components/webMG/SelectObject";
import { MOORHEN_3D_OBJECT_TAG_KIND } from "@/utils/enums";
import { OVERLAY_SCENE_ID, addTextOverlay, addShapeOverlay, newCircleOverlay, overlaysInDrawOrder, reorderOverlay } from "@/store/overlaysSlice";
import { setSelected2DObject, setSelectedThreeDObject } from "@/store/generalStatesSlice";
import { setOrigin } from "@/store/sceneSettingsSlice";
import { newVector } from "@/utils/vectorFactories";
import { setShortCuts } from "@/store/shortCutsSlice";
import { DEFAULT_ATOM_LABEL_DEFAULTS, setAtomLabelDefaults } from "@/store/labelSettingsSlice";
import { naturalAtomLabel } from "@/utils/atomLabelText";
import { addAnnotation, annotationScreenOffsetOf, newAnnotation } from "@/store/annotationsSlice";
import { applyAtomLabelDefaults, atomLabelText, toggleAtomLabel } from "@/WebGLgComponents/mgWebGLParts/atomLabels";
import { newArcObject, newCubeObject, newSphereObject } from "@/utils/threeDObjectFactories";
import { vectorEnds, vectorLengthLabel } from "@/WebGLgComponents/vectorsDraw";
import { getThreeDObjectsLabelBuffers } from "@/WebGLgComponents/threeDObjectsDraw";
import { ARC_END_GAP, angleArc, angleBetweenVectors, arcLabelOffset } from "@/utils/vectorAngles";
import { newClickedVector, newMeasureVector, revealVectorsPanel } from "@/WebGLgComponents/mgWebGLParts/measureVectors";
import { removeSidePanelTab, setShownSidePanel } from "@/store/globalUISlice";
import { MoorhenMenuSystem } from "@/components/menu-system/MenuSystem";
import { MoorhenInstanceProvider } from "@/InstanceManager";
import { Moorhen2DObjectsPanel, Moorhen3DObjectsPanel, MoorhenAnnotationsPanel, MoorhenVectorsPanel } from "@/components/panels/SidePanels/ObjectPanels";

HTMLCanvasElement.prototype.getContext = (() => new Proxy({}, { get: () => () => undefined })) as never;
// Enough of OffscreenCanvas for reading a colour: what is set is what is read back, as hex.
(globalThis as { OffscreenCanvas?: unknown }).OffscreenCanvas ??= class {
    getContext() {
        let style = "#000000";
        return {
            get fillStyle() {
                return style;
            },
            set fillStyle(value: string) {
                style = value.startsWith("#") ? value : "#000000";
            },
        };
    }
};

const renderPanel = (panel: React.ReactNode) => {
    const store = createMoorhenStore();
    render(
        <Provider store={store}>
            <MoorhenInstanceProvider menuSystem={new MoorhenMenuSystem()}>{panel}</MoorhenInstanceProvider>
        </Provider>
    );
    return store;
};

const chips = (testId: string) => screen.queryAllByTestId(testId);
const press = (scope: HTMLElement, label: string) =>
    act(() => {
        fireEvent.click(within(scope).getByLabelText(label));
    });
const click = (text: string) =>
    act(() => {
        fireEvent.click(screen.getByText(text));
    });

describe("vectors panel", () => {
    test("+ opens a new vector's editor, and Apply adds it as a chip, its editor still open", () => {
        const store = renderPanel(<MoorhenVectorsPanel />);
        expect(screen.getByText("No vectors yet: + to draw one, or m-click atoms to measure.")).toBeInTheDocument();
        expect(screen.queryByText("Apply")).toBeNull();

        press(document.body, "New vector");
        expect(screen.getByText("Apply")).toBeInTheDocument();
        click("Points");
        click("Apply");

        const [vec] = store.getState().vectors.vectorsList;
        expect(vec.coordsMode).toBe("points");
        expect(chips("vector-chip")).toHaveLength(1);
        expect(screen.getByText("Edit vector")).toBeInTheDocument();
    });

    test("the edit button toggles the chip's editor popover, and its close button closes it", () => {
        const store = renderPanel(<MoorhenVectorsPanel />);
        act(() => {
            store.dispatch(addVector(newVector({ uniqueId: "v", coordsMode: "points" })));
        });
        press(chips("vector-chip")[0], "Edit");
        expect(screen.getByText("Edit vector")).toBeInTheDocument();
        press(chips("vector-chip")[0], "Edit");
        expect(screen.queryByText("Edit vector")).toBeNull();
        press(chips("vector-chip")[0], "Edit");
        press(document.body, "Close");
        expect(screen.queryByText("Edit vector")).toBeNull();
        // + toggles the new one's the same way.
        press(document.body, "New vector");
        expect(screen.getByText("Apply")).toBeInTheDocument();
        press(document.body, "New vector");
        expect(screen.queryByText("Apply")).toBeNull();
    });

    test("the eye hides and shows, centre-on goes to the middle, delete removes and closes the editor", () => {
        const store = renderPanel(<MoorhenVectorsPanel />);
        act(() => {
            store.dispatch(addVector(newVector({ uniqueId: "v", coordsMode: "points", xFrom: 0, yFrom: 0, zFrom: 0, xTo: 2, yTo: 4, zTo: 6 })));
        });
        const [chip] = chips("vector-chip");
        expect(chip).toHaveTextContent("0.0, 0.0, 0.0 — 2.0, 4.0, 6.0");

        press(chip, "Hide");
        expect(store.getState().vectors.vectorsList[0].visible).toBe(false);
        press(chips("vector-chip")[0], "Show");
        expect(store.getState().vectors.vectorsList[0].visible).toBe(true);

        press(chips("vector-chip")[0], "Centre the view on it");
        expect(store.getState().sceneSettings.origin).toEqual([-1, -2, -3]);

        press(chips("vector-chip")[0], "Edit");
        expect(screen.getByText("Edit vector")).toBeInTheDocument();
        press(chips("vector-chip")[0], "Delete");
        expect(store.getState().vectors.vectorsList).toHaveLength(0);
        expect(screen.queryByText("Edit vector")).toBeNull();
    });

    test("Apply on an existing vector changes it in place, keeping its place and its visibility", () => {
        const store = renderPanel(<MoorhenVectorsPanel />);
        act(() => {
            store.dispatch(addVector(newVector({ uniqueId: "a", coordsMode: "points" })));
            store.dispatch(addVector(newVector({ uniqueId: "b", coordsMode: "points" })));
            store.dispatch(setVectorVisible({ uniqueId: "a", visible: false }));
        });
        press(chips("vector-chip")[0], "Edit");
        act(() => {
            fireEvent.change(screen.getByDisplayValue("Cylinder"), { target: { value: "dashedcylinder" } });
        });
        click("Apply");
        const list = store.getState().vectors.vectorsList;
        expect(list.map(v => v.uniqueId)).toEqual(["a", "b"]);
        expect(list[0]).toMatchObject({ drawMode: "dashedcylinder", visible: false });
    });

    test("vectors Moorhen draws from elsewhere (XPID, ligand contacts) are not listed", () => {
        const store = renderPanel(<MoorhenVectorsPanel />);
        act(() => {
            store.dispatch(addVector(newVector({ uniqueId: "mine" })));
            store.dispatch(addVector(newVector({ uniqueId: "x", tags: { source: "xpid" } })));
            store.dispatch(addVector(newVector({ uniqueId: "c", tags: { source: "ligand-contacts" } })));
            store.dispatch(addVector(newVector({ uniqueId: "host", tags: { source: "my-app" } })));
        });
        expect(chips("vector-chip")).toHaveLength(2);
    });
});

describe("vector measure labels", () => {
    test("the label type Measure labels the vector with its length, shown on its chip", () => {
        const store = renderPanel(<MoorhenVectorsPanel />);
        act(() => {
            store.dispatch(addVector(newVector({ uniqueId: "m", coordsMode: "points", xTo: 3, yTo: 4, labelText: "kept" })));
        });
        press(chips("vector-chip")[0], "Edit");
        act(() => {
            fireEvent.change(screen.getByLabelText("Label mode"), { target: { value: "middle" } });
        });
        act(() => {
            fireEvent.change(screen.getByLabelText("Label type"), { target: { value: "measure" } });
        });
        // Nothing to type for a measure.
        expect(screen.queryByDisplayValue("kept")).toBeNull();
        click("Apply");
        expect(store.getState().vectors.vectorsList[0]).toMatchObject({ labelMode: "middle", labelIsMeasure: true, labelIsLatex: false, labelText: "kept" });
        expect(chips("vector-chip")[0]).toHaveTextContent("Measure · 5.00 \u00C5");
    });

    test("lengths are written as XPID writes its distances", () => {
        expect(vectorLengthLabel(3.456)).toBe("3.46 \u00C5");
    });
});

describe("angles between vectors", () => {
    const O: [number, number, number] = [0, 0, 0];
    test("two vectors sharing an end make an angle there, whichever ends they share", () => {
        expect(angleBetweenVectors([O, [1, 0, 0]], [O, [0, 2, 0]])).toEqual({ kind: "angle", degrees: 90 });
        expect(angleBetweenVectors([[1, 0, 0], O], [[-1, 1, 0], O])?.degrees).toBeCloseTo(135);
    });

    test("two sharing no end give the dihedral, signed, whichever way round they were drawn", () => {
        const first: [[number, number, number], [number, number, number]] = [[1, 0, 0], O];
        const last: [[number, number, number], [number, number, number]] = [[0, 0, 1], [0, 1, 1]];
        expect(angleBetweenVectors(first, last)?.kind).toBe("dihedral");
        expect(angleBetweenVectors(first, last)?.degrees).toBeCloseTo(90);
        expect(angleBetweenVectors([O, [1, 0, 0]], [[0, 1, 1], [0, 0, 1]])?.degrees).toBeCloseTo(90);
        expect(angleBetweenVectors(first, [[0, 0, 1], [0, -1, 1]])?.degrees).toBeCloseTo(-90);
    });

    test("a vector with itself, or of no length, measures nothing", () => {
        expect(angleBetweenVectors([O, [1, 0, 0]], [[1, 0, 0], O])).toBeNull();
        expect(angleBetweenVectors([O, O], [O, [1, 0, 0]])).toBeNull();
    });
});

describe("measure vectors", () => {
    const atom = (cid: string) => ({ moleculeUniqueId: "mol", cid });
    test("between two atoms they follow the atoms, labelled with their length and tagged as measurements", () => {
        const vec = newMeasureVector({ position: [0, 0, 0], atom: atom("/1/A/1(ALA)/CA") }, { position: [1, 0, 0], atom: atom("/1/A/2(GLY)/CA") });
        expect(vec).toMatchObject({ coordsMode: "atoms", cidFrom: "/1/A/1(ALA)/CA", cidTo: "/1/A/2(GLY)/CA", labelIsMeasure: true, labelMode: "middle", tags: { source: "measure" } });
    });

    test("a symmetry copy is measured to where it is; an atom given second is put first", () => {
        const vec = newMeasureVector({ position: [5, 5, 5], atom: null }, { position: [1, 0, 0], atom: atom("/1/A/2(GLY)/CA") });
        expect(vec).toMatchObject({ coordsMode: "atompoint", cidFrom: "/1/A/2(GLY)/CA", xTo: 5, yTo: 5, zTo: 5 });
        expect(newMeasureVector({ position: [0, 0, 0], atom: null }, { position: [1, 0, 0], atom: null }).coordsMode).toBe("points");
    });

    test("an arrow (v) points from the first atom to the second, unlabelled and not a measurement", () => {
        const vec = newClickedVector("arrow", { position: [0, 0, 0], atom: atom("/1/A/1(ALA)/CA") }, { position: [1, 0, 0], atom: atom("/1/A/2(GLY)/CA") });
        expect(vec).toMatchObject({ coordsMode: "atoms", cidFrom: "/1/A/1(ALA)/CA", cidTo: "/1/A/2(GLY)/CA", arrowMode: "end", labelMode: "none" });
        expect(vec.labelIsMeasure).toBeFalsy();
        // Not a measure, but made from the view as measures are: "c" clears both.
        expect(vec.tags).toEqual({ source: "clicked-arrow" });
    });

    test("an arrow keeps its direction: from a symmetry copy to an atom, both ends are points", () => {
        const vec = newClickedVector("arrow", { position: [5, 5, 5], atom: null }, { position: [1, 0, 0], atom: atom("/1/A/2(GLY)/CA") });
        expect(vec).toMatchObject({ coordsMode: "points", xFrom: 5, yFrom: 5, zFrom: 5, xTo: 1, yTo: 0, zTo: 0 });
        expect(newClickedVector("arrow", { position: [1, 0, 0], atom: atom("/1/A/2(GLY)/CA") }, { position: [5, 5, 5], atom: null }))
            .toMatchObject({ coordsMode: "atompoint", cidFrom: "/1/A/2(GLY)/CA", xTo: 5 });
    });

    test("clicking chips selects them, and two selected give the angle between them", () => {
        const store = renderPanel(<MoorhenVectorsPanel />);
        act(() => {
            store.dispatch(addVector(newMeasureVector({ position: [1, 0, 0], atom: null }, { position: [0, 0, 0], atom: null })));
            store.dispatch(addVector(newMeasureVector({ position: [0, 0, 0], atom: null }, { position: [0, 3, 0], atom: null })));
            store.dispatch(addVector(newMeasureVector({ position: [0, 3, 0], atom: null }, { position: [0, 3, 2], atom: null })));
        });
        const [a, b, c] = chips("vector-chip");
        act(() => {
            fireEvent.click(a);
        });
        expect(a).toHaveClass("moorhen__object-chip-selected");
        expect(screen.getByText("Select one more vector for the angle or dihedral")).toBeInTheDocument();
        // Selecting is not editing.
        expect(screen.queryByText("Apply")).toBeNull();
        act(() => {
            fireEvent.click(b);
        });
        expect(screen.getByTestId("vector-angle")).toHaveTextContent("Angle: 90.0°");
        // Made by m: called a measurement, with its length.
        expect(a).toHaveTextContent("Measure · 1.00 \u00C5");

        // A third is added: three measure nothing between them, but are counted.
        act(() => {
            fireEvent.click(c);
        });
        expect(a).toHaveClass("moorhen__object-chip-selected");
        expect(screen.queryByTestId("vector-angle")).toBeNull();
        expect(screen.getByText(/3 vectors selected/)).toBeInTheDocument();

        // Clicking a selected one lets it go: b and c share (0, 3, 0).
        act(() => {
            fireEvent.click(a);
        });
        expect(a).not.toHaveClass("moorhen__object-chip-selected");
        expect(screen.getByTestId("vector-angle")).toHaveTextContent("Angle: 90.0°");
        act(() => {
            fireEvent.click(screen.getByLabelText("Clear the selection"));
        });
        expect(a).not.toHaveClass("moorhen__object-chip-selected");
        expect(b).not.toHaveClass("moorhen__object-chip-selected");
    });

    test("opening a vector's editor does not select it", () => {
        const store = renderPanel(<MoorhenVectorsPanel />);
        act(() => {
            store.dispatch(addVector(newVector({ uniqueId: "v", coordsMode: "points" })));
        });
        press(chips("vector-chip")[0], "Edit");
        expect(screen.getByText("Edit vector")).toBeInTheDocument();
        expect(chips("vector-chip")[0]).not.toHaveClass("moorhen__object-chip-selected");
    });

    test("a measurement edited in the panel stays a measurement, its tags kept", () => {
        const store = renderPanel(<MoorhenVectorsPanel />);
        act(() => {
            store.dispatch(addVector({ ...newMeasureVector({ position: [0, 0, 0], atom: null }, { position: [1, 0, 0], atom: null }), tags: { source: "measure", other: "kept" } }));
        });
        press(chips("vector-chip")[0], "Edit");
        click("Apply");
        expect(store.getState().vectors.vectorsList[0].tags).toEqual({ source: "measure", other: "kept" });
        expect(chips("vector-chip")[0]).toHaveTextContent(/^Measure/);
    });
});

describe("colouring the selected", () => {
    test("the colour picker beside + colours every selected vector, and only those", () => {
        const store = renderPanel(<MoorhenVectorsPanel />);
        act(() => {
            store.dispatch(addVector(newVector({ uniqueId: "a" })));
            store.dispatch(addVector(newVector({ uniqueId: "b" })));
            store.dispatch(addVector(newVector({ uniqueId: "c" })));
        });
        const [a, , c] = chips("vector-chip");
        act(() => {
            fireEvent.click(a);
            fireEvent.click(c);
        });
        act(() => {
            fireEvent.click(screen.getByRole("button", { name: "Colour of the selected vectors" }));
        });
        act(() => {
            fireEvent.change(screen.getAllByRole("textbox", { name: "Hex input" })[0], { target: { value: "ff8000" } });
        });
        const colours = Object.fromEntries(store.getState().vectors.vectorsList.map(v => [v.uniqueId, v.vectorColour]));
        expect(colours).toEqual({ a: { r: 255, g: 128, b: 0 }, b: { r: 0, g: 0, b: 0 }, c: { r: 255, g: 128, b: 0 } });
    });

    test("3D objects are coloured together, each keeping its opacity", () => {
        const store = renderPanel(<Moorhen3DObjectsPanel />);
        act(() => {
            store.dispatch(addObject({ ...newSphereObject(), uniqueId: "a", colour: "#00000080" }));
            store.dispatch(addObject({ ...newSphereObject(), uniqueId: "b", colour: "#000000" }));
        });
        act(() => {
            fireEvent.click(chips("3d-object-chip")[0]);
            fireEvent.click(chips("3d-object-chip")[1]);
        });
        expect(screen.getByText(/2 objects selected/)).toBeInTheDocument();
        act(() => {
            fireEvent.click(screen.getByRole("button", { name: "Colour of the selected 3D objects" }));
        });
        act(() => {
            fireEvent.change(screen.getAllByRole("textbox", { name: "Hex input" })[0], { target: { value: "ff8000" } });
        });
        expect(store.getState().threeDObjects.objects.map(o => o.colour)).toEqual(["#ff800080", "#ff8000"]);
    });
});

describe("deleting all", () => {
    const deleteAll = (noun: string) => {
        act(() => {
            fireEvent.click(screen.getByRole("button", { name: `Delete all ${noun}` }));
        });
        expect(screen.getByText(/^Delete all \d+ /)).toBeInTheDocument();
        click("Delete all");
    };

    test("vectors: asks first, then deletes the listed ones but the locked, and leaves other panels' vectors", () => {
        const store = renderPanel(<MoorhenVectorsPanel />);
        expect(screen.getByRole("button", { name: "Delete all vectors" })).toBeDisabled();
        act(() => {
            store.dispatch(addVector(newVector({ uniqueId: "a" })));
            store.dispatch(addVector(newVector({ uniqueId: "b" })));
            store.dispatch(addVector(newVector({ uniqueId: "l", locked: true })));
            store.dispatch(addVector(newVector({ uniqueId: "x", tags: { source: "xpid" } })));
        });
        deleteAll("vectors");
        expect(store.getState().vectors.vectorsList.map(vec => vec.uniqueId).sort()).toEqual(["l", "x"]);
        expect(chips("vector-chip")).toHaveLength(1);
    });

    test("a locked one can still be deleted from its chip: its owner redraws what it owns", () => {
        const store = renderPanel(<Moorhen3DObjectsPanel />);
        act(() => {
            store.dispatch(addObject({ ...newSphereObject(), uniqueId: "l", locked: true }));
        });
        const [chip] = chips("3d-object-chip");
        act(() => {
            fireEvent.click(within(chip).getByLabelText("Delete"));
        });
        expect(store.getState().threeDObjects.objects).toEqual([]);
    });

    test("3D objects: deletes all but the locked, and lets the selection go", () => {
        const store = renderPanel(<Moorhen3DObjectsPanel />);
        act(() => {
            store.dispatch(addObject({ ...newSphereObject(), uniqueId: "a" }));
            store.dispatch(addObject({ ...newCubeObject(), uniqueId: "l", locked: true }));
            store.dispatch(setSelectedThreeDObject("a"));
        });
        deleteAll("3D objects");
        expect(store.getState().threeDObjects.objects.map(obj => obj.uniqueId)).toEqual(["l"]);
        expect(store.getState().generalStates.selectedThreeDObjectId).toBeNull();
    });

    test("vectors: with some selected, deletes just those", () => {
        const store = renderPanel(<MoorhenVectorsPanel />);
        act(() => {
            store.dispatch(addVector(newVector({ uniqueId: "a" })));
            store.dispatch(addVector(newVector({ uniqueId: "b" })));
            store.dispatch(addVector(newVector({ uniqueId: "c" })));
        });
        act(() => {
            fireEvent.click(chips("vector-chip")[0]);
            fireEvent.click(chips("vector-chip")[2]);
        });
        act(() => {
            fireEvent.click(screen.getByRole("button", { name: "Delete the selected vectors" }));
        });
        expect(screen.getByText("Delete the 2 selected vectors?")).toBeInTheDocument();
        click("Delete");
        expect(store.getState().vectors.vectorsList.map(vec => vec.uniqueId)).toEqual(["b"]);
        expect(screen.getByRole("button", { name: "Delete all vectors" })).toBeEnabled();
    });

    test("2D objects: deletes them all", () => {
        const store = renderPanel(<Moorhen2DObjectsPanel />);
        act(() => {
            store.dispatch(addShapeOverlay(newCircleOverlay({ uniqueId: "c" })));
            store.dispatch(addShapeOverlay(newCircleOverlay({ uniqueId: "d" })));
        });
        expect(chips("2d-object-chip")).toHaveLength(2);
        deleteAll("2D objects");
        expect(chips("2d-object-chip")).toHaveLength(0);
        expect(store.getState().overlays.shapeOverlayList).toHaveLength(0);
    });
});

describe("listed: false", () => {
    test("keeps a vector, a 3D object, an annotation or a 2D object out of its list and out of Delete all", () => {
        const store = createMoorhenStore();
        store.dispatch(addVector(newVector({ uniqueId: "v" })));
        store.dispatch(addVector(newVector({ uniqueId: "v-app", listed: false })));
        store.dispatch(addObject({ ...newSphereObject(), uniqueId: "o" }));
        store.dispatch(addObject({ ...newSphereObject(), uniqueId: "o-app", listed: false }));
        store.dispatch(addAnnotation(newAnnotation({ uniqueId: "a" })));
        store.dispatch(addAnnotation(newAnnotation({ uniqueId: "a-app", listed: false })));
        store.dispatch(addShapeOverlay(newCircleOverlay({ uniqueId: "s" })));
        store.dispatch(addShapeOverlay(newCircleOverlay({ uniqueId: "s-app", listed: false })));
        render(
            <Provider store={store}>
                <MoorhenInstanceProvider menuSystem={new MoorhenMenuSystem()}>
                    <MoorhenVectorsPanel />
                    <Moorhen3DObjectsPanel />
                    <MoorhenAnnotationsPanel />
                    <Moorhen2DObjectsPanel />
                </MoorhenInstanceProvider>
            </Provider>
        );
        for (const testId of ["vector-chip", "3d-object-chip", "annotation-chip", "2d-object-chip"]) expect(chips(testId)).toHaveLength(1);
        for (const noun of ["vectors", "3D objects", "annotations", "2D objects"]) {
            act(() => {
                fireEvent.click(screen.getByRole("button", { name: `Delete all ${noun}` }));
            });
            click("Delete all");
        }
        const state = store.getState();
        expect(state.vectors.vectorsList.map(v => v.uniqueId)).toEqual(["v-app"]);
        expect(state.threeDObjects.objects.map(o => o.uniqueId)).toEqual(["o-app"]);
        expect(state.annotations.annotationsList.map(a => a.uniqueId)).toEqual(["a-app"]);
        expect(state.overlays.shapeOverlayList.map(o => o.uniqueId)).toEqual(["s-app"]);
    });
});

describe("angle arcs", () => {
    type P = [number, number, number];
    /** Where an arc's sweep ends, by its frame: x turned by the sweep towards y. */
    const arcEnd = (arc: NonNullable<ReturnType<typeof angleArc>>): P => {
        const t = (arc.sweepDegrees * Math.PI) / 180;
        return [0, 1, 2].map(i => Math.cos(t) * arc.orientation[i] + Math.sin(t) * arc.orientation[4 + i]) as P;
    };
    const unit = (v: P): P => {
        const l = Math.hypot(...v);
        return v.map(c => c / l) as P;
    };

    test("an angle's arc is at the shared atom, from one vector round to the other, stopping just short of each", () => {
        const arc = angleArc([[1, 1, 1], [3, 1, 1]], [[1, 1, 1], [1, 1, 5]]);
        expect(arc.kind).toBe("angle");
        expect(arc.origin).toEqual([1, 1, 1]);
        expect(arc.radius).toBeCloseTo(0.7);
        // ARC_END_GAP along the arc off each end.
        const gap = ARC_END_GAP / 0.7;
        expect(arc.sweepDegrees).toBeCloseTo(90 - (2 * gap * 180) / Math.PI);
        [Math.cos(gap), 0, Math.sin(gap)].forEach((c, i) => expect(arc.orientation[i]).toBeCloseTo(c));
        arcEnd(arc).forEach((c, i) => expect(c).toBeCloseTo([Math.sin(gap), 0, Math.cos(gap)][i]));
        // Its label just outside the middle of the arc, halfway between the two.
        const out = 1.4 * 0.7 * Math.SQRT1_2;
        arcLabelOffset(arc.orientation, arc.radius, arc.sweepDegrees).forEach((c, i) => expect(c).toBeCloseTo([out, 0, out][i]));
    });

    test("an arc object's label goes mid-sweep just outside it, and follows a change of its size", () => {
        const store = createMoorhenStore();
        const arc = angleArc([[1, 1, 1], [3, 1, 1]], [[1, 1, 1], [1, 1, 5]]);
        const object = { ...newArcObject(), uniqueId: "a", origin: arc.origin, orientation: arc.orientation as Matrix4x4, major_radius: 1, sweep_angle: arc.sweepDegrees, label: "90.0°", labelOffset: [9, 9, 9] as [number, number, number] };
        store.dispatch(addObject(object));
        const out = 1.4 * Math.SQRT1_2;
        // Standing centred on its point, over the middle of the sweep.
        expect(getThreeDObjectsLabelBuffers(store)[0].label).toMatchObject({ text: "90.0°", anchorX: 0.5 });
        const at = (buffer: { label: { x: number; y: number; z: number } }) => [buffer.label.x, buffer.label.y, buffer.label.z];
        at(getThreeDObjectsLabelBuffers(store)[0]).forEach((c, i) => expect(c).toBeCloseTo([1 + out, 1, 1 + out][i]));
        store.dispatch(updateObject({ ...object, major_radius: 2 }));
        at(getThreeDObjectsLabelBuffers(store)[0]).forEach((c, i) => expect(c).toBeCloseTo([1 + 2 * out, 1, 1 + 2 * out][i]));
    });

    test("a 3D object's label is drawn at its origin plus its offset; hidden or unlabelled ones have none", () => {
        const store = createMoorhenStore();
        store.dispatch(addObject({ ...newSphereObject(), uniqueId: "l", origin: [1, 2, 3], label: "hi", labelOffset: [0, 0, 1] }));
        store.dispatch(addObject({ ...newSphereObject(), uniqueId: "h", label: "hidden", visible: false }));
        store.dispatch(addObject({ ...newSphereObject(), uniqueId: "n" }));
        const labels = getThreeDObjectsLabelBuffers(store);
        expect(labels.map(buffer => buffer.label)).toEqual([expect.objectContaining({ text: "hi", x: 1, y: 2, z: 4, anchorX: 0 })]);
    });

    test("a dihedral's arc goes round the middle bond, from the first vector's side to the last's", () => {
        // A -60° torsion down the x axis, the outer bonds drawn any way round.
        const p4: P = [2, Math.cos(-Math.PI / 3), Math.sin(-Math.PI / 3)];
        const arc = angleArc([[0, 0, 0], [0, 1, 0]], [p4, [2, 0, 0]]);
        expect(arc.kind).toBe("dihedral");
        expect(arc.origin).toEqual([1, 0, 0]);
        expect(arc.sweepDegrees).toBeCloseTo(60);
        [0, 1, 0].forEach((c, i) => expect(arc.orientation[i]).toBeCloseTo(c));
        const end = unit([0, p4[1], p4[2]]);
        arcEnd(arc).forEach((c, i) => expect(c).toBeCloseTo(end[i]));
    });

    test("none for a straight angle, which has no plane", () => {
        expect(angleArc([[0, 0, 0], [1, 0, 0]], [[0, 0, 0], [-1, 0, 0]])).toBeNull();
    });

    test("selecting two vectors draws their arc as a 3D object, kept out of the 3D list, until one is let go", () => {
        const store = createMoorhenStore();
        render(
            <Provider store={store}>
                <MoorhenInstanceProvider menuSystem={new MoorhenMenuSystem()}>
                    <MoorhenVectorsPanel />
                    <Moorhen3DObjectsPanel />
                </MoorhenInstanceProvider>
            </Provider>
        );
        act(() => {
            store.dispatch(addVector(newVector({ uniqueId: "a", coordsMode: "points", xTo: 2 })));
            store.dispatch(addVector(newVector({ uniqueId: "b", coordsMode: "points", yTo: 2 })));
        });
        const arcs = () => store.getState().threeDObjects.objects.filter(obj => obj.tags?.source === "vector-angle");
        const [a, b] = chips("vector-chip");
        act(() => {
            fireEvent.click(a);
            fireEvent.click(b);
        });
        expect(arcs()).toHaveLength(1);
        expect(arcs()[0]).toMatchObject({ type: "arc", locked: true, minor_radius: 0.08, label: "90.0°" });
        // Short of the two vectors at both ends.
        expect((arcs()[0] as ArcObject).sweep_angle).toBeLessThan(90);
        expect((arcs()[0] as ArcObject).sweep_angle).toBeGreaterThan(45);
        expect(chips("3d-object-chip")).toHaveLength(0);
        act(() => {
            fireEvent.click(b);
        });
        expect(arcs()).toHaveLength(0);
    });

    test("keep as 3D object adds the arc and its label as an object of the scene's, and hides the live one", () => {
        const store = renderPanel(<MoorhenVectorsPanel />);
        act(() => {
            store.dispatch(addVector(newVector({ uniqueId: "a", coordsMode: "points", xTo: 2 })));
            store.dispatch(addVector(newVector({ uniqueId: "b", coordsMode: "points", yTo: 2 })));
        });
        act(() => {
            store.dispatch(setShownSidePanel("vectors"));
        });
        const [a, b] = chips("vector-chip");
        act(() => {
            fireEvent.click(a);
            fireEvent.click(b);
        });
        act(() => {
            fireEvent.click(screen.getByLabelText("Keep as 3D object"));
        });
        // The 3D objects panel gets a tab, behind the Vectors panel still in front.
        expect(store.getState().globalUI.sidePanelTabs).toEqual(["vectors", "3DObjects"]);
        expect(store.getState().globalUI.shownSidePanel).toBe("vectors");
        const objects = store.getState().threeDObjects.objects;
        expect(objects).toHaveLength(1);
        expect(objects[0]).toMatchObject({ type: "arc", label: "90.0°" });
        expect((objects[0] as ArcObject).sweep_angle).toBeLessThan(90);
        expect(objects[0].locked).toBeFalsy();
        expect(isTransient(objects[0])).toBe(false);
        // The scene's, but cleared with the measures by "c".
        expect(objects[0].tags).toEqual({ source: "kept-angle" });
        // Fixed in place: what it measures.
        expect(objects[0].geometryLocked).toBe(true);
        expect(screen.queryByLabelText("Keep as 3D object")).toBeNull();
        // Another pair: the live arc again, and a link to keep it.
        act(() => {
            fireEvent.click(b);
            store.dispatch(addVector(newVector({ uniqueId: "c", coordsMode: "points", zTo: 2 })));
        });
        act(() => {
            fireEvent.click(chips("vector-chip")[2]);
        });
        expect(store.getState().threeDObjects.objects).toHaveLength(2);
        expect(screen.getByLabelText("Keep as 3D object")).toBeInTheDocument();
    });

    test("a click in the view on an object with its geometry locked selects nothing; on another object, that object", () => {
        const store = createMoorhenStore();
        store.dispatch(addObject({ ...newArcObject(), uniqueId: "k", geometryLocked: true }));
        store.dispatch(addObject({ ...newSphereObject(), uniqueId: "s" }));
        render(
            <Provider store={store}>
                <SelectClickedObject />
            </Provider>
        );
        const clickOn = (tag: string) =>
            act(() => {
                document.dispatchEvent(new CustomEvent("meshClicked", { detail: { tag, kind: MOORHEN_3D_OBJECT_TAG_KIND } }));
            });
        clickOn("s");
        expect(store.getState().generalStates.selectedThreeDObjectId).toBe("s");
        clickOn("k");
        expect(store.getState().generalStates.selectedThreeDObjectId).toBeNull();
    });

    test("two Vectors panels (side panel and modal) each keep their own arc", () => {
        const store = createMoorhenStore();
        const show = (panelTestId: string) =>
            render(
                <Provider store={store}>
                    <MoorhenInstanceProvider menuSystem={new MoorhenMenuSystem()}>
                        <div data-testid={panelTestId}>
                            <MoorhenVectorsPanel />
                        </div>
                    </MoorhenInstanceProvider>
                </Provider>
            );
        show("side");
        const modal = show("modal");
        act(() => {
            store.dispatch(addVector(newVector({ uniqueId: "a", coordsMode: "points", xTo: 2 })));
            store.dispatch(addVector(newVector({ uniqueId: "b", coordsMode: "points", yTo: 2 })));
        });
        const arcs = () => store.getState().threeDObjects.objects.filter(obj => obj.tags?.source === "vector-angle");
        const [a, b] = within(screen.getByTestId("side")).getAllByTestId("vector-chip");
        act(() => {
            fireEvent.click(a);
            fireEvent.click(b);
        });
        expect(arcs()).toHaveLength(1);
        // The modal closing takes nothing of the side panel's.
        modal.unmount();
        expect(arcs()).toHaveLength(1);
    });
});

describe("showing the vectors panel after a clicked vector", () => {
    const shown = (store: ReturnType<typeof createMoorhenStore>) => store.getState().globalUI.shownSidePanel;

    test("opens it when it has never been opened, or was closed", () => {
        const store = createMoorhenStore();
        revealVectorsPanel(store);
        expect(shown(store)).toBe("vectors");
        store.dispatch(removeSidePanelTab("vectors"));
        expect(shown(store)).toBeNull();
        revealVectorsPanel(store);
        expect(shown(store)).toBe("vectors");
    });

    test("switches to it from another shown panel", () => {
        const store = createMoorhenStore();
        store.dispatch(setShownSidePanel("vectors"));
        store.dispatch(setShownSidePanel("models"));
        revealVectorsPanel(store);
        expect(shown(store)).toBe("vectors");
    });

    test("leaves it minimised", () => {
        const store = createMoorhenStore();
        store.dispatch(setShownSidePanel("vectors"));
        store.dispatch(setShownSidePanel(null));
        expect(store.getState().globalUI.sidePanelTabs).toEqual(["vectors"]);
        revealVectorsPanel(store);
        expect(shown(store)).toBeNull();
    });
});

describe("label offset", () => {
    test("a middle label stands off its vector unless set; an end label does not", () => {
        expect(labelScreenOffsetOf({ labelMode: "middle" })).toBe(0.3);
        expect(labelScreenOffsetOf({ labelMode: "middle", labelScreenOffsetDistance: 0 })).toBe(0);
        expect(labelScreenOffsetOf({ labelMode: "end" })).toBe(0);
        expect(labelScreenOffsetOf({ labelMode: "end", labelScreenOffsetDistance: 0.3 })).toBe(0.3);
    });

    test("the editor shows it for a labelled vector and sets it", () => {
        const store = renderPanel(<MoorhenVectorsPanel />);
        act(() => {
            store.dispatch(addVector(newVector({ uniqueId: "v", coordsMode: "points", labelMode: "middle", labelText: "x" })));
        });
        press(chips("vector-chip")[0], "Edit");
        const input = screen.getByLabelText("Label offset:") as HTMLInputElement;
        expect(Number(input.value)).toBeCloseTo(0.3);
        act(() => {
            fireEvent.change(input, { target: { value: "0.3" } });
            fireEvent.blur(input);
        });
        click("Apply");
        expect(store.getState().vectors.vectorsList[0].labelScreenOffsetDistance).toBeCloseTo(0.3);
    });

    test("the label can be put on the other side of its vector, keeping its distance", () => {
        const store = renderPanel(<MoorhenVectorsPanel />);
        act(() => {
            store.dispatch(addVector(newVector({ uniqueId: "v", coordsMode: "points", labelMode: "middle", labelText: "x" })));
        });
        press(chips("vector-chip")[0], "Edit");
        const side = () => screen.getByLabelText("Label on the other side") as HTMLInputElement;
        expect(side().checked).toBe(false);
        act(() => {
            fireEvent.click(side());
        });
        expect(side().checked).toBe(true);
        // The distance shown stays positive; a new one keeps the side.
        const input = screen.getByLabelText("Label offset:") as HTMLInputElement;
        expect(Number(input.value)).toBeCloseTo(0.3);
        act(() => {
            fireEvent.change(input, { target: { value: "0.5" } });
            fireEvent.blur(input);
        });
        click("Apply");
        expect(store.getState().vectors.vectorsList[0].labelScreenOffsetDistance).toBeCloseTo(-0.5);
    });
});

describe("atom labels", () => {
    const labels = (store: ReturnType<typeof createMoorhenStore>) => store.getState().annotations.annotationsList;
    const CID = "/1/A/12(ALA)/CA";
    const onAtom = { cid: CID, bFactor: 23.456, occupancy: 0.5, position: [1, 2, 3] as [number, number, number], atom: { moleculeUniqueId: "m", cid: CID } };

    test("named as the hover panel names an atom, insertion codes and two-letter residues included", () => {
        expect(naturalAtomLabel(CID)).toBe("A - Ala 12 - CA");
        expect(naturalAtomLabel("/1/B/52(DA).A/P")).toBe("B - Da 52A - P");
        expect(naturalAtomLabel("/1/A/12(ALA)/CA:B")).toBe("A - Ala 12 - CA:B");
    });

    test("the text follows the defaults: natural or cid, B-factor and occupancy as they are then, a symmetry copy's operator", () => {
        const defaults = DEFAULT_ATOM_LABEL_DEFAULTS;
        expect(atomLabelText(onAtom, defaults)).toBe("A - Ala 12 - CA");
        expect(atomLabelText(onAtom, { ...defaults, format: "cid" })).toBe(CID);
        expect(atomLabelText(onAtom, { ...defaults, format: "residueAtom" })).toBe("Ala 12 - CA");
        expect(atomLabelText(onAtom, { ...defaults, format: "residue" })).toBe("Ala 12");
        expect(atomLabelText(onAtom, { ...defaults, format: "atom" })).toBe("CA");
        expect(atomLabelText(onAtom, { ...defaults, format: "number" })).toBe("12");
        expect(atomLabelText({ ...onAtom, cid: "/1/A/12(ALA).B/CA" }, { ...defaults, format: "number" })).toBe("12B");
        expect(atomLabelText(onAtom, { ...defaults, bFactorOccupancy: true })).toBe("A - Ala 12 - CA · B 23.5 · Occ 0.50");
        expect(atomLabelText({ ...onAtom, symop: "2_555" }, defaults)).toBe("A - Ala 12 - CA 2_555");
    });

    test("a click labels the atom with an annotation on it, styled as the defaults say; a second takes it away", () => {
        const store = createMoorhenStore();
        store.dispatch(setAtomLabelDefaults({ fontFamily: "Courier", fontPixelSize: 14, colour: "#ff0000ff" }));
        toggleAtomLabel(store, onAtom);
        expect(labels(store)).toEqual([
            expect.objectContaining({
                text: "A - Ala 12 - CA",
                positionMode: "atom",
                molUniqueId: "m",
                cid: CID,
                fontFamily: "Courier",
                fontPixelSize: 14,
                colour: "#ff0000ff",
                tags: { source: "atom-label", atom: CID, molecule: "m" },
            }),
        ]);
        expect(labels(store)[0]).not.toHaveProperty("format");
        toggleAtomLabel(store, onAtom);
        expect(labels(store)).toEqual([]);
    });

    test("a symmetry copy is labelled where it is; an annotation of one's own on the same atom is left alone", () => {
        const store = createMoorhenStore();
        store.dispatch(addAnnotation(newAnnotation({ positionMode: "atom", molUniqueId: "m", cid: CID, text: "mine" })));
        toggleAtomLabel(store, { cid: CID, symop: "2_555", position: [7, 8, 9], atom: null });
        expect(labels(store)[1]).toMatchObject({ positionMode: "point", x: 7, y: 8, z: 9, screenOffsetDistance: 0.2 });
        toggleAtomLabel(store, onAtom);
        expect(labels(store).map(a => a.text)).toEqual(["mine", "A - Ala 12 - CA 2_555", "A - Ala 12 - CA"]);
    });

    test("applying the defaults rewrites the unedited labels, a symmetry copy's included, and leaves the user's own", () => {
        const store = createMoorhenStore();
        toggleAtomLabel(store, onAtom);
        toggleAtomLabel(store, { cid: CID, symop: "2_555", moleculeUniqueId: "m", position: [7, 8, 9], atom: null });
        store.dispatch(addAnnotation(newAnnotation({ uniqueId: "mine", text: "Catalytic", positionMode: "atom", molUniqueId: "m", cid: CID, tags: { atom: CID } })));
        store.dispatch(setAtomLabelDefaults({ format: "residue", fontPixelSize: 30, screenOffsetDistance: 0.3 }));
        applyAtomLabelDefaults(store);
        expect(labels(store).map(a => [a.text, a.fontPixelSize, a.screenOffsetDistance])).toEqual([
            ["Ala 12", 30, 0.3],
            ["Ala 12 2_555", 30, 0.3],
            ["Catalytic", 24, undefined],
        ]);
    });

    test("with B-factors asked for and the atom not found, a label keeps its text and takes the look", () => {
        const store = createMoorhenStore();
        toggleAtomLabel(store, onAtom);
        store.dispatch(setAtomLabelDefaults({ format: "cid", bFactorOccupancy: true, fontPixelSize: 30 }));
        applyAtomLabelDefaults(store);
        expect(labels(store)[0]).toMatchObject({ text: "A - Ala 12 - CA", fontPixelSize: 30 });
    });

    test("how atoms are named is in view at once, without opening the gear", () => {
        const store = renderPanel(<MoorhenAnnotationsPanel />);
        expect(screen.queryByText("New atom labels")).toBeNull();
        act(() => {
            fireEvent.change(screen.getByLabelText("Label style"), { target: { value: "atom" } });
        });
        expect(store.getState().labelSettings.atomLabelDefaults.format).toBe("atom");
        act(() => {
            toggleAtomLabel(store, onAtom);
        });
        expect(labels(store)[0].text).toBe("CA");
    });

    test("the popover's apply button counts the labels it would rewrite", () => {
        const store = renderPanel(<MoorhenAnnotationsPanel />);
        act(() => {
            toggleAtomLabel(store, onAtom);
        });
        press(document.body, "Atom label defaults");
        act(() => {
            fireEvent.change(screen.getByLabelText("Label style"), { target: { value: "residueAtom" } });
        });
        click("Apply to existing labels (1)");
        expect(labels(store)[0].text).toBe("Ala 12 - CA");
    });

    test("the defaults popover sets how labels are named and shows an example", () => {
        const store = renderPanel(<MoorhenAnnotationsPanel />);
        press(document.body, "Atom label defaults");
        expect(screen.getByTestId("atom-label-example")).toHaveTextContent("e.g. A - Ser 42 - OG");
        act(() => {
            fireEvent.change(screen.getByLabelText("Label style"), { target: { value: "cid" } });
        });
        act(() => {
            fireEvent.click(screen.getByLabelText("B-factor and occupancy"));
        });
        expect(store.getState().labelSettings.atomLabelDefaults).toMatchObject({ format: "cid", bFactorOccupancy: true });
        expect(screen.getByTestId("atom-label-example")).toHaveTextContent("e.g. /1/A/42(SER)/OG · B 23.4 · Occ 1.00");
    });
});

describe("annotations panel", () => {
    const atomLabel = () =>
        newAnnotation({ uniqueId: "l", text: "/1/A/12(ALA)/CA", positionMode: "atom", molUniqueId: "m", cid: "/1/A/12(ALA)/CA", tags: { source: "atom-label" } });

    test("lists annotations as chips, atom labels marked; hides one and deletes another", () => {
        const store = renderPanel(<MoorhenAnnotationsPanel />);
        expect(screen.getByTestId("annotation-shortcuts-hint")).toHaveTextContent("<L> + click an atom to label it");
        act(() => {
            store.dispatch(addAnnotation(atomLabel()));
            store.dispatch(addAnnotation(newAnnotation({ uniqueId: "mine", text: "Active site" })));
        });
        const [label, mine] = chips("annotation-chip");
        expect(label).toHaveTextContent("Atom label · /1/A/12(ALA)/CA");
        expect(mine).toHaveTextContent("Annotation · Active site");
        press(label, "Hide");
        expect(store.getState().annotations.annotationsList[0].visible).toBe(false);
        press(mine, "Delete");
        expect(store.getState().annotations.annotationsList.map(a => a.uniqueId)).toEqual(["l"]);
    });

    test("an atom label edited in its popover becomes the user's own", () => {
        const store = renderPanel(<MoorhenAnnotationsPanel />);
        act(() => {
            store.dispatch(addAnnotation(atomLabel()));
        });
        press(chips("annotation-chip")[0], "Edit");
        act(() => {
            // The text, not the atom selection box, which shows the same
            const text = screen.getAllByDisplayValue("/1/A/12(ALA)/CA").find(box => box.classList.contains("moorhen__input-text-box"));
            fireEvent.change(text, { target: { value: "Catalytic Ser" } });
        });
        click("Apply");
        expect(store.getState().annotations.annotationsList[0]).toMatchObject({ text: "Catalytic Ser", tags: {} });
        expect(chips("annotation-chip")[0]).toHaveTextContent(/^Annotation · Catalytic Ser/);
    });

    test("+ makes a new one; delete with some selected takes just those", () => {
        const store = renderPanel(<MoorhenAnnotationsPanel />);
        press(document.body, "New annotation");
        click("Apply");
        press(document.body, "Close");
        act(() => {
            store.dispatch(addAnnotation(atomLabel()));
        });
        expect(chips("annotation-chip")).toHaveLength(2);
        act(() => {
            fireEvent.click(chips("annotation-chip")[1]);
        });
        act(() => {
            fireEvent.click(screen.getByRole("button", { name: "Delete the selected annotations" }));
        });
        click("Delete");
        expect(store.getState().annotations.annotationsList).toHaveLength(1);
        expect(store.getState().annotations.annotationsList[0].uniqueId).not.toBe("l");
    });

    test("labelling an atom shows the Annotations panel, unless it is minimised", () => {
        const store = createMoorhenStore();
        const clicked = { cid: "//A/1/CA", position: [0, 0, 0] as [number, number, number], atom: { moleculeUniqueId: "m", cid: "//A/1/CA" } };
        toggleAtomLabel(store, clicked);
        expect(store.getState().globalUI.shownSidePanel).toBe("annotations");
        toggleAtomLabel(store, clicked);
        store.dispatch(setShownSidePanel(null));
        toggleAtomLabel(store, clicked);
        expect(store.getState().globalUI.shownSidePanel).toBeNull();
    });
});

describe("annotation text offset", () => {
    test("text on atoms stands off them unless set; text at a point starts there", () => {
        expect(annotationScreenOffsetOf({ positionMode: "atom" })).toBe(0.2);
        expect(annotationScreenOffsetOf({ positionMode: "atom", screenOffsetDistance: 0 })).toBe(0);
        expect(annotationScreenOffsetOf({ positionMode: "point" })).toBe(0);
        expect(annotationScreenOffsetOf({ positionMode: "point", screenOffsetDistance: 0.3 })).toBe(0.3);
    });
});

describe("vector shortcuts hint", () => {
    test("names the keys the two-click shortcuts are bound to, and leaves out an unbound one", () => {
        const store = renderPanel(<MoorhenVectorsPanel />);
        expect(screen.getByTestId("vector-shortcuts-hint")).toHaveTextContent("<M> + click two atoms to measure · <V> + click two atoms for an arrow");
        act(() => {
            store.dispatch(setShortCuts(JSON.stringify({ measure_distances: { modifiers: ["shiftKey"], keyPress: "d" }, draw_vector: { modifiers: [], keyPress: "" } })));
        });
        expect(screen.getByTestId("vector-shortcuts-hint")).toHaveTextContent(/^<Shift D> \+ click two atoms to measure$/);
    });
});

describe("vectorEnds", () => {
    test("points give their two ends; an atom end with no molecule gives none", () => {
        expect(vectorEnds(newVector({ coordsMode: "points", xFrom: 1, yFrom: 2, zFrom: 3, xTo: 4, yTo: 5, zTo: 6 }), [])).toEqual([
            [1, 2, 3],
            [4, 5, 6],
        ]);
        expect(vectorEnds(newVector({ coordsMode: "atompoint", molFromUniqueId: "gone", cidFrom: "/1/A/1/CA" }), [])).toBeNull();
    });
});

describe("vectors store", () => {
    test("updateVector leaves a locked vector alone; setVectorVisible does not", () => {
        const store = createMoorhenStore();
        store.dispatch(addVector(newVector({ uniqueId: "l", locked: true, radius: 0.1 })));
        store.dispatch(updateVector(newVector({ uniqueId: "l", radius: 0.5 })));
        expect(store.getState().vectors.vectorsList[0].radius).toBe(0.1);
        store.dispatch(setVectorVisible({ uniqueId: "l", visible: false }));
        expect(store.getState().vectors.vectorsList[0].visible).toBe(false);
    });
});

describe("3D objects panel", () => {
    test("each object is a chip named by its type and tinted by its colour", () => {
        const store = renderPanel(<Moorhen3DObjectsPanel />);
        act(() => {
            store.dispatch(addObject({ ...newSphereObject(), uniqueId: "s", origin: [1, 2, 3], colour: "#ff0000" }));
        });
        const [chip] = chips("3d-object-chip");
        expect(chip).toHaveTextContent("Sphere");
        expect(chip).toHaveTextContent("at 1.0, 2.0, 3.0");
        expect(chip.style.borderColor).toBe("rgb(255, 0, 0)");
    });

    test("eye, centre-on and delete act on the object", () => {
        const store = renderPanel(<Moorhen3DObjectsPanel />);
        act(() => {
            store.dispatch(addObject({ ...newCubeObject(), uniqueId: "c", origin: [5, 6, 7] }));
        });
        press(chips("3d-object-chip")[0], "Hide");
        expect(store.getState().threeDObjects.objects[0].visible).toBe(false);
        press(chips("3d-object-chip")[0], "Centre the view on it");
        expect(store.getState().sceneSettings.origin).toEqual([-5, -6, -7]);
        press(chips("3d-object-chip")[0], "Delete");
        expect(store.getState().threeDObjects.objects).toHaveLength(0);
    });

    test("+ then Apply adds an object; editing it changes it in place", () => {
        const store = renderPanel(<Moorhen3DObjectsPanel />);
        act(() => {
            store.dispatch(addObject({ ...newCubeObject(), uniqueId: "first" }));
        });
        press(document.body, "New 3D object");
        click("Apply");
        const objects = store.getState().threeDObjects.objects;
        expect(objects).toHaveLength(2);
        expect(objects[0].uniqueId).toBe("first");
        expect(screen.getByText("Edit 3D object")).toBeInTheDocument();

        press(chips("3d-object-chip")[0], "Edit");
        click("Apply");
        expect(store.getState().threeDObjects.objects.map(o => o.uniqueId)).toEqual(["first", objects[1].uniqueId]);
    });

    test("a new object is shown at once as an unlisted draft, kept by Apply and dropped by closing without it", async () => {
        const store = renderPanel(<Moorhen3DObjectsPanel />);
        const stored = () => store.getState().threeDObjects.objects;
        press(document.body, "New 3D object");
        await waitFor(() => expect(stored()).toHaveLength(1));
        expect(stored()[0].tags).toEqual({ source: "draft" });
        expect(chips("3d-object-chip")).toHaveLength(0);
        act(() => {
            fireEvent.change(screen.getByDisplayValue("Sphere"), { target: { value: "cube" } });
        });
        await waitFor(() => expect(stored()[0].type).toBe("cube"));

        press(document.body, "Close");
        expect(stored()).toHaveLength(0);

        press(document.body, "New 3D object");
        await waitFor(() => expect(stored()).toHaveLength(1));
        click("Apply");
        expect(stored()).toHaveLength(1);
        expect(stored()[0].tags).toBeUndefined();
        expect(chips("3d-object-chip")).toHaveLength(1);
    });

    test("a new object starts at the centre of the view, and keeps its place when its shape changes", () => {
        const store = renderPanel(<Moorhen3DObjectsPanel />);
        act(() => {
            store.dispatch(setOrigin([-10, -20, -30]));
        });
        press(document.body, "New 3D object");
        act(() => {
            fireEvent.change(screen.getByDisplayValue("Sphere"), { target: { value: "cube" } });
        });
        click("Apply");
        expect(store.getState().threeDObjects.objects).toEqual([expect.objectContaining({ type: "cube", origin: [10, 20, 30] })]);
    });

    test("clicking a chip selects the object in the view, and one picked in the view shows on its chip", () => {
        const store = renderPanel(<Moorhen3DObjectsPanel />);
        act(() => {
            store.dispatch(addObject({ ...newSphereObject(), uniqueId: "a" }));
            store.dispatch(addObject({ ...newSphereObject(), uniqueId: "b" }));
            store.dispatch(setSelectedThreeDObject("b"));
        });
        expect(chips("3d-object-chip")[1]).toHaveClass("moorhen__object-chip-selected");
        // Selecting is not editing.
        expect(screen.queryByText("Apply")).toBeNull();
        act(() => {
            fireEvent.click(chips("3d-object-chip")[0]);
        });
        // Added to the selection; the view's (its handles) is the last selected.
        expect(store.getState().generalStates.selectedThreeDObjectId).toBe("a");
        expect(chips("3d-object-chip")[1]).toHaveClass("moorhen__object-chip-selected");
        act(() => {
            fireEvent.click(chips("3d-object-chip")[0]);
        });
        expect(store.getState().generalStates.selectedThreeDObjectId).toBe("b");
        act(() => {
            fireEvent.click(chips("3d-object-chip")[1]);
        });
        expect(store.getState().generalStates.selectedThreeDObjectId).toBeNull();
        // One picked in the view replaces the selection.
        act(() => {
            fireEvent.click(chips("3d-object-chip")[0]);
            fireEvent.click(chips("3d-object-chip")[1]);
        });
        act(() => {
            store.dispatch(setSelectedThreeDObject("a"));
        });
        expect(chips("3d-object-chip")[0]).toHaveClass("moorhen__object-chip-selected");
    });

    test("closing the editor leaves the selection alone", () => {
        const store = renderPanel(<Moorhen3DObjectsPanel />);
        act(() => {
            store.dispatch(addObject({ ...newSphereObject(), uniqueId: "a" }));
            store.dispatch(setSelectedThreeDObject("a"));
        });
        press(chips("3d-object-chip")[0], "Edit");
        press(document.body, "Close");
        expect(screen.queryByText("Apply")).toBeNull();
        expect(store.getState().generalStates.selectedThreeDObjectId).toBe("a");
    });

    test("a locked object can be hidden but not edited", () => {
        const store = renderPanel(<Moorhen3DObjectsPanel />);
        act(() => {
            store.dispatch(addObject({ ...newSphereObject(), uniqueId: "l", locked: true }));
        });
        const [chip] = chips("3d-object-chip");
        expect(within(chip).getByLabelText("Edit").closest("button")).toBeDisabled();
        act(() => {
            fireEvent.click(chip);
        });
        expect(screen.queryByText("Apply")).toBeNull();
        press(chip, "Hide");
        expect(store.getState().threeDObjects.objects[0].visible).toBe(false);
        // While updateObject still refuses it.
        act(() => {
            store.dispatch(updateObject({ ...newSphereObject(), uniqueId: "l", radius: 9 }));
            store.dispatch(setObjectVisible({ uniqueId: "l", visible: true }));
        });
        expect(store.getState().threeDObjects.objects[0]).toMatchObject({ radius: 1, visible: true });
    });
});

describe("2D objects panel", () => {
    const text = (uniqueId: string, value: string) => addTextOverlay({ x: 0.5, y: 0.5, text: value, fontFamily: "serif", fontPixelSize: 20, uniqueId });

    test("objects are listed top layer first, with those behind the scene marked", () => {
        const store = renderPanel(<Moorhen2DObjectsPanel />);
        act(() => {
            store.dispatch(text("bottom", "first"));
            store.dispatch(text("top", "second"));
            store.dispatch(addShapeOverlay(newCircleOverlay({ uniqueId: "c" })));
            store.dispatch(reorderOverlay({ uniqueId: "bottom", how: "back" }));
        });
        const listed = chips("2d-object-chip").map(chip => chip.textContent);
        expect(listed[0]).toContain("Circle");
        expect(listed[1]).toContain("second");
        expect(listed[2]).toContain("first");
        expect(listed[2]).toContain("behind the scene");
        // No centre-on for something fixed to the screen.
        expect(within(chips("2d-object-chip")[0]).queryByLabelText("Centre the view on it")).toBeNull();
    });

    test("a hidden object is neither drawn nor picked, but stays listed", () => {
        const store = renderPanel(<Moorhen2DObjectsPanel />);
        act(() => {
            store.dispatch(text("t", "hello"));
        });
        press(chips("2d-object-chip")[0], "Hide");
        expect(store.getState().overlays.textOverlayList[0].visible).toBe(false);
        expect(overlaysInDrawOrder(store.getState().overlays)).toEqual({ behind: [], front: [] });
        expect(store.getState().overlays.drawOrder).toEqual([OVERLAY_SCENE_ID, "t"]);
        expect(chips("2d-object-chip")).toHaveLength(1);
    });

    test("a chip selects its object; deleting it clears the selection and closes its editor", () => {
        const store = renderPanel(<Moorhen2DObjectsPanel />);
        act(() => {
            store.dispatch(text("t", "hello"));
        });
        act(() => {
            fireEvent.click(chips("2d-object-chip")[0]);
        });
        expect(store.getState().generalStates.selected2DObjectId).toBe("t");
        expect(screen.queryByDisplayValue("hello")).toBeNull();
        press(chips("2d-object-chip")[0], "Edit");
        expect(screen.getByDisplayValue("hello")).toBeInTheDocument();
        press(chips("2d-object-chip")[0], "Delete");
        expect(store.getState().overlays.textOverlayList).toHaveLength(0);
        expect(store.getState().generalStates.selected2DObjectId).toBeNull();
        expect(screen.queryByText("Apply")).toBeNull();
    });

    test("+ opens a new object even while another is selected, and Apply adds it", () => {
        const store = renderPanel(<Moorhen2DObjectsPanel />);
        act(() => {
            store.dispatch(text("t", "hello"));
            store.dispatch(setSelected2DObject("t"));
        });
        press(document.body, "New 2D object");
        expect(screen.queryByDisplayValue("hello")).toBeNull();
        click("Apply");
        expect(store.getState().overlays.textOverlayList).toHaveLength(2);
    });
});
