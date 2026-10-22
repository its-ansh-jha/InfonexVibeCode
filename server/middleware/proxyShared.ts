import type { Request, Response } from "express";

export const HOP_BY_HOP_HEADERS = new Set([
  "connection",
  "keep-alive",
  "proxy-authenticate",
  "proxy-authorization",
  "te",
  "trailer",
  "transfer-encoding",
  "upgrade",
]);

export function getRequestHost(req: Request): string {
  const forwardedHost = String(req.headers["x-forwarded-host"] || "").split(",")[0];
  const rawHost = forwardedHost || String(req.headers.host || "");
  return rawHost.trim().toLowerCase().replace(/:\d+$/, "").replace(/\.+$/g, "");
}

export function buildProxyHeaders(req: Request, target: URL): Headers {
  const headers = new Headers();
  for (const [key, value] of Object.entries(req.headers)) {
    const lowerKey = key.toLowerCase();
    if (HOP_BY_HOP_HEADERS.has(lowerKey)) continue;
    if (lowerKey === "host" || lowerKey === "content-length") continue;
    if (Array.isArray(value)) {
      for (const item of value) headers.append(key, item);
    } else if (value !== undefined) {
      headers.set(key, String(value));
    }
  }
  headers.set("host", target.host);
  headers.set("x-forwarded-host", getRequestHost(req));
  headers.set("x-forwarded-proto", req.protocol || "https");
  return headers;
}

export interface WriteProxyHeadersOptions {
  /** Lowercase header names (or prefixes ending in "-") to drop from the upstream response */
  stripHeaders?: string[];
  /** Rewrite Location headers pointing at this upstream host back to the public host */
  rewriteLocation?: { upstreamHost: string; publicHost: string };
}

export function writeProxyHeaders(
  proxyResponse: globalThis.Response,
  res: Response,
  options: WriteProxyHeadersOptions = {},
): void {
  const { stripHeaders = [], rewriteLocation } = options;
  proxyResponse.headers.forEach((value, key) => {
    const lowerKey = key.toLowerCase();
    if (HOP_BY_HOP_HEADERS.has(lowerKey)) return;
    if (lowerKey === "content-encoding") return;
    if (stripHeaders.some((s) => (s.endsWith("-") ? lowerKey.startsWith(s) : lowerKey === s))) return;
    if (lowerKey === "location" && rewriteLocation) {
      res.setHeader(key, value.replaceAll(rewriteLocation.upstreamHost, rewriteLocation.publicHost));
      return;
    }
    res.setHeader(key, value);
  });
}
