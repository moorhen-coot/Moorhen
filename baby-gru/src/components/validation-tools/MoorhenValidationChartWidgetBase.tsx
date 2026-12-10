import { Chart, registerables } from "chart.js";
import annotationPlugin from "chartjs-plugin-annotation";
import { useSelector } from "react-redux";
import { Fragment, forwardRef, useEffect, useId, useRef, useState } from "react";
import { LatestRun } from "../../InstanceManager/CommandCentre/LatestRun";
import type { WorkerCommandOptions } from "../../InstanceManager/CommandCentre/WorkerQueue";
import { usePersistentState } from "../../store/menusSlice";
import { moorhen } from "../../types/moorhen";
import { convertViewtoPx } from "../../utils/utils";
import { MoorhenMoleculeSelect } from "../inputs";
import { MoorhenChainSelect } from "../inputs/Selector/MoorhenChainSelect";
import { MoorhenMapSelect } from "../inputs/Selector/MoorhenMapSelect";
import { MoorhenStack } from "../interface-base";

Chart.register(...registerables);
Chart.register(annotationPlugin);

type ValidationChartProps = {
    filterMapFunction?: (arg0: moorhen.Map) => boolean;
    /**
     * Pass `options` to the worker reads whose result is plotted: a newer fetch (selection changed) squashes them,
     * and the older fetch then settles with the newer one's data, so plots are never drawn out of order.
     */
    fetchData: (arg0: number, arg1: number, arg2: string, options?: WorkerCommandOptions) => Promise<any>;
    /** The last argument is the chart's container element, for charts that size it to their data */
    getChart: (arg0: number, arg1: number, arg2: string, arg3: any, containerBody: HTMLDivElement | null) => any;
    extraControlForm?: React.JSX.Element;
    extraControlFormValue?: any;
    enableChainSelect?: boolean;
    chartId: string;
};

export const MoorhenValidationChartWidgetBase = forwardRef<Chart, ValidationChartProps>((props, chartRef) => {
    const {
        filterMapFunction = (arg0: moorhen.Map) => {
            return true;
        },
        extraControlForm = null,
        extraControlFormValue = null,
        enableChainSelect = true,
        chartId,
    } = props;

    const chainSelectRef = useRef<null | HTMLSelectElement>(null);
    const mapSelectRef = useRef<null | HTMLSelectElement>(null);
    const moleculeSelectRef = useRef<null | HTMLSelectElement>(null);
    // A ref, not document.getElementById: inside the web component the canvas is in a shadow root
    const canvasRef = useRef<null | HTMLCanvasElement>(null);
    const containerBodyRef = useRef<null | HTMLDivElement>(null);

    const [plotData, setPlotData] = useState(null);
    // Only the latest fetch is wanted: one LatestRun per widget instance
    const instanceId = useId();
    const [fetchRun] = useState(() => new LatestRun(`validation-chart:${instanceId}`));

    const [selectedModel, setSelectedModel] = usePersistentState<number | null>(chartId, "selectedModel", -99999, true);
    const [selectedMap, setSelectedMap] = usePersistentState<number | null>(chartId, "selectedMap", -99999, true);
    const [selectedChain, setSelectedChain] = usePersistentState<string | null>(chartId, "selectedChain", null, true);

    const updateMolNo = useSelector((state: moorhen.State) => state.moleculeMapUpdate.moleculeUpdate.molNo);
    const updateSwitch = useSelector((state: moorhen.State) => state.moleculeMapUpdate.moleculeUpdate.switch);
    const height = useSelector((state: moorhen.State) => state.sceneSettings.height);
    const backgroundColor = useSelector((state: moorhen.State) => state.sceneSettings.backgroundColor);
    const molecules = useSelector((state: moorhen.State) => state.molecules.moleculeList);
    const maps = useSelector((state: moorhen.State) => state.maps);

    const handleModelChange = (selected: number) => {
        setSelectedModel(selected);
        setSelectedChain(chainSelectRef.current.value);
    };

    const handleMapChange = (evt: React.ChangeEvent<HTMLSelectElement>) => {
        setSelectedMap(parseInt(evt.target.value));
    };

    const handleChainChange = (evt: React.ChangeEvent<HTMLSelectElement>) => {
        setSelectedChain(evt.target.value);
    };

    useEffect(() => {
        if (molecules.length === 0) {
            setSelectedModel(null);
        } else if (selectedModel === null) {
            setSelectedModel(molecules[0].molNo);
        } else if (!molecules.map(molecule => molecule.molNo).includes(selectedModel)) {
            setSelectedModel(molecules[0].molNo);
        }
    }, [molecules.length]);

    useEffect(() => {
        const filteredMaps = maps.filter(map => filterMapFunction(map));

        if (maps.length === 0 || filteredMaps.length === 0) {
            setSelectedMap(null);
        } else if (selectedMap === null) {
            setSelectedMap(filteredMaps[0].molNo);
        } else if (!filteredMaps.map(map => map.molNo).includes(selectedMap)) {
            setSelectedMap(filteredMaps[0].molNo);
        }
    }, [maps.length]);

    const fetchData = async () => {
        const selectedChainNow = enableChainSelect ? chainSelectRef.current.value : null;
        await fetchRun.run(async options => {
            const newPlotData = await props.fetchData(selectedModel, selectedMap, selectedChainNow, options);
            setPlotData(newPlotData);
        });
    };

    useEffect(() => {
        fetchData();
    }, [selectedChain, selectedMap, selectedModel, extraControlFormValue]);

    useEffect(() => {
        if (selectedModel !== null && selectedModel === updateMolNo) {
            fetchData();
        }
    }, [updateSwitch]);

    useEffect(() => {
        if (chartRef !== null && typeof chartRef !== "function" && chartRef.current) {
            chartRef.current.destroy();
        }

        if (plotData === null) {
            return;
        }

        const ctx = canvasRef.current?.getContext("2d");
        if (!ctx) {
            return;
        }
        const chartData = props.getChart(
            selectedModel,
            selectedMap,
            enableChainSelect ? chainSelectRef.current.value : null,
            plotData,
            containerBodyRef.current
        );
        if (!chartData) {
            return;
        }

        if (chartRef !== null && typeof chartRef !== "function") {
            chartRef.current = new Chart(ctx, chartData);
        }
    }, [plotData, backgroundColor]);

    return (
        <Fragment>
            <MoorhenStack direction="row">
                <MoorhenMoleculeSelect onSelect={handleModelChange} ref={moleculeSelectRef} selectedMolecule={selectedModel} />

                {enableChainSelect && (
                    <MoorhenChainSelect
                        onChange={handleChainChange}
                        molecules={molecules}
                        selectedCoordMolNo={selectedModel}
                        allowedTypes={[1, 2]}
                        ref={chainSelectRef}
                        defaultValue={selectedChain}
                    />
                )}
                <MoorhenMapSelect
                    onChange={handleMapChange}
                    maps={maps}
                    ref={mapSelectRef}
                    filterFunction={filterMapFunction}
                    defaultValue={selectedMap}
                />
                {extraControlForm}
            </MoorhenStack>
            <div className="validation-plot-div">
                <div style={{ height: "100%" }} className="chartBox" id={`${props.chartId}-box`}>
                    <div
                        id={`${props.chartId}-container`}
                        className="validation-plot-container"
                        style={{ height: "100%", overflowX: "auto" }}
                    >
                        <div
                            style={{ height: "100%", minHeight: convertViewtoPx(45, height) }}
                            className="containerBody"
                            id={`${props.chartId}-container-body`}
                            ref={containerBodyRef}
                        >
                            <canvas id={`${props.chartId}-canvas`} ref={canvasRef}></canvas>
                        </div>
                    </div>
                </div>
            </div>
        </Fragment>
    );
});
