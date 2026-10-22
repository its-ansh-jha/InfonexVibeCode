import path from "path";
import AdmZip from "adm-zip";
import { writeBinaryFileToSandbox } from "./e2b.js";
import { storage } from "../storage.js";

const SKETCHFAB_API_BASE = "https://api.sketchfab.com/v3";

export type SketchfabFormat = "gltf" | "glb" | "usdz" | "source";

interface SearchOptions {
  query?: string;
  tags?: string[];
  categories?: string[];
  downloadable?: boolean;
  limit?: number;
}

interface SketchfabModel {
  uid: string;
  name: string;
  description?: string;
  isDownloadable: boolean;
  viewerUrl?: string;
  thumbnails?: { images?: Array<{ url: string; width: number; height: number }> };
  user?: { username: string; displayName?: string };
  license?: string | { label?: string };
  faceCount?: number;
  vertexCount?: number;
  tags?: Array<{ slug: string }>;
  categories?: Array<{ name: string; slug: string }>;
}

interface DownloadLinks {
  gltf?: { url: string; expires: number };
  glb?: { url: string; expires: number };
  usdz?: { url: string; expires: number };
  source?: { url: string; expires: number };
}

function getApiKey(): string {
  const key = process.env.SKETCHFAB_API_KEY || "";
  if (!key) {
    throw new Error(
      "Sketchfab API key missing. Set SKETCHFAB_API_KEY in .env and restart the server."
    );
  }
  return key;
}

function authHeader(): Record<string, string> {
  return { Authorization: `Token ${getApiKey()}` };
}

async function sketchfabGet<T>(url: string): Promise<T> {
  const res = await fetch(url, { headers: authHeader() });
  if (!res.ok) {
    const body = await res.text().catch(() => "");
    if (res.status === 401) throw new Error("Invalid Sketchfab API key");
    if (res.status === 404) throw new Error("Sketchfab resource not found");
    if (res.status === 429) throw new Error("Sketchfab rate limit exceeded; try again shortly");
    throw new Error(`Sketchfab error ${res.status}: ${body || res.statusText}`);
  }
  return (await res.json()) as T;
}

export async function searchModels(opts: SearchOptions) {
  const params = new URLSearchParams({ type: "models" });
  if (opts.query) params.set("q", opts.query);
  if (opts.downloadable !== undefined) params.set("downloadable", String(opts.downloadable));
  if (opts.tags?.length) for (const t of opts.tags) params.append("tags", t);
  if (opts.categories?.length) for (const c of opts.categories) params.append("categories", c);
  const count = Math.max(1, Math.min(opts.limit ?? 10, 24));
  params.set("count", String(count));

  const data = await sketchfabGet<{ results: SketchfabModel[] }>(
    `${SKETCHFAB_API_BASE}/search?${params.toString()}`
  );
  return (data.results || []).map((m) => ({
    uid: m.uid,
    name: m.name,
    isDownloadable: m.isDownloadable,
    creator: m.user?.username,
    viewerUrl: m.viewerUrl,
    thumbnail: m.thumbnails?.images?.[0]?.url,
    description: m.description,
  }));
}

export async function getModel(uid: string) {
  const m = await sketchfabGet<SketchfabModel>(`${SKETCHFAB_API_BASE}/models/${uid}`);
  return {
    uid: m.uid,
    name: m.name,
    description: m.description,
    isDownloadable: m.isDownloadable,
    creator: m.user?.username,
    license: typeof m.license === "string" ? m.license : m.license?.label,
    faceCount: m.faceCount,
    vertexCount: m.vertexCount,
    thumbnail: m.thumbnails?.images?.[0]?.url,
    viewerUrl: m.viewerUrl,
    tags: m.tags?.map((t) => t.slug) || [],
    categories: m.categories?.map((c) => c.slug) || [],
  };
}

async function getDownloadLinks(uid: string): Promise<DownloadLinks> {
  return await sketchfabGet<DownloadLinks>(`${SKETCHFAB_API_BASE}/models/${uid}/download`);
}

async function fetchBytes(url: string): Promise<Buffer> {
  const res = await fetch(url);
  if (!res.ok) {
    throw new Error(`Failed to download asset (${res.status}): ${res.statusText}`);
  }
  return Buffer.from(await res.arrayBuffer());
}

function isZip(buf: Buffer): boolean {
  if (buf.length < 4) return false;
  return (
    buf[0] === 0x50 &&
    buf[1] === 0x4b &&
    (buf[2] === 0x03 || buf[2] === 0x05 || buf[2] === 0x07) &&
    (buf[3] === 0x04 || buf[3] === 0x06 || buf[3] === 0x08)
  );
}

function extractZipEntries(buf: Buffer): { name: string; data: Buffer }[] {
  const zip = new AdmZip(buf);
  const out: { name: string; data: Buffer }[] = [];
  for (const entry of zip.getEntries()) {
    if (entry.isDirectory) continue;
    out.push({ name: entry.entryName, data: entry.getData() });
  }
  return out;
}

const MIME_BY_EXT: Record<string, string> = {
  ".gltf": "model/gltf+json",
  ".glb": "model/gltf-binary",
  ".bin": "application/octet-stream",
  ".usdz": "model/vnd.usdz+zip",
  ".obj": "model/obj",
  ".mtl": "text/plain",
  ".fbx": "application/octet-stream",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".webp": "image/webp",
  ".ktx2": "image/ktx2",
  ".bmp": "image/bmp",
  ".tga": "image/x-tga",
  ".json": "application/json",
  ".txt": "text/plain",
};

function mimeForExtension(filename: string): string {
  const ext = path.posix.extname(filename).toLowerCase();
  return MIME_BY_EXT[ext] || "application/octet-stream";
}

function slugify(s: string): string {
  return (
    s
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-+|-+$/g, "")
      .slice(0, 40) || "model"
  );
}

function safeJoin(targetDir: string, entryName: string): string | null {
  // Normalize separators, strip leading slashes, reject traversal.
  const normalized = path.posix.normalize(entryName.replace(/\\/g, "/")).replace(/^\/+/, "");
  if (
    normalized.startsWith("../") ||
    normalized === ".." ||
    normalized.includes("\0")
  ) {
    return null;
  }
  return path.posix.join(targetDir, normalized);
}

function pickFormat(links: DownloadLinks, requested?: SketchfabFormat): {
  format: SketchfabFormat;
  url: string;
} {
  const order: SketchfabFormat[] = requested
    ? [requested, "gltf", "glb", "usdz", "source"]
    : ["gltf", "glb", "usdz", "source"];
  for (const f of order) {
    const link = links[f];
    if (link?.url) return { format: f, url: link.url };
  }
  throw new Error("No downloadable format available for this model");
}

export interface DownloadSummary {
  modelId: string;
  modelName: string;
  format: SketchfabFormat;
  targetDir: string;
  files: { path: string; size: number; mimeType: string }[];
  primaryAssetPath?: string;
  publicUrl?: string;
  totalBytes: number;
  license?: string;
}

function isRenderableModelPath(filePath: string): boolean {
  const ext = path.posix.extname(filePath).toLowerCase();
  return ext === ".gltf" || ext === ".glb";
}

function toPublicUrl(filePath: string): string | undefined {
  const normalized = filePath.replace(/\\/g, "/").replace(/^\/+/, "");
  if (normalized.startsWith("public/")) {
    return `/${normalized.slice("public/".length)}`;
  }
  if (isRenderableModelPath(normalized)) {
    return `/${normalized}`;
  }
  return undefined;
}

function pickPrimaryAsset(files: { path: string; size: number; mimeType: string }[]): string | undefined {
  const renderable = files.filter((file) => isRenderableModelPath(file.path));
  return (
    renderable.find((file) => file.path.toLowerCase().endsWith(".gltf")) ||
    renderable.find((file) => file.path.toLowerCase().endsWith(".glb"))
  )?.path;
}

export async function downloadModelAndPersist(opts: {
  projectId: string;
  modelId: string;
  format?: SketchfabFormat;
  targetDir?: string;
}): Promise<DownloadSummary> {
  const { projectId, modelId } = opts;

  const model = await getModel(modelId);
  if (!model.isDownloadable) {
    throw new Error(`Model "${model.name}" (${modelId}) is not downloadable`);
  }

  const links = await getDownloadLinks(modelId);
  const { format, url } = pickFormat(links, opts.format);

  const slug = `${slugify(model.name)}-${modelId.slice(0, 6)}`;
  const targetDir = (opts.targetDir || `public/models/${slug}`).replace(/^\/+|\/+$/g, "");

  const raw = await fetchBytes(url);

  // Either a ZIP archive (typical for gltf with .bin + textures) or a single
  // binary blob (typical for glb/usdz). Normalize to a list of entries.
  const entries: { name: string; data: Buffer }[] = isZip(raw)
    ? extractZipEntries(raw)
    : [{ name: `model.${format}`, data: raw }];

  const persisted: { path: string; size: number; mimeType: string }[] = [];
  let totalBytes = 0;

  for (const entry of entries) {
    const fullPath = safeJoin(targetDir, entry.name);
    if (!fullPath) {
      // Skip unsafe entries (path traversal); don't abort the whole download.
      continue;
    }
    const mimeType = mimeForExtension(entry.name);

    // E2B first, then DB — matches the pattern in write_file dispatch.
    await writeBinaryFileToSandbox(projectId, fullPath, entry.data);

    const base64 = entry.data.toString("base64");
    const existing = await storage.getFileByPath(projectId, fullPath);
    if (existing) {
      await storage.updateFile(existing.id, {
        content: base64,
        size: entry.data.length,
        mimeType,
      });
    } else {
      await storage.createFile({
        projectId,
        path: fullPath,
        content: base64,
        size: entry.data.length,
        mimeType,
      });
    }

    persisted.push({ path: fullPath, size: entry.data.length, mimeType });
    totalBytes += entry.data.length;
  }

  const primaryAssetPath = pickPrimaryAsset(persisted);

  return {
    modelId,
    modelName: model.name,
    format,
    targetDir,
    files: persisted,
    primaryAssetPath,
    publicUrl: primaryAssetPath ? toPublicUrl(primaryAssetPath) : undefined,
    totalBytes,
    license: model.license,
  };
}
