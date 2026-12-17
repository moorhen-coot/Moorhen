import parse from "html-react-parser";
import { batch, shallowEqual, useDispatch, useSelector, useStore } from "react-redux";
import { memo, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { MoorhenIcon, MoorhenSpinner } from "@/components/icons";
import { useMoleculeChanged } from "@/hooks";
import { MoorhenLinearProgress } from "@/components/icons/MoorhenLinearProgress";
import {
    MoorhenButton,
    MoorhenColourPicker,
    MoorhenMoleculeSelect,
    MoorhenPopoverButton,
    MoorhenSelect,
    MoorhenSlider,
    MoorhenToggle,
} from "@/components/inputs";
import type { RGBAColour } from "@/components/inputs/MoorhenColourPicker/MoorhenColourPicker";
import { MoorhenAccordion, MoorhenStack, MoorhenTooltip } from "@/components/interface-base";
import { type RootState, addCustomRepresentation, enqueueSnackbar, removeCustomRepresentation, removeMolecule, removeVectorsByTag, setHoveredAtom } from "@/store";
import { setRequestDrawScene } from "@/store/glRefSlice";
import { triggerUpdate } from "@/store/moleculeMapUpdateSlice";
import { dictionaryKey } from "@/store/dictionariesSlice";
import type { MoleculeLigandRecord } from "@/store/moleculesSlice";
import type { MoorhenMolecule } from "@/utils/MoorhenMolecule";
import { MoleculeRepresentation, type RepresentationStyles } from "@/utils/Representation/MoorhenMoleculeRepresentation";
import { chainColourInData, chainColoursOfData } from "@/utils/chainColours";
import { mmdbLigandCid } from "@/utils/ligandContacts";
import {
    type LigandOrder,
    isNumericMetadata,
    ligandMetadataKeys,
    ligandMetadataValue,
    metadataOrder,
    orderMetadataKey,
    sortLigandEntries,
} from "@/utils/ligandOrder";
import { type LigandEntry, type LigandSite, centreOnSite, groupLigandsBySite } from "@/utils/ligandSites";
import { SOURCE_LIGAND_CONTACTS, TAG_MOLECULE, TAG_SOURCE } from "@/utils/tags";
import { setMoleculeListVisible, setMoleculeVisible } from "@/utils/moleculeVisibility";
import { hexToRGB, rgbToHex } from "@/utils/utils";
import { LigandContactsSection } from "./LigandContacts";
import { LigandPocketSection } from "./LigandPocket";
import { selectCustomRepresentations } from "../MoleculeCard/moleculeCardSelectors";
import { BondQualityRadios } from "../MoleculeCard/BondQualityRadios";
import "./ligand-list-card.css";

const HOVERED_ROW_CLASS = "moorhen__ligand-list-row-hovered";

/**
 * The key a row registers under: its molecule, plus the residue for a ligand inside a model (with its
 * model: an ensemble has the same ligand residue in each). The residue number as gemmi writes it,
 * insertion code appended (301A).
 */
const rowKey = (molecule: MoorhenMolecule, ligand?: MoleculeLigandRecord) =>
    ligand ? `${molecule.uniqueId}|${ligand.modelName}|${ligand.chainName}|${ligand.resNum}` : molecule.uniqueId;

/**
 * Highlights the row of the ligand under the mouse in the 3D view (hoveringStates.hoveredAtom): the
 * row of the hovered residue if it is a listed ligand of a model, else the row of the molecule.
 * The hover changes at mouse rate, so this does not go through React: a store subscription moves
 * one CSS class from row element to row element, and no component re-renders. React never
 * overwrites the class, as a row's className prop does not change.
 * Returns the ref callback each row registers its element with.
 */
const useHoveredRowHighlight = (store: ReturnType<typeof useStore<RootState>>) => {
    const rowElements = useRef(new Map<string, HTMLElement>());
    const hoveredUid = useRef<string | null>(null);

    useEffect(() => {
        const update = () => {
            const { molecule, cid } = store.getState().hoveringStates.hoveredAtom;
            // A cid as hovering gives it: /1/A/301(ATP)/C1
            const parts = cid?.split("/") ?? [];
            // Its residue number as rowKey has it: an mmdb insertion code (301.A) without the dot
            const residueKey = molecule ? `${molecule.uniqueId}|${parts[1]}|${parts[2]}|${parts[3]?.split("(")[0].replace(".", "")}` : null;
            const uid = residueKey && rowElements.current.has(residueKey) ? residueKey : (molecule?.uniqueId ?? null);
            if (uid === hoveredUid.current) return;
            rowElements.current.get(hoveredUid.current)?.classList.remove(HOVERED_ROW_CLASS);
            rowElements.current.get(uid)?.classList.add(HOVERED_ROW_CLASS);
            hoveredUid.current = uid;
        };
        update();
        return store.subscribe(update);
    }, [store]);

    return useCallback((uid: string, element: HTMLElement | null) => {
        if (element) {
            rowElements.current.set(uid, element);
            // A row mounted while its molecule is hovered (list regrouped, site opened)
            element.classList.toggle(HOVERED_ROW_CLASS, uid === hoveredUid.current);
        } else {
            rowElements.current.delete(uid);
        }
    }, []);
};

/**
 * The ligands of the Ligands panel, each with its ligand card (2D view, centre-on, representation,
 * contacts...):
 * - the ligands inside models, one group per model, open by default;
 * - the ligand-only molecules (MoorhenMolecule.isLigandOnly), listed by name instead of a full
 *   molecule card each (which does not scale to the hundreds or thousands of ligands
 *   files.batchLoadLigands can load).
 * Or, grouped by position, only sites: one sub-card per set of overlapping ligands, whichever
 * molecule each is in.
 */
export const LigandListCard = (props: { molecules: MoorhenMolecule[] }) => {
    const store = useStore<RootState>();
    // What the list groups and labels by, from the molecule records (refreshed by the molecules)
    const records = useSelector((state: RootState) => state.molecules.moleculeRecords);
    const ligandsOf = (molecule: MoorhenMolecule) => records[molecule.uniqueId]?.ligands ?? [];
    const ligandOnly = props.molecules.filter(molecule => records[molecule.uniqueId]?.isLigandOnly);
    // A ligand-only molecule of several ligands (a co-crystal) is a group of its own, one row per ligand
    // as a model's; one of a single ligand, a row
    const molecules = ligandOnly.filter(molecule => ligandsOf(molecule).length <= 1);
    const multiLigand = ligandOnly.filter(molecule => ligandsOf(molecule).length > 1);
    const hosts = props.molecules.filter(molecule => !records[molecule.uniqueId]?.isLigandOnly && ligandsOf(molecule).length > 0);
    /** The ligand residue types of the row that have no dictionary */
    const noDictionary = (molecule: MoorhenMolecule, ligand?: MoleculeLigandRecord): string[] => {
        const missing = records[molecule.uniqueId]?.missingDictionaries ?? [];
        if (missing.length === 0) return [];
        const resNames = ligand ? [ligand.resName] : [...new Set(ligandsOf(molecule).map(info => info.resName))];
        return resNames.filter(resName => missing.includes(resName));
    };
    const dictionaries = useSelector((state: RootState) => state.dictionaries.loaded);
    /**
     * The ligand residue types of the row whose dictionary is a minimal description (atoms and bonds,
     * no angles): the one read for that molecule if there is one, else the one read for every molecule
     */
    const minimalDictionary = (molecule: MoorhenMolecule, ligand?: MoleculeLigandRecord): string[] => {
        const resNames = ligand ? [ligand.resName] : [...new Set(ligandsOf(molecule).map(info => info.resName))];
        return resNames.filter(compId => {
            const own = dictionaries[dictionaryKey({ compId, moleculeUid: molecule.uniqueId })];
            return (own ?? dictionaries[dictionaryKey({ compId, moleculeUid: null })])?.minimal === true;
        });
    };
    const registerRow = useHoveredRowHighlight(store);
    // A ligand batch load adds molecules chunk after chunk: rendering every row for each chunk made
    // the load much slower with this panel open. The rows are rendered once it is done.
    const batchLoading = useSelector((state: RootState) => state.generalStates.ligandBatchLoads > 0);
    const visibleMolecules = useSelector((state: RootState) => state.molecules.visibleMolecules);
    const visible = new Set(visibleMolecules);

    const hasLigands = useSelector((state: RootState) =>
        state.molecules.moleculeList.some(molecule => (state.molecules.moleculeRecords[molecule.uniqueId]?.ligands.length ?? 0) > 0)
    );

    // Every ligand: those of the models, then the ligand-only molecules
    const entries: LigandEntry[] = [
        ...hosts.flatMap(host => ligandsOf(host).map(ligand => ({ molecule: host, ligand }))),
        ...multiLigand.flatMap(molecule => ligandsOf(molecule).map(ligand => ({ molecule, ligand }))),
        ...molecules.map(molecule => ({ molecule })),
    ];

    // A–Z by default; load order kept as a choice, since it may carry the caller's ranking; or by one
    // of the facts the ligand-only molecules carry (molecule.metadata: a docking score, a rank...).
    // Read from the molecules as the list renders: metadata is given as a ligand is loaded.
    const [chosenOrder, setOrder] = useState<LigandOrder>({ by: "name", descending: false });
    const metadataKeys = ligandMetadataKeys(entries);
    // A key no ligand has any more (its ligands deleted): back to A–Z
    const chosenKey = orderMetadataKey(chosenOrder);
    const order: LigandOrder = chosenKey !== null && !metadataKeys.includes(chosenKey) ? { ...chosenOrder, by: "name" } : chosenOrder;
    const orderKey = orderMetadataKey(order);
    const numericOrder = orderKey !== null && isNumericMetadata(entries, orderKey);
    const sorted = (list: LigandEntry[]) => sortLigandEntries(list, order, numericOrder);
    const entryKey = ({ molecule, ligand }: LigandEntry) => (ligand ? `${molecule.uniqueId}|${ligand.cid}` : molecule.uniqueId);

    // Grouping by position, of all the ligands: computed when switched on, again only if the ligands change
    const [grouped, setGrouped] = useState<boolean>(false);
    const [computed, setComputed] = useState<{ membership: string; sites: LigandSite[] } | null>(null);
    const membership = entries.map(entryKey).join(",");
    const sites = computed?.membership === membership ? computed.sites : null;
    useEffect(() => {
        if (!grouped || sites || batchLoading) return;
        let cancelled = false;
        groupLigandsBySite(entries)
            .then(result => {
                if (!cancelled) setComputed({ membership, sites: result });
            })
            // A molecule deleted while its atoms were read, say: back to the plain list rather than
            // waiting forever (an empty site list would show no ligand at all)
            .catch(err => {
                console.error(err);
                if (!cancelled) setGrouped(false);
            });
        return () => {
            cancelled = true;
        };
        // Keyed on which ligands are listed, not on the entries array, which is new on every render
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [grouped, membership, batchLoading]);

    /** Show / hide the ligand-only molecules of a list (a ligand of a model is shown with its model) */
    const visibilityButton = (list: LigandEntry[], what: string): React.JSX.Element[] => {
        const switchable = [...new Set(list.map(entry => entry.molecule))].filter(molecule => records[molecule.uniqueId]?.isLigandOnly);
        if (switchable.length === 0) return [];
        const anyShown = switchable.some(molecule => visible.has(molecule.molNo));
        return [
            <MoorhenButton
                key="visibility"
                size="accordion"
                type="icon-only"
                icon={anyShown ? "MatSymVisibility" : "MatSymVisibilityOff"}
                tooltip={anyShown ? `Hide ${what}` : `Show ${what}`}
                onClick={() => batch(() => setMoleculeListVisible(switchable, !anyShown))}
            />,
        ];
    };
    const rows = (list: LigandEntry[]) => (
        <div className="moorhen__ligand-list-list">
            {sorted(list).map(entry => (
                <LigandListRow
                    key={entryKey(entry)}
                    molecule={entry.molecule}
                    ligand={entry.ligand}
                    noDictionary={noDictionary(entry.molecule, entry.ligand).join(", ")}
                    minimalDictionary={minimalDictionary(entry.molecule, entry.ligand).join(", ")}
                    detail={orderKey === null ? undefined : ligandMetadataValue(entry, orderKey)}
                    isVisible={visible.has(entry.molecule.molNo)}
                    registerRow={registerRow}
                />
            ))}
        </div>
    );

    let content: React.ReactNode;
    if (batchLoading) {
        content = (
            <div style={{ display: "flex", justifyContent: "center", padding: "1rem" }}>
                <MoorhenSpinner />
            </div>
        );
    } 
    else if (!hasLigands) {
        content = <span>No ligands loaded<br/>&nbsp;</span>;
    }
    else if (grouped) {
        // Only sites: each holds every ligand at that position, whichever molecule it is in
        content =
            sites === null ? (
                <MoorhenLinearProgress />
            ) : (
                sites.map((site, i) => {
                    return (
                        <MoorhenAccordion
                            key={entryKey(site.ligands[0])}
                            title={`Site ${i + 1} (${site.ligands.length})`}
                            defaultOpen={sites.length === 1}
                            extraControls={[
                                <MoorhenButton
                                    key="centre"
                                    size="accordion"
                                    type="icon-only"
                                    icon="MatSymFilterFocus"
                                    tooltip="Centre on site"
                                    onClick={() => centreOnSite(site, store)}
                                />,
                                ...visibilityButton(site.ligands, "the ligand-only molecules of this site"),
                            ]}
                        >
                            {rows(site.ligands)}
                        </MoorhenAccordion>
                    );
                })
            );
    } else {
        // One group per model with ligands, then the ligand-only molecules as a group of their own
        content = (
            <>
                {hosts.map(host => (
                    <MoorhenAccordion
                        key={host.uniqueId}
                        title={`${host.name} (${ligandsOf(host).length})`}
                        defaultOpen={true}
                        extraControls={[
                            <MoorhenButton
                                key="centre"
                                size="accordion"
                                type="icon-only"
                                icon="MatSymFilterFocus"
                                tooltip="Centre on molecule"
                                onClick={() => host.centreOn()}
                            />,
                        ]}
                    >
                        {rows(ligandsOf(host).map(ligand => ({ molecule: host, ligand })))}
                    </MoorhenAccordion>
                ))}
                {ligandOnly.length > 0 && (
                    <MoorhenAccordion
                        key="ligand-only"
                        title={`Ligand-only molecules (${ligandOnly.length})`}
                        defaultOpen={true}
                        extraControls={visibilityButton(ligandOnly.map(molecule => ({ molecule })), "the ligand-only molecules")}
                    >
                        {multiLigand.map(molecule => (
                            <MoorhenAccordion
                                key={molecule.uniqueId}
                                title={`${molecule.name} (${ligandsOf(molecule).length})`}
                                defaultOpen={true}
                                extraControls={[
                                    <LigandCrystalButton key="crystal" molecule={molecule} />,
                                    <MoorhenPopoverButton key="merge" size="accordion" icon="MatSymMerge" tooltip="Merge into a molecule" popoverPlacement="left">
                                        <LigandMergeInto molecule={molecule} />
                                    </MoorhenPopoverButton>,
                                    <MoorhenButton
                                        key="centre"
                                        size="accordion"
                                        type="icon-only"
                                        icon="MatSymFilterFocus"
                                        tooltip="Centre on molecule"
                                        onClick={() => molecule.centreOn()}
                                    />,
                                    <MoorhenButton
                                        key="download"
                                        size="accordion"
                                        type="icon-only"
                                        icon="MatSymDownload"
                                        tooltip="Download"
                                        onClick={() => molecule.downloadAtoms()}
                                    />,
                                    <MoorhenPopoverButton key="delete" size="accordion" icon="MatSymDelete" tooltip="Delete" popoverPlacement="left">
                                        <LigandDelete molecule={molecule} name={molecule.name} />
                                    </MoorhenPopoverButton>,
                                    ...visibilityButton([{ molecule }], molecule.name),
                                ]}
                            >
                                {rows(ligandsOf(molecule).map(ligand => ({ molecule, ligand })))}
                            </MoorhenAccordion>
                        ))}
                        {rows(molecules.map(molecule => ({ molecule })))}
                    </MoorhenAccordion>
                )}
            </>
        );
    }

    return (
        <MoorhenAccordion
            title={grouped && sites ? `Ligands list (${entries.length}, ${sites.length} sites)` : `Ligands list (${entries.length})`}
            type="card"
            defaultOpen={true}
            extraControls={[
                <MoorhenButton
                    key="group"
                    size="accordion"
                    type="icon-only"
                    icon="MatSymGrain"
                    tooltip={grouped ? "Grouped by position: click to group by molecule" : "Group by position"}
                    onClick={() => setGrouped(!grouped)}
                />,
                <MoorhenPopoverButton key="order" size="accordion" icon="MatSymSwapVert" tooltip="Sort the ligands" popoverPlacement="left">
                    <MoorhenStack gap="0.5rem">
                        <MoorhenSelect label="Sort by" value={order.by} setValue={by => setOrder({ ...order, by: String(by) })}>
                            <option value="name">Name</option>
                            <option value="load">Load order</option>
                            {metadataKeys.map(key => (
                                <option key={key} value={metadataOrder(key)}>
                                    {key}
                                </option>
                            ))}
                        </MoorhenSelect>
                        <MoorhenToggle
                            label="Descending"
                            checked={order.descending}
                            onChange={() => setOrder({ ...order, descending: !order.descending })}
                        />
                    </MoorhenStack>
                </MoorhenPopoverButton>,
            ]}
        >
            {content}
        </MoorhenAccordion>
    );
};

/**
 * One ligand's card: a ligand-only molecule, or with `ligand` one ligand of a model. The latter has
 * no merge or show/hide (its model's), and its representations are of its residue only.
 */
const LigandListRow = memo(function LigandListRow(props: {
    molecule: MoorhenMolecule;
    ligand?: MoleculeLigandRecord;
    /** The ligand residue types with no dictionary, comma-separated; empty if none (a string, for memo) */
    noDictionary: string;
    /** The ligand residue types whose dictionary has atoms and bonds only, comma-separated; empty if none */
    minimalDictionary: string;
    /** Shown after the name: the value the list is sorted by (a score), if it is sorted by one */
    detail?: string;
    isVisible: boolean;
    registerRow: (uid: string, element: HTMLElement | null) => void;
}) {
    const { molecule, ligand, noDictionary, minimalDictionary, detail, isVisible, registerRow } = props;
    const store = useStore<RootState>();
    const key = rowKey(molecule, ligand);
    const rowRef = useCallback((element: HTMLDivElement | null) => registerRow(key, element), [key, registerRow]);
    const ligandCid = ligand?.cid ?? molecule.ligands?.[0]?.cid;
    const name = ligand ? `${ligand.resName} ${ligand.chainName}/${ligand.resNum}` : molecule.name;

    // A double-click on the eye isolates the ligand. Told apart here rather than by dblclick, which
    // does not fire: the first click swaps the icon, so the second lands on a new element.
    const lastVisibilityClick = useRef(0);
    const onVisibilityClick = () => {
        const now = performance.now();
        if (now - lastVisibilityClick.current < DOUBLE_CLICK_MS) {
            lastVisibilityClick.current = 0;
            isolateLigand(molecule, store);
        } else {
            lastVisibilityClick.current = now;
            setMoleculeVisible(molecule, !isVisible);
        }
    };

    // Hovering a row hovers its ligand, as hovering a residue in the sequence viewer does: hover marker
    // in 3D, hover info panel. Leaving clears it, unless something else (the 3D view) has hovered since.
    const onMouseEnter = () => {
        if (ligandCid) store.dispatch(setHoveredAtom({ molecule, cid: ligandCid, atomInfo: null }));
    };
    const onMouseLeave = () => {
        if (store.getState().hoveringStates.hoveredAtom.molecule === molecule) {
            store.dispatch(setHoveredAtom({ molecule: null, cid: null, atomInfo: null }));
        }
    };

    return (
        // A data attribute, not a class: the hover class is set on this element outside React
        <div
            className="moorhen__ligand-list-row"
            data-no-dictionary={noDictionary ? "" : undefined}
            ref={rowRef}
            onMouseEnter={onMouseEnter}
            onMouseLeave={onMouseLeave}
        >
            <MoorhenAccordion
                title={
                    <span className="moorhen__ligand-list-row-title">
                        {noDictionary && (
                            <MoorhenTooltip tooltip={`No dictionary for ${noDictionary}: bonds are guessed, and it cannot be refined`}>
                                <span className="moorhen__ligand-list-dictionary-warning">
                                    <MoorhenIcon moorhenSVG="MatSymWarning" className="moorhen__ligand-list-dictionary-warning-icon" alt="Warning" />
                                    No dictionary
                                </span>
                            </MoorhenTooltip>
                        )}
                        {minimalDictionary && (
                            <MoorhenTooltip
                                tooltip={`The dictionary for ${minimalDictionary} has bonds only (no angles, planes or chiral centres): enough to draw it, not to refine it. Load a full dictionary (from AceDRG) to refine.`}
                            >
                                <span className="moorhen__ligand-list-dictionary-warning">
                                    <MoorhenIcon moorhenSVG="MatSymWarning" className="moorhen__ligand-list-dictionary-warning-icon" alt="Warning" />
                                    Minimal dictionary
                                </span>
                            </MoorhenTooltip>
                        )}
                        <span className="moorhen__ligand-list-row-name" title={name}>
                            {name}
                        </span>
                        {detail !== undefined && <span className="moorhen__ligand-list-row-detail">{detail}</span>}
                    </span>
                }
                extraControls={[
                    <MoorhenPopoverButton key="2d" size="accordion" icon="ligand" tooltip="2D view" popoverPlacement="left">
                        <LigandDrawing molecule={molecule} resName={ligand?.resName} />
                    </MoorhenPopoverButton>,
                    !ligand && (
                        <MoorhenPopoverButton key="merge" size="accordion" icon="MatSymMerge" tooltip="Merge into a molecule" popoverPlacement="left">
                            <LigandMergeInto molecule={molecule} />
                        </MoorhenPopoverButton>
                    ),
                    <MoorhenButton
                        key="centre"
                        size="accordion"
                        type="icon-only"
                        icon="MatSymFilterFocus"
                        tooltip="Centre on ligand"
                        onClick={() => (ligand ? molecule.centreOn(ligand.cid) : molecule.centreOn())}
                    />,
                    !ligand && (
                        <MoorhenButton
                            key="download"
                            size="accordion"
                            type="icon-only"
                            icon="MatSymDownload"
                            tooltip="Download"
                            onClick={() => molecule.downloadAtoms()}
                        />
                    ),
                    <MoorhenPopoverButton key="delete" size="accordion" icon="MatSymDelete" tooltip="Delete" popoverPlacement="left">
                        <LigandDelete molecule={molecule} ligand={ligand} name={name} />
                    </MoorhenPopoverButton>,
                    !ligand && (
                        <MoorhenButton
                            key="visibility"
                            size="accordion"
                            type="icon-only"
                            icon={isVisible ? "MatSymVisibility" : "MatSymVisibilityOff"}
                            tooltip="Toggle visibility (double-click: show only this ligand)"
                            onClick={onVisibilityClick}
                        />
                    ),
                ].filter(Boolean)}
            >
                <LigandRepresentations molecule={molecule} cid={ligand?.cid} />
                <div className="moorhen__ligand-list-section">
                    <LigandPocketSection molecule={molecule} ligand={ligand} />
                </div>
                <div className="moorhen__ligand-list-section">
                    <LigandContactsSection molecule={molecule} ligand={ligand} />
                </div>
            </MoorhenAccordion>
        </div>
    );
});

const DOUBLE_CLICK_MS = 350;

/**
 * Show this ligand-only molecule and hide every other one, to look at it alone, in a fixed number of
 * dispatches (setMoleculeListVisible) however many ligands there are. Ligands inside models are left
 * as they are: they are shown and hidden with their model. (The first click of the double-click
 * toggles it, so this shows it again either way.)
 */
const isolateLigand = (molecule: MoorhenMolecule, store: ReturnType<typeof useStore<RootState>>) => {
    const { moleculeList, moleculeRecords } = store.getState().molecules;
    batch(() => {
        // One redraw request for both
        setMoleculeListVisible(
            moleculeList.filter(other => other !== molecule && moleculeRecords[other.uniqueId]?.isLigandOnly),
            false,
            false
        );
        setMoleculeVisible(molecule, true, false);
        store.dispatch(setRequestDrawScene(true));
    });
};

/** The representations offered for a ligand, any of them together (one representation each). */
const LIGAND_STYLES: { style: RepresentationStyles; label: string }[] = [
    { style: "CBs", label: "Bonds" },
    { style: "MolecularSurface", label: "Surface" },
    { style: "MetaBalls", label: "MetaBalls" },
];

/**
 * Whether the molecule has crystal symmetry to show: a cell and a space group, as small-molecule CIFs
 * (the COD) keep them. Docked poses and many PDB files carry a placeholder cell (1 Å each way), and a
 * structure without a space group has no operators to apply.
 */
const hasCrystalSymmetry = (molecule: MoorhenMolecule): boolean => {
    try {
        const cell = molecule.getUnitCellParams();
        const spaceGroup = molecule.gemmiStructure?.spacegroup_hm?.trim() ?? "";
        return !!cell && [cell.a, cell.b, cell.c].every(length => length > 1.5) && spaceGroup !== "";
    } catch {
        return false;
    }
};

/** The symmetry radius a ligand's crystal starts with, around the view centre (Å) */
const LIGAND_SYMMETRY_RADIUS = 6;

/**
 * A ligand-only molecule's crystal: its symmetry mates (radius around the view centre) and unit cell,
 * the molecule's own symmetry as the molecule card's settings switch it. Nothing for a molecule
 * without crystal symmetry. The copies are drawn in the molecule's styles.
 */
const LigandCrystalSettings = (props: { molecule: MoorhenMolecule }) => {
    const { molecule } = props;
    const dispatch = useDispatch();
    // Once per molecule: reading the cell clones the structure
    const crystal = useMemo(() => hasCrystalSymmetry(molecule), [molecule]);
    const [symmetryOn, setSymmetryOn] = useState<boolean>(molecule.symmetryOn);
    // A small molecule's cell is small: 6 Å around the view centre, unless the molecule's symmetry is
    // on already (its radius then is what is shown)
    const [symmetryRadius, setSymmetryRadius] = useState<number>(molecule.symmetryOn ? molecule.symmetryRadius : LIGAND_SYMMETRY_RADIUS);
    const [showUnitCell, setShowUnitCell] = useState<boolean>(!!molecule.unitCellRepresentation?.visible);
    if (!crystal) return null;

    const toggleSymmetry = () => {
        const on = !symmetryOn;
        setSymmetryOn(on);
        // The radius chosen here, set before the symmetry is drawn (one fetch, not two)
        if (on) molecule.symmetryRadius = symmetryRadius;
        if (molecule.symmetryOn !== on) molecule.toggleSymmetry();
    };
    const applySymmetryRadius = (radius: number) => {
        setSymmetryRadius(radius);
        molecule.setSymmetryRadius(radius);
    };
    const toggleUnitCell = () => {
        const show = !showUnitCell;
        setShowUnitCell(show);
        if (show) {
            molecule.drawUnitCell();
        } else {
            molecule.clearBuffersOfStyle("unitCell");
            dispatch(setRequestDrawScene(true));
        }
    };
    return (
        <>
            <MoorhenToggle type="switch" label="Show symmetry mates" checked={symmetryOn} onChange={toggleSymmetry} />
            {symmetryOn && (
                <MoorhenSlider
                    sliderTitle="Symmetry radius"
                    sliderTitleUnit="Å"
                    value={symmetryRadius}
                    setValue={applySymmetryRadius}
                    showLabels={false}
                    stepButtons={1}
                    minVal={1}
                    maxVal={50}
                    scale="linear"
                    decimalPlaces={0}
                />
            )}
            <MoorhenToggle type="switch" label="Show unit cell" checked={showUnitCell} onChange={toggleUnitCell} />
        </>
    );
};

/** The gear of a molecule of several ligands' group: its crystal settings; nothing without a crystal */
const LigandCrystalButton = (props: { molecule: MoorhenMolecule }) => {
    const crystal = useMemo(() => hasCrystalSymmetry(props.molecule), [props.molecule]);
    if (!crystal) return null;
    return (
        <MoorhenPopoverButton size="accordion" icon="MatSymSettings" tooltip="Crystal: symmetry mates and unit cell" popoverPlacement="left">
            <MoorhenStack gap="0.5rem" style={{ minWidth: "16rem" }}>
                <LigandCrystalSettings molecule={props.molecule} />
            </MoorhenStack>
        </MoorhenPopoverButton>
    );
};

// Shown on the colour button if the molecule has no single default colour to show
const FALLBACK_SWATCH = "#a0a0a0";

/**
 * The carbon colour a ligand is drawn with by default: from the molecule's first default rule that is a single
 * colour or a colour for each chain - of these, the colour of the ligand's chain (the first chain's for a ligand
 * that is the whole molecule, or a chain the rule does not have).
 * @param molecule - The ligand's molecule
 * @param cid - The ligand's residue (/1/A/301(ATP)); none for a ligand that is the whole molecule
 */
const defaultCarbonColour = (molecule: MoorhenMolecule, cid?: string): string => {
    for (const rule of molecule.defaultColourRules ?? []) {
        if (rule.propertyType === "chains") {
            const chain = cid?.split("/")[2];
            const colour = (chain && chainColourInData(rule.multiColourData, chain)) || chainColoursOfData(rule.multiColourData)[0]?.colour;
            if (colour) return colour;
        } else if (!rule.isMultiColourRule && rule.color) {
            return rule.color;
        }
    }
    return FALLBACK_SWATCH;
};

/**
 * The selection of a ligand inside a model, with or without its hydrogens. A "cid" selection is
 * drawn as given (the representation's notH only applies to the other selection types), so the
 * hydrogens are left out in the cid itself: /1/A/301(ATP) -> /1/A/301(ATP)/*[!H]
 */
const ligandSelection = (cid: string, hideHydrogens: boolean) => (hideHydrogens ? `${cid}/*[!H]` : cid);

/**
 * The open part of a ligand's row (mounted only while open): any of bonds, surface and MetaBalls
 * (at least one), and one carbon colour, hydrogens, opacity... for all of them (other elements keep
 * their colours).
 * These are the molecule's custom representations, the same ones the molecule card's chips edit:
 * of the whole molecule for a ligand-only one, of the residue `cid` for a ligand inside a model.
 */
const LigandRepresentations = (props: { molecule: MoorhenMolecule; cid?: string }) => {
    const { molecule, cid } = props;
    const dispatch = useDispatch();
    const store = useStore<RootState>();
    const representations = useSelector((state: RootState) => selectCustomRepresentations(state, molecule.molNo), shallowEqual);
    const isLigandStyle = (representation: MoleculeRepresentation) => LIGAND_STYLES.some(item => item.style === representation.style);
    // Plus the default bonds that some ways of loading a ligand draw (fetchIfDirtyAndDraw: dictionaries,
    // Get Monomer...), which are not custom representations and so not in the store, but are shown
    // (A ligand cid names its residue type, /1/A/301(ATP), so no other residue's cid starts with it)
    const wholeMolecule = [
        ...representations.filter(isLigandStyle),
        // Shown in the interface, not shown right now: a hidden molecule's bonds are still its style,
        // and must be replaced with it (else they come back with the new style when it is shown)
        ...molecule.representations.filter(
            representation =>
                !representation.isCustom && (representation.interfaceOption.visible ?? representation.visible) && isLigandStyle(representation)
        ),
    ];
    // A residue of a ligand-only molecule of several ligands (a co-crystal, say) is first drawn by the
    // molecule's representation, shared with the other residues: shown here as this residue's, and split
    // into one per residue at the first change made here (detachShared)
    const ligandOnly = useSelector((state: RootState) => state.molecules.moleculeRecords[molecule.uniqueId]?.isLigandOnly ?? false);
    const residueCids = useSelector(
        (state: RootState) => (state.molecules.moleculeRecords[molecule.uniqueId]?.ligands ?? []).map(ligand => ligand.cid),
        shallowEqual
    );
    const own = cid ? representations.filter(representation => isLigandStyle(representation) && representation.cid?.startsWith(cid)) : wholeMolecule;
    const shared =
        cid && ligandOnly ? wholeMolecule.filter(representation => !residueCids.some(residue => representation.cid?.startsWith(residue))) : [];
    const ligandRepresentations = [...own, ...shared];
    // The styles drawn: any of bonds, surface and MetaBalls together, one representation each
    const shownStyles = new Set(ligandRepresentations.map(representation => representation.style));
    const hasBonds = shownStyles.has("CBs");
    const [busy, setBusy] = useState<boolean>(false);

    /**
     * Split the shared representations into one per residue, each with the same settings, and give
     * back this residue's: what a change made here applies to, the other residues keeping theirs. Once:
     * changes made before the list is re-read (a slider drag) wait for the same split.
     */
    const detaching = useRef<Promise<MoleculeRepresentation[]> | null>(null);
    useEffect(() => {
        if (shared.length === 0) detaching.current = null;
    });
    const detachShared = async (): Promise<MoleculeRepresentation[]> => {
        const mine: MoleculeRepresentation[] = [];
        for (const representation of shared) {
            const params = representation.backup();
            for (const residue of residueCids) {
                const copy = await MoleculeRepresentation.create({
                    ...structuredClone(params),
                    molecule,
                    ruleType: "cid",
                    cid: ligandSelection(residue, params.notH),
                    uniqueId: undefined,
                    isCustom: true,
                });
                if (!copy) continue;
                dispatch(addCustomRepresentation(copy));
                if (residue === cid) mine.push(copy);
            }
        }
        batch(() => {
            for (const representation of shared) {
                molecule.removeRepresentation(representation.uniqueId);
                if (representation.isCustom) dispatch(removeCustomRepresentation(representation));
            }
        });
        return mine;
    };
    /** The representations a change made here applies to: this residue's own, the shared ones split first */
    const editable = async (): Promise<MoleculeRepresentation[]> => {
        if (shared.length === 0) return own;
        if (!detaching.current) detaching.current = detachShared();
        return [...own, ...(await detaching.current)];
    };

    // Bond width and ball size of the bonds style: chosen here (kept across style changes, so going
    // back to bonds keeps them), else what the bonds already have; null for the molecule's defaults
    const [bondOptions, setBondOptions] = useState<BondOptions | null>(() => {
        const bonds = ligandRepresentations.find(representation => representation.style === "CBs");
        return bonds && !bonds.useDefaultBondOptions ? { ...bonds.bondOptions } : null;
    });
    // Opacity and "denser at edges", for surface and MetaBalls only: bonds stay opaque. Chosen here
    // (kept across style changes), else what the ligand's representation already has
    const seeThrough = ligandRepresentations.filter(representation => representation.style !== "CBs");
    const [opacity, setOpacity] = useState<number>(() => seeThrough[0]?.nonCustomOpacity ?? 1);
    // "Denser at edges" starts ticked, as in the molecule card (denserAtEdgesByDefault), unless the
    // ligand is already see-through: then it is what is on screen
    const [denserAtEdges, setDenserAtEdges] = useState<boolean>(() =>
        seeThrough[0] && seeThrough[0].nonCustomOpacity < 0.99 ? seeThrough[0].viewDependentTransparency : true
    );
    // Both go straight onto the buffers: no rebuild, so the opacity can follow the slider
    const applyOpacity = async (value: number) => {
        setOpacity(value);
        (await editable())
            .filter(representation => representation.style !== "CBs")
            .forEach(representation => {
                representation.setNonCustomOpacity(value);
                // Ticked from the start, so the representation may not have it yet: given with the opacity
                if (representation.viewDependentTransparency !== denserAtEdges) representation.setViewDependentTransparency(denserAtEdges);
            });
    };
    const applyDenserAtEdges = async (enabled: boolean) => {
        setDenserAtEdges(enabled);
        (await editable())
            .filter(representation => representation.style !== "CBs")
            .forEach(representation => representation.setViewDependentTransparency(enabled));
    };

    /** New bond width / ball size; null for the molecule's defaults (followed if they change) */
    const applyBondOptions = async (options: BondOptions | null) => {
        setBondOptions(options);
        for (const representation of await editable()) {
            if (representation.style === "CBs") representation.edit({ representationStyle: "CBs", bondOptions: options });
        }
    };

    // Hydrogens are left out through the representation's atom selection ([!H] in its cid), which
    // Coot applies to bonds and MetaBalls but not to surfaces. Kept across style changes.
    const [hideHydrogens, setHideHydrogens] = useState<boolean>(() =>
        ligandRepresentations.some(representation => representation.cid.includes("[!H]"))
    );
    // Some style that can show them (surfaces are drawn without)
    const hydrogensApply = [...shownStyles].some(style => style !== "MolecularSurface");

    // Whether this ligand has any hydrogen (its own atoms: a model's protein may have some when its
    // ligand does not). Asked again when the molecule changes (hydrogens added, say). Null until known.
    const [hasHydrogens, setHasHydrogens] = useState<boolean | null>(null);
    const { changeId } = useMoleculeChanged({ uid: molecule.uniqueId });
    useEffect(() => {
        let cancelled = false;
        molecule
            .gemmiAtomsForCid(cid ?? "/*/*/*/*")
            .then(atoms => {
                if (!cancelled) setHasHydrogens(atoms.some(atom => atom.element.trim() === "H" || atom.element.trim() === "D"));
            })
            // Not known (a molecule being deleted, say): left as it was
            .catch(() => undefined);
        return () => {
            cancelled = true;
        };
    }, [molecule, cid, changeId]);

    // The carbon colour: the one picked here, else the custom colour a representation already has
    const [pickedColour, setPickedColour] = useState<string | null>(null);
    const currentColour =
        pickedColour ??
        ligandRepresentations
            .map(representation => (representation.useDefaultColourRules ? null : representation.colourRules[0]?.color))
            .find(Boolean) ??
        null;
    const colourOptions = (colour: string | null) =>
        colour
            ? { useDefaultColours: false, colourMode: "custom", colour, applyColourToNonCarbonAtoms: false }
            : { useDefaultColours: true };

    /** Draw the ligand in one more style, with the settings chosen here (colour, hydrogens, opacity...) */
    const addStyle = async (style: RepresentationStyles) => {
        setBusy(true);
        try {
            // This residue's styles become its own first
            await editable();
            const representation = await MoleculeRepresentation.create({
                representationStyle: style,
                molecule,
                ...(cid ? { ruleType: "cid" as const, cid: ligandSelection(cid, hideHydrogens) } : { ruleType: "molecule" as const }),
                isCustom: true,
                // As the molecule is (its eye button): a hidden ligand given a new style stays hidden
                visible: store.getState().molecules.visibleMolecules.includes(molecule.molNo),
                notH: hideHydrogens,
                ...colourOptions(currentColour),
                ...(style === "CBs" && bondOptions ? { bondOptions } : {}),
                ...(style !== "CBs" ? { nonCustomOpacity: opacity, viewDependentTransparency: denserAtEdges } : {}),
            });
            if (representation) dispatch(addCustomRepresentation(representation));
        } finally {
            setBusy(false);
        }
    };

    /** Stop drawing the ligand in a style; not its last one (the eye button hides the ligand) */
    const removeStyle = async (style: RepresentationStyles) => {
        if (shownStyles.size <= 1) return;
        const representations = await editable();
        batch(() => {
            for (const representation of representations.filter(item => item.style === style)) {
                molecule.removeRepresentation(representation.uniqueId);
                if (representation.isCustom) dispatch(removeCustomRepresentation(representation));
            }
        });
    };

    const toggleHydrogens = async () => {
        const hide = !hideHydrogens;
        setHideHydrogens(hide);
        for (const representation of await editable()) {
            representation.edit({
                representationStyle: representation.style,
                notH: hide,
                ...(cid ? { cid: ligandSelection(cid, hide) } : {}),
            });
        }
    };

    const applyColour = async (colour: RGBAColour) => {
        const hex = rgbToHex(colour[0], colour[1], colour[2]);
        setPickedColour(hex);
        for (const representation of await editable()) {
            representation.edit({ representationStyle: representation.style, ...colourOptions(hex) });
        }
    };

    return (
        <MoorhenStack direction="row" gap={2} style={{ alignItems: "center", flexWrap: "wrap" }}>
            {LIGAND_STYLES.map(({ style, label }) => {
                const ticked = shownStyles.has(style);
                const isLast = ticked && shownStyles.size === 1;
                return (
                    <MoorhenToggle
                        key={style}
                        type="checkbox"
                        label={label}
                        checked={ticked}
                        disabled={busy || isLast}
                        disabledTooltip={isLast ? "The ligand's only style: tick another first (the eye button hides the ligand)" : undefined}
                        onChange={() => (ticked ? removeStyle(style) : addStyle(style))}
                    />
                );
            })}
            <MoorhenPopoverButton
                icon="MatSymSettings"
                tooltip={
                    hasBonds && seeThrough.length > 0
                        ? "Opacity (surface, MetaBalls), bond width, ball size and draw quality"
                        : hasBonds
                          ? "Bond width, ball size and draw quality"
                          : "Opacity"
                }
                disabled={busy || shownStyles.size === 0}
                popoverPlacement="left"
            >
                <MoorhenStack gap="0.5rem" style={{ minWidth: "16rem" }}>
                    {seeThrough.length > 0 && (
                        <>
                        <MoorhenSlider
                            sliderTitle={hasBonds ? "Opacity (bonds stay opaque)" : "Opacity"}
                            value={opacity}
                            setValue={applyOpacity}
                            showLabels={false}
                            showButtons={false}
                            minVal={0}
                            maxVal={1}
                            scale="linear"
                            decimalPlaces={2}
                        />
                        {/* As the molecule card has it: the opacity's companion, waiting for it (disabled, not hidden) */}
                        <MoorhenToggle
                            type="switch"
                            label="Denser at edges"
                            tooltip={
                                opacity < 0.99
                                    ? "Thicken the ligand where it is seen edge-on, as looking along a shell would."
                                    : "Lower the opacity to use this: a solid surface has no shell to look along."
                            }
                            disabled={opacity >= 0.99}
                            checked={denserAtEdges && opacity < 0.99}
                            onChange={() => applyDenserAtEdges(!denserAtEdges)}
                        />
                        </>
                    )}
                    {/* A ligand of a model packs with its model; a molecule of several ligands, from its group */}
                    {!cid && <LigandCrystalSettings molecule={molecule} />}
                    {hasBonds && (
                        <LigandBondSettings
                            initial={bondOptions ?? { ...molecule.defaultBondOptions }}
                            defaults={molecule.defaultBondOptions}
                            onChange={applyBondOptions}
                            name={`ligand-bond-quality-${molecule.uniqueId}-${cid ?? ""}`}
                        />
                    )}
                </MoorhenStack>
            </MoorhenPopoverButton>
            <MoorhenStack direction="row" gap={"0.5rem"} style={{ alignItems: "center" }}>
            <MoorhenColourPicker
                colour={hexToRGB(currentColour ?? defaultCarbonColour(molecule, cid))}
                onApply={applyColour}
                tooltip="Carbon colour of this ligand"
                position="left"
            />
            Carbon colour</MoorhenStack>
            <MoorhenToggle
                label="Show Hydrogens"
                checked={!hideHydrogens}
                disabled={busy || !hydrogensApply || hasHydrogens === false}
                disabledTooltip={
                    hasHydrogens === false ? "This ligand has no hydrogens" : !hydrogensApply && "Surfaces are drawn without hydrogens"
                }
                onChange={toggleHydrogens}
            />

        </MoorhenStack>
    );
};

type BondOptions = MoleculeRepresentation["bondOptions"];

/** Wait this long after the last slider move before redrawing the ligand (ms) */
const BOND_SETTINGS_DELAY = 250;

/**
 * Bond width, ball size (atom radius as a multiple of the bond width) and draw quality of a ligand's bonds, the
 * sliders and ranges of the molecule card's bond settings. The ligand is redrawn once a slider has
 * stopped moving, not at every step of a drag. Default goes back to the molecule's own settings
 * (onChange(null)), which the bonds then follow.
 */
const LigandBondSettings = (props: {
    initial: BondOptions;
    defaults: BondOptions;
    onChange: (options: BondOptions | null) => void;
    /** For the quality radio group: unique on the page */
    name: string;
}) => {
    const { initial, defaults, onChange, name } = props;
    const [width, setWidth] = useState<number>(initial.width);
    const [ratio, setRatio] = useState<number>(initial.atomRadiusBondRatio);
    const [smoothness, setSmoothness] = useState<number>(initial.smoothness);
    const applied = useRef({ width: initial.width, ratio: initial.atomRadiusBondRatio, smoothness: initial.smoothness });

    // Sliders wait for the drag to stop; a quality click is one change and goes at once
    useEffect(() => {
        const { current } = applied;
        if (width === current.width && ratio === current.ratio && smoothness === current.smoothness) return;
        const delay = width === current.width && ratio === current.ratio ? 0 : BOND_SETTINGS_DELAY;
        const timer = setTimeout(() => {
            applied.current = { width, ratio, smoothness };
            onChange({ ...initial, width, atomRadiusBondRatio: ratio, smoothness });
        }, delay);
        return () => clearTimeout(timer);
        // Only the chosen values: `initial` and `onChange` are new on every render of the card
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [width, ratio, smoothness]);

    const resetToDefaults = () => {
        // Marked applied first, so the effect does not write them as custom values
        applied.current = { width: defaults.width, ratio: defaults.atomRadiusBondRatio, smoothness: defaults.smoothness };
        setWidth(defaults.width);
        setRatio(defaults.atomRadiusBondRatio);
        setSmoothness(defaults.smoothness);
        onChange(null);
    };
    const isDefault =
        width === defaults.width && ratio === defaults.atomRadiusBondRatio && smoothness === defaults.smoothness;

    return (
        <MoorhenStack gap="0.5rem">
            <MoorhenSlider
                sliderTitle="Bond width"
                value={width}
                setValue={setWidth}
                showLabels={false}
                stepButtons={0.05}
                minVal={0.05}
                maxVal={0.5}
                scale="linear"
                decimalPlaces={2}
            />
            <MoorhenSlider
                sliderTitle="Ball size"
                value={ratio}
                setValue={setRatio}
                showLabels={false}
                stepButtons={0.1}
                minVal={1.0}
                maxVal={3.5}
                scale="linear"
                decimalPlaces={2}
            />
            <BondQualityRadios value={smoothness} onChange={setSmoothness} name={name} />
            <MoorhenButton onClick={resetToDefaults} disabled={isDefault} style={{ alignSelf: "flex-end" }}>
                Default
            </MoorhenButton>
        </MoorhenStack>
    );
};

/**
 * Merge the ligand into another molecule (a model, not another ligand-only molecule). The ligand-only
 * molecule is then deleted: the ligand has moved, and lives on in the model's group of this list.
 */
const LigandMergeInto = (props: { molecule: MoorhenMolecule }) => {
    const { molecule } = props;
    const dispatch = useDispatch();
    const moleculeList = useSelector((state: RootState) => state.molecules.moleculeList);
    const records = useSelector((state: RootState) => state.molecules.moleculeRecords);
    const targets = moleculeList.filter(other => other !== molecule && !records[other.uniqueId]?.isLigandOnly);
    const [targetUid, setTargetUid] = useState<string | undefined>(undefined);
    // The chosen model, else the first: none chosen yet, or the chosen one since deleted (the selector
    // keeps the choice it last made, which would then be no model at all)
    const target = targets.find(other => other.uniqueId === targetUid) ?? targets[0] ?? null;
    const [busy, setBusy] = useState<boolean>(false);

    const merge = async () => {
        if (!target) return;
        setBusy(true);
        try {
            // mergeMolecules reports nothing (it logs what goes wrong): checked on the model itself,
            // as the ligand is deleted next and would be lost with a merge that did not happen
            const atomsBefore = await target.getNumberOfAtoms();
            await target.mergeMolecules([molecule]);
            const atomsAfter = await target.getNumberOfAtoms();
            if (!(atomsAfter > atomsBefore)) throw new Error(`${molecule.name} was not merged into ${target.name}`);
            dispatch(removeMolecule(molecule));
            await molecule.delete();
            dispatch(triggerUpdate(target.molNo));
            dispatch(enqueueSnackbar({ message: `Merged ${molecule.name} into ${target.name}`, variant: "success" }));
            document.body.click();
        } catch (err) {
            console.error(err);
            dispatch(enqueueSnackbar({ message: `Failed to merge ${molecule.name}`, variant: "error" }));
        } finally {
            setBusy(false);
        }
    };

    if (targets.length === 0) return <span>No model to merge into</span>;
    return (
        <MoorhenStack direction="row" gap="0.5rem" align="center">
            <MoorhenMoleculeSelect useUniqueId={true} molecules={targets} selectedMolecule={target?.uniqueId} setSelectedMolecule={setTargetUid} label="Into" />
            <MoorhenButton onClick={merge} disabled={busy || !target}>
                Merge
            </MoorhenButton>
        </MoorhenStack>
    );
};

/**
 * Delete a ligand, once confirmed: a ligand-only molecule as a molecule, a ligand inside a model as
 * that residue of the model (an edit of the model, which its undo can take back; the model goes too
 * if nothing is left of it). The ligand's contact vectors go with it.
 *
 * A molecule leaves the store before it is deleted: delete() frees its gemmi structure, and the
 * store's dev checks read every object it holds on each dispatch.
 */
const LigandDelete = (props: { molecule: MoorhenMolecule; ligand?: MoleculeLigandRecord; name: string }) => {
    const { molecule, ligand, name } = props;
    const dispatch = useDispatch();
    const [busy, setBusy] = useState<boolean>(false);

    const deleteLigand = async () => {
        setBusy(true);
        try {
            if (ligand) {
                dispatch(removeVectorsByTag({ [TAG_SOURCE]: SOURCE_LIGAND_CONTACTS, [TAG_MOLECULE]: molecule.uniqueId, ligand: ligand.cid }));
                // Coot's selection (mmdb), which reads an insertion code differently from the ligand's cid
                const result = await molecule.deleteCid(mmdbLigandCid(ligand));
                // Nothing deleted: said, not passed over (the row would stay with no word of why)
                if (result.first !== 1) throw new Error(`Coot deleted nothing for ${ligand.cid}`);
                if (result.second < 1) {
                    dispatch(removeMolecule(molecule));
                    await molecule.delete();
                } else {
                    dispatch(triggerUpdate(molecule.molNo));
                }
            } else {
                dispatch(removeMolecule(molecule));
                await molecule.delete();
            }
            document.body.click();
        } catch (err) {
            console.error(err);
            dispatch(enqueueSnackbar({ message: `Failed to delete ${name}`, variant: "error" }));
        } finally {
            setBusy(false);
        }
    };

    return (
        <MoorhenStack direction="row" gap="0.5rem" align="center">
            <span>{ligand ? `Delete ${name} from ${molecule.name}?` : `Delete ${name}?`}</span>
            <MoorhenButton variant="danger" onClick={deleteLigand} disabled={busy}>
                Delete
            </MoorhenButton>
        </MoorhenStack>
    );
};

/** The 2D drawing of the molecule's ligands. Asked of Coot when shown (the popover mounts it on opening), then cached. */
const LigandDrawing = (props: { molecule: MoorhenMolecule; resName?: string }) => {
    const { molecule, resName } = props;
    const [svgs, setSvgs] = useState<string[] | null>(null);
    // A ligand-only molecule's metadata, every entry (a docking score, or whatever a host attached),
    // read as the drawing opens. A ligand inside a model has none of its own (its model's is not its).
    const entries = resName ? [] : Object.entries(molecule.metadata ?? {});
    const metadataList =
        entries.length > 0 ? (
            <dl className="moorhen__ligand-list-metadata">
                {entries.map(([key, value]) => (
                    <div key={key}>
                        <dt>{key}</dt>
                        <dd>{value}</dd>
                    </div>
                ))}
            </dl>
        ) : null;

    useEffect(() => {
        let cancelled = false;
        const resNames = resName ? [resName] : [...new Set((molecule.ligands ?? []).map(ligand => ligand.resName))];
        Promise.all(resNames.map(resName => molecule.getLigandSVG(resName, true))).then(result => {
            if (!cancelled) setSvgs(result);
        });
        return () => {
            cancelled = true;
        };
    }, [molecule, resName]);

    // Same box while loading, so the popover opens at its final size and is placed once
    if (svgs === null) {
        return (
            <div className="moorhen__ligand-list-drawing">
                <MoorhenLinearProgress />
            </div>
        );
    }
    if (svgs.length === 0) {
        return (
            <>
                <span>No ligand found in {molecule.name}</span>
                {metadataList}
            </>
        );
    }
    return (
        <>
            <div className="moorhen__ligand-list-drawing">
                {svgs.map((svg, i) => (
                    <div key={i}>{parse(svg)}</div>
                ))}
            </div>
            {metadataList}
        </>
    );
};
