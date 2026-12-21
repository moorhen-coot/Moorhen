/**
 * The pencil look (pencilOverlay.ts) over a small flat-lit, outlined scene: strokes on what is
 * drawn and the background left alone, the same on the canvas as in a snapshot, tiles that join,
 * the same strokes, bigger, in a snapshot bigger than the canvas, and with shading more and darker
 * strokes on the side turned from the light. And a textured mesh (DisplayBuffer.materials) under it
 * is the picture the same colours make untextured. Laid on the model, the strokes move and turn with
 * it; fixed to the screen, they stay.
 */
import type { DisplayBuffer } from "../../../src/WebGLgComponents/displayBuffer";
import { type BufferMaterial, registerTexture } from "../../../src/WebGLgComponents/textureRegistry";
import { WebGPUPreviewRenderer } from "../../../src/WebGPUComponents/previewRenderer";
import type { PreviewCameraSource } from "../../../src/WebGPUComponents/previewScene";
import { defineCase } from "../helpers/browserCase";
import { type Quad, TEXELS_ACROSS, TEXELS_DOWN, emptyQuad, rectangle, texelCells, texelColours } from "../reference/surfaceLighting";

const WIDTH = 360,
    HEIGHT = 240;

interface Pencil {
    strength: number;
    strokeSize: number;
    shading?: number;
    onModel?: boolean;
}

/** White paper, flat light and outlines: the Goodsell look. `pencil`: the scene's pencil settings, or none. */
function camera(pencil: Pencil | null, canvasWidth?: number): PreviewCameraSource {
    const sceneSettings = pencil
        ? {
              doPencil: true,
              pencilStrength: pencil.strength,
              pencilStrokeSize: pencil.strokeSize,
              pencilShading: pencil.shading ?? 0,
              pencilOnModel: !!pencil.onModel,
          }
        : { doPencil: false };
    return {
        myQuat: [0.2, 0.3, 0, Math.sqrt(1 - 0.13)],
        origin: [-12, -12, -12],
        zoom: 0.4,
        fogClipOffset: 250,
        gl_clipPlane0: [0, 0, -1, -230],
        gl_clipPlane1: [0, 0, 1, 270],
        gl_fog_start: 250,
        gl_fog_end: 290,
        doPerspectiveProjection: false,
        light_positions: [10, 10, 60, 1],
        light_colours_ambient: [0.9, 0.9, 0.9, 1],
        light_colours_diffuse: [0.15, 0.15, 0.15, 1],
        light_colours_specular: [0, 0, 0, 1],
        specularPower: 64,
        background_colour: [1, 1, 1, 1],
        doEdgeDetect: true,
        depthThreshold: 1.0,
        scaleDepth: 4,
        scaleNormal: 0,
        store: { getState: () => ({ sceneSettings }) },
        ...(canvasWidth ? { canvas: { width: canvasWidth } } : {}),
    };
}

/**
 * One grey ball at the view centre, seen along z with the light from the left or the right and no
 * diffuse light at all, so the scene itself is drawn the same on both sides. `lit`: with diffuse
 * light instead and no pencil, to see which side the scene's own shading lights.
 */
function sideLitCamera(side: -1 | 1, options: { shading: number; edges?: boolean; lit?: boolean }): PreviewCameraSource {
    return {
        ...camera(options.lit ? null : { strength: 1, strokeSize: 1, shading: options.shading, onModel: true }),
        myQuat: [0, 0, 0, 1],
        light_positions: [60 * side, 0, 30, 1],
        light_colours_ambient: options.lit ? [0.2, 0.2, 0.2, 1] : [0.5, 0.5, 0.5, 1],
        light_colours_diffuse: options.lit ? [0.6, 0.6, 0.6, 1] : [0, 0, 0, 1],
        doEdgeDetect: options.edges ?? true,
    };
}

/** Balls of a few colours in a clump in the middle of the view; or one grey ball at its centre. */
function balls(one = false): DisplayBuffer {
    const palette = [
        [0.47, 0.63, 0.86],
        [0.9, 0.55, 0.43],
        [0.55, 0.78, 0.59],
        [0.94, 0.82, 0.47],
        [0.75, 0.59, 0.82],
        [0.25, 0.25, 0.3],
    ];
    const positions: number[] = [],
        normals: number[] = [],
        colours: number[] = [],
        indices: number[] = [];
    let seed = 7;
    const random = () => (seed = (seed * 1664525 + 1013904223) >>> 0) / 4294967296;
    const nLat = 12,
        nLon = 18;
    for (let k = 0; k < (one ? 1 : 24); k++) {
        const c = one ? [12, 12, 12] : [12 + (random() - 0.5) * 12, 12 + (random() - 0.5) * 8, 12 + (random() - 0.5) * 6];
        const r = one ? 6 : 1.6 + random() * 1.6;
        const base = positions.length / 3;
        for (let i = 0; i <= nLat; i++)
            for (let j = 0; j <= nLon; j++) {
                const t = (Math.PI * i) / nLat,
                    p = (2 * Math.PI * j) / nLon;
                const n = [Math.sin(t) * Math.cos(p), Math.sin(t) * Math.sin(p), Math.cos(t)];
                positions.push(c[0] + r * n[0], c[1] + r * n[1], c[2] + r * n[2]);
                normals.push(n[0], n[1], n[2]);
                colours.push(...(one ? [0.8, 0.8, 0.8] : palette[k % palette.length]), 1);
            }
        for (let i = 0; i < nLat; i++)
            for (let j = 0; j < nLon; j++) {
                const a = base + i * (nLon + 1) + j,
                    b = a + nLon + 1;
                indices.push(a, b, a + 1, a + 1, b, b + 1);
            }
    }
    return {
        visible: true,
        alphaMultiplier: 1,
        dataVersion: 1,
        bufferTypes: ["TRIANGLES"],
        triangleVertices: [new Float32Array(positions)],
        triangleNormals: [new Float32Array(normals)],
        triangleColours: [new Float32Array(colours)],
        triangleIndexs: [new Uint32Array(indices)],
    } as unknown as DisplayBuffer;
}

/** A quad in the z = 0 plane about the origin, seen straight on: for a texture (surfaceTextures.case.ts). */
const QUAD_HALF_W = 8,
    QUAD_HALF_H = 6,
    QUAD_ZOOM = 0.35;

function quadCamera(pencil: Pencil | null, canvasWidth?: number): PreviewCameraSource {
    return { ...camera(pencil, canvasWidth), myQuat: [0, 0, 0, 1], origin: [0, 0, 0], zoom: QUAD_ZOOM };
}

/** Screen pixels an angstrom of the quad's views, and the quad moved or turned by a whole number of them. */
const QUAD_PIXELS_PER_ANGSTROM = HEIGHT / (48 * QUAD_ZOOM);
const PAN_PIXELS = 20;
/** Turned about the screen's upright by this, the quad is half as wide on the screen. */
const TURN = Math.PI / 3;

/**
 * How alike two pictures are over a rectangle of the first, -1 to 1: the correlation of their
 * levels, which a light that changed all over does not move. `other`: the second picture's level
 * for a pixel of the first.
 */
function alike(
    a: Uint8ClampedArray,
    other: (x: number, y: number) => number,
    box: { x0: number; x1: number; y0: number; y1: number },
    width = WIDTH
): number {
    let n = 0,
        sa = 0,
        sb = 0,
        saa = 0,
        sbb = 0,
        sab = 0;
    for (let y = box.y0; y < box.y1; y++)
        for (let x = box.x0; x < box.x1; x++) {
            const va = a[4 * (y * width + x) + 1],
                vb = other(x, y);
            n++;
            sa += va;
            sb += vb;
            saa += va * va;
            sbb += vb * vb;
            sab += va * vb;
        }
    const spread = Math.sqrt((saa / n - (sa / n) ** 2) * (sbb / n - (sb / n) ** 2));
    return spread > 0 ? (sab / n - (sa / n) * (sb / n)) / spread : 0;
}

function quadBuffer(q: Quad, material: BufferMaterial | null): DisplayBuffer {
    return {
        visible: true,
        alphaMultiplier: 1,
        dataVersion: 1,
        bufferTypes: ["TRIANGLES"],
        triangleVertices: [new Float32Array(q.positions)],
        triangleNormals: [new Float32Array(q.normals)],
        triangleColours: [new Float32Array(q.colours)],
        triangleIndexs: [new Uint32Array(q.indices)],
        triangleTextureCoords: material ? [new Float32Array(q.uvs)] : [],
        materials: material ? [material] : [],
        symmetryMatrices: [],
    } as unknown as DisplayBuffer;
}

/** Pixels differing by more than `tolerance` in any colour channel, and the biggest difference. */
function compare(a: Uint8ClampedArray, b: Uint8ClampedArray, tolerance = 2): { differ: number; worst: number } {
    let differ = 0,
        worst = 0;
    for (let i = 0; i < a.length; i += 4) {
        const d = Math.max(Math.abs(a[i] - b[i]), Math.abs(a[i + 1] - b[i + 1]), Math.abs(a[i + 2] - b[i + 2]));
        worst = Math.max(worst, d);
        if (d > tolerance) differ++;
    }
    return { differ, worst };
}

const isPaper = (data: Uint8ClampedArray, i: number) => data[i] === 255 && data[i + 1] === 255 && data[i + 2] === 255;

export interface PencilReport {
    pixels: number;
    /** With the pencil off in the scene settings, against no settings at all. */
    offVsNone: { differ: number; worst: number };
    /** Background pixels of the plain picture, and how many of them the pencil changed. */
    paper: { pixels: number; changed: number };
    /** Drawn pixels of the plain picture, and how many the pencil lightened towards the paper. */
    drawn: { pixels: number; lightened: number };
    canvasVsSnapshot: { differ: number; worst: number };
    tiledVsWhole: { differ: number; worst: number; tiles: number };
    /** A transparent snapshot: pixels whose alpha the pencil changed. */
    alphaChanged: number;
    /**
     * One ball lit from the left or the right: the mean level of its left half less its right half.
     * `lit` is the scene's own diffuse shading without the pencil, to say which side the light is on;
     * the others are the pencil over a scene with no diffuse light, where only the strokes can differ.
     */
    sides: {
        drawn: number;
        lit: { left: number; right: number };
        shaded: { left: number; right: number };
        /** With nothing else asking for a g-buffer (no edges, no ambient occlusion). */
        shadedAlone: { left: number; right: number };
        unshaded: { left: number; right: number };
    };
    /**
     * A quad with a base colour texture under the pencil, against the same quad cut into one
     * flat-coloured cell per texel under it, at the cells' centres: the largest difference in levels.
     * `plain`: the same two without the pencil, for what the texture alone leaves between them.
     * `pencilChanged`: how far the pencil moved the textured picture at its most, so a pencil that
     * skipped the textured mesh shows.
     */
    textured: { compared: number; worst: number; plain: number; pencilChanged: number };
    /**
     * A flat quad facing the viewer, with the strokes laid on the model and with them fixed to the
     * screen; how alike (alike, above) its middle is in two pictures:
     *   moved: the view moved sideways by a whole number of pixels - `stays`, pixel for pixel;
     *     `follows`, against the pixel that many along;
     *   turned: the quad turned about the screen's upright until it is half as wide - against the
     *     pixels the turn brings each one from (two of them, averaged);
     *   twice: a snapshot twice the canvas, each 2 x 2 pixels averaged, against one its size.
     */
    anchored: Record<"onModel" | "onScreen", { moved: { stays: number; follows: number }; turned: number; twice: number }>;
}

export default defineCase(async (_device: GPUDevice): Promise<PencilReport> => {
    const canvas = document.createElement("canvas");
    canvas.width = WIDTH;
    canvas.height = HEIGHT;
    document.body.appendChild(canvas);
    const errors: string[] = [];
    const renderer = await WebGPUPreviewRenderer.create(canvas, message => errors.push(message));
    const scene = [balls()];
    // With shading, so that what is checked of the canvas, tiles and bigger snapshots is checked of it too
    // And the strokes on the model, as the scene settings start
    const full = { strength: 1, strokeSize: 1, shading: 1, onModel: true };
    try {
        const none = await renderer.snapshot(scene, { ...camera(null), store: undefined }, [], WIDTH, HEIGHT);
        const off = await renderer.snapshot(scene, camera(null), [], WIDTH, HEIGHT);

        renderer.render(scene, camera(full), []);
        const copy = document.createElement("canvas");
        copy.width = WIDTH;
        copy.height = HEIGHT;
        const context = copy.getContext("2d");
        context.drawImage(canvas, 0, 0);
        const shown = context.getImageData(0, 0, WIDTH, HEIGHT).data;
        const whole = await renderer.snapshot(scene, camera(full), [], WIDTH, HEIGHT);
        const tiled = await renderer.snapshot(scene, camera(full), [], WIDTH, HEIGHT, { maxTile: 100 });

        const paper = { pixels: 0, changed: 0 };
        const drawn = { pixels: 0, lightened: 0 };
        for (let i = 0; i < off.data.length; i += 4) {
            const [r, g, b] = [whole.data[i], whole.data[i + 1], whole.data[i + 2]];
            if (isPaper(off.data, i)) {
                paper.pixels++;
                if (r !== 255 || g !== 255 || b !== 255) paper.changed++;
            } else {
                drawn.pixels++;
                if (Math.max(r - off.data[i], g - off.data[i + 1], b - off.data[i + 2]) > 20) drawn.lightened++;
            }
        }

        const clear = await renderer.snapshot(scene, camera(null), [], WIDTH, HEIGHT, { transparentBackground: true });
        const clearPencil = await renderer.snapshot(scene, camera(full), [], WIDTH, HEIGHT, { transparentBackground: true });
        let alphaChanged = 0;
        for (let i = 3; i < clear.data.length; i += 4) if (clear.data[i] !== clearPencil.data[i]) alphaChanged++;

        // Shading: which side of one ball is the darker, by the light's side.
        const ball = [balls(true)];
        const plainBall = await renderer.snapshot(ball, sideLitCamera(-1, { shading: 0, lit: true }), [], WIDTH, HEIGHT);
        let ballPixels = 0;
        const leftLessRight = (data: Uint8ClampedArray) => {
            const sum = [0, 0],
                count = [0, 0];
            for (let y = 0; y < HEIGHT; y++)
                for (let x = 0; x < WIDTH; x++) {
                    const i = 4 * (y * WIDTH + x);
                    if (isPaper(plainBall.data, i)) continue;
                    const side = x < WIDTH / 2 ? 0 : 1;
                    sum[side] += (data[i] + data[i + 1] + data[i + 2]) / 3;
                    count[side]++;
                }
            ballPixels = count[0] + count[1];
            return sum[0] / count[0] - sum[1] / count[1];
        };
        const bothSides = async (options: { shading: number; edges?: boolean; lit?: boolean }) => ({
            left: leftLessRight((await renderer.snapshot(ball, sideLitCamera(-1, options), [], WIDTH, HEIGHT)).data),
            right: leftLessRight((await renderer.snapshot(ball, sideLitCamera(1, options), [], WIDTH, HEIGHT)).data),
        });
        const sides = {
            lit: await bothSides({ shading: 0, lit: true }),
            shaded: await bothSides({ shading: 1 }),
            shadedAlone: await bothSides({ shading: 1, edges: false }),
            unshaded: await bothSides({ shading: 0 }),
            drawn: ballPixels,
        };
        // A textured mesh: its texture multiplied into the vertex colour, then the pencil over it.
        const image = registerTexture({ width: TEXELS_ACROSS, height: TEXELS_DOWN, rgba: new Uint8Array(texelColours().flat()) });
        const tint = [0.9, 1, 0.7, 1];
        const cells = texelCells(-QUAD_HALF_W, -QUAD_HALF_H, QUAD_HALF_W, QUAD_HALF_H, tint);
        const wholeQuad = emptyQuad();
        rectangle(wholeQuad, -QUAD_HALF_W, -QUAD_HALF_H, QUAD_HALF_W, QUAD_HALF_H, [0, 0, 1], tint);
        const texturedQuad = [quadBuffer(wholeQuad, { baseColourTexture: image })];
        const cellsQuad = [quadBuffer(cells.quad, null)];
        const quadShot = async (buffers: DisplayBuffer[], pencil: typeof full | null) =>
            (await renderer.snapshot(buffers, quadCamera(pencil), [], WIDTH, HEIGHT)).data;
        const worstAtCentres = (a: Uint8ClampedArray, b: Uint8ClampedArray) => {
            const pixelsPerAngstrom = HEIGHT / (48 * QUAD_ZOOM);
            let worst = 0;
            for (const [x, y] of cells.centres) {
                const i = 4 * (Math.floor(HEIGHT / 2 - y * pixelsPerAngstrom) * WIDTH + Math.floor(WIDTH / 2 + x * pixelsPerAngstrom));
                worst = Math.max(worst, Math.abs(a[i] - b[i]), Math.abs(a[i + 1] - b[i + 1]), Math.abs(a[i + 2] - b[i + 2]));
            }
            return worst;
        };
        const texturedPlain = await quadShot(texturedQuad, null);
        const texturedPencil = await quadShot(texturedQuad, full);
        const textured = {
            compared: cells.centres.length,
            worst: worstAtCentres(texturedPencil, await quadShot(cellsQuad, full)),
            plain: worstAtCentres(texturedPlain, await quadShot(cellsQuad, null)),
            pencilChanged: compare(texturedPencil, texturedPlain).worst,
        };

        // Strokes on the model, or on the screen: a plain quad moved, turned and drawn twice the size.
        // No outlines, so the strokes on the model are what asks for the g-buffer; big strokes, so
        // that a pixel between two is near both.
        const anchoredReport = async (onModel: boolean) => {
            const pencil = { strength: 1.5, strokeSize: 3, shading: 0, onModel };
            const view = (changes: Partial<PreviewCameraSource>, width = WIDTH, height = HEIGHT) =>
                renderer.snapshot(
                    [quadBuffer(wholeQuad, null)],
                    { ...quadCamera(pencil, WIDTH), doEdgeDetect: false, ...changes },
                    [],
                    width,
                    height
                );
            const still = (await view({})).data;
            const level = (data: Uint8ClampedArray, x: number, y: number, width = WIDTH) => data[4 * (y * width + x) + 1];
            // Well inside the quad wherever it is drawn below: half its width turned, less the move.
            const box = { x0: WIDTH / 2 - 30, x1: WIDTH / 2 + 30, y0: HEIGHT / 2 - 60, y1: HEIGHT / 2 + 60 };
            const moved = (await view({ origin: [PAN_PIXELS / QUAD_PIXELS_PER_ANGSTROM, 0, 0] })).data;
            // Whichever way the screen goes for the model's x
            const follows = Math.max(
                alike(still, (x, y) => level(moved, x + PAN_PIXELS, y), box),
                alike(still, (x, y) => level(moved, x - PAN_PIXELS, y), box)
            );
            const turned = (await view({ myQuat: [0, Math.sin(TURN / 2), 0, Math.cos(TURN / 2)] })).data;
            // A pixel's centre, turned back, is on the line between two pixels of the still picture.
            const from = (x: number) => WIDTH / 2 + 2 * (x - WIDTH / 2);
            const twice = (await view({}, WIDTH * 2, HEIGHT * 2)).data;
            return {
                moved: { stays: alike(still, (x, y) => level(moved, x, y), box), follows },
                turned: alike(turned, (x, y) => (level(still, from(x), y) + level(still, from(x) + 1, y)) / 2, box),
                twice: alike(
                    still,
                    (x, y) =>
                        [0, 1].reduce(
                            (sum, dy) => sum + level(twice, 2 * x, 2 * y + dy, 2 * WIDTH) + level(twice, 2 * x + 1, 2 * y + dy, 2 * WIDTH),
                            0
                        ) / 4,
                    box
                ),
            };
        };
        const anchored = { onModel: await anchoredReport(true), onScreen: await anchoredReport(false) };

        if (errors.length) throw new Error(errors.join("\n"));
        return {
            pixels: WIDTH * HEIGHT,
            offVsNone: compare(off.data, none.data, 0),
            paper,
            drawn,
            canvasVsSnapshot: compare(shown, whole.data),
            tiledVsWhole: { ...compare(tiled.data, whole.data), tiles: tiled.tiles },
            alphaChanged,
            sides,
            textured,
            anchored,
        };
    } finally {
        renderer.destroy();
        canvas.remove();
    }
});
