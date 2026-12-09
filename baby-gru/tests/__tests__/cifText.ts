/**
 * Reading the CIF text of a structure file in tests: its blocks and categories, whatever the layout.
 * Needs the gemmi module (window.gemmiModule), as the tests of the cloud host harness have it.
 */

/** A CIF text as gemmi writes it once read: the same text for the same content, whatever the layout was */
export const normalised = (text: string) => {
    const document = window.gemmiModule.read_string(text);
    try {
        return document.as_string();
    } finally {
        document.delete();
    }
};

/** The blocks of a normalised CIF text: [name, lines] */
export const blocks = (text: string): [string, string[]][] => {
    const result: [string, string[]][] = [];
    for (const line of normalised(text).split("\n")) {
        if (line.startsWith("data_")) result.push([line.slice(5), []]);
        else result[result.length - 1]?.[1].push(line);
    }
    return result;
};

/** The categories of the first block of a CIF text, each with its text (items or loop, as gemmi writes them) */
export const categoriesOf = (text: string): Map<string, string> => {
    const result = new Map<string, string[]>();
    let current: string[] | null = null;
    let pendingLoop = false;
    for (const line of blocks(text)[0][1]) {
        if (line === "loop_") {
            pendingLoop = true;
            continue;
        }
        const tag = /^_([A-Za-z_0-9-]+)\./.exec(line);
        if (tag) {
            if (!result.has(tag[1])) result.set(tag[1], pendingLoop ? ["loop_"] : []);
            current = result.get(tag[1]);
        }
        pendingLoop = false;
        if (line !== "" && !line.startsWith("#")) current?.push(line);
    }
    return new Map([...result].map(([category, lines]) => [category, lines.join("\n")]));
};

/** The rows of _software that name Moorhen */
export const moorhenRows = (categories: Map<string, string>) => (categories.get("software") ?? "").split("\n").filter(line => /\bMoorhen\b/.test(line));
