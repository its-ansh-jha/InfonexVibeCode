// Shared helpers for telling text project files apart from binary ones.
// Binary files are stored in the files table as base64 with a non-text
// mimeType; text files are stored as raw UTF-8 (mimeType optional).

const TEXT_MIME_EXACT = new Set([
  "application/json",
  "application/javascript",
  "application/typescript",
  "application/xml",
  "application/x-sh",
  "application/x-httpd-php",
  "application/sql",
  "image/svg+xml",
]);

export function isTextMime(mime: string): boolean {
  const m = mime.toLowerCase().split(";")[0].trim();
  return (
    m.startsWith("text/") ||
    TEXT_MIME_EXACT.has(m) ||
    m.endsWith("+json") ||
    m.endsWith("+xml")
  );
}

export function isBinaryStoredFile(file: { mimeType?: string | null }): boolean {
  return !!file.mimeType && !isTextMime(file.mimeType);
}

/** Raw bytes of a stored project file, decoding base64 for binary files. */
export function decodeStoredFileContent(file: {
  content?: string | null;
  mimeType?: string | null;
}): Buffer {
  const content = file.content || "";
  return isBinaryStoredFile(file)
    ? Buffer.from(content, "base64")
    : Buffer.from(content, "utf8");
}

const MIME_BY_EXT: Record<string, string> = {
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".gif": "image/gif",
  ".webp": "image/webp",
  ".avif": "image/avif",
  ".ico": "image/x-icon",
  ".bmp": "image/bmp",
  ".svg": "image/svg+xml",
  ".woff": "font/woff",
  ".woff2": "font/woff2",
  ".ttf": "font/ttf",
  ".otf": "font/otf",
  ".eot": "application/vnd.ms-fontobject",
  ".mp3": "audio/mpeg",
  ".wav": "audio/wav",
  ".ogg": "audio/ogg",
  ".mp4": "video/mp4",
  ".webm": "video/webm",
  ".glb": "model/gltf-binary",
  ".gltf": "model/gltf+json",
  ".bin": "application/octet-stream",
  ".wasm": "application/wasm",
  ".zip": "application/zip",
  ".gz": "application/gzip",
  ".pdf": "application/pdf",
  ".sqlite": "application/vnd.sqlite3",
  ".db": "application/vnd.sqlite3",
};

export function mimeForProjectPath(filePath: string): string | undefined {
  const dot = filePath.lastIndexOf(".");
  if (dot === -1) return undefined;
  return MIME_BY_EXT[filePath.slice(dot).toLowerCase()];
}

/** Heuristic: no NUL bytes and valid UTF-8 in the sampled prefix. */
export function looksLikeText(data: Buffer): boolean {
  const sample = data.subarray(0, 8192);
  if (sample.includes(0)) return false;
  try {
    new TextDecoder("utf-8", { fatal: true }).decode(sample);
    return true;
  } catch {
    // A multi-byte char may be cut at the sample boundary; retry trimmed.
    try {
      new TextDecoder("utf-8", { fatal: true }).decode(sample.subarray(0, sample.length - 4));
      return true;
    } catch {
      return false;
    }
  }
}
