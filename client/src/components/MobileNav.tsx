import { useState } from "react";
import type { ComponentType, ReactNode } from "react";
import { FolderOpen, Plus, Search, User, X } from "lucide-react";
import { useLocation } from "wouter";
import { useAuth } from "@/hooks/useAuth";
import { useAgentBusy } from "@/hooks/useAgentBusy";
import { cn } from "@/lib/utils";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { RunButton } from "@/components/RunButton";
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
} from "@/components/ui/sheet";
import {
  primaryMobileProjectTools,
  projectToolPath,
  projectTools,
  toolsDrawerIcon,
  type ProjectTool,
  type ProjectToolId,
} from "@/lib/projectTools";

const topNavItems = [
  { title: "Projects", url: "/projects", icon: FolderOpen },
  { title: "Create", url: "/create", icon: Plus },
  { title: "Profile", url: "/profile", icon: User },
];

/* Replit-style flat full-width bottom bar: standalone run button on the left,
   a softly raised icon cluster in the center, panel toggle on the right. */
function NavBar({ children }: { children: ReactNode }) {
  return (
    <nav
      className="md:hidden fixed bottom-0 left-0 right-0 z-50 border-t border-white/[0.04] bg-[hsl(255_16%_5.5%)]/95 backdrop-blur-2xl pb-[env(safe-area-inset-bottom)]"
      data-testid="mobile-nav-bar"
    >
      <div className="flex h-[60px] items-center px-3">{children}</div>
    </nav>
  );
}

function NavIcon({
  title,
  icon: Icon,
  active = false,
  pulsing = false,
  onClick,
  testId,
}: {
  title: string;
  icon: ComponentType<{ className?: string }>;
  active?: boolean;
  pulsing?: boolean;
  onClick: () => void;
  testId: string;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      aria-current={active ? "page" : undefined}
      aria-label={title}
      title={title}
      data-testid={testId}
      className={cn(
        "relative flex h-11 w-12 shrink-0 items-center justify-center rounded-xl transition-colors duration-150 active:scale-[0.96]",
        active
          ? "bg-primary/15 text-primary"
          : "text-muted-foreground/70 hover:text-foreground/90",
      )}
    >
      <Icon className="h-[22px] w-[22px]" />
      {pulsing && !active && (
        <span className="absolute right-2 top-1.5 h-1.5 w-1.5 rounded-full bg-primary animate-pulse" />
      )}
    </button>
  );
}

function NavCluster({ children }: { children: ReactNode }) {
  return (
    <div className="flex items-center gap-0.5 rounded-2xl bg-white/[0.045] p-1">
      {children}
    </div>
  );
}

export function MobileNav() {
  const [location, setLocation] = useLocation();
  const { user } = useAuth();
  const pathParts = location.split("/");
  const currentProjectId = pathParts[1] === "project" ? pathParts[2] : null;

  if (!user) return null;

  if (currentProjectId) {
    return (
      <ProjectMobileNav
        currentProjectId={currentProjectId}
        location={location}
        setLocation={setLocation}
      />
    );
  }

  return (
    <NavBar>
      <div className="flex min-w-0 flex-1 items-center justify-center">
        <NavCluster>
          {topNavItems.map((item) => (
            <NavIcon
              key={item.title}
              title={item.title}
              icon={item.icon}
              active={
                location === item.url ||
                (item.url === "/create" && location === "/")
              }
              onClick={() => setLocation(item.url)}
              testId={`mobile-nav-${item.title.toLowerCase()}`}
            />
          ))}
        </NavCluster>
      </div>
    </NavBar>
  );
}

function ProjectMobileNav({
  currentProjectId,
  location,
  setLocation,
}: {
  currentProjectId: string;
  location: string;
  setLocation: (path: string) => void;
}) {
  const isAgentBusy = useAgentBusy(currentProjectId);
  const [toolsOpen, setToolsOpen] = useState(false);

  const deployTool = projectTools.find((tool) => tool.id === "deployments");
  const deployPath = deployTool
    ? projectToolPath(currentProjectId, deployTool)
    : null;
  const barPaths = [
    ...primaryMobileProjectTools.map((tool) =>
      projectToolPath(currentProjectId, tool),
    ),
    ...(deployPath ? [deployPath] : []),
  ];
  const onBarPage = barPaths.includes(location);

  const ToolsIcon = toolsDrawerIcon;

  const openTool = (tool: ProjectTool) => {
    setLocation(projectToolPath(currentProjectId, tool));
    setToolsOpen(false);
  };

  return (
    <>
      <NavBar>
        <RunButton inline />
        <div className="flex min-w-0 flex-1 items-center justify-center">
          <NavCluster>
            {primaryMobileProjectTools.map((tool) => (
              <NavIcon
                key={tool.id}
                title={tool.mobileTitle || tool.title}
                icon={tool.icon}
                active={location === projectToolPath(currentProjectId, tool)}
                pulsing={tool.id === "agent" && isAgentBusy}
                onClick={() =>
                  setLocation(projectToolPath(currentProjectId, tool))
                }
                testId={`mobile-nav-${(tool.mobileTitle || tool.title).toLowerCase()}`}
              />
            ))}
            {deployTool && deployPath && (
              <>
                <span
                  aria-hidden
                  className="mx-0.5 h-6 w-px shrink-0 rounded-full bg-white/[0.08]"
                />
                <NavIcon
                  title={deployTool.mobileTitle || deployTool.title}
                  icon={deployTool.icon}
                  active={location === deployPath}
                  onClick={() => setLocation(deployPath)}
                  testId="mobile-nav-deploy"
                />
              </>
            )}
          </NavCluster>
        </div>
        <NavIcon
          title="Tools"
          icon={ToolsIcon}
          active={toolsOpen || !onBarPage}
          onClick={() => setToolsOpen(true)}
          testId="mobile-nav-tools"
        />
      </NavBar>
      <ProjectToolsSheet
        currentProjectId={currentProjectId}
        location={location}
        open={toolsOpen}
        onOpenChange={setToolsOpen}
        onOpenTool={openTool}
      />
    </>
  );
}

function ProjectToolsSheet({
  currentProjectId,
  location,
  open,
  onOpenChange,
  onOpenTool,
}: {
  currentProjectId: string;
  location: string;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onOpenTool: (tool: ProjectTool) => void;
}) {
  const [searchQuery, setSearchQuery] = useState("");
  const quickToolIds = new Set<ProjectToolId>(["deployments", "secrets", "database", "domains"]);
  const query = searchQuery.trim().toLowerCase();
  const filteredTools = projectTools.filter((tool) => {
    if (!query) return true;
    return `${tool.title} ${tool.description}`.toLowerCase().includes(query);
  });
  const quickTools = projectTools.filter((tool) => quickToolIds.has(tool.id));

  return (
    <Sheet open={open} onOpenChange={onOpenChange}>
      <SheetContent
        side="bottom"
        className="md:hidden flex h-[84dvh] max-h-[640px] flex-col gap-0 rounded-t-2xl border-border bg-background p-0 [&>button]:hidden"
      >
        <div className="flex shrink-0 items-start justify-between gap-3 border-b border-border px-4 py-3">
          <SheetHeader className="space-y-1 text-left">
            <SheetTitle className="text-base">Project tools</SheetTitle>
            <SheetDescription>
              Open Git, deployments, database, secrets, logs, domains, or settings.
            </SheetDescription>
          </SheetHeader>
          <Button
            type="button"
            variant="outline"
            size="icon"
            className="h-9 w-9 shrink-0"
            onClick={() => onOpenChange(false)}
            aria-label="Close tools"
          >
            <X className="h-4 w-4" />
          </Button>
        </div>

        <div className="shrink-0 space-y-3 px-4 py-3">
          <div className="relative">
            <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
            <Input
              value={searchQuery}
              onChange={(event) => setSearchQuery(event.target.value)}
              placeholder="Search tools"
              className="pl-9"
              data-testid="input-mobile-tool-search"
            />
          </div>

          <div className="grid grid-cols-4 gap-2">
            {quickTools.map((tool) => {
              const Icon = tool.icon;
              const active = location === projectToolPath(currentProjectId, tool);
              return (
                <button
                  key={tool.id}
                  type="button"
                  onClick={() => onOpenTool(tool)}
                  className={cn(
                    "flex min-h-[64px] flex-col items-center justify-center gap-1.5 rounded-md border border-border px-2 py-2 text-center text-[10.5px] font-medium",
                    active ? "bg-primary text-primary-foreground" : "bg-muted/30 text-foreground",
                  )}
                >
                  <Icon className="h-5 w-5" />
                  <span className="max-w-full truncate">{tool.mobileTitle || tool.title}</span>
                </button>
              );
            })}
          </div>
        </div>

        <div className="min-h-0 flex-1 overflow-y-auto px-4 pb-[calc(env(safe-area-inset-bottom)+0.75rem)]">
          <div className="space-y-2">
            {filteredTools.map((tool) => {
              const Icon = tool.icon;
              const active = location === projectToolPath(currentProjectId, tool);
              return (
                <button
                  key={tool.id}
                  type="button"
                  onClick={() => onOpenTool(tool)}
                  className={cn(
                    "flex w-full items-start gap-3 rounded-md border border-border px-3 py-2.5 text-left transition-colors",
                    active ? "bg-primary/10 text-primary" : "bg-background hover:bg-muted/50",
                  )}
                  data-testid={`mobile-tool-${tool.id}`}
                >
                  <Icon className="mt-0.5 h-4 w-4 shrink-0" />
                  <span className="min-w-0 flex-1">
                    <span className="block text-sm font-medium">{tool.title}</span>
                    <span className="mt-0.5 block text-xs text-muted-foreground">{tool.description}</span>
                  </span>
                </button>
              );
            })}
            {!filteredTools.length && (
              <div className="rounded-md border border-dashed border-border px-3 py-8 text-center text-sm text-muted-foreground">
                No matching tools.
              </div>
            )}
          </div>
        </div>
      </SheetContent>
    </Sheet>
  );
}
