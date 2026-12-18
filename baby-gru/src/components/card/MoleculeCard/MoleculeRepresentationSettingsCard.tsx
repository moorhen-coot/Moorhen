import { useDispatch } from "react-redux";
import { memo, useCallback, useEffect, useState } from "react";
import { MoleculeRepresentation, MoorhenMolecule } from "@/utils";
import type { NucleotideBaseStyle } from "@/utils/ribbons/ribbonBases";
import { SS_USAGE_CALCULATED, SS_USAGE_HEADER, SS_USAGE_MOORHEN, SS_USAGE_NONE } from "@/utils/ribbons/moorhenRibbons";
import type { RibbonShape } from "@/utils/ribbons/ribbonGeometry";
import { setRequestDrawScene } from "../../../store/glRefSlice";
import { moorhen } from "../../../types/moorhen";
import { defaultRibbonLookParams, m2tParameters } from "../../../utils/Representation/MoorhenMoleculeRepresentation";
import type { WormRadiusSource, wormOptions } from "../../../utils/Representation/wormRadii";
import { M2T_SURFACE_REPRESENTATIONS } from "../../../utils/enums";
import { hexToRGB, rgbToHex } from "../../../utils/utils";
import { MoorhenColourPicker, MoorhenSelect, MoorhenSlider, MoorhenToggle } from "../../inputs";
import { MoorhenStack } from "../../interface-base";
import { BondQualityRadios } from "./BondQualityRadios";

/** The cross sections and colours of helices and strands (Moorhen's own ribbons only) */
type RibbonLook = ReturnType<typeof defaultRibbonLookParams>;
const RIBBON_LOOK_KEYS = Object.keys(defaultRibbonLookParams()) as (keyof RibbonLook)[];
const ribbonLookOf = (params: m2tParameters): RibbonLook => {
    const look = defaultRibbonLookParams();
    for (const key of RIBBON_LOOK_KEYS)
        // An older session has none of them, or "" for each (protobuf's default): rounded, no colours
        if (typeof params[key] === "string" && params[key]) (look as Record<string, string>)[key] = params[key] as string;
    return look;
};

/**
 * A colour that can be switched off: the switch sets the parameter to the colour shown, or to "" (none). The colour
 * picked is kept while switched off, so it comes back when switched on.
 *
 * Memoised, with a stable onChange: the panel re-renders on every value of every slider beside it, and a colour picker
 * (with its popover) is not cheap to render - about 7 ms a slider value on a ribosome's settings, three of them.
 */
type RibbonColourKey = "ribbonStyleHelixInsideColour" | "ribbonStyleHelixEdgeColour" | "ribbonStyleStrandEdgeColour";
const OptionalRibbonColour = memo(function OptionalRibbonColour(props: {
    label: string;
    lookKey: RibbonColourKey;
    value: string;
    initial: string;
    onChange: (changes: Partial<RibbonLook>) => void;
}) {
    const { label, lookKey, value, initial, onChange } = props;
    const setValue = (hex: string) => onChange({ [lookKey]: hex });
    const [colour, setColour] = useState<string>(value || initial);
    return (
        <MoorhenStack direction="row" align="center" justify="space-between">
            <MoorhenToggle type="switch" label={label} checked={!!value} onChange={() => setValue(value ? "" : colour)} />
            <MoorhenColourPicker
                colour={hexToRGB(colour)}
                tooltip={value ? undefined : "Switched off"}
                setColour={c => {
                    const hex = rgbToHex(Math.round(c[0]), Math.round(c[1]), Math.round(c[2]));
                    setColour(hex);
                    if (value) setValue(hex);
                }}
            />
        </MoorhenStack>
    );
});

type MoleculeSettingPanelProps =
    { molecule: MoorhenMolecule; representation?: never } | { molecule?: never; representation: MoleculeRepresentation };
export const BondSettingsPanel = (props: MoleculeSettingPanelProps) => {
    const { molecule, representation } = props;
    const [bondWidth, setBondWidth] = useState<number>(molecule ? molecule.defaultBondOptions.width : representation.bondOptions.width);
    const [atomRadiusBondRatio, setAtomRadiusBondRatio] = useState<number>(
        molecule ? molecule.defaultBondOptions.atomRadiusBondRatio : representation.bondOptions.atomRadiusBondRatio
    );
    const [showAniso, setShowAniso] = useState<boolean>(
        molecule ? molecule.defaultBondOptions.showAniso : representation.bondOptions.showAniso
    );
    const [showOrtep, setShowOrtep] = useState<boolean>(
        molecule ? molecule.defaultBondOptions.showOrtep : representation.bondOptions.showOrtep
    );
    const [showHs, setShowHs] = useState<boolean>(molecule ? molecule.defaultBondOptions.showHs : representation.bondOptions.showHs);
    // Each on where unset (an older session): as Coot draws them
    const options = molecule ? molecule.defaultBondOptions : representation.bondOptions;
    const [showBasePairHBonds, setShowBasePairHBonds] = useState<boolean>(options.showBasePairHBonds !== false);
    const [dashedCovalentLinks, setDashedCovalentLinks] = useState<boolean>(options.dashedCovalentLinks !== false);
    const [showCisPeptides, setShowCisPeptides] = useState<boolean>(options.showCisPeptides !== false);
    // Smoothness is the enum value (1 = Coarse, 2 = Nice, 3 = Smooth) - no slider-space conversion needed.
    const [bondSmoothness, setBondSmoothness] = useState<number>(
        molecule ? molecule.defaultBondOptions.smoothness : representation.bondOptions.smoothness
    );

    useEffect(() => {
        if ([bondSmoothness, bondWidth, atomRadiusBondRatio, showAniso, showOrtep, showHs].some(item => item === null)) {
            return;
        }

        if (
            bondWidth !== (molecule ? molecule.defaultBondOptions.width : representation.bondOptions.width) ||
            atomRadiusBondRatio !==
                (molecule ? molecule.defaultBondOptions.atomRadiusBondRatio : representation.bondOptions.atomRadiusBondRatio) ||
            showAniso !== (molecule ? molecule.defaultBondOptions.showAniso : representation.bondOptions.showAniso) ||
            showOrtep !== (molecule ? molecule.defaultBondOptions.showOrtep : representation.bondOptions.showOrtep) ||
            showHs !== (molecule ? molecule.defaultBondOptions.showHs : representation.bondOptions.showHs) ||
            showBasePairHBonds !== (options.showBasePairHBonds !== false) ||
            dashedCovalentLinks !== (options.dashedCovalentLinks !== false) ||
            showCisPeptides !== (options.showCisPeptides !== false) ||
            bondSmoothness !== (molecule ? molecule.defaultBondOptions.smoothness : representation.bondOptions.smoothness)
        ) {
            let representations: MoleculeRepresentation[];
            const bondOptions = {
                width: bondWidth,
                atomRadiusBondRatio: atomRadiusBondRatio,
                showAniso: showAniso,
                showOrtep: showOrtep,
                showHs: true,
                smoothness: bondSmoothness,
                showBasePairHBonds,
                dashedCovalentLinks,
                showCisPeptides,
            };
            if (props.molecule) {
                representations = props.molecule.representations.filter(
                    representation =>
                        representation.useDefaultBondOptions &&
                        representation.visible &&
                        ["CBs", "CAs", "ligands"].includes(representation.style)
                );

                props.molecule.defaultBondOptions = bondOptions;
            } else {
                representations = [representation];
                representation.bondOptions = bondOptions;
            }

            representations.forEach(rep => {
                if (rep.visible) {
                    rep.redraw();
                }
            });
        }
    }, [bondSmoothness, bondWidth, atomRadiusBondRatio, showAniso, showOrtep, showHs, showBasePairHBonds, dashedCovalentLinks, showCisPeptides]);

    return (
        <MoorhenStack card>
            <MoorhenSlider
                sliderTitle="Bond width"
                value={bondWidth}
                setValue={value => setBondWidth(value)}
                showLabels={false}
                stepButtons={0.1}
                minVal={0.05}
                maxVal={0.5}
                scale="linear"
                decimalPlaces={2}
            />
            <MoorhenSlider
                sliderTitle="Radius-Bond ratio"
                value={atomRadiusBondRatio}
                setValue={value => setAtomRadiusBondRatio(value)}
                showLabels={false}
                stepButtons={0.1}
                minVal={1.0}
                maxVal={3.5}
                scale="linear"
                decimalPlaces={2}
            />
            <MoorhenToggle type="switch" checked={showAniso} onChange={() => setShowAniso(prev => !prev)} label="Show Thermal ellipsoids" />
            <MoorhenToggle type="switch" checked={showOrtep} onChange={() => setShowOrtep(prev => !prev)} label="Ortep style" />
            {/* <MoorhenToggle type="switch" checked={showHs} onChange={() => setShowHs(prev => !prev)} label="Show Hs" /> */}
            {/* The file's links and Coot's markup, as Coot draws them by default (utils/bonds/linkBonds.ts, cisPeptides.ts) */}
            <MoorhenToggle type="switch" checked={showBasePairHBonds} onChange={() => setShowBasePairHBonds(prev => !prev)} label="Show base-pair H-bonds" />
            <MoorhenToggle type="switch" checked={dashedCovalentLinks} onChange={() => setDashedCovalentLinks(prev => !prev)} label="Draw covalent links dashed" />
            <MoorhenToggle type="switch" checked={showCisPeptides} onChange={() => setShowCisPeptides(prev => !prev)} label="Show cis-peptide markup" />
            <BondQualityRadios
                value={bondSmoothness}
                onChange={setBondSmoothness}
                name={`bond-quality-${molecule?.uniqueId ?? representation.uniqueId}`}
            />
        </MoorhenStack>
    );
};

const SurfaceSettingsPanel = (props: MoleculeSettingPanelProps) => {
    const { molecule, representation } = props;
    const [surfaceSigma, setSurfaceSigma] = useState<number>(
        molecule ? molecule.gaussianSurfaceSettings.sigma : representation.gaussianSurfaceSettings.sigma
    );
    const [surfaceLevel, setSurfaceLevel] = useState<number>(
        molecule ? molecule.gaussianSurfaceSettings.countourLevel : representation.gaussianSurfaceSettings.countourLevel
    );
    const [surfaceRadius, setSurfaceRadius] = useState<number>(
        molecule ? molecule.gaussianSurfaceSettings.boxRadius : representation.gaussianSurfaceSettings.boxRadius
    );
    const [surfaceGridScale, setSurfaceGridScale] = useState<number>(
        molecule ? molecule.gaussianSurfaceSettings.gridScale : representation.gaussianSurfaceSettings.gridScale
    );
    const [surfaceBFactor, setSurfaceBFactor] = useState<number>(
        molecule ? molecule.gaussianSurfaceSettings.bFactor : representation.gaussianSurfaceSettings.bFactor
    );

    useEffect(() => {
        if ([surfaceSigma, surfaceLevel, surfaceRadius, surfaceGridScale, surfaceBFactor].some(item => item === null)) {
            return;
        }

        if (
            surfaceSigma !== (molecule ? molecule.gaussianSurfaceSettings.sigma : representation.gaussianSurfaceSettings.sigma) ||
            surfaceLevel !==
                (molecule ? molecule.gaussianSurfaceSettings.countourLevel : representation.gaussianSurfaceSettings.countourLevel) ||
            surfaceRadius !== (molecule ? molecule.gaussianSurfaceSettings.boxRadius : representation.gaussianSurfaceSettings.boxRadius) ||
            surfaceGridScale !==
                (molecule ? molecule.gaussianSurfaceSettings.gridScale : representation.gaussianSurfaceSettings.gridScale) ||
            surfaceBFactor !== (molecule ? molecule.gaussianSurfaceSettings.bFactor : representation.gaussianSurfaceSettings.bFactor)
        ) {
            const gaussianSurfaceSettings = {
                sigma: surfaceSigma,
                countourLevel: surfaceLevel,
                boxRadius: surfaceRadius,
                gridScale: surfaceGridScale,
                bFactor: surfaceBFactor,
            };

            let representations: MoleculeRepresentation[];
            if (props.molecule) {
                representations = props.molecule.representations.filter(
                    representation => representation.visible && representation.style === "gaussian"
                );
                molecule.gaussianSurfaceSettings = gaussianSurfaceSettings;
            } else {
                representations = [representation];
                representation.gaussianSurfaceSettings = gaussianSurfaceSettings;
            }

            representations.forEach(rep => {
                if (rep.visible) {
                    rep.redraw();
                }
            });
        }
    }, [surfaceSigma, surfaceLevel, surfaceRadius, surfaceGridScale, surfaceBFactor]);

    return (
        <MoorhenStack card>
            <MoorhenSlider
                sliderTitle="Gauss. Surf. Sigma"
                value={surfaceSigma}
                setValue={value => setSurfaceSigma(value)}
                showLabels={false}
                stepButtons={1}
                minVal={0.01}
                maxVal={10}
                scale="linear"
                decimalPlaces={1}
            />
            <MoorhenSlider
                sliderTitle="Gauss. Surf. Contour Level"
                value={surfaceLevel}
                setValue={value => setSurfaceLevel(value)}
                showLabels={false}
                minVal={0.01}
                maxVal={10}
                scale="linear"
                decimalPlaces={1}
            />
            <MoorhenSlider
                sliderTitle="Gauss. Surf. Box Radius"
                value={surfaceRadius}
                setValue={value => setSurfaceRadius(value)}
                showLabels={false}
                minVal={0.01}
                maxVal={10}
                scale="linear"
                decimalPlaces={1}
            />
            <MoorhenSlider
                sliderTitle="Gauss. Surf. Grid Scale"
                value={surfaceGridScale}
                setValue={value => setSurfaceGridScale(value)}
                showLabels={false}
                stepButtons={0.1}
                minVal={0.01}
                maxVal={1.5}
                scale="linear"
                decimalPlaces={2}
            />
            <MoorhenSlider
                sliderTitle="Gauss. Surf. B-Factor"
                value={surfaceBFactor}
                setValue={value => setSurfaceBFactor(value)}
                showLabels={false}
                stepButtons={1}
                minVal={0}
                maxVal={100}
                scale="linear"
                decimalPlaces={0}
            />
        </MoorhenStack>
    );
};

export const SymmetrySettingsPanel = (props: {
    symmetryRadius: number;
    setSymmetryRadius: React.Dispatch<React.SetStateAction<number>>;
    molecule: moorhen.Molecule;
}) => {
    const [symmetryOn, setSymmetryOn] = useState<boolean>(props.molecule.symmetryOn);
    const [biomolOn, setBiomolOn] = useState<boolean>(props.molecule.biomolOn);
    const [showUnitCell, setShowUnitCell] = useState<boolean>(props.molecule.unitCellRepresentation?.visible);
    const dispatch = useDispatch();

    const { symmetryRadius, setSymmetryRadius } = props;

    useEffect(() => {
        if (props.molecule.symmetryOn !== symmetryOn) {
            props.molecule.toggleSymmetry();
        }
    }, [symmetryOn]);

    useEffect(() => {
        if (props.molecule.biomolOn !== biomolOn) {
            props.molecule.toggleBiomolecule();
        }
    }, [biomolOn]);

    useEffect(() => {
        if (showUnitCell) {
            props.molecule.drawUnitCell();
        } else {
            props.molecule.clearBuffersOfStyle("unitCell");
            dispatch(setRequestDrawScene(true));
        }
    }, [showUnitCell]);

    const assemblies = props.molecule.gemmiStructure.assemblies;
    let showAssemblies = false;
    for (let i = 0; i < assemblies.size(); i++) {
        const assembly = assemblies.get(i);
        const generators = assembly.generators;
        const n_gen = generators.size();
        let n_tot_op = 0;
        for (let i_gen = 0; i_gen < n_gen; i_gen++) {
            const gen = generators.get(i_gen);
            const operators = gen.operators;
            const n_op = operators.size();
            n_tot_op += n_op;
            gen.delete();
            operators.delete();
        }
        assembly.delete();
        generators.delete();

        if (n_tot_op === 60) {
            showAssemblies = true;
            break;
        }
    }
    assemblies.delete();

    return (
        <MoorhenStack gap={"0.5rem"} addMargin>
            <MoorhenToggle
                type="switch"
                checked={showUnitCell}
                onChange={() => {
                    setShowUnitCell(!showUnitCell);
                }}
                label="Show unit cell"
            />
            <MoorhenToggle
                type="switch"
                checked={symmetryOn}
                onChange={() => {
                    if (biomolOn && !symmetryOn) setBiomolOn(false);
                    setSymmetryOn(!symmetryOn);
                }}
                label="Show symmetry mates"
            />
            {showAssemblies && (
                <MoorhenToggle
                    type="switch"
                    checked={biomolOn}
                    onChange={() => {
                        if (symmetryOn && !biomolOn) setSymmetryOn(false);
                        setBiomolOn(!biomolOn);
                    }}
                    label="Show biomolecule"
                />
            )}
            <MoorhenSlider
                isDisabled={!symmetryOn}
                sliderTitle="Symmetry Radius"
                value={symmetryRadius}
                setValue={value => setSymmetryRadius(value)}
                showLabels={false}
                stepButtons={5}
                minVal={0.01}
                maxVal={100}
                scale="linear"
                decimalPlaces={0}
            />
        </MoorhenStack>
    );
};

export const RibbonSettingsPanel = (props: MoleculeSettingPanelProps) => {
    const { molecule, representation } = props;

    const [ribbonCoilThickness, setRibbonCoilThickness] = useState<number>(
        molecule ? molecule.defaultM2tParams.ribbonStyleCoilThickness : representation.m2tParams.ribbonStyleCoilThickness
    );
    const [ribbonHelixWidth, setRibbonHelixWidth] = useState<number>(
        molecule ? molecule.defaultM2tParams.ribbonStyleHelixWidth : representation.m2tParams.ribbonStyleHelixWidth
    );
    const [ribbonStrandWidth, setRibbonStrandWidth] = useState<number>(
        molecule ? molecule.defaultM2tParams.ribbonStyleStrandWidth : representation.m2tParams.ribbonStyleStrandWidth
    );
    const [ribbonArrowWidth, setRibbonArrowWidth] = useState<number>(
        molecule ? molecule.defaultM2tParams.ribbonStyleArrowWidth : representation.m2tParams.ribbonStyleArrowWidth
    );
    const [ribbonDNARNAWidth, setRibbonDNARNAWidth] = useState<number>(
        molecule ? molecule.defaultM2tParams.ribbonStyleDNARNAWidth : representation.m2tParams.ribbonStyleDNARNAWidth
    );
    const [ribbonAxialSampling, setRibbonAxialSampling] = useState<number>(
        molecule ? molecule.defaultM2tParams.ribbonStyleAxialSampling : representation.m2tParams.ribbonStyleAxialSampling
    );
    const [nucleotideRibbonStyle, setNucleotideRibbonStyle] = useState<NucleotideBaseStyle>(
        molecule ? molecule.defaultM2tParams.nucleotideRibbonStyle : representation.m2tParams.nucleotideRibbonStyle
    );
    const [dishStyleAngularSampling, setDishStyleAngularSampling] = useState<number>(
        molecule ? molecule.defaultM2tParams.dishStyleAngularSampling : representation.m2tParams.dishStyleAngularSampling
    );
    const [ssUsageScheme, setSsUsageScheme] = useState<number>(
        molecule ? molecule.defaultM2tParams.ssUsageScheme : representation.m2tParams.ssUsageScheme
    );
    // Off only where the parameters say so: an older session does not mention it
    const [helix310AndPi, setHelix310AndPi] = useState<boolean>(
        (molecule ? molecule.defaultM2tParams : representation.m2tParams).ribbonStyle310AndPiAsHelix !== false
    );
    const [ribbonLook, setRibbonLook] = useState<RibbonLook>(() =>
        ribbonLookOf(molecule ? molecule.defaultM2tParams : representation.m2tParams)
    );
    const changeLook = useCallback((changes: Partial<RibbonLook>) => setRibbonLook(look => ({ ...look, ...changes })), []);

    useEffect(() => {
        if (
            [
                nucleotideRibbonStyle,
                ribbonArrowWidth,
                ribbonAxialSampling,
                ribbonCoilThickness,
                ribbonDNARNAWidth,
                ribbonHelixWidth,
                ribbonStrandWidth,
                dishStyleAngularSampling,
            ].some(item => item === null)
        ) {
            return;
        }

        if (
            nucleotideRibbonStyle !==
                (molecule ? molecule.defaultM2tParams.nucleotideRibbonStyle : representation.m2tParams.nucleotideRibbonStyle) ||
            ribbonArrowWidth !==
                (molecule ? molecule.defaultM2tParams.ribbonStyleArrowWidth : representation.m2tParams.ribbonStyleArrowWidth) ||
            ribbonAxialSampling !==
                (molecule ? molecule.defaultM2tParams.ribbonStyleAxialSampling : representation.m2tParams.ribbonStyleAxialSampling) ||
            ribbonCoilThickness !==
                (molecule ? molecule.defaultM2tParams.ribbonStyleCoilThickness : representation.m2tParams.ribbonStyleCoilThickness) ||
            ribbonDNARNAWidth !==
                (molecule ? molecule.defaultM2tParams.ribbonStyleDNARNAWidth : representation.m2tParams.ribbonStyleDNARNAWidth) ||
            ribbonHelixWidth !==
                (molecule ? molecule.defaultM2tParams.ribbonStyleHelixWidth : representation.m2tParams.ribbonStyleHelixWidth) ||
            ribbonStrandWidth !==
                (molecule ? molecule.defaultM2tParams.ribbonStyleStrandWidth : representation.m2tParams.ribbonStyleStrandWidth) ||
            dishStyleAngularSampling !==
                (molecule ? molecule.defaultM2tParams.dishStyleAngularSampling : representation.m2tParams.dishStyleAngularSampling) ||
            ssUsageScheme !== (molecule ? molecule.defaultM2tParams.ssUsageScheme : representation.m2tParams.ssUsageScheme) ||
            helix310AndPi !== ((molecule ? molecule.defaultM2tParams : representation.m2tParams).ribbonStyle310AndPiAsHelix !== false) ||
            RIBBON_LOOK_KEYS.some(
                key => ribbonLook[key] !== ribbonLookOf(molecule ? molecule.defaultM2tParams : representation.m2tParams)[key]
            )
        ) {
            const otherParams = molecule ? { ...molecule.defaultM2tParams } : { ...representation.m2tParams };
            const M2tParams = {
                ...otherParams,
                ribbonStyleArrowWidth: ribbonArrowWidth,
                ribbonStyleAxialSampling: ribbonAxialSampling,
                ribbonStyleCoilThickness: ribbonCoilThickness,
                ribbonStyleDNARNAWidth: ribbonDNARNAWidth,
                ribbonStyleHelixWidth: ribbonHelixWidth,
                ribbonStyleStrandWidth: ribbonStrandWidth,
                nucleotideRibbonStyle: nucleotideRibbonStyle,
                dishStyleAngularSampling: dishStyleAngularSampling,
                ssUsageScheme: ssUsageScheme,
                ribbonStyle310AndPiAsHelix: helix310AndPi,
                ...ribbonLook,
            };

            let representations: MoleculeRepresentation[];
            if (props.molecule) {
                representations = props.molecule.representations.filter(
                    representation => representation.useDefaultM2tParams && representation.visible && representation.style === "CRs"
                );

                molecule.defaultM2tParams = M2tParams;
            } else {
                representations = [representation];
                representation.m2tParams = M2tParams;
            }

            representations.forEach(rep => {
                if (rep.visible) {
                    rep.redraw();
                }
            });
        }
    }, [
        ribbonArrowWidth,
        ribbonAxialSampling,
        ribbonCoilThickness,
        ribbonDNARNAWidth,
        ribbonHelixWidth,
        ribbonStrandWidth,
        nucleotideRibbonStyle,
        dishStyleAngularSampling,
        ssUsageScheme,
        helix310AndPi,
        ribbonLook,
    ]);

    return (
        <MoorhenStack card>
            <MoorhenSlider
                sliderTitle="Ribbon Coil Thickness"
                value={ribbonCoilThickness}
                setValue={value => setRibbonCoilThickness(value)}
                showLabels={false}
                stepButtons={0.1}
                minVal={0.01}
                maxVal={2}
                scale="linear"
                decimalPlaces={2}
            />
            <MoorhenSlider
                sliderTitle="Ribbon Helix Width"
                value={ribbonHelixWidth}
                setValue={value => setRibbonHelixWidth(value)}
                showLabels={false}
                stepButtons={0.1}
                minVal={0.01}
                maxVal={3}
                scale="linear"
                decimalPlaces={2}
            />
            <MoorhenSlider
                sliderTitle="Ribbon Strand Width"
                value={ribbonStrandWidth}
                setValue={value => setRibbonStrandWidth(value)}
                showLabels={false}
                stepButtons={0.1}
                minVal={0.01}
                maxVal={3}
                scale="linear"
                decimalPlaces={2}
            />
            <MoorhenSlider
                sliderTitle="Ribbon Arrow Width"
                value={ribbonArrowWidth}
                setValue={value => setRibbonArrowWidth(value)}
                showLabels={false}
                stepButtons={0.1}
                minVal={0.01}
                maxVal={3}
                scale="linear"
                decimalPlaces={2}
            />
            <MoorhenSlider
                sliderTitle="Ribbon Nucleotides Width"
                value={ribbonDNARNAWidth}
                setValue={value => setRibbonDNARNAWidth(value)}
                showLabels={false}
                stepButtons={0.1}
                minVal={0.01}
                maxVal={3}
                scale="linear"
                decimalPlaces={2}
            />
            <MoorhenSlider
                sliderTitle="Ribbon Axial Sampling"
                value={ribbonAxialSampling}
                setValue={value => setRibbonAxialSampling(value)}
                showLabels={false}
                stepButtons={1}
                minVal={0}
                maxVal={15}
                scale="linear"
                decimalPlaces={0}
            />
            <MoorhenSlider
                sliderTitle="Nucl. Dish Angular Sampling"
                value={dishStyleAngularSampling}
                setValue={value => setDishStyleAngularSampling(value)}
                showLabels={false}
                stepButtons={1}
                minVal={1}
                maxVal={64}
                scale="linear"
                decimalPlaces={0}
            />

            <MoorhenSelect
                label={"Secondary structure method"}
                value={ssUsageScheme}
                onChange={evt => setSsUsageScheme(parseInt(evt.target.value))}
            >
                <option value={SS_USAGE_MOORHEN}>Calculate secondary structure</option>
                <option value={SS_USAGE_CALCULATED}>Calculate secondary structure (Coot)</option>
                <option value={SS_USAGE_HEADER}>Use header</option>
                <option value={SS_USAGE_NONE}>None</option>
            </MoorhenSelect>
            <MoorhenToggle
                type="switch"
                label="3-10 and π helices as helix"
                checked={helix310AndPi}
                onChange={() => setHelix310AndPi(prev => !prev)}
                disabled={ssUsageScheme !== SS_USAGE_MOORHEN}
                tooltip="Draw 3-10 and π helices as helix ribbons. Switched off, only α-helices are, and the others are drawn as coil."
                disabledTooltip={ssUsageScheme !== SS_USAGE_MOORHEN && "Only for the secondary structure Moorhen calculates."}
            />
            <MoorhenSelect
                label="Nucleotide ribbon style"
                value={nucleotideRibbonStyle}
                onChange={evt => setNucleotideRibbonStyle(evt.target.value as NucleotideBaseStyle)}
            >
                <option value={"StickBases"}>Sticks</option>
                <option value={"DishyBases"}>Dishes</option>
                <option value={"BaseBlocks"}>Blocks</option>
                <option value={"BaseFill"}>Ring fill (for bonds)</option>
                <option value={"None"}>None</option>
            </MoorhenSelect>
            <MoorhenSelect
                label="Helix cross section"
                value={ribbonLook.ribbonStyleHelixShape}
                onChange={evt => changeLook({ ribbonStyleHelixShape: evt.target.value as RibbonShape })}
            >
                <option value={"rounded"}>Rounded</option>
                <option value={"square"}>Square edges</option>
                <option value={"piped"}>Piped edges</option>
            </MoorhenSelect>
            <MoorhenSelect
                label="Strand cross section"
                value={ribbonLook.ribbonStyleStrandShape}
                onChange={evt => changeLook({ ribbonStyleStrandShape: evt.target.value as RibbonShape })}
            >
                <option value={"rounded"}>Rounded</option>
                <option value={"square"}>Square edges</option>
                <option value={"piped"}>Piped edges</option>
            </MoorhenSelect>
            <OptionalRibbonColour
                label="Colour inside of helices"
                lookKey="ribbonStyleHelixInsideColour"
                value={ribbonLook.ribbonStyleHelixInsideColour}
                initial="#e6e6e6"
                onChange={changeLook}
            />
            <OptionalRibbonColour
                label="Colour edges of helices"
                lookKey="ribbonStyleHelixEdgeColour"
                value={ribbonLook.ribbonStyleHelixEdgeColour}
                initial="#333333"
                onChange={changeLook}
            />
            <OptionalRibbonColour
                label="Colour edges of strands"
                lookKey="ribbonStyleStrandEdgeColour"
                value={ribbonLook.ribbonStyleStrandEdgeColour}
                initial="#333333"
                onChange={changeLook}
            />
        </MoorhenStack>
    );
};

/**
 * Where a "Worm"'s radii come from (see wormRadii.ts): each residue's B-factor, scaled, or one
 * radius for all; or radii set through the API, which can only be kept or replaced here. And how
 * finely it is drawn, along and around. Sets the representation's wormOptions, which the dialog
 * applies.
 */
export const WormSettingsPanel = (props: { representation: MoleculeRepresentation }) => {
    const { representation } = props;
    const [options, setOptions] = useState<wormOptions>(() => ({ ...representation.wormOptions }));
    const hasCustomRadii = (representation.wormOptions.residueRadii?.length ?? 0) > 0;

    const change = (changes: Partial<wormOptions>) => {
        const next = { ...options, ...changes };
        setOptions(next);
        representation.wormOptions = next;
    };

    return (
        <MoorhenStack card>
            <MoorhenSelect
                label="Worm radius"
                value={options.radiusSource}
                onChange={evt => change({ radiusSource: evt.target.value as WormRadiusSource })}
            >
                <option value="b-factor">Scaled by B-factor</option>
                <option value="uniform">Uniform</option>
                {hasCustomRadii && <option value="custom">Custom</option>}
            </MoorhenSelect>
            {options.radiusSource === "b-factor" && (
                <MoorhenSlider
                    sliderTitle="Radius per B (Å per Å²)"
                    value={options.bFactorScale}
                    setValue={value => change({ bFactorScale: value })}
                    showLabels={false}
                    stepButtons={0.005}
                    minVal={0.005}
                    maxVal={0.2}
                    scale="linear"
                    decimalPlaces={3}
                />
            )}
            {options.radiusSource === "uniform" && (
                <MoorhenSlider
                    sliderTitle="Radius (Å)"
                    value={options.uniformRadius}
                    setValue={value => change({ uniformRadius: value })}
                    showLabels={false}
                    stepButtons={0.1}
                    minVal={0.1}
                    maxVal={5}
                    scale="linear"
                    decimalPlaces={2}
                />
            )}
            <MoorhenSlider
                sliderTitle="Axial sampling (steps per residue)"
                value={options.axialSampling}
                setValue={value => change({ axialSampling: Math.round(value) })}
                showLabels={false}
                stepButtons={1}
                minVal={1}
                maxVal={24}
                scale="linear"
                decimalPlaces={0}
            />
            <MoorhenSlider
                sliderTitle="Angular sampling (sides)"
                value={options.angularSampling}
                setValue={value => change({ angularSampling: Math.round(value) })}
                showLabels={false}
                stepButtons={1}
                minVal={3}
                maxVal={32}
                scale="linear"
                decimalPlaces={0}
            />
        </MoorhenStack>
    );
};

/**
 * The probe radius and atom radius multiplier of the M2T surfaces. `surfaceStyle`, when given, is
 * the surface being set up: a van der Waals surface has no probe, so then only the multiplier.
 */
export const MolSurfSettingsPanel = (props: MoleculeSettingPanelProps & { surfaceStyle?: moorhen.RepresentationStyles }) => {
    const { molecule, representation } = props;
    const [surfaceStyleProbeRadius, setSurfaceStyleProbeRadius] = useState<number>(
        molecule ? molecule.defaultM2tParams.surfaceStyleProbeRadius : representation.m2tParams.surfaceStyleProbeRadius
    );
    const [ballsStyleRadiusMultiplier, setBallsStyleRadiusMultiplier] = useState<number>(
        molecule ? molecule.defaultM2tParams.ballsStyleRadiusMultiplier : representation.m2tParams.ballsStyleRadiusMultiplier
    );

    useEffect(() => {
        if ([surfaceStyleProbeRadius, ballsStyleRadiusMultiplier].some(item => item === null)) {
            return;
        }

        if (
            surfaceStyleProbeRadius !==
                (molecule ? molecule.defaultM2tParams.surfaceStyleProbeRadius : representation.m2tParams.surfaceStyleProbeRadius) ||
            ballsStyleRadiusMultiplier !==
                (molecule ? molecule.defaultM2tParams.ballsStyleRadiusMultiplier : representation.m2tParams.ballsStyleRadiusMultiplier)
        ) {
            const otherParams = molecule ? { ...molecule.defaultM2tParams } : { ...representation.m2tParams };
            const M2tParams = {
                ...otherParams,
                surfaceStyleProbeRadius: surfaceStyleProbeRadius,
                ballsStyleRadiusMultiplier: ballsStyleRadiusMultiplier,
            };

            let representations: MoleculeRepresentation[];
            if (props.molecule) {
                representations = props.molecule.representations.filter(
                    representation =>
                        representation.useDefaultM2tParams &&
                        representation.visible &&
                        M2T_SURFACE_REPRESENTATIONS.includes(representation.style)
                );

                molecule.defaultM2tParams = M2tParams;
            } else {
                representations = [representation];
                representation.m2tParams = M2tParams;
            }
            representations.forEach(rep => {
                if (rep.visible) {
                    rep.redraw();
                }
            });
        }
    }, [surfaceStyleProbeRadius, ballsStyleRadiusMultiplier]);

    return (
        <MoorhenStack card>
            {props.surfaceStyle !== "VdWSurface" && (
                <MoorhenSlider
                    sliderTitle="Mol. Surf. Probe Radius"
                    value={surfaceStyleProbeRadius}
                    setValue={value => setSurfaceStyleProbeRadius(value)}
                    showLabels={false}
                    stepButtons={0.1}
                    minVal={0.01}
                    maxVal={3}
                    scale="linear"
                    decimalPlaces={2}
                />
            )}
            <MoorhenSlider
                sliderTitle="Mol. Surf. Radius Multiplier"
                value={ballsStyleRadiusMultiplier}
                setValue={value => setBallsStyleRadiusMultiplier(value)}
                showLabels={false}
                stepButtons={0.1}
                minVal={0.01}
                maxVal={3}
                scale="linear"
                decimalPlaces={2}
            />
        </MoorhenStack>
    );
};

const CylinderSettingsPanel = (props: MoleculeSettingPanelProps) => {
    const { molecule, representation } = props;

    const [cylindersStyleAngularSampling, setCylindersStyleAngularSampling] = useState<number>(
        props.molecule.defaultM2tParams.cylindersStyleAngularSampling
    );
    const [cylindersStyleCylinderRadius, setCylindersStyleCylinderRadius] = useState<number>(
        props.molecule.defaultM2tParams.cylindersStyleCylinderRadius
    );
    const [cylindersStyleBallRadius, setCylindersStyleBallRadius] = useState<number>(
        props.molecule.defaultM2tParams.cylindersStyleBallRadius
    );

    // useEffect(() => {
    //     if ([cylindersStyleAngularSampling, cylindersStyleBallRadius, cylindersStyleCylinderRadius].some(item => item === null)) {
    //         return;
    //     }

    //     const representations = props.molecule.representations.filter(
    //         representation => representation.useDefaultM2tParams && representation.visible && representation.style === "CRs"
    //     );

    //     const needsRedraw =
    //         props.molecule.defaultM2tParams.cylindersStyleAngularSampling !== cylindersStyleAngularSampling ||
    //         props.molecule.defaultM2tParams.cylindersStyleBallRadius !== cylindersStyleBallRadius ||
    //         props.molecule.defaultM2tParams.cylindersStyleCylinderRadius !== cylindersStyleCylinderRadius ||

    //     if (needsRedraw) {
    //         props.molecule.defaultM2tParams = {
    //             ...props.molecule.defaultM2tParams,
    //             cylindersStyleAngularSampling: cylindersStyleAngularSampling,
    //             cylindersStyleBallRadius: cylindersStyleBallRadius,
    //             cylindersStyleCylinderRadius: cylindersStyleCylinderRadius,
    //         };
    //     }

    //     if (isVisible && representations.length > 0 && needsRedraw) {
    //         isDirty.current = true;
    //         if (!busyRedrawing.current) {
    //             redrawMolIfDirty(representations.map(representation => representation.uniqueId));
    //         }
    //     }
    // }, [cylindersStyleAngularSampling, cylindersStyleBallRadius, cylindersStyleCylinderRadius]);

    return (
        <MoorhenStack card>
            <MoorhenSlider
                sliderTitle="Cylinder Angular Sampling"
                value={cylindersStyleAngularSampling}
                setValue={setCylindersStyleAngularSampling}
                showLabels={false}
                stepButtons={1}
                minVal={0.01}
                maxVal={10}
                scale="linear"
                decimalPlaces={0}
            />
            <MoorhenSlider
                sliderTitle="Cylinder Radius"
                value={cylindersStyleCylinderRadius}
                setValue={setCylindersStyleCylinderRadius}
                showLabels={false}
                stepButtons={0.1}
                minVal={0.01}
                maxVal={3}
                scale="linear"
                decimalPlaces={2}
            />
            <MoorhenSlider
                sliderTitle="Cylinder Ball Radius"
                value={cylindersStyleBallRadius}
                setValue={setCylindersStyleBallRadius}
                showLabels={false}
                stepButtons={0.1}
                minVal={0.01}
                maxVal={3}
                scale="linear"
                decimalPlaces={2}
            />
        </MoorhenStack>
    );
};

export const ResidueEnvironmentSettingsPanel = (props: MoleculeSettingPanelProps) => {
    const { molecule, representation } = props;

    const [maxDist, setMaxDist] = useState<number>(
        molecule ? molecule.defaultResidueEnvironmentOptions.maxDist : representation.residueEnvironmentOptions.maxDist
    );
    const [labelled, setLabelled] = useState<boolean>(
        molecule ? molecule.defaultResidueEnvironmentOptions.labelled : representation.residueEnvironmentOptions.labelled
    );
    const [showHBonds, setShowHBonds] = useState<boolean>(
        molecule ? molecule.defaultResidueEnvironmentOptions.showHBonds : representation.residueEnvironmentOptions.showHBonds
    );
    const [showContacts, setShowContacts] = useState<boolean>(
        molecule ? molecule.defaultResidueEnvironmentOptions.showContacts : representation.residueEnvironmentOptions.showContacts
    );

    useEffect(() => {
        const updateEnvironment = async () => {
            if ([maxDist, labelled, showHBonds, showContacts].some(item => item === null)) {
                return;
            }

            if (
                maxDist !==
                    (molecule ? molecule.defaultResidueEnvironmentOptions.maxDist : representation.residueEnvironmentOptions.maxDist) ||
                labelled !==
                    (molecule ? molecule.defaultResidueEnvironmentOptions.labelled : representation.residueEnvironmentOptions.labelled) ||
                showHBonds !==
                    (molecule
                        ? molecule.defaultResidueEnvironmentOptions.showHBonds
                        : representation.residueEnvironmentOptions.showHBonds) ||
                showContacts !==
                    (molecule
                        ? molecule.defaultResidueEnvironmentOptions.showContacts
                        : representation.residueEnvironmentOptions.showContacts)
            ) {
                let representations: MoleculeRepresentation[];
                const otherSettings = molecule
                    ? { ...molecule.defaultResidueEnvironmentOptions }
                    : { ...representation.residueEnvironmentOptions };
                const residueEnvironmentOptions = {
                    ...otherSettings,
                    maxDist: maxDist,
                    labelled: labelled,
                    showHBonds: showHBonds,
                    showContacts: showContacts,
                };
                if (props.molecule) {
                    representations = props.molecule.representations.filter(
                        representation =>
                            representation.useDefaultResidueEnvironmentOptions &&
                            representation.visible &&
                            representation.style === "residue_environment"
                    );

                    props.molecule.defaultResidueEnvironmentOptions = residueEnvironmentOptions;
                    props.molecule.environmentRepresentation.residueEnvironmentOptions = residueEnvironmentOptions;
                } else {
                    representations = [representation];
                    representation.residueEnvironmentOptions = residueEnvironmentOptions;
                }

                await props.molecule.drawEnvironment();
            }
        };

        updateEnvironment();
    }, [maxDist, labelled, showHBonds, showContacts, molecule, representation]);

    return (
        <MoorhenStack>
            <MoorhenToggle type="switch" checked={labelled} onChange={() => setLabelled(prev => !prev)} label="Show labels" />
            <MoorhenToggle type="switch" checked={showHBonds} onChange={() => setShowHBonds(prev => !prev)} label="Show H bonds" />
            <MoorhenToggle type="switch" checked={showContacts} onChange={() => setShowContacts(prev => !prev)} label="Show contacts" />
            <MoorhenSlider
                sliderTitle="Max Distance"
                value={maxDist}
                setValue={value => setMaxDist(value)}
                showLabels={false}
                stepButtons={0.5}
                minVal={2}
                maxVal={4.5}
                scale="linear"
                decimalPlaces={2}
            />
        </MoorhenStack>
    );
};

export const MoorhenMoleculeRepresentationSettingsCard = (props: { molecule: moorhen.Molecule }) => {
    return (
        <MoorhenStack direction="vertical" style={{ overflowY: "auto", maxHeight: "80vh" }}>
            <BondSettingsPanel molecule={props.molecule} />
            <SurfaceSettingsPanel molecule={props.molecule} />
            {/* <SymmetrySettingsPanel {...props.symmetrySettingsProps} molecule={props.molecule} /> */}
            {/* <ResidueEnvironmentSettingsPanel molecule={props.molecule} /> */}
            <RibbonSettingsPanel molecule={props.molecule} />
            <MolSurfSettingsPanel molecule={props.molecule} />
            {/* <CylinderSettingsPanel molecule={props.molecule}  /> */}
        </MoorhenStack>
    );
};
