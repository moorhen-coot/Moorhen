/**
 * What Moorhen's ribbons need from a molecule, fetched and kept: the trace (from the molecule's
 * cached gemmi atoms) and the residues' secondary structure (from Coot, or worked out here from the
 * same atoms). Both are kept against the molecule's atom list, which Moorhen replaces whenever the
 * coordinates change.
 */
import {
    RibbonSecondaryStructurePolicy,
    defaultRibbonSecondaryStructurePolicy,
    ribbonPolicyKey,
    ribbonSecondaryStructureCodes,
    ribbonSecondaryStructureOptions,
} from "../secondaryStructure/ribbonPolicy";
import { secondaryStructureOfAtoms } from "../secondaryStructure/secondaryStructureOfAtoms";
import { SecondaryStructureSource } from "./ribbonBuilder";
import { RibbonTrace, TraceAtomInfo, buildRibbonTrace } from "./ribbonTrace";

/** Draw "Ribbons" and "Worm" with this module rather than Coot's MoleculesToTriangles. */
export const ribbonSettings = { enabled: true };

/**
 * The secondary structure usage flags: Coot's three (MoleculesToTriangles: the file's HELIX and SHEET records, none,
 * calculated by MMDB), and Moorhen's own calculation (src/utils/secondaryStructure), which Coot knows nothing of.
 */
export const SS_USAGE_HEADER = 0;
export const SS_USAGE_NONE = 1;
export const SS_USAGE_CALCULATED = 2;
export const SS_USAGE_MOORHEN = 3;

/**
 * Names the secondary structure a usage flag gives, for caching what is made from it: Moorhen's depends on what
 * the ribbon is to draw of it (`policy`) too.
 */
export const ribbonSecondaryStructureKey = (
    ssUsage: number,
    policy: RibbonSecondaryStructurePolicy = defaultRibbonSecondaryStructurePolicy
): string => (ssUsage === SS_USAGE_MOORHEN ? `${ssUsage}:${ribbonPolicyKey(policy)}` : `${ssUsage}`);

const traces = new WeakMap<object, RibbonTrace>();

/** The trace along a molecule's atoms, worked out once per atom list. */
export const ribbonTraceForAtoms = (atoms: TraceAtomInfo[]): RibbonTrace => {
    let trace = traces.get(atoms);
    if (!trace) {
        trace = buildRibbonTrace(atoms);
        traces.set(atoms, trace);
    }
    return trace;
};

/** A residue as Coot's residue_specs come back from the worker. */
export type RibbonResidueSpec = { resNum: number; insCode: string; modelNumber: number; chainId: string; intUserData: number };

/** Runs a Coot command returning residue specs; null if this build of Coot has no such command. Throws any other failure. */
export type FetchResidueSpecs = (command: string, args: unknown[]) => Promise<RibbonResidueSpec[] | null>;

const secondaryStructures = new WeakMap<object, Map<string, Promise<SecondaryStructureSource | null>>>();

/**
 * Whether this build of Coot has get_ribbon_secondary_structure (wasm_src): unknown until asked.
 * Not asked again once it is known missing, so a build without it does not log a failure every draw. Any other
 * failure is the draw's: thrown, not taken for a missing call, and asked again next time.
 */
let ribbonSecondaryStructureCall: boolean | undefined;

/** For tests: forget whether the call exists. */
export const resetRibbonSecondaryStructureCall = () => {
    ribbonSecondaryStructureCall = undefined;
};

const codesFrom = (specs: RibbonResidueSpec[], codes = new Map<string, number>()) => {
    for (const s of specs) codes.set(`${s.modelNumber}/${s.chainId}/${s.resNum}${s.insCode ?? ""}`, s.intUserData);
    return codes;
};

/**
 * The residues' secondary structure as `ssUsage` asks (0: the file's HELIX and SHEET records,
 * 1: none, 2: calculated by Coot, 3: calculated here from `atoms` and reduced to what a ribbon draws as
 * `policy` says), or null where this build of Coot cannot say (the header records need
 * get_ribbon_secondary_structure, in wasm_src).
 */
export const ribbonSecondaryStructure = (
    atoms: object,
    imol: number,
    ssUsage: number,
    models: string[],
    fetch: FetchResidueSpecs,
    policy: RibbonSecondaryStructurePolicy = defaultRibbonSecondaryStructurePolicy
): Promise<SecondaryStructureSource | null> => {
    let byUsage = secondaryStructures.get(atoms);
    if (!byUsage) secondaryStructures.set(atoms, (byUsage = new Map()));
    const key = ribbonSecondaryStructureKey(ssUsage, policy);
    let found = byUsage.get(key);
    if (!found) {
        found = (async (): Promise<SecondaryStructureSource | null> => {
            if (ssUsage === SS_USAGE_NONE) return { kind: "none" };
            if (ssUsage === SS_USAGE_MOORHEN) {
                // The record is kept against the atoms too, and shared with the colour rule (secondaryStructureOfAtoms)
                const ss = secondaryStructureOfAtoms(
                    atoms as ArrayLike<TraceAtomInfo>,
                    ribbonSecondaryStructureOptions(policy).piOverAlpha
                );
                return { kind: "codes", codes: ribbonSecondaryStructureCodes(ss, policy) };
            }
            if (ribbonSecondaryStructureCall !== false) {
                // Null only where this build of Coot has no such call (fetch throws any other failure): then not
                // asked again this session, and said once.
                const all = await fetch("get_ribbon_secondary_structure", [imol, ssUsage]);
                if (!all && ribbonSecondaryStructureCall === undefined) {
                    console.warn(
                        "This build of Coot has no get_ribbon_secondary_structure (wasm_src): ribbons from the file's header records are drawn by Coot's M2T. Rebuild the wasm."
                    );
                }
                ribbonSecondaryStructureCall = !!all;
                if (all) return { kind: "codes", codes: codesFrom(all) };
            }
            if (ssUsage !== 2) return null;
            // Older builds: Coot's calculation one model at a time.
            const codes = new Map<string, number>();
            for (const model of models) {
                const specs = await fetch("GetSecondaryStructure", [imol, parseInt(model, 10) || 1]);
                if (!specs) return null;
                codesFrom(specs, codes);
            }
            return { kind: "codes", codes };
        })();
        byUsage.set(key, found);
        // A failure is not kept: the next draw asks again.
        found.then(
            result => {
                if (!result) byUsage!.delete(key);
            },
            () => byUsage!.delete(key)
        );
    }
    return found;
};

/** The models a trace covers, in order. */
export const traceModels = (trace: RibbonTrace): string[] => [...new Set(trace.segments.map(s => s.model))];
