import { useEffect, useState, useRef } from 'react'
import { DamageRegion, chromeDamageRegions, regionsToClear } from "../../utils/chromeDamageRegions";
import { useDispatch, useSelector, useStore } from 'react-redux'
import * as quat4 from 'gl-matrix/quat';
import * as vec3 from 'gl-matrix/vec3';
import { moorhen } from "../../types/moorhen"
import { get_grid } from "../../utils/utils"
import { addImageOverlay, addTextOverlay, addSvgPathOverlay, addFracPathOverlay, emptyOverlays } from "../../store/overlaysSlice"
import { quatToMat4, quat4Inverse } from '../../WebGLgComponents/quatToMat4.js';
import { contrastingTextColour, latexToImage } from '../../utils/textStyle';
import type { Overlay2DFracPath, Overlay2DObject, Overlay2DSvgPath, Overlay2DTextFrac } from '../../store/overlaysSlice';
import { anyOverlayBehindScene, fracPathPairs, overlaysInDrawOrder } from '../../store/overlaysSlice';
import { setRequestDrawScene } from '../../store/glRefSlice';
import { textBoxFromMetrics } from '../../utils/overlay2DGeometry';
import { drawShape, rotateAbout } from '../../utils/overlay2DDraw';
import {  RootState } from '../../store/MoorhenReduxStore';
import { Store } from '@reduxjs/toolkit';
import { MoorhenStack } from "../interface-base";
import "./UoY-legal.css"

interface ImageFrac2D {
    /** The image or LaTeX text overlay this draws, which places it in the draw order. */
    uniqueId?: string
    x: number
    y: number
    width: number
    height: number
    img: HTMLImageElement
    /** No longer used: the draw order places images. */
    zIndex?: number;
    /** Pixels from the top of the image to its baseline, which is what sits at y. 0 puts the top at y. */
    ascent?: number;
    /** Clockwise turn in degrees, about the middle of the image. */
    rotation?: number;
}

/**
 * The LaTeX text overlays, typeset as images to draw beside the image overlays.
 *
 * Placed by their baseline, as plain text is, so switching a string between text and LaTeX leaves
 * it where it was.
 *
 * @param resolution - Device pixels per CSS pixel the images will be drawn at.
 */
export const latexOverlayImages = async (textOverlays: Overlay2DTextFrac[], backgroundColor: number[], resolution: number): Promise<ImageFrac2D[]> => {
    const images: ImageFrac2D[] = []
    for (const t of textOverlays) {
        if (!t.latex) continue
        const colour = t.fillStyle || t.strokeStyle || contrastingTextColour(backgroundColor)
        const latex = await latexToImage(t.text, t.fontPixelSize, colour, resolution)
        if (latex) {
            images.push({ uniqueId: t.uniqueId, x: t.x, y: t.y, img: latex.img, width: latex.width, height: latex.height, ascent: latex.ascent, zIndex: t.zIndex, rotation: t.rotation })
        }
    }
    return images
}

const stereoQuats = []
let yForward = null
let xForward = null
let zForward = null

const createStereoQuats = () => {
        const yaxis = vec3.create();
        vec3.set(yaxis, 0.0, -1.0, 0.0)

        const angle = 3./180.*Math.PI;

        const dval3_p = Math.cos(angle / 2.0);
        const dval0_y_p = yaxis[0] * Math.sin(angle / 2.0);
        const dval1_y_p = yaxis[1] * Math.sin(angle / 2.0);
        const dval2_y_p = yaxis[2] * Math.sin(angle / 2.0);

        const dval3_m = Math.cos(-angle / 2.0);
        const dval0_y_m = yaxis[0] * Math.sin(-angle / 2.0);
        const dval1_y_m = yaxis[1] * Math.sin(-angle / 2.0);
        const dval2_y_m = yaxis[2] * Math.sin(-angle / 2.0);

        const rotY_p = quat4.create();
        const rotY_m = quat4.create();

        quat4.set(rotY_p, dval0_y_p, dval1_y_p, dval2_y_p, dval3_p);
        quat4.set(rotY_m, dval0_y_m, dval1_y_m, dval2_y_m, dval3_m);

        stereoQuats.push(rotY_p)
        stereoQuats.push(rotY_m)
}

const createThreeWayQuats = () => {
        const xaxis = vec3.create();
        vec3.set(xaxis, 1.0, 0.0, 0.0)
        const yaxis = vec3.create();
        vec3.set(yaxis, 0.0, -1.0, 0.0)

        const zaxis = vec3.create();
        vec3.set(zaxis, 0.0, 0.0, 1.0)

        const angle = -Math.PI/2.;

        const dval3 = Math.cos(angle / 2.0);

        const dval0_x = xaxis[0] * Math.sin(angle / 2.0);
        const dval1_x = xaxis[1] * Math.sin(angle / 2.0);
        const dval2_x = xaxis[2] * Math.sin(angle / 2.0);

        const dval0_y = yaxis[0] * Math.sin(angle / 2.0);
        const dval1_y = yaxis[1] * Math.sin(angle / 2.0);
        const dval2_y = yaxis[2] * Math.sin(angle / 2.0);

        const dval0_z_p = zaxis[0] * Math.sin(angle / 2.0);
        const dval1_z_p = zaxis[1] * Math.sin(angle / 2.0);
        const dval2_z_p = zaxis[2] * Math.sin(angle / 2.0);
        const dval3_z_p = Math.cos(angle / 2.0);

        const dval0_z_m = zaxis[0] * Math.sin(-angle / 2.0);
        const dval1_z_m = zaxis[1] * Math.sin(-angle / 2.0);
        const dval2_z_m = zaxis[2] * Math.sin(-angle / 2.0);
        const dval3_z_m = Math.cos(-angle / 2.0);

        yForward = quat4.create();
        xForward = quat4.create();
        zForward = quat4.create();

        const zPlus = quat4.create();
        const zMinus = quat4.create();

        quat4.set(zForward, 0, 0, 0, -1);
        quat4.set(yForward, dval0_x, dval1_x, dval2_x, dval3);
        quat4.set(xForward, dval0_y, dval1_y, dval2_y, dval3);

        quat4.set(zPlus, dval0_z_p, dval1_z_p, dval2_z_p, dval3_z_p);
        quat4.set(zMinus, dval0_z_m, dval1_z_m, dval2_z_m, dval3_z_p);

        quat4.multiply(xForward, xForward, zMinus);
        quat4.multiply(yForward, yForward, zPlus);


}

function drawArrow(ctx, fromx, fromy, tox, toy, arrowWidth, color, scale){

    const headLength = 10*scale;
    const angle = Math.atan2(toy-fromy,tox-fromx);

    ctx.save();
    ctx.strokeStyle = color;

    ctx.beginPath();
    ctx.moveTo(fromx, fromy);
    ctx.lineTo(tox, toy);
    ctx.lineWidth = arrowWidth*scale;
    ctx.stroke();

    ctx.beginPath();
    ctx.moveTo(tox-headLength*Math.cos(angle-Math.PI/6),
               toy-headLength*Math.sin(angle-Math.PI/6));
    ctx.lineTo(tox, toy);
    ctx.lineTo(tox-headLength*Math.cos(angle+Math.PI/6),
               toy-headLength*Math.sin(angle+Math.PI/6));

    ctx.stroke();
    ctx.restore();
}

/** Which of the two 2D canvases: the one under the 3D scene, or the one over it. */
export type Overlay2DLayer = "behind" | "front"

/**
 * Draw the 2D objects of one layer, in the draw order (store/overlaysSlice.ts drawOrder): those
 * behind the 3D scene, or those in front of it with the help text, the callbacks and the chrome
 * (scale bar, crosshairs, axes) over them.
 *
 * @param background - Behind only: fill with the background colour first. The 3D view is drawn
 *   see-through while anything is behind it, so the colour has to come from here.
 */
export const drawOn2DContext = (canvas2D_ctx: CanvasRenderingContext2D, width: number, height: number, scale: number, helpText: string[], images: ImageFrac2D[], drawQuat: quat4, layer: Overlay2DLayer, store: Store<RootState>, options: { background?: boolean } = {}) => {

    if(!canvas2D_ctx) return

    const backgroundColor = store.getState().sceneSettings.backgroundColor

    const callbacks = store.getState().overlays.callBacks
    const zoom = store.getState().sceneSettings.zoom
    const quat = drawQuat
    const doDrawAxes = store.getState().sceneSettings.drawAxes
    const drawScaleBar = store.getState().sceneSettings.drawScaleBar
    const drawCrosshairs = store.getState().sceneSettings.drawCrosshairs
    const doSideBySideStereo = store.getState().sceneSettings.doSideBySideStereo
    const threeWayViewOrder = store.getState().sceneSettings.threeWayViewOrder
    const doCrossEyedStereo = store.getState().sceneSettings.doCrossEyedStereo
    const doThreeWayView = store.getState().sceneSettings.doThreeWayView
    const doMultiView = store.getState().sceneSettings.doMultiView
    const specifyMultiViewRowsColumns = store.getState().sceneSettings.specifyMultiViewRowsColumns
    const multiViewRows = store.getState().sceneSettings.multiViewRows
    const multiViewColumns = store.getState().sceneSettings.multiViewColumns
    const molecules = store.getState().molecules.moleculeList

    const bright_y = backgroundColor[0] * 0.299 + backgroundColor[1] * 0.587 + backgroundColor[2] * 0.114
    const defaultColour = bright_y < 0.5 ? "white" : "black"

    const { behind, front } = overlaysInDrawOrder(store.getState().overlays)
    // Images and typeset LaTeX, by the object they draw.
    const imageOf = new Map<string, ImageFrac2D>()
    images.forEach(img => { if(img.uniqueId) imageOf.set(img.uniqueId, img) })

    const drawText = (t: Overlay2DTextFrac) => {
        canvas2D_ctx.save()
        canvas2D_ctx.beginPath()
        canvas2D_ctx.lineWidth = t.lineWidth ? t.lineWidth * scale : scale
        canvas2D_ctx.font = Math.floor(t.fontPixelSize*scale) +"px "+t.fontFamily
        if(t.rotation){
            // About the middle of the text, as the handles turn it.
            const [minX, minY, maxX, maxY] = textBoxFromMetrics(canvas2D_ctx.measureText(t.text))
            rotateAbout(canvas2D_ctx, t.x*width + (minX+maxX)/2, t.y*height + (minY+maxY)/2, t.rotation)
        }
        if(t.drawStyle==="stroke"){
            canvas2D_ctx.strokeStyle = t.strokeStyle || defaultColour
            canvas2D_ctx.strokeText(t.text,t.x*width,t.y*height)
        } else {
            canvas2D_ctx.fillStyle = t.fillStyle || defaultColour
            canvas2D_ctx.fillText(t.text,t.x*width,t.y*height)
        }
        canvas2D_ctx.restore()
    }

    const drawSvgPath = (t: Overlay2DSvgPath) => {
        canvas2D_ctx.save()
        // In the path's own units, which are CSS pixels.
        canvas2D_ctx.scale(scale, scale)
        if(t.offset) canvas2D_ctx.translate(t.offset[0], t.offset[1])
        const p = new Path2D(t.path)
        canvas2D_ctx.lineWidth = t.lineWidth ? t.lineWidth : 1.0
        if(t.drawStyle==="stroke"){
            canvas2D_ctx.strokeStyle = t.strokeStyle || defaultColour
            canvas2D_ctx.stroke(p)
        } else {
            if(t.fillStyle&&t.drawStyle!=="gradient"){
                canvas2D_ctx.fillStyle = t.fillStyle
            } else if(t.drawStyle==="gradient"){
                const grad_x0 = t.gradientBoundary[0]
                const grad_y0 = t.gradientBoundary[1]
                const grad_x1 = t.gradientBoundary[2]
                const grad_y1 = t.gradientBoundary[3]
                const grad=canvas2D_ctx.createLinearGradient(grad_x0,grad_y0,grad_x1,grad_y1)
                t.gradientStops.forEach(stop => {
                    grad.addColorStop(stop.stop, stop.colour)
                })
                canvas2D_ctx.fillStyle = grad
            } else {
                canvas2D_ctx.fillStyle = defaultColour
            }
            canvas2D_ctx.fill(p)
        }
        canvas2D_ctx.restore()
    }

    const drawImage = (img: ImageFrac2D | undefined) => {
        if(!img || !img.img) return
        try {
            const left = width*img.x
            const top = height*img.y-(img.ascent ?? 0)*scale
            canvas2D_ctx.save()
            rotateAbout(canvas2D_ctx, left + img.width*scale/2, top + img.height*scale/2, img.rotation)
            canvas2D_ctx.drawImage(img.img,left,top,img.width*scale,img.height*scale)
            canvas2D_ctx.restore()
        } catch(e) {
            console.log("Failed to draw image")
        }
    }

    const drawFracPath = (t: Overlay2DFracPath) => {
        canvas2D_ctx.save()
        canvas2D_ctx.beginPath()
        canvas2D_ctx.lineWidth = t.lineWidth ? t.lineWidth * scale : scale
        if(t.drawStyle==="stroke"){
            canvas2D_ctx.strokeStyle = t.strokeStyle || defaultColour
        } else {
            if(t.fillStyle&&t.drawStyle!=="gradient"){
                canvas2D_ctx.fillStyle = t.fillStyle
            } else if(t.drawStyle==="gradient"){
                const grad_x0 = width*t.gradientBoundary[0]
                const grad_y0 = height*t.gradientBoundary[1]
                const grad_x1 = width*t.gradientBoundary[2]
                const grad_y1 = height*t.gradientBoundary[3]
                const grad=canvas2D_ctx.createLinearGradient(grad_x0,grad_y0,grad_x1,grad_y1)
                t.gradientStops.forEach(stop => {
                    grad.addColorStop(Math.max(Math.min(stop.stop,1.0),0.0), stop.colour)
                })
                canvas2D_ctx.fillStyle = grad
            } else {
                canvas2D_ctx.fillStyle = defaultColour
            }
        }
        // Flat or as pairs: see fracPathPairs.
        const points = fracPathPairs(t.path)
        points.forEach(([x, y], i) => i === 0 ? canvas2D_ctx.moveTo(width*x, height*y) : canvas2D_ctx.lineTo(width*x, height*y))
        if(t.drawStyle==="stroke"){
            canvas2D_ctx.stroke()
        } else {
            canvas2D_ctx.fill()
        }
        canvas2D_ctx.restore()
    }

    /** One object, whatever it is. */
    const drawObject = (o: Overlay2DObject) => {
        switch(o.type){
            case "Text":
                // LaTeX arrives typeset, among the images.
                if(o.latex) drawImage(imageOf.get(o.uniqueId))
                else drawText(o)
                break
            case "SvgPath":
                drawSvgPath(o)
                break
            case "Image":
                drawImage(imageOf.get(o.uniqueId))
                break
            case "FracPath":
                drawFracPath(o)
                break
            default:
                drawShape(canvas2D_ctx, o, width, height, scale, defaultColour)
        }
    }

    if(layer === "behind"){
        if(options.background){
            canvas2D_ctx.save()
            const [r, g, b] = backgroundColor
            canvas2D_ctx.fillStyle = `rgb(${Math.round(r*255)},${Math.round(g*255)},${Math.round(b*255)})`
            canvas2D_ctx.fillRect(0, 0, width, height)
            canvas2D_ctx.restore()
        }
        behind.forEach(drawObject)
        return
    }

    let help_y = 90 // This is a bit bigger than the bird hopefully
    canvas2D_ctx.save()
    canvas2D_ctx.font = "12px helvetica"
    const textMetric = canvas2D_ctx.measureText("Mgq!^(){}|'\"~`√∫Å");
    const actualHeight = textMetric.fontBoundingBoxAscent + textMetric.fontBoundingBoxDescent;
    canvas2D_ctx.fillStyle = defaultColour
    helpText.toReversed().forEach(t => {
        canvas2D_ctx.fillText(t,10,help_y)
        help_y += actualHeight
    })
    canvas2D_ctx.restore()

    front.forEach(drawObject)

    callbacks.forEach(f => {
        canvas2D_ctx.save()
        f(canvas2D_ctx,backgroundColor,width,height,scale)
        canvas2D_ctx.restore()
    })

    if(drawScaleBar) {

        canvas2D_ctx.save()
        if(bright_y<0.5) {
            canvas2D_ctx.strokeStyle = "white"
            canvas2D_ctx.fillStyle = "white"
        } else {
            canvas2D_ctx.strokeStyle = "black"
            canvas2D_ctx.fillStyle = "black"
        }

        canvas2D_ctx.lineWidth = Math.floor(2*scale)

        let viewMult = 1.0
        if(doThreeWayView) viewMult = 2.0

        if(doMultiView) {
            if(specifyMultiViewRowsColumns){
                viewMult = multiViewColumns
            } else {
                const grid = get_grid(molecules.length)
                viewMult = grid[1]
            }
        }

        const scale_fac = 10*zoom* width / height *viewMult
        let scale_pow = Math.pow(10,Math.floor(Math.log(scale_fac)/Math.log(10)))

        let scale_length_fac = scale_pow / scale_fac
        if(scale_length_fac<0.5) {scale_length_fac *=2; scale_pow *= 2}
        if(scale_length_fac<0.5) {scale_length_fac *=2.5; scale_pow *= 2.5}

        if(bright_y<0.5) {
            canvas2D_ctx.strokeStyle = "white"
            canvas2D_ctx.fillStyle = "white"
        } else {
            canvas2D_ctx.strokeStyle = "black"
            canvas2D_ctx.fillStyle = "black"
        }

        canvas2D_ctx.lineWidth = Math.floor(2*scale)

        const end = width - 60*scale

        const wh_ratio = 1.0 * width / height
        const l = 0.21 * width

        const vpos = 30*scale

        canvas2D_ctx.beginPath()
        canvas2D_ctx.moveTo(end,height-vpos)
        canvas2D_ctx.lineTo(end-l*scale_length_fac,height-vpos)
        canvas2D_ctx.stroke()
        canvas2D_ctx.beginPath()
        canvas2D_ctx.moveTo(end,height-vpos-8*scale)
        canvas2D_ctx.lineTo(end,height-vpos+8*scale)
        canvas2D_ctx.stroke()
        canvas2D_ctx.beginPath()
        canvas2D_ctx.moveTo(end-l*scale_length_fac,height-vpos-8*scale)
        canvas2D_ctx.lineTo(end-l*scale_length_fac,height-vpos+8*scale)
        canvas2D_ctx.stroke()

        canvas2D_ctx.font =  Math.floor(22*scale) + "px helvetica"
        canvas2D_ctx.fillText(scale_pow+"Å",end+4*scale,height-vpos+8*scale)

        canvas2D_ctx.restore()
    }

    if(drawCrosshairs){
        canvas2D_ctx.save()
        if(bright_y<0.5) {
            canvas2D_ctx.strokeStyle = "white"
            canvas2D_ctx.fillStyle = "white"
        } else {
            canvas2D_ctx.strokeStyle = "black"
            canvas2D_ctx.fillStyle = "black"
        }

        canvas2D_ctx.lineWidth = 1
        if(!doThreeWayView&&!doCrossEyedStereo&&!doSideBySideStereo&&!doMultiView){
            canvas2D_ctx.beginPath()
            canvas2D_ctx.moveTo(width*.5-5,height*.5)
            canvas2D_ctx.lineTo(width*.5+5,height*.5)
            canvas2D_ctx.stroke()
            canvas2D_ctx.beginPath()
            canvas2D_ctx.moveTo(width*.5,height*.5-5)
            canvas2D_ctx.lineTo(width*.5,height*.5+5)
            canvas2D_ctx.stroke()
        }
        if(doCrossEyedStereo||doSideBySideStereo){
            canvas2D_ctx.beginPath()
            canvas2D_ctx.moveTo(width*.25-5,height*.5)
            canvas2D_ctx.lineTo(width*.25+5,height*.5)
            canvas2D_ctx.stroke()
            canvas2D_ctx.beginPath()
            canvas2D_ctx.moveTo(width*.25,height*.5-5)
            canvas2D_ctx.lineTo(width*.25,height*.5+5)
            canvas2D_ctx.stroke()
            canvas2D_ctx.beginPath()
            canvas2D_ctx.moveTo(width*.75-5,height*.5)
            canvas2D_ctx.lineTo(width*.75+5,height*.5)
            canvas2D_ctx.stroke()
            canvas2D_ctx.beginPath()
            canvas2D_ctx.moveTo(width*.75,height*.5-5)
            canvas2D_ctx.lineTo(width*.75,height*.5+5)
            canvas2D_ctx.stroke()
        }
        if(doThreeWayView){
            if(threeWayViewOrder.length==0){
                canvas2D_ctx.beginPath()
                canvas2D_ctx.moveTo(width*.25-5,height*.25)
                canvas2D_ctx.lineTo(width*.25+5,height*.25)
                canvas2D_ctx.stroke()
                canvas2D_ctx.beginPath()
                canvas2D_ctx.moveTo(width*.25,height*.25-5)
                canvas2D_ctx.lineTo(width*.25,height*.25+5)
                canvas2D_ctx.stroke()
                canvas2D_ctx.beginPath()
                canvas2D_ctx.moveTo(width*.75-5,height*.25)
                canvas2D_ctx.lineTo(width*.75+5,height*.25)
                canvas2D_ctx.stroke()
                canvas2D_ctx.beginPath()
                canvas2D_ctx.moveTo(width*.75,height*.25-5)
                canvas2D_ctx.lineTo(width*.75,height*.25+5)
                canvas2D_ctx.stroke()
                canvas2D_ctx.beginPath()
                canvas2D_ctx.moveTo(width*.25-5,height*.75)
                canvas2D_ctx.lineTo(width*.25+5,height*.75)
                canvas2D_ctx.stroke()
                canvas2D_ctx.beginPath()
                canvas2D_ctx.moveTo(width*.25,height*.75-5)
                canvas2D_ctx.lineTo(width*.25,height*.75+5)
                canvas2D_ctx.stroke()
            }
            if(threeWayViewOrder.length===4){
                if(threeWayViewOrder[0]!==" "){
                    canvas2D_ctx.beginPath()
                    canvas2D_ctx.moveTo(width*.25-5,height*.25)
                    canvas2D_ctx.lineTo(width*.25+5,height*.25)
                    canvas2D_ctx.stroke()
                    canvas2D_ctx.beginPath()
                    canvas2D_ctx.moveTo(width*.25,height*.25-5)
                    canvas2D_ctx.lineTo(width*.25,height*.25+5)
                    canvas2D_ctx.stroke()
                }
                if(threeWayViewOrder[1]!==" "){
                    canvas2D_ctx.beginPath()
                    canvas2D_ctx.moveTo(width*.75-5,height*.25)
                    canvas2D_ctx.lineTo(width*.75+5,height*.25)
                    canvas2D_ctx.stroke()
                    canvas2D_ctx.beginPath()
                    canvas2D_ctx.moveTo(width*.75,height*.25-5)
                    canvas2D_ctx.lineTo(width*.75,height*.25+5)
                    canvas2D_ctx.stroke()
                }
                if(threeWayViewOrder[2]!==" "){
                    canvas2D_ctx.beginPath()
                    canvas2D_ctx.moveTo(width*.25-5,height*.75)
                    canvas2D_ctx.lineTo(width*.25+5,height*.75)
                    canvas2D_ctx.stroke()
                    canvas2D_ctx.beginPath()
                    canvas2D_ctx.moveTo(width*.25,height*.75-5)
                    canvas2D_ctx.lineTo(width*.25,height*.75+5)
                    canvas2D_ctx.stroke()
                }
                if(threeWayViewOrder[3]!==" "){
                    canvas2D_ctx.beginPath()
                    canvas2D_ctx.moveTo(width*.75-5,height*.75)
                    canvas2D_ctx.lineTo(width*.75+5,height*.75)
                    canvas2D_ctx.stroke()
                    canvas2D_ctx.beginPath()
                    canvas2D_ctx.moveTo(width*.75,height*.75-5)
                    canvas2D_ctx.lineTo(width*.75,height*.75+5)
                    canvas2D_ctx.stroke()
                }
            }
        }
        if(doMultiView){
            let rows
            let columns
            if(specifyMultiViewRowsColumns){
                rows = multiViewRows
                columns = multiViewColumns
            } else {
                const grid = get_grid(molecules.length)
                rows = grid[0]
                columns = grid[1]
            }
            for(let irow=0;irow<rows;irow++){
                const row_frac = irow/rows + 0.5/rows
                for(let icol=0;icol<columns;icol++){
                    const col_frac = icol/columns + 0.5/columns
                    canvas2D_ctx.beginPath()
                    canvas2D_ctx.moveTo(width*col_frac-5,height*row_frac)
                    canvas2D_ctx.lineTo(width*col_frac+5,height*row_frac)
                    canvas2D_ctx.stroke()
                    canvas2D_ctx.beginPath()
                    canvas2D_ctx.moveTo(width*col_frac,height*row_frac-5)
                    canvas2D_ctx.lineTo(width*col_frac,height*row_frac+5)
                    canvas2D_ctx.stroke()
                }
            }
        }
        canvas2D_ctx.restore()
    }

    if(doDrawAxes){
        canvas2D_ctx.save()
        if(bright_y<0.5) {
            canvas2D_ctx.strokeStyle = "white"
            canvas2D_ctx.fillStyle = "white"
        } else {
            canvas2D_ctx.strokeStyle = "black"
            canvas2D_ctx.fillStyle = "black"
        }

        canvas2D_ctx.lineWidth = Math.floor(2*scale)
        canvas2D_ctx.font =  Math.floor(22*scale) + "px helvetica"
        const drawAxes = (theQuat,base_x,base_y,multiScale) => {
            const theMatrix = quatToMat4(theQuat);
            const x_axis = vec3.create();
            const y_axis = vec3.create();
            const z_axis = vec3.create();
            vec3.set(x_axis, 1.0, 0.0, 0.0);
            vec3.set(y_axis, 0.0, 1.0, 0.0);
            vec3.set(z_axis, 0.0, 0.0, 1.0);
            vec3.transformMat4(x_axis, x_axis, theMatrix);
            vec3.transformMat4(y_axis, y_axis, theMatrix);
            vec3.transformMat4(z_axis, z_axis, theMatrix);

            const arrow_length = multiScale*scale*40

            if(Math.abs(x_axis[0])>2e-1||Math.abs(x_axis[1])>2e-1)
                drawArrow(canvas2D_ctx, base_x,base_y, base_x+x_axis[0]*arrow_length,base_y-x_axis[1]*arrow_length, 2.0, "red",multiScale*scale)
            if(Math.abs(y_axis[0])>2e-1||Math.abs(y_axis[1])>2e-1)
                drawArrow(canvas2D_ctx, base_x,base_y, base_x+y_axis[0]*arrow_length,base_y-y_axis[1]*arrow_length, 2.0, "#00ff00",multiScale*scale)
            if(Math.abs(z_axis[0])>2e-1||Math.abs(z_axis[1])>2e-1)
                 drawArrow(canvas2D_ctx, base_x,base_y, base_x+z_axis[0]*arrow_length,base_y-z_axis[1]*arrow_length, 2.0, "blue",multiScale*scale)

            canvas2D_ctx.fillText("x",base_x+x_axis[0]*(arrow_length+5*multiScale*scale),base_y-x_axis[1]*(arrow_length+5*multiScale*scale))
            canvas2D_ctx.fillText("y",base_x+y_axis[0]*(arrow_length+5*multiScale*scale),base_y-y_axis[1]*(arrow_length+5*multiScale*scale))
            canvas2D_ctx.fillText("z",base_x+z_axis[0]*(arrow_length+5*multiScale*scale),base_y-z_axis[1]*(arrow_length+5*multiScale*scale))
        }

        if(doCrossEyedStereo||doSideBySideStereo){
            if(stereoQuats.length===0) createStereoQuats()
            const newQuat_p = quat4.clone(quat);
            quat4.multiply(newQuat_p, newQuat_p, stereoQuats[0]);
            let base_x = width*.46
            let base_y = height*.125
            drawAxes(newQuat_p,base_x,base_y,1.0)
            const newQuat_m = quat4.clone(quat);
            quat4.multiply(newQuat_m, newQuat_m, stereoQuats[1]);
            base_x = width*.96
            base_y = height*.125
            drawAxes(newQuat_m,base_x,base_y,1.0)
        } else if(doThreeWayView){
            if(xForward===null) createThreeWayQuats()
            const newQuat_x = quat4.clone(quat);
            quat4.multiply(newQuat_x, newQuat_x, xForward);
            const newQuat_y = quat4.clone(quat);
            quat4.multiply(newQuat_y, newQuat_y, yForward);
            if(threeWayViewOrder.length===0||threeWayViewOrder==="ZXY "){
                let base_x = width*.46
                let base_y = height*.075
                drawAxes(quat,base_x,base_y,0.75)
                base_x = width*.96
                base_y = height*.075
                drawAxes(newQuat_x,base_x,base_y,0.75)
                base_x = width*.46
                base_y = height*.575
                drawAxes(newQuat_y,base_x,base_y,0.75)
            } else {
                if(threeWayViewOrder[0]!==" ") {
                    const base_x = width*.46
                    const base_y = height*.075
                    const newQuat = quat4.clone(quat)
                    if(threeWayViewOrder[0]==="Y")
                        quat4.multiply(newQuat, newQuat, yForward);
                    else if(threeWayViewOrder[0]==="X")
                        quat4.multiply(newQuat, newQuat, xForward);
                    drawAxes(newQuat,base_x,base_y,0.55)
                }
                if(threeWayViewOrder[1]!==" ") {
                    console.log(threeWayViewOrder[1])
                    const base_x = width*.96
                    const base_y = height*.075
                    const newQuat = quat4.clone(quat)
                    if(threeWayViewOrder[1]==="Y")
                        quat4.multiply(newQuat, newQuat, yForward);
                    else if(threeWayViewOrder[1]==="X")
                    quat4.multiply(newQuat, newQuat, xForward);
                    drawAxes(newQuat,base_x,base_y,0.55)
                }
                if(threeWayViewOrder[2]!==" ") {
                    const base_x = width*.46
                    const base_y = height*.575
                    const newQuat = quat4.clone(quat)
                    if(threeWayViewOrder[2]==="Y")
                        quat4.multiply(newQuat, newQuat, yForward);
                    else if(threeWayViewOrder[2]==="X")
                    quat4.multiply(newQuat, newQuat, xForward);
                    drawAxes(newQuat,base_x,base_y,0.55)
                }
                if(threeWayViewOrder[3]!==" ") {
                    const base_x = width*.96
                    const base_y = height*.575
                    const newQuat = quat4.clone(quat)
                    if(threeWayViewOrder[3]==="Y")
                        quat4.multiply(newQuat, newQuat, yForward);
                    else if(threeWayViewOrder[3]==="X")
                    quat4.multiply(newQuat, newQuat, xForward);
                    drawAxes(newQuat,base_x,base_y,0.55)
                }
            }
        } else {
            const base_x = width*.92
            const base_y = height*.125
            drawAxes(quat,base_x,base_y,1.0)
        }
        canvas2D_ctx.restore()
    }
}


export const Moorhen2DOverlay = ((props) => {

    const store = useStore<RootState>()

    const [ isLegalVisible, setIsLegalVisible ] = useState(window.location.hostname==="moorhen.hosted.york.ac.uk" ? true : false)
    
    const width = useSelector((state: moorhen.State) => state.sceneSettings.GlViewportWidth)
    const height = useSelector((state: moorhen.State) => state.sceneSettings.GlViewportHeight)
    const backgroundColor = useSelector((state: moorhen.State) => state.sceneSettings.backgroundColor)

    const imageOverlays = useSelector((state: moorhen.State) => state.overlays.imageOverlayList)
    const textOverlays = useSelector((state: moorhen.State) => state.overlays.textOverlayList)
    const svgPathOverlays = useSelector((state: moorhen.State) => state.overlays.svgPathOverlayList)
    const fracPathOverlays = useSelector((state: moorhen.State) => state.overlays.fracPathOverlayList)
    const shapeOverlays = useSelector((state: moorhen.State) => state.overlays.shapeOverlayList)
    const callbacks = useSelector((state: moorhen.State) => state.overlays.callBacks)
    const drawOrder = useSelector((state: moorhen.State) => state.overlays.drawOrder)
    const behindScene = anyOverlayBehindScene({ drawOrder })
    const dispatch = useDispatch()

    const helpText = useSelector((state: moorhen.State) => state.glRef.shortCutHelp)

    /**
     * Whether each canvas (behind, front) had overlay objects on it when it was last drawn, so an
     * emptied one is cleared exactly once - and in full. The front canvas with only the chrome on
     * it is cleared just where the chrome is; the frame an object leaves it has to be cleared
     * everywhere, or the object stays on screen until a resize.
     */
    const hadObjectsRef = useRef<{ behind: boolean, front: boolean }>({ behind: true, front: true })
    /** Whether each canvas had anything at all on it (objects or chrome) when last drawn. */
    const hadContentRef = useRef<{ behind: boolean, front: boolean }>({ behind: true, front: true })

    /** Last frame's drawing inputs, so a frame that only rotated the view can be skipped. */
    const drawSignatureRef = useRef<unknown[] | null>(null)

    /**
     * Last frame's chrome boxes, so a partial clear also wipes where the chrome *used* to be.
     *
     * Clearing only where chrome is about to be drawn is not enough: switch the axes off and their
     * box leaves the list, nothing clears it, and drawOn2DContext does not draw over it either, so
     * the gizmo stays on screen until something forces a full clear.
     */
    const chromeRegionsRef = useRef<DamageRegion[] | null>(null)

    /** Under the 3D view (see the figure's isolation in MoorhenWebMG), and over it. */
    const behindCanvasRef = useRef<HTMLCanvasElement>(null)
    const frontCanvasRef = useRef<HTMLCanvasElement>(null)

    // The 3D view is drawn see-through while anything is behind it (drawCore.ts, previewRenderer.ts):
    // it has to draw a frame when that starts or stops, whether or not the view is moving.
    const behindSceneRef = useRef(behindScene)
    useEffect(() => {
        if (behindSceneRef.current === behindScene) return
        behindSceneRef.current = behindScene
        dispatch(setRequestDrawScene(true))
    }, [behindScene, dispatch])

    const [images, setImages] = useState<ImageFrac2D[]>([])

    let ratio = 1.0
    if(window.devicePixelRatio) ratio = Math.ceil(window.devicePixelRatio);

    // remove from dom after 5s
    useEffect(() => {
        if (isLegalVisible) {
            const hideTimeout = setTimeout(() => {
                setIsLegalVisible(false);
            }, 5000);
            
            return () => {
                clearTimeout(hideTimeout);
            };
        }
    }, []);


    useEffect(() => {
        const new_images = []
        imageOverlays.forEach(imgSrc => {
            const img = new window.Image()
            if(imgSrc.src.length>0){
                if(imgSrc.src.startsWith("<svg")){
                    const svg = imgSrc.src
                    const blob = new Blob([svg], {type: 'image/svg+xml'})
                    const blobUrl = URL.createObjectURL(blob)
                    img.src = blobUrl
                    img.crossOrigin = "Anonymous"
                    const img_frac:ImageFrac2D = {uniqueId:imgSrc.uniqueId,x:imgSrc.x,y:imgSrc.y,img,width:imgSrc.width,height:imgSrc.height,zIndex:imgSrc.zIndex,rotation:imgSrc.rotation}
                    new_images.push(img_frac)
                } else if(imgSrc.src.startsWith("data:image")){
                    if(imgSrc.src.indexOf(";")>10){
                        const mimeType = imgSrc.src.substring(5,imgSrc.src.indexOf(";"))
                        img.src = imgSrc.src
                        img.crossOrigin = "Anonymous"
                        const img_frac:ImageFrac2D = {uniqueId:imgSrc.uniqueId,x:imgSrc.x,y:imgSrc.y,img,width:imgSrc.width,height:imgSrc.height,zIndex:imgSrc.zIndex,rotation:imgSrc.rotation}
                        new_images.push(img_frac)
                    }
                } else {
                    img.src = imgSrc.src
                    img.crossOrigin = "Anonymous"
                    const img_frac:ImageFrac2D = {uniqueId:imgSrc.uniqueId,x:imgSrc.x,y:imgSrc.y,img,width:imgSrc.width,height:imgSrc.height,zIndex:imgSrc.zIndex,rotation:imgSrc.rotation}
                    new_images.push(img_frac)
                }
            }
        })
        // The LaTeX is typeset before anything is shown, so that it and the images arrive together
        // (it used to be pushed into the array after it had been handed to React, and so only
        // appeared at whatever redraw happened next).
        let superseded = false
        latexOverlayImages(textOverlays, backgroundColor, ratio).then(latexImages => {
            if (!superseded) setImages([...new_images, ...latexImages])
        })
        return () => { superseded = true }
    }, [textOverlays, imageOverlays, backgroundColor, ratio])

    const draw2D = () => {

        // Size only when the size actually changed.
        //
        // Assigning to canvas.width or canvas.height resets the canvas even when the value is the
        // one already there. Truncated, not rounded: canvas.width is an unsigned long, so assigning
        // a fraction truncates towards zero. Rounding here would read back as a different number on
        // any fractional device pixel ratio, the guard would never match, and the reallocation
        // would quietly continue every frame while looking fixed.
        const pixelWidth = Math.trunc(width * ratio)
        const pixelHeight = Math.trunc(height * ratio)

        // Everything is judged from the same store snapshot that drawOn2DContext draws from, not
        // from this render's selector values. The effect can run after a dispatch this render has
        // not seen (React flushes a pending passive effect before the next render, which with a new
        // drawQuat every frame is most of the time); judging from one and drawing the other left
        // ghosts behind.
        const state = store.getState()
        const sceneSettings = state.sceneSettings
        const overlaysNow = state.overlays
        const callbacksNow = overlaysNow.callBacks
        const chromeOnTop = sceneSettings.drawScaleBar || sceneSettings.drawCrosshairs || sceneSettings.drawAxes
        const { behind, front } = overlaysInDrawOrder(overlaysNow)

        // Whether anything other than the view rotation changed since the last call.
        //
        // This effect fires on every frame, because drawScene pushes a new drawQuat each time. But
        // the rotation is used only by the axes (and maybe the callbacks), so on a spin with the
        // axes off there is nothing to redraw. That matters: in Firefox these canvases are software
        // surfaces, and every redraw is copied and format-converted up to the compositor.
        //
        // The slices are compared by reference: coarser, so an unrelated change to sceneSettings
        // causes a redundant redraw, but it cannot go stale.
        const signature = [state.sceneSettings, state.overlays, state.molecules,
                           width, height, ratio, helpText, images]
        const previous = drawSignatureRef.current
        const onlyRotationChanged = previous !== null
            && previous.length === signature.length
            && previous.every((value, i) => value === signature[i])
        drawSignatureRef.current = signature

        // Callbacks get no quat, but nothing stops one reading the rotation out of the store.
        const frontUsesRotation = sceneSettings.drawAxes || callbacksNow.length > 0
        // Objects are unbounded - they can be anywhere - so a canvas carrying one needs a full
        // clear. The chrome is the only thing whose extent is known.
        const objects = {
            behind: behind.length > 0,
            front: front.length > 0 || helpText.length > 0 || callbacksNow.length > 0,
        }

        const simpleLayout = !sceneSettings.doSideBySideStereo && !sceneSettings.doCrossEyedStereo
            && !sceneSettings.doThreeWayView && !sceneSettings.doMultiView
        const chromeRegions = chromeDamageRegions(width, height, 1.0, {
            drawAxes: sceneSettings.drawAxes,
            drawScaleBar: sceneSettings.drawScaleBar,
            drawCrosshairs: sceneSettings.drawCrosshairs,
            simpleLayout,
        })
        // Both this frame's boxes and last frame's: the clear has to cover where the chrome was as
        // well as where it is going. A layout change falls back to a full clear for one frame.
        const clearRegions = regionsToClear(chromeRegionsRef.current, chromeRegions)

        const layers: { layer: Overlay2DLayer, canvas: HTMLCanvasElement | null, hasContent: boolean, usesRotation: boolean, damageOnly: boolean }[] = [
            { layer: "behind", canvas: behindCanvasRef.current, hasContent: objects.behind, usesRotation: false, damageOnly: false },
            { layer: "front", canvas: frontCanvasRef.current, hasContent: objects.front || chromeOnTop, usesRotation: frontUsesRotation,
              damageOnly: clearRegions !== null && !objects.front && !hadObjectsRef.current.front },
        ]

        for (const { layer, canvas, hasContent, usesRotation, damageOnly } of layers) {
            if(!canvas) continue
            if(canvas.width !== pixelWidth) canvas.width = pixelWidth
            if(canvas.height !== pixelHeight) canvas.height = pixelHeight
            const cssWidth = `${width}px`
            const cssHeight = `${height}px`
            if(canvas.style.width !== cssWidth) canvas.style.width = cssWidth
            if(canvas.style.height !== cssHeight) canvas.style.height = cssHeight

            // A canvas that has just become empty still needs one last clear to remove what it was
            // showing; after that it is left alone until something arrives on it again.
            if(!hasContent && !hadContentRef.current[layer]) continue
            if(onlyRotationChanged && !usesRotation) continue
            hadContentRef.current[layer] = hasContent
            hadObjectsRef.current[layer] = objects[layer]

            const ctx = canvas.getContext('2d', { alpha: true })
            if(!ctx) continue
            ctx.setTransform(ratio, 0, 0, ratio, 0, 0);
            // Nothing carries over from the previous frame: the canvas is only reset by a resize.
            ctx.fillStyle = "#000000"
            ctx.strokeStyle = "#000000"
            ctx.lineWidth = 1
            ctx.globalAlpha = 1
            ctx.font = "10px sans-serif"
            ctx.textAlign = "start"
            ctx.textBaseline = "alphabetic"

            if(damageOnly){
                for(const region of clearRegions) ctx.clearRect(region.x, region.y, region.w, region.h)
            } else {
                ctx.clearRect(0,0,width,height)
            }
            drawOn2DContext(ctx, width, height, 1.0, helpText, images, props.drawQuat, layer, store, { background: objects.behind })
        }

        chromeRegionsRef.current = chromeRegions
    }

    useEffect(() => {
        draw2D()
    }, [draw2D,textOverlays,imageOverlays,svgPathOverlays,fracPathOverlays,shapeOverlays,callbacks,drawOrder,props.drawQuat])

    return  <>
           {/* Under the 3D view: the figure is isolated (MoorhenWebMG), so -1 is above its
               background and below the WebGL canvas. Only drawn on while something is behind. */}
           <canvas data-testid="overlay-2d-behind" style={{zIndex:-1, pointerEvents: "none", position: "absolute", top: 0, left:0}} ref={behindCanvasRef} />
           {/* Over the 3D view, and over the WebGPU canvas (z-index 0, earlier in the figure). */}
           <canvas data-testid="overlay-2d-front" style={{zIndex:1, pointerEvents: "none", position: "absolute", top: 0, left:0}} ref={frontCanvasRef} />
           { isLegalVisible && <div className="moorhen-legal-statements" >
                Hosted by the University of York, please see Help-&gt;About for Legal Statements.
                <MoorhenStack direction="line" gap={"1rem"}>
                    <img style={{height:"4rem"}} src={`${props.urlPrefix}/pixmaps/UOY-Logo-Stacked-shield-Black.png`} alt="Moorhen logo"/>
                    <img style={{height:"4rem"}} src={`${props.urlPrefix}/pixmaps/Medical_Research_Council_logo.svg`} alt="Moorhen logo"/>
                    <img style={{height:"4rem"}} src={`${props.urlPrefix}/pixmaps/ccp4-big-logo2-transparent.png`} alt="Moorhen logo"/>
                </MoorhenStack>
           </div>}
            </>
});

