/**
 * The shadow lookup's receiver plane from a surface's normal, for the triangle shaders of both
 * renderers (triangle-fragment-shader.js, previewShaders.ts).
 *
 * WHY FROM THE NORMAL
 *
 * The plane the lookup's bias follows used to come from the screen derivatives of the shadow
 * coordinate: each triangle's own plane. On a curved tube each facet faces the light at its own
 * angle, and the bias grows with the slope (up to three times the flat bias), so inside a cast
 * shadow a facet near edge-on to the light was pushed in front of its caster: a straight-edged lit
 * cut through the middle of the shadow, along the triangle's edges. The smooth normal gives
 * neighbouring facets nearly the same plane.
 *
 * And with the plane that close to the surface, the bias can be in angstrom (SMOOTH_SHADOW_BIAS)
 * rather than the scene's share of the light's depth range, an angstrom or more on a big structure,
 * which started each shadow that far from its caster. The scene's bias stays the most.
 *
 * WHY A MATRIX PER FRAME
 *
 * A plane's normal goes into the map by the inverse transpose of the map's 3 x 3. That is the same
 * for the whole frame, so it is worked out here once and the shaders do one matrix product: per
 * vertex in WebGL, per fragment in WebGPU. And only the ratios of the mapped normal matter (the
 * slope is -n.xy / n.z), so the cofactor matrix does: the inverse transpose without dividing by the
 * determinant, which therefore cannot fail.
 */

/** The bias, in angstrom, of a surface followed along its smooth tangent plane: what its triangles stray from the smooth surface by, with room. */
export const SMOOTH_SHADOW_BIAS = 0.1;

/**
 * The matrix taking a model-space normal to the receiver plane's normal in the shadow map, from the
 * map's (column-major) 4 x 4: the cofactors of its 3 x 3, as a column-major 3 x 3.
 */
export function shadowPlaneMatrix(textureMatrix: ArrayLike<number>, out = new Float32Array(9)): Float32Array {
    const m = textureMatrix;
    // Columns of the 3 x 3.
    const a0 = m[0], a1 = m[1], a2 = m[2];
    const b0 = m[4], b1 = m[5], b2 = m[6];
    const c0 = m[8], c1 = m[9], c2 = m[10];
    // Inverse transpose times det(M): columns b x c, c x a, a x b.
    out[0] = b1 * c2 - b2 * c1; out[1] = b2 * c0 - b0 * c2; out[2] = b0 * c1 - b1 * c0;
    out[3] = c1 * a2 - c2 * a1; out[4] = c2 * a0 - c0 * a2; out[5] = c0 * a1 - c1 * a0;
    out[6] = a1 * b2 - a2 * b1; out[7] = a2 * b0 - a0 * b2; out[8] = a0 * b1 - a1 * b0;
    return out;
}

/**
 * The bias, in map depth, of a surface whose plane follows its normal: SMOOTH_SHADOW_BIAS in the
 * map's depth per angstrom (the depth row of an orthographic light's matrix), and never more than
 * the scene's `sceneBias`.
 */
export function smoothShadowBias(textureMatrix: ArrayLike<number>, sceneBias: number): number {
    const depthPerUnit = Math.hypot(textureMatrix[2], textureMatrix[6], textureMatrix[10]);
    return Math.min(sceneBias, SMOOTH_SHADOW_BIAS * depthPerUnit);
}
