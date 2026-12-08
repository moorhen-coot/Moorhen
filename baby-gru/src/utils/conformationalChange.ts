import { moorhen } from "@/types/moorhen";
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
export interface MatchedAtom {
    key: ConformationalAtomKey
    atomA: ConformationalAtom
    atomB: ConformationalAtom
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
    key: ConformationalAtomKey
    referencePosition: Vector3
    displacement: Vector3
}

/**
 * Complete conformational change from A to B.
 */
export interface ConformationalChange {
    uniqueId: string
    format: "moorhen-conformational-change"
    version: 1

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
    overallRmsd: number

    displacements: AtomDisplacement[]

    alignmentAtomKeys: ConformationalAtomKey[];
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
    name?: string

    alignmentMode: AlignmentMode

    alignmentAtomKeys?: string[]
}


export function getAtomKey(atom: ConformationalAtom): string {
    return JSON.stringify([
        atom.chainId,
        atom.residueId,
        atom.residueName,
        atom.atomName,
        atom.altLoc
    ])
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
 * Match corresponding atoms between structures A and B.
 *
 * At this stage, matching requires equivalent structural
 * identifiers in both structures.
 */
export function matchAtoms(
        atomsA: ConformationalAtom[],
        atomsB: ConformationalAtom[]
    ): MatchedAtom[] {

    // Check that structure A doesn't contain duplicate atom identifiers.
    const atomsAKeys = new Set<string>()

    for (const atom of atomsA) {
        const key = getAtomKey(atom)

        if (atomsAKeys.has(key)) {
            throw new Error(`Duplicate atom identifier in structure A: ${key}`)
        }

        atomsAKeys.add(key)
    }

    // Build a lookup of atoms in structure B.
    const atomsBMap = new Map<string, ConformationalAtom>()

    for (const atom of atomsB) {
        const key = getAtomKey(atom)

        if (atomsBMap.has(key)) {
            throw new Error(`Duplicate atom identifier in structure B: ${key}`)
        }

        atomsBMap.set(key, atom)
    }

    const matchedAtoms: MatchedAtom[] = []

    for (const atomA of atomsA) {
        const key = getAtomKey(atomA)
        const atomB = atomsBMap.get(key)

        if (!atomB) {
            continue
        }

        matchedAtoms.push({
            key: {
                chainId: atomA.chainId,
                residueId: atomA.residueId,
                residueName: atomA.residueName,
                atomName: atomA.atomName,
                altLoc: atomA.altLoc
            },
            atomA,
            atomB
        })
    }

    if (matchedAtoms.length === 0) {
        throw new Error("No corresponding atoms were found between structures A and B.")
    }

    return matchedAtoms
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

    const targetAtomsByKey = new Map<string, ConformationalAtom>();

    for (const atom of targetAtoms) {
        const key = getAtomKey(atom);

        if (targetAtomsByKey.has(key)) {
            throw new Error(`Duplicate atom identifier in target structure: ${key}`);
        }

        targetAtomsByKey.set(key, atom);
    }

    const displacementsByKey = new Map(
        transformation.displacements.map(displacement => [
            JSON.stringify([
                displacement.key.chainId,
                displacement.key.residueId,
                displacement.key.residueName,
                displacement.key.atomName,
                displacement.key.altLoc
            ]),
            displacement
        ])
    );

    // Reconstruct the original reference coordinates and match
    // them against the selected target structure.
    const referencePositions: Vector3[] = [];
    const targetPositions: Vector3[] = [];

    for (const key of transformation.alignmentAtomKeys) {
        const atomKey = JSON.stringify([
            key.chainId,
            key.residueId,
            key.residueName,
            key.atomName,
            key.altLoc
        ]);

        const displacement = displacementsByKey.get(atomKey);
        const targetAtom = targetAtomsByKey.get(atomKey);

        if (!displacement || !targetAtom) {
            continue;
        }

        referencePositions.push(displacement.referencePosition);
        targetPositions.push(targetAtom.position);
    }

    if (referencePositions.length < 3) {
        throw new Error(
            "Fewer than three corresponding alignment atoms were found in the target model."
        );
    }

    // Align the original reference structure onto the new target.
    const alignment = calculateAlignment(
        targetPositions,
        referencePositions
    );

    // Apply the transformed displacement vectors to matching atoms.
    return targetAtoms.map(atom => {
        const displacement = displacementsByKey.get(getAtomKey(atom));

        if (!displacement) {
            return atom;
        }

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
 * Create a conformational change from structure A to structure B.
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

    const matchedAtoms = matchAtoms(atomsA, atomsB)

    let alignmentAtoms = matchedAtoms

    if (options.alignmentMode === "backbone") {
        alignmentAtoms = matchedAtoms.filter(({ atomA }) =>
            isBackboneAtom(atomA)
        )
    }

    if (options.alignmentMode === "region") {

        if (!options.alignmentAtomKeys?.length) {
            throw new Error(
                "Region alignment requires alignmentAtomKeys."
            )
        }

        const selectedKeys = new Set(options.alignmentAtomKeys)

        alignmentAtoms = matchedAtoms.filter(({ atomA }) =>
            selectedKeys.has(getAtomKey(atomA))
        )
    }

    if (alignmentAtoms.length < 3) {
        throw new Error(
            "Insufficient corresponding atoms for structural alignment."
        )
    }

    const alignment = calculateAlignment(
        alignmentAtoms.map(({ atomA }) => atomA.position),
        alignmentAtoms.map(({ atomB }) => atomB.position)
    )

    alignment.mode = options.alignmentMode

    // Calculate displacement vectors for ALL matched atoms,
    // not just the atoms used for alignment.
    const displacements: AtomDisplacement[] = matchedAtoms.map(
        ({ key, atomA, atomB }) => {

            const rotatedB = rotateVector(
                alignment.rotation,
                atomB.position
            )

            const alignedB: Vector3 = [
                rotatedB[0] + alignment.translation[0],
                rotatedB[1] + alignment.translation[1],
                rotatedB[2] + alignment.translation[2]
            ]

            return {
                key: { ...key },
                referencePosition: [...atomA.position] as Vector3,
                displacement: subtract(
                    alignedB,
                    atomA.position
                )
            }
        }
    )
    // Calculate RMSD across ALL matched atoms after applying
    // the alignment transformation determined by the selected atoms.
    const overallSquaredError = displacements.reduce(
        (sum, { displacement }) =>
            sum + dot(displacement, displacement),
        0
    )

    const overallRmsd = Math.sqrt(
        overallSquaredError / displacements.length
    )
    return {
        format: "moorhen-conformational-change",
        version: 1,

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
        overallRmsd,
        displacements,
        alignmentAtomKeys: alignmentAtoms.map(({ key }) => ({ ...key })),
        uniqueId: crypto.randomUUID(),
    }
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

    if (matchedKeys.size !== atomsByKey.size) {
        throw new Error(
            `Only ${matchedKeys.size} of ${atomsByKey.size} transformed atoms were found in the PDB structure.`
        );
    }

    return updatedLines.join("\n");
}