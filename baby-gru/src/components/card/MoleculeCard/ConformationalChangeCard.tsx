
import { MoorhenMolecule } from "@/utils/MoorhenMolecule";
import {
    convertAtomInfo,
    createConformationalChange,
    getAtomKey,
    applyConformationalChange,
    updatePdbCoordinates,
    type ConformationalChange
} from "@/utils/conformationalChange";
import { useDispatch, useSelector } from "react-redux";
import { MoorhenCidInputForm } from "../../inputs/Cid/MoorhenCidInputForm";
import { MoorhenChainSelect } from "../../inputs/Selector/MoorhenChainSelect";
import { ResidueRangeSelector } from "@/components/inputs/ResidueRange";
import { MoorhenNumberInput, MoorhenButton } from "../../inputs";
import {
    neighbourResidues,
    buildCidSelection,
    withCidModel,
    type RepresentationRuleType
} from "../../../utils/Representation/RepresentationBuilder";
import { addTransformation, removeTransformationById } from "@/store/conformationalChangesSlice";
import { MoorhenAccordion } from "../../interface-base/Accordion/Accordion";
import { addMolecule } from "@/store/moleculesSlice";
import { libcootApi } from "../../../types/libcoot";
import { useEffect, useRef, useState } from "react";
import { MoorhenPopover } from "../../interface-base/Popovers/Popover";
import type { RootState } from "@/store/MoorhenReduxStore";
import { MinimizeEnergy } from "../../menu-item";
interface ConformationalChangeCardProps {
    molecule: MoorhenMolecule
}

type AlignmentSelectionType =
    | "molecule"
    | "backbone"
    | "chain"
    | "residue-range"
    | "cid"
    | "neighbourhood";

type MoleculeWithClashData = MoorhenMolecule & {
    clashStats?: {
        total: number;
        clashes: number;
        hydrogenBonds: number;
        meanOverlapVolume: number;
    };
    clashRecords?: libcootApi.PlainAtomOverlap[];
};

const downloadTransformation = (transformation: ConformationalChange) => {
    const json = JSON.stringify(transformation, null, 2);
    const blob = new Blob([json], { type: "application/json" });
    const url = URL.createObjectURL(blob);

    const link = document.createElement("a");
    link.href = url;
    link.download = `${transformation.name || "conformational-change"}.moorhen-transform.json`;

    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);

    URL.revokeObjectURL(url);
};

export interface SavedConformationalChange {
    transformation: ConformationalChange;
    moleculeUniqueId: string;
}

export interface ConformationalChangesState {
    transformationsList: SavedConformationalChange[];
}

export function ConformationalChangeCard(
    props: ConformationalChangeCardProps
) {
    const [modelNumbers, setModelNumbers] = useState<number[]>([]);
    const [modelA, setModelA] = useState<number | null>(null);
    const [modelB, setModelB] = useState<number | null>(null);


    const [change, setChange] =
        useState<ConformationalChange | null>(null);

    const [error, setError] = useState<string | null>(null);
    const [loading, setLoading] = useState(false);
    const [alignmentSelection, setAlignmentSelection] =
        useState<AlignmentSelectionType>("backbone");

    const [selectedChain, setSelectedChain] = useState<string>(
        props.molecule.sequences[0]?.chain ?? ""
    );

    const [sequenceResidueRange, setSequenceResidueRange] =
        useState<[number, number] | null>(null);

    const [cid, setCid] = useState<string>("/*/*/*/*:*");

    const [neighboursCid, setNeighboursCid] = useState<string>("");
    const [neighboursDistance, setNeighboursDistance] = useState<number>(6.0);
    const dispatch = useDispatch();
    const molecules = useSelector(
        (state: RootState) => state.molecules.moleculeList
    );

    const transformations = useSelector(
        (state: RootState) =>
            state.conformationalChanges.transformationsList.filter(
                item => item.moleculeUniqueId === props.molecule.uniqueId
            )
    );
    const [targetModels, setTargetModels] = useState<Record<string, number>>({});
    const [transformedMolecule, setTransformedMolecule] =
        useState<MoleculeWithClashData | null>(null);



    useEffect(() => {
        let cancelled = false;

        async function getModels() {
            try {
                const atoms = await props.molecule.gemmiAtomsForCid(
                    "/*/*/*/*"
                );

                const models = Array.from(
                    new Set(
                        atoms
                            .map(atom => Number(String(atom.mol_name)))
                            .filter(Number.isFinite)
                    )
                ).sort((a, b) => a - b);

                if (cancelled) return;

                setModelNumbers(models);

                if (models.length >= 2) {
                    setModelA(models[0]);
                    setModelB(models[1]);
                }
            } catch (err) {
                if (!cancelled) {
                    setError(
                        err instanceof Error
                            ? err.message
                            : String(err)
                    );
                }
            }
        }

        getModels();

        return () => {
            cancelled = true;
        };
    }, [props.molecule]);
    useEffect(() => {
        if (modelNumbers.length === 0) return;

        setTargetModels(previous => {
            const updated = { ...previous };

            transformations.forEach(({ transformation }) => {
                if (!(transformation.uniqueId in updated)) {
                    updated[transformation.uniqueId] = modelNumbers[0];
                }
            });

            return updated;
        });
    }, [modelNumbers, transformations]);
    async function getAlignmentAtoms(modelNumber: number) {
        // Neighbourhood selection must be calculated independently
        // for each model.
        if (alignmentSelection === "neighbourhood") {
            if (!neighboursCid.trim()) {
                throw new Error("Please provide a CID for the neighbourhood.");
            }

            if (!Number.isFinite(neighboursDistance) || neighboursDistance <= 0) {
                throw new Error("Neighbourhood distance must be greater than zero.");
            }

            const modelNeighboursCid = withCidModel(
                neighboursCid,
                modelNumber
            );

            const residueSelection = neighbourResidues(
                props.molecule,
                `/${modelNumber}/*/*/*:*`,
                modelNeighboursCid,
                neighboursDistance,
                false
            );

            if (!residueSelection) {
                throw new Error(
                    `No neighbouring residues found in model ${modelNumber}.`
                );
            }

            const modelSelection = residueSelection
                .split("||")
                .map(residue => `/${modelNumber}/${residue}/:*`)
                .join("||");

            const atoms = await props.molecule.gemmiAtomsForCid(
                modelSelection
            );

            return atoms.map(atom =>
                convertAtomInfo(atom, modelNumber)
            );
        }

        // Backbone is selected from the entire molecule, then filtered
        // to backbone atom names.
        const selectionRule =
            alignmentSelection === "backbone"
                ? "molecule"
                : alignmentSelection;

        if (
            alignmentSelection === "chain" &&
            !selectedChain
        ) {
            throw new Error("Please select a chain.");
        }

        if (
            alignmentSelection === "residue-range" &&
            (!selectedChain || !sequenceResidueRange)
        ) {
            throw new Error("Please select a chain and residue range.");
        }

        if (
            alignmentSelection === "cid" &&
            !cid.trim()
        ) {
            throw new Error("Please provide an alignment CID.");
        }

        const selection = buildCidSelection({
            ruleType: selectionRule as RepresentationRuleType,
            representationStyle: "CAs",
            molecule: props.molecule,
            chainName:
                alignmentSelection === "chain" ||
                alignmentSelection === "residue-range"
                    ? selectedChain
                    : null,
            notHOH: false,
            notH: false,
            sideChainOnly: false,
            restrictToNeighbours: false,
            excludeNeighbours: false,
            neighboursCid: "",
            neighboursDistance,
            sequenceResidueRange,
            cid,
        });

        if (!selection) {
            throw new Error("Could not build the alignment selection.");
        }

        const modelSelection = withCidModel(
            selection,
            modelNumber
        );

        let atoms = await props.molecule.gemmiAtomsForCid(
            modelSelection
        );

        if (alignmentSelection === "backbone") {
            const backboneAtomNames = new Set(["N", "CA", "C", "O"]);

            atoms = atoms.filter(atom =>
                backboneAtomNames.has(atom.name.trim().toUpperCase())
            );
        }

        return atoms.map(atom =>
            convertAtomInfo(atom, modelNumber)
        );
    }
    
    async function testAtomOverlaps() {
        try {
            const response = await props.molecule.commandCentre.cootCommand(
                {
                    command: "get_atom_overlaps",
                    commandArgs: [props.molecule.molNo],
                    returnType: "vector_plain_atom_overlap",
                },
                false
            );

            const overlaps = response.data.result.result;

            console.log("Total overlaps:", overlaps.length);
            console.log("Potential clashes:", overlaps.filter(item => !item.is_h_bond).length);
            console.log("Hydrogen-bond overlaps:", overlaps.filter(item => item.is_h_bond).length);
            console.log("First overlap:", overlaps[0]);
        } catch (err) {
            console.error("Atom overlap test failed:", err);
        }
    }

    async function getAtomOverlapStats(molNo: number) {
        const response = await props.molecule.commandCentre.cootCommand(
            {
                command: "get_atom_overlaps",
                commandArgs: [molNo],
                returnType: "vector_plain_atom_overlap",
            },
            false
        );

        const overlaps = response.data.result.result;

        return {
            records: overlaps,
            total: overlaps.length,
            clashes: overlaps.filter(item => !item.is_h_bond).length,
            hydrogenBonds: overlaps.filter(item => item.is_h_bond).length,
            meanOverlapVolume: overlaps.length > 0
                ? overlaps.reduce((sum, item) => sum + item.overlap_volume, 0) / overlaps.length
                : 0,
        };
    }

    async function calculateChange() {
        if (modelA === null || modelB === null || modelA === modelB) {
            return;
        }

        setLoading(true);
        setError(null);
        setChange(null);

        try {
            const [atomInfoA, atomInfoB] = await Promise.all([
                props.molecule.gemmiAtomsForCid(
                    `/${modelA}/*/*/*`
                ),
                props.molecule.gemmiAtomsForCid(
                    `/${modelB}/*/*/*`
                )
            ]);

            const atomsA = atomInfoA.map(atom =>
                convertAtomInfo(atom, modelA)
            );

            const atomsB = atomInfoB.map(atom =>
                convertAtomInfo(atom, modelB)
            );
            
            const [alignmentAtomsA, alignmentAtomsB] = await Promise.all([
                getAlignmentAtoms(modelA),
                getAlignmentAtoms(modelB)
            ]);

            // Only use atoms selected for alignment in BOTH models.
            // This is particularly important for neighbourhood selection,
            // where the neighbouring residues may differ between models.
            const alignmentKeysA = new Set(
                alignmentAtomsA.map(getAtomKey)
            );

            const alignmentAtomKeys = alignmentAtomsB
                .map(getAtomKey)
                .filter(key => alignmentKeysA.has(key));

            if (alignmentAtomKeys.length < 3) {
                throw new Error(
                    "Fewer than three corresponding atoms were found in the alignment selections."
                );
            }

            const alignmentMode =
                alignmentSelection === "backbone"
                    ? "backbone"
                    : alignmentSelection === "molecule"
                        ? "all"
                        : "region";

            const result = createConformationalChange(
                atomsA,
                atomsB,
                props.molecule.name,
                props.molecule.name,
                {
                    alignmentMode,
                    ...(alignmentMode === "region" && {
                        alignmentAtomKeys
                    })
                }
            );
        dispatch(addTransformation({
            transformation: result,
            moleculeUniqueId: props.molecule.uniqueId,
        }));
            setChange(result);

        } catch (err) {
            setError(
                err instanceof Error
                    ? err.message
                    : String(err)
            );
        } finally {
            setLoading(false);
        }
    }

    async function transformModel(transformation: ConformationalChange) {
        const targetModelNumber = targetModels[transformation.uniqueId];

        if (targetModelNumber === undefined) {
            setError("Please select a target model.");
            return;
        }

        setLoading(true);
        setError(null);

        let targetFragment: MoorhenMolecule | null = null;

        try {
            // Extract the selected model into a temporary molecule.
            targetFragment = await props.molecule.copyFragmentUsingCid(
                `/${targetModelNumber}/*/*/*`,
                false
            );

            // Retrieve its PDB coordinates and atom information.
            const [pdbString, atomInfo] = await Promise.all([
                targetFragment.getAtoms("pdb"),
                targetFragment.gemmiAtomsForCid("/*/*/*/*")
            ]);

            const targetAtoms = atomInfo.map(atom =>
                convertAtomInfo(atom, targetModelNumber)
            );

            // Apply the saved conformational displacement.
            const transformedAtoms = applyConformationalChange(
                transformation,
                targetAtoms
            );

            // Update the coordinates in the PDB string.
            const transformedPdb = updatePdbCoordinates(
                pdbString,
                transformedAtoms
            );  

            const originalOverlapStats = await getAtomOverlapStats(targetFragment.molNo);
            console.log("Original overlap stats:", originalOverlapStats);

            // Create a new molecule from the transformed coordinates.
            const newMolecule = new MoorhenMolecule(
                props.molecule.moorhenInstance
            );

            newMolecule.name =
                `${props.molecule.name}-transformed-model-${targetModelNumber}`;

            const response = await props.molecule.commandCentre.cootCommand(
                {
                    returnType: "status",
                    command: "read_coords_string",
                    commandArgs: [transformedPdb, newMolecule.name]
                },
                true
            );

            newMolecule.molNo = response.data.result.result.first;
 
            const transformedOverlapStats = await getAtomOverlapStats(newMolecule.molNo);

            console.log("Transformed overlap stats:", transformedOverlapStats);

            const moleculeWithClashData = newMolecule as MoleculeWithClashData;

            moleculeWithClashData.clashStats = {
                total: transformedOverlapStats.total,
                clashes: transformedOverlapStats.clashes,
                hydrogenBonds: transformedOverlapStats.hydrogenBonds,
                meanOverlapVolume: transformedOverlapStats.meanOverlapVolume,
            };

            moleculeWithClashData.clashRecords = transformedOverlapStats.records;

            await props.molecule.transferMetaData(newMolecule);
            await newMolecule.fetchDefaultColourRules();
            await newMolecule.fetchIfDirtyAndDraw("CBs");

            dispatch(addMolecule(newMolecule));
            setTransformedMolecule(moleculeWithClashData);
        } catch (err) {
            setError(
                err instanceof Error
                    ? err.message
                    : String(err)
            );
        } finally {
            // Close the temporary extracted molecule.
            if (targetFragment) {
                await props.molecule.commandCentre.cootCommand(
                    {
                        returnType: "status",
                        command: "close_molecule",
                        commandArgs: [targetFragment.molNo]
                    },
                    false
                );
            }

            setLoading(false);
        }
    }

    return (
        <div style={{ width: "25rem", maxWidth: "80vw", padding: "8px", boxSizing: "border-box" }}>            <h5>Conformational change</h5>

            <div className="mb-2">
                <label className="form-label">
                    Reference model
                </label>
                <select
                    className="form-select"
                    value={modelA ?? ""}
                    onChange={evt => {
                        setModelA(Number(evt.target.value));
                        setChange(null);
                    }}
                >
                    {modelNumbers.map(model => (
                        <option key={model} value={model}>
                            Model {model}
                        </option>
                    ))}
                </select>
            </div>

            <div className="mb-2">
                <label className="form-label">
                    Comparison model
                </label>
                <select
                    className="form-select"
                    value={modelB ?? ""}
                    onChange={evt => {
                        setModelB(Number(evt.target.value));
                        setChange(null);
                    }}
                >
                    {modelNumbers.map(model => (
                        <option key={model} value={model}>
                            Model {model}
                        </option>
                    ))}
                </select>
            </div>

            <div className="mb-3">
                <label className="form-label">
                    Alignment selection
                </label>

                <select
                    className="form-select"
                    value={alignmentSelection}
                    onChange={evt => {
                        setAlignmentSelection(
                            evt.target.value as AlignmentSelectionType
                        );
                        setChange(null);
                    }}
                >
                    <option value="backbone">Backbone</option>
                    <option value="molecule">Entire molecule</option>
                    <option value="chain">Chain</option>
                    <option value="residue-range">Residue range</option>
                    <option value="cid">CID</option>
                    <option value="neighbourhood">Neighbourhood of</option>
                </select>
            </div>
            {["chain", "residue-range"].includes(alignmentSelection) && (
                <div className="mb-3">
                    <MoorhenChainSelect
                        molecules={molecules}
                        value={selectedChain}
                        setValue={setSelectedChain}
                        selectedCoordMolNo={props.molecule.molNo}
                        allowedTypes={[1, 2, 3, 4, 5]}
                    />
                </div>
            )}

            {alignmentSelection === "residue-range" && (
                <div className="mb-3">
                    <ResidueRangeSelector
                        molecule={props.molecule}
                        selectedChain={selectedChain}
                        sequenceResidueRange={sequenceResidueRange}
                        setSequenceResidueRange={setSequenceResidueRange}
                    />
                </div>
            )}

            {alignmentSelection === "cid" && (
                <div className="mb-3">
                    <MoorhenCidInputForm
                        setValue={setCid}
                        label="Alignment atom selection"
                        defaultValue={cid}
                        allowUseCurrentSelection={true}
                    />
                </div>
            )}

            {alignmentSelection === "neighbourhood" && (
                <>
                    <div className="mb-3">
                        <MoorhenCidInputForm
                            setValue={setNeighboursCid}
                            label="Neighbourhood of"
                            defaultValue={neighboursCid}
                            allowUseCurrentSelection={true}
                        />
                    </div>

                    <div className="mb-3">
                        <MoorhenNumberInput
                            value={neighboursDistance}
                            type="number"
                            label="Neighbourhood distance (Å)"
                            onChange={evt =>
                                setNeighboursDistance(Number(evt.target.value))
                            }
                        />
                    </div>
                </>
            )}
            <button
                className="btn btn-primary w-100"
                disabled={
                    loading ||
                    modelA === null ||
                    modelB === null ||
                    modelA === modelB
                }
                onClick={calculateChange}
            >
                {loading ? "Calculating..." : "Calculate displacement"}
            </button>
{/* <button
    className="btn btn-secondary w-100 mt-2"
    onClick={testAtomOverlaps}
>
    Test atom overlaps
</button> */}
            {error && (
                <div className="text-danger mt-2">
                    {error}
                </div>
            )}

            {change && (
                <div className="mt-3">
                    <div>
                        <strong>Alignment RMSD (selected atoms):</strong>{" "}
                        {change.alignment.rmsd.toFixed(3)} Å
                    </div>

                    {alignmentSelection !== "molecule" && (
                        <div>
                            <strong>Overall RMSD (all matched atoms):</strong>{" "}
                            {change.overallRmsd.toFixed(3)} Å
                        </div>
                    )}

                    <div>
                        <strong>Matched atoms:</strong>{" "}
                        {change.displacements.length}
                    </div>

                    <div>
                        <strong>Alignment atoms:</strong>{" "}
                        {change.alignment.matchedAtomCount}
                    </div>
                </div>
            )}
            {transformedMolecule && transformedMolecule.clashStats && (
            <div className="mt-3">
                <div className="d-flex align-items-center justify-content-between gap-2">
                    <div>
                        <strong>Transformed model clashes:</strong>{" "}
                        {transformedMolecule.clashStats.clashes}
                        <div className="text-muted small">
                            {transformedMolecule.clashStats.hydrogenBonds} hydrogen bonds
                        </div>
                    </div>

                </div>
            </div>
        )}
        {/* {preMinimizeStats && transformedMolecule.clashStats && (
            <div className="mt-2">
                <strong>Change after minimisation:</strong>{" "}
                {preMinimizeStats.clashes -
                    transformedMolecule.clashStats.clashes > 0
                    ? `${preMinimizeStats.clashes -
                        transformedMolecule.clashStats.clashes} fewer clashes`
                    : preMinimizeStats.clashes -
                        transformedMolecule.clashStats.clashes < 0
                        ? `${Math.abs(
                            preMinimizeStats.clashes -
                            transformedMolecule.clashStats.clashes
                        )} more clashes`
                        : "No change in clash count"}
            </div> 
         )} */}
            <div className="mt-3">
                <h6>Saved transformations</h6>

                <div
                    style={{
                        maxHeight: "300px",
                        overflowY: "auto",
                        overflowX: "hidden",
                    }}
                >
            {transformations.length === 0 ? (
                <div className="text-muted">
                    No transformations calculated yet.
                </div>
            ) : (
                transformations.map(({ transformation }) => (
                            <MoorhenAccordion
                                key={transformation.uniqueId}
                                title={
                                    <span>
                                        {transformation.source.structureName}
                                        {" (Model "}
                                        {transformation.source.modelNumber}
                                        {") → "}
                                        {transformation.target.structureName}
                                        {" (Model "}
                                        {transformation.target.modelNumber}
                                        {")"}
                                    </span>
                                }
                                defaultOpen={false}
                                type="card"
                                extraControls={[
                                    <MoorhenButton
                                        key="delete"
                                        size="accordion"
                                        type="icon-only"
                                        icon="MatSymDelete"
                                        tooltip="Delete transformation"
                                        onClick={() =>
                                            dispatch(
                                                removeTransformationById(
                                                    transformation.uniqueId
                                                )
                                            )
                                        }
                                    />,
                                
                                
                                    <MoorhenButton
                                        key="download"
                                        size="accordion"
                                        type="icon-only"
                                        icon="MatSymSave"
                                        tooltip="Save transformation"
                                        onClick={() => downloadTransformation(transformation)}
                                    >
                                        <i className="fa fa-download" />
                                    </MoorhenButton>
                                ]
                                }
                            >
                                <div className="p-2">
                                    <div>
                                        <strong>Alignment:</strong>{" "}
                                        {transformation.alignment.mode}
                                    </div>

                                    <div>
                                        <strong>Alignment RMSD:</strong>{" "}
                                        {transformation.alignment.rmsd.toFixed(3)} Å
                                    </div>

                                    <div>
                                        <strong>Overall RMSD:</strong>{" "}
                                        {transformation.overallRmsd.toFixed(3)} Å
                                    </div>

                                    <div>
                                        <strong>Matched atoms:</strong>{" "}
                                        {transformation.displacements.length}
                                    </div>

                                    <div>
                                        <strong>Alignment atoms:</strong>{" "}
                                        {transformation.alignment.matchedAtomCount}
                                    </div>

                                    <hr />

                                    <label className="form-label">
                                        Apply to model:
                                    </label>

                                    <div className="d-flex gap-2 align-items-center">
                                        <select
                                            className="form-select"
                                            value={
                                                targetModels[transformation.uniqueId] ??
                                                modelNumbers[0] ??
                                                ""
                                            }
                                            onChange={evt =>
                                                setTargetModels(previous => ({
                                                    ...previous,
                                                    [transformation.uniqueId]: Number(
                                                        evt.target.value
                                                    ),
                                                }))
                                            }
                                        >
                                            {modelNumbers.map(modelNumber => (
                                                <option
                                                    key={modelNumber}
                                                    value={modelNumber}
                                                >
                                                    Model {modelNumber}
                                                </option>
                                            ))}
                                        </select>

                                        <button
                                            className="btn btn-primary text-nowrap"
                                            disabled={loading}
                                            onClick={() => transformModel(transformation)}
                                        >
                                            Transform
                                        </button>
                                    </div>
                                </div>
                            </MoorhenAccordion>
                        ))
                    )}
                </div>
            </div>
                    </div>
    );
}
