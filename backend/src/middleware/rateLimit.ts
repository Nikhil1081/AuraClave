import rateLimit, { ipKeyGenerator, type Options } from "express-rate-limit";
import type { Request } from "express";
import { env } from "../config/env.js";

/**
 * Per-user when signed in, per-IP otherwise, so one NAT cannot lock out a team.
 *
 * ipKeyGenerator normalises an IPv6 address down to its /64 prefix. Using
 * req.ip raw would let an IPv6 client pick a fresh address per request from
 * the block it already has and bypass every limit here.
 */
function keyGenerator(req: Request): string {
  if (req.user) return `u:${String(req.user._id)}`;
  return `ip:${ipKeyGenerator(req.ip ?? "unknown")}`;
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

/**
 * Caption translation runs while someone is speaking, so the hourly AI limit
 * would cut subtitles off mid-lesson. Per minute instead, generous enough for
 * continuous speech and still a ceiling: a client stuck in a loop cannot
 * spend the whole Groq allowance on one meeting.
 */
export const captionLimiter = build({ windowMs: 60_000, limit: 150 });
