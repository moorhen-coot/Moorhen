/*
   glycoblocks_aliases.h: modified and derivative monosaccharides that glycoblocks.cc draws with the
   SNFG symbol of their base monosaccharide (SNFG: "Modification of any base monosaccharide by
   chemical substituent is described using a number indicating the linkage position and text
   indicating the substituent-type" - the text is not drawn here, only the base symbol).

   Generated on 3 Dec 2026 from the wwPDB Chemical Component Dictionary (every component of type
   *saccharide*, read from files.rcsb.org/ligands/view/<code>.cif). A component is listed when it has
   exactly one sugar ring (one ring O, the rest C) and either the CCD gives its SNFG symbol, or its
   systematic name parses unambiguously to a base that glycoblocks.cc draws: stem (gluco, galacto,
   ...), which positions are deoxy rather than substituted, an amino/acetamido group at C2, uronic
   acid, etc. Not listed: rings with non-standard anomeric atom names, alditols, glycals, lactones,
   higher sugars other than Kdo/LDmanHep/DDmanHep/sialic acids, and anything ambiguous.

   Each entry: { component, base component (one glycoblocks.cc draws), ring atoms with the anomeric
   carbon first and the ring oxygen last (from the CCD bond table) }. The comment is the CCD name.
   Components that glycoblocks.cc handles by name are not repeated here.
 */

#ifndef GLYCOBLOCKS_ALIASES_H
#define GLYCOBLOCKS_ALIASES_H

#include <string>
#include <vector>

struct glyco_alias_t {
    const char *code;
    const char *base;
    std::vector<std::string> ring;
};

static const std::vector<glyco_alias_t> glycoAliases = {
    // 289
    {"GMZ","289",{"C1","C2","C3","C4","C5","O5"}}, // 1,7-di-O-phosphono-D-glycero-beta-D-manno-heptopyranose
    {"GPH","289",{"C1","C2","C3","C4","C5","O5"}}, // 4-O-phosphono-D-glycero-beta-D-manno-heptopyranose
    {"M7B","289",{"C1","C2","C3","C4","C5","O5"}}, // 7-O-phosphono-D-glycero-beta-D-manno-heptopyranose
    {"M7P","289",{"C1","C2","C3","C4","C5","O5"}}, // 7-O-phosphono-D-glycero-alpha-D-manno-heptopyranose
    // AHR
    {"27C","AHR",{"C1","C2","C3","C4","O4"}}, // 5-O-[(S)-butoxy(hydroxy)phosphoryl]-2-deoxy-2-fluoro-alpha-D-arabinofuranose
    {"48Z","AHR",{"C1","C2","C3","C4","O4"}}, // 2-deoxy-2-fluoro-5-O-thiophosphono-alpha-D-arabinofuranose
    {"ABF","AHR",{"C1","C2","C3","C4","O4"}}, // 5-O-phosphono-beta-D-arabinofuranose
    {"AFO","AHR",{"C1","C2","C3","C4","O4"}}, // octyl alpha-D-arabinofuranoside
    {"AXR","AHR",{"C1","C2","C3","C4","O4"}}, // methyl alpha-D-arabinofuranoside
    {"BXX","AHR",{"C1","C2","C3","C4","O4"}}, // beta-D-arabinofuranose
    {"BXY","AHR",{"C1","C2","C3","C4","O4"}}, // alpha-D-arabinofuranose
    {"KHP","AHR",{"C1","C2","C3","C4","O4"}}, // 4-nitrophenyl alpha-L-arabinofuranoside
    {"RF5","AHR",{"C1","C2","C3","C4","O4"}}, // 2-deoxy-2-fluoro-5-O-phosphono-alpha-D-arabinofuranose
    {"V3M","AHR",{"C1","C2","C3","C4","O4"}}, // 2-deoxy-2-fluoro-alpha-D-arabinofuranose
    // ALL
    {"A6P","ALL",{"C1","C2","C3","C4","C5","O5"}}, // 6-O-phosphono-alpha-D-allopyranose
    {"AFD","ALL",{"C1","C2","C3","C4","C5","O5"}}, // alpha-D-allopyranose
    {"TUJ","ALL",{"C1","C2","C3","C4","C5","O5"}}, // 1,2,3,4-tetra-O-sulfo-alpha-D-allopyranose
    {"WOO","ALL",{"C1","C2","C3","C4","C5","O5"}}, // beta-L-allopyranose
    {"Z2D","ALL",{"C1","C2","C3","C4","C5","O5"}}, // alpha-L-allopyranose
    // AMU
    {"491","AMU",{"C1","C2","C3","C4","C5","O5"}}, // 2-acetamido-3-O-[(1R)-1-carboxyethyl]-2-deoxy-1-O-phosphono-alpha-D-glucopyranose
    {"AMV","AMU",{"C1","C2","C3","C4","C5","O5"}}, // methyl 2-acetamido-3-O-[(1R)-1-carboxyethyl]-2-deoxy-beta-D-glucopyranoside
    {"NM6","AMU",{"C1","C2","C3","C4","C5","O5"}}, // 2-acetamido-3-O-[(2R)-1-amino-1-oxopropan-2-yl]-2-deoxy-beta-D-glucopyranose
    {"NM9","AMU",{"C1","C2","C3","C4","C5","O5"}}, // methyl 2-acetamido-3-O-[(2R)-1-amino-1-oxopropan-2-yl]-2-deoxy-beta-D-glucopyranoside
    // ARA
    {"64K","ARA",{"C1","C2","C3","C4","C5","O5"}}, // alpha-D-arabinopyranose
    {"ARW","ARA",{"C1","C2","C3","C4","C5","O5"}}, // methyl beta-D-arabinopyranoside
    {"GE3","ARA",{"C1","C2","C3","C4","C5","O5"}}, // 3-deoxy-4-C-methyl-3-(methylamino)-beta-L-arabinopyranose
    {"LAH","ARA",{"C1","C2","C3","C4","C5","O5"}}, // 2-O-[(R)-hydroxy(propan-2-yloxy)phosphoryl]-alpha-L-arabinopyranose
    {"LAO","ARA",{"C1","C2","C3","C4","C5","O5"}}, // 2-O-phosphono-alpha-L-arabinopyranose
    {"SEJ","ARA",{"C1","C2","C3","C4","C5","O5"}}, // beta-D-arabinopyranose
    {"VDF","ARA",{"C1","C2","C3","C4","C5","O5"}}, // 2-O-phosphono-beta-L-arabinopyranose
    // BDF
    {"F1P","BDF",{"C2","C3","C4","C5","C6","O6"}}, // 1-O-phosphono-beta-D-fructopyranose
    {"FSA","BDF",{"C2","C3","C4","C5","C6","O6"}}, // 1-S-(carboxymethyl)-1-thio-beta-D-fructopyranose
    // BDP
    {"A1H10","BDP",{"C1","C2","C3","C4","C5","O5"}}, // 2-O-sulfo-beta-D-glucopyranuronic acid
    {"A1JUC","BDP",{"C1","C2","C3","C4","C5","O5"}}, // 1-O-pentylamine-beta-D-glucopyranuronic acid
    {"C3G","BDP",{"C1","C2","C3","C4","C5","O5"}}, // 4-nitrophenyl beta-D-glucopyranosiduronic acid
    {"FYJ","BDP",{"C1","C2","C3","C4","C5","O5"}}, // phenyl 1-thio-beta-D-glucopyranosiduronic acid
    {"GU1","BDP",{"C1","C2","C3","C4","C5","O5"}}, // 2,3-di-O-methyl-beta-D-glucopyranuronic acid
    {"GUF","BDP",{"C1","C2","C3","C4","C5","O5"}}, // 2-deoxy-2-fluoro-beta-D-glucopyranuronic acid
    {"GUZ","BDP",{"C1","C2","C3","C4","C5","O5"}}, // 2-deoxy-2-fluoro-alpha-D-glucopyranuronic acid
    {"M55","BDP",{"C1","C2","C3","C4","C5","O5"}}, // benzyl alpha-D-glucopyranuronate
    {"MCU","BDP",{"C1","C2","C3","C4","C5","O5"}}, // methyl 4-O-methyl-beta-D-glucopyranuronate
    // BM3
    {"6LA","BM3",{"C1","C2","C3","C4","C5","O5"}}, // methyl 2-(acetylamino)-4,6-O-[(1S)-1-carboxyethylidene]-2-deoxy-beta-D-mannopyranoside
    {"BM7","BM3",{"C1","C2","C3","C4","C5","O5"}}, // 2-acetamido-2-deoxy-beta-D-mannopyranose
    {"BMX","BM3",{"C1","C2","C3","C4","C5","O5"}}, // 2-acetamido-2-deoxy-6-O-phosphono-alpha-D-mannopyranose
    // DDA
    {"1AR","DDA",{"C1","C2","C3","C4","C5","O5"}}, // 4-O-ACETYL-2,6-DIDEOXY-3-C-METHYL-ALPHA-L-ARABINO-HEXOPYRANOSE
    {"DRI","DDA",{"C1","C2","C3","C4","C5","O5"}}, // 2,6-dideoxy-4-O-methyl-beta-D-glucopyranose
    {"ERI","DDA",{"C1","C2","C3","C4","C5","O5"}}, // 3-C-methyl-4-O-acetyl-alpha-L-Olivopyranose
    {"Z6G","DDA",{"C1","C2","C3","C4","C5","O3"}}, // 3-ammonio-2,3,6-trideoxy-alpha-L-arabino-hexopyranose
    // FRU
    {"9OK","FRU",{"C2","C3","C4","C5","O5"}}, // 2-(3,4-dihydroxyphenyl)ethyl beta-D-fructofuranoside
    {"9WZ","FRU",{"C2","C3","C4","C5","O5"}}, // 2-hydroxy-4-(2-hydroxyethyl)phenyl beta-D-fructofuranoside
    {"AFP","FRU",{"C2","C3","C4","C5","O5"}}, // 1,6-di-O-phosphono-alpha-D-fructofuranose
    {"DFR","FRU",{"C2","C3","C4","C5","O5"}}, // 3-deoxy-3-methyl-beta-D-fructofuranose
    {"F1X","FRU",{"C2","C3","C4","C5","O5"}}, // 1-O-phosphono-beta-D-fructofuranose
    {"F6P","FRU",{"C2","C3","C4","C5","O5"}}, // 6-O-phosphono-beta-D-fructofuranose
    {"FBP","FRU",{"C2","C3","C4","C5","O5"}}, // 1,6-di-O-phosphono-beta-D-fructofuranose
    {"FDP","FRU",{"C2","C3","C4","C5","O5"}}, // 2,6-di-O-phosphono-beta-D-fructofuranose
    {"LRH","FRU",{"C2","C3","C4","C5","O5"}}, // 6-deoxy-beta-L-fructofuranose
    {"P6P","FRU",{"C2","C3","C4","C5","O5"}}, // 6-O-phosphono-alpha-D-fructofuranose
    {"RRY","FRU",{"C2","C3","C4","C5","O5"}}, // 1,6-dichloro-1,6-dideoxy-beta-D-fructofuranose
    {"TRV","FRU",{"C2","C3","C4","C5","O5"}}, // 6-O-octanoyl-beta-D-fructofuranose
    {"TT7","FRU",{"C2","C3","C4","C5","O5"}}, // 4-O-phosphono-beta-D-fructofuranose
    {"YYJ","FRU",{"C2","C3","C4","C5","O5"}}, // 1,3,4,6-tetra-O-sulfo-beta-D-fructofuranose
    // FUC
    {"1CF","FUC",{"C1","C2","C3","C4","C5","O5"}}, // 2-hydroxyethyl 6-deoxy-beta-L-galactopyranoside
    {"6YR","FUC",{"C1","C2","C3","C4","C5","O5"}}, // methyl 1-seleno-2-O-methyl-beta-L-fucopyranoside
    {"8PK","FUC",{"C1","C2","C3","C4","C5","O5"}}, // 4-O-[(1R)-1-hydroxyethyl]-2-O-methyl-alpha-L-fucopyranose
    {"98U","FUC",{"C1","C2","C3","C4","C5","O5"}}, // 3-O-acetyl-6-deoxy-alpha-L-galactopyranose
    {"A1IH4","FUC",{"C1","C2","C3","C4","C5","O5"}}, // beta-L-fucopyranosyl-1H-indole-6-carboxamide
    {"A1JAQ","FUC",{"C1","C2","C3","C4","C5","O5"}}, // 1-amino-1,6-dideoxy-beta-L-galacto-hexopyranose
    {"DLF","FUC",{"C1","C2","C3","C4","C5","O5"}}, // 2-deoxy-alpha-L-fucopyranose
    {"ED6","FUC",{"C1","C2","C3","C4","C5","O5"}}, // 6-deoxy-1-O-phosphono-beta-L-galactopyranose
    {"FSW","FUC",{"C1","C2","C3","C4","C5","O5"}}, // methyl 6-deoxy-2-Se-methyl-2-seleno-alpha-L-galactopyranoside
    {"FUF","FUC",{"C1","C2","C3","C4","C5","O5"}}, // 2-deoxy-2-fluoro-beta-L-fucopyranose
    {"FUY","FUC",{"C1","C2","C3","C4","C5","O5"}}, // beta-L-fucosyl-azide
    {"GYE","FUC",{"C1","C2","C3","C4","O4"}}, // beta-D-fucofuranose
    {"JFZ","FUC",{"C1","C2","C3","C4","C5","O5"}}, // 4-nitrophenyl 6-deoxy-alpha-L-galactopyranoside
    {"KBA","FUC",{"C1","C2","C3","C4","C5","O5"}}, // 2-(1H-1,2,3-triazol-1-yl)ethyl 6-deoxy-alpha-L-galactopyranoside
    {"KG1","FUC",{"C1","C2","C3","C4","C5","O5"}}, // propadienyl 6-deoxy-alpha-L-galactopyranoside
    {"LZ0","FUC",{"C1","C2","C3","C4","C5","O5"}}, // [1-(2-oxoethyl)-1H-1,2,3-triazol-5-yl]methyl 6-deoxy-alpha-L-galactopyranoside
    {"MFB","FUC",{"C1","C2","C3","C4","C5","O5"}}, // methyl beta-L-fucopyranoside
    {"MFU","FUC",{"C1","C2","C3","C4","C5","O5"}}, // methyl alpha-L-fucopyranoside
    {"MXY","FUC",{"C1","C2","C3","C4","C5","O5"}}, // 2-O-methyl-beta-L-fucopyranose
    {"MXZ","FUC",{"C1","C2","C3","C4","C5","O5"}}, // 2-O-methyl-alpha-L-fucopyranose
    {"NPF","FUC",{"C1","C2","C3","C4","C5","O5"}}, // 2-nitrophenyl beta-D-fucopyranoside
    {"SFU","FUC",{"C1","C2","C3","C4","C5","O5"}}, // methyl 1-seleno-alpha-L-fucopyranoside
    {"TFU","FUC",{"C1","C2","C3","C4","C5","O5"}}, // methyl 1-seleno-beta-L-fucopyranoside
    {"X2Y","FUC",{"C1","C2","C3","C4","C5","O5"}}, // 2,4-di-O-sulfo-alpha-L-fucopyranose
    {"X34","FUC",{"C1","C2","C3","C4","C5","O5"}}, // 4-O-sulfo-alpha-L-fucopyranose
    {"X6Y","FUC",{"C1","C2","C3","C4","C5","O5"}}, // 2-O-sulfo-alpha-L-fucopyranose
    // G6D
    {"4JA","G6D",{"C1","C2","C3","C4","C5","O5"}}, // (2S)-3-[(6-deoxy-beta-D-glucopyranosyl)oxy]-2-hydroxypropyl dihydrogen phosphate
    {"AGL","G6D",{"C1","C2","C3","C4","C5","O5"}}, // 4-amino-4,6-dideoxy-alpha-D-glucopyranose
    {"DAG","G6D",{"C1","C2","C3","C4","C5","O5"}}, // 4-amino-4,6-dideoxy-beta-D-glucopyranose
    {"RVG","G6D",{"C1","C2","C3","C4","C5","O5"}}, // 6-deoxy-2,3-di-O-methyl-beta-D-glucopyranose
    {"RY7","G6D",{"C1","C2","C3","C4","C5","O5"}}, // 4,6-dideoxy-4-{[(1S,2S,3S,4R,5R)-2,3,4-trihydroxy-5-(hydroxymethyl)cyclohexyl]amino}-alpha
    // GAL
    {"145","GAL",{"C1","C2","C3","C4","C5","O5"}}, // 2-nitrophenyl beta-D-galactopyranoside
    {"147","GAL",{"C1","C2","C3","C4","C5","O5"}}, // 4-nitrophenyl beta-D-galactopyranoside
    {"2DG","GAL",{"C1","C2","C3","C4","C5","O5"}}, // 2-deoxy-alpha-D-galactopyranose
    {"2FG","GAL",{"C1","C2","C3","C4","C5","O5"}}, // 2-deoxy-2-fluoro-beta-D-galactopyranose
    {"2GS","GAL",{"C1","C2","C3","C4","C5","O5"}}, // 2-O-methyl-alpha-D-galactopyranose
    {"2H5","GAL",{"C1","C2","C3","C4","C5","O5"}}, // 3-deoxy-3-fluoro-beta-D-galactopyranose
    {"3S6","GAL",{"C1","C2","C3","C4","O4"}}, // prop-2-en-1-yl beta-D-galactofuranoside
    {"56N","GAL",{"C1","C2","C3","C4","C5","O5"}}, // phenyl beta-D-galactopyranoside
    {"9PG","GAL",{"C1","C2","C3","C4","C5","O5"}}, // 4-nitrophenyl alpha-D-galactopyranoside
    {"9QG","GAL",{"C1","C2","C3","C4","C5","O5"}}, // methyl 3-O-[(1R)-1-carboxyethyl]-beta-D-galactopyranoside
    {"A1APB","GAL",{"C1","C2","C3","C4","C5","O5"}}, // 2-O-sulfo-beta-D-galactopyranose
    {"A1APC","GAL",{"C1","C2","C3","C4","C5","O5"}}, // 6-O-sulfo-alpha-D-galactopyranose
    {"A1APD","GAL",{"C1","C2","C3","C4","C5","O5"}}, // 2,6-di-O-sulfo-alpha-D-galactopyranose
    {"A1E3E","GAL",{"C1","C2","C3","C4","O4"}}, // alpha-D-galactofuranose
    {"A1I0J","GAL",{"C1","C2","C3","C4","C5","O5"}}, // (2R)-2-(alpha-D-galactopyranosyloxy)-3-dihydroxypropyl phosphate
    {"A1J0A","GAL",{"C1","C2","C3","C4","C5","O5"}}, // Methyl 3-O-toluensulfonyl-beta-D-galactopyranoside
    {"A1J0B","GAL",{"C1","C2","C3","C4","C5","O5"}}, // p-Methoxyphenyl 3-O-benzoyl-beta-D-galactopyranoside
    {"A1J0D","GAL",{"C1","C2","C3","C4","C5","O5"}}, // p-Methoxyphenyl 3-O-p-toluensulfonyl-beta-D- galactopyranoside
    {"A1J0X","GAL",{"C1","C2","C3","C4","C5","O5"}}, // 2-hydroxybenzoic acid beta-D-galactoside
    {"A1J87","GAL",{"C1","C2","C3","C4","C5","O5"}}, // 3-(5-hydroxybenzoic acid)-beta-D-galactopyranoside
    {"A1JN6","GAL",{"C1","C2","C3","C4","C5","O5"}}, // 6-O-acetyl-alpha-D-galactopyranose
    {"A1JZ9","GAL",{"C1","C2","C3","C4","C5","O5"}}, // p-Methoxyphenyl 3-O-benzyl-beta-D-galactopyranoside
    {"AGH","GAL",{"C1A","C2A","C3A","C4A","C5M","O6A"}}, // N-{(1S,2R,3S)-1-[(ALPHA-D-GALACTOPYRANOSYLOXY)METHYL]-2,3-DIHYDROXYHEPTADECYL}HEXACOSANAMI
    {"AIG","GAL",{"C1","C2","C3","C4","C5","O5"}}, // hexyl 3-amino-3-deoxy-beta-D-galactopyranoside
    {"AMG","GAL",{"C1","C2","C3","C4","C5","O5"}}, // methyl alpha-D-galactopyranoside
    {"AOG","GAL",{"C1","C2","C3","C4","C5","O5"}}, // octyl 3-amino-3-deoxy-beta-D-galactopyranoside
    {"BGP","GAL",{"C1","C2","C3","C4","C5","O5"}}, // 6-O-phosphono-beta-D-galactopyranose
    {"BHG","GAL",{"C1","C2","C3","C4","C5","O5"}}, // hexyl beta-D-galactopyranoside
    {"BQY","GAL",{"C1","C2","C3","C4","C5","O5"}}, // 2-methoxyphenyl beta-D-galactopyranoside
    {"BS7","GAL",{"C1","C2","C3","C4","C5","O5"}}, // 8-hydroxyquinoline beta-galactopyranoside
    {"DLG","GAL",{"C1","C2","C3","C4","C5","O5"}}, // hexyl 3-deoxy-beta-D-galactopyranoside
    {"EGA","GAL",{"C1","C2","C3","C4","C5","O5"}}, // ethyl beta-D-galactopyranoside
    {"EMZ","GAL",{"C1","C2","C3","C4","C5","O5"}}, // 6-O-methyl-beta-D-galactopyranose
    {"FNG","GAL",{"C1","C2","C3","C4","C5","O5"}}, // 5-aminocarbonyl-3-nitrophenyl alpha-D-galactopyranoside
    {"G0S","GAL",{"C1","C2","C3","C4","C5","O5"}}, // 3-(beta-D-galactopyranosylthio)propanoic acid
    {"G4S","GAL",{"C1","C2","C3","C4","C5","O5"}}, // 4-O-sulfo-beta-D-galactopyranose
    {"G6S","GAL",{"C1","C2","C3","C4","C5","O5"}}, // 6-O-sulfo-beta-D-galactopyranose
    {"GAA","GAL",{"C1","C2","C3","C4","C5","O5"}}, // 3-nitrophenyl alpha-D-galactopyranoside
    {"GAF","GAL",{"C1","C2","C3","C4","C5","O5"}}, // 2-deoxy-2-fluoro-alpha-D-galactopyranose
    {"GAT","GAL",{"C1","C2","C3","C4","C5","O5"}}, // 4-aminophenyl alpha-D-galactopyranoside
    {"GIV","GAL",{"C1","C2","C3","C4","C5","O5"}}, // beta-L-galactopyranose
    {"GL1","GAL",{"C1","C2","C3","C4","C5","O5"}}, // 1-O-phosphono-alpha-D-galactopyranose
    {"GS9","GAL",{"C1","C2","C3","C4","C5","O5"}}, // naphthalen-2-yl 1-thio-beta-D-galactopyranoside
    {"GXL","GAL",{"C1","C2","C3","C4","C5","O5"}}, // alpha-L-galactopyranose
    {"GZL","GAL",{"C1","C2","C3","C4","O4"}}, // beta-D-galactofuranose
    {"HLA","GAL",{"C1","C2","C3","C4","C5","O5"}}, // 4,6-O-[(1R)-1-carboxyethylidene]-D-galactopyranose
    {"HSH","GAL",{"C1","C2","C3","C4","C5","O5"}}, // octyl beta-D-galactopyranoside
    {"IPT","GAL",{"C1","C2","C3","C4","C5","O5"}}, // 1-methylethyl 1-thio-beta-D-galactopyranoside
    {"L6S","GAL",{"C1","C2","C3","C4","C5","O5"}}, // 6-O-sulfo-alpha-L-galactopyranose
    {"MBG","GAL",{"C1","C2","C3","C4","C5","O5"}}, // methyl beta-D-galactopyranoside
    {"OTN","GAL",{"C1","C2","C3","C4","C5","O5"}}, // 2-nitrophenyl 1-thio-beta-D-galactopyranoside
    {"PTQ","GAL",{"C1","C2","C3","C4","C5","O1"}}, // 2-phenylethyl 1-thio-beta-D-galactopyranoside
    {"RGG","GAL",{"C1","C2","C3","C4","C5","O5"}}, // (2R)-2,3-dihydroxypropyl beta-D-galactopyranoside
    {"RRJ","GAL",{"C1","C2","C3","C4","C5","O5"}}, // 4-chloro-4-deoxy-alpha-D-galactopyranose
    {"SG6","GAL",{"C1","C2","C3","C4","C5","O5"}}, // 4-O-acetyl-6-O-sulfamoyl-alpha-D-galactopyranose
    {"SGA","GAL",{"C1","C2","C3","C4","C5","O5"}}, // 3-O-sulfo-beta-D-galactopyranose
    {"TGA","GAL",{"C1","C2","C3","C4","C5","O5"}}, // 2-sulfanylethyl beta-D-galactopyranoside
    {"TVG","GAL",{"C1","C2","C3","C4","O4"}}, // propyl beta-D-galactofuranoside
    {"TVM","GAL",{"C1","C2","C3","C4","C5","O5"}}, // 3-O-[(3-methoxyphenyl)methyl]-beta-D-galactopyranose
    {"TVV","GAL",{"C1","C2","C3","C4","C5","O5"}}, // 3-O-prop-2-yn-1-yl-beta-D-galactopyranose
    {"WIA","GAL",{"C1","C2","C3","C4","C5","O5"}}, // methyl 6-thio-beta-D-galactopyranoside
    {"YIO","GAL",{"C1","C2","C3","C4","C5","O5"}}, // 1-thio-beta-D-galactopyranose
    {"Z3L","GAL",{"C1","C2","C3","C4","C5","O5"}}, // 2,3,4,6-tetra-O-acetyl-beta-D-galactopyranose
    // GCD
    {"0HX","GCD",{"C1","C2","C3","C4","C5","O5"}}, // pentan-3-yl 2-acetamido-2,4-dideoxy-alpha-L-threo-hex-4-enopyranosiduronic acid
    {"49V","GCD",{"C1","C2","C3","C4","C5","O5"}}, // 2-acetamido-2,4-dideoxy-alpha-L-erythro-hex-4-enopyranuronic acid
    {"AQA","GCD",{"C1","C2","C3","C4","C5","O5"}}, // 4-deoxy-beta-L-threo-hex-4-enopyranuronic acid
    {"IXD","GCD",{"C1","C2","C3","C4","C5","O5"}}, // 4-deoxy-2-O-sulfo-beta-D-erythro-hex-4-enopyranuronic acid
    {"MAW","GCD",{"C1","C2","C3","C4","C5","O5"}}, // 4-deoxy-alpha-L-erythro-hex-4-enopyranuronic acid
    {"UAP","GCD",{"C1","C2","C3","C4","C5","O5"}}, // 4-deoxy-2-O-sulfo-alpha-L-threo-hex-4-enopyranuronic acid
    // GCS
    {"14T","GCS",{"C1","C2","C3","C4","C5","O5"}}, // 3,4-difluorophenyl 2-deoxy-2-[(difluoroacetyl)amino]-beta-D-glucopyranoside
    {"3LJ","GCS",{"C1","C2","C3","C4","C5","O5"}}, // 2-amino-2-deoxy-6-O-sulfo-alpha-D-glucopyranose
    {"4R1","GCS",{"C1","C2","C3","C4","C5","O5"}}, // 2-amino-2-deoxy-6-O-phosphono-beta-D-glucopyranose
    {"4UZ","GCS",{"C1","C2","C3","C4","C5","O5"}}, // 2-{[(benzyloxy)carbonyl]amino}-2-deoxy-beta-D-glucopyranose
    {"4V5","GCS",{"C1","C2","C3","C4","C5","O5"}}, // 2-deoxy-2-{[3-(4-hydroxyphenyl)propanoyl]amino}-alpha-D-glucopyranose
    {"5KV","GCS",{"C1","C2","C3","C4","C5","O5"}}, // 2-deoxy-6-O-sulfo-2-(sulfoamino)-beta-D-glucopyranose
    {"9C1","GCS",{"C1","C2","C3","C4","C5","O5"}}, // 2-{[(2E)-4-chlorobut-2-enoyl]amino}-2-deoxy-beta-D-glucopyranose
    {"9CD","GCS",{"C1","C2","C3","C4","C5","O5"}}, // 2-{[(2E)-but-2-enoyl]amino}-2-deoxy-beta-D-glucopyranose
    {"BDG","GCS",{"C1","C2","C3","C4","C5","O5"}}, // 2,6-diamino-2,6-dideoxy-alpha-D-glucopyranose
    {"BG8","GCS",{"C1","C2","C3","C4","C5","O5"}}, // 2-(benzoylamino)-2-deoxy-beta-D-glucopyranose
    {"BGN","GCS",{"C1","C2","C3","C4","C5","O5"}}, // 2-(butanoylamino)-2-deoxy-beta-D-glucopyranose
    {"GNS","GCS",{"C1","C2","C3","C4","C5","O5"}}, // 2-deoxy-2-(sulfoamino)-alpha-D-glucopyranose
    {"GNX","GCS",{"C1","C2","C3","C4","C5","O5"}}, // 2-deoxy-3-O-sulfo-2-(sulfoamino)-alpha-D-glucopyranose
    {"GP1","GCS",{"C1","C2","C3","C4","C5","O5"}}, // 2-amino-2-deoxy-1-O-phosphono-alpha-D-glucopyranose
    {"LVZ","GCS",{"C1","C2","C3","C4","C5","O5"}}, // propan-2-yl 2-deoxy-6-O-sulfo-2-(sulfoamino)-alpha-D-glucopyranoside
    {"MA8","GCS",{"C1","C2","C3","C4","C5","O5"}}, // (1S,2R,3R,4S,5S,6R)-2,3,4,5,6-pentahydroxycyclohexyl 2-(L-cysteinylamino)-2-deoxy-alpha-D-
    {"MQG","GCS",{"C1","C2","C3","C4","C5","O5"}}, // 2-deoxy-2-{[(S)-hydroxy(methyl)phosphoryl]amino}-beta-D-glucopyranose
    {"MYG","GCS",{"C1","C2","C3","C4","C5","O5"}}, // (1R,2R,3R,4R,5R,6S)-2,3,4,5,6-pentahydroxycyclohexyl 2-amino-2-deoxy-alpha-D-glucopyranosi
    {"NNG","GCS",{"C1","C2","C3","C4","C5","O5"}}, // 2-deoxy-2-{[(S)-hydroxy(methyl)phosphoryl]amino}-6-O-phosphono-alpha-D-glucopyranose
    {"OTG","GCS",{"C1","C2","C3","C4","C5","O5"}}, // 2-deoxy-2-{[(2-methylphenyl)carbonyl]amino}-alpha-D-glucopyranose
    {"PNJ","GCS",{"C1","C2","C3","C4","C5","O5"}}, // 4-nitrophenyl 2-amino-2-deoxy-beta-D-glucopyranoside
    {"RWI","GCS",{"C1","C2","C3","C4","C5","O5"}}, // (2S)-2-({2-deoxy-2-[(hydroxycarbamoyl)amino]-alpha-D-glucopyranosyl}oxy)butanedioic acid
    {"S81","GCS",{"C1","C2","C3","C4","C5","O5"}}, // (1R,2R,3S,4R,6S)-4,6-diamino-2,3-dihydroxycyclohexyl 2,6-diamino-2,4,6-trideoxy-4-fluoro-a
    {"SN5","GCS",{"C1","C2","C3","C4","C5","O5"}}, // 2-deoxy-2-(ethanethioylamino)-beta-D-glucopyranose
    {"SUS","GCS",{"C1","C2","C3","C4","C5","O5"}}, // 2-deoxy-3,6-di-O-sulfo-2-(sulfoamino)-alpha-D-glucopyranose
    {"TMX","GCS",{"C1","C2","C3","C4","C5","O5"}}, // 2-deoxy-2-(trimethylammonio)-beta-D-glucopyranose
    {"TOC","GCS",{"C1","C2","C3","C4","C5","O5"}}, // 2,6-diammonio-2,3,6-trideoxy-alpha-D-glucopyranose
    {"VJ1","GCS",{"C1","C2","C3","C4","C5","O5"}}, // 2-deoxy-3-O-[(1R,3R)-1,3-dihydroxytetradecyl]-2-{[(3R)-3-hydroxytetradecanoyl]amino}-1-O-p
    {"VJ4","GCS",{"C1","C2","C3","C4","C5","O5"}}, // 2-deoxy-2-{[(1S,3R)-1-hydroxy-3-(pentanoyloxy)undecyl]amino}-4-O-phosphono-alpha-D-glucopy
    {"WUN","GCS",{"C1","C2","C3","C4","C5","O5"}}, // 2-amino-4-O-(4-chlorobenzyl)-2-deoxy-alpha-D-glucopyranose
    {"XXX","GCS",{"C1","C2","C3","C4","C5","O5"}}, // (1R,2R,3S,4R,6S)-4,6-diamino-2,3-dihydroxycyclohexyl 2,6-diamino-2,6-dideoxy-alpha-D-gluco
    {"YKR","GCS",{"C1","C2","C3","C4","C5","O5"}}, // 2-amino-4-O-benzyl-2-deoxy-alpha-D-glucopyranose
    {"YX1","GCS",{"C1","C2","C3","C4","C5","O5"}}, // 2-deoxy-2-{[(2-hydroxy-1-methylhydrazino)carbonyl]amino}-beta-D-glucopyranose
    {"Z9M","GCS",{"C1","C2","C3","C4","C5","O5"}}, // 2-amino-2-deoxy-4-O-phosphono-beta-D-glucopyranose
    {"ZDO","GCS",{"C1","C2","C3","C4","C5","O5"}}, // methyl 2-deoxy-6-O-sulfo-2-(sulfoamino)-alpha-D-glucopyranoside
    // GLC
    {"05L","GLC",{"C1","C2","C3","C4","C5","O5"}}, // heptyl 1-seleno-beta-D-glucopyranoside
    {"0NZ","GLC",{"C1","C2","C3","C4","C5","O5"}}, // 2-deoxy-6-O-phosphono-beta-D-glucopyranose
    {"0V4","GLC",{"C1","C2","C3","C4","C5","O5"}}, // (4R,5R,6R,6aS,9S,9aE,10aR)-5-hydroxy-9-(methoxymethyl)-6,10a-dimethyl-3-(propan-2-yl)-1,2,
    {"12E","GLC",{"C1","C2","C3","C4","C5","O5"}}, // N-{[(2E)-2-(pyridin-4-ylmethylidene)hydrazino]carbonothioyl}-beta-D-glucopyranosylamine
    {"16F","GLC",{"C1","C2","C3","C4","C5","O5"}}, // N-({(2Z)-2-[(3-hydroxyphenyl)methylidene]hydrazino}carbonothioyl)-beta-D-glucopyranosylami
    {"16O","GLC",{"C1","C2","C3","C4","C5","O5"}}, // N-({(2E)-2-[(4-bromophenyl)methylidene]hydrazino}carbonothioyl)-beta-D-glucopyranosylamine
    {"17T","GLC",{"C1","C2","C3","C4","C5","O5"}}, // N-({(2E)-2-[(4-chlorophenyl)methylidene]hydrazino}carbonothioyl)-beta-D-glucopyranosylamin
    {"18O","GLC",{"C1","C2","C3","C4","C5","O5"}}, // N-({(2E)-2-[(4-nitrophenyl)methylidene]hydrazino}carbonothioyl)-beta-D-glucopyranosylamine
    {"20X","GLC",{"C1","C2","C3","C4","C5","O5"}}, // N-({(2E)-2-[(4-fluorophenyl)methylidene]hydrazino}carbonothioyl)-beta-D-glucopyranosylamin
    {"22O","GLC",{"C1","C2","C3","C4","C5","O5"}}, // N-({(2E)-2-[(3-bromophenyl)methylidene]hydrazino}carbonothioyl)-beta-D-glucopyranosylamine
    {"22S","GLC",{"C1","C2","C3","C4","C5","O5"}}, // N-({(2E)-2-[(2-chlorophenyl)methylidene]hydrazino}carbonothioyl)-beta-D-glucopyranosylamin
    {"23V","GLC",{"C1","C2","C3","C4","C5","O5"}}, // N-({(2E)-2-[(3-chlorophenyl)methylidene]hydrazino}carbonothioyl)-beta-D-glucopyranosylamin
    {"24S","GLC",{"C1","C2","C3","C4","C5","O5"}}, // N-({(2Z)-2-[(2-nitrophenyl)methylidene]hydrazino}carbonothioyl)-beta-D-glucopyranosylamine
    {"25E","GLC",{"C1","C2","C3","C4","C5","O5"}}, // N-({(2Z)-2-[(4-hydroxyphenyl)methylidene]hydrazino}carbonothioyl)-beta-D-glucopyranosylami
    {"26M","GLC",{"C1'","C2'","C3'","C4'","C5'","O5'"}}, // N-[(biphenyl-4-yloxy)acetyl]-beta-D-glucopyranosylamine
    {"26O","GLC",{"C1","C2","C3","C4","C5","O5"}}, // N-({(2E)-2-[(2-hydroxyphenyl)methylidene]hydrazino}carbonothioyl)-beta-D-glucopyranosylami
    {"26Q","GLC",{"C1'","C2'","C3'","C4'","C5'","O5'"}}, // N-[(2E)-3-(biphenyl-4-yl)prop-2-enoyl]-beta-D-glucopyranosylamine
    {"26R","GLC",{"C1'","C2'","C3'","C4'","C5'","O5'"}}, // N-{(2R)-2-methyl-3-[4-(propan-2-yl)phenyl]propanoyl}-beta-D-glucopyranosylamine
    {"26V","GLC",{"C1'","C2'","C3'","C4'","C5'","O5'"}}, // N-[4-(5,6,7,8-tetrahydronaphthalen-2-yl)butanoyl]-beta-D-glucopyranosylamine
    {"26W","GLC",{"C1'","C2'","C3'","C4'","C5'","O5'"}}, // N-[(3R)-3-(4-ethylphenyl)butanoyl]-beta-D-glucopyranosylamine
    {"26Y","GLC",{"C1'","C2'","C3'","C4'","C5'","O5'"}}, // N-{(2E)-3-[4-(propan-2-yl)phenyl]prop-2-enoyl}-beta-D-glucopyranosylamine
    {"3DO","GLC",{"C1","C2","C3","C4","C5","O5"}}, // 3-deoxy-beta-D-glucopyranose
    {"3MG","GLC",{"C1","C2","C3","C4","C5","O5"}}, // 3-O-methyl-beta-D-glucopyranose
    {"445","GLC",{"C1","C2","C3","C4","C5","O5"}}, // N-[oxo(phenylamino)acetyl]-beta-D-glucopyranosylamine
    {"475","GLC",{"C1","C2","C3","C4","C5","O5"}}, // N-[oxo(pyridin-2-ylamino)acetyl]-beta-D-glucopyranosylamine
    {"4GP","GLC",{"C1","C2","C3","C4","C5","O5"}}, // N-(carboxycarbonyl)-beta-D-glucopyranosylamine
    {"4SG","GLC",{"C1","C2","C3","C4","C5","O5"}}, // 4-thio-alpha-D-glucopyranose
    {"5GF","GLC",{"C1","C2","C3","C4","C5","O5"}}, // 5-fluoro-beta-D-glucopyranose
    {"5LS","GLC",{"C1","C2","C3","C4","C5","O5"}}, // 2,4-di-O-sulfo-alpha-D-glucopyranose
    {"5LT","GLC",{"C1","C2","C3","C4","C5","O5"}}, // 3,4-di-O-sulfo-alpha-D-glucopyranose
    {"5QP","GLC",{"C1","C2","C3","C4","C5","O5"}}, // (1R,2R,3S,5R,6S)-2,3,5-trihydroxy-6-(hydroxymethyl)cyclohexyl alpha-D-glucopyranoside
    {"6BG","GLC",{"C1","C2","C3","C4","C5","O5"}}, // 6-bromo-6-deoxy-beta-D-glucopyranose
    {"6GP","GLC",{"C1","C2","C3","C4","C5","O5"}}, // N-[methoxy(oxo)acetyl]-beta-D-glucopyranosylamine
    {"7GP","GLC",{"C1","C2","C3","C4","C5","O5"}}, // N-[ethoxy(oxo)acetyl]-beta-D-glucopyranosylamine
    {"8GP","GLC",{"C1","C2","C3","C4","C5","O5"}}, // N-[(cyclopropylamino)(oxo)acetyl]-beta-D-glucopyranosylamine
    {"9GP","GLC",{"C1","C2","C3","C4","C5","O5"}}, // N-(hydroxyacetyl)-beta-D-glucopyranosylamine
    {"9KJ","GLC",{"C1","C2","C3","C4","C5","O5"}}, // {[(2R,3R,4R,5R)-3-(alpha-D-glucopyranosyloxy)-4-hydroxy-2,5-bis(hydroxymethyl)pyrrolidin-1
    {"9MR","GLC",{"C1","C2","C3","C4","C5","O5"}}, // (3R,4R,5R)-3-hydroxy-5-(hydroxymethyl)piperidin-4-yl beta-D-glucopyranoside
    {"9WN","GLC",{"C1","C2","C3","C4","C5","O5"}}, // (2R)-2-(alpha-D-glucopyranosyloxy)-3-hydroxypropanoic acid
    {"9YW","GLC",{"C1","C2","C3","C4","C5","O5"}}, // (alpha-D-glucopyranosyloxy)acetic acid
    {"A0K","GLC",{"C1","C2","C3","C4","C5","O5"}}, // 1,3-dihydroxypropan-2-yl alpha-D-glucopyranoside
    {"A1EKO","GLC",{"C1","C2","C3","C4","C5","O5"}}, // alpha-L-Glucopyranose
    {"ABL","GLC",{"C1","C2","C3","C4","C5","O5"}}, // (2R,3R,4R,5R)-4,5-dihydroxy-2-(hydroxymethyl)-6-oxopiperidin-3-yl beta-D-glucopyranoside
    {"AC1","GLC",{"C1","C2","C3","C4","C5","O5"}}, // 4,6-dideoxy-4-{[(1S,4R,5S,6S)-4,5,6-trihydroxy-3-(hydroxymethyl)cyclohex-2-en-1-yl]amino}-
    {"AF1","GLC",{"C1","C2","C3","C4","C5","O5"}}, // 4,6-dideoxy-4-{[(1S,4S,5S,6S)-4,5,6-trihydroxy-3-(hydroxymethyl)cyclohex-2-en-1-yl]amino}-
    {"ALX","GLC",{"C1","C2","C3","C4","C5","O5"}}, // 2-O-phosphono-alpha-D-glucopyranose
    {"AZC","GLC",{"C1","C2","C3","C4","C5","O5"}}, // N-(acetylcarbamoyl)-beta-D-glucopyranosylamine
    {"B16","GLC",{"C1","C2","C3","C4","C5","O5"}}, // 1,6-di-O-phosphono-beta-D-glucopyranose
    {"B7G","GLC",{"C1","C2","C3","C4","C5","O5"}}, // heptyl beta-D-glucopyranoside
    {"B8D","GLC",{"C1","C2","C3","C4","C5","O5"}}, // 4-O-methyl-alpha-D-glucopyranose
    {"BG6","GLC",{"C1","C2","C3","C4","C5","O5"}}, // 6-O-phosphono-beta-D-glucopyranose
    {"BGL","GLC",{"C1","C2","C3","C4","C5","O5"}}, // 2-O-octyl-beta-D-glucopyranose
    {"BNX","GLC",{"C1","C2","C3","C4","C5","O5"}}, // 2-O-phosphono-beta-D-glucopyranose
    {"BO1","GLC",{"C1","C2","C3","C4","C5","O5"}}, // N-(4-sulfamoylphenyl)-beta-D-glucopyranosylamine
    {"BZD","GLC",{"C1","C2","C3","C4","C5","O5"}}, // N-[(phenylcarbonyl)carbamoyl]-beta-D-glucopyranosylamine
    {"C3B","GLC",{"C1","C2","C3","C4","C5","O5"}}, // 4-amino-1-beta-D-glucopyranosylpyrimidin-2(1H)-one
    {"C4B","GLC",{"C1","C2","C3","C4","C5","O5"}}, // 1-beta-D-glucopyranosyl-1,3,5-triazinane-2,4,6-trione
    {"CEG","GLC",{"C1","C2","C3","C4","C5","O5"}}, // 4,6-O-[(1S)-1-carboxyethylidene]-beta-D-glucopyranose
    {"CEZ","GLC",{"C1","C2","C3","C4","C5","O5"}}, // 4-O-beta-D-glucopyranosyl-D-gluconic acid
    {"CJB","GLC",{"C1","C2","C3","C4","C5","O5"}}, // 1-beta-D-glucopyranosylpyrimidine-2,4(1H,3H)-dione
    {"CKB","GLC",{"C1","C2","C3","C4","C5","O5"}}, // 1-beta-D-glucopyranosyl-5-methylpyrimidine-2,4(1H,3H)-dione
    {"CR1","GLC",{"C1","C2","C3","C4","C5","O5"}}, // N-(methoxycarbonyl)-beta-D-glucopyranosylamine
    {"D1M","GLC",{"C1","C2","C3","C4","C5","O5"}}, // 5-ethynyl-1-(beta-D-glucopyranosyl)pyrimidine-2,4(1H,3H)-dione
    {"D6G","GLC",{"C1","C2","C3","C4","C5","O5"}}, // 2-deoxy-6-O-phosphono-alpha-D-glucopyranose
    {"DK4","GLC",{"C1","C2","C3","C4","C5","O5"}}, // 1-(3-deoxy-3-fluoro-beta-D-glucopyranosyl)-5-fluoropyrimidine-2,4(1H,3H)-dione
    {"DKX","GLC",{"C1","C2","C3","C4","C5","O5"}}, // 1-(3-deoxy-3-fluoro-beta-D-glucopyranosyl)pyrimidine-2,4(1H,3H)-dione
    {"DKZ","GLC",{"C1","C2","C3","C4","C5","O5"}}, // 4-amino-1-(3-deoxy-3-fluoro-beta-D-glucopyranosyl)pyrimidin-2(1H)-one
    {"DL6","GLC",{"C1","C2","C3","C4","C5","O5"}}, // N-(azidoacetyl)-beta-D-glucopyranosylamine
    {"E5G","GLC",{"C1","C2","C3","C4","C5","O5"}}, // 5-hydroxypentyl alpha-D-glucopyranoside
    {"EBG","GLC",{"C1","C2","C3","C4","C5","O5"}}, // 2-[(2S)-oxiran-2-yl]ethyl alpha-D-glucopyranoside
    {"EBQ","GLC",{"C1","C2","C3","C4","C5","O5"}}, // (3S)-3-hydroxybutyl alpha-D-glucopyranoside
    {"EPG","GLC",{"C1","C2","C3","C4","C5","O5"}}, // (2R)-oxiran-2-ylmethyl alpha-D-glucopyranoside
    {"F55","GLC",{"C1","C2","C3","C4","C5","O5"}}, // N-{[(4-chlorophenyl)carbonyl]carbamoyl}-beta-D-glucopyranosylamine
    {"F58","GLC",{"C1","C2","C3","C4","C5","O5"}}, // N-[(cyclohexylcarbonyl)carbamoyl]-beta-D-glucopyranosylamine
    {"G16","GLC",{"C1","C2","C3","C4","C5","O5"}}, // 1,6-di-O-phosphono-alpha-D-glucopyranose
    {"G1P","GLC",{"C1","C2","C3","C4","C5","O5"}}, // 1-O-phosphono-alpha-D-glucopyranose
    {"G2F","GLC",{"C1","C2","C3","C4","C5","O5"}}, // 2-deoxy-2-fluoro-alpha-D-glucopyranose
    {"G3F","GLC",{"C1","C2","C3","C4","C5","O5"}}, // 3-deoxy-3-fluoro-beta-D-glucopyranose
    {"G4D","GLC",{"C1","C2","C3","C4","C5","O5"}}, // 4-deoxy-alpha-D-glucopyranose
    {"G6P","GLC",{"C1","C2","C3","C4","C5","O5"}}, // 6-O-phosphono-alpha-D-glucopyranose
    {"GBH","GLC",{"C1","C2","C3","C4","C5","O5"}}, // 2-{4-[2-(beta-D-glucopyranosyloxy)ethyl]piperazin-1-yl}ethanesulfonic acid
    {"GDA","GLC",{"C1","C2","C3","C4","C5","O5"}}, // 4-amino-4-deoxy-beta-D-glucopyranose
    {"GFP","GLC",{"C1","C2","C3","C4","C5","O5"}}, // 2-deoxy-2-fluoro-1-O-phosphono-alpha-D-glucopyranose
    {"GL6","GLC",{"C1","C2","C3","C4","C5","O5"}}, // N-(dimethoxyphosphoryl)-beta-D-glucopyranosylamine
    {"GLF","GLC",{"C1","C2","C3","C4","C5","O5"}}, // alpha-D-glucopyranosyl fluoride
    {"GLG","GLC",{"C1","C2","C3","C4","C5","O5"}}, // ALPHA-D-GLUCOPYRANOSYL-2-CARBOXYLIC ACID AMIDE
    {"GLS","GLC",{"C1","C2","C3","C4","C5","O5"}}, // BETA-D-GLUCOPYRANOSE SPIROHYDANTOIN
    {"GP0","GLC",{"C1","C2","C3","C4","C5","O5"}}, // 5-fluoro-1-[3-C-(hydroxymethyl)-beta-D-glucopyranosyl]pyrimidine-2,4(1H,3H)-dione
    {"GPK","GLC",{"C1","C2","C3","C4","C5","O5"}}, // 5-fluoro-1-(beta-D-glucopyranosyl)pyrimidine-2,4(1H,3H)-dione
    {"GPQ","GLC",{"C1","C2","C3","C4","C5","O5"}}, // 5-chloro-1-(beta-D-glucopyranosyl)pyrimidine-2,4(1H,3H)-dione
    {"GPU","GLC",{"C1","C2","C3","C4","C5","O5"}}, // 5-bromo-1-(beta-D-glucopyranosyl)pyrimidine-2,4(1H,3H)-dione
    {"GPV","GLC",{"C1","C2","C3","C4","C5","O5"}}, // 1-(beta-D-glucopyranosyl)-5-iodopyrimidine-2,4(1H,3H)-dione
    {"GPW","GLC",{"C1","C2","C3","C4","C5","O5"}}, // 1-(beta-D-glucopyranosyl)-5-(trifluoromethyl)pyrimidine-2,4(1H,3H)-dione
    {"GQ1","GLC",{"C1","C2","C3","C4","C5","O5"}}, // 4-O-sulfo-alpha-D-glucopyranose
    {"GS1","GLC",{"C1","C2","C3","C4","C5","O5"}}, // 1-thio-beta-D-glucopyranose
    {"GTM","GLC",{"C1","C2","C3","C4","C5","O5"}}, // methyl 4-thio-beta-D-glucopyranoside
    {"GU0","GLC",{"C1","C2","C3","C4","C5","O5"}}, // 2,3,6-tri-O-sulfonato-beta-D-glucopyranose
    {"GU3","GLC",{"C1","C2","C3","C4","C5","O5"}}, // methyl 3-O-methyl-2,6-di-O-sulfo-alpha-D-glucopyranoside
    {"GU4","GLC",{"C1","C2","C3","C4","C5","O5"}}, // 2,3,4,6-tetra-O-sulfonato-alpha-D-glucopyranose
    {"GU5","GLC",{"C1","C2","C3","C4","C5","O5"}}, // 2,3-di-O-methyl-6-O-sulfonato-alpha-D-glucopyranose
    {"GU6","GLC",{"C1","C2","C3","C4","C5","O5"}}, // 2,3,6-tri-O-sulfo-alpha-D-glucopyranose
    {"GU8","GLC",{"C1","C2","C3","C4","C5","O5"}}, // 2,3,6-tri-O-methyl-beta-D-glucopyranose
    {"GU9","GLC",{"C1","C2","C3","C4","C5","O5"}}, // 2,3,6-tri-O-methyl-alpha-D-glucopyranose
    {"GYP","GLC",{"C1","C2","C3","C4","C5","O5"}}, // methyl alpha-D-glucopyranoside
    {"H6Q","GLC",{"C1","C2","C3","C4","C5","O5"}}, // 2-O-[(R)-{[(2S)-1,1-dihydroxypropan-2-yl]oxy}(hydroxy)phosphoryl]-beta-D-glucopyranose
    {"H6Z","GLC",{"C1","C2","C3","C4","C5","O5"}}, // 2-O-[(R)-{[(2S)-1,1-dihydroxypropan-2-yl]oxy}(hydroxy)phosphoryl]-alpha-D-glucopyranose
    {"HBZ","GLC",{"C1","C2","C3","C4","C5","O5"}}, // N-{[(4-hydroxyphenyl)carbonyl]carbamoyl}-beta-D-glucopyranosylamine
    {"HTG","GLC",{"C1","C2","C3","C4","C5","O5"}}, // heptyl 1-thio-beta-D-glucopyranoside
    {"IDC","GLC",{"C1","C2","C3","C4","C5","O5"}}, // (5R,6R,7R,8S)-7,8-dihydroxy-5-(hydroxymethyl)-5,6,7,8-tetrahydroimidazo[1,2-a]pyridin-6-yl
    {"IN1","GLC",{"C1","C2","C3","C4","C5","O5"}}, // 4-(beta-D-glucopyranosyloxy)-2,2-dihydroxybutyl propanoate
    {"ISX","GLC",{"C1","C2","C3","C4","C5","O5"}}, // (3R,4R,5R)-4-hydroxy-5-(hydroxymethyl)piperidin-3-yl beta-D-glucopyranoside
    {"J5B","GLC",{"C1","C2","C3","C4","C5","O5"}}, // (3R)-3-hydroxybutyl alpha-D-glucopyranoside
    {"JHM","GLC",{"C1","C2","C3","C4","C5","O5"}}, // 2-deoxy-6-O-sulfo-alpha-D-glucopyranose
    {"JV4","GLC",{"C1","C2","C3","C4","C5","O5"}}, // 6-deoxy-6-fluoro-1-O-phosphono-alpha-D-glucopyranose
    {"JZR","GLC",{"C1","C2","C3","C4","C5","O5"}}, // hexyl beta-D-glucopyranoside
    {"KOT","GLC",{"C1","C2","C3","C4","C5","O5"}}, // 1-beta-D-glucopyranosyl-4-phenyl-1H-1,2,3-triazole
    {"MA1","GLC",{"C1","C2","C3","C4","C5","O5"}}, // 1,4-dithio-alpha-D-glucopyranose
    {"MA2","GLC",{"C1","C2","C3","C4","C5","O5"}}, // 4-S-methyl-4-thio-alpha-D-glucopyranose
    {"MA3","GLC",{"C1","C2","C3","C4","C5","O5"}}, // methyl 4-thio-alpha-D-glucopyranoside
    {"MG5","GLC",{"C1","C2","C3","C4","C5","O5"}}, // 2,3,4-tri-O-propanoyl-6-O-sulfamoyl-beta-D-glucopyranose
    {"MGL","GLC",{"C1","C2","C3","C4","C5","O5"}}, // methyl beta-D-glucopyranoside
    {"NBX","GLC",{"C1","C2","C3","C4","C5","O5"}}, // N-{[(4-aminophenyl)carbonyl]carbamoyl}-beta-D-glucopyranosylamine
    {"NBY","GLC",{"C1","C2","C3","C4","C5","O5"}}, // N-{[(4-nitrophenyl)carbonyl]carbamoyl}-beta-D-glucopyranosylamine
    {"NFG","GLC",{"C1","C2","C3","C4","C5","O5"}}, // 2,4-dinitrophenyl 2-deoxy-2-fluoro-beta-D-glucopyranoside
    {"NTF","GLC",{"C1","C2","C3","C4","C5","O5"}}, // N-(trifluoroacetyl)-beta-D-glucopyranosylamine
    {"OAK","GLC",{"C1","C2","C3","C4","C5","O5"}}, // N-(phenylcarbonyl)-beta-D-glucopyranosylamine
    {"P53","GLC",{"C1","C2","C3","C4","C5","O5"}}, // 2-(hydroxymethyl)phenyl 6-O-phosphono-beta-D-glucopyranoside
    {"PDX","GLC",{"C1","C2","C3","C4","C5","O5"}}, // 2,3-di-O-sulfo-alpha-D-glucopyranose
    {"PNG","GLC",{"C1","C2","C3","C4","C5","O5"}}, // 4-nitrophenyl alpha-D-glucopyranoside
    {"PNW","GLC",{"C1","C2","C3","C4","C5","O5"}}, // 4-nitrophenyl beta-D-glucopyranoside
    {"PSG","GLC",{"C1","C2","C3","C4","C5","O5"}}, // 4-nitrophenyl 1-thio-beta-D-glucopyranoside
    {"RG1","GLC",{"C1'","C2'","C3'","C4'","C5'","O5'"}}, // Rhodopin b-D-glucoside
    {"RPA","GLC",{"C1'","C2'","C3'","C4'","C5'","O5'"}}, // RHODOPINAL GLUCOSIDE
    {"RUG","GLC",{"C1","C2","C3","C4","C5","O5"}}, // 1-beta-D-glucopyranosyl-4-(hydroxymethyl)-1H-1,2,3-triazole
    {"RZM","GLC",{"C1","C2","C3","C4","C5","O5"}}, // (2R,3R,4R,5R)-4-hydroxy-2,5-bis(hydroxymethyl)pyrrolidin-3-yl alpha-D-glucopyranoside
    {"SA0","GLC",{"C1","C2","C3","C4","C5","O5"}}, // 2-(hydroxymethyl)phenyl beta-D-glucopyranoside
    {"SG4","GLC",{"C1","C2","C3","C4","C5","O5"}}, // 3,4-di-O-acetyl-6-O-sulfamoyl-alpha-D-glucopyranose
    {"SG5","GLC",{"C1","C2","C3","C4","C5","O5"}}, // 2,3,4-tri-O-propanoyl-6-O-sulfamoyl-alpha-D-glucopyranose
    {"SGC","GLC",{"C1","C2","C3","C4","C5","O5"}}, // 4-thio-beta-D-glucopyranose
    {"SGD","GLC",{"C1","C2","C3","C4","C5","O5"}}, // 6-thio-alpha-D-glucopyranose
    {"SHG","GLC",{"C1","C2","C3","C4","C5","O5"}}, // 2-deoxy-2-fluoro-beta-D-glucopyranose
    {"SOG","GLC",{"C1","C2","C3","C4","C5","O5"}}, // octyl 1-thio-beta-D-glucopyranoside
    {"SSG","GLC",{"C1","C2","C3","C4","C5","O5"}}, // 1,4-dithio-beta-D-glucopyranose
    {"T68","GLC",{"C1","C2","C3","C4","C5","O5"}}, // N-[(pyridin-2-ylcarbonyl)carbamoyl]-beta-D-glucopyranosylamine
    {"TOA","GLC",{"C1","C2","C3","C4","C5","O5"}}, // 3-ammonio-3-deoxy-alpha-D-glucopyranose
    {"TQY","GLC",{"C1","C2","C3","C4","C5","O5"}}, // 6-O-octanoyl-alpha-D-glucopyranose
    {"TS8","GLC",{"C1","C2","C3","C4","C5","O5"}}, // 2,3,4,6-tetra-O-acetyl-1-thio-beta-D-glucopyranose
    {"TU4","GLC",{"C1","C2","C3","C4","C5","O5"}}, // 3-O-octanoyl-alpha-D-glucopyranose
    {"TUP","GLC",{"C1","C2","C3","C4","C5","O5"}}, // 3-deoxy-3-fluoro-alpha-D-glucopyranose
    {"TWD","GLC",{"C1","C2","C3","C4","C5","O5"}}, // 2,3-di-O-sulfo-alpha-L-glucopyranose
    {"U1Y","GLC",{"C1","C2","C3","C4","C5","O5"}}, // methyl 6-thio-beta-D-glucopyranoside
    {"U2A","GLC",{"C1","C2","C3","C4","C5","O5"}}, // methyl 2-thio-beta-D-glucopyranoside
    {"U2D","GLC",{"C1","C2","C3","C4","C5","O5"}}, // 6-O-decanoyl-alpha-D-glucopyranose
    {"U8V","GLC",{"C1","C2","C3","C4","C5","O5"}}, // 6-O-butanoyl-alpha-D-glucopyranose
    {"U9G","GLC",{"C1","C2","C3","C4","C5","O5"}}, // 2,3-di-O-methyl-6-O-sulfo-alpha-D-glucopyranose
    {"V3P","GLC",{"C1","C2","C3","C4","C5","O5"}}, // 4-iodophenyl 1,4-dithio-beta-D-glucopyranoside
    {"VG1","GLC",{"C1","C2","C3","C4","C5","O5"}}, // ALPHA-D-GLUCOSE-1-PHOSPHATE-6-VANADATE
    {"XDX","GLC",{"C1","C2","C3","C4","C5","O5"}}, // (2R)-2-(alpha-D-glucopyranosyloxy)-3-(phosphonooxy)propanoic acid
    {"XGP","GLC",{"C1","C2","C3","C4","C5","O5"}}, // 1-O-phosphono-beta-D-glucopyranose
    {"XKJ","GLC",{"C1","C2","C3","C4","C5","O5"}}, // dodecyl beta-D-glucopyranoside
    {"YYD","GLC",{"C1","C2","C3","C4","C5","O5"}}, // 6-amino-6-deoxy-alpha-D-glucopyranose
    {"YZT","GLC",{"C1","C2","C3","C4","C5","O5"}}, // 6-deoxy-6-sulfo-beta-D-glucopyranose
    {"Z4K","GLC",{"C1","C2","C3","C4","C5","O5"}}, // 2-O-sulfo-alpha-D-glucopyranose
    {"Z8T","GLC",{"C1","C2","C3","C4","C5","O5"}}, // beta-L-glucopyranose
    {"Z9E","GLC",{"C1","C2","C3","C4","C5","O5"}}, // 1-thio-alpha-D-glucopyranose
    {"Z9H","GLC",{"C1","C2","C3","C4","C5","O5"}}, // 3,4-di-O-methyl-2,6-di-O-sulfo-alpha-D-glucopyranose
    {"Z9L","GLC",{"C1","C2","C3","C4","C5","O5"}}, // methyl 2,3,6-tri-O-sulfo-alpha-D-glucopyranoside
    {"ZB0","GLC",{"C1","C2","C3","C4","C5","O5"}}, // 2,3-di-O-methyl-alpha-D-glucopyranose
    {"ZB1","GLC",{"C1","C2","C3","C4","C5","O5"}}, // 3-O-methyl-alpha-D-glucopyranose
    {"ZB2","GLC",{"C1","C2","C3","C4","C5","O5"}}, // 2-O-methyl-alpha-D-glucopyranose
    {"ZB3","GLC",{"C1","C2","C3","C4","C5","O5"}}, // 2,6-di-O-methyl-alpha-D-glucopyranose
    // GMH
    {"291","GMH",{"C1","C2","C3","C4","C5","O5"}}, // prop-2-en-1-yl 7-O-carbamoyl-L-glycero-alpha-D-manno-heptopyranoside
    {"2M5","GMH",{"C1","C2","C3","C4","C5","O5"}}, // methyl 7-deoxy-L-glycero-alpha-D-manno-heptopyranoside
    {"A1Q","GMH",{"C1","C2","C3","C4","C5","O5"}}, // methyl L-glycero-alpha-D-manno-heptopyranoside
    {"GM0","GMH",{"C1","C2","C3","C4","C5","O5"}}, // 4-O-phosphono-L-glycero-alpha-D-manno-heptopyranose
    {"GMB","GMH",{"C1","C2","C3","C4","C5","O5"}}, // 1,7-di-O-phosphono-L-glycero-beta-D-manno-heptopyranose
    {"YYH","GMH",{"C1","C2","C3","C4","C5","O5"}}, // 7-deoxy-L-glycero-alpha-D-manno-heptopyranose
    // GTR
    {"GTK","GTR",{"C1","C2","C3","C4","O4"}}, // beta-D-galactofuranuronic acid
    {"M8C","GTR",{"C1","C2","C3","C4","C5","O5"}}, // methyl alpha-D-galactopyranuronate
    {"SHB","GTR",{"C1","C2","C3","C4","C5","O5"}}, // methyl beta-D-galactopyranuronate
    {"U97","GTR",{"C1","C2","C3","C4","C5","O5"}}, // 2-O-sulfo-beta-L-galactopyranuronic acid
    // IDR
    {"A1H1V","IDR",{"C1","C2","C3","C4","C5","O5"}}, // 3-O-sulfo-alpha-L-idopyranuronic acid
    {"GU2","IDR",{"C1","C2","C3","C4","C5","O5"}}, // 2,3-di-O-methyl-alpha-L-idopyranuronic acid
    {"IDF","IDR",{"C1","C2","C3","C4","C5","O5"}}, // 5-fluoro-alpha-L-idopyranosyluronic acid fluoride
    {"IDY","IDR",{"C1","C2","C3","C4","C5","O5"}}, // 1-O-methyl-2-O-sulfo-alpha-L-idopyranuronic acid
    {"Z9K","IDR",{"C1","C2","C3","C4","C5","O5"}}, // 3-O-methyl-2-O-sulfo-alpha-L-idopyranuronic acid
    // KDO
    {"A1CWR","KDO",{"C2","C3","C4","C5","C6","O6"}}, // methyl 3-deoxy-beta-D-manno-oct-2-ulopyranosidonic acid
    // LDY
    {"Z4W","LDY",{"C1","C2","C3","C4","C5","O5"}}, // beta-D-lyxopyranose
    // LGU
    {"IDX","LGU",{"C1","C2","C3","C4","C5","O5"}}, // 2-O-sulfo-alpha-L-gulopyranuronic acid
    // LXZ
    {"HSQ","LXZ",{"C1","C2","C3","C4","C5","O5"}}, // 2-acetylamino-2-deoxy-alpha-L-idopyranose
    // MAN
    {"2M8","MAN",{"C1","C2","C3","C4","C5","O5"}}, // (2R)-3-hydroxy-2-(alpha-D-mannopyranosyloxy)propanoic acid
    {"3FM","MAN",{"C1","C2","C3","C4","C5","O5"}}, // 3-O-carbamoyl-alpha-D-mannopyranose
    {"5II","MAN",{"C1","C2","C3","C4","C5","O5"}}, // methyl 2-deoxy-2-methyl-alpha-D-mannopyranoside
    {"6K3","MAN",{"C1","C2","C3","C4","C5","O5"}}, // heptyl 4-deoxy-4-fluoro-alpha-D-mannopyranoside
    {"6KH","MAN",{"C1","C2","C3","C4","C5","O5"}}, // heptyl 3-fluoro-alpha-D-mannopyranoside
    {"6KS","MAN",{"C1","C2","C3","C4","C5","O5"}}, // heptyl 2-fluoro-alpha-D-mannopyranoside
    {"6KU","MAN",{"C1","C2","C3","C4","C5","O5"}}, // heptyl 4-deoxy-4-deoxy-alpha-D-mannopyranoside
    {"6KW","MAN",{"C1","C2","C3","C4","C5","O5"}}, // heptyl 3-deoxy-alpha-D-mannopyranoside
    {"6LS","MAN",{"C1","C2","C3","C4","C5","O5"}}, // heptyl 2-deoxy-alpha-D-mannopyranoside
    {"7K2","MAN",{"C1","C2","C3","C4","C5","O5"}}, // [(3S,4R,5R)-4,5-dihydroxypiperidin-3-yl]methyl 1-thio-alpha-D-mannopyranoside
    {"7K3","MAN",{"C1","C2","C3","C4","C5","O5"}}, // 1-thio-alpha-D-mannopyranose
    {"8LR","MAN",{"C1","C2","C3","C4","C5","O5"}}, // 2-hydroxyethyl alpha-D-mannopyranoside
    {"A1H0P","MAN",{"C1","C2","C3","C4","C5","O5"}}, // 3-O-sulfo-alpha-D-mannopyranose
    {"AH2","MAN",{"C1","C2","C3","C4","C5","O5"}}, // 1-deoxy-alpha-D-mannopyranose
    {"BWG","MAN",{"C1","C2","C3","C4","C5","O5"}}, // N-{5-[(1R)-1-hydroxyethyl]-1,3-thiazol-2-yl}-alpha-D-mannopyranosylamine
    {"DEG","MAN",{"C1","C2","C3","C4","C5","O5"}}, // butyl alpha-D-mannopyranoside
    {"FK9","MAN",{"C1","C2","C3","C4","C5","O5"}}, // 3-(propylsulfanyl)propyl alpha-D-mannopyranoside
    {"FMF","MAN",{"C1","C2","C3","C4","C5","O5"}}, // 2-deoxy-2-fluoro-beta-D-mannopyranosyl fluoride
    {"FVQ","MAN",{"C1","C2","C3","C4","C5","O5"}}, // 3-(pyridin-3-yl)prop-2-yn-1-yl alpha-D-mannopyranoside
    {"G8Z","MAN",{"C1","C2","C3","C4","C5","O5"}}, // prop-2-en-1-yl 4-O-methyl-alpha-D-mannopyranoside
    {"H1M","MAN",{"C1","C2","C3","C4","C5","O5"}}, // methyl 2-deoxy-2-(2-hydroxyethyl)-alpha-D-mannopyranoside
    {"HNV","MAN",{"C1","C2","C3","C4","C5","O5"}}, // 3-(4-methoxyphenyl)prop-2-yn-1-yl alpha-D-mannopyranoside
    {"HNW","MAN",{"C1","C2","C3","C4","C5","O5"}}, // 4-(3-hydroxyprop-1-yn-1-yl)phenyl alpha-D-mannopyranoside
    {"KGM","MAN",{"C1","C2","C3","C4","C5","O5"}}, // heptyl alpha-D-mannopyranoside
    {"M1P","MAN",{"C1","C2","C3","C4","C5","O5"}}, // 1-O-phosphono-alpha-D-mannopyranose
    {"M2F","MAN",{"C1","C2","C3","C4","C5","O5"}}, // 2,4-dinitrophenyl 2-deoxy-2-fluoro-beta-D-mannopyranoside
    {"M3N","MAN",{"C1","C2","C3","C4","C5","O5"}}, // 4-(hydroxymethyl)-1-(alpha-D-mannopyranosyl)-1H-1,2,3-triazole
    {"M6D","MAN",{"C1","C2","C3","C4","C5","O5"}}, // 6-O-phosphono-beta-D-mannopyranose
    {"M6P","MAN",{"C1","C2","C3","C4","C5","O5"}}, // 6-O-phosphono-alpha-D-mannopyranose
    {"MAF","MAN",{"C1","C2","C3","C4","C5","O5"}}, // 2-deoxy-2-fluoro-alpha-D-mannopyranose
    {"MBE","MAN",{"C1","C2","C3","C4","C5","O5"}}, // 4-nitrophenyl beta-D-mannopyranoside
    {"MBF","MAN",{"C1","C2","C3","C4","C5","O5"}}, // 2-deoxy-2-fluoro-beta-D-mannopyranose
    {"MMA","MAN",{"C1","C2","C3","C4","C5","O5"}}, // methyl alpha-D-mannopyranoside
    {"MSX","MAN",{"C1","C2","C3","C4","C5","O5"}}, // methyl 1,6-dithio-alpha-D-mannopyranoside
    {"OPM","MAN",{"C1","C2","C3","C4","C5","O5"}}, // pentyl alpha-D-mannopyranoside
    {"PNA","MAN",{"C1","C2","C3","C4","C5","O5"}}, // 4-nitrophenyl alpha-D-mannopyranoside
    {"SG7","MAN",{"C1","C2","C3","C4","C5","O5"}}, // 3,4-di-O-acetyl-6-O-sulfamoyl-alpha-D-mannopyranose
    {"TVY","MAN",{"C1","C2","C3","C4","C5","O5"}}, // (1S)-2-amino-1-phenylethyl alpha-D-mannopyranoside
    {"XMM","MAN",{"C1","C2","C3","C4","C5","O5"}}, // 5-bromo-4-chloro-1H-indol-3-yl alpha-D-mannopyranoside
    {"YZ0","MAN",{"C1","C2","C3","C4","C5","O5"}}, // methyl beta-D-mannopyranoside
    {"Z4R","MAN",{"C1","C2","C3","C4","C5","O5"}}, // methyl 3-thio-alpha-D-mannopyranoside
    {"Z4Y","MAN",{"C1","C2","C3","C4","C5","O5"}}, // 6-thio-alpha-D-mannopyranose
    {"Z5L","MAN",{"C1","C2","C3","C4","C5","O5"}}, // methyl 2-thio-alpha-D-mannopyranoside
    // MUR
    {"MDP","MUR",{"C1","C2","C3","C4","C5","O5"}}, // N-carboxyl-N-methyl-beta-muramic acid
    // NAA
    {"NA1","NAA",{"C1","C2","C3","C4","C5","O5"}}, // 2-acetamido-2-deoxy-6-O-methyl-alpha-D-allopyranose
    // NAG
    {"0XY","NAG",{"C1","C2","C3","C4","C5","O5"}}, // 5-fluoro-N-acetyl-alpha-D-glucosamine
    {"16G","NAG",{"C1","C2","C3","C4","C5","O5"}}, // 2-acetamido-2-deoxy-6-O-phosphono-alpha-D-glucopyranose
    {"2F8","NAG",{"C1","C2","C3","C4","C5","O5"}}, // methyl 2-acetamido-2-deoxy-alpha-D-glucopyranoside
    {"3YW","NAG",{"C1","C2","C3","C4","C5","O5"}}, // (2S)-2,3-dihydroxypropyl 2-acetamido-2-deoxy-alpha-D-glucopyranoside
    {"4QY","NAG",{"C1","C2","C3","C4","C5","O5"}}, // 2-acetamido-2-deoxy-6-O-phosphono-beta-D-glucopyranose
    {"6S2","NAG",{"C1","C2","C3","C4","C5","O5"}}, // methyl 2-acetamido-2-deoxy-6-O-sulfo-beta-D-glucopyranoside
    {"6ZC","NAG",{"C1","C2","C3","C4","C5","O5"}}, // 4-nitrophenyl 2-acetamido-2-deoxy-alpha-D-glucopyranoside
    {"A1E9H","NAG",{"C1","C2","C3","C4","C5","O5"}}, // N-acetyl-beta-D-glucosamine 1-phosphate
    {"A1I0L","NAG",{"C1","C2","C3","C4","C5","O5"}}, // methyl 2-acetamido-2-deoxy-6-fluoro-6-deoxy-beta-D-glucopyranoside
    {"BBV","NAG",{"C1","C2","C3","C4","C5","O5"}}, // benzyl 2-acetamido-2-deoxy-alpha-D-glucopyranoside
    {"C4W","NAG",{"C1","C2","C3","C4","C5","O5"}}, // 1-azido-beta-N-acetyl-D-glucosamine
    {"DT6","NAG",{"C1","C2","C3","C4","C5","O5"}}, // 2,4-bisacetamido-2,4-dideoxy-beta-D-glucopyranose
    {"EAG","NAG",{"C1","C2","C3","C4","C5","O5"}}, // 2-aminoethyl 2-acetamido-2-deoxy-beta-D-glucopyranoside
    {"GMT","NAG",{"C1","C2","C3","C4","C5","O5"}}, // (2S)-2-{[2-acetamido-2-deoxy-alpha-D-glucopyranosyl]oxy}butanedioic acid
    {"GN1","NAG",{"C1","C2","C3","C4","C5","O5"}}, // 2-acetamido-2-deoxy-1-O-phosphono-alpha-D-glucopyranose
    {"GN4","NAG",{"C1","C2","C3","C4","C5","O5"}}, // 2-acetamido-2-deoxy-4-O-phosphono-beta-D-glucopyranose
    {"GYU","NAG",{"C1","C2","C3","C4","C5","O5"}}, // 2-acetamido-2-deoxy-1-O-(propylcarbamoyl)-alpha-D-glucopyranose
    {"GYV","NAG",{"C1","C2","C3","C4","C5","O5"}}, // 2-acetamido-1-O-carbamoyl-2-deoxy-alpha-D-glucopyranose
    {"LEC","NAG",{"C1","C2","C3","C4","C5","O5"}}, // 4-nitrophenyl 2-acetamido-2-deoxy-beta-D-glucopyranoside
    {"MAG","NAG",{"C1","C2","C3","C4","C5","O5"}}, // methyl 2-acetamido-2-deoxy-beta-D-glucopyranoside
    {"NGS","NAG",{"C1","C2","C3","C4","C5","O5"}}, // 2-acetamido-2-deoxy-6-O-sulfo-beta-D-glucopyranose
    {"NGY","NAG",{"C1","C2","C3","C4","C5","O5"}}, // 2-acetamido-2-deoxy-6-O-sulfo-alpha-D-glucopyranose
    {"NGZ","NAG",{"C1","C2","C3","C4","C5","O5"}}, // 2-acetamido-2-deoxy-alpha-L-glucopyranose
    {"SNG","NAG",{"C1","C2","C3","C4","C5","O5"}}, // methyl 2-acetamido-2-deoxy-1-seleno-beta-D-glucopyranoside
    {"TVD","NAG",{"C1","C2","C3","C4","C5","O5"}}, // N-acetyl-2-(acetylamino)-2-deoxy-beta-D-glucopyranosylamine
    {"TVS","NAG",{"C1","C2","C3","C4","C5","O5"}}, // prop-2-en-1-yl 2-(acetylamino)-2-deoxy-beta-D-glucopyranoside
    {"UDC","NAG",{"C1","C2","C3","C4","C5","O5"}}, // 2-acetamido-3-O-[(2S,3S)-2-carboxy-3,4-dihydroxybutan-2-yl]-2-deoxy-alpha-D-glucopyranose
    {"Z3Q","NAG",{"C1","C2","C3","C4","C5","O5"}}, // 2-azidoethyl 2-acetamido-2-deoxy-beta-D-glucopyranoside
    {"Z4S","NAG",{"C1","C2","C3","C4","C5","O5"}}, // 1,6-anhydro-N-acetyl-beta-D-glucopyranosamine
    // NGA
    {"8EX","NGA",{"C1","C2","C3","C4","C5","O5"}}, // 2-acetamido-2-deoxy-4,6-di-O-sulfo-beta-D-galactopyranose
    {"ASG","NGA",{"C1","C2","C3","C4","C5","O5"}}, // 2-acetamido-2-deoxy-4-O-sulfo-beta-D-galactopyranose
    {"BTG","NGA",{"C1","C2","C3","C4","C5","O5"}}, // ortho-biphenyl-2'-carboxyl N-acetyl-beta-galactosaminoside
    {"MGC","NGA",{"C1","C2","C3","C4","C5","O5"}}, // methyl 2-acetamido-2-deoxy-alpha-D-galactopyranoside
    {"NGK","NGA",{"C1","C2","C3","C4","C5","O5"}}, // 2-acetamido-2-deoxy-4-O-sulfo-alpha-D-galactopyranose
    // PSV
    {"CKP","PSV",{"C2","C3","C4","C5","O5"}}, // 6-O-phosphono-beta-D-psicofuranosonic acid
    {"PUF","PSV",{"C2","C3","C4","C5","O5"}}, // 6-deoxy-alpha-L-psicofuranose
    {"SF6","PSV",{"C2","C3","C4","C5","O5"}}, // alpha-L-psicofuranose
    {"SF9","PSV",{"C2","C3","C4","C5","O5"}}, // beta-L-psicofuranose
    {"TTV","PSV",{"C2","C3","C4","C5","O5"}}, // beta-D-psicofuranose
    // RAM
    {"7CV","RAM",{"C1","C2","C3","C4","C5","O5"}}, // 6-deoxy-2,3-di-O-methyl-alpha-L-mannopyranose
    {"83Y","RAM",{"C1","C2","C3","C4","C5","O5"}}, // 3-O-sulfo-alpha-L-rhamnopyranose
    {"9WJ","RAM",{"C1","C2","C3","C4","C5","O5"}}, // 4-acetamido-4,6-dideoxy-beta-D-mannopyranose
    {"MGS","RAM",{"C1","C2","C3","C4","C5","O5"}}, // methyl 4,6-dideoxy-4-{[(2R)-2,4-dihydroxybutanoyl]amino}-2-O-methyl-alpha-D-mannopyranosid
    {"MRH","RAM",{"C1","C2","C3","C4","C5","O5"}}, // 4-acetamido-4,6-dideoxy-alpha-D-mannopyranose
    {"MRP","RAM",{"C1","C2","C3","C4","C5","O5"}}, // 3-O-methyl-alpha-L-rhamnopyranose
    {"RAO","RAM",{"C1","C2","C3","C4","C5","O5"}}, // methyl 6-deoxy-alpha-L-rhamnopyranoside
    {"RHA","RAM",{"C1","C2","C3","C4","C5","O5"}}, // 6-deoxy-1-O-phosphono-alpha-L-rhamnopyranose
    {"UBH","RAM",{"C1","C2","C3","C4","C5","O5"}}, // 3-O-methyl-alpha-D-rhamnopyranose
    {"UBO","RAM",{"C1","C2","C3","C4","C5","O5"}}, // beta-D-rhamnopyranose
    {"ZCZ","RAM",{"C1","C2","C3","C4","C5","O5"}}, // 4,6-dideoxy-4-{[(2R)-2,4-dihydroxybutanoyl]amino}-2-O-methyl-alpha-D-mannopyranose
    {"ZD0","RAM",{"C1","C2","C3","C4","C5","O5"}}, // methyl 4,6-dideoxy-4-{[(2R)-2,4-dihydroxybutanoyl]amino}-alpha-D-mannopyranoside
    // RIB
    {"1X4","RIB",{"C1","C2","C3","C4","O4"}}, // 2,3-dideoxy-5-O-phosphono-alpha-D-ribofuranose
    {"2DR","RIB",{"C1","C2","C3","C4","O4"}}, // 2-deoxy-beta-D-erythro-pentofuranose
    {"2WP","RIB",{"C1","C2","C3","C4","O4"}}, // S-ribosylhomocysteine
    {"32O","RIB",{"C1","C2","C3","C4","O4"}}, // beta-L-ribofuranose
    {"50A","RIB",{"C1","C2","C3","C4","O4"}}, // 2-deoxy-2-fluoro-5-O-phosphono-alpha-D-ribofuranose
    {"51N","RIB",{"C1","C2","C3","C4","O4"}}, // 5-O-[(R)-hydroxy(phosphonooxy)phosphoryl]-1-O-phosphono-alpha-D-ribofuranose
    {"8GA","RIB",{"C1","C2","C3","C4","O4"}}, // 5-Se-methyl-5-seleno-alpha-D-ribofuranose
    {"8GG","RIB",{"C1","C2","C3","C4","O4"}}, // 5-Se-methyl-5-seleno-beta-D-ribofuranose
    {"BDR","RIB",{"C1","C2","C3","C4","O4"}}, // beta-D-ribofuranose
    {"GRF","RIB",{"C1","C2","C3","C4","O4"}}, // 5-O-phosphono-beta-D-ribofuranosylamine
    {"HSX","RIB",{"C1","C2","C3","C4","O4"}}, // 5-O-phosphono-alpha-D-ribofuranose
    {"ORP","RIB",{"C1","C2","C3","C4","O4"}}, // 2-DEOXY-5-PHOSPHONO-RIBOSE
    {"PPC","RIB",{"C1","C2","C3","C4","O4"}}, // 1-O-[(R)-hydroxy(phosphonomethyl)phosphoryl]-5-O-phosphono-alpha-D-ribofuranose
    {"PRP","RIB",{"C1","C2","C3","C4","O4"}}, // 1-O-pyrophosphono-5-O-phosphono-alpha-D-ribofuranose
    {"R1P","RIB",{"C1","C2","C3","C4","O4"}}, // 1-O-phosphono-alpha-D-ribofuranose
    {"RI2","RIB",{"C1","C2","C3","C4","O4"}}, // 1,5-di-O-phosphono-alpha-D-ribofuranose
    {"RP3","RIB",{"C1","C2","C3","C4","O4"}}, // 3-deoxy-5-O-phosphono-beta-D-ribofuranose
    {"RP5","RIB",{"C1","C2","C3","C4","O4"}}, // 5-O-phosphono-beta-D-ribofuranose
    {"SR1","RIB",{"C1","C2","C3","C4","O4"}}, // 5-S-methyl-5-thio-alpha-D-ribofuranose
    {"Z6J","RIB",{"C1","C2","C3","C4","O4"}}, // alpha-L-ribofuranose
    // RIP
    {"0MK","RIP",{"C1","C2","C3","C4","C5","O5"}}, // beta-L-ribopyranose
    {"YYM","RIP",{"C1","C2","C3","C4","C5","O5"}}, // alpha-D-ribopyranose
    {"Z4V","RIP",{"C1","C2","C3","C4","C5","O5"}}, // 4-thio-beta-L-ribopyranose
    // SDY
    {"A5C","SDY",{"C1","C2","C3","C4","O4"}}, // alpha-L-talofuranose
    {"DR4","SDY",{"C1","C2","C3","C4","C5","O5"}}, // METHYL 9-(BETA-D-TALOPYRANOSYLOXY)NONANOATE
    {"HSJ","SDY",{"C1","C2","C3","C4","C5","O5"}}, // octyl beta-L-talopyranoside
    {"MQT","SDY",{"C1","C2","C3","C4","C5","O5"}}, // methyl 2-O-acetyl-3-O-(4-methylbenzoyl)-beta-D-talopyranoside
    {"TWJ","SDY",{"C1","C2","C3","C4","C5","O5"}}, // 1-thio-beta-D-talopyranose
    // SHD
    {"6GR","SHD",{"C1","C2","C3","C4","C5","O5"}}, // 2-(alpha-L-altropyranosyloxy)benzoic acid
    {"HSG","SHD",{"C1","C2","C3","C4","C5","O5"}}, // octyl alpha-L-altropyranoside
    {"TUG","SHD",{"C1","C2","C3","C4","C5","O5"}}, // 3,4-di-O-sulfo-alpha-D-altropyranose
    {"TWA","SHD",{"C1","C2","C3","C4","C5","O5"}}, // 2,3,4-tri-O-sulfo-beta-D-altropyranose
    {"ZEL","SHD",{"C1","C2","C3","C4","C5","O5"}}, // methyl beta-D-altropyranoside
    // SIA
    {"0H0","SIA",{"C2","C3","C4","C5","C6","O6"}}, // Carbohydrate component from a pentavalent N-acetylneuraminic acid conjugate
    {"49A","SIA",{"C2","C3","C4","C5","C6","O6"}}, // 4,9-AMINO-2,4-DEOXY-2,3-DEHYDRO-N-ACETYL-NEURAMINIC ACID
    {"4AM","SIA",{"C2","C3","C4","C5","C6","O6"}}, // 4-AMINO-2-DEOXY-2,3-DEHYDRO-N-ACETYL-NEURAMINIC ACID
    {"9AM","SIA",{"C2","C3","C4","C5","C6","O6"}}, // 9-AMINO-2-DEOXY-2,3-DEHYDRO-N-ACETYL-NEURAMINIC ACID
    {"CNP","SIA",{"C2","C3","C4","C5","C6","O6"}}, // 2-propenyl-N-acetyl-neuraminic acid
    {"DAN","SIA",{"C2","C3","C4","C5","C6","O6"}}, // 2-DEOXY-2,3-DEHYDRO-N-ACETYL-NEURAMINIC ACID
    {"MNA","SIA",{"C2","C3","C4","C5","C6","O6"}}, // 2-O-methyl-5-N-acetyl-alpha-D-neuraminic acid
    // SOE
    {"UEA","SOE",{"C2","C3","C4","C5","O5"}}, // beta-D-sorbofuranose
    // T6T
    {"TGK","T6T",{"C2","C3","C4","C5","C6","O6"}}, // 1-deoxy-beta-L-tagatopyranose
    {"TGY","T6T",{"C2","C3","C4","C5","C6","O6"}}, // 1-deoxy-alpha-D-tagatopyranose
    // X1X
    {"X0X","X1X",{"C1","C2","C3","C4","C5","O5"}}, // beta-D-talopyranuronic acid
    // X6X
    {"1GN","X6X",{"C1","C2","C3","C4","C5","O5"}}, // 2-amino-2-deoxy-beta-D-galactopyranose
    {"EEN","X6X",{"C1","C2","C3","C4","C5","O5"}}, // 2-deoxy-2-[(difluoroacetyl)amino]-alpha-D-galactopyranose
    {"EEQ","X6X",{"C1","C2","C3","C4","C5","O5"}}, // 2-deoxy-2-[(fluoroacetyl)amino]-alpha-D-galactopyranose
    {"SIZ","X6X",{"C1","C2","C3","C4","C5","O5"}}, // 2-deoxy-2-[(difluoroacetyl)amino]-beta-D-galactopyranose
    {"V71","X6X",{"C1","C2","C3","C4","C5","O5"}}, // (1R,2R,3S,4R,6S)-4,6-diamino-2,3-dihydroxycyclohexyl 2,6-diamino-2,4,6-trideoxy-4-fluoro-a
    // XYS
    {"07E","XYS",{"C1","C2","C3","C4","C5","O5"}}, // (3S)-3-hydroxybutyl beta-D-xylopyranoside
    {"6MJ","XYS",{"C1","C2","C3","C4","C5","O5"}}, // methyl beta-D-xylopyranoside
    {"A1ID6","XYS",{"C1","C2","C3","C4","C5","O5"}}, // 1-fluoro-D-xylopyranose
    {"BXF","XYS",{"C1","C2","C3","C4","C5","O5"}}, // 2-deoxy-2-fluoro-beta-D-xylopyranose
    {"C3X","XYS",{"C1","C2","C3","C4","C5","O5"}}, // (2R)-oxiran-2-ylmethyl beta-D-xylopyranoside
    {"C4X","XYS",{"C1","C2","C3","C4","C5","O5"}}, // 3,4-EPOXYBUTYL-BETA-D-XYLOSIDE
    {"C5X","XYS",{"C1","C2","C3","C4","C5","O5"}}, // 3-[(2R)-oxiran-2-yl]propyl beta-D-xylopyranoside
    {"HSY","XYS",{"C1","C2","C3","C4","C5","O5"}}, // alpha-L-xylopyranose
    {"LXC","XYS",{"C1","C2","C3","C4","C5","O5"}}, // beta-L-xylopyranose
    {"TWY","XYS",{"C1","C2","C3","C4","C5","O5"}}, // 4-thio-beta-D-xylopyranose
    {"TXB","XYS",{"C1","C2","C3","C4","C5","O5"}}, // 4-deoxy-4-thio-alpha-D-xylopyranose
    {"WKO","XYS",{"C1","C2","C3","C4","C5","O5"}}, // 2-O-acetyl-beta-D-xylopyranose
    {"WKT","XYS",{"C1","C2","C3","C4","C5","O5"}}, // 3-O-acetyl-beta-D-xylopyranose
    {"X1P","XYS",{"C1","C2","C3","C4","C5","O5"}}, // 1-O-phosphono-alpha-D-xylopyranose
    {"X2F","XYS",{"C1","C2","C3","C4","C5","O5"}}, // 2-deoxy-2-fluoro-alpha-D-xylopyranose
    {"XIL","XYS",{"C1","C2","C3","C4","C5","O5"}}, // (3S,4R)-3-hydroxy-2-oxopiperidin-4-yl beta-D-xylopyranoside
    {"XY6","XYS",{"C1","C2","C3","C4","C5","O5"}}, // 2,3-di-O-sulfo-beta-D-xylopyranose
    {"XY9","XYS",{"C1","C2","C3","C4","C5","O5"}}, // 2,3,4-tri-O-sulfo-beta-D-xylopyranose
    {"XYF","XYS",{"C1","C2","C3","C4","C5","O5"}}, // 5(R)-fluoro-beta-D-xylopyranose
    {"XYZ","XYS",{"C1","C2","C3","C4","O4"}}, // beta-D-xylofuranose
    {"Z4U","XYS",{"C1","C2","C3","C4","C5","O5"}}, // methyl 4-thio-alpha-D-xylopyranoside
    // Z3U
    {"DSR","Z3U",{"C1","C2","C3","C4","C5","O5"}}, // 2,6-dideoxy-4-thio-beta-D-allopyranose
    {"MDA","Z3U",{"C1","C2","C3","C4","C5","O5"}}, // 2,6-dideoxy-3-C-methyl-beta-D-ribo-hexopyranose
    {"RST","Z3U",{"C1","C2","C3","C4","C5","O5"}}, // 3-amino-2,3,6-trideoxy-alpha-L-ribo-hexopyranose
    {"TMR","Z3U",{"C1","C2","C3","C4","C5","O5"}}, // 2,6-dideoxy-4-S-methyl-4-thio-beta-D-ribo-hexopyranose
    // ZCD
    {"4N2","ZCD",{"C1","C2","C3","C4","C5","O5"}}, // beta-L-idopyranose
    {"B9D","ZCD",{"C1","C2","C3","C4","C5","O5"}}, // 5-fluoro-alpha-L-idopyranose
    {"RTG","ZCD",{"C1","C2","C3","C4","C5","O5"}}, // 6-O-phosphono-alpha-L-idopyranose
    {"Z0F","ZCD",{"C1","C2","C3","C4","C5","O5"}}, // alpha-L-idopyranose
};

#endif // GLYCOBLOCKS_ALIASES_H
