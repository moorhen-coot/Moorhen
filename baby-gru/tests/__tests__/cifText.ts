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

/**
 * The categories of the test files that are left out once their atoms have changed: the writer keeps the ones it
 * knows to stay true whatever the atoms (the entry, the experiment, the sample, what it brings up to date) and no
 * other (.roadmaps/structure-record.md, decision 2). These described the atoms as they were. Written out, so that
 * what an edited file loses changes knowingly.
 */
export const LEFT_OUT_ONCE_EDITED = {
    "5a3h": [
        "pdbx_branch_scheme",
        "pdbx_molecule",
        "pdbx_nonpoly_scheme",
        "pdbx_poly_seq_scheme",
        "pdbx_unobs_or_zero_occ_residues",
        "pdbx_validate_rmsd_angle",
        "pdbx_validate_rmsd_bond",
        "pdbx_validate_torsion",
        "refine_hist",
        "refine_ls_restr",
        "struct_site",
        "struct_site_gen",
    ],
    "7avk": [
        "pdbx_distant_solvent_atoms",
        "pdbx_nonpoly_scheme",
        "pdbx_poly_seq_scheme",
        "pdbx_struct_special_symmetry",
        "pdbx_unobs_or_zero_occ_atoms",
        "pdbx_unobs_or_zero_occ_residues",
        "pdbx_validate_rmsd_angle",
        "pdbx_validate_torsion",
        "refine_hist",
        "refine_ls_restr",
        "refine_ls_shell",
        "struct_site",
        "struct_site_gen",
    ],
};

/** The categories a file of these still has once its atoms have changed, sorted */
export const keptOnceEdited = (before: Map<string, string>, file: keyof typeof LEFT_OUT_ONCE_EDITED) =>
    [...before.keys()].filter(category => !LEFT_OUT_ONCE_EDITED[file].includes(category)).sort();
