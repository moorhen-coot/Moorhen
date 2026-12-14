import { Chart, registerables } from "chart.js";
import { mapLevelChange, selectMapRepresentationsOfMap } from "@/store/mapRepresentationsSlice";
import annotationPlugin from "chartjs-plugin-annotation";
import { useDispatch, useSelector, useStore } from "react-redux";
import { useEffect, useId, useRef, useState } from "react";
import { LatestRun } from "@/InstanceManager/CommandCentre/LatestRun";
import { libcootApi } from "../../../types/libcoot";
import { moorhen } from "../../../types/moorhen";
import { convertViewtoPx } from "../../../utils/utils";
import { MoorhenStack } from "../../interface-base";
import { MoorhenAccordion } from "../../interface-base/Accordion/Accordion";
import { MoorhenButton, MoorhenToggle } from "@/components/inputs";

Chart.register(...registerables);
Chart.register(annotationPlugin);

type MapHistogramProps = {
    map: moorhen.Map;
    currentContourLevel: number;
};

export const MapHistogramAccordion = (props: MapHistogramProps) => {
    const [histogramBusy, setHistogramBusy] = useState<boolean>(false);
    const [showHistogram, setShowHistogram] = useState<boolean>(false);
    const chartRef = useRef<Chart | null>(null);
    // A ref, not document.getElementById: inside the web component the canvas is in a shadow root
    const canvasRef = useRef<HTMLCanvasElement | null>(null);
    const [zoomFactor, setZoomFactor] = useState<number>(1);
    // Zoom clicks, theme and window size changes: only the latest histogram is wanted, one LatestRun per accordion
    const instanceId = useId();
    const [histogramRun] = useState(() => new LatestRun(`map-histogram:${props.map.uniqueId}:${instanceId}`));
    const isDark = useSelector((state: moorhen.State) => state.sceneSettings.isDark);
    const store = useStore<moorhen.State>();
    const width = useSelector((state: moorhen.State) => state.sceneSettings.width);
    const height = useSelector((state: moorhen.State) => state.sceneSettings.height);
    const [exponential, setExponential] = useState<boolean>(props.map.isEM); // set Y axis to logarithmic if EM map
    const [base, setBase] = useState<number>(1);
    const [binWidth, setBinWidth] = useState<number>(1);
    const dispatch = useDispatch();

    const parseHistogramData = (histogramData: libcootApi.HistogramInfoJS) => {
        const axisLabelsFontSize = convertViewtoPx(70, height) / 60;

        const handleClick = evt => {
            if (chartRef !== null && typeof chartRef !== "function") {
                const points = chartRef.current.getElementsAtEventForMode(evt, "nearest", { intersect: true }, true);
                if (points.length === 0) {
                    return;
                }
                const peakIndex = points[0].index;

                const level = histogramData.base + histogramData.bin_width * (peakIndex + 1);
                // The card's level: in multi-representation mode all shown representations move by the same amount,
                // else the map's one representation. Read now, not when the chart was made: the chart (and this
                // handler) outlives the levels and the representations it was made with.
                const state = store.getState();
                const uid = props.map.uniqueId;
                const multi = state.generalStates.multiRepresentationMaps.includes(uid) || selectMapRepresentationsOfMap(state, uid).length > 1;
                const change = mapLevelChange(state, uid, level, multi);
                if (change) dispatch(change);
            }
        };

        const highestCount = Math.max(...histogramData.counts);
        const secondHighestCount = Math.max(...histogramData.counts.filter(count => count !== highestCount));
        const line_postion = Math.round((props.currentContourLevel - histogramData.base) / histogramData.bin_width) - 1;

        return {
            type: "bar",
            options: {
                plugins: {
                    legend: {
                        display: false,
                    },
                    annotation: {
                        annotations: {
                            verticalLine: {
                                type: "line",
                                xMin: line_postion,
                                xMax: line_postion,
                                borderColor: "darkgrey",
                                borderWidth: 2,
                            },
                        },
                    },
                },
                scales: {
                    y: {
                        max: secondHighestCount,
                        type: exponential ? "logarithmic" : "linear",
                        beginAtZero: exponential ? false : true,
                        grid: {
                            display: true,
                            borderWidth: 0,
                        },
                        title: {
                            display: true,
                            font: { size: axisLabelsFontSize, family: "Helvetica", weight: 800 },
                            text: "Counts",
                            color: "black",
                        },
                        ticks: {
                            callback: function (val, index) {
                                if (exponential) {
                                    return val.toExponential();
                                } else {
                                    return val === secondHighestCount ? highestCount : val;
                                }
                            },
                        },
                    },
                    x: {
                        beginAtZero: true,
                        grid: {
                            display: false,
                            borderWidth: 0,
                        },
                        title: {
                            display: true,
                            font: { size: axisLabelsFontSize, family: "Helvetica", weight: 800 },
                            text: "Density value",
                            color: "black",
                        },
                    },
                },
                onClick: handleClick,
            },
            data: {
                labels: histogramData.counts.map((item, index) => {
                    const currentBinBase = histogramData.base + histogramData.bin_width * (index + 1);
                    return currentBinBase.toFixed(props.map.isEM ? 4 : 2);
                }),
                datasets: [
                    {
                        barPercentage: 1.0,
                        categoryPercentage: 1.0,
                        label: "Counts",
                        data: histogramData.counts,
                        backgroundColor: [isDark ? "rgba(100, 100, 100, 0.7)" : "rgba(204, 204, 204, 0.7)"],
                        borderColor: [isDark ? "rgba(100, 100, 100, 0.7)" : "rgba(204, 204, 204, 0.7)"],
                    },
                ],
            },
        };
    };

    const updateAnnotation = () => {
        if (chartRef !== null && typeof chartRef !== "function" && chartRef.current) {
            const chart = chartRef.current;
            const linePosition = Math.round((props.currentContourLevel - base) / binWidth) - 1;

            chart.options.plugins.annotation.annotations["verticalLine"] = {
                type: "line",
                xMin: linePosition,
                xMax: linePosition,
                borderColor: "darkgrey",
                borderWidth: 2,
            };
            chart.update();
        }
    };

    useEffect(() => {
        if (showHistogram) {
            updateAnnotation();
        }
    }, [props.currentContourLevel, base, binWidth, showHistogram]);

    useEffect(() => {
        const fetchHistogram = async () => {
            if (!showHistogram) {
                return;
            }

            setHistogramBusy(true);

            await histogramRun.run(async options => {
                const histogram = await props.map.getHistogram(200, zoomFactor, options);
                const ctx = canvasRef.current?.getContext("2d");
                const chartData = parseHistogramData(histogram);

                if (!chartData || !ctx) {
                    setHistogramBusy(false);
                    return;
                }

                if (chartRef !== null && typeof chartRef !== "function") {
                    chartRef.current?.destroy();
                    chartRef.current = new Chart(ctx, chartData as any);
                    setBase(histogram.base);
                    setBinWidth(histogram.bin_width);
                }

                setTimeout(() => {
                    setHistogramBusy(false);
                }, 500);
            });
        };

        fetchHistogram();
    }, [isDark, showHistogram, width, height, zoomFactor, exponential]);

    return (
        <MoorhenAccordion title="Histogram" onChange={isExpanded => setShowHistogram(isExpanded)}>
            <MoorhenStack style={{ display: "flex", marginTop: "0.5rem" }} gap={1} direction="horizontal">
                <div style={{ width: "95%", aspectRatio: "2/1" }}>
                    <canvas id={`${props.map.molNo}-histogram`} ref={canvasRef}></canvas>
                </div>
                <MoorhenStack
                    style={{
                        display: "flex",
                        width: "1.5rem",
                        justifyContent: "center",
                        alignContent: "center",
                        alignItems: "center",
                        verticalAlign: "center",
                    }}
                    gap={1}
                    direction="vertical"
                >
                    <MoorhenButton
                        onClick={() =>
                            setZoomFactor(prev => {
                                if (prev + 2 > 20) {
                                    return 20;
                                }
                                return prev + 2;
                            })
                        }
                        type="icon-only"
                        icon="MatSymZoomIn"

                    >
                    </MoorhenButton>
                    x{zoomFactor}
                    <MoorhenButton
                        onClick={() =>
                            setZoomFactor(prev => {
                                if (prev - 2 < 1) {
                                    return 1;
                                }
                                return prev - 2;
                            })
                        }
                        type="icon-only"
                        icon="MatSymZoomOut"
                    >
                    </MoorhenButton>
                </MoorhenStack>
            </MoorhenStack>
            <MoorhenStack
                style={{ display: "flex", margin: 0, padding: 0, height: 0, position: "relative", top: -15 }}
                gap={1}
                direction="horizontal"
            >
                <MoorhenToggle checked={exponential} onChange={evt => setExponential(evt.target.checked)} label=""/>
                <span style={{ margin: "0.0rem", fontSize: "0.8rem" }}>
                Log<sub>10</sub>(Y)                 
                </span>
            </MoorhenStack>
        </MoorhenAccordion>
    );
};
