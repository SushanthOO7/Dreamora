import { defineConfig } from "vitest/config";
export default defineConfig({ test: { include: ["tests/**/*.spec.ts", "packages/**/*.spec.ts", "apps/api/**/*.spec.ts"], testTimeout: 15000 } });
