import { useDispatch, useSelector, useStore } from "react-redux";
import { memo, useEffect, useRef, useState } from "react";
import { useCommandCentre } from "@/InstanceManager";
import { RootState, enqueueSnackbar } from "@/store";
import { MoleculeRepresentation, RepresentationStyles } from "@/utils/Representation/MoorhenMoleculeRepresentation";
import { addCustomRepresentation } from "../../../../store/moleculesSlice";
import { moorhen } from "../../../../types/moorhen";
import { ColourRule } from "../../../../utils/MoorhenColourRule";
import {
    COOT_BOND_REPRESENTATIONS,
    M2T_REPRESENTATIONS,
    M2T_SURFACE_REPRESENTATIONS,
    denserAtEdgesByDefault,
} from "../../../../utils/enums";
import { MoorhenButton, MoorhenSlider, MoorhenToggle } from "../../../inputs";
import { MoorhenStack } from "../../../interface-base";
import {
    BondSettingsPanel,
    MolSurfSettingsPanel,
    ResidueEnvironmentSettingsPanel,
    RibbonSettingsPanel,
    WormSettingsPanel,
} from "../MoleculeRepresentationSettingsCard";
import { ColourSettingsSection } from "./components/ColourSettingsSection";
import { FilterToggles } from "./components/FilterToggles";
import { NeighbourhoodSettings } from "./components/NeighbourhoodSettings";
import { ResidueEnvironmentStyleSelectors } from "./components/ResidueEnvironmentStyleSelectors";
import { ResidueSelectionRuleType, ResidueSelectionSection } from "./components/ResidueSelectionSection";
import { StyleSelector } from "./components/StyleSelector";
import {
    ATOM_PROPERTY_DECIMAL_PLACES,
    AtomProperty,
    extractRepresentationParams,
} from "../../../../utils/Representation/RepresentationBuilder";

export const AddCustomRepresentationCard = memo(
    function AddCustomRepresentationCard(props: {
        molecule: moorhen.Molecule;
        urlPrefix: string;
        mode?: "add" | "edit";
        representation?: MoleculeRepresentation;
        setBusy?: React.Dispatch<React.SetStateAction<boolean>>;
        onApply?: () => void;
    }) {
        const store = useStore<RootState>();
        // Only used for initial values, so snapshot once rather than on every render
        const [existingParams] = useState(() => (props.representation ? extractRepresentationParams(props.representation) : undefined));
        const [initialNcsColourRule] = useState(() =>
            existingParams?.ncsColourRule
                ? ColourRule.initFromDataObject(existingParams.ncsColourRule, props.molecule.commandCentre, props.molecule)
                : null
        );
        const ncsColourRuleRef = useRef<null | ColourRule>(initialNcsColourRule);

        const [ruleType, setRuleType] = useState<ResidueSelectionRuleType>(
            existingParams?.ruleType ?? "molecule"
        );
        const [representationStyle, setRepresentationStyle] = useState<RepresentationStyles>(existingParams?.representationStyle ?? "CBs");

        const [restrictToNeighbours, setRestrictToNeighbours] = useState<boolean>(existingParams?.restrictToNeighbours ?? false);
        const [hbondedTo, setHbondedTo] = useState<boolean>(existingParams?.hbondedTo ?? false);
        const [excludeNeighbours, setExcludeNeighbours] = useState<boolean>(existingParams?.excludeNeighbours ?? false);
        const [neighboursCid, setNeighboursCid] = useState<string>(existingParams?.neighboursCid ?? "");
        const [neighboursDistance, setNeighboursDistance] = useState<number>(existingParams?.neighboursDistance ?? 6.0);

        const [useDefaultRepresentationSettings, setUseDefaultRepresentationSettings] = useState<boolean>(() => {
            if (props.representation) {
                if (props.representation.style === "Worm") {
                    return props.representation.useDefaultWormOptions;
                } else if (M2T_REPRESENTATIONS.includes(props.representation.style)) {
                    return props.representation.useDefaultM2tParams;
                } else if (COOT_BOND_REPRESENTATIONS.includes(props.representation.style)) {
                    return props.representation.useDefaultBondOptions;
                } else if (props.representation.style === "residue_environment") {
                    return props.representation.useDefaultResidueEnvironmentOptions;
                }
            }
            return true;
        });

        const [colourMode, setColourMode] = useState<string>(existingParams?.colourMode ?? "custom");
        const [nonCustomOpacity, setNonCustomOpacity] = useState<number>(existingParams?.nonCustomOpacity ?? 1.0);
        const [surfaceChainsSeparate, setSurfaceChainsSeparate] = useState<boolean>(existingParams?.surfaceChainsSeparate ?? false);
        const [surfaceBondedLigands, setSurfaceBondedLigands] = useState<boolean>(!(existingParams?.surfaceExcludeBondedLigands ?? false));
        const [surfaceFreeLigands, setSurfaceFreeLigands] = useState<boolean>(!(existingParams?.surfaceExcludeFreeLigands ?? true));
        const useSmoothSurface = useSelector((state: RootState) => state.generalStates.useSmoothSurface);
        // "Denser at edges". null: not chosen, so ticked for a surface or MetaBalls and not for
        // the rest (denserAtEdgesByDefault), following the style selector. This card's default
        // only: the builder's is off. A representation being edited that is already see-through
        // keeps what it has, as that is what is on screen; one still solid has nothing to show for
        // the switch either way, so it gets the default too, and takes it once its opacity is
        // lowered here (ColourSettingsSection, handleOpacityChange) or on Apply.
        // (From the build parameters, as the opacity beside it is, falling back to the live
        // representation for one built before the params carried it.)
        const [edgeDensityChoice, setEdgeDensityChoice] = useState<boolean | null>(() => {
            const opacity = existingParams?.nonCustomOpacity ?? props.representation?.nonCustomOpacity ?? 1;
            if (opacity >= 0.99) return null;
            return existingParams?.viewDependentTransparency ?? props.representation?.viewDependentTransparency ?? null;
        });
        const viewDependentTransparency = edgeDensityChoice ?? denserAtEdgesByDefault(representationStyle);
        const [colour, setColour] = useState<string>(
            existingParams && !existingParams.useDefaultColours && existingParams.colour !== ""
                ? existingParams.colour
                : "#47d65f"
        );
        const [applyColourToNonCarbonAtoms, setApplyColourToNonCarbonAtoms] = useState<boolean>(
            existingParams?.applyColourToNonCarbonAtoms ?? false
        );
        const [useDefaultColours, setUseDefaultColours] = useState<boolean>(existingParams?.useDefaultColours ?? true);

        const defaultChain = existingParams?.chainName || props.molecule.sequences[0]?.chain || "";

        const [selectedChain, setSelectedChain] = useState<string>(defaultChain);
        const [sequenceResidueRange, setSequenceResidueRange] = useState<[number, number] | null>(
            existingParams?.sequenceResidueRange ?? null
        );
        const [propertyFilter, setPropertyFilter] = useState<boolean>(existingParams?.propertyFilter ?? false);
        const [propertyRange, setPropertyRange] = useState<[number, number]>(
            existingParams?.propertyRange ?? [0, 100]
        );
        const [propertyName, setPropertyName] = useState<AtomProperty>(existingParams?.propertyName ?? "tempFactor");

        const [propertyRangeMode, setPropertyRangeMode] = useState<"within" | "outside">(
            existingParams?.propertyRangeMode ?? "within"
        );
        const [propertyLimits, setPropertyLimits] = useState<[number, number] | null>(null);
        // Editing a filtered rep: keep its saved range when the limits first load, rather than
        // resetting it to the full min/max
        const keepPropertyRangeRef = useRef<boolean>(existingParams?.propertyFilter ?? false);



        const [cid, setCid] = useState<string>(existingParams?.cid ?? "/*/*/*/*:*");
        const [adaptBondOOF, setAdaptBondOOF] = useState<RepresentationStyles>("CRs");
        const [adaptDist, setAdaptDist] = useState<number>(props.representation?.residueEnvironmentOptions.adaptiveDist ?? 8.0);

        const [notHOH, setNotHOH] = useState<boolean>(existingParams?.notHOH ?? false);
        const [notH, setNotH] = useState<boolean>(existingParams?.notH ?? false);
        const [sideChainOnly, setSideChainOnly] = useState<boolean>(existingParams?.sideChainOnly ?? false);

        const molecules = useSelector((state: moorhen.State) => state.molecules.moleculeList);

        const dispatch = useDispatch();

        const mode = props.mode ?? "add";

        const commandCentre = useCommandCentre();
        const representationRef = useRef<MoleculeRepresentation>(
            props.representation ?? new MoleculeRepresentation(representationStyle, "/*/*/*/*:*", commandCentre.current)
        );
        representationRef.current.interfaceOption.selectionType = ruleType !== "neighbourhood" ? ruleType : "molecule";
       
        useEffect(() => {
            if (ruleType !== "cid" || !propertyFilter || !cid) {
                setPropertyLimits(null);
                return;
            }

            let cancelled = false;
            // Until the limits for this selection and property arrive, the range is the old one:
            // no limits keeps Apply disabled
            setPropertyLimits(null);

            const retrievePropertyLimits = async () => {
                const atoms = await props.molecule.gemmiAtomsForCid(cid, true);

                if (cancelled) return;

                const values = atoms
                    .map(atom => atom[propertyName])
                    .filter((value): value is number =>
                        typeof value === "number" && Number.isFinite(value)
                    );

                if (values.length === 0) {
                    setPropertyLimits(null);
                    return;
                }

                const [min, max] = values.reduce<[number, number]>(
                    ([min, max], value): [number, number] => [Math.min(min, value), Math.max(max, value)],
                    [Infinity, -Infinity]
                );
                // Rounded outward to the slider's precision, so a handle at either end still
                // includes the most extreme atoms
                const scale = 10 ** ATOM_PROPERTY_DECIMAL_PLACES[propertyName];
                const limits: [number, number] = [Math.floor(min * scale) / scale, Math.ceil(max * scale) / scale];

                setPropertyLimits(limits);
                if (keepPropertyRangeRef.current) {
                    keepPropertyRangeRef.current = false;
                } else {
                    setPropertyRange(limits);
                }
            };

            retrievePropertyLimits().catch(error => {
                if (!cancelled) {
                    console.error("Failed to retrieve property limits:", error);
                    setPropertyLimits(null);
                }
            });

            return () => {
                cancelled = true;
            };
        }, [props.molecule, ruleType, propertyFilter, propertyName, cid]);


        // The switch only shows for an atom selection (see ResidueSelectionSection): a filter left
        // on there must not apply once another rule or style is picked
        const applyPropertyFilter =
            propertyFilter &&
            ruleType === "cid" &&
            representationStyle !== "adaptativeBonds" &&
            representationStyle !== "residue_environment";

        const isSurface = M2T_SURFACE_REPRESENTATIONS.includes(representationStyle);
        // Whether this is drawn as Moorhen's smooth surface: the condition getM2TRepresentationBuffers
        // draws by. A surface restricted to neighbours is still M2T's, whatever the preference.
        const isSmoothSurface = isSurface && useSmoothSurface && !restrictToNeighbours;

        const isThereLigand: boolean = props.molecule.ligands.length > 0;

        const handleDefaultRepresentationSettingsChange = () => {
            setUseDefaultRepresentationSettings(!useDefaultRepresentationSettings);

            if (representationStyle === "Worm") {
                // A worm's settings are its worm options (the M2T ones it uses are among them)
                representationRef.current.useDefaultWormOptions = !useDefaultRepresentationSettings;
            } else if (M2T_REPRESENTATIONS.includes(representationStyle)) {
                representationRef.current.useDefaultM2tParams = !useDefaultRepresentationSettings;
            } else if (COOT_BOND_REPRESENTATIONS.includes(representationStyle)) {
                representationRef.current.useDefaultBondOptions = !useDefaultRepresentationSettings;
            } else if (representationStyle === "residue_environment") {
                representationRef.current.useDefaultResidueEnvironmentOptions = !useDefaultRepresentationSettings;
            }
            if (mode === "edit" && !useDefaultRepresentationSettings) {
                representationRef.current.redraw();
            }
        };

        const applyRepresentation = async () => {
            props.setBusy?.(true);

            if (mode === "add") {
                if (representationStyle === "adaptativeBonds") {
                    props.molecule.setDrawAdaptativeBonds(true);
                    if (
                        !store
                            .getState()
                            .molecules.customRepresentations.find(
                                rep => rep.style === "adaptativeBonds" && rep.parentMolecule.molNo === props.molecule.molNo
                            )
                    ) {
                        dispatch(addCustomRepresentation(props.molecule.adaptativeBondsRepresentation));
                    }
                } else {
                    const representation = await MoleculeRepresentation.create({
                        ruleType,
                        representationStyle,
                        molecule: props.molecule,
                        chainName: selectedChain || null,
                        notHOH,
                        notH,
                        sideChainOnly,
                        restrictToNeighbours,
                        excludeNeighbours,
                        neighboursCid,
                        neighboursDistance,
                        sequenceResidueRange:
                            sequenceResidueRange && sequenceResidueRange[0] !== -9999 ? sequenceResidueRange : null,
                        cid,
                        useDefaultColours,
                        colourMode,
                        colour,
                        applyColourToNonCarbonAtoms,
                        ncsColourRule: ncsColourRuleRef.current,
                        isCustom: true,
                        bondOptions: representationRef.current.useDefaultBondOptions
                            ? null
                            : { ...representationRef.current.bondOptions },
                        m2tParams: representationRef.current.useDefaultM2tParams
                            ? null
                            : { ...representationRef.current.m2tParams },
                        residueEnvironmentOptions: representationRef.current.useDefaultResidueEnvironmentOptions
                            ? null
                            : { ...representationRef.current.residueEnvironmentOptions },
                        wormOptions:
                            representationStyle === "Worm" && !useDefaultRepresentationSettings
                                ? { ...representationRef.current.wormOptions }
                                : null,
                        nonCustomOpacity,
                        viewDependentTransparency,
                        hbondedTo,
                        surfaceChainsSeparate,
                        surfaceExcludeBondedLigands: !surfaceBondedLigands,
                        surfaceExcludeFreeLigands: !surfaceFreeLigands,
                        propertyFilter: applyPropertyFilter,
                        propertyRange,
                        propertyName,  
                        propertyRangeMode,
                    });

                    if (!representation) {
                        props.setBusy?.(false);
                        return;
                    }

                    dispatch(addCustomRepresentation(representation));
                }
            } else if (mode === "edit" && props.representation.uniqueId) {
                const existingRepresentation = props.molecule.representations.find(
                    item => item.uniqueId === props.representation.uniqueId
                );
                if (existingRepresentation) {
                    existingRepresentation.edit({
                        ruleType,
                        representationStyle,
                        chainName: selectedChain || null,
                        notHOH,
                        notH,
                        sideChainOnly,
                        restrictToNeighbours,
                        excludeNeighbours,
                        neighboursCid,
                        neighboursDistance,
                        sequenceResidueRange:
                            sequenceResidueRange && sequenceResidueRange[0] !== -9999 ? sequenceResidueRange : null,
                        cid,
                        useDefaultColours,
                        colourMode,
                        colour,
                        applyColourToNonCarbonAtoms,
                        ncsColourRule: ncsColourRuleRef.current,
                        bondOptions: representationRef.current.useDefaultBondOptions
                            ? null
                            : { ...representationRef.current.bondOptions },
                        m2tParams: representationRef.current.useDefaultM2tParams
                            ? null
                            : { ...representationRef.current.m2tParams },
                        residueEnvironmentOptions: representationRef.current.useDefaultResidueEnvironmentOptions
                            ? null
                            : { ...representationRef.current.residueEnvironmentOptions },
                        wormOptions:
                            representationStyle === "Worm" && !useDefaultRepresentationSettings
                                ? { ...representationRef.current.wormOptions }
                                : null,
                        nonCustomOpacity,
                        viewDependentTransparency,
                        hbondedTo,
                        surfaceChainsSeparate,
                        surfaceExcludeBondedLigands: !surfaceBondedLigands,
                        surfaceExcludeFreeLigands: !surfaceFreeLigands,
                        propertyFilter: applyPropertyFilter,
                        propertyRange,
                        propertyName,
                        propertyRangeMode,
                    });}

                    else {
                        props.setBusy?.(false);
                        return;
                    }
    
            }
            if (representationStyle === "adaptativeBonds") {
                props.molecule.adaptativeBondsRepresentation.residueEnvironmentOptions.backgroundRepresentation = adaptBondOOF;
                props.molecule.adaptativeBondsRepresentation.residueEnvironmentOptions.adaptiveDist = adaptDist;
            }
            props.setBusy?.(false);
            props.onApply?.();
        };

        const handleCreateRepresentation = async () => {
            try {
                await applyRepresentation();
            } catch (err) {
                props.setBusy?.(false);
                console.warn(err);
                dispatch(
                    enqueueSnackbar({
                        message: `Something went wrong while ${mode === "edit" ? "editing" : "creating a new"} custom representation`,
                        variant: "error",
                    })
                );
            }
        };

        return (
            <MoorhenStack style={{ overflowY: "auto", maxHeight: "80vh", width: "25rem" }}>
                <MoorhenStack inputGrid>
                    <StyleSelector
                        value={representationStyle}
                        onChange={style => {
                            setRepresentationStyle(style);
                            if (style === "residue_environment") setRuleType("cid");
                        }}
                        mode={mode}
                        adaptBondOOF={adaptBondOOF}
                        setAdaptBondOOF={setAdaptBondOOF}
                    />
                    {(representationStyle !== "adaptativeBonds" && representationStyle !== "cavities") && (
                        <ResidueSelectionSection
                            ruleType={ruleType}
                            setRuleType={setRuleType}
                            representationStyle={representationStyle}
                            molecules={molecules}
                            molecule={props.molecule}
                            selectedChain={selectedChain}
                            setSelectedChain={setSelectedChain}
                            sequenceResidueRange={sequenceResidueRange}
                            setSequenceResidueRange={setSequenceResidueRange}
                            cid={cid}
                            setCid={setCid}
                            setRestrictToNeighbours={setRestrictToNeighbours}
                            isThereLigand={isThereLigand}
                            propertyFilter={propertyFilter}
                            setPropertyFilter={setPropertyFilter}
                            propertyRange={propertyRange}
                            setPropertyRange={setPropertyRange}
                            propertyName={propertyName}
                            setPropertyName={setPropertyName}
                            propertyRangeMode={propertyRangeMode}
                            setPropertyRangeMode={setPropertyRangeMode}
                            propertyLimits={propertyLimits}
                        />
                    )}
                    <FilterToggles
                        notHOH={notHOH}
                        setNotHOH={setNotHOH}
                        notH={notH}
                        setNotH={setNotH}
                        sideChainOnly={sideChainOnly}
                        setSideChainOnly={setSideChainOnly}
                        representationStyle={representationStyle}
                        ruleType={ruleType}
                    />
                    <NeighbourhoodSettings
                        restrictToNeighbours={restrictToNeighbours}
                        neighboursCid={neighboursCid}
                        setNeighboursCid={setNeighboursCid}
                        excludeNeighbours={excludeNeighbours}
                        setExcludeNeighbours={setExcludeNeighbours}
                        neighboursDistance={neighboursDistance}
                        setNeighboursDistance={setNeighboursDistance}
                        hbondedTo={hbondedTo}
                        setHbondedTo={setHbondedTo}
                        representationStyle={representationStyle}
                        ruleType={ruleType}
                    />
                </MoorhenStack>
                {isSmoothSurface && (
                    // The representation's own, whatever the general settings: one smooth surface
                    // per chain, each from its own atoms, interfaces included.
                    <>
                        <MoorhenToggle
                            type="switch"
                            label="Surface each chain separately"
                            checked={surfaceChainsSeparate}
                            onChange={() => setSurfaceChainsSeparate(prev => !prev)}
                        />
                        <MoorhenToggle
                            type="switch"
                            label="Include bonded ligands"
                            tooltip="Ligands covalently bound to the polymer, directly or through other ligands: glycans on their Asn, covalent inhibitors."
                            checked={surfaceBondedLigands}
                            onChange={() => setSurfaceBondedLigands(prev => !prev)}
                        />
                        <MoorhenToggle
                            type="switch"
                            label="Include other ligands"
                            tooltip="Ligands not covalently bound to the polymer: cofactors, inhibitors, additives. Water and single ions are never surfaced."
                            checked={surfaceFreeLigands}
                            onChange={() => setSurfaceFreeLigands(prev => !prev)}
                        />
                    </>
                )}
                {/* Not for a smooth surface: the settings are M2T's (probe radius, radius multiplier), which it does not read. */}
                {(["CBs", "CAs", "ligands", "CRs", "Worm", "residue_environment"].includes(representationStyle) ||
                    (isSurface && !isSmoothSurface)) && (
                    <MoorhenToggle
                        type="switch"
                        label="Apply general representation settings"
                        checked={useDefaultRepresentationSettings}
                        onChange={handleDefaultRepresentationSettingsChange}
                    />
                )}
                {!useDefaultRepresentationSettings && isSurface && !isSmoothSurface && (
                    <MolSurfSettingsPanel representation={representationRef.current} surfaceStyle={representationStyle} />
                )}
                {!useDefaultRepresentationSettings && representationStyle === "CRs" && (
                    <RibbonSettingsPanel representation={representationRef.current} />
                )}
                {!useDefaultRepresentationSettings && representationStyle === "Worm" && (
                    <WormSettingsPanel representation={representationRef.current} />
                )}
                {!useDefaultRepresentationSettings &&
                    representationStyle !== "MetaBalls" &&
                    COOT_BOND_REPRESENTATIONS.includes(representationStyle) && (
                        <BondSettingsPanel representation={representationRef.current} />
                    )}
                {!useDefaultRepresentationSettings && representationStyle === "residue_environment" && (
                    <ResidueEnvironmentSettingsPanel representation={representationRef.current} />
                )}
                {representationStyle === "residue_environment" && !useDefaultRepresentationSettings && (
                    <ResidueEnvironmentStyleSelectors representation={representationRef.current} />
                )}
                {representationStyle === "adaptativeBonds" && (
                    <MoorhenStack card>
                        <MoorhenSlider
                            sliderTitle="Neighbouring Res. Dist."
                            value={adaptDist}
                            setValue={(value: number) => {
                                setAdaptDist(value);
                                props.molecule.adaptativeBondsRepresentation.residueEnvironmentOptions.adaptiveDist = value;
                                props.molecule.adaptativeBondsRepresentation.redraw();
                            }}
                            showLabels={false}
                            stepButtons={0.5}
                            minVal={1}
                            maxVal={15}
                            scale="linear"
                            decimalPlaces={2}
                        />
                    </MoorhenStack>
                )}
                <ColourSettingsSection
                    useDefaultColours={useDefaultColours}
                    setUseDefaultColours={setUseDefaultColours}
                    applyColourToNonCarbonAtoms={applyColourToNonCarbonAtoms}
                    setApplyColourToNonCarbonAtoms={setApplyColourToNonCarbonAtoms}
                    colourMode={colourMode}
                    setColourMode={setColourMode}
                    colour={colour}
                    setColour={setColour}
                    nonCustomOpacity={nonCustomOpacity}
                    setNonCustomOpacity={setNonCustomOpacity}
                    viewDependentTransparency={viewDependentTransparency}
                    setViewDependentTransparency={setEdgeDensityChoice}
                    representationStyle={representationStyle}
                    mode={mode}
                    molecule={props.molecule}
                    urlPrefix={props.urlPrefix}
                    representation={props.representation}
                    ncsColourRuleRef={ncsColourRuleRef}
                />
                <MoorhenButton
                    onClick={handleCreateRepresentation}
                    disabled={applyPropertyFilter && !propertyLimits}
                >{mode === "add" ? "Create" : "Apply"}</MoorhenButton>
            </MoorhenStack>
        );
    }
);
