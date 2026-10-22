import { useState, useRef } from "react";
import { useLocation } from "wouter";
import {
  Code2,
  Sparkles,
  FileCode,
  Terminal,
  Cloud,
  Zap,
  Menu,
  BookOpen,
  HelpCircle,
  Shield,
  ArrowRight,
  Check,
  Globe,
  Rocket,
  Database,
  GitBranch,
  MonitorSmartphone,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { Sheet, SheetContent, SheetTrigger } from "@/components/ui/sheet";
import { Logo } from "@/components/Logo";
import { ThemeToggle } from "@/components/ThemeToggle";

const features = [
  {
    icon: Sparkles,
    title: "AI Agent That Builds",
    description:
      "Describe your idea in plain language. The agent plans the architecture, writes production-grade code, and verifies it runs — end to end.",
  },
  {
    icon: Terminal,
    title: "Real Cloud Sandboxes",
    description:
      "Every project runs in its own isolated cloud environment with a real shell, live logs, and instant restarts.",
  },
  {
    icon: MonitorSmartphone,
    title: "Live Preview",
    description:
      "Watch your app come alive as the agent works. Preview on any device with hot reload — no local setup required.",
  },
  {
    icon: Database,
    title: "Managed Databases",
    description:
      "Provision persistent Postgres in one click. The agent designs the schema, runs migrations, and wires up your data layer.",
  },
  {
    icon: Rocket,
    title: "One-Click Deploys",
    description:
      "Ship to production with custom domains, HTTPS, and health checks. From prompt to public URL in minutes.",
  },
  {
    icon: GitBranch,
    title: "Checkpoints & Rollback",
    description:
      "Every milestone is checkpointed. Experiment freely and roll back to any working state instantly.",
  },
];

const steps = [
  {
    title: "Describe your app",
    description:
      "Tell the agent what you want to build — a SaaS dashboard, a game, an API. Attach sketches or screenshots if you have them.",
  },
  {
    title: "Watch it build",
    description:
      "Requirements, architecture, code, and review agents collaborate in real time. You see every file written and every command run.",
  },
  {
    title: "Iterate in chat",
    description:
      "Request changes conversationally. The agent reads its own code, fixes bugs, and verifies each change actually works.",
  },
  {
    title: "Deploy & share",
    description:
      "Push to production with a custom domain. Your app gets HTTPS, monitoring, and a shareable public URL.",
  },
];

const capabilities = [
  {
    title: "Autonomous Agent",
    items: [
      "Multi-agent workflow: plan, design, build, review, patch",
      "Streaming responses with live tool execution",
      "Self-verifying — tests and screenshots before claiming done",
      "Web search for current docs and best practices",
    ],
  },
  {
    title: "Full Dev Environment",
    items: [
      "Real shell, package installs, long-running processes",
      "Complete file manager with syntax-highlighted editor",
      "Git integration and GitHub deploys",
      "Secrets manager and environment configuration",
    ],
  },
  {
    title: "Production Ready",
    items: [
      "One-click DigitalOcean production deploys",
      "Custom domains with automatic HTTPS",
      "Persistent managed PostgreSQL databases",
      "Deployment logs and health monitoring",
    ],
  },
];

const security = [
  {
    icon: Shield,
    title: "Isolated Sandboxes",
    description:
      "Every project runs in its own isolated cloud environment — complete separation, zero cross-contamination.",
  },
  {
    icon: Check,
    title: "Secure Authentication",
    description:
      "Industry-standard authentication with OAuth and multi-factor options protects your account at every step.",
  },
  {
    icon: Cloud,
    title: "Encrypted Storage",
    description:
      "Files are encrypted at rest and in transit. Your code is protected with enterprise-grade security.",
  },
  {
    icon: Globe,
    title: "Private by Default",
    description:
      "Your code and data are never shared with third parties. Projects stay under your control at all times.",
  },
];

const stats = [
  { value: "60+", label: "Agent tools" },
  { value: "12+", label: "Project templates" },
  { value: "<5 min", label: "Idea to running app" },
  { value: "1-click", label: "Production deploys" },
];

function HeroMockup() {
  return (
    <div className="relative mx-auto w-full max-w-3xl" aria-hidden="true">
      {/* Glow */}
      <div className="absolute -inset-8 animate-glow-pulse rounded-[2rem] bg-gradient-to-tr from-primary/40 via-fuchsia-500/20 to-sky-500/10 blur-2xl" />
      <div className="relative overflow-hidden rounded-xl border border-border bg-card shadow-2xl ring-1 ring-white/[0.06]">
        {/* Window chrome */}
        <div className="flex items-center gap-2 border-b border-border bg-muted/60 px-4 py-2.5">
          <span className="h-2.5 w-2.5 rounded-full bg-red-400/80" />
          <span className="h-2.5 w-2.5 rounded-full bg-yellow-400/80" />
          <span className="h-2.5 w-2.5 rounded-full bg-green-400/80" />
          <span className="ml-3 flex items-center gap-1.5 truncate rounded-md bg-background/70 px-2.5 py-0.5 font-mono text-[11px] text-muted-foreground">
            <span className="h-1.5 w-1.5 rounded-full bg-emerald-500" />
            infonex.tech / workspace
          </span>
        </div>
        <div className="grid grid-cols-1 sm:grid-cols-[1.2fr_1fr]">
          {/* Chat side */}
          <div className="space-y-3 border-b border-border p-4 text-left sm:border-b-0 sm:border-r">
            <div className="ml-auto w-fit max-w-[90%] rounded-2xl rounded-br-sm bg-primary px-3.5 py-2 text-[13px] leading-relaxed text-primary-foreground">
              Build me a task manager with auth and a kanban board
            </div>
            <div className="w-fit max-w-[95%] rounded-2xl rounded-bl-sm bg-muted px-3.5 py-2 text-[13px] leading-relaxed text-foreground">
              Locked the spec — building <span className="font-semibold">TaskFlow</span>. Setting up React + Express with drag-and-drop columns.
            </div>
            <div className="space-y-1.5 font-mono text-[11px]">
              <div className="flex items-center gap-2 rounded-lg border border-border bg-background/60 px-2.5 py-1.5 text-muted-foreground">
                <Check className="h-3 w-3 shrink-0 text-emerald-500" />
                <span className="truncate">Created 14 files</span>
              </div>
              <div className="flex items-center gap-2 rounded-lg border border-border bg-background/60 px-2.5 py-1.5 text-muted-foreground">
                <Check className="h-3 w-3 shrink-0 text-emerald-500" />
                <span className="truncate">npm install · 312 packages</span>
              </div>
              <div className="flex items-center gap-2 rounded-lg border border-primary/30 bg-primary/5 px-2.5 py-1.5 text-primary">
                <span className="h-3 w-3 shrink-0 animate-pulse rounded-full bg-primary/70" />
                <span className="truncate">Verifying app… screenshot OK</span>
              </div>
            </div>
          </div>
          {/* Preview side */}
          <div className="flex flex-col bg-background/40 p-4">
            <div className="mb-3 flex items-center justify-between">
              <span className="font-display text-[13px] font-semibold">TaskFlow</span>
              <span className="rounded-full bg-emerald-500/10 px-2 py-0.5 text-[10px] font-medium text-emerald-500">
                Live
              </span>
            </div>
            <div className="grid flex-1 grid-cols-3 gap-2">
              {["To do", "Doing", "Done"].map((col, i) => (
                <div key={col} className="rounded-lg border border-border bg-card p-2">
                  <p className="mb-2 text-[10px] font-semibold uppercase tracking-wide text-muted-foreground">
                    {col}
                  </p>
                  <div className="space-y-1.5">
                    {Array.from({ length: 3 - i }).map((_, j) => (
                      <div
                        key={j}
                        className="h-6 rounded-md bg-gradient-to-r from-muted to-muted/50"
                      />
                    ))}
                    {i === 2 && (
                      <div className="h-6 rounded-md bg-gradient-to-r from-primary/30 to-primary/10" />
                    )}
                  </div>
                </div>
              ))}
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}

export default function LandingPage() {
  const [, setLocation] = useLocation();
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  // Deferred action to run once the mobile sheet has fully closed. Navigating
  // or anchor-jumping while the sheet is open gets undone by Radix's scroll
  // lock + focus restoration, which snap the page back to the top.
  const pendingNavRef = useRef<(() => void) | null>(null);

  const closeMenuThen = (fn: () => void) => {
    pendingNavRef.current = fn;
    setMobileMenuOpen(false);
  };

  const scrollToSection = (hash: string) => {
    document.getElementById(hash.replace("#", ""))?.scrollIntoView({ behavior: "smooth" });
  };

  const navLinks = [
    { label: "Features", icon: Sparkles, action: () => setLocation("/features"), testid: "features" },
    { label: "Capabilities", icon: Zap, href: "#capabilities", testid: "capabilities" },
    { label: "Docs", icon: BookOpen, action: () => setLocation("/features"), testid: "docs" },
    { label: "About", icon: HelpCircle, href: "#about", testid: "about" },
    { label: "Security", icon: Shield, href: "#security", testid: "security" },
  ];

  return (
    <div className="min-h-screen overflow-x-hidden bg-background">
      {/* Header */}
      <header className="sticky top-0 z-50 w-full border-b border-border/60 bg-background/80 backdrop-blur-xl">
        <div className="container flex h-16 items-center px-4">
          <div className="flex items-center md:hidden">
            <Sheet open={mobileMenuOpen} onOpenChange={setMobileMenuOpen}>
              <SheetTrigger asChild>
                <Button variant="ghost" size="icon" aria-label="Open menu" data-testid="button-mobile-menu">
                  <Menu className="h-5 w-5" />
                </Button>
              </SheetTrigger>
              <SheetContent
                side="left"
                className="w-[300px] sm:w-[360px]"
                onCloseAutoFocus={(e) => {
                  // Keep focus where it is (restoring it to the trigger scrolls
                  // back to the top), then run the deferred navigation after
                  // Radix has released the scroll lock.
                  e.preventDefault();
                  const fn = pendingNavRef.current;
                  pendingNavRef.current = null;
                  if (fn) requestAnimationFrame(fn);
                }}
              >
                <nav className="mt-8 flex flex-col gap-1">
                  {navLinks.map((link) =>
                    link.href ? (
                      <a
                        key={link.label}
                        href={link.href}
                        onClick={(e) => {
                          e.preventDefault();
                          closeMenuThen(() => scrollToSection(link.href!));
                        }}
                        className="flex items-center gap-3 rounded-lg px-3 py-2.5 text-base font-medium transition-colors hover:bg-accent hover:text-primary"
                        data-testid={`mobile-link-${link.testid}`}
                      >
                        <link.icon className="h-5 w-5 text-muted-foreground" />
                        {link.label}
                      </a>
                    ) : (
                      <button
                        key={link.label}
                        type="button"
                        onClick={() => closeMenuThen(() => link.action?.())}
                        className="flex items-center gap-3 rounded-lg px-3 py-2.5 text-left text-base font-medium transition-colors hover:bg-accent hover:text-primary"
                        data-testid={`mobile-link-${link.testid}`}
                      >
                        <link.icon className="h-5 w-5 text-muted-foreground" />
                        {link.label}
                      </button>
                    ),
                  )}
                  <Button
                    onClick={() => closeMenuThen(() => setLocation("/login"))}
                    className="mt-4"
                    data-testid="button-get-started-mobile"
                  >
                    Get Started
                    <ArrowRight className="ml-2 h-4 w-4" />
                  </Button>
                </nav>
              </SheetContent>
            </Sheet>
          </div>

          <div className="flex flex-1 items-center gap-2 md:flex-none">
            <Logo className="h-8 w-8 shrink-0" />
            <span className="font-display text-xl font-bold tracking-tight">
              Infonex<span className="text-primary">Agent</span>
            </span>
          </div>

          <nav className="ml-auto hidden items-center gap-1 md:flex">
            {navLinks.map((link) =>
              link.href ? (
                <a
                  key={link.label}
                  href={link.href}
                  className="rounded-md px-3 py-2 text-sm font-medium text-muted-foreground transition-colors hover:bg-accent hover:text-foreground"
                  data-testid={`link-${link.testid}`}
                >
                  {link.label}
                </a>
              ) : (
                <button
                  key={link.label}
                  type="button"
                  onClick={link.action}
                  className="rounded-md px-3 py-2 text-sm font-medium text-muted-foreground transition-colors hover:bg-accent hover:text-foreground"
                  data-testid={`link-${link.testid}`}
                >
                  {link.label}
                </button>
              ),
            )}
            <div className="ml-2 flex items-center gap-2">
              <ThemeToggle />
              <Button onClick={() => setLocation("/login")} data-testid="button-get-started-header">
                Get Started
              </Button>
            </div>
          </nav>

          <div className="ml-auto flex md:hidden">
            <ThemeToggle />
          </div>
        </div>
      </header>

      {/* Hero */}
      <section className="relative">
        {/* Background decoration */}
        <div className="pointer-events-none absolute inset-0 overflow-hidden" aria-hidden="true">
          <div className="absolute left-1/2 top-[-10rem] h-[26rem] w-[40rem] -translate-x-1/2 rounded-full bg-primary/25 blur-[110px]" />
          <div className="absolute right-[-8rem] top-[16rem] h-[20rem] w-[20rem] rounded-full bg-fuchsia-500/15 blur-[100px]" />
          <div className="absolute left-[-8rem] top-[28rem] h-[18rem] w-[18rem] rounded-full bg-sky-500/10 blur-[100px]" />
          <div
            className="absolute inset-0 opacity-[0.35] [mask-image:radial-gradient(ellipse_60%_50%_at_50%_0%,black,transparent)]"
            style={{
              backgroundImage:
                "linear-gradient(hsl(var(--border)) 1px, transparent 1px), linear-gradient(90deg, hsl(var(--border)) 1px, transparent 1px)",
              backgroundSize: "56px 56px",
            }}
          />
        </div>

        <div className="container relative px-4 pb-16 pt-16 md:pb-24 md:pt-24">
          <div className="flex flex-col items-center space-y-8 text-center">
            <button
              type="button"
              onClick={() => setLocation("/features")}
              className="group inline-flex animate-fade-up cursor-pointer items-center gap-2 rounded-full border border-primary/25 bg-primary/5 py-1 pl-1.5 pr-3 text-sm text-muted-foreground transition-colors hover:border-primary/50 hover:bg-primary/10"
              data-testid="badge-announcement"
            >
              <span className="rounded-full bg-primary px-2 py-0.5 text-[11px] font-semibold text-primary-foreground">
                New
              </span>
              Multi-agent builds with self-review
              <ArrowRight className="h-3.5 w-3.5 transition-transform group-hover:translate-x-0.5" />
            </button>

            <h1 className="max-w-4xl animate-fade-up font-display text-4xl font-bold leading-[1.08] tracking-tight anim-delay-75 sm:text-5xl md:text-7xl">
              Turn ideas into apps.
              <br />
              <span className="text-gradient-brand animate-gradient-pan">
                Just by chatting.
              </span>
            </h1>

            <p className="max-w-2xl animate-fade-up text-base leading-relaxed text-muted-foreground anim-delay-150 md:text-xl">
              InfonexAgent is an AI software engineer in your browser. It plans, codes, tests,
              and deploys real full-stack apps — while you watch it work, live.
            </p>

            <div className="flex w-full animate-fade-up flex-col justify-center gap-3 anim-delay-300 sm:w-auto sm:flex-row">
              <Button
                size="lg"
                className="h-12 px-7 text-base shadow-lg shadow-primary/30 transition-shadow hover:shadow-xl hover:shadow-primary/40"
                onClick={() => setLocation("/login")}
                data-testid="button-get-started-hero"
              >
                <Sparkles className="mr-2 h-5 w-5" />
                Start Building Free
              </Button>
              <Button
                size="lg"
                variant="outline"
                className="h-12 px-7 text-base"
                onClick={() =>
                  document.getElementById("features")?.scrollIntoView({ behavior: "smooth" })
                }
                data-testid="button-learn-more"
              >
                See How It Works
              </Button>
            </div>

            <div className="flex animate-fade-up flex-wrap items-center justify-center gap-x-5 gap-y-2 text-xs text-muted-foreground anim-delay-300 md:text-sm">
              {["No credit card required", "Free plan included", "Deploy in minutes"].map(
                (item) => (
                  <span key={item} className="inline-flex items-center gap-1.5">
                    <Check className="h-3.5 w-3.5 text-emerald-500" />
                    {item}
                  </span>
                ),
              )}
            </div>

            <div className="w-full animate-fade-up pt-6 anim-delay-450 md:pt-10">
              <HeroMockup />
            </div>
          </div>
        </div>
      </section>

      {/* Stats */}
      <section className="border-y border-border/60 bg-muted/30">
        <div className="container grid grid-cols-2 gap-px overflow-hidden px-4 py-10 md:grid-cols-4">
          {stats.map((stat) => (
            <div key={stat.label} className="flex flex-col items-center gap-1 px-4 py-2 text-center">
              <span className="text-gradient-brand font-display text-3xl font-bold md:text-4xl">
                {stat.value}
              </span>
              <span className="text-xs font-medium uppercase tracking-wider text-muted-foreground md:text-sm">
                {stat.label}
              </span>
            </div>
          ))}
        </div>
        <div className="container border-t border-border/60 px-4 py-6">
          <p className="mb-4 text-center text-xs font-medium uppercase tracking-[0.18em] text-muted-foreground/70">
            Ships production stacks you already trust
          </p>
          <div className="flex flex-wrap items-center justify-center gap-2 md:gap-3">
            {["React", "TypeScript", "Node.js", "Express", "PostgreSQL", "Tailwind CSS", "Vite"].map(
              (tech) => (
                <span
                  key={tech}
                  className="rounded-full border border-border/70 bg-background/60 px-3.5 py-1.5 font-mono text-xs text-muted-foreground transition-colors hover:border-primary/40 hover:text-foreground md:text-[13px]"
                >
                  {tech}
                </span>
              ),
            )}
          </div>
        </div>
      </section>

      {/* Features */}
      <section id="features" className="container scroll-mt-20 px-4 py-16 md:py-28">
        <div className="mx-auto mb-12 max-w-2xl space-y-4 text-center md:mb-16">
          <p className="text-sm font-semibold uppercase tracking-widest text-primary">Features</p>
          <h2 className="font-display text-3xl font-bold tracking-tight md:text-5xl">
            A full engineering team, in one agent
          </h2>
          <p className="text-base text-muted-foreground md:text-lg">
            Everything you need to go from a one-line prompt to a deployed product.
          </p>
        </div>
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3 md:gap-6">
          {features.map((feature, index) => (
            <div
              key={feature.title}
              className="card-lift group relative overflow-hidden rounded-xl border border-border bg-card p-6 hover:border-primary/40 hover:shadow-lg hover:shadow-primary/10"
              data-testid={`feature-card-${index}`}
            >
              <div className="pointer-events-none absolute -right-12 -top-12 h-32 w-32 rounded-full bg-primary/0 blur-2xl transition-colors duration-300 group-hover:bg-primary/15" />
              <div className="mb-4 flex h-11 w-11 items-center justify-center rounded-lg border border-primary/20 bg-gradient-to-br from-primary/15 to-fuchsia-500/10 transition-colors duration-300 group-hover:border-primary/40">
                <feature.icon className="h-5 w-5 text-primary" />
              </div>
              <h3 className="mb-2 font-display text-lg font-semibold">{feature.title}</h3>
              <p className="text-sm leading-relaxed text-muted-foreground">{feature.description}</p>
            </div>
          ))}
        </div>
      </section>

      {/* How it works */}
      <section id="docs" className="scroll-mt-20 border-y border-border/60 bg-muted/30">
        <div className="container px-4 py-16 md:py-28">
          <div className="mx-auto mb-12 max-w-2xl space-y-4 text-center md:mb-16">
            <p className="text-sm font-semibold uppercase tracking-widest text-primary">Workflow</p>
            <h2 className="font-display text-3xl font-bold tracking-tight md:text-5xl">
              From prompt to production
            </h2>
          </div>
          <div className="grid grid-cols-1 gap-6 sm:grid-cols-2 lg:grid-cols-4">
            {steps.map((step, index) => (
              <div key={step.title} className="relative" data-testid={`step-card-${index + 1}`}>
                {index < steps.length - 1 && (
                  <div
                    className="absolute left-full top-6 hidden h-px w-6 bg-gradient-to-r from-primary/50 to-border lg:block"
                    aria-hidden="true"
                  />
                )}
                <div className="card-lift flex h-full flex-col rounded-xl border border-border bg-card p-6 hover:border-primary/30 hover:shadow-lg hover:shadow-primary/5">
                  <span className="mb-4 flex h-10 w-10 items-center justify-center rounded-full bg-gradient-to-br from-primary to-fuchsia-500 font-display text-base font-bold text-primary-foreground shadow-md shadow-primary/25">
                    {index + 1}
                  </span>
                  <h3 className="mb-2 font-display text-lg font-semibold">{step.title}</h3>
                  <p className="text-sm leading-relaxed text-muted-foreground">{step.description}</p>
                </div>
              </div>
            ))}
          </div>
        </div>
      </section>

      {/* Capabilities */}
      <section id="capabilities" className="container scroll-mt-20 px-4 py-16 md:py-28">
        <div className="mx-auto mb-12 max-w-2xl space-y-4 text-center md:mb-16">
          <p className="text-sm font-semibold uppercase tracking-widest text-primary">Capabilities</p>
          <h2 className="font-display text-3xl font-bold tracking-tight md:text-5xl">
            Built for serious building
          </h2>
        </div>
        <div className="grid grid-cols-1 gap-4 md:grid-cols-3 md:gap-6">
          {capabilities.map((capability, index) => (
            <div
              key={capability.title}
              className="card-lift rounded-xl border border-border bg-card p-6 hover:border-primary/30 hover:shadow-lg hover:shadow-primary/5"
              data-testid={`capability-card-${index}`}
            >
              <h3 className="mb-4 font-display text-lg font-semibold">{capability.title}</h3>
              <ul className="space-y-3">
                {capability.items.map((item) => (
                  <li key={item} className="flex items-start gap-2.5 text-sm text-muted-foreground">
                    <span className="mt-0.5 flex h-5 w-5 shrink-0 items-center justify-center rounded-full bg-primary/10">
                      <Check className="h-3 w-3 text-primary" />
                    </span>
                    <span className="leading-relaxed">{item}</span>
                  </li>
                ))}
              </ul>
            </div>
          ))}
        </div>
      </section>

      {/* About */}
      <section id="about" className="scroll-mt-20 border-y border-border/60 bg-muted/30">
        <div className="container px-4 py-16 md:py-28">
          <div className="mx-auto grid max-w-5xl grid-cols-1 items-center gap-10 md:grid-cols-2">
            <div className="space-y-4">
              <p className="text-sm font-semibold uppercase tracking-widest text-primary">About</p>
              <h2 className="font-display text-3xl font-bold tracking-tight md:text-4xl">
                Software creation, for everyone
              </h2>
              <p className="leading-relaxed text-muted-foreground">
                InfonexAgent exists to make building software as simple as describing it. Whether
                you're a seasoned engineer or shipping your very first product, the agent handles
                the plumbing so you can focus on the idea.
              </p>
              <p className="leading-relaxed text-muted-foreground">
                Under the hood: a multi-agent AI pipeline, isolated cloud sandboxes, managed
                databases, and production deploy infrastructure — orchestrated for you, invisible
                to you.
              </p>
            </div>
            <div className="space-y-3">
              {[
                { icon: Sparkles, text: "Multi-agent AI pipeline with self-review" },
                { icon: Terminal, text: "Isolated cloud sandboxes for every project" },
                { icon: Database, text: "Managed PostgreSQL with one-click provisioning" },
                { icon: Rocket, text: "Production deploys with custom domains & HTTPS" },
              ].map((item) => (
                <div
                  key={item.text}
                  className="flex items-center gap-4 rounded-xl border border-border bg-card px-5 py-4"
                >
                  <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-lg border border-primary/20 bg-primary/10">
                    <item.icon className="h-5 w-5 text-primary" />
                  </span>
                  <span className="text-sm font-medium">{item.text}</span>
                </div>
              ))}
            </div>
          </div>
        </div>
      </section>

      {/* Security */}
      <section id="security" className="container scroll-mt-20 px-4 py-16 md:py-28">
        <div className="mx-auto mb-12 max-w-2xl space-y-4 text-center md:mb-16">
          <p className="text-sm font-semibold uppercase tracking-widest text-primary">Security</p>
          <h2 className="font-display text-3xl font-bold tracking-tight md:text-5xl">
            Protected at every layer
          </h2>
        </div>
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 md:gap-6">
          {security.map((item) => (
            <div
              key={item.title}
              className="card-lift flex gap-4 rounded-xl border border-border bg-card p-6 hover:border-primary/30 hover:shadow-lg hover:shadow-primary/5"
            >
              <span className="flex h-11 w-11 shrink-0 items-center justify-center rounded-lg border border-primary/20 bg-primary/10">
                <item.icon className="h-5 w-5 text-primary" />
              </span>
              <div>
                <h3 className="mb-1.5 font-display text-lg font-semibold">{item.title}</h3>
                <p className="text-sm leading-relaxed text-muted-foreground">{item.description}</p>
              </div>
            </div>
          ))}
        </div>
      </section>

      {/* CTA */}
      <section className="container px-4 pb-16 md:pb-28">
        <div className="relative overflow-hidden rounded-2xl border border-primary/25 bg-gradient-to-br from-primary/10 via-background to-fuchsia-500/10 px-6 py-14 text-center md:py-20">
          <div
            className="pointer-events-none absolute left-1/2 top-0 h-48 w-96 -translate-x-1/2 animate-glow-pulse rounded-full bg-primary/25 blur-[90px]"
            aria-hidden="true"
          />
          <div
            className="pointer-events-none absolute inset-0 opacity-[0.25] [mask-image:radial-gradient(ellipse_70%_70%_at_50%_50%,black,transparent)]"
            style={{
              backgroundImage:
                "linear-gradient(hsl(var(--border)) 1px, transparent 1px), linear-gradient(90deg, hsl(var(--border)) 1px, transparent 1px)",
              backgroundSize: "48px 48px",
            }}
            aria-hidden="true"
          />
          <div className="relative space-y-6">
            <h2 className="mx-auto max-w-2xl font-display text-3xl font-bold tracking-tight md:text-5xl">
              Your next app is <span className="text-gradient-brand animate-gradient-pan">one prompt away</span>
            </h2>
            <p className="mx-auto max-w-xl text-base text-muted-foreground md:text-lg">
              Join builders shipping real products with InfonexAgent — no setup, no boilerplate,
              no local environment.
            </p>
            <Button
              size="lg"
              className="h-12 px-8 text-base shadow-lg shadow-primary/30 transition-shadow hover:shadow-xl hover:shadow-primary/40"
              onClick={() => setLocation("/login")}
              data-testid="button-get-started-cta"
            >
              <Sparkles className="mr-2 h-5 w-5" />
              Start Building Free
            </Button>
            <p className="text-xs text-muted-foreground/70">
              Free plan included · No credit card required
            </p>
          </div>
        </div>
      </section>

      {/* Footer */}
      <footer className="border-t border-border/60 bg-muted/30">
        <div className="container px-4 py-12">
          <div className="grid grid-cols-2 gap-8 md:grid-cols-4">
            <div className="col-span-2 space-y-3 md:col-span-1">
              <div className="flex items-center gap-2">
                <Logo className="h-7 w-7" />
                <span className="font-display font-semibold">
                  Infonex<span className="text-primary">Agent</span>
                </span>
              </div>
              <p className="max-w-xs text-sm leading-relaxed text-muted-foreground">
                The AI software engineer that plans, codes, tests, and deploys full-stack apps
                from a single prompt.
              </p>
            </div>
            {[
              {
                heading: "Product",
                links: [
                  { label: "Features", action: () => setLocation("/features") },
                  { label: "Capabilities", href: "#capabilities" },
                  { label: "Workflow", href: "#docs" },
                  { label: "Security", href: "#security" },
                ],
              },
              {
                heading: "Resources",
                links: [
                  { label: "Docs", action: () => setLocation("/features") },
                  { label: "About", href: "#about" },
                  { label: "Get Started", action: () => setLocation("/login") },
                ],
              },
              {
                heading: "Legal",
                links: [
                  { label: "Terms of Service", action: () => setLocation("/terms") },
                  { label: "Privacy Policy", action: () => setLocation("/privacy") },
                ],
              },
            ].map((col) => (
              <div key={col.heading}>
                <h4 className="mb-3 text-xs font-semibold uppercase tracking-[0.14em] text-muted-foreground/70">
                  {col.heading}
                </h4>
                <ul className="space-y-2">
                  {col.links.map((link) =>
                    "href" in link && link.href ? (
                      <li key={link.label}>
                        <a
                          href={link.href}
                          className="text-sm text-muted-foreground transition-colors hover:text-foreground"
                        >
                          {link.label}
                        </a>
                      </li>
                    ) : (
                      <li key={link.label}>
                        <button
                          type="button"
                          onClick={"action" in link ? link.action : undefined}
                          className="cursor-pointer text-sm text-muted-foreground transition-colors hover:text-foreground"
                        >
                          {link.label}
                        </button>
                      </li>
                    ),
                  )}
                </ul>
              </div>
            ))}
          </div>
          <div className="mt-10 flex flex-col items-center justify-between gap-3 border-t border-border/60 pt-6 md:flex-row">
            <p className="text-center text-sm text-muted-foreground">
              AI-Powered App Building Platform © {new Date().getFullYear()}
            </p>
            <p className="text-center text-xs text-muted-foreground/70">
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
