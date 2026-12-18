const triangle_side_on_view_instanced_vertex_shader_source = `#version 300 es\n
    in vec3 aVertexPosition;
    in vec4 aVertexColour;
    in vec3 aVertexNormal;
    in vec3 instancePosition;
    in vec3 instanceSize;
    in mat4 instanceOrientation;

    uniform mat4 uMVMatrix;
    uniform mat4 uPMatrix;

    out lowp vec4 vColor;
    out lowp vec3 vNormal;

    out lowp vec4 eyePos;

    out lowp mat3 mvMatrix;


    // A normal through the instance's frame and size: by their inverse transpose, right for a frame that stretches
    // unevenly (a thermal ellipsoid's, utils/bonds/ellipsoids.ts) and the frame's turn alone for any other
    vec3 instanceNormal(vec3 n, vec3 size) {
      vec3 s = vec3(abs(size.x) > 1e-9 ? size.x : 1.0, abs(size.y) > 1e-9 ? size.y : 1.0, abs(size.z) > 1e-9 ? size.z : 1.0);
      return normalize(transpose(inverse(mat3(instanceOrientation))) * (n / s));
    }

    void main(void) {

      vec4 theVert = vec4(instancePosition,1.0)+instanceOrientation*vec4((instanceSize)*aVertexPosition,1.0);
      theVert.a = 1.0;

      gl_Position = uPMatrix * uMVMatrix * theVert;
      vColor = aVertexColour;
      vNormal = instanceNormal(aVertexNormal, instanceSize);
      eyePos = uMVMatrix * theVert;

      mvMatrix[0][0] = uMVMatrix[0][0];
      mvMatrix[0][1] = uMVMatrix[0][1];
      mvMatrix[0][2] = uMVMatrix[0][2];
      mvMatrix[1][0] = uMVMatrix[1][0];
      mvMatrix[1][1] = uMVMatrix[1][1];
      mvMatrix[1][2] = uMVMatrix[1][2];
      mvMatrix[2][0] = uMVMatrix[2][0];
      mvMatrix[2][1] = uMVMatrix[2][1];
      mvMatrix[2][2] = uMVMatrix[2][2];
    }
`;

export {triangle_side_on_view_instanced_vertex_shader_source};
