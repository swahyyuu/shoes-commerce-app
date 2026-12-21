import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    include: ["tests/**/*.test.ts"],
    exclude: ["tests/dev/**", "**/*.dev.test.ts", "**/*.local.test.ts"],
    environment: "node",
  },
});
