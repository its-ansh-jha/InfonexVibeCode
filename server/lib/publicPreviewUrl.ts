import { randomInt } from "node:crypto";
import type { Project } from "@shared/schema";
import {
  buildSandboxPreviewUrl,
  normalizeSandboxBaseDomain,
  SANDBOX_SUBDOMAIN_LENGTH,
} from "@shared/sandboxDomains";
import { storage } from "../storage";

const LETTERS = "abcdefghijklmnopqrstuvwxyz";
const ALPHANUM = "abcdefghijklmnopqrstuvwxyz0123456789";

export function sandboxPreviewEnabled(): boolean {
  return !!process.env.SANDBOX_PREVIEW_BASE_DOMAIN;
}

export function getSandboxPreviewBaseDomain(): string {
  return normalizeSandboxBaseDomain(process.env.SANDBOX_PREVIEW_BASE_DOMAIN);
}

export function generateSandboxSubdomain(): string {
  let token = LETTERS[randomInt(LETTERS.length)];
  for (let i = 1; i < SANDBOX_SUBDOMAIN_LENGTH; i++) {
    token += ALPHANUM[randomInt(ALPHANUM.length)];
  }
  return token;
}

export async function ensureSandboxSubdomain(project: Project): Promise<string> {
  if (project.sandboxSubdomain) return project.sandboxSubdomain;

  for (let attempt = 0; attempt < 5; attempt++) {
    const token = generateSandboxSubdomain();
    try {
      await storage.updateProject(project.id, { sandboxSubdomain: token });
      project.sandboxSubdomain = token;
      return token;
    } catch (error: any) {
      // 23505 = unique violation; regenerate and retry
      if (error?.code !== "23505" && error?.cause?.code !== "23505") throw error;
    }
  }
  throw new Error("Failed to allocate a unique sandbox subdomain");
}

export async function getPublicPreviewUrl(project: Project): Promise<string | null> {
  if (!sandboxPreviewEnabled()) return null;
  const token = await ensureSandboxSubdomain(project);
  return buildSandboxPreviewUrl(token, getSandboxPreviewBaseDomain());
}

/**
 * Copy of the project with the raw E2B sandboxUrl swapped for the branded
 * preview URL. Use at API response boundaries only — the DB keeps the raw URL.
 */
export async function presentProject<T extends Project>(project: T): Promise<T> {
  if (!sandboxPreviewEnabled() || !project.sandboxUrl) return project;
  const publicUrl = await getPublicPreviewUrl(project);
  if (!publicUrl) return project;
  return { ...project, sandboxUrl: publicUrl };
}
