
/**
 * Utilities for calculating and comparing residue torsions.
 *
 * All coordinates are in Angstroms.
 * All angles are in degrees.
 *
 * This module is independent of Coot and Moorhen's command centre.
 */
import { libcootApi } from "@/types/libcoot";


export type ChainRamaData = {
    modelNumber: number;
    chainId: string;
    data: libcootApi.RamaDataJS[];
};

export interface GemmiOmegaData {
    chainId: string;
    residueId: number;
    residueName: string;
    nextResidueId: number;
    omega: number | null;
}

export type RamachandranStatus =
    | "new-outlier"
    | "resolved-outlier"
    | "persistent-outlier"
    | "allowed"
    | "unavailable";


export interface TorsionAtom {
    modelNumber: number;
    chainId: string;
    residueId: string;
    residueName: string;
    atomName: string;
    altLoc?: string;
    x: number;
    y: number;
    z: number;
}

export interface ResidueTorsions {
    modelNumber: number;
    chainId: string;
    residueId: string;
    residueName: string;
    phi: number | null;
    psi: number | null;
    omega: number | null;
    tau: number | null;
    chi: Array<number | null>
    isOutlier: boolean | null;
}
export interface TorsionDifference {
    reference: ResidueTorsions;
    comparison: ResidueTorsions;

    phi: number | null;
    psi: number | null;
    omega: number | null;
    tau: number | null;
    chi: Array<number | null>
    ramachandranStatus: RamachandranStatus;
}

type Vec3 = [number, number, number];

interface Residue {
    modelNumber: number;
    chainId: string;
    residueId: string;
    residueName: string;
    atoms: Map<string, Vec3>;
}

export interface TorsionResiduePair {
    referenceResidue: {
        chainId: string;
        residueId: string;
        residueName: string;
    };
    comparisonResidue: {
        chainId: string;
        residueId: string;
        residueName: string;
    };
}

/**
 * Atom-name definitions for standard amino-acid side-chain torsions.
 *
 * Each entry describes the four atoms defining one chi angle.
 */
const CHI_ATOMS: Record<string, string[][]> = {
    ARG: [
        ["N", "CA", "CB", "CG"],
        ["CA", "CB", "CG", "CD"],
        ["CB", "CG", "CD", "NE"],
        ["CG", "CD", "NE", "CZ"],
    ],
    ASN: [
        ["N", "CA", "CB", "CG"],
        ["CA", "CB", "CG", "OD1"],
    ],
    ASP: [
        ["N", "CA", "CB", "CG"],
        ["CA", "CB", "CG", "OD1"],
    ],
    CYS: [["N", "CA", "CB", "SG"]],
    GLN: [
        ["N", "CA", "CB", "CG"],
        ["CA", "CB", "CG", "CD"],
        ["CB", "CG", "CD", "OE1"],
    ],
    GLU: [
        ["N", "CA", "CB", "CG"],
        ["CA", "CB", "CG", "CD"],
        ["CB", "CG", "CD", "OE1"],
    ],
    HIS: [
        ["N", "CA", "CB", "CG"],
        ["CA", "CB", "CG", "ND1"],
    ],
    ILE: [
        ["N", "CA", "CB", "CG1"],
        ["CA", "CB", "CG1", "CD1"],
    ],
    LEU: [
        ["N", "CA", "CB", "CG"],
        ["CA", "CB", "CG", "CD1"],
    ],
    LYS: [
        ["N", "CA", "CB", "CG"],
        ["CA", "CB", "CG", "CD"],
        ["CB", "CG", "CD", "CE"],
        ["CG", "CD", "CE", "NZ"],
    ],
    MET: [
        ["N", "CA", "CB", "CG"],
        ["CA", "CB", "CG", "SD"],
        ["CB", "CG", "SD", "CE"],
    ],
    PHE: [
        ["N", "CA", "CB", "CG"],
        ["CA", "CB", "CG", "CD1"],
    ],
    PRO: [
        ["N", "CA", "CB", "CG"],
        ["CA", "CB", "CG", "CD"],
    ],
    SER: [["N", "CA", "CB", "OG"]],
    THR: [["N", "CA", "CB", "OG1"]],
    TRP: [
        ["N", "CA", "CB", "CG"],
        ["CA", "CB", "CG", "CD1"],
    ],
    TYR: [
        ["N", "CA", "CB", "CG"],
        ["CA", "CB", "CG", "CD1"],
    ],
    VAL: [["N", "CA", "CB", "CG1"]],
};

const PEPTIDE_BOND_MAX_DISTANCE = 2.0;

function subtract(a: Vec3, b: Vec3): Vec3 {
    return [
        a[0] - b[0],
        a[1] - b[1],
        a[2] - b[2],
    ];
}

function dot(a: Vec3, b: Vec3): number {
    return a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
}

function cross(a: Vec3, b: Vec3): Vec3 {
    return [
        a[1] * b[2] - a[2] * b[1],
        a[2] * b[0] - a[0] * b[2],
        a[0] * b[1] - a[1] * b[0],
    ];
}

function length(v: Vec3): number {
    return Math.sqrt(dot(v, v));
}

function distance(a: Vec3, b: Vec3): number {
    return length(subtract(a, b));
}

function normalise(v: Vec3): Vec3 | null {
    const magnitude = length(v);

    if (magnitude < 1e-10) {
        return null;
    }

    return [
        v[0] / magnitude,
        v[1] / magnitude,
        v[2] / magnitude,
    ];
}

export function calculateDihedral(
    p0: Vec3,
    p1: Vec3,
    p2: Vec3,
    p3: Vec3
): number | null {
    const b0 = subtract(p0, p1);
    const b1 = subtract(p2, p1);
    const b2 = subtract(p3, p2);

    const axis = normalise(b1);

    if (!axis) {
        return null;
    }

    const v: Vec3 = [
        b0[0] - dot(b0, axis) * axis[0],
        b0[1] - dot(b0, axis) * axis[1],
        b0[2] - dot(b0, axis) * axis[2],
    ];

    const w: Vec3 = [
        b2[0] - dot(b2, axis) * axis[0],
        b2[1] - dot(b2, axis) * axis[1],
        b2[2] - dot(b2, axis) * axis[2],
    ];

    const x = dot(v, w);
    const y = dot(cross(axis, v), w);

    return Math.atan2(y, x) * (180 / Math.PI);
}

/**
 * Calculate the N-CA-C bond angle.
 */
function calculateBondAngle(
    a: Vec3,
    b: Vec3,
    c: Vec3
): number | null {
    const ba = normalise(subtract(a, b));
    const bc = normalise(subtract(c, b));

    if (!ba || !bc) {
        return null;
    }

    const cosine = Math.max(-1, Math.min(1, dot(ba, bc)));

    return Math.acos(cosine) * (180 / Math.PI);
}

function getAtom(
    residue: Residue,
    atomName: string
): Vec3 | undefined {
    return residue.atoms.get(atomName);
}
function getResidueKey(residue: TorsionAtom): string {
    return [
        residue.modelNumber,
        residue.chainId,
        residue.residueId,
    ].join(":");
}

/**
 * Select one atom per atom name.
 *
 * Blank alternate locations are preferred. Otherwise A is preferred,
 * followed by the first available alternate location.
 *
 * This provides a consistent representative conformer rather than
 * mixing coordinates from arbitrary alternate locations.
 */
function selectResidueAtoms(atoms: TorsionAtom[]): Map<string, Vec3> {
    const candidates = new Map<string, TorsionAtom[]>();

    for (const atom of atoms) {
        const atomName = atom.atomName.trim();
        const existing = candidates.get(atomName) ?? [];

        existing.push(atom);
        candidates.set(atomName, existing);
    }

    const selected = new Map<string, Vec3>();

    for (const [atomName, atomCandidates] of candidates) {
        const chosen = [...atomCandidates].sort((a, b) => {
            const priority = (altLoc?: string) => {
                if (!altLoc || altLoc.trim() === "") return 0;
                if (altLoc.trim() === "A") return 1;
                return 2;
            };

            return priority(a.altLoc) - priority(b.altLoc);
        })[0];

        selected.set(atomName, [chosen.x, chosen.y, chosen.z]);
    }

    return selected;
}

/**
 * Group atoms into residues and select a representative conformer.
 */
function groupResidues(atoms: TorsionAtom[]): Residue[] {
    const groups = new Map<string, TorsionAtom[]>();

    for (const atom of atoms) {
        const key = getResidueKey(atom);
        const existing = groups.get(key) ?? [];

        existing.push(atom);
        groups.set(key, existing);
    }

    const residues: Residue[] = [];

    for (const residueAtoms of groups.values()) {
        const first = residueAtoms[0];

        residues.push({
            modelNumber: first.modelNumber,
            chainId: first.chainId,
            residueId: first.residueId,
            residueName: first.residueName,
            atoms: selectResidueAtoms(residueAtoms),
        });
    }

    return residues.sort((a, b) =>
        a.modelNumber - b.modelNumber ||
        a.chainId.localeCompare(b.chainId) ||
        Number(a.residueId) - Number(b.residueId)
    );
}

function hasPeptideBond(
    current: Residue,
    next: Residue
): boolean {
    const carbon = getAtom(current, "C");
    const nitrogen = getAtom(next, "N");

    if (!carbon || !nitrogen) {
        return false;
    }

    return distance(carbon, nitrogen) < PEPTIDE_BOND_MAX_DISTANCE;
}

/**
 * Calculate torsions for a set of atoms.
 *
 * Phi, psi and Ramachandran outlier status are taken from
 * Moorhen's existing Ramachandran validation results.
 * Omega, tau and chi are calculated from the supplied coordinates.
 *
 * Ramachandran data is matched using model, chain, residue number
 * 
 */
export const calculateResidueTorsions = (
    atoms: TorsionAtom[],
    ramaData: ChainRamaData[],
    omegaData: GemmiOmegaData[]
): ResidueTorsions[] => {
    const residues = groupResidues(atoms);

    const ramaByKey = new Map(
        ramaData.flatMap(({ modelNumber, chainId, data }) =>
            data.map(residue => [
                `${modelNumber}:${chainId}:${Number(residue.seqNum)}`,
                residue,
            ] as const)
        )
    );
    const omegaByKey = new Map(
        omegaData.map(residue => [
            `${residue.chainId}:${residue.residueId}`,
            residue.omega,
        ])
    );

    const results: ResidueTorsions[] = [];

    for (let i = 0; i < residues.length; i++) {
        const current = residues[i];
        const next = residues[i + 1];

        const sameNextChain = next &&
            next.modelNumber === current.modelNumber &&
            next.chainId === current.chainId;

        const connectedToNext = sameNextChain &&
            hasPeptideBond(current, next);

        const n = getAtom(current, "N");
        const ca = getAtom(current, "CA");
        const c = getAtom(current, "C");

        const tau = n && ca && c
            ? calculateBondAngle(n, ca, c)
            : null;

        const omegaKey =
            `${current.chainId}:${Number(current.residueId)}`;

        const omega = omegaByKey.get(omegaKey) ?? null;

        const ramaKey: `${number}:${string}:${number}` =
            `${current.modelNumber}:${current.chainId}:${Number(current.residueId)}`;

        const ramaResidue = ramaByKey.get(ramaKey);

        const phi = ramaResidue?.phi ?? null;
        const psi = ramaResidue?.psi ?? null;
        const isOutlier = ramaResidue?.isOutlier ?? null;

        const chiDefinitions = CHI_ATOMS[current.residueName] ?? [];

        const chi = chiDefinitions.map(atomNames => {
            const positions = atomNames.map(name =>
                getAtom(current, name)
            );

            if (positions.some(position => !position)) {
                return null;
            }

            return calculateDihedral(
                positions[0]!,
                positions[1]!,
                positions[2]!,
                positions[3]!
            );
        });

        results.push({
            modelNumber: current.modelNumber,
            chainId: current.chainId,
            residueId: current.residueId,
            residueName: current.residueName,
            phi,
            psi,
            omega,
            tau,
            chi,
            isOutlier,
        });
    }

    return results;
};
/**
 * Return the smallest signed angular difference:
 *
 * comparison - reference
 *
 * Result is in the range [-180, 180].
 */
export function calculateAngularDifference(
    reference: number,
    comparison: number
): number {
    return ((comparison - reference + 540) % 360) - 180;
}

function compareNullableAngles(
    reference: number | null,
    comparison: number | null
): number | null {
    if (reference === null || comparison === null) {
        return null;
    }

    return calculateAngularDifference(reference, comparison);
}

function compareRamachandranStatus(
    reference: boolean | null,
    comparison: boolean | null
): RamachandranStatus {
    if (reference === null || comparison === null) {
        return "unavailable";
    }

    if (!reference && !comparison) {
        return "allowed";
    }

    if (!reference && comparison) {
        return "new-outlier";
    }

    if (reference && !comparison) {
        return "resolved-outlier";
    }

    return "persistent-outlier";
}

/**
 * Match residues between two torsion datasets and calculate
 * their angular differences.
 *
 * The model number is deliberately excluded from matching:
 * the reference and comparison may be different models or
 * different molecules.
 */
export function compareResidueTorsions(
    reference: ResidueTorsions[],
    comparison: ResidueTorsions[],
    residuePairs: TorsionResiduePair[]
): TorsionDifference[] {

    const getKey = (residue: {
        chainId: string;
        residueId: string;
    }) => [
        residue.chainId,
        residue.residueId,
    ].join(":");

    const referenceByKey = new Map(
        reference.map(residue => [getKey(residue), residue])
    );

    const comparisonByKey = new Map(
        comparison.map(residue => [getKey(residue), residue])
    );

    const differences: TorsionDifference[] = [];

    for (const pair of residuePairs) {
        const referenceResidue = referenceByKey.get(
            getKey(pair.referenceResidue)
        );

        const comparisonResidue = comparisonByKey.get(
            getKey(pair.comparisonResidue)
        );

        if (!referenceResidue || !comparisonResidue) {
            continue;
        }

        const chiCount = Math.max(
            referenceResidue.chi.length,
            comparisonResidue.chi.length
        );

        const chi = Array.from({ length: chiCount }, (_, i) =>
            compareNullableAngles(
                referenceResidue.chi[i] ?? null,
                comparisonResidue.chi[i] ?? null
            )
        );

        differences.push({
            reference: referenceResidue,
            comparison: comparisonResidue,

            phi: compareNullableAngles(
                referenceResidue.phi,
                comparisonResidue.phi
            ),
            psi: compareNullableAngles(
                referenceResidue.psi,
                comparisonResidue.psi
            ),
            omega: compareNullableAngles(
                referenceResidue.omega,
                comparisonResidue.omega
            ),
            tau: compareNullableAngles(
                referenceResidue.tau,
                comparisonResidue.tau
            ),
            chi,
            ramachandranStatus: compareRamachandranStatus(
                referenceResidue.isOutlier,
                comparisonResidue.isOutlier
),
        });
    }

    return differences;
}
