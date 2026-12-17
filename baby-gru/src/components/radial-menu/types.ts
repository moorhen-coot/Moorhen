/**
 * The radial context menu, as data.
 *
 * Three things are kept apart so each can be changed without the others:
 *
 *  - the TARGET: what was under the pointer (context.ts decides);
 *  - the ITEMS: what can be done to that target (actions/ decide, each item saying for itself
 *    whether it applies - an item that does not apply is not drawn, never greyed out);
 *  - the WHEEL: where the items go and which one the pointer is on (geometry.ts), and how they
 *    look (MoorhenRadialMenu.tsx, radial-menu.css).
 */
import type { Store } from "@reduxjs/toolkit";
import type React from "react";
import type { RootState } from "@/store";
import type { AppDispatch } from "@/store/MoorhenReduxStore";
import type { ResidueSelection } from "@/store/generalStatesSlice";
import type { ThreeDObject } from "@/store/threeDObjectsSlice";
import type { MoorhenVector } from "@/store/vectorsSlice";
import type { MoorhenMap } from "@/utils/MoorhenMap";
import type { MoorhenMolecule } from "@/utils/MoorhenMolecule";
import type { UnbuiltDensity } from "@/utils/densityUnderPointer";
import type { atomInfoToResSpec } from "@/utils/utils";
import type { MoorhenSVG } from "../icons/moorhen_icons";

/** The residue (and atom in it) an action works on, in the shape the edit commands take. */
export type ResidueSpec = ReturnType<typeof atomInfoToResSpec>;

/**
 * What a residue is, as far as the menu cares.
 *
 *  - protein / dna / rna: a polymer residue, standard or modified;
 *  - water;
 *  - ion: a ligand of one atom (nothing to flip, fit or wag);
 *  - ligand: a free ligand;
 *  - boundLigand: a ligand covalently bound to the polymer, directly or through others - a
 *    glycan, a covalent inhibitor: what a crystallographer calls a modification.
 */
export type ResidueClass = "protein" | "dna" | "rna" | "water" | "ion" | "ligand" | "boundLigand";

/**
 * What the residue was right-clicked on as (context.ts drawnAs):
 *
 *  - model: bonds, and anything else that shows atoms - the model being built, with every tool;
 *  - ribbon: a cartoon of the chain (CRs, Worm, Tubes, the bases drawn with them);
 *  - surface: a molecular surface, MetaBalls, a Gaussian surface, a bloboid.
 *
 * Any other representation (H-bonds, contact dots, Ramachandran balls, restraints...) does not
 * answer a right click: there the pointer is on nothing, and no residue is a target.
 *
 * Fitting and building make little sense on a ribbon or a surface (the user, 2026-12-15:
 * "refinement tools makes little sense on most representation that are not bonds"): there the
 * wheels offer what does - choosing residues and colouring them, and on a ribbon showing a side
 * chain.
 */
export type DrawnAs = "model" | "ribbon" | "surface";

export type ResidueTarget = {
    kind: "residue";
    molecule: MoorhenMolecule;
    spec: ResidueSpec;
    residueClass: ResidueClass;
    drawnAs: DrawnAs;
    /** The residue name is one Coot's mutate() and rotamer library know (the 20 and MSE). */
    isStandard: boolean;
    /** Has a side chain with a rotamer: a standard amino acid other than GLY and ALA. */
    hasRotamers: boolean;
    /** First or last of its chain, or next to a gap: where a residue can be added. */
    isChainEnd: boolean;
    /** The atom clicked is in an alternate conformation. */
    hasAltConf: boolean;
    /**
     * What this residue could be turned into as a modification, by residue code: SER gives SEP.
     * Empty for a residue that takes none this menu knows how to make.
     */
    modifications: { code: string; label: string }[];
    /** For a bound ligand, the polymer residue it is bound to ("" if not known). */
    anchor: string;
};

/**
 * Density with no model in it: a blob of a displayed map, at the level it is drawn at, that the
 * pointer's line goes into (utils/densityUnderPointer.ts, utils/mapBlob.ts).
 */
export type BlobTarget = { kind: "blob"; map: MoorhenMap } & UnbuiltDensity;

/**
 * The residue selection (Shift + click, the wheel's Select, Create selection, the sequence
 * viewer): a right click on a residue in it is on all of it.
 */
export type SelectionTarget = { kind: "selection"; molecule: MoorhenMolecule; selection: ResidueSelection; drawnAs: DrawnAs };

export type VectorTarget = { kind: "vector"; vector: MoorhenVector };
export type ThreeDObjectTarget = { kind: "threeDObject"; object: ThreeDObject };
/** Nothing in particular: empty space. */
export type SceneTarget = { kind: "scene" };

export type MenuTarget = ResidueTarget | SelectionTarget | BlobTarget | VectorTarget | ThreeDObjectTarget | SceneTarget;

/** Where a group of items sits on the outer ring. */
export type Direction = "top" | "right" | "bottom" | "left";

/** An icon from the pixmaps folder (the editing icons), or one of the app's own SVGs. */
export type RadialIcon = { pixmap: string } | { svg: MoorhenSVG } | { swatch: string } | { text: string };

/** What an item is handed to do its work. */
export type RadialEnv = {
    store: Store<RootState>;
    dispatch: AppDispatch;
    activeMap: MoorhenMap | null;
    /** Put the wheel away. */
    close: () => void;
    /** Replace the wheel with a small card at its centre (a colour picker, a text field). */
    openPanel: (panel: React.JSX.Element) => void;
};

export type RadialItem = {
    /**
     * Stable name, the same whatever the target: "refine.SPHERE", "delete.RESIDUE". The variant an
     * item last ran is remembered by it (lastVariants.ts).
     */
    id: string;
    label: string;
    /** A shorter label for the wheel when `label` would not fit a wedge. */
    shortLabel?: string;
    /** Said in the hint line: the long name, with its keyboard shortcut if it has one. */
    hint?: string;
    /** The key of this action in the shortcut settings, shown in the hint line. */
    shortcut?: string;
    icon: RadialIcon;
    /** Drawn as something that destroys: delete. */
    danger?: boolean;
    /** For an item that sets a state (a look of the scene): that state is the one in place. Drawn tinted. */
    active?: boolean;
    /** Do it. The wheel is closed first, unless `keepOpen`. */
    run?: (env: RadialEnv) => void | Promise<void>;
    /** The item opens a panel in the wheel's place (env.openPanel), so the menu stays up for it. */
    keepOpen?: boolean;
    /** Variants, fanned out beyond the outer ring. An item has `run` or `children`, not both. */
    children?: RadialItem[];
    /**
     * For an item with variants that is used over and over with the same one (Refine): the item
     * itself can be clicked, and runs the variant used last - until one has been, the variant
     * with this id (lastVariants.ts). Without it the item only opens its fan.
     */
    defaultVariant?: string;
};

/**
 * Something wrong with the target, said above the wheel and signed in its open centre
 * (warnings.ts): `label` names the problem, `hint` what a click on it does about it, `run` does it.
 */
export type RadialWarning = Required<Pick<RadialItem, "id" | "label" | "hint" | "run">>;

/** The items of one direction of the outer ring. */
export type RadialGroup = {
    direction: Direction;
    label: string;
    items: RadialItem[];
};

/** Everything the wheel draws for one target. */
export type RadialMenuModel = {
    /** Two short lines for the hub: what was clicked. */
    title: string;
    subtitle: string;
    groups: RadialGroup[];
    /**
     * Done to the target itself, from round buttons below the hub, the first straight down and the
     * others either side of it in turn (centreRow): a residue's Select, Colour and - when there is a
     * selection to add it to - Add; a selection's Clear. A wheel with any keeps its centre open,
     * small or not (ringsFor).
     */
    centre?: RadialItem[];
};
