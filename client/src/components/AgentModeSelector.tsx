import { Lock, Sparkles } from "lucide-react";
import { cn } from "@/lib/utils";

export type AgentMode = "lite" | "economy" | "power";
export type EffortLevel = "low" | "medium" | "high" | "max";

type ModeDetails = {
  label: string;
  description: string;
  dots: boolean[];
  pro?: boolean;
  model: string;
  effortLevels: EffortLevel[];
  defaultEffort: EffortLevel;
};

const MODE_DETAILS: Record<AgentMode, ModeDetails> = {
  lite: {
    label: "Lite",
    description: "GPT-4o Mini for quick edits and iterations. Best for small changes and visual tweaks.",
    dots: [false, false, false, false, false, false, true, false, false],
    model: "GPT-4o Mini",
    effortLevels: ["low", "medium"],
    defaultEffort: "medium",
  },
  economy: {
    label: "Economy",
    description: "Claude Sonnet for balanced performance and resource usage. Ideal for standard development tasks.",
    dots: [true, true, true, true, true, true, true, true, true],
    model: "Claude Sonnet",
    effortLevels: ["low", "medium", "high"],
    defaultEffort: "medium",
  },
  power: {
    label: "Power",
    description: "GPT-4o for complex reasoning and large-scale refactoring.",
    dots: [true, true, true, true, true, true, true, true, true],
    pro: true,
    model: "GPT-4o",
    effortLevels: ["low", "medium", "high", "max"],
    defaultEffort: "high",
  },
};

function ModeDots({ mode, active }: { mode: AgentMode; active: boolean }) {
  const details = MODE_DETAILS[mode];
  return (
    <div className="grid shrink-0 grid-cols-3 gap-[1.5px]">
      {details.dots.map((on, index) => (
        <span
          key={index}
          className={cn(
            "h-[2.5px] w-[2.5px] rounded-full transition-colors",
            on ? "bg-foreground" : "bg-muted-foreground/60",
            !active && "opacity-80",
          )}
        />
      ))}
    </div>
  );
}

export function AgentModeSelector({
  mode,
  onModeChange,
  isFree,
  effortLevel,
  onEffortChange,
}: {
  mode: AgentMode;
  onModeChange: (mode: AgentMode) => void;
  isFree: boolean;
  effortLevel: EffortLevel;
  onEffortChange: (effort: EffortLevel) => void;
}) {
  const selected = MODE_DETAILS[mode];

  return (
    <div className="space-y-2">
      <div className="rounded-2xl border border-border bg-card p-3 shadow-sm">
        <div className="mb-2 text-[12px] font-medium text-muted-foreground">Agent modes</div>

        {/* Segmented pill */}
        <div className="mb-2.5 flex items-stretch gap-1 rounded-xl bg-muted/70 p-1">
          {(["lite", "economy", "power"] as AgentMode[]).map((item) => {
            const active = mode === item;
            const locked = isFree && item !== "lite";
            const details = MODE_DETAILS[item];
            return (
              <button
                key={item}
                type="button"
                onClick={() => {
                  if (!locked) onModeChange(item);
                }}
                disabled={locked}
                className={cn(
                  "flex flex-1 min-w-0 items-center justify-center gap-1.5 rounded-lg px-2 py-1.5 text-[13px] font-medium transition-all focus:outline-none focus-visible:ring-2 focus-visible:ring-primary/40",
                  active
                    ? "bg-background text-foreground shadow-sm ring-1 ring-border/60"
                    : "text-muted-foreground hover:text-foreground",
                  locked && "cursor-not-allowed opacity-55 hover:text-muted-foreground",
                )}
                data-testid={`button-mode-${item}`}
              >
                {locked ? (
                  <Lock className="h-3 w-3 shrink-0" />
                ) : (
                  <ModeDots mode={item} active={active} />
                )}
                <span className="truncate">{details.label}</span>
                {details.pro && (
                  <span className="ml-0.5 inline-flex shrink-0 items-center gap-0.5 rounded-full bg-primary/12 px-1.5 py-[1px] text-[10px] font-medium text-primary">
                    <Sparkles className="h-2.5 w-2.5" />
                    <span>Pro</span>
                  </span>
                )}
              </button>
            );
          })}
        </div>

        <p
          className="text-[13px] leading-snug text-foreground"
          data-testid="text-mode-description"
        >
          {selected.description}
        </p>
      </div>

      {isFree && (
        <div className="rounded-md border border-border bg-muted/30 px-3 py-2 text-[11px] text-muted-foreground">
          Economy and Power modes require a paid plan.
        </div>
      )}

      <div className="rounded-xl border border-border bg-card px-3 py-2">
        <div className="mb-2 flex items-center justify-between">
          <div className="text-[13px] font-medium">Reasoning Effort</div>
          <div className="text-[11px] text-muted-foreground">{selected.model}</div>
        </div>
        <div className="flex flex-wrap gap-1.5">
          {selected.effortLevels.map((effort) => (
            <button
              key={effort}
              onClick={() => onEffortChange(effort)}
              className={cn(
                "rounded-md px-2.5 py-1 text-[12px] font-medium transition-all",
                effortLevel === effort
                  ? "bg-primary text-primary-foreground"
                  : "bg-muted text-muted-foreground hover:bg-muted hover:text-foreground",
              )}
              data-testid={`button-effort-${effort}`}
            >
              {effort.charAt(0).toUpperCase() + effort.slice(1)}
            </button>
          ))}
        </div>
      </div>
    </div>
  );
}
