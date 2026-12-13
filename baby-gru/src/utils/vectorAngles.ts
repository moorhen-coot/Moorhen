type Point = [number, number, number];
type Segment = [Point, Point];

/** Ends closer than this are the same point: a measure chain's vectors share their atoms exactly. */
const SAME_POINT = 1e-3;

const sub = (a: Point, b: Point): Point => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const dot = (a: Point, b: Point) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const cross = (a: Point, b: Point): Point => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const length = (a: Point) => Math.sqrt(dot(a, a));
const distance = (a: Point, b: Point) => length(sub(a, b));
const degrees = (radians: number) => (radians * 180) / Math.PI;

/** Two vectors as the four atoms of a torsion: p1-p2 is a, p3-p4 is b, p2 and p3 the ends facing each other. */
const torsionPoints = (a: Segment, b: Segment): [Point, Point, Point, Point] => {
    const nearest = (seg: Segment, other: Segment) =>
        Math.min(distance(seg[1], other[0]), distance(seg[1], other[1])) <=
        Math.min(distance(seg[0], other[0]), distance(seg[0], other[1]));
    const [p1, p2] = nearest(a, b) ? a : [a[1], a[0]];
    const [p4, p3] = nearest(b, a) ? b : [b[1], b[0]];
    return [p1, p2, p3, p4];
};

export type VectorAngle = { kind: "angle" | "dihedral"; degrees: number };

/**
 * What two vectors measure between them, given their ends.
 *
 * Sharing an end, they make an angle there (0 to 180°). Sharing none, they are read as the first
 * and last bonds of a torsion, giving the dihedral of the four ends (-180 to 180°, IUPAC sign). Each vector's end nearer the other one is taken as the inner atom, so which way
 * round either was drawn does not matter.
 *
 * Null for what measures nothing: a vector of no length, or two that are the same.
 */
export const angleBetweenVectors = (a: Segment, b: Segment): VectorAngle | null => {
    if (distance(a[0], a[1]) < SAME_POINT || distance(b[0], b[1]) < SAME_POINT) return null;

    const shared: [number, number][] = [];
    for (const i of [0, 1]) for (const j of [0, 1]) if (distance(a[i], b[j]) < SAME_POINT) shared.push([i, j]);
    if (shared.length > 1) return null;

    if (shared.length === 1) {
        const [i, j] = shared[0];
        const u = sub(a[1 - i], a[i]);
        const v = sub(b[1 - j], b[j]);
        const cosine = Math.max(-1, Math.min(1, dot(u, v) / (length(u) * length(v))));
        return { kind: "angle", degrees: degrees(Math.acos(cosine)) };
    }

    const [p1, p2, p3, p4] = torsionPoints(a, b);
    const b1 = sub(p2, p1);
    const b2 = sub(p3, p2);
    const b3 = sub(p4, p3);
    const n2 = cross(b2, b3);
    return { kind: "dihedral", degrees: degrees(Math.atan2(length(b2) * dot(b1, n2), dot(cross(b1, b2), n2))) };
};

/**
 * Where to draw what two vectors measure, as an arc: at the shared end for an angle, swept from
 * one vector to the other; round the middle of the inner pair of ends for a dihedral, swept from
 * the first vector to the last as seen down that axis.
 *
 * `orientation` is an arc object's (column-major, columns the arc's x, y and axis): an arc starts
 * on its x and sweeps towards its y. Null where angleBetweenVectors is, and for an angle of 0 or
 * 180°, which has no plane to draw in.
 */
export type AngleArc = {
    kind: "angle" | "dihedral";
    origin: Point;
    orientation: number[];
    radius: number;
    sweepDegrees: number;
};

/**
 * Just outside the middle of an arc of this frame, radius and sweep, from its origin: where an
 * arc object's label goes (see getThreeDObjectsLabelBuffers), so that it moves with the arc.
 */
export const arcLabelOffset = (orientation: number[], radius: number, sweepDegrees: number): Point => {
    const half = (sweepDegrees * Math.PI) / 360;
    const out = 1.4 * radius;
    return [0, 1, 2].map(i => out * (Math.cos(half) * orientation[i] + Math.sin(half) * orientation[4 + i])) as Point;
};

const unit = (a: Point): Point => {
    const l = length(a);
    return [a[0] / l, a[1] / l, a[2] / l];
};
/** Of a, the part across `axis` (a unit vector). */
const across = (a: Point, axis: Point): Point => {
    const along = dot(a, axis);
    return [a[0] - along * axis[0], a[1] - along * axis[1], a[2] - along * axis[2]];
};
/** An arc frame starting on x and sweeping towards `to`, in the plane of the two. */
const arcFrame = (x: Point, to: Point): number[] | null => {
    // No frame from an arm of no length (a vector along the axis of a dihedral has no part across it):
    // the test below is 0 < 0 for one, and its unit vector is not a number
    if (length(x) < SAME_POINT || length(to) < SAME_POINT) return null;
    const normal = cross(x, to);
    if (length(normal) < 1e-6 * length(x) * length(to)) return null;
    const ux = unit(x);
    const uz = unit(normal);
    const uy = cross(uz, ux);
    return [...ux, 0, ...uy, 0, ...uz, 0, 0, 0, 0, 1];
};

/**
 * How far an angle's arc stops short of each of its two vectors, along the arc (Å): clear of the
 * vector's tube and of the arc's own (0.08 Å).
 */
export const ARC_END_GAP = 0.15;

/** An arc frame and sweep with `gap` (radians) cut off each end: the middle stays where it was. */
const trimmedArc = (orientation: number[], sweepDegrees: number, gap: number) => {
    const [c, s] = [Math.cos(gap), Math.sin(gap)];
    const x = [0, 1, 2].map(i => c * orientation[i] + s * orientation[4 + i]);
    const y = [0, 1, 2].map(i => -s * orientation[i] + c * orientation[4 + i]);
    return { orientation: [...x, 0, ...y, 0, ...orientation.slice(8)], sweepDegrees: sweepDegrees - (2 * gap * 180) / Math.PI };
};

export const angleArc = (a: Segment, b: Segment): AngleArc | null => {
    const measured = angleBetweenVectors(a, b);
    if (!measured) return null;

    if (measured.kind === "angle") {
        let vertex: Point = a[0];
        let armA: Point = a[1];
        let armB: Point = b[1];
        for (const i of [0, 1])
            for (const j of [0, 1]) if (distance(a[i], b[j]) < SAME_POINT) [vertex, armA, armB] = [a[i], a[1 - i], b[1 - j]];
        const u = sub(armA, vertex);
        const v = sub(armB, vertex);
        const orientation = arcFrame(u, v);
        if (!orientation) return null;
        // Inside the shorter arm, so the arc sits between the two.
        const radius = 0.35 * Math.min(length(u), length(v));
        // Short of both vectors, so it does not run into them; at most a quarter of a small angle
        // off each end, so some arc is left.
        const sweep = (measured.degrees * Math.PI) / 180;
        const gap = Math.min(ARC_END_GAP / radius, sweep / 4);
        return { kind: "angle", origin: vertex, radius, ...trimmedArc(orientation, measured.degrees, gap) };
    }

    const [p1, p2, p3, p4] = torsionPoints(a, b);
    const axis = sub(p3, p2);
    if (length(axis) < SAME_POINT) return null;
    const uAxis = unit(axis);
    const orientation = arcFrame(across(sub(p1, p2), uAxis), across(sub(p4, p3), uAxis));
    if (!orientation) return null;
    const middle: Point = [(p2[0] + p3[0]) / 2, (p2[1] + p3[1]) / 2, (p2[2] + p3[2]) / 2];
    const radius = 0.5 * Math.min(length(sub(p2, p1)), length(sub(p4, p3)));
    const sweepDegrees = Math.abs(measured.degrees);
    return { kind: "dihedral", origin: middle, orientation, radius, sweepDegrees };
};
