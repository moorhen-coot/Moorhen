import {shadow_plane_snippet} from './shadow-plane-snippet.js';

var triangle_instanced_vertex_shader_source = `#version 300 es\n
    in vec3 aVertexPosition;
    in vec4 aVertexColour;
    in vec3 aVertexNormal;
    in vec2 aVertexTexture;
    in vec3 instancePosition;
    in vec3 instanceSize;
    in mat4 instanceOrientation;

    uniform mat4 uMVMatrix;
    uniform mat4 uMVINVMatrix;
    uniform mat4 uPMatrix;
    uniform mat4 TextureMatrix;
    // How far, in model units, the point a vertex is looked up at in the shadow map is moved out
    // along its normal (drawCore.ts, shadowNormalOffset): a texel and a half of the map. Without
    // it, at a grazing angle the flat triangles of a curved surface shadow their neighbours one
    // facet in, one facet out - a checkerboard along the shadow terminator, worst on coarse
    // meshes. Shadows cast from further away than that move by no more.
    uniform highp float shadowNormalOffset;

    uniform vec3 outlineSize;

    out lowp vec4 vColor;
    out lowp vec3 vNormal;
    out highp vec2 vTexture;
    // Where the vertex is, in the frame vNormal is in: the fragment shader's normal map works out
    // its tangent frame from how this changes across the screen.
    out highp vec3 vModelPos;
    out mediump mat4 mvInvMatrix;
    out highp vec4 ShadowCoord;
    // The plane the shadow lookup's bias follows (shadow-plane-snippet.js).
    out highp vec3 vShadowPlane;
${shadow_plane_snippet}

    out lowp vec4 eyePos;

    out float vHighlight;

    // Which instance of this buffer is highlighted, or -1 for none. Instanced geometry shares one
    // mesh between all of its instances, so gl_VertexID cannot distinguish them and the highlight
    // has to key on gl_InstanceID instead - unlike the smooth mesh path, which has a genuine
    // per-vertex weight field to sample.
    uniform int uHoveredInstance;

    // The finer-grained alternative: light a contiguous range of vertex ids rather than a whole
    // instance, for a mesh divided into separately hoverable sections. Sections own their own
    // boundary vertices, so no triangle spans two of them and the edge is hard rather than a
    // ramp - vHighlight being a varying, a shared vertex would interpolate across the join.
    //
    // Only meaningful for a mesh with one instance, since a vertex id cannot say which instance
    // it belongs to. -1 disables, as it does for uHoveredInstance.
    uniform int uHighlightFrom;
    uniform int uHighlightTo;

    // Whole instances by number, [from, to): Moorhen's own bonds, whose instances are in order of residue, so
    // that a residue (or its chain) is one run of them (pick_info.instance_level_ranges). -1 disables.
    uniform int uHighlightInstanceFrom;
    uniform int uHighlightInstanceTo;
    // How much those are lightened, 0-1: less than the rest, as an outline marks them too (hoverOutline.ts)
    uniform float uHighlightInstanceBoost;

    const float HIGHLIGHT_BOOST = 1.0;


    // A normal through the instance's frame and size: by their inverse transpose, right for a frame that stretches
    // unevenly (a thermal ellipsoid's, utils/bonds/ellipsoids.ts) and the frame's turn alone for any other
    vec3 instanceNormal(vec3 n, vec3 size) {
      vec3 s = vec3(abs(size.x) > 1e-9 ? size.x : 1.0, abs(size.y) > 1e-9 ? size.y : 1.0, abs(size.z) > 1e-9 ? size.z : 1.0);
      return normalize(transpose(inverse(mat3(instanceOrientation))) * (n / s));
    }

    void main(void) {

      vec4 theVert = vec4(instancePosition,1.0)+instanceOrientation*vec4((outlineSize+instanceSize)*aVertexPosition,1.0);
      theVert.a = 1.0;

      highp vec3 shadowNormal = instanceNormal(aVertexNormal, outlineSize+instanceSize);
      highp float normalLength = length(shadowNormal);
      ShadowCoord = TextureMatrix * (theVert + vec4(normalLength > 0.0 ? shadowNormal / normalLength * shadowNormalOffset : vec3(0.0), 0.0));
      vShadowPlane = shadowPlane(shadowNormal);

      gl_Position = uPMatrix * uMVMatrix * theVert;
      vColor = aVertexColour;
      vNormal = instanceNormal(aVertexNormal, outlineSize+instanceSize);
      eyePos = uMVMatrix * theVert;
      mvInvMatrix = uMVINVMatrix;

      vTexture = aVertexTexture;
      vModelPos = theVert.xyz;

      // Only the hovered instance changes: above 1, so the fragment shader brightens it.
      //
      // Deliberately nothing happens to its siblings. Fading them back would mirror the smooth
      // mesh highlight, but which instances share a buffer is an invisible implementation detail
      // - every sphere in the scene shares one mesh, while a sphere and a cube do not - so fading
      // siblings makes hovering one shape visibly disturb an arbitrary subset of the others.
      bool wholeInstanceLit = uHoveredInstance >= 0 && gl_InstanceID == uHoveredInstance;
      bool sectionLit = uHighlightFrom >= 0 && gl_VertexID >= uHighlightFrom && gl_VertexID < uHighlightTo;
      bool instancesLit = uHighlightInstanceFrom >= 0 && gl_InstanceID >= uHighlightInstanceFrom && gl_InstanceID < uHighlightInstanceTo;
      vHighlight = (wholeInstanceLit || sectionLit) ? 1.0 + HIGHLIGHT_BOOST : instancesLit ? 1.0 + uHighlightInstanceBoost : 1.0;
    }
`;

export {triangle_instanced_vertex_shader_source};
