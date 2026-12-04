import { describe, expect, it } from "vitest";
import request from "supertest";
import { createApp } from "../../app.js";

/**
 * HTTP-level checks that need no database. They cover the things a wiring
 * mistake breaks silently: an unprotected route, a CORS hole, an error body
 * that leaks internals, a route that was never mounted.
 */
const app = createApp();

describe("service metadata", () => {
  it("serves a root identity document", async () => {
    const response = await request(app).get("/");
    expect(response.status).toBe(200);
    expect(response.body).toMatchObject({ service: "AuraClave API", version: "2.0.0" });
  });

  it("reports unhealthy while MongoDB is not connected", async () => {
    // The database is the one hard dependency, so health must fail loudly
    // without it rather than reporting 200 and failing per-request.
    const response = await request(app).get("/health");
    expect(response.status).toBe(503);
    expect(response.body.status).toBe("unhealthy");
    expect(response.body.database).toBe("disconnected");
  });

  it("lists which integrations are configured", async () => {
    const response = await request(app).get("/health");
    // Exact, not a subset: an integration added to the app but left out of
    // this report is one nobody can tell is unconfigured without reading code.
    expect(response.body.integrations).toEqual({
      livekit: expect.any(Boolean),
      groq: expect.any(Boolean),
      cloudinary: expect.any(Boolean),
      email: expect.any(Boolean),
      google: expect.any(Boolean)
    });
  });
});

describe("error contract", () => {
  it("returns a structured 404 for an unknown route", async () => {
    const response = await request(app).get("/api/v1/does-not-exist");
    expect(response.status).toBe(404);
    expect(response.body.error).toMatchObject({ code: "not_found" });
  });

  it("rejects malformed JSON with 400, not 500", async () => {
    const response = await request(app)
      .post("/api/v1/auth/login")
      .set("Content-Type", "application/json")
      .send('{"email": ');
    expect(response.status).toBe(400);
    expect(response.body.error.code).toBe("bad_request");
  });

  it("never includes a stack trace in a client error", async () => {
    const response = await request(app).get("/api/v1/does-not-exist");
    expect(JSON.stringify(response.body)).not.toMatch(/at \w+ \(/);
  });
});

describe("authentication gate", () => {
  const protectedRoutes: [string, string][] = [
    ["get", "/api/v1/auth/me"],
    ["patch", "/api/v1/auth/me"],
    ["post", "/api/v1/auth/logout-all"],
    ["get", "/api/v1/workspaces"],
    ["post", "/api/v1/workspaces"],
    ["get", "/api/v1/users/search?q=a"],
    ["get", "/api/v1/meetings"],
    ["post", "/api/v1/meetings/instant"],
    ["post", "/api/v1/meetings/schedule"],
    ["post", "/api/v1/meetings/join"],
    ["get", "/api/v1/notifications"],
    ["get", "/api/v1/notifications/unread-count"],
    ["get", "/api/v1/notifications/preferences"],
    ["get", "/api/v1/ai/status"],
    ["post", "/api/v1/ai/ask"],
    ["post", "/api/v1/ai/assist"],
    ["get", "/api/v1/ai/memory/search?q=ab"],
    ["get", "/api/v1/search?q=ab"],
    ["get", "/api/v1/messages/search?q=ab"],
    ["get", "/api/v1/files/status"]
  ];

  for (const [method, path] of protectedRoutes) {
    it(`refuses ${method.toUpperCase()} ${path} without a token`, async () => {
      const response = await (request(app) as unknown as Record<string, (p: string) => request.Test>)[method](path);
      expect(response.status).toBe(401);
      expect(response.body.error.code).toBe("unauthorized");
    });
  }

  it("refuses a forged token", async () => {
    const response = await request(app)
      .get("/api/v1/auth/me")
      .set("Authorization", "Bearer not.a.real.token");
    expect(response.status).toBe(401);
  });

  it("refuses a token signed with the wrong secret", async () => {
    // Hand-built JWT with a different key; verification must reject it rather
    // than trusting the payload's `sub`.
    const header = Buffer.from(JSON.stringify({ alg: "HS256", typ: "JWT" })).toString("base64url");
    const payload = Buffer.from(
      JSON.stringify({ sub: "507f1f77bcf86cd799439011", email: "a@b.com", type: "access", exp: 9999999999 })
    ).toString("base64url");
    const response = await request(app)
      .get("/api/v1/auth/me")
      .set("Authorization", `Bearer ${header}.${payload}.wrongsignature`);
    expect(response.status).toBe(401);
  });
});

describe("input validation", () => {
  it("rejects a registration with a bad email and a weak password", async () => {
    const response = await request(app)
      .post("/api/v1/auth/register")
      .send({ email: "not-an-email", password: "123", fullName: "" });

    expect(response.status).toBe(400);
    expect(response.body.error.code).toBe("bad_request");
    const fields = (response.body.error.details as { field: string }[]).map((detail) => detail.field);
    expect(fields).toContain("email");
    expect(fields).toContain("password");
    expect(fields).toContain("fullName");
  });

  it("requires a letter and a number in a password", async () => {
    const response = await request(app)
      .post("/api/v1/auth/register")
      .send({ email: "a@b.com", password: "passwordpassword", fullName: "A B" });
    expect(response.status).toBe(400);
    expect(JSON.stringify(response.body)).toMatch(/letter and one number/i);
  });

  it("rejects an invalid refresh token payload before touching the database", async () => {
    const response = await request(app).post("/api/v1/auth/refresh").send({ refreshToken: "x" });
    expect(response.status).toBe(400);
  });
});

describe("cross-origin policy", () => {
  it("allows the configured frontend origin", async () => {
    const response = await request(app).get("/").set("Origin", "http://localhost:5173");
    expect(response.headers["access-control-allow-origin"]).toBe("http://localhost:5173");
    expect(response.headers["access-control-allow-credentials"]).toBe("true");
  });

  it("does not echo an unknown origin back", async () => {
    // The pre-2.0 config used `origin: true`, which reflected any Origin and
    // let any site call the API with a signed-in user's credentials.
    const response = await request(app).get("/").set("Origin", "https://evil.example.com");
    expect(response.headers["access-control-allow-origin"]).toBeUndefined();
  });

  it("sets security headers", async () => {
    const response = await request(app).get("/");
    expect(response.headers["x-content-type-options"]).toBe("nosniff");
    expect(response.headers["x-frame-options"]).toBe("SAMEORIGIN");
    expect(response.headers["x-powered-by"]).toBeUndefined();
  });
});

describe("LiveKit webhook", () => {
  it("rejects an unsigned webhook", async () => {
    // Without signature verification, anyone who learns this URL could end
    // meetings or forge attendance records.
    const response = await request(app)
      .post("/api/v1/webhooks/livekit")
      .set("Content-Type", "application/webhook+json")
      .send(JSON.stringify({ event: "room_finished", room: { name: "aura-test" } }));
    expect(response.status).toBe(401);
  });
});
