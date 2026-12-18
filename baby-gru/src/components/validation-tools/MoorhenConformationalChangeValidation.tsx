
import { Chart, registerables } from "chart.js";
import type { ActiveElement, ChartEvent } from "chart.js";
import { useEffect, useMemo, useRef, useState } from "react";
import { useSelector } from "react-redux";
import { moorhen } from "../../types/moorhen";
import type { TorsionChange } from "../../utils/conformationalChange";

Chart.register(...registerables);

type ResidueTorsionData = TorsionChange & {
    label: string;
};

const torsionCharts = [
    {
        label: "φ (Phi)",
        key: "phi",
        backgroundColor: "rgba(54, 162, 235, 0.7)",
        borderColor: "rgb(54, 162, 235)",
    },
    {
        label: "ψ (Psi)",
        key: "psi",
        backgroundColor: "rgba(255, 159, 64, 0.7)",
        borderColor: "rgb(255, 159, 64)",
    },
    {
        label: "ω (Omega)",
        key: "omega",
        backgroundColor: "rgba(75, 192, 120, 0.7)",
        borderColor: "rgb(75, 192, 120)",
    },
] as const;

export const MoorhenConformationalChangeValidation = () => {
    const transformations = useSelector(
        (state: moorhen.State) =>
            state.conformationalChanges.transformationsList
    );

    const molecules = useSelector(
        (state: moorhen.State) => state.molecules.moleculeList
    );

    const isDark = useSelector(
        (state: moorhen.State) => state.sceneSettings.isDark
    );

    const [selectedTransformationId, setSelectedTransformationId] =
        useState<string>("");

    const [selectedChain, setSelectedChain] = useState<string>("all");

    const chartCanvasRefs = useRef<(HTMLCanvasElement | null)[]>([]);
    const chartRefs = useRef<Chart[]>([]);

    // Keep the transformation selection valid when transformations change.
    useEffect(() => {
        const selectionIsValid = transformations.some(
            item =>
                item.transformation.uniqueId === selectedTransformationId
        );

        if (!selectionIsValid) {
            setSelectedTransformationId(
                transformations[0]?.transformation.uniqueId ?? ""
            );
        }
    }, [transformations, selectedTransformationId]);

    const selectedSavedTransformation = transformations.find(
        item =>
            item.transformation.uniqueId === selectedTransformationId
    );

    const selectedTransformation =
        selectedSavedTransformation?.transformation;

    const selectedMolecule = molecules.find(
        molecule =>
            molecule.uniqueId === selectedSavedTransformation?.moleculeUniqueId
    );

    const allResidueData = useMemo<ResidueTorsionData[]>(() => {
        return (selectedTransformation?.torsionChanges ?? []).map(change => ({
            ...change,
            label: `${change.referenceResidue.chainId}:${change.referenceResidue.residueId}`,
        }));
    }, [selectedTransformation]);

    // Obtain the available reference chains for the selected transformation.
    const availableChains = useMemo(() => {
        return [...new Set(
            allResidueData.map(
                residue => residue.referenceResidue.chainId
            )
        )].sort();
    }, [allResidueData]);

    // Reset the chain selection if the selected transformation no longer
    // contains the previously selected chain.
    useEffect(() => {
        if (
            selectedChain !== "all" &&
            !availableChains.includes(selectedChain)
        ) {
            setSelectedChain("all");
        }
    }, [availableChains, selectedChain]);

    const residueData = useMemo(() => {
        if (selectedChain === "all") {
            return allResidueData;
        }

        return allResidueData.filter(
            residue =>
                residue.referenceResidue.chainId === selectedChain
        );
    }, [allResidueData, selectedChain]);

    const handleChartClick = (
        event: ChartEvent,
        _elements: ActiveElement[],
        chart: Chart
    ) => {
        if (!selectedMolecule || !event.native) {
            return;
        }

        const points = chart.getElementsAtEventForMode(
            event.native,
            "nearest",
            { intersect: true },
            true
        );

        if (points.length === 0) {
            return;
        }

        const clickedResidue = residueData[points[0].index];

        if (!clickedResidue) {
            return;
        }

        const { chainId, residueId } = clickedResidue.referenceResidue;
        const cid = `/*/${chainId}/${residueId}-${residueId}/*`;

        selectedMolecule.centreOn(cid, true, true);
    };

    const exportCsv = () => {
        if (residueData.length === 0 || !selectedTransformation) {
            return;
        }

        const escapeCsv = (value: string | number | null): string => {
            if (value === null) {
                return "";
            }

            return `"${String(value).replace(/"/g, '""')}"`;
        };

        const rows = [
            [
                "Reference chain",
                "Reference residue",
                "Reference residue name",
                "Comparison chain",
                "Comparison residue",
                "Comparison residue name",
                "Phi change (degrees)",
                "Psi change (degrees)",
                "Omega change (degrees)",
            ],
            ...residueData.map(residue => [
                residue.referenceResidue.chainId,
                residue.referenceResidue.residueId,
                residue.referenceResidue.residueName,
                residue.comparisonResidue.chainId,
                residue.comparisonResidue.residueId,
                residue.comparisonResidue.residueName,
                residue.phi,
                residue.psi,
                residue.omega,
            ]),
        ];

        const csv = rows
            .map(row => row.map(escapeCsv).join(","))
            .join("\r\n");

        const blob = new Blob([csv], {
            type: "text/csv;charset=utf-8;",
        });

        const url = URL.createObjectURL(blob);
        const link = document.createElement("a");

        link.href = url;

        const transformationName =
            selectedTransformation.name.replace(/[^a-z0-9-_]/gi, "_");

        const chainSuffix =
            selectedChain === "all"
                ? "all_chains"
                : `chain_${selectedChain.replace(/[^a-z0-9-_]/gi, "_")}`;

        link.download = `${transformationName}_${chainSuffix}_torsion_changes.csv`;

        document.body.appendChild(link);
        link.click();
        document.body.removeChild(link);

        URL.revokeObjectURL(url);
    };

    // Give each residue sufficient horizontal space.
    const chartWidth = Math.max(900, residueData.length * 42 + 100);

    useEffect(() => {
        chartRefs.current.forEach(chart => chart.destroy());
        chartRefs.current = [];

        if (residueData.length === 0) {
            return;
        }

        const textColour = isDark ? "white" : "black";
        const gridColour = isDark
            ? "rgba(255,255,255,0.12)"
            : "rgba(0,0,0,0.12)";

        torsionCharts.forEach((torsion, index) => {
            const canvas = chartCanvasRefs.current[index];

            if (!canvas) {
                return;
            }

            const chart = new Chart(canvas, {
                type: "bar",
                data: {
                    labels: residueData.map(residue => residue.label),
                    datasets: [
                        {
                            label: torsion.label,
                            data: residueData.map(
                                residue => residue[torsion.key]
                            ),
                            backgroundColor: torsion.backgroundColor,
                            borderColor: torsion.borderColor,
                            borderWidth: 1,
                            barPercentage: 0.8,
                            categoryPercentage: 0.9,
                            maxBarThickness: 24,
                        },
                    ],
                },
                options: {
                    responsive: true,
                    maintainAspectRatio: false,
                    onClick: handleChartClick,
                    interaction: {
                        mode: "nearest",
                        intersect: true,
                    },
                    plugins: {
                        legend: {
                            display: false,
                        },
                        title: {
                            display: true,
                            text: torsion.label,
                            color: textColour,
                            align: "start",
                            font: {
                                size: 14,
                                weight: "bold",
                            },
                        },
                        tooltip: {
                            callbacks: {
                                label: context =>
                                    `${torsion.label}: ${context.parsed.y?.toFixed(1) ?? "N/A"}°`,
                            },
                        },
                    },
                    scales: {
                        x: {
                            title: {
                                display: true,
                                text: "Reference residue",
                                color: textColour,
                            },
                            ticks: {
                                color: textColour,
                                autoSkip: true,
                                maxRotation: 60,
                                minRotation: 0,
                            },
                            grid: {
                                display: false,
                            },
                        },
                        y: {
                            title: {
                                display: true,
                                text: "Change (degrees)",
                                color: textColour,
                            },
                            ticks: {
                                color: textColour,
                            },
                            grid: {
                                color: gridColour,
                            },
                        },
                    },
                },
            });

            chartRefs.current.push(chart);
        });

        return () => {
            chartRefs.current.forEach(chart => chart.destroy());
            chartRefs.current = [];
        };
    }, [residueData, isDark, selectedMolecule, chartWidth]);

    if (transformations.length === 0) {
        return (
            <div className="p-3">
                <p>No saved conformational transformations.</p>
            </div>
        );
    }

    return (
        <div className="p-3">
            <div className="d-flex align-items-end gap-3 mb-3">
                <div className="flex-grow-1">
                    <label
                        htmlFor="conformational-change-selection"
                        className="form-label"
                    >
                        Conformational transformation
                    </label>

                    <select
                        id="conformational-change-selection"
                        className="form-select"
                        value={selectedTransformationId}
                        onChange={event => {
                            setSelectedTransformationId(event.target.value);
                            setSelectedChain("all");
                        }}
                    >
                        {transformations.map(({ transformation }) => (
                            <option
                                key={transformation.uniqueId}
                                value={transformation.uniqueId}
                            >
                                {transformation.name}
                            </option>
                        ))}
                    </select>
                </div>

                <div className="flex-grow-1">
                    <label
                        htmlFor="conformational-chain-selection"
                        className="form-label"
                    >
                        Chain
                    </label>

                    <select
                        id="conformational-chain-selection"
                        className="form-select"
                        value={selectedChain}
                        onChange={event =>
                            setSelectedChain(event.target.value)
                        }
                    >
                        <option value="all">All chains</option>

                        {availableChains.map(chain => (
                            <option key={chain} value={chain}>
                                Chain {chain || "(blank)"}
                            </option>
                        ))}
                    </select>
                </div>

                <button
                    className="btn btn-primary"
                    onClick={exportCsv}
                    disabled={residueData.length === 0}
                >
                    Export CSV
                </button>
            </div>

            {selectedTransformation && (
                <>
                    <div className="mb-3">
                        <strong>{residueData.length}</strong> corresponding
                        residues analysed
                        {selectedChain !== "all" && (
                            <> in chain <strong>{selectedChain || "(blank)"}</strong></>
                        )}
                    </div>

                    {residueData.length === 0 ? (
                        <p>
                            No torsion-angle measurements are available for
                            this transformation and chain.
                        </p>
                    ) : (
                        <div
                            style={{
                                width: "100%",
                                overflowX: "auto",
                                overflowY: "hidden",
                            }}
                        >
                            <div style={{ width: `${chartWidth}px` }}>
                                {torsionCharts.map((torsion, index) => (
                                    <div
                                        key={torsion.key}
                                        style={{
                                            position: "relative",
                                            width: `${chartWidth}px`,
                                            height: "240px",
                                            marginBottom: "16px",
                                        }}
                                    >
                                        <canvas
                                            ref={element => {
                                                chartCanvasRefs.current[index] =
                                                    element;
                                            }}
                                        />
                                    </div>
                                ))}
                            </div>
                        </div>
                    )}
                </>
            )}
        </div>
    );
};
