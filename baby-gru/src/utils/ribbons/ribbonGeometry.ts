/**
 * Ribbon and worm geometry for proteins and nucleic acids, written for Moorhen from scratch.
 *
 * Pure: plain arrays in, typed arrays out, no Moorhen, Coot or gemmi types. The data it needs is
 * gathered elsewhere (ribbonTrace.ts, ribbonBuilder.ts).
 *
 * The rules this follows:
 *
 * - The SHAPE is a function of the coordinates and secondary structure of the whole segment (a
 *   run of residues with no chain break) and of nothing else. Sampling density only changes how
 *   finely that shape is tessellated, and which residues are drawn only changes which pieces of
 *   it are emitted. So a part of a chain follows exactly the path the whole chain would, and
 *   moving a quality slider never moves anything.
 *   - The centre line is a natural cubic spline through one guide point per residue (CA, or C3'
 *     for nucleotides), parameterised by residue index. In strands the guide points are
 *     smoothed first, which removes the pleat.
 *   - The orientation of the cross-section is fixed at each residue (each "knot") and
 *     interpolated between knots with the same kind of spline. In helices, strands and nucleic
 *     acid it comes from the trace's own geometry; in coil it is carried along without twist
 *     (rotation-minimising) and any twist needed to meet the next element is spread evenly.
 * - Cross-sections are superellipses, |x/a|^p + |y/b|^p = 1, with the same number of vertices
 *   everywhere: a circle (coil) when a = b and p = 2, an ellipse (helix) when p = 2, a box with
 *   rounded edges (strand) when p is large. Changing from one to another is a smooth change of
 *   a, b and p, so a strand meets a coil without a box poking through a tube.
 * - Each residue is drawn as its own piece of tube, from the boundary with the residue before to
 *   the boundary with the residue after, in its own colour and naming it as owner of every
 *   vertex. A protein's boundaries are half way between alpha carbons; a nucleotide's is the
 *   point on the ribbon nearest its O3'-P link, so a phosphate belongs to its own residue.
 * - A strand ends in an arrowhead that takes up its last residue's piece: a step out to the
 *   arrow width, then a straight taper to the coil radius, rounding off to the coil's circle at
 *   the tip. A strand cut short by the selection ends in an arrowhead too, in its last drawn
 *   residue.
 * - Open ends of the drawn part are capped.
 */

/** Residue classes, as the ribbon draws them. */
export const RIBBON_COIL = 0;
export const RIBBON_HELIX = 1;
export const RIBBON_STRAND = 2;
export const RIBBON_NUCLEIC = 3;

export type RibbonStyle = {
    /** Radius of coil (worm) tube, Å; also the half-thickness of helices, strands and nucleic acid. */
    coilRadius: number;
    /** Half-thickness of the flat elements, Å. */
    thickness: number;
    /** Half widths, Å. */
    helixHalfWidth: number;
    strandHalfWidth: number;
    arrowHalfWidth: number;
    nucleicHalfWidth: number;
    /** Superellipse exponents: 2 is an ellipse, larger is boxier. */
    helixExponent: number;
    strandExponent: number;
    nucleicExponent: number;
    /** Rings per residue along the ribbon (at least 2). */
    samplesPerResidue: number;
    /** Vertices round each cross-section (a multiple of 4, at least 8). */
    profileVertices: number;
    /** Cross-sections of helices and strands (RibbonShape). */
    helixShape: RibbonShape;
    strandShape: RibbonShape;
    /**
     * Optional colours (RGBA, 0-1) for the inside face of helices (the face toward the helix's axis) and for the
     * edges of helices and strands; null for the residue's own colour.
     */
    helixInsideColour: ArrayLike<number> | null;
    helixEdgeColour: ArrayLike<number> | null;
    strandEdgeColour: ArrayLike<number> | null;
};

/**
 * A helix's or strand's cross-section: "rounded" (an ellipse, or a box with rounded edges), "square" (a box with
 * sharp edges) or "piped" (a thin band with a tube along each edge, CCP4MG's "fancy" ribbon).
 */
export type RibbonShape = "rounded" | "square" | "piped";

export const defaultRibbonStyle = (): RibbonStyle => ({
    coilRadius: 0.3,
    thickness: 0.3,
    helixHalfWidth: 1.2,
    strandHalfWidth: 1.2,
    arrowHalfWidth: 1.5,
    nucleicHalfWidth: 1.5,
    helixExponent: 2,
    strandExponent: 6,
    nucleicExponent: 2,
    samplesPerResidue: 8,
    profileVertices: 12,
    helixShape: "rounded",
    strandShape: "rounded",
    helixInsideColour: null,
    helixEdgeColour: null,
    strandEdgeColour: null,
});

/** One segment: a run of residues of one kind with no chain break. */
export type RibbonSegmentInput = {
    /** The guide atom of each residue (CA, or C3' for a nucleotide), x y z. */
    guide: Float64Array;
    /** Residue classes (RIBBON_COIL etc.). */
    classes: Uint8Array;
    /**
     * Optional, per residue i >= 1: a point (x y z) the boundary between residues i-1 and i
     * should pass nearest to - for a nucleotide the middle of the O3'(i-1)-P(i) link. NaN
     * where there is none, which puts the boundary half way between the two guide atoms.
     */
    boundaryPoints?: Float64Array;
};

/** How a segment is to be drawn this time: none of this changes the segment's shape. */
export type RibbonSegmentDraw = {
    /** Which residues to draw. */
    drawn: Uint8Array;
    /** RGBA per residue, 0-1. */
    colours: Float32Array;
    /** Per residue: which owner (index into the caller's owner table) the piece is. */
    owners: Uint32Array;
    /** Optional per-residue coil radius in Å (worms); otherwise style.coilRadius. */
    radii?: Float32Array;
    /**
     * Optional per-residue anisotropic coil radii along world x, y and z (3 per residue),
     * multiplying the radius as Coot's worm does: the radius along a direction d is
     * r |(d.x ax, d.y ay, d.z az)|.
     */
    aniso?: Float32Array;
};

/** A segment ready to draw: the shape, worked out once for any number of draws. */
export type PreparedSegment = {
    n: number;
    classes: Uint8Array;
    /** Spline through the (smoothed) guide points: values and second derivatives, x y z. */
    pos: Float64Array;
    pos2: Float64Array;
    /** Spline through the width directions at the knots. */
    wid: Float64Array;
    wid2: Float64Array;
    /** Start of each residue's piece, n + 1 values (the last is the end of the last piece). */
    bounds: Float64Array;
    /**
     * Per residue, for helices: +1 if the side of the ribbon toward the helix's axis is +N (T x W), -1 if it is -N;
     * the same for a whole helix. 0 elsewhere.
     */
    inside: Int8Array;
};

export type RibbonMesh = {
    positions: Float32Array;
    normals: Float32Array;
    colours: Float32Array;
    indices: Uint32Array;
    vertexOwners: Uint32Array;
    /**
     * Only when the style colours a region of a section (helix inside or edges, strand edges): for each vertex, how
     * far its colour has gone from its residue's to the region's (the section's t), 0 for every other vertex. A
     * recolour needs it: a vertex's colour is residue + (region - residue) * mix.
     */
    regionMix?: Float32Array;
};

/** Whether the style colours any region of a section, so that drawRibbons writes RibbonMesh.regionMix. */
export const styleHasRegionColours = (style: RibbonStyle): boolean =>
    !!(style.helixInsideColour || style.helixEdgeColour || style.strandEdgeColour);

// ---------------------------------------------------------------------------------------------
// Splines

/**
 * Second derivatives of the natural cubic spline through `n` knots of `dim`-dimensional values
 * (interleaved) at t = 0, 1, ..., n-1. The tridiagonal system (1 4 1) solved by elimination.
 */
export const naturalSplineSecondDerivatives = (values: Float64Array, n: number, dim: number): Float64Array => {
    const m = new Float64Array(n * dim);
    if (n < 3) return m;
    // Interior unknowns 1..n-2; c' holds the eliminated super-diagonal.
    const cPrime = new Float64Array(n);
    const dPrime = new Float64Array(n * dim);
    for (let i = 1; i < n - 1; i++) {
        const denom = 4 - (i > 1 ? cPrime[i - 1] : 0);
        cPrime[i] = 1 / denom;
        for (let d = 0; d < dim; d++) {
            const rhs = 6 * (values[(i + 1) * dim + d] - 2 * values[i * dim + d] + values[(i - 1) * dim + d]);
            const prev = i > 1 ? dPrime[(i - 1) * dim + d] : 0;
            dPrime[i * dim + d] = (rhs - prev) / denom;
        }
    }
    for (let i = n - 2; i >= 1; i--) {
        for (let d = 0; d < dim; d++) {
            const next = i < n - 2 ? m[(i + 1) * dim + d] : 0;
            m[i * dim + d] = dPrime[i * dim + d] - cPrime[i] * next;
        }
    }
    return m;
};

/** Value and first derivative of a 3-vector spline at u, written to out[0..2] and out[3..5]. */
const evalSpline3 = (y: Float64Array, m: Float64Array, n: number, u: number, out: Float64Array): void => {
    if (n === 1) {
        out[0] = y[0];
        out[1] = y[1];
        out[2] = y[2];
        out[3] = 0;
        out[4] = 0;
        out[5] = 0;
        return;
    }
    let i = Math.floor(u);
    if (i < 0) i = 0;
    if (i > n - 2) i = n - 2;
    const f = u - i;
    const g = 1 - f;
    const a3 = (g * g * g - g) / 6;
    const b3 = (f * f * f - f) / 6;
    const da = (1 - 3 * g * g) / 6;
    const db = (3 * f * f - 1) / 6;
    const i0 = 3 * i,
        i1 = i0 + 3;
    for (let d = 0; d < 3; d++) {
        const y0 = y[i0 + d],
            y1 = y[i1 + d],
            m0 = m[i0 + d],
            m1 = m[i1 + d];
        out[d] = g * y0 + f * y1 + a3 * m0 + b3 * m1;
        out[3 + d] = y1 - y0 + da * m0 + db * m1;
    }
};

/** Catmull-Rom (uniform, C1) value of a per-knot scalar at u; local, so radii do not ring. */
const catmullRom = (values: Float32Array, stride: number, offset: number, n: number, u: number): number => {
    if (n === 1) return values[offset];
    let i = Math.floor(u);
    if (i < 0) i = 0;
    if (i > n - 2) i = n - 2;
    const t = u - i;
    const p1 = values[i * stride + offset];
    const p2 = values[(i + 1) * stride + offset];
    const p0 = i > 0 ? values[(i - 1) * stride + offset] : 2 * p1 - p2;
    const p3 = i + 2 < n ? values[(i + 2) * stride + offset] : 2 * p2 - p1;
    const t2 = t * t,
        t3 = t2 * t;
    return 0.5 * (2 * p1 + (-p0 + p2) * t + (2 * p0 - 5 * p1 + 4 * p2 - p3) * t2 + (-p0 + 3 * p1 - 3 * p2 + p3) * t3);
};

// ---------------------------------------------------------------------------------------------
// Small vector helpers on Float64Array slots (no allocation in the loops that matter)

/** Math.hypot is much slower than this in V8, and these are all well-scaled. */
const len3 = (x: number, y: number, z: number): number => Math.sqrt(x * x + y * y + z * z);

const normalise3 = (v: Float64Array, o: number): number => {
    const l = len3(v[o], v[o + 1], v[o + 2]);
    if (l > 0) {
        v[o] /= l;
        v[o + 1] /= l;
        v[o + 2] /= l;
    }
    return l;
};

/** Rotate v (at o) about unit axis k (at ko) by angle, in place (Rodrigues). */
const rotateAbout = (v: Float64Array, o: number, k: Float64Array, ko: number, angle: number): void => {
    const c = Math.cos(angle),
        s = Math.sin(angle);
    const kx = k[ko],
        ky = k[ko + 1],
        kz = k[ko + 2];
    const vx = v[o],
        vy = v[o + 1],
        vz = v[o + 2];
    const dot = kx * vx + ky * vy + kz * vz;
    const cx = ky * vz - kz * vy,
        cy = kz * vx - kx * vz,
        cz = kx * vy - ky * vx;
    v[o] = vx * c + cx * s + kx * dot * (1 - c);
    v[o + 1] = vy * c + cy * s + ky * dot * (1 - c);
    v[o + 2] = vz * c + cz * s + kz * dot * (1 - c);
};

/** Make v (at o) perpendicular to unit t (at to) and unit length; returns false if it vanished. */
const orthonormalise = (v: Float64Array, o: number, t: Float64Array, to: number): boolean => {
    const d = v[o] * t[to] + v[o + 1] * t[to + 1] + v[o + 2] * t[to + 2];
    v[o] -= d * t[to];
    v[o + 1] -= d * t[to + 1];
    v[o + 2] -= d * t[to + 2];
    return normalise3(v, o) > 1e-8;
};

/** Any unit vector perpendicular to unit t, chosen deterministically. */
const anyPerpendicular = (t: Float64Array, to: number, out: Float64Array, o: number): void => {
    const ax = Math.abs(t[to]),
        ay = Math.abs(t[to + 1]),
        az = Math.abs(t[to + 2]);
    // Cross with the world axis least aligned with t.
    if (ax <= ay && ax <= az) {
        out[o] = 0;
        out[o + 1] = t[to + 2];
        out[o + 2] = -t[to + 1];
    } else if (ay <= az) {
        out[o] = -t[to + 2];
        out[o + 1] = 0;
        out[o + 2] = t[to];
    } else {
        out[o] = t[to + 1];
        out[o + 1] = -t[to];
        out[o + 2] = 0;
    }
    normalise3(out, o);
};

// ---------------------------------------------------------------------------------------------
// Preparing a segment: the shape

const isFlat = (cls: number) => cls === RIBBON_HELIX || cls === RIBBON_STRAND || cls === RIBBON_NUCLEIC;

/** Sub-steps per residue when carrying a frame along coil: fixed, so the result is too. */
const TRANSPORT_STEPS = 8;

export const prepareSegment = (input: RibbonSegmentInput): PreparedSegment => {
    const n = input.classes.length;
    const classes = input.classes;
    const raw = input.guide;

    // Guide points: the trace itself, except in strands, where each point is averaged with its
    // neighbours (1 2 1) to take out the pleat. Residues next to a strand get half of that, so
    // the smoothing fades in rather than switching on.
    const pos = new Float64Array(3 * n);
    for (let i = 0; i < n; i++) {
        let w = 0;
        if (i > 0 && i < n - 1) {
            if (classes[i] === RIBBON_STRAND) w = 1;
            else if (classes[i - 1] === RIBBON_STRAND || classes[i + 1] === RIBBON_STRAND) w = 0.5;
        }
        for (let d = 0; d < 3; d++) {
            const p = raw[3 * i + d];
            if (w === 0) {
                pos[3 * i + d] = p;
                continue;
            }
            const smoothed = 0.25 * (raw[3 * (i - 1) + d] + 2 * p + raw[3 * (i + 1) + d]);
            pos[3 * i + d] = p + w * (smoothed - p);
        }
    }
    const pos2 = naturalSplineSecondDerivatives(pos, n, 3);

    // Tangents at the knots.
    const tan = new Float64Array(3 * n);
    const tmp = new Float64Array(6);
    for (let i = 0; i < n; i++) {
        evalSpline3(pos, pos2, n, i, tmp);
        tan[3 * i] = tmp[3];
        tan[3 * i + 1] = tmp[4];
        tan[3 * i + 2] = tmp[5];
        if (normalise3(tan, 3 * i) === 0) {
            tan[3 * i] = 1;
        }
    }

    // Width directions at the knots.
    const wid = new Float64Array(3 * n);
    const anchored = new Uint8Array(n);
    // 1. Flat elements: across the face is the bend of the raw trace (2 P(i) - P(i-1) - P(i+1)),
    //    which points away from a helix's axis and out of a sheet's plane, so the width (along
    //    T x bend) runs along a helix and across a strand within the sheet.
    for (let i = 0; i < n; i++) {
        if (!isFlat(classes[i]) || n < 3) continue;
        const j = i === 0 ? 1 : i === n - 1 ? n - 2 : i;
        const bx = 2 * raw[3 * j] - raw[3 * (j - 1)] - raw[3 * (j + 1)];
        const by = 2 * raw[3 * j + 1] - raw[3 * (j - 1) + 1] - raw[3 * (j + 1) + 1];
        const bz = 2 * raw[3 * j + 2] - raw[3 * (j - 1) + 2] - raw[3 * (j + 1) + 2];
        const tx = tan[3 * i],
            ty = tan[3 * i + 1],
            tz = tan[3 * i + 2];
        wid[3 * i] = ty * bz - tz * by;
        wid[3 * i + 1] = tz * bx - tx * bz;
        wid[3 * i + 2] = tx * by - ty * bx;
        if (normalise3(wid, 3 * i) > 1e-6) anchored[i] = 1;
    }
    // 2. Within each element, line the signs up (the cross-section is symmetric, so the sign
    //    is free) and smooth lightly.
    const smoothBuf = new Float64Array(3 * n);
    let start = 0;
    while (start < n) {
        if (!anchored[start]) {
            start++;
            continue;
        }
        let end = start;
        while (end + 1 < n && anchored[end + 1] && classes[end + 1] === classes[start]) end++;
        for (let i = start + 1; i <= end; i++) {
            const dot = wid[3 * i] * wid[3 * (i - 1)] + wid[3 * i + 1] * wid[3 * (i - 1) + 1] + wid[3 * i + 2] * wid[3 * (i - 1) + 2];
            if (dot < 0) {
                wid[3 * i] = -wid[3 * i];
                wid[3 * i + 1] = -wid[3 * i + 1];
                wid[3 * i + 2] = -wid[3 * i + 2];
            }
        }
        if (classes[start] === RIBBON_STRAND) {
            for (let i = start; i <= end; i++) {
                for (let d = 0; d < 3; d++) {
                    const prev = i > start ? wid[3 * (i - 1) + d] : wid[3 * i + d];
                    const next = i < end ? wid[3 * (i + 1) + d] : wid[3 * i + d];
                    smoothBuf[3 * i + d] = prev + 2 * wid[3 * i + d] + next;
                }
            }
            for (let i = start; i <= end; i++) {
                wid[3 * i] = smoothBuf[3 * i];
                wid[3 * i + 1] = smoothBuf[3 * i + 1];
                wid[3 * i + 2] = smoothBuf[3 * i + 2];
                if (!orthonormalise(wid, 3 * i, tan, 3 * i)) anyPerpendicular(tan, 3 * i, wid, 3 * i);
            }
        } else {
            for (let i = start; i <= end; i++) {
                if (!orthonormalise(wid, 3 * i, tan, 3 * i)) anyPerpendicular(tan, 3 * i, wid, 3 * i);
            }
        }
        start = end + 1;
    }
    // 3. Coil, and anything else without its own orientation: carry the frame along without
    //    twist from the element before (or back from the element after, at the start of the
    //    segment), and spread over the coil whatever twist is then needed to meet the next
    //    element - turning that element over first if that makes the twist smaller.
    const carried = new Float64Array(3);
    const transport = (from: number, to: number): void => {
        // Carry wid[from] to knot `to` (adjacent) by double reflection over fixed sub-steps.
        const step = to > from ? 1 : -1;
        carried[0] = wid[3 * from];
        carried[1] = wid[3 * from + 1];
        carried[2] = wid[3 * from + 2];
        let px = pos[3 * from],
            py = pos[3 * from + 1],
            pz = pos[3 * from + 2];
        let tx = tan[3 * from],
            ty = tan[3 * from + 1],
            tz = tan[3 * from + 2];
        for (let s = 1; s <= TRANSPORT_STEPS; s++) {
            const u = from + (step * s) / TRANSPORT_STEPS;
            evalSpline3(pos, pos2, n, u, tmp);
            const l = len3(tmp[3], tmp[4], tmp[5]) || 1;
            const nx = tmp[3] / l,
                ny = tmp[4] / l,
                nz = tmp[5] / l;
            const v1x = tmp[0] - px,
                v1y = tmp[1] - py,
                v1z = tmp[2] - pz;
            const c1 = v1x * v1x + v1y * v1y + v1z * v1z;
            if (c1 > 1e-12) {
                let k = (2 / c1) * (v1x * carried[0] + v1y * carried[1] + v1z * carried[2]);
                const rLx = carried[0] - k * v1x,
                    rLy = carried[1] - k * v1y,
                    rLz = carried[2] - k * v1z;
                k = (2 / c1) * (v1x * tx + v1y * ty + v1z * tz);
                const tLx = tx - k * v1x,
                    tLy = ty - k * v1y,
                    tLz = tz - k * v1z;
                const v2x = nx - tLx,
                    v2y = ny - tLy,
                    v2z = nz - tLz;
                const c2 = v2x * v2x + v2y * v2y + v2z * v2z;
                if (c2 > 1e-12) {
                    k = (2 / c2) * (v2x * rLx + v2y * rLy + v2z * rLz);
                    carried[0] = rLx - k * v2x;
                    carried[1] = rLy - k * v2y;
                    carried[2] = rLz - k * v2z;
                } else {
                    carried[0] = rLx;
                    carried[1] = rLy;
                    carried[2] = rLz;
                }
            }
            px = tmp[0];
            py = tmp[1];
            pz = tmp[2];
            tx = nx;
            ty = ny;
            tz = nz;
        }
        wid[3 * to] = carried[0];
        wid[3 * to + 1] = carried[1];
        wid[3 * to + 2] = carried[2];
        if (!orthonormalise(wid, 3 * to, tan, 3 * to)) anyPerpendicular(tan, 3 * to, wid, 3 * to);
    };

    const firstAnchor = anchored.indexOf(1);
    if (firstAnchor < 0) {
        // Nothing to line up with: carry an arbitrary start frame the whole way.
        anyPerpendicular(tan, 0, wid, 0);
        for (let i = 1; i < n; i++) transport(i - 1, i);
    } else {
        for (let i = firstAnchor - 1; i >= 0; i--) transport(i + 1, i);
        let i = firstAnchor;
        while (i < n) {
            if (anchored[i]) {
                // Two different elements back to back: turn the second over if that lines it
                // up better with the first.
                if (i > firstAnchor && anchored[i - 1] && classes[i] !== classes[i - 1]) {
                    const dot =
                        wid[3 * i] * wid[3 * (i - 1)] + wid[3 * i + 1] * wid[3 * (i - 1) + 1] + wid[3 * i + 2] * wid[3 * (i - 1) + 2];
                    if (dot < 0) {
                        const cls = classes[i];
                        for (let k = i; k < n && anchored[k] && classes[k] === cls; k++) {
                            wid[3 * k] = -wid[3 * k];
                            wid[3 * k + 1] = -wid[3 * k + 1];
                            wid[3 * k + 2] = -wid[3 * k + 2];
                        }
                    }
                }
                i++;
                continue;
            }
            // A run of unanchored knots i..j-1 after anchor i-1.
            let j = i;
            while (j < n && !anchored[j]) j++;
            for (let k = i; k < j; k++) transport(k - 1, k);
            if (j < n) {
                // Meet the element starting at j: carry on one more knot to see where the frame
                // would arrive, choose that element's sign to suit, and share out the twist.
                const saved0 = wid[3 * j],
                    saved1 = wid[3 * j + 1],
                    saved2 = wid[3 * j + 2];
                transport(j - 1, j);
                const ax = wid[3 * j],
                    ay = wid[3 * j + 1],
                    az = wid[3 * j + 2];
                let tx = saved0,
                    ty = saved1,
                    tz = saved2;
                wid[3 * j] = saved0;
                wid[3 * j + 1] = saved1;
                wid[3 * j + 2] = saved2;
                if (ax * tx + ay * ty + az * tz < 0) {
                    // Turn the whole next element over.
                    let k = j;
                    const cls = classes[j];
                    while (k < n && anchored[k] && classes[k] === cls) {
                        wid[3 * k] = -wid[3 * k];
                        wid[3 * k + 1] = -wid[3 * k + 1];
                        wid[3 * k + 2] = -wid[3 * k + 2];
                        k++;
                    }
                    tx = -tx;
                    ty = -ty;
                    tz = -tz;
                }
                // Signed angle from the arrived frame to the target, about the tangent at j.
                const kx = tan[3 * j],
                    ky = tan[3 * j + 1],
                    kz = tan[3 * j + 2];
                const cross = kx * (ay * tz - az * ty) + ky * (az * tx - ax * tz) + kz * (ax * ty - ay * tx);
                const dot = ax * tx + ay * ty + az * tz;
                const angle = Math.atan2(cross, dot);
                const span = j - (i - 1);
                for (let k = i; k < j; k++) rotateAbout(wid, 3 * k, tan, 3 * k, (angle * (k - (i - 1))) / span);
            }
            i = j;
        }
    }
    const wid2 = naturalSplineSecondDerivatives(wid, n, 3);

    // Piece boundaries.
    const bounds = new Float64Array(n + 1);
    bounds[0] = 0;
    bounds[n] = n - 1;
    for (let i = 1; i < n; i++) {
        bounds[i] = i - 0.5;
        const bp = input.boundaryPoints;
        if (bp && !Number.isNaN(bp[3 * i])) {
            // The point of the centre line between knots i-1 and i nearest the given point:
            // a coarse scan then golden-section refinement, both on fixed points.
            const dist2 = (u: number) => {
                evalSpline3(pos, pos2, n, u, tmp);
                const dx = tmp[0] - bp[3 * i],
                    dy = tmp[1] - bp[3 * i + 1],
                    dz = tmp[2] - bp[3 * i + 2];
                return dx * dx + dy * dy + dz * dz;
            };
            const lo = i - 1 + 0.05,
                hi = i - 0.05;
            let best = lo,
                bestD = Infinity;
            for (let s = 0; s <= 16; s++) {
                const u = lo + ((hi - lo) * s) / 16;
                const d = dist2(u);
                if (d < bestD) {
                    bestD = d;
                    best = u;
                }
            }
            let a = Math.max(lo, best - (hi - lo) / 16),
                b = Math.min(hi, best + (hi - lo) / 16);
            const phi = 0.5 * (Math.sqrt(5) - 1);
            for (let it = 0; it < 20; it++) {
                const c = b - phi * (b - a),
                    d = a + phi * (b - a);
                if (dist2(c) < dist2(d)) b = d;
                else a = c;
            }
            bounds[i] = 0.5 * (a + b);
        }
    }

    // Which face of each helix looks in toward its axis: N = T x W against the bend of the trace, which points out
    // from the axis, summed over the helix (its frames' signs are lined up, so one answer serves the whole helix).
    const inside = new Int8Array(n);
    for (let i = 0; i < n;) {
        if (classes[i] !== RIBBON_HELIX) {
            i++;
            continue;
        }
        let j = i,
            sum = 0;
        while (j < n && classes[j] === RIBBON_HELIX) {
            if (j > 0 && j < n - 1) {
                const t0 = tan[3 * j],
                    t1 = tan[3 * j + 1],
                    t2 = tan[3 * j + 2];
                const w0 = wid[3 * j],
                    w1 = wid[3 * j + 1],
                    w2 = wid[3 * j + 2];
                const n0 = t1 * w2 - t2 * w1,
                    n1 = t2 * w0 - t0 * w2,
                    n2 = t0 * w1 - t1 * w0;
                const b0 = 2 * raw[3 * j] - raw[3 * j - 3] - raw[3 * j + 3];
                const b1 = 2 * raw[3 * j + 1] - raw[3 * j - 2] - raw[3 * j + 4];
                const b2 = 2 * raw[3 * j + 2] - raw[3 * j - 1] - raw[3 * j + 5];
                sum += n0 * b0 + n1 * b1 + n2 * b2;
            }
            j++;
        }
        inside.fill(sum > 0 ? -1 : 1, i, j);
        i = j;
    }

    return { n, classes, pos, pos2, wid, wid2, bounds, inside };
};

// ---------------------------------------------------------------------------------------------
// Drawing

/**
 * A cross-section: half width a, half thickness b, superellipse exponent p (rounded shapes), and t, how far it is
 * from the coil's circle (0) to the element's own shape (1), for the other shapes and the face and edge colours.
 */
type Profile = { a: number; b: number; p: number; t: number };

/** Which part of a helix's or strand's cross-section a vertex is on. */
const EDGE_PLUS = 0,
    FACE_PLUS = 1,
    EDGE_MINUS = 2,
    FACE_MINUS = 3,
    NO_REGION = 255;

/**
 * The points round a cross-section, in order. "circle": M points evenly round (coil, worm, nucleic acid, and a
 * rounded section without its own colours could use it too). The others go round four sides - the +W edge, the +N
 * face, the -W edge, the -N face - each side from corner to corner with its own end points, so that a side can
 * have its own colour and a sharp edge with its own normals.
 */
type Layout = {
    shape: "circle" | RibbonShape;
    P: number;
    /** 1 where point j is joined to point j+1 (round the ring). */
    joins: Uint8Array;
    joinCount: number;
    region: Uint8Array;
    /** The point's angle on the coil's circle (where the section starts from), and along its side, 0 to 1. */
    cosT: Float64Array;
    sinT: Float64Array;
    sigma: Float64Array;
    /** Piped: angle round its tube, for points on an edge. */
    cosPsi: Float64Array;
    sinPsi: Float64Array;
};

/** Piped sections: the band's half thickness as a fraction of the tubes' radius. */
const PIPE_BAND = 0.4;
const PIPE_JOIN = Math.asin(PIPE_BAND);

const makeLayout = (shape: "circle" | RibbonShape, M: number): Layout => {
    const sides: number[] =
        shape === "circle"
            ? []
            : shape === "piped"
              ? [Math.max(7, M - 1), M / 4 + 1, Math.max(7, M - 1), M / 4 + 1]
              : [M / 4 + 1, M / 4 + 1, M / 4 + 1, M / 4 + 1];
    const P = shape === "circle" ? M : sides.reduce((s, k) => s + k, 0);
    const layout: Layout = {
        shape,
        P,
        joins: new Uint8Array(P),
        joinCount: 0,
        region: new Uint8Array(P).fill(NO_REGION),
        cosT: new Float64Array(P),
        sinT: new Float64Array(P),
        sigma: new Float64Array(P),
        cosPsi: new Float64Array(P),
        sinPsi: new Float64Array(P),
    };
    if (shape === "circle") {
        // Offset so that the corners of a box, at 45 degrees, are always among the vertices.
        const offset = (M / 4) % 2 === 0 ? 0 : Math.PI / M;
        for (let k = 0; k < M; k++) {
            const th = offset + (2 * Math.PI * k) / M;
            layout.cosT[k] = Math.cos(th);
            layout.sinT[k] = Math.sin(th);
            layout.joins[k] = 1;
        }
        layout.joinCount = M;
        return layout;
    }
    let j = 0;
    for (let side = 0; side < 4; side++) {
        const k = sides[side];
        for (let q = 0; q < k; q++, j++) {
            const sigma = q / (k - 1);
            // Where it starts, on the coil's circle: on one of the circle's M points, so that this ring and the
            // coil's are the same points where they meet (no cracks). A side with more points than the circle
            // has across it (a piped edge) starts with some of them together.
            const th = -Math.PI / 4 + (side * Math.PI) / 2 + ((Math.round((sigma * M) / 4) / (M / 4)) * Math.PI) / 2;
            layout.cosT[j] = Math.cos(th);
            layout.sinT[j] = Math.sin(th);
            layout.sigma[j] = sigma;
            layout.region[j] = side;
            layout.joins[j] = q < k - 1 ? 1 : 0;
            if (side === EDGE_PLUS || side === EDGE_MINUS) {
                const psi =
                    side === EDGE_PLUS
                        ? -(Math.PI - PIPE_JOIN) + 2 * (Math.PI - PIPE_JOIN) * sigma
                        : PIPE_JOIN + 2 * (Math.PI - PIPE_JOIN) * sigma;
                layout.cosPsi[j] = Math.cos(psi);
                layout.sinPsi[j] = Math.sin(psi);
            }
        }
    }
    layout.joinCount = layout.joins.reduce((s, x) => s + x, 0);
    return layout;
};

const smoothstep = (x: number) => (x <= 0 ? 0 : x >= 1 ? 1 : x * x * (3 - 2 * x));

/** Unit superellipse factors round a layout for one exponent: positions and (unnormalised) normals. */
type Shape = { fx: Float64Array; fy: Float64Array; gx: Float64Array; gy: Float64Array };

/**
 * Draws pieces of prepared segments into preallocated arrays. One instance per drawRibbons call;
 * methods rather than closures, so the engine optimises them once.
 */
class RibbonWriter {
    readonly M: number;
    readonly half: number;
    private readonly layouts = new Map<string, Layout>();
    private readonly shapes = new Map<Layout, Map<number, Shape>>();

    positions!: Float32Array;
    normals!: Float32Array;
    colours!: Float32Array;
    owners!: Uint32Array;
    indices!: Uint32Array;
    /** RibbonMesh.regionMix, or null when the style colours no region. */
    mix: Float32Array | null = null;
    vertexCount = 0;
    indexCount = 0;

    // The segment being drawn.
    seg!: PreparedSegment;
    draw!: RibbonSegmentDraw;
    n = 0;

    // Scratch.
    private readonly frame = new Float64Array(6);
    private readonly W = new Float64Array(6);
    private readonly T = new Float64Array(3);
    private speed = 1;
    private readonly prof: Profile = { a: 0, b: 0, p: 2, t: 0 };
    private readonly pA: Profile = { a: 0, b: 0, p: 2, t: 0 };
    private readonly pB: Profile = { a: 0, b: 0, p: 2, t: 0 };
    private readonly lo: Profile = { a: 0, b: 0, p: 2, t: 0 };
    private readonly hi: Profile = { a: 0, b: 0, p: 2, t: 0 };
    private readonly point = new Float64Array(4);
    private readonly rgba = new Float64Array(4);

    constructor(readonly style: RibbonStyle) {
        this.M = Math.max(8, 4 * Math.round(style.profileVertices / 4));
        this.half = Math.max(1, Math.ceil(style.samplesPerResidue / 2));
    }

    layout(shape: "circle" | RibbonShape): Layout {
        let layout = this.layouts.get(shape);
        if (!layout) {
            layout = makeLayout(shape, this.M);
            this.layouts.set(shape, layout);
        }
        return layout;
    }

    /** The layout of residue i's piece: helices and strands in their style's shape, everything else round. */
    layoutOf(i: number): Layout {
        const c = this.seg.classes[i];
        if (c === RIBBON_HELIX) return this.layout(this.style.helixShape ?? "rounded");
        if (c === RIBBON_STRAND) return this.layout(this.style.strandShape ?? "rounded");
        return this.layout("circle");
    }

    shapeFor(layout: Layout, p: number): Shape {
        const key = Math.round(p * 64) / 64;
        let byP = this.shapes.get(layout);
        if (!byP) this.shapes.set(layout, (byP = new Map()));
        let s = byP.get(key);
        if (s) return s;
        const P = layout.P;
        const fx = new Float64Array(P),
            fy = new Float64Array(P),
            gx = new Float64Array(P),
            gy = new Float64Array(P);
        const e = 2 / key,
            g = 2 - 2 / key;
        for (let k = 0; k < P; k++) {
            const c = layout.cosT[k],
                sn = layout.sinT[k];
            fx[k] = Math.sign(c) * Math.pow(Math.abs(c), e);
            fy[k] = Math.sign(sn) * Math.pow(Math.abs(sn), e);
            gx[k] = Math.sign(c) * Math.pow(Math.abs(c), g);
            gy[k] = Math.sign(sn) * Math.pow(Math.abs(sn), g);
        }
        s = { fx, fy, gx, gy };
        if (byP.size < 256) byP.set(key, s);
        return s;
    }

    setSegment(seg: PreparedSegment, draw: RibbonSegmentDraw) {
        this.seg = seg;
        this.draw = draw;
        this.n = seg.n;
    }

    // --- Shape of the cross-section ---

    coilRadiusAt(u: number): number {
        const radii = this.draw.radii;
        return radii ? Math.max(0.05, catmullRom(radii, 1, 0, this.n, u)) : this.style.coilRadius;
    }

    base(c: number, u: number, out: Profile): Profile {
        const st = this.style;
        out.t = 1;
        if (c === RIBBON_HELIX) {
            out.a = st.helixHalfWidth;
            out.b = st.thickness;
            out.p = st.helixExponent;
        } else if (c === RIBBON_STRAND) {
            out.a = st.strandHalfWidth;
            out.b = st.thickness;
            out.p = st.strandExponent;
        } else if (c === RIBBON_NUCLEIC) {
            out.a = st.nucleicHalfWidth;
            out.b = st.thickness;
            out.p = st.nucleicExponent;
        } else {
            const r = this.coilRadiusAt(u);
            out.a = r;
            out.b = r;
            out.p = 2;
            out.t = 0;
        }
        return out;
    }

    /** Is residue i's piece an arrowhead: the last residue of a strand, or of a strand's drawn part. */
    isArrow(i: number): boolean {
        const cls = this.seg.classes;
        return cls[i] === RIBBON_STRAND && (i === this.n - 1 || cls[i + 1] !== RIBBON_STRAND || !this.draw.drawn[i + 1]);
    }

    /** The cross-section of residue i's piece at u (within the piece). */
    profileAt(i: number, u: number, out: Profile): Profile {
        const seg = this.seg,
            cls = seg.classes,
            st = this.style;
        const s = seg.bounds[i],
            e = seg.bounds[i + 1];
        const c = cls[i];
        if (c === RIBBON_STRAND && this.isArrow(i)) {
            const f = e > s ? Math.min(1, Math.max(0, (u - s) / (e - s))) : 1;
            const r = this.coilRadiusAt(e);
            out.a = st.arrowHalfWidth + (r - st.arrowHalfWidth) * f;
            out.b = st.thickness + (r - st.thickness) * f;
            out.p = st.strandExponent + (2 - st.strandExponent) * smoothstep(f);
            out.t = 1 - smoothstep(f);
            return out;
        }
        let x: Profile, y: Profile, f: number;
        if (u < i) {
            if (i === 0 || cls[i - 1] === c) return this.base(c, u, out);
            // Coming in from something else: from the coil's circle at the boundary.
            x = this.base(RIBBON_COIL, s, this.pA);
            y = this.base(c, u, this.pB);
            f = smoothstep(i > s ? (u - s) / (i - s) : 1);
        } else {
            if (i === this.n - 1 || cls[i + 1] === c) return this.base(c, u, out);
            x = this.base(c, u, this.pA);
            y = this.base(RIBBON_COIL, e, this.pB);
            f = smoothstep(e > i ? (u - i) / (e - i) : 1);
        }
        out.a = x.a + (y.a - x.a) * f;
        out.b = x.b + (y.b - x.b) * f;
        out.p = x.p + (y.p - x.p) * f;
        out.t = x.t + (y.t - x.t) * f;
        return out;
    }

    /** Does the cross-section change along the first (in) or second (out) half of piece i? */
    tapers(i: number, second: boolean): boolean {
        const cls = this.seg.classes,
            c = cls[i],
            n = this.n;
        if (c === RIBBON_STRAND && this.isArrow(i)) return true;
        const other = second ? (i < n - 1 ? cls[i + 1] : c) : i > 0 ? cls[i - 1] : c;
        if (other !== c) return true;
        return !!this.draw.radii && c === RIBBON_COIL;
    }

    /**
     * Point k of a square or piped section with half width a and half thickness b, t of the way from the ellipse
     * through the coil's circle to the shape itself: x, y and the unit normal, into this.point.
     */
    shapedPoint(layout: Layout, k: number, a: number, b: number, t: number): void {
        const out = this.point;
        const c = layout.cosT[k],
            sn = layout.sinT[k];
        // Where it starts: on the ellipse (the coil's circle when a = b).
        const ex = a * c,
            ey = b * sn;
        let enx = c / (a > 1e-9 ? a : 1e-9),
            eny = sn / (b > 1e-9 ? b : 1e-9);
        const el = Math.sqrt(enx * enx + eny * eny) || 1;
        enx /= el;
        eny /= el;
        // Where it goes.
        let sx: number, sy: number, snx: number, sny: number;
        const side = layout.region[k],
            sigma = layout.sigma[k];
        if (layout.shape === "square") {
            if (side === EDGE_PLUS) {
                sx = a;
                sy = b * (2 * sigma - 1);
                snx = 1;
                sny = 0;
            } else if (side === FACE_PLUS) {
                sx = a * (1 - 2 * sigma);
                sy = b;
                snx = 0;
                sny = 1;
            } else if (side === EDGE_MINUS) {
                sx = -a;
                sy = b * (1 - 2 * sigma);
                snx = -1;
                sny = 0;
            } else {
                sx = a * (2 * sigma - 1);
                sy = -b;
                snx = 0;
                sny = -1;
            }
        } else {
            // Piped: tubes of radius rt at the edges, joined by a band PIPE_BAND of that thick.
            const rt = Math.min(b, a / (1 + Math.cos(PIPE_JOIN)));
            const hb = PIPE_BAND * rt;
            const centre = a - rt;
            const x0 = centre - rt * Math.cos(PIPE_JOIN);
            if (side === EDGE_PLUS || side === EDGE_MINUS) {
                const cp = layout.cosPsi[k],
                    sp = layout.sinPsi[k];
                sx = (side === EDGE_PLUS ? centre : -centre) + rt * cp;
                sy = rt * sp;
                snx = cp;
                sny = sp;
            } else if (side === FACE_PLUS) {
                sx = x0 * (1 - 2 * sigma);
                sy = hb;
                snx = 0;
                sny = 1;
            } else {
                sx = x0 * (2 * sigma - 1);
                sy = -hb;
                snx = 0;
                sny = -1;
            }
        }
        out[0] = ex + (sx - ex) * t;
        out[1] = ey + (sy - ey) * t;
        let nx = enx + (snx - enx) * t,
            ny = eny + (sny - eny) * t;
        const l = Math.sqrt(nx * nx + ny * ny) || 1;
        nx /= l;
        ny /= l;
        out[2] = nx;
        out[3] = ny;
    }

    // --- Sampling ---

    /** Rings in the two halves of piece i: [before the knot, after it]. */
    steps(i: number): [number, number] {
        const s = this.seg.bounds[i],
            e = this.seg.bounds[i + 1];
        const first = i - s,
            second = e - i;
        return [
            first > 1e-9 ? Math.max(1, Math.round(2 * this.half * first)) : 0,
            second > 1e-9 ? Math.max(1, Math.round(2 * this.half * second)) : 0,
        ];
    }

    sampleU(i: number, k: number, stepsA: number, stepsB: number): number {
        const s = this.seg.bounds[i],
            e = this.seg.bounds[i + 1];
        if (k < stepsA) return s + ((i - s) * k) / stepsA;
        return stepsB > 0 ? i + ((e - i) * (k - stepsA)) / stepsB : i;
    }

    hasShoulder(i: number, runStart: boolean): boolean {
        return !runStart && this.seg.classes[i] === RIBBON_STRAND && this.isArrow(i);
    }

    // --- Geometry ---

    /** Centre line, tangent and width direction at u. */
    frameAt(u: number): void {
        const seg = this.seg,
            frame = this.frame,
            T = this.T,
            W = this.W;
        evalSpline3(seg.pos, seg.pos2, this.n, u, frame);
        const speed = len3(frame[3], frame[4], frame[5]);
        if (speed > 1e-9) {
            T[0] = frame[3] / speed;
            T[1] = frame[4] / speed;
            T[2] = frame[5] / speed;
        }
        this.speed = speed > 1e-9 ? speed : 1;
        evalSpline3(seg.wid, seg.wid2, this.n, u, W);
        if (!orthonormalise(W, 0, T, 0)) anyPerpendicular(T, 0, W, 0);
    }

    /** The colour, if any, of a region of residue i's section in place of the residue's own. */
    regionColour(i: number, region: number): ArrayLike<number> | null {
        if (region === NO_REGION) return null;
        const c = this.seg.classes[i],
            st = this.style;
        const edge = region === EDGE_PLUS || region === EDGE_MINUS;
        if (c === RIBBON_HELIX) {
            if (edge) return st.helixEdgeColour ?? null;
            const insideRegion = this.seg.inside[i] < 0 ? FACE_MINUS : FACE_PLUS;
            return region === insideRegion ? (st.helixInsideColour ?? null) : null;
        }
        if (c === RIBBON_STRAND && edge) return st.strandEdgeColour ?? null;
        return null;
    }

    /**
     * Emit one ring of residue i's piece at u. normalMode 0: surface normals; +1 / -1: every
     * normal along +T / -T (caps and the arrow's shoulder). Returns its first vertex.
     */
    ring(i: number, u: number, normalMode: number, profile: Profile | null, tapering: boolean): number {
        this.frameAt(u);
        const layout = this.layoutOf(i);
        const P = layout.P,
            W = this.W,
            T = this.T,
            frame = this.frame;
        const p = profile ?? this.profileAt(i, u, this.prof);
        let a = p.a,
            b = p.b;
        // Rates of change of the half widths, for the normals where the section tapers.
        let aRate = 0,
            bRate = 0;
        if (normalMode === 0 && tapering) {
            const s = this.seg.bounds[i],
                e = this.seg.bounds[i + 1];
            const h = 1e-3;
            const lo = Math.max(s, u - h),
                hi = Math.min(e, u + h);
            if (hi > lo) {
                this.profileAt(i, lo, this.lo);
                this.profileAt(i, hi, this.hi);
                aRate = (this.hi.a - this.lo.a) / (hi - lo);
                bRate = (this.hi.b - this.lo.b) / (hi - lo);
            }
        }
        const Nx = T[1] * W[2] - T[2] * W[1],
            Ny = T[2] * W[0] - T[0] * W[2],
            Nz = T[0] * W[1] - T[1] * W[0];
        const aniso = this.draw.aniso;
        if (aniso && this.seg.classes[i] === RIBBON_COIL) {
            const n = this.n;
            const ax = catmullRom(aniso, 3, 0, n, u),
                ay = catmullRom(aniso, 3, 1, n, u),
                az = catmullRom(aniso, 3, 2, n, u);
            a *= len3(W[0] * ax, W[1] * ay, W[2] * az);
            b *= len3(Nx * ax, Ny * ay, Nz * az);
        }
        const superellipse = layout.shape === "circle" || layout.shape === "rounded";
        const sh = superellipse ? this.shapeFor(layout, p.p) : null;
        const first = this.vertexCount;
        const pd = this.positions,
            nd = this.normals,
            cd = this.colours,
            od = this.owners;
        let pi = 3 * first,
            ci = 4 * first;
        const cx = frame[0],
            cy = frame[1],
            cz = frame[2];
        const tScaleA = a > 1e-9 ? aRate / a / this.speed : 0;
        const tScaleB = b > 1e-9 ? bRate / b / this.speed : 0;
        const ia = 1 / (a > 1e-9 ? a : 1e-9),
            ib = 1 / (b > 1e-9 ? b : 1e-9);
        const col = this.draw.colours;
        const base0 = col[4 * i],
            base1 = col[4 * i + 1],
            base2 = col[4 * i + 2],
            base3 = col[4 * i + 3];
        const owner = this.draw.owners[i];
        const t = p.t;
        const point = this.point;
        for (let k = 0; k < P; k++) {
            let x: number, y: number, gx: number, gy: number;
            if (sh) {
                x = a * sh.fx[k];
                y = b * sh.fy[k];
                gx = sh.gx[k] * ia;
                gy = sh.gy[k] * ib;
                const gl = Math.sqrt(gx * gx + gy * gy) || 1;
                gx /= gl;
                gy /= gl;
            } else {
                this.shapedPoint(layout, k, a, b, t);
                x = point[0];
                y = point[1];
                gx = point[2];
                gy = point[3];
            }
            pd[pi] = cx + x * W[0] + y * Nx;
            pd[pi + 1] = cy + x * W[1] + y * Ny;
            pd[pi + 2] = cz + x * W[2] + y * Nz;
            if (normalMode === 0) {
                const along = -(gx * x * tScaleA + gy * y * tScaleB);
                let nx = gx * W[0] + gy * Nx + along * T[0];
                let ny = gx * W[1] + gy * Ny + along * T[1];
                let nz = gx * W[2] + gy * Nz + along * T[2];
                const l = len3(nx, ny, nz) || 1;
                nx /= l;
                ny /= l;
                nz /= l;
                nd[pi] = nx;
                nd[pi + 1] = ny;
                nd[pi + 2] = nz;
            } else {
                nd[pi] = normalMode * T[0];
                nd[pi + 1] = normalMode * T[1];
                nd[pi + 2] = normalMode * T[2];
            }
            pi += 3;
            // The section's own colours come in with its shape (t), so a coloured face or edge does not start
            // with a jump where the ribbon leaves the coil.
            const rc = this.regionColour(i, layout.region[k]);
            if (rc) {
                if (this.mix) this.mix[first + k] = t;
                cd[ci] = base0 + (rc[0] - base0) * t;
                cd[ci + 1] = base1 + (rc[1] - base1) * t;
                cd[ci + 2] = base2 + (rc[2] - base2) * t;
                cd[ci + 3] = base3 + ((rc[3] ?? 1) - base3) * t;
            } else {
                cd[ci] = base0;
                cd[ci + 1] = base1;
                cd[ci + 2] = base2;
                cd[ci + 3] = base3;
            }
            ci += 4;
            od[first + k] = owner;
        }
        this.vertexCount += P;
        return first;
    }

    /** Join two consecutive rings of a piece with quads, where the section's points are joined. */
    join(layout: Layout, r0: number, r1: number): void {
        const P = layout.P,
            joins = layout.joins,
            id = this.indices;
        let ii = this.indexCount;
        for (let k = 0; k < P; k++) {
            if (!joins[k]) continue;
            const k1 = k + 1 === P ? 0 : k + 1;
            id[ii++] = r0 + k;
            id[ii++] = r0 + k1;
            id[ii++] = r1 + k1;
            id[ii++] = r0 + k;
            id[ii++] = r1 + k1;
            id[ii++] = r1 + k;
        }
        this.indexCount = ii;
    }

    /** Join two rings in the same plane (the arrow's shoulder) all the way round. */
    joinFlat(layout: Layout, r0: number, r1: number): void {
        const P = layout.P,
            id = this.indices;
        let ii = this.indexCount;
        for (let k = 0; k < P; k++) {
            const k1 = k + 1 === P ? 0 : k + 1;
            id[ii++] = r0 + k;
            id[ii++] = r0 + k1;
            id[ii++] = r1 + k1;
            id[ii++] = r0 + k;
            id[ii++] = r1 + k1;
            id[ii++] = r1 + k;
        }
        this.indexCount = ii;
    }

    /** Close ring r (just emitted) with a fan; facing +1 for a far end, -1 for a near one. */
    cap(i: number, layout: Layout, r: number, facing: number): void {
        // The ring's frame is still current.
        const v = this.vertexCount,
            T = this.T,
            frame = this.frame;
        this.positions[3 * v] = frame[0];
        this.positions[3 * v + 1] = frame[1];
        this.positions[3 * v + 2] = frame[2];
        this.normals[3 * v] = facing * T[0];
        this.normals[3 * v + 1] = facing * T[1];
        this.normals[3 * v + 2] = facing * T[2];
        const col = this.draw.colours;
        for (let k = 0; k < 4; k++) this.colours[4 * v + k] = col[4 * i + k];
        this.owners[v] = this.draw.owners[i];
        this.vertexCount++;
        const P = layout.P,
            id = this.indices;
        let ii = this.indexCount;
        for (let k = 0; k < P; k++) {
            const k1 = k + 1 === P ? 0 : k + 1;
            if (facing > 0) {
                id[ii++] = v;
                id[ii++] = r + k;
                id[ii++] = r + k1;
            } else {
                id[ii++] = v;
                id[ii++] = r + k1;
                id[ii++] = r + k;
            }
        }
        this.indexCount = ii;
    }

    /** Vertices and indices piece i will need. */
    count(i: number): [number, number] {
        const draw = this.draw,
            n = this.n,
            layout = this.layoutOf(i),
            P = layout.P;
        const runStart = i === 0 || !draw.drawn[i - 1];
        const runEnd = i === n - 1 || !draw.drawn[i + 1];
        const [a, b] = this.steps(i);
        const rings = a + b + 1;
        let verts = rings * P,
            idx = (rings - 1) * 6 * layout.joinCount;
        if (runStart) {
            verts += P + 1;
            idx += 3 * P;
        }
        if (runEnd) {
            verts += P + 1;
            idx += 3 * P;
        }
        if (this.hasShoulder(i, runStart)) {
            verts += 2 * P;
            idx += 6 * P;
        }
        return [verts, idx];
    }

    piece(i: number): void {
        const draw = this.draw,
            n = this.n,
            seg = this.seg,
            layout = this.layoutOf(i);
        const s = seg.bounds[i];
        const runStart = i === 0 || !draw.drawn[i - 1];
        const runEnd = i === n - 1 || !draw.drawn[i + 1];
        const [stepsA, stepsB] = this.steps(i);
        if (this.hasShoulder(i, runStart)) {
            // The arrow's shoulder: a flat face from the end of the piece before out to the
            // arrow's base, drawn in this piece's section.
            const inner = this.ring(i, s, -1, this.profileAt(i - 1, s, this.pA), false);
            const outer = this.ring(i, s, -1, this.profileAt(i, s, this.pB), false);
            this.joinFlat(layout, inner, outer);
        }
        const tapersIn = this.tapers(i, false),
            tapersOut = this.tapers(i, true);
        let previous = -1;
        const rings = stepsA + stepsB + 1;
        for (let k = 0; k < rings; k++) {
            const u = this.sampleU(i, k, stepsA, stepsB);
            const r = this.ring(i, u, 0, null, u < i ? tapersIn : tapersOut);
            if (previous >= 0) this.join(layout, previous, r);
            previous = r;
        }
        if (runStart) {
            const r = this.ring(i, s, -1, null, false);
            this.cap(i, layout, r, -1);
        }
        if (runEnd) {
            const r = this.ring(i, this.sampleU(i, rings - 1, stepsA, stepsB), 1, null, false);
            this.cap(i, layout, r, 1);
        }
    }
}

/**
 * Draw any number of prepared segments into one mesh. `segments[k]` is drawn as `draws[k]`.
 */
export const drawRibbons = (segments: PreparedSegment[], draws: RibbonSegmentDraw[], style: RibbonStyle): RibbonMesh =>
    drawRibbonsWithRoom(segments, draws, style).mesh;

/**
 * drawRibbons, with room left at the end of every array for `extraVertices` vertices and `extraIndices` indices
 * more, which the caller fills (e.g. drawStickBases): so that the whole mesh is allocated once. Returns where that
 * room starts.
 */
export const drawRibbonsWithRoom = (
    segments: PreparedSegment[],
    draws: RibbonSegmentDraw[],
    style: RibbonStyle,
    extraVertices = 0,
    extraIndices = 0
): { mesh: RibbonMesh; vertexCount: number; indexCount: number } => {
    const writer = new RibbonWriter(style);
    const drawable = (seg: PreparedSegment, i: number, draw: RibbonSegmentDraw) => draw.drawn[i] && seg.bounds[i + 1] > seg.bounds[i];

    // Count first, so every array is made once at its final size.
    let verts = 0,
        idx = 0;
    for (let s = 0; s < segments.length; s++) {
        const seg = segments[s];
        if (seg.n < 2) continue;
        writer.setSegment(seg, draws[s]);
        for (let i = 0; i < seg.n; i++) {
            if (!drawable(seg, i, draws[s])) continue;
            const [v, x] = writer.count(i);
            verts += v;
            idx += x;
        }
    }
    writer.positions = new Float32Array(3 * (verts + extraVertices));
    writer.normals = new Float32Array(3 * (verts + extraVertices));
    writer.colours = new Float32Array(4 * (verts + extraVertices));
    writer.owners = new Uint32Array(verts + extraVertices);
    writer.indices = new Uint32Array(idx + extraIndices);
    writer.mix = styleHasRegionColours(style) ? new Float32Array(verts + extraVertices) : null;

    for (let s = 0; s < segments.length; s++) {
        const seg = segments[s];
        if (seg.n < 2) continue;
        writer.setSegment(seg, draws[s]);
        for (let i = 0; i < seg.n; i++) {
            if (drawable(seg, i, draws[s])) writer.piece(i);
        }
    }

    return {
        mesh: {
            positions: writer.positions,
            normals: writer.normals,
            colours: writer.colours,
            indices: writer.indices,
            vertexOwners: writer.owners,
            ...(writer.mix ? { regionMix: writer.mix } : {}),
        },
        vertexCount: writer.vertexCount,
        indexCount: writer.indexCount,
    };
};
