/**
 * From a molecule's trace, its secondary structure, a selection and colour rules to a ribbon or
 * worm mesh (ribbonGeometry.ts). Knows nothing of Moorhen's classes: MoorhenMoleculeRepresentation
 * gathers these inputs and turns the result into buffers.
 */
import { MatchAtom, ParsedCid, cidMatchesAtom, parseMultiCid } from "./cidMatcher";
import { BaseInput, BaseStyle, drawPlannedBases, planBases } from "./ribbonBases";
import {
    PreparedSegment,
    RIBBON_COIL,
    RIBBON_HELIX,
    RIBBON_NUCLEIC,
    RIBBON_STRAND,
    RibbonMesh,
    RibbonSegmentDraw,
    RibbonStyle,
    drawRibbonsWithRoom,
    prepareSegment,
} from "./ribbonGeometry";
import { RibbonTrace, TraceResidue } from "./ribbonTrace";

/** MMDB's secondary structure codes, as Coot reports them per residue. */
const SSE_STRAND = 1;
const SSE_BULGE = 2;
const SSE_HELIX = 6;

/** A residue range of a HELIX or SHEET record, as M2T reads them: by chain and number only. */
export type HeaderRange = { chain: string; from: number; to: number };

export type SecondaryStructureSource =
    /** All coil: Coot's "do not use", and worms. */
    | { kind: "none" }
    /** MMDB codes per residue, keyed by residueKey(). */
    | { kind: "codes"; codes: Map<string, number> }
    /** The file's HELIX and SHEET records. */
    | { kind: "header"; helices: HeaderRange[]; strands: HeaderRange[] };

export type RibbonColourRule = { cid: string; rgba: [number, number, number, number] | number[] };

export type RibbonWormRadius = {
    chainId: string;
    resNo: number;
    insCode?: string;
    radius?: number;
    radiusAniso?: [number, number, number];
};

export type RibbonBuildOptions = {
    style: RibbonStyle;
    secondaryStructure: SecondaryStructureSource;
    /**
     * Names `secondaryStructure` for caching the trace's shape: the same key must mean the same
     * secondary structure for the same trace.
     */
    secondaryStructureKey: string;
    /** What to draw: a CID, or several joined by "||". */
    selection: string;
    /** Never drawn. */
    excluded?: string[];
    /** If given, only residues it selects are drawn. */
    restrict?: string | null;
    /** Applied in order, a later rule over an earlier one, as Coot's M2T colour schemes do. */
    colourRules: RibbonColourRule[];
    /** Colour of residues no rule colours (Coot's M2T uses white). */
    defaultColour?: [number, number, number, number];
    /** A worm's radii (Å); residues not listed get the style's coil radius. */
    wormRadii?: RibbonWormRadius[] | null;
    /** Draw the drawn nucleotides' bases in this style (ribbonBases.ts), in the same mesh. */
    bases?: BaseStyle | null;
    /** Draw the ribbon itself (default); false for the bases alone. */
    ribbon?: boolean;
    /**
     * For a CID parseCid cannot read: the guide atoms it selects, as atomKey() strings. Without
     * this, such a CID selects nothing.
     */
    resolveCid?: (cid: string) => Promise<Set<string>>;
};

export type RibbonBuildResult = {
    mesh: RibbonMesh;
    /** Owner table: residue CIDs, indexed by mesh.vertexOwners. */
    owners: string[];
    /** Whether any drawn residue is a nucleotide. */
    hasNucleic: boolean;
};

export const residueKey = (model: string, chain: string, seqNum: number, insCode: string) => `${model}/${chain}/${seqNum}${insCode}`;

/** How gemmi's AtomInfo would name a residue's guide atom: model/chain/res_no/atom name. */
export const atomKey = (model: string, chain: string, resNo: string, atomName: string) => `${model}/${chain}/${resNo}/${atomName}`;

const residueAtom = (r: TraceResidue): MatchAtom => ({
    model: r.model,
    chain: r.chain,
    seqNum: r.seqNum,
    insCode: r.insCode,
    resName: r.resName,
    atomName: r.guideName,
    element: r.guideElement,
    altLoc: r.guideAltLoc,
});

/** All the trace's residues in one list, with an index by chain sorted by number. */
type FlatTrace = {
    residues: TraceResidue[];
    atoms: MatchAtom[];
    byChain: Map<string, number[]>;
};

const flatCache = new WeakMap<RibbonTrace, FlatTrace>();

const flatten = (trace: RibbonTrace): FlatTrace => {
    let flat = flatCache.get(trace);
    if (flat) return flat;
    const residues: TraceResidue[] = [];
    for (const seg of trace.segments) for (const r of seg.residues) residues.push(r);
    const atoms = residues.map(residueAtom);
    const byChain = new Map<string, number[]>();
    residues.forEach((r, i) => {
        let list = byChain.get(r.chain);
        if (!list) byChain.set(r.chain, (list = []));
        list.push(i);
    });
    for (const list of byChain.values()) {
        list.sort(
            (a, b) =>
                residues[a].seqNum - residues[b].seqNum ||
                (residues[a].insCode < residues[b].insCode ? -1 : residues[a].insCode > residues[b].insCode ? 1 : 0)
        );
    }
    flat = { residues, atoms, byChain };
    flatCache.set(trace, flat);
    return flat;
};

/** Call fn for each residue index the CID selects (at its guide atom). */
const forEachSelected = (flat: FlatTrace, cid: ParsedCid, fn: (i: number) => void) => {
    const { residues, atoms } = flat;
    if (cid.chains && !cid.chains.negate) {
        for (const chain of cid.chains.names) {
            const list = flat.byChain.get(chain);
            if (!list) continue;
            let start = 0;
            if (cid.range) {
                // First residue numbered at least the range's start.
                let lo = 0,
                    hi = list.length;
                while (lo < hi) {
                    const mid = (lo + hi) >> 1;
                    if (residues[list[mid]].seqNum < cid.range.lo) lo = mid + 1;
                    else hi = mid;
                }
                start = lo;
            }
            for (let k = start; k < list.length; k++) {
                const i = list[k];
                if (cid.range && residues[i].seqNum > cid.range.hi) break;
                if (cidMatchesAtom(cid, atoms[i])) fn(i);
            }
        }
        return;
    }
    for (let i = 0; i < atoms.length; i++) if (cidMatchesAtom(cid, atoms[i])) fn(i);
};

/** Which residues a CID (or "||"-joined CIDs) selects, as flags over the flat trace. */
const selectResidues = async (flat: FlatTrace, cid: string, resolveCid?: (cid: string) => Promise<Set<string>>): Promise<Uint8Array> => {
    const flags = new Uint8Array(flat.residues.length);
    for (const part of cid.split("||")) {
        if (part.trim() === "") continue;
        const parsed = parseMultiCid(part);
        if (parsed && parsed.length === 1) {
            forEachSelected(flat, parsed[0], i => {
                flags[i] = 1;
            });
        } else if (resolveCid) {
            const keys = await resolveCid(part);
            flat.residues.forEach((r, i) => {
                if (keys.has(atomKey(r.model, r.chain, r.resNo, r.guideName))) flags[i] = 1;
            });
        }
    }
    return flags;
};

const classify = (trace: RibbonTrace, source: SecondaryStructureSource): Uint8Array[] => {
    const headerClass = (r: TraceResidue): number => {
        if (source.kind !== "header") return RIBBON_COIL;
        let c = RIBBON_COIL;
        for (const h of source.helices) if (h.chain === r.chain && r.seqNum >= h.from && r.seqNum <= h.to) c = RIBBON_HELIX;
        for (const s of source.strands) if (s.chain === r.chain && r.seqNum >= s.from && r.seqNum <= s.to) c = RIBBON_STRAND;
        return c;
    };
    return trace.segments.map(seg => {
        const classes = new Uint8Array(seg.residues.length);
        if (seg.kind === "nucleic") {
            classes.fill(RIBBON_NUCLEIC);
            return classes;
        }
        seg.residues.forEach((r, i) => {
            if (source.kind === "codes") {
                const code = source.codes.get(residueKey(r.model, r.chain, r.seqNum, r.insCode));
                classes[i] = code === SSE_HELIX ? RIBBON_HELIX : code === SSE_STRAND || code === SSE_BULGE ? RIBBON_STRAND : RIBBON_COIL;
            } else {
                classes[i] = headerClass(r);
            }
        });
        return classes;
    });
};

const preparedCache = new WeakMap<RibbonTrace, Map<string, PreparedSegment[]>>();

/** The trace's shape for this secondary structure, worked out once. */
export const preparedSegments = (trace: RibbonTrace, source: SecondaryStructureSource, key: string): PreparedSegment[] => {
    let byKey = preparedCache.get(trace);
    if (!byKey) preparedCache.set(trace, (byKey = new Map()));
    let prepared = byKey.get(key);
    if (!prepared) {
        const classes = classify(trace, source);
        prepared = trace.segments.map((seg, s) =>
            prepareSegment({ guide: seg.guide, classes: classes[s], boundaryPoints: seg.boundaryPoints })
        );
        // A handful of secondary structure versions per trace at most.
        if (byKey.size > 4) byKey.clear();
        byKey.set(key, prepared);
    }
    return prepared;
};

export const buildRibbonMesh = async (trace: RibbonTrace, options: RibbonBuildOptions): Promise<RibbonBuildResult> => {
    const flat = flatten(trace);
    const total = flat.residues.length;

    // What to draw.
    const drawn = await selectResidues(flat, options.selection, options.resolveCid);
    for (const excluded of options.excluded ?? []) {
        if (!excluded) continue;
        const flags = await selectResidues(flat, excluded, options.resolveCid);
        for (let i = 0; i < total; i++) if (flags[i]) drawn[i] = 0;
    }
    if (options.restrict) {
        const flags = await selectResidues(flat, options.restrict, options.resolveCid);
        for (let i = 0; i < total; i++) if (!flags[i]) drawn[i] = 0;
    }

    // Colours.
    const colours = new Float32Array(4 * total);
    const fallback = options.defaultColour ?? [1, 1, 1, 1];
    for (let i = 0; i < total; i++) colours.set(fallback, 4 * i);
    for (const rule of options.colourRules) {
        const rgba = rule.rgba;
        const apply = (i: number) => {
            colours[4 * i] = rgba[0];
            colours[4 * i + 1] = rgba[1];
            colours[4 * i + 2] = rgba[2];
            colours[4 * i + 3] = rgba[3] ?? 1;
        };
        const parts = rule.cid.split("||");
        for (const part of parts) {
            if (part.trim() === "") continue;
            const parsed = parseMultiCid(part);
            if (parsed && parsed.length === 1) {
                forEachSelected(flat, parsed[0], apply);
            } else if (options.resolveCid) {
                const keys = await options.resolveCid(part);
                flat.residues.forEach((r, i) => {
                    if (keys.has(atomKey(r.model, r.chain, r.resNo, r.guideName))) apply(i);
                });
            }
        }
    }

    // Worm radii, by chain, number and insertion code (Coot's residue properties ignore the model).
    let radiiByKey: Map<string, RibbonWormRadius> | null = null;
    if (options.wormRadii) {
        radiiByKey = new Map();
        for (const r of options.wormRadii) radiiByKey.set(`${r.chainId}/${r.resNo}${r.insCode ?? ""}`, r);
    }
    const anyAniso = !!options.wormRadii?.some(r => r.radiusAniso);

    const prepared = preparedSegments(trace, options.secondaryStructure, options.secondaryStructureKey);

    const owners: string[] = [];
    const draws: RibbonSegmentDraw[] = [];
    let offset = 0;
    let hasNucleic = false;
    trace.segments.forEach(seg => {
        const n = seg.residues.length;
        const segDrawn = drawn.subarray(offset, offset + n);
        // Bases alone: only nucleotides
        if (options.ribbon === false && seg.kind !== "nucleic") segDrawn.fill(0);
        const ownerIndex = new Uint32Array(n);
        for (let i = 0; i < n; i++) {
            if (segDrawn[i]) {
                ownerIndex[i] = owners.length;
                owners.push(seg.residues[i].cid);
                if (seg.kind === "nucleic") hasNucleic = true;
            }
        }
        let radii: Float32Array | undefined;
        let aniso: Float32Array | undefined;
        if (radiiByKey) {
            radii = new Float32Array(n);
            if (anyAniso) aniso = new Float32Array(3 * n);
            seg.residues.forEach((r, i) => {
                const entry = radiiByKey!.get(`${r.chain}/${r.seqNum}${r.insCode}`);
                if (entry?.radiusAniso) {
                    radii![i] = 1;
                    aniso!.set(entry.radiusAniso, 3 * i);
                } else {
                    radii![i] = entry?.radius && entry.radius > 0 ? entry.radius : options.style.coilRadius;
                    if (aniso) aniso.set([1, 1, 1], 3 * i);
                }
            });
        }
        draws.push({ drawn: segDrawn, colours: colours.subarray(4 * offset, 4 * (offset + n)), owners: ownerIndex, radii, aniso });
        offset += n;
    });

    // Bases go in the same mesh, in room left at the end of it.
    const baseInputs: BaseInput[] = [];
    if (options.bases && hasNucleic) {
        trace.segments.forEach((seg, s) => {
            const atoms = seg.nucleotideAtoms;
            if (!atoms) return;
            const draw = draws[s];
            for (let i = 0; i < seg.residues.length; i++) {
                if (!draw.drawn[i]) continue;
                baseInputs.push({
                    atoms: atoms[i],
                    resName: seg.residues[i].resName,
                    anchor: [seg.guide[3 * i], seg.guide[3 * i + 1], seg.guide[3 * i + 2]],
                    colour: draw.colours.subarray(4 * i, 4 * i + 4),
                    owner: draw.owners[i],
                });
            }
        });
    }
    const plan = options.bases && baseInputs.length > 0 ? planBases(baseInputs, options.bases) : null;
    const ribbonDraws = options.ribbon === false ? draws.map(d => ({ ...d, drawn: new Uint8Array(d.drawn.length) })) : draws;
    const ribbon = drawRibbonsWithRoom(prepared, ribbonDraws, options.style, plan?.vertices ?? 0, plan?.indices ?? 0);
    if (plan) drawPlannedBases(plan, ribbon.mesh, ribbon.vertexCount, ribbon.indexCount);
    const mesh = ribbon.mesh;
    return { mesh, owners, hasNucleic };
};

export { RIBBON_COIL, RIBBON_HELIX, RIBBON_STRAND, RIBBON_NUCLEIC };
