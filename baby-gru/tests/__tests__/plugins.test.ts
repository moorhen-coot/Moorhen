import type { MoorhenMenuSystem } from "../../src/components/menu-system/MenuSystem";
import { MoorhenPlugins } from "../../src/InstanceManager/Plugins";
import { MoorhenUiExtensions } from "../../src/InstanceManager/UiExtensions";

/** What MoorhenMenuSystem does with submenu items and main menu entries, without its React menus */
const fakeMenuSystem = () => {
    const subMenus: Record<string, { id?: string }[]> = { file: [{ id: "load" }], help: [] };
    const mainMenu: unknown[] = [];
    const menuSystem = {
        addToExistingSubmenu: (items: { id?: string }[], subMenu: string, top = false) => {
            subMenus[subMenu] = top ? [...items, ...subMenus[subMenu]] : [...subMenus[subMenu], ...items];
        },
        deleteItemById: (id: string) => {
            for (const name of Object.keys(subMenus)) subMenus[name] = subMenus[name].filter(item => item.id !== id);
        },
        addMainMenu: (item: unknown) => {
            mainMenu.push(item);
            return () => mainMenu.splice(mainMenu.indexOf(item), 1);
        },
    } as unknown as MoorhenMenuSystem;
    return { menuSystem, subMenus, mainMenu };
};

const setUp = (withMenus = true) => {
    const extensions = new MoorhenUiExtensions();
    const menus = fakeMenuSystem();
    const plugins = new MoorhenPlugins(extensions, () => (withMenus ? menus.menuSystem : null));
    return { extensions, plugins, ...menus };
};

describe("MoorhenPlugins", () => {
    test("a plugin is listed with what it says of itself, and listeners are told", () => {
        const { plugins } = setUp();
        const listener = jest.fn();
        plugins.subscribe(listener);
        const before = plugins.list();

        const plugin = plugins.register({ id: "servalcat", name: "Servalcat refinement", version: "0.4.156", authors: ["K. Yamashita"] });
        expect(plugins.list()).toEqual([plugin]);
        expect(plugins.list()).not.toBe(before);
        expect(plugins.list()).toBe(plugins.list());
        expect(plugins.get("servalcat")?.info).toMatchObject({ name: "Servalcat refinement", version: "0.4.156", authors: ["K. Yamashita"] });
        expect(listener).toHaveBeenCalledTimes(1);
    });

    test("update() changes what a plugin says of itself, but not its id, and gives a new list", () => {
        const { plugins } = setUp();
        const plugin = plugins.register({ id: "servalcat", name: "Servalcat refinement" });
        const listener = jest.fn();
        plugins.subscribe(listener);
        const before = plugins.list();
        plugin.update({ version: "0.4.156", id: "other" } as never);
        expect(plugin.info).toMatchObject({ id: "servalcat", name: "Servalcat refinement", version: "0.4.156" });
        expect(plugins.list()).not.toBe(before);
        expect(plugins.list()).toEqual([plugin]);
        expect(listener).toHaveBeenCalledTimes(1);
        plugin.remove();
        plugin.update({ version: "late" });
        expect(plugin.info.version).toBe("0.4.156");
    });

    test("remove() takes out what the plugin added, runs its clean-ups last first, and unlists it", () => {
        const { plugins, extensions, subMenus, mainMenu } = setUp();
        const plugin = plugins.register({ id: "p", name: "P" });
        const order: string[] = [];
        plugin.onRemove(() => order.push("first"));
        plugin.addModal({ id: "p-modal", title: "P", slotName: "p-slot" });
        plugin.addSidePanel({ id: "p-panel", label: "P", icon: "menuMaps", slotName: "p-panel-slot" });
        plugin.addMenuItems([{ id: "open-p", label: "P…", type: "showModal", modal: "p-modal" } as never], "file", true);
        plugin.addMainMenu({ type: "modal", label: "P", icon: "MatSymAdd", modal: "p-modal" } as never);
        plugin.onRemove(() => order.push("last"));
        expect(subMenus.file.map(item => item.id)).toEqual(["open-p", "load"]);
        expect(mainMenu).toHaveLength(1);

        plugin.remove();
        expect(extensions.getModal("p-modal")).toBeUndefined();
        expect(extensions.getSidePanel("p-panel")).toBeUndefined();
        expect(subMenus.file.map(item => item.id)).toEqual(["load"]);
        expect(mainMenu).toHaveLength(0);
        expect(order).toEqual(["last", "first"]);
        expect(plugin.removed).toBe(true);
        expect(plugins.list()).toEqual([]);

        // Once only
        plugin.remove();
        expect(order).toEqual(["last", "first"]);
    });

    test("a remover takes out its own item before, and not again with the plugin", () => {
        const { plugins, extensions } = setUp();
        const plugin = plugins.register({ id: "p", name: "P" });
        const removeModal = plugin.addModal({ id: "p-modal", title: "P", slotName: "p-slot" });
        removeModal();
        expect(extensions.getModal("p-modal")).toBeUndefined();
        // Another one with that id since, not the plugin's: stays
        extensions.addModal({ id: "p-modal", title: "Host's", slotName: "host-slot" });
        plugin.remove();
        expect(extensions.getModal("p-modal")).toMatchObject({ title: "Host's" });
    });

    test("a clean-up that throws is logged and the others still run", () => {
        const { plugins } = setUp();
        const error = jest.spyOn(console, "error").mockImplementation(() => {});
        const plugin = plugins.register({ id: "p", name: "P" });
        const ran = jest.fn();
        plugin.onRemove(ran);
        plugin.onRemove(() => {
            throw new Error("broken");
        });
        plugin.remove();
        expect(ran).toHaveBeenCalled();
        expect(error).toHaveBeenCalledWith("Moorhen plugin p: a clean-up failed", expect.any(Error));
        expect(plugins.list()).toEqual([]);
        error.mockRestore();
    });

    test("registering a plugin with the id of another removes the other first", () => {
        const { plugins, extensions } = setUp();
        const first = plugins.register({ id: "p", name: "First" });
        first.addModal({ id: "first-modal", title: "First", slotName: "a" });
        const second = plugins.register({ id: "p", name: "Second" });
        expect(first.removed).toBe(true);
        expect(extensions.getModal("first-modal")).toBeUndefined();
        expect(plugins.list()).toEqual([second]);
    });

    test("nothing can be added through a removed plugin, and what was tried is taken out", () => {
        const { plugins, extensions } = setUp();
        const plugin = plugins.register({ id: "p", name: "P" });
        plugin.remove();
        expect(() => plugin.addModal({ id: "late", title: "Late", slotName: "late" })).toThrow("Moorhen plugin p was removed");
        expect(extensions.getModal("late")).toBeUndefined();
    });

    test("menu entries are skipped in an instance without menus", () => {
        const { plugins } = setUp(false);
        const plugin = plugins.register({ id: "p", name: "P" });
        expect(() => plugin.addMenuItems([{ id: "x", label: "X", type: "item", onClick: () => {} } as never], "file")).not.toThrow();
        expect(() => plugin.addMainMenu({ type: "modal", label: "P", icon: "MatSymAdd", modal: "m" } as never)).not.toThrow();
        plugin.remove();
    });

    test("remove(id) and removeAll(), last registered first; a plugin needs an id and a name", () => {
        const { plugins } = setUp();
        const order: string[] = [];
        for (const id of ["a", "b", "c"]) plugins.register({ id, name: id }).onRemove(() => order.push(id));
        expect(plugins.remove("b")).toBe(true);
        expect(plugins.remove("b")).toBe(false);
        plugins.removeAll();
        expect(order).toEqual(["b", "c", "a"]);
        expect(plugins.list()).toEqual([]);
        expect(() => plugins.register({ id: "", name: "No id" })).toThrow("a plugin needs an id and a name");
    });
});
