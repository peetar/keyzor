import { defineConfig } from "vitest/config";
import path from "path";

export default defineConfig({
  resolve: {
    alias: { "@": path.resolve(__dirname, "src") },
  },
  test: {
    environment: "node",
    include: ["tests/**/*.test.ts"],
    // Each test file gets its own process and its own in-memory PGlite database.
    pool: "forks",
    // next-auth imports "next/server" without an extension; let Vite resolve it.
    server: { deps: { inline: ["next-auth"] } },
    testTimeout: 30000,
    hookTimeout: 60000,
    env: {
      KEYZOR_PGLITE_IN_MEMORY: "1",
      KEYZOR_PUBLIC_URL: "https://keyzor.test",
      AUTH_SECRET: "test-secret-for-vitest-only-0123456789abcdef",
    },
  },
});
