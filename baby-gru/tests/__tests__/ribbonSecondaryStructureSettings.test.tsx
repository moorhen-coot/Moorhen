/**
 * The ribbon settings' secondary structure: Moorhen's own calculation first and by default, and the switch that
 * draws 3-10 and pi helices as helix, which is only that calculation's.
 */
import "@testing-library/jest-dom";
import { screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { RibbonSettingsPanel } from "../../src/components/card/MoleculeCard/MoleculeRepresentationSettingsCard";
import { MoleculeRepresentation } from "../../src/utils/Representation/MoorhenMoleculeRepresentation";
import { renderWithinInstance } from "./testUtils";

const SWITCH = "3-10 and π helices as helix";

const ribbons = () => {
    const representation = new MoleculeRepresentation("CRs", "/*/*/*/*", null);
    representation.visible = true;
    const redraw = jest.fn();
    representation.redraw = redraw;
    return { representation, redraw };
};

describe("the ribbon settings' secondary structure", () => {
    test("is Moorhen's by default, with Coot's, the header's and none offered", () => {
        const { representation, redraw } = ribbons();
        renderWithinInstance(<RibbonSettingsPanel representation={representation} />);
        const method = screen.getByLabelText("Secondary structure method") as HTMLSelectElement;
        expect(method.value).toBe("3");
        expect(Array.from(method.options).map(option => [option.value, option.textContent])).toEqual([
            ["3", "Calculate secondary structure"],
            ["2", "Calculate secondary structure (Coot)"],
            ["0", "Use header"],
            ["1", "None"],
        ]);
        expect(screen.getByLabelText(SWITCH)).toBeChecked();
        expect(screen.getByLabelText(SWITCH)).toBeEnabled();
        // Nothing is redrawn for being shown
        expect(redraw).not.toHaveBeenCalled();
    });

    test("draws 3-10 and pi helices as coil once switched off, and as helix again", async () => {
        const user = userEvent.setup();
        const { representation, redraw } = ribbons();
        renderWithinInstance(<RibbonSettingsPanel representation={representation} />);
        await user.click(screen.getByLabelText(SWITCH));
        expect(screen.getByLabelText(SWITCH)).not.toBeChecked();
        expect(representation.m2tParams.ribbonStyle310AndPiAsHelix).toBe(false);
        expect(representation.m2tParams.ssUsageScheme).toBe(3);
        expect(redraw).toHaveBeenCalledTimes(1);
        await user.click(screen.getByLabelText(SWITCH));
        expect(representation.m2tParams.ribbonStyle310AndPiAsHelix).toBe(true);
        expect(redraw).toHaveBeenCalledTimes(2);
    });

    test("an older session's parameters, which do not say, show it switched on", () => {
        const { representation } = ribbons();
        const { ribbonStyle310AndPiAsHelix: _unsaid, ...older } = representation.m2tParams;
        representation.m2tParams = older;
        renderWithinInstance(<RibbonSettingsPanel representation={representation} />);
        expect(screen.getByLabelText(SWITCH)).toBeChecked();
    });

    test("shows it switched off where the parameters say so", () => {
        const { representation } = ribbons();
        representation.m2tParams = { ...representation.m2tParams, ribbonStyle310AndPiAsHelix: false };
        renderWithinInstance(<RibbonSettingsPanel representation={representation} />);
        expect(screen.getByLabelText(SWITCH)).not.toBeChecked();
    });

    test("the switch is only for Moorhen's calculation", async () => {
        const user = userEvent.setup();
        const { representation } = ribbons();
        renderWithinInstance(<RibbonSettingsPanel representation={representation} />);
        const method = screen.getByLabelText("Secondary structure method") as HTMLSelectElement;
        for (const other of ["2", "0", "1"]) {
            await user.selectOptions(method, other);
            expect(representation.m2tParams.ssUsageScheme).toBe(Number(other));
            expect(screen.getByLabelText(SWITCH)).toBeDisabled();
            // What it was is kept for when Moorhen's is chosen again
            expect(representation.m2tParams.ribbonStyle310AndPiAsHelix).toBe(true);
        }
        await user.selectOptions(method, "3");
        expect(screen.getByLabelText(SWITCH)).toBeEnabled();
        expect(screen.getByLabelText(SWITCH)).toBeChecked();
    });
});
