import { useDispatch, useSelector, } from "react-redux";
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { ActivityCompat } from "@/components/interface-base/Compatibility";
import { RootState, setBottomPanelHeight, setShownBottomPanel } from "@/store";
import { BottomPanelIDs, BottomPanelsList } from "./BottomPanelsList";
import { PanelErrorBoundary } from "../../interface-base";
import { SequenceViewerTab } from "./SequenceViewerPanel/SequenceViewerTab";
import { ValidationTab } from "./SequenceViewerPanel/ValidationTab";
import "./bottom-panel.css";

export const BottomPanelContainer = () => {
    const sidePanelWidth = useSelector((state: RootState) => state.globalUI.sidePanelWidth);
    const sidePanelIsOpen = useSelector((state: RootState) => state.globalUI.shownSidePanel);
    const [containerHeight, setContainerHeight] = useState<number | null>(null);
    const viewOnly = useSelector((state: RootState) => state.generalStates.viewOnly);
    const contentRef = useRef<HTMLDivElement | null>(null);
    const width = `calc(100% - ${sidePanelIsOpen ? sidePanelWidth : 0}px)`;
    const shownPanel = useSelector((state: RootState) => state.bottomPanels.shownBottomPanel);

    const dispatch = useDispatch();

    // Validation is hidden in view-only mode: don't mount it, and close it if it was open when view-only was turned on.
    const activePanels: BottomPanelIDs[] = viewOnly ? ["sequences-viewer"] : ["sequences-viewer", "validation"];
    useEffect(() => {
        if (viewOnly && shownPanel === "validation") {
            dispatch(setShownBottomPanel(null));
        }
    }, [viewOnly, shownPanel, dispatch]);

    useLayoutEffect(() => {
        if (!contentRef.current) {
            return;
        }
        setContainerHeight(contentRef.current.scrollHeight);
    }, []);


    useEffect(() => {
        if (!contentRef.current) {
            return;
        }

        const resizeObserver = new ResizeObserver(() => {
            if (!contentRef.current) {
                return;
            }
            setContainerHeight(contentRef.current.scrollHeight );
            setTimeout(() => {
                dispatch(setBottomPanelHeight(contentRef.current?.scrollHeight ?? 0));
            }, 250);
        }
        );

        resizeObserver.observe(contentRef.current);

        return () => {
            resizeObserver.disconnect();
        };
    }, []);


    const panels: React.JSX.Element[] = activePanels.map(id => {
        return (
            <ActivityCompat mode={shownPanel === id ? "visible" : "hidden"} key={`${id}-activity-panel`}>
                <PanelErrorBoundary key={`${id}-error-boundary`} panelName={id ?? undefined}>
                    {BottomPanelsList[id]}
                </PanelErrorBoundary>
            </ActivityCompat>
        );
    });

    return (
        <div
            className="moorhen__bottom-panel-container"
            style={{ width: width, height: containerHeight !== null ? `${containerHeight}px` : undefined }}
        >
            <div ref={contentRef} style={{ padding: "0", margin: "0" }}>
                <div className="moorhen__bottom-panel-tabs-container">
                    <SequenceViewerTab/>
                    {!viewOnly && <ValidationTab/>}
                </div>
                {panels}
            </div>
        </div>
    );
};
