import { FolderOpen, LogOut, CreditCard, Plus, Sparkles, User } from "lucide-react";
import { Logo } from "@/components/Logo";
import {
  Sidebar,
  SidebarContent,
  SidebarGroup,
  SidebarGroupContent,
  SidebarGroupLabel,
  SidebarMenu,
  SidebarMenuButton,
  SidebarMenuItem,
  SidebarHeader,
  SidebarFooter,
} from "@/components/ui/sidebar";
import { useLocation } from "wouter";
import { useClerk } from "@clerk/clerk-react";
import { useAuth } from "@/hooks/useAuth";
import { Avatar, AvatarFallback, AvatarImage } from "@/components/ui/avatar";
import { Button } from "@/components/ui/button";
import { useAgentBusy } from "@/hooks/useAgentBusy";
import { cn } from "@/lib/utils";
import { projectToolPath, projectTools } from "@/lib/projectTools";

const menuItems = [
  {
    title: "Create",
    url: "/create",
    icon: Plus,
    accent: true,
  },
  {
    title: "Projects",
    url: "/projects",
    icon: FolderOpen,
  },
  {
    title: "Profile",
    url: "/profile",
    icon: User,
  },
  {
    title: "Billing",
    url: "/billing",
    icon: CreditCard,
  },
];

export function AppSidebar() {
  const [location, setLocation] = useLocation();
  const { user } = useAuth();
  const currentProjectId = location.startsWith("/project/") ? location.split("/")[2] : null;

  const { signOut } = useClerk();
  const handleSignOut = async () => {
    await signOut();
    setLocation("/features");
  };

  return (
    <Sidebar className="border-r border-sidebar-border/70">
      <SidebarHeader className="px-4 pt-4 pb-3">
        <div className="flex items-center gap-2.5">
          <Logo className="h-9 w-9 shrink-0 text-sidebar-foreground drop-shadow-[0_2px_6px_rgba(0,0,0,0.35)]" />
          <div className="flex flex-col leading-tight">
            <span className="font-display text-[15px] font-semibold tracking-tight text-sidebar-foreground">
              Infonex<span className="text-primary">Agent</span>
            </span>
            <span className="text-[10.5px] text-muted-foreground/80 uppercase tracking-[0.14em] font-medium">
              Vibe · Build
            </span>
          </div>
        </div>
      </SidebarHeader>

      <SidebarContent className="px-2 gap-0.5 overflow-y-auto">
        <SidebarGroup>
          <SidebarGroupLabel className="text-[10.5px] font-medium text-muted-foreground/70 uppercase tracking-[0.14em] px-2 mb-1">
            Workspace
          </SidebarGroupLabel>
          <SidebarGroupContent>
            <SidebarMenu className="gap-0.5">
              {menuItems.map((item) => {
                const isActive = location === item.url;
                return (
                  <SidebarMenuItem key={item.title}>
                    <SidebarMenuButton
                      asChild
                      isActive={isActive}
                      data-testid={`link-${item.title.toLowerCase().replace(" ", "-")}`}
                      className={cn(
                        "group h-8 rounded-md text-[13px] font-medium",
                        item.accent && !isActive && "text-primary/95 hover:text-primary",
                      )}
                    >
                      <a href={item.url}>
                        <item.icon
                          className={cn(
                            "h-[15px] w-[15px] transition-colors",
                            item.accent && !isActive && "text-primary",
                          )}
                        />
                        <span>{item.title}</span>
                        {item.accent && !isActive && (
                          <Sparkles className="ml-auto h-3 w-3 text-primary/50 group-hover:text-primary/80 transition-colors" />
                        )}
                      </a>
                    </SidebarMenuButton>
                  </SidebarMenuItem>
                );
              })}
            </SidebarMenu>
          </SidebarGroupContent>
        </SidebarGroup>

        {currentProjectId && (
          <ProjectToolsGroup
            currentProjectId={currentProjectId}
            location={location}
            setLocation={setLocation}
          />
        )}
      </SidebarContent>

      <SidebarFooter className="p-2.5 border-t border-sidebar-border/70">
        <button
          type="button"
          onClick={() => setLocation("/profile")}
          className="flex w-full items-center gap-2.5 p-2 rounded-md text-left hover-elevate transition-colors cursor-pointer"
          data-testid="button-sidebar-profile"
        >
          <div className="relative shrink-0">
            <Avatar className="h-8 w-8 ring-1 ring-white/10">
              <AvatarImage src={user?.photoURL || undefined} />
              <AvatarFallback className="text-[11px] font-medium bg-primary/15 text-primary">
                {user?.displayName?.[0] || "U"}
              </AvatarFallback>
            </Avatar>
            <span className="absolute -bottom-0.5 -right-0.5 h-2.5 w-2.5 rounded-full bg-status-online ring-2 ring-sidebar" />
          </div>
          <div className="flex-1 min-w-0">
            <p className="text-[12.5px] font-medium truncate leading-tight text-sidebar-foreground">
              {user?.displayName || "User"}
            </p>
            <p className="text-[11px] text-muted-foreground/80 truncate leading-tight mt-0.5">
              {user?.email}
            </p>
          </div>
        </button>
        <Button
          variant="ghost"
          size="sm"
          className="w-full justify-start text-[12.5px] h-8 mt-1 text-muted-foreground hover:text-foreground font-medium"
          onClick={handleSignOut}
          data-testid="button-sign-out"
        >
          <LogOut className="mr-2 h-3.5 w-3.5" />
          Sign Out
        </Button>
      </SidebarFooter>
    </Sidebar>
  );
}

function ProjectToolsGroup({
  currentProjectId,
  location,
  setLocation,
}: {
  currentProjectId: string;
  location: string;
  setLocation: (path: string) => void;
}) {
  const isAgentBusy = useAgentBusy(currentProjectId);

  return (
    <SidebarGroup>
      <SidebarGroupLabel className="text-[10.5px] font-medium text-muted-foreground/70 uppercase tracking-[0.14em] px-2 mb-1">
        Project
      </SidebarGroupLabel>
      <SidebarGroupContent>
        <SidebarMenu className="gap-0.5">
          {projectTools.map((tool) => {
            const fullUrl = projectToolPath(currentProjectId, tool);
            const isChat = tool.id === "agent";
            const isActive = location === fullUrl;
            const Icon = tool.icon;
            return (
              <SidebarMenuItem key={tool.id}>
                <SidebarMenuButton
                  isActive={isActive}
                  data-testid={`link-${tool.id}`}
                  onClick={(e) => {
                    e.preventDefault();
                    setLocation(fullUrl);
                  }}
                  className="h-8 rounded-md text-[13px] font-medium"
                >
                  <Icon className="h-[15px] w-[15px]" />
                  <span>{tool.title}</span>
                  {isChat && isAgentBusy && (
                    <span className="ml-auto flex h-1.5 w-1.5 rounded-full bg-primary animate-pulse" />
                  )}
                </SidebarMenuButton>
              </SidebarMenuItem>
            );
          })}
        </SidebarMenu>
      </SidebarGroupContent>
    </SidebarGroup>
  );
}
