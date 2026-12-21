/**
 * Moorhen's own ribbons written out as files, so an export looks like what is on screen: binary
 * glTF (positions, normals, vertex colours, indices), Wavefront OBJ, and the 3MF model XML that
 * utils.make3MFZipFile packs - the last two as Coot's exporters (wasm_src) write them.
 */
import { RibbonMesh } from "./ribbonGeometry";

/** Made when first used: jsdom, under which some tests import this module, has no TextEncoder. */
const encode = (text: string): Uint8Array => new TextEncoder().encode(text);

/** Binary glTF 2.0 of the mesh: one mesh, one primitive, triangles wound outward-facing. */
export const ribbonMeshToGlb = (mesh: RibbonMesh): ArrayBuffer => {
    const vertexCount = mesh.positions.length / 3;
    const min = [Infinity, Infinity, Infinity],
        max = [-Infinity, -Infinity, -Infinity];
    for (let v = 0; v < vertexCount; v++) {
        for (let d = 0; d < 3; d++) {
            const x = mesh.positions[3 * v + d];
            if (x < min[d]) min[d] = x;
            if (x > max[d]) max[d] = x;
        }
    }
    const views = [mesh.positions, mesh.normals, mesh.colours, mesh.indices];
    const offsets: number[] = [];
    let binLength = 0;
    for (const view of views) {
        offsets.push(binLength);
        binLength += view.byteLength; // every view is a multiple of 4 bytes
    }
    const json = {
        asset: { version: "2.0", generator: "Moorhen ribbons" },
        scene: 0,
        scenes: [{ nodes: [0] }],
        nodes: [{ mesh: 0 }],
        meshes: [{ primitives: [{ attributes: { POSITION: 0, NORMAL: 1, COLOR_0: 2 }, indices: 3, mode: 4 }] }],
        buffers: [{ byteLength: binLength }],
        bufferViews: views.map((view, i) => ({
            buffer: 0,
            byteOffset: offsets[i],
            byteLength: view.byteLength,
            target: i === 3 ? 34963 : 34962,
        })),
        accessors: [
            {
                bufferView: 0,
                componentType: 5126,
                count: vertexCount,
                type: "VEC3",
                min: vertexCount ? min : [0, 0, 0],
                max: vertexCount ? max : [0, 0, 0],
            },
            { bufferView: 1, componentType: 5126, count: vertexCount, type: "VEC3" },
            { bufferView: 2, componentType: 5126, count: vertexCount, type: "VEC4" },
            { bufferView: 3, componentType: 5125, count: mesh.indices.length, type: "SCALAR" },
        ],
    };
    let jsonBytes = encode(JSON.stringify(json));
    const jsonPadded = Math.ceil(jsonBytes.length / 4) * 4;
    if (jsonPadded !== jsonBytes.length) {
        const padded = new Uint8Array(jsonPadded).fill(0x20);
        padded.set(jsonBytes);
        jsonBytes = padded;
    }
    const total = 12 + 8 + jsonBytes.length + 8 + binLength;
    const out = new ArrayBuffer(total);
    const dv = new DataView(out);
    const bytes = new Uint8Array(out);
    dv.setUint32(0, 0x46546c67, true); // "glTF"
    dv.setUint32(4, 2, true);
    dv.setUint32(8, total, true);
    dv.setUint32(12, jsonBytes.length, true);
    dv.setUint32(16, 0x4e4f534a, true); // "JSON"
    bytes.set(jsonBytes, 20);
    let at = 20 + jsonBytes.length;
    dv.setUint32(at, binLength, true);
    dv.setUint32(at + 4, 0x004e4942, true); // "BIN"
    at += 8;
    for (const view of views) {
        bytes.set(new Uint8Array(view.buffer, view.byteOffset, view.byteLength), at);
        at += view.byteLength;
    }
    return out;
};

/** Wavefront OBJ, as Coot writes one: positions, normals, faces. */
export const ribbonMeshToObj = (mesh: RibbonMesh): ArrayBuffer => {
    const lines: string[] = [];
    const p = mesh.positions,
        n = mesh.normals;
    for (let v = 0; v < p.length / 3; v++) lines.push(`v ${p[3 * v]} ${p[3 * v + 1]} ${p[3 * v + 2]} 1.0`);
    for (let v = 0; v < n.length / 3; v++) lines.push(`vn ${n[3 * v]} ${n[3 * v + 1]} ${n[3 * v + 2]}`);
    const ix = mesh.indices;
    for (let t = 0; t < ix.length; t += 3) {
        const a = ix[t] + 1,
            b = ix[t + 1] + 1,
            c = ix[t + 2] + 1;
        lines.push(`f ${a}//${a} ${b}//${b} ${c}//${c}`);
    }
    return encode(lines.join("\n") + "\n").buffer as ArrayBuffer;
};

const hex2 = (x: number) =>
    Math.min(255, Math.max(0, Math.floor(x * 255)))
        .toString(16)
        .padStart(2, "0");

/** The 3MF model XML ("3D/3dmodel.model"), as Coot writes one: a colour per triangle. */
export const ribbonMeshTo3mfXml = (mesh: RibbonMesh): ArrayBuffer => {
    const out: string[] = [
        `<?xml version="1.0" encoding="UTF-8"?>`,
        `<model unit="millimeter" xml:lang="en-US" xmlns:m="http://schemas.microsoft.com/3dmanufacturing/material/2015/02" xmlns="http://schemas.microsoft.com/3dmanufacturing/core/2015/02">`,
        `  <metadata name="Title">Moorhen Model</metadata>`,
        `  <metadata name="Designer">The Moorhen Team</metadata>`,
        `  <resources>`,
        `<m:colorgroup id="2">`,
    ];
    const c = mesh.colours,
        ix = mesh.indices,
        p = mesh.positions;
    for (let t = 0; t < ix.length; t += 3) {
        const [a, b, d] = [ix[t], ix[t + 1], ix[t + 2]];
        const avg = (k: number) => (c[4 * a + k] + c[4 * b + k] + c[4 * d + k]) / 3;
        out.push(`<m:color color="#${hex2(avg(0))}${hex2(avg(1))}${hex2(avg(2))}"/>`);
    }
    out.push(`</m:colorgroup>`, `<object id="1" name="Moorhen model (colour)" type="model">`, `<mesh>`, `<vertices>`);
    for (let v = 0; v < p.length / 3; v++) out.push(`<vertex x="${p[3 * v]}" y="${p[3 * v + 1]}" z="${p[3 * v + 2]}" />`);
    out.push(`</vertices>`, `<triangles>`);
    for (let t = 0; t < ix.length; t += 3) {
        out.push(`<triangle v1="${ix[t]}" v2="${ix[t + 1]}" v3="${ix[t + 2]}" pid="2" p1="${t / 3}" />`);
    }
    out.push(`</triangles>`, `</mesh>`, `</object>`, `</resources>`, `  <build>`, `    <item objectid="1" />`, `  </build>`, `</model>`);
    return encode(out.join("\n")).buffer as ArrayBuffer;
};

/** The file for an export type ("gltf", "obj" or "3mf"), or null for any other. */
export const exportRibbonMesh = (mesh: RibbonMesh, fileType: string): ArrayBuffer | null => {
    if (fileType === "gltf") return ribbonMeshToGlb(mesh);
    if (fileType === "obj") return ribbonMeshToObj(mesh);
    if (fileType === "3mf") return ribbonMeshTo3mfXml(mesh);
    return null;
};
