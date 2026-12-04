import crypto from "crypto";
import { describe, expect, it } from "vitest";
import { open, seal } from "../../utils/secretBox.js";

const key = crypto.randomBytes(32);
const other = crypto.randomBytes(32);

describe("secretBox", () => {
  it("round-trips a token", () => {
    const sealed = seal("1//0abcdefg-refresh-token", key);
    expect(open(sealed, key)).toBe("1//0abcdefg-refresh-token");
  });

  it("never leaves the plaintext visible in the stored value", () => {
    const sealed = seal("super-secret-refresh-token", key);
    expect(sealed).not.toContain("super-secret-refresh-token");
    expect(Buffer.from(sealed).toString("utf8")).not.toContain("super-secret");
  });

  it("produces a different ciphertext every time, so equal tokens are not detectable", () => {
    expect(seal("same", key)).not.toBe(seal("same", key));
  });

  it("refuses a value encrypted under a different key", () => {
    expect(open(seal("x", key), other)).toBeNull();
  });

  it("refuses a tampered ciphertext rather than returning garbage", () => {
    const sealed = seal("hello", key);
    const parts = sealed.split(".");
    const bytes = Buffer.from(parts[3], "base64url");
    bytes[0] ^= 0xff;
    parts[3] = bytes.toString("base64url");
    expect(open(parts.join("."), key)).toBeNull();
  });

  it("returns null on junk rather than throwing", () => {
    expect(open("not-a-sealed-value", key)).toBeNull();
    expect(open("", key)).toBeNull();
    expect(open("v2.a.b.c", key)).toBeNull();
  });
});
