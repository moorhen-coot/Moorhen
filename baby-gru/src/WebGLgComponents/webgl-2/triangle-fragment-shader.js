import {anaglyph_colour_snippet} from './anaglyph-colour-snippet.js';

/*
 * Two variants of one shader, differing only in whether they can discard.
 *
 * A fragment shader that can discard forces the hardware to run it before resolving depth,
 * because the shader might yet decide the fragment does not exist. Early depth rejection is
 * therefore switched off for the whole program - not just where the discard sits, but
 * everywhere, since the compiler only sees that discard is reachable. On a ribbon model you
 * look through ten or more layers, so this is the difference between shading the visible
 * surface and shading all of it. It is worth about 8% on an immediate-mode renderer and 40%
 * on Apple's tile-based hardware, where hidden-surface removal is the entire architecture.
 *
 * The discards here were doing two jobs, and neither needs doing in the common case:
 *
 *   The clip planes are the front and back of the view slab, always view-aligned - (0,0,-1,d0)
 *   and (0,0,1,d1). The orthographic projection already passes exactly those as its near and
 *   far (see the mat4.ortho call in drawCore), so the hardware clips the slab before the
 *   fragment shader is reached and this test can only ever agree with it. Under perspective
 *   the projection uses fixed near/far instead, so there the test is still doing real work.
 *
 *   The depth peel test is genuine, but only runs during peeling, which only happens when
 *   something transparent is in the scene.
 *
 * So the fast variant drops both and is used whenever the projection is orthographic and
 * nothing is being peeled, which includes ordinary model building with clipping switched on.
 *
 * Composed from one body with a flag rather than derived from the other by string surgery, so
 * the two cannot drift apart as the shader is edited.
 */
const clipAndPeelDiscards = `
      if(dot(eyePos, clipPlane0)<0.0){
       discard;
      }
      if(dot(eyePos, clipPlane1)<0.0){
       discard;
      }

      // Transparent geometry hidden behind the opaque scene.
      //
      // When the opaque scene is drawn once into its own layer rather than into every peel
      // layer, this is what stops transparent fragments behind it surviving. It cannot be done
      // by seeding the layer's depth buffer with the opaque depth instead: the compositing step
      // decides whether a layer drew anything at all by testing that same depth against 1.0, so
      // an opaque depth sitting in it makes every covered pixel look drawn, and the layer's
      // background colour washes over the opaque surface. That is what white ribbons under a
      // transparent surface looked like.
      if(haveOpaqueDepth) {
          vec2 opaque_coord = vec2(gl_FragCoord.x*xSSAOScaling,gl_FragCoord.y*ySSAOScaling);
          if(gl_FragCoord.z > texture(opaqueDepthSampler,opaque_coord).r) {
              discard;
          }
      }

      if(peelNumber>0) {
          vec2 tex_coord = vec2(gl_FragCoord.x*xSSAOScaling,gl_FragCoord.y*ySSAOScaling);
          highp float max_depth;
          max_depth = texture(depthPeelSamplers,tex_coord).r;
          // No gl_FrontFacing test. There used to be one here, and only here: the first transparent
          // layer runs without this block, so it kept back faces and every later layer threw them
          // away. Whether a back-facing surface showed therefore depended on whether anything
          // transparent was in front of it - the far inside wall of a clipped-open surface vanished
          // behind a hover ball, which was then blended over the bare background and came out
          // cream. Every layer now keeps every face, as a see-through surface really looks.
          if(gl_FragCoord.z <= max_depth || abs(gl_FragCoord.z - max_depth)<1e-6 ) {
              discard;
          }
      }
`;

const triangle_fragment_shader_body = (discards) => `#version 300 es\n

    precision mediump float;

    // GLSL ES 3.00 gives a fragment shader no default precision for sampler2DShadow - unlike
    // sampler2D - so leaving it out is a compile error, not a warning: "No precision specified".
    // highp because the comparison is against a 24-bit depth texture over a range now fitted to
    // the scene, where mediump's ~16 bits would quantise the very differences being tested.
    precision highp sampler2DShadow;

    vec4 fxaa(sampler2D tex, vec2 fragCoord, vec2 resolution);

    in lowp vec4 vColor;

    // A fade applied to the whole buffer: 1.0 leaves it alone, 0.0 makes it vanish. Set per draw
    // from DisplayBuffer.alphaMultiplier, so a movie can fade an object in or out without touching
    // a single vertex. Defaults to 1.0 for the many draws that never set it. It multiplies the
    // vertex alpha, before viewDependentAlpha.
    uniform float alphaMultiplier;

    // Whether a transparent surface thickens where it is seen edge-on. See
    // WebGLgComponents/viewDependentTransparency.ts, which holds the same arithmetic and the
    // reasoning. False - what every draw that does not set it gets - leaves the alpha alone.
    uniform bool viewDependentTransparency;
    in lowp vec3 vNormal;
    in lowp vec4 eyePos;

    // The vertex shader has forwarded this for years with nothing on the other side to read it,
    // so it was dropped at link time. Declaring it here is what connects aVertexTexture through.
    // highp: a lowp coordinate is ten bits on hardware that honours it, a few texels' error
    // across a 2048 image, and the normal map's derivatives below are taken of it.
    in highp vec2 vTexture;

    // The position in the frame vNormal is in, for the normal map's tangent frame (below). Every
    // vertex shader paired with this one writes it; only the normal map reads it.
    in highp vec3 vModelPos;

    // Multiplied into the vertex colour rather than replacing it, which is what glTF specifies
    // for a baseColorTexture against its baseColorFactor: a white vertex colour shows the texture
    // untouched and a coloured one tints it, so an object's colour stays meaningful.
    //
    // Only the RGB is taken. Alpha is left to the vertex colour, because transparency here is
    // decided per buffer before anything is drawn - the depth-peel pass order depends on it - and
    // a texture's alpha is not known until it is sampled. A texture with holes in it therefore
    // draws them opaque for now, which is wrong but obvious, rather than half-working through the
    // peel in a way that depends on draw order.
    uniform bool hasBaseColourTexture;
    uniform sampler2D baseColourTexture;

    // glTF's normal and metallic-roughness maps (textureRegistry.ts, SurfaceMaps). Each changes
    // nothing while its flag is off, which it is for everything but a textured mesh that has one,
    // so the arithmetic every other surface goes through is exactly what it was.
    //
    // The normal map is in tangent space, and the meshes carry no tangents: the frame is worked
    // out per pixel from how the position and the texture coordinate change across the screen
    // (materialFrame). normalScale is glTF's normalTexture.scale.
    uniform bool hasNormalTexture;
    uniform sampler2D normalTexture;
    uniform float normalScale;

    // Roughness in G, metallic in B, times glTF's factors (x metallic, y roughness). This is not a
    // physically based shader and does not pretend to be: roughness widens and dims the Phong
    // highlight, and metallic tints the highlight with the base colour and trades diffuse light
    // for a reflection of a simple studio (metalReflection). Ambient light is left alone.
    uniform bool hasMetallicRoughnessTexture;
    uniform sampler2D metallicRoughnessTexture;
    uniform vec2 metallicRoughnessFactors;

    in highp vec4 ShadowCoord;
    // The surface's normal in shadow-map space, from the vertex shader (shadow-plane-snippet.js;
    // shadowPlane.ts says why). Zero where there is no normal to follow.
    in highp vec3 vShadowPlane;
    // The bias where there is: the scene's, or 0.1 A of the map's depth if less (smoothShadowBias).
    uniform highp float smoothShadowBias;
    // Whether this program's vertex shader gives the plane from a normal at all (not thick lines).
    // A uniform, so the triangle's plane - two derivatives and a 2x2 inverse - is taken only where
    // it is used, in control flow the same across the 2x2 quad.
    uniform bool shadowPlaneFromNormal;
    uniform sampler2DShadow ShadowMap;
    uniform sampler2D SSAOMap;
    uniform sampler2D edgeDetectMap;
    uniform float xPixelOffset;
    uniform float yPixelOffset;
    uniform float xSSAOScaling;
    uniform float ySSAOScaling;
    uniform bool doShadows;
    uniform bool doSSAO;
    uniform bool doEdgeDetect;
    uniform bool doPerspective;
    uniform bool occludeDiffuse;
    uniform int shadowQuality;
    /** Radius of the soft shadow filter, in texels of the part of the map in use. 0 is a hard edge. */
    uniform float shadowSoftness;
    uniform float ssaoMultiviewWidthHeightRatio;

    in mediump mat4 mvInvMatrix;

    in float vHighlight;

    uniform vec4 fogColour;

${anaglyph_colour_snippet}

    uniform float fog_end;
    uniform float fog_start;

    uniform vec4 clipPlane0;
    uniform vec4 clipPlane1;
    uniform vec4 clipPlane2;
    uniform vec4 clipPlane3;
    uniform vec4 clipPlane4;
    uniform vec4 clipPlane5;
    uniform vec4 clipPlane6;
    uniform vec4 clipPlane7;
    uniform int nClipPlanes;

    uniform vec2 cursorPos;

    uniform bool shinyBack;
    uniform bool defaultColour;
    uniform vec4 backColour;

    uniform vec4 light_positions;
    uniform vec4 light_colours_ambient;
    uniform vec4 light_colours_specular;
    uniform vec4 light_colours_diffuse;
    uniform float specularPower;
    uniform vec3 screenZFrag;

    uniform int peelNumber;
    // highp, as is max_depth in the peel test. Samplers default to lowp and floats here to
    // mediump, which Chrome (ANGLE) lets the driver run in 16 bits: depth then rounds to ~5e-4,
    // far coarser than the peel test's 1e-6, and a later layer re-captures the same surface
    // wherever the rounding falls the wrong way - rows of dots along lines of equal depth.
    // Firefox runs everything at highp, which is why only Chrome showed it.
    uniform highp sampler2D depthPeelSamplers;
    /** The opaque scene's depth, when it is drawn separately from the peel layers. */
    uniform bool haveOpaqueDepth;
    uniform highp sampler2D opaqueDepthSampler;

    uniform float zoom;

    out vec4 fragColor;

    // How this surface's depth in the shadow map changes per unit of shadow-map uv, and the bias the
    // comparison is pushed back by, worked out once per fragment at the top of main. See lookup.
    highp vec2 shadowDepthSlope;
    highp float shadowBias;
    // What lookup needs of them, also once per fragment rather than once per tap of a soft kernel:
    // the slope per texel of offset, its cap, and the depth compared at no offset.
    highp vec2 shadowSlopePerTexel;
    highp float shadowAlongCap;
    highp float shadowDepth;

    // Beer-Lambert through a shell, then the fifth power that keeps the bulk glassy while the rim
    // stays solid. Coot's curve, from meshes.shader, matched deliberately so that the same figure
    // made in either program comes out the same - see viewDependentTransparency.ts.
    float viewDependentAlpha(float base, vec3 n, vec3 viewDir) {
        if(!viewDependentTransparency) return base;
        float transmitted = 1.0 - clamp(base, 0.0, 1.0);
        if(transmitted <= 0.0) return 1.0;
        if(transmitted >= 1.0) return 0.0;
        float facing = max(abs(dot(normalize(n), normalize(viewDir))), 0.01);
        float shell = 1.0 - pow(transmitted, 1.0 / facing);
        return shell * shell * shell * shell * shell;
    }

    // The receiver plane: solve the screen-space derivatives of ShadowCoord for dz/du and dz/dv.
    // Called at the top of main(), ahead of the clip and peel tests that can drop a fragment,
    // because derivatives stop being meaningful once neighbouring fragments in the 2x2 quad have
    // taken a different path. Zero where the surface is edge-on to the light and the system has
    // no useful solution.
    highp vec2 receiverPlaneDepthSlope() {
      highp vec3 dx = dFdx(ShadowCoord.xyz);
      highp vec3 dy = dFdy(ShadowCoord.xyz);
      highp mat2 uvPerPixel = mat2(dx.x, dy.x, dx.y, dy.y);
      if(abs(determinant(uvPerPixel)) < 1e-14) return vec2(0.0);
      return inverse(uvPerPixel) * vec2(dx.z, dy.z);
    }

    // The same slope from the interpolated normal instead, the smooth surface the triangles stand
    // for (shadow-plane-snippet.js): the plane n.x du + n.y dv + n.z dz = 0 in map space. Zero where
    // it is edge-on to the light, as above.
    highp vec2 normalDepthSlope(highp vec3 n) {
      if(abs(n.z) < 1e-6 * length(n.xy)) return vec2(0.0);
      return -n.xy / n.z;
    }

    float lookup(vec2 offSet){
      // Offsets in shadow-map texels. xPixelOffset and yPixelOffset are 1/width and 1/height of
      // the shadow texture, already set from rttFramebufferDepth - this used to offset by
      // xSSAOScaling/zoom instead, a scale borrowed from SSAO with no relation to the shadow
      // map's resolution, so the kernel's footprint changed as you zoomed and bore no fixed
      // relationship to a texel.
      // highp: at mediump a shadow-map coordinate has about 11 bits, too few to address the
      // texels of a 4096 map - the comparison lands on the wrong texel and the result speckles.
      highp vec2 duv = offSet * vec2(xPixelOffset, yPixelOffset);
      highp vec2 uv = ShadowCoord.xy + duv;
      // One fetch does the comparison and blends the four texels around it: the unit returns the
      // fraction of that 2x2 the fragment is in front of. 1.0 is fully lit, as before.
      //
      // The bias is in normalised depth, so what it means in angstrom depends on the light's
      // near-to-far range. That range used to be a fixed 0.1 to 1000 whatever the scene, making
      // this about 5 A - wider than an alpha helix, which is why shadows sat away from their
      // casters. Now that the range is fitted to the scene it comes to well under one. And where
      // the plane follows the surface's normal it is 0.1 A at most (shadowBias: smoothShadowBias,
      // shadowPlane.ts).
      //
      // Each tap compares against the depth the surface itself has at that tap, not at the
      // fragment. A soft kernel reaches several texels out, and on a surface sloped to the light
      // the flat bias above is soon smaller than the change in the surface's own depth over that
      // distance, so the surface shadows itself in speckles - worse the softer the shadow.
      // Following the plane removes that for any radius. Capped at twice the bias so that
      // near edge-on surfaces, where the slope runs away, cannot push the comparison far enough
      // behind a real occluder to let light through it.
      highp float alongSurface = clamp(dot(shadowSlopePerTexel, offSet), -shadowAlongCap, shadowAlongCap);
      return texture(ShadowMap, vec3(uv, shadowDepth + alongSurface));
    }

    // lookup's per-fragment terms, once shadowDepthSlope and shadowBias are known.
    void prepareShadowLookup() {
      highp vec2 texel = vec2(xPixelOffset, yPixelOffset);
      shadowSlopePerTexel = shadowDepthSlope * texel;
      shadowAlongCap = 2.0 * shadowBias;
      // And a texel's worth of that slope on top of the flat bias. Each texel holds one depth
      // for the whole of its area, so a sloped surface sits up to a texel's slope in front of or
      // behind it. Negligible at full resolution, but a soft shadow renders a coarser map and the
      // speckles would come straight back.
      highp float withinTexel = min(dot(abs(shadowSlopePerTexel), vec2(1.0)), shadowAlongCap);
      shadowDepth = ShadowCoord.z - shadowBias - withinTexel;
    }

    // The normal map's normal, in the frame of N, from the surface's tangent frame at this pixel.
    //
    // T and B are the directions in which u and v increase along the surface, solved for from the
    // screen-space derivatives of position and coordinate: dP = T du + B dv along both screen
    // axes. Solving it outright, rather than with the usual cross-product shortcut, makes the
    // result independent of which way the screen's y axis runs and right for mirrored mappings.
    // Both are then made perpendicular to N, which is interpolated and so not quite in the plane
    // of the triangle.
    //
    // glTF puts +Y "up" in the image, which with v increasing downwards is minus B.
    // highp throughout: the derivatives are small numbers multiplied together, which mediump's
    // range (down to about 6e-5) would flush to zero on hardware that honours it.
    vec3 mappedNormal(highp vec3 N) {
        // Sampled before anything can return early, since the sampler's level of detail comes
        // from derivatives that have no defined value outside uniform control flow.
        highp vec3 m = texture(normalTexture, vTexture).xyz * 2.0 - 1.0;
        m.xy *= normalScale;
        highp vec3 dp1 = dFdx(vModelPos);
        highp vec3 dp2 = dFdy(vModelPos);
        highp vec2 duv1 = dFdx(vTexture);
        highp vec2 duv2 = dFdy(vTexture);
        highp float det = duv1.x * duv2.y - duv1.y * duv2.x;
        highp vec3 t = dp1 * duv2.y - dp2 * duv1.y;
        highp vec3 b = dp2 * duv1.x - dp1 * duv2.x;
        t -= N * dot(N, t);
        b -= N * dot(N, b);
        // A coordinate that does not change across the pixel (a degenerate mapping) leaves no
        // frame to speak of; the geometric normal is the honest answer there.
        if(abs(det) < 1e-20 || dot(t, t) < 1e-20 || dot(b, b) < 1e-20) return N;
        highp float handed = det < 0.0 ? -1.0 : 1.0;
        return normalize(handed * (normalize(t) * m.x - normalize(b) * m.y) + N * m.z);
    }

    // What a metal shows in place of diffuse light: a reflection of a plain studio, bright towards
    // the light and dim away from it, as a fraction of the diffuse light. A metal has no diffuse
    // light of its own - it only reflects - and with nothing to reflect but the one light's
    // highlight it went dark and flat. Taken from the view direction's reflection, so it moves
    // over the surface as the view turns, which is what reads as metal; a rough metal blurs it
    // towards the normal's own view of the light, which is to say back towards diffuse.
    float metalReflection(vec3 N, vec3 E, vec3 L, float roughness) {
        vec3 Rv = reflect(-E, N);
        float t = mix(dot(Rv, L), dot(N, L), roughness);
        float w = 0.25 + 0.75 * roughness;
        return mix(0.2, 1.0, smoothstep(-w, w, t));
    }

    void main(void) {
      // Only with shadows: two derivatives and a 2x2 inverse that nothing else uses, in the
      // fragment shader every surface goes through. doShadows is a uniform, so the branch is the
      // same across the 2x2 quad and the derivatives inside it stay valid.
      //
      // The triangle's plane is still taken, for geometry with no normal (thick lines). Where there
      // is one, the plane follows it: from each triangle, a facet near edge-on to the light got a
      // slope - and so a bias - of its own, enough on a curved tube to put it in front of its caster,
      // a lit cut through the middle of a cast shadow along the triangle's edges.
      shadowDepthSlope = vec2(0.0);
      shadowBias = 0.005;
      if(doShadows) {
          if(!shadowPlaneFromNormal) {
              shadowDepthSlope = receiverPlaneDepthSlope();
          } else if(dot(vShadowPlane, vShadowPlane) > 0.0) {
              shadowDepthSlope = normalDepthSlope(vShadowPlane);
              shadowBias = smoothShadowBias;
          }
          prepareShadowLookup();
      }
${discards ? clipAndPeelDiscards : ""}
      float shad = 1.0;
      if(doShadows){
          if(shadowSoftness <= 0.0){
              shad = lookup(vec2(0.0,0.0));
          } else {
              // A grid of taps no more than a texel apart, each of which already blends the 2x2
              // texels around it, so the sum is a continuous ramp - a gradient, not grain. A
              // spacing of exactly the texel pitch or less keeps the taps from beating against
              // the texel grid, which at 1.5 texels left a ripple three texels long. Tent-weighted
              // so the penumbra falls off softly at both ends rather than as a straight ramp.
              //
              // shadowSoftness arrives in texels and is held to a few of them by sizing the map
              // to it (softShadowRegion), so the grid stays small at any zoom: at most 9x9 on
              // screen and 16x16 for screenshots.
              int n = clamp(int(ceil(2.0*shadowSoftness)) + 1, 2, 16);
              float spacing = 2.0*shadowSoftness/float(n-1);
              float reach = shadowSoftness + spacing;
              float total = 0.0;
              shad = 0.0;
              for (int j = 0; j < n; j++) {
                  for (int i = 0; i < n; i++) {
                      vec2 p = vec2(float(i), float(j)) * spacing - shadowSoftness;
                      vec2 tent = 1.0 - abs(p) / reach;
                      float w = tent.x * tent.y;
                      shad += w * lookup(p);
                      total += w;
                  }
              }
              shad /= total;
          }
      }

      float occ = 1.0;
      float theRatio = ssaoMultiviewWidthHeightRatio;
      if(doSSAO){
          if(doPerspective){
              occ = texture(SSAOMap, vec2(0.35*gl_FragCoord.x*xSSAOScaling+0.325,0.35*gl_FragCoord.y*ySSAOScaling+0.325) ).z;
          } else {
              if(theRatio>1.0){
                  occ = texture(SSAOMap, vec2(gl_FragCoord.x*xSSAOScaling,theRatio*gl_FragCoord.y*ySSAOScaling-(theRatio-1.0)/2.0) ).z;
              } else {
                  float diff = ((1.0 - theRatio)/2.) / (theRatio);
                  occ = texture(SSAOMap, vec2(gl_FragCoord.x*xSSAOScaling/theRatio-diff,gl_FragCoord.y*ySSAOScaling) ).z;
              }
          }
      }

      vec3 L;
      vec3 E;
      vec3 R;
      vec4 Iamb =vec4(0.0,0.0,0.0,0.0);
      vec4 Idiff=vec4(0.0,0.0,0.0,0.0);
      vec4 Ispec=vec4(0.0,0.0,0.0,0.0);
      vec3 norm = normalize(vNormal);
      if(hasNormalTexture){
          norm = mappedNormal(norm);
      }

      vec4 theColor = vec4(vColor);
      if(hasBaseColourTexture){
          theColor.rgb *= texture(baseColourTexture, vTexture).rgb;
      }

      // The metallic-roughness map's say in the lighting; exactly the old values without one.
      float shininess = specularPower;
      vec4 specularTint = vec4(1.0);
      float diffuseShare = 1.0;
      float roughness = 1.0;
      float metallic = 0.0;
      if(hasMetallicRoughnessTexture){
          vec4 mr = texture(metallicRoughnessTexture, vTexture);
          roughness = clamp(mr.g * metallicRoughnessFactors.y, 0.05, 1.0);
          metallic = clamp(mr.b * metallicRoughnessFactors.x, 0.0, 1.0);
          // The Phong exponent with roughly the spread of a microfacet lobe of this roughness
          // (Blinn-Phong's 2/a^2 - 2 with a = roughness^2, a quarter of it for Phong's reflected
          // ray), and less of it the rougher the surface.
          float r2 = roughness * roughness;
          shininess = clamp((2.0 / (r2 * r2) - 2.0) / 4.0, 1.0, 1024.0);
          specularTint = vec4(mix(vec3(1.0), theColor.rgb, metallic) * (1.0 - roughness), 1.0);
          diffuseShare = 1.0 - metallic;
      }

      E = screenZFrag;
      L = light_positions.xyz;
      R = normalize(-reflect(L,norm));
      Iamb += light_colours_ambient;

      Idiff += light_colours_diffuse * max(dot(norm,L), 0.0) * diffuseShare;
      if(hasMetallicRoughnessTexture){
          Idiff += light_colours_diffuse * metallic * metalReflection(norm, E, normalize(L), roughness);
      }

      float y = max(max(light_colours_specular.r,light_colours_specular.g),light_colours_specular.b);
      Ispec += specularTint * light_colours_specular * pow(max(dot(R,E),0.0),shininess);
      Ispec.a *= y;

      float FogFragCoord = abs(eyePos.z/eyePos.w);
      float fogFactor = (fog_end - FogFragCoord)/(fog_end - fog_start);
      fogFactor = 1.0 - clamp(fogFactor,0.0,1.0);

      vec4 color = (1.5*theColor*Iamb + 1.2*theColor*Idiff);
      color *= occ;

      // The shadow terminator. Where a surface turns away from the light, the map is tested against
      // flat triangles while the shading follows the smooth normal, and at a grazing angle one
      // triangle falls just inside the shadow and the next just outside: a checkerboard of lit and
      // shadowed facets, worst on coarse meshes with smooth normals. The lit side's
      // false shadows are taken away by looking the map up a little way out along the normal
      // (shadowNormalOffset, triangle-vertex-shader.js); the dark side's false light here: a front
      // face turning away from the light is in its own shadow whatever the map says, so the
      // shadow is never lighter than N.L allows. Only ever darker - never lighter, which lit
      // grazing faces inside a shadow cast from elsewhere. Front faces only: a back face's normal
      // is the front's.
      if(doShadows && gl_FrontFacing){
          float facing = dot(norm, normalize(L));
          shad = min(shad, smoothstep(-0.05, 0.1, facing));
      }

      // In shadow, the light dimmed by up to a half and the highlight taken away; both continuous
      // in the shadow, so a soft edge stays soft. (Was a switch at a half: dimmed below it, the
      // highlight added above it, which made a flipping facet a hard-edged one.)
      color *= min(shad + 0.5, 1.0);
      color += Ispec * smoothstep(0.3, 0.7, shad);

      if(gl_FrontFacing!=true){
          // theColor, not vColor, so a back face is textured too. Identical to the old line for
          // anything untextured, since theColor is a copy of vColor until a texture modulates it.
          color = vec4(shad*theColor);
      }
      if(doEdgeDetect){

          vec2 resolution;
          resolution.x = 1.0/xSSAOScaling;
          resolution.y = 1.0/ySSAOScaling;
          float theRatio = ssaoMultiviewWidthHeightRatio;
          float edge;
          if(theRatio>1.0){
             edge = fxaa(edgeDetectMap, vec2(gl_FragCoord.x,gl_FragCoord.y*theRatio-((theRatio-1.0)/2.0)*resolution.y), resolution).x;
          } else {
             float diff = ((1.0 - theRatio)/2.0) / (theRatio) * resolution.y;
             edge = fxaa(edgeDetectMap, vec2(gl_FragCoord.x/theRatio-diff,gl_FragCoord.y), resolution).x;
          }

          color *= edge;
      }
      color.a = vColor.a;

      fragColor = fogMix(anaglyphColour(color), fogColour, fogFactor);
      // The object fade is part of the opacity the shell is worked out from: a surface faded to 80% is
      // the same picture as one whose own opacity is 80%, denser at the edge like it (a movie that takes
      // a surface from solid to see-through fades one solid surface). Off, this is the vertex alpha times
      // the fade; on, a fade thins the shell, and still reaches nothing at 0 however edge-on it is.
      fragColor.a = viewDependentAlpha(vColor.a * alphaMultiplier, norm, E);

      // vHighlight in 0..1 is a smooth mesh influence weight: it fades everything away from the
      // hovered point. (There used to be a green ring on the 0.45 isoline; the weight is
      // per-vertex, so on a coarse surface the ring came out jagged.) Above 1 it means "this whole
      // instance is the highlighted one", which the instanced shapes use - they share one mesh
      // between instances, so there is no per-vertex weight field to fade, and a shape that is
      // the only instance in its buffer would have nothing to fade against anyway.
      //
      // For the 0..1 range the mix below is a no-op and the clamp changes nothing, so the smooth
      // mesh path behaves exactly as before.
      float boost = clamp(vHighlight - 1.0, 0.0, 1.0);
      fragColor.rgb = mix(fragColor.rgb, vec3(1.0, 1.0, 1.0), 0.5 * boost);
      fragColor.a *= min(vHighlight, 1.0);

      // Last: with a see-through background, the fog fades the alpha (anaglyph-colour-snippet.js).
      fragColor = fadeWithFog(fragColor, fogFactor);

    }
`;

/** With the clip and peel discards: correct everywhere, and slower everywhere. */
const triangle_fragment_shader_source = triangle_fragment_shader_body(true);

/**
 * Without them: for an orthographic projection with no depth peeling, where the hardware
 * already clips the slab via the projection's near and far planes.
 */
const triangle_fragment_shader_source_fast = triangle_fragment_shader_body(false);

export {triangle_fragment_shader_source, triangle_fragment_shader_source_fast};
