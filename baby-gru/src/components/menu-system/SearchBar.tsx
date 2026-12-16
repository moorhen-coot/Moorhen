import Fuse from "fuse.js";
import { useDispatch, useSelector } from "react-redux";
import { useLayoutEffect, useMemo, useRef, useState } from "react";
import { useMoorhenInstance } from "@/InstanceManager";
import { RootState } from "../../store/MoorhenReduxStore";
import { setMainMenuOpen, setSearchBarActive, setShortCutsBlocked } from "../../store/globalUISlice";
import { enqueueSnackbar } from "../../store/snackbarSlice";
import type { MoorhenMolecule } from "../../utils/MoorhenMolecule";
import { MoorhenButton } from "../inputs";
import { MoorhenClickAwayListener } from "../interface-base/utils/ClickAwayListener";
import { MenuFromItems } from "./MenuFromItems";
import { GoToTarget, goToCid, parseGoToQuery } from "./goToCid";
import "./search-bar.css";
import { MenuItemType } from "./subMenuConfig";

const fuseOptions = {
    keys: [
        { name: "label", weight: 1 },
        { name: "keywords", weight: 0.5 },
        { name: "description", weight: 0.25 },
    ],
    threshold: 0.3,
    includeScore: true,
    minMatchCharLength: 1,
    useExtendedSearch: true,
    findAllMatches: true,
    ignoreDiacritics: true,
};

/** Rows shown for a residue number alone, which many chains can have */
const MAX_GO_TO_RESULTS = 30;

export const MoorhenSearchBar = () => {
    const open = useSelector((state: RootState) => state.globalUI.isSearchBarActive);
    const dispatch = useDispatch();
    const [query, setQuery] = useState<string>("");
    const inputRef = useRef<HTMLInputElement>(null);
    const moorhenInstance = useMoorhenInstance();
    const menuSystem = moorhenInstance.menuSystem;

    // Set up Fuse.js options for label, keywords, description (priority order)

    const _shortCuts = useSelector((state: RootState) => state.shortcutSettings.shortCuts);
    const shortCuts = JSON.parse(_shortCuts as string) as Record<string, { keyPress: string; modifiers: string[]; label: string }>;
    const shortcutAsMenuItems = useMemo(() => {
        return Object.entries(shortCuts).map(([key, value]) => {
            return {
                type: "customJSX",
                label: `${value.label} ${value.keyPress} ${(value.modifiers.join(" ")).replaceAll("Key", "")}`,
                jsx: () => (
                    <div className="moorhen__search-bar-shortcut-item">
                        <strong>Shortcut:&nbsp;</strong> {value.label} &nbsp;&nbsp; <strong>{(value.modifiers.join(" ")).replaceAll("Key", "")} {value.keyPress}</strong>
                    </div>
                ),
            };
        });
    }, [shortCuts]);

    const fuse = useMemo(
        () => new Fuse([...menuSystem.getAllItems(), ...shortcutAsMenuItems], fuseOptions),
        [menuSystem, shortcutAsMenuItems]
    );

    const molecules = useSelector((state: RootState) => state.molecules.moleculeList);

    const close = () => {
        dispatch(setSearchBarActive(false));
        dispatch(setShortCutsBlocked(false));
    };

    const goTo = async (molecule: MoorhenMolecule, target: GoToTarget) => {
        if (!(await molecule.isValidSelection(target.cid))) {
            dispatch(enqueueSnackbar({ message: `Nothing at ${target.cid} in ${molecule.name}`, variant: "warning" }));
            return;
        }
        close();
        await molecule.centreOn(target.cid, true, true);
    };

    // A query that starts with a forward slash is a place to go to, not a search (goToCid.ts): one row per
    // molecule it can be in, and Enter takes the first
    const isGoTo = query.startsWith("/");
    const getGoToResults = (): MenuItemType[] => {
        const target = parseGoToQuery(query);
        const hint = (...lines: string[]): MenuItemType => ({
            type: "customJSX",
            id: "search-bar-go-to-hint",
            label: lines.join(" "),
            jsx: () => (
                <div className="moorhen__search-bar-shortcut-item">
                    {lines.map((line, index) => (index === 0 ? <strong key={line}>{line}</strong> : <div key={line}>{line}</div>))}
                </div>
            ),
        });
        if (molecules.length === 0) return [hint("Go to a residue", "No molecule loaded")];
        if (!target) return [
                hint(
                    "Go to a residue",
                    "/125 : residue 125, in any chain",
                    "/A/42 : chain A, residue 42",
                    "/A/42/CA : one atom of it",
                    "//A/42 or /1/A/42 : with the model first"
                ),
            ];
        // A residue number alone: every chain that has it, read from the sequences the molecules hold already
        // (no call to gemmi or Coot per key typed). Ligands and waters are in no sequence: they take the chain.
        if (target.chain === "") {
            const found = molecules.flatMap(molecule =>
                (molecule.sequences ?? []).flatMap(sequence =>
                    sequence.sequence
                        .filter(residue => residue.resNum === target.resNum)
                        .slice(0, 1)
                        .map(residue => ({ molecule, chain: sequence.chain, resCode: residue.resCode }))
                )
            );
            if (found.length === 0) return [hint(`No residue ${target.resNum} in the chains of the loaded molecules`)];
            return found.slice(0, MAX_GO_TO_RESULTS).map(({ molecule, chain, resCode }) => ({
                type: "item",
                id: `search-bar-go-to-${molecule.uniqueId}-${chain}`,
                label: `Go to ${chain}/${target.resNum}${resCode ? ` (${resCode})` : ""} in ${molecule.name}`,
                onClick: () => goTo(molecule, { ...target, chain, cid: goToCid(target, chain) }),
            }));
        }
        // The molecules whose sequences have the chain come first, and alone if there are any: a chain of
        // ligands or waters only is in no sequence, so without one every molecule is offered
        const withChain = molecules.filter(molecule => molecule.sequences?.some(sequence => sequence.chain === target.chain));
        const place = `${target.chain}/${target.resNum}${target.insCode ? `.${target.insCode}` : ""}${target.atom ? `/${target.atom}` : ""}`;
        return (withChain.length > 0 ? withChain : molecules).map(molecule => ({
            type: "item",
            id: `search-bar-go-to-${molecule.uniqueId}`,
            label: `Go to ${place} in ${molecule.name}`,
            onClick: () => goTo(molecule, target),
        }));
    };

    const getResults = () => {
        if (isGoTo) return getGoToResults();
        if (query.length > 1) {
            const fuseResults = fuse.search(query);
            const _results = fuseResults.map(r => r.item);
            const uniqueResults = _results.filter((item, pos) => {
                return _results.indexOf(item) == pos;
            });

            return uniqueResults as MenuItemType[];
        }
        return [];
    };

    const results = getResults();

    const handleClick = () => {
        if (!open) {
            dispatch(setMainMenuOpen(false));
            dispatch(setShortCutsBlocked(true));
            dispatch(setSearchBarActive(true));
        } else {
            dispatch(setSearchBarActive(false));
            dispatch(setShortCutsBlocked(false));
        }
    };

    useLayoutEffect(() => {
        if (open && inputRef.current) inputRef.current.focus();
    });

    if (!open) {
        return (
            <div className={`moorhen__search-bar-closed`}>
                <MoorhenButton type="icon-only" icon="MatSymSearch" onClick={handleClick} size="medium" />
            </div>
        );
    }
    return (
        <MoorhenClickAwayListener onClickAway={handleClick}>
            <div>
                <div className={`moorhen__search-bar-open`}>
                    <MoorhenButton type="icon-only" icon="MatSymSearch" onClick={handleClick} size="medium" />
                    {open && (
                        <input
                            ref={inputRef}
                            defaultValue={query}
                            type="text"
                            className="moorhen__search-bar-input"
                            placeholder="Search, or /125 to go to"
                            onChange={e => setQuery(e.target.value)}
                            onKeyDown={e => {
                                const first = results[0];
                                if (e.key === "Enter" && isGoTo && first?.type === "item") first.onClick();
                            }}
                        />
                    )}
                </div>
                {open && results.length > 0 && (
                    <div className="moorhen__search-menu-container">
                        <MenuFromItems menuItemList={results} />
                    </div>
                )}
            </div>
        </MoorhenClickAwayListener>
    );
};
