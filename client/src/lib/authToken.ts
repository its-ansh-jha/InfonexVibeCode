// Shared Clerk-token helper for imperative code outside React components.
// ClerkProvider installs a global `window.Clerk` singleton once it loads.

declare global {
  interface Window {
    Clerk?: {
      loaded?: boolean;
      session?: {
        getToken: (opts?: { template?: string }) => Promise<string | null>;
      } | null;
    };
  }
}

async function waitForClerk(timeoutMs = 2500): Promise<Window["Clerk"] | undefined> {
  if (typeof window === "undefined") return undefined;
  if (window.Clerk?.loaded) return window.Clerk;
  const start = Date.now();
  return new Promise((resolve) => {
    const iv = setInterval(() => {
      if (window.Clerk?.loaded) {
        clearInterval(iv);
        resolve(window.Clerk);
      } else if (Date.now() - start > timeoutMs) {
        clearInterval(iv);
        resolve(window.Clerk);
      }
    }, 50);
  });
}

export async function getAuthToken(): Promise<string | null> {
  const clerk = await waitForClerk();
  if (!clerk) return null;
  try {
    return (await clerk.session?.getToken()) ?? null;
  } catch (err) {
    console.warn("getAuthToken failed:", err);
    return null;
  }
}
