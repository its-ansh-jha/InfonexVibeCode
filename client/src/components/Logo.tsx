import { cn } from "@/lib/utils";

/**
 * InfonexAgent brand mark — a thick "C" with a node+connector and two
 * orange squares. The structural strokes use `currentColor` so the mark
 * stays legible in both light and dark themes (set text color on the
 * element), while the two squares always use the brand orange.
 */
export function Logo({
  className,
  title = "InfonexAgent",
}: {
  className?: string;
  title?: string;
}) {
  return (
    <svg
      viewBox="0 0 100 100"
      role="img"
      aria-label={title}
      className={cn("text-foreground", className)}
    >
      <title>{title}</title>
      {/* Thick C */}
      <path
        d="M59 12 H27 A15 15 0 0 0 12 27 V73 A15 15 0 0 0 27 88 H59"
        fill="none"
        stroke="currentColor"
        strokeWidth={19}
        strokeLinecap="round"
        strokeLinejoin="round"
      />
      {/* Node */}
      <circle cx="41" cy="50" r="14" fill="currentColor" />
      {/* Connector neck */}
      <rect x="52" y="45.5" width="21" height="9" rx="4.5" fill="currentColor" />
      {/* Plug / tab */}
      <rect x="70" y="40" width="17" height="20" rx="6" fill="currentColor" />
      {/* Two brand squares */}
      <rect x="69" y="8" width="27" height="27" rx="7" fill="hsl(var(--primary))" />
      <rect x="69" y="65" width="27" height="27" rx="7" fill="hsl(var(--primary))" />
    </svg>
  );
}

export default Logo;
