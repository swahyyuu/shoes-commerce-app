import path from "node:path";
import react from "@vitejs/plugin-react";
import tailwindcss from "@tailwindcss/vite";
import { defineConfig } from "vite";

export default defineConfig({
  root: path.resolve(__dirname, "src/admin-dev"),
  envDir: path.resolve(__dirname, ".."),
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
    allowedHosts: ["ops.localhost", "localhost"],
  },
  build: {
    outDir: path.resolve(__dirname, "dist/admin-dev"),
    emptyOutDir: true,
    rollupOptions: {
      output: {
        manualChunks(id) {
          if (
            id.includes("node_modules/react-dom") ||
            id.includes("node_modules/react/") ||
            id.includes("node_modules/react-router")
          ) {
            return "react-vendor";
          }
          if (
            id.includes("node_modules/motion") ||
            id.includes("node_modules/framer-motion")
          ) {
            return "motion-vendor";
          }
          if (id.includes("node_modules/zod")) {
            return "zod-vendor";
          }
          if (id.includes("node_modules/lucide-react")) {
            return "icons-vendor";
          }
          if (
            id.includes("node_modules/d3-") ||
            id.includes("node_modules/internmap")
          ) {
            return "d3-vendor";
          }
          if (
            id.includes("node_modules/recharts") ||
            id.includes("node_modules/victory-vendor") ||
            id.includes("node_modules/lodash")
          ) {
            return "recharts-vendor";
          }
        },
      },
    },
  },
});
