import { useDispatch, useSelector } from "react-redux";
import { useMemo } from "react";
import { selectShownLevelsBase, setMapVisible } from "@/store/mapRepresentationsSlice";
import { useIsMultiRepresentation } from "../../../hooks/useMapDisplay";
import { useMapDisplay } from "../../../hooks/useMapDisplay";
import { setRefinementMap } from "../../../store/generalStatesSlice";
import { setRequestDrawScene } from "../../../store/glRefSlice";
import { selectIsScrollMap, setMapScroll } from "../../../store/mapLinksSlice";
import { addMap } from "../../../store/mapsSlice";
import { moorhen } from "../../../types/moorhen";
import { doDownload } from "../../../utils/utils";
import { MoorhenPopoverButton } from "../../inputs";
import { MoorhenButton } from "../../inputs";
import { MoorhenAccordion, MoorhenMenuItemPopover } from "../../interface-base";
import { MoorhenStack } from "../../interface-base";
import { MoorhenMenuItem } from "../../interface-base/MenuItems/MenuItem";
import { DeleteDisplayObject, SetMapWeight } from "../../menu-item";
import { ItemName } from "../utils/ItemName";
import { MapColourSelector } from "./MapColourSelector";
import { MapHistogramAccordion } from "./MapHistogramAccordion";
import { MapLevelControls } from "./MapLevelControls";
import { MapLinkButton } from "./MapLinkButton";
import { MapRepresentationsCard, MapRepresentationsToolbar } from "./MapRepresentationChips";
import { MapRepresentationEditor } from "./MapRepresentationEditor";
import { MapSettingsAccordion } from "./MapSettingsAccordion";
import { useMapCardStartsOpen } from "./mapCardStartsOpen";
import { MoorhenMapInfoCard } from "./MoorhenMapInfoCard";

type MoorhenMapCardPropsInterface = {
    map: moorhen.Map;
    initialContour?: number;
    initialRadius?: number;
    modalWidth?: number;
    isOpen?: boolean;
    onCollapseToggle?: (key: number, isOpen: boolean) => void;
};

export const MoorhenMapCard = (props: MoorhenMapCardPropsInterface) => {
    const { initialContour = 0.8, initialRadius = 13 } = props;

    // From the map's first representation (map-display.md), which the single-representation controls act on: the
    // radius of the draw mode and the opacity of the style in use
    const display = useMapDisplay(props.map);
    const mapRadius = display.record ? display.radius : initialRadius;
    const mapContourLevel = display.record ? display.contourLevel : initialContour;
    const mapStyle = display.style;
    const mapOpacity = display.alpha;

    // "Active" is two things, set apart: the map refined against, and the maps the wheel changes (mapLinksSlice)
    const activeMap = useSelector((state: moorhen.State) => state.generalStates.activeMap);
    const isRefinementMap = props.map.molNo === activeMap?.molNo;
    const isScrollMap = useSelector((state: moorhen.State) => selectIsScrollMap(state, props.map.uniqueId));
    // Draw Settings act on the first representation: usable while it is shown. The map's own actions (colour, map
    // info, weight) while any of its representations is. The eye shows / hides the map.
    const mapIsVisible = display.visible;
    const mapShown = display.mapVisible;
    const dispatch = useDispatch();

    // Multi-representation mode: each representation's level and draw settings are in its chip's edit popover
    const isMultiRepresentation = useIsMultiRepresentation(props.map);
    // The card's level in multi-representation mode: the lowest shown (the histogram's guide line)
    const shownBase = useSelector((state: moorhen.State) => selectShownLevelsBase(state, props.map.uniqueId));

    const cardTitle = useMemo(() => {
        return (
            <div style={{ display: "flex", alignItems: "center", gap: "0.5rem", minWidth: 0 }}>
                <span style={{ flexShrink: 0 }}>#{props.map.molNo}</span>
                <MapColourSelector map={props.map} mapIsVisible={mapShown} />
                <div style={{ minWidth: 0, flex: "1 1 0" }}>
                    <ItemName item={props.map} />
                </div>
            </div>
        );
    }, [props.map]);

    const handleDownload = async () => {
        const response = await props.map.getMap();
        doDownload([response.data.result.mapData], `${props.map.name.replace(".mtz", "")}.map`);
    };

    const handleVisibility = () => {
        dispatch(setMapVisible({ mapUid: props.map.uniqueId, visible: !display.mapVisible }));
        dispatch(setRequestDrawScene()); //this is annoying idk why the map manager doesn't redraw here
    };

    const handleCopyMap = async () => {
        const newMap = await props.map.copyMap();
        dispatch(addMap(newMap));
    };
    const dropDownMenu: React.JSX.Element = (
        <div style={{ display: "flex", flexDirection: "column", width: "150px" }}>
            <MoorhenMenuItem
                onClick={() => {
                    handleCopyMap();
                }}
            >
                Copy Map
            </MoorhenMenuItem>
            <MoorhenMapInfoCard key="info-map" disabled={!mapShown} map={props.map} />
            <MoorhenMenuItemPopover disabled={!mapShown} menuItemText="Set Map Weight">
                <SetMapWeight key="set-map-weight" map={props.map} />
            </MoorhenMenuItemPopover>
            <MoorhenMenuItemPopover menuItemText="Delete Map">
                <DeleteDisplayObject key="delete-map" item={props.map} />
            </MoorhenMenuItemPopover>
        </div>
    );

    const extraControls: React.JSX.Element[] = [
        <MoorhenButton
            key="visibility"
            icon={`${display.mapVisible ? "MatSymVisibility" : "MatSymVisibilityOff"}`}
            onClick={handleVisibility}
            type="icon-only"
            size="accordion"
            tooltip="Toggle visibility"
        />,
        <MoorhenButton
            key="centre on map"
            type="icon-only"
            icon={`MatSymTiltShiftFilter`}
            onClick={() => {
                props.map.centreOnMap();
            }}
            size="accordion"
            tooltip="Centre on map"
        />,
        <MoorhenButton
            key="download"
            type="icon-only"
            icon={`MatSymDownload`}
            onClick={handleDownload}
            size="accordion"
            tooltip="Save model file"
        />,
        <MapLinkButton key="link" map={props.map} />,
        <MoorhenPopoverButton key="more" size="accordion" popoverPlacement="left" tooltip="More">
            {dropDownMenu}
        </MoorhenPopoverButton>,
    ];

    // Collapsed for a map loaded hidden and not shown since (mapCardStartsOpen.ts)
    const startsOpen = useMapCardStartsOpen(props.map);

    return (
        <MoorhenAccordion
            title={cardTitle}
            type="card"
            defaultOpen={startsOpen}
            extraControls={extraControls}
            onChange={isOpen => (props.onCollapseToggle ? props.onCollapseToggle(props.map.molNo, isOpen) : () => {})}
            open={props.isOpen}
        >
            <MoorhenStack direction="vertical">
                <MapRepresentationsToolbar map={props.map} />
                <MapRepresentationsCard
                    map={props.map}
                    editor={recordId => (
                        <MapRepresentationEditor
                            map={props.map}
                            recordId={recordId}
                            level={<MapLevelControls map={props.map} initialContour={initialContour} recordId={recordId} />}
                        />
                    )}
                />
                <MoorhenStack direction="horizontal" gap="1rem" align="center">
                    {/* What "active" was, set apart: refined against (one map), changed by the wheel (any number).
                        No wider than its buttons: the level controls start right after it and take the rest of the row */}
                    <MoorhenStack direction="vertical" gap="0.3rem" flex={0}>
                        <MoorhenButton
                            id={`active-map-toggle-${props.map.molNo}`}
                            style={{ minWidth: "6rem" }}
                            type="toggle"
                            checked={isRefinementMap}
                            onClick={() => dispatch(setRefinementMap(props.map))}
                            icon={isRefinementMap ? "MatSymRadioButtonChecked" : "MatSymRadioButtonUnchecked"}
                            tooltip="Refine against this map"
                        >
                            Refine
                        </MoorhenButton>
                        <MoorhenButton
                            id={`scroll-map-toggle-${props.map.molNo}`}
                            style={{ minWidth: "6rem" }}
                            type="toggle"
                            checked={isScrollMap}
                            onClick={() => dispatch(setMapScroll({ mapUid: props.map.uniqueId, scroll: !isScrollMap }))}
                            icon={isScrollMap ? "MatSymCheckedBox" : "MatSymCheckBox"}
                            tooltip="The mouse wheel changes this map's contour level (and its linked maps', set from this one)"
                        >
                            Scroll
                        </MoorhenButton>
                    </MoorhenStack>
                    {/* In multi-representation mode: all shown representations together, by the same amount */}
                    <MapLevelControls map={props.map} initialContour={initialContour} allShown={isMultiRepresentation} />
                </MoorhenStack>
                <MapHistogramAccordion
                    map={props.map}
                    currentContourLevel={isMultiRepresentation && shownBase !== undefined ? shownBase : mapContourLevel}
                />
                {!isMultiRepresentation && (
                    <MapSettingsAccordion
                        map={props.map}
                        mapIsVisible={mapIsVisible}
                        mapStyle={mapStyle}
                        mapRadius={mapRadius}
                        mapOpacity={mapOpacity}
                    />
                )}
            </MoorhenStack>
        </MoorhenAccordion>
    );
};
