/**
 * Text labels on glycoblocks, drawn as textures on the blocks' flat faces.
 *
 * glycoblocks.cc puts a labelled block in its own copy of the shape's geometry, named
 * "<shape name>|label=<text>" (a texture belongs to a whole instanced geometry, so each shape and
 * label pair is its own group). Here each such geometry gets texture coordinates and a material
 * whose base colour texture is the label: black text on white. The texture is multiplied into the
 * block's colour (the triangle shaders use its RGB only, not its alpha), so the white shows the
 * block as it was and the text comes out black, whatever the block's colour.
 *
 * The up convention is the blocks' own frame: local z is the ring normal and local +x runs from
 * C1 towards C4, so local +y = z × x is the same "top" that decides which half of a divided
 * hexuronate is coloured. Text is upright along +y and unmirrored on both flat faces, each seen from
 * its own side: it reads along +x on the +z face and along −x on the −z face. The faces lie in the
 * local square [−1, 1]², which the texture covers whole; the sides take a white texel.
 *
 * Used now only for privateer's "no symbol" hexagon and its letter (the dev menu's privateer
 * symbol table), but nothing here depends on that.
 */
import { type TextureSource, getTextureSource, pinTexture, registerTexture } from "../WebGLgComponents/textureRegistry";

const LABEL_MARK = "|label=";
// The texture covers the whole face, of which a letter takes about a third of the height, so a
// letter gets ~0.3 × TEXTURE_SIZE texels. 64 was visibly soft at close range and in high-resolution
// screenshots; 512 keeps it sharp there (mipmaps take care of it from far away). 1 MB per distinct
// label, and only a handful of labels are ever in use.
const TEXTURE_SIZE = 512;

/** The texture id for a label's image. One per distinct text, shared by every block showing it. */
export const glycoBlockLabelTextureId = (label: string) => `glycoblock-label:${label}`;

/** The label a geometry name carries, or null. */
export const glycoBlockLabelOf = (geometryName: string | null | undefined): string | null => {
    if (!geometryName) return null;
    const at = geometryName.indexOf(LABEL_MARK);
    if (at < 0) return null;
    const label = geometryName.slice(at + LABEL_MARK.length);
    return label.length > 0 ? label : null;
};

/**
 * The label's image: white, with the text black, bold and centred. Row 0 is the top, as the
 * registry expects. Null where there is no 2D canvas to draw with (e.g. under Jest), in which case
 * the block is simply drawn untextured.
 */
export const glycoBlockLabelImage = (label: string): TextureSource | null => {
    let ctx: OffscreenCanvasRenderingContext2D | CanvasRenderingContext2D | null = null;
    try {
        if (typeof OffscreenCanvas !== "undefined") {
            ctx = new OffscreenCanvas(TEXTURE_SIZE, TEXTURE_SIZE).getContext("2d");
        } else if (typeof document !== "undefined") {
            const canvas = document.createElement("canvas");
            canvas.width = TEXTURE_SIZE;
            canvas.height = TEXTURE_SIZE;
            ctx = canvas.getContext("2d");
        }
    } catch {
        ctx = null;
    }
    if (!ctx) return null;
    ctx.fillStyle = "#ffffff";
    ctx.fillRect(0, 0, TEXTURE_SIZE, TEXTURE_SIZE);
    ctx.fillStyle = "#000000";
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    // Sized for the flattest face that carries one, the flat hexagon (|y| < 0.61 of the half-width),
    // and narrowed for longer labels so that they still fit across.
    const fontPixels = Math.round(TEXTURE_SIZE * Math.min(0.46, 0.9 / Math.max(1, label.length)));
    ctx.font = `bold ${fontPixels}px sans-serif`;
    ctx.fillText(label, TEXTURE_SIZE / 2, TEXTURE_SIZE / 2, TEXTURE_SIZE * 0.9);
    const pixels = ctx.getImageData(0, 0, TEXTURE_SIZE, TEXTURE_SIZE);
    return { width: TEXTURE_SIZE, height: TEXTURE_SIZE, rgba: new Uint8Array(pixels.data) };
};

/** The texture id for a label, registering (and pinning) its image if need be. Null if none could be made. */
const labelTexture = (label: string): string | null => {
    const id = glycoBlockLabelTextureId(label);
    if (!getTextureSource(id)) {
        const image = glycoBlockLabelImage(label);
        if (!image) return null;
        registerTexture(image, id);
        // The 3D objects' texture sweep does not know about glycoblocks, so would free it.
        pinTexture(id);
    }
    return id;
};

/**
 * Texture coordinates for a block geometry, from its local vertex positions and normals: the
 * +z face maps [−1, 1]² straight onto the image, the −z face mirrored in x (so its text reads the
 * right way round from below), and everything else to a white texel near a corner.
 */
export const glycoBlockLabelTexCoords = (vertices: number[], normals: number[]): number[] => {
    const uv: number[] = [];
    for (let i = 0; i < vertices.length / 3; i++) {
        const x = vertices[3 * i], y = vertices[3 * i + 1];
        const nz = normals[3 * i + 2];
        const v = (1 - y) / 2;
        if (nz > 0.5) uv.push((1 + x) / 2, v);
        else if (nz < -0.5) uv.push((1 - x) / 2, v);
        else uv.push(0.02, 0.02);
    }
    return uv;
};

/**
 * Give every labelled geometry in a glycoblocks mesh its texture coordinates and label material
 * (tex_tri and materials, index-aligned with the sub-buffers of the first data set, empty and
 * undefined for the rest). Leaves the mesh alone if nothing in it is labelled.
 */
export const addGlycoBlockLabelTextures = (mesh: {
    vert_tri: number[][][];
    norm_tri: number[][][];
    geom_names?: (string[] | null)[];
    tex_tri?: number[][][];
    materials?: any[][];
}) => {
    const names = mesh.geom_names?.[0];
    if (!names || !mesh.vert_tri?.[0] || !mesh.norm_tri?.[0]) return;
    const texCoords: number[][] = [];
    const materials: ({ baseColourTexture: string } | undefined)[] = [];
    let any = false;
    names.forEach((name, i) => {
        const label = glycoBlockLabelOf(name);
        const id = label ? labelTexture(label) : null;
        if (id) {
            texCoords.push(glycoBlockLabelTexCoords(mesh.vert_tri[0][i], mesh.norm_tri[0][i]));
            materials.push({ baseColourTexture: id });
            any = true;
        } else {
            texCoords.push([]);
            materials.push(undefined);
        }
    });
    if (!any) return;
    mesh.tex_tri = [texCoords];
    mesh.materials = [materials];
};
