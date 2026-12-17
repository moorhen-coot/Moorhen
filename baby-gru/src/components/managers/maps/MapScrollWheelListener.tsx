import { useDispatch, useSelector, useStore } from "react-redux";
import { useCallback, useRef } from "react";
import { enqueueSnackbar, setShownControl } from "@/store";
import { useDocumentEventListener } from "../../../hooks/useDocumentEventListener";
import { useFastContourMode } from "../../../hooks/useFastContourMode";
import { useMapDisplay } from "../../../hooks/useMapDisplay";
import { RootState } from "../../../store/MoorhenReduxStore";
import { selectMapRepresentationsOfMap } from "../../../store/mapRepresentationsSlice";
import { moorhen } from "../../../types/moorhen";
import { isViewOutside } from "../../../utils/Representation/mapRepresentationData";

/**
 * @param allShown - Move all shown representations of the map together, `mapContourLevel` being the lowest of their
 * levels (multi-representation mode)
 * @param showLevel - Say the new level in the contour level popup (default true). The wheel can change several maps at
 * once (`mapLinks.scrollMapUids`), and the popup says one level.
 * @param warnWhenHidden - Warn when the wheel is turned and the map is not displayed (default true). Off for a hidden
 * map that scrolls with others that are shown.
 */
export const MapScrollWheelListener = (props: {
    mapContourLevel: number;
    mapIsVisible: boolean;
    map: moorhen.Map;
    allShown?: boolean;
    showLevel?: boolean;
    warnWhenHidden?: boolean;
}) => {
    const { showLevel = true, warnWhenHidden = true } = props;
    const mapContourLevelRef = useRef<number>(1);
    mapContourLevelRef.current = props.mapContourLevel;

    // The radius of the draw mode in use, from the map's display record
    const mapRadius = useMapDisplay(props.map).radius;

    const zoomLevel = useSelector((state: RootState) => state.sceneSettings.zoom);
    const contourWheelSensitivityFactor = useSelector((state: RootState) => state.mouseSettings.contourWheelSensitivityFactor);
    const store = useStore<RootState>();
    const origin = store.getState().sceneSettings.origin;

    // Use the fast contour mode hook
    const { fastMapContourLevel } = useFastContourMode({
        allShown: props.allShown ?? false,
        map: props.map,
        mapRadius,
        radiusThreshold: 25,
        fastRadius: "auto",
        timeoutDelay: 500,
    });

    const dispatch = useDispatch();
    // Debouncing refs for performance
    const debounceTimeoutRef = useRef<NodeJS.Timeout | null>(null);
    const lastWheelTimeRef = useRef<number>(0);
    const debounceDelayMs = 25; // Adjust this value as needed
    const debounceRepeatTime = 50;

    // A representation drawn around a fixed centre (its origin lock: the map has none of its own) is not drawn where
    // the view has left it. The wheel is out of the map when that is so for every representation it changes: the
    // shown ones in multi-representation mode, else the first. One that follows the view is always drawn here.
    const records = useSelector((state: RootState) => selectMapRepresentationsOfMap(state, props.map.uniqueId));
    const changed = props.allShown ? records.filter(record => record.visible) : records.slice(0, 1);
    const outOfMap = changed.length > 0 && changed.every(record => isViewOutside(record, origin, 8 * zoomLevel));
    const handleWheelContourLevel = useCallback(
        (evt: moorhen.WheelContourLevelEvent) => {
            evt.preventDefault();
            if (outOfMap) {
                dispatch(enqueueSnackbar({ message: `Out of map bounds! \nIncrease map radius or unlock origin`, variant: "warning" }));
                return;
            }

            if (!props.mapIsVisible) {
                if (warnWhenHidden) {
                    dispatch(enqueueSnackbar({ message: "Scroll map not displayed, cannot change contour lvl.", variant: "warning" }));
                }
                return;
            }

            // Prevent rapid-fire wheel events from causing performance issues
            const now = Date.now();
            if (now - lastWheelTimeRef.current < debounceRepeatTime) {
                return;
            }
            lastWheelTimeRef.current = now;

            const scaling = props.map.isEM ? props.map.levelRange[0] : 0.01;
            let newMapContourLevel: number;

            if (evt.detail.factor > 1) {
                newMapContourLevel = mapContourLevelRef.current + contourWheelSensitivityFactor * scaling;
            } else {
                newMapContourLevel = mapContourLevelRef.current - contourWheelSensitivityFactor * scaling;
            }

            // Clear existing timeout and set a new one for debounced update
            if (debounceTimeoutRef.current) {
                clearTimeout(debounceTimeoutRef.current);
            }

            debounceTimeoutRef.current = setTimeout(() => {
                if (newMapContourLevel) {
                    fastMapContourLevel(newMapContourLevel);
                    if (showLevel) {
                        dispatch(
                            setShownControl({
                                name: "mapContourLvl",
                                payload: { molNo: props.map.molNo, mapPrecision: props.map.levelRange[0] },
                            })
                        );
                    }
                }
                debounceTimeoutRef.current = null;
            }, debounceDelayMs);
        },
        [props.map, props.mapIsVisible, mapContourLevelRef, fastMapContourLevel, enqueueSnackbar, outOfMap, showLevel, warnWhenHidden]
    );

    useDocumentEventListener<moorhen.WheelContourLevelEvent>("wheelContourLevelChanged", handleWheelContourLevel);

    return null;
};
