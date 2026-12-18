/*
 * Helpers for code that must also work inside the Moorhen web component, where the app is rendered in a shadow
 * root. There, document-level lookups do not see Moorhen's elements: document.getElementById returns null, and
 * document.activeElement / event.target at document level are retargeted to the <moorhen-web-component> host.
 * Prefer React refs for elements a component renders itself.
 */

/** The element that really has focus, looking through open shadow roots (document.activeElement stops at the host) */
export const getDeepActiveElement = (): Element | null => {
    let active = document.activeElement;
    while (active?.shadowRoot?.activeElement) {
        active = active.shadowRoot.activeElement;
    }
    return active;
};

/** The element an event really started on, through shadow roots (event.target is retargeted at document level) */
export const getEventOrigin = (event: Event): EventTarget | null => {
    const path = typeof event.composedPath === "function" ? event.composedPath() : [];
    return path.length > 0 ? path[0] : event.target;
};

/**
 * Whether an element is drawn: in the document, and not under a `display: none` (its own or an ancestor's, through
 * slots and shadow roots). An element with no box of its own (`display: contents`) counts as drawn; so does one
 * scrolled out of sight or covered. Used by what is drawn away from its owner (a popover, in a portal at the app's
 * root) to know when the owner is no longer shown.
 */
export const isElementDrawn = (element: Element | null | undefined): boolean => {
    if (!element?.isConnected) return false;
    // A box: nothing above it is `display: none`
    if (element.getClientRects().length > 0) return true;
    for (
        let node: Element | null = element;
        node;
        node = node.assignedSlot ?? node.parentElement ?? (node.getRootNode() as ShadowRoot).host ?? null
    ) {
        if (getComputedStyle(node).display === "none") return false;
    }
    return true;
};
