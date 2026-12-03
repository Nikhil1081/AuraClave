import rateLimit, { type Options } from "express-rate-limit";
import type { Request } from "express";
import { env } from "../config/env.js";

/** Per-user when signed in, per-IP otherwise, so one NAT cannot lock out a team. */
function keyGenerator(req: Request): string {
  return req.user ? `u:${String(req.user._id)}` : `ip:${req.ip ?? "unknown"}`;
}

function build(options: Partial<Options> & { windowMs: number; limit: number }) {
  return rateLimit({
    standardHeaders: "draft-7",
    legacyHeaders: false,
    keyGenerator,
    // Limits exist to protect the service, not to make tests flaky.
    skip: () => env.isTest,
    handler: (_req, res) => {
      res.status(429).json({
        error: { code: "rate_limited", message: "Too many requests. Please wait a moment and try again." }
      });
    },
    ...options
  });
}

/** Blanket limit for the whole API. */
export const generalLimiter = build({ windowMs: 60_000, limit: 300 });

/** Credential endpoints: strict, and failures count double by only counting failures. */
export const authLimiter = build({
  windowMs: 15 * 60_000,
  limit: 10,
  skipSuccessfulRequests: true
});

export const passwordResetLimiter = build({ windowMs: 60 * 60_000, limit: 5 });

/** AI calls cost money and quota, so they get their own budget. */
export const aiLimiter = build({ windowMs: 60 * 60_000, limit: env.limits.aiRequestsPerHour });

export const uploadLimiter = build({ windowMs: 60_000, limit: 30 });

export const writeLimiter = build({ windowMs: 60_000, limit: 120 });
