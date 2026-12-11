import * as quat4 from "gl-matrix/quat";
import * as vec3 from "gl-matrix/vec3";
import { useDispatch, useSelector, useStore } from "react-redux";
import { v4 as uuidv4 } from "uuid";
import { useCallback, useEffect, useRef, useState } from "react";
import { quat4Inverse, quatToMat4 } from "../../../src/WebGLgComponents/quatToMat4";
import { createQuatFromAngle } from "../../../src/WebGLgComponents/quatUtils";
import { smoothPath } from "../../WebGLgComponents/shapeGeometry";
import type { RootState } from "../../store/MoorhenReduxStore";
import { setSelectedThreeDObject } from "../../store/generalStatesSlice";
import { setOrigin } from "../../store/sceneSettingsSlice";
import {
    DEFAULT_WIREFRAME_RADIUS,
    addObject,
    axisOfObject,
    centreOfObject,
    isWireframeableType,
    orientationAlong,
    removeObjectById,
    updateObject,
    withAxis,
    withOriginAt,
} from "../../store/threeDObjectsSlice";
import type {
    AnnulusObject,
    ArcObject,
    CapsuleObject,
    ConeObject,
    CubeObject,
    CuboctahedronObject,
    CuboidObject,
    CylinderObject,
    DiscObject,
    DodecahedronObject,
    EllipsoidObject,
    FlatSidedFrustumObject,
    FootballObject,
    FrustumObject,
    HelixObject,
    IcosahedronObject,
    Matrix4x4,
    OctahedronObject,
    PathObject,
    PlaneObject,
    PrismObject,
    PyramidObject,
    RhombicDodecahedronObject,
    SphereObject,
    TetrahedronObject,
    ThreeDObject,
    TorusObject,
    TruncatedOctahedronObject,
} from "../../store/threeDObjectsSlice";
import { moorhen } from "../../types/moorhen";
import { MOORHEN_ATOM_TAG_KIND, modalKeys, moorhenAtomTagKey } from "../../utils/enums";
import { SOURCE_DRAFT, TAG_SOURCE } from "../../utils/tags";
import {
    IDENTITY_MATRIX,
    newAnnulusObject,
    newArcObject,
    newCapsuleObject,
    newConeObject,
    newCubeObject,
    newCuboctahedronObject,
    newCuboidObject,
    newCylinderObject,
    newDiscObject,
    newDodecahedronObject,
    newEllipsoidObject,
    newFlatSidedFrustumObject,
    newFootballObject,
    newFrustumObject,
    newHelixObject,
    newIcosahedronObject,
    newOctahedronObject,
    newPathObject,
    newPlaneObject,
    newPrismObject,
    newPyramidObject,
    newRhombicDodecahedronObject,
    newSphereObject,
    newTetrahedronObject,
    newTorusObject,
    newTruncatedOctahedronObject,
} from "../../utils/threeDObjectFactories";
import {
    componentToHex,
    convertRemToPx,
    convertViewtoPx,
    getHexForCanvasColourName,
    hexToRGB,
    parseAtomInfoLabel,
    rgbToHex,
} from "../../utils/utils";
import {
    MoorhenButton,
    MoorhenColourPicker,
    MoorhenCoordinateInput,
    MoorhenMoleculeSelect,
    MoorhenNumberInput,
    MoorhenSelect,
    MoorhenTextInput,
    MoorhenToggle,
} from "../inputs";
import { MoorhenStack } from "../interface-base";
import { MoorhenDraggableModalBase } from "../interface-base/ModalBase/DraggableModalBase";
import { Moorhen3DObjectsPanel } from "../panels/SidePanels/ObjectPanels";

/** What a position's +/- buttons move it by, in Å. */
export const POSITION_STEP = 0.05;

const getOffsetRect = (elem: HTMLCanvasElement) => {
    const box = elem.getBoundingClientRect();
    const body = document.body;
    const docElem = document.documentElement;

    const scrollTop = window.pageYOffset || docElem.scrollTop || body.scrollTop;
    const scrollLeft = window.pageXOffset || docElem.scrollLeft || body.scrollLeft;
    const clientTop = docElem.clientTop || body.clientTop || 0;
    const clientLeft = docElem.clientLeft || body.clientLeft || 0;
    const top = box.top + scrollTop - clientTop;
    const left = box.left + scrollLeft - clientLeft;

    return { top: Math.round(top), left: Math.round(left) };
};

/**
 * The panel's way of driving an editor, both optional so the editor still works on its own.
 *
 * `editId` is what to show: an object's uniqueId, or "new". `onEditIdChange` hears which object the
 * editor is on once that changes from inside it (a new one applied, one picked in the view), and
 * null once it has deleted the one it was on.
 */
export type ObjectEditorProps = {
    editId?: string;
    onEditIdChange?: (uniqueId: string | null) => void;
};

export const Moorhen3DObjects = (props: ObjectEditorProps = {}) => {
    const threeDObjects = useSelector((state: moorhen.State) => state.threeDObjects.objects);

    const molecules = useSelector((state: moorhen.State) => state.molecules.moleculeList);

    const selectedThreeDObjectId = useSelector((state: moorhen.State) => state.generalStates.selectedThreeDObjectId);

    // The scene's own rotation, pushed to the store live by MGWebGL's onQuatChanged. Both the
    // gizmo and the drag are expressed relative to it, so that this widget agrees with what the
    // main window is showing however the camera is turned.
    const sceneQuat = useSelector((state: moorhen.State) => state.glRef.quat);

    const [objectNew, setObjectNew] = useState(true);

    const dispatch = useDispatch();

    const drawModeRef = useRef<null | HTMLSelectElement>(null);
    const moleculeSelectRef = useRef<null | HTMLSelectElement>(null);

    // The default object of each shape, and IDENTITY_MATRIX, now live beside the slice in
    // utils/threeDObjectFactories so that the public API can use the same defaults as this
    // dialog. Imported at the top of the file; unchanged by the move.

    /** Above this many points the rows are hidden: a CA trace is not worth listing by hand. */
    const MAX_EDITABLE_POINTS = 12;

    const [pointTexts, setPointTexts] = useState<string[]>([]);

    /** Trim float noise so a typed 0.3 does not come back as 0.30000000000000004. */
    const formatCoord = (x: number) => String(Number(x.toFixed(4)));

    const pointsToTexts = (points: number[]): string[] =>
        Array.from({ length: Math.floor(points.length / 3) }, (_unused, i) => [0, 1, 2].map(c => formatCoord(points[3 * i + c])).join(","));

    /**
     * Put a path into the dialog, and the scene: a new one as the draft (see the live sync), which
     * Apply keeps, an existing one at once.
     */
    const commitPath = (updated: PathObject) => {
        setObject(updated);
        if (!objectNew) dispatch(updateObject(updated));
    };

    /**
     * Replace the path's points, keeping everything else.
     *
     * The stride goes back to 1: hand-placed points are the sections, whatever a generator may
     * have set when it last filled this path in.
     */
    const setPathPoints = (points: number[], run_starts?: number[]) => {
        if (theObject.type !== "path") return;
        commitPath({
            ...theObject,
            points,
            run_starts: run_starts ?? theObject.run_starts,
            point_stride: 1,
            // Whatever the sections used to stand for, they do not stand for it now.
            section_tags: [],
            tag_kind: "",
        });
    };

    /**
     * The atom that stands for a residue when tracing a backbone, in order of preference.
     *
     * A protein residue is traced through its alpha carbon. A nucleotide has no such thing, so it
     * is traced through the phosphate - the classic backbone trace - falling back to C1' and then
     * C4' for the residue at a 5' end, which has no phosphate to trace through.
     *
     * The element is checked as well as the name because they are not unique: a calcium ion is an
     * atom called CA in a residue called CA, and would otherwise be strung into the protein trace
     * as though it were a residue of it.
     */
    const TRACE_ATOMS: { name: string; element: string; kind: "protein" | "nucleic" }[] = [
        { name: "CA", element: "C", kind: "protein" },
        { name: "P", element: "P", kind: "nucleic" },
        { name: "C1'", element: "C", kind: "nucleic" },
        { name: "C4'", element: "C", kind: "nucleic" },
    ];

    /**
     * Beyond this, consecutive trace atoms are not part of the same run.
     *
     * The step differs by polymer: 3.8 A between alpha carbons, around 6 to 7 between phosphates,
     * so one threshold cannot serve both - 5 A would break a nucleic chain at every residue, and
     * 9 A would step straight over a missing one in a protein.
     *
     * Residue numbering is deliberately not used for the test: a jump in numbering with the atoms
     * still a bond apart is a renumbering rather than a gap, and tracing straight through it is
     * right, while a genuine break shows up as distance whatever the numbers say.
     */
    const BREAK_DISTANCE = { protein: 5.0, nucleic: 9.0 };

    /** Segments each 3.8 A step becomes when splined, giving roughly 1 A between points. */
    const SPLINE_SUBDIVISIONS = 4;

    const [splinePath, setSplinePath] = useState<boolean>(false);

    /**
     * Replace the current path's points with a backbone trace of the selected molecule.
     *
     * A snapshot, not a link: the path keeps the coordinates and knows nothing about where they
     * came from, so refining the molecule afterwards leaves the path where the atoms were. Press
     * the button again to catch up.
     *
     * The points are stored relative to their own centroid, which becomes the object's origin, so
     * the existing position and orientation controls move and turn the whole trace.
     */
    const getPointsFromBackboneTrace = async () => {
        if (theObject.type !== "path") return;
        const molecule = molecules.find(mol => mol.molNo === parseInt(moleculeSelectRef.current?.value ?? ""));
        if (!molecule) return;

        const atoms = await molecule.gemmiAtomsForCid("/*/*/*/*");

        // One trace atom per residue, rather than a filter on atom name: which atom stands for a
        // residue depends on what kind of residue it is, and that is only decidable once its
        // atoms are seen together.
        const traced: { atom: moorhen.AtomInfo; kind: "protein" | "nucleic" }[] = [];
        let residueAtoms: moorhen.AtomInfo[] = [];
        const takeResidue = () => {
            if (residueAtoms.length === 0) return;
            for (const candidate of TRACE_ATOMS) {
                const atom = residueAtoms.find(
                    item => item.name.trim() === candidate.name && item.element.trim().toUpperCase() === candidate.element
                );
                if (atom) {
                    traced.push({ atom, kind: candidate.kind });
                    return;
                }
            }
        };
        atoms.forEach(atom => {
            const previous = residueAtoms[residueAtoms.length - 1];
            if (previous && (previous.chain_id !== atom.chain_id || previous.res_no !== atom.res_no)) {
                takeResidue();
                residueAtoms = [];
            }
            residueAtoms.push(atom);
        });
        takeResidue();

        if (traced.length < 2) return;

        // Kept as atoms rather than as bare coordinates, so that the labels below and the runs
        // themselves come from one traversal and cannot drift apart.
        const runAtoms: moorhen.AtomInfo[][] = [];
        let run: moorhen.AtomInfo[] = [];
        traced.forEach(({ atom, kind }, i) => {
            const previous = i > 0 ? traced[i - 1] : null;
            const broken =
                previous !== null &&
                (atom.chain_id !== previous.atom.chain_id ||
                    // A chain that changes polymer part way along is not one run: the step between
                    // an alpha carbon and a phosphate means nothing.
                    kind !== previous.kind ||
                    Math.hypot(atom.x - previous.atom.x, atom.y - previous.atom.y, atom.z - previous.atom.z) > BREAK_DISTANCE[kind]);
            if (broken && run.length > 0) {
                runAtoms.push(run);
                run = [];
            }
            run.push(atom);
        });
        if (run.length > 0) runAtoms.push(run);
        const runs = runAtoms.map(atoms => atoms.flatMap(atom => [atom.x, atom.y, atom.z]));

        // Splined run by run, never across a break - a spline through a gap would invent a strand
        // that is not there.
        const shaped = splinePath ? runs.map(r => smoothPath(r, SPLINE_SUBDIVISIONS)) : runs;

        const points: number[] = [];
        const run_starts: number[] = [];
        // One label per section, in the order the geometry will build them: run by run, and
        // within a run one section per original CA step. Splining multiplies the points by
        // SPLINE_SUBDIVISIONS and the stride divides by it again, so the count comes to the same
        // either way - which is the point of carrying the stride at all.
        const section_tags: string[] = [];
        shaped.forEach((r, runIndex) => {
            if (r.length < 6) return;
            run_starts.push(points.length / 3);
            points.push(...r);
            const atoms = runAtoms[runIndex];
            for (let section = 0; section + 1 < atoms.length; section++) {
                const atom = atoms[section];
                section_tags.push(`${moorhenAtomTagKey(molecule.uniqueId, atom.chain_id, atom.res_no)}` + `|${parseAtomInfoLabel(atom)}`);
            }
        });
        if (points.length < 6) return;

        const count = points.length / 3;
        const centroid = [0, 1, 2].map(c => points.reduce((total, x, i) => (i % 3 === c ? total + x : total), 0) / count) as [
            number,
            number,
            number,
        ];

        const updated: PathObject = {
            ...theObject,
            points: points.map((x, i) => x - centroid[i % 3]),
            run_starts,
            origin: centroid,
            // So that a section stays one residue whether or not the trace was splined.
            point_stride: splinePath ? SPLINE_SUBDIVISIONS : 1,
            section_tags,
            tag_kind: MOORHEN_ATOM_TAG_KIND,
        };
        commitPath(updated);
        setPositionText(centroid.map(c => c.toFixed(2)).join(","));
    };

    const createNewObject = (type: ThreeDObject["type"]): ThreeDObject => {
        switch (type) {
            case "sphere":
                return newSphereObject();
            case "cylinder":
                return newCylinderObject();
            case "cone":
                return newConeObject();
            case "frustum":
                return newFrustumObject();
            case "flatfrustum":
                return newFlatSidedFrustumObject();
            case "prism":
                return newPrismObject();
            case "pyramid":
                return newPyramidObject();
            case "cube":
                return newCubeObject();
            case "cuboid":
                return newCuboidObject();
            case "ellipsoid":
                return newEllipsoidObject();
            case "plane":
                return newPlaneObject();
            case "disc":
                return newDiscObject();
            case "annulus":
                return newAnnulusObject();
            case "arc":
                return newArcObject();
            case "capsule":
                return newCapsuleObject();
            case "helix":
                return newHelixObject();
            case "tetrahedron":
                return newTetrahedronObject();
            case "octahedron":
                return newOctahedronObject();
            case "dodecahedron":
                return newDodecahedronObject();
            case "icosahedron":
                return newIcosahedronObject();
            case "football":
                return newFootballObject();
            case "path":
                return newPathObject();
            case "truncatedoctahedron":
                return newTruncatedOctahedronObject();
            case "cuboctahedron":
                return newCuboctahedronObject();
            case "rhombicdodecahedron":
                return newRhombicDodecahedronObject();
            case "torus":
                return newTorusObject();
        }
    };

    const store = useStore<RootState>();
    /** The centre of the view (the scene origin is its negation): where a new object starts. */
    const viewCentre = (): [number, number, number] => {
        const sceneOrigin = store.getState().sceneSettings.origin;
        // 0 - rather than unary minus, which would make a -0 of a centred view.
        return [0 - sceneOrigin[0], 0 - sceneOrigin[1], 0 - sceneOrigin[2]];
    };
    const newObjectAtViewCentre = () => withOriginAt(newSphereObject(), viewCentre());
    const originText = (obj: ThreeDObject) => obj.origin.map(v => v.toFixed(3)).join(",");

    const [theObject, setObject] = useState<ThreeDObject>(newObjectAtViewCentre);
    const [selectedOption, setSelectedOption] = useState<string>("new");
    const [positionText, setPositionText] = useState<string>(() => originText(theObject));
    const [endPositionText, setEndPositionText] = useState<string>("0,0,1");
    const [scaleXYZText, setScaleXYZText] = useState<string>("1,1,1");
    const [selectedAlpha, setSelectedAlpha] = useState<number>(1.0);
    const [sizeText, setSizeText] = useState<string>("1.0");
    const [size2Text, setSize2Text] = useState<string>("0.2");
    const [heightText, setHeightText] = useState<string>("5.0");
    const [wireframeRadiusText, setWireframeRadiusText] = useState<string>(String(DEFAULT_WIREFRAME_RADIUS));
    const [planeSizeText, setPlaneSizeText] = useState<string>("5,5");
    const [sweepAngleText, setSweepAngleText] = useState<string>("90");
    const [nSidesText, setNSidesText] = useState<string>("4");
    const [mouseHeldDown, setMouseHeldDown] = useState<boolean>(false);
    const [xyDown, setXYDown] = useState<[number, number]>([-100, -100]);
    const q = quat4.create();
    quat4.set(q, 0, 0, 0, -1);
    const [myQuat, setQuat] = useState<quat4>(q);

    const canvasRef = useRef<HTMLCanvasElement>(null);

    /** Put the view on this object. The scene origin is the negated centre. */
    const centreOnObject = () => {
        const centre = centreOfObject(theObject);
        dispatch(setOrigin([-centre[0], -centre[1], -centre[2]]));
    };

    /**
     * The other way round: put this object's origin at the centre of the view. A cylinder's end or
     * a cone's top moves with it, keeping the shape (see withOriginAt).
     *
     * An existing object updates in the scene at once, through the live sync below; a new one
     * waits for Apply, as any other edit to it does.
     */
    const moveToCurrentOrigin = () => {
        const next = withOriginAt(theObject, viewCentre());
        setObject(next);
        setPositionText(originText(next));
        if (next.type === "cone") setEndPositionText(next.top.map(v => v.toFixed(3)).join(","));
        if (next.type === "cylinder") setEndPositionText(next.end.map(v => v.toFixed(3)).join(","));
    };

    /**
     * A new object, until Apply, stays at the centre of the view as it moves, while its "Follow the
     * view centre" toggle is on: on for each new object, off once it is put somewhere by hand in the
     * position boxes, and back on (snapping it to the centre) when the user switches it on. Not a
     * path traced along a backbone, whose points are where its atoms are.
     */
    const [followsView, setFollowsView] = useState(true);
    const sceneOrigin = useSelector((state: RootState) => state.sceneSettings.origin);
    useEffect(() => {
        if (!objectNew || !followsView) return;
        if (theObject.type === "path" && theObject.section_tags.length > 0) return;
        const [x, y, z] = viewCentre();
        if (theObject.origin[0] === x && theObject.origin[1] === y && theObject.origin[2] === z) return;
        moveToCurrentOrigin();
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [sceneOrigin, objectNew, followsView]);

    // The coordinate boxes edit the object directly. The matching texts are kept in step because
    // Apply is still gated on positionText, and a later type change seeds from them.
    const setObjectOrigin = ([x, y, z]: number[]) => {
        setFollowsView(false);
        setPositionText([x, y, z].join(","));
        updateTheObject({ x, y, z }, theObject.type);
    };
    const setObjectSecondPoint = ([x2, y2, z2]: number[]) => {
        setFollowsView(false);
        setEndPositionText([x2, y2, z2].join(","));
        updateTheObject({ x2, y2, z2 }, theObject.type);
    };
    const setObjectScales = ([xscale, yscale, zscale]: number[]) => {
        setScaleXYZText([xscale, yscale, zscale].join(","));
        setPlaneSizeText([xscale, yscale].join(","));
        updateTheObject({ xscale, yscale, zscale }, theObject.type);
    };

    const handleDelete = () => {
        dispatch(removeObjectById(theObject.uniqueId));
        setObjectNew(true);
        setSelectedOption("new");
        props.onEditIdChange?.(null);
    };

    const getXY = evt => {
        if (!canvasRef || !canvasRef.current) return;

        const canvas = canvasRef.current;
        const offset = getOffsetRect(canvas);
        let x: number;
        let y: number;

        if (evt.pageX || evt.pageY) {
            x = evt.pageX;
            y = evt.pageY;
        } else {
            x = evt.clientX;
            y = evt.clientY;
        }
        x -= offset.left;
        y -= offset.top;

        return [x, y];
    };

    const drawCanvas = useCallback(() => {
        if (!canvasRef) return;

        if (!canvasRef.current) return;

        const canvas = canvasRef.current;
        const ctx = canvas.getContext("2d");
        const rot_x_axis = vec3.create();
        const rot_y_axis = vec3.create();
        const rot_z_axis = vec3.create();
        vec3.set(rot_x_axis, 1.0, 0.0, 0.0);
        vec3.set(rot_y_axis, 0.0, 1.0, 0.0);
        vec3.set(rot_z_axis, 0.0, 0.0, 1.0);
        // Take the object's axes into world space, then into camera space, so the gizmo shows the
        // object as the main window sees it rather than as an absolute world orientation. The
        // scene matrix is built the same way mgWebGL builds it for the modelview, so the two agree.
        const theMat = quatToMat4(myQuat);
        const sceneMat = quatToMat4(sceneQuat);
        [rot_x_axis, rot_y_axis, rot_z_axis].forEach(axis => {
            vec3.transformMat4(axis, axis, theMat);
            vec3.transformMat4(axis, axis, sceneMat);
        });
        ctx.save();
        ctx.clearRect(0, 0, canvas.width, canvas.height);
        ctx.fillStyle = "#aaaaaa";
        ctx.fillRect(0, 0, canvas.width, canvas.height);
        // The canvas y axis points down, the WebGL one points up, so the y component of every
        // projected axis is negated - and only the y component. Negating both components (as the
        // green axis used to) mirrors the axis through the origin rather than flipping the
        // handedness, which is why the gizmo disagreed with the scene.
        const drawAxis = (axis: number[], colour: string) => {
            ctx.save();
            ctx.strokeStyle = colour;
            ctx.beginPath();
            ctx.moveTo(canvas.width / 2, canvas.height / 2);
            ctx.lineTo(canvas.width / 2 + 40 * axis[0], canvas.height / 2 - 40 * axis[1]);
            ctx.stroke();
            ctx.restore();
        };
        drawAxis(rot_x_axis, "#ff0000");
        drawAxis(rot_y_axis, "#00ff00");
        drawAxis(rot_z_axis, "#0000bb");
        ctx.restore();
    }, [myQuat, sceneQuat]);

    const checkPositionText = () => {
        let isOk: boolean = false;
        if (positionText.split(",").length !== 3) return isOk;
        try {
            const [_new_x, _new_y, _new_z] = positionText.split(",").map(a => parseFloat(a));
            if (
                !Number.isNaN(_new_x) &&
                !Number.isNaN(_new_y) &&
                !Number.isNaN(_new_z) &&
                !(_new_x === undefined) &&
                !(_new_y === undefined) &&
                !(_new_z === undefined)
            ) {
                isOk = true;
            } else {
                console.log("Not a valid number triplet in position text.", positionText);
            }
        } catch (e) {
            console.log("Not a valid number triplet in position text.");
        }
        return isOk;
    };

    const checkSizeText = () => {
        let isOk: boolean = false;
        try {
            const _new_x = parseFloat(sizeText);
            if (!Number.isNaN(_new_x) && !(_new_x === undefined)) {
                isOk = true;
            } else {
                console.log("Not a valid number in size.");
            }
        } catch (e) {
            console.log("Not a valid number in size.");
        }
        return isOk;
    };

    const checkSweepAngleText = () => {
        let isOk: boolean = false;
        try {
            const _new_x = parseFloat(sweepAngleText);
            if (!Number.isNaN(_new_x) && !(_new_x === undefined)) {
                isOk = true;
            } else {
                console.log("Not a valid number in sweep angle.");
            }
        } catch (e) {
            console.log("Not a valid number in sweep angle.");
        }
        return isOk;
    };

    const checkHeightText = () => {
        let isOk: boolean = false;
        try {
            const _new_x = parseFloat(heightText);
            if (!Number.isNaN(_new_x) && !(_new_x === undefined)) {
                isOk = true;
            } else {
                console.log("Not a valid number in height.");
            }
        } catch (e) {
            console.log("Not a valid number in height.");
        }
        return isOk;
    };

    const checkWireframeRadiusText = () => {
        const value = parseFloat(wireframeRadiusText);
        // Zero or negative would be a tube with no thickness or an inside-out one, so unlike the
        // other sizes here this one has to be strictly positive.
        return !Number.isNaN(value) && value > 0;
    };

    const checkNSidesText = () => {
        let isOk: boolean = false;
        try {
            const _new_x = parseFloat(nSidesText);
            if (!Number.isNaN(_new_x) && !(_new_x === undefined) && Number.isInteger(_new_x)) {
                isOk = true;
            } else {
                console.log("Not a valid number in n_sides.");
            }
        } catch (e) {
            console.log("Not a valid number in n_sides.");
        }
        return isOk;
    };

    const checkSize2Text = () => {
        let isOk: boolean = false;
        try {
            const _new_x = parseFloat(size2Text);
            if (!Number.isNaN(_new_x) && !(_new_x === undefined)) {
                isOk = true;
            } else {
                console.log("Not a valid number in size.");
            }
        } catch (e) {
            console.log("Not a valid number in size.");
        }
        return isOk;
    };

    const handleApply = () => {
        // A new one is its draft made real; an existing one is changed in place, so it keeps its
        // place in the list.
        if (objectNew) keepDraft();
        else dispatch(updateObject(theObject));
        // What is now in the store came from here, so the "take on changes made elsewhere" effect
        // must not mistake it for one. Without this the first edit after Apply was undone: the
        // stored copy differed from the edited one and was not the last published, so it was
        // copied back over the edit before the live sync could send it.
        lastPublishedRef.current = theObject;
        setSelectedOption(theObject.uniqueId);
        setObjectNew(false);
    };

    const updateTheRotation = useCallback(({ orientation = undefined }) => {
        setObject(prev => {
            // A cylinder or cone has no orientation of its own: turning it moves its far end.
            const axis = axisOfObject(prev);
            if (axis && orientation) {
                const length = Math.hypot(...axis.to.map((c, i) => c - axis.from[i]));
                const turned = withAxis(prev, orientation, length);
                const far = axisOfObject(turned).to;
                setEndPositionText(far.map(v => v.toFixed(3)).join(","));
                return turned;
            }
            return {
                ...prev,
                ...(orientation && { orientation }),
            };
        });
    }, []);

    /**
     * Live-update the scene while an existing object is being edited, so that changes take effect
     * without pressing Apply.
     *
     * This is deliberately one effect watching theObject rather than a dispatch inside each
     * handler. Every control already edits through setObject, so syncing from the result covers
     * all of them at once - and it cannot read a stale value, which a dispatch inside a handler
     * can: setObject only schedules the change, so anything dispatching straight afterwards sends
     * the object as it was before the edit.
     *
     * A new object is shown too, as a draft: in the store, so drawn like any other, but tagged
     * SOURCE_DRAFT - which keeps it out of the object list - until Apply keeps it. Closing the
     * editor, or moving it on to another object, without Apply takes the draft away again.
     */
    /**
     * Reseed the point rows whenever the path they belong to changes identity or length.
     *
     * Not on every change to the points: editing a coordinate leaves the count alone, so the row
     * being typed in is left as the user has it, half-finished values and all. Generating a CA
     * trace or adding a point does change the count, and those should refresh the rows.
     */
    const pathPointCount = theObject.type === "path" ? theObject.points.length : -1;
    useEffect(() => {
        if (theObject.type !== "path") return;
        setPointTexts(pointsToTexts(theObject.points));
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [theObject.uniqueId, pathPointCount]);

    const pendingSync = useRef<number | null>(null);
    /**
     * The last version of this object the dialog itself put into the store.
     *
     * This is what tells "the object changed because I changed it" from "the object changed
     * because something else did", which the dialog has no other way of knowing.
     */
    const lastPublishedRef = useRef<ThreeDObject | null>(null);

    /** The uniqueId of the new object's draft in the store, while there is one. */
    const draftIdRef = useRef<string | null>(null);
    const cancelPendingSync = () => {
        if (pendingSync.current !== null) {
            cancelAnimationFrame(pendingSync.current);
            pendingSync.current = null;
        }
    };
    /** The draft as this editor last put it in the store: anything else there was a handle drag. */
    const lastDraftRef = useRef<ThreeDObject | null>(null);
    /** The object last taken in from a handle drag on the draft. */
    const takenFromDraftRef = useRef<ThreeDObject | null>(null);
    const dropDraft = () => {
        if (draftIdRef.current) {
            // Its handles go with it.
            if (store.getState().generalStates.selectedThreeDObjectId === draftIdRef.current) dispatch(setSelectedThreeDObject(null));
            dispatch(removeObjectById(draftIdRef.current));
        }
        draftIdRef.current = null;
        lastDraftRef.current = null;
    };
    /** Apply on a new object: its draft, as it is now in the dialog, becomes an object of the scene. */
    const keepDraft = () => {
        cancelPendingSync();
        if (draftIdRef.current === theObject.uniqueId) dispatch(updateObject(theObject));
        else {
            dropDraft();
            dispatch(addObject(theObject));
        }
        draftIdRef.current = null;
    };
    // Closed without Apply: the draft goes with the editor.
    useEffect(() => () => dropDraft(), []);
    // Moved on to an existing object without Apply: likewise.
    useEffect(() => {
        if (!objectNew) dropDraft();
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [objectNew]);

    useEffect(() => {
        if (objectNew) {
            cancelPendingSync();
            // Taken in from a handle drag: the store has it already, and sending it back a frame
            // later could put an older drag position over a newer one.
            if (theObject === takenFromDraftRef.current) return;
            pendingSync.current = requestAnimationFrame(() => {
                pendingSync.current = null;
                const draft = { ...theObject, tags: { ...theObject.tags, [TAG_SOURCE]: SOURCE_DRAFT } };
                lastDraftRef.current = draft;
                if (draftIdRef.current === theObject.uniqueId) dispatch(updateObject(draft));
                else {
                    dropDraft();
                    lastDraftRef.current = draft;
                    dispatch(addObject(draft));
                    draftIdRef.current = theObject.uniqueId;
                }
            });
            return cancelPendingSync;
        }

        // Push only what this dialog itself changed.
        //
        // This used to re-run whenever the store changed and push its own copy whenever the two
        // differed, which made it fight anything else editing the same object: drag a handle in
        // the view and the dialog put the old position straight back, once per frame, so the
        // object appeared not to move at all.
        if (theObject === lastPublishedRef.current) return;

        // Coalesce to at most one dispatch per frame. Dragging the rotation canvas fires mousemove
        // far more often than the scene can rebuild its buffers, and every dispatch rebuilds them.
        if (pendingSync.current !== null) cancelAnimationFrame(pendingSync.current);
        pendingSync.current = requestAnimationFrame(() => {
            pendingSync.current = null;
            lastPublishedRef.current = theObject;
            dispatch(updateObject(theObject));
        });
        return () => {
            if (pendingSync.current !== null) {
                cancelAnimationFrame(pendingSync.current);
                pendingSync.current = null;
            }
        };
    }, [theObject, objectNew, dispatch]);

    /**
     * ...and take on changes made elsewhere, rather than ignoring them.
     *
     * The other half of not fighting: if the dialog kept its own copy while the handles moved the
     * object, its boxes would show the wrong numbers and the next edit made here would carry the
     * object back to where it used to be.
     */
    useEffect(() => {
        if (objectNew) {
            // The draft moved by its handles: taken in (without its draft tag, which only the store
            // copy carries), and placed by hand, so no longer following the view.
            const draft = draftIdRef.current ? threeDObjects.find(obj => obj.uniqueId === draftIdRef.current) : undefined;
            if (!draft || !lastDraftRef.current || draft === lastDraftRef.current) return;
            const taken = { ...draft, tags: theObject.tags } as ThreeDObject;
            lastDraftRef.current = draft;
            takenFromDraftRef.current = taken;
            setFollowsView(false);
            setObject(taken);
            seedTextsFromObject(taken);
            seedRotationFromObject(taken);
            return;
        }
        const stored = threeDObjects.find(obj => obj.uniqueId === theObject.uniqueId);
        if (!stored || stored === theObject || stored === lastPublishedRef.current) return;
        lastPublishedRef.current = stored;
        setObject(stored);
        seedTextsFromObject(stored);
        seedRotationFromObject(stored);
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [threeDObjects, objectNew, theObject]);

    /**
     * Follow the selection made in the 3D view, so that clicking an object here shows its
     * settings rather than leaving the dialog editing something else.
     *
     * Only ever in that direction. The Handles toggle sets the selection to the object already
     * being edited, and clearing it sets nothing at all - so both leave this with nothing to do,
     * which is what keeps the two from chasing each other.
     */
    useEffect(() => {
        if (!selectedThreeDObjectId || selectedThreeDObjectId === theObject.uniqueId) return;
        const picked = threeDObjects.find(obj => obj.uniqueId === selectedThreeDObjectId);
        if (picked) selectExistingObject(picked);
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [selectedThreeDObjectId, threeDObjects]);

    /**
     * Point the shared text boxes at an object's actual values.
     *
     * There is one "size" box, one "size2" box and so on, shared by every shape, so without this
     * they keep whatever the last shape left in them. That is how a path came to show an inner
     * radius of 0.2 while having none: the box was still showing the annulus default, and since
     * nothing had been typed, no change event ever set it on the object.
     */
    /**
     * Point the rotation canvas at an object's actual orientation.
     *
     * The canvas draws from a quaternion of its own rather than from the object, so it has to be
     * told separately - and by everything that changes the object from outside the canvas, or it
     * goes on showing the orientation the object used to have.
     */
    const seedRotationFromObject = (obj: ThreeDObject) => {
        const axis = axisOfObject(obj);
        if (!("orientation" in obj) && !axis) return;
        // A cylinder or cone is shown turned along its axis, from its origin to its far end.
        const m4 = "orientation" in obj ? obj.orientation : orientationAlong(axis.from, axis.to);
        const m3 = [m4[0], m4[1], m4[2], m4[4], m4[5], m4[6], m4[8], m4[9], m4[10]];
        const q = quat4.create();
        quat4.fromMat3(q, m3);
        //The fact that I have to do this is slightly worrying.
        q[0] = -q[0];
        q[1] = -q[1];
        q[2] = -q[2];
        setQuat(q);
    };

    const seedTextsFromObject = (obj: ThreeDObject) => {
        setPositionText(obj.origin.map(v => v.toFixed(3)).join(","));
        if (obj.type === "cone") setEndPositionText(obj.top.map(v => v.toFixed(3)).join(","));
        if (obj.type === "cylinder") setEndPositionText(obj.end.map(v => v.toFixed(3)).join(","));
        if ("height" in obj) setHeightText(obj.height.toFixed(3));
        if ("radius" in obj) {
            console.log("Setting 'Radius' to ", obj.radius.toFixed(3));
            setSizeText(obj.radius.toFixed(3));
        }
        // The polyhedra size themselves through `scale` rather than `radius`.
        if ("scale" in obj) setSizeText(obj.scale.toFixed(3));
        if ("inner_radius" in obj) setSize2Text(obj.inner_radius.toFixed(3));
        if ("scalexyz" in obj) setScaleXYZText(obj.scalexyz.map(v => v.toFixed(3)).join(","));
        if (obj.type === "plane")
            setPlaneSizeText(
                obj.scalexyz
                    .slice(0, 2)
                    .map(v => v.toFixed(3))
                    .join(",")
            );
        if ("major_radius" in obj) setSizeText(obj.major_radius.toFixed(3));
        if ("minor_radius" in obj) setSize2Text(obj.minor_radius.toFixed(3));
        if ("sweep_angle" in obj) setSweepAngleText(obj.sweep_angle.toFixed(3));
        setWireframeRadiusText(
            "wireframe_radius" in obj && obj.wireframe_radius !== undefined
                ? obj.wireframe_radius.toFixed(3)
                : DEFAULT_WIREFRAME_RADIUS.toFixed(3)
        );
        // A frustum's two radii take both boxes, so they come after the single-radius cases.
        if (obj.type === "frustum" || obj.type === "flatfrustum") {
            setSizeText(obj.bottom_radius.toFixed(3));
            setSize2Text(obj.top_radius.toFixed(3));
        }
        if (obj.type === "prism" || obj.type === "flatfrustum" || obj.type === "pyramid") {
            setNSidesText(obj.n_sides.toFixed(0));
        }
    };

    const updateTheObject = (
        {
            x = undefined,
            y = undefined,
            z = undefined,
            x2 = undefined,
            y2 = undefined,
            z2 = undefined,
            xscale = undefined,
            yscale = undefined,
            zscale = undefined,
            colour = undefined,
            size = undefined,
            size2 = undefined,
            height = undefined,
            sweep_angle = undefined,
            wireframe = undefined,
            wireframe_radius = undefined,
            n_sides = undefined,
        },
        objectType
    ) => {
        if (objectType !== theObject.type) {
            // Where the old shape was: a new one at the centre of the view stays there.
            const created = createNewObject(objectType);
            const newObject = created && withOriginAt(created, theObject.origin);
            if (newObject) {
                newObject.uniqueId = theObject.uniqueId;
                newObject.colour = colour ?? theObject.colour;
                setObject(newObject);
                // Otherwise the boxes go on showing the previous shape's values, which are then
                // silently not what the new object holds.
                seedTextsFromObject(newObject);
            }
        } else {
            setObject(prev => ({
                ...prev,
                ...(colour && { colour }),
                ...(x !== undefined &&
                    y !== undefined &&
                    z !== undefined &&
                    "origin" in prev && {
                        origin: [Number(x), Number(y), Number(z)] as [number, number, number],
                    }),
                ...(x2 !== undefined &&
                    y2 !== undefined &&
                    z2 !== undefined &&
                    "top" in prev && {
                        top: [Number(x2), Number(y2), Number(z2)] as [number, number, number],
                    }),
                ...(xscale !== undefined &&
                    yscale !== undefined &&
                    zscale !== undefined &&
                    "scalexyz" in prev && {
                        scalexyz: [Number(xscale), Number(yscale), Number(zscale)] as [number, number, number],
                    }),
                ...(x2 !== undefined &&
                    y2 !== undefined &&
                    z2 !== undefined &&
                    "end" in prev && {
                        end: [Number(x2), Number(y2), Number(z2)] as [number, number, number],
                    }),
                ...(size !== undefined &&
                    "radius" in prev && {
                        radius: Number(size),
                    }),
                ...(size !== undefined &&
                    "bottom_radius" in prev && {
                        bottom_radius: Number(size),
                    }),
                ...(size !== undefined &&
                    "scale" in prev && {
                        scale: Number(size),
                    }),
                ...(size !== undefined &&
                    "major_radius" in prev && {
                        major_radius: Number(size),
                    }),
                ...(size2 !== undefined &&
                    "minor_radius" in prev && {
                        minor_radius: Number(size2),
                    }),
                ...(size2 !== undefined &&
                    "top_radius" in prev && {
                        top_radius: Number(size2),
                    }),
                ...(size2 !== undefined &&
                    "inner_radius" in prev && {
                        inner_radius: Number(size2),
                    }),
                ...(height !== undefined &&
                    "height" in prev && {
                        height: Number(height),
                    }),
                ...(sweep_angle !== undefined &&
                    "sweep_angle" in prev && {
                        sweep_angle: Number(sweep_angle),
                    }),
                ...(wireframe !== undefined &&
                    isWireframeableType(prev.type) && {
                        wireframe: Boolean(wireframe),
                    }),
                ...(wireframe_radius !== undefined &&
                    isWireframeableType(prev.type) && {
                        wireframe_radius: Number(wireframe_radius),
                    }),
                ...(n_sides !== undefined &&
                    "n_sides" in prev && {
                        n_sides: Number(n_sides),
                    }),
            }));
        }
    };

    /**
     * Point the whole dialog at an object that already exists.
     *
     * One function for it, called by the dropdown and by a click in the 3D view, because every
     * piece of state that shadows the object - the text boxes, the rotation canvas - has to be
     * reseeded and any that is missed goes on showing the object that was there before.
     */
    const selectExistingObject = (existingObject: ThreeDObject) => {
        setObjectNew(false);
        setSelectedOption(existingObject.uniqueId);
        // Selecting is not editing: mark it published so the sync below leaves it alone.
        lastPublishedRef.current = existingObject;
        seedTextsFromObject(existingObject);
        seedRotationFromObject(existingObject);
        setObject(existingObject);
    };

    const handleObjectChange = (evt: React.ChangeEvent<HTMLSelectElement>) => {
        if (evt.target.value === "new") {
            const fresh = newObjectAtViewCentre();
            setFollowsView(true);
            setObjectNew(true);
            setSelectedOption("new");
            setPositionText(originText(fresh));
            setEndPositionText("0,0,1");
            setScaleXYZText("1,1,1");
            setNSidesText("4");
            setSizeText("1");
            setSize2Text("0.2");
            setHeightText("5");
            setPlaneSizeText("5,5");
            setSweepAngleText("90");
            setWireframeRadiusText(DEFAULT_WIREFRAME_RADIUS.toFixed(3));
            setObject(fresh);
        } else {
            try {
                const existingObject = threeDObjects.find(element => element.uniqueId === evt.target.value);
                selectExistingObject(existingObject);
            } catch (e) {
                console.log("Some problem?");
                console.log(e);
            }
        }
    };

    const handleMouseMove = useCallback(
        evt => {
            if (!mouseHeldDown) return;
            const [x, y] = getXY(evt);
            const [dx, dy] = [xyDown[0] - x, xyDown[1] - y];

            // Rotate about the camera's axes, not the world's. Screen right and screen up are carried
            // back into world space through the inverse of the scene rotation - the same derivation
            // mgWebGL uses for its own `right` and `up` vectors when panning. Using the world axes
            // instead is why a drag only behaved as expected while the scene sat at its unit rotation.
            //
            // The object's orientation itself stays in world space; only the frame the drag is
            // expressed in has changed.
            const invSceneQuat = quat4.create();
            quat4Inverse(sceneQuat, invSceneQuat);
            const invSceneMat = quatToMat4(invSceneQuat);

            const rot_x_axis = vec3.create();
            const rot_y_axis = vec3.create();
            vec3.set(rot_x_axis, 1.0, 0.0, 0.0);
            vec3.set(rot_y_axis, 0.0, 1.0, 0.0);
            vec3.transformMat4(rot_x_axis, rot_x_axis, invSceneMat);
            vec3.transformMat4(rot_y_axis, rot_y_axis, invSceneMat);

            // dx/dy are canvas deltas, so dy is positive when the mouse moves UP the screen. The
            // horizontal drag already reads as a trackball (drag right, the front face swings right);
            // the vertical one needs no extra negation to match, because the canvas y-down convention
            // has already supplied one.
            const xQ = createQuatFromAngle(dy, rot_x_axis);
            const yQ = createQuatFromAngle(dx, rot_y_axis);
            quat4.multiply(xQ, xQ, yQ);
            quat4.multiply(myQuat, myQuat, xQ);

            setQuat(myQuat);
            setXYDown([x, y]);

            drawCanvas();
            updateTheRotation({ orientation: Array.from(quatToMat4(myQuat)) });
        },
        [mouseHeldDown, xyDown, myQuat, sceneQuat, drawCanvas, updateTheRotation]
    );

    const handleMouseDown = useCallback(evt => {
        const [x, y] = getXY(evt);
        setXYDown([x, y]);
        setMouseHeldDown(true);
    }, []);

    const handleMouseUp = useCallback(evt => {
        setMouseHeldDown(false);
        const [x, y] = getXY(evt);
        setXYDown([x, y]);
    }, []);

    useEffect(() => {
        drawCanvas();
    }, [canvasRef, theObject.type, drawCanvas]);

    useEffect(() => {
        if (!canvasRef) return;

        if (!canvasRef.current) return;

        canvasRef.current.addEventListener("mousemove", handleMouseMove, false);
        canvasRef.current.addEventListener("mousedown", handleMouseDown, false);
        canvasRef.current.addEventListener("mouseup", handleMouseUp, false);

        return () => {
            if (canvasRef.current !== null) {
                canvasRef.current.removeEventListener("mousemove", handleMouseMove);
                canvasRef.current.removeEventListener("mousedown", handleMouseDown);
                canvasRef.current.removeEventListener("mouseup", handleMouseUp);
            }
        };
    }, [theObject.type, canvasRef, handleMouseMove, handleMouseUp, handleMouseDown]);

    const handleColorChange = (color: string) => {
        updateTheObject({ colour: color }, theObject.type);
    };

    /**
     * A number box with +/- buttons over one of the shared size texts, which Apply still checks
     * and a change of shape seeds from: the two are kept in step.
     */
    const numberField = (
        label: string,
        text: string,
        setText: (text: string) => void,
        apply: (value: number) => void,
        opts: { step: number; decimalDigits?: number; integer?: boolean; minMax?: [number, number] }
    ) => {
        const parsed = parseFloat(text);
        return (
            <MoorhenNumberInput
                label={label}
                type="number"
                value={Number.isFinite(parsed) ? parsed : null}
                buttonSteps={opts.step}
                decimalDigits={opts.decimalDigits}
                integer={opts.integer}
                minMax={opts.minMax}
                allowNegativeValues={false}
                setValue={value => {
                    setText(String(value));
                    apply(value);
                }}
            />
        );
    };

    const footer = (
        <>
            <MoorhenStack direction="line">
                {!objectNew && (
                    <MoorhenButton className="m-2" variant="danger" onClick={handleDelete}>
                        Delete
                    </MoorhenButton>
                )}
                <MoorhenButton
                    className="m-2"
                    onClick={centreOnObject}
                    tooltip="Put the view on this object. A path centres on the whole of itself; middle-click one in the view to centre on the part under the pointer instead"
                >
                    Centre on
                </MoorhenButton>
                <MoorhenButton className="m-2" onClick={handleApply} disabled={!checkPositionText()}>
                    Apply
                </MoorhenButton>
            </MoorhenStack>
        </>
    );

    let existingColour = null;
    if (theObject.colour && theObject.colour !== "gradient") {
        if (theObject.colour.startsWith("#") && theObject.colour.length === 9) {
            existingColour = hexToRGB(getHexForCanvasColourName(theObject.colour.substring(0, 7)));
        } else {
            existingColour = hexToRGB(getHexForCanvasColourName(theObject.colour));
        }
    }

    if (existingColour && existingColour.length === 4 && isNaN(existingColour[3]))
        existingColour[3] = !isNaN(selectedAlpha) ? selectedAlpha : 1.0;
    if (existingColour && existingColour.length === 3) existingColour[3] = !isNaN(selectedAlpha) ? selectedAlpha : 1.0;

    const drawMode = theObject.type;

    // Show what the panel asks for...
    useEffect(() => {
        if (props.editId === undefined || props.editId === selectedOption) return;
        handleObjectChange({ target: { value: props.editId } } as React.ChangeEvent<HTMLSelectElement>);
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [props.editId]);
    // ...and tell it when the editor moves on to an object by itself.
    useEffect(() => {
        if (selectedOption !== "new") props.onEditIdChange?.(selectedOption);
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [selectedOption]);

    /** Text in the scene with the object: at its origin, or mid-sweep outside an arc. */
    const labelInput = (
        <MoorhenTextInput
            label="Label"
            text={theObject.label ?? ""}
            placeholder="None"
            setText={text => setObject(prev => ({ ...prev, label: text || undefined }))}
        />
    );
    const colourRow = (
        <MoorhenStack direction="line">
            <span>Colour</span>
            <MoorhenColourPicker
                colour={existingColour !== null ? existingColour : [1, 0, 0, selectedAlpha]}
                setColour={color => {
                    setSelectedAlpha(color[3]);
                    handleColorChange(rgbToHex(color[0], color[1], color[2]) + componentToHex(Math.floor(color[3] * 255)));
                }}
                useAlpha={true}
                showOpacity={true}
                position="bottom"
                tooltip="Change colour"
            />
        </MoorhenStack>
    );
    // Geometry locked (an angle kept from the Vectors panel, say): only its colour and label are
    // offered. The rest stays mounted, hidden: the rotation canvas sets itself
    // up once, on mount.
    const fixedGeometry = !objectNew && !!theObject.geometryLocked;
    /** A cylinder's or cone's two ends, for its Length. */
    const objectAxis = axisOfObject(theObject);

    return (
        <>
            {fixedGeometry && (
                <MoorhenStack card inputGrid>
                    {labelInput}
                    {colourRow}
                </MoorhenStack>
            )}
            <div style={{ display: fixedGeometry ? "none" : "contents" }}>
                <MoorhenStack card inputGrid>
                    <MoorhenSelect
                        label="Type"
                        ref={drawModeRef}
                        value={theObject.type}
                        onChange={evt => {
                            updateTheObject({}, evt.target.value);
                        }}
                    >
                        <option value="sphere">Sphere</option>
                        <option value="cylinder">Cylinder</option>
                        <option value="cone">Cone</option>
                        <option value="frustum">Frustum</option>
                        <option value="flatfrustum">Flat-Sided Frustum</option>
                        <option value="prism">Prism</option>
                        <option value="pyramid">Pyramid</option>
                        <option value="cube">Cube</option>
                        <option value="cuboid">Cuboid</option>
                        <option value="ellipsoid">Ellipsoid</option>
                        <option value="plane">Plane</option>
                        <option value="disc">Disc</option>
                        <option value="annulus">Annulus</option>
                        <option value="arc">Arc</option>
                        <option value="capsule">Capsule</option>
                        <option value="helix">Helix</option>
                        <option value="tetrahedron">Tetrahedron</option>
                        <option value="octahedron">Octahedron</option>
                        <option value="dodecahedron">Dodecahedron</option>
                        <option value="icosahedron">Icosahedron</option>
                        <option value="football">Football</option>
                        <option value="truncatedoctahedron">Truncated Octahedron</option>
                        <option value="cuboctahedron">Cuboctahedron</option>
                        <option value="rhombicdodecahedron">Rhombic Dodecahedron</option>
                        <option value="torus">Torus</option>
                        <option value="path">Path</option>
                    </MoorhenSelect>
                    {!fixedGeometry && labelInput}
                </MoorhenStack>
                <MoorhenCoordinateInput
                    title={drawMode === "cylinder" ? "Start" : drawMode === "cone" ? "Base" : "Position"}
                    value={theObject.origin}
                    step={POSITION_STEP}
                    onChange={setObjectOrigin}
                >
                    <MoorhenButton
                        size="sm"
                        onClick={moveToCurrentOrigin}
                        disabled={!objectNew && !!theObject.locked}
                        tooltip="Move this object to the centre of the view. A cylinder's end or a cone's top moves with it, keeping its length and direction"
                    >
                        Current origin
                    </MoorhenButton>
                    {objectNew && !(theObject.type === "path" && theObject.section_tags.length > 0) && (
                        <MoorhenToggle
                            label="Follow the view centre"
                            checked={followsView}
                            onChange={evt => setFollowsView(evt.target.checked)}
                        />
                    )}
                </MoorhenCoordinateInput>
                {theObject.type === "cylinder" && (
                    <MoorhenCoordinateInput title="End" value={theObject.end} step={POSITION_STEP} onChange={setObjectSecondPoint} />
                )}
                {theObject.type === "cone" && (
                    <MoorhenCoordinateInput title="Top" value={theObject.top} step={POSITION_STEP} onChange={setObjectSecondPoint} />
                )}
                {theObject.type === "plane" && (
                    <MoorhenCoordinateInput
                        title="Size"
                        labels={["x", "y"]}
                        allowNegativeValues={false}
                        value={theObject.scalexyz.slice(0, 2)}
                        onChange={([xscale, yscale]) => setObjectScales([xscale, yscale, 1])}
                    />
                )}
                {(theObject.type === "cuboid" || theObject.type === "ellipsoid") && (
                    <MoorhenCoordinateInput
                        title="Scales"
                        allowNegativeValues={false}
                        value={theObject.scalexyz}
                        onChange={setObjectScales}
                    />
                )}
                <MoorhenStack card inputGrid>
                    {drawMode === "path" && (
                        <>
                            <MoorhenMoleculeSelect ref={moleculeSelectRef} molecules={molecules} style={{ width: "20rem" }} />
                            <MoorhenStack direction="line">
                                <MoorhenToggle label="Spline" checked={splinePath} onChange={() => setSplinePath(!splinePath)} />
                                <MoorhenButton
                                    label="Get backbone"
                                    onClick={() => {
                                        getPointsFromBackboneTrace();
                                    }}
                                    tooltip="Replace this path's points with a backbone trace of the selected molecule: alpha carbons for protein, phosphates for nucleic acid"
                                />
                            </MoorhenStack>
                            <span>
                                {theObject.type === "path" && theObject.points.length > 0
                                    ? `${theObject.points.length / 3} points in ${Math.max(1, theObject.run_starts?.length ?? 1)} run(s)`
                                    : "No points yet"}
                            </span>
                            <span />
                            {theObject.type === "path" &&
                                pointTexts.length <= MAX_EDITABLE_POINTS &&
                                pointTexts.map((_text, i) => (
                                    <MoorhenCoordinateInput
                                        key={`point-${i}`}
                                        title={`Point ${i + 1}`}
                                        value={theObject.points.slice(3 * i, 3 * i + 3)}
                                        step={POSITION_STEP}
                                        onChange={xyz => {
                                            if (theObject.type !== "path") return;
                                            const points = [...theObject.points];
                                            xyz.forEach((value, c) => {
                                                points[3 * i + c] = value;
                                            });
                                            setPathPoints(points);
                                        }}
                                    />
                                ))}
                            {theObject.type === "path" && pointTexts.length > MAX_EDITABLE_POINTS && (
                                <MoorhenStack direction="line">
                                    <span>Too many points to list; clear them to edit by hand.</span>
                                    <span></span>
                                </MoorhenStack>
                            )}
                            <MoorhenStack direction="line">
                                <MoorhenButton
                                    label="Add point"
                                    onClick={() => {
                                        if (theObject.type !== "path") return;
                                        const points = [...theObject.points];
                                        const last = points.length - 3;
                                        // Offset along x from the last point, so the new one is
                                        // somewhere visible rather than buried inside its neighbour.
                                        points.push((points[last] ?? 0) + 2, points[last + 1] ?? 0, points[last + 2] ?? 0);
                                        setPathPoints(points);
                                    }}
                                    tooltip="Append a point two units along x from the last"
                                />
                                <MoorhenButton
                                    label="Remove last"
                                    disabled={theObject.type !== "path" || theObject.points.length <= 6}
                                    onClick={() => {
                                        if (theObject.type !== "path") return;
                                        setPathPoints(theObject.points.slice(0, -3));
                                    }}
                                    tooltip="A path needs two points, so the last pair cannot be removed"
                                />
                                <MoorhenButton
                                    label="Clear"
                                    onClick={() => setPathPoints([0, 0, 0, 5, 0, 0], [0])}
                                    tooltip="Back to two points, discarding any generated trace"
                                />
                            </MoorhenStack>
                            <span />
                        </>
                    )}
                    {(drawMode === "sphere" ||
                        drawMode === "cylinder" ||
                        drawMode === "cone" ||
                        drawMode === "disc" ||
                        drawMode === "annulus" ||
                        drawMode === "capsule" ||
                        drawMode === "path") && (
                        <>
                            {numberField("Radius", sizeText, setSizeText, n => updateTheObject({ size: n }, theObject.type), {
                                step: 0.1,
                                decimalDigits: 2,
                            })}
                        </>
                    )}
                    {objectAxis && (
                        // Its size along its axis, as the oriented shapes' height: the far end moves.
                        <MoorhenNumberInput
                            label="Length"
                            type="number"
                            value={Math.hypot(...objectAxis.to.map((c, i) => c - objectAxis.from[i]))}
                            buttonSteps={0.1}
                            decimalDigits={2}
                            allowNegativeValues={false}
                            setValue={value => {
                                const length = Number(value);
                                if (!Number.isFinite(length) || length <= 0) return;
                                const turned = withAxis(theObject, orientationAlong(objectAxis.from, objectAxis.to), length);
                                setFollowsView(false);
                                setObject(turned);
                                setEndPositionText(
                                    axisOfObject(turned)
                                        .to.map(v => v.toFixed(3))
                                        .join(",")
                                );
                            }}
                        />
                    )}
                    {(drawMode === "pyramid" || drawMode === "prism") && (
                        <>
                            {numberField("Size", sizeText, setSizeText, n => updateTheObject({ size: n }, theObject.type), {
                                step: 0.1,
                                decimalDigits: 2,
                            })}
                        </>
                    )}
                    {(drawMode === "frustum" || drawMode === "flatfrustum") && (
                        <>
                            {numberField("Bottom size", sizeText, setSizeText, n => updateTheObject({ size: n }, theObject.type), {
                                step: 0.1,
                                decimalDigits: 2,
                            })}
                            {numberField("Top size", size2Text, setSize2Text, n => updateTheObject({ size2: n }, theObject.type), {
                                step: 0.1,
                                decimalDigits: 2,
                            })}
                        </>
                    )}
                    {(drawMode === "torus" || drawMode === "arc" || drawMode === "helix") && (
                        <>
                            {numberField("Major radius", sizeText, setSizeText, n => updateTheObject({ size: n }, theObject.type), {
                                step: 0.1,
                                decimalDigits: 2,
                            })}
                        </>
                    )}
                    {(drawMode === "annulus" || drawMode === "path") && (
                        <>
                            {numberField("Inner radius", size2Text, setSize2Text, n => updateTheObject({ size2: n }, theObject.type), {
                                step: 0.1,
                                decimalDigits: 2,
                            })}
                        </>
                    )}
                    {(drawMode === "torus" || drawMode === "arc" || drawMode === "helix") && (
                        <>
                            {numberField("Minor radius", size2Text, setSize2Text, n => updateTheObject({ size2: n }, theObject.type), {
                                step: 0.1,
                                decimalDigits: 2,
                            })}
                        </>
                    )}
                    {(drawMode === "tetrahedron" ||
                        drawMode === "cube" ||
                        drawMode === "octahedron" ||
                        drawMode === "dodecahedron" ||
                        drawMode === "icosahedron" ||
                        drawMode === "football" ||
                        drawMode === "truncatedoctahedron" ||
                        drawMode === "cuboctahedron" ||
                        drawMode === "rhombicdodecahedron") && (
                        <>
                            {numberField("Size", sizeText, setSizeText, n => updateTheObject({ size: n }, theObject.type), {
                                step: 0.1,
                                decimalDigits: 2,
                            })}
                        </>
                    )}
                    {(drawMode === "frustum" ||
                        drawMode === "flatfrustum" ||
                        drawMode === "prism" ||
                        drawMode === "pyramid" ||
                        drawMode === "capsule" ||
                        drawMode === "helix") && (
                        <>
                            {numberField("Height", heightText, setHeightText, n => updateTheObject({ height: n }, theObject.type), {
                                step: 0.1,
                                decimalDigits: 2,
                            })}
                        </>
                    )}
                    {(drawMode === "arc" || drawMode === "helix") && (
                        <>
                            {numberField(
                                "Sweep angle (degrees)",
                                sweepAngleText,
                                setSweepAngleText,
                                n => updateTheObject({ sweep_angle: n }, theObject.type),
                                { step: 5, decimalDigits: 1 }
                            )}
                        </>
                    )}
                    {(drawMode === "prism" || drawMode === "pyramid" || drawMode === "flatfrustum") && (
                        <>
                            {numberField(
                                "Number of sides",
                                nSidesText,
                                setNSidesText,
                                n => updateTheObject({ n_sides: n }, theObject.type),
                                { step: 1, integer: true, minMax: [3, 64] }
                            )}
                        </>
                    )}
                    {isWireframeableType(drawMode) && (
                        <>
                            <MoorhenToggle
                                label="Wireframe"
                                checked={"wireframe" in theObject && theObject.wireframe === true}
                                onChange={() => {
                                    const current = "wireframe" in theObject && theObject.wireframe === true;
                                    updateTheObject({ wireframe: !current }, theObject.type);
                                }}
                            />
                            <span />
                        </>
                    )}
                    {isWireframeableType(drawMode) && "wireframe" in theObject && theObject.wireframe === true && (
                        <>
                            {numberField(
                                "Wire thickness",
                                wireframeRadiusText,
                                setWireframeRadiusText,
                                n => {
                                    if (n > 0) updateTheObject({ wireframe_radius: n }, theObject.type);
                                },
                                { step: 0.01, decimalDigits: 3 }
                            )}
                        </>
                    )}
                    {(drawMode === "cube" ||
                        drawMode === "cuboid" ||
                        drawMode === "tetrahedron" ||
                        drawMode === "octahedron" ||
                        drawMode === "dodecahedron" ||
                        drawMode === "icosahedron" ||
                        drawMode === "football" ||
                        drawMode === "truncatedoctahedron" ||
                        drawMode === "cuboctahedron" ||
                        drawMode === "rhombicdodecahedron" ||
                        drawMode === "torus" ||
                        drawMode === "ellipsoid" ||
                        drawMode === "plane" ||
                        drawMode === "disc" ||
                        drawMode === "annulus" ||
                        drawMode === "arc" ||
                        drawMode === "capsule" ||
                        drawMode === "helix" ||
                        drawMode === "frustum" ||
                        drawMode === "flatfrustum" ||
                        drawMode === "prism" ||
                        drawMode === "pyramid" ||
                        drawMode === "cylinder" ||
                        drawMode === "cone") && (
                        <>
                            <span>Orientation</span>
                            <canvas ref={canvasRef} width={120} height={120}></canvas>
                        </>
                    )}
                    {!fixedGeometry && colourRow}
                    {(!objectNew || draftIdRef.current) && (
                        <MoorhenStack direction="line">
                            <MoorhenToggle
                                label="Show object handles"
                                checked={selectedThreeDObjectId === theObject.uniqueId}
                                onChange={() =>
                                    dispatch(
                                        setSelectedThreeDObject(selectedThreeDObjectId === theObject.uniqueId ? null : theObject.uniqueId)
                                    )
                                }
                                style={{ margin: "0.3rem" }}
                            />
                            <span />
                        </MoorhenStack>
                    )}
                </MoorhenStack>
            </div>
            {footer}
        </>
    );
};

export const Moorhen2DCanvasObjectsModal = () => {
    const width = useSelector((state: moorhen.State) => state.sceneSettings.width);
    const height = useSelector((state: moorhen.State) => state.sceneSettings.height);
    const resizeNodeRef = useRef<HTMLDivElement>(null);
    return (
        <MoorhenDraggableModalBase
            modalId={modalKeys.OVERLAYS2D}
            left={width / 6}
            top={height / 3}
            minHeight={50}
            minWidth={convertRemToPx(25)}
            maxHeight={convertViewtoPx(70, height)}
            maxWidth={convertViewtoPx(90, width)}
            enforceMaxBodyDimensions={true}
            overflowY="auto"
            overflowX="auto"
            headerTitle="3D objects"
            resizeNodeRef={resizeNodeRef}
            body={<Moorhen3DObjectsPanel />}
            footer={null}
        />
    );
};
