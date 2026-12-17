/**
 * Makes a fixture for tests/__tests__/secondaryStructure.test.ts: a structure's backbone atoms and what
 * mkdssp says of them.
 *
 *     node make.mjs <path to mkdssp> <structure.pdb> <name> [chain] [first-last]
 *
 * writes <name>.json beside this file. With a chain, and a range of residue numbers, only that part of the
 * structure is taken (mkdssp then sees only that part too).
 *
 * mkdssp (DSSP 4, https://github.com/PDB-REDO/dssp) is not part of the repo: see
 * src/.roadmaps/secondary-structure.md, "Reference tools". It is run as it comes, on the first model with
 * one conformer per atom (no alternate location, else A, else the most occupied - Moorhen's choice) and one
 * residue per position, so that it and Moorhen read the same coordinates.
 */
import { execFileSync } from "child_process";
import * as fs from "fs";
import * as os from "os";
import * as path from "path";

const [mkdssp, pdbFile, id, onlyChain, range] = process.argv.slice(2);
const [first, last] = range ? range.split("-").map(Number) : [-Infinity, Infinity];
if (!mkdssp || !pdbFile || !id) {
    console.error("usage: node make.mjs <path to mkdssp> <structure.pdb> <name> [chain] [first-last]");
    process.exit(1);
}

// ---- One model, one conformer ----
const lines = fs.readFileSync(pdbFile, "utf8").split("\n");
const atoms = [];
for (const line of lines) {
    if (line.startsWith("ENDMDL")) break;
    if (!line.startsWith("ATOM") && !line.startsWith("HETATM")) continue;
    if (onlyChain && line[21] !== onlyChain) continue;
    const number = parseInt(line.substring(22, 26));
    if (number < first || number > last) continue;
    atoms.push({
        line,
        position: line.substring(21, 27),
        resName: line.substring(17, 20),
        name: line.substring(12, 16),
        alt: line.substring(16, 17).trim(),
        occupancy: parseFloat(line.substring(54, 60)) || 0,
    });
}
const better = (candidate, current) => {
    if (!current) return true;
    if (current.alt === "") return false;
    if (candidate.alt === "") return true;
    if (current.alt === "A") return false;
    if (candidate.alt === "A") return true;
    return candidate.occupancy > current.occupancy;
};
const kept = [];
for (let i = 0; i < atoms.length;) {
    let j = i;
    while (j < atoms.length && atoms[j].position === atoms[i].position) j++;
    const chosen = new Map();
    for (let k = i; k < j; k++)
        if (atoms[k].resName === atoms[i].resName && better(atoms[k], chosen.get(atoms[k].name))) chosen.set(atoms[k].name, atoms[k]);
    for (let k = i; k < j; k++) if (chosen.get(atoms[k].name) === atoms[k]) kept.push(atoms[k]);
    i = j;
}
const cryst = lines.find(l => l.startsWith("CRYST1")) ?? "CRYST1    1.000    1.000    1.000  90.00  90.00  90.00 P 1           1";
const work = fs.mkdtempSync(path.join(os.tmpdir(), "ss-fixture-"));
const stripped = path.join(work, `${id}.pdb`);
fs.writeFileSync(stripped, [cryst, ...kept.map(a => a.line.substring(0, 16) + " " + a.line.substring(17)), "END", ""].join("\n"));

// ---- mkdssp ----
const dsspFile = path.join(work, `${id}.dssp`);
execFileSync(mkdssp, ["--output-format", "dssp", stripped, dsspFile], { stdio: ["ignore", "ignore", "ignore"] });
const version = execFileSync(mkdssp, ["--version"]).toString().trim();
const dsspLines = fs.readFileSync(dsspFile, "utf8").split("\n");
const rows = new Map();
const keyOfNumber = new Map();
for (const line of dsspLines.slice(dsspLines.findIndex(l => l.startsWith("  #  RESIDUE")) + 1)) {
    if (line.length < 40 || line[13] === "!") continue;
    const key = `${line[11].trim()}/${line.substring(5, 10).trim()}${line[10].trim()}`;
    const bonds = [...line.substring(38, 84).matchAll(/(-?\d+),\s*(-?\d+\.\d+)/g)].map(m => parseFloat(m[2]));
    keyOfNumber.set(parseInt(line.substring(0, 5)), key);
    rows.set(key, {
        code: line[16] === " " ? "-" : line[16],
        partners: [parseInt(line.substring(25, 29)), parseInt(line.substring(29, 33))].filter(n => n > 0),
        sheet: line[33] === " " ? "-" : line[33],
        // The strongest N-H-->O.
        energy: bonds[0],
        kappa: parseFloat(line.substring(91, 97)),
        alpha: parseFloat(line.substring(97, 103)),
        phi: parseFloat(line.substring(103, 109)),
        psi: parseFloat(line.substring(109, 115)),
    });
}

// ---- The fixture: residues with an alpha carbon, their N, CA, C, O ----
const residues = [];
const coordinates = { N: [], CA: [], C: [], O: [] };
const indexOf = new Map();
for (let i = 0; i < kept.length;) {
    let j = i;
    const named = new Map();
    while (j < kept.length && kept[j].position === kept[i].position) {
        named.set(kept[j].name.trim(), kept[j].line);
        j++;
    }
    const alpha = named.get("CA");
    if (alpha && (alpha.substring(76, 78).trim() || "C") === "C") {
        const line = kept[i].line;
        const key = `${line[21].trim()}/${line.substring(22, 27).trim()}`;
        indexOf.set(key, residues.length);
        residues.push([line[21].trim(), line.substring(22, 27).trim(), kept[i].resName.trim()]);
        for (const name of ["N", "CA", "C", "O"]) {
            const l = named.get(name);
            coordinates[name].push(
                l ? [parseFloat(l.substring(30, 38)), parseFloat(l.substring(38, 46)), parseFloat(l.substring(46, 54))] : null
            );
        }
    }
    i = j;
}
const angle = v => (v === 360 ? null : v);
const dssp = residues.map(([chain, resNo]) => {
    const row = rows.get(`${chain}/${resNo}`);
    if (!row) return null;
    return [
        row.code,
        row.partners.map(n => indexOf.get(keyOfNumber.get(n))),
        row.sheet,
        row.energy,
        angle(row.phi),
        angle(row.psi),
        angle(row.kappa),
        angle(row.alpha),
    ];
});
const fixture = {
    id,
    source: `${path.basename(pdbFile)}${onlyChain ? ` chain ${onlyChain}` : ""}${range ? ` residues ${range}` : ""}: first model, one conformer; N, CA, C, O of the residues with an alpha carbon`,
    reference: version,
    residues,
    coordinates,
    // Per residue, null where mkdssp lists none: [code, bridge partners, sheet label, strongest N-H-->O (kcal/mol), phi, psi, kappa, alpha].
    dssp,
};
const text = JSON.stringify(fixture)
    .replace(/,"(residues|coordinates|dssp|N|CA|C|O)":/g, ',\n"$1":')
    .replace(/^\{/, "{\n")
    .replace(/\}$/, "\n}\n");
fs.writeFileSync(new URL(`./${id}.json`, import.meta.url), text);
fs.rmSync(work, { recursive: true });
console.log(`${id}: ${residues.length} residues, ${dssp.filter(Boolean).length} in mkdssp's output`);
