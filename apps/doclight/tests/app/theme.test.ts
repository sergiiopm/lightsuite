/** The colors of the window: light until somebody chooses, and its buttons always seen. The five apps have the same ones. */
import type { Page } from "playwright";
import { afterAll, beforeAll, describe, it, vi } from "vitest";
import { openApp } from "./driver";
import { startSession, type Session } from "./session";

let session: Session;
vi.setConfig({ testTimeout: 30_000 });
beforeAll(async () => { session = await startSession(); }, 60_000);
afterAll(() => session.close());

const theme = (page: Page) => page.evaluate(() => document.documentElement.dataset.theme);
/** A Windows with that theme, and what a Doclight of before left saved. */
async function open(windows: "light" | "dark", saved?: string) {
  const { page, app } = await openApp(session, [], { colorScheme: windows });
  if (saved) {
    await page.evaluate((text) => localStorage.setItem("doclight.settings", text), JSON.stringify({ theme: saved, author: "Ana" }));
    await page.reload();
    await page.waitForSelector(".dl-sheet");
  }
  return { page, app };
}

describe("theme", () => {
  it.concurrent("is light with a dark Windows, until somebody changes it", async ({ expect }) => {
    const { page } = await open("dark");
    expect(await theme(page)).toBe("light");
    await page.getByRole("button", { name: "Oscuro" }).click();
    expect(await theme(page)).toBe("dark");
    await page.reload();
    await page.waitForSelector(".dl-sheet");
    expect(await theme(page)).toBe("dark");
    await page.getByRole("button", { name: "Claro" }).click();
    expect(await theme(page)).toBe("light");
    await page.reload();
    await page.waitForSelector(".dl-sheet");
    expect(await theme(page)).toBe("light");
  });

  it.concurrent.for([["dark", "system", "light"], ["dark", "light", "light"], ["light", "dark", "dark"], ["dark", "auto", "dark"], ["light", "auto", "light"]] as const)(
    "with Windows in %s and %s saved, is %s", async ([windows, saved, wanted], { expect }) => {
      expect(await theme((await open(windows, saved)).page)).toBe(wanted);
    });

  it.concurrent("follows Windows when that is what was chosen", async ({ expect }) => {
    const { page } = await open("light", "auto");
    await page.emulateMedia({ colorScheme: "dark" });
    await expect.poll(() => theme(page)).toBe("dark");
  });
});

/** The colors that are painted, not those of the styles: the most frequent one is the ground, and the farthest from it the drawing. */
async function painted(page: Page, button: number) {
  const box = (await page.locator(".window-buttons button").nth(button).boundingBox())!;
  const bytes = await page.screenshot({ clip: { x: box.x + 10, y: box.y + 4, width: box.width - 20, height: box.height - 8 } });
  return page.evaluate(async (base64) => {
    const picture = await createImageBitmap(await (await fetch(`data:image/png;base64,${base64}`)).blob());
    const context = new OffscreenCanvas(picture.width, picture.height).getContext("2d")!;
    context.drawImage(picture, 0, 0);
    const { data } = context.getImageData(0, 0, picture.width, picture.height);
    const count = new Map<string, number>();
    for (let at = 0; at < data.length; at += 4) {
      const color = data.slice(at, at + 3).join();
      count.set(color, (count.get(color) ?? 0) + 1);
    }
    const light = (color: string) => color.split(",").map((part) => Number(part) / 255).map((part) => (part <= 0.04045 ? part / 12.92 : ((part + 0.055) / 1.055) ** 2.4))
      .reduce((sum, part, index) => sum + part * [0.2126, 0.7152, 0.0722][index], 0);
    const contrast = (a: string, b: string) => (Math.max(light(a), light(b)) + 0.05) / (Math.min(light(a), light(b)) + 0.05);
    const ground = [...count].sort((a, b) => b[1] - a[1])[0][0];
    return { ground, contrast: Math.max(...[...count.keys()].map((color) => contrast(color, ground))) };
  }, bytes.toString("base64"));
}

describe.each([false, true])("buttons of the window, dark: %s", (dark) => {
  it.concurrent("are seen at rest, under the pointer and pressed", async ({ expect }) => {
    const { page } = await openApp(session, [], { dark });
    const bar = (await painted(page, 0)).ground;
    for (const [button, name] of ["minimize", "maximize", "close"].entries()) {
      await page.mouse.move(400, 400);
      const rest = await painted(page, button);
      const { x, y, width, height } = (await page.locator(".window-buttons button").nth(button).boundingBox())!;
      await page.mouse.move(x + width / 2, y + height / 2);
      // Windows says when the pointer is over the one that maximizes, because it covers it.
      if (button === 1) await page.locator(".window-buttons button").nth(1).evaluate((element) => { element.dataset.state = "hover"; });
      const over = await painted(page, button);
      await page.mouse.down();
      if (button === 1) await page.locator(".window-buttons button").nth(1).evaluate((element) => { element.dataset.state = "pressed"; });
      const pressed = await painted(page, button);
      // Let go outside, so that nothing happens.
      await page.mouse.move(400, 400);
      await page.mouse.up();
      if (button === 1) await page.locator(".window-buttons button").nth(1).evaluate((element) => { element.dataset.state = "idle"; });
      for (const [state, { contrast }] of Object.entries({ rest, over, pressed })) expect(contrast, `${name}, ${state}`).toBeGreaterThan(4.5);
      expect(rest.ground, name).toBe(bar);
      expect(new Set([rest.ground, over.ground, pressed.ground]).size, `${name}: three states that are told apart`).toBe(3);
      if (button === 2) expect([over.ground, pressed.ground]).toEqual(["196,43,28", "176,42,28"]);
    }
  });
});
