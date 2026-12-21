/* Main entry point */
// @ts-strict
import "./reactVersionCheck";

export { ErrorBoundary } from "./ErrorBoundary";
export { MoorhenApp } from "./components/MoorhenApp";
export type { MoorhenReduxStoreType } from "@/store";
export { MoorhenProvider } from "./components/MoorhenProvider";
export { MoorhenContainer } from "./components/container/MainContainer";
export type { ContainerProps } from "./components/container/MainContainer";
export type { MoorhenPanel } from "./components/panels";
export { MoorhenDraggableModalBase } from "./components/interface-base/ModalBase/DraggableModalBase";
export { MoorhenQuerySequenceModal } from "./components/modal/MoorhenQuerySequenceModal";
export { ColourRule } from "./utils/MoorhenColourRule";
export { chainColourRule, chainColoursOfData, chainGroupsBySequence } from "./utils/chainColours";
export type { ChainColour } from "./utils/chainColours";
export { COLOUR_PALETTES, colourPalette, cootChainColours, paletteColours } from "./utils/colourPalettes";
export type { ColourPalette } from "./utils/colourPalettes";
export { MoleculeRepresentation } from "./utils/Representation/MoorhenMoleculeRepresentation";
export { MoorhenMolecule } from "./utils/MoorhenMolecule";
export { MoorhenMap } from "./utils/MoorhenMap";
export { getMultiColourRuleArgs } from "./utils/utils";
export { SECONDARY_STRUCTURE_COLOUR_PRESETS, defaultSecondaryStructureColours } from "./utils/secondaryStructure/secondaryStructureColours";
export type { SecondaryStructureColours } from "./utils/secondaryStructure/secondaryStructureColours";
export { CommandCentre } from "./InstanceManager/CommandCentre";
export { WorkerWrapper, CootCommandWrapper } from "./InstanceManager/CommandCentre/WorkerWrapper";
export { CootCommandError, CommandSquashedError, throwIfCootFailed } from "./InstanceManager/CommandCentre/CootCommandError";
export { MoorhenTimeCapsule } from "./utils/MoorhenTimeCapsule";
export { MoorhenMoleculeSelect } from "./components/inputs";
export { MoorhenMapSelect } from "./components/inputs/Selector/MoorhenMapSelect";
export { MoorhenReflectionDataSelect, reflectionDataResolution } from "./components/inputs/Selector/MoorhenReflectionDataSelect";
export type { MoorhenReflectionDataSelectProps } from "./components/inputs/Selector/MoorhenReflectionDataSelect";
export { MoorhenSlider } from "./components/inputs";
export { FetchOnlineSources } from "./components/menu-item";
export { MoorhenRamachandran } from "./components/validation-tools/MoorhenRamachandran";
export { MoorhenLigandValidation } from "./components/validation-tools/MoorhenLigandValidation";
export { MoorhenCarbohydrateValidation } from "./components/validation-tools/MoorhenCarbohydrateValidation";
export { MoorhenDifferenceMapPeaks } from "./components/validation-tools/MoorhenDifferenceMapPeaks";
export { MoorhenFillMissingAtoms } from "./components/validation-tools/MoorhenFillMissingAtoms";
export { MoorhenJsonValidation } from "./components/validation-tools/MoorhenJsonValidation";
export { MoorhenMMRRCCPlot } from "./components/validation-tools/MoorhenMMRRCCPlot";
export { MoorhenPepflipsDifferenceMap } from "./components/validation-tools/MoorhenPepflipsDifferenceMap";
export { MoorhenQScore } from "./components/validation-tools/MoorhenQScore";
export { MoorhenUnmodelledBlobs } from "./components/validation-tools/MoorhenUnmodelledBlobs";
export { MoorhenValidation } from "./components/validation-tools/MoorhenValidation";
export { MoorhenWaterValidation } from "./components/validation-tools/MoorhenWaterValidation";
export { autoOpenFiles } from "./utils/FileLoading";
export { MoorhenInstance, MoorhenInstanceProvider } from "./InstanceManager";
export type { LoadFilesResult, LoadFileFrom, LoadFileInput, LoadFileOptions, LoadFileSource, SaveFormat } from "./InstanceManager/MoorhenInstance";
export type { MtzMapRequest } from "./utils/MtzLoading";
export type { ReflectionData, ReflectionDataRegistry } from "./InstanceManager/ReflectionData";
export type { StructureStepLabel } from "./utils/MoorhenMolecule";
export type { BatchLigandSource, BatchLoadLigandsOptions, BatchLoadLigandsResult } from "./utils/BatchLigandLoading";
export { MoorhenMenuSystem } from "./components/menu-system/MenuSystem";
export { MoorhenUiExtensions } from "./InstanceManager/UiExtensions";
export type { ModalExtension, SlotModalExtension, ComponentModalExtension, SidePanelExtension, SlotSidePanelExtension, ContentSidePanelExtension } from "./InstanceManager/UiExtensions";
export { MoorhenPlugins, MoorhenPlugin } from "./InstanceManager/Plugins";
export type { MoorhenPluginInfo, MoorhenPluginCitation } from "./InstanceManager/Plugins";
export { reducers as MoorhenStoreReducers } from "./store/MoorhenReduxStore";
export type { RootState } from "./store/MoorhenReduxStore" ;
export { useCommandCentre, useCommandAndCapsule, useMoorhenInstance } from '@/InstanceManager';
export { Preferences as MoorhenPreferences } from '@/InstanceManager/Preferences/MoorhenPreferences';
export { createMoorhenStore } from "@/store/MoorhenReduxStore";

// Types referenced by the exported API. These are re-exported so
// that the API reference (TypeDoc) documents them and can link to them.
export type { ValidationData, ResidueValidationData, CootValidationData, CootContactAtom, MergedMolecule, SelectionHBond, SaltBridge, XhpiInteraction, WorkerCommandOptions, MapContourMesh, MapContourMeshType } from "./InstanceManager/CommandCentre/WorkerWrapper";
export type { WorkerResponse, WorkerMessage, cootCommandKwargs } from "./InstanceManager/CommandCentre/MoorhenCommandCentre";
export type { CreateRepresentationParams, PublicRepresentationStyles } from "./utils/Representation/RepresentationBuilder";
export type { PictureWizardType } from "./utils/Representation/PictureWizard";
export type { backupSession, backupKey } from "./utils/MoorhenTimeCapsule";
export type { LigandInfo, NEFRestraint, Sequence } from "./utils/MoorhenMolecule";
export type { PreferencesValues } from "./InstanceManager/Preferences/PreferencesList";
export type { MoorhenSVG } from "./components/icons/moorhen_icons";
export type { ScreenRecorder } from "./utils/MoorhenScreenRecorder";

// Menu system configuration
export type { BaseMenuItem, MenuItemPopover, MenuItemShowModal, MenuItemShowSidePanel, MenuItemDispatch, MenuItemCustomJSX, MenuItemHTMLSlot, MenuItemSubMenu, PreferenceSwitch, Separator } from "./components/menu-system/subMenuConfig";
export type { Icon, MainMenuMap } from "./components/menu-system/mainMenuConfig";
// Component props
export type { MoorhenSliderProps } from "./components/inputs/MoorhenSlider/MoorhenSlider";
export type { MoorhenRamachandranProps } from "./components/validation-tools/MoorhenRamachandran";
export type { MoorhenDraggableModalBaseProps } from "./components/interface-base/ModalBase/DraggableModalBase";
export type { MoorhenInstanceProviderProps } from "./InstanceManager/MoorhenInstanceContext";
export type { MoorhenMapSelectPropsType, MoorhenMapSelectPropsUIDType } from "./components/inputs/Selector/MoorhenMapSelect";
export type { MoorhenMoleculeSelectMolNoType, MoorhenMoleculeSelectUIDType } from "./components/inputs/Selector/MoleculeSelector";
export type { ErrorBoundaryPropsType } from "./ErrorBoundary";
// Panel / UI ids and options
export type { BottomPanelIDs } from "./components/panels/BottomPanels/BottomPanelsList";
export type { SidePanelIDs } from "./components/panels/SidePanels/SidePanelList";
export type { SequenceViewerOption } from "./components/panels/BottomPanels/SequenceViewerPanel/SequenceViewerPanel";
export type { ValidationOption } from "./components/panels/BottomPanels/SequenceViewerPanel/ValidationPanel";
export type { ShownControl } from "./components/snack-bars/PopupControls/PopupControlList";
// Modals
export type { ModalKey, BuiltInModalKey, ModalComponentProps } from "./components/interface-base/ModalBase/ModalsContainer";
export type { ModalCall } from "./store/modalsSlice";
// Representation
export type { RepresentationStyles, m2tParameters, residueEnvironmentOptions, gaussianSurfSettings } from "./utils/Representation/MoorhenMoleculeRepresentation";
export type { BuildRepresentationParams } from "./utils/Representation/RepresentationBuilder";
export type { MapRepresentationData, MapRepresentationChanges, MapStyle, MapDrawMode, MapColour, MapSliceSettings } from "./utils/Representation/mapRepresentationData";
export type { MapRepresentationApi, MapRepresentationParams, MapRepresentationPresetId } from "./InstanceManager/mapRepresentationApi";
// Colour, map, molecule, preferences, history
export type { ColourRuleType, ColourRulePropertyType } from "./utils/MoorhenColourRule";
export type { MRCHeaderJson, MTZHeaderJson } from "./utils/mapHeaders";
export type { BasicMapHeaderInfo, mapHeaderInfo } from "./utils/MoorhenMap";
export type { ChemShift, ResidueInfo } from "./utils/MoorhenMolecule";
export type { PreferenceDefaultValue, PreferenceLabel } from "./InstanceManager/Preferences/PreferencesList";
export type { HistoryEntry } from "./utils/MoorhenHistory";
export type { WorkerResult } from "./InstanceManager/CommandCentre/MoorhenCommandCentre";
export type { ImageFrac2D } from "./utils/MoorhenScreenRecorder";
export type { MoorhenAnnotation, AnnotationPositionMode } from "./store/annotationsSlice";
export type { MoorhenTextStyle } from "./utils/textStyle";

// Export Redux store actions are auto-generated by scripts/CreateStoreExport.py

// do not edit below this line it will be overwritten by scripts/CreateStoreExport.py
export { setMenuSetting, resetMenuSetting, resetMenu, setEnableTimeCapsule, setMakeBackups, setMaxBackupCount, setModificationCountBackupThreshold, resetBackupSettings, setValidationJson, resetLhasaSettings, addRdkitMoleculePickle, removeRdkitMoleculePickle, emptyRdkitMoleculePickleList, setConnectedMolecule, enableUpdatingMaps, disableUpdatingMaps, setReflectionMap, setFoFcMap, setTwoFoFcMap, setReflectionMapMolNo, overwriteMapUpdatingScores, setCurrentScores, setConnectedMoleculeMolNo, setFoFcMapMolNo, setTwoFoFcMapMolNo, removeMapUpdatingScore, setShowScoresToast, addMapUpdatingScore, triggerUpdate, resetMoleculeMapUpdates, setContourWheelSensitivityFactor, setZoomWheelSensitivityFactor, setMouseSensitivity, resetDefaultMouseSettings, setMrParseModels, setTargetSequence, setAfJson, setEsmJson, setHomologsJson, setAfSortField, setHomologsSortField, setAfSortReversed, setHomologsSortReversed, setAFDisplaySettings, setHomologsDisplaySettings, setIsInSharedSession, setSharedSessionToken, setShowSharedSessionManager, resetSharedSession, setShowShortcutToast, setShortcutOnHoveredAtom, setShortCuts, resetShortcutSettings, resetSliceNDiceSlice, setPaeFileIsUploaded, setThresholdType, setMoleculeBfactors, setSlicingResults, setMoleculeMaxBfactor, setMoleculeMinBfactor, setBFactorThreshold, setNClusters, setClusteringType, setPAEFileContents, showModal, hideModal, focusOnModal, unFocusModal, resetActiveModals, addMap, removeMap, emptyMaps, addMapList, setSeqViewerOption, setValidationOption, setValidationGradient, setShownBottomPanel, setRequestDrawScene, setCameraSnap, setDrawsThrottled, setIsWebGL2, setActiveMolecule, setQuat, setCursorPosition, setShortCutHelp, setDraggableMolecule, triggerRedrawEnv, triggerClearLabels, setGLCtx, setDisplayBuffers, setHoverSize, setLabelBuffers, setTexturedShapes, setRttFramebufferSize, setCanvasSize, setElementsIndicesRestrict, addMolecule, removeMolecule, emptyMolecules, addMoleculeList, setMoleculeRecords, removeMoleculeRecord, addGeneralRepresentation, setMoleculesVisible, showMolecule, hideMolecule, addCustomRepresentation, addCustomRepresentationList, removeCustomRepresentation, removeGeneralRepresentation, setDefaultMapSamplingRate, setDefaultMapLitLines, setMapLineWidth, setDefaultMapSurface, setReContourMapOnlyOnMouseUp, resetMapContourSettings, addMapRepresentation, removeMapRepresentation, removeMapRepresentationsOfMap, emptyMapRepresentations, replaceMapRepresentationsOfMaps, setMapRepresentation, setMapRepresentationAlpha, setMapRepresentationRadius, setMapRepresentationSlice, setMapVisible, shiftMapRepresentationLevels, changeMapRepresentationRadii, setPrimaryMapRepresentation, setPrimaryMapRepresentationAlpha, setPrimaryMapRepresentationRadius, addDictionaries, emptyDictionaries, setCursorStyle, setEnableAtomHovering, setHoveredAtom, setHoveredSection, resetHoveringStates, linkMap, unlinkMap, setMapLinks, setMapScroll, setScrollMaps, setAnimateRefine, setEnableRefineAfterMod, setUseRamaRefinementRestraints, setuseTorsionRefinementRestraints, resetRefinementSettings, addAnnotation, addAnnotations, updateAnnotation, removeAnnotationById, removeAnnotationsByTag, emptyAnnotations, setSelectedThreeDObject, setSelected2DObject, setEdit2DPoints, setMovingMapSlice, setActiveMap, setRefinementMap, setMapMultiRepresentation, setViewOnly, setTheme, setIsDraggingAtoms, setAppTittle, setUserPreferencesMounted, setDevMode, setCootInitialized, setStopResidueSelection, setStartResidueSelection, clearResidueSelection, setMoleculeResidueSelection, setResidueSelection, setCidResidueSelection, setIsRotatingAtoms, setIsChangingRotamers, toggleCootCommandExit, toggleCootCommandStart, setIsAnimatingTrajectory, resetGeneralStates, setIsShowingTomograms, setJobProgress, setLigandBatchLoading, setDefaultExpandDisplayCards, setTransparentModalsOnMouseOut, setUseGemmi, setUseSmoothSurface, setUseAnalyticSurface, setGlycoBlocksPrivateerSymbols, setShowHoverInfo, setAllowScripting, setAllowAddNewFittedLigand, setAllowMergeFittedLigand, setDisableFileUpload, setBusy, setTimeCapsuleBusy, setGlobalInstanceReady, setSearchBarActive, setMainMenuOpen, setSceneSelectorOpen, setShortCutsBlocked, setShownSidePanel, addSidePanelTab, removeSidePanelTab, setSidePanelWidth, setBottomPanelHeight, setShownControl, lockControls, unlockControls, pauseClickAwayListener, resumeClickAwayListener, showErrorReport, dismissErrorReport, emptyAvailableFonts, addAvailableFontList, setAtomLabelDepthMode, setGLLabelsFontFamily, setGLLabelsFontSize, setAtomLabelDefaults, resetLabelSettings, addImageOverlay, addTextOverlay, addSvgPathOverlay, addFracPathOverlay, emptyOverlays, addCallback, addLatexOverlay, removeImageOverlay, removeLatexOverlay, removeTextOverlay, removeSvgPathOverlay, removeFracPathOverlay, addShapeOverlay, removeShapeOverlay, updateOverlay, reorderOverlay, setOverlayDrawOrder, addObject, removeObject, removeObjectById, removeObjectsByTag, updateObject, emptyObjects, setObjectVisible, addVector, removeVector, emptyVectors, addVectors, removeVectors, removeVectorsMatchingIDString, removeVectorsByTag, removeVectorById, removeVectorsByIds, setVectorVisible, updateVector, enqueueSnackbar, closeSnackbar, closeSnackbarByTag, clearSnackbar, setOrigin, setDrawCrosshairs, setDrawScaleBar, setDrawFPS, setDrawMissingLoops, setDefaultBondSmoothness, setDoSSAO, setSsaoRadius, setSsaoBias, setAutoFog, setAutoClip, setDoFog, setDoClip, setDefaultRepresentationStyle, setDefaultCrystalMapRepresentation, setDefaultEMMapRepresentation, setDefaultEMMapDrawMode, setDefaultCrystalMapVisible, setDefaultEMMapVisible, setClipCap, resetSceneSettings, setEdgeDetectNormalScale, setDoPencil, setPencilStrength, setPencilStrokeSize, setPencilShading, setPencilOnModel, setUseOffScreenBuffers, setDoShadowDepthDebug, setDoShadow, setShadowMapQuality, setShadowSoftness, setDoSpin, setDepthBlurRadius, setDepthPeelLayers, setPeelOpaqueSeparately, setUseWebGPU, setAnaglyphColours, setBackgroundColor, setDepthBlurDepth, setDrawAxes, setDoPerspectiveProjection, setPerspectiveEyeDistance, setHeight, setWidth, setGlViewportHeight, setGlViewportWidth, setIsDark, setEdgeDetectDepthScale, setDoEdgeDetect, setEdgeDetectDepthThreshold, setEdgeDetectNormalThreshold, setDrawEnvBOcc, setDoAnaglyphStereo, setDoCrossEyedStereo, setDoSideBySideStereo, setDoThreeWayView, setDoMultiView, setMultiViewRows, setMultiViewColumns, setSpecifyMultiViewRowsColumns, setThreeWayViewOrder, setLightPosition, setAmbient, setSpecular, setDiffuse, setSpecularPower, setFogClipOffset, setFogStart, setFogEnd, setClipStart, setClipEnd, setClipAndFog, setZoom, autoClipFogByZoom } from "@/store";