#include <iostream>
#include <string>
#include <vector>
#include <map>
#include <set>
#include <fstream>
#include <utility>
#include <cctype>
#include <cmath>

#include "gemmi/to_cif.hpp"
#include "gemmi/to_mmcif.hpp"
#include "gemmi/fstream.hpp"
#include "gemmi/cif.hpp"
#include "gemmi/small.hpp"
#include "gemmi/smcif.hpp"
#include "gemmi/model.hpp"

#include <rdkit/GraphMol/DetermineBonds/DetermineBonds.h>
#include <rdkit/GraphMol/FileParsers/FileParsers.h>
#include <rdkit/GraphMol/MolOps.h>
#include <rdkit/GraphMol/SmilesParse/SmilesWrite.h>

namespace {

    // One site of the small-molecule structure, in orthogonal coordinates
    struct site_t {
        std::string element; // upper case, as atom names and dictionaries write it
        gemmi::Position pos;
        int disorder_group;
    };

    // One molecule of the asymmetric unit: its sites, and its atoms' names
    struct fragment_t {
        std::vector<int> atoms;              // site indices
        std::string key;                     // what makes two fragments the same compound
        std::map<int, std::string> names;    // site index -> atom name
        int kind = -1;                       // index into the compounds
    };

    // A compound: one residue type, with its dictionary unless the monomer library has it
    struct compound_t {
        std::string name;
        bool library = false; // water or a lone ion: no dictionary written
        int first_fragment = -1;
        int copies = 0;
    };

    // Atom names: the element and a count per element, in the given order of sites
    std::map<int, std::string> name_atoms(const std::vector<int> &order, const std::vector<site_t> &sites) {
        std::map<int, std::string> names;
        std::map<std::string, int> counts;
        for (int index : order) {
            const std::string &element = sites[index].element;
            names[index] = element + std::to_string(++counts[element]);
        }
        return names;
    }
}

// A small-molecule CIF (e.g. from the COD) as an mmCIF of its asymmetric unit, and the restraint
// dictionary of its compounds.
//
// The molecules of the asymmetric unit are told apart by their bonds (RDKit's connectivity from the
// coordinates; bonds between different disorder groups do not count), one residue each, in chain A:
// a co-crystal is one residue per molecule. Copies of the same compound (Z' > 1) share a residue
// name and one dictionary; their atoms are named in RDKit's canonical order so that the names match.
// A compound that occurs once keeps the names in file order (element and count: C1, C2, O1...).
//
// Residue names: with one compound, the structure's name (the CIF block name); with several, that
// name and a letter (A, B...). Water is HOH and a lone ion its element (CL, NA...): those are left
// to the monomer library, without a dictionary here. When no bonds can be found, everything is one
// residue, as before the split.
std::pair<std::string,std::string> SmallMoleculeCifToMMCif(const std::string &small_molecule_cif){

    gemmi::cif::Document doc = gemmi::cif::read_string(small_molecule_cif);
    gemmi::cif::Block block = doc.sole_block();
    gemmi::SmallStructure small = gemmi::make_small_structure_from_block(block);

    std::vector<site_t> sites;
    for (const auto &site : small.sites) {
        std::string element = std::string(site.element.name());
        std::transform(element.begin(), element.end(), element.begin(), ::toupper);
        sites.push_back({element, small.cell.orthogonalize(site.fract), site.disorder_group});
    }
    const int n_sites = static_cast<int>(sites.size());

    // Bonds, from the coordinates
    std::unique_ptr<RDKit::RWMol> mol;
    bool have_bonds = false;
    try {
        std::ostringstream xyz;
        xyz << n_sites << "\n\n";
        for (const auto &site : sites) xyz << site.element << " " << site.pos.x << " " << site.pos.y << " " << site.pos.z << "\n";
        mol = RDKit::v2::FileParsers::MolFromXYZBlock(xyz.str());
        RDKit::determineConnectivity(*mol);
        // A bond between two different disorder groups is not one
        std::vector<std::pair<unsigned int, unsigned int>> across;
        for (const auto bond : mol->bonds()) {
            const int d1 = sites[bond->getBeginAtomIdx()].disorder_group;
            const int d2 = sites[bond->getEndAtomIdx()].disorder_group;
            if (d1 != d2 && d1 != 0 && d2 != 0) across.push_back({bond->getBeginAtomIdx(), bond->getEndAtomIdx()});
        }
        for (const auto &[a1, a2] : across) mol->removeBond(a1, a2);
        have_bonds = mol->getNumAtoms() == static_cast<unsigned int>(n_sites);
    } catch (...) {
        have_bonds = false;
    }

    // The molecules: connected fragments, or everything as one
    std::vector<fragment_t> fragments;
    if (have_bonds) {
        std::vector<std::vector<int>> frags;
        RDKit::MolOps::getMolFrags(*mol, frags);
        for (auto &frag : frags) {
            std::sort(frag.begin(), frag.end());
            fragments.push_back({frag});
        }
    } else {
        fragment_t all;
        for (int i = 0; i < n_sites; i++) all.atoms.push_back(i);
        fragments.push_back(all);
    }
    std::sort(fragments.begin(), fragments.end(), [](const fragment_t &f1, const fragment_t &f2) { return f1.atoms.front() < f2.atoms.front(); });

    // What compound each fragment is: water, a lone ion, or by its canonical SMILES
    std::vector<std::vector<int>> canonical_orders(fragments.size());
    for (size_t i = 0; i < fragments.size(); i++) {
        fragment_t &fragment = fragments[i];
        int heavy = 0;
        int oxygens = 0;
        std::string heavy_element;
        for (int index : fragment.atoms) {
            if (sites[index].element == "H" || sites[index].element == "D") continue;
            heavy++;
            heavy_element = sites[index].element;
            if (sites[index].element == "O") oxygens++;
        }
        if (have_bonds && heavy == 1 && oxygens == 1 && fragment.atoms.size() <= 3) {
            fragment.key = "water";
        } else if (have_bonds && heavy == 1 && fragment.atoms.size() == 1) {
            fragment.key = "ion:" + heavy_element;
        } else if (have_bonds) {
            fragment.key = RDKit::MolFragmentToSmiles(*mol, fragment.atoms);
            std::vector<unsigned int> order;
            if (mol->getPropIfPresent(RDKit::common_properties::_smilesAtomOutputOrder, order))
                canonical_orders[i] = std::vector<int>(order.begin(), order.end());
        } else {
            fragment.key = "all";
        }
    }

    // The compounds, in order of first appearance
    std::vector<compound_t> compounds;
    std::map<std::string, int> compound_of_key;
    for (size_t i = 0; i < fragments.size(); i++) {
        fragment_t &fragment = fragments[i];
        auto found = compound_of_key.find(fragment.key);
        if (found == compound_of_key.end()) {
            compound_t compound;
            compound.first_fragment = static_cast<int>(i);
            if (fragment.key == "water") {
                compound.name = "HOH";
                compound.library = true;
            } else if (fragment.key.rfind("ion:", 0) == 0) {
                compound.name = fragment.key.substr(4);
                compound.library = true;
            }
            compounds.push_back(compound);
            found = compound_of_key.emplace(fragment.key, static_cast<int>(compounds.size()) - 1).first;
        }
        fragment.kind = found->second;
        compounds[found->second].copies++;
    }
    // Names of the generated compounds: the structure's name, and a letter when there are several
    int n_generated = 0;
    for (const auto &compound : compounds) if (!compound.library) n_generated++;
    int letter = 0;
    for (auto &compound : compounds) {
        if (compound.library) continue;
        if (n_generated == 1) {
            compound.name = small.name;
        } else {
            compound.name = small.name + (letter < 26 ? std::string(1, static_cast<char>('A' + letter)) : std::to_string(letter + 1));
            letter++;
        }
    }

    // Atom names: file order for a compound that occurs once, canonical order for copies
    for (size_t i = 0; i < fragments.size(); i++) {
        fragment_t &fragment = fragments[i];
        const bool copies = compounds[fragment.kind].copies > 1 && canonical_orders[i].size() == fragment.atoms.size();
        fragment.names = name_atoms(copies ? canonical_orders[i] : fragment.atoms, sites);
    }

    // The coordinates: one residue per molecule, in chain A
    gemmi::Structure st2;
    gemmi::Model m(1);
    gemmi::Chain c("A");
    int serial = 0;
    for (size_t i = 0; i < fragments.size(); i++) {
        const fragment_t &fragment = fragments[i];
        gemmi::Residue r;
        r.name = compounds[fragment.kind].name;
        r.seqid = gemmi::SeqId(static_cast<int>(i) + 1, ' ');
        r.label_seq = static_cast<int>(i) + 1;
        for (int index : fragment.atoms) {
            gemmi::Atom atom;
            atom.pos = sites[index].pos;
            atom.element = gemmi::Element(sites[index].element);
            atom.name = fragment.names.at(index);
            atom.serial = ++serial;
            r.atoms.push_back(atom);
        }
        c.residues.push_back(r);
    }
    m.chains.push_back(c);
    st2.models.push_back(m);
    st2.cell = small.cell;
    st2.name = small.name;
    st2.spacegroup_hm = small.spacegroup_hm;

    gemmi::cif::Document doc2 = gemmi::make_mmcif_document(st2);
    gemmi::cif::Table data = doc2.sole_block().find_mmcif_category("_atom_site.");
    for (auto d : data) {
        int label_entity_id_pos = d.tab.find_column_position("label_entity_id");
        d.value_at_unsafe(label_entity_id_pos) = "1";
        int label_asym_id_pos = d.tab.find_column_position("label_asym_id");
        d.value_at_unsafe(label_asym_id_pos) = "A";
    }
    std::ostringstream s;
    gemmi::cif::write_cif_to_stream(s, doc2);
    const std::string mmcif_string = s.str();

    // The dictionary: one block per generated compound, from its first molecule
    std::ostringstream dict_output;
    dict_output << "global_\n";
    dict_output << "_lib_name         ?\n";
    dict_output << "_lib_version      ?\n";
    dict_output << "_lib_update       ?\n";
    dict_output << "# ------------------------------------------------\n";
    dict_output << "#\n";
    dict_output << "# ---   LIST OF MONOMERS ---\n";
    dict_output << "#\n";
    dict_output << "data_comp_list\n";
    dict_output << "loop_\n";
    dict_output << "_chem_comp.id\n";
    dict_output << "_chem_comp.three_letter_code\n";
    dict_output << "_chem_comp.name\n";
    dict_output << "_chem_comp.group\n";
    dict_output << "_chem_comp.number_atoms_all\n";
    dict_output << "_chem_comp.number_atoms_nh\n";
    dict_output << "_chem_comp.desc_level\n";
    for (const auto &compound : compounds) {
        if (compound.library) continue;
        const fragment_t &fragment = fragments[compound.first_fragment];
        int n_heavy = 0;
        for (int index : fragment.atoms) if (sites[index].element != "H") n_heavy++;
        // desc_level M: a minimal description, atoms and bonds only. Not restraints to refine with.
        dict_output << compound.name << "      " << compound.name << " 'UNKNOWN LIGAND                      ' non-polymer        "
                    << fragment.atoms.size() << " " << n_heavy << " M\n";
    }
    dict_output << "# ------------------------------------------------------\n";
    dict_output << "# ------------------------------------------------------\n";
    dict_output << "#\n";
    dict_output << "# --- DESCRIPTION OF MONOMERS ---\n";
    dict_output << "#\n";

    for (const auto &compound : compounds) {
        if (compound.library) continue;
        const fragment_t &fragment = fragments[compound.first_fragment];
        const std::set<int> in_fragment(fragment.atoms.begin(), fragment.atoms.end());

        dict_output << "data_comp_" << compound.name << "\n";
        dict_output << "#\n";
        dict_output << "loop_\n";
        dict_output << "_chem_comp_atom.comp_id\n";
        dict_output << "_chem_comp_atom.atom_id\n";
        dict_output << "_chem_comp_atom.type_symbol\n";
        dict_output << "_chem_comp_atom.type_energy\n";
        dict_output << "_chem_comp_atom.charge\n";
        dict_output << "_chem_comp_atom.x\n";
        dict_output << "_chem_comp_atom.y\n";
        dict_output << "_chem_comp_atom.z\n";
        for (int index : fragment.atoms) {
            const site_t &site = sites[index];
            const float charge = 0.0; //FIXME Small molecules have a signed char charge
            dict_output << compound.name << "           " << fragment.names.at(index) << " " << site.element << " " << site.element << " " << charge
                        << " " << static_cast<float>(site.pos.x) << " " << static_cast<float>(site.pos.y) << " " << static_cast<float>(site.pos.z) << "\n";
        }

        dict_output << "loop_\n";
        dict_output << "_chem_comp_bond.comp_id\n";
        dict_output << "_chem_comp_bond.atom_id_1\n";
        dict_output << "_chem_comp_bond.atom_id_2\n";
        dict_output << "_chem_comp_bond.type\n";
        dict_output << "_chem_comp_bond.aromatic\n";
        dict_output << "_chem_comp_bond.value_dist\n";
        dict_output << "_chem_comp_bond.value_dist_esd\n";
        if (have_bonds) {
            for (const auto bond : mol->bonds()) {
                const int i1 = static_cast<int>(bond->getBeginAtomIdx());
                const int i2 = static_cast<int>(bond->getEndAtomIdx());
                if (!in_fragment.count(i1) || !in_fragment.count(i2)) continue;
                const double length = sites[i1].pos.dist(sites[i2].pos);
                dict_output << compound.name << "      " << fragment.names.at(i1) << " " << fragment.names.at(i2) << " SINGLE n " << length << "  0.020\n";
            }
        }
    }
    dict_output << "# ------------------------------------------------------\n";

    return std::pair<std::string,std::string>(mmcif_string, dict_output.str());
}
