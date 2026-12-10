import { createRoot } from "react-dom/client";
import React from "react";
import type { MoorhenInstance } from "@/InstanceManager";
import { MoorhenProvider } from "@/components/MoorhenProvider";
import { MoorhenContainer } from "@/components/container";
import { versionedStyleUrl } from "@/utils/versionedUrl";
import type { LocalStorageInstance } from "@/InstanceManager/Preferences/MoorhenPreferences";
import { registerMoorhenUIElements } from "./elements";

export class MoorhenWebComponent extends HTMLElement {
    private _moorhenInstanceRef: React.RefObject<MoorhenInstance | null>;
    private _moorhenInstance: MoorhenInstance | null = null;
    private _ready: boolean = false;
    private _rootElement: HTMLDivElement;
    private _reactRoot: ReturnType<typeof createRoot> | null = null;
    private _parentElementRef: React.RefObject<HTMLElement | null>;
    private _readyCheckInterval: ReturnType<typeof setInterval> | null = null;

    public onInit: (() => void) | null = null;

    constructor() {
        super();
        this._moorhenInstanceRef = React.createRef<null | MoorhenInstance>();
        this._parentElementRef = React.createRef<HTMLElement | null>();
        this._parentElementRef.current = this;

    }

    public getMoorhenInstance(): Promise<MoorhenInstance> {
        if (this._moorhenInstance) {
            return Promise.resolve(this._moorhenInstance);
        } else {
            return new Promise(resolve => {
                const checkReady = () => {
                    if (this._ready && this._moorhenInstance) {
                        resolve(this._moorhenInstance);
                    } else {
                        setTimeout(checkReady, 50);
                    }
                };
                checkReady();
            });
        }
    }

    get ready(): boolean {
        return this._ready;
    }
    //---------------------------------------
    // setter and getter for attributes with side effects to trigger re-render of the react tree when they change
    private _width: number | string | null = null;
    private _height: number | string | null = null;
    private _size: [number, number] | null = null;

    get width(): number | string | null {
        return this._width;
    }

    set width(value: number | string | null) {
        const oldValue = this._width;
        this._width = value;
        if (value) {
            this._size = [+value, this._height ? +this._height : +value];
        } else {
            this._size = this._height ? [+this._height, +this._height] : null;
        }
        this._triggerUpdate("width", String(value), String(oldValue));
    }

    get height(): number | string | null {
        return this._height;
    }

    set height(value: number | string | null) {
        const oldValue = this._height;
        this._height = value;
        if (value) {
            this._size = [this._width ? +this._width : 1, value ? +value : this._width ? +this._width : 1];
        } else {
            this._size = this._width ? [+this._width, +this._width] : null;
        }
        this._triggerUpdate("height", String(value), String(oldValue));
    }

    private _urlPrefix: string = "MoorhenAssets";
    get urlPrefix(): string {
        return this._urlPrefix;
    }

    set urlPrefix(value: string) {
        const oldValue = this._urlPrefix;
        this._urlPrefix = value;
        this._triggerUpdate("url-prefix", value, oldValue);
    }

    get size(): [number, number] | null {
        return this._size;
    }

    static get observedAttributes() {
        return ["width", "height", "url-prefix", "disable-file-uploads", "view-only", "monomer-library", "allow-scripting", "startup-scene"];
    }

    private _disableFileUploads: boolean = false;
    get disableFileUploads(): boolean {
        return this._disableFileUploads;
    }

    set disableFileUploads(value: boolean) {
        const oldValue = this._disableFileUploads;
        this._disableFileUploads = value;
        this._triggerUpdate("disable-file-uploads", String(value), String(oldValue));
    }

    private _viewOnly: boolean = false;
    get viewOnly(): boolean {
        return this._viewOnly;
    }

    set viewOnly(value: boolean) {
        const oldValue = this._viewOnly;
        this._viewOnly = value;
        this._triggerUpdate("view-only", String(value), String(oldValue));
    }

    // Start-up settings: read once when the element is connected, so set them before appending it
    private _monomerLibraryPath: string | undefined = undefined;
    private _allowScripting: boolean | undefined = undefined;
    private _startupScene: "General" | "Model Building" | undefined = undefined;
    private _backupStorage: LocalStorageInstance | undefined = undefined;

    /** Set by the first render, which reads the start-up settings. */
    private _rendered = false;

    // Accepted until the first render, which comes once the stylesheet has loaded: also just after the
    // element was appended, as frameworks set properties then.
    private _canSetStartupProperty(name: string): boolean {
        if (this._rendered) {
            console.warn(`moorhen-web-component: ${name} is only read at start-up, set it before appending the element`);
            return false;
        }
        return true;
    }

    get monomerLibraryPath(): string | undefined {
        return this._monomerLibraryPath;
    }

    set monomerLibraryPath(value: string | undefined) {
        if (this._canSetStartupProperty("monomerLibraryPath")) this._monomerLibraryPath = value;
    }

    get allowScripting(): boolean | undefined {
        return this._allowScripting;
    }

    set allowScripting(value: boolean | undefined) {
        if (this._canSetStartupProperty("allowScripting")) this._allowScripting = value;
    }

    /**
     * The built-in scene Moorhen opens on: "General" (default) or "Model Building". Read at
     * start-up; afterwards use `instance.userScene.setStartupScene()`.
     */
    get startupScene(): "General" | "Model Building" | undefined {
        return this._startupScene;
    }

    set startupScene(value: "General" | "Model Building" | undefined) {
        if (this._canSetStartupProperty("startupScene")) this._startupScene = value;
    }

    /** Where time capsule backups are kept, e.g. from `createCallbackBackupStorage`. Property only */
    get backupStorage(): LocalStorageInstance | undefined {
        return this._backupStorage;
    }

    set backupStorage(value: LocalStorageInstance | undefined) {
        if (this._canSetStartupProperty("backupStorage")) this._backupStorage = value;
    }

    public attributeChangedCallback(name: string, oldValue: string | null, newValue: string | null) {
        if (name === "width") this.width = newValue;
        if (name === "height") this.height = newValue;
        if (name === "url-prefix") this.urlPrefix = newValue ?? "MoorhenAssets";
        if (name === "disable-file-uploads") this.disableFileUploads = newValue === "true";
        if (name === "view-only") this.viewOnly = newValue === "true";
        if (name === "monomer-library") this.monomerLibraryPath = newValue ?? undefined;
        if (name === "allow-scripting") this.allowScripting = newValue === "true";
        // An HTML attribute can be any string: setStartupScene() rejects the others at start-up
        if (name === "startup-scene") this.startupScene = (newValue ?? undefined) as "General" | "Model Building" | undefined;
    }
    // --------------------------------
    private _triggerUpdate(name: string, newValue: string, oldValue: string) {
        // Before the first render, the first render takes the new value
        if (this._rendered) {
            this._renderReactTree();
        }
    }

    

    private _renderReactTree() {
        if (!this._reactRoot) return;
        this._rendered = true;
        this._reactRoot.render(
            <MoorhenProvider>
                <MoorhenContainer
                    moorhenInstanceRef={this._moorhenInstanceRef}
                    size={this.size ?? undefined}
                    urlPrefix={this.urlPrefix}
                    webComponentMode={true}
                    disableFileUploads={this.disableFileUploads}
                    viewOnly={this.viewOnly}
                    parentElementRef={this._parentElementRef}
                    monomerLibraryPath={this._monomerLibraryPath}
                    allowScripting={this._allowScripting}
                    backupStorageInstance={this._backupStorage}
                    startupScene={this._startupScene}
                />
            </MoorhenProvider>
        );
    }

    private _styleSheet: CSSStyleSheet | null = null;
    private _styleText: string | null = null;

    /**
     * Moorhen's stylesheet, once loaded, for the Moorhen UI elements (`<moorhen-button>`, …)
     * placed in this component's light DOM. A `CSSStyleSheet` where adoptedStyleSheets is
     * supported, the CSS text otherwise.
     * @internal
     */
    get moorhenStyleSheet(): CSSStyleSheet | string | null {
        return this._styleSheet ?? this._styleText;
    }

    private async loadStylesheets() {
        const shadow = this.shadowRoot!;
        const moorhenRes = await fetch(versionedStyleUrl(new URL(`${this.urlPrefix}/moorhen.css`, window.location.href).href));
        const moorhenCss = await moorhenRes.text();

        if ("adoptedStyleSheets" in shadow) {
            const moorhenSheet = new CSSStyleSheet();
            moorhenSheet.replaceSync(moorhenCss);
            shadow.adoptedStyleSheets = [moorhenSheet];
            this._styleSheet = moorhenSheet;
        } else {
            const moorhenStyle = document.createElement("style");
            moorhenStyle.textContent = moorhenCss;
            (shadow as ShadowRoot).appendChild(moorhenStyle);
            this._styleText = moorhenCss;
        }
    }

    public async connectedCallback() {
        // Already running: the element was moved, which fires disconnectedCallback then this one
        if (this._reactRoot) return;

        this._rootElement = document.createElement("div");
        const reactRoot = createRoot(this._rootElement);
        this._reactRoot = reactRoot;

        if (!this.style.display) this.style.display = "block";
        if (!this.style.width) this.style.width = "100%";
        if (!this.style.flex) this.style.flex = "1 1 auto";
        if (!this.style.minHeight) this.style.minHeight = "0";
        if (!this.style.minWidth) this.style.minWidth = "0";
        this._rootElement.style.width = "100%";
        this._rootElement.style.height = "100%";
        this._rootElement.style.minHeight = "0";
        this._rootElement.style.minWidth = "0";

        // A shadow root can be attached only once, so a re-connected element reuses it
        const shadow = this.shadowRoot ?? this.attachShadow({ mode: "open" });
        shadow.replaceChildren(this._rootElement);

        await this.loadStylesheets();
        // Removed while the stylesheet was loading
        if (this._reactRoot !== reactRoot) return;

        this._renderReactTree();
        const checkRefsReady = () => {
            if (this._moorhenInstanceRef?.current?.isReady()) {
                this._clearReadyCheck();
                this._moorhenInstance = this._moorhenInstanceRef.current;
                this.onInit?.();
                this._moorhenInstance.webComponent = this;
                this._ready = true;
                const event = new CustomEvent("moorhenReady", { detail: { id: this.id } });
                window.dispatchEvent(event);
            }
        };
        this._readyCheckInterval = setInterval(checkRefsReady, 50);
    }

    /**
     * Tear Moorhen down when the element leaves the page: unmounting the React tree closes the
     * Coot worker and releases the WebGL context. The session in it is lost; appending the
     * element again starts a fresh one.
     */
    public disconnectedCallback() {
        // Moving the element also disconnects it, with connectedCallback following straight after;
        // wait to see whether it is back before tearing down
        queueMicrotask(() => {
            if (!this.isConnected) this._teardown();
        });
    }

    private _clearReadyCheck() {
        if (this._readyCheckInterval !== null) {
            clearInterval(this._readyCheckInterval);
            this._readyCheckInterval = null;
        }
    }

    private _teardown() {
        if (!this._reactRoot) return;
        this._clearReadyCheck();
        this._reactRoot.unmount();
        this._reactRoot = null;
        this._rootElement.remove();
        this._moorhenInstanceRef.current = null;
        this._moorhenInstance = null;
        this._ready = false;
    }
}

/**
 * Registers the Moorhen web component for use in the DOM.
 *
 * This function must be called before using the web component, typically in the main entry point of your app (e.g. index.tsx).
 *
 * @example
 * // Call to register the web component
 * registerMoorhenWebComponent();
 *
 * // Then use the web component in your HTML
 * <moorhen-web-component width="800" height="600" />
 *
 * @example
 * // For TypeScript React apps, add this type declaration:
 * declare module "react" {
 *     namespace JSX {
 *         interface IntrinsicElements {
 *             "moorhen-web-component": MoorhenWebComponentAttributes;
 *         }
 *     }
 * }
 */
export const registerMoorhenWebComponent = () => {
    if (!customElements.get("moorhen-web-component")) {
        customElements.define("moorhen-web-component", MoorhenWebComponent);
    }
    registerMoorhenUIElements();
};

export interface MoorhenWebComponentAttributes extends React.HTMLAttributes<HTMLElement> {
    width?: number | string;
    height?: number | string;
    "url-prefix"?: string;
    "disable-file-uploads"?: boolean;
    "view-only"?: boolean;
    "monomer-library"?: string;
    "allow-scripting"?: boolean;
}
