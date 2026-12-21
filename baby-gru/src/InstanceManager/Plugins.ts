import type { MoorhenMenuSystem } from "@/components/menu-system/MenuSystem";
import type { MainMenuType } from "@/components/menu-system/mainMenuConfig";
import type { MenuItemType } from "@/components/menu-system/subMenuConfig";
import type { ModalExtension, MoorhenUiExtensions, SidePanelExtension } from "./UiExtensions";

/** A publication to cite when a plugin is used. */
export type MoorhenPluginCitation = {
    /** The reference as it is to be read: authors, year, title, journal. */
    text: string;
    /** Its DOI, without "https://doi.org/". */
    doi?: string;
    /** A link, for a reference without a DOI. */
    url?: string;
};

/** What a plugin says of itself, shown in Help > Plugins. Only `id` and `name` are needed. */
export type MoorhenPluginInfo = {
    /** Unique among the instance's plugins: registering a plugin with the id of another replaces it. */
    id: string;
    name: string;
    version?: string;
    /** One or two sentences: what the plugin adds to Moorhen. */
    description?: string;
    authors?: string[];
    /** Where to read more about it. */
    homepage?: string;
    /** An image to show next to its name (a URL; square), such as the logo of the program it brings. */
    icon?: string;
    citations?: MoorhenPluginCitation[];
    /** Opens the plugin's own view (its modal, its side panel): offered as "Open" in Help > Plugins. */
    open?: () => void;
};

/**
 * One plugin, as {@link MoorhenPlugins.register} returns it: what it says of itself, and what it adds to Moorhen.
 *
 * What is added through it (modals, side panels, menu entries) is taken out by {@link remove}, with whatever was given
 * to {@link onRemove}: a plugin that adds everything this way needs no clean-up code of its own.
 */
export class MoorhenPlugin {
    private removers: (() => void)[] = [];
    private _removed = false;

    /** @internal Made by {@link MoorhenPlugins.register} */
    constructor(
        private _info: Readonly<MoorhenPluginInfo>,
        private readonly uiExtensions: MoorhenUiExtensions,
        private readonly menuSystem: () => MoorhenMenuSystem | null,
        private readonly changed: (plugin: MoorhenPlugin, removed: boolean) => void
    ) {}

    /** What the plugin says of itself: as registered, with what {@link update} changed since. */
    get info(): Readonly<MoorhenPluginInfo> {
        return this._info;
    }

    /**
     * Changes what the plugin says of itself, for what it knows only later (the version of a program it starts). The
     * id stays. Listeners of the plugins are told.
     */
    update(changes: Partial<Omit<MoorhenPluginInfo, "id">>): void {
        if (this._removed) return;
        this._info = { ...this._info, ...changes, id: this._info.id };
        this.changed(this, false);
    }

    /** Whether the plugin was removed: nothing can be added through it any more. */
    get removed(): boolean {
        return this._removed;
    }

    private keep(remover: () => void): () => void {
        if (this._removed) {
            remover();
            throw new Error(`Moorhen plugin ${this.info.id} was removed: nothing can be added through it`);
        }
        let done = false;
        const once = () => {
            if (done) return;
            done = true;
            this.removers = this.removers.filter(item => item !== once);
            remover();
        };
        this.removers.push(once);
        return once;
    }

    /** As `uiExtensions.addModal`, taken out with the plugin. @returns What takes it out before. */
    addModal(modal: ModalExtension): () => void {
        return this.keep(this.uiExtensions.addModal(modal));
    }

    /** As `uiExtensions.addSidePanel`, taken out with the plugin. @returns What takes it out before. */
    addSidePanel(panel: SidePanelExtension): () => void {
        return this.keep(this.uiExtensions.addSidePanel(panel));
    }

    /**
     * As `menuSystem.addToExistingSubmenu`, taken out with the plugin. Does nothing in an instance without menus.
     * @returns What takes them out before.
     */
    addMenuItems(items: MenuItemType[], subMenu: string, top = false): () => void {
        const menuSystem = this.menuSystem();
        if (!menuSystem) return this.keep(() => {});
        menuSystem.addToExistingSubmenu(items, subMenu, top);
        const ids = items.flatMap(item => ("id" in item && item.id ? [item.id] : []));
        return this.keep(() => ids.forEach(id => this.menuSystem()?.deleteItemById(id)));
    }

    /**
     * As `menuSystem.addMainMenu`, taken out with the plugin. Does nothing in an instance without menus.
     * @returns What takes it out before.
     */
    addMainMenu(item: MainMenuType, position?: number): () => void {
        const menuSystem = this.menuSystem();
        return this.keep(menuSystem ? menuSystem.addMainMenu(item, position) : () => {});
    }

    /** Called when the plugin is removed, after what it added is taken out: to end its workers, its listeners. */
    onRemove(cleanup: () => void): void {
        this.keep(cleanup);
    }

    /**
     * Takes out what the plugin added and runs what was given to {@link onRemove}, last first, then takes the plugin
     * out of the list. A clean-up that throws is logged, and the others still run. Does nothing the second time.
     */
    remove(): void {
        if (this._removed) return;
        this._removed = true;
        for (const remover of [...this.removers].reverse()) {
            try {
                remover();
            } catch (err) {
                console.error(`Moorhen plugin ${this.info.id}: a clean-up failed`, err);
            }
        }
        this.removers = [];
        this.changed(this, true);
    }
}

/**
 * The plugins of one Moorhen instance, reached through `instance.plugins`: what each one says of itself (shown in
 * Help > Plugins, with the references to cite) and what it added to Moorhen, which goes with it when it is removed.
 *
 * @example
 * const instance = await element.getMoorhenInstance();
 * const plugin = instance.plugins.register({
 *     id: "my-plugin",
 *     name: "My plugin",
 *     version: "1.0.0",
 *     authors: ["A. Author"],
 *     citations: [{ text: "Author A. (2026). My method. Journal 1, 1-10.", doi: "10.0000/example" }],
 *     open: () => instance.modals.showModal({ key: "my-plugin" }),
 * });
 * plugin.addModal({ id: "my-plugin", title: "My plugin", slotName: "my-plugin" });
 * plugin.addMenuItems([{ id: "open-my-plugin", label: "My plugin…", type: "showModal", modal: "my-plugin" }], "file");
 * plugin.onRemove(() => worker.terminate());
 * // Later: takes out the modal and the menu entry, and ends the worker
 * plugin.remove();
 */
export class MoorhenPlugins {
    private plugins: readonly MoorhenPlugin[] = [];
    private listeners: Set<() => void> = new Set();

    /** @internal Made by the instance */
    constructor(
        private readonly uiExtensions: MoorhenUiExtensions,
        private readonly menuSystem: () => MoorhenMenuSystem | null
    ) {}

    /**
     * Adds a plugin to the list, and returns it to add its modals, panels and menu entries through. A plugin with the
     * same id is removed first.
     * @throws If `id` or `name` is empty.
     */
    register(info: MoorhenPluginInfo): MoorhenPlugin {
        if (!info?.id || !info?.name) throw new Error("Moorhen plugins: a plugin needs an id and a name");
        this.get(info.id)?.remove();
        const plugin = new MoorhenPlugin({ ...info }, this.uiExtensions, this.menuSystem, (changed, removed) => {
            if (!this.plugins.includes(changed)) return;
            // A new array either way: those who show the list compare it to the one they have
            this.plugins = removed ? this.plugins.filter(item => item !== changed) : [...this.plugins];
            this.notifyListeners();
        });
        this.plugins = [...this.plugins, plugin];
        this.notifyListeners();
        return plugin;
    }

    /** The plugins, in the order they were registered. The same array is returned until something changes (a plugin added, removed or updated). */
    list(): readonly MoorhenPlugin[] {
        return this.plugins;
    }

    get(id: string): MoorhenPlugin | undefined {
        return this.plugins.find(plugin => plugin.info.id === id);
    }

    /** Removes the plugin with this id, as its own `remove()` does. @returns Whether there was one. */
    remove(id: string): boolean {
        const plugin = this.get(id);
        plugin?.remove();
        return Boolean(plugin);
    }

    /** Removes every plugin, last registered first. */
    removeAll(): void {
        for (const plugin of [...this.plugins].reverse()) plugin.remove();
    }

    /** Calls `listener` after every plugin added or removed. Returns the function that stops it. */
    subscribe = (listener: () => void): (() => void) => {
        this.listeners.add(listener);
        return () => {
            this.listeners.delete(listener);
        };
    };

    private notifyListeners() {
        this.listeners.forEach(listener => listener());
    }
}
