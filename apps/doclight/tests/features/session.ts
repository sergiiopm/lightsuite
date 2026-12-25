/** One Vite server and one headless browser for the suites that need a page. */
import path from "node:path";
import { fileURLToPath } from "node:url";
import { existsSync } from "node:fs";
import tailwind from "@tailwindcss/vite";
import react from "@vitejs/plugin-react";
import { chromium, type Page } from "playwright";
import { createServer } from "vite";
import { slowDown } from "../app/session";
import type { FeatureHarness } from "./harness/main";

declare global {
  interface Window { h: FeatureHarness }
}
const here = path.dirname(fileURLToPath(import.meta.url));
const app = path.resolve(here, "../..");
/** `DOCLIGHT_CHROME` points to another headless Chromium when Playwright's own is not installed. */
const executablePath = process.env.DOCLIGHT_CHROME && existsSync(process.env.DOCLIGHT_CHROME) ? process.env.DOCLIGHT_CHROME : undefined;
const shots = process.env.DOCLIGHT_SHOTS;

export interface FeaturePage {
  page: Page;
  errors: string[];
  shot(name: string): Promise<void>;
  close(): Promise<void>;
}

export async function openFeatures(viewport = { width: 1440, height: 900 }): Promise<FeaturePage> {
  const server = await createServer({
    configFile: false, root: path.join(here, "harness"), logLevel: "error", plugins: [react(), tailwind()],
    cacheDir: path.join(app, `node_modules/.vite-features-${process.pid}`),
    resolve: { alias: { "@": path.join(app, "src") }, dedupe: ["react", "react-dom"] },
    server: { host: "127.0.0.1", port: 0, hmr: false, watch: null, fs: { allow: [path.resolve(app, "../..")] } },
    optimizeDeps: { include: ["react", "react-dom", "react-dom/client", "react/jsx-runtime", "react/jsx-dev-runtime"] },
  });
  await server.listen();
  const browser = await chromium.launch({ executablePath });
  const context = await browser.newContext({ viewport, locale: "es-ES" });
  const page = await context.newPage();
  page.setDefaultTimeout(4000);
  const errors: string[] = [];
  page.on("pageerror", (error) => errors.push(error.stack ?? error.message));
  page.on("console", (message) => {
    if (message.type() === "error" && !/favicon|404/.test(message.text())) errors.push(message.text());
  });
  await slowDown(page);
  await page.goto(server.resolvedUrls!.local[0], { timeout: 60_000 });
  await page.waitForFunction(() => document.documentElement.dataset.ready === "yes", undefined, { timeout: 60_000 });
  await page.evaluate(() => window.h.setLanguage("es"));
  return {
    page, errors,
    async shot(name) {
      if (!shots) return;
      for (const theme of ["light", "dark"] as const) {
        await page.evaluate((value) => window.h.theme(value), theme);
        await page.waitForTimeout(200);
        await page.screenshot({ path: path.join(shots, `${name}-${theme}.png`) });
      }
      await page.evaluate(() => window.h.theme("light"));
    },
    async close() {
      await browser.close();
      await server.close();
    },
  };
}
