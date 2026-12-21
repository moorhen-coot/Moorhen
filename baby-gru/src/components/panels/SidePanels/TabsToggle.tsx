import { useDispatch, useSelector } from "react-redux";
import React, { useState } from "react";
import { RootState, setShownSidePanel } from "@/store";
import type { SidePanelIcon } from "@/InstanceManager/UiExtensions";
import { MoorhenIcon } from "../../icons/MoorhenIcon";
import { MoorhenButton } from "../../inputs";
import { MoorhenStack } from "../../interface-base/Stack/Stack";
import { SidePanelIDs } from "./SidePanelList";

type TabsToggleProps = {
    label: string;
    icon: SidePanelIcon;
    showHintLabel?: boolean;
    id: SidePanelIDs;
    onDelete: (id: SidePanelIDs) => void;
};
export const TabsToggle = (props: TabsToggleProps) => {
    const { label, icon, showHintLabel, id } = props;
    const dispatch = useDispatch();
    const isShown = useSelector((state: RootState) => state.globalUI.shownSidePanel === id);
    const [hovered, setHovered] = useState(false);
    const iconColor = isShown ? "inherit" : "var(--moorhen-inactive-tab)";

    return (
        <div className={`moorhen__panel-container-toggle-button ${isShown ? "visible" : ""}`}>
            <button
                style={{ all: "unset" }}
                onClick={() => {
                    dispatch(setShownSidePanel(isShown ? null : id));
                }}
                onMouseEnter={() => {
                    setHovered(true);
                }}
                onMouseLeave={() => {
                    setHovered(false);
                }}
            >
                <MoorhenStack direction="column" justify="center" align="center">
                    <MoorhenIcon
                        size="medium"
                        isActive={true}
                        moorhenSVG={!isShown ? "MatSymArrowLeft" : "MatSymArrowRight"}
                        hover={hovered}
                        style={{ color: iconColor }}
                    />
                    {icon &&
                        (typeof icon === "string" ? (
                            <MoorhenIcon size="medium" isActive={true} moorhenSVG={icon} hover={hovered} style={{ color: iconColor }} />
                        ) : (
                            // An image keeps its colours: faded as the other tabs' icons are while its panel is not shown
                            <MoorhenIcon size="medium" isActive={true} src={icon.src} alt={label} hover={hovered} style={{ opacity: isShown ? 1 : 0.6 }} />
                        ))}
                    {showHintLabel && <div className="moorhen__panel-container-toggle-button-hint-label">{label}</div>}
                </MoorhenStack>
            </button>
            <MoorhenButton
                type="icon-only"
                size="medium"
                icon="MatSymClose"
                onClick={() => props.onDelete(id)}
                variant="danger"
                style={{ color: iconColor }}
            />
        </div>
    );
};
