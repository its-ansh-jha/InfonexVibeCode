type DigitalOceanDatabase = {
  id: string;
  name: string;
  status?: string;
  connection?: {
    host?: string;
    port?: number;
    user?: string;
    database?: string;
    ssl?: boolean;
    uri?: string;
  };
};

type DigitalOceanUser = {
  name: string;
  password?: string;
};

export type DigitalOceanPostgresProvision = {
  provider: "digitalocean";
  clusterId: string;
  clusterName?: string;
  clusterStatus?: string;
  databaseName: string;
  userName: string;
  password: string;
  host: string;
  port: number;
  databaseUrl: string;
  sslMode: "require";
  createdCluster: boolean;
  createdDatabase: boolean;
  createdUser: boolean;
};

const DO_API_BASE = "https://api.digitalocean.com/v2";

function digitalOceanToken(): string {
  return process.env.DIGITALOCEAN_API_TOKEN || process.env.DO_API_TOKEN || "";
}

function configuredClusterId(): string {
  return process.env.DIGITALOCEAN_DATABASE_CLUSTER_ID || process.env.DO_DATABASE_CLUSTER_ID || "";
}

function autoCreateClusterEnabled(): boolean {
  return /^(1|true|yes)$/i.test(
    process.env.DIGITALOCEAN_AUTO_CREATE_CLUSTER ||
      process.env.DO_AUTO_CREATE_DATABASE_CLUSTER ||
      "",
  );
}

function sanitizeIdentifier(prefix: string, value: string, maxLength = 48): string {
  const cleaned = value
    .toLowerCase()
    .replace(/[^a-z0-9_]+/g, "_")
    .replace(/^_+|_+$/g, "")
    .replace(/_+/g, "_");
  const suffix = cleaned || Date.now().toString(36);
  return `${prefix}_${suffix}`.slice(0, maxLength).replace(/_+$/g, "");
}

function projectSuffix(projectId: string): string {
  return projectId.replace(/[^a-zA-Z0-9]/g, "").slice(0, 24) || Date.now().toString(36);
}

function redactDatabaseUrl(databaseUrl: string): string {
  return databaseUrl.replace(/:\/\/([^:]+):([^@]+)@/, "://$1:[redacted]@");
}

export function redactDigitalOceanDatabaseUrl(databaseUrl: string): string {
  return redactDatabaseUrl(databaseUrl);
}

async function doApi<T>(path: string, init: RequestInit = {}): Promise<T> {
  const token = digitalOceanToken();
  if (!token) throw new Error("DIGITALOCEAN_API_TOKEN is not configured.");

  const response = await fetch(`${DO_API_BASE}${path}`, {
    ...init,
    headers: {
      Authorization: `Bearer ${token}`,
      "Content-Type": "application/json",
      ...(init.headers || {}),
    },
  });

  const text = await response.text();
  const body = text ? JSON.parse(text) : {};
  if (!response.ok) {
    const message = body?.message || body?.id || response.statusText;
    throw new Error(`DigitalOcean API ${response.status}: ${message}`);
  }
  return body as T;
}

async function getCluster(clusterId: string): Promise<DigitalOceanDatabase> {
  const body = await doApi<{ database: DigitalOceanDatabase }>(`/databases/${clusterId}`);
  return body.database;
}

async function createCluster(): Promise<DigitalOceanDatabase> {
  const name = (process.env.DIGITALOCEAN_DATABASE_CLUSTER_NAME || `infonex-${Date.now().toString(36)}`)
    .toLowerCase()
    .replace(/[^a-z0-9-]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 63);
  const body = await doApi<{ database: DigitalOceanDatabase }>("/databases", {
    method: "POST",
    body: JSON.stringify({
      name,
      engine: "pg",
      version: process.env.DIGITALOCEAN_DATABASE_VERSION || "14",
      region: process.env.DIGITALOCEAN_DATABASE_REGION || "nyc3",
      size: process.env.DIGITALOCEAN_DATABASE_SIZE || "db-s-1vcpu-1gb",
      num_nodes: Number(process.env.DIGITALOCEAN_DATABASE_NODES || 1),
      tags: ["infonex", "managed-by-infonexagent"],
    }),
  });
  return body.database;
}

async function waitForClusterOnline(clusterId: string): Promise<DigitalOceanDatabase> {
  const timeoutMs = Number(process.env.DIGITALOCEAN_DATABASE_CREATE_TIMEOUT_MS || 360_000);
  const startedAt = Date.now();
  let last = await getCluster(clusterId);
  while (Date.now() - startedAt < timeoutMs) {
    if ((last.status || "").toLowerCase() === "online" && last.connection?.host) return last;
    await new Promise((resolve) => setTimeout(resolve, 15_000));
    last = await getCluster(clusterId);
  }
  return last;
}

async function listDatabases(clusterId: string): Promise<Array<{ name: string }>> {
  const body = await doApi<{ dbs: Array<{ name: string }> }>(`/databases/${clusterId}/dbs`);
  return body.dbs || [];
}

async function ensureDatabase(clusterId: string, databaseName: string): Promise<{ created: boolean }> {
  const existing = await listDatabases(clusterId);
  if (existing.some((db) => db.name === databaseName)) return { created: false };

  try {
    await doApi(`/databases/${clusterId}/dbs`, {
      method: "POST",
      body: JSON.stringify({ name: databaseName }),
    });
    return { created: true };
  } catch (error: any) {
    if (String(error?.message || "").includes("422")) return { created: false };
    throw error;
  }
}

async function createUser(clusterId: string, baseUserName: string): Promise<{ user: DigitalOceanUser; created: boolean }> {
  const attempts = [
    baseUserName,
    `${baseUserName.slice(0, 38)}_${Date.now().toString(36).slice(-6)}`,
  ];

  let lastError: any;
  for (const userName of attempts) {
    try {
      const body = await doApi<{ user: DigitalOceanUser }>(`/databases/${clusterId}/users`, {
        method: "POST",
        body: JSON.stringify({ name: userName }),
      });
      return { user: body.user, created: true };
    } catch (error: any) {
      lastError = error;
      if (!String(error?.message || "").includes("422")) throw error;
    }
  }
  throw lastError;
}

export async function provisionDigitalOceanPostgres(options: {
  projectId: string;
  projectName?: string | null;
}): Promise<DigitalOceanPostgresProvision | null> {
  if (!digitalOceanToken()) return null;

  let clusterId = configuredClusterId();
  let createdCluster = false;
  if (!clusterId) {
    if (!autoCreateClusterEnabled()) return null;
    const cluster = await createCluster();
    clusterId = cluster.id;
    createdCluster = true;
  }

  const cluster = await waitForClusterOnline(clusterId);
  if (!cluster.connection?.host || !cluster.connection?.port) {
    throw new Error(`DigitalOcean database cluster ${clusterId} is not online yet. Current status: ${cluster.status || "unknown"}.`);
  }

  const suffix = projectSuffix(options.projectId);
  const databaseName = sanitizeIdentifier("infonex", suffix, 42);
  const userName = sanitizeIdentifier("u", suffix, 42);
  const database = await ensureDatabase(clusterId, databaseName);
  const user = await createUser(clusterId, userName);
  if (!user.user.password) {
    throw new Error("DigitalOcean did not return a password for the created database user.");
  }

  const host = cluster.connection.host;
  const port = Number(cluster.connection.port);
  const databaseUrl = [
    "postgresql://",
    encodeURIComponent(user.user.name),
    ":",
    encodeURIComponent(user.user.password),
    "@",
    host,
    ":",
    String(port),
    "/",
    encodeURIComponent(databaseName),
    "?sslmode=require",
  ].join("");

  return {
    provider: "digitalocean",
    clusterId,
    clusterName: cluster.name,
    clusterStatus: cluster.status,
    databaseName,
    userName: user.user.name,
    password: user.user.password,
    host,
    port,
    databaseUrl,
    sslMode: "require",
    createdCluster,
    createdDatabase: database.created,
    createdUser: user.created,
  };
}
