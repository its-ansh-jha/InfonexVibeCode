import crypto from "crypto";
import { Octokit } from "@octokit/rest";
import { decodeStoredFileContent } from "./binaryFiles";

const ENC_ALGO = "aes-256-gcm";
const KEY_SALT = "infonex.user-github.v1";

let cachedKey: Buffer | null = null;

function getEncryptionKey(): Buffer {
  if (cachedKey) return cachedKey;
  const source =
    process.env.GITHUB_TOKEN_ENCRYPTION_KEY ||
    process.env.SESSION_SECRET ||
    process.env.DATABASE_URL ||
    "infonex-dev-github-fallback";
  cachedKey = crypto.createHash("sha256").update(`${KEY_SALT}:${source}`).digest();
  return cachedKey;
}

export function encryptUserToken(plaintext: string): string {
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv(ENC_ALGO, getEncryptionKey(), iv);
  const encrypted = Buffer.concat([cipher.update(plaintext, "utf8"), cipher.final()]);
  const tag = cipher.getAuthTag();
  return `${iv.toString("base64")}.${tag.toString("base64")}.${encrypted.toString("base64")}`;
}

export function decryptUserToken(payload: string): string {
  const parts = payload.split(".");
  if (parts.length !== 3) throw new Error("Invalid encrypted token payload");
  const [ivB64, tagB64, dataB64] = parts;
  const iv = Buffer.from(ivB64, "base64");
  const tag = Buffer.from(tagB64, "base64");
  const encrypted = Buffer.from(dataB64, "base64");
  const decipher = crypto.createDecipheriv(ENC_ALGO, getEncryptionKey(), iv);
  decipher.setAuthTag(tag);
  return Buffer.concat([decipher.update(encrypted), decipher.final()]).toString("utf8");
}

export function tokenLast4(plaintext: string): string {
  return plaintext.slice(-4);
}

export type UserGithubConnection = {
  encryptedToken: string;
  tokenLast4: string;
  username: string;
  avatarUrl?: string;
  owner: string;
  repo: string;
  defaultBranch?: string;
  private?: boolean;
  htmlUrl?: string;
  connectedAt: string;
};

export type PublicUserGithubConnection = {
  connected: true;
  username: string;
  avatarUrl?: string;
  owner: string;
  repo: string;
  defaultBranch?: string;
  private?: boolean;
  htmlUrl?: string;
  tokenLast4: string;
  connectedAt: string;
};

export function toPublicConnection(connection: UserGithubConnection): PublicUserGithubConnection {
  return {
    connected: true,
    username: connection.username,
    avatarUrl: connection.avatarUrl,
    owner: connection.owner,
    repo: connection.repo,
    defaultBranch: connection.defaultBranch,
    private: connection.private,
    htmlUrl: connection.htmlUrl,
    tokenLast4: connection.tokenLast4,
    connectedAt: connection.connectedAt,
  };
}

function sanitizeRepoName(input: string): string {
  const cleaned = String(input || "")
    .trim()
    .replace(/[^A-Za-z0-9._-]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 100);
  if (!cleaned) throw new Error("Repository name is required");
  return cleaned;
}

export function normalizeOwnerRepo(input: {
  owner?: string | null;
  repo?: string | null;
  fullName?: string | null;
}): { owner: string; repo: string } {
  let owner = String(input.owner || "").trim();
  let repo = String(input.repo || "").trim();
  const full = String(input.fullName || "").trim();
  if (full && (!owner || !repo)) {
    const parts = full.replace(/^https?:\/\/github\.com\//i, "").split("/");
    if (parts.length >= 2) {
      owner = owner || parts[0];
      repo = repo || parts[1].replace(/\.git$/i, "");
    }
  }
  if (!owner || !repo) throw new Error("owner and repo are required");
  return { owner, repo: sanitizeRepoName(repo) };
}

export async function verifyGithubToken(token: string): Promise<{
  username: string;
  avatarUrl?: string;
}> {
  const octokit = new Octokit({ auth: token });
  try {
    const { data } = await octokit.rest.users.getAuthenticated();
    return { username: data.login, avatarUrl: data.avatar_url };
  } catch (err: any) {
    if (err?.status === 401) throw new Error("GitHub token is invalid or missing scopes");
    throw new Error(err?.message || "Could not verify GitHub token");
  }
}

export async function ensureRepositoryExists(
  token: string,
  owner: string,
  repo: string,
  options?: { createIfMissing?: boolean; private?: boolean; description?: string },
): Promise<{
  owner: string;
  repo: string;
  defaultBranch: string;
  private: boolean;
  htmlUrl: string;
  created: boolean;
}> {
  const octokit = new Octokit({ auth: token });
  try {
    const { data } = await octokit.rest.repos.get({ owner, repo });
    return {
      owner: data.owner.login,
      repo: data.name,
      defaultBranch: data.default_branch || "main",
      private: Boolean(data.private),
      htmlUrl: data.html_url,
      created: false,
    };
  } catch (err: any) {
    if (err?.status !== 404) throw err;
    if (!options?.createIfMissing) throw new Error(`Repository ${owner}/${repo} was not found`);
  }

  const { data: authUser } = await octokit.rest.users.getAuthenticated();
  const targetOwner = owner.toLowerCase() === authUser.login.toLowerCase() ? authUser.login : owner;
  const isOrg = targetOwner.toLowerCase() !== authUser.login.toLowerCase();
  const created = isOrg
    ? await octokit.rest.repos.createInOrg({
        org: targetOwner,
        name: repo,
        private: options?.private ?? true,
        auto_init: true,
        description: options?.description || "Created by InfonexAgent",
      })
    : await octokit.rest.repos.createForAuthenticatedUser({
        name: repo,
        private: options?.private ?? true,
        auto_init: true,
        description: options?.description || "Created by InfonexAgent",
      });
  return {
    owner: created.data.owner.login,
    repo: created.data.name,
    defaultBranch: created.data.default_branch || "main",
    private: Boolean(created.data.private),
    htmlUrl: created.data.html_url,
    created: true,
  };
}

export type PushFile = { path: string; content: string; mimeType?: string | null };

function sanitizePushPath(input: string): string {
  return input.replace(/\\/g, "/").replace(/^\/+/, "").trim();
}

const PUSH_SECRET_PATTERN =
  /(^|\/)(\.env|\.env\..*|\.npmrc|\.yarnrc|.*\.pem|.*\.key|credentials\.json|service-account.*\.json)$/i;
const PUSH_IGNORED_DIRS = [
  "node_modules/",
  ".git/",
  ".next/",
  "dist/",
  "build/",
  ".cache/",
  ".vite/",
  ".turbo/",
  "coverage/",
  ".infonex/",
];

function shouldSkipPushFile(path: string): boolean {
  const norm = sanitizePushPath(path);
  if (!norm) return true;
  if (PUSH_SECRET_PATTERN.test(norm)) return true;
  return PUSH_IGNORED_DIRS.some((prefix) => norm === prefix.slice(0, -1) || norm.startsWith(prefix));
}

export async function pushFilesToUserRepo(options: {
  token: string;
  owner: string;
  repo: string;
  branch: string;
  files: PushFile[];
  commitMessage: string;
}): Promise<{ commitSha: string; branch: string; pushedFiles: number; htmlUrl: string }> {
  const octokit = new Octokit({ auth: options.token });
  const filtered = options.files
    .filter((file) => !shouldSkipPushFile(file.path))
    .map((file) => ({ path: sanitizePushPath(file.path), content: file.content, mimeType: file.mimeType }));
  if (!filtered.length) throw new Error("Nothing to push after filtering ignored files");

  let baseCommitSha: string | null = null;
  let baseTreeSha: string | null = null;
  try {
    const ref = await octokit.rest.git.getRef({
      owner: options.owner,
      repo: options.repo,
      ref: `heads/${options.branch}`,
    });
    baseCommitSha = ref.data.object.sha;
    const baseCommit = await octokit.rest.git.getCommit({
      owner: options.owner,
      repo: options.repo,
      commit_sha: baseCommitSha,
    });
    baseTreeSha = baseCommit.data.tree.sha;
  } catch (err: any) {
    if (err?.status !== 404 && err?.status !== 409) throw err;
  }

  const treeItems = await Promise.all(
    filtered.map(async (file) => {
      const blob = await octokit.rest.git.createBlob({
        owner: options.owner,
        repo: options.repo,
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
    owner: options.owner,
    repo: options.repo,
    tree: treeItems,
    ...(baseTreeSha ? { base_tree: baseTreeSha } : {}),
  });

  const commit = await octokit.rest.git.createCommit({
    owner: options.owner,
    repo: options.repo,
    message: options.commitMessage,
    tree: newTree.data.sha,
    parents: baseCommitSha ? [baseCommitSha] : [],
  });

  if (baseCommitSha) {
    await octokit.rest.git.updateRef({
      owner: options.owner,
      repo: options.repo,
      ref: `heads/${options.branch}`,
      sha: commit.data.sha,
      force: false,
    });
  } else {
    await octokit.rest.git.createRef({
      owner: options.owner,
      repo: options.repo,
      ref: `refs/heads/${options.branch}`,
      sha: commit.data.sha,
    });
  }

  return {
    commitSha: commit.data.sha,
    branch: options.branch,
    pushedFiles: filtered.length,
    htmlUrl: `https://github.com/${options.owner}/${options.repo}/commit/${commit.data.sha}`,
  };
}

export async function listRepoCommits(options: {
  token: string;
  owner: string;
  repo: string;
  branch?: string;
  limit?: number;
}): Promise<
  Array<{
    sha: string;
    message: string;
    author: string;
    avatarUrl?: string;
    time: string;
    htmlUrl: string;
  }>
> {
  const octokit = new Octokit({ auth: options.token });
  try {
    const { data } = await octokit.rest.repos.listCommits({
      owner: options.owner,
      repo: options.repo,
      sha: options.branch,
      per_page: Math.min(options.limit ?? 12, 30),
    });
    return data.map((commit) => ({
      sha: commit.sha,
      message: (commit.commit.message || "").split("\n")[0].slice(0, 200),
      author: commit.commit.author?.name || commit.author?.login || "Unknown",
      avatarUrl: commit.author?.avatar_url,
      time: commit.commit.author?.date || commit.commit.committer?.date || new Date().toISOString(),
      htmlUrl: commit.html_url,
    }));
  } catch (err: any) {
    if (err?.status === 404 || err?.status === 409) return [];
    throw err;
  }
}
