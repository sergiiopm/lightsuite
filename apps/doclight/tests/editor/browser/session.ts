/** Serves the harness on a free port and opens it in headless Chromium. */
import path from "node:path";
import { fileURLToPath } from "node:url";
import { chromium, type Page } from "playwright";
import { createServer } from "vite";

const here = path.dirname(fileURLToPath(import.meta.url));
const app = path.resolve(here, "../../..");

export interface Session {
  page: Page;
  errors: string[];
  close(): Promise<void>;
}

export async function startSession(): Promise<Session> {
  const server = await createServer({
    configFile: false,
    root: here,
    cacheDir: path.join(app, `node_modules/.vite-editor-${process.pid}`),
    resolve: { alias: { "@": path.join(app, "src") } },
    server: { host: "127.0.0.1", port: 0, hmr: false, watch: null, fs: { allow: [path.resolve(app, "../..")] } },
    optimizeDeps: { noDiscovery: true, include: [] },
    logLevel: "error",
  });
  await server.listen();
  const browser = await chromium.launch();
  const context = await browser.newContext({ viewport: { width: 1000, height: 900 } });
  const page = await context.newPage();
  const errors: string[] = [];
  page.on("pageerror", (error) => errors.push(error.stack ?? error.message));
  page.on("console", (message) => {
    if (message.type() === "error" && !/favicon|404/.test(message.text())) errors.push(message.text());
  });
  await page.goto(server.resolvedUrls!.local[0]);
  await page.waitForFunction(() => document.documentElement.dataset.ready === "yes");
  return {
    page, errors,
    async close() {
      await browser.close();
      await server.close();
    },
  };
}
