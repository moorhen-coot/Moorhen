import { HexColorInput, RgbColorPicker } from "react-colorful";
import { useDispatch, useSelector, useStore } from "react-redux";
import { useEffect, useRef, useState } from "react";
import { useMoorhenInstance } from "@/hooks";
import { RootState } from "@/store";
import type { ShadowMapQuality } from "../../WebGLgComponents/mgWebGLParts/framebuffers";
import { MAX_EYE_DISTANCE, MIN_EYE_DISTANCE } from "../../WebGLgComponents/mgWebGLParts/projection";
import { SCENE_LOOKS, currentLook, withLook } from "../../store/sceneLooks";
import {
    setAmbient,
    setBackgroundColor,
    setClipCap,
    setClipEnd,
    setClipStart,
    setDepthBlurDepth,
    setDepthBlurRadius,
    setDiffuse,
    setDoEdgeDetect,
    setDoPerspectiveProjection,
    setDoSSAO,
    setDoShadow,
    setShadowSoftness,
    setEdgeDetectDepthScale,
    setEdgeDetectDepthThreshold,
    setEdgeDetectNormalScale,
    setEdgeDetectNormalThreshold,
    setAutoFog,
    setAutoClip,
    setFogClipOffset,
    setFogEnd,
    setFogStart,
    setLightPosition,
    setPerspectiveEyeDistance,
    setShadowMapQuality,
    setSpecular,
    setSpecularPower,
    setSsaoBias,
    setSsaoRadius,
    setUseOffScreenBuffers,
} from "../../store/sceneSettingsSlice";
import {
    DEFAULT_REPRESENTATION_STYLES,
    type DefaultRepresentationStyle,
    applySceneSettingsSnapshot,
    setDefaultRepresentationStyle,
} from "../../store/sceneSettingsSlice";
import { isBuiltInScene } from "../../store/userScenesSlice";
import { moorhen } from "../../types/moorhen";
import { ColourRule } from "../../utils/MoorhenColourRule";
import { modalKeys } from "../../utils/enums";
import { hexToRGB, rgbToHex } from "../../utils/utils";
import { MoorhenButton, MoorhenFileInput, MoorhenSelect, MoorhenSlider, MoorhenToggle } from "../inputs";
import { MAX_SHADOW_SOFTNESS } from "../../WebGLgComponents/shadowFrustum";
import {
    DEFAULT_SKYBOX_FIELD_OF_VIEW,
    MAX_SKYBOX_FIELD_OF_VIEW,
    MIN_SKYBOX_FIELD_OF_VIEW,
    type Skybox,
    loadSkybox,
} from "../../WebGLgComponents/skybox";
import { MoorhenColorSwatch } from "../inputs/MoorhenColourPicker/MoorhenColorSwatch";
import { MoorhenStack } from "../interface-base";
import { MoorhenDraggableModalBase } from "../interface-base/ModalBase/DraggableModalBase";
import { MoorhenTooltip } from "../interface-base/Popovers/Tooltip";
import { CopySceneButton } from "../menu-system/SceneSelector/CopySceneButton";
import { ResetSceneButton } from "../menu-system/SceneSelector/ResetSceneButton";
import { SaveSceneButton } from "../menu-system/SceneSelector/SaveSceneButton";
import { MoorhenLightPosition } from "../webMG/MoorhenLightPosition";
import { MoorhenSlidersSettings } from "./MoorhenSceneSlidersModal";


const EdgeDetectPanel = () => {
    const dispatch = useDispatch();

    const doEdgeDetect = useSelector((state: moorhen.State) => state.sceneSettings.doEdgeDetect);
    const edgeDetectDepthThreshold = useSelector((state: moorhen.State) => state.sceneSettings.edgeDetectDepthThreshold);
    const edgeDetectNormalThreshold = useSelector((state: moorhen.State) => state.sceneSettings.edgeDetectNormalThreshold);
    const edgeDetectDepthScale = useSelector((state: moorhen.State) => state.sceneSettings.edgeDetectDepthScale);
    const edgeDetectNormalScale = useSelector((state: moorhen.State) => state.sceneSettings.edgeDetectNormalScale);

    return (
        <MoorhenStack direction="vertical" card={true} title="Edge detection">
            {/* All four are disabled while auto-clip is on: the camera re-derives the slab from
                zoom as part of writing its own state, so a value set here would be overwritten
                before it was drawn. A control that silently does nothing is worse than one that
                says it is unavailable. The sliders modal already disables its fog and clip
                toggles on the same condition. */}
            <MoorhenToggle
                type="switch"
                checked={doEdgeDetect}
                onChange={() => {
                    dispatch(setDoEdgeDetect(!doEdgeDetect));
                }}
                label="Active"
            />

            <MoorhenSlider
                isDisabled={!doEdgeDetect}
                minVal={0}
                maxVal={4}
                scale="linear"
                sliderTitle="Depth scale"
                value={edgeDetectDepthScale}
                setValue={val => dispatch(setEdgeDetectDepthScale(val))}
                stepButtons={1}
                decimalPlaces={0}
            />
            <MoorhenSlider
                isDisabled={!doEdgeDetect}
                minVal={0}
                maxVal={4}
                scale="linear"
                sliderTitle="Normal scale"
                value={edgeDetectNormalScale}
                setValue={val => dispatch(setEdgeDetectNormalScale(val))}
                stepButtons={1}
                decimalPlaces={0}
            />
            <MoorhenSlider
                isDisabled={!doEdgeDetect}
                minVal={0.1}
                maxVal={10.0}
                scale="linear"
                sliderTitle="Depth threshold (Å)"
                value={edgeDetectDepthThreshold}
                setValue={val => dispatch(setEdgeDetectDepthThreshold(val))}
                stepButtons={0.1}
                decimalPlaces={1}
            />
            <MoorhenSlider
                isDisabled={!doEdgeDetect}
                minVal={0.1}
                maxVal={1.0}
                scale="linear"
                sliderTitle="Normal threshold"
                value={edgeDetectNormalThreshold}
                setValue={val => dispatch(setEdgeDetectNormalThreshold(val))}
                stepButtons={0.1}
                decimalPlaces={1}
            />
        </MoorhenStack>
    );
};

const OcclusionPanel = () => {
    const dispatch = useDispatch();
    const doSSAO = useSelector((state: moorhen.State) => state.sceneSettings.doSSAO);
    const ssaoRadius = useSelector((state: moorhen.State) => state.sceneSettings.ssaoRadius);
    const ssaoBias = useSelector((state: moorhen.State) => state.sceneSettings.ssaoBias);

    return (
        <MoorhenStack direction="vertical" card={true} title="Ambient occlusion">
            <MoorhenToggle
                type="switch"
                checked={doSSAO}
                onChange={() => {
                    dispatch(setDoSSAO(!doSSAO));
                }}
                label="Active"
            />

            <MoorhenSlider
                minVal={0.0}
                maxVal={10.0}
                scale="linear"
                isDisabled={!doSSAO}
                sliderTitle="Occlusion radius (Å)"
                value={ssaoRadius}
                setValue={val => dispatch(setSsaoRadius(val))}
                stepButtons={0.5}
                decimalPlaces={1}
            />
            <MoorhenSlider
                minVal={0.0}
                maxVal={4.0}
                scale="linear"
                isDisabled={!doSSAO}
                sliderTitle="Occlusion strength"
                value={ssaoBias}
                setValue={val => dispatch(setSsaoBias(val))}
                stepButtons={0.1}
                decimalPlaces={1}
            />
        </MoorhenStack>
    );
};

const PerspectivePanel = () => {
    const dispatch = useDispatch();
    const doPerspectiveProjection = useSelector((state: moorhen.State) => state.sceneSettings.doPerspectiveProjection);
    const fogClipOffset = useSelector((state: moorhen.State) => state.sceneSettings.fogClipOffset);

    return (
        <MoorhenStack direction="vertical" card={true} title="Perspective projection">
            <MoorhenToggle
                type="switch"
                checked={doPerspectiveProjection}
                onChange={() => {
                    dispatch(setDoPerspectiveProjection(!doPerspectiveProjection));
                }}
                label="Active"
            />

            <MoorhenSlider
                minVal={MIN_EYE_DISTANCE}
                maxVal={MAX_EYE_DISTANCE}
                scale="linear"
                isDisabled={!doPerspectiveProjection}
                sliderTitle="Eye distance (Å) — closer converges more"
                value={fogClipOffset}
                setValue={val => dispatch(setPerspectiveEyeDistance(val))}
                stepButtons={25}
                decimalPlaces={0}
            />
        </MoorhenStack>
    );
};

const BackgroundColorPanel = () => {
    const backgroundColor = useSelector((state: moorhen.State) => state.sceneSettings.backgroundColor);
    const dispatch = useDispatch();

    const [innerBackgroundColor, setInnerBackgroundColor] = useState<{ r: number; g: number; b: number }>({
        r: 255 * backgroundColor[0],
        g: 255 * backgroundColor[1],
        b: 255 * backgroundColor[2],
    });

    useEffect(() => {
        try {
            if (
                JSON.stringify(backgroundColor) !==
                JSON.stringify([
                    innerBackgroundColor.r / 255,
                    innerBackgroundColor.g / 255,
                    innerBackgroundColor.b / 255,
                    backgroundColor[3],
                ])
            ) {
                dispatch(
                    setBackgroundColor([
                        innerBackgroundColor.r / 255,
                        innerBackgroundColor.g / 255,
                        innerBackgroundColor.b / 255,
                        backgroundColor[3],
                    ])
                );
            }
        } catch (err) {
            console.log(err);
        }
    }, [innerBackgroundColor]);

    const handleCircleClick = (col: string) => {
        try {
            const color = hexToRGB(col);
            setInnerBackgroundColor({ r: color[0], g: color[1], b: color[2] });
        } catch (err) {
            console.log("err", err);
        }
    };

    const handleColorChange = (color: { r: number; g: number; b: number }) => {
        try {
            setInnerBackgroundColor(color);
        } catch (err) {
            console.log("err", err);
        }
    };

    const swatchCols = ["#000000", "#5c5c5c", "#8a8a8a", "#cccccc", "#ffffff"];
    return (
        <MoorhenStack direction="vertical" card={true} title="Background Colour">
            <div style={{ padding: 0, margin: 0, justifyContent: "center", display: "flex" }}>
                <RgbColorPicker color={innerBackgroundColor} onChange={handleColorChange} />
            </div>
            <div style={{ display: "flex", justifyContent: "center" }}>
                <div
                    style={{
                        width: "11rem",
                        padding: "0.5rem",
                        margin: "0.15rem",
                        justifyContent: "center",
                        display: "flex",
                        backgroundColor: "#e3e1e1",
                        borderRadius: "8px",
                    }}
                >
                    <MoorhenColorSwatch cols={swatchCols} size={20} columns={5} onClick={handleCircleClick} />
                </div>
            </div>
            <div style={{ padding: 0, margin: 0, justifyContent: "center", display: "flex" }}>
                <div className="moorhen-hex-input-decorator">#</div>
                <HexColorInput
                    className="moorhen-hex-input"
                    color={rgbToHex(innerBackgroundColor.r, innerBackgroundColor.g, innerBackgroundColor.b)}
                    onChange={hex => {
                        const [r, g, b, _a] = ColourRule.parseHexToRgba(hex);
                        handleColorChange({ r, g, b });
                    }}
                />
            </div>
        </MoorhenStack>
    );
};

/** What the skybox card needs of the main view (MGWebGL). */
interface SkyboxView {
    skybox?: Skybox | null;
    skyboxFieldOfView?: number;
    setSkybox(skybox: Skybox | null): void;
    setSkyboxFieldOfView(degrees: number): void;
}

/**
 * A cube-map sky behind the scene, from an image of the cube's faces in a cross (4:3 horizontal or
 * 3:4 vertical). Kept on the view itself, not in the store: it is an image, not a setting, and is
 * not saved with scenes or preferences (yet).
 */
const SkyboxPanel = () => {
    const moorhenInstance = useMoorhenInstance();
    const view = (): SkyboxView | null =>
        (moorhenInstance.getVideoRecorderRef()?.current?.glRef?.current as unknown as SkyboxView | undefined) ?? null;

    const [name, setName] = useState<string | null>(() => view()?.skybox?.name ?? null);
    const [fieldOfView, setFieldOfView] = useState<number>(() => view()?.skyboxFieldOfView ?? DEFAULT_SKYBOX_FIELD_OF_VIEW);
    const [loading, setLoading] = useState<boolean>(false);
    const [error, setError] = useState<string | null>(null);

    const handleFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
        const file = e.target.files?.[0];
        if (!file) return;
        setLoading(true);
        try {
            const skybox = await loadSkybox(file, file.name);
            const target = view();
            if (!target) {
                skybox.image.close();
                throw new Error("There is no view to draw the sky in");
            }
            target.setSkybox(skybox);
            setName(skybox.name);
            setError(null);
        } catch (err) {
            setError(err instanceof Error ? err.message : String(err));
        } finally {
            setLoading(false);
            // So that choosing the same file again loads it again.
            e.target.value = "";
        }
    };

    const handleRemove = () => {
        view()?.setSkybox(null);
        setName(null);
        setError(null);
    };

    return (
        <MoorhenStack direction="vertical" card={true} title="Skybox">
            <MoorhenFileInput
                label="Cube map (cross)"
                extraTooltip="An image of the six faces of a cube laid out as a cross: 4:3 (horizontal) or 3:4 (vertical). It is drawn behind the scene in place of the background colour, and turns with the view."
                accept="image/*"
                onChange={handleFile}
                isLoading={loading}
            />
            {error && <div style={{ color: "var(--moorhen-danger, #c0392b)", fontSize: "0.85rem" }}>{error}</div>}
            <MoorhenSlider
                minVal={MIN_SKYBOX_FIELD_OF_VIEW}
                maxVal={MAX_SKYBOX_FIELD_OF_VIEW}
                scale="linear"
                isDisabled={!name}
                sliderTitle="Field of view (°)"
                value={fieldOfView}
                setValue={val => {
                    setFieldOfView(val);
                    view()?.setSkyboxFieldOfView(val);
                }}
                stepButtons={5}
                decimalPlaces={0}
            />
            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: "0.5rem" }}>
                <span style={{ overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{name ?? "No skybox"}</span>
                <MoorhenButton variant="secondary" onClick={handleRemove} disabled={!name}>
                    Remove
                </MoorhenButton>
            </div>
        </MoorhenStack>
    );
};

const DepthBlurPanel = () => {
    const dispatch = useDispatch();
    const useOffScreenBuffers = useSelector((state: moorhen.State) => state.sceneSettings.useOffScreenBuffers);
    const depthBlurDepth = useSelector((state: moorhen.State) => state.sceneSettings.depthBlurDepth);
    const depthBlurRadius = useSelector((state: moorhen.State) => state.sceneSettings.depthBlurRadius);

    return (
        <MoorhenStack direction="vertical" card={true} title="Depth blur">
            <MoorhenToggle
                type="switch"
                checked={useOffScreenBuffers}
                onChange={() => {
                    dispatch(setUseOffScreenBuffers(!useOffScreenBuffers));
                }}
                label="Active"
            />

            <MoorhenSlider
                isDisabled={!useOffScreenBuffers}
                minVal={-100.0}
                maxVal={100.0}
                scale="linear"
                sliderTitle="Blur beyond (Å from centre)"
                value={depthBlurDepth}
                setValue={val => dispatch(setDepthBlurDepth(val))}
                stepButtons={1}
                decimalPlaces={1}
            />
            <MoorhenSlider
                isDisabled={!useOffScreenBuffers}
                minVal={2}
                maxVal={16}
                scale="linear"
                sliderTitle="Blur radius"
                value={depthBlurRadius}
                setValue={val => dispatch(setDepthBlurRadius(val))}
                stepButtons={1}
                decimalPlaces={0}
            />
        </MoorhenStack>
    );
};

const ClipFogPanel = () => {
    const dispatch = useDispatch();
    const fogClipOffset = useSelector((state: moorhen.State) => state.sceneSettings.fogClipOffset);
    const gl_fog_start = useSelector((state: moorhen.State) => state.sceneSettings.fogStart);
    const gl_fog_end = useSelector((state: moorhen.State) => state.sceneSettings.fogEnd);
    const clipStart = useSelector((state: moorhen.State) => state.sceneSettings.clipStart);
    const clipEnd = useSelector((state: moorhen.State) => state.sceneSettings.clipEnd);

    const clipCap = useSelector((state: moorhen.State) => state.sceneSettings.clipCap);
    const autoFog = useSelector((state: RootState) => state.sceneSettings.autoFog);
    const autoClip = useSelector((state: RootState) => state.sceneSettings.autoClip);

    return (
        <MoorhenStack direction="vertical" card={true} title="Clipping and fog">
            <MoorhenSlider
                minVal={0.1}
                maxVal={1000}
                scale="log"
                sliderTitle="Front clip"
                value={clipStart}
                setValue={newValue => {
                    dispatch(setClipStart(newValue));
                }}
                decimalPlaces={2}
            />
            <MoorhenSlider
                minVal={0.1}
                maxVal={1000}
                scale="log"
                sliderTitle="Back clip"
                value={clipEnd}
                setValue={newValue => {
                    dispatch(setClipEnd(newValue));
                }}
                decimalPlaces={2}
            />
            <MoorhenSlider
                minVal={0.1}
                maxVal={1000}
                scale="log"
                sliderTitle="Front zFog"
                value={fogClipOffset - gl_fog_start}
                setValue={newValue => {
                    dispatch(setFogStart(fogClipOffset - newValue));
                }}
                decimalPlaces={2}
            />
            <MoorhenSlider
                minVal={0.1}
                maxVal={1000}
                scale="log"
                sliderTitle="Back zFog"
                value={gl_fog_end - fogClipOffset}
                setValue={newValue => {
                    dispatch(setFogEnd(newValue + fogClipOffset));
                }}
                decimalPlaces={2}
            />

            <MoorhenToggle
                type="switch"
                checked={autoFog}
                onChange={() => dispatch(setAutoFog(!autoFog))}
                label="Auto fog (follows the zoom)"
            />
            <MoorhenToggle
                type="switch"
                checked={autoClip}
                onChange={() => dispatch(setAutoClip(!autoClip))}
                label="Auto clip (follows the zoom)"
            />

            <MoorhenToggle
                type="switch"
                checked={clipCap}
                onChange={() => {
                    dispatch(setClipCap(!clipCap));
                }}
                label="'Clip-cap' perfect spheres"
            />
        </MoorhenStack>
    );
};

const LightingPanel = () => {
    const lightPosition = useSelector((state: moorhen.State) => state.sceneSettings.lightPosition);
    const ambient = useSelector((state: moorhen.State) => state.sceneSettings.ambient);
    const specular = useSelector((state: moorhen.State) => state.sceneSettings.specular);
    const diffuse = useSelector((state: moorhen.State) => state.sceneSettings.diffuse);
    const specularPower = useSelector((state: moorhen.State) => state.sceneSettings.specularPower);

    const doShadow = useSelector((state: moorhen.State) => state.sceneSettings.doShadow);
    const shadowMapQuality = useSelector((state: moorhen.State) => state.sceneSettings.shadowMapQuality);
    const shadowSoftness = useSelector((state: moorhen.State) => state.sceneSettings.shadowSoftness);

    const dispatch = useDispatch();

    return (
        <MoorhenStack direction="vertical" card={true} title="Lighting">
            <MoorhenSlider
                minVal={0.0}
                maxVal={1.0}
                scale="linear"
                sliderTitle="Diffuse"
                value={diffuse[0]}
                setValue={newValue => {
                    dispatch(setDiffuse([newValue, newValue, newValue, 1.0]));
                }}
                stepButtons={0.01}
                decimalPlaces={2}
            />
            <MoorhenSlider
                minVal={0.0}
                maxVal={1.0}
                scale="linear"
                sliderTitle="Specular"
                value={specular[0]}
                setValue={newValue => {
                    dispatch(setSpecular([newValue, newValue, newValue, 1.0]));
                }}
                stepButtons={0.01}
                decimalPlaces={2}
            />
            <MoorhenSlider
                minVal={0.0}
                maxVal={1.0}
                scale="linear"
                sliderTitle="Ambient"
                value={ambient[0]}
                setValue={newValue => {
                    dispatch(setAmbient([newValue, newValue, newValue, 1.0]));
                }}
                stepButtons={0.01}
                decimalPlaces={2}
            />
            <MoorhenSlider
                minVal={1.0}
                maxVal={600.0}
                scale="linear"
                sliderTitle="Specular power"
                value={specularPower}
                setValue={newValue => {
                    dispatch(setSpecularPower(newValue));
                }}
                stepButtons={1}
                decimalPlaces={0}
            />
            <MoorhenStack align="center">
                <MoorhenLightPosition
                    initialValue={lightPosition}
                    setExternalValue={(newValues: [number, number, number]) => {
                        dispatch(setLightPosition([newValues[0], -newValues[1], newValues[2], 1.0]));
                    }}
                />
            </MoorhenStack>
            <MoorhenToggle
                type="switch"
                checked={doShadow}
                onChange={() => {
                    dispatch(setDoShadow(!doShadow));
                }}
                label="Shadows"
            />
            {/* Only when there are shadows to resolve. Measured costs are in SHADOW_MAP_TEXELS;
                briefly, "nice" is nearly free and "smooth" roughly doubles the frame's GPU time
                on a large structure. */}
            {doShadow && (
                <MoorhenSelect
                    label="Shadow quality"
                    value={shadowMapQuality}
                    onChange={event => dispatch(setShadowMapQuality(event.target.value as ShadowMapQuality))}
                >
                    <option value="coarse">Coarse</option>
                    <option value="nice">Nice</option>
                    <option value="smooth">Smooth</option>
                </MoorhenSelect>
            )}
            {/* Penumbra radius in angstrom, the same at every zoom and quality. 0 is a hard edge. */}
            {doShadow && (
                <MoorhenSlider
                    minVal={0}
                    maxVal={MAX_SHADOW_SOFTNESS}
                    scale="linear"
                    sliderTitle="Shadow softness (Å)"
                    value={Math.min(shadowSoftness, MAX_SHADOW_SOFTNESS)}
                    setValue={val => dispatch(setShadowSoftness(val))}
                    stepButtons={0.05}
                    decimalPlaces={2}
                />
            )}
        </MoorhenStack>
    );
};

/** How the scene shown draws molecules it has not seen (a scene setting: each scene has its own) */
const DEFAULT_STYLE_LABELS: Record<DefaultRepresentationStyle, string> = {
    "ribbons-and-ligands": "Ribbons and ligands",
    "ribbons-and-side-chains": "Ribbons and side chains",
    "site-and-ribbons": "Ribbons and binding sites",
    CBs: "Bonds",
    CAs: "C-alpha trace",
    CRs: "Ribbons",
};

const DefaultRepresentationSelect = () => {
    const dispatch = useDispatch();
    const style = useSelector((state: RootState) => state.sceneSettings.defaultRepresentationStyle);
    return (
        <MoorhenSelect
            label="New molecules shown as"
            // Wrap so the label folds above the list when the panel is narrow
            style={{ flexWrap: "wrap", rowGap: "0.2rem" }}
            value={style}
            onChange={event => dispatch(setDefaultRepresentationStyle(event.target.value as DefaultRepresentationStyle))}
        >
            {DEFAULT_REPRESENTATION_STYLES.map(item => (
                <option key={item} value={item}>
                    {DEFAULT_STYLE_LABELS[item]}
                </option>
            ))}
        </MoorhenSelect>
    );
};

/** Ready-made looks (lighting and effects) for the scene shown: the one its settings match shows as selected */
const SceneLooks = () => {
    const dispatch = useDispatch();
    const store = useStore<RootState>();
    const isLocked = useSelector((state: RootState) => state.userScenes.isSceneChanging || state.movie.isPlaying);
    const selectedLook = useSelector((state: RootState) => currentLook(state.sceneSettings)?.id);

    return (
        <MoorhenStack card title="Look" aria-label="Look" direction="line" style={{ flexWrap: "wrap" }}>
            {SCENE_LOOKS.map(look => (
                <MoorhenButton
                    key={look.id}
                    tooltip={look.description}
                    type="toggle"
                    variant="small"
                    checked={look.id === selectedLook}
                    aria-pressed={look.id === selectedLook}
                    disabled={isLocked}
                    onClick={() => dispatch(applySceneSettingsSnapshot(withLook(store.getState().sceneSettings, look)))}
                >
                    {look.label}
                </MoorhenButton>
            ))}
        </MoorhenStack>
    );
};

/** Which scene these settings belong to, a way to switch, and saving / resetting its settings */
const CurrentScenePanel = () => {
    const moorhenInstance = useMoorhenInstance();
    const scenes = useSelector((state: RootState) => state.userScenes.scenes);
    const snapshots = useSelector((state: RootState) => state.userScenes.snapshots);
    const selectedScene = useSelector((state: RootState) => state.userScenes.selectedScene);
    const isLocked = useSelector((state: RootState) => state.userScenes.isSceneChanging || state.movie.isPlaying);
    const isSnapshot = snapshots.some(snapshot => snapshot.id === selectedScene);
    const isBuiltIn = isBuiltInScene(selectedScene);

    return (
        <MoorhenStack card title="Scene" gap="0.5rem">
            {/* The one row in the card: the scene list with its buttons beside it */}
            <MoorhenStack direction="line" align="center" gap="0.5rem" style={{ flexWrap: "wrap", minWidth: 0 }}>
                <MoorhenSelect
                    label="Scene"
                    value={selectedScene}
                    disabled={isLocked}
                    onChange={event => moorhenInstance.userScene.select(event.target.value)}
                >
                    <optgroup label="Scenes">
                        {scenes.map(scene => (
                            <option key={scene.id} value={scene.id}>
                                {scene.name}
                            </option>
                        ))}
                    </optgroup>
                    {snapshots.length > 0 && (
                        <optgroup label="Snapshots">
                            {snapshots.map(snapshot => (
                                <option key={snapshot.id} value={snapshot.id}>
                                    {snapshot.name}
                                </option>
                            ))}
                        </optgroup>
                    )}
                </MoorhenSelect>
                {/* The same controls as the scene's row in the scene selector */}
                {!isSnapshot && isBuiltIn && <SaveSceneButton sceneId={selectedScene} iconOnly={true} />}
                {!isSnapshot && <CopySceneButton sceneId={selectedScene} />}
                {!isSnapshot && isBuiltIn && <ResetSceneButton sceneId={selectedScene} />}
            </MoorhenStack>
            <DefaultRepresentationSelect />
            {isSnapshot && (
                <div style={{ fontSize: "0.85rem", opacity: 0.8 }}>
                    Snapshots cannot be changed: changes made here are not kept, unless you create a new scene or snapshot.
                </div>
            )}
        </MoorhenStack>
    );
};

/** All the cards in one column, each a direct child so they share the same gap */
export const MoorhenSceneSettings = () => {
    const isWebGL2 = useSelector((state: moorhen.State) => state.glRef.isWebGL2);
    const [newSlidersMode, setNewSlidersMode] = useState<boolean>(true);
    return (
        <MoorhenStack direction="vertical" gap="0.6rem">
            <CurrentScenePanel />
            {/* <MoorhenToggle
                label="Use new fog/clip/blur sliders"
                checked={newSlidersMode}
                onChange={() => setNewSlidersMode(!newSlidersMode)}
            /> */}
            <SceneLooks />
            {newSlidersMode && <MoorhenSlidersSettings stackDirection="vertical" />}
            {!newSlidersMode && <ClipFogPanel />}
            <BackgroundColorPanel />
            <SkyboxPanel />
            <EdgeDetectPanel />
            <LightingPanel />
            {isWebGL2 && !newSlidersMode && <DepthBlurPanel />}
            <OcclusionPanel />
            <PerspectivePanel />
        </MoorhenStack>
    );
};

export const MoorhenSceneSettingsModal = () => {
    return (
        <MoorhenDraggableModalBase
            modalId={modalKeys.SCENE_SETTINGS}
            headerTitle="Scene settings"
            enforceMaxBodyDimensions={true}
            body={<MoorhenSceneSettings />}
            footer={null}
        />
    );
};
