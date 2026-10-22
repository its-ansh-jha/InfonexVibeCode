import type { Request, Response, NextFunction } from "express";
import { clerkClient, getAuth } from "@clerk/express";
import { storage } from "../storage";

declare global {
  namespace Express {
    interface Request {
      // Internal users.id (kept stable across Firebase -> Clerk migration).
      userId?: string;
      // Raw Clerk user id, if you need it.
      clerkUserId?: string;
    }
  }
}

async function resolveUserFromClerk(clerkUserId: string) {
  // Try existing mapping first.
  const linked = await storage.getUserByClerkId(clerkUserId);
  if (linked) return linked;

  // First sign-in — fetch profile from Clerk and either link an existing
  // (Firebase) row by email, or create a new one keyed to the Clerk ID.
  const clerkUser = await clerkClient.users.getUser(clerkUserId);
  const email =
    clerkUser.primaryEmailAddress?.emailAddress ??
    clerkUser.emailAddresses[0]?.emailAddress ??
    null;

  if (!email) {
    throw new Error("Clerk user has no email address");
  }

  const displayName =
    [clerkUser.firstName, clerkUser.lastName].filter(Boolean).join(" ") ||
    clerkUser.username ||
    email.split("@")[0];

  return storage.upsertClerkUser({
    clerkId: clerkUserId,
    email,
    displayName,
    photoURL: clerkUser.imageUrl ?? null,
  });
}

export async function requireAuth(req: Request, res: Response, next: NextFunction) {
  try {
    const { userId: clerkUserId } = getAuth(req);
    if (!clerkUserId) {
      return res.status(401).json({ error: "Unauthorized: not signed in" });
    }

    const user = await resolveUserFromClerk(clerkUserId);
    req.userId = user.id;
    req.clerkUserId = clerkUserId;
    next();
  } catch (error) {
    console.error("Auth middleware error:", error);
    return res.status(401).json({ error: "Unauthorized" });
  }
}

export async function optionalAuth(req: Request, _res: Response, next: NextFunction) {
  try {
    const { userId: clerkUserId } = getAuth(req);
    if (clerkUserId) {
      try {
        const user = await resolveUserFromClerk(clerkUserId);
        req.userId = user.id;
        req.clerkUserId = clerkUserId;
      } catch (err) {
        console.warn("optionalAuth resolve failed:", err);
      }
    }
  } catch {
    // ignore; continue unauthenticated
  }
  next();
}
