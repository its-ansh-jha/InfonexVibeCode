import { executeShellCommand } from "./e2b";
import { storage } from "../storage";
import { assertUrlAllowed } from "./ssrfGuard";

const OUTPUT_LIMIT = 4000;

function clip(text: string): string {
  if (!text) return "";
  if (text.length <= OUTPUT_LIMIT) return text;
  return `${text.slice(0, OUTPUT_LIMIT / 2)}\n... [truncated] ...\n${text.slice(-OUTPUT_LIMIT / 2)}`;
}

function shellQuote(value: string): string {
  return `'${String(value).replace(/'/g, `'\\''`)}'`;
}

async function runGit(projectId: string, gitArgs: string): Promise<{ stdout: string; stderr: string; exitCode: number }> {
  // Init a repo lazily so git tools work on fresh sandboxes that never ran git.
  const cmd = `git rev-parse --is-inside-work-tree >/dev/null 2>&1 || git init -q; git ${gitArgs}`;
  const result = await executeShellCommand(projectId, cmd);
  return {
    stdout: clip(result.stdout || ""),
    stderr: clip(result.stderr || ""),
    exitCode: result.exitCode || 0,
  };
}

export async function gitStatus(projectId: string) {
  const branch = await runGit(projectId, "branch --show-current");
  const status = await runGit(projectId, "status --short");
  return {
    branch: branch.stdout.trim() || "(no branch)",
    status: status.stdout.trim() || "(clean working tree)",
    exitCode: status.exitCode,
  };
}

export async function gitDiff(projectId: string, opts: { path?: string; staged?: boolean } = {}) {
  const parts = ["diff", "--stat", "-p"];
  if (opts.staged) parts.push("--cached");
  if (opts.path) parts.push("--", shellQuote(opts.path));
  const result = await runGit(projectId, parts.join(" "));
  return {
    diff: result.stdout.trim() || "(no changes)",
    stderr: result.stderr,
    exitCode: result.exitCode,
  };
}

export async function gitLog(projectId: string, opts: { count?: number; path?: string } = {}) {
  const count = Math.min(Math.max(Math.floor(opts.count ?? 10), 1), 50);
  const parts = [`log --oneline -n ${count}`];
  if (opts.path) parts.push(`-- ${shellQuote(opts.path)}`);
  const result = await runGit(projectId, parts.join(" "));
  return {
    log: result.stdout.trim() || "(no commits yet)",
    stderr: result.stderr,
    exitCode: result.exitCode,
  };
}

export async function httpRequest(opts: {
  url: string;
  method?: string;
  headers?: Record<string, string>;
  body?: string;
  timeout_ms?: number;
}) {
  const url = String(opts.url || "");
  if (!/^https?:\/\//i.test(url)) {
    throw new Error("http_request requires an http:// or https:// URL");
  }
  // Resolve the hostname and reject internal/private/metadata addresses. Doing
  // the check against the resolved IP (rather than a hostname regex) also stops
  // DNS-rebinding attacks that point a public name at 127.0.0.1 / 169.254.x.x.
  try {
    await assertUrlAllowed(url);
  } catch {
    throw new Error("http_request cannot target internal/private addresses. Use the sandbox preview URL for the project's own server.");
  }

  const method = (opts.method || "GET").toUpperCase();
  const timeout = Math.min(Math.max(Math.floor(opts.timeout_ms ?? 15000), 1000), 30000);
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeout);
  const startedAt = Date.now();
  try {
    const response = await fetch(url, {
      method,
      headers: opts.headers && typeof opts.headers === "object" ? opts.headers : undefined,
      body: method !== "GET" && method !== "HEAD" && typeof opts.body === "string" ? opts.body : undefined,
      signal: controller.signal,
      redirect: "follow",
    });
    const bodyText = method === "HEAD" ? "" : await response.text();
    const headers: Record<string, string> = {};
    response.headers.forEach((value, key) => {
      headers[key] = value;
    });
    return {
      status: response.status,
      statusText: response.statusText,
      durationMs: Date.now() - startedAt,
      headers,
      body: clip(bodyText),
      bodyTruncated: bodyText.length > OUTPUT_LIMIT,
    };
  } finally {
    clearTimeout(timer);
  }
}

export async function runLint(projectId: string, path?: string) {
  const target = path ? shellQuote(path) : ".";
  let hasEslint = false;
  try {
    const files = await storage.getFilesByProjectId(projectId);
    hasEslint = files.some((f) =>
      /^(\.eslintrc(\.(js|cjs|json|yml|yaml))?|eslint\.config\.(js|mjs|cjs|ts))$/.test(f.path),
    );
  } catch {}

  const command = hasEslint
    ? `npx eslint ${target} --max-warnings=50 2>&1 | tail -c 4000`
    : `npx tsc --noEmit 2>&1 | tail -c 4000`;
  const result = await executeShellCommand(projectId, command);
  const output = `${result.stdout || ""}${result.stderr ? `\n${result.stderr}` : ""}`.trim();
  return {
    tool: hasEslint ? "eslint" : "tsc",
    passed: (result.exitCode || 0) === 0,
    output: clip(output) || "(no issues found)",
    exitCode: result.exitCode || 0,
  };
}

export async function formatCode(projectId: string, path?: string) {
  const target = path ? shellQuote(path) : "$( [ -d src ] && echo src || echo . )";
  const command = `npx prettier --write ${target} 2>&1 | tail -c 3000`;
  const result = await executeShellCommand(projectId, command);
  const output = `${result.stdout || ""}${result.stderr ? `\n${result.stderr}` : ""}`.trim();
  return {
    success: (result.exitCode || 0) === 0,
    output: clip(output) || "(nothing to format)",
    exitCode: result.exitCode || 0,
  };
}
