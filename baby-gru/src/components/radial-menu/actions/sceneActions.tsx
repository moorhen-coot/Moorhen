/**
 * What can be done to the things in the scene that are not atoms: a vector, a 3D object, and
 * the scene itself when nothing was clicked.
 *
 * An item owned by something else (`locked`: a representation drew it) can be deleted - its
 * owner redraws it - and looked at in its panel, but not restyled here, since the owner would
 * put it back.
 */
import { addVector, removeObjectById, removeVectorById, setSelectedThreeDObject, setShownSidePanel, updateObject } from "@/store";
import type { RootState } from "@/store";
import { SCENE_LOOKS, currentLook, withLook } from "@/store/sceneLooks";
import { applySceneSettingsSnapshot } from "@/store/sceneSettingsSlice";
import { setBackgroundColor } from "@/store/sceneSettingsSlice";
import type { ThreeDObject } from "@/store/threeDObjectsSlice";
import type { MoorhenVector, VectorsArrowMode, VectorsDrawMode } from "@/store/vectorsSlice";
import { BackgroundColor } from "../../menu-item";
import { BACKGROUND_SWATCHES } from "../../menu-item/backgroundSwatches";
import { ColourPanel } from "../panels";
import type { RGB } from "../panels";
import type { RadialEnv, RadialIcon, RadialItem, RadialMenuModel } from "../types";

/** The quick colours, as #rrggbb. Anything else is mixed in the colour panel. */
const SWATCHES: { name: string; hex: string }[] = [
    { name: "Red", hex: "#e5484d" },
    { name: "Orange", hex: "#f76b15" },
    { name: "Yellow", hex: "#ffc53d" },
    { name: "Green", hex: "#46a758" },
    { name: "Cyan", hex: "#00a2c7" },
    { name: "Blue", hex: "#3e63dd" },
    { name: "Purple", hex: "#8e4ec6" },
    { name: "White", hex: "#f5f5f5" },
    { name: "Grey", hex: "#8b8d98" },
    { name: "Black", hex: "#1c1c1f" },
];

const hexToRgb = (hex: string): RGB => ({
    r: parseInt(hex.slice(1, 3), 16),
    g: parseInt(hex.slice(3, 5), 16),
    b: parseInt(hex.slice(5, 7), 16),
});

const rgbToHex = ({ r, g, b }: RGB): string => `#${[r, g, b].map(channel => Math.round(channel).toString(16).padStart(2, "0")).join("")}`;

/** A "Colour" item: the swatches, then a panel to mix any other. */
const colourItem = (current: RGB, apply: (env: RadialEnv, colour: RGB) => void): RadialItem => {
    const icon: RadialIcon = { svg: "MatSymColors" };
    return {
        id: "colour",
        label: "Colour",
        icon,
        children: [
            ...SWATCHES.map((swatch): RadialItem => ({
                id: `colour.${swatch.hex}`,
                label: swatch.name,
                hint: `Colour: ${swatch.name.toLowerCase()}`,
                icon: { swatch: swatch.hex },
                run: env => apply(env, hexToRgb(swatch.hex)),
            })),
            {
                id: "colour.custom",
                label: "Other…",
                hint: "Mix a colour",
                icon: { text: "…" },
                keepOpen: true,
                run: env => env.openPanel(<ColourPanel initial={current} onChange={colour => apply(env, colour)} />),
            },
        ],
    };
};

/* ------------------------------------------------------------------ vectors */

/** Vectors have no "change one" action: the changed vector takes the old one's place. */
const replaceVector = (env: RadialEnv, uniqueId: string, change: Partial<MoorhenVector>) => {
    const current = env.store.getState().vectors.vectorsList.find(vector => vector.uniqueId === uniqueId);
    if (!current) return;
    env.dispatch(removeVectorById(uniqueId));
    env.dispatch(addVector({ ...current, ...change }));
};

export const vectorModel = (vector: MoorhenVector): RadialMenuModel => {
    const id = vector.uniqueId;
    const style: RadialItem[] = [];
    const look: RadialItem[] = [];

    if (!vector.locked) {
        look.push(colourItem(vector.vectorColour, (env, colour) => replaceVector(env, id, { vectorColour: colour })));

        const arrowIcon: RadialIcon = { svg: "MatSymArrowRight" };
        const arrows: [VectorsArrowMode, string][] = [
            ["none", "None"],
            ["start", "Start"],
            ["end", "End"],
            ["both", "Both"],
        ];
        style.push({
            id: "vectorArrow",
            label: "Arrow heads",
            icon: arrowIcon,
            children: arrows
                .filter(([mode]) => mode !== vector.arrowMode)
                .map(([mode, label]) => ({
                    id: `vectorArrow.${mode}`,
                    label,
                    hint: `Arrow heads: ${label.toLowerCase()}`,
                    icon: arrowIcon,
                    run: env => replaceVector(env, id, { arrowMode: mode }),
                })),
        });

        const nextDrawMode: VectorsDrawMode = vector.drawMode === "cylinder" ? "dashedcylinder" : "cylinder";
        style.push({
            id: `vectorLine.${nextDrawMode}`,
            label: nextDrawMode === "cylinder" ? "Solid line" : "Dashed line",
            icon: { svg: nextDrawMode === "cylinder" ? "MatSymRemove" : "MatSymGrain" },
            run: env => replaceVector(env, id, { drawMode: nextDrawMode }),
        });
    }

    const edit: RadialItem = {
        id: "vectorEdit",
        label: "Edit…",
        hint: "Open the vectors panel",
        icon: { svg: "MatSymEdit" },
        run: env => {
            env.dispatch(setShownSidePanel("vectors"));
        },
    };

    const remove: RadialItem = {
        id: "vectorDelete",
        label: "Delete",
        hint: "Delete this vector",
        icon: { svg: "MatSymDelete" },
        danger: true,
        run: env => {
            env.dispatch(removeVectorById(id));
        },
    };

    return {
        title: "Vector",
        subtitle: vector.labelMode !== "none" && vector.labelText ? vector.labelText : vector.locked ? "locked" : "",
        groups: [
            { direction: "top" as const, label: "Style", items: style },
            { direction: "left" as const, label: "Look", items: look },
            { direction: "right" as const, label: "Edit", items: [edit] },
            { direction: "bottom" as const, label: "Delete", items: [remove] },
        ].filter(group => group.items.length > 0),
    };
};

/* ------------------------------------------------------------------ 3D objects */

const OBJECT_NAMES: Partial<Record<ThreeDObject["type"], string>> = {
    flatfrustum: "Flat frustum",
    truncatedoctahedron: "Truncated octahedron",
};

const objectName = (object: ThreeDObject): string =>
    OBJECT_NAMES[object.type] ?? object.type.charAt(0).toUpperCase() + object.type.slice(1);

export const threeDObjectModel = (object: ThreeDObject): RadialMenuModel => {
    const id = object.uniqueId;
    const look: RadialItem[] = [];
    const place: RadialItem[] = [];

    if (!object.locked) {
        // Object colours are #rrggbbaa: a new colour keeps the transparency the object had
        const alpha = object.colour.length === 9 ? object.colour.slice(7) : "";
        look.push(
            colourItem(hexToRgb(object.colour), (env, colour) => {
                const current = env.store.getState().threeDObjects.objects.find(candidate => candidate.uniqueId === id);
                if (current) env.dispatch(updateObject({ ...current, colour: `${rgbToHex(colour)}${alpha}` }));
            })
        );
        if ("wireframe" in object) {
            look.push({
                id: object.wireframe ? "objectSolid" : "objectWireframe",
                label: object.wireframe ? "Solid" : "Wireframe",
                icon: { svg: object.wireframe ? "MatSymAlbum" : "MatSymFilterFocus" },
                run: env => {
                    const current = env.store.getState().threeDObjects.objects.find(candidate => candidate.uniqueId === id);
                    if (current && "wireframe" in current) env.dispatch(updateObject({ ...current, wireframe: !current.wireframe }));
                },
            });
        }
        place.push({
            id: "objectHandles",
            label: "Move",
            hint: "Show the handles to move, turn and resize it",
            icon: { svg: "MatSymAllOut" },
            run: env => {
                env.dispatch(setSelectedThreeDObject(id));
            },
        });
    }

    const edit: RadialItem = {
        id: "objectEdit",
        label: "Edit…",
        hint: "Open it in the 3D objects panel",
        icon: { svg: "MatSymEdit" },
        run: env => {
            env.dispatch(setSelectedThreeDObject(id));
            env.dispatch(setShownSidePanel("3DObjects"));
        },
    };

    const remove: RadialItem = {
        id: "objectDelete",
        label: "Delete",
        hint: "Delete this object",
        icon: { svg: "MatSymDelete" },
        danger: true,
        run: env => {
            env.dispatch(removeObjectById(id));
        },
    };

    return {
        title: objectName(object),
        subtitle: object.locked ? "3D object · locked" : "3D object",
        groups: [
            { direction: "top" as const, label: "Place", items: place },
            { direction: "left" as const, label: "Look", items: look },
            { direction: "right" as const, label: "Edit", items: [edit] },
            { direction: "bottom" as const, label: "Delete", items: [remove] },
        ].filter(group => group.items.length > 0),
    };
};

/* ------------------------------------------------------------------ nothing clicked */

/**
 * The ready-made looks of the scene settings panel (store/sceneLooks.ts), as one item whose fan
 * holds them: the look the scene has is marked. None while the scene cannot be changed (a scene
 * switch under way, a movie playing), as in the panel.
 */
const lookItem = (state: RootState): RadialItem | null => {
    if (state.userScenes.isSceneChanging || state.movie.isPlaying) return null;
    const current = currentLook(state.sceneSettings);
    const icon: RadialIcon = { svg: "MatSymAutoAwesome" };
    return {
        id: "look",
        label: "Look",
        hint: current ? `Look: ${current.label}` : "Look",
        icon,
        children: SCENE_LOOKS.map(look => ({
            id: `look.${look.id}`,
            label: look.label,
            hint: look.id === current?.id ? `${look.label} (the current look): ${look.description}` : `${look.label}: ${look.description}`,
            icon,
            active: look.id === current?.id,
            run: env => {
                env.dispatch(applySceneSettingsSnapshot(withLook(env.store.getState().sceneSettings, look)));
            },
        })),
    };
};

const BACKGROUND_NAMES = ["Black", "Dark grey", "Grey", "Light grey", "White"];

/**
 * The background: the quick colours of the background selector, black to white (the user,
 * 2026-12-16: "the same colour chip as in the actual selector"), the current one marked; then
 * the selector itself, to mix any other.
 */
const backgroundItem = (state: RootState): RadialItem => {
    const [r, g, b, a] = state.sceneSettings.backgroundColor;
    const current = rgbToHex({ r: r * 255, g: g * 255, b: b * 255 });
    return {
        id: "backgroundColour",
        label: "Background",
        hint: "Background colour",
        icon: { svg: "MatSymColors" },
        children: [
            ...BACKGROUND_SWATCHES.map((hex, index): RadialItem => {
                const { r, g, b } = hexToRgb(hex);
                const name = BACKGROUND_NAMES[index] ?? hex;
                return {
                    id: `backgroundColour.${hex}`,
                    label: name,
                    hint: `Background: ${name.toLowerCase()}`,
                    icon: { swatch: hex },
                    active: hex === current,
                    run: env => {
                        env.dispatch(setBackgroundColor([r / 255, g / 255, b / 255, a]));
                    },
                };
            }),
            {
                id: "backgroundColour.custom",
                label: "Other…",
                hint: "Mix a background colour",
                icon: { text: "…" },
                keepOpen: true,
                run: env => env.openPanel(<BackgroundColor />),
            },
        ],
    };
};

export const sceneModel = (state: RootState): RadialMenuModel => {
    const look = lookItem(state);
    return {
        title: "Scene",
        subtitle: "",
        groups: [
            {
                direction: "top" as const,
                label: "Look",
                items: [...(look ? [look] : []), backgroundItem(state)],
            },
            {
                direction: "bottom" as const,
                label: "Scene",
                items: [
                    {
                        id: "sceneSettings",
                        label: "Settings…",
                        hint: "Open the scene settings panel",
                        icon: { svg: "MatSymTune" as const },
                        run: (env: RadialEnv) => {
                            env.dispatch(setShownSidePanel("sceneSettings"));
                        },
                    },
                ],
            },
        ],
    };
};
