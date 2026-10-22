import { useState } from "react";
import { useLocation } from "wouter";
import { useQuery } from "@tanstack/react-query";
import { Play, Lock, Loader2 } from "lucide-react";
import { apiRequest } from "@/lib/queryClient";
import { useToast } from "@/hooks/use-toast";
import { useAuth } from "@/hooks/useAuth";
import { cn } from "@/lib/utils";

type ProjectWithWorkflow = {
  id: string;
  workflowCommand?: string | null;
};

export function RunButton({ inline = false }: { inline?: boolean } = {}) {
  const [location] = useLocation();
  const { user } = useAuth();
  const { toast } = useToast();
  const [running, setRunning] = useState(false);

  const pathParts = location.split("/");
  const projectId = pathParts[1] === "project" ? pathParts[2] : null;

  const { data: project } = useQuery<ProjectWithWorkflow>({
    queryKey: ["/api/projects", projectId],
    enabled: !!projectId && !!user,
  });

  if (!user || !projectId) return null;

  const isConfigured = !!project?.workflowCommand;
  const disabled = !isConfigured || running;

  const handleRun = async () => {
    if (!isConfigured) {
      toast({
        title: "Run command not configured",
        description:
          "Ask the agent to configure a workflow (e.g. \"npm run dev\") before running the app.",
      });
      return;
    }
    try {
      setRunning(true);
      await apiRequest("POST", `/api/sandbox/${projectId}/run-workflow`);
      toast({
        title: "Restarting app",
        description: project?.workflowCommand
          ? `Running: ${project.workflowCommand}`
          : "Workflow started.",
      });
    } catch (err: any) {
      toast({
        variant: "destructive",
        title: "Failed to run",
        description: err?.message || "Could not start the workflow.",
      });
    } finally {
      setTimeout(() => setRunning(false), 900);
    }
  };

  const button = (
    <button
      type="button"
      onClick={handleRun}
      disabled={disabled}
      aria-label={isConfigured ? "Run application" : "Run command not configured"}
      title={
        isConfigured
          ? `Run: ${project?.workflowCommand}`
          : "Run command not configured yet"
      }
      data-testid="button-run-app"
      className={cn(
        "pointer-events-auto relative flex items-center justify-center rounded-xl transition-all duration-200 active:scale-95",
        inline
          ? "h-11 w-11"
          : "h-11 w-11 border bg-[hsl(220_10%_7%)]/95 backdrop-blur-xl shadow-[0_10px_24px_-6px_rgba(0,0,0,0.7),0_2px_6px_-1px_rgba(0,0,0,0.5),inset_0_1px_0_0_rgba(255,255,255,0.04)]",
        isConfigured
          ? cn("text-emerald-400 hover:text-emerald-300", !inline && "border-white/[0.06]")
          : cn("text-muted-foreground/70", !inline && "border-white/[0.05]"),
        disabled && !running && "cursor-not-allowed",
      )}
    >
      {running ? (
        <Loader2 className="h-5 w-5 animate-spin" />
      ) : isConfigured ? (
        <Play className="h-5 w-5 fill-current translate-x-[1px]" />
      ) : (
        <Play className="h-5 w-5 translate-x-[1px] opacity-60" />
      )}
      {!isConfigured && !running && (
        <span className="absolute -bottom-0.5 -right-0.5 flex h-4 w-4 items-center justify-center rounded-full bg-[hsl(220_10%_5%)] ring-1 ring-white/10">
          <Lock className="h-2.5 w-2.5 text-muted-foreground" />
        </span>
      )}
    </button>
  );

  if (inline) return button;

  return (
    <div
      className="md:hidden fixed left-3 z-50 pointer-events-none"
      style={{ bottom: "calc(env(safe-area-inset-bottom) + 14px)" }}
    >
      {button}
    </div>
  );
}
