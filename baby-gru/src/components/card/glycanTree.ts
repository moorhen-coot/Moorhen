/**
 * Makes a Privateer glycan SVG (as Moorhen gets it from privateer-wrappers.cc) interactive.
 *
 * Privateer's string writer omits the `<a xlink:href="mmdb:///A/62">` anchors that its CCP4MG
 * path wraps round each shape, but the drawing still carries enough to recover the residues:
 *  - each sugar is `<use data-chainID data-resname data-seqnum x y>` with a `<title>` tooltip
 *    (conformation, mean B, detected issues); a 50x50 symbol, so its centre is x+25, y+25
 *  - the protein attachment is `<g id="glycan_root" data-* transform="translate(x y)">`, 160x50
 *  - a sugar's issue halo is a `<use href="#shaded...">` at the same x, y as the sugar
 *  - a linkage is `<g id="Linkage">` holding `<use href="#bond" transform="rotate(a x y)" x y>`
 *    and its anomer/position labels, with a `<title>` such as "[ beta 1-4 ] with phi: ..; psi: ..;"
 *    (the root linkage: "beta link. Phi: ..; Psi: ..;"). It carries no residue ids, so the two
 *    residues come from geometry: the bond is a line from (x, y) of length `#bond`'s x2 along
 *    angle a, and the residues are the nodes nearest its two ends
 *  - a poor linkage Z-score adds `<g id="shadedLinkage">` along the same line
 *
 * annotateGlycanSvg tags every clickable element with data-glyco-target, moves the tooltips into
 * data-glyco-tip (so the browser's slow native tooltip doesn't fight the card's own readout), adds
 * a transparent wide hit line under each bond (the drawn one is 2 units wide) and a glow filter
 * for hover. It is idempotent: it can be run again on an already annotated SVG.
 */

export type GlycanResidue = { chain: string; seqNum: string; resName: string };

type Point = { x: number; y: number };

export type GlycanNodeTarget = {
    kind: "sugar" | "root";
    index: number;
    residue: GlycanResidue;
    tip: string;
    elements: Element[];
};

export type GlycanLinkageTarget = {
    kind: "linkage";
    index: number;
    parent: GlycanResidue;
    parentKind: "sugar" | "root";
    child: GlycanResidue;
    /** alpha / beta, if Privateer gave it */
    anomer?: string;
    /** Anomeric carbon of the child (1, or 2 for ketoses), from "[ beta 1-4 ]" */
    childCarbon?: number;
    /** Position on the parent (the 4 of "1-4"); absent for the protein-sugar link */
    parentPosition?: number;
    phi?: number;
    psi?: number;
    omega?: number;
    tip: string;
    warnings: string[];
    elements: Element[];
};

export type GlycanTarget = GlycanNodeTarget | GlycanLinkageTarget;

const SVG_NS = "http://www.w3.org/2000/svg";
export const GLYCO_GLOW_FILTER_ID = "moorhen-glyco-hover-glow";
const HIT_LINE_CLASS = "moorhen__glyco-hitline";

const num = (value: string | null | undefined, fallback = 0): number => {
    const parsed = parseFloat(value ?? "");
    return Number.isFinite(parsed) ? parsed : fallback;
};

const hrefOf = (el: Element): string => el.getAttribute("href") ?? el.getAttribute("xlink:href") ?? "";

/** The tooltip text, taken out of the <title> (and stashed) the first time round */
const takeTip = (el: Element): string => {
    const stashed = el.getAttribute("data-glyco-tip");
    const titles = Array.from(el.children).filter(child => child.tagName.toLowerCase() === "title");
    let tip = stashed ?? "";
    if (stashed === null) {
        tip = titles
            .map(t => t.textContent ?? "")
            .join(" ")
            .replace(/\s+/g, " ")
            .trim();
        el.setAttribute("data-glyco-tip", tip);
    }
    titles.forEach(t => t.remove());
    return tip;
};

const residueOf = (el: Element): GlycanResidue | null => {
    const chain = el.getAttribute("data-chainID") ?? el.getAttribute("data-chainid");
    const seqNum = el.getAttribute("data-seqnum");
    const resName = el.getAttribute("data-resname");
    if (!chain || !seqNum || !resName) return null;
    return { chain, seqNum, resName };
};

type Rect = { x0: number; y0: number; x1: number; y1: number };
type Node = { target: GlycanNodeTarget; rect: Rect };

/**
 * The stretch of a segment a->b inside a node, as fractions along it, or null if it misses. The
 * attachment residue is its box; a sugar is taken as its 25-unit circle, which is exact for the
 * circles and runs under the drawn symbol for the squares, diamonds and triangles
 */
const spanInside = (a: Point, b: Point, node: Node): [number, number] | null => {
    const r = node.rect;
    const dx = b.x - a.x;
    const dy = b.y - a.y;
    if (node.target.kind === "sugar") {
        const fx = a.x - (r.x0 + r.x1) / 2;
        const fy = a.y - (r.y0 + r.y1) / 2;
        const A = dx * dx + dy * dy;
        const B = 2 * (fx * dx + fy * dy);
        const C = fx * fx + fy * fy - 25 * 25;
        const disc = B * B - 4 * A * C;
        if (A === 0 || disc < 0) return null;
        const t0 = (-B - Math.sqrt(disc)) / (2 * A);
        const t1 = (-B + Math.sqrt(disc)) / (2 * A);
        return t1 < 0 || t0 > 1 ? null : [Math.max(t0, 0), Math.min(t1, 1)];
    }
    // Liang-Barsky
    let t0 = 0;
    let t1 = 1;
    for (const [p, q] of [
        [-dx, a.x - r.x0],
        [dx, r.x1 - a.x],
        [-dy, a.y - r.y0],
        [dy, r.y1 - a.y],
    ]) {
        if (p === 0) {
            if (q < 0) return null;
            continue;
        }
        const t = q / p;
        if (p < 0) t0 = Math.max(t0, t);
        else t1 = Math.min(t1, t);
        if (t0 > t1) return null;
    }
    return [t0, t1];
};

/** Distance from a point to a node's box: 0 inside it */
const distanceTo = (p: Point, node: Node): number => {
    const dx = Math.max(node.rect.x0 - p.x, 0, p.x - node.rect.x1);
    const dy = Math.max(node.rect.y0 - p.y, 0, p.y - node.rect.y1);
    return Math.hypot(dx, dy);
};

const nearest = (p: Point, nodes: Node[], exclude?: Node): Node | null => {
    let best: Node | null = null;
    let bestDistance = Infinity;
    for (const node of nodes) {
        if (node === exclude) continue;
        const d = distanceTo(p, node);
        if (d < bestDistance) {
            bestDistance = d;
            best = node;
        }
    }
    return best;
};

const parseLinkageTip = (tip: string) => {
    const result: Partial<Pick<GlycanLinkageTarget, "anomer" | "childCarbon" | "parentPosition" | "phi" | "psi" | "omega">> = {};
    const bracket = tip.match(/\[\s*(\w+)\s+(\d+)-(\d+)\s*\]/);
    if (bracket) {
        result.anomer = bracket[1];
        result.childCarbon = parseInt(bracket[2]);
        result.parentPosition = parseInt(bracket[3]);
    } else {
        const rootLink = tip.match(/^\s*(alpha|beta)\s+link/i);
        if (rootLink) result.anomer = rootLink[1].toLowerCase();
    }
    const torsion = (name: string) => {
        const m = tip.match(new RegExp(`${name}:\\s*(-?[\\d.]+)`, "i"));
        return m ? parseFloat(m[1]) : undefined;
    };
    result.phi = torsion("phi");
    result.psi = torsion("psi");
    result.omega = torsion("omega");
    return result;
};

export const annotateGlycanSvg = (svg: SVGSVGElement): GlycanTarget[] => {
    // Undo a previous run's additions
    svg.querySelectorAll(`.${HIT_LINE_CLASS}`).forEach(el => el.remove());
    svg.querySelectorAll(`[id="${GLYCO_GLOW_FILTER_ID}"]`).forEach(el => el.remove());
    svg.querySelectorAll("[data-glyco-target]").forEach(el => {
        ["data-glyco-target", "tabindex", "role", "aria-label"].forEach(name => el.removeAttribute(name));
    });

    // The whole-drawing <title> would otherwise show over every gap in the tree
    Array.from(svg.children)
        .filter(child => child.tagName.toLowerCase() === "title")
        .forEach(t => t.remove());

    const targets: GlycanTarget[] = [];
    const nodes: Node[] = [];

    // Sugars, and the halos drawn under the ones with issues
    const uses = Array.from(svg.querySelectorAll("use"));
    const halos = uses.filter(u => /#shaded(circle|rectangle|triangle|diamond|star|hexagon)$/i.test(hrefOf(u)));
    for (const use of uses) {
        const residue = residueOf(use);
        if (!residue) continue;
        const x = num(use.getAttribute("x"));
        const y = num(use.getAttribute("y"));
        const elements: Element[] = [use, ...halos.filter(h => num(h.getAttribute("x")) === x && num(h.getAttribute("y")) === y)];
        const target: GlycanNodeTarget = { kind: "sugar", index: targets.length, residue, tip: takeTip(use), elements };
        targets.push(target);
        nodes.push({ target, rect: { x0: x, y0: y, x1: x + 50, y1: y + 50 } });
    }

    // The protein (or, for a ligand glycan, first sugar) the tree hangs from
    let firstNodeElement: Element | null = null;
    for (const g of Array.from(svg.querySelectorAll('g[id="glycan_root"]'))) {
        const residue = residueOf(g);
        if (!residue) continue;
        const m = (g.getAttribute("transform") ?? "").match(/translate\(\s*(-?[\d.]+)[\s,]+(-?[\d.]+)\s*\)/);
        const x = m ? parseFloat(m[1]) : 0;
        const y = m ? parseFloat(m[2]) : 0;
        const target: GlycanNodeTarget = { kind: "root", index: targets.length, residue, tip: takeTip(g), elements: [g] };
        targets.push(target);
        nodes.push({ target, rect: { x0: x, y0: y, x1: x + 160, y1: y + 50 } });
        firstNodeElement = firstNodeElement ?? g;
    }
    firstNodeElement = firstNodeElement ?? nodes[0]?.target.elements[0] ?? null;

    // Linkages
    const bondDef = svg.querySelector('[id="bond"]');
    const bondLength = num(bondDef?.getAttribute("x2"), 100);
    type Line = { start: Point; end: Point; key: string };
    const lineOf = (use: Element): Line => {
        const x = num(use.getAttribute("x"));
        const y = num(use.getAttribute("y"));
        const m = (use.getAttribute("transform") ?? "").match(/rotate\(\s*(-?[\d.]+)/);
        const angle = ((m ? parseFloat(m[1]) : 0) * Math.PI) / 180;
        return {
            start: { x, y },
            end: { x: x + bondLength * Math.cos(angle), y: y + bondLength * Math.sin(angle) },
            key: `${x},${y},${m ? m[1] : 0}`,
        };
    };

    const linkages = new Map<string, { target: GlycanLinkageTarget; line: Line; parentNode: Node; childNode: Node }>();
    const groups = Array.from(svg.querySelectorAll('g[id="Linkage"], g[id="shadedLinkage"]'));
    // Plain linkages first, so a shaded one finds the linkage it annotates
    groups.sort((a, b) => Number(a.id === "shadedLinkage") - Number(b.id === "shadedLinkage"));
    for (const g of groups) {
        const use = g.querySelector("use");
        if (!use || nodes.length < 2) continue;
        const line = lineOf(use);
        const tip = takeTip(use);
        const existing = linkages.get(line.key);
        if (g.id === "shadedLinkage" && existing) {
            existing.target.elements.push(g);
            if (tip) existing.target.warnings.push(tip);
            continue;
        }
        const childNode = nearest(line.end, nodes);
        const parentNode = nearest(line.start, nodes, childNode ?? undefined);
        if (!childNode || !parentNode) continue;
        const target: GlycanLinkageTarget = {
            kind: "linkage",
            index: targets.length,
            parent: parentNode.target.residue,
            parentKind: parentNode.target.kind,
            child: childNode.target.residue,
            ...(g.id === "shadedLinkage" ? {} : parseLinkageTip(tip)),
            tip: g.id === "shadedLinkage" ? "" : tip,
            warnings: g.id === "shadedLinkage" && tip ? [tip] : [],
            elements: [g],
        };
        targets.push(target);
        linkages.set(line.key, { target, line, parentNode, childNode });
    }

    // A wide transparent line under the residues so the 2-unit bond is easy to hit, and the
    // element that shows the hover highlight for a linkage. The drawn bond runs from inside (or the
    // edge of) the parent to inside the child; the band is cut to the gap between their outlines, or
    // it would stick out past the far side of a sugar
    for (const { target, line, parentNode, childNode } of linkages.values()) {
        const fromParent = spanInside(line.start, line.end, parentNode);
        const intoChild = spanInside(line.start, line.end, childNode);
        let t0 = fromParent && fromParent[0] <= 0 ? fromParent[1] : 0;
        let t1 = intoChild && intoChild[1] >= 1 ? intoChild[0] : 1;
        if (t1 <= t0) [t0, t1] = [0, 1];
        const at = (t: number) => ({
            x: line.start.x + t * (line.end.x - line.start.x),
            y: line.start.y + t * (line.end.y - line.start.y),
        });
        const hit = svg.ownerDocument.createElementNS(SVG_NS, "line");
        hit.setAttribute("class", HIT_LINE_CLASS);
        hit.setAttribute("x1", `${at(t0).x}`);
        hit.setAttribute("y1", `${at(t0).y}`);
        hit.setAttribute("x2", `${at(t1).x}`);
        hit.setAttribute("y2", `${at(t1).y}`);
        if (firstNodeElement?.parentNode) firstNodeElement.parentNode.insertBefore(hit, firstNodeElement);
        else svg.appendChild(hit);
        target.elements.push(hit);
    }

    for (const target of targets) {
        for (const el of target.elements) el.setAttribute("data-glyco-target", `${target.index}`);
        // One element per target in the tab order, so the tree can be walked from the keyboard
        const focusable = target.elements[0];
        focusable.setAttribute("tabindex", "0");
        focusable.setAttribute("role", "button");
        focusable.setAttribute("aria-label", `Centre on ${describeTarget(target).title}`);
    }

    // Glow for a hovered residue. Its colour is set from CSS (flood-color is a presentation property)
    const filter = svg.ownerDocument.createElementNS(SVG_NS, "filter");
    filter.setAttribute("id", GLYCO_GLOW_FILTER_ID);
    filter.setAttribute("x", "-50%");
    filter.setAttribute("y", "-50%");
    filter.setAttribute("width", "200%");
    filter.setAttribute("height", "200%");
    filter.innerHTML =
        '<feMorphology in="SourceAlpha" operator="dilate" radius="5" result="grown"/>' +
        '<feGaussianBlur in="grown" stdDeviation="4" result="blurred"/>' +
        '<feFlood class="moorhen__glyco-glow-flood" result="colour"/>' +
        '<feComposite in="colour" in2="blurred" operator="in" result="glow"/>' +
        '<feMerge><feMergeNode in="glow"/><feMergeNode in="SourceGraphic"/></feMerge>';
    (svg.querySelector("defs") ?? svg).appendChild(filter);

    return targets;
};

/** Ketoses (sialic acids, KDN, KDO, fructose) link through C2 */
const KETOSES = new Set(["SIA", "SLB", "NGC", "NGE", "KDN", "KDO", "KDM", "FRU", "BDF", "LFR"]);

/** The protein atom a glycan is attached to, by residue (N-, O-, S-, C-glycosylation) */
const ROOT_LINK_ATOM: Record<string, string> = {
    ASN: "ND2",
    SER: "OG",
    THR: "OG1",
    CYS: "SG",
    TRP: "CD1",
    LYS: "NZ",
    HYP: "OD1",
    LYZ: "OH",
    TYR: "OH",
};

export const anomericCarbon = (resName: string) => (KETOSES.has(resName) ? 2 : 1);

export const residueCid = (r: GlycanResidue, atom = "*") => `//${r.chain}/${r.seqNum}/${atom}`;

/** For the 3D hover marker: the same form the sequence viewer and ligand contacts use */
// No atom for a residue: the hover chip shows "E - Nag 2", not "E - Nag 2 - *"
export const hoverCid = (r: GlycanResidue, atom?: string) => `/1/${r.chain}/${r.seqNum}(${r.resName})${atom ? `/${atom}` : ""}`;

export const residueLabel = (r: GlycanResidue) => `${r.resName} ${r.chain}/${r.seqNum}`;

/**
 * The two atoms of a glycosidic (or protein-glycan) bond, as a "||" multi-CID, or null if the
 * atoms can't be named. The caller falls back to the two residues if they aren't in the model.
 */
export const linkageAtomCid = (t: GlycanLinkageTarget): string | null => {
    const childCarbon = t.childCarbon ?? anomericCarbon(t.child.resName);
    let parentAtom: string | undefined;
    if (t.parentKind === "root") parentAtom = ROOT_LINK_ATOM[t.parent.resName];
    else if (t.parentPosition) parentAtom = `O${t.parentPosition}`;
    if (!parentAtom) return null;
    return `${residueCid(t.parent, parentAtom)}||${residueCid(t.child, `C${childCarbon}`)}`;
};

export const linkageResiduesCid = (t: GlycanLinkageTarget) => `${residueCid(t.parent)}||${residueCid(t.child)}`;

const GREEK: Record<string, string> = { alpha: "α", beta: "β" };

export const linkageName = (t: GlycanLinkageTarget): string => {
    const anomer = t.anomer ? (GREEK[t.anomer.toLowerCase()] ?? t.anomer) : "";
    if (t.parentKind === "root") {
        const atom = ROOT_LINK_ATOM[t.parent.resName];
        return `${anomer}${t.childCarbon ?? anomericCarbon(t.child.resName)}-${atom ?? t.parent.resName}`;
    }
    return `${anomer}${t.childCarbon ?? "?"}-${t.parentPosition ?? "?"}`;
};

/** One line of text describing a target, for the readout under the drawing */
export const describeTarget = (t: GlycanTarget): { title: string; detail: string } => {
    if (t.kind === "linkage") {
        const torsions = [
            t.phi !== undefined ? `φ ${t.phi.toFixed(1)}°` : null,
            t.psi !== undefined ? `ψ ${t.psi.toFixed(1)}°` : null,
            t.omega !== undefined ? `ω ${t.omega.toFixed(1)}°` : null,
        ].filter(Boolean);
        return {
            title: `${residueLabel(t.child)} (${linkageName(t)}) ${residueLabel(t.parent)}`,
            detail: [torsions.join(", "), ...t.warnings].filter(Boolean).join(". "),
        };
    }
    if (t.kind === "root") {
        return { title: residueLabel(t.residue), detail: "Attachment residue" };
    }
    // "NAG 2 in 4c1 conformation. Mean B-factor ..." - the name is in the title already
    const prefix = new RegExp(`^${t.residue.resName}\\s+${t.residue.seqNum}\\s+`);
    return { title: residueLabel(t.residue), detail: t.tip.replace(prefix, "") };
};
