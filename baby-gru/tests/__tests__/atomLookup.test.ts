import { ATOM_LOOKUP_REACH, IDENTITY_OP, type SymmetryOp, makeAtomLookup } from "../../src/utils/atomLookup";

type Vec3 = [number, number, number];

const atom = (x: number, y: number, z: number) => ({ x, y, z });

/** P 21 21 21, as gemmi gives it. */
const P212121: SymmetryOp[] = [
    IDENTITY_OP,
    { rot: [-1, 0, 0, 0, -1, 0, 0, 0, 1], tran: [0.5, 0, 0.5] },
    { rot: [-1, 0, 0, 0, 1, 0, 0, 0, -1], tran: [0, 0.5, 0.5] },
    { rot: [1, 0, 0, 0, -1, 0, 0, 0, -1], tran: [0.5, 0.5, 0] },
];

/** A 30 x 40 x 50 Å orthogonal cell. */
const ORTHOGONAL = [30, 0, 0, 0, 40, 0, 0, 0, 50];

/** A monoclinic cell: a = 30, b = 40, c = 50, beta = 110 degrees (clipper's matrix_orth, row by row). */
const BETA = (110 * Math.PI) / 180;
const MONOCLINIC = [30, 0, 50 * Math.cos(BETA), 0, 40, 0, 0, 0, 50 * Math.sin(BETA)];

const toWorld = (orth: number[], [u, v, w]: Vec3): Vec3 => [
    orth[0] * u + orth[1] * v + orth[2] * w,
    orth[3] * u + orth[4] * v + orth[5] * w,
    orth[6] * u + orth[7] * v + orth[8] * w,
];

const toFraction = (orth: number[], [x, y, z]: Vec3): Vec3 => {
    // Upper triangular, as both cells here are
    const w = z / orth[8];
    const v = y / orth[4];
    const u = (x - orth[2] * w) / orth[0];
    return [u, v, w];
};

/** Where a symmetry operation and a move of whole cells takes a point. */
const copyOf = (orth: number[], point: Vec3, { rot, tran }: SymmetryOp, cells: Vec3 = [0, 0, 0]): Vec3 => {
    const [u, v, w] = toFraction(orth, point);
    return toWorld(orth, [
        rot[0] * u + rot[1] * v + rot[2] * w + tran[0] + cells[0],
        rot[3] * u + rot[4] * v + rot[5] * w + tran[1] + cells[1],
        rot[6] * u + rot[7] * v + rot[8] * w + tran[2] + cells[2],
    ]);
};

describe("makeAtomLookup, no crystal", () => {
    const lookup = makeAtomLookup([atom(1, 2, 3), atom(-7.4, 0.1, 12)], null);

    it("finds an atom within the radius", () => {
        expect(lookup.anyWithin(1.5, 2, 3, 1)).toBe(true);
        expect(lookup.anyWithin(-7.4, 0.1, 13.1, 1.2)).toBe(true);
    });

    it("finds none beyond it", () => {
        expect(lookup.anyWithin(2.5, 2, 3, 1)).toBe(false);
        expect(lookup.anyWithin(-7.4, 0.1, 13.3, 1.2)).toBe(false);
    });

    it("finds an atom across the edge of a bin", () => {
        // 2.5 Å bins: the atom at x = 1 is in the first, a point at x = 2.6 in the second
        expect(lookup.anyWithin(2.6, 2, 3, 2)).toBe(true);
        // and on the other side of zero
        const other = makeAtomLookup([atom(0.2, 0, 0)], null);
        expect(other.anyWithin(-0.4, 0, 0, 1)).toBe(true);
    });

    it("has no copies", () => {
        expect(lookup.anyWithin(31, 2, 3, 1)).toBe(false);
    });

    it("refuses a radius beyond its reach", () => {
        expect(() => lookup.anyWithin(0, 0, 0, ATOM_LOOKUP_REACH + 0.1)).toThrow();
    });

    it("finds nothing with no atoms", () => {
        expect(makeAtomLookup([], null).anyWithin(0, 0, 0, 2)).toBe(false);
    });
});

describe("makeAtomLookup, a crystal", () => {
    const position: Vec3 = [4.2, 11.7, 23.1];

    it("finds the atom itself", () => {
        const lookup = makeAtomLookup([atom(...position)], { orth: ORTHOGONAL, ops: P212121 });
        expect(lookup.anyWithin(position[0] + 0.5, position[1], position[2], 1)).toBe(true);
        expect(lookup.anyWithin(position[0] + 1.5, position[1], position[2], 1)).toBe(false);
    });

    it("finds its copy in another cell", () => {
        const lookup = makeAtomLookup([atom(...position)], { orth: ORTHOGONAL, ops: [IDENTITY_OP] });
        for (const cells of [
            [1, 0, 0],
            [0, -1, 0],
            [0, 0, 3],
            [-2, 1, -1],
        ] as Vec3[]) {
            const [x, y, z] = copyOf(ORTHOGONAL, position, IDENTITY_OP, cells);
            expect(lookup.anyWithin(x + 0.3, y - 0.3, z, 1)).toBe(true);
            expect(lookup.anyWithin(x + 1.3, y, z, 1)).toBe(false);
        }
    });

    it("finds its symmetry copies, and not without the symmetry", () => {
        const crystal = makeAtomLookup([atom(...position)], { orth: ORTHOGONAL, ops: P212121 });
        const cellOnly = makeAtomLookup([atom(...position)], { orth: ORTHOGONAL, ops: [IDENTITY_OP] });
        for (const op of P212121.slice(1)) {
            for (const cells of [
                [0, 0, 0],
                [1, -1, 2],
            ] as Vec3[]) {
                const [x, y, z] = copyOf(ORTHOGONAL, position, op, cells);
                expect(crystal.anyWithin(x, y + 0.4, z, 1)).toBe(true);
                expect(crystal.anyWithin(x, y + 1.4, z, 1)).toBe(false);
                expect(cellOnly.anyWithin(x, y + 0.4, z, 1)).toBe(false);
            }
        }
    });

    it("finds an atom across the face of the cell", () => {
        // Just inside one face of the cell; the point just outside it, in the next cell
        const lookup = makeAtomLookup([atom(0.2, 20, 25)], { orth: ORTHOGONAL, ops: [IDENTITY_OP] });
        expect(lookup.anyWithin(-0.4, 20, 25, 1)).toBe(true);
        expect(lookup.anyWithin(29.6, 20, 25, 1)).toBe(true);
        expect(lookup.anyWithin(28.6, 20, 25, 1)).toBe(false);
    });

    it("measures the distance in a cell that is not orthogonal", () => {
        const at: Vec3 = toWorld(MONOCLINIC, [0.98, 0.5, 0.02]);
        const lookup = makeAtomLookup([atom(...at)], { orth: MONOCLINIC, ops: [IDENTITY_OP] });
        for (const cells of [
            [0, 0, 0],
            [1, 0, -1],
            [-1, 2, 1],
        ] as Vec3[]) {
            const [x, y, z] = copyOf(MONOCLINIC, at, IDENTITY_OP, cells);
            expect(lookup.anyWithin(x + 0.9, y, z, 1)).toBe(true);
            expect(lookup.anyWithin(x + 1.1, y, z, 1)).toBe(false);
            expect(lookup.anyWithin(x, y, z - 0.9, 1)).toBe(true);
            expect(lookup.anyWithin(x, y, z - 1.1, 1)).toBe(false);
            // Along the diagonal: 1.2 each way is 1.7 away
            expect(lookup.anyWithin(x + 1.2, y, z + 1.2, 1.6)).toBe(false);
            expect(lookup.anyWithin(x + 1.2, y, z + 1.2, 1.8)).toBe(true);
        }
    });

    it("agrees with checking every copy, on points all over the cell", () => {
        // A fixed scatter of atoms and of points (a small generator, so the test is the same every run)
        let seed = 12345;
        const random = (): number => {
            seed = (seed * 1103515245 + 12345) % 2147483648;
            return seed / 2147483648;
        };
        const atoms = Array.from({ length: 40 }, () => atom(...toWorld(MONOCLINIC, [random(), random(), random()])));
        const lookup = makeAtomLookup(atoms, { orth: MONOCLINIC, ops: P212121 });
        // Every copy under the symmetry, then moved by whole cells below
        const images = atoms.flatMap(({ x, y, z }) => P212121.map(op => copyOf(MONOCLINIC, [x, y, z], op)));
        const radius = 2.2;
        let found = 0;
        for (let trial = 0; trial < 400; trial++) {
            const point = toWorld(MONOCLINIC, [random() * 3 - 1, random() * 3 - 1, random() * 3 - 1]);
            let expected = false;
            for (const image of images) {
                for (let i = -4; i <= 4 && !expected; i++) {
                    for (let j = -4; j <= 4 && !expected; j++) {
                        for (let k = -4; k <= 4 && !expected; k++) {
                            const dx = image[0] + MONOCLINIC[0] * i + MONOCLINIC[2] * k - point[0];
                            const dy = image[1] + MONOCLINIC[4] * j - point[1];
                            const dz = image[2] + MONOCLINIC[8] * k - point[2];
                            expected = dx * dx + dy * dy + dz * dz < radius * radius;
                        }
                    }
                }
            }
            expect(lookup.anyWithin(point[0], point[1], point[2], radius)).toBe(expected);
            if (expected) found++;
        }
        // Both answers come up often enough for the comparison to mean something
        expect(found).toBeGreaterThan(40);
        expect(found).toBeLessThan(360);
    });

    it("works in a cell too small for three bins along an axis", () => {
        const small = [6, 0, 0, 0, 40, 0, 0, 0, 50];
        const lookup = makeAtomLookup([atom(1, 10, 10)], { orth: small, ops: [IDENTITY_OP] });
        expect(lookup.anyWithin(6.5, 10, 10, 1)).toBe(true);
        expect(lookup.anyWithin(-5.4, 10, 10, 1)).toBe(true);
        expect(lookup.anyWithin(3.5, 10, 10, 1)).toBe(false);
    });

    it("refuses a radius beyond its reach", () => {
        const lookup = makeAtomLookup([atom(...position)], { orth: ORTHOGONAL, ops: P212121 });
        expect(() => lookup.anyWithin(0, 0, 0, ATOM_LOOKUP_REACH + 0.1)).toThrow();
    });
});
