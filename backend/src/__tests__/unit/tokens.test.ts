import { describe, expect, it } from "vitest";
import { createSecretToken, hashToken, randomRoomCode } from "../../utils/tokens.js";

describe("secret tokens", () => {
  it("returns a token with a matching hash", () => {
    const { token, hash } = createSecretToken();
    expect(hashToken(token)).toBe(hash);
  });

  it("never returns the raw token inside its own hash", () => {
    const { token, hash } = createSecretToken();
    expect(hash).not.toContain(token);
    expect(hash).toHaveLength(64);
  });

  it("produces a different token every call", () => {
    const seen = new Set(Array.from({ length: 200 }, () => createSecretToken().token));
    expect(seen.size).toBe(200);
  });

  it("produces URL-safe tokens", () => {
    for (let i = 0; i < 50; i += 1) {
      expect(createSecretToken().token).toMatch(/^[A-Za-z0-9_-]+$/);
    }
  });

  it("generates room codes that match the Meeting schema pattern", () => {
    for (let i = 0; i < 50; i += 1) {
      expect(randomRoomCode()).toMatch(/^[a-z0-9][a-z0-9-_]*$/);
    }
  });
});
