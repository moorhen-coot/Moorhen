import { useEffect, useCallback, forwardRef, useState, useReducer, useRef } from 'react';
import { useDispatch, useSelector, useStore } from 'react-redux';
import * as quat4 from 'gl-matrix/quat';
import { FIELD_DEPTH_FRONT, FIELD_DEPTH_BACK } from '../../WebGLgComponents/slab';
import { ScreenRecorder } from '../../utils/MoorhenScreenRecorder';
import { MGWebGL } from '../../WebGLgComponents/mgWebGL';
import { buildBuffers, appendOtherData, } from '../../WebGLgComponents/buildBuffers'
import { getVectorsBuffers } from '../../WebGLgComponents/vectorsDraw'
import { getAnnotationLabels } from '../../WebGLgComponents/annotationsDraw'
import { removeAnnotationsByTag } from '../../store/annotationsSlice'
import { SOURCE_ATOM_LABEL, SOURCE_CLICKED_ARROW, SOURCE_MEASURE, TAG_SOURCE } from '../../utils/tags'
import { removeVectorsByTag } from '../../store/vectorsSlice'
import { getThreeDObjectsBuffers, getThreeDObjectsLabelBuffers } from '../../WebGLgComponents/threeDObjectsDraw'
import { getGizmoBuffers } from '../../WebGLgComponents/gizmoDraw'
import { currentRadius } from '../../utils/Representation/mapRepresentationData'
import { MoorhenContextMenu } from "../context-menu/MoorhenContextMenu"
import type { ActionButtonSettings } from '../context-menu/MoorhenContextMenu';
import { useCommandCentre, useMoorhenInstance } from '../../InstanceManager';
import { cidToSpec } from '../../utils/utils';
import { moorhen } from "../../types/moorhen";
import { webGL } from "../../types/mgWebGL";
import { moorhenKeyPress } from '../../utils/MoorhenKeyboardPress';
import { setQuat, setOrigin, setZoom,
         setCursorPosition, setDisplayBuffers, setLabelBuffers, setClipStart, setClipEnd, setFogStart, setFogEnd,
         autoClipFogByZoom,  } from "../../store"
import { DisplayBuffer } from '../../WebGLgComponents/displayBuffer'
import { Moorhen2DOverlay } from './Moorhen2DOverlay';
import { Overlay2DHandles } from './Overlay2DHandles';
import { RootState } from '../../store/MoorhenReduxStore';
import { DrawHoverAtom } from './HoverAtom';
import { isSilent, viewDifference } from "../../WebGLgComponents/viewEcho";
import { HighlightHoveredSection } from './HoverSection';
import { setHoveredAtom } from '../../store/hoveringStatesSlice';
import { DragHandles } from './DragHandles';
import { SelectClickedObject } from './SelectObject';
import { MoorhenWebGPUMainView } from './MoorhenWebGPUMainView';
import { webGPUUnavailableReason } from '../../WebGPUComponents/gpu';


interface MoorhenWebMGPropsInterface {
    monomerLibraryPath: string;
    timeCapsuleRef: React.RefObject<moorhen.TimeCapsule>;
    viewOnly: boolean;
    urlPrefix: string;
    onAtomHovered: (identifier: { buffer: { id: string; }; atom: moorhen.AtomInfo; }) => void;
    onSectionHovered?: (identifier: { buffer: { id: string; }; kind: string; tag: string; }) => void;
}

const intialDefaultActionButtonSettings: ActionButtonSettings = {
    mutate: 'ALA',
    mutateDNA: 'DA',
    mutateRNA: 'A',
    refine: 'TRIPLE',
    delete: 'RESIDUE',
    rotateTranslate: 'RESIDUE',
    drag: 'TRIPLE',
    rigidBodyFit: 'CHAIN',
}

const actionButtonSettingsReducer = (defaultSettings: ActionButtonSettings, change: {key: string; value: string}) => {
    defaultSettings[change.key] = change.value
    return defaultSettings
}

export const MoorhenWebMG = forwardRef<webGL.MGWebGL, MoorhenWebMGPropsInterface>((props, OldglRef) => {

    const glRef = OldglRef as React.Ref<MGWebGL>

    const dispatch = useDispatch()
    const store = useStore<RootState>()


    const [innerMapLineWidth, setInnerMapLineWidth] = useState<number>(0.75)
    const [showContextMenu, setShowContextMenu] = useState<false | moorhen.AtomRightClickEventInfo>(false)
    const [defaultActionButtonSettings, setDefaultActionButtonSettings] = useReducer(actionButtonSettingsReducer, intialDefaultActionButtonSettings)
    const moorhenGlobalInstance = useMoorhenInstance();
    const videoRecorderRef = moorhenGlobalInstance.getVideoRecorderRef();
    const moorhenInstance = useMoorhenInstance();

    const reContourMapOnlyOnMouseUp = useSelector((state: moorhen.State) => state.mapContourSettings.reContourMapOnlyOnMouseUp)
    const residueSelection = useSelector((state: moorhen.State) => state.generalStates.residueSelection)
    const isChangingRotamers = useSelector((state: moorhen.State) => state.generalStates.isChangingRotamers)
    const isDraggingAtoms = useSelector((state: moorhen.State) => state.generalStates.isDraggingAtoms)
    const isRotatingAtoms = useSelector((state: moorhen.State) => state.generalStates.isRotatingAtoms)
    const hoveredAtom = useSelector((state: moorhen.State) => state.hoveringStates.hoveredAtom)
    const enableAtomHovering = useSelector((state: moorhen.State) => state.hoveringStates.enableAtomHovering)
    const drawScaleBar = useSelector((state: moorhen.State) => state.sceneSettings.drawScaleBar)
    const drawCrosshairs = useSelector((state: moorhen.State) => state.sceneSettings.drawCrosshairs)
    const drawFPS = useSelector((state: moorhen.State) => state.sceneSettings.drawFPS)
    const drawAxes = useSelector((state: moorhen.State) => state.sceneSettings.drawAxes)
    // The main view drawn with WebGPU, where the browser offers it (MoorhenWebGPUMainView).
    const useWebGPU = useSelector((state: moorhen.State) => state.sceneSettings.useWebGPU)
    const webGPUAvailable = webGPUUnavailableReason() === null
    const doSSAO = useSelector((state: moorhen.State) => state.sceneSettings.doSSAO)
    const doEdgeDetect = useSelector((state: moorhen.State) => state.sceneSettings.doEdgeDetect)
    const edgeDetectDepthThreshold = useSelector((state: moorhen.State) => state.sceneSettings.edgeDetectDepthThreshold)
    const edgeDetectNormalThreshold = useSelector((state: moorhen.State) => state.sceneSettings.edgeDetectNormalThreshold)
    const edgeDetectDepthScale = useSelector((state: moorhen.State) => state.sceneSettings.edgeDetectDepthScale)
    const edgeDetectNormalScale = useSelector((state: moorhen.State) => state.sceneSettings.edgeDetectNormalScale)
    const ssaoRadius = useSelector((state: moorhen.State) => state.sceneSettings.ssaoRadius)
    const ssaoBias = useSelector((state: moorhen.State) => state.sceneSettings.ssaoBias)
    const autoFog = useSelector((state: RootState) => state.sceneSettings.autoFog)
    const autoClip = useSelector((state: RootState) => state.sceneSettings.autoClip)
    const doFog = useSelector((state: RootState) => state.sceneSettings.doFog)
    const doClip = useSelector((state: RootState) => state.sceneSettings.doClip)
    const clipCap = useSelector((state: moorhen.State) => state.sceneSettings.clipCap)
    const doPerspectiveProjection = useSelector((state: moorhen.State) => state.sceneSettings.doPerspectiveProjection)
    const useOffScreenBuffers = useSelector((state: moorhen.State) => state.sceneSettings.useOffScreenBuffers)
    const doShadowDepthDebug = useSelector((state: moorhen.State) => state.sceneSettings.doShadowDepthDebug)
    const shadowMapQuality = useSelector((state: moorhen.State) => state.sceneSettings.shadowMapQuality)
    const shadowSoftness = useSelector((state: moorhen.State) => state.sceneSettings.shadowSoftness)
    const doShadow = useSelector((state: moorhen.State) => state.sceneSettings.doShadow)
    const doSpin = useSelector((state: moorhen.State) => state.sceneSettings.doSpin)
    const doAnaglyphStereo = useSelector((state: moorhen.State) => state.sceneSettings.doAnaglyphStereo)
    const anaglyphColours = useSelector((state: moorhen.State) => state.sceneSettings.anaglyphColours)
    const doCrossEyedStereo = useSelector((state: moorhen.State) => state.sceneSettings.doCrossEyedStereo)
    const doSideBySideStereo = useSelector((state: moorhen.State) => state.sceneSettings.doSideBySideStereo)
    const doThreeWayView = useSelector((state: moorhen.State) => state.sceneSettings.doThreeWayView)
    const multiViewRows = useSelector((state: moorhen.State) => state.sceneSettings.multiViewRows)
    const multiViewColumns = useSelector((state: moorhen.State) => state.sceneSettings.multiViewColumns)
    const threeWayViewOrder = useSelector((state: moorhen.State) => state.sceneSettings.threeWayViewOrder)
    const specifyMultiViewRowsColumns = useSelector((state: moorhen.State) => state.sceneSettings.specifyMultiViewRowsColumns)
    const doMultiView = useSelector((state: moorhen.State) => state.sceneSettings.doMultiView)
    const drawEnvBOcc = useSelector((state: moorhen.State) => state.sceneSettings.drawEnvBOcc)
    const depthBlurRadius = useSelector((state: moorhen.State) => state.sceneSettings.depthBlurRadius)
    const depthPeelLayers = useSelector((state: moorhen.State) => state.sceneSettings.depthPeelLayers)
    const peelOpaqueSeparately = useSelector((state: moorhen.State) => state.sceneSettings.peelOpaqueSeparately)
    const depthBlurDepth = useSelector((state: moorhen.State) => state.sceneSettings.depthBlurDepth)
    const atomLabelDepthMode = useSelector((state: moorhen.State) => state.labelSettings.atomLabelDepthMode)
    const mouseSensitivity = useSelector((state: moorhen.State) => state.mouseSettings.mouseSensitivity)
    const zoomWheelSensitivityFactor = useSelector((state: moorhen.State) => state.mouseSettings.zoomWheelSensitivityFactor)
    const shortCuts = useSelector((state: moorhen.State) => state.shortcutSettings.shortCuts)
    const shortcutOnHoveredAtom = useSelector((state: moorhen.State) => state.shortcutSettings.shortcutOnHoveredAtom)
    const showShortcutToast = useSelector((state: moorhen.State) => state.shortcutSettings.showShortcutToast)
    const mapLineWidth = useSelector((state: moorhen.State) => state.mapContourSettings.mapLineWidth)
    const width = useSelector((state: moorhen.State) => state.sceneSettings.GlViewportWidth)
    const height = useSelector((state: moorhen.State) => state.sceneSettings.GlViewportHeight)
    const backgroundColor = useSelector((state: moorhen.State) => state.sceneSettings.backgroundColor)
    const molecules = useSelector((state: moorhen.State) => state.molecules.moleculeList)
    const activeMap = useSelector((state: moorhen.State) => state.generalStates.activeMap)
    const originState = useSelector((state: moorhen.State) => state.sceneSettings.origin)
    /** Bumped when the next view asked for is to be taken up at once (a session restore). */
    const cameraSnap = useSelector((state: moorhen.State) => state.glRef.cameraSnap.count)
    const lastCameraSnap = useRef(cameraSnap)
    const activeMolecule = useSelector((state: moorhen.State) => state.glRef.activeMolecule)
    const draggableMolecule = useSelector((state: moorhen.State) => state.glRef.draggableMolecule)

    const lightPosition = useSelector((state: moorhen.State) => state.sceneSettings.lightPosition)
    const ambient = useSelector((state: moorhen.State) => state.sceneSettings.ambient)
    const specular = useSelector((state: moorhen.State) => state.sceneSettings.specular)
    const diffuse = useSelector((state: moorhen.State) => state.sceneSettings.diffuse)
    const specularPower = useSelector((state: moorhen.State) => state.sceneSettings.specularPower)
    const zoom = useSelector((state: moorhen.State) => state.sceneSettings.zoom)
    const quat = useSelector((state: moorhen.State) => state.glRef.quat)
    const fogClipOffset = useSelector((state: moorhen.State) => state.sceneSettings.fogClipOffset)
    const fogStart = useSelector((state: moorhen.State) => state.sceneSettings.fogStart)
    const fogEnd = useSelector((state: moorhen.State) => state.sceneSettings.fogEnd)
    const clipStart = useSelector((state: moorhen.State) => state.sceneSettings.clipStart)
    const clipEnd = useSelector((state: moorhen.State) => state.sceneSettings.clipEnd)
    const updateSwitch = useSelector((state: moorhen.State) => state.glRef.envUpdate.switch)
    const clearLabelsSwitch = useSelector((state: moorhen.State) => state.glRef.clearLabels.switch)
    const clearLabelsSwitchSeenRef = useRef<boolean | null>(null)
    const requestDrawSceneCount = useSelector((state: moorhen.State) => state.glRef.requestDrawScene.count)
    const labelBuffers = useSelector((state: moorhen.State) => state.glRef.labelBuffers)

    const GLLabelsFontFamily = useSelector((state: moorhen.State) => state.labelSettings.GLLabelsFontFamily)
    const GLLabelsFontSize = useSelector((state: moorhen.State) => state.labelSettings.GLLabelsFontSize)
    const [drawQuat,setDrawQuat] = useState<quat4>([0, 0, 0, -1])

    const elementsIndicesRestrict = useSelector((state: moorhen.State) => state.glRef.elementsIndicesRestrict)

    const vectorsList = useSelector((state: moorhen.State) => state.vectors.vectorsList)
    const annotationsList = useSelector((state: moorhen.State) => state.annotations.annotationsList)
    const threeDObjects = useSelector((state: moorhen.State) => state.threeDObjects.objects);
    // No selector for displayBuffers: the rebuilds read it from the store at dispatch time
    // instead, so subscribing here would only re-render this component on every publish - which
    // is now once per animation frame while a 3D object is being dragged.
    // Held in refs rather than state because a rebuild can start before React has re-rendered -
    // notably now that a 3D object can change on every animation frame while a control is
    // dragged. A stale read here would clear the wrong buffers and leak the new ones.
    const vectorBuffersRef = useRef<DisplayBuffer[]>([])
    const vectorLabelBuffersRef = useRef<any[]>([])
    const threeDObjectLabelBuffersRef = useRef<any[]>([])
    const gizmoBuffersRef = useRef<any[]>([])
    const threeDObjectsBuffersRef = useRef<DisplayBuffer[]>([])
    const shortcutsBlocked = useSelector((state: RootState) => state.globalUI.areShortcutsBlocked)

    /**
     * Publish the display buffers this component owns, keeping everything it does not.
     *
     * Composed from the refs and the live store at dispatch time, never from a value captured
     * when an effect ran. That is the whole trick to making the two rebuilds independent: if each
     * captured `displayBuffers` up front, both would dispatch a list missing the other's buffers,
     * and whichever landed second would erase the other's work. A session load, which populates
     * vectors and 3D objects in the same commit, hits that every time - and which of the two
     * disappears just depends on which rebuild happens to finish first.
     *
     * @param {Set<string>} droppedIds - ids this rebuild has just retired
     */
    const publishDisplayBuffers = useCallback((droppedIds: Set<string>) => {
        const owned = [...threeDObjectsBuffersRef.current, ...vectorBuffersRef.current, ...gizmoBuffersRef.current]
        const ownedIds = new Set(owned.map(buffer => buffer.id))
        const others = (store.getState().glRef.displayBuffers ?? []).filter(
            buffer => !ownedIds.has(buffer.id) && !droppedIds.has(buffer.id)
        )
        // Ours go last, leaving everything else where it already was. Hover state is held as an
        // *index* into this array, so putting ours first would renumber every molecule and
        // metaballs buffer each time a 3D object was added or removed - and a 3D object can now
        // change on every animation frame. Appending keeps those indices stable.
        dispatch(setDisplayBuffers([...others, ...owned]))
    }, [store, dispatch])

    /**
     * The same for label buffers, which the vectors and the labelled 3D objects produce here.
     *
     * Note these are identified by `uuid`, not `id` - that is what MoorhenMoleculeRepresentation
     * uses when it prunes them, and what getVectorsBuffers actually sets.
     *
     * @param {Set<string>} droppedUuids - uuids this rebuild has just retired
     */
    const publishLabelBuffers = useCallback((droppedUuids: Set<string>) => {
        const owned = [...vectorLabelBuffersRef.current, ...threeDObjectLabelBuffersRef.current]
        const ownedUuids = new Set(owned.map(buffer => buffer.uuid))
        const others = (store.getState().glRef.labelBuffers ?? []).filter(
            buffer => !ownedUuids.has(buffer.uuid) && !droppedUuids.has(buffer.uuid)
        )
        dispatch(setLabelBuffers([...owned, ...others]))
    }, [store, dispatch])

    // statsLabel is descriptive only - see DisplayBuffer.statsLabel. It is passed in because this
    // helper serves both vectors and 3D objects, and by the time the buffers exist neither is
    // distinguishable from the other.
    const buildDisplayBuffers = useCallback((objects: any[], statsLabel?: string): DisplayBuffer[] => {
        let newBuffers: DisplayBuffer[] = []
        objects
            .filter(object => typeof object !== 'undefined' && object !== null)
            .forEach(object => {
                const a = appendOtherData(object, store, true)
                a.forEach(buffer => { buffer.statsLabel = statsLabel })
                newBuffers = [...newBuffers, ...a]
                buildBuffers(a, store)
            })
        return newBuffers
    }, [store])

    // Vectors rebuild only when the vector list or the background changes. This is the expensive
    // side: it runs gemmi atom selections and awaits MathJax for any LaTeX label, so it must not be
    // dragged along by an unrelated 3D object edit. The background counts because LaTeX labels are
    // rasterised in a colour contrasting with it (plain labels are recoloured by the atlas).
    useEffect(() => {
        if (glRef === null || typeof glRef === 'function') return
        let superseded = false

        const rebuildVectors = async () => {
            const [objects, newLabelBuffers] = await getVectorsBuffers(store)
            // Bail before creating anything if a newer rebuild has started, so there is nothing
            // left orphaned. The old buffers stay in the refs for that newer run to clear.
            if (superseded) return

            const retired = vectorBuffersRef.current
            const retiredLabels = vectorLabelBuffersRef.current
            retired.forEach(buffer => buffer.clearBuffers(store.getState().glRef.glCtx))

            vectorBuffersRef.current = buildDisplayBuffers(objects, "vectors")
            vectorLabelBuffersRef.current = newLabelBuffers ?? []

            publishDisplayBuffers(new Set(retired.map(buffer => buffer.id)))
            publishLabelBuffers(new Set(retiredLabels.map(buffer => buffer.uuid)))
        }

        rebuildVectors()
        return () => { superseded = true }
    }, [vectorsList, backgroundColor, glRef, store, buildDisplayBuffers, publishDisplayBuffers, publishLabelBuffers])

    // 3D objects rebuild only when they change, which is now potentially every animation frame
    // while one of them is being dragged in the editor.
    useEffect(() => {
        if (glRef === null || typeof glRef === 'function') return
        let superseded = false

        const rebuildThreeDObjects = async () => {
            const objects = await getThreeDObjectsBuffers(store)
            if (superseded) return

            const retired = threeDObjectsBuffersRef.current
            retired.forEach(buffer => buffer.clearBuffers(store.getState().glRef.glCtx))

            threeDObjectsBuffersRef.current = buildDisplayBuffers(objects, "3D objects")

            publishDisplayBuffers(new Set(retired.map(buffer => buffer.id)))

            const retiredLabels = threeDObjectLabelBuffersRef.current
            const labels = getThreeDObjectsLabelBuffers(store)
            // Most objects have none: leave the labels alone rather than republish nothing.
            if (retiredLabels.length > 0 || labels.length > 0) {
                threeDObjectLabelBuffersRef.current = labels
                publishLabelBuffers(new Set(retiredLabels.map(buffer => buffer.uuid)))
            }
        }

        rebuildThreeDObjects()
        return () => { superseded = true }
    }, [threeDObjects, glRef, store, buildDisplayBuffers, publishDisplayBuffers, publishLabelBuffers])

    // The manipulation handles rebuild on their own, so that neither editing an object nor
    // dragging a handle drags the other along with it. Zoom is a dependency because the handles
    // are a constant size on screen, which means a changing size in the world.
    const selectedThreeDObjectId = useSelector((state: moorhen.State) => state.generalStates.selectedThreeDObjectId)
    // ...or on a map's 2D slice: whether it has them, where it is, and whether it is still shown
    // as a slice and how big (handleTargetOf).
    const movingMapSlice = useSelector((state: moorhen.State) => state.generalStates.movingMapSlice)
    const movingSlice = useSelector((state: moorhen.State) =>
        state.mapRepresentations.representations[state.generalStates.movingMapSlice ?? ""]?.slice)
    // Only what the handles read of that representation's record (map-display.md), as plain values: the whole set of
    // records changes at every level tick, opacity drag or colour pick of any map, and the handles (and this
    // component) were rebuilt each time.
    const movingSliceShown = useSelector((state: moorhen.State) => {
        const record = state.mapRepresentations.representations[state.generalStates.movingMapSlice ?? ""]
        return !!record && record.visible && record.style === "slice"
    })
    const movingSliceRadius = useSelector((state: moorhen.State) => {
        const record = state.mapRepresentations.representations[state.generalStates.movingMapSlice ?? ""]
        return record ? currentRadius(record) : null
    })
    useEffect(() => {
        if (glRef === null || typeof glRef === 'function') return
        let superseded = false

        const rebuildGizmo = async () => {
            const objects = await getGizmoBuffers(store)
            if (superseded) return

            const retired = gizmoBuffersRef.current
            retired.forEach(buffer => buffer.clearBuffers(store.getState().glRef.glCtx))

            gizmoBuffersRef.current = buildDisplayBuffers(objects)

            publishDisplayBuffers(new Set(retired.map(buffer => buffer.id)))
        }

        rebuildGizmo()
        return () => { superseded = true }
    }, [selectedThreeDObjectId, threeDObjects, movingMapSlice, movingSlice, movingSliceShown, movingSliceRadius, zoom, backgroundColor, glRef, store, buildDisplayBuffers, publishDisplayBuffers])

    const commandCentre = useCommandCentre()

    /**
     * The camera re-derives the slab itself now, under its slab policy, so this no longer has to
     * dispatch autoClipFogByZoom and wait for the answer to come back round through the store.
     *
     * The listener stays because `zoomChanged` is a public event that code outside Moorhen may be
     * listening for, and because removing it is a separate decision from this one.
     */
    const handleZoomChanged = useCallback(evt => {
    }, [glRef])

    const handleGoToBlobDoubleClick = useCallback(async (evt) => {
        const { front, back } = evt.detail
        const newOrigin = await moorhenInstance.workerCommand.go_to_blob_array([front[0], front[1], front[2]], [back[0], back[1], back[2]], 0.5)
        if(newOrigin.length===3)
           dispatch(setOrigin([-newOrigin[0], -newOrigin[1], -newOrigin[2]]))
    }, [moorhenInstance, glRef])

    const handleMiddleClickGoToAtom = useCallback(evt => {
        if (hoveredAtom?.molecule && hoveredAtom?.cid){

            const residueSpec: moorhen.ResidueSpec = cidToSpec(hoveredAtom.cid)

            if (!residueSpec.chain_id || !residueSpec.res_no) {
                return
            }

            hoveredAtom.molecule.centreOn(`/*/${residueSpec.chain_id}/${residueSpec.res_no}-${residueSpec.res_no}/*`, true, false)
        }
    }, [hoveredAtom])

    useEffect(() => {
       if (glRef !== null && typeof glRef !== 'function') {
           const videoRecorder = new ScreenRecorder(glRef, getCanvasRef(), store)
           moorhenGlobalInstance.setVideoRecorder(videoRecorder);
       }
    }, [])

    // Turning atom hovering off takes the hover callbacks away from the renderer, and with them
    // the only thing that ever clears a hover - so whatever was lit at that moment stayed lit
    // until hovering was turned back on. Clear it all here, where the setting is consumed, so the
    // menu switch, the API (StoreExtension) and the panels that pause hovering while they are
    // dragged all get it:
    //   - the renderer's own hover (the lit section, instance or surface overlay);
    //   - the hovered atom, which takes the gold balls (DrawHoverAtom), the section it lights
    //     (HighlightHoveredSection) and the hovered atom's label with it.
    useEffect(() => {
        if (enableAtomHovering) return
        if (glRef !== null && typeof glRef !== 'function' && glRef.current) {
            glRef.current.clearHover()
        }
        dispatch(setHoveredAtom({ molecule: null, cid: null, atomInfo: null }))
    }, [enableAtomHovering])

    useEffect(() => {
        if(glRef !== null && typeof glRef !== 'function') {
            glRef.current.doPerspectiveProjection = doPerspectiveProjection
            glRef.current.clearTextPositionBuffers()
            glRef.current.drawScene()
        }
    }, [doPerspectiveProjection])

    useEffect(() => {
        if(glRef !== null && typeof glRef !== 'function') {
            glRef.current.setShadowDepthDebug(doShadowDepthDebug)
            glRef.current.drawScene()
        }
    }, [doShadowDepthDebug])

    // Only when the quality actually changes, never on mount.
    //
    // An effect with a dependency list still runs once when the component appears, and on that
    // first pass there is no shadow map to rebuild and no reason to ask for a frame. Asking
    // anyway means a drawScene before the renderer necessarily has its shaders, buffers and
    // Coot, which is its own class of first-frame failure - and one that leaves nothing on
    // screen afterwards.
    const shadowQualityMounted = useRef(false)
    useEffect(() => {
        if (!shadowQualityMounted.current) {
            shadowQualityMounted.current = true
            return
        }
        if(glRef !== null && typeof glRef !== 'function' && glRef.current) {
            glRef.current.rebuildShadowMap()
            glRef.current.drawScene()
        }
    }, [shadowMapQuality])

    // Softness is pushed on mount too (the renderer starts at 0 and the store may hold a saved
    // preference), but only redrawn on later changes, for the same first-frame reason as above.
    const shadowSoftnessMounted = useRef(false)
    useEffect(() => {
        if(glRef !== null && typeof glRef !== 'function' && glRef.current) {
            glRef.current.setShadowSoftness(shadowSoftness)
            if (shadowSoftnessMounted.current) glRef.current.drawScene()
        }
        shadowSoftnessMounted.current = true
    }, [shadowSoftness])

    /*
    useEffect(() => {
        if(glRef !== null && typeof glRef !== 'function') {
            if(Math.abs(originState[0]-glRef.current.origin[0])>1e-5||Math.abs(originState[1]-glRef.current.origin[1])>1e-5||Math.abs(originState[2]-glRef.current.origin[2])>1e-5){
                glRef.current.setOrigin(originState,false,true)
            }
        }
    }, [originState])

    useEffect(() => {
        if(glRef !== null && typeof glRef !== 'function') {
            if(Math.abs(quat[0]-glRef.current.myQuat[0])>1e-5||Math.abs(quat[1]-glRef.current.myQuat[1])>1e-5||Math.abs(quat[2]-glRef.current.myQuat[2])>1e-5||Math.abs(quat[3]-glRef.current.myQuat[3])>1e-5){
                glRef.current.setQuat(quat)
                glRef.current.drawScene()
            }
        }
    }, [quat])

    useEffect(() => {
        if(glRef !== null && typeof glRef !== 'function') {
            if(Math.abs(zoom-glRef.current.zoom)>1e-5){
                glRef.current.setZoom(zoom)
                glRef.current.drawScene()
            }
        }
    }, [zoom])
    */

    useEffect(() => {
        if(glRef !== null && typeof glRef !== 'function') {
            glRef.current.setDoRestrictDrawElements(elementsIndicesRestrict)
            glRef.current.drawScene()
        }
    }, [elementsIndicesRestrict])

    useEffect(() => {
        if(glRef !== null && typeof glRef !== 'function') {
            glRef.current.setSSAOOn(doSSAO)
            glRef.current.drawScene()
        }
    }, [doSSAO])

    useEffect(() => {
        if(glRef !== null && typeof glRef !== 'function') {
            glRef.current.setEdgeDetectOn(doEdgeDetect)
            glRef.current.drawScene()
        }
    }, [doEdgeDetect])

    useEffect(() => {
        if(glRef !== null && typeof glRef !== 'function') {
            glRef.current.setEdgeDetectDepthThreshold(edgeDetectDepthThreshold)
            glRef.current.drawScene()
        }
    }, [edgeDetectDepthThreshold])

    useEffect(() => {
        if(glRef !== null && typeof glRef !== 'function') {
            glRef.current.setEdgeDetectNormalThreshold(edgeDetectNormalThreshold)
            glRef.current.drawScene()
        }
    }, [edgeDetectNormalThreshold])

    useEffect(() => {
        if(glRef !== null && typeof glRef !== 'function') {
            glRef.current.setEdgeDetectDepthScale(edgeDetectDepthScale)
            glRef.current.drawScene()
        }
    }, [edgeDetectDepthScale])

    useEffect(() => {
        if(glRef !== null && typeof glRef !== 'function') {
            glRef.current.setEdgeDetectNormalScale(edgeDetectNormalScale)
            glRef.current.drawScene()
        }
    }, [edgeDetectNormalScale])

    useEffect(() => {
        if(glRef !== null && typeof glRef !== 'function') {
            glRef.current.setShadowsOn(doShadow)
            glRef.current.drawScene()
        }
    }, [doShadow])

    useEffect(() => {
        if(glRef !== null && typeof glRef !== 'function') {
            glRef.current.setDrawEnvBOcc(drawEnvBOcc)
            glRef.current.handleOriginUpdated(false)
            glRef.current.drawScene()
        }
    }, [drawEnvBOcc])

    useEffect(() => {
        if(glRef !== null && typeof glRef !== 'function') {
            glRef.current.setThreeWayViewOrder(threeWayViewOrder)
            glRef.current.setupThreeWayTransformations()
            glRef.current.drawScene()
        }
    }, [threeWayViewOrder])

    useEffect(() => {
        if(glRef !== null && typeof glRef !== 'function') {
            glRef.current.setMultiViewRowsColumns([multiViewRows,multiViewColumns])
            glRef.current.setSpecifyMultiViewRowsColumns(specifyMultiViewRowsColumns)
            glRef.current.drawScene()
        }
    }, [multiViewRows,multiViewColumns,specifyMultiViewRowsColumns])

    useEffect(() => {
        if(glRef !== null && typeof glRef !== 'function') {
            glRef.current.setDoThreeWayView(doThreeWayView)
            glRef.current.drawScene()
        }
    }, [doThreeWayView])

    useEffect(() => {
        if(glRef !== null && typeof glRef !== 'function') {
            glRef.current.setDoSideBySideStereo(doSideBySideStereo)
            glRef.current.drawScene()
        }
    }, [doSideBySideStereo])

    useEffect(() => {
        if(glRef !== null && typeof glRef !== 'function') {
            glRef.current.setDoMultiView(doMultiView)
            glRef.current.drawScene()
        }
    }, [doMultiView])

    useEffect(() => {
        if(glRef !== null && typeof glRef !== 'function') {
            glRef.current.setDoCrossEyedStereo(doCrossEyedStereo)
            glRef.current.drawScene()
        }
    }, [doCrossEyedStereo])

    useEffect(() => {
        if(glRef !== null && typeof glRef !== 'function') {
            glRef.current.setDoAnaglyphStereo(doAnaglyphStereo)
            glRef.current.drawScene()
        }
    }, [doAnaglyphStereo])

    useEffect(() => {
        if(glRef !== null && typeof glRef !== 'function') {
            glRef.current.anaglyphColours = anaglyphColours
            glRef.current.drawScene()
        }
    }, [anaglyphColours, glRef])

    useEffect(() => {
        if(glRef !== null && typeof glRef !== 'function') {
            glRef.current.setSpinTestState(doSpin)
            glRef.current.drawScene()
        }
    }, [doSpin])

    useEffect(() => {
        if(glRef !== null && typeof glRef !== 'function' && ssaoBias != null) {
            glRef.current.setSSAOBias(ssaoBias)
            glRef.current.drawScene()
        }
    }, [ssaoBias])

    useEffect(() => {
        if(glRef !== null && typeof glRef !== 'function' && ssaoRadius != null) {
            glRef.current.setSSAORadius(ssaoRadius)
            glRef.current.drawScene()
        }
    }, [ssaoRadius])

    useEffect(() => {
        if(glRef !== null && typeof glRef !== 'function') {
            glRef.current.setBlurSize(depthBlurRadius)
            glRef.current.drawScene()
        }
    }, [depthBlurRadius])

    useEffect(() => {
        if(glRef !== null && typeof glRef !== 'function') {
            glRef.current.setDepthPeelLayers(depthPeelLayers)
            glRef.current.drawScene()
        }
    }, [depthPeelLayers])

    useEffect(() => {
        if(glRef !== null && typeof glRef !== 'function') {
            glRef.current.peelOpaqueSeparately = peelOpaqueSeparately
            glRef.current.drawScene()
        }
    }, [peelOpaqueSeparately])

    useEffect(() => {
        if(glRef !== null && typeof glRef !== 'function') {
            glRef.current.blurDepth = depthBlurDepth
            glRef.current.drawScene()
        }
    }, [depthBlurDepth])

    useEffect(() => {
        if(glRef !== null && typeof glRef !== 'function') {
            glRef.current.useOffScreenBuffers = useOffScreenBuffers
            glRef.current.drawScene()
        }
    }, [useOffScreenBuffers])

    const handleWindowResized = useCallback(() => {
        if (glRef !== null && typeof glRef !== 'function') {
            // No autoClipFogByZoom dispatch: the slab follows zoom inside the camera, and resizing
            // does not change the zoom, so there was never anything to re-derive here.
            glRef.current.resize(width, height)
            glRef.current.drawScene()
        }
    }, [glRef, width, height])

    const handleRightClick = useCallback((e: moorhen.AtomRightClickEvent) => {
        if (!isRotatingAtoms && !isChangingRotamers && !isDraggingAtoms && !residueSelection.molecule) {
            setShowContextMenu({ ...e.detail })
        }
    }, [isRotatingAtoms, isChangingRotamers, isDraggingAtoms, residueSelection])

    useEffect(() => {
        if (glRef !== null && typeof glRef !== 'function') {
            glRef.current.setAmbientLightNoUpdate(ambient[0],ambient[1],ambient[2])
            glRef.current.setSpecularLightNoUpdate(specular[0],specular[1],specular[2])
            glRef.current.setDiffuseLightNoUpdate(diffuse[0],diffuse[1],diffuse[2])
            glRef.current.setLightPositionNoUpdate(lightPosition[0],lightPosition[1],lightPosition[2])
            glRef.current.setSpecularPowerNoUpdate(specularPower)
            dispatch(autoClipFogByZoom())
            glRef.current.resize(width, height)
            glRef.current.drawScene()
        }
    }, [])

    useEffect(() => {
        if (glRef !== null && typeof glRef !== 'function') {
            glRef.current.setLightPositionNoUpdate(lightPosition[0],lightPosition[1],lightPosition[2])
            glRef.current.drawScene()
        }
    }, [lightPosition])

    useEffect(() => {
        if (glRef !== null && typeof glRef !== 'function') {
            glRef.current.setAmbientLightNoUpdate(ambient[0],ambient[1],ambient[2])
            glRef.current.drawScene()
        }
    }, [ambient])

    useEffect(() => {
        if (glRef !== null && typeof glRef !== 'function') {
            glRef.current.setSpecularLightNoUpdate(specular[0],specular[1],specular[2])
            glRef.current.drawScene()
        }
    }, [specular])

    useEffect(() => {
        if (glRef !== null && typeof glRef !== 'function') {
            glRef.current.setDiffuseLightNoUpdate(diffuse[0],diffuse[1],diffuse[2])
            glRef.current.drawScene()
        }
    }, [diffuse])

    useEffect(() => {
        if (glRef !== null && typeof glRef !== 'function') {
            glRef.current.setSpecularPowerNoUpdate(specularPower)
            glRef.current.drawScene()
        }
    }, [specularPower])

    useEffect(() => {
        if (glRef !== null && typeof glRef !== 'function') {
            glRef.current.setDraggableMolecule(draggableMolecule)
            glRef.current.drawScene()
        }
    }, [draggableMolecule])

    useEffect(() => {
        if (glRef !== null && typeof glRef !== 'function') {
            glRef.current.setActiveMolecule(activeMolecule)
            glRef.current.drawScene()
        }
    }, [activeMolecule])

    useEffect(() => {
        if (glRef !== null && typeof glRef !== 'function') {
            glRef.current.resize(width, height)
            glRef.current.drawScene()
        }
    }, [width,height])

    useEffect(() => {
        document.addEventListener("goToBlobDoubleClick", handleGoToBlobDoubleClick);
        return () => {
            document.removeEventListener("goToBlobDoubleClick", handleGoToBlobDoubleClick);
        };

    }, [handleGoToBlobDoubleClick]);

    useEffect(() => {
        document.addEventListener("zoomChanged", handleZoomChanged);
        return () => {
            document.removeEventListener("zoomChanged", handleZoomChanged);
        };
    }, [handleZoomChanged]);

    useEffect(() => {
        document.addEventListener("goToAtomMiddleClick", handleMiddleClickGoToAtom);
        return () => {
            document.removeEventListener("goToAtomMiddleClick", handleMiddleClickGoToAtom);
        };

    }, [handleMiddleClickGoToAtom]);

    useEffect(() => {
        window.addEventListener('resize', handleWindowResized)
        return () => {
            window.removeEventListener('resize', handleWindowResized)
        }
    }, [handleWindowResized])

    useEffect(() => {
        document.addEventListener("rightClick", handleRightClick);
        return () => {
            document.removeEventListener("rightClick", handleRightClick);
        };

    }, [handleRightClick]);

    useEffect(() => {
        if (glRef !== null && typeof glRef !== 'function' && glRef.current) {
            glRef.current.clipCapPerfectSpheres = clipCap
            glRef.current.drawScene()
        }
    }, [clipCap, glRef])

    // Annotations go into atlases of their own, not through labelBuffers: they are drawn in two
    // passes (in the scene, and on top), whichever atomLabelDepthMode says for the other labels.
    // Molecules are a dependency because an annotation can sit on atoms, and the background
    // because an annotation without a colour of its own takes one that stands out from it.
    useEffect(() => {
        if (glRef === null || typeof glRef === 'function' || !glRef.current) return
        let superseded = false
        const rebuildAnnotations = async () => {
            const gl = glRef.current
            if (!gl?.annotationsInSceneTextCanvasTexture || !gl.annotationsOnTopTextCanvasTexture) return
            const { inScene, onTop } = await getAnnotationLabels(store, gl.annotationsOnTopTextCanvasTexture.canvasBig.width)
            if (superseded) return
            const fill = (atlas: typeof gl.annotationsOnTopTextCanvasTexture, labels: typeof inScene) => {
                atlas.clearBigTexture()
                labels.forEach(lab => atlas.addBigTextureTextImage(lab.label, lab.uuid))
                atlas.recreateBigTextureBuffers()
            }
            fill(gl.annotationsInSceneTextCanvasTexture, inScene)
            fill(gl.annotationsOnTopTextCanvasTexture, onTop)
            gl.drawScene()
        }
        rebuildAnnotations()
        return () => { superseded = true }
    }, [annotationsList, molecules, backgroundColor, glRef, store])

    useEffect(() => {
        if (glRef !== null && typeof glRef !== 'function' && glRef.current) {
            glRef.current.labelsTextCanvasTexture.clearBigTexture()
            labelBuffers.forEach(lab => {
                glRef.current.labelsTextCanvasTexture.addBigTextureTextImage(lab.label,lab.uuid)
            })
            glRef.current.labelsTextCanvasTexture.recreateBigTextureBuffers()
            glRef.current.requestDrawScene()
        }
    }, [labelBuffers, glRef])

    /**
     * How the slab follows the camera: the switches the user sees as "Auto fog" and "Auto clip".
     *
     * It used to be a listener - a zoomChanged event, a dispatch, a reducer recomputing four
     * numbers, two effects pushing them back into the renderer. It is now a policy the camera
     * applies as part of writing its own state, so the coupling between zoom and the slab is
     * declared in one place instead of implied by a round trip. The depths are the 8 and 21 that
     * execAutoClipFogByZoom used.
     *
     * `reapplySlab` is what the switch needs: turning it on should snap the slab to the current
     * zoom immediately rather than at the next move. The policy itself only acts when the zoom
     * changes, so that a clip set by hand - from the keyboard shortcuts, the slider handles or the
     * scripting API - stands until the next zoom, as it always did.
     */
    useEffect(() => {
        if (glRef !== null && typeof glRef !== 'function' && glRef.current) {
            glRef.current.cameraController.slabPolicy = autoFog || autoClip
                ? { kind: "auto", fieldDepthFront: FIELD_DEPTH_FRONT, fieldDepthBack: FIELD_DEPTH_BACK, fog: autoFog, clip: autoClip }
                : { kind: "manual" }
            glRef.current.cameraController.reapplySlab()
            glRef.current.drawScene()
        }
    }, [autoFog, autoClip, glRef])

    // Fog and clipping on or off: applySlabToRenderer reads them on every frame, so a frame is enough
    useEffect(() => {
        if (glRef !== null && typeof glRef !== 'function' && glRef.current) {
            glRef.current.drawScene()
        }
    }, [doFog, doClip, glRef])

    /**
     * THE EYE MUST BE RECONCILED BEFORE THE SLAB. THIS EFFECT STAYS ABOVE THE NEXT TWO.
     *
     * The store records fog as absolute distances from the eye, so interpreting a saved fog against
     * the wrong eye puts it in the wrong place. Restoring a session dispatches the eye and the fog
     * in the same batch, and React runs effects in declaration order: with these the other way
     * round, a session saved with the eye at 400 restores its fog measured against 250 and lands
     * roughly 150A adrift - which is the bug this whole slice exists to fix, re-introduced one line
     * lower down.
     *
     * Dragging the eye-distance slider works either way round, and that is why the order is easy to
     * get wrong without noticing: there the camera keeps its offsets, echoes the new absolute fog
     * back here, and the slab effects then agree and do nothing.
     */
    useEffect(() => {
        if (glRef !== null && typeof glRef !== 'function' && glRef.current) {
            if (Math.abs(glRef.current.cameraController.state.eyeDistance - fogClipOffset) < 1e-9) return
            glRef.current.setFogClipOffset(fogClipOffset)
            glRef.current.drawScene()
        }
    }, [fogClipOffset, glRef])

    // These two are reconciliation now rather than the way the slab is set: the camera owns it and
    // echoes it back here. They skip when the renderer already agrees, which is what keeps the echo
    // and the effect from chasing each other over a last-bit difference, and when the store holds
    // the camera's own echo: while the camera eases with auto clip / fog that echo is a step behind,
    // and writing it back made the two chase each other until React gave up (slab.ts, isEchoOf).
    useEffect(() => {
        if (glRef !== null && typeof glRef !== 'function' && glRef.current) {
            const camera = glRef.current.cameraController.state
            if (Math.abs(camera.clipFront - clipStart) < 1e-9 && Math.abs(camera.clipBack - clipEnd) < 1e-9) return
            // The camera's own echo, behind it while it eases: not a request (slab.ts, isEchoOf)
            if (glRef.current.isOwnSlabEcho({ clipStart, clipEnd })) return
            glRef.current.set_clip_range(-clipStart, clipEnd)
            glRef.current.drawScene()
        }
    }, [clipStart, clipEnd, glRef])

    useEffect(() => {
        if (glRef !== null && typeof glRef !== 'function' && glRef.current) {
            const camera = glRef.current.cameraController.state
            if (Math.abs(camera.eyeDistance - camera.fogFront - fogStart) < 1e-9 &&
                Math.abs(camera.eyeDistance + camera.fogBack - fogEnd) < 1e-9) return
            if (glRef.current.isOwnSlabEcho({ fogStart, fogEnd })) return
            glRef.current.set_fog_range(fogStart, fogEnd)
            glRef.current.drawScene()
        }
    }, [fogStart, fogEnd, glRef])

    useEffect(() => {
        if (glRef !== null && typeof glRef !== 'function' && glRef.current) {
            glRef.current.setBackground(backgroundColor)
        }
    }, [backgroundColor, glRef])

    useEffect(() => {
        if (glRef !== null && typeof glRef !== 'function' && glRef.current) {
            // Once per frame, however many requests: loading many molecules asks once per molecule.
            glRef.current.requestDrawScene()
        }
    }, [requestDrawSceneCount])

    useEffect(() => {
        if (glRef !== null && typeof glRef !== 'function' && glRef.current) {
            // A measure or arrow half made is let go (the measures themselves go below).
            glRef.current.measureEnds = []
            glRef.current.measurePointsArray = []
            glRef.current.clearMeasureCylinderBuffers()
            glRef.current.drawScene()
        }
        // The atom labels (annotations), the measures and the clicked arrows (vectors made with
        // m / v + click): only on a flip, as on mount there is nothing to clear, and a scene restored
        // before the view mounted would lose them. Vectors made in the panel stay.
        if (clearLabelsSwitchSeenRef.current !== clearLabelsSwitch) {
            if (clearLabelsSwitchSeenRef.current !== null) {
                dispatch(removeAnnotationsByTag({ [TAG_SOURCE]: SOURCE_ATOM_LABEL }))
                dispatch(removeVectorsByTag({ [TAG_SOURCE]: SOURCE_MEASURE }))
                dispatch(removeVectorsByTag({ [TAG_SOURCE]: SOURCE_CLICKED_ARROW }))
            }
            clearLabelsSwitchSeenRef.current = clearLabelsSwitch
        }
    }, [clearLabelsSwitch])

    useEffect(() => {
        if (glRef !== null && typeof glRef !== 'function' && glRef.current) {
            let deviceScale = 1
            if(window.devicePixelRatio) deviceScale = window.devicePixelRatio
            glRef.current.setTextFont(GLLabelsFontFamily, GLLabelsFontSize*deviceScale)
            glRef.current.drawScene()
        }
    }, [GLLabelsFontSize, GLLabelsFontFamily])

    useEffect(() => {
        if (glRef !== null && typeof glRef !== 'function' && glRef.current) {
            glRef.current.handleOriginUpdated(false)
            glRef.current.drawScene()
        }
    }, [updateSwitch])

    useEffect(() => {
        if (glRef !== null && typeof glRef !== 'function' && glRef.current) {
            glRef.current.atomLabelDepthMode = atomLabelDepthMode
            glRef.current.drawScene()
        }
    }, [atomLabelDepthMode, glRef])

    useEffect(() => {
        if (innerMapLineWidth !== mapLineWidth){
            setInnerMapLineWidth(mapLineWidth)
        }
    }, [mapLineWidth])


    //Make this so that the keyPress returns true or false, depending on whether mgWebGL is to continue processing event
    const onKeyPress = useCallback((event: KeyboardEvent) => {
        if (isChangingRotamers || isRotatingAtoms || isDraggingAtoms || shortcutsBlocked ) {
            return false
        }

        return moorhenKeyPress(
            event,
            hoveredAtom,
            activeMap,
            molecules,
            props.viewOnly,
            moorhenInstance,
            JSON.parse(shortCuts as string),
            showShortcutToast,
            shortcutOnHoveredAtom
        )
    }, [molecules, activeMap, hoveredAtom, props.viewOnly, shortCuts, showShortcutToast, shortcutOnHoveredAtom, isChangingRotamers, isRotatingAtoms, isDraggingAtoms, moorhenInstance, shortcutsBlocked])


    const getCanvasRef = (() => {
        if (glRef !== null && typeof glRef !== 'function' && glRef.current) {
            return glRef.current.getCanvasRef()
        }
        return null
    })

    const onZoomChanged = (newZoom => {
        dispatch(setZoom(newZoom))
    })

    const onOriginChanged = (newOrigin => {
        dispatch(setOrigin(newOrigin))
    })

    const onQuatChanged = (newQuat => {
        if(isNaN(newQuat[0])||isNaN(newQuat[1])||isNaN(newQuat[2])||isNaN(newQuat[3])){
            console.log(newQuat)
        }
        dispatch(setQuat(newQuat))
    })

    const cursorPositionChanged = ((x,y) => {
        dispatch(setCursorPosition([x,y]))
    })

    /**
     * Reconciliation: the store asks for a view, and the camera eases to it.
     *
     * The comparison is viewDifference, which is the same function the camera's own echo uses to
     * decide what the store needs told - asked here in the other direction. That is deliberate.
     * The two have to agree on when a difference counts, and they used to agree only because the
     * same 1e-5 had been typed in both places: if the echo ever became the slacker of the two, a
     * difference it never reported would still be large enough for this effect to act on, and the
     * view would ease back a moment after something moved it. Sharing the function makes the
     * tolerance a fact rather than a coincidence.
     *
     * Easing, not jumping, and through moveCameraTo - which declines outright while a driver holds
     * the camera. So a movie is not disturbed by a store change arriving mid-playback.
     */
    useEffect(() => {
        if(glRef !== null && typeof glRef !== 'function' && glRef.current) {
            if(isNaN(quat[0])||isNaN(quat[1])||isNaN(quat[2])||isNaN(quat[3])){
                console.log(quat)
                console.log(originState)
                console.log(zoom)
                return
            }
            const wanted = viewDifference(
                { origin: originState, quat, zoom },
                { origin: glRef.current.origin, quat: glRef.current.myQuat, zoom: glRef.current.zoom })
            if(!isSilent(wanted)){
                // A session restore says so: taken up at once rather than eased into. See
                // glRefSlice.cameraSnap - nobody wants to watch the camera cross the molecule on
                // opening a file, and the ease is a window in which the move can be interrupted.
                // Compared against what this effect last saw, so the snap applies to the view it
                // arrived with and to nothing afterwards.
                glRef.current.setOriginOrientationAndZoomAnimated(originState, quat, zoom,
                    { instant: cameraSnap !== lastCameraSnap.current })
            }
        }
        // Consumed whether or not the renderer was there to take it, or a snap dispatched before
        // it mounted would wait and turn some later, unrelated centring into a jump.
        lastCameraSnap.current = cameraSnap
    }, [zoom,quat,originState,cameraSnap])

    return  <>
                {/* Isolated, so that the 2D objects drawn behind the scene (z-index -1, Moorhen2DOverlay) go
                    under the 3D view but stay above whatever is behind the figure. */}
                <figure style={{position: "absolute", top: 0, left: 0, width: `${width}px`, height: `${height}px`, margin: "0px", isolation: "isolate"}}>
                <MGWebGL
                    ref={glRef}
                    onAtomHovered={(enableAtomHovering && !isRotatingAtoms && !isDraggingAtoms && !isChangingRotamers) ? props.onAtomHovered : null}
                    onSectionHovered={(enableAtomHovering && !isRotatingAtoms && !isDraggingAtoms && !isChangingRotamers) ? props.onSectionHovered : null}
                    onKeyPress={onKeyPress}
                    onZoomChanged={onZoomChanged}
                    onOriginChanged={onOriginChanged}
                    onQuatChanged={onQuatChanged}
                    cursorPositionChanged={cursorPositionChanged}
                    messageChanged={(d) => { }}
                    mouseSensitivityFactor={mouseSensitivity}
                    zoomWheelSensitivityFactor={zoomWheelSensitivityFactor}
                    keyboardAccelerators={JSON.parse(shortCuts as string)}
                    showCrosshairs={drawCrosshairs}
                    showScaleBar={drawScaleBar}
                    showAxes={drawAxes}
                    showFPS={drawFPS}
                    mapLineWidth={innerMapLineWidth}
                    reContourMapOnlyOnMouseUp={reContourMapOnlyOnMouseUp} setDrawQuat={setDrawQuat}
                    store={store}
                    dispatch={dispatch} />
                    {useWebGPU && webGPUAvailable && <MoorhenWebGPUMainView glRef={glRef as React.RefObject<MGWebGL>} />}
                    <Moorhen2DOverlay urlPrefix={props.urlPrefix} drawQuat={drawQuat}/>
                    <Overlay2DHandles />
                </figure>
                {showContextMenu &&
                <MoorhenContextMenu
                    glRef={glRef as React.RefObject<webGL.MGWebGL>}
                    monomerLibraryPath={props.monomerLibraryPath}
                    viewOnly={props.viewOnly}
                    urlPrefix={props.urlPrefix}
                    commandCentre={commandCentre}
                    timeCapsuleRef={props.timeCapsuleRef}
                    showContextMenu={showContextMenu}
                    setShowContextMenu={setShowContextMenu}
                    defaultActionButtonSettings={defaultActionButtonSettings}
                    setDefaultActionButtonSettings={setDefaultActionButtonSettings}
                />}
                <DrawHoverAtom />
                <HighlightHoveredSection />
                <DragHandles />
                <SelectClickedObject />
            </>
});

MoorhenWebMG.displayName = "MoorhenWebMG";
