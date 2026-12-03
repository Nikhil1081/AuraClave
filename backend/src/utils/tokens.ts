import crypto from "crypto";

/** Returns a URL-safe secret and its SHA-256 hash. Only the hash is stored. */
export function createSecretToken(bytes = 32): { token: string; hash: string } {
  const token = crypto.randomBytes(bytes).toString("base64url");
  return { token, hash: hashToken(token) };
}

export function hashToken(token: string): string {
  return crypto.createHash("sha256").update(token).digest("hex");
}

export function randomRoomCode(): string {
  const segment = () => crypto.randomBytes(3).toString("hex");
  return `aura-${segment()}-${segment().slice(0, 4)}`;
}
