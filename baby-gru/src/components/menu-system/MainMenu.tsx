import { useDispatch, useSelector } from "react-redux";
import { memo, useLayoutEffect, useMemo, useRef, useState } from "react";
import { useMoorhenInstance } from "@/InstanceManager";
import { setShownSidePanel, showModal } from "@/store";
import { RootState } from "../../store/MoorhenReduxStore";
import { setMainMenuOpen, setSearchBarActive } from "../../store/globalUISlice";
import { MoorhenIcon, MoorhenSVG } from "../icons";
import { MoorhenClickAwayListener } from "../interface-base/utils/ClickAwayListener";
import { MenuFromItems } from "./MenuFromItems";
import { MoorhenSearchBar } from "./SearchBar";
import "./main-menu.css";
import { useMenuHook } from "./menuHook";
import { UserSceneSelector } from "./SceneSelector/UserSceneSelector";
import { MoorhenTooltip } from "../interface-base";

export const MoorhenMainMenu = memo(() => {
    const isOpen = useSelector((state: RootState) => state.globalUI.isMainMenuOpen);
    const [activeMenu, setActiveMenu] = useState<string | null>(null);
    const isDevMode = useSelector((state: RootState) => state.generalStates.devMode);
    const GLViewportHeight = useSelector((state: RootState) => state.sceneSettings.GlViewportHeight);
    const dispatch = useDispatch();
    const moorhenInstance = useMoorhenInstance();
    const menuSystem = moorhenInstance.menuSystem;

    const menuVersion = useMenuHook();

    const handleMainMenuToggle = () => {
        if (isOpen) {
            setActiveMenu(null);
        } else {
            dispatch(setSearchBarActive(false));
        }
        dispatch(setMainMenuOpen(!isOpen));
    };
    const handleClickAway = event => {
        if ((event.target as HTMLElement).closest(".moorhen__main-menu-buttons-container")) return;
        setActiveMenu(null);
    };

    const main_menu_config = menuSystem.mainMenuMap;

    const subMenu = useMemo(() => {
        if (!activeMenu || !isOpen) return null;

        const menuEntry = Object.values(main_menu_config).find(m => m.label === activeMenu);

        if (menuEntry) {
            if (menuEntry.type === "sub-menu") {
                const menuItems = menuSystem.getItems(menuEntry.menu);
                return (
                    <SubMenuContainer key={menuEntry.label} label={menuEntry.label} viewportHeight={GLViewportHeight}>
                        <MenuFromItems menuItemList={menuItems} title={menuEntry.label} />
                    </SubMenuContainer>
                );
            } else if (menuEntry.type === "jsx") {
                return (
                    <SubMenuContainer key={menuEntry.label} label={menuEntry.label} viewportHeight={GLViewportHeight}>
                        {menuEntry.component}
                    </SubMenuContainer>
                );
            }
        } else {
            return null;
        }
    }, [activeMenu, isOpen, menuSystem, menuVersion, GLViewportHeight]);

    const menu = useMemo(() => {
        if (!isOpen) return null;
        const handleClick = (label: string) => {
            setActiveMenu(current => (current === label ? null : label));
        };

        const buttonsList = Object.entries(main_menu_config).map(([key, menu]) => {
            if (menu.label === "Dev tools" && !isDevMode) {
                return null;
            }
            const onClick = () => {
                if (menu.type === "sub-menu" || menu.type === "jsx") {
                    handleClick(menu.label);
                } else if (menu.type === "modal") {
                    setActiveMenu(null);
                    dispatch(showModal({ key: menu.modal, openDocked: menu.args?.openDocked ?? null }));
                } else if (menu.type === "panel") {
                    setActiveMenu(null);
                    dispatch(setShownSidePanel(menu.panel));
                } else if (menu.type === "action") {
                    setActiveMenu(null);
                    dispatch(setMainMenuOpen(false));
                    menu.action();
                }
            };
            return <MainMenuButton key={key} icon={menu.icon} label={menu.label} ariaLabel={menu.ariaLabel} onClick={onClick} />;
        });

        return <div className="moorhen__main-menu-buttons-container">{buttonsList}</div>;
    }, [isOpen, isDevMode, menuSystem, menuVersion]);

    return (
        <div className="moorhen__main-menu-scroll" style={{ height: GLViewportHeight - 2 }}>
            {/* moorhen__main-menu-scroll have these CSS properties that will propagate and cause bugs: 
            direction: ltr 
            pointer-events: none;
            children needs:
            direction: rtl
            pointer-events: auto;            
            */}

            <div className="moorhen__main-menu">
                <div className="moorhen__main-menu-container">
                    {menu}
                    {subMenu ? (
                        <MoorhenClickAwayListener onClickAway={event => handleClickAway(event)}>{subMenu}</MoorhenClickAwayListener>
                    ) : null}
                </div>
            </div>
            <div className="moorhen__top-horizontal-container">
                <MoorhenTooltip
                    tooltip="Toggle main menu"
                    placement="bottom"
                >
                <button className="moorhen__main-menu-toggle" onClick={handleMainMenuToggle}>
                    {isOpen ? (
                        <MoorhenIcon moorhenSVG={`MatSymClose`} className="moorhen__icon menu" alt="Menu" />
                    ) : (
                        <MoorhenIcon moorhenSVG={`MatSymMenu`} className="moorhen__icon menu" alt="Menu" />
                    )}
                    &nbsp;&nbsp;
                    <MoorhenIcon moorhenSVG={`MoorhenLogo`} alt="Maps" className="moorhen__main-logo" />
                </button>
                </MoorhenTooltip>
                <MoorhenTooltip
                    tooltip="Search"
                    placement="bottom"
                >
                <MoorhenSearchBar />
                </MoorhenTooltip>
                <UserSceneSelector />
            </div>
        </div>
    );
});
MoorhenMainMenu.displayName = "MoorhenMainMenu";

/** Space kept between an open menu and the bottom of the viewport, in pixels */
const SUB_MENU_BOTTOM_MARGIN = 8;

/**
 * The box an open menu is shown in, placed by measuring rather than by a number per menu: its top
 * is level with the button that opened it, and it moves up as far as it needs to (no higher than
 * the first button) to end no lower than the last button, so that it stays beside the column of
 * buttons. A menu taller than the column starts at the first button and runs past the last one,
 * down to the bottom of the viewport, where it scrolls. It is measured again when its content
 * changes size, as the History menu's does.
 */
const SubMenuContainer = (props: { label: string; viewportHeight: number; children: React.ReactNode }) => {
    const { label, viewportHeight } = props;
    const ref = useRef<HTMLDivElement>(null);
    const [placement, setPlacement] = useState<{ top: number; maxHeight?: number }>({ top: 0 });

    useLayoutEffect(() => {
        const box = ref.current;
        const container = box?.closest<HTMLElement>(".moorhen__main-menu-container");
        if (!box || !container) return;

        const place = () => {
            const button = Array.from(container.querySelectorAll<HTMLElement>(".moorhen__main-menu-button")).find(
                candidate => candidate.dataset.menuLabel === label
            );
            // Both are measured from the top of the container the box is positioned in
            const buttonTop = button ? button.getBoundingClientRect().top - container.getBoundingClientRect().top : 0;
            const buttons = container.querySelector<HTMLElement>(".moorhen__main-menu-buttons-container");
            const columnBottom = buttons ? buttons.getBoundingClientRect().bottom - container.getBoundingClientRect().top : 0;
            const top = Math.max(0, Math.min(buttonTop, columnBottom - box.offsetHeight));
            // The viewport only limits the height (it is 0 before the first layout: no limit then)
            const available = viewportHeight - container.offsetTop - SUB_MENU_BOTTOM_MARGIN;
            const maxHeight = available > 0 ? available : undefined;
            setPlacement(current => (current.top === top && current.maxHeight === maxHeight ? current : { top, maxHeight }));
        };

        place();
        if (typeof ResizeObserver === "undefined") return;
        const observer = new ResizeObserver(place);
        observer.observe(box);
        return () => observer.disconnect();
    }, [label, viewportHeight]);

    return (
        <div
            ref={ref}
            className="moorhen__sub-menu-container"
            style={{ top: placement.top, maxHeight: placement.maxHeight ? `min(42rem, ${placement.maxHeight}px)` : undefined }}
        >
            {props.children}
        </div>
    );
};

const MainMenuButton = (props: { icon: MoorhenSVG; label: string; ariaLabel?: string; onClick: () => void }) => {
    return (
        <button
            className="moorhen__main-menu-button"
            onClick={props.onClick}
            aria-label={props.ariaLabel ?? props.label}
            data-menu-label={props.label}
        >
            <MoorhenIcon moorhenSVG={props.icon} className="moorhen__icon menu" alt={props.icon} />
            &nbsp;&nbsp;
            {props.label}
        </button>
    );
};
