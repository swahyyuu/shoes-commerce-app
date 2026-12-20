import path from "node:path";
import react from "@vitejs/plugin-react";
import tailwindcss from "@tailwindcss/vite";
import { defineConfig } from "vite";

export default defineConfig({
  root: path.resolve(__dirname, "src/admin-dev"),
  publicDir: path.resolve(__dirname, "public/admin-dev"),
  plugins: [react(), tailwindcss()],
  resolve: {
    alias: {
      "@common": path.resolve(__dirname, "src/common"),
      "@admin-dev": path.resolve(__dirname, "src/admin-dev"),
      "@aus/shared": path.resolve(__dirname, "../shared"),
    },
  },
  server: {
    host: "127.0.0.1",
    port: 5174,
    strictPort: true,
    allowedHosts: ["ops.localhost", "localhost"],
  },
  preview: {
    host: "127.0.0.1",
    port: 4174,
    strictPort: true,
  },
  build: {
    outDir: path.resolve(__dirname, "dist/admin-dev"),
    emptyOutDir: true,
  },
});
