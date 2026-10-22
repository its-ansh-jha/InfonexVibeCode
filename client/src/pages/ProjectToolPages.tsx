import { useEffect, useState } from "react";
import type { ComponentType, ReactNode } from "react";
import { useMutation, useQuery } from "@tanstack/react-query";
import { formatDistanceToNow } from "date-fns";
import { useLocation, useParams } from "wouter";
import {
  Activity,
  AlertTriangle,
  ArrowLeft,
  CheckCircle2,
  ChevronDown,
  Clock3,
  Code2,
  Copy,
  Database,
  Download,
  ExternalLink,
  Eye,
  EyeOff,
  FileText,
  Github,
  GitBranch,
  GitCommitHorizontal,
  GitFork,
  Globe2,
  KeyRound,
  Link2,
  Loader2,
  MessageSquare,
  MoreVertical,
  Pencil,
  Plug,
  Plus,
  PlusCircle,
  RefreshCw,
  Rocket,
  Save,
  ScrollText,
  Search,
  Settings,
  ShieldCheck,
  Trash2,
  Unlink2,
  Upload,
} from "lucide-react";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import type { Deployment, File as ProjectFile, Message, Project } from "@shared/schema";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { DeploymentWorkspace } from "@/components/DeployButton";
import { SecretsRequestCard, type SecretsRequest } from "@/components/SecretsRequestCard";
import { apiRequest, queryClient } from "@/lib/queryClient";
import { cn } from "@/lib/utils";
import { useToast } from "@/hooks/use-toast";

type JsonRecord = Record<string, any>;
type IconType = ComponentType<{ className?: string }>;
type GitCheckpoint = {
  id: string;
  path: string;
  label: string;
  reason?: string;
  createdAt?: string | Date | null;
  files?: number;
  bytes?: number;
};
type GitConnectionState = {
  connected: boolean;
  username?: string;
  avatarUrl?: string;
  owner?: string;
  repo?: string;
  defaultBranch?: string;
  htmlUrl?: string;
  tokenLast4?: string;
  connectedAt?: string;
  private?: boolean;
};
type GitStatus = {
  selectedBranch?: string;
  branches?: Array<{ name: string; current?: boolean }>;
  remote?: {
    label?: string;
    upstream?: string;
    htmlUrl?: string;
    connected?: boolean;
    private?: boolean;
    lastFetchedAt?: string | Date | null;
  };
  connection?: GitConnectionState;
  sync?: {
    ahead?: number;
    behind?: number;
    hasChanges?: boolean;
    lastAction?: string | null;
    lastPulledAt?: string | Date | null;
    lastPushedAt?: string | Date | null;
    lastSyncedAt?: string | Date | null;
  };
  commits?: Array<{
    id: string;
    message: string;
    author: string;
    time?: string | Date | null;
    isPulled?: boolean;
    avatarType?: "icon" | "initial";
  }>;
  checkpoints: GitCheckpoint[];
  sourceFileCount: number;
  totalBytes: number;
};
type ToolResultResponse = {
  summary?: string;
  result?: {
    available?: boolean;
    configured?: boolean;
    host?: string;
    port?: string;
    database?: string;
    user?: string;
    version?: string;
    stdout?: string;
    stderr?: string;
    exitCode?: number;
    error?: string;
    message?: string;
    [key: string]: unknown;
  };
};

const DB_ENV_PATTERN = /(DATABASE|POSTGRES|PGHOST|PGPORT|PGUSER|PGPASSWORD|PGDATABASE|MYSQL|MONGO|REDIS|SUPABASE|NEON|TURSO|PRISMA)/i;
const SECRET_ENV_PATTERN = /(KEY|TOKEN|SECRET|PASSWORD|PRIVATE|CLIENT_SECRET|WEBHOOK|STRIPE|OPENAI|CLERK|FIREBASE|DATABASE_URL)/i;
const DB_TOOL_PATTERN = /(database|postgres|db_|schema|migration|prisma|drizzle|orm)/i;
const CODE_TOOL_PATTERN = /(write|edit|create|rename|delete|checkpoint|restore|patch|file)/i;

function useProjectId(): string | null {
  const { id } = useParams();
  return id || null;
}

function asRecords(value: unknown): JsonRecord[] {
  return Array.isArray(value) ? value.filter((item): item is JsonRecord => item && typeof item === "object") : [];
}

function formatWhen(value?: string | Date | null): string {
  if (!value) return "Unknown time";
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "Unknown time";
  return formatDistanceToNow(date, { addSuffix: true });
}

function normalizeUrl(value?: string | null): string | null {
  if (!value) return null;
  return /^https?:\/\//i.test(value) ? value : `https://${value}`;
}

function compactText(value: string, limit = 120): string {
  const normalized = value.replace(/\s+/g, " ").trim();
  return normalized.length > limit ? `${normalized.slice(0, limit - 1)}...` : normalized;
}

function parseEnvKeys(files?: ProjectFile[]): string[] {
  const envFile = files?.find((file) => file.path === ".env");
  if (!envFile?.content) return [];
  const keys = new Set<string>();
  for (const line of envFile.content.split(/\r?\n/)) {
    const match = line.match(/^\s*([A-Za-z_][A-Za-z0-9_]*)\s*=/);
    if (match) keys.add(match[1]);
  }
  return [...keys].sort((a, b) => a.localeCompare(b));
}

type EnvEntry = { key: string; value: string };

function unquoteEnvValue(raw: string): string {
  let v = raw.trim();
  if (
    (v.startsWith('"') && v.endsWith('"')) ||
    (v.startsWith("'") && v.endsWith("'"))
  ) {
    v = v.slice(1, -1).replace(/\\"/g, '"').replace(/\\\\/g, "\\");
  }
  return v;
}

function parseEnvEntries(files?: ProjectFile[]): EnvEntry[] {
  const envFile = files?.find((file) => file.path === ".env");
  if (!envFile?.content) return [];
  const map = new Map<string, string>();
  for (const line of envFile.content.split(/\r?\n/)) {
    const match = line.match(/^\s*([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*)\s*$/);
    if (match) map.set(match[1], unquoteEnvValue(match[2]));
  }
  return [...map.entries()]
    .map(([key, value]) => ({ key, value }))
    .sort((a, b) => a.key.localeCompare(b.key));
}

function deploymentStatusClass(status?: string | null): string {
  const value = status?.toUpperCase();
  if (value === "ACTIVE") return "border-emerald-500/25 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300";
  if (value === "ERROR" || value === "CANCELED" || value === "DELETE_FAILED") return "border-destructive/25 bg-destructive/10 text-destructive";
  if (value === "DELETED") return "border-muted-foreground/25 bg-muted text-muted-foreground";
  return "border-amber-500/25 bg-amber-500/10 text-amber-700 dark:text-amber-300";
}

function deploymentStatusLabel(status?: string | null): string {
  if (!status) return "Not deployed";
  return status
    .toLowerCase()
    .split("_")
    .map((part) => part.charAt(0).toUpperCase() + part.slice(1))
    .join(" ");
}

function latestProductionDeployment(deployments?: Deployment[]): Deployment | undefined {
  return deployments?.find((deployment) =>
    deployment.providerAppId && String(deployment.status).toUpperCase() !== "DELETED",
  ) ?? deployments?.[0];
}

function collectToolEvents(messages?: Message[], pattern?: RegExp) {
  return (messages ?? [])
    .flatMap((message) => {
      const calls = asRecords(message.toolCalls);
      const actions = asRecords(message.actions);
      const toolEvents = calls.map((call) => {
        const name = String(call.name || call.tool || "tool");
        const summary = String(call.summary || call.description || name);
        return {
          id: `${message.id}-${name}-${summary}`,
          title: summary,
          detail: name.replace(/_/g, " "),
          when: message.createdAt,
        };
      });
      const actionEvents = actions.map((action, index) => ({
        id: `${message.id}-action-${index}`,
        title: String(action.description || action.title || "Agent action"),
        detail: String(action.status || "completed"),
        when: message.createdAt,
      }));
      return [...toolEvents, ...actionEvents];
    })
    .filter((event) => !pattern || pattern.test(`${event.title} ${event.detail}`))
    .slice(-12)
    .reverse();
}

function PageFrame({
  icon: Icon,
  title,
  description,
  children,
  action,
}: {
  icon: IconType;
  title: string;
  description: string;
  children: ReactNode;
  action?: ReactNode;
}) {
  return (
    <div className="min-h-full overflow-x-hidden bg-muted/20 px-3 pb-24 pt-3 md:px-5 md:pb-5">
      <div className="mx-auto w-full max-w-[1180px] space-y-4">
        <div className="flex flex-col gap-3 md:flex-row md:items-center md:justify-between">
          <div className="flex min-w-0 items-start gap-3">
            <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-md border border-border bg-background">
              <Icon className="h-5 w-5 text-primary" />
            </div>
            <div className="min-w-0">
              <h1 className="text-lg font-display font-semibold tracking-tight">{title}</h1>
              <p className="mt-1 max-w-2xl text-sm text-muted-foreground">{description}</p>
            </div>
          </div>
          {action}
        </div>
        {children}
      </div>
    </div>
  );
}

function Panel({
  title,
  description,
  children,
  icon: Icon,
}: {
  title: string;
  description?: string;
  children: ReactNode;
  icon?: IconType;
}) {
  return (
    <section className="min-w-0 rounded-md border border-border bg-background p-4">
      <div className="flex items-start gap-2">
        {Icon && <Icon className="mt-0.5 h-4 w-4 shrink-0 text-primary" />}
        <div className="min-w-0">
          <h2 className="text-sm font-semibold">{title}</h2>
          {description && <p className="mt-1 text-sm text-muted-foreground">{description}</p>}
        </div>
      </div>
      <div className="mt-4">{children}</div>
    </section>
  );
}

function MetricGrid({
  metrics,
}: {
  metrics: Array<{ label: string; value: string | number; detail?: string }>;
}) {
  return (
    <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
      {metrics.map((metric) => (
        <div key={metric.label} className="min-w-0 rounded-md border border-border bg-background p-4">
          <div className="text-xs font-medium uppercase tracking-[0.14em] text-muted-foreground">
            {metric.label}
          </div>
          <div className="mt-2 truncate text-2xl font-semibold tracking-tight">{metric.value}</div>
          {metric.detail && <div className="mt-1 text-xs text-muted-foreground">{metric.detail}</div>}
        </div>
      ))}
    </div>
  );
}

function EmptyState({ children }: { children: ReactNode }) {
  return (
    <div className="min-w-0 rounded-md border border-dashed border-border px-3 py-6 text-center text-sm text-muted-foreground">
      {children}
    </div>
  );
}

function EventList({
  events,
  empty,
}: {
  events: Array<{ id: string; title: string; detail?: string; when?: string | Date | null }>;
  empty: string;
}) {
  if (!events.length) return <EmptyState>{empty}</EmptyState>;
  return (
    <div className="divide-y divide-border rounded-md border border-border">
      {events.map((event) => (
        <div key={event.id} className="flex min-w-0 items-start gap-3 p-3">
          <span className="mt-1.5 h-2 w-2 shrink-0 rounded-full bg-primary" />
          <div className="min-w-0 flex-1">
            <div className="text-sm font-medium [overflow-wrap:anywhere]">{event.title}</div>
            {event.detail && (
              <div className="mt-0.5 text-xs text-muted-foreground [overflow-wrap:anywhere]">{event.detail}</div>
            )}
          </div>
          <div className="shrink-0 whitespace-nowrap text-xs text-muted-foreground">{formatWhen(event.when)}</div>
        </div>
      ))}
    </div>
  );
}

export function GitPage() {
  const projectId = useProjectId();
  const [, setLocation] = useLocation();
  const { toast } = useToast();
  const [selectedBranch, setSelectedBranch] = useState("main");
  const [isConnectOpen, setIsConnectOpen] = useState(false);
  const { data: gitStatus, isFetching: gitFetching } = useQuery<GitStatus>({
    queryKey: ["/api/projects", projectId, "git"],
    enabled: !!projectId,
  });

  const { data: remoteCommits } = useQuery<{ commits: Array<{ sha: string; message: string; author: string; avatarUrl?: string; time: string; htmlUrl: string }> }>({
    queryKey: ["/api/projects", projectId, "git", "connection", "commits"],
    enabled: !!projectId && Boolean(gitStatus?.connection?.connected),
  });

  useEffect(() => {
    if (gitStatus?.selectedBranch) setSelectedBranch(gitStatus.selectedBranch);
  }, [gitStatus?.selectedBranch]);

  const connection = gitStatus?.connection;
  const isConnected = Boolean(connection?.connected);

  const gitActionMutation = useMutation({
    mutationFn: async (action: "fetch" | "refresh" | "pull" | "push" | "sync") => {
      if (!projectId) throw new Error("Project not found");
      return await apiRequest("POST", `/api/projects/${projectId}/git/action`, { action, branch: selectedBranch });
    },
    onSuccess: async (result: any) => {
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ["/api/projects", projectId, "git"] }),
        queryClient.invalidateQueries({ queryKey: ["/api/files", projectId] }),
      ]);
      toast({ title: "Git updated", description: result?.message || "Git status refreshed." });
    },
    onError: (err: any) => {
      toast({
        title: "Git action failed",
        description: err?.message || "Could not update Git status.",
        variant: "destructive",
      });
    },
  });

  const githubPushMutation = useMutation({
    mutationFn: async () => {
      if (!projectId) throw new Error("Project not found");
      return await apiRequest("POST", `/api/projects/${projectId}/git/connection/push`, {});
    },
    onSuccess: async (result: any) => {
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ["/api/projects", projectId, "git"] }),
        queryClient.invalidateQueries({ queryKey: ["/api/projects", projectId, "git", "connection", "commits"] }),
      ]);
      toast({ title: "Pushed to GitHub", description: result?.message || "Files pushed successfully." });
    },
    onError: (err: any) => {
      toast({
        title: "Push failed",
        description: err?.message || "Could not push to GitHub.",
        variant: "destructive",
      });
    },
  });

  const restoreCheckpointMutation = useMutation({
    mutationFn: async (checkpointId: string) => {
      if (!projectId) throw new Error("Project not found");
      return await apiRequest("POST", `/api/projects/${projectId}/git/restore`, {
        checkpointId,
        clean: false,
      });
    },
    onSuccess: async () => {
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ["/api/projects", projectId, "git"] }),
        queryClient.invalidateQueries({ queryKey: ["/api/files", projectId] }),
      ]);
      toast({ title: "Checkpoint restored", description: "Project files were restored from the selected snapshot." });
    },
    onError: (err: any) => {
      toast({
        title: "Restore failed",
        description: err?.message || "Could not restore checkpoint.",
        variant: "destructive",
      });
    },
  });

  const branches = gitStatus?.branches?.length ? gitStatus.branches : [{ name: "main", current: true }];
  const localCommits = gitStatus?.commits ?? [];
  const checkpoints = gitStatus?.checkpoints ?? [];
  const displayCommits = isConnected && remoteCommits?.commits?.length
    ? remoteCommits.commits.map((commit) => ({
        id: commit.sha,
        message: commit.message,
        author: commit.author,
        time: commit.time,
        isPulled: true,
        avatarType: "icon" as const,
        htmlUrl: commit.htmlUrl,
      }))
    : localCommits.map((commit) => ({ ...commit, htmlUrl: undefined as string | undefined }));
  const ahead = gitStatus?.sync?.ahead ?? 0;
  const behind = gitStatus?.sync?.behind ?? 0;
  const isSyncing = gitFetching || gitActionMutation.isPending;
  const isPushing = githubPushMutation.isPending;
  const hasChanges = Boolean(gitStatus?.sync?.hasChanges || ahead || behind);
  const lastFetched = gitStatus?.remote?.lastFetchedAt ? formatWhen(gitStatus.remote.lastFetchedAt) : "never";
  const remoteLabel = isConnected && connection?.owner && connection?.repo
    ? `${connection.owner}/${connection.repo}`
    : "Not connected";
  const remoteHref = gitStatus?.remote?.htmlUrl || connection?.htmlUrl;

  return (
    <div className="relative flex min-h-full flex-col overflow-hidden bg-background text-foreground">
      <header className="flex items-center justify-between border-b border-border bg-card px-3 py-2">
        <div className="flex min-w-0 items-center gap-2">
          <button
            type="button"
            onClick={() => projectId && setLocation(`/project/${projectId}/chat`)}
            className="rounded-full p-1 text-muted-foreground transition-colors hover:bg-muted hover:text-foreground"
            aria-label="Go back"
          >
            <ArrowLeft className="h-4 w-4" />
          </button>
          <div className="flex min-w-0 items-center gap-1.5">
            <GitFork className="h-4 w-4 text-primary" />
            <span className="text-[14px] font-semibold">Git</span>
          </div>
        </div>
        <button
          type="button"
          className="rounded-full p-1 text-muted-foreground transition-colors hover:bg-muted hover:text-foreground"
          aria-label="More options"
        >
          <MoreVertical className="h-4 w-4" />
        </button>
      </header>

      <main className="mx-auto w-full max-w-3xl flex-1 space-y-4 overflow-x-hidden px-3 pb-[calc(env(safe-area-inset-bottom)+6rem)] pt-3">
        <div className="flex min-w-0 items-center gap-2">
          <div className="relative min-w-0 flex-1">
            <select
              value={selectedBranch}
              onChange={(event) => setSelectedBranch(event.target.value)}
              className="w-full appearance-none rounded-lg border border-border bg-card py-1.5 pl-8 pr-7 text-[13px] font-medium text-foreground outline-none focus:ring-1 focus:ring-primary"
              aria-label="Git branch"
            >
              {branches.map((branch) => (
                <option key={branch.name} value={branch.name}>{branch.name}</option>
              ))}
            </select>
            <GitBranch className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-muted-foreground" />
            <ChevronDown className="pointer-events-none absolute right-2.5 top-1/2 h-3 w-3 -translate-y-1/2 text-muted-foreground" />
          </div>
          <button
            type="button"
            className="rounded-lg border border-border bg-card p-1.5 text-muted-foreground transition-colors hover:bg-muted hover:text-foreground"
            aria-label="GitHub settings"
            onClick={() => setIsConnectOpen(true)}
            data-testid="button-open-git-settings"
          >
            <Settings className="h-4 w-4" />
          </button>
          <button
            type="button"
            onClick={() => gitActionMutation.mutate("refresh")}
            className="rounded-lg border border-border bg-card p-1.5 text-muted-foreground transition-colors hover:bg-muted hover:text-foreground"
            aria-label="Refresh status"
            disabled={isSyncing}
          >
            <RefreshCw className={cn("h-4 w-4", isSyncing && "animate-spin")} />
          </button>
        </div>

        <section className="space-y-2">
          <div className="flex min-w-0 items-center justify-between gap-2">
            <h2 className="text-[13px] font-semibold">Remote Updates</h2>
            {isConnected && remoteHref ? (
              <a
                href={remoteHref}
                target="_blank"
                rel="noopener noreferrer"
                className="flex min-w-0 items-center gap-1.5 rounded-md border border-border bg-card px-2 py-1 text-[11px] text-muted-foreground transition-colors hover:border-primary/50 hover:text-foreground"
              >
                <Github className="h-3 w-3 shrink-0" />
                <span className="max-w-[140px] truncate">{remoteLabel}</span>
                <ExternalLink className="h-3 w-3 shrink-0" />
              </a>
            ) : (
              <button
                type="button"
                onClick={() => setIsConnectOpen(true)}
                className="flex min-w-0 items-center gap-1.5 rounded-md border border-dashed border-border bg-card px-2 py-1 text-[11px] text-primary transition-colors hover:border-primary/60 hover:bg-muted"
                data-testid="button-connect-github-inline"
              >
                <Plug className="h-3 w-3 shrink-0" />
                <span className="truncate">Connect GitHub</span>
              </button>
            )}
          </div>

          <div className="space-y-3 rounded-xl border border-border bg-card p-3">
            <div className="flex min-w-0 items-center justify-between gap-2 text-[11px] text-muted-foreground">
              <div className="flex min-w-0 items-center gap-1.5">
                <span className="truncate font-semibold text-foreground">
                  {gitStatus?.remote?.upstream || `origin/${selectedBranch}`}
                </span>
                <span>•</span>
                <span>upstream</span>
              </div>
              <div className="flex shrink-0 items-center gap-1">
                <span className="truncate">last fetched {lastFetched}</span>
                <button
                  type="button"
                  onClick={() => gitActionMutation.mutate("fetch")}
                  className="transition-colors hover:text-foreground"
                  aria-label="Fetch updates"
                >
                  <RefreshCw className="h-3 w-3" />
                </button>
              </div>
            </div>

            <div className="grid gap-2">
              <button
                type="button"
                onClick={() => (isConnected ? githubPushMutation.mutate() : gitActionMutation.mutate("sync"))}
                disabled={isSyncing || isPushing}
                className="flex w-full items-center justify-center gap-2 rounded-lg bg-primary px-3 py-2 text-[13px] font-medium text-primary-foreground shadow-sm transition-opacity disabled:opacity-60"
              >
                <RefreshCw className={cn("h-4 w-4", (isSyncing || isPushing) && "animate-spin")} />
                <span>
                  {isPushing ? "Pushing..." : isSyncing ? "Syncing..." : isConnected ? "Push to GitHub" : "Sync Changes"}
                </span>
                <span className="font-mono text-[11px] opacity-90">{behind}↓ {ahead}↑</span>
              </button>

              <div className="grid grid-cols-2 gap-2">
                <button
                  type="button"
                  onClick={() => gitActionMutation.mutate("pull")}
                  disabled={isSyncing}
                  className="flex items-center justify-center gap-1.5 rounded-lg border border-border bg-muted px-3 py-1.5 text-[11px] font-medium transition-colors hover:bg-muted/80 disabled:opacity-60"
                >
                  <Download className="h-3.5 w-3.5 text-muted-foreground" />
                  <span>Pull</span>
                </button>
                <button
                  type="button"
                  onClick={() => (isConnected ? githubPushMutation.mutate() : gitActionMutation.mutate("push"))}
                  disabled={isSyncing || isPushing}
                  className="flex items-center justify-center gap-1.5 rounded-lg border border-border bg-muted px-3 py-1.5 text-[11px] font-medium transition-colors hover:bg-muted/80 disabled:opacity-60"
                >
                  <Upload className="h-3.5 w-3.5 text-muted-foreground" />
                  <span>Push</span>
                </button>
              </div>
            </div>

            {isConnected && remoteHref ? (
              <p className="text-[11px] text-muted-foreground">
                Tip: enable free{" "}
                <a
                  href="https://deepscan.io"
                  target="_blank"
                  rel="noopener noreferrer"
                  className="text-primary underline-offset-2 hover:underline"
                >
                  DeepScan
                </a>{" "}
                analysis on this repo to catch JavaScript bugs on every push.
              </p>
            ) : null}
          </div>
        </section>

        {!isConnected && (
          <section className="rounded-xl border border-dashed border-border bg-card p-3 text-[12px] text-muted-foreground">
            <div className="flex items-start gap-2">
              <Github className="mt-0.5 h-4 w-4 shrink-0 text-primary" />
              <div className="min-w-0 space-y-1">
                <p className="text-[13px] font-semibold text-foreground">Connect your GitHub account</p>
                <p>
                  Link a personal access token so you can push project code to your own repository. The InfonexAgent
                  deployment handoff repo stays private and is never shown here.
                </p>
                <Button
                  size="sm"
                  className="mt-1 h-8 text-[12px]"
                  onClick={() => setIsConnectOpen(true)}
                  data-testid="button-open-github-connect"
                >
                  <Plug className="h-3.5 w-3.5" />
                  Connect GitHub
                </Button>
              </div>
            </div>
          </section>
        )}

        <section className="space-y-1.5">
          <h2 className="text-[13px] font-semibold">Commit</h2>
          <div className="rounded-xl border border-dashed border-border bg-card p-4 text-center">
            <CheckCircle2
              className={cn("mx-auto mb-1 h-5 w-5", hasChanges ? "text-amber-500" : "text-primary")}
            />
            <p className="text-[11px] text-muted-foreground">
              {hasChanges ? "There are project changes ready to sync." : "There are no changes to commit."}
            </p>
          </div>
        </section>

        <section className="space-y-3">
          <div className="flex items-center justify-center gap-2 text-[11px] text-muted-foreground">
            <div className="h-px flex-1 bg-border" />
            <div className="flex items-center gap-1">
              <Download className="h-3 w-3" />
              <span>{isConnected ? `${connection?.owner}/${connection?.repo}` : "Not pulled from remote"}</span>
            </div>
            <div className="h-px flex-1 bg-border" />
          </div>

          {displayCommits.length ? (
            <div className="relative ml-2 space-y-4 border-l border-border pl-3">
              {displayCommits.map((commit) => (
                <div key={commit.id} className="relative">
                  <div className="absolute -left-[17px] top-1 rounded-full bg-background p-0.5">
                    <div
                      className={cn(
                        "h-2 w-2 rounded-full ring-4 ring-background",
                        commit.isPulled ? "bg-primary" : "bg-muted-foreground",
                      )}
                    />
                  </div>
                  <div className="space-y-1">
                    <h3 className="line-clamp-2 text-[13px] font-medium leading-snug">
                      {commit.htmlUrl ? (
                        <a
                          href={commit.htmlUrl}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="hover:underline"
                        >
                          {commit.message}
                        </a>
                      ) : (
                        commit.message
                      )}
                    </h3>
                    <div className="flex flex-wrap items-center gap-1.5 text-[11px] text-muted-foreground">
                      <div className="flex items-center gap-1">
                        <GitCommitHorizontal className="h-3 w-3" />
                        <span className="truncate">{commit.author}</span>
                      </div>
                      <span>•</span>
                      <span>{formatWhen(commit.time)}</span>
                      {!commit.htmlUrl && checkpoints.some(
                        (checkpoint) => `checkpoint-${checkpoint.id}` === commit.id,
                      ) && (
                        <button
                          type="button"
                          onClick={() =>
                            restoreCheckpointMutation.mutate(commit.id.replace(/^checkpoint-/, ""))
                          }
                          disabled={restoreCheckpointMutation.isPending}
                          className="ml-auto rounded border border-border px-2 py-0.5 text-[10px] text-foreground transition-colors hover:bg-muted"
                        >
                          Restore
                        </button>
                      )}
                    </div>
                  </div>
                </div>
              ))}
            </div>
          ) : (
            <EmptyState>
              {isConnected
                ? "No commits on the connected repository yet. Push to publish your project."
                : "No Git history has been recorded yet."}
            </EmptyState>
          )}
        </section>
      </main>

      <GitHubConnectDialog
        projectId={projectId}
        open={isConnectOpen}
        onOpenChange={setIsConnectOpen}
        connection={connection}
      />
    </div>
  );
}

function GitHubConnectDialog({
  projectId,
  open,
  onOpenChange,
  connection,
}: {
  projectId: string | null;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  connection?: GitConnectionState;
}) {
  const { toast } = useToast();
  const [mode, setMode] = useState<"link" | "create">("link");
  const [token, setToken] = useState("");
  const [repoInput, setRepoInput] = useState("");
  const [makePrivate, setMakePrivate] = useState(true);
  const isConnected = Boolean(connection?.connected);

  useEffect(() => {
    if (!open) {
      setToken("");
      setRepoInput("");
      setMakePrivate(true);
      setMode("link");
    } else if (connection?.owner && connection?.repo) {
      setRepoInput(`${connection.owner}/${connection.repo}`);
    }
  }, [open, connection?.owner, connection?.repo]);

  const parseOwnerRepo = (raw: string): { owner: string; repo: string; fullName: string } => {
    const trimmed = raw.trim().replace(/\.git$/i, "");
    const stripped = trimmed.replace(/^https?:\/\/github\.com\//i, "");
    const parts = stripped.split("/").filter(Boolean);
    if (parts.length >= 2) return { owner: parts[0], repo: parts[1], fullName: `${parts[0]}/${parts[1]}` };
    return { owner: "", repo: parts[0] || "", fullName: stripped };
  };

  const saveMutation = useMutation({
    mutationFn: async () => {
      if (!projectId) throw new Error("Project not found");
      if (!token.trim()) throw new Error("Enter a GitHub personal access token");
      const { owner, repo, fullName } = parseOwnerRepo(repoInput);
      if (!repo) throw new Error("Enter the target repository");
      return await apiRequest("PUT", `/api/projects/${projectId}/git/connection`, {
        token: token.trim(),
        owner,
        repo,
        fullName,
        createIfMissing: mode === "create",
        private: makePrivate,
      });
    },
    onSuccess: async (result: any) => {
      await queryClient.invalidateQueries({ queryKey: ["/api/projects", projectId, "git"] });
      toast({
        title: result?.created ? "Repository created" : "GitHub connected",
        description: `${result?.owner}/${result?.repo} is linked to this project.`,
      });
      onOpenChange(false);
    },
    onError: (err: any) => {
      toast({
        title: "Connection failed",
        description: err?.message || "Could not save GitHub connection.",
        variant: "destructive",
      });
    },
  });

  const disconnectMutation = useMutation({
    mutationFn: async () => {
      if (!projectId) throw new Error("Project not found");
      return await apiRequest("DELETE", `/api/projects/${projectId}/git/connection`);
    },
    onSuccess: async () => {
      await queryClient.invalidateQueries({ queryKey: ["/api/projects", projectId, "git"] });
      toast({ title: "GitHub disconnected", description: "Token removed from this project." });
      onOpenChange(false);
    },
    onError: (err: any) => {
      toast({
        title: "Disconnect failed",
        description: err?.message || "Could not remove the GitHub connection.",
        variant: "destructive",
      });
    },
  });

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-md">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2 text-base">
            <Github className="h-4 w-4 text-primary" />
            GitHub connection
          </DialogTitle>
          <DialogDescription className="text-[12px]">
            Link a personal access token so this project can push code to your own GitHub repository.
          </DialogDescription>
        </DialogHeader>

        {isConnected && connection && (
          <div className="flex items-center gap-3 rounded-md border border-emerald-500/25 bg-emerald-500/10 p-3 text-[12px] text-emerald-700 dark:text-emerald-300">
            {connection.avatarUrl ? (
              <img
                src={connection.avatarUrl}
                alt={connection.username}
                className="h-8 w-8 rounded-full"
              />
            ) : (
              <Github className="h-6 w-6" />
            )}
            <div className="min-w-0 flex-1">
              <div className="truncate text-[13px] font-semibold">
                @{connection.username}
              </div>
              <div className="truncate">
                {connection.owner}/{connection.repo}
                {connection.tokenLast4 && <span className="ml-2 opacity-70">···{connection.tokenLast4}</span>}
              </div>
            </div>
            <a
              href={connection.htmlUrl || "#"}
              target="_blank"
              rel="noopener noreferrer"
              className="shrink-0 rounded p-1 hover:bg-emerald-500/20"
              aria-label="Open repository"
            >
              <ExternalLink className="h-4 w-4" />
            </a>
          </div>
        )}

        <div className="flex gap-2 rounded-lg bg-muted p-1">
          <button
            type="button"
            onClick={() => setMode("link")}
            className={cn(
              "flex-1 rounded-md px-3 py-1.5 text-[12px] font-medium transition-colors",
              mode === "link" ? "bg-background text-foreground shadow-sm" : "text-muted-foreground",
            )}
          >
            <Link2 className="mr-1 inline h-3 w-3" />
            Link existing
          </button>
          <button
            type="button"
            onClick={() => setMode("create")}
            className={cn(
              "flex-1 rounded-md px-3 py-1.5 text-[12px] font-medium transition-colors",
              mode === "create" ? "bg-background text-foreground shadow-sm" : "text-muted-foreground",
            )}
          >
            <PlusCircle className="mr-1 inline h-3 w-3" />
            Create new
          </button>
        </div>

        <div className="space-y-2">
          <div className="grid gap-1.5">
            <Label className="text-[11px]">Personal access token</Label>
            <Input
              type="password"
              value={token}
              onChange={(event) => setToken(event.target.value)}
              placeholder={connection?.tokenLast4 ? `Update token (current ···${connection.tokenLast4})` : "ghp_..."}
              className="font-mono text-[12px]"
              data-testid="input-github-token"
            />
            <p className="text-[10px] text-muted-foreground">
              Create one at github.com/settings/tokens (classic) with the <span className="font-mono">repo</span> scope.
              The token is encrypted before storage and never returned to the browser.
            </p>
          </div>

          <div className="grid gap-1.5">
            <Label className="text-[11px]">
              {mode === "create" ? "New repository (owner/name or name)" : "Repository"}
            </Label>
            <Input
              value={repoInput}
              onChange={(event) => setRepoInput(event.target.value)}
              placeholder={mode === "create" ? "my-username/my-new-project" : "octocat/hello-world"}
              className="font-mono text-[12px]"
              data-testid="input-github-repo"
            />
          </div>

          {mode === "create" && (
            <label className="flex items-center gap-2 text-[12px]">
              <input
                type="checkbox"
                checked={makePrivate}
                onChange={(event) => setMakePrivate(event.target.checked)}
                className="h-3.5 w-3.5"
              />
              <span>Create as private</span>
            </label>
          )}
        </div>

        <DialogFooter className="flex-col-reverse gap-2 sm:flex-row sm:justify-between">
          {isConnected ? (
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={() => disconnectMutation.mutate()}
              disabled={disconnectMutation.isPending}
              className="text-[12px]"
              data-testid="button-github-disconnect"
            >
              {disconnectMutation.isPending ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin" />
              ) : (
                <Unlink2 className="h-3.5 w-3.5" />
              )}
              Disconnect
            </Button>
          ) : (
            <span />
          )}
          <Button
            type="button"
            size="sm"
            onClick={() => saveMutation.mutate()}
            disabled={saveMutation.isPending || !token.trim() || !repoInput.trim()}
            className="text-[12px]"
            data-testid="button-github-save"
          >
            {saveMutation.isPending ? (
              <Loader2 className="h-3.5 w-3.5 animate-spin" />
            ) : mode === "create" ? (
              <PlusCircle className="h-3.5 w-3.5" />
            ) : (
              <Plug className="h-3.5 w-3.5" />
            )}
            {mode === "create" ? "Create & connect" : "Connect"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

export function DeploymentsPage() {
  const projectId = useProjectId();
  const [, setLocation] = useLocation();

  if (!projectId) {
    return (
      <PageFrame icon={Rocket} title="Deployments" description="Deploy and manage production apps.">
        <EmptyState>Project not found.</EmptyState>
      </PageFrame>
    );
  }

  return (
    <div className="flex h-full min-h-full flex-col">
      <DeploymentWorkspace
        projectId={projectId}
        onClose={() => setLocation(`/project/${projectId}/chat`)}
      />
    </div>
  );
}

export function DatabasePage() {
  const projectId = useProjectId();
  const [, setLocation] = useLocation();
  const { data: files } = useQuery<ProjectFile[]>({ queryKey: ["/api/files", projectId], enabled: !!projectId });
  const { data: messages } = useQuery<Message[]>({ queryKey: ["/api/messages", projectId], enabled: !!projectId });
  const { data: status, isFetching: statusFetching } = useQuery<ToolResultResponse>({
    queryKey: ["/api/projects", projectId, "database", "status"],
    enabled: !!projectId,
    refetchInterval: false,
  });
  const envKeys = parseEnvKeys(files);
  const dbKeys = envKeys.filter((key) => DB_ENV_PATTERN.test(key));
  const dbEvents = collectToolEvents(messages, DB_TOOL_PATTERN);
  const databaseAvailable = Boolean(status?.result?.available);

  return (
    <PageFrame
      icon={Database}
      title="Database"
      description="Inspect database configuration and main-server connectivity. Database changes stay agent-driven."
      action={
        <div className="flex flex-wrap gap-2">
          <Button
            size="sm"
            variant="outline"
            onClick={() => queryClient.invalidateQueries({ queryKey: ["/api/projects", projectId, "database", "status"] })}
            disabled={statusFetching}
          >
            {statusFetching ? <Loader2 className="h-4 w-4 animate-spin" /> : <RefreshCw className="h-4 w-4" />}
            Refresh
          </Button>
          <Button size="sm" onClick={() => projectId && setLocation(`/project/${projectId}/chat`)}>
            <MessageSquare className="h-4 w-4" />
            Ask Agent
          </Button>
        </div>
      }
    >
      <MetricGrid
        metrics={[
          { label: "DB env keys", value: dbKeys.length },
          { label: "Connection", value: databaseAvailable ? "Online" : "Not ready" },
          { label: "DB actions", value: dbEvents.length },
          { label: "Changes", value: "Agent only" },
        ]}
      />

      <div className="grid min-w-0 gap-4 lg:grid-cols-[340px_minmax(0,1fr)]">
        <div className="space-y-4">
          <Panel icon={KeyRound} title="Configured keys" description="Only key names are shown. Values stay hidden.">
            {dbKeys.length ? (
              <div className="flex flex-wrap gap-2">
                {dbKeys.map((key) => (
                  <Badge key={key} variant="outline" className="max-w-full font-mono">
                    {key}
                  </Badge>
                ))}
              </div>
            ) : (
              <EmptyState>No database-related environment keys found.</EmptyState>
            )}
          </Panel>

          <Panel icon={Database} title="Agent-managed database" description="Database creation and migrations are intentionally handled by the AI agent.">
            <div className="space-y-3 text-sm">
              <div className="rounded-md border border-border bg-muted/25 p-3 text-muted-foreground">
                Ask the agent to create a database, run migrations, or inspect schema. The agent uses the project database tools and keeps credentials in project secrets.
              </div>
              <Button
                className="w-full justify-center"
                onClick={() => projectId && setLocation(`/project/${projectId}/chat`)}
              >
                <MessageSquare className="h-4 w-4" />
                Ask Agent
              </Button>
            </div>
          </Panel>
        </div>

        <div className="min-w-0 space-y-4">
          <Panel icon={Activity} title="Connection status" description="Connectivity check from the main InfonexAgent server, not the sandbox.">
            {statusFetching ? (
              <div className="flex items-center gap-2 text-sm text-muted-foreground">
                <Loader2 className="h-4 w-4 animate-spin" />
                Checking database...
              </div>
            ) : status?.result ? (
              <div className="space-y-3">
                <Badge variant="outline" className={databaseAvailable ? "border-emerald-500/25 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300" : "border-amber-500/25 bg-amber-500/10 text-amber-700 dark:text-amber-300"}>
                  {databaseAvailable ? "Online" : status.result.configured ? "Configured, not reachable" : "Not configured"}
                </Badge>
                <div className="grid gap-2 rounded-md border border-border bg-muted/25 p-3 text-sm">
                  {status.result.host && (
                    <div className="flex items-center justify-between gap-3">
                      <span className="text-muted-foreground">Host</span>
                      <span className="min-w-0 truncate font-mono text-xs">{String(status.result.host)}</span>
                    </div>
                  )}
                  {status.result.database && (
                    <div className="flex items-center justify-between gap-3">
                      <span className="text-muted-foreground">Database</span>
                      <span className="min-w-0 truncate font-mono text-xs">{String(status.result.database)}</span>
                    </div>
                  )}
                  {status.result.user && (
                    <div className="flex items-center justify-between gap-3">
                      <span className="text-muted-foreground">User</span>
                      <span className="min-w-0 truncate font-mono text-xs">{String(status.result.user)}</span>
                    </div>
                  )}
                  {status.result.version && (
                    <div className="flex items-center justify-between gap-3">
                      <span className="text-muted-foreground">Engine</span>
                      <span className="min-w-0 truncate font-mono text-xs">{String(status.result.version)}</span>
                    </div>
                  )}
                  {status.result.error && (
                    <div className="rounded-md border border-amber-500/25 bg-amber-500/10 p-2 text-xs text-amber-700 dark:text-amber-300">
                      {String(status.result.error)}
                    </div>
                  )}
                </div>
              </div>
            ) : (
              <EmptyState>No database status yet.</EmptyState>
            )}
          </Panel>

          <Panel icon={Activity} title="Database activity" description="Recent database-related tool calls and actions.">
            <EventList events={dbEvents} empty="No database activity has been recorded yet." />
          </Panel>
        </div>
      </div>
    </PageFrame>
  );
}

function SecretFormDialog({
  projectId,
  open,
  onOpenChange,
  editKey,
}: {
  projectId: string | null;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  editKey?: string | null;
}) {
  const { toast } = useToast();
  const isEdit = Boolean(editKey);
  const [key, setKey] = useState("");
  const [value, setValue] = useState("");
  const [showValue, setShowValue] = useState(false);

  useEffect(() => {
    if (open) {
      setKey(editKey ?? "");
      setValue("");
      setShowValue(false);
    }
  }, [open, editKey]);

  const mutation = useMutation({
    mutationFn: async () => {
      if (!projectId) throw new Error("Project not found");
      return await apiRequest("POST", `/api/projects/${projectId}/secrets`, { key, value });
    },
    onSuccess: async () => {
      await queryClient.invalidateQueries({ queryKey: ["/api/files", projectId] });
      toast({ title: isEdit ? "Secret updated" : "Secret added", description: `${key} was saved to .env.` });
      onOpenChange(false);
    },
    onError: (err: any) => {
      toast({
        title: "Could not save secret",
        description: err?.message || "Secret update failed.",
        variant: "destructive",
      });
    },
  });

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>{isEdit ? "Update secret" : "New secret"}</DialogTitle>
          <DialogDescription>
            {isEdit
              ? "Enter a new value for this key. It will be written to your project's .env."
              : "Add a key and value. It will be written to your project's .env file."}
          </DialogDescription>
        </DialogHeader>
        <div className="space-y-4 py-1">
          <div className="grid gap-2">
            <Label htmlFor="secret-dialog-key">Key</Label>
            <Input
              id="secret-dialog-key"
              value={key}
              disabled={isEdit}
              onChange={(e) => setKey(e.target.value.toUpperCase().replace(/[^A-Z0-9_]/g, ""))}
              placeholder="OPENAI_API_KEY"
              className="font-mono disabled:opacity-70"
              data-testid="input-secret-dialog-key"
            />
          </div>
          <div className="grid gap-2">
            <Label htmlFor="secret-dialog-value">Value</Label>
            <div className="relative">
              <Input
                id="secret-dialog-value"
                type={showValue ? "text" : "password"}
                value={value}
                onChange={(e) => setValue(e.target.value)}
                placeholder={isEdit ? "Enter new value" : "Paste value"}
                className="pr-10 font-mono"
                data-testid="input-secret-dialog-value"
              />
              <button
                type="button"
                onClick={() => setShowValue((s) => !s)}
                className="absolute right-2 top-1/2 flex h-7 w-7 -translate-y-1/2 items-center justify-center rounded-md text-muted-foreground transition-colors hover:bg-muted hover:text-foreground"
                aria-label={showValue ? "Hide value" : "Show value"}
              >
                {showValue ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
              </button>
            </div>
          </div>
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={() => onOpenChange(false)}>
            Cancel
          </Button>
          <Button
            onClick={() => mutation.mutate()}
            disabled={!key || !value || mutation.isPending}
            data-testid="button-save-secret"
          >
            {mutation.isPending ? <Loader2 className="h-4 w-4 animate-spin" /> : <Save className="h-4 w-4" />}
            {isEdit ? "Update" : "Add secret"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function SecretRow({
  entry,
  onEdit,
  onDelete,
}: {
  entry: EnvEntry;
  onEdit: () => void;
  onDelete: () => void;
}) {
  const { toast } = useToast();
  const [revealed, setRevealed] = useState(false);
  const [copied, setCopied] = useState<"key" | "value" | null>(null);

  const copy = async (text: string, which: "key" | "value") => {
    try {
      await navigator.clipboard.writeText(text);
      setCopied(which);
      setTimeout(() => setCopied((c) => (c === which ? null : c)), 1200);
    } catch {
      toast({ variant: "destructive", title: "Copy failed", description: "Clipboard is unavailable." });
    }
  };

  return (
    <div
      className="group flex items-center gap-1.5 rounded-lg border border-border bg-background p-1.5 transition-colors hover:bg-muted/30"
      data-testid={`secret-row-${entry.key}`}
    >
      <button
        type="button"
        onClick={() => copy(entry.key, "key")}
        title={`Copy ${entry.key}`}
        className="flex min-w-0 flex-1 items-center gap-2 rounded-md px-2 py-2 text-left transition-colors hover:bg-muted/60"
        data-testid={`button-copy-key-${entry.key}`}
      >
        {copied === "key" ? (
          <CheckCircle2 className="h-4 w-4 shrink-0 text-emerald-500" />
        ) : (
          <Copy className="h-4 w-4 shrink-0 text-muted-foreground/70" />
        )}
        <span className="truncate font-mono text-[13px] font-medium">{entry.key}</span>
      </button>

      <div className="flex shrink-0 items-center gap-0.5 rounded-md bg-muted/50 px-1 py-1">
        <button
          type="button"
          onClick={() => copy(entry.value, "value")}
          title="Copy value"
          className="flex h-7 w-7 items-center justify-center rounded-md text-muted-foreground/70 transition-colors hover:bg-muted hover:text-foreground"
          data-testid={`button-copy-value-${entry.key}`}
        >
          {copied === "value" ? (
            <CheckCircle2 className="h-3.5 w-3.5 text-emerald-500" />
          ) : (
            <Copy className="h-3.5 w-3.5" />
          )}
        </button>
        <span
          className={cn(
            "min-w-[60px] max-w-[32vw] truncate text-center font-mono text-[13px] sm:max-w-[220px]",
            revealed ? "text-foreground" : "tracking-[0.18em] text-muted-foreground",
          )}
          title={revealed ? entry.value : undefined}
        >
          {revealed ? entry.value || "—" : "••••••••"}
        </span>
        <button
          type="button"
          onClick={() => setRevealed((r) => !r)}
          title={revealed ? "Hide value" : "Reveal value"}
          className="flex h-7 w-7 items-center justify-center rounded-md text-muted-foreground/70 transition-colors hover:bg-muted hover:text-foreground"
          data-testid={`button-reveal-${entry.key}`}
        >
          {revealed ? <EyeOff className="h-3.5 w-3.5" /> : <Eye className="h-3.5 w-3.5" />}
        </button>
      </div>

      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <button
            type="button"
            title="More actions"
            className="flex h-8 w-8 shrink-0 items-center justify-center rounded-md text-muted-foreground/70 transition-colors hover:bg-muted hover:text-foreground"
            data-testid={`button-secret-menu-${entry.key}`}
          >
            <MoreVertical className="h-4 w-4" />
          </button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end" className="w-44">
          <DropdownMenuItem onClick={onEdit}>
            <Pencil className="mr-2 h-4 w-4" /> Edit value
          </DropdownMenuItem>
          <DropdownMenuItem onClick={() => copy(entry.value, "value")}>
            <Copy className="mr-2 h-4 w-4" /> Copy value
          </DropdownMenuItem>
          <DropdownMenuSeparator />
          <DropdownMenuItem
            onClick={onDelete}
            className="text-destructive focus:text-destructive"
            data-testid={`menu-delete-${entry.key}`}
          >
            <Trash2 className="mr-2 h-4 w-4" /> Delete
          </DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
    </div>
  );
}

export function SecretsPage() {
  const projectId = useProjectId();
  const { toast } = useToast();
  const [search, setSearch] = useState("");
  const [dialogOpen, setDialogOpen] = useState(false);
  const [editKey, setEditKey] = useState<string | null>(null);
  const [deleteKey, setDeleteKey] = useState<string | null>(null);

  const { data: files } = useQuery<ProjectFile[]>({ queryKey: ["/api/files", projectId], enabled: !!projectId });
  const { data: pending } = useQuery<{ requests: SecretsRequest[] }>({
    queryKey: ["/api/projects", projectId, "secrets-requests"],
    enabled: !!projectId,
    refetchInterval: 5000,
  });

  const entries = parseEnvEntries(files);
  const query = search.trim().toLowerCase();
  const filtered = query ? entries.filter((entry) => entry.key.toLowerCase().includes(query)) : entries;
  const pendingRequests = pending?.requests ?? [];

  const deleteMutation = useMutation({
    mutationFn: async (key: string) => {
      if (!projectId) throw new Error("Project not found");
      return await apiRequest("DELETE", `/api/projects/${projectId}/secrets/${encodeURIComponent(key)}`);
    },
    onSuccess: async (_data, key) => {
      await queryClient.invalidateQueries({ queryKey: ["/api/files", projectId] });
      toast({ title: "Secret deleted", description: `${key} was removed from .env.` });
      setDeleteKey(null);
    },
    onError: (err: any) => {
      toast({
        title: "Could not delete secret",
        description: err?.message || "Delete failed.",
        variant: "destructive",
      });
    },
  });

  const openNew = () => {
    setEditKey(null);
    setDialogOpen(true);
  };
  const openEdit = (key: string) => {
    setEditKey(key);
    setDialogOpen(true);
  };

  return (
    <PageFrame
      icon={KeyRound}
      title="Secrets"
      description="Store API keys and credentials in your project's .env. Reveal, copy, edit, or remove them anytime."
      action={
        <Button onClick={openNew} className="shrink-0" data-testid="button-new-secret">
          <Plus className="h-4 w-4" /> New Secret
        </Button>
      }
    >
      {pendingRequests.length > 0 && (
        <Panel
          icon={ShieldCheck}
          title="Pending requests"
          description="The agent is requesting credentials to continue building."
        >
          <div className="space-y-3">
            {pendingRequests.map((request) => (
              <SecretsRequestCard
                key={request.requestId}
                request={request}
                onResolved={() => {
                  queryClient.invalidateQueries({ queryKey: ["/api/projects", projectId, "secrets-requests"] });
                  queryClient.invalidateQueries({ queryKey: ["/api/files", projectId] });
                }}
              />
            ))}
          </div>
        </Panel>
      )}

      <section className="min-w-0 overflow-hidden rounded-md border border-border bg-background">
        <div className="flex items-center gap-2 border-b border-border px-4 py-3">
          <h2 className="text-sm font-semibold">Secrets</h2>
          <Badge variant="secondary" className="rounded-full px-2 text-[11px]">
            {entries.length}
          </Badge>
        </div>

        <div className="border-b border-border p-3">
          <div className="relative">
            <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
            <Input
              value={search}
              onChange={(event) => setSearch(event.target.value)}
              placeholder="Filter secrets by name"
              className="pl-9"
              data-testid="input-secret-filter"
            />
          </div>
        </div>

        <div className="p-3">
          {entries.length === 0 ? (
            <EmptyState>No secrets yet. Add your first one with "New Secret".</EmptyState>
          ) : filtered.length === 0 ? (
            <EmptyState>No secrets match "{search}".</EmptyState>
          ) : (
            <div className="space-y-2">
              {filtered.map((entry) => (
                <SecretRow
                  key={entry.key}
                  entry={entry}
                  onEdit={() => openEdit(entry.key)}
                  onDelete={() => setDeleteKey(entry.key)}
                />
              ))}
            </div>
          )}
        </div>
      </section>

      <SecretFormDialog
        projectId={projectId}
        open={dialogOpen}
        onOpenChange={setDialogOpen}
        editKey={editKey}
      />

      <Dialog open={Boolean(deleteKey)} onOpenChange={(o) => !o && setDeleteKey(null)}>
        <DialogContent className="sm:max-w-sm">
          <DialogHeader>
            <DialogTitle>Delete secret?</DialogTitle>
            <DialogDescription>
              <span className="break-all font-mono text-foreground">{deleteKey}</span> will be permanently removed
              from .env. This cannot be undone.
            </DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button variant="outline" onClick={() => setDeleteKey(null)}>
              Cancel
            </Button>
            <Button
              variant="destructive"
              onClick={() => deleteKey && deleteMutation.mutate(deleteKey)}
              disabled={deleteMutation.isPending}
              data-testid="button-confirm-delete-secret"
            >
              {deleteMutation.isPending ? <Loader2 className="h-4 w-4 animate-spin" /> : <Trash2 className="h-4 w-4" />}
              Delete
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </PageFrame>
  );
}

export function LogsPage() {
  const projectId = useProjectId();
  const { toast } = useToast();
  const { data: messages } = useQuery<Message[]>({ queryKey: ["/api/messages", projectId], enabled: !!projectId });
  const { data: deployments } = useQuery<Deployment[]>({
    queryKey: ["/api/projects", projectId, "deployments"],
    enabled: !!projectId,
    refetchInterval: 5000,
  });

  const messageEvents = (messages ?? [])
    .slice(-16)
    .reverse()
    .map((message) => ({
      id: message.id,
      title: message.role === "assistant" ? "Agent response" : "User request",
      detail: compactText(message.content || "No text"),
      when: message.createdAt,
    }));
  const deployEvents = (deployments ?? []).slice(0, 10).map((deployment) => ({
    id: deployment.id,
    title: `Deployment ${deploymentStatusLabel(deployment.status)}`,
    detail: deployment.errorMessage || deployment.customDomain || deployment.liveUrl || deployment.provider,
    when: deployment.updatedAt || deployment.createdAt,
  }));
  const toolEvents = collectToolEvents(messages);
  const logText = [
    "Conversation",
    ...messageEvents.map((event) => `[${formatWhen(event.when)}] ${event.title}: ${event.detail}`),
    "",
    "Deployments",
    ...deployEvents.map((event) => `[${formatWhen(event.when)}] ${event.title}: ${event.detail || ""}`),
    "",
    "Tools",
    ...toolEvents.map((event) => `[${formatWhen(event.when)}] ${event.title}: ${event.detail || ""}`),
  ].join("\n");

  const downloadLogs = () => {
    const blob = new Blob([logText], { type: "text/plain" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `infonex-project-${projectId || "logs"}.txt`;
    document.body.appendChild(a);
    a.click();
    URL.revokeObjectURL(url);
    document.body.removeChild(a);
  };

  return (
    <PageFrame
      icon={ScrollText}
      title="Logs"
      description="Recent agent messages, tool actions, and deployment events in one timeline."
      action={
        <div className="flex flex-wrap gap-2">
          <Button
            size="sm"
            variant="outline"
            onClick={() => {
              queryClient.invalidateQueries({ queryKey: ["/api/messages", projectId] });
              queryClient.invalidateQueries({ queryKey: ["/api/projects", projectId, "deployments"] });
            }}
          >
            <RefreshCw className="h-4 w-4" />
            Refresh
          </Button>
          <Button
            size="sm"
            variant="outline"
            onClick={() => {
              navigator.clipboard.writeText(logText);
              toast({ title: "Logs copied", description: "Timeline text copied to clipboard." });
            }}
          >
            <Copy className="h-4 w-4" />
            Copy
          </Button>
          <Button size="sm" variant="outline" onClick={downloadLogs}>
            <Download className="h-4 w-4" />
            Export
          </Button>
        </div>
      }
    >
      <div className="grid gap-4 lg:grid-cols-[minmax(0,1fr)_380px]">
        <Panel icon={MessageSquare} title="Conversation timeline">
          <EventList events={messageEvents} empty="No messages yet." />
        </Panel>
        <div className="space-y-4">
          <Panel icon={Rocket} title="Deployment events">
            <EventList events={deployEvents} empty="No deployments yet." />
          </Panel>
          <Panel icon={Activity} title="Tool activity">
            <EventList events={toolEvents} empty="No tool activity yet." />
          </Panel>
        </div>
      </div>
    </PageFrame>
  );
}

export function DomainsPage() {
  const projectId = useProjectId();
  const [, setLocation] = useLocation();
  const { toast } = useToast();
  const { data: deployments } = useQuery<Deployment[]>({
    queryKey: ["/api/projects", projectId, "deployments"],
    enabled: !!projectId,
    refetchInterval: 5000,
  });

  const production = latestProductionDeployment(deployments);
  const isActive = String(production?.status || "").toUpperCase() === "ACTIVE";
  const platformUrl = normalizeUrl(production?.customDomain || production?.liveUrl || production?.previewUrl);
  const customUrl = normalizeUrl(production?.userCustomDomain);
  const customVerified = production?.userCustomDomainStatus === "VERIFIED";
  const pendingDns = production?.userCustomDomain && production?.userCustomDomainTarget && !customVerified;

  return (
    <PageFrame
      icon={Globe2}
      title="Domains"
      description="Manage the Infonex app URL, custom domain status, DNS records, and SSL readiness."
      action={
        <Button size="sm" onClick={() => projectId && setLocation(`/project/${projectId}/deployments`)}>
          <Rocket className="h-4 w-4" />
          Manage
        </Button>
      }
    >
      <MetricGrid
        metrics={[
          { label: "Production", value: deploymentStatusLabel(production?.status) },
          { label: "Platform domain", value: platformUrl ? "Ready" : "Waiting" },
          { label: "Custom domain", value: customVerified ? "Verified" : production?.userCustomDomain ? "DNS pending" : "Not set" },
          { label: "SSL", value: isActive ? "Automatic" : "After deploy" },
        ]}
      />

      {!isActive && (
        <Alert>
          <AlertTriangle className="h-4 w-4" />
          <AlertTitle>Custom domains unlock after production is live</AlertTitle>
          <AlertDescription>
            Deploy successfully first, then connect and verify a custom domain from the Deployments tab.
          </AlertDescription>
        </Alert>
      )}

      <div className="grid gap-4 lg:grid-cols-2">
        <Panel icon={Globe2} title="Available domains" description="Verified apps are reachable from both domains.">
          <div className="space-y-3">
            {platformUrl ? (
              <div className="flex min-w-0 items-center gap-2 rounded-md border border-border px-3 py-2 text-sm">
                <a href={platformUrl} target="_blank" rel="noreferrer" className="flex min-w-0 flex-1 items-center gap-2 text-primary">
                  <Globe2 className="h-4 w-4 shrink-0" />
                  <span className="truncate">{platformUrl}</span>
                  <ExternalLink className="h-3.5 w-3.5 shrink-0" />
                </a>
                <Button
                  size="icon"
                  variant="ghost"
                  className="h-7 w-7 shrink-0"
                  onClick={() => {
                    navigator.clipboard.writeText(platformUrl);
                    toast({ title: "Domain copied", description: "Platform domain copied to clipboard." });
                  }}
                  aria-label="Copy platform domain"
                >
                  <Copy className="h-3.5 w-3.5" />
                </Button>
              </div>
            ) : (
              <EmptyState>No platform domain yet.</EmptyState>
            )}
            {customVerified && customUrl && (
              <div className="flex min-w-0 items-center gap-2 rounded-md border border-emerald-500/25 bg-emerald-500/10 px-3 py-2 text-sm">
                <a href={customUrl} target="_blank" rel="noreferrer" className="flex min-w-0 flex-1 items-center gap-2 text-emerald-700 dark:text-emerald-300">
                  <ShieldCheck className="h-4 w-4 shrink-0" />
                  <span className="truncate">{customUrl}</span>
                  <ExternalLink className="h-3.5 w-3.5 shrink-0" />
                </a>
                <Button
                  size="icon"
                  variant="ghost"
                  className="h-7 w-7 shrink-0 text-emerald-700 dark:text-emerald-300"
                  onClick={() => {
                    navigator.clipboard.writeText(customUrl);
                    toast({ title: "Domain copied", description: "Custom domain copied to clipboard." });
                  }}
                  aria-label="Copy custom domain"
                >
                  <Copy className="h-3.5 w-3.5" />
                </Button>
              </div>
            )}
          </div>
        </Panel>

        <Panel icon={Clock3} title="DNS verification" description="Records disappear after verification succeeds.">
          {pendingDns ? (
            <div className="space-y-3">
              <Badge variant="outline" className="w-fit border-amber-500/25 bg-amber-500/10 text-amber-700 dark:text-amber-300">
                DNS pending
              </Badge>
              <div className="rounded-md border border-border bg-muted/30 p-3 text-sm">
                <div className="grid gap-2">
                  <div>
                    <span className="text-muted-foreground">Type</span>
                    <div className="font-mono">CNAME</div>
                  </div>
                  <div>
                    <span className="text-muted-foreground">Name</span>
                    <div className="break-all font-mono">{production.userCustomDomain}</div>
                  </div>
                  <div>
                    <span className="text-muted-foreground">Value</span>
                    <div className="break-all font-mono">{production.userCustomDomainTarget}</div>
                  </div>
                </div>
              </div>
            </div>
          ) : customVerified ? (
            <div className="rounded-md border border-emerald-500/25 bg-emerald-500/10 p-3 text-sm text-emerald-700 dark:text-emerald-300">
              DNS is verified and SSL is handled automatically.
            </div>
          ) : (
            <EmptyState>No custom domain configured.</EmptyState>
          )}
        </Panel>
      </div>
    </PageFrame>
  );
}

export function ProjectSettingsPage() {
  const projectId = useProjectId();
  const { toast } = useToast();
  const { data: project, isLoading } = useQuery<Project>({
    queryKey: ["/api/projects", projectId],
    enabled: !!projectId,
  });
  const [name, setName] = useState("");
  const [description, setDescription] = useState("");
  const [workflowCommand, setWorkflowCommand] = useState("");

  useEffect(() => {
    if (!project) return;
    setName(project.name || "");
    setDescription(project.description || "");
    setWorkflowCommand(project.workflowCommand || "");
  }, [project]);

  const updateMutation = useMutation({
    mutationFn: async () => {
      if (!projectId) throw new Error("Project not found");
      if (!name.trim()) throw new Error("Project name is required");
      return await apiRequest("PATCH", `/api/projects/${projectId}`, {
        name: name.trim(),
        description: description.trim() || null,
        workflowCommand: workflowCommand.trim() || null,
      });
    },
    onSuccess: async (updated: Project) => {
      queryClient.setQueryData(["/api/projects", projectId], updated);
      await queryClient.invalidateQueries({ queryKey: ["/api/projects"] });
      toast({ title: "Settings saved", description: "Project details were updated." });
    },
    onError: (err: any) => {
      toast({
        title: "Could not save settings",
        description: err?.message || "Project settings update failed.",
        variant: "destructive",
      });
    },
  });

  return (
    <PageFrame icon={Settings} title="Settings" description="Edit project details and workflow command defaults.">
      {isLoading ? (
        <div className="flex h-40 items-center justify-center">
          <Loader2 className="h-6 w-6 animate-spin text-muted-foreground" />
        </div>
      ) : (
        <div className="grid gap-4 lg:grid-cols-[minmax(0,1fr)_360px]">
          <Panel icon={Settings} title="Project details">
            <div className="space-y-4">
              <div className="grid gap-2">
                <Label htmlFor="project-name">Name</Label>
                <Input id="project-name" value={name} onChange={(event) => setName(event.target.value)} />
              </div>
              <div className="grid gap-2">
                <Label htmlFor="project-description">Description</Label>
                <Textarea
                  id="project-description"
                  value={description}
                  onChange={(event) => setDescription(event.target.value)}
                  rows={4}
                />
              </div>
              <div className="grid gap-2">
                <Label htmlFor="workflow-command">Workflow command</Label>
                <Input
                  id="workflow-command"
                  value={workflowCommand}
                  onChange={(event) => setWorkflowCommand(event.target.value)}
                  placeholder="npm install && npm run dev"
                />
              </div>
              <Button onClick={() => updateMutation.mutate()} disabled={updateMutation.isPending}>
                {updateMutation.isPending ? <Loader2 className="h-4 w-4 animate-spin" /> : <Save className="h-4 w-4" />}
                Save settings
              </Button>
            </div>
          </Panel>

          <Panel icon={Activity} title="Project status">
            <div className="space-y-3 text-sm">
              <div className="flex items-center justify-between gap-3">
                <span className="text-muted-foreground">Project ID</span>
                <span className="truncate font-mono text-xs">{project?.id || "Unknown"}</span>
              </div>
              <div className="flex items-center justify-between gap-3">
                <span className="text-muted-foreground">Sandbox</span>
                <Badge variant="outline" className={cn(project?.sandboxId ? "border-emerald-500/25 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300" : "")}>
                  {project?.sandboxId ? "Connected" : "Not created"}
                </Badge>
              </div>
              <div className="flex items-center justify-between gap-3">
                <span className="text-muted-foreground">Created</span>
                <span>{formatWhen(project?.createdAt)}</span>
              </div>
              <div className="flex items-center justify-between gap-3">
                <span className="text-muted-foreground">Updated</span>
                <span>{formatWhen(project?.updatedAt)}</span>
              </div>
              {project?.sandboxUrl && (
                <a href={project.sandboxUrl} target="_blank" rel="noreferrer" className="flex items-center gap-2 rounded-md border border-border px-3 py-2 text-primary">
                  <ExternalLink className="h-4 w-4" />
                  <span className="truncate">Open sandbox</span>
                </a>
              )}
            </div>
          </Panel>
        </div>
      )}
    </PageFrame>
  );
}
