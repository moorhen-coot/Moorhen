import { rotationOfOperator, symmetryOperatorCode } from '../../src/utils/symmetryOperatorCode'

const info = (isym: number, asString: string, s: number[], c: number[]) => ({
    isym, asString, x: s[0], y: s[1], z: s[2], us: c[0], vs: c[1], ws: c[2],
})

describe('rotationOfOperator', () => {
    test('reads the rotation and skips the translation', () => {
        expect(rotationOfOperator('-X,Y+1/2,-Z')).toEqual([[-1, 0, 0], [0, 1, 0], [0, 0, -1]])
    })
    test('hexagonal terms, lower case and spaces', () => {
        expect(rotationOfOperator(' x-y, x , z+1/6')).toEqual([[1, -1, 0], [1, 0, 0], [0, 0, 1]])
    })
    test('translation written first', () => {
        expect(rotationOfOperator('1/2+X,1/2-Y,-Z')).toEqual([[1, 0, 0], [0, -1, 0], [0, 0, -1]])
    })
    test('unreadable text gives null', () => {
        expect(rotationOfOperator('')).toBeNull()
        expect(rotationOfOperator('X,Y')).toBeNull()
        expect(rotationOfOperator('X,Q,Z')).toBeNull()
    })
})

describe('symmetryOperatorCode', () => {
    test('identity with a cell shift', () => {
        expect(symmetryOperatorCode(info(0, 'X,Y,Z', [1, 0, -1], [0, 0, 0]))).toBe('1_654')
    })
    test('the model\'s own cell is taken back through the rotation', () => {
        // R(f - c) + s with R = diag(-1, 1, -1), c = (1, 0, 0), s = 0: net shift s - Rc = (1, 0, 0).
        expect(symmetryOperatorCode(info(1, '-X,Y+1/2,-Z', [0, 0, 0], [1, 0, 0]))).toBe('2_655')
        // Same c through the identity cancels: R(f - c) + c is f.
        expect(symmetryOperatorCode(info(0, 'X,Y,Z', [1, 0, 0], [1, 0, 0]))).toBe('1_555')
    })
    test('agrees with the matrix Coot builds, for a hexagonal operator', () => {
        const R = [[0, -1, 0], [1, -1, 0], [0, 0, 1]] // -Y,X-Y,Z+1/3
        const t = [0, 0, 1 / 3]
        const c = [1, -1, 2], s = [0, 1, 0]
        const code = symmetryOperatorCode(info(2, '-Y,X-Y,Z+1/3', s, c))!
        const shift = code.split('_')[1].split('').map(d => Number(d) - 5)
        const f = [0.13, 0.71, 0.42]
        for (let i = 0; i < 3; i++) {
            const coot = R[i].reduce((a, r, j) => a + r * (f[j] - c[j]), 0) + t[i] + s[i]
            const pdb = R[i].reduce((a, r, j) => a + r * f[j], 0) + t[i] + shift[i]
            expect(pdb).toBeCloseTo(coot, 10)
        }
        expect(code.startsWith('3_')).toBe(true)
    })
    test('shifts beyond one digit are written out', () => {
        expect(symmetryOperatorCode(info(0, 'X,Y,Z', [6, 0, -6], [0, 0, 0]))).toBe('1_(6,0,-6)')
    })
    test('unknown operator text gives null', () => {
        expect(symmetryOperatorCode(info(0, '', [0, 0, 0], [0, 0, 0]))).toBeNull()
    })
})
