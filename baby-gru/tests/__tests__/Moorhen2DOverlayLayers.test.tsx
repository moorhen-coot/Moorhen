/*
 * The 2D objects' canvases: one under the 3D view for objects behind the scene, one over it for
 * the rest, each drawn in the draw order; and each cleared properly when objects leave it.
 */
import { useEffect } from "react";
import { act, render } from "@testing-library/react";
import { Provider } from "react-redux";
import "./testUtils";
import { createMoorhenStore } from "@/store/MoorhenReduxStore";
import { setGlViewportHeight, setGlViewportWidth } from "@/store/sceneSettingsSlice";
import {
    OVERLAY_SCENE_ID,
    addShapeOverlay,
    addTextOverlay,
    newCircleOverlay,
    newPolygonOverlay,
    removeShapeOverlay,
    reorderOverlay,
} from "@/store/overlaysSlice";
import { Moorhen2DOverlay } from "@/components/webMG/Moorhen2DOverlay";

/** What was drawn on each canvas: text drawn, shapes filled, clears and background fills. */
const drawn = new Map<HTMLCanvasElement, string[]>();

const recordingContext = (canvas: HTMLCanvasElement) =>
    new Proxy(
        { canvas },
        {
            get(target, key) {
                if (key === "canvas") return canvas;
                if (key === "fillText" || key === "strokeText") return (text: string) => drawn.get(canvas)?.push("text:" + text);
                if (key === "ellipse") return () => drawn.get(canvas)?.push("circle");
                if (key === "closePath") return () => drawn.get(canvas)?.push("polygon");
                if (key === "fillRect") return () => drawn.get(canvas)?.push("background");
                if (key === "clearRect") return (x: number, y: number, w: number, h: number) => drawn.get(canvas)?.push(`clear:${x},${y},${w},${h}`);
                if (key === "measureText") return () => ({ width: 10, actualBoundingBoxLeft: 0, actualBoundingBoxRight: 10, actualBoundingBoxAscent: 8, actualBoundingBoxDescent: 2 });
                if (key in target) return (target as Record<string | symbol, unknown>)[key];
                return () => undefined;
            },
            set(target, key, value) {
                (target as Record<string | symbol, unknown>)[key] = value;
                return true;
            },
        }
    );

beforeAll(() => {
    HTMLCanvasElement.prototype.getContext = function (this: HTMLCanvasElement) {
        if (!drawn.has(this)) drawn.set(this, []);
        return recordingContext(this);
    } as never;
});

const setup = () => {
    const store = createMoorhenStore();
    store.dispatch(setGlViewportWidth(400));
    store.dispatch(setGlViewportHeight(300));
    return store;
};

const canvases = (container: HTMLElement) => {
    const behind = container.querySelector("[data-testid='overlay-2d-behind']") as HTMLCanvasElement;
    const front = container.querySelector("[data-testid='overlay-2d-front']") as HTMLCanvasElement;
    return { behind, front, drawnBehind: drawn.get(behind) ?? [], drawnFront: drawn.get(front) ?? [] };
};
const forget = () => drawn.forEach(list => list.splice(0));
/** What was drawn, without the clears: the order objects were painted in. */
const painted = (list: string[]) => list.filter(item => !item.startsWith("clear:"));
/** The first frame's objects, of `n`: a change can be drawn more than once as it settles. */
const firstFrame = (list: string[], n: number) => painted(list).slice(0, n);

const overlay = (store: ReturnType<typeof setup>) =>
    render(
        <Provider store={store}>
            <Moorhen2DOverlay urlPrefix="" drawQuat={[0, 0, 0, -1]} />
        </Provider>
    );

describe("2D canvases", () => {
    test("two canvases: the behind one under the 3D view, the front one over it", async () => {
        const store = setup();
        const { container } = overlay(store);
        await act(async () => {});
        const { behind, front } = canvases(container);
        expect(Number(behind.style.zIndex)).toBe(-1);
        expect(Number(front.style.zIndex)).toBeGreaterThan(0);
        expect(container.querySelectorAll("canvas")).toHaveLength(2);
    });

    test("objects are painted in the draw order, whatever their kind", async () => {
        const store = setup();
        store.dispatch(addShapeOverlay(newCircleOverlay({ uniqueId: "c" })));
        store.dispatch(addTextOverlay({ x: 0.5, y: 0.5, text: "label", fontFamily: "serif", fontPixelSize: 20, uniqueId: "t" }));
        // By kind, text went under shapes. Brought to the front, it is over the circle.
        expect(store.getState().overlays.drawOrder).toEqual([OVERLAY_SCENE_ID, "t", "c"]);
        const { container } = overlay(store);
        await act(async () => {});
        expect(firstFrame(canvases(container).drawnFront, 2)).toEqual(["text:label", "circle"]);

        forget();
        await act(async () => {
            store.dispatch(reorderOverlay({ uniqueId: "t", how: "front" }));
        });
        expect(firstFrame(canvases(container).drawnFront, 2)).toEqual(["circle", "text:label"]);
    });

    test("an object sent behind the scene is drawn under it, over the background colour", async () => {
        const store = setup();
        store.dispatch(addShapeOverlay(newCircleOverlay({ uniqueId: "c" })));
        store.dispatch(addShapeOverlay(newPolygonOverlay({ uniqueId: "p" })));
        const { container } = overlay(store);
        await act(async () => {});
        expect(canvases(container).drawnBehind).not.toContain("circle");

        forget();
        await act(async () => {
            store.dispatch(reorderOverlay({ uniqueId: "c", how: "back" }));
        });
        expect(firstFrame(canvases(container).drawnBehind, 2)).toEqual(["background", "circle"]);
        expect(painted(canvases(container).drawnFront)).not.toContain("circle");
        expect(painted(canvases(container).drawnFront)).toContain("polygon");

        // Back in front, the behind canvas is cleared once, and then left alone.
        forget();
        await act(async () => {
            store.dispatch(reorderOverlay({ uniqueId: "c", how: "front" }));
        });
        expect(canvases(container).drawnBehind).toEqual(["clear:0,0,400,300"]);
        forget();
        await act(async () => {
            store.dispatch(removeShapeOverlay({ uniqueId: "p" }));
        });
        expect(canvases(container).drawnBehind).toEqual([]);
    });

    test("the 3D view is asked to redraw when something goes behind it, or the last comes out", async () => {
        const store = setup();
        store.dispatch(addShapeOverlay(newCircleOverlay({ uniqueId: "c" })));
        overlay(store);
        await act(async () => {});
        const requests = () => store.getState().glRef.requestDrawScene.count;
        const before = requests();
        await act(async () => {
            store.dispatch(reorderOverlay({ uniqueId: "c", how: "back" }));
        });
        expect(requests()).toBeGreaterThan(before);
        const behind = requests();
        await act(async () => {
            store.dispatch(reorderOverlay({ uniqueId: "c", how: "front" }));
        });
        expect(requests()).toBeGreaterThan(behind);
    });
});

describe("2D canvases are cleared when an object leaves them", () => {
    test("an object deleted from the front canvas, with the crosshairs on, is wiped from it", async () => {
        // The crosshairs are on by default, and with only chrome on the front canvas it is cleared
        // just where the chrome is. The frame an object left it on was cleared that way too, and
        // the object stayed on screen until a resize.
        const store = setup();
        expect(store.getState().sceneSettings.drawCrosshairs).toBe(true);
        store.dispatch(addShapeOverlay(newCircleOverlay({ uniqueId: "c" })));
        const { container } = overlay(store);
        await act(async () => {});
        expect(canvases(container).drawnFront).toContain("circle");

        forget();
        await act(async () => {
            store.dispatch(removeShapeOverlay({ uniqueId: "c" }));
        });
        expect(canvases(container).drawnFront).toContain("clear:0,0,400,300");

        // After that, only where the chrome is.
        forget();
        await act(async () => {
            // Something the overlay redraws for (the background colour), with nothing on it.
            store.dispatch({ type: "sceneSettings/setBackgroundColor", payload: [0.5, 0.5, 0.5, 1] });
        });
        const clears = canvases(container).drawnFront.filter(item => item.startsWith("clear:"));
        expect(clears.length).toBeGreaterThan(0);
        expect(clears).not.toContain("clear:0,0,400,300");
    });

    test("an object moved behind the scene is wiped from the front canvas", async () => {
        const store = setup();
        store.dispatch(addShapeOverlay(newCircleOverlay({ uniqueId: "c" })));
        const { container } = overlay(store);
        await act(async () => {});
        forget();
        await act(async () => {
            store.dispatch(reorderOverlay({ uniqueId: "c", how: "back" }));
        });
        expect(canvases(container).drawnFront).toContain("clear:0,0,400,300");
        expect(canvases(container).drawnFront).not.toContain("circle");
    });

    test("an object added between a render and its drawing is still drawn", async () => {
        // A dispatch can land after the overlay has rendered and before its effect draws: React
        // runs a pending effect before the next render. The canvases used to be judged from the
        // render's lists and drawn from the store, and so disagreed.
        const store = setup();
        const AddInEffect = ({ add }: { add: boolean }) => {
            useEffect(() => {
                if (add) store.dispatch(addShapeOverlay(newCircleOverlay({ uniqueId: "late" })));
            }, [add]);
            return null;
        };
        const tree = (add: boolean, quat: number[]) => (
            <Provider store={store}>
                <AddInEffect add={add} />
                <Moorhen2DOverlay urlPrefix="" drawQuat={quat} />
            </Provider>
        );
        // Crosshairs off, so that the front canvas is empty and left alone until the circle comes.
        store.dispatch({ type: "sceneSettings/setDrawCrosshairs", payload: false });
        const { container, rerender } = render(tree(false, [0, 0, 0, -1]));
        await act(async () => {});
        forget();
        rerender(tree(true, [0, 0, 0.1, -1]));
        await act(async () => {});
        expect(canvases(container).drawnFront).toContain("circle");
    });
});
