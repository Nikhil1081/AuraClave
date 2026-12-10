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

/**
 * Every run wipes every collection in the target database, and the URI falls
 * back to MONGODB_URI — which on a developer's machine is usually production.
 * One `npm run test:integration` in the wrong shell would have deleted the
 * live data with no warning and no way back.
 *
 * So the database has to say it is a test database. Not a suggestion: the run
 * aborts otherwise.
 */
function assertSafeToWipe(uri: string): void {
  // Last path segment before any query string is the database name.
  const name = uri.split("?")[0].split("/").pop() ?? "";
  if (!name) {
    throw new Error(
      "The test database URI has no database name. Point MONGODB_TEST_URI at a scratch database, " +
        "for example mongodb+srv://.../auraclave-test"
    );
  }
  if (!/test/i.test(name)) {
    throw new Error(
      `Refusing to run: these specs delete every document in "${name}", and its name does not ` +
        `contain "test". Set MONGODB_TEST_URI to a scratch database such as "${name}-test". ` +
        "Never point it at the database the live app uses."
    );
  }
}

if (hasDatabase) assertSafeToWipe(TEST_URI);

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
