import { useDispatch, useSelector, useStore } from "react-redux";
import { useCallback, useRef } from "react";
import { enqueueSnackbar, setShownControl } from "@/store";
import { useDocumentEventListener } from "../../../hooks/useDocumentEventListener";
import { useFastContourMode } from "../../../hooks/useFastContourMode";
import { useMapDisplay } from "../../../hooks/useMapDisplay";
import { RootState } from "../../../store/MoorhenReduxStore";
import { selectMapRepresentationsOfMap } from "../../../store/mapRepresentationsSlice";
import { isViewOutside } from "../../../utils/Representation/mapRepresentationData";
import { moorhen } from "../../../types/moorhen";

/**
 * @param allShown - Move all shown representations of the map together, `mapContourLevel` being the lowest of their
 * levels (multi-representation mode)
 */
export const MapScrollWheelListener = (props: { mapContourLevel: number; mapIsVisible: boolean; map: moorhen.Map; allShown?: boolean }) => {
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
                dispatch(enqueueSnackbar({ message: "Active map not displayed, cannot change contour lvl.", variant: "warning" }));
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
                    dispatch(
                        setShownControl({
                            name: "mapContourLvl",
                            payload: { molNo: props.map.molNo, mapPrecision: props.map.levelRange[0] },
                        })
                    );
                }
                debounceTimeoutRef.current = null;
            }, debounceDelayMs);
        },
        [props.map, mapContourLevelRef, fastMapContourLevel, enqueueSnackbar, outOfMap]
    );

    useDocumentEventListener<moorhen.WheelContourLevelEvent>("wheelContourLevelChanged", handleWheelContourLevel);

    return null;
};
