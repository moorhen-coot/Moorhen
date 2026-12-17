/**
 * Where the search bar is asked to go: a residue, or one atom of it. An empty `chain` is a residue number
 * alone, to look for in every chain: `cid` is then empty too, and made per chain with {@link goToCid}.
 */
export type GoToTarget = { model: string; chain: string; resNum: number; insCode: string; atom: string; cid: string };

/**
 * What is typed in the search bar after a forward slash, read as a place to go to. Three ways of writing it:
 *  - `/125`: a residue number alone, to look for in every chain;
 *  - `/A/42` or `/A/42/CA`: chain, residue and optionally atom, the short way;
 *  - `//A/42`, `/1/A/42`, `/* /A/42/CA`: with the model first, as selections are written elsewhere in Moorhen.
 * The residue can have an insertion code (`42.A`) and a name in brackets (`42(ALA)`), which is not used.
 *
 * With three parts, the first is read as the model when it is empty, a number or `*`: a chain named with a
 * number is written the long way (`//1/42`).
 * @returns The target, with the selection to centre on, or null while what is typed is not one yet
 */
export const parseGoToQuery = (query: string): GoToTarget | null => {
    if (!query.startsWith("/")) return null;
    const parts = query
        .slice(1)
        .split("/")
        .map(part => part.trim());
    while (parts.length > 2 && parts[parts.length - 1] === "") parts.pop();
    const residuePattern = /^(-?\d+)(?:\.([A-Za-z0-9]))?(?:\([^)]*\))?$/;
    if (parts.length === 1 || (parts.length === 2 && parts[1] === "")) {
        const alone = residuePattern.exec(parts[0]);
        if (!alone) return null;
        return { model: "", chain: "", resNum: parseInt(alone[1]), insCode: alone[2] ?? "", atom: "", cid: "" };
    }
    if (parts.length < 2 || parts.length > 4) return null;

    const withModel = parts.length === 4 || (parts.length === 3 && /^(\d*|\*)$/.test(parts[0]));
    const [model, chain, residue, atom = ""] = withModel ? parts : ["", ...parts];
    const match = residuePattern.exec(residue ?? "");
    if (!chain || chain === "*" || !match) return null;

    const target = { model, chain, resNum: parseInt(match[1]), insCode: match[2] ?? "", atom };
    return { ...target, cid: goToCid(target) };
};

/** The selection to centre on for a target, in the chain given when the target names none */
export const goToCid = (target: Omit<GoToTarget, "cid">, chain: string = target.chain): string =>
    `/${target.model || "*"}/${chain}/${target.resNum}${target.insCode ? `.${target.insCode}` : ""}/${target.atom || "*"}`;
