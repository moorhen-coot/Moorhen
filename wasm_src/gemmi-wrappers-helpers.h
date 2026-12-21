#pragma once

// Shared helper functions and structs for split gemmi wrapper files.
// Extracted from the original monolithic gemmi-wrappers.cc.

#include <assert.h>
#include <stdio.h>
#include <string.h>
#include <errno.h>

#include <complex>
#include <iostream>
#include <string>
#include <vector>

#include <math.h>
#ifndef M_PI
#define M_PI           3.14159265358979323846
#endif

#include <emscripten.h>
#include <emscripten/bind.h>

#include <gemmi/to_cif.hpp>
#include <gemmi/to_mmcif.hpp>
#include <gemmi/to_pdb.hpp>
#include <gemmi/span.hpp>
#include <gemmi/neighbor.hpp>
#include <gemmi/mmread.hpp>
#include <gemmi/gz.hpp>
#include <gemmi/model.hpp>
#include <gemmi/monlib.hpp>
#include <gemmi/polyheur.hpp>
#include <gemmi/select.hpp>
#include <gemmi/small.hpp>
#include <gemmi/asudata.hpp>
#include <gemmi/refln.hpp>
#include <gemmi/cif2mtz.hpp>
#include <gemmi/ccp4.hpp>
#include <gemmi/modify.hpp>
#include <gemmi/assembly.hpp>
#include <gemmi/calculate.hpp>
#include <gemmi/util.hpp>
#include <gemmi/fstream.hpp>
#include <gemmi/resinfo.hpp>
#include <gemmi/cifdoc.hpp>
#include <gemmi/cif.hpp>
#include <gemmi/read_cif.hpp>  // cif::read_string (moved out of cif.hpp in gemmi 0.7.1)
#include <gemmi/smcif.hpp>
#include <algorithm>
#include <climits>
#include <cstdlib>
#include <map>
#include <set>
#include <tuple>
#include "json/json.h"
#include "ligand-bonding.hh"

using namespace emscripten;

#define _SAJSON_H_INCLUDED_

using GemmiSMat33double = gemmi::SMat33<double>;
using GemmiSMat33float = gemmi::SMat33<float>;

    inline std::string get_nef_info(const std::string &data, const std::string &sf_category){

        auto doc = gemmi::cif::read_string(data);

        Json::Value root;

        for (const auto& block: doc.blocks){
            for (const auto& item: block.items){
            if (item.type == gemmi::cif::ItemType::Frame){
                    const gemmi::cif::Block& frame = item.frame;
                    bool isNefRestrains = false;
                    for(const auto& item2 : frame.items){
                        if(item2.type == gemmi::cif::ItemType::Pair) {

                            const std::string full_category = "_" + sf_category + ".sf_category";
                            std::cout << full_category; 
                            if(item2.pair[0]==full_category&&item2.pair[1]==sf_category){

                            isNefRestrains = true;
                            }
                        }
                        if(isNefRestrains){
                            if(item2.type == gemmi::cif::ItemType::Loop) {
                                for(auto i=0;i<item2.loop.values.size();i+=item2.loop.tags.size()){
                                    Json::Value row;
                                    for(auto j=0;j<item2.loop.tags.size();j++){
                                        row[item2.loop.tags[j]] = item2.loop.values[i+j];
                                    }
                                    root.append(row);
                                }
                            }
                        }
                    }
                }
            }
        }

        Json::StreamWriterBuilder builder;
        const std::string json_string = Json::writeString(builder, root);

        return json_string;

    }


    inline std::string get_nef_restraints(const std::string &data) {
        return get_nef_info(data, "nef_distance_restraint_list");
    }


inline std::string get_chem_shift_info(const std::string &data) {
    return get_nef_info(data, "nef_chemical_shift_list");
}

inline std::string calculate_omega_for_model(
    const gemmi::Structure& structure,
    int model_number
) {
    Json::Value root;

    for (const auto& model : structure.models) {
        if (model.num != model_number)
            continue;

        for (const auto& chain : model.chains) {
            for (size_t i = 0; i + 1 < chain.residues.size(); ++i) {
                const auto& residue = chain.residues[i];
                const auto& next = chain.residues[i + 1];

                const double omega = gemmi::calculate_omega(residue, next);

                Json::Value row;
                if (!residue.seqid.num.has_value() || !next.seqid.num.has_value())
                    continue;

                row["residueId"] = residue.seqid.num.value;
                row["nextResidueId"] = next.seqid.num.value;
                row["chainId"] = chain.name;
                row["insertionCode"] = residue.seqid.icode;
                row["residueName"] = residue.name;
                row["omega"] = std::isfinite(omega)
                    ? gemmi::deg(omega)
                    : NAN;

                root.append(row);
            }
        }
    }

    Json::StreamWriterBuilder builder;
    return Json::writeString(builder, root);
}


// --- Free functions ---

inline bool structure_is_ligand(const gemmi::Structure &Structure) {
    bool isLigand = true;
    auto structure_copy = Structure;
    gemmi::remove_ligands_and_waters(structure_copy);
    gemmi::remove_hydrogens(structure_copy);
    structure_copy.remove_empty_chains();
    for (const auto& model : structure_copy.models) {
        if (model.chains.size() > 0) {
            isLigand = false;
        }
    }
    return isLigand;
}

inline std::string get_mmcif_string_from_gemmi_struct(const gemmi::Structure &Structure){
    gemmi::cif::Document doc = gemmi::make_mmcif_document(Structure);
    std::ostringstream oss;
    gemmi::cif::write_cif_to_stream(oss, doc);
    std::string s = oss.str();
    return s;
}

// ---------------------------------------------------------------------------------------------
// The structure record: the part of a gemmi::Structure that a change to the atoms replaces (its
// models), as opposed to its metadata (entities and their sequences, title, authors, experiment,
// refinement, assemblies, secondary structure...), which is read once from the file and kept.
// See baby-gru/src/.roadmaps/structure-record.md.
// ---------------------------------------------------------------------------------------------

// The record of a structure, as a structure of its own without metadata: the models, with the cell
// and space group (which symmetry-aware functions need), the links and the cis peptides.
inline gemmi::Structure structure_record(const gemmi::Structure &st) {
    gemmi::Structure record;
    record.name = st.name;
    record.cell = st.cell;
    record.spacegroup_hm = st.spacegroup_hm;
    record.models = st.models;
    record.connections = st.connections;
    record.cispeps = st.cispeps;
    record.setup_cell_images();
    return record;
}

namespace structure_record_impl {

typedef std::tuple<std::string, int, char> ResiduePlace;  // chain name, number, insertion code
typedef std::pair<long long, long long> ResidueOrder;     // the place of a kept residue, and a place after it

inline ResiduePlace place_of(const std::string &chain_name, const gemmi::Residue &res) {
    return ResiduePlace(chain_name, res.seqid.num ? *res.seqid.num : INT_MIN, res.seqid.icode);
}

inline bool same_atom(const gemmi::AtomAddress &a, const gemmi::AtomAddress &b) {
    return a.chain_name == b.chain_name && a.res_id.seqid == b.res_id.seqid && a.res_id.name == b.res_id.name &&
           a.atom_name == b.atom_name && a.altloc == b.altloc;
}

inline bool has_atom(const gemmi::Model &model, const gemmi::AtomAddress &address) {
    for (const gemmi::Chain &chain : model.chains) {
        if (chain.name != address.chain_name) continue;
        for (const gemmi::Residue &res : chain.residues)
            if (res.seqid == address.res_id.seqid && res.name == address.res_id.name)
                for (const gemmi::Atom &atom : res.atoms)
                    if (atom.name == address.atom_name && (address.altloc == '\0' || atom.altloc == '\0' || atom.altloc == address.altloc))
                        return true;
    }
    return false;
}

// For what names a residue and no atom of it: the two residues of a cis peptide
inline bool has_residue(const gemmi::Model &model, const gemmi::AtomAddress &address) {
    for (const gemmi::Chain &chain : model.chains) {
        if (chain.name != address.chain_name) continue;
        for (const gemmi::Residue &res : chain.residues)
            if (res.seqid == address.res_id.seqid && res.name == address.res_id.name) return true;
    }
    return false;
}

// A name no subchain of the model has: the chain's name, "x" and a number, as gemmi names them
inline std::string new_subchain_name(const std::string &chain_name, std::set<std::string> &used) {
    for (int n = 1;; ++n) {
        std::string name = chain_name + "x" + std::to_string(n);
        if (used.insert(name).second) return name;
    }
}

// A name no entity has: the next number where the file numbers its entities, else gemmi's own way
inline std::string new_entity_name(const gemmi::Structure &st, const std::string &otherwise) {
    int highest = 0;
    for (const gemmi::Entity &entity : st.entities) {
        if (entity.name.empty() || entity.name.find_first_not_of("0123456789") != std::string::npos) return otherwise;
        highest = std::max(highest, std::stoi(entity.name));
    }
    return st.entities.empty() ? otherwise : std::to_string(highest + 1);
}

// The label_seq_id of a residue new to a polymer: as far from that of the nearest residue the polymer
// already had as their numbers are apart, where the entity's sequence has such a place. Unset
// otherwise (built beyond the sequence the file gives, or among insertion codes): the others'
// numbers are never touched, which an alignment of the whole polymer would not promise.
inline gemmi::Residue::OptionalNum label_seq_from_neighbours(const gemmi::Chain &chain, const gemmi::Residue &res,
                                                            const std::vector<gemmi::Residue *> &fresh, const gemmi::Entity *entity) {
    gemmi::Residue::OptionalNum unset;
    if (!res.seqid.num || res.seqid.has_icode()) return unset;
    const gemmi::Residue *nearest = nullptr;
    for (const gemmi::Residue &other : chain.residues) {
        if (other.subchain != res.subchain || !other.label_seq || !other.seqid.num || other.seqid.has_icode()) continue;
        if (std::find(fresh.begin(), fresh.end(), &other) != fresh.end()) continue;
        if (!nearest || std::abs(*other.seqid.num - *res.seqid.num) < std::abs(*nearest->seqid.num - *res.seqid.num)) nearest = &other;
    }
    if (!nearest) return unset;
    const int candidate = *nearest->label_seq + (*res.seqid.num - *nearest->seqid.num);
    if (candidate < 1 || !entity || candidate > (int)entity->full_sequence.size()) return unset;
    for (const gemmi::Residue &other : chain.residues)
        if (&other != &res && other.subchain == res.subchain && other.label_seq && *other.label_seq == candidate && other.seqid != res.seqid) return unset;
    return gemmi::Residue::OptionalNum(candidate);
}

// Whether two atoms are the same record. Not their serial number, which says where an atom comes in the file it
// was read from and nothing about the atom: what went through the worker is numbered afresh.
inline bool same_atom_record(const gemmi::Atom &a, const gemmi::Atom &b) {
    return a.name == b.name && a.altloc == b.altloc && a.element == b.element && a.charge == b.charge &&
           a.pos.x == b.pos.x && a.pos.y == b.pos.y && a.pos.z == b.pos.z && a.occ == b.occ && a.b_iso == b.b_iso &&
           a.aniso.u11 == b.aniso.u11 && a.aniso.u22 == b.aniso.u22 && a.aniso.u33 == b.aniso.u33 &&
           a.aniso.u12 == b.aniso.u12 && a.aniso.u13 == b.aniso.u13 && a.aniso.u23 == b.aniso.u23 &&
           a.calc_flag == b.calc_flag && a.tls_group_id == b.tls_group_id && a.fraction == b.fraction;
}

inline bool same_residue_record(const gemmi::Residue &a, const gemmi::Residue &b) {
    if (a.name != b.name || a.seqid != b.seqid || a.segment != b.segment || a.subchain != b.subchain ||
        a.entity_id != b.entity_id || a.label_seq != b.label_seq || a.entity_type != b.entity_type ||
        a.het_flag != b.het_flag || a.atoms.size() != b.atoms.size())
        return false;
    for (size_t i = 0; i < a.atoms.size(); ++i)
        if (!same_atom_record(a.atoms[i], b.atoms[i])) return false;
    return true;
}

// Whether two lists of models are the same: the same chains, residues and atoms, in the same order
inline bool same_models(const std::vector<gemmi::Model> &a, const std::vector<gemmi::Model> &b) {
    if (a.size() != b.size()) return false;
    for (size_t m = 0; m < a.size(); ++m) {
        if (a[m].num != b[m].num || a[m].chains.size() != b[m].chains.size()) return false;
        for (size_t c = 0; c < a[m].chains.size(); ++c) {
            const gemmi::Chain &chain_a = a[m].chains[c];
            const gemmi::Chain &chain_b = b[m].chains[c];
            if (chain_a.name != chain_b.name || chain_a.residues.size() != chain_b.residues.size()) return false;
            for (size_t r = 0; r < chain_a.residues.size(); ++r)
                if (!same_residue_record(chain_a.residues[r], chain_b.residues[r])) return false;
        }
    }
    return true;
}

} // namespace structure_record_impl

// What a change of a structure's record took out of it: what to put back, and where, for the record to be again
// what it was before the change. The history of a molecule is a list of these (baby-gru/src/.roadmaps/
// undo-snapshots.md), one per change, so that a step costs the residues it changed and not a copy of the structure.
//
// Made by replace_structure_record, and by apply_structure_record_diff, which gives the diff that undoes what it
// did. A diff applies to the record it was made from and to no other.
struct StructureRecordDiff {
    // A run of residues to exchange, in the residues of a model taken as one list, chain after chain
    struct Hunk {
        size_t pos = 0;                      // where, in the list as it is before the diff is applied
        size_t remove = 0;                   // how many residues to take out from there
        std::vector<gemmi::Residue> insert;  // what to put in their place
    };
    struct ModelDiff {
        std::vector<std::pair<std::string, size_t>> chains;  // once applied: each chain's name and number of residues
        std::vector<Hunk> hunks;                             // in the order of the list, none overlapping another
    };

    bool changed = false;                    // false: nothing was replaced, and there is nothing to put back
    bool whole = false;                      // the list of models is not the same one: `whole_models` replaces it
    std::vector<gemmi::Model> whole_models;
    std::vector<ModelDiff> models;           // else one per model, in their order
    // The short lists, each put back whole when it changed
    bool has_connections = false;
    std::vector<gemmi::Connection> connections;
    bool has_cispeps = false;
    std::vector<gemmi::CisPep> cispeps;
    bool has_entities = false;
    std::vector<gemmi::Entity> entities;

    // What the change did that this diff was made by, for those who show a history its steps: how many residues
    // it left in place and changed, put in, and took out, and the first and the last of them in the order of the
    // model ("A/10": chain, number and insertion code). Not known when the list of models itself changed
    // (`whole`), and not filled in by apply_structure_record_diff.
    int residues_changed = 0;
    int residues_added = 0;
    int residues_removed = 0;
    std::string first_residue;
    std::string last_residue;

    // How many residues and atoms the diff holds: what it costs to keep. int, not size_t: a size_t reaches
    // JavaScript as a BigInt in the 64-bit build, and a BigInt cannot be added to a number
    int residue_count() const {
        int n = 0;
        for (const gemmi::Model &model : whole_models)
            for (const gemmi::Chain &chain : model.chains) n += chain.residues.size();
        for (const ModelDiff &model : models)
            for (const Hunk &hunk : model.hunks) n += hunk.insert.size();
        return n;
    }
    int atom_count() const {
        int n = 0;
        for (const gemmi::Model &model : whole_models)
            for (const gemmi::Chain &chain : model.chains)
                for (const gemmi::Residue &res : chain.residues) n += res.atoms.size();
        for (const ModelDiff &model : models)
            for (const Hunk &hunk : model.hunks)
                for (const gemmi::Residue &res : hunk.insert) n += res.atoms.size();
        return n;
    }
};

namespace structure_record_impl {

typedef std::tuple<std::string, int, char, std::string> ResidueKey;  // chain name, number, insertion code, name

inline bool same_entities(const std::vector<gemmi::Entity> &a, const std::vector<gemmi::Entity> &b) {
    if (a.size() != b.size()) return false;
    for (size_t i = 0; i < a.size(); ++i)
        if (a[i].name != b[i].name || a[i].subchains != b[i].subchains || a[i].entity_type != b[i].entity_type ||
            a[i].polymer_type != b[i].polymer_type || a[i].reflects_microhetero != b[i].reflects_microhetero ||
            a[i].full_sequence != b[i].full_sequence || a[i].sifts_unp_acc != b[i].sifts_unp_acc ||
            a[i].dbrefs.size() != b[i].dbrefs.size())
            return false;
    return true;
}

// The diff that makes `current` into `target`: the residues of `target` that `current` does not have as they are
// (moved out of `target`, which is not to be used afterwards), and the places of those of `current` they replace.
// Residues are paired by chain, number, insertion code and name, in the order the two models have them: one that
// changed place is taken out where it was and put in where it is.
inline StructureRecordDiff::ModelDiff model_diff(gemmi::Model &target, const gemmi::Model &current, StructureRecordDiff &summary) {
    StructureRecordDiff::ModelDiff diff;
    auto concerns = [&](const std::string *chain_name, const gemmi::Residue &res) {
        summary.last_residue = *chain_name + "/" + res.seqid.str();
        if (summary.first_residue.empty()) summary.first_residue = summary.last_residue;
    };
    std::vector<std::pair<const std::string *, gemmi::Residue *>> to;
    std::vector<std::pair<const std::string *, const gemmi::Residue *>> from;
    for (gemmi::Chain &chain : target.chains) {
        diff.chains.emplace_back(chain.name, chain.residues.size());
        for (gemmi::Residue &res : chain.residues) to.emplace_back(&chain.name, &res);
    }
    for (const gemmi::Chain &chain : current.chains)
        for (const gemmi::Residue &res : chain.residues) from.emplace_back(&chain.name, &res);

    auto key_of = [](const std::string *chain_name, const gemmi::Residue &res) {
        return ResidueKey(*chain_name, res.seqid.num ? *res.seqid.num : INT_MIN, res.seqid.icode, res.name);
    };
    // How many residues of each key are still to come in each list
    std::map<ResidueKey, int> left_to, left_from;
    std::vector<ResidueKey> keys_to, keys_from;
    keys_to.reserve(to.size());
    keys_from.reserve(from.size());
    for (const auto &item : to) { keys_to.push_back(key_of(item.first, *item.second)); ++left_to[keys_to.back()]; }
    for (const auto &item : from) { keys_from.push_back(key_of(item.first, *item.second)); ++left_from[keys_from.back()]; }

    bool open = false;
    auto hunk_at = [&](size_t pos) -> StructureRecordDiff::Hunk & {
        if (!open) {
            diff.hunks.emplace_back();
            diff.hunks.back().pos = pos;
            open = true;
        }
        return diff.hunks.back();
    };
    size_t i = 0, j = 0;  // in `from` and in `to`
    while (i < from.size() || j < to.size()) {
        if (i < from.size() && j < to.size() && keys_from[i] == keys_to[j]) {
            if (same_residue_record(*from[i].second, *to[j].second)) {
                open = false;
            } else {
                StructureRecordDiff::Hunk &hunk = hunk_at(i);
                ++hunk.remove;
                ++summary.residues_changed;
                concerns(to[j].first, *to[j].second);
                hunk.insert.push_back(std::move(*to[j].second));
            }
            --left_from[keys_from[i]];
            --left_to[keys_to[j]];
            ++i;
            ++j;
        } else if (j < to.size() && (i == from.size() || left_from[keys_to[j]] == 0)) {
            // A residue `current` does not have (any more)
            ++summary.residues_removed;
            concerns(to[j].first, *to[j].second);
            hunk_at(i).insert.push_back(std::move(*to[j].second));
            --left_to[keys_to[j]];
            ++j;
        } else {
            // A residue `target` does not have, or has further on or further back: taken out here
            ++summary.residues_added;
            concerns(from[i].first, *from[i].second);
            ++hunk_at(i).remove;
            --left_from[keys_from[i]];
            ++i;
        }
    }
    return diff;
}

// The diff that makes a structure holding `current` (and the three lists it has now) hold `target` and the
// lists given. `target` is emptied of the residues the diff takes.
inline void fill_models_diff(StructureRecordDiff &diff, std::vector<gemmi::Model> &target, const std::vector<gemmi::Model> &current) {
    bool same_list = target.size() == current.size();
    for (size_t m = 0; same_list && m < target.size(); ++m) same_list = target[m].num == current[m].num;
    if (!same_list) {
        diff.whole = true;
        diff.whole_models = std::move(target);
        return;
    }
    for (size_t m = 0; m < target.size(); ++m) diff.models.push_back(model_diff(target[m], current[m], diff));
}

} // namespace structure_record_impl

// Apply a diff to the structure whose record it was made from: the record is again what it was before the change
// the diff was made by. Returns the diff that undoes this (what redoes the change). The diff applied is emptied.
//
// Throws, with the structure untouched, when the diff does not fit the structure's residues: it was made from
// another record, and applying it would give atoms that never were.
inline StructureRecordDiff apply_structure_record_diff(gemmi::Structure &kept, StructureRecordDiff &diff) {
    using namespace structure_record_impl;
    StructureRecordDiff inverse;
    inverse.changed = diff.changed;
    if (!diff.changed) return inverse;

    if (!diff.whole) {
        if (diff.models.size() != kept.models.size()) gemmi::fail("apply_structure_record_diff: the structure has not the models of the diff");
        for (size_t m = 0; m < diff.models.size(); ++m) {
            size_t count = 0, at = 0, wanted = 0;
            for (const gemmi::Chain &chain : kept.models[m].chains) count += chain.residues.size();
            size_t result = count;
            for (const StructureRecordDiff::Hunk &hunk : diff.models[m].hunks) {
                if (hunk.pos < at || hunk.pos + hunk.remove > count) gemmi::fail("apply_structure_record_diff: the structure has not the residues of the diff");
                at = hunk.pos + hunk.remove;
                result = result - hunk.remove + hunk.insert.size();
            }
            for (const auto &chain : diff.models[m].chains) wanted += chain.second;
            if (wanted != result) gemmi::fail("apply_structure_record_diff: the structure has not the residues of the diff");
        }
    }

    if (diff.whole) {
        inverse.whole = true;
        inverse.whole_models = std::move(kept.models);
        kept.models = std::move(diff.whole_models);
        diff.whole_models.clear();
    } else {
        for (size_t m = 0; m < diff.models.size(); ++m) {
            gemmi::Model &model = kept.models[m];
            StructureRecordDiff::ModelDiff &model_diff = diff.models[m];
            inverse.models.emplace_back();
            StructureRecordDiff::ModelDiff &back = inverse.models.back();
            std::vector<gemmi::Residue> before, after;
            for (gemmi::Chain &chain : model.chains) {
                back.chains.emplace_back(chain.name, chain.residues.size());
                for (gemmi::Residue &res : chain.residues) before.push_back(std::move(res));
            }
            size_t at = 0;
            for (StructureRecordDiff::Hunk &hunk : model_diff.hunks) {
                for (; at < hunk.pos; ++at) after.push_back(std::move(before[at]));
                back.hunks.emplace_back();
                back.hunks.back().pos = after.size();
                back.hunks.back().remove = hunk.insert.size();
                for (size_t n = 0; n < hunk.remove; ++n, ++at) back.hunks.back().insert.push_back(std::move(before[at]));
                for (gemmi::Residue &res : hunk.insert) after.push_back(std::move(res));
            }
            for (; at < before.size(); ++at) after.push_back(std::move(before[at]));
            model_diff.hunks.clear();

            std::vector<gemmi::Chain> chains;
            size_t next = 0;
            for (const auto &layout : model_diff.chains) {
                chains.emplace_back(layout.first);
                for (size_t n = 0; n < layout.second; ++n) chains.back().residues.push_back(std::move(after[next++]));
            }
            model.chains = std::move(chains);
        }
    }
    if (diff.has_connections) {
        inverse.has_connections = true;
        inverse.connections = std::move(kept.connections);
        kept.connections = std::move(diff.connections);
    }
    if (diff.has_cispeps) {
        inverse.has_cispeps = true;
        inverse.cispeps = std::move(kept.cispeps);
        kept.cispeps = std::move(diff.cispeps);
    }
    if (diff.has_entities) {
        inverse.has_entities = true;
        inverse.entities = std::move(kept.entities);
        kept.entities = std::move(diff.entities);
    }
    diff.changed = false;
    // As what comes back from the worker is numbered: residues put back still had the numbers of another time
    gemmi::assign_serial_numbers(kept);
    kept.setup_cell_images();
    return inverse;
}

// Replace the record of `kept` with that of `incoming` (coordinates from the worker or from
// anywhere else), and nothing else: the metadata of `incoming` is ignored, that of `kept` stays.
//
// A residue found in both (same model, chain, number, insertion code and name) keeps what the
// source of the coordinates may not carry: its subchain (label_asym_id), entity, label_seq_id,
// entity type, het flag and SIFTS reference; its atoms found in both keep calc_flag, the TLS group,
// the deuterium fraction, and their charge if the incoming one has none. A polymer residue whose
// type changed at the same place (a mutation) keeps its place in the polymer.
//
// A residue that is new gets them assigned: a polymer residue joins the polymer of its chain (with
// the label_seq_id its number gives it next to its neighbours, if the sequence has that place), a
// water the waters of its chain, a ligand a subchain of its own and the entity of the ligands of
// its type (a new entity if it is the first). Chains that are entirely new are left to gemmi.
//
// The residues come in the order `kept` has them, a new one next to its neighbours in its chain.
//
// Links of `kept` stay while both their atoms exist, its cis peptides while both their residues
// do; those of `incoming` that `kept` does not have are added. (Not "the incoming ones only": a
// source that went through mmdb has LINK records only, and would lose disulfides, metal
// coordination and their details.)
//
// Returns what the replacement took out, as the diff that puts it back (StructureRecordDiff), whose
// `changed` says whether anything was replaced. When the record that would be put in is the one
// `kept` has already (the same atoms in the same residues and chains, the same links and cis
// peptides), `kept` is left untouched and the diff is empty, `changed` false: what the worker hands
// back after a command that changed nothing. The serial numbers of the atoms do not count, which
// the worker numbers afresh.
inline StructureRecordDiff replace_structure_record(gemmi::Structure &kept, const gemmi::Structure &incoming) {
    using namespace structure_record_impl;
    StructureRecordDiff diff;
    std::vector<gemmi::Model> models = incoming.models;
    // A chain an edit emptied holds nothing of the record, and the worker gives none back: left in, the next
    // read of the worker's atoms would not be the record the structure has
    for (gemmi::Model &model : models) gemmi::remove_empty_children(model);
    // The entities as they are before a new residue is given one, for the diff
    std::vector<gemmi::Entity> old_entities;
    bool entities_kept = false;
    auto keep_entities = [&]() {
        if (entities_kept) return;
        old_entities = kept.entities;
        entities_kept = true;
    };

    for (size_t model_index = 0; model_index < models.size(); ++model_index) {
        gemmi::Model &model = models[model_index];
        // The kept model with this number, else the one at this place
        const gemmi::Model *old_model = nullptr;
        for (const gemmi::Model &candidate : kept.models)
            if (candidate.num == model.num) { old_model = &candidate; break; }
        if (!old_model && model_index < kept.models.size()) old_model = &kept.models[model_index];

        std::multimap<ResiduePlace, const gemmi::Residue *> old_residues;
        std::set<std::string> used_subchains;
        // Where each kept residue comes in the model: the order the file has them in
        std::map<const gemmi::Residue *, long long> old_order;
        if (old_model)
            for (const gemmi::Chain &chain : old_model->chains)
                for (const gemmi::Residue &res : chain.residues) {
                    old_residues.emplace(place_of(chain.name, res), &res);
                    old_order.emplace(&res, (long long)old_order.size());
                    if (!res.subchain.empty()) used_subchains.insert(res.subchain);
                }
        // Where each incoming residue is to come: see the reordering below
        std::vector<std::vector<ResidueOrder>> order(model.chains.size());

        for (size_t chain_index = 0; chain_index < model.chains.size(); ++chain_index) {
            gemmi::Chain &chain = model.chains[chain_index];
            std::vector<ResidueOrder> &chain_order = order[chain_index];
            std::vector<gemmi::Residue *> fresh;
            const gemmi::Residue *chain_polymer = nullptr;
            const gemmi::Residue *chain_water = nullptr;
            for (gemmi::Residue &res : chain.residues) {
                const gemmi::Residue *same = nullptr;
                const gemmi::Residue *same_place = nullptr;
                auto range = old_residues.equal_range(place_of(chain.name, res));
                for (auto it = range.first; it != range.second; ++it) {
                    if (it->second->name == res.name) { same = it->second; break; }
                    if (!same_place) same_place = it->second;
                }
                if (!same && same_place && same_place->entity_type == gemmi::EntityType::Polymer) same = same_place;
                chain_order.push_back(same ? ResidueOrder(old_order.at(same), 0) : ResidueOrder(-1, 0));
                if (same) {
                    res.subchain = same->subchain;
                    res.entity_id = same->entity_id;
                    res.label_seq = same->label_seq;
                    res.entity_type = same->entity_type;
                    res.sifts_unp = same->sifts_unp;
                    if (same->het_flag != '\0' && same->name == res.name) res.het_flag = same->het_flag;
                    if (res.segment.empty()) res.segment = same->segment;
                    for (gemmi::Atom &atom : res.atoms)
                        for (const gemmi::Atom &old_atom : same->atoms)
                            if (old_atom.name == atom.name && old_atom.altloc == atom.altloc) {
                                atom.calc_flag = old_atom.calc_flag;
                                atom.tls_group_id = old_atom.tls_group_id;
                                atom.fraction = old_atom.fraction;
                                if (atom.charge == 0) atom.charge = old_atom.charge;
                                break;
                            }
                    if (!res.subchain.empty()) {
                        if (res.entity_type == gemmi::EntityType::Polymer && !chain_polymer) chain_polymer = same;
                        if (res.entity_type == gemmi::EntityType::Water && !chain_water) chain_water = same;
                    }
                } else {
                    // Whatever the incoming structure said: its naming is not this structure's
                    res.subchain.clear();
                    res.entity_id.clear();
                    res.label_seq = gemmi::Residue::OptionalNum();
                    res.entity_type = gemmi::EntityType::Unknown;
                    fresh.push_back(&res);
                }
            }
            // A new residue comes after the one before it in its chain, or failing that before the one after
            // it; a chain with nothing carried over comes after all the others, as it is
            for (size_t i = 1; i < chain_order.size(); ++i)
                if (chain_order[i].first < 0 && chain_order[i - 1].first >= 0)
                    chain_order[i] = ResidueOrder(chain_order[i - 1].first, chain_order[i - 1].second + 1);
            for (size_t i = chain_order.size(); i-- > 1;)
                if (chain_order[i - 1].first < 0 && chain_order[i].first >= 0)
                    chain_order[i - 1] = ResidueOrder(chain_order[i].first, chain_order[i].second - 1);
            for (size_t i = 0; i < chain_order.size(); ++i)
                if (chain_order[i].first < 0) chain_order[i] = ResidueOrder(LLONG_MAX - (long long)model.chains.size() + (long long)chain_index, (long long)i);

            // A chain with nothing carried over is new: gemmi names its subchains below
            if (fresh.empty() || fresh.size() == chain.residues.size()) continue;

            gemmi::add_entity_types(chain, /*overwrite=*/false);
            keep_entities();
            for (gemmi::Residue *res : fresh) {
                if (res->entity_type == gemmi::EntityType::Polymer && chain_polymer) {
                    res->subchain = chain_polymer->subchain;
                    res->entity_id = chain_polymer->entity_id;
                    res->label_seq = label_seq_from_neighbours(chain, *res, fresh, kept.get_entity(res->entity_id));
                } else if (res->entity_type == gemmi::EntityType::Water && chain_water) {
                    res->subchain = chain_water->subchain;
                    res->entity_id = chain_water->entity_id;
                } else {
                    if (res->entity_type == gemmi::EntityType::Polymer) res->entity_type = gemmi::EntityType::NonPolymer;
                    res->subchain = new_subchain_name(chain.name, used_subchains);
                    // The entity of the residues of this type, in this model or the kept one
                    for (const gemmi::Chain &other : model.chains)
                        for (const gemmi::Residue &known : other.residues)
                            if (res->entity_id.empty() && &known != res && known.name == res->name &&
                                known.entity_type == res->entity_type && !known.entity_id.empty())
                                res->entity_id = known.entity_id;
                    if (res->entity_id.empty() && old_model)
                        for (const gemmi::Chain &other : old_model->chains)
                            for (const gemmi::Residue &known : other.residues)
                                if (res->entity_id.empty() && known.name == res->name &&
                                    known.entity_type == res->entity_type && !known.entity_id.empty())
                                    res->entity_id = known.entity_id;
                    if (res->entity_id.empty()) {
                        const std::string otherwise = res->entity_type == gemmi::EntityType::Water ? "water" : res->name + "!";
                        res->entity_id = new_entity_name(kept, otherwise);
                        gemmi::Entity &entity = gemmi::impl::find_or_add(kept.entities, res->entity_id);
                        entity.entity_type = res->entity_type;
                    }
                    if (res->entity_type == gemmi::EntityType::Water) chain_water = res;
                }
                if (gemmi::Entity *entity = kept.get_entity(res->entity_id))
                    if (!gemmi::in_vector(res->subchain, entity->subchains)) entity->subchains.push_back(res->subchain);
            }
        }

        // The residues in the order the kept structure has them, not the incoming one's: what comes back from
        // the worker has each chain whole (its polymer, then its ligands and waters), where a deposited file
        // has the polymers, then the ligands, then the waters. A chain of the model is a run of residues of one
        // chain name, as gemmi makes them when it reads a file.
        std::vector<std::tuple<ResidueOrder, size_t, size_t>> sorted;
        for (size_t c = 0; c < model.chains.size(); ++c)
            for (size_t r = 0; r < model.chains[c].residues.size(); ++r) sorted.emplace_back(order[c][r], c, r);
        std::stable_sort(sorted.begin(), sorted.end(),
                         [](const std::tuple<ResidueOrder, size_t, size_t> &a, const std::tuple<ResidueOrder, size_t, size_t> &b) { return std::get<0>(a) < std::get<0>(b); });
        bool in_order = true;
        for (size_t i = 1; i < sorted.size() && in_order; ++i)
            in_order = std::make_pair(std::get<1>(sorted[i - 1]), std::get<2>(sorted[i - 1])) < std::make_pair(std::get<1>(sorted[i]), std::get<2>(sorted[i]));
        if (!in_order) {
            std::vector<gemmi::Chain> chains;
            for (const auto &item : sorted) {
                gemmi::Chain &from = model.chains[std::get<1>(item)];
                if (chains.empty() || chains.back().name != from.name) chains.emplace_back(from.name);
                chains.back().residues.push_back(std::move(from.residues[std::get<2>(item)]));
            }
            model.chains = std::move(chains);
        }
    }

    // Links and cis peptides: the kept ones whose atoms are still there, then the new ones
    std::vector<gemmi::Connection> connections;
    // How many of the kept links and cis peptides stay: all of them and no new one, when nothing changed
    size_t kept_connections = 0;
    if (!models.empty()) {
        for (const gemmi::Connection &con : kept.connections)
            if (has_atom(models[0], con.partner1) && has_atom(models[0], con.partner2)) connections.push_back(con);
        kept_connections = connections.size();
        for (const gemmi::Connection &con : incoming.connections) {
            // Between two atoms that are there. What comes back from the worker also has, for each link, a
            // second one between the residues, without atom names: not a link to keep
            if (con.partner1.atom_name.empty() || con.partner2.atom_name.empty()) continue;
            if (!has_atom(models[0], con.partner1) || !has_atom(models[0], con.partner2)) continue;
            bool known = false;
            for (const gemmi::Connection &have : connections)
                if ((same_atom(have.partner1, con.partner1) && same_atom(have.partner2, con.partner2)) ||
                    (same_atom(have.partner1, con.partner2) && same_atom(have.partner2, con.partner1))) { known = true; break; }
            if (known) continue;
            gemmi::Connection added = con;
            // A name of its own: the incoming one may be a kept link's
            for (int n = (int)connections.size() + 1;; ++n) {
                added.name = "link" + std::to_string(n);
                bool taken = false;
                for (const gemmi::Connection &have : connections) if (have.name == added.name) { taken = true; break; }
                if (!taken) break;
            }
            connections.push_back(added);
        }
    }
    std::vector<gemmi::CisPep> cispeps;
    for (const gemmi::CisPep &cis : kept.cispeps)
        for (const gemmi::Model &model : models)
            // By residue: a cis peptide is read from a file without atom names, and would never be found by atom
            if ((cis.model_num == 0 || cis.model_num == model.num) && has_residue(model, cis.partner_c) && has_residue(model, cis.partner_n)) {
                cispeps.push_back(cis);
                break;
            }
    const size_t kept_cispeps = cispeps.size();
    for (const gemmi::CisPep &cis : incoming.cispeps) {
        bool known = false;
        for (const gemmi::CisPep &have : cispeps)
            if (same_atom(have.partner_c, cis.partner_c) && same_atom(have.partner_n, cis.partner_n) && have.model_num == cis.model_num) { known = true; break; }
        if (!known) cispeps.push_back(cis);
    }

    // Nothing to replace. Before anything of `kept` is touched: what is done to it above is for residues
    // that are new, which makes the models differ
    if (connections.size() == kept.connections.size() && connections.size() == kept_connections &&
        cispeps.size() == kept.cispeps.size() && cispeps.size() == kept_cispeps && same_models(kept.models, models))
        return diff;

    diff.changed = true;
    keep_entities();
    // The links and cis peptides are the same lists when all were kept and none was added
    diff.has_connections = connections.size() != kept.connections.size() || connections.size() != kept_connections;
    diff.has_cispeps = cispeps.size() != kept.cispeps.size() || cispeps.size() != kept_cispeps;
    std::vector<gemmi::Model> old_models = std::move(kept.models);
    if (diff.has_connections) diff.connections = std::move(kept.connections);
    if (diff.has_cispeps) diff.cispeps = std::move(kept.cispeps);

    kept.models = std::move(models);
    kept.connections = std::move(connections);
    kept.cispeps = std::move(cispeps);

    // Chains that are entirely new
    gemmi::add_entity_types(kept, /*overwrite=*/false);
    gemmi::assign_subchains(kept, /*force=*/false, /*fail_if_unknown=*/false);
    // Their entities, named as the file names its own
    for (gemmi::Model &model : kept.models)
        for (gemmi::Chain &chain : model.chains)
            for (gemmi::ResidueSpan &sub : chain.subchains()) {
                if (sub.empty() || sub.subchain_id().empty() || !sub[0].entity_id.empty() || kept.get_entity_of(sub)) continue;
                const gemmi::EntityType type = sub[0].entity_type;
                if (type == gemmi::EntityType::Unknown) continue;
                const std::string otherwise =
                    type == gemmi::EntityType::Water ? "water" : type == gemmi::EntityType::NonPolymer ? sub[0].name + "!" : chain.name;
                // A water or a ligand of a type the structure has an entity for already
                std::string name;
                if (type != gemmi::EntityType::Polymer && type != gemmi::EntityType::Branched)
                    for (const gemmi::Chain &other : model.chains)
                        for (const gemmi::Residue &known : other.residues)
                            if (name.empty() && known.entity_type == type && !known.entity_id.empty() &&
                                (type == gemmi::EntityType::Water || known.name == sub[0].name))
                                name = known.entity_id;
                if (name.empty()) name = new_entity_name(kept, otherwise);
                gemmi::Entity &entity = gemmi::impl::find_or_add(kept.entities, name);
                if (entity.entity_type == gemmi::EntityType::Unknown) entity.entity_type = type;
                if (!gemmi::in_vector(sub.subchain_id(), entity.subchains)) entity.subchains.push_back(sub.subchain_id());
                for (gemmi::Residue &res : sub) res.entity_id = name;
            }
    gemmi::ensure_entities(kept);
    kept.setup_cell_images();

    // What was taken out, once the record is as it stays: the residues that are not in it as they were
    if (!same_entities(old_entities, kept.entities)) {
        diff.has_entities = true;
        diff.entities = std::move(old_entities);
    }
    fill_models_diff(diff, old_models, kept.models);
    return diff;
}

// ---------------------------------------------------------------------------------------------
// The one writer of structure files (baby-gru/src/.roadmaps/structure-record.md, Phase 2).

namespace write_structure_impl {

namespace cif = gemmi::cif;

// Tags and program names are the same whatever their case
inline bool same_name(const std::string &a, const std::string &b) {
    return gemmi::to_lower(a) == gemmi::to_lower(b);
}

inline int column_of(const cif::Loop &loop, const std::string &tag) {
    for (size_t i = 0; i < loop.tags.size(); ++i)
        if (same_name(loop.tags[i], tag)) return (int)i;
    return -1;
}

inline int column_of(cif::Table &table, const std::string &tag) {
    int i = 0;
    for (const std::string &name : table.tags()) {
        if (same_name(name, tag)) return i;
        ++i;
    }
    return -1;
}

inline std::string key_of(cif::Table &table, int row, const std::vector<int> &columns) {
    std::string key;
    for (int column : columns) key += cif::as_string(table[row][column]) + '\x1f';
    return key;
}

// Bring a category of `block` in line with the one gemmi wrote for the structure in `written`,
// row by row, the rows being told apart by the items in `keys`: rows gemmi has and the block
// lacks are added (with "?" in the columns gemmi does not write), rows of the block gemmi no
// longer has are removed if asked, and the others are left exactly as they are. Every column of
// the block stays: gemmi's own writer replaces the category with the few columns it knows (an
// _entity of id and type, without its description). A category with nothing to add or remove is
// not touched at all. `ordinal`: an item that numbers the rows, numbered again if rows changed.
inline void merge_category(cif::Block &block, cif::Block &written, const std::string &category,
                           const std::vector<std::string> &keys, bool remove_missing, const std::string &ordinal = "") {
    cif::Table fresh = written.find_mmcif_category(category);
    cif::Table old = block.find_mmcif_category(category);
    if (!fresh.ok()) {
        if (remove_missing && old.ok()) old.erase();
        return;
    }
    std::vector<int> fresh_keys, old_keys;
    bool keyed = old.ok();
    for (const std::string &key : keys) {
        fresh_keys.push_back(column_of(fresh, category + key));
        old_keys.push_back(old.ok() ? column_of(old, category + key) : -1);
        if (fresh_keys.back() < 0 || old_keys.back() < 0) keyed = false;
    }
    fresh.ensure_loop();
    const cif::Loop &fresh_loop = *fresh.get_loop();
    if (!keyed) {
        // Nothing to tell rows apart by: gemmi's category as it is
        if (old.ok()) old.erase();
        cif::Loop &copy = block.init_loop("", fresh_loop.tags);
        copy.values = fresh_loop.values;
        return;
    }
    std::set<std::string> have, wanted;
    for (int row = 0; row < (int)old.length(); ++row) have.insert(key_of(old, row, old_keys));
    std::vector<int> to_add, to_remove;
    for (int row = 0; row < (int)fresh.length(); ++row) {
        const std::string key = key_of(fresh, row, fresh_keys);
        wanted.insert(key);
        if (!have.count(key)) to_add.push_back(row);
    }
    if (remove_missing)
        for (int row = 0; row < (int)old.length(); ++row)
            if (!wanted.count(key_of(old, row, old_keys))) to_remove.push_back(row);
    if (to_add.empty() && to_remove.empty()) return;

    old.ensure_loop();
    cif::Loop &loop = *old.get_loop();
    const size_t width = loop.width();
    for (auto row = to_remove.rbegin(); row != to_remove.rend(); ++row)
        loop.values.erase(loop.values.begin() + *row * width, loop.values.begin() + (*row + 1) * width);
    std::vector<int> column_in_old(fresh_loop.width());
    for (size_t j = 0; j < fresh_loop.width(); ++j) column_in_old[j] = column_of(loop, fresh_loop.tags[j]);
    for (int row : to_add) {
        std::vector<std::string> added(width, "?");
        for (size_t j = 0; j < fresh_loop.width(); ++j)
            if (column_in_old[j] >= 0) added[column_in_old[j]] = fresh_loop.values[row * fresh_loop.width() + j];
        loop.add_row(added);
    }
    const int numbered = ordinal.empty() ? -1 : column_of(loop, category + ordinal);
    if (numbered >= 0)
        for (size_t row = 0; row < loop.length(); ++row) loop.values[row * width + numbered] = std::to_string(row + 1);
}

// The categories that follow from the atoms, in a block that has the rest of the file
inline void update_record_categories(const gemmi::Structure &st, cif::Block &block) {
    // Nothing left. gemmi's writers read the first model, and leave the lists of a block as they are
    // where the structure has nothing for them
    if (st.models.empty()) {
        for (const char *category : {"_atom_site.", "_atom_site_anisotrop.", "_struct_asym.", "_struct_conn.", "_struct_mon_prot_cis."}) {
            cif::Table table = block.find_mmcif_category(category);
            if (table.ok()) table.erase();
        }
        return;
    }
    bool auth_all = false;
    cif::Table atom_site = block.find_mmcif_category("_atom_site.");
    if (atom_site.ok())
        for (const std::string &tag : atom_site.tags())
            if (same_name(tag, "_atom_site.auth_atom_id")) auth_all = true;

    // The atoms: written again whole
    gemmi::MmcifOutputGroups atoms(false);
    atoms.atoms = true;
    atoms.group_pdb = true;
    atoms.auth_all = auth_all;
    gemmi::update_mmcif_block(st, block, atoms);

    // The lists of what the atoms are: row by row, as they hold more than gemmi knows of
    gemmi::MmcifOutputGroups lists(false);
    lists.entity = true;
    lists.entity_poly = true;
    lists.struct_asym = true;
    lists.chem_comp = true;
    lists.atom_type = true;
    lists.conn = true;
    lists.cis = true;
    cif::Block written;
    gemmi::update_mmcif_block(st, written, lists);
    merge_category(block, written, "_entity.", {"id"}, false);
    merge_category(block, written, "_entity_poly.", {"entity_id"}, false);
    merge_category(block, written, "_struct_asym.", {"id"}, true);
    merge_category(block, written, "_chem_comp.", {"id"}, false);
    merge_category(block, written, "_atom_type.", {"symbol"}, false);
    // A link is told by its name, which the links of the file keep (replace_structure_record). Its
    // distance is the one the file gave: gemmi does not measure it again either
    merge_category(block, written, "_struct_conn.", {"id"}, true);
    merge_category(block, written, "_struct_conn_type.", {"id"}, false);
    merge_category(block, written, "_struct_mon_prot_cis.", {"pdbx_PDB_model_num", "auth_asym_id", "auth_seq_id", "pdbx_PDB_ins_code"}, true, "pdbx_id");
}

// What a file says that is still true once its atoms have changed (structure-record.md, decision
// 2). A file of changed atoms keeps these categories and no other: what is not here was true of
// the model the file was written for (which residues were seen, its geometry, its refinement, what
// surrounds its ligands), or has not been looked at, and is not passed on as if it described the
// atoms written. `category`: a name as gemmi gives it, "_refine.".
inline bool stays_true_when_the_atoms_change(const std::string &category) {
    std::string name = gemmi::to_lower(category);
    if (!name.empty() && name[0] == '_') name.erase(0, 1);
    if (!name.empty() && name.back() == '.') name.pop_back();
    // The fit of a model to an EM map is of the model; the rest of em_ is the experiment
    if (gemmi::starts_with(name, "em_3d_fitting")) return false;
    static const char *const whole[] = {
        // Brought up to date from the atoms (update_record_categories), or written again
        "atom_site", "atom_site_anisotrop", "atom_type", "chem_comp", "entity", "entity_poly", "struct_asym",
        "struct_conn", "struct_conn_type", "software",
        // The entry and where it is from
        "entry", "struct", "struct_keywords", "struct_biol", "citation", "database", "database_2", "pdbx_database_status",
        "pdbx_database_related", "pdbx_sg_project", "pdbx_contact_author", "pdbx_entry_details",
        "pdbx_initial_refinement_model", "database_pdb_remark",
        // The crystal and the experiment. struct_ncs_oper: the operators that make the other copies
        // of a symmetric assembly from the ones the file has (the point group of an EM model
        // refined with it, the MTRIX lines of a PDB file); without them the model is a part
        "cell", "symmetry", "space_group", "space_group_symop", "atom_sites", "database_pdb_matrix",
        "struct_ncs_oper", "exptl", "diffrn", "reflns", "pdbx_reflns_twin",
        // The refinement: the items that are of the data, not of its result (refine_item_stays_true)
        "refine",
        // The sample: what the molecules are, whatever the model has of them
        "entity_poly_seq", "entity_keywords", "pdbx_entity_nonpoly", "pdbx_entity_src_syn", "pdbx_entity_branch",
        "pdbx_entity_branch_descriptor", "pdbx_entity_branch_link", "pdbx_entity_branch_list",
        "pdbx_chem_comp_identifier", "pdbx_molecule_features", "struct_ref", "struct_ref_seq", "struct_ref_seq_dif",
        // The assemblies: how copies of the chains make the biological unit
        "pdbx_struct_assembly", "pdbx_struct_assembly_gen", "pdbx_struct_assembly_auth_evidence",
        "pdbx_struct_oper_list",
        // Kept though they name residues, until they are settled (structure-record.md, decision 1):
        // helices and sheets as the file gave them, and the cis peptides, which are kept while
        // both their residues are there (replace_structure_record)
        "struct_conf", "struct_conf_type", "struct_sheet", "struct_sheet_order", "struct_sheet_range",
        "pdbx_struct_sheet_hbond", "struct_mon_prot_cis",
    };
    for (const char *kept : whole)
        if (name == kept) return true;
    // Families: the name, or the name and what follows it
    static const char *const families[] = {"audit_", "pdbx_audit_", "citation_", "diffrn_", "exptl_", "reflns_",
                                           "entity_name_", "entity_src_", "chem_comp_", "em_"};
    for (const char *family : families)
        if (gemmi::starts_with(name, family)) return true;
    return false;
}

// The items of _refine that are of the data and of how it was used, not of what the refinement
// gave: the resolution above all, which is where readers take it from (gemmi: ls_d_res_high) and,
// for an EM model, the only place the file has it. The R factors, the FSC, the mean B and the
// errors are of the atoms as they were. `tag`: "_refine.ls_d_res_high".
inline bool refine_item_stays_true(const std::string &tag) {
    const std::string name = gemmi::to_lower(tag);
    static const char *const kept[] = {"entry_id", "pdbx_refine_id", "pdbx_diffrn_id", "ls_d_res_high", "ls_d_res_low",
                                       "ls_number_reflns_obs", "ls_number_reflns_all", "ls_number_reflns_r_free",
                                       "ls_number_reflns_r_work", "ls_percent_reflns_obs", "ls_percent_reflns_r_free",
                                       "pdbx_ls_cross_valid_method", "pdbx_r_free_selection_details"};
    for (const char *item : kept)
        if (name == std::string("_refine.") + item) return true;
    return false;
}

// What a block says of a refinement, once the atoms have changed: the items of _refine that stay
// true, and none of its other tables (restraints, shells, errors: of the atoms as they were)
inline void keep_what_stays_true_of_the_refinement(cif::Block &block) {
    for (const std::string &category : block.get_mmcif_category_names())
        if (gemmi::istarts_with(category, "_refine_")) {
            cif::Table table = block.find_mmcif_category(category);
            if (table.ok()) table.erase();
        }
    for (cif::Item &item : block.items)
        if (item.type == cif::ItemType::Pair && gemmi::istarts_with(item.pair[0], "_refine.") && !refine_item_stays_true(item.pair[0]))
            item.erase();
    cif::Table table = block.find_mmcif_category("_refine.");
    cif::Loop *loop = table.ok() ? table.get_loop() : nullptr;
    if (!loop) return;
    std::vector<size_t> gone;
    for (size_t n = 0; n < loop->tags.size(); ++n)
        if (!refine_item_stays_true(loop->tags[n])) gone.push_back(n);
    if (gone.size() == loop->tags.size()) {
        table.erase();
        return;
    }
    for (auto n = gone.rbegin(); n != gone.rend(); ++n) loop->remove_column_at(*n);
}

// The same for the remarks of a PDB file (the rows of _database_PDB_remark): the references (1),
// the resolution (2), the format (4), the processing site (100), the experiment (200 to 265), the
// crystal (280, 285), the symmetry (290), the assemblies (300, 350), the compound (400), the source
// (450), how helices and sheets were found (650, 700), related entries (900), the sequence (999).
// Not the refinement (3), what is missing (465 to 480), the geometry (500), the sites (800)...
inline bool remark_stays_true_when_the_atoms_change(const std::string &number) {
    static const char *const kept[] = {"1",   "2",   "4",   "100", "200", "205", "210", "215", "217", "220",
                                       "225", "230", "240", "245", "247", "250", "265", "280", "285", "290",
                                       "300", "350", "400", "450", "650", "700", "900", "999"};
    for (const char *remark : kept)
        if (number == remark) return true;
    return false;
}

// The remarks of a block whose atoms have changed: those that stay true
inline void keep_remarks_that_stay_true(cif::Block &block) {
    cif::Table remarks = block.find_mmcif_category("_database_PDB_remark.");
    if (!remarks.ok()) return;
    const int id = column_of(remarks, "_database_PDB_remark.id");
    if (id < 0) return;
    remarks.ensure_loop();
    cif::Loop &loop = *remarks.get_loop();
    const size_t width = loop.width();
    for (size_t row = loop.length(); row-- > 0;)
        if (!remark_stays_true_when_the_atoms_change(cif::as_string(loop.values[row * width + id])))
            loop.values.erase(loop.values.begin() + row * width, loop.values.begin() + (row + 1) * width);
    if (loop.values.empty()) remarks.erase();
}

// The block of a file whose atoms have changed: the categories that stay true, whole, and no
// other. Their rows are not gone through.
inline void keep_what_stays_true(cif::Block &block) {
    for (const std::string &category : block.get_mmcif_category_names())
        if (!stays_true_when_the_atoms_change(category)) {
            cif::Table table = block.find_mmcif_category(category);
            if (table.ok()) table.erase();
        }
    keep_what_stays_true_of_the_refinement(block);
    keep_remarks_that_stay_true(block);
}

// The REMARK lines of a PDB file, which gemmi keeps as text and its mmCIF writer leaves out:
// one row per remark number, in the dictionary's own category for them
inline void add_pdb_remarks(const gemmi::Structure &st, cif::Block &block) {
    std::vector<std::pair<std::string, std::string>> remarks;
    for (const std::string &raw : st.raw_remarks) {
        std::string line = gemmi::rtrim_str(raw);
        if (line.size() < 10 || line.compare(0, 6, "REMARK") != 0) continue;
        const std::string number = gemmi::trim_str(line.substr(6, 4));
        if (number.empty()) continue;
        std::string text = line.size() > 11 ? line.substr(11) : std::string();
        if (!text.empty() && text[0] == ';') text.insert(text.begin(), ' ');
        if (remarks.empty() || remarks.back().first != number) remarks.emplace_back(number, text);
        else remarks.back().second += "\n" + text;
    }
    if (remarks.empty()) return;
    cif::Loop &loop = block.init_mmcif_loop("_database_PDB_remark.", {"id", "text"});
    // Always a text field: a remark is lines, and their indentation is part of it
    for (const auto &remark : remarks) loop.add_row({remark.first, ";" + remark.second + "\n;"});
}

// A row of _software for the program that changed the model, once
inline void add_software(cif::Block &block, const std::string &name, const std::string &version) {
    if (name.empty()) return;
    cif::Table table = block.find_mmcif_category("_software.");
    if (!table.ok()) {
        cif::Loop &loop = block.init_mmcif_loop("_software.", {"pdbx_ordinal", "name", "version", "classification"});
        loop.add_row({"1", cif::quote(name), cif::quote(version), "'model building'"});
        return;
    }
    table.ensure_loop();
    cif::Loop &loop = *table.get_loop();
    for (const char *tag : {"_software.name", "_software.version", "_software.classification"})
        if (column_of(loop, tag) < 0) loop.add_columns({tag}, "?");
    const int name_col = column_of(loop, "_software.name");
    const int version_col = column_of(loop, "_software.version");
    const int class_col = column_of(loop, "_software.classification");
    const int ordinal_col = column_of(loop, "_software.pdbx_ordinal");
    int highest = 0;
    for (size_t row = 0; row < loop.length(); ++row) {
        const std::string *values = &loop.values[row * loop.width()];
        if (same_name(cif::as_string(values[name_col]), name) && cif::as_string(values[version_col]) == version) return;
        if (ordinal_col >= 0) highest = std::max(highest, std::atoi(values[ordinal_col].c_str()));
    }
    std::vector<std::string> row(loop.width(), "?");
    row[name_col] = cif::quote(name);
    row[version_col] = cif::quote(version);
    row[class_col] = "'model building'";
    if (ordinal_col >= 0) row[ordinal_col] = std::to_string(highest + 1);
    loop.add_row(row);
}

// A document as text, laid out as deposited files are: the values of a loop in columns, the values
// of single items at one column (gemmi's "aligned" style; the padding is spaces)
inline std::string document_as_aligned_text(const cif::Document &doc) {
    cif::WriteOptions options;
    options.align_pairs = 33;
    options.align_loops = 30;
    std::ostringstream stream;
    cif::write_cif_to_stream(stream, doc, options);
    return stream.str();
}

inline bool is_dictionary_block(const cif::Block &block) {
    return block.name == "comp_list" || block.has_mmcif_category("_chem_comp_atom.");
}

// The dictionaries of the residue types of the structure, gathered from documents in the order
// given (the first to define a type is the one written), with one list of them (comp_list: the
// group of each compound, which a block of its own does not say).
struct Dictionaries {
    std::set<std::string> wanted;
    std::vector<cif::Block> blocks;
    std::set<std::string> have;
    std::vector<std::string> list_tags;
    std::map<std::string, std::map<std::string, std::string>> list_rows;

    explicit Dictionaries(const gemmi::Structure &st) {
        for (const gemmi::Model &model : st.models)
            for (const gemmi::Chain &chain : model.chains)
                for (const gemmi::Residue &res : chain.residues) wanted.insert(res.name);
    }

    static std::string compound_of(const cif::Block &block) {
        if (const std::string *id = block.find_value("_chem_comp.id")) return cif::as_string(*id);
        cif::Table atoms = const_cast<cif::Block &>(block).find("_chem_comp_atom.", {"comp_id"});
        if (atoms.ok() && atoms.length() > 0) return cif::as_string(atoms[0][0]);
        return block.name.compare(0, 5, "comp_") == 0 ? block.name.substr(5) : block.name;
    }

    void add(const cif::Document &doc, size_t first_block = 0) {
        for (size_t n = first_block; n < doc.blocks.size(); ++n) {
            const cif::Block &block = doc.blocks[n];
            if (block.name == "comp_list") {
                cif::Table list = const_cast<cif::Block &>(block).find_mmcif_category("_chem_comp.");
                if (!list.ok()) continue;
                std::vector<std::string> tags;
                for (const std::string &tag : list.tags()) tags.push_back(tag);
                int id_col = -1;
                for (size_t i = 0; i < tags.size(); ++i)
                    if (same_name(tags[i], "_chem_comp.id")) id_col = (int)i;
                if (id_col < 0) continue;
                for (cif::Table::Row row : list) {
                    const std::string id = cif::as_string(row[id_col]);
                    if (!wanted.count(id) || list_rows.count(id)) continue;
                    std::map<std::string, std::string> &values = list_rows[id];
                    for (size_t i = 0; i < tags.size(); ++i) {
                        values[tags[i]] = row[i];
                        if (!gemmi::in_vector(tags[i], list_tags)) list_tags.push_back(tags[i]);
                    }
                }
            } else if (block.has_mmcif_category("_chem_comp_atom.")) {
                const std::string id = compound_of(block);
                if (wanted.count(id) && have.insert(id).second) blocks.push_back(block);
            }
        }
    }

    void write_to(cif::Document &out) const {
        std::vector<std::string> listed;
        for (const cif::Block &block : blocks) {
            const std::string id = compound_of(block);
            if (list_rows.count(id)) listed.push_back(id);
        }
        if (!listed.empty()) {
            cif::Block &list = out.add_new_block("comp_list");
            cif::Loop &loop = list.init_loop("", list_tags);
            for (const std::string &id : listed) {
                const std::map<std::string, std::string> &values = list_rows.at(id);
                std::vector<std::string> row;
                for (const std::string &tag : list_tags) {
                    auto value = values.find(tag);
                    row.push_back(value == values.end() ? "." : value->second);
                }
                loop.add_row(row);
            }
        }
        for (const cif::Block &block : blocks) {
            // A name of its own in the file: two blocks of one name make it unreadable
            cif::Block copy = block;
            while (out.find_block(copy.name)) copy.name += "_";
            out.blocks.push_back(copy);
        }
    }
};

} // namespace write_structure_impl

// A structure as an mmCIF file: the one place Moorhen's files are written, with its values in
// columns (document_as_aligned_text).
//
// `kept` is the document the structure was read from (null, or without an mmCIF block of atoms,
// for a structure that came from a PDB file or from nowhere). Its first block is the file:
//  - written as it is when the record has not changed;
//  - when it has, with the categories that follow from the atoms brought up to date
//    (update_record_categories), the categories that stay true whatever the atoms as they were,
//    and no other (keep_what_stays_true).
// Without it gemmi writes what the structure holds, and the remarks of a PDB file with it; once the
// record has changed, without what it read of the TLS groups and of modified residues (its own
// switches), with what stays true of the refinement and of the remarks, and the rest as it writes it.
//
// A structure that changed says what changed it: a row of _software (`software`, `version`).
// The blocks of `kept` after the first that are not dictionaries follow as they are; then the
// dictionaries of the residue types the structure has, from `dictionaries` (texts, the first to
// define a type wins) and failing that from `kept`, with one comp_list for all of them.
inline std::string write_structure(const gemmi::Structure &st, const gemmi::cif::Document *kept, bool record_changed,
                                   const std::string &software, const std::string &version,
                                   const std::vector<std::string> &dictionaries) {
    using namespace write_structure_impl;
    cif::Document out;
    const bool from_document = kept && !kept->blocks.empty() && kept->blocks[0].has_mmcif_category("_atom_site.");
    if (from_document) {
        out.blocks.push_back(kept->blocks[0]);
        if (record_changed) update_record_categories(st, out.blocks[0]);
    } else {
        gemmi::MmcifOutputGroups groups(true);
        // gemmi reads the first model for these
        if (st.models.empty()) groups.struct_asym = groups.conn = groups.cis = false;
        // What gemmi read of the model the file was written for, and has not brought up to date: the
        // TLS groups of its refinement, the residues listed as modified. gemmi's own switches
        if (record_changed) groups.tls = groups.modres = false;
        out.blocks.push_back(gemmi::make_mmcif_block(st, groups));
        add_pdb_remarks(st, out.blocks[0]);
        if (record_changed) {
            // gemmi has no switch for the results of a refinement apart from its resolution
            keep_what_stays_true_of_the_refinement(out.blocks[0]);
            keep_remarks_that_stay_true(out.blocks[0]);
        }
    }
    if (record_changed) {
        if (from_document) keep_what_stays_true(out.blocks[0]);
        add_software(out.blocks[0], software, version);
    }

    Dictionaries wanted(st);
    for (const std::string &text : dictionaries) {
        try {
            wanted.add(cif::read_string(text));
        } catch (const std::exception &err) {
            std::cerr << "write_structure: a dictionary that could not be read is left out: " << err.what() << std::endl;
        }
    }
    if (from_document) {
        for (size_t n = 1; n < kept->blocks.size(); ++n)
            if (!is_dictionary_block(kept->blocks[n])) out.blocks.push_back(kept->blocks[n]);
        wanted.add(*kept, 1);
    }
    wanted.write_to(out);
    return document_as_aligned_text(out);
}

// The dictionaries a coordinate file carries after its structure (as write_structure writes them),
// as CIF text; empty for a document that is not a structure followed by dictionaries
inline std::string document_dictionaries(const gemmi::cif::Document &doc) {
    using namespace write_structure_impl;
    if (doc.blocks.size() < 2 || !doc.blocks[0].has_mmcif_category("_atom_site.")) return std::string();
    cif::Document dictionaries;
    for (size_t n = 1; n < doc.blocks.size(); ++n)
        if (is_dictionary_block(doc.blocks[n])) dictionaries.blocks.push_back(doc.blocks[n]);
    if (dictionaries.blocks.empty()) return std::string();
    std::ostringstream oss;
    cif::write_cif_to_stream(oss, dictionaries);
    return oss.str();
}

// The residue types of a structure, each once
inline std::vector<std::string> structure_residue_names(const gemmi::Structure &st) {
    std::set<std::string> names;
    for (const gemmi::Model &model : st.models)
        for (const gemmi::Chain &chain : model.chains)
            for (const gemmi::Residue &res : chain.residues) names.insert(res.name);
    return std::vector<std::string>(names.begin(), names.end());
}

inline std::string get_pdb_string_from_gemmi_struct(const gemmi::Structure &Structure){
    std::ostringstream oss;
    gemmi::write_pdb(Structure, oss);
    std::string s = oss.str();
    return s;
}

inline bool is_small_structure(const std::string &data){
    try {
        auto document = gemmi::cif::read_string(data);
        if(document.blocks.size()==0) return false;
        auto block = document.sole_block();
        gemmi::SmallStructure small = gemmi::make_small_structure_from_block(block);
        if(small.sites.size()>0)
            return true;
    } catch(...) {
        return false;
    }
    return false;
}

inline gemmi::Structure copy_to_assembly_to_new_structure(const gemmi::Structure &s, const std::string &name){
    gemmi::Structure assembly = s;
    gemmi::HowToNameCopiedChain how = gemmi::HowToNameCopiedChain::AddNumber;
    gemmi::Logger logger{&gemmi::Logger::to_stdout,  3};
    gemmi::transform_to_assembly(assembly,name,how,logger);
    return assembly;
}

inline gemmi::cif::Document read_string(const std::string &data){
    gemmi::cif::Document doc = gemmi::cif::read_string(data);
    return doc;
}

inline gemmi::Structure read_structure_from_string(const std::string &data, const std::string& path){
    char *c_data = (char *)data.c_str();
    size_t size = data.length();
    return gemmi::read_structure_from_char_array(c_data,size,path);
}

struct CompoundInfo {
    std::string name;
    std::string three_letter_code;
};

inline std::vector<std::string> split_string(const std::string &string_in,
                         const std::string &splitter) {

   std::vector<std::string> v;
   std::string s=string_in;

   while (1) {
      std::string::size_type isplit=s.find_first_of(splitter);
      if (isplit != std::string::npos) {
         std::string f = s.substr(0, isplit);
         v.push_back(f);
         if (s.length() > (isplit+splitter.length())) {
            s = s.substr(isplit+splitter.length());
         } else {
            break;
         }
      } else {
         if (! s.empty()) {
            v.push_back(s);
            break;
         }
      }
   }
   return v;
}


// The residues of cid in st with an atom within d of an atom of cidNeighbours in stNeighbours (or, with
// excl, those without): "A/12||A/45". stNeighbours may be another structure: the residues of a protein
// near a ligand that is a molecule of its own (a docked pose).
inline std::string cidToNeighboursCidAcross(gemmi::Structure &st, const std::string &cid, gemmi::Structure &stNeighbours, const std::string &cidNeighbours, float d, bool excl){

    auto splitNeighboursCid = split_string(cidNeighbours, "||");
    auto splitCid = split_string(cid, "||");

    auto d2 = d*d;

    auto distsq = [](const gemmi::Atom &a1, const gemmi::Atom &a2){
        return (a1.pos.x-a2.pos.x)*(a1.pos.x-a2.pos.x) + (a1.pos.y-a2.pos.y)*(a1.pos.y-a2.pos.y) + (a1.pos.z-a2.pos.z)*(a1.pos.z-a2.pos.z);
    };

    std::string sel_str = "";

    std::vector<gemmi::Atom> atoms;

    for(const auto &_neighboursCid : splitNeighboursCid){
        gemmi::Selection sel2(_neighboursCid);
        for(auto m: sel2.models(stNeighbours)){
            for(auto c: sel2.chains(m)){
                for(auto r: sel2.residues(c)){
                    for(auto a: sel2.atoms(r)){
                        atoms.push_back(a);
                    }
                }
            }
        }
    }

    for(const auto &_cid : splitCid){
        gemmi::Selection sel(_cid);
        for(auto m: sel.models(st)){
            for(auto c: sel.chains(m)){
                for(auto r: sel.residues(c)){
                    auto num = r.seqid.num;
                    bool found_residue = false;
                    if(num.has_value()){
                        for(auto a: sel.atoms(r)){
                            for(auto a2:atoms){
                                if(distsq(a,a2)<d2){
                                    found_residue = true;
                                    break;
                                }
                            }
                            if(found_residue) break;
                        }
                        if(found_residue!=excl) sel_str += c.name + "/" + std::to_string(num.value) + "||";
                    }
                }
            }
        }
    }

    if(sel_str.length()>2)
        return sel_str.substr(0,sel_str.length()-2);

    return "";

}

// The same, the neighbours in the same structure
inline std::string cidToNeighboursCid(gemmi::Structure &st, const std::string &cid, const std::string &cidNeighbours, float d, bool excl){
    return cidToNeighboursCidAcross(st, cid, st, cidNeighbours, d, excl);
}

inline std::vector<CompoundInfo> parse_mon_lib_list_cif(const std::string &data) {
    gemmi::cif::Document doc = gemmi::cif::read_string(data);
    gemmi::cif::Block block = doc.blocks[1];
    gemmi::cif::Item item = block.items[0];
    gemmi::cif::Table table = block.item_as_table(item);
    std::vector<CompoundInfo> result;
    for (const auto& row : table) {
        CompoundInfo compound;
        compound.three_letter_code = row.value_at(0);
        compound.name = row.value_at(2);
        result.push_back(std::move(compound));
    }
    return result;
}

struct LigandDictInfo {
    std::string comp_id;
    std::string dict_contents;
};

inline std::vector<LigandDictInfo> parse_ligand_dict_info(const std::string &data) {
    std::vector<LigandDictInfo> result;
    gemmi::cif::Document doc = gemmi::cif::read_string(data);
    for (const auto& block : doc.blocks) {
        if (block.name != "comp_list") {
            LigandDictInfo ligandDict;
            const size_t pos = block.name.find("comp_");
            if (pos != std::string::npos) {
                ligandDict.comp_id = block.name.substr(pos + 5);
            } else {
                ligandDict.comp_id =  block.name;
            }
            std::ostringstream oss;
            gemmi::cif::write_cif_block_to_stream(oss, block);
            ligandDict.dict_contents = oss.str();
            result.push_back(ligandDict);
        }
    }
    return result;
}

inline std::vector<int> get_nearest_image_pbc_shift(const gemmi::NearestImage &ni){
    std::vector<int> ret;
    ret.push_back(ni.pbc_shift[0]);
    ret.push_back(ni.pbc_shift[1]);
    ret.push_back(ni.pbc_shift[2]);
    return ret;
}

inline int count_residues_in_selection(const gemmi::Structure &Structure, const gemmi::Selection &Selection) {
    int result = 0;
    for (const auto& model : Structure.models) {
        if (!Selection.matches(model)) continue;
        for (const auto& chain : model.chains) {
            if (!Selection.matches(chain)) continue;
            for (const auto& residue : chain.residues) {
                if (Selection.matches(residue)) result += 1;
            }
        }
    }
    return result;
}

inline gemmi::Structure remove_selected_residues(const gemmi::Structure &Structure, const gemmi::Selection &Selection) {
    auto new_structure = Structure;
    for (auto modelIndex = 0; modelIndex < Structure.models.size(); modelIndex++) {
        const auto& model = Structure.models[modelIndex];
        if (!Selection.matches(model)) continue;
        for (auto chainIndex = 0; chainIndex < Structure.models[modelIndex].chains.size(); chainIndex++) {
            const auto& chain = Structure.models[modelIndex].chains[chainIndex];
            if (!Selection.matches(chain)) continue;
            gemmi::vector_remove_if(new_structure.models[modelIndex].chains[chainIndex].residues, [&](const gemmi::Residue& res) { return Selection.matches(res); });
        }
    }
    new_structure.remove_empty_chains();
    return new_structure;
}

inline std::string cifDocument_as_string_with_style(const gemmi::cif::Document &doc, const gemmi::cif::Style &style) {
    std::ostringstream os;
    write_cif_to_stream(os, doc, style);
    return os.str();
}

inline std::string cifDocument_as_string_with_options(const gemmi::cif::Document &doc, const gemmi::cif::WriteOptions &opt) {
    std::ostringstream os;
    write_cif_to_stream(os, doc, opt);
    return os.str();
}

inline std::string cifDocument_as_string(const gemmi::cif::Document &doc) {
    gemmi::cif::WriteOptions opt;
    return cifDocument_as_string_with_options(doc,opt);
}

inline void cifDocument_write_file_with_style(const gemmi::cif::Document &doc, const std::string &filename, const gemmi::cif::Style &style) {
    gemmi::Ofstream os(filename);
    write_cif_to_stream(os.ref(), doc, style);
}

inline void cifDocument_write_file_with_options(const gemmi::cif::Document &doc, const std::string &filename, const gemmi::cif::WriteOptions &opt) {
    gemmi::Ofstream os(filename);
    write_cif_to_stream(os.ref(), doc, opt);
}

inline void cifDocument_write_file(const gemmi::cif::Document &doc, const std::string &filename) {
    gemmi::cif::WriteOptions opt;
    cifDocument_write_file_with_options(doc,filename,opt);
}

inline gemmi::Structure remove_non_selected_atoms(const gemmi::Structure &Structure, const gemmi::Selection &Selection) {
    auto new_structure = Structure;
    gemmi::vector_remove_if(new_structure.models, [&](const gemmi::Model& model) { return !Selection.matches(model); });
    for (auto modelIndex = 0; modelIndex < new_structure.models.size(); modelIndex++) {
        gemmi::vector_remove_if(new_structure.models[modelIndex].chains, [&](const gemmi::Chain& chain) { return !Selection.matches(chain); });
        for (auto chainIndex = 0; chainIndex < new_structure.models[modelIndex].chains.size(); chainIndex++) {
            gemmi::vector_remove_if(new_structure.models[modelIndex].chains[chainIndex].residues, [&](const gemmi::Residue& res) { return !Selection.matches(res); });
            for (auto residueIndex = 0; residueIndex < new_structure.models[modelIndex].chains[chainIndex].residues.size(); residueIndex++) {
                gemmi::vector_remove_if(new_structure.models[modelIndex].chains[chainIndex].residues[residueIndex].atoms, [&](const gemmi::Atom& atom) { return !Selection.matches(atom); });
            }
        }
    }
    new_structure.remove_empty_chains();
    return new_structure;
}

inline void set_cif_item_pair(gemmi::cif::Item &item, const gemmi::cif::Pair pair){ item.pair = pair; }
inline void set_cif_item_loop(gemmi::cif::Item &item, const gemmi::cif::Loop &loop){ item.loop = loop; }
inline void set_cif_item_frame(gemmi::cif::Item &item, const gemmi::cif::Block &frame){ item.frame = frame; }
inline gemmi::cif::Pair get_cif_item_pair(const gemmi::cif::Item &item){ return item.pair; }
inline gemmi::cif::Loop get_cif_item_loop(const gemmi::cif::Item &item){ return item.loop; }
inline gemmi::cif::Block get_cif_item_frame(const gemmi::cif::Item &item){ return item.frame; }

inline std::string get_spacegroup_hm(const gemmi::SpaceGroup &sg){ return std::string(sg.hm); }
inline std::string get_spacegroup_hall(const gemmi::SpaceGroup &sg){ return std::string(sg.hall); }
inline std::string get_spacegroup_qualifier(const gemmi::SpaceGroup &sg){ return std::string(sg.qualifier); }
inline std::string get_element_name_as_string(const gemmi::Element &el){ return std::string(el.name()); }
inline std::string get_element_upper_name_as_string(const gemmi::Element &el){ return std::string(el.uname()); }

template<typename T, typename C>
C& add_item(T& container, C child, int pos) {
  if ((size_t) pos > container.size()) pos = (int) container.size();
  return *container.insert(container.begin() + pos, std::move(child));
}

template<typename P, typename C>
C& add_child(P& parent, C child, int pos) {
  return add_item(parent.children(), std::move(child), pos);
}

inline std::map<std::string,std::string> residueCodesThreeToOne = {
    {"ALA","A"},{"ARG","R"},{"ASN","N"},{"ASP","D"},{"CYS","C"},
    {"GLN","Q"},{"GLU","E"},{"GLY","G"},{"HIS","H"},{"ILE","I"},
    {"LEU","L"},{"LYS","K"},{"MET","M"},{"PHE","F"},{"PRO","P"},
    {"SER","S"},{"THR","T"},{"TRP","W"},{"TYR","Y"},{"VAL","V"},{"UNK","X"},
};

inline std::map<std::string,std::string> nucleotideCodesThreeToOne = {
    {"A","A"},{"T","T"},{"G","G"},{"C","C"},{"U","U"},{"N","N"},{"I","I"},
    {"DT","T"},{"DG","G"},{"DC","C"},{"DA","A"},{"DU","U"},
    {"ADE","A"},{"THY","T"},{"GUA","G"},{"CYT","C"},{"URA","U"},{"PSU","U"},
    {"UNKOWN","X"},{"UNK","X"},{"MISSING","-"}
};

inline void cif_parse_string(gemmi::cif::Document& doc, const std::string& data) {
  tao::pegtl::memory_input<> in(data, "string");
  gemmi::cif::parse_input(doc, in);
}

inline int guess_coord_data_format(const std::string &file_contents) {
    char *c_data = (char *)file_contents.c_str();
    size_t size = file_contents.length();
    const char* end = c_data + size;
    gemmi::CoorFormat coor_format = gemmi::coor_format_from_content(c_data, end);
    return int(coor_format);
}

struct SequenceResInfo { int resNum; std::string resCode; std::string cid; };

struct SequenceEntry {
    int type;
    std::string name;
    std::string chain;
    std::vector<SequenceResInfo> sequence;
};

inline std::vector<SequenceEntry> get_sequence_info(const gemmi::Structure &Structure, const std::string &mol_name){
    std::vector<SequenceEntry> sequences;
    auto structure_copy = Structure;
    gemmi::remove_ligands_and_waters(structure_copy);
    structure_copy.remove_empty_chains();
    for (const auto& model : structure_copy.models) {
        for (const auto& chain : model.chains) {
            std::vector<SequenceResInfo> currentSequence;
            const auto polymerType = gemmi::check_polymer_type(chain.get_polymer());
            for (const auto& residue : chain.residues) {
                SequenceResInfo seq_entry;
                seq_entry.resNum = std::stoi(residue.seqid.str());
                seq_entry.cid = "//"+chain.name+"/"+residue.seqid.str()+"("+residue.name+")/";
                if(polymerType==gemmi::PolymerType::Dna||polymerType==gemmi::PolymerType::Rna||polymerType==gemmi::PolymerType::DnaRnaHybrid){
                    seq_entry.resCode = nucleotideCodesThreeToOne[residue.name];
                } else {
                    seq_entry.resCode = residueCodesThreeToOne[residue.name];
                }
                currentSequence.push_back(std::move(seq_entry));
            }
            if (currentSequence.size() > 0) {
                SequenceEntry seq_entry;
                seq_entry.name = mol_name + "_" + chain.name;
                seq_entry.chain = chain.name;
                seq_entry.sequence = currentSequence;
                seq_entry.type = int(polymerType);
                sequences.push_back(std::move(seq_entry));
            }
        }
    }
    return sequences;
}

struct ResidueBFactorInfo { std::string cid; float normalised_bFactor; float bFactor; };
struct LigandInfo { std::string resName; std::string chainName; std::string resNum; std::string modelName; std::string cid; };

struct AtomInfo {
    double x; double y; double z;
    float charge; std::string element; std::string symbol;
    float tempFactor; float occupancy; int serial; std::string name;
    bool has_altloc; std::string alt_loc;
    std::string mol_name; std::string chain_id; std::string res_no; std::string res_name; std::string label;
};

inline bool selection_vector_matches_model(const std::vector<gemmi::Selection> &v, const gemmi::Model &m) { for (const auto& s:v) if(s.matches(m)) return true; return false; }
inline bool selection_vector_matches_chain(const std::vector<gemmi::Selection> &v, const gemmi::Chain &c) { for (const auto& s:v) if(s.matches(c)) return true; return false; }
inline bool selection_vector_matches_residue(const std::vector<gemmi::Selection> &v, const gemmi::Residue &r) { for (const auto& s:v) if(s.matches(r)) return true; return false; }
inline bool selection_vector_matches_atom(const std::vector<gemmi::Selection> &v, const gemmi::Atom &a) { for (const auto& s:v) if(s.matches(a)) return true; return false; }

inline std::vector<gemmi::Selection> parse_multi_cid_selections(const std::string &cids) {
    std::vector<gemmi::Selection> selections_vec;
    if (!cids.empty()) {
        std::istringstream stream(cids);
        std::string token;
        while (std::getline(stream, token, '|')) {
            if (!token.empty()) selections_vec.push_back(gemmi::Selection(token));
        }
    }
    return selections_vec;
}

inline std::vector<std::pair<int, int>> get_consecutive_ranges_gemmi(const std::vector<int> &numbers) {
    std::vector<int> numbers_vec = numbers;
    std::sort(numbers_vec.begin(), numbers_vec.end());
    std::vector<std::pair<int, int>> ranges;
    if (!numbers_vec.empty()) {
        int start = numbers_vec[0], end = numbers_vec[0];
        for (int i = 1; i < (int)numbers_vec.size(); i++) {
            if (numbers_vec[i] == end + 1) { end = numbers_vec[i]; }
            else { ranges.push_back({start, end}); start = numbers_vec[i]; end = numbers_vec[i]; }
        }
        ranges.push_back({start, end});
    }
    return ranges;
}

inline std::vector<std::string> get_non_selected_cids(const gemmi::Structure &Structure, const std::string &cids) {
    std::vector<gemmi::Selection> selections_vec = parse_multi_cid_selections(cids);
    std::vector<std::string> result;
    auto structure_copy = Structure;
    for (const auto& selection : selections_vec) structure_copy = remove_selected_residues(structure_copy, selection);
    for (const auto& model : structure_copy.models) {
        if (!selection_vector_matches_model(selections_vec, model)) { result.push_back("/" + std::to_string(model.num) + "//"); continue; }
        // One answer per chain name. A chain is often in several parts (gemmi reads a file's polymer, ligands and
        // waters of one chain as separate chains of the same name): the answer must not depend on that.
        std::vector<std::string> chain_names;
        for (const auto& chain : model.chains)
            if (std::find(chain_names.begin(), chain_names.end(), chain.name) == chain_names.end()) chain_names.push_back(chain.name);
        for (const auto& chain_name : chain_names) {
            bool selected = false;
            std::vector<int> resNums;
            for (const auto& chain : model.chains) {
                if (chain.name != chain_name) continue;
                if (selection_vector_matches_chain(selections_vec, chain)) selected = true;
                for (const auto& residue : chain.residues) resNums.push_back(*residue.seqid.num);
            }
            if (!selected) { result.push_back("/" + std::to_string(model.num) + "/" + chain_name + "/"); continue; }
            for (const auto& r : get_consecutive_ranges_gemmi(resNums)) result.push_back("/" + std::to_string(model.num) + "/" + chain_name + "/" + std::to_string(r.first) + "-" + std::to_string(r.second));
        }
    }
    return result;
}

inline std::vector<ResidueBFactorInfo> get_structure_bfactors(const gemmi::Structure &Structure) {
    std::vector<float> bfactor_vec;
    std::vector<std::string> cid_vec;
    for (const auto& model : Structure.models)
        for (const auto& chain : model.chains)
            for (const auto& residue : chain.residues) {
                cid_vec.push_back("/" + std::to_string(model.num) + "/" + chain.name + "/" + residue.seqid.str() +"(" + residue.name + ")/*");
                float bFactor = 0.0;
                for (const auto& atom : residue.atoms) bFactor += atom.b_iso;
                bFactor /= residue.atoms.size();
                bfactor_vec.push_back(bFactor);
            }
    auto minMax = std::minmax_element(bfactor_vec.begin(), bfactor_vec.end());
    float minBFactor = *minMax.first, maxBFactor = *minMax.second, range = maxBFactor - minBFactor;
    std::vector<ResidueBFactorInfo> res_bfactor_info_vec;
    for (int i = 0; i < (int)bfactor_vec.size(); i++) {
        ResidueBFactorInfo info;
        info.cid = cid_vec[i]; info.bFactor = bfactor_vec[i];
        info.normalised_bFactor = 100.0f * ((bfactor_vec[i] - minBFactor) / range);
        res_bfactor_info_vec.push_back(info);
    }
    return res_bfactor_info_vec;
}

inline std::vector<LigandInfo> get_ligand_info_for_structure(const gemmi::Structure &Structure) {
    std::vector<LigandInfo> ligand_info_vec;
    for (const auto& model : Structure.models)
        for (const auto& chain : model.chains) {
            const auto ligands = chain.get_ligands();
            for (const auto& ligand : ligands) {
                LigandInfo info;
                info.resName = ligand.name; info.resNum = ligand.seqid.str();
                info.cid = "/" + std::to_string(model.num) + "/" + chain.name + "/" + ligand.seqid.str() + "(" + ligand.name + ")";
                info.chainName = chain.name; info.modelName = std::to_string(model.num);
                ligand_info_vec.push_back(info);
            }
        }
    return ligand_info_vec;
}

// Every ligand (not polymer, not water) and whether it is covalently bound to the polymer, directly or
// through other ligands (ligand-bonding.hh).
inline std::vector<ligand_bonding::ligand_t> get_ligand_bonding_for_structure(const gemmi::Structure &Structure) {
    return ligand_bonding::ligand_bonding(Structure);
}

inline std::vector<std::string> parse_multi_cids(const gemmi::Structure &Structure, const std::string &cids) {
    std::vector<std::string> result;
    std::vector<gemmi::Selection> selections_vec = parse_multi_cid_selections(cids);
    auto structure_copy = Structure;
    gemmi::remove_ligands_and_waters(structure_copy);
    structure_copy.remove_empty_chains();
    const auto& model = structure_copy.first_model();
    for (const auto& selection : selections_vec) {
        std::vector<std::string> chain_id_vec;
        if (selection.chain_ids.all) { for (const auto& chain : model.chains) chain_id_vec.push_back(chain.name); }
        else { chain_id_vec.push_back(selection.chain_ids.str()); }
        for (auto chainIndex = 0; chainIndex < chain_id_vec.size(); chainIndex++) {
            if (!selection.from_seqid.empty()) {
                if (selection.to_seqid.empty()) { result.push_back("/" + std::to_string(model.num) + "/" + chain_id_vec[chainIndex] + "/" + selection.from_seqid.str() + "/*"); }
                else { for (auto resNum = selection.from_seqid.seqnum; resNum <= selection.to_seqid.seqnum; resNum++) result.push_back("/" + std::to_string(model.num) + "/" + chain_id_vec[chainIndex] + "/" + std::to_string(resNum) + "/*"); }
            } else {
                const auto chain = model.find_chain(chain_id_vec[chainIndex]);
                for (int ri = 0; ri < (int)chain->residues.size(); ri++) result.push_back("/" + std::to_string(model.num) + "/" + chain->name + "/" + chain->residues[ri].seqid.str() + "/*");
            }
        }
    }
    return result;
}

inline std::vector<AtomInfo> get_atom_info_for_selection(const gemmi::Structure &Structure, const std::string &cids, const std::string &excluded_cids) {
    std::vector<gemmi::Selection> selections_vec = parse_multi_cid_selections(cids);
    std::vector<gemmi::Selection> excluded_selections_vec = parse_multi_cid_selections(excluded_cids);
    std::vector<AtomInfo> atom_info_vec;
    auto _structure = Structure;
    for (const auto& selection : excluded_selections_vec) _structure = remove_selected_residues(_structure, selection);
    for (const auto& selection : selections_vec) {
        auto structure_copy = remove_non_selected_atoms(_structure, selection);
        for (const auto& model : structure_copy.models)
            for (const auto& chain : model.chains)
                for (const auto& residue : chain.residues)
                    for (const auto& atom : residue.atoms) {
                        AtomInfo info;
                        info.x=atom.pos.x; info.y=atom.pos.y; info.z=atom.pos.z;
                        info.charge=atom.charge; info.element=get_element_name_as_string(atom.element);
                        info.tempFactor=atom.b_iso; info.serial=atom.serial; info.name=atom.name;
                        info.occupancy=atom.occ; info.has_altloc=atom.has_altloc();
                        info.mol_name=std::to_string(model.num); info.chain_id=chain.name;
                        info.res_no=residue.seqid.str(); info.res_name=residue.name;
                        if (atom.has_altloc()) { std::string altloc_str(1, atom.altloc); info.alt_loc = altloc_str; }
                        atom_info_vec.push_back(std::move(info));
                    }
    }
    return atom_info_vec;
}

inline void GemmiSelectionRemoveSelectedResidue(gemmi::Selection &s, gemmi::Residue &r){ s.remove_selected(r); }
inline void GemmiSelectionRemoveNotSelectedResidue(gemmi::Selection &s, gemmi::Residue &r){ s.remove_not_selected(r); }

inline std::array<double, 9> Mat33ToDoubleArray(const gemmi::Mat33 &mat){
    return {mat[0][0],mat[0][1],mat[0][2],mat[1][0],mat[1][1],mat[1][2],mat[2][0],mat[2][1],mat[2][2]};
}

// JS-friendly wrappers for methods that use pointer-to-member or return unbindable types

// Metadata::has() wrappers — replace pointer-to-member with string-based dispatch
inline bool metadata_has_double_field(const gemmi::Metadata& meta, const std::string& field) {
    for (const auto& ref : meta.refinement) {
        if (field == "resolution_high" && !std::isnan(ref.resolution_high)) return true;
        if (field == "resolution_low" && !std::isnan(ref.resolution_low)) return true;
        if (field == "completeness" && !std::isnan(ref.completeness)) return true;
        if (field == "r_all" && !std::isnan(ref.r_all)) return true;
        if (field == "r_work" && !std::isnan(ref.r_work)) return true;
        if (field == "r_free" && !std::isnan(ref.r_free)) return true;
        if (field == "cc_fo_fc_work" && !std::isnan(ref.cc_fo_fc_work)) return true;
        if (field == "cc_fo_fc_free" && !std::isnan(ref.cc_fo_fc_free)) return true;
        if (field == "mean_b" && !std::isnan(ref.mean_b)) return true;
        if (field == "luzzati_error" && !std::isnan(ref.luzzati_error)) return true;
        if (field == "dpi_blow_r" && !std::isnan(ref.dpi_blow_r)) return true;
        if (field == "dpi_blow_rfree" && !std::isnan(ref.dpi_blow_rfree)) return true;
        if (field == "dpi_cruickshank_r" && !std::isnan(ref.dpi_cruickshank_r)) return true;
        if (field == "dpi_cruickshank_rfree" && !std::isnan(ref.dpi_cruickshank_rfree)) return true;
    }
    return false;
}

inline bool metadata_has_int_field(const gemmi::Metadata& meta, const std::string& field) {
    for (const auto& ref : meta.refinement) {
        if (field == "reflection_count" && ref.reflection_count != 0) return true;
        if (field == "rfree_set_count" && ref.rfree_set_count != 0) return true;
        if (field == "bin_count" && ref.bin_count != 0) return true;
    }
    return false;
}

inline bool metadata_has_string_field(const gemmi::Metadata& meta, const std::string& field) {
    for (const auto& ref : meta.refinement) {
        if (field == "id" && !ref.id.empty()) return true;
        if (field == "cross_validation_method" && !ref.cross_validation_method.empty()) return true;
        if (field == "rfree_selection_method" && !ref.rfree_selection_method.empty()) return true;
    }
    return false;
}

// Selection filter wrappers — return vectors instead of FilterProxy iterators
inline std::vector<gemmi::Model> selection_get_models(const gemmi::Selection& sel, gemmi::Structure& st) {
    std::vector<gemmi::Model> result;
    for (auto& model : st.models)
        if (sel.matches(model))
            result.push_back(model);
    return result;
}

inline std::vector<gemmi::Chain> selection_get_chains(const gemmi::Selection& sel, gemmi::Model& model) {
    std::vector<gemmi::Chain> result;
    for (auto& chain : model.chains)
        if (sel.matches(chain))
            result.push_back(chain);
    return result;
}

inline std::vector<gemmi::Residue> selection_get_residues(const gemmi::Selection& sel, gemmi::Chain& chain) {
    std::vector<gemmi::Residue> result;
    for (auto& res : chain.residues)
        if (sel.matches(res))
            result.push_back(res);
    return result;
}

inline std::vector<gemmi::Atom> selection_get_atoms(const gemmi::Selection& sel, gemmi::Residue& res) {
    std::vector<gemmi::Atom> result;
    for (auto& atom : res.atoms)
        if (sel.matches(atom))
            result.push_back(atom);
    return result;
}
