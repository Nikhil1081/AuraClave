import crypto from "crypto";

/**
 * Authenticated encryption for third-party credentials held at rest.
 *
 * A refresh token from Google is a long-lived credential: anyone holding one
 * can mint access tokens for that person's calendar and files until it is
 * revoked. Session refresh tokens elsewhere in this codebase are stored as
 * SHA-256 hashes, because we only ever need to recognise one. These we have to
 * be able to read back, so they are encrypted rather than hashed.
 *
 * AES-256-GCM, with a random 12-byte nonce per message and the authentication
 * tag kept alongside. The output is `v1.<iv>.<tag>.<ciphertext>`, all base64url,
 * with the version prefix so the scheme can change later without guesswork
 * about what the stored bytes mean.
 */
const VERSION = "v1";
const IV_BYTES = 12;

export function seal(plaintext: string, key: Buffer): string {
  const iv = crypto.randomBytes(IV_BYTES);
  const cipher = crypto.createCipheriv("aes-256-gcm", key, iv);
  const ciphertext = Buffer.concat([cipher.update(plaintext, "utf8"), cipher.final()]);
  const tag = cipher.getAuthTag();
  return [VERSION, iv.toString("base64url"), tag.toString("base64url"), ciphertext.toString("base64url")].join(".");
}

/**
 * Returns null rather than throwing when the value cannot be read: the usual
 * cause is a rotated key, and the right response to that is to ask the person
 * to reconnect their account, not to fail the whole request.
 */
export function open(sealed: string, key: Buffer): string | null {
  try {
    const [version, iv, tag, ciphertext] = sealed.split(".");
    if (version !== VERSION || !iv || !tag || !ciphertext) return null;

    const decipher = crypto.createDecipheriv("aes-256-gcm", key, Buffer.from(iv, "base64url"));
    decipher.setAuthTag(Buffer.from(tag, "base64url"));
    return Buffer.concat([decipher.update(Buffer.from(ciphertext, "base64url")), decipher.final()]).toString("utf8");
  } catch {
    return null;
  }
}
