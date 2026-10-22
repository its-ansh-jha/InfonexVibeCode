import { useQuery } from "@tanstack/react-query";
import { useLocation } from "wouter";
import { Activity, AlertTriangle, ExternalLink, Eye, Loader2, Sparkles, Users } from "lucide-react";
import { Button } from "@/components/ui/button";

type AppError = {
  id: string;
  title: string;
  culprit?: string;
  level?: string;
  count: number;
  userCount: number;
  lastSeen?: string;
  permalink?: string;
  message: string;
};

type AppInsights = {
  hostname: string | null;
  errorMonitoringConfigured: boolean;
  analyticsConfigured: boolean;
  errors: AppError[];
  stats: { hostname: string; pageviews: number; visitors: number; periodDays: number } | null;
};

function formatCount(value: number): string {
  if (value >= 1_000_000) return `${(value / 1_000_000).toFixed(1)}m`;
  if (value >= 1_000) return `${(value / 1_000).toFixed(1)}k`;
  return String(value);
}

export function AppInsightsCard({ projectId, enabled }: { projectId: string; enabled: boolean }) {
  const [, setLocation] = useLocation();

  const { data, isLoading } = useQuery<AppInsights>({
    queryKey: [`/api/projects/${projectId}/app-insights`],
    enabled: enabled && !!projectId,
    refetchInterval: 5 * 60 * 1000,
  });

  if (!enabled) return null;
  if (isLoading) {
    return (
      <div className="flex items-center gap-2 rounded-lg border border-border bg-card p-3 text-[11px] text-muted-foreground">
        <Loader2 className="h-3.5 w-3.5 animate-spin" />
        Loading app insights…
      </div>
    );
  }
  if (!data) return null;

  const { errors, stats, errorMonitoringConfigured, analyticsConfigured } = data;
  if (!errorMonitoringConfigured && !analyticsConfigured) return null;

  const fixWithAi = (error: AppError) => {
    const prompt = [
      `My deployed app is throwing this runtime error in production — please find the root cause and fix it.`,
      ``,
      `Error: ${error.message}`,
      error.culprit ? `Location: ${error.culprit}` : "",
      `Occurrences: ${error.count}${error.userCount ? ` across ${error.userCount} user(s)` : ""}`,
    ]
      .filter(Boolean)
      .join("\n");
    sessionStorage.setItem(`prefill-prompt-${projectId}`, prompt);
    setLocation(`/project/${projectId}/chat`);
  };

  return (
    <div className="space-y-2 rounded-lg border border-border bg-card p-3">
      <div className="flex items-center gap-1.5 text-[10px] uppercase tracking-wider text-muted-foreground">
        <Activity className="h-3.5 w-3.5" />
        App insights
      </div>

      {analyticsConfigured && stats ? (
        <div className="grid grid-cols-2 gap-2">
          <div className="rounded-md border border-border bg-muted/40 p-2">
            <div className="flex items-center gap-1 text-[10px] text-muted-foreground">
              <Users className="h-3 w-3" />
              Visitors
            </div>
            <div className="text-[15px] font-semibold">{formatCount(stats.visitors)}</div>
            <div className="text-[9px] text-muted-foreground">last {stats.periodDays}d</div>
          </div>
          <div className="rounded-md border border-border bg-muted/40 p-2">
            <div className="flex items-center gap-1 text-[10px] text-muted-foreground">
              <Eye className="h-3 w-3" />
              Pageviews
            </div>
            <div className="text-[15px] font-semibold">{formatCount(stats.pageviews)}</div>
            <div className="text-[9px] text-muted-foreground">last {stats.periodDays}d</div>
          </div>
        </div>
      ) : null}

      {errorMonitoringConfigured ? (
        errors.length === 0 ? (
          <p className="text-[11px] text-muted-foreground">No runtime errors reported in the last 14 days.</p>
        ) : (
          <div className="space-y-1.5">
            <div className="text-[10px] uppercase tracking-wider text-muted-foreground">
              Runtime errors ({errors.length})
            </div>
            {errors.slice(0, 5).map((error) => (
              <div
                key={error.id}
                className="space-y-1.5 rounded-md border border-destructive/25 bg-destructive/5 p-2"
                data-testid={`app-error-${error.id}`}
              >
                <div className="flex items-start gap-1.5">
                  <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0 text-destructive" />
                  <div className="min-w-0 flex-1">
                    <p className="break-words text-[11px] font-medium">{error.title}</p>
                    {error.culprit ? (
                      <p className="truncate font-mono text-[9px] text-muted-foreground">{error.culprit}</p>
                    ) : null}
                    <p className="text-[9px] text-muted-foreground">
                      {error.count} event{error.count === 1 ? "" : "s"}
                      {error.userCount ? ` • ${error.userCount} user${error.userCount === 1 ? "" : "s"}` : ""}
                    </p>
                  </div>
                </div>
                <div className="flex items-center gap-1.5">
                  <Button
                    type="button"
                    size="sm"
                    className="h-7 flex-1 text-[11px]"
                    onClick={() => fixWithAi(error)}
                    data-testid={`button-fix-error-${error.id}`}
                  >
                    <Sparkles className="h-3 w-3" />
                    Fix with AI
                  </Button>
                  {error.permalink ? (
                    <a
                      href={error.permalink}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="rounded-md border border-border p-1.5 text-muted-foreground transition-colors hover:text-foreground"
                      aria-label="Open in Sentry"
                    >
                      <ExternalLink className="h-3 w-3" />
                    </a>
                  ) : null}
                </div>
              </div>
            ))}
          </div>
        )
      ) : null}
    </div>
  );
}
