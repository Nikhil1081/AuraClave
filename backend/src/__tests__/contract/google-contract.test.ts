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
