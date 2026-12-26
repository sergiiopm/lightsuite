import path from "node:path";
import react from "@vitejs/plugin-react";
import { fileURLToPath } from "node:url";
import { defineConfig } from "vite";

const here = path.dirname(fileURLToPath(import.meta.url));

export default defineConfig({
  plugins: [react()],
  resolve: {
    alias: {
      // What the apps share still lives in Doclight, as for Slidelight and Prooflight.
      "@": path.resolve(here, "../doclight/src"),
      "~": path.resolve(here, "src"),
      marks: path.resolve(here, "../../packages/brand/marks"),
      // Its files have no node_modules above them.
      react: path.resolve(here, "node_modules/react"),
      "react-dom": path.resolve(here, "node_modules/react-dom"),
    },
  },
  clearScreen: false,
  server: {
    port: 1450,
    strictPort: true,
    fs: { allow: [path.resolve(here, "../..")] },
    watch: { ignored: ["**/src-tauri/**"] },
  },
  build: {
    target: "chrome120",
  },
});
