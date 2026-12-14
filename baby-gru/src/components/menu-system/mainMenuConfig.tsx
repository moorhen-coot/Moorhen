import React from "react";
import { MoorhenSVG } from "../icons";
import { ModalComponentProps, ModalKey } from "../interface-base/ModalBase/ModalsContainer";
import { SidePanelIDs } from "../panels";
import { MoorhenDevMenu } from "./MoorhenDevMenu";
import { MoorhenStructureHistoryMenu } from "./StructureHistoryMenu";
import "./main-menu.css";

export type Icon = { icon: MoorhenSVG; iconSrc?: never } | { icon?: never; iconSrc: string };
export type MainMenuEntrySubMenu = {
    type: "sub-menu";
    label: string;
    ariaLabel?: string;
    menu: string;
    /** @deprecated Ignored: an open menu is placed by measuring the button that opened it */
    align?: number;
} & Icon;

export type MainMenuEntryModal = {
    type: "modal";
    label: string;
    ariaLabel?: string;
    modal: ModalKey;
    args?: ModalComponentProps;
} & Icon;

export type MainMenuEntryPanel = {
    type: "panel";
    label: string;
    ariaLabel?: string;
    panel: SidePanelIDs;
} & Icon;

export type MainMenuEntryJSX = {
    type: "jsx";
    label: string;
    ariaLabel?: string;
    component: React.JSX.Element;
    props?: {};
    /** @deprecated Ignored: an open menu is placed by measuring the button that opened it */
    align?: number;
} & Icon;

/** Runs `action` once per click and closes the menu, so non-React hosts can add buttons */
export type MainMenuEntryAction = {
    type: "action";
    label: string;
    ariaLabel?: string;
    action: () => void;
} & Icon;

export type MainMenuType = MainMenuEntrySubMenu | MainMenuEntryModal | MainMenuEntryJSX | MainMenuEntryPanel | MainMenuEntryAction;

export type MainMenuMap = {
    [key: number]: MainMenuType;
};

export const MainMenu: MainMenuMap = {
    1: {
        type: "sub-menu",
        label: "File",
        ariaLabel: "File Menu",
        icon: `MatSymFileOpen`,
        menu: "file",
    },
    2: {
        type: "sub-menu",
        label: "Edit",
        ariaLabel: "Edit Menu",
        icon: `MatSymEdit`,
        menu: "edit",
    },
    3: {
        type: "sub-menu",
        ariaLabel: "Refine Menu",
        label: "Refine",
        icon: `MatSymTune`,
        menu: "refine",
    },
    4: {
        type: "sub-menu",
        ariaLabel: "Draw Menu",
        label: "Draw",
        icon: `MatSymVisibility`,
        menu: "view",
    },
    5: {
        type: "sub-menu",
        ariaLabel: "Validation Menu",
        label: "Validation",
        icon: `MatSymFactCheck`,
        menu: "validation",
    },
    // The ligand menu's items are at the top of the Ligands panel (and still in the "ligand" submenu)
    6: {
        type: "panel",
        label: "Ligands",
        ariaLabel: "Open Ligands Panel",
        icon: `ligand`,
        panel: "ligands",
    },
    7: {
        type: "panel",
        label: "Models",
        ariaLabel: "Open Models Panel",
        icon: `menuModels`,
        panel: "models",
    },
    8: {
        type: "panel",
        label: "Maps",
        ariaLabel: "Open Maps Panel",
        icon: `menuMaps`,
        panel: "maps",
    },
    9: {
        type: "sub-menu",
        label: "Map Tools",
        icon: `MatSymConstruction`,
        menu: "map-tools",
    },
    // The changes made to the molecules' atoms, to undo and redo (InstanceManager/StructureHistory.ts)
    10: {
        type: "jsx",
        label: "History",
        ariaLabel: "History Menu",
        icon: `MatSymHistory`,
        component: <MoorhenStructureHistoryMenu />,
    },
    11: {
        type: "sub-menu",
        ariaLabel: "Preferences Menu",
        label: "Preferences",
        icon: `MatSymSettings`,
        menu: "preferences",
    },
    12: {
        type: "sub-menu",
        ariaLabel: "Help Menu",
        label: "Help",
        icon: `MatSymHelp`,
        menu: "help",
    },
    13: {
        type: "jsx",
        label: "Dev tools",
        ariaLabel: "Developer Tools Menu",
        icon: `MatSymExperiment`,
        component: <MoorhenDevMenu />,
    },
} as const;
