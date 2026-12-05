import crypto from "node:crypto";
import bcrypt from "bcryptjs";
import { Secret, TOTP } from "otpauth";
import { env } from "../config/env.js";
import { open, seal } from "../utils/secretBox.js";

/**
 * Time-based one-time passwords, as RFC 6238.
 *
 * The shared secret is sealed before it is stored, with the same AES-256-GCM
 * helper the Google tokens use. A database dump on its own therefore does not
 * let anyone mint codes.
 *
 * Backup codes are bcrypt hashed, exactly like passwords, because that is what
 * they are: each one is a credential that bypasses the second factor.
 */

const ISSUER = "AuraClave";
/**
 * One step either side of now. Clocks drift and people start typing a code
 * near the end of its window; zero tolerance produces support tickets, and a
 * wider window weakens the factor for no real gain.
 */
const WINDOW = 1;
const BACKUP_CODE_COUNT = 10;

function key(): Buffer {
  // A dedicated key when one is set, so rotating JWT_SECRET does not lock
  // everyone out of their own second factor, and a leak of one secret does
  // not hand over the other. Derived from JWT only as a fallback.
  const material = env.mfa.encryptionKey ?? env.jwt.accessSecret;
  const info = env.mfa.encryptionKey ? "totp-secret-encryption-v2" : "totp-secret-encryption";
  return Buffer.from(crypto.hkdfSync("sha256", material, "auraclave.mfa", info, 32));
}

function totpFor(secretBase32: string, label: string): TOTP {
  return new TOTP({
    issuer: ISSUER,
    label,
    algorithm: "SHA1",
    digits: 6,
    period: 30,
    secret: Secret.fromBase32(secretBase32)
  });
}

export interface Enrolment {
  /** Sealed; store this, never the plain secret. */
  sealedSecret: string;
  /** Shown once, so the person can type it in if they cannot scan. */
  secret: string;
  /** otpauth:// URI for the QR code. */
  uri: string;
}

export function beginEnrolment(email: string): Enrolment {
  const secret = new Secret({ size: 20 });
  const totp = totpFor(secret.base32, email);
  return { sealedSecret: seal(secret.base32, key()), secret: secret.base32, uri: totp.toString() };
}

/**
 * Returns false rather than throwing on a secret that will not open, so a
 * corrupt or re-keyed record fails closed instead of 500ing.
 */
export function verifyCode(sealedSecret: string, email: string, code: string): boolean {
  const cleaned = code.replace(/\s+/g, "");
  if (!/^\d{6}$/.test(cleaned)) return false;

  const secret = open(sealedSecret, key());
  if (!secret) return false;

  const delta = totpFor(secret, email).validate({ token: cleaned, window: WINDOW });
  return delta !== null;
}

export function generateBackupCodes(): { codes: string[]; hashes: string[] } {
  const codes: string[] = [];
  for (let index = 0; index < BACKUP_CODE_COUNT; index += 1) {
    // 10 hex characters, grouped for legibility. Crypto-random, never Math.random.
    const raw = crypto.randomBytes(5).toString("hex");
    codes.push(`${raw.slice(0, 5)}-${raw.slice(5)}`);
  }
  const hashes = codes.map((entry) => bcrypt.hashSync(entry.replace("-", ""), 10));
  return { codes, hashes };
}

/**
 * Checks a backup code and reports which hash it matched, so the caller can
 * remove exactly that one. A backup code works once.
 */
export async function consumeBackupCode(
  hashes: string[],
  candidate: string
): Promise<{ matched: boolean; remaining: string[] }> {
  const cleaned = candidate.replace(/[\s-]/g, "").toLowerCase();
  if (!cleaned) return { matched: false, remaining: hashes };

  for (const hash of hashes) {
    // Sequential on purpose: ten bcrypt comparisons at cost 10 is a few
    // hundred milliseconds, and the login route is rate limited.
    if (await bcrypt.compare(cleaned, hash)) {
      return { matched: true, remaining: hashes.filter((entry) => entry !== hash) };
    }
  }
  return { matched: false, remaining: hashes };
}
