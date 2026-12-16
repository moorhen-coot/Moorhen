/**
 * Nucleotide bases for Moorhen's own ribbons, in three styles, each base in its residue's colour and owned by its
 * residue like the ribbon piece beside it:
 *
 * - "StickBases" (as Coot's): a stick from the C3' on the ribbon to the far edge of the base (N1 of a purine, O4 of
 *   T or U, N4 of C; for other bases the ring atom furthest from the glycosidic one), with a ball on its end.
 * - "DishyBases" (as Coot's): a dish over the base (radius 3.4 Å for a purine, 2.7 Å for a pyrimidine, 0.14 of that
 *   thick, in the plane of the base's rings), the sugar ring filled in and outlined with sticks and balls, and a
 *   stick from C1' a third of the way to the dish's centre.
 * - "BaseBlocks" (as CCP4MG's base blocks): the base's rings filled in as a flat block, joined to the ribbon by
 *   sticks C3'-C1' and C1' to the base.
 * - "BaseFill": the base's rings filled in thinly, set just inside the ring so that a bonds representation of the
 *   bases (the picture wizard's "Ribbons and bases") rims it; joined to the ribbon by a stick C3'-C1' only, the
 *   bonds drawing C1' to the base.
 *
 * Bases are recognised by their ring atoms, not their names, so modified nucleotides with standard ring atom names
 * (pseudouridine, methylated bases...) are drawn too.
 */
import { RibbonMesh } from "./ribbonGeometry";
import { NucleotideAtoms } from "./ribbonTrace";

/** How a ribbon's nucleotide bases are drawn; "None" leaves them out. */
export type NucleotideBaseStyle = "StickBases" | "DishyBases" | "BaseBlocks" | "BaseFill" | "None";

/** Every NucleotideBaseStyle, for checking one read from parameters or a session. */
export const NUCLEOTIDE_BASE_STYLES: readonly string[] = ["StickBases", "DishyBases", "BaseBlocks", "BaseFill", "None"];

/** The styles that draw something */
export type DrawnBaseStyle = Exclude<NucleotideBaseStyle, "None">;

export type BaseStyle = {
    kind: DrawnBaseStyle;
    /** Sides round sticks and balls. */
    sides: number;
    /** Sides round a dish (M2T's dishStyleAngularSampling); without it, twice `sides` and at least 24. */
    dishSides?: number;
};

export type BaseInput = {
    atoms: NucleotideAtoms;
    resName: string;
    /** Where the base joins the ribbon: the residue's C3' (the ribbon's guide point). */
    anchor: [number, number, number];
    colour: ArrayLike<number>;
    owner: number;
};

type V3 = [number, number, number];

const sub = (a: V3, b: V3): V3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const add = (a: V3, b: V3): V3 => [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
const scale = (a: V3, s: number): V3 => [a[0] * s, a[1] * s, a[2] * s];
const dot = (a: V3, b: V3) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const cross = (a: V3, b: V3): V3 => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const norm = (a: V3): V3 => {
    const l = Math.sqrt(dot(a, a)) || 1;
    return [a[0] / l, a[1] / l, a[2] / l];
};
const dist = (a: V3, b: V3) => Math.sqrt(dot(sub(a, b), sub(a, b)));

/** Round a purine's two rings, and a pyrimidine's one, in order. */
const PURINE_OUTLINE = ["N9", "C8", "N7", "C5", "C6", "N1", "C2", "N3", "C4"];
const PYRIMIDINE_OUTLINE = ["N1", "C2", "N3", "C4", "C5", "C6"];
const SUBSTITUENTS = ["O2", "O4", "N4", "O6", "N6", "N2", "C5M", "C7"];
const SUGAR = ["O4'", "C1'", "C2'", "C3'", "C4'"];
/** Where Coot's stick bases end, by residue name (T and DU as U). */
const STICK_TIPS: Record<string, string> = {
    G: "N1",
    A: "N1",
    DG: "N1",
    DA: "N1",
    U: "O4",
    T: "O4",
    DT: "O4",
    DU: "O4",
    C: "N4",
    DC: "N4",
};

/** What a base is drawn from. */
type BaseShape = {
    outline: V3[];
    purine: boolean;
    /** Unit normal of the ring plane, right-handed with the outline's order. */
    normal: V3;
    /** Middle of the base's ring and substituent atoms. */
    centre: V3;
    /** The ring atom bonded to C1' (the nearest to it). */
    glycosidic: V3;
    c1: V3 | null;
    sugar: V3[] | null;
    tip: V3;
};

/** The plane's normal of a closed polygon, by Newell's method: robust for rings that are nearly flat. */
const polygonNormal = (points: V3[]): V3 => {
    const n: V3 = [0, 0, 0];
    for (let i = 0; i < points.length; i++) {
        const a = points[i],
            b = points[(i + 1) % points.length];
        n[0] += (a[1] - b[1]) * (a[2] + b[2]);
        n[1] += (a[2] - b[2]) * (a[0] + b[0]);
        n[2] += (a[0] - b[0]) * (a[1] + b[1]);
    }
    return norm(n);
};

const shapeOf = (input: BaseInput): BaseShape | null => {
    const at = input.atoms;
    const names = PURINE_OUTLINE.every(n => at[n]) ? PURINE_OUTLINE : PYRIMIDINE_OUTLINE.every(n => at[n]) ? PYRIMIDINE_OUTLINE : null;
    if (!names) return null;
    const outline = names.map(n => at[n] as V3);
    const purine = names === PURINE_OUTLINE;
    const present = [...outline, ...SUBSTITUENTS.filter(n => at[n]).map(n => at[n] as V3)];
    const centre = scale(
        present.reduce((s, p) => add(s, p), [0, 0, 0] as V3),
        1 / present.length
    );
    const c1 = (at["C1'"] as V3) ?? null;
    let glycosidic = outline[0];
    if (c1) {
        for (const p of outline) if (dist(p, c1) < dist(glycosidic, c1)) glycosidic = p;
    }
    let tip: V3 | undefined = STICK_TIPS[input.resName] ? (at[STICK_TIPS[input.resName]] as V3) : undefined;
    if (!tip) {
        tip = outline[0];
        for (const p of outline) if (dist(p, glycosidic) > dist(tip, glycosidic)) tip = p;
    }
    const sugar = SUGAR.every(n => at[n]) ? SUGAR.map(n => at[n] as V3) : null;
    return { outline, purine, normal: polygonNormal(outline), centre, glycosidic, c1, sugar, tip };
};

const STICK_RADIUS = 0.35;
const STICK_BALL = 0.5;
const DISH_STICK = 0.2;
const DISH_SUGAR_HALF_THICKNESS = 0.06;
const BLOCK_HALF_THICKNESS = 0.25;
const BLOCK_STICK = 0.2;
/**
 * A fill sits inside bonds: Moorhen's default bonds are 0.1 Å in radius (atoms 0.2), so 0.1 Å thick in all and set
 * 0.1 Å in from the ring's atoms, it meets the bonds' inner sides rather than burying them. Its stick is a bond's.
 */
const FILL_HALF_THICKNESS = 0.05;
const FILL_INSET = 0.1;
const FILL_STICK = 0.1;

/**
 * The ring `points` (in order round `normal`, as polygonNormal has it) moved `d` in from each edge, in their plane:
 * each point to where its two edges, moved in, meet. Right at the fused corners of a purine, where the ring turns
 * the other way, too.
 */
const insetRing = (points: V3[], normal: V3, d: number): V3[] => {
    const n = points.length;
    const inward = (a: V3, b: V3): V3 => norm(cross(normal, sub(b, a)));
    return points.map((p, k) => {
        const n1 = inward(points[(k + n - 1) % n], p),
            n2 = inward(p, points[(k + 1) % n]);
        const c = 1 + dot(n1, n2);
        return c < 1e-6 ? p : add(p, scale(add(n1, n2), d / c));
    });
};

/** Cosines and sines round K sides and over `stacks` from pole to pole. */
type Tables = { K: number; stacks: number; cosK: Float64Array; sinK: Float64Array; cosP: Float64Array; sinP: Float64Array };

const tablesFor = (K: number, stacks: number): Tables => {
    const cosK = new Float64Array(K + 1),
        sinK = new Float64Array(K + 1);
    for (let k = 0; k <= K; k++) {
        cosK[k] = Math.cos((2 * Math.PI * k) / K);
        sinK[k] = Math.sin((2 * Math.PI * k) / K);
    }
    const cosP = new Float64Array(stacks + 1),
        sinP = new Float64Array(stacks + 1);
    for (let s = 0; s <= stacks; s++) {
        cosP[s] = Math.cos((Math.PI * s) / stacks);
        sinP[s] = Math.sin((Math.PI * s) / stacks);
    }
    return { K, stacks, cosK, sinK, cosP, sinP };
};

/** Writes base geometry into preallocated arrays. */
class BaseWriter {
    v: number;
    i: number;
    colour: ArrayLike<number> = [1, 1, 1, 1];
    owner = 0;

    constructor(
        readonly mesh: RibbonMesh,
        vertex: number,
        index: number
    ) {
        this.v = vertex;
        this.i = index;
    }

    vertex(x: number, y: number, z: number, nx: number, ny: number, nz: number): number {
        const m = this.mesh,
            v = this.v;
        m.positions[3 * v] = x;
        m.positions[3 * v + 1] = y;
        m.positions[3 * v + 2] = z;
        m.normals[3 * v] = nx;
        m.normals[3 * v + 1] = ny;
        m.normals[3 * v + 2] = nz;
        const c = this.colour;
        m.colours[4 * v] = c[0];
        m.colours[4 * v + 1] = c[1];
        m.colours[4 * v + 2] = c[2];
        m.colours[4 * v + 3] = c[3];
        m.vertexOwners[v] = this.owner;
        return this.v++;
    }

    tri(a: number, b: number, c: number) {
        const ix = this.mesh.indices;
        ix[this.i++] = a;
        ix[this.i++] = b;
        ix[this.i++] = c;
    }

    /** Two unit vectors across `axis`, with u x w = axis. */
    across(axis: V3): [V3, V3] {
        const u = norm(Math.abs(axis[0]) < 0.9 ? cross(axis, [1, 0, 0]) : cross(axis, [0, 1, 0]));
        return [u, cross(axis, u)];
    }

    /** An open cylinder from a to b. */
    tube(a: V3, b: V3, r: number, t: Tables) {
        const d = norm(sub(b, a));
        const [u, w] = this.across(d);
        const first = this.v,
            K = t.K;
        for (const c of [a, b]) {
            for (let k = 0; k < K; k++) {
                const ck = t.cosK[k],
                    sk = t.sinK[k];
                const n: V3 = [ck * u[0] + sk * w[0], ck * u[1] + sk * w[1], ck * u[2] + sk * w[2]];
                this.vertex(c[0] + r * n[0], c[1] + r * n[1], c[2] + r * n[2], n[0], n[1], n[2]);
            }
        }
        for (let k = 0; k < K; k++) {
            const k1 = (k + 1) % K;
            this.tri(first + k, first + k1, first + K + k1);
            this.tri(first + k, first + K + k1, first + K + k);
        }
    }

    /** A spheroid at c: radius `along` on `axis`, `round` across it. */
    spheroid(c: V3, axis: V3, along: number, round: number, t: Tables) {
        const [u, w] = this.across(axis);
        const first = this.v,
            K = t.K,
            S = t.stacks;
        for (let s = 0; s <= S; s++) {
            const cp = t.cosP[s],
                sp = t.sinP[s];
            for (let k = 0; k <= K; k++) {
                const ck = t.cosK[k],
                    sk = t.sinK[k];
                const rx = ck * u[0] + sk * w[0],
                    ry = ck * u[1] + sk * w[1],
                    rz = ck * u[2] + sk * w[2];
                const x = c[0] + along * cp * axis[0] + round * sp * rx;
                const y = c[1] + along * cp * axis[1] + round * sp * ry;
                const z = c[2] + along * cp * axis[2] + round * sp * rz;
                const n = norm([
                    (cp / along) * axis[0] + (sp / round) * rx,
                    (cp / along) * axis[1] + (sp / round) * ry,
                    (cp / along) * axis[2] + (sp / round) * rz,
                ]);
                this.vertex(x, y, z, n[0], n[1], n[2]);
            }
        }
        for (let s = 0; s < S; s++) {
            for (let k = 0; k < K; k++) {
                const a = first + s * (K + 1) + k,
                    b = a + K + 1;
                this.tri(a, b, a + 1);
                this.tri(a + 1, b, b + 1);
            }
        }
    }

    ball(c: V3, r: number, t: Tables) {
        this.spheroid(c, [0, 0, 1], r, r, t);
    }

    /** A flat block on a ring of points: faces `normal` and its opposite, `half` thick each way, flat sides. */
    slab(points: V3[], normal: V3, half: number) {
        const n = points.length;
        const centre = scale(
            points.reduce((s, p) => add(s, p), [0, 0, 0] as V3),
            1 / n
        );
        for (const side of [1, -1]) {
            const off = scale(normal, side * half);
            const c = add(centre, off);
            const first = this.vertex(c[0], c[1], c[2], side * normal[0], side * normal[1], side * normal[2]);
            for (const p of points) {
                const q = add(p, off);
                this.vertex(q[0], q[1], q[2], side * normal[0], side * normal[1], side * normal[2]);
            }
            for (let k = 0; k < n; k++) {
                const a = first + 1 + k,
                    b = first + 1 + ((k + 1) % n);
                if (side > 0) this.tri(first, a, b);
                else this.tri(first, b, a);
            }
        }
        const up = scale(normal, half);
        for (let k = 0; k < n; k++) {
            const p = points[k],
                q = points[(k + 1) % n];
            const out = norm(cross(sub(q, p), normal));
            const A = add(p, up),
                B = add(q, up),
                C = sub(q, up),
                D = sub(p, up);
            const a = this.vertex(A[0], A[1], A[2], out[0], out[1], out[2]);
            const b = this.vertex(B[0], B[1], B[2], out[0], out[1], out[2]);
            const c = this.vertex(C[0], C[1], C[2], out[0], out[1], out[2]);
            const d = this.vertex(D[0], D[1], D[2], out[0], out[1], out[2]);
            this.tri(a, d, c);
            this.tri(a, c, b);
        }
    }
}

/**
 * The tessellations a style uses: `normal` for sticks and balls of the usual size, `big` for a dish (large, so its
 * facets would show), `small` for the dishes' thin sugar sticks and balls (many, and small).
 */
type BaseTables = { normal: Tables; big: Tables; small: Tables };

const tablesOf = (style: BaseStyle): BaseTables => {
    const K = Math.max(6, style.sides);
    const big = style.dishSides && style.dishSides > 0 ? Math.max(8, Math.round(style.dishSides)) : Math.max(24, 2 * K),
        small = Math.max(6, Math.round((2 * K) / 3));
    return {
        normal: tablesFor(K, Math.max(4, Math.round(K / 2))),
        big: tablesFor(big, Math.max(4, Math.round(big / 4))),
        small: tablesFor(small, Math.max(3, Math.round(small / 2))),
    };
};

const tubeSize = (t: Tables): [number, number] => [2 * t.K, 6 * t.K];
const ballSize = (t: Tables): [number, number] => [(t.stacks + 1) * (t.K + 1), 6 * t.stacks * t.K];
const slabSize = (n: number): [number, number] => [2 * (n + 1) + 4 * n, 12 * n];

/** The vertices and indices one base takes. */
const baseSize = (shape: BaseShape, kind: DrawnBaseStyle, t: BaseTables): [number, number] => {
    const parts: [number, number][] = [];
    if (kind === "StickBases") {
        parts.push(tubeSize(t.normal), ballSize(t.normal));
    } else if (kind === "DishyBases") {
        parts.push(ballSize(t.big));
        if (shape.sugar) {
            parts.push(slabSize(5));
            for (let k = 0; k < 5; k++) parts.push(tubeSize(t.small), ballSize(t.small));
        }
        if (shape.c1) parts.push(tubeSize(t.small), ballSize(t.small));
    } else if (kind === "BaseFill") {
        parts.push(slabSize(shape.outline.length), tubeSize(t.normal));
        if (shape.c1) parts.push(ballSize(t.normal));
    } else {
        parts.push(slabSize(shape.outline.length), tubeSize(t.normal));
        if (shape.c1) parts.push(tubeSize(t.normal), ballSize(t.normal));
    }
    return parts.reduce((s, p) => [s[0] + p[0], s[1] + p[1]], [0, 0]);
};

const drawBase = (w: BaseWriter, input: BaseInput, shape: BaseShape, kind: DrawnBaseStyle, t: BaseTables) => {
    w.colour = input.colour;
    w.owner = input.owner;
    if (kind === "StickBases") {
        w.tube(input.anchor, shape.tip, STICK_RADIUS, t.normal);
        w.ball(shape.tip, STICK_BALL, t.normal);
    } else if (kind === "DishyBases") {
        const radius = shape.purine ? 3.4 : 2.7;
        w.spheroid(shape.centre, shape.normal, 0.14 * radius, radius, t.big);
        if (shape.sugar) {
            w.slab(shape.sugar, polygonNormal(shape.sugar), DISH_SUGAR_HALF_THICKNESS);
            for (let k = 0; k < 5; k++) {
                w.tube(shape.sugar[k], shape.sugar[(k + 1) % 5], DISH_STICK, t.small);
                w.ball(shape.sugar[k], DISH_STICK, t.small);
            }
        }
        if (shape.c1) {
            const end = add(shape.c1, scale(sub(shape.centre, shape.c1), 1 / 3));
            w.tube(shape.c1, end, DISH_STICK, t.small);
            w.ball(end, DISH_STICK, t.small);
        }
    } else if (kind === "BaseFill") {
        w.slab(insetRing(shape.outline, shape.normal, FILL_INSET), shape.normal, FILL_HALF_THICKNESS);
        // To C1', where the bonds take over; without one, to the base as blocks are
        const end = shape.c1 ?? shape.glycosidic;
        w.tube(input.anchor, end, FILL_STICK, t.normal);
        if (shape.c1) w.ball(shape.c1, FILL_STICK, t.normal);
    } else {
        w.slab(shape.outline, shape.normal, BLOCK_HALF_THICKNESS);
        if (shape.c1) {
            w.tube(input.anchor, shape.c1, BLOCK_STICK, t.normal);
            w.ball(shape.c1, BLOCK_STICK, t.normal);
            w.tube(shape.c1, shape.glycosidic, BLOCK_STICK, t.normal);
        } else {
            w.tube(input.anchor, shape.glycosidic, BLOCK_STICK, t.normal);
        }
    }
};

/** Bases worked out, ready to be drawn (planBases, then drawPlannedBases). */
export type PlannedBases = { inputs: BaseInput[]; shapes: BaseShape[]; vertices: number; indices: number; style: BaseStyle };

/** Which of these bases can be drawn (those with a purine's or pyrimidine's ring atoms), and the room they need. */
export const planBases = (inputs: BaseInput[], style: BaseStyle): PlannedBases => {
    const tables = tablesOf(style);
    const kept: BaseInput[] = [],
        shapes: BaseShape[] = [];
    let vertices = 0,
        indices = 0;
    for (const input of inputs) {
        const shape = shapeOf(input);
        if (!shape) continue;
        const [v, i] = baseSize(shape, style.kind, tables);
        vertices += v;
        indices += i;
        kept.push(input);
        shapes.push(shape);
    }
    return { inputs: kept, shapes, vertices, indices, style };
};

/** Draw planned bases into `mesh`, from its vertex `vertex` and index `index` on (room left for them). */
export const drawPlannedBases = (plan: PlannedBases, mesh: RibbonMesh, vertex: number, index: number): void => {
    const tables = tablesOf(plan.style);
    const w = new BaseWriter(mesh, vertex, index);
    plan.inputs.forEach((input, b) => drawBase(w, input, plan.shapes[b], plan.style.kind, tables));
};

/** The bases in a mesh of their own. */
export const drawBases = (inputs: BaseInput[], style: BaseStyle): RibbonMesh => {
    const plan = planBases(inputs, style);
    const mesh: RibbonMesh = {
        positions: new Float32Array(3 * plan.vertices),
        normals: new Float32Array(3 * plan.vertices),
        colours: new Float32Array(4 * plan.vertices),
        vertexOwners: new Uint32Array(plan.vertices),
        indices: new Uint32Array(plan.indices),
    };
    drawPlannedBases(plan, mesh, 0, 0);
    return mesh;
};
