import { fileURLToPath } from "node:url";
import { defineConfig } from "vitest/config";
export default defineConfig({
  resolve: {
    alias: { "@": fileURLToPath(new URL("./apps/web", import.meta.url)) },
  },
  test: {
    include: [
      "tests/**/*.spec.ts",
      "packages/**/*.spec.ts",
      "apps/api/**/*.spec.ts",
    ],
    testTimeout: 15000,
  },
});
