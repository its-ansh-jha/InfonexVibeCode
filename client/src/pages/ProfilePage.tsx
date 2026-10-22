import { useRef, useState } from "react";
import { useLocation } from "wouter";
import { useQuery } from "@tanstack/react-query";
import { useUser, useClerk } from "@clerk/clerk-react";
import {
  Camera,
  Pencil,
  Check,
  X,
  Loader2,
  CreditCard,
  Crown,
  Rocket,
  Zap,
  FolderOpen,
  CalendarDays,
  ShieldCheck,
  LogOut,
  Moon,
  Sun,
  ArrowRight,
  KeyRound,
  Mail,
  Coins,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Progress } from "@/components/ui/progress";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import { Separator } from "@/components/ui/separator";
import { Avatar, AvatarFallback, AvatarImage } from "@/components/ui/avatar";
import { useToast } from "@/hooks/use-toast";
import { useAuth } from "@/hooks/useAuth";
import { useTheme } from "@/contexts/ThemeContext";
import { getClerkAppearance } from "@/lib/clerkAppearance";
import { PLAN_CONFIGS, type PlanType } from "@shared/schema";
import type { Project } from "@shared/schema";

const PLAN_ICONS: Record<string, typeof Zap> = {
  free: Zap,
  starter: Rocket,
  pro: Crown,
  business: CreditCard,
};

function clerkErrorMessage(e: any): string {
  return e?.errors?.[0]?.longMessage || e?.errors?.[0]?.message || e?.message || "Something went wrong";
}

export default function ProfilePage() {
  const [, navigate] = useLocation();
  const { toast } = useToast();
  const { syncUser } = useAuth();
  const { user: clerkUser } = useUser();
  const { openUserProfile, signOut } = useClerk();
  const { theme, toggleTheme } = useTheme();

  const [editing, setEditing] = useState(false);
  const [firstName, setFirstName] = useState("");
  const [lastName, setLastName] = useState("");
  const [saving, setSaving] = useState(false);
  const [avatarUploading, setAvatarUploading] = useState(false);
  const avatarInputRef = useRef<HTMLInputElement>(null);

  const { data: billing } = useQuery<any>({
    queryKey: ["/api/billing"],
    enabled: !!clerkUser,
  });
  const { data: projects } = useQuery<Project[]>({
    queryKey: ["/api/projects"],
    enabled: !!clerkUser,
  });

  if (!clerkUser) {
    return (
      <div className="flex items-center justify-center min-h-[60vh]">
        <Loader2 className="h-8 w-8 animate-spin text-primary" />
      </div>
    );
  }

  const email =
    clerkUser.primaryEmailAddress?.emailAddress ??
    clerkUser.emailAddresses[0]?.emailAddress ??
    null;
  const emailVerified =
    clerkUser.primaryEmailAddress?.verification?.status === "verified";
  const displayName =
    clerkUser.fullName ||
    [clerkUser.firstName, clerkUser.lastName].filter(Boolean).join(" ") ||
    clerkUser.username ||
    (email ? email.split("@")[0] : "User");
  const memberSince = clerkUser.createdAt
    ? new Date(clerkUser.createdAt).toLocaleDateString(undefined, {
        month: "short",
        year: "numeric",
      })
    : "—";

  const currentPlan: PlanType = (billing?.subscription?.plan as PlanType) || "free";
  const planName = PLAN_CONFIGS[currentPlan]?.name || "Free";
  const PlanIcon = PLAN_ICONS[currentPlan] || Zap;
  const creditsUsed = billing?.subscription?.creditsUsed || 0;
  const creditsTotal = billing?.subscription?.creditsTotal || 5;
  const creditsLeft = billing?.subscription?.creditsRemaining ?? Math.max(creditsTotal - creditsUsed, 0);
  const fmtCredits = (n: number) => (Number.isInteger(n) ? String(n) : n.toFixed(1));
  const usagePercent = Math.min(Math.round((creditsUsed / (creditsTotal || 1)) * 100), 100);
  const cycleEnd = billing?.subscription?.billingCycleEnd
    ? new Date(billing.subscription.billingCycleEnd).toLocaleDateString()
    : null;
  const projectCount = projects?.length ?? 0;

  const startEditing = () => {
    setFirstName(clerkUser.firstName ?? "");
    setLastName(clerkUser.lastName ?? "");
    setEditing(true);
  };

  const saveName = async () => {
    setSaving(true);
    try {
      await clerkUser.update({
        firstName: firstName.trim(),
        lastName: lastName.trim(),
      });
      await syncUser().catch(() => {});
      toast({ title: "Profile updated", description: "Your name has been saved." });
      setEditing(false);
    } catch (e: any) {
      toast({
        title: "Could not update profile",
        description: clerkErrorMessage(e),
        variant: "destructive",
      });
    } finally {
      setSaving(false);
    }
  };

  const onAvatarPicked = async (files: FileList | null) => {
    const file = files?.[0];
    if (!file) return;
    if (!file.type.startsWith("image/")) {
      toast({ title: "Invalid file", description: "Please choose an image.", variant: "destructive" });
      return;
    }
    setAvatarUploading(true);
    try {
      await clerkUser.setProfileImage({ file });
      await syncUser().catch(() => {});
      toast({ title: "Photo updated" });
    } catch (e: any) {
      toast({
        title: "Could not update photo",
        description: clerkErrorMessage(e),
        variant: "destructive",
      });
    } finally {
      setAvatarUploading(false);
      if (avatarInputRef.current) avatarInputRef.current.value = "";
    }
  };

  const handleSignOut = async () => {
    await signOut();
    navigate("/features");
  };

  return (
    <div className="relative max-w-4xl mx-auto p-4 sm:p-6 lg:p-8 pb-32 md:pb-10 space-y-5">
      {/* Ambient brand glow */}
      <div className="pointer-events-none absolute inset-x-0 top-0 overflow-hidden" aria-hidden="true">
        <div className="mx-auto h-[14rem] w-[26rem] max-w-full rounded-full bg-primary/10 blur-[90px]" />
      </div>

      <div className="relative">
        <h1 className="text-2xl sm:text-3xl font-display font-semibold tracking-tight" data-testid="text-profile-title">
          Profile
        </h1>
        <p className="text-muted-foreground mt-1 text-sm sm:text-base">
          Your account, plan, and preferences in one place
        </p>
      </div>

      {/* Identity card */}
      <Card className="relative overflow-hidden" data-testid="card-identity">
        <div className="h-24 sm:h-28 bg-gradient-to-r from-primary/30 via-fuchsia-500/15 to-blue-500/15" />
        <CardContent className="relative px-4 sm:px-6 pb-5 -mt-12 sm:-mt-14">
          <div className="flex flex-col sm:flex-row sm:items-end gap-4">
            <div className="relative shrink-0 w-fit">
              <Avatar className="h-24 w-24 sm:h-28 sm:w-28 ring-4 ring-background shadow-xl">
                <AvatarImage src={clerkUser.imageUrl || undefined} alt={displayName} />
                <AvatarFallback className="text-3xl font-semibold bg-primary/15 text-primary">
                  {displayName[0]?.toUpperCase() || "U"}
                </AvatarFallback>
              </Avatar>
              <button
                type="button"
                onClick={() => avatarInputRef.current?.click()}
                disabled={avatarUploading}
                className="absolute bottom-0.5 right-0.5 h-8 w-8 flex items-center justify-center rounded-full bg-primary text-primary-foreground shadow-md shadow-primary/30 hover:bg-primary/90 transition-colors cursor-pointer disabled:opacity-60"
                aria-label="Change profile photo"
                data-testid="button-change-avatar"
              >
                {avatarUploading ? (
                  <Loader2 className="h-4 w-4 animate-spin" />
                ) : (
                  <Camera className="h-4 w-4" />
                )}
              </button>
              <input
                ref={avatarInputRef}
                type="file"
                accept="image/png,image/jpeg,image/gif,image/webp"
                className="hidden"
                onChange={(e) => onAvatarPicked(e.target.files)}
                data-testid="input-avatar-file"
              />
            </div>

            <div className="flex-1 min-w-0 pb-1">
              {!editing ? (
                <>
                  <div className="flex flex-wrap items-center gap-2">
                    <h2
                      className="text-xl sm:text-2xl font-semibold tracking-tight truncate"
                      data-testid="text-profile-name"
                    >
                      {displayName}
                    </h2>
                    <Badge
                      variant="secondary"
                      className="gap-1 border border-primary/25 bg-primary/10 text-primary"
                      data-testid="badge-profile-plan"
                    >
                      <PlanIcon className="h-3 w-3" />
                      {planName}
                    </Badge>
                  </div>
                  <div className="mt-1.5 flex flex-wrap items-center gap-x-4 gap-y-1 text-sm text-muted-foreground">
                    {email && (
                      <span className="flex items-center gap-1.5 min-w-0" data-testid="text-profile-email">
                        <Mail className="h-3.5 w-3.5 shrink-0" />
                        <span className="truncate">{email}</span>
                        {emailVerified && (
                          <ShieldCheck className="h-3.5 w-3.5 text-emerald-500 shrink-0" aria-label="Email verified" />
                        )}
                      </span>
                    )}
                    <span className="flex items-center gap-1.5" data-testid="text-member-since">
                      <CalendarDays className="h-3.5 w-3.5" />
                      Member since {memberSince}
                    </span>
                  </div>
                </>
              ) : (
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 max-w-md">
                  <div className="space-y-1.5">
                    <Label htmlFor="profile-first-name" className="text-xs text-muted-foreground">
                      First name
                    </Label>
                    <Input
                      id="profile-first-name"
                      value={firstName}
                      onChange={(e) => setFirstName(e.target.value)}
                      placeholder="First name"
                      data-testid="input-first-name"
                    />
                  </div>
                  <div className="space-y-1.5">
                    <Label htmlFor="profile-last-name" className="text-xs text-muted-foreground">
                      Last name
                    </Label>
                    <Input
                      id="profile-last-name"
                      value={lastName}
                      onChange={(e) => setLastName(e.target.value)}
                      placeholder="Last name"
                      data-testid="input-last-name"
                    />
                  </div>
                </div>
              )}
            </div>

            <div className="shrink-0 pb-1">
              {!editing ? (
                <Button
                  variant="outline"
                  size="sm"
                  onClick={startEditing}
                  className="gap-1.5"
                  data-testid="button-edit-profile"
                >
                  <Pencil className="h-3.5 w-3.5" />
                  Edit
                </Button>
              ) : (
                <div className="flex gap-2">
                  <Button
                    size="sm"
                    onClick={saveName}
                    disabled={saving}
                    className="gap-1.5"
                    data-testid="button-save-profile"
                  >
                    {saving ? (
                      <Loader2 className="h-3.5 w-3.5 animate-spin" />
                    ) : (
                      <Check className="h-3.5 w-3.5" />
                    )}
                    Save
                  </Button>
                  <Button
                    variant="ghost"
                    size="sm"
                    onClick={() => setEditing(false)}
                    disabled={saving}
                    data-testid="button-cancel-edit"
                  >
                    <X className="h-4 w-4" />
                  </Button>
                </div>
              )}
            </div>
          </div>
        </CardContent>
      </Card>

      {/* Quick stats */}
      <div className="grid grid-cols-3 gap-3">
        <Card data-testid="stat-projects">
          <CardContent className="p-3.5 sm:p-4 text-center">
            <FolderOpen className="h-4 w-4 mx-auto text-primary mb-1.5" />
            <p className="text-xl sm:text-2xl font-bold leading-none">{projectCount}</p>
            <p className="text-[11px] sm:text-xs text-muted-foreground mt-1">Projects</p>
          </CardContent>
        </Card>
        <Card data-testid="stat-credits">
          <CardContent className="p-3.5 sm:p-4 text-center">
            <Coins className="h-4 w-4 mx-auto text-primary mb-1.5" />
            <p className="text-xl sm:text-2xl font-bold leading-none">{fmtCredits(creditsLeft)}</p>
            <p className="text-[11px] sm:text-xs text-muted-foreground mt-1">Credits left</p>
          </CardContent>
        </Card>
        <Card data-testid="stat-plan">
          <CardContent className="p-3.5 sm:p-4 text-center">
            <PlanIcon className="h-4 w-4 mx-auto text-primary mb-1.5" />
            <p className="text-xl sm:text-2xl font-bold leading-none">{planName}</p>
            <p className="text-[11px] sm:text-xs text-muted-foreground mt-1">Plan</p>
          </CardContent>
        </Card>
      </div>

      {/* Plan & usage */}
      <Card data-testid="card-plan-usage">
        <CardHeader className="pb-3">
          <div className="flex items-center justify-between gap-3">
            <div>
              <CardTitle className="text-base sm:text-lg">Plan & usage</CardTitle>
              <CardDescription>
                {cycleEnd ? `Credits reset on ${cycleEnd}` : "Your current usage this cycle"}
              </CardDescription>
            </div>
            <Badge variant="secondary" className="gap-1 shrink-0">
              <PlanIcon className="h-3 w-3" />
              {planName}
            </Badge>
          </div>
        </CardHeader>
        <CardContent className="space-y-4">
          <div>
            <div className="flex justify-between text-xs text-muted-foreground mb-1.5">
              <span>{fmtCredits(creditsUsed)} of {creditsTotal} credits used</span>
              <span>{fmtCredits(creditsLeft)} left</span>
            </div>
            <Progress value={usagePercent} className="h-2" data-testid="progress-profile-usage" />
          </div>
          <div className="flex flex-col sm:flex-row gap-2">
            <Button
              onClick={() => navigate("/billing")}
              className="gap-1.5 sm:flex-none"
              variant={currentPlan === "free" ? "default" : "outline"}
              data-testid="button-manage-billing"
            >
              {currentPlan === "free" ? (
                <>
                  <Crown className="h-4 w-4" />
                  Upgrade plan
                </>
              ) : (
                <>
                  <CreditCard className="h-4 w-4" />
                  Manage billing
                </>
              )}
              <ArrowRight className="h-3.5 w-3.5" />
            </Button>
            {currentPlan === "free" && (
              <Button
                variant="outline"
                onClick={() => navigate("/billing")}
                className="gap-1.5"
                data-testid="button-view-billing"
              >
                <CreditCard className="h-4 w-4" />
                View billing
              </Button>
            )}
          </div>
        </CardContent>
      </Card>

      {/* Preferences & security */}
      <Card data-testid="card-preferences">
        <CardHeader className="pb-3">
          <CardTitle className="text-base sm:text-lg">Preferences & security</CardTitle>
          <CardDescription>Appearance and account protection</CardDescription>
        </CardHeader>
        <CardContent className="space-y-1">
          <div className="flex items-center justify-between gap-3 py-2.5">
            <div className="flex items-center gap-3 min-w-0">
              <div className="h-9 w-9 shrink-0 flex items-center justify-center rounded-lg bg-muted">
                {theme === "dark" ? (
                  <Moon className="h-4 w-4 text-primary" />
                ) : (
                  <Sun className="h-4 w-4 text-primary" />
                )}
              </div>
              <div className="min-w-0">
                <p className="text-sm font-medium">Dark mode</p>
                <p className="text-xs text-muted-foreground truncate">
                  {theme === "dark" ? "On — easier on the eyes" : "Off — using light theme"}
                </p>
              </div>
            </div>
            <Switch
              checked={theme === "dark"}
              onCheckedChange={toggleTheme}
              aria-label="Toggle dark mode"
              data-testid="switch-dark-mode"
            />
          </div>

          <Separator />

          <button
            type="button"
            onClick={() => openUserProfile({ appearance: getClerkAppearance(theme) })}
            className="w-full flex items-center justify-between gap-3 py-2.5 text-left rounded-md hover:bg-muted/50 transition-colors cursor-pointer px-0"
            data-testid="button-account-security"
          >
            <div className="flex items-center gap-3 min-w-0">
              <div className="h-9 w-9 shrink-0 flex items-center justify-center rounded-lg bg-muted">
                <KeyRound className="h-4 w-4 text-primary" />
              </div>
              <div className="min-w-0">
                <p className="text-sm font-medium">Account & security</p>
                <p className="text-xs text-muted-foreground truncate">
                  Email, password, connected accounts, active sessions
                </p>
              </div>
            </div>
            <ArrowRight className="h-4 w-4 text-muted-foreground shrink-0" />
          </button>

          <Separator />

          <div className="pt-3">
            <Button
              variant="outline"
              onClick={handleSignOut}
              className="w-full sm:w-auto gap-2 text-destructive border-destructive/30 hover:bg-destructive/10 hover:text-destructive"
              data-testid="button-profile-sign-out"
            >
              <LogOut className="h-4 w-4" />
              Sign out
            </Button>
          </div>
        </CardContent>
      </Card>
    </div>
  );
}
