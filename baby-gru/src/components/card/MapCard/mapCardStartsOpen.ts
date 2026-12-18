import { useStore } from "react-redux";
import { useState } from "react";
import type { RootState } from "../../../store/MoorhenReduxStore";
import { selectIsMapVisible } from "../../../store/mapRepresentationsSlice";
import type { MoorhenMap } from "../../../utils/MoorhenMap";

/**
 * Whether a map's card starts expanded: not the card of a map that was loaded hidden and has not been shown since
 * (a local resolution map, a map a host loads for later). Such a map is there to be used by something else, and
 * its controls are in the way until it is shown; its header keeps the eye and the other buttons. A map the user
 * hides keeps its card as it is.
 */
export const mapCardStartsOpen = (
    map: Pick<MoorhenMap, "showOnLoad" | "uniqueId">,
    state: Parameters<typeof selectIsMapVisible>[0]
): boolean => map.showOnLoad || selectIsMapVisible(state, map.uniqueId);

/** `mapCardStartsOpen` for a card, worked out once when the card is first drawn */
export const useMapCardStartsOpen = (map: Pick<MoorhenMap, "showOnLoad" | "uniqueId">): boolean => {
    const store = useStore<RootState>();
    const [startsOpen] = useState(() => mapCardStartsOpen(map, store.getState()));
    return startsOpen;
};
