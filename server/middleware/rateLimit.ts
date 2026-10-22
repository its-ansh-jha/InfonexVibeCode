import rateLimit, { ipKeyGenerator, type Options } from "express-rate-limit";
import type { Request } from "express";

/**
 * Per-user (falling back to per-IP) rate limiting for sensitive endpoints.
 *
 * Limits are intentionally generous: this is a mostly single-user, mobile-first
 * platform, so the goal is to blunt runaway loops / cost-inflation / brute force
 * rather than to throttle normal use. Keyed by the authenticated internal user
 * id when present (set by requireAuth), otherwise by client IP.
 */
function userOrIpKey(req: Request): string {
  if (req.userId) return `user:${req.userId}`;
  // ipKeyGenerator normalizes IPv6 addresses into a stable subnet key.
  return `ip:${ipKeyGenerator(req.ip || "unknown")}`;
}

const shared: Partial<Options> = {
  standardHeaders: true,
  legacyHeaders: false,
  keyGenerator: userOrIpKey,
  message: { error: "Too many requests. Please slow down and try again shortly." },
};

/** AI chat / streaming: expensive model calls. 40 requests per 5 minutes. */
export const aiLimiter = rateLimit({
  ...shared,
  windowMs: 5 * 60 * 1000,
  limit: 40,
});

/** Billing / payments: guard order + credit endpoints. 15 requests per minute. */
export const billingLimiter = rateLimit({
  ...shared,
  windowMs: 60 * 1000,
  limit: 15,
});

/** General fallback for any other sensitive endpoint. 300 requests per minute. */
export const generalApiLimiter = rateLimit({
  ...shared,
  windowMs: 60 * 1000,
  limit: 300,
});
