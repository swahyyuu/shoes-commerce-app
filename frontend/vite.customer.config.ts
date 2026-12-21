import path from "node:path";
import react from "@vitejs/plugin-react";
import tailwindcss from "@tailwindcss/vite";
import { defineConfig } from "vite";

export default defineConfig({
  root: path.resolve(__dirname, "src/customer"),
  envDir: path.resolve(__dirname, ".."),
  publicDir: path.resolve(__dirname, "public/customer"),
  plugins: [react(), tailwindcss()],
  resolve: {
    alias: {
      "@common": path.resolve(__dirname, "src/common"),
      "@customer": path.resolve(__dirname, "src/customer"),
      "@aus/shared": path.resolve(__dirname, "../shared"),
    },
  },
  server: {
    host: "127.0.0.1",
    port: 5173,
    strictPort: true,
    allowedHosts: ["shop.localhost", "localhost"],
  },
  preview: {
    host: "127.0.0.1",
    port: 4173,
    strictPort: true,
    allowedHosts: ["shop.localhost", "localhost"],
  },
  build: {
    outDir: path.resolve(__dirname, "dist/customer"),
    emptyOutDir: true,
    rollupOptions: {
      output: {
        manualChunks(id) {
          if (id.includes("node_modules/react-dom") || id.includes("node_modules/react/") || id.includes("node_modules/react-router")) {
            return "react-vendor";
          }
          if (id.includes("node_modules/motion") || id.includes("node_modules/framer-motion")) {
            return "motion-vendor";
          }
          if (id.includes("node_modules/zod")) {
            return "zod-vendor";
          }
          if (id.includes("node_modules/lucide-react")) {
            return "icons-vendor";
          }
        },
      },
    },
  },
});
