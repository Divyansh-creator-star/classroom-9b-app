const STORAGE_PREFIX = "class9b-local-file-state:";

export function getFileKey(file) {
  return String(file?.publicId || file?.url || file?.name || "unknown-file");
}

export function loadLocalFileState(file) {
  try {
    const raw = localStorage.getItem(`${STORAGE_PREFIX}${getFileKey(file)}`);
    return raw ? JSON.parse(raw) : null;
  } catch {
    return null;
  }
}

export function saveLocalFileState(file, state) {
  try {
    localStorage.setItem(
      `${STORAGE_PREFIX}${getFileKey(file)}`,
      JSON.stringify({
        ...state,
        updatedAt: Date.now(),
      }),
    );
  } catch {
    // Ignore storage quota errors on very large data URLs
  }
}

export function clearLocalFileState(file) {
  try {
    localStorage.removeItem(`${STORAGE_PREFIX}${getFileKey(file)}`);
  } catch {
    // Ignore storage access errors
  }
}

export function getFileExtension(file) {
  const name = String(file?.name || "");
  const dotIdx = name.lastIndexOf(".");
  if (dotIdx !== -1 && dotIdx < name.length - 1) {
    return name.slice(dotIdx + 1).toLowerCase();
  }
  return "";
}

export function classifyFile(file) {
  const mime = String(file?.type || "").toLowerCase();
  const ext = getFileExtension(file);

  if (
    mime.startsWith("image/") ||
    ["png", "jpg", "jpeg", "gif", "webp", "bmp", "svg", "avif"].includes(ext)
  ) {
    return "image";
  }

  if (mime === "application/pdf" || ext === "pdf") {
    return "pdf";
  }

  if (
    mime.startsWith("video/") ||
    ["mp4", "webm", "ogg", "mov", "m4v"].includes(ext)
  ) {
    return "video";
  }

  if (
    mime.startsWith("audio/") ||
    ["mp3", "wav", "ogg", "m4a", "aac", "flac"].includes(ext)
  ) {
    return "audio";
  }

  if (
    mime.startsWith("text/") ||
    [
      "txt",
      "md",
      "csv",
      "json",
      "xml",
      "html",
      "css",
      "js",
      "jsx",
      "ts",
      "tsx",
      "py",
      "java",
      "c",
      "cpp",
      "log",
      "yaml",
      "yml",
    ].includes(ext)
  ) {
    return "text";
  }

  return "other";
}

export function triggerDownload(hrefOrBlob, filename = "download") {
  const isBlob = hrefOrBlob instanceof Blob;
  const url = isBlob ? URL.createObjectURL(hrefOrBlob) : hrefOrBlob;
  if (!url) return;

  const link = document.createElement("a");
  link.href = url;
  link.download = filename;
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);

  if (isBlob) {
    window.setTimeout(() => URL.revokeObjectURL(url), 1500);
  }
}
