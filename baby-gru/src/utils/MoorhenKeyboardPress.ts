import * as vec3 from 'gl-matrix/vec3';
import * as quat4 from 'gl-matrix/quat';
import { Dispatch } from "react";
import { AnyAction, Store } from "@reduxjs/toolkit";
import { quatToMat4, quat4Inverse } from '../WebGLgComponents/quatToMat4';
import { getDeviceScale } from '../WebGLgComponents/webGLUtils';
import { vec3Create } from '../WebGLgComponents/mgMaths';
import { moorhen } from "../types/moorhen";
import { webGL } from "../types/mgWebGL";
import { setHoveredAtom } from "../store/hoveringStatesSlice";
import { changeMapRepresentationRadii } from "../store/mapRepresentationsSlice";
import { triggerUpdate } from "../store/moleculeMapUpdateSlice";
import { setOrigin, setZoom, setQuat, setShortCutHelp,setClipStart, setClipEnd, triggerClearLabels } from "../store";
import { Shortcut } from '../InstanceManager/Preferences';
import { cidToSpec, getCentreAtom } from "./utils"
import { setShownControl, RootState, enqueueSnackbar  } from '@/store';
import { removeAnnotationsByTag } from '../store/annotationsSlice';
import { removeVectorsByTag } from '../store/vectorsSlice';
import { removeObjectsByTag } from '../store/threeDObjectsSlice';
import { SOURCE_ATOM_LABEL, SOURCE_CLICKED_ARROW, SOURCE_KEPT_ANGLE, SOURCE_MEASURE, TAG_SOURCE } from './tags';
import { MoorhenInstance } from '@/InstanceManager';

const apresEdit = (molecule: moorhen.Molecule, moorhenInstance: MoorhenInstance ) => {
    molecule.setAtomsDirty(true)
    molecule.redraw()
    moorhenInstance.dispatch( setHoveredAtom({ molecule: null, cid: null,  atomInfo: null }) )
    moorhenInstance.dispatch( triggerUpdate(molecule.molNo) )
    moorhenInstance.triggerMoleculeChanged(molecule.uniqueId, "refine");
}


export const moorhenKeyPress = (
    event: KeyboardEvent, 
    hoveredAtom: moorhen.HoveredAtom,
    activeMap: moorhen.Map,
    molecules: moorhen.Molecule[],
    viewOnly: boolean,
    moorhenInstance: MoorhenInstance,
    shortCuts: {[key: string]: Shortcut}, 
    showShortcutToast: boolean, 
    shortcutOnHoveredAtom: boolean
): boolean | Promise<boolean> => {
    


    const store = moorhenInstance.store
    const dispatch = moorhenInstance.dispatch
    const commandCentre = moorhenInstance.commandCentre
    const originState = store.getState().sceneSettings.origin
    const zoom = store.getState().sceneSettings.zoom
    const myQuat = store.getState().glRef.quat
    const fogStart = store.getState().sceneSettings.fogStart
    const fogEnd = store.getState().sceneSettings.fogEnd
    const clipStart = store.getState().sceneSettings.clipStart
    const clipEnd = store.getState().sceneSettings.clipEnd
    const width = store.getState().sceneSettings.width
    const height = store.getState().sceneSettings.height
    const cursorPosition = store.getState().glRef.cursorPosition
    const shortCutHelp = store.getState().glRef.shortCutHelp

    const getFrontAndBackPos = () : [number[], number[], number, number] =>  {
        const x = cursorPosition[0];
        const y = cursorPosition[1];
        const invQuat = quat4.create();
        quat4Inverse(myQuat, invQuat);
        const theMatrix = quatToMat4(invQuat);
        const ratio = width / height;
        const minX = (-24. * ratio * zoom);
        const maxX = (24. * ratio * zoom);
        const minY = (-24. * zoom);
        const maxY = (24. * zoom);
        const fracX = 1.0 * x / width
        const fracY = 1.0 * (y) / height
        const theX = minX + fracX * (maxX - minX);
        const theY = maxY - fracY * (maxY - minY);
        const frontPos = vec3Create([theX, theY, -clipStart]); // Maybe should be -clipStart
        const backPos = vec3Create([theX, theY, clipEnd]);
        vec3.transformMat4(frontPos, frontPos, theMatrix);
        vec3.transformMat4(backPos, backPos, theMatrix);
        vec3.subtract(frontPos, frontPos, originState);
        vec3.subtract(backPos, backPos, originState);
        return [frontPos, backPos, x*getDeviceScale(), y*getDeviceScale()];
    }

    const doAtomInfo = async (): Promise<boolean> => {
        if (hoveredAtom.molecule) {
            let chosenAtom: moorhen.ResidueSpec
            chosenAtom = cidToSpec(hoveredAtom.cid)
            const fragmentCid = chosenAtom.cid
            const chosenMolecule = hoveredAtom.molecule
            dispatch(setShownControl({ name: "atomInfo", payload: { molNo: chosenMolecule.molNo, fragmentCid } }))
            return false
        }
    }

    // edit runs the typed worker command(s) on the chosen atom's molecule
    const doShortCut = async (
        edit: (arg0: moorhen.Molecule, arg1: moorhen.ResidueSpec) => Promise<unknown>
    ): Promise<boolean> => {
        let chosenMolecule: moorhen.Molecule
        let chosenAtom: moorhen.ResidueSpec
        let residueCid: string
        
        if (!shortcutOnHoveredAtom) {
            [chosenMolecule, residueCid] = await getCentreAtom(molecules, commandCentre, store)
            if (typeof chosenMolecule === 'undefined' || !residueCid) {
                console.log('Cannot find atom in the centre of the view...')
                return true
            }
            chosenAtom = cidToSpec(residueCid)
        } else if (hoveredAtom.molecule) {
            chosenAtom = cidToSpec(hoveredAtom.cid)
            chosenMolecule = hoveredAtom.molecule
        }
        
        if (chosenAtom && chosenMolecule) {
            return edit(chosenMolecule, chosenAtom)
            .then(_ => {
                apresEdit(chosenMolecule, moorhenInstance)
            })
            .then(_ => false)
            .catch(err => {
                console.log(err)
                return true
            })
        }
        return true
    }
    
    const modifiers: string[] = []
    const eventModifiersCodes: string[] = []

    if (event.shiftKey) {
        modifiers.push("<Shift>")
        eventModifiersCodes.push('shiftKey')
    }
    if (event.ctrlKey) {
        modifiers.push("<Ctrl>")
        eventModifiersCodes.push('ctrlKey')
    }
    if (event.metaKey) {
        modifiers.push("<Meta>")
        eventModifiersCodes.push('metaKey')
    }
    if (event.altKey) {
        modifiers.push("<Alt>")
        eventModifiersCodes.push('altKey')
    }
    if (event.key === " ") modifiers.push("<Space>")

    let action: null | string = null;

    for (const key of Object.keys(shortCuts)) {
        if (event.key && shortCuts[key].keyPress === event.key.toLowerCase() && shortCuts[key].modifiers.every(modifier => event[modifier]) && eventModifiersCodes.every(modifier => shortCuts[key].modifiers.includes(modifier))) {
            action = key
            break
        }
    }

    if (!action) {
        return true
    }

    if (action === 'sphere_refine' && activeMap && !viewOnly) {
        const sphereRefine = (chosenMolecule: moorhen.Molecule, chosenAtom: moorhen.ResidueSpec) => {
            return moorhenInstance.workerCommand.refine_residues_using_atom_cid(chosenMolecule.molNo, `//${chosenAtom.chain_id}/${chosenAtom.res_no}`, "SPHERE", 4000)
        }
        if (showShortcutToast) {
            dispatch(enqueueSnackbar({ message:"Sphere refine",  variant: "info"}))
        }
        return doShortCut(sphereRefine)
    }

    else if ((action === 'undo' || action === 'redo') && !viewOnly) {
        const selectedMolNo = commandCentre.history.lastModifiedMolNo()
        const selectedMolecule = molecules.find(molecule => molecule.molNo === selectedMolNo)
        let promise: Promise<void>
        if(!selectedMolecule) {
            return true
        } else if (action === 'undo') {
            promise = selectedMolecule.undo()
        } else {
            promise = selectedMolecule.redo()
        }
        promise.then(_ => {
            dispatch( triggerUpdate(selectedMolecule.molNo) )
        })
        return false
    }

    else if (action === 'flip_peptide' && activeMap && !viewOnly) {
        const flipPeptide = (chosenMolecule: moorhen.Molecule, chosenAtom: moorhen.ResidueSpec) => {
            return moorhenInstance.workerCommand.flipPeptide_cid(chosenMolecule.molNo, `//${chosenAtom.chain_id}/${chosenAtom.res_no}/${chosenAtom.atom_name}`, '')
        }
        if (showShortcutToast) dispatch(enqueueSnackbar({ message:"Flip peptide",  variant: "info"}))
        return doShortCut(flipPeptide)
    }

    else if (action === 'triple_refine' && activeMap && !viewOnly) {
        const tripleRefine = (chosenMolecule: moorhen.Molecule, chosenAtom: moorhen.ResidueSpec) => {
            return moorhenInstance.workerCommand.refine_residues_using_atom_cid(chosenMolecule.molNo, `//${chosenAtom.chain_id}/${chosenAtom.res_no}`, "TRIPLE", 4000)
        }
        if (showShortcutToast) dispatch(enqueueSnackbar({ message:"Triple refine",  variant: "info"}))
        return doShortCut(tripleRefine)
    }

    else if (action === 'auto_fit_rotamer' && activeMap && !viewOnly) {
        // Goes through the molecule so that only the hovered alt conf is fitted (see MoorhenMolecule.autoFitRotamer)
        const autoFit = (chosenMolecule: moorhen.Molecule, chosenAtom: moorhen.ResidueSpec) => {
            return chosenMolecule.autoFitRotamer(chosenAtom.chain_id, chosenAtom.res_no, chosenAtom.ins_code, chosenAtom.alt_conf, activeMap)
        }
        if (showShortcutToast) dispatch(enqueueSnackbar({ message:"Auto fit rotamer",  variant: "info"}))
        return doShortCut(autoFit)
    }

    else if (action === 'add_terminal_residue' && activeMap && !viewOnly) {
        const addTerminalResidue = (chosenMolecule: moorhen.Molecule, chosenAtom: moorhen.ResidueSpec) => {
            return moorhenInstance.workerCommand.add_terminal_residue_directly_using_cid(chosenMolecule.molNo, `//${chosenAtom.chain_id}/${chosenAtom.res_no}`)
        }
        if (showShortcutToast) dispatch(enqueueSnackbar({ message:"Add residue",  variant: "info"}))
        return doShortCut(addTerminalResidue)
    }

    else if (action === 'delete_residue' && !viewOnly) {
        const deleteResidue = (chosenMolecule: moorhen.Molecule, chosenAtom: moorhen.ResidueSpec) => {
            return moorhenInstance.workerCommand.delete_using_cid(
                chosenMolecule.molNo,
                `/1/${chosenAtom.chain_id}/${chosenAtom.res_no}/*${chosenAtom.alt_conf === "" ? "" : ":" + chosenAtom.alt_conf}`,
                'LITERAL'
            )
        }
        if (showShortcutToast) dispatch(enqueueSnackbar({ message:"Delete residue",  variant: "info"}))
        return doShortCut(deleteResidue)
    }

    else if (action === 'eigen_flip' && !viewOnly) {
        // A residue CID here, where the context menu button passes an atom CID
        const eigenFlip = (chosenMolecule: moorhen.Molecule, chosenAtom: moorhen.ResidueSpec) => {
            return moorhenInstance.workerCommand.eigen_flip_ligand(chosenMolecule.molNo, `//${chosenAtom.chain_id}/${chosenAtom.res_no}`)
        }
        if (showShortcutToast) dispatch(enqueueSnackbar({ message:"Eigen flip",  variant: "info"}))
        return doShortCut(eigenFlip)
    }

    else if (action === 'add_water' && !viewOnly) {
        const addWater = async (): Promise<boolean> => {
            // Add to the hovered molecule if shortcuts act on the hovered atom, otherwise to the
            // molecule with the atom nearest the centre of the view.
            let chosenMolecule: moorhen.Molecule = shortcutOnHoveredAtom ? hoveredAtom.molecule : null
            if (!chosenMolecule) {
                [chosenMolecule] = await getCentreAtom(molecules, commandCentre, store)
            }
            if (!chosenMolecule) {
                dispatch(enqueueSnackbar({ message: "No model to add a water to", variant: "warning" }))
                return true
            }
            if (showShortcutToast) dispatch(enqueueSnackbar({ message: "Add water", variant: "info" }))
            await chosenMolecule.addLigandOfType("HOH")
            dispatch(triggerUpdate(chosenMolecule.molNo))
            return false
        }
        return addWater()
    }

    else if (action === 'go_to_residue' && molecules.length > 0) {
        dispatch(setShownControl({ name: "goToResidue"}))
    }

    else if (action === 'go_to_blob' && activeMap && !viewOnly) {
        if (showShortcutToast) dispatch(enqueueSnackbar({ message:"Go to blob",  variant: "info"}))
        const frontAndBack: [number[], number[], number, number] = getFrontAndBackPos()
        const goToBlobEvent = {
            back: [frontAndBack[0][0], frontAndBack[0][1], frontAndBack[0][2]],
            front: [frontAndBack[1][0], frontAndBack[1][1], frontAndBack[1][2]],
            windowX: frontAndBack[2],
            windowY: frontAndBack[3],
        };

        moorhenInstance.workerCommand.go_to_blob_array(
            [goToBlobEvent.front[0], goToBlobEvent.front[1], goToBlobEvent.front[2]],
            [goToBlobEvent.back[0], goToBlobEvent.back[1], goToBlobEvent.back[2]],
            0.5
        )
        .then(newOrigin => {
            if (newOrigin.length === 3) {
                dispatch(setOrigin([-newOrigin[0], -newOrigin[1], -newOrigin[2]]))
            }
        })
    }

    else if (action === 'clear_labels') {
        dispatch(triggerClearLabels(true))
        // What the view made on click: atom labels (annotations), measures and arrows (vectors),
        // and the angles between measures kept as 3D objects.
        // Here, not on the trigger: resetting the view flips that too, and keeps them.
        dispatch(removeAnnotationsByTag({ [TAG_SOURCE]: SOURCE_ATOM_LABEL }))
        dispatch(removeVectorsByTag({ [TAG_SOURCE]: SOURCE_MEASURE }))
        dispatch(removeVectorsByTag({ [TAG_SOURCE]: SOURCE_CLICKED_ARROW }))
        dispatch(removeObjectsByTag({ [TAG_SOURCE]: SOURCE_KEPT_ANGLE }))
        molecules.forEach(molecule => molecule.clearBuffersOfStyle('residueSelection'))
        if (showShortcutToast) dispatch(enqueueSnackbar({ message:"Clear labels, measures, arrows and angles",  variant: "info"}))
    }

    else if (action === 'move_up') {
        const invQuat = quat4.create();
        quat4Inverse(myQuat, invQuat);
        const theMatrix = quatToMat4(invQuat);
        const yshift = vec3Create([0, 4. / getDeviceScale(), 0]);
        vec3.transformMat4(yshift, yshift, theMatrix);
        const x = originState[0] + (yshift[0] / 8. * zoom)
        const y = originState[1] + (yshift[1] / 8. * zoom)
        const z = originState[2] + (yshift[2] / 8. * zoom)
        dispatch(setOrigin([x, y, z]))
    }

    else if (action === 'move_down') {
        const invQuat = quat4.create();
        quat4Inverse(myQuat, invQuat);
        const theMatrix = quatToMat4(invQuat);
        const yshift = vec3Create([0, -4. / getDeviceScale(), 0]);
        vec3.transformMat4(yshift, yshift, theMatrix);
        const x = originState[0] + (yshift[0] / 8. * zoom);
        const y = originState[1] + (yshift[1] / 8. * zoom);
        const z = originState[2] + (yshift[2] / 8. * zoom);
        dispatch(setOrigin([x, y, z]))
    }

    else if (action === 'move_left') {
        const invQuat = quat4.create();
        quat4Inverse(myQuat, invQuat);
        const theMatrix = quatToMat4(invQuat);
        const xshift = vec3Create([-4. / getDeviceScale(), 0, 0]);
        vec3.transformMat4(xshift, xshift, theMatrix);
        const x = originState[0] + (xshift[0] / 8. * zoom)
        const y = originState[1] + (xshift[1] / 8. * zoom)
        const z = originState[2] + (xshift[2] / 8. * zoom)
        dispatch(setOrigin([x, y, z]))
    }

    else if (action === 'move_right') {
        const invQuat = quat4.create();
        quat4Inverse(myQuat, invQuat);
        const theMatrix = quatToMat4(invQuat);
        const xshift = vec3Create([4. / getDeviceScale(), 0, 0]);
        vec3.transformMat4(xshift, xshift, theMatrix);
        const x = originState[0] + (xshift[0] / 8. * zoom)
        const y = originState[1] + (xshift[1] / 8. * zoom)
        const z = originState[2] + (xshift[2] / 8. * zoom)
        dispatch(setOrigin([x, y, z]))
    }

    else if (action === 'restore_scene') {
        const newQuat = quat4.create()
        quat4.set(newQuat, 0, 0, 0, -1)
        dispatch(setZoom(1.0))
        dispatch(setQuat(newQuat))
        dispatch(triggerClearLabels(true))
    }

    else if (action === 'increase_map_radius' || action === 'decrease_map_radius') {
        if (activeMap) {
            // Every shown representation of the active map, each in the draw mode it is in (map-display.md)
            dispatch( changeMapRepresentationRadii({ mapUid: activeMap.uniqueId, by: action === 'increase_map_radius' ? 2 : -2 }) )
        }
    }

    else if (action === 'take_screenshot') {
        dispatch(setShownControl({ name: "screenshot" }))
    }

    else if (action === 'show_shortcuts') {
        let showShortCutHelp: string[] = [];

        if(shortCutHelp.length===0){
            showShortCutHelp = Object.keys(shortCuts).filter(key => !viewOnly || shortCuts[key].viewOnly).map(key => {
                const modifiers = []
                if (shortCuts[key].modifiers.includes('shiftKey')) modifiers.push("<Shift>")
                if (shortCuts[key].modifiers.includes('ctrlKey')) modifiers.push("<Ctrl>")
                if (shortCuts[key].modifiers.includes('metaKey')) modifiers.push("<Meta>")
                if (shortCuts[key].modifiers.includes('altKey')) modifiers.push("<Alt>")
                if (shortCuts[key].keyPress === " ") modifiers.push("<Space>")
                return `${modifiers.join("-")} ${shortCuts[key].keyPress} ${shortCuts[key].label}`
            })
            showShortCutHelp.push(`<Shift><Alt> Translate View`)
            showShortCutHelp.push(`<Shift> Rotate View`)
            showShortCutHelp.push(`Double click go to blob`)
            showShortCutHelp.push(`<Ctrl><Scroll> Change active map contour lvl.`)
        } else  {
            showShortCutHelp = []
        }
        dispatch(setShortCutHelp(showShortCutHelp))
        if (showShortcutToast) dispatch(enqueueSnackbar({ message:(showShortCutHelp.length>0) ? 'Show help' : 'Hide help',  variant: "info"}))
        return false
    }

    else if (action === 'jump_next_residue' || action === 'jump_previous_residue') {
        getCentreAtom(molecules, commandCentre, store)
        .then(async result => {
            if (!result) {
                console.log('Cannot find atom in the centre of the view...') 
                return
            }

            const [selectedMolecule, residueCid] = result
            if (typeof selectedMolecule === 'undefined' || !residueCid) {
                return
            }

            const chosenAtom = cidToSpec(residueCid)
            const selectedSequence = selectedMolecule.sequences.find(sequence => sequence.chain === chosenAtom.chain_id)
            if (typeof selectedSequence === 'undefined') {
                return
            }
            
            let nextResNum: number
            const selectedResidueIndex = selectedSequence.sequence.findIndex(res => res.resNum === chosenAtom.res_no)
            if (selectedResidueIndex === -1) {
                return
            } else if (action === 'jump_next_residue' && selectedResidueIndex !== selectedSequence.sequence.length - 1) {
                nextResNum = selectedSequence.sequence[selectedResidueIndex + 1].resNum
            } else if (action === 'jump_previous_residue' && selectedResidueIndex !== 0) {
                nextResNum = selectedSequence.sequence[selectedResidueIndex - 1].resNum
            } else {
                return
            }
            // Translate only: keep the current orientation and zoom, so stepping along the chain is a
            // short slide rather than a re-orientation per residue. Centre on CA so the steps follow
            // the backbone; residues without one (nucleic acids, ligands) use the whole residue.
            const nextResidueCid = `/*/${chosenAtom.chain_id}/${nextResNum}-${nextResNum}/`
            const caAtoms = await selectedMolecule.gemmiAtomsForCid(nextResidueCid + "CA")
            await store.dispatch(setOrigin([-caAtoms[0].x, -caAtoms[0].y, -caAtoms[0].z]))
        })
        .catch(err => console.log(err))

    }

    else if (action === 'decrease_front_clip') {
        dispatch(setClipStart(clipStart-0.5))
        if (showShortcutToast) dispatch(enqueueSnackbar({ message:`Front clip down (${clipStart-0.5})`,  variant: "info", autoHideDuration: 1000, tag: "front_clip_down"}))
        return false
    }

    else if (action === 'increase_front_clip') {
        dispatch(setClipStart(clipStart+0.5))
        if (showShortcutToast) dispatch(enqueueSnackbar({ message:`Front clip up (${clipStart+0.5})`,  variant: "info", autoHideDuration: 1000, tag: "front_clip_up"}))
        return false
    }

    else if (action === 'decrease_back_clip') {
        dispatch(setClipEnd(clipEnd-0.5))
        if (showShortcutToast) dispatch(enqueueSnackbar({ message:`Back clip down (${clipEnd-0.5})`,  variant: "info", autoHideDuration: 1000, tag: "back_clip_down"}))
        return false
    }

    else if (action === 'increase_back_clip') {
        dispatch(setClipEnd(clipEnd+0.5))
        if (showShortcutToast) dispatch(enqueueSnackbar({ message:`Back clip up (${clipEnd+0.5})`,  variant: "info", autoHideDuration: 1000, tag: "back_clip_up"}))
        return false
    }
    else if (action === 'show_atom_info') {
        return doAtomInfo()
    }

    return true
}
