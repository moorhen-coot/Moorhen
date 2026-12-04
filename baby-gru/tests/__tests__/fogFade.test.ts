/*
 * With a see-through background (2D objects behind the scene, or a transparent screenshot),
 * WebGL's fog fades the alpha rather than mixing towards the fog colour, as WebGPU's does.
 */
import { describe, expect, it } from "@jest/globals";
import { lines_fragment_shader_source } from "../../src/WebGLgComponents/webgl-2/lines-fragment-shader.js";
import { perfect_sphere_fragment_shader_source } from "../../src/WebGLgComponents/webgl-2/perfect-sphere-fragment-shader.js";
import { pointspheres_fragment_shader_source } from "../../src/WebGLgComponents/webgl-2/pointspheres-fragment-shader.js";
import { triangle_fragment_shader_source, triangle_fragment_shader_source_fast } from "../../src/WebGLgComponents/webgl-2/triangle-fragment-shader.js";
import { triangle_texture_fragment_shader_source } from "../../src/WebGLgComponents/webgl-2/triangle-texture-fragment-shader.js";
import { twod_fragment_shader_source } from "../../src/WebGLgComponents/webgl-2/twodshapes-fragment-shader.js";
import { straightenAlpha } from "../../src/utils/straightenAlpha";

const shaders: [string, string][] = [
    ["lines", lines_fragment_shader_source],
    ["perfect sphere", perfect_sphere_fragment_shader_source],
    ["point spheres", pointspheres_fragment_shader_source],
    ["triangles", triangle_fragment_shader_source],
    ["triangles (fast)", triangle_fragment_shader_source_fast],
    ["textured triangles", triangle_texture_fragment_shader_source],
    ["2D shapes", twod_fragment_shader_source],
];

/** The body of main, without comments. */
const mainBody = (source: string) => {
    const code = source.replace(/\/\/.*$/gm, "");
    return code.slice(code.indexOf("void main"));
};

describe("WebGL fog with a see-through background", () => {
    it.each(shaders)("%s: fogs through fogMix, and fades the alpha last", (_name, source) => {
        const body = mainBody(source);
        expect(source).toContain("uniform float fogFade;");
        expect(body).not.toMatch(/mix\([^;]*fogColour/);
        expect(body).toMatch(/fogMix\(/);
        // The last statement of main, so nothing after it puts the alpha back.
        const statements = body.split(";").map(s => s.trim()).filter(s => s && s !== "}" && !s.startsWith("}"));
        const last = statements[statements.length - 1].replace(/\s+/g, " ");
        expect(last).toMatch(/fragColor = fadeWithFog\(fragColor, fogFactor\)/);
    });
});

describe("straightening a premultiplied readback", () => {
    it("divides colour by alpha, leaves opaque and empty pixels alone", () => {
        const data = new Uint8ClampedArray([
            100, 50, 0, 128, // half covered: twice the colour
            10, 20, 30, 255, // opaque
            0, 0, 0, 0, // nothing
            200, 200, 200, 100, // brighter than its alpha allows: clamped
        ]);
        straightenAlpha(data);
        expect(Array.from(data)).toEqual([199, 100, 0, 128, 10, 20, 30, 255, 0, 0, 0, 0, 255, 255, 255, 100]);
    });
});
