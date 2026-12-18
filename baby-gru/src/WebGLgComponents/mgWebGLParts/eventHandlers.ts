import * as vec3 from 'gl-matrix/vec3';
import * as quat4 from 'gl-matrix/quat';
import * as mat4 from 'gl-matrix/mat4';
import { quatToMat4, quat4Inverse } from '../quatToMat4.js';
import { createQuatFromDXAngle, createQuatFromAngle, createZQuatFromDX } from '../quatUtils';
import { parseAtomInfoLabel } from '../../utils/utils';
import { MOORHEN_ATOM_TAG_KIND, MOORHEN_MESH_RESIDUE_TAG_KIND } from '../../utils/enums';
import { getDeviceScale } from '../webGLUtils';
import { influenceOf } from '../glResources';
import { centreOnMesh, coarseSectionPosition, meshCentringSetting, meshResidueCid, pickedMeshPosition } from '../meshCentre';
import { getOffsetRect, MGWebGL } from '../mgWebGL';
import { pickHalfExtents } from './projection';
import type { PickedSection } from '../../utils/sectionResidue';
import type { moorhen } from '../../types/moorhen';
import { webGL } from '../../types/mgWebGL';
import { addVector } from '../../store/vectorsSlice';
import { newClickedVector, revealVectorsPanel, type ClickedVectorKind, type MeasureEnd } from './measureVectors';
import { toggleAtomLabel } from './atomLabels';
import { samePlacement, symmetryCopies } from '../symmetryHover';

/**
 * Pointer / keyboard event handlers for the MGWebGL canvas. These were methods
 * on MGWebGL and are already written in "collaborator" style — each takes the
 * live instance as an explicit `self`/`event` pair and is registered on the
 * canvas as `self.doMouseDown(evt, self)` etc. Moving them here (following the
 * viewTransforms/framebuffers pattern) keeps all of the interaction state and
 * the helper methods they call (getAtomFomMouseXY, updateLabels, drawScene,
 * getThreeWayMatrixAndViewPort, …) on the instance, reached through `self`.
 *
 * This is the natural seam a future gesture-recognizer library would sit above:
 * it would consume normalized input and call these as the action verbs.
 *
 * The class methods on MGWebGL become thin delegators. `self` is the live
 * instance (type-only-ish import; getOffsetRect is a real runtime import).
 */

/**
 * What a right click reports: where it was and everything the renderer found there, uninterpreted.
 *
 * The atom and its buffer are what the event always carried. The rest is for a listener that
 * wants to know what ELSE was under the pointer - the radial menu, which offers different things
 * for an atom, a 3D object and a vector:
 *
 *  - `picked` is the label of the instance under the pointer, as a click reports it (meshClicked),
 *    with `onMesh` saying the pointer is genuinely on that mesh rather than near one of its
 *    pick points;
 *  - `section` is the label of the piece under the pointer, as a hover reports it
 *    (onSectionHovered): a ribbon or path section, a surface patch, which may name a residue that
 *    the nearest atom (`atom`) is not in - utils/sectionResidue.ts says which of the two to believe,
 *    for a listener that cannot go by the hover's own verdict (`hoverIsHere`);
 *  - `ray` is the pointer as a line through the scene, front of the slab to back, for a listener
 *    to test against things the renderer does not pick itself; `worldPerPixel` is how far apart
 *    two rays a pixel apart are at the view centre, so a tolerance can be stated in pixels.
 *
 * `buttons` lets a listener tell a press that is still held - which can go on to become a drag -
 * from one already over.
 */
export type RightClickDetail = moorhen.AtomRightClickEventInfo & {
    clientX: number;
    clientY: number;
    /** The buttons held as the event was made: 2 while the right button is still down. */
    buttons: number;
    picked: { tag: string; kind: string; bufferId: string } | null;
    section: PickedSection | null;
    /**
     * Whether the hover last reported at this very point, so that the store's hoveredAtom is its
     * verdict on what is here. Not after a long press on a touch screen (no move before it), with
     * hovering off, or a press quicker than the hover's debounce.
     */
    hoverIsHere: boolean;
    onMesh: boolean;
    ray: { front: [number, number, number]; back: [number, number, number]; worldPerPixel: number };
    /**
     * The fog, null when it is off: distances from the eye where it begins (`start`, clear) and
     * where it is complete (`end`, only the fog colour drawn), and of the ray's two ends. The
     * shaders fade linearly between start and end, and the distance from the eye of a point on
     * the ray goes linearly from `frontEye` to `backEye`, so how hidden anything on it is follows.
     */
    fog: { start: number; end: number; frontEye: number; backEye: number } | null;
};

/** The distance from the eye of a world point, as the fog shaders measure it (|eye z|). */
const eyeDistance = (self: MGWebGL, point: number[]): number => {
    const eye = vec3.create();
    vec3.transformMat4(eye, vec3.fromValues(point[0], point[1], point[2]), self.mvMatrix);
    return Math.abs(eye[2]);
};

export function doRightClick(self: MGWebGL, event) {
    const displayBuffers = self.store.getState().glRef.displayBuffers
    if (self.activeMolecule === null) {

        const [minidx, minj, mindist, minsym, minx, miny, minz, minidx_pi,minj_pi,mindist_pi,minsym_pi,minx_pi,miny_pi,minz_pi, onMesh] = self.getAtomFomMouseXY(event, self);
        // The ray is built from the renderer's own record of where the pointer is, which a press
        // that came without a move before it (a long press on a touch screen) has not updated.
        updateCursorPosition(self, event)
        const [front, back] = self.getFrontAndBackPos(event)
        const { halfHeight } = pickHalfExtents(self.fogClipOffset, self.zoom, 1, self.doPerspectiveProjection, self.fogClipOffset)
        const rightClick: CustomEvent<RightClickDetail> = new CustomEvent("rightClick", {
        "detail": {
            atom: minidx > -1 ? displayBuffers[minidx].atoms[minj] : null,
            buffer: minidx > -1 ? displayBuffers[minidx] : null,
            coords: "",
            pageX: event.pageX,
            pageY: event.pageY,
            clientX: event.clientX,
            clientY: event.clientY,
            buttons: event.buttons ?? 0,
            picked: pickedInstanceTag(displayBuffers, minidx_pi, minj_pi),
            section: pickedSectionTag(displayBuffers, minidx_pi, minj_pi),
            hoverIsHere: self.hoveredAt !== null && self.hoveredAt[0] === event.clientX && self.hoveredAt[1] === event.clientY,
            onMesh: !!onMesh,
            ray: {
                front: [front[0], front[1], front[2]],
                back: [back[0], back[1], back[2]],
                worldPerPixel: 2 * halfHeight * getDeviceScale() / self.gl.viewportHeight,
            },
            fog: self.store.getState().sceneSettings?.doFog ?? true
                ? { start: self.gl_fog_start, end: self.gl_fog_end, frontEye: eyeDistance(self, front), backEye: eyeDistance(self, back) }
                : null,
        }
        });
        document.dispatchEvent(rightClick);
    }
}

export function doClick(self: MGWebGL, event) {
    const displayBuffers = self.store.getState().glRef.displayBuffers
    if (self.activeMolecule == null) {
        document.body.click()
    }

    if (!self.mouseMoved) {
        let updateLabels = false
        //console.log(npass+" "+npass0+" "+npass1+" "+ntest);
        const [minidx, minj, mindist, minsym, minx, miny, minz, minidx_pi,minj_pi,mindist_pi,minsym_pi,minx_pi,miny_pi,minz_pi] = self.getAtomFomMouseXY(event, self);
        if (minidx > -1) {
            const atomLabel = parseAtomInfoLabel(displayBuffers[minidx].atoms[minj]);
            // A symmetry copy is the same atom record drawn somewhere else: the pick gives the
            // copy's index (minsym) and where it is (minx, miny, minz). Labels and measurements
            // are about the point clicked, so they take that position - centring already does.
            // The atomClicked event and dragging below still get the real atom, which is what
            // anything that edits the model needs. The label names the copy by its operator, in the
            // PDB's n_klm form, when the operator is known (symmetryOperatorCode.ts).
            const onSymmetryCopy = minsym > -1
            const symop = onSymmetryCopy ? displayBuffers[minidx].symmetryOperators?.[minsym] : null
            const theAtom : webGL.clickAtom = {
               ...displayBuffers[minidx].atoms[minj],
               ...(onSymmetryCopy ? { x: minx, y: miny, z: minz } : {}),
               label: symop ? `${atomLabel} ${symop}` : atomLabel,
               displayBuffer: displayBuffers[minidx]
            };
            // The residue the hover shows, when it settled on a drawn mesh's residue rather than
            // on the atom (centreOnMesh, as centring asks). The atom is the one nearest the ray at
            // any depth, within a tolerance that grows with the zoom, so in anything dense it is
            // often somewhere behind - another chain, even - while the residue in front is the one
            // lit and labelled. Whoever cares about residues (the range selection) takes this.
            const hoveredCid = self.store.getState().hoveringStates?.hoveredAtom?.cid
            const residue = minidx_pi > -1 && !displayBuffers[minidx_pi]?.pick_info?.claims_pointer
                && centreOnMesh(displayBuffers, minidx_pi, minj_pi, hoveredCid)
                ? { cid: meshResidueCid(displayBuffers, minidx_pi, minj_pi), buffer: displayBuffers[minidx_pi] }
                : null
            const atomClicked: moorhen.AtomClickedEvent = new CustomEvent("atomClicked", {
                "detail": {
                    atom: displayBuffers[minidx].atoms[minj],
                    buffer: displayBuffers[minidx],
                    isResidueSelection: shortcutHeld(self, 'residue_selection', event),
                    label: atomLabel,
                    residue
                }
            });
            document.dispatchEvent(atomClicked);
            if (self.draggableMolecule != null && self.draggableMolecule.representations.length > 0 && self.draggableMolecule.buffersInclude(displayBuffers[minidx])) {
                self.currentlyDraggedAtom = { atom: displayBuffers[minidx].atoms[minj], buffer: displayBuffers[minidx] }
            }
            if (self.keysDown['label_atom']) {
                // Its B-factor and occupancy as they are now, for the label's text if the atom label
                // defaults ask for them: written once, not kept up to date - that is the live display
                // (drawEnvBOcc), a different thing.
                const ofMolecule = self.store.getState().molecules.moleculeList.find(mol => mol.buffersInclude(displayBuffers[minidx]))
                const molecule = onSymmetryCopy ? null : ofMolecule
                toggleAtomLabel(self.store, {
                    cid: atomLabel,
                    symop,
                    moleculeUniqueId: ofMolecule?.uniqueId,
                    bFactor: displayBuffers[minidx].atoms[minj].tempFactor,
                    occupancy: displayBuffers[minidx].atoms[minj].occupancy,
                    position: [theAtom.x, theAtom.y, theAtom.z],
                    atom: molecule ? { moleculeUniqueId: molecule.uniqueId, cid: atomLabel } : null,
                })
            } else if (self.keysDown['measure_distances'] || self.keysDown['draw_vector']) {
                // Two clicks make a vector: a measurement (m) or an arrow (v). The first picks the
                // start, the second makes the vector and starts over. Clicking the start again
                // lets it go; finishing with the other key starts afresh from the atom clicked. The
                // start is not labelled: it is only a place to draw from.
                const kind: ClickedVectorKind = self.keysDown['measure_distances'] ? "measure" : "arrow"
                const start = self.measureStartKind === kind ? self.measureEnds[0] : undefined
                const sameAsStart = !!start && Math.abs(start.position[0]-theAtom.x)<1e-3 && Math.abs(start.position[1]-theAtom.y)<1e-4 && Math.abs(start.position[2]-theAtom.z)<1e-4
                if (sameAsStart) {
                    self.measureEnds = []
                } else {
                    const molecule = onSymmetryCopy
                        ? null
                        : self.store.getState().molecules.moleculeList.find(mol => mol.buffersInclude(displayBuffers[minidx]))
                    const end: MeasureEnd = {
                        position: [theAtom.x, theAtom.y, theAtom.z],
                        atom: molecule ? { moleculeUniqueId: molecule.uniqueId, cid: atomLabel } : null,
                    }
                    if (start) {
                        self.measureEnds = []
                        self.store.dispatch(addVector(newClickedVector(kind, start, end)))
                        revealVectorsPanel(self.store)
                    } else {
                        self.measureEnds = [end]
                        self.measureStartKind = kind
                    }
                }
            }
        }
        if(updateLabels) self.updateLabels()
    }

    self.drawScene();
}

/**
 * The label a picked buffer gives to the whole instance under the cursor, or null.
 *
 * The instance channel, not the section one: a path labels its sections with the residues they
 * stand for, and separately labels itself with the object it belongs to. This asks the second
 * question. As everywhere else here, the string is passed on unread.
 */
function pickedInstanceTag(
    displayBuffers, bufferIndex: number, pickIndex: number
): { tag: string; kind: string; bufferId: string } | null {
    const pickInfo = bufferIndex > -1 ? displayBuffers[bufferIndex]?.pick_info : null
    if (!pickInfo?.instance_tags || !pickInfo.instance_tag_kind || pickIndex < 0) return null
    // A shape offers many pick points, so the reported index is not the instance index.
    const instance = pickInfo.pick_point_instances?.[pickIndex] ?? pickIndex
    const tag = pickInfo.instance_tags[instance]
    if (!tag) return null
    return { tag, kind: pickInfo.instance_tag_kind, bufferId: displayBuffers[bufferIndex].id }
}

/**
 * The label a picked buffer gives to the piece under the cursor - a section of a ribbon or path, a
 * patch of a surface - with its scheme and buffer, or null. Passed on unread, like the above.
 */
function pickedSectionTag(
    displayBuffers, bufferIndex: number, pickIndex: number
): PickedSection | null {
    const pickInfo = bufferIndex > -1 ? displayBuffers[bufferIndex]?.pick_info : null
    const tag = pickInfo?.pick_point_tags && pickIndex > -1 ? pickInfo.pick_point_tags[pickIndex] : null
    return tag ? { kind: pickInfo.pick_tag_kind, tag, buffer: displayBuffers[bufferIndex] } : null
}

export function doHover(self: MGWebGL, event) {

    if (self.hoverDebounceTimeout) {
        clearTimeout(self.hoverDebounceTimeout);
    }

    self.hoverDebounceTimeout = setTimeout(() => {
        const displayBuffers = self.store.getState().glRef.displayBuffers
        if (self.props.onAtomHovered) {
        /**
         * Set the hover state, and draw once it has actually landed.
         *
         * This was three separate setState calls per branch with nothing asking for a redraw
         * afterwards, so the frame on screen was drawn from whatever hover state had been
         * committed earlier - which is to say the previous hover. With one smooth mesh that is
         * invisible, because the lag is within a single object. With twenty separate
         * buffers it can light a different object from the one under the cursor, and leaves the
         * last one lit after the pointer has moved off everything.
         *
         * Drawing from the setState callback is what fixes it: the draw then happens after the
         * new value is committed rather than racing it.
         *
         * Skipping an update that changes nothing matters as much: hovering about within one
         * object reports the same thing many times a second, and redrawing the scene for each
         * of those would cost far more than the highlight is worth.
         */
        const setHover = (hoveridx: number, hover_point: number, hoverIndices: number[], hover_symmetry: ArrayLike<number> | null = null) => {
            const held = self.state.hoverIndices ?? []
            if (self.state.hoveridx === hoveridx
                && self.state.hover_point === hover_point
                && samePlacement(self.state.hover_symmetry ?? null, hover_symmetry)
                && held.length === hoverIndices.length
                && hoverIndices.every((v, i) => held[i] === v)) {
                return
            }
            self.setState({ hoveridx, hover_point, hoverIndices, hover_symmetry }, () => self.drawScene())
        }

            const [minidx, minj, mindist, minsym, minx, miny, minz, minidx_pi,minj_pi,mindist_pi,minsym_pi,minx_pi,miny_pi,minz_pi] = self.getAtomFomMouseXY(event, self);
            // The symmetry copy the hover is on, by its placement (symmetryHover.ts): the mesh's or pick point's, else the
            // atom's. Everything the hover lights - here, and anything lit for the residue it names - lights on that copy.
            const hoverSymmetry = minidx_pi > -1
                ? (minsym_pi > -1 ? symmetryCopies(displayBuffers[minidx_pi])[minsym_pi] ?? null : null)
                : (minidx > -1 && minsym > -1 ? symmetryCopies(displayBuffers[minidx])[minsym] ?? null : null)
            // A smooth mesh with influence lists (MetaBalls, surfaces). Asked of the lists, not of
            // WebGL's textures made from them: those exist only once WebGL has drawn the buffer,
            // and with WebGPU drawing the view they may never.
            if(minidx_pi > -1 && displayBuffers[minidx_pi].pick_info && influenceOf(displayBuffers[minidx_pi].pick_info) && displayBuffers[minidx_pi].pick_info.pick_points){
                setHover(minidx_pi, minj_pi, [], hoverSymmetry)
            } else if (minidx_pi > -1 && displayBuffers[minidx_pi].pick_info && displayBuffers[minidx_pi].pick_info.point_triangles && displayBuffers[minidx_pi].pick_info.point_triangles.length>0 && displayBuffers[minidx_pi].pick_info.point_triangles[minj_pi].length>0) {
                //Hmm, I am worried, could triangleIndexs.length > 1 ?
                const completeHoverIndices = []
                displayBuffers[minidx_pi]["pick_info"].point_triangles[minj_pi].forEach(idx => {
                    completeHoverIndices.push(displayBuffers[minidx_pi].triangleIndexs[0][3*idx])
                    completeHoverIndices.push(displayBuffers[minidx_pi].triangleIndexs[0][3*idx+1])
                    completeHoverIndices.push(displayBuffers[minidx_pi].triangleIndexs[0][3*idx+2])
                })
                setHover(minidx_pi, -1, completeHoverIndices, hoverSymmetry)
            } else if (minidx_pi > -1 && displayBuffers[minidx_pi].pick_info && displayBuffers[minidx_pi].pick_info.pick_points) {
                // A buffer offering only pick_points, with no per-vertex influence data and no
                // triangle lists: the instanced shapes, where one pick point stands for one whole
                // instance. hover_point is then the instance index, which the instanced vertex
                // shader compares against gl_InstanceID.
                setHover(minidx_pi, minj_pi, [], hoverSymmetry)
            } else {
                setHover(-1, -1, [], hoverSymmetry)
            }
            if (minidx > -1) {
                self.props.onAtomHovered({ atom: displayBuffers[minidx].atoms[minj], buffer: displayBuffers[minidx] });
            }
            else {
                self.props.onAtomHovered(null)
            }

            /**
             * A buffer may label its pickable pieces with strings that mean nothing here. Report
             * the one under the cursor and let whoever understands the scheme act on it.
             *
             * WHO WINS IS NOT DECIDED HERE, FOR THE PIECES THAT STAND FOR A RESIDUE
             *
             * These are two independent nearest-point tests and they need not agree. A ribbon
             * carries per-section pick points *and* the atoms of the residues it draws, and near a
             * peptide bond the nearest atom flips between one residue's C and the next one's N
             * with a pixel of mouse movement while the nearest section does not move at all. A
             * surface is worse: it has no atoms of its own, so the competing atom always comes
             * from some other buffer, and the label wanders over a patch that stays lit.
             *
             * Deciding it here was tried twice and neither rule holds. The renderer knows about
             * buffers and distances; the question is about *molecules* - a mesh that names a
             * residue of the same molecule as the hovered atom should win, because it is the
             * representation you are pointing at, while an atom of some other molecule should not
             * be overridden. So both findings are reported, in order, and MainContainer - which
             * knows which molecule owns which buffer, and already asks exactly that question of
             * both - decides between them.
             *
             * The old suppression stands for every other kind of label. A 3D object or a cavity
             * has nothing downstream that could arbitrate for it, so an atom under the cursor
             * still silences it, exactly as before.
             */
            const pickKind = minidx_pi > -1
                ? displayBuffers[minidx_pi].pick_info?.pick_tag_kind
                : null
            const sectionStandsForResidue = pickKind === MOORHEN_ATOM_TAG_KIND
                || pickKind === MOORHEN_MESH_RESIDUE_TAG_KIND

            if (self.props.onSectionHovered) {
                // Silenced by an atom only for labels nothing downstream can arbitrate.
                const atomHasIt = minidx > -1 && !sectionStandsForResidue
                self.props.onSectionHovered(atomHasIt ? null : pickedSectionTag(displayBuffers, minidx_pi, minj_pi))
            }
            // Both findings are reported: the store's hovered atom is now the verdict for here.
            self.hoveredAt = [event.clientX, event.clientY]

            self.drawScene();
        }
        self.hoverDebounceTimeout = null;
    }, 15);
}

export function doWheel(self: MGWebGL, event) {
    let factor;
    if (event.deltaY > 0) {
        factor = 1. + 1 / (50.0 - self.props.zoomWheelSensitivityFactor * 5);
    } else {
        factor = 1. - 1 / (50.0 - self.props.zoomWheelSensitivityFactor * 5);
    }

    if (self.keysDown['set_map_contour']) {
        self.setWheelContour(factor, true)
    } else {
        let newZoom = self.zoom * factor;
        if (newZoom < .01) {
            newZoom = 0.01;
        }
        self.setZoom(newZoom, true)
    }

}

export function doMouseUpMeasure(self: MGWebGL, evt) {

    const measure_click_tol = 1.0;

    const xy = self.getMouseXYGL(evt, self.canvas);
    const dist_du_sq = (self.measureDownPos.x - xy.x) * (self.measureDownPos.x - xy.x) + (self.measureDownPos.y - xy.y) * (self.measureDownPos.y - xy.y)

    if(dist_du_sq > 2 && !self.measureHit)
        return;

    const is_close = self.measurePointsArray.some(point => {
        const dist_sq = (point.x - xy.x) * (point.x - xy.x) + (point.y - xy.y) * (point.y - xy.y)
        if(dist_sq < measure_click_tol){
            self.measureHit = point;
            return true;
        }
    })

    if(!is_close && !evt.altKey)
        self.measurePointsArray.push(xy);

    if(evt.altKey && is_close){
        const index = self.measurePointsArray.indexOf(self.measureHit);
        if (index > -1) {
            self.measurePointsArray.splice(index, 1);
        }
    }

    self.measureHit = null;
    self.measureButton = -1;
    self.drawScene();

}

export function doMouseDownMeasure(self: MGWebGL, evt) {

    if(self.doThreeWayView || self.doCrossEyedStereo || self.doSideBySideStereo){
        return
    }

    const measure_click_tol = 1.0;

    const xy = self.getMouseXYGL(evt, self.canvas);
    self.measureHit = null;
    self.measurePointsArray.some(point => {
        const dist_sq = (point.x - xy.x) * (point.x - xy.x) + (point.y - xy.y) * (point.y - xy.y);
        if(dist_sq < measure_click_tol){
            self.measureHit = point;
            return true;
        }
    })

    self.measureButton = evt.button;
    self.measureDownPos.x = xy.x;
    self.measureDownPos.y = xy.y;

}

export function doMouseMoveMeasure(self: MGWebGL, evt) {
    if(self.measureButton > -1 && self.measureHit){
        const xy = self.getMouseXYGL(evt, self.canvas);
        self.measureHit.x = xy.x;
        self.measureHit.y = xy.y;
        self.drawScene();
    }
}

export function doMouseUp(self: MGWebGL, event) {
    if (self.pointerClaim) {
        document.dispatchEvent(new CustomEvent("handleGrabEnd", { detail: { ...self.pointerClaim } }))
        self.pointerClaim = null
        self.mouseDown = false
        // Nothing else on the way out: no centring, and no hover recomputed from a pointer that
        // has been busy dragging.
        return
    }

    const displayBuffers = self.store.getState().glRef.displayBuffers
    const event_x = event.pageX;
    const event_y = event.pageY;
    self.init_y = event.pageY;
    self.currentlyDraggedAtom = null
    if (event.which === 2) {
        event.preventDefault();
    }
    if (self.keysDown['center_atom'] || event.which === 2) {
        if(Math.abs(event_x - self.mouseDown_x) < 5 && Math.abs(event_y - self.mouseDown_y) < 5){
            if(displayBuffers.length > 0){
                const [minidx, minj, mindist, minsym, minx, miny, minz, minidx_pi,minj_pi,mindist_pi,minsym_pi,minx_pi,miny_pi,minz_pi] = self.getAtomFomMouseXY(event, self);
                // Which grain centring works at. By default the residue clicked, whatever the
                // zoom: people know their structures and where they want to be. With the Dev menu
                // switch (meshCentringSetting), the grain the hover lights at instead - zoomed out,
                // a surface or ribbon under the pointer lights its whole chain or molecule, and
                // centring then goes where the light is, ahead of any atom the pick also found
                // (atoms are measured against a tolerance that grows with the zoom, so pulled back
                // there is nearly always one near the ray). At the residue grain the atom keeps
                // its precedence either way.
                const grain = meshCentringSetting.followHighlight ? self.pickLevel : 0
                // A mesh's position, on the symmetry copy it was picked on (symmetryHover.ts): its pick points are the original's
                const copy = minidx_pi > -1 && minsym_pi > -1 ? symmetryCopies(displayBuffers[minidx_pi])[minsym_pi] ?? null : null
                const onCopy = <T extends ArrayLike<number> | null | undefined>(at: T): T => {
                    if (!at || !copy) return at
                    const placed = vec3.transformMat4(vec3.create(), [at[0], at[1], at[2]], Array.from(copy).slice(0, 16) as unknown as mat4.mat4)
                    return [placed[0], placed[1], placed[2]] as unknown as T
                }
                const coarse = onCopy(minidx_pi > -1 && !displayBuffers[minidx_pi]?.pick_info?.claims_pointer
                    ? coarseSectionPosition(displayBuffers, minidx_pi, minj_pi, grain)
                    : null)
                // At the residue grain, the mesh's residue when the hover has settled on it rather
                // than on the atom (centreOnMesh): what is lit and labelled is where centring goes.
                const hoveredCid = self.store.getState().hoveringStates?.hoveredAtom?.cid
                const meshResidue = onCopy(!coarse && minidx_pi > -1 && !displayBuffers[minidx_pi]?.pick_info?.claims_pointer
                    && centreOnMesh(displayBuffers, minidx_pi, minj_pi, hoveredCid)
                    ? pickedMeshPosition(displayBuffers, minidx_pi, minj_pi, 0)
                    : null)
                if(coarse) {
                    self.props.onOriginChanged([-coarse[0], -coarse[1], -coarse[2]])
                } else if(meshResidue) {
                    self.props.onOriginChanged([-meshResidue[0], -meshResidue[1], -meshResidue[2]])
                } else if(displayBuffers[minidx] && displayBuffers[minidx].atoms) {
                    const atx = displayBuffers[minidx].atoms[minj].x;
                    const aty = displayBuffers[minidx].atoms[minj].y;
                    const atz = displayBuffers[minidx].atoms[minj].z;
                    if(minsym > -1){
                        //self.setOriginAnimated([-minx, -miny, -minz], true);
                        self.props.onOriginChanged([-minx, -miny, -minz])
                    } else {
                        //self.setOriginAnimated([-atx, -aty, -atz], true);
                        self.props.onOriginChanged([-atx, -aty, -atz])
                    }
                } else {
                    // No atom there, but perhaps a mesh - which may stand for nothing, so there
                    // is no cid to centre on, only a position. The pick has already been done
                    // above: minidx_pi and minj_pi are the other half of its answer.
                    //
                    // Atoms keep precedence, as they do when hovering: where both are under the
                    // pointer, the atom is the finer thing to have been aiming at.
                    const claimsPointer = minidx_pi > -1
                        && !!displayBuffers[minidx_pi]?.pick_info?.claims_pointer
                    const meshPosition = claimsPointer
                        ? null
                        : onCopy(pickedMeshPosition(displayBuffers, minidx_pi, minj_pi, grain))
                    if(meshPosition){
                        self.props.onOriginChanged([-meshPosition[0], -meshPosition[1], -meshPosition[2]])
                    }
                }
            }
        } else if (self.reContourMapOnlyOnMouseUp) {
            self.handleOriginUpdated(true)
        }
    } else if (event.altKey && event.shiftKey && self.reContourMapOnlyOnMouseUp) {
        self.handleOriginUpdated(true)
    } else if (event.button === 0 && clickWasFree(self, event)) {
        // Report what was clicked, for anyone who can make sense of the label.
        //
        // Here rather than in doClick because doClick runs on mousedown, and a press is not yet
        // a click: turning the view starts with a press on whatever happens to be under the
        // pointer, usually empty space. Reporting then would rewrite the selection every time
        // the camera moved. The same small-movement test the centring above uses tells the two
        // apart. A press on a manipulation handle never reaches here at all - the claim at the
        // top of this function has already returned.
        if (Math.abs(event_x - self.mouseDown_x) < 5 && Math.abs(event_y - self.mouseDown_y) < 5) {
            const [minidx, , , , , , , minidx_pi, minj_pi, , , , , , onMesh] = self.getAtomFomMouseXY(event, self)
            const picked = pickedInstanceTag(displayBuffers, minidx_pi, minj_pi)
            // Atoms take precedence, as they do when hovering and when centring: where both are
            // under the pointer, the atom is the finer thing to have been aiming at.
            //
            // Except over a labelled object the pointer is genuinely on (an exact hit, not a
            // near miss). An atom counts as under the pointer anywhere within a few ångströms of
            // the ray at any depth - 3.65 x zoom, so more the further out - and a ribbon carries
            // its atoms for picking. A sphere drawn round a molecule could then only be clicked
            // where no atom was anywhere along the ray behind it: almost nowhere. A plain click
            // on an atom does nothing here anyway, so nothing is lost by letting the object
            // speak; and an atom drawn in front of the object's face has already taken the pick
            // from it (getAtomFomMouseXY), as has anything genuinely under the pointer inside a
            // see-through one.
            if (minidx < 0 || (onMesh && picked)) {
                document.dispatchEvent(new CustomEvent("meshClicked", {
                    // Null for empty space, and null too for a mesh carrying no label of its
                    // own. Both say the same thing to a listener: nothing of yours was clicked.
                    detail: picked ?? { tag: null, kind: null, bufferId: null }
                }))
            }
        }
    }
    self.mouseDown = false;
    self.doHover(event, self);
}

/**
 * Whether a click means only itself.
 *
 * Each of these shortcuts already gives a click a meaning - label an atom, measure or draw to it, take
 * it as one end of a residue range - and a click cannot mean two things at once.
 */
function clickWasFree(self: MGWebGL, event): boolean {
    return !self.keysDown['label_atom']
        && !self.keysDown['measure_distances']
        && !self.keysDown['draw_vector']
        && !shortcutHeld(self, 'residue_selection', event)
}

/** The keys that are modifiers, as KeyboardEvent.key names them (lower case), and the mouse event's flag for each */
const MODIFIER_FLAGS: Record<string, string> = { shift: 'shiftKey', control: 'ctrlKey', alt: 'altKey', meta: 'metaKey' }

/**
 * Whether a shortcut is held for this pointer event.
 *
 * keysDown follows key events, and those are only listened to while the pointer is over the
 * canvas (lifecycle.ts, mouseenter), so a modifier pressed before the pointer came in - from the
 * sequence viewer, say - was never seen, and one released elsewhere could be thought still down.
 * A shortcut that is a modifier alone (residue selection's Shift) is answered by the pointer event
 * itself, which carries the modifiers held at that moment, with the same exact match as
 * handleKeyDown: its own modifiers and no others. A synthetic event (touch) carries none, and
 * anything else is a real key, which only key events can tell: keysDown for both.
 */
function shortcutHeld(self: MGWebGL, name: string, event): boolean {
    const keysDown = self.keysDown as unknown as Record<string, boolean>
    const accelerator = (self.props.keyboardAccelerators as unknown as Record<string, KeyboardAccelerator>)?.[name]
    const own = accelerator ? MODIFIER_FLAGS[accelerator.keyPress?.toLowerCase()] : undefined
    if (!own || !event?.isTrusted) return !!keysDown[name]
    return Object.values(MODIFIER_FLAGS).every(flag => !!event[flag] === (flag === own || accelerator.modifiers.includes(flag)))
}

export function doMiddleClick(self: MGWebGL, evt) {
    const goToAtomEvent = new CustomEvent("goToAtomMiddleClick");
    document.dispatchEvent(goToAtomEvent);
}

export function doDoubleClick(self: MGWebGL, event) {
    const frontAndBack = self.getFrontAndBackPos(event);
    // The [0] end is the viewer's, on the front clip plane (see getFrontAndBackPos)
    const goToBlobEvent = new CustomEvent("goToBlobDoubleClick", {
        "detail": {
            front: [frontAndBack[0][0], frontAndBack[0][1], frontAndBack[0][2]],
            back: [frontAndBack[1][0], frontAndBack[1][1], frontAndBack[1][2]],
            windowX: frontAndBack[2],
            windowY: frontAndBack[3],
            key: 'G'
        }
    });
    document.dispatchEvent(goToBlobEvent);
}

/**
 * Whether camera-style drags should move the active molecule instead of the view.
 */
export function isActiveMoleculeMotion(self: MGWebGL): boolean {
    return (self.activeMolecule != null) && (self.activeMolecule.representations.length > 0) && !self.keysDown['residue_camera_wiggle'];
}

/**
 * Translate in the screen plane by (dx, dy) pixels, already scaled by mouseSensitivityFactor.
 * Moves the view origin, or the active molecule when there is one (see isActiveMoleculeMotion).
 * Shared by the mouse pan (alt+shift / middle drag) and the two-finger touch pan. Does not draw.
 */
export function panBy(self: MGWebGL, dx: number, dy: number): void {
    const activeMoleculeMotion = isActiveMoleculeMotion(self);
    const moveFactor = getDeviceScale() * 400.0 / self.canvas.height * self.moveFactor / self.props.mouseSensitivityFactor;
    const invQuat = quat4.create();
    quat4Inverse(self.myQuat, invQuat);
    const theMatrix = quatToMat4(invQuat);
    const xshift = vec3.create();
    vec3.set(xshift, moveFactor * dx, 0, 0);
    const yshift = vec3.create();
    vec3.set(yshift, 0, moveFactor * dy, 0);
    vec3.transformMat4(xshift, xshift, theMatrix);
    vec3.transformMat4(yshift, yshift, theMatrix);

    if (!activeMoleculeMotion) {
        const newOrigin = self.origin.map((coord, coordIndex) => {
            return coord + (self.zoom * xshift[coordIndex] / 8.) - (self.zoom * yshift[coordIndex] / 8.)
        })
        self.setOrigin(newOrigin as [number, number, number], false, !self.reContourMapOnlyOnMouseUp)
    } else {
        const newOrigin = self.activeMolecule.displayObjectsTransformation.origin.map((coord, coordIndex) => {
            return coord + (self.zoom * xshift[coordIndex] / 8.) - (self.zoom * yshift[coordIndex] / 8.)
        })
        const newOriginSet : [number, number, number] = [ newOrigin[0], newOrigin[1], newOrigin[2]];
        self.activeMolecule.displayObjectsTransformation.origin = newOriginSet;
        if (!self.activeMolecule.displayObjectsTransformation.quat) {
            self.activeMolecule.displayObjectsTransformation.quat = quat4.create();
            quat4.set(self.activeMolecule.displayObjectsTransformation.quat, 0, 0, 0, -1);
        }
        const theMatrix = quatToMat4(self.activeMolecule.displayObjectsTransformation.quat);
        theMatrix[12] = self.activeMolecule.displayObjectsTransformation.origin[0];
        theMatrix[13] = self.activeMolecule.displayObjectsTransformation.origin[1];
        theMatrix[14] = self.activeMolecule.displayObjectsTransformation.origin[2];
        for (const representation of self.activeMolecule.representations) {
            const value = representation.buffers
            for (let ibuf = 0; ibuf < value.length; ibuf++) {
                value[ibuf].transformMatrixInteractive = theMatrix;
            }
        }
    }
}

export function doMouseMove(self: MGWebGL, event) {
    // A claimed drag never reaches the camera.
    if (self.pointerClaim) {
        self.mouseMoved = true
        document.dispatchEvent(new CustomEvent("handleGrabMove", {
            detail: { ...self.pointerClaim, ...pointerRay(self, event) }
        }))
        return
    }

    const activeMoleculeMotion = isActiveMoleculeMotion(self);

    const centreOfMass = function (atoms) {
        let totX = 0.0;
        let totY = 0.0;
        let totZ = 0.0;
        if (atoms.length > 0) {
            for (let iat = 0; iat < atoms.length; iat++) {
                totX += atoms[iat].x;
                totY += atoms[iat].y;
                totZ += atoms[iat].z;
            }
            totX /= atoms.length;
            totY /= atoms.length;
            totZ /= atoms.length;
        }
        return [totX, totY, totZ];
    }

    self.mouseMoved = true;

    self.cancelMouseTrack = true;
    if(self.trackMouse)
        requestAnimationFrame(self.mouseMoveAnimateTrack.bind(self, true, 20))

    updateCursorPosition(self, event)
    // A press whose release went somewhere else left the canvas thinking a button is still held,
    // and nothing is hovered while it thinks so - until the next click. The radial menu does this:
    // it opens on the right press, and the release lands on it. A move with no button held says
    // the press is over. (Not for a move that does not say, as the touch gestures' may not.)
    if (self.mouseDown && event.buttons === 0) {
        self.mouseDown = false
        self.mouseDownButton = -1
    }
    if (!self.mouseDown) {
        self.init_x = event.pageX;
        self.init_y = event.pageY;
        self.doHover(event, self);
        return;
    }
    // A drag picks nothing, so whatever was lit when it began would stay lit for all of it - lit where
    // the pointer no longer is - and a lit smooth mesh (a surface) is drawn again over itself every
    // frame, which slows the whole drag. Dropped until the button is released, when doMouseUp hovers
    // again. A hover still waiting on its debounce would bring it back mid-drag: cancelled too.
    if (self.state.hoveridx > -1 || self.state.hoverIndices?.length || self.state.hover_symmetry) {
        clearTimeout(self.hoverDebounceTimeout);
        self.setState({ hoveridx: -1, hover_point: -1, hoverIndices: [], hover_symmetry: null });
    }
    // So is the residue it named, kept in the store (hoveredAtom, and from it hoveredSection), from which the other
    // representations light it: else they went on lighting it all through the drag - the bonds inside an opaque
    // MetaBalls among them, their outline finding only the odd tip poking through, as specks wherever the view turned.
    if (self.store.getState().hoveringStates?.hoveredAtom?.cid) {
        clearTimeout(self.hoverDebounceTimeout);
        self.props.onAtomHovered?.(null);
    }
    self.dx = (event.pageX - self.init_x) * self.props.mouseSensitivityFactor;
    self.dy = (event.pageY - self.init_y) * self.props.mouseSensitivityFactor;
    self.init_x = event.pageX;
    self.init_y = event.pageY;

    const moveFactor = getDeviceScale() * 400.0 / self.canvas.height * self.moveFactor / self.props.mouseSensitivityFactor;

    if ((event.altKey && event.shiftKey) || (self.mouseDownButton === 1)) {
        if (self.mouseDownButton === 1) {
            event.preventDefault();
        }
        panBy(self, self.dx, self.dy);
        self.drawScene();
        return;
    }

    if (event.altKey) {
        const factor = 1. - self.dy / 50.0;
        let newZoom = self.zoom * factor;
        if (newZoom < .01) {
            newZoom = 0.01;
        }
        self.setZoom(newZoom)
        self.drawScene();
        return;
    }

    if (event.shiftKey) {

        const c = self.canvasRef.current;
        const offset = getOffsetRect(c);
        const frac_x = 2.0*(getDeviceScale()*(event.pageX - offset.left)/self.gl.viewportWidth - 0.5);
        const frac_y = -2.0*(getDeviceScale()*(event.pageY - offset.top)/self.gl.viewportHeight - 0.5);
        const zQ = createZQuatFromDX(frac_x*self.dy + frac_y*self.dx);
        self.turnCameraBy(zQ);

    } else if (event.buttons === 1) {

        const rot_x_axis = vec3.create()
        const rot_y_axis = vec3.create()
        vec3.set(rot_x_axis, 1.0, 0.0, 0.0);
        vec3.set(rot_y_axis, 0.0, 1.0, 0.0);

        if(self.doThreeWayView && self.threeWayViewports.length > 0){
            const quats = self.threeWayQuats
            const viewports = self.threeWayViewports
            const mVPQ = self.getThreeWayMatrixAndViewPort(self.gl_cursorPos[0], self.gl_cursorPos[1], quats, viewports)
            if(mVPQ.quat) {
                const theRotMatrix = quatToMat4(mVPQ.quat);
                mat4.invert(theRotMatrix, theRotMatrix)
                vec3.transformMat4(rot_x_axis, rot_x_axis, theRotMatrix);
                vec3.transformMat4(rot_y_axis, rot_y_axis, theRotMatrix);
            }
        }

        const xQ = createQuatFromAngle(-self.dy, rot_x_axis);
        const yQ = createQuatFromAngle(-self.dx, rot_y_axis);
        quat4.multiply(xQ, xQ, yQ);

        if (self.currentlyDraggedAtom) {

            // ###############
            // FILO: COPY PASTED FROM ABOVE
            const invQuat = quat4.create();
            quat4Inverse(self.myQuat, invQuat);
            const theMatrix = quatToMat4(invQuat);
            const xshift = vec3.create();
            vec3.set(xshift, moveFactor * self.dx, 0, 0);
            const yshift = vec3.create();
            vec3.set(yshift, 0, moveFactor * self.dy, 0);
            vec3.transformMat4(xshift, xshift, theMatrix);
            vec3.transformMat4(yshift, yshift, theMatrix);

            const newOrigin = self.draggableMolecule.displayObjectsTransformation.origin.map((coord, coordIndex) => {
                return coord + (self.zoom * xshift[coordIndex] / 8.) - (self.zoom * yshift[coordIndex] / 8.)
            })
            const newOriginSet : [number, number, number] = [ newOrigin[0], newOrigin[1], newOrigin[2]];
            self.draggableMolecule.displayObjectsTransformation.origin = newOriginSet;
            if (!self.draggableMolecule.displayObjectsTransformation.quat) {
                self.draggableMolecule.displayObjectsTransformation.quat = quat4.create();
                quat4.set(self.draggableMolecule.displayObjectsTransformation.quat, 0, 0, 0, -1);
            }

            // ###############

            const draggedAtomEvent: moorhen.AtomDraggedEvent = new CustomEvent("atomDragged", { detail: self.currentlyDraggedAtom });
            document.dispatchEvent(draggedAtomEvent);
            return

        } else if (!activeMoleculeMotion) {
            self.turnCameraBy(xQ);
        } else {
            // ###############
            //TODO - Move all this somewhere else ...

            const invQuat = quat4.create();
            quat4Inverse(self.myQuat, invQuat);
            const invMat = quatToMat4(invQuat);
            const x_rot = vec3.create();
            const y_rot = vec3.create();
            vec3.set(x_rot, 1.0, 0.0, 0.0);
            vec3.set(y_rot, 0.0, 1.0, 0.0);
            vec3.transformMat4(x_rot, x_rot, invMat);
            vec3.transformMat4(y_rot, y_rot, invMat);

            const xQp = createQuatFromDXAngle(-self.dy, x_rot);
            const yQp = createQuatFromDXAngle(-self.dx, y_rot);
            quat4.multiply(xQp, xQp, yQp);

            if (!self.activeMolecule.displayObjectsTransformation.quat) {
                self.activeMolecule.displayObjectsTransformation.quat = quat4.create();
                quat4.set(self.activeMolecule.displayObjectsTransformation.quat, 0, 0, 0, -1);
            }
            quat4.multiply(self.activeMolecule.displayObjectsTransformation.quat, self.activeMolecule.displayObjectsTransformation.quat, xQp);
            const theMatrix = quatToMat4(self.activeMolecule.displayObjectsTransformation.quat);
            theMatrix[12] = self.activeMolecule.displayObjectsTransformation.origin[0];
            theMatrix[13] = self.activeMolecule.displayObjectsTransformation.origin[1];
            theMatrix[14] = self.activeMolecule.displayObjectsTransformation.origin[2];
            // Pivot the interactive render about the fragment centre of mass
            // (in world space: COM + view origin). This MUST be the same pivot used
            // by the accept coordinate math (displayObjectsTransformation.centre in
            // transformedCachedAtomsAsMovedAtoms), so the position shown during
            // manipulation equals the accepted coordinates. Previously a shadowed
            // `diff` left transformOriginInteractive at [0,0,0] (the view origin),
            // so the fragment visibly pivoted about the screen and landed elsewhere
            // on accept.
            let centre: [number, number, number] = self.activeMolecule.displayObjectsTransformation.centre;

            const dispObjs: moorhen.DisplayObject[][]  = self.activeMolecule.representations.filter(item => item.style !== 'transformation').map(item => item.buffers)
            for (const value of dispObjs) {
                if (value.length > 0) {
                    const com = centreOfMass(value[0].atoms);
                    centre = [com[0] + self.origin[0], com[1] + self.origin[1], com[2] + self.origin[2]];
                    self.activeMolecule.displayObjectsTransformation.centre = centre;
                    break;
                }
            }
            for (const value of dispObjs) {
                for (let ibuf = 0; ibuf < value.length; ibuf++) {
                    value[ibuf].transformMatrixInteractive = theMatrix;
                    value[ibuf].transformOriginInteractive = centre;
                }
            }
            // ###############
        }
    }

    self.drawScene();
}

/**
 * The label of whatever has taken the pointer at this position, or null.
 *
 * A buffer may declare that it wants pointer events for itself - the manipulation handles do -
 * and this is the whole of what the renderer knows about that. It reports a label it does not
 * interpret, and stops driving the camera; someone else decides what the label means.
 */
function pointerClaimAt(self: MGWebGL, event): { tag: string; bufferId: string } | null {
    const displayBuffers = self.store.getState().glRef.displayBuffers
    if (!displayBuffers || displayBuffers.length === 0) return null
    const [, , , , , , , minidx_pi, minj_pi] = self.getAtomFomMouseXY(event, self)
    const pickInfo = minidx_pi > -1 ? displayBuffers[minidx_pi]?.pick_info : null

    if (minidx_pi < 0 || minj_pi < 0) return null
    if (!pickInfo?.claims_pointer || !pickInfo.pick_point_tags) return null
    const tag = pickInfo.pick_point_tags[minj_pi]
    return tag ? { tag, bufferId: displayBuffers[minidx_pi].id } : null
}

/**
 * Record where the pointer is, in the renderer's own terms.
 *
 * Everything that turns a screen position into a scene position reads gl_cursorPos rather than
 * the event - getFrontAndBackPos takes an event argument and ignores it entirely - so anything
 * that wants a ray has to make sure this is current first.
 */
function updateCursorPosition(self: MGWebGL, event) {
    let x;
    let y;
    const e = event;
    if (e.pageX || e.pageY) {
        x = e.pageX;
        y = e.pageY;
    }
    else {
        x = e.clientX;
        y = e.clientY;
    }

    const c = self.canvasRef.current;
    const offset = getOffsetRect(c);

    x -= offset.left;
    y -= offset.top;
    x *= getDeviceScale();
    y *= getDeviceScale();

    self.gl_cursorPos[0] = x;
    self.gl_cursorPos[1] = self.canvas.height - y;
    self.props.cursorPositionChanged(x/getDeviceScale(), y/getDeviceScale()) //I am updating this in real window coords
}

/**
 * The pointer as a ray through the scene.
 *
 * Named for what getFrontAndBackPos returns - front first, the viewer's end, on the front clip
 * plane; then back, on the back one.
 */
function pointerRay(self: MGWebGL, event) {
    // The ray is built from the recorded cursor position, so that has to be current first.
    updateCursorPosition(self, event)
    const frontAndBack = self.getFrontAndBackPos(event)
    return {
        front: [frontAndBack[0][0], frontAndBack[0][1], frontAndBack[0][2]],
        back: [frontAndBack[1][0], frontAndBack[1][1], frontAndBack[1][2]],
    }
}

export function doMouseDown(self: MGWebGL, event) {
    self.init_x = event.pageX;
    self.init_y = event.pageY;
    self.mouseDown_x = event.pageX;
    self.mouseDown_y = event.pageY;
    self.mouseDown = true;
    self.mouseDownButton = event.button;
    self.mouseMoved = false;
    if (event.button === 1) {
        event.preventDefault();
    }

    // Before the camera gets any of this: has something claimed the pointer? If so the drag
    // belongs to it, and the view must not turn underneath it.
    self.pointerClaim = null
    if (event.button === 0 && !shortcutHeld(self, 'residue_selection', event)) {
        const claim = pointerClaimAt(self, event)
        if (claim) {
            self.pointerClaim = claim
            self.mouseDown = false
            document.dispatchEvent(new CustomEvent("handleGrabStart", {
                detail: { ...claim, ...pointerRay(self, event) }
            }))
            event.preventDefault()
        }
    }
}

// The `keyboardAccelerators` prop and `keysDown` field are declared in
// mgWebGL.d.ts as Dictionary<string>/Dictionary<number>, but at runtime each
// accelerator is an object ({ keyPress, modifiers }) and keysDown holds booleans.
// The originals took an untyped `self`, so this mismatch was never checked;
// keep the exact runtime behaviour by reading through the real shape here.
type KeyboardAccelerator = { keyPress: string; modifiers: string[] }

export function handleKeyUp(self: MGWebGL, event) {
    const accelerators = self.props.keyboardAccelerators as unknown as Record<string, KeyboardAccelerator>
    const keysDown = self.keysDown as unknown as Record<string, boolean>
    Object.keys(accelerators).forEach(key => {
        if (event.key && accelerators[key].keyPress === event.key.toLowerCase() && accelerators[key]) {
            keysDown[key] = false;
        }
    })
}

export function handleKeyDown(self: MGWebGL, event) {
    const accelerators = self.props.keyboardAccelerators as unknown as Record<string, KeyboardAccelerator>
    const keysDown = self.keysDown as unknown as Record<string, boolean>
    const eventModifiersCodes: string[] = []

    if (event.shiftKey) eventModifiersCodes.push('shiftKey')
    if (event.ctrlKey) eventModifiersCodes.push('ctrlKey')
    if (event.metaKey) eventModifiersCodes.push('metaKey')
    if (event.altKey) eventModifiersCodes.push('altKey')

    Object.keys(accelerators).forEach(key => {
        if (
            event.key &&
            accelerators[key].keyPress === event.key.toLowerCase() &&
            accelerators[key].modifiers.every(modifier => event[modifier]) &&
            eventModifiersCodes.every(modifier => accelerators[key].modifiers.includes(modifier))
        ) {
            keysDown[key] = true
        } else {
            keysDown[key] = false
        }
    })

    /**
     * No longer necessary but leaving it here in case we want to handle something
     * not taken care of upstairs
    */

    let doContinue = true
    if (self.props.onKeyPress) {
        doContinue = self.props.onKeyPress(event) as boolean
    }

    if (!doContinue) return

}
