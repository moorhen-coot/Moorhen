import type { gemmi } from "../types/gemmi";

const CHAIN_ID_CHARACTERS = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789";

/**
 * A chain name no chain has yet: one character while there is one left, as a PDB file wants, then two.
 */
const freeChainName = (used: Set<string>): string => {
    for (const first of CHAIN_ID_CHARACTERS) {
        if (!used.has(first)) return first;
    }
    for (const first of CHAIN_ID_CHARACTERS) {
        for (const second of CHAIN_ID_CHARACTERS) {
            if (!used.has(first + second)) return first + second;
        }
    }
    throw new Error("No chain name left for the merged structure");
};

/**
 * Several gemmi structures as one, for writing a single file of them: a new structure, the ones given are left
 * as they are. Done in gemmi alone, on this thread, without Coot.
 *
 * The result is the first structure (its cell, space group, header) with the chains of the others added to its
 * first model:
 *  - a chain whose name is taken is given a free one, and the links (`connections`) of its structure follow;
 *  - only the first model of each structure is read, and the result has one model;
 *  - the entities and the subchains are made again for the whole, since each structure named its own: what the
 *    entities said that the atoms do not (the full sequence of a polymer, its description) is not kept.
 *
 * The caller deletes the result.
 */
export const mergeGemmiStructures = (structures: gemmi.Structure[]): gemmi.Structure => {
    if (structures.length === 0) throw new Error("No structure to merge");
    const gemmiModule = window.gemmiModule;
    // What embind hands back from a property or a vector is a copy to delete: all are kept here until the end
    const handles: { delete: () => void }[] = [];
    const keep = <T extends { delete: () => void }>(handle: T): T => {
        handles.push(handle);
        return handle;
    };

    const merged = structures[0].empty_copy();
    try {
        const firstModels = keep(structures[0].models);
        if (firstModels.size() === 0) throw new Error("The first structure to merge has no model");
        const model = keep(firstModels.get(0));
        const chains = keep(model.chains);
        const connections = keep(structures[0].connections);

        const used = new Set<string>();
        for (let i = 0; i < chains.size(); i++) used.add(keep(chains.get(i)).name);

        structures.slice(1).forEach((structure, index) => {
            const otherModels = keep(structure.models);
            if (otherModels.size() === 0) return;
            const otherChains = keep(keep(otherModels.get(0)).chains);
            const renamed = new Map<string, string>();
            for (let i = 0; i < otherChains.size(); i++) {
                const chain = keep(otherChains.get(i));
                const name = chain.name;
                // The parts of one chain (polymer, then its ligands and waters further down) keep one name
                const newName = renamed.get(name) ?? (used.has(name) ? freeChainName(used) : name);
                renamed.set(name, newName);
                // Now, so that the next chain to rename is not given the same name
                used.add(newName);
                if (newName !== name) chain.name = newName;
                chains.push_back(chain);
            }

            const otherConnections = keep(structure.connections);
            for (let i = 0; i < otherConnections.size(); i++) {
                const connection = keep(otherConnections.get(i));
                for (const side of ["partner1", "partner2"] as const) {
                    const partner = keep(connection[side]);
                    partner.chain_name = renamed.get(partner.chain_name) ?? partner.chain_name;
                    connection[side] = partner;
                }
                // Each file numbers its own from 1 (disulf1, covale1...), and an mmCIF wants them all different
                connection.name = `${connection.name}_${index + 2}`;
                connections.push_back(connection);
            }
        });

        model.chains = chains;
        const models = keep(new gemmiModule.VectorGemmiModel());
        models.push_back(model);
        merged.models = models;
        merged.connections = connections;
        merged.entities = keep(new gemmiModule.VectorGemmiEntity());

        gemmiModule.gemmi_add_entity_types(merged, false);
        gemmiModule.assign_subchains(merged, /*force=*/ true, /*fail_if_unknown=*/ false);
        gemmiModule.ensure_entities(merged);
        gemmiModule.deduplicate_entities(merged);
        return merged;
    } catch (err) {
        merged.delete();
        throw err;
    } finally {
        handles.forEach(handle => handle.delete());
    }
};
