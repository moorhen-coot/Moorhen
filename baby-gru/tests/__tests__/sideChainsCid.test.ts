import { parseSideChainsCid, residuesOfRuns, sideChainsCid } from "../../src/components/radial-menu/actions/sideChains";

describe("the radial menu's side-chains CID", () => {
    test("residues become runs per chain, in order, each once", () => {
        const cid = sideChainsCid([
            { chain: "A", resNo: 36 },
            { chain: "B", resNo: 2 },
            { chain: "A", resNo: 34 },
            { chain: "A", resNo: 35 },
            { chain: "A", resNo: 40 },
            { chain: "A", resNo: 35 },
        ]);
        expect(cid).toBe("//A/34-36/!O,C,N,H:*||//A/40/!O,C,N,H:*||//B/2/!O,C,N,H:*");
    });

    test("negative residue numbers run on through zero", () => {
        expect(sideChainsCid([-1, 0, 1].map(resNo => ({ chain: "A", resNo })))).toBe("//A/-1-1/!O,C,N,H:*");
    });

    test("reads back what it writes", () => {
        const residues = [
            { chain: "A", resNo: 34 },
            { chain: "A", resNo: 35 },
            { chain: "A", resNo: 40 },
            { chain: "B", resNo: -2 },
        ];
        const parsed = parseSideChainsCid(sideChainsCid(residues));
        expect(parsed.others).toEqual([]);
        expect(parsed.residues).toEqual(residues);
    });

    test("keeps a piece written another way (edited by hand) apart", () => {
        const parsed = parseSideChainsCid("//A/34/!O,C,N,H:*||//A/50/*");
        expect(parsed.residues).toEqual([{ chain: "A", resNo: 34 }]);
        expect(parsed.others).toEqual(["//A/50/*"]);
    });

    test("runs to residues, whichever way round", () => {
        expect(residuesOfRuns([{ chain: "A", from: 3, to: 1 }])).toEqual([1, 2, 3].map(resNo => ({ chain: "A", resNo })));
    });
});
