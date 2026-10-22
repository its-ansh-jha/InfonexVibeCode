import { useMemo, useState } from "react";
import { useLocation } from "wouter";
import { useMutation, useQuery } from "@tanstack/react-query";
import {
  AlertTriangle,
  CheckCircle2,
  ChevronDown,
  Download,
  Hammer,
  Loader2,
  QrCode,
  Smartphone,
} from "lucide-react";
import { QRCodeSVG } from "qrcode.react";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { apiRequest, queryClient } from "@/lib/queryClient";
import { getAuthToken } from "@/lib/authToken";
import { useToast } from "@/hooks/use-toast";
import { cn } from "@/lib/utils";
import { useAuth } from "@/hooks/useAuth";
import type { AppBuild, Project } from "@shared/schema";

const ACTIVE_STATUSES = new Set(["queued", "building"]);

function formatBytes(bytes?: number | null): string {
  if (!bytes) return "";
  return `${(bytes / 1024 / 1024).toFixed(1)} MB`;
}

function formatDuration(start: string | Date, end?: string | Date | null): string {
  const ms = (end ? new Date(end).getTime() : Date.now()) - new Date(start).getTime();
  const totalSec = Math.max(0, Math.floor(ms / 1000));
  const min = Math.floor(totalSec / 60);
  const sec = totalSec % 60;
  return min > 0 ? `${min}m ${sec}s` : `${sec}s`;
}

function StatusBadge({ status }: { status: string }) {
  if (status === "success") {
    return (
      <Badge variant="outline" className="gap-1 border-chart-2/40 text-chart-2 text-[10px]">
        <CheckCircle2 className="h-3 w-3" /> Success
      </Badge>
    );
  }
  if (status === "failed") {
    return (
      <Badge variant="outline" className="gap-1 border-destructive/40 text-destructive text-[10px]">
        <AlertTriangle className="h-3 w-3" /> Failed
      </Badge>
    );
  }
  return (
    <Badge variant="outline" className="gap-1 text-[10px]">
      <Loader2 className="h-3 w-3 animate-spin" />
      {status === "queued" ? "Queued" : "Building"}
    </Badge>
  );
}

export function BuildApkPanel({ projectId }: { projectId: string }) {
  const { toast } = useToast();
  const [open, setOpen] = useState(false);
  const [logOpen, setLogOpen] = useState(false);
  const [qrUrl, setQrUrl] = useState<string | null>(null);
  const [isDownloading, setIsDownloading] = useState(false);

  const buildsKey = useMemo(() => ["/api/projects", projectId, "builds"], [projectId]);

  const { data: builds } = useQuery<AppBuild[]>({
    queryKey: buildsKey,
    enabled: !!projectId,
    // Poll every 5s while a build is running, otherwise stop.
    refetchInterval: (query) => {
      const rows = query.state.data as AppBuild[] | undefined;
      return rows?.some((b) => ACTIVE_STATUSES.has(b.status)) ? 5000 : false;
    },
  });

  const latest = builds?.[0];
  const isActive = !!latest && ACTIVE_STATUSES.has(latest.status);

  const startBuild = useMutation({
    mutationFn: () => apiRequest("POST", `/api/projects/${projectId}/build-apk`),
    onSuccess: () => {
      setLogOpen(false);
      setQrUrl(null);
      queryClient.invalidateQueries({ queryKey: buildsKey });
    },
    onError: (err: any) => {
      toast({
        title: "Could not start APK build",
        description: err.message,
        variant: "destructive",
      });
    },
  });

  const handleDownload = async () => {
    if (!latest) return;
    setIsDownloading(true);
    try {
      const token = await getAuthToken();
      const res = await fetch(`/api/builds/${latest.id}/apk`, {
        headers: token ? { Authorization: `Bearer ${token}` } : {},
      });
      if (!res.ok) throw new Error(`Download failed (${res.status})`);
      const blob = await res.blob();
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = `app-v${latest.versionCode}.apk`;
      a.click();
      URL.revokeObjectURL(url);
    } catch (err: any) {
      toast({ title: "APK download failed", description: err.message, variant: "destructive" });
    } finally {
      setIsDownloading(false);
    }
  };

  const handleShowQr = async () => {
    if (!latest) return;
    try {
      const data = await apiRequest("GET", `/api/builds/${latest.id}/apk-url`);
      setQrUrl(data.url);
    } catch (err: any) {
      toast({ title: "Could not create install link", description: err.message, variant: "destructive" });
    }
  };

  return (
    <>
      <Button
        type="button"
        size="sm"
        variant={isActive ? "outline" : "default"}
        onClick={() => setOpen(true)}
        className="h-8 px-2.5 md:px-3"
        data-testid="button-build-apk"
      >
        {isActive ? (
          <Loader2 className="h-3.5 w-3.5 animate-spin" />
        ) : (
          <Smartphone className="h-3.5 w-3.5" />
        )}
        <span className="hidden sm:inline">{isActive ? "Building…" : "Build APK"}</span>
      </Button>

      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent className="max-w-lg gap-0 p-0 overflow-hidden">
          <DialogHeader className="p-4 pb-3 border-b border-border">
            <DialogTitle className="flex items-center gap-2 text-base">
              <Smartphone className="h-4 w-4" /> Android APK builds
            </DialogTitle>
            <DialogDescription className="text-xs">
              Compiles your app into an installable Android APK on our build
              server. Builds usually take 10–15 minutes; the very first build
              for a project can take up to 25.
            </DialogDescription>
          </DialogHeader>

          <div className="p-4 space-y-4 max-h-[70vh] overflow-y-auto">
            <Button
              onClick={() => startBuild.mutate()}
              disabled={isActive || startBuild.isPending}
              className="w-full gap-2"
              data-testid="button-start-apk-build"
            >
              {isActive || startBuild.isPending ? (
                <Loader2 className="h-4 w-4 animate-spin" />
              ) : (
                <Hammer className="h-4 w-4" />
              )}
              {isActive
                ? latest?.status === "queued"
                  ? "Waiting in queue…"
                  : "Building your APK…"
                : `Build APK${latest ? ` (v${latest.versionCode + 1})` : ""}`}
            </Button>

            {latest && (
              <div className="rounded-lg border border-border">
                <div className="flex items-center gap-2 p-3">
                  <StatusBadge status={latest.status} />
                  <span className="text-xs text-muted-foreground">
                    v{latest.versionCode}
                    {latest.status === "success" && latest.apkSize
                      ? ` · ${formatBytes(latest.apkSize)}`
                      : ""}
                    {" · "}
                    {ACTIVE_STATUSES.has(latest.status)
                      ? `${formatDuration(latest.createdAt)} elapsed`
                      : formatDuration(latest.createdAt, latest.completedAt)}
                  </span>
                </div>

                {latest.status === "failed" && latest.error && (
                  <p className="px-3 pb-2 text-xs text-destructive break-words">{latest.error}</p>
                )}

                {latest.status === "success" && (
                  <div className="flex flex-wrap gap-2 px-3 pb-3">
                    <Button
                      size="sm"
                      variant="outline"
                      onClick={handleDownload}
                      disabled={isDownloading}
                      className="h-8 gap-1.5 text-xs"
                      data-testid="button-download-apk"
                    >
                      {isDownloading ? (
                        <Loader2 className="h-3.5 w-3.5 animate-spin" />
                      ) : (
                        <Download className="h-3.5 w-3.5" />
                      )}
                      Download APK
                    </Button>
                    <Button
                      size="sm"
                      variant="outline"
                      onClick={handleShowQr}
                      className="h-8 gap-1.5 text-xs"
                      data-testid="button-apk-qr"
                    >
                      <QrCode className="h-3.5 w-3.5" /> Install on phone
                    </Button>
                  </div>
                )}

                {qrUrl && latest.status === "success" && (
                  <div className="flex flex-col items-center gap-2 border-t border-border p-4">
                    <div className="rounded-lg bg-white p-3">
                      <QRCodeSVG value={qrUrl} size={168} />
                    </div>
                    <p className="text-center text-[11px] text-muted-foreground max-w-[260px]">
                      Scan with your Android phone to download and install.
                      Link expires in 30 minutes. You may need to allow
                      "Install unknown apps" for your browser.
                    </p>
                  </div>
                )}

                {(latest.logTail || ACTIVE_STATUSES.has(latest.status)) && (
                  <div className="border-t border-border">
                    <button
                      type="button"
                      onClick={() => setLogOpen((v) => !v)}
                      className="flex w-full items-center justify-between px-3 py-2 text-xs text-muted-foreground hover:text-foreground"
                      data-testid="button-toggle-build-log"
                    >
                      Build log
                      <ChevronDown className={cn("h-3.5 w-3.5 transition-transform", logOpen && "rotate-180")} />
                    </button>
                    {logOpen && (
                      <pre className="max-h-56 overflow-auto whitespace-pre-wrap break-words bg-muted/40 px-3 py-2 font-mono text-[10px] leading-relaxed text-muted-foreground">
                        {latest.logTail || "Waiting for the build server to start…"}
                      </pre>
                    )}
                  </div>
                )}
              </div>
            )}

            {builds && builds.length > 1 && (
              <div className="space-y-1.5">
                <p className="text-[11px] font-medium text-muted-foreground uppercase tracking-wide">
                  Previous builds
                </p>
                {builds.slice(1, 4).map((b) => (
                  <div
                    key={b.id}
                    className="flex items-center gap-2 rounded-md border border-border/60 px-3 py-1.5"
                  >
                    <StatusBadge status={b.status} />
                    <span className="text-xs text-muted-foreground">
                      v{b.versionCode}
                      {b.apkSize ? ` · ${formatBytes(b.apkSize)}` : ""}
                    </span>
                  </div>
                ))}
              </div>
            )}
          </div>
        </DialogContent>
      </Dialog>
    </>
  );
}

/**
 * Header button — renders only when the current route is a mobile project.
 * Mounted next to DeployButton in the app header.
 */
export function BuildApkButton() {
  const [location] = useLocation();
  const { user } = useAuth();
  const pathParts = location.split("/");
  const projectId = pathParts[1] === "project" ? pathParts[2] : null;

  const { data: project } = useQuery<Project>({
    queryKey: ["/api/projects", projectId],
    enabled: !!projectId && !!user,
  });

  if (!user || !projectId || project?.projectType !== "mobile") return null;

  return <BuildApkPanel projectId={projectId} />;
}
