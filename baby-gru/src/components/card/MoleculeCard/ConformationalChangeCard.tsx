
import { MoorhenMolecule } from "@/utils/MoorhenMolecule";
import {
    convertAtomInfo,
    createConformationalChange,
    analyseConformationalChange,
    getAtomKey,
    matchAtoms,
    applyConformationalChange,
    updatePdbCoordinates,
    updateMmcifCoordinates,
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
import {
    addTransformation,
    removeTransformationById,
    addAnalysisToTransformation,
    removeAnalysisFromTransformation
} from "@/store/conformationalChangesSlice";
import { MoorhenAccordion } from "../../interface-base/Accordion/Accordion";
import { addMolecule } from "@/store/moleculesSlice";
import { libcootApi } from "../../../types/libcoot";
import { useEffect, useState, type Dispatch, type SetStateAction } from "react";
import type { RootState } from "@/store/MoorhenReduxStore";
import type { ChainRamaData, GemmiOmegaData } from "@/utils/torsionAnalysis";
import { WorkerResponse } from "@/InstanceManager/CommandCentre";

interface ConformationalChangeCardProps {
    molecule: MoorhenMolecule
}


type AtomSelectionType =
    | "molecule"
    | "backbone"
    | "chain"
    | "residue-range"
    | "cid"
    | "neighbourhood";

interface ChainSelectionPair {
    chainA: string;
    chainB: string;
}

interface AtomSelectionConfig {
    type: AtomSelectionType;
    chainPairs: ChainSelectionPair[];
    chainA: string;
    chainB: string;
    residueRangeA: [number, number] | null;
    residueRangeB: [number, number] | null;
    cidA: string;
    cidB: string;
    neighboursCidA: string;
    neighboursCidB: string;
    neighboursDistance: number;
    autoMatchB: boolean;
}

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
    link.download = `${transformation.name || "conformational-change"}.moorhen-transform`;

    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);

    URL.revokeObjectURL(url);
};


type SavedAnalysisRow = {
    uniqueId: string;
    analysis: ReturnType<typeof analyseConformationalChange>;
    reference: {
        structureName: string;
        modelNumber: number;
    };
    comparison: {
        structureName: string;
        modelNumber: number;
    };
    alignmentSelection: {
        reference: string;
        comparison: string;
    };
    analysisSelection: {
        reference: string;
        comparison: string;
    };
};

function getUnmatchedAtomCount(
    analysis: ReturnType<typeof analyseConformationalChange>
): number {
    const summary = analysis.correspondenceSummary;

    return (
        Math.max(0, summary.selectedAtomsA - summary.matchedAtoms) +
        Math.max(0, summary.selectedAtomsB - summary.matchedAtoms)
    );
}

function downloadAnalysisTableCsv(
    analyses: SavedAnalysisRow[],
    transformationUniqueId: string
) {
    const rows: string[][] = [
        [
            "Ref model",
            "Comparison model",
            "Alignment selection (ref)",
            "Alignment selection (comp)",
            "Analysis selection (ref)",
            "Analysis selection (comp)",
            "RMSD",
            "Matched atoms",
            "Unmatched atoms"
        ],
        ...analyses.map(savedAnalysis => [
            `${savedAnalysis.reference.structureName} (Model ${savedAnalysis.reference.modelNumber})`,
            `${savedAnalysis.comparison.structureName} (Model ${savedAnalysis.comparison.modelNumber})`,
            savedAnalysis.alignmentSelection.reference,
            savedAnalysis.alignmentSelection.comparison,
            savedAnalysis.analysisSelection.reference,
            savedAnalysis.analysisSelection.comparison,
            `${savedAnalysis.analysis.overallRmsd.toFixed(2)} Å`,
            String(savedAnalysis.analysis.matchedAtomCount),
            String(getUnmatchedAtomCount(savedAnalysis.analysis))
        ])
    ];

    const csv = rows
        .map(row =>
            row.map(value =>
                `"${String(value).replace(/"/g, '""')}"`
            ).join(",")
        )
        .join("\r\n");

    const blob = new Blob(
        ["\uFEFF", csv],
        { type: "text/csv;charset=utf-8;" }
    );

    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");

    link.href = url;
    link.download = `conformational-analysis-${transformationUniqueId}.csv`;
    link.style.display = "none";

    document.body.appendChild(link);
    link.click();
    link.remove();

    window.setTimeout(() => {
        URL.revokeObjectURL(url);
    }, 1000);
}

const analysisCellStyle: React.CSSProperties = {
    padding: "6px",
    border: "1px solid #999",
    verticalAlign: "top",
    overflowWrap: "anywhere"
};

function getChainIds(molecule?: MoorhenMolecule): string[] {
    return Array.from(
        new Set(
            (molecule?.sequences ?? [])
                .map(sequence => sequence.chain)
                .filter((chain): chain is string => Boolean(chain))
        )
    ).sort();
}

function describeSelection(
    config: AtomSelectionConfig,
    side: "A" | "B"
): string {
    const chain = side === "A" ? config.chainA : config.chainB;
    const residueRange = side === "A"
        ? config.residueRangeA
        : config.residueRangeB;
    const cid = side === "A" ? config.cidA : config.cidB;

    switch (config.type) {
        case "molecule":
            return "All atoms in model";

        case "backbone":
            return "Protein backbone";

        case "chain": {
            const chains = config.chainPairs
                .map(pair => side === "A" ? pair.chainA : pair.chainB)
                .filter(Boolean);

            if (side === "B" && config.autoMatchB) {
                return "Automatically matched chains";
            }

            return chains.length > 0
                ? `Chains ${chains.join(", ")}`
                : "No chains selected";
        }

        case "residue-range":
            if (side === "B" && config.autoMatchB) {
                return `Automatically matched equivalent of ${config.chainA}:${config.residueRangeA?.join("–") ?? "selected range"}`;
            }

            if (!residueRange) {
                return `Chain ${chain}: no residue range selected`;
            }

            return `Chain ${chain}, residues ${residueRange[0]}–${residueRange[1]}`;
            
        case "cid":
            if (side === "B" && config.autoMatchB) {
                return "Automatically matched equivalent CID selection";
            }

            return cid || "No CID supplied";

        case "neighbourhood":
            return `Neighbourhood of ${config.neighboursCidA || "unspecified centre"} (${config.neighboursDistance} Å; comparison centre mapped automatically)`;
            
        default:
            return "Unknown selection";
    }
}

export function ConformationalChangeCard(
    props: ConformationalChangeCardProps
) {
    interface ModelSelection {
        moleculeUniqueId: string;
        modelNumber: number;
    }

    interface AvailableModel {
        moleculeUniqueId: string;
        moleculeName: string;
        modelNumber: number;
    }

    const [modelA, setModelA] = useState<ModelSelection | null>(null);
    const [modelB, setModelB] = useState<ModelSelection | null>(null);
    const [alignmentConfig, setAlignmentConfig] = useState<AtomSelectionConfig>({
        type: "backbone", chainPairs: [], chainA: "", chainB: "",
        residueRangeA: null, residueRangeB: null,
        cidA: "/*/*/*/*:*", cidB: "/*/*/*/*:*",
        neighboursCidA: "", neighboursCidB: "", neighboursDistance: 6,
        autoMatchB: false
    });
    const [analysisConfig, setAnalysisConfig] = useState<AtomSelectionConfig>({
        type: "molecule", chainPairs: [], chainA: "", chainB: "",
        residueRangeA: null, residueRangeB: null,
        cidA: "/*/*/*/*:*", cidB: "/*/*/*/*:*",
        neighboursCidA: "", neighboursCidB: "", neighboursDistance: 6,
        autoMatchB: true
    });
    const [availableModels, setAvailableModels] = useState<AvailableModel[]>([]);
    const [change, setChange] =
        useState<ConformationalChange | null>(null);
    const getModelSelection = (model: AvailableModel): ModelSelection => ({
        moleculeUniqueId: model.moleculeUniqueId,
        modelNumber: model.modelNumber,
    });


    const [createAlignedAfterCalculation, setCreateAlignedAfterCalculation] =
        useState(false);

    const [error, setError] = useState<string | null>(null);
    const [loading, setLoading] = useState(false);
    const dispatch = useDispatch();
    const molecules = useSelector(
        (state: RootState) => state.molecules.moleculeList
    );
    const moleculeA = molecules.find(
        molecule => molecule.uniqueId === modelA?.moleculeUniqueId
    );

    const moleculeB = molecules.find(
        molecule => molecule.uniqueId === modelB?.moleculeUniqueId
    );
    const transformations = useSelector(
        (state: RootState) =>
            state.conformationalChanges.transformationsList
    );

    useEffect(() => {
        const firstChainA = getChainIds(moleculeA)[0] ?? "";
        const firstChainB = getChainIds(moleculeB)[0] ?? "";

        setAlignmentConfig(previous => ({
            ...previous,
            chainA: firstChainA,
            chainPairs: [{ chainA: firstChainA, chainB: firstChainB }],
            residueRangeA: null
        }));

        setAnalysisConfig(previous => ({
            ...previous,
            chainA: firstChainA,
            chainPairs: [{ chainA: firstChainA, chainB: firstChainB }],
            residueRangeA: null
        }));
    }, [moleculeA?.uniqueId, modelA?.modelNumber, moleculeB?.uniqueId]);

    useEffect(() => {
        const firstChainA = getChainIds(moleculeA)[0] ?? "";
        const firstChainB = getChainIds(moleculeB)[0] ?? "";

        setAlignmentConfig(previous => ({
            ...previous,
            chainB: firstChainB,
            chainPairs: [{ chainA: firstChainA, chainB: firstChainB }],
            residueRangeB: null
        }));

        setAnalysisConfig(previous => ({
            ...previous,
            chainB: firstChainB,
            chainPairs: [{ chainA: firstChainA, chainB: firstChainB }],
            residueRangeB: null
        }));
    }, [moleculeB?.uniqueId, modelB?.modelNumber, moleculeA?.uniqueId]);

    const [targetModels, setTargetModels] = useState<
        Record<string, ModelSelection>
    >({});
    const [transformedMolecule, setTransformedMolecule] =
        useState<MoleculeWithClashData | null>(null);




    useEffect(() => {
        let cancelled = false;

        async function getAvailableModels() {
            try {
                const results = await Promise.all(
                    molecules.map(async molecule => {
                        const atoms = await molecule.gemmiAtomsForCid(
                            "/*/*/*/*"
                        );

                        const modelNumbers = Array.from(
                            new Set(
                                atoms
                                    .map(atom => Number(String(atom.mol_name)))
                                    .filter(Number.isFinite)
                            )
                        ).sort((a, b) => a - b);

                        return modelNumbers.map(modelNumber => ({
                            moleculeUniqueId: molecule.uniqueId,
                            moleculeName: molecule.name,
                            modelNumber
                        }));
                    })
                );

                if (cancelled) return;

                const allModels = results.flat();

                setAvailableModels(allModels);

                const currentMoleculeModels = allModels.filter(
                    model => model.moleculeUniqueId === props.molecule.uniqueId
                );

                const defaults = currentMoleculeModels.length >= 2
                    ? currentMoleculeModels
                    : allModels;

                setModelA(previous => {
                    if (previous && allModels.some(model =>
                        model.moleculeUniqueId === previous.moleculeUniqueId &&
                        model.modelNumber === previous.modelNumber
                    )) {
                        return previous;
                    }

                    return defaults[0] ? getModelSelection(defaults[0]) : null;
                });

                setModelB(previous => {
                    if (previous && allModels.some(model =>
                        model.moleculeUniqueId === previous.moleculeUniqueId &&
                        model.modelNumber === previous.modelNumber
                    )) {
                        return previous;
                    }

                    const secondModel = defaults.find(model =>
                        !(
                            model.moleculeUniqueId === defaults[0]?.moleculeUniqueId &&
                            model.modelNumber === defaults[0]?.modelNumber
                        )
                    );

                    return secondModel ? getModelSelection(secondModel) : null;
                });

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

        getAvailableModels();

        return () => {
            cancelled = true;
        };
    }, [molecules, props.molecule.uniqueId]);

    async function getSelectionAtoms(
        molecule: MoorhenMolecule,
        modelNumber: number,
        config: AtomSelectionConfig,
        side: "A" | "B",
        neighbourhoodCidOverride?: string
    ) {
        const chain = side === "A" ? config.chainA : config.chainB;
        const residueRange = side === "A" ? config.residueRangeA : config.residueRangeB;
        const cid = side === "A" ? config.cidA : config.cidB;
        const neighboursCid = neighbourhoodCidOverride ?? config.neighboursCidA;

        if (config.type === "molecule" || config.type === "backbone") {
            const atoms = await molecule.gemmiAtomsForCid(`/${modelNumber}/*/*/*`);
            const converted = atoms.map(atom => convertAtomInfo(atom, modelNumber));
            return config.type === "backbone"
                ? converted.filter(atom => ["N", "CA", "C", "O"].includes(atom.atomName.trim().toUpperCase()))
                : converted;
        }

        if (config.type === "neighbourhood") {
            if (!neighboursCid.trim()) throw new Error("Please provide a neighbourhood centre in the reference model.");
            const centreAtoms = await molecule.gemmiAtomsForCid(withCidModel(neighboursCid, modelNumber));
            if (!centreAtoms.length) {
                throw new Error(`The neighbourhood centre does not identify an atom or residue in the selected ${side === "A" ? "reference" : "comparison"} model.`);
            }
            if (!Number.isFinite(config.neighboursDistance) || config.neighboursDistance <= 0) {
                throw new Error("Neighbourhood distance must be greater than zero.");
            }
            const residueSelection = neighbourResidues(
                molecule,
                `/${modelNumber}/*/*/*:*`,
                withCidModel(neighboursCid, modelNumber),
                config.neighboursDistance,
                false
            );
            if (!residueSelection) throw new Error(`No neighbouring residues found in model ${modelNumber}.`);
            const selection = residueSelection.split("||")
                .map(residue => `/${modelNumber}/${residue}/:*`).join("||");
            return (await molecule.gemmiAtomsForCid(selection))
                .map(atom => convertAtomInfo(atom, modelNumber));
        }

        if (config.type === "chain" && config.chainPairs.length > 0) {
            const selectedChains = config.chainPairs.map(pair =>
                side === "A" ? pair.chainA : pair.chainB
            );

            if (selectedChains.some(chainId => !chainId)) {
                throw new Error(
                    side === "A"
                        ? "Please select a reference chain for every analysis pair."
                        : "Please select a comparison chain for every explicitly paired chain."
                );
            }

            const allAtoms = await molecule.gemmiAtomsForCid(
                `/${modelNumber}/*/*/*`
            );

            const selectedChainIds = new Set(selectedChains);

            return allAtoms
                .filter(atom => selectedChainIds.has(String(atom.chain_id)))
                .map(atom => convertAtomInfo(atom, modelNumber));
        }

        if ((config.type === "chain" || config.type === "residue-range") && !chain) {
            throw new Error(`Please select a chain for model ${modelNumber}.`);
        }
        if (config.type === "residue-range" && !residueRange) {
            throw new Error(`Please select a residue range for model ${modelNumber}.`);
        }
        if (config.type === "cid" && !cid.trim()) {
            throw new Error(`Please provide a CID for model ${modelNumber}.`);
        }

        const selection = buildCidSelection({
            ruleType: config.type as RepresentationRuleType,
            representationStyle: "CAs",
            molecule,
            chainName: config.type === "chain" || config.type === "residue-range" ? chain : null,
            notHOH: false,
            notH: false,
            sideChainOnly: false,
            restrictToNeighbours: false,
            excludeNeighbours: false,
            neighboursCid: "",
            neighboursDistance: config.neighboursDistance,
            sequenceResidueRange: residueRange,
            cid
        });
        if (!selection) throw new Error(`Could not build the selection for model ${modelNumber}.`);
        const selected = await molecule.gemmiAtomsForCid(withCidModel(selection, modelNumber));
        return selected.map(atom => convertAtomInfo(atom, modelNumber));
    }

    async function getAtomOverlapStats(
        molNo: number,
        molecule: MoorhenMolecule
    ) {
        const response = await molecule.commandCentre.cootCommand(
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
        if (!modelA || !modelB || !moleculeA || !moleculeB) return;

        if (
            modelA.moleculeUniqueId === modelB.moleculeUniqueId &&
            modelA.modelNumber === modelB.modelNumber
        ) return;

        setLoading(true);
        setError(null);
        setChange(null);

        try {
            const [atomInfoA, atomInfoB] = await Promise.all([
                moleculeA.gemmiAtomsForCid(`/${modelA.modelNumber}/*/*/*`),
                moleculeB.gemmiAtomsForCid(`/${modelB.modelNumber}/*/*/*`)
            ]);

            const atomsA = atomInfoA.map(atom =>
                convertAtomInfo(atom, modelA.modelNumber)
            );

            const atomsB = atomInfoB.map(atom =>
                convertAtomInfo(atom, modelB.modelNumber)
            );
            const omegaDataA: GemmiOmegaData[] = JSON.parse(
                window.gemmiModule.calculate_omega_for_model(
                    moleculeA.gemmiStructure,
                    modelA.modelNumber
                )
            );

            const omegaDataB: GemmiOmegaData[] = JSON.parse(
                window.gemmiModule.calculate_omega_for_model(
                    moleculeB.gemmiStructure,
                    modelB.modelNumber
                )
            );
            const getRamaData = async (
                molecule: typeof moleculeA,
                atoms: typeof atomsA
            ): Promise<ChainRamaData[]> => {
                const chainIds = [...new Set(atoms.map(atom => atom.chainId))];

                return Promise.all(chainIds.map(async chainId => {
                    const inputData = {
                        message: "coot_command",
                        command: "ramachandran_validation",
                        returnType: "ramachandran_data",
                        commandArgs: [molecule.molNo],
                        chainID: chainId,
                    };

                    const response = await molecule.commandCentre.cootCommand(
                        inputData,
                        false
                    ) as WorkerResponse<libcootApi.RamaDataJS[]>;

                    return {
                        modelNumber: atoms[0]?.modelNumber ?? 1,
                        chainId,
                        data: response.data.result.result,
                    };
                }));
            };

            const [ramaDataA, ramaDataB] = await Promise.all([
                getRamaData(moleculeA, atomsA),
                getRamaData(moleculeB, atomsB),
            ]);
            const alignmentAtomsA = await getSelectionAtoms(
                moleculeA, modelA.modelNumber, alignmentConfig, "A"
            );

            let mappedAlignmentNeighbourCidB: string | undefined;

            if (alignmentConfig.type === "neighbourhood") {
                if (!alignmentConfig.neighboursCidA.trim()) {
                    throw new Error(
                        "Please pick one neighbourhood-centre residue in the reference model."
                    );
                }

                const centreInfo = await moleculeA.gemmiAtomsForCid(
                    withCidModel(alignmentConfig.neighboursCidA, modelA.modelNumber)
                );

                if (!centreInfo.length) {
                    throw new Error(
                        "The selected neighbourhood centre is not part of the reference model. Pick a residue from the reference molecule."
                    );
                }

                const centre = convertAtomInfo(
                    centreInfo[0],
                    modelA.modelNumber
                );

                const mappedCentre = matchAtoms(atomsA, atomsB)
                    .residueCorrespondences.find(pair =>
                        pair.referenceResidue.chainId === centre.chainId &&
                        pair.referenceResidue.residueId === centre.residueId &&
                        pair.referenceResidue.residueName === centre.residueName
                    );

                if (!mappedCentre) {
                    throw new Error(
                        "Could not find the selected neighbourhood-centre residue in the comparison model by sequence correspondence."
                    );
                }

                mappedAlignmentNeighbourCidB =
                    `/${modelB.modelNumber}/${mappedCentre.comparisonResidue.chainId}/${mappedCentre.comparisonResidue.residueId}/:*`;
            }

            const alignmentAtomsB = await getSelectionAtoms(
                moleculeB,
                modelB.modelNumber,
                alignmentConfig,
                "B",
                mappedAlignmentNeighbourCidB
            );

            if (!alignmentAtomsA.length || !alignmentAtomsB.length) {
                throw new Error("The alignment selection is empty in one or both models.");
            }

            const chainIds = (items: typeof atomsA) =>
                new Set(items.map(atom => atom.chainId));

            const alignmentChainsA = chainIds(alignmentAtomsA);
            const alignmentChainsB = chainIds(alignmentAtomsB);

            if (alignmentConfig.type === "chain") {
                const selectedA = alignmentConfig.chainPairs.map(pair => pair.chainA);
                const selectedB = alignmentConfig.chainPairs.map(pair => pair.chainB);

                if (
                    selectedA.length === 0 ||
                    selectedA.some(chainId => !chainId) ||
                    selectedB.some(chainId => !chainId)
                ) {
                    throw new Error(
                        "Select a reference and comparison chain for every alignment pair."
                    );
                }

                if (
                    new Set(selectedA).size !== selectedA.length ||
                    new Set(selectedB).size !== selectedB.length
                ) {
                    throw new Error(
                        "Each chain can only appear once in the alignment pairs. Remove duplicate chain selections."
                    );
                }
            }

            const manualAlignmentPair = alignmentConfig.type === "chain"
                ? alignmentConfig.chainPairs
                : alignmentConfig.type === "residue-range"
                    ? [{
                        chainA: alignmentConfig.chainA,
                        chainB: alignmentConfig.chainB
                    }]
                    : undefined;

            const alignmentCorrespondenceAtomsA = atomsA.filter(atom =>
                alignmentConfig.type === "molecule" ||
                alignmentConfig.type === "backbone" ||
                alignmentChainsA.has(atom.chainId)
            );

            const alignmentCorrespondenceAtomsB = atomsB.filter(atom =>
                alignmentConfig.type === "molecule" ||
                alignmentConfig.type === "backbone" ||
                alignmentChainsB.has(atom.chainId)
            );

            const alignmentMode = alignmentConfig.type === "backbone"
                ? "backbone"
                : alignmentConfig.type === "molecule"
                    ? "all"
                    : "region";

            const result = createConformationalChange(
                atomsA,
                atomsB,
                moleculeA.name,
                moleculeB.name,
                {
                    alignmentMode,
                    referenceAtoms: atomsA,
                    comparisonAtoms: atomsB,
                    ramaDataA,
                    ramaDataB,
                    omegaDataA,
                    omegaDataB,
                    alignmentCorrespondenceAtomsA,
                    alignmentCorrespondenceAtomsB,
                    alignmentChainPairs: manualAlignmentPair,
                    ...(alignmentMode === "region" ? {
                        alignmentAtomKeys: alignmentAtomsA.map(getAtomKey),
                        alignmentAtomKeysB: alignmentAtomsB.map(getAtomKey)
                    } : {})
                }
            );

            dispatch(addTransformation({
                transformation: result,
                moleculeUniqueId: moleculeA.uniqueId
            }));

            setChange(result);

            if (createAlignedAfterCalculation) {
                await createAlignedMolecule(result);
            }
        } catch (err) {
            setError(err instanceof Error ? err.message : String(err));
        } finally {
            setLoading(false);
        }
    }

    async function analyseChange() {
        if (!change || !modelA || !modelB || !moleculeA || !moleculeB) {
            setError("Calculate a transformation before running the analysis.");
            return;
        }

        setLoading(true);
        setError(null);

        try {
            const [atomInfoA, atomInfoB] = await Promise.all([
                moleculeA.gemmiAtomsForCid(`/${modelA.modelNumber}/*/*/*`),
                moleculeB.gemmiAtomsForCid(`/${modelB.modelNumber}/*/*/*`)
            ]);

            const atomsA = atomInfoA.map(atom =>
                convertAtomInfo(atom, modelA.modelNumber)
            );

            const atomsB = atomInfoB.map(atom =>
                convertAtomInfo(atom, modelB.modelNumber)
            );

            const mapNeighbourhoodCentreToB = async (
                config: AtomSelectionConfig
            ): Promise<string> => {
                if (!config.neighboursCidA.trim()) {
                    throw new Error(
                        "Please pick one neighbourhood-centre residue in the reference model."
                    );
                }

                const centreInfo = await moleculeA.gemmiAtomsForCid(
                    withCidModel(config.neighboursCidA, modelA.modelNumber)
                );

                if (!centreInfo.length) {
                    throw new Error(
                        "The selected neighbourhood centre is not part of the reference model. Pick a residue from the reference molecule."
                    );
                }

                const centre = convertAtomInfo(
                    centreInfo[0],
                    modelA.modelNumber
                );

                const mappedCentre = matchAtoms(atomsA, atomsB)
                    .residueCorrespondences.find(pair =>
                        pair.referenceResidue.chainId === centre.chainId &&
                        pair.referenceResidue.residueId === centre.residueId &&
                        pair.referenceResidue.residueName === centre.residueName
                    );

                if (!mappedCentre) {
                    throw new Error(
                        "Could not find the selected neighbourhood-centre residue in the comparison model by sequence correspondence."
                    );
                }

                return `/${modelB.modelNumber}/${mappedCentre.comparisonResidue.chainId}/${mappedCentre.comparisonResidue.residueId}/:*`;
            };

            const analysisAtomsA = await getSelectionAtoms(
                moleculeA,
                modelA.modelNumber,
                analysisConfig,
                "A"
            );

            const autoMatchAnalysisB =
                analysisConfig.autoMatchB ||
                analysisConfig.type === "neighbourhood";

            let mappedAnalysisNeighbourCidB: string | undefined;

            if (analysisConfig.type === "neighbourhood") {
                mappedAnalysisNeighbourCidB =
                    await mapNeighbourhoodCentreToB(analysisConfig);
            }

            const chainIds = (items: typeof atomsA) =>
                new Set(items.map(atom => atom.chainId));

            const analysisChainsA = chainIds(analysisAtomsA);

            if (analysisConfig.type === "chain") {
                const selectedA = analysisConfig.chainPairs.map(pair => pair.chainA);
                const selectedB = analysisConfig.chainPairs.map(pair => pair.chainB);

                if (
                    selectedA.length === 0 ||
                    selectedA.some(chainId => !chainId)
                ) {
                    throw new Error(
                        "Select at least one reference chain for the analysis."
                    );
                }

                if (new Set(selectedA).size !== selectedA.length) {
                    throw new Error(
                        "Each reference chain can only appear once in the analysis pairs."
                    );
                }

                if (!analysisConfig.autoMatchB) {
                    if (selectedB.some(chainId => !chainId)) {
                        throw new Error(
                            "Select a comparison chain for every analysis pair."
                        );
                    }

                    if (new Set(selectedB).size !== selectedB.length) {
                        throw new Error(
                            "Each comparison chain can only appear once in the analysis pairs."
                        );
                    }
                }
            }

            const manualAnalysisPair = !autoMatchAnalysisB
                ? analysisConfig.type === "chain"
                    ? analysisConfig.chainPairs
                    : analysisConfig.type === "residue-range"
                        ? [{
                            chainA: analysisConfig.chainA,
                            chainB: analysisConfig.chainB
                        }]
                        : undefined
                : undefined;

            const analysisCorrespondenceAtomsA = atomsA.filter(atom =>
                analysisConfig.type === "molecule" ||
                analysisConfig.type === "backbone" ||
                analysisChainsA.has(atom.chainId)
            );

            let analysisCorrespondenceAtomsB: typeof atomsB;

            if (autoMatchAnalysisB) {
                analysisCorrespondenceAtomsB = atomsB;
            } else if (
                analysisConfig.type === "molecule" ||
                analysisConfig.type === "backbone"
            ) {
                analysisCorrespondenceAtomsB = atomsB;
            } else {
                const analysisAtomsBSelection = await getSelectionAtoms(
                    moleculeB,
                    modelB.modelNumber,
                    analysisConfig,
                    "B"
                );

                const analysisChainsB = chainIds(analysisAtomsBSelection);

                analysisCorrespondenceAtomsB = atomsB.filter(atom =>
                    analysisChainsB.has(atom.chainId)
                );
            }

            const analysisCorrespondence = matchAtoms(
                analysisCorrespondenceAtomsA,
                analysisCorrespondenceAtomsB,
                manualAnalysisPair
            );

            const selectedReferenceKeys = new Set(
                analysisAtomsA.map(getAtomKey)
            );

            const analysisAtomsB = autoMatchAnalysisB
                ? analysisCorrespondence.matchedAtoms
                    .filter(pair =>
                        selectedReferenceKeys.has(getAtomKey(pair.atomA))
                    )
                    .map(pair => pair.atomB)
                    : await getSelectionAtoms(
                        moleculeB,
                        modelB.modelNumber,
                        analysisConfig,
                        "B",
                        mappedAnalysisNeighbourCidB
                    );

            if (!analysisAtomsA.length) {
                throw new Error(
                    "The analysis selection in the reference model is empty."
                );
            }

            if (!analysisAtomsB.length) {
                throw new Error(
                    "The analysis selection in the comparison model is empty."
                );
            }
            const analysisSelections = analysisConfig.type === "chain"
                ? analysisConfig.chainPairs.map(pair => {
                    const matchedPairs = analysisCorrespondence.matchedAtoms.filter(
                        matched =>
                            matched.atomA.chainId === pair.chainA &&
                            (
                                autoMatchAnalysisB ||
                                matched.atomB.chainId === pair.chainB
                            )
                    );

                    const comparisonChains = [
                        ...new Set(matchedPairs.map(matched => matched.atomB.chainId))
                    ];

                    return {
                        label: `Chain ${pair.chainA} → ${comparisonChains.join(", ") || pair.chainB}`,
                        atomKeysA: matchedPairs.map(
                            matched => getAtomKey(matched.atomA)
                        ),
                        atomKeysB: matchedPairs.map(
                            matched => getAtomKey(matched.atomB)
                        )
                    };
                }).filter(selection => selection.atomKeysA.length > 0)
                : [];
            const result = analyseConformationalChange(
                change,
                atomsA,
                atomsB,
                {
                    analysisCorrespondenceAtomsA,
                    analysisCorrespondenceAtomsB,
                    analysisChainPairs: manualAnalysisPair,
                    analysisAtomKeys: analysisAtomsA.map(getAtomKey),
                    analysisAtomKeysB: analysisAtomsB.map(getAtomKey),
                    analysisSelections
                }
            );

        dispatch(addAnalysisToTransformation({
            transformationUniqueId: change.uniqueId,
            analysis: {
                uniqueId: crypto.randomUUID(),
                analysis: result,

                reference: {
                    structureName: moleculeA.name,
                    modelNumber: modelA.modelNumber
                },

                comparison: {
                    structureName: moleculeB.name,
                    modelNumber: modelB.modelNumber
                },

                alignmentSelection: {
                    reference: describeSelection(alignmentConfig, "A"),
                    comparison: describeSelection(alignmentConfig, "B")
                },

                analysisSelection: {
                    reference: describeSelection(analysisConfig, "A"),
                    comparison: describeSelection(analysisConfig, "B")
                }
            }
        }));
        } catch (err) {
            setError(err instanceof Error ? err.message : String(err));
        } finally {
            setLoading(false);
        }
    }

    async function createAlignedMolecule(
        transformation: ConformationalChange
    ) {
        if (!moleculeB || !modelB) {
            setError("Calculate a conformational change first.");
            return;
        }
        

        setLoading(true);
        setError(null);

        let sourceFragment: MoorhenMolecule | null = null;
        let newMolecule: MoorhenMolecule | null = null;

        try {
            console.log("[Superimpose] 1. Extracting comparison model", {
                molecule: moleculeB.name,
                modelNumber: modelB.modelNumber
            });

            sourceFragment = await moleculeB.copyFragmentUsingCid(
                `/${modelB.modelNumber}/*/*/*`,
                false
            );

            console.log("[Superimpose] 2. Extracted fragment", {
                molNo: sourceFragment.molNo
            });

    const requiresMmcif = transformation.alignedAtoms.some(
        atom => atom.chainId.length > 1
    );

    const format = requiresMmcif ? "mmcif" : "pdb";

    console.log("[Superimpose] 3. Exporting comparison model", {
        format,
        transformedAtomCount: transformation.alignedAtoms.length,
        transformedChains: [
            ...new Set(transformation.alignedAtoms.map(atom => atom.chainId))
        ]
    });

    const structureString = await sourceFragment.getAtoms(format);

    const alignedStructure = format === "mmcif"
        ? updateMmcifCoordinates(structureString, transformation.alignedAtoms)
        : updatePdbCoordinates(structureString, transformation.alignedAtoms);

    console.log("[Superimpose] 4. Updated structure coordinates", {
        format,
        length: alignedStructure.length
    });
        newMolecule = new MoorhenMolecule(
            moleculeB.moorhenInstance
        );

        newMolecule.name =
            `aligned-${moleculeB.name}-model-${modelB.modelNumber}`;

        console.log("[Superimpose] 5. Calling read_coords_string");

        const response = await moleculeB.commandCentre.cootCommand(
            {
                returnType: "status",
                command: "read_coords_string",
                commandArgs: [alignedStructure, newMolecule.name]            },
            true
        );

        console.log("[Superimpose] 6. read_coords_string response", response);

        const newMolNo = response?.data?.result?.result?.first;

        if (typeof newMolNo !== "number" || newMolNo < 0) {
            throw new Error(
                `Coot did not return a valid molecule number. Response: ${JSON.stringify(response)}`
            );
        }

        newMolecule.molNo = newMolNo;
        newMolecule.coordsFormat = format;

        console.log("[Superimpose] 7. New Coot molecule created", {
            molNo: newMolecule.molNo
        });

        await moleculeB.transferMetaData(newMolecule);
        console.log("[Superimpose] 8. Metadata transferred");

        await newMolecule.fetchDefaultColourRules();
        console.log("[Superimpose] 9. Colour rules fetched");

        await newMolecule.fetchIfDirtyAndDraw("CRs");
        console.log("[Superimpose] 10. Molecule drawn");

        dispatch(addMolecule(newMolecule));

        console.log("[Superimpose] 11. Molecule added to Redux", {
            name: newMolecule.name,
            molNo: newMolecule.molNo
        });

    } catch (err) {
        console.error("[Superimpose] Failed:", err);

        setError(
            err instanceof Error
                ? err.message
                : String(err)
        );
    } finally {
        if (sourceFragment) {
            try {
                await moleculeB.commandCentre.cootCommand(
                    {
                        returnType: "status",
                        command: "close_molecule",
                        commandArgs: [sourceFragment.molNo]
                    },
                    false
                );
                console.log("[Superimpose] Temporary fragment closed");
            } catch (cleanupError) {
                console.error(
                    "[Superimpose] Failed to close temporary fragment:",
                    cleanupError
                );
            }
        }

        setLoading(false);
    }
}


    async function transformModel(
        transformation: ConformationalChange
    ) {
        const targetSelection = targetModels[transformation.uniqueId];

        if (!targetSelection) {
            setError("Please select a target model.");
            return;
        }

        const sourceMolecule = molecules.find(
            molecule => molecule.uniqueId === targetSelection.moleculeUniqueId
        );

        if (!sourceMolecule) {
            setError("Could not find the selected target molecule.");
            return;
        }

        const targetModelNumber = targetSelection.modelNumber;

        setLoading(true);
        setError(null);

        let targetFragment: MoorhenMolecule | null = null;

        try {
            // Extract the selected model into a temporary molecule.
            targetFragment = await sourceMolecule.copyFragmentUsingCid(
                `/${targetModelNumber}/*/*/*`,
                false
            );



            const atomInfo = await targetFragment.gemmiAtomsForCid("/*/*/*/*");

            const targetAtoms = atomInfo.map(atom =>
                convertAtomInfo(atom, targetModelNumber)
            );

            const requiresMmcif = targetAtoms.some(
                atom => atom.chainId.length > 1
            );

            const format: "pdb" | "mmcif" = requiresMmcif ? "mmcif" : "pdb";

            const structureString = await targetFragment.getAtoms(format);

            // Apply the saved conformational displacement.
            const transformedAtoms = applyConformationalChange(
                transformation,
                targetAtoms
            );

            // Update the coordinates in the PDB string.
            const transformedStructure = format === "mmcif"
                ? updateMmcifCoordinates(structureString, transformedAtoms)
                : updatePdbCoordinates(structureString, transformedAtoms);

            const originalOverlapStats = await getAtomOverlapStats(
                targetFragment.molNo,
                sourceMolecule
            );
            console.log("Original overlap stats:", originalOverlapStats);

            // Create a new molecule from the transformed coordinates.
            const newMolecule = new MoorhenMolecule(
                sourceMolecule.moorhenInstance
            );

            newMolecule.name =
                `${sourceMolecule.name}-transformed-model-${targetModelNumber}`;

            const response = await sourceMolecule.commandCentre.cootCommand(
                {
                    returnType: "status",
                    command: "read_coords_string",
                    commandArgs: [transformedStructure, newMolecule.name]
                },
                true
            );

            newMolecule.molNo = response.data.result.result.first;
            newMolecule.coordsFormat = format;
            const transformedOverlapStats = await getAtomOverlapStats(
                newMolecule.molNo,
                sourceMolecule
            );
            console.log("Transformed overlap stats:", transformedOverlapStats);
            console.log("Transformed molecule diagnostics:", {
                molNo: newMolecule.molNo,
                atomCount: transformedAtoms.length,
                overlapCount: transformedOverlapStats.total,
                clashes: transformedOverlapStats.clashes,
                hydrogenBonds: transformedOverlapStats.hydrogenBonds,
                sampleOverlaps: transformedOverlapStats.records.slice(0, 5),
            });
            const moleculeWithClashData = newMolecule as MoleculeWithClashData;

            moleculeWithClashData.clashStats = {
                total: transformedOverlapStats.total,
                clashes: transformedOverlapStats.clashes,
                hydrogenBonds: transformedOverlapStats.hydrogenBonds,
                meanOverlapVolume: transformedOverlapStats.meanOverlapVolume,
            };

            moleculeWithClashData.clashRecords = transformedOverlapStats.records;

            await sourceMolecule.transferMetaData(newMolecule);
            await newMolecule.fetchDefaultColourRules();
            await newMolecule.fetchIfDirtyAndDraw("CRs");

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
                await sourceMolecule.commandCentre.cootCommand(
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
    function renderSelectionSection(
        heading: string,
        config: AtomSelectionConfig,
        setConfig: Dispatch<SetStateAction<AtomSelectionConfig>>,
        description: string
    ) {
        const prefix = heading.startsWith("1") ? "Alignment" : "Analysis";
        const update = (patch: Partial<AtomSelectionConfig>) => {
            setConfig(previous => ({ ...previous, ...patch }));

            if (prefix === "Alignment") {
                setChange(null);
            }
        };
        return (
            <div className="border rounded p-2 mb-3">
                <h6>{heading}</h6>
                <small className="text-muted d-block mb-2">{description}</small>
                {prefix === "Analysis" && <label className="form-check mb-2">
                    <input className="form-check-input" type="checkbox"
                        checked={config.autoMatchB}
                        onChange={evt => update({ autoMatchB: evt.target.checked })} />
                    <span className="form-check-label">Automatically match the reference selection in comparison model B</span>
                </label>}
                <label className="form-label">Selection method</label>
                <select className="form-select mb-2" value={config.type}
                    onChange={evt => update({ type: evt.target.value as AtomSelectionType })}>
                    <option value="molecule">All protein atoms in model</option>
                    <option value="backbone">Protein backbone</option>
                    <option value="chain">One or more chains</option>
                    <option value="residue-range">Residue range within a chain</option>
                    <option value="cid">Custom atom selection (CID)</option>
                    <option value="neighbourhood">Neighbourhood of selection</option>
                </select>
                {config.type === "chain" && <div className="mb-2">
                    <label className="form-label">
                        {prefix} chain pairs
                    </label>

                    <small className="text-muted d-block mb-2">
                        {prefix === "Alignment"
                            ? "Each row pairs one reference chain with its corresponding comparison chain. All pairs contribute to a single rigid-body alignment."
                            : config.autoMatchB
                                ? "Select one or more reference chains. Their corresponding chains in model B will be identified automatically by sequence correspondence."
                                : "Each row pairs one reference chain with its corresponding comparison chain. All pairs contribute to the analysis."}
                    </small>

                    {config.chainPairs.map((pair, index) => (
                        <div
                            className="border rounded p-2 mb-2"
                            key={`${prefix.toLowerCase()}-chain-pair-${index}`}
                        >
                            <div className="d-flex align-items-center justify-content-between mb-1">
                                <strong className="small">
                                    Chain pair {index + 1}
                                </strong>

                                <button
                                    type="button"
                                    className="btn btn-sm btn-outline-danger"
                                    disabled={config.chainPairs.length === 1}
                                    onClick={() => update({
                                        chainPairs: config.chainPairs.filter(
                                            (_, pairIndex) => pairIndex !== index
                                        )
                                    })}
                                    aria-label={`Remove chain pair ${index + 1}`}
                                >
                                    Remove
                                </button>
                            </div>

                            <div className="row g-2">
                                <div className={prefix === "Analysis" && config.autoMatchB ? "col-12" : "col-6"}>
                                    <label className="form-label small">
                                        Reference (A)
                                    </label>

                                    {moleculeA && (
                                        <MoorhenChainSelect
                                            molecules={molecules}
                                            value={pair.chainA}
                                            setValue={value => update({
                                                chainPairs: config.chainPairs.map(
                                                    (item, pairIndex) =>
                                                        pairIndex === index
                                                            ? { ...item, chainA: value }
                                                            : item
                                                ),
                                                ...(index === 0 ? { chainA: value } : {})
                                            })}
                                            selectedCoordMolNo={moleculeA.molNo}
                                            allowedTypes={[1, 2, 3, 4, 5]}
                                        />
                                    )}
                                </div>

                                {!(prefix === "Analysis" && config.autoMatchB) && (
                                    <div className="col-6">
                                        <label className="form-label small">
                                            Comparison (B)
                                        </label>

                                        {moleculeB && (
                                            <MoorhenChainSelect
                                                molecules={molecules}
                                                value={pair.chainB}
                                                setValue={value => update({
                                                    chainPairs: config.chainPairs.map(
                                                        (item, pairIndex) =>
                                                            pairIndex === index
                                                                ? { ...item, chainB: value }
                                                                : item
                                                    ),
                                                    ...(index === 0 ? { chainB: value } : {})
                                                })}
                                                selectedCoordMolNo={moleculeB.molNo}
                                                allowedTypes={[1, 2, 3, 4, 5]}
                                            />
                                        )}
                                    </div>
                                )}

                                {prefix === "Analysis" && config.autoMatchB && (
                                    <div className="col-12">
                                        <small className="text-muted">
                                            Comparison chain will be matched automatically.
                                        </small>
                                    </div>
                                )}
                            </div>
                        </div>
                    ))}

                    <button
                        type="button"
                        className="btn btn-outline-primary btn-sm"
                        disabled={
                            !moleculeA ||
                            !moleculeB ||
                            getChainIds(moleculeA).every(chainId =>
                                config.chainPairs.some(pair => pair.chainA === chainId)
                            ) ||
                            (
                                !(prefix === "Analysis" && config.autoMatchB) &&
                                getChainIds(moleculeB).every(chainId =>
                                    config.chainPairs.some(pair => pair.chainB === chainId)
                                )
                            )
                        }
                        onClick={() => {
                            const usedA = new Set(
                                config.chainPairs.map(pair => pair.chainA)
                            );
                            const usedB = new Set(
                                config.chainPairs.map(pair => pair.chainB)
                            );

                            const nextA = getChainIds(moleculeA).find(
                                chainId => !usedA.has(chainId)
                            ) ?? "";

                            const nextB =
                                prefix === "Analysis" && config.autoMatchB
                                    ? ""
                                    : getChainIds(moleculeB).find(
                                        chainId => !usedB.has(chainId)
                                    ) ?? "";

                            update({
                                chainPairs: [
                                    ...config.chainPairs,
                                    { chainA: nextA, chainB: nextB }
                                ]
                            });
                        }}
                    >
                        Add chain pair
                    </button>
                </div>}
                {config.type === "residue-range" && <>
                    {moleculeA && <div className="mb-2">
                        <label className="form-label">{prefix} chain — reference (A)</label>
                        <MoorhenChainSelect molecules={molecules} value={config.chainA}
                            setValue={value => update({ chainA: value, residueRangeA: null })}
                            selectedCoordMolNo={moleculeA.molNo} allowedTypes={[1, 2, 3, 4, 5]} />
                    </div>}
                    {moleculeB && (prefix === "Alignment" || !config.autoMatchB) && <div className="mb-2">
                        <label className="form-label">{prefix} chain — comparison (B)</label>
                        <MoorhenChainSelect molecules={molecules} value={config.chainB}
                            setValue={value => update({ chainB: value, residueRangeB: null })}
                            selectedCoordMolNo={moleculeB.molNo} allowedTypes={[1, 2, 3, 4, 5]} />
                    </div>}
                </>}
                {config.type === "residue-range" && <>
                    {moleculeA && <div className="mb-2">
                        <label className="form-label">{prefix} residue range — reference (A)</label>
                <ResidueRangeSelector
                    molecule={moleculeA}
                    selectedChain={config.chainA}
                    sequenceResidueRange={config.residueRangeA}
                    setSequenceResidueRange={value =>
                        update({
                            residueRangeA: typeof value === "function"
                                ? value(config.residueRangeA ?? [0, 0])
                                : value
                        })
                    }
                />
                        
                    </div>}
                    {moleculeB && (prefix === "Alignment" || !config.autoMatchB) && <div className="mb-2">
                        <label className="form-label">{prefix} residue range — comparison (B)</label>
                    <ResidueRangeSelector
                        molecule={moleculeB}
                        selectedChain={config.chainB}
                        sequenceResidueRange={config.residueRangeB}
                        setSequenceResidueRange={value =>
                            update({
                                residueRangeB: typeof value === "function"
                                    ? value(config.residueRangeB ?? [0, 0])
                                    : value
                            })
                        }
                    />
                    </div>}
                </>}
                {config.type === "cid" && <>
                    <div className="mb-2"><MoorhenCidInputForm
                        setValue={value => update({ cidA: value })}
                        label={`${prefix} atom selection — reference (A)`}
                        defaultValue={config.cidA} allowUseCurrentSelection={true} /></div>
                    {(prefix === "Alignment" || !config.autoMatchB) && <div className="mb-2"><MoorhenCidInputForm
                        setValue={value => update({ cidB: value })}
                        label={`${prefix} atom selection — comparison (B)`}
                        defaultValue={config.cidB} allowUseCurrentSelection={true} /></div>}
                </>}
                {config.type === "neighbourhood" && <>
                    <div className="mb-2"><MoorhenCidInputForm
                        setValue={value => update({ neighboursCidA: value })}
                        label="Neighbourhood centre — pick one residue in the reference model"
                        defaultValue={config.neighboursCidA} allowUseCurrentSelection={true} /></div>
                    <small className="text-muted d-block mb-2">The corresponding residue in model B is found automatically by sequence correspondence.</small>
                    <MoorhenNumberInput value={config.neighboursDistance} type="number"
                        label="Neighbourhood distance (Å)"
                        onChange={evt => update({ neighboursDistance: Number(evt.target.value) })} />
                </>}
            </div>
        );
    }

    return (
        <div style={{ width: "30rem", maxWidth: "90vw", maxHeight: "80vh", overflowY: "auto", overflowX: "hidden", padding: "8px", boxSizing: "border-box" }}>
            <h5>Conformational change</h5>

            <div className="mb-2">
                <label className="form-label">
                    Reference model
                </label>
                <select
                    className="form-select"
                    value={
                        modelA
                            ? `${modelA.moleculeUniqueId}:${modelA.modelNumber}`
                            : ""
                    }
                    onChange={evt => {
                        const selected = availableModels.find(model =>
                            `${model.moleculeUniqueId}:${model.modelNumber}` === evt.target.value
                        );

                        setModelA(selected ? getModelSelection(selected) : null);
                    }}
                >
                    {availableModels.map(model => (
                        <option
                            key={`${model.moleculeUniqueId}:${model.modelNumber}`}
                            value={`${model.moleculeUniqueId}:${model.modelNumber}`}
                        >
                            {model.moleculeName} — Model {model.modelNumber}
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
                    value={
                        modelB
                            ? `${modelB.moleculeUniqueId}:${modelB.modelNumber}`
                            : ""
                    }
                    onChange={evt => {
                        const selected = availableModels.find(model =>
                            `${model.moleculeUniqueId}:${model.modelNumber}` === evt.target.value
                        );

                        setModelB(selected ? getModelSelection(selected) : null);
                    }}
                >
                    {availableModels.map(model => (
                        <option
                            key={`${model.moleculeUniqueId}:${model.modelNumber}`}
                            value={`${model.moleculeUniqueId}:${model.modelNumber}`}
                        >
                            {model.moleculeName} — Model {model.modelNumber}
                        </option>
                    ))}
                </select>
            </div>
{renderSelectionSection(
    "1. Alignment",
    alignmentConfig,
    setAlignmentConfig,
    "Choose the atoms used to superimpose the comparison model onto the reference model."
)}

<label className="form-check mb-3">
    <input
        className="form-check-input"
        type="checkbox"
        checked={createAlignedAfterCalculation}
        onChange={evt => setCreateAlignedAfterCalculation(evt.target.checked)}
    />
    <span className="form-check-label">
        Create aligned comparison molecule after calculating
    </span>
</label>

<button
    className="btn btn-primary w-100 mb-3"
    disabled={
        loading ||
        !modelA ||
        !modelB ||
        (
            modelA.moleculeUniqueId === modelB.moleculeUniqueId &&
            modelA.modelNumber === modelB.modelNumber
        )
    }
    onClick={calculateChange}
>
    {loading ? "Calculating..." : "Calculate transformation"}
</button>

{change && (
    <div className="border rounded p-2 mb-3">
        <h6>Transformation</h6>

        <div>
            <strong>Alignment RMSD:</strong>{" "}
            {change.alignment.rmsd.toFixed(3)} Å
        </div>

        <div>
            <strong>Alignment atoms matched:</strong>{" "}
            {change.alignment.matchedAtomCount}
        </div>

        <div>
            <strong>Matched atoms available for transformation:</strong>
            {change.displacements.length}
        </div>

        <button
            className="btn btn-success w-100 mt-2"
            disabled={loading}
            onClick={() => createAlignedMolecule(change)}
        >
            {loading
                ? "Creating aligned molecule..."
                : "Create aligned comparison molecule"}
        </button>
    </div>
)}

{renderSelectionSection(
    "2. Analysis",
    analysisConfig,
    setAnalysisConfig,
    "Choose the region whose displacement will be measured. By default, its equivalent region in model B is found by sequence correspondence; turn this off to select model B manually."
)}

<button
    className="btn btn-primary w-100"
    disabled={loading || !change}
    onClick={analyseChange}
>
    {loading ? "Analysing..." : "Analyse conformational change"}
</button>


{error && (
    <div className="text-danger mt-2">
        {error}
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
            transformations.map(item => {
                const { transformation } = item;


                const targetAvailableModels = availableModels;

                return (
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
                                        <strong>Matched atoms available for transformation:</strong>                                        {transformation.displacements.length}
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
                                            targetModels[transformation.uniqueId]
                                                ? `${targetModels[transformation.uniqueId].moleculeUniqueId}:${targetModels[transformation.uniqueId].modelNumber}`
                                                : ""
                                        }
                                        onChange={evt => {
                                            const [moleculeUniqueId, modelNumber] = evt.target.value.split(":");

                                            setTargetModels(previous => ({
                                                ...previous,
                                                [transformation.uniqueId]: {
                                                    moleculeUniqueId,
                                                    modelNumber: Number(modelNumber),
                                                },
                                            }));
                                        }}
                                    >
                                        <option value="">Select target model</option>

                                        {targetAvailableModels.map(model => (
                                            <option
                                                key={`${model.moleculeUniqueId}:${model.modelNumber}`}
                                                value={`${model.moleculeUniqueId}:${model.modelNumber}`}
                                            >
                                                {model.moleculeName} — Model {model.modelNumber}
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
                                  
                                    <hr />

                                    <div className="mt-3">
                                        <div className="d-flex justify-content-between align-items-center mb-2">
                                            <h6 className="mb-0">
                                                Analyses ({item.analyses.length})
                                            </h6>

                                            <button
                                                type="button"
                                                className="btn btn-outline-primary btn-sm"
                                                disabled={item.analyses.length === 0}
                                                onClick={() =>
                                                    downloadAnalysisTableCsv(
                                                        item.analyses,
                                                        transformation.uniqueId
                                                    )
                                                }
                                            >
                                                <i className="fa fa-download me-1" />
                                                Save table
                                            </button>
                                        </div>

                                        {item.analyses.length === 0 ? (
                                            <div className="text-muted small">
                                                No analyses have been performed for this transformation.
                                            </div>
                                        ) : (
                                            <div style={{ width: "100%", overflowX: "auto" }}>
                                                <table
                                                    style={{
                                                        width: "100%",
                                                        borderCollapse: "collapse",
                                                        fontSize: "0.8rem",
                                                        border: "1px solid #999",
                                                        whiteSpace: "normal"
                                                    }}
                                                >
                                                    <thead>
                                                        <tr>
                                                            {[
                                                                "Ref model",
                                                                "Comparison model",
                                                                "Alignment selection (ref)",
                                                                "Alignment selection (comp)",
                                                                "Analysis selection (ref)",
                                                                "Analysis selection (comp)",
                                                                "RMSD",
                                                                "Matched atoms",
                                                                "Unmatched atoms"
                                                            ].map(heading => (
                                                                <th
                                                                    key={heading}
                                                                    style={{
                                                                        padding: "6px",
                                                                        border: "1px solid #999",
                                                                        background: "#e9ecef",
                                                                        textAlign: "left",
                                                                        verticalAlign: "top"
                                                                    }}
                                                                >
                                                                    {heading}
                                                                </th>
                                                            ))}
                                                        </tr>
                                                    </thead>

                                                    <tbody>
                                                        {item.analyses.map(savedAnalysis => (
                                                            <tr key={savedAnalysis.uniqueId}>
                                                                <td style={analysisCellStyle}>
                                                                    {savedAnalysis.reference.structureName}
                                                                    {" — Model "}
                                                                    {savedAnalysis.reference.modelNumber}
                                                                </td>
                                                                <td style={analysisCellStyle}>
                                                                    {savedAnalysis.comparison.structureName}
                                                                    {" — Model "}
                                                                    {savedAnalysis.comparison.modelNumber}
                                                                </td>
                                                                <td style={analysisCellStyle}>
                                                                    {savedAnalysis.alignmentSelection.reference}
                                                                </td>
                                                                <td style={analysisCellStyle}>
                                                                    {savedAnalysis.alignmentSelection.comparison}
                                                                </td>
                                                                <td style={analysisCellStyle}>
                                                                    {savedAnalysis.analysisSelection.reference}
                                                                </td>
                                                                <td style={analysisCellStyle}>
                                                                    {savedAnalysis.analysisSelection.comparison}
                                                                </td>
                                                                <td style={analysisCellStyle}>
                                                                    {savedAnalysis.analysis.overallRmsd.toFixed(2)} Å
                                                                </td>
                                                                <td style={analysisCellStyle}>
                                                                    {savedAnalysis.analysis.matchedAtomCount}
                                                                </td>
                                                                <td style={analysisCellStyle}>
                                                                    {getUnmatchedAtomCount(savedAnalysis.analysis)}
                                                                </td>
                                                            </tr>
                                                        ))}
                                                    </tbody>
                                                </table>
                                            </div>
                                        )}
                                        
                                    </div>
  
                                </div>
                                
                        </MoorhenAccordion>
                        );
                        })
                        )}
                    
                </div>
            </div>
            
        </div>
    );
}