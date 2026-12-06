import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    include: ["integration/**/*.spec.ts", "e2e/**/*.spec.ts"],
    environment: "node",
    // The suite boots one embedded PostgreSQL cluster; run in a single worker
    // so the global setup env reaches the tests deterministically.
    pool: "forks",
    poolOptions: {
      forks: { singleFork: true },
    },
    globalSetup: ["./global-setup.ts"],
    testTimeout: 120_000,
    hookTimeout: 120_000,
    fileParallelism: false,
  },
});
