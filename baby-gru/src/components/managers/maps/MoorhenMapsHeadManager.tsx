import { useSelector } from "react-redux";
import { useIsMultiRepresentation, useMapDisplay } from "../../../hooks/useMapDisplay";
import { selectIsMapVisible, selectShownLevelsBase } from "../../../store/mapRepresentationsSlice";
import { moorhen } from "../../../types/moorhen";
import { MapScrollWheelListener } from "./MapScrollWheelListener";

/** The scroll-wheel contour level control of one map */
const MapScrollWheel = (props: { map: moorhen.Map; first: boolean; anyVisible: boolean }) => {
    const { map } = props;
    const display = useMapDisplay(map);
    // Multi-representation mode: the wheel moves all shown representations together, from the lowest level
    const allShown = useIsMultiRepresentation(map);
    const shownBase = useSelector((state: moorhen.State) => selectShownLevelsBase(state, map.uniqueId));
    const mapIsVisible = allShown ? shownBase !== undefined : (display?.visible ?? false);
    const mapContourLevel =
        allShown && shownBase !== undefined ? shownBase : display?.record ? display.contourLevel : (map?.suggestedContourLevel ?? 0.003);

    return (
        <MapScrollWheelListener
            map={map}
            mapIsVisible={mapIsVisible}
            mapContourLevel={mapContourLevel}
            allShown={allShown}
            // One of several: only the first says its level, and a hidden one is passed over while another is shown
            showLevel={props.first}
            warnWhenHidden={props.first && !props.anyVisible}
        />
    );
};

/**
 * Mounts the scroll-wheel contour level control of each map the wheel changes (`mapLinks.scrollMapUids`: the active
 * map and the maps linked to it, unless set otherwise from the map cards).
 *
 * @remarks
 * Maps are no longer drawn from React: the instance's `MapDisplayDriver` draws them from their representation
 * records (see .roadmaps/map-display.md).
 */
export const MoorhenMapsHeadManager = () => {
    const scrollMapUids = useSelector((state: moorhen.State) => state.mapLinks.scrollMapUids);
    const maps = useSelector((state: moorhen.State) => state.maps);
    const anyVisible = useSelector((state: moorhen.State) => scrollMapUids.some(mapUid => selectIsMapVisible(state, mapUid)));
    const scrollMaps = scrollMapUids.map(mapUid => maps.find(item => item.uniqueId === mapUid)).filter(Boolean);

    return (
        <>
            {scrollMaps.map((map, index) => (
                <MapScrollWheel key={map.uniqueId} map={map} first={index === 0} anyVisible={anyVisible} />
            ))}
        </>
    );
};
