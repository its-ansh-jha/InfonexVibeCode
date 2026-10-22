import type { NextFunction, Request, Response } from "express";
import { Readable } from "stream";
import { DEFAULT_DEPLOYMENT_APPS_BASE_DOMAIN, normalizeDeploymentBaseDomain } from "@shared/deploymentDomains";
import { storage } from "../storage";
import { assertUrlAllowed } from "../lib/ssrfGuard";
import { getRequestHost, buildProxyHeaders, writeProxyHeaders } from "./proxyShared";

const DEPLOYMENT_APPS_BASE_DOMAIN = normalizeDeploymentBaseDomain(
  process.env.DEPLOYMENT_APPS_BASE_DOMAIN || DEFAULT_DEPLOYMENT_APPS_BASE_DOMAIN,
);

function isPlatformAppHost(hostname: string): boolean {
  return hostname.endsWith(`.${DEPLOYMENT_APPS_BASE_DOMAIN}`) && hostname !== DEPLOYMENT_APPS_BASE_DOMAIN;
}

function isDeletedStatus(status: string | null | undefined): boolean {
  return ["DELETED", "DELETE_FAILED"].includes(String(status || "").toUpperCase());
}

function getDeploymentTargetUrl(deployment: any): string | null {
  const target = deployment?.previewUrl || deployment?.publicDns || deployment?.liveUrl;
  if (typeof target !== "string" || !target.trim()) return null;
  try {
    const url = new URL(/^https?:\/\//i.test(target) ? target : `https://${target}`);
    if (isPlatformAppHost(url.hostname.toLowerCase())) return null;
    return url.toString().replace(/\/$/, "");
  } catch {
    return null;
  }
}

async function findDeploymentTarget(hostname: string): Promise<string | null> {
  const rows = await storage.getDeploymentsByCustomDomain(hostname);
  const deployment = rows.find((row) =>
    row.provider === "digitalocean" &&
    row.providerAppId &&
    !isDeletedStatus(row.status) &&
    getDeploymentTargetUrl(row)
  );
  const target = getDeploymentTargetUrl(deployment);
  if (target) return target;

  const refreshableDeployment = rows.find((row) =>
    row.provider === "digitalocean" &&
    row.providerAppId &&
    !isDeletedStatus(row.status)
  );
  if (!refreshableDeployment?.providerAppId) return null;

  const { getDigitalOceanAppStatus } = await import("../lib/digitalOceanDeploy");
  const status = await getDigitalOceanAppStatus(refreshableDeployment.providerAppId);
  if (!status.providerUrl) return null;

  await storage.updateDeployment(refreshableDeployment.id, {
    status: status.status,
    liveUrl: refreshableDeployment.customDomain ? `https://${refreshableDeployment.customDomain}` : status.liveUrl ?? refreshableDeployment.liveUrl,
    previewUrl: status.providerUrl,
    errorMessage: status.errorMessage ?? null,
  });
  return status.providerUrl;
}

export async function deploymentProxyMiddleware(req: Request, res: Response, next: NextFunction) {
  const hostname = getRequestHost(req);
  if (!isPlatformAppHost(hostname)) return next();

  try {
    const targetBase = await findDeploymentTarget(hostname);
    if (!targetBase) {
      return res.status(404).send("Deployment is not ready for this domain yet.");
    }

    // SSRF guard: the target base comes from user-controlled deployment records.
    // Reject anything that resolves to a loopback/private/metadata address before
    // we make a server-side request to it.
    try {
      await assertUrlAllowed(targetBase);
    } catch {
      return res.status(502).send("Deployment target is not reachable.");
    }

    const target = new URL(targetBase);
    target.pathname = req.originalUrl.split("?")[0] || "/";
    target.search = req.originalUrl.includes("?") ? `?${req.originalUrl.split("?").slice(1).join("?")}` : "";

    const hasBody = !["GET", "HEAD"].includes(req.method.toUpperCase());
    const proxyResponse = await fetch(target, {
      method: req.method,
      headers: buildProxyHeaders(req, target),
      body: hasBody ? (req as any) : undefined,
      redirect: "manual",
      duplex: hasBody ? "half" : undefined,
    } as RequestInit & { duplex?: "half" });

    res.status(proxyResponse.status);
    writeProxyHeaders(proxyResponse, res);
    if (!proxyResponse.body) return res.end();
    Readable.fromWeb(proxyResponse.body as any).pipe(res);
  } catch (error) {
    next(error);
  }
}
