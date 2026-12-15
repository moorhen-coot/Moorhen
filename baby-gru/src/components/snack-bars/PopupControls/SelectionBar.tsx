import { useDispatch, useSelector } from "react-redux";
import { MoorhenButton } from "@/components/inputs";
import { MoorhenStack } from "@/components/interface-base";
import { clearResidueSelection } from "@/store";
import type { RootState } from "@/store";
import { selectionCid } from "@/utils/residueSelectionCids";

/** How much of a long label (an inverted selection's lists every piece) the bar shows. */
const LABEL_LENGTH = 32;

/**
 * The residue selection, at the top of the screen while there is one and no other control is
 * shown there (PopupControls): what it is, and a button to clear it - the selection wheel's Clear
 * without first finding a selected residue to right-click (the user, 2026-12-15: "We might still
 * need a top of screen popup for clear selection"). Everything else done to a selection is on its
 * wheel (radial-menu/actions/selectionActions.tsx).
 */
export const SelectionBar = () => {
    const dispatch = useDispatch();
    const selection = useSelector((state: RootState) => state.generalStates.residueSelection);
    if (!selection.molecule) return null;
    const label = selection.label ?? selectionCid(selection);
    return (
        <MoorhenStack direction="row" align="center" gap="0.5rem">
            <span title={label}>Selection {label.length > LABEL_LENGTH ? `${label.slice(0, LABEL_LENGTH - 1)}…` : label}</span>
            <MoorhenButton
                type="icon-only"
                icon="MatSymClose"
                tooltip="Clear the selection"
                onClick={() => {
                    // Its drawing goes with it (StoreSync)
                    dispatch(clearResidueSelection());
                }}
            />
        </MoorhenStack>
    );
};
