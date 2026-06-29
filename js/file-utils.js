export function readImageFileAsDataUrl(file) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();

    reader.addEventListener("load", () => {
      resolve(reader.result);
    });

    reader.addEventListener("error", () => {
      reject(new Error("Não foi possível ler a imagem."));
    });

    reader.readAsDataURL(file);
  });
}

export function getBaseFileName(fileName) {
  return fileName
    .replaceAll("\\", "/")
    .split("/")
    .pop();
}

export function getFileExtension(fileName) {
  const baseName = getBaseFileName(fileName);
  const dotIndex = baseName.lastIndexOf(".");

  if (dotIndex === -1) {
    return "";
  }

  return baseName.slice(dotIndex + 1).toLowerCase();
}

export function isSupportedImageFile(file) {
  const supportedExtensions = new Set(["png", "jpg", "jpeg", "webp"]);
  const mimeType = file.type || "";

  if (mimeType.startsWith("image/")) {
    return true;
  }

  if (mimeType !== "") {
    return false;
  }

  return supportedExtensions.has(getFileExtension(file.name));
}

export function removeFileExtension(fileName) {
  const baseName = getBaseFileName(fileName);
  const dotIndex = baseName.lastIndexOf(".");

  return dotIndex === -1
    ? baseName
    : baseName.slice(0, dotIndex);
}

export function findImportedFile(files, referencedFileName) {
  const wantedName = getBaseFileName(
    referencedFileName,
  ).toLowerCase();

  return files.find((file) =>
    getBaseFileName(file.name).toLowerCase() === wantedName,
  );
}

