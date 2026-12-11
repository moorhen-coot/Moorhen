import {
    combineIntoSections, getEllipsoid, getFrustum, getTorus, mergeMeshes, placedMesh,
} from './shapeGeometry'
import { IDENTITY_ORIENTATION, createMeshInstances } from './meshInstancing'
import { ThreeDObject, centreOfObject, extentOfObject, hasOrientation } from '../store/threeDObjectsSlice'
import { MOORHEN_GIZMO_TAG_KIND } from '../utils/enums'
import { RootState } from '@/store'
import { Store } from '@reduxjs/toolkit'
import { selectMapRepresentation } from '../store/mapRepresentationsSlice'
import { currentRadius } from '../utils/Representation/mapRepresentationData'
import { MapSlicePlacement, sliceHalfSize } from '../utils/mapSlice/mapSlice'

/**
 * The manipulation handles: an arrow along each axis to move an object, and a ring about each to
 * turn it.
 *
 * Deliberately not part of the 3D objects themselves. Handles are interface, not data: they must
 * not be saved into a session, appear in the object list, or make the scene rebuild every time
 * one is dragged. So they are built here from the same mesh machinery, published as their own
 * buffers, and driven by a selection that lives in interface state.
 *
 * Only one object has handles at a time. With a scene of any size, handles on everything would
 * be a thicket in which nothing could be told apart from anything else.
 */

/** Proportions, in units where 1.0 is the tip of an arrow. */
const SHAFT_FROM = 0.12
const SHAFT_TO = 0.76
const SHAFT_RADIUS = 0.028
const HEAD_RADIUS = 0.085
const RING_RADIUS = 0.62
const RING_THICKNESS = 0.022
const ARROW_SIDES = 12
const RING_MAJOR_ACCU = 48
const RING_MINOR_ACCU = 6
/** Points around a ring offered to the pick test as its centre line. */
const RING_SPAN_POINTS = 24

/**
 * The free handle: a small ball where the three arrows meet, for moving in the plane facing the
 * viewer rather than along any one axis.
 *
 * A ball rather than a square or a disc because it looks the same from every direction, so the
 * gizmo needs to know nothing about where the camera is and never has to be rebuilt when the
 * view turns. Which way the drag actually goes is settled from the pointer ray when it is
 * grabbed, not from the geometry.
 *
 * It fits in the gap the arrows already leave: their shafts start at SHAFT_FROM.
 */
const FREE_RADIUS = 0.10
const FREE_SLICES = 16
const FREE_STACKS = 12

/**
 * How close to the free handle counts as being on it - more generous than for the arrows, and
 * larger than the ball is drawn.
 *
 * An arrow is a long line and can be grabbed anywhere along it; a ball is a point, and at the
 * same tolerance it is by far the hardest handle to hit. Reaching past where it is drawn costs
 * only the innermost fifth of each shaft, which is the part nobody aims at anyway.
 */
const FREE_PICK_RADIUS = 0.18

/**
 * ...and where it overlaps an arrow, it wins.
 *
 * Not a preference but a necessity: an arrow pointing towards the viewer projects onto the very
 * middle of the gizmo, and since its tip is nearer the eye than the ball at the centre, the
 * depth rule hands it every pick there. That is exactly the view in which the axis arrows are
 * useless and the free handle is the only one worth having, so it has to be the one taken.
 */
const FREE_PICK_PRIORITY = 1
/**
 * Neutral, because unlike the arrows it belongs to no axis - so it takes its contrast from the
 * background instead: dark on a light scene, light on a dark one.
 *
 * The same luminance weighting the renderer already uses to decide whether crosshairs should be
 * black or white, so the two agree about what counts as a dark background.
 */
const freeColour = (background: number[]): number[] => {
    const luminance = background[0] * 0.299 + background[1] * 0.587 + background[2] * 0.114
    return luminance < 0.5 ? [0.95, 0.95, 0.95, 1.0] : [0.15, 0.15, 0.15, 1.0]
}

/**
 * How close to a handle counts as being on it. Generous next to the geometry, because a handle is
 * thin and has to be easy to hit; the depth preference sorts out any overlap between them.
 */
const PICK_RADIUS = 0.1

/**
 * World size per unit of zoom, so that the handles stay the same size on screen however far in
 * or out you are. Moorhen's zoom is world units per screen unit - clickTol scales with it the
 * same way - so a world size proportional to zoom is a constant size to look at.
 */
const SIZE_PER_ZOOM = 7.0

/**
 * ...but never smaller than this much more than the object itself.
 *
 * A constant size on screen is the right behaviour while the object is small in view, and the
 * wrong one as soon as you zoom into a large object: the handles stay put while the object grows
 * around them until it has swallowed them, and there is nothing left to grab. Taking whichever
 * is larger keeps them reachable at every zoom, at the cost of handles that grow with the object
 * once you are close enough for that to matter.
 */
const CLEARANCE = 1.3

/**
 * The rotation taking a mesh built along z onto each axis, as column-major [u, w, axis].
 *
 * Written out rather than derived: there are three of them, they never change, and the reader
 * can check them by eye.
 */
const AXES: { name: string; direction: number[]; orientation: number[]; colour: number[] }[] = [
    {
        name: "x",
        direction: [1, 0, 0],
        orientation: [0, 1, 0, 0, 0, 0, 1, 0, 1, 0, 0, 0, 0, 0, 0, 1],
        colour: [0.95, 0.26, 0.26, 1.0],
    },
    {
        name: "y",
        direction: [0, 1, 0],
        orientation: [0, 0, 1, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 0, 1],
        colour: [0.30, 0.80, 0.33, 1.0],
    },
    {
        name: "z",
        direction: [0, 0, 1],
        orientation: IDENTITY_ORIENTATION,
        colour: [0.31, 0.51, 0.96, 1.0],
    },
]

/** An arrow along the axis: a shaft with a cone on the end, as one mesh. */
const arrowMesh = (orientation: number[], scale: number) => {
    const shaftLength = SHAFT_TO - SHAFT_FROM
    const shaft = placedMesh(
        getFrustum(ARROW_SIDES, 1, false),
        [SHAFT_RADIUS * scale, SHAFT_RADIUS * scale, shaftLength * scale],
        orientation,
        [0, 0, 0]
    )
    const head = placedMesh(
        getFrustum(ARROW_SIDES, 0, false),
        [HEAD_RADIUS * scale, HEAD_RADIUS * scale, (1 - SHAFT_TO) * scale],
        orientation,
        [0, 0, 0]
    )
    // getFrustum is centred on the origin, so each piece is slid along the axis to sit where it
    // belongs: the shaft spanning SHAFT_FROM..SHAFT_TO and the head from there to the tip.
    const along = (mesh: typeof shaft, distance: number) =>
        placedMesh(mesh, [1, 1, 1], IDENTITY_ORIENTATION, [
            orientation[8] * distance * scale,
            orientation[9] * distance * scale,
            orientation[10] * distance * scale,
        ])
    return mergeMeshes(
        along(shaft, (SHAFT_FROM + SHAFT_TO) / 2),
        along(head, (SHAFT_TO + 1) / 2)
    )
}

/** A ring about the axis, for turning. */
const ringMesh = (orientation: number[], scale: number) =>
    placedMesh(
        getTorus(RING_THICKNESS / RING_RADIUS, RING_MAJOR_ACCU, RING_MINOR_ACCU),
        [RING_RADIUS * scale, RING_RADIUS * scale, RING_RADIUS * scale],
        orientation,
        [0, 0, 0]
    )

/** The ring's own circle, as the centre line the pick test measures against. */
const ringSpan = (orientation: number[], scale: number) => {
    const span: number[] = []
    for (let i = 0; i <= RING_SPAN_POINTS; i++) {
        const angle = (2 * Math.PI * i) / RING_SPAN_POINTS
        const local = [Math.cos(angle) * RING_RADIUS * scale, Math.sin(angle) * RING_RADIUS * scale, 0]
        span.push(
            orientation[0] * local[0] + orientation[4] * local[1] + orientation[8] * local[2],
            orientation[1] * local[0] + orientation[5] * local[1] + orientation[9] * local[2],
            orientation[2] * local[0] + orientation[6] * local[1] + orientation[10] * local[2]
        )
    }
    return span
}

/**
 * What the handles are on: a 3D object, or a map's 2D slice (mapSlice.ts), which is placed the same
 * way - an origin and, for turning, an orientation - and so moves and turns by the same handles.
 *
 * At most one of them at a time (setSelectedThreeDObject and setMovingMapSlice each clear the other).
 */
export type HandleTarget =
    | { kind: 'object'; object: ThreeDObject; centre: [number, number, number]; extent: number; turnable: boolean }
    | { kind: 'mapSlice'; representationId: string; slice: MapSlicePlacement; centre: [number, number, number]; extent: number; turnable: true }

export const handleTargetOf = (state: RootState): HandleTarget | null => {
    const representationId = state.generalStates.movingMapSlice
    if (representationId !== null && representationId !== undefined) {
        // The slice of a map's display record (map-display.md)
        const record = selectMapRepresentation(state, representationId)
        const slice = record?.slice
        // A slice offers handles only while it is on the screen.
        if (!slice || !record.visible || record.style !== 'slice') {
            return null
        }
        const map = state.maps.find(item => item.uniqueId === record.mapUid)
        return {
            kind: 'mapSlice',
            representationId,
            slice: { origin: slice.origin, orientation: slice.orientation },
            centre: [...slice.origin] as [number, number, number],
            extent: sliceHalfSize(currentRadius(record), map?.suggestedRadius),
            turnable: true,
        }
    }
    const selectedId = state.generalStates.selectedThreeDObjectId
    if (!selectedId) {
        return null
    }
    const object = state.threeDObjects.objects.find(item => item.uniqueId === selectedId)
    // A locked object offers no handles. Selecting one still works - you can look at it, centre
    // on it and read its properties - but there is nothing to drag, because its geometry follows
    // from whatever owns it rather than from where the user last left it.
    // Nor a hidden one: there would be handles round nothing.
    if (!object || object.locked || object.visible === false) {
        return null
    }
    // Nor one whose geometry is locked. A draft does, if asked: its editor takes the drag in.
    if (object.geometryLocked) {
        return null
    }
    return { kind: 'object', object, centre: centreOfObject(object), extent: extentOfObject(object), turnable: hasOrientation(object) || object.type === 'cylinder' || object.type === 'cone' }
}

/**
 * The handles for one object, or a map's slice.
 *
 * One buffer per axis rather than one for the whole gizmo, because colour is a per-instance
 * attribute: three buffers is what lets x, y and z be told apart. Within each, the arrow and the
 * ring are sections, so hovering lights the one under the pointer and its label says which it is.
 */
export const getGizmoBuffers = async (store: Store<RootState>): Promise<any> => {
    const state = store.getState()
    const target = handleTargetOf(state)
    if (!target) {
        return []
    }

    const centre = target.centre
    const scale = Math.max(SIZE_PER_ZOOM * state.sceneSettings.zoom, target.extent * CLEARANCE)
    const turnable = target.turnable

    const meshes = createMeshInstances()
    AXES.forEach(axis => {
        const parts = [
            {
                mesh: arrowMesh(axis.orientation, scale),
                span: [
                    axis.direction[0] * SHAFT_FROM * scale,
                    axis.direction[1] * SHAFT_FROM * scale,
                    axis.direction[2] * SHAFT_FROM * scale,
                    axis.direction[0] * scale,
                    axis.direction[1] * scale,
                    axis.direction[2] * scale,
                ],
            },
        ]
        const tags = [`translate|${axis.name}`]
        if (turnable) {
            parts.push({ mesh: ringMesh(axis.orientation, scale), span: ringSpan(axis.orientation, scale) })
            tags.push(`rotate|${axis.name}`)
        }

        const key = `gizmo-${axis.name}`
        // Placement is baked into the mesh, so the instance only has to put it at the object and
        // everything - spans, pick radius - is already in world units.
        meshes.addInstance(
            key,
            () => combineIntoSections(parts, PICK_RADIUS * scale),
            centre,
            [1, 1, 1],
            IDENTITY_ORIENTATION,
            axis.colour
        )
        const group = meshes.group(key)
        if (group) {
            group.tags = tags
            group.tagKind = MOORHEN_GIZMO_TAG_KIND
        }
    })

    // The free handle, in a buffer of its own for the same reason the axes are: colour is a
    // per-instance attribute, and this one is not red, green or blue. Offered for every object,
    // since everything can be moved even when there is nothing to turn.
    const freeKey = "gizmo-free"
    const freeRadius = FREE_RADIUS * scale
    meshes.addInstance(
        freeKey,
        () => combineIntoSections(
            [{
                mesh: placedMesh(
                    getEllipsoid(1, 1, 1, FREE_SLICES, FREE_STACKS),
                    [freeRadius, freeRadius, freeRadius],
                    IDENTITY_ORIENTATION,
                    [0, 0, 0]
                ),
                // A ball is small and round, so its centre is a fair stand-in for all of it and
                // the span is that single point.
                span: [0, 0, 0],
            }],
            FREE_PICK_RADIUS * scale
        ),
        centre,
        [1, 1, 1],
        IDENTITY_ORIENTATION,
        freeColour(state.sceneSettings.backgroundColor ?? [1, 1, 1, 1])
    )
    const freeGroup = meshes.group(freeKey)
    if (freeGroup) {
        // No axis in the label: which way this one moves is not decided until the pointer says.
        freeGroup.tags = ["planar|view"]
        freeGroup.tagKind = MOORHEN_GIZMO_TAG_KIND
        freeGroup.pickPriority = FREE_PICK_PRIORITY
    }

    const objects: any[] = []
    meshes.emit(objects)
    // Dragging a handle must not also spin the camera, and alt-clicking one must not centre the
    // view on it. The renderer knows nothing of handles, only that a buffer may take the pointer
    // for itself.
    objects.forEach(object => {
        object.pick_info.claims_pointer = true
        // Each handle is grabbable exactly as far out as it says it is.
        //
        // Without this the pick test falls back to its own tolerance, which is a multiple of the
        // zoom - reasonable for atoms, wrong here, because the handles are sized by whichever is
        // larger of the zoom and the object. Around anything bigger than the zoom implies, the
        // handles are drawn large and the default tolerance is a fraction of them, so the
        // generous radius the free handle asks for is quietly thrown away.
        object.clickTol = object.pick_info.pick_radius
        // ...and seen wherever it is. A handle hangs off the object's centre, which for a
        // backbone trace is buried in the middle of the chain, so without this the one that
        // matters most - the ball at the very centre - is invisible however large it is drawn.
        object.alwaysOnTop = true
    })
    return objects
}
