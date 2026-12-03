import { describe, expect, it, vi } from "vitest";
import type { NextFunction, Request, Response } from "express";
import { sanitizeRequest } from "../../middleware/sanitize.js";

function run(payload: Record<string, unknown>) {
  const req = { body: payload, params: {}, query: {} } as unknown as Request;
  const next = vi.fn() as unknown as NextFunction;
  sanitizeRequest(req, {} as Response, next);
  return req.body as Record<string, unknown>;
}

describe("NoSQL operator stripping", () => {
  it("removes a top-level operator key", () => {
    const body = run({ email: "a@b.com", $where: "1 == 1" });
    expect(body).not.toHaveProperty("$where");
    expect(body.email).toBe("a@b.com");
  });

  it("turns an operator object back into a plain equality value", () => {
    // Without this, { email: { $ne: null } } matches the first user in the
    // collection and logs an attacker in as somebody else.
    const body = run({ email: { $ne: null } });
    expect(body.email).toEqual({});
  });

  it("strips operators nested inside arrays", () => {
    const body = run({ filters: [{ $gt: 1 }, { safe: 2 }] });
    expect(body.filters).toEqual([{}, { safe: 2 }]);
  });

  it("removes dotted keys that could reach into a subdocument", () => {
    const body = run({ "profile.role": "owner", name: "ok" });
    expect(body).not.toHaveProperty("profile.role");
    expect(body.name).toBe("ok");
  });

  it("leaves ordinary nested data alone", () => {
    const body = run({ settings: { theme: "dark", notifications: { messages: true } } });
    expect(body.settings).toEqual({ theme: "dark", notifications: { messages: true } });
  });
});
