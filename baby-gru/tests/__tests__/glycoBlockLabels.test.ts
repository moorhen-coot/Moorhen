/**
 * Glycoblock text labels (src/utils/glycoBlockLabels.ts): which geometries carry one, where the
 * label lands on the faces (the up convention), that the added arrays line up with the sub-buffers,
 * and that a pinned label texture survives the 3D objects' texture sweep.
 */
import {
    addGlycoBlockLabelTextures,
    glycoBlockLabelOf,
    glycoBlockLabelTexCoords,
    glycoBlockLabelTextureId,
} from "../../src/utils/glycoBlockLabels";
import {
    forgetTexture,
    getTextureSource,
    pinTexture,
    registerTexture,
    sweepTextures,
} from "../../src/WebGLgComponents/textureRegistry";

const tinyImage = () => ({ width: 1, height: 1, rgba: new Uint8Array([255, 255, 255, 255]) });

describe("glycoblock labels", () => {
    test("label from a geometry name", () => {
        expect(glycoBlockLabelOf("flat_hexagon_mesh|label=G")).toBe("G");
        expect(glycoBlockLabelOf("flat_hexagon_mesh|label=2F")).toBe("2F");
        expect(glycoBlockLabelOf("flat_hexagon_mesh|label=")).toBeNull();
        expect(glycoBlockLabelOf("circle_mesh")).toBeNull();
        expect(glycoBlockLabelOf(null)).toBeNull();
    });

    test("faces: +z straight, -z mirrored in x, sides on a white corner texel", () => {
        // Vertices: top face at local (1, 0.5), bottom face at the same point, one side vertex.
        const vertices = [1, 0.5, 1, 1, 0.5, -1, 1, 0.5, 0];
        const normals = [0, 0, 1, 0, 0, -1, 1, 0, 0];
        const uv = glycoBlockLabelTexCoords(vertices, normals);
        // +z: u = (1+x)/2 = 1 (right edge of the image), v = (1-y)/2 = 0.25 (upper half: +y is up).
        expect(uv.slice(0, 2)).toEqual([1, 0.25]);
        // -z: the same point is at the image's left edge, so seen from below the text is not mirrored.
        expect(uv.slice(2, 4)).toEqual([0, 0.25]);
        expect(uv.slice(4, 6)).toEqual([0.02, 0.02]);
    });

    test("tex_tri and materials line up with the sub-buffers; unlabelled ones get none", () => {
        const id = glycoBlockLabelTextureId("G");
        registerTexture(tinyImage(), id);
        const quad = [-1, -1, 1, 1, -1, 1, 1, 1, 1];
        const up = [0, 0, 1, 0, 0, 1, 0, 0, 1];
        const mesh: any = {
            vert_tri: [[quad, quad, quad]],
            norm_tri: [[up, up, up]],
            geom_names: [["circle_mesh", "flat_hexagon_mesh|label=G", "sphere"]],
        };
        addGlycoBlockLabelTextures(mesh);
        expect(mesh.tex_tri[0].length).toBe(3);
        expect(mesh.tex_tri[0][0]).toEqual([]);
        expect(mesh.tex_tri[0][1]).toEqual([0, 1, 1, 1, 1, 0]);
        expect(mesh.tex_tri[0][2]).toEqual([]);
        expect(mesh.materials[0]).toEqual([undefined, { baseColourTexture: id }, undefined]);
        forgetTexture(id);
    });

    test("nothing labelled: the mesh is left alone", () => {
        const mesh: any = { vert_tri: [[[0, 0, 0]]], norm_tri: [[[0, 0, 1]]], geom_names: [["circle_mesh"]] };
        addGlycoBlockLabelTextures(mesh);
        expect(mesh.tex_tri).toBeUndefined();
        expect(mesh.materials).toBeUndefined();
    });

    test("a pinned texture survives the sweep; an unpinned one does not", () => {
        const kept = registerTexture(tinyImage(), "glycoblock-label:test-kept");
        const lost = registerTexture(tinyImage(), "glycoblock-label:test-lost");
        pinTexture(kept);
        sweepTextures(new Set()); // the grace sweep
        sweepTextures(new Set());
        expect(getTextureSource(kept)).toBeDefined();
        expect(getTextureSource(lost)).toBeUndefined();
        forgetTexture(kept);
    });
});
