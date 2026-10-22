import { storage } from "../storage";
import { executeShellCommand, readBinaryFileFromSandbox } from "./e2b";
import { looksLikeText, mimeForProjectPath } from "./binaryFiles";

// Files created inside the sandbox by shell commands (curl/wget downloads,
// generators, unzips) only exist in the ephemeral sandbox filesystem. This
// module diffs the sandbox against the persisted files table and writes back
// anything new or changed, so recreated sandboxes and deploys keep the assets.

const SANDBOX_ROOT = "/home/user";
const MAX_FILE_BYTES = 20 * 1024 * 1024;
const MAX_FILES_PER_SYNC = 150;

// templates/ holds the shared boilerplate stacks baked into the E2B template;
// the rest are caches/build output/shell environment files that must never
// land in the files table.
const FIND_EXCLUDES = [
  "./templates/*",
  "./dist/*",
  "./build/*",
  "./.local/*",
  "./.config/*",
  "./.ipython/*",
  "./.jupyter/*",
  "./.ssh/*",
  "*/node_modules/*",
  "*/.git/*",
  "*/.cache/*",
  "*/.npm/*",
  "*/.next/*",
  "*/__pycache__/*",
  "*/.venv/*",
  "*/venv/*",
]
  .map((p) => `! -path '${p}'`)
  .join(" ");

// Default home-dir files that ship with the sandbox image (or accumulate as
// shell/tool state) — not project files.
export const SANDBOX_ENV_FILES = [
  ".bashrc",
  ".bash_logout",
  ".bash_history",
  ".profile",
  ".sudo_as_admin_successful",
  ".wget-hsts",
  ".lesshst",
  ".python_history",
  ".node_repl_history",
  ".npmrc",
  ".yarnrc",
  ".gitconfig",
];

const NAME_EXCLUDES = SANDBOX_ENV_FILES.map((n) => `! -path './${n}'`).join(" ");

const LIST_COMMAND = `cd ${SANDBOX_ROOT} && find . -type f -size -${Math.floor(
  MAX_FILE_BYTES / 1024
)}k ${FIND_EXCLUDES} ${NAME_EXCLUDES} ! -name '*.log' ! -name '*.pyc' -printf '%s\\t%P\\n' 2>/dev/null`;

export interface SandboxSyncResult {
  synced: string[];
  skipped: number;
}

export async function syncSandboxFilesToStorage(
  projectId: string
): Promise<SandboxSyncResult> {
  const listing = await executeShellCommand(projectId, LIST_COMMAND);
  if (listing.exitCode !== 0 && !listing.stdout) {
    return { synced: [], skipped: 0 };
  }

  const sandboxFiles: Array<{ path: string; size: number }> = [];
  for (const line of listing.stdout.split("\n")) {
    const tab = line.indexOf("\t");
    if (tab === -1) continue;
    const size = Number(line.slice(0, tab));
    const path = line.slice(tab + 1).trim();
    if (!path || !Number.isFinite(size)) continue;
    sandboxFiles.push({ path, size });
  }
  if (sandboxFiles.length === 0) return { synced: [], skipped: 0 };

  const persisted = await storage.getFilesByProjectId(projectId);
  const persistedByPath = new Map(persisted.map((f) => [f.path, f]));

  const stale = sandboxFiles.filter((f) => {
    const existing = persistedByPath.get(f.path);
    return !existing || (existing.size ?? -1) !== f.size;
  });

  const synced: string[] = [];
  let skipped = Math.max(0, stale.length - MAX_FILES_PER_SYNC);

  for (const file of stale.slice(0, MAX_FILES_PER_SYNC)) {
    try {
      const data = await readBinaryFileFromSandbox(projectId, file.path);
      if (data.length > MAX_FILE_BYTES) {
        skipped++;
        continue;
      }

      const extMime = mimeForProjectPath(file.path);
      const isText = looksLikeText(data) && (!extMime || extMime === "image/svg+xml");
      const content = isText ? data.toString("utf8") : data.toString("base64");
      const mimeType = isText
        ? extMime || null
        : extMime || "application/octet-stream";

      const existing = persistedByPath.get(file.path);
      if (existing) {
        await storage.updateFile(existing.id, {
          content,
          size: data.length,
          mimeType: mimeType ?? existing.mimeType ?? undefined,
        });
      } else {
        await storage.createFile({
          projectId,
          path: file.path,
          content,
          size: data.length,
          ...(mimeType ? { mimeType } : {}),
        });
      }
      synced.push(file.path);
    } catch (error: any) {
      skipped++;
      console.error(
        `[SandboxSync] Failed to persist ${file.path} for ${projectId}:`,
        error?.message || error
      );
    }
  }

  if (synced.length > 0) {
    console.log(
      `[SandboxSync] Persisted ${synced.length} file(s) from sandbox for project ${projectId}`
    );
  }
  return { synced, skipped };
}
