import type { NextFunction, Request, Response } from "express";
import { env } from "../config/env.js";
import { ApiError } from "../utils/apiError.js";

/**
 * Platform administration is operator access, not a workspace role. It reaches
 * across every organisation on the instance, so it is deliberately awkward to
 * obtain: an address must appear in PLATFORM_ADMIN_EMAILS, which only someone
 * who can deploy is able to change. Nobody can grant it to themselves from
 * inside the product, and no workspace role implies it.
 *
 * This module imports no models on purpose. The gate is the most
 * security-sensitive code here and has to be testable on its own, without
 * dragging Mongoose in behind it.
 */
export function isPlatformAdmin(email: string | undefined | null): boolean {
  if (!email) return false;
  const normalised = email.trim().toLowerCase();
  if (!normalised) return false;
  return env.platformAdmin.emails.includes(normalised);
}

export function requirePlatformAdmin(req: Request, _res: Response, next: NextFunction) {
  // requireAuth has already run and rejected anyone unauthenticated.
  if (!isPlatformAdmin(req.user?.email)) {
    // 404 rather than 403: a 403 confirms the console exists to someone who
    // should not know it does.
    return next(ApiError.notFound("Not found."));
  }
  return next();
}
