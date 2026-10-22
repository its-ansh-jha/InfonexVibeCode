import { useLocation } from "wouter";
import { SignIn } from "@clerk/clerk-react";
import { Button } from "@/components/ui/button";
import { Sparkles, ArrowLeft, ShieldCheck, Zap, Rocket } from "lucide-react";
import { Logo } from "@/components/Logo";
import { ThemeToggle } from "@/components/ThemeToggle";
import { useTheme } from "@/contexts/ThemeContext";
import { getClerkAppearance } from "@/lib/clerkAppearance";

const highlights = [
  { icon: Zap, text: "From prompt to running app in minutes" },
  { icon: ShieldCheck, text: "Isolated cloud sandbox per project" },
  { icon: Rocket, text: "One-click production deploys" },
];

export default function LoginPage() {
  const [, setLocation] = useLocation();
  const { theme } = useTheme();

  return (
    <div className="min-h-screen flex flex-col items-center justify-center bg-background bg-hero-glow p-4 relative overflow-hidden">
      {/* Decorative brand orbs */}
      <div className="pointer-events-none absolute inset-0 overflow-hidden" aria-hidden="true">
        <div className="absolute left-1/2 top-[-12rem] h-[22rem] w-[34rem] -translate-x-1/2 rounded-full bg-primary/15 blur-[110px]" />
        <div className="absolute bottom-[-8rem] right-[-8rem] h-[18rem] w-[18rem] rounded-full bg-fuchsia-500/10 blur-[100px]" />
      </div>

      <div className="absolute top-4 left-4 z-10">
        <Button
          variant="ghost"
          size="sm"
          onClick={() => setLocation("/features")}
          className="gap-1.5 h-8 text-muted-foreground hover:text-foreground text-[12.5px]"
          data-testid="button-back-home"
        >
          <ArrowLeft className="h-3.5 w-3.5" />
          Back
        </Button>
      </div>
      <div className="absolute top-4 right-4 z-10">
        <ThemeToggle />
      </div>

      <div className="relative w-full max-w-md animate-fade-up">
        <div className="flex flex-col items-center text-center mb-6">
          <div className="relative mb-4">
            <div className="absolute inset-0 -m-4 rounded-full bg-primary/25 blur-2xl opacity-70" />
            <Logo className="relative h-14 w-14 drop-shadow-[0_6px_16px_rgba(0,0,0,0.5)]" />
          </div>
          <h1 className="text-2xl sm:text-3xl font-display font-semibold tracking-tight mb-2 bg-gradient-to-b from-foreground to-foreground/70 bg-clip-text text-transparent">
            Welcome to InfonexAgent
          </h1>
          <p className="text-[13px] text-muted-foreground max-w-sm leading-relaxed">
            Sign in with your email or Google to start building. Your projects follow you across devices.
          </p>
        </div>

        <SignIn
          routing="path"
          path="/login"
          signUpUrl="/sign-up"
          fallbackRedirectUrl="/create"
          appearance={getClerkAppearance(theme)}
        />

        <div className="mt-6 grid gap-2">
          {highlights.map((item) => (
            <div
              key={item.text}
              className="flex items-center gap-2.5 rounded-lg border border-border/50 bg-card/40 px-3 py-2 text-[12px] text-muted-foreground"
            >
              <item.icon className="h-3.5 w-3.5 shrink-0 text-primary" />
              {item.text}
            </div>
          ))}
        </div>

        <p className="mt-5 text-[11px] text-center text-muted-foreground/60 leading-relaxed">
          By continuing you agree to our{" "}
          <button
            type="button"
            onClick={() => setLocation("/terms")}
            className="text-primary hover:text-primary/80 underline underline-offset-2 transition-colors"
            data-testid="link-terms"
          >
            Terms of Service
          </button>{" "}
          and{" "}
          <button
            type="button"
            onClick={() => setLocation("/privacy")}
            className="text-primary hover:text-primary/80 underline underline-offset-2 transition-colors"
            data-testid="link-privacy"
          >
            Privacy Policy
          </button>
          .
        </p>

        <div className="mt-5 flex items-center justify-center gap-1.5 text-[11px] font-medium text-muted-foreground/60 uppercase tracking-[0.14em]">
          <Sparkles className="h-3 w-3 text-primary" />
          InfonexAgent
        </div>
      </div>
    </div>
  );
}
