/** Serves the harness with its own Vite on a free port and opens it in headless Chromium. */
import path from "node:path";
import { fileURLToPath } from "node:url";
import { chromium, type Browser, type BrowserContextOptions, type Page } from "playwright";
import { createServer, type ViteDevServer } from "vite";

const here = path.dirname(fileURLToPath(import.meta.url));
const app = path.resolve(here, "../..");

export interface Session {
  browser: Browser;
  page: Page;
  errors: string[];
  /** Another window, for example with a different pixel ratio. */
  open(options?: BrowserContextOptions): Promise<Page>;
  close(): Promise<void>;
}

export async function startSession(options: BrowserContextOptions = {}): Promise<Session> {
  const server: ViteDevServer = await createServer({
    configFile: false,
    root: path.join(here, "harness"),
    cacheDir: path.join(app, `node_modules/.vite-layout-${process.pid}-${Math.random().toString(36).slice(2)}`),
    resolve: { alias: { "@": path.join(app, "src") } },
    server: { host: "127.0.0.1", port: 0, hmr: false, watch: null, fs: { allow: [path.resolve(app, "../..")] } },
    optimizeDeps: { noDiscovery: true, include: [] },
    logLevel: "error",
  });
  await server.listen();
  const url = server.resolvedUrls!.local[0];
  const browser = await chromium.launch();
  const errors: string[] = [];
  const open = async (extra: BrowserContextOptions = {}) => {
    const context = await browser.newContext({ viewport: { width: 1100, height: 900 }, ...extra });
    const page = await context.newPage();
    page.on("pageerror", (error) => errors.push(error.stack ?? error.message));
    page.on("console", (message) => {
      if (message.type() === "error" && !/favicon|404/.test(message.text())) errors.push(message.text());
    });
    await page.goto(url);
    await page.waitForFunction(() => document.documentElement.dataset.ready === "yes");
    return page;
  };
  const page = await open(options);
  return {
    browser, page, errors, open,
    async close() {
      await browser.close();
      await server.close();
    },
  };
}
