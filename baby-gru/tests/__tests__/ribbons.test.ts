/**
 * Moorhen's own ribbons (src/utils/ribbons): the shape depends on the coordinates and secondary
 * structure only - not on sampling, not on what is drawn - and is smooth, closed and outward
 * facing; strands end in arrowheads, cut-short strands too; colours, selections and owners are
 * per residue.
 */
import { describe, expect, it } from "@jest/globals";
import * as fs from "fs";
import * as path from "path";
import { cidMatchesAtom, parseCid, parseMultiCid } from "../../src/utils/ribbons/cidMatcher";
import { resetRibbonSecondaryStructureCall, ribbonSecondaryStructure } from "../../src/utils/ribbons/moorhenRibbons";
import { DrawnBaseStyle, drawBases } from "../../src/utils/ribbons/ribbonBases";
import {
    RibbonBuildOptions,
    RibbonColourRule,
    SecondaryStructureSource,
    buildRibbonMesh,
    recolourRibbonVertices,
    ribbonOwnerColours,
} from "../../src/utils/ribbons/ribbonBuilder";
import {
    RIBBON_COIL,
    RIBBON_HELIX,
    RIBBON_NUCLEIC,
    RIBBON_STRAND,
    RibbonMesh,
    RibbonShape,
    RibbonStyle,
    defaultRibbonStyle,
    drawRibbons,
    naturalSplineSecondDerivatives,
    prepareSegment,
} from "../../src/utils/ribbons/ribbonGeometry";
import { TraceAtomInfo, buildRibbonTrace } from "../../src/utils/ribbons/ribbonTrace";

// A protein: 8 coil, 11 helix, 4 coil, 7 strand, 5 coil residues, CA 3.8 Å apart throughout.
const CLASSES = [
    ...Array(8).fill(RIBBON_COIL),
    ...Array(11).fill(RIBBON_HELIX),
    ...Array(4).fill(RIBBON_COIL),
    ...Array(7).fill(RIBBON_STRAND),
    ...Array(5).fill(RIBBON_COIL),
];

/** CA positions for CLASSES: a wandering coil, an ideal alpha helix, a pleated strand. */
const proteinTrace = (): Float64Array => {
    const pts: number[][] = [];
    let p = [0, 0, 0];
    const push = (q: number[]) => {
        pts.push(q);
        p = q;
    };
    // Coil: steps of 3.8 Å turning gently.
    for (let i = 0; i < 8; i++) push([p[0] + 3.8 * Math.cos(0.5 * i), p[1] + 3.8 * Math.sin(0.5 * i), p[2] + (i % 3) * 0.4]);
    // Helix along z from the last point: radius 2.3, 100 degrees and 1.5 Å a residue.
    const h0 = [p[0] + 2.3, p[1], p[2] + 1.5];
    for (let i = 0; i < 11; i++) {
        const t = ((100 * Math.PI) / 180) * i;
        push([h0[0] - 2.3 * Math.cos(t), h0[1] - 2.3 * Math.sin(t), h0[2] + 1.5 * i]);
    }
    for (let i = 0; i < 4; i++) push([p[0] + 2.7, p[1] + 2.7, p[2] - 0.5]);
    // Strand along x, pleated by 0.9 Å in z.
    for (let i = 0; i < 7; i++) push([p[0] + 3.3, p[1] + 0.2, p[2] + (i % 2 ? 1.8 : -1.8) * 0.5]);
    for (let i = 0; i < 5; i++) push([p[0] + 2.0, p[1] - 3.0, p[2] + 0.5]);
    return Float64Array.from(pts.flat());
};

const N = CLASSES.length;
const colours = (n: number) => {
    const c = new Float32Array(4 * n);
    for (let i = 0; i < n; i++) c.set([i / n, 0.5, 1 - i / n, 1], 4 * i);
    return c;
};
const ownersOf = (n: number) => Uint32Array.from({ length: n }, (_, i) => i);
const allDrawn = (n: number) => new Uint8Array(n).fill(1);

const style = (overrides: Partial<RibbonStyle> = {}): RibbonStyle => ({ ...defaultRibbonStyle(), ...overrides });

const draw = (drawn: Uint8Array, st: RibbonStyle, classes = CLASSES, guide = proteinTrace()) =>
    drawRibbons(
        [prepareSegment({ guide, classes: Uint8Array.from(classes) })],
        [{ drawn, colours: colours(classes.length), owners: ownersOf(classes.length) }],
        st
    );

/**
 * How many vertices a ring of a residue's piece has: a coil's goes evenly round (M), a helix's or strand's goes
 * round four sides, each with its own corner points (rounded and square: M/4 + 1 a side; piped: tubes of
 * max(7, M - 1) points at the edges and M/4 + 1 across each face).
 */
const ringSize = (cls: number, st: RibbonStyle) => {
    const M = Math.max(8, 4 * Math.round(st.profileVertices / 4));
    if (cls !== RIBBON_HELIX && cls !== RIBBON_STRAND) return M;
    const shape = (cls === RIBBON_HELIX ? st.helixShape : st.strandShape) ?? "rounded";
    return shape === "piped" ? 2 * Math.max(7, M - 1) + 2 * (M / 4 + 1) : M + 4;
};

const key = (m: RibbonMesh, v: number) =>
    `${m.positions[3 * v].toFixed(4)},${m.positions[3 * v + 1].toFixed(4)},${m.positions[3 * v + 2].toFixed(4)}`;

/** Signed volume of a closed triangle mesh: positive when its triangles face outwards. */
const signedVolume = (m: RibbonMesh) => {
    let v = 0;
    const p = m.positions;
    for (let t = 0; t < m.indices.length; t += 3) {
        const [a, b, c] = [m.indices[t], m.indices[t + 1], m.indices[t + 2]].map(i => [p[3 * i], p[3 * i + 1], p[3 * i + 2]]);
        v += (a[0] * (b[1] * c[2] - b[2] * c[1]) - a[1] * (b[0] * c[2] - b[2] * c[0]) + a[2] * (b[0] * c[1] - b[1] * c[0])) / 6;
    }
    return v;
};

describe("splines", () => {
    it("the natural spline's second derivatives satisfy the spline equations, zero at the ends", () => {
        const y = Float64Array.from([0, 1, 0, 2, 5, 3]);
        const m = naturalSplineSecondDerivatives(y, 6, 1);
        expect(m[0]).toBe(0);
        expect(m[5]).toBe(0);
        for (let i = 1; i < 5; i++) expect(m[i - 1] + 4 * m[i] + m[i + 1]).toBeCloseTo(6 * (y[i + 1] - 2 * y[i] + y[i - 1]), 10);
    });
});

/** The fraction of triangles that face the way their first vertex's normal does. */
const normalsAgree = (m: RibbonMesh) => {
    const p = m.positions,
        n = m.normals;
    let agree = 0,
        total = 0;
    for (let t = 0; t < m.indices.length; t += 3) {
        const [a, b, c] = [m.indices[t], m.indices[t + 1], m.indices[t + 2]];
        const e1 = [p[3 * b] - p[3 * a], p[3 * b + 1] - p[3 * a + 1], p[3 * b + 2] - p[3 * a + 2]];
        const e2 = [p[3 * c] - p[3 * a], p[3 * c + 1] - p[3 * a + 1], p[3 * c + 2] - p[3 * a + 2]];
        const f = [e1[1] * e2[2] - e1[2] * e2[1], e1[2] * e2[0] - e1[0] * e2[2], e1[0] * e2[1] - e1[1] * e2[0]];
        if (Math.hypot(...f) < 1e-9) continue;
        total++;
        if (f[0] * n[3 * a] + f[1] * n[3 * a + 1] + f[2] * n[3 * a + 2] > 0) agree++;
    }
    return agree / total;
};

/** Whether every vertex of `coarse` is a vertex of `fine` (to 1e-4 Å). */
const coarseInFine = (coarse: RibbonMesh, fine: RibbonMesh) => {
    const fineKeys = new Set(Array.from({ length: fine.positions.length / 3 }, (_, v) => key(fine, v)));
    for (let v = 0; v < coarse.positions.length / 3; v++) if (!fineKeys.has(key(coarse, v))) return false;
    return fine.positions.length > coarse.positions.length;
};

describe("ribbon geometry", () => {
    it("is closed and faces outwards", () => {
        const m = draw(allDrawn(N), style());
        expect(signedVolume(m)).toBeGreaterThan(0);
        // Every vertex normal agrees with the triangles around it.
        expect(normalsAgree(m)).toBeGreaterThan(0.99);
    });

    it("has the same shape at any sampling: every coarse vertex is a fine vertex", () => {
        expect(coarseInFine(draw(allDrawn(N), style({ samplesPerResidue: 4 })), draw(allDrawn(N), style({ samplesPerResidue: 8 })))).toBe(
            true
        );
    });

    it("draws part of a chain exactly where the whole chain goes", () => {
        const full = draw(allDrawn(N), style());
        const part = new Uint8Array(N);
        for (let i = 10; i <= 27; i++) part[i] = 1; // part of the helix, the coil, part of the strand
        const partial = draw(part, style());
        // Residues away from the cut are identical, vertex for vertex.
        const byOwner = (m: RibbonMesh, o: number) => {
            const keys: string[] = [];
            for (let v = 0; v < m.vertexOwners.length; v++) if (m.vertexOwners[v] === o) keys.push(key(m, v));
            return new Set(keys);
        };
        for (const residue of [12, 15, 20, 22, 25]) {
            const f = byOwner(full, residue),
                p = byOwner(partial, residue);
            expect(p.size).toBeGreaterThan(0);
            for (const k of p) expect(f.has(k)).toBe(true);
        }
        // Nothing of the undrawn residues.
        for (let v = 0; v < partial.vertexOwners.length; v++) {
            expect(partial.vertexOwners[v]).toBeGreaterThanOrEqual(10);
            expect(partial.vertexOwners[v]).toBeLessThanOrEqual(27);
        }
    });

    /** The widest a residue's piece gets (largest distance of its vertices from their ring's centre). */
    const halfWidthsAlong = (m: RibbonMesh, owner: number, M: number) => {
        // A piece's vertices are its rings, M at a time, from its first vertex (then perhaps a
        // cap's centre).
        const widths: number[] = [];
        const first = m.vertexOwners.indexOf(owner);
        for (let v = first; v + M <= m.vertexOwners.length; v += M) {
            if (m.vertexOwners[v] !== owner || m.vertexOwners[v + M - 1] !== owner) continue;
            let cx = 0,
                cy = 0,
                cz = 0;
            for (let k = 0; k < M; k++) {
                cx += m.positions[3 * (v + k)];
                cy += m.positions[3 * (v + k) + 1];
                cz += m.positions[3 * (v + k) + 2];
            }
            cx /= M;
            cy /= M;
            cz /= M;
            let w = 0;
            for (let k = 0; k < M; k++)
                w = Math.max(
                    w,
                    Math.hypot(m.positions[3 * (v + k)] - cx, m.positions[3 * (v + k) + 1] - cy, m.positions[3 * (v + k) + 2] - cz)
                );
            widths.push(w);
        }
        return widths;
    };

    it("ends a strand in an arrowhead, and a strand cut short too", () => {
        const st = style();
        const lastStrand = 29;
        const full = draw(allDrawn(N), st);
        const P = ringSize(RIBBON_STRAND, st);
        const fullWidths = halfWidthsAlong(full, lastStrand, P);
        expect(Math.max(...fullWidths)).toBeGreaterThan(st.arrowHalfWidth * 0.99);
        expect(Math.min(...fullWidths)).toBeLessThan(st.coilRadius * 1.5);
        // Drawn up to the middle of the strand: the last drawn residue is an arrowhead.
        const part = new Uint8Array(N);
        for (let i = 0; i <= 26; i++) part[i] = 1;
        const cut = draw(part, st);
        const cutWidths = halfWidthsAlong(cut, 26, P);
        expect(Math.max(...cutWidths)).toBeGreaterThan(st.arrowHalfWidth * 0.99);
        // ... which it is not when the whole strand is drawn.
        expect(Math.max(...halfWidthsAlong(full, 26, P))).toBeLessThan(st.arrowHalfWidth * 0.9);
    });

    it.each(["rounded", "square", "piped"] as RibbonShape[])(
        "joins coil to helix and strand without a step, %s: where pieces meet, their rings are the same points",
        shape => {
            const st = style({ helixShape: shape, strandShape: shape });
            const m = draw(allDrawn(N), st);
            // Where the owner changes, the ring before ends one piece and the ring after starts the next - except
            // after the first piece (which ends with its start cap) and at the arrowhead, whose base is a step by
            // design. A coil's ring and a helix's or strand's have different numbers of vertices (the corners of
            // its sides are doubled) but the same points.
            let checked = 0;
            for (let b = 1; b < m.vertexOwners.length; b++) {
                const o0 = m.vertexOwners[b - 1],
                    o1 = m.vertexOwners[b];
                if (o0 === o1 || o0 === 0 || o1 === 29) continue;
                const P0 = ringSize(CLASSES[o0], st),
                    P1 = ringSize(CLASSES[o1], st);
                const before = new Set(Array.from({ length: P0 }, (_, k) => key(m, b - P0 + k)));
                const after = new Set(Array.from({ length: P1 }, (_, k) => key(m, b + k)));
                expect([...after].sort()).toEqual([...before].sort());
                checked++;
            }
            expect(checked).toBeGreaterThan(20);
        }
    );

    it("does not flip in a helix or strand: the width direction turns less than 90 degrees a residue", () => {
        const prepared = prepareSegment({ guide: proteinTrace(), classes: Uint8Array.from(CLASSES) });
        for (let i = 1; i < N; i++) {
            const dot =
                prepared.wid[3 * i] * prepared.wid[3 * i - 3] +
                prepared.wid[3 * i + 1] * prepared.wid[3 * i - 2] +
                prepared.wid[3 * i + 2] * prepared.wid[3 * i - 1];
            expect(dot).toBeGreaterThan(0);
        }
        // In the helix, the width runs along the helix axis (z here), and in the strand across
        // the strand within the sheet (y here, the pleat being in z).
        for (let i = 9; i < 18; i++) expect(Math.abs(prepared.wid[3 * i + 2])).toBeGreaterThan(0.8);
        for (let i = 24; i < 29; i++) expect(Math.abs(prepared.wid[3 * i + 1])).toBeGreaterThan(0.8);
    });

    it("colours each residue's piece its own colour, and names it as owner", () => {
        const m = draw(allDrawn(N), style());
        const c = colours(N);
        for (let v = 0; v < m.vertexOwners.length; v++) {
            const o = m.vertexOwners[v];
            expect(m.colours[4 * v]).toBeCloseTo(c[4 * o], 6);
            expect(m.colours[4 * v + 2]).toBeCloseTo(c[4 * o + 2], 6);
        }
    });

    it("draws a worm's radii, smoothly", () => {
        const classes = Array(12).fill(RIBBON_COIL);
        const guide = new Float64Array(36);
        for (let i = 0; i < 12; i++) guide.set([3.8 * i, Math.sin(i), 0], 3 * i);
        const radii = Float32Array.from({ length: 12 }, (_, i) => 0.5 + 0.1 * i);
        const m = drawRibbons(
            [prepareSegment({ guide, classes: Uint8Array.from(classes) })],
            [{ drawn: allDrawn(12), colours: colours(12), owners: ownersOf(12), radii }],
            style()
        );
        // Near residue 6 the tube's radius is residue 6's.
        let best = Infinity,
            r = 0;
        for (let v = 0; v < m.positions.length / 3; v++) {
            const d = Math.abs(m.positions[3 * v] - 3.8 * 6);
            if (d < best) {
                best = d;
                r = Math.hypot(m.positions[3 * v + 1] - Math.sin(6), m.positions[3 * v + 2]);
            }
        }
        expect(r).toBeGreaterThan(1.0);
        expect(r).toBeLessThan(1.25);
    });
});

/** Atoms for a chain of `n` residues: an amino acid CA trace or a nucleotide backbone. */
const atom = (
    name: string,
    x: number,
    y: number,
    z: number,
    resNo: number,
    resName = "ALA",
    chain = "A",
    model = "1",
    extra: Partial<TraceAtomInfo> = {}
): TraceAtomInfo => ({
    x,
    y,
    z,
    name,
    element: name[0],
    mol_name: model,
    chain_id: chain,
    res_no: String(resNo),
    res_name: resName,
    ...extra,
});

describe("cross sections and colours of helices and strands", () => {
    const SHAPES: RibbonShape[] = ["rounded", "square", "piped"];
    const HELIX_MID = 13,
        STRAND_MID = 26,
        COIL = [3, 21, 32];
    const INSIDE = [1, 0, 0, 1],
        HELIX_EDGE = [0, 1, 0, 1],
        STRAND_EDGE = [0, 0, 1, 1];
    const colourOf = (m: RibbonMesh, v: number) => Array.from(m.colours.slice(4 * v, 4 * v + 4));
    const same = (a: number[], b: ArrayLike<number>) => a.every((x, k) => Math.abs(x - b[k]) < 1e-6);
    const verticesOf = (m: RibbonMesh, owner: number) => {
        const vs: number[] = [];
        for (let v = 0; v < m.vertexOwners.length; v++) if (m.vertexOwners[v] === owner) vs.push(v);
        return vs;
    };
    const coloured = (shape: RibbonShape = "rounded") =>
        style({
            helixShape: shape,
            strandShape: shape,
            helixInsideColour: INSIDE,
            helixEdgeColour: HELIX_EDGE,
            strandEdgeColour: STRAND_EDGE,
        });

    it.each(SHAPES)("%s: is closed, faces outwards, and has the same shape at any sampling", shape => {
        const st = style({ helixShape: shape, strandShape: shape });
        const m = draw(allDrawn(N), st);
        expect(signedVolume(m)).toBeGreaterThan(0);
        expect(normalsAgree(m)).toBeGreaterThan(0.99);
        expect(coarseInFine(draw(allDrawn(N), { ...st, samplesPerResidue: 4 }), draw(allDrawn(N), { ...st, samplesPerResidue: 8 }))).toBe(
            true
        );
    });

    it("square sections have sharp edges, rounded ones do not", () => {
        // Each side of a section has its own corner points: two vertices in one place, with the normals of the
        // two sides meeting there - at right angles when square, the same when rounded.
        const cornerNormalDots = (shape: RibbonShape) => {
            const m = draw(allDrawn(N), style({ strandShape: shape }));
            const byKey = new Map<string, number[]>();
            for (const v of verticesOf(m, STRAND_MID)) {
                const k = key(m, v);
                byKey.set(k, [...(byKey.get(k) ?? []), v]);
            }
            const dots: number[] = [];
            for (const vs of byKey.values()) {
                if (vs.length !== 2) continue;
                const [a, b] = vs;
                dots.push(
                    m.normals[3 * a] * m.normals[3 * b] +
                        m.normals[3 * a + 1] * m.normals[3 * b + 1] +
                        m.normals[3 * a + 2] * m.normals[3 * b + 2]
                );
            }
            return dots;
        };
        const square = cornerNormalDots("square"),
            rounded = cornerNormalDots("rounded");
        expect(square.length).toBeGreaterThan(8);
        expect(Math.max(...square.map(Math.abs))).toBeLessThan(0.05);
        expect(rounded.length).toBeGreaterThan(8);
        expect(Math.min(...rounded)).toBeGreaterThan(0.99);
    });

    it("piped sections are thicker at the edges than across the middle", () => {
        // Within a ring of the middle of the strand: the vertices furthest across the strand (the tubes) stand
        // further off the centre plane than those nearest the middle (the band).
        const st = style({ strandShape: "piped" });
        const m = draw(allDrawn(N), st);
        const prepared = prepareSegment({ guide: proteinTrace(), classes: Uint8Array.from(CLASSES) });
        const W = [prepared.wid[3 * STRAND_MID], prepared.wid[3 * STRAND_MID + 1], prepared.wid[3 * STRAND_MID + 2]];
        const P = ringSize(RIBBON_STRAND, st);
        const first = m.vertexOwners.indexOf(STRAND_MID);
        // The ring through the residue's knot: the middle one of its piece.
        const rings = Math.floor(verticesOf(m, STRAND_MID).length / P);
        const r0 = first + P * Math.floor(rings / 2);
        const pts = Array.from({ length: P }, (_, k) => [0, 1, 2].map(d => m.positions[3 * (r0 + k) + d]));
        const centre = [0, 1, 2].map(d => pts.reduce((s, p) => s + p[d], 0) / P);
        const across = pts.map(p => (p[0] - centre[0]) * W[0] + (p[1] - centre[1]) * W[1] + (p[2] - centre[2]) * W[2]);
        const off = pts.map((p, k) => {
            const d = [0, 1, 2].map(i => p[i] - centre[i] - across[k] * W[i]);
            return Math.hypot(...d);
        });
        const halfWidth = Math.max(...across.map(Math.abs));
        const middle = Math.max(...off.filter((_, k) => Math.abs(across[k]) < 0.3 * halfWidth));
        const edges = Math.max(...off.filter((_, k) => Math.abs(across[k]) > 0.7 * halfWidth));
        expect(edges).toBeGreaterThan(1.8 * middle);
    });

    it.each(SHAPES)("%s: colours the inside of a helix, the edges of helices and strands, and nothing of the coil", shape => {
        const m = draw(allDrawn(N), coloured(shape));
        const base = colours(N);
        // The helix: its inside face, its edges, and the rest (the outside face) in the residue's own colour.
        const guide = proteinTrace();
        const axis = [guide[3 * 8] + 2.3, guide[3 * 8 + 1]]; // the ideal helix runs along z through here
        const radial = (v: number) => Math.hypot(m.positions[3 * v] - axis[0], m.positions[3 * v + 1] - axis[1]);
        const inside: number[] = [],
            outside: number[] = [];
        let edge = 0;
        for (const v of verticesOf(m, HELIX_MID)) {
            const c = colourOf(m, v);
            if (same(INSIDE, c)) inside.push(radial(v));
            else if (same(HELIX_EDGE, c)) edge++;
            else if (same(c, base.slice(4 * HELIX_MID, 4 * HELIX_MID + 4))) outside.push(radial(v));
        }
        expect(inside.length).toBeGreaterThan(10);
        expect(outside.length).toBeGreaterThan(10);
        expect(edge).toBeGreaterThan(10);
        const mean = (xs: number[]) => xs.reduce((s, x) => s + x, 0) / xs.length;
        expect(mean(inside)).toBeLessThan(mean(outside) - 0.2);
        // The strand: edges, and faces in the residue's colour; no helix colours.
        const strand = verticesOf(m, STRAND_MID).map(v => colourOf(m, v));
        expect(strand.filter(c => same(STRAND_EDGE, c)).length).toBeGreaterThan(10);
        expect(strand.filter(c => same(c, base.slice(4 * STRAND_MID, 4 * STRAND_MID + 4))).length).toBeGreaterThan(10);
        expect(strand.some(c => same(INSIDE, c) || same(HELIX_EDGE, c))).toBe(false);
        // The coil: its own colour throughout.
        for (const o of COIL) for (const v of verticesOf(m, o)) expect(same(colourOf(m, v), base.slice(4 * o, 4 * o + 4))).toBe(true);
    });

    it("fades the colours in from the coil, as the shape does", () => {
        // The helix's first residue starts from the coil's circle in its own colour and grows its colours with its
        // shape: in between, colours part way.
        const m = draw(allDrawn(N), coloured());
        const own = Array.from(colours(N).slice(4 * 8, 4 * 9));
        const coilKeys = new Set(verticesOf(m, 7).map(v => key(m, v)));
        let atJoin = 0,
            between = 0;
        for (const v of verticesOf(m, 8)) {
            const c = colourOf(m, v);
            if (coilKeys.has(key(m, v))) {
                expect(same(own, c)).toBe(true);
                atJoin++;
            } else if (![own, INSIDE, HELIX_EDGE].some(x => same(x, c))) between++;
        }
        expect(atJoin).toBeGreaterThan(8);
        expect(between).toBeGreaterThan(8);
    });

    it("draws exactly the same shape with colours as without", () => {
        for (const shape of SHAPES) {
            const plain = draw(allDrawn(N), style({ helixShape: shape, strandShape: shape }));
            const withColours = draw(allDrawn(N), coloured(shape));
            expect(Array.from(withColours.positions)).toEqual(Array.from(plain.positions));
            expect(Array.from(withColours.indices)).toEqual(Array.from(plain.indices));
        }
    });
});

describe("ribbon traces", () => {
    it("splits at chain breaks and leaves out what is not polymer", () => {
        const atoms: TraceAtomInfo[] = [];
        for (let i = 1; i <= 5; i++)
            atoms.push(atom("N", 3.8 * i - 1, 0, 0, i), atom("CA", 3.8 * i, 0, 0, i), atom("C", 3.8 * i + 1, 0, 0, i));
        for (let i = 6; i <= 9; i++) atoms.push(atom("CA", 3.8 * i + 10, 0, 0, i)); // 10 Å gap
        atoms.push(atom("O", 0, 5, 0, 101, "HOH"));
        const trace = buildRibbonTrace(atoms);
        expect(trace.segments.map(s => s.residues.length)).toEqual([5, 4]);
        expect(trace.segments[0].residues[0].cid).toBe("/1/A/1(ALA)");
    });

    it("prefers the first alternate conformation, and names insertion codes as Coot does", () => {
        const atoms = [
            atom("CA", 0, 0, 0, 1),
            atom("CA", 3.8, 1, 0, 2, "SER", "A", "1", { alt_loc: "B", occupancy: 0.4 }),
            atom("CA", 3.8, 0, 0, 2, "SER", "A", "1", { alt_loc: "A", occupancy: 0.6 }),
            { ...atom("CA", 7.6, 0, 0, 2), res_no: "2A" },
        ];
        const trace = buildRibbonTrace(atoms);
        expect(trace.segments[0].guide[4]).toBe(0);
        expect(trace.segments[0].residues[2].cid).toBe("/1/A/2(ALA).A");
    });

    it("puts a nucleotide's boundary at its O3'-P link", () => {
        const atoms: TraceAtomInfo[] = [];
        for (let r = 0; r < 6; r++) {
            atoms.push(
                atom("P", 6 * r, 1, 0, r + 1, "G"),
                atom("C3'", 6 * r + 4, 1, 0, r + 1, "G"),
                atom("O3'", 6 * r + 5, 1, 0, r + 1, "G")
            );
        }
        const trace = buildRibbonTrace(atoms);
        expect(trace.segments[0].kind).toBe("nucleic");
        const seg = trace.segments[0];
        const prepared = prepareSegment({
            guide: seg.guide,
            classes: new Uint8Array(6).fill(RIBBON_NUCLEIC),
            boundaryPoints: seg.boundaryPoints,
        });
        // C3' at 6r + 4, the link at 6r + 5.5: 1.5/6 of the way from one C3' to the next.
        for (let i = 1; i < 6; i++) expect(prepared.bounds[i]).toBeCloseTo(i - 1 + 0.25, 2);
    });
});

describe("CIDs", () => {
    const a = (over: Partial<Parameters<typeof cidMatchesAtom>[1]> = {}) => ({
        model: "1",
        chain: "A",
        seqNum: 23,
        insCode: "",
        resName: "ALA",
        atomName: "CA",
        element: "C",
        altLoc: "",
        ...over,
    });
    it("reads the forms Moorhen writes", () => {
        for (const cid of [
            "//A",
            "/1/A/23(ALA)",
            "//A/10-30",
            "/*/*/*/*",
            "//A/23/CA:*",
            "/1/A/23(ALA).B",
            "//A,B/20-25",
            "//A/(ALA,GLY)",
            "//A/-5--1",
            "//A/23/[C]",
        ]) {
            expect(parseCid(cid)).not.toBeNull();
        }
        expect(parseCid("A/23")).toBeNull();
        expect(parseCid("{//A & //B}")).toBeNull();
        expect(parseMultiCid("//A||//B")).toHaveLength(2);
    });
    it("matches residues and atoms as MMDB does", () => {
        const m = (cid: string, over = {}) => cidMatchesAtom(parseCid(cid)!, a(over));
        expect(m("//A")).toBe(true);
        expect(m("//B")).toBe(false);
        expect(m("//A/10-30")).toBe(true);
        expect(m("//A/24-30")).toBe(false);
        expect(m("//A/23(GLY)")).toBe(false);
        expect(m("//A/23/CB")).toBe(false);
        expect(m("//A/23/CA")).toBe(true);
        expect(m("/2/A")).toBe(false);
        expect(m("//A/23.B", { insCode: "B" })).toBe(true);
        expect(m("//A/23.B")).toBe(false);
        expect(m("/1/A/23(ALA).B", { insCode: "B" })).toBe(true);
        expect(m("//A/23/CA:A")).toBe(true); // no altloc: selected by any
        expect(m("//A/-5--1", { seqNum: -3 })).toBe(true);
        expect(m("//!B")).toBe(true);
    });
    it("reads a number without an insertion code as the residue without one, as gemmi and MMDB do", () => {
        // gemmi on 1ibm (129 and 129A in chain A): //A/129 -> 129; //A/129.* -> 129, 129A; //A/128-129 -> 128, 129;
        // //A/129-130 -> 129, 129A, 130; //A/129.A-130 -> 129A, 130
        const m = (cid: string, seqNum: number, insCode = "") => cidMatchesAtom(parseCid(cid)!, a({ seqNum, insCode }));
        expect(m("//A/129", 129)).toBe(true);
        expect(m("//A/129", 129, "A")).toBe(false);
        expect(m("//A/129.*", 129, "A")).toBe(true);
        expect(m("//A/129.*", 129)).toBe(true);
        expect(m("//A/129.A", 129)).toBe(false);
        expect(m("//A/128-129", 129)).toBe(true);
        expect(m("//A/128-129", 129, "A")).toBe(false);
        expect(m("//A/129-130", 129, "A")).toBe(true);
        expect(m("//A/129-130", 130, "A")).toBe(false);
        expect(m("//A/129.A-130", 129)).toBe(false);
        expect(m("//A/129.A-130", 129, "B")).toBe(true);
        expect(m("/1/A/129(ALA).A", 129, "A")).toBe(true);
        expect(m("/1/A/129(ALA).A", 129)).toBe(false);
    });
    it("reads model 0 as every model, as gemmi does (the sequence viewer's /0/A/36-60)", () => {
        expect(parseCid("/0/A/36-60")!.models).toBeNull();
        expect(cidMatchesAtom(parseCid("/0/A/20-30")!, a({ model: "2" }))).toBe(true);
        expect(cidMatchesAtom(parseCid("/2/A/20-30")!, a({ model: "1" }))).toBe(false);
    });
});

describe("building ribbons from rules", () => {
    const atoms: TraceAtomInfo[] = [];
    for (let i = 1; i <= 12; i++) atoms.push(atom("CA", 3.8 * i, Math.sin(i), 0, i, "ALA", "A"));
    for (let i = 1; i <= 6; i++) atoms.push(atom("CA", 3.8 * i, 20 + Math.sin(i), 0, i, "GLY", "B"));
    const trace = buildRibbonTrace(atoms);
    const none: SecondaryStructureSource = { kind: "none" };
    const colourOfOwner = (result: Awaited<ReturnType<typeof buildRibbonMesh>>, cid: string) => {
        const o = result.owners.indexOf(cid);
        const v = result.mesh.vertexOwners.indexOf(o);
        return Array.from(result.mesh.colours.slice(4 * v, 4 * v + 4)).map(x => Math.round(x * 100) / 100);
    };

    it("applies colour rules in order, a later one over an earlier", async () => {
        const result = await buildRibbonMesh(trace, {
            style: style(),
            secondaryStructure: none,
            secondaryStructureKey: "none",
            selection: "/*/*/*/*",
            colourRules: [
                { cid: "//A", rgba: [1, 0, 0, 1] },
                { cid: "//B", rgba: [0, 0, 1, 1] },
                { cid: "//A/5", rgba: [0, 1, 0, 1] },
            ],
        });
        expect(colourOfOwner(result, "/1/A/4(ALA)")).toEqual([1, 0, 0, 1]);
        expect(colourOfOwner(result, "/1/A/5(ALA)")).toEqual([0, 1, 0, 1]);
        expect(colourOfOwner(result, "/1/B/3(GLY)")).toEqual([0, 0, 1, 1]);
    });

    it("draws the selection less the exclusions, within the restriction", async () => {
        const result = await buildRibbonMesh(trace, {
            style: style(),
            secondaryStructure: none,
            secondaryStructureKey: "none",
            selection: "//A||//B/1-3",
            excluded: ["//A/1-2"],
            restrict: "//A/1-10||//B",
            colourRules: [],
        });
        expect(result.owners).toEqual([
            ...Array.from({ length: 8 }, (_, i) => `/1/A/${i + 3}(ALA)`),
            "/1/B/1(GLY)",
            "/1/B/2(GLY)",
            "/1/B/3(GLY)",
        ]);
    });

    it("asks for help with a CID it cannot read", async () => {
        const asked: string[] = [];
        const result = await buildRibbonMesh(trace, {
            style: style(),
            secondaryStructure: none,
            secondaryStructureKey: "none",
            selection: "{//A & //A/1-3}",
            colourRules: [],
            resolveCid: async cid => {
                asked.push(cid);
                return new Set(["1/A/1/CA", "1/A/2/CA", "1/A/3/CA"]);
            },
        });
        expect(asked).toEqual(["{//A & //A/1-3}"]);
        expect(result.owners).toEqual(["/1/A/1(ALA)", "/1/A/2(ALA)", "/1/A/3(ALA)"]);
    });

    it("colours hundreds of per-residue rules quickly", async () => {
        const big: TraceAtomInfo[] = [];
        for (let c = 0; c < 10; c++)
            for (let i = 1; i <= 400; i++) big.push(atom("CA", 3.8 * i, 30 * c, 0, i, "ALA", String.fromCharCode(65 + c)));
        const bigTrace = buildRibbonTrace(big);
        const rules = big.map((x, i) => ({ cid: `//${x.chain_id}/${x.res_no}`, rgba: [i / 4000, 0, 0, 1] }));
        const start = performance.now();
        const result = await buildRibbonMesh(bigTrace, {
            style: style(),
            secondaryStructure: none,
            secondaryStructureKey: "none",
            selection: "//",
            colourRules: rules,
        });
        expect(performance.now() - start).toBeLessThan(5000);
        expect(colourOfOwner(result, "/1/C/200(ALA)")[0]).toBeCloseTo(Math.round((999 / 4000) * 100) / 100, 2);
    });

    it("reads Coot's secondary structure codes: helix 6, strand 1 and bulge 2", async () => {
        const codes = new Map<string, number>([
            ["1/A/3", 6],
            ["1/A/4", 1],
            ["1/A/5", 2],
            ["1/A/6", 4],
        ]);
        const result = await buildRibbonMesh(trace, {
            style: style(),
            secondaryStructure: { kind: "codes", codes },
            secondaryStructureKey: "codes",
            selection: "//A",
            colourRules: [],
        });
        expect(result.mesh.positions.length).toBeGreaterThan(0);
    });
});

describe("secondary structure from Coot", () => {
    it("uses the new call when there is one", async () => {
        resetRibbonSecondaryStructureCall();
        const fetch = async (command: string) =>
            command === "get_ribbon_secondary_structure"
                ? [{ resNum: 4, insCode: "", modelNumber: 1, chainId: "A", intUserData: 1 }]
                : null;
        const header = await ribbonSecondaryStructure({}, 3, 0, ["1"], fetch);
        expect(header).toEqual({ kind: "codes", codes: new Map([["1/A/4", 1]]) });
    });

    it("asks for the new call first, falls back to the calculation per model, and gives up on the header without it", async () => {
        const calls: string[] = [];
        const fetch = async (command: string, args: unknown[]) => {
            calls.push(`${command}(${args.join(",")})`);
            if (command === "get_ribbon_secondary_structure") return null;
            return [{ resNum: 1, insCode: "", modelNumber: Number(args[1]), chainId: "A", intUserData: 6 }];
        };
        resetRibbonSecondaryStructureCall();
        const calc = await ribbonSecondaryStructure({}, 3, 2, ["1", "2"], fetch);
        expect(calc?.kind).toBe("codes");
        expect(calls).toEqual(["get_ribbon_secondary_structure(3,2)", "GetSecondaryStructure(3,1)", "GetSecondaryStructure(3,2)"]);
        // Not asked again once it has failed.
        await ribbonSecondaryStructure({}, 3, 2, ["1"], fetch);
        expect(calls.filter(c => c.startsWith("get_ribbon")).length).toBe(1);
        expect(await ribbonSecondaryStructure({}, 3, 0, ["1"], fetch)).toBeNull();
        expect(await ribbonSecondaryStructure({}, 3, 1, ["1"], fetch)).toEqual({ kind: "none" });
    });

    it("a failure that is not a missing call fails that draw, keeps nothing, and leaves the call on", async () => {
        resetRibbonSecondaryStructureCall();
        let fail = true;
        const calls: string[] = [];
        const fetch = async (command: string) => {
            calls.push(command);
            if (fail) throw new Error("Coot command get_ribbon_secondary_structure failed: bad molecule");
            return [{ resNum: 4, insCode: "", modelNumber: 1, chainId: "A", intUserData: 6 }];
        };
        const atoms = {};
        await expect(ribbonSecondaryStructure(atoms, 3, 0, ["1"], fetch)).rejects.toThrow("bad molecule");
        // Not GetSecondaryStructure or M2T in its place
        expect(calls).toEqual(["get_ribbon_secondary_structure"]);
        // Asked again next time, and then used
        fail = false;
        expect(await ribbonSecondaryStructure(atoms, 3, 0, ["1"], fetch)).toEqual({ kind: "codes", codes: new Map([["1/A/4", 6]]) });
        expect(calls).toEqual(["get_ribbon_secondary_structure", "get_ribbon_secondary_structure"]);
    });
});

/**
 * A strand of nucleotides along x, each base a flat ring in the xy plane above its sugar: a purine's outline (9
 * atoms round its two rings) or a pyrimidine's (6), on an ellipse, which is all the drawing needs.
 */
const PURINE = ["N9", "C8", "N7", "C5", "C6", "N1", "C2", "N3", "C4"];
const PYRIMIDINE = ["N1", "C2", "N3", "C4", "C5", "C6"];
const nucleotides = (names: string[]) => {
    const atoms: TraceAtomInfo[] = [];
    names.forEach((name, r) => {
        const x0 = 6 * r;
        atoms.push(atom("P", x0, 1, 0, r + 1, name), atom("C3'", x0 + 4, 1, 0, r + 1, name), atom("O3'", x0 + 5, 1, 0, r + 1, name));
        atoms.push(atom("C4'", x0 + 3, 1.5, 0, r + 1, name), atom("O4'", x0 + 3.2, 2.8, 0, r + 1, name));
        atoms.push(atom("C1'", x0 + 4.4, 3.3, 0, r + 1, name), atom("C2'", x0 + 5, 2.2, 0, r + 1, name));
        if (name === "HOH") return;
        const ring = ["DA", "DG", "A", "G", "PSU"].includes(name) ? PURINE : PYRIMIDINE;
        ring.forEach((atomName, k) => {
            const t = Math.PI * 1.5 + (2 * Math.PI * k) / ring.length;
            atoms.push(atom(atomName, x0 + 4.4 + 1.3 * Math.cos(t), 6 + 2 * Math.sin(t), 0, r + 1, name));
        });
    });
    return atoms;
};

/** The share of triangles whose winding agrees with their first vertex's normal. */
const outwardShare = (m: RibbonMesh) => {
    let agree = 0,
        total = 0;
    const p = m.positions,
        n = m.normals;
    for (let t = 0; t < m.indices.length; t += 3) {
        const [a, b, c] = [m.indices[t], m.indices[t + 1], m.indices[t + 2]];
        const e1 = [p[3 * b] - p[3 * a], p[3 * b + 1] - p[3 * a + 1], p[3 * b + 2] - p[3 * a + 2]];
        const e2 = [p[3 * c] - p[3 * a], p[3 * c + 1] - p[3 * a + 1], p[3 * c + 2] - p[3 * a + 2]];
        const f = [e1[1] * e2[2] - e1[2] * e2[1], e1[2] * e2[0] - e1[0] * e2[2], e1[0] * e2[1] - e1[1] * e2[0]];
        if (Math.hypot(...f) < 1e-9) continue;
        total++;
        if (f[0] * n[3 * a] + f[1] * n[3 * a + 1] + f[2] * n[3 * a + 2] > 0) agree++;
    }
    return agree / total;
};

describe("nucleotide bases", () => {
    const trace = buildRibbonTrace(nucleotides(["DG", "DT", "DC", "DA", "HOH"]));
    const none = { kind: "none" } as SecondaryStructureSource;
    const options = {
        style: style(),
        secondaryStructure: none,
        secondaryStructureKey: "none",
        selection: "//A/2-3",
        colourRules: [{ cid: "//A/3", rgba: [0, 1, 0, 1] }],
    };
    const styles: DrawnBaseStyle[] = ["StickBases", "DishyBases", "BaseBlocks", "BaseFill"];

    it("keeps the sugar and base atoms of each nucleotide", () => {
        const atoms = trace.segments[0].nucleotideAtoms!;
        expect(Object.keys(atoms[0]).sort()).toEqual([...PURINE, "C1'", "C2'", "C3'", "C4'", "O4'"].sort());
        expect(atoms[1]["C1'"]).toEqual([6 + 4.4, 3.3, 0]);
    });

    it.each(styles)("%s: drawn with the ribbon, in each base's residue's colour and owned by it, facing out", async kind => {
        const without = await buildRibbonMesh(trace, options);
        const withBases = await buildRibbonMesh(trace, { ...options, bases: { kind, sides: 12 } });
        const m = withBases.mesh;
        const first = without.mesh.positions.length / 3;
        expect(m.positions.length / 3).toBeGreaterThan(first);
        const owned = new Set<number>();
        for (let v = first; v < m.positions.length / 3; v++) {
            owned.add(m.vertexOwners[v]);
            if (withBases.owners[m.vertexOwners[v]] === "/1/A/3(DC)") expect(m.colours[4 * v + 1]).toBe(1);
        }
        expect([...owned].sort()).toEqual([0, 1]);
        expect(
            outwardShare(
                drawBases(
                    withBases.owners.map((_, o) => ({
                        atoms: trace.segments[0].nucleotideAtoms![o + 1],
                        resName: "DG",
                        anchor: [0, 0, 0] as [number, number, number],
                        colour: [1, 1, 1, 1],
                        owner: o,
                    })),
                    { kind, sides: 12 }
                )
            )
        ).toBeGreaterThan(0.99);
    });

    it("a ring fill sits thin and just inside a real base's ring, for bonds to rim it; its stick stops at C1'", () => {
        // An adenine (two rings, so a ring outline that turns in at the fused atoms) and a thymine, from 3L1P
        const lines = fs
            .readFileSync(path.join(__dirname, "..", "test_data", "3L1P.pdb"), "utf8")
            .split("\n")
            .filter(line => line.startsWith("ATOM  "));
        const residueAtoms = (resName: string) => {
            const first = lines.find(line => line.slice(17, 20).trim() === resName)!;
            const id = first.slice(17, 27);
            const at: Record<string, [number, number, number]> = {};
            for (const line of lines.filter(l => l.slice(17, 27) === id))
                at[line.slice(12, 16).trim()] = [30, 38, 46].map(c => parseFloat(line.slice(c, c + 8))) as [number, number, number];
            return at;
        };
        type V = number[];
        const sub = (a: V, b: V) => a.map((x, i) => x - b[i]);
        const dot = (a: V, b: V) => a.reduce((t, x, i) => t + x * b[i], 0);
        const cross = (a: V, b: V) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
        const unit = (a: V) => a.map(x => x / Math.hypot(...a));
        const toSegment = (p: V, a: V, b: V) => {
            const ab = sub(b, a);
            const t = Math.max(0, Math.min(1, dot(sub(p, a), ab) / dot(ab, ab)));
            return Math.hypot(
                ...sub(
                    p,
                    a.map((x, i) => x + t * ab[i])
                )
            );
        };
        for (const [resName, ring] of [
            ["DA", PURINE],
            ["DT", PYRIMIDINE],
        ] as const) {
            const at = residueAtoms(resName);
            const input = { atoms: at, resName, anchor: at["C3'"], colour: [1, 1, 1, 1], owner: 0 };
            const fill = drawBases([input], { kind: "BaseFill", sides: 12 });
            const blocks = drawBases([input], { kind: "BaseBlocks", sides: 12 });
            const pts = ring.map(name => at[name]);
            const centre = [0, 1, 2].map(d => pts.reduce((t, p) => t + p[d], 0) / pts.length);
            let newell = [0, 0, 0];
            pts.forEach((p, k) => (newell = newell.map((x, i) => x + cross(p, pts[(k + 1) % pts.length])[i])));
            const normal = unit(newell);
            // The ring in its own plane, and whether a point in that plane is inside it (winding)
            const u = unit(sub(pts[0], centre)),
                w = cross(normal, u);
            const flat = (p: V) => [dot(sub(p, centre), u), dot(sub(p, centre), w)];
            const ring2 = pts.map(flat);
            const inside = (q: V) => {
                let wind = 0;
                ring2.forEach((a, k) => {
                    const b = ring2[(k + 1) % ring2.length];
                    wind += Math.atan2(
                        cross([...a.map((x, i) => x - q[i]), 0], [...b.map((x, i) => x - q[i]), 0])[2],
                        dot(sub(a, q), sub(b, q))
                    );
                });
                return Math.abs(wind) > Math.PI;
            };
            const slab = 2 * (ring.length + 1) + 4 * ring.length;
            const measure = (m: RibbonMesh) => {
                let thick = 0,
                    nearest = Infinity,
                    allInside = true;
                for (let v = 0; v < slab; v++) {
                    const p = [0, 1, 2].map(d => m.positions[3 * v + d]);
                    thick = Math.max(thick, Math.abs(dot(sub(p, centre), normal)));
                    const q = flat(p);
                    if (!inside(q)) allInside = false;
                    ring2.forEach(
                        (a, k) => (nearest = Math.min(nearest, toSegment([...q, 0], [...a, 0], [...ring2[(k + 1) % ring2.length], 0])))
                    );
                }
                return { thick, nearest, allInside };
            };
            const f = measure(fill),
                b = measure(blocks);
            expect(f.thick).toBeLessThan(0.05 + 0.03);
            expect(f.allInside).toBe(true);
            expect(f.nearest).toBeGreaterThan(0.09);
            // Blocks, for comparison: thick, and out to the atoms
            expect(b.thick).toBeGreaterThan(0.2);
            expect(b.nearest).toBeLessThan(0.01);
            // The rest of the fill is its stick, C3' to C1', and the ball at C1': nothing towards the base
            for (let v = slab; v < fill.positions.length / 3; v++) {
                const p = [0, 1, 2].map(d => fill.positions[3 * v + d]);
                expect(Math.min(toSegment(p, at["C3'"], at["C1'"]), Math.hypot(...sub(p, at["C1'"])))).toBeLessThan(0.1 + 1e-4);
            }
        }
    });

    it("sticks run from the C3' on the ribbon to N1 of a purine and O4 of a pyrimidine (or the ring's far edge)", () => {
        const atoms = trace.segments[0].nucleotideAtoms!;
        const reach = (resName: string, r: number) => {
            const m = drawBases([{ atoms: atoms[r], resName, anchor: atoms[r]["C3'"], colour: [1, 1, 1, 1], owner: 0 }], {
                kind: "StickBases",
                sides: 12,
            });
            // The ball's centre: the middle of its vertices (the last ones written)
            const ball = m.positions.slice(3 * 24);
            const c = [0, 1, 2].map(d => {
                let t = 0;
                for (let k = d; k < ball.length; k += 3) t += ball[k];
                return t / (ball.length / 3);
            });
            return c;
        };
        expect(reach("DG", 0)[1]).toBeCloseTo(atoms[0]["N1"][1], 1);
        // A modified purine with no tip of its own: the ring atom furthest from its glycosidic one
        const far = reach("XYZ", 0);
        expect(far[1]).toBeGreaterThan(6);
    });

    it("dishes sit on the base's centre in its plane, as Coot's", () => {
        const atoms = trace.segments[0].nucleotideAtoms!;
        const m = drawBases([{ atoms: atoms[0], resName: "DG", anchor: atoms[0]["C3'"], colour: [1, 1, 1, 1], owner: 0 }], {
            kind: "DishyBases",
            sides: 12,
        });
        // The dish comes first: a purine's is 3.4 across in the plane (z = 0) and 0.14 of that thick
        const dishVerts = (24 + 1) * (24 / 4 + 1);
        let zMax = 0,
            rMax = 0;
        for (let v = 0; v < dishVerts; v++) {
            zMax = Math.max(zMax, Math.abs(m.positions[3 * v + 2]));
            rMax = Math.max(rMax, Math.hypot(m.positions[3 * v] - 4.4, m.positions[3 * v + 1] - 6));
        }
        expect(zMax).toBeCloseTo(0.14 * 3.4, 2);
        expect(rMax).toBeGreaterThan(3.3);
        expect(rMax).toBeLessThan(3.5);
    });

    it("draws the bases alone, without the ribbon, and nothing for a nucleotide with no rings", async () => {
        const alone = await buildRibbonMesh(trace, {
            ...options,
            selection: "//A",
            bases: { kind: "DishyBases", sides: 12 },
            ribbon: false,
        });
        const withRibbon = await buildRibbonMesh(trace, { ...options, selection: "//A", bases: { kind: "DishyBases", sides: 12 } });
        const ribbonOnly = await buildRibbonMesh(trace, { ...options, selection: "//A" });
        expect(alone.mesh.positions.length).toBe(withRibbon.mesh.positions.length - ribbonOnly.mesh.positions.length);
        // Five nucleotides drawn, four with bases (the fifth has no ring atoms)
        expect(new Set(alone.mesh.vertexOwners).size).toBe(4);
    });
});

describe("recolouring a built ribbon", () => {
    // A real file's atoms and its HELIX and SHEET records
    const fromPdb = (file: string) => {
        const lines = fs.readFileSync(path.join(__dirname, "..", "test_data", file), "utf8").split("\n");
        const atoms: TraceAtomInfo[] = lines
            .filter(line => line.startsWith("ATOM  ") || line.startsWith("HETATM"))
            .map(line => ({
                name: line.slice(12, 16).trim(),
                alt_loc: line.slice(16, 17).trim(),
                res_name: line.slice(17, 20).trim(),
                chain_id: line.slice(21, 22).trim(),
                res_no: line.slice(22, 27).trim(),
                x: parseFloat(line.slice(30, 38)),
                y: parseFloat(line.slice(38, 46)),
                z: parseFloat(line.slice(46, 54)),
                occupancy: parseFloat(line.slice(54, 60)),
                element: line.slice(76, 78).trim(),
                mol_name: "1",
            }));
        const helices = lines
            .filter(line => line.startsWith("HELIX "))
            .map(line => ({ chain: line.slice(19, 20), from: parseInt(line.slice(21, 25)), to: parseInt(line.slice(33, 37)) }));
        const strands = lines
            .filter(line => line.startsWith("SHEET "))
            .map(line => ({ chain: line.slice(21, 22), from: parseInt(line.slice(22, 26)), to: parseInt(line.slice(33, 37)) }));
        const secondaryStructure: SecondaryStructureSource = { kind: "header", helices, strands };
        return { trace: buildRibbonTrace(atoms), secondaryStructure };
    };
    const chainRules: RibbonColourRule[] = [
        { cid: "//A", rgba: [0.9, 0.2, 0.2, 1] },
        { cid: "//B", rgba: [0.2, 0.2, 0.9, 1] },
        { cid: "//C", rgba: [0.2, 0.8, 0.2, 1] },
    ];
    // One colour per residue (as a B-factor or pLDDT rule gives), then a range and a two-part CID over them
    const perResidueRules = (trace: ReturnType<typeof buildRibbonTrace>): RibbonColourRule[] => [
        ...trace.segments.flatMap(seg =>
            seg.residues.map((r, i) => ({ cid: `//${r.chain}/${r.seqNum}`, rgba: [(i % 7) / 7, (i % 5) / 5, (i % 3) / 3, 1] }))
        ),
        { cid: "//A/20-30", rgba: [1, 1, 0, 1] },
        { cid: "//A/40-42||//B/1-4", rgba: [0, 1, 1, 1] },
    ];
    const maxDifference = (a: ArrayLike<number>, b: ArrayLike<number>) => {
        expect(a.length).toBe(b.length);
        let worst = 0;
        for (let i = 0; i < a.length; i++) worst = Math.max(worst, Math.abs(a[i] - b[i]));
        return worst;
    };
    const check = async (file: string, ribbonStyle: RibbonStyle, extra: Partial<RibbonBuildOptions> = {}) => {
        const { trace, secondaryStructure } = fromPdb(file);
        const common = { style: ribbonStyle, secondaryStructure, secondaryStructureKey: "header", selection: "/*/*/*/*", ...extra };
        const first = await buildRibbonMesh(trace, { ...common, colourRules: chainRules });
        const newRules = perResidueRules(trace);
        const fresh = await buildRibbonMesh(trace, { ...common, colourRules: newRules });
        // The owners' new colours, without a build, are a new build's
        const ownerColours = await ribbonOwnerColours(trace, first.ownerResidues, newRules);
        expect(Array.from(ownerColours)).toEqual(Array.from(fresh.ownerColours));
        // And so are the vertices' colours, the regions' share kept, with the same geometry
        const recoloured = recolourRibbonVertices(
            first.mesh.colours,
            first.mesh.vertexOwners,
            first.mesh.regionMix,
            first.ownerColours,
            ownerColours
        );
        expect(maxDifference(recoloured, fresh.mesh.colours)).toBeLessThan(1e-6);
        expect(maxDifference(first.mesh.positions, fresh.mesh.positions)).toBe(0);
        // And back again
        const back = recolourRibbonVertices(recoloured, first.mesh.vertexOwners, first.mesh.regionMix, ownerColours, first.ownerColours);
        expect(maxDifference(back, first.mesh.colours)).toBeLessThan(1e-6);
        return first;
    };

    it("plain ribbons: every vertex is its residue's colour, and there is no region mix", async () => {
        const first = await check("5a3h.pdb", style());
        expect(first.mesh.regionMix).toBeUndefined();
        for (let v = 0; v < first.mesh.vertexOwners.length; v += 97) {
            const o = first.mesh.vertexOwners[v];
            expect(Array.from(first.mesh.colours.slice(4 * v, 4 * v + 4))).toEqual(Array.from(first.ownerColours.slice(4 * o, 4 * o + 4)));
        }
    });

    it("coloured helix insides and edges and strand edges keep their colours, fading in as before", async () => {
        const first = await check(
            "5a3h.pdb",
            style({
                helixShape: "piped",
                strandShape: "square",
                helixInsideColour: [1, 0.5, 0, 1],
                helixEdgeColour: [0.1, 0.1, 0.1, 1],
                strandEdgeColour: [1, 1, 1, 1],
            })
        );
        const mix = first.mesh.regionMix!;
        expect(mix).toBeDefined();
        expect(mix.length).toBe(first.mesh.vertexOwners.length);
        // Some vertices wholly the region's, some on their way in, most the residue's
        expect(mix.some(w => w === 1)).toBe(true);
        expect(mix.some(w => w > 0 && w < 1)).toBe(true);
        expect(mix.filter(w => w === 0).length).toBeGreaterThan(mix.length / 3);
    });

    it("nucleic acid with bases, sticks and ring fill, takes its new colours too", async () => {
        await check("3L1P.pdb", style(), { bases: { kind: "StickBases", sides: 12 } });
        const filled = await check("3L1P.pdb", style({ helixEdgeColour: [0, 0, 0, 1] }), { bases: { kind: "BaseFill", sides: 12 } });
        expect(filled.mesh.regionMix!.some(w => w > 0)).toBe(true);
    });

    it("a worm takes its new colours too", async () => {
        await check("5a3h.pdb", style(), { wormRadii: [] });
    });
});
