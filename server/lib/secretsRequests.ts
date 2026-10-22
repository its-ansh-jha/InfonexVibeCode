import { randomUUID } from "crypto";

export type SecretsRequestKey = {
  name: string;
  description?: string;
  alreadySet?: boolean;
};

export type SecretsRequestSnapshot = {
  requestId: string;
  projectId: string;
  reason?: string;
  keys: SecretsRequestKey[];
  createdAt: number;
  expiresAt: number;
};

type Pending = {
  resolve: (values: Record<string, string> | null) => void;
  timer: NodeJS.Timeout;
} & SecretsRequestSnapshot;

type CompletedRequest = {
  projectId: string;
  status: "resolved" | "cancelled" | "expired";
  completedAt: number;
};

const pending = new Map<string, Pending>();
const completed = new Map<string, CompletedRequest>();
const DEFAULT_TIMEOUT_MS = 60 * 60 * 1000;
const COMPLETED_TTL_MS = 60 * 60 * 1000;

function pruneCompleted() {
  const cutoff = Date.now() - COMPLETED_TTL_MS;
  for (const [requestId, entry] of completed) {
    if (entry.completedAt < cutoff) {
      completed.delete(requestId);
    }
  }
}

function rememberCompleted(
  requestId: string,
  projectId: string,
  status: CompletedRequest["status"],
) {
  pruneCompleted();
  completed.set(requestId, { projectId, status, completedAt: Date.now() });
}

export function createSecretsRequest(
  projectId: string,
  payload: { keys?: SecretsRequestKey[]; reason?: string } = {},
  timeoutMs = DEFAULT_TIMEOUT_MS,
): { requestId: string; promise: Promise<Record<string, string> | null> } {
  const requestId = randomUUID();
  const createdAt = Date.now();
  const expiresAt = createdAt + timeoutMs;
  const promise = new Promise<Record<string, string> | null>((resolve) => {
    const timer = setTimeout(() => {
      pending.delete(requestId);
      rememberCompleted(requestId, projectId, "expired");
      resolve(null);
    }, timeoutMs);
    pending.set(requestId, {
      requestId,
      projectId,
      reason: payload.reason,
      keys: payload.keys || [],
      createdAt,
      expiresAt,
      resolve,
      timer,
    });
  });
  return { requestId, promise };
}

export function resolveSecretsRequest(
  requestId: string,
  projectId: string,
  values: Record<string, string> | null,
): { ok: boolean; status: "resolved" | "cancelled" | "already_resolved" | "expired" | "missing" | "project_mismatch" } {
  const p = pending.get(requestId);
  if (!p) {
    const done = completed.get(requestId);
    if (!done) return { ok: false, status: "missing" };
    if (done.projectId !== projectId) return { ok: false, status: "project_mismatch" };
    if (done.status === "expired") return { ok: false, status: "expired" };
    return { ok: true, status: "already_resolved" };
  }
  if (p.projectId !== projectId) return { ok: false, status: "project_mismatch" };
  clearTimeout(p.timer);
  pending.delete(requestId);
  const status = values ? "resolved" : "cancelled";
  rememberCompleted(requestId, projectId, status);
  p.resolve(values);
  return { ok: true, status };
}

export function listPendingSecretsRequests(projectId: string): SecretsRequestSnapshot[] {
  const now = Date.now();
  const requests: SecretsRequestSnapshot[] = [];
  for (const request of pending.values()) {
    if (request.projectId !== projectId || request.expiresAt <= now) continue;
    requests.push({
      requestId: request.requestId,
      projectId: request.projectId,
      reason: request.reason,
      keys: request.keys,
      createdAt: request.createdAt,
      expiresAt: request.expiresAt,
    });
  }
  requests.sort((a, b) => a.createdAt - b.createdAt);
  return requests;
}
