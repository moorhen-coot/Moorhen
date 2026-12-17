import { useDispatch, useSelector } from "react-redux";
import type { RootState } from "@/store/MoorhenReduxStore";
import { linkMap, selectMapChildUids, selectMapParentUid, unlinkMap } from "@/store/mapLinksSlice";
import type { MoorhenMap } from "@/utils/MoorhenMap";
import { MoorhenButton, MoorhenPopoverButton } from "../../inputs";
import { MoorhenStack } from "../../interface-base";
import { MoorhenMenuItem } from "../../interface-base/MenuItems/MenuItem";

const mapLabel = (map: MoorhenMap): string => `#${map.molNo} ${map.name}`;

/**
 * The chain on a map card: which maps this one is linked to (store/mapLinksSlice), with a popover to link it to
 * another map as its child, or to unlink it.
 *
 * Maps loaded together are linked as they arrive; this is for the rest, and for undoing a link that is wrong.
 */
export const MapLinkButton = (props: { map: MoorhenMap }) => {
    const { map } = props;
    const dispatch = useDispatch();
    const maps = useSelector((state: RootState) => state.maps) as unknown as MoorhenMap[];
    const parentUid = useSelector((state: RootState) => selectMapParentUid(state, map.uniqueId));
    const childUids = useSelector((state: RootState) => selectMapChildUids(state, map.uniqueId));

    const parent = maps.find(other => other.uniqueId === parentUid);
    const children = maps.filter(other => childUids.includes(other.uniqueId));
    const others = maps.filter(other => other !== map && other !== parent && !children.includes(other));
    const linked = Boolean(parent) || children.length > 0;

    const tooltip = parent
        ? `Linked to ${mapLabel(parent)}`
        : children.length > 0
          ? `Linked: ${children.map(mapLabel).join(", ")}`
          : "Link to another map";

    return (
        <MoorhenPopoverButton
            icon={linked ? "MatSymLink" : "MatSymLinkOff"}
            size="accordion"
            popoverPlacement="left"
            tooltip={tooltip}
            ariaLabel="Linked maps"
        >
            <MoorhenStack direction="vertical" gap="0.3rem" style={{ minWidth: "14rem" }}>
                {parent && (
                    <MoorhenStack direction="horizontal" gap="0.5rem" align="center" justify="space-between">
                        <span>Child of {mapLabel(parent)}</span>
                        <MoorhenButton
                            type="icon-only"
                            icon="MatSymLinkOff"
                            tooltip="Unlink"
                            onClick={() => dispatch(unlinkMap(map.uniqueId))}
                        />
                    </MoorhenStack>
                )}
                {children.length > 0 && <span style={{ fontSize: "0.8rem", opacity: 0.7 }}>Its children</span>}
                {children.map(child => (
                    <MoorhenStack key={child.uniqueId} direction="horizontal" gap="0.5rem" align="center" justify="space-between">
                        <span>{mapLabel(child)}</span>
                        <MoorhenButton
                            type="icon-only"
                            icon="MatSymLinkOff"
                            tooltip="Unlink"
                            onClick={() => dispatch(unlinkMap(child.uniqueId))}
                        />
                    </MoorhenStack>
                ))}
                {!linked && <span>Not linked to any map</span>}
                {others.length > 0 && (
                    <>
                        <span style={{ fontSize: "0.8rem", opacity: 0.7 }}>
                            {parent ? "Make it the child of another map" : "Make it the child of"}
                        </span>
                        {others.map(other => (
                            <MoorhenMenuItem
                                key={other.uniqueId}
                                onClick={() => {
                                    dispatch(linkMap({ childUid: map.uniqueId, parentUid: other.uniqueId }));
                                }}
                            >
                                {mapLabel(other)}
                            </MoorhenMenuItem>
                        ))}
                    </>
                )}
            </MoorhenStack>
        </MoorhenPopoverButton>
    );
};
