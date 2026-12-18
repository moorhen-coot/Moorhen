/**
 * @jest-environment jsdom
 *
 * A popover goes when its link (the button that opens it) does. It is drawn away from its link, in a portal at the
 * app's root, so what hides the link does not hide it. A side or bottom panel left for another is kept mounted and
 * hidden (React's <Activity>), and React hides the portals of a hidden Activity from 19.3 only: under a host with
 * React 19.2 (the York deployment) a popover opened from a panel stayed on screen when the panel was closed, with
 * nothing under it. The popover now closes itself when its link is no longer drawn, and stays closed.
 */
import { act, fireEvent, render } from "@testing-library/react";
import { Provider } from "react-redux";
import React, { StrictMode, useState } from "react";
import { MoorhenPopoverButton } from "../../src/components/interface-base/Popovers/PopoverButton";
import { createMoorhenStore } from "../../src/store/MoorhenReduxStore";
import { isElementDrawn } from "../../src/utils/shadowDom";

// The popover's portal goes in the app's container: the page here
jest.mock("../../src/InstanceManager/useMoorhenInstance", () => ({
    useMoorhenInstance: () => ({ getContainerRef: () => ({ current: document.body }) }),
}));

beforeAll(() => {
    (globalThis as { ResizeObserver?: unknown }).ResizeObserver ??= class {
        observe() {}
        unobserve() {}
        disconnect() {}
    };
});

const Activity = (React as unknown as { Activity: React.FC<{ mode: "visible" | "hidden"; children: React.ReactNode }> }).Activity;

const popoverText = "What the popover holds";
const isOpen = () => document.body.textContent?.includes(popoverText) ?? false;
const clickLink = (container: HTMLElement) => fireEvent.click(container.querySelector("button") as HTMLElement);
const inApp = (children: React.ReactNode) => <Provider store={createMoorhenStore()}>{children}</Provider>;
const button = (
    <MoorhenPopoverButton closeButton tooltip="Edit">
        <span>{popoverText}</span>
    </MoorhenPopoverButton>
);

describe("a popover goes when its link does", () => {
    test("it opens from its button and stays while the pointer moves", () => {
        const { container } = render(inApp(button));
        expect(isOpen()).toBe(false);
        clickLink(container);
        expect(isOpen()).toBe(true);
        act(() => void fireEvent.pointerMove(window));
        expect(isOpen()).toBe(true);
    });

    test("a link hidden by what is above it (display: none): closed, and not back when the link is", () => {
        // What a host without <Activity> gets for a hidden panel (ActivityCompat): a box that is not displayed
        const Panel = ({ shown }: { shown: boolean }) => <div style={{ display: shown ? "contents" : "none" }}>{button}</div>;
        const { container, rerender } = render(inApp(<Panel shown />));
        clickLink(container);
        expect(isOpen()).toBe(true);
        rerender(inApp(<Panel shown={false} />));
        act(() => void fireEvent.pointerMove(window));
        expect(isOpen()).toBe(false);
        rerender(inApp(<Panel shown />));
        act(() => void fireEvent.pointerMove(window));
        expect(isOpen()).toBe(false);
    });

    test("a link in a panel React hides (<Activity>): closed, and not back when the panel is", () => {
        const Panel = ({ shown }: { shown: boolean }) => (
            <Activity mode={shown ? "visible" : "hidden"}>
                <div>{button}</div>
            </Activity>
        );
        const { container, rerender } = render(inApp(<Panel shown />));
        clickLink(container);
        expect(isOpen()).toBe(true);
        rerender(inApp(<Panel shown={false} />));
        expect(isOpen()).toBe(false);
        rerender(inApp(<Panel shown />));
        expect(isOpen()).toBe(false);
    });

    test("a link removed while its owner holds the popover open: the owner is told, so a new link starts closed", () => {
        const told: boolean[] = [];
        const Owner = ({ withButton }: { withButton: boolean }) => {
            const [shown, setShown] = useState(true);
            const set = (value: boolean) => {
                told.push(value);
                setShown(value);
            };
            return withButton ? (
                <MoorhenPopoverButton closeButton isShown={shown} setIsShown={set}>
                    <span>{popoverText}</span>
                </MoorhenPopoverButton>
            ) : null;
        };
        const { rerender } = render(inApp(<Owner withButton />));
        expect(isOpen()).toBe(true);
        rerender(inApp(<Owner withButton={false} />));
        expect(isOpen()).toBe(false);
        expect(told).toEqual([false]);
        rerender(inApp(<Owner withButton />));
        expect(isOpen()).toBe(false);
    });

    test("StrictMode's extra clean-up (development) closes nothing: the link is still drawn", () => {
        const Owner = () => {
            const [shown, setShown] = useState(true);
            return (
                <MoorhenPopoverButton closeButton isShown={shown} setIsShown={setShown}>
                    <span>{popoverText}</span>
                </MoorhenPopoverButton>
            );
        };
        render(<StrictMode>{inApp(<Owner />)}</StrictMode>);
        expect(isOpen()).toBe(true);
    });
});

describe("isElementDrawn", () => {
    const add = (parent: Node, style = "") => {
        const element = document.createElement("div");
        element.setAttribute("style", style);
        parent.appendChild(element);
        return element;
    };

    test("not in the document: not drawn", () => {
        expect(isElementDrawn(document.createElement("div"))).toBe(false);
        expect(isElementDrawn(null)).toBe(false);
    });

    test("under a display: none, its own or an ancestor's: not drawn", () => {
        const hidden = add(document.body, "display: none");
        expect(isElementDrawn(hidden)).toBe(false);
        expect(isElementDrawn(add(add(hidden)))).toBe(false);
        hidden.remove();
    });

    test("no box of its own (display: contents), nothing hidden above: drawn", () => {
        const outer = add(document.body);
        expect(isElementDrawn(add(outer, "display: contents"))).toBe(true);
        outer.remove();
    });

    test("in a shadow root whose host is hidden: not drawn; shown: drawn", () => {
        const host = add(document.body, "display: none");
        const inside = add(add(host.attachShadow({ mode: "open" })));
        expect(isElementDrawn(inside)).toBe(false);
        host.setAttribute("style", "");
        expect(isElementDrawn(inside)).toBe(true);
        host.remove();
    });
});
