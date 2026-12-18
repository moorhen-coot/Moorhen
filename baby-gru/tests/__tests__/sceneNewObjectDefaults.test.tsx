/**
 * The scene panel's line on how the scene shows new molecules and maps, and the "Change" button that opens the
 * controls (MoorhenSceneSettingsModal.tsx): the controls are out of the panel until asked for, and the line says
 * what they are set to.
 */
import "@testing-library/jest-dom";
import { act, fireEvent, render, screen } from "@testing-library/react";
import { Provider } from "react-redux";
import { MoorhenInstanceProvider } from "../../src/InstanceManager";
import { MoorhenMenuSystem } from "../../src/components/menu-system/MenuSystem";
import { NewObjectDefaults } from "../../src/components/modal/MoorhenSceneSettingsModal";
import { createMoorhenStore } from "../../src/store/MoorhenReduxStore";
import { applySceneSettingsSnapshot } from "../../src/store/sceneSettingsSlice";
import { builtInSceneDefaults } from "../../src/store/userScenesSlice";
import "./testUtils";

const show = () => {
    const store = createMoorhenStore();
    render(
        <Provider store={store}>
            <MoorhenInstanceProvider menuSystem={new MoorhenMenuSystem()}>
                <NewObjectDefaults />
            </MoorhenInstanceProvider>
        </Provider>
    );
    const line = () => screen.getByLabelText("How new molecules and maps are shown").textContent;
    const change = () => screen.getByRole("button", { name: "Change how new molecules and maps are shown" });
    return { store, line, change };
};

describe("how a scene shows new molecules and maps, in the scene panel", () => {
    it("is one line of text, the controls out of the way", () => {
        const { line } = show();
        expect(line()).toBe("New molecules: Ribbons and ligands · crystal maps: Mesh · EM maps: Surface, whole map");
        expect(screen.queryByLabelText("New EM maps shown as")).toBeNull();
        expect(screen.queryByLabelText("New molecules shown as")).toBeNull();
    });

    it("follows the scene shown", () => {
        const { store, line } = show();
        act(() => {
            store.dispatch(applySceneSettingsSnapshot(builtInSceneDefaults("Model Building")));
        });
        expect(line()).toBe("New molecules: Bonds · crystal maps: Mesh · EM maps: Mesh + surface, local");
    });

    it("Change opens the controls, and the line follows what is chosen there", () => {
        const { store, line, change } = show();
        fireEvent.click(change());
        fireEvent.change(screen.getByLabelText("New crystal maps shown as"), { target: { value: "filled-mesh" } });
        fireEvent.change(screen.getByLabelText("New molecules shown as"), { target: { value: "CRs" } });
        fireEvent.click(screen.getByLabelText("Draw new EM maps locally (around the view)"));
        expect(store.getState().sceneSettings).toMatchObject({
            defaultCrystalMapRepresentation: "filled-mesh",
            defaultRepresentationStyle: "CRs",
            defaultEMMapDrawMode: "local",
        });
        expect(line()).toBe("New molecules: Ribbons · crystal maps: Filled mesh · EM maps: Surface, local");
        fireEvent.click(screen.getByLabelText("Hide new crystal maps (toggle visibility in the maps panel)"));
        expect(store.getState().sceneSettings).toMatchObject({ defaultCrystalMapVisible: false, defaultEMMapVisible: true });
        expect(line()).toBe("New molecules: Ribbons · crystal maps: Filled mesh (hidden) · EM maps: Surface, local");
        fireEvent.click(screen.getByLabelText("Hide new EM maps (toggle visibility in the maps panel)"));
        expect(line()).toBe("New molecules: Ribbons · crystal maps: Filled mesh (hidden) · EM maps: Surface, local (hidden)");
        // Still open after a choice; closed by the button
        expect(screen.getByLabelText("New EM maps shown as")).toBeInTheDocument();
        fireEvent.click(change());
        expect(screen.queryByLabelText("New EM maps shown as")).toBeNull();
    });
});
