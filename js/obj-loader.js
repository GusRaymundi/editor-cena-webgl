export function parseOBJ(text) {
  const objPositions = [[0, 0, 0]];
  const objTexcoords = [[0, 0]];
  const objNormals = [[0, 0, 1]];

  const allPositions = [];
  const allTexcoords = [];
  const allNormals = [];

  const geometries = [];
  const materialLibs = [];

  let geometry;
  let material = "default";
  let object = "default";
  let groups = ["default"];

  function createGeometry() {
    if (geometry && geometry.data.position.length > 0) {
      geometries.push(geometry);
    }

    geometry = {
      object,
      groups: [...groups],
      material,
      data: {
        position: [],
        texcoord: [],
        normal: [],
      },
    };
  }

  function ensureGeometry() {
    if (!geometry) {
      createGeometry();
    }
  }

  function getIndex(indexText, data) {
    const index = Number(indexText);

    return index >= 0 ? index : data.length + index;
  }

  function addVertex(vertexText) {
    ensureGeometry();

    const [positionIndex, texcoordIndex, normalIndex] =
      vertexText.split("/");

    const position =
      objPositions[getIndex(positionIndex, objPositions)] || [0, 0, 0];

    const texcoord = texcoordIndex
      ? objTexcoords[getIndex(texcoordIndex, objTexcoords)] || [0, 0]
      : [0, 0];

    const normal = normalIndex
      ? objNormals[getIndex(normalIndex, objNormals)] || [0, 0, 1]
      : [0, 0, 1];

    geometry.data.position.push(...position);
    geometry.data.texcoord.push(...texcoord);
    geometry.data.normal.push(...normal);

    // Mantém compatibilidade com o main.js atual.
    allPositions.push(...position);
    allTexcoords.push(...texcoord);
    allNormals.push(...normal);
  }

  const lines = text.split(/\r?\n/);

  for (const line of lines) {
    const cleanLine = line.trim();

    if (!cleanLine || cleanLine.startsWith("#")) {
      continue;
    }

    const parts = cleanLine.split(/\s+/);
    const keyword = parts.shift();
    const unparsedArgs = parts.join(" ");

    switch (keyword) {
      case "v":
        objPositions.push(parts.slice(0, 3).map(Number));
        break;

      case "vt":
        objTexcoords.push(parts.slice(0, 2).map(Number));
        break;

      case "vn":
        objNormals.push(parts.slice(0, 3).map(Number));
        break;

      case "f":
        // Transforma faces com 3, 4 ou mais pontos em triângulos.
        for (let index = 1; index < parts.length - 1; index += 1) {
          addVertex(parts[0]);
          addVertex(parts[index]);
          addVertex(parts[index + 1]);
        }
        break;

      case "mtllib":
        materialLibs.push(unparsedArgs);
        break;

      case "usemtl":
        material = unparsedArgs;
        createGeometry();
        break;

      case "o":
        object = unparsedArgs || "default";
        createGeometry();
        break;

      case "g":
        groups = parts.length > 0 ? parts : ["default"];
        createGeometry();
        break;

      default:
        break;
    }
  }

  if (geometry && geometry.data.position.length > 0) {
    geometries.push(geometry);
  }

  for (const currentGeometry of geometries) {
    for (const [name, data] of Object.entries(currentGeometry.data)) {
      if (data.length === 0) {
        delete currentGeometry.data[name];
      }
    }
  }

  return {
    materialLibs,
    geometries,

    // Mantém o restante do programa funcionando por enquanto.
    positions: new Float32Array(allPositions),
    texcoords: new Float32Array(allTexcoords),
    normals: new Float32Array(allNormals),
  };
}

function parseMapArgs(unparsedArgs) {
  const parts = unparsedArgs.trim().split(/\s+/);

  // Suporta os MTLs mais comuns que usam opções
  // antes do nome da imagem, como -s ou -o.
  return parts[parts.length - 1];
}

export function parseMTL(text) {
  const materials = {};
  let material = null;

  const lines = text.split(/\r?\n/);

  for (const line of lines) {
    const cleanLine = line.trim();

    if (!cleanLine || cleanLine.startsWith("#")) {
      continue;
    }

    const parts = cleanLine.split(/\s+/);
    const keyword = parts.shift();
    const unparsedArgs = parts.join(" ");

    switch (keyword) {
      case "newmtl":
        material = {};
        materials[unparsedArgs] = material;
        break;

      case "Kd":
        if (material) {
          material.diffuse = parts.map(Number);
        }
        break;

      case "Ka":
        if (material) {
          material.ambient = parts.map(Number);
        }
        break;

      case "Ks":
        if (material) {
          material.specular = parts.map(Number);
        }
        break;

      case "Ke":
        if (material) {
          material.emissive = parts.map(Number);
        }
        break;

      case "Ns":
        if (material) {
          material.shininess = Number(parts[0]);
        }
        break;

      case "d":
        if (material) {
          material.opacity = Number(parts[0]);
        }
        break;

      case "Tr":
        if (material) {
          material.opacity = 1 - Number(parts[0]);
        }
        break;

      case "map_Kd":
        if (material) {
          material.diffuseMap = parseMapArgs(unparsedArgs);
        }
        break;

      default:
        break;
    }
  }

  return materials;
}