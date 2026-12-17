import { batch, useDispatch, useSelector } from "react-redux";
import { setUseAnalyticSurface, setUseSmoothSurface } from "../../store/generalStatesSlice";
import { moorhen } from "../../types/moorhen";
import { MoorhenSelect } from "../inputs";

/**
 * Which surface is drawn for the molecular, van der Waals and accessible surface styles: one choice of three, kept as
 * the two preferences it was before there were three (useAnalyticSurface, which wins, and useSmoothSurface), so that
 * the pair cannot be shown in a state where one of them does nothing.
 */
export const SurfaceKindPreference = () => {
    const dispatch = useDispatch();
    const analytic = useSelector((state: moorhen.State) => state.generalStates.useAnalyticSurface);
    const smooth = useSelector((state: moorhen.State) => state.generalStates.useSmoothSurface);
    const kind = analytic ? "analytic" : smooth ? "smooth" : "m2t";

    const choose = (value: string | number) => {
        batch(() => {
            dispatch(setUseAnalyticSurface(value === "analytic"));
            // Left as it was under the analytic surface: what is drawn if that cannot be made.
            if (value !== "analytic") dispatch(setUseSmoothSurface(value === "smooth"));
        });
    };

    return (
        <MoorhenSelect label="Molecular surfaces" value={kind} setValue={choose}>
            <option value="analytic">Exact (analytic)</option>
            <option value="smooth">Smooth</option>
            <option value="m2t">Coot (MoleculesToTriangles)</option>
        </MoorhenSelect>
    );
};
