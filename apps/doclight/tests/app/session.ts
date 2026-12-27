/** Serves the app or a test page on a free port and drives it in headless Chromium. */
import { rm } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import react from "@vitejs/plugin-react";
import { chromium, type Browser, type BrowserContextOptions, type Page } from "playwright";
import { createServer } from "vite";

export const app = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");

export interface Session {
  url: string;
  browser: Browser;
  open(options?: BrowserContextOptions & { path?: string; dark?: boolean; slow?: string }): Promise<{ page: Page; errors: string[] }>;
  close(): Promise<void>;
}

/** `DOCLIGHT_SLOW=6` makes the processor of the page six times slower, to find what depends on being fast. */
export async function slowDown(page: Page): Promise<void> {
  const rate = Number(process.env.DOCLIGHT_SLOW);
  if (rate > 1) await (await page.context().newCDPSession(page)).send("Emulation.setCPUThrottlingRate", { rate });
}

export async function startSession(root = app): Promise<Session> {
  const cacheDir = path.join(app, `node_modules/.vite-app-${process.pid}-${Date.now()}`);
  const server = await createServer({
    configFile: false,
    root,
    cacheDir,
    plugins: [react()],
    resolve: { alias: { "@": path.join(app, "src") } },
    server: { host: "127.0.0.1", port: 0, hmr: false, watch: null, fs: { allow: [path.resolve(app, "../..")] } },
    logLevel: "error",
  });
  await server.listen();
  const executablePath = process.env.DOCLIGHT_CHROMIUM;
  const browser = await chromium.launch(executablePath ? { executablePath } : {});
  const url = server.resolvedUrls!.local[0];
  return {
    url, browser,
    async open({ path: at = "", dark, slow, ...options } = {}) {
      const context = await browser.newContext({ viewport: { width: 1440, height: 900 }, locale: "es-ES", colorScheme: dark ? "dark" : "light", ...options });
      if (dark) await context.addInitScript(() => localStorage.getItem("doclight.settings") ?? localStorage.setItem("doclight.settings", JSON.stringify({ theme: "dark" })));
      const page = await context.newPage();
      const errors: string[] = [];
      page.on("pageerror", (error) => errors.push(error.stack ?? error.message));
      page.on("console", (message) => {
        if (message.type() === "error" && !/favicon/.test(message.text())) errors.push(message.text());
      });
      await slowDown(page);
      if (slow) await page.route(slow, async (route) => { await new Promise((resolve) => setTimeout(resolve, 2000)); await route.continue(); });
      await page.goto(url + at);
      return { page, errors };
    },
    async close() {
      await browser.close();
      await server.close();
      await rm(cacheDir, { recursive: true, force: true }).catch(() => undefined);
    },
  };
}
