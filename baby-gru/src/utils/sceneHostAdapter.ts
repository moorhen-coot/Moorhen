/**
 * The live scene, as the shape sceneKeyframe wants to see it.
 *
 * sceneKeyframe takes a SceneHost - the camera, the fadeable objects, and the scene's animatable
 * quantities - and knows nothing about MGWebGL, Redux or molecules. This is where those three
 * become that one, and it is deliberately the only file in the movie work that touches all of
 * them.
 *
 * WHAT COUNTS AS FADEABLE, AND WHY NOT EVERYTHING DOES
 *
 * A molecule representation and a `mesh`-type 3D object each own their display buffers, so fading
 * one is a uniform per buffer and no geometry moves. Everything else in the scene either cannot
 * be faded or should not be:
 *
 *  - 3D primitives (spheres, cylinders, and the rest) are batched across objects into shared
 *    instanced buffers. Fading one would mean splitting a batch, which is the opposite of what
 *    the instancer is for.
 *  - maps are left out for now. Their contours are rebuilt as the view moves, so a fade would
 *    have to survive a rebuild; worth doing, not worth doing first.
 *  - in a WebGL1 context nothing is fadeable, because the shaders have no fade uniform. The list
 *    comes back empty rather than full of controls that would do nothing.
 */

import type { webGL } from "../types/mgWebGL";
import { MOORHEN_3D_OBJECT_TAG_KIND } from "./enums";
import type { FadeableObject, SceneHost, SceneQuantities } from "./sceneKeyframe";
import type { SceneKeyframe, Vec4 } from "./cameraPath";

/** A fadeable object, with the label a picker needs. Not part of SceneHost; the panel's business. */
export interface NamedFadeable extends FadeableObject {
    label: string;
    kind: "representation" | "mesh" | "map";
}

/** Just enough of the store's scene settings for the quantities a keyframe animates. */
interface SceneSettingsForMovie {
    backgroundColor: Vec4;
    lightPosition: Vec4;
    ambient: Vec4;
    diffuse: Vec4;
    specular: Vec4;
    specularPower: number;
    depthBlurDepth: number;
}

/**
 * A molecule representation, as far as fading it goes. The fade is the representation's own
 * (MoleculeRepresentation.setFade), not its buffers': it survives a redraw and is saved with it.
 */
export interface FadeableRepresentation {
    uniqueId: string;
    style: string;
    buffers?: unknown[] | null;
    fade: number;
    setFade(fade: number, requestDraw?: boolean): void;
}

/**
 * A map representation, as far as fading it goes: one that is contoured into buffers (not a 2D
 * slice, which the map draws). The fade is the drawn representation's (MapRepresentation.setFade);
 * its record takes it when the scene is recorded.
 */
export interface FadeableMapRepresentation {
    id: string;
    label: string;
    fade: number;
    setFade(fade: number): void;
}

/** What the adapter needs from its surroundings, so the dependencies are visible in one place. */
export interface SceneHostInputs {
    glRef: React.RefObject<webGL.MGWebGL>;
    molecules: { name: string; representations?: FadeableRepresentation[] }[];
    /** The map representations that can be faded. Absent where there are no maps to speak of (tests). */
    mapRepresentations?: FadeableMapRepresentation[];
    /** The 3D objects slice's list. Only `mesh` entries are fadeable. */
    threeDObjects: { uniqueId: string; type: string; name?: string }[];
    /**
     * The scene's display buffers, from the glRef slice rather than the renderer.
     *
     * The renderer does not own them either - drawScene reads them from the store on every frame -
     * so taking them from anywhere else would be reading a copy.
     */
    displayBuffers: {
        alphaMultiplier?: number;
        setAlphaMultiplier?: (value: number) => void;
        pick_info?: { instance_tags?: string[]; instance_tag_kind?: string };
    }[];
    sceneSettings: SceneSettingsForMovie;
    /** Writing a scene quantity. The panel supplies a dispatch; a test supplies a spy. */
    writeScene: (scene: SceneKeyframe) => void;
    /** Ask for a redraw once something has changed. */
    redraw: () => void;
}

/**
 * Every representation of every molecule, and every mesh object, that can actually be faded.
 *
 * Exported separately from the host because the panel wants the labels for its picker, and the
 * host deliberately does not carry them - a label is a thing to show a person, not a thing a
 * movie records.
 */
export function fadeableObjects(inputs: SceneHostInputs): NamedFadeable[] {
    const gl = inputs.glRef?.current;
    if (!gl?.supportsObjectFading) return [];

    const objects: NamedFadeable[] = [];

    inputs.molecules.forEach(molecule => {
        molecule.representations?.forEach(representation => {
            if (!representation.buffers?.length) return;
            objects.push({
                id: representation.uniqueId,
                label: `${molecule.name} · ${representation.style}`,
                kind: "representation",
                get opacity() { return representation.fade ?? 1; },
                setOpacity(value: number) {
                    // No request for a draw from the representation: that is a store dispatch, and
                    // this is called from inside a frame. The host says how to redraw.
                    representation.setFade(value, false);
                    inputs.redraw();
                },
            });
        });
    });

    inputs.mapRepresentations?.forEach(representation => {
        objects.push({
            id: representation.id,
            label: representation.label,
            kind: "map",
            get opacity() { return representation.fade ?? 1; },
            setOpacity(value: number) {
                representation.setFade(value);
                inputs.redraw();
            },
        });
    });

    // A mesh object's buffer is found by the tag it was labelled with when it was drawn, which is
    // the same tag a click resolves through. Primitives carry tags too, but many objects share
    // one instanced buffer, so matching one would fade all of them.
    const meshIds = new Set(
        inputs.threeDObjects.filter(object => object.type === "mesh").map(object => object.uniqueId));
    if (meshIds.size > 0) {
        const displayBuffers = inputs.displayBuffers ?? [];
        meshIds.forEach(id => {
            const buffers = displayBuffers.filter(buffer =>
                buffer.pick_info?.instance_tag_kind === MOORHEN_3D_OBJECT_TAG_KIND
                && buffer.pick_info?.instance_tags?.length === 1
                && buffer.pick_info.instance_tags[0] === id);
            if (!buffers.length) return;

            const named = inputs.threeDObjects.find(object => object.uniqueId === id);
            objects.push({
                id,
                label: named?.name ? `${named.name} (mesh)` : `Mesh ${id.slice(0, 8)}`,
                kind: "mesh",
                get opacity() { return buffers[0]?.alphaMultiplier ?? 1; },
                setOpacity(value: number) {
                    buffers.forEach(buffer => buffer.setAlphaMultiplier?.(value));
                    inputs.redraw();
                },
            });
        });
    }

    return objects;
}

/** The scene's animatable quantities, read from the store and written back through it. */
const quantitiesFrom = (inputs: SceneHostInputs): SceneQuantities => ({
    read: () => ({
        backgroundColor: [...inputs.sceneSettings.backgroundColor] as Vec4,
        lightPosition: [...inputs.sceneSettings.lightPosition] as Vec4,
        ambient: [...inputs.sceneSettings.ambient] as Vec4,
        diffuse: [...inputs.sceneSettings.diffuse] as Vec4,
        specular: [...inputs.sceneSettings.specular] as Vec4,
        specularPower: inputs.sceneSettings.specularPower,
        // The store's name for where the focal plane sits. A keyframe calls it blurDepth.
        blurDepth: inputs.sceneSettings.depthBlurDepth,
    }),
    write: scene => inputs.writeScene(scene),
});

/** The live scene, as a SceneHost. */
export const sceneHostFrom = (inputs: SceneHostInputs): SceneHost => ({
    cameraState: () => inputs.glRef.current.cameraController.state,
    fadeable: () => fadeableObjects(inputs),
    scene: quantitiesFrom(inputs),
});

/** The renderer, as far as the quantities a movie animates go: where MGWebGL keeps them, which is where both renderers read them. */
export interface QuantityRenderer {
    background_colour: ArrayLike<number>;
    blurDepth: number;
    setLightPositionNoUpdate(x: number, y: number, z: number): void;
    setAmbientLightNoUpdate(r: number, g: number, b: number): void;
    setDiffuseLightNoUpdate(r: number, g: number, b: number): void;
    setSpecularLightNoUpdate(r: number, g: number, b: number): void;
    setSpecularPowerNoUpdate(power: number): void;
}

/**
 * A sampled frame's scene quantities, put on the renderer and nowhere else.
 *
 * NOT THROUGH THE STORE, WHILE A MOVIE PLAYS
 *
 * The store is where these live, and writing them there sixty times a second is the wrong way to
 * move them. The background colour is a dependency of the effects that rebuild the vectors', the
 * annotations' and the 3D objects' buffers, so each write rebuilds all three; every write re-renders
 * whatever shows a scene setting; and the effects that carry the values to the renderer run when
 * React gets to them, which is not this frame. The camera has the same problem and the same answer:
 * the movie drives the renderer, and the store is told where things ended up - by whoever plays the
 * movie, when a keyframe is reached.
 *
 * Both renderers read these from the same place (the WebGPU one takes the MGWebGL object as its
 * camera source), so this is the whole of it. Nothing here asks for a draw: the player draws.
 */
export function writeSceneToRenderer(gl: QuantityRenderer | null | undefined, scene: SceneKeyframe): void {
    if (!gl) return;
    const { backgroundColor, lightPosition, ambient, diffuse, specular } = scene;
    // Not setBackground: it rebuilds the labels and draws
    if (backgroundColor) gl.background_colour = [backgroundColor[0], backgroundColor[1], backgroundColor[2], backgroundColor[3]];
    if (lightPosition) gl.setLightPositionNoUpdate(lightPosition[0], lightPosition[1], lightPosition[2]);
    if (ambient) gl.setAmbientLightNoUpdate(ambient[0], ambient[1], ambient[2]);
    if (diffuse) gl.setDiffuseLightNoUpdate(diffuse[0], diffuse[1], diffuse[2]);
    if (specular) gl.setSpecularLightNoUpdate(specular[0], specular[1], specular[2]);
    if (scene.specularPower !== undefined) gl.setSpecularPowerNoUpdate(scene.specularPower);
    if (scene.blurDepth !== undefined) gl.blurDepth = scene.blurDepth;
}
