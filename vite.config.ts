import path from "node:path";
import { fileURLToPath } from "node:url";
import { defineConfig } from "vite";

const rootDir = path.dirname(fileURLToPath(import.meta.url));

export default defineConfig({
  root: path.join(rootDir, "client"),
  resolve: {
    alias: {
      "@shared": path.join(rootDir, "shared", "src"),
    },
  },
  server: {
    fs: {
      allow: [".."],
    },
  },
  build: {
    outDir: path.join(rootDir, "dist", "client"),
    emptyOutDir: true,
  },
});
