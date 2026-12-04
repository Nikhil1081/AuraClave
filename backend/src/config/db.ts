import mongoose from "mongoose";
import { env } from "./env.js";
import { logger } from "./logger.js";

mongoose.set("strictQuery", true);

let connecting: Promise<typeof mongoose> | null = null;

export async function connectDatabase(uri: string = env.mongoUri): Promise<typeof mongoose> {
  if (mongoose.connection.readyState === 1) return mongoose;
  if (connecting) return connecting;
  if (!uri) throw new Error("MONGODB_URI is empty; cannot connect to MongoDB.");

  connecting = mongoose
    .connect(uri, {
      serverSelectionTimeoutMS: 10000,
      maxPoolSize: 20,
      minPoolSize: 2,
      retryWrites: true
    })
    .then((connection) => {
      logger.info("MongoDB connected", { host: connection.connection.host, db: connection.connection.name });
      return connection;
    })
    .catch((error) => {
      connecting = null;
      throw error;
    });

  return connecting;
}

export async function disconnectDatabase(): Promise<void> {
  connecting = null;
  if (mongoose.connection.readyState !== 0) {
    await mongoose.disconnect();
    logger.info("MongoDB disconnected");
  }
}

export type DatabaseStatus = "connected" | "connecting" | "disconnected" | "disconnecting";

export function databaseStatus(): DatabaseStatus {
  const states: Record<number, DatabaseStatus> = {
    0: "disconnected",
    1: "connected",
    2: "connecting",
    3: "disconnecting"
  };
  return states[mongoose.connection.readyState] ?? "disconnected";
}

mongoose.connection.on("error", (error) => logger.error("MongoDB connection error", { error: String(error) }));
mongoose.connection.on("disconnected", () => logger.warn("MongoDB disconnected"));
