#pragma once

// Shared includes, structs, and helper functions for moorhen wrappers.
// Extracted from the original monolithic moorhen-wrappers.cc.

/*
 * Copyright 2013 The Emscripten Authors.  All rights reserved.
 * Emscripten is available under two separate licenses, the MIT license and the
 * University of Illinois/NCSA Open Source License.  Both these licenses can be
 * found in the LICENSE file.
 */

#include <functional>
#include <assert.h>
#include <stdio.h>
#include <cstdio>
#include <string.h>
#include <errno.h>
#include <zlib.h>
#include <unistd.h>
#include <cmath>

#include <filesystem>
#include <complex>
#include <iostream>
#include <string>
#include <vector>
#include <map>
#include <random>
#include <ctime>
#include <cstdlib>
#include <stdexcept>
#include <fstream>
#include <utility>
#include <cctype>
#include <limits>
#include <gemmi/mmdb.hpp>
#include <gemmi/mmcif.hpp>

#include <gemmi/to_mmcif.hpp>
#include <gemmi/to_cif.hpp>
#include <gemmi/read_cif.hpp>
#include <gemmi/topo.hpp>
#include <gemmi/polyheur.hpp>

#include "xpid_moorhen/interface.h"

#include "rotarama.hpp"
#include "slicendice_cpp/kmeans.h"
#include "slicendice_cpp/agglomerative.h"
#include "slicendice_cpp/birch.h"
#include "slicendice_cpp/pae_igraph.h"
#include "Eigen/Dense"

#include "conkit/conkit_validate.h"
#include "selection-contacts.h"
#include "json/json.h"

#include <math.h>
#ifndef M_PI
#define M_PI           3.14159265358979323846
#endif

#include <emscripten.h>
#include <malloc.h>
#include <emscripten/bind.h>
#include <emscripten/val.h>

#include "geometry/residue-and-atom-specs.hh"
#include "ligand/chi-angles.hh"
#include "ligand/primitive-chi-angles.hh"
#include "ligand/rotamer.hh"
#include "api/interfaces.hh"
#include "api/molecules-container.hh"
#include "coords/Bond_lines.hh"
#include "coot-utils/atom-selection-container.hh"
#include "coot-utils/coot-coord-utils.hh"
#include "utils/coot-utils.hh"
#include "api/validation-information.hh"
#include "api/header-info.hh"
#include "coot-utils/g_triangle.hh"
#include "coot-utils/vertex.hh"
#include "coot-utils/coot-map-utils.hh"
#include "coot-utils/coot-align.hh"
#include "cremer-pople-sphere/scene.hh"

#include "mmdb2/mmdb_manager.h"
#include "clipper/core/ramachandran.h"
#include "clipper/clipper-ccp4.h"

#include "cartesian.h"
#include "geomutil.h"
#include "matrix.h"



#include "smilestopdb.h"
using namespace emscripten;

#include "privateer-wrappers.h"

#include "headers.h"

extern "C" {
void untar(FILE *a, const char *path);
}

inline bool is64bit(){
#ifdef _MOORHEN_MEMORY64_
     return true;
#else
     return false;
#endif
}

namespace moorhen {
    inline std::string validation_information_t_to_json(const coot::validation_information_t &info){
        Json::Value root;
        for (const auto &cvi : info.cviv){
            Json::Value chain_json;
            int res_idx = 0;
            for (const auto &ri : cvi.rviv) {
                Json::Value res_json;
                res_json["chainId"] = ri.residue_spec.chain_id;
                res_json["insCode"] = ri.residue_spec.ins_code;
                res_json["seqNum"] = ri.residue_spec.res_no;
                res_json["restype"] = "UNK";
                res_json["value"] = ri.function_value;
                chain_json[res_idx++] = res_json;
            }
            root[cvi.chain_id] = chain_json;
        }
        Json::StreamWriterBuilder builder;
        const std::string json_string = Json::writeString(builder, root);
        return json_string;
    }

    inline void ltrim_inplace(std::string &s, const char cht='\0') {
        s.erase(s.begin(), std::find_if(s.begin(), s.end(), [cht](unsigned char ch) {
            if(cht!='\0') {
                return ch != cht;
            } else {
                return !std::isspace(ch);
            }
        }));
    }
    inline void rtrim_inplace(std::string &s, const char cht='\0') {
        s.erase(std::find_if(s.rbegin(), s.rend(), [cht](unsigned char ch) {
            if(cht!='\0') {
                return ch != cht;
            } else {
                return !std::isspace(ch);
            }
        }).base(), s.end());
    }
    inline std::string ltrim(const std::string &s, const char cht='\0'){
        std::string s_copy = s;
        ltrim_inplace(s_copy,cht);
        return s_copy;
    }
    inline std::string rtrim(const std::string &s, const char cht='\0'){
        std::string s_copy = s;
        rtrim_inplace(s_copy,cht);
        return s_copy;
    }
    static bool ends_with(std::string_view str, std::string_view suffix) {
        return str.size() >= suffix.size() && str.compare(str.size()-suffix.size(), suffix.size(), suffix) == 0;
    }

    static bool starts_with(std::string_view str, std::string_view prefix) {
        return str.size() >= prefix.size() && str.compare(0, prefix.size(), prefix) == 0;
    }
}

struct CoordinateHeaderInfo {
    std::string title;
    std::map<std::string,std::vector<std::string>> author;
    std::map<std::string,std::vector<std::string>> journal;
    std::string software;
    std::string compound;
};

struct RamachandranInfo {
    std::string chainId;
    int seqNum;
    std::string insCode;
    std::string restype;
    double phi;
    double psi;
    bool isOutlier;
    bool is_pre_pro;
};

struct ResiduePropertyInfo {
    std::string chainId;
    int seqNum;
    std::string insCode;
    std::string restype;
    double property;
};

inline std::vector<std::string>  get_mtz_columns(const std::string& mtz_file_name){
    const char *filename_c = mtz_file_name.c_str();
    header_info hinfo((char*)filename_c);
    std::vector<std::vector<std::string> > theTypes = hinfo.GetUnsortedHeadersAndTypes();
    std::vector<std::string> shortTypes;
    for(unsigned ityp=0;ityp<theTypes.size();ityp++){
        shortTypes.push_back(theTypes[ityp][0]);
        shortTypes.push_back(theTypes[ityp][1]);
    }
    return shortTypes;

}

inline std::string clipperStringAsString(const clipper::String &s){
    return static_cast<std::string>(s);
}

inline std::vector<coot::residue_spec_t> getSecondaryStructure(mmdb::Manager *m, int imodel=1){
    /* int_user_data is an int of secondary structure as defined in MMDB:

        enum SSE_FLAG  {
          SSE_None   = 0,
          SSE_Strand = 1,
          SSE_Bulge  = 2,
          SSE_3Turn  = 3,
          SSE_4Turn  = 4,
          SSE_5Turn  = 5,
          SSE_Helix  = 6
        };
    */

    std::vector<coot::residue_spec_t> v;
    mmdb::Model *mod = m->GetModel(imodel);
    mod->CalcSecStructure(0,-1);
    int nRes;
    mmdb::Residue **resTable=NULL;
    mod->GetResidueTable(resTable,nRes);
    for(int i=0;i<nRes;i++){
        coot::residue_spec_t cid;
        cid.model_number = imodel;
        cid.chain_id = std::string(resTable[i]->GetChainID());
        cid.res_no = resTable[i]->seqNum;
        cid.ins_code = resTable[i]->insCode;
        cid.int_user_data = resTable[i]->SSE;
        v.push_back(cid);
    }
    delete [] resTable;
    return v;
}

inline CoordinateHeaderInfo get_coord_header_info(const std::string& docData, const std::string& path){

    CoordinateHeaderInfo header_info;

    char *c_data = (char *)docData.c_str();
    const size_t size = docData.length();
    auto c_path = path.c_str();

    const auto st = gemmi::read_structure_from_char_array(c_data,size,path);

    header_info.author["primary"] = st.meta.authors;
    header_info.journal["primary"] = std::vector<std::string>();

    std::vector<std::string> soft_strings;
    for(const auto& soft : st.meta.software){
        std::string soft_str = soft.name;
        if((soft.version.length()>0)||(soft.date.length()>0)){
            soft_str += " (";
            if((soft.version.length()>0)){
                soft_str += soft.version;
            }
            if((soft.version.length()>0)&&(soft.date.length()>0)){
                soft_str += ", ";
            }
            if((soft.date.length()>0)){
                soft_str += soft.date;
            }
            soft_str += ")";
        }
        soft_strings.push_back(soft_str);
    }

    if(soft_strings.size()>0){
        header_info.software = std::accumulate(++soft_strings.begin(), soft_strings.end(), soft_strings[0],
                     [](const std::string& a, const std::string& b){
                           return a + ", " + b;
                     });
    }

    auto have_compound_card = false;

    for(const auto& rem : st.raw_remarks){
        if (rem.rfind("REMARK 400", 0) == 0) {
            const auto rem_copy = moorhen::rtrim(rem);
            const auto len = std::string("REMARK 400").length();
            if((!have_compound_card) && (rem_copy.length()==len)){
                continue;
            }
            if(rem_copy==std::string("REMARK 400 COMPOUND")){
                have_compound_card = true;
                continue;
            }
            header_info.compound += moorhen::ltrim(rem_copy.substr(len))+"\n";
        }
    }

    for(const auto& kv : st.info){
        if(kv.first=="_struct.title"){
            header_info.title = kv.second;
            break;
        }
    }

    if(moorhen::ends_with(path,"cif")){
        auto doc = gemmi::cif::read_string(docData);
        for (gemmi::cif::Block& block : doc.blocks){

            if(block.find_loop_item("_citation_author.citation_id")){
                header_info.author.clear();
                auto& loop = block.find_loop_item("_citation_author.citation_id")->loop;
                for(const auto& row : block.find_mmcif_category("_citation_author.")){
                    if(row.size()==loop.tags.size()){
                        auto id_pos = std::find(loop.tags.begin(), loop.tags.end(), "_citation_author.citation_id");
                        auto name_pos = std::find(loop.tags.begin(), loop.tags.end(), "_citation_author.name");
                        if(id_pos != loop.tags.end() && name_pos != loop.tags.end()){
                            auto pos_index = std::distance(loop.tags.begin(), id_pos);
                            //if(row[pos_index]=="primary"){
                            if(header_info.author.count(row[pos_index])==0)
                                header_info.author[row[pos_index]] = std::vector<std::string>();
                            auto name_index = std::distance(loop.tags.begin(), name_pos);
                            header_info.author[row[pos_index]].push_back(moorhen::rtrim(moorhen::ltrim(row[name_index],'\''),'\''));
                            //}
                        }
                    }
                }
            }

            if(block.find_loop_item("_citation.id")){
                auto& loop = block.find_loop_item("_citation.id")->loop;
                for(const auto& row : block.find_mmcif_category("_citation.")){
                    if(row.size()==loop.tags.size()){
                        auto pos = std::find(loop.tags.begin(), loop.tags.end(), "_citation.id");
                        if(pos != loop.tags.end()){
                            auto index = std::distance(loop.tags.begin(), pos);
                            //if(row[index]=="primary"){
                            if(header_info.journal.count(row[index])==0)
                                header_info.journal[row[index]] = std::vector<std::string>();
                            int ipos=0;
                            for(const auto& s : row){
                                if(s!="?"){
                                    header_info.journal[row[index]].push_back(loop.tags[ipos].substr(std::string("_citation.").length())+":"+std::string((40-loop.tags[ipos].length()),' ')+moorhen::rtrim(moorhen::ltrim(s,'\''),'\''));
                                }
                                ipos++;
                            }
                            //}
                        }
                    }
                }
            } else {
                header_info.journal["primary"] = std::vector<std::string>();
                for(const auto& item : block.items){
                    if (item.type == gemmi::cif::ItemType::Pair){
                        if(moorhen::starts_with(item.pair[0],"_citation.")){
                            if(item.pair[1]!="?"){
                                header_info.journal["primary"].push_back(item.pair[0].substr(std::string("_citation.").length())+":"+std::string((40-item.pair[0].length()),' ')+moorhen::rtrim(moorhen::ltrim(item.pair[1],'\''),'\''));
                            }
                        }
                    }
                }
            }
            for(const auto& item : block.items){
                if (item.type == gemmi::cif::ItemType::Pair){
                    if(item.pair[0]=="_pdbx_entry_details.compound_details"){
                        const auto trimmed = moorhen::rtrim(moorhen::ltrim(item.pair[1],'\''),'\'');
                        if(trimmed != "?"){
                            header_info.compound += trimmed;
                        }
                    }
                }
            }
        }
    }

    return header_info;

}


inline std::map<std::string,std::vector<coot::simple_rotamer> > getRotamersMap(){

    std::map<std::string,std::vector<coot::simple_rotamer> > all_rots;

    std::vector<std::string> rotamerAcids = {"VAL","PRO","SER","THR","LEU","ILE","CYS","ASP","GLU","ASN","GLN","ARG","LYS","MET","MSE","HIS","PHE","TYR","TRP"};

    coot::rotamer rot(0);

    for(unsigned ia=0;ia<rotamerAcids.size();ia++){
        std::vector<coot::simple_rotamer> rots =  rot.get_rotamers(rotamerAcids[ia], 0.001);
        all_rots[rotamerAcids[ia]] = rots;
    }

    return all_rots;
}

/*
//Next 2 are test functions.
inline void TakeStringIntPairVector(const std::vector<std::pair<std::string, unsigned int> > &theVec){
    for(auto el : theVec){
        std::cout << el.first << " " << el.second << std::endl;
    }
}

inline void TakeColourMap(const std::map<unsigned int, std::array<float, 3>> &theMap){
    for(auto el : theMap){
        std::cout << el.first << " " << el.second[0] << " " << el.second[1] << " " << el.second[2] << std::endl;
    }
}
*/

/*
*/

struct moorhen_hbond {
      int hb_hydrogen; // McDonald and Thornton H-bond algorithm

      double angle_1;  // degrees
      double angle_2;
      double angle_3;
      double dist;  // H-bond length
      bool ligand_atom_is_donor; // for use when hb_hydrogen is NULL -
                                 // no hydrogens in H-bond analysis.
      bool hydrogen_is_ligand_atom;
      bool bond_has_hydrogen_flag;

      struct moorhen_hbond_atom {
          int serial;
          double x, y, z;
          double charge, occ, b_iso;
          std::string element;
          std::string name;
          int model;
          std::string chain;
          int resNum;
          std::string residueName;
          std::string altLoc;
      };

      moorhen_hbond_atom donor;
      moorhen_hbond_atom acceptor;
      moorhen_hbond_atom donor_neigh;
      moorhen_hbond_atom acceptor_neigh;

};

struct PickableMesh {
    coot::simple_mesh_t mesh;
    std::vector<std::vector<unsigned>> point_triangles;
    std::vector<std::array<float,3>> pick_points;
    std::vector<unsigned> influence_index_offsets;
    std::vector<unsigned> influence_point_indexes;
    std::vector<float> influence_weights;
};

std::pair<coot::simple_mesh_t,std::vector<std::vector<std::pair<unsigned,float>>>> GenerateMoorhenMetaBallsCootInstancedMesh(const coot::instanced_mesh_t &spheres_mesh, float gridSize, float r, float isoLevel, int n_threads=4);

coot::instanced_mesh_t DrawSugarBlocks(mmdb::Manager *molHnd, const std::string &cid_str);
void SetGlycoBlocksSymbolTable(int table);
void SetGlycoBlocksPrivateerNameHook(std::function<std::string(const std::string&)> hook);
#include "bloboids.hh"
#include "smooth-surface.hh"
bool isSugar(const std::string &resName);

// Heap usage for leak hunting (see baby-gru/tests/e2e/worker-memory.spec.ts). A free function,
// so it can be called on the worker's module and on the main thread's alike. wasm memory only
// ever grows, so its size is the peak; mallinfo is what is allocated right now, which is what
// has to come back down after an operation.
inline std::string get_heap_stats_json() {
    struct mallinfo info = mallinfo();
    const unsigned long long wasm_bytes = (unsigned long long) __builtin_wasm_memory_size(0) * 65536ULL;
    return "{\"wasm_memory_bytes\":" + std::to_string(wasm_bytes)
        + ",\"arena_bytes\":" + std::to_string((unsigned long long) info.arena)
        + ",\"in_use_bytes\":" + std::to_string((unsigned long long) info.uordblks)
        + ",\"free_bytes\":" + std::to_string((unsigned long long) info.fordblks)
        + ",\"mmap_bytes\":" + std::to_string((unsigned long long) info.hblkhd) + "}";
}

class molecules_container_js : public molecules_container_t {
    private:
        // See save_and_clear_residue_secondary_structure.
        std::map<int, std::vector<std::pair<mmdb::Residue *, int> > > saved_residue_sse;
    public:
        explicit molecules_container_js(bool verbose=true) : molecules_container_t(verbose) {
        }

        // Test hooks for Moorhen's command error handling (see
        // baby-gru/tests/e2e/coot-command-errors.spec.ts). They always fail, so the
        // worker and command centre error paths can be exercised end to end.
        int debug_throw_exception(const std::string &message) {
            throw std::runtime_error(message);
        }
        // abort() compiles to a wasm `unreachable` trap, which reaches JS as a RuntimeError.
        int debug_abort() {
            abort();
        }

        // The map over one whole unit cell, every symmetry copy filled in, for contouring on
        // the GPU (Moorhen's WebGPU map contours). A box anywhere then just wraps around the
        // cell. For an EM map the cell is the box.
        //
        // Returns [nu, nv, nw, the 3x3 fractional-to-orthogonal matrix row by row, is EM (0/1)],
        // then, for an EM map read from a file (or made from one), the grid points its data
        // covered: first u, v, w and one past the last u, v, w (the xmap is periodic and cannot
        // say: EMD-5524 is 288 points from -144). An empty vector if imol is not a map.
        std::vector<double> get_map_unit_cell_grid_info(int imol) {
            std::vector<double> info;
            if (!is_valid_map_molecule(imol)) return info;
            const clipper::Xmap<float> &xmap = (*this)[imol].xmap;
            const clipper::Grid_sampling &gs = xmap.grid_sampling();
            info.push_back(gs.nu());
            info.push_back(gs.nv());
            info.push_back(gs.nw());
            const clipper::Mat33<> orth = xmap.cell().matrix_orth();
            for (int i = 0; i < 3; i++)
                for (int j = 0; j < 3; j++)
                    info.push_back(orth(i, j));
            info.push_back(is_EM_map(imol) ? 1.0 : 0.0);
            const std::pair<bool, clipper::Grid_range> range = (*this)[imol].get_map_data_range();
            if (range.first && is_EM_map(imol)) {
                const clipper::Coord_grid g0 = range.second.min(), g1 = range.second.max();
                for (int i = 0; i < 3; i++) info.push_back(g0[i]);
                for (int i = 0; i < 3; i++) info.push_back(g1[i] + 1);
            }
            return info;
        }

        // Fills `out`, a Float32Array of nu * nv * nw, with the map values at every grid point
        // of the unit cell: index (w * nv + v) * nu + u. A plane at a time, so that the copy
        // in WASM memory stays small.
        void get_map_unit_cell_grid(int imol, const emscripten::val &out) {
            if (!is_valid_map_molecule(imol)) return;
            const clipper::Xmap<float> &xmap = (*this)[imol].xmap;
            const clipper::Grid_sampling &gs = xmap.grid_sampling();
            const int nu = gs.nu(), nv = gs.nv(), nw = gs.nw();
            std::vector<float> plane(size_t(nu) * size_t(nv));
            clipper::Xmap_base::Map_reference_coord iw(xmap, clipper::Coord_grid(0, 0, 0));
            for (int w = 0; w < nw; w++, iw.next_w()) {
                clipper::Xmap_base::Map_reference_coord iv = iw;
                size_t k = 0;
                for (int v = 0; v < nv; v++, iv.next_v()) {
                    clipper::Xmap_base::Map_reference_coord iu = iv;
                    for (int u = 0; u < nu; u++, iu.next_u()) plane[k++] = xmap[iu];
                }
                emscripten::val view{ emscripten::typed_memory_view(plane.size(), plane.data()) };
                out.call<void>("set", view, double(size_t(w) * plane.size()));
            }
        }

        // Each residue's secondary structure (SSE) belongs to the molecule and stays between M2T
        // draws. CALC_SECONDARY_STRUCTURE recalculates it (CalcSecStructure resets every residue
        // first), but USE_HEADER_INFO only adds the header's helices and strands to what is there
        // and DONT_USE leaves it as it is - so after a calculated ribbon, both drew the calculated
        // secondary structure (and Coot's worm, a DONT_USE Ribbon, the ribbon's helices). These
        // clear every residue's secondary structure, keeping it, and put it back. Moorhen's worker
        // calls them either side of an M2T draw with USE_HEADER_INFO or DONT_USE, within one
        // command, so nothing else sees it cleared (withM2tMoleculeState in CootWorker.ts).
        void save_and_clear_residue_secondary_structure(int imol) {
            std::vector<std::pair<mmdb::Residue *, int> > &saved = saved_residue_sse[imol];
            saved.clear();
            mmdb::Manager *mol = get_mol(imol);
            if (!mol) return;
            for (int imod = 1; imod <= mol->GetNumberOfModels(); imod++) {
                mmdb::Model *model_p = mol->GetModel(imod);
                if (!model_p) continue;
                for (int ichain = 0; ichain < model_p->GetNumberOfChains(); ichain++) {
                    mmdb::Chain *chain_p = model_p->GetChain(ichain);
                    if (!chain_p) continue;
                    for (int ires = 0; ires < chain_p->GetNumberOfResidues(); ires++) {
                        mmdb::Residue *residue_p = chain_p->GetResidue(ires);
                        if (!residue_p) continue;
                        saved.push_back(std::make_pair(residue_p, int(residue_p->SSE)));
                        residue_p->SSE = mmdb::SSE_None;
                    }
                }
            }
        }

        void restore_residue_secondary_structure(int imol) {
            auto it = saved_residue_sse.find(imol);
            if (it == saved_residue_sse.end()) return;
            // The molecule has not changed since it was saved (the same worker command), so the
            // residues are the same ones.
            for (const auto &residue_and_sse : it->second)
                residue_and_sse.first->SSE = residue_and_sse.second;
            saved_residue_sse.erase(it);
        }

        // Every residue's secondary structure as Moorhen's own ribbons draw it
        // (baby-gru/src/utils/ribbons), in every model, as MMDB's SSE code in int_user_data:
        // flag 0 (USE_HEADER) from the HELIX and SHEET records, 1 (DONT_USE) none, 2
        // (CALC_SECONDARY_STRUCTURE) calculated, bulges kept - each as MoleculesToTriangles
        // reads it for a ribbon. The residues' own SSE is put back afterwards, so this changes
        // nothing that M2T, or anything else, sees.
        std::vector<coot::residue_spec_t> get_ribbon_secondary_structure(int imol, int flag) {
            std::vector<coot::residue_spec_t> v;
            mmdb::Manager *mol = get_mol(imol);
            if (!mol) return v;
            std::vector<std::pair<mmdb::Residue *, int> > saved;
            for (int imod = 1; imod <= mol->GetNumberOfModels(); imod++) {
                mmdb::Model *model_p = mol->GetModel(imod);
                if (!model_p) continue;
                for (int ichain = 0; ichain < model_p->GetNumberOfChains(); ichain++) {
                    mmdb::Chain *chain_p = model_p->GetChain(ichain);
                    if (!chain_p) continue;
                    for (int ires = 0; ires < chain_p->GetNumberOfResidues(); ires++) {
                        mmdb::Residue *residue_p = chain_p->GetResidue(ires);
                        if (!residue_p) continue;
                        saved.push_back(std::make_pair(residue_p, int(residue_p->SSE)));
                        residue_p->SSE = mmdb::SSE_None;
                    }
                }
            }
            // Mark residues of chain_id numbered from..to in this model.
            auto mark = [] (mmdb::Model *model_p, const std::string &chain_id, int from, int to, int sse) {
                for (int ichain = 0; ichain < model_p->GetNumberOfChains(); ichain++) {
                    mmdb::Chain *chain_p = model_p->GetChain(ichain);
                    if (!chain_p || chain_id != chain_p->GetChainID()) continue;
                    for (int ires = 0; ires < chain_p->GetNumberOfResidues(); ires++) {
                        mmdb::Residue *residue_p = chain_p->GetResidue(ires);
                        if (residue_p && residue_p->GetSeqNum() >= from && residue_p->GetSeqNum() <= to)
                            residue_p->SSE = sse;
                    }
                }
            };
            for (int imod = 1; imod <= mol->GetNumberOfModels(); imod++) {
                mmdb::Model *model_p = mol->GetModel(imod);
                if (!model_p) continue;
                if (flag == 2) {
                    model_p->CalcSecStructure(true);
                } else if (flag == 0) {
                    for (int ih = 1; ih <= model_p->GetNumberOfHelices(); ih++) {
                        mmdb::Helix *helix_p = model_p->GetHelix(ih);
                        if (helix_p) mark(model_p, helix_p->initChainID, helix_p->initSeqNum, helix_p->endSeqNum, mmdb::SSE_Helix);
                    }
                    for (int isheet = 1; isheet <= model_p->GetNumberOfSheets(); isheet++) {
                        for (int istrand = 1; istrand <= model_p->GetNumberOfStrands(isheet); istrand++) {
                            mmdb::Strand *strand_p = model_p->GetStrand(isheet, istrand);
                            if (strand_p) mark(model_p, strand_p->initChainID, strand_p->initSeqNum, strand_p->endSeqNum, mmdb::SSE_Strand);
                        }
                    }
                }
                for (int ichain = 0; ichain < model_p->GetNumberOfChains(); ichain++) {
                    mmdb::Chain *chain_p = model_p->GetChain(ichain);
                    if (!chain_p) continue;
                    for (int ires = 0; ires < chain_p->GetNumberOfResidues(); ires++) {
                        mmdb::Residue *residue_p = chain_p->GetResidue(ires);
                        if (!residue_p) continue;
                        coot::residue_spec_t spec(residue_p);
                        spec.model_number = imod;
                        spec.int_user_data = residue_p->SSE;
                        v.push_back(spec);
                    }
                }
            }
            for (const auto &residue_and_sse : saved)
                residue_and_sse.first->SSE = residue_and_sse.second;
            return v;
        }

        // The bonds of a molecule as Coot works them out, for Moorhen to draw itself
        // (baby-gru/src/utils/bonds): which atoms are bonded and how (single, double, triple, the
        // inner bond of a Kekule double bond, each line already offset as Coot draws it), the caps,
        // the dashes of missing loops, and which atoms are drawn as balls and how big - everything
        // get_bonds_mesh_instanced and get_bonds_mesh_for_selection_instanced draw, but not the
        // drawing: no meshes, sizes or colours. It is read from the same bonds container
        // (Bond_lines_container, graphical_bonds_container), made with the same arguments, and
        // changes nothing in the molecule.
        //
        // mode: "COLOUR-BY-CHAIN-AND-DICTIONARY" or "CA+LIGANDS". cid: "/*/*/*/*", "//" or "" for
        // the whole molecule, bonded as it is (as get_bonds_mesh_instanced does); otherwise an MMDB
        // selection, "||" between several, bonded as a molecule of its own made from those atoms (as
        // get_bonds_mesh_for_selection_instanced does).
        //
        // Returns an object:
        //   atomCount, atomPositions (Float32Array, 3 an atom), atomIds (one line an atom:
        //     "model\tchain\tresNo\tinsCode\tresName\tatomName\taltLoc\telement"). An atom's place is
        //     its atom index, which the lines and balls give.
        //   lineCount, lineStarts and lineEnds (Float32Array, 3 a line), lineAtoms (Int32Array, the
        //     two atoms of the bond, -1 for none), lineFlags (Uint8Array): bits 0-2 the cylinder class
        //     (graphics_line_t: 0 UNK, 1 SINGLE, 2 DOUBLE, 3 TRIPLE, 4 KEK_DOUBLE_BOND_INNER_BOND),
        //     8 a cap at the start, 16 at the end, 32 a thin line (drawn at half width).
        //     Half-bonds: the half from atom 1 to the midpoint, then the half on to atom 2.
        //   ballCount, ballAtoms (Int32Array), ballPositions (Float32Array, 3 a ball),
        //     ballRadiusScale (Float32Array: over 1 for waters, metals and atoms with no dictionary,
        //     which Coot sizes from the bond radius), ballFlags (Uint8Array: 1 water, 2 hydrogen,
        //     4 anisotropic U set), ballAniso (Float32Array, 6 a ball: u11 u22 u33 u12 u13 u23, or 0).
        emscripten::val get_bonds_topology(int imol, const std::string &cid, const std::string &mode,
                                          bool draw_hydrogen_atoms_flag, bool draw_missing_residue_loops_flag) {
            auto typed = [] (const char *type, auto &values) {
                emscripten::val view{emscripten::typed_memory_view(values.size(), values.data())};
                // A double, not size_t: size_t is a BigInt in the 64-bit build, which new Float32Array() refuses
                emscripten::val out = emscripten::val::global(type).new_(double(values.size()));
                out.call<void>("set", view);
                return out;
            };
            auto trimmed = [] (const char *text) {
                std::string s = text ? text : "";
                const auto first = s.find_first_not_of(' ');
                if (first == std::string::npos) return std::string();
                return s.substr(first, s.find_last_not_of(' ') - first + 1);
            };

            emscripten::val result = emscripten::val::object();
            result.set("atomCount", 0);
            result.set("lineCount", 0);
            result.set("ballCount", 0);
            if (!is_valid_model_molecule(imol)) return result;
            coot::molecule_t &molecule = (*this)[imol];
            coot::protein_geometry *geom_p = &get_geometry();
            const std::set<int> &no_bonds = molecule.no_bonds_to_these_atom_indices;

            const bool whole = cid.empty() || cid == "/*/*/*/*" || cid == "//";
            atom_selection_container_t selection_asc;
            if (!whole) {
                mmdb::Manager *mol = molecule.atom_sel.mol;
                int selhnd = mol->NewSelection();
                for (const auto &part : coot::util::split_string(cid, "||"))
                    mol->Select(selhnd, mmdb::STYPE_ATOM, part.c_str(), mmdb::SKEY_OR);
                mmdb::Manager *selection_mol = coot::util::create_mmdbmanager_from_atom_selection(mol, selhnd, false);
                mol->DeleteSelection(selhnd);
                selection_asc = make_asc(selection_mol);
            }
            const atom_selection_container_t &asc = whole ? molecule.atom_sel : selection_asc;

            graphical_bonds_container gbc;
            if (mode == "CA+LIGANDS") {
                Bond_lines_container bonds(geom_p, "dummy-CA-mode", no_bonds, false);
                bonds.do_Ca_plus_ligands_bonds(asc, imol, geom_p, 2.4, 4.7, draw_missing_residue_loops_flag,
                                               draw_hydrogen_atoms_flag);
                gbc = bonds.make_graphical_bonds_no_thinning();
            } else {
                Bond_lines_container bonds(geom_p, no_bonds, draw_hydrogen_atoms_flag);
                bonds.do_colour_by_chain_bonds(asc, false, imol, draw_hydrogen_atoms_flag, draw_missing_residue_loops_flag,
                                               true, false, false);
                gbc = bonds.make_graphical_bonds();
            }

            // The atoms, each at its atom index
            const int n_atoms = asc.n_selected_atoms;
            std::vector<float> atom_positions(3 * std::max(n_atoms, 0), 0.0f);
            std::vector<std::string> ids(std::max(n_atoms, 0));
            // Per atom: 1 = its residue type has no dictionary (Coot draws those magenta), 2 = HETATM
            std::vector<uint8_t> atom_flags(std::max(n_atoms, 0), 0);
            std::map<std::string, bool> have_dictionary;
            for (int i = 0; i < n_atoms; i++) {
                mmdb::Atom *at = asc.atom_selection[i];
                if (!at) continue;
                int index = i;
                if (asc.UDDAtomIndexHandle >= 0) {
                    int udd_index = -1;
                    if (at->GetUDData(asc.UDDAtomIndexHandle, udd_index) == mmdb::UDDATA_Ok && udd_index >= 0 && udd_index < n_atoms)
                        index = udd_index;
                }
                atom_positions[3 * index] = at->x;
                atom_positions[3 * index + 1] = at->y;
                atom_positions[3 * index + 2] = at->z;
                ids[index] = std::to_string(at->GetModelNum()) + "\t" + trimmed(at->GetChainID()) + "\t" +
                             std::to_string(at->GetSeqNum()) + "\t" + trimmed(at->GetInsCode()) + "\t" +
                             trimmed(at->GetResName()) + "\t" + trimmed(at->name) + "\t" + trimmed(at->altLoc) + "\t" +
                             trimmed(at->element);
                const std::string res_name = at->GetResName() ? at->GetResName() : "";
                auto known = have_dictionary.find(res_name);
                if (known == have_dictionary.end())
                    known = have_dictionary.emplace(res_name, geom_p->have_at_least_minimal_dictionary_for_residue_type(res_name, imol)).first;
                uint8_t flags = 0;
                if (!known->second) flags |= 1;
                if (at->Het) flags |= 2;
                atom_flags[index] = flags;
            }
            std::string atom_ids;
            for (const auto &id : ids) {
                atom_ids += id;
                atom_ids += "\n";
            }

            // The lines (bonds and half-bonds), colour list by colour list
            std::vector<float> line_starts, line_ends;
            std::vector<int> line_atoms;
            std::vector<uint8_t> line_flags;
            for (int icol = 0; icol < gbc.num_colours; icol++) {
                graphical_bonds_lines_list<graphics_line_t> &ll = gbc.bonds_[icol];
                for (int j = 0; j < ll.num_lines; j++) {
                    const graphics_line_t &line = ll.pair_list[j];
                    const coot::Cartesian &start = line.positions.getStart();
                    const coot::Cartesian &finish = line.positions.getFinish();
                    line_starts.insert(line_starts.end(), {start.x(), start.y(), start.z()});
                    line_ends.insert(line_ends.end(), {finish.x(), finish.y(), finish.z()});
                    line_atoms.push_back(line.atom_index_1);
                    line_atoms.push_back(line.atom_index_2);
                    uint8_t flags = static_cast<uint8_t>(static_cast<int>(line.cylinder_class) & 7);
                    if (line.has_begin_cap) flags |= 8;
                    if (line.has_end_cap) flags |= 16;
                    if (ll.thin_lines_flag) flags |= 32;
                    line_flags.push_back(flags);
                }
            }

            // The atoms drawn as balls
            std::vector<int> ball_atoms;
            std::vector<float> ball_positions, ball_scales, ball_aniso;
            std::vector<uint8_t> ball_flags;
            for (int icol = 0; icol < gbc.n_consolidated_atom_centres; icol++) {
                const graphical_bonds_points_list<graphical_bonds_atom_info_t> &points = gbc.consolidated_atom_centres[icol];
                for (unsigned int i = 0; i < points.num_points; i++) {
                    const graphical_bonds_atom_info_t &info = points.points[i];
                    mmdb::Atom *at = info.atom_p;
                    ball_atoms.push_back(info.atom_index);
                    if (at) ball_positions.insert(ball_positions.end(), {float(at->x), float(at->y), float(at->z)});
                    else ball_positions.insert(ball_positions.end(), {info.position.x(), info.position.y(), info.position.z()});
                    ball_scales.push_back(info.radius_scale);
                    uint8_t flags = 0;
                    if (info.is_water) flags |= 1;
                    if (info.is_hydrogen_atom) flags |= 2;
                    // gemmi's copy_to_mmdb (how Coot reads a file here) sets the U it copies with ASET_Anis_tFSigma, not
                    // ASET_Anis_tFac (checkout/gemmi/include/gemmi/mmdb.hpp): taken as set by either, where it has a U
                    const bool aniso = at && ((at->WhatIsSet & mmdb::ASET_Anis_tFac) ||
                                              ((at->WhatIsSet & mmdb::ASET_Anis_tFSigma) &&
                                               (at->u11 != 0.0 || at->u22 != 0.0 || at->u33 != 0.0)));
                    if (aniso) flags |= 4;
                    ball_flags.push_back(flags);
                    if (aniso) ball_aniso.insert(ball_aniso.end(), {float(at->u11), float(at->u22), float(at->u33),
                                                                    float(at->u12), float(at->u13), float(at->u23)});
                    else ball_aniso.insert(ball_aniso.end(), {0.0f, 0.0f, 0.0f, 0.0f, 0.0f, 0.0f});
                }
            }

            // The cis peptides Coot marks (make_graphical_bonds_cis_peptides): CA, C, N and the next CA of each, 12 floats;
            // its kind, 1 cis, 2 cis before a proline, 3 twisted trans (twisted wins, as Coot's); its four atoms' indices
            std::vector<float> cis_peptide_quads;
            std::vector<uint8_t> cis_peptide_types;
            std::vector<int> cis_peptide_atoms;
            for (int i = 0; i < gbc.n_cis_peptide_markups; i++) {
                const graphical_bonds_cis_peptide_markup &m = gbc.cis_peptide_markups[i];
                for (const coot::Cartesian *c : {&m.pt_ca_1, &m.pt_c_1, &m.pt_n_2, &m.pt_ca_2})
                    cis_peptide_quads.insert(cis_peptide_quads.end(), {c->x(), c->y(), c->z()});
                cis_peptide_types.push_back(m.is_twisted ? 3 : m.is_pre_pro_cis_peptide ? 2 : 1);
                cis_peptide_atoms.insert(cis_peptide_atoms.end(), {m.atom_index_quad.index1, m.atom_index_quad.index2,
                                                                   m.atom_index_quad.index3, m.atom_index_quad.index4});
            }

            result.set("atomCount", n_atoms);
            result.set("atomPositions", typed("Float32Array", atom_positions));
            result.set("atomIds", atom_ids);
            result.set("atomFlags", typed("Uint8Array", atom_flags));
            result.set("lineCount", int(line_flags.size()));
            result.set("lineStarts", typed("Float32Array", line_starts));
            result.set("lineEnds", typed("Float32Array", line_ends));
            result.set("lineAtoms", typed("Int32Array", line_atoms));
            result.set("lineFlags", typed("Uint8Array", line_flags));
            result.set("ballCount", int(ball_flags.size()));
            result.set("ballAtoms", typed("Int32Array", ball_atoms));
            result.set("ballPositions", typed("Float32Array", ball_positions));
            result.set("ballRadiusScale", typed("Float32Array", ball_scales));
            result.set("ballFlags", typed("Uint8Array", ball_flags));
            result.set("ballAniso", typed("Float32Array", ball_aniso));
            result.set("cisPeptideCount", int(cis_peptide_types.size()));
            result.set("cisPeptideQuads", typed("Float32Array", cis_peptide_quads));
            result.set("cisPeptideTypes", typed("Uint8Array", cis_peptide_types));
            result.set("cisPeptideAtoms", typed("Int32Array", cis_peptide_atoms));

            gbc.clear_up();
            if (!whole) selection_asc.clear_up();  // deletes the selection's molecule
            return result;
        }

        std::string get_validation(int imol){
            // mmdb::Manager *mol = get_mol(imol);
            // auto st = gemmi::copy_from_mmdb(mol);

            writePDBASCII(imol, "temp.pdb");
            auto st = gemmi::read_structure_file("temp.pdb");
            std::remove("temp.pdb");

            size_t model_index = 0;
            std::map<gemmi::Atom*, std::vector<double>> atom_zs;
            std::map<gemmi::Atom*, std::vector<double>> atom_zs_bonds;
            std::map<gemmi::Atom*, std::vector<double>> atom_zs_angles;
            std::map<gemmi::Atom*, std::vector<double>> atom_zs_torsions;
            std::map<gemmi::Atom*, std::vector<double>> atom_zs_chirals;
            std::map<gemmi::Atom*, std::vector<double>> atom_zs_planes;
            for (gemmi::Chain& chain : st.models[model_index].chains) {
                for (gemmi::Residue& res : chain.residues) {
                    for (gemmi::Atom& atom : res.atoms) {
                        atom.name = moorhen::ltrim(moorhen::rtrim(atom.name));
                        atom_zs[&atom] = std::vector<double>();
                        atom_zs_bonds[&atom] = std::vector<double>();
                        atom_zs_angles[&atom] = std::vector<double>();
                        atom_zs_torsions[&atom] = std::vector<double>();
                        atom_zs_chirals[&atom] = std::vector<double>();
                        atom_zs_planes[&atom] = std::vector<double>();
                    }
                }
            }
            gemmi::MonLib monlib;
            std::filesystem::path ccp4_lib(std::getenv("CCP4_LIB"));
            auto monomer_dir = ccp4_lib / "data" / "monomers";
            auto resnames = st.models[model_index].get_all_residue_names();
            gemmi::Logger logger;
            monlib.read_monomer_lib(monomer_dir, resnames, logger);
            auto hchange = gemmi::HydrogenChange::NoChange;
            auto reorder = false;

            auto topo = gemmi::prepare_topology(st, monlib, model_index, hchange, reorder);
            std::vector<gemmi::Topo::Bond> outlier_bonds;
            std::vector<gemmi::Topo::Angle> outlier_angles;
            std::vector<gemmi::Topo::Torsion> outlier_torsions;
            std::vector<gemmi::Topo::Plane> outlier_planes;
            std::vector<gemmi::Topo::Chirality> outlier_chirals;
            for (const auto& bond : topo->bonds) {
                double z = bond.calculate_z();
                atom_zs[bond.atoms[0]].push_back(z);
                atom_zs[bond.atoms[1]].push_back(z);
                atom_zs_bonds[bond.atoms[0]].push_back(z);
                atom_zs_bonds[bond.atoms[1]].push_back(z);
                if (std::abs(z) > 3.0)
                    outlier_bonds.push_back(bond);
            }
            for (const auto& angle : topo->angles) {
                double z = angle.calculate_z();
                atom_zs[angle.atoms[0]].push_back(z);
                atom_zs[angle.atoms[1]].push_back(z);
                atom_zs[angle.atoms[2]].push_back(z);
                atom_zs_angles[angle.atoms[0]].push_back(z);
                atom_zs_angles[angle.atoms[1]].push_back(z);
                atom_zs_angles[angle.atoms[2]].push_back(z);
                if (std::abs(z) > 3.0)
                    outlier_angles.push_back(angle);
            }
            for (const auto& torsion : topo->torsions) {
                // Some torsions are only restrained with planes so check esd
                if (torsion.restr->esd > 0.0) {
                    double z = torsion.calculate_z();
                    atom_zs[torsion.atoms[0]].push_back(z);
                    atom_zs[torsion.atoms[1]].push_back(z);
                    atom_zs[torsion.atoms[2]].push_back(z);
                    atom_zs[torsion.atoms[3]].push_back(z);
                    atom_zs_torsions[torsion.atoms[0]].push_back(z);
                    atom_zs_torsions[torsion.atoms[1]].push_back(z);
                    atom_zs_torsions[torsion.atoms[2]].push_back(z);
                    atom_zs_torsions[torsion.atoms[3]].push_back(z);
                    if (std::abs(z) > 3.0)
                        outlier_torsions.push_back(torsion);
                }
            }
            for (const auto& plane : topo->planes) {
                const auto abcd = gemmi::find_best_plane(plane.atoms);
                double max_abs_z = 0;
                for (const auto &atom : plane.atoms)
                {
                    const double dist = gemmi::get_distance_from_plane(atom->pos, abcd);
                    const double z = dist / plane.restr->esd;
                    atom_zs[atom].push_back(z);
                    atom_zs_planes[atom].push_back(z);
                    max_abs_z = std::max(max_abs_z, std::abs(z));
                }
                if (max_abs_z > 3.0)
                    outlier_planes.push_back(plane);
            }
            for (const auto& chir : topo->chirs) {
                static const double esd = 0.1;
                const double ideal = topo->ideal_chiral_abs_volume(chir);
                const double z = chir.calculate_z(ideal, esd);
                atom_zs[chir.atoms[0]].push_back(z);
                atom_zs[chir.atoms[1]].push_back(z);
                atom_zs[chir.atoms[2]].push_back(z);
                atom_zs[chir.atoms[3]].push_back(z);
                atom_zs_chirals[chir.atoms[0]].push_back(z);
                atom_zs_chirals[chir.atoms[1]].push_back(z);
                atom_zs_chirals[chir.atoms[2]].push_back(z);
                atom_zs_chirals[chir.atoms[3]].push_back(z);
                if (std::abs(z) > 3.0)
                    outlier_chirals.push_back(chir);
            }

            Json::Value root;

            static const std::filesystem::path rotarama_data("data/rotarama/");
            static const Rota rota(rotarama_data);
            static const Rama rama(rotarama_data);

            for (auto& chain : st.models[model_index].chains) {
                Json::Value chain_json;
                int res_idx = 0;
                for (auto& res : chain.residues) {
                    const auto prev_res = chain.previous_residue(res);
                    const auto next_res = chain.next_residue(res);

                    Json::Value res_json;
                    res_json["name"] = res.name;
                    res_json["seqNum"] = res.seqid.num.value;
                    res_json["insCode"] = std::string{res.seqid.icode};
                    std::vector<double> res_zs;
                    std::vector<double> res_zs_bonds;
                    std::vector<double> res_zs_angles;
                    std::vector<double> res_zs_chirals;
                    std::vector<double> res_zs_planes;
                    std::vector<double> res_zs_torsions;
                    for (auto& atom : res.atoms) {
                        auto& zs = atom_zs[&atom];
                        res_zs.insert(res_zs.end(), zs.begin(), zs.end());

                        auto& zs_bonds = atom_zs_bonds[&atom];
                        res_zs_bonds.insert(res_zs_bonds.end(), zs_bonds.begin(), zs_bonds.end());

                        auto& zs_angles = atom_zs_angles[&atom];
                        res_zs_angles.insert(res_zs_angles.end(), zs_angles.begin(), zs_angles.end());

                        auto& zs_chirals = atom_zs_chirals[&atom];
                        res_zs_chirals.insert(res_zs_chirals.end(), zs_chirals.begin(), zs_chirals.end());

                        auto& zs_planes = atom_zs_planes[&atom];
                        res_zs_planes.insert(res_zs_planes.end(), zs_planes.begin(), zs_planes.end());

                        auto& zs_torsions = atom_zs_torsions[&atom];
                        res_zs_torsions.insert(res_zs_torsions.end(), zs_torsions.begin(), zs_torsions.end());

                    }

                    double z = gemmi::calculate_data_statistics(res_zs).rms;

                    double z_bonds = gemmi::calculate_data_statistics(res_zs_bonds).rms;
                    double z_angles = gemmi::calculate_data_statistics(res_zs_angles).rms;
                    double z_chirals = gemmi::calculate_data_statistics(res_zs_chirals).rms;
                    double z_planes = gemmi::calculate_data_statistics(res_zs_planes).rms;
                    double z_torsions = gemmi::calculate_data_statistics(res_zs_torsions).rms;

                    res_json["Overall RMSZ"] = z;
                    res_json["Bond RMSZ"] = z_bonds;
                    res_json["Angle RMSZ"] = z_angles;
                    res_json["Chiral RMSZ"] = z_chirals;
                    res_json["Plane RMSZ"] = z_planes;
                    res_json["Torsion RMSZ"] = z_torsions;
                    res_json["Rama. ZScore"] = rama.score(*prev_res, res, *next_res);
                    res_json["Rota. ZScore"] = rota.score(res);
                    chain_json[res_idx++] = res_json;
                }
                root[chain.name] = chain_json;
            }

            std::string outlierstring = "Outliers: ";
            for (const auto& bond : outlier_bonds) {
                    outlierstring += "Bond ";
                    outlierstring += bond.atoms[0]->name + " - " + bond.atoms[1]->name + " Z: " + std::to_string(bond.calculate_z()) + "\n";
            }
            root["OutlierBonds"] = outlierstring;

            outlierstring = "Outliers: ";
            for (const auto& torsion : outlier_torsions) {
                    outlierstring += "Torsion ";
                    outlierstring += torsion.atoms[0]->name + " - " + torsion.atoms[1]->name + " - " + torsion.atoms[2]->name + " - " + torsion.atoms[3]->name + " Z: " + std::to_string(torsion.calculate_z()) + "\n";
            }
            root["OutlierTorsions"] = outlierstring;

            Json::StreamWriterBuilder builder;
            const std::string json_string = Json::writeString(builder, root);

            return json_string;
        }

        std::string get_B_validation(int imol){
            mmdb::Manager *mol = get_mol(imol);
            auto st = gemmi::copy_from_mmdb(mol);
            size_t model_index = 0;

            Json::Value root;

            for (auto& chain : st.models[model_index].chains) {
                Json::Value chain_json;
                int res_idx = 0;

                // Determine what kind of polymer this chain is so that we know
                // which atoms belong to the main chain (backbone)
                gemmi::PolymerType ptype = gemmi::check_polymer_type(chain.whole());
                const std::vector<gemmi::AtomNameElement> mainchain_atoms =
                    gemmi::get_mainchain_atoms(ptype);

                for (auto& res : chain.residues) {
                    Json::Value res_json;
                    res_json["name"] = res.name;
                    res_json["seqNum"] = res.seqid.num.value;
                    res_json["insCode"] = std::string{res.seqid.icode};

                    double main_chain_b_sum = 0.0;
                    int    main_chain_b_count = 0;
                    double side_chain_b_sum = 0.0;
                    int    side_chain_b_count = 0;

                    for (auto& atom : res.atoms) {
                        // Hydrogens (when present) often carry the B of their
                        // parent atom, so skip them to avoid skewing the mean
                        if (atom.element == gemmi::El::H)
                            continue;

                        std::string atom_name = moorhen::ltrim(moorhen::rtrim(atom.name));
                        bool is_main_chain = false;
                        for (const auto& ane : mainchain_atoms) {
                            if (atom_name == ane.atom_name) {
                                is_main_chain = true;
                                break;
                            }
                        }
                        if (is_main_chain) {
                            main_chain_b_sum += atom.b_iso;
                            main_chain_b_count++;
                        } else {
                            side_chain_b_sum += atom.b_iso;
                            side_chain_b_count++;
                        }
                    }

                    res_json["Main Chain B-factor"] =
                        main_chain_b_count > 0 ? main_chain_b_sum / main_chain_b_count : Json::nullValue;
                    res_json["Side Chain B-factor"] =
                        side_chain_b_count > 0 ? side_chain_b_sum / side_chain_b_count : Json::nullValue;

                    chain_json[res_idx++] = res_json;
                }
                root[chain.name] = chain_json;
            }

            Json::StreamWriterBuilder builder;
            const std::string json_string = Json::writeString(builder, root);

            return json_string;
        }

        std::string molecule_to_mmCIF_string_with_gemmi(int imol){
            mmdb::Manager *mol = get_mol(imol);
            auto st = gemmi::copy_from_mmdb(mol);
            //* this remove mmdb atom padding, this shouldn't be usefull copy_from_mmdb should be fixed.
            for (gemmi::Model& model : st.models) {
                for (gemmi::Chain& chain : model.chains) {
                    for (gemmi::Residue& residue : chain.residues) {
                        for (gemmi::Atom& atom : residue.atoms) {
                            atom.name = moorhen::ltrim(moorhen::rtrim(atom.name));
                        }
                    }
                }
            }
            std::ostringstream os;
            gemmi::cif::write_cif_to_stream(os, gemmi::make_mmcif_document(st));
            os.flush();
            std::string s = os.str();
            return s;
        }

        std::vector<std::pair<std::string,int>> slicendice_slice(int imol, int nclusters, const std::string &clustering_method, const std::string &pae_contents_string){

            std::vector<std::pair<std::string,int>> cid_label_pair;
            mmdb::Manager *mol = get_mol(imol);
            gemmi::Structure st = gemmi::copy_from_mmdb(mol);
            gemmi::setup_entities(st);
            gemmi::remove_ligands_and_waters(st);
            std::string molecule_type = "protein";

            std::vector<std::pair<std::string,std::array<float,3>>> atoms;

            for(const auto &model : st.models){
                for(const auto &chain : model.chains){
                    for(const auto &residue : chain.residues){
                        //FIXME molecule_type should be changeable and mixed, nucleic should be allowed.
                        bool doneThisRes = false;
                        for (const gemmi::Atom& atom : residue.atoms){
                            //std::cout << "--" << atom.name << "--" << std::endl;
                            std::string s = atom.name;
                            s.erase(std::remove_if(s.begin(), s.end(), ::isspace), s.end());
                            if (molecule_type == "protein" && s == "CA" && !doneThisRes) {
                                std::array<float,3> at;
                                at[0] = atom.pos.x;
                                at[1] = atom.pos.y;
                                at[2] = atom.pos.z;
                                std::stringstream cidbuffer;
                                cidbuffer << "/" << model.num << "/" << chain.name << "/" << residue.seqid.num.value;
                                if(residue.seqid.icode!=' ')
                                    cidbuffer << "." << residue.seqid.icode;
                                const std::string cid = cidbuffer.str();
                                std::pair<std::string,std::array<float,3>> thePair;
                                thePair.first = cid;
                                thePair.second = at;
                                atoms.push_back(thePair);
                                doneThisRes = true;
                            }
                        }
                    }
                }
            }
            std::cout << "slicendice_slice atoms.size() " << atoms.size() << std::endl;

            if(atoms.size()>0){
                Eigen::VectorXi labels;
                Eigen::MatrixXd atomic_matrix(atoms.size(), 3);

                for (int i = 0; i < atoms.size(); i++) {
                    atomic_matrix(i, 0) = atoms[i].second[0];
                    atomic_matrix(i, 1) = atoms[i].second[1];
                    atomic_matrix(i, 2) = atoms[i].second[2];
                }

                if (clustering_method == "kmeans") {
                    KMeans kmeans(nclusters);
                    kmeans.fit(atomic_matrix);
                    labels = kmeans.labels_;
                } else if (clustering_method == "agglomerative") {
                    Agglomerative agglomerative(nclusters);
                    agglomerative.fit(atomic_matrix);
                    labels = agglomerative.labels_;
                } else if (clustering_method == "birch") {
                    Birch birch(nclusters);
                    birch.fit(atomic_matrix);
                    labels = birch.labels_;
                } else if (clustering_method == "pae") {
                    std::string pae_file_name = generate_rand_str(32);
                    pae_file_name += ".json";
                    write_text_file(pae_file_name, pae_contents_string);
                    PAE pae(nclusters, pae_file_name);
                    pae.fit(atomic_matrix);
                    labels = pae.labels_;
                } else {
                    std::cout << "Clustering method: " << clustering_method << " not yet implemented." << std::endl;
                }

                for (int i = 0; i < labels.size(); i++) {
                    std::pair<std::string,int> thePair;
                    thePair.first = atoms[i].first;
                    thePair.second = labels[i];
                    //std::cout << "Adding " << thePair.first << " " << thePair.second << std::endl;
                    cid_label_pair.push_back(thePair);
                }
            }
            std::cout << "slicendice_slice return vector of size:" << cid_label_pair.size() << std::endl;
            return cid_label_pair;

        }

        std::vector<coot::residue_spec_t> GetSecondaryStructure(int imol, int imodel=1) {
            mmdb::Manager *mol = get_mol(imol);
            return getSecondaryStructure(mol,imodel);
        }

        // symbol_table: 0 glycoblocks' own SNFG tables, 1 privateer's (the symbols of its 2D glycan
        // diagrams; residues it has none for are white flat hexagons with a letter). Passed with each
        // call (the preference generalStates.glycoBlocksPrivateerSymbols), so draws never race on it.
        coot::instanced_mesh_t DrawGlycoBlocks(int imol, const std::string &cid_str, int symbol_table) {
            mmdb::Manager *mol = get_mol(imol);
            SetGlycoBlocksPrivateerNameHook([](const std::string &name){ return clipper::data::carbname_of(name); });
            ::SetGlycoBlocksSymbolTable(symbol_table);
            return DrawSugarBlocks(mol,cid_str);
        }

        /*
         * Bloboids (bloboids.hh): an ellipsoid for each chain of the atoms `cid` selects (each
         * model's chains apart), waters left out. Coloured by the representation's colour rules,
         * `colour_cids[i]` coloured `colour_rgba[4 i ...]`, later rules over earlier ones as Coot
         * applies them, and on every atom (an element's colour means nothing for a blob): a chain
         * takes the colour of its first coloured atom, as CCP4MG took its first atom's, else grey.
         * The only part of bloboids that knows MMDB.
         */
        coot::simple_mesh_t DrawBloboids(int imol, const std::string &cid, const std::vector<std::string> &colour_cids,
                                         const std::vector<float> &colour_rgba) {
            coot::simple_mesh_t mesh;
            mmdb::Manager *mol = get_mol(imol);
            if (!mol) return mesh;

            // A selection of the atoms in a CID, which may join several with "||".
            auto select = [mol](const std::string &multi_cid) {
                int selHnd = mol->NewSelection();
                bool first = true;
                std::string::size_type start = 0;
                while (start <= multi_cid.size()) {
                    std::string::size_type end = multi_cid.find("||", start);
                    if (end == std::string::npos) end = multi_cid.size();
                    std::string part = multi_cid.substr(start, end - start);
                    if (!part.empty()) {
                        mol->Select(selHnd, mmdb::STYPE_ATOM, part.c_str(), first ? mmdb::SKEY_NEW : mmdb::SKEY_OR);
                        first = false;
                    }
                    start = end + 2;
                }
                return selHnd;
            };

            std::map<mmdb::Atom *, int> rule_of_atom;
            const size_t n_rules = std::min(colour_cids.size(), colour_rgba.size() / 4);
            for (size_t r = 0; r < n_rules; r++) {
                int selHnd = select(colour_cids[r]);
                mmdb::Atom **atoms = nullptr;
                int n_atoms = 0;
                mol->GetSelIndex(selHnd, atoms, n_atoms);
                for (int i = 0; i < n_atoms; i++) rule_of_atom[atoms[i]] = r;
                mol->DeleteSelection(selHnd);
            }

            struct Group {
                std::vector<moorhen_bloboids::Vec3> points;
                int rule = -1;
            };
            std::vector<mmdb::Chain *> chains;
            std::map<mmdb::Chain *, Group> groups;
            int selHnd = select(cid);
            mmdb::Atom **atoms = nullptr;
            int n_atoms = 0;
            mol->GetSelIndex(selHnd, atoms, n_atoms);
            for (int i = 0; i < n_atoms; i++) {
                mmdb::Atom *at = atoms[i];
                if (!at || at->isTer()) continue;
                mmdb::Residue *res = at->GetResidue();
                mmdb::Chain *chain = at->GetChain();
                if (!res || !chain) continue;
                std::string name(res->GetResName());
                if (name == "HOH" || name == "WAT" || name == "DOD") continue;
                auto found = groups.find(chain);
                if (found == groups.end()) {
                    chains.push_back(chain);
                    found = groups.emplace(chain, Group()).first;
                }
                Group &group = found->second;
                group.points.push_back({at->x, at->y, at->z});
                if (group.rule < 0) {
                    auto coloured = rule_of_atom.find(at);
                    if (coloured != rule_of_atom.end()) group.rule = coloured->second;
                }
            }
            mol->DeleteSelection(selHnd);

            moorhen_bloboids::Mesh blobs;
            for (mmdb::Chain *chain : chains) {
                const Group &group = groups[chain];
                if (group.points.empty()) continue;
                std::array<float, 4> colour = {0.7f, 0.7f, 0.7f, 1.0f};
                if (group.rule >= 0)
                    for (int k = 0; k < 4; k++) colour[k] = colour_rgba[4 * group.rule + k];
                moorhen_bloboids::append_ellipsoid(moorhen_bloboids::ellipsoid_of_points(group.points), colour, 3, blobs);
            }

            const size_t n_vertices = blobs.positions.size() / 3;
            mesh.vertices.reserve(n_vertices);
            for (size_t i = 0; i < n_vertices; i++) {
                mesh.vertices.push_back(coot::api::vnc_vertex(
                    glm::vec3(blobs.positions[3 * i], blobs.positions[3 * i + 1], blobs.positions[3 * i + 2]),
                    glm::vec3(blobs.normals[3 * i], blobs.normals[3 * i + 1], blobs.normals[3 * i + 2]),
                    glm::vec4(blobs.colours[4 * i], blobs.colours[4 * i + 1], blobs.colours[4 * i + 2], blobs.colours[4 * i + 3])));
            }
            mesh.triangles.reserve(blobs.indices.size() / 3);
            for (size_t t = 0; t + 2 < blobs.indices.size(); t += 3)
                mesh.triangles.push_back(g_triangle(blobs.indices[t], blobs.indices[t + 1], blobs.indices[t + 2]));
            mesh.status = 1;
            return mesh;
        }

        std::vector<TableEntry> privateer_validate(int imol) {
            auto file_content = molecules_container_t::molecule_to_mmCIF_string(imol);
            auto results =  validate(file_content, "");
            return results;
        }
        
        std::vector<CremerPopleParameters> privateer_calculate_cremer_pople_parameters(int imol) {
            auto file_content = molecules_container_t::molecule_to_mmCIF_string(imol);
            auto results =  calculate_cremer_pople_parameters(file_content, "");
            return results;
        }

        coot::simple_mesh_t DrawCremerPopleSphere(int imol, bool add_radial_conformations) {

            auto file_content = molecules_container_t::molecule_to_mmCIF_string(imol);
            auto results =  calculate_cremer_pople_parameters(file_content, "");

            std::vector<CremerPopleData> data = {};
            data.reserve(results.size());
            for (int i = 0; i < results.size(); i++) {
                data.emplace_back(results[i].q, results[i].phi, results[i].theta);
            }

            auto x = create_cremer_pople_sphere(data, add_radial_conformations);

            return x;
        }


        PickableMesh DrawMoorhenMetaBalls(int imol, const std::string &cid_str, float gridSize, float radius, float isoLevel, int n_threads=4) {
            //FIXME - pass in against_a_dark_background
            bool against_a_dark_background = false;
            coot::instanced_mesh_t spheres_mesh = get_bonds_mesh_for_selection_instanced(imol,cid_str,"VDW-BALLS",against_a_dark_background,0.1, 1.0, false, false, false, true, 1);

            //This is the coot mesh and list of associations with the input spheres.
            //Now how we map this onto the spheres when hovering is an as-yet unanswered question.
            auto mesh_assoc = GenerateMoorhenMetaBallsCootInstancedMesh(spheres_mesh,gridSize,radius,isoLevel,n_threads);

            std::vector<std::array<float,3>> points;
            const auto geom = spheres_mesh.geom;
            for(const auto &inst : geom){
                const auto &As = inst.instancing_data_A;
                for(const auto &inst_data : As){
                    const auto &instDataPosition = inst_data.position;
                    const float atomMult = inst_data.size[0];
                    std::array<float,3> point{instDataPosition[0],instDataPosition[1],instDataPosition[2]};
                    points.push_back(point);
                }
            }

            PickableMesh pick_mesh;
            pick_mesh.mesh = mesh_assoc.first;
            //pick_mesh.pick_weights = mesh_assoc.second;
            //pick_mesh.point_triangles = mesh_assoc.second;
            pick_mesh.pick_points = points;

            unsigned total_offset = 0;
            for(const auto& influences: mesh_assoc.second){
                for(const auto& aninfluence: influences){
                    pick_mesh.influence_weights.push_back(aninfluence.second);
                    pick_mesh.influence_point_indexes.push_back(aninfluence.first);
                }
                pick_mesh.influence_index_offsets.push_back(total_offset+influences.size());
                total_offset += influences.size();
            }

            return pick_mesh;
        }

        std::pair<std::string, std::string> mol_text_to_pdb(const std::string &mol_text_cpp, const std::string &TLC, int nconf, int maxIters, bool keep_orig_coords, bool minimize) {
            return MolTextToPDB(mol_text_cpp, TLC, nconf, maxIters, keep_orig_coords, minimize);
        }

        std::pair<std::string, std::string> smiles_to_pdb(const std::string &smile_cpp, const std::string &TLC, int nconf, int maxIters) {
            return SmilesToPDB(smile_cpp, TLC, nconf, maxIters);
        }

        bool model_has_glycans(int imol) {
            mmdb::Manager *mol = get_mol(imol);
            int nmodels = mol->GetNumberOfModels();
            for (int imodel=1; imodel <= nmodels; imodel++) {
                mmdb::Model *model = mol->GetModel(imodel);
                int nchains = model->GetNumberOfChains();
                for (int ichain=0; ichain < nchains; ichain++) {
                    mmdb::Chain *chain = model->GetChain(ichain);
                    int nres = chain->GetNumberOfResidues();
                    for (int ires=0; ires<nres; ires++) {
                        mmdb::Residue *residue = chain->GetResidue(ires);
                        if (isSugar(residue->name)) {
                            return true;
                        }
                    }
                }
            }
            return false;
        }

        std::string generate_rand_str(const int &len) {
            const std::string charset = "abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789";
            std::string rand_str;
            rand_str.reserve(len);

            std::random_device rand_dev;
            std::mt19937 gen(rand_dev());
            std::uniform_int_distribution<> distrib(0, charset.length() - 1);

            for (int i = 0; i < len; ++i) {
                int randomIndex = distrib(gen);
                rand_str += charset[randomIndex];
            }

            return rand_str;
        }

        std::string read_text_file(const std::string &file_name){
            std::string line;
            std::string file_contents;
            std::ifstream file_stream (file_name.c_str());

            if (file_stream.is_open()) {
                while(!file_stream.eof()) {
                    std::getline(file_stream, line);
                    file_contents += line + "\n";
                }
                file_stream.close();
            } else {
                std::cout << "Unable to open file";
            }

            return file_contents;
        }

        void write_text_file(const std::string &file_name, const std::string &file_contents) {
            std::ofstream file(file_name);
            if (file.is_open()) {
                file << file_contents;
                file.close();
            } else {
                std::cout << "Unable to open or create file '" << file_name << "' for writing." << std::endl;
            }
        }

        void remove_file(const std::string &file_name, const bool &verbose = false) {
            if (!std::filesystem::remove(file_name) && verbose) {
                std::cout << "file " << file_name << " not found!" << std::endl;
            } else if (verbose) {
                std::cout << "file " << file_name << " deleted" << std::endl;
            }
        }

        std::string get_molecule_atoms(int imol, const std::string &format) {
            std::string file_name = generate_rand_str(32);
            std::string pdb_data;
            try {
                if (format == "pdb") {
                    file_name += ".pdb";
                    writePDBASCII(imol, file_name);
                } else if (format == "mmcif") {
                    file_name += ".mmcif";
                    writeCIFASCII(imol, file_name);
                } else {
                    std::cout << "Unrecognised format " << format << std::endl;
                    return "";
                }
                const std::string pdb_data = read_text_file(file_name);
                remove_file(file_name);
                return pdb_data;
            }
            catch(const std::filesystem::filesystem_error& err) {
                std::cout << "Error: " << err.what() << std::endl;
            }
            return "";
        }

        std::string guess_coord_format(const std::string &file_contents) {
            char *c_data = (char *)file_contents.c_str();
            size_t size = file_contents.length();
            const char* end = c_data + size;

            int coor_format = int(gemmi::coor_format_from_content(c_data, end));

            std::string result;
            if (coor_format == 0) {
                result = "unk";
            } else if (coor_format == 1) {
                result = "unk";
            } else if (coor_format == 2) {
                result = "pdb";
            } else if (coor_format == 3) {
                result = "mmcif";
            } else if (coor_format == 4) {
                result = "mmjson";
            } else if (coor_format == 5) {
                result = "xml";
            }

            return result;
        }

        std::pair<int, std::string> read_coords_string(const std::string &pdb_string, const std::string &molecule_name) {
            std::string file_name = generate_rand_str(32);
            std::string coordFormat = guess_coord_format(pdb_string);
            file_name += "." + coordFormat;
            write_text_file(file_name, pdb_string);
            const int imol = molecules_container_t::read_pdb(file_name);
            remove_file(file_name);
            std::pair<int, std::string> result(imol, coordFormat);
            return result;
        }

        int read_dictionary_string (const std::string &dictionary_string, const int &associated_imol) {
            std::string file_name = generate_rand_str(32);
            file_name += ".cif";
            write_text_file(file_name, dictionary_string);
            const int imol = molecules_container_t::import_cif_dictionary(file_name, associated_imol);
            remove_file(file_name);
            return imol;
        }

        // 1 when the molecule's model is now the one in the string, 0 when it is not (the molecule keeps its atoms).
        //
        // Coot's replace_molecule_by_model_from_file() returns nothing, and when it cannot read the file it leaves the
        // molecule as it was. It gives the molecule a new mmdb::Manager only when the read succeeds, and makes it
        // while the old one still exists, so the new one is never at the old one's address: the molecule having
        // another Manager afterwards is the sign that the atoms were taken. Not the number of atoms, which a change
        // need not alter (atoms moved), nor the atoms themselves, which Coot is free to renumber.
        int replace_molecule_by_model_from_string (int imol, const std::string &pdb_string) {
            if (!is_valid_model_molecule(imol)) return 0;
            const mmdb::Manager *before = get_mol(imol);
            std::string file_name = generate_rand_str(32);
            if (pdb_string.find("data_") == 0) {
                file_name += ".mmcif";
            } else {
                file_name += ".pdb";
            }
            write_text_file(file_name, pdb_string);
            molecules_container_t::replace_molecule_by_model_from_file(imol, file_name);
            remove_file(file_name);
            const mmdb::Manager *after = get_mol(imol);
            return (after != nullptr && after != before) ? 1 : 0;
        }

        generic_3d_lines_bonds_box_t make_exportable_environment_bond_box(int imol, const std::string &chainID, int resNo,  const std::string &altLoc, float distanceCutoff) {
            coot::residue_spec_t resSpec(chainID,resNo,altLoc);
            return molecules_container_t::make_exportable_environment_bond_box(imol,resSpec,distanceCutoff);
        }

        std::vector<std::pair<int, int>> get_consecutive_ranges(const std::vector<int> &numbers) {
            std::vector<int> numbers_vec = numbers;
            std::sort(numbers_vec.begin(), numbers_vec.end());

            std::vector<std::pair<int, int>> ranges;
            if (!numbers_vec.empty()) {
                int start = numbers_vec[0];
                int end = numbers_vec[0];
                for (int i = 1; i < numbers_vec.size(); i++) {
                    int i_number = numbers_vec[i];
                    if (i_number == end + 1) {
                        end = i_number;
                    } else {
                        std::pair<int, int> i_pair(start, end);
                        ranges.push_back(i_pair);
                        start = i_number;
                        end = i_number;
                    }
                }
                std::pair<int, int> i_pair(start, end);
                ranges.push_back(i_pair);
            }

            return ranges;
        }

        // Returns a "||" separated string of cids.
        std::string get_neighbours_cid(int imol, const std::string &central_Cid_str, double max_dist){
            std::string neighb_cid = "";
            std::map<std::string, std::vector<int>> chainsResidues;
            mmdb::Manager *mol = get_mol(imol);
            const char * central_Cid = central_Cid_str.c_str();
            int central_SelHnd = mol->NewSelection();
            int neighb_SelHnd = mol->NewSelection();
            mol->Select(central_SelHnd, mmdb::STYPE_ATOM, central_Cid, mmdb::SKEY_NEW);
            int n_central_SelAtoms;
            mmdb::PPAtom central_SelAtom;
            mol->GetSelIndex(central_SelHnd, central_SelAtom, n_central_SelAtoms);
            mol->SelectNeighbours(neighb_SelHnd, mmdb::STYPE_RESIDUE, central_SelAtom, n_central_SelAtoms, 0.4, max_dist, mmdb::SKEY_NEW);
            int n_neighb_residues;
            mmdb::PPResidue neighb_residues;
            mol->GetSelIndex(neighb_SelHnd, neighb_residues, n_neighb_residues);
            for(int i=0; i<n_neighb_residues; i++){
                std::string chainId = std::string(neighb_residues[i]->GetChainID());
                if(!chainsResidues.count(chainId)){
                    std::vector<int> int_vec;
                    chainsResidues[chainId] = int_vec;
                }
                chainsResidues[chainId].push_back(neighb_residues[i]->GetSeqNum());
            }
            for (auto const& [key, val] : chainsResidues){
                auto residue_ranges = get_consecutive_ranges(val);
                for (int i=0; i < residue_ranges.size(); i++) {
                    auto i_residue_range = residue_ranges[i];
                    neighb_cid += std::string("//") + key + std::string("/") + std::to_string(i_residue_range.first) + "-" + std::to_string(i_residue_range.second) + std::string("/*||");
                }
            }
            neighb_cid = neighb_cid.substr(0,neighb_cid.length()-2);
            return neighb_cid;
        }

        std::pair<coot::symmetry_info_t,std::vector<std::array<float, 16>>> get_symmetry_with_matrices(int imol, float symmetry_search_radius, float x, float y, float z) {
            coot::symmetry_info_t si = get_symmetry(imol, symmetry_search_radius, x, y, z);
            mmdb::Manager *mol = get_mol(imol);
            mmdb::Cryst *cryst = mol->GetCrystData();
            std::vector<std::array<float, 16>> matrices;
            mmdb::mat44 my_matt;
            mmdb::mat44 mol_to_origin_matt;

            for (unsigned i = 0; i < si.symm_trans.size(); i++) {

                symm_trans_t symm_trans = si.symm_trans[i].first;
                Cell_Translation cell_trans = si.symm_trans[i].second;

                cryst->GetTMatrix(mol_to_origin_matt, 0,
                              -cell_trans.us,
                              -cell_trans.vs,
                              -cell_trans.ws);

                cryst->GetTMatrix(my_matt,
                                         symm_trans.isym(),
                                         symm_trans.x(),
                                         symm_trans.y(),
                                         symm_trans.z());

                //m = mol_to_origin_matt * my_matt
                std::array<float, 16> theMat;
                int idx = 0;

                matrix mat1 = matrix(4,4);
                matrix mat2 = matrix(4,4);

                for(int j=0;j<4;j++){
                    for(int k=0;k<4;k++){
                        mat1(j,k) = my_matt[j][k];
                        mat2(j,k) = mol_to_origin_matt[j][k];
                    }
                }
                matrix mat3 = mat1 * mat2;

                for(int j=0;j<4;j++){
                    for(int k=0;k<4;k++){
                        theMat[idx] = mat3(k,j);
                        idx++;
                    }
                }

                matrices.push_back(theMat);
            }

            std::pair<coot::symmetry_info_t,std::vector<std::array<float, 16>>> thePair;
            thePair.first = si;
            thePair.second = matrices;
            return thePair;
        }

        std::vector<float> getFloats(unsigned nFloats) {
            std::vector<float> fs;
            for(unsigned i=0;i<nFloats;i++){
                fs.push_back(i*1.0);
            }
            return fs;
        }
        int add(int ic) {
            return ic + 1;
        }
        // A temporary molecule holding the atoms of cid_1 in imol_1 and of cid_2 in imol_2, so that the
        // single-molecule analyses (get_h_bonds_between_json, get_salt_bridges_json, XPID, FLEV...) can
        // look across two molecules. The first selection keeps its chain ids; a chain of the second
        // gets a new id if the first already uses its own. Residue numbers are kept. Dictionaries that
        // only the source molecules have are made available to the new one. Delete it with
        // delete_merged_molecule. Returns
        //   {"imol": n, "chains": [{"chainId": "A", "imol": imol_1 or imol_2, "sourceChainId": "A"}]}
        // or {"error": "..."}.
        std::string make_merged_molecule_json(int imol_1, const std::string &cid_1, int imol_2, const std::string &cid_2) {
            auto error = [] (const std::string &message) { return "{\"error\":\"" + message + "\"}"; };
            if (!is_valid_model_molecule(imol_1) || !is_valid_model_molecule(imol_2)) return error("invalid molecule");
            const int imol = copy_fragment_using_cid(imol_1, cid_1);
            if (imol < 0) return error("could not copy the first selection");
            // Named so that delete_merged_molecule knows its slot (and others') from a user's molecule
            (*this)[imol].set_molecule_name(MERGED_MOLECULE_NAME);
            // copy_fragment_using_cid makes a molecule even of an empty selection
            if ((*this)[imol].atom_sel.n_selected_atoms == 0) {
                delete_merged_molecule(imol);
                return error("nothing selected by the first cid");
            }
            mmdb::Manager *mol = get_mol(imol);
            // Its first model only: the second selection is added to that one, and every other model
            // would give the same contacts again
            for (int model = mol->GetNumberOfModels(); model > 1; model--) mol->DeleteModel(model);
            mol->FinishStructEdit();

            Json::Value chains(Json::arrayValue);
            auto add_chain = [&chains] (const std::string &id, int source_imol, const std::string &source_id) {
                Json::Value chain;
                chain["chainId"] = id;
                chain["imol"] = source_imol;
                chain["sourceChainId"] = source_id;
                chains.append(chain);
            };
            if (mmdb::Model *model = mol->GetModel(1))
                for (int ic = 0; ic < model->GetNumberOfChains(); ic++)
                    add_chain(model->GetChain(ic)->GetChainID(), imol_1, model->GetChain(ic)->GetChainID());
            const auto added = moorhen::append_selection(mol, get_mol(imol_2), cid_2);
            if (added.empty()) {
                delete_merged_molecule(imol);
                return error("nothing selected by the second cid");
            }
            for (const auto &[id, source_id] : added) add_chain(id, imol_2, source_id);
            (*this)[imol].atom_sel = make_asc(mol);

            // Dictionaries read for imol_1 or imol_2 only (not for every molecule), each residue type taken
            // from the molecule its atoms came from (imol_1 first if both have it): a lookup in the other
            // one would find the global dictionary and copy it instead of the source's own.
            // Coot never removes the dictionaries of a closed molecule, and this index may have been used
            // before (an earlier merged molecule, a molecule since deleted): what is still filed under it
            // is forgotten first, else it would be used instead of the copies.
            coot::protein_geometry &geom = get_geometry();
            std::set<std::string> second_chains;
            for (const auto &[id, source_id] : added) second_chains.insert(id);
            std::map<std::string, std::pair<bool, bool>> types; // type -> (in imol_1's atoms, in imol_2's)
            for (int i = 0; i < (*this)[imol].atom_sel.n_selected_atoms; i++) {
                mmdb::Atom *atom = (*this)[imol].atom_sel.atom_selection[i];
                auto &from = types[atom->GetResName()];
                (second_chains.count(atom->GetChainID()) ? from.second : from.first) = true;
            }
            std::set<std::string> type_names;
            for (const auto &[type, from] : types) type_names.insert(type);
            forget_dictionaries_of(imol, type_names);
            for (const auto &[type, from] : types)
                if (!(from.first && geom.copy_monomer_restraints(type, imol_1, imol)) && from.second)
                    geom.copy_monomer_restraints(type, imol_2, imol);
            merged_molecule_types[imol] = type_names;

            Json::Value root;
            root["imol"] = imol;
            root["chains"] = chains;
            Json::StreamWriterBuilder builder;
            builder["indentation"] = "";
            return Json::writeString(builder, root);
        }

        // Delete a molecule made by make_merged_molecule_json, with the dictionaries copied for it. Its
        // index is freed for reuse when it is the last one (and so are those of other merged molecules
        // deleted before it, now last). Only merged molecules, told apart by their name (a closed
        // molecule keeps it): the index of a molecule the user deleted stays taken, as elsewhere, so
        // that a new molecule does not take its number. By name rather than a list of indices, which
        // other code popping closed molecules (end_delete_closed_molecules) would leave stale.
        int delete_merged_molecule(int imol) {
            const int status = close_molecule(imol);
            const auto types = merged_molecule_types.find(imol);
            if (types != merged_molecule_types.end()) {
                forget_dictionaries_of(imol, types->second);
                merged_molecule_types.erase(types);
            }
            while (get_number_of_molecules() > 0) {
                const int last = static_cast<int>(get_number_of_molecules()) - 1;
                if (!(*this)[last].is_closed() || (*this)[last].get_name() != MERGED_MOLECULE_NAME) break;
                pop_back();
            }
            return status;
        }

    private:
        static constexpr const char *MERGED_MOLECULE_NAME = "moorhen-merged-molecule";
        // The residue types whose dictionaries were copied for each merged molecule
        std::map<int, std::set<std::string>> merged_molecule_types;

        // Remove the dictionaries filed under this molecule index only (not the global ones)
        void forget_dictionaries_of(int imol, const std::set<std::string> &types) {
            coot::protein_geometry &geom = get_geometry();
            for (const auto &type : types)
                while (geom.delete_mon_lib(type, imol)) {}
        }

    public:

        // Hydrogen bonds between two selections of a molecule (the second without the atoms of the
        // first). JSON, see selection-contacts.h.
        std::string get_h_bonds_between_json(int imol, const std::string &cid_1, const std::string &cid_2,
                                             bool mcdonald_and_thornton) {
            if (!is_valid_model_molecule(imol)) return "{\"error\":\"invalid molecule\"}";
            return moorhen::h_bonds_between_json(get_mol(imol), cid_1, cid_2, get_geometry(), imol, mcdonald_and_thornton);
        }

        // Salt bridges between two selections of a molecule. JSON, see selection-contacts.h.
        std::string get_salt_bridges_json(int imol, const std::string &cid_1, const std::string &cid_2, float max_distance) {
            if (!is_valid_model_molecule(imol)) return "{\"error\":\"invalid molecule\"}";
            return moorhen::salt_bridges_json(get_mol(imol), cid_1, cid_2, get_geometry(), imol, max_distance);
        }

        std::string rotamer_analysis_json(int imol_model) {
            coot::validation_information_t info = rotamer_analysis(imol_model);
            return moorhen::validation_information_t_to_json(info);
        }
        std::string ramachandran_analysis_json(int imol_model) {
            std::string ret = "";
            coot::validation_information_t info = ramachandran_analysis(imol_model);
            return moorhen::validation_information_t_to_json(info);
        }
        std::string peptide_omega_analysis_json(int imol_model) {
            std::string ret = "";
            coot::validation_information_t info = peptide_omega_analysis(imol_model);
            return moorhen::validation_information_t_to_json(info);
        }
        std::string density_correlation_analysis_json(int imol_model, int imol_map) {
            std::string ret = "";
            coot::validation_information_t info = density_correlation_analysis(imol_model,imol_map);
            return moorhen::validation_information_t_to_json(info);
        }
        std::string density_fit_analysis_json(int imol_model, int imol_map) {
            std::string ret = "";
            coot::validation_information_t info = density_fit_analysis(imol_model,imol_map);
            return moorhen::validation_information_t_to_json(info);
        }
        int writePDBASCII(int imol, const std::string &file_name) {
            const char *fname_cp = file_name.c_str();
            return get_mol(imol)->WritePDBASCII(fname_cp);
        }
        int writeCIFASCII(int imol, const std::string &file_name) {
            const auto mol = get_mol(imol);
            mmdb::Manager *mol_copy  = new mmdb::Manager;
            mol_copy->Copy(mol, mmdb::MMDBFCM_All);
            int ierr = mol_copy->WriteCIFASCII(file_name.c_str());
            return ierr;
        }
        // Coot's write_map: an EM map is written over the grid its file's data covered, so that a
        // map saved (and so a session, or a copy) comes back where it was.
        int writeCCP4Map(int imol, const std::string &file_name) {
            return write_map(imol, file_name);
        }
        int count_simple_mesh_vertices(const coot::simple_mesh_t &m) { return m.vertices.size(); }
        std::vector<float> go_to_blob_array(float x1, float y1, float z1, float x2, float y2, float z2, float contour_level){
            std::vector<float> o;
            std::pair<bool, clipper::Coord_orth> pp = molecules_container_t::go_to_blob(x1, y1, z1, x2, y2, z2, contour_level);
            if(pp.first){
                o.push_back(pp.second.x());
                o.push_back(pp.second.y());
                o.push_back(pp.second.z());
            }
            return o;
        }

        clipper::Spacegroup get_map_spacegroup(int imol){
            clipper::Spacegroup sg;
            if(is_valid_map_molecule(imol)){
                auto xMap = (*this)[imol].xmap;
                sg = xMap.spacegroup();
            }
            return sg;
        }

static double circular_center_of_mass(const std::vector<double>& proj)
{
    const double twopi = 2.0 * M_PI;

    double sx = 0.0;
    double sy = 0.0;

    const int n = int(proj.size());

    for (int i = 0; i < n; i++)
    {
        const double rho = proj[i];

        if (rho <= 0.0)
            continue;

        const double theta = twopi * double(i) / double(n);

        sx += rho * std::cos(theta);
        sy += rho * std::sin(theta);
    }

    if (sx == 0.0 && sy == 0.0)
        return 0.0;

    double theta = std::atan2(sy, sx);

    if (theta < 0.0)
        theta += twopi;

    return theta / twopi;
}


std::array<float,3> find_density_center_of_mass(
        int imol,
        bool positive_only = true)
{
    using namespace clipper;
    auto xMap = (*this)[imol].xmap;

    const Grid_sampling grid = xMap.grid_sampling();

    const int nu = grid.nu();
    const int nv = grid.nv();
    const int nw = grid.nw();

    std::vector<double> proj_u(nu, 0.0);
    std::vector<double> proj_v(nv, 0.0);
    std::vector<double> proj_w(nw, 0.0);

    // accumulate 1D projections
    for (Xmap<float>::Map_reference_index ix = xMap.first();
         !ix.last();
         ix.next())
    {
        const Coord_grid g = ix.coord();

        const int u = g.u();
        const int v = g.v();
        const int w = g.w();

        double rho = xMap[ix];

        if (positive_only && rho < 0.0)
            continue;

        proj_u[u] += rho;
        proj_v[v] += rho;
        proj_w[w] += rho;
    }

    // periodic center of mass in fractional coordinates
    const double fu = circular_center_of_mass(proj_u);
    const double fv = circular_center_of_mass(proj_v);
    const double fw = circular_center_of_mass(proj_w);

    // convert to orthogonal coordinates
    const Coord_frac cf(fu, fv, fw);
    const Coord_orth co = cf.coord_orth(xMap.cell());

    return {
        float(co.x()),
        float(co.y()),
        float(co.z())
    };
}


    std::pair<std::array<float,3>,float> get_map_bounding_sphere(int imol, double threshold)
    {
        const clipper::Xmap<float> &xMap = (*this)[imol].xmap;
        clipper::Grid_sampling gs = xMap.grid_sampling();
        clipper::Cell cell = xMap.cell();

        // Every grid point with its value: over the grid the map file's data covered when it is
        // known (an EM map's data need not start at 0: EMD-5524 is 288 points from -144, and over
        // the cell from 0 its density is cut into the cell's corners), else over the cell.
        const std::pair<bool, clipper::Grid_range> data_range = (*this)[imol].get_map_data_range();
        auto for_each_point = [&xMap, &data_range] (const auto &fn) {
            if (data_range.first) {
                const clipper::Coord_grid g0 = data_range.second.min(), g1 = data_range.second.max();
                for (int w = g0.w(); w <= g1.w(); w++)
                    for (int v = g0.v(); v <= g1.v(); v++) {
                        clipper::Xmap<float>::Map_reference_coord ix(xMap, clipper::Coord_grid(g0.u(), v, w));
                        for (int u = g0.u(); u <= g1.u(); u++, ix.next_u())
                            fn(clipper::Coord_grid(u, v, w), xMap[ix]);
                    }
            } else {
                for (clipper::Xmap<float>::Map_reference_index ix = xMap.first(); !ix.last(); ix.next())
                    fn(ix.coord(), xMap[ix]);
            }
        };

        std::pair<std::array<float,3>,float> result;
        std::array<float,3> center_array;

        int min_u = std::numeric_limits<int>::max(), max_u = std::numeric_limits<int>::min();
        int min_v = std::numeric_limits<int>::max(), max_v = std::numeric_limits<int>::min();
        int min_w = std::numeric_limits<int>::max(), max_w = std::numeric_limits<int>::min();

        bool found = false;

        // ---- First pass: bounding box ----
        for_each_point([&] (const clipper::Coord_grid &cg, float value) {
            if (value >= threshold)
            {
                found = true;

                min_u = std::min(min_u, cg.u());
                min_v = std::min(min_v, cg.v());
                min_w = std::min(min_w, cg.w());

                max_u = std::max(max_u, cg.u());
                max_v = std::max(max_v, cg.v());
                max_w = std::max(max_w, cg.w());
            }
        });

        if (!found) {
            result.first = {0.0, 0.0, 0.0};
            result.second = 0.0;
            return result;
        }

        // Convert box corners to orthogonal coords
        auto to_orth = [&](int u, int v, int w) {
            return clipper::Coord_grid(u,v,w)
                .coord_frac(gs)
                .coord_orth(cell);
        };

        clipper::Coord_orth omin = to_orth(min_u, min_v, min_w);
        clipper::Coord_orth omax = to_orth(max_u, max_v, max_w);

        // Center = midpoint of box
        clipper::Coord_orth center(
            0.5 * (omin.x() + omax.x()),
            0.5 * (omin.y() + omax.y()),
            0.5 * (omin.z() + omax.z())
        );

        // ---- Second pass: max radius ----
        double r2_max = 0.0;

        for_each_point([&] (const clipper::Coord_grid &cg, float value) {
            if (value >= threshold)
            {
                clipper::Coord_orth pos =
                    cg.coord_frac(gs).coord_orth(cell);

                double dx = pos.x() - center.x();
                double dy = pos.y() - center.y();
                double dz = pos.z() - center.z();

                double r2 = dx*dx + dy*dy + dz*dz;
                r2_max = std::max(r2_max, r2);
            }
        });

        double radius = std::sqrt(r2_max);

        center_array[0] = center.x();
        center_array[1] = center.y();
        center_array[2] = center.z();

        result.first = center_array;
        result.second = radius;

        return result;
    }

        double get_map_data_resolution(int imol){
            /* This can only work if associate_data_mtz_file_with_map has be called. */
            if(is_valid_map_molecule(imol)){
                try {
                    (*this)[imol].fill_fobs_sigfobs();
                    auto fobs = (*this)[imol].get_original_fobs_sigfobs();
                    auto reso = fobs->resolution();
                    return reso.limit();
                } catch(std::exception e){
                    //Presumably we do not have original fobs.
                }
            }
            return -1.0;
        }

        clipper::Cell get_map_cell(int imol){
            clipper::Cell cell;
            if(is_valid_map_molecule(imol)){
                auto xMap = (*this)[imol].xmap;
                cell = xMap.cell();
            }
            return cell;
        }

        void write_simple_mesh_to_3mf_xml_file(const coot::simple_mesh_t &sm, const std::string &file_name){
            std::string xml_header = R""""(<?xml version="1.0" encoding="UTF-8"?>
<model unit="millimeter" xml:lang="en-US" xmlns:m="http://schemas.microsoft.com/3dmanufacturing/material/2015/02" xmlns="http://schemas.microsoft.com/3dmanufacturing/core/2015/02">
  <metadata name="Title">Moorhen Model</metadata>
  <metadata name="Designer">The Moorhen Team</metadata>
  <resources>)"""";
            std::string xml_footer = R""""(</resources>
  <build>
    <item objectid="1" />
  </build>
</model>)"""";

            std::ofstream out(file_name);
            out << xml_header << std::endl;

            out << "<m:colorgroup id=\"2\">" << std::endl;
            out << std::hex;
            out.fill('0');
            for(const auto &tri : sm.triangles){
                int r = static_cast<int>((sm.vertices[tri[0]].color[0] + sm.vertices[tri[1]].color[0] + sm.vertices[tri[2]].color[0]) / 3.0 * 255.0);
                int g = static_cast<int>((sm.vertices[tri[0]].color[1] + sm.vertices[tri[1]].color[1] + sm.vertices[tri[2]].color[1]) / 3.0 * 255.0);
                int b = static_cast<int>((sm.vertices[tri[0]].color[2] + sm.vertices[tri[1]].color[2] + sm.vertices[tri[2]].color[2]) / 3.0 * 255.0);
                if(r>255) r = 255;
                if(g>255) g = 255;
                if(b>255) b = 255;
                out << "<m:color color=\"#" << std::setw(2) << r << std::setw(2) << g << std::setw(2) << b << "\"/>" << std::endl;
            }
            out << std::dec;
            out << "</m:colorgroup>" << std::endl;
            out << "<object id=\"1\" name=\"Moorhen model (colour)\" type=\"model\">" << std::endl;
            out << "<mesh>" << std::endl;
            out << "<vertices>" << std::endl;
            for(const auto &vert : sm.vertices){
                const auto &pos = vert.pos;
                out << "<vertex x=\"" << pos[0] << "\" y=\"" << pos[1] << "\" z=\"" << pos[2] << "\" />" << std::endl;
            }
            out << "</vertices>" << std::endl;
            out << "<triangles>" << std::endl;
            int itri = 0;
            for(const auto &tri : sm.triangles){
                out << "<triangle v1=\"" << tri[0] << "\" v2=\"" << tri[1] << "\" v3=\"" << tri[2] << "\" pid=\"2\" p1=\"" << itri << "\" />" << std::endl;
                itri++;
            }
            out << "</triangles>" << std::endl;
            out << "</mesh>" << std::endl;
            out << "</object>" << std::endl;

            out << xml_footer << std::endl;
            out.close();
        }

        void write_simple_mesh_to_obj_file(const coot::simple_mesh_t &sm, const std::string &file_name){

            std::ofstream out(file_name);
            for(const auto &vert : sm.vertices){
                const auto &pos = vert.pos;
                out << "v " << pos[0] << " " << pos[1] << " " << pos[2] << " 1.0" << std::endl;
            }
            for(const auto &vert : sm.vertices){
                const auto &norm = vert.normal;
                out << "vn " << norm[0] << " " << norm[1] << " " << norm[2] << std::endl;
            }
            for(const auto &tri : sm.triangles){
                out << "f " << tri[0]+1 << "//" << tri[0]+1 << " " << tri[1]+1 << "//" << tri[1]+1<< " " << tri[2]+1 << "//"  << tri[2]+1 << std::endl;
            }
            out.close();
        }

        void export_model_molecule_as_obj(int imol,
                                          const std::string &selection_cid,
                                          const std::string &mode,
                                          bool against_a_dark_background,
                                          float bonds_width, float atom_radius_to_bond_width_ratio, int smoothness_factor,
                                          bool draw_hydrogen_atoms_flag, bool draw_missing_residue_loops,
                                          const std::string &file_name) {

        if (is_valid_model_molecule(imol)) {
            bool show_atoms_as_aniso_flag = true;
            bool show_aniso_atoms_as_ortep_flag = false; // pass these

            coot::instanced_mesh_t im = get_bonds_mesh_for_selection_instanced(imol,  selection_cid,
                                                                mode,
                                                                against_a_dark_background,
                                                                bonds_width, atom_radius_to_bond_width_ratio,
                                                                show_atoms_as_aniso_flag,
                                                                show_aniso_atoms_as_ortep_flag,
                                                                false,
                                                                draw_hydrogen_atoms_flag,
                                                                smoothness_factor);

            coot::simple_mesh_t sm = coot::instanced_mesh_to_simple_mesh(im);
            //Now write this mesh as .obj
            write_simple_mesh_to_obj_file(sm,file_name);
        }
     }

     void export_molecular_representation_as_obj(int imol, const std::string &atom_selection_cid,
                                                 const std::string &colour_scheme, const std::string &style,
                                                 int secondary_structure_usage_flag,
                                                 const std::string &file_name) {

        if (is_valid_model_molecule(imol)) {
            coot::simple_mesh_t sm = get_molecular_representation_mesh(imol, atom_selection_cid, colour_scheme, style,
                                                                  secondary_structure_usage_flag);
            //Now write this mesh as .obj
            write_simple_mesh_to_obj_file(sm,file_name);
        }
     }
     void export_map_molecule_as_obj(int imol, float pos_x, float pos_y, float pos_z, float radius, float contour_level,
                                                   const std::string &file_name){
         if (is_valid_map_molecule(imol)) {
            coot::simple_mesh_t sm = get_map_contours_mesh(imol, pos_x, pos_y, pos_z, radius, contour_level);
            //Now write this mesh as .obj
            write_simple_mesh_to_obj_file(sm,file_name);
         } else {
            std::cout << "WARNING:: " << __FUNCTION__ << "(): not a valid map molecule " << imol << std::endl;
         }
     }

     void export_model_molecule_as_3mf_xml(int imol,
                                          const std::string &selection_cid,
                                          const std::string &mode,
                                          bool against_a_dark_background,
                                          float bonds_width, float atom_radius_to_bond_width_ratio, int smoothness_factor,
                                          bool draw_hydrogen_atoms_flag, bool draw_missing_residue_loops,
                                          const std::string &file_name) {

        if (is_valid_model_molecule(imol)) {
            bool show_atoms_as_aniso_flag = true;
            bool show_aniso_atoms_as_ortep_flag = false; // pass these

            coot::instanced_mesh_t im = get_bonds_mesh_for_selection_instanced(imol,  selection_cid,
                                                                mode,
                                                                against_a_dark_background,
                                                                bonds_width, atom_radius_to_bond_width_ratio,
                                                                show_atoms_as_aniso_flag,
                                                                show_aniso_atoms_as_ortep_flag,
                                                                false,
                                                                draw_hydrogen_atoms_flag,
                                                                smoothness_factor);

            coot::simple_mesh_t sm = coot::instanced_mesh_to_simple_mesh(im);
            //Now write this mesh as 3mf xml
            write_simple_mesh_to_3mf_xml_file(sm,file_name);
        }
     }

     void export_molecular_representation_as_3mf_xml(int imol, const std::string &atom_selection_cid,
                                                 const std::string &colour_scheme, const std::string &style,
                                                 int secondary_structure_usage_flag,
                                                 const std::string &file_name) {

        if (is_valid_model_molecule(imol)) {
            coot::simple_mesh_t sm = get_molecular_representation_mesh(imol, atom_selection_cid, colour_scheme, style,
                                                                  secondary_structure_usage_flag);
            //Now write this mesh as 3mf xml
            write_simple_mesh_to_3mf_xml_file(sm,file_name);
        }
     }
     void export_map_molecule_as_3mf_xml(int imol, float pos_x, float pos_y, float pos_z, float radius, float contour_level,
                                                   const std::string &file_name){
         if (is_valid_map_molecule(imol)) {
            coot::simple_mesh_t sm = get_map_contours_mesh(imol, pos_x, pos_y, pos_z, radius, contour_level);
            //Now write this mesh as 3mf xml
            write_simple_mesh_to_3mf_xml_file(sm,file_name);
         } else {
            std::cout << "WARNING:: " << __FUNCTION__ << "(): not a valid map molecule " << imol << std::endl;
         }
     }

     void export_metaballs_as_gltf(int imol, const std::string &cid_str, float gridSize, float radius, float isoLevel, const std::string &file_name) {
         PickableMesh sm = DrawMoorhenMetaBalls(imol, cid_str, gridSize, radius, isoLevel);
         //Now write this mesh as .glb
         bool as_binary = true; // test the extension of file_name
         float gltf_pbr_roughness = 0.2;
         float gltf_pbr_metalicity = 0.0;
         sm.mesh.export_to_gltf(file_name, gltf_pbr_roughness, gltf_pbr_metalicity, as_binary);
     }

     void export_metaballs_as_obj(int imol, const std::string &cid_str, float gridSize, float radius, float isoLevel, const std::string &file_name) {
         PickableMesh sm = DrawMoorhenMetaBalls(imol, cid_str, gridSize, radius, isoLevel);
         //Now write this mesh as .obj
         write_simple_mesh_to_obj_file(sm.mesh,file_name);
     }

     void export_metaballs_as_3mf_xml(int imol, const std::string &cid_str, float gridSize, float radius, float isoLevel, const std::string &file_name) {
         PickableMesh sm = DrawMoorhenMetaBalls(imol, cid_str, gridSize, radius, isoLevel);
         //Now write this mesh as 3mf xml
         write_simple_mesh_to_3mf_xml_file(sm.mesh,file_name);
     }

};

inline std::string GetAtomNameFromAtom(mmdb::Atom *atom){
    return std::string(atom->GetAtomName());
}

inline std::string GetChainIDFromAtom(mmdb::Atom *atom){
    return std::string(atom->GetChainID());
}

inline std::string GetLabelAsymIDFromAtom(mmdb::Atom *atom){
    return std::string(atom->GetLabelAsymID());
}

inline std::string GetLabelCompIDFromAtom(mmdb::Atom *atom){
    return std::string(atom->GetLabelCompID());
}

inline std::string GetInsCodeFromAtom(mmdb::Atom *atom){
    return std::string(atom->GetInsCode());
}

inline std::string GetResNameFromResidue(mmdb::Residue *res){
    return std::string(res->GetResName());
}

inline std::string GetChainIDFromResidue(mmdb::Residue *res){
    return std::string(res->GetChainID());
}

inline std::string GetLabelAsymIDFromResidue(mmdb::Residue *res){
    return std::string(res->GetLabelAsymID());
}

inline std::string GetLabelCompIDFromResidue(mmdb::Residue *res){
    return std::string(res->GetLabelCompID());
}

inline std::string GetInsCodeFromResidue(mmdb::Residue *res){
    return std::string(res->GetInsCode());
}

inline emscripten::val uint32ArrayFromVector(const std::vector<unsigned int> &uintArray){
    emscripten::val view{ emscripten::typed_memory_view(uintArray.size(), uintArray.data()) };
    auto result = emscripten::val::global("Uint32Array").new_(uintArray.size());
    result.call<void>("set", view);
    return result;
}

inline emscripten::val float32ArrayFromVector(const std::vector<float> &floatArray){
    emscripten::val view{ emscripten::typed_memory_view(floatArray.size(), floatArray.data()) };
    auto result = emscripten::val::global("Float32Array").new_(floatArray.size());
    result.call<void>("set", view);
    return result;
}

inline void setFloat32ArrayFromVector(const std::vector<float> &floatArray, const emscripten::val &v){
    emscripten::val view{ emscripten::typed_memory_view(floatArray.size(), floatArray.data()) };
    v.call<void>("set", view);
}

inline void setUint32ArrayFromVector(const std::vector<unsigned> &uintArray, const emscripten::val &v){
    emscripten::val view{ emscripten::typed_memory_view(uintArray.size(), uintArray.data()) };
    v.call<void>("set", view);
}

/*
 * Getting a mesh out to JavaScript without copying it several times over.
 *
 * These used to take the whole `coot::simple_mesh_t` by const reference. That reads as free
 * and is not: a simple_mesh_t crosses as an embind value_object, so every field is a separate
 * owned copy on the JavaScript side - which is why the worker has to call vertices.delete() -
 * and passing that object back to C++ reconstructs a simple_mesh_t, copying every field
 * again. Four accessor calls per conversion therefore copied the entire mesh four times
 * before any of them looked at a single vertex. On a ribosome's dishy bases, with a 400 MB
 * mesh, that was about 1.6 GB of copying and 618 ms.
 *
 * A registered vector is a bound CLASS, not a value object, so it crosses by reference and
 * costs nothing to pass. The caller already holds these handles - it needs them to delete
 * them - so handing one over is strictly less work than handing over the mesh.
 *
 * Gathering one attribute out of interleaved vertices still needs a staging buffer, because
 * typed_memory_view wants contiguous data and positions are 40 bytes apart. Indices do not:
 * see getTriangleIndicesFromTriangles.
 */

//! Positions, three floats per vertex.
inline void getPositionsFromVertices(const std::vector<coot::api::vnc_vertex> &vertices, const emscripten::val &v){
    std::vector<float> floatArray(vertices.size()*3);
    for(size_t i=0; i<vertices.size(); i++){
        floatArray[3*i]   = vertices[i].pos[0];
        floatArray[3*i+1] = vertices[i].pos[1];
        floatArray[3*i+2] = vertices[i].pos[2];
    }
    setFloat32ArrayFromVector(floatArray,v);
}

//! Normals as they are, three floats per vertex.
inline void getNormalsFromVertices(const std::vector<coot::api::vnc_vertex> &vertices, const emscripten::val &v){
    std::vector<float> floatArray(vertices.size()*3);
    for(size_t i=0; i<vertices.size(); i++){
        floatArray[3*i]   = vertices[i].normal[0];
        floatArray[3*i+1] = vertices[i].normal[1];
        floatArray[3*i+2] = vertices[i].normal[2];
    }
    setFloat32ArrayFromVector(floatArray,v);
}

//! Normals negated, for a mesh whose winding is being reversed as well.
//!
//! There used to be a third function here, getReversedNormalsFromSimpleMesh3, which was
//! byte-identical to the unreversed one - it negated nothing, despite the name. It served the
//! permuted-but-keep-normals path, which is what getNormalsFromVertices already does, so it
//! has gone rather than being carried over.
inline void getReversedNormalsFromVertices(const std::vector<coot::api::vnc_vertex> &vertices, const emscripten::val &v){
    std::vector<float> floatArray(vertices.size()*3);
    for(size_t i=0; i<vertices.size(); i++){
        floatArray[3*i]   = -vertices[i].normal[0];
        floatArray[3*i+1] = -vertices[i].normal[1];
        floatArray[3*i+2] = -vertices[i].normal[2];
    }
    setFloat32ArrayFromVector(floatArray,v);
}

//! Colours, four floats per vertex.
inline void getColoursFromVertices(const std::vector<coot::api::vnc_vertex> &vertices, const emscripten::val &v){
    std::vector<float> floatArray(vertices.size()*4);
    for(size_t i=0; i<vertices.size(); i++){
        floatArray[4*i]   = vertices[i].color[0];
        floatArray[4*i+1] = vertices[i].color[1];
        floatArray[4*i+2] = vertices[i].color[2];
        floatArray[4*i+3] = vertices[i].color[3];
    }
    setFloat32ArrayFromVector(floatArray,v);
}

//! Triangle indices, viewed in place with no staging buffer at all.
//!
//! A g_triangle is three unsigned ints and nothing else, so a vector of them is already the
//! flat index array JavaScript wants. The static_assert is the whole safety of this: add a
//! member to g_triangle, or give it a vtable, and it fails to compile here rather than
//! silently handing out garbage. g_triangle_with_colour_index exists and derives from it,
//! which is exactly the sort of change that would otherwise slip through.
inline void getTriangleIndicesFromTriangles(const std::vector<g_triangle> &triangles, const emscripten::val &v){
    static_assert(sizeof(g_triangle) == 3*sizeof(unsigned int),
                  "g_triangle is no longer three bare unsigned ints, so its vector cannot be "
                  "viewed as a flat index array");
    static_assert(std::is_standard_layout<g_triangle>::value,
                  "g_triangle is no longer standard layout");
    emscripten::val view{ emscripten::typed_memory_view(
        triangles.size()*3, reinterpret_cast<const unsigned int *>(triangles.data())) };
    v.call<void>("set", view);
}

//! Triangle indices with the second and third corners swapped, reversing the winding.
inline void getPermutedTriangleIndicesFromTriangles(const std::vector<g_triangle> &triangles, const emscripten::val &v){
    std::vector<unsigned int> uintArray(triangles.size()*3);
    for(size_t i=0; i<triangles.size(); i++){
        uintArray[3*i]   = triangles[i].point_id[0];
        uintArray[3*i+1] = triangles[i].point_id[2];
        uintArray[3*i+2] = triangles[i].point_id[1];
    }
    setUint32ArrayFromVector(uintArray,v);
}

//! The three edges of each triangle, as six indices, for drawing it as lines.
inline void getLineIndicesFromTriangles(const std::vector<g_triangle> &triangles, const emscripten::val &v){
    std::vector<unsigned int> uintArray(triangles.size()*6);
    for(size_t i=0; i<triangles.size(); i++){
        const auto &idx = triangles[i].point_id;
        uintArray[6*i]   = idx[0];
        uintArray[6*i+1] = idx[1];
        uintArray[6*i+2] = idx[0];
        uintArray[6*i+3] = idx[2];
        uintArray[6*i+4] = idx[1];
        uintArray[6*i+5] = idx[2];
    }
    setUint32ArrayFromVector(uintArray,v);
}

inline void getTextureArray(const texture_as_floats_t &m, const emscripten::val &v){
    const auto &image_data = m.image_data;
    const auto &width = m.width;
    const auto &height = m.height;

    std::vector<float> floatArray;
    floatArray.reserve(width*height);

    auto s = width*height;

    for(int i=0;i<s;i++){
        floatArray.push_back(image_data[i]);
    }

    setFloat32ArrayFromVector(floatArray,v);

}








inline emscripten::val getPositionsFromSimpleMesh(const coot::simple_mesh_t &m){

    const auto &vertices = m.vertices;

    std::vector<float> floatArray;
    floatArray.reserve(vertices.size()*3);

    for(const auto &v : vertices){
        floatArray.push_back(v.pos[0]);
        floatArray.push_back(v.pos[1]);
        floatArray.push_back(v.pos[2]);
    }

    return float32ArrayFromVector(floatArray);

}

inline emscripten::val getReversedNormalsFromSimpleMesh(const coot::simple_mesh_t &m){

    const auto &vertices = m.vertices;

    std::vector<float> floatArray;
    floatArray.reserve(vertices.size()*3);

    for(const auto &v : vertices){
        floatArray.push_back(-v.normal[0]);
        floatArray.push_back(-v.normal[1]);
        floatArray.push_back(-v.normal[2]);
    }

    return float32ArrayFromVector(floatArray);

}

inline emscripten::val getNormalsFromSimpleMesh(const coot::simple_mesh_t &m){

    const auto &vertices = m.vertices;

    std::vector<float> floatArray;
    floatArray.reserve(vertices.size()*3);

    for(const auto &v : vertices){
        floatArray.push_back(v.normal[0]);
        floatArray.push_back(v.normal[1]);
        floatArray.push_back(v.normal[2]);
    }

    return float32ArrayFromVector(floatArray);

}

inline void getFloat32ArrayFromVector(const std::vector<float> &v, const emscripten::val &eval){
    std::vector<float> floatArray;
    floatArray.reserve(v.size());

    for(const auto &val : v){
        floatArray.push_back(val);
    }
    setFloat32ArrayFromVector(floatArray,eval);

}

inline void getUint32ArrayFromVector(const std::vector<unsigned> &v, const emscripten::val &eval){
    std::vector<unsigned> unsignedArray;
    unsignedArray.reserve(v.size());

    for(const auto &val : v){
        unsignedArray.push_back(val);
    }
    setUint32ArrayFromVector(unsignedArray,eval);

}

inline emscripten::val getColoursFromSimpleMesh(const coot::simple_mesh_t &m){

    const auto &vertices = m.vertices;

    std::vector<float> floatArray;
    floatArray.reserve(vertices.size()*4);

    for(const auto &v : vertices){
        floatArray.push_back(v.color[0]);
        floatArray.push_back(v.color[1]);
        floatArray.push_back(v.color[2]);
        floatArray.push_back(v.color[3]);
    }

    return float32ArrayFromVector(floatArray);

}

inline emscripten::val getTriangleIndicesFromSimpleMesh(const coot::simple_mesh_t &m){

    const auto &triangles = m.triangles;

    std::vector<unsigned int> uintArray;
    uintArray.reserve(triangles.size()*3);

    for(const auto &t : triangles){
        auto &idx = t.point_id;
        uintArray.push_back(idx[0]);
        uintArray.push_back(idx[1]);
        uintArray.push_back(idx[2]);
    }

    return uint32ArrayFromVector(uintArray);

}

inline emscripten::val getPermutedTriangleIndicesFromSimpleMesh(const coot::simple_mesh_t &m){

    const auto &triangles = m.triangles;

    std::vector<unsigned int> uintArray;
    uintArray.reserve(triangles.size()*3);

    for(const auto &t : triangles){
        auto &idx = t.point_id;
        uintArray.push_back(idx[0]);
        uintArray.push_back(idx[2]);
        uintArray.push_back(idx[1]);
    }

    return uint32ArrayFromVector(uintArray);

}


inline emscripten::val getLineIndicesFromSimpleMesh(const coot::simple_mesh_t &m){

    const auto &triangles = m.triangles;

    std::vector<unsigned int> uintArray;
    uintArray.reserve(triangles.size()*6);

    for(const auto &t : triangles){
        auto &idx = t.point_id;
        uintArray.push_back(idx[0]);
        uintArray.push_back(idx[1]);
        uintArray.push_back(idx[0]);
        uintArray.push_back(idx[2]);
        uintArray.push_back(idx[1]);
        uintArray.push_back(idx[2]);
    }

    return uint32ArrayFromVector(uintArray);

}

// The smooth surface's atoms from a Float32Array packed x, y, z, van der Waals radius per atom.
inline std::vector<smooth_surface::atom_t> smoothSurfaceAtoms(const emscripten::val &packedAtoms) {
    auto packed = emscripten::convertJSArrayToNumberVector<float>(packedAtoms);
    std::vector<smooth_surface::atom_t> atoms(packed.size() / 4);
    for (size_t i = 0; i < atoms.size(); i++) atoms[i] = {packed[4 * i], packed[4 * i + 1], packed[4 * i + 2], packed[4 * i + 3]};
    return atoms;
}

// Its options from a JS object (spacing, sigma, maxShift, openRadius, openUncapped, healBlur, refine;
// threads); anything left out is the default.
inline smooth_surface::options_t smoothSurfaceOptions(const emscripten::val &optionsObject) {
    smooth_surface::options_t options;
    auto option = [&](const char *name) { return optionsObject.isUndefined() || optionsObject.isNull() ? emscripten::val::undefined() : optionsObject[name]; };
    if (!option("spacing").isUndefined()) options.spacing = option("spacing").as<double>();
    if (!option("sigma").isUndefined()) options.sigma = option("sigma").as<double>();
    if (!option("maxShift").isUndefined()) options.max_shift = option("maxShift").as<double>();  // Infinity passes as infinity
    if (!option("openRadius").isUndefined()) options.open_radius = option("openRadius").as<double>();
    if (!option("refine").isUndefined()) options.refine = option("refine").as<bool>();
    if (!option("openUncapped").isUndefined()) options.open_uncapped = option("openUncapped").as<bool>();
    if (!option("healBlur").isUndefined()) options.heal_blur = option("healBlur").as<double>();
    if (!option("threads").isUndefined()) options.threads = option("threads").as<int>();
    return options;
}

/*
 * Moorhen's smooth surface (smooth-surface.hh) of atoms packed as a Float32Array (x, y, z, van der
 * Waals radius per atom), with an Int32Array residue index per atom, and an options object (spacing,
 * sigma, maxShift, openRadius, openUncapped, healBlur, refine; threads) - anything left out is the default. Returns the
 * surface (positions, normals, indices, atom, other, weight, near, nearGap, as typed arrays: the
 * AtomSurface of baby-gru/src/utils/smoothSurface.ts) plus the grid and timings for the log; null if
 * there is nothing to contour.
 */
inline emscripten::val smoothSurfaceFromAtoms(const emscripten::val &packedAtoms, const emscripten::val &residueOfObject,
                                              double probe, const emscripten::val &optionsObject) {
    auto residue_of = emscripten::convertJSArrayToNumberVector<int32_t>(residueOfObject);
    std::vector<smooth_surface::atom_t> atoms = smoothSurfaceAtoms(packedAtoms);
    smooth_surface::options_t options = smoothSurfaceOptions(optionsObject);
    smooth_surface::surface_t s = smooth_surface::surface_from_atoms(atoms, residue_of, probe, options);
    if (s.indices.empty()) return emscripten::val::null();
    // A typed array of the JS type `type` holding a copy of `data`. The length goes over as a double:
    // a size_t is a BigInt in JS in the 64-bit build, which a typed array constructor refuses.
    auto copy = [](const char *type, const auto &data) {
        emscripten::val view{ emscripten::typed_memory_view(data.size(), data.data()) };
        emscripten::val result = emscripten::val::global(type).new_(double(data.size()));
        result.template call<void>("set", view);
        return result;
    };
    auto result = emscripten::val::object();
    result.set("positions", copy("Float32Array", s.positions));
    result.set("normals", copy("Float32Array", s.normals));
    result.set("indices", copy("Uint32Array", s.indices));
    result.set("atom", copy("Int32Array", s.atom));
    result.set("other", copy("Int32Array", s.other));
    result.set("weight", copy("Float32Array", s.weight));
    result.set("near", copy("Int32Array", s.near));
    result.set("nearGap", copy("Float32Array", s.near_gap));
    auto grid = emscripten::val::object();
    grid.set("nx", s.nx); grid.set("ny", s.ny); grid.set("nz", s.nz); grid.set("spacing", s.spacing);
    result.set("grid", grid);
    auto timings = emscripten::val::object();
    timings.set("sas", s.timings.sas); timings.set("seeds", s.timings.seeds); timings.set("transform", s.timings.transform);
    timings.set("distance", s.timings.distance); timings.set("blur", s.timings.blur); timings.set("contour", s.timings.contour);
    timings.set("atoms", s.timings.atoms);
    result.set("timings", timings);
    return result;
}

/*
 * The smooth surface's field only, for the rest to be made on the GPU (baby-gru/src/WebGPUComponents/
 * smoothSurface): the same atoms and options as smoothSurfaceFromAtoms; returns { input, nx, ny, nz,
 * origin, spacing, timings } - `input` the field ready to contour (a Float32Array, x fastest:
 * negative inside, the surface at 0, iso - field as surface_from_atoms contours it) - or null if
 * there are no atoms.
 */
inline emscripten::val smoothSurfaceFieldFromAtoms(const emscripten::val &packedAtoms, double probe, const emscripten::val &optionsObject) {
    std::vector<smooth_surface::atom_t> atoms = smoothSurfaceAtoms(packedAtoms);
    smooth_surface::options_t o = smoothSurfaceOptions(optionsObject);
    smooth_surface::grid_t grid = smooth_surface::ses_field(atoms, probe, o.spacing, o.sigma, o.max_shift, o.open_radius, o.threads,
                                                            o.open_uncapped, o.heal_blur);
    if (grid.field.empty()) return emscripten::val::null();
    for (auto &v : grid.field) v = float(grid.iso - v);
    emscripten::val view{ emscripten::typed_memory_view(grid.field.size(), grid.field.data()) };
    emscripten::val input = emscripten::val::global("Float32Array").new_(double(grid.field.size()));
    input.call<void>("set", view);
    auto result = emscripten::val::object();
    result.set("input", input);
    result.set("nx", grid.nx); result.set("ny", grid.ny); result.set("nz", grid.nz);
    auto origin = emscripten::val::array();
    for (int k = 0; k < 3; k++) origin.call<void>("push", grid.origin[k]);
    result.set("origin", origin);
    result.set("spacing", grid.spacing);
    auto timings = emscripten::val::object();
    timings.set("sas", grid.timings.sas); timings.set("seeds", grid.timings.seeds); timings.set("transform", grid.timings.transform);
    timings.set("distance", grid.timings.distance); timings.set("blur", grid.timings.blur);
    result.set("timings", timings);
    return result;
}

/*
 * The smooth surface's field up to the opening, unblurred, for the blur and everything after to be made
 * on the GPU (baby-gru/src/WebGPUComponents/smoothSurface, stage 2): the same atoms and options as
 * smoothSurfaceFromAtoms; returns { field, changed, interior, clamp, nx, ny, nz, origin, spacing,
 * timings } - `field` a Float32Array (x fastest, positive inside), `changed` a Uint8Array (255 where the
 * opening changed the field) or null when neither openUncapped nor healBlur wants it, `interior` the
 * points inside (the volume the level keeps) - or null if there are no atoms.
 */
inline emscripten::val smoothSurfaceUnblurredFieldFromAtoms(const emscripten::val &packedAtoms, double probe, const emscripten::val &optionsObject) {
    std::vector<smooth_surface::atom_t> atoms = smoothSurfaceAtoms(packedAtoms);
    smooth_surface::options_t o = smoothSurfaceOptions(optionsObject);
    smooth_surface::grid_t grid = smooth_surface::ses_field_unblurred(atoms, probe, o.spacing, o.sigma, o.max_shift, o.open_radius, o.threads,
                                                                      o.open_uncapped, o.heal_blur);
    if (grid.field.empty()) return emscripten::val::null();
    auto copy = [](const char *type, const auto &data) {
        emscripten::val view{ emscripten::typed_memory_view(data.size(), data.data()) };
        emscripten::val result = emscripten::val::global(type).new_(double(data.size()));
        result.template call<void>("set", view);
        return result;
    };
    auto result = emscripten::val::object();
    result.set("field", copy("Float32Array", grid.field));
    result.set("changed", grid.changed.empty() ? emscripten::val::null() : copy("Uint8Array", grid.changed));
    result.set("interior", double(grid.interior));
    result.set("clamp", grid.clamp);
    result.set("nx", grid.nx); result.set("ny", grid.ny); result.set("nz", grid.nz);
    auto origin = emscripten::val::array();
    for (int k = 0; k < 3; k++) origin.call<void>("push", grid.origin[k]);
    result.set("origin", origin);
    result.set("spacing", grid.spacing);
    auto timings = emscripten::val::object();
    timings.set("sas", grid.timings.sas); timings.set("seeds", grid.timings.seeds); timings.set("transform", grid.timings.transform);
    timings.set("distance", grid.timings.distance);
    result.set("timings", timings);
    return result;
}

inline emscripten::val testFloat32Array(const emscripten::val &floatArrayObject){

    auto floatArray = emscripten::convertJSArrayToNumberVector<float>(floatArrayObject);
    unsigned int length = floatArray.size();

    std::cout << "In testFloat32Array " << length << " " << floatArray[0] << std::endl;
    floatArray[0] = 555.555;

    emscripten::val view{ emscripten::typed_memory_view(floatArray.size(), floatArray.data()) };
    auto result = emscripten::val::global("Float32Array").new_(floatArray.size());
    // copy data from generated floatArray to return object
    result.call<void>("set", view);
    return result;
}

inline void unzipFileToFP(const std::string &file_name, FILE *fp){

    const int LENGTH = 1024;
    struct stat s;
    int fstat = stat(file_name.c_str(), &s);
    if (fstat == 0) {
        gzFile file = gzopen(file_name.c_str(), "rb");
        int z_status = Z_OK;
        unsigned char buffer[LENGTH];
        size_t read_pos = 0;
        while (!gzeof(file)) {
            int bytes_read = gzread(file, buffer, LENGTH - 1);
            const char *error_message = gzerror(file, &z_status);
            if ((bytes_read == -1) || z_status != Z_OK) {
                std::cerr << "WARNING:: gz read error for " << file_name << " "
                    << error_message << std::endl;
                break;
            }
            if(bytes_read>0){
                int bytes_wrote = fwrite(buffer,1,bytes_read,fp);
                if(bytes_wrote==-1) {
                    std::cerr << "Failed to write in unzipFileToFP" << std::endl;
                    return;
                }
            }
        }
        z_status = gzclose_r(file);
        if (z_status != Z_OK) {
            std::cerr << "WARNING:: gz close read error for " << file_name << std::endl;
        }
    } else {
        std::cerr << "Error in unzipFileToFP, file " << file_name<< " does not exist" << std::endl;
    }
}


inline void unpackCootDataFile(const std::string &fileName, bool doUnzip, const std::string &unzipFileName, const std::string &targetDir){

    char *cwd;
    if(targetDir.length()>0){
        char buf[4096];
        cwd = getcwd(buf,4096);
        const char *dir_cp = targetDir.c_str();
        chdir(dir_cp);
    }

    const char *fn_cp;

    if(doUnzip){
        fn_cp = unzipFileName.c_str();
        FILE *tf = fopen(fn_cp, "wb+");
        if(!tf) perror("fopen:");
        unzipFileToFP(fileName,tf);
        fclose(tf);
    } else {
        std::cout << "Not unzipping (file already unzipped)" << std::endl;
        fn_cp = fileName.c_str();
    }

    FILE *a = fopen(fn_cp, "rb");
    untar(a, fn_cp);
    fclose(a);

    if(targetDir.length()>0){
        chdir(cwd);
    }
}

std::pair<std::string,std::string> SmallMoleculeCifToMMCif(const std::string &small_molecule_cif);

inline int run_conkit_validate_with_exception(ValidateOptions& opts){
    try {
        return run_conkit_validate(opts);
    } catch(std::exception e){
        //ConKit failed ...
        std::cout << "ConKit failed ..." << std::endl;
        return -1;
    }
}

