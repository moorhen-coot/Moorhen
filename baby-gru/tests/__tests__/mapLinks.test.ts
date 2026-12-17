import { setActiveMap, setRefinementMap } from "../../src/store/generalStatesSlice";
import reducer, { familyOf, linkMap, setMapScroll, unlinkMap } from "../../src/store/mapLinksSlice";
import { addMapList, removeMap } from "../../src/store/mapsSlice";
import type { MoorhenMap } from "../../src/utils/MoorhenMap";

const map = (uniqueId: string, isDifference = false) => ({ uniqueId, isDifference, molNo: uniqueId.length }) as unknown as MoorhenMap;

const empty = reducer(undefined, { type: "@@init" });

describe("map links", () => {
    test("maps that arrive together are linked, the first that is not a difference map being the parent", () => {
        const state = reducer(empty, addMapList([map("fofc", true), map("2fofc"), map("anom", true)]));
        expect(state.parents).toEqual({ fofc: "2fofc", anom: "2fofc" });
        expect(familyOf(state.parents, "anom")).toEqual(["2fofc", "fofc", "anom"]);
        expect(familyOf(state.parents, "2fofc")).toEqual(["2fofc", "fofc", "anom"]);
    });

    test("difference maps alone are not linked", () => {
        expect(reducer(empty, addMapList([map("a", true), map("b", true)])).parents).toEqual({});
    });

    test("a map on its own is its own family", () => {
        expect(familyOf({}, "alone")).toEqual(["alone"]);
    });

    test("links are one level deep: a child's children go to its new parent", () => {
        let state = reducer(empty, linkMap({ childUid: "b", parentUid: "a" }));
        state = reducer(state, linkMap({ childUid: "c", parentUid: "b" }));
        expect(state.parents).toEqual({ b: "a", c: "a" });
        state = reducer(state, linkMap({ childUid: "a", parentUid: "x" }));
        expect(state.parents).toEqual({ a: "x", b: "x", c: "x" });
    });

    test("a map is not linked to itself, nor a parent to its own child", () => {
        let state = reducer(empty, linkMap({ childUid: "a", parentUid: "a" }));
        expect(state.parents).toEqual({});
        state = reducer(state, linkMap({ childUid: "b", parentUid: "a" }));
        state = reducer(state, linkMap({ childUid: "a", parentUid: "b" }));
        expect(state.parents).toEqual({ b: "a" });
    });

    test("unlinking a child frees it; unlinking a parent frees its children", () => {
        const linked = reducer(empty, addMapList([map("p"), map("c1", true), map("c2", true)]));
        expect(reducer(linked, unlinkMap("c1")).parents).toEqual({ c2: "p" });
        expect(reducer(linked, unlinkMap("p")).parents).toEqual({});
    });

    test("a map removed takes its links with it", () => {
        const linked = reducer(empty, addMapList([map("p"), map("c1", true), map("c2", true)]));
        expect(reducer(linked, removeMap(map("c1"))).parents).toEqual({ c2: "p" });
        expect(reducer(linked, removeMap(map("p"))).parents).toEqual({});
    });
});

describe("the maps the wheel changes", () => {
    const linked = reducer(empty, addMapList([map("p"), map("d", true)]));

    test("the active map scrolls, with its children", () => {
        expect(reducer(linked, setActiveMap(map("p"))).scrollMapUids).toEqual(["p", "d"]);
        expect(reducer(linked, setActiveMap(map("d", true))).scrollMapUids).toEqual(["d"]);
        expect(reducer(reducer(linked, setActiveMap(map("p"))), setActiveMap(null)).scrollMapUids).toEqual([]);
    });

    test("the map refined against can change without the wheel moving", () => {
        const scrolling = reducer(linked, setActiveMap(map("p")));
        expect(reducer(scrolling, setRefinementMap(map("other"))).scrollMapUids).toEqual(["p", "d"]);
    });

    test("a parent takes its children on and off; a child is set alone", () => {
        let state = reducer(linked, setMapScroll({ mapUid: "p", scroll: true }));
        expect(state.scrollMapUids).toEqual(["p", "d"]);
        state = reducer(state, setMapScroll({ mapUid: "d", scroll: false }));
        expect(state.scrollMapUids).toEqual(["p"]);
        state = reducer(state, setMapScroll({ mapUid: "d", scroll: true }));
        expect(state.scrollMapUids).toEqual(["p", "d"]);
        state = reducer(state, setMapScroll({ mapUid: "p", scroll: false }));
        expect(state.scrollMapUids).toEqual([]);
    });

    test("a map linked to one that scrolls scrolls too; one removed stops", () => {
        let state = reducer(empty, setMapScroll({ mapUid: "p", scroll: true }));
        state = reducer(state, linkMap({ childUid: "d", parentUid: "p" }));
        expect(state.scrollMapUids).toEqual(["p", "d"]);
        expect(reducer(state, removeMap(map("d", true))).scrollMapUids).toEqual(["p"]);
    });
});
