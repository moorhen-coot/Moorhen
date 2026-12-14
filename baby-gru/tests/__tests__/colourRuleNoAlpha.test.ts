/**
 * A colour rule is a colour only (MoorhenColourRule.ts, withoutAlpha): how see-through a
 * representation is, is its own opacity. Rules used to carry an alpha, so a `#rrggbbaa` can still
 * arrive from an old session or scene, or from a host: it is read as its `#rrggbb`.
 */
import { describe, expect, it } from "@jest/globals";
import { ColourRule, multiColourDataWithoutAlpha, withoutAlpha } from "../../src/utils/MoorhenColourRule";

describe("a colour without its alpha", () => {
    it("drops the alpha of an eight-digit hex colour, with or without the hash", () => {
        expect(withoutAlpha("#ff000080")).toBe("#ff0000");
        expect(withoutAlpha("FF000080")).toBe("FF0000");
    });

    it("leaves anything else as it is", () => {
        for (const colour of ["#ff0000", "ff0000", "", "red", "rgb(255, 0, 0)"]) expect(withoutAlpha(colour)).toBe(colour);
        expect(withoutAlpha(undefined as unknown as string)).toBeUndefined();
    });

    it("does the same for each colour of a multi-colour rule's data", () => {
        expect(multiColourDataWithoutAlpha("//A^#ff000080|//B^#00ff00|//C/1-8^#0000ffcc")).toBe("//A^#ff0000|//B^#00ff00|//C/1-8^#0000ff");
        expect(multiColourDataWithoutAlpha("")).toBe("");
    });
});

describe("a colour rule given a colour with an alpha", () => {
    it("keeps the colour only, however it is given", () => {
        const rule = new ColourRule("cid", "//A", "#ff000080", null, false);
        expect(rule.color).toBe("#ff0000");
        rule.setColor("#00ff0040");
        expect(rule.color).toBe("#00ff00");
        expect(rule.objectify().args).toEqual(["//A", "#00ff00"]);

        const restored = ColourRule.initFromDataObject({ ...rule.objectify(), color: "#0000ff33" } as never, null, null);
        expect(restored.color).toBe("#0000ff");
    });

    it("keeps the colours only in a multi-colour rule", () => {
        const rule = new ColourRule("mol-symm", "/*/*/*/*", "#ffffff", null, true, false, "//A^#ff000080|//B^#00ff00");
        expect(rule.multiColourData).toBe("//A^#ff0000|//B^#00ff00");
        rule.setMultiColourData("//A^#11223344");
        expect(rule.multiColourData).toBe("//A^#112233");
    });

    it("sends Coot solid colours even when a field was written directly", () => {
        const rule = new ColourRule("cid", "//A", "#ff0000", null, false);
        rule.color = "#ff000080";
        expect(rule.getUserDefinedColours()[0].rgba).toEqual([1, 0, 0, 1]);
        expect(rule.getCootColourRuleArgs()).toEqual(["//A", "#ff0000"]);

        const multi = new ColourRule("mol-symm", "/*/*/*/*", "#ffffff", null, true);
        multi.multiColourData = "//A^#ff000080|//B/5/*^#00ff0000";
        expect(multi.getUserDefinedColours().map(colour => colour.rgba)).toEqual([[1, 0, 0, 1], [0, 1, 0, 1]]);
        expect(multi.getCootColourRuleArgs()).toEqual(["//A^#ff0000|//B/5/*:*^#00ff00"]);
    });
});
