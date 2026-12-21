import { shallowEqual, useDispatch, useSelector, useStore } from "react-redux";
import { matchesTags, SOURCE_XPID, TAG_MOLECULE, TAG_SOURCE } from "../../../utils/tags";
import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import { RootState, removeVectors } from "@/store";
import { useCommandCentre, useMoorhenInstance, usePaths } from "../../../InstanceManager";
import { isDarkBackground } from "../../../WebGLgComponents/webGLUtils";
import { triggerUpdate } from "../../../store/moleculeMapUpdateSlice";
import {
    addGeneralRepresentation,
    addMolecule,
    removeGeneralRepresentation,
} from "../../../store/moleculesSlice";
import { moorhen } from "../../../types/moorhen";
import { convertViewtoPx, getCentreAtom } from "../../../utils/utils";
import { MoorhenLinearProgress } from "../../icons";
import { MoorhenButton, MoorhenPopoverButton, MoorhenToggle } from "../../inputs";
import { MoorhenAccordion, MoorhenInfoCard, MoorhenMenuItem, MoorhenMenuItemPopover, MoorhenStack } from "../../interface-base";
import { DeleteDisplayObject, GenerateAssembly, RenameDisplayObject } from "../../menu-item";
import { MoorhenHeaderInfoCard } from "../MoorhenHeaderInfoCard";
import { ItemName } from "../utils/ItemName";
import { MoorhenModifyColourRulesCard } from "./ModifyColourRulesCard";
import {
    MoorhenMoleculeRepresentationSettingsCard,
    ResidueEnvironmentSettingsPanel,
    SymmetrySettingsPanel,
} from "./MoleculeRepresentationSettingsCard";
import { PictureWizardCard } from "./PictureWizardCard";
import { CustomRepresentationChip } from "./RepresentationChip";
import { AddCustomRepresentationCard } from "./addRepresentation/AddRepresentationCard";
import { MoorhenCarbohydrateList } from "./list/MoorhenCarbohydrateList";
import { MoorhenLigandList } from "./list/MoorhenLigandList";

import { MoorhenXPIDList } from "./list/MoorhenXPIDList";
import { NEFRestraintsSettingsPanel } from "./NEFRestraintsSettingsCard"

import { selectCustomRepresentations, selectGeneralRepresentations, selectIsMoleculeVisible } from "./moleculeCardSelectors";
import { setMoleculeVisible } from "../../../utils/moleculeVisibility";
import "./molecule-card.css";
import { ConformationalChangeCard } from "./ConformationalChangeCard";
import { MinimizeEnergy } from "../../menu-item";
interface MoleculeCardProps {
    dropdownId: number;
    accordionDropdownId: number;
    setAccordionDropdownId: React.Dispatch<React.SetStateAction<number>>;
    sideBarWidth: number;
    showSideBar: boolean;
    busy: boolean;
    key: number;
    index: number;
    molecule: moorhen.Molecule;
    currentDropdownMolNo: number;
    setCurrentDropdownMolNo: React.Dispatch<React.SetStateAction<number>>;
    open?: boolean | null;
    onCollapseToggle?: (key, isOpen) => void;
}

export type clickedResidueType = {
    modelIndex: number;
    molName: string;
    chain: string;
    seqNum: number;
};

export const MoleculeCard = (props: MoleculeCardProps) => {
    const commandCentre = useCommandCentre();
    const urlPrefix = usePaths().urlPrefix;
    // Default colour rules belong to the scene: the colour rules card starts again whenever one is shown
    const shownRevision = useSelector((state: RootState) => state.userScenes.shownRevision);
    const backgroundColor = useSelector((state: moorhen.State) => state.sceneSettings.backgroundColor);
    const drawMissingLoops = useSelector((state: moorhen.State) => state.sceneSettings.drawMissingLoops);
    const userPreferencesMounted = useSelector((state: moorhen.State) => state.generalStates.userPreferencesMounted);
    const height = useSelector((state: moorhen.State) => state.sceneSettings.height);
    // Shared indexes rather than scans of the whole lists: see moleculeCardSelectors
    const isVisible = useSelector((state: RootState) => selectIsMoleculeVisible(state, props.molecule.molNo));
    const generalRepresentations = useSelector(
        (state: RootState) => selectGeneralRepresentations(state, props.molecule.molNo),
        shallowEqual
    );
    const hasGeneralRepresentation = (style: string) => generalRepresentations.some(rep => rep.style === style);
    const drawInteractions = generalRepresentations.some(item => item.style === "environment" && !item.isCustom);
    const generalRepresentationString = JSON.stringify(generalRepresentations.map(item => item.style));

    const dispatch = useDispatch();
    const store = useStore<RootState>();

    const cardHeaderDivRef = useRef<HTMLDivElement | null>(null);
    const addColourRulesAnchorDivRef = useRef<HTMLDivElement | null>(null);
    const busyRedrawing = useRef<boolean>(false);
    const isDirty = useRef<boolean>(false);
    const innerDrawMissingLoopsRef = useRef<boolean>(null);

    const [busyDrawingCustomRepresentation, setBusyDrawingCustomRepresentation] = useState<boolean>(false);
    const [busyLoadingLigands, setBusyLoadingLigands] = useState<boolean>(false);
    const [busyLoadingCarbohydrates, setBusyLoadingCarbohydrates] = useState<boolean>(false);
    const [busyLoadingXPID, setBusyLoadingXPID] = useState<boolean>(false);
    const [showXPIDList, setShownXPIDList] = useState<boolean>(props.molecule.moleculeCardState?.showXpidList ?? false);

    const [showHeaderInfo, setShowHeaderInfo] = useState<boolean>(false);

    const [selectedResidues, setSelectedResidues] = useState<[number, number] | null>(null);
    const [clickedResidue, setClickedResidue] = useState<clickedResidueType | null>(null);

    const [symmetryRadius, setSymmetryRadius] = useState<number>(props.molecule.symmetryRadius);
    const [showClashDetails, setShowClashDetails] = useState(false);
    const molecules = useSelector(
        (state: RootState) => state.molecules.moleculeList
    );
    const [showMinimize, setShowMinimize] = useState(false);
    const initialClashStats = (
        props.molecule as moorhen.Molecule & {
            clashStats?: {
                total: number;
                clashes: number;
                hydrogenBonds: number;
                meanOverlapVolume: number;
            };
        }
    ).clashStats;

    const [clashStats, setClashStats] = useState(initialClashStats);
    const [previousClashCount, setPreviousClashCount] = useState<number | null>(null);
    const customRepresentationList = useSelector(
        (state: RootState) => selectCustomRepresentations(state, props.molecule.molNo),
        shallowEqual
    );

    const displayEnvironment = hasGeneralRepresentation("environment");
    const displayRamaBalls = hasGeneralRepresentation("rama");
    const displayRotaDodec = hasGeneralRepresentation("rotamer");
    const displayRestraints = hasGeneralRepresentation("restraints");
    const displayContactDots = hasGeneralRepresentation("CDs");
    const displayNEFRestraints = hasGeneralRepresentation("NEFRestraints");

    const symmetrySettingsProps = {
        symmetryRadius,
        setSymmetryRadius,
    };

    const redrawMolIfDirty = async (representationIds: string[]) => {
        if (isDirty.current) {
            busyRedrawing.current = true;
            isDirty.current = false;
            for (const id of representationIds) {
                await props.molecule.redrawRepresentation(id);
            }
            busyRedrawing.current = false;
            redrawMolIfDirty(representationIds);
        }
    };

    const NMRMode = (props.molecule.chemShifts?.length ?? 0) > 0;

    useEffect(() => {
        if (!userPreferencesMounted || drawMissingLoops === null) {
            return;
        } else if (innerDrawMissingLoopsRef.current === null) {
            innerDrawMissingLoopsRef.current = drawMissingLoops;
            return;
        } else if (innerDrawMissingLoopsRef.current !== drawMissingLoops) {
            innerDrawMissingLoopsRef.current = drawMissingLoops;
            const representations = props.molecule.representations.filter(
                representation => representation.visible && ["CBs", "CAs", "ligands"].includes(representation.style)
            );
            if (isVisible && representations.length > 0) {
                isDirty.current = true;
                if (!busyRedrawing.current) {
                    redrawMolIfDirty(representations.map(representation => representation.uniqueId));
                }
            }
        }
    }, [drawMissingLoops]);

    useEffect(() => {
        if (backgroundColor === null) {
            return;
        }

        const representations = props.molecule.representations.filter(
            representation => representation.visible && ["CBs", "ligands"].includes(representation.style)
        );

        if (isVisible && representations.length > 0) {
            const newBackgroundIsDark = isDarkBackground(...backgroundColor);
            if (props.molecule.isDarkBackground !== newBackgroundIsDark) {
                props.molecule.isDarkBackground = newBackgroundIsDark;
                isDirty.current = true;
                if (!busyRedrawing.current) {
                    redrawMolIfDirty(representations.map(representation => representation.uniqueId));
                }
            }
        }
    }, [backgroundColor, generalRepresentationString]);

    useEffect(() => {
        if (symmetryRadius === null) {
            return;
        }
        props.molecule.setSymmetryRadius(symmetryRadius);
    }, [symmetryRadius]);

    useEffect(() => {
        props.molecule.representations
            .filter(item => {
                return !item.isCustom && item.style !== "hover";
            })
            .forEach(item => {
                if (item.buffers.length > 0 && item.buffers[0].visible) {
                    dispatch(addGeneralRepresentation(item));
                }
            });
    }, []);

    const handleDownload = async () => {
        await props.molecule.downloadAtoms();
        props.setCurrentDropdownMolNo(-1);
    };

    const handleCopyFragment = () => {
        async function createNewFragmentMolecule() {
            const cid = `//${clickedResidue.chain}/${selectedResidues[0]}-${selectedResidues[1]}/*`;
            const newMolecule = await props.molecule.copyFragmentUsingCid(cid, true);
            dispatch(addMolecule(newMolecule));
        }

        // TODO: Test that residue start and residue end are valid (i.e. not missing from the structure)
        if (clickedResidue && selectedResidues) {
            createNewFragmentMolecule();
        }
    };

    // Whether the instance's history has a change of this molecule to undo, or one undone to redo
    const structureHistory = useMoorhenInstance().structureHistory;
    const subscribeToHistory = useCallback((listener: () => void) => structureHistory.subscribe(listener), [structureHistory]);
    const canUndo = useSyncExternalStore(subscribeToHistory, () => structureHistory.canUndo(props.molecule.uniqueId));
    const canRedo = useSyncExternalStore(subscribeToHistory, () => structureHistory.canRedo(props.molecule.uniqueId));

    // An undo that fails is logged, as from the keyboard and the History menu, and the panels are refreshed either way
    const handleUndo = async () => {
        try {
            await props.molecule.undo();
        } catch (err) {
            console.error(`Could not undo the last change of ${props.molecule.name}`, err);
        }
        dispatch(triggerUpdate(props.molecule.molNo));
    };

    const handleRedo = async () => {
        try {
            await props.molecule.redo();
        } catch (err) {
            console.error(`Could not redo the last change undone of ${props.molecule.name}`, err);
        }
        dispatch(triggerUpdate(props.molecule.molNo));
    };

    const handleCentering = () => {
        props.molecule.centreOn();
    };

    const handleShowInfo = () => {
        setShowHeaderInfo(true);
    };

    const handleVisibility = useCallback(() => {
        setMoleculeVisible(props.molecule, !isVisible);
    }, [isVisible]);

    const [currentName, setCurrentName] = useState<string>(props.molecule.name);
    const handleRename = (name: string) => {
        if (name === "") {
            return;
        }
        setCurrentName(name);
        props.molecule.name = name;
    };

    const showAssemblies = useMemo(() => {
        if (!props.molecule.gemmiStructure) {
            return false;
        }
        try {
            const assemblies = props.molecule.gemmiStructure.assemblies;
            for (let i = 0; i < assemblies.size(); i++) {
                const assembly = assemblies.get(i);
                const generators = assembly.generators;
                const n_gen = generators.size();
                let n_tot_op = 0;
                for (let i_gen = 0; i_gen < n_gen; i_gen++) {
                    const gen = generators.get(i_gen);
                    const operators = gen.operators;
                    const n_op = operators.size();
                    n_tot_op += n_op;
                    gen.delete();
                    operators.delete();
                }
                assembly.delete();
                generators.delete();

                if (n_tot_op !== 60 && n_tot_op !== 1) {
                    assemblies.delete();
                    return true;
                }
            }
            assemblies.delete();
        } catch (e) {
            console.log("Some problem getting assembly info");
        }
    }, []);

    const dropDownMenu: React.JSX.Element = (
        <MoorhenStack>
            <MoorhenMenuItemPopover menuItemText="Header info" popoverStyle={{ maxWidth: "40%", overflowY: "auto" }}>
                <MoorhenHeaderInfoCard molecule={props.molecule} />
            </MoorhenMenuItemPopover>
            <MoorhenMenuItemPopover menuItemText="Rename Molecule">
                <RenameDisplayObject key="rename" setCurrentName={handleRename} item={props.molecule} />
            </MoorhenMenuItemPopover>
            {showAssemblies ? (
                <MoorhenMenuItemPopover menuItemText="Generate Assembly">
                    <GenerateAssembly key="assembly" setPopoverIsShown={() => {}} setCurrentName={handleRename} item={props.molecule} />
                </MoorhenMenuItemPopover>
            ) : null}
            <MoorhenMenuItemPopover menuItemText="Cell and Symmetry">
                <SymmetrySettingsPanel {...symmetrySettingsProps} molecule={props.molecule} />
            </MoorhenMenuItemPopover>
            <MoorhenMenuItemPopover menuItemText="Delete Molecule" style={{ color: "var(--moorhen-danger)" }}>
                <DeleteDisplayObject key="deleteDisplayObjectMenuItem" item={props.molecule} />
            </MoorhenMenuItemPopover>
        </MoorhenStack>
    );

    const extraControls: React.JSX.Element[] = [
        <MoorhenButton
            key="visibility"
            size="accordion"
            onClick={handleVisibility}
            type="icon-only"
            icon={isVisible ? `MatSymVisibility` : `MatSymVisibilityOff`}
            tooltip="Toggle visibility"
        />,
        <MoorhenButton key="undo" size="accordion" onClick={handleUndo} disabled={!canUndo} type="icon-only" icon="MatSymUndo" tooltip="Undo" />,
        <MoorhenButton key="redo" size="accordion" onClick={handleRedo} disabled={!canRedo} type="icon-only" icon="MatSymRedo" tooltip="Redo" />,
        <MoorhenButton
            key="center"
            size="accordion"
            onClick={handleCentering}
            type="icon-only"
            icon="MatSymFilterFocus"
            tooltip="Center on molecule"
        />,
        <MoorhenButton
            key="download"
            type="icon-only"
            icon={`MatSymDownload`}
            onClick={handleDownload}
            size="accordion"
            tooltip="Save molecule"
        />,
        <MoorhenPopoverButton key="more" size="accordion" popoverPlacement="left" tooltip="More">
            {dropDownMenu}
        </MoorhenPopoverButton>,
    ];

    const cardLabel = <ItemName item={props.molecule} />;

    const handleToolsToggle = (value, rep) => {
        if (value === true) {
            props.molecule.show(rep).then(representation => {
                dispatch(addGeneralRepresentation(representation));
            });
        } else {
            const representation = props.molecule.hide(rep);
            dispatch(removeGeneralRepresentation(representation));
        }
    };

    const handleEnvironmentToggle = value => {
        if (!value) {
            props.molecule.environmentRepresentation?.hide();
            dispatch(removeGeneralRepresentation(props.molecule.environmentRepresentation));
            // setBusyDrawingRepresentation(false);
        } else {
            props.molecule.drawEnvironment().then(_ => {
                dispatch(addGeneralRepresentation(props.molecule.environmentRepresentation));
                // setBusyDrawingRepresentation(false);
            });
        }
    };

    const handleToggleXPIDList = value => {
        setShownXPIDList(value);
        props.molecule.moleculeCardState.showXpidList = value;
        if (!value) {
            // Was `uniqueId.includes("__TAG_XPID_" + molecule.uniqueId)`. Matching tags instead
            // means this no longer depends on how an identifier is spelled, and no longer
            // depends on one object's id appearing inside another's.
            const vectorList = store
                .getState()
                .vectors.vectorsList.filter(vector =>
                    matchesTags(vector, { [TAG_SOURCE]: SOURCE_XPID, [TAG_MOLECULE]: props.molecule.uniqueId })
                );
            dispatch(removeVectors(vectorList));
        }
    };
    const vectorsList = useSelector((state: moorhen.State) => state.vectors.vectorsList).filter(v => 
        v.uniqueId.includes("__TAG_NEF"))
    let doShowAllNEF = false 

    const handleNEFRestraintsToggle = value => {
        if (!value) {
            props.molecule.NEFRestraintRepresentation?.hide();
            dispatch(removeGeneralRepresentation(props.molecule.NEFRestraintRepresentation));
            return;
        }

        props.molecule.drawNEFRestraints().then(() => {
            dispatch(addGeneralRepresentation(props.molecule.NEFRestraintRepresentation));
        });
    };

    return (
        <MoorhenAccordion
            title={cardLabel}
            type="card"
            defaultOpen={true}
            extraControls={extraControls}
            open={props.open}
            onChange={isOpen => (props.onCollapseToggle ? props.onCollapseToggle(props.molecule.molNo, isOpen) : () => {})}
        >
            <MoorhenStack direction="vertical">
                <MoorhenStack direction="row" justify="center">
                    <MoorhenPopoverButton
                        type="default"
                        icon="MatSymAdd"
                        popoverPlacement="left"
                        tooltip="Add New representation"
                        style={{ width: "5rem" }}
                    >
                        <AddCustomRepresentationCard
                            setBusy={setBusyDrawingCustomRepresentation}
                            urlPrefix={urlPrefix}
                            molecule={props.molecule}
                        />
                    </MoorhenPopoverButton>
                    <MoorhenPopoverButton
                        type="default"
                        popoverPlacement="left"
                        icon="MatSymColors"
                        closeButton
                        size="medium"
                        tooltip="Edit general color rules"
                        style={{ width: "5rem" }}
                    >
                        <MoorhenModifyColourRulesCard key={shownRevision} molecule={props.molecule} />
                    </MoorhenPopoverButton>
                    <MoorhenPopoverButton
                        type="default"
                        popoverPlacement="left"
                        closeButton
                        icon="MatSymTune"
                        tooltip="Edit default representation"
                        style={{ width: "5rem" }}
                        popoverStyle={{ maxHeight: "100%" }}
                    >
                        <MoorhenMoleculeRepresentationSettingsCard molecule={props.molecule} />
                    </MoorhenPopoverButton>
                    <MoorhenPopoverButton
                        type="default"
                        icon="MatSymAutoAwesome"
                        popoverPlacement="left"
                        tooltip="Picture Wizard - create multiple representations at once"
                        style={{ width: "5rem" }}
                    >
                        <PictureWizardCard
                            setBusy={setBusyDrawingCustomRepresentation}
                            molecule={props.molecule}
                            onApply={() => document.body.click()}
                        />
                    </MoorhenPopoverButton>
                </MoorhenStack>
                {/* <div className="moorhen__molecule_card_representation"> */}
                <MoorhenStack direction="vertical" card>
                    <div className="moorhen__molecule_card_representation-chip-container">
                        <>
                            {customRepresentationList
                                .filter(representation => representation !== undefined)
                                .map(representation => {
                                    return (
                                        <CustomRepresentationChip
                                            key={representation.uniqueId}
                                            addColourRulesAnchorDivRef={addColourRulesAnchorDivRef}
                                            molecule={props.molecule}
                                            representation={representation}
                                        />
                                    );
                                })}
                        </>
                        {busyDrawingCustomRepresentation && <MoorhenLinearProgress style={{ margin: "0.5rem" }} />}
                    </div>
                    {/* <hr style={{ margin: "0.5rem" }}></hr> */}
                </MoorhenStack>
                {/* <div className="moorhen__molecule_card_representation-chip-container" ref={addColourRulesAnchorDivRef}>
                    {allRepresentations.map(key => (
                        <RepresentationCheckbox key={key} style={key} molecule={props.molecule} isVisible={isVisible} />
                    ))}
                </div> */}
            {clashStats && (
                <MoorhenStack card>
                    <button
                        className="btn btn-outline-secondary w-100 d-flex justify-content-between align-items-center"
                        onClick={() => setShowClashDetails(!showClashDetails)}
                    >
                        <span>
                            <strong>Clash summary</strong>
                            {" "}({clashStats.clashes} potential clashes)
                        </span>
                        <span>{showClashDetails ? "▲" : "▼"}</span>
                    </button>
                    {previousClashCount !== null && clashStats && (
                        <div className="small mt-2 text-muted">
                            <strong>Change after minimisation:</strong>{" "}
                            {previousClashCount - clashStats.clashes > 0
                                ? `${previousClashCount - clashStats.clashes} fewer clashes`
                                : previousClashCount - clashStats.clashes < 0
                                    ? `${Math.abs(previousClashCount - clashStats.clashes)} more clashes`
                                    : "No change in clash count"}
                        </div>
                    )}
                    {showClashDetails && (
                        <MoorhenStack>
                            <div className="d-flex justify-content-between">
                                <span>Total overlaps</span>
                                <strong>{clashStats.total}</strong>
                            </div>
                            <div className="d-flex justify-content-between">
                                <span>Potential clashes</span>
                                <strong>{clashStats.clashes}</strong>
                            </div>
                            <div className="d-flex justify-content-between">
                                <span>Hydrogen-bond overlaps</span>
                                <strong>{clashStats.hydrogenBonds}</strong>
                            </div>
                            <div className="d-flex justify-content-between">
                                <span>Mean overlap volume</span>
                                <strong>{clashStats.meanOverlapVolume.toFixed(4)}</strong>
                            </div>
                        </MoorhenStack>
                    )}
                </MoorhenStack>
                
            )}

            {clashStats && (
                <MoorhenStack card>
                    <MoorhenPopoverButton
                        tooltip="Minimise energy"
                        closeButton
                        size="medium"
                        icon="MatSymCalculate"
                        label="Minimize"

                    >
                        <MinimizeEnergy
                            initialMolNo={props.molecule.molNo}
                            onComplete={async () => {
                                const previousCount = clashStats?.clashes ?? 0;

                                const response = await props.molecule.commandCentre.cootCommand(
                                    {
                                        command: "get_atom_overlaps",
                                        commandArgs: [props.molecule.molNo],
                                        returnType: "vector_plain_atom_overlap",
                                    },
                                    false
                                );

                                const overlaps = response.data.result.result;

                                const updatedStats = {
                                    total: overlaps.length,
                                    clashes: overlaps.filter(item => !item.is_h_bond).length,
                                    hydrogenBonds: overlaps.filter(item => item.is_h_bond).length,
                                    meanOverlapVolume: overlaps.length > 0
                                        ? overlaps.reduce((sum, item) => sum + item.overlap_volume, 0) / overlaps.length
                                        : 0,
                                };

                                setPreviousClashCount(previousCount);
                                setClashStats(updatedStats);

                                (props.molecule as typeof props.molecule & {
                                    clashStats: typeof updatedStats;
                                }).clashStats = updatedStats;

                                dispatch(triggerUpdate(props.molecule.molNo));
                            }}
                        />
                    </MoorhenPopoverButton>
                </MoorhenStack>
            )}
                <MoorhenAccordion title="Tools">
                    <MoorhenStack>
                        <MoorhenStack direction="row" align="center">
                            <MoorhenToggle
                                onChange={e => handleEnvironmentToggle(e.target.checked)}
                                checked={displayEnvironment}
                                disabled={isVisible ? false : true}
                                label={
                                    <MoorhenStack direction="row" align="center">
                                        Environment distances&nbsp;
                                        <MoorhenInfoCard
                                            infoText={
                                                <>
                                                    <b>Environment Distances</b>
                                                    <br />
                                                    Display H-bonds an other interactions between the center residue and its environment
                                                </>
                                            }
                                        />
                                    </MoorhenStack>
                                }
                            />

                            <MoorhenPopoverButton tooltip={"Environment settings"} disabled={isVisible ? false : true}>
                                <ResidueEnvironmentSettingsPanel molecule={props.molecule} />
                            </MoorhenPopoverButton>
                        </MoorhenStack>
                        <MoorhenToggle
                            label={`XH-\u03C0 Interaction`}
                            onChange={() => {
                                handleToggleXPIDList(!showXPIDList);
                            }}
                            checked={showXPIDList}
                            disabled={isVisible ? false : true}
                        />

                        <MoorhenToggle
                            onChange={e => handleToolsToggle(e.target.checked, "rama")}
                            checked={displayRamaBalls}
                            disabled={isVisible ? false : true}
                            label={
                                <MoorhenStack direction="row" align="center">
                                    Ramachandran Balls&nbsp;
                                    <MoorhenInfoCard
                                        infoText={
                                            <>
                                                <b>Ramachandran Balls</b>
                                                <br />
                                                Display colored balls indicating the quality of the Ramachadran for each residue
                                            </>
                                        }
                                    />
                                </MoorhenStack>
                            }
                        />
                        <MoorhenToggle
                            onChange={e => handleToolsToggle(e.target.checked, "rotamer")}
                            checked={displayRotaDodec}
                            disabled={isVisible ? false : true}
                            label={
                                <MoorhenStack direction="row" align="center">
                                    Rotamer Dodecahedron&nbsp;
                                    <MoorhenInfoCard
                                        infoText={
                                            <>
                                                <b>Rotamer Dodecahedrons</b>
                                                <br />
                                                Display colored dodecahedrons indicating the quality of the rotamer for each residue
                                            </>
                                        }
                                    />
                                </MoorhenStack>
                            }
                        />
                        <MoorhenToggle
                            onChange={e => handleToolsToggle(e.target.checked, "CDs")}
                            checked={displayContactDots}
                            disabled={isVisible ? false : true}
                            label={
                                <MoorhenStack direction="row" align="center">
                                    Contact Dots&nbsp;
                                    <MoorhenInfoCard
                                        infoText={
                                            <>
                                                <b>Contact Dots</b>
                                                <br />
                                                Show atoms to atoms contacts
                                            </>
                                        }
                                    />
                                </MoorhenStack>
                            }
                        />
                        <MoorhenToggle
                            onChange={e => handleToolsToggle(e.target.checked, "restraints")}
                            checked={displayRestraints}
                            disabled={isVisible ? false : true}
                            label={
                                <MoorhenStack direction="row" align="center">
                                    Restraints&nbsp;
                                    <MoorhenInfoCard
                                        infoText={
                                            <>
                                                <b>Restraints</b>
                                                <br />
                                                Display the self restraints
                                            </>
                                        }
                                    />
                                </MoorhenStack>
                            }
                        />
                    {NMRMode && <MoorhenStack direction="row" align="center">
                        <MoorhenToggle
                            onChange={e => handleNEFRestraintsToggle(e.target.checked)}


                            checked={displayNEFRestraints}

                            disabled={isVisible ? false : true}
                            label={
                                <MoorhenStack direction="row" align="center">
                                    NEF restraints&nbsp;    
                                    <MoorhenInfoCard
                                        infoText={
                                            <>
                                                <b>NEF restraints</b>
                                                <br />
                                                Draws the NMR distance restraints from the loaded NEF file for the residue at
                                                the centre of the view, as lines between restrained atom pairs.
                                                <br />
                                                <span
                                                    style={{
                                                        display: "inline-block",
                                                        width: "0.8em",
                                                        height: "0.8em",
                                                        background: "rgb(179, 51, 179)",
                                                        verticalAlign: "middle",
                                                    }}
                                                />
                                                &nbsp;Magenta: ambiguous restraint (all possible atom pairs are drawn)
                                                <br />
                                                <span
                                                    style={{
                                                        display: "inline-block",
                                                        width: "0.8em",
                                                        height: "0.8em",
                                                        background: "black",
                                                        border: "1px solid grey",
                                                        verticalAlign: "middle",
                                                    }}
                                                />
                                                &nbsp;Black: unambiguous restraint
                                            </>
                                        }
                                    />
                                </MoorhenStack>
                                }
                            />


                        </MoorhenStack>
                        }
                    {molecules.some(molecule => molecule.numberOfModels > 0) && (
                        <MoorhenStack direction="row" align="center">
                        <MoorhenPopoverButton
                        tooltip="Conformational change"
                        icon="MatSymCalculate"
                        size="accordion"
                    >
                        <ConformationalChangeCard molecule={props.molecule} />
                    </MoorhenPopoverButton>

                        <span>Calculate conformational change</span>

                        <MoorhenInfoCard
                            infoText={
                                <>
                                    Calculate the conformational change between two models,
                                    including models from separate molecules. The structures
                                    are superposed before calculating atomic displacement vectors.
                                </>
                            
                            }
                        />
                    </MoorhenStack>
                )}
                    </MoorhenStack>
                </MoorhenAccordion>
                {/* <div className="moorhen__molecule_card_representation-buttons"></div> */}
                {/* </div> */}
                <div>
                    {/* <MoorhenSequencesAccordion
                        setBusy={setBusyLoadingSequences}
                        molecule={props.molecule}
                        clickedResidue={clickedResidue}
                        setClickedResidue={setClickedResidue}
                        setSelectedResidues={setSelectedResidues}
                    /> */}
                    {/* TODO: add the loading spinners */}
                    <MoorhenAccordion title="Ligands">
                        <MoorhenLigandList
                            setBusy={setBusyLoadingLigands}
                            commandCentre={commandCentre}
                            molecule={props.molecule}
                            height={convertViewtoPx(40, height)}
                        />
                    </MoorhenAccordion>
                    {/* TODO: add the loading spinners {busyLoadingCarbohydrates ? <Spinner animation="border" /> : <ExpandMoreOutlined />}*/}
                    {props.molecule.hasGlycans && (
                        <MoorhenCarbohydrateList
                            setBusy={setBusyLoadingCarbohydrates}
                            molecule={props.molecule}
                            height={convertViewtoPx(40, height)}
                        />
                    )}
                    {showXPIDList && (
                        <MoorhenXPIDList setBusy={setBusyLoadingXPID} molecule={props.molecule} height={convertViewtoPx(40, height)} />
                    )}
                </div>
            </MoorhenStack>
        </MoorhenAccordion>
    );
};
