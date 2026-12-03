
import { Chart, ChartEvent, registerables } from "chart.js";
import { useEffect, useMemo, useRef, useState } from "react";
import { useDispatch, useSelector } from "react-redux";
import { setHoveredAtom } from "../../store/hoveringStatesSlice";
import { moorhen } from "../../types/moorhen";
import { libcootApi } from "../../types/libcoot";
import { MoorhenMoleculeSelect } from "../inputs";

Chart.register(...registerables);

type MoleculeWithClashData = moorhen.Molecule & {
    clashRecords?: libcootApi.PlainAtomOverlap[];
};

type ResidueClashData = {
    key: string;
    chain: string;
    resNo: number;
    insCode: string;
    label: string;
    count: number;
};

export const MoorhenClashAnalysis = () => {
    const dispatch = useDispatch();

    const molecules = useSelector(
        (state: moorhen.State) => state.molecules.moleculeList
    );
    const isDark = useSelector(
        (state: moorhen.State) => state.sceneSettings.isDark
    );

    const [selectedMolNo, setSelectedMolNo] = useState<number | undefined>(undefined);

    const chartCanvasRef = useRef<HTMLCanvasElement>(null);
    const chartRef = useRef<Chart | null>(null);

    const selectedMolecule = molecules.find(
        molecule => molecule.molNo === selectedMolNo
    ) as MoleculeWithClashData | undefined;

    const clashRecords = selectedMolecule?.clashRecords ?? [];

    // Select the first molecule containing clash data.
    useEffect(() => {
        const selectionIsValid = molecules.some(
            molecule =>
                molecule.molNo === selectedMolNo &&
                Boolean((molecule as MoleculeWithClashData).clashRecords)
        );

        if (!selectionIsValid) {
            const firstWithClashes = molecules.find(
                molecule => Boolean((molecule as MoleculeWithClashData).clashRecords)
            );

            setSelectedMolNo(firstWithClashes?.molNo);
        }
    }, [molecules, selectedMolNo]);

    // Aggregate atom-pair clashes into residue-level counts.
    const residueData = useMemo(() => {
        const groups = new Map<string, ResidueClashData>();

        const addClash = (atom: libcootApi.PlainAtomOverlap["atom_spec_1"]) => {
            const key = `${atom.model_number}/${atom.chain_id}/${atom.res_no}/${atom.ins_code}`;

            if (!groups.has(key)) {
                groups.set(key, {
                    key,
                    chain: atom.chain_id,
                    resNo: atom.res_no,
                    insCode: atom.ins_code,
                    label: `${atom.chain_id}:${atom.res_no}${atom.ins_code}`,
                    count: 0,
                });
            }

            groups.get(key)!.count++;
        };

        clashRecords.forEach(record => {
            if (record.is_h_bond) {
                return;
            }

            addClash(record.atom_spec_1);

            // Avoid counting a clash twice if both atoms belong to the same residue.
            const atom1 = record.atom_spec_1;
            const atom2 = record.atom_spec_2;

            const sameResidue =
                atom1.model_number === atom2.model_number &&
                atom1.chain_id === atom2.chain_id &&
                atom1.res_no === atom2.res_no &&
                atom1.ins_code === atom2.ins_code;

            if (!sameResidue) {
                addClash(atom2);
            }
        });

        return Array.from(groups.values()).sort(
            (a, b) =>
                a.chain.localeCompare(b.chain) ||
                a.resNo - b.resNo ||
                a.insCode.localeCompare(b.insCode)
        );
    }, [clashRecords, selectedMolNo]);

    const totalClashes = residueData.reduce(
        (sum, residue) => sum + residue.count, 0
    );

    const handleChartClick = (event: ChartEvent, _elements: unknown[], chart: Chart) => {
            if (!chartRef.current || !selectedMolecule) {
            return;
        }

    const nativeEvent = event.native;
    if (!nativeEvent) return;

    const points = chart.getElementsAtEventForMode(
        nativeEvent,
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

        const { chain, resNo, insCode } = clickedResidue;

        const cid = `/*/${chain}/${resNo}${insCode}-${resNo}${insCode}/*`;

        selectedMolecule.centreOn(cid, true, true);

        dispatch(
            setHoveredAtom({
                molecule: selectedMolecule,
                cid: `//${chain}/${resNo}${insCode}/`,
                atomInfo: null,
            })
        );
    };

    // Create and update the Chart.js chart.
    useEffect(() => {
        if (!chartCanvasRef.current || residueData.length === 0) {
            chartRef.current?.destroy();
            chartRef.current = null;
            return;
        }

        chartRef.current?.destroy();

        chartRef.current = new Chart(chartCanvasRef.current, {
            type: "bar",
            data: {
                labels: residueData.map(residue => residue.label),
                datasets: [
                    {
                        label: "Clashes",
                        data: residueData.map(residue => residue.count),
                        backgroundColor: "rgba(220, 70, 70, 0.7)",
                        borderColor: "rgb(190, 45, 45)",
                        borderWidth: 1,
                    },
                ],
            },
            options: {
                responsive: true,
                maintainAspectRatio: false,
                onClick: handleChartClick,
                plugins: {
                    legend: {
                        display: false,
                    },
                    tooltip: {
                        callbacks: {
                            label: context => `${context.parsed.y} clashes`,
                        },
                    },
                },
                scales: {
                    x: {
                        title: {
                            display: true,
                            text: "Residue",
                            color: isDark ? "white" : "black",
                        },
                        ticks: {
                            color: isDark ? "white" : "black",
                            autoSkip: true,
                            maxTicksLimit: 30,
                            maxRotation: 60,
                            minRotation: 0,
                        },
                        grid: {
                            display: false,
                        },
                    },
                    y: {
                        beginAtZero: true,
                        ticks: {
                            precision: 0,
                            color: isDark ? "white" : "black",
                        },
                        title: {
                            display: true,
                            text: "Number of clashes",
                            color: isDark ? "white" : "black",
                        },
                    },
                },
            },
        });

        return () => {
            chartRef.current?.destroy();
            chartRef.current = null;
        };
    }, [residueData, isDark, selectedMolecule]);

    return (
        <div className="p-3">
            <div className="mb-3">
                <MoorhenMoleculeSelect
                    molecules={molecules}
                    label="Molecule"
                    selectedMolecule={selectedMolNo}
                    setSelectedMolecule={setSelectedMolNo}
                    allowAny={false}
                    filterFunction={molecule =>
                        Boolean((molecule as MoleculeWithClashData).clashRecords)
                    }
                />
            </div>

            {selectedMolecule && (
                <>
                    <div className="mb-3">
                        <strong>{totalClashes}</strong> atom-pair clashes across{" "}
                        <strong>{residueData.length}</strong> residues
                    </div>

                    {residueData.length === 0 ? (
                        <p>No non-hydrogen-bond clashes found.</p>
                    ) : (
                        <div style={{ height: "400px", width: "100%" }}>
                            <canvas ref={chartCanvasRef} />
                        </div>
                    )}
                </>
            )}
        </div>
    );
};
