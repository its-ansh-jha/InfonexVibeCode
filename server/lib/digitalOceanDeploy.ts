const DO_API = "https://api.digitalocean.com/v2";

export type BoilerplateType =
  | "react-vite"
  | "node-express"
  | "nextjs"
  | "fastapi"
  | "django"
  | "svelte"
  | "stripe-payment"
  | "openai-chat"
  | "auth-system"
  | "real-time-app"
  | "email-service"
  | "database-orm";

export interface DOAppCreateResult {
  appId: string;
  liveUrl: string | null;
  providerUrl: string | null;
  status: string;
}

export interface DOAppMutationResult {
  appId: string;
  liveUrl: string | null;
  providerUrl: string | null;
  status: string;
}

export interface DOAppStatus {
  status: string;
  liveUrl: string | null;
  providerUrl: string | null;
  errorMessage: string | null;
}

export interface DOAppPublicInfo {
  appId: string;
  liveUrl: string | null;
  defaultIngress: string | null;
  domains: Array<{ domain: string; type: string }>;
}

interface DOGitHubSource {
  repo: string;
  branch: string;
  deploy_on_push: boolean;
}

interface DOEnvVar {
  key: string;
  value: string;
  scope?: "RUN_TIME" | "BUILD_TIME" | "RUN_AND_BUILD_TIME";
  type?: "GENERAL" | "SECRET";
}

interface DOStaticSite {
  name: string;
  github: DOGitHubSource;
  build_command?: string;
  output_dir?: string;
  environment_slug?: string;
  index_document?: string;
  catchall_document?: string;
  envs?: DOEnvVar[];
}

interface DOService {
  name: string;
  github: DOGitHubSource;
  build_command?: string;
  run_command?: string;
  environment_slug?: string;
  instance_size_slug?: string;
  instance_count?: number;
  http_port?: number;
  envs?: DOEnvVar[];
  source_dir?: string;
}

interface DOAppDomain {
  domain: string;
  type: "DEFAULT" | "PRIMARY" | "ALIAS";
  wildcard?: boolean;
  zone?: string;
  minimum_tls_version?: "1.2" | "1.3";
}

interface DOAppSpec {
  name: string;
  region?: string;
  static_sites?: DOStaticSite[];
  services?: DOService[];
  domains?: DOAppDomain[];
}

type DOApp = {
  id: string;
  spec?: DOAppSpec;
  phase?: string;
  live_url?: string | null;
  default_ingress?: string | null;
  active_deployment?: { phase?: string };
  in_progress_deployment?: { phase?: string };
};

function getToken(): string {
  const token = process.env.DIGITALOCEAN_API_TOKEN;
  if (!token) throw new Error("DIGITALOCEAN_API_TOKEN is not configured");
  return token;
}

function normalizeAppName(input: string): string {
  const cleaned = input
    .toLowerCase()
    .replace(/[^a-z0-9-]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 32);
  return cleaned || `app-${Date.now()}`;
}

function normalizeStatus(phase: unknown): string {
  const value = typeof phase === "string" ? phase.toUpperCase() : "";
  if (["ACTIVE", "RUNNING", "LIVE", "DEPLOYED", "SUCCESS"].includes(value)) return "ACTIVE";
  if (["ERROR", "FAILED", "DEPLOY_FAILED"].includes(value)) return "ERROR";
  if (["CANCELED", "CANCELLED", "SUPERSEDED"].includes(value)) return "CANCELED";
  return value || "PENDING_DEPLOY";
}

function buildEnvVars(
  envVars?: Record<string, string>,
  defaults: Record<string, string> = {},
): DOEnvVar[] | undefined {
  const rows: DOEnvVar[] = [];
  const provided = envVars ?? {};
  for (const [key, value] of Object.entries(defaults)) {
    if (provided[key] === undefined) {
      rows.push({
        key,
        value,
        scope: "RUN_AND_BUILD_TIME",
        type: "GENERAL",
      });
    }
  }
  for (const [key, value] of Object.entries(provided)) {
    if (!/^[A-Za-z_][A-Za-z0-9_]*$/.test(key)) continue;
    rows.push({
      key,
      value,
      scope: "RUN_AND_BUILD_TIME",
      type: "SECRET",
    });
  }
  return rows.length ? rows : undefined;
}

function getPrimaryCustomDomain(app: DOApp): string | null {
  const domain = app.spec?.domains?.find((row) => row.type?.toUpperCase() === "PRIMARY")?.domain;
  return domain || null;
}

function normalizeAppResult(app: DOApp, customDomain?: string | null): DOAppMutationResult {
  const providerUrl = app.live_url ?? app.default_ingress ?? null;
  const primaryDomain = customDomain || getPrimaryCustomDomain(app);
  return {
    appId: app.id,
    liveUrl: primaryDomain ? `https://${primaryDomain}` : providerUrl,
    providerUrl,
    status: normalizeStatus(app.in_progress_deployment?.phase ?? app.active_deployment?.phase ?? app.phase ?? "PENDING_DEPLOY"),
  };
}

function buildSpec(options: {
  appName: string;
  repoFullName: string;
  branch: string;
  boilerplateType: BoilerplateType;
  envVars?: Record<string, string>;
  region?: string;
  customDomain?: string;
  customDomainZone?: string;
  userCustomDomain?: string;
}): DOAppSpec {
  const { appName, repoFullName, branch, boilerplateType, envVars, region, customDomain, customDomainZone, userCustomDomain } = options;
  const github: DOGitHubSource = {
    repo: repoFullName,
    branch,
    deploy_on_push: true,
  };

  const spec: DOAppSpec = {
    name: appName,
    region: region || process.env.DIGITALOCEAN_APP_REGION || "nyc",
  };
  const domains: DOAppDomain[] = [];
  if (customDomain) {
    domains.push({
        domain: customDomain,
        type: "PRIMARY",
        wildcard: false,
        zone: customDomainZone,
        minimum_tls_version: "1.2",
    });
  }
  if (userCustomDomain) {
    domains.push({
      domain: userCustomDomain,
      type: "ALIAS",
      wildcard: false,
      minimum_tls_version: "1.2",
    });
  }
  if (domains.length) spec.domains = domains;

  switch (boilerplateType) {
    case "react-vite":
    case "svelte":
    case "stripe-payment":
    case "openai-chat":
      spec.static_sites = [
        {
          name: "web",
          github,
          environment_slug: "node-js",
          build_command: "npm install && npm run build",
          output_dir: "dist",
          index_document: "index.html",
          catchall_document: "index.html",
          envs: buildEnvVars(envVars),
        },
      ];
      return spec;

    case "nextjs":
      spec.services = [
        {
          name: "web",
          github,
          environment_slug: "node-js",
          build_command: "npm install && npm run build",
          run_command: "npm start -- -p $PORT",
          instance_size_slug: "apps-s-1vcpu-0.5gb",
          instance_count: 1,
          http_port: 3000,
          envs: buildEnvVars(envVars, { PORT: "3000" }),
        },
      ];
      return spec;

    case "node-express":
      spec.services = [
        {
          name: "api",
          github,
          environment_slug: "node-js",
          build_command: "npm install && npm run build",
          run_command: "npm start",
          instance_size_slug: "apps-s-1vcpu-0.5gb",
          instance_count: 1,
          http_port: 8080,
          envs: buildEnvVars(envVars, { NODE_ENV: "production", PORT: "8080" }),
        },
      ];
      return spec;

    case "auth-system":
      spec.services = [
        {
          name: "api",
          github,
          environment_slug: "node-js",
          build_command: "npm install && (npm install --no-save tsx typescript @types/node || true)",
          run_command: "npx tsx backend/server.ts",
          instance_size_slug: "apps-s-1vcpu-0.5gb",
          instance_count: 1,
          http_port: 3001,
          envs: buildEnvVars(envVars, { NODE_ENV: "production" }),
        },
      ];
      return spec;

    case "real-time-app":
      spec.services = [
        {
          name: "api",
          github,
          environment_slug: "node-js",
          build_command: "npm install && (npm install --no-save express tsx typescript @types/node || true)",
          run_command: "npx tsx server.ts",
          instance_size_slug: "apps-s-1vcpu-0.5gb",
          instance_count: 1,
          http_port: 3001,
          envs: buildEnvVars(envVars, { NODE_ENV: "production" }),
        },
      ];
      return spec;

    case "email-service":
      spec.services = [
        {
          name: "api",
          github,
          environment_slug: "node-js",
          build_command: "npm install && (npm install --no-save tsx typescript @types/node || true)",
          run_command: "npx tsx server.ts",
          instance_size_slug: "apps-s-1vcpu-0.5gb",
          instance_count: 1,
          http_port: 3001,
          envs: buildEnvVars(envVars, { NODE_ENV: "production" }),
        },
      ];
      return spec;

    case "database-orm":
      spec.services = [
        {
          name: "api",
          github,
          environment_slug: "node-js",
          build_command: "npm install && (npx prisma generate || true)",
          run_command: "npx tsx server.ts",
          instance_size_slug: "apps-s-1vcpu-0.5gb",
          instance_count: 1,
          http_port: 3001,
          envs: buildEnvVars(envVars, { NODE_ENV: "production" }),
        },
      ];
      return spec;

    case "fastapi":
      spec.services = [
        {
          name: "api",
          github,
          environment_slug: "python",
          build_command: "pip install -r requirements.txt",
          run_command: "uvicorn app.main:app --host 0.0.0.0 --port 8080",
          instance_size_slug: "apps-s-1vcpu-0.5gb",
          instance_count: 1,
          http_port: 8080,
          envs: buildEnvVars(envVars),
        },
      ];
      return spec;

    case "django":
      spec.services = [
        {
          name: "web",
          github,
          environment_slug: "python",
          build_command:
            "pip install -r requirements.txt gunicorn && (python manage.py collectstatic --noinput || true)",
          run_command:
            "gunicorn config.wsgi --bind 0.0.0.0:8080 || python manage.py runserver 0.0.0.0:8080",
          instance_size_slug: "apps-s-1vcpu-0.5gb",
          instance_count: 1,
          http_port: 8080,
          envs: buildEnvVars(envVars, { DEBUG: "False", ALLOWED_HOSTS: "*" }),
        },
      ];
      return spec;

    default: {
      const exhaustive: never = boilerplateType;
      throw new Error(`Unsupported boilerplate: ${exhaustive}`);
    }
  }
}

async function doFetch(path: string, init?: RequestInit): Promise<any> {
  const res = await fetch(`${DO_API}${path}`, {
    ...init,
    headers: {
      "Content-Type": "application/json",
      Authorization: `Bearer ${getToken()}`,
      ...(init?.headers ?? {}),
    },
  });
  const text = await res.text();
  if (!res.ok) {
    throw new Error(
      `DigitalOcean API ${res.status} on ${path}: ${text.slice(0, 500)}`,
    );
  }
  return text ? JSON.parse(text) : {};
}

export async function createDigitalOceanApp(options: {
  projectName: string;
  repoFullName: string;
  branch: string;
  boilerplateType: BoilerplateType;
  envVars?: Record<string, string>;
  customDomain?: string;
  customDomainZone?: string;
  userCustomDomain?: string;
}): Promise<DOAppCreateResult> {
  const appName = normalizeAppName(
    `${options.projectName}-${Math.random().toString(36).slice(2, 6)}`,
  );
  const spec = buildSpec({ ...options, appName });
  const body = await doFetch("/apps", {
    method: "POST",
    body: JSON.stringify({ spec }),
  });
  return normalizeAppResult(body.app, options.customDomain);
}

export async function updateDigitalOceanApp(options: {
  appId: string;
  repoFullName: string;
  branch: string;
  boilerplateType: BoilerplateType;
  envVars?: Record<string, string>;
  customDomain?: string;
  customDomainZone?: string;
  userCustomDomain?: string;
}): Promise<DOAppMutationResult> {
  const existing = await doFetch(`/apps/${options.appId}`);
  const existingApp = existing.app as DOApp;
  if (!existingApp?.spec?.name) {
    throw new Error("DigitalOcean app spec is missing a name");
  }
  const spec = buildSpec({
    appName: existingApp.spec.name,
    region: existingApp.spec.region,
    repoFullName: options.repoFullName,
    branch: options.branch,
    boilerplateType: options.boilerplateType,
    envVars: options.envVars,
    customDomain: options.customDomain,
    customDomainZone: options.customDomainZone,
    userCustomDomain: options.userCustomDomain,
  });
  const body = await doFetch(`/apps/${options.appId}`, {
    method: "PUT",
    body: JSON.stringify({ spec }),
  });
  return normalizeAppResult(body.app, options.customDomain);
}

export async function getDigitalOceanAppPublicInfo(appId: string): Promise<DOAppPublicInfo> {
  const body = await doFetch(`/apps/${appId}`);
  const app = body.app as DOApp;
  return {
    appId: app.id,
    liveUrl: app.live_url ?? null,
    defaultIngress: app.default_ingress ?? null,
    domains: (app.spec?.domains ?? []).map((domain) => ({
      domain: domain.domain,
      type: domain.type,
    })),
  };
}

export async function updateDigitalOceanAppUserDomain(options: {
  appId: string;
  userDomain: string;
}): Promise<DOAppMutationResult> {
  const existing = await doFetch(`/apps/${options.appId}`);
  const existingApp = existing.app as DOApp;
  if (!existingApp?.spec?.name) {
    throw new Error("DigitalOcean app spec is missing a name");
  }

  const nextDomains = (existingApp.spec.domains ?? [])
    .filter((domain) => domain.type === "PRIMARY")
    .filter((domain) => domain.domain !== options.userDomain);
  nextDomains.push({
    domain: options.userDomain,
    type: "ALIAS",
    wildcard: false,
    minimum_tls_version: "1.2",
  });

  const body = await doFetch(`/apps/${options.appId}`, {
    method: "PUT",
    body: JSON.stringify({
      spec: {
        ...existingApp.spec,
        domains: nextDomains,
      },
    }),
  });
  return normalizeAppResult(body.app);
}

export async function deleteDigitalOceanApp(appId: string): Promise<void> {
  try {
    await doFetch(`/apps/${appId}`, { method: "DELETE" });
  } catch (error: any) {
    const message = String(error?.message || "");
    if (message.includes("DigitalOcean API 404")) return;
    throw error;
  }
}

export async function getDigitalOceanAppStatus(
  appId: string,
): Promise<DOAppStatus> {
  const body = await doFetch(`/apps/${appId}`);
  const app = body.app;
  const activeDep = app.active_deployment;
  const inProgressDep = app.in_progress_deployment;
  const dep = inProgressDep ?? activeDep;
  const phase: string = dep?.phase ?? app.phase ?? "UNKNOWN";
  const errorMessage =
    dep?.progress?.error_steps?.[0]?.reason?.message ??
    dep?.progress?.error_steps?.[0]?.reason?.code ??
    null;
  const primaryDomain = getPrimaryCustomDomain(app);
  const providerUrl = app.live_url ?? app.default_ingress ?? null;
  return {
    status: normalizeStatus(phase),
    liveUrl: primaryDomain ? `https://${primaryDomain}` : providerUrl,
    providerUrl,
    errorMessage,
  };
}
