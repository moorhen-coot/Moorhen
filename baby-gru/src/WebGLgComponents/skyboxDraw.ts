/**
 * The skybox in the WebGL renderer (skybox.ts): a triangle over the viewport, drawn just after the
 * clear, before the scene, with no depth test and no depth written. WebGL's shaders fog into the
 * background colour, so far-off atoms fade towards that, not into the sky; the WebGPU renderer
 * draws the sky under the scene instead, and fades into it. WebGL2 only.
 *
 * Everything it changes it puts back (program, vertex array, texture unit, depth, blend and cull
 * state), since GLrender relies on state left from earlier in the frame.
 */
import type { Skybox } from './skybox';
import { DEFAULT_SKYBOX_FIELD_OF_VIEW, skyboxUniforms } from './skybox';
import { SKYBOX_GLSL_FRAGMENT, SKYBOX_GLSL_VERTEX } from './skyboxShaders';

/** A unit nothing else in drawCore binds to. */
const SKYBOX_TEXTURE_UNIT = 14;

interface SkyboxGL {
    gl: WebGL2RenderingContext;
    program: WebGLProgram;
    vao: WebGLVertexArrayObject;
    buffer: WebGLBuffer;
    rotation: WebGLUniformLocation | null;
    lens: WebGLUniformLocation | null;
    viewport: WebGLUniformLocation | null;
    vertical: WebGLUniformLocation | null;
    image: WebGLUniformLocation | null;
    texture: WebGLTexture | null;
    revision: number;
    failed: boolean;
}

const resources = new WeakMap<WebGL2RenderingContext, SkyboxGL>();

function compile(gl: WebGL2RenderingContext, type: number, source: string): WebGLShader {
    const shader = gl.createShader(type);
    gl.shaderSource(shader, source);
    gl.compileShader(shader);
    if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) {
        const log = gl.getShaderInfoLog(shader);
        gl.deleteShader(shader);
        throw new Error(`skybox shader: ${log}`);
    }
    return shader;
}

function resourcesFor(gl: WebGL2RenderingContext): SkyboxGL | null {
    let r = resources.get(gl);
    if (r) return r.failed ? null : r;
    try {
        const program = gl.createProgram();
        gl.attachShader(program, compile(gl, gl.VERTEX_SHADER, SKYBOX_GLSL_VERTEX));
        gl.attachShader(program, compile(gl, gl.FRAGMENT_SHADER, SKYBOX_GLSL_FRAGMENT));
        gl.linkProgram(program);
        if (!gl.getProgramParameter(program, gl.LINK_STATUS)) throw new Error(`skybox program: ${gl.getProgramInfoLog(program)}`);
        const vao = gl.createVertexArray();
        const buffer = gl.createBuffer();
        const previousVao = gl.getParameter(gl.VERTEX_ARRAY_BINDING);
        const previousBuffer = gl.getParameter(gl.ARRAY_BUFFER_BINDING);
        gl.bindVertexArray(vao);
        gl.bindBuffer(gl.ARRAY_BUFFER, buffer);
        gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW);
        const position = gl.getAttribLocation(program, "aPosition");
        gl.enableVertexAttribArray(position);
        gl.vertexAttribPointer(position, 2, gl.FLOAT, false, 0, 0);
        gl.bindVertexArray(previousVao);
        gl.bindBuffer(gl.ARRAY_BUFFER, previousBuffer);
        r = {
            gl, program, vao, buffer,
            rotation: gl.getUniformLocation(program, "uRotation"),
            lens: gl.getUniformLocation(program, "uLens"),
            viewport: gl.getUniformLocation(program, "uViewport"),
            vertical: gl.getUniformLocation(program, "uVertical"),
            image: gl.getUniformLocation(program, "uImage"),
            texture: null,
            revision: 0,
            failed: false,
        };
    } catch (err) {
        console.warn("The skybox cannot be drawn with WebGL", err);
        r = { failed: true } as SkyboxGL;
    }
    resources.set(gl, r);
    return r.failed ? null : r;
}

function textureFor(r: SkyboxGL, skybox: Skybox): WebGLTexture | null {
    const gl = r.gl;
    if (r.texture && r.revision === skybox.revision) return r.texture;
    if (r.texture) gl.deleteTexture(r.texture);
    const texture = gl.createTexture();
    gl.bindTexture(gl.TEXTURE_2D, texture);
    const flip = gl.getParameter(gl.UNPACK_FLIP_Y_WEBGL);
    const premultiply = gl.getParameter(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL);
    gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false);
    gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, false);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, skybox.image);
    gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, flip);
    gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, premultiply);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    r.texture = texture;
    r.revision = skybox.revision;
    return texture;
}

/** Draw `skybox` over the current viewport, as seen with view rotation `myQuat`. */
export function drawSkyboxGL(gl: WebGL2RenderingContext, skybox: Skybox, myQuat: ArrayLike<number>, fieldOfView?: number): void {
    const r = resourcesFor(gl);
    if (!r) return;

    const program = gl.getParameter(gl.CURRENT_PROGRAM);
    const vao = gl.getParameter(gl.VERTEX_ARRAY_BINDING);
    const activeTexture = gl.getParameter(gl.ACTIVE_TEXTURE);
    const depthTest = gl.isEnabled(gl.DEPTH_TEST);
    const depthMask = gl.getParameter(gl.DEPTH_WRITEMASK);
    const blend = gl.isEnabled(gl.BLEND);
    const cull = gl.isEnabled(gl.CULL_FACE);
    const viewport = gl.getParameter(gl.VIEWPORT) as Int32Array;

    gl.activeTexture(gl.TEXTURE0 + SKYBOX_TEXTURE_UNIT);
    const previousTexture = gl.getParameter(gl.TEXTURE_BINDING_2D);
    const texture = textureFor(r, skybox);
    if (texture) {
        gl.bindTexture(gl.TEXTURE_2D, texture);
        gl.useProgram(r.program);
        const uniforms = skyboxUniforms(myQuat, fieldOfView ?? DEFAULT_SKYBOX_FIELD_OF_VIEW, skybox.layout,
            viewport[2], viewport[3], null);
        gl.uniformMatrix4fv(r.rotation, false, uniforms.subarray(0, 16));
        gl.uniform4fv(r.lens, uniforms.subarray(16, 20));
        gl.uniform4f(r.viewport, viewport[0], viewport[1], viewport[2], viewport[3]);
        gl.uniform1f(r.vertical, uniforms[22]);
        gl.uniform1i(r.image, SKYBOX_TEXTURE_UNIT);
        gl.disable(gl.DEPTH_TEST);
        gl.depthMask(false);
        gl.disable(gl.BLEND);
        gl.disable(gl.CULL_FACE);
        gl.bindVertexArray(r.vao);
        gl.drawArrays(gl.TRIANGLES, 0, 3);
    }

    gl.bindVertexArray(vao);
    gl.bindTexture(gl.TEXTURE_2D, previousTexture);
    gl.activeTexture(activeTexture);
    gl.useProgram(program);
    if (depthTest) gl.enable(gl.DEPTH_TEST);
    gl.depthMask(depthMask);
    if (blend) gl.enable(gl.BLEND);
    if (cull) gl.enable(gl.CULL_FACE);
}
