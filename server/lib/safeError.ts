/**
 * Error sanitization for handlers that touch secrets (decrypted GitHub tokens,
 * project .env values). Third-party clients (octokit, fetch) sometimes embed the
 * credential in an error message / request URL — echoing raw `error.message`
 * straight back to the client or the logs can leak it.
 *
 * Use `sanitizeError` to produce a client-safe string, and `logSafeError` to log
 * a redacted version server-side.
 */

// Redact obvious credential shapes: GitHub PATs, bearer tokens, and
// `x-access-token:<secret>@` / `://<secret>@` embeddings in URLs.
function redactSecrets(text: string): string {
  return text
    .replace(/gh[pousr]_[A-Za-z0-9]{20,}/g, "gh?_[redacted]")
    .replace(/github_pat_[A-Za-z0-9_]{20,}/g, "github_pat_[redacted]")
    .replace(/(bearer\s+)[A-Za-z0-9._\-]+/gi, "$1[redacted]")
    .replace(/(https?:\/\/)[^/@\s]+@/gi, "$1[redacted]@");
}

/**
 * Returns a message safe to send to the client. In production this is a generic
 * fallback (so internal details / paths / stack fragments never leak); in
 * development it's the redacted real message to keep debugging useful.
 */
export function sanitizeError(error: unknown, fallback = "Something went wrong"): string {
  const raw = error instanceof Error ? error.message : String(error ?? "");
  const redacted = redactSecrets(raw);
  if (process.env.NODE_ENV === "production") {
    return fallback;
  }
  return redacted || fallback;
}

/** Log an error server-side with any credential material redacted. */
export function logSafeError(context: string, error: unknown): void {
  const raw = error instanceof Error ? (error.stack || error.message) : String(error ?? "");
  console.error(`[${context}] ${redactSecrets(raw)}`);
}
