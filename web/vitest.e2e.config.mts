import { defineConfig } from "vitest/config";
import { fileURLToPath } from "node:url";

// Runs against a live anvil (see scripts/e2e.sh). Uses the same lib modules the UI uses.
export default defineConfig({
  resolve: { alias: { "@": fileURLToPath(new URL("./src", import.meta.url)) } },
  test: { environment: "node", env: { NEXT_PUBLIC_NETWORK: "local" }, include: ["e2e/**/*.test.ts"], testTimeout: 60_000, hookTimeout: 60_000, fileParallelism: false },
});
