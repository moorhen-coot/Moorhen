import { useSelector } from "react-redux";
import { useRef } from "react";
import { RootState } from "@/store";
import { PopupControlList } from "./PopupControlList";
import { SelectionBar } from "./SelectionBar";
import "./popup-controls.css";

export const PopupControls = () => {
    const shownControl = useSelector((state: RootState) => state.globalUI.shownControl);
    // The selection's bar, when no other control is shown: those take the place (a drag of the
    // selection's atoms, say, has its own accept and reject)
    const hasSelection = useSelector((state: RootState) => Boolean(state.generalStates.residueSelection.molecule));
    const popupRef = useRef<HTMLDivElement>(null);
    const controlBar = shownControl ? PopupControlList.find(control => control.name === shownControl.name) : null;

    return (
        <div className="moorhen__popup-control-container">
            {controlBar && (
                <div className="moorhen__popup-control moorhen_stack_card" ref={popupRef}>
                    {controlBar.component}
                </div>
            )}
            {!controlBar && hasSelection && (
                <div className="moorhen__popup-control moorhen_stack_card">
                    <SelectionBar />
                </div>
            )}{" "}
        </div>
    );
};
