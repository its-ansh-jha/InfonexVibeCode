import { useEffect, useMemo, useState } from "react";
import { useLocation } from "wouter";
import { useMutation, useQuery } from "@tanstack/react-query";
import {
  AlertTriangle,
  ArrowLeft,
  CheckCircle2,
  ChevronDown,
  CloudUpload,
  ExternalLink,
  Folder,
  Globe2,
  Info,
  Link2,
  Loader2,
  Lock,
  Settings,
  ShieldAlert,
  ShieldCheck,
  Trash2,
  X,
  Zap,
} from "lucide-react";
import { Logo } from "@/components/Logo";
import { AppInsightsCard } from "@/components/AppInsightsCard";
import type { Deployment, Project } from "@shared/schema";
import {
  buildDeploymentDomain,
  DEFAULT_DEPLOYMENT_APPS_BASE_DOMAIN,
  normalizeDeploymentBaseDomain,
  sanitizeDeploymentSubdomain,
  suggestDeploymentSubdomain,
  validateDeploymentSubdomain,
} from "@shared/deploymentDomains";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
  AlertDialogTrigger,
} from "@/components/ui/alert-dialog";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Dialog,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { apiRequest, queryClient } from "@/lib/queryClient";
import { useAuth } from "@/hooks/useAuth";
import { useToast } from "@/hooks/use-toast";
import { cn } from "@/lib/utils";

const DEFAULT_STACK = "auto";

type DnsRecord = {
  type: "CNAME";
  name: string;
  value: string;
};

type CustomDomainResponse = {
  verified: boolean;
  records: DnsRecord[];
  deployment: Deployment;
};

type PublishAccess = "public" | "private" | "restricted";

type PublishAccessOption = {
  id: PublishAccess;
  label: string;
  description: string;
};

type PublishState = {
  accessControl: PublishAccess;
  accessOptions: PublishAccessOption[];
  subdomain: string;
  domain: string;
  domainAvailable: boolean;
  domainAvailabilityMessage: string;
  productionActive: boolean;
  production: Deployment | null;
};

type DomainAvailability = {
  available: boolean;
  subdomain?: string;
  domain?: string;
  message?: string;
};

const TERMINAL_STATUSES = new Set(["ACTIVE", "ERROR", "CANCELED", "DELETED", "DELETE_FAILED"]);
const DELETED_STATUSES = new Set(["DELETED"]);
const APPS_BASE_DOMAIN = normalizeDeploymentBaseDomain(
  import.meta.env.VITE_DEPLOYMENT_APPS_BASE_DOMAIN || DEFAULT_DEPLOYMENT_APPS_BASE_DOMAIN,
);
const DEFAULT_ACCESS_OPTIONS: PublishAccessOption[] = [
  { id: "public", label: "Public", description: "Anyone on the internet with the URL" },
  { id: "private", label: "Private", description: "Only you and invited collaborators" },
  { id: "restricted", label: "Restricted", description: "Requires authentication to view" },
];

function isDeploying(status?: string | null): boolean {
  if (!status) return false;
  return !TERMINAL_STATUSES.has(status.toUpperCase());
}

function statusLabel(status?: string | null): string {
  if (!status) return "Not deployed";
  return status
    .toLowerCase()
    .split("_")
    .map((part) => part.charAt(0).toUpperCase() + part.slice(1))
    .join(" ");
}

function normalizeUrl(url?: string | null): string | null {
  if (!url) return null;
  if (/^https?:\/\//i.test(url)) return url;
  return `https://${url}`;
}

function getDeploymentSubdomain(customDomain?: string | null): string | null {
  if (!customDomain) return null;
  const normalized = normalizeDeploymentBaseDomain(customDomain);
  const suffix = `.${APPS_BASE_DOMAIN}`;
  if (!normalized.endsWith(suffix)) return null;
  return normalized.slice(0, -suffix.length) || null;
}

function AccessIcon({ access, className }: { access: PublishAccess; className?: string }) {
  const cls = cn("h-4 w-4", className);
  if (access === "public") return <Globe2 className={cls} />;
  if (access === "private") return <Lock className={cls} />;
  return <ShieldAlert className={cls} />;
}

export function DeploymentWorkspace({ projectId, onClose }: { projectId: string; onClose?: () => void }) {
  const { user } = useAuth();
  const { toast } = useToast();
  const [customSubdomain, setCustomSubdomain] = useState("");
  const [userEditedSubdomain, setUserEditedSubdomain] = useState(false);
  const [userDomain, setUserDomain] = useState("");
  const [userEditedDomain, setUserEditedDomain] = useState(false);
  const [customDomainDraft, setCustomDomainDraft] = useState("");
  const [accessControl, setAccessControl] = useState<PublishAccess>("public");
  const [isAccessDropdownOpen, setIsAccessDropdownOpen] = useState(false);
  const [isCustomDomainModalOpen, setIsCustomDomainModalOpen] = useState(false);
  const [dnsRecords, setDnsRecords] = useState<DnsRecord[]>([]);

  const deploymentsKey = useMemo(
    () => ["/api/projects", projectId, "deployments"],
    [projectId],
  );
  const publishKey = useMemo(
    () => ["/api/projects", projectId, "publish"],
    [projectId],
  );

  const { data: deployments } = useQuery<Deployment[]>({
    queryKey: deploymentsKey,
    enabled: !!projectId && !!user,
    refetchInterval: (query) => {
      const rows = query.state.data as Deployment[] | undefined;
      return rows?.some((row) => isDeploying(row.status)) ? 5000 : false;
    },
  });

  const { data: project } = useQuery<Project>({
    queryKey: ["/api/projects", projectId],
    enabled: !!projectId && !!user,
  });

  const { data: publishState } = useQuery<PublishState>({
    queryKey: publishKey,
    enabled: !!projectId && !!user,
  });

  const latest = deployments?.[0];
  const anyDeploymentInProgress = deployments?.some((row) => isDeploying(row.status)) ?? false;
  const latestIsDeploying = isDeploying(latest?.status);
  const productionDeployment = deployments?.find(
    (row) => row.providerAppId && !DELETED_STATUSES.has(String(row.status).toUpperCase()),
  );
  const hasProductionApp = Boolean(productionDeployment?.providerAppId);
  const suggestedSubdomain = useMemo(
    () => suggestDeploymentSubdomain(project?.name || "app", projectId),
    [project?.name, projectId],
  );
  const currentSubdomain = getDeploymentSubdomain(productionDeployment?.customDomain || latest?.customDomain);
  const effectiveSubdomain = userEditedSubdomain
    ? customSubdomain
    : customSubdomain || currentSubdomain || suggestedSubdomain;
  const subdomainError = validateDeploymentSubdomain(effectiveSubdomain);
  const customDomainPreview = buildDeploymentDomain(effectiveSubdomain || suggestedSubdomain, APPS_BASE_DOMAIN);
  const { data: domainAvailability, isFetching: domainChecking } = useQuery<DomainAvailability>({
    queryKey: [
      `/api/projects/${projectId}/deploy/domain-availability?subdomain=${encodeURIComponent(
        effectiveSubdomain || suggestedSubdomain,
      )}`,
    ],
    enabled: !!projectId && !!user && Boolean(effectiveSubdomain || suggestedSubdomain),
  });
  const isProductionActive = String(productionDeployment?.status || "").toUpperCase() === "ACTIVE";
  const storedUserDomain = productionDeployment?.userCustomDomain || latest?.userCustomDomain || "";
  const userDomainStatus = productionDeployment?.userCustomDomainStatus || latest?.userCustomDomainStatus || null;
  const userDomainTarget = productionDeployment?.userCustomDomainTarget || latest?.userCustomDomainTarget || null;
  const userDomainVerified = userDomainStatus === "VERIFIED";
  const requiredDnsRecords = dnsRecords.length
    ? dnsRecords
    : !userDomainVerified && storedUserDomain && userDomainTarget
      ? [{ type: "CNAME" as const, name: storedUserDomain, value: userDomainTarget }]
      : [];
  const previewUrl = `https://${domainAvailability?.domain || customDomainPreview}`;
  const domainAvailable = !subdomainError && (domainAvailability?.available ?? publishState?.domainAvailable ?? true);
  const domainStatusText =
    subdomainError || domainAvailability?.message || publishState?.domainAvailabilityMessage || "Available";

  useEffect(() => {
    if (userEditedSubdomain) return;
    setCustomSubdomain(currentSubdomain || suggestedSubdomain);
  }, [currentSubdomain, suggestedSubdomain, userEditedSubdomain]);

  useEffect(() => {
    if (userEditedDomain) return;
    setUserDomain(storedUserDomain);
  }, [storedUserDomain, userEditedDomain]);

  useEffect(() => {
    if (isCustomDomainModalOpen) setCustomDomainDraft(userDomain);
  }, [isCustomDomainModalOpen, userDomain]);

  useEffect(() => {
    if (publishState?.accessControl) {
      setAccessControl(publishState.accessControl);
    }
  }, [publishState?.accessControl]);

  const accessOptions: PublishAccessOption[] = publishState?.accessOptions?.length
    ? publishState.accessOptions
    : DEFAULT_ACCESS_OPTIONS;
  const currentAccessOption = accessOptions.find((option) => option.id === accessControl) || accessOptions[0];

  const deployMutation = useMutation({
    mutationFn: async () => {
      if (!projectId) throw new Error("Project not found");
      const normalizedSubdomain = sanitizeDeploymentSubdomain(effectiveSubdomain);
      const validationError = validateDeploymentSubdomain(normalizedSubdomain);
      if (validationError) throw new Error(validationError);
      return await apiRequest("POST", `/api/projects/${projectId}/deploy`, {
        boilerplateType: DEFAULT_STACK,
        customSubdomain: normalizedSubdomain,
        accessControl,
      });
    },
    onSuccess: async (deployment: Deployment) => {
      queryClient.setQueryData<Deployment[]>(deploymentsKey, (current) => [
        deployment,
        ...(current ?? []),
      ]);
      await queryClient.invalidateQueries({ queryKey: deploymentsKey });
      await queryClient.invalidateQueries({ queryKey: publishKey });
      toast({
        title: "Publishing live",
        description: "DigitalOcean is building the production app.",
      });
    },
    onError: (err: any) => {
      toast({
        variant: "destructive",
        title: "Deployment failed",
        description: err?.message || "Could not start the deploy.",
      });
    },
  });

  const deleteMutation = useMutation({
    mutationFn: async () => {
      if (!productionDeployment?.id) throw new Error("No production app found");
      return await apiRequest("DELETE", `/api/deployments/${productionDeployment.id}`);
    },
    onSuccess: async () => {
      await queryClient.invalidateQueries({ queryKey: deploymentsKey });
      toast({
        title: "Production deleted",
        description: "The DigitalOcean app was removed for this project.",
      });
    },
    onError: (err: any) => {
      toast({
        variant: "destructive",
        title: "Delete failed",
        description: err?.message || "Could not delete the production app.",
      });
    },
  });

  const customDomainMutation = useMutation({
    mutationFn: async (domain: string): Promise<CustomDomainResponse> => {
      if (!productionDeployment?.id) throw new Error("No active production app found");
      return await apiRequest("POST", `/api/deployments/${productionDeployment.id}/custom-domain`, {
        domain,
      });
    },
    onSuccess: async (result) => {
      setDnsRecords(result.records || []);
      setUserDomain(result.deployment.userCustomDomain || customDomainDraft);
      setUserEditedDomain(true);
      queryClient.setQueryData<Deployment[]>(deploymentsKey, (current) =>
        (current ?? []).map((deployment) =>
          deployment.id === result.deployment.id ? result.deployment : deployment,
        ),
      );
      await queryClient.invalidateQueries({ queryKey: deploymentsKey });
      await queryClient.invalidateQueries({ queryKey: publishKey });
      toast({
        title: result.verified ? "Custom domain verified" : "DNS records ready",
        description: result.verified
          ? "The custom domain is connected to this production app."
          : "Add the CNAME record, then save again to verify.",
      });
      if (result.verified) setIsCustomDomainModalOpen(false);
    },
    onError: (err: any) => {
      toast({
        variant: "destructive",
        title: "Domain verification failed",
        description: err?.message || "Could not verify the custom domain.",
      });
    },
  });

  const accessMutation = useMutation({
    mutationFn: async (nextAccess: PublishAccess): Promise<PublishState> => {
      if (!projectId) throw new Error("Project not found");
      return await apiRequest("PATCH", `/api/projects/${projectId}/publish`, {
        accessControl: nextAccess,
      });
    },
    onSuccess: async (state) => {
      setAccessControl(state.accessControl);
      setIsAccessDropdownOpen(false);
      await queryClient.invalidateQueries({ queryKey: publishKey });
      toast({
        title: "Access updated",
        description: `Access permission updated to ${state.accessControl}.`,
      });
    },
    onError: (err: any) => {
      toast({
        variant: "destructive",
        title: "Access update failed",
        description: err?.message || "Could not save access settings.",
      });
    },
  });

  if (!user || !projectId) return null;

  const disableDeploy = deployMutation.isPending || anyDeploymentInProgress || Boolean(subdomainError);
  const publishing = deployMutation.isPending || latestIsDeploying;

  return (
    <div className="relative flex h-full min-h-0 w-full max-w-full flex-1 flex-col overflow-hidden bg-background text-foreground">
      {/* Header */}
      <header className="flex shrink-0 items-center justify-between border-b border-border bg-background px-3 py-2">
        <button
          type="button"
          onClick={onClose}
          disabled={!onClose}
          className="flex h-8 w-8 items-center justify-start text-foreground/80 transition-colors hover:text-foreground disabled:opacity-40"
          aria-label="Go back"
          data-testid="button-close-deploy-panel"
        >
          <ArrowLeft className="h-5 w-5" />
        </button>
        <div className="flex min-w-0 items-center gap-1.5">
          <Globe2 className="h-4 w-4 shrink-0 text-emerald-500" />
          <span className="text-[13px] font-medium tracking-wide">Publishing</span>
        </div>
        <div className="flex h-8 w-8 items-center justify-end text-muted-foreground">
          {publishing ? (
            <Loader2 className="h-4 w-4 animate-spin" />
          ) : latest?.status === "ACTIVE" ? (
            <CheckCircle2 className="h-4 w-4 text-emerald-500" />
          ) : (
            <Settings className="h-4 w-4" />
          )}
        </div>
      </header>

      {/* Scrollable body */}
      <div className="min-h-0 flex-1 overflow-y-auto overflow-x-hidden">
        <main className="mx-auto flex w-full max-w-md flex-col gap-4 px-3 pb-[calc(env(safe-area-inset-bottom)+11rem)] pt-4">
          {/* Title */}
          <div>
            <h1 className="text-xl font-bold tracking-tight">Publish your app</h1>
            <p className="mt-0.5 text-[11px] text-muted-foreground">
              Deploy your project live to the web in seconds
            </p>
          </div>

          {/* Domain configuration */}
          <div className="flex min-w-0 flex-col gap-1.5">
            <div className="flex items-center justify-between gap-2">
              <label className="text-[10px] font-semibold uppercase tracking-wider text-muted-foreground">
                Domain
              </label>
              {domainChecking ? (
                <span className="flex items-center gap-1 text-[10px] font-medium text-muted-foreground">
                  <Loader2 className="h-3 w-3 animate-spin" />
                  Checking...
                </span>
              ) : subdomainError ? (
                <span className="flex items-center gap-1 text-[10px] font-medium text-rose-500">
                  <X className="h-3 w-3" />
                  Fix required
                </span>
              ) : domainAvailable ? (
                <span className="flex items-center gap-1 text-[10px] font-medium text-emerald-500">
                  <CheckCircle2 className="h-3 w-3" />
                  Available
                </span>
              ) : (
                <span className="flex items-center gap-1 text-[10px] font-medium text-rose-500">
                  <X className="h-3 w-3" />
                  Taken
                </span>
              )}
            </div>
            <div className="flex min-w-0 overflow-hidden rounded-md border border-border bg-background transition-colors focus-within:border-primary">
              <input
                type="text"
                value={customSubdomain}
                onChange={(event) => {
                  setUserEditedSubdomain(true);
                  setCustomSubdomain(sanitizeDeploymentSubdomain(event.target.value));
                }}
                className="min-w-0 flex-1 bg-transparent px-2.5 py-2 font-mono text-[13px] text-foreground focus:outline-none"
                placeholder="your-subdomain"
                aria-invalid={Boolean(subdomainError)}
                data-testid="input-deploy-subdomain"
              />
              <div className="flex shrink-0 select-none items-center border-l border-border bg-muted/50 px-2 py-2 font-mono text-[11px] text-muted-foreground">
                .{APPS_BASE_DOMAIN}
              </div>
            </div>
            {subdomainError && <p className="text-[10px] text-rose-500">{subdomainError}</p>}
            {!subdomainError && !domainAvailable && domainStatusText && (
              <p className="text-[10px] text-rose-500">{domainStatusText}</p>
            )}
          </div>

          {/* Custom domain card */}
          <div className="flex min-w-0 items-center justify-between gap-2 rounded-md border border-border bg-card/40 p-2.5">
            <div className="flex min-w-0 items-center gap-2">
              <Link2 className="h-3.5 w-3.5 shrink-0 text-primary" />
              <div className="min-w-0">
                <p className="truncate text-[12px] font-medium">Custom Domain</p>
                <p className="truncate text-[10px] text-muted-foreground">
                  {isProductionActive
                    ? "Configure your own branded domain"
                    : "Available after production is active"}
                </p>
              </div>
            </div>
            <button
              type="button"
              onClick={() => setIsCustomDomainModalOpen(true)}
              disabled={!isProductionActive}
              className="shrink-0 text-[11px] font-semibold text-primary hover:underline disabled:cursor-not-allowed disabled:no-underline disabled:opacity-50"
              data-testid="button-open-custom-domain"
            >
              Configure
            </button>
          </div>

          {/* Verified custom domain badge */}
          {userDomainVerified && storedUserDomain && (
            <div className="flex min-w-0 items-center gap-2 rounded-md border border-emerald-500/25 bg-emerald-500/10 p-2 text-[11px] text-emerald-700 dark:text-emerald-300">
              <ShieldCheck className="h-3.5 w-3.5 shrink-0" />
              <span className="min-w-0 truncate">
                {storedUserDomain} verified —{" "}
                <a
                  href={normalizeUrl(storedUserDomain) || "#"}
                  target="_blank"
                  rel="noreferrer"
                  className="font-medium underline"
                >
                  {normalizeUrl(storedUserDomain)}
                </a>
              </span>
            </div>
          )}

          {/* Pending DNS records */}
          {!userDomainVerified && requiredDnsRecords.length > 0 && (
            <div className="space-y-1.5 rounded-md border border-amber-500/25 bg-amber-500/10 p-2 text-[11px]">
              <p className="font-semibold uppercase tracking-wider text-amber-700 dark:text-amber-300">
                DNS record to add
              </p>
              {requiredDnsRecords.map((record) => (
                <div key={`${record.type}-${record.name}`} className="grid gap-0.5 rounded bg-background/50 p-1.5">
                  <div>
                    <span className="text-muted-foreground">Type: </span>
                    <span className="font-mono">{record.type}</span>
                  </div>
                  <div>
                    <span className="text-muted-foreground">Name: </span>
                    <span className="break-all font-mono">{record.name}</span>
                  </div>
                  <div>
                    <span className="text-muted-foreground">Value: </span>
                    <span className="break-all font-mono">{record.value}</span>
                  </div>
                </div>
              ))}
            </div>
          )}

          {/* Project preview */}
          <div className="flex min-w-0 flex-col gap-1.5">
            <label className="text-[10px] font-semibold uppercase tracking-wider text-muted-foreground">
              What you're publishing
            </label>
            <div className="flex min-w-0 flex-col gap-2 rounded-md border border-border bg-card p-3">
              <div className="flex min-w-0 items-center gap-1.5">
                <Folder className="h-3.5 w-3.5 shrink-0 text-primary" />
                <span className="min-w-0 truncate text-[13px] font-semibold">
                  {project?.name || "Untitled project"}
                </span>
              </div>
              <div className="flex min-w-0 gap-2 rounded border border-border/40 bg-muted/25 p-2">
                <div className="flex h-11 w-16 shrink-0 items-center justify-center overflow-hidden rounded border border-border/60 bg-background">
                  <Logo className="h-7 w-7" />
                </div>
                <div className="flex min-w-0 flex-1 flex-col justify-center">
                  <span className="text-[9px] font-bold uppercase tracking-wider text-muted-foreground">
                    URL
                  </span>
                  <a
                    href={previewUrl}
                    target="_blank"
                    rel="noreferrer"
                    className="mt-0.5 flex min-w-0 items-center gap-1 text-[11px] text-primary hover:underline"
                  >
                    <span className="min-w-0 truncate">{previewUrl}</span>
                    <ExternalLink className="h-3 w-3 shrink-0" />
                  </a>
                </div>
              </div>
            </div>
          </div>

          {/* Access control */}
          <div className="relative flex min-w-0 flex-col gap-1.5">
            <label className="text-[10px] font-semibold uppercase tracking-wider text-muted-foreground">
              Who can access your app
            </label>
            <button
              type="button"
              onClick={() => setIsAccessDropdownOpen((prev) => !prev)}
              className="flex min-w-0 cursor-pointer items-center justify-between gap-2 rounded-md border border-border bg-card p-3 transition-colors hover:border-primary/50"
              data-testid="button-access-control"
            >
              <div className="flex min-w-0 items-center gap-2">
                <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-primary/10 text-primary">
                  <AccessIcon access={currentAccessOption.id} className="h-3.5 w-3.5" />
                </div>
                <div className="min-w-0 text-left">
                  <h3 className="truncate text-[13px] font-semibold">{currentAccessOption.label}</h3>
                  <p className="truncate text-[10px] text-muted-foreground">
                    {currentAccessOption.description}
                  </p>
                </div>
              </div>
              <ChevronDown
                className={cn(
                  "h-3.5 w-3.5 shrink-0 text-muted-foreground transition-transform duration-200",
                  isAccessDropdownOpen && "rotate-180",
                )}
              />
            </button>
            {isAccessDropdownOpen && (
              <div className="absolute left-0 right-0 top-full z-30 mt-1 overflow-hidden rounded-md border border-border bg-card shadow-xl">
                {accessOptions.map((option, index) => (
                  <button
                    key={option.id}
                    type="button"
                    onClick={() => accessMutation.mutate(option.id)}
                    disabled={accessMutation.isPending}
                    className={cn(
                      "flex w-full items-center gap-2 p-2.5 text-left transition-colors hover:bg-secondary/50 disabled:opacity-60",
                      index < accessOptions.length - 1 && "border-b border-border/50",
                    )}
                    data-testid={`button-access-${option.id}`}
                  >
                    <div
                      className={cn(
                        "flex h-7 w-7 shrink-0 items-center justify-center rounded-full",
                        accessControl === option.id
                          ? "bg-primary text-primary-foreground"
                          : "bg-muted text-muted-foreground",
                      )}
                    >
                      <AccessIcon access={option.id} className="h-3 w-3" />
                    </div>
                    <div className="min-w-0 flex-1">
                      <h4 className="truncate text-[11px] font-semibold">{option.label}</h4>
                      <p className="truncate text-[10px] text-muted-foreground">{option.description}</p>
                    </div>
                    {accessControl === option.id && (
                      <CheckCircle2 className="h-3 w-3 shrink-0 text-primary" />
                    )}
                  </button>
                ))}
              </div>
            )}
            {accessControl !== "public" && (
              <div className="flex min-w-0 items-start gap-1.5 rounded border border-border bg-muted/25 p-1.5 text-[10px] text-muted-foreground">
                <Info className="mt-0.5 h-3 w-3 shrink-0 text-primary" />
                <span className="min-w-0">
                  Stored with the deployment. Edge-proxy enforcement coming soon.
                </span>
              </div>
            )}
          </div>

          {latest?.errorMessage && (
            <Alert variant="destructive" className="p-2 text-[11px]">
              <AlertTriangle className="h-3.5 w-3.5" />
              <AlertTitle className="text-[12px]">Provider error</AlertTitle>
              <AlertDescription className="break-words text-[10px]">{latest.errorMessage}</AlertDescription>
            </Alert>
          )}

          <AppInsightsCard projectId={projectId} enabled={hasProductionApp} />

          {/* Current status + delete */}
          <div className="space-y-1.5 pt-1">
            <div className="flex items-center justify-between text-[10px] text-muted-foreground">
              <span className="uppercase tracking-wider">Status</span>
              <span
                className={cn(
                  "font-medium",
                  latest?.status === "ACTIVE"
                    ? "text-emerald-600 dark:text-emerald-300"
                    : latestIsDeploying
                      ? "text-amber-600 dark:text-amber-300"
                      : "text-muted-foreground",
                )}
              >
                {statusLabel(latest?.status)}
              </span>
            </div>
            <AlertDialog>
              <AlertDialogTrigger asChild>
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  disabled={!hasProductionApp || deleteMutation.isPending || anyDeploymentInProgress}
                  className="h-8 w-full border-destructive/40 text-[11px] text-destructive hover:bg-destructive/10 hover:text-destructive"
                  data-testid="button-delete-production"
                >
                  {deleteMutation.isPending ? (
                    <Loader2 className="h-3.5 w-3.5 animate-spin" />
                  ) : (
                    <Trash2 className="h-3.5 w-3.5" />
                  )}
                  Delete production
                </Button>
              </AlertDialogTrigger>
              <AlertDialogContent>
                <AlertDialogHeader>
                  <AlertDialogTitle>Delete production app?</AlertDialogTitle>
                  <AlertDialogDescription>
                    This removes the live DigitalOcean App Platform app for this project. The source files
                    stay in InfonexAgent.
                  </AlertDialogDescription>
                </AlertDialogHeader>
                <AlertDialogFooter>
                  <AlertDialogCancel>Cancel</AlertDialogCancel>
                  <AlertDialogAction
                    className="bg-destructive text-destructive-foreground hover:bg-destructive/90"
                    onClick={() => deleteMutation.mutate()}
                    data-testid="button-confirm-delete-production"
                  >
                    Delete production
                  </AlertDialogAction>
                </AlertDialogFooter>
              </AlertDialogContent>
            </AlertDialog>
          </div>
        </main>
      </div>

      {/* Sticky publish footer — sits above the mobile nav pill */}
      <div
        className="pointer-events-none absolute left-0 right-0 z-40 bg-gradient-to-t from-background via-background/95 to-transparent pt-6"
        style={{ bottom: "calc(env(safe-area-inset-bottom) + 4.25rem)" }}
      >
        <div className="pointer-events-auto mx-auto max-w-md px-3 pb-1">
          <button
            type="button"
            onClick={() => deployMutation.mutate()}
            disabled={disableDeploy}
            className="flex w-full items-center justify-center gap-2 rounded-lg bg-gradient-to-r from-fuchsia-500 to-primary px-5 py-2.5 text-[13px] font-semibold tracking-wide text-primary-foreground shadow-lg shadow-primary/20 transition-all hover:from-fuchsia-600 hover:to-primary/90 active:scale-[0.98] disabled:pointer-events-none disabled:opacity-70"
            data-testid="button-start-digitalocean-deploy"
          >
            {publishing ? (
              <>
                <Loader2 className="h-4 w-4 animate-spin" />
                <span>Publishing Live...</span>
              </>
            ) : (
              <>
                <Zap className="h-4 w-4 animate-pulse" />
                <span>Publish Live to Web</span>
              </>
            )}
          </button>
        </div>
      </div>

      {/* Custom domain modal */}
      <Dialog open={isCustomDomainModalOpen} onOpenChange={setIsCustomDomainModalOpen}>
        <DialogContent className="max-w-sm">
          <DialogHeader>
            <DialogTitle>Configure Custom Domain</DialogTitle>
            <DialogDescription>
              Point your own domain (e.g. <code className="font-mono text-primary">example.com</code>) to
              this deployment by adding a CNAME record in your DNS settings.
            </DialogDescription>
          </DialogHeader>
          <div className="flex flex-col gap-1.5">
            <Label
              htmlFor="custom-domain-input"
              className="text-[10px] font-bold uppercase text-muted-foreground"
            >
              Your Domain
            </Label>
            <Input
              id="custom-domain-input"
              value={customDomainDraft}
              onChange={(event) => setCustomDomainDraft(event.target.value.trim().toLowerCase())}
              placeholder="app.yourdomain.com"
              className="font-mono"
              data-testid="input-user-custom-domain"
            />
          </div>
          {!isProductionActive && (
            <div className="rounded-md border border-amber-500/25 bg-amber-500/10 p-2 text-[11px] text-amber-700 dark:text-amber-300">
              Deploy successfully first, then link a custom domain.
            </div>
          )}
          <div className="flex justify-end gap-2">
            <Button variant="secondary" onClick={() => setIsCustomDomainModalOpen(false)}>
              Cancel
            </Button>
            <Button
              onClick={() => customDomainMutation.mutate(customDomainDraft)}
              disabled={
                !customDomainDraft || customDomainMutation.isPending || !isProductionActive
              }
              data-testid="button-verify-custom-domain"
            >
              {customDomainMutation.isPending ? (
                <Loader2 className="h-4 w-4 animate-spin" />
              ) : userDomainVerified ? (
                <ShieldCheck className="h-4 w-4" />
              ) : null}
              Save Domain
            </Button>
          </div>
        </DialogContent>
      </Dialog>
    </div>
  );
}

export function DeployButton() {
  const [location] = useLocation();
  const { user } = useAuth();
  const [open, setOpen] = useState(false);
  const pathParts = location.split("/");
  const projectId = pathParts[1] === "project" ? pathParts[2] : null;
  const deploymentsKey = useMemo(
    () => ["/api/projects", projectId, "deployments"],
    [projectId],
  );

  const { data: deployments } = useQuery<Deployment[]>({
    queryKey: deploymentsKey,
    enabled: !!projectId && !!user,
    refetchInterval: (query) => {
      const rows = query.state.data as Deployment[] | undefined;
      return rows?.some((row) => isDeploying(row.status)) ? 5000 : false;
    },
  });

  if (!user || !projectId) return null;

  const anyDeploymentInProgress = deployments?.some((row) => isDeploying(row.status)) ?? false;

  return (
    <>
      <Button
        type="button"
        size="sm"
        onClick={() => setOpen(true)}
        className="h-8 px-2.5 md:px-3"
        data-testid="button-deploy-project"
      >
        {anyDeploymentInProgress ? (
          <Loader2 className="h-3.5 w-3.5 animate-spin" />
        ) : (
          <CloudUpload className="h-3.5 w-3.5" />
        )}
        <span className="hidden sm:inline">Deploy</span>
      </Button>

      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent className="fixed inset-0 left-0 top-0 flex h-[100dvh] w-screen max-w-none translate-x-0 translate-y-0 flex-col gap-0 rounded-none border-0 p-0 shadow-none sm:rounded-none [&>button]:hidden">
          <DialogHeader className="sr-only">
            <DialogTitle>Publish your app</DialogTitle>
            <DialogDescription>Deploy your project live to the web.</DialogDescription>
          </DialogHeader>
          <DialogClose className="sr-only">Close</DialogClose>
          <DeploymentWorkspace projectId={projectId} onClose={() => setOpen(false)} />
        </DialogContent>
      </Dialog>
    </>
  );
}
