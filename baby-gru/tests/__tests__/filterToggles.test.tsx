/*
 * "Hide Waters" is offered for a chain, the molecule or a neighbourhood, not for a residue range: gemmi cannot read a
 * range with a residue-name list ("//A/10-20(!HOH)"), so buildCidSelection does not leave a range's waters out.
 */
import { render, screen } from "@testing-library/react";
import { FilterToggles } from "@/components/card/MoleculeCard/addRepresentation/components/FilterToggles";
import "./testUtils";

const toggles = (ruleType: "chain" | "molecule" | "neighbourhood" | "residue-range", representationStyle: "CBs" | "CRs" = "CBs") =>
    render(
        <FilterToggles
            notHOH={true}
            setNotHOH={() => {}}
            notH={false}
            setNotH={() => {}}
            sideChainOnly={false}
            setSideChainOnly={() => {}}
            representationStyle={representationStyle}
            ruleType={ruleType}
        />
    );

describe("the representation filter toggles", () => {
    it("offers Hide Waters for a chain, the molecule and a neighbourhood", () => {
        for (const ruleType of ["chain", "molecule", "neighbourhood"] as const) {
            const { unmount } = toggles(ruleType);
            expect(screen.queryByText("Hide Waters")).not.toBeNull();
            expect(screen.queryByText("Hide Hydrogens")).not.toBeNull();
            unmount();
        }
    });

    it("does not offer it for a residue range, but still offers the others", () => {
        toggles("residue-range");
        expect(screen.queryByText("Hide Waters")).toBeNull();
        expect(screen.queryByText("Hide Hydrogens")).not.toBeNull();
        expect(screen.queryByText("Side Chain Only")).not.toBeNull();
    });
});
