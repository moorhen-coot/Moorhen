/**
 * Preferences' "Molecular surfaces" choice (SurfaceKindPreference): one select of three - exact (analytic), smooth,
 * Coot's - over the two preferences there were before there were three (generalStates.useAnalyticSurface, which wins,
 * and useSmoothSurface).
 */
import "@testing-library/jest-dom";
import { act, cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { Provider } from "react-redux";
import { SurfaceKindPreference } from "../../src/components/menu-item/SurfaceKindPreference";
import { createMoorhenStore } from "../../src/store/MoorhenReduxStore";
import { setUseAnalyticSurface, setUseSmoothSurface } from "../../src/store/generalStatesSlice";

let store = createMoorhenStore();
const show = () =>
    render(
        <Provider store={store}>
            <SurfaceKindPreference />
        </Provider>
    );

const select = () => screen.getByLabelText("Molecular surfaces") as HTMLSelectElement;
const preferences = () => {
    const { useAnalyticSurface, useSmoothSurface } = store.getState().generalStates;
    return { useAnalyticSurface, useSmoothSurface };
};
const set = (analytic: boolean, smooth: boolean) =>
    act(() => {
        store.dispatch(setUseAnalyticSurface(analytic));
        store.dispatch(setUseSmoothSurface(smooth));
    });

describe("the molecular surfaces preference", () => {
    beforeEach(() => {
        store = createMoorhenStore();
    });
    afterEach(cleanup);

    test("offers the three surfaces", () => {
        show();
        expect(Array.from(select().options).map(option => option.value)).toEqual(["analytic", "smooth", "m2t"]);
    });

    test.each([
        [false, true, "smooth"],
        [false, false, "m2t"],
        [true, true, "analytic"],
        // The analytic surface wins: the smooth preference only says what is drawn if it cannot be made
        [true, false, "analytic"],
    ] as [boolean, boolean, string][])("with analytic %s and smooth %s shows %s", (analytic, smooth, shown) => {
        set(analytic, smooth);
        show();
        expect(select().value).toBe(shown);
    });

    test("choosing a surface sets the two preferences", async () => {
        const user = userEvent.setup();
        set(false, true);
        show();

        await user.selectOptions(select(), "m2t");
        expect(preferences()).toEqual({ useAnalyticSurface: false, useSmoothSurface: false });
        expect(select().value).toBe("m2t");

        await user.selectOptions(select(), "smooth");
        expect(preferences()).toEqual({ useAnalyticSurface: false, useSmoothSurface: true });

        await user.selectOptions(select(), "analytic");
        expect(preferences()).toEqual({ useAnalyticSurface: true, useSmoothSurface: true });
        expect(select().value).toBe("analytic");
    });

    test("choosing the analytic surface leaves the smooth preference as it was", async () => {
        const user = userEvent.setup();
        set(false, false);
        show();
        await user.selectOptions(select(), "analytic");
        expect(preferences()).toEqual({ useAnalyticSurface: true, useSmoothSurface: false });
        // and leaving it for Coot's is not undone by what the smooth preference was
        await user.selectOptions(select(), "smooth");
        await user.selectOptions(select(), "analytic");
        await user.selectOptions(select(), "m2t");
        expect(preferences()).toEqual({ useAnalyticSurface: false, useSmoothSurface: false });
    });
});
