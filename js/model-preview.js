export function createModelPreviewRenderer(canvas) {
  const gl = canvas.getContext("webgl2");

  if (!gl) {
    console.warn("Não foi possível criar a prévia WebGL.");
    return null;
  }

  const vertexShaderSource = `#version 300 es
  in vec3 a_position;
  in vec3 a_color;
  in vec2 a_texcoord;

  uniform mat4 u_matrix;

  out vec3 v_color;
  out vec2 v_texcoord;

  void main() {
    gl_Position = u_matrix * vec4(a_position, 1.0);
    v_color = a_color;
    v_texcoord = a_texcoord;
  }
  `;

  const fragmentShaderSource = `#version 300 es
  precision highp float;

  in vec3 v_color;
  in vec2 v_texcoord;

  uniform sampler2D u_diffuseTexture;

  out vec4 outColor;

  void main() {
    vec4 textureColor = texture(u_diffuseTexture, v_texcoord);
    outColor = vec4(v_color, 1.0) * textureColor;
  }
  `;

  function createShader(type, source) {
    const shader = gl.createShader(type);

    gl.shaderSource(shader, source);
    gl.compileShader(shader);

    if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) {
      throw new Error(gl.getShaderInfoLog(shader));
    }

    return shader;
  }

  function createProgram(vertexShader, fragmentShader) {
    const program = gl.createProgram();

    gl.attachShader(program, vertexShader);
    gl.attachShader(program, fragmentShader);
    gl.linkProgram(program);

    if (!gl.getProgramParameter(program, gl.LINK_STATUS)) {
      throw new Error(gl.getProgramInfoLog(program));
    }

    return program;
  }

  const program = createProgram(
    createShader(gl.VERTEX_SHADER, vertexShaderSource),
    createShader(gl.FRAGMENT_SHADER, fragmentShaderSource),
  );

  const positionLocation = gl.getAttribLocation(program, "a_position");
  const colorLocation = gl.getAttribLocation(program, "a_color");
  const texcoordLocation = gl.getAttribLocation(program, "a_texcoord");

  const matrixLocation = gl.getUniformLocation(program, "u_matrix");
  const diffuseTextureLocation = gl.getUniformLocation(
    program,
    "u_diffuseTexture",
  );

  const geometryCache = new Map();
  const textureCache = new Map();

  let lastRequest = null;

  function createSolidTexture(color) {
    const texture = gl.createTexture();

    gl.bindTexture(gl.TEXTURE_2D, texture);

    gl.texImage2D(
      gl.TEXTURE_2D,
      0,
      gl.RGBA,
      1,
      1,
      0,
      gl.RGBA,
      gl.UNSIGNED_BYTE,
      new Uint8Array(color),
    );

    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);

    return texture;
  }

  const whiteTexture = createSolidTexture([255, 255, 255, 255]);

  function isPowerOf2(value) {
    return (value & (value - 1)) === 0;
  }

  function loadTexture(url) {
    return new Promise((resolve, reject) => {
      const texture = createSolidTexture([255, 255, 255, 255]);
      const image = new Image();

      image.addEventListener("load", () => {
        gl.bindTexture(gl.TEXTURE_2D, texture);
        gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, true);

        gl.texImage2D(
          gl.TEXTURE_2D,
          0,
          gl.RGBA,
          gl.RGBA,
          gl.UNSIGNED_BYTE,
          image,
        );

        if (isPowerOf2(image.width) && isPowerOf2(image.height)) {
          gl.generateMipmap(gl.TEXTURE_2D);
        } else {
          gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
          gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
          gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
        }

        resolve(texture);
      });

      image.addEventListener("error", () => {
        gl.deleteTexture(texture);
        reject(new Error(`Não foi possível carregar a textura: ${url}`));
      });

      image.src = url;
    });
  }

  function getTexture(url) {
    if (!textureCache.has(url)) {
      textureCache.set(url, loadTexture(url));
    }

    return textureCache.get(url);
  }

  const m4Preview = {
    multiply(a, b) {
      const result = new Float32Array(16);

      for (let column = 0; column < 4; column += 1) {
        for (let row = 0; row < 4; row += 1) {
          result[column * 4 + row] =
            a[row] * b[column * 4] +
            a[4 + row] * b[column * 4 + 1] +
            a[8 + row] * b[column * 4 + 2] +
            a[12 + row] * b[column * 4 + 3];
        }
      }

      return result;
    },

    translation(x, y, z) {
      return new Float32Array([
        1, 0, 0, 0,
        0, 1, 0, 0,
        0, 0, 1, 0,
        x, y, z, 1,
      ]);
    },

    scaling(x, y, z) {
      return new Float32Array([
        x, 0, 0, 0,
        0, y, 0, 0,
        0, 0, z, 0,
        0, 0, 0, 1,
      ]);
    },

    rotationX(angle) {
      const c = Math.cos(angle);
      const s = Math.sin(angle);

      return new Float32Array([
        1, 0, 0, 0,
        0, c, s, 0,
        0, -s, c, 0,
        0, 0, 0, 1,
      ]);
    },

    rotationY(angle) {
      const c = Math.cos(angle);
      const s = Math.sin(angle);

      return new Float32Array([
        c, 0, -s, 0,
        0, 1, 0, 0,
        s, 0, c, 0,
        0, 0, 0, 1,
      ]);
    },

    perspective(fieldOfViewRadians, aspect, near, far) {
      const f = 1 / Math.tan(fieldOfViewRadians / 2);
      const rangeInverse = 1 / (near - far);

      return new Float32Array([
        f / aspect, 0, 0, 0,
        0, f, 0, 0,
        0, 0, (near + far) * rangeInverse, -1,
        0, 0, near * far * rangeInverse * 2, 0,
      ]);
    },
  };

  function degreesToRadians(degrees) {
    return (degrees * Math.PI) / 180;
  }

  function resizeCanvas() {
    const pixelRatio = window.devicePixelRatio || 1;
    const width = Math.max(1, Math.round(canvas.clientWidth * pixelRatio));
    const height = Math.max(1, Math.round(canvas.clientHeight * pixelRatio));

    if (canvas.width !== width || canvas.height !== height) {
      canvas.width = width;
      canvas.height = height;
    }
  }

  function createPreviewGeometry(modelId, mesh, materials) {
    const parts = [];

    let minX = Infinity;
    let minY = Infinity;
    let minZ = Infinity;

    let maxX = -Infinity;
    let maxY = -Infinity;
    let maxZ = -Infinity;

    for (const geometry of mesh.geometries) {
      const positionData = geometry.data.position;

      if (!positionData || positionData.length === 0) {
        continue;
      }

      for (let index = 0; index < positionData.length; index += 3) {
        const x = positionData[index];
        const y = positionData[index + 1];
        const z = positionData[index + 2];

        minX = Math.min(minX, x);
        minY = Math.min(minY, y);
        minZ = Math.min(minZ, z);

        maxX = Math.max(maxX, x);
        maxY = Math.max(maxY, y);
        maxZ = Math.max(maxZ, z);
      }

      const material = materials[geometry.material] || {};
      const diffuse = material.diffuse || [0.85, 0.85, 0.85];

      const vertexCount = positionData.length / 3;

      const colors = new Float32Array(vertexCount * 3);

      for (let index = 0; index < vertexCount; index += 1) {
        colors[index * 3] = diffuse[0];
        colors[index * 3 + 1] = diffuse[1];
        colors[index * 3 + 2] = diffuse[2];
      }

      const texcoordData = geometry.data.texcoord || [];

      const texcoords = texcoordData.length === vertexCount * 2
        ? new Float32Array(texcoordData)
        : new Float32Array(vertexCount * 2);

      const vao = gl.createVertexArray();
      gl.bindVertexArray(vao);

      const positionBuffer = gl.createBuffer();
      gl.bindBuffer(gl.ARRAY_BUFFER, positionBuffer);
      gl.bufferData(
        gl.ARRAY_BUFFER,
        new Float32Array(positionData),
        gl.STATIC_DRAW,
      );

      gl.enableVertexAttribArray(positionLocation);
      gl.vertexAttribPointer(
        positionLocation,
        3,
        gl.FLOAT,
        false,
        0,
        0,
      );

      const colorBuffer = gl.createBuffer();
      gl.bindBuffer(gl.ARRAY_BUFFER, colorBuffer);
      gl.bufferData(gl.ARRAY_BUFFER, colors, gl.STATIC_DRAW);

      gl.enableVertexAttribArray(colorLocation);
      gl.vertexAttribPointer(
        colorLocation,
        3,
        gl.FLOAT,
        false,
        0,
        0,
      );

      const texcoordBuffer = gl.createBuffer();
      gl.bindBuffer(gl.ARRAY_BUFFER, texcoordBuffer);
      gl.bufferData(gl.ARRAY_BUFFER, texcoords, gl.STATIC_DRAW);

      gl.enableVertexAttribArray(texcoordLocation);
      gl.vertexAttribPointer(
        texcoordLocation,
        2,
        gl.FLOAT,
        false,
        0,
        0,
      );

      gl.bindVertexArray(null);

      const part = {
        vao,
        vertexCount,
        texture: whiteTexture,
      };

      if (material.diffuseMapUrl) {
        getTexture(material.diffuseMapUrl)
          .then((texture) => {
            part.texture = texture;

            if (lastRequest?.modelId === modelId) {
              render(
                lastRequest.modelId,
                lastRequest.mesh,
                lastRequest.materials,
              );
            }
          })
          .catch((error) => {
            console.warn(error);
          });
      }

      parts.push(part);
    }

    const center = [
      (minX + maxX) / 2,
      (minY + maxY) / 2,
      (minZ + maxZ) / 2,
    ];

    const radius = Math.max(
      0.001,
      Math.hypot(maxX - minX, maxY - minY, maxZ - minZ) / 2,
    );

    const previewGeometry = {
      parts,
      center,
      radius,
    };

    geometryCache.set(modelId, previewGeometry);

    return previewGeometry;
  }

  function render(modelId, mesh, materials) {
    if (!mesh) {
      return;
    }

    lastRequest = {
      modelId,
      mesh,
      materials,
    };

    resizeCanvas();

    const previewGeometry = geometryCache.get(modelId) ||
      createPreviewGeometry(modelId, mesh, materials);

    gl.viewport(0, 0, canvas.width, canvas.height);
    gl.enable(gl.DEPTH_TEST);

    gl.clearColor(0.06, 0.08, 0.12, 1);
    gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);

    const projection = m4Preview.perspective(
      degreesToRadians(45),
      canvas.width / canvas.height,
      0.1,
      100,
    );

    const scale = 1.25 / previewGeometry.radius;

    let modelMatrix = m4Preview.translation(0, 0, -3);

    modelMatrix = m4Preview.multiply(
      modelMatrix,
      m4Preview.rotationY(degreesToRadians(35)),
    );

    modelMatrix = m4Preview.multiply(
      modelMatrix,
      m4Preview.rotationX(degreesToRadians(-20)),
    );

    modelMatrix = m4Preview.multiply(
      modelMatrix,
      m4Preview.scaling(scale, scale, scale),
    );

    modelMatrix = m4Preview.multiply(
      modelMatrix,
      m4Preview.translation(
        -previewGeometry.center[0],
        -previewGeometry.center[1],
        -previewGeometry.center[2],
      ),
    );

    const finalMatrix = m4Preview.multiply(projection, modelMatrix);

    gl.useProgram(program);

    for (const part of previewGeometry.parts) {
      gl.bindVertexArray(part.vao);

      gl.activeTexture(gl.TEXTURE0);
      gl.bindTexture(gl.TEXTURE_2D, part.texture || whiteTexture);

      gl.uniform1i(diffuseTextureLocation, 0);
      gl.uniformMatrix4fv(matrixLocation, false, finalMatrix);

      gl.drawArrays(gl.TRIANGLES, 0, part.vertexCount);
    }

    gl.bindVertexArray(null);
  }

  return {
    render,
  };
}