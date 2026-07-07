import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    environment: "node",
    include: ["test/**/*.test.ts"],
    // Integration tests touch a single shared Postgres database; run serially
    // so seeded fixtures from one file cannot race another.
    fileParallelism: false,
    // Force JSON logging (no pino-pretty worker thread) so the process exits
    // cleanly after the run.
    env: {
      NODE_ENV: "production",
      LOG_LEVEL: "silent",
    },
    hookTimeout: 30000,
    testTimeout: 30000,
  },
});
