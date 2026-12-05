import { describe, expect, it } from "vitest";
import request from "supertest";
import { createApp } from "../../app.js";

const app = createApp();

/**
 * These run with no GOOGLE_CLIENT_ID set, which is the state a server is in
 * before anyone configures it. The point is that the routes exist, that the
 * ones which need a session say so, and that the unconfigured path explains
 * itself instead of looking like a crash.
 */
describe("Google integration contract", () => {
  it("mounts the routes rather than 404ing", async () => {
    const response = await request(app).get("/api/v1/integrations/google/status");
    expect(response.status).not.toBe(404);
  });

  it("requires a session to read connection status", async () => {
    const response = await request(app).get("/api/v1/integrations/google/status");
    expect(response.status).toBe(401);
  });

  it("requires a session to start the connect flow", async () => {
    const response = await request(app).get("/api/v1/integrations/google/authorize");
    expect(response.status).toBe(401);
  });

  it("requires a session to disconnect", async () => {
    const response = await request(app).delete("/api/v1/integrations/google");
    expect(response.status).toBe(401);
  });

  it("leaves the sign-in start public, because there is no session yet", async () => {
    const response = await request(app).get("/api/v1/integrations/google/signin");
    expect(response.status).not.toBe(401);
  });

  it("says what to set when Google is not configured, rather than failing opaquely", async () => {
    const response = await request(app).get("/api/v1/integrations/google/signin");
    expect(response.status).toBe(503);
    expect(response.body.error.message).toContain("GOOGLE_CLIENT_ID");
  });

  it("leaves the callback public, since Google sends no Authorization header", async () => {
    const response = await request(app).get("/api/v1/integrations/google/callback");
    expect(response.status).not.toBe(401);
  });

  it("redirects away from the callback instead of returning JSON to a browser", async () => {
    const response = await request(app).get("/api/v1/integrations/google/callback?code=x&state=forged");
    expect(response.status).toBe(302);
    // A forged state must not be honoured; it is sent back as an error.
    expect(response.headers.location).toContain("google=error");
  });

  it("rejects a handoff code that is obviously not one", async () => {
    const response = await request(app)
      .post("/api/v1/integrations/google/signin/complete")
      .send({ code: "short" });
    expect(response.status).toBe(400);
  });

  it("does not reflect the state parameter back into the redirect", async () => {
    // Reflecting attacker-controlled input into a redirect the browser follows
    // is how an open redirect or a reflected injection starts.
    const response = await request(app).get(
      "/api/v1/integrations/google/callback?code=x&state=%3Cscript%3Ealert(1)%3C%2Fscript%3E"
    );
    expect(response.headers.location).not.toContain("script");
  });

  it("sends the browser to a known frontend origin, never one from the query", async () => {
    const response = await request(app).get(
      "/api/v1/integrations/google/callback?code=x&state=s&redirect_uri=https://evil.example"
    );
    expect(response.headers.location).not.toContain("evil.example");
  });
});

/**
 * View-only streaming. Runs with no LiveKit configured, which is the state the
 * test environment is in; what matters here is that the public watch endpoint
 * exists, validates, and cannot be talked into issuing a token.
 */
describe("view-only streaming contract", () => {
  it("leaves the watch endpoint public, since viewers have no account", async () => {
    const response = await request(app)
      .post("/api/v1/meetings/watch")
      .send({ roomName: "aura-abc123-de45", key: "0123456789abcdef" });
    expect(response.status).not.toBe(401);
  });

  it("rejects a watch request with no key rather than issuing a token", async () => {
    const response = await request(app).post("/api/v1/meetings/watch").send({ roomName: "aura-abc123-de45" });
    expect(response.status).toBe(400);
    expect(response.body).not.toHaveProperty("data.token");
  });

  it("rejects a key too short to be a real one", async () => {
    const response = await request(app)
      .post("/api/v1/meetings/watch")
      .send({ roomName: "aura-abc123-de45", key: "short" });
    expect(response.status).toBe(400);
  });

  it("keeps the streaming toggle behind a session", async () => {
    const response = await request(app)
      .post("/api/v1/meetings/507f1f77bcf86cd799439011/streaming")
      .send({ enabled: true });
    expect(response.status).toBe(401);
  });

  it("keeps the host's watch link behind a session", async () => {
    const response = await request(app).get("/api/v1/meetings/507f1f77bcf86cd799439011/streaming");
    expect(response.status).toBe(401);
  });

  it("never returns a token in any of these refusals", async () => {
    const responses = await Promise.all([
      request(app).post("/api/v1/meetings/watch").send({ roomName: "x", key: "y" }),
      request(app).post("/api/v1/meetings/507f1f77bcf86cd799439011/streaming").send({ enabled: true })
    ]);
    for (const response of responses) {
      expect(JSON.stringify(response.body)).not.toMatch(/"token"\s*:/);
    }
  });
});

/**
 * Invitations. The notification that announces one is the only route most
 * people will take, so these pin that the endpoints behind it exist and are
 * guarded — a broken link here means an invited person simply cannot get in.
 */
describe("workspace invitation contract", () => {
  const token = "x".repeat(40);

  it("exposes a preview endpoint rather than only accept", async () => {
    const response = await request(app).get(`/api/v1/workspaces/invitations/${token}`);
    expect(response.status).not.toBe(404);
  });

  it("exposes a decline endpoint, so an invitation can be turned down", async () => {
    const response = await request(app).post("/api/v1/workspaces/invitations/decline").send({ token });
    expect(response.status).not.toBe(404);
  });

  it("requires a session to preview, accept or decline", async () => {
    const responses = await Promise.all([
      request(app).get(`/api/v1/workspaces/invitations/${token}`),
      request(app).post("/api/v1/workspaces/invitations/accept").send({ token }),
      request(app).post("/api/v1/workspaces/invitations/decline").send({ token })
    ]);
    for (const response of responses) expect(response.status).toBe(401);
  });

  it("rejects a token too short to be real", async () => {
    const response = await request(app).post("/api/v1/workspaces/invitations/decline").send({ token: "abc" });
    expect(response.status).not.toBe(200);
  });
});

/**
 * Meeting recordings. The file goes browser-to-Cloudinary, so the server's
 * job is the signature and the register call — and the register call is the
 * one worth guarding, since it is the only place a client supplies a URL.
 */
describe("meeting recording contract", () => {
  const meetingId = "507f1f77bcf86cd799439011";

  it("exposes list, signature and register endpoints", async () => {
    const responses = await Promise.all([
      request(app).get(`/api/v1/meetings/${meetingId}/recordings`),
      request(app).post(`/api/v1/meetings/${meetingId}/recordings/signature`),
      request(app).post(`/api/v1/meetings/${meetingId}/recordings`).send({})
    ]);
    for (const response of responses) expect(response.status).not.toBe(404);
  });

  it("requires a session for all of them", async () => {
    const responses = await Promise.all([
      request(app).get(`/api/v1/meetings/${meetingId}/recordings`),
      request(app).post(`/api/v1/meetings/${meetingId}/recordings/signature`),
      request(app).post(`/api/v1/meetings/${meetingId}/recordings`).send({}),
      request(app).delete(`/api/v1/meetings/${meetingId}/recordings/${meetingId}`)
    ]);
    for (const response of responses) expect(response.status).toBe(401);
  });

  it("never returns the Cloudinary secret with a signature", async () => {
    const response = await request(app).post(`/api/v1/meetings/${meetingId}/recordings/signature`);
    expect(JSON.stringify(response.body)).not.toMatch(/api_secret|apiSecret/i);
  });
});
