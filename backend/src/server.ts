import http from "http";
import { createApp } from "./app.js";
import { env } from "./config/env.js";
import { logger } from "./config/logger.js";
import { connectDatabase, disconnectDatabase } from "./config/db.js";
import { createSocketServer } from "./sockets/index.js";
import { startScheduledJobs, stopScheduledJobs } from "./jobs/index.js";
import { isLiveKitConfigured } from "./services/livekit.service.js";
import { isGroqConfigured } from "./services/groq.service.js";
import { isConfigured as isGoogleConfigured } from "./services/google.service.js";
import { isStorageConfigured } from "./services/cloudinary.service.js";
import { isEmailConfigured } from "./services/email.service.js";

async function main() {
  // Fail fast on a missing database rather than serving 500s on every request.
  await connectDatabase();

  const app = createApp();
  const server = http.createServer(app);
  const io = createSocketServer(server);

  startScheduledJobs();

  server.listen(env.port, () => {
    logger.info("AuraClave API listening", {
      port: env.port,
      environment: env.nodeEnv,
      allowedOrigins: env.frontendUrls,
      integrations: {
        livekit: isLiveKitConfigured(),
        groq: isGroqConfigured(),
        cloudinary: isStorageConfigured(),
        email: isEmailConfigured(),
        google: isGoogleConfigured()
      }
    });

    for (const [name, configured] of Object.entries({
      LiveKit: isLiveKitConfigured(),
      Groq: isGroqConfigured(),
      Cloudinary: isStorageConfigured(),
      SMTP: isEmailConfigured()
    })) {
      if (!configured) {
        logger.warn(`${name} is not configured; related features will report themselves unavailable.`);
      }
    }
  });

  async function shutdown(signal: string) {
    logger.info("Shutting down", { signal });
    stopScheduledJobs();

    // Close sockets first so clients get a clean disconnect and can reconnect
    // to a healthy instance, then drain HTTP, then release Mongo.
    await new Promise<void>((resolve) => io.close(() => resolve()));
    await new Promise<void>((resolve) => server.close(() => resolve()));
    await disconnectDatabase();
    process.exit(0);
  }

  for (const signal of ["SIGINT", "SIGTERM"] as const) {
    process.on(signal, () => void shutdown(signal));
  }

  process.on("unhandledRejection", (reason) => {
    logger.error("Unhandled promise rejection", { reason: String(reason) });
  });

  process.on("uncaughtException", (error) => {
    logger.error("Uncaught exception", { message: error.message, stack: error.stack });
    // An uncaught exception leaves the process in an unknown state; let the
    // platform restart it rather than continuing to serve requests.
    process.exit(1);
  });
}

main().catch((error) => {
  logger.error("Failed to start AuraClave API", {
    message: error instanceof Error ? error.message : String(error)
  });
  process.exit(1);
});
