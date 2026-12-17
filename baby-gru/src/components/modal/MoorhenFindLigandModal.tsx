import { useDispatch, useSelector } from "react-redux";
import { useCallback, useEffect, useRef, useState } from "react";
import { useMoorhenInstance } from "@/InstanceManager";
import { FIT_CLUSTER_VOLUME_KEY, FIT_CORRELATION_KEY, type MoorhenMolecule } from "@/utils/MoorhenMolecule";
import { drawLigandBonds } from "@/utils/Representation/defaultRepresentation";
import { giveDictionary } from "@/utils/dictionaries";
import { getMonomerMolecule } from "@/utils/monomers";
import { hideModal } from "../../store/modalsSlice";
import { triggerUpdate } from "../../store/moleculeMapUpdateSlice";
import { addMolecule } from "../../store/moleculesSlice";
import { enqueueSnackbar } from "../../store/snackbarSlice";
import { moorhen } from "../../types/moorhen";
import { modalKeys } from "../../utils/enums";
import { MoorhenSpinner } from "../icons";
import { MoorhenButton, MoorhenNumberInput, MoorhenToggle } from "../inputs";
import { MoorhenMoleculeSelect } from "../inputs";
import { MoorhenMapSelect } from "../inputs/Selector/MoorhenMapSelect";
import { MoorhenStack } from "../interface-base";
import { MoorhenDraggableModalBase } from "../interface-base/ModalBase/DraggableModalBase";
import { ModalComponentProps } from "../interface-base/ModalBase/ModalsContainer";
import { OverlayModal } from "../interface-base/ModalBase/OverlayModal";
import { type MonomerChoice, MonomerPicker } from "../menu-item/GetMonomer";

/**
 * One fitted pose: show or hide it, go to it, merge it into the model it was fitted for, or save
 * it as a new molecule (listed with the ligands, to compare, refine, merge or delete like any
 * ligand). The poses neither merged nor saved are deleted when the search is run again or the
 * modal closed.
 *
 * A pose that is drawn says so: its card is outlined and its eye is open.
 */
const LigandHitCard = (props: {
    ligandMolecule: moorhen.Molecule;
    shown: boolean;
    /** Show or hide this pose, leaving the others as they are. */
    toggleShown: () => void;
    /** Show this pose alone and centre the view on it. */
    focus: () => void;
    /** The model the pose is merged into; null with none chosen. */
    mergeTarget: moorhen.Molecule | null;
    setLigandResults: React.Dispatch<React.SetStateAction<moorhen.Molecule[]>>;
}) => {
    const dispatch = useDispatch();
    const [busy, setBusy] = useState<boolean>(false);
    const { ligandMolecule, shown, mergeTarget } = props;

    // Drawn while it is shown. The view is not moved from here: showing a second pose to compare
    // must not take the first out of sight (focus does the moving).
    useEffect(() => {
        if (!shown) {
            ligandMolecule.hide("CBs");
        } else if (ligandMolecule.representations.length > 0) {
            ligandMolecule.show("CBs");
        } else {
            ligandMolecule.fetchIfDirtyAndDraw("CBs");
        }
    }, [shown, ligandMolecule]);

    /** Out of the results, so that it is not deleted with the poses left over */
    const leaveResults = () => props.setLigandResults(previous => previous.filter(other => other.molNo !== ligandMolecule.molNo));

    const handleSave = async () => {
        const ligand = ligandMolecule as MoorhenMolecule;
        setBusy(true);
        try {
            // The preview's bonds are not a custom representation: drawn again as one, as any loaded
            // molecule's, and shown whether or not this pose was the one being viewed
            for (const representation of [...ligand.representations]) {
                if (!representation.isCustom) ligand.removeRepresentation(representation.uniqueId);
            }
            await drawLigandBonds(ligand);
            dispatch(addMolecule(ligand));
            leaveResults();
            dispatch(enqueueSnackbar({ message: `Saved ${ligand.name} as a new molecule`, variant: "success" }));
        } catch (err) {
            console.error(err);
            dispatch(enqueueSnackbar({ message: `Failed to save ${ligand.name}`, variant: "error" }));
        } finally {
            setBusy(false);
        }
    };

    const handleMerge = async () => {
        if (!mergeTarget) return;
        setBusy(true);
        try {
            // mergeMolecules reports nothing (it logs what goes wrong): checked on the model itself,
            // as the pose is deleted next and would be lost with a merge that did not happen
            const atomsBefore = await mergeTarget.getNumberOfAtoms();
            await mergeTarget.mergeMolecules([ligandMolecule]);
            const atomsAfter = await mergeTarget.getNumberOfAtoms();
            if (!(atomsAfter > atomsBefore)) throw new Error(`${ligandMolecule.name} was not merged into ${mergeTarget.name}`);
            leaveResults();
            await ligandMolecule.delete();
            dispatch(triggerUpdate(mergeTarget.molNo));
            dispatch(enqueueSnackbar({ message: `Merged ${ligandMolecule.name} into ${mergeTarget.name}`, variant: "success" }));
        } catch (err) {
            console.error(err);
            dispatch(enqueueSnackbar({ message: `Failed to merge ${ligandMolecule.name}`, variant: "error" }));
            setBusy(false);
        }
    };

    // Correlation with the map and the volume of the density blob, from fitLigand (none for "fit right here")
    const correlation = ligandMolecule.metadata[FIT_CORRELATION_KEY];
    const volume = ligandMolecule.metadata[FIT_CLUSTER_VOLUME_KEY];

    return (
        <MoorhenStack
            direction="row"
            align="center"
            gap={"0.5rem"}
            style={{
                flex: "none",
                padding: "0.25rem 0.5rem",
                borderRadius: "0.5rem",
                border: `2px solid ${shown ? "var(--moorhen-button-background)" : "var(--moorhen-border)"}`,
                background: shown ? "color-mix(in srgb, var(--moorhen-button-background) 12%, transparent)" : undefined,
            }}
        >
            <MoorhenButton
                onClick={props.toggleShown}
                type="icon-only"
                tooltip={shown ? "Shown: hide it" : "Hidden: show it"}
                ariaLabel={shown ? `Hide ${ligandMolecule.name}` : `Show ${ligandMolecule.name}`}
                aria-pressed={shown}
                icon={shown ? "MatSymVisibility" : "MatSymVisibilityOff"}
            />
            {/* The name on one line, its scores under it: the row stays one button high in a narrow modal */}
            <MoorhenStack gap="0" style={{ flex: 1, minWidth: 0, opacity: shown ? 1 : 0.7 }}>
                <span style={{ fontWeight: shown ? 600 : undefined, whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis" }}>
                    {ligandMolecule.name}
                </span>
                {correlation !== undefined && (
                    <span style={{ fontSize: "0.8rem", opacity: 0.75, whiteSpace: "nowrap" }}>
                        cc {correlation}
                        {volume !== undefined && ` · ${volume}`}
                    </span>
                )}
            </MoorhenStack>
            <MoorhenButton
                onClick={props.focus}
                type="icon-only"
                tooltip="Go to it, and show it alone"
                ariaLabel={`Go to ${ligandMolecule.name} and show it alone`}
                icon="MatSymFilterFocus"
            />
            <MoorhenButton
                onClick={handleMerge}
                disabled={busy || !mergeTarget}
                tooltip={mergeTarget ? `Merge into ${mergeTarget.name}` : "No model to merge into"}
                ariaLabel={`Merge ${ligandMolecule.name} into ${mergeTarget?.name ?? "the model"}`}
                type="icon-only"
                icon="MatSymMerge"
            />
            <MoorhenButton
                onClick={handleSave}
                disabled={busy}
                tooltip="Save as a new molecule"
                ariaLabel={`Save ${ligandMolecule.name} as a new molecule`}
                type="icon-only"
                icon="MatSymSave"
            />
        </MoorhenStack>
    );
};

export const MoorhenFindLigandModal = (props: ModalComponentProps) => {
    const molecules = useSelector((state: moorhen.State) => state.molecules.moleculeList);
    const maps = useSelector((state: moorhen.State) => state.maps);
    const width = useSelector((state: moorhen.State) => state.sceneSettings.width);
    const height = useSelector((state: moorhen.State) => state.sceneSettings.height);

    // The map and the model the search is for. Opened from a blob of density (the right-click wheel:
    // radial-menu/actions/blobActions.tsx), they are that blob's: `modalProps.mapMolNo`, `modalProps.moleculeMolNo`.
    const askedMapMolNo = typeof props.modalProps?.mapMolNo === "number" ? props.modalProps.mapMolNo : null;
    const askedMoleculeMolNo = typeof props.modalProps?.moleculeMolNo === "number" ? props.modalProps.moleculeMolNo : undefined;
    const [mapMolNo, setMapMolNo] = useState<number | null>(askedMapMolNo);
    const [intoMolNo, setIntoMolNo] = useState<number | undefined>(askedMoleculeMolNo);
    // Asked again while open, for another blob: its map and model
    const [asked, setAsked] = useState({ mapMolNo: askedMapMolNo, moleculeMolNo: askedMoleculeMolNo });
    if (asked.mapMolNo !== askedMapMolNo || asked.moleculeMolNo !== askedMoleculeMolNo) {
        setAsked({ mapMolNo: askedMapMolNo, moleculeMolNo: askedMoleculeMolNo });
        if (askedMapMolNo !== null) setMapMolNo(askedMapMolNo);
        if (askedMoleculeMolNo !== undefined) setIntoMolNo(askedMoleculeMolNo);
    }

    const fitAnywhereRef = useRef<boolean>(false);

    /** The poses drawn: the best one after a search, then whatever is asked for */
    const [shownMolNos, setShownMolNos] = useState<number[]>([]);
    const [useConformers, setUseConformers] = useState<boolean>(false);
    const [conformerCount, setConformerCount] = useState<number>(10);

    const [fitAnywhere, setFitAnywhere] = useState<boolean>(false);
    const [busy, setBusy] = useState<boolean>(false);
    const [ligandResults, setLigandResults] = useState<moorhen.Molecule[] | null>(null);
    // The ligand to fit, by code or compound name, looked up as Get Monomer does: an imported
    // dictionary (a ligand already loaded), else the monomer libraries and PDBe
    const [libraryChoice, setLibraryChoice] = useState<MonomerChoice>({ code: "", source: "default" });

    const moorhenInstance = useMoorhenInstance();

    const dispatch = useDispatch();

    const handleClose = () => {
        ligandResults?.forEach(ligandMolecule => ligandMolecule.delete());
        dispatch(hideModal(modalKeys.FIT_LIGAND));
    };

    const findLigand = useCallback(async () => {
        if (mapMolNo === null || intoMolNo === undefined || !libraryChoice.code) {
            console.warn("Missing input, cannot find ligand...");
            return;
        }
        if (useConformers && !conformerCount) {
            console.warn("Unable to parse conformer count into a valid int...");
            return;
        }
        if (ligandResults?.length > 0) {
            ligandResults.forEach(ligandMolecule => ligandMolecule.delete());
        }
        setBusy(true);
        const selectedMolecule = molecules.find(molecule => molecule.molNo === intoMolNo);
        // The ligand made in Coot as Get Monomer does, used as the template, then deleted
        let templateMolNo: number | null = null;
        let templateDictionary: string | undefined;
        if (selectedMolecule) {
            // A dictionary loaded for one molecule only is found too (getMonomerMolecule looks in the
            // session's dictionary list first)
            const monomer = await getMonomerMolecule(moorhenInstance, libraryChoice.code, { source: libraryChoice.source });
            if (!monomer) {
                dispatch(enqueueSnackbar({ message: `No monomer ${libraryChoice.code} found. Missing dictionary?`, variant: "warning" }));
                setBusy(false);
                return;
            }
            templateMolNo = monomer.molNo;
            templateDictionary = monomer.dictionary;
        }
        if (selectedMolecule) {
            const newMolecules = await selectedMolecule.fitLigand(
                mapMolNo,
                templateMolNo,
                !fitAnywhereRef.current,
                false,
                useConformers,
                conformerCount
            );
            if (templateMolNo !== null) {
                await moorhenInstance.workerCommand.close_molecule(templateMolNo, { journal: false });
                // Named after the code (fitLigand names poses after a ligand molecule, which there is not)
                newMolecules.forEach((pose, index) => {
                    pose.name = `${libraryChoice.code} fit. #${index + 1}`;
                });
            }
            // The poses are new molecules in Coot: a template made from a dictionary read for one molecule
            // only (a ligand whose dictionary was fetched when its model was loaded) leaves them none,
            // so they would be drawn from guessed bonds, reported as missing it, and not refinable
            await giveDictionary(moorhenInstance.store, newMolecules, templateDictionary);
            for (const newMolecule of newMolecules) {
                if (newMolecule.gemmiStructure === null) {
                    console.warn(`Failed to fit ligand ${newMolecule.name} into map ${mapMolNo}`);
                    const atoms = await newMolecule.getNumberOfAtoms();
                    if (atoms === 0) {
                        console.warn(`Deleting empty ligand molecule ${newMolecule.name}`);
                        newMolecules.splice(newMolecules.indexOf(newMolecule), 1);
                        await newMolecule.delete();
                    }
                }
            }
            setLigandResults(newMolecules);
            // The best pose (the first: fitLigand lists them best fit first) is shown and gone to at once
            const best = newMolecules[0];
            setShownMolNos(best ? [best.molNo] : []);
            if (best) await best.centreOn("/*/*/*/*", true, true);
        }
        setBusy(false);
    }, [molecules, ligandResults, libraryChoice, useConformers, conformerCount, moorhenInstance, mapMolNo, intoMolNo]);

    const handleMoleculeSelectChange = useCallback(() => {
        if (ligandResults?.length > 0) {
            ligandResults.forEach(ligandMolecule => ligandMolecule.delete());
            setLigandResults([]);
            setShownMolNos([]);
        }
    }, [ligandResults]);

    const mergeTarget = molecules.find(molecule => molecule.molNo === intoMolNo && !molecule.isLigand) ?? null;
    const shownCount = ligandResults?.filter(ligandMolecule => shownMolNos.includes(ligandMolecule.molNo)).length ?? 0;

    const bodyContent = (
        <OverlayModal
            isShown={busy}
            overlay={
                <span>
                    <MoorhenSpinner size={40} colour="white" /> Finding ligand...
                </span>
            }
            style={{ zIndex: 12000 }}
        >
            <MoorhenStack>
                <MoorhenStack inputGrid>
                    <MoorhenMapSelect maps={maps} label="Map" selectedMap={mapMolNo} setSelectedMap={setMapMolNo} />
                    <MoorhenMoleculeSelect
                        label="Molecule"
                        allowAny={false}
                        selectedMolecule={intoMolNo}
                        setSelectedMolecule={setIntoMolNo}
                        filterFunction={molecule => !molecule.isLigand}
                        onChange={handleMoleculeSelectChange}
                    />

                    <MonomerPicker onChange={setLibraryChoice} />
                </MoorhenStack>
                <MoorhenToggle
                    style={{ margin: "0.5rem" }}
                    type="radio"
                    checked={!fitAnywhere}
                    onChange={() => {
                        fitAnywhereRef.current = !fitAnywhere;
                        setFitAnywhere(!fitAnywhere);
                    }}
                    label="Search right here"
                />
                <MoorhenToggle
                    style={{ margin: "0.5rem" }}
                    type="radio"
                    checked={fitAnywhere}
                    onChange={() => {
                        fitAnywhereRef.current = !fitAnywhere;
                        setFitAnywhere(!fitAnywhere);
                    }}
                    label="Search everywhere"
                />
                <MoorhenToggle
                    style={{ margin: "0.5rem" }}
                    type="switch"
                    checked={useConformers}
                    toggle={setUseConformers}
                    label="Flexible ligand"
                />
                <MoorhenNumberInput
                    label="No. of conformers"
                    value={conformerCount}
                    setValue={setConformerCount}
                    disabled={!useConformers}
                    integer
                    buttonSteps={10}
                    showButtons
                />
                <hr></hr>
                <MoorhenStack flex={1} gap="0.4rem" style={{ minHeight: 0 }}>
                    {ligandResults?.length > 0 ? (
                        <>
                            <span>
                                Found {ligandResults.length} possible ligand location{ligandResults.length === 1 ? "" : "s"}, best fit first
                                {" · "}
                                {shownCount === 0 ? "none shown" : `${shownCount} shown`}
                            </span>
                            <MoorhenStack gap="0.4rem" style={{ overflowY: "auto", minHeight: 0 }}>
                                {ligandResults.map(ligandMolecule => (
                                    <LigandHitCard
                                        key={ligandMolecule.molNo}
                                        ligandMolecule={ligandMolecule}
                                        shown={shownMolNos.includes(ligandMolecule.molNo)}
                                        toggleShown={() =>
                                            setShownMolNos(previous =>
                                                previous.includes(ligandMolecule.molNo)
                                                    ? previous.filter(molNo => molNo !== ligandMolecule.molNo)
                                                    : [...previous, ligandMolecule.molNo]
                                            )
                                        }
                                        focus={() => {
                                            setShownMolNos([ligandMolecule.molNo]);
                                            ligandMolecule.centreOn("/*/*/*/*", true, true);
                                        }}
                                        mergeTarget={mergeTarget}
                                        setLigandResults={setLigandResults}
                                    />
                                ))}
                            </MoorhenStack>
                        </>
                    ) : (
                        <span>No results...</span>
                    )}
                </MoorhenStack>
            </MoorhenStack>
        </OverlayModal>
    );

    const footerContent = (
        <>
            <MoorhenStack
                gap={2}
                direction="horizontal"
                style={{ paddingTop: "0.5rem", alignItems: "center", alignContent: "center", justifyContent: "center" }}
            >
                <MoorhenButton variant="primary" onClick={findLigand}>
                    Find
                </MoorhenButton>
                <MoorhenButton variant="danger" onClick={handleClose}>
                    Close
                </MoorhenButton>
            </MoorhenStack>
        </>
    );

    return (
        <MoorhenDraggableModalBase
            modalId={modalKeys.FIT_LIGAND}
            left={width / 6}
            top={height / 6}
            initialWidth={400}
            initialHeight={900}
            headerTitle="Find ligand"
            onClose={handleClose}
            footer={footerContent}
            body={bodyContent}
            allowDocking={true}
            openDocked={"right"}
        />
    );
};
