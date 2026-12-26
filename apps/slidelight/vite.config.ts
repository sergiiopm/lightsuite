import path from "node:path";
import react from "@vitejs/plugin-react";
import { fileURLToPath } from "node:url";
import { defineConfig } from "vite";

const here = path.dirname(fileURLToPath(import.meta.url));

export default defineConfig({
  plugins: [react()],
  resolve: {
    alias: {
      // What both apps share still lives in Doclight. See ARCHITECTURE.md, "Borrowed from Doclight".
      "@": path.resolve(here, "../doclight/src"),
      "~": path.resolve(here, "src"),
      // Its files have no node_modules above them.
      react: path.resolve(here, "node_modules/react"),
      "react-dom": path.resolve(here, "node_modules/react-dom"),
    },
  },
  clearScreen: false,
  server: {
    port: 1430,
    strictPort: true,
    fs: { allow: [path.resolve(here, "../..")] },
    watch: { ignored: ["**/src-tauri/**"] },
  },
  build: {
    target: "chrome120",
    chunkSizeWarningLimit: 700,
    // The second page is the window that the audience sees.
    rollupOptions: { input: { main: path.resolve(here, "index.html"), show: path.resolve(here, "show.html") } },
  },
});
