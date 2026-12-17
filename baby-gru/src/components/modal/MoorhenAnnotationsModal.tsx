import { useDispatch, useSelector, useStore } from "react-redux";
import { v4 as uuidv4 } from "uuid";
import { useEffect, useRef, useState } from "react";
import type { RootState } from "../../store/MoorhenReduxStore";
import {
    addAnnotation,
    annotationScreenOffsetOf,
    newAnnotation,
    removeAnnotationById,
    updateAnnotation,
} from "../../store/annotationsSlice";
import type { AnnotationPositionMode, MoorhenAnnotation } from "../../store/annotationsSlice";
import { modalKeys } from "../../utils/enums";
import { SOURCE_ATOM_LABEL, SOURCE_DRAFT, TAG_SOURCE } from "../../utils/tags";
import { convertRemToPx, convertViewtoPx } from "../../utils/utils";
import { MoorhenButton, MoorhenCoordinateInput, MoorhenNumberInput, MoorhenTextStyleEditor, MoorhenToggle } from "../inputs";
import { MoorhenCidAndMoleculeSelect } from "../inputs/Cid/CidAndMoleculeSelect";
import { MoorhenStack } from "../interface-base";
import { MoorhenDraggableModalBase } from "../interface-base/ModalBase/DraggableModalBase";
import { MoorhenAnnotationsPanel } from "../panels/SidePanels/ObjectPanels";
import { type ObjectEditorProps, POSITION_STEP } from "./Moorhen3DObjectsModal";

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
        // 0 - x, not -x: no -0 at an origin of 0.
        return newAnnotation({ x: 0 - origin[0], y: 0 - origin[1], z: 0 - origin[2], uniqueId: uuidv4() });
    };

    const [theAnnotation, setTheAnnotation] = useState<MoorhenAnnotation>(freshAnnotation);
    const [selectedOption, setSelectedOption] = useState<string>("new");

    const isExisting = selectedOption !== "new" && annotationsList.some(a => a.uniqueId === selectedOption);
    const isNew = selectedOption === "new";

    /**
     * A new annotation, until Apply, stays at the centre of the view as it moves, while its "Follow
     * the view centre" toggle is on: on for each new one, off once it is put somewhere by hand.
     */
    const [followsView, setFollowsView] = useState(true);

    const update = (changes: Partial<MoorhenAnnotation>) => {
        setTheAnnotation(prev => ({ ...prev, ...changes }));
    };

    const load = (id: string) => {
        if (id === "new") {
            setFollowsView(true);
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

    /**
     * A new annotation is shown as it is being made, as a draft: in the store, so drawn like any
     * other, but tagged SOURCE_DRAFT - which keeps it out of the list, scenes and sessions - until
     * Apply keeps it. Closing the editor, or moving it on to another annotation, without Apply
     * takes the draft away again. As the 3D objects editor does.
     */
    const draftIdRef = useRef<string | null>(null);
    const dropDraft = () => {
        if (draftIdRef.current) dispatch(removeAnnotationById(draftIdRef.current));
        draftIdRef.current = null;
    };
    /** Apply on a new annotation: its draft, as it is now in the editor, becomes one of the scene's. */
    const keepDraft = () => {
        const { uniqueId, ...kept } = theAnnotation;
        if (draftIdRef.current === uniqueId) dispatch(updateAnnotation({ uniqueId, changes: { ...kept, tags: theAnnotation.tags ?? {} } }));
        else {
            dropDraft();
            dispatch(addAnnotation(theAnnotation));
        }
        draftIdRef.current = null;
    };
    // Closed without Apply: the draft goes with the editor.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    useEffect(() => () => dropDraft(), []);
    useEffect(() => {
        if (!isNew) {
            dropDraft();
            return;
        }
        const draft = { ...theAnnotation, tags: { ...theAnnotation.tags, [TAG_SOURCE]: SOURCE_DRAFT } };
        if (draftIdRef.current === theAnnotation.uniqueId) {
            const { uniqueId, ...changes } = draft;
            dispatch(updateAnnotation({ uniqueId, changes }));
        } else {
            dropDraft();
            dispatch(addAnnotation(draft));
            draftIdRef.current = theAnnotation.uniqueId;
        }
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [theAnnotation, isNew]);

    const sceneOrigin = useSelector((state: RootState) => state.sceneSettings.origin);
    useEffect(() => {
        if (!isNew || !followsView) return;
        const [x, y, z] = [0 - sceneOrigin[0], 0 - sceneOrigin[1], 0 - sceneOrigin[2]];
        setTheAnnotation(prev => (prev.x === x && prev.y === y && prev.z === z ? prev : { ...prev, x, y, z }));
    }, [sceneOrigin, isNew, followsView]);

    const handleApply = () => {
        if (isExisting) {
            // Not its visibility, which is the list's to set (its eye) and not this editor's: the copy edited
            // here has it as it was when loaded, and would undo a change made since.
            const { uniqueId, visible: _visible, ...edited } = theAnnotation;
            // An atom label edited here is the user's own from then on: "Clear labels, measures, arrows and angles" leaves it.
            const { [TAG_SOURCE]: source, ...otherTags } = edited.tags ?? {};
            const changes = source === SOURCE_ATOM_LABEL ? { ...edited, tags: otherTags } : edited;
            dispatch(updateAnnotation({ uniqueId, changes }));
            setTheAnnotation({ uniqueId, ...changes });
        } else {
            keepDraft();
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
        update({ x: 0 - origin[0], y: 0 - origin[1], z: 0 - origin[2] });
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
                    step={POSITION_STEP}
                    onChange={([x, y, z]) => {
                        setFollowsView(false);
                        update({ x, y, z });
                    }}
                >
                    <MoorhenButton size="sm" onClick={currentOrigin} tooltip="Put the annotation at the centre of the view">
                        Current origin
                    </MoorhenButton>
                    {isNew && (
                        <MoorhenToggle
                            label="Follow the view centre"
                            checked={followsView}
                            onChange={evt => setFollowsView(evt.target.checked)}
                        />
                    )}
                </MoorhenCoordinateInput>
            )}
            <MoorhenStack card inputGrid>
                <MoorhenTextStyleEditor value={theAnnotation} onChange={changes => update(changes)} />
                <MoorhenNumberInput
                    value={annotationScreenOffsetOf(theAnnotation)}
                    type="number"
                    label="Text offset:"
                    tooltip="How far the text stands to the right of where it is in Å, so it zooms with the atoms, centred on it (0: starting there)"
                    decimalDigits={2}
                    allowNegativeValues={false}
                    setValue={value => update({ screenOffsetDistance: value })}
                />
                <span>Always on top</span>
                <MoorhenToggle
                    label=""
                    checked={!!theAnnotation.alwaysOnTop}
                    onChange={evt => update({ alwaysOnTop: evt.target.checked })}
                />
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
