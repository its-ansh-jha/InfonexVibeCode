export const DEFAULT_SANDBOX_PREVIEW_BASE_DOMAIN = "sandbox.infonex.tech";
export const SANDBOX_SUBDOMAIN_LENGTH = 12;

const SUBDOMAIN_PATTERN = /^[a-z][a-z0-9]{11}$/;

export function isValidSandboxSubdomain(value: string): boolean {
  return SUBDOMAIN_PATTERN.test(value);
}

export function normalizeSandboxBaseDomain(value?: string | null): string {
  const cleaned = String(value || DEFAULT_SANDBOX_PREVIEW_BASE_DOMAIN)
    .trim()
    .toLowerCase()
    .replace(/^https?:\/\//, "")
    .replace(/\/.*$/, "")
    .replace(/^\*\./, "")
    .replace(/\.+$/g, "");
  return cleaned || DEFAULT_SANDBOX_PREVIEW_BASE_DOMAIN;
}

export function buildSandboxPreviewUrl(subdomain: string, baseDomain?: string | null): string {
  return `https://${subdomain}.${normalizeSandboxBaseDomain(baseDomain)}`;
}
