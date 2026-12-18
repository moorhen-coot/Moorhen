/*
   glycoblocks.cc: Moorhen (WebCoot) Molecular Graphics Program
   Derived from From pygl/build_tree_primitives.cc: CCP4MG Molecular Graphics Program
   Copyright (C) 2001-2008 University of York, CCLRC
   Copyright (C) 2009-2011 University of York
   Copyright (C) 2012-2023 STFC

   This library is free software: you can redistribute it and/or
   modify it under the terms of the GNU Lesser General Public License
   version 3, modified in accordance with the provisions of the 
   license to address the requirements of UK law.

   You should have received a copy of the modified GNU Lesser General 
   Public License along with this library.  If not, copies may be 
   downloaded from http://www.ccp4.ac.uk/ccp4license.php

   This program is distributed in the hope that it will be useful,
   but WITHOUT ANY WARRANTY; without even the implied warranty of
   MERCHANTABILITY or FITNESS FOR A PARTICULAR PURPOSE.  See the
   GNU Lesser General Public License for more details.
 */

#ifdef _WIN32
#define NOMINMAX
#include <windows.h>
#undef AddAtom
#endif

#include <iostream>
#include <set>
#include <stdlib.h>
#include "Cartesian.hh"
#include "ccp4mg-utils/matrix.h"
#include <vector>
#include <utility>
#include <algorithm>
#include <map>
#include <math.h>
#include <string>
#include <string.h>
#include <stdlib.h>
#include <mmdb2/mmdb_manager.h>
#include <sstream>
#include <iostream>
#include <iomanip>
#include <functional>

#include "api/instancing.hh"
#include "glycoblocks_aliases.h"
/*
//FIXME - only makes sense in context of molecules_container_t
#include "molecules_container.hh"
#include "coot-utils/coot-h-bonds.hh"
*/

#ifndef M_PI
#define M_PI 3.141592653589793238462643
#endif
#define PIBY2 (M_PI * 2)

// TODO - Generate mesh

/*
   cylinders - hbonds, covalent linkages
   cylinders - blocks GLC, BGC, GLA, GAL, MAN, BMA 
   square prism - blocks NDG, A2G, NGA, BM3, KDM, KDN, SIA, SLB
   triangular prism - blocks FUC, FUL
   star prism - blocks XYS, XYP
   diamond prism (whole or divided) - blocks GCU, BDP, GTR, ADA, MAV, BEM, IDR, IDS, SIA, KDN, ...

 */

using namespace mmdb;
using namespace coot;

std::vector<std::string> sugarResidues {"KDN","KDM","A2G", "NDG", "GAL","GLA","GLC","MAN","NGA","NAG","RAM","RIB","RIP","XYS","SUC","RER","BGC","LAT","LBT","BNG","BOG","AGC","GCD","IDT","BM3","BMA","GLO","DMU","LMT","TRE","FFC","XYP","SIA","SLB","FUC","FCA","FCB","FUL","GCS","GCU","BDP","GTR", "ADA", "MAV", "BEM", "IDR","PA1","TDX","CXY","RBY","XYL","DGU","SI3","GC4","GCV","GCW","IDS","REL","NBG","NG1","NG6","XLS","SGN","ARA","ARB","AHR","FUB","6MN","GLP","GP4","FRU","Z9N","LFR","BDF","SOE","PSV","XXM","KDO","KDA","GMH","AMU","MUB","ABE","TYV","6PZ","NGC","NGE","3MK","SHD","Z6H","4GL","GL0","GUP","Z8H","SDY","ZEE","G6D","YYK","RM4","XXR","66O","Z9W","49T","DDA","RAE","Z5J","PZU","Z3U","289","1S4","MUR","T6T","LXB","ALL","ZCD","NAA","LXZ","X6X","95Z","LGU","X1X","LDY","B6D"};

// Modified/derivative monosaccharides drawn as their base (glycoblocks_aliases.h).
static const glyco_alias_t *findGlycoAlias(const std::string &resName){
    static std::map<std::string, const glyco_alias_t*> aliasMap;
    if(aliasMap.empty())
        for(const auto &a : glycoAliases) aliasMap[a.code] = &a;
    auto it = aliasMap.find(resName);
    return it==aliasMap.end() ? nullptr : it->second;
}

bool isSugar(const std::string &resName){
    if (std::find(std::begin(sugarResidues), std::end(sugarResidues), resName) != std::end(sugarResidues))
        return true;
    if (findGlycoAlias(resName))
        return true;
    return false;
}

bool isSugar(const char *resName){
    return isSugar(std::string(resName));
}

glm::mat4 get_orientation_matrix(const Cartesian &moving, const Cartesian &target){
    
    Cartesian v = Cartesian::CrossProduct(moving,target);
    double s = v.length();
    double c = dot_product(moving,target);
    //std::cout << "v: " << v << std::endl;
    //std::cout << "s: " << s << std::endl;

    glm::mat4 R(1.0f);

    if(c+1>1e-5){
        matrix vx(3,3);
        vx(0,0) = 0.0;
        vx(0,1) = -v.get_z();
        vx(0,2) =  v.get_y();

        vx(1,0) =  v.get_z();
        vx(1,1) = 0.0;
        vx(1,2) = -v.get_x();

        vx(2,0) = -v.get_y();
        vx(2,1) =  v.get_x();
        vx(2,2) = 0.0;

        matrix vxsq = vx * vx;
        vxsq = 1/(1+c) * vxsq;

        //std::cout << vx << std::endl;
        //std::cout << vxsq << std::endl;

        R[0][0] += vx(0,0) + vxsq(0,0);
        R[0][1] += vx(0,1) + vxsq(0,1);
        R[0][2] += vx(0,2) + vxsq(0,2);
        R[1][0] += vx(1,0) + vxsq(1,0);
        R[1][1] += vx(1,1) + vxsq(1,1);
        R[1][2] += vx(1,2) + vxsq(1,2);
        R[2][0] += vx(2,0) + vxsq(2,0);
        R[2][1] += vx(2,1) + vxsq(2,1);
        R[2][2] += vx(2,2) + vxsq(2,2);

    } else {
        R[1][1] = -1;
    }

    return R;
}

enum { NOLINE, LINE, DASHLINE, ARROW, DASHARROW, CYLINDER, CYLINDERARROW, CONE, DASHCYLINDER, DASHCYLINDERARROW };

std::string FloatToString(float n, int precision){
    std::stringstream stream;
    stream << std::fixed << std::setprecision(precision) << n;
    std::string s = stream.str();
    return s;
}

Cartesian MidPoint(const std::vector<Cartesian> &v1){
    Cartesian v;
    if(v1.size()==0) return v;
    for(unsigned i=0;i<v1.size();i++)
        v += v1[i];
    double frac = 1.0 / v1.size();
    return v.by_scalar(frac);
}

void SelectAminoNotHet (Manager *molHnd, int selHnd, mmdb::SELECTION_TYPE selType, int iModel, mmdb::cpstr Chains, int ResNo1, mmdb::cpstr Ins1,
        int ResNo2, mmdb::cpstr Ins2, mmdb::cpstr RNames, mmdb::cpstr ANames, mmdb::cpstr Elements, mmdb::cpstr altLocs, mmdb::SELECTION_KEY selKey ){
    int aminoSel = molHnd->NewSelection();

    molHnd->Select(aminoSel,selType,iModel,Chains,ResNo1,Ins1,ResNo2,Ins2,RNames,ANames,Elements,altLocs,mmdb::SKEY_NEW);

    if(selType==mmdb::STYPE_RESIDUE){
        int nSelRes;
        mmdb::Residue** selRes;
        molHnd->GetSelIndex(aminoSel,selRes,nSelRes);
        for(int ires=0;ires<nSelRes;ires++){
            if(selRes[ires]&&selRes[ires]->nAtoms>0&&(strncmp(selRes[ires]->name,"MSE",3)==0)){
                continue;
            }
            if(selRes[ires]&&selRes[ires]->nAtoms>0&&selRes[ires]->GetAtom(0)){
                if(selRes[ires]->GetAtom(0)->Het){
                    molHnd->SelectResidue(aminoSel,selRes[ires],mmdb::STYPE_RESIDUE,mmdb::SKEY_CLR,false);
                }
            }
        }
        molHnd->MakeSelIndex(aminoSel);
    }else if(selType==mmdb::STYPE_ATOM){
        int nSelAtoms;
        mmdb::Atom** selAtoms;
        molHnd->GetSelIndex(aminoSel,selAtoms,nSelAtoms);
        for(int iat=0;iat<nSelAtoms;iat++){
            if(selAtoms[iat]){
                if(selAtoms[iat]->Het&&(strncmp(selAtoms[iat]->residue->name,"MSE",3)!=0)){
                    molHnd->SelectAtom(aminoSel,selAtoms[iat],mmdb::SKEY_CLR,false);
                }
            }
        }
        molHnd->MakeSelIndex(aminoSel);
    }
    // else do nothing ... Should we do STYPE_CHAIN and STYPE_MODEL?

    molHnd->Select(selHnd,selType,aminoSel,selKey);

    molHnd->DeleteSelection(aminoSel);
}

// Build a flat prism (z = -1..1, like the other glyco shapes) from a convex 2D polygon given
// anticlockwise. If open_last_edge is true, the side face for the edge from the last vertex back
// to the first is left out - used for half shapes, where that face would be hidden inside the
// other half (cf. the bi_square meshes).
static void make_prism_geom(coot::instanced_geometry_t &geom, const std::vector<glm::vec2> &poly, bool open_last_edge, const std::string &name){
    std::vector<coot::api::vn_vertex> vertices;
    std::vector<g_triangle> triangles;
    const unsigned n = poly.size();
    for(unsigned i=0;i<n;i++)
        vertices.push_back(coot::api::vn_vertex(glm::vec3(poly[i].x,poly[i].y, 1),glm::vec3( 0,  0,  1)));
    for(unsigned i=0;i<n;i++)
        vertices.push_back(coot::api::vn_vertex(glm::vec3(poly[i].x,poly[i].y,-1),glm::vec3( 0,  0, -1)));
    for(unsigned i=1;i+1<n;i++){
        triangles.push_back(g_triangle(  0,    i,  i+1));
        triangles.push_back(g_triangle(n+i,    n, n+i+1));
    }
    const unsigned nedges = open_last_edge ? n-1 : n;
    for(unsigned i=0;i<nedges;i++){
        const glm::vec2 p0 = poly[i];
        const glm::vec2 p1 = poly[(i+1)%n];
        glm::vec3 normal(p1.y-p0.y, -(p1.x-p0.x), 0); // outward for an anticlockwise polygon
        normal = normal / sqrtf(normal.x*normal.x + normal.y*normal.y);
        const unsigned k = vertices.size();
        vertices.push_back(coot::api::vn_vertex(glm::vec3(p0.x,p0.y,-1),normal));
        vertices.push_back(coot::api::vn_vertex(glm::vec3(p1.x,p1.y,-1),normal));
        vertices.push_back(coot::api::vn_vertex(glm::vec3(p1.x,p1.y, 1),normal));
        vertices.push_back(coot::api::vn_vertex(glm::vec3(p0.x,p0.y, 1),normal));
        triangles.push_back(g_triangle(  k,  k+1,  k+2));
        triangles.push_back(g_triangle(  k,  k+2,  k+3));
    }
    geom.vertices = vertices;
    geom.triangles = triangles;
    geom.name = name;
}

class glyco_shapes_t {
  public:
    glyco_shapes_t(){
        // SQUARE
        std::vector<coot::api::vn_vertex> square_vertices;
        square_vertices.push_back(coot::api::vn_vertex(glm::vec3(-1, -1,  1),glm::vec3( 0,  0,  1)));
        square_vertices.push_back(coot::api::vn_vertex(glm::vec3( 1, -1,  1),glm::vec3( 0,  0,  1)));
        square_vertices.push_back(coot::api::vn_vertex(glm::vec3( 1,  1,  1),glm::vec3( 0,  0,  1)));
        square_vertices.push_back(coot::api::vn_vertex(glm::vec3(-1,  1,  1),glm::vec3( 0,  0,  1)));
        square_vertices.push_back(coot::api::vn_vertex(glm::vec3(-1, -1, -1),glm::vec3( 0,  0, -1)));
        square_vertices.push_back(coot::api::vn_vertex(glm::vec3( 1, -1, -1),glm::vec3( 0,  0, -1)));
        square_vertices.push_back(coot::api::vn_vertex(glm::vec3( 1,  1, -1),glm::vec3( 0,  0, -1)));
        square_vertices.push_back(coot::api::vn_vertex(glm::vec3(-1,  1, -1),glm::vec3( 0,  0, -1)));

        square_vertices.push_back(coot::api::vn_vertex(glm::vec3(-1,  1,  1),glm::vec3( 0,  1,  0)));
        square_vertices.push_back(coot::api::vn_vertex(glm::vec3( 1,  1,  1),glm::vec3( 0,  1,  0)));
        square_vertices.push_back(coot::api::vn_vertex(glm::vec3( 1,  1, -1),glm::vec3( 0,  1,  0)));
        square_vertices.push_back(coot::api::vn_vertex(glm::vec3(-1,  1, -1),glm::vec3( 0,  1,  0)));
        square_vertices.push_back(coot::api::vn_vertex(glm::vec3(-1, -1,  1),glm::vec3( 0, -1,  0)));
        square_vertices.push_back(coot::api::vn_vertex(glm::vec3( 1, -1,  1),glm::vec3( 0, -1,  0)));
        square_vertices.push_back(coot::api::vn_vertex(glm::vec3( 1, -1, -1),glm::vec3( 0, -1,  0)));
        square_vertices.push_back(coot::api::vn_vertex(glm::vec3(-1, -1, -1),glm::vec3( 0, -1,  0)));

        square_vertices.push_back(coot::api::vn_vertex(glm::vec3( 1, -1,  1),glm::vec3( 1,  0,  0)));
        square_vertices.push_back(coot::api::vn_vertex(glm::vec3( 1, -1, -1),glm::vec3( 1,  0,  0)));
        square_vertices.push_back(coot::api::vn_vertex(glm::vec3( 1,  1, -1),glm::vec3( 1,  0,  0)));
        square_vertices.push_back(coot::api::vn_vertex(glm::vec3( 1,  1,  1),glm::vec3( 1,  0,  0)));
        square_vertices.push_back(coot::api::vn_vertex(glm::vec3(-1, -1,  1),glm::vec3(-1,  0,  0)));
        square_vertices.push_back(coot::api::vn_vertex(glm::vec3(-1, -1, -1),glm::vec3(-1,  0,  0)));
        square_vertices.push_back(coot::api::vn_vertex(glm::vec3(-1,  1, -1),glm::vec3(-1,  0,  0)));
        square_vertices.push_back(coot::api::vn_vertex(glm::vec3(-1,  1,  1),glm::vec3(-1,  0,  0)));

        std::vector<g_triangle> square_triangles;
        square_triangles.push_back(g_triangle(  0,  1,  2));
        square_triangles.push_back(g_triangle(  0,  2,  3));
        square_triangles.push_back(g_triangle(  5,  4,  6));
        square_triangles.push_back(g_triangle(  6,  4,  7));
        square_triangles.push_back(g_triangle(  8,  9, 10));
        square_triangles.push_back(g_triangle(  8, 10, 11));
        square_triangles.push_back(g_triangle( 13, 12, 14));
        square_triangles.push_back(g_triangle( 14, 12, 15));
        square_triangles.push_back(g_triangle( 16, 17, 18));
        square_triangles.push_back(g_triangle( 16, 18, 19));
        square_triangles.push_back(g_triangle( 21, 20, 22));
        square_triangles.push_back(g_triangle( 22, 20, 23));

        square_geom.vertices = square_vertices;
        square_geom.triangles = square_triangles;
        square_geom.name = "square_mesh";

        // CIRCLE
        std::vector<coot::api::vn_vertex> circle_vertices;
        std::vector<g_triangle> circle_triangles;
        int k = 0;
        int accu = 36;
        for(int j=0;j<360;j=j+360/accu,k+=10){
            double theta = (double)j/360.0 * PIBY2;
            double theta2 = (double)(j+360/accu)/360.0 * PIBY2;
            double x1 = cos(theta);
            double y1 = sin(theta);
            double x2 = cos(theta2);
            double y2 = sin(theta2);
            circle_vertices.push_back(coot::api::vn_vertex(glm::vec3(  0,   0,  1),glm::vec3( 0,  0,  1)));
            circle_vertices.push_back(coot::api::vn_vertex(glm::vec3( x1,  y1,  1),glm::vec3( 0,  0,  1)));
            circle_vertices.push_back(coot::api::vn_vertex(glm::vec3( x2,  y2,  1),glm::vec3( 0,  0,  1)));
            circle_triangles.push_back(g_triangle( k,  k+1,  k+2));
            circle_vertices.push_back(coot::api::vn_vertex(glm::vec3(  0,   0, -1),glm::vec3( 0,  0, -1)));
            circle_vertices.push_back(coot::api::vn_vertex(glm::vec3( x1,  y1, -1),glm::vec3( 0,  0, -1)));
            circle_vertices.push_back(coot::api::vn_vertex(glm::vec3( x2,  y2, -1),glm::vec3( 0,  0, -1)));
            circle_triangles.push_back(g_triangle( k+4,  k+3,  k+5));
            circle_vertices.push_back(coot::api::vn_vertex(glm::vec3( x1,  y1, -1),glm::vec3( x1, y1,  0)));
            circle_vertices.push_back(coot::api::vn_vertex(glm::vec3( x2,  y2, -1),glm::vec3( x2, y2,  0)));
            circle_vertices.push_back(coot::api::vn_vertex(glm::vec3( x2,  y2,  1),glm::vec3( x2, y2,  0)));
            circle_vertices.push_back(coot::api::vn_vertex(glm::vec3( x1,  y1,  1),glm::vec3( x1, y1,  0)));
            circle_triangles.push_back(g_triangle( k+6,  k+7,  k+8));
            circle_triangles.push_back(g_triangle( k+6,  k+8,  k+9));
        }

        circle_geom.vertices = circle_vertices;
        circle_geom.triangles = circle_triangles;
        circle_geom.name = "circle_mesh";

        // TRIANGLE
        std::vector<coot::api::vn_vertex> triangle_vertices;
        std::vector<g_triangle> triangle_triangles;
        triangle_vertices.push_back(coot::api::vn_vertex(glm::vec3(-1, -0.8660,  1),glm::vec3( 0,  0,  1)));
        triangle_vertices.push_back(coot::api::vn_vertex(glm::vec3( 1, -0.8660,  1),glm::vec3( 0,  0,  1)));
        triangle_vertices.push_back(coot::api::vn_vertex(glm::vec3( 0,  0.8660,  1),glm::vec3( 0,  0,  1)));
        triangle_vertices.push_back(coot::api::vn_vertex(glm::vec3(-1, -0.8660, -1),glm::vec3( 0,  0, -1)));
        triangle_vertices.push_back(coot::api::vn_vertex(glm::vec3( 1, -0.8660, -1),glm::vec3( 0,  0, -1)));
        triangle_vertices.push_back(coot::api::vn_vertex(glm::vec3( 0,  0.8660, -1),glm::vec3( 0,  0, -1)));

        triangle_vertices.push_back(coot::api::vn_vertex(glm::vec3(-1, -0.8660, -1),glm::vec3( 0, -1,  0)));
        triangle_vertices.push_back(coot::api::vn_vertex(glm::vec3( 1, -0.8660, -1),glm::vec3( 0, -1,  0)));
        triangle_vertices.push_back(coot::api::vn_vertex(glm::vec3( 1, -0.8660,  1),glm::vec3( 0, -1,  0)));
        triangle_vertices.push_back(coot::api::vn_vertex(glm::vec3(-1, -0.8660,  1),glm::vec3( 0, -1,  0)));

        triangle_vertices.push_back(coot::api::vn_vertex(glm::vec3( 1, -0.8660, -1),glm::vec3( 0.8660,  0.5,  0)));
        triangle_vertices.push_back(coot::api::vn_vertex(glm::vec3( 0,  0.8660, -1),glm::vec3( 0.8660,  0.5,  0)));
        triangle_vertices.push_back(coot::api::vn_vertex(glm::vec3( 0,  0.8660,  1),glm::vec3( 0.8660,  0.5,  0)));
        triangle_vertices.push_back(coot::api::vn_vertex(glm::vec3( 1, -0.8660,  1),glm::vec3( 0.8660,  0.5,  0)));

        triangle_vertices.push_back(coot::api::vn_vertex(glm::vec3(-1, -0.8660, -1),glm::vec3(-0.8660,  0.5,  0)));
        triangle_vertices.push_back(coot::api::vn_vertex(glm::vec3( 0,  0.8660, -1),glm::vec3(-0.8660,  0.5,  0)));
        triangle_vertices.push_back(coot::api::vn_vertex(glm::vec3( 0,  0.8660,  1),glm::vec3(-0.8660,  0.5,  0)));
        triangle_vertices.push_back(coot::api::vn_vertex(glm::vec3(-1, -0.8660,  1),glm::vec3(-0.8660,  0.5,  0)));

        triangle_triangles.push_back(g_triangle(  0,  1,  2));
        triangle_triangles.push_back(g_triangle(  4,  3,  5));
        triangle_triangles.push_back(g_triangle(  6,  7,  8));
        triangle_triangles.push_back(g_triangle(  6,  8,  9));
        triangle_triangles.push_back(g_triangle( 10, 11, 12));
        triangle_triangles.push_back(g_triangle( 10, 12, 13));
        triangle_triangles.push_back(g_triangle( 15, 14, 16));
        triangle_triangles.push_back(g_triangle( 16, 14, 17));

        triangle_geom.vertices = triangle_vertices;
        triangle_geom.triangles = triangle_triangles;
        triangle_geom.name = "triangle_mesh";

        // PENTAGRAM
        // http://mathworld.wolfram.com/RegularPentagon.html
        // https://mathworld.wolfram.com/Pentagram.html R / rho
        double c1 = cos(2.0*M_PI/5.);
        double c2 = cos(M_PI/5.);
        double s1 = sin(2.0*M_PI/5.);
        double s2 = sin(4.0*M_PI/5.);
        double RoverRho = 0.3819660112501046; // sqrt(25 - 11*sqrt(5)) / sqrt(5 - sqrt(5))

        std::vector<coot::api::vn_vertex> pentagram_vertices;
        std::vector<g_triangle> pentagram_triangles;

        pentagram_vertices.push_back(coot::api::vn_vertex(glm::vec3(           s1,           c1,  1),glm::vec3( 0,  0,  1)));
        pentagram_vertices.push_back(coot::api::vn_vertex(glm::vec3(          -s1,           c1,  1),glm::vec3( 0,  0,  1)));
        pentagram_vertices.push_back(coot::api::vn_vertex(glm::vec3(            0,    -RoverRho,  1),glm::vec3( 0,  0,  1)));
        pentagram_vertices.push_back(coot::api::vn_vertex(glm::vec3(            0,            1,  1),glm::vec3( 0,  0,  1)));
        pentagram_vertices.push_back(coot::api::vn_vertex(glm::vec3( -s2*RoverRho,  c2*RoverRho,  1),glm::vec3( 0,  0,  1)));
        pentagram_vertices.push_back(coot::api::vn_vertex(glm::vec3(  s2*RoverRho,  c2*RoverRho,  1),glm::vec3( 0,  0,  1)));
        pentagram_vertices.push_back(coot::api::vn_vertex(glm::vec3(          -s2,          -c2,  1),glm::vec3( 0,  0,  1)));
        pentagram_vertices.push_back(coot::api::vn_vertex(glm::vec3(            0,    -RoverRho,  1),glm::vec3( 0,  0,  1)));
        pentagram_vertices.push_back(coot::api::vn_vertex(glm::vec3( -s1*RoverRho, -c1*RoverRho,  1),glm::vec3( 0,  0,  1)));
        pentagram_vertices.push_back(coot::api::vn_vertex(glm::vec3(           s2,          -c2,  1),glm::vec3( 0,  0,  1)));
        pentagram_vertices.push_back(coot::api::vn_vertex(glm::vec3(  s1*RoverRho, -c1*RoverRho,  1),glm::vec3( 0,  0,  1)));
        pentagram_vertices.push_back(coot::api::vn_vertex(glm::vec3(            0,    -RoverRho,  1),glm::vec3( 0,  0,  1)));

        pentagram_vertices.push_back(coot::api::vn_vertex(glm::vec3(           s1,           c1, -1),glm::vec3( 0,  0, -1)));
        pentagram_vertices.push_back(coot::api::vn_vertex(glm::vec3(          -s1,           c1, -1),glm::vec3( 0,  0, -1)));
        pentagram_vertices.push_back(coot::api::vn_vertex(glm::vec3(            0,    -RoverRho, -1),glm::vec3( 0,  0, -1)));
        pentagram_vertices.push_back(coot::api::vn_vertex(glm::vec3(            0,            1, -1),glm::vec3( 0,  0, -1)));
        pentagram_vertices.push_back(coot::api::vn_vertex(glm::vec3( -s2*RoverRho,  c2*RoverRho, -1),glm::vec3( 0,  0, -1)));
        pentagram_vertices.push_back(coot::api::vn_vertex(glm::vec3(  s2*RoverRho,  c2*RoverRho, -1),glm::vec3( 0,  0, -1)));
        pentagram_vertices.push_back(coot::api::vn_vertex(glm::vec3(          -s2,          -c2, -1),glm::vec3( 0,  0, -1)));
        pentagram_vertices.push_back(coot::api::vn_vertex(glm::vec3(            0,    -RoverRho, -1),glm::vec3( 0,  0, -1)));
        pentagram_vertices.push_back(coot::api::vn_vertex(glm::vec3( -s1*RoverRho, -c1*RoverRho, -1),glm::vec3( 0,  0, -1)));
        pentagram_vertices.push_back(coot::api::vn_vertex(glm::vec3(           s2,          -c2, -1),glm::vec3( 0,  0, -1)));
        pentagram_vertices.push_back(coot::api::vn_vertex(glm::vec3(  s1*RoverRho, -c1*RoverRho, -1),glm::vec3( 0,  0, -1)));
        pentagram_vertices.push_back(coot::api::vn_vertex(glm::vec3(            0,    -RoverRho, -1),glm::vec3( 0,  0, -1)));

        pentagram_vertices.push_back(coot::api::vn_vertex(glm::vec3(          -s2,          -c2, -1),glm::vec3(  s2, -c2,  0)));
        pentagram_vertices.push_back(coot::api::vn_vertex(glm::vec3(            0,    -RoverRho, -1),glm::vec3(  s2, -c2,  0)));
        pentagram_vertices.push_back(coot::api::vn_vertex(glm::vec3(            0,    -RoverRho,  1),glm::vec3(  s2, -c2,  0)));
        pentagram_vertices.push_back(coot::api::vn_vertex(glm::vec3(          -s2,          -c2,  1),glm::vec3(  s2, -c2,  0)));
        pentagram_vertices.push_back(coot::api::vn_vertex(glm::vec3( -s1*RoverRho, -c1*RoverRho, -1),glm::vec3( -s1,  c1,  0)));
        pentagram_vertices.push_back(coot::api::vn_vertex(glm::vec3(          -s2,          -c2, -1),glm::vec3( -s1,  c1,  0)));
        pentagram_vertices.push_back(coot::api::vn_vertex(glm::vec3(          -s2,          -c2,  1),glm::vec3( -s1,  c1,  0)));
        pentagram_vertices.push_back(coot::api::vn_vertex(glm::vec3( -s1*RoverRho, -c1*RoverRho,  1),glm::vec3( -s1,  c1,  0)));
        pentagram_vertices.push_back(coot::api::vn_vertex(glm::vec3(          -s1,           c1, -1),glm::vec3( -s2, -c2,  0)));
        pentagram_vertices.push_back(coot::api::vn_vertex(glm::vec3( -s1*RoverRho, -c1*RoverRho, -1),glm::vec3( -s2, -c2,  0)));
        pentagram_vertices.push_back(coot::api::vn_vertex(glm::vec3( -s1*RoverRho, -c1*RoverRho,  1),glm::vec3( -s2, -c2,  0)));
        pentagram_vertices.push_back(coot::api::vn_vertex(glm::vec3(          -s1,           c1,  1),glm::vec3( -s2, -c2,  0)));
        pentagram_vertices.push_back(coot::api::vn_vertex(glm::vec3( -s2*RoverRho,  c2*RoverRho, -1),glm::vec3( 0,  1,  0)));
        pentagram_vertices.push_back(coot::api::vn_vertex(glm::vec3(          -s1,           c1, -1),glm::vec3( 0,  1,  0)));
        pentagram_vertices.push_back(coot::api::vn_vertex(glm::vec3(          -s1,           c1,  1),glm::vec3( 0,  1,  0)));
        pentagram_vertices.push_back(coot::api::vn_vertex(glm::vec3( -s2*RoverRho,  c2*RoverRho,  1),glm::vec3( 0,  1,  0)));
        pentagram_vertices.push_back(coot::api::vn_vertex(glm::vec3(            0,            1, -1),glm::vec3( -s1,  c1,  0)));
        pentagram_vertices.push_back(coot::api::vn_vertex(glm::vec3( -s2*RoverRho,  c2*RoverRho, -1),glm::vec3( -s1,  c1,  0)));
        pentagram_vertices.push_back(coot::api::vn_vertex(glm::vec3( -s2*RoverRho,  c2*RoverRho,  1),glm::vec3( -s1,  c1,  0)));
        pentagram_vertices.push_back(coot::api::vn_vertex(glm::vec3(            0,            1,  1),glm::vec3( -s1,  c1,  0)));

        pentagram_vertices.push_back(coot::api::vn_vertex(glm::vec3(           s2,          -c2, -1),glm::vec3( -s2, -c2,  0)));
        pentagram_vertices.push_back(coot::api::vn_vertex(glm::vec3(            0,    -RoverRho, -1),glm::vec3( -s2, -c2,  0)));
        pentagram_vertices.push_back(coot::api::vn_vertex(glm::vec3(            0,    -RoverRho,  1),glm::vec3( -s2, -c2,  0)));
        pentagram_vertices.push_back(coot::api::vn_vertex(glm::vec3(           s2,          -c2,  1),glm::vec3( -s2, -c2,  0)));
        pentagram_vertices.push_back(coot::api::vn_vertex(glm::vec3(  s1*RoverRho, -c1*RoverRho, -1),glm::vec3(  s1,  c1,  0)));
        pentagram_vertices.push_back(coot::api::vn_vertex(glm::vec3(           s2,          -c2, -1),glm::vec3(  s1,  c1,  0)));
        pentagram_vertices.push_back(coot::api::vn_vertex(glm::vec3(           s2,          -c2,  1),glm::vec3(  s1,  c1,  0)));
        pentagram_vertices.push_back(coot::api::vn_vertex(glm::vec3(  s1*RoverRho, -c1*RoverRho,  1),glm::vec3(  s1,  c1,  0)));
        pentagram_vertices.push_back(coot::api::vn_vertex(glm::vec3(           s1,           c1, -1),glm::vec3(  s2, -c2,  0)));
        pentagram_vertices.push_back(coot::api::vn_vertex(glm::vec3(  s1*RoverRho, -c1*RoverRho, -1),glm::vec3(  s2, -c2,  0)));
        pentagram_vertices.push_back(coot::api::vn_vertex(glm::vec3(  s1*RoverRho, -c1*RoverRho,  1),glm::vec3(  s2, -c2,  0)));
        pentagram_vertices.push_back(coot::api::vn_vertex(glm::vec3(           s1,           c1,  1),glm::vec3(  s2, -c2,  0)));
        pentagram_vertices.push_back(coot::api::vn_vertex(glm::vec3(  s2*RoverRho,  c2*RoverRho, -1),glm::vec3( 0,  1,  0)));
        pentagram_vertices.push_back(coot::api::vn_vertex(glm::vec3(           s1,           c1, -1),glm::vec3( 0,  1,  0)));
        pentagram_vertices.push_back(coot::api::vn_vertex(glm::vec3(           s1,           c1,  1),glm::vec3( 0,  1,  0)));
        pentagram_vertices.push_back(coot::api::vn_vertex(glm::vec3(  s2*RoverRho,  c2*RoverRho,  1),glm::vec3( 0,  1,  0)));
        pentagram_vertices.push_back(coot::api::vn_vertex(glm::vec3(            0,            1, -1),glm::vec3(  s1,  c1,  0)));
        pentagram_vertices.push_back(coot::api::vn_vertex(glm::vec3(  s2*RoverRho,  c2*RoverRho, -1),glm::vec3(  s1,  c1,  0)));
        pentagram_vertices.push_back(coot::api::vn_vertex(glm::vec3(  s2*RoverRho,  c2*RoverRho,  1),glm::vec3(  s1,  c1,  0)));
        pentagram_vertices.push_back(coot::api::vn_vertex(glm::vec3(            0,            1,  1),glm::vec3(  s1,  c1,  0)));

        pentagram_triangles.push_back(g_triangle(  0,  1,  2));
        pentagram_triangles.push_back(g_triangle(  3,  4,  5));
        pentagram_triangles.push_back(g_triangle(  6,  7,  8));
        pentagram_triangles.push_back(g_triangle(  9, 10, 11));

        pentagram_triangles.push_back(g_triangle(  13,  12,  14));
        pentagram_triangles.push_back(g_triangle(  16,  15,  17));
        pentagram_triangles.push_back(g_triangle(  19,  18,  20));
        pentagram_triangles.push_back(g_triangle(  22,  21,  23));

        pentagram_triangles.push_back(g_triangle(  24,  25,  26));
        pentagram_triangles.push_back(g_triangle(  24,  26,  27));
        pentagram_triangles.push_back(g_triangle(  28,  29,  30));
        pentagram_triangles.push_back(g_triangle(  28,  30,  31));
        pentagram_triangles.push_back(g_triangle(  32,  33,  34));
        pentagram_triangles.push_back(g_triangle(  32,  34,  35));
        pentagram_triangles.push_back(g_triangle(  36,  37,  38));
        pentagram_triangles.push_back(g_triangle(  36,  38,  39));
        pentagram_triangles.push_back(g_triangle(  40,  41,  42));
        pentagram_triangles.push_back(g_triangle(  40,  42,  43));

        pentagram_triangles.push_back(g_triangle(  45,  44,  46));
        pentagram_triangles.push_back(g_triangle(  46,  44,  47));
        pentagram_triangles.push_back(g_triangle(  49,  48,  50));
        pentagram_triangles.push_back(g_triangle(  50,  48,  51));
        pentagram_triangles.push_back(g_triangle(  53,  52,  54));
        pentagram_triangles.push_back(g_triangle(  54,  52,  55));
        pentagram_triangles.push_back(g_triangle(  57,  56,  58));
        pentagram_triangles.push_back(g_triangle(  58,  56,  59));
        pentagram_triangles.push_back(g_triangle(  61,  60,  62));
        pentagram_triangles.push_back(g_triangle(  62,  60,  63));

        pentagram_geom.vertices = pentagram_vertices;
        pentagram_geom.triangles = pentagram_triangles;
        pentagram_geom.name = "pentagram_mesh";

        // BI-SQUARE-1
        std::vector<coot::api::vn_vertex> bi_square_1_vertices;
        bi_square_1_vertices.push_back(coot::api::vn_vertex(glm::vec3(-1, -1,  1),glm::vec3( 0,  0,  1)));
        bi_square_1_vertices.push_back(coot::api::vn_vertex(glm::vec3( 1, -1,  1),glm::vec3( 0,  0,  1)));
        bi_square_1_vertices.push_back(coot::api::vn_vertex(glm::vec3( 1,  1,  1),glm::vec3( 0,  0,  1)));

        bi_square_1_vertices.push_back(coot::api::vn_vertex(glm::vec3(-1, -1, -1),glm::vec3( 0,  0, -1)));
        bi_square_1_vertices.push_back(coot::api::vn_vertex(glm::vec3( 1, -1, -1),glm::vec3( 0,  0, -1)));
        bi_square_1_vertices.push_back(coot::api::vn_vertex(glm::vec3( 1,  1, -1),glm::vec3( 0,  0, -1)));

        bi_square_1_vertices.push_back(coot::api::vn_vertex(glm::vec3(-1, -1,  1),glm::vec3( 0, -1,  0)));
        bi_square_1_vertices.push_back(coot::api::vn_vertex(glm::vec3( 1, -1,  1),glm::vec3( 0, -1,  0)));
        bi_square_1_vertices.push_back(coot::api::vn_vertex(glm::vec3( 1, -1, -1),glm::vec3( 0, -1,  0)));
        bi_square_1_vertices.push_back(coot::api::vn_vertex(glm::vec3(-1, -1, -1),glm::vec3( 0, -1,  0)));

        bi_square_1_vertices.push_back(coot::api::vn_vertex(glm::vec3( 1, -1,  1),glm::vec3( 1,  0,  0)));
        bi_square_1_vertices.push_back(coot::api::vn_vertex(glm::vec3( 1, -1, -1),glm::vec3( 1,  0,  0)));
        bi_square_1_vertices.push_back(coot::api::vn_vertex(glm::vec3( 1,  1, -1),glm::vec3( 1,  0,  0)));
        bi_square_1_vertices.push_back(coot::api::vn_vertex(glm::vec3( 1,  1,  1),glm::vec3( 1,  0,  0)));

        std::vector<g_triangle> bi_square_1_triangles;
        bi_square_1_triangles.push_back(g_triangle(  0,  1,  2));
        bi_square_1_triangles.push_back(g_triangle(  4,  3,  5));

        bi_square_1_triangles.push_back(g_triangle(  7,  6,  8));
        bi_square_1_triangles.push_back(g_triangle(  8,  6,  9));

        bi_square_1_triangles.push_back(g_triangle(  10,  11,  12));
        bi_square_1_triangles.push_back(g_triangle(  10,  12,  13));

        bi_square_1_geom.vertices = bi_square_1_vertices;
        bi_square_1_geom.triangles = bi_square_1_triangles;
        bi_square_1_geom.name = "bi_square_1_mesh";

        // BI-SQUARE-2
        std::vector<coot::api::vn_vertex> bi_square_2_vertices;
        bi_square_2_vertices.push_back(coot::api::vn_vertex(glm::vec3( 1,  1,  1),glm::vec3( 0,  0,  1)));
        bi_square_2_vertices.push_back(coot::api::vn_vertex(glm::vec3(-1,  1,  1),glm::vec3( 0,  0,  1)));
        bi_square_2_vertices.push_back(coot::api::vn_vertex(glm::vec3(-1, -1,  1),glm::vec3( 0,  0,  1)));

        bi_square_2_vertices.push_back(coot::api::vn_vertex(glm::vec3( 1,  1, -1),glm::vec3( 0,  0, -1)));
        bi_square_2_vertices.push_back(coot::api::vn_vertex(glm::vec3(-1,  1, -1),glm::vec3( 0,  0, -1)));
        bi_square_2_vertices.push_back(coot::api::vn_vertex(glm::vec3(-1, -1, -1),glm::vec3( 0,  0, -1)));

        bi_square_2_vertices.push_back(coot::api::vn_vertex(glm::vec3(-1,  1,  1),glm::vec3( 0,  1,  0)));
        bi_square_2_vertices.push_back(coot::api::vn_vertex(glm::vec3( 1,  1,  1),glm::vec3( 0,  1,  0)));
        bi_square_2_vertices.push_back(coot::api::vn_vertex(glm::vec3( 1,  1, -1),glm::vec3( 0,  1,  0)));
        bi_square_2_vertices.push_back(coot::api::vn_vertex(glm::vec3(-1,  1, -1),glm::vec3( 0,  1,  0)));

        bi_square_2_vertices.push_back(coot::api::vn_vertex(glm::vec3(-1, -1,  1),glm::vec3(-1,  0,  0)));
        bi_square_2_vertices.push_back(coot::api::vn_vertex(glm::vec3(-1, -1, -1),glm::vec3(-1,  0,  0)));
        bi_square_2_vertices.push_back(coot::api::vn_vertex(glm::vec3(-1,  1, -1),glm::vec3(-1,  0,  0)));
        bi_square_2_vertices.push_back(coot::api::vn_vertex(glm::vec3(-1,  1,  1),glm::vec3(-1,  0,  0)));

        std::vector<g_triangle> bi_square_2_triangles;
        bi_square_2_triangles.push_back(g_triangle(  0,  1,  2));
        bi_square_2_triangles.push_back(g_triangle(  4,  3,  5));

        bi_square_2_triangles.push_back(g_triangle(  6,  7,  8));
        bi_square_2_triangles.push_back(g_triangle(  6,  8,  9));

        bi_square_2_triangles.push_back(g_triangle(  11,  10,  12));
        bi_square_2_triangles.push_back(g_triangle(  12,  10,  13));

        bi_square_2_geom.vertices = bi_square_2_vertices;
        bi_square_2_geom.triangles = bi_square_2_triangles;
        bi_square_2_geom.name = "bi_square_2_mesh";

        // DIAMOND (SNFG hexuronates and sialic acids). Corners on +-x (the C1-C4 direction) and
        // +-y, fitting the same -1..1 box as the square, as in the SNFG symbol set.
        make_prism_geom(diamond_geom, {{ 1, 0},{ 0, 1},{-1, 0},{ 0,-1}}, false, "diamond_mesh");
        // DIAMOND halves, divided along the x axis: half 1 is the y>0 half, half 2 the y<0 half.
        make_prism_geom(diamond_half_1_geom, {{ 1, 0},{ 0, 1},{-1, 0}}, true, "diamond_half_1_mesh");
        make_prism_geom(diamond_half_2_geom, {{-1, 0},{ 0,-1},{ 1, 0}}, true, "diamond_half_2_mesh");

        // DIVIDED TRIANGLE (deoxyhexNAcs: QuiNAc, RhaNAc, 6dAltNAc, 6dTalNAc, FucNAc). SNFG divides it
        // vertically through the apex, right half coloured. Half 1 is the right (x>0) half.
        make_prism_geom(triangle_half_1_geom, {{ 0,-0.8660},{ 1,-0.8660},{ 0, 0.8660}}, true, "triangle_half_1_mesh");
        make_prism_geom(triangle_half_2_geom, {{ 0, 0.8660},{-1,-0.8660},{ 0,-0.8660}}, true, "triangle_half_2_mesh");

        // Further SNFG shapes, proportions taken from the NCBI symbol SVGs (148px box, 67px half-width).
        // PENTAGON (assigned ketoses etc.: Api, Fru, Tag, Sor, Psi), point up.
        make_prism_geom(pentagon_geom, {{ 0, 0.9511},{-1, 0.2245},{-0.6180,-0.9511},{ 0.6180,-0.9511},{ 1, 0.2245}}, false, "pentagon_mesh");
        // FLAT HEXAGON (Bac, LDmanHep, Kdo, Dha, DDmanHep, MurNAc, MurNGc, Mur).
        make_prism_geom(flat_hexagon_geom, {{ 1, 0},{ 0.5, 0.6124},{-0.5, 0.6124},{-1, 0},{-0.5,-0.6124},{ 0.5,-0.6124}}, false, "flat_hexagon_mesh");
        // FLAT RECTANGLE (di-deoxyhexoses: Oli, Tyv, Abe, Par, Dig, Col).
        make_prism_geom(flat_rectangle_geom, {{ 1,-0.5774},{ 1, 0.5774},{-1, 0.5774},{-1,-0.5774}}, false, "flat_rectangle_mesh");
        // FLAT DIAMOND (3,9-dideoxy-nonulosonic acids: Pse, Leg, Aci, 4eLeg).
        make_prism_geom(flat_diamond_geom, {{ 1, 0},{ 0, 0.6640},{-1, 0},{ 0,-0.6640}}, false, "flat_diamond_mesh");

        std::vector<coot::api::vn_vertex> sphere_vertices;
        std::vector<g_triangle> sphere_triangles;
        sphere_vertices.push_back(coot::api::vn_vertex(glm::vec3(0,  0,  0),glm::vec3(-1,  0,  0))); //Dummy, I hope!
        sphere_triangles.push_back(g_triangle(  0,  1,  2)); //Dummy, I hope!

        sphere_geom.vertices = sphere_vertices;
        sphere_geom.triangles = sphere_triangles;
        sphere_geom.name = "spherical-atoms";

    }

    coot::instanced_geometry_t square_geom;
    coot::instanced_geometry_t circle_geom;
    coot::instanced_geometry_t triangle_geom;
    coot::instanced_geometry_t pentagram_geom;
    coot::instanced_geometry_t bi_square_1_geom;
    coot::instanced_geometry_t bi_square_2_geom;
    coot::instanced_geometry_t diamond_geom;
    coot::instanced_geometry_t diamond_half_1_geom;
    coot::instanced_geometry_t diamond_half_2_geom;
    coot::instanced_geometry_t triangle_half_1_geom;
    coot::instanced_geometry_t triangle_half_2_geom;
    coot::instanced_geometry_t pentagon_geom;
    coot::instanced_geometry_t flat_hexagon_geom;
    coot::instanced_geometry_t flat_rectangle_geom;
    coot::instanced_geometry_t flat_diamond_geom;
    coot::instanced_geometry_t sphere_geom;

    // Copies of a shape for blocks that carry a text label. A label is drawn as a texture, and a
    // texture belongs to a whole instanced geometry, so each (shape, label) pair needs its own
    // copy. Named "<shape name>|label=<text>"; the JavaScript side reads the label from the name
    // and textures the copy's flat faces (utils/glycoBlockLabels.ts).
    std::map<std::string, coot::instanced_geometry_t> labelled_geoms;
    coot::instanced_geometry_t &labelled(const coot::instanced_geometry_t &base, const std::string &label){
        const std::string key = base.name + "|label=" + label;
        auto it = labelled_geoms.find(key);
        if(it==labelled_geoms.end()){
            coot::instanced_geometry_t copy(base.vertices, base.triangles);
            copy.name = key;
            it = labelled_geoms.emplace(key, copy).first;
        }
        return it->second;
    }
};

std::vector<double> DistanceBetweenPointAndLine(const Cartesian &ls, const Cartesian &le, const Cartesian &p){

    std::vector<double> ret(3);
    ret[0] = -1.0;
    ret[1] = -1.0;
    ret[2] = -1.0;

    double linesize = (le-ls).length();
    if(fabs(linesize)<1e-6){
        printf("Zero length line in DistanceBetweenPointAndLine\n");
        return ret;
    }
    /* t is value in line equation p = p1 + t(p2-p1) */
    double t = dot_product(p-ls,le-ls) / (linesize*linesize);

    Cartesian pt = ls + (le-ls).by_scalar(t);

    ret[0] = (pt-p).length();
    ret[1] = t;
    return ret;

}

Cartesian MidPoint(const Cartesian &v1, const Cartesian &v2){
    Cartesian v;
    double x = v1.x()+(v2.x()-v1.x())/2;
    double y = v1.y()+(v2.y()-v1.y())/2;
    double z = v1.z()+(v2.z()-v1.z())/2;
    v.set_them(x,y,z);
    return v;
}


std::vector<double> DistanceBetweenTwoLines(const Cartesian &p1, const Cartesian &p2, const Cartesian &p3, const Cartesian &p4){

    Cartesian a1 = p2-p1;
    Cartesian a2 = p4-p3;

    std::vector<double> ret(3);
    ret[0] = -1.0;
    ret[1] = -1.0;
    ret[2] = -1.0;

    if(a1.length()==0)
        return ret;

    Cartesian dum;

    Cartesian n = dum.CrossProduct(a1,a2);
    if(fabs(n.length())<1e-6){
        return DistanceBetweenPointAndLine(p1,p2,p3);
    }

    if(a2.length()==0)
        return ret;

    n.normalize();

    double dist = fabs(dot_product(p4-p1,n));

    double a1sq = a1.length()*a1.length();
    double a2sq = a2.length()*a2.length();

    double u = (a1sq*(dot_product(a2,p3) - dot_product(a2,p1)) + 
            dot_product(a1,a2)*(dot_product(a1,p1) - dot_product(a1,p3)))/
        (dot_product(a1,a2)*dot_product(a1,a2) - a1sq*a2sq);

    double t = (dot_product(a1,p3) + u * dot_product(a1,a2) - dot_product(a1,p1)) / a1sq;

    ret[0] = dist;
    ret[1] = t;
    ret[2] = u;

    return ret;

}

// Which symbol table glycoblocks uses (set from the dev menu, not saved):
//   0 - its own SNFG tables (the branches below, glycoblocks_aliases.h, ...);
//   1 - privateer's, as used for its 2D glycan diagrams: privateer names a residue with
//       clipper::data::carbname_of() and draws a symbol for 18 of those names only; anything else
//       is a white hexagon with the residue code's first letter (here a white flat hexagon, no text).
// privateer is not linked into the coot library this file is part of, so the wrapper layer
// installs carbname_of as a hook (SetGlycoBlocksPrivateerNameHook).
static int glycoBlocksSymbolTable = 0;
static std::function<std::string(const std::string&)> privateerCarbNameOf;

void SetGlycoBlocksSymbolTable(int table){ glycoBlocksSymbolTable = table; }
void SetGlycoBlocksPrivateerNameHook(std::function<std::string(const std::string&)> hook){ privateerCarbNameOf = hook; }

// The base code glycoblocks draws for each name privateer has a symbol for
// (privateer::glycanbuilderplot, plot_glycan: Glc ... KDN). Anything else: "?UN".
static const char *privateerBaseOf(const char *resName){
    static const std::map<std::string,const char*> base = {
        {"Glc","GLC"},{"Gal","GAL"},{"Man","MAN"},{"Fuc","FUC"},{"Xyl","XYS"},
        {"GlcN","GCS"},{"GalN","X6X"},{"ManN","95Z"},
        {"GlcNAc","NAG"},{"GalNAc","NGA"},{"ManNAc","BM3"},
        {"GlcA","BDP"},{"GalA","GTR"},{"ManA","BEM"},{"IdoA","IDR"},
        {"Neu5Gc","NGC"},{"Neu5Ac","SIA"},{"KDN","KDN"}};
    auto it = base.find(privateerCarbNameOf(std::string(resName)));
    return it==base.end() ? "?UN" : it->second;
}

// The name to draw ring ring_index of a residue as: for residues holding two different
// monosaccharides, the one that ring is; for modified sugars, their base (glycoblocks_aliases.h).
// Ring order is that of ringOverrides (below). LAT/LBT: Gal(b1-4)Glc, unprimed ring is Gal.
// SUC: Glc(a1-2b)Fru, unprimed ring is Glc, primed ring the Fru furanose.
static const char *effectiveSugarName(const char *resName, int ring_index){
    if(glycoBlocksSymbolTable==1 && privateerCarbNameOf) return privateerBaseOf(resName);
    if(strncmp(resName,"LAT",3)==0||strncmp(resName,"LBT",3)==0) return ring_index==0 ? "GAL" : "GLC";
    if(strncmp(resName,"SUC",3)==0) return ring_index==0 ? "GLC" : "FRU";
    const glyco_alias_t *alias = findGlycoAlias(std::string(resName));
    if(alias) return alias->base;
    return resName;
}

std::vector<Cartesian> DrawSugarBlockInt(int ring_index, mmdb::Residue* res1, int selHnd, mmdb::Atom* at1,mmdb::Atom* at2,mmdb::Atom* at3,mmdb::Atom* at4,mmdb::Atom* at5,mmdb::Atom* at6, mmdb::Residue* res, mmdb::Manager *molHnd, bool two_colour, float sugar_block_thickness, float sugar_block_scale, glyco_shapes_t &glyco_shapes){

    const char *rn = effectiveSugarName(res->GetResName(), ring_index);

    // FIXME, likely broken for F6P,RIB and friends.
    //std::cout << "Possibly drawing " << rn << std::endl;
    std::vector<Cartesian> retval;

    const auto blue_col = glm::vec4(0,0.56,0.73,1);
    const auto green_col = glm::vec4(0,0.65,0.31,1);
    const auto yellow_col = glm::vec4(0.8,0.63,0,1);
    const auto red_col = glm::vec4(0.92,0.1,0.14,1);
    const auto orange_col = glm::vec4(1,0.49,0,1);
    const auto purple_col = glm::vec4(0.65,0.26,0.6,1);
    const auto light_blue_col = glm::vec4(0.56,0.8,0.91,1);
    const auto brown_col = glm::vec4(0.63,0.48,0.3,1);
    const auto white_col = glm::vec4(1,1,1,1);
    const auto pink_col = glm::vec4(0.96,0.62,0.63,1);

    // Should not be able to get here with these not already registered.
    int udd_C1X = molHnd->GetUDDHandle ( UDR_RESIDUE,"GLYCO_BLOCK_C1X" );
    int udd_C1Y = molHnd->GetUDDHandle ( UDR_RESIDUE,"GLYCO_BLOCK_C1Y" );
    int udd_C1Z = molHnd->GetUDDHandle ( UDR_RESIDUE,"GLYCO_BLOCK_C1Z" );
    int udd_C3X = molHnd->GetUDDHandle ( UDR_RESIDUE,"GLYCO_BLOCK_C3X" );
    int udd_C3Y = molHnd->GetUDDHandle ( UDR_RESIDUE,"GLYCO_BLOCK_C3Y" );
    int udd_C3Z = molHnd->GetUDDHandle ( UDR_RESIDUE,"GLYCO_BLOCK_C3Z" );
    int udd_C4X = molHnd->GetUDDHandle ( UDR_RESIDUE,"GLYCO_BLOCK_C4X" );
    int udd_C4Y = molHnd->GetUDDHandle ( UDR_RESIDUE,"GLYCO_BLOCK_C4Y" );
    int udd_C4Z = molHnd->GetUDDHandle ( UDR_RESIDUE,"GLYCO_BLOCK_C4Z" );
    int udd_C5X = molHnd->GetUDDHandle ( UDR_RESIDUE,"GLYCO_BLOCK_C5X" );
    int udd_C5Y = molHnd->GetUDDHandle ( UDR_RESIDUE,"GLYCO_BLOCK_C5Y" );
    int udd_C5Z = molHnd->GetUDDHandle ( UDR_RESIDUE,"GLYCO_BLOCK_C5Z" );
    int udd_C2X = molHnd->GetUDDHandle ( UDR_RESIDUE,"GLYCO_BLOCK_C2X" );
    int udd_C2Y = molHnd->GetUDDHandle ( UDR_RESIDUE,"GLYCO_BLOCK_C2Y" );
    int udd_C2Z = molHnd->GetUDDHandle ( UDR_RESIDUE,"GLYCO_BLOCK_C2Z" );

    if(at1&&at2&&at3&&at4&&at5){
        //std::cout << "DrawSugarBlockInt have at least 5 atoms.\n";
        Cartesian xaxis(1,0,0);
        Cartesian yaxis(0,1,0);
        Cartesian zaxis(0,0,1);
        std::vector<Cartesian> norm_vec;
        std::vector<Cartesian> mid_vec;
        Cartesian cat1 = Cartesian(at1->x,at1->y,at1->z);
        Cartesian cat2 = Cartesian(at2->x,at2->y,at2->z);
        Cartesian cat3 = Cartesian(at3->x,at3->y,at3->z);
        Cartesian cat4 = Cartesian(at4->x,at4->y,at4->z);
        Cartesian cat5 = Cartesian(at5->x,at5->y,at5->z);
        res->PutUDData(udd_C1X,cat1.get_x()); res->PutUDData(udd_C1Y,cat1.get_y()); res->PutUDData(udd_C1Z,cat1.get_z());
        res->PutUDData(udd_C2X,cat2.get_x()); res->PutUDData(udd_C2Y,cat2.get_y()); res->PutUDData(udd_C2Z,cat2.get_z());
        res->PutUDData(udd_C3X,cat3.get_x()); res->PutUDData(udd_C3Y,cat3.get_y()); res->PutUDData(udd_C3Z,cat3.get_z());
        res->PutUDData(udd_C4X,cat4.get_x()); res->PutUDData(udd_C4Y,cat4.get_y()); res->PutUDData(udd_C4Z,cat4.get_z());
        res->PutUDData(udd_C5X,cat5.get_x()); res->PutUDData(udd_C5Y,cat5.get_y()); res->PutUDData(udd_C5Z,cat5.get_z());

        double d12 = (cat2-cat1).length();
        double d23 = (cat3-cat2).length();
        double d34 = (cat4-cat3).length();
        double d45 = (cat5-cat4).length();
        Cartesian c123 = Cartesian::CrossProduct((cat2-cat1),(cat3-cat2));
        Cartesian c234 = Cartesian::CrossProduct((cat3-cat2),(cat4-cat3));
        Cartesian c345 = Cartesian::CrossProduct((cat4-cat3),(cat5-cat4));
        if((d12>1.0&&d12<3.2)&&(d23>1.0&&d23<3.2)&&(d34>1.0&&d34<3.2)&&(d45>1.0&&d45<3.2)){
            if(at6){
                //std::cout << "Six membered test.\n";
                Cartesian cat6 = Cartesian(at6->x,at6->y,at6->z);
                double d56 = (cat6-cat5).length();
                double d61 = (cat6-cat1).length();
                if((d61>1.0&&d61<3.2)&&(d56>1.0&&d56<3.2)){
                    norm_vec.push_back(c123);
                    norm_vec.push_back(c234);
                    norm_vec.push_back(c345);
                    mid_vec.push_back(cat1);
                    mid_vec.push_back(cat2);
                    mid_vec.push_back(cat3);
                    mid_vec.push_back(cat4);
                    mid_vec.push_back(cat5);
                    Cartesian c456 = Cartesian::CrossProduct((cat5-cat4),(cat6-cat5));
                    Cartesian c561 = Cartesian::CrossProduct((cat6-cat5),(cat1-cat6));
                    norm_vec.push_back(c456);
                    norm_vec.push_back(c561);
                    mid_vec.push_back(cat6);
                    //std::cout << "We have 6 membered ring\n";
                } else if(d61>4.0&&d61<7.0&&strncmp(rn,"XLS",3)==0) {
                    norm_vec.push_back(c123);
                    norm_vec.push_back(c234);
                    norm_vec.push_back(c345);
                    mid_vec.push_back(cat1);
                    mid_vec.push_back(cat2);
                    mid_vec.push_back(cat3);
                    mid_vec.push_back(cat4);
                    mid_vec.push_back(cat5);
                    Cartesian c456 = Cartesian::CrossProduct((cat5-cat4),(cat6-cat5));
                    Cartesian c561 = Cartesian::CrossProduct((cat6-cat5),(cat1-cat6));
                    norm_vec.push_back(c456);
                    norm_vec.push_back(c561);
                    mid_vec.push_back(cat6);
                    //std::cout << "Linear?\n";
                }
            } else {
                //std::cout << "Five membered test.\n";
                double d51 = (cat5-cat1).length();
                if((d51>1.0&&d51<3.2)){
                    norm_vec.push_back(c123);
                    norm_vec.push_back(c234);
                    norm_vec.push_back(c345);
                    mid_vec.push_back(cat1);
                    mid_vec.push_back(cat2);
                    mid_vec.push_back(cat3);
                    mid_vec.push_back(cat4);
                    mid_vec.push_back(cat5);
                    Cartesian c451 = Cartesian::CrossProduct((cat5-cat4),(cat1-cat5));
                    norm_vec.push_back(c451);
                    //std::cout << "We have 5 membered ring\n";
                }
            }
        } else {
            //std::cout << "Fail first test\n";
        }

        float sugar_block_radius = 1.4 * sugar_block_scale;

        if(norm_vec.size()>0){
            //std::cout << "We have some normals" << std::endl;
            Cartesian normal = MidPoint(norm_vec);
            normal.normalize();
            //std::cout << "We have some coords" << std::endl;
            //for(int i=0;i<mid_vec.size();i++){
                //std::cout << mid_vec[i] << std::endl;
            //}
            Cartesian centre = MidPoint(mid_vec);
            retval.push_back(centre);
            retval.push_back(normal);
            //std::cout << "res name tests " << rn << std::endl;
            if(strncmp(rn,"PA1",3)==0||strncmp(rn,"BM3",3)==0||strncmp(rn,"NAC",3)==0||strncmp(rn,"NDG",3)==0||strncmp(rn,"NAG",3)==0||strncmp(rn,"NGA",3)==0||strncmp(rn,"NG1",3)==0||strncmp(rn,"NG6",3)==0||strncmp(rn,"GCS",3)==0||strncmp(rn,"6MN",3)==0||strncmp(rn,"GLP",3)==0||strncmp(rn,"GP4",3)==0||strncmp(rn,"A2G",3)==0||strncmp(rn,"SGN",3)==0||strncmp(rn,"LXB",3)==0||strncmp(rn,"NAA",3)==0||strncmp(rn,"LXZ",3)==0||strncmp(rn,"X6X",3)==0||strncmp(rn,"95Z",3)==0){

                bool diagonal = false;
                if(strncmp(rn,"GCS",3)==0||strncmp(rn,"PA1",3)==0||strncmp(rn,"SGN",3)==0
                        ||strncmp(rn,"GLP",3)==0||strncmp(rn,"GP4",3)==0||strncmp(rn,"6MN",3)==0
                        ||strncmp(rn,"X6X",3)==0||strncmp(rn,"95Z",3)==0) {
                    diagonal = true; // hexosamines (GlcN, ManN, and derivatives): crossed square
                }
                two_colour = two_colour && diagonal;

                //std::cout << "should draw a glycoblock!! " << rn << std::endl;
                Cartesian c1c4 = cat1-cat4;
                c1c4.normalize();

                glm::vec4 block_col = white_col; // SNFG generic, for any name not given a colour below
                Cartesian c1c4p = Cartesian::CrossProduct(c1c4,normal);
                c1c4p.normalize();
                Cartesian normalp = Cartesian::CrossProduct(c1c4p,c1c4);

                glm::mat4 R = get_orientation_matrix(normalp,Cartesian(0.0,0.0,1.0));
                glm::vec4 xprime = R * glm::vec4(1.0,0.0,0.0,1.0);
                glm::mat4 R2 = get_orientation_matrix(c1c4,Cartesian(-xprime[0],-xprime[1],-xprime[2]));
                glm::mat4 R3 = R2*R;

                glm::vec3 block_pos(centre.get_x(),centre.get_y(),centre.get_z());
                if(strncmp(rn,"GCS",3)==0||strncmp(rn,"PA1",3)==0||strncmp(rn,"SGN",3)==0||strncmp(rn,"NDG",3)==0||strncmp(rn,"NAG",3)==0||strncmp(rn,"NAC",3)==0||strncmp(rn,"GLP",3)==0||strncmp(rn,"GP4",3)==0)
                    block_col = blue_col;
                if(strncmp(rn,"6MN",3)==0)
                    block_col = green_col; // ManN
                if(strncmp(rn,"A2G",3)==0||strncmp(rn,"NGA",3)==0||strncmp(rn,"NG1",3)==0||strncmp(rn,"NG6",3)==0)
                    block_col = yellow_col;
                if(strncmp(rn,"LXB",3)==0)
                    block_col = orange_col; // GulNAc
                if(strncmp(rn,"NAA",3)==0) block_col = purple_col; // AllNAc
                if(strncmp(rn,"LXZ",3)==0) block_col = brown_col;  // IdoNAc
                if(strncmp(rn,"X6X",3)==0) block_col = yellow_col; // GalN
                if(strncmp(rn,"95Z",3)==0) block_col = green_col;  // ManN
                if(strncmp(rn,"BM3",3)==0)
                    block_col = green_col;

                glm::vec3 block_size(sugar_block_scale,sugar_block_scale,sugar_block_thickness);
                coot::instancing_data_type_B_t block(block_pos, block_col, block_size, R3);
                if(diagonal){
                    glyco_shapes.bi_square_1_geom.instancing_data_B.push_back(block);
                    block_col = glm::vec4(1,1,1,1);
                    coot::instancing_data_type_B_t block2(block_pos, block_col, block_size, R3);
                    glyco_shapes.bi_square_2_geom.instancing_data_B.push_back(block2);
                } else {
                    glyco_shapes.square_geom.instancing_data_B.push_back(block);
                }

            } else if(strncmp(rn,"BMA",3)==0||strncmp(rn,"MAN",3)==0||strncmp(rn,"GLA",3)==0||strncmp(rn,"GAL",3)==0||strncmp(rn,"GLC",3)==0||strncmp(rn,"BGC",3)==0
                    ||strncmp(rn,"AGC",3)==0||strncmp(rn,"BNG",3)==0||strncmp(rn,"BOG",3)==0
                    ||strncmp(rn,"TRE",3)==0||strncmp(rn,"LMT",3)==0||strncmp(rn,"DMU",3)==0||strncmp(rn,"FFC",3)==0
                    ||strncmp(rn,"NBG",3)==0
                    ||strncmp(rn,"3MK",3)==0||strncmp(rn,"SHD",3)==0||strncmp(rn,"Z6H",3)==0||strncmp(rn,"4GL",3)==0||strncmp(rn,"GL0",3)==0||strncmp(rn,"GUP",3)==0||strncmp(rn,"Z8H",3)==0||strncmp(rn,"SDY",3)==0||strncmp(rn,"ZEE",3)==0||strncmp(rn,"ALL",3)==0||strncmp(rn,"ZCD",3)==0){

                glm::vec4 circle_col;

                Cartesian c1c4 = cat1-cat4;
                c1c4.normalize();

                Cartesian c1c4p = Cartesian::CrossProduct(c1c4,normal);
                c1c4p.normalize();
                Cartesian normalp = Cartesian::CrossProduct(c1c4p,c1c4);

                glm::mat4 R = get_orientation_matrix(normalp,Cartesian(0.0,0.0,1.0));

                glm::vec3 circle_pos(centre.get_x(),centre.get_y(),centre.get_z());
                if(strncmp(rn,"GLC",3)==0||strncmp(rn,"BGC",3)==0
                        ||strncmp(rn,"AGC",3)==0||strncmp(rn,"BNG",3)==0||strncmp(rn,"BOG",3)==0
                        ||strncmp(rn,"TRE",3)==0||strncmp(rn,"LMT",3)==0||strncmp(rn,"DMU",3)==0||strncmp(rn,"FFC",3)==0
                        ||strncmp(rn,"NBG",3)==0)
                    circle_col = blue_col; // Glc (TRE, LMT, DMU, FFC have two Glc rings, each drawn)
                if(strncmp(rn,"GAL",3)==0||strncmp(rn,"GLA",3)==0)
                    circle_col = yellow_col;
                if(strncmp(rn,"MAN",3)==0||strncmp(rn,"BMA",3)==0)
                    circle_col = green_col;
                if(strncmp(rn,"3MK",3)==0||strncmp(rn,"SHD",3)==0||strncmp(rn,"Z6H",3)==0) circle_col = pink_col;       // Alt
                if(strncmp(rn,"4GL",3)==0||strncmp(rn,"GL0",3)==0||strncmp(rn,"GUP",3)==0||strncmp(rn,"Z8H",3)==0) circle_col = orange_col;     // Gul
                if(strncmp(rn,"SDY",3)==0||strncmp(rn,"ZEE",3)==0) circle_col = light_blue_col; // Tal
                if(strncmp(rn,"ALL",3)==0) circle_col = purple_col; // All
                if(strncmp(rn,"ZCD",3)==0) circle_col = brown_col;  // Ido

                glm::vec3 circle_size(sugar_block_scale,sugar_block_scale,sugar_block_thickness);
                coot::instancing_data_type_B_t test_circle(circle_pos, circle_col, circle_size, R);
                glyco_shapes.circle_geom.instancing_data_B.push_back(test_circle);

                //Put c2,c3,c5 on the circle.
                Cartesian oc2 = cat2-centre;
                oc2.normalize();
                Cartesian p = Cartesian::CrossProduct(oc2,normalp);
                Cartesian r = Cartesian::CrossProduct(normalp,p).by_scalar(sugar_block_scale);
                Cartesian c2p = centre + r;
                res->PutUDData(udd_C2X,c2p.get_x()); res->PutUDData(udd_C2Y,c2p.get_y()); res->PutUDData(udd_C2Z,c2p.get_z());

                Cartesian oc3 = cat3-centre;
                oc3.normalize();
                p = Cartesian::CrossProduct(oc3,normalp);
                r = Cartesian::CrossProduct(normalp,p).by_scalar(sugar_block_scale);
                Cartesian c3p = centre + r;
                res->PutUDData(udd_C3X,c3p.get_x()); res->PutUDData(udd_C3Y,c3p.get_y()); res->PutUDData(udd_C3Z,c3p.get_z());

                Cartesian oc4 = cat4-centre;
                oc4.normalize();
                p = Cartesian::CrossProduct(oc4,normalp);
                r = Cartesian::CrossProduct(normalp,p).by_scalar(sugar_block_scale);
                Cartesian c4p = centre + r;
                res->PutUDData(udd_C4X,c4p.get_x()); res->PutUDData(udd_C4Y,c4p.get_y()); res->PutUDData(udd_C4Z,c4p.get_z());

                Cartesian oc5 = cat5-centre;
                oc5.normalize();
                p = Cartesian::CrossProduct(oc5,normalp);
                r = Cartesian::CrossProduct(normalp,p).by_scalar(sugar_block_scale);
                Cartesian c5p = centre + r;
                res->PutUDData(udd_C5X,c5p.get_x()); res->PutUDData(udd_C5Y,c5p.get_y()); res->PutUDData(udd_C5Z,c5p.get_z());

            } else if(strncmp(rn,"FCA",3)==0
                    ||strncmp(rn,"FCB",3)==0
                    ||strncmp(rn,"FUC",3)==0
                    ||strncmp(rn,"FUL",3)==0
                    ||strncmp(rn,"RAM",3)==0
                    ||strncmp(rn,"G6D",3)==0||strncmp(rn,"YYK",3)==0||strncmp(rn,"RM4",3)==0||strncmp(rn,"XXR",3)==0||strncmp(rn,"66O",3)==0||strncmp(rn,"Z9W",3)==0||strncmp(rn,"49T",3)==0
                    ){
                /* Draw a triangle */
                //std::cout << "Draw a triangle" << std::endl;
                Cartesian c1c4 = cat1-cat4;
                c1c4.normalize();

                // ADD TO MESH - FUC and friends

                glm::vec4 triangle_col;
                triangle_col = red_col; // Fuc
                if(strncmp(rn,"RAM",3)==0||strncmp(rn,"RM4",3)==0||strncmp(rn,"XXR",3)==0)
                    triangle_col = green_col; // Rha
                if(strncmp(rn,"G6D",3)==0||strncmp(rn,"YYK",3)==0)
                    triangle_col = blue_col;  // Qui
                if(strncmp(rn,"66O",3)==0)
                    triangle_col = orange_col; // 6dGul
                bool divided_triangle = false; // deoxyhexNAcs
                if(strncmp(rn,"Z9W",3)==0){ triangle_col = blue_col; divided_triangle = true; } // QuiNAc
                if(strncmp(rn,"49T",3)==0){ triangle_col = red_col;  divided_triangle = true; } // FucNAc
                c1c4.normalize();

                Cartesian c1c4p = Cartesian::CrossProduct(c1c4,normal);
                c1c4p.normalize();
                Cartesian normalp = Cartesian::CrossProduct(c1c4p,c1c4);

                glm::mat4 R = get_orientation_matrix(normalp,Cartesian(0.0,0.0,1.0));
                glm::vec4 xprime = R * glm::vec4(1.0,0.0,0.0,1.0);
                glm::mat4 R2 = get_orientation_matrix(c1c4,Cartesian(-xprime[0],-xprime[1],-xprime[2]));
                glm::mat4 R3 = R2*R;

                glm::vec3 triangle_pos(centre.get_x(),centre.get_y(),centre.get_z());
                glm::vec3 triangle_size(sugar_block_scale,sugar_block_scale,sugar_block_thickness);
                if(divided_triangle){
                    coot::instancing_data_type_B_t half1(triangle_pos, triangle_col, triangle_size, R3);
                    coot::instancing_data_type_B_t half2(triangle_pos, white_col, triangle_size, R3);
                    glyco_shapes.triangle_half_1_geom.instancing_data_B.push_back(half1);
                    glyco_shapes.triangle_half_2_geom.instancing_data_B.push_back(half2);
                } else {
                    coot::instancing_data_type_B_t test_triangle(triangle_pos, triangle_col, triangle_size, R3);
                    glyco_shapes.triangle_geom.instancing_data_B.push_back(test_triangle);
                }

            } else if(strncmp(rn,"BEM",3)==0
                    ||strncmp(rn,"KDM",3)==0
                    ||strncmp(rn,"NGC",3)==0
                    ||strncmp(rn,"NGE",3)==0
                    ||strncmp(rn,"IDT",3)==0
                    ||strncmp(rn,"LGU",3)==0
                    ||strncmp(rn,"X1X",3)==0
                    ||strncmp(rn,"MAV",3)==0
                    ||strncmp(rn,"BDP",3)==0
                    ||strncmp(rn,"SLB",3)==0
                    ||strncmp(rn,"GTR",3)==0
                    ||strncmp(rn,"ADA",3)==0
                    ||strncmp(rn,"DGU",3)==0
                    ||strncmp(rn,"KDN",3)==0
                    ||strncmp(rn,"SI3",3)==0

                    ||strncmp(rn,"IDR",3)==0
                    ||strncmp(rn,"GC4",3)==0
                    ||strncmp(rn,"GCD",3)==0
                    ||strncmp(rn,"GCU",3)==0
                    ||strncmp(rn,"GCV",3)==0
                    ||strncmp(rn,"GCW",3)==0
                    ||strncmp(rn,"IDS",3)==0
                    ||strncmp(rn,"REL",3)==0

                    ||strncmp(rn,"SIA",3)==0

                    ){
                // SNFG (checked against the NCBI symbol SVGs): every hexuronate is a diamond divided by
                // a horizontal line through its left and right corners. D-configured ones (GlcA, ManA,
                // GalA, GulA, AllA, TalA) have the top half coloured; L-configured ones (IdoA, AltA) the
                // bottom half. The nonulosonic acids (Neu5Ac, Neu5Gc, Kdn, ...) are filled diamonds.
                bool divided = true;
                bool invert_colour = false;
                if(strncmp(rn,"SIA",3)==0
                        ||strncmp(rn,"SLB",3)==0
                        ||strncmp(rn,"SI3",3)==0
                        ||strncmp(rn,"KDM",3)==0
                        ||strncmp(rn,"NGC",3)==0
                        ||strncmp(rn,"NGE",3)==0
                        ||strncmp(rn,"KDN",3)==0) {
                    divided = false;
                }
                if(strncmp(rn,"IDR",3)==0
                        ||strncmp(rn,"IDS",3)==0) {
                    invert_colour = true; // L-IdoA
                }

                two_colour = two_colour && divided;

                /* Draw a diamond */
                //std::cout << "Draw a diamond" << std::endl;
                Cartesian c1c4 = cat1-cat4;
                c1c4.normalize();

                // SNFG colours. Default blue: GlcA (GCU, BDP, GC4, ...).
                glm::vec4 diamond_col = blue_col;
                if(strncmp(rn,"BEM",3)==0||strncmp(rn,"MAV",3)==0)
                    diamond_col = green_col;  // ManA
                if(strncmp(rn,"GTR",3)==0||strncmp(rn,"ADA",3)==0||strncmp(rn,"DGU",3)==0)
                    diamond_col = yellow_col; // GalA
                if(strncmp(rn,"IDR",3)==0||strncmp(rn,"IDS",3)==0)
                    diamond_col = brown_col;  // IdoA
                if(strncmp(rn,"SIA",3)==0||strncmp(rn,"SLB",3)==0||strncmp(rn,"SI3",3)==0)
                    diamond_col = purple_col; // Neu5Ac
                if(strncmp(rn,"KDN",3)==0||strncmp(rn,"KDM",3)==0)
                    diamond_col = green_col;  // Kdn
                if(strncmp(rn,"NGC",3)==0||strncmp(rn,"NGE",3)==0)
                    diamond_col = light_blue_col; // Neu5Gc
                if(strncmp(rn,"LGU",3)==0)
                    diamond_col = orange_col; // GulA
                if(strncmp(rn,"X1X",3)==0)
                    diamond_col = light_blue_col; // TalA
                if(strncmp(rn,"GCD",3)==0||strncmp(rn,"IDT",3)==0)
                    diamond_col = white_col;  // 4,5-unsaturated uronic acids: no SNFG colour, generic hexuronate

                // Same orientation as the square/star: local z along the ring normal, local +x from C1 towards C4.
                Cartesian c1c4p = Cartesian::CrossProduct(c1c4,normal);
                c1c4p.normalize();
                Cartesian normalp = Cartesian::CrossProduct(c1c4p,c1c4);

                glm::mat4 R = get_orientation_matrix(normalp,Cartesian(0.0,0.0,1.0));
                glm::vec4 xprime = R * glm::vec4(1.0,0.0,0.0,1.0);
                glm::mat4 R2 = get_orientation_matrix(c1c4,Cartesian(-xprime[0],-xprime[1],-xprime[2]));
                glm::mat4 R3 = R2*R;

                glm::vec3 diamond_pos(centre.get_x(),centre.get_y(),centre.get_z());
                glm::vec3 diamond_size(sugar_block_scale,sugar_block_scale,sugar_block_thickness);

                if(divided){
                    // Divided along the C1-C4 axis (the SNFG "horizontal" line, as the chain runs
                    // through C1 and C4). The coloured "top" half is on local +y for D sugars;
                    // invert_colour puts it on -y for L sugars.
                    glm::vec4 col1 = invert_colour ? white_col : diamond_col;
                    glm::vec4 col2 = invert_colour ? diamond_col : white_col;
                    coot::instancing_data_type_B_t half1(diamond_pos, col1, diamond_size, R3);
                    coot::instancing_data_type_B_t half2(diamond_pos, col2, diamond_size, R3);
                    glyco_shapes.diamond_half_1_geom.instancing_data_B.push_back(half1);
                    glyco_shapes.diamond_half_2_geom.instancing_data_B.push_back(half2);
                } else {
                    coot::instancing_data_type_B_t block(diamond_pos, diamond_col, diamond_size, R3);
                    glyco_shapes.diamond_geom.instancing_data_B.push_back(block);
                }

            } else if(strncmp(rn,"XLS",3)==0
                    ||strncmp(rn,"CXY",3)==0
                    ||strncmp(rn,"RBY",3)==0
                    ||strncmp(rn,"TDX",3)==0
                    ||strncmp(rn,"XYL",3)==0 /* Should all be orange */
                    ||strncmp(rn,"XYS",3)==0
                    ||strncmp(rn,"XYP",3)==0
                    ||strncmp(rn,"RIB",3)==0
                    ||strncmp(rn,"RIP",3)==0
                    ||strncmp(rn,"ARA",3)==0
                    ||strncmp(rn,"ARB",3)==0
                    ||strncmp(rn,"AHR",3)==0
                    ||strncmp(rn,"FUB",3)==0
                    ||strncmp(rn,"LDY",3)==0
                    ){
                /* Draw a star! */
                //std::cout << "Draw a star!" << std::endl;
                Cartesian c1c4 = cat1-cat4;
                c1c4.normalize();

                // ADD TO MESH - XLS and friends

                glm::vec4 pentagram_col = orange_col; // Xyl
                if(strncmp(rn,"RIB",3)==0||strncmp(rn,"RIP",3)==0)
                    pentagram_col = pink_col;  // Rib
                if(strncmp(rn,"ARA",3)==0||strncmp(rn,"ARB",3)==0
                        ||strncmp(rn,"AHR",3)==0||strncmp(rn,"FUB",3)==0)
                    pentagram_col = green_col; // Ara
                if(strncmp(rn,"LDY",3)==0)
                    pentagram_col = yellow_col; // Lyx
                c1c4.normalize();

                Cartesian c1c4p = Cartesian::CrossProduct(c1c4,normal);
                c1c4p.normalize();
                Cartesian normalp = Cartesian::CrossProduct(c1c4p,c1c4);

                glm::mat4 R = get_orientation_matrix(normalp,Cartesian(0.0,0.0,1.0));
                glm::vec4 xprime = R * glm::vec4(1.0,0.0,0.0,1.0);
                glm::mat4 R2 = get_orientation_matrix(c1c4,Cartesian(-xprime[0],-xprime[1],-xprime[2]));
                glm::mat4 R3 = R2*R;

                glm::vec3 pentagram_pos(centre.get_x(),centre.get_y(),centre.get_z());
                glm::vec3 pentagram_size(sugar_block_scale,sugar_block_scale,sugar_block_thickness);

                coot::instancing_data_type_B_t block(pentagram_pos, pentagram_col, pentagram_size, R3);
                glyco_shapes.pentagram_geom.instancing_data_B.push_back(block);

            } else if(strncmp(rn,"FRU",3)==0||strncmp(rn,"Z9N",3)==0||strncmp(rn,"LFR",3)==0||strncmp(rn,"BDF",3)==0
                    ||strncmp(rn,"SOE",3)==0||strncmp(rn,"PSV",3)==0||strncmp(rn,"XXM",3)==0
                    ||strncmp(rn,"KDO",3)==0||strncmp(rn,"KDA",3)==0||strncmp(rn,"GMH",3)==0||strncmp(rn,"AMU",3)==0||strncmp(rn,"MUB",3)==0
                    ||strncmp(rn,"ABE",3)==0||strncmp(rn,"TYV",3)==0
                    ||strncmp(rn,"6PZ",3)==0
                    ||strncmp(rn,"B6D",3)==0
                    ||strncmp(rn,"?UN",3)==0
                    ||strncmp(rn,"DDA",3)==0||strncmp(rn,"RAE",3)==0||strncmp(rn,"Z5J",3)==0||strncmp(rn,"PZU",3)==0||strncmp(rn,"Z3U",3)==0||strncmp(rn,"289",3)==0||strncmp(rn,"1S4",3)==0||strncmp(rn,"MUR",3)==0||strncmp(rn,"T6T",3)==0
                    ){
                // Pentagon, flat hexagon, flat rectangle, flat diamond. Same orientation as the other
                // blocks: local z along the ring normal, local x (the long axis) along C1-C4.
                coot::instanced_geometry_t *geom = &glyco_shapes.pentagon_geom;
                glm::vec4 col = white_col;
                if(strncmp(rn,"FRU",3)==0||strncmp(rn,"Z9N",3)==0||strncmp(rn,"LFR",3)==0||strncmp(rn,"BDF",3)==0) col = green_col; // Fru
                if(strncmp(rn,"SOE",3)==0) col = orange_col;  // Sor
                if(strncmp(rn,"PSV",3)==0) col = pink_col;    // Psi
                if(strncmp(rn,"XXM",3)==0) col = blue_col;    // Api
                if(strncmp(rn,"KDO",3)==0||strncmp(rn,"KDA",3)==0){ geom = &glyco_shapes.flat_hexagon_geom; col = yellow_col; } // Kdo
                if(strncmp(rn,"GMH",3)==0){ geom = &glyco_shapes.flat_hexagon_geom; col = green_col; }  // LDmanHep
                if(strncmp(rn,"AMU",3)==0||strncmp(rn,"MUB",3)==0){ geom = &glyco_shapes.flat_hexagon_geom; col = purple_col; } // MurNAc
                if(strncmp(rn,"ABE",3)==0){ geom = &glyco_shapes.flat_rectangle_geom; col = orange_col; } // Abe
                if(strncmp(rn,"TYV",3)==0){ geom = &glyco_shapes.flat_rectangle_geom; col = green_col; }  // Tyv
                if(strncmp(rn,"6PZ",3)==0){ geom = &glyco_shapes.flat_diamond_geom; col = green_col; }    // Pse
                if(strncmp(rn,"B6D",3)==0){ geom = &glyco_shapes.flat_hexagon_geom; col = blue_col; }     // Bac (diNAcBac)
                if(strncmp(rn,"?UN",3)==0){
                    // Privateer table, no symbol: privateer draws a white hexagon with the first
                    // letter of the residue code in it (plot_glycan), so the same letter is put on.
                    col = white_col;
                    geom = &glyco_shapes.labelled(glyco_shapes.flat_hexagon_geom, std::string(1, res->GetResName()[0]));
                }
                if(strncmp(rn,"T6T",3)==0) col = yellow_col; // Tag
                if(strncmp(rn,"DDA",3)==0||strncmp(rn,"RAE",3)==0||strncmp(rn,"Z5J",3)==0){ geom = &glyco_shapes.flat_rectangle_geom; col = blue_col; }   // Oli
                if(strncmp(rn,"PZU",3)==0){ geom = &glyco_shapes.flat_rectangle_geom; col = pink_col; }   // Par
                if(strncmp(rn,"Z3U",3)==0){ geom = &glyco_shapes.flat_rectangle_geom; col = purple_col; } // Dig
                if(strncmp(rn,"289",3)==0){ geom = &glyco_shapes.flat_hexagon_geom; col = pink_col; }    // DDmanHep
                if(strncmp(rn,"1S4",3)==0||strncmp(rn,"MUR",3)==0){ geom = &glyco_shapes.flat_hexagon_geom; col = brown_col; }    // Mur

                Cartesian c1c4 = cat1-cat4;
                c1c4.normalize();
                Cartesian c1c4p = Cartesian::CrossProduct(c1c4,normal);
                c1c4p.normalize();
                Cartesian normalp = Cartesian::CrossProduct(c1c4p,c1c4);
                glm::mat4 R = get_orientation_matrix(normalp,Cartesian(0.0,0.0,1.0));
                glm::vec4 xprime = R * glm::vec4(1.0,0.0,0.0,1.0);
                glm::mat4 R2 = get_orientation_matrix(c1c4,Cartesian(-xprime[0],-xprime[1],-xprime[2]));
                glm::mat4 R3 = R2*R;

                glm::vec3 shape_pos(centre.get_x(),centre.get_y(),centre.get_z());
                glm::vec3 shape_size(sugar_block_scale,sugar_block_scale,sugar_block_thickness);
                coot::instancing_data_type_B_t block(shape_pos, col, shape_size, R3);
                geom->instancing_data_B.push_back(block);

            } else {
                //std::cout << "I don't know what to draw for " << rn << std::endl;
                // ADD TO MESH - unknown
            }
        }
    }
    return retval;
}

static std::vector<std::vector<std::vector<std::string> > > sugarAtomNames;
// Residues whose rings must be given explicitly: ketoses, nonulosonic acids, furanoses and some
// disaccharides have atoms that would also fit the generic sets (e.g. an exocyclic O5 next to
// C1..C5), giving a false ring. Ring atoms were checked against the wwPDB CCD bond tables; the
// anomeric carbon comes first and the ring oxygen last. For two-ring residues the ring order here
// is the ring_index used by effectiveSugarName.
static std::map<std::string, std::vector<std::vector<std::string> > > ringOverrides;

void populateSugarAtomNames(){
    // FIXME - We should almost certainly check that residue names match as well. This requires user being able
    // to provide custom saccharide residues....
    // We also need to be checking so that we know what shape to draw. Maybe Jon's code would be helpful here.

    //Complicated ?
    // RIB     C1',...,C4',O4' (5-membered)
    // F6P     C2,...,C5,O5 (5-membered)
    // GLO     O1,C1 ... C5(O5),C6,O6 (linear! Ignored?)
    // SUC     C1,...,C5,O5;C1',...,C4',O4' (6,5-membered)
    // DMU     C1,...,C5,O5;    C10,C5,C7,C8,C9,01 (6,6-membered)

    //Simpler
    // NAG     C1,...,C5,O5; (6-membered)
    // FFC     C1A,...,C5A,O5A; C1B,...,C5B,O5B; (6,6-membered)
    // LAT,LBT C1,...,C5,O5;    C1',...,C5',O5' (6,6-membered)
    // LMT     C1',...,C5',O5'; C1B,...,C5B,O5B; (6,6-membered)
    // TRE     C1P,...,C5P,O5P; C1B,...,C5B,O5B; (6,6-membered)

    std::vector<std::vector<std::string> > ribAtomNames;
    std::vector<std::vector<std::string> > nagAtomNames;
    std::vector<std::vector<std::string> > ffcAtomNames;
    std::vector<std::vector<std::string> > latAtomNames;
    std::vector<std::vector<std::string> > lmtAtomNames;
    std::vector<std::vector<std::string> > treAtomNames;
    std::vector<std::vector<std::string> > dmuAtomNames;
    std::vector<std::vector<std::string> > siaAtomNames;
    std::vector<std::vector<std::string> > a2gAtomNames;
    std::vector<std::string> ribR1AtomNames;
    std::vector<std::string> nagR1AtomNames;
    std::vector<std::string> ffcR1AtomNames;
    std::vector<std::string> latR1AtomNames;
    std::vector<std::string> lmtR1AtomNames;
    std::vector<std::string> treR1AtomNames;
    std::vector<std::string> dmuR1AtomNames;
    std::vector<std::string> ffcR2AtomNames;
    std::vector<std::string> latR2AtomNames;
    std::vector<std::string> lmtR2AtomNames;
    std::vector<std::string> treR2AtomNames;
    std::vector<std::string> dmuR2AtomNames;
    std::vector<std::string> siaR1AtomNames;
    std::vector<std::string> a2gR1AtomNames;

    ffcR1AtomNames.push_back(std::string("C1A"));
    ffcR1AtomNames.push_back(std::string("C2A"));
    ffcR1AtomNames.push_back(std::string("C3A"));
    ffcR1AtomNames.push_back(std::string("C4A"));
    ffcR1AtomNames.push_back(std::string("C5A"));
    ffcR1AtomNames.push_back(std::string("O5A"));
    ffcR2AtomNames.push_back(std::string("C1B"));
    ffcR2AtomNames.push_back(std::string("C2B"));
    ffcR2AtomNames.push_back(std::string("C3B"));
    ffcR2AtomNames.push_back(std::string("C4B"));
    ffcR2AtomNames.push_back(std::string("C5B"));
    ffcR2AtomNames.push_back(std::string("O5B"));
    ffcAtomNames.push_back(ffcR1AtomNames);
    ffcAtomNames.push_back(ffcR2AtomNames);
    sugarAtomNames.push_back(ffcAtomNames);

    latR1AtomNames.push_back(std::string("C1"));
    latR1AtomNames.push_back(std::string("C2"));
    latR1AtomNames.push_back(std::string("C3"));
    latR1AtomNames.push_back(std::string("C4"));
    latR1AtomNames.push_back(std::string("C5"));
    latR1AtomNames.push_back(std::string("O5"));
    latR2AtomNames.push_back(std::string("C1'"));
    latR2AtomNames.push_back(std::string("C2'"));
    latR2AtomNames.push_back(std::string("C3'"));
    latR2AtomNames.push_back(std::string("C4'"));
    latR2AtomNames.push_back(std::string("C5'"));
    latR2AtomNames.push_back(std::string("O5'"));
    latAtomNames.push_back(latR1AtomNames);
    latAtomNames.push_back(latR2AtomNames);
    sugarAtomNames.push_back(latAtomNames);

    lmtR1AtomNames.push_back(std::string("C1'"));
    lmtR1AtomNames.push_back(std::string("C2'"));
    lmtR1AtomNames.push_back(std::string("C3'"));
    lmtR1AtomNames.push_back(std::string("C4'"));
    lmtR1AtomNames.push_back(std::string("C5'"));
    lmtR1AtomNames.push_back(std::string("O5'"));
    lmtR2AtomNames.push_back(std::string("C1B"));
    lmtR2AtomNames.push_back(std::string("C2B"));
    lmtR2AtomNames.push_back(std::string("C3B"));
    lmtR2AtomNames.push_back(std::string("C4B"));
    lmtR2AtomNames.push_back(std::string("C5B"));
    lmtR2AtomNames.push_back(std::string("O5B"));
    lmtAtomNames.push_back(lmtR1AtomNames);
    lmtAtomNames.push_back(lmtR2AtomNames);
    sugarAtomNames.push_back(lmtAtomNames);

    treR1AtomNames.push_back(std::string("C1P"));
    treR1AtomNames.push_back(std::string("C2P"));
    treR1AtomNames.push_back(std::string("C3P"));
    treR1AtomNames.push_back(std::string("C4P"));
    treR1AtomNames.push_back(std::string("C5P"));
    treR1AtomNames.push_back(std::string("O5P"));
    treR2AtomNames.push_back(std::string("C1B"));
    treR2AtomNames.push_back(std::string("C2B"));
    treR2AtomNames.push_back(std::string("C3B"));
    treR2AtomNames.push_back(std::string("C4B"));
    treR2AtomNames.push_back(std::string("C5B"));
    treR2AtomNames.push_back(std::string("O5B"));
    treAtomNames.push_back(treR1AtomNames);
    treAtomNames.push_back(treR2AtomNames);
    sugarAtomNames.push_back(treAtomNames);

    ribR1AtomNames.push_back(std::string("C1'"));
    ribR1AtomNames.push_back(std::string("C2'"));
    ribR1AtomNames.push_back(std::string("C3'"));
    ribR1AtomNames.push_back(std::string("C4'"));
    ribR1AtomNames.push_back(std::string("O4'"));
    ribAtomNames.push_back(ribR1AtomNames);
    sugarAtomNames.push_back(ribAtomNames);

    nagR1AtomNames.push_back(std::string("C1"));
    nagR1AtomNames.push_back(std::string("C2"));
    nagR1AtomNames.push_back(std::string("C3"));
    nagR1AtomNames.push_back(std::string("C4"));
    nagR1AtomNames.push_back(std::string("C5"));
    nagR1AtomNames.push_back(std::string("O5"));
    nagAtomNames.push_back(nagR1AtomNames);
    sugarAtomNames.push_back(nagAtomNames);

    siaR1AtomNames.push_back(std::string("C2"));
    siaR1AtomNames.push_back(std::string("C3"));
    siaR1AtomNames.push_back(std::string("C4"));
    siaR1AtomNames.push_back(std::string("C5"));
    siaR1AtomNames.push_back(std::string("C6"));
    siaR1AtomNames.push_back(std::string("O6"));
    siaAtomNames.push_back(siaR1AtomNames);
    sugarAtomNames.push_back(siaAtomNames);

    a2gR1AtomNames.push_back(std::string("C1"));
    a2gR1AtomNames.push_back(std::string("C2"));
    a2gR1AtomNames.push_back(std::string("C3"));
    a2gR1AtomNames.push_back(std::string("C4"));
    a2gR1AtomNames.push_back(std::string("C5"));
    a2gR1AtomNames.push_back(std::string("O"));
    a2gAtomNames.push_back(a2gR1AtomNames);
    sugarAtomNames.push_back(a2gAtomNames);

    const std::vector<std::string> aldofuranose {"C1","C2","C3","C4","O4"};
    const std::vector<std::string> ketofuranose {"C2","C3","C4","C5","O5"};
    const std::vector<std::string> ulopyranose  {"C2","C3","C4","C5","C6","O6"};
    for(const char *r : {"RIB","AHR","FUB","XXM"}) ringOverrides[r] = {aldofuranose};
    for(const char *r : {"FRU","Z9N","LFR","PSV"}) ringOverrides[r] = {ketofuranose};
    for(const char *r : {"BDF","SOE","KDO","KDA","KDN","KDM","6PZ","SIA","SLB","SI3","NGC","NGE","T6T"}) ringOverrides[r] = {ulopyranose};
    ringOverrides["LAT"] = {{"C1","C2","C3","C4","C5","O5"},{"C1'","C2'","C3'","C4'","C5'","O5'"}};
    ringOverrides["LBT"] = ringOverrides["LAT"];
    ringOverrides["SUC"] = {{"C1","C2","C3","C4","C5","O5"},{"C2'","C3'","C4'","C5'","O2'"}};
    ringOverrides["DMU"] = {{"C6","C1","C2","C3","C4","O5"},{"C10","C5","C7","C8","C9","O1"}};
    for(const auto &a : glycoAliases) ringOverrides[a.code] = {a.ring};
    ringOverrides["LMT"] = {{"C1'","C2'","C3'","C4'","C5'","O5'"},{"C1B","C2B","C3B","C4B","C5B","O5B"}}; // alkyl chain is C1..C12

}

// The linkage anchor points of one drawn ring: p[0] is the anomeric carbon (C1 slot), p[1..4] the
// C2..C5 slots (moved onto the rim for circles). DrawSugarBlockInt leaves these in the residue's
// GLYCO_BLOCK_* UDD, which the next ring of the same residue overwrites, so they are copied out
// after each ring is drawn.
struct glyco_ring_slots_t {
    int ring_index; // which ring of which ring set (isugartype*100+iring): equal for altloc copies of one ring
    Cartesian p[5];
};

static glyco_ring_slots_t readRingSlots(mmdb::Residue *res, mmdb::Manager *molHnd, int ring_index){
    glyco_ring_slots_t slots;
    slots.ring_index = ring_index;
    const char *names[5] = {"C1","C2","C3","C4","C5"};
    for(int i=0;i<5;i++){
        mmdb::realtype x=0, y=0, z=0;
        res->GetUDData(molHnd->GetUDDHandle(UDR_RESIDUE,(std::string("GLYCO_BLOCK_")+names[i]+"X").c_str()),x);
        res->GetUDData(molHnd->GetUDDHandle(UDR_RESIDUE,(std::string("GLYCO_BLOCK_")+names[i]+"Y").c_str()),y);
        res->GetUDData(molHnd->GetUDDHandle(UDR_RESIDUE,(std::string("GLYCO_BLOCK_")+names[i]+"Z").c_str()),z);
        slots.p[i] = Cartesian(x,y,z);
    }
    return slots;
}

std::vector<Cartesian> DrawSugarBlock(mmdb::Residue* res1, int selHnd, mmdb::Manager *molHnd, bool two_colour, float sugar_block_thickness, float sugar_block_scale, glyco_shapes_t &glyco_shapes, std::vector<glyco_ring_slots_t> *ringSlots=nullptr){
    //std::cout << "DrawSugarBlock " << res1->GetResName() << "\n";

    if(sugarAtomNames.size()==0){
        populateSugarAtomNames();
    }

    std::vector<std::vector<std::vector<std::string> > > overrideAtomNames;
    auto ov = ringOverrides.find(std::string(res1->GetResName()));
    if(ov!=ringOverrides.end()) overrideAtomNames.push_back(ov->second);
    const std::vector<std::vector<std::vector<std::string> > > &ringAtomNames = overrideAtomNames.size()>0 ? overrideAtomNames : sugarAtomNames;

    std::set<std::string> inRingMatch;

    for(unsigned isugartype=0;isugartype<ringAtomNames.size();isugartype++){
        for(unsigned iring=0;iring<ringAtomNames[isugartype].size();iring++){
            if(ringAtomNames[isugartype][iring].size()>4){

                int nring = 0;

                auto pos = inRingMatch.find(ringAtomNames[isugartype][iring][0]);
                if(pos!=inRingMatch.end()) nring++;
                pos = inRingMatch.find(ringAtomNames[isugartype][iring][1]);
                if(pos!=inRingMatch.end()) nring++;
                pos = inRingMatch.find(ringAtomNames[isugartype][iring][2]);
                if(pos!=inRingMatch.end()) nring++;
                pos = inRingMatch.find(ringAtomNames[isugartype][iring][3]);
                if(pos!=inRingMatch.end()) nring++;
                pos = inRingMatch.find(ringAtomNames[isugartype][iring][4]);
                if(pos!=inRingMatch.end()) nring++;

                if(nring>0) continue; // A sugar atom shouldn't be in more than 1 ring?

                const char* c1name = ringAtomNames[isugartype][iring][0].c_str();
                const char* c2name = ringAtomNames[isugartype][iring][1].c_str();
                const char* c3name = ringAtomNames[isugartype][iring][2].c_str();
                const char* c4name = ringAtomNames[isugartype][iring][3].c_str();
                const char* c5name = ringAtomNames[isugartype][iring][4].c_str();
                const char* o5name = NULL;
                mmdb::Atom* c1 = res1->GetAtom(c1name);
                mmdb::Atom* c2 = res1->GetAtom(c2name);
                mmdb::Atom* c3 = res1->GetAtom(c3name);
                mmdb::Atom* c4 = res1->GetAtom(c4name);
                mmdb::Atom* c5 = res1->GetAtom(c5name);
                mmdb::Atom* o5 = NULL;
                if(ringAtomNames[isugartype][iring].size()==6){
                    o5name = ringAtomNames[isugartype][iring][5].c_str();
                    o5 = res1->GetAtom(o5name);
                    //std::cout << "Looking for " << c1name << " " << c2name << " " << c3name << " " << c4name << " " << c5name << " " << o5name << "\n";
                } else {
                    //std::cout << "Looking for " << c1name << " " << c2name << " " << c3name << " " << c4name << " " << c5name << "\n";
                }
                if(c1&&c2&&c3&&c4&&c5&&(o5||ringAtomNames[isugartype][iring].size()!=6)){
                    //std::cout << "Have them all (1)\n";
                    inRingMatch.insert(ringAtomNames[isugartype][iring][0]);
                    inRingMatch.insert(ringAtomNames[isugartype][iring][1]);
                    inRingMatch.insert(ringAtomNames[isugartype][iring][2]);
                    inRingMatch.insert(ringAtomNames[isugartype][iring][3]);
                    inRingMatch.insert(ringAtomNames[isugartype][iring][4]);
                    std::vector<Cartesian> res = DrawSugarBlockInt(iring, res1, selHnd, c1,c2,c3,c4,c5,o5,res1, molHnd, two_colour, sugar_block_thickness, sugar_block_scale, glyco_shapes );
                    //std::cout << "retval size: " << res.size() << std::endl;
                    if(res.size()==2&&ringSlots) ringSlots->push_back(readRingSlots(res1,molHnd,isugartype*100+iring));
                    if(iring==ringAtomNames[isugartype].size()-1&&res.size()==2) return res;
                }

                c1 = res1->GetAtom(c1name,NULL,"A");
                c2 = res1->GetAtom(c2name,NULL,"A");
                c3 = res1->GetAtom(c3name,NULL,"A");
                c4 = res1->GetAtom(c4name,NULL,"A");
                c5 = res1->GetAtom(c5name,NULL,"A");
                if(ringAtomNames[isugartype][iring].size()==6){
                    o5 = res1->GetAtom(o5name,NULL,"A");
                }
                if(c1&&c2&&c3&&c4&&c5&&(o5||ringAtomNames[isugartype][iring].size()!=6)){
                    if(c1->isInSelection(selHnd)&&c2->isInSelection(selHnd)&&c3->isInSelection(selHnd)&&c4->isInSelection(selHnd)&&c5->isInSelection(selHnd)&&(!o5||o5->isInSelection(selHnd))){
                        //std::cout << "Have them all (2)\n";
                        inRingMatch.insert(ringAtomNames[isugartype][iring][0]);
                        inRingMatch.insert(ringAtomNames[isugartype][iring][1]);
                        inRingMatch.insert(ringAtomNames[isugartype][iring][2]);
                        inRingMatch.insert(ringAtomNames[isugartype][iring][3]);
                        inRingMatch.insert(ringAtomNames[isugartype][iring][4]);
                        std::vector<Cartesian> res = DrawSugarBlockInt(iring, res1, selHnd, c1,c2,c3,c4,c5,o5,res1, molHnd, two_colour, sugar_block_thickness, sugar_block_scale, glyco_shapes );
                        if(res.size()==2&&ringSlots) ringSlots->push_back(readRingSlots(res1,molHnd,isugartype*100+iring));
                        if(iring==ringAtomNames[isugartype].size()-1&&res.size()==2) return res;
                    }
                }
                c1 = res1->GetAtom(c1name,NULL,"B");
                c2 = res1->GetAtom(c2name,NULL,"B");
                c3 = res1->GetAtom(c3name,NULL,"B");
                c4 = res1->GetAtom(c4name,NULL,"B");
                c5 = res1->GetAtom(c5name,NULL,"B");
                if(ringAtomNames[isugartype][iring].size()==6){
                    o5 = res1->GetAtom(o5name,NULL,"B");
                }
                if(c1&&c2&&c3&&c4&&c5&&(o5||ringAtomNames[isugartype][iring].size()!=6)){
                    if(c1->isInSelection(selHnd)&&c2->isInSelection(selHnd)&&c3->isInSelection(selHnd)&&c4->isInSelection(selHnd)&&c5->isInSelection(selHnd)&&(!o5||o5->isInSelection(selHnd))){
                        //std::cout << "Have them all (3)\n";
                        inRingMatch.insert(ringAtomNames[isugartype][iring][0]);
                        inRingMatch.insert(ringAtomNames[isugartype][iring][1]);
                        inRingMatch.insert(ringAtomNames[isugartype][iring][2]);
                        inRingMatch.insert(ringAtomNames[isugartype][iring][3]);
                        inRingMatch.insert(ringAtomNames[isugartype][iring][4]);
                        std::vector<Cartesian> res = DrawSugarBlockInt(iring, res1, selHnd, c1,c2,c3,c4,c5,o5,res1, molHnd, two_colour, sugar_block_thickness, sugar_block_scale, glyco_shapes );
                        if(res.size()==2&&ringSlots) ringSlots->push_back(readRingSlots(res1,molHnd,isugartype*100+iring));
                        if(iring==ringAtomNames[isugartype].size()-1&&res.size()==2) return res;
                    }
                }
                c1 = res1->GetAtom(c1name,NULL,"C");
                c2 = res1->GetAtom(c2name,NULL,"C");
                c3 = res1->GetAtom(c3name,NULL,"C");
                c4 = res1->GetAtom(c4name,NULL,"C");
                c5 = res1->GetAtom(c5name,NULL,"C");
                if(ringAtomNames[isugartype][iring].size()==6){
                    o5 = res1->GetAtom(o5name,NULL,"C");
                }
                if(c1&&c2&&c3&&c4&&c5&&(o5||ringAtomNames[isugartype][iring].size()!=6)){
                    if(c1->isInSelection(selHnd)&&c2->isInSelection(selHnd)&&c3->isInSelection(selHnd)&&c4->isInSelection(selHnd)&&c5->isInSelection(selHnd)&&(!o5||o5->isInSelection(selHnd))){
                        //std::cout << "Have them all (4)\n";
                        inRingMatch.insert(ringAtomNames[isugartype][iring][0]);
                        inRingMatch.insert(ringAtomNames[isugartype][iring][1]);
                        inRingMatch.insert(ringAtomNames[isugartype][iring][2]);
                        inRingMatch.insert(ringAtomNames[isugartype][iring][3]);
                        inRingMatch.insert(ringAtomNames[isugartype][iring][4]);
                        std::vector<Cartesian> res = DrawSugarBlockInt(iring, res1, selHnd, c1,c2,c3,c4,c5,o5,res1, molHnd, two_colour, sugar_block_thickness, sugar_block_scale, glyco_shapes );
                        if(res.size()==2&&ringSlots) ringSlots->push_back(readRingSlots(res1,molHnd,isugartype*100+iring));
                        if(iring==ringAtomNames[isugartype].size()-1&&res.size()==2) return res;
                    }
                }
            }
        }
    }
    std::vector<Cartesian> retval;
    return retval;
}

//coot::instanced_mesh_t molecules_container_t::DrawSugarBlocks(mmdb::Manager *molHnd, const std::string &cid_str) const {
coot::instanced_mesh_t DrawSugarBlocks(mmdb::Manager *molHnd, const std::string &cid_str) {

    const char * cid = cid_str.c_str();
    int selHnd = molHnd->NewSelection();
    molHnd->Select(selHnd, mmdb::STYPE_RESIDUE, cid, mmdb::SKEY_NEW);

    coot::instanced_mesh_t mesh;

    mmdb::PPResidue selResidues;
    int nSelResidues;
    molHnd->GetSelIndex(selHnd, selResidues, nSelResidues);

    //std::cout << "DrawSugarBlocks, nSelResidues " << nSelResidues << std::endl;

    int two_colour = 0;
    //std::cout << "DrawSugarBlocks, two colour: " << two_colour << "\n";

    const float width = 0.4;

    coot::instanced_geometry_t linkages;

    glyco_shapes_t glyco_shapes;

    double stick_col[4];
    bool have_stick_col = false;

    int first_nmr_model=-1;
    int n_nmr_models=molHnd->GetNumberOfModels();
    if(n_nmr_models>0){
        for(int i=1;i<=n_nmr_models;i++){
            if(molHnd->GetModel(i)){
                first_nmr_model = i;
                break;
            }
        }
    } else {
        first_nmr_model=1;
    }
    const char *amino_acid = "GLY,ALA,VAL,PRO,SER,THR,LEU,ILE,CYS,ASP,GLU,ASN,GLN,ARG,LYS,MET,MSE,HIS,PHE,TYR,TRP,HCS,ALO,PDD";
    int proteinSelHnd = molHnd->NewSelection();
    SelectAminoNotHet(molHnd, proteinSelHnd,mmdb::STYPE_ATOM,0,"*",mmdb::ANY_RES,"*",mmdb::ANY_RES,"*",amino_acid,"*","*","*",mmdb::SKEY_NEW);
    int nProteinAtoms;
    mmdb::Atom** ProteinAtoms=0;
    molHnd->GetSelIndex(proteinSelHnd,ProteinAtoms,nProteinAtoms);
    //std::cout << "first_nmr_model " << first_nmr_model << std::endl;
    //std::cout << "Selected " << nProteinAtoms << " atoms" << std::endl;

    bool drawProteinInteractions = false;
    bool drawCovalentProteinInteractions = false;
    bool labelProteinInteractions = false;
    double interaction_cylinder_radius = 0.1;
    int interaction_line_width = 1;
    int interaction_style = DASHCYLINDER;

    double cylinders_accu = 20;
    int quality = 1;
    if(quality==0){
        cylinders_accu = 20;
    } else if(quality==1){
        cylinders_accu = 40;
    } else if(quality==2){
        cylinders_accu = 60;
    }

    double interaction_colour[4] = {0.0,0.0,0.0,1.0};
    float interaction_dash_length = 0.36;
    float sugar_block_thickness = 0.1;
    float sugar_block_scale = 1.0;

    /*
       if(params.GetString("glycoblock_interaction_colour")!=std::string("")&&params.GetString("glycoblock_interaction_colour")!=std::string("default")){
       std::vector<double> stick_col_v = RGBReps::GetColour(params.GetString("glycoblock_interaction_colour"));
       interaction_colour[0] = stick_col_v[0];
       interaction_colour[1] = stick_col_v[1];
       interaction_colour[2] = stick_col_v[2];
       interaction_colour[3] = stick_col_v[3];
       }
     */
    sugar_block_thickness = 0.4;//params.GetFloat("glycoblock_thickness");
    sugar_block_scale = 1.4;//params.GetFloat("glycoblock_scale");
    float stick_thickness = sugar_block_thickness * 0.5;
    float ball_thickness = sugar_block_thickness * 0.9;
    interaction_cylinder_radius = 0.1;//params.GetFloat("glycoblock_interaction_cylinder_radius");
    interaction_line_width = 2;//params.GetInt("glycoblock_interaction_line_width");
    std::string interaction_style_pref = "Dashed cylinder";//params.GetString("glycoblock_interaction_style");
    if(interaction_style_pref=="Dashed line"){
        interaction_style = DASHLINE;
    } else {
        interaction_style = DASHCYLINDER;
    }
    interaction_dash_length = 0.36;//params.GetFloat("glycoblock_interaction_dash_length");
    drawProteinInteractions = 1;//params.GetInt("glycoblock_draw_protein_interactions");
    drawCovalentProteinInteractions = 1;//params.GetInt("glycoblock_draw_cov_protein_interactions");
    labelProteinInteractions = 0;//params.GetInt("glycoblock_label_protein_interactions");


    //FIXME - Not cylinders in general!
    // ADD TO MESH SphereCollection *spheres = new SphereCollection();
    // ADD TO MESH CylinderCollection *cyls = new CylinderCollection();
    // ADD TO MESH TriangleCollection *tris = new TriangleCollection();
    // ADD TO MESH DashCylinderCollection *dash_cylinders = new DashCylinderCollection();
    // ADD TO MESH DashLinesCollection *dash_lines_collection = new DashLinesCollection();
    char ResidueID1[30];
    char ResidueID2[30];
    int C1sel = molHnd->NewSelection();
    int ND2sel = molHnd->NewSelection();
    // FFC     C1A,...,C5A,O5A;C1B,...,C5B,O5B; (6,6-membered)
    // RIB     C1',...,C4',O4' (5-membered)
    // F6P     C2,...,C5,O5 (5-membered)
    // SUC     C1,...,C5,O5;C1',...,C4',O4' (6,5-membered)
    // LAT,LBT C1,...,C5,O5;C1',...,C5',O5' (6,6-membered)
    // GLO     O1,C1 ... C5(O5),C6,O6 (linear!)
    // DMU     C1,...,C5,O5;C10,C5,C7,C8,C9,01 (6,6-membered)
    // LMT     C1',...,C5',O5';C1B,...,C5B,O5B; (6,6-membered)
    // TRE     C1P,...,C5P,O5P;C1B,...,C5B,O5B; (6,6-membered)

    molHnd->Select(C1sel,STYPE_ATOM,0,"*",ANY_RES,"*",ANY_RES,"*","*","C1","C","*",SKEY_NEW);
    molHnd->Select(C1sel,STYPE_ATOM,0,"*",ANY_RES,"*",ANY_RES,"*","*","C2","C","*",SKEY_OR);
    molHnd->Select(C1sel,STYPE_ATOM,0,"*",ANY_RES,"*",ANY_RES,"*","*","C1A","C","*",SKEY_OR);
    molHnd->Select(C1sel,STYPE_ATOM,0,"*",ANY_RES,"*",ANY_RES,"*","*","C1B","C","*",SKEY_OR);
    molHnd->Select(C1sel,STYPE_ATOM,0,"*",ANY_RES,"*",ANY_RES,"*","*","C1P","C","*",SKEY_OR);
    molHnd->Select(C1sel,STYPE_ATOM,0,"*",ANY_RES,"*",ANY_RES,"*","*","C1'","C","*",SKEY_OR);

    molHnd->Select(ND2sel,STYPE_ATOM,0,"*",ANY_RES,"*",ANY_RES,"*","*","ND2","N","*",SKEY_OR);

    mmdb::Atom** nd2Atoms;
    int nNd2Atoms;
    molHnd->GetSelIndex(ND2sel,nd2Atoms,nNd2Atoms);

    mmdb::Atom** c1Atoms;
    int nC1Atoms;
    molHnd->GetSelIndex(C1sel,c1Atoms,nC1Atoms);

    std::cout << "Selected " << nNd2Atoms << " ND2 atoms" << std::endl;
    std::cout << "Selected " << nC1Atoms << " C1 atoms" << std::endl;

    int udd_C1X = molHnd->GetUDDHandle ( UDR_RESIDUE,"GLYCO_BLOCK_C1X" );
    if (udd_C1X<=0) udd_C1X = molHnd->RegisterUDReal(UDR_RESIDUE,"GLYCO_BLOCK_C1X");

    int udd_C1Y = molHnd->GetUDDHandle ( UDR_RESIDUE,"GLYCO_BLOCK_C1Y" );
    if (udd_C1Y<=0) udd_C1Y = molHnd->RegisterUDReal(UDR_RESIDUE,"GLYCO_BLOCK_C1Y");

    int udd_C1Z = molHnd->GetUDDHandle ( UDR_RESIDUE,"GLYCO_BLOCK_C1Z" );
    if (udd_C1Z<=0) udd_C1Z = molHnd->RegisterUDReal(UDR_RESIDUE,"GLYCO_BLOCK_C1Z");

    int udd_C3X = molHnd->GetUDDHandle ( UDR_RESIDUE,"GLYCO_BLOCK_C3X" );
    if (udd_C3X<=0) udd_C3X = molHnd->RegisterUDReal(UDR_RESIDUE,"GLYCO_BLOCK_C3X");

    int udd_C3Y = molHnd->GetUDDHandle ( UDR_RESIDUE,"GLYCO_BLOCK_C3Y" );
    if (udd_C3Y<=0) udd_C3Y = molHnd->RegisterUDReal(UDR_RESIDUE,"GLYCO_BLOCK_C3Y");

    int udd_C3Z = molHnd->GetUDDHandle ( UDR_RESIDUE,"GLYCO_BLOCK_C3Z" );
    if (udd_C3Z<=0) udd_C3Z = molHnd->RegisterUDReal(UDR_RESIDUE,"GLYCO_BLOCK_C3Z");

    int udd_C4X = molHnd->GetUDDHandle ( UDR_RESIDUE,"GLYCO_BLOCK_C4X" );
    if (udd_C4X<=0) udd_C4X = molHnd->RegisterUDReal(UDR_RESIDUE,"GLYCO_BLOCK_C4X");

    int udd_C4Y = molHnd->GetUDDHandle ( UDR_RESIDUE,"GLYCO_BLOCK_C4Y" );
    if (udd_C4Y<=0) udd_C4Y = molHnd->RegisterUDReal(UDR_RESIDUE,"GLYCO_BLOCK_C4Y");

    int udd_C4Z = molHnd->GetUDDHandle ( UDR_RESIDUE,"GLYCO_BLOCK_C4Z" );
    if (udd_C4Z<=0) udd_C4Z = molHnd->RegisterUDReal(UDR_RESIDUE,"GLYCO_BLOCK_C4Z");

    int udd_C5X = molHnd->GetUDDHandle ( UDR_RESIDUE,"GLYCO_BLOCK_C5X" );
    if (udd_C5X<=0) udd_C5X = molHnd->RegisterUDReal(UDR_RESIDUE,"GLYCO_BLOCK_C5X");

    int udd_C5Y = molHnd->GetUDDHandle ( UDR_RESIDUE,"GLYCO_BLOCK_C5Y" );
    if (udd_C5Y<=0) udd_C5Y = molHnd->RegisterUDReal(UDR_RESIDUE,"GLYCO_BLOCK_C5Y");

    int udd_C5Z = molHnd->GetUDDHandle ( UDR_RESIDUE,"GLYCO_BLOCK_C5Z" );
    if (udd_C5Z<=0) udd_C5Z = molHnd->RegisterUDReal(UDR_RESIDUE,"GLYCO_BLOCK_C5Z");

    int udd_C2X = molHnd->GetUDDHandle ( UDR_RESIDUE,"GLYCO_BLOCK_C2X" );
    if (udd_C2X<=0) udd_C2X = molHnd->RegisterUDReal(UDR_RESIDUE,"GLYCO_BLOCK_C2X");

    int udd_C2Y = molHnd->GetUDDHandle ( UDR_RESIDUE,"GLYCO_BLOCK_C2Y" );
    if (udd_C2Y<=0) udd_C2Y = molHnd->RegisterUDReal(UDR_RESIDUE,"GLYCO_BLOCK_C2Y");

    int udd_C2Z = molHnd->GetUDDHandle ( UDR_RESIDUE,"GLYCO_BLOCK_C2Z" );
    if (udd_C2Z<=0) udd_C2Z = molHnd->RegisterUDReal(UDR_RESIDUE,"GLYCO_BLOCK_C2Z");

    /*
    //FIXME - Need geom
    std::vector<coot::h_bond> protein_sugar_hbonds;
    std::vector<coot::h_bond> sugar_sugar_hbonds;
    coot::h_bonds hb;
    protein_sugar_hbonds = hb.get_mcdonald_and_thornton(selHnd, proteinSelHnd, molHnd, geom, 3.8);
    sugar_sugar_hbonds = hb.get_mcdonald_and_thornton(selHnd, selHnd, molHnd, geom, 3.8);
    */

    //std::cout << "Start drawing loop" << std::endl;
    std::map<mmdb::Residue*, std::vector<glyco_ring_slots_t> > ringSlots;
    for(int ii=0;ii<nSelResidues;ii++){
        mmdb::Residue* res = selResidues[ii];
        if(res&&isSugar(res->name)){
            DrawSugarBlock(res,selHnd, molHnd, two_colour,sugar_block_thickness, sugar_block_scale, glyco_shapes, &ringSlots[res]);
        }
    }

    // A grey cylinder from c1 to c1+b, with a ball at each end.
    auto add_linkage = [&](const Cartesian &c1, Cartesian b){
        double length = b.length();
        glm::vec3 bond_pos(c1.get_x()+0.5*b.get_x(),c1.get_y()+0.5*b.get_y(),c1.get_z()+0.5*b.get_z());
        glm::vec3 s1_pos(c1.get_x(),c1.get_y(),c1.get_z());
        glm::vec3 s2_pos(c1.get_x()+b.get_x(),c1.get_y()+b.get_y(),c1.get_z()+b.get_z());
        b.normalize();
        glm::mat4 R = get_orientation_matrix(b,Cartesian(0.0,0.0,1.0));
        glm::vec4 bond_col(0.5,0.5,0.5,1);
        glm::vec3 bond_size(stick_thickness, stick_thickness,length*.5);
        coot::instancing_data_type_B_t bond_cyclinder(bond_pos, bond_col, bond_size, R);
        glyco_shapes.circle_geom.instancing_data_B.push_back(bond_cyclinder);

        glm::vec3 sphere_size(ball_thickness, ball_thickness,sugar_block_thickness);
        coot::instancing_data_type_A_t bond_s1(s1_pos, bond_col, sphere_size);
        glyco_shapes.sphere_geom.instancing_data_A.push_back(bond_s1);
        coot::instancing_data_type_A_t bond_s2(s2_pos, bond_col, sphere_size);
        glyco_shapes.sphere_geom.instancing_data_A.push_back(bond_s2);
    };

    // Shortest vector from from.p[0] (anomeric carbon) to one of to.p[first..4].
    auto closest_slot = [](const glyco_ring_slots_t &from, const glyco_ring_slots_t &to, int first, Cartesian &best_b){
        double min_length = 1e6;
        for(int k=first;k<5;k++){
            Cartesian b = to.p[k]-from.p[0];
            if(b.length()<min_length){
                min_length = b.length();
                best_b = b;
            }
        }
        return min_length;
    };

    // Links between the rings of one residue (LAT, LBT, SUC, TRE, LMT, DMU, FFC, ...). Either ring may
    // carry the anomeric carbon, and it may be bonded to the other ring's anomeric carbon (TRE 1-1,
    // SUC 1-2), so all slots are tried in both directions. Rings with the same ring_index (the same
    // ring found again under an altloc) are not linked.
    for(int ii=0;ii<nSelResidues;ii++){
        mmdb::Residue* res = selResidues[ii];
        if(!(res&&isSugar(res->name))) continue;
        const std::vector<glyco_ring_slots_t> &rings = ringSlots[res];
        for(unsigned ia=0;ia<rings.size();ia++){
            for(unsigned ib=0;ib<rings.size();ib++){
                if(rings[ia].ring_index>=rings[ib].ring_index) continue;
                Cartesian b_ab, b_ba;
                double d_ab = closest_slot(rings[ia],rings[ib],0,b_ab);
                double d_ba = closest_slot(rings[ib],rings[ia],0,b_ba);
                if(d_ab<=d_ba){
                    if(d_ab<4.0) add_linkage(rings[ia].p[0],b_ab);
                } else {
                    if(d_ba<4.0) add_linkage(rings[ib].p[0],b_ba);
                }
            }
        }
    }

    // Links between residues: the anomeric carbon of residue ii to the nearest C2..C5 slot of an
    // earlier residue jj (as before), now over every drawn ring of each, so that e.g. a sugar on
    // the Gal ring of lactose is measured against that ring and not the residue's last-drawn ring.
    for(int ii=0;ii<nSelResidues;ii++){
        mmdb::Residue* res = selResidues[ii];
        if(!(res&&isSugar(res->name))) continue;
        for(int jj=0;jj<ii;jj++){
            mmdb::Residue* res2 = selResidues[jj];
            if(!(res2&&isSugar(res2->name))) continue;
            double min_length = 1e6;
            Cartesian final_b, final_c1;
            for(const auto &ra : ringSlots[res]){
                for(const auto &rb : ringSlots[res2]){
                    Cartesian b;
                    double d = closest_slot(ra,rb,1,b);
                    if(d<min_length){
                        min_length = d;
                        final_b = b;
                        final_c1 = ra.p[0];
                    }
                }
            }
            if(min_length<4.0) add_linkage(final_c1,final_b);
        }
    }

    mesh.add(glyco_shapes.square_geom);
    mesh.add(glyco_shapes.circle_geom);
    mesh.add(glyco_shapes.triangle_geom);
    mesh.add(glyco_shapes.pentagram_geom);
    mesh.add(glyco_shapes.bi_square_1_geom);
    mesh.add(glyco_shapes.bi_square_2_geom);
    mesh.add(glyco_shapes.diamond_geom);
    mesh.add(glyco_shapes.diamond_half_1_geom);
    mesh.add(glyco_shapes.diamond_half_2_geom);
    mesh.add(glyco_shapes.triangle_half_1_geom);
    mesh.add(glyco_shapes.triangle_half_2_geom);
    mesh.add(glyco_shapes.pentagon_geom);
    mesh.add(glyco_shapes.flat_hexagon_geom);
    mesh.add(glyco_shapes.flat_rectangle_geom);
    mesh.add(glyco_shapes.flat_diamond_geom);
    for(const auto &kv : glyco_shapes.labelled_geoms) mesh.add(kv.second);
    mesh.add(glyco_shapes.sphere_geom);

    molHnd->DeleteSelection(C1sel);
    molHnd->DeleteSelection(ND2sel);
    molHnd->DeleteSelection(selHnd);
    molHnd->DeleteSelection(proteinSelHnd);

    return mesh;

}
