import { useSelector } from "react-redux";
import { memo, useCallback, useEffect, useMemo, useReducer, useRef, useState } from "react";
import { ResidueRangeSelector } from "@/components/inputs/ResidueRange";
import { useCommandCentre } from "../../../InstanceManager";
import { usePersistentState } from "../../../store/menusSlice";
import { moorhen } from "../../../types/moorhen";
import { ColourRule, ColourRulePropertyType, ColourRuleSelectionType } from "../../../utils/MoorhenColourRule";
import { DEFAULT_CHAIN_COLOURS_PALETTE, chainColourRule, moleculeChainColours } from "../../../utils/chainColours";
import { COLOUR_PALETTES } from "../../../utils/colourPalettes";
import { getMultiColourRuleArgs, hexToRGBA, rgbaToHex } from "../../../utils/utils";
import { MoorhenButton, MoorhenColourPicker, MoorhenColourStrip, MoorhenSelect, MoorhenToggle } from "../../inputs";
import { MoorhenCidInputForm } from "../../inputs/Cid/MoorhenCidInputForm";
import { MoorhenChainSelect } from "../../inputs/Selector/MoorhenChainSelect";
import { MoorhenInfoCard, MoorhenStack } from "../../interface-base";
import { MoorhenColourRuleCard } from "./ColourRuleCard";

type colourRuleChange = {
    action: "Add" | "Remove" | "Overwrite" | "MoveUp" | "MoveDown" | "Empty" | "UpdateColor" | "UpdateCid";
    item?: ColourRule;
    items?: ColourRule[];
    color?: string;
    cid?: string;
};

const itemReducer = (oldList: ColourRule[], change: colourRuleChange) => {
    if (change.action === "Add") {
        return [...oldList, change.item];
    } else if (change.action === "Remove") {
        return oldList.filter(item => item.uniqueId !== change.item.uniqueId);
    } else if (change.action === "Empty") {
        return [];
    } else if (change.action === "Overwrite") {
        return [...change.items];
    } else if (change.action === "MoveUp") {
        const itemIndex = oldList.findIndex(item => item.uniqueId === change.item.uniqueId);
        if (itemIndex === 0) {
            return oldList;
        }
        const newList = oldList.slice();
        newList[itemIndex] = oldList[itemIndex - 1];
        newList[itemIndex - 1] = change.item;
        return newList;
    } else if (change.action === "MoveDown") {
        const itemIndex = oldList.findIndex(item => item.uniqueId === change.item.uniqueId);
        if (itemIndex === oldList.length - 1) {
            return oldList;
        }
        const newList = oldList.slice();
        newList[itemIndex] = oldList[itemIndex + 1];
        newList[itemIndex + 1] = change.item;
        return newList;
    } else if (change.action === "UpdateColor") {
        const itemIndex = oldList.findIndex(item => item.uniqueId === change.item.uniqueId);
        if (itemIndex === -1) return oldList;
        // Properly clone the ColourRule instance
        const oldRule = oldList[itemIndex];
        const newRule = Object.create(Object.getPrototypeOf(oldRule));
        Object.assign(newRule, oldRule);
        newRule.color = change.color;
        const newList = [...oldList];
        newList[itemIndex] = newRule;
        return newList;
    } else if (change.action === "UpdateCid") {
        // A copy with the new selection, so the list changes and the rules are applied again.
        const itemIndex = oldList.findIndex(item => item.uniqueId === change.item.uniqueId);
        if (itemIndex === -1) return oldList;
        const oldRule = oldList[itemIndex];
        const newRule = Object.create(Object.getPrototypeOf(oldRule));
        Object.assign(newRule, oldRule);
        newRule.setCid(change.cid);
        const newList = [...oldList];
        newList[itemIndex] = newRule;
        return newList;
    }
};

const initialRuleState: ColourRule[] = [];

/**
 * The colour rules of a molecule, and a new one to add. With `cids` (the right-click wheel: a
 * selection's pieces, one residue) the first rule type is those, named by `cidsLabel`, and chosen
 * to start with; any other type can still be picked (the user, 2026-12-16: "open like now with
 * preselected residue, but also allow to switch to colour by chain, by property"). `chain` is the
 * chain offered first, for by chain and by residue range.
 */
export const MoorhenModifyColourRulesCard = memo(
    (props: { molecule: moorhen.Molecule; cids?: string[]; cidsLabel?: string; chain?: string }) => {
        const cidFormRef = useRef<HTMLInputElement>(null);
        const commandCentre = useCommandCentre();

        // "given": the cids the card was opened with
        const [ruleType, setRuleType] = useState<ColourRuleSelectionType | "property" | "chains" | "given">(
            props.cids ? "given" : "molecule"
        );
        // For a rule that colours every chain: the palette, and with it the colour each chain of the molecule will have
        // (its chains are read only when that kind of rule is chosen). Each chain's colour can be changed on the rule's card.
        const [chainPalette, setChainPalette] = useState<string>(DEFAULT_CHAIN_COLOURS_PALETTE);
        // One colour for the chains of one sequence, rather than a colour a chain
        const [sameSequenceSameColour, setSameSequenceSameColour] = useState<boolean>(false);
        const chainColours = useMemo(
            () => (ruleType === "chains" ? moleculeChainColours(props.molecule, chainPalette, sameSequenceSameColour) : []),
            [ruleType, props.molecule, chainPalette, sameSequenceSameColour]
        );
        // A bar a chain, in the order the colours' chains come: chains of one colour are side by side
        const chainBars = chainColours.flatMap(({ chains, colour }) => chains.map(chain => ({ chain, colour })));
        const [colourProperty, setColourProperty] = useState<ColourRulePropertyType>("b-factor");
        // Blue to start with, then whatever was picked last, in this card on any molecule
        const [selectedColour, setSelectedColour] = usePersistentState<string>("colour-rules-card", "colour", "#2196f3");
        const [selectedChain, setSelectedChain] = useState<string>(props.chain ?? (props.molecule.sequences[0]?.chain || ""));
        const [residuesSelectionRange, setResidueSelectionRange] = useState<[number, number]>(null);

        const [cid, setCid] = useState<string>(null);
        const [ruleList, setRuleList] = useReducer(itemReducer, initialRuleState, () => {
            return props.molecule.defaultColourRules;
        });

        const molecules = useSelector((state: moorhen.State) => state.molecules.moleculeList);
        const [reverseListOrder, setReverseListOrder] = useState<boolean>(true);

        const handleChainChange = evt => {
            setSelectedChain(evt.target.value);
        };

        const handleResidueCidChange = evt => {
            setCid(evt.target.value);
        };

        // const handleColourCircleClick = (color: string) => {
        //     try {
        //         setSelectedColour(color);
        //     } catch (err) {
        //         console.log("err", err);
        //     }
        // };

        // const handleColorChange = (color: string) => {
        //     try {
        //         setSelectedColour(color);
        //     } catch (err) {
        //         console.log("err", err);
        //     }
        // };

        useEffect(() => {
            const setIntialRules = async () => {
                if (!props.molecule) {
                    return;
                }
                if (props.molecule.defaultColourRules?.length > 0) {
                    setRuleList({ action: "Overwrite", items: props.molecule.defaultColourRules });
                }
            };

            setIntialRules();
        }, []);

        const applyRules = useCallback(async () => {
            if (props.molecule?.defaultColourRules) {
                if (
                    JSON.stringify(props.molecule.defaultColourRules.map(rule => rule.objectify())) ===
                    JSON.stringify(ruleList.map(rule => rule.objectify()))
                ) {
                    return;
                }
                props.molecule.defaultColourRules = ruleList;
                const representations = props.molecule.representations.filter(representation => representation.useDefaultColourRules);
                for (const representation of representations) {
                    if (representation.visible) {
                        // A smooth surface takes its new colours without being rebuilt.
                        if (!(await representation.recolour())) await representation.redraw();
                    } else {
                        representation.deleteBuffers();
                    }
                }
            }
        }, [ruleList, props.molecule]);

        useEffect(() => {
            applyRules();
        }, [applyRules]);

        const createRule = async () => {
            // The cids the card was opened with: createRulesForCids
            if (!props.molecule || ruleType === "given") {
                return;
            }

            let newRule: moorhen.ColourRule;
            if (ruleType === "chains") {
                // One rule for every chain, each in its colour (utils/chainColours.ts)
                if (chainColours.length > 0) newRule = chainColourRule(props.molecule, chainColours);
                else console.warn("No chains to colour in this molecule");
            } else if (ruleType !== "property") {
                let cidLabel: string;
                switch (ruleType) {
                    case "molecule":
                        cidLabel = "//*";
                        break;
                    case "chain":
                        cidLabel = `//${selectedChain}`;
                        break;
                    case "cid":
                        cidLabel = cid;
                        break;
                    case "residue-range":
                        let range =
                            residuesSelectionRange[0] < residuesSelectionRange[1]
                                ? residuesSelectionRange
                                : [residuesSelectionRange[1], residuesSelectionRange[0]];
                        cidLabel = range ? `//${selectedChain}/${range[0]}-${range[1]}` : null;
                        break;
                    default:
                        console.log("Unrecognised colour rule type...");
                        break;
                }
                if (cidLabel) {
                    newRule = new ColourRule(ruleType, cidLabel, selectedColour, commandCentre.current, false);
                    newRule.setParentMolecule(props.molecule);
                } else {
                    console.warn("Invalid CID selection used to create a colour rule");
                }
            } else {
                // Named by its property, so that a saved session knows which it is (as "property", a restored rule had
                // lost it, and with it its icon)
                newRule = new ColourRule(colourProperty, "/*/*/*/*", "#ffffff", commandCentre.current, true);
                newRule.setParentMolecule(props.molecule);
                // Colour by secondary structure is worked out by the rule, now and whenever the molecule has changed
                if (newRule.isSecondaryStructureRule) await newRule.update();
                else newRule.multiColourData = await getMultiColourRuleArgs(props.molecule, colourProperty);
                newRule.setLabel(
                    `${
                        colourProperty === "secondary-structure"
                            ? "Secondary struct."
                            : colourProperty === "jones-rainbow"
                              ? "Jones-Rainbow"
                              : colourProperty === "mol-symm"
                                ? "Mol. Symm."
                                : colourProperty === "b-factor"
                                  ? "B-factor"
                                  : colourProperty === "b-factor-norm"
                                    ? "B-factor norm."
                                    : colourProperty === "af2-plddt"
                                      ? "PLDDT"
                                      : ""
                    }`
                );
            }

            if (newRule) {
                setRuleList({ action: "Add", item: newRule });
            }
        };

        // A rule for each residue given (a selection's pieces, one residue): no rule type or cid asked for
        const createRulesForCids = () => {
            props.cids.forEach(cid => {
                const newColourRule = new ColourRule("cid", cid, selectedColour, commandCentre.current, false);
                newColourRule.setParentMolecule(props.molecule);
                setRuleList({ action: "Add", item: newColourRule });
            });
        };

        const selectedSequence = props.molecule.sequences.find(sequence => sequence.chain === selectedChain);

        const handleResiduesSelection = selection => {
            setResidueSelectionRange(selection.range);
        };

        const swatchCols = [
            "#f44336",
            "#e91e63",
            "#9c27b0",
            "#673ab7",
            "#3f51b5",
            "#2196f3",
            "#03a9f4",
            "#00bcd4",
            "#009688",
            "#4caf50",
            "#8bc34a",
            "#cddc39",
            "#ffeb3b",
            "#ffc107",
            "#ff9800",
            "#ff5722",
            "#795548",
            "#607d8b",
        ];

        const colourRuleCards = ruleList.map((rule, index) => (
            <MoorhenColourRuleCard
                key={rule.uniqueId}
                molecule={props.molecule}
                rule={rule}
                index={index}
                setRuleList={setRuleList}
                reversedOrder={reverseListOrder}
            />
        ));
        return (
            <MoorhenStack direction="vertical" gap={2} style={{ width: "450px" }}>
                <MoorhenStack direction="horizontal" style={{ margin: 0, padding: 0 }}>
                    <MoorhenStack>
                        <MoorhenSelect
                            label={"Rule Type"}
                            defaultValue={ruleType}
                            onChange={val => setRuleType(val.target.value as ColourRuleSelectionType | "property" | "chains" | "given")}
                        >
                            {props.cids && (
                                <option value={"given"} key={"given"}>
                                    {props.cidsLabel ?? "As clicked"}
                                </option>
                            )}
                            <option value={"molecule"} key={"molecule"}>
                                By molecule
                            </option>
                            <option value={"chain"} key={"chain"}>
                                By chain
                            </option>
                            <option value={"chains"} key={"chains"}>
                                All chains (palette)
                            </option>
                            <option value={"residue-range"} key={"residue-range"}>
                                By residue range
                            </option>
                            <option value={"cid"} key={"cid"}>
                                By atom selection
                            </option>
                            <option value={"property"} key={"property"}>
                                By property
                            </option>
                        </MoorhenSelect>
                        {(ruleType === "chain" || ruleType === "residue-range") && (
                            <MoorhenChainSelect
                                width="100%"
                                margin={"0px"}
                                molecules={molecules}
                                onChange={handleChainChange}
                                selectedCoordMolNo={props.molecule.molNo}
                                defaultValue={props.chain}
                            />
                        )}
                        {ruleType === "cid" && (
                            <MoorhenCidInputForm
                                allowUseCurrentSelection={true}
                                margin={"0px"}
                                width="100%"
                                onChange={handleResidueCidChange}
                                ref={cidFormRef}
                            />
                        )}
                        {ruleType === "chains" && (
                            <>
                                <MoorhenSelect label={"Palette"} defaultValue={chainPalette} onChange={val => setChainPalette(val.target.value)}>
                                    {COLOUR_PALETTES.map(({ name }) => (
                                        <option value={name} key={name}>
                                            {name}
                                        </option>
                                    ))}
                                </MoorhenSelect>
                                <MoorhenToggle
                                    label="Same sequence, same colour"
                                    checked={sameSequenceSameColour}
                                    onChange={() => setSameSequenceSameColour(!sameSequenceSameColour)}
                                    tooltip="Give the chains that have the same sequence one colour between them, rather than every chain its own."
                                />
                            </>
                        )}
                        {ruleType === "property" && (
                            <MoorhenSelect
                                label={"Property"}
                                defaultValue={"b-factor"}
                                onChange={val => setColourProperty(val.target.value as ColourRulePropertyType)}
                            >
                                <option value={"mol-symm"} key={"mol-symm"}>
                                    Mol. Symmetry
                                </option>
                                <option value={"secondary-structure"} key={"secondary-structure"}>
                                    Secondary structure
                                </option>
                                <option value={"jones-rainbow"} key={"jones-rainbow"}>
                                    Jones' rainbow
                                </option>
                                <option value={"b-factor"} key={"b-factor"}>
                                    B-Factor
                                </option>
                                <option value={"b-factor-norm"} key={"b-factor-norm"}>
                                    B-Factor (normalised)
                                </option>
                                <option value={"af2-plddt"} key={"af2-plddt"}>
                                    AF2 PLDDT
                                </option>
                                {props.molecule.numberOfModels > 1 && (
                                    <option value={"RMSF"} key={"RMSF"}>
                                        RMSF
                                    </option>
                                )}
                            </MoorhenSelect>
                        )}
                    </MoorhenStack>
                    {ruleType === "chains" && (
                        <MoorhenStack direction="vertical" align="center" justify="center" gap="0.5rem" style={{ flex: 1 }}>
                            {chainColours.length === 0 ? (
                                "No chains to colour"
                            ) : (
                                <>
                                    {/* What the rule will be: a bar a chain */}
                                    <span data-testid="chain-palette-preview" title={chainBars.map(({ chain }) => chain).join(" ")}>
                                        <MoorhenColourStrip colours={chainBars.map(({ colour }) => colour)} width={160} height={25} />
                                    </span>
                                    <span style={{ fontSize: "0.8rem" }}>
                                        {chainBars.length === 1 ? "1 chain" : `${chainBars.length} chains`}
                                        {sameSequenceSameColour
                                            ? `, ${chainColours.length === 1 ? "1 sequence" : `${chainColours.length} sequences`}`
                                            : ", each in its own colour"}
                                    </span>
                                </>
                            )}
                        </MoorhenStack>
                    )}
                    {ruleType !== "property" && ruleType !== "chains" && (
                        <MoorhenStack direction="vertical" style={{ display: "flex", justifyContent: "center" }} gap={2}>
                            {/* <div style={{ padding: 0, margin: 0, justifyContent: "center", display: "flex" }}>
                            <HexAlphaColorPicker color={selectedColour} onChange={handleColorChange} />
                        </div>
                        <div
                            style={{
                                padding: "0.5rem",
                                margin: 0,
                                justifyContent: "center",
                                display: "flex",
                                backgroundColor: "#e3e1e1",
                                borderRadius: "8px",
                            }}
                        >
                            <MoorhenColorSwatch cols={swatchCols} size={13} columns={9} onClick={handleColourCircleClick} />
                        </div>
                        <div style={{ padding: 0, margin: 0, justifyContent: "center", display: "flex" }}>
                            <div className="moorhen-hex-input-decorator">#</div>
                            <HexColorInput className="moorhen-hex-input" color={selectedColour} onChange={handleColorChange} />
                        </div> */}
                            <MoorhenColourPicker
                                colour={hexToRGBA(selectedColour)}
                                setColour={c => setSelectedColour(rgbaToHex(c[0], c[1], c[2], c[3]))}
                                useAlpha={true}
                                hexFormat
                                label="Select colour"
                                asPopoverButton={false}
                            />
                        </MoorhenStack>
                    )}
                </MoorhenStack>
                {ruleType === "residue-range" && (
                    <ResidueRangeSelector
                        molecule={props.molecule}
                        selectedChain={selectedChain}
                        sequenceResidueRange={residuesSelectionRange}
                        setSequenceResidueRange={setResidueSelectionRange}
                    />
                )}

                <MoorhenButton onClick={ruleType === "given" ? createRulesForCids : createRule} style={{ margin: "0px", width: "100%" }}>
                    Add rule
                </MoorhenButton>
                <hr style={{ width: "100%" }}></hr>
                <MoorhenStack direction="row" align="center" justify="flex-start" gap={"0.5rem"}>
                    {"Colour Rules List"}
                    <MoorhenInfoCard
                        infoText={
                            <span>
                                <b>Color rules</b>
                                <br /> Rules are applied in order, from top to bottom. Later rules override earlier ones. A rule that colors
                                the entire object will override all others if applied last. If applied first, it sets the background color
                                of the molecule.
                                <b>
                                    <br />
                                    Reverse
                                </b>
                                <br /> Shows the most recently applied (highest-priority) rules first.
                            </span>
                        }
                    />
                    <MoorhenToggle label={"Reverse"} checked={reverseListOrder} onChange={() => setReverseListOrder(!reverseListOrder)} />
                </MoorhenStack>
                <MoorhenStack direction="column" style={{ width: "90%", maxHeight: "20rem", overflow: "auto" }}>
                    {ruleList.length === 0 ? "No rules created yet" : reverseListOrder ? colourRuleCards.reverse() : colourRuleCards}
                </MoorhenStack>
            </MoorhenStack>
        );
    }
);

MoorhenModifyColourRulesCard.displayName = "Moorhen Colour Rules Card";
