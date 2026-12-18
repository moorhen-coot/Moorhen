import { createPortal } from "react-dom";
import { useSelector } from "react-redux";
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { MoorhenButton } from "@/components/inputs/MoorhenButton/MoorhenButton";
import { MoorhenClickAwayListener } from "@/components/interface-base/utils/ClickAwayListener";
import { isElementDrawn } from "@/utils/shadowDom";
import { useMoorhenInstance } from "../../../InstanceManager/useMoorhenInstance";
import { RootState } from "../../../store/MoorhenReduxStore";
import "./popover.css";

type PlacementType = "left" | "right" | "top" | "bottom" | "center" | "bottom-left";
type MoorhenPopoverType = {
    popoverContent?: React.JSX.Element | React.ReactNode;
    children?: React.JSX.Element | React.ReactNode;
    disabled?: boolean;
    popoverPlacement?: PlacementType;
    link: React.JSX.Element;
    linkRef: React.RefObject<HTMLDivElement | HTMLButtonElement>;
    isShown: boolean;
    type?: "default" | "tooltip" | "autocomplete" | "custom";
    setIsShown: (arg0: boolean) => void;
    overridePopoverSize?: { width: number; height: number };
    allowAutoFlip?: boolean;
    closeButton?: boolean;
    style?: React.CSSProperties;
    dynamicPosition?: boolean;
    hideOverflow?: boolean;
    className?: string;
};
// Measure every popover type as position: fixed so its size matches the final layout (not the container width)
const hiddenPopoverStyle: React.CSSProperties = { visibility: "hidden", position: "fixed", top: 0, left: 0 };

export const MoorhenPopover = (props: MoorhenPopoverType) => {
    const {
        popoverContent = null,
        isShown,
        type = "default",
        overridePopoverSize = null,
        allowAutoFlip = true,
        closeButton,
    } = props;

    const popoverRef = useRef<HTMLDivElement>(null);
    const [popoverStyle, setPopoverStyle] = useState<React.CSSProperties>(hiddenPopoverStyle);
    const isDark = useSelector((state: RootState) => state.sceneSettings.isDark);
    const [popoverPlacement, setPopoverPlacement] = useState<PlacementType>(props.popoverPlacement ?? "top");
    // Keep the placement in sync with the prop (the state only diverges when auto-flip kicks in)
    const [prevPlacementProp, setPrevPlacementProp] = useState(props.popoverPlacement);
    if (props.popoverPlacement !== prevPlacementProp) {
        setPrevPlacementProp(props.popoverPlacement);
        setPopoverPlacement(props.popoverPlacement ?? "top");
    }
    const linkPositionRef = useRef<{ left: number; top: number } | null>(null);
    const popoverSizeRef = useRef<{ width: number; height: number } | null>(null);

    const containerRef = useMoorhenInstance().getContainerRef();
    const positionRef = useRef<{ left: number; top: number } | null>(null);

    const getOverflowScore = (left: number, top: number, width: number, height: number): number => {
        const overflowLeft = Math.max(0, -left);
        const overflowTop = Math.max(0, -top);
        const overflowRight = Math.max(0, left + width - window.innerWidth);
        const overflowBottom = Math.max(0, top + height - window.innerHeight);
        return overflowLeft + overflowTop + overflowRight + overflowBottom;
    };

    const calculatePosition = (overridePosition: PlacementType = null) => {
        if (!isShown || !props.linkRef.current || !popoverRef.current) {
            return;
        }

        

        const buttonRect = props.linkRef.current.getBoundingClientRect();
        const popoverRect = !overridePopoverSize ? popoverRef.current.getBoundingClientRect() : overridePopoverSize;

        if (popoverPlacement === "center") {
            const left = "calc(50vw - " + popoverRect.width / 2 + "px)";
            const top = "calc(50vh - " + popoverRect.height / 2 + "px)";
            setPopoverStyle({ position: "fixed", visibility: "visible", left, top });
            return;
        }

        if (linkPositionRef.current && popoverSizeRef.current) {
            if (
                Math.abs(buttonRect.left - linkPositionRef.current.left) <= 2 &&
                Math.abs(buttonRect.top - linkPositionRef.current.top) <= 2 &&
                Math.abs(popoverRect.width - popoverSizeRef.current.width) <= 2 &&
                Math.abs(popoverRect.height - popoverSizeRef.current.height) <= 2
            ) {
                return;
            }
        }
        linkPositionRef.current = { left: buttonRect.left, top: buttonRect.top };
        popoverSizeRef.current = { width: popoverRect.width, height: popoverRect.height };
        const extraSpace = type === "default" ? 10 : 0;

        const placement = overridePosition ? overridePosition : popoverPlacement;

        function calculateLeft(placement) {
            let left: number;
            if (type === "autocomplete" || placement === "bottom-left") {
                left = buttonRect.left;
            } else if (placement === "left") {
                left = buttonRect.left - popoverRect.width - extraSpace;
            } else if (placement === "right") {
                left = buttonRect.right + extraSpace;
            } else {
                left = buttonRect.right - buttonRect.width / 2 - popoverRect.width / 2;
            }
            return left;
        }

        function calculateTop(placement) {
            let top: number;
            if (placement === "bottom" || placement === "bottom-left") {
                top = buttonRect.bottom + extraSpace;
            } else if (placement === "top") {
                top = buttonRect.top - popoverRect.height - extraSpace;
            } else {
                top = buttonRect.top + buttonRect.height / 2 - popoverRect.height / 2;
            }
            return top;
        }

        const left = calculateLeft(placement);

        const top = calculateTop(placement);

        const currentOverflowScore = getOverflowScore(left, top, popoverRect.width, popoverRect.height);

        // Flip the popover only when the alternative side has less viewport overflow.
        if (overridePosition === null && allowAutoFlip) {
            let newPlacement: PlacementType | null = null;

            if (placement === "top" && top < 0) {
                newPlacement = "bottom";
            } else if (placement === "bottom" && top + popoverRect.height > window.innerHeight) {
                newPlacement = "top";
            } else if (placement === "right" && left + popoverRect.width > window.innerWidth) {
                newPlacement = "left";
            } else if (placement === "left" && left < 0) {
                newPlacement = "right";
            }

            if (newPlacement !== null) {
                const candidateLeft = calculateLeft(newPlacement);
                const candidateTop = calculateTop(newPlacement);

                const candidateOverflowScore = getOverflowScore(candidateLeft, candidateTop, popoverRect.width, popoverRect.height);

                if (candidateOverflowScore < currentOverflowScore && newPlacement !== popoverPlacement) {
                    setPopoverPlacement(newPlacement);
                    return;
                }
            }
        }

        const clampedTop = Math.min(Math.max(0, top), window.innerHeight - popoverRect.height);
        const clampedLeft = Math.min(Math.max(0, left), window.innerWidth - popoverRect.width);

        // if (positionRef.current !== null) {
        //     if (Math.abs(clampedLeft - positionRef.current.left) <= 2 && Math.abs(clampedTop - positionRef.current.top) <= 2) {
        //         return;
        //     }
        // }

        positionRef.current = { left: clampedLeft, top: clampedTop };
        const arrowTopPos = `calc(50% + ${top - clampedTop}px)`;
        const arrowLeftPos = `calc(50% + ${left - clampedLeft}px)`;
        setPopoverStyle({
            position: "fixed",
            top: clampedTop,
            left: clampedLeft,
            zIndex: 10999,
            visibility: "visible",
            "--popover-arrow-top": arrowTopPos,
            "--popover-arrow-left": arrowLeftPos,
        } as React.CSSProperties);
    };

    // The listeners below are added once per showing, so they call the latest calculatePosition through this ref:
    // the one they were added with sees the placement as it was then. After an auto-flip it kept "flipping" to the
    // side already in use - which React ignores - and returned without placing the popover, so a popover that grew
    // past the window (the representation editor, as its options open up) was never moved back into it.
    const calculatePositionRef = useRef(calculatePosition);
    const setIsShownRef = useRef(props.setIsShown);
    useLayoutEffect(() => {
        calculatePositionRef.current = calculatePosition;
        setIsShownRef.current = props.setIsShown;
    });

    useLayoutEffect(() => {
        if (!isShown) {
            setPopoverStyle(hiddenPopoverStyle);
            return;
        }

        linkPositionRef.current = null;
        popoverSizeRef.current = null;
        positionRef.current = null;
        calculatePosition();
    }, [isShown, popoverPlacement]);

    useEffect(() => {
        if (!isShown) return;

        // A popover goes when its link does. It is drawn away from its link (a portal at the app's root), so what
        // hides the link does not hide it: a side or bottom panel left for another is kept mounted and hidden
        // (<Activity>), and React hides the portals of a hidden Activity from 19.3 only - a host on 19.2 or older
        // kept the popover on screen with nothing under it. So the popover is closed, and stays closed when the
        // link is shown again, when its link is no longer drawn (`display: none` above it, or out of the document):
        // looked for while it is shown, and when these effects are taken down (a hidden Activity takes them down
        // and keeps the state; so does the link's removal). The link is read here: its ref is emptied before the
        // clean-up runs. StrictMode's extra clean-up, in development, finds the link drawn and closes nothing.
        const link = props.linkRef.current;
        const closeIfLinkGone = (): boolean => {
            if (!link || isElementDrawn(link)) return false;
            setIsShownRef.current(false);
            return true;
        };

        // At most one placement every 25 ms, and always one after the last call of a burst: a popover that grows
        // just after a pointer move must not keep the position it had before.
        let lastTime = 0;
        let trailing: ReturnType<typeof setTimeout> | null = null;
        const update = () => {
            if (closeIfLinkGone()) return;
            const now = Date.now();
            if (now - lastTime > 25) {
                lastTime = now;
                calculatePositionRef.current();
            } else if (trailing === null) {
                trailing = setTimeout(() => {
                    trailing = null;
                    lastTime = Date.now();
                    calculatePositionRef.current();
                }, 25 - (now - lastTime) + 1);
            }
        };

        // Core positioning events
        window.addEventListener("scroll", update, true);
        window.addEventListener("resize", update);

        // Device/window movement events
        window.addEventListener("orientationchange", update);

        // Pointer events for detecting user interactions (e.g., dragging window)
        window.addEventListener("pointermove", update);
        window.addEventListener("mousemove", update);

        // Visual viewport changes (for mobile, pinch zoom, etc.)
        window.visualViewport?.addEventListener("resize", update);
        window.visualViewport?.addEventListener("scroll", update);

        const resizeObserver = new ResizeObserver(update);
        if (popoverRef.current) {
            resizeObserver.observe(popoverRef.current);
        }
        if (props.linkRef.current) {
            resizeObserver.observe(props.linkRef.current);
        }

        return () => {
            window.removeEventListener("scroll", update, true);
            window.removeEventListener("resize", update);
            window.removeEventListener("orientationchange", update);
            window.removeEventListener("pointermove", update);
            window.removeEventListener("mousemove", update);
            window.visualViewport?.removeEventListener("resize", update);
            window.visualViewport?.removeEventListener("scroll", update);
            resizeObserver.disconnect();
            if (trailing !== null) clearTimeout(trailing);
            closeIfLinkGone();
        };
    }, [isShown, props.linkRef]);

    let arrow: string;
    if (popoverPlacement === "left") {
        arrow = `right-arrow`;
    } else if (popoverPlacement === "right") {
        arrow = `left-arrow`;
    } else if (popoverPlacement === "top") {
        arrow = `bottom-arrow`;
    } else if (popoverPlacement === "bottom") {
        arrow = `top-arrow`;
    } else {
        arrow = "";
    }

    let className: string = props.className ?? "";
    if (type === "tooltip") {
        className = "moorhen__tooltip";
    } else if (type === "autocomplete") {
        className = "moorhen__autocomplete-popover";
    } else if (type === "default") {
        className = `moorhen__menu-item-popover ${arrow}`;
    }

    const container = (
        <div className={className} style={{ ...popoverStyle, ...props.style }} ref={popoverRef} data-theme={isDark ? "dark" : "light"}>
            {closeButton && <MoorhenButton type="icon-only" onClick={() => props.setIsShown(false)} icon="MatSymClose" variant="danger" ariaLabel="Close" />}
            <div style={{ overflow: props.hideOverflow ? "hidden" : "visible"}}>
            {popoverContent || props.children}</div>
        </div>
    );


    return (
    <>
        {isShown && (closeButton
            ? createPortal(container, containerRef.current)
            : createPortal(
                <MoorhenClickAwayListener onClickAway={() => props.setIsShown(false)}>{container}</MoorhenClickAwayListener>,
                containerRef.current
              )
        )}
        {props.link}
    </>
    );
};
