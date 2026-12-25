/** Small helpers shared by the tests that drive the whole app. */
import type { Page } from "playwright";
import type { Session } from "./session";

export async function openApp(session: Session, files: string[] = [], options: Parameters<Session["open"]>[0] = {}) {
  const result = await session.open({ path: files.length ? `?${files.map((file) => `open=${file}`).join("&")}` : "", ...options });
  result.page.setDefaultTimeout(4000);
  await result.page.waitForSelector(".scroll:not(.is-hidden) .dl-sheet", { timeout: 20_000 });
  await result.page.waitForFunction((count) => document.querySelectorAll(".tab").length >= count, Math.max(1, files.length));
  await result.page.waitForTimeout(150);
  return { ...result, app: driver(result.page) };
}

export function driver(page: Page) {
  const text = () => page.locator(".scroll:not(.is-hidden) .dl-stage > .ProseMirror");
  const app = {
    text,
    tabs: () => page.locator(".tab-name").allTextContents(),
    activeTab: () => page.locator(".tab[aria-selected=true] .tab-name").textContent(),
    dirty: () => page.locator(".tab[aria-selected=true] .tab-dot").count().then(Boolean),
    dialog: () => page.locator("dialog[open]"),
    menu: () => page.locator(".ui-pop:popover-open").last(),
    tool: (name: string) => page.locator(".bar").getByRole("button", { name, exact: true }).first(),
    /** Puts the cursor at the end of the first paragraph with this text. */
    async caret(needle: string) {
      await text().getByText(needle).first().click();
      await page.keyboard.press("End");
    },
    /** Selects from the cursor back over this many characters. */
    async selectBack(count: number) {
      for (let index = 0; index < count; index += 1) await page.keyboard.press("Shift+ArrowLeft");
    },
    async command(name: string) {
      await page.keyboard.press("Control+k");
      await page.keyboard.type(name);
      await page.keyboard.press("Enter");
    },
    /** Answers of the next file dialogs. */
    answer: (...paths: (string | null)[]) => page.evaluate((list) => void window.doclight!.dialogs.push(...list), paths),
    saved: (path: string) => page.evaluate((name) => {
      const file = window.doclight!.files.get(name);
      return file ? JSON.stringify(file) : null;
    }, path),
    fail: (method: string, code: string) => page.evaluate(([name, error]) => window.doclight!.failNext(name as "open", error as "unknown"), [method, code]),
    log: () => page.evaluate(() => window.doclight!.log),
  };
  return app;
}
