import { useStore } from "react-redux";
import { useCallback, useMemo, useRef, useState } from "react";
import { type RootState, setHoveredAtom } from "@/store";
import { moorhen } from "../../types/moorhen";
import { privateer } from "../../types/privateer";
import { doDownload } from "../../utils/utils";
import { MoorhenButton } from "../inputs";
import { MoorhenStack } from "../interface-base";
import "./carbohydrate-card.css";
import {
    type GlycanTarget,
    annotateGlycanSvg,
    anomericCarbon,
    describeTarget,
    hoverCid,
    linkageAtomCid,
    linkageResiduesCid,
    residueCid,
} from "./glycanTree";

const HOVER_CLASS = "moorhen__glyco-hover";
const HINT = "Hover over a sugar, linkage or the attachment residue; click to centre on it.";

/**
 * Descriptions up to this long are allowed for in the readout's height, which then stays put. A
 * longer one (a sugar with several validation issues, ~240 characters) grows it while it is shown,
 * rather than every card carrying room for it. Ordinary ones are under ~120.
 */
const READOUT_RESERVE_CHARS = 160;

/**
 * The drawing annotated (see glycanTree.ts) on a detached copy, so the targets are known while
 * rendering and React sets the annotated markup itself. Parsed as HTML, not XML: Privateer writes
 * width=100% unquoted.
 */
const annotateGlycanMarkup = (svgText: string): { html: string; targets: GlycanTarget[] } => {
    const svg = new DOMParser().parseFromString(svgText, "text/html").querySelector("svg");
    if (!svg) return { html: svgText, targets: [] };
    const targets = annotateGlycanSvg(svg);
    return { html: svg.outerHTML, targets };
};

/** The root sugar, from Privateer's id ("NAG-1/E_ASN-62/A" -> "//E/1/*"), for when the drawing can't be read */
const rootSugarCidFromId = (id: string): string | null => {
    const parts = id.split("_");
    if (parts.length !== 2) return null;
    const [resPart, chain] = parts[0].split("/");
    const res = resPart?.split("-");
    if (!chain || res?.length !== 2 || !res[0] || !res[1]) return null;
    return `//${chain}/${res[1].replace(":", "")}/*`;
};

export const MoorhenCarbohydrateCard = (props: { carbohydrate: privateer.ResultsEntry; molecule: moorhen.Molecule }) => {
    const { carbohydrate, molecule } = props;
    const store = useStore<RootState>();

    const drawingRef = useRef<HTMLDivElement>(null);
    const { html, targets } = useMemo(() => annotateGlycanMarkup(carbohydrate.svg), [carbohydrate.svg]);
    const descriptions = useMemo(() => targets.map(describeTarget), [targets]);
    // Kept with the SVG it belongs to: a hover from a previous drawing is no hover at all
    const [hoverState, setHoverState] = useState<{ svg: string; target: GlycanTarget } | null>(null);
    const hovered = hoverState?.svg === carbohydrate.svg ? hoverState.target : null;

    const targetFromEvent = (evt: React.SyntheticEvent): GlycanTarget | null => {
        const el = (evt.target as Element | null)?.closest?.("[data-glyco-target]");
        if (!el) return null;
        return targets[parseInt(el.getAttribute("data-glyco-target") ?? "")] ?? null;
    };

    // On the rendered elements (target.elements are the detached copy's)
    const setHoverHighlight = (target: GlycanTarget | null, on: boolean) => {
        if (!target) return;
        drawingRef.current?.querySelectorAll(`[data-glyco-target="${target.index}"]`).forEach(el => el.classList.toggle(HOVER_CLASS, on));
    };

    const clearHoveredAtom = () => {
        if (store.getState().hoveringStates.hoveredAtom.molecule === molecule) {
            store.dispatch(setHoveredAtom({ molecule: null, cid: null, atomInfo: null }));
        }
    };

    const hover = (target: GlycanTarget | null) => {
        if (target === hovered) return;
        setHoverHighlight(hovered, false);
        setHoverHighlight(target, true);
        setHoverState(target ? { svg: carbohydrate.svg, target } : null);
        // Mirror the hover in 3D, as the sequence viewer and ligand list do. A linkage marks the
        // child's anomeric carbon; the readout names both residues
        if (target) {
            const cid =
                target.kind === "linkage"
                    ? hoverCid(target.child, `C${target.childCarbon ?? anomericCarbon(target.child.resName)}`)
                    : hoverCid(target.residue);
            store.dispatch(setHoveredAtom({ molecule, cid, atomInfo: null }));
        } else {
            clearHoveredAtom();
        }
    };

    const centreOnTarget = async (target: GlycanTarget) => {
        if (target.kind !== "linkage") {
            await molecule.centreOn(residueCid(target.residue), true, true);
            return;
        }
        // The two bonded atoms if they are in the model (Privateer names them by convention, and a
        // model can differ), otherwise the two residues
        const atomCid = linkageAtomCid(target);
        if (atomCid) {
            const atoms = await molecule.gemmiAtomsForCid(atomCid);
            if (new Set(atoms.map(a => `${a.chain_id}/${a.res_no}`)).size === 2) {
                await molecule.centreOn(atomCid, true, true);
                return;
            }
        }
        await molecule.centreOn(linkageResiduesCid(target), true, true);
    };

    const centreOnGlycan = useCallback(async () => {
        const residues = targets.filter(t => t.kind !== "linkage").map(t => residueCid(t.residue));
        const cid = residues.length > 0 ? residues.join("||") : rootSugarCidFromId(carbohydrate.id);
        if (cid) await molecule.centreOn(cid, true, true);
    }, [carbohydrate.id, molecule, targets]);

    return (
        <MoorhenStack card>
            <div style={{ display: "flex", flexDirection: "column" }}>
                <h4>ID: {carbohydrate.id}</h4>
                {/* The sugars, linkages and attachment residue inside are the buttons (focusable, role="button",
                    see glycanTree.ts); the group handles their events in one place */}
                {/* eslint-disable-next-line jsx-a11y/no-noninteractive-element-interactions */}
                <div
                    ref={drawingRef}
                    className="moorhen__glyco-tree"
                    role="group"
                    aria-label={`Glycan ${carbohydrate.id}`}
                    onMouseOver={evt => hover(targetFromEvent(evt))}
                    onMouseLeave={() => hover(null)}
                    onFocus={evt => hover(targetFromEvent(evt))}
                    onBlur={() => hover(null)}
                    onClick={evt => {
                        const target = targetFromEvent(evt);
                        if (target) centreOnTarget(target);
                    }}
                    onKeyDown={evt => {
                        const target = targetFromEvent(evt);
                        if (target && (evt.key === "Enter" || evt.key === " ")) {
                            evt.preventDefault();
                            centreOnTarget(target);
                        }
                    }}
                    dangerouslySetInnerHTML={{ __html: html }}
                />
                {/* All the descriptions, hidden but the current one, take the space: see carbohydrate-card.css */}
                <div className="moorhen__glyco-readout" aria-live="polite">
                    <div className="moorhen__glyco-readout-hint" data-shown={hovered ? undefined : ""}>
                        {HINT}
                    </div>
                    {descriptions.map((d, i) => {
                        const shown = hovered?.index === i;
                        if (!shown && d.title.length + d.detail.length + 1 > READOUT_RESERVE_CHARS) return null;
                        return (
                            <div key={i} data-shown={shown ? "" : undefined}>
                                <b>{d.title}</b>
                                {d.detail && <span> {d.detail}</span>}
                            </div>
                        );
                    })}
                </div>
                <MoorhenStack direction="row">
                    <MoorhenButton
                        icon="MatSymFilterFocus"
                        onClick={centreOnGlycan}
                        tooltip="Centre the view on this glycan and the residue it is attached to"
                    >
                        Centre on
                    </MoorhenButton>
                    <MoorhenButton
                        onClick={() => {
                            //I think this is a bug in the privateer SVG (perhaps)
                            const svg = carbohydrate.svg.replace("width=100%", 'width="100%"');
                            doDownload([svg], carbohydrate.id.replace(/\//g, "_") + ".svg");
                        }}
                        icon="MatSymFileDownload"
                    >
                        Download image (svg)
                    </MoorhenButton>
                </MoorhenStack>
            </div>
        </MoorhenStack>
    );
};
