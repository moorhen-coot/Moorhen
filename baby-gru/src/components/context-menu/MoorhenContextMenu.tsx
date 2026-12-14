import { useEffect, useRef, useState, useCallback, RefObject } from "react";
import { useSelector } from "react-redux";
import { BackgroundColor} from "../menu-item";
import { atomInfoToResSpec, convertRemToPx } from "../../utils/utils";
import { moorhen } from "../../types/moorhen";
import { webGL } from "../../types/mgWebGL";
import { MoorhenAddAltConfButton } from "./MoorhenAddAltConfButton";
import { MoorhenAddTerminalResidueButton } from "./MoorhenAddTerminalResidueButton";
import { MoorhenAutofitRotamerButton } from "./MoorhenAutofitRotamerButton";
import { MoorhenFlipPeptideButton } from "./MoorhenFlipPeptideButton";
import { MoorhenConvertCisTransButton } from "./MoorhenConvertCisTransButton";
import { MoorhenSideChain180Button } from "./MoorhenSideChain180Button";
import { MoorhenRefineResiduesButton } from "./MoorhenRefineResiduesButton";
import { MoorhenDeleteButton } from "./MoorhenDeleteButton";
import { MoorhenMutateButton } from "./MoorhenMutateButton";
import { MoorhenEigenFlipLigandButton } from "./MoorhenEigenFlipLigandButton";
import { MoorhenJedFlipFalseButton } from "./MoorhenJedFlipFalseButton";
import { MoorhenJedFlipTrueButton } from "./MoorhenJedFlipTrueButton";
import { MoorhenRotamerChangeButton } from "./MoorhenRotamerChangeButton";
import { MoorhenRotateTranslateZoneButton } from "./MoorhenRotateTranslateZoneButton";
import { MoorhenDragAtomsButton } from "./MoorhenDragAtomsButton";
import { MoorhenRigidBodyFitButton } from "./MoorhenRigidBodyFitButton";
import { MoorhenMenuItem } from "../interface-base/MenuItems/MenuItem";
import { MoorhenMenuItemPopover, MoorhenPopover, MoorhenStack } from "../interface-base";
import { MoorhenClickAwayListener } from "../interface-base/utils/ClickAwayListener";
import "./context-menu.css";
import { DNA_MUTATE_TYPES, PROTEIN_MUTATE_TYPES, RNA_MUTATE_TYPES } from "../../utils/residueKinds";

export type ActionButtonSettings = {
    mutate: (typeof PROTEIN_MUTATE_TYPES)[number];
    mutateDNA: (typeof DNA_MUTATE_TYPES)[number];
    mutateRNA: (typeof RNA_MUTATE_TYPES)[number];
    refine: "SINGLE" | "TRIPLE" | "QUINTUPLE" | "HEPTUPLE" | "SPHERE" | "BIG_SPHERE" | "CHAIN" | "ALL";
    delete: "ATOM"  | "RESIDUE" | "RESIDUE HYDROGENS" | "RESIDUE SIDE-CHAIN" | "CHAIN" | "CHAIN HYDROGENS" | "MOLECULE HYDROGENS";
    rotateTranslate: "ATOM" | "RESIDUE" | "CHAIN" | "MOLECULE";
    drag: "SINGLE" | "TRIPLE" | "QUINTUPLE" | "HEPTUPLE" | "SPHERE";
    rigidBodyFit: "SINGLE" | "TRIPLE" | "QUINTUPLE" | "HEPTUPLE" | "CHAIN" | "ALL";
};

interface ContextMenuProps {
    top: number;
    left: number;
    opacity: number;
}


export const MoorhenContextMenu = (props: {
    urlPrefix: string;
    showContextMenu: false | moorhen.AtomRightClickEventInfo;
    timeCapsuleRef: React.RefObject<moorhen.TimeCapsule>;
    setShowContextMenu: React.Dispatch<React.SetStateAction<false | moorhen.AtomRightClickEventInfo>>;
    viewOnly: boolean;
    glRef: React.RefObject<webGL.MGWebGL>;
    commandCentre: RefObject<moorhen.CommandCentre>;
    monomerLibraryPath: string;
    defaultActionButtonSettings: ActionButtonSettings;
    setDefaultActionButtonSettings: (arg0: { key: string; value: string }) => void;
}) => {
    const contextMenuRef = useRef(null);
    const quickActionsFormGroupRef = useRef<HTMLInputElement>(null);

    const [showOverlay, setShowOverlay] = useState<boolean>(false);
    const [overlayContents, setOverlayContents] = useState<null | React.JSX.Element>(null);
    const [overrideMenuContents, setOverrideMenuContents] = useState<boolean>(false);
    const [opacity, setOpacity] = useState<number>(1.0);
    const [toolTip, setToolTip] = useState<string>("");

    const molecules = useSelector((state: moorhen.State) => state.molecules.moleculeList);
    const width = useSelector((state: moorhen.State) => state.sceneSettings.width);
    const height = useSelector((state: moorhen.State) => state.sceneSettings.height);

    const handleContextMenu = useCallback((evt) => {
        evt.stopPropagation();
        evt.preventDefault();
        evt.stopImmediatePropagation();
    }, []);

    useEffect(() => {
        if (contextMenuRef.current) {
            const domNode = contextMenuRef.current;
            domNode.addEventListener("contextmenu", handleContextMenu);
            return () => {
                domNode.removeEventListener("contextmenu", handleContextMenu);
            };
        }
    }, [handleContextMenu, contextMenuRef]);

    let selectedMolecule: moorhen.Molecule;
    let chosenAtom: moorhen.ResidueSpec;
    if (props.showContextMenu && props.showContextMenu.buffer) {
        selectedMolecule = molecules.find((molecule) =>
            molecule.buffersInclude(props.showContextMenu ? props.showContextMenu.buffer : null)
        );
    }
    if (props.showContextMenu && props.showContextMenu.atom) {
        chosenAtom = atomInfoToResSpec(props.showContextMenu.atom);
    }

    // Editing actions need an atom; the view-only menu acts on the scene, so it opens anywhere.
    if (!chosenAtom && !props.viewOnly) {
        return null;
    }

    let top = props.showContextMenu ? props.showContextMenu.pageY : null;
    let left = props.showContextMenu ? props.showContextMenu.pageX : null;
    const menuWidth = props.viewOnly ? convertRemToPx(14) : selectedMolecule && chosenAtom ? convertRemToPx(19) : convertRemToPx(7);
    const menuHeight = props.viewOnly ? convertRemToPx(5) : selectedMolecule && chosenAtom ? convertRemToPx(19) : convertRemToPx(7);

    if (width - left < menuWidth) {
        left -= menuWidth;
    }
    if (height - top < menuHeight) {
        top -= menuHeight;
    }

    let placement: "left" | "right" = "right";
    if (width * 0.5 < left) {
        placement = "left";
    }

    const menuPosition = { top, left, placement };

    const collectedProps = {
        selectedMolecule,
        chosenAtom,
        setOverlayContents,
        setShowOverlay,
        toolTip,
        setToolTip,
        setOpacity,
        setOverrideMenuContents,
        ...props,
    };

    const contextMenu = (
                   <div
                ref={contextMenuRef}style={{

                top : overrideMenuContents ? 0 : menuPosition.top,
                left : overrideMenuContents ? 0 : menuPosition.left,
                opacity : opacity ,
                position: "absolute",
                borderRadius: "5px",
                boxSizing: 'border-box',
    }}
            >
                {overrideMenuContents ? (
                    overrideMenuContents
                ) : (
                    <MoorhenClickAwayListener onClickAway={() => !showOverlay && props.setShowContextMenu(false)}>

                            {props.viewOnly ? (
                                <MoorhenStack direction="column" className="moorhen__context-menu-stack">
                                    <MoorhenMenuItemPopover menuItemText="Background Color..." popoverPlacement={placement}>
                                        <BackgroundColor />
                                    </MoorhenMenuItemPopover>
                                </MoorhenStack>
                            ) : (
                                selectedMolecule &&
                                chosenAtom && (
                                    <div style={{ display: "grid", gridTemplateColumns: "repeat(4, 1fr)", gap: "8px", justifyItems: "center" }}>
                                                <MoorhenAutofitRotamerButton {...collectedProps} />
                                                <MoorhenFlipPeptideButton {...collectedProps} />
                                                <MoorhenSideChain180Button {...collectedProps} />
                                                <MoorhenRefineResiduesButton {...collectedProps} />
                                                <MoorhenDeleteButton {...collectedProps} />
                                                <MoorhenMutateButton {...collectedProps} />
                                                <MoorhenAddTerminalResidueButton {...collectedProps} />
                                                <MoorhenRotamerChangeButton {...collectedProps} />
                                                <MoorhenRigidBodyFitButton {...collectedProps} />
                                                <MoorhenEigenFlipLigandButton {...collectedProps} />
                                                <MoorhenJedFlipFalseButton {...collectedProps} />
                                                <MoorhenJedFlipTrueButton {...collectedProps} />
                                                <MoorhenRotateTranslateZoneButton {...collectedProps} />
                                                <MoorhenDragAtomsButton {...collectedProps} />
                                                <MoorhenAddAltConfButton {...collectedProps} />
                                                <MoorhenConvertCisTransButton {...collectedProps} />
                                    </div>
                                )
                            )}
                    </MoorhenClickAwayListener>
                )}
            </div>
    );

    return (
        <>
            

                    <MoorhenPopover
                    link={contextMenu}
                    linkRef={contextMenuRef}
                    isShown={showOverlay}
                    setIsShown={setShowOverlay}

                    >
                        {overlayContents}
                    </MoorhenPopover>
            
        </>
    );
};
