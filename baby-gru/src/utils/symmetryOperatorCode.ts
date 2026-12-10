/**
 * The PDB-style name of a symmetry copy, n_klm: operator n of the space group (counted from 1)
 * followed by the cell translation along a, b and c, each offset by 5 (so 555 is no shift and
 * 655 is one cell along a). The form PDB files, PLATON and CCP4 contact listings use.
 *
 * WHY THE SHIFT IS NOT THE ONE COOT REPORTS
 *
 * Coot builds each symmetry matrix in two steps (get_symmetry_with_matrices): first move the
 * model back by the cell it sits in, c = (us, vs, ws), then apply operator n together with a cell
 * shift s = (x, y, z). In fractional coordinates that is
 *
 *     f  ->  R (f - c) + t + s  =  R f + t + (s - R c)
 *
 * where R and t are the operator's rotation and translation. So the copy is operator n with the
 * cell shift s - R c, which is what the code reports. R comes from the operator's text
 * ("-X,Y+1/2,-Z"); for a crystallographic operator it is an integer matrix, so R c is a whole
 * number of cells.
 */

export type SymmetryOperatorInfo = {
    /** The operator's index in the space group, from 0. */
    isym: number
    /** The operator as text, as mmdb gives it: "-X,Y+1/2,-Z". */
    asString: string
    /** The cell shift applied with the operator. */
    x: number
    y: number
    z: number
    /** The cell the model was moved back from before the operator was applied. */
    us: number
    vs: number
    ws: number
}

/**
 * The rotation part of an operator written as text, one row per component, or null if the text
 * cannot be read. Translations ("+1/2") are skipped: only R is needed.
 */
export function rotationOfOperator(asString: string): number[][] | null {
    if (!asString) return null
    const components = asString.replace(/\s+/g, '').toUpperCase().split(',')
    if (components.length !== 3) return null
    const rows: number[][] = []
    for (const component of components) {
        if (!component) return null
        const row = [0, 0, 0]
        // Terms with their signs: "-X", "+Y", "1/2", "-X+Y", "2X" (never in practice, but cheap).
        const terms = component.match(/[+-]?[^+-]+/g)
        if (!terms) return null
        for (const term of terms) {
            const m = term.match(/^([+-]?)(\d*(?:\.\d+)?(?:\/\d+)?)\*?([XYZ]?)$/)
            if (!m) return null
            const [, sign, coefficient, axis] = m
            if (!axis) continue // a translation
            const magnitude = coefficient ? Number(coefficient) : 1
            if (!Number.isFinite(magnitude)) return null
            row['XYZ'.indexOf(axis)] += (sign === '-' ? -1 : 1) * magnitude
        }
        rows.push(row)
    }
    return rows
}

/**
 * The n_klm code for a symmetry copy, or null if the operator text cannot be read. A shift too
 * large for one digit (beyond -5..+4 cells, far outside any symmetry radius in use) is written
 * n_(k,l,m) with the plain shifts instead.
 */
export function symmetryOperatorCode(info: SymmetryOperatorInfo): string | null {
    const R = rotationOfOperator(info.asString)
    if (!R) return null
    const c = [info.us, info.vs, info.ws]
    const s = [info.x, info.y, info.z]
    const shift = [0, 1, 2].map(i => Math.round(s[i] - (R[i][0] * c[0] + R[i][1] * c[1] + R[i][2] * c[2])))
    const n = info.isym + 1
    if (shift.every(v => v >= -5 && v <= 4)) {
        return `${n}_${shift.map(v => v + 5).join('')}`
    }
    return `${n}_(${shift.join(',')})`
}
