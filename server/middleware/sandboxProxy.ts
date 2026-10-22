import type { NextFunction, Request, Response } from "express";
import type { IncomingMessage, Server } from "http";
import type { Duplex } from "stream";
import https from "https";
import { Readable } from "stream";
import { isValidSandboxSubdomain } from "@shared/sandboxDomains";
import { storage } from "../storage";
import { getRequestHost, buildProxyHeaders, writeProxyHeaders } from "./proxyShared";
import {
  sandboxPreviewEnabled,
  getSandboxPreviewBaseDomain,
} from "../lib/publicPreviewUrl";
import { getActiveSandboxHost, connectToExistingSandbox } from "../lib/e2b";
import {
  recreateAndRestoreSandbox,
  isRecreateInFlight,
  onSandboxRecreated,
} from "../lib/sandboxLifecycle";
import {
  workflowNotStartedPage,
  restartingPage,
  unknownProjectPage,
} from "../templates/previewPages";

// Only ever proxy to E2B's own preview hosts (SSRF containment).
const E2B_HOST_PATTERN = /^\d+-[a-z0-9-]+\.e2b\.(dev|app)$/;

// Headers that would leak the upstream provider.
const STRIP_HEADERS = ["server", "x-powered-by", "x-e2b-"];

// E2B 502 body markers (verified against live E2B responses; HTML variants
// cover browser-facing error pages).
const CLOSED_PORT_MARKERS = ["port is not open", "closed port"];
const NOT_FOUND_MARKERS = ["sandbox was not found", "sandbox not found"];
const SNIFF_MAX_BYTES = 64 * 1024;

interface CacheEntry {
  projectId: string;
  sandboxId: string | null;
  expiresAt: number;
}

const CACHE_TTL_MS = 30_000;
const subdomainCache = new Map<string, CacheEntry>();

export function invalidateSandboxProxyCache(projectId: string): void {
  for (const [subdomain, entry] of subdomainCache) {
    if (entry.projectId === projectId) subdomainCache.delete(subdomain);
  }
}

onSandboxRecreated(invalidateSandboxProxyCache);

export function isSandboxPreviewHost(hostname: string): boolean {
  if (!sandboxPreviewEnabled() || !hostname) return false;
  const base = getSandboxPreviewBaseDomain();
  return hostname.endsWith(`.${base}`) && hostname !== base;
}

function extractSubdomain(hostname: string): string | null {
  const base = getSandboxPreviewBaseDomain();
  const subdomain = hostname.slice(0, -(base.length + 1));
  if (!isValidSandboxSubdomain(subdomain)) return null;
  return subdomain;
}

async function lookupProject(subdomain: string): Promise<CacheEntry | null> {
  const cached = subdomainCache.get(subdomain);
  if (cached && cached.expiresAt > Date.now()) return cached;

  const project = await storage.getProjectBySandboxSubdomain(subdomain);
  if (!project) return null;

  const entry: CacheEntry = {
    projectId: project.id,
    sandboxId: project.sandboxId,
    expiresAt: Date.now() + CACHE_TTL_MS,
  };
  subdomainCache.set(subdomain, entry);
  return entry;
}

function triggerRecreate(projectId: string): void {
  recreateAndRestoreSandbox(projectId).catch((err) =>
    console.error(`[SandboxProxy] Recreate failed for ${projectId}:`, err.message)
  );
}

/** Resolve the live E2B host for a project, reconnecting after restarts. Null → sandbox gone. */
async function resolveTargetHost(entry: CacheEntry): Promise<string | null> {
  const activeHost = getActiveSandboxHost(entry.projectId);
  if (activeHost) return activeHost;

  if (entry.sandboxId) {
    return connectToExistingSandbox(entry.projectId, entry.sandboxId);
  }
  return null;
}

function sendBrandedPage(res: Response, status: number, html: string): void {
  res
    .status(status)
    .set({ "Content-Type": "text/html; charset=utf-8", "Cache-Control": "no-store" })
    .send(html);
}

function classifyE2bError(body: string): "closed-port" | "not-found" | null {
  const lower = body.toLowerCase();
  if (CLOSED_PORT_MARKERS.some((m) => lower.includes(m))) return "closed-port";
  if (NOT_FOUND_MARKERS.some((m) => lower.includes(m))) return "not-found";
  return null;
}

export async function sandboxProxyMiddleware(req: Request, res: Response, next: NextFunction) {
  const hostname = getRequestHost(req);
  if (!isSandboxPreviewHost(hostname)) return next();

  try {
    const subdomain = extractSubdomain(hostname);
    if (!subdomain) return sendBrandedPage(res, 404, unknownProjectPage());

    const entry = await lookupProject(subdomain);
    if (!entry) return sendBrandedPage(res, 404, unknownProjectPage());

    if (isRecreateInFlight(entry.projectId)) {
      return sendBrandedPage(res, 200, restartingPage());
    }

    const targetHost = await resolveTargetHost(entry);
    if (!targetHost) {
      triggerRecreate(entry.projectId);
      return sendBrandedPage(res, 200, restartingPage());
    }
    if (!E2B_HOST_PATTERN.test(targetHost)) {
      console.error(`[SandboxProxy] Refusing non-E2B target host: ${targetHost}`);
      return sendBrandedPage(res, 404, unknownProjectPage());
    }

    const target = new URL(`https://${targetHost}`);
    target.pathname = req.originalUrl.split("?")[0] || "/";
    target.search = req.originalUrl.includes("?")
      ? `?${req.originalUrl.split("?").slice(1).join("?")}`
      : "";

    const hasBody = !["GET", "HEAD"].includes(req.method.toUpperCase());
    const proxyResponse = await fetch(target, {
      method: req.method,
      headers: buildProxyHeaders(req, target),
      body: hasBody ? (req as any) : undefined,
      redirect: "manual",
      duplex: hasBody ? "half" : undefined,
    } as RequestInit & { duplex?: "half" });

    // E2B serves its own error pages as small 502s — intercept those and
    // never let them reach the user.
    const contentLength = Number(proxyResponse.headers.get("content-length") || 0);
    const shouldSniff =
      proxyResponse.status === 502 && (contentLength === 0 || contentLength <= SNIFF_MAX_BYTES);

    if (shouldSniff) {
      const body = await proxyResponse.text();
      const kind = body.length <= SNIFF_MAX_BYTES ? classifyE2bError(body) : null;

      if (kind === "closed-port") {
        return sendBrandedPage(res, 200, workflowNotStartedPage());
      }
      if (kind === "not-found") {
        invalidateSandboxProxyCache(entry.projectId);
        triggerRecreate(entry.projectId);
        return sendBrandedPage(res, 200, restartingPage());
      }

      // A genuine 502 from the user's own app — pass it through untouched.
      res.status(proxyResponse.status);
      writeProxyHeaders(proxyResponse, res, {
        stripHeaders: STRIP_HEADERS,
        rewriteLocation: { upstreamHost: targetHost, publicHost: hostname },
      });
      res.removeHeader("content-length");
      return res.end(body);
    }

    res.status(proxyResponse.status);
    writeProxyHeaders(proxyResponse, res, {
      stripHeaders: STRIP_HEADERS,
      rewriteLocation: { upstreamHost: targetHost, publicHost: hostname },
    });
    if (!proxyResponse.body) return res.end();
    Readable.fromWeb(proxyResponse.body as any).pipe(res);
  } catch (error: any) {
    // Network-level failure talking to E2B — treat like a dead sandbox.
    console.error(`[SandboxProxy] Proxy error for ${hostname}:`, error?.message);
    if (!res.headersSent) sendBrandedPage(res, 200, restartingPage());
  }
}

function getUpgradeHost(req: IncomingMessage): string {
  const forwardedHost = String(req.headers["x-forwarded-host"] || "").split(",")[0];
  const rawHost = forwardedHost || String(req.headers.host || "");
  return rawHost.trim().toLowerCase().replace(/:\d+$/, "").replace(/\.+$/g, "");
}

/**
 * Proxies WebSocket upgrades (Vite HMR, socket.io, …) from the branded
 * preview domain to the sandbox. Manual https.request piping — the upgrade
 * event gives us both sockets to splice together.
 */
export function setupSandboxWebSocketProxy(httpServer: Server): void {
  httpServer.on("upgrade", (req, socket, head) => {
    const hostname = getUpgradeHost(req);
    if (!isSandboxPreviewHost(hostname)) return;

    (async () => {
      const subdomain = extractSubdomain(hostname);
      if (!subdomain) return socket.destroy();

      const entry = await lookupProject(subdomain);
      if (!entry) return socket.destroy();

      const targetHost = await resolveTargetHost(entry);
      if (!targetHost || !E2B_HOST_PATTERN.test(targetHost)) return socket.destroy();

      proxyWebSocket(req, socket, head, targetHost);
    })().catch(() => socket.destroy());
  });
}

function proxyWebSocket(
  req: IncomingMessage,
  clientSocket: Duplex,
  head: Buffer,
  targetHost: string,
): void {
  const headers: Record<string, string | string[]> = {};
  for (const [key, value] of Object.entries(req.headers)) {
    if (value === undefined) continue;
    headers[key] = value;
  }
  headers["host"] = targetHost;

  const proxyReq = https.request({
    host: targetHost,
    port: 443,
    method: req.method,
    path: req.url,
    headers,
  });

  const destroyBoth = (proxySocket?: Duplex) => {
    clientSocket.destroy();
    proxySocket?.destroy();
  };

  proxyReq.on("upgrade", (proxyRes, proxySocket, proxyHead) => {
    const lines = [`HTTP/1.1 ${proxyRes.statusCode} ${proxyRes.statusMessage || "Switching Protocols"}`];
    for (let i = 0; i < proxyRes.rawHeaders.length; i += 2) {
      lines.push(`${proxyRes.rawHeaders[i]}: ${proxyRes.rawHeaders[i + 1]}`);
    }
    clientSocket.write(lines.join("\r\n") + "\r\n\r\n");

    if (proxyHead?.length) clientSocket.write(proxyHead);
    if (head?.length) proxySocket.write(head);

    proxySocket.pipe(clientSocket);
    clientSocket.pipe(proxySocket);

    proxySocket.on("error", () => destroyBoth(proxySocket));
    clientSocket.on("error", () => destroyBoth(proxySocket));
  });

  // Upstream refused the upgrade (plain HTTP response) — just close.
  proxyReq.on("response", () => destroyBoth());
  proxyReq.on("error", () => destroyBoth());
  clientSocket.on("error", () => proxyReq.destroy());

  proxyReq.end();
}
