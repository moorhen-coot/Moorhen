import { useEffect, useRef, useState } from "react";
import { useDispatch, useSelector, useStore } from "react-redux";
import { v4 as uuidv4 } from "uuid";
import type { RootState } from "../../store/MoorhenReduxStore";
import { addAnnotation, annotationScreenOffsetOf, newAnnotation, removeAnnotationById, updateAnnotation } from "../../store/annotationsSlice";
import type { AnnotationPositionMode, MoorhenAnnotation } from "../../store/annotationsSlice";
import { modalKeys } from "../../utils/enums";
import { convertRemToPx, convertViewtoPx } from "../../utils/utils";
import { SOURCE_ATOM_LABEL, TAG_SOURCE } from "../../utils/tags";
import { MoorhenButton, MoorhenCoordinateInput, MoorhenNumberInput, MoorhenTextStyleEditor, MoorhenToggle } from "../inputs";
import { MoorhenCidAndMoleculeSelect } from "../inputs/Cid/CidAndMoleculeSelect";
import { MoorhenStack } from "../interface-base";
import { MoorhenDraggableModalBase } from "../interface-base/ModalBase/DraggableModalBase";
import { MoorhenAnnotationsPanel } from "../panels/SidePanels/ObjectPanels";
import type { ObjectEditorProps } from "./Moorhen3DObjectsModal";

/** Where an annotation is, in words: its selection, or its point. */
export const annotationWhere = (annotation: MoorhenAnnotation): string =>
    annotation.positionMode === "atom"
        ? annotation.cid
        : [annotation.x, annotation.y, annotation.z].map(coord => coord.toFixed(1)).join(" ");

/**
 * The editor for one 3D annotation (text placed in the scene at a point or on atoms): a new one
 * (Apply adds it) or one already there (Apply changes it in place). Which one is `editId`; on its
 * own it starts on a new one.
 */
export const MoorhenAnnotations = (props: ObjectEditorProps = {}) => {
    const dispatch = useDispatch();
    const store = useStore<RootState>();
    const annotationsList = useSelector((state: RootState) => state.annotations.annotationsList);

    /** A new annotation, at the centre of the view so that it can be seen as soon as it is applied. */
    const freshAnnotation = (): MoorhenAnnotation => {
        const origin = store.getState().sceneSettings.origin;
        return newAnnotation({ x: -origin[0], y: -origin[1], z: -origin[2], uniqueId: uuidv4() });
    };

    const [theAnnotation, setTheAnnotation] = useState<MoorhenAnnotation>(freshAnnotation);
    const [selectedOption, setSelectedOption] = useState<string>("new");

    const isExisting = selectedOption !== "new" && annotationsList.some(a => a.uniqueId === selectedOption);

    const update = (changes: Partial<MoorhenAnnotation>) => {
        setTheAnnotation(prev => ({ ...prev, ...changes }));
    };

    const load = (id: string) => {
        if (id === "new") {
            setSelectedOption("new");
            setTheAnnotation(freshAnnotation());
            return;
        }
        const existing = annotationsList.find(a => a.uniqueId === id);
        if (existing) {
            setSelectedOption(id);
            setTheAnnotation({ ...existing });
        }
    };

    // Take on a colour set from outside (the panel's colour picker), so that Apply does not put
    // the old one back; anything else being edited here is kept.
    const lastStoredRef = useRef<MoorhenAnnotation | null>(null);
    const stored = annotationsList.find(a => a.uniqueId === selectedOption) ?? null;
    useEffect(() => {
        const last = lastStoredRef.current;
        lastStoredRef.current = stored;
        if (!stored || !last || last.uniqueId !== stored.uniqueId || last.colour === stored.colour) return;
        setTheAnnotation(prev => ({ ...prev, colour: stored.colour }));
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

    const handleApply = () => {
        if (isExisting) {
            const { uniqueId, ...edited } = theAnnotation;
            // An atom label edited here is the user's own from then on: "Clear atom labels" leaves it.
            const { [TAG_SOURCE]: source, ...otherTags } = edited.tags ?? {};
            const changes = source === SOURCE_ATOM_LABEL ? { ...edited, tags: otherTags } : edited;
            dispatch(updateAnnotation({ uniqueId, changes }));
            setTheAnnotation({ uniqueId, ...changes });
        } else {
            dispatch(addAnnotation(theAnnotation));
            setSelectedOption(theAnnotation.uniqueId);
        }
    };

    const handleDelete = () => {
        dispatch(removeAnnotationById(theAnnotation.uniqueId));
        setSelectedOption("new");
        setTheAnnotation(freshAnnotation());
        props.onEditIdChange?.(null);
    };

    const setPositionMode = (mode: AnnotationPositionMode) => update({ positionMode: mode });

    const currentOrigin = () => {
        const origin = store.getState().sceneSettings.origin;
        update({ x: -origin[0], y: -origin[1], z: -origin[2] });
    };

    const locked = isExisting && !!theAnnotation.locked;

    return (
        <>
            <MoorhenStack card>
                Position
                <MoorhenToggle
                    inline
                    label="Point"
                    name="annotationpositiongroup"
                    type="radio"
                    checked={theAnnotation.positionMode === "point"}
                    onChange={() => setPositionMode("point")}
                />
                <MoorhenToggle
                    inline
                    label="Atom"
                    name="annotationpositiongroup"
                    type="radio"
                    checked={theAnnotation.positionMode === "atom"}
                    onChange={() => setPositionMode("atom")}
                />
            </MoorhenStack>
            {theAnnotation.positionMode === "atom" && (
                <MoorhenStack card inputGrid>
                    <MoorhenCidAndMoleculeSelect
                        selectedMoleculeUniqueId={theAnnotation.molUniqueId}
                        selectedCid={theAnnotation.cid}
                        setSelectedMoleculeUniqueId={uid => update({ molUniqueId: uid })}
                        setSelectedCid={cid => update({ cid })}
                    />
                </MoorhenStack>
            )}
            {theAnnotation.positionMode === "point" && (
                <MoorhenCoordinateInput
                    value={[theAnnotation.x, theAnnotation.y, theAnnotation.z]}
                    onChange={([x, y, z]) => update({ x, y, z })}
                >
                    <MoorhenButton size="sm" onClick={currentOrigin} tooltip="Put the annotation at the centre of the view">
                        Current origin
                    </MoorhenButton>
                </MoorhenCoordinateInput>
            )}
            <MoorhenStack card inputGrid>
                <MoorhenTextStyleEditor value={theAnnotation} onChange={changes => update(changes)} />
                <MoorhenNumberInput
                    value={annotationScreenOffsetOf(theAnnotation)}
                    type="number"
                    label="Text offset:"
                    tooltip="How far the text stands to the right of where it is, centred on it (0: starting there)"
                    decimalDigits={2}
                    allowNegativeValues={false}
                    setValue={value => update({ screenOffsetDistance: value })}
                />
                <span>Always on top</span>
                <MoorhenToggle label="" checked={!!theAnnotation.alwaysOnTop} onChange={evt => update({ alwaysOnTop: evt.target.checked })} />
            </MoorhenStack>
            <MoorhenStack direction="line">
                {isExisting && (
                    <MoorhenButton className="m-2" variant="danger" onClick={handleDelete}>
                        Delete
                    </MoorhenButton>
                )}
                <MoorhenButton className="m-2" onClick={handleApply} disabled={locked}>
                    Apply
                </MoorhenButton>
                {locked && <span>Locked by its owner</span>}
            </MoorhenStack>
        </>
    );
};

export const MoorhenAnnotationsModal = () => {
    const width = useSelector((state: RootState) => state.sceneSettings.width);
    const height = useSelector((state: RootState) => state.sceneSettings.height);
    const resizeNodeRef = useRef<HTMLDivElement>(null);

    return (
        <MoorhenDraggableModalBase
            modalId={modalKeys.ANNOTATIONS}
            left={width / 6}
            top={height / 3}
            minHeight={50}
            minWidth={convertRemToPx(25)}
            maxHeight={convertViewtoPx(70, height)}
            maxWidth={convertViewtoPx(90, width)}
            enforceMaxBodyDimensions={true}
            overflowY="auto"
            overflowX="auto"
            headerTitle="Annotations"
            resizeNodeRef={resizeNodeRef}
            body={<MoorhenAnnotationsPanel />}
            footer={null}
        />
    );
};
