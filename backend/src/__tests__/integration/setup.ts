import mongoose from "mongoose";
import type { Express } from "express";
import request from "supertest";

/**
 * Integration specs need a real MongoDB because they exercise indexes, text
 * search, aggregation and unique constraints — none of which a mock reproduces.
 *
 * Point MONGODB_TEST_URI (or MONGODB_URI) at a scratch database. Use a
 * database you are happy to see wiped: each run clears every collection.
 *
 *   MONGODB_TEST_URI="mongodb://127.0.0.1:27017/auraclave-test" npm test
 *
 * Without a URI these specs skip rather than fail, so `npm test` stays useful
 * on a machine with no MongoDB.
 */
export const TEST_URI = process.env.MONGODB_TEST_URI ?? process.env.MONGODB_URI ?? "";
export const hasDatabase = TEST_URI.length > 0;

export async function connectTestDatabase(): Promise<void> {
  if (!hasDatabase) return;
  if (mongoose.connection.readyState === 1) return;
  await mongoose.connect(TEST_URI, { serverSelectionTimeoutMS: 15000 });
}

export async function clearDatabase(): Promise<void> {
  if (!hasDatabase || mongoose.connection.readyState !== 1) return;
  const collections = await mongoose.connection.db?.collections();
  for (const collection of collections ?? []) {
    await collection.deleteMany({});
  }
}

export async function disconnectTestDatabase(): Promise<void> {
  if (mongoose.connection.readyState !== 0) await mongoose.disconnect();
}

export interface TestUser {
  id: string;
  email: string;
  fullName: string;
  accessToken: string;
  refreshToken: string;
}

let counter = 0;

export async function registerUser(app: Express, overrides: Partial<{ email: string; fullName: string }> = {}): Promise<TestUser> {
  counter += 1;
  const email = overrides.email ?? `user${counter}.${Date.now()}@auraclave.test`;
  const fullName = overrides.fullName ?? `Test User ${counter}`;

  const response = await request(app)
    .post("/api/v1/auth/register")
    .send({ email, password: "testpassword123", fullName })
    .expect(201);

  return {
    id: response.body.data.user.id,
    email,
    fullName,
    accessToken: response.body.data.accessToken,
    refreshToken: response.body.data.refreshToken
  };
}

export function asUser(req: request.Test, user: TestUser): request.Test {
  return req.set("Authorization", `Bearer ${user.accessToken}`);
}

export async function createWorkspace(app: Express, user: TestUser, name = "Test Workspace"): Promise<string> {
  const response = await asUser(request(app).post("/api/v1/workspaces"), user).send({ name }).expect(201);
  return response.body.data.id;
}
