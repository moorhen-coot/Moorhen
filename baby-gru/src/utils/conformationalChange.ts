import { moorhen } from "@/types/moorhen";
import {
    calculateResidueTorsions,
    compareResidueTorsions,
    type TorsionAtom,
    type TorsionResiduePair,
    type ChainRamaData,
    type GemmiOmegaData,
} from "@/utils/torsionAnalysis";
import { fetchRamachandranDataForModel } from "@/components/validation/MoorhenRamachandran";

/**
 * Utilities for calculating conformational changes between
 * two models in a Moorhen molecule.
 *
 * All coordinates are in Angstroms.
 *
 * Model B is aligned onto model A:
 *
 *     alignedB = R * B + t
 *
 * Displacements are then calculated as:
 *
 *     displacement = alignedB - A
 */

export type Vector3 = [number, number, number]
export type Matrix3 = [
    [number, number, number],
    [number, number, number],
    [number, number, number]
]

export type AlignmentMode = "all" | "backbone" | "region"

/**
 * Normalised atom representation.
 *
 * Moorhen AtomInfo objects will be converted to this representation
 * before performing the calculations.
 */
export interface ConformationalAtom {
    modelNumber: number
    chainId: string
    residueId: string
    residueName: string
    atomName: string
    altLoc: string
    element: string
    position: Vector3
}

export function convertAtomInfo(
    atom: moorhen.AtomInfo,
    modelNumber?: number
): ConformationalAtom {

    const atomModelNumber = Number(String(atom.mol_name))

    return {
        modelNumber: modelNumber ?? (
            Number.isFinite(atomModelNumber) ? atomModelNumber : 1
        ),
        chainId: String(atom.chain_id),
        residueId: String(atom.res_no),
        residueName: String(atom.res_name),
        atomName: String(atom.name),
        altLoc: atom.has_altloc ? String(atom.alt_loc) : "",
        element: String(atom.element),
        position: [atom.x, atom.y, atom.z]
    }
}

/**
 * Identifies an atom independently of its position in an atom array.
 */
export interface ConformationalAtomKey {
    chainId: string
    residueId: string
    residueName: string
    atomName: string
    altLoc: string
}

/**
 * Atom correspondence between structures A and B.
 */
export interface ResidueKey {
    chainId: string;
    residueId: string;
    residueName: string;
}

export interface AtomCorrespondence {
    referenceAtom: ConformationalAtomKey;
    comparisonAtom: ConformationalAtomKey;
}

export interface ChainSelectionPair {
    chainA: string;
    chainB: string;
}

export interface ResidueCorrespondence {
    referenceResidue: ResidueKey;
    comparisonResidue: ResidueKey;
    identical: boolean;
    atomCorrespondences: AtomCorrespondence[];
}

export interface MatchedAtom {
    key: ConformationalAtomKey;
    comparisonKey: ConformationalAtomKey;
    atomA: ConformationalAtom;
    atomB: ConformationalAtom;
}

/**
 * Structural alignment information.
 */
export interface StructuralAlignment {
    method: "horn-quaternion"
    mode: AlignmentMode

    rotation: Matrix3
    translation: Vector3

    rmsd: number
    matchedAtomCount: number
}

/**
 * Stored displacement for an individual atom.
 */
export interface AtomDisplacement {
    // The reference-side key is used for reporting and matching the
    // transformation to a new target structure.
    key: ConformationalAtomKey;
    comparisonKey?: ConformationalAtomKey;
    referencePosition: Vector3;
    displacement: Vector3;
}
export interface TorsionChange {
    referenceResidue: ResidueKey;
    comparisonResidue: ResidueKey;
    phi: number | null;
    psi: number | null;
    omega: number | null;
}
/**
 * Complete conformational change from A to B.
 */
export interface ConformationalChange {
    uniqueId: string
    format: "moorhen-conformational-change"
    version: 1 | 2

    name: string

    source: {
        structureName: string
        modelNumber: number
    }

    target: {
        structureName: string
        modelNumber: number
    }

    alignment: StructuralAlignment

    // Displacements across the complete molecular correspondence.
    displacements: AtomDisplacement[]

    // Complete coordinates used for subsequent structural comparison.
    referenceAtoms: ConformationalAtom[]
    alignedAtoms: ConformationalAtom[]

    // Atoms used to calculate the original alignment.
    alignmentAtomKeys: ConformationalAtomKey[];
    alignmentComparisonAtomKeys?: ConformationalAtomKey[];
    torsionChanges: TorsionChange[];
}

/**
 * Options controlling the alignment.
 *
 * For region mode, alignmentAtomKeys identifies the atoms
 * that should contribute to the alignment RMSD.
 *
 * Displacements are still calculated for all matched atoms.
 */
export interface ConformationalChangeOptions {
    name?: string;
    alignmentMode: AlignmentMode;

    ramaDataA: ChainRamaData[];
    ramaDataB: ChainRamaData[];
    omegaDataA: GemmiOmegaData[];
    omegaDataB: GemmiOmegaData[];
    // Atom keys from the reference structure (A).
    alignmentAtomKeys?: string[];

    // Atom keys from the comparison structure (B).
    alignmentAtomKeysB?: string[];

    // Full model coordinates are retained for applying the saved transform.
    referenceAtoms?: ConformationalAtom[];
    comparisonAtoms?: ConformationalAtom[];
    alignmentCorrespondenceAtomsA?: ConformationalAtom[];
    alignmentCorrespondenceAtomsB?: ConformationalAtom[];

    alignmentChainPairs?: ChainSelectionPair[];
}   

export interface AnalysisSelection {
    label: string;
    atomKeysA: string[];
    atomKeysB: string[];
}

export interface AnalysisSelectionRmsd {
    label: string;
    matchedAtomCount: number;
    rmsd: number;
}

export interface ConformationalAnalysisOptions {
    analysisAtomKeys?: string[];
    analysisAtomKeysB?: string[];

    analysisCorrespondenceAtomsA?: ConformationalAtom[];
    analysisCorrespondenceAtomsB?: ConformationalAtom[];

    analysisChainPairs?: ChainSelectionPair[];

    // The individual selections supplied by the card.
    // These are evaluated against the same atom correspondence
    // and alignment as the overall analysis.
    analysisSelections?: AnalysisSelection[];
}

export interface ConformationalAnalysis {
    overallRmsd: number;
    matchedAtomCount: number;
    selectionRmsds: AnalysisSelectionRmsd[];

    residueCorrespondences: ResidueCorrespondence[];

    correspondenceSummary: {
        matchedResidues: number;
        identicalResidues: number;
        substitutedResidues: number;
        matchedAtoms: number;
        selectedAtomsA: number;
        selectedAtomsB: number;
        unmatchedResiduesA: number;
        unmatchedResiduesB: number;
    };
}

export function getAtomKey(
    atom: Pick<
        ConformationalAtom,
        "chainId" | "residueId" | "residueName" | "atomName" | "altLoc"
    >
): string {
    return JSON.stringify([
        atom.chainId,
        atom.residueId,
        atom.residueName,
        atom.atomName,
        atom.altLoc
    ]);
}


interface ResidueRecord {
    chainId: string;
    residueId: string;
    residueName: string;
    sequenceCode: string;
}

interface ResiduePair {
    residueA: ResidueRecord;
    residueB: ResidueRecord;
}

interface ChainPair {
    chainA: string;
    chainB: string;
    identity: number;
    residuePairs: ResiduePair[];
}

function getResidueKey(residue: ResidueRecord): string {
    return JSON.stringify([
        residue.chainId,
        residue.residueId,
        residue.residueName
    ]);
}

const aminoAcidCodes: Record<string, string> = {
    ALA: "A", ARG: "R", ASN: "N", ASP: "D",
    CYS: "C", GLN: "Q", GLU: "E", GLY: "G",
    HIS: "H", ILE: "I", LEU: "L", LYS: "K",
    MET: "M", PHE: "F", PRO: "P", SER: "S",
    THR: "T", TRP: "W", TYR: "Y", VAL: "V",
    MSE: "M"
};

function getChainResidues(
    atoms: ConformationalAtom[],
    chainId: string
): ResidueRecord[] {
    const residues = new Map<string, ResidueRecord>();

    for (const atom of atoms) {
        if (atom.chainId !== chainId) continue;
        const residueCode = aminoAcidCodes[atom.residueName.trim().toUpperCase()];
        // Sequence correspondence is protein-focused. Waters and arbitrary
        // ligands must not become artificial runs of X residues.
        if (!residueCode) continue;

        const residue: ResidueRecord = {
            chainId: atom.chainId,
            residueId: atom.residueId,
            residueName: atom.residueName,
            sequenceCode: residueCode
        };

        const key = getResidueKey(residue);

        if (!residues.has(key)) {
            residues.set(key, residue);
        }
    }

    return Array.from(residues.values());
}

/**
 * Global Needleman-Wunsch sequence alignment.
 *
 * Returns corresponding residue indices and sequence identity.
 */
function alignResidueSequences(
    residuesA: ResidueRecord[],
    residuesB: ResidueRecord[]
): {
    pairs: Array<[number, number]>;
    identity: number;
} {
    const sequenceA = residuesA.map(residue => residue.sequenceCode);
    const sequenceB = residuesB.map(residue => residue.sequenceCode);

    const matchScore = 2;
    const mismatchScore = -1;
    const gapScore = -2;

    const rows = sequenceA.length + 1;
    const columns = sequenceB.length + 1;

    const scores = Array.from(
        { length: rows },
        () => Array<number>(columns).fill(0)
    );

    for (let i = 1; i < rows; i++) {
        scores[i][0] = i * gapScore;
    }

    for (let j = 1; j < columns; j++) {
        scores[0][j] = j * gapScore;
    }

    for (let i = 1; i < rows; i++) {
        for (let j = 1; j < columns; j++) {
            const diagonal =
                scores[i - 1][j - 1] +
                (sequenceA[i - 1] === sequenceB[j - 1]
                    ? matchScore
                    : mismatchScore);

            const up = scores[i - 1][j] + gapScore;
            const left = scores[i][j - 1] + gapScore;

            scores[i][j] = Math.max(diagonal, up, left);
        }
    }

    const pairs: Array<[number, number]> = [];

    let i = sequenceA.length;
    let j = sequenceB.length;

    let identical = 0;
    let aligned = 0;

    while (i > 0 || j > 0) {
        if (
            i > 0 &&
            j > 0 &&
            scores[i][j] ===
                scores[i - 1][j - 1] +
                (sequenceA[i - 1] === sequenceB[j - 1]
                    ? matchScore
                    : mismatchScore)
        ) {
            pairs.push([i - 1, j - 1]);

            if (sequenceA[i - 1] === sequenceB[j - 1]) {
                identical++;
            }

            aligned++;
            i--;
            j--;
        } else if (
            i > 0 &&
            scores[i][j] === scores[i - 1][j] + gapScore
        ) {
            i--;
        } else {
            j--;
        }
    }

    pairs.reverse();

    return {
        pairs,
        identity: aligned > 0 ? identical / aligned : 0
    };
}

/**
 * Automatically pair selected chains by sequence similarity.
 *
 * Each chain can only be assigned once.
 */
function buildChainCorrespondence(
    atomsA: ConformationalAtom[],
    atomsB: ConformationalAtom[],
    explicitChainPairs?: ChainSelectionPair[]
): ChainPair[] {
    if (explicitChainPairs?.length) {
        return explicitChainPairs.map(({ chainA, chainB }) => {
            const residuesA = getChainResidues(atomsA, chainA);
            const residuesB = getChainResidues(atomsB, chainB);
            if (!residuesA.length || !residuesB.length) {
                throw new Error(`Could not find protein residues for selected chain pair ${chainA} → ${chainB}.`);
            }
            const aligned = alignResidueSequences(residuesA, residuesB);
            return {
                chainA,
                chainB,
                identity: aligned.identity,
                residuePairs: aligned.pairs.map(([indexA, indexB]) => ({
                    residueA: residuesA[indexA],
                    residueB: residuesB[indexB]
                }))
            };
        });
    }

    const chainIdsA = Array.from(
        new Set(atomsA.map(atom => atom.chainId))
    ).sort();

    const chainIdsB = Array.from(
        new Set(atomsB.map(atom => atom.chainId))
    ).sort();

    const residuesA = new Map(
        chainIdsA.map(chain => [
            chain,
            getChainResidues(atomsA, chain)
        ])
    );

    const residuesB = new Map(
        chainIdsB.map(chain => [
            chain,
            getChainResidues(atomsB, chain)
        ])
    );

    const candidates: Array<{
        chainA: string;
        chainB: string;
        identity: number;
        residuePairs: ResiduePair[];
    }> = [];

    for (const chainA of chainIdsA) {
        for (const chainB of chainIdsB) {
            const sequenceAlignment = alignResidueSequences(
                residuesA.get(chainA)!,
                residuesB.get(chainB)!
            );

            const residuePairs = sequenceAlignment.pairs.map(
                ([indexA, indexB]) => ({
                    residueA: residuesA.get(chainA)![indexA],
                    residueB: residuesB.get(chainB)![indexB]
                })
            );

            candidates.push({
                chainA,
                chainB,
                identity: sequenceAlignment.identity,
                residuePairs
            });
        }
    }

    candidates.sort((a, b) =>
        b.identity - a.identity ||
        Number(b.chainA === b.chainB) - Number(a.chainA === a.chainB) ||
        a.chainA.localeCompare(b.chainA) ||
        a.chainB.localeCompare(b.chainB)
    );

    const usedChainsA = new Set<string>();
    const usedChainsB = new Set<string>();
    const correspondence: ChainPair[] = [];

    for (const candidate of candidates) {
        if (
            usedChainsA.has(candidate.chainA) ||
            usedChainsB.has(candidate.chainB)
        ) {
            continue;
        }

        if (candidate.identity < 0.15) {
            continue;
        }

        usedChainsA.add(candidate.chainA);
        usedChainsB.add(candidate.chainB);

        correspondence.push(candidate);
    }

    if (correspondence.length === 0) {
        throw new Error(
            "Could not establish chain correspondence using sequence similarity."
        );
    }

    return correspondence;
}

/**
 * Check whether an atom belongs to the protein backbone.
 */
function isBackboneAtom(atom: ConformationalAtom): boolean {
    return ["N", "CA", "C", "O"].includes(
        atom.atomName.trim().toUpperCase()
    )
}


/**
 * Match residues by sequence alignment, then match shared atom names within
 * each residue pair. Residue names and residue numbering are deliberately
 * not part of the correspondence test: substitutions and renumbering are
 * expected in real structure comparisons.
 */
export function matchAtoms(
    atomsA: ConformationalAtom[],
    atomsB: ConformationalAtom[],
    explicitChainPairs?: ChainSelectionPair[]
): { matchedAtoms: MatchedAtom[]; residueCorrespondences: ResidueCorrespondence[]; unmatchedResiduesA: number; unmatchedResiduesB: number } {
    const chainPairs = buildChainCorrespondence(atomsA, atomsB, explicitChainPairs);
    const matchedAtoms: MatchedAtom[] = [];
    const residueCorrespondences: ResidueCorrespondence[] = [];
    const pairedResiduesA = new Set<string>();
    const pairedResiduesB = new Set<string>();

    const toResidueKey = (residue: ResidueRecord): ResidueKey => ({
        chainId: residue.chainId,
        residueId: residue.residueId,
        residueName: residue.residueName
    });
    const toAtomKey = (atom: ConformationalAtom): ConformationalAtomKey => ({
        chainId: atom.chainId,
        residueId: atom.residueId,
        residueName: atom.residueName,
        atomName: atom.atomName,
        altLoc: atom.altLoc
    });

    for (const chainPair of chainPairs) {
        for (const { residueA, residueB } of chainPair.residuePairs) {
            const residueKeyA = getResidueKey(residueA);
            const residueKeyB = getResidueKey(residueB);
            pairedResiduesA.add(residueKeyA);
            pairedResiduesB.add(residueKeyB);

            const residueAtomsA = atomsA.filter(atom =>
                atom.chainId === residueA.chainId &&
                atom.residueId === residueA.residueId &&
                atom.residueName === residueA.residueName
            );
            const residueAtomsB = atomsB.filter(atom =>
                atom.chainId === residueB.chainId &&
                atom.residueId === residueB.residueId &&
                atom.residueName === residueB.residueName
            );

            const atomsBMap = new Map<string, ConformationalAtom>();
            for (const atom of residueAtomsB) {
                const atomName = atom.atomName.trim().toUpperCase();
                const atomKey = JSON.stringify([atomName, atom.altLoc]);
                if (!atomsBMap.has(atomKey)) atomsBMap.set(atomKey, atom);
            }

            const atomCorrespondences: AtomCorrespondence[] = [];
            for (const atomA of residueAtomsA) {
                const atomKey = JSON.stringify([
                    atomA.atomName.trim().toUpperCase(),
                    atomA.altLoc
                ]);
                const atomB = atomsBMap.get(atomKey);
                if (!atomB) continue;

                const referenceAtom = toAtomKey(atomA);
                const comparisonAtom = toAtomKey(atomB);
                atomCorrespondences.push({ referenceAtom, comparisonAtom });
                matchedAtoms.push({
                    key: referenceAtom,
                    comparisonKey: comparisonAtom,
                    atomA,
                    atomB
                });
            }

            residueCorrespondences.push({
                referenceResidue: toResidueKey(residueA),
                comparisonResidue: toResidueKey(residueB),
                identical: residueA.residueName.trim().toUpperCase() === residueB.residueName.trim().toUpperCase(),
                atomCorrespondences
            });
        }
    }

    if (matchedAtoms.length === 0) {
        throw new Error("No corresponding atoms were found between structures A and B.");
    }

    const allResiduesA = new Set(atomsA
        .filter(atom => Boolean(aminoAcidCodes[atom.residueName.trim().toUpperCase()]))
        .map(atom => JSON.stringify([atom.chainId, atom.residueId, atom.residueName])));
    const allResiduesB = new Set(atomsB
        .filter(atom => Boolean(aminoAcidCodes[atom.residueName.trim().toUpperCase()]))
        .map(atom => JSON.stringify([atom.chainId, atom.residueId, atom.residueName])));

    return {
        matchedAtoms,
        residueCorrespondences,
        unmatchedResiduesA: Math.max(0, allResiduesA.size - pairedResiduesA.size),
        unmatchedResiduesB: Math.max(0, allResiduesB.size - pairedResiduesB.size)
    };
}

/**
 * Calculate the centroid of a set of coordinates.
 */
function calculateCentroid(
    coordinates: Vector3[]
): Vector3 {

    if (coordinates.length === 0) {
        throw new Error("Cannot calculate centroid of an empty coordinate set.")
    }

    const centroid: Vector3 = [0, 0, 0]

    for (const position of coordinates) {
        centroid[0] += position[0]
        centroid[1] += position[1]
        centroid[2] += position[2]
    }

    return centroid.map(
        coordinate => coordinate / coordinates.length
    ) as Vector3
}


/**
 * Calculate the dot product of two vectors.
 */
function dot(a: Vector3, b: Vector3): number {
    return (
        a[0] * b[0] +
        a[1] * b[1] +
        a[2] * b[2]
    )
}


/**
 * Subtract two vectors.
 */
function subtract(a: Vector3, b: Vector3): Vector3 {
    return [
        a[0] - b[0],
        a[1] - b[1],
        a[2] - b[2]
    ]
}


/**
 * Apply a rotation matrix to a coordinate.
 *
 * Uses column-vector convention:
 *
 *     result = R * position
 */
function rotateVector(
    rotation: Matrix3,
    position: Vector3
): Vector3 {

    return [
        rotation[0][0] * position[0] +
        rotation[0][1] * position[1] +
        rotation[0][2] * position[2],

        rotation[1][0] * position[0] +
        rotation[1][1] * position[1] +
        rotation[1][2] * position[2],

        rotation[2][0] * position[0] +
        rotation[2][1] * position[1] +
        rotation[2][2] * position[2]
    ]
}


/**
 * Calculate the eigenvector corresponding to the largest
 * eigenvalue of a symmetric 4x4 matrix using Jacobi rotations.
 *
 * Used to obtain the optimal rotation quaternion.
 */
function largestEigenvectorSymmetric4(
    input: number[][]
): number[] {

    const A = input.map(row => [...row])

    const V = [
        [1, 0, 0, 0],
        [0, 1, 0, 0],
        [0, 0, 1, 0],
        [0, 0, 0, 1]
    ]

    for (let iteration = 0; iteration < 100; iteration++) {

        let p = 0
        let q = 1
        let max = Math.abs(A[p][q])

        for (let i = 0; i < 4; i++) {
            for (let j = i + 1; j < 4; j++) {
                if (Math.abs(A[i][j]) > max) {
                    max = Math.abs(A[i][j])
                    p = i
                    q = j
                }
            }
        }

        if (max < 1e-12) {
            break
        }

        const theta = 0.5 * Math.atan2(
            2 * A[p][q],
            A[q][q] - A[p][p]
        )

        const c = Math.cos(theta)
        const s = Math.sin(theta)

        const app = A[p][p]
        const aqq = A[q][q]
        const apq = A[p][q]

        A[p][p] = c * c * app - 2 * s * c * apq + s * s * aqq
        A[q][q] = s * s * app + 2 * s * c * apq + c * c * aqq

        A[p][q] = 0
        A[q][p] = 0

        for (let k = 0; k < 4; k++) {
            if (k !== p && k !== q) {
                const akp = A[k][p]
                const akq = A[k][q]

                A[k][p] = c * akp - s * akq
                A[p][k] = A[k][p]

                A[k][q] = s * akp + c * akq
                A[q][k] = A[k][q]
            }
        }

        for (let k = 0; k < 4; k++) {
            const vkp = V[k][p]
            const vkq = V[k][q]

            V[k][p] = c * vkp - s * vkq
            V[k][q] = s * vkp + c * vkq
        }
    }

    let largestIndex = 0

    for (let i = 1; i < 4; i++) {
        if (A[i][i] > A[largestIndex][largestIndex]) {
            largestIndex = i
        }
    }

    const eigenvector = V.map(row => row[largestIndex])

    const norm = Math.sqrt(
        eigenvector.reduce((sum, value) => sum + value * value, 0)
    )

    return eigenvector.map(value => value / norm)
}


/**
 * Calculate the optimal rigid-body rotation and translation
 * to superpose moving coordinates onto reference coordinates.
 *
 * Uses Horn's quaternion formulation of least-squares
 * rigid-body superposition.
 *
 * This is mathematically equivalent to the Kabsch solution.
 */
export function calculateAlignment(
    reference: Vector3[],
    moving: Vector3[]
    ): StructuralAlignment {

    if (reference.length !== moving.length || reference.length < 3) {
        throw new Error("At least three corresponding coordinates are required.")
    }

    const hasNonCollinearPoints = (points: Vector3[]): boolean => {
        const origin = points[0];
        let firstVector: Vector3 | null = null;
        for (let i = 1; i < points.length; i++) {
            const candidate = subtract(points[i], origin);
            if (Math.hypot(...candidate) > 1e-6) {
                firstVector = candidate;
                break;
            }
        }
        if (!firstVector) return false;
        for (let i = 1; i < points.length; i++) {
            const candidate = subtract(points[i], origin);
            const cross: Vector3 = [
                firstVector[1] * candidate[2] - firstVector[2] * candidate[1],
                firstVector[2] * candidate[0] - firstVector[0] * candidate[2],
                firstVector[0] * candidate[1] - firstVector[1] * candidate[0]
            ];
            if (Math.hypot(...cross) > 1e-6) return true;
        }
        return false;
    };

    if (!hasNonCollinearPoints(reference) || !hasNonCollinearPoints(moving)) {
        throw new Error("The alignment selection must contain at least three non-collinear corresponding atoms.");
    }

    const centroidReference = calculateCentroid(reference)
    const centroidMoving = calculateCentroid(moving)

    const P = moving.map(position =>
        subtract(position, centroidMoving)
    )

    const Q = reference.map(position =>
        subtract(position, centroidReference)
    )

    // Cross-covariance matrix.
    const S = Array.from(
        { length: 3 },
        () => [0, 0, 0]
    )

    for (let i = 0; i < P.length; i++) {
        for (let j = 0; j < 3; j++) {
            for (let k = 0; k < 3; k++) {
                S[j][k] += P[i][j] * Q[i][k]
            }
        }
    }

    const [
        sxx, sxy, sxz,
        syx, syy, syz,
        szx, szy, szz
    ] = [
        S[0][0], S[0][1], S[0][2],
        S[1][0], S[1][1], S[1][2],
        S[2][0], S[2][1], S[2][2]
    ]

    // Horn's symmetric 4x4 quaternion matrix.
    const N = [
        [
            sxx + syy + szz,
            syz - szy,
            szx - sxz,
            sxy - syx
        ],
        [
            syz - szy,
            sxx - syy - szz,
            sxy + syx,
            szx + sxz
        ],
        [
            szx - sxz,
            sxy + syx,
            -sxx + syy - szz,
            syz + szy
        ],
        [
            sxy - syx,
            szx + sxz,
            syz + szy,
            -sxx - syy + szz
        ]
    ]

    // Quaternion is [w, x, y, z].
    const [w, x, y, z] = largestEigenvectorSymmetric4(N)

    const rotation: Matrix3 = [
        [
            1 - 2 * (y * y + z * z),
            2 * (x * y - z * w),
            2 * (x * z + y * w)
        ],
        [
            2 * (x * y + z * w),
            1 - 2 * (x * x + z * z),
            2 * (y * z - x * w)
        ],
        [
            2 * (x * z - y * w),
            2 * (y * z + x * w),
            1 - 2 * (x * x + y * y)
        ]
    ]

    // Translation to move the rotated structure onto the reference.
    const rotatedCentroid = rotateVector(
        rotation,
        centroidMoving
    )

    const translation = subtract(
        centroidReference,
        rotatedCentroid
    )

    // Calculate RMSD after superposition.
    let squaredError = 0

    for (let i = 0; i < reference.length; i++) {
        const aligned = rotateVector(rotation, moving[i])

        const transformed: Vector3 = [
            aligned[0] + translation[0],
            aligned[1] + translation[1],
            aligned[2] + translation[2]
        ]

        const difference = subtract(reference[i], transformed)

        squaredError += dot(difference, difference)
    }

    return {
        method: "horn-quaternion",
        mode: "all",
        rotation,
        translation,
        rmsd: Math.sqrt(squaredError / reference.length),
        matchedAtomCount: reference.length
    }
}

/**
 * Apply a saved conformational change to a new target structure.
 *
 * The original reference coordinates are aligned onto the new
 * target structure. The saved displacement vectors are then
 * rotated into the target structure's coordinate frame.
 */
export function applyConformationalChange(
    transformation: ConformationalChange,
    targetAtoms: ConformationalAtom[]
): ConformationalAtom[] {
    // Map the saved reference structure onto the target by sequence and
    // shared atom identity. This permits different chain IDs and residue
    // numbering in the target model.
    const targetMapping = matchAtoms(transformation.referenceAtoms, targetAtoms).matchedAtoms;
    const targetByReferenceKey = new Map<string, ConformationalAtom>();
    for (const pair of targetMapping) {
        targetByReferenceKey.set(getAtomKey(pair.atomA), pair.atomB);
    }

    const referencePositions: Vector3[] = [];
    const targetPositions: Vector3[] = [];
    for (const key of transformation.alignmentAtomKeys) {
        const referenceKey = JSON.stringify([
            key.chainId, key.residueId, key.residueName,
            key.atomName, key.altLoc
        ]);
        const referenceAtom = transformation.referenceAtoms.find(atom =>
            getAtomKey(atom) === referenceKey
        );
        const targetAtom = targetByReferenceKey.get(referenceKey);
        if (!referenceAtom || !targetAtom) continue;
        referencePositions.push(referenceAtom.position);
        targetPositions.push(targetAtom.position);
    }

    if (referencePositions.length < 3) {
        throw new Error(
            "Fewer than three corresponding alignment atoms were found in the target model."
        );
    }

    // Align the stored reference coordinates onto the new target model.
    const alignment = calculateAlignment(targetPositions, referencePositions);
    const displacementByReferenceKey = new Map(
        transformation.displacements.map(item => [
            JSON.stringify([
                item.key.chainId, item.key.residueId, item.key.residueName,
                item.key.atomName, item.key.altLoc
            ]), item
        ])
    );

    const displacementByTargetKey = new Map<string, AtomDisplacement>();
    for (const [referenceKey, targetAtom] of targetByReferenceKey) {
        const displacement = displacementByReferenceKey.get(referenceKey);
        if (displacement) {
            displacementByTargetKey.set(getAtomKey(targetAtom), displacement);
        }
    }

    return targetAtoms.map(atom => {
        const displacement = displacementByTargetKey.get(getAtomKey(atom));
        if (!displacement) return atom;

        const rotatedDisplacement = rotateVector(
            alignment.rotation,
            displacement.displacement
        );
        return {
            ...atom,
            position: [
                atom.position[0] + rotatedDisplacement[0],
                atom.position[1] + rotatedDisplacement[1],
                atom.position[2] + rotatedDisplacement[2]
            ] as Vector3
        };
    });
}

/**
 * c a conformational change from structure A to structure B.
 *
 * Structure B is aligned onto structure A.
 *
 * The alignment selection and displacement selection are
 * deliberately independent.
 */
export function createConformationalChange(
    atomsA: ConformationalAtom[],
    atomsB: ConformationalAtom[],
    sourceName: string,
    targetName: string,
    options: ConformationalChangeOptions
): ConformationalChange {

    // ---------------------------------------------------------
    // 1. Calculate the alignment using the requested selection.
    // ---------------------------------------------------------

    const alignmentA = options.alignmentCorrespondenceAtomsA ?? atomsA;
    const alignmentB = options.alignmentCorrespondenceAtomsB ?? atomsB;

    const alignmentCorrespondence = matchAtoms(
        alignmentA,
        alignmentB,
        options.alignmentChainPairs
    );

    let alignmentAtoms = alignmentCorrespondence.matchedAtoms;

    if (options.alignmentMode === "backbone") {
        alignmentAtoms = alignmentAtoms.filter(({ atomA }) =>
            isBackboneAtom(atomA)
        );
    } else if (options.alignmentMode === "region") {
        if (
            !options.alignmentAtomKeys?.length ||
            !options.alignmentAtomKeysB?.length
        ) {
            throw new Error(
                "Region alignment requires atom selections from both structures."
            );
        }

        const selectedA = new Set(options.alignmentAtomKeys);
        const selectedB = new Set(options.alignmentAtomKeysB);

        alignmentAtoms = alignmentAtoms.filter(({ atomA, atomB }) =>
            selectedA.has(getAtomKey(atomA)) &&
            selectedB.has(getAtomKey(atomB))
        );
    }

    if (alignmentAtoms.length < 3) {
        throw new Error(
            "Fewer than three corresponding atoms are available for alignment. Check the alignment chain pair and selection."
        );
    }

    const alignment = calculateAlignment(
        alignmentAtoms.map(({ atomA }) => atomA.position),
        alignmentAtoms.map(({ atomB }) => atomB.position)
    );

    alignment.mode = options.alignmentMode;


    // ---------------------------------------------------------
    // 2. Establish correspondence across the complete molecules.
    // ---------------------------------------------------------

    // This deliberately does not use the alignment selection or
    // analysis selection. Every corresponding atom in the complete
    // structures contributes to the saved transformation.

    const transformationCorrespondence = matchAtoms(
        atomsA,
        atomsB
    );

    if (transformationCorrespondence.matchedAtoms.length === 0) {
        throw new Error(
            "No corresponding atoms were found between the complete structures."
        );
    }


    // ---------------------------------------------------------
    // 3. Calculate displacements for every corresponding atom.
    // ---------------------------------------------------------

    const displacements: AtomDisplacement[] =
        transformationCorrespondence.matchedAtoms.map(
            ({ key, comparisonKey, atomA, atomB }) => {

                const rotatedB = rotateVector(
                    alignment.rotation,
                    atomB.position
                );

                const alignedB: Vector3 = [
                    rotatedB[0] + alignment.translation[0],
                    rotatedB[1] + alignment.translation[1],
                    rotatedB[2] + alignment.translation[2]
                ];

                return {
                    key: { ...key },
                    comparisonKey: { ...comparisonKey },
                    referencePosition: [...atomA.position] as Vector3,
                    displacement: subtract(
                        alignedB,
                        atomA.position
                    )
                };
            }
        );


    // ---------------------------------------------------------
    // 4. Retain complete reference and aligned comparison models.
    // ---------------------------------------------------------

    const referenceAtoms = atomsA.map(atom => ({
        ...atom,
        position: [...atom.position] as Vector3
    }));

    const alignedAtoms = atomsB.map(atom => {
        const rotated = rotateVector(
            alignment.rotation,
            atom.position
        );

        return {
            ...atom,
            position: [
                rotated[0] + alignment.translation[0],
                rotated[1] + alignment.translation[1],
                rotated[2] + alignment.translation[2]
            ] as Vector3
        };
    });


    // ---------------------------------------------------------
    // 5. Calculate backbone torsion changes.
    // ---------------------------------------------------------

    const toTorsionAtoms = (
            atoms: ConformationalAtom[]
        ): TorsionAtom[] => atoms.map(atom => ({
            modelNumber: atom.modelNumber,
            chainId: atom.chainId,
            residueId: atom.residueId,
            residueName: atom.residueName,
            atomName: atom.atomName,
            altLoc: atom.altLoc,
            x: atom.position[0],
            y: atom.position[1],
            z: atom.position[2],
        }));

    const referenceTorsions = calculateResidueTorsions(
        toTorsionAtoms(referenceAtoms),
        options.ramaDataA,
        options.omegaDataA
    );

    const comparisonTorsions = calculateResidueTorsions(
        toTorsionAtoms(alignedAtoms),
        options.ramaDataB,
        options.omegaDataB
    );

        const torsionResiduePairs: TorsionResiduePair[] =
            transformationCorrespondence.residueCorrespondences.map(
                ({ referenceResidue, comparisonResidue }) => ({
                    referenceResidue: {
                        chainId: referenceResidue.chainId,
                        residueId: referenceResidue.residueId,
                        residueName: referenceResidue.residueName,
                    },
                    comparisonResidue: {
                        chainId: comparisonResidue.chainId,
                        residueId: comparisonResidue.residueId,
                        residueName: comparisonResidue.residueName,
                    },
                })
            );

        const torsionDifferences = compareResidueTorsions(
            referenceTorsions,
            comparisonTorsions,
            torsionResiduePairs
        );

        const torsionChanges: TorsionChange[] = torsionDifferences.map(
            difference => ({
                referenceResidue: {
                    chainId: difference.reference.chainId,
                    residueId: difference.reference.residueId,
                    residueName: difference.reference.residueName,
                },
                comparisonResidue: {
                    chainId: difference.comparison.chainId,
                    residueId: difference.comparison.residueId,
                    residueName: difference.comparison.residueName,
                },
                phi: difference.phi,
                psi: difference.psi,
                omega: difference.omega,
            })
        );


    // ---------------------------------------------------------
    // 6. Return the saved transformation.
    // ---------------------------------------------------------

    return {
        format: "moorhen-conformational-change",
        version: 2,
        uniqueId: crypto.randomUUID(),

        name: options.name ?? `${sourceName} to ${targetName}`,

        source: {
            structureName: sourceName,
            modelNumber: atomsA[0].modelNumber
        },

        target: {
            structureName: targetName,
            modelNumber: atomsB[0].modelNumber
        },

        alignment,
        

        displacements,

        referenceAtoms,
        alignedAtoms,
        torsionChanges,

        // These keys describe the actual alignment selection.
        // They are used when reproducing the alignment against
        // another target structure.
        alignmentAtomKeys: alignmentAtoms.map(({ atomA }) => ({
            chainId: atomA.chainId,
            residueId: atomA.residueId,
            residueName: atomA.residueName,
            atomName: atomA.atomName,
            altLoc: atomA.altLoc
        })),

        alignmentComparisonAtomKeys: alignmentAtoms.map(({ atomB }) => ({
            chainId: atomB.chainId,
            residueId: atomB.residueId,
            residueName: atomB.residueName,
            atomName: atomB.atomName,
            altLoc: atomB.altLoc
        })),
    };
}

export function analyseConformationalChange(
    transformation: ConformationalChange,
    atomsA: ConformationalAtom[],
    atomsB: ConformationalAtom[],
    options: ConformationalAnalysisOptions
): ConformationalAnalysis {

    const analysisA =
        options.analysisCorrespondenceAtomsA ?? atomsA;

    const analysisB =
        options.analysisCorrespondenceAtomsB ?? atomsB;

    const analysisCorrespondence = matchAtoms(
        analysisA,
        analysisB,
        options.analysisChainPairs
    );

    let analysisAtoms = analysisCorrespondence.matchedAtoms;

    // Apply the independently selected analysis regions.
    if (
        options.analysisAtomKeys?.length ||
        options.analysisAtomKeysB?.length
    ) {
        if (
            !options.analysisAtomKeys?.length ||
            !options.analysisAtomKeysB?.length
        ) {
            throw new Error(
                "Analysis selection must be provided for both structures."
            );
        }

        const selectedA = new Set(options.analysisAtomKeys);
        const selectedB = new Set(options.analysisAtomKeysB);

        analysisAtoms = analysisAtoms.filter(({ atomA, atomB }) =>
            selectedA.has(getAtomKey(atomA)) &&
            selectedB.has(getAtomKey(atomB))
        );
    }

    if (analysisAtoms.length === 0) {
        throw new Error(
            "The analysis selections contain no corresponding atoms. Check the selected analysis chains and their sequence correspondence."
        );
    }

    // Calculate analysis displacements using the already saved
    // alignment. No new structural alignment is performed here.
    const displacements: AtomDisplacement[] =
        analysisAtoms.map(({ key, comparisonKey, atomA, atomB }) => {

            const rotatedB = rotateVector(
                transformation.alignment.rotation,
                atomB.position
            );

            const alignedB: Vector3 = [
                rotatedB[0] + transformation.alignment.translation[0],
                rotatedB[1] + transformation.alignment.translation[1],
                rotatedB[2] + transformation.alignment.translation[2]
            ];

            return {
                key: { ...key },
                comparisonKey: { ...comparisonKey },
                referencePosition: [...atomA.position] as Vector3,
                displacement: subtract(alignedB, atomA.position)
            };
        });

    const calculateRmsd = (
        selectedDisplacements: AtomDisplacement[]
    ): number => {
        if (selectedDisplacements.length === 0) {
            return 0;
        }

        const squaredError = selectedDisplacements.reduce(
            (sum, item) =>
                sum + dot(item.displacement, item.displacement),
            0
        );

        return Math.sqrt(
            squaredError / selectedDisplacements.length
        );
    };

    const overallRmsd = calculateRmsd(displacements);

    // Calculate RMSD for each individual selection supplied by the card.
    // Only matched atom pairs belonging to both sides of that selection
    // contribute to its RMSD.
    const selectionRmsds: AnalysisSelectionRmsd[] =
        (options.analysisSelections ?? []).map(selection => {
            const selectedKeysA = new Set(selection.atomKeysA);
            const selectedKeysB = new Set(selection.atomKeysB);

            const selectedDisplacements = displacements.filter(item =>
                selectedKeysA.has(getAtomKey(item.key)) &&
                selectedKeysB.has(getAtomKey(item.comparisonKey ?? item.key))
            );

            return {
                label: selection.label,
                matchedAtomCount: selectedDisplacements.length,
                rmsd: calculateRmsd(selectedDisplacements)
            };
        });

    // Calculate residue correspondence statistics for this analysis.
    const residueKeyFromAtom = (atom: ConformationalAtom) =>
        JSON.stringify([
            atom.chainId,
            atom.residueId,
            atom.residueName
        ]);

    const analysisResidueKeysA = new Set(
        analysisAtoms.map(({ atomA }) =>
            residueKeyFromAtom(atomA)
        )
    );

    const analysisResidueKeysB = new Set(
        analysisAtoms.map(({ atomB }) =>
            residueKeyFromAtom(atomB)
        )
    );

    const selectedResidueKeysA = new Set(
        (
            options.analysisAtomKeys ??
            analysisAtoms.map(({ atomA }) => getAtomKey(atomA))
        )
            .map(key => {
                const atom = analysisA.find(
                    candidate => getAtomKey(candidate) === key
                );

                return atom ? residueKeyFromAtom(atom) : null;
            })
            .filter((key): key is string => key !== null)
    );

    const selectedResidueKeysB = new Set(
        (
            options.analysisAtomKeysB ??
            analysisAtoms.map(({ atomB }) => getAtomKey(atomB))
        )
            .map(key => {
                const atom = analysisB.find(
                    candidate => getAtomKey(candidate) === key
                );

                return atom ? residueKeyFromAtom(atom) : null;
            })
            .filter((key): key is string => key !== null)
    );

    const analysisResiduePairs =
        analysisCorrespondence.residueCorrespondences.filter(item =>
            analysisResidueKeysA.has(
                JSON.stringify([
                    item.referenceResidue.chainId,
                    item.referenceResidue.residueId,
                    item.referenceResidue.residueName
                ])
            )
        );

    const identicalResidues = analysisResiduePairs.filter(
        item => item.identical
    ).length;

    const matchedResidues = analysisResidueKeysA.size;

    return {
        overallRmsd,
        matchedAtomCount: displacements.length,
        selectionRmsds,

        residueCorrespondences:
            analysisCorrespondence.residueCorrespondences,

        correspondenceSummary: {
            matchedResidues,
            identicalResidues,
            substitutedResidues:
                analysisResiduePairs.length - identicalResidues,
            matchedAtoms: displacements.length,

            selectedAtomsA:
                options.analysisAtomKeys?.length ?? displacements.length,

            selectedAtomsB:
                options.analysisAtomKeysB?.length ?? displacements.length,

            unmatchedResiduesA: Math.max(
                0,
                selectedResidueKeysA.size - analysisResidueKeysA.size
            ),

            unmatchedResiduesB: Math.max(
                0,
                selectedResidueKeysB.size - analysisResidueKeysB.size
            )
        }
    };
}

export function updatePdbCoordinates(
    pdbString: string,
    transformedAtoms: ConformationalAtom[]
): string {
    const atomsByKey = new Map<string, ConformationalAtom>();

    for (const atom of transformedAtoms) {
        const key = getAtomKey(atom);

        if (atomsByKey.has(key)) {
            throw new Error(`Duplicate atom identifier in transformed structure: ${key}`);
        }

        atomsByKey.set(key, atom);
    }

    const matchedKeys = new Set<string>();

    const updatedLines = pdbString.split(/\r?\n/).map(line => {
        const recordName = line.substring(0, 6).trim();

        if (recordName !== "ATOM" && recordName !== "HETATM") {
            return line;
        }

        const atom: ConformationalAtom = {
            modelNumber: 1,
            chainId: line.substring(21, 22).trim(),
            residueId: line.substring(22, 26).trim(),
            residueName: line.substring(17, 20).trim(),
            atomName: line.substring(12, 16).trim(),
            altLoc: line.substring(16, 17).trim(),
            element: line.substring(76, 78).trim(),
            position: [
                Number(line.substring(30, 38)),
                Number(line.substring(38, 46)),
                Number(line.substring(46, 54))
            ]
        };

        const key = getAtomKey(atom);
        const transformedAtom = atomsByKey.get(key);

        if (!transformedAtom) {
            return line;
        }

        matchedKeys.add(key);

        const [x, y, z] = transformedAtom.position;

        if (![x, y, z].every(Number.isFinite)) {
            throw new Error(`Invalid transformed coordinates for atom: ${key}`);
        }

        const formatCoordinate = (value: number): string => {
            const formatted = value.toFixed(3);

            if (formatted.length > 8) {
                throw new Error(`Coordinate exceeds PDB field width for atom: ${key}`);
            }

            return formatted.padStart(8, " ");
        };

        return (
            line.substring(0, 30) +
            formatCoordinate(x) +
            formatCoordinate(y) +
            formatCoordinate(z) +
            line.substring(54)
        );
    });
        console.log("[PDB update] Matching diagnostics:", {
        transformedAtomCount: transformedAtoms.length,
        uniqueTransformedKeys: atomsByKey.size,
        matchedKeys: matchedKeys.size,
        unmatchedKeys: atomsByKey.size - matchedKeys.size,
        transformedChains: [...new Set(transformedAtoms.map(atom => atom.chainId))],
        unmatchedExamples: Array.from(atomsByKey.entries())
            .filter(([key]) => !matchedKeys.has(key))
            .slice(0, 20)
            .map(([key, atom]) => ({
                key,
                chainId: atom.chainId,
                residueId: atom.residueId,
                residueName: atom.residueName,
                atomName: atom.atomName,
                altLoc: atom.altLoc
            }))
    });
    if (matchedKeys.size !== atomsByKey.size) {
        throw new Error(
            `Only ${matchedKeys.size} of ${atomsByKey.size} transformed atoms were found in the PDB structure.`
        );
    }
    console.log("PDB coordinate update diagnostics:", {
    transformedAtomCount: atomsByKey.size,
    matchedAtomCount: matchedKeys.size,
    unmatchedCount: atomsByKey.size - matchedKeys.size,
    unmatchedExamples: Array.from(atomsByKey.entries())
        .filter(([key]) => !matchedKeys.has(key))
        .slice(0, 10)
        .map(([key, atom]) => ({
            key,
            chainId: atom.chainId,
            residueId: atom.residueId,
            residueName: atom.residueName,
            atomName: atom.atomName,
            altLoc: atom.altLoc
        }))
});

    return updatedLines.join("\n");
}

export function updateMmcifCoordinates(
    mmcifString: string,
    transformedAtoms: ConformationalAtom[]
): string {
    const atomsByKey = new Map<string, ConformationalAtom>();

    for (const atom of transformedAtoms) {
        const key = getAtomKey(atom);

        if (atomsByKey.has(key)) {
            throw new Error(
                `Duplicate atom identifier in transformed structure: ${key}`
            );
        }

        atomsByKey.set(key, atom);
    }

    const lines = mmcifString.split(/\r?\n/);

    // Find the atom_site loop and its column definitions.
    const atomSiteStart = lines.findIndex(line =>
        line.trim() === "loop_" &&
        lines.slice(lines.indexOf(line) + 1).some(next =>
            next.trim().startsWith("_atom_site.")
        )
    );

    if (atomSiteStart === -1) {
        throw new Error("Could not find the _atom_site loop in mmCIF.");
    }

    let headerStart = atomSiteStart + 1;
    while (
        headerStart < lines.length &&
        !lines[headerStart].trim().startsWith("_atom_site.")
    ) {
        headerStart++;
    }

    const headers: string[] = [];
    let dataStart = headerStart;

    while (
        dataStart < lines.length &&
        lines[dataStart].trim().startsWith("_atom_site.")
    ) {
        headers.push(lines[dataStart].trim());
        dataStart++;
    }

    const column = (name: string): number => {
        const index = headers.indexOf(`_atom_site.${name}`);

        if (index === -1) {
            throw new Error(
                `Required mmCIF column _atom_site.${name} was not found.`
            );
        }

        return index;
    };

    // These are the identifiers corresponding to ConformationalAtom.
    const chainIndex = column("auth_asym_id");
    const residueIndex = column("auth_seq_id");
    const residueNameIndex = column("label_comp_id");
    const atomNameIndex = column("label_atom_id");
    const altLocIndex = column("label_alt_id");

    const xIndex = column("Cartn_x");
    const yIndex = column("Cartn_y");
    const zIndex = column("Cartn_z");

    // Tokenise a CIF data row, preserving quoted values.
    const parseRow = (line: string): string[] => {
        const values: string[] = [];
        const regex = /("(?:[^"]|"")*"|'(?:[^']|'')*'|\S+)/g;

        let match: RegExpExecArray | null;

        while ((match = regex.exec(line)) !== null) {
            let value = match[0];

            if (
                (value.startsWith('"') && value.endsWith('"')) ||
                (value.startsWith("'") && value.endsWith("'"))
            ) {
                value = value.slice(1, -1);
            }

            values.push(value);
        }

        return values;
    };

    const normalise = (value: string): string =>
        value === "." || value === "?" ? "" : value;

    const matchedKeys = new Set<string>();

    for (let i = dataStart; i < lines.length; i++) {
        const line = lines[i].trim();

        // The atom_site loop ends at the next CIF control line.
        if (
            !line ||
            line.startsWith("#") ||
            line === "loop_" ||
            line.startsWith("_") ||
            line.startsWith("data_") ||
            line.startsWith("save_")
        ) {
            if (line.startsWith("#") || line === "loop_" ||
                line.startsWith("data_") || line.startsWith("save_")) {
                break;
            }

            continue;
        }

        const fields = parseRow(line);

        if (fields.length !== headers.length) {
            continue;
        }

        const atom: ConformationalAtom = {
            modelNumber: 1,
            chainId: normalise(fields[chainIndex]),
            residueId: normalise(fields[residueIndex]),
            residueName: normalise(fields[residueNameIndex]),
            atomName: normalise(fields[atomNameIndex]),
            altLoc: normalise(fields[altLocIndex]),
            element: "",
            position: [
                Number(fields[xIndex]),
                Number(fields[yIndex]),
                Number(fields[zIndex])
            ]
        };

        const key = getAtomKey(atom);
        const transformedAtom = atomsByKey.get(key);

        if (!transformedAtom) {
            continue;
        }

        matchedKeys.add(key);

        const [x, y, z] = transformedAtom.position;

        if (![x, y, z].every(Number.isFinite)) {
            throw new Error(
                `Invalid transformed coordinates for atom: ${key}`
            );
        }

        fields[xIndex] = x.toFixed(3);
        fields[yIndex] = y.toFixed(3);
        fields[zIndex] = z.toFixed(3);

        // Replace only the coordinate values in the original row.
        // This preserves the original spacing and all other fields.
        const replacements = [
            { index: xIndex, value: fields[xIndex] },
            { index: yIndex, value: fields[yIndex] },
            { index: zIndex, value: fields[zIndex] }
        ].sort((a, b) => b.index - a.index);

        let updatedLine = lines[i];

        // Locate tokens in the original line, accounting for quoted fields.
        const tokenRegex = /("(?:[^"]|"")*"|'(?:[^']|'')*'|\S+)/g;
        const matches = Array.from(updatedLine.matchAll(tokenRegex));

        for (const replacement of replacements) {
            const token = matches[replacement.index];

            if (!token || token.index === undefined) {
                throw new Error("Could not locate mmCIF coordinate field.");
            }

            updatedLine =
                updatedLine.substring(0, token.index) +
                replacement.value +
                updatedLine.substring(token.index + token[0].length);
        }

        lines[i] = updatedLine;
    }

    console.log("[mmCIF update] Matching diagnostics:", {
        transformedAtomCount: transformedAtoms.length,
        uniqueTransformedKeys: atomsByKey.size,
        matchedKeys: matchedKeys.size,
        unmatchedKeys: atomsByKey.size - matchedKeys.size,
        transformedChains: [
            ...new Set(transformedAtoms.map(atom => atom.chainId))
        ]
    });

    if (matchedKeys.size !== atomsByKey.size) {
        const unmatched = Array.from(atomsByKey.entries())
            .filter(([key]) => !matchedKeys.has(key))
            .slice(0, 20)
            .map(([key, atom]) => ({
                key,
                chainId: atom.chainId,
                residueId: atom.residueId,
                residueName: atom.residueName,
                atomName: atom.atomName,
                altLoc: atom.altLoc
            }));

        console.error("[mmCIF update] Unmatched atoms:", unmatched);

        throw new Error(
            `Only ${matchedKeys.size} of ${atomsByKey.size} transformed atoms were found in the mmCIF structure.`
        );
    }

    return lines.join("\n");
}
