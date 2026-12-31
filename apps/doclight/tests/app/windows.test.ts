/** A document that goes to another window. Each page is one, and the test carries what they send, as Rust does in the app. */
import type { Page } from "playwright";
import { afterAll, beforeAll, it, vi, type ExpectStatic } from "vitest";
import { openApp } from "./driver";
import { startSession, type Session } from "./session";

vi.setConfig({ testTimeout: 30_000, hookTimeout: 60_000 });

let session: Session;
beforeAll(async () => {
  session = await startSession();
  await (await openApp(session)).page.context().close();
});
afterAll(() => session.close());

const sent = (page: Page) => page.evaluate(() => window.doclight!.sent.at(-1)!);
/** Another window that begins with what this one sent. */
async function newWindow(from: Page) {
  const parcel = await sent(from);
  const context = await session.browser.newContext({ viewport: { width: 1440, height: 900 }, locale: "es-ES" });
  await context.addInitScript((value) => sessionStorage.setItem("doclight-arrivals", JSON.stringify([value])), parcel);
  const page = await context.newPage();
  const errors: string[] = [];
  page.on("pageerror", (error) => errors.push(error.stack ?? error.message));
  page.on("console", (message) => { if (message.type() === "error") errors.push(message.text()); });
  await page.goto(session.url);
  await page.waitForSelector(".tab");
  const { driver } = await import("./driver");
  return { page, errors, app: driver(page) };
}
const tabMenu = async (page: Page, name: string) => {
  await page.getByRole("tab", { name }).click({ button: "right" });
  return page.locator(".ui-pop:popover-open").getByRole("menuitem");
};
const text = (page: Page) => page.locator(".scroll:not(.is-hidden) .dl-stage > .ProseMirror").innerText();
/** Without the whole text of the document in the message of a failure. */
const has = (page: Page, words: string) => text(page).then((all) => all.includes(words));

it.concurrent("goes with what is not saved, what can be undone and its place", async ({ expect }) => {
  const { page, app, errors } = await openApp(session, ["50-contract-es.docx", "52-long-report-es.docx"]);
  await page.locator(".scroll:not(.is-hidden)").evaluate((element) => { element.scrollTop = 2600; });
  const words = await page.locator(".scroll:not(.is-hidden) .ProseMirror p").evaluateAll((all) =>
    all.find((one) => one.getBoundingClientRect().top > 250 && one.textContent!.length > 40)!.textContent!);
  await app.caret(words.slice(0, 40));
  await page.keyboard.type(" Uno.");
  await page.waitForTimeout(1000);
  await page.keyboard.press("Enter");
  await page.keyboard.type("Dos.");
  await page.keyboard.press("Control+z");
  expect(await app.dirty()).toBe(true);
  const top = await page.locator(".scroll:not(.is-hidden)").evaluate((element) => element.scrollTop);
  const before = await text(page);

  await (await tabMenu(page, "52-long-report-es")).getByText("Mover a una ventana nueva").click();
  await expect.poll(app.tabs).toEqual(["50-contract-es"]);
  const there = await newWindow(page);
  await expect.poll(there.app.tabs).toEqual(["52-long-report-es"]);
  expect(await there.app.dirty()).toBe(true);
  expect(await text(there.page) === before).toBe(true);
  expect(await there.page.locator(".scroll:not(.is-hidden)").evaluate((element) => element.scrollTop)).toBeCloseTo(top, -1);

  // Where the cursor was, and with the change that was undone waiting to be done again.
  await there.page.keyboard.press("Control+y");
  await expect.poll(() => has(there.page, "Uno.\n")).toBe(true);
  await there.page.keyboard.type(" Tres.");
  expect(await has(there.page, "Dos. Tres.")).toBe(true);
  // Back to what the file has.
  for (let step = 0; step < 8 && await there.app.dirty(); step += 1) await there.page.keyboard.press("Control+z");
  expect(await there.app.dirty()).toBe(false);
  await there.page.keyboard.press("Control+y");
  await expect.poll(there.app.dirty).toBe(true);
  await there.page.keyboard.press("Control+s");
  await expect.poll(there.app.dirty).toBe(false);
  expect(await there.app.saved("52-long-report-es.docx")).toContain("Uno.");
  expect([...errors, ...there.errors]).toEqual([]);
});

it.concurrent("arrives beside the documents of another window, in the place of an empty one", async ({ expect }) => {
  const { page, app, errors } = await openApp(session, ["04-chatgpt.md", "50-contract-es.docx"]);
  await page.evaluate(() => window.doclight!.setWindows([{ label: "w2", title: "Contrato" }]));
  await page.getByRole("tab", { name: "04-chatgpt.md" }).click();
  await page.keyboard.type("Hola ");
  await (await tabMenu(page, "04-chatgpt.md")).getByText("Mover a la otra ventana").click();
  await expect.poll(app.tabs).toEqual(["50-contract-es"]);
  const parcel = await sent(page);
  expect(parcel.to).toBe("w2");

  const other = await openApp(session);
  await other.page.evaluate((value) => window.doclight!.receive(value), parcel);
  await expect.poll(other.app.tabs).toEqual(["04-chatgpt.md"]);
  expect(await other.app.dirty()).toBe(true);
  await other.page.keyboard.type("y adiós ");
  await other.page.keyboard.press("Control+s");
  await expect.poll(other.app.dirty).toBe(false);
  expect(JSON.parse((await other.app.saved("04-chatgpt.md"))!).text).toContain("Hola y adiós ");

  // The one that was left alone takes its window with it.
  await page.keyboard.type("Mas ");
  await page.keyboard.press("Control+s");
  await expect.poll(app.dirty).toBe(false);
  await (await tabMenu(page, "50-contract-es")).getByText("Mover a la otra ventana").click();
  await expect.poll(() => app.log().then((log) => log.includes("requestClose"))).toBe(true);
  await other.page.evaluate((value) => window.doclight!.receive(value), await sent(page));
  await expect.poll(other.app.tabs).toEqual(["04-chatgpt.md", "50-contract-es"]);
  expect(await other.app.dirty()).toBe(false);
  expect(await has(other.page, "Mas ")).toBe(true);
  expect([...errors, ...other.errors]).toEqual([]);
});

it.concurrent("comes back to its place if no window takes it", async ({ expect }) => {
  const { page, app } = await openApp(session, ["50-contract-es.docx", "04-chatgpt.md", "52-long-report-es.docx"]);
  await page.getByRole("tab", { name: "04-chatgpt.md" }).click();
  await page.keyboard.type("Hola ");
  await app.fail("sendDocument", "unknown");
  await (await tabMenu(page, "04-chatgpt.md")).getByText("Mover a una ventana nueva").click();
  await page.getByText("04-chatgpt.md no se ha podido llevar a otra ventana").waitFor();
  expect(await app.log()).toContain("giveUpWindow w2");
  expect(await app.tabs()).toEqual(["50-contract-es", "04-chatgpt.md", "52-long-report-es"]);
  expect(await app.activeTab()).toBe("04-chatgpt.md");
  await page.keyboard.type("y adiós ");
  expect(await has(page, "Hola y adiós ")).toBe(true);
  await page.keyboard.press("Control+z");
  expect(await has(page, "adiós")).toBe(false);
});

it.concurrent("takes with it the header that is being written and the notices", async ({ expect }) => {
  const { page, app, errors } = await openApp(session, ["50-contract-es.docx", "30-comments-threads-en.docx"]);
  await page.evaluate(() => window.doclight!.changeOnDisk({ id: "browser-3", kind: "changed" }));
  const notices = () => page.locator(".notice p").allTextContents();
  await app.command("Encabezado");
  await page.keyboard.type("Mi encabezado");
  const said = await notices();
  await (await tabMenu(page, "30-comments-threads-en")).getByText("Mover a una ventana nueva").click();
  await expect.poll(app.tabs).toEqual(["50-contract-es"]);
  expect(await notices()).toEqual([]);
  const there = await newWindow(page);
  await there.page.getByText("Mi encabezado").first().waitFor();
  expect(await there.page.locator(".notice p").allTextContents()).toEqual(said);
  await there.page.keyboard.press("Control+z");
  await expect.poll(() => there.page.getByText("Mi encabezado").count()).toBe(0);
  expect([...errors, ...there.errors]).toEqual([]);
});

it.concurrent("a tab pulled out of the bar goes to a window under the pointer, and one alone moves its window", async ({ expect }) => {
  const { page, app, errors } = await openApp(session, ["50-contract-es.docx", "04-chatgpt.md", "52-long-report-es.docx"]);
  const box = (await page.getByRole("tab", { name: "04-chatgpt.md" }).boundingBox())!;
  const bar = (await page.locator(".tabs").boundingBox())!;
  const [x, y] = [box.x + 30, box.y + 12];
  await page.mouse.move(x, y);
  await page.mouse.down();
  // Along the bar it only changes its place, and a hand that trembles does not pull it out.
  await page.mouse.move(x - 60, y + 20, { steps: 4 });
  await page.mouse.move(x, bar.y + bar.height + 15, { steps: 4 });
  expect(await page.locator(".tab[data-dragging]").count()).toBe(1);
  expect(await app.tabs()).toHaveLength(3);
  await page.mouse.move(x, bar.y + bar.height + 40, { steps: 4 });
  await expect.poll(app.tabs).toEqual(["50-contract-es", "52-long-report-es"]);
  await expect.poll(() => sent(page).then((parcel) => parcel?.held)).toEqual({ x: bar.x + 30, y, name: "04-chatgpt.md" });
  await page.mouse.up();
  expect(await page.locator(".tab[data-dragging]").count()).toBe(0);
  // While the mouse carries the window it is still over the tab, and that is not to ask what the tab is.
  const there = await newWindow(page);
  const tip = there.page.locator(".ui-tip:popover-open");
  await there.page.mouse.move(bar.x + 30, y);
  await there.page.waitForTimeout(700);
  expect(await tip.count()).toBe(0);
  await there.page.mouse.move(bar.x + 34, y + 2);
  await there.page.locator(".new-tab").hover();
  await tip.waitFor();

  // Out by the side, as when there is another screen there. The hand is so quick that its first move is already out of the tab.
  const last = (await page.getByRole("tab", { name: "52-long-report-es" }).boundingBox())!;
  await page.mouse.move(last.x + 20, last.y + 10);
  await page.mouse.down();
  await page.mouse.move(1430, last.y + 10);
  expect(await app.tabs()).toHaveLength(2);
  await page.mouse.move(1480, last.y + 10);
  await expect.poll(app.tabs).toEqual(["50-contract-es"]);
  await page.mouse.up();

  // In an instant, and all that comes is where the button is let go.
  await page.evaluate(() => window.doclight!.openFiles(["01-simple.txt"]));
  await expect.poll(app.tabs).toHaveLength(2);
  const flicked = (await page.getByRole("tab", { name: "01-simple.txt" }).boundingBox())!;
  await page.mouse.move(flicked.x + 20, flicked.y + 10);
  await page.mouse.down();
  await (await page.context().newCDPSession(page)).send("Input.dispatchMouseEvent", { type: "mouseReleased", x: 700, y: 400, button: "left", clickCount: 1 });
  await expect.poll(app.tabs).toEqual(["50-contract-es"]);

  const only = (await page.getByRole("tab").boundingBox())!;
  await page.mouse.move(only.x + 20, only.y + 10);
  await page.mouse.down();
  await page.mouse.move(only.x + 60, only.y + 40, { steps: 5 });
  await page.mouse.up();
  await page.keyboard.type("Sigue ");
  expect(await has(page, "Sigue ")).toBe(true);
  expect((await app.log()).filter((line) => line === "drag")).toHaveLength(1);
  expect(await app.tabs()).toEqual(["50-contract-es"]);
  expect(errors).toEqual([]);
});

it.concurrent("a tab with a short name is taken by its middle, and closes only by its edge", async ({ expect }) => {
  const { page, app, errors } = await openApp(session, ["50-contract-es.docx"]);
  await page.evaluate(() => window.doclight!.openFiles(["01-simple.txt"]));
  await expect.poll(app.tabs).toHaveLength(2);
  await page.locator(".tab-name").first().evaluate((name) => { name.textContent = "dos"; });
  const tab = (await page.locator(".tab").first().boundingBox())!;
  const close = (await page.locator(".tab-close").first().boundingBox())!;
  expect([tab.width, tab.x + tab.width - close.x - close.width]).toEqual([92, 6]);
  await page.locator(".tab").first().click();
  expect(await app.tabs()).toHaveLength(2);
  expect(await page.locator(".tab").first().getAttribute("aria-selected")).toBe("true");
  expect(errors).toEqual([]);
});

it.concurrent("a file open in another window is shown there, and the last tab closes its window", async ({ expect }) => {
  const { page, app, errors } = await openApp(session, ["50-contract-es.docx"]);
  await page.evaluate(() => window.doclight!.setWindows([{ label: "w2", title: "04-chatgpt.md" }]));
  await app.fail("open", "alreadyOpen");
  await app.answer("04-chatgpt.md");
  await page.keyboard.press("Control+o");
  await expect.poll(() => app.log().then((log) => log.some((line) => line.startsWith("open 04-chatgpt.md")))).toBe(true);
  expect(await app.tabs()).toEqual(["50-contract-es"]);

  await page.evaluate(() => window.doclight!.openFiles(["04-chatgpt.md"]));
  await expect.poll(app.activeTab).toBe("04-chatgpt.md");
  await page.evaluate(() => window.doclight!.showDocument("browser-2"));
  await expect.poll(app.activeTab).toBe("50-contract-es");

  await page.keyboard.press("Control+w");
  await page.keyboard.press("Control+w");
  await expect.poll(() => app.log().then((log) => log.includes("requestClose"))).toBe(true);
  expect(await app.tabs()).toEqual([]);
  expect(errors).toEqual([]);
});

it.concurrent("the language, the theme and the colors used are those of every window", async ({ expect }) => {
  const { page, errors } = await openApp(session);
  const other = await page.context().newPage();
  await other.goto(session.url);
  await other.waitForSelector(".tab");
  await other.keyboard.press("Control+k");
  await other.keyboard.type("Interfaz en inglés");
  await other.keyboard.press("Enter");
  await expect.poll(() => page.evaluate(() => document.documentElement.lang)).toBe("en");
  await page.getByRole("button", { name: "New document" }).waitFor();
  await page.keyboard.press("Control+k");
  await page.keyboard.type("Switch between light and dark");
  await page.keyboard.press("Enter");
  await expect.poll(() => other.evaluate(() => getComputedStyle(document.body).colorScheme + document.documentElement.dataset.theme)).toContain("dark");
  // The zoom is of each one.
  await page.keyboard.press("Control+Alt++");
  await page.waitForTimeout(200);
  const zoom = (one: Page) => one.locator(".status").innerText();
  expect(await zoom(page)).toContain("110");
  expect(await zoom(other)).toContain("100");
  expect(errors).toEqual([]);
});

/** A window that the mouse has over the bar, with its tab held 30 pixels from its start. */
const bring = (page: Page, x: number, more: { turn?: number; dropped?: boolean; name?: string } = {}) => page.evaluate((guest) => {
  const { left } = document.querySelector(".tabs")!.getBoundingClientRect();
  window.doclight!.bring({ name: "04-chatgpt.md", held: left + 30, turn: 1, dropped: false, ...guest });
}, { x, ...more });
const guestTab = (page: Page) => page.locator(".tab[data-guest]");
/** What another window sends when it is let go over the bar of this one. */
async function letGo(expect: ExpectStatic, name = "04-chatgpt.md") {
  const { page, app, errors } = await openApp(session, [name]);
  await page.keyboard.type("Hola ");
  await page.evaluate(() => window.doclight!.join("main"));
  await expect.poll(() => page.evaluate(() => window.doclight!.sent.length)).toBe(1);
  await expect.poll(() => app.log().then((log) => log.includes("requestClose"))).toBe(true);
  expect(errors).toEqual([]);
  const parcel = await sent(page);
  await page.context().close();
  return parcel;
}
const boxes = (page: Page) => page.locator("[role=tab]").evaluateAll((all) => all.map((one) => one.getBoundingClientRect().toJSON() as DOMRect));

it.concurrent("a window over the bar is seen as a tab under the pointer, and stays where the others make room", async ({ expect }) => {
  const parcel = await letGo(expect);
  expect(parcel.to).toBe("main");
  for (const place of [0, 1, 2]) {
    const { page, app, errors } = await openApp(session, ["50-contract-es.docx", "52-long-report-es.docx"]);
    const before = await boxes(page);
    const x = [before[0].left + 32, before[1].left + 32, before[1].right + 200][place];
    await bring(page, x);
    await expect.poll(app.log).toContain("guestShown");
    const tab = (await guestTab(page).boundingBox())!;
    // One to one with the pointer, by the place where it was taken, and never further than the last place.
    expect(tab.x).toBeCloseTo(Math.min(x - 30, before[1].right), 0);
    expect(await page.locator("[role=tab]").count()).toBe(2);
    await bring(page, x, { dropped: true });
    await page.waitForTimeout(250);
    const seen = (await guestTab(page).boundingBox())!;
    const others = await boxes(page);
    await page.evaluate((value) => window.doclight!.receive(value), parcel);
    const names = ["50-contract-es", "52-long-report-es"].toSpliced(place, 0, "04-chatgpt.md");
    await expect.poll(app.tabs).toEqual(names);
    expect(await guestTab(page).count()).toBe(0);
    expect(await app.activeTab()).toBe("04-chatgpt.md");
    expect(await app.dirty()).toBe(true);
    // Nothing moves when its document comes, apart from the name of the one that is not chosen any more.
    const after = await boxes(page);
    expect(Math.abs(after[place].left - seen.x)).toBeLessThan(12);
    expect(after.length).toBe(others.length + 1);
    expect(await page.locator("[role=tab]").evaluateAll((all) => all.every((one) => !(one as HTMLElement).style.transform))).toBe(true);
    await page.keyboard.type("y sigue ");
    expect(await has(page, "Hola y sigue ")).toBe(true);
    expect(errors).toEqual([]);
    await page.context().close();
  }
});

it.concurrent("a window that leaves the bar leaves it as it was, and can come back", async ({ expect }) => {
  const { page, app, errors } = await openApp(session, ["50-contract-es.docx", "52-long-report-es.docx"]);
  const before = await boxes(page);
  await bring(page, before[0].left + 32);
  await guestTab(page).waitFor();
  await page.waitForTimeout(250);
  expect((await boxes(page))[0].left).toBeGreaterThan(before[0].left + 80);
  await page.evaluate(() => window.doclight!.bring(null));
  await expect.poll(() => guestTab(page).count()).toBe(0);
  await expect.poll(() => boxes(page)).toEqual(before);
  await bring(page, before[1].right, { turn: 2 });
  await guestTab(page).waitFor();
  expect((await app.log()).filter((line) => line === "guestShown")).toHaveLength(2);
  // A tab of this window closes meanwhile.
  await page.evaluate(() => window.doclight!.openFiles(["01-simple.txt"]));
  await expect.poll(app.tabs).toHaveLength(4);
  expect(await app.tabs()).toEqual(["50-contract-es", "52-long-report-es", "01-simple.txt", "04-chatgpt.md"]);
  await page.evaluate(() => window.doclight!.bring(null));
  await expect.poll(app.tabs).toEqual(["50-contract-es", "52-long-report-es", "01-simple.txt"]);
  expect(errors).toEqual([]);
});

it.concurrent("a full bar scrolls to the place that is wanted", async ({ expect }) => {
  const parcel = await letGo(expect);
  const files = ["50-contract-es.docx", "52-long-report-es.docx", "51-proposal-en.docx", "30-comments-threads-en.docx", "01-simple.txt"];
  const { page, app, errors } = await openApp(session, files);
  await page.setViewportSize({ width: 620, height: 600 });
  const bar = page.locator(".tabs");
  const scrolled = () => bar.evaluate((element) => element.scrollLeft);
  await page.waitForTimeout(200);
  const { x: left, width } = (await bar.boundingBox())!;
  expect(await bar.evaluate((element) => element.scrollWidth > element.clientWidth + 100)).toBe(true);
  await bar.evaluate((element) => { element.scrollLeft = 9999; });
  expect(await scrolled()).toBeGreaterThan(50);
  // The hand still moves a little all the time, and that does not stop it.
  for (let step = 0; step < 60 && await scrolled() > 0; step += 1) {
    await bring(page, left + 4 + (step % 2));
    await page.waitForTimeout(30);
  }
  expect(await scrolled()).toBe(0);
  await bring(page, left + 31, { dropped: true });
  await page.evaluate((value) => window.doclight!.receive(value), parcel);
  await expect.poll(() => app.tabs().then((tabs) => tabs[0])).toBe("04-chatgpt.md");
  // To the other end, with the hand still.
  await bring(page, left + width - 4, { turn: 2, name: "otro" });
  await expect.poll(() => bar.evaluate((element) => element.scrollWidth - element.clientWidth - element.scrollLeft), { timeout: 4000 }).toBeLessThan(2);
  expect(errors).toEqual([]);
});

it.concurrent("takes no tabs under a dialog, and a notice does not matter", async ({ expect }) => {
  const { page, errors } = await openApp(session, ["50-contract-es.docx"]);
  const bar = () => page.evaluate(() => window.doclight!.bar);
  const tabs = (await page.locator(".tabs").boundingBox())!;
  const buttons = (await page.locator(".window-buttons").boundingBox())!;
  await expect.poll(bar).toEqual({ x: tabs.x, y: 0, width: buttons.x - tabs.x, height: tabs.height });
  await page.evaluate(() => window.doclight!.changeOnDisk({ id: "browser-2", kind: "changed" }));
  await page.locator(".notice").waitFor();
  expect(await bar()).not.toBeNull();
  await page.keyboard.press("Control+k");
  await expect.poll(bar).toBeNull();
  await page.keyboard.press("Escape");
  await expect.poll(bar).not.toBeNull();
  await page.setViewportSize({ width: 900, height: 700 });
  await expect.poll(() => bar().then((area) => area?.width)).toBe(buttons.x - tabs.x - 540);
  expect(errors).toEqual([]);
});

it.concurrent("a window whose document does not go is seen again with it", async ({ expect }) => {
  const { page, app } = await openApp(session, ["04-chatgpt.md"]);
  await page.keyboard.type("Hola ");
  await app.fail("sendDocument", "unknown");
  await page.evaluate(() => window.doclight!.join("w2"));
  await expect.poll(app.log).toContain("joinEnded");
  expect(await app.log()).not.toContain("requestClose");
  await page.keyboard.type("y adiós ");
  expect(await has(page, "Hola y adiós ")).toBe(true);
  // An empty one goes too, and takes no place of another.
  const empty = await openApp(session);
  await empty.page.evaluate(() => window.doclight!.join("main"));
  await expect.poll(() => empty.app.log().then((log) => log.includes("requestClose"))).toBe(true);
  const other = await openApp(session);
  await bring(other.page, 400, { dropped: true });
  await guestTab(other.page).waitFor();
  await other.page.evaluate((value) => window.doclight!.receive(value), await sent(empty.page));
  await expect.poll(other.app.tabs).toHaveLength(2);
  expect(other.errors).toEqual([]);
});
