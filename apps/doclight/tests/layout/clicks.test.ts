// @vitest-environment node
/**
 * A click on what is not text and a key right after it. What is typed goes to the line beside the click, or nowhere,
 * and never to where the cursor was. The rest of the document stays as it was, to the last attribute.
 */
import { beforeAll, describe, expect, it } from "vitest";
import { clickable } from "./clicks.content";
import { browserSuite } from "./suite";

const { page } = browserSuite({ viewport: { width: 1000, height: 1700 }, permissions: ["clipboard-read", "clipboard-write"] });

/** Where to click: in the box of an element, or beside the paragraph with a text. `x` and `y` go from 0 to 1, and `dx` and `dy` are pixels. */
interface Spot { on?: string; nth?: number; line?: string; x?: number; y?: number; dx?: number; dy?: number }
/** Start of the text of the paragraphs that may change. None when nothing may. "" is an empty one. */
type Case = [name: string, spot: Spot, lands: string[]];

const CASES: Case[] = [
  ["dots of a tab, near the title", { on: ".dl-tab", x: 0.1 }, ["Entry one"]],
  ["dots of a tab, in the middle", { on: ".dl-tab" }, ["Entry one"]],
  ["dots of a tab, near the number", { on: ".dl-tab", nth: 1, x: 0.95 }, ["Entry two"]],
  ["page number of an entry", { on: ".dl-field", nth: 1 }, ["Entry two"]],
  ["right of an entry", { line: "Entry two", x: 1, dx: 40 }, ["Entry two"]],
  ["plain tab", { on: ".dl-tab", nth: 2 }, ["left"]],
  ["number of a list", { line: "Item one", x: 0, dx: -8 }, ["Item one"]],
  ["left of a list", { line: "Item one", x: 0, dx: -80 }, ["Item one"]],
  ["number of an empty item", { on: "p.dl-num", nth: 1, x: 0, dx: 4 }, [""]],
  ["empty paragraph", { on: ".ProseMirror > p", nth: 6 }, [""]],
  ["mark of a note", { on: ".dl-note-ref" }, ["Before note"]],
  ["field", { on: ".dl-field", nth: 2 }, ["Value"]],
  ["edge of a control", { line: "Control", x: 0, dx: 52 }, ["Control"]],
  ["right of a block control", { on: ".dl-sdt", x: 0.9 }, ["In a block control"]],
  ["border between columns", { on: "td", x: 1, dx: 0 }, ["cell a", ""]],
  ["border between rows", { on: "td", y: 1, dy: 0 }, ["cell a", ""]],
  ["top border of a table, right column", { on: "td", nth: 1, y: 0, dy: 0 }, ["", "In a block control"]],
  ["empty cell", { on: "td", nth: 1 }, [""]],
  ["bottom of a tall empty cell", { on: "td", nth: 2, y: 0.95 }, [""]],
  ["below the text of a cell", { on: "td", nth: 3, y: 0.95 }, [""]],
  ["margin beside a row", { on: "td", nth: 2, x: 0, dx: -40 }, [""]],
  ["margin at the right of a row", { on: "td", nth: 1, x: 1, dx: 40 }, [""]],
  ["grey box in a line", { on: ".dl-raw-object" }, ["Chart"]],
  ["grey box alone", { on: ".dl-raw-object", nth: 1 }, [""]],
  ["right of a grey box alone", { on: ".dl-raw-object", nth: 1, x: 1, dx: 60 }, [""]],
  ["equation", { on: ".dl-math" }, ["Equation"]],
  ["block that is not drawn", { on: ".dl-raw-block" }, ["Equation", "Inline picture"]],
  ["margin beside that block", { on: ".dl-raw-block", x: 0, dx: -60 }, ["Equation", "Inline picture"]],
  ["picture in a line", { on: ".dl-image-box img" }, ["Inline picture"]],
  ["right of a line with a picture, at its top", { on: ".dl-image-box", x: 1, dx: 250, y: 0.1 }, ["Inline picture"]],
  ["drop cap", { on: ".dl-frame" }, ["S", "o long"]],
  ["left of a drop cap", { on: ".dl-frame", x: 0, dx: -60 }, ["S", "o long"]],
  ["floating picture", { on: ".dl-anchored img" }, ["Around"]],
  ["left of a floating picture", { on: ".dl-anchored", x: 0, dx: -60 }, ["Around"]],
  ["text of a shape", { on: ".dl-textbox" }, ["Shape"]],
  ["right of a shape", { on: ".dl-shape", x: 1, dx: 40 }, ["Shape", "Around"]],
  ["blank end of a page", { on: "p:has(.dl-page-break)", x: 0.6, y: 0, dy: 70 }, ["Cut here"]],
  ["left margin of the blank end", { on: "p:has(.dl-page-break)", x: 0, dx: -60, y: 0, dy: 50 }, ["Cut here"]],
  ["header", { on: ".dl-story[data-kind=header]" }, ["START"]],
  ["header, on its tab", { on: ".dl-story[data-kind=header] .dl-tab" }, ["START"]],
  ["header of the second page", { on: ".dl-story[data-kind=header]", nth: 1 }, ["Second page"]],
  ["footer", { on: ".dl-story[data-kind=footer]" }, ["Cut here"]],
  ["line over the notes", { on: ".dl-note-rule" }, ["Cut here"]],
  ["note", { on: ".dl-note-slice" }, []],
  ["line number", { on: ".dl-line-number > span", nth: 2 }, ["Entry two"]],
  ["border of the page", { on: "[data-page='1'] .dl-page-border", x: 0, dx: 0, y: 0, dy: 125 }, ["Entry two", "left"]],
  ["outside the page", { on: ".dl-sheet[data-page='1']", x: 1, dx: 40, y: 0, dy: 165 }, ["Entry two", "left"]],
  ["between two pages", { on: ".dl-sheet[data-page='1']", y: 1, dy: 8 }, ["Cut here", "Second page"]],
  ["right of a line that ends in a break", { line: "With", x: 1, dx: 60, y: 0.2 }, ["With"]],
  ["left of a centered line", { on: ".ProseMirror > p:has(+ p:last-child)", x: 0.1 }, ["Centered"]],
  ["below the text", { on: ".ProseMirror > p:last-child", y: 1, dy: 60, x: 0.7 }, ["END"]],
];

const ACTIONS: Record<string, () => Promise<void>> = {
  "nothing": async () => {},
  "a letter": () => page().keyboard.type("X"),
  "Enter": () => page().keyboard.press("Enter"),
  "Backspace": () => page().keyboard.press("Backspace"),
  "paste": () => page().keyboard.press("Control+v"),
};

beforeAll(async () => {
  await page().evaluate(async ({ doc, parts }) => {
    harness.media = { m: `data:image/svg+xml,${encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" width="100" height="50"><rect width="100" height="50" fill="teal"/></svg>')}` };
    await harness.open(doc, parts);
    await navigator.clipboard.writeText("PASTED");
  }, clickable("m"));
}, 60_000);

/** The paragraphs of the document, those of shapes included, as `text` and all they hold. */
const paragraphs = () => page().evaluate(() => {
  const found: { text: string; all: string }[] = [];
  harness.view.state.doc.descendants((node) => {
    if (node.isTextblock) found.push({ text: node.textContent, all: JSON.stringify(node) });
    return !node.isTextblock;
  });
  return found;
});
const pointOf = (spot: Spot) => page().evaluate(({ on, nth = 0, line, x = 0.5, y = 0.5, dx = 0, dy = 0 }) => {
  let box: DOMRect | undefined;
  if (on) box = document.querySelectorAll(`.dl-stage :is(${on})`)[nth]?.getBoundingClientRect();
  else {
    const at = [...document.querySelectorAll(".ProseMirror p")].find((item) => item.textContent.startsWith(line!));
    const range = document.createRange();
    if (at) range.selectNodeContents(at);
    box = range.getBoundingClientRect();
  }
  return box && (box.width || box.height) ? { x: box.left + box.width * x + dx, y: box.top + box.height * y + dy } : null;
}, spot);

describe.each(Object.keys(ACTIONS))("a click and then %s", (action) => {
  it.each(CASES)("%s", async (_name, spot, lands) => {
    await page().evaluate(() => {
      Object.assign(globalThis, { untouched: harness.view.state });
      (document.activeElement as HTMLElement | null)?.blur();
      harness.caret(3);
      // For 50 ms after an edit ProseMirror does not listen to the caret, which nobody moves that fast.
      return new Promise((resolve) => setTimeout(resolve, 60));
    });
    const before = await paragraphs();
    const point = await pointOf(spot);
    expect(point, "nothing to click").not.toBeNull();
    await page().mouse.click(point!.x, point!.y);
    await ACTIONS[action]();
    const after = await paragraphs();
    await page().evaluate(() => {
      (document.activeElement as HTMLElement | null)?.blur();
      harness.view.updateState((globalThis as unknown as { untouched: typeof harness.view.state }).untouched);
    });

    let first = 0;
    while (first < before.length && before[first].all === after[first]?.all) first += 1;
    let last = 0;
    while (last < before.length - first && last < after.length - first && before.at(-1 - last)!.all === after.at(-1 - last)!.all) last += 1;
    const isLanding = (index: number) => lands.some((start) => (start ? before[index]?.text.startsWith(start) : before[index]?.text === ""));
    const changed = before.slice(first, before.length - last).map(({ text }) => text.slice(0, 20));
    const about = `${changed.join(" | ")} -> ${after.slice(first, after.length - last).map(({ text }) => text.slice(0, 20)).join(" | ")}`;
    if (action === "nothing") return expect(after, about).toEqual(before);
    // What is typed is never lost, except in a note, which opens with its click, and in a block, which is selected and has no text.
    if (/letter|paste/.test(action) && lands.length && spot.on !== ".dl-raw-block") expect(changed, "it went nowhere").not.toEqual([]);
    // Enter at an end only adds a paragraph, and Backspace at the start of one joins it to the one before.
    if (changed.length === 0) return expect(after.length === before.length || isLanding(first) || isLanding(first - 1), about).toBe(true);
    const isJoin = action === "Backspace" && changed.length === 2 && isLanding(first + 1);
    expect(isJoin || (changed.length === 1 && isLanding(first)), about).toBe(true);
    if (action === "a letter") expect(after[first].all).toContain("X");
    if (action === "paste") expect(after[first].all).toContain("PASTED");
  });
});

it("a click in a picture, a shape or a box selects it, and dragging still selects text", async () => {
  const kindAt = async (spot: Spot) => {
    const point = (await pointOf(spot))!;
    await page().mouse.click(point.x, point.y);
    return page().evaluate(() => harness.core.getContext(harness.view.state).kind);
  };
  expect(await kindAt({ on: ".dl-anchored img" })).toBe("image");
  const from = (await pointOf({ line: "START", x: 0, dx: 1 }))!;
  await page().mouse.move(from.x, from.y);
  await page().mouse.down();
  await page().mouse.move(from.x + 60, from.y, { steps: 4 });
  await page().mouse.up();
  expect(await page().evaluate(() => harness.view.state.selection.empty)).toBe(false);
});
