import path from "node:path";
import { defineConfig } from "vitest/config";

export default defineConfig({
  resolve: {
    alias: {
      "@common": path.resolve(__dirname, "src/common"),
      "@customer": path.resolve(__dirname, "src/customer"),
      "@admin-dev": path.resolve(__dirname, "src/admin-dev"),
      "@aus/shared": path.resolve(__dirname, "../shared"),
    },
  },
  test: {
    include: ["tests/unit/**/*.test.ts", "tests/unit/**/*.test.tsx"],
    exclude: ["tests/dev/**", "**/*.dev.test.ts", "**/*.local.test.ts"],
    environment: "node",
  },
});
