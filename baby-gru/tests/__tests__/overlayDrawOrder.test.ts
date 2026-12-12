/*
 * The 2D objects' draw order: one list, bottom first, with the 3D scene in it. Objects added
 * without saying where - the script API, old sessions - go where their depth (zIndex) and kind
 * used to put them, so that old scenes look the same.
 */
import { configureStore } from "@reduxjs/toolkit";
import overlaysReducer, {
    OVERLAY_SCENE_ID,
    addImageOverlay,
    addLatexOverlay,
    addShapeOverlay,
    addSvgPathOverlay,
    addTextOverlay,
    anyOverlayBehindScene,
    emptyOverlays,
    newCircleOverlay,
    normaliseDrawOrder,
    overlaysInDrawOrder,
    removeShapeOverlay,
    reorderOverlay,
    setOverlayDrawOrder,
    updateOverlay,
} from "../../src/store/overlaysSlice";
import { pickOrder } from "../../src/utils/overlay2DGeometry";
import { moorhensession } from "../../src/protobuf/MoorhenSession";

const makeStore = () => configureStore({ reducer: { overlays: overlaysReducer } });
const text = (uniqueId: string, zIndex?: number) => addTextOverlay({ x: 0, y: 0, text: uniqueId, fontFamily: "serif", fontPixelSize: 10, uniqueId, zIndex });

describe("draw order: placing objects added without one", () => {
    test("by depth, then kind (text, SVG path, image, LaTeX, shape), then the order added", () => {
        const store = makeStore();
        store.dispatch(addShapeOverlay(newCircleOverlay({ uniqueId: "circle" })));
        store.dispatch(text("top", 3));
        store.dispatch(text("plain"));
        store.dispatch(addLatexOverlay({ x: 0, y: 0, text: "x^2", height: 10, width: 10, uniqueId: "latex" }));
        store.dispatch(addImageOverlay({ x: 0, y: 0, width: 1, height: 1, src: "", uniqueId: "image" }));
        store.dispatch(addSvgPathOverlay({ path: "M0 0", uniqueId: "path" }));
        store.dispatch(text("plain2"));
        expect(store.getState().overlays.drawOrder).toEqual([OVERLAY_SCENE_ID, "plain", "plain2", "path", "image", "latex", "circle", "top"]);
    });

    test("removing an object takes it out of the order; emptying leaves the scene alone", () => {
        const store = makeStore();
        store.dispatch(addShapeOverlay(newCircleOverlay({ uniqueId: "a" })));
        store.dispatch(addShapeOverlay(newCircleOverlay({ uniqueId: "b" })));
        store.dispatch(removeShapeOverlay({ uniqueId: "a" }));
        expect(store.getState().overlays.drawOrder).toEqual([OVERLAY_SCENE_ID, "b"]);
        store.dispatch(emptyOverlays());
        expect(store.getState().overlays.drawOrder).toEqual([OVERLAY_SCENE_ID]);
    });

    test("a new depth from a zIndex caller moves the object; other changes do not", () => {
        const store = makeStore();
        store.dispatch(text("a"));
        store.dispatch(text("b"));
        store.dispatch(updateOverlay({ uniqueId: "a", changes: { x: 0.5, zIndex: 0 } }));
        expect(store.getState().overlays.drawOrder).toEqual([OVERLAY_SCENE_ID, "a", "b"]);
        store.dispatch(updateOverlay({ uniqueId: "a", changes: { zIndex: 2 } }));
        expect(store.getState().overlays.drawOrder).toEqual([OVERLAY_SCENE_ID, "b", "a"]);
    });
});

describe("draw order: moving objects", () => {
    const three = () => {
        const store = makeStore();
        ["a", "b", "c"].forEach(id => store.dispatch(addShapeOverlay(newCircleOverlay({ uniqueId: id }))));
        return store;
    };

    test("forward and backward step one place, the scene counting as one", () => {
        const store = three();
        store.dispatch(reorderOverlay({ uniqueId: "a", how: "backward" }));
        expect(store.getState().overlays.drawOrder).toEqual(["a", OVERLAY_SCENE_ID, "b", "c"]);
        expect(anyOverlayBehindScene(store.getState().overlays)).toBe(true);
        store.dispatch(reorderOverlay({ uniqueId: "a", how: "backward" }));
        expect(store.getState().overlays.drawOrder).toEqual(["a", OVERLAY_SCENE_ID, "b", "c"]);
        store.dispatch(reorderOverlay({ uniqueId: "a", how: "forward" }));
        store.dispatch(reorderOverlay({ uniqueId: "a", how: "forward" }));
        expect(store.getState().overlays.drawOrder).toEqual([OVERLAY_SCENE_ID, "b", "a", "c"]);
        expect(anyOverlayBehindScene(store.getState().overlays)).toBe(false);
    });

    test("to the front and to the back go all the way, past the scene", () => {
        const store = three();
        store.dispatch(reorderOverlay({ uniqueId: "c", how: "back" }));
        store.dispatch(reorderOverlay({ uniqueId: "a", how: "front" }));
        expect(store.getState().overlays.drawOrder).toEqual(["c", OVERLAY_SCENE_ID, "b", "a"]);
        const { behind, front } = overlaysInDrawOrder(store.getState().overlays);
        expect(behind.map(o => o.uniqueId)).toEqual(["c"]);
        expect(front.map(o => o.uniqueId)).toEqual(["b", "a"]);
        // A click tries the topmost first: in front of the scene, then behind it.
        expect(pickOrder(store.getState().overlays).map(o => o.uniqueId)).toEqual(["a", "b", "c"]);
    });
});

describe("draw order: a whole order from outside (a session)", () => {
    test("unknown and repeated ids are dropped, the scene put in, missing objects placed", () => {
        const store = makeStore();
        ["a", "b", "c"].forEach(id => store.dispatch(addShapeOverlay(newCircleOverlay({ uniqueId: id }))));
        store.dispatch(setOverlayDrawOrder(["b", "gone", "b", "a"]));
        expect(store.getState().overlays.drawOrder).toEqual([OVERLAY_SCENE_ID, "b", "a", "c"]);
        store.dispatch(setOverlayDrawOrder(["c", OVERLAY_SCENE_ID, "a", "b"]));
        expect(store.getState().overlays.drawOrder).toEqual(["c", OVERLAY_SCENE_ID, "a", "b"]);
    });

    test("lists with no order at all (old callers) come out as they were painted", () => {
        const lists = {
            textOverlayList: [{ type: "Text", x: 0, y: 0, text: "t", fontFamily: "serif", fontPixelSize: 10, uniqueId: "t", zIndex: 1 }],
            svgPathOverlayList: [],
            imageOverlayList: [],
            fracPathOverlayList: [],
            shapeOverlayList: [newCircleOverlay({ uniqueId: "c" })],
        } as never;
        expect(normaliseDrawOrder(undefined, lists)).toEqual([OVERLAY_SCENE_ID, "c", "t"]);
    });

    test("the order survives a protobuf round trip, and an old session has none", () => {
        const drawOrder = ["c", OVERLAY_SCENE_ID, "a"];
        const encode = (overlay2dData: object) =>
            moorhensession.Session.toObject(moorhensession.Session.decode(moorhensession.Session.encode(moorhensession.Session.fromObject({ version: "1", overlay2dData } as never)).finish())) as {
                overlay2dData: { drawOrder?: string[] };
            };
        expect(encode({ drawOrder }).overlay2dData.drawOrder).toEqual(drawOrder);
        expect(encode({}).overlay2dData.drawOrder ?? []).toEqual([]);
    });
});
