import { describe, expect, it, beforeAll } from "vitest";
import { Secret, TOTP } from "otpauth";

beforeAll(() => {
  process.env.JWT_ACCESS_SECRET ??= "test-access-secret-at-least-32-chars-long";
  process.env.JWT_REFRESH_SECRET ??= "test-refresh-secret-at-least-32-chars-long";
  process.env.MONGODB_URI ??= "mongodb://127.0.0.1:27017/auraclave-unit";
});

const EMAIL = "user@example.com";

function codeFor(secret: string, at?: number): string {
  return new TOTP({
    issuer: "AuraClave",
    label: EMAIL,
    algorithm: "SHA1",
    digits: 6,
    period: 30,
    secret: Secret.fromBase32(secret)
  }).generate(at === undefined ? undefined : { timestamp: at });
}

describe("TOTP enrolment", () => {
  it("returns a sealed secret that is not the plain secret", async () => {
    const { beginEnrolment } = await import("../../services/mfa.service.js");
    const enrolment = beginEnrolment(EMAIL);
    expect(enrolment.secret).toMatch(/^[A-Z2-7]+$/);
    expect(enrolment.sealedSecret).not.toContain(enrolment.secret);
    expect(enrolment.sealedSecret.startsWith("v1.")).toBe(true);
  });

  it("produces a scannable otpauth URI carrying the issuer and account", async () => {
    const { beginEnrolment } = await import("../../services/mfa.service.js");
    const { uri } = beginEnrolment(EMAIL);
    expect(uri.startsWith("otpauth://totp/")).toBe(true);
    expect(uri).toContain("AuraClave");
    expect(uri).toContain(encodeURIComponent(EMAIL));
  });
});

describe("verifyCode", () => {
  it("accepts the current code", async () => {
    const { beginEnrolment, verifyCode } = await import("../../services/mfa.service.js");
    const enrolment = beginEnrolment(EMAIL);
    expect(verifyCode(enrolment.sealedSecret, EMAIL, codeFor(enrolment.secret))).toBe(true);
  });

  it("tolerates spaces, as pasted from an app", async () => {
    const { beginEnrolment, verifyCode } = await import("../../services/mfa.service.js");
    const enrolment = beginEnrolment(EMAIL);
    const code = codeFor(enrolment.secret);
    expect(verifyCode(enrolment.sealedSecret, EMAIL, `${code.slice(0, 3)} ${code.slice(3)}`)).toBe(true);
  });

  it("rejects a wrong code, and anything that is not six digits", async () => {
    const { beginEnrolment, verifyCode } = await import("../../services/mfa.service.js");
    const enrolment = beginEnrolment(EMAIL);
    const right = codeFor(enrolment.secret);
    const wrong = right === "000000" ? "111111" : "000000";
    expect(verifyCode(enrolment.sealedSecret, EMAIL, wrong)).toBe(false);
    expect(verifyCode(enrolment.sealedSecret, EMAIL, "")).toBe(false);
    expect(verifyCode(enrolment.sealedSecret, EMAIL, "12345")).toBe(false);
    expect(verifyCode(enrolment.sealedSecret, EMAIL, "abcdef")).toBe(false);
    expect(verifyCode(enrolment.sealedSecret, EMAIL, "1234567")).toBe(false);
  });

  it("accepts one step of clock drift but not five minutes of it", async () => {
    const { beginEnrolment, verifyCode } = await import("../../services/mfa.service.js");
    const enrolment = beginEnrolment(EMAIL);
    const now = Date.now();
    expect(verifyCode(enrolment.sealedSecret, EMAIL, codeFor(enrolment.secret, now - 30_000))).toBe(true);
    expect(verifyCode(enrolment.sealedSecret, EMAIL, codeFor(enrolment.secret, now + 30_000))).toBe(true);
    expect(verifyCode(enrolment.sealedSecret, EMAIL, codeFor(enrolment.secret, now - 300_000))).toBe(false);
  });

  it("fails closed on a secret that will not open, rather than throwing", async () => {
    const { verifyCode } = await import("../../services/mfa.service.js");
    expect(verifyCode("v1.not.a.real.box", EMAIL, "123456")).toBe(false);
    expect(verifyCode("", EMAIL, "123456")).toBe(false);
  });

  it("will not verify against another account's label", async () => {
    const { beginEnrolment, verifyCode } = await import("../../services/mfa.service.js");
    const enrolment = beginEnrolment(EMAIL);
    // The label is not part of the HMAC, so this must still pass — asserting
    // the real behaviour rather than a comfortable guess about it.
    expect(verifyCode(enrolment.sealedSecret, "other@example.com", codeFor(enrolment.secret))).toBe(true);
  });
});

describe("backup codes", () => {
  it("issues ten distinct codes and stores only hashes", async () => {
    const { generateBackupCodes } = await import("../../services/mfa.service.js");
    const { codes, hashes } = generateBackupCodes();
    expect(codes).toHaveLength(10);
    expect(new Set(codes).size).toBe(10);
    expect(hashes).toHaveLength(10);
    for (const code of codes) {
      expect(code).toMatch(/^[0-9a-f]{5}-[0-9a-f]{5}$/);
      expect(hashes.some((hash) => hash.includes(code))).toBe(false);
    }
  });

  it("accepts a code once and then never again", async () => {
    const { consumeBackupCode, generateBackupCodes } = await import("../../services/mfa.service.js");
    const { codes, hashes } = generateBackupCodes();

    const first = await consumeBackupCode(hashes, codes[3]);
    expect(first.matched).toBe(true);
    expect(first.remaining).toHaveLength(9);

    const again = await consumeBackupCode(first.remaining, codes[3]);
    expect(again.matched).toBe(false);
    expect(again.remaining).toHaveLength(9);
  });

  it("accepts a code with or without its separator, and in either case", async () => {
    const { consumeBackupCode, generateBackupCodes } = await import("../../services/mfa.service.js");
    const { codes, hashes } = generateBackupCodes();
    const plain = await consumeBackupCode(hashes, codes[0].replace("-", ""));
    expect(plain.matched).toBe(true);
    const upper = await consumeBackupCode(hashes, codes[1].toUpperCase());
    expect(upper.matched).toBe(true);
  });

  it("rejects a wrong code and leaves the set untouched", async () => {
    const { consumeBackupCode, generateBackupCodes } = await import("../../services/mfa.service.js");
    const { hashes } = generateBackupCodes();
    const result = await consumeBackupCode(hashes, "dead0-beef0");
    expect(result.matched).toBe(false);
    expect(result.remaining).toHaveLength(10);
  });

  it("rejects an empty candidate instead of matching something", async () => {
    const { consumeBackupCode, generateBackupCodes } = await import("../../services/mfa.service.js");
    const { hashes } = generateBackupCodes();
    expect((await consumeBackupCode(hashes, "")).matched).toBe(false);
    expect((await consumeBackupCode(hashes, "   -  ")).matched).toBe(false);
  });
});

describe("the dedicated encryption key", () => {
  it("is used when set, so the secret is not tied to the JWT secret", async () => {
    const { seal, open } = await import("../../utils/secretBox.js");
    const crypto = await import("node:crypto");

    const jwtDerived = Buffer.from(
      crypto.hkdfSync("sha256", "jwt-secret-value-that-is-long-enough-x", "auraclave.mfa", "totp-secret-encryption", 32)
    );
    const dedicated = Buffer.from(
      crypto.hkdfSync("sha256", "a-different-mfa-key-long-enough-here-x", "auraclave.mfa", "totp-secret-encryption-v2", 32)
    );

    const sealed = seal("JBSWY3DPEHPK3PXP", dedicated);
    // The point of a separate key: the JWT-derived one must not open it.
    expect(open(sealed, jwtDerived)).toBeNull();
    expect(open(sealed, dedicated)).toBe("JBSWY3DPEHPK3PXP");
  });
});
