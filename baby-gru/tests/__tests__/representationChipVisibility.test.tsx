/**
 * The eye of a representation's chip says what the representation says, each time the chip is drawn: a scene or
 * snapshot that keeps a representation (same id, so the same chip) shows or hides it without the chip being told.
 * Before, the chip kept a copy from when it was made, and showed the eye of the scene left behind.
 */
import { act, fireEvent, render } from "@testing-library/react";
import { Provider } from "react-redux";
import { MoorhenInstanceProvider } from "../../src/InstanceManager";
import { CustomRepresentationChip } from "../../src/components/card/MoleculeCard/RepresentationChip";
import { createMoorhenStore } from "../../src/store/MoorhenReduxStore";
import { showMolecule } from "../../src/store/moleculesSlice";
import { sceneShown } from "../../src/store/userScenesSlice";
import { mockMenuSystem } from "./testUtils";

// The chip asks Coot which of the molecule's residues have no dictionary: none here
jest.mock("../../src/InstanceManager/useMoorhenInstance", () => {
    const actual = jest.requireActual("../../src/InstanceManager/useMoorhenInstance");
    const workerCommand = { get_residue_names_with_no_dictionary: async () => [] };
    return {
        ...actual,
        useMoorhenInstance: () =>
            new Proxy(actual.useMoorhenInstance(), {
                get: (instance, key) => (key === "workerCommand" ? workerCommand : Reflect.get(instance, key)),
            }),
    };
});

const setUp = (interfaceVisible: boolean) => {
    const molecule = { molNo: 0, uniqueId: "mol-1", numberOfModels: 1, ligands: [], ligandDicts: {}, clearBuffersOfStyle: () => undefined };
    const calls: string[] = [];
    const representation = {
        uniqueId: "rep-1",
        style: "CRs",
        cid: "//A",
        colourRules: [],
        visible: interfaceVisible,
        interfaceOption: { selectionType: "chain", visible: interfaceVisible },
        buildParams: null,
        show: () => calls.push("show"),
        hide: () => calls.push("hide"),
    };
    const store = createMoorhenStore();
    store.dispatch(showMolecule(molecule as never));
    const { container } = render(
        <Provider store={store}>
            <MoorhenInstanceProvider menuSystem={mockMenuSystem}>
                <CustomRepresentationChip
                    addColourRulesAnchorDivRef={{ current: null }}
                    molecule={molecule as never}
                    representation={representation as never}
                />
            </MoorhenInstanceProvider>
        </Provider>
    );
    /** The icon of the chip's eye button: "MatSymVisibility" or "MatSymVisibilityOff" */
    const eye = () => container.querySelector("button .moorhen__icon")?.getAttribute("aria-label");
    const clickEye = () => fireEvent.click(container.querySelector("button") as HTMLElement);
    return { store, representation, calls, eye, clickEye };
};

describe("the eye of a representation's chip", () => {
    test("starts as the representation says", () => {
        expect(setUp(true).eye()).toBe("MatSymVisibility");
        expect(setUp(false).eye()).toBe("MatSymVisibilityOff");
    });

    test("follows a scene that hides, then shows, the representation it keeps", () => {
        const { store, representation, eye } = setUp(true);
        // What UserSceneManager.showScene does to a representation it keeps, then says a scene was shown
        representation.interfaceOption.visible = false;
        act(() => void store.dispatch(sceneShown()));
        expect(eye()).toBe("MatSymVisibilityOff");
        representation.interfaceOption.visible = true;
        act(() => void store.dispatch(sceneShown()));
        expect(eye()).toBe("MatSymVisibility");
    });

    test("clicked after a scene hid the representation, shows it (and does not hide it a second time)", () => {
        const { store, representation, calls, eye, clickEye } = setUp(true);
        representation.interfaceOption.visible = false;
        act(() => void store.dispatch(sceneShown()));
        clickEye();
        expect(calls).toEqual(["show"]);
        expect(representation.interfaceOption.visible).toBe(true);
        expect(eye()).toBe("MatSymVisibility");
        clickEye();
        expect(calls).toEqual(["show", "hide"]);
        expect(eye()).toBe("MatSymVisibilityOff");
    });
});
