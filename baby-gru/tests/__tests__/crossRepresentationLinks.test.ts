// Links whose two atoms are in different bond representations (issue #639).
//
// 1ZAI: LYS 229 NZ of each chain is bonded to C2 of the 2FP intermediate (covale1-4). With the
// lysine in one representation and the 2FP in another, coot's bonds mesh for each has one end of
// the link and draws neither; crossRepresentationLinks.ts decides when Moorhen draws it instead.

import fs from "fs";
import path from "path";
import {
    groupLinksForCoot,
    linkEndCid,
    planCrossRepresentationLinks,
    readConnections,
} from "../../src/utils/Representation/crossRepresentationLinks";
import type { ConnectionLink, LinkCandidateRepresentation } from "../../src/utils/Representation/crossRepresentationLinks";

// eslint-disable-next-line @typescript-eslint/no-require-imports
const createCootModule = require("../../public/MoorhenAssets/wasm/moorhen");
// eslint-disable-next-line @typescript-eslint/no-require-imports
const { ungzip } = require("node-gzip");

jest.setTimeout(60000);

const DATA = path.join(__dirname, "..", "test_data", "1zai_updated.cif");

let cootModule: any;
let structure: any;
let links: ConnectionLink[];

const atomsFor = (cid: string) => {
    const vec = cootModule.get_atom_info_for_selection(structure, cid, "");
    const atoms = [];
    for (let i = 0; i < vec.size(); i++) atoms.push(vec.get(i));
    vec.delete();
    return atoms;
};

const rep = (uniqueId: string, cid: string, style = "CBs", visible = true): LinkCandidateRepresentation => ({
    uniqueId,
    style,
    visible,
    atoms: atomsFor(cid),
});

beforeAll(async () => {
    cootModule = await createCootModule({ print() {}, printErr() {} });
    structure = cootModule.read_structure_from_string(fs.readFileSync(DATA, "utf8"), "1zai");
    links = readConnections(structure);
});

afterAll(() => {
    structure?.delete?.();
});

describe("reading the connections", () => {
    test("1ZAI has its four lysine-2FP links", () => {
        expect(links).toHaveLength(4);
        expect(links[0]).toEqual({
            name: "covale1",
            end1: { chain: "A", resNo: "229", seqNum: 229, insCode: "", resName: "LYS", atomName: "NZ", altLoc: "" },
            end2: { chain: "A", resNo: "3001", seqNum: 3001, insCode: "", resName: "2FP", atomName: "C2", altLoc: "" },
            // gemmi's connection type, and that both atoms are in the asymmetric unit
            type: "covale",
            asu: "same",
        });
    });

    test("a link end becomes an mmdb atom CID", () => {
        expect(linkEndCid("1", links[0].end1)).toBe("/1/A/229/NZ");
        expect(linkEndCid("1", { ...links[0].end1, insCode: "A", altLoc: "B" })).toBe("/1/A/229.A/NZ:B");
    });
});

describe("which links are drawn, and in whose style", () => {
    test("the issue: lysine and ligand in two representations - one link, in the protein's style", () => {
        // Ligand representation listed first, to show the protein side wins on its merits.
        const planned = planCrossRepresentationLinks(links, [rep("ligand", "/1/A/3001(2FP)", "ligands"), rep("lysine", "//A/229-229*/:*")]);
        expect(planned).toHaveLength(1);
        expect(planned[0].ownerId).toBe("lysine");
        expect(planned[0].link.name).toBe("covale1");
        expect(planned[0].model).toBe("1");
    });

    test("one representation with both ends: coot draws it, so nothing is added", () => {
        const planned = planCrossRepresentationLinks(links, [rep("all", "/*/*/*/*"), rep("ligand", "/1/A/3001", "ligands")]);
        expect(planned).toHaveLength(0);
    });

    test("an end in no visible bond representation: not drawn", () => {
        expect(planCrossRepresentationLinks(links, [rep("lysine", "//A/229", "CBs", false), rep("ligand", "//A/3001", "ligands")])).toHaveLength(0);
        expect(planCrossRepresentationLinks(links, [rep("ribbon", "//A", "CRs"), rep("ligand", "//A/3001", "ligands")])).toHaveLength(0);
        expect(planCrossRepresentationLinks(links, [rep("lysine", "//A/229"), rep("other", "//B/3002")])).toHaveLength(0);
        // A representation whose atoms are worked out at draw time does not count.
        const neighbours = { ...rep("lysine", "//A/229"), restrictToNeighbours: true };
        expect(planCrossRepresentationLinks(links, [neighbours, rep("ligand", "//A/3001")])).toHaveLength(0);
    });

    test("only the links with both ends shown are drawn", () => {
        const planned = planCrossRepresentationLinks(links, [rep("lysines", "//A/229||//B/229||//C/229"), rep("ligands", "//A/3001||//B/3002", "ligands")]);
        expect(planned.map(p => p.link.name).sort()).toEqual(["covale1", "covale2"]);
        expect(new Set(planned.map(p => p.ownerId))).toEqual(new Set(["lysines"]));
    });

    test("every representation holding a link end is a participant, drawn link or not", () => {
        // The whole-molecule representation draws the link itself, so nothing is planned - but
        // if it is restyled to MetaBalls the link has to appear, so it must keep reporting.
        const participants = new Set<string>();
        const planned = planCrossRepresentationLinks(
            links,
            [rep("all", "/*/*/*/*"), rep("ligand", "//A/3001", "ligands"), rep("elsewhere", "//A/1-10")],
            participants
        );
        expect(planned).toHaveLength(0);
        expect(participants).toEqual(new Set(["all", "ligand"]));
    });

    test("neither end polymer: the representation listed first owns it", () => {
        const ligandLink: ConnectionLink = {
            name: "fake",
            end1: { ...links[0].end2, atomName: "C1" },
            end2: { ...links[1].end2 },
        };
        const reps = [rep("second", "//B/3002"), rep("first", "//A/3001")];
        const planned = planCrossRepresentationLinks([ligandLink], reps);
        expect(planned).toHaveLength(1);
        expect(planned[0].ownerId).toBe("second");
    });
});

describe("asking coot for the links", () => {
    test("links sharing a residue go to coot separately", () => {
        const a = { model: "1", link: links[0], ownerId: "x" };
        const b = { model: "1", link: links[1], ownerId: "x" };
        const sameResidue = { model: "1", link: { ...links[0], end2: { ...links[0].end2, atomName: "O1" } }, ownerId: "x" };
        expect(groupLinksForCoot([a, b])).toEqual(["/1/A/229/NZ||/1/A/3001/C2||/1/B/229/NZ||/1/B/3002/C2"]);
        expect(groupLinksForCoot([a, sameResidue])).toEqual(["/1/A/229/NZ||/1/A/3001/C2", "/1/A/229/NZ||/1/A/3001/O1"]);
    });

    test("coot draws the link, and only the link, for the two atoms", async () => {
        const tar = await ungzip(fs.readFileSync(path.join(__dirname, "..", "..", "public", "MoorhenAssets", "data.tar.gz")));
        cootModule.FS.mkdir("crosslinks_data");
        cootModule.FS_createDataFile("crosslinks_data", "data.tar", tar, true, true);
        cootModule.unpackCootDataFile("crosslinks_data/data.tar", false, "", "");
        cootModule.FS_createDataFile(".", "1zai_links.cif", fs.readFileSync(DATA, "utf8"), true, true);
        const mc = new cootModule.molecules_container_js(false);
        const imol = mc.read_pdb("./1zai_links.cif");
        const [cid] = groupLinksForCoot(planCrossRepresentationLinks(links, [rep("lysine", "//A/229"), rep("ligand", "//A/3001")]));
        const mesh = mc.get_bonds_mesh_for_selection_instanced(imol, cid, "COLOUR-BY-CHAIN-AND-DICTIONARY", false, 0.1, 1, false, false, false, false, 1);
        const counts: Record<string, number> = {};
        for (let i = 0; i < mesh.geom.size(); i++) {
            const g = mesh.geom.get(i);
            counts[g.name] = g.instancing_data_A.size() + g.instancing_data_B.size();
        }
        // Two atoms and the dashes between them (five per half), no solid bond. The atoms are
        // dropped by the worker ("instanced_mesh_bonds_only"): each end draws its own.
        expect(counts).toEqual({ atoms: 2, "cylinder-11": 10 });
        mc.delete();
    });
});
