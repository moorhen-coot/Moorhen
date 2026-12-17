/**
 * Whether a residue has all the atoms its dictionary gives it.
 *
 * The check is a comparison of names: the atoms the residue has in the gemmi structure against
 * the atom list of its dictionary (`_chem_comp_atom`, read with gemmi's CIF parser). No Coot.
 *
 * Hydrogens are not expected, nor OXT: it is there at a C terminus only. An atom present in one
 * alternate conformation only counts as present.
 */

/** Atoms a dictionary lists that a residue in a chain is not expected to have. */
const NOT_EXPECTED = new Set<string>(["OXT"]);

/**
 * The non-hydrogen atoms of a compound, from its dictionary.
 * @param dictionaryText - The dictionary (one or several blocks, a `data_comp_list` among them or not).
 * @param compId - The compound, by its code.
 * @returns The atom names, in the dictionary's order; null if the text does not describe the compound's atoms.
 */
export const dictionaryHeavyAtoms = (dictionaryText: string, compId: string): string[] | null => {
    const wanted = compId.trim().toUpperCase();
    const doc = new window.gemmiModule.cifDocument();
    try {
        window.gemmiModule.cif_parse_string(doc, dictionaryText);
        // Taken once the text is read: the vector handed over is a copy of the document's
        const blocks = doc.blocks;
        try {
            let found: string[] | null = null;
            const count = blocks.size();
            for (let index = 0; index < count && found === null; index++) {
                const block = blocks.get(index);
                const comps = block.find_loop("_chem_comp_atom.comp_id");
                const names = block.find_loop("_chem_comp_atom.atom_id");
                const elements = block.find_loop("_chem_comp_atom.type_symbol");
                const rows = names.length();
                if (rows > 0 && comps.length() === rows && elements.length() === rows) {
                    const atoms: string[] = [];
                    for (let row = 0; row < rows; row++) {
                        if (comps.str(row).toUpperCase() !== wanted) continue;
                        const element = elements.str(row).toUpperCase();
                        if (element !== "H" && element !== "D") atoms.push(names.str(row));
                    }
                    if (atoms.length > 0) found = atoms;
                }
                comps.delete();
                names.delete();
                elements.delete();
                block.delete();
            }
            return found;
        } finally {
            blocks.delete();
        }
    } finally {
        doc.delete();
    }
};

/**
 * The atoms a residue lacks.
 * @param expected - The atoms its dictionary gives it (dictionaryHeavyAtoms).
 * @param present - The names of the atoms it has, every alternate conformation together.
 * @returns The names of the missing ones, in the dictionary's order.
 */
export const missingAtomNames = (expected: readonly string[], present: Iterable<string>): string[] => {
    const has = new Set<string>();
    for (const name of present) has.add(name.trim());
    return expected.filter(name => !NOT_EXPECTED.has(name) && !has.has(name));
};

/** The atom lists read so far, by library and compound: a dictionary of the monomer library does not change. */
const libraryAtoms = new Map<string, Promise<string[] | null>>();

/**
 * The non-hydrogen atoms of a compound of the monomer library the app is served with
 * (`<path>/<first letter>/<CODE>.cif`). Fetched once per compound. Nowhere else is asked: this
 * runs on a right click, which is no time to go to another server.
 * @returns null if the library has no such compound.
 */
export const monomerLibraryHeavyAtoms = (compId: string, monomerLibraryPath: string): Promise<string[] | null> => {
    const code = compId.trim().toUpperCase();
    const key = `${monomerLibraryPath}|${code}`;
    let atoms = libraryAtoms.get(key);
    if (!atoms) {
        atoms = (async () => {
            const response = await fetch(`${monomerLibraryPath}/${code[0].toLowerCase()}/${code}.cif`);
            if (!response.ok) return null;
            const text = await response.text();
            // A server without the file may answer 200 with an HTML page (e.g. a SPA fallback)
            if (!text.includes("_chem_comp_atom")) return null;
            return dictionaryHeavyAtoms(text, code);
        })();
        // A failed fetch is not remembered: the next ask tries again
        atoms.catch(() => libraryAtoms.delete(key));
        libraryAtoms.set(key, atoms);
    }
    return atoms;
};
