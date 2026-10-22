export const DEFAULT_DEPLOYMENT_APPS_BASE_DOMAIN = "apps.infonex.tech";
export const DEPLOYMENT_SUBDOMAIN_MIN_LENGTH = 3;
export const DEPLOYMENT_SUBDOMAIN_MAX_LENGTH = 63;

const SUBDOMAIN_PATTERN = /^[a-z0-9](?:[a-z0-9-]*[a-z0-9])?$/;
const RESERVED_SUBDOMAINS = new Set([
  "admin",
  "api",
  "app",
  "apps",
  "billing",
  "dashboard",
  "help",
  "infonex",
  "mail",
  "ns1",
  "ns2",
  "ns3",
  "smtp",
  "support",
  "www",
]);

export function sanitizeDeploymentSubdomain(input: string): string {
  return input
    .toLowerCase()
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/-+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, DEPLOYMENT_SUBDOMAIN_MAX_LENGTH)
    .replace(/-+$/g, "");
}

export function suggestDeploymentSubdomain(projectName: string, projectId?: string | null): string {
  const base = sanitizeDeploymentSubdomain(projectName);
  const suffix = sanitizeDeploymentSubdomain(String(projectId || "").slice(0, 8));
  if (base.length >= DEPLOYMENT_SUBDOMAIN_MIN_LENGTH && !RESERVED_SUBDOMAINS.has(base)) {
    return base;
  }
  const fallback = [base || "app", suffix].filter(Boolean).join("-");
  return sanitizeDeploymentSubdomain(fallback) || "app";
}

export function validateDeploymentSubdomain(value: string): string | null {
  if (!value) return "Subdomain is required";
  if (value.length < DEPLOYMENT_SUBDOMAIN_MIN_LENGTH) {
    return `Subdomain must be at least ${DEPLOYMENT_SUBDOMAIN_MIN_LENGTH} characters`;
  }
  if (value.length > DEPLOYMENT_SUBDOMAIN_MAX_LENGTH) {
    return `Subdomain must be ${DEPLOYMENT_SUBDOMAIN_MAX_LENGTH} characters or fewer`;
  }
  if (!SUBDOMAIN_PATTERN.test(value)) {
    return "Use lowercase letters, numbers, and hyphens only";
  }
  if (RESERVED_SUBDOMAINS.has(value)) {
    return "This subdomain is reserved";
  }
  return null;
}

export function normalizeDeploymentBaseDomain(value?: string | null): string {
  const cleaned = String(value || DEFAULT_DEPLOYMENT_APPS_BASE_DOMAIN)
    .trim()
    .toLowerCase()
    .replace(/^https?:\/\//, "")
    .replace(/^www\./, "")
    .replace(/\/.*$/, "")
    .replace(/^\*\./, "")
    .replace(/\.+$/g, "");
  return cleaned || DEFAULT_DEPLOYMENT_APPS_BASE_DOMAIN;
}

export function buildDeploymentDomain(subdomain: string, baseDomain?: string | null): string {
  return `${subdomain}.${normalizeDeploymentBaseDomain(baseDomain)}`;
}
