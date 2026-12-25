/// <reference types="vitest/config" />
import path from "node:path";
import process from "node:process";
import react from "@vitejs/plugin-react";
import { fileURLToPath } from "node:url";
import { defineConfig } from "vite";

const dirname = path.dirname(fileURLToPath(import.meta.url));
const doclight = path.resolve(dirname, "../doclight/src");
const host = process.env.TAURI_DEV_HOST;

export default defineConfig({
  plugins: [react()],
  resolve: {
    // The pieces of the interface are those of Doclight, see docs/sheetlight/DESIGN.md. The first match wins.
    alias: [
      { find: "@/ui/icons", replacement: path.resolve(dirname, "./src/shell/icons.ts") },
      { find: "@/ui", replacement: path.join(doclight, "ui") },
      { find: "@/app", replacement: path.join(doclight, "app") },
      { find: "@doclight", replacement: doclight },
      { find: "@", replacement: path.resolve(dirname, "./src") },
    ],
    // Its files have no node_modules of their own here.
    dedupe: ["react", "react-dom"],
  },
  clearScreen: false,
  server: {
    fs: { allow: ["../.."] },
    port: 1420,
    strictPort: true,
    host: host || false,
    hmr: host
      ? {
          protocol: "ws",
          host,
          port: 1421,
        }
      : undefined,
    watch: {
      ignored: ["**/src-tauri/**"],
    },
  },
  test: {
    include: ["tests/**/*.test.ts", "src/**/*.test.ts"],
    environment: "node",
    setupFiles: ["tests/setup.ts"],
  },
});
