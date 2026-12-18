/**
 * The pencil look (pencilStrokes.ts) on a small flat-lit, outlined scene: strokes on what is drawn
 * and the background left alone, the same on the canvas as in a snapshot, tiles that join, the same
 * strokes, bigger, in a snapshot bigger than the canvas, and with shading more and darker strokes on
 * the side turned from the light. A textured mesh (DisplayBuffer.materials) under it is the picture
 * the same colours make untextured. Laid on the model, the strokes move and turn with it; fixed to
 * the screen, they stay. A transparent surface has its own strokes, and those of what is behind it
 * show through. Sphere impostors are pencilled, and lines only when the strokes are on the screen.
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

function quadBuffer(q: Quad, material: BufferMaterial | null, extra: Record<string, unknown> = {}): DisplayBuffer {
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
        ...extra,
    } as unknown as DisplayBuffer;
}

/** A flat rectangle facing the viewer at depth z, for the quad's views. */
function sheet(
    x0: number,
    y0: number,
    x1: number,
    y1: number,
    z: number,
    colour: number[],
    extra: Record<string, unknown> = {}
): DisplayBuffer {
    const q = emptyQuad();
    rectangle(q, x0, y0, x1, y1, [0, 0, 1], colour);
    for (let i = 2; i < q.positions.length; i += 3) q.positions[i] = z;
    return quadBuffer(q, null, extra);
}

/** Sphere impostors and a thick line, for the quad's views. */
function spheres(): DisplayBuffer {
    return {
        visible: true,
        alphaMultiplier: 1,
        dataVersion: 1,
        bufferTypes: ["PERFECT_SPHERES"],
        isHoverBuffer: false,
        triangleInstanceOrigins: [new Float32Array([-4, 0, 0, 4, 1, 0])],
        triangleInstanceSizes: [new Float32Array([3, 3, 3, 2.5, 2.5, 2.5])],
        triangleColours: [new Float32Array([0.4, 0.5, 0.6, 1, 0.6, 0.45, 0.4, 1])],
        symmetryMatrices: [],
    } as unknown as DisplayBuffer;
}

function line(): DisplayBuffer {
    return {
        visible: true,
        alphaMultiplier: 1,
        dataVersion: 1,
        bufferTypes: ["LINES"],
        triangleVertices: [new Float32Array([-7, -3, 0, 7, 3, 0])],
        triangleColours: [new Float32Array([0.3, 0.5, 0.3, 1, 0.3, 0.5, 0.3, 1])],
        triangleIndexs: [new Uint32Array([0, 1])],
        triangleNormals: [new Float32Array(6)],
        symmetryMatrices: [],
        supplementary: { useIndices: [true] },
    } as unknown as DisplayBuffer;
}

/** The pixels a picture has anything drawn at, or (`drawn` false) nothing: a mask over the image. */
function mask(plain: Uint8ClampedArray, drawn = true): Uint8Array {
    const out = new Uint8Array(WIDTH * HEIGHT);
    for (let i = 0; i < out.length; i++) out[i] = isPaper(plain, 4 * i) !== drawn ? 1 : 0;
    return out;
}

/** A mask's pixels that are a few pixels in from its every edge, clear of antialiasing. */
function inside(of: Uint8Array, margin = 3): Uint8Array {
    const out = new Uint8Array(WIDTH * HEIGHT);
    for (let y = margin; y < HEIGHT - margin; y++)
        for (let x = margin; x < WIDTH - margin; x++) {
            let all = 1;
            for (let dy = -margin; dy <= margin && all; dy++)
                for (let dx = -margin; dx <= margin && all; dx++) all = of[(y + dy) * WIDTH + x + dx];
            out[y * WIDTH + x] = all;
        }
    return out;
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
    /**
     * A transparent snapshot: pixels whose alpha the pencil changed, and by how much at most. With
     * the strokes on the screen, and on the model - where opaque meshes take a depth pre-pass, and a
     * sample on a silhouette can go to the back face that shares its depth.
     */
    alphaChanged: Record<"onScreen" | "onModel", { pixels: number; worst: number }>;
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
    /**
     * A half-transparent sheet in front of an opaque one and reaching past it, peeled (depthPeel.ts)
     * and blended in the order drawn. Where the two overlap, the picture of both must be the front
     * sheet's own picture with the back sheet's - strokes and all - showing through by the share the
     * plain pictures say it lets through: `worstError` is how far it is from that, in levels, and
     * `through` how much the back sheet's strokes vary there (so that there is something to show).
     * `own`: where the front sheet is over the background alone, how far the pencil moved it at most.
     */
    transparency: Record<"peeled" | "blended", { overlap: number; worstError: number; through: number; alone: number; own: number }>;
    /** Sphere impostors: their pixels, and how many the pencil lightened towards the paper. */
    spheres: { drawn: number; lightened: number };
    /** A thick line: its pixels, and how many the pencil changed with its strokes on the screen, and on the model. */
    line: { drawn: number; onScreen: number; onModel: number };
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
        const alphaChangedBy = async (onModel: boolean) => {
            const pencilled = await renderer.snapshot(scene, camera({ ...full, onModel }), [], WIDTH, HEIGHT, {
                transparentBackground: true,
            });
            const changed = { pixels: 0, worst: 0 };
            for (let i = 3; i < clear.data.length; i += 4) {
                const d = Math.abs(clear.data[i] - pencilled.data[i]);
                if (d > 0) changed.pixels++;
                changed.worst = Math.max(changed.worst, d);
            }
            return changed;
        };
        const alphaChanged = { onScreen: await alphaChangedBy(false), onModel: await alphaChangedBy(true) };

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

        // Transparency: each surface has its own strokes, blended with its colour.
        const strong = { strength: 1.5, strokeSize: 3, shading: 0, onModel: true };
        const back = sheet(-8, -6, 2, 6, -3, [0.45, 0.55, 0.35, 1]);
        const front = sheet(-2, -4, 8, 4, 2, [0.55, 0.35, 0.45, 0.5], { transparent: true });
        const transparencyReport = async (peeled: boolean) => {
            const view = async (buffers: DisplayBuffer[], pencil: Pencil | null) =>
                (
                    await renderer.snapshot(
                        buffers,
                        { ...quadCamera(pencil), doEdgeDetect: false, doOrderIndependentTransparency: peeled },
                        [],
                        WIDTH,
                        HEIGHT
                    )
                ).data;
            const plain = { back: await view([back], null), front: await view([front], null), both: await view([back, front], null) };
            const drawn = { back: await view([back], strong), front: await view([front], strong), both: await view([back, front], strong) };
            const inBack = inside(mask(plain.back)),
                inFront = inside(mask(plain.front)),
                outOfBack = inside(mask(plain.back, false));
            const report = { overlap: 0, worstError: 0, through: 0, alone: 0, own: 0 };
            // The share of what is behind that the front sheet lets through, a channel, from the plain pictures
            const share = [0, 0, 0];
            for (let i = 0; i < WIDTH * HEIGHT; i++) {
                if (!inBack[i] || !inFront[i]) continue;
                report.overlap++;
                for (let c = 0; c < 3; c++) share[c] += (plain.both[4 * i + c] - plain.front[4 * i + c]) / (plain.back[4 * i + c] - 255);
            }
            for (let c = 0; c < 3; c++) share[c] /= report.overlap;
            let sum = 0,
                squares = 0;
            for (let i = 0; i < WIDTH * HEIGHT; i++) {
                if (inFront[i] && outOfBack[i]) {
                    report.alone++;
                    for (let c = 0; c < 3; c++)
                        report.own = Math.max(report.own, Math.abs(drawn.front[4 * i + c] - plain.front[4 * i + c]));
                }
                if (!inBack[i] || !inFront[i]) continue;
                for (let c = 0; c < 3; c++) {
                    const expected = drawn.front[4 * i + c] + share[c] * (drawn.back[4 * i + c] - 255);
                    report.worstError = Math.max(report.worstError, Math.abs(drawn.both[4 * i + c] - expected));
                }
                sum += drawn.back[4 * i + 1];
                squares += drawn.back[4 * i + 1] ** 2;
            }
            report.through = Math.sqrt(squares / report.overlap - (sum / report.overlap) ** 2);
            return report;
        };
        const transparency = { peeled: await transparencyReport(true), blended: await transparencyReport(false) };

        // Sphere impostors and lines
        const ballsPlain = (await renderer.snapshot([spheres()], quadCamera(null), [], WIDTH, HEIGHT)).data;
        const ballsPencil = (await renderer.snapshot([spheres()], quadCamera(strong), [], WIDTH, HEIGHT)).data;
        const sphereReport = { drawn: 0, lightened: 0 };
        for (let i = 0; i < ballsPlain.length; i += 4) {
            if (isPaper(ballsPlain, i)) continue;
            sphereReport.drawn++;
            if (
                Math.max(ballsPencil[i] - ballsPlain[i], ballsPencil[i + 1] - ballsPlain[i + 1], ballsPencil[i + 2] - ballsPlain[i + 2]) >
                20
            )
                sphereReport.lightened++;
        }
        const lineShot = async (pencil: Pencil | null) =>
            (await renderer.snapshot([line()], { ...quadCamera(pencil), doEdgeDetect: false, mapLineWidth: 8 }, [], WIDTH, HEIGHT)).data;
        const linePlain = await lineShot(null);
        const lineOnScreen = await lineShot({ ...strong, onModel: false });
        const lineOnModel = await lineShot(strong);
        const lineReport = { drawn: 0, onScreen: 0, onModel: 0 };
        for (let i = 0; i < linePlain.length; i += 4) {
            if (isPaper(linePlain, i)) continue;
            lineReport.drawn++;
            const differs = (other: Uint8ClampedArray) => [0, 1, 2].some(c => Math.abs(other[i + c] - linePlain[i + c]) > 2);
            if (differs(lineOnScreen)) lineReport.onScreen++;
            if (differs(lineOnModel)) lineReport.onModel++;
        }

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
            transparency,
            spheres: sphereReport,
            line: lineReport,
        };
    } finally {
        renderer.destroy();
        canvas.remove();
    }
});
