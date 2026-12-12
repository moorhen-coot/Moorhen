/*
 * The shared text editor (2D text overlays and 3D annotations), and the annotations panel.
 *
 * The editor: one LaTeX switch, with the font and filled/outline choices hidden for LaTeX.
 * The panel: Apply adds a new annotation, then edits that one in place; Delete removes it.
 */
import { act, fireEvent, render, screen } from "@testing-library/react";
import { Provider } from "react-redux";
import { useState } from "react";
import "./testUtils";
import { createMoorhenStore } from "@/store/MoorhenReduxStore";
import { MoorhenMenuSystem } from "@/components/menu-system/MenuSystem";
import { MoorhenInstanceProvider } from "@/InstanceManager";
import { MoorhenTextStyleEditor } from "@/components/inputs";
import { MoorhenAnnotations } from "@/components/modal/MoorhenAnnotationsModal";
import { MoorhenAnnotationsPanel } from "@/components/panels/SidePanels/ObjectPanels";
import { addAnnotation, newAnnotation } from "@/store/annotationsSlice";
import { setOrigin } from "@/store/sceneSettingsSlice";
import { isTransient } from "@/utils/tags";
import type { MoorhenTextStyle } from "@/utils/textStyle";

const EditorHarness = (props: { initial: MoorhenTextStyle; seen: MoorhenTextStyle[] }) => {
    const [value, setValue] = useState(props.initial);
    return (
        <MoorhenTextStyleEditor
            value={value}
            onChange={changes => {
                const next = { ...value, ...changes };
                props.seen.push(next);
                setValue(next);
            }}
        />
    );
};

const switchFor = (container: HTMLElement, index: number) =>
    container.querySelectorAll<HTMLInputElement>("input.moorhen__toggle-input")[index];

describe("MoorhenTextStyleEditor", () => {
    test("the LaTeX switch hides the font and style, and keeps the colour", () => {
        const store = createMoorhenStore();
        const seen: MoorhenTextStyle[] = [];
        const { container } = render(
            <Provider store={store}>
                <MoorhenInstanceProvider menuSystem={new MoorhenMenuSystem()}>
                    <EditorHarness initial={{ text: "x^2", fontFamily: "serif", fontPixelSize: 20, drawStyle: "stroke" }} seen={seen} />
                </MoorhenInstanceProvider>
            </Provider>
        );
        expect(screen.getByText("Font")).toBeInTheDocument();
        expect(screen.getByText("Style")).toBeInTheDocument();
        expect(screen.getByText("Line width")).toBeInTheDocument();

        act(() => {
            fireEvent.click(switchFor(container, 0));
        });
        expect(seen[seen.length - 1].latex).toBe(true);
        expect(screen.queryByText("Font")).not.toBeInTheDocument();
        expect(screen.queryByText("Style")).not.toBeInTheDocument();
        expect(screen.queryByText("Line width")).not.toBeInTheDocument();
        expect(screen.getByText("Colour")).toBeInTheDocument();
        // Switching does not throw away the plain-text settings.
        expect(seen[seen.length - 1].fontFamily).toBe("serif");
        expect(seen[seen.length - 1].drawStyle).toBe("stroke");
    });
});

describe("annotations panel", () => {
    test("Apply adds, then edits the same annotation; Delete removes it", () => {
        const store = createMoorhenStore();
        render(
            <Provider store={store}>
                <MoorhenInstanceProvider menuSystem={new MoorhenMenuSystem()}>
                    <MoorhenAnnotations />
                </MoorhenInstanceProvider>
            </Provider>
        );
        const apply = () =>
            act(() => {
                fireEvent.click(screen.getByText("Apply"));
            });

        apply();
        let list = store.getState().annotations.annotationsList;
        expect(list).toHaveLength(1);
        const uid = list[0].uniqueId;

        const textBox = screen.getByDisplayValue("Annotation");
        act(() => {
            fireEvent.change(textBox, { target: { value: "Active site" } });
        });
        apply();
        list = store.getState().annotations.annotationsList;
        expect(list).toHaveLength(1);
        expect(list[0]).toMatchObject({ uniqueId: uid, text: "Active site" });

        act(() => {
            fireEvent.click(screen.getByText("Delete"));
        });
        // Gone; the editor is on a new one now, shown only as its draft.
        expect(store.getState().annotations.annotationsList.filter(a => !isTransient(a))).toEqual([]);
    });

    const renderEditor = (store = createMoorhenStore()) => {
        const view = render(
            <Provider store={store}>
                <MoorhenInstanceProvider menuSystem={new MoorhenMenuSystem()}>
                    <MoorhenAnnotations editId="new" />
                </MoorhenInstanceProvider>
            </Provider>
        );
        return { store, view };
    };

    test("a new annotation is shown at once as a draft, and goes when closed without Apply", () => {
        const { store, view } = renderEditor();
        let list = store.getState().annotations.annotationsList;
        expect(list).toHaveLength(1);
        expect(list[0].tags).toEqual({ source: "draft" });
        act(() => {
            fireEvent.change(screen.getByDisplayValue("Annotation"), { target: { value: "Pocket" } });
        });
        list = store.getState().annotations.annotationsList;
        expect(list).toHaveLength(1);
        expect(list[0]).toMatchObject({ text: "Pocket", tags: { source: "draft" } });
        view.unmount();
        expect(store.getState().annotations.annotationsList).toEqual([]);
    });

    test("Apply keeps the draft, as an annotation of the scene's", () => {
        const { store, view } = renderEditor();
        const uid = store.getState().annotations.annotationsList[0].uniqueId;
        act(() => {
            fireEvent.click(screen.getByText("Apply"));
        });
        view.unmount();
        const list = store.getState().annotations.annotationsList;
        expect(list).toHaveLength(1);
        expect(list[0].uniqueId).toBe(uid);
        expect(isTransient(list[0])).toBe(false);
    });

    test("the draft follows the centre of the view until it is put somewhere by hand", () => {
        const { store } = renderEditor();
        act(() => {
            store.dispatch(setOrigin([-1, -2, -3]));
        });
        expect(store.getState().annotations.annotationsList[0]).toMatchObject({ x: 1, y: 2, z: 3 });
        act(() => {
            fireEvent.change(screen.getByLabelText("x:"), { target: { value: "7" } });
        });
        act(() => {
            store.dispatch(setOrigin([-10, -10, -10]));
        });
        expect(store.getState().annotations.annotationsList[0].x).toBe(7);
    });

    test("following the view centre is a toggle: off, the draft stays; on again, it snaps back", () => {
        const { store } = renderEditor();
        const follow = () => screen.getByLabelText("Follow the view centre") as HTMLInputElement;
        expect(follow().checked).toBe(true);
        act(() => {
            fireEvent.click(follow());
        });
        act(() => {
            store.dispatch(setOrigin([-4, -5, -6]));
        });
        expect(store.getState().annotations.annotationsList[0]).toMatchObject({ x: 0, y: 0, z: 0 });
        act(() => {
            fireEvent.click(follow());
        });
        expect(store.getState().annotations.annotationsList[0]).toMatchObject({ x: 4, y: 5, z: 6 });
    });

    test("the panel does not list a draft", () => {
        const store = createMoorhenStore();
        store.dispatch(addAnnotation(newAnnotation({ text: "half made", tags: { source: "draft" } })));
        render(
            <Provider store={store}>
                <MoorhenInstanceProvider menuSystem={new MoorhenMenuSystem()}>
                    <MoorhenAnnotationsPanel />
                </MoorhenInstanceProvider>
            </Provider>
        );
        expect(screen.queryByTestId("annotation-chip")).toBeNull();
    });
});
