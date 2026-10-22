import { Switch, Route, Redirect, useLocation } from "wouter";
import { ClerkProvider } from "@clerk/clerk-react";
import { queryClient } from "./lib/queryClient";
import { QueryClientProvider } from "@tanstack/react-query";
import { Toaster } from "@/components/ui/toaster";
import { TooltipProvider } from "@/components/ui/tooltip";
import { SidebarProvider, SidebarTrigger } from "@/components/ui/sidebar";
import { AuthProvider } from "@/contexts/AuthContext";
import { useAuth } from "@/hooks/useAuth";
import { ThemeProvider } from "@/contexts/ThemeContext";
import { ThemeToggle } from "@/components/ThemeToggle";
import { AppSidebar } from "@/components/AppSidebar";
import { MobileNav } from "@/components/MobileNav";
import { DeployButton } from "@/components/DeployButton";
import { BuildApkButton } from "@/components/BuildApkPanel";
import { projectTools } from "@/lib/projectTools";
import LandingPage from "@/pages/LandingPage";
import LoginPage from "@/pages/LoginPage";
import SSOCallback from "@/pages/SSOCallback";
import SignUpPage from "@/pages/SignUpPage";
import ProjectsPage from "@/pages/ProjectsPage";
import CreatePage from "@/pages/CreatePage";
import ChatPage from "@/pages/ChatPage";
import FilesPage from "@/pages/FilesPage";
import PreviewPage from "@/pages/PreviewPage";
import TerminalPage from "@/pages/TerminalPage";
import {
  DatabasePage,
  DeploymentsPage,
  DomainsPage,
  GitPage,
  LogsPage,
  ProjectSettingsPage,
  SecretsPage,
} from "@/pages/ProjectToolPages";
import FeaturesPage from "@/pages/FeaturesPage";
import { TermsPage, PrivacyPage } from "@/pages/LegalPage";
import BillingPage from "@/pages/BillingPage";
import ProfilePage from "@/pages/ProfilePage";
import NotFound from "@/pages/not-found";
import { Loader2 } from "lucide-react";

const CLERK_PUBLISHABLE_KEY = import.meta.env.VITE_CLERK_PUBLISHABLE_KEY as string;

function ConfigurationError() {
  return (
    <main className="flex min-h-screen items-center justify-center bg-background p-6 text-foreground">
      <div className="w-full max-w-md rounded-2xl border border-destructive/30 bg-card p-6 shadow-lg">
        <p className="text-sm font-semibold">Configuration needed</p>
        <p className="mt-2 text-sm leading-relaxed text-muted-foreground">
          The app is missing its public authentication configuration. Please refresh shortly or contact support.
        </p>
      </div>
    </main>
  );
}

function ProtectedRoute({ component: Component }: { component: React.ComponentType }) {
  const { user, loading } = useAuth();

  if (loading) {
    return (
      <div className="flex items-center justify-center min-h-screen">
        <Loader2 className="h-8 w-8 animate-spin text-primary" />
      </div>
    );
  }

  if (!user) {
    return <Redirect to="/login" />;
  }

  return <Component />;
}

function Router() {
  const { user, loading } = useAuth();

  if (loading) {
    return (
      <div className="flex items-center justify-center min-h-screen">
        <Loader2 className="h-8 w-8 animate-spin text-primary" />
      </div>
    );
  }

  return (
    <Switch>
      <Route path="/">
        {user ? <Redirect to="/create" /> : <LandingPage />}
      </Route>
      <Route path="/login">
        {user ? <Redirect to="/create" /> : <LoginPage />}
      </Route>
      <Route path="/login/:rest*">
        {user ? <Redirect to="/create" /> : <LoginPage />}
      </Route>
      <Route path="/sign-up">
        {user ? <Redirect to="/create" /> : <SignUpPage />}
      </Route>
      <Route path="/sign-up/:rest*">
        {user ? <Redirect to="/create" /> : <SignUpPage />}
      </Route>
      <Route path="/sso-callback">
        <SSOCallback />
      </Route>
      <Route path="/features">
        <FeaturesPage />
      </Route>
      <Route path="/features/:section">
        <FeaturesPage />
      </Route>
      <Route path="/terms">
        <TermsPage />
      </Route>
      <Route path="/privacy">
        <PrivacyPage />
      </Route>
      <Route path="/create">
        <ProtectedRoute component={CreatePage} />
      </Route>
      <Route path="/projects">
        <ProtectedRoute component={ProjectsPage} />
      </Route>
      <Route path="/billing">
        <ProtectedRoute component={BillingPage} />
      </Route>
      <Route path="/profile">
        <ProtectedRoute component={ProfilePage} />
      </Route>
      <Route path="/project/:id/chat">
        <ProtectedRoute component={ChatPage} />
      </Route>
      <Route path="/project/:id/files">
        <ProtectedRoute component={FilesPage} />
      </Route>
      <Route path="/project/:id/preview">
        <ProtectedRoute component={PreviewPage} />
      </Route>
      <Route path="/project/:id/terminal">
        <ProtectedRoute component={TerminalPage} />
      </Route>
      <Route path="/project/:id/git">
        <ProtectedRoute component={GitPage} />
      </Route>
      <Route path="/project/:id/deployments">
        <ProtectedRoute component={DeploymentsPage} />
      </Route>
      <Route path="/project/:id/database">
        <ProtectedRoute component={DatabasePage} />
      </Route>
      <Route path="/project/:id/secrets">
        <ProtectedRoute component={SecretsPage} />
      </Route>
      <Route path="/project/:id/logs">
        <ProtectedRoute component={LogsPage} />
      </Route>
      <Route path="/project/:id/domains">
        <ProtectedRoute component={DomainsPage} />
      </Route>
      <Route path="/project/:id/settings">
        <ProtectedRoute component={ProjectSettingsPage} />
      </Route>
      <Route component={NotFound} />
    </Switch>
  );
}

function useHeaderTitle(location: string): string {
  const projectMatch = location.match(/^\/project\/([^/]+)(\/[^/]+)?/);
  if (projectMatch) {
    const route = projectMatch[2] || "/chat";
    const tool = projectTools.find((t) => t.route === route);
    return tool?.title ?? "Project";
  }
  if (location.startsWith("/create") || location === "/") return "Create";
  if (location.startsWith("/projects")) return "Projects";
  if (location.startsWith("/billing")) return "Billing";
  if (location.startsWith("/profile")) return "Profile";
  return "InfonexAgent";
}

function AppLayout() {
  const { user } = useAuth();
  const [location] = useLocation();
  const isChatRoute = /^\/project\/[^/]+\/chat$/.test(location);
  const headerTitle = useHeaderTitle(location);

  const style = {
    "--sidebar-width": "280px",
    "--sidebar-width-icon": "4rem",
  } as React.CSSProperties;

  if (!user) {
    return <Router />;
  }

  return (
    <SidebarProvider style={style}>
      <div className="flex h-[100dvh] w-full overflow-hidden bg-background">
        <AppSidebar />
        <div className="flex min-h-0 min-w-0 flex-1 flex-col">
          <header className="surface-glass sticky top-0 z-30 grid grid-cols-[1fr_auto_1fr] items-center gap-2 h-12 px-3 md:px-5 border-b border-border/60">
            <div className="flex min-w-0 items-center gap-2">
              <SidebarTrigger
                data-testid="button-sidebar-toggle"
                className="h-8 w-8 text-muted-foreground hover:text-foreground"
              />
              <span className="hidden md:inline text-[12.5px] font-medium tracking-tight text-muted-foreground/80">
                InfonexAgent
              </span>
            </div>
            <span
              className="truncate text-center text-[13px] font-medium tracking-tight text-foreground/90 md:hidden"
              data-testid="text-header-title"
            >
              {headerTitle}
            </span>
            <div className="flex items-center justify-end gap-1">
              <BuildApkButton />
              <DeployButton />
              <ThemeToggle />
            </div>
          </header>
          <main className={isChatRoute ? "min-h-0 flex-1 overflow-hidden bg-background" : "min-h-0 flex-1 overflow-auto bg-background"}>
            <Router />
          </main>
        </div>
        <MobileNav />
      </div>
    </SidebarProvider>
  );
}

function App() {
  if (!CLERK_PUBLISHABLE_KEY) return <ConfigurationError />;

  return (
    <ClerkProvider publishableKey={CLERK_PUBLISHABLE_KEY}>
      <QueryClientProvider client={queryClient}>
        <ThemeProvider>
          <AuthProvider>
            <TooltipProvider>
              <AppLayout />
              <Toaster />
            </TooltipProvider>
          </AuthProvider>
        </ThemeProvider>
      </QueryClientProvider>
    </ClerkProvider>
  );
}

export default App;
