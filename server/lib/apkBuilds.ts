// Platform-side client for the dedicated Android build droplet.
// Packs a mobile project's files-table contents into a gzip tarball, submits
// it to the build server, syncs status, and handles the keystore escrow
// round-trip (Postgres `keystores` table is authoritative; the droplet copy
// is a working copy restored lazily before each build).

import crypto from "crypto";
import fs from "fs";
import os from "os";
import path from "path";
import * as tar from "tar";
import { storage } from "../storage";
import type { AppBuild, File as ProjectFile } from "@shared/schema";
import { decodeStoredFileContent } from "./binaryFiles";

const BUILD_SERVER_URL = (process.env.BUILD_SERVER_URL || "").replace(/\/+$/, "");
const BUILD_SERVER_TOKEN = process.env.BUILD_SERVER_TOKEN || "";

export function isBuildServerConfigured(): boolean {
  return !!(BUILD_SERVER_URL && BUILD_SERVER_TOKEN);
}

function authHeaders(extra: Record<string, string> = {}): Record<string, string> {
  return { Authorization: `Bearer ${BUILD_SERVER_TOKEN}`, ...extra };
}

async function buildServerFetch(
  pathname: string,
  init: RequestInit & { timeoutMs?: number } = {},
): Promise<Response> {
  const { timeoutMs = 15000, ...rest } = init;
  const res = await fetch(`${BUILD_SERVER_URL}${pathname}`, {
    ...rest,
    headers: authHeaders((rest.headers as Record<string, string>) || {}),
    signal: AbortSignal.timeout(timeoutMs),
  });
  return res;
}

// --- tarball packing ------------------------------------------------------

const EXCLUDED_TOP_DIRS = new Set(["node_modules", ".git", "android", "ios", ".expo", "dist", "build"]);

function isSafeRelativePath(p: string): boolean {
  if (!p || path.isAbsolute(p)) return false;
  const normalized = path.posix.normalize(p.replace(/\\/g, "/"));
  return !normalized.startsWith("..") && !normalized.includes("/../") && normalized !== "..";
}

/**
 * Writes the project's files-table contents to a temp dir and tars it (paths
 * at archive root — the build server extracts straight into its workspace and
 * expects ./app.json, ./package.json there). Caller gets a Buffer.
 */
export async function packProjectTarball(files: ProjectFile[]): Promise<Buffer> {
  const stage = await fs.promises.mkdtemp(path.join(os.tmpdir(), "infonex-apk-"));
  try {
    let written = 0;
    for (const file of files) {
      const rel = file.path.replace(/^\/+/, "");
      if (!isSafeRelativePath(rel)) continue;
      const top = rel.split("/")[0];
      if (EXCLUDED_TOP_DIRS.has(top)) continue;
      const dest = path.join(stage, rel);
      if (!path.resolve(dest).startsWith(path.resolve(stage) + path.sep)) continue;
      await fs.promises.mkdir(path.dirname(dest), { recursive: true });
      await fs.promises.writeFile(dest, decodeStoredFileContent(file));
      written++;
    }
    if (written === 0) throw new Error("Project has no files to build");

    const tarPath = path.join(stage, "..", `${path.basename(stage)}.tar.gz`);
    await tar.create(
      { gzip: true, cwd: stage, file: tarPath, portable: true },
      await fs.promises.readdir(stage),
    );
    const buf = await fs.promises.readFile(tarPath);
    await fs.promises.rm(tarPath, { force: true });
    return buf;
  } finally {
    await fs.promises.rm(stage, { recursive: true, force: true });
  }
}

/** Android package name for the project: app.json value if valid, else derived. */
export function resolvePackageName(files: ProjectFile[], projectId: string): string {
  const PKG_RE = /^[a-z][a-z0-9_]*(\.[a-z][a-z0-9_]*)+$/;
  const appJson = files.find((f) => f.path.replace(/^\/+/, "") === "app.json");
  if (appJson) {
    try {
      const pkg = JSON.parse(appJson.content)?.expo?.android?.package;
      if (typeof pkg === "string" && PKG_RE.test(pkg)) return pkg;
    } catch {
      /* fall through to derived name */
    }
  }
  // Stable, unique, always-valid fallback: com.infonex.a<hex of projectId>
  const suffix = crypto.createHash("sha1").update(projectId).digest("hex").slice(0, 10);
  return `com.infonex.a${suffix}`;
}

// --- keystore escrow ------------------------------------------------------

/** Push the escrowed keystore to the droplet (write-if-absent, idempotent). */
export async function restoreKeystoreToDroplet(projectId: string): Promise<void> {
  const escrowed = await storage.getKeystore(projectId);
  if (!escrowed) return;
  try {
    await buildServerFetch(`/keystores/${projectId}`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        jksBase64: escrowed.jksBase64,
        storePass: escrowed.storePass,
        keyPass: escrowed.keyPass,
      }),
    });
  } catch (err: any) {
    // Non-fatal: if the droplet already has the working copy the build still
    // signs correctly; only a fresh droplet strictly needs the restore.
    console.error(`[apk] keystore restore for ${projectId} failed:`, err?.message);
  }
}

/** After a successful build, pull the keystore into Postgres if not escrowed yet. */
export async function escrowKeystoreFromDroplet(projectId: string): Promise<void> {
  const existing = await storage.getKeystore(projectId);
  if (existing) return;
  try {
    const res = await buildServerFetch(`/keystores/${projectId}`);
    if (!res.ok) return;
    const data = await res.json();
    if (!data?.jksBase64 || !data?.storePass) return;
    await storage.saveKeystore({
      projectId,
      jksBase64: data.jksBase64,
      storePass: data.storePass,
      keyPass: data.keyPass || data.storePass,
    });
    console.log(`[apk] keystore for project ${projectId} escrowed to DB`);
  } catch (err: any) {
    console.error(`[apk] keystore escrow for ${projectId} failed:`, err?.message);
  }
}

// --- build submission / status -------------------------------------------

export async function submitBuild(opts: {
  projectId: string;
  appName: string;
  packageName: string;
  versionCode: number;
  tarball: Buffer;
}): Promise<{ buildId: string; queuePosition: number }> {
  const params = new URLSearchParams({
    projectId: opts.projectId,
    appName: opts.appName,
    packageName: opts.packageName,
    versionCode: String(opts.versionCode),
  });
  const res = await buildServerFetch(`/builds?${params.toString()}`, {
    method: "POST",
    headers: { "Content-Type": "application/gzip" },
    body: opts.tarball,
    timeoutMs: 120000,
  });
  if (res.status !== 202) {
    const body = await res.text().catch(() => "");
    throw new Error(`Build server rejected the build (${res.status}): ${body.slice(0, 300)}`);
  }
  const data = await res.json();
  return { buildId: data.buildId, queuePosition: data.queuePosition ?? 1 };
}

const MAX_LOG_TAIL_CHARS = 20000;

/**
 * Refreshes a non-terminal appBuilds row from the droplet. On success, also
 * triggers the keystore escrow. Returns the (possibly updated) row.
 */
export async function syncBuildStatus(build: AppBuild): Promise<AppBuild> {
  if (build.status !== "queued" && build.status !== "building") return build;
  if (!build.remoteBuildId || !isBuildServerConfigured()) return build;

  let remote: any;
  try {
    const res = await buildServerFetch(`/builds/${build.remoteBuildId}`);
    if (res.status === 404) {
      return await storage.updateAppBuild(build.id, {
        status: "failed",
        error: "Build record no longer exists on the build server (it may have restarted). Submit the build again.",
        completedAt: new Date(),
      });
    }
    if (!res.ok) return build;
    remote = await res.json();
  } catch {
    return build; // droplet unreachable — keep current state, poll again later
  }

  const logTail = typeof remote.logTail === "string" ? remote.logTail.slice(-MAX_LOG_TAIL_CHARS) : null;
  const patch: Parameters<typeof storage.updateAppBuild>[1] = {};
  if (remote.status && remote.status !== build.status) patch.status = remote.status;
  if (logTail !== null) patch.logTail = logTail;
  if (typeof remote.apkSize === "number") patch.apkSize = remote.apkSize;
  if (remote.error) patch.error = String(remote.error).slice(0, 2000);
  if (remote.status === "success" || remote.status === "failed") patch.completedAt = new Date();

  const updated = Object.keys(patch).length ? await storage.updateAppBuild(build.id, patch) : build;
  if (remote.status === "success") {
    void escrowKeystoreFromDroplet(build.projectId);
  }
  return updated;
}

export async function fetchApkStream(remoteBuildId: string): Promise<Response> {
  return buildServerFetch(`/builds/${remoteBuildId}/apk`, { timeoutMs: 300000 });
}

// --- signed download URLs (QR install path, no session on the phone) ------

function signingKey(): Buffer {
  const source = BUILD_SERVER_TOKEN || process.env.SESSION_SECRET || "infonex-apk-dev";
  return crypto.createHash("sha256").update(`infonex.apk-url.v1:${source}`).digest();
}

export function signApkUrl(buildId: string, expiresAtMs: number): string {
  return crypto
    .createHmac("sha256", signingKey())
    .update(`${buildId}:${expiresAtMs}`)
    .digest("hex");
}

export function verifyApkSignature(buildId: string, expiresAtMs: number, sig: string): boolean {
  if (!Number.isFinite(expiresAtMs) || Date.now() > expiresAtMs) return false;
  const expected = signApkUrl(buildId, expiresAtMs);
  const a = Buffer.from(String(sig));
  const b = Buffer.from(expected);
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}
