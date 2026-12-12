/*
 * The 3D and 2D object panels' coordinate sections: separate number boxes that edit the object,
 * and the 3D panel's "Current origin", which moves an object to the centre of the view.
 */
import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { Provider } from "react-redux";
import { MoorhenInstanceProvider } from "@/InstanceManager";
import { MoorhenMenuSystem } from "@/components/menu-system/MenuSystem";
import { Moorhen2DCanvasObjects } from "@/components/modal/Moorhen2DCanvasObjectsModal";
import { Moorhen3DObjects } from "@/components/modal/Moorhen3DObjectsModal";
import { createMoorhenStore } from "@/store/MoorhenReduxStore";
import { setSelected2DObject } from "@/store/generalStatesSlice";
import {
    OVERLAY_SCENE_ID,
    addShapeOverlay,
    addSvgPathOverlay,
    addTextOverlay,
    newCircleOverlay,
    regularPolygonPoints,
    updateOverlay,
} from "@/store/overlaysSlice";
import { setOrigin } from "@/store/sceneSettingsSlice";
import { addObject, updateObject } from "@/store/threeDObjectsSlice";
import { newArcObject } from "@/utils/threeDObjectFactories";
import "./testUtils";

// jsdom has no 2D canvas; the orientation widget only needs calls to succeed.
HTMLCanvasElement.prototype.getContext = (() => new Proxy({}, { get: () => () => undefined })) as never;
// Nor OffscreenCanvas, which the colour pickers use to read a colour name; a plain object stands in.
(globalThis as { OffscreenCanvas?: unknown }).OffscreenCanvas ??= class {
    getContext() {
        return { fillStyle: "#000000" };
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

/** The number box for `label` ("x:", "y:" or "z:", in that order) in the section titled `title`. */
const box = (title: string, label: string): HTMLInputElement => {
    const section = screen.getByText(title).parentElement as HTMLElement;
    const inputs = [...section.querySelectorAll("input")];
    expect(inputs.length).toBeGreaterThanOrEqual(2);
    return inputs[["x:", "y:", "z:"].indexOf(label)];
};

const click = (text: string) =>
    act(() => {
        fireEvent.click(screen.getByText(text));
    });

describe("3D objects panel", () => {
    test("the size boxes have +/- buttons that step the object", () => {
        const store = renderPanel(<Moorhen3DObjects />);
        const radius = screen.getByLabelText("Radius") as HTMLInputElement;
        const before = Number(radius.value);
        const [plus] = Array.from(radius.parentElement.querySelectorAll("button"));
        act(() => {
            fireEvent.mouseDown(plus);
            fireEvent.mouseUp(plus);
        });
        click("Apply");
        expect((store.getState().threeDObjects.objects[0] as { radius: number }).radius).toBeCloseTo(before + 0.1);
    });

    test("a new object follows the centre of the view until it is placed by hand", async () => {
        const store = renderPanel(<Moorhen3DObjects />);
        act(() => {
            store.dispatch(setOrigin([-1, -2, -3]));
        });
        click("Apply");
        expect(store.getState().threeDObjects.objects[0].origin).toEqual([1, 2, 3]);
    });

    test("an object can be given a label, and lose it again", async () => {
        const store = renderPanel(<Moorhen3DObjects />);
        act(() => {
            fireEvent.change(screen.getByPlaceholderText("None"), { target: { value: "Pocket" } });
        });
        click("Apply");
        expect(store.getState().threeDObjects.objects[0].label).toBe("Pocket");
        act(() => {
            fireEvent.change(screen.getByPlaceholderText("None"), { target: { value: "" } });
        });
        click("Apply");
        expect(store.getState().threeDObjects.objects[0].label).toBeUndefined();
    });

    test("an object with its geometry locked offers only its label and colour", () => {
        const store = createMoorhenStore();
        store.dispatch(addObject({ ...newArcObject(), uniqueId: "k", label: "90.0°", geometryLocked: true }));
        render(
            <Provider store={store}>
                <MoorhenInstanceProvider menuSystem={new MoorhenMenuSystem()}>
                    <Moorhen3DObjects editId="k" />
                </MoorhenInstanceProvider>
            </Provider>
        );
        expect(screen.getByDisplayValue("90.0°")).toBeVisible();
        expect(screen.getByLabelText("Major radius")).not.toBeVisible();
        expect(screen.getByDisplayValue("Arc")).not.toBeVisible();
    });

    test("following the view centre is a toggle: on to start, off by hand or by placing, on again snaps back", async () => {
        const store = renderPanel(<Moorhen3DObjects />);
        const follow = () => screen.getByLabelText("Follow the view centre") as HTMLInputElement;
        expect(follow().checked).toBe(true);
        act(() => {
            fireEvent.click(follow());
        });
        act(() => {
            store.dispatch(setOrigin([-1, -2, -3]));
        });
        expect(follow().checked).toBe(false);
        // Off: the view moved without it.
        expect(Number(box("Position", "x:").value)).toBe(0);
        act(() => {
            fireEvent.click(follow());
        });
        expect(Number(box("Position", "x:").value)).toBe(1);
        act(() => {
            fireEvent.change(box("Position", "y:"), { target: { value: "4.5" } });
        });
        expect(follow().checked).toBe(false);
        click("Apply");
        expect(store.getState().threeDObjects.objects[0].origin).toEqual([1, 4.5, 3]);
        // Applied: no longer new, so no toggle.
        expect(screen.queryByLabelText("Follow the view centre")).toBeNull();
    });

    test("a new object's draft can show handles, and a drag on it is taken in and stops it following the view", async () => {
        const store = renderPanel(<Moorhen3DObjects />);
        const handles = await screen.findByLabelText("Show object handles");
        const draft = () => store.getState().threeDObjects.objects[0];
        act(() => {
            fireEvent.click(handles);
        });
        expect(store.getState().generalStates.selectedThreeDObjectId).toBe(draft().uniqueId);
        // A handle drag: the store's draft moves.
        act(() => {
            store.dispatch(updateObject({ ...draft(), origin: [5, 6, 7] }));
        });
        expect(Number(box("Position", "x:").value)).toBe(5);
        expect((screen.getByLabelText("Follow the view centre") as HTMLInputElement).checked).toBe(false);
        click("Apply");
        const kept = store.getState().threeDObjects.objects;
        expect(kept).toHaveLength(1);
        expect(kept[0].origin).toEqual([5, 6, 7]);
        expect(kept[0].tags?.source).toBeUndefined();
    });

    test("a cylinder is turned and sized like the other shapes: an orientation, and a Length that moves its end", async () => {
        const store = renderPanel(<Moorhen3DObjects />);
        act(() => {
            fireEvent.change(screen.getByLabelText("Type"), { target: { value: "cylinder" } });
        });
        expect(screen.getByText("Orientation")).toBeInTheDocument();
        const length = screen.getByLabelText("Length") as HTMLInputElement;
        act(() => {
            fireEvent.change(length, { target: { value: "3" } });
        });
        click("Apply");
        const cylinder = store.getState().threeDObjects.objects[0];
        if (cylinder.type !== "cylinder") throw new Error("not a cylinder");
        expect(Math.hypot(...cylinder.end.map((c, i) => c - cylinder.origin[i]))).toBeCloseTo(3);
    });

    test("a new object placed by hand stays put when the view moves", async () => {
        const store = renderPanel(<Moorhen3DObjects />);
        act(() => {
            fireEvent.change(box("Position", "y:"), { target: { value: "4.5" } });
        });
        act(() => {
            store.dispatch(setOrigin([-1, -2, -3]));
        });
        click("Apply");
        expect(store.getState().threeDObjects.objects[0].origin).toEqual([0, 4.5, 0]);
    });

    test("position boxes edit the new object, and Current origin moves it to the view centre", async () => {
        const store = renderPanel(<Moorhen3DObjects />);
        act(() => {
            fireEvent.change(box("Position", "y:"), { target: { value: "4.5" } });
        });
        click("Apply");
        expect(store.getState().threeDObjects.objects[0].origin).toEqual([0, 4.5, 0]);

        // The scene origin is the negated centre of the view.
        act(() => {
            store.dispatch(setOrigin([-10, -20, -30]));
        });
        click("Current origin");
        // An existing object reaches the store on the next animation frame (the panel's live sync).
        await waitFor(() => expect(store.getState().threeDObjects.objects[0].origin).toEqual([10, 20, 30]));
    });
});

describe("2D objects panel", () => {
    test("text is placed from the x and y boxes", () => {
        const store = renderPanel(<Moorhen2DCanvasObjects />);
        act(() => {
            fireEvent.change(box("Position (fraction of the view)", "x:"), { target: { value: "0.25" } });
        });
        click("Apply");
        const text = store.getState().overlays.textOverlayList[0];
        expect(text.x).toBeCloseTo(0.25);
        expect(text.y).toBeCloseTo(0.9);
        // Text is filled unless asked otherwise.
        expect(text.drawStyle).toBe("fill");
    });
});

describe("2D objects panel: shapes", () => {
    const chooseType = (value: string) => {
        const select = screen.getByDisplayValue("Text") as HTMLSelectElement;
        act(() => {
            fireEvent.change(select, { target: { value } });
        });
    };

    test("a new polygon is a filled square in the middle of the view, and selected", () => {
        const store = renderPanel(<Moorhen2DCanvasObjects />);
        chooseType("polygon");
        click("Apply");
        const [polygon] = store.getState().overlays.shapeOverlayList;
        expect(polygon).toMatchObject({ type: "Polygon", sides: 4, x: 0.5, y: 0.5, drawStyle: "fill" });
        expect(polygon.type === "Polygon" && polygon.points).toHaveLength(8);
        expect(store.getState().generalStates.selected2DObjectId).toBe(polygon.uniqueId);
    });

    test("changing the sides makes a regular polygon of that many", () => {
        const store = renderPanel(<Moorhen2DCanvasObjects />);
        chooseType("polygon");
        const sidesInput = screen.getByLabelText("Sides") as HTMLInputElement;
        expect(sidesInput.value).toBe("4");
        act(() => {
            fireEvent.change(sidesInput, { target: { value: "6" } });
        });
        click("Apply");
        const [polygon] = store.getState().overlays.shapeOverlayList;
        expect(polygon).toMatchObject({ type: "Polygon", sides: 6 });
        expect(polygon.type === "Polygon" && polygon.points).toHaveLength(12);
    });

    test("after Delete, Apply makes a new regular polygon, not the deleted one again", () => {
        const store = renderPanel(<Moorhen2DCanvasObjects />);
        chooseType("polygon");
        click("Apply");
        const [first] = store.getState().overlays.shapeOverlayList;
        // Reshaped, turned and moved by the handles.
        act(() => {
            store.dispatch(
                updateOverlay({
                    uniqueId: first.uniqueId,
                    changes: { points: [-40, -40, 60, -40, 90, 70, -40, 40], rotation: 30, x: 0.2, y: 0.3 },
                })
            );
        });
        click("Delete");
        expect(store.getState().overlays.shapeOverlayList).toHaveLength(0);
        expect(store.getState().generalStates.selected2DObjectId).toBeNull();
        click("Apply");
        const [second] = store.getState().overlays.shapeOverlayList;
        expect(second.uniqueId).not.toBe(first.uniqueId);
        expect(second).toMatchObject({ type: "Polygon", sides: 4, x: 0.5, y: 0.5, rotation: 0 });
        expect(second.type === "Polygon" && second.points).toEqual(regularPolygonPoints(4, 40));
    });

    test("a new line has an arrow at its end, and one can be added at its start", () => {
        const store = renderPanel(<Moorhen2DCanvasObjects />);
        chooseType("line");
        const startArrow = screen.getByText("Arrow at start").nextElementSibling.querySelector("input") as HTMLInputElement;
        act(() => {
            fireEvent.click(startArrow);
        });
        click("Apply");
        expect(store.getState().overlays.shapeOverlayList[0]).toMatchObject({ type: "Line", arrowStart: true, arrowEnd: true });
    });
});

describe("2D objects panel: order", () => {
    const texts = (store: ReturnType<typeof renderPanel>) => store.getState().overlays.textOverlayList;
    const order = (store: ReturnType<typeof renderPanel>) => store.getState().overlays.drawOrder;
    const position = () => screen.getByTestId("overlay-order-position").textContent;

    test("a new object goes in front of everything, even of kinds once drawn over it", () => {
        const store = renderPanel(<Moorhen2DCanvasObjects />);
        act(() => {
            store.dispatch(addShapeOverlay(newCircleOverlay({ uniqueId: "c" })));
        });
        expect(position()).toBe("A new object goes in front of everything.");
        click("Apply");
        // Text used to go under shapes at the same depth, whatever the order they were made in.
        expect(order(store)).toEqual([OVERLAY_SCENE_ID, "c", texts(store)[0].uniqueId]);
        expect(position()).toBe("In front of the 3D scene: 1 of 2 from the top.");
    });

    test("an object is sent backward behind the scene, and brought to the front again", () => {
        const store = renderPanel(<Moorhen2DCanvasObjects />);
        act(() => {
            store.dispatch(addShapeOverlay(newCircleOverlay({ uniqueId: "c" })));
        });
        click("Apply");
        const id = texts(store)[0].uniqueId;
        expect(screen.getByText("Bring to front").closest("button")).toBeDisabled();
        click("Send backward");
        expect(order(store)).toEqual([OVERLAY_SCENE_ID, id, "c"]);
        click("Send backward");
        expect(order(store)).toEqual([id, OVERLAY_SCENE_ID, "c"]);
        expect(position()).toBe("Behind the 3D scene: 1 of 1 back from it.");
        expect(screen.getByText("Send to back").closest("button")).toBeDisabled();
        click("Bring to front");
        expect(order(store)).toEqual([OVERLAY_SCENE_ID, "c", id]);
    });

    test("Apply keeps an object behind the scene where it is", () => {
        const store = renderPanel(<Moorhen2DCanvasObjects />);
        click("Apply");
        const id = texts(store)[0].uniqueId;
        click("Send to back");
        act(() => {
            fireEvent.change(box("Position (fraction of the view)", "x:"), { target: { value: "0.3" } });
        });
        click("Apply");
        expect(order(store)).toEqual([id, OVERLAY_SCENE_ID]);
        expect(texts(store)[0].x).toBeCloseTo(0.3);
    });
});

describe("2D objects panel: Apply changes an object in place", () => {
    test("a moved SVG path keeps its move when something else about it is changed", () => {
        const store = renderPanel(<Moorhen2DCanvasObjects />);
        act(() => {
            store.dispatch(addSvgPathOverlay({ path: "M 10 10 L 50 50", drawStyle: "stroke", strokeStyle: "#000000ff", uniqueId: "svg" }));
            // As the handles move it.
            store.dispatch(updateOverlay({ uniqueId: "svg", changes: { offset: [30, 20] } }));
            store.dispatch(setSelected2DObject("svg"));
        });
        act(() => {
            fireEvent.change(screen.getByDisplayValue("Outline"), { target: { value: "fill" } });
        });
        click("Apply");
        expect(store.getState().overlays.svgPathOverlayList).toEqual([
            expect.objectContaining({ uniqueId: "svg", drawStyle: "fill", offset: [30, 20] }),
        ]);
    });

    test("applying the lower of two objects leaves it lower, and keeps its turn", () => {
        const store = renderPanel(<Moorhen2DCanvasObjects />);
        act(() => {
            store.dispatch(
                addTextOverlay({ x: 0.5, y: 0.5, text: "lower", fontFamily: "serif", fontPixelSize: 20, uniqueId: "lower", rotation: 30 })
            );
            store.dispatch(addTextOverlay({ x: 0.5, y: 0.5, text: "upper", fontFamily: "serif", fontPixelSize: 20, uniqueId: "upper" }));
            store.dispatch(setSelected2DObject("lower"));
        });
        act(() => {
            fireEvent.change(screen.getByDisplayValue("lower"), { target: { value: "still lower" } });
        });
        click("Apply");
        const texts = store.getState().overlays.textOverlayList;
        expect(texts.map(t => t.text)).toEqual(["still lower", "upper"]);
        expect(texts[0].rotation).toBe(30);
    });
});
