/** The search bar's "go to": what is typed after a forward slash, read as a residue or an atom to centre on. */
import { goToCid, parseGoToQuery } from "@/components/menu-system/goToCid";

const cidOf = (query: string) => parseGoToQuery(query)?.cid ?? null;

test("the short way: chain, residue, and an atom if given", () => {
    expect(cidOf("/A/42")).toBe("/*/A/42/*");
    expect(cidOf("/A/42/CA")).toBe("/*/A/42/CA");
    expect(cidOf("/AA/-3")).toBe("/*/AA/-3/*");
    expect(cidOf("/A/42/")).toBe("/*/A/42/*");
});

test("the long way: the model first, empty, a number or a star", () => {
    expect(cidOf("//A/42")).toBe("/*/A/42/*");
    expect(cidOf("/1/A/42")).toBe("/1/A/42/*");
    expect(cidOf("/*/A/42/CA")).toBe("/*/A/42/CA");
    // A chain named with a number
    expect(cidOf("//1/42")).toBe("/*/1/42/*");
    expect(cidOf("/1/42")).toBe("/*/1/42/*");
});

test("an insertion code is kept, a residue name in brackets is not needed", () => {
    expect(cidOf("/A/42.B")).toBe("/*/A/42.B/*");
    expect(cidOf("//A/42(ALA)/CA")).toBe("/*/A/42/CA");
});

test("not a place yet: nothing while it is being typed, and nothing without the slash", () => {
    for (const query of ["/", "/A", "/A/", "//A", "//A/", "/A/x", "/*/42", "A/42", "125", "/1/A/42/CA/extra"]) expect(cidOf(query)).toBeNull();
});

test("a residue number alone names no chain: the selection is made for each chain it is found in", () => {
    for (const query of ["/125", "/125/"]) {
        const target = parseGoToQuery(query);
        expect(target).toMatchObject({ chain: "", resNum: 125, cid: "" });
        expect(goToCid(target, "B")).toBe("/*/B/125/*");
    }
    expect(goToCid(parseGoToQuery("/-3.A"), "A")).toBe("/*/A/-3.A/*");
});
