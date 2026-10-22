// Injects Sentry + SimpleAnalytics into the HTML entry of a user app right
// before it is pushed for deployment. This is what powers the "App insights"
// panel: errors and pageviews from deployed apps are tagged with the project id
// so they can be read back per project.

const START_MARKER = "<!-- infonex:monitoring:start -->";
const END_MARKER = "<!-- infonex:monitoring:end -->";
const EXISTING_BLOCK = /<!-- infonex:monitoring:start -->[\s\S]*?<!-- infonex:monitoring:end -->\n?/gi;

export interface DeployFile {
  path: string;
  content: string;
}

export function sentryDsn(): string {
  return process.env.USER_APPS_SENTRY_DSN || "";
}

export function isAnalyticsInjectionConfigured(): boolean {
  return process.env.USER_APPS_ANALYTICS_ENABLED !== "false";
}

/** Public key segment of a Sentry DSN (https://<publicKey>@oNNN.ingest.../<id>). */
function sentryPublicKey(dsn: string): string | null {
  const match = /^https?:\/\/([0-9a-zA-Z]+)@/.exec(dsn.trim());
  return match ? match[1] : null;
}

function escapeHtmlAttr(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

/** Safe for embedding inside a <script> string literal. */
function escapeJsString(value: string): string {
  return JSON.stringify(String(value)).slice(1, -1).replace(/</g, "\\u003c");
}

/**
 * The HTML file a browser loads first. Vite/CRA/static apps all keep this at
 * the shallowest path, so prefer root index.html and fall back by depth.
 */
export function findHtmlEntry(files: DeployFile[]): DeployFile | null {
  const htmlFiles = files.filter((f) => /\.html?$/i.test(f.path) && typeof f.content === "string");
  if (htmlFiles.length === 0) return null;

  const depth = (p: string) => p.split("/").length;
  const rank = (f: DeployFile) => {
    const name = f.path.split("/").pop()?.toLowerCase() || "";
    return name === "index.html" || name === "index.htm" ? 0 : 1;
  };

  return htmlFiles.sort((a, b) => rank(a) - rank(b) || depth(a.path) - depth(b.path) || a.path.localeCompare(b.path))[0];
}

function buildSnippet(opts: { projectId: string; deploymentHost: string }): string {
  const parts: string[] = [START_MARKER];

  const dsn = sentryDsn();
  const publicKey = dsn ? sentryPublicKey(dsn) : null;
  if (publicKey) {
    parts.push(
      `<script>window.sentryOnLoad=function(){Sentry.init({});Sentry.setTag("infonex_project_id","${escapeJsString(opts.projectId)}");};</script>`,
      `<script src="https://js.sentry-cdn.com/${escapeHtmlAttr(publicKey)}.min.js" crossorigin="anonymous" async></script>`,
    );
  }

  if (isAnalyticsInjectionConfigured() && opts.deploymentHost) {
    const host = escapeHtmlAttr(opts.deploymentHost);
    parts.push(
      `<script async data-hostname="${host}" src="https://scripts.simpleanalyticscdn.com/latest.js"></script>`,
      `<noscript><img src="https://queue.simpleanalyticscdn.com/noscript.gif?hostname=${encodeURIComponent(opts.deploymentHost)}" alt="" referrerpolicy="no-referrer-when-downgrade" /></noscript>`,
    );
  }

  parts.push(END_MARKER);
  return parts.length > 2 ? parts.join("\n") : "";
}

function insertIntoHtml(html: string, snippet: string): string {
  const cleaned = html.replace(EXISTING_BLOCK, "");
  const headClose = cleaned.search(/<\/head\s*>/i);
  if (headClose !== -1) {
    return `${cleaned.slice(0, headClose)}${snippet}\n${cleaned.slice(headClose)}`;
  }
  const bodyClose = cleaned.search(/<\/body\s*>/i);
  if (bodyClose !== -1) {
    return `${cleaned.slice(0, bodyClose)}${snippet}\n${cleaned.slice(bodyClose)}`;
  }
  return `${snippet}\n${cleaned}`;
}

/**
 * Returns a new file list with monitoring scripts added to the HTML entry.
 * A no-op (same list) when nothing is configured or the app has no HTML entry —
 * server-rendered stacks like Django/FastAPI simply skip instrumentation.
 */
export function injectMonitoringSnippets<T extends DeployFile>(
  files: T[],
  opts: { projectId: string; deploymentHost: string },
): { files: T[]; injectedInto: string | null } {
  const snippet = buildSnippet(opts);
  if (!snippet) return { files, injectedInto: null };

  const entry = findHtmlEntry(files);
  if (!entry) return { files, injectedInto: null };

  return {
    files: files.map((file) =>
      file.path === entry.path ? { ...file, content: insertIntoHtml(file.content, snippet) } : file,
    ),
    injectedInto: entry.path,
  };
}
