import { env } from "./env.js";

type Level = "debug" | "info" | "warn" | "error";

const order: Record<Level, number> = { debug: 10, info: 20, warn: 30, error: 40 };
const threshold = order[(process.env.LOG_LEVEL as Level) ?? (env.isProduction ? "info" : "debug")] ?? 20;

/** Keys whose values are never written to logs. */
const REDACT = /^(password|passwordhash|token|accesstoken|refreshtoken|authorization|cookie|secret|apikey|api_key|jwt)$/i;

function scrub(value: unknown, depth = 0): unknown {
  if (depth > 4 || value === null || value === undefined) return value;
  if (Array.isArray(value)) return value.map((item) => scrub(item, depth + 1));
  if (typeof value === "object") {
    const out: Record<string, unknown> = {};
    for (const [key, raw] of Object.entries(value as Record<string, unknown>)) {
      out[key] = REDACT.test(key) ? "[redacted]" : scrub(raw, depth + 1);
    }
    return out;
  }
  return value;
}

function emit(level: Level, message: string, meta?: unknown) {
  if (order[level] < threshold) return;
  const line = {
    ts: new Date().toISOString(),
    level,
    message,
    ...(meta === undefined ? {} : { meta: scrub(meta) })
  };
  const serialized = env.isProduction ? JSON.stringify(line) : `[${level}] ${message}`;
  const target = level === "error" ? console.error : level === "warn" ? console.warn : console.log;
  if (env.isProduction) target(serialized);
  else target(serialized, meta === undefined ? "" : scrub(meta));
}

export const logger = {
  debug: (message: string, meta?: unknown) => emit("debug", message, meta),
  info: (message: string, meta?: unknown) => emit("info", message, meta),
  warn: (message: string, meta?: unknown) => emit("warn", message, meta),
  error: (message: string, meta?: unknown) => emit("error", message, meta)
};
