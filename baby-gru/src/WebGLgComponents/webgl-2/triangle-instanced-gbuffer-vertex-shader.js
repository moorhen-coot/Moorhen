var triangle_instanced_gbuffer_vertex_shader_source = `#version 300 es\n
    in vec3 aVertexPosition;
    in vec3 aVertexColour;
    in vec3 aVertexNormal;
    in vec3 instancePosition;
    in vec3 instanceSize;
    in mat4 instanceOrientation;

    uniform mat4 uMVMatrix;
    uniform mat4 uMVINVMatrix;
    uniform mat4 uPMatrix;

    out lowp vec3 vNormal;
    out lowp vec4 eyePos;
    out lowp vec4 v;

    out mediump mat4 mvInvMatrix;


    // A normal through the instance's frame and size: by their inverse transpose, right for a frame that stretches
    // unevenly (a thermal ellipsoid's, utils/bonds/ellipsoids.ts) and the frame's turn alone for any other
    vec3 instanceNormal(vec3 n, vec3 size) {
      vec3 s = vec3(abs(size.x) > 1e-9 ? size.x : 1.0, abs(size.y) > 1e-9 ? size.y : 1.0, abs(size.z) > 1e-9 ? size.z : 1.0);
      return normalize(transpose(inverse(mat3(instanceOrientation))) * (n / s));
    }

    void main(void) {

      vec4 theVert = vec4(instancePosition,1.0)+instanceOrientation*vec4(instanceSize*aVertexPosition,1.0);
      theVert.a = 1.0;

      mat3 rotMat;
      rotMat[0][0] = uMVMatrix[0][0];
      rotMat[0][1] = uMVMatrix[0][1];
      rotMat[0][2] = uMVMatrix[0][2];
      rotMat[1][0] = uMVMatrix[1][0];
      rotMat[1][1] = uMVMatrix[1][1];
      rotMat[1][2] = uMVMatrix[1][2];
      rotMat[2][0] = uMVMatrix[2][0];
      rotMat[2][1] = uMVMatrix[2][1];
      rotMat[2][2] = uMVMatrix[2][2];

      gl_Position = uPMatrix * uMVMatrix * theVert;
      vNormal = -rotMat * instanceNormal(aVertexNormal, instanceSize);
      eyePos = uMVMatrix * theVert;
      mvInvMatrix = uMVINVMatrix;
      v = gl_Position;

    }
`;

export {triangle_instanced_gbuffer_vertex_shader_source};
