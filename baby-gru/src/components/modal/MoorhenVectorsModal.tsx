import { useDispatch, useSelector } from "react-redux";
import { useEffect, useRef, useState } from "react";
import type { RootState } from "../../store/MoorhenReduxStore";
import { addVector, labelScreenOffsetOf, removeVector, updateVector } from "../../store/vectorsSlice";
import type { MoorhenVector, VectorsArrowMode, VectorsCoordMode, VectorsDrawMode, VectorsLabelMode } from "../../store/vectorsSlice";
import { modalKeys } from "../../utils/enums";
import { convertRemToPx, convertViewtoPx } from "../../utils/utils";
import { newVector } from "../../utils/vectorFactories";
import { MoorhenNumberInput, MoorhenSelect, MoorhenTextInput, MoorhenToggle } from "../inputs";
import { MoorhenButton, MoorhenColourPicker } from "../inputs";
import { MoorhenCidAndMoleculeSelect } from "../inputs/Cid/CidAndMoleculeSelect";
import { MoorhenStack } from "../interface-base";
import { MoorhenDraggableModalBase } from "../interface-base/ModalBase/DraggableModalBase";
import { MoorhenVectorsPanel } from "../panels/SidePanels/ObjectPanels";
import { POSITION_STEP } from "./Moorhen3DObjectsModal";
import type { ObjectEditorProps } from "./Moorhen3DObjectsModal";

/**
 * The editor for one vector: a new one (Apply adds it) or one already drawn (Apply changes it in
 * place). Which one is `editId`; on its own it starts on a new one.
 */
export const MoorhenVectors = (props: ObjectEditorProps = {}) => {
    const vectorsList = useSelector((state: RootState) => state.vectors.vectorsList);
    const dispatch = useDispatch();

    const [theVector, setVector] = useState<MoorhenVector>(newVector());
    const [selectedOption, setSelectedOption] = useState<string>("new");

    const updateVector_ = (changes: Partial<MoorhenVector>) => {
        const defined = Object.fromEntries(Object.entries(changes).filter(([, value]) => value !== undefined));
        setVector(prev => ({ ...prev, ...defined }));
    };

    const load = (editId: string) => {
        if (editId === "new") {
            setVector(newVector());
            setSelectedOption("new");
            return;
        }
        const existing = vectorsList.find(vec => vec.uniqueId === editId);
        if (existing) {
            setVector(existing);
            setSelectedOption(existing.uniqueId);
        }
    };

    // Take on a colour set from outside (the panel's colour picker), so that Apply does not put
    // the old one back; anything else being edited here is kept.
    const lastStoredRef = useRef<MoorhenVector | null>(null);
    const stored = vectorsList.find(vec => vec.uniqueId === selectedOption) ?? null;
    useEffect(() => {
        const last = lastStoredRef.current;
        lastStoredRef.current = stored;
        if (!stored || !last || last.uniqueId !== stored.uniqueId) return;
        const [a, b] = [last.vectorColour, stored.vectorColour];
        if (a.r !== b.r || a.g !== b.g || a.b !== b.b) setVector(prev => ({ ...prev, vectorColour: stored.vectorColour }));
    }, [stored]);

    useEffect(() => {
        if (props.editId === undefined || props.editId === selectedOption) return;
        load(props.editId);
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [props.editId]);

    useEffect(() => {
        if (selectedOption !== "new") props.onEditIdChange?.(selectedOption);
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [selectedOption]);

    const handleDelete = () => {
        dispatch(removeVector(theVector));
        setVector(newVector());
        setSelectedOption("new");
        props.onEditIdChange?.(null);
    };

    const handleApply = () => {
        // In place when it is already there, so it keeps its place in the list - and its visibility, which is
        // the list's to set (its eye) and not this editor's: the copy edited here has it as it was when loaded.
        if (selectedOption === "new") dispatch(addVector(theVector));
        else {
            const { visible: _visible, ...edited } = theVector;
            dispatch(updateVector(stored?.visible === undefined ? edited : { ...edited, visible: stored.visible }));
        }
        setSelectedOption(theVector.uniqueId);
    };

    const point = (end: "From" | "To") => (
        <MoorhenStack inputGrid gridWidth={3}>
            {(["x", "y", "z"] as const).map(axis => {
                const key = `${axis}${end}` as "xFrom" | "yFrom" | "zFrom" | "xTo" | "yTo" | "zTo";
                return (
                    <MoorhenNumberInput
                        key={key}
                        value={theVector[key]}
                        type="number"
                        label={`${axis}:`}
                        buttonSteps={POSITION_STEP}
                        setValue={val => {
                            const n = Number(val);
                            if (Number.isFinite(n)) updateVector_({ [key]: n });
                        }}
                    />
                );
            })}
        </MoorhenStack>
    );

    const coordModes: [VectorsCoordMode, string][] = [
        ["atoms", "Atoms"],
        ["points", "Points"],
        ["atompoint", "An atom and a point"],
    ];

    return (
        <>
            <MoorhenStack card>
                Between
                {coordModes.map(([mode, label]) => (
                    <MoorhenToggle
                        key={mode}
                        inline
                        label={label}
                        name="vectortypegroup"
                        type="radio"
                        checked={theVector.coordsMode === mode}
                        onChange={() => updateVector_({ coordsMode: mode })}
                    />
                ))}
            </MoorhenStack>
            {(theVector.coordsMode === "atoms" || theVector.coordsMode === "atompoint") && (
                <MoorhenStack card inputGrid>
                    <p>From atom</p>
                    <div />
                    <MoorhenCidAndMoleculeSelect
                        selectedMoleculeUniqueId={theVector.molFromUniqueId}
                        selectedCid={theVector.cidFrom}
                        setSelectedMoleculeUniqueId={uid => updateVector_({ molFromUniqueId: uid })}
                        setSelectedCid={cid => updateVector_({ cidFrom: cid })}
                    />
                </MoorhenStack>
            )}
            {theVector.coordsMode === "atoms" && (
                <MoorhenStack card inputGrid>
                    <p>To atom</p>
                    <div />
                    <MoorhenCidAndMoleculeSelect
                        selectedMoleculeUniqueId={theVector.molToUniqueId}
                        selectedCid={theVector.cidTo}
                        setSelectedMoleculeUniqueId={uid => updateVector_({ molToUniqueId: uid })}
                        setSelectedCid={cid => updateVector_({ cidTo: cid })}
                    />
                </MoorhenStack>
            )}
            {theVector.coordsMode === "points" && (
                <MoorhenStack card gap="0.5rem">
                    <div>From point:</div>
                    {point("From")}
                </MoorhenStack>
            )}
            {(theVector.coordsMode === "points" || theVector.coordsMode === "atompoint") && (
                <MoorhenStack card>
                    <div>To point</div>
                    {point("To")}
                </MoorhenStack>
            )}
            <MoorhenStack inputGrid card>
                <MoorhenSelect
                    label="Draw Mode"
                    value={theVector.drawMode}
                    onChange={evt => updateVector_({ drawMode: evt.target.value as VectorsDrawMode })}
                >
                    <option value="cylinder">Cylinder</option>
                    <option value="dashedcylinder">Dashed cylinder</option>
                </MoorhenSelect>
                <MoorhenSelect
                    label="Arrow mode"
                    value={theVector.arrowMode}
                    onChange={evt => updateVector_({ arrowMode: evt.target.value as VectorsArrowMode })}
                >
                    <option value="none">None</option>
                    <option value="end">End</option>
                    <option value="start">Start</option>
                    <option value="both">Both</option>
                </MoorhenSelect>
                <label>Vector colour</label>
                <MoorhenColourPicker
                    colour={[theVector.vectorColour.r, theVector.vectorColour.g, theVector.vectorColour.b]}
                    setColour={color => updateVector_({ vectorColour: { r: color[0], g: color[1], b: color[2] } })}
                    position="bottom"
                    tooltip="Change vector colour"
                />
                <MoorhenSelect
                    label="Label mode"
                    value={theVector.labelMode}
                    onChange={evt => updateVector_({ labelMode: evt.target.value as VectorsLabelMode })}
                >
                    <option value="none">None</option>
                    <option value="end">End</option>
                    <option value="start">Start</option>
                    <option value="middle">Middle</option>
                </MoorhenSelect>
                {theVector.labelMode !== "none" && (
                    <MoorhenSelect
                        label="Label type"
                        value={theVector.labelIsMeasure ? "measure" : theVector.labelIsLatex ? "latex" : "text"}
                        onChange={evt =>
                            updateVector_({ labelIsMeasure: evt.target.value === "measure", labelIsLatex: evt.target.value === "latex" })
                        }
                    >
                        <option value="text">Text</option>
                        <option value="latex">LaTeX</option>
                        <option value="measure">Measure (length in Å)</option>
                    </MoorhenSelect>
                )}
                {theVector.labelMode !== "none" && !theVector.labelIsMeasure && (
                    <MoorhenTextInput
                        label="Label text"
                        text={theVector.labelText}
                        onChange={evt => updateVector_({ labelText: evt.target.value })}
                    />
                )}
                {theVector.labelMode !== "none" && (
                    // How far, here; which side, by the toggle below (the offset's sign).
                    <MoorhenNumberInput
                        value={Math.abs(labelScreenOffsetOf(theVector))}
                        type="number"
                        label="Label offset:"
                        tooltip="How far the label stands off the vector in Å, whichever way it is turned, so it zooms with it (0: on it)"
                        decimalDigits={2}
                        setValue={val => {
                            const n = Number(val);
                            const side = labelScreenOffsetOf(theVector) < 0 ? -1 : 1;
                            if (Number.isFinite(n) && n >= 0) updateVector_({ labelScreenOffsetDistance: side * n });
                        }}
                    />
                )}
                {theVector.labelMode !== "none" && labelScreenOffsetOf(theVector) !== 0 && (
                    <MoorhenToggle
                        label="Label on the other side"
                        checked={labelScreenOffsetOf(theVector) < 0}
                        onChange={() => updateVector_({ labelScreenOffsetDistance: -labelScreenOffsetOf(theVector) })}
                    />
                )}
                <MoorhenNumberInput
                    value={theVector.radius}
                    type="number"
                    label="Vector width:"
                    setValue={val => {
                        const n = Number(val);
                        if (Number.isFinite(n)) updateVector_({ radius: n });
                    }}
                />
            </MoorhenStack>
            <MoorhenStack direction="line">
                {selectedOption !== "new" && (
                    <MoorhenButton className="m-2" variant="danger" onClick={handleDelete}>
                        Delete
                    </MoorhenButton>
                )}
                <MoorhenButton className="m-2" onClick={handleApply}>
                    Apply
                </MoorhenButton>
            </MoorhenStack>
        </>
    );
};

export const MoorhenVectorsModal = () => {
    const width = useSelector((state: RootState) => state.sceneSettings.width);
    const height = useSelector((state: RootState) => state.sceneSettings.height);
    const resizeNodeRef = useRef<HTMLDivElement>(null);

    return (
        <MoorhenDraggableModalBase
            modalId={modalKeys.VECTORS}
            left={width / 6}
            top={height / 3}
            minHeight={50}
            minWidth={convertRemToPx(25)}
            maxHeight={convertViewtoPx(70, height)}
            maxWidth={convertViewtoPx(90, width)}
            enforceMaxBodyDimensions={true}
            overflowY="auto"
            overflowX="auto"
            headerTitle="Vectors"
            resizeNodeRef={resizeNodeRef}
            body={<MoorhenVectorsPanel />}
            footer={null}
        />
    );
};
