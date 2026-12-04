import cors, { type CorsOptions } from "cors";
import helmet from "helmet";
import type { RequestHandler } from "express";
import { env } from "../config/env.js";
import { logger } from "../config/logger.js";

/**
 * An explicit allowlist. The previous `cors({ origin: true })` reflected any
 * Origin back with credentials enabled, which let any site on the internet
 * call this API using a signed-in user's token.
 */
export function corsMiddleware(): RequestHandler {
  const allowed = new Set(env.frontendUrls);
  if (!allowed.size) {
    logger.warn(
      "No FRONTEND_URL configured. Browser requests will be refused; set FRONTEND_URL to your frontend origin."
    );
  }

  const options: CorsOptions = {
    credentials: true,
    methods: ["GET", "POST", "PATCH", "PUT", "DELETE", "OPTIONS"],
    allowedHeaders: ["Content-Type", "Authorization", "X-Requested-With"],
    exposedHeaders: ["RateLimit", "RateLimit-Policy"],
    maxAge: 86400,
    origin(origin, callback) {
      // No Origin header: server-to-server, curl, health checks, mobile apps.
      if (!origin) return callback(null, true);
      const normalized = origin.replace(/\/$/, "");
      if (allowed.has(normalized)) return callback(null, true);
      logger.warn("Blocked cross-origin request", { origin });
      callback(null, false);
    }
  };

  return cors(options);
}

export function helmetMiddleware(): RequestHandler {
  return helmet({
    // The API serves JSON only; a CSP here would constrain nothing useful.
    contentSecurityPolicy: false,
    crossOriginResourcePolicy: { policy: "cross-origin" },
    crossOriginEmbedderPolicy: false,
    referrerPolicy: { policy: "strict-origin-when-cross-origin" },
    hsts: env.isProduction ? { maxAge: 31_536_000, includeSubDomains: true } : false
  });
}
