import { Octokit } from "@octokit/rest";
import { decodeStoredFileContent } from "./binaryFiles";

const IGNORED_DIRS = new Set([
  "node_modules",
  ".git",
  ".next",
  "dist",
  "build",
  ".cache",
  ".vercel",
  ".turbo",
  ".vite",
  "coverage",
]);
const IGNORED_FILES = new Set([".DS_Store"]);
const SECRET_FILE_NAMES = new Set([
  ".npmrc",
  ".yarnrc",
  "id_rsa",
  "id_dsa",
  "id_ecdsa",
  "id_ed25519",
  "serviceaccountkey.json",
  "service-account.json",
  "firebase-service-account.json",
  "google-credentials.json",
  "credentials.json",
]);
const SECRET_EXTENSIONS = new Set([
  ".key",
  ".pem",
  ".p12",
  ".pfx",
]);
const MAX_DEPLOY_FILES = 15000;
const MAX_DEPLOY_BYTES = 900 * 1024 * 1024;

export interface GitHubPushFile {
  path: string;
  content: string;
  mimeType?: string | null;
}

export interface GitHubPushResult {
  owner: string;
  repo: string;
  htmlUrl: string;
  cloneUrl: string;
  defaultBranch: string;
  commitSha: string;
}

function getOctokit(): Octokit {
  const token = process.env.GITHUB_PAT;
  if (!token) {
    throw new Error("GITHUB_PAT is not configured on the server");
  }
  return new Octokit({ auth: token });
}

function normalizeRepoName(input: string): string {
  const cleaned = input
    .toLowerCase()
    .replace(/[^a-z0-9-_]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 80);
  return cleaned || `deploy-${Date.now()}`;
}

function shouldSkipFile(path: string): boolean {
  const normalized = path.replace(/\\/g, "/").replace(/^\/+/, "");
  const segments = normalized.split("/");
  if (segments.some((seg) => !seg || seg === "." || seg === "..")) return true;
  if (segments.some((seg) => IGNORED_DIRS.has(seg))) return true;
  if (normalized.startsWith(".infonex/")) return true;
  const basename = segments[segments.length - 1] ?? "";
  if (basename === ".env" || basename.startsWith(".env.")) return true;
  if (SECRET_FILE_NAMES.has(basename.toLowerCase())) return true;
  if (SECRET_EXTENSIONS.has(basename.slice(basename.lastIndexOf(".")).toLowerCase())) return true;
  if (IGNORED_FILES.has(basename)) return true;
  return false;
}

function normalizeRepoPath(path: string): string {
  return path.replace(/\\/g, "/").replace(/^\/+/, "");
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function getAuthenticatedOwner(octokit: Octokit): Promise<string> {
  const { data } = await octokit.rest.users.getAuthenticated();
  return data.login;
}

async function findOrCreateRepo(
  octokit: Octokit,
  owner: string,
  repo: string,
): Promise<{ defaultBranch: string; created: boolean }> {
  try {
    const { data } = await octokit.rest.repos.get({ owner, repo });
    if (!data.private) {
      await octokit.rest.repos.update({ owner, repo, private: true });
      await sleep(1500);
    }
    return { defaultBranch: data.default_branch, created: false };
  } catch (err: any) {
    if (err.status !== 404) throw err;
  }

  const { data } = await octokit.rest.repos.createForAuthenticatedUser({
    name: repo,
    private: true,
    auto_init: true,
    description: "Deployed from InfonexAgent",
  });
  return { defaultBranch: data.default_branch ?? "main", created: true };
}

async function pushFilesAsSingleCommit(
  octokit: Octokit,
  owner: string,
  repo: string,
  branch: string,
  files: GitHubPushFile[],
  commitMessage: string,
): Promise<string> {
  const refResp = await octokit.rest.git.getRef({
    owner,
    repo,
    ref: `heads/${branch}`,
  });
  const parentCommitSha = refResp.data.object.sha;

  const treeItems = await Promise.all(
    files.map(async (file) => {
      const blob = await octokit.rest.git.createBlob({
        owner,
        repo,
        content: decodeStoredFileContent(file).toString("base64"),
        encoding: "base64",
      });
      return {
        path: file.path,
        mode: "100644" as const,
        type: "blob" as const,
        sha: blob.data.sha,
      };
    }),
  );

  const newTree = await octokit.rest.git.createTree({
    owner,
    repo,
    tree: treeItems,
  });

  const newCommit = await octokit.rest.git.createCommit({
    owner,
    repo,
    message: commitMessage,
    tree: newTree.data.sha,
    parents: [parentCommitSha],
  });

  await octokit.rest.git.updateRef({
    owner,
    repo,
    ref: `heads/${branch}`,
    sha: newCommit.data.sha,
    force: true,
  });

  return newCommit.data.sha;
}

export async function pushProjectToGitHub(options: {
  projectId: string;
  projectName: string;
  files: GitHubPushFile[];
  commitMessage?: string;
}): Promise<GitHubPushResult> {
  const octokit = getOctokit();
  const owner = await getAuthenticatedOwner(octokit);

  const cleanFiles = options.files
    .filter((f) => !shouldSkipFile(f.path))
    .map((f) => ({ ...f, path: normalizeRepoPath(f.path) }));
  if (cleanFiles.length === 0) {
    throw new Error("No deployable files after filtering");
  }
  if (cleanFiles.length > MAX_DEPLOY_FILES) {
    throw new Error(`Project has ${cleanFiles.length} deployable files; limit is ${MAX_DEPLOY_FILES}`);
  }
  const totalBytes = cleanFiles.reduce((sum, file) => sum + Buffer.byteLength(file.content, "utf8"), 0);
  if (totalBytes > MAX_DEPLOY_BYTES) {
    throw new Error("Project is too large to deploy through the GitHub handoff");
  }

  const repoName = normalizeRepoName(
    `infonex-${options.projectName}-${options.projectId.slice(0, 8)}`,
  );

  const { defaultBranch } = await findOrCreateRepo(octokit, owner, repoName);
  const commitSha = await pushFilesAsSingleCommit(
    octokit,
    owner,
    repoName,
    defaultBranch,
    cleanFiles,
    options.commitMessage ?? `Deploy ${new Date().toISOString()}`,
  );

  return {
    owner,
    repo: repoName,
    htmlUrl: `https://github.com/${owner}/${repoName}`,
    cloneUrl: `https://github.com/${owner}/${repoName}.git`,
    defaultBranch,
    commitSha,
  };
}
