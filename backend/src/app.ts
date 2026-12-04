import express, { type Express, type Request, type Response } from "express";
import cookieParser from "cookie-parser";
import { env } from "./config/env.js";
import { databaseStatus } from "./config/db.js";
import { corsMiddleware, helmetMiddleware } from "./middleware/security.js";
import { sanitizeRequest } from "./middleware/sanitize.js";
import { generalLimiter } from "./middleware/rateLimit.js";
import { errorHandler, notFoundHandler } from "./middleware/error.js";
import { asyncHandler } from "./utils/asyncHandler.js";
import { isLiveKitConfigured } from "./services/livekit.service.js";
import { isGroqConfigured } from "./services/groq.service.js";
import { isConfigured as isGoogleConfigured } from "./services/google.service.js";
import { isStorageConfigured } from "./services/cloudinary.service.js";
import { isEmailConfigured } from "./services/email.service.js";
import { livekitWebhook } from "./controllers/webhook.controller.js";
import apiRoutes from "./routes/index.js";

export function createApp(): Express {
  const app = express();

  // Render terminates TLS at its proxy, so req.ip and secure-cookie handling
  // need the forwarded headers to be trusted.
  app.set("trust proxy", 1);
  app.disable("x-powered-by");

  app.use(helmetMiddleware());
  app.use(corsMiddleware());

  // Mounted before express.json: webhook signature verification needs the
  // exact bytes LiveKit signed.
  app.post("/api/v1/webhooks/livekit", express.text({ type: "*/*", limit: "1mb" }), asyncHandler(livekitWebhook));

  app.use(express.json({ limit: "12mb" }));
  app.use(express.urlencoded({ extended: true, limit: "2mb" }));
  app.use(cookieParser());
  app.use(sanitizeRequest);
  app.use(generalLimiter);

  app.get("/", (_req: Request, res: Response) => {
    res.json({
      service: "AuraClave API",
      version: "2.0.0",
      status: "ok",
      docs: "/api/v1",
      timestamp: new Date().toISOString()
    });
  });

  /**
   * Reports what actually works rather than a flat "healthy". The database is
   * the only hard dependency; an unconfigured integration is degraded, not down.
   */
  app.get("/health", (_req: Request, res: Response) => {
    const database = databaseStatus();
    const integrations = {
      livekit: isLiveKitConfigured(),
      groq: isGroqConfigured(),
      cloudinary: isStorageConfigured(),
      email: isEmailConfigured(),
      google: isGoogleConfigured()
    };

    const healthy = database === "connected";
    const degraded = healthy && Object.values(integrations).some((configured) => !configured);

    res.status(healthy ? 200 : 503).json({
      status: healthy ? (degraded ? "degraded" : "healthy") : "unhealthy",
      database,
      integrations,
      uptimeSeconds: Math.round(process.uptime()),
      environment: env.nodeEnv,
      timestamp: new Date().toISOString()
    });
  });

  app.use("/api/v1", apiRoutes);

  app.use(notFoundHandler);
  app.use(errorHandler);

  return app;
}
