import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    include: ["tests/unit/**/*.test.ts", "tests/integration/**/*.test.ts"],
    exclude: ["tests/dev/**", "**/*.dev.test.ts", "**/*.local.test.ts"],
    environment: "node",
    fileParallelism: false,
    testTimeout: 30000,
  },
});
