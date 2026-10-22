import { useMemo, useRef, useState } from "react";
import { useLocation, useParams } from "wouter";
import {
  Zap,
  Code2,
  Brain,
  Layers,
  Search,
  GitBranch,
  Workflow,
  Eye,
  ArrowRight,
  ArrowLeft,
  Menu,
  Check,
  Sparkles,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { Sheet, SheetContent, SheetTrigger, SheetHeader, SheetTitle } from "@/components/ui/sheet";
import { useAuth } from "@/hooks/useAuth";
import { cn } from "@/lib/utils";

type Section = {
  slug: string;
  title: string;
  tagline: string;
  icon: typeof Brain;
  accent: string;
  intro: string;
  highlights: { title: string; body: string }[];
  bullets: string[];
};

const sections: Section[] = [
  {
    slug: "agent",
    title: "The Agent",
    tagline: "Your senior engineer, on tap.",
    icon: Brain,
    accent: "from-violet-500/20 to-fuchsia-500/10",
    intro:
      "InfonexAgent reads your project, plans changes, writes and edits code, verifies its own work, and iterates until things run. You describe the outcome. It handles the rest.",
    highlights: [
      {
        title: "Deep reasoning",
        body: "Multi-step planning for hard problems, with an optional Ultra Thinking mode when a task needs extra care.",
      },
      {
        title: "Sees what you see",
        body: "Attach screenshots or reference designs and the agent understands them the way a human designer would.",
      },
      {
        title: "Self-correcting",
        body: "The agent tests, reviews the output, and re-tries until the app compiles, the endpoint responds, or the UI looks right.",
      },
    ],
    bullets: [
      "Plan mode for pre-flight review before big changes",
      "Lite, Economy, and Power modes to match effort to task",
      "Understands existing code style and conventions",
      "Explains its reasoning and cites the files it touched",
    ],
  },
  {
    slug: "frameworks",
    title: "Frameworks",
    tagline: "Ship in the stack you already love.",
    icon: Code2,
    accent: "from-blue-500/20 to-cyan-500/10",
    intro:
      "First-class support for the frontend and backend frameworks teams actually use in production. Pick your stack, describe your feature, and let the agent write idiomatic code for it.",
    highlights: [
      {
        title: "Frontend",
        body: "React, Next.js, Svelte, and Vite-powered projects with modern tooling out of the box.",
      },
      {
        title: "Backend",
        body: "Node.js, Express, FastAPI, and Django — REST, background jobs, database access, auth flows.",
      },
      {
        title: "Idiomatic output",
        body: "The agent respects each framework's conventions instead of forcing one house style everywhere.",
      },
    ],
    bullets: [
      "TypeScript-first where it matters",
      "Proper file layout for each framework",
      "Sensible defaults for env vars, routing, and config",
      "Add libraries the agent picks or ones you name",
    ],
  },
  {
    slug: "templates",
    title: "Starter Templates",
    tagline: "Zero to running in seconds.",
    icon: Layers,
    accent: "from-emerald-500/20 to-teal-500/10",
    intro:
      "Skip boilerplate. Start from a curated template that already has routing, styling, and a clean project structure wired up — then let the agent shape it to your idea.",
    highlights: [
      {
        title: "Web apps",
        body: "React with Vite, Next.js full-stack, or Svelte if you like your bundles small.",
      },
      {
        title: "APIs",
        body: "Node with Express, or Python with FastAPI or Django for heavier server work.",
      },
      {
        title: "Ready to extend",
        body: "Every template boots into a working app you can open, edit, and iterate on immediately.",
      },
    ],
    bullets: [
      "Six thoughtfully-picked starter templates",
      "Modern build tooling pre-configured",
      "Clear folder structure the agent follows",
      "No hidden magic — everything lives in your project",
    ],
  },
  {
    slug: "execution",
    title: "Live Preview",
    tagline: "See your app the moment it changes.",
    icon: Zap,
    accent: "from-orange-500/20 to-amber-500/10",
    intro:
      "Every project runs in its own private environment with a shareable preview URL. Edits reflect fast, and the agent can restart the app on its own whenever a change needs it.",
    highlights: [
      {
        title: "One-tap run",
        body: "Hit Run to boot your app. The Run button knows your project's start command and handles the rest.",
      },
      {
        title: "Instant preview",
        body: "A live URL for your app updates as the agent makes changes — no local setup on your machine required.",
      },
      {
        title: "Reproducible",
        body: "Fresh environment, isolated per project. Your app runs the same for you and for anyone you share it with.",
      },
    ],
    bullets: [
      "Shareable preview link for every project",
      "Automatic restarts when the agent updates code",
      "Env vars and secrets managed per project",
      "Works on mobile — build and preview from anywhere",
    ],
  },
  {
    slug: "files",
    title: "Files",
    tagline: "Your project, always in sync.",
    icon: GitBranch,
    accent: "from-sky-500/20 to-indigo-500/10",
    intro:
      "A full file explorer with a proper code editor built in. Everything the agent writes is stored with your project and syncs across devices the moment it lands.",
    highlights: [
      {
        title: "Real editor",
        body: "Syntax highlighting, multiple languages, and keyboard shortcuts you already know.",
      },
      {
        title: "Cross-device",
        body: "Open your project on your phone in the morning, keep going on your laptop after lunch.",
      },
      {
        title: "Safe edits",
        body: "Changes save automatically, and checkpoints let the agent roll back if something looks off.",
      },
    ],
    bullets: [
      "Full-file editing, not just diffs",
      "Search across the whole project",
      "Attach images and reference files to chat",
      "Automatic checkpoints before big changes",
    ],
  },
  {
    slug: "terminal",
    title: "Terminal",
    tagline: "A real shell, right in the app.",
    icon: Workflow,
    accent: "from-pink-500/20 to-rose-500/10",
    intro:
      "When you want to poke at things yourself, the terminal is right there. Run scripts, inspect logs, install a quick package — no leaving the browser.",
    highlights: [
      {
        title: "Interactive",
        body: "A proper interactive shell — arrow keys, tab completion, and running processes all behave.",
      },
      {
        title: "Handy for debugging",
        body: "Tail logs, inspect files, or run one-off scripts alongside whatever the agent is doing.",
      },
      {
        title: "Safe by default",
        body: "The terminal lives inside your project's environment. Nothing you run there touches your device.",
      },
    ],
    bullets: [
      "Full shell access with common tools available",
      "Runs alongside the agent without stepping on it",
      "Great for one-off checks and quick fixes",
      "Persistent across sessions",
    ],
  },
  {
    slug: "vision",
    title: "Vision",
    tagline: "Show, don't just tell.",
    icon: Eye,
    accent: "from-purple-500/20 to-violet-500/10",
    intro:
      "Drop in a screenshot, a Figma export, or a photo of a whiteboard. The agent reads images and turns them into code, styling, or design tweaks with real accuracy.",
    highlights: [
      {
        title: "Design to code",
        body: "Attach a mockup and describe the behavior you want — the agent builds it from the picture.",
      },
      {
        title: "Debugging by screenshot",
        body: "Send a screenshot of a bug and skip the ten-minute explanation of what looks wrong.",
      },
      {
        title: "Multi-image context",
        body: "Attach up to five images at once when a single frame isn't enough context.",
      },
    ],
    bullets: [
      "PNG, JPG, GIF, and WebP supported",
      "Up to five images per message",
      "Works alongside your text prompt",
      "Understands layouts, colors, and copy",
    ],
  },
  {
    slug: "analysis",
    title: "Code Analysis",
    tagline: "A second pair of eyes on every change.",
    icon: Search,
    accent: "from-green-500/20 to-lime-500/10",
    intro:
      "The agent reviews the code it writes for performance issues, common security mistakes, and messy patterns — then flags or fixes them before you ever see them.",
    highlights: [
      {
        title: "Best practices",
        body: "Idiomatic patterns for each framework, matched to your existing code style.",
      },
      {
        title: "Security-aware",
        body: "Watches for the usual suspects — injection, unsafe defaults, leaked secrets — and pushes back on them.",
      },
      {
        title: "Performance-minded",
        body: "Flags obvious slow paths and suggests fixes instead of just shipping whatever works first.",
      },
    ],
    bullets: [
      "Automatic review of every meaningful change",
      "Explains issues in plain language",
      "Suggests fixes you can apply with one tap",
      "Learns from your feedback over time",
    ],
  },
];

function useCurrentSection(): Section | null {
  const params = useParams<{ section?: string }>();
  return useMemo(() => {
    if (!params.section) return null;
    return sections.find((s) => s.slug === params.section) ?? null;
  }, [params.section]);
}

function SectionMenu({ activeSlug }: { activeSlug?: string }) {
  const [, navigate] = useLocation();
  const [open, setOpen] = useState(false);
  // Defer navigation until the sheet has fully closed — navigating while it's
  // open re-renders this same page, so the sheet stays mounted and Radix's
  // scroll lock / focus restoration fight the route change.
  const pendingNavRef = useRef<(() => void) | null>(null);

  const closeMenuThen = (fn: () => void) => {
    pendingNavRef.current = fn;
    setOpen(false);
  };

  return (
    <Sheet open={open} onOpenChange={setOpen}>
      <SheetTrigger asChild>
        <Button
          variant="ghost"
          size="sm"
          className="gap-1.5 h-9 rounded-lg border border-border/60 bg-background/40 hover:bg-accent/40 font-medium text-[12.5px]"
          data-testid="button-features-menu"
        >
          <Menu className="h-4 w-4" />
          <span className="hidden sm:inline">Sections</span>
        </Button>
      </SheetTrigger>
      <SheetContent
        side="right"
        className="w-[85vw] sm:w-[380px] p-0 flex flex-col"
        onCloseAutoFocus={(e) => {
          // Keep focus where it is (restoring it to the trigger scrolls the
          // page), then run the deferred navigation once Radix has released
          // the scroll lock.
          e.preventDefault();
          const fn = pendingNavRef.current;
          pendingNavRef.current = null;
          if (fn) requestAnimationFrame(fn);
        }}
      >
        <SheetHeader className="px-5 pt-5 pb-3 border-b border-border/60">
          <SheetTitle className="text-[15px] font-semibold tracking-tight flex items-center gap-2">
            <Sparkles className="h-4 w-4 text-primary" />
            Features
          </SheetTitle>
        </SheetHeader>
        <div className="flex-1 overflow-y-auto p-3 space-y-1">
          <button
            onClick={() => closeMenuThen(() => navigate("/features"))}
            className={cn(
              "w-full flex items-center gap-3 px-3 py-2.5 rounded-md text-left transition-colors",
              !activeSlug
                ? "bg-primary/10 text-primary"
                : "text-muted-foreground hover:bg-accent hover:text-foreground",
            )}
            data-testid="menu-item-overview"
          >
            <Layers className="h-4 w-4 shrink-0" />
            <div className="flex-1 min-w-0">
              <div className="text-[13.5px] font-medium">Overview</div>
              <div className="text-[11px] text-muted-foreground/80">All features at a glance</div>
            </div>
            {!activeSlug && <Check className="h-3.5 w-3.5" />}
          </button>
          <div className="h-px bg-border/60 my-2" />
          {sections.map((s) => {
            const Icon = s.icon;
            const active = s.slug === activeSlug;
            return (
              <button
                key={s.slug}
                onClick={() => closeMenuThen(() => navigate(`/features/${s.slug}`))}
                className={cn(
                  "w-full flex items-center gap-3 px-3 py-2.5 rounded-md text-left transition-colors",
                  active
                    ? "bg-primary/10 text-primary"
                    : "text-muted-foreground hover:bg-accent hover:text-foreground",
                )}
                data-testid={`menu-item-${s.slug}`}
              >
                <Icon className="h-4 w-4 shrink-0" />
                <div className="flex-1 min-w-0">
                  <div className="text-[13.5px] font-medium">{s.title}</div>
                  <div className="text-[11px] text-muted-foreground/80 truncate">
                    {s.tagline}
                  </div>
                </div>
                {active && <Check className="h-3.5 w-3.5" />}
              </button>
            );
          })}
        </div>
      </SheetContent>
    </Sheet>
  );
}

function FeaturesHub() {
  const [, navigate] = useLocation();
  const { user } = useAuth();
  return (
    <div className="max-w-6xl mx-auto px-4 sm:px-6 pb-16">
      <div className="mb-10 sm:mb-14 text-center pt-6 sm:pt-10">
        <div className="inline-flex items-center gap-1.5 rounded-full border border-primary/20 bg-primary/10 px-3 py-1 text-[11px] font-medium text-primary uppercase tracking-[0.14em] mb-5">
          <Sparkles className="h-3 w-3" />
          Everything you get
        </div>
        <h1 className="text-3xl sm:text-5xl font-semibold mb-4 tracking-tight bg-gradient-to-b from-foreground to-foreground/70 bg-clip-text text-transparent">
          Build faster. Ship sharper.
        </h1>
        <p className="text-sm sm:text-lg text-muted-foreground max-w-2xl mx-auto leading-relaxed">
          InfonexAgent packages a senior engineer, a modern toolchain, and a live
          preview into one place. Pick a topic to see what it can do.
        </p>
        <div className="mt-6 sm:mt-8 flex items-center justify-center">
          <Button
            size="lg"
            onClick={() => navigate(user ? "/create" : "/login")}
            className="gap-2 h-11 px-6 font-medium shadow-md shadow-primary/25 ring-1 ring-white/10"
            data-testid="button-hero-get-started"
          >
            <Sparkles className="h-4 w-4" />
            Get Started
            <ArrowRight className="h-4 w-4" />
          </Button>
        </div>
      </div>

      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3 sm:gap-4">
        {sections.map((s) => {
          const Icon = s.icon;
          return (
            <button
              key={s.slug}
              onClick={() => navigate(`/features/${s.slug}`)}
              className={cn(
                "group relative overflow-hidden rounded-xl border border-border/70 bg-card p-5 text-left transition-all",
                "hover:border-primary/30 hover:shadow-lg hover:-translate-y-0.5",
              )}
              data-testid={`card-${s.slug}`}
            >
              <div
                className={cn(
                  "absolute inset-0 bg-gradient-to-br opacity-0 group-hover:opacity-100 transition-opacity pointer-events-none",
                  s.accent,
                )}
              />
              <div className="relative flex flex-col gap-4 min-h-[168px]">
                <div className="flex items-center justify-between">
                  <div className="inline-flex items-center justify-center h-10 w-10 rounded-lg bg-primary/10 ring-1 ring-primary/15 text-primary">
                    <Icon className="h-5 w-5" />
                  </div>
                  <ArrowRight className="h-4 w-4 text-muted-foreground/50 group-hover:text-primary group-hover:translate-x-1 transition-all" />
                </div>
                <div>
                  <h3 className="text-[15px] font-semibold tracking-tight">
                    {s.title}
                  </h3>
                  <p className="text-[12.5px] text-muted-foreground mt-0.5">
                    {s.tagline}
                  </p>
                </div>
                <p className="text-[12.5px] text-muted-foreground/80 leading-relaxed mt-auto line-clamp-3">
                  {s.intro}
                </p>
              </div>
            </button>
          );
        })}
      </div>

      <div className="mt-12 sm:mt-16 rounded-2xl border border-border/70 surface-elevated p-6 sm:p-10 text-center">
        <h2 className="text-xl sm:text-2xl font-semibold tracking-tight mb-3">
          Ready to build?
        </h2>
        <p className="text-sm sm:text-[15px] text-muted-foreground mb-6 max-w-xl mx-auto leading-relaxed">
          Describe your idea in a sentence. The agent takes it from there —
          plan, code, test, and preview, all in one flow.
        </p>
        <Button
          size="lg"
          onClick={() => navigate("/create")}
          className="gap-1.5"
          data-testid="button-cta-create"
        >
          <Sparkles className="h-4 w-4" />
          Start a new project
        </Button>
      </div>
    </div>
  );
}

function SectionDetail({ section }: { section: Section }) {
  const [, navigate] = useLocation();
  const Icon = section.icon;
  const currentIdx = sections.findIndex((s) => s.slug === section.slug);
  const prev = sections[currentIdx - 1];
  const next = sections[currentIdx + 1];

  return (
    <div className="max-w-4xl mx-auto px-4 sm:px-6 pb-16">
      <button
        onClick={() => navigate("/features")}
        className="inline-flex items-center gap-1.5 text-[12.5px] font-medium text-muted-foreground hover:text-foreground transition-colors mt-6 mb-6"
        data-testid="button-back-to-features"
      >
        <ArrowLeft className="h-3.5 w-3.5" />
        All features
      </button>

      <div className="relative overflow-hidden rounded-2xl border border-border/70 surface-elevated p-6 sm:p-10 mb-8">
        <div
          className={cn(
            "absolute inset-0 bg-gradient-to-br opacity-70 pointer-events-none",
            section.accent,
          )}
        />
        <div className="relative">
          <div className="inline-flex items-center justify-center h-12 w-12 rounded-xl bg-primary/15 ring-1 ring-primary/20 text-primary mb-4">
            <Icon className="h-6 w-6" />
          </div>
          <h1 className="text-3xl sm:text-4xl font-semibold tracking-tight mb-2 bg-gradient-to-b from-foreground to-foreground/75 bg-clip-text text-transparent">
            {section.title}
          </h1>
          <p className="text-base sm:text-lg text-muted-foreground font-medium mb-5">
            {section.tagline}
          </p>
          <p className="text-[14px] sm:text-[15px] leading-relaxed text-foreground/85 max-w-2xl">
            {section.intro}
          </p>
        </div>
      </div>

      <div className="grid grid-cols-1 md:grid-cols-3 gap-3 sm:gap-4 mb-8">
        {section.highlights.map((h, i) => (
          <div
            key={i}
            className="rounded-xl border border-border/70 bg-card p-5"
            data-testid={`highlight-${section.slug}-${i}`}
          >
            <div className="flex items-center gap-2 mb-2">
              <span className="flex items-center justify-center h-6 w-6 rounded-md bg-primary/12 text-primary text-[11px] font-semibold">
                {i + 1}
              </span>
              <h3 className="text-[13.5px] font-semibold tracking-tight">
                {h.title}
              </h3>
            </div>
            <p className="text-[12.5px] leading-relaxed text-muted-foreground">
              {h.body}
            </p>
          </div>
        ))}
      </div>

      <div className="rounded-xl border border-border/70 bg-card p-5 sm:p-6 mb-8">
        <h3 className="text-[13px] font-semibold text-muted-foreground uppercase tracking-[0.12em] mb-4">
          What's included
        </h3>
        <ul className="space-y-2.5">
          {section.bullets.map((b, i) => (
            <li key={i} className="flex items-start gap-2.5 text-[13.5px] leading-relaxed">
              <Check className="h-4 w-4 text-primary shrink-0 mt-0.5" />
              <span className="text-foreground/90">{b}</span>
            </li>
          ))}
        </ul>
      </div>

      <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-2 sm:gap-3">
        {prev ? (
          <button
            onClick={() => navigate(`/features/${prev.slug}`)}
            className="group flex-1 rounded-xl border border-border/70 bg-card p-4 text-left hover:border-primary/30 transition-colors"
            data-testid={`nav-prev-${prev.slug}`}
          >
            <div className="flex items-center gap-1.5 text-[11px] font-medium text-muted-foreground uppercase tracking-[0.14em] mb-1">
              <ArrowLeft className="h-3 w-3" />
              Previous
            </div>
            <div className="text-[14px] font-semibold tracking-tight group-hover:text-primary transition-colors">
              {prev.title}
            </div>
          </button>
        ) : (
          <div className="flex-1" />
        )}
        {next ? (
          <button
            onClick={() => navigate(`/features/${next.slug}`)}
            className="group flex-1 rounded-xl border border-border/70 bg-card p-4 text-right hover:border-primary/30 transition-colors"
            data-testid={`nav-next-${next.slug}`}
          >
            <div className="flex items-center justify-end gap-1.5 text-[11px] font-medium text-muted-foreground uppercase tracking-[0.14em] mb-1">
              Next
              <ArrowRight className="h-3 w-3" />
            </div>
            <div className="text-[14px] font-semibold tracking-tight group-hover:text-primary transition-colors">
              {next.title}
            </div>
          </button>
        ) : (
          <div className="flex-1" />
        )}
      </div>
    </div>
  );
}

export default function FeaturesPage() {
  const section = useCurrentSection();

  return (
    <div className="min-h-full bg-background bg-hero-glow">
      <div className="sticky top-0 z-20 border-b border-border/60 surface-glass">
        <div className="max-w-6xl mx-auto px-4 sm:px-6 h-12 flex items-center justify-between">
          <div className="flex items-center gap-2 min-w-0">
            <Sparkles className="h-4 w-4 text-primary shrink-0" />
            <span className="text-[13px] font-semibold tracking-tight truncate">
              {section ? section.title : "InfonexAgent"}
            </span>
          </div>
          <SectionMenu activeSlug={section?.slug} />
        </div>
      </div>

      {section ? <SectionDetail section={section} /> : <FeaturesHub />}

      <footer className="border-t border-border/60 mt-8">
        <div className="container px-4 py-6 mx-auto">
          <div className="flex flex-col items-center gap-1 text-center">
            <p className="text-sm font-semibold">InfonexAgent</p>
            <p className="text-xs text-muted-foreground">
              AI-Powered App Building Platform © {new Date().getFullYear()}
            </p>
            <p className="text-xs text-muted-foreground/70">
              A product of <span className="font-medium">Jai Mata Di Construction</span>
              <br />
              Developed By Ansh
            </p>
          </div>
        </div>
      </footer>
    </div>
  );
}
