/**
 * Shared Clerk appearance config, kept in sync with the design tokens in
 * `index.css`. Clerk renders in an isolated tree, so the CSS variables don't
 * reach it — we mirror the light/dark palettes here and re-resolve whenever
 * the app theme toggles.
 */
export function getClerkAppearance(theme: "light" | "dark") {
  const dark = theme === "dark";

  return {
    variables: {
      colorPrimary: dark ? "hsl(259, 100%, 68%)" : "hsl(263, 92%, 56%)",
      colorBackground: dark ? "hsl(254, 12%, 7%)" : "hsl(220, 13%, 97%)",
      colorInputBackground: dark ? "hsl(254, 12%, 11%)" : "hsl(0, 0%, 100%)",
      colorText: dark ? "hsl(250, 12%, 96%)" : "hsl(220, 13%, 9%)",
      colorTextSecondary: dark ? "hsl(250, 10%, 64%)" : "hsl(220, 13%, 40%)",
      colorInputText: dark ? "hsl(250, 12%, 96%)" : "hsl(220, 13%, 9%)",
      colorNeutral: dark ? "hsl(250, 12%, 96%)" : "hsl(220, 13%, 9%)",
      colorDanger: dark ? "hsl(0, 84%, 62%)" : "hsl(0, 84%, 60%)",
      colorSuccess: dark ? "hsl(142, 76%, 50%)" : "hsl(142, 76%, 36%)",
      fontFamily: "Inter, sans-serif",
      borderRadius: "0.5rem",
    },
    elements: {
      rootBox: "w-full",
      card: "bg-card border border-border/70 shadow-xl rounded-2xl",
      headerTitle: "hidden",
      headerSubtitle: "hidden",
      socialButtonsBlockButton:
        "border border-border/70 bg-background/40 hover:bg-accent/40 text-foreground transition-colors",
      socialButtonsBlockButtonText: "font-medium text-[13.5px]",
      dividerLine: "bg-border/60",
      dividerText: "text-[10.5px] uppercase tracking-[0.14em] text-muted-foreground/70",
      formFieldLabel: "text-[12.5px] font-medium text-muted-foreground",
      formFieldInput:
        "bg-background/40 border border-border/70 text-foreground placeholder:text-muted-foreground/50",
      formButtonPrimary:
        "bg-primary hover:bg-primary/90 text-primary-foreground shadow-md shadow-primary/25 ring-1 ring-white/10 font-medium text-[13.5px]",
      footerAction: "text-[12px]",
      footerActionText: "text-muted-foreground",
      footerActionLink: "text-primary hover:text-primary/80 font-medium",
      identityPreviewText: "text-foreground",
      identityPreviewEditButton: "text-primary",
      formResendCodeLink: "text-primary hover:text-primary/80",
    },
  };
}
