import { describe, expect, it, vi, beforeEach, afterEach } from "vitest";

/**
 * Platform admin reaches across every organisation, so the gate is worth
 * testing harder than the feature behind it. A false positive here hands an
 * ordinary user every customer's membership figures.
 */

async function loadWith(value: string | undefined) {
  vi.resetModules();
  if (value === undefined) delete process.env.PLATFORM_ADMIN_EMAILS;
  else process.env.PLATFORM_ADMIN_EMAILS = value;
  return import("../../middleware/platformAdmin.js");
}

const original = process.env.PLATFORM_ADMIN_EMAILS;

beforeEach(() => {
  process.env.JWT_ACCESS_SECRET ??= "test-access-secret-at-least-32-chars-long";
  process.env.JWT_REFRESH_SECRET ??= "test-refresh-secret-at-least-32-chars-long";
  process.env.MONGODB_URI ??= "mongodb://127.0.0.1:27017/auraclave-unit";
});

afterEach(() => {
  if (original === undefined) delete process.env.PLATFORM_ADMIN_EMAILS;
  else process.env.PLATFORM_ADMIN_EMAILS = original;
});

describe("isPlatformAdmin", () => {
  it("refuses everyone when the list is unset", async () => {
    const { isPlatformAdmin } = await loadWith(undefined);
    expect(isPlatformAdmin("anyone@example.com")).toBe(false);
  });

  it("refuses everyone when the list is empty or only separators", async () => {
    const { isPlatformAdmin } = await loadWith("  , ,, ");
    expect(isPlatformAdmin("anyone@example.com")).toBe(false);
    // An empty entry must never match an empty-ish address either.
    expect(isPlatformAdmin("")).toBe(false);
  });

  it("admits a listed address regardless of case or padding", async () => {
    const { isPlatformAdmin } = await loadWith("  Founder@Example.com , second@example.com ");
    expect(isPlatformAdmin("founder@example.com")).toBe(true);
    expect(isPlatformAdmin("FOUNDER@EXAMPLE.COM")).toBe(true);
    expect(isPlatformAdmin("  founder@example.com  ")).toBe(true);
    expect(isPlatformAdmin("second@example.com")).toBe(true);
  });

  it("refuses an address that is not listed", async () => {
    const { isPlatformAdmin } = await loadWith("founder@example.com");
    expect(isPlatformAdmin("someone@example.com")).toBe(false);
    // Not a prefix, suffix or substring match.
    expect(isPlatformAdmin("founder@example.com.attacker.test")).toBe(false);
    expect(isPlatformAdmin("notfounder@example.com")).toBe(false);
    expect(isPlatformAdmin("founder@example.co")).toBe(false);
  });

  it("refuses null, undefined and blank", async () => {
    const { isPlatformAdmin } = await loadWith("founder@example.com");
    expect(isPlatformAdmin(null)).toBe(false);
    expect(isPlatformAdmin(undefined)).toBe(false);
    expect(isPlatformAdmin("   ")).toBe(false);
  });
});

describe("requirePlatformAdmin", () => {
  it("answers 404 rather than 403, so the console stays invisible", async () => {
    const mod = await loadWith("founder@example.com");
    const next = vi.fn();
    const req = { user: { email: "someone@example.com" } } as never;
    mod.requirePlatformAdmin(req, {} as never, next);
    expect(next).toHaveBeenCalledOnce();
    const error = next.mock.calls[0][0] as { status: number };
    expect(error.status).toBe(404);
  });

  it("passes a listed address through with no error", async () => {
    const mod = await loadWith("founder@example.com");
    const next = vi.fn();
    const req = { user: { email: "founder@example.com" } } as never;
    mod.requirePlatformAdmin(req, {} as never, next);
    expect(next).toHaveBeenCalledWith();
  });
});
