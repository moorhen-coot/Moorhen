/**
 * The maps' families and the maps the wheel changes, in a saved session: written with each map
 * and read back, so that a session comes back with its maps linked as they were.
 */
import { describe, expect, it } from "@jest/globals";
import * as path from "path";
import * as protobuf from "protobufjs";
import { mapLinksFromSession, mapLinksToSession } from "../../src/utils/sessionMapLinks";

const PROTO = path.resolve(__dirname, "../../src/protobuf/MoorhenSession.proto");
const schema = protobuf.loadSync(PROTO);
const MapDataSession = schema.lookupType("MapDataSession");

type Saved = { uniqueId: string; parentUniqueId?: string; scroll?: boolean };
const throughTheFile = (map: Saved): Saved =>
    MapDataSession.toObject(MapDataSession.decode(MapDataSession.encode(MapDataSession.create(map)).finish())) as Saved;

describe("map links in a session", () => {
    const links = { parents: { diff: "map", anom: "map" }, scrollMapUids: ["map", "diff"] };

    it("are declared, so saving them is not a no-op", () => {
        expect(Object.keys(MapDataSession.fields)).toEqual(expect.arrayContaining(["parentUniqueId", "scroll"]));
    });

    it("are saved with each map", () => {
        expect(mapLinksToSession("map", links)).toEqual({ parentUniqueId: undefined, scroll: true });
        expect(mapLinksToSession("diff", links)).toEqual({ parentUniqueId: "map", scroll: true });
        expect(mapLinksToSession("anom", links)).toEqual({ parentUniqueId: "map", scroll: false });
        // A store with no mapLinks slice (an older host): nothing to save, and no crash
        expect(mapLinksToSession("map", undefined)).toEqual({ parentUniqueId: undefined, scroll: false });
    });

    it("come back as they were, through the file", () => {
        const saved = ["map", "diff", "anom", "other"].map(uniqueId => throughTheFile({ uniqueId, ...mapLinksToSession(uniqueId, links) }));
        const restored = mapLinksFromSession(saved, ["map", "diff", "anom", "other"]);
        expect(restored.links).toEqual([
            { childUid: "diff", parentUid: "map" },
            { childUid: "anom", parentUid: "map" },
        ]);
        expect(restored.scrollMapUids).toEqual(["map", "diff"]);
    });

    it("a session with no map scrolling says so: it is not taken for an older one", () => {
        const saved = ["map", "diff"].map(uniqueId =>
            throughTheFile({ uniqueId, ...mapLinksToSession(uniqueId, { parents: {}, scrollMapUids: [] }) })
        );
        expect(mapLinksFromSession(saved, ["map", "diff"])).toEqual({ links: [], scrollMapUids: [] });
    });

    it("an older session has neither: no links, and the active map decides the wheel", () => {
        const saved = ["map", "diff"].map(uniqueId => throughTheFile({ uniqueId }));
        expect(mapLinksFromSession(saved, ["map", "diff"])).toEqual({ links: [], scrollMapUids: null });
    });

    it("a map that did not load is not linked to, and does not scroll", () => {
        const saved: Saved[] = [
            { uniqueId: "map", scroll: true },
            { uniqueId: "diff", parentUniqueId: "map", scroll: true },
        ];
        expect(mapLinksFromSession(saved, ["diff"])).toEqual({ links: [], scrollMapUids: ["diff"] });
        expect(mapLinksFromSession(saved, ["map"])).toEqual({ links: [], scrollMapUids: ["map"] });
    });

    it("a map is not its own parent", () => {
        expect(mapLinksFromSession([{ uniqueId: "map", parentUniqueId: "map" }], ["map"]).links).toEqual([]);
    });
});
