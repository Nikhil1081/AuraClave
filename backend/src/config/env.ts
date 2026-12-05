import "dotenv/config";
import crypto from "crypto";

function optional(key: string): string | undefined {
  const value = process.env[key]?.trim();
  return value ? value : undefined;
}

function required(key: string, fallback?: string): string {
  const value = optional(key);
  if (value) return value;
  if (fallback !== undefined) return fallback;
  throw new Error(
    `Missing required environment variable ${key}. Copy .env.example to .env and fill it in.`
  );
}

function num(key: string, fallback: number): number {
  const raw = optional(key);
  if (!raw) return fallback;
  const parsed = Number(raw);
  return Number.isFinite(parsed) ? parsed : fallback;
}

function list(key: string): string[] {
  const raw = optional(key);
  if (!raw) return [];
  return raw
    .split(",")
    .map((item) => item.trim().replace(/\/$/, ""))
    .filter(Boolean);
}

const nodeEnv = optional("NODE_ENV") ?? "development";
const isProduction = nodeEnv === "production";
const isTest = nodeEnv === "test";

/**
 * In production a missing JWT secret is fatal: a per-process random secret
 * silently invalidates every session on each restart and on each extra
 * instance. Outside production we generate one so `npm run dev` works with an
 * empty .env, and we say so loudly.
 */
function resolveSecret(key: string): string {
  const value = optional(key);
  if (value) {
    if (value.length < 32 && isProduction) {
      throw new Error(`${key} must be at least 32 characters in production.`);
    }
    return value;
  }
  if (isProduction) {
    throw new Error(
      `${key} is not set. Set it in your Render environment variables; AuraClave will not start without it in production.`
    );
  }
  const generated = crypto.randomBytes(48).toString("hex");
  // eslint-disable-next-line no-console
  console.warn(
    `[env] ${key} is not set. Generated a temporary development secret. Sessions reset on every restart.`
  );
  return generated;
}

export const env = {
  nodeEnv,
  isProduction,
  isTest,
  isDevelopment: !isProduction && !isTest,
  port: num("PORT", 5000),

  mongoUri: isTest
    ? optional("MONGODB_URI") ?? ""
    : required("MONGODB_URI", isProduction ? undefined : "mongodb://127.0.0.1:27017/auraclave"),

  jwt: {
    accessSecret: resolveSecret("JWT_SECRET"),
    refreshSecret: resolveSecret("JWT_REFRESH_SECRET"),
    accessTtl: optional("JWT_ACCESS_TTL") ?? "15m",
    refreshTtlDays: num("JWT_REFRESH_TTL_DAYS", 30)
  },

  /**
   * Explicit allowlist. `cors({ origin: true })` reflects whatever Origin the
   * caller sends, which with credentials enabled lets any site on the internet
   * make authenticated calls on a signed-in user's behalf.
   */
  frontendUrls: (() => {
    const urls = [...list("FRONTEND_URL"), ...list("FRONTEND_URLS")];
    if (urls.length) return urls;
    if (isProduction) return [];
    return ["http://localhost:5173", "http://127.0.0.1:5173"];
  })(),

  livekit: {
    url: optional("LIVEKIT_URL"),
    apiKey: optional("LIVEKIT_API_KEY"),
    apiSecret: optional("LIVEKIT_API_SECRET"),
    get configured() {
      return Boolean(this.url && this.apiKey && this.apiSecret);
    }
  },

  groq: {
    apiKey: optional("GROQ_API_KEY"),
    model: optional("GROQ_MODEL") ?? "llama-3.3-70b-versatile",
    transcriptionModel: optional("GROQ_TRANSCRIPTION_MODEL") ?? "whisper-large-v3-turbo",
    get configured() {
      return Boolean(this.apiKey);
    }
  },

  cloudinary: {
    cloudName: optional("CLOUDINARY_CLOUD_NAME"),
    apiKey: optional("CLOUDINARY_API_KEY"),
    apiSecret: optional("CLOUDINARY_API_SECRET"),
    get configured() {
      return Boolean(this.cloudName && this.apiKey && this.apiSecret);
    }
  },

  /**
   * Where this API is reachable from the public internet. Google redirects the
   * browser back here after consent, and the value has to match the authorised
   * redirect URI in the Cloud Console character for character.
   */
  publicApiUrl: (optional("PUBLIC_API_URL") ?? `http://localhost:${num("PORT", 5000)}`).replace(/\/$/, ""),

  google: {
    clientId: optional("GOOGLE_CLIENT_ID"),
    clientSecret: optional("GOOGLE_CLIENT_SECRET"),
    get redirectUri(): string {
      return optional("GOOGLE_REDIRECT_URI") ?? `${env.publicApiUrl}/api/v1/integrations/google/callback`;
    },
    /**
     * Key for encrypting stored Google refresh tokens at rest.
     *
     * Derived from JWT_SECRET by default so there is no extra variable to set,
     * but separated by HKDF so the two never share key material. Set
     * GOOGLE_TOKEN_KEY explicitly to decouple them — otherwise rotating
     * JWT_SECRET makes stored Google tokens undecryptable and everyone has to
     * reconnect their account, which is recoverable but worth knowing.
     */
    get tokenKey(): Buffer {
      const explicit = optional("GOOGLE_TOKEN_KEY");
      if (explicit) return crypto.createHash("sha256").update(explicit).digest();
      // hkdfSync returns an ArrayBuffer; the cipher wants a Buffer view of it.
      return Buffer.from(crypto.hkdfSync("sha256", env.jwt.accessSecret, "auraclave.google", "token-encryption", 32));
    },
    get configured() {
      return Boolean(this.clientId && this.clientSecret);
    }
  },

  smtp: {
    host: optional("SMTP_HOST"),
    port: num("SMTP_PORT", 587),
    user: optional("SMTP_USER"),
    pass: optional("SMTP_PASS"),
    from: optional("SMTP_FROM") ?? "AuraClave <no-reply@auraclave.app>",
    get configured() {
      return Boolean(this.host && this.user && this.pass);
    }
  },

  mfa: {
    /**
     * A key of its own, so the TOTP secrets are not tied to the JWT secret.
     * Rotating JWT_SECRET then does not invalidate everyone's second factor,
     * and a leak of one does not hand over the other. Falls back to a derived
     * key so an existing deploy keeps working until this is set.
     */
    encryptionKey: optional("MFA_ENCRYPTION_KEY"),
    get configured() {
      return Boolean(this.encryptionKey);
    }
  },

  platformAdmin: {
    /**
     * Platform administrators are named here, not flagged in the database.
     * A row in Mongo can be edited by anyone who reaches the database; this
     * list can only be changed by someone who can already deploy. It also
     * means revoking access is a config change, not a migration.
     */
    emails: (optional("PLATFORM_ADMIN_EMAILS") ?? "")
      .split(",")
      .map((entry) => entry.trim().toLowerCase())
      .filter(Boolean),
    get configured() {
      return this.emails.length > 0;
    }
  },

  limits: {
    maxUploadBytes: num("MAX_UPLOAD_BYTES", 10 * 1024 * 1024),
    aiRequestsPerHour: num("AI_REQUESTS_PER_HOUR", 60),
    aiMaxInputChars: num("AI_MAX_INPUT_CHARS", 60000)
  }
};

export type Env = typeof env;
