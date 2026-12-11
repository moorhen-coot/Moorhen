import React from "react";
import { MoorhenSVG } from "../../icons";
import { MoorhenSceneSettings } from "../../modal/MoorhenSceneSettingsModal";
import { Moorhen2DObjectsPanel, Moorhen3DObjectsPanel, MoorhenVectorsPanel } from "./ObjectPanels";
import { MoorhenAnnotations } from "../../modal/MoorhenAnnotationsModal";
import { LigandsPanel } from "./LigandsPanel";
import { MapsPanel } from "./MapsPanel";
import { ModelsPanel } from "./ModelsPanel";
import { MoviePanel } from "./MoviePanel/MoviePanel";
import { SidePanelContainer } from "./utils/SidePanelContainer";

export type SidePanelIDs = "models" | "maps" | "ligands" | "sceneSettings" | "vectors" | "overlay2DObjects"| "3DObjects" | "annotations" | "movie" | (string & {});
export type MoorhenPanel = { icon: MoorhenSVG; label: string; panelContent: React.JSX.Element };
export const PanelsList: Partial<Record<SidePanelIDs, MoorhenPanel>> = {
    maps: { icon: "menuMaps", label: "Maps", panelContent: <MapsPanel /> },
    models: { icon: "menuModels", label: "Models", panelContent: <ModelsPanel /> },
    ligands: { icon: "ligand", label: "Ligands", panelContent: <LigandsPanel /> },
    vectors: {
        icon: "menuVectors",
        label: "Vectors",
        panelContent: (
            <SidePanelContainer title="Vectors">
                <MoorhenVectorsPanel />
            </SidePanelContainer>
        )
    },
    overlay2DObjects: {
        icon: "menu2DObjects",
        label: "2D Objects",
        panelContent: (
            <SidePanelContainer title="2D objects">
                <Moorhen2DObjectsPanel />
            </SidePanelContainer>
        )
    },
    "3DObjects": {
        icon: "menu3DObjects",
        label: "3D Objects",
        panelContent: (
            <SidePanelContainer title="3D objects">
                <Moorhen3DObjectsPanel />
            </SidePanelContainer>
        )
    },
    annotations: {
        icon: "annotations",
        label: "Annotations",
        panelContent: (
            <SidePanelContainer title="Annotations">
                <MoorhenAnnotations/>
            </SidePanelContainer>
        )
    },
    movie: { icon: "clapperboard", label: "Movie", panelContent: <MoviePanel /> },
    sceneSettings: {
        icon: "MatSymVisibility",
        label: "SceneSettings",
        panelContent: (
            <SidePanelContainer title="Scene Settings">
                <MoorhenSceneSettings />
            </SidePanelContainer>
        ),
    },
};
