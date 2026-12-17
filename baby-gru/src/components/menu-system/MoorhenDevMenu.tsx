import { useDispatch, useSelector, useStore } from "react-redux";
import { v4 as uuidv4 } from "uuid";
import { useEffect, useState } from "react";
import { setOrigin } from "@/store";
import { RootState, setShownBottomPanel } from "@/store";
import { useMoorhenInstance, usePaths } from "../../InstanceManager";
import { meshCentringSetting } from "../../WebGLgComponents/meshCentre";
import {
    instrumentGl,
    measuredTrianglesPerFrame,
    renderStats,
    triangleBreakdownText,
    uninstrumentGl,
} from "../../WebGLgComponents/mgWebGLParts/renderStats";
import { checkerboardTexture, registerTexture } from "../../WebGLgComponents/textureRegistry";
import { webGPUAdapterSummary, webGPUUnavailableReason } from "../../WebGPUComponents/gpu";
import { applyGpuMapContours, gpuMapContourSetting, mapContourTiming } from "../../WebGPUComponents/mapContour/setting";
import { gpuMetaBallsSetting } from "../../WebGPUComponents/metaballs";
import { shadingDebug } from "../../WebGPUComponents/previewScene";
import { setUseGemmi } from "../../store/generalStatesSlice";
import { setRequestDrawScene } from "../../store/glRefSlice";
import { showModal } from "../../store/modalsSlice";
import {
    addCallback,
    addFracPathOverlay,
    addImageOverlay,
    addLatexOverlay,
    addSvgPathOverlay,
    addTextOverlay,
    emptyOverlays,
} from "../../store/overlaysSlice";
import { setPeelOpaqueSeparately, setUseWebGPU } from "../../store/sceneSettingsSlice";
import { centreOfObject } from "../../store/threeDObjectsSlice";
import { MoorhenVector, addVectors, removeVectors, removeVectorsByTag } from "../../store/vectorsSlice";
import { moorhen } from "../../types/moorhen";
import type { MoorhenMolecule } from "../../utils/MoorhenMolecule";
import { devLoadLibraryLigands, devLogLigandContacts } from "../../utils/devLigands";
import { M2T_SURFACE_REPRESENTATIONS, modalKeys } from "../../utils/enums";
import { smoothSurfaceSetting } from "../../utils/smoothSurface";
import { SOURCE_DEV_TEST, TAG_SOURCE } from "../../utils/tags";
import { readGzippedTextFile } from "../../utils/utils";
import { newVector } from "../../utils/vectorFactories";
import { MoorhenLinearProgress } from "../icons";
import { MoorhenFileInput, MoorhenNumberInput, MoorhenSlider, MoorhenToggle } from "../inputs";
import { formatSurfaceBenchmark, runSurfaceBenchmark } from "../../utils/surfaceBenchmark";
import { MoorhenMemorySection } from "./MoorhenMemorySection";
import { MoorhenButton } from "../inputs/MoorhenButton/MoorhenButton";
import { MoorhenAccordion, MoorhenMenuItem, MoorhenStack } from "../interface-base";

/**
 * A flat square carrying the test checkerboard, for checking the texture path by eye.
 *
 * The corner colours are the test. A checkerboard on its own is symmetric under a horizontal
 * flip, a vertical flip and a transpose, so the commonest texture fault there is - an inverted V
 * axis - would look entirely correct. With the quad in the xy plane and the default view looking
 * down -z with +y up, the corners should read:
 *
 *     red    top-left        green  top-right
 *     blue   bottom-left     yellow bottom-right
 *
 * Any other arrangement says what went wrong: red and blue swapped is a V flip, red and green
 * swapped is a U flip, green and blue swapped is a transpose.
 *
 * The object's colour is white so the texture shows unmodulated - it multiplies the vertex
 * colour, so any other colour would tint it.
 */
const addTexturedQuadTo = (moorhenInstance: ReturnType<typeof useMoorhenInstance>) => {
    const texture = registerTexture(checkerboardTexture());
    const half = 15;

    const uniqueId = moorhenInstance.object.create({
        type: "mesh",
        colour: "#ffffff",
        origin: [0, 0, 0],
        vertices: [-half, -half, 0, half, -half, 0, half, half, 0, -half, half, 0],
        indices: [0, 1, 2, 0, 2, 3],
        normals: [0, 0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1],
        // Bottom-left, bottom-right, top-right, top-left - v increasing downwards, because v=0
        // is the top of the image.
        texCoords: [0, 1, 1, 1, 1, 0, 0, 0],
        texture,
        tags: { [TAG_SOURCE]: SOURCE_DEV_TEST },
    });

    const created = moorhenInstance.object.get(uniqueId);
    if (created) {
        const [x, y, z] = centreOfObject(created);
        moorhenInstance.centerOnCoordinate(x, y, z);
    }
    return uniqueId;
};

/**
 * Three planes sharing one texture, which is the instanced case.
 *
 * Three rather than one because one plane would be drawn instanced too and would look identical
 * to the non-instanced quad - it would not show whether the texture coordinate is advancing per
 * vertex or per instance. Three side by side do: if the attribute's divisor were wrong, each
 * plane would be a single flat colour taken from one texel of its own, instead of three copies
 * of the whole checkerboard.
 *
 * All three carry the same texture id, so they share a group and go out as one instanced draw -
 * which is the thing being tested. Give one of them a different texture and it becomes a second
 * group, because the texture is part of the group key.
 */
const addTexturedPlanesTo = (moorhenInstance: ReturnType<typeof useMoorhenInstance>) => {
    const texture = registerTexture(checkerboardTexture());
    const ids: string[] = [];

    for (const x of [-22, 0, 22]) {
        ids.push(
            moorhenInstance.object.create({
                type: "plane",
                colour: "#ffffff",
                origin: [x, 0, 0],
                scalexyz: [18, 18, 1],
                texture,
                tags: { [TAG_SOURCE]: SOURCE_DEV_TEST },
            })
        );
    }

    const first = moorhenInstance.object.get(ids[0]);
    if (first) {
        moorhenInstance.centerOnCoordinate(0, 0, 0);
    }
    return ids;
};

/**
 * One mesh object in two parts, each with a different texture.
 *
 * This is the shape a multi-material glTF will arrive in: one thing to select, centre on and
 * delete, drawn as two sub-buffers because a texture belongs to a sub-buffer. The two
 * checkerboards differ in how fine they are, so it is obvious at a glance that each part got its
 * own texture rather than both getting the first one.
 *
 * Both still carry the corner markers, so a flip in either part is as visible as before. And
 * because it is one object, clicking either square should select the whole thing - the pick
 * bounds are computed over both parts, not just the first.
 */
const addTwoPartMeshTo = (moorhenInstance: ReturnType<typeof useMoorhenInstance>) => {
    const coarse = registerTexture(checkerboardTexture(256, 4));
    const fine = registerTexture(checkerboardTexture(256, 16));
    const square = (x: number) => ({
        vertices: [x - 10, -10, 0, x + 10, -10, 0, x + 10, 10, 0, x - 10, 10, 0],
        indices: [0, 1, 2, 0, 2, 3],
        normals: [0, 0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1],
        texCoords: [0, 1, 1, 1, 1, 0, 0, 0],
    });

    const uniqueId = moorhenInstance.object.create({
        type: "mesh",
        colour: "#ffffff",
        origin: [0, 0, 0],
        // The flat fields are not read when parts are given, but the type requires them.
        vertices: [],
        indices: [],
        parts: [
            { ...square(-11), texture: coarse },
            { ...square(11), texture: fine },
        ],
        tags: { [TAG_SOURCE]: SOURCE_DEV_TEST },
    });

    const created = moorhenInstance.object.get(uniqueId);
    if (created) {
        const [x, y, z] = centreOfObject(created);
        moorhenInstance.centerOnCoordinate(x, y, z);
    }
    return uniqueId;
};

// Glycoblocks symbol table (dev comparison, not saved): false - glycoblocks' own SNFG tables;
// true - privateer's, as in its 2D glycan diagrams (anything without a privateer symbol: a white
// flat hexagon). Kept here so the switch remembers its state while the session lasts.
const glycoBlocksSetting = { privateerSymbols: false };

export const MoorhenDevMenu = () => {
    // Read, not subscribed: the buffer report is one-shot, and selecting the buffer list would
    // re-render this menu every time any of them changed.
    const store = useStore<RootState>();

    const [overlaysOn, setOverlaysOn] = useState<boolean>(false);
    const [vectorsOn, setVectorsOn] = useState<boolean>(false);
    const [testVectors, setTestVectors] = useState<MoorhenVector[]>([]);
    const [conKitFile1Contents, setConKitFile1Contents] = useState<string>("");
    const [conKitFile2Contents, setConKitFile2Contents] = useState<string>("");

    const dispatch = useDispatch();
    const moorhenInstance = useMoorhenInstance();
    const addTexturedQuad = () => {
        addTexturedQuadTo(moorhenInstance);
        document.body.click();
    };
    const addTexturedPlanes = () => {
        addTexturedPlanesTo(moorhenInstance);
        document.body.click();
    };
    const addTwoPartMesh = () => {
        addTwoPartMeshTo(moorhenInstance);
        document.body.click();
    };

    // Separate from the FPS meter on purpose. Counting adds a wrapper call to every GL call, so
    // having it on changes the frame time it is reporting - the comparison worth making is the
    // meter alone against the meter with this on, which needs them to be two switches.
    const [countingDraws, setCountingDraws] = useState<boolean>(renderStats.enabled);
    const [syncingGpu, setSyncingGpu] = useState<boolean>(renderStats.syncGpu);
    const [gpuMetaBalls, setGpuMetaBalls] = useState<boolean>(gpuMetaBallsSetting.enabled);
    const [privateerGlycoSymbols, setPrivateerGlycoSymbols] = useState<boolean>(glycoBlocksSetting.privateerSymbols);
    const [centreOnHighlight, setCentreOnHighlight] = useState<boolean>(meshCentringSetting.followHighlight);
    const [splitField, setSplitField] = useState<boolean>(gpuMetaBallsSetting.splitField);
    const [gpuMapContours, setGpuMapContours] = useState<boolean>(gpuMapContourSetting.wanted);
    const smoothSurface = useSelector((state: RootState) => state.generalStates.useSmoothSurface);
    const [smoothSpacing, setSmoothSpacing] = useState<number>(smoothSurfaceSetting.spacing);
    const [smoothSigma, setSmoothSigma] = useState<number>(smoothSurfaceSetting.sigma);
    const [smoothMaxShift, setSmoothMaxShift] = useState<number>(smoothSurfaceSetting.maxShift);
    const [smoothOpenRadius, setSmoothOpenRadius] = useState<number>(smoothSurfaceSetting.openRadius);
    const [smoothRefine, setSmoothRefine] = useState<boolean | "auto">(smoothSurfaceSetting.refine);
    const [smoothOnGpu, setSmoothOnGpu] = useState<boolean>(smoothSurfaceSetting.gpu);
    const [smoothFieldShading, setSmoothFieldShading] = useState<boolean>(smoothSurfaceSetting.fieldShading);
    const [smoothPixelColours, setSmoothPixelColours] = useState<boolean>(smoothSurfaceSetting.pixelColours);
    const [smoothOpenUncapped, setSmoothOpenUncapped] = useState<boolean>(smoothSurfaceSetting.openUncapped);
    const [smoothHealBlur, setSmoothHealBlur] = useState<number>(smoothSurfaceSetting.healBlur);
    const [smoothColourBlend, setSmoothColourBlend] = useState<number>(smoothSurfaceSetting.colourBlend);
    const [smoothColourSmoothing, setSmoothColourSmoothing] = useState<number>(smoothSurfaceSetting.colourSmoothing);
    const [shadingStripes, setShadingStripes] = useState<boolean>(shadingDebug.stripes);
    // Rebuild the molecular surfaces on show, so a change to the smooth surface is seen at once.
    // The colour blend and smoothing need no new surface: recolour, or redraw what cannot.
    const recolourSurfaces = () => {
        (store.getState().molecules.moleculeList as MoorhenMolecule[]).forEach(molecule => {
            molecule.representations
                .filter(representation => M2T_SURFACE_REPRESENTATIONS.includes(representation.style) && representation.visible)
                .forEach(async representation => {
                    if (!(await representation.recolour())) await representation.redraw();
                });
        });
    };
    const redrawSurfaces = () => {
        (store.getState().molecules.moleculeList as MoorhenMolecule[]).forEach(molecule => {
            molecule.representations
                .filter(representation => M2T_SURFACE_REPRESENTATIONS.includes(representation.style) && representation.visible)
                .forEach(representation => representation.redraw());
        });
    };
    const [timingMapContours, setTimingMapContours] = useState<boolean>(mapContourTiming.enabled);
    // Why there is no WebGPU here, or null: no navigator.gpu at once, no adapter once asked. Then
    // every WebGPU switch shows off and cannot be changed, whatever it is set to.
    const [noWebGPU, setNoWebGPU] = useState<string | null>(webGPUUnavailableReason());
    useEffect(() => {
        let live = true;
        webGPUAdapterSummary().then(({ reason }) => {
            if (live) setNoWebGPU(reason);
        });
        return () => {
            live = false;
        };
    }, []);
    const glCtx = useSelector((state: RootState) => state.glRef.glCtx);
    const peelOpaqueSeparately = useSelector((state: moorhen.State) => state.sceneSettings.peelOpaqueSeparately);
    const useWebGPU = useSelector((state: moorhen.State) => state.sceneSettings.useWebGPU);
    const useGemmi = useSelector((state: moorhen.State) => state.generalStates.useGemmi);
    const toggleValidationPanel = useSelector((state: RootState) => state.bottomPanels.shownBottomPanel === "validation");
    const [sliderValue, setSliderValue] = useState(1);
    const [sliderValue2, setSliderValue2] = useState(9);
    useEffect(() => {
        dispatch(removeVectors(testVectors));
        const myVecs: MoorhenVector[] = [];
        for (let i = 0; i < 10; i++) {
            const vec = newVector();
            vec.xTo = 10;
            vec.yTo = i * 2;
            vec.yFrom = i * 2;
            vec.coordsMode = "points";
            vec.arrowMode = "both";
            vec.tags = { [TAG_SOURCE]: SOURCE_DEV_TEST };
            vec.radius = 0.07 + i * 0.01;
            myVecs.push(vec);
        }
        setTestVectors(myVecs);
        return () => {
            // Removing by tag rather than by the vectors in state: the point of doing it this
            // way is that it does not depend on `testVectors` being current at unmount, which
            // it is not. Previously the tag was appended to each uniqueId and matched as a
            // substring; it is a tag now, and nothing else carries this one.
            dispatch(removeVectorsByTag({ [TAG_SOURCE]: SOURCE_DEV_TEST }));
        };
    }, []);

    const urlPrefix = usePaths().urlPrefix;
    // This is a bunch of examples of adding images (bitmap or svg), legends, paths in fractional coords on
    // a canvas layed over the top of the GL widget. SVG Paths are also supported, these are in absolute rather
    // fractional coords.

    const loadGzippedFiles = async (files: FileList) => {
        for (const file of files) {
            const fileContents = await readGzippedTextFile(file);
            console.log(fileContents);
        }
    };

    const exampleCallBack = (ctx, backgroundColor, cbWidth, cbHeight, scale) => {
        const bright_y = backgroundColor[0] * 0.299 + backgroundColor[1] * 0.587 + backgroundColor[2] * 0.114;
        if (bright_y < 0.5) {
            ctx.fillStyle = "white";
        } else {
            ctx.fillStyle = "black";
        }
        ctx.font = 20 * scale + "px Arial";
        ctx.fillText("I am written by a callback", 0.5 * cbWidth, 0.5 * cbHeight);
    };

    const loadVectorsBunch = async evt => {
        dispatch(removeVectors(testVectors));
        setVectorsOn(evt.target.checked);
        if (evt.target.checked) {
            dispatch(addVectors(testVectors));
        }
    };

    const loadExampleOverlays = async evt => {
        dispatch(emptyOverlays());
        setOverlaysOn(evt.target.checked);
        if (evt.target.checked) {
            const base64Image =
                "data:image/png;base64,   iVBORw0KGgoAAAANSUhEUgAAAAUAAAAFCAYAAACNbyblAAAAHElEQVQI12P4//8/w38GIAXDIBKE0DHxgljNBAAO9TXL0Y4OHwAAAABJRU5ErkJggg==   ";
            dispatch(
                addImageOverlay({
                    src: base64Image,
                    x: 0.8,
                    y: 0.15,
                    width: 20,
                    height: 20,
                    uniqueId: uuidv4(),
                })
            );
            dispatch(
                addImageOverlay({
                    src: `${urlPrefix}/pixmaps/axes_xyz.svg`,
                    x: 0.35,
                    y: 0.75,
                    width: 100,
                    height: 100,
                    uniqueId: uuidv4(),
                })
            );
            dispatch(
                addImageOverlay({
                    src: `${urlPrefix}/pixmaps/MoorhenLogo.png`,
                    x: 0.75,
                    y: 0.15,
                    width: 30,
                    height: 30,
                    uniqueId: uuidv4(),
                })
            );
            dispatch(
                addImageOverlay({
                    src: `${urlPrefix}/pixmaps/axes_xyz.svg`,
                    x: 0.25,
                    y: 0.25,
                    width: 100,
                    height: 100,
                    uniqueId: uuidv4(),
                })
            );
            dispatch(
                addTextOverlay({
                    text: "Red text",
                    x: 0.15,
                    y: 0.5,
                    fontFamily: "sans-serif",
                    fontPixelSize: 108,
                    fillStyle: "#ff000044",
                    uniqueId: uuidv4(),
                })
            );
            dispatch(
                addTextOverlay({
                    zIndex: 1,
                    text: "Text",
                    x: 0.15,
                    y: 0.75,
                    fontFamily: "serif",
                    fontPixelSize: 48,
                    uniqueId: uuidv4(),
                })
            );
            dispatch(
                addTextOverlay({
                    text: "Stroke text",
                    x: 0.65,
                    y: 0.75,
                    fontFamily: "serif",
                    fontPixelSize: 48,
                    drawStyle: "stroke",
                    strokeStyle: "blue",
                    uniqueId: uuidv4(),
                })
            );
            dispatch(
                addSvgPathOverlay({
                    path: "M10 10 h 80 v 80 h -80 Z",
                    drawStyle: "stroke",
                    strokeStyle: "magenta",
                    uniqueId: uuidv4(),
                })
            );
            dispatch(
                addSvgPathOverlay({
                    path: "M100 10 h 80 v 80 h -80 Z",
                    drawStyle: "fill",
                    fillStyle: "orange",
                    uniqueId: uuidv4(),
                })
            );
            dispatch(
                addSvgPathOverlay({
                    path: "M610 300 h 80 v 80 h -80 Z",
                    drawStyle: "stroke",
                    strokeStyle: "green",
                    lineWidth: 6,
                    uniqueId: uuidv4(),
                })
            );
            dispatch(
                addFracPathOverlay({
                    path: [0.7, 0.5, 0.8, 0.9, 0.6, 0.7, 0.7, 0.5],
                    drawStyle: "fill",
                    fillStyle: "#00ffff77",
                    uniqueId: uuidv4(),
                })
            );
            const gradientStops = [];
            gradientStops.push({ stop: 0, colour: "red" });
            gradientStops.push({ stop: 0.35, colour: "yellow" });
            gradientStops.push({ stop: 0.5, colour: "green" });
            gradientStops.push({ stop: 0.65, colour: "cyan" });
            gradientStops.push({ stop: 0.8, colour: "blue" });
            gradientStops.push({ stop: 1.0, colour: "purple" });
            dispatch(
                addSvgPathOverlay({
                    path: "M190 10 h 480 v 80 h -480 Z",
                    gradientStops,
                    gradientBoundary: [190, 0, 670, 0],
                    drawStyle: "gradient",
                    uniqueId: uuidv4(),
                })
            );
            dispatch(
                addSvgPathOverlay({
                    path: "M10 100 v 480 h 80 v -480 Z",
                    gradientStops,
                    gradientBoundary: [0, 100, 0, 580],
                    drawStyle: "gradient",
                    uniqueId: uuidv4(),
                })
            );
            dispatch(
                addFracPathOverlay({
                    path: [0.0, 0.0, 1.0, 1.0],
                    drawStyle: "stroke",
                    uniqueId: uuidv4(),
                })
            );
            dispatch(
                addFracPathOverlay({
                    path: [0.4, 0.2, 0.8, 0.6],
                    drawStyle: "stroke",
                    strokeStyle: "red",
                    lineWidth: 8,
                    uniqueId: uuidv4(),
                })
            );
            dispatch(
                addFracPathOverlay({
                    path: [0.2, 0.5, 0.3, 0.9, 0.1, 0.7, 0.2, 0.5],
                    gradientStops,
                    gradientBoundary: [0.1, 0, 0.3, 0],
                    drawStyle: "gradient",
                    uniqueId: uuidv4(),
                })
            );
            dispatch(addCallback(exampleCallBack));
            const input = String.raw`{{\rm{\color{red}Some}\ colour}} {\color{pink}\int}_{\color{blue}-\infty}^{\infty} e^{-x^2} \, dx = \sqrt{\pi}`;
            const input2 = String.raw`\displaystyle  \sum_{i}^{\infty} \Pi{\sqrt{\pi}\sqrt{\pi}}`;
            dispatch(
                addLatexOverlay({
                    zIndex: 1,
                    text: input,
                    x: 0.3,
                    y: 0.25,
                    height: 60,
                    uniqueId: uuidv4(),
                })
            );
            dispatch(
                addLatexOverlay({
                    text: input2,
                    x: 0.4,
                    y: 0.65,
                    height: 80,
                    uniqueId: uuidv4(),
                })
            );
        }
    };

    const origin = useSelector((state: RootState) => state.sceneSettings.origin);

    return (
        <MoorhenStack>
            {/* <MoorhenMenuItem onClick={tomogramTest}>Tomogram...</MoorhenMenuItem> */}
            <MoorhenAccordion title="Test data" defaultOpen>
                <MoorhenStack>
                    <MoorhenMenuItem
                        onClick={() => {
                            document.body.click();
                            devLoadLibraryLigands(moorhenInstance).then(({ loaded, failed }) =>
                                moorhenInstance.snackbar.enqueueSnackbar({
                                    message: `Loaded ${loaded.length} library ligands${failed.length ? `, ${failed.length} failed` : ""}`,
                                    variant: failed.length ? "warning" : "success",
                                })
                            );
                        }}
                    >
                        Load 10 library ligands (batch, 3 sites)
                    </MoorhenMenuItem>
                    <MoorhenMenuItem
                        onClick={() => {
                            document.body.click();
                            devLogLigandContacts(moorhenInstance, true).then(logged =>
                                moorhenInstance.snackbar.enqueueSnackbar({
                                    message: `Logged contacts for ${logged} ligand / molecule pairs to the console`,
                                    variant: "info",
                                })
                            );
                        }}
                    >
                        Log ligand contacts (console)
                    </MoorhenMenuItem>
                    <MoorhenToggle
                        type="switch"
                        checked={overlaysOn}
                        onChange={evt => {
                            loadExampleOverlays(evt);
                        }}
                        label="Load example 2D overlays"
                    />
                    <MoorhenToggle
                        type="switch"
                        checked={vectorsOn}
                        onChange={evt => {
                            loadVectorsBunch(evt);
                        }}
                        label="Load a bunch of vectors"
                    />
                    <MoorhenMenuItem onClick={addTexturedQuad}>Textured quad (test)</MoorhenMenuItem>
                    <MoorhenMenuItem onClick={addTexturedPlanes}>Textured planes, instanced (test)</MoorhenMenuItem>
                    <MoorhenMenuItem onClick={addTwoPartMesh}>Two-part textured mesh (test)</MoorhenMenuItem>
                    <MoorhenMenuItem
                        onClick={() => {
                            dispatch(showModal({ key: modalKeys.CHECK_LIST_TEST }));
                            document.body.click();
                        }}
                    >
                        Check lists (test)
                    </MoorhenMenuItem>
                </MoorhenStack>
            </MoorhenAccordion>
            <MoorhenAccordion title="WebGPU">
                <MoorhenStack>
                    <MoorhenMenuItem
                        onClick={() => {
                            void (async () => {
                                document.body.click();
                                // How this machine draws: one line, to paste into a report (rendererReport.ts).
                                const line = await moorhenInstance.webGPU.report();
                                console.info(`Moorhen renderer report: ${line}`);
                                let copied = false;
                                try {
                                    await navigator.clipboard.writeText(line);
                                    copied = true;
                                } catch {
                                    // Clipboard refused (no permission, or the click is too long ago): the
                                    // line is in the console and the message below.
                                }
                                moorhenInstance.snackbar.enqueueSnackbar({
                                    message: `${copied ? "Copied to the clipboard" : "Renderer report (also in the console)"}: ${line}`,
                                    variant: "info",
                                });
                            })();
                        }}
                    >
                        Renderer report (copied to the clipboard)
                    </MoorhenMenuItem>
                    <MoorhenToggle
                        type="switch"
                        checked={noWebGPU === null && useWebGPU}
                        disabled={noWebGPU !== null}
                        label="WebGPU main view"
                        tooltip={
                            noWebGPU === null
                                ? "Draw the main view with WebGPU. On by default; WebGL still draws the shadow map debug view and recordings started under WebGL."
                                : `No WebGPU here: ${noWebGPU}`
                        }
                        onChange={() => {
                            dispatch(setUseWebGPU(!useWebGPU));
                        }}
                    />
                    <MoorhenToggle
                        type="switch"
                        checked={noWebGPU === null && gpuMetaBalls}
                        disabled={noWebGPU !== null}
                        label="GPU MetaBalls"
                        tooltip={`MetaBalls computed on the GPU (test). Applies to MetaBalls made from now on.${noWebGPU ? " No WebGPU here." : ""}`}
                        onChange={() => {
                            gpuMetaBallsSetting.enabled = !gpuMetaBalls;
                            setGpuMetaBalls(!gpuMetaBalls);
                        }}
                    />
                    <MoorhenToggle
                        type="switch"
                        checked={noWebGPU === null && splitField}
                        disabled={noWebGPU !== null}
                        label="GPU MetaBalls: split field"
                        tooltip={`Off: the plain sum, one thread per grid point.${noWebGPU ? " No WebGPU here." : ""}`}
                        onChange={() => {
                            gpuMetaBallsSetting.splitField = !splitField;
                            setSplitField(!splitField);
                        }}
                    />
                    <MoorhenToggle
                        type="switch"
                        checked={noWebGPU === null && gpuMapContours}
                        disabled={noWebGPU !== null}
                        label="GPU map contours"
                        tooltip={`Contour maps on the GPU while WebGPU draws the main view. On by default; off: Coot contours them.${noWebGPU ? " No WebGPU here." : ""}`}
                        onChange={() => {
                            const wanted = !gpuMapContours;
                            gpuMapContourSetting.wanted = wanted;
                            setGpuMapContours(wanted);
                            // Move the maps to the GPU now, or give them back to Coot.
                            applyGpuMapContours();
                        }}
                    />
                </MoorhenStack>
            </MoorhenAccordion>
            <MoorhenAccordion title="Memory">
                <MoorhenMemorySection />
            </MoorhenAccordion>
            <MoorhenAccordion title="Smooth surface">
                <MoorhenStack>
                    <MoorhenMenuItem
                        onClick={() => {
                            void (async () => {
                                document.body.click();
                                moorhenInstance.snackbar.enqueueSnackbar({
                                    message: "Surface benchmark: about a minute, more on a slow machine. Leave the view alone until it says it is done.",
                                    variant: "info",
                                });
                                try {
                                    // surfaceBenchmark.ts: every way of shading the surfaces, timed, then all put back.
                                    const facts = await runSurfaceBenchmark(moorhenInstance, {
                                        onProgress: text => console.info(`Surface benchmark: ${text}`),
                                    });
                                    const text = formatSurfaceBenchmark(facts);
                                    console.info(text);
                                    let copied = false;
                                    try {
                                        await navigator.clipboard.writeText(text);
                                        copied = true;
                                    } catch {
                                        // The click is too long ago for the clipboard: a file instead.
                                        const link = document.createElement("a");
                                        link.href = URL.createObjectURL(new Blob([text], { type: "text/plain" }));
                                        link.download = "moorhen-surface-benchmark.txt";
                                        link.click();
                                        setTimeout(() => URL.revokeObjectURL(link.href), 10_000);
                                    }
                                    moorhenInstance.snackbar.enqueueSnackbar({
                                        message: `Surface benchmark done: ${copied ? "copied to the clipboard" : "saved as moorhen-surface-benchmark.txt"} (also in the console). Please paste it back.`,
                                        variant: "success",
                                    });
                                } catch (err) {
                                    moorhenInstance.snackbar.enqueueSnackbar({
                                        message: `Surface benchmark not run: ${err instanceof Error ? err.message : String(err)}`,
                                        variant: "warning",
                                    });
                                }
                            })();
                        }}
                    >
                        Surface benchmark (report copied to the clipboard)
                    </MoorhenMenuItem>
                    <MoorhenToggle
                        type="switch"
                        checked={noWebGPU === null && smoothOnGpu}
                        disabled={noWebGPU !== null}
                        label="Finish on the GPU"
                        tooltip={`The C++ makes the field in the worker, the GPU the contour, split, normals and vertex atoms. On by default; off, no WebGPU, or a software adapter (SwiftShader): the C++ makes all of it.${noWebGPU ? ` No WebGPU here: ${noWebGPU}` : ""}`}
                        onChange={() => {
                            smoothSurfaceSetting.gpu = !smoothOnGpu;
                            setSmoothOnGpu(!smoothOnGpu);
                            if (smoothSurface) redrawSurfaces();
                        }}
                    />
                    <MoorhenToggle
                        type="switch"
                        checked={noWebGPU === null && smoothOnGpu && smoothFieldShading}
                        disabled={noWebGPU !== null || !smoothOnGpu}
                        label="Shade per pixel from the field"
                        tooltip="Each pixel's normal from the field's smooth gradient, in the WebGPU view: no trace of the triangles in the light. The field stays on the GPU while the surface is shown, so this switches at once - unless the split is on auto, which splits only surfaces shaded per vertex: then they are made again. Screenshots are shaded per pixel whatever this says. On by default; needs the GPU finish."
                        onChange={() => {
                            smoothSurfaceSetting.fieldShading = !smoothFieldShading;
                            setSmoothFieldShading(!smoothFieldShading);
                            // On auto, whether surfaces are split follows this: made again. Otherwise only how they are drawn changes.
                            if (smoothSurface && smoothRefine === "auto") redrawSurfaces();
                            else dispatch(setRequestDrawScene(true));
                        }}
                    />
                    <MoorhenToggle
                        type="switch"
                        checked={noWebGPU === null && smoothOnGpu && smoothFieldShading && smoothPixelColours}
                        disabled={noWebGPU !== null || !smoothOnGpu || !smoothFieldShading}
                        label="Colour per pixel from the atoms"
                        tooltip="Each pixel's colour from the atoms nearest it, by the colour blend's weights: colour boundaries follow the surface at screen resolution instead of stepping along the triangles. Switches at once; screenshots are coloured per pixel whatever this says. On by default; needs per-pixel shading. Not for electrostatics."
                        onChange={() => {
                            smoothSurfaceSetting.pixelColours = !smoothPixelColours;
                            setSmoothPixelColours(!smoothPixelColours);
                            // Drawn so or not each frame: nothing to make again.
                            dispatch(setRequestDrawScene(true));
                        }}
                    />
                    <MoorhenToggle
                        type="switch"
                        checked={smoothRefine === "auto" ? !(noWebGPU === null && smoothOnGpu && smoothFieldShading) : smoothRefine}
                        label={smoothRefine === "auto" ? "Split every triangle (auto)" : "Split every triangle"}
                        tooltip="Split every triangle once, positions and normals from the field: smoother shading and colour edges, and a finer outline, for 4x the triangles. On auto (the default) only surfaces shaded per vertex are split - the WebGL view, chains surfaced separately, the C++ alone - as per-pixel shading hides the triangles in the light without. Switching it sets it on or off for every surface, shaded per pixel or not."
                        onChange={() => {
                            const now = smoothRefine === "auto" ? !(noWebGPU === null && smoothOnGpu && smoothFieldShading) : smoothRefine;
                            smoothSurfaceSetting.refine = !now;
                            setSmoothRefine(!now);
                            if (smoothSurface) redrawSurfaces();
                        }}
                    />
                    <MoorhenToggle
                        type="switch"
                        checked={smoothOpenUncapped}
                        label="No blur cap round cut necks"
                        tooltip="Where a neck is cut, the dent it leaves is deeper than the blur's cap lets it fill: lift the cap there. On by default."
                        onChange={() => {
                            smoothSurfaceSetting.openUncapped = !smoothOpenUncapped;
                            setSmoothOpenUncapped(!smoothOpenUncapped);
                            if (smoothSurface) redrawSurfaces();
                        }}
                    />
                    <MoorhenStack direction="row">
                        <MoorhenNumberInput
                            label="Grid (Å)"
                            value={smoothSpacing}
                            minMax={[0.2, 1.5]}
                            setValue={val => {
                                smoothSurfaceSetting.spacing = val;
                                setSmoothSpacing(val);
                                if (smoothSurface) redrawSurfaces();
                            }}
                        />
                        <MoorhenNumberInput
                            label="Blur σ (Å)"
                            value={smoothSigma}
                            minMax={[0, 3]}
                            setValue={val => {
                                smoothSurfaceSetting.sigma = val;
                                setSmoothSigma(val);
                                if (smoothSurface) redrawSurfaces();
                            }}
                        />
                        <MoorhenNumberInput
                            label="Max shift (Å, 0 = none)"
                            value={smoothMaxShift}
                            minMax={[0, 3]}
                            setValue={val => {
                                // 0 in the box means no cap: the plain blur.
                                smoothSurfaceSetting.maxShift = val > 0 ? val : Infinity;
                                setSmoothMaxShift(val);
                                if (smoothSurface) redrawSurfaces();
                            }}
                        />
                    </MoorhenStack>
                    <MoorhenStack direction="row">
                        <MoorhenNumberInput
                            label="Cut necks under (Å, 0 = none)"
                            value={smoothOpenRadius}
                            minMax={[0, 2]}
                            setValue={val => {
                                smoothSurfaceSetting.openRadius = val;
                                setSmoothOpenRadius(val);
                                if (smoothSurface) redrawSurfaces();
                            }}
                        />
                        <MoorhenNumberInput
                            label="Blur round cuts (Å σ, ≤ blur = off)"
                            value={smoothHealBlur}
                            minMax={[0, 2]}
                            setValue={val => {
                                smoothSurfaceSetting.healBlur = val;
                                setSmoothHealBlur(val);
                                if (smoothSurface) redrawSurfaces();
                            }}
                        />
                    </MoorhenStack>
                    <MoorhenStack direction="row">
                        <MoorhenNumberInput
                            label="Colour blend (Å, 0 = hard edge)"
                            value={smoothColourBlend}
                            minMax={[0, 2]}
                            setValue={val => {
                                smoothSurfaceSetting.colourBlend = val;
                                setSmoothColourBlend(val);
                                if (smoothSurface) recolourSurfaces();
                            }}
                        />
                        <MoorhenNumberInput
                            label="Colour smoothing passes"
                            value={smoothColourSmoothing}
                            minMax={[0, 10]}
                            setValue={val => {
                                smoothSurfaceSetting.colourSmoothing = Math.round(val);
                                setSmoothColourSmoothing(Math.round(val));
                                if (smoothSurface) recolourSurfaces();
                            }}
                        />
                    </MoorhenStack>
                </MoorhenStack>
            </MoorhenAccordion>
            <MoorhenAccordion title="Draw diagnostics">
                <MoorhenStack>
                    <MoorhenMenuItem
                        onClick={() => {
                            dispatch(showModal({ key: modalKeys.WORKER_QUEUE }));
                            document.body.click();
                        }}
                    >
                        Worker command queue
                    </MoorhenMenuItem>
                    <MoorhenToggle
                        type="switch"
                        checked={timingMapContours}
                        label="Log map contour times"
                        tooltip="Log how long each map contouring takes to the console: Coot's on the CPU, and the GPU's (timestamp queries, where the device offers them)."
                        onChange={() => {
                            mapContourTiming.enabled = !timingMapContours;
                            setTimingMapContours(!timingMapContours);
                        }}
                    />
                    <MoorhenToggle
                        type="switch"
                        checked={countingDraws}
                        label="Count draws and GL state"
                        tooltip="Needs the FPS meter on. Adds a wrapper to every GL call, so it changes the frame time it reports."
                        onChange={() => {
                            if (!glCtx) return;
                            if (countingDraws) uninstrumentGl(glCtx);
                            else instrumentGl(glCtx);
                            setCountingDraws(!countingDraws);
                        }}
                    />
                    <MoorhenToggle
                        type="switch"
                        checked={syncingGpu}
                        label="Wait for the GPU each frame"
                        tooltip="Slow; diagnostic only."
                        onChange={() => {
                            renderStats.syncGpu = !syncingGpu;
                            setSyncingGpu(!syncingGpu);
                        }}
                    />
                    <MoorhenToggle
                        type="switch"
                        checked={shadingStripes}
                        label="Shading as contour stripes"
                        tooltip="Draw N.L as contour stripes, to show banding in the diffuse light. WebGPU only."
                        onChange={() => {
                            shadingDebug.stripes = !shadingStripes;
                            setShadingStripes(!shadingStripes);
                            dispatch(setRequestDrawScene(true));
                        }}
                    />
                    <MoorhenToggle
                        type="switch"
                        checked={peelOpaqueSeparately}
                        label="Draw opaque geometry once when depth peeling"
                        onChange={() => {
                            dispatch(setPeelOpaqueSeparately(!peelOpaqueSeparately));
                        }}
                    />
                    <MoorhenMenuItem
                        onClick={() => {
                            const buffers = store.getState().glRef.displayBuffers ?? [];
                            console.log("Triangles by representation\n" + triangleBreakdownText(buffers, measuredTrianglesPerFrame()));
                        }}
                    >
                        Log triangles by representation
                    </MoorhenMenuItem>
                </MoorhenStack>
            </MoorhenAccordion>
            <MoorhenAccordion title="Glycoblocks">
                <MoorhenStack>
                    <MoorhenToggle
                        type="switch"
                        checked={privateerGlycoSymbols}
                        label="Use privateer's symbol table"
                        tooltip="Off: glycoblocks' own SNFG tables. On: the symbols privateer's 2D glycan diagrams use (residues without one are white flat hexagons). For comparison only; not saved."
                        onChange={async () => {
                            const on = !privateerGlycoSymbols;
                            glycoBlocksSetting.privateerSymbols = on;
                            setPrivateerGlycoSymbols(on);
                            // Through the queue, so it lands between draws rather than during one
                            await moorhenInstance.workerCommand.command(
                                { returnType: "status", command: "SetGlycoBlocksSymbolTable", commandArgs: [on ? 1 : 0] },
                                false
                            );
                            for (const molecule of store.getState().molecules.moleculeList) {
                                for (const representation of molecule.representations) {
                                    if (representation.style === "glycoBlocks") {
                                        await molecule.redrawRepresentation(representation.uniqueId);
                                    }
                                }
                            }
                        }}
                    />
                </MoorhenStack>
            </MoorhenAccordion>
            <MoorhenAccordion title="Files">
                <MoorhenStack>
                    <MoorhenToggle
                        type="switch"
                        checked={useGemmi}
                        onChange={() => {
                            dispatch(setUseGemmi(!useGemmi));
                        }}
                        label="Read/write coordinates with gemmi"
                    />
                </MoorhenStack>
            </MoorhenAccordion>
            <MoorhenAccordion title="View origin">
                <MoorhenStack>
                    <MoorhenToggle
                        type="switch"
                        checked={centreOnHighlight}
                        label="Centre on what a surface or ribbon lights"
                        tooltip="Zoomed out, centring on a surface or ribbon goes to the chain or molecule it lights. Off: the residue clicked."
                        onChange={() => {
                            meshCentringSetting.followHighlight = !centreOnHighlight;
                            setCentreOnHighlight(!centreOnHighlight);
                        }}
                    />
                    Origin: x: {origin[0].toFixed(1)} y: {origin[1].toFixed(1)} z: {origin[2].toFixed(1)}
                    <MoorhenStack card>
                        set Origin
                        <MoorhenStack direction="row" gap={2}>
                            <MoorhenNumberInput
                                value={origin[0]}
                                setValue={val => {
                                    dispatch(setOrigin([val, origin[1], origin[2]]));
                                }}
                            />
                            <MoorhenNumberInput
                                value={origin[1]}
                                setValue={val => {
                                    dispatch(setOrigin([origin[0], val, origin[2]]));
                                }}
                            />
                            <MoorhenNumberInput
                                value={origin[2]}
                                setValue={val => {
                                    dispatch(setOrigin([origin[0], origin[1], val]));
                                }}
                            />
                        </MoorhenStack>
                    </MoorhenStack>
                </MoorhenStack>
            </MoorhenAccordion>
        </MoorhenStack>
    );
};
