import { useQuery } from "@tanstack/react-query";
import { useParams } from "wouter";
import { Copy, Download, ExternalLink, Loader2, RefreshCw, Maximize2, Minimize2, Play } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { useToast } from "@/hooks/use-toast";
import type { Project } from "@shared/schema";
import { useState, useEffect, useRef } from "react";
import { getAuthToken } from "@/lib/authToken";
import { queryClient } from "@/lib/queryClient";
import { useAgentBusy } from "@/hooks/useAgentBusy";
import { PhoneFrame } from "@/components/PhoneFrame";
import { cn } from "@/lib/utils";

export default function PreviewPage() {
  const { id: projectId } = useParams();
  const { toast } = useToast();
  const [isRefreshing, setIsRefreshing] = useState(false);
  const [isRecreating, setIsRecreating] = useState(false);
  const [sandboxExpired, setSandboxExpired] = useState(false);
  const [isFullscreen, setIsFullscreen] = useState(false);
  const [isRunningCommand, setIsRunningCommand] = useState(false);
  const [overrideUrl, setOverrideUrl] = useState<string | null>(null);
  const [refreshKey, setRefreshKey] = useState(0);
  const [iframeError, setIframeError] = useState(false);
  const isAgentBusy = useAgentBusy(projectId);
  const prevBusyRef = useRef(false);

  // When the agent finishes working, reload the iframe automatically so the
  // user sees the freshly built app without a manual refresh.
  useEffect(() => {
    if (prevBusyRef.current && !isAgentBusy) {
      setRefreshKey((k) => k + 1);
    }
    prevBusyRef.current = isAgentBusy;
  }, [isAgentBusy]);

  const { data: project, isLoading: projectLoading, refetch: refetchProject } = useQuery<Project>({
    queryKey: ["/api/projects", projectId],
    enabled: !!projectId,
  });

  const { data: sandboxData, refetch: refetchSandbox } = useQuery<{ url: string }>({
    queryKey: ["/api/sandbox", projectId, "url"],
    enabled: !!projectId && !!project?.sandboxId,
  });

  // Validate sandbox periodically
  useEffect(() => {
    if (!projectId) return;

    const validateSandbox = async () => {
      try {
        // If no sandboxId exists yet, nothing to validate
        if (!project?.sandboxId) {
          setSandboxExpired(false);
          return;
        }

        // Don't mark expired just because we can't get an auth token right now — retry next cycle
        const idToken = await getAuthToken().catch(() => null);
        if (!idToken) return;

        const response = await fetch(`/api/sandbox/${projectId}/validate`, {
          headers: { "Authorization": `Bearer ${idToken}` },
        });

        if (response.ok) {
          const data = await response.json();
          // When the branded preview proxy is enabled the server auto-heals
          // dead sandboxes, so never surface the scary "expired" state.
          setSandboxExpired(!data.isValid && !data.autoHeals);
        } else if (response.status === 401 || response.status === 403) {
          // Auth issue — don't mark expired, just skip this cycle
          return;
        } else {
          // 500 / network error — mark expired so user can recreate
          setSandboxExpired(true);
        }
      } catch {
        // Network error — mark expired
        setSandboxExpired(true);
      }
    };

    validateSandbox();
    const interval = setInterval(validateSandbox, 5000);
    return () => clearInterval(interval);
  }, [projectId, project?.sandboxId]);

  // Mark sandbox as expired if iframe error is detected
  useEffect(() => {
    if (iframeError && project?.sandboxId) {
      console.log('Iframe error detected, marking sandbox as expired');
      setSandboxExpired(true);
    }
  }, [iframeError, project?.sandboxId]);

  if (projectLoading) {
    return (
      <div className="flex items-center justify-center h-full">
        <Loader2 className="h-8 w-8 animate-spin text-muted-foreground" />
      </div>
    );
  }

  // Use override URL if set (during sandbox recreation), otherwise use DB values
  let previewUrl = overrideUrl || project?.sandboxUrl || sandboxData?.url;

  // Add refresh timestamp to URL when refreshKey changes (for auto-refresh)
  if (previewUrl && refreshKey > 0) {
    try {
      const url = new URL(previewUrl);
      url.searchParams.set('_refresh', Date.now().toString());
      previewUrl = url.toString();
    } catch (e) {
      // If URL parsing fails, use original URL
    }
  }

  const hasSandbox = !!project?.sandboxId;

  const handleCopyUrl = () => {
    if (previewUrl) {
      navigator.clipboard.writeText(previewUrl);
      toast({
        title: "URL copied",
        description: "Preview URL copied to clipboard",
      });
    }
  };

  const handleDownloadSource = async () => {
    try {
      const response = await fetch(`/api/files/${projectId}/download`, {
        credentials: 'include',
      });

      if (!response.ok) throw new Error('Download failed');

      const data = await response.json();
      const blob = new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' });
      const url = window.URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `${project?.name || 'project'}-source.json`;
      document.body.appendChild(a);
      a.click();
      window.URL.revokeObjectURL(url);
      document.body.removeChild(a);

      toast({
        title: "Download started",
        description: "Source code is being downloaded",
      });
    } catch (error) {
      toast({
        title: "Download failed",
        description: "Failed to download source code",
        variant: "destructive",
      });
    }
  };

  const handleRefresh = async () => {
    setIsRefreshing(true);

    // Reload the iframe by adding a timestamp to force refresh
    const iframe = document.querySelector('[data-testid="iframe-preview"]') as HTMLIFrameElement;
    if (iframe && previewUrl) {
      const url = new URL(previewUrl);
      url.searchParams.set('_refresh', Date.now().toString());
      iframe.src = url.toString();
    }

    await Promise.all([refetchProject(), refetchSandbox()]);
    setIsRefreshing(false);
    toast({
      title: "Refreshed",
      description: "Preview has been refreshed",
    });
  };

  const handleRecreateSandbox = async () => {
    setIsRecreating(true);
    try {
      const idToken = await getAuthToken();
      const response = await fetch(`/api/sandbox/${projectId}/recreate`, {
        method: "POST",
        headers: {
          "Authorization": `Bearer ${idToken}`,
        },
      });

      if (!response.ok) {
        throw new Error("Failed to recreate sandbox");
      }

      const data = await response.json();

      // IMMEDIATELY set the new sandbox URL to prevent showing old sandbox
      setOverrideUrl(data.url);

      // Invalidate and refetch project data in the background
      queryClient.invalidateQueries({ queryKey: ["/api/projects", projectId] });
      queryClient.invalidateQueries({ queryKey: ["/api/sandbox", projectId, "url"] });
      refetchProject();
      refetchSandbox();

      setSandboxExpired(false);

      toast({
        title: "Sandbox recreated",
        description: `New sandbox created with ${data.filesSynced} files synced`,
      });

      // If there's a workflow command, run it automatically
      if (data.workflowCommand) {
        toast({
          title: "Running workflow",
          description: data.workflowCommand,
        });

        // Show message to refresh manually
        setTimeout(() => {
          toast({
            title: "App is starting",
            description: "Refresh the preview 2-3 times to see your app",
          });
        }, 1000);

        // Clear override URL after a short delay
        setTimeout(() => {
          setOverrideUrl(null);
        }, 3000);
      } else {
        // If no workflow command, clear override after 3 seconds
        setTimeout(() => {
          setOverrideUrl(null);
        }, 3000);
      }
    } catch (error: any) {
      toast({
        title: "Failed to recreate sandbox",
        description: error.message,
        variant: "destructive",
      });
      setOverrideUrl(null);
    } finally {
      setIsRecreating(false);
    }
  };

  const handleRunCommand = async () => {
    if (!project?.workflowCommand) {
      toast({
        title: "No command configured",
        description: "The AI hasn't configured a run command yet",
        variant: "destructive",
      });
      return;
    }

    setIsRunningCommand(true);
    try {
      const idToken = await getAuthToken();
      const response = await fetch(`/api/sandbox/${projectId}/run-workflow`, {
        method: "POST",
        headers: {
          "Authorization": `Bearer ${idToken}`,
        },
      });

      if (!response.ok) {
        throw new Error("Failed to run command");
      }

      toast({
        title: "Command started",
        description: project.workflowCommand,
      });
    } catch (error: any) {
      toast({
        title: "Failed to run command",
        description: error.message,
        variant: "destructive",
      });
    } finally {
      setIsRunningCommand(false);
    }
  };

  if (!hasSandbox && !isAgentBusy) {
    return (
      <div className="flex items-center justify-center h-full">
        <div className="flex flex-col items-center gap-3 max-w-md mx-auto text-center p-6">
          <Loader2 className="h-8 w-8 animate-spin text-muted-foreground" />
          <p className="text-muted-foreground text-sm">Setting up sandbox…</p>
          <p className="text-xs text-muted-foreground/60">Start chatting with the AI to build your app</p>
        </div>
      </div>
    );
  }

  return (
    <div className="flex flex-col h-full bg-muted/30">
      {/* Header - visible on all devices */}
      <div className="border-b border-border dark:border-border p-3 md:p-4 bg-background">
        <div className="flex flex-wrap items-center gap-2">
          <Play className="h-4 w-4 md:h-5 md:w-5 text-muted-foreground" />
          <h1 className="text-base md:text-lg font-semibold">Preview</h1>
          {hasSandbox && (
            <Badge variant="outline" className={cn(
              "gap-1.5 ml-2 text-[10px] sm:text-xs",
              sandboxExpired && "border-destructive text-destructive"
            )}>
              <div className={cn(
                "w-1.5 h-1.5 rounded-full",
                sandboxExpired ? "bg-destructive" : "bg-chart-2 animate-pulse"
              )} />
              {sandboxExpired ? 'Expired' : 'Active'}
            </Badge>
          )}
          <div className="ml-auto flex flex-wrap items-center justify-end gap-2">
            {/* Recreate button always visible in header when expired — not hidden behind previewUrl */}
            {sandboxExpired && hasSandbox && (
              <Button
                variant="destructive"
                size="sm"
                onClick={handleRecreateSandbox}
                disabled={isRecreating}
                className="h-7 gap-1.5 text-xs"
                data-testid="button-recreate-sandbox-header"
              >
                {isRecreating ? (
                  <Loader2 className="h-3 w-3 animate-spin" />
                ) : (
                  <RefreshCw className="h-3 w-3" />
                )}
                {isRecreating ? 'Recreating…' : 'Recreate Sandbox'}
              </Button>
            )}
          </div>
        </div>
      </div>

      {/* Preview container */}
      <div className="flex-1 flex items-center justify-center p-2 sm:p-4">
        {isAgentBusy ? (
          <div className="flex flex-col items-center gap-5 max-w-sm mx-auto text-center p-6">
            <div className="relative flex items-center justify-center">
              <span className="absolute h-20 w-20 rounded-full bg-primary/15 animate-ping" />
              <span className="absolute h-16 w-16 rounded-full bg-primary/20 animate-pulse" />
              <div className="relative flex h-14 w-14 items-center justify-center rounded-full bg-primary/10 border border-primary/30 shadow-[0_0_24px_hsl(var(--primary)/0.35)]">
                <Loader2 className="h-6 w-6 animate-spin text-primary" />
              </div>
            </div>
            <div className="space-y-1.5">
              <p className="text-sm font-semibold">Agent is working…</p>
              <p className="text-xs text-muted-foreground">
                Hang tight — your preview will be ready as soon as the agent
                finishes building.
              </p>
            </div>
            <div className="flex items-center gap-1.5" aria-hidden>
              <span className="h-1.5 w-1.5 rounded-full bg-primary animate-bounce [animation-delay:-0.3s]" />
              <span className="h-1.5 w-1.5 rounded-full bg-primary animate-bounce [animation-delay:-0.15s]" />
              <span className="h-1.5 w-1.5 rounded-full bg-primary animate-bounce" />
            </div>
          </div>
        ) : previewUrl ? (
          <div className={cn(
            "w-full h-full flex flex-col bg-background rounded-lg sm:rounded-xl shadow-xl sm:shadow-2xl overflow-hidden transition-all",
            isFullscreen ? "max-w-full" : "max-w-full sm:max-w-md md:max-w-2xl lg:max-w-4xl"
          )}>
            {/* URL bar */}
            <div className="p-2 border-b border-border bg-background/95 backdrop-blur supports-[backdrop-filter]:bg-background/60 space-y-2 sm:space-y-0 sm:flex sm:items-center sm:gap-2">
              <div className="flex items-center gap-2 min-w-0 sm:flex-1">
                <Badge variant="outline" className={cn(
                  "gap-1.5 shrink-0 text-[10px] sm:text-xs",
                  sandboxExpired && "border-destructive text-destructive"
                )}>
                  <div className={cn(
                    "w-1.5 h-1.5 rounded-full",
                    sandboxExpired ? "bg-destructive" : "bg-chart-2 animate-pulse"
                  )} />
                  {sandboxExpired ? 'Expired' : 'Active'}
                </Badge>

                <div className="flex-1 min-w-0">
                  <div className="px-2 py-1 bg-muted rounded text-[10px] sm:text-xs font-mono truncate">
                    {previewUrl}
                  </div>
                </div>
              </div>

              <div className="flex items-center flex-wrap gap-1 shrink-0">
                {sandboxExpired && (
                  <Button
                    variant="destructive"
                    size="sm"
                    onClick={handleRecreateSandbox}
                    disabled={isRecreating}
                    className="h-8 gap-1.5 px-2.5 text-xs"
                    title="Recreate sandbox"
                    data-testid="button-recreate-sandbox"
                  >
                    {isRecreating ? (
                      <Loader2 className="h-3.5 w-3.5 animate-spin" />
                    ) : (
                      <RefreshCw className="h-3.5 w-3.5" />
                    )}
                    <span>Recreate</span>
                  </Button>
                )}

                {project?.workflowCommand && (
                  <Button
                    variant="default"
                    size="sm"
                    onClick={handleRunCommand}
                    disabled={isRunningCommand}
                    className="h-8 w-8 p-0"
                    title={`Run: ${project.workflowCommand}`}
                    data-testid="button-run-workflow"
                  >
                    {isRunningCommand ? (
                      <Loader2 className="h-3.5 w-3.5 animate-spin" />
                    ) : (
                      <Play className="h-3.5 w-3.5" />
                    )}
                  </Button>
                )}

                <Button
                  variant="ghost"
                  size="sm"
                  onClick={() => setIsFullscreen(!isFullscreen)}
                  className="h-8 w-8 p-0 hidden sm:flex"
                  title={isFullscreen ? "Exit fullscreen" : "Fullscreen"}
                >
                  {isFullscreen ? <Minimize2 className="h-3.5 w-3.5" /> : <Maximize2 className="h-3.5 w-3.5" />}
                </Button>

                <Button
                  variant="ghost"
                  size="sm"
                  onClick={handleCopyUrl}
                  className="h-8 w-8 p-0"
                  title="Copy URL"
                  data-testid="button-copy-url"
                >
                  <Copy className="h-3.5 w-3.5" />
                </Button>

                {!sandboxExpired && (
                  <Button
                    variant="ghost"
                    size="sm"
                    onClick={handleRefresh}
                    disabled={isRefreshing}
                    className="h-8 w-8 p-0"
                    title="Refresh preview"
                    data-testid="button-refresh-preview"
                  >
                    <RefreshCw className={cn("h-3.5 w-3.5", isRefreshing && "animate-spin")} />
                  </Button>
                )}

                <Button
                  variant="ghost"
                  size="sm"
                  onClick={handleDownloadSource}
                  className="h-8 w-8 p-0 hidden sm:flex"
                  title="Download source"
                  data-testid="button-download-source"
                >
                  <Download className="h-3.5 w-3.5" />
                </Button>

                <Button
                  variant="ghost"
                  size="sm"
                  onClick={() => window.open(previewUrl, '_blank')}
                  className="h-8 w-8 p-0"
                  title="Open in new tab"
                  data-testid="button-open-external"
                >
                  <ExternalLink className="h-3.5 w-3.5" />
                </Button>
              </div>
            </div>

            {/* Iframe — mobile (Expo) projects render inside an Android phone frame */}
            {project?.projectType === "mobile" ? (
              <div className="flex-1 overflow-hidden bg-muted/40 p-3 sm:p-5">
                <PhoneFrame>
                  <iframe
                    key={`preview-${refreshKey}`}
                    src={previewUrl}
                    className="w-full h-full border-0 bg-white"
                    title="App Preview"
                    data-testid="iframe-preview"
                    onError={() => setIframeError(true)}
                  />
                </PhoneFrame>
              </div>
            ) : (
              <div className="flex-1 overflow-hidden">
                <iframe
                  key={`preview-${refreshKey}`}
                  src={previewUrl}
                  className="w-full h-full border-0"
                  title="App Preview"
                  data-testid="iframe-preview"
                  onError={() => setIframeError(true)}
                />
              </div>
            )}
          </div>
        ) : (
          <div className="flex items-center justify-center h-full">
            {sandboxExpired ? (
              <div className="text-center flex flex-col items-center gap-3">
                <RefreshCw className="h-8 w-8 text-destructive" />
                <p className="text-sm font-medium">Sandbox has expired</p>
                <p className="text-xs text-muted-foreground">Click &quot;Recreate Sandbox&quot; above to restore it</p>
              </div>
            ) : (
              <div className="text-center">
                <Loader2 className="h-8 w-8 animate-spin text-muted-foreground mx-auto mb-2" />
                <p className="text-muted-foreground text-sm">Loading preview…</p>
              </div>
            )}
          </div>
        )}
      </div>
    </div>
  );
}
