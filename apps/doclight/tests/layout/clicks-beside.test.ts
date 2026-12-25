// @vitest-environment node
/** Clicks in every line beside a floating picture, also in columns and in a paragraph cut by a page. The cursor stays in that line. */
import { expect, it } from "vitest";
import { doc, p, plainParts, random, text, words } from "./harness/content";
import { browserSuite } from "./suite";

const { page } = browserSuite({ viewport: { width: 1000, height: 2400 } });
const picture = "data:image/svg+xml," + encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" width="10" height="10"><rect width="10" height="10" fill="teal"/></svg>');

interface Miss { x: number; y: number; caret: number }
/** Clicks along the lines at some distances from the paper, and gives the clicks after which the cursor is not beside the mouse. */
async function misses(xs: number[]): Promise<{ clicks: number; missed: Miss[] }> {
  const rows = await page().evaluate(() => {
    const found = new Map<number, [left: number, right: number][]>();
    for (const block of document.querySelectorAll(".dl-stage > .ProseMirror > p")) {
      const range = document.createRange();
      range.selectNodeContents(block);
      for (const { left, right, top, bottom, height } of range.getClientRects()) if (height > 8 && height < 40 && bottom < innerHeight) {
        const y = Math.round((top + bottom) / 2);
        found.set(y, [...(found.get(y) ?? []), [left, right]]);
      }
    }
    return [...found];
  });
  const paper = await page().evaluate(() => document.querySelector(".dl-sheet")!.getBoundingClientRect().left);
  const missed: Miss[] = [];
  let clicks = 0;
  for (const [y, texts] of rows) for (const dx of xs) {
    const x = paper + dx;
    // Beside a picture that leaves no room for text, the nearest line is another one.
    if (!texts.some(([left, right]) => Math.max(left - x, x - right) < 300)) continue;
    // The picture is selected by its click.
    if (await page().evaluate(([left, top]) => { harness.caret(1); return !!document.elementFromPoint(left, top)?.closest("img"); }, [x, y])) continue;
    await page().waitForTimeout(25);
    await page().mouse.click(x, y);
    clicks += 1;
    // Between two lines the position is of both. What counts is a letter beside it.
    const near = await page().evaluate(() => {
      const { view } = harness;
      const { head } = view.state.selection;
      return [head - 1, head].flatMap((from) => {
        const range = document.createRange();
        const [start, end] = [view.domAtPos(from), view.domAtPos(from + 1)];
        range.setStart(start.node, start.offset);
        range.setEnd(end.node, end.offset);
        return Array.from(range.getClientRects(), (box) => Math.round((box.top + box.bottom) / 2));
      });
    });
    if (!near.some((caret) => Math.abs(caret - y) <= 9)) missed.push({ x: dx, y, caret: near[0] });
  }
  return { clicks, missed };
}

const rnd = random(5);
const anchored = (hOffset: number) => ({ type: "image", attrs: { mediaId: "m", width: 1905000, height: 1905000, anchor: { hRel: "column", vRel: "paragraph", hOffset, vOffset: 0, wrap: "square", behind: false, dist: { t: 0, b: 0, l: 114300, r: 114300 } } } });
it.each([["middle", 1, 1800000], ["left, two columns", 2, 0]])("picture at the %s", async (_name, count, offset) => {
  const parts = plainParts({});
  parts.sections.final = { ...parts.sections.final, columns: { count, space: 720, separator: false } } as never;
  await page().evaluate(async ({ d, parts: given, m }) => { harness.media = { m }; await harness.open(d, given); }, { d: doc(p([text("Start "), anchored(offset) as never, text(words(700, rnd))]), p(words(300, rnd))), parts, m: picture });
  const { clicks, missed } = await misses([30, 400, 780]);
  expect(clicks).toBeGreaterThan(200);
  expect(missed).toEqual([]);
}, 60000);
