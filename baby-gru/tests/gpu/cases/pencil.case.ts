/**
 * The pencil look (pencilOverlay.ts) over a small flat-lit, outlined scene: paper tooth on the
 * background, strokes on what is drawn, the same on the canvas as in a snapshot, tiles that join,
 * and the same strokes, bigger, in a snapshot bigger than the canvas.
 */
import type { DisplayBuffer } from "../../../src/WebGLgComponents/displayBuffer";
import { WebGPUPreviewRenderer } from "../../../src/WebGPUComponents/previewRenderer";
import type { PreviewCameraSource } from "../../../src/WebGPUComponents/previewScene";
import { defineCase } from "../helpers/browserCase";

const WIDTH = 360,
    HEIGHT = 240;

/** White paper, flat light and outlines: the Goodsell look. `pencil`: the scene's pencil settings, or none. */
function camera(pencil: { strength: number; strokeSize: number } | null, canvasWidth?: number): PreviewCameraSource {
    const sceneSettings = pencil
        ? { doPencil: true, pencilStrength: pencil.strength, pencilStrokeSize: pencil.strokeSize }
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

/** Balls of a few colours in a clump in the middle of the view. */
function balls(): DisplayBuffer {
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
    for (let k = 0; k < 24; k++) {
        const c = [12 + (random() - 0.5) * 12, 12 + (random() - 0.5) * 8, 12 + (random() - 0.5) * 6];
        const r = 1.6 + random() * 1.6;
        const base = positions.length / 3;
        for (let i = 0; i <= nLat; i++)
            for (let j = 0; j <= nLon; j++) {
                const t = (Math.PI * i) / nLat,
                    p = (2 * Math.PI * j) / nLon;
                const n = [Math.sin(t) * Math.cos(p), Math.sin(t) * Math.sin(p), Math.cos(t)];
                positions.push(c[0] + r * n[0], c[1] + r * n[1], c[2] + r * n[2]);
                normals.push(n[0], n[1], n[2]);
                colours.push(...palette[k % palette.length], 1);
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
    /** Background pixels of the plain picture, and what the pencil makes of them: their darkest and how many it darkened. */
    paper: { pixels: number; darkened: number; darkest: number };
    /** Drawn pixels of the plain picture, and how many the pencil lightened towards the paper by more than the tooth could. */
    drawn: { pixels: number; lightened: number };
    canvasVsSnapshot: { differ: number; worst: number };
    tiledVsWhole: { differ: number; worst: number; tiles: number };
    /**
     * A snapshot twice the canvas, each 2 x 2 pixels averaged, against one the canvas's size, on the
     * background: the mean difference in levels, and for scale how much the paper's tooth varies.
     */
    twice: { pixels: number; meanDifference: number; toothSpread: number };
    /** A transparent snapshot: pixels whose alpha the pencil changed. */
    alphaChanged: number;
}

export default defineCase(async (_device: GPUDevice): Promise<PencilReport> => {
    const canvas = document.createElement("canvas");
    canvas.width = WIDTH;
    canvas.height = HEIGHT;
    document.body.appendChild(canvas);
    const errors: string[] = [];
    const renderer = await WebGPUPreviewRenderer.create(canvas, message => errors.push(message));
    const scene = [balls()];
    const full = { strength: 1, strokeSize: 1 };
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

        const paper = { pixels: 0, darkened: 0, darkest: 255 };
        const drawn = { pixels: 0, lightened: 0 };
        for (let i = 0; i < off.data.length; i += 4) {
            const [r, g, b] = [whole.data[i], whole.data[i + 1], whole.data[i + 2]];
            if (isPaper(off.data, i)) {
                paper.pixels++;
                if (r < 255) paper.darkened++;
                paper.darkest = Math.min(paper.darkest, r, g, b);
            } else {
                drawn.pixels++;
                if (Math.max(r - off.data[i], g - off.data[i + 1], b - off.data[i + 2]) > 20) drawn.lightened++;
            }
        }

        // Strong, big strokes, so that the tooth is well above rounding and a 2 x 2 average is close
        // to the pixel it stands for.
        const coarse = { strength: 2, strokeSize: 3 };
        const once = await renderer.snapshot(scene, camera(coarse, WIDTH), [], WIDTH, HEIGHT);
        const twice = await renderer.snapshot(scene, camera(coarse, WIDTH), [], WIDTH * 2, HEIGHT * 2, { maxTile: 256 });
        const plainTwice = await renderer.snapshot(scene, camera(null, WIDTH), [], WIDTH * 2, HEIGHT * 2);
        let count = 0,
            difference = 0,
            sum = 0,
            squares = 0;
        for (let y = 0; y < HEIGHT; y++)
            for (let x = 0; x < WIDTH; x++) {
                const i = 4 * (y * WIDTH + x);
                const block = [0, 1].flatMap(dy => [0, 1].map(dx => 4 * ((2 * y + dy) * 2 * WIDTH + 2 * x + dx)));
                if (!isPaper(off.data, i) || !block.every(j => isPaper(plainTwice.data, j))) continue;
                const mean = block.reduce((total, j) => total + twice.data[j], 0) / 4;
                count++;
                difference += Math.abs(mean - once.data[i]);
                sum += once.data[i];
                squares += once.data[i] ** 2;
            }

        const clear = await renderer.snapshot(scene, camera(null), [], WIDTH, HEIGHT, { transparentBackground: true });
        const clearPencil = await renderer.snapshot(scene, camera(full), [], WIDTH, HEIGHT, { transparentBackground: true });
        let alphaChanged = 0;
        for (let i = 3; i < clear.data.length; i += 4) if (clear.data[i] !== clearPencil.data[i]) alphaChanged++;

        if (errors.length) throw new Error(errors.join("\n"));
        return {
            pixels: WIDTH * HEIGHT,
            offVsNone: compare(off.data, none.data, 0),
            paper,
            drawn,
            canvasVsSnapshot: compare(shown, whole.data),
            tiledVsWhole: { ...compare(tiled.data, whole.data), tiles: tiled.tiles },
            twice: { pixels: count, meanDifference: difference / count, toothSpread: Math.sqrt(squares / count - (sum / count) ** 2) },
            alphaChanged,
        };
    } finally {
        renderer.destroy();
        canvas.remove();
    }
});
