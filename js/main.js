import { parseOBJ, parseMTL } from "./obj-loader.js";
import { createModelPreviewRenderer } from "./model-preview.js";
import {
  findImportedFile,
  getBaseFileName,
  getFileExtension,
  isSupportedImageFile,
  readImageFileAsDataUrl,
  removeFileExtension,
} from "./file-utils.js";
import { degreesToRadians, m4 } from "./math-utils.js";

const canvas = document.getElementById("canvas");
const gl = canvas.getContext("webgl2");

if (!gl) {
  alert("WebGL2 não é suportado neste navegador.");
  throw new Error("WebGL2 não suportado");
}

const vertexShaderSource = `#version 300 es
in vec3 a_position;
in vec3 a_color;
in vec2 a_texcoord;

uniform mat4 u_matrix;
uniform vec3 u_tint;

uniform vec2 u_texScale;
uniform vec2 u_texOffset;

out vec3 v_color;
out vec2 v_texcoord;

void main() {
  gl_Position = u_matrix * vec4(a_position, 1.0);

  v_color = a_color * u_tint;

  // Multiplica e desloca as coordenadas da textura.
  // fract faz a textura repetir mesmo quando passa de 1.0.
  v_texcoord = a_texcoord * u_texScale + u_texOffset;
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

function createPickingProgram(vertexShader, fragmentShader) {
  const program = gl.createProgram();

  gl.attachShader(program, vertexShader);
  gl.attachShader(program, fragmentShader);

  // Faz o a_position usar a mesma posição de atributo
  // usada pelos VAOs já existentes.
  gl.bindAttribLocation(program, positionLocation, "a_position");

  gl.linkProgram(program);

  if (!gl.getProgramParameter(program, gl.LINK_STATUS)) {
    throw new Error(gl.getProgramInfoLog(program));
  }

  return program;
}

const pickingVertexShaderSource = `#version 300 es
in vec3 a_position;

uniform mat4 u_matrix;

void main() {
  gl_Position = u_matrix * vec4(a_position, 1.0);
}
`;

const pickingFragmentShaderSource = `#version 300 es
precision highp float;

uniform vec4 u_idColor;

out vec4 outColor;

void main() {
  outColor = u_idColor;
}
`;

const program = createProgram(
  createShader(gl.VERTEX_SHADER, vertexShaderSource),
  createShader(gl.FRAGMENT_SHADER, fragmentShaderSource),
);

const positionLocation = gl.getAttribLocation(program, "a_position");
const colorLocation = gl.getAttribLocation(program, "a_color");
const matrixLocation = gl.getUniformLocation(program, "u_matrix");
const tintLocation = gl.getUniformLocation(program, "u_tint");
const texcoordLocation = gl.getAttribLocation(program, "a_texcoord");
const diffuseTextureLocation = gl.getUniformLocation(
  program,
  "u_diffuseTexture",
);

const texScaleLocation = gl.getUniformLocation(
  program,
  "u_texScale",
);

const texOffsetLocation = gl.getUniformLocation(
  program,
  "u_texOffset",
);

const pickingProgram = createPickingProgram(
  createShader(gl.VERTEX_SHADER, pickingVertexShaderSource),
  createShader(gl.FRAGMENT_SHADER, pickingFragmentShaderSource),
);

const pickingMatrixLocation = gl.getUniformLocation(
  pickingProgram,
  "u_matrix",
);

const pickingIdColorLocation = gl.getUniformLocation(
  pickingProgram,
  "u_idColor",
);

const positions = [
  // Frente
  -0.5, -0.5,  0.5,   0.5, -0.5,  0.5,  -0.5,  0.5,  0.5,
  -0.5,  0.5,  0.5,   0.5, -0.5,  0.5,   0.5,  0.5,  0.5,

  // Trás
   0.5, -0.5, -0.5,  -0.5, -0.5, -0.5,   0.5,  0.5, -0.5,
   0.5,  0.5, -0.5,  -0.5, -0.5, -0.5,  -0.5,  0.5, -0.5,

  // Esquerda
  -0.5, -0.5, -0.5,  -0.5, -0.5,  0.5,  -0.5,  0.5, -0.5,
  -0.5,  0.5, -0.5,  -0.5, -0.5,  0.5,  -0.5,  0.5,  0.5,

  // Direita
   0.5, -0.5,  0.5,   0.5, -0.5, -0.5,   0.5,  0.5,  0.5,
   0.5,  0.5,  0.5,   0.5, -0.5, -0.5,   0.5,  0.5, -0.5,

  // Topo
  -0.5,  0.5,  0.5,   0.5,  0.5,  0.5,  -0.5,  0.5, -0.5,
  -0.5,  0.5, -0.5,   0.5,  0.5,  0.5,   0.5,  0.5, -0.5,

  // Baixo
  -0.5, -0.5, -0.5,   0.5, -0.5, -0.5,  -0.5, -0.5,  0.5,
  -0.5, -0.5,  0.5,   0.5, -0.5, -0.5,   0.5, -0.5,  0.5,
];

const faceColors = [
  [0.95, 0.30, 0.30],
  [0.25, 0.50, 0.95],
  [0.30, 0.85, 0.45],
  [0.95, 0.75, 0.25],
  [0.75, 0.35, 0.90],
  [0.25, 0.85, 0.85],
];

const colors = [];

for (const faceColor of faceColors) {
  for (let vertex = 0; vertex < 6; vertex += 1) {
    colors.push(...faceColor);
  }
}

const vao = gl.createVertexArray();
gl.bindVertexArray(vao);

const positionBuffer = gl.createBuffer();
gl.bindBuffer(gl.ARRAY_BUFFER, positionBuffer);
gl.bufferData(gl.ARRAY_BUFFER, new Float32Array(positions), gl.STATIC_DRAW);

gl.enableVertexAttribArray(positionLocation);
gl.vertexAttribPointer(positionLocation, 3, gl.FLOAT, false, 0, 0);

const colorBuffer = gl.createBuffer();
gl.bindBuffer(gl.ARRAY_BUFFER, colorBuffer);
gl.bufferData(gl.ARRAY_BUFFER, new Float32Array(colors), gl.STATIC_DRAW);

gl.enableVertexAttribArray(colorLocation);
gl.vertexAttribPointer(colorLocation, 3, gl.FLOAT, false, 0, 0);

const cubeTexcoords = [];

for (let face = 0; face < 6; face += 1) {
  cubeTexcoords.push(
    0, 0,
    1, 0,
    0, 1,

    0, 1,
    1, 0,
    1, 1,
  );
}

const cubeTexcoordBuffer = gl.createBuffer();
gl.bindBuffer(gl.ARRAY_BUFFER, cubeTexcoordBuffer);
gl.bufferData(
  gl.ARRAY_BUFFER,
  new Float32Array(cubeTexcoords),
  gl.STATIC_DRAW,
);

gl.enableVertexAttribArray(texcoordLocation);
gl.vertexAttribPointer(texcoordLocation, 2, gl.FLOAT, false, 0, 0);

gl.bindVertexArray(null);

const cubeGeometry = {
  parts: [
    {
      vao,
      vertexCount: positions.length / 3,
      materialName: null,
    },
  ],
};

const modelDefinitions = [
  {
    id: "stove",
    label: "Fogão",
    file: "models/izakaya/Stove.obj",
    tint: [1, 1, 1],
    defaultTransform: {},
  },
  {
    id: "standingBanner",
    label: "Banner vertical",
    file: "models/izakaya/Standing Banner.obj",
    tint: [1, 1, 1],
    defaultTransform: {},
  },
  {
    id: "lightBox",
    label: "Caixa de luz",
    file: "models/izakaya/LightBox.obj",
    tint: [1, 1, 1],
    defaultTransform: {},
  },
  {
    id: "knife",
    label: "Faca",
    file: "models/izakaya/Knife.obj",
    tint: [1, 1, 1],
    defaultTransform: {},
  },
  {
    id: "doorStep",
    label: "Degrau da porta",
    file: "models/izakaya/DoorStep.obj",
    tint: [1, 1, 1],
    defaultTransform: {},
  },
  {
    id: "counterA",
    label: "Balcão",
    file: "models/izakaya/CounterA.obj",
    tint: [1, 1, 1],
    defaultTransform: {},
  },
  {
    id: "beerCrateGreen",
    label: "Caixa de cerveja",
    file: "models/izakaya/BeerCrate_Green.obj",
    tint: [1, 1, 1],
    defaultTransform: {},
  },
  {
    id: "floorTileSmall",
    label: "Piso pequeno",
    file: "models/izakaya/FloorTile_S.obj",
    tint: [1, 1, 1],
    defaultTransform: {},
  },
  {
    id: "floorTileLarge",
    label: "Piso grande",
    file: "models/izakaya/FloorTile_L.obj",
    tint: [1, 1, 1],
    defaultTransform: {},
  },
  {
    id: "ramen",
    label: "Ramen",
    file: "models/izakaya/Ramen.obj",
    tint: [1, 1, 1],
    defaultTransform: {},
  },
];

const geometries = {
  cube: cubeGeometry,
};

const modelMaterials = {};
const modelMeshes = {};

const modelTextures = {};
const importedFileUrls = new Map();
const importedModelSources = new Map();
const objectCustomTextures = new Map();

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

      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);

      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.REPEAT);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.REPEAT);

      resolve(texture);
    });

    image.addEventListener("error", () => {
      gl.deleteTexture(texture);
      reject(new Error(`Não foi possível carregar a textura: ${url}`));
    });

    image.src = url;
  });
}

async function loadMaterialTextures(materials) {
  const textures = {};

  for (const [materialName, material] of Object.entries(materials)) {
    if (!material.diffuseMapUrl) {
      continue;
    }

    try {
      textures[materialName] = await loadTexture(material.diffuseMapUrl);

    } catch (error) {
      console.warn(error);
    }
  }

  return textures;
}

function clearObjectCustomTexture(objectId) {
  const texture = objectCustomTextures.get(objectId);

  if (texture) {
    gl.deleteTexture(texture);
  }

  objectCustomTextures.delete(objectId);
}

async function loadCustomTextureForObject(object) {
  if (!object.textureOverride?.dataUrl) {
    return;
  }

  try {
    const texture = await loadTexture(object.textureOverride.dataUrl);

    objectCustomTextures.set(object.id, texture);
  } catch (error) {
    console.warn(
      `Não foi possível restaurar a textura de ${object.name}:`,
      error,
    );
  }
}

function getTextureTransform(object) {
  if (!object.textureTransform) {
    object.textureTransform = createDefaultTextureTransform();
  }

  return object.textureTransform;
}

function updateTextureControls() {
  const object = getSelectedObject();

  chooseTextureBtn.disabled = !object;
  resetTextureBtn.disabled = !object;

  if (!object) {
    textureStatus.textContent = "Nenhum objeto selecionado.";

    for (const input of Object.values(texturePropertyInputs)) {
      input.disabled = true;
      input.value = "";
    }

    return;
  }

  const textureTransform = getTextureTransform(object);

  texturePropertyInputs.scaleU.disabled = false;
  texturePropertyInputs.scaleV.disabled = false;
  texturePropertyInputs.offsetU.disabled = false;
  texturePropertyInputs.offsetV.disabled = false;

  texturePropertyInputs.scaleU.value = textureTransform.scaleU;
  texturePropertyInputs.scaleV.value = textureTransform.scaleV;
  texturePropertyInputs.offsetU.value = textureTransform.offsetU;
  texturePropertyInputs.offsetV.value = textureTransform.offsetV;

  if (object.textureOverride) {
    textureStatus.textContent =
      `Textura personalizada: ${object.textureOverride.fileName}`;
  } else {
    textureStatus.textContent = "Usando textura original do modelo.";
  }
}

function updateTextureTransformFromInputs() {
  const object = getSelectedObject();

  if (!object) {
    return;
  }

  const textureTransform = getTextureTransform(object);

  textureTransform.scaleU = Math.max(
    0.01,
    readNumber(
      texturePropertyInputs.scaleU,
      textureTransform.scaleU,
    ),
  );

  textureTransform.scaleV = Math.max(
    0.01,
    readNumber(
      texturePropertyInputs.scaleV,
      textureTransform.scaleV,
    ),
  );

  textureTransform.offsetU = readNumber(
    texturePropertyInputs.offsetU,
    textureTransform.offsetU,
  );

  textureTransform.offsetV = readNumber(
    texturePropertyInputs.offsetV,
    textureTransform.offsetV,
  );

  updateTextureControls();
  drawScene();
}

function createGeometryFromMesh(mesh) {
  const parts = [];

  for (const geometry of mesh.geometries) {
    const positionData = geometry.data.position;

    if (!positionData || positionData.length === 0) {
      continue;
    }

    const meshVao = gl.createVertexArray();
    gl.bindVertexArray(meshVao);

    const meshPositionBuffer = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, meshPositionBuffer);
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

    const vertexCount = positionData.length / 3;

    const meshColors = new Float32Array(vertexCount * 3);
    meshColors.fill(1);

    const meshColorBuffer = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, meshColorBuffer);
    gl.bufferData(gl.ARRAY_BUFFER, meshColors, gl.STATIC_DRAW);

    gl.enableVertexAttribArray(colorLocation);
    gl.vertexAttribPointer(
      colorLocation,
      3,
      gl.FLOAT,
      false,
      0,
      0,
    );

    const texcoordData = geometry.data.texcoord || [];
    const texcoords = texcoordData.length === vertexCount * 2
      ? new Float32Array(texcoordData)
      : new Float32Array(vertexCount * 2);

    const meshTexcoordBuffer = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, meshTexcoordBuffer);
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

    parts.push({
      vao: meshVao,
      vertexCount,
      materialName: geometry.material,
    });
  }

  return { parts };
}

async function loadMtlLibraries(obj, objHref) {
  if (obj.materialLibs.length === 0) {
    return {};
  }

  const materials = {};
  const objUrl = new URL(objHref, window.location.href);

  for (const filename of obj.materialLibs) {
    const mtlUrl = new URL(filename, objUrl);

    const response = await fetch(mtlUrl);

    if (!response.ok) {
      throw new Error(
        `Erro ao carregar material ${filename}: ${response.status}`,
      );
    }

    const parsedMaterials = parseMTL(await response.text());

    for (const material of Object.values(parsedMaterials)) {
      if (material.diffuseMap) {
        material.diffuseMapUrl = new URL(
          material.diffuseMap,
          mtlUrl,
        ).href;
      }
    }

    Object.assign(materials, parsedMaterials);
  }

  return materials;
}

async function loadModel(definition) {
  const response = await fetch(definition.file);

  if (!response.ok) {
    throw new Error(
      `Erro ao carregar ${definition.file}: ${response.status}`,
    );
  }

  const text = await response.text();
  const mesh = parseOBJ(text);
  modelMeshes[definition.id] = mesh;

  if (mesh.positions.length === 0) {
    throw new Error(`${definition.file} não possui vértices.`);
  }

  try {
    modelMaterials[definition.id] = await loadMtlLibraries(
      mesh,
      definition.file,
    );

    modelTextures[definition.id] = await loadMaterialTextures(
      modelMaterials[definition.id],
    );

  } catch (error) {
    console.warn(
      `${definition.label} carregou sem materiais MTL:`,
      error,
    );

    modelMaterials[definition.id] = {};
  }

  geometries[definition.id] = createGeometryFromMesh(mesh);

}

async function loadAvailableModels() {
  const results = await Promise.allSettled(
    modelDefinitions.map((definition) => loadModel(definition)),
  );

  for (const [index, result] of results.entries()) {
    if (result.status === "rejected") {
      console.error(
        `Falha ao carregar ${modelDefinitions[index].label}:`,
        result.reason,
      );
    }
  }

  renderModelCatalog();
  drawScene();
}

function getImportedFileUrl(file) {
  if (!importedFileUrls.has(file)) {
    importedFileUrls.set(file, URL.createObjectURL(file));
  }

  return importedFileUrls.get(file);
}

async function createImportedModelSource(
  modelId,
  label,
  objFile,
  objText,
  mesh,
  files,
) {
  const mtlFiles = {};
  const textureFiles = {};

  // Guarda o conteúdo dos arquivos MTL selecionados.
  for (const materialLibraryName of mesh.materialLibs) {
    const mtlFile = findImportedFile(files, materialLibraryName);

    if (!mtlFile) {
      continue;
    }

    const mtlFileName = getBaseFileName(mtlFile.name);

    mtlFiles[mtlFileName] = await mtlFile.text();
  }

  // Lê cada MTL para descobrir quais imagens ele usa.
  for (const mtlText of Object.values(mtlFiles)) {
    const materials = parseMTL(mtlText);

    for (const material of Object.values(materials)) {
      if (!material.diffuseMap) {
        continue;
      }

      const textureFile = findImportedFile(
        files,
        material.diffuseMap,
      );

      if (!textureFile) {
        continue;
      }

      const textureFileName = getBaseFileName(textureFile.name);

      // Evita salvar a mesma imagem duas vezes.
      if (textureFiles[textureFileName]) {
        continue;
      }

      textureFiles[textureFileName] = {
        fileName: textureFileName,
        dataUrl: await readImageFileAsDataUrl(textureFile),
      };
    }
  }

  return {
    id: modelId,
    label,
    objFileName: getBaseFileName(objFile.name),
    objText,
    mtlFiles,
    textureFiles,
    defaultTransform: {},
  };
}

function serializeImportedModelSource(source) {
  const textureFiles = {};

  for (const [fileName, texture] of Object.entries(
    source.textureFiles || {},
  )) {
    textureFiles[fileName] = {
      fileName: texture.fileName,
      dataUrl: texture.dataUrl,
    };
  }

  return {
    id: source.id,
    label: source.label,
    objFileName: source.objFileName,
    objText: source.objText,
    mtlFiles: { ...(source.mtlFiles || {}) },
    textureFiles,
    defaultTransform: {
      ...(source.defaultTransform || {}),
    },
  };
}

function findStoredTextureData(textureFiles, referencedFileName) {
  const wantedName = getBaseFileName(
    referencedFileName,
  ).toLowerCase();

  return Object.values(textureFiles || {}).find((texture) =>
    getBaseFileName(texture.fileName).toLowerCase() === wantedName,
  );
}

async function restoreImportedModelSource(source) {
  if (
    !source ||
    typeof source.id !== "string" ||
    typeof source.objText !== "string"
  ) {
    throw new Error("Modelo importado inválido no JSON.");
  }

  const mesh = parseOBJ(source.objText);

  if (mesh.positions.length === 0) {
    throw new Error(
      `O modelo importado ${source.label} não possui vértices.`,
    );
  }

  // Aplica novamente o ajuste automático de tamanho e centralização.
  normalizeImportedMesh(mesh);

  const materials = {};

  for (const mtlText of Object.values(source.mtlFiles || {})) {
    Object.assign(materials, parseMTL(mtlText));
  }

  // Reconecta as imagens guardadas no JSON aos materiais.
  for (const material of Object.values(materials)) {
    if (!material.diffuseMap) {
      continue;
    }

    const storedTexture = findStoredTextureData(
      source.textureFiles,
      material.diffuseMap,
    );

    if (storedTexture?.dataUrl) {
      material.diffuseMapUrl = storedTexture.dataUrl;
    }
  }

  const textures = await loadMaterialTextures(materials);

  geometries[source.id] = createGeometryFromMesh(mesh);
  modelMeshes[source.id] = mesh;
  modelMaterials[source.id] = materials;
  modelTextures[source.id] = textures;

  const existingDefinition = modelDefinitions.find(
    (model) => model.id === source.id,
  );

  if (existingDefinition) {
    existingDefinition.label = source.label || existingDefinition.label;
    existingDefinition.file = null;
    existingDefinition.tint = [1, 1, 1];
    existingDefinition.defaultTransform = {
      ...(source.defaultTransform || {}),
    };
    existingDefinition.imported = true;
  } else {
    modelDefinitions.push({
      id: source.id,
      label: source.label || "Modelo importado",
      file: null,
      tint: [1, 1, 1],
      defaultTransform: {
        ...(source.defaultTransform || {}),
      },
      imported: true,
    });
  }

  importedModelSources.set(
    source.id,
    serializeImportedModelSource(source),
  );

}

function createImportedModelId(fileName) {
  const cleanName = removeFileExtension(fileName)
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");

  const baseId = `importado-${cleanName || "modelo"}`;

  let modelId = baseId;
  let counter = 2;

  while (modelDefinitions.some((model) => model.id === modelId)) {
    modelId = `${baseId}-${counter}`;
    counter += 1;
  }

  return modelId;
}

function normalizeImportedMesh(mesh) {
  let minX = Infinity;
  let minY = Infinity;
  let minZ = Infinity;

  let maxX = -Infinity;
  let maxY = -Infinity;
  let maxZ = -Infinity;

  for (const geometry of mesh.geometries) {
    const positionData = geometry.data.position;

    if (!positionData) {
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
  }

  if (!Number.isFinite(minX)) {
    return;
  }

  const centerX = (minX + maxX) / 2;
  const centerY = (minY + maxY) / 2;
  const centerZ = (minZ + maxZ) / 2;

  const largestDimension = Math.max(
    maxX - minX,
    maxY - minY,
    maxZ - minZ,
  );

  const scale = largestDimension > 0
    ? 1.5 / largestDimension
    : 1;

  for (const geometry of mesh.geometries) {
    const positionData = geometry.data.position;

    if (!positionData) {
      continue;
    }

    for (let index = 0; index < positionData.length; index += 3) {
      positionData[index] =
        (positionData[index] - centerX) * scale;

      positionData[index + 1] =
        (positionData[index + 1] - centerY) * scale;

      positionData[index + 2] =
        (positionData[index + 2] - centerZ) * scale;
    }
  }

  const normalizedPositions = [];

  for (const geometry of mesh.geometries) {
    normalizedPositions.push(...geometry.data.position);
  }

  mesh.positions = new Float32Array(normalizedPositions);
}

async function loadImportedMaterials(mesh, files) {
  const materials = {};

  for (const materialLibraryName of mesh.materialLibs) {
    const mtlFile = findImportedFile(
      files,
      materialLibraryName,
    );

    if (!mtlFile) {
      console.warn(
        `MTL não selecionado: ${materialLibraryName}`,
      );
      continue;
    }

    const mtlText = await mtlFile.text();
    const parsedMaterials = parseMTL(mtlText);

    for (const material of Object.values(parsedMaterials)) {
      if (!material.diffuseMap) {
        continue;
      }

      const textureFile = findImportedFile(
        files,
        material.diffuseMap,
      );

      if (!textureFile) {
        console.warn(
          `Textura não selecionada: ${material.diffuseMap}`,
        );
        continue;
      }

      material.diffuseMapUrl = getImportedFileUrl(textureFile);
    }

    Object.assign(materials, parsedMaterials);
  }

  return materials;
}

async function importModelFromFiles(fileList) {
  const files = Array.from(fileList);

  const objFiles = files.filter(
    (file) => getFileExtension(file.name) === "obj",
  );

  if (objFiles.length === 0) {
    alert("Selecione pelo menos um arquivo .obj.");
    return;
  }

  if (objFiles.length > 1) {
    alert("Selecione apenas um OBJ por importação.");
    return;
  }

  const objFile = objFiles[0];

  importModelBtn.disabled = true;
  importStatus.textContent = `Importando ${objFile.name}...`;

  try {
    const objText = await objFile.text();
    const mesh = parseOBJ(objText);

    if (mesh.positions.length === 0) {
      throw new Error("O OBJ não possui vértices válidos.");
    }

    const modelId = createImportedModelId(objFile.name);

    const label = `Importado: ${removeFileExtension(
      objFile.name,
    )}`;

    // Cria uma cópia persistente dos arquivos importados.
    const source = await createImportedModelSource(
      modelId,
      label,
      objFile,
      objText,
      mesh,
      files,
    );

    // Centraliza e reduz/aumenta o modelo para caber na cena.
    normalizeImportedMesh(mesh);

    const materials = await loadImportedMaterials(mesh, files);
    const textures = await loadMaterialTextures(materials);

    geometries[modelId] = createGeometryFromMesh(mesh);
    modelMeshes[modelId] = mesh;
    modelMaterials[modelId] = materials;
    modelTextures[modelId] = textures;

    // Guarda OBJ, MTL e imagens em memória para salvar no JSON.
    importedModelSources.set(modelId, source);

    const definition = {
      id: modelId,
      label,
      file: null,
      tint: [1, 1, 1],
      defaultTransform: {},
      imported: true,
    };

    modelDefinitions.push(definition);

    renderModelCatalog();

    previewModelId = modelId;
    showModelPreview(modelId);

    const importedObject = createModelInstance(modelId);

    if (importedObject) {
      sceneObjects.push(importedObject);
      selectedObjectId = importedObject.id;

      updateSceneList();
      updateInputsFromSelectedObject();
      drawScene();
    }

    const materialCount = Object.keys(materials).length;

    importStatus.textContent =
      `${objFile.name} importado com sucesso. ` +
      `${materialCount} material(is) encontrado(s).`;
  } catch (error) {
    console.error(error);

    importStatus.textContent =
      `Não foi possível importar ${objFile.name}.`;

    alert(`Erro ao importar modelo: ${error.message}`);
  } finally {
    importModelBtn.disabled = false;
    importModelInput.value = "";
  }
}

function transformForNewCube(index) {
  const positionsForNewCubes = [
    [0, 0, -4],
    [1.5, 0, -4],
    [-1.5, 0, -4],
    [0, 1.5, -4],
    [0, -1.5, -4],
  ];

  const position = positionsForNewCubes[index % positionsForNewCubes.length];

  return {
    x: position[0],
    y: position[1],
    z: position[2] - Math.floor(index / positionsForNewCubes.length),
    rotationX: 25,
    rotationY: 35,
    rotationZ: 0,
    scaleX: 1,
    scaleY: 1,
    scaleZ: 1,
  };
}

const tints = [
  [1, 1, 1],
  [1, 0.75, 0.75],
  [0.75, 0.85, 1],
  [0.75, 1, 0.75],
  [1, 0.9, 0.65],
];

let nextObjectId = 1;

function createDefaultTextureTransform() {
  return {
    scaleU: 1,
    scaleV: 1,
    offsetU: 0,
    offsetV: 0,
  };
}

function createCube(index) {
  const objectNumber = nextObjectId;
  nextObjectId += 1;

  return {
    id: objectNumber,
    name: `Cubo ${objectNumber}`,
    modelType: "cube",
    parentId: null,
    tint: tints[(objectNumber - 1) % tints.length],
    textureOverride: null,
    textureTransform: createDefaultTextureTransform(),
    transform: transformForNewCube(index),
    animation: {
    enabled: false,
    targetX: 0,
    targetY: 0,
    targetZ: -4,
    speed: 1,
    },
  };
}

function createModelInstance(modelType) {
  const definition = modelDefinitions.find(
    (model) => model.id === modelType,
  );

  if (!definition || !geometries[modelType]) {
    return null;
  }

  const objectNumber = nextObjectId;
  nextObjectId += 1;

  return {
    id: objectNumber,
    name: `${definition.label} ${objectNumber}`,
    modelType,
    textureOverride: null,
    textureTransform: createDefaultTextureTransform(),
    parentId: null,
    tint: [...definition.tint],
    animation: {
    enabled: false,
    targetX: 0,
    targetY: 0,
    targetZ: -4,
    speed: 1,
    },

    // Todo modelo do catálogo nasce no centro da cena.
    transform: {
      x: 0,
      y: 0,
      z: -4,

      rotationX: 25,
      rotationY: 35,
      rotationZ: 0,

      scaleX: 1,
      scaleY: 1,
      scaleZ: 1,

      ...definition.defaultTransform,
    },
  };
}

const sceneObjects = [createCube(0)];
let selectedObjectId = sceneObjects[0].id;

const sceneList = document.getElementById("sceneList");
const addCubeBtn = document.getElementById("addCubeBtn");
const deleteBtn = document.getElementById("deleteBtn");

const modelCatalogElement = document.getElementById("modelCatalog");
const importModelBtn = document.getElementById("importModelBtn");
const importModelInput = document.getElementById("importModelInput");
const importStatus = document.getElementById("importStatus");
const modelPreviewCanvas = document.getElementById("modelPreview");
const previewModelName = document.getElementById("previewModelName");

const parentSelect = document.getElementById("parentSelect");
const toggleAnimationBtn = document.getElementById("toggleAnimationBtn");

const chooseTextureBtn = document.getElementById("chooseTextureBtn");
const resetTextureBtn = document.getElementById("resetTextureBtn");
const textureInput = document.getElementById("textureInput");
const textureStatus = document.getElementById("textureStatus");

const texturePropertyInputs = {
  scaleU: document.getElementById("texScaleU"),
  scaleV: document.getElementById("texScaleV"),
  offsetU: document.getElementById("texOffsetU"),
  offsetV: document.getElementById("texOffsetV"),
};

const resetCameraBtn = document.getElementById("resetCameraBtn");

const cameraInputs = {
  x: document.getElementById("cameraX"),
  y: document.getElementById("cameraY"),
  z: document.getElementById("cameraZ"),
  pitch: document.getElementById("cameraPitch"),
  yaw: document.getElementById("cameraYaw"),
};

const camera = {
  x: 0,
  y: 0,
  z: 0,
  pitch: 0,
  yaw: 0,
};

const previewRenderer = createModelPreviewRenderer(modelPreviewCanvas);

let previewModelId = modelDefinitions[0]?.id ?? null;

const saveBtn = document.getElementById("saveBtn");
const loadBtn = document.getElementById("loadBtn");
const loadInput = document.getElementById("loadInput");

const inputs = {
  posX: document.getElementById("posX"),
  posY: document.getElementById("posY"),
  posZ: document.getElementById("posZ"),

  rotX: document.getElementById("rotX"),
  rotY: document.getElementById("rotY"),
  rotZ: document.getElementById("rotZ"),

  scaleX: document.getElementById("scaleX"),
  scaleY: document.getElementById("scaleY"),
  scaleZ: document.getElementById("scaleZ"),

  targetX: document.getElementById("targetX"),
  targetY: document.getElementById("targetY"),
  targetZ: document.getElementById("targetZ"),
  speed: document.getElementById("speed"),
};

function getSelectedObject() {
  return sceneObjects.find((object) => object.id === selectedObjectId);
}

function buildChildrenMap() {
  const childrenByParentId = new Map();

  for (const object of sceneObjects) {
    if (object.parentId == null) {
      continue;
    }

    if (!childrenByParentId.has(object.parentId)) {
      childrenByParentId.set(object.parentId, []);
    }

    childrenByParentId.get(object.parentId).push(object);
  }

  return childrenByParentId;
}

function getHierarchyOrder() {
  const objectsById = new Map(
    sceneObjects.map((object) => [object.id, object]),
  );

  const childrenByParentId = buildChildrenMap();
  const orderedObjects = [];
  const visitedIds = new Set();

  function visit(object, depth) {
    if (visitedIds.has(object.id)) {
      return;
    }

    visitedIds.add(object.id);
    orderedObjects.push({ object, depth });

    const children = childrenByParentId.get(object.id) || [];

    for (const child of children) {
      visit(child, depth + 1);
    }
  }

  for (const object of sceneObjects) {
    const parentExists = objectsById.has(object.parentId);

    if (object.parentId == null || !parentExists) {
      visit(object, 0);
    }
  }

  // Segurança para JSONs antigos ou malformados.
  for (const object of sceneObjects) {
    visit(object, 0);
  }

  return orderedObjects;
}

function getDescendantIds(parentId) {
  const childrenByParentId = buildChildrenMap();
  const descendantIds = new Set();

  function visit(id) {
    const children = childrenByParentId.get(id) || [];

    for (const child of children) {
      if (descendantIds.has(child.id)) {
        continue;
      }

      descendantIds.add(child.id);
      visit(child.id);
    }
  }

  visit(parentId);

  return descendantIds;
}

function updateParentSelect() {
  const selectedObject = getSelectedObject();

  parentSelect.replaceChildren();
  parentSelect.disabled = !selectedObject;

  const rootOption = document.createElement("option");
  rootOption.value = "";
  rootOption.textContent = "Sem pai (objeto raiz)";
  rootOption.selected = !selectedObject || selectedObject.parentId == null;

  parentSelect.appendChild(rootOption);

  if (!selectedObject) {
    return;
  }

  const descendantIds = getDescendantIds(selectedObject.id);

  for (const { object, depth } of getHierarchyOrder()) {
    if (
      object.id === selectedObject.id ||
      descendantIds.has(object.id)
    ) {
      continue;
    }

    const option = document.createElement("option");

    option.value = object.id;
    option.textContent = `${"↳ ".repeat(depth)}${object.name}`;
    option.selected = selectedObject.parentId === object.id;

    parentSelect.appendChild(option);
  }
}

function updateSceneList() {
  sceneList.replaceChildren();

  for (const { object, depth } of getHierarchyOrder()) {
    const option = document.createElement("option");

    option.value = object.id;
    option.textContent = `${"↳ ".repeat(depth)}${object.name}`;
    option.selected = object.id === selectedObjectId;

    sceneList.appendChild(option);
  }
}

function updateInputsFromSelectedObject() {
  const object = getSelectedObject();
  const disabled = !object;

  for (const input of Object.values(inputs)) {
    input.disabled = disabled;
  }

  deleteBtn.disabled = disabled;
  toggleAnimationBtn.disabled = disabled;

  if (!object) {
    for (const input of Object.values(inputs)) {
      input.value = "";
    }

    toggleAnimationBtn.textContent = "Iniciar animação";

    updateParentSelect();
    updateTextureControls();
    return;
  }

  const { transform, animation } = object;

  inputs.posX.value = transform.x;
  inputs.posY.value = transform.y;
  inputs.posZ.value = transform.z;

  inputs.rotX.value = transform.rotationX;
  inputs.rotY.value = transform.rotationY;
  inputs.rotZ.value = transform.rotationZ;

  inputs.scaleX.value = transform.scaleX;
  inputs.scaleY.value = transform.scaleY;
  inputs.scaleZ.value = transform.scaleZ;

  inputs.targetX.value = animation.targetX;
  inputs.targetY.value = animation.targetY;
  inputs.targetZ.value = animation.targetZ;
  inputs.speed.value = animation.speed;

  toggleAnimationBtn.textContent = animation.enabled
    ? "Parar animação"
    : "Iniciar animação";

  updateParentSelect();
  updateTextureControls();
}

function updateAnimationFromInputs() {
  const object = getSelectedObject();

  if (!object) {
    return;
  }

  object.animation.targetX = readNumber(
    inputs.targetX,
    object.animation.targetX,
  );

  object.animation.targetY = readNumber(
    inputs.targetY,
    object.animation.targetY,
  );

  object.animation.targetZ = readNumber(
    inputs.targetZ,
    object.animation.targetZ,
  );

  object.animation.speed = Math.max(
    0,
    readNumber(inputs.speed, object.animation.speed),
  );
}

function syncSelectedTransformInputs() {
  const object = getSelectedObject();

  if (!object) {
    return;
  }

  inputs.posX.value = object.transform.x;
  inputs.posY.value = object.transform.y;
  inputs.posZ.value = object.transform.z;

  toggleAnimationBtn.textContent = object.animation.enabled
    ? "Parar animação"
    : "Iniciar animação";
}

function readNumber(input, fallback) {
  const value = Number(input.value);
  return Number.isFinite(value) ? value : fallback;
}

function updateCameraInputs() {
  cameraInputs.x.value = camera.x;
  cameraInputs.y.value = camera.y;
  cameraInputs.z.value = camera.z;
  cameraInputs.pitch.value = camera.pitch;
  cameraInputs.yaw.value = camera.yaw;
}

function updateCameraFromInputs() {
  camera.x = readNumber(cameraInputs.x, camera.x);
  camera.y = readNumber(cameraInputs.y, camera.y);
  camera.z = readNumber(cameraInputs.z, camera.z);
  camera.pitch = readNumber(cameraInputs.pitch, camera.pitch);
  camera.yaw = readNumber(cameraInputs.yaw, camera.yaw);

  drawScene();
}

function resetCamera() {
  camera.x = 0;
  camera.y = 0;
  camera.z = 0;
  camera.pitch = 0;
  camera.yaw = 0;

  updateCameraInputs();
  drawScene();
}

function createViewMatrix() {
  let view = m4.rotationX(degreesToRadians(-camera.pitch));

  view = m4.multiply(
    view,
    m4.rotationY(degreesToRadians(-camera.yaw)),
  );

  view = m4.multiply(
    view,
    m4.translation(-camera.x, -camera.y, -camera.z),
  );

  return view;
}

function updateSelectedObjectFromInputs() {
  const object = getSelectedObject();

  if (!object) {
    return;
  }

  const { transform } = object;

  transform.x = readNumber(inputs.posX, transform.x);
  transform.y = readNumber(inputs.posY, transform.y);
  transform.z = readNumber(inputs.posZ, transform.z);

  transform.rotationX = readNumber(inputs.rotX, transform.rotationX);
  transform.rotationY = readNumber(inputs.rotY, transform.rotationY);
  transform.rotationZ = readNumber(inputs.rotZ, transform.rotationZ);

  transform.scaleX = readNumber(inputs.scaleX, transform.scaleX);
  transform.scaleY = readNumber(inputs.scaleY, transform.scaleY);
  transform.scaleZ = readNumber(inputs.scaleZ, transform.scaleZ);

  drawScene();
}

sceneList.addEventListener("change", () => {
  selectedObjectId = Number(sceneList.value);

  updateInputsFromSelectedObject();
  drawScene();
});

parentSelect.addEventListener("change", () => {
  const object = getSelectedObject();

  if (!object) {
    return;
  }

  object.parentId = parentSelect.value === ""
    ? null
    : Number(parentSelect.value);

  updateSceneList();
  updateParentSelect();
  drawScene();
});

addCubeBtn.addEventListener("click", () => {
  const cube = createCube(sceneObjects.length);

  sceneObjects.push(cube);
  selectedObjectId = cube.id;

  updateSceneList();
  updateInputsFromSelectedObject();
  drawScene();
});

function showModelPreview(modelId) {
  const definition = modelDefinitions.find(
    (model) => model.id === modelId,
  );

  if (!definition || !modelMeshes[modelId] || !previewRenderer) {
    return;
  }

  previewModelId = modelId;

  previewModelName.textContent = `Prévia 3D: ${definition.label}`;

  previewRenderer.render(
    modelId,
    modelMeshes[modelId],
    modelMaterials[modelId] || {},
  );
}

function renderModelCatalog() {
  modelCatalogElement.replaceChildren();

  for (const definition of modelDefinitions) {
    const button = document.createElement("button");

    button.type = "button";
    button.className = "model-card";
    button.textContent = definition.label;
    button.disabled = !geometries[definition.id];

    button.addEventListener("mouseenter", () => {
      showModelPreview(definition.id);
    });

    button.addEventListener("focus", () => {
      showModelPreview(definition.id);
    });

    button.addEventListener("click", () => {
      showModelPreview(definition.id);

      const object = createModelInstance(definition.id);

      if (!object) {
        return;
      }

      sceneObjects.push(object);
      selectedObjectId = object.id;

      updateSceneList();
      updateInputsFromSelectedObject();
      drawScene();
    });

    modelCatalogElement.appendChild(button);
  }
}

deleteBtn.addEventListener("click", () => {
  const deletedObjectId = selectedObjectId;

  const index = sceneObjects.findIndex(
    (object) => object.id === deletedObjectId,
  );

  if (index === -1) {
    return;
  }

  // Filhos do objeto apagado viram objetos raiz.
  for (const object of sceneObjects) {
    if (object.parentId === deletedObjectId) {
      object.parentId = null;
    }
  }

  sceneObjects.splice(index, 1);
  clearObjectCustomTexture(deletedObjectId);

  const nextSelectedObject = sceneObjects[Math.max(0, index - 1)];
  selectedObjectId = nextSelectedObject ? nextSelectedObject.id : null;

  updateSceneList();
  updateInputsFromSelectedObject();
  drawScene();
});

function createSceneData() {
  // Guarda somente os modelos importados que realmente estão na cena.
  const usedModelTypes = new Set(
    sceneObjects.map((object) => object.modelType),
  );

  const importedModels = Array.from(
    importedModelSources.values(),
  )
    .filter((source) => usedModelTypes.has(source.id))
    .map((source) => serializeImportedModelSource(source));

  return {
    version: 2,
    selectedObjectId,

    camera: {
      ...camera,
    },

    importedModels,

    objects: sceneObjects.map((object) => ({
      id: object.id,
      name: object.name,
      modelType: object.modelType,
      parentId: object.parentId,
      tint: [...object.tint],

      textureOverride: object.textureOverride
        ? { ...object.textureOverride }
        : null,

      textureTransform: {
        ...getTextureTransform(object),
      },

      transform: {
        ...object.transform,
      },

      animation: {
        ...object.animation,
      },
    })),
  };
}

function saveScene() {
  const sceneData = createSceneData();

  const json = JSON.stringify(sceneData, null, 2);
  const blob = new Blob([json], { type: "application/json" });

  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");

  link.href = url;
  link.download = "minha-cena.json";

  document.body.appendChild(link);
  link.click();
  link.remove();

  URL.revokeObjectURL(url);
}

function finiteNumber(value, fallback) {
  const number = Number(value);
  return Number.isFinite(number) ? number : fallback;
}

function normalizeParentId(value) {
  const id = Number(value);

  return Number.isInteger(id) && id > 0
    ? id
    : null;
}

function normalizeTextureOverride(rawTextureOverride) {
  if (
    !rawTextureOverride ||
    typeof rawTextureOverride.dataUrl !== "string" ||
    !rawTextureOverride.dataUrl.startsWith("data:image/")
  ) {
    return null;
  }

  return {
    fileName: typeof rawTextureOverride.fileName === "string"
      ? rawTextureOverride.fileName
      : "textura-personalizada",
    dataUrl: rawTextureOverride.dataUrl,
  };
}

function normalizeTextureTransform(rawTextureTransform) {
  const value = rawTextureTransform || {};

  return {
    scaleU: Math.max(
      0.01,
      finiteNumber(value.scaleU, 1),
    ),

    scaleV: Math.max(
      0.01,
      finiteNumber(value.scaleV, 1),
    ),

    offsetU: finiteNumber(value.offsetU, 0),
    offsetV: finiteNumber(value.offsetV, 0),
  };
}

function normalizeLoadedObject(rawObject, index, usedIds) {
  let id = Math.trunc(finiteNumber(rawObject.id, index + 1));

  if (id < 1) {
    id = index + 1;
  }

  while (usedIds.has(id)) {
    id += 1;
  }

  usedIds.add(id);

  const rawTransform = rawObject.transform || {};

  const tint = Array.isArray(rawObject.tint) && rawObject.tint.length === 3
    ? rawObject.tint.map((value) => Math.max(0, Math.min(1, finiteNumber(value, 1))))
    : [1, 1, 1];

  const rawAnimation = rawObject.animation || {};

  return {
    id,
    name: typeof rawObject.name === "string"
      ? rawObject.name
      : `Cubo ${id}`,
    modelType: modelDefinitions.some(
        (model) => model.id === rawObject.modelType,
        )
        ? rawObject.modelType
        : "cube",
    tint,
    textureOverride: normalizeTextureOverride(rawObject.textureOverride),
    textureTransform: normalizeTextureTransform(
      rawObject.textureTransform,
    ),
    parentId: normalizeParentId(rawObject.parentId),
    transform: {
      x: finiteNumber(rawTransform.x, 0),
      y: finiteNumber(rawTransform.y, 0),
      z: finiteNumber(rawTransform.z, -4),

      rotationX: finiteNumber(rawTransform.rotationX, 25),
      rotationY: finiteNumber(rawTransform.rotationY, 35),
      rotationZ: finiteNumber(rawTransform.rotationZ, 0),

      scaleX: finiteNumber(rawTransform.scaleX, 1),
      scaleY: finiteNumber(rawTransform.scaleY, 1),
      scaleZ: finiteNumber(rawTransform.scaleZ, 1),
      
    },
    animation: {
        enabled: Boolean(rawAnimation.enabled),

        targetX: finiteNumber(rawAnimation.targetX, 0),
        targetY: finiteNumber(rawAnimation.targetY, 0),
        targetZ: finiteNumber(rawAnimation.targetZ, -4),

        speed: Math.max(0, finiteNumber(rawAnimation.speed, 1)),
    },
  };
}

function sanitizeSceneHierarchy() {
  const objectsById = new Map(
    sceneObjects.map((object) => [object.id, object]),
  );

  for (const object of sceneObjects) {
    if (
      object.parentId === object.id ||
      !objectsById.has(object.parentId)
    ) {
      object.parentId = null;
    }
  }

  for (const object of sceneObjects) {
    const seenIds = new Set([object.id]);
    let currentObject = object;

    while (currentObject.parentId != null) {
      const parent = objectsById.get(currentObject.parentId);

      if (!parent || seenIds.has(parent.id)) {
        object.parentId = null;
        break;
      }

      seenIds.add(parent.id);
      currentObject = parent;
    }
  }
}

async function loadScene(file) {
  const text = await file.text();
  const sceneData = JSON.parse(text);

  if (!Array.isArray(sceneData.objects)) {
    throw new Error(
      "Este arquivo JSON não possui uma lista válida de objetos.",
    );
  }

  // Primeiro restaura todos os modelos importados.
  // Isso precisa acontecer antes de restaurar os objetos da cena.
  const importedModels = Array.isArray(sceneData.importedModels)
    ? sceneData.importedModels
    : [];

  for (const importedSource of importedModels) {
    await restoreImportedModelSource(importedSource);
  }

  renderModelCatalog();

  const usedIds = new Set();

  const loadedObjects = sceneData.objects.map((object, index) =>
    normalizeLoadedObject(object, index, usedIds),
  );

  // Limpa texturas personalizadas da cena anterior.
  for (const texture of objectCustomTextures.values()) {
    gl.deleteTexture(texture);
  }

  objectCustomTextures.clear();

  sceneObjects.splice(
    0,
    sceneObjects.length,
    ...loadedObjects,
  );

  // Restaura texturas personalizadas escolhidas pelo usuário.
  await Promise.all(
    sceneObjects.map((object) =>
      loadCustomTextureForObject(object),
    ),
  );

  sanitizeSceneHierarchy();

  nextObjectId = sceneObjects.length > 0
    ? Math.max(
      ...sceneObjects.map((object) => object.id),
    ) + 1
    : 1;

  const requestedId = Number(sceneData.selectedObjectId);

  selectedObjectId = sceneObjects.some(
    (object) => object.id === requestedId,
  )
    ? requestedId
    : sceneObjects[0]?.id ?? null;

  const savedCamera = sceneData.camera || {};

  camera.x = finiteNumber(savedCamera.x, 0);
  camera.y = finiteNumber(savedCamera.y, 0);
  camera.z = finiteNumber(savedCamera.z, 0);
  camera.pitch = finiteNumber(savedCamera.pitch, 0);
  camera.yaw = finiteNumber(savedCamera.yaw, 0);

  updateCameraInputs();
  updateSceneList();
  updateInputsFromSelectedObject();
  drawScene();

  if (previewModelId && modelMeshes[previewModelId]) {
    showModelPreview(previewModelId);
  }
}

saveBtn.addEventListener("click", saveScene);

loadBtn.addEventListener("click", () => {
  loadInput.click();
});

loadInput.addEventListener("change", async () => {
  const file = loadInput.files[0];

  if (!file) {
    return;
  }

  try {
    await loadScene(file);
    alert("Cena carregada com sucesso.");
  } catch (error) {
    console.error(error);
    alert("Não foi possível carregar esse arquivo JSON.");
  } finally {
    loadInput.value = "";
  }
});

const transformInputs = [
  inputs.posX,
  inputs.posY,
  inputs.posZ,

  inputs.rotX,
  inputs.rotY,
  inputs.rotZ,

  inputs.scaleX,
  inputs.scaleY,
  inputs.scaleZ,
];

for (const input of transformInputs) {
  input.addEventListener("input", updateSelectedObjectFromInputs);
}

const animationInputs = [
  inputs.targetX,
  inputs.targetY,
  inputs.targetZ,
  inputs.speed,
];

for (const input of animationInputs) {
  input.addEventListener("input", updateAnimationFromInputs);
}

toggleAnimationBtn.addEventListener("click", () => {
  const object = getSelectedObject();

  if (!object) {
    return;
  }

  updateAnimationFromInputs();

  object.animation.enabled = !object.animation.enabled;

  toggleAnimationBtn.textContent = object.animation.enabled
    ? "Parar animação"
    : "Iniciar animação";
});

for (const input of Object.values(texturePropertyInputs)) {
  input.addEventListener("input", updateTextureTransformFromInputs);
}

chooseTextureBtn.addEventListener("click", () => {
  if (!getSelectedObject()) {
    return;
  }

  textureInput.value = "";
  textureInput.click();
});

resetTextureBtn.addEventListener("click", () => {
  const object = getSelectedObject();

  if (!object) {
    return;
  }

  clearObjectCustomTexture(object.id);

  object.textureOverride = null;
  object.textureTransform = createDefaultTextureTransform();

  updateTextureControls();
  drawScene();
});

textureInput.addEventListener("change", async () => {
  const file = textureInput.files[0];
  const object = getSelectedObject();

  if (!file || !object) {
    return;
  }

  if (!isSupportedImageFile(file)) {
    alert("Escolha uma imagem PNG, JPG ou WEBP.");
    textureInput.value = "";
    return;
  }

  try {
    const dataUrl = await readImageFileAsDataUrl(file);

    clearObjectCustomTexture(object.id);

    object.textureOverride = {
      fileName: file.name,
      dataUrl,
    };

    await loadCustomTextureForObject(object);

    updateTextureControls();
    drawScene();
  } catch (error) {            
    console.error(error);
    alert("Não foi possível aplicar essa textura.");
  } finally {
    textureInput.value = "";
  }
});

for (const input of Object.values(cameraInputs)) {
  input.addEventListener("input", updateCameraFromInputs);
}

resetCameraBtn.addEventListener("click", resetCamera);

function resizeCanvasToDisplaySize() {
  const pixelRatio = window.devicePixelRatio || 1;
  const width = Math.round(canvas.clientWidth * pixelRatio);
  const height = Math.round(canvas.clientHeight * pixelRatio);

  if (canvas.width !== width || canvas.height !== height) {
    canvas.width = width;
    canvas.height = height;
  }
}

importModelBtn.addEventListener("click", () => {
  importModelInput.value = "";
  importModelInput.click();
});

importModelInput.addEventListener("change", async () => {
  if (importModelInput.files.length === 0) {
    return;
  }

  await importModelFromFiles(importModelInput.files);
});

function createModelMatrix(transform) {
  let matrix = m4.translation(transform.x, transform.y, transform.z);

  matrix = m4.multiply(
    matrix,
    m4.rotationZ(degreesToRadians(transform.rotationZ)),
  );

  matrix = m4.multiply(
    matrix,
    m4.rotationY(degreesToRadians(transform.rotationY)),
  );

  matrix = m4.multiply(
    matrix,
    m4.rotationX(degreesToRadians(transform.rotationX)),
  );

  matrix = m4.multiply(
    matrix,
    m4.scaling(transform.scaleX, transform.scaleY, transform.scaleZ),
  );

  return matrix;
}

function computeWorldMatrices() {
  const objectsById = new Map(
    sceneObjects.map((object) => [object.id, object]),
  );

  const worldMatrices = new Map();

  function computeWorldMatrix(object, path = new Set()) {
    if (worldMatrices.has(object.id)) {
      return worldMatrices.get(object.id);
    }

    const localMatrix = createModelMatrix(object.transform);
    const parent = objectsById.get(object.parentId);

    let worldMatrix = localMatrix;

    if (parent && !path.has(parent.id)) {
      const nextPath = new Set(path);
      nextPath.add(object.id);

      const parentWorldMatrix = computeWorldMatrix(parent, nextPath);

      worldMatrix = m4.multiply(parentWorldMatrix, localMatrix);
    }

    worldMatrices.set(object.id, worldMatrix);

    return worldMatrix;
  }

  for (const object of sceneObjects) {
    computeWorldMatrix(object);
  }

  return worldMatrices;
}

function objectIdToColor(id) {
  return [
    (id & 0xFF) / 255,
    ((id >> 8) & 0xFF) / 255,
    ((id >> 16) & 0xFF) / 255,
    1,
  ];
}

function colorToObjectId(pixel) {
  return pixel[0] +
    (pixel[1] << 8) +
    (pixel[2] << 16);
}

function drawPickingScene() {
  resizeCanvasToDisplaySize();

  gl.viewport(0, 0, canvas.width, canvas.height);
  gl.enable(gl.DEPTH_TEST);

  // Preto representa: nenhum objeto.
  gl.clearColor(0, 0, 0, 1);
  gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);

  const projection = m4.perspective(
    degreesToRadians(60),
    canvas.width / canvas.height,
    0.1,
    100,
  );

  const view = createViewMatrix();
  const worldMatrices = computeWorldMatrices();

  gl.useProgram(pickingProgram);

  for (const object of sceneObjects) {
    const geometry = geometries[object.modelType] || cubeGeometry;

    const worldMatrix = worldMatrices.get(object.id);

    const viewWorldMatrix = m4.multiply(view, worldMatrix);

    const finalMatrix = m4.multiply(
      projection,
      viewWorldMatrix,
    );

    const idColor = objectIdToColor(object.id);

    gl.uniformMatrix4fv(
      pickingMatrixLocation,
      false,
      finalMatrix,
    );

    gl.uniform4fv(
      pickingIdColorLocation,
      idColor,
    );

    for (const part of geometry.parts) {
      gl.bindVertexArray(part.vao);

      gl.drawArrays(
        gl.TRIANGLES,
        0,
        part.vertexCount,
      );
    }
  }

  gl.bindVertexArray(null);
}

function pickObjectAtMouse(event) {
  const rect = canvas.getBoundingClientRect();

  const pixelX = Math.floor(
    (event.clientX - rect.left) *
    canvas.width /
    rect.width,
  );

  const pixelY = canvas.height -
    Math.floor(
      (event.clientY - rect.top) *
      canvas.height /
      rect.height,
    ) -
    1;

  if (
    pixelX < 0 ||
    pixelX >= canvas.width ||
    pixelY < 0 ||
    pixelY >= canvas.height
  ) {
    return null;
  }

  // Desenha IDs invisivelmente para descobrir o pixel clicado.
  drawPickingScene();

  const pixel = new Uint8Array(4);

  gl.readPixels(
    pixelX,
    pixelY,
    1,
    1,
    gl.RGBA,
    gl.UNSIGNED_BYTE,
    pixel,
  );

  // Restaura imediatamente a imagem normal da cena.
  drawScene();

  const objectId = colorToObjectId(pixel);

  return sceneObjects.find(
    (object) => object.id === objectId,
  ) || null;
}

function drawScene() {
  resizeCanvasToDisplaySize();

  gl.viewport(0, 0, canvas.width, canvas.height);
  gl.enable(gl.DEPTH_TEST);

  gl.clearColor(0.10, 0.12, 0.17, 1);
  gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);

  const projection = m4.perspective(
    degreesToRadians(60),
    canvas.width / canvas.height,
    0.1,
    100,
  );

  const view = createViewMatrix();

  const worldMatrices = computeWorldMatrices();

  gl.useProgram(program);

  for (const object of sceneObjects) {
    const geometry = geometries[object.modelType] || cubeGeometry;

    const worldMatrix = worldMatrices.get(object.id);

    const viewWorldMatrix = m4.multiply(view, worldMatrix);

    const finalMatrix = m4.multiply(
      projection,
      viewWorldMatrix,
    );

    const materials = modelMaterials[object.modelType] || {};
    const materialTextures = modelTextures[object.modelType] || {};

    const customTexture = objectCustomTextures.get(object.id) || null;

    for (const part of geometry.parts) {
      const material = materials[part.materialName] || {};

      const diffuse = customTexture
        ? [1, 1, 1]
        : material.diffuse || [1, 1, 1];

      const finalTint = customTexture
        ? [1, 1, 1]
        : [
          object.tint[0] * diffuse[0],
          object.tint[1] * diffuse[1],
          object.tint[2] * diffuse[2],
        ];

      const texture = customTexture ||
  materialTextures[part.materialName] ||
  whiteTexture;

  const textureTransform = getTextureTransform(object);

  gl.bindVertexArray(part.vao);

  gl.activeTexture(gl.TEXTURE0);
  gl.bindTexture(gl.TEXTURE_2D, texture);

  gl.uniform1i(diffuseTextureLocation, 0);

  gl.uniform2f(
    texScaleLocation,
    textureTransform.scaleU,
    textureTransform.scaleV,
  );

  gl.uniform2f(
    texOffsetLocation,
    textureTransform.offsetU,
    textureTransform.offsetV,
  );

  gl.uniformMatrix4fv(matrixLocation, false, finalMatrix);
  gl.uniform3fv(tintLocation, finalTint);

  gl.drawArrays(gl.TRIANGLES, 0, part.vertexCount);
    }
  }

  gl.bindVertexArray(null);
}

let lastAnimationTime = 0;

function updateAnimations(deltaSeconds) {
  let sceneChanged = false;

  for (const object of sceneObjects) {
    const animation = object.animation;

    if (!animation || !animation.enabled) {
      continue;
    }

    const transform = object.transform;

    const dx = animation.targetX - transform.x;
    const dy = animation.targetY - transform.y;
    const dz = animation.targetZ - transform.z;

    const distance = Math.hypot(dx, dy, dz);
    const step = animation.speed * deltaSeconds;

    if (distance === 0 || step >= distance) {
      transform.x = animation.targetX;
      transform.y = animation.targetY;
      transform.z = animation.targetZ;

      animation.enabled = false;
      sceneChanged = true;
      continue;
    }

    transform.x += (dx / distance) * step;
    transform.y += (dy / distance) * step;
    transform.z += (dz / distance) * step;

    sceneChanged = true;
  }

  return sceneChanged;
}

function animationLoop(time) {
  if (lastAnimationTime === 0) {
    lastAnimationTime = time;
  }

  const deltaSeconds = Math.min(
    (time - lastAnimationTime) / 1000,
    0.1,
  );

  lastAnimationTime = time;

  if (updateAnimations(deltaSeconds)) {
    syncSelectedTransformInputs();
    drawScene();
  }

  requestAnimationFrame(animationLoop);
}

canvas.addEventListener("click", (event) => {
  const clickedObject = pickObjectAtMouse(event);

  if (!clickedObject) {
    return;
  }

  selectedObjectId = clickedObject.id;

  updateSceneList();
  updateInputsFromSelectedObject();
  drawScene();
});

window.addEventListener("resize", () => {
  drawScene();
  showModelPreview(previewModelId);
});

renderModelCatalog();
showModelPreview(previewModelId);
loadAvailableModels();

updateSceneList();
updateInputsFromSelectedObject();
drawScene();

requestAnimationFrame(animationLoop);
