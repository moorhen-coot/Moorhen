import "@testing-library/jest-dom";
import { act, fireEvent, screen } from "@testing-library/react";
import type { MoorhenInstance } from "../../../src/InstanceManager/MoorhenInstance";
import { useMoorhenInstance } from "../../../src/InstanceManager/useMoorhenInstance";
import { Plugins } from "../../../src/components/menu-item/Plugins";
import { renderWithinInstance } from "../testUtils";

let instance: MoorhenInstance;

const Grab = () => {
    instance = useMoorhenInstance();
    return null;
};

describe("Help > Plugins", () => {
    test("is in the Help menu", () => {
        renderWithinInstance(<Grab />);
        expect(instance.menuSystem.getItems("help").some(item => "id" in item && item.id === "plugins")).toBe(true);
    });

    test("says when there is no plugin", () => {
        renderWithinInstance(<Plugins />);
        expect(screen.getByText("No plugins are installed in this Moorhen.")).toBeInTheDocument();
    });

    test("lists a plugin with its authors and references, opens it, and removes it with its menu entries", () => {
        renderWithinInstance(
            <>
                <Grab />
                <Plugins />
            </>
        );
        const open = jest.fn();
        act(() => {
            const plugin = instance.plugins.register({
                id: "servalcat",
                name: "Servalcat refinement",
                version: "0.4.156",
                description: "Refinement against X-ray data and cryo-EM maps.",
                authors: ["Keitaro Yamashita", "Garib N. Murshudov"],
                homepage: "https://github.com/keitaroyam/servalcat",
                icon: "data:image/png;base64,AAAA",
                citations: [{ text: "Yamashita K. et al. (2021). Acta Cryst. D77, 1282-1291.", doi: "10.1107/S2059798321009475" }],
                open,
            });
            plugin.addMenuItems([{ id: "servalcat-open", label: "Servalcat refinement…", type: "item", onClick: open }], "calculate", true);
        });
        expect(screen.getByText("Servalcat refinement")).toBeInTheDocument();
        expect(screen.getByText(/0\.4\.156/)).toBeInTheDocument();
        expect(screen.getByText("By Keitaro Yamashita, Garib N. Murshudov")).toBeInTheDocument();
        expect(document.querySelector('[data-plugin-id="servalcat"] img')).toHaveAttribute("src", "data:image/png;base64,AAAA");
        expect(screen.getByText("doi:10.1107/S2059798321009475")).toHaveAttribute("href", "https://doi.org/10.1107/S2059798321009475");
        expect(instance.menuSystem.getItems("calculate")[0]).toMatchObject({ id: "servalcat-open" });

        fireEvent.click(screen.getByText("Open"));
        expect(open).toHaveBeenCalledTimes(1);

        fireEvent.click(screen.getByText("Remove"));
        expect(screen.queryByText("Servalcat refinement")).not.toBeInTheDocument();
        expect(screen.getByText("No plugins are installed in this Moorhen.")).toBeInTheDocument();
        expect(instance.menuSystem.getItems("calculate").some(item => "id" in item && item.id === "servalcat-open")).toBe(false);
        expect(instance.plugins.list()).toEqual([]);
    });
});
