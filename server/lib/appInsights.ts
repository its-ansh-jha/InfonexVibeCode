// Reads back the telemetry that deployInjections.ts wires into deployed user
// apps: runtime errors from Sentry (tagged with the project id) and pageviews
// from SimpleAnalytics (keyed by the deployment hostname).

const SENTRY_API_BASE = "https://sentry.io/api/0";
const SIMPLE_ANALYTICS_BASE = "https://simpleanalytics.com";

const CACHE_TTL_MS = 5 * 60 * 1000;
const cache = new Map<string, { expiresAt: number; value: unknown }>();

async function cached<T>(key: string, load: () => Promise<T>): Promise<T> {
  const hit = cache.get(key);
  if (hit && hit.expiresAt > Date.now()) return hit.value as T;
  const value = await load();
  cache.set(key, { expiresAt: Date.now() + CACHE_TTL_MS, value });
  return value;
}

function sentryConfig(): { token: string; org: string; project: string } | null {
  const token = process.env.SENTRY_API_TOKEN || "";
  const org = process.env.SENTRY_ORG || "";
  const project = process.env.SENTRY_PROJECT_SLUG || "";
  return token && org && project ? { token, org, project } : null;
}

export function isErrorMonitoringConfigured(): boolean {
  return sentryConfig() !== null;
}

export function isAnalyticsConfigured(): boolean {
  return !!process.env.SIMPLE_ANALYTICS_API_KEY;
}

export interface AppError {
  id: string;
  title: string;
  culprit?: string;
  level?: string;
  count: number;
  userCount: number;
  lastSeen?: string;
  permalink?: string;
  /** Human-readable message used to seed the "Fix with AI" chat prompt. */
  message: string;
}

export async function getProjectErrors(projectId: string, limit = 10): Promise<AppError[]> {
  const config = sentryConfig();
  if (!config) return [];

  return await cached(`errors:${projectId}:${limit}`, async () => {
    const params = new URLSearchParams({
      query: `is:unresolved infonex_project_id:${projectId}`,
      statsPeriod: "14d",
      limit: String(Math.max(1, Math.min(limit, 25))),
    });
    const res = await fetch(
      `${SENTRY_API_BASE}/projects/${encodeURIComponent(config.org)}/${encodeURIComponent(config.project)}/issues/?${params.toString()}`,
      { headers: { Authorization: `Bearer ${config.token}` } },
    );
    if (!res.ok) {
      throw new Error(`Sentry error ${res.status}: ${res.statusText}`);
    }
    const issues: any[] = await res.json();
    return (Array.isArray(issues) ? issues : []).map((issue) => {
      const value = issue?.metadata?.value || issue?.culprit || "";
      return {
        id: String(issue.id),
        title: String(issue.title || issue?.metadata?.type || "Unknown error"),
        culprit: issue.culprit || undefined,
        level: issue.level || undefined,
        count: Number(issue.count || 0),
        userCount: Number(issue.userCount || 0),
        lastSeen: issue.lastSeen || undefined,
        permalink: issue.permalink || undefined,
        message: [issue.title, value, issue.culprit].filter(Boolean).join(" — "),
      };
    });
  });
}

export interface AppStats {
  hostname: string;
  pageviews: number;
  visitors: number;
  periodDays: number;
}

export async function getAppStats(hostname: string, periodDays = 30): Promise<AppStats | null> {
  const apiKey = process.env.SIMPLE_ANALYTICS_API_KEY || "";
  if (!apiKey || !hostname) return null;

  return await cached(`stats:${hostname}:${periodDays}`, async () => {
    const params = new URLSearchParams({
      version: "5",
      fields: "pageviews,visitors",
      start: `today-${periodDays}d`,
      end: "today",
    });
    const res = await fetch(`${SIMPLE_ANALYTICS_BASE}/${encodeURIComponent(hostname)}.json?${params.toString()}`, {
      headers: { "Api-Key": apiKey, "User-Agent": "InfonexAgent" },
    });
    if (!res.ok) {
      // A site with no traffic yet has no SimpleAnalytics record — report zeroes
      // rather than surfacing an error the user can't act on.
      if (res.status === 404) {
        return { hostname, pageviews: 0, visitors: 0, periodDays };
      }
      throw new Error(`SimpleAnalytics error ${res.status}: ${res.statusText}`);
    }
    const data: any = await res.json();
    return {
      hostname,
      pageviews: Number(data?.pageviews || 0),
      visitors: Number(data?.visitors || 0),
      periodDays,
    };
  });
}
