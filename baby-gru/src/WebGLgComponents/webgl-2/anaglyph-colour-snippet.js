// Anaglyph stereo (drawCore, anaglyph.ts), for the fragment shaders that draw the scene: while an
// eye is drawn (anaglyphGrey 1) its colour is made grey - its brightest channel, at most 1 -
// before the fog, as the WebGPU renderer greys an eye. Each fragment shader ends
// fogMix(anaglyphColour(colour), fogColour, fogFactor).
//
// The fog, here too as the scene's fragment shaders share it. Normally the colour is mixed
// towards the fog colour with distance (fogMix). With a see-through background (fogFade 1: 2D
// objects drawn behind the scene, or a screenshot with a transparent background) it is faded into
// nothing instead - the colour kept, the alpha taken down by the same amount (fadeWithFog, last in
// main, after everything else has had its say about the alpha) - so that over the fog colour it is
// the same picture, and over anything else the distance fades into that. As WebGPU fogs
// (previewShaders.ts fogged). The blending (SRC_ALPHA, ONE_MINUS_SRC_ALPHA; for alpha ONE,
// ONE_MINUS_SRC_ALPHA) leaves the result premultiplied, as the canvas wants it. The colour is
// clamped first: lit colour can pass 1, which premultiplied would be brighter than its alpha allows.
// Solid geometry is drawn with blending off then (drawCore.ts setTriangleFragmentUniforms), so
// that what is behind it cannot show through its fade; it writes its colour premultiplied itself
// (fogPremultiplied 1), as WebGPU's opaque pipelines do.
// A snippet, not a whole shader, so it has no #version line (shaderSources.test.ts lets it off).
var anaglyph_colour_snippet = `
    uniform float anaglyphGrey;
    uniform float fogFade;
    uniform float fogPremultiplied;
    vec4 anaglyphColour(vec4 c) {
        if(anaglyphGrey > 0.5) return vec4(vec3(min(max(c.r, max(c.g, c.b)), 1.0)), c.a);
        return c;
    }
    vec4 fogMix(vec4 c, vec4 fogC, float f) {
        if(fogFade > 0.5) return c;
        return mix(c, fogC, f);
    }
    vec4 fadeWithFog(vec4 c, float f) {
        if(fogFade > 0.5) {
            float a = c.a * (1.0 - f);
            vec3 rgb = clamp(c.rgb, 0.0, 1.0);
            if(fogPremultiplied > 0.5) rgb *= a;
            return vec4(rgb, a);
        }
        return c;
    }
`;

export {anaglyph_colour_snippet};
