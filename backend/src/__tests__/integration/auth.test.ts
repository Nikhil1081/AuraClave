import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import request from "supertest";
import { createApp } from "../../app.js";
import { User } from "../../models/User.js";
import { RefreshToken } from "../../models/RefreshToken.js";
import {
  asUser,
  clearDatabase,
  connectTestDatabase,
  disconnectTestDatabase,
  hasDatabase,
  registerUser
} from "./setup.js";

const app = createApp();

describe.skipIf(!hasDatabase)("authentication", () => {
  beforeAll(connectTestDatabase);
  afterAll(disconnectTestDatabase);
  beforeEach(clearDatabase);

  it("registers a user and returns a session", async () => {
    const response = await request(app)
      .post("/api/v1/auth/register")
      .send({ email: "new@auraclave.test", password: "goodpassword1", fullName: "New Person" })
      .expect(201);

    expect(response.body.data.user).toMatchObject({ email: "new@auraclave.test", fullName: "New Person" });
    expect(response.body.data.accessToken).toBeTruthy();
    expect(response.body.data.refreshToken).toBeTruthy();
  });

  it("never returns the password hash", async () => {
    const response = await request(app)
      .post("/api/v1/auth/register")
      .send({ email: "hash@auraclave.test", password: "goodpassword1", fullName: "Hash Check" })
      .expect(201);

    expect(JSON.stringify(response.body)).not.toMatch(/passwordHash|\$2[aby]\$/);
  });

  it("stores the password as a bcrypt hash, never in plaintext", async () => {
    await request(app)
      .post("/api/v1/auth/register")
      .send({ email: "bcrypt@auraclave.test", password: "goodpassword1", fullName: "Bcrypt" })
      .expect(201);

    const stored = await User.findOne({ email: "bcrypt@auraclave.test" }).select("+passwordHash");
    expect(stored?.passwordHash).toMatch(/^\$2[aby]\$\d{2}\$/);
    expect(stored?.passwordHash).not.toContain("goodpassword1");
  });

  it("refuses a duplicate email", async () => {
    const payload = { email: "dupe@auraclave.test", password: "goodpassword1", fullName: "First" };
    await request(app).post("/api/v1/auth/register").send(payload).expect(201);
    const response = await request(app).post("/api/v1/auth/register").send(payload).expect(409);
    expect(response.body.error.code).toBe("conflict");
  });

  it("signs in with correct credentials", async () => {
    await request(app)
      .post("/api/v1/auth/register")
      .send({ email: "login@auraclave.test", password: "goodpassword1", fullName: "Login" })
      .expect(201);

    const response = await request(app)
      .post("/api/v1/auth/login")
      .send({ email: "login@auraclave.test", password: "goodpassword1" })
      .expect(200);

    expect(response.body.data.accessToken).toBeTruthy();
  });

  it("gives the same message for a wrong password and an unknown email", async () => {
    await request(app)
      .post("/api/v1/auth/register")
      .send({ email: "real@auraclave.test", password: "goodpassword1", fullName: "Real" })
      .expect(201);

    const wrongPassword = await request(app)
      .post("/api/v1/auth/login")
      .send({ email: "real@auraclave.test", password: "wrongpassword1" })
      .expect(400);

    const unknownEmail = await request(app)
      .post("/api/v1/auth/login")
      .send({ email: "ghost@auraclave.test", password: "goodpassword1" })
      .expect(400);

    // Different messages would turn this endpoint into an account-enumeration oracle.
    expect(wrongPassword.body.error.message).toBe(unknownEmail.body.error.message);
  });

  it("returns the current user for a valid token", async () => {
    const user = await registerUser(app);
    const response = await asUser(request(app).get("/api/v1/auth/me"), user).expect(200);
    expect(response.body.data.user.id).toBe(user.id);
    expect(response.body.data.settings).toBeTruthy();
  });

  it("rotates the refresh token and revokes the old one", async () => {
    const user = await registerUser(app);

    const refreshed = await request(app)
      .post("/api/v1/auth/refresh")
      .send({ refreshToken: user.refreshToken })
      .expect(200);

    expect(refreshed.body.data.refreshToken).not.toBe(user.refreshToken);

    const reused = await request(app)
      .post("/api/v1/auth/refresh")
      .send({ refreshToken: user.refreshToken })
      .expect(401);
    expect(reused.body.error.code).toBe("unauthorized");
  });

  it("revokes every session when a stolen refresh token is replayed", async () => {
    const user = await registerUser(app);

    const rotated = await request(app)
      .post("/api/v1/auth/refresh")
      .send({ refreshToken: user.refreshToken })
      .expect(200);

    // Replaying the old token signals theft, so the whole family is dropped.
    await request(app).post("/api/v1/auth/refresh").send({ refreshToken: user.refreshToken }).expect(401);

    await request(app)
      .post("/api/v1/auth/refresh")
      .send({ refreshToken: rotated.body.data.refreshToken })
      .expect(401);

    const live = await RefreshToken.countDocuments({ user: user.id, revokedAt: { $exists: false } });
    expect(live).toBe(0);
  });

  it("changes a password and invalidates other sessions", async () => {
    const user = await registerUser(app);

    await asUser(request(app).post("/api/v1/auth/change-password"), user)
      .send({ currentPassword: "testpassword123", newPassword: "brandnewpass1" })
      .expect(200);

    await request(app).post("/api/v1/auth/refresh").send({ refreshToken: user.refreshToken }).expect(401);
    await request(app)
      .post("/api/v1/auth/login")
      .send({ email: user.email, password: "brandnewpass1" })
      .expect(200);
  });

  it("does not reveal whether an email exists on password reset", async () => {
    const user = await registerUser(app);

    const known = await request(app).post("/api/v1/auth/forgot-password").send({ email: user.email }).expect(200);
    const unknown = await request(app)
      .post("/api/v1/auth/forgot-password")
      .send({ email: "nobody@auraclave.test" })
      .expect(200);

    expect(known.body.data.message).toBe(unknown.body.data.message);
  });

  it("completes a password reset with the emailed token", async () => {
    const user = await registerUser(app);

    const requested = await request(app).post("/api/v1/auth/forgot-password").send({ email: user.email }).expect(200);
    // Outside production the link is returned so the flow is testable without SMTP.
    const link = requested.body.data.resetLink as string;
    expect(link).toBeTruthy();
    const token = decodeURIComponent(new URL(link).searchParams.get("token") ?? "");

    await request(app).post("/api/v1/auth/reset-password").send({ token, password: "resetpass123" }).expect(200);
    await request(app).post("/api/v1/auth/login").send({ email: user.email, password: "resetpass123" }).expect(200);

    // Single use: the same token must not work twice.
    await request(app).post("/api/v1/auth/reset-password").send({ token, password: "another123" }).expect(400);
  });

  it("verifies an email address", async () => {
    const response = await request(app)
      .post("/api/v1/auth/register")
      .send({ email: "verify@auraclave.test", password: "goodpassword1", fullName: "Verify" })
      .expect(201);

    const link = response.body.meta.verificationLink as string;
    const token = decodeURIComponent(new URL(link).searchParams.get("token") ?? "");

    const verified = await request(app).post("/api/v1/auth/verify-email").send({ token }).expect(200);
    expect(verified.body.data.user.emailVerified).toBe(true);
  });
});
