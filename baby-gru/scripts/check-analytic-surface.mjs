/**
 * Checks Moorhen's analytic molecular surface (src/utils/analyticSurface) on PDB files, without the app:
 *
 *   node scripts/check-analytic-surface.mjs tests/test_data/5a3h.pdb [more.pdb ...] [--probe 1.4] [--edge 0.5] [--max-angle 0.3] [--obj out.obj]
 *
 * For each file: how long it took, what was made, and whether the result is the surface it claims to be -
 *  - on the surface: no vertex inside an atom, and the probe that touches the surface at each vertex (its centre one
 *    probe radius out along the normal) inside no atom's grown sphere;
 *  - closed: after joining vertices at the same place, every edge has two triangles;
 *  - its area and enclosed volume, and its Euler characteristic.
 *
 * Atoms: ATOM and HETATM records of the first model, no hydrogens and no waters, radii by element (Bondi).
 */
import { build } from "esbuild";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const args = process.argv.slice(2);
const option = (name, fallback) => {
    const at = args.indexOf(`--${name}`);
    if (at < 0) return fallback;
    const value = args[at + 1];
    args.splice(at, 2);
    return value;
};
const probe = Number(option("probe", "1.4"));
const edge = Number(option("edge", "0.5"));
const maxAngle = Number(option("max-angle", "0.3"));
const objPath = option("obj", null);
const hydrogens = args.includes("--hydrogens");
if (hydrogens) args.splice(args.indexOf("--hydrogens"), 1);

const dir = await mkdtemp(join(tmpdir(), "analytic-surface-"));
const bundle = join(dir, "analyticSurface.mjs");
await build({
    entryPoints: [join(root, "src", "utils", "analyticSurface", "analyticSurface.ts")],
    bundle: true,
    format: "esm",
    platform: "node",
    outfile: bundle,
    logLevel: "warning",
});
const { buildAnalyticSurface } = await import(pathToFileURL(bundle).href);
await rm(dir, { recursive: true });

const RADII = {
    H: 1.2,
    C: 1.7,
    N: 1.55,
    O: 1.52,
    S: 1.8,
    P: 1.8,
    F: 1.47,
    CL: 1.75,
    BR: 1.85,
    I: 1.98,
    SE: 1.9,
    ZN: 1.39,
    MG: 1.73,
    CA: 2.31,
    FE: 2.0,
    NA: 2.27,
    K: 2.75,
};

const readAtoms = text => {
    const atoms = [],
        residues = [];
    const seen = new Map();
    for (const line of text.split("\n")) {
        if (line.startsWith("ENDMDL")) break;
        if (!line.startsWith("ATOM") && !line.startsWith("HETATM")) continue;
        const resName = line.slice(17, 20).trim();
        if (resName === "HOH" || resName === "WAT") continue;
        const altLoc = line[16];
        if (altLoc !== " " && altLoc !== "A") continue;
        let element = line.slice(76, 78).trim().toUpperCase();
        if (!element) element = line.slice(12, 14).trim().replace(/[0-9]/g, "").toUpperCase().slice(0, 1);
        if (!hydrogens && (element === "H" || element === "D")) continue;
        const key = line.slice(21, 27);
        if (!seen.has(key)) seen.set(key, seen.size);
        atoms.push(Number(line.slice(30, 38)), Number(line.slice(38, 46)), Number(line.slice(46, 54)), RADII[element] ?? 1.8);
        residues.push(seen.get(key));
    }
    return { atoms: Float32Array.from(atoms), residueOf: Int32Array.from(residues) };
};

/** The atoms in a grid, to ask what is near a point. */
const gridOf = (atoms, reach) => {
    const count = atoms.length / 4;
    const low = [Infinity, Infinity, Infinity];
    for (let a = 0; a < count; a++) for (let k = 0; k < 3; k++) low[k] = Math.min(low[k], atoms[4 * a + k]);
    const cells = new Map();
    const keyOf = (i, j, k) => `${i},${j},${k}`;
    for (let a = 0; a < count; a++) {
        const key = keyOf(...[0, 1, 2].map(k => Math.floor((atoms[4 * a + k] - low[k]) / reach)));
        if (!cells.has(key)) cells.set(key, []);
        cells.get(key).push(a);
    }
    return (x, y, z, visit) => {
        const c = [x, y, z].map((v, k) => Math.floor((v - low[k]) / reach));
        for (let i = c[0] - 1; i <= c[0] + 1; i++)
            for (let j = c[1] - 1; j <= c[1] + 1; j++)
                for (let k = c[2] - 1; k <= c[2] + 1; k++) {
                    const list = cells.get(keyOf(i, j, k));
                    if (list) for (const a of list) visit(a);
                }
    };
};

let failed = false;
for (const file of args) {
    const { atoms, residueOf } = readAtoms(await readFile(file, "utf8"));
    const count = atoms.length / 4;
    buildAnalyticSurface(atoms.slice(0, 4 * Math.min(count, 200)), residueOf, probe, { edge, maxAngle });
    const surface = buildAnalyticSurface(atoms, residueOf, probe, { edge, maxAngle });
    const { positions, normals, indices, stats } = surface;
    const vertices = positions.length / 3;

    // On the surface
    let rMax = 0;
    for (let a = 0; a < count; a++) rMax = Math.max(rMax, atoms[4 * a + 3]);
    const near = gridOf(atoms, rMax + probe + 0.5);
    let deepest = 0,
        deepestProbe = 0,
        offNormal = 0,
        noAtom = 0;
    for (let v = 0; v < vertices; v++) {
        const x = positions[3 * v],
            y = positions[3 * v + 1],
            z = positions[3 * v + 2];
        const qx = x + probe * normals[3 * v],
            qy = y + probe * normals[3 * v + 1],
            qz = z + probe * normals[3 * v + 2];
        let gap = Infinity,
            probeGap = Infinity;
        near(x, y, z, a => {
            gap = Math.min(gap, Math.hypot(x - atoms[4 * a], y - atoms[4 * a + 1], z - atoms[4 * a + 2]) - atoms[4 * a + 3]);
            probeGap = Math.min(
                probeGap,
                Math.hypot(qx - atoms[4 * a], qy - atoms[4 * a + 1], qz - atoms[4 * a + 2]) - atoms[4 * a + 3] - probe
            );
        });
        deepest = Math.min(deepest, gap);
        deepestProbe = Math.min(deepestProbe, probeGap);
        offNormal = Math.max(offNormal, Math.abs(Math.hypot(normals[3 * v], normals[3 * v + 1], normals[3 * v + 2]) - 1));
        if (surface.atom[v] < 0) noAtom++;
    }

    // Closed: vertices at the same place joined
    const joined = new Int32Array(vertices);
    const places = new Map();
    const kindOf = [];
    for (let v = 0; v < vertices; v++) {
        const key = `${Math.round(positions[3 * v] * 2000)},${Math.round(positions[3 * v + 1] * 2000)},${Math.round(positions[3 * v + 2] * 2000)}`;
        let j = places.get(key);
        if (j === undefined) {
            j = places.size;
            places.set(key, j);
            kindOf.push(new Set());
        }
        kindOf[j].add(surface.patch[v]);
        joined[v] = j;
    }
    const edges = new Map();
    const SPAN = places.size;
    let area = 0,
        volume = 0,
        used = 0;
    for (let t = 0; t < indices.length; t += 3) {
        const a = indices[t],
            b = indices[t + 1],
            c = indices[t + 2];
        const ax = positions[3 * a],
            ay = positions[3 * a + 1],
            az = positions[3 * a + 2];
        const bx = positions[3 * b],
            by = positions[3 * b + 1],
            bz = positions[3 * b + 2];
        const cx = positions[3 * c],
            cy = positions[3 * c + 1],
            cz = positions[3 * c + 2];
        const ux = bx - ax,
            uy = by - ay,
            uz = bz - az,
            vx = cx - ax,
            vy = cy - ay,
            vz = cz - az;
        const nx = uy * vz - uz * vy,
            ny = uz * vx - ux * vz,
            nz = ux * vy - uy * vx;
        area += 0.5 * Math.hypot(nx, ny, nz);
        volume += (ax * nx + ay * ny + az * nz) / 6;
        const ja = joined[a],
            jb = joined[b],
            jc = joined[c];
        if (ja === jb || jb === jc || ja === jc) continue;
        used++;
        for (const [p, q] of [
            [ja, jb],
            [jb, jc],
            [jc, ja],
        ]) {
            const key = p < q ? p * SPAN + q : q * SPAN + p;
            edges.set(key, (edges.get(key) ?? 0) + (p < q ? 1 : 65536));
        }
    }
    let open = 0,
        crowded = 0,
        misoriented = 0;
    const tally = { open: {}, crowded: {}, misoriented: {} };
    const note = (what, key) => {
        const p = Math.floor(key / SPAN),
            q = key % SPAN;
        const name = [...new Set([...kindOf[p], ...kindOf[q]])]
            .sort()
            .map(k => ["convex", "saddle", "concave"][k])
            .join("+");
        tally[what][name] = (tally[what][name] ?? 0) + 1;
    };
    for (const [key, uses] of edges) {
        const forward = uses & 65535,
            backward = uses >> 16;
        if (forward + backward === 1) {
            open++;
            note("open", key);
        } else if (forward + backward > 2) {
            crowded++;
            note("crowded", key);
        } else if (forward !== 1) {
            misoriented++;
            note("misoriented", key);
        }
    }
    const euler = places.size - edges.size + used;

    console.log(`\n${file}: ${count} atoms, probe ${probe} Å, edge ${edge} Å, max angle ${maxAngle}`);
    console.log(
        `  ${stats.msTotal.toFixed(0)} ms (neighbours ${stats.msNeighbours.toFixed(0)}, arcs ${stats.msArcs.toFixed(0)}, convex ${stats.msConvex.toFixed(0)}, ` +
            `saddles ${stats.msSaddles.toFixed(0)}, concave ${stats.msConcave.toFixed(0)}, vertex atoms ${stats.msVertexAtoms.toFixed(0)})`
    );
    console.log(
        `  ${stats.exposedAtoms} exposed atoms, ${stats.arcs} saddles (${stats.freeCircles} whole circles, ${stats.spindles} with cusps), ` +
            `${stats.probes} concave patches (${stats.cutProbes} cut, ${stats.looseProbes} loose)`
    );
    console.log(
        `  ${vertices} vertices, ${indices.length / 3} triangles; area ${area.toFixed(1)} Å², volume ${volume.toFixed(1)} Å³, Euler characteristic ${euler}`
    );
    console.log(
        `  deepest vertex inside an atom ${(-deepest).toExponential(2)} Å; deepest probe centre inside a grown sphere ${(-deepestProbe).toExponential(2)} Å; ` +
            `vertices with no atom ${noAtom}`
    );
    console.log(
        `  open edges ${open}, edges with more than two triangles ${crowded}, edges with both triangles the same way round ${misoriented}, ` +
            `boundary segments lost ${stats.lostBoundaryEdges}`
    );
    if (open + crowded + misoriented > 0) console.log("  where:", JSON.stringify(tally));
    if (process.env.SHOW_MISORIENTED) {
        // The triangles on each side of an edge whose two are wound the same way: patch type, area and how far the
        // triangle faces its vertices' normals (the cosine)
        const wrong = new Set();
        for (const [key, uses] of edges) {
            const forward = uses & 65535,
                backward = uses >> 16;
            if (forward + backward === 2 && forward !== 1) wrong.add(key);
        }
        let shown = 0;
        for (let t = 0; t < indices.length && shown < Number(process.env.SHOW_MISORIENTED); t += 3) {
            const v = [indices[t], indices[t + 1], indices[t + 2]];
            const j = v.map(i => joined[i]);
            if (![0, 1, 2].some(k => wrong.has(Math.min(j[k], j[(k + 1) % 3]) * SPAN + Math.max(j[k], j[(k + 1) % 3])))) continue;
            shown++;
            const P = v.map(i => [0, 1, 2].map(k => positions[3 * i + k]));
            const u = P[1].map((c, k) => c - P[0][k]),
                w = P[2].map((c, k) => c - P[0][k]);
            const n = [u[1] * w[2] - u[2] * w[1], u[2] * w[0] - u[0] * w[2], u[0] * w[1] - u[1] * w[0]];
            const m = [0, 1, 2].map(k => v.reduce((sum, i) => sum + normals[3 * i + k], 0));
            const facing = (n[0] * m[0] + n[1] * m[1] + n[2] * m[2]) / (Math.hypot(...n) * Math.hypot(...m) || 1);
            console.log(
                `   ${["convex", "saddle", "concave"][surface.patch[v[0]]]} area ${(0.5 * Math.hypot(...n)).toExponential(2)} facing ${facing.toFixed(3)} at ${P[0].map(c => c.toFixed(3)).join(" ")} sides ${[0, 1, 2].map(k => Math.hypot(...P[k].map((c, i) => c - P[(k + 1) % 3][i])).toFixed(4)).join(" ")}`
            );
        }
    }
    if (process.env.SHOW_OPEN) {
        const where = new Array(places.size);
        for (let v = vertices - 1; v >= 0; v--) where[joined[v]] = v;
        let shown = 0;
        for (const [key, uses] of edges) {
            const total = (uses & 65535) + (uses >> 16);
            if (total === 2 || shown >= Number(process.env.SHOW_OPEN) || (process.env.SHOW_CROWDED && total < 3)) continue;
            shown++;
            const p = where[Math.floor(key / SPAN)],
                q = where[key % SPAN];
            const at = v => [0, 1, 2].map(k => positions[3 * v + k].toFixed(3)).join(" ");
            console.log(
                `   ${total} triangles: ${at(p)} [${[...kindOf[joined[p]]]}] - ${at(q)} [${[...kindOf[joined[q]]]}] length ${Math.hypot(...[0, 1, 2].map(k => positions[3 * p + k] - positions[3 * q + k])).toFixed(4)}`
            );
        }
    }
    if (deepest < -1e-3 || deepestProbe < -1e-3 || offNormal > 1e-4) failed = true;

    if (objPath) {
        const lines = [];
        for (let v = 0; v < vertices; v++)
            lines.push(`v ${positions[3 * v].toFixed(4)} ${positions[3 * v + 1].toFixed(4)} ${positions[3 * v + 2].toFixed(4)}`);
        for (let v = 0; v < vertices; v++)
            lines.push(`vn ${normals[3 * v].toFixed(4)} ${normals[3 * v + 1].toFixed(4)} ${normals[3 * v + 2].toFixed(4)}`);
        for (let t = 0; t < indices.length; t += 3)
            lines.push(
                `f ${indices[t] + 1}//${indices[t] + 1} ${indices[t + 1] + 1}//${indices[t + 1] + 1} ${indices[t + 2] + 1}//${indices[t + 2] + 1}`
            );
        await writeFile(objPath, lines.join("\n") + "\n");
        console.log(`  written to ${objPath}`);
    }
}
process.exit(failed ? 1 : 0);
