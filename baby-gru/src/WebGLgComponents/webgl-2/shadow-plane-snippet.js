/*
 * The plane a fragment's shadow lookup follows, worked out per vertex for
 * triangle-fragment-shader.js (vShadowPlane): the surface normal taken into shadow-map space by
 * shadowPlaneMatrix, which drawCore sets each frame from the map's matrix (shadowPlane.ts says what
 * it is, and why the plane comes from the normal at all). Linear in the normal, so interpolating it
 * is interpolating the normal; the fragment reads the plane's depth slope from it.
 *
 * A zero normal - geometry with none - gives a zero plane, and the fragment shader takes the
 * triangle's plane and the scene's bias as before.
 */
const shadow_plane_snippet = `
    uniform highp mat3 shadowPlaneMatrix;

    highp vec3 shadowPlane(highp vec3 n) {
      return dot(n, n) > 0.0 ? shadowPlaneMatrix * normalize(n) : vec3(0.0);
    }
`;

export {shadow_plane_snippet};
