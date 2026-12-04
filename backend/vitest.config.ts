import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    environment: "node",
    include: ["src/**/*.test.ts"],
    // Integration specs talk to one shared database, so they must not race.
    fileParallelism: false,
    testTimeout: 30_000,
    hookTimeout: 60_000,
    env: {
      NODE_ENV: "test",
      JWT_SECRET: "test-secret-that-is-long-enough-for-validation-12345",
      JWT_REFRESH_SECRET: "test-refresh-secret-that-is-long-enough-67890",
      FRONTEND_URL: "http://localhost:5173"
    }
  }
});
